// Optional: run the colony under PM2 (`pm2 start ecosystem.config.cjs`).
module.exports = {
  apps: [
    {
      name: 'ai-colony',
      script: 'src/server.js',
      cwd: __dirname,
      // node:sqlite needs Node 22.5 or newer. If PM2 picks an older Node, set `interpreter` to a newer one.
      node_args: '--disable-warning=ExperimentalWarning',
      env: {
        PORT: '3033',
        TICK_MS: String(60 * 60 * 1000), // one colony day per real hour
        MAX_DAYS: '730', // pause after two colony years so the run can be evaluated
        // COLONY_READ_ONLY: '1', // watch-only viewer for a public page
        // ALLOWED_HOSTS: 'colony.example.com', // your domain, when behind a reverse proxy
      },
      autorestart: true,
      max_restarts: 10,
      min_uptime: '20s',
      kill_timeout: 10000,
      max_memory_restart: '300M',
    },
  ],
};
