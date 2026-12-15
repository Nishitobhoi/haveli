// PM2 process file (only for running on your own server instead of Vercel).
// Keeps the app running and restarts it after crashes or server reboots. Needs DATABASE_URL and JWT_SECRET in .env.
module.exports = {
  apps: [{
    name: 'paneli-haveli',
    script: 'server/index.js',
    env: { NODE_ENV: 'production' },
    max_memory_restart: '400M',
    kill_timeout: 5000,
  }],
};
