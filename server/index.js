'use strict';
// Local / own-server start: "npm start". (On Vercel the app is loaded from server.js instead.)
const app = require('./app');
const { db, pool } = require('./db');

const PORT = Number(process.env.PORT) || 3000;

(async () => {
  try {
    const t = await db.one(`SELECT to_regclass('users') AS users, to_regclass('data_version_seq') AS seq`);
    if (!t.users || !t.seq) {
      console.error('\n  The database has no Paneli Haveli tables yet. Run "npm run db:setup" once, then "npm start".\n');
      process.exit(1);
    }
  } catch (e) {
    console.error(`\n  Cannot reach the database: ${e.message}\n  Check DATABASE_URL in .env.\n`);
    process.exit(1);
  }
  const server = app.listen(PORT, () => console.log(`Paneli Haveli running on http://localhost:${PORT}`));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => {
    server.close(() => pool.end().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 4000).unref();
  });
})();
