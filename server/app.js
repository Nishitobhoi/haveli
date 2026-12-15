'use strict';
// The whole app (website files, software and API) as one Express app.
// Used by server/index.js locally and by server.js on Vercel. Nothing here writes to disk.
require('dotenv').config({ quiet: true });
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const PROD = process.env.NODE_ENV === 'production' || !!process.env.VERCEL;
if (PROD) {
  const missing = ['DATABASE_URL', 'JWT_SECRET'].filter(k => !process.env[k]);
  if (missing.length) throw new Error(`Missing environment variable${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. ` +
    `Add ${missing.length > 1 ? 'them' : 'it'} in the Vercel project settings (Settings → Environment Variables) and redeploy.`);
}
const { db, log, bumpVersion, currentVersion } = require('./db');
const { writeDump } = require('./dump');
const { monthlyStatementPdf } = require('./pdf');

const PUBLIC = path.join(__dirname, '..', 'public');

// Signing secret. In production it must come from JWT_SECRET (checked above).
// Locally, without one, a temporary secret is used: sign-ins end when the server restarts.
const SECRET = process.env.JWT_SECRET || (() => {
  console.warn('  JWT_SECRET is not set: using a temporary secret (sign-ins end when the server restarts).');
  return crypto.randomBytes(48).toString('hex');
})();

const NOW = `(now() AT TIME ZONE 'utc')`;   // same UTC "YYYY-MM-DD HH:MM:SS" times as before

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
// A request without a JSON object body (no body, another content type, a list) gets an empty object,
// so every route answers with its own clear "required" message instead of crashing.
app.use((req, res, next) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
  next();
});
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
const maskAcc = a => (a && a.length > 4) ? '•••• ' + a.slice(-4) : a;
class UserError extends Error {}   // a message meant for the person using the app

// ---------------- auth ----------------
const COOKIE = 'ph_session';
function issue(res, user) {
  const token = jwt.sign({ id: user.id, role: user.role }, SECRET, { expiresIn: '12h' });
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: PROD }); // session cookie: gone when the browser closes
}
async function auth(req, res, next) {
  let p;
  try { p = jwt.verify(req.cookies[COOKIE] || '', SECRET); } catch { return bad(res, 'Please log in.', 401); }
  const u = await db.one('SELECT id, name, username, role, active FROM users WHERE id = ?', p.id);
  if (!u || !u.active) return bad(res, 'Session expired. Please log in again.', 401);
  req.user = u;
  next();
}
const adminOnly = (req, res, next) => req.user.role === 'admin' ? next() : bad(res, 'Admin access only.', 403);

// Brute-force guard, kept in the database so every server instance shares it:
// 8 wrong passwords for one username from one address -> wait 15 minutes.
const LIMIT = 8, WINDOW = `interval '15 minutes'`;
app.post('/api/auth/login', async (req, res) => {
  const username = String(req.body.username || '').trim();
  const key = req.ip + '|' + username.toLowerCase();
  const a = await db.one(`SELECT n FROM login_attempts WHERE key = ? AND first_at > now() - ${WINDOW}`, key);
  if (a && a.n >= LIMIT) return bad(res, 'Too many attempts. Try again in 15 minutes.', 429);
  const u = await db.one('SELECT * FROM users WHERE lower(username) = lower(?)', username);
  if (!u || !u.active || !(await bcrypt.compare(String(req.body.password || ''), u.password_hash))) {
    await db.run(`INSERT INTO login_attempts (key, n, first_at) VALUES (?, 1, now())
      ON CONFLICT (key) DO UPDATE SET
        n = CASE WHEN login_attempts.first_at <= now() - ${WINDOW} THEN 1 ELSE login_attempts.n + 1 END,
        first_at = CASE WHEN login_attempts.first_at <= now() - ${WINDOW} THEN now() ELSE login_attempts.first_at END`, key);
    return bad(res, 'Incorrect username or password.', 401);
  }
  await db.run(`DELETE FROM login_attempts WHERE key = ? OR first_at < now() - interval '1 day'`, key);
  if (req.body.role && ['admin', 'vaishnav'].includes(req.body.role) && req.body.role !== u.role)
    return bad(res, u.role === 'admin' ? 'This is an Admin account. Choose "Admin" above to sign in.' : 'This is a Vaishnav account. Choose "Vaishnav" above to sign in.', 403);
  await db.run(`UPDATE users SET last_login = ${NOW} WHERE id = ?`, u.id);
  issue(res, u);
  await log(db, u, 'login', 'user', u.id);
  res.json({ id: u.id, name: u.name, username: u.username, role: u.role });
});
app.post('/api/auth/logout', (req, res) => { res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'strict', secure: PROD }); res.json({ ok: true }); });
app.get('/api/auth/me', auth, (req, res) => res.json(req.user));
app.post('/api/auth/password', auth, async (req, res) => {
  const u = await db.one('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!(await bcrypt.compare(String(req.body.current || ''), u.password_hash))) return bad(res, 'Current password is incorrect.');
  const np = String(req.body.next || '');
  if (np.length < 8) return bad(res, 'New password must be at least 8 characters.');
  await db.run('UPDATE users SET password_hash = ? WHERE id = ?', await bcrypt.hash(np, 12), u.id);
  await log(db, req.user, 'changed password', 'user', u.id);
  res.json({ ok: true });
});

app.use('/api', auth);

// ---------------- live updates ----------------
// Every saved change (add, edit, delete, restore) moves the change counter on by one before the
// reply is sent. Open dashboards ask for the counter every few seconds and reload only when it moved.
app.get('/api/version', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ v: await currentVersion() });
});
app.use('/api', (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const send = res.json.bind(res);
  res.json = body => {
    if (res.statusCode >= 400) return send(body);
    bumpVersion().then(v => { res.set('X-Data-Version', String(v)); send(body); },
      e => { console.error('Could not update the change counter:', e.message); send(body); });
    return res;
  };
  next();
});

// ---------------- users (admin) ----------------
app.get('/api/users', adminOnly, async (req, res) => {
  res.json(await db.all('SELECT id, name, username, role, phone, active, created_at, last_login FROM users ORDER BY role, name'));
});
app.post('/api/users', adminOnly, async (req, res) => {
  const name = str(req.body.name, 120), username = str(req.body.username, 60), password = String(req.body.password || '');
  const role = req.body.role === 'admin' ? 'admin' : 'vaishnav';
  if (!name || !username) return bad(res, 'Name and username are required.');
  if (!/^[a-zA-Z0-9._-]{3,60}$/.test(username)) return bad(res, 'Username: 3+ letters/numbers, no spaces.');
  if (password.length < 8) return bad(res, 'Password must be at least 8 characters.');
  if (await db.one('SELECT 1 FROM users WHERE lower(username) = lower(?)', username)) return bad(res, 'This username is already taken.');
  const id = await db.insert('INSERT INTO users (name, username, password_hash, role, phone) VALUES (?,?,?,?,?)',
    name, username, await bcrypt.hash(password, 12), role, str(req.body.phone, 30));
  await log(db, req.user, `created ${role} login "${username}"`, 'user', id);
  res.json({ id });
});
app.patch('/api/users/:id', adminOnly, async (req, res) => {
  const out = await db.tx(async tx => {
    const u = await tx.one('SELECT * FROM users WHERE id = ? FOR UPDATE', req.params.id);
    if (!u) throw new UserError('User not found.', { cause: 404 });
    const changes = [];
    if (req.body.name !== undefined) { await tx.run('UPDATE users SET name = ? WHERE id = ?', str(req.body.name, 120) || u.name, u.id); changes.push('name'); }
    if (req.body.phone !== undefined) { await tx.run('UPDATE users SET phone = ? WHERE id = ?', str(req.body.phone, 30), u.id); changes.push('phone'); }
    if (req.body.role !== undefined || req.body.active !== undefined) {
      const role = req.body.role !== undefined ? (req.body.role === 'admin' ? 'admin' : 'vaishnav') : u.role;
      const active = req.body.active !== undefined ? (req.body.active ? 1 : 0) : u.active;
      // Lock the admin rows so two admins cannot remove each other at the same moment.
      const admins = (await tx.all("SELECT id FROM users WHERE role = 'admin' AND active = 1 AND id != ? FOR UPDATE", u.id)).length;
      if (u.role === 'admin' && (role !== 'admin' || !active) && admins === 0) throw new UserError('At least one active admin must remain.');
      await tx.run('UPDATE users SET role = ?, active = ? WHERE id = ?', role, active, u.id);
      changes.push(`role=${role}`, active ? 'active' : 'disabled');
    }
    if (req.body.password) {
      if (String(req.body.password).length < 8) throw new UserError('Password must be at least 8 characters.');
      await tx.run('UPDATE users SET password_hash = ? WHERE id = ?', await bcrypt.hash(String(req.body.password), 12), u.id);
      changes.push('password reset');
    }
    if (!changes.length) throw new UserError('Nothing to change.');
    await log(tx, req.user, `updated login "${u.username}" (${changes.join(', ')})`, 'user', u.id);
    return { ok: true };
  });
  res.json(out);
});

// ---------------- donors / accounts ----------------
const DONOR_FIELDS = ['full_name', 'phone', 'email', 'address', 'city', 'state', 'country', 'bank_name', 'account_holder',
  'account_number', 'ifsc', 'swift', 'branch', 'account_type', 'upi_id', 'notes'];
function donorOut(d, user) {
  if (!d) return d;
  return user.role === 'admin' ? d : { ...d, account_number: maskAcc(d.account_number) };
}
app.get('/api/donors', async (req, res) => {
  const q = '%' + (str(req.query.q, 100) || '') + '%';
  const rows = await db.all(`
    SELECT d.*, COUNT(n.id) AS donation_count, COALESCE(SUM(n.amount),0) AS total, MAX(n.date) AS last_date
    FROM donors d LEFT JOIN donations n ON n.donor_id = d.id AND n.deleted_at IS NULL
    WHERE d.deleted_at IS NULL AND (d.full_name ILIKE ? OR COALESCE(d.phone,'') ILIKE ? OR COALESCE(d.city,'') ILIKE ?
          OR d.country ILIKE ? OR COALESCE(d.account_number,'') ILIKE ?)
    GROUP BY d.id ORDER BY d.full_name LIMIT 500`, q, q, q, q, q);
  res.json(rows.map(d => donorOut(d, req.user)));
});
app.get('/api/donors/:id', async (req, res) => {
  const d = await db.one('SELECT * FROM donors WHERE id = ? AND deleted_at IS NULL', req.params.id);
  if (!d) return bad(res, 'Account not found.', 404);
  const donations = await db.all('SELECT * FROM donations WHERE donor_id = ? AND deleted_at IS NULL ORDER BY date DESC, id DESC', d.id);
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
async function insertDonor(runner, o, user) {
  const id = await runner.insert(`INSERT INTO donors (${DONOR_FIELDS.join(',')}, created_by) VALUES (${DONOR_FIELDS.map(() => '?').join(',')}, ?)`,
    ...DONOR_FIELDS.map(f => o[f]), user.id);
  await log(runner, user, `added account "${o.full_name}"`, 'donor', id);
  return id;
}
app.post('/api/donors', async (req, res) => {
  const o = donorPayload(req.body);
  if (!o.full_name) return bad(res, 'Full name is required.');
  res.json({ id: await db.tx(tx => insertDonor(tx, o, req.user)) });
});
app.put('/api/donors/:id', async (req, res) => {
  const o = donorPayload(req.body);
  if (!o.full_name) return bad(res, 'Full name is required.');
  await db.tx(async tx => {
    const d = await tx.one('SELECT * FROM donors WHERE id = ? AND deleted_at IS NULL FOR UPDATE', req.params.id);
    if (!d) throw new UserError('Account not found.', { cause: 404 });
    // Vaishnav sees a masked account number; keep the stored one if it comes back masked.
    if (o.account_number && o.account_number.startsWith('••••')) o.account_number = d.account_number;
    await tx.run(`UPDATE donors SET ${DONOR_FIELDS.map(f => f + ' = ?').join(', ')}, updated_at = ${NOW} WHERE id = ?`,
      ...DONOR_FIELDS.map(f => o[f]), d.id);
    await log(tx, req.user, `edited account "${o.full_name}"`, 'donor', d.id);
  });
  res.json({ ok: true });
});
app.delete('/api/donors/:id', adminOnly, async (req, res) => {
  await db.tx(async tx => {
    const d = await tx.one(`UPDATE donors SET deleted_at = ${NOW}, deleted_by = ? WHERE id = ? AND deleted_at IS NULL RETURNING full_name, id`, req.user.id, req.params.id);
    if (!d) throw new UserError('Account not found.', { cause: 404 });
    await log(tx, req.user, `deleted account "${d.full_name}"`, 'donor', d.id);
  });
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
  if (q.month && /^\d{4}-\d{2}$/.test(q.month)) { where.push("to_char(n.date, 'YYYY-MM') = ?"); args.push(q.month); }
  if (q.country) { where.push('n.country = ?'); args.push(String(q.country)); }
  if (q.state) { where.push('n.state = ?'); args.push(String(q.state)); }
  if (q.mode) { where.push('n.mode = ?'); args.push(String(q.mode)); }
  if (q.festival_id) { where.push('n.festival_id = ?'); args.push(Number(q.festival_id) || 0); }
  if (q.q) {
    const s = '%' + String(q.q).trim() + '%';
    where.push(`(d.full_name ILIKE ? OR n.receipt_no ILIKE ? OR COALESCE(n.transaction_ref,'') ILIKE ? OR COALESCE(n.city,'') ILIKE ?
                 OR COALESCE(n.account_number,'') ILIKE ? OR COALESCE(n.purpose,'') ILIKE ?)`);
    args.push(s, s, s, s, s, s);
  }
  return { where: where.join(' AND '), args };
}
app.get('/api/donations', async (req, res) => {
  const { where, args } = donationFilters(req.query);
  const limit = Math.min(Math.max(Math.floor(Number(req.query.limit)) || 50, 1), 500);
  const page = Math.max(Math.floor(Number(req.query.page)) || 1, 1);
  const base = `FROM donations n JOIN donors d ON d.id = n.donor_id LEFT JOIN festivals f ON f.id = n.festival_id
                LEFT JOIN users u ON u.id = n.created_by WHERE ${where}`;
  const [totals, rows] = await Promise.all([
    db.one(`SELECT COUNT(*) AS count, COALESCE(SUM(n.amount),0) AS total ${base}`, ...args),
    db.all(`SELECT n.*, d.full_name, d.phone AS donor_phone, f.name AS festival_name, u.name AS entered_by
            ${base} ORDER BY n.date DESC, n.id DESC LIMIT ? OFFSET ?`, ...args, limit, (page - 1) * limit),
  ]);
  res.json({ rows: rows.map(r => donationOut(r, req.user)), count: totals.count, total: totals.total, page, limit });
});
app.get('/api/donations/next-receipt', async (req, res) => {
  const y = new Date().getFullYear();
  const prefix = `PH-${y}-`;
  const last = (await db.all('SELECT receipt_no FROM donations WHERE receipt_no ILIKE ? ORDER BY id DESC LIMIT 200', prefix + '%'))
    .map(r => Number(r.receipt_no.slice(prefix.length))).filter(Number.isFinite);
  const next = (last.length ? Math.max(...last) : 0) + 1;
  res.json({ receipt_no: prefix + String(next).padStart(4, '0') });
});
app.get('/api/donations/:id', async (req, res) => {
  const d = await db.one(`SELECT n.*, d.full_name, f.name AS festival_name, u.name AS entered_by FROM donations n
     JOIN donors d ON d.id = n.donor_id LEFT JOIN festivals f ON f.id = n.festival_id LEFT JOIN users u ON u.id = n.created_by
     WHERE n.id = ? AND n.deleted_at IS NULL`, req.params.id);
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
  if (o.amount >= 1e12) return 'Amount is too large.';
  return null;
}
app.post('/api/donations', async (req, res) => {
  const o = donationPayload(req.body);
  const id = await db.tx(async tx => {
    if (!o.donor_id) {
      // New vaishnav: create the account from the same form.
      const d = donorPayload({ ...req.body.donor, country: req.body.donor?.country || o.country, city: req.body.donor?.city || o.city,
        state: req.body.donor?.state || o.state, bank_name: o.bank_name, account_holder: o.account_holder,
        account_number: o.account_number, ifsc: o.ifsc, swift: o.swift, branch: o.branch });
      if (!d.full_name) throw new UserError('Vaishnav full name is required.');
      const err = validateDonation(o);   // check the entry before creating the account
      if (err) throw new UserError(err);
      o.donor_id = await insertDonor(tx, d, req.user);
    } else {
      const donor = await tx.one('SELECT account_number FROM donors WHERE id = ? AND deleted_at IS NULL', o.donor_id);
      if (!donor) throw new UserError('Selected account not found.');
      if (o.account_number && o.account_number.startsWith('••••')) o.account_number = donor.account_number;
    }
    const err = validateDonation(o);
    if (err) throw new UserError(err);
    if (await tx.one('SELECT 1 FROM donations WHERE receipt_no = ? AND deleted_at IS NULL', o.receipt_no))
      throw new UserError(`Receipt number ${o.receipt_no} already exists.`);
    // If someone else saves the same receipt number at this very moment, the unique index stops the second one.
    const newId = await tx.insert(`INSERT INTO donations (${DON_FIELDS.join(',')}, created_by) VALUES (${DON_FIELDS.map(() => '?').join(',')}, ?)`,
      ...DON_FIELDS.map(f => o[f]), req.user.id);
    await log(tx, req.user, `new entry ${o.receipt_no} — INR ${o.amount}`, 'donation', newId);
    return newId;
  });
  res.json({ id });
});
app.put('/api/donations/:id', adminOnly, async (req, res) => {
  await db.tx(async tx => {
    const cur = await tx.one('SELECT * FROM donations WHERE id = ? AND deleted_at IS NULL FOR UPDATE', req.params.id);
    if (!cur) throw new UserError('Entry not found.', { cause: 404 });
    const o = donationPayload({ ...cur, ...req.body });
    const err = validateDonation(o);
    if (err) throw new UserError(err);
    if (await tx.one('SELECT 1 FROM donations WHERE receipt_no = ? AND deleted_at IS NULL AND id != ?', o.receipt_no, cur.id))
      throw new UserError(`Receipt number ${o.receipt_no} already exists.`);
    await tx.run(`UPDATE donations SET ${DON_FIELDS.map(f => f + ' = ?').join(', ')}, updated_at = ${NOW} WHERE id = ?`,
      ...DON_FIELDS.map(f => o[f]), cur.id);
    await log(tx, req.user, `edited entry ${o.receipt_no} (was INR ${cur.amount}, now INR ${o.amount})`, 'donation', cur.id);
  });
  res.json({ ok: true });
});
app.delete('/api/donations/:id', adminOnly, async (req, res) => {
  await db.tx(async tx => {
    const cur = await tx.one(`UPDATE donations SET deleted_at = ${NOW}, deleted_by = ?, delete_reason = ?
       WHERE id = ? AND deleted_at IS NULL RETURNING id, receipt_no, amount`, req.user.id, str(req.body?.reason, 300), req.params.id);
    if (!cur) throw new UserError('Entry not found.', { cause: 404 });
    await log(tx, req.user, `deleted entry ${cur.receipt_no} — INR ${cur.amount}`, 'donation', cur.id, req.body?.reason);
  });
  res.json({ ok: true });
});

// ---------------- places (country / state / city) ----------------
app.get('/api/reports/places', async (req, res) => {
  const { where, args } = donationFilters({ from: req.query.from, to: req.query.to, month: req.query.month });
  const base = `FROM donations n JOIN donors d ON d.id = n.donor_id WHERE ${where}`;
  const [countries, places] = await Promise.all([
    db.all(`SELECT n.country, COUNT(*) AS count, SUM(n.amount) AS total, COUNT(DISTINCT n.donor_id) AS donors
            ${base} GROUP BY n.country ORDER BY total DESC`, ...args),
    db.all(`SELECT n.country, COALESCE(n.state,'—') AS state, COALESCE(n.city,'—') AS city, COUNT(*) AS count, SUM(n.amount) AS total
            ${base} GROUP BY n.country, n.state, n.city ORDER BY n.country, total DESC`, ...args),
  ]);
  const grand = countries.reduce((s, c) => s + c.total, 0);
  res.json({ countries, places, grand });
});

// ---------------- dashboard ----------------
const monthKey = d => d.toISOString().slice(0, 7);
const FEST_DAY = `COALESCE(date, created_at::date)`;   // festival expense without a date counts on the day it was entered
app.get('/api/dashboard', async (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date();
  const thisM = monthKey(now);
  const lastM = monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const sumM = (table, m) => db.one(`SELECT COALESCE(SUM(amount),0) s, COUNT(*) c FROM ${table} WHERE deleted_at IS NULL AND to_char(date, 'YYYY-MM') = ?`, m);
  const [upcoming, recent, thisDon, accounts, countries] = await Promise.all([
    db.all(`SELECT f.*, (SELECT COALESCE(SUM(amount),0) FROM festival_expenses e WHERE e.festival_id = f.id AND e.deleted_at IS NULL) AS spent
       FROM festivals f WHERE f.deleted_at IS NULL AND COALESCE(f.end_date, f.date) >= ? ORDER BY f.date LIMIT 8`, today),
    db.all(`SELECT n.id, n.receipt_no, n.date, n.amount, n.city, n.country, n.mode, d.full_name
       FROM donations n JOIN donors d ON d.id = n.donor_id WHERE n.deleted_at IS NULL ORDER BY n.date DESC, n.id DESC LIMIT 8`),
    sumM('donations', thisM),
    db.one('SELECT COUNT(*) c FROM donors WHERE deleted_at IS NULL'),
    db.one('SELECT COUNT(DISTINCT country) c FROM donations WHERE deleted_at IS NULL'),
  ]);
  const out = {
    role: req.user.role, upcoming, recent,
    counts: { entriesThisMonth: thisDon.c, accounts: accounts.c, countries: countries.c, festivals: upcoming.length },
  };
  if (req.user.role === 'admin') {
    const [allIn, allOut, festOut, lastDon, expM, festM, months] = await Promise.all([
      db.one('SELECT COALESCE(SUM(amount),0) s, COUNT(*) c FROM donations WHERE deleted_at IS NULL'),
      db.one('SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE deleted_at IS NULL'),
      db.one('SELECT COALESCE(SUM(amount),0) s FROM festival_expenses WHERE deleted_at IS NULL'),
      sumM('donations', lastM),
      sumM('expenses', thisM),
      db.one(`SELECT COALESCE(SUM(amount),0) s FROM festival_expenses WHERE deleted_at IS NULL AND to_char(${FEST_DAY}, 'YYYY-MM') = ?`, thisM),
      monthlySeries(12),
    ]);
    out.money = {
      allTime: allIn.s, allTimeCount: allIn.c,
      thisMonth: thisDon.s, lastMonth: lastDon.s,
      expensesThisMonth: expM.s + festM.s,
      expensesAll: allOut.s + festOut.s,
      balance: allIn.s - allOut.s - festOut.s,
    };
    out.months = months;
  }
  res.json(out);
});

async function monthlySeries(n) {
  const now = new Date();
  const months = [];
  for (let i = n - 1; i >= 0; i--) months.push(monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  const q = async sql => Object.fromEntries((await db.all(sql, months[0])).map(r => [r.m, r]));
  const [inc, ex, fx] = await Promise.all([
    q(`SELECT to_char(date, 'YYYY-MM') m, SUM(amount) s, COUNT(*) c FROM donations WHERE deleted_at IS NULL AND to_char(date, 'YYYY-MM') >= ? GROUP BY 1`),
    q(`SELECT to_char(date, 'YYYY-MM') m, SUM(amount) s FROM expenses WHERE deleted_at IS NULL AND to_char(date, 'YYYY-MM') >= ? GROUP BY 1`),
    q(`SELECT to_char(${FEST_DAY}, 'YYYY-MM') m, SUM(amount) s FROM festival_expenses WHERE deleted_at IS NULL AND to_char(${FEST_DAY}, 'YYYY-MM') >= ? GROUP BY 1`),
  ]);
  return months.map(m => ({ month: m, donations: inc[m]?.s || 0, count: inc[m]?.c || 0, expenses: (ex[m]?.s || 0) + (fx[m]?.s || 0) }));
}

// ---------------- revenue (admin) ----------------
app.get('/api/reports/revenue', adminOnly, async (req, res) => {
  const [months, byMode, byPurpose, topDonors, byCategory, years] = await Promise.all([
    monthlySeries(Math.min(Math.max(Math.floor(Number(req.query.months)) || 12, 1), 36)),
    db.all(`SELECT mode, COUNT(*) c, SUM(amount) s FROM donations WHERE deleted_at IS NULL GROUP BY mode ORDER BY s DESC`),
    db.all(`SELECT COALESCE(purpose,'General') purpose, COUNT(*) c, SUM(amount) s FROM donations WHERE deleted_at IS NULL GROUP BY COALESCE(purpose,'General') ORDER BY s DESC`),
    db.all(`SELECT d.id, d.full_name, d.city, d.country, COUNT(n.id) c, SUM(n.amount) s FROM donations n JOIN donors d ON d.id = n.donor_id
       WHERE n.deleted_at IS NULL GROUP BY d.id ORDER BY s DESC LIMIT 10`),
    db.all(`SELECT category, COUNT(*) c, SUM(amount) s FROM expenses WHERE deleted_at IS NULL GROUP BY category ORDER BY s DESC`),
    db.all(`SELECT to_char(date, 'YYYY') y, SUM(amount) s, COUNT(*) c FROM donations WHERE deleted_at IS NULL GROUP BY 1 ORDER BY 1 DESC`),
  ]);
  res.json({ months, byMode, byPurpose, topDonors, byCategory, years });
});

// ---------------- haveli expenses (admin) ----------------
app.get('/api/expenses', adminOnly, async (req, res) => {
  const where = ['e.deleted_at IS NULL'], args = [];
  if (req.query.month && /^\d{4}-\d{2}$/.test(req.query.month)) { where.push("to_char(e.date, 'YYYY-MM') = ?"); args.push(req.query.month); }
  if (req.query.q) { const s = '%' + req.query.q + '%'; where.push("(e.category ILIKE ? OR COALESCE(e.description,'') ILIKE ? OR COALESCE(e.paid_to,'') ILIKE ?)"); args.push(s, s, s); }
  const rows = await db.all(`SELECT e.*, u.name AS entered_by FROM expenses e LEFT JOIN users u ON u.id = e.created_by
                             WHERE ${where.join(' AND ')} ORDER BY e.date DESC, e.id DESC LIMIT 1000`, ...args);
  res.json({ rows, total: rows.reduce((s, r) => s + r.amount, 0) });
});
app.post('/api/expenses', adminOnly, async (req, res) => {
  const o = { date: str(req.body.date, 10), category: str(req.body.category, 80), description: str(req.body.description, 500),
    amount: num(req.body.amount), paid_to: str(req.body.paid_to, 120), paid_by: str(req.body.paid_by, 120),
    mode: str(req.body.mode, 40), bill_no: str(req.body.bill_no, 60) };
  if (!isDate(o.date) || !o.category || !(o.amount > 0)) return bad(res, 'Date, category and a positive amount are required.');
  if (o.amount >= 1e12) return bad(res, 'Amount is too large.');
  const id = await db.tx(async tx => {
    const id = await tx.insert(`INSERT INTO expenses (date, category, description, amount, paid_to, paid_by, mode, bill_no, created_by)
                                VALUES (?,?,?,?,?,?,?,?,?)`, o.date, o.category, o.description, o.amount, o.paid_to, o.paid_by, o.mode, o.bill_no, req.user.id);
    await log(tx, req.user, `expense ${o.category} — INR ${o.amount}`, 'expense', id);
    return id;
  });
  res.json({ id });
});
app.delete('/api/expenses/:id', adminOnly, async (req, res) => {
  await db.tx(async tx => {
    const e = await tx.one(`UPDATE expenses SET deleted_at = ${NOW}, deleted_by = ?, delete_reason = ?
       WHERE id = ? AND deleted_at IS NULL RETURNING id, category, amount`, req.user.id, str(req.body?.reason, 300), req.params.id);
    if (!e) throw new UserError('Expense not found.', { cause: 404 });
    await log(tx, req.user, `deleted expense ${e.category} — INR ${e.amount}`, 'expense', e.id, req.body?.reason);
  });
  res.json({ ok: true });
});

// ---------------- festivals ----------------
const FEST_FIELDS = ['name', 'date', 'end_date', 'description', 'responsible_person', 'responsible_phone', 'budget', 'status'];
function festPayload(b) {
  return { name: str(b.name, 150), date: str(b.date, 10), end_date: isDate(b.end_date) ? b.end_date : null, description: str(b.description, 2000),
    responsible_person: str(b.responsible_person, 150), responsible_phone: str(b.responsible_phone, 30), budget: num(b.budget) || null,
    status: ['planned', 'in-progress', 'completed', 'cancelled'].includes(b.status) ? b.status : 'planned' };
}
app.get('/api/festivals', async (req, res) => {
  res.json(await db.all(`SELECT f.*, u.name AS created_by_name,
      (SELECT COALESCE(SUM(amount),0) FROM festival_expenses e WHERE e.festival_id = f.id AND e.deleted_at IS NULL) AS spent,
      (SELECT COUNT(*) FROM festival_expenses e WHERE e.festival_id = f.id AND e.deleted_at IS NULL) AS expense_count
    FROM festivals f LEFT JOIN users u ON u.id = f.created_by WHERE f.deleted_at IS NULL ORDER BY f.date`));
});
app.get('/api/festivals/:id', async (req, res) => {
  const f = await db.one('SELECT f.*, u.name AS created_by_name FROM festivals f LEFT JOIN users u ON u.id = f.created_by WHERE f.id = ? AND f.deleted_at IS NULL', req.params.id);
  if (!f) return bad(res, 'Festival not found.', 404);
  f.expenses = await db.all(`SELECT e.*, u.name AS entered_by FROM festival_expenses e LEFT JOIN users u ON u.id = e.created_by
                             WHERE e.festival_id = ? AND e.deleted_at IS NULL ORDER BY e.date, e.id`, f.id);
  f.spent = f.expenses.reduce((s, e) => s + e.amount, 0);
  res.json(f);
});
app.post('/api/festivals', async (req, res) => {
  const o = festPayload(req.body);
  if (!o.name || !isDate(o.date)) return bad(res, 'Festival name and date are required.');
  const id = await db.tx(async tx => {
    const id = await tx.insert(`INSERT INTO festivals (${FEST_FIELDS.join(',')}, created_by) VALUES (${FEST_FIELDS.map(() => '?').join(',')}, ?)`,
      ...FEST_FIELDS.map(f => o[f]), req.user.id);
    await log(tx, req.user, `added festival "${o.name}" (${o.date})`, 'festival', id);
    return id;
  });
  res.json({ id });
});
app.put('/api/festivals/:id', async (req, res) => {
  await db.tx(async tx => {
    const f = await tx.one('SELECT * FROM festivals WHERE id = ? AND deleted_at IS NULL FOR UPDATE', req.params.id);
    if (!f) throw new UserError('Festival not found.', { cause: 404 });
    const o = festPayload({ ...f, ...req.body });
    if (!o.name || !isDate(o.date)) throw new UserError('Festival name and date are required.');
    await tx.run(`UPDATE festivals SET ${FEST_FIELDS.map(x => x + ' = ?').join(', ')}, updated_at = ${NOW} WHERE id = ?`, ...FEST_FIELDS.map(x => o[x]), f.id);
    await log(tx, req.user, `edited festival "${o.name}"`, 'festival', f.id);
  });
  res.json({ ok: true });
});
app.delete('/api/festivals/:id', adminOnly, async (req, res) => {
  await db.tx(async tx => {
    const f = await tx.one(`UPDATE festivals SET deleted_at = ${NOW}, deleted_by = ? WHERE id = ? AND deleted_at IS NULL RETURNING id, name`, req.user.id, req.params.id);
    if (!f) throw new UserError('Festival not found.', { cause: 404 });
    await log(tx, req.user, `deleted festival "${f.name}"`, 'festival', f.id);
  });
  res.json({ ok: true });
});
app.post('/api/festivals/:id/expenses', async (req, res) => {
  const o = { item: str(req.body.item, 200), amount: num(req.body.amount), spent_by: str(req.body.spent_by, 150),
    paid_to: str(req.body.paid_to, 150), date: isDate(req.body.date) ? req.body.date : null, notes: str(req.body.notes, 500) };
  if (!o.item || !(o.amount > 0)) return bad(res, 'Item and a positive amount are required.');
  if (o.amount >= 1e12) return bad(res, 'Amount is too large.');
  const id = await db.tx(async tx => {
    const f = await tx.one('SELECT * FROM festivals WHERE id = ? AND deleted_at IS NULL', req.params.id);
    if (!f) throw new UserError('Festival not found.', { cause: 404 });
    const id = await tx.insert(`INSERT INTO festival_expenses (festival_id, date, item, amount, spent_by, paid_to, notes, created_by) VALUES (?,?,?,?,?,?,?,?)`,
      f.id, o.date || f.date, o.item, o.amount, o.spent_by, o.paid_to, o.notes, req.user.id);
    await log(tx, req.user, `festival "${f.name}": ${o.item} — INR ${o.amount}${o.spent_by ? ' by ' + o.spent_by : ''}`, 'festival_expense', id);
    return id;
  });
  res.json({ id });
});
app.delete('/api/festival-expenses/:id', adminOnly, async (req, res) => {
  await db.tx(async tx => {
    const e = await tx.one(`UPDATE festival_expenses SET deleted_at = ${NOW}, deleted_by = ? WHERE id = ? AND deleted_at IS NULL RETURNING id, item, amount`, req.user.id, req.params.id);
    if (!e) throw new UserError('Expense not found.', { cause: 404 });
    await log(tx, req.user, `deleted festival expense ${e.item} — INR ${e.amount}`, 'festival_expense', e.id);
  });
  res.json({ ok: true });
});

// ---------------- statements (admin) ----------------
app.get('/api/statements/pdf', adminOnly, async (req, res) => {
  let from = req.query.from, to = req.query.to, label;
  if (req.query.month && /^\d{4}-\d{2}$/.test(req.query.month)) {
    const [y, m] = req.query.month.split('-').map(Number);
    from = `${req.query.month}-01`;
    to = `${req.query.month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
    label = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  if (!isDate(from) || !isDate(to)) return bad(res, 'Choose a month or a date range.');
  const [donations, expenses] = await Promise.all([
    db.all(`SELECT n.*, d.full_name FROM donations n JOIN donors d ON d.id = n.donor_id
       WHERE n.deleted_at IS NULL AND n.date BETWEEN ? AND ? ORDER BY n.date, n.id`, from, to),
    req.query.expenses === '0' ? null : db.all(`
       SELECT date, category AS head, COALESCE(description,'') AS detail, paid_to, amount FROM expenses WHERE deleted_at IS NULL AND date BETWEEN ? AND ?
       UNION ALL
       SELECT COALESCE(e.date, e.created_at::date), 'Festival: ' || f.name, e.item || COALESCE(' (by ' || e.spent_by || ')',''), e.paid_to, e.amount
         FROM festival_expenses e JOIN festivals f ON f.id = e.festival_id WHERE e.deleted_at IS NULL AND COALESCE(e.date, e.created_at::date) BETWEEN ? AND ?
       ORDER BY 1`, from, to, from, to),
  ]);
  await log(db, req.user, `downloaded statement ${from} to ${to}`, 'statement');
  const fname = `Paneli-Haveli-Statement-${req.query.month || from + '_' + to}.pdf`;
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${fname}"` });
  await monthlyStatementPdf(res, { from, to, label: label || `${from} to ${to}`, donations, expenses, generatedBy: req.user.name });
});

app.get('/api/export/donations.csv', adminOnly, async (req, res) => {
  const { where, args } = donationFilters(req.query);
  const rows = await db.all(`SELECT n.receipt_no, n.date, d.full_name, n.amount, n.foreign_currency, n.foreign_amount, n.mode, n.transaction_ref,
     n.purpose, n.city, n.state, n.country, n.bank_name, n.account_holder, n.account_number, n.ifsc, n.swift, n.branch, n.notes
     FROM donations n JOIN donors d ON d.id = n.donor_id WHERE ${where} ORDER BY n.date, n.id`, ...args);
  const cols = rows.length ? Object.keys(rows[0]) : ['receipt_no'];
  const esc = v => v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const csv = '﻿' + [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n');
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="paneli-haveli-donations.csv"' });
  await log(db, req.user, `exported ${rows.length} entries to CSV`, 'export');
  res.send(csv);
});

// Full copy of all data (every table, deleted rows included) as one JSON file.
// It can be loaded back into an empty database with "npm run db:restore".
app.get('/api/export/all.json', adminOnly, async (req, res) => {
  await log(db, req.user, 'downloaded a full data copy', 'backup');
  const day = new Date().toISOString().slice(0, 10);
  res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="paneli-haveli-data-${day}.json"` });
  await writeDump(db, chunk => res.write(chunk));
  res.end();
});

// ---------------- history / activity, archive (admin) ----------------
app.get('/api/activity', adminOnly, async (req, res) => {
  const limit = Math.min(Math.max(Math.floor(Number(req.query.limit)) || 200, 1), 1000);
  res.json(await db.all('SELECT * FROM activity_log ORDER BY id DESC LIMIT ?', limit));
});
app.get('/api/archive', adminOnly, async (req, res) => {
  const [donations, expenses, donors, festivals] = await Promise.all([
    db.all(`SELECT n.id, n.receipt_no, n.date, n.amount, n.deleted_at, n.delete_reason, d.full_name, u.name AS deleted_by_name
      FROM donations n JOIN donors d ON d.id = n.donor_id LEFT JOIN users u ON u.id = n.deleted_by WHERE n.deleted_at IS NOT NULL ORDER BY n.deleted_at DESC`),
    db.all(`SELECT e.id, e.date, e.category, e.amount, e.deleted_at, e.delete_reason, u.name AS deleted_by_name
      FROM expenses e LEFT JOIN users u ON u.id = e.deleted_by WHERE e.deleted_at IS NOT NULL ORDER BY e.deleted_at DESC`),
    db.all(`SELECT id, full_name, city, country, deleted_at FROM donors WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`),
    db.all(`SELECT id, name, date, deleted_at FROM festivals WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`),
  ]);
  res.json({ donations, expenses, donors, festivals });
});
const RESTORABLE = { donations: 'donations', expenses: 'expenses', donors: 'donors', festivals: 'festivals' };
app.post('/api/archive/:entity/:id/restore', adminOnly, async (req, res) => {
  const t = RESTORABLE[req.params.entity];
  if (!t) return bad(res, 'Unknown type.');
  await db.tx(async tx => {
    const row = await tx.one(`SELECT * FROM ${t} WHERE id = ? AND deleted_at IS NOT NULL FOR UPDATE`, req.params.id);
    if (!row) throw new UserError('Not found in archive.', { cause: 404 });
    if (t === 'donations' && await tx.one('SELECT 1 FROM donations WHERE receipt_no = ? AND deleted_at IS NULL', row.receipt_no))
      throw new UserError(`Receipt ${row.receipt_no} is already in use by another entry.`);
    const extra = (t === 'donations' || t === 'expenses') ? ', delete_reason = NULL' : '';
    await tx.run(`UPDATE ${t} SET deleted_at = NULL, deleted_by = NULL${extra} WHERE id = ?`, row.id);
    await log(tx, req.user, `restored ${t.replace(/s$/, '')} #${row.id}`, t, row.id);
  });
  res.json({ ok: true });
});

app.use('/api', (req, res) => bad(res, 'Not found.', 404));

// ---------------- static site + app ----------------
// On Vercel, files in public/ are served by its CDN and express.static is skipped; locally it serves them.
app.use(express.static(PUBLIC, { extensions: ['html'], maxAge: PROD ? '1h' : 0 }));
// Pages the app itself must answer (read once at start; included in the Vercel function by vercel.json).
const page = (file, fallback) => { try { return fs.readFileSync(path.join(PUBLIC, file), 'utf8'); } catch { return fallback; } };
// On Vercel "/" and "/app/" can reach this function, where express.static does nothing.
const INDEX_HTML = page('index.html', null);
const APP_HTML = page('app/index.html', null);
const NOT_FOUND = page('404.html', '<!DOCTYPE html><meta charset="utf-8"><title>Page not found — Paneli Haveli</title><h1>Page not found</h1><p><a href="/">Go to the website</a></p>');
const sendPage = html => (req, res, next) => html ? res.type('html').send(html) : next();
app.get('/', sendPage(INDEX_HTML));
// "/app" also matches "/app/", so no redirect here: both get the app page (its links are absolute).
app.get(['/app', '/app/{*rest}'], sendPage(APP_HTML));
app.use((req, res) => res.status(404).type('html').send(NOT_FOUND));

// ---------------- errors ----------------
// Database errors become clear messages; the technical detail goes to the server log only.
app.use((err, req, res, next) => {
  if (res.headersSent) { console.error(err); return res.end(); }
  res.removeHeader('Content-Disposition');   // an error must not arrive as a "download" (e.g. a PDF that failed)
  if (err instanceof UserError) return bad(res, err.message, err.cause === 404 ? 404 : 400);
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') return bad(res, 'The request could not be read.', err.status || 400);
  switch (err.code) {
    case '23505': {   // unique: receipt number or username taken
      if (err.constraint === 'ux_donation_receipt') {
        const m = /\(receipt_no\)=\((.*)\)/.exec(err.detail || '');
        return bad(res, `Receipt number ${m ? m[1] : ''} already exists.`.replace('  ', ' '));
      }
      if (err.constraint === 'ux_users_username') return bad(res, 'This username is already taken.');
      return bad(res, 'This record already exists.');
    }
    case '22007': case '22008': return bad(res, 'A valid date is required.');
    case '22P02': case '22003': return bad(res, 'Not found.', 404);           // e.g. /api/donations/abc
    case '23503': return bad(res, 'A linked record (account or festival) was not found.');
    case '23514': return bad(res, 'Some values are not valid. Amounts must be greater than zero.');
    case '42P01': console.error('Database tables are missing. Run "npm run db:setup" once.'); break;
  }
  if (['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', '57P01', '53300'].includes(err.code) || /timeout|Connection terminated/i.test(err.message || '')) {
    console.error('Database not reachable:', err.message);
    return bad(res, 'The database is not reachable right now. Please try again in a moment.', 503);
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

module.exports = app;
