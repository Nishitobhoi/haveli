'use strict';
// "npm run db:setup" — creates the tables and the first admin. Safe to run again: it never
// changes or deletes existing data, and it creates the admin only when there are no logins yet.
require('dotenv').config({ quiet: true });
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, pool } = require('../server/db');
const { SCHEMA } = require('../server/schema');

(async () => {
  let created = null;
  await db.tx(async tx => {
    await tx.query('SELECT pg_advisory_xact_lock(7203114)');   // two setups at once wait for each other
    await tx.query(SCHEMA);
    if ((await tx.one('SELECT COUNT(*) AS c FROM users')).c > 0) return;
    const username = (process.env.ADMIN_USERNAME || 'admin').trim();
    const fromEnv = process.env.ADMIN_PASSWORD;
    if (fromEnv && fromEnv.trim() === 'change-this-to-a-strong-password')
      throw new Error('ADMIN_PASSWORD is still the example value "change-this-to-a-strong-password". Set a real, strong password and run again.');
    if (fromEnv && fromEnv.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters.');
    // No password in the code: use ADMIN_PASSWORD, or generate a random one.
    const password = fromEnv || crypto.randomBytes(9).toString('base64url');
    await tx.run('INSERT INTO users (name, username, password_hash, role) VALUES (?,?,?,?)',
      'Administrator', username, await bcrypt.hash(password, 12), 'admin');
    await tx.run(`INSERT INTO activity_log (user_name, action, entity) VALUES ('system', ?, 'user')`, `created first admin login "${username}"`);
    created = { username, password: fromEnv ? null : password };
  });
  console.log('  Tables are ready.');
  if (!created) console.log('  Logins already exist, so no admin was created.');
  else if (!created.password) console.log(`  First admin created -> username: ${created.username}  (password: the ADMIN_PASSWORD you set)`);
  else {
    console.log(`  First admin created -> username: ${created.username}  password: ${created.password}`);
    console.log('  This password is shown only once. Log in and change it from "My Account".');
  }
})().catch(e => { console.error('\n  db:setup failed: ' + e.message + '\n'); process.exitCode = 1; })
  .finally(() => pool.end());
