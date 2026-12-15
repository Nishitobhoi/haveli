'use strict';
// "npm run admin:reset-password" — set a new password for any login (for example a forgotten admin password).
// Asks for the username and the new password (hidden while typing), saves only the password hash,
// writes the reset to the activity log, and clears that login's failed-attempt counter.
// Uses DATABASE_URL from the environment or .env (the live Neon database if .env points there).
require('dotenv').config({ quiet: true });
const readline = require('readline');
const bcrypt = require('bcryptjs');
const { db, pool, log } = require('../server/db');
const { target } = require('./common');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
let muted = false;
rl._writeToOutput = s => { if (!muted) rl.output.write(s); };   // hide what is typed for passwords
rl.on('SIGINT', () => { process.stdout.write('\n  Stopped. Nothing was changed.\n'); process.exit(130); });
const lines = rl[Symbol.asyncIterator]();
async function ask(question, hidden = false) {
  process.stdout.write(question);
  muted = hidden;
  const { value, done } = await lines.next();
  muted = false;
  if (hidden) process.stdout.write('\n');
  if (done) throw new Error('No answer given. Nothing was changed.');
  return value;
}

(async () => {
  console.log(`\n  Reset a password in ${target()}\n`);
  const username = (await ask('  Username (for example admin): ')).trim();
  if (!username) throw new Error('No username given. Nothing was changed.');
  const user = await db.one('SELECT id, name, username, role, active FROM users WHERE lower(username) = lower(?)', username);
  if (!user) throw new Error(`There is no login "${username}". Nothing was changed.`);
  console.log(`  Found: ${user.name} (${user.role})${user.active ? '' : ' — this login is DISABLED; an admin can enable it under Logins'}`);

  const pw = await ask('  New password (at least 8 characters, hidden): ', true);
  if (pw.length < 8) throw new Error('The password must be at least 8 characters. Nothing was changed.');
  const again = await ask('  Type the new password again (hidden): ', true);
  if (again !== pw) throw new Error('The two passwords do not match. Nothing was changed.');

  const hash = await bcrypt.hash(pw, 12);
  await db.tx(async tx => {
    await tx.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, user.id);
    await tx.run("DELETE FROM login_attempts WHERE split_part(key, '|', 2) = ?", user.username.toLowerCase());
    await log(tx, null, `password reset for login "${user.username}" (npm run admin:reset-password)`, 'user', user.id);
  });
  console.log(`\n  ✓ Password changed for "${user.username}". Sign in with the new password.\n`);
})().catch(e => { console.error('\n  ' + e.message + '\n'); process.exitCode = 1; })
  .finally(() => { rl.close(); pool.end(); });
