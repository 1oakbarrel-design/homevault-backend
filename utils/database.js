const Database = require('better-sqlite3');
const path = require('path');
const db = new Database(path.join(__dirname, '..', 'data.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
    name TEXT, is_pro INTEGER DEFAULT 0, plan TEXT DEFAULT 'free',
    stripe_customer_id TEXT, stripe_subscription_id TEXT,
    subscription_status TEXT DEFAULT 'inactive', subscription_end_date TEXT,
    reset_token TEXT, reset_token_expires TEXT,
    gdpr_consent INTEGER DEFAULT 0, gdpr_consent_date TEXT,
    ai_calls_today INTEGER DEFAULT 0, ai_calls_date TEXT,
    created_at TEXT DEFAULT (datetime('now')), last_seen TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
    icon TEXT DEFAULT 'home', created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, room_id TEXT NOT NULL,
    name TEXT NOT NULL, brand TEXT, model TEXT, serial_number TEXT,
    estimated_value REAL, purchase_price REAL, purchase_date TEXT,
    category TEXT DEFAULT 'General', condition TEXT DEFAULT 'Good',
    notes TEXT, image_base64 TEXT, confidence REAL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS refresh_tokens (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL,
    expires_at TEXT NOT NULL, used INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS processed_webhooks (
    id TEXT PRIMARY KEY, processed_at TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_items_room ON items(room_id);
  CREATE INDEX IF NOT EXISTS idx_items_user ON items(user_id);
  CREATE INDEX IF NOT EXISTS idx_rt_hash ON refresh_tokens(token_hash);
`);

const userQ = {
  create: db.prepare('INSERT INTO users (id,email,password_hash,name,gdpr_consent,gdpr_consent_date) VALUES (?,?,?,?,?,?)'),
  byEmail: db.prepare('SELECT * FROM users WHERE email=?'),
  byId: db.prepare('SELECT * FROM users WHERE id=?'),
  byResetToken: db.prepare("SELECT * FROM users WHERE reset_token=? AND reset_token_expires > datetime('now')"),
  updateLastSeen: db.prepare("UPDATE users SET last_seen=datetime('now') WHERE id=?"),
  updatePro: db.prepare('UPDATE users SET is_pro=?,plan=?,stripe_customer_id=?,stripe_subscription_id=?,subscription_status=?,subscription_end_date=? WHERE id=?'),
  deactivatePro: db.prepare("UPDATE users SET is_pro=0,plan='free',subscription_status='cancelled' WHERE stripe_subscription_id=?"),
  setResetToken: db.prepare("UPDATE users SET reset_token=?,reset_token_expires=datetime('now','+1 hour') WHERE email=?"),
  clearResetToken: db.prepare('UPDATE users SET reset_token=NULL,reset_token_expires=NULL,password_hash=? WHERE id=?'),
  incrementAiCalls: db.prepare("UPDATE users SET ai_calls_today=CASE WHEN ai_calls_date=date('now') THEN ai_calls_today+1 ELSE 1 END,ai_calls_date=date('now') WHERE id=?"),
};
const roomQ = {
  create: db.prepare('INSERT INTO rooms (id,user_id,name,icon) VALUES (?,?,?,?)'),
  byUser: db.prepare('SELECT * FROM rooms WHERE user_id=? ORDER BY name'),
  byId: db.prepare('SELECT * FROM rooms WHERE id=? AND user_id=?'),
  delete: db.prepare('DELETE FROM rooms WHERE id=? AND user_id=?'),
  count: db.prepare('SELECT COUNT(*) as count FROM rooms WHERE user_id=?'),
};
const itemQ = {
  create: db.prepare('INSERT INTO items (id,user_id,room_id,name,brand,model,serial_number,estimated_value,purchase_price,purchase_date,category,condition,notes,image_base64,confidence) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'),
  byRoom: db.prepare('SELECT * FROM items WHERE room_id=? AND user_id=? ORDER BY name'),
  byUser: db.prepare('SELECT * FROM items WHERE user_id=? ORDER BY room_id,name LIMIT 10000'),
  byId: db.prepare('SELECT * FROM items WHERE id=? AND user_id=?'),
  update: db.prepare('UPDATE items SET name=?,brand=?,model=?,serial_number=?,estimated_value=?,purchase_price=?,purchase_date=?,category=?,condition=?,notes=? WHERE id=? AND user_id=?'),
  delete: db.prepare('DELETE FROM items WHERE id=? AND user_id=?'),
  totalValue: db.prepare('SELECT SUM(estimated_value) as total, COUNT(*) as count FROM items WHERE user_id=?'),
  freeCount: db.prepare("SELECT COUNT(*) as count FROM items WHERE user_id=?"),
  byCategory: db.prepare('SELECT category, SUM(estimated_value) as total, COUNT(*) as count FROM items WHERE user_id=? GROUP BY category ORDER BY total DESC'),
};
const webhookQ = {
  seen: db.prepare('SELECT id FROM processed_webhooks WHERE id=?'),
  record: db.prepare('INSERT OR IGNORE INTO processed_webhooks (id) VALUES (?)'),
};
const rtQ = {
  create: db.prepare('INSERT INTO refresh_tokens (id,user_id,token_hash,expires_at) VALUES (?,?,?,?)'),
  find: db.prepare("SELECT * FROM refresh_tokens WHERE token_hash=? AND used=0 AND expires_at > datetime('now')"),
  use: db.prepare('UPDATE refresh_tokens SET used=1 WHERE id=?'),
  revokeAll: db.prepare('UPDATE refresh_tokens SET used=1 WHERE user_id=?'),
};

// Seed default rooms
try {
  const ins = db.prepare('INSERT OR IGNORE INTO rooms (id,user_id,name,icon) VALUES (?,?,?,?)');
  // No system rooms - user creates their own
} catch(e) {}

module.exports = { db, userQ, roomQ, itemQ, webhookQ, rtQ };
