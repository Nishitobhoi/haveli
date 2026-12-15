// PM2 process file: keeps the app running and restarts it after crashes or server reboots.
module.exports = {
  apps: [{
    name: 'paneli-haveli',
    script: 'server/index.js',
    node_args: '--experimental-sqlite --disable-warning=ExperimentalWarning',
    env: { NODE_ENV: 'production' },
    max_memory_restart: '400M',
    kill_timeout: 5000,
  }],
};
