'use strict';
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite'); // built into Node 22.13+ (no native build needed)
const bcrypt = require('bcryptjs');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(ROOT, 'backups');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const DB_FILE = path.join(DATA_DIR, 'paneli-haveli.db');
const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA synchronous = FULL'); // durability first: every commit is flushed to disk
db.exec('PRAGMA busy_timeout = 5000');

// Run fn inside one transaction: all of it is saved, or none of it.
db.transaction = fn => (...args) => {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(...args); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
};

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','vaishnav')),
  phone TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login TEXT
);

CREATE TABLE IF NOT EXISTS donors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  phone TEXT, email TEXT,
  address TEXT, city TEXT, state TEXT,
  country TEXT NOT NULL DEFAULT 'India',
  bank_name TEXT, account_holder TEXT, account_number TEXT,
  ifsc TEXT, swift TEXT, branch TEXT, account_type TEXT, upi_id TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT,
  deleted_at TEXT, deleted_by INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS festivals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  date TEXT NOT NULL,
  end_date TEXT,
  description TEXT,
  responsible_person TEXT,
  responsible_phone TEXT,
  budget REAL,
  status TEXT NOT NULL DEFAULT 'planned',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT,
  deleted_at TEXT, deleted_by INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS donations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_no TEXT NOT NULL,
  donor_id INTEGER NOT NULL REFERENCES donors(id),
  date TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  foreign_currency TEXT, foreign_amount REAL,
  mode TEXT NOT NULL DEFAULT 'Bank Transfer',
  transaction_ref TEXT,
  purpose TEXT,
  festival_id INTEGER REFERENCES festivals(id),
  city TEXT, state TEXT, country TEXT NOT NULL DEFAULT 'India',
  bank_name TEXT, account_holder TEXT, account_number TEXT,
  ifsc TEXT, swift TEXT, branch TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT,
  deleted_at TEXT, deleted_by INTEGER REFERENCES users(id), delete_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_donation_receipt ON donations(receipt_no) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_donation_date ON donations(date);
CREATE INDEX IF NOT EXISTS ix_donation_country ON donations(country);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT,
  amount REAL NOT NULL CHECK (amount > 0),
  paid_to TEXT, paid_by TEXT,
  mode TEXT, bill_no TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT, deleted_by INTEGER REFERENCES users(id), delete_reason TEXT
);
CREATE INDEX IF NOT EXISTS ix_expense_date ON expenses(date);

CREATE TABLE IF NOT EXISTS festival_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  festival_id INTEGER NOT NULL REFERENCES festivals(id),
  date TEXT,
  item TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  spent_by TEXT,
  paid_to TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT, deleted_by INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  user_name TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id INTEGER,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// First run: create the first admin account.
function seedAdmin() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (count > 0) return;
  const username = process.env.ADMIN_USERNAME || 'admin';
  const fromEnv = process.env.ADMIN_PASSWORD;
  if (fromEnv && fromEnv.trim() === 'change-this-to-a-strong-password') {
    console.error('\n  ERROR: ADMIN_PASSWORD in .env is still the example value "change-this-to-a-strong-password".');
    console.error('  Set a real, strong password for the first admin in .env, then start the server again.\n');
    process.exit(1);
  }
  // No password in the code: use ADMIN_PASSWORD from .env, or generate a random one.
  const password = fromEnv || require('crypto').randomBytes(9).toString('base64url');
  db.prepare('INSERT INTO users (name, username, password_hash, role) VALUES (?,?,?,?)')
    .run('Administrator', username, bcrypt.hashSync(password, 12), 'admin');
  if (fromEnv) {
    console.log(`\n  First admin created -> username: ${username}  (password: the ADMIN_PASSWORD from .env)\n`);
  } else {   // generated: this is the only time it is shown
    console.log(`\n  First admin created -> username: ${username}  password: ${password}`);
    console.log('  This password is shown only once. Log in and change it from "My Account".\n');
  }
}
seedAdmin();

function log(user, action, entity, entityId, details) {
  db.prepare(`INSERT INTO activity_log (user_id, user_name, action, entity, entity_id, details)
              VALUES (?,?,?,?,?,?)`)
    .run(user ? user.id : null, user ? user.name : 'system', action, entity || null,
         entityId || null, details ? String(details).slice(0, 1000) : null);
}

// ---------- Backups ----------
// A full, consistent copy of the database is written daily (and on demand).
// Daily copies are kept for 60 days; the first copy of every month is kept forever.
async function backupNow(tag = 'auto') {
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const file = path.join(BACKUP_DIR, `paneli-haveli-${stamp}-${tag}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); // consistent full copy of the live database
  pruneBackups();
  return file;
}

function pruneBackups() {
  const files = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.db')).sort();
  const keepMonthly = new Set();
  const seenMonth = new Set();
  for (const f of files) {
    const m = f.match(/paneli-haveli-(\d{4}-\d{2})/);
    if (m && !seenMonth.has(m[1])) { seenMonth.add(m[1]); keepMonthly.add(f); }
  }
  const cutoff = Date.now() - 60 * 24 * 3600 * 1000;
  for (const f of files) {
    if (keepMonthly.has(f)) continue;
    const full = path.join(BACKUP_DIR, f);
    if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
  }
}

function scheduleBackups() {
  const run = () => backupNow('auto').catch(e => console.error('Backup failed:', e.message));
  const files = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.db'));
  const latest = files.map(f => fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs).sort().pop() || 0;
  if (Date.now() - latest > 20 * 3600 * 1000) run();
  setInterval(run, 24 * 3600 * 1000).unref();
}

module.exports = { db, log, backupNow, scheduleBackups, DB_FILE, BACKUP_DIR };
