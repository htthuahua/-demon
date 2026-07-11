const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('./database');
const wechatpay = require('./wechatpay');

const app = express();
const PORT = process.env.PORT || 3000;

const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

app.use(cors());

app.post('/api/wechat/notify', express.text({ type: ['text/xml', 'application/xml', '*/xml'] }), async (req, res) => {
  try {
    const xml = req.body;
    const data = wechatpay.parseXml(xml);
    const config = wechatpay.getConfig(db);

    if (!wechatpay.verifyNotifySign(data, config.apiKey)) {
      return res.send('<xml><return_code><![CDATA[FAIL]]></return_code><return_msg><![CDATA[签名失败]]></return_msg></xml>');
    }

    if (data.result_code === 'SUCCESS' && data.out_trade_no) {
      markOrderPaid(data.out_trade_no);
    }

    res.send('<xml><return_code><![CDATA[SUCCESS]]></return_code><return_msg><![CDATA[OK]]></return_msg></xml>');
  } catch (err) {
    console.error('微信支付回调处理失败:', err);
    res.send('<xml><return_code><![CDATA[FAIL]]></return_code><return_msg><![CDATA[处理失败]]></return_msg></xml>');
  }
});

app.use(express.json());
app.use('/uploads', express.static(uploadsDir));
app.use('/frontend', express.static(path.join(__dirname, '../frontend')));
app.use('/admin', express.static(path.join(__dirname, '../admin')));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `qrcode_${Date.now()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('只支持图片格式'));
    }
  },
});

function generateOrderNo() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `ORD${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;
}

function checkAdmin(req, res, next) {
  const password = req.headers['x-admin-password'];
  const setting = db.prepare("SELECT value FROM settings WHERE key = 'admin_password'").get();
  if (!password || password !== setting.value) {
    return res.status(401).json({ success: false, message: '管理员密码错误' });
  }
  next();
}

// ========== 公开 API ==========

app.get('/api/products', (req, res) => {
  const products = db
    .prepare('SELECT * FROM products WHERE status = 1 ORDER BY id DESC')
    .all();
  res.json({ success: true, data: products });
});

app.get('/api/products/:id', (req, res) => {
  const product = db
    .prepare('SELECT * FROM products WHERE id = ? AND status = 1')
    .get(req.params.id);
  if (!product) {
    return res.status(404).json({ success: false, message: '商品不存在' });
  }
  res.json({ success: true, data: product });
});

app.get('/api/payment-qrcode', (req, res) => {
  const setting = db.prepare("SELECT value FROM settings WHERE key = 'payment_qrcode'").get();
  const wxConfigured = wechatpay.isConfigured(wechatpay.getConfig(db));
  res.json({
    success: true,
    data: {
      qrcode: setting?.value || '',
      wxConfigured,
      mode: wxConfigured ? 'native' : 'static',
    },
  });
});

function getClientIp(req) {
  return (
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
    req.socket.remoteAddress?.replace('::ffff:', '') ||
    '127.0.0.1'
  );
}

function markOrderPaid(orderNo) {
  db.prepare(
    "UPDATE orders SET status = 'paid', paid_at = datetime('now', 'localtime') WHERE order_no = ? AND status != 'paid'"
  ).run(orderNo);
  return db.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo);
}

function normalizeAmount(amount) {
  return Math.round(Number(amount) * 100) / 100;
}

function getFixedQrcode(amount) {
  return db
    .prepare('SELECT * FROM fixed_qrcodes WHERE amount = ?')
    .get(normalizeAmount(amount));
}

app.post('/api/orders', async (req, res) => {
  const { product_id } = req.body;
  if (!product_id) {
    return res.status(400).json({ success: false, message: '请选择商品' });
  }

  const product = db
    .prepare('SELECT * FROM products WHERE id = ? AND status = 1')
    .get(product_id);
  if (!product) {
    return res.status(404).json({ success: false, message: '商品不存在' });
  }

  const orderNo = generateOrderNo();
  const result = db
    .prepare(
      'INSERT INTO orders (order_no, product_id, product_name, amount, status) VALUES (?, ?, ?, ?, ?)'
    )
    .run(orderNo, product.id, product.name, product.price, 'pending');

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(result.lastInsertRowid);
  const wxConfigured = wechatpay.isConfigured(wechatpay.getConfig(db));

  if (wxConfigured) {
    try {
      const payment = await wechatpay.createNativeOrder(db, order, getClientIp(req));
      return res.json({
        success: true,
        data: {
          ...order,
          payMode: 'native',
          qrcodeImage: payment.qrcodeImage,
          codeUrl: payment.codeUrl,
        },
      });
    } catch (err) {
      db.prepare('DELETE FROM orders WHERE order_no = ?').run(orderNo);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  const fixedQrcode = getFixedQrcode(product.price);
  if (fixedQrcode) {
    return res.json({
      success: true,
      data: {
        ...order,
        payMode: 'fixed',
        qrcode: fixedQrcode.image,
      },
    });
  }

  res.json({
    success: true,
    data: {
      ...order,
      payMode: 'static',
    },
  });
});

app.get('/api/orders/:orderNo/status', async (req, res) => {
  const order = db
    .prepare('SELECT * FROM orders WHERE order_no = ?')
    .get(req.params.orderNo);
  if (!order) {
    return res.status(404).json({ success: false, message: '订单不存在' });
  }

  if (order.status === 'paid') {
    return res.json({ success: true, data: order, paid: true });
  }

  const wxConfigured = wechatpay.isConfigured(wechatpay.getConfig(db));
  if (wxConfigured) {
    try {
      const wxResult = await wechatpay.queryOrder(db, req.params.orderNo);
      if (wxResult?.paid) {
        const updated = markOrderPaid(req.params.orderNo);
        return res.json({ success: true, data: updated, paid: true });
      }
    } catch (err) {
      console.error('查询微信支付状态失败:', err.message);
    }
  }

  res.json({ success: true, data: order, paid: false });
});

app.post('/api/orders/:orderNo/confirm', (req, res) => {
  const order = db
    .prepare('SELECT * FROM orders WHERE order_no = ?')
    .get(req.params.orderNo);
  if (!order) {
    return res.status(404).json({ success: false, message: '订单不存在' });
  }
  if (order.status === 'paid') {
    return res.json({ success: true, data: order, message: '订单已支付' });
  }

  const updated = markOrderPaid(req.params.orderNo);
  res.json({ success: true, data: updated, message: '支付确认成功' });
});

// ========== 管理后台 API ==========

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  const setting = db.prepare("SELECT value FROM settings WHERE key = 'admin_password'").get();
  if (password === setting.value) {
    res.json({ success: true, message: '登录成功' });
  } else {
    res.status(401).json({ success: false, message: '密码错误' });
  }
});

app.get('/api/admin/products', checkAdmin, (req, res) => {
  const products = db.prepare('SELECT * FROM products ORDER BY id DESC').all();
  res.json({ success: true, data: products });
});

app.post('/api/admin/products', checkAdmin, (req, res) => {
  const { name, description, price, image, status } = req.body;
  if (!name || price === undefined) {
    return res.status(400).json({ success: false, message: '商品名称和价格不能为空' });
  }

  const result = db
    .prepare(
      'INSERT INTO products (name, description, price, image, status) VALUES (?, ?, ?, ?, ?)'
    )
    .run(name, description || '', Number(price), image || '', status ?? 1);

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid);
  res.json({ success: true, data: product });
});

app.put('/api/admin/products/:id', checkAdmin, (req, res) => {
  const { name, description, price, image, status } = req.body;
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!existing) {
    return res.status(404).json({ success: false, message: '商品不存在' });
  }

  db.prepare(
    'UPDATE products SET name = ?, description = ?, price = ?, image = ?, status = ? WHERE id = ?'
  ).run(
    name ?? existing.name,
    description ?? existing.description,
    price !== undefined ? Number(price) : existing.price,
    image ?? existing.image,
    status ?? existing.status,
    req.params.id
  );

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  res.json({ success: true, data: product });
});

app.delete('/api/admin/products/:id', checkAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!existing) {
    return res.status(404).json({ success: false, message: '商品不存在' });
  }
  db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
  res.json({ success: true, message: '删除成功' });
});

app.post('/api/admin/payment-qrcode', checkAdmin, upload.single('qrcode'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: '请上传收款码图片' });
  }

  const oldSetting = db.prepare("SELECT value FROM settings WHERE key = 'payment_qrcode'").get();
  if (oldSetting?.value) {
    const oldPath = path.join(__dirname, oldSetting.value.replace(/^\//, ''));
    if (fs.existsSync(oldPath)) {
      fs.unlinkSync(oldPath);
    }
  }

  const qrcodePath = `/uploads/${req.file.filename}`;
  db.prepare("UPDATE settings SET value = ? WHERE key = 'payment_qrcode'").run(qrcodePath);
  res.json({ success: true, data: { qrcode: qrcodePath }, message: '收款码上传成功' });
});

app.get('/api/admin/wechat-config', checkAdmin, (req, res) => {
  const config = wechatpay.getConfig(db);
  res.json({
    success: true,
    data: {
      appId: config.appId,
      mchId: config.mchId,
      apiKey: config.apiKey ? '******' : '',
      notifyUrl: config.notifyUrl,
      configured: wechatpay.isConfigured(config),
    },
  });
});

app.put('/api/admin/wechat-config', checkAdmin, (req, res) => {
  const { appId, mchId, apiKey, notifyUrl } = req.body;
  if (!appId || !mchId) {
    return res.status(400).json({ success: false, message: 'AppID 和商户号不能为空' });
  }

  db.prepare("UPDATE settings SET value = ? WHERE key = 'wx_appid'").run(appId);
  db.prepare("UPDATE settings SET value = ? WHERE key = 'wx_mch_id'").run(mchId);
  if (apiKey && apiKey !== '******') {
    db.prepare("UPDATE settings SET value = ? WHERE key = 'wx_api_key'").run(apiKey);
  }
  db.prepare("UPDATE settings SET value = ? WHERE key = 'wx_notify_url'").run(notifyUrl || '');

  res.json({ success: true, message: '微信支付配置已保存' });
});

const fixedStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `fixed_${Date.now()}${ext}`);
  },
});

const uploadFixed = multer({
  storage: fixedStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('只支持图片格式'));
  },
});

app.get('/api/admin/fixed-qrcodes', checkAdmin, (req, res) => {
  const list = db.prepare('SELECT * FROM fixed_qrcodes ORDER BY amount ASC').all();
  res.json({ success: true, data: list });
});

app.post('/api/admin/fixed-qrcodes', checkAdmin, uploadFixed.single('qrcode'), (req, res) => {
  const amount = normalizeAmount(req.body.amount);
  if (!amount || amount <= 0) {
    return res.status(400).json({ success: false, message: '请输入有效金额' });
  }
  if (!req.file) {
    return res.status(400).json({ success: false, message: '请上传收款码图片' });
  }

  const imagePath = `/uploads/${req.file.filename}`;
  const existing = getFixedQrcode(amount);

  if (existing) {
    const oldPath = path.join(__dirname, existing.image.replace(/^\//, ''));
    if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    db.prepare('UPDATE fixed_qrcodes SET image = ? WHERE amount = ?').run(imagePath, amount);
    const updated = getFixedQrcode(amount);
    return res.json({ success: true, data: updated, message: '固定金额收款码已更新' });
  }

  const result = db
    .prepare('INSERT INTO fixed_qrcodes (amount, image) VALUES (?, ?)')
    .run(amount, imagePath);
  const item = db.prepare('SELECT * FROM fixed_qrcodes WHERE id = ?').get(result.lastInsertRowid);
  res.json({ success: true, data: item, message: '固定金额收款码已添加' });
});

app.delete('/api/admin/fixed-qrcodes/:id', checkAdmin, (req, res) => {
  const item = db.prepare('SELECT * FROM fixed_qrcodes WHERE id = ?').get(req.params.id);
  if (!item) {
    return res.status(404).json({ success: false, message: '记录不存在' });
  }
  const filePath = path.join(__dirname, item.image.replace(/^\//, ''));
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  db.prepare('DELETE FROM fixed_qrcodes WHERE id = ?').run(req.params.id);
  res.json({ success: true, message: '删除成功' });
});

app.get('/api/admin/orders', checkAdmin, (req, res) => {
  const orders = db.prepare('SELECT * FROM orders ORDER BY id DESC').all();
  res.json({ success: true, data: orders });
});

app.get('/api/admin/stats', checkAdmin, (req, res) => {
  const totalRevenue = db
    .prepare("SELECT COALESCE(SUM(amount), 0) as total FROM orders WHERE status = 'paid'")
    .get();
  const todayRevenue = db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) as total FROM orders WHERE status = 'paid' AND date(paid_at) = date('now', 'localtime')"
    )
    .get();
  const orderStats = db
    .prepare(
      "SELECT status, COUNT(*) as count FROM orders GROUP BY status"
    )
    .all();
  const productSales = db
    .prepare(`
      SELECT product_name, COUNT(*) as sales_count, COALESCE(SUM(amount), 0) as revenue
      FROM orders WHERE status = 'paid'
      GROUP BY product_name
      ORDER BY revenue DESC
    `)
    .all();

  res.json({
    success: true,
    data: {
      totalRevenue: totalRevenue.total,
      todayRevenue: todayRevenue.total,
      orderStats,
      productSales,
    },
  });
});

app.put('/api/admin/password', checkAdmin, (req, res) => {
  const { password } = req.body;
  if (!password || password.length < 4) {
    return res.status(400).json({ success: false, message: '密码至少4位' });
  }
  db.prepare("UPDATE settings SET value = ? WHERE key = 'admin_password'").run(password);
  res.json({ success: true, message: '密码修改成功' });
});

app.get('/', (req, res) => {
  res.redirect('/frontend/');
});

app.get('/admin-panel', (req, res) => {
  res.redirect('/admin/');
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ success: false, message: err.message || '服务器错误' });
});

app.listen(PORT, () => {
  console.log(`服务器已启动: http://localhost:${PORT}`);
  console.log(`前台收款页面: http://localhost:${PORT}/frontend/`);
  console.log(`后台管理页面: http://localhost:${PORT}/admin/`);
  console.log(`默认管理员密码: admin123`);
});
