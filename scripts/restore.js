'use strict';
// "npm run db:restore -- <file.json> [--replace]"
// Loads a full data copy (downloaded from My Account → Data copy, or made with "npm run db:export")
// into the database in DATABASE_URL. Creates the tables if needed. Keeps every id.
// Refuses to touch a database that already has data, unless --replace is given (then it is wiped first).
// Everything happens in one transaction: if any check fails, nothing is changed.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const { db, pool } = require('../server/db');
const { loadDump } = require('../server/dump');
const { target, report } = require('./common');

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--'));
const replace = args.includes('--replace');

(async () => {
  if (!file) throw new Error('Give the data file: npm run db:restore -- paneli-haveli-data-YYYY-MM-DD.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (data?.meta?.app !== 'paneli-haveli') throw new Error('This file is not a Paneli Haveli data copy.');
  console.log(`  Restoring ${file} (made ${data.meta.exported_at}) into ${target()}${replace ? '  — REPLACING its data' : ''}`);
  const r = await db.tx(tx => loadDump(tx, data, { replace }));
  report(r.after);
  console.log('  Restore complete. Row counts and money totals match the file.');
})().catch(e => { console.error('\n  Restore failed: ' + e.message + '\n'); process.exitCode = 1; })
  .finally(() => pool.end());
