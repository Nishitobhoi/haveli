'use strict';
// "npm run db:export [-- file.json]" — saves a full data copy from DATABASE_URL to a file on this computer.
// Same format as the "Download full data" button; no size limit.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const { db, pool } = require('../server/db');
const { writeDump } = require('../server/dump');
const { target, report } = require('./common');

const file = process.argv.slice(2).find(a => !a.startsWith('--')) || `paneli-haveli-data-${new Date().toISOString().slice(0, 10)}.json`;

(async () => {
  console.log(`  Exporting ${target()} to ${file}`);
  const fd = fs.openSync(file, 'wx');   // never overwrite an existing file
  try { report(await writeDump(db, chunk => fs.writeSync(fd, chunk))); }
  finally { fs.closeSync(fd); }
  console.log('  Done.');
})().catch(e => { console.error('\n  Export failed: ' + e.message + '\n'); process.exitCode = 1; })
  .finally(() => pool.end());
