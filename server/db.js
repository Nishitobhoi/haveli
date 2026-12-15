'use strict';
// Postgres access (Neon in production, any Postgres locally). Nothing is written to disk.
const { Pool, types } = require('pg');

// Keep the API's value formats the same as before:
types.setTypeParser(1700, v => v === null ? null : parseFloat(v)); // NUMERIC (money)  -> number
types.setTypeParser(20, v => v === null ? null : parseInt(v, 10));  // BIGINT (COUNT/SUM of ints) -> number
types.setTypeParser(1082, v => v);                                  // DATE      -> "YYYY-MM-DD"
types.setTypeParser(1114, v => v);                                  // TIMESTAMP -> "YYYY-MM-DD HH:MM:SS" (UTC)

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Add the Postgres connection string (for example from Neon) to the environment or to .env.');
}

// Full certificate checking, now and after future pg updates: pg 8 treats sslmode=require as
// verify-full, but pg 9 will make "require" skip the certificate check. So any SSL mode that would
// encrypt is turned into an explicit verify-full here (Neon's "?sslmode=require" included).
// A URL without sslmode, or with sslmode=disable (a local Postgres), is left as it is.
function strictSsl(url) {
  let u;
  try { u = new URL(url); } catch { return url; }
  const mode = u.searchParams.get('sslmode');
  if (['prefer', 'require', 'verify-ca'].includes(mode)) {
    u.searchParams.set('sslmode', 'verify-full');
    u.searchParams.delete('uselibpqcompat');
  }
  return u.toString();
}

const pool = new Pool({
  connectionString: strictSsl(process.env.DATABASE_URL),
  max: Number(process.env.PG_POOL_MAX) || (process.env.VERCEL ? 3 : 10),
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 10_000,
});
pool.on('error', e => console.error('Postgres pool error:', e.message)); // an idle connection dropped; the pool replaces it

// Queries are written with "?" placeholders; they are numbered ($1, $2, …) here.
// (None of the app's SQL has a "?" inside a string literal.)
const numbered = text => { let i = 0; return text.replace(/\?/g, () => '$' + (++i)); };

// A "runner" is the pool or one transaction's client; both have .query().
function api(runner) {
  const q = (text, params = []) => runner.query(numbered(text), params);
  return {
    query: q,
    one: async (text, ...params) => (await q(text, params)).rows[0],
    all: async (text, ...params) => (await q(text, params)).rows,
    run: async (text, ...params) => { const r = await q(text, params); return { changes: r.rowCount, rows: r.rows }; },
    // INSERT … and get the new id back.
    insert: async (text, ...params) => (await q(text + ' RETURNING id', params)).rows[0].id,
  };
}

const db = api(pool);

// Run fn on ONE dedicated connection inside a transaction: all of it is saved, or none of it.
db.tx = async (fn, begin = 'BEGIN') => {
  const client = await pool.connect();
  try {
    await client.query(begin);
    const r = await fn(api(client));
    await client.query('COMMIT');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
};

// Read-only view of one moment in time (for full data downloads).
db.snapshot = fn => db.tx(fn, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');

async function log(runner, user, action, entity, entityId, details) {
  await runner.run(`INSERT INTO activity_log (user_id, user_name, action, entity, entity_id, details) VALUES (?,?,?,?,?,?)`,
    user ? user.id : null, user ? user.name : 'system', action, entity || null,
    entityId || null, details ? String(details).slice(0, 1000) : null);
}

// Change counter for live updates.
const bumpVersion = async () => (await db.one('SELECT nextval(\'data_version_seq\') AS v')).v;
const currentVersion = async () => {
  const r = await db.one('SELECT last_value, is_called FROM data_version_seq');
  return r.is_called ? Number(r.last_value) : 0;
};

module.exports = { pool, db, log, bumpVersion, currentVersion, strictSsl };
