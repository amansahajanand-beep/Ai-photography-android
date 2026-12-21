// On the BLR1 admin server, from this folder:   pm2 start ecosystem.config.cjs && pm2 save
// Secrets are read from ./.env (not from this file).
module.exports = {
  apps: [
    {
      name: "aiphoto-bridge",
      script: "server.mjs",
      cwd: __dirname,
      env: { NODE_ENV: "production", HOST: "127.0.0.1", PORT: "4100" },
      max_restarts: 10,
      restart_delay: 3000,
    },
  ],
};
