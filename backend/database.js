const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new Database(path.join(dataDir, 'shop.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    price REAL NOT NULL,
    image TEXT DEFAULT '',
    status INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_no TEXT UNIQUE NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    amount REAL NOT NULL,
    status TEXT DEFAULT 'pending',
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    paid_at TEXT,
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS fixed_qrcodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    amount REAL NOT NULL UNIQUE,
    image TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now', 'localtime'))
  );
`);

const productCount = db.prepare('SELECT COUNT(*) as count FROM products').get();
if (productCount.count === 0) {
  const insert = db.prepare(
    'INSERT INTO products (name, description, price) VALUES (?, ?, ?)'
  );
  insert.run('矿泉水', '500ml 纯净水', 2.0);
  insert.run('方便面', '红烧牛肉面', 5.5);
  insert.run('可乐', '330ml 罐装', 3.5);
}

const qrcodeSetting = db.prepare("SELECT value FROM settings WHERE key = 'payment_qrcode'").get();
if (!qrcodeSetting) {
  db.prepare("INSERT INTO settings (key, value) VALUES ('payment_qrcode', '')").run();
}

const adminPassword = db.prepare("SELECT value FROM settings WHERE key = 'admin_password'").get();
if (!adminPassword) {
  db.prepare("INSERT INTO settings (key, value) VALUES ('admin_password', 'admin123')").run();
}

const wxSettings = ['wx_appid', 'wx_mch_id', 'wx_api_key', 'wx_notify_url'];
wxSettings.forEach((key) => {
  const existing = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!existing) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, '');
  }
});

module.exports = db;
