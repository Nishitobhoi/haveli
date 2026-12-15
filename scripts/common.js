'use strict';
// Shared bits for the data scripts. Never prints the password from DATABASE_URL.
const { TABLES, MONEY_TABLES } = require('../server/schema');

function target() {
  try { const u = new URL(process.env.DATABASE_URL); return `database "${u.pathname.slice(1)}" on ${u.hostname}`; }
  catch { return 'the database in DATABASE_URL'; }
}

function report(s) {
  for (const t of TABLES) {
    const m = MONEY_TABLES.includes(t) ? `   total ₹${s.money[t].all} (not deleted: ₹${s.money[t].active})` : '';
    console.log(`    ${t.padEnd(18)} ${String(s.counts[t]).padStart(7)} rows${m}`);
  }
}

module.exports = { target, report };
