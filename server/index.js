'use strict';
require('dotenv').config({ quiet: true });
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db, log, backupNow, scheduleBackups, BACKUP_DIR } = require('./db');
const { monthlyStatementPdf } = require('./pdf');

const PORT = Number(process.env.PORT) || 3000;
const PROD = process.env.NODE_ENV === 'production';
const PUBLIC = path.join(__dirname, '..', 'public');

// Signing secret: from env, else generated once and kept in data/ so restarts keep sessions.
const SECRET = process.env.JWT_SECRET || (() => {
  const f = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), '.secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
})();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
  });
  next();
});

// ---------------- helpers ----------------
const str = (v, max = 300) => (v === undefined || v === null) ? null : (String(v).trim().slice(0, max) || null);
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const maskAcc = a => (a && a.length > 4) ? '•••• ' + a.slice(-4) : a;

// ---------------- auth ----------------
const COOKIE = 'ph_session';
function issue(res, user) {
  const token = jwt.sign({ id: user.id, role: user.role }, SECRET, { expiresIn: '12h' });
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: PROD }); // session cookie: gone when the browser closes
}
function auth(req, res, next) {
  try {
    const p = jwt.verify(req.cookies[COOKIE] || '', SECRET);
    const u = db.prepare('SELECT id, name, username, role, active FROM users WHERE id = ?').get(p.id);
    if (!u || !u.active) return bad(res, 'Session expired. Please log in again.', 401);
    req.user = u;
    next();
  } catch { return bad(res, 'Please log in.', 401); }
}
const adminOnly = (req, res, next) => req.user.role === 'admin' ? next() : bad(res, 'Admin access only.', 403);

const attempts = new Map(); // simple brute-force guard
app.post('/api/auth/login', (req, res) => {
  const key = req.ip + '|' + String(req.body.username || '').toLowerCase();
  const a = attempts.get(key) || { n: 0, t: Date.now() };
  if (Date.now() - a.t > 15 * 60 * 1000) { a.n = 0; a.t = Date.now(); }
  if (a.n >= 8) return bad(res, 'Too many attempts. Try again in 15 minutes.', 429);
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(String(req.body.username || '').trim());
  if (!u || !u.active || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) {
    a.n++; attempts.set(key, a);
    return bad(res, 'Incorrect username or password.', 401);
  }
  attempts.delete(key);
  if (req.body.role && ['admin', 'vaishnav'].includes(req.body.role) && req.body.role !== u.role)
    return bad(res, u.role === 'admin' ? 'This is an Admin account. Choose "Admin" above to sign in.' : 'This is a Vaishnav account. Choose "Vaishnav" above to sign in.', 403);
  db.prepare("UPDATE users SET last_login = datetime('now') WHERE id = ?").run(u.id);
  issue(res, u);
  log(u, 'login', 'user', u.id);
  res.json({ id: u.id, name: u.name, username: u.username, role: u.role });
});
app.post('/api/auth/logout', (req, res) => { res.clearCookie(COOKIE); res.json({ ok: true }); });
app.get('/api/auth/me', auth, (req, res) => res.json(req.user));
app.post('/api/auth/password', auth, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!bcrypt.compareSync(String(req.body.current || ''), u.password_hash)) return bad(res, 'Current password is incorrect.');
  const np = String(req.body.next || '');
  if (np.length < 8) return bad(res, 'New password must be at least 8 characters.');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(np, 12), u.id);
  log(req.user, 'changed password', 'user', u.id);
  res.json({ ok: true });
});

app.use('/api', auth);

// ---------------- users (admin) ----------------
app.get('/api/users', adminOnly, (req, res) => {
  res.json(db.prepare('SELECT id, name, username, role, phone, active, created_at, last_login FROM users ORDER BY role, name').all());
});
app.post('/api/users', adminOnly, (req, res) => {
  const name = str(req.body.name, 120), username = str(req.body.username, 60), password = String(req.body.password || '');
  const role = req.body.role === 'admin' ? 'admin' : 'vaishnav';
  if (!name || !username) return bad(res, 'Name and username are required.');
  if (!/^[a-zA-Z0-9._-]{3,60}$/.test(username)) return bad(res, 'Username: 3+ letters/numbers, no spaces.');
  if (password.length < 8) return bad(res, 'Password must be at least 8 characters.');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) return bad(res, 'This username is already taken.');
  const r = db.prepare('INSERT INTO users (name, username, password_hash, role, phone) VALUES (?,?,?,?,?)')
    .run(name, username, bcrypt.hashSync(password, 12), role, str(req.body.phone, 30));
  log(req.user, `created ${role} login "${username}"`, 'user', r.lastInsertRowid);
  res.json({ id: r.lastInsertRowid });
});
app.patch('/api/users/:id', adminOnly, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) return bad(res, 'User not found.', 404);
  const changes = [];
  if (req.body.name !== undefined) { db.prepare('UPDATE users SET name = ? WHERE id = ?').run(str(req.body.name, 120) || u.name, u.id); changes.push('name'); }
  if (req.body.phone !== undefined) { db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(str(req.body.phone, 30), u.id); changes.push('phone'); }
  if (req.body.role !== undefined || req.body.active !== undefined) {
    const role = req.body.role !== undefined ? (req.body.role === 'admin' ? 'admin' : 'vaishnav') : u.role;
    const active = req.body.active !== undefined ? (req.body.active ? 1 : 0) : u.active;
    const admins = db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND active=1 AND id != ?").get(u.id).c;
    if (u.role === 'admin' && (role !== 'admin' || !active) && admins === 0) return bad(res, 'At least one active admin must remain.');
    db.prepare('UPDATE users SET role = ?, active = ? WHERE id = ?').run(role, active, u.id);
    changes.push(`role=${role}`, active ? 'active' : 'disabled');
  }
  if (req.body.password) {
    if (String(req.body.password).length < 8) return bad(res, 'Password must be at least 8 characters.');
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(String(req.body.password), 12), u.id);
    changes.push('password reset');
  }
  log(req.user, `updated login "${u.username}" (${changes.join(', ')})`, 'user', u.id);
  res.json({ ok: true });
});

// ---------------- donors / accounts ----------------
const DONOR_FIELDS = ['full_name', 'phone', 'email', 'address', 'city', 'state', 'country', 'bank_name', 'account_holder',
  'account_number', 'ifsc', 'swift', 'branch', 'account_type', 'upi_id', 'notes'];
function donorOut(d, user) {
  if (!d) return d;
  return user.role === 'admin' ? d : { ...d, account_number: maskAcc(d.account_number) };
}
app.get('/api/donors', (req, res) => {
  const q = '%' + (str(req.query.q, 100) || '') + '%';
  const rows = db.prepare(`
    SELECT d.*, COUNT(n.id) AS donation_count, COALESCE(SUM(n.amount),0) AS total, MAX(n.date) AS last_date
    FROM donors d LEFT JOIN donations n ON n.donor_id = d.id AND n.deleted_at IS NULL
    WHERE d.deleted_at IS NULL AND (d.full_name LIKE ? OR IFNULL(d.phone,'') LIKE ? OR IFNULL(d.city,'') LIKE ?
          OR d.country LIKE ? OR IFNULL(d.account_number,'') LIKE ?)
    GROUP BY d.id ORDER BY d.full_name LIMIT 500`).all(q, q, q, q, q);
  res.json(rows.map(d => donorOut(d, req.user)));
});
app.get('/api/donors/:id', (req, res) => {
  const d = db.prepare('SELECT * FROM donors WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!d) return bad(res, 'Account not found.', 404);
  const donations = db.prepare('SELECT * FROM donations WHERE donor_id = ? AND deleted_at IS NULL ORDER BY date DESC, id DESC').all(d.id);
  res.json({ ...donorOut(d, req.user), donations: donations.map(x => donationOut(x, req.user)) });
});
function donorPayload(b) {
  const o = {};
  for (const f of DONOR_FIELDS) o[f] = str(b[f], f === 'address' || f === 'notes' ? 1000 : 200);
  o.country = o.country || 'India';
  if (o.ifsc) o.ifsc = o.ifsc.toUpperCase();
  if (o.swift) o.swift = o.swift.toUpperCase();
  return o;
}
function insertDonor(o, user) {
  const r = db.prepare(`INSERT INTO donors (${DONOR_FIELDS.join(',')}, created_by) VALUES (${DONOR_FIELDS.map(() => '?').join(',')}, ?)`)
    .run(...DONOR_FIELDS.map(f => o[f]), user.id);
  log(user, `added account "${o.full_name}"`, 'donor', r.lastInsertRowid);
  return r.lastInsertRowid;
}
app.post('/api/donors', (req, res) => {
  const o = donorPayload(req.body);
  if (!o.full_name) return bad(res, 'Full name is required.');
  res.json({ id: insertDonor(o, req.user) });
});
app.put('/api/donors/:id', (req, res) => {
  const d = db.prepare('SELECT * FROM donors WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!d) return bad(res, 'Account not found.', 404);
  const o = donorPayload(req.body);
  if (!o.full_name) return bad(res, 'Full name is required.');
  // Vaishnav sees a masked account number; keep the stored one if it comes back masked.
  if (o.account_number && o.account_number.startsWith('••••')) o.account_number = d.account_number;
  db.prepare(`UPDATE donors SET ${DONOR_FIELDS.map(f => f + ' = ?').join(', ')}, updated_at = datetime('now') WHERE id = ?`)
    .run(...DONOR_FIELDS.map(f => o[f]), d.id);
  log(req.user, `edited account "${o.full_name}"`, 'donor', d.id);
  res.json({ ok: true });
});
app.delete('/api/donors/:id', adminOnly, (req, res) => {
  const d = db.prepare('SELECT * FROM donors WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!d) return bad(res, 'Account not found.', 404);
  db.prepare("UPDATE donors SET deleted_at = datetime('now'), deleted_by = ? WHERE id = ?").run(req.user.id, d.id);
  log(req.user, `deleted account "${d.full_name}"`, 'donor', d.id);
  res.json({ ok: true });
});

// ---------------- donations ----------------
function donationOut(d, user) {
  return user.role === 'admin' ? d : { ...d, account_number: maskAcc(d.account_number) };
}
function donationFilters(q) {
  const where = ['n.deleted_at IS NULL'], args = [];
  if (isDate(q.from)) { where.push('n.date >= ?'); args.push(q.from); }
  if (isDate(q.to)) { where.push('n.date <= ?'); args.push(q.to); }
  if (q.month && /^\d{4}-\d{2}$/.test(q.month)) { where.push("substr(n.date,1,7) = ?"); args.push(q.month); }
  if (q.country) { where.push('n.country = ?'); args.push(String(q.country)); }
  if (q.state) { where.push('n.state = ?'); args.push(String(q.state)); }
  if (q.mode) { where.push('n.mode = ?'); args.push(String(q.mode)); }
  if (q.festival_id) { where.push('n.festival_id = ?'); args.push(Number(q.festival_id)); }
  if (q.q) {
    const s = '%' + String(q.q).trim() + '%';
    where.push(`(d.full_name LIKE ? OR n.receipt_no LIKE ? OR IFNULL(n.transaction_ref,'') LIKE ? OR IFNULL(n.city,'') LIKE ?
                 OR IFNULL(n.account_number,'') LIKE ? OR IFNULL(n.purpose,'') LIKE ?)`);
    args.push(s, s, s, s, s, s);
  }
  return { where: where.join(' AND '), args };
}
app.get('/api/donations', (req, res) => {
  const { where, args } = donationFilters(req.query);
  const limit = Math.min(Number(req.query.limit) || 50, 500);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const base = `FROM donations n JOIN donors d ON d.id = n.donor_id LEFT JOIN festivals f ON f.id = n.festival_id
                LEFT JOIN users u ON u.id = n.created_by WHERE ${where}`;
  const totals = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(n.amount),0) AS total ${base}`).get(...args);
  const rows = db.prepare(`SELECT n.*, d.full_name, d.phone AS donor_phone, f.name AS festival_name, u.name AS entered_by
                           ${base} ORDER BY n.date DESC, n.id DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, (page - 1) * limit);
  res.json({ rows: rows.map(r => donationOut(r, req.user)), count: totals.count, total: totals.total, page, limit });
});
app.get('/api/donations/next-receipt', (req, res) => {
  const y = new Date().getFullYear();
  const prefix = `PH-${y}-`;
  const last = db.prepare("SELECT receipt_no FROM donations WHERE receipt_no LIKE ? ORDER BY id DESC LIMIT 200").all(prefix + '%')
    .map(r => Number(r.receipt_no.slice(prefix.length))).filter(Number.isFinite);
  const next = (last.length ? Math.max(...last) : 0) + 1;
  res.json({ receipt_no: prefix + String(next).padStart(4, '0') });
});
app.get('/api/donations/:id', (req, res) => {
  const d = db.prepare(`SELECT n.*, d.full_name, f.name AS festival_name, u.name AS entered_by FROM donations n
     JOIN donors d ON d.id = n.donor_id LEFT JOIN festivals f ON f.id = n.festival_id LEFT JOIN users u ON u.id = n.created_by
     WHERE n.id = ? AND n.deleted_at IS NULL`).get(req.params.id);
  if (!d) return bad(res, 'Entry not found.', 404);
  res.json(donationOut(d, req.user));
});
const DON_FIELDS = ['receipt_no', 'donor_id', 'date', 'amount', 'foreign_currency', 'foreign_amount', 'mode', 'transaction_ref',
  'purpose', 'festival_id', 'city', 'state', 'country', 'bank_name', 'account_holder', 'account_number', 'ifsc', 'swift', 'branch', 'notes'];
function donationPayload(b) {
  const o = {};
  for (const f of DON_FIELDS) o[f] = str(b[f], f === 'notes' ? 1000 : 200);
  o.amount = num(b.amount); o.foreign_amount = num(b.foreign_amount) || null;
  o.donor_id = num(b.donor_id); o.festival_id = num(b.festival_id) || null;
  o.country = o.country || 'India'; o.mode = o.mode || 'Bank Transfer';
  if (o.ifsc) o.ifsc = o.ifsc.toUpperCase();
  if (o.swift) o.swift = o.swift.toUpperCase();
  return o;
}
function validateDonation(o) {
  if (!o.receipt_no) return 'Receipt number is required.';
  if (!isDate(o.date)) return 'A valid date is required.';
  if (!o.amount || o.amount <= 0) return 'Amount must be greater than zero.';
  return null;
}
app.post('/api/donations', (req, res) => {
  const o = donationPayload(req.body);
  const tx = db.transaction(() => {
    if (!o.donor_id) {
      // New vaishnav: create the account from the same form.
      const d = donorPayload({ ...req.body.donor, country: req.body.donor?.country || o.country, city: req.body.donor?.city || o.city,
        state: req.body.donor?.state || o.state, bank_name: o.bank_name, account_holder: o.account_holder,
        account_number: o.account_number, ifsc: o.ifsc, swift: o.swift, branch: o.branch });
      if (!d.full_name) throw new Error('Vaishnav full name is required.');
      o.donor_id = insertDonor(d, req.user);
    } else if (!db.prepare('SELECT 1 FROM donors WHERE id = ? AND deleted_at IS NULL').get(o.donor_id)) {
      throw new Error('Selected account not found.');
    } else if (o.account_number && o.account_number.startsWith('••••')) {
      o.account_number = db.prepare('SELECT account_number FROM donors WHERE id = ?').get(o.donor_id).account_number;
    }
    const err = validateDonation(o);
    if (err) throw new Error(err);
    if (db.prepare('SELECT 1 FROM donations WHERE receipt_no = ? AND deleted_at IS NULL').get(o.receipt_no))
      throw new Error(`Receipt number ${o.receipt_no} already exists.`);
    const r = db.prepare(`INSERT INTO donations (${DON_FIELDS.join(',')}, created_by) VALUES (${DON_FIELDS.map(() => '?').join(',')}, ?)`)
      .run(...DON_FIELDS.map(f => o[f]), req.user.id);
    log(req.user, `new entry ${o.receipt_no} — INR ${o.amount}`, 'donation', r.lastInsertRowid);
    return r.lastInsertRowid;
  });
  try { res.json({ id: tx() }); } catch (e) { bad(res, e.message); }
});
app.put('/api/donations/:id', adminOnly, (req, res) => {
  const cur = db.prepare('SELECT * FROM donations WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!cur) return bad(res, 'Entry not found.', 404);
  const o = donationPayload({ ...cur, ...req.body });
  const err = validateDonation(o);
  if (err) return bad(res, err);
  if (db.prepare('SELECT 1 FROM donations WHERE receipt_no = ? AND deleted_at IS NULL AND id != ?').get(o.receipt_no, cur.id))
    return bad(res, `Receipt number ${o.receipt_no} already exists.`);
  db.prepare(`UPDATE donations SET ${DON_FIELDS.map(f => f + ' = ?').join(', ')}, updated_at = datetime('now') WHERE id = ?`)
    .run(...DON_FIELDS.map(f => o[f]), cur.id);
  log(req.user, `edited entry ${o.receipt_no} (was INR ${cur.amount}, now INR ${o.amount})`, 'donation', cur.id);
  res.json({ ok: true });
});
app.delete('/api/donations/:id', adminOnly, (req, res) => {
  const cur = db.prepare('SELECT * FROM donations WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!cur) return bad(res, 'Entry not found.', 404);
  db.prepare("UPDATE donations SET deleted_at = datetime('now'), deleted_by = ?, delete_reason = ? WHERE id = ?")
    .run(req.user.id, str(req.body?.reason, 300), cur.id);
  log(req.user, `deleted entry ${cur.receipt_no} — INR ${cur.amount}`, 'donation', cur.id, req.body?.reason);
  res.json({ ok: true });
});

// ---------------- places (country / state / city) ----------------
app.get('/api/reports/places', (req, res) => {
  const { where, args } = donationFilters({ from: req.query.from, to: req.query.to, month: req.query.month });
  const base = `FROM donations n JOIN donors d ON d.id = n.donor_id WHERE ${where}`;
  const countries = db.prepare(`SELECT n.country, COUNT(*) AS count, SUM(n.amount) AS total, COUNT(DISTINCT n.donor_id) AS donors
                                ${base} GROUP BY n.country ORDER BY total DESC`).all(...args);
  const places = db.prepare(`SELECT n.country, IFNULL(n.state,'—') AS state, IFNULL(n.city,'—') AS city, COUNT(*) AS count, SUM(n.amount) AS total
                             ${base} GROUP BY n.country, n.state, n.city ORDER BY n.country, total DESC`).all(...args);
  const grand = countries.reduce((s, c) => s + c.total, 0);
  res.json({ countries, places, grand });
});

// ---------------- dashboard ----------------
const monthKey = d => d.toISOString().slice(0, 7);
app.get('/api/dashboard', (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date();
  const thisM = monthKey(now);
  const lastM = monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const sumM = (table, m) => db.prepare(`SELECT COALESCE(SUM(amount),0) s, COUNT(*) c FROM ${table} WHERE deleted_at IS NULL AND substr(date,1,7) = ?`).get(m);
  const upcoming = db.prepare(`SELECT f.*, (SELECT COALESCE(SUM(amount),0) FROM festival_expenses e WHERE e.festival_id = f.id AND e.deleted_at IS NULL) AS spent
     FROM festivals f WHERE f.deleted_at IS NULL AND IFNULL(f.end_date, f.date) >= ? ORDER BY f.date LIMIT 8`).all(today);
  const recent = db.prepare(`SELECT n.id, n.receipt_no, n.date, n.amount, n.city, n.country, n.mode, d.full_name
     FROM donations n JOIN donors d ON d.id = n.donor_id WHERE n.deleted_at IS NULL ORDER BY n.date DESC, n.id DESC LIMIT 8`).all();
  const out = {
    role: req.user.role, upcoming, recent,
    counts: {
      entriesThisMonth: sumM('donations', thisM).c,
      accounts: db.prepare('SELECT COUNT(*) c FROM donors WHERE deleted_at IS NULL').get().c,
      countries: db.prepare('SELECT COUNT(DISTINCT country) c FROM donations WHERE deleted_at IS NULL').get().c,
      festivals: upcoming.length,
    },
  };
  if (req.user.role === 'admin') {
    const allIn = db.prepare('SELECT COALESCE(SUM(amount),0) s, COUNT(*) c FROM donations WHERE deleted_at IS NULL').get();
    const allOut = db.prepare('SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE deleted_at IS NULL').get().s;
    const festOut = db.prepare('SELECT COALESCE(SUM(amount),0) s FROM festival_expenses WHERE deleted_at IS NULL').get().s;
    out.money = {
      allTime: allIn.s, allTimeCount: allIn.c,
      thisMonth: sumM('donations', thisM).s, lastMonth: sumM('donations', lastM).s,
      expensesThisMonth: sumM('expenses', thisM).s + db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM festival_expenses WHERE deleted_at IS NULL AND substr(IFNULL(date, created_at),1,7) = ?`).get(thisM).s,
      expensesAll: allOut + festOut,
      balance: allIn.s - allOut - festOut,
    };
    out.months = monthlySeries(12);
  }
  res.json(out);
});

function monthlySeries(n) {
  const now = new Date();
  const months = [];
  for (let i = n - 1; i >= 0; i--) months.push(monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  const q = sql => Object.fromEntries(db.prepare(sql).all(months[0]).map(r => [r.m, r]));
  const inc = q(`SELECT substr(date,1,7) m, SUM(amount) s, COUNT(*) c FROM donations WHERE deleted_at IS NULL AND substr(date,1,7) >= ? GROUP BY m`);
  const ex = q(`SELECT substr(date,1,7) m, SUM(amount) s FROM expenses WHERE deleted_at IS NULL AND substr(date,1,7) >= ? GROUP BY m`);
  const fx = q(`SELECT substr(IFNULL(date, created_at),1,7) m, SUM(amount) s FROM festival_expenses WHERE deleted_at IS NULL AND substr(IFNULL(date, created_at),1,7) >= ? GROUP BY m`);
  return months.map(m => ({ month: m, donations: inc[m]?.s || 0, count: inc[m]?.c || 0, expenses: (ex[m]?.s || 0) + (fx[m]?.s || 0) }));
}

// ---------------- revenue (admin) ----------------
app.get('/api/reports/revenue', adminOnly, (req, res) => {
  const months = monthlySeries(Math.min(Number(req.query.months) || 12, 36));
  const byMode = db.prepare(`SELECT mode, COUNT(*) c, SUM(amount) s FROM donations WHERE deleted_at IS NULL GROUP BY mode ORDER BY s DESC`).all();
  const byPurpose = db.prepare(`SELECT IFNULL(purpose,'General') purpose, COUNT(*) c, SUM(amount) s FROM donations WHERE deleted_at IS NULL GROUP BY purpose ORDER BY s DESC`).all();
  const topDonors = db.prepare(`SELECT d.id, d.full_name, d.city, d.country, COUNT(n.id) c, SUM(n.amount) s FROM donations n JOIN donors d ON d.id = n.donor_id
     WHERE n.deleted_at IS NULL GROUP BY d.id ORDER BY s DESC LIMIT 10`).all();
  const byCategory = db.prepare(`SELECT category, COUNT(*) c, SUM(amount) s FROM expenses WHERE deleted_at IS NULL GROUP BY category ORDER BY s DESC`).all();
  const years = db.prepare(`SELECT substr(date,1,4) y, SUM(amount) s, COUNT(*) c FROM donations WHERE deleted_at IS NULL GROUP BY y ORDER BY y DESC`).all();
  res.json({ months, byMode, byPurpose, topDonors, byCategory, years });
});

// ---------------- haveli expenses (admin) ----------------
app.get('/api/expenses', adminOnly, (req, res) => {
  const where = ['e.deleted_at IS NULL'], args = [];
  if (req.query.month && /^\d{4}-\d{2}$/.test(req.query.month)) { where.push('substr(e.date,1,7) = ?'); args.push(req.query.month); }
  if (req.query.q) { const s = '%' + req.query.q + '%'; where.push("(e.category LIKE ? OR IFNULL(e.description,'') LIKE ? OR IFNULL(e.paid_to,'') LIKE ?)"); args.push(s, s, s); }
  const rows = db.prepare(`SELECT e.*, u.name AS entered_by FROM expenses e LEFT JOIN users u ON u.id = e.created_by
                           WHERE ${where.join(' AND ')} ORDER BY e.date DESC, e.id DESC LIMIT 1000`).all(...args);
  res.json({ rows, total: rows.reduce((s, r) => s + r.amount, 0) });
});
app.post('/api/expenses', adminOnly, (req, res) => {
  const o = { date: str(req.body.date, 10), category: str(req.body.category, 80), description: str(req.body.description, 500),
    amount: num(req.body.amount), paid_to: str(req.body.paid_to, 120), paid_by: str(req.body.paid_by, 120),
    mode: str(req.body.mode, 40), bill_no: str(req.body.bill_no, 60) };
  if (!isDate(o.date) || !o.category || !(o.amount > 0)) return bad(res, 'Date, category and a positive amount are required.');
  const r = db.prepare(`INSERT INTO expenses (date, category, description, amount, paid_to, paid_by, mode, bill_no, created_by)
                        VALUES (?,?,?,?,?,?,?,?,?)`).run(o.date, o.category, o.description, o.amount, o.paid_to, o.paid_by, o.mode, o.bill_no, req.user.id);
  log(req.user, `expense ${o.category} — INR ${o.amount}`, 'expense', r.lastInsertRowid);
  res.json({ id: r.lastInsertRowid });
});
app.delete('/api/expenses/:id', adminOnly, (req, res) => {
  const e = db.prepare('SELECT * FROM expenses WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!e) return bad(res, 'Expense not found.', 404);
  db.prepare("UPDATE expenses SET deleted_at = datetime('now'), deleted_by = ?, delete_reason = ? WHERE id = ?").run(req.user.id, str(req.body?.reason, 300), e.id);
  log(req.user, `deleted expense ${e.category} — INR ${e.amount}`, 'expense', e.id, req.body?.reason);
  res.json({ ok: true });
});

// ---------------- festivals ----------------
const FEST_FIELDS = ['name', 'date', 'end_date', 'description', 'responsible_person', 'responsible_phone', 'budget', 'status'];
function festPayload(b) {
  return { name: str(b.name, 150), date: str(b.date, 10), end_date: isDate(b.end_date) ? b.end_date : null, description: str(b.description, 2000),
    responsible_person: str(b.responsible_person, 150), responsible_phone: str(b.responsible_phone, 30), budget: num(b.budget) || null,
    status: ['planned', 'in-progress', 'completed', 'cancelled'].includes(b.status) ? b.status : 'planned' };
}
app.get('/api/festivals', (req, res) => {
  const rows = db.prepare(`SELECT f.*, u.name AS created_by_name,
      (SELECT COALESCE(SUM(amount),0) FROM festival_expenses e WHERE e.festival_id = f.id AND e.deleted_at IS NULL) AS spent,
      (SELECT COUNT(*) FROM festival_expenses e WHERE e.festival_id = f.id AND e.deleted_at IS NULL) AS expense_count
    FROM festivals f LEFT JOIN users u ON u.id = f.created_by WHERE f.deleted_at IS NULL ORDER BY f.date`).all();
  res.json(rows);
});
app.get('/api/festivals/:id', (req, res) => {
  const f = db.prepare('SELECT f.*, u.name AS created_by_name FROM festivals f LEFT JOIN users u ON u.id = f.created_by WHERE f.id = ? AND f.deleted_at IS NULL').get(req.params.id);
  if (!f) return bad(res, 'Festival not found.', 404);
  f.expenses = db.prepare(`SELECT e.*, u.name AS entered_by FROM festival_expenses e LEFT JOIN users u ON u.id = e.created_by
                           WHERE e.festival_id = ? AND e.deleted_at IS NULL ORDER BY e.date, e.id`).all(f.id);
  f.spent = f.expenses.reduce((s, e) => s + e.amount, 0);
  res.json(f);
});
app.post('/api/festivals', (req, res) => {
  const o = festPayload(req.body);
  if (!o.name || !isDate(o.date)) return bad(res, 'Festival name and date are required.');
  const r = db.prepare(`INSERT INTO festivals (${FEST_FIELDS.join(',')}, created_by) VALUES (${FEST_FIELDS.map(() => '?').join(',')}, ?)`)
    .run(...FEST_FIELDS.map(f => o[f]), req.user.id);
  log(req.user, `added festival "${o.name}" (${o.date})`, 'festival', r.lastInsertRowid);
  res.json({ id: r.lastInsertRowid });
});
app.put('/api/festivals/:id', (req, res) => {
  const f = db.prepare('SELECT * FROM festivals WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!f) return bad(res, 'Festival not found.', 404);
  const o = festPayload({ ...f, ...req.body });
  if (!o.name || !isDate(o.date)) return bad(res, 'Festival name and date are required.');
  db.prepare(`UPDATE festivals SET ${FEST_FIELDS.map(x => x + ' = ?').join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...FEST_FIELDS.map(x => o[x]), f.id);
  log(req.user, `edited festival "${o.name}"`, 'festival', f.id);
  res.json({ ok: true });
});
app.delete('/api/festivals/:id', adminOnly, (req, res) => {
  const f = db.prepare('SELECT * FROM festivals WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!f) return bad(res, 'Festival not found.', 404);
  db.prepare("UPDATE festivals SET deleted_at = datetime('now'), deleted_by = ? WHERE id = ?").run(req.user.id, f.id);
  log(req.user, `deleted festival "${f.name}"`, 'festival', f.id);
  res.json({ ok: true });
});
app.post('/api/festivals/:id/expenses', (req, res) => {
  const f = db.prepare('SELECT * FROM festivals WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!f) return bad(res, 'Festival not found.', 404);
  const o = { item: str(req.body.item, 200), amount: num(req.body.amount), spent_by: str(req.body.spent_by, 150),
    paid_to: str(req.body.paid_to, 150), date: isDate(req.body.date) ? req.body.date : f.date, notes: str(req.body.notes, 500) };
  if (!o.item || !(o.amount > 0)) return bad(res, 'Item and a positive amount are required.');
  const r = db.prepare(`INSERT INTO festival_expenses (festival_id, date, item, amount, spent_by, paid_to, notes, created_by) VALUES (?,?,?,?,?,?,?,?)`)
    .run(f.id, o.date, o.item, o.amount, o.spent_by, o.paid_to, o.notes, req.user.id);
  log(req.user, `festival "${f.name}": ${o.item} — INR ${o.amount}${o.spent_by ? ' by ' + o.spent_by : ''}`, 'festival_expense', r.lastInsertRowid);
  res.json({ id: r.lastInsertRowid });
});
app.delete('/api/festival-expenses/:id', adminOnly, (req, res) => {
  const e = db.prepare('SELECT * FROM festival_expenses WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!e) return bad(res, 'Expense not found.', 404);
  db.prepare("UPDATE festival_expenses SET deleted_at = datetime('now'), deleted_by = ? WHERE id = ?").run(req.user.id, e.id);
  log(req.user, `deleted festival expense ${e.item} — INR ${e.amount}`, 'festival_expense', e.id);
  res.json({ ok: true });
});

// ---------------- statements (admin) ----------------
app.get('/api/statements/pdf', adminOnly, wrap(async (req, res) => {
  let from = req.query.from, to = req.query.to, label;
  if (req.query.month && /^\d{4}-\d{2}$/.test(req.query.month)) {
    const [y, m] = req.query.month.split('-').map(Number);
    from = `${req.query.month}-01`;
    to = `${req.query.month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
    label = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  if (!isDate(from) || !isDate(to)) return bad(res, 'Choose a month or a date range.');
  const donations = db.prepare(`SELECT n.*, d.full_name FROM donations n JOIN donors d ON d.id = n.donor_id
     WHERE n.deleted_at IS NULL AND n.date BETWEEN ? AND ? ORDER BY n.date, n.id`).all(from, to);
  const expenses = req.query.expenses === '0' ? null : db.prepare(`
     SELECT date, category AS head, IFNULL(description,'') AS detail, paid_to, amount FROM expenses WHERE deleted_at IS NULL AND date BETWEEN ? AND ?
     UNION ALL
     SELECT IFNULL(e.date, substr(e.created_at,1,10)), 'Festival: ' || f.name, e.item || IFNULL(' (by ' || e.spent_by || ')',''), e.paid_to, e.amount
       FROM festival_expenses e JOIN festivals f ON f.id = e.festival_id WHERE e.deleted_at IS NULL AND IFNULL(e.date, substr(e.created_at,1,10)) BETWEEN ? AND ?
     ORDER BY 1`).all(from, to, from, to);
  log(req.user, `downloaded statement ${from} to ${to}`, 'statement');
  const fname = `Paneli-Haveli-Statement-${req.query.month || from + '_' + to}.pdf`;
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${fname}"` });
  monthlyStatementPdf(res, { from, to, label: label || `${from} to ${to}`, donations, expenses, generatedBy: req.user.name });
}));

app.get('/api/export/donations.csv', adminOnly, (req, res) => {
  const { where, args } = donationFilters(req.query);
  const rows = db.prepare(`SELECT n.receipt_no, n.date, d.full_name, n.amount, n.foreign_currency, n.foreign_amount, n.mode, n.transaction_ref,
     n.purpose, n.city, n.state, n.country, n.bank_name, n.account_holder, n.account_number, n.ifsc, n.swift, n.branch, n.notes
     FROM donations n JOIN donors d ON d.id = n.donor_id WHERE ${where} ORDER BY n.date, n.id`).all(...args);
  const cols = rows.length ? Object.keys(rows[0]) : ['receipt_no'];
  const esc = v => v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const csv = '﻿' + [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n');
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="paneli-haveli-donations.csv"' });
  log(req.user, `exported ${rows.length} entries to CSV`, 'export');
  res.send(csv);
});

// ---------------- history / activity, archive, backups (admin) ----------------
app.get('/api/activity', adminOnly, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 200, 1000);
  res.json(db.prepare('SELECT * FROM activity_log ORDER BY id DESC LIMIT ?').all(limit));
});
app.get('/api/archive', adminOnly, (req, res) => {
  res.json({
    donations: db.prepare(`SELECT n.id, n.receipt_no, n.date, n.amount, n.deleted_at, n.delete_reason, d.full_name, u.name AS deleted_by_name
      FROM donations n JOIN donors d ON d.id = n.donor_id LEFT JOIN users u ON u.id = n.deleted_by WHERE n.deleted_at IS NOT NULL ORDER BY n.deleted_at DESC`).all(),
    expenses: db.prepare(`SELECT e.id, e.date, e.category, e.amount, e.deleted_at, e.delete_reason, u.name AS deleted_by_name
      FROM expenses e LEFT JOIN users u ON u.id = e.deleted_by WHERE e.deleted_at IS NOT NULL ORDER BY e.deleted_at DESC`).all(),
    donors: db.prepare(`SELECT id, full_name, city, country, deleted_at FROM donors WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`).all(),
    festivals: db.prepare(`SELECT id, name, date, deleted_at FROM festivals WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`).all(),
  });
});
const RESTORABLE = { donations: 'donations', expenses: 'expenses', donors: 'donors', festivals: 'festivals' };
app.post('/api/archive/:entity/:id/restore', adminOnly, (req, res) => {
  const t = RESTORABLE[req.params.entity];
  if (!t) return bad(res, 'Unknown type.');
  const row = db.prepare(`SELECT * FROM ${t} WHERE id = ? AND deleted_at IS NOT NULL`).get(req.params.id);
  if (!row) return bad(res, 'Not found in archive.', 404);
  if (t === 'donations' && db.prepare('SELECT 1 FROM donations WHERE receipt_no = ? AND deleted_at IS NULL').get(row.receipt_no))
    return bad(res, `Receipt ${row.receipt_no} is already in use by another entry.`);
  const extra = (t === 'donations' || t === 'expenses') ? ', delete_reason = NULL' : '';
  db.prepare(`UPDATE ${t} SET deleted_at = NULL, deleted_by = NULL${extra} WHERE id = ?`).run(row.id);
  log(req.user, `restored ${t.replace(/s$/, '')} #${row.id}`, t, row.id);
  res.json({ ok: true });
});
app.get('/api/backups', adminOnly, (req, res) => {
  const files = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.db')).sort().reverse()
    .map(f => ({ file: f, size: fs.statSync(path.join(BACKUP_DIR, f)).size, at: fs.statSync(path.join(BACKUP_DIR, f)).mtime }));
  res.json(files);
});
app.post('/api/backups', adminOnly, wrap(async (req, res) => {
  const f = await backupNow('manual');
  log(req.user, 'created a backup', 'backup');
  res.json({ file: path.basename(f) });
}));
app.get('/api/backups/download', adminOnly, wrap(async (req, res) => {
  const f = await backupNow('download');
  log(req.user, 'downloaded a backup', 'backup');
  res.download(f, path.basename(f));
}));

app.use('/api', (req, res) => bad(res, 'Not found.', 404));

// ---------------- static site + app ----------------
app.use(express.static(PUBLIC, { extensions: ['html'], maxAge: PROD ? '1h' : 0 }));
app.get(['/app', '/app/{*rest}'],(req, res) => res.sendFile(path.join(PUBLIC, 'app', 'index.html')));
app.use((req, res) => res.status(404).sendFile(path.join(PUBLIC, 'index.html')));

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return res.end();
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

scheduleBackups();
const server = app.listen(PORT, () => console.log(`Paneli Haveli running on http://localhost:${PORT}`));

// Close cleanly on restart/stop so every saved entry is fully written to disk.
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => {
  server.close(() => { try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close(); } catch {} process.exit(0); });
  setTimeout(() => process.exit(0), 4000).unref();
});
