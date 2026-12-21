# Catalog & Admin REST API

Base URL: `https://<your-admin-domain>` (local: `http://localhost:3000`)

All responses are JSON. Admin endpoints return `{ "data": ... }` or `{ "error": { "code", "message", "fields?" } }`.

## 1. Public API (used by the Android / iOS app) — read-only

Header on every call: `x-api-key: <CATALOG_API_KEY>`. Optional: `x-platform: android|ios` (or `?platform=`) shows only categories assigned to that app.
Only categories/items that are **published and enabled** are returned, so disabling or deleting in the admin removes them from the app (responses are cached ≤ 30 s).

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/categories` | All active categories (nested: groups contain `children`) |
| GET | `/api/v1/categories/:id` | One category by slug (`id` field) |
| GET | `/api/v1/categories/:id/items?page=1&limit=20` | Content of a category, paginated (max 50) |
| GET | `/api/v1/images?category=<slug>&page=&limit=` | Same content list; without `category` returns everything |
| GET | `/api/v1/images/:id` | One content item |

Errors: `401 UNAUTHORIZED` (bad key), `404 CATEGORY_NOT_FOUND | IMAGE_NOT_FOUND`, `400 VALIDATION_ERROR`, `503 CATALOG_DISABLED` (no key configured).

## 2. Admin API — write access

Auth: `Authorization: Bearer <Supabase access token of an admin>` (or the panel's session cookie). Get a token:

```
curl -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" -H "apikey: $SUPABASE_ANON_KEY" \
  -H "content-type: application/json" -d '{"email":"admin@x.com","password":"..."}'   # -> access_token
```
Roles: `editor`+ may create/update, `admin`+ may delete, `viewer` read only. Every write is audit-logged.
`401` = not signed in, `403` = role too low, `400 VALIDATION_ERROR` (+ `fields`), `404`, `409 CONFLICT` (e.g. slug in use, category still has items).
`:id` may be the UUID **or** the public slug.

| Method | Path | Description |
|---|---|---|
| GET | `/api/admin/categories` | All categories incl. drafts/disabled |
| POST | `/api/admin/categories` | Create. Body: `module_key`*, `name`*, `slug`, `description`, `subtitle`, `image_path`, `parent_id`, `is_group`, `gender`, `platforms` (`["android","ios"]`), `is_active`, `is_published` |
| GET | `/api/admin/categories/:id` | Details |
| PATCH / PUT | `/api/admin/categories/:id` | Partial update (`slug`, `module_key` cannot change). Enable/disable = `is_active`; show/hide in app = `is_published` |
| DELETE | `/api/admin/categories/:id[?cascade=1]` | Refuses if it has sub-categories or items; `cascade=1` also deletes its items |
| GET | `/api/admin/categories/:id/items?page=&limit=` | Items incl. drafts |
| POST | `/api/admin/categories/:id/items` | Create item. Body: `name`*, `slug`, `description`, `preview_path`, `before_path`, `prompt`, `cost_coins`, `aspect_ratio`, `gender`, `is_active`, `is_published`, … |
| GET / PATCH / PUT / DELETE | `/api/admin/items/:id` | Item details / partial update (send `category_id` to move) / delete |

### Coins (admin)

Same auth as above. Balances live in the backend DB (`usages`), so the panel must have it connected (`BRIDGE_URL`/`MONGODB_URI`); otherwise `503 BACKEND_NOT_CONNECTED`.

| Method | Path | Description |
|---|---|---|
| GET | `/api/admin/devices?q=&page=&limit=` | Devices that have used the app, with `tokens` (coins). `q` = part of a device id |
| GET | `/api/admin/devices/:deviceId` | Is this device known? `{ exists, coins, last_used_at, platform, generations_total, recent_generations }` (`exists:false` if never seen) |
| POST | `/api/admin/devices/:deviceId/coins` | Body `{ "delta": 50, "reason": "Support gift" }`. `delta` > 0 gives coins, < 0 takes them (never below 0). Returns `{ balance }`. 404 if the device does not exist yet |
| GET | `/api/admin/coin-costs` | Coins charged per image for each AI feature (`token_cost`) |
| PATCH | `/api/admin/coin-costs/:key` | Body `{ "token_cost": 5 }`. A single template can have its own price: `PATCH /api/admin/items/:id { "cost_coins": 15 }` |

```
curl -X POST $BASE/api/admin/devices/DEVICE123/coins -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{"delta":50,"reason":"Gift"}'
```

**Give tokens (recommended): read the balance, then add once.** Add-only (positive whole number 1..100000), safe to retry.

| Method | Path | Description |
|---|---|---|
| GET | `/api/admin/devices/:deviceId` | Current balance: `{ exists, coins, ... }` |
| POST | `/api/admin/devices/:deviceId/tokens` | Header `Idempotency-Key: <uuid>` (or `request_id` in the body), body `{ "amount": 25, "reason": "Support gift" }`. Returns `{ balance, duplicate, request_id }`. The same key never adds twice (`duplicate:true` returns the first result). 404 device unknown, 409 key reused for another grant or still in progress, 503 bridge/database unavailable (tokens may not have been added: check the balance, then use a NEW key) |

Where the tokens go: if `BACKEND_API_URL` + `BACKEND_ADMIN_KEY` are set, the panel calls the Android backend's admin token API (spec: `BACKEND_ADMIN_TOKEN_API.md`); otherwise it uses the bridge / MongoDB.



Grants are recorded in the admin panel's own table `token_grants` (migration `0006_token_grants.sql`).

```
curl -X POST $BASE/api/admin/devices/DEVICE123/tokens -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" -d '{"amount":25,"reason":"Gift"}'
```

Display order: drag-and-drop in the panel (new rows are appended at the end).
Images: upload with `POST /api/media/upload` (multipart `file`, admin session) and use the returned path in `image_path` / `preview_path`.

Example:
```
curl -X POST $BASE/api/admin/categories -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{"module_key":"hairstyle","name":"Wedding","platforms":["android","ios"],"is_published":true}'
```

## 3. App integration (any client, no app update needed)

Never hardcode categories. On the home/category screen:
1. `GET /api/v1/categories` (with `x-api-key`, `x-platform: android`) → render list from `data[]` (`name`, `image_url`, `subTitle`, `children`).
2. On tap: `GET /api/v1/categories/{id}/items?page=1&limit=20` → render `data[]` (`name`, `preview_url`, `cost_coins`, …), load more while `hasNextPage`.
3. Show loading state, an "empty" state when `data` is `[]`, and an error + retry on non-2xx / network failure. Refresh on screen open.

New/edited/disabled/deleted categories appear in the app within ~30 s, with no APK release.

## 4. Deployment
1. Supabase SQL editor: run `supabase/migrations/0001…0004` in order (additive, no data is deleted).
2. Env (Vercel/host): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (server only), `CATALOG_API_KEY` (long random), `NEXT_PUBLIC_LEGACY_MEDIA_BASE_URL`.
3. `npm run create-admin -- email password "Name"`, then `npm run import:reference` (once) to load the existing catalog.
4. `npm run build && npm start` (or deploy to Vercel). Use HTTPS. Point the app's catalog base URL to `https://<domain>/api/v1`.
