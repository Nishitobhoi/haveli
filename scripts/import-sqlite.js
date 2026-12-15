'use strict';
// One-time move from the old SQLite file to Postgres:
//   npm run db:import-sqlite -- path/to/paneli-haveli.db [--replace]
// The SQLite file is opened read-only and never changed. Every id is kept, the id counters are moved
// past the highest id, and row counts and money totals are compared before anything is saved.
require('dotenv').config({ quiet: true });
const { DatabaseSync } = require('node:sqlite');
const { db, pool } = require('../server/db');
const { loadDump, summarize } = require('../server/dump');
const { TABLES } = require('../server/schema');
const { target, report } = require('./common');

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--'));
const replace = args.includes('--replace');

(async () => {
  if (!file) throw new Error('Give the SQLite file: npm run db:import-sqlite -- data/paneli-haveli.db');
  const lite = new DatabaseSync(file, { readOnly: true });
  const tables = {};
  for (const t of TABLES) tables[t] = lite.prepare(`SELECT * FROM ${t} ORDER BY id`).all().map(r => ({ ...r }));
  lite.close();
  const s = summarize(tables);
  console.log(`  Read from ${file}:`); report(s);
  console.log(`  Importing into ${target()}${replace ? '  — REPLACING its data' : ''}`);
  const r = await db.tx(tx => loadDump(tx, { meta: { app: 'paneli-haveli', format: 1 }, tables, summary: s }, { replace }));
  console.log('  Now in Postgres:'); report(r.after);
  console.log('  Import complete. Row counts and money totals match.');
})().catch(e => { console.error('\n  Import failed: ' + e.message + '\n'); process.exitCode = 1; })
  .finally(() => pool.end());
