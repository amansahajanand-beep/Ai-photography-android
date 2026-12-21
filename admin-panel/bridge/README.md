# Admin bridge

A tiny Node service you run **on the same server as the backend's MongoDB**. The admin panel calls it over HTTPS with a secret key, so:

- MongoDB stays private (nothing is exposed to the internet).
- The existing backend is not changed.
- The admin panel can run anywhere (your computer, Vercel, any host).

It only reads two collections (`usages`, `generationhistories`) and its only write is an atomic token change that never goes below zero.

## Endpoints (all need `Authorization: Bearer <BRIDGE_KEY>` except `/health`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | liveness check |
| GET | `/devices?q&page&limit` | device list with token balance |
| GET | `/devices/:id` | one device by its exact id (404 if the app never registered it) |
| GET | `/devices/totals` | device count and tokens in circulation |
| GET | `/generations?q&status&page&limit` | generation history |
| GET | `/generations/per-day?days` | counts for the dashboard graph |
| POST | `/devices/:id/tokens` `{ "delta": 10 }` | add or remove tokens |

> Deploying on the admin server with MongoDB Atlas: follow **DEPLOY.md** (the steps below are the older generic ones).
> Tests: `npm test` (fake database, no MongoDB needed).

## Deploy on the server

1. Copy this `bridge/` folder to the server (for example `/opt/aiphoto-bridge`).
2. `cd /opt/aiphoto-bridge && npm install --omit=dev`
3. `cp .env.example .env` and fill it in:
   - `MONGODB_URI`: the same link the backend uses (it points at `127.0.0.1` on the server, which is right here).
   - `MONGODB_DB`: `ai_photography`.
   - `BRIDGE_KEY`: a long random secret: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
4. Run it and keep it running: `pm2 start server.mjs --name aiphoto-bridge && pm2 save`
5. Put HTTPS in front of it (it listens on `127.0.0.1:4100`). With nginx, for example:

   ```nginx
   server {
     server_name bridge.yourdomain.com;
     listen 443 ssl;            # certificate from Let's Encrypt (certbot)
     location / { proxy_pass http://127.0.0.1:4100; proxy_set_header X-Forwarded-For $remote_addr; }
   }
   ```
6. In the admin panel's environment set `BRIDGE_URL=https://bridge.yourdomain.com` and the same `BRIDGE_KEY`, then restart the admin.

## Safer MongoDB user (recommended)

Create a Mongo user for the bridge that can only touch the two collections it needs instead of reusing the backend's user:

```js
use ai_photography
db.createRole({ role: "adminBridge", privileges: [
  { resource: { db: "ai_photography", collection: "usages" }, actions: ["find", "update"] },
  { resource: { db: "ai_photography", collection: "generationhistories" }, actions: ["find"] }
], roles: [] })
db.createUser({ user: "adminbridge", pwd: "<a long random password>", roles: ["adminBridge"] })
```

## Checks
- `curl https://bridge.yourdomain.com/health` returns `{"ok":true}`.
- Without the key every other path returns 401.
- Not yet tested against a real MongoDB; try `/devices/totals` with your key after deploying.
