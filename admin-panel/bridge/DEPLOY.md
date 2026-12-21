# Deploying the bridge on the BLR1 admin server (Option A)

Architecture: the bridge runs **next to the admin panel on BLR1**, listens on `127.0.0.1:4100` only, and talks to the existing
**MongoDB Atlas** database `ai_photography` (the one the Android backend on NYC1 already uses).
Nothing on NYC1 changes: no files, `.env`, PM2 process or API. The bridge reads two collections (`usages`, `generationhistories`)
and its only write is `$inc` on `usages.tokens`, the same field the Android backend reads, so the app shows the new balance
the next time it calls `register-device` or generates an image.

```
Postman / admin UI -> admin panel (BLR1, :3010) -> http://127.0.0.1:4100 (bridge, BLR1) -> MongoDB Atlas (ai_photography)
Android app (NYC1 backend) -> MongoDB Atlas   (unchanged)
```

HTTPS is not needed: `BRIDGE_URL=http://127.0.0.1:4100` is allowed by the admin panel because it is localhost, and the port is
not reachable from outside. Do not add an nginx rule for it.

## 0. Before you start
- Find BLR1's public IP: `curl -4 ifconfig.me` on the server.
- Check Node: `node -v` (needs 18 or newer).

## 1. Database user (Atlas), least privilege
Atlas -> Database Access -> **Custom Roles** -> Add:
- `ai_photography.usages`: actions `find`, `update`
- `ai_photography.generationhistories`: action `find`

Then **Add New Database User** (password auth, long random password) with only that custom role.
Do not give it a built-in role such as readWrite. Do not reuse the Android backend's user.

## 2. Atlas network access
Atlas -> Network Access -> **Add IP Address** -> BLR1's IP (comment: "admin bridge"). Do not use 0.0.0.0/0.
Leave the existing NYC1 entry as it is.

## 3. Copy and configure (on BLR1)
```bash
cd /var/www/admin-panel/admin-panel/bridge        # the bridge/ folder comes with the project
cp .env.example .env && chmod 600 .env
# fill MONGODB_URI (the bridge user from step 1), MONGODB_DB=ai_photography and BRIDGE_KEY, e.g. with:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Edit `.env` in an editor; do not paste the key or the URI into chat or shell history.

## 4. Install and test (no database needed for tests)
```bash
npm install --omit=dev
node --test "test/*.test.mjs"      # also: npm test (the tests use a fake database)
```

## 5. Start with PM2
```bash
pm2 start ecosystem.config.cjs && pm2 save
pm2 logs aiphoto-bridge --lines 20       # expect: Admin bridge listening on http://127.0.0.1:4100
ss -ltnp | grep 4100                      # must show 127.0.0.1:4100, never 0.0.0.0
```

## 6. Read-only checks (the key is read from .env, not typed)
```bash
curl -s http://127.0.0.1:4100/health                                   # {"ok":true}
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:4100/devices # 401 without the key
KEY=$(grep '^BRIDGE_KEY=' .env | cut -d= -f2-)
curl -s -H "Authorization: Bearer $KEY" http://127.0.0.1:4100/devices/totals
curl -s -H "Authorization: Bearer $KEY" http://127.0.0.1:4100/devices/<DEVICE_ID>   # your own device id
unset KEY
```
`/devices/<id>` returns 404 if that device never opened the app. These are all reads.

## 7. Point the admin panel at the bridge
In the admin panel's `.env.local` on BLR1 add (same key as the bridge's `.env`):
```
BRIDGE_URL=http://127.0.0.1:4100
BRIDGE_KEY=<same value as bridge/.env>
```
`MONGODB_URI` / `MONGO_SSH_TARGET` are not used while both BRIDGE values are set; leave or remove them. Then:
```bash
pm2 restart admin-panel
```
Check in Postman: `GET /api/admin/devices/<DEVICE_ID>` -> `exists: true`. Then give a small amount (for example +1) with
`POST /api/admin/devices/<DEVICE_ID>/coins` and confirm the balance in the app.

## Rollback
Remove `BRIDGE_URL` and `BRIDGE_KEY` from the admin `.env.local`, `pm2 restart admin-panel`, `pm2 delete aiphoto-bridge && pm2 save`.
The database is untouched by the bridge apart from the token changes you made on purpose.

## Troubleshooting
- `MongoDB connection failed` in the logs: Atlas IP allowlist (step 2) or wrong URI/password.
- Admin shows "The bridge rejected the key": the two `BRIDGE_KEY` values differ.
- `bridge error` (502): see `pm2 logs aiphoto-bridge`.
- 404 for a device: it never opened the app. Ask the user to open it once.
