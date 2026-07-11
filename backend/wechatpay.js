const crypto = require('crypto');
const https = require('https');
const QRCode = require('qrcode');

function getSetting(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row?.value || '';
}

function getConfig(db) {
  return {
    appId: getSetting(db, 'wx_appid'),
    mchId: getSetting(db, 'wx_mch_id'),
    apiKey: getSetting(db, 'wx_api_key'),
    notifyUrl: getSetting(db, 'wx_notify_url'),
  };
}

function isConfigured(config) {
  return !!(config.appId && config.mchId && config.apiKey);
}

function generateNonceStr(length = 32) {
  return crypto.randomBytes(length).toString('hex').slice(0, length);
}

function buildSign(params, apiKey) {
  const sorted = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== '' && key !== 'sign')
    .sort();
  const stringA = sorted.map((key) => `${key}=${params[key]}`).join('&');
  const stringSignTemp = `${stringA}&key=${apiKey}`;
  return crypto.createHash('md5').update(stringSignTemp, 'utf8').digest('hex').toUpperCase();
}

function buildXml(params) {
  const parts = Object.entries(params)
    .map(([key, value]) => `<${key}><![CDATA[${value}]]></${key}>`)
    .join('');
  return `<xml>${parts}</xml>`;
}

function parseXml(xml) {
  const result = {};
  const regex = /<(\w+)><!\[CDATA\[(.*?)\]\]><\/\1>|<(\w+)>(.*?)<\/\3>/g;
  let match;
  while ((match = regex.exec(xml)) !== null) {
    const key = match[1] || match[3];
    const value = match[2] ?? match[4];
    result[key] = value;
  }
  return result;
}

function postXml(url, xml) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const req = https.request(
      {
        hostname: urlObj.hostname,
        path: urlObj.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml',
          'Content-Length': Buffer.byteLength(xml),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => resolve(data));
      }
    );
    req.on('error', reject);
    req.write(xml);
    req.end();
  });
}

async function createNativeOrder(db, order, clientIp = '127.0.0.1') {
  const config = getConfig(db);
  if (!isConfigured(config)) {
    throw new Error('微信支付未配置，请在后台填写商户信息');
  }

  const params = {
    appid: config.appId,
    mch_id: config.mchId,
    nonce_str: generateNonceStr(),
    body: order.product_name,
    out_trade_no: order.order_no,
    total_fee: Math.round(order.amount * 100),
    spbill_create_ip: clientIp,
    notify_url: config.notifyUrl || `http://localhost:${process.env.PORT || 3000}/api/wechat/notify`,
    trade_type: 'NATIVE',
  };
  params.sign = buildSign(params, config.apiKey);

  const xml = await postXml('https://api.mch.weixin.qq.com/pay/unifiedorder', buildXml(params));
  const result = parseXml(xml);

  if (result.return_code !== 'SUCCESS') {
    throw new Error(result.return_msg || '微信支付请求失败');
  }
  if (result.result_code !== 'SUCCESS') {
    throw new Error(result.err_code_des || result.err_code || '创建支付订单失败');
  }

  const qrcodeImage = await QRCode.toDataURL(result.code_url, {
    width: 280,
    margin: 2,
  });

  return {
    codeUrl: result.code_url,
    qrcodeImage,
    prepayId: result.prepay_id,
  };
}

async function queryOrder(db, orderNo) {
  const config = getConfig(db);
  if (!isConfigured(config)) {
    return null;
  }

  const params = {
    appid: config.appId,
    mch_id: config.mchId,
    out_trade_no: orderNo,
    nonce_str: generateNonceStr(),
  };
  params.sign = buildSign(params, config.apiKey);

  const xml = await postXml('https://api.mch.weixin.qq.com/pay/orderquery', buildXml(params));
  const result = parseXml(xml);

  if (result.return_code !== 'SUCCESS' || result.result_code !== 'SUCCESS') {
    return null;
  }

  return {
    tradeState: result.trade_state,
    transactionId: result.transaction_id,
    paid: result.trade_state === 'SUCCESS',
  };
}

function verifyNotifySign(params, apiKey) {
  const sign = params.sign;
  const expected = buildSign(params, apiKey);
  return sign === expected;
}

module.exports = {
  getConfig,
  isConfigured,
  createNativeOrder,
  queryOrder,
  verifyNotifySign,
  parseXml,
  buildXml,
};
