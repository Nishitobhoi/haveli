'use strict';
// Full data copy (every table, deleted rows included) as one JSON document, and loading it back.
const { SCHEMA, TABLES, MONEY_TABLES } = require('./schema');

const cents = v => Math.round(Number(v || 0) * 100);

// Counts and money totals of a set of tables, used to check that a copy is complete.
function summarize(tables) {
  const s = { counts: {}, money: {} };
  for (const t of TABLES) {
    const rows = tables[t] || [];
    s.counts[t] = rows.length;
    if (MONEY_TABLES.includes(t)) {
      s.money[t] = {
        all: rows.reduce((a, r) => a + cents(r.amount), 0) / 100,
        active: rows.filter(r => !r.deleted_at).reduce((a, r) => a + cents(r.amount), 0) / 100,
      };
    }
  }
  return s;
}

// Write the whole database as JSON through write(chunk), reading from one consistent snapshot.
async function writeDump(db, write) {
  const summary = await db.snapshot(async tx => {
    write(`{"meta":${JSON.stringify({ app: 'paneli-haveli', format: 1, exported_at: new Date().toISOString(), tables: TABLES })},"tables":{`);
    const s = { counts: {}, money: {} };
    for (const [i, t] of TABLES.entries()) {
      write(`${i ? ',' : ''}${JSON.stringify(t)}:[`);
      let last = 0, n = 0, all = 0, active = 0;
      for (;;) {
        const rows = await tx.all(`SELECT * FROM ${t} WHERE id > ? ORDER BY id LIMIT 1000`, last);
        if (!rows.length) break;
        write((n ? ',' : '') + rows.map(r => JSON.stringify(r)).join(','));
        for (const r of rows) { if (r.amount !== undefined) { all += cents(r.amount); if (!r.deleted_at) active += cents(r.amount); } }
        n += rows.length; last = rows[rows.length - 1].id;
      }
      write(']');
      s.counts[t] = n;
      if (MONEY_TABLES.includes(t)) s.money[t] = { all: all / 100, active: active / 100 };
    }
    return s;
  });
  write(`},"summary":${JSON.stringify(summary)}}`);
  return summary;
}

// Load a data copy into the database (inside the caller's transaction). Keeps every id,
// then moves each id counter past the highest id so new records never collide.
async function loadDump(tx, data, { replace = false } = {}) {
  if (!data || typeof data !== 'object' || !data.tables) throw new Error('This file is not a Paneli Haveli data copy (no "tables").');
  await tx.query(SCHEMA);
  const existing = {};
  for (const t of TABLES) existing[t] = (await tx.one(`SELECT COUNT(*) AS c FROM ${t}`)).c;
  const busy = Object.entries(existing).filter(([, c]) => c > 0);
  if (busy.length && !replace) {
    throw new Error(`The target database already has data (${busy.map(([t, c]) => `${t}: ${c}`).join(', ')}). ` +
      'Nothing was changed. To replace it, run again with --replace.');
  }
  if (replace) await tx.query(`TRUNCATE ${TABLES.join(', ')}, login_attempts RESTART IDENTITY CASCADE`);

  for (const t of TABLES) {
    const rows = data.tables[t] || [];
    if (!rows.length) continue;
    const cols = (await tx.all(`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? ORDER BY ordinal_position`, t))
      .map(r => r.column_name).filter(c => rows.some(r => Object.prototype.hasOwnProperty.call(r, c)));
    const per = Math.max(1, Math.floor(30000 / cols.length));
    for (let i = 0; i < rows.length; i += per) {
      const chunk = rows.slice(i, i + per);
      const values = chunk.map(() => `(${cols.map(() => '?').join(',')})`).join(',');
      await tx.query(`INSERT INTO ${t} (${cols.join(',')}) VALUES ${values}`, chunk.flatMap(r => cols.map(c => r[c] ?? null)));
    }
  }
  for (const t of TABLES) {
    await tx.query(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), COALESCE((SELECT MAX(id) FROM ${t}), 0) + 1, false)`);
  }
  await tx.query(`SELECT nextval('data_version_seq')`); // open dashboards will refresh

  // Check: what is now in the database must match the file exactly.
  const want = summarize(data.tables);
  const got = { counts: {}, money: {} };
  for (const t of TABLES) {
    got.counts[t] = (await tx.one(`SELECT COUNT(*) AS c FROM ${t}`)).c;
    if (MONEY_TABLES.includes(t)) {
      const m = await tx.one(`SELECT COALESCE(SUM(amount),0) AS a, COALESCE(SUM(amount) FILTER (WHERE deleted_at IS NULL),0) AS b FROM ${t}`);
      got.money[t] = { all: m.a, active: m.b };
    }
  }
  const problems = [];
  for (const t of TABLES) if (got.counts[t] !== want.counts[t]) problems.push(`${t}: ${got.counts[t]} rows loaded, ${want.counts[t]} expected`);
  for (const t of MONEY_TABLES) for (const k of ['all', 'active'])
    if (cents(got.money[t][k]) !== cents(want.money[t][k])) problems.push(`${t} ${k} total: ${got.money[t][k]} loaded, ${want.money[t][k]} expected`);
  if (data.summary) {
    for (const t of TABLES) if (data.summary.counts?.[t] !== undefined && data.summary.counts[t] !== want.counts[t])
      problems.push(`${t}: the file says ${data.summary.counts[t]} rows but contains ${want.counts[t]}`);
  }
  if (problems.length) throw new Error('Check failed, nothing was saved:\n  ' + problems.join('\n  '));
  return { before: existing, after: got };
}

module.exports = { writeDump, loadDump, summarize };
