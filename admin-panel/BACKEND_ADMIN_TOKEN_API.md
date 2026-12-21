# Admin token API: spec for the Android backend developer

The Admin Panel gives tokens to a device by calling this API. The backend keeps full control of its database; the panel never touches it.
The panel only needs a **URL** and an **admin key** (set in the panel as `BACKEND_API_URL`, `BACKEND_ADMIN_KEY`; optional `BACKEND_ADMIN_TOKENS_PATH`, default `/hair/api/admin/tokens`).

## Endpoints
All requests carry the header `x-admin-key: <ADMIN_TOKEN_API_KEY>`.

### GET /hair/api/admin/tokens/:device_id  (current balance)
- 200 `{ "success": true, "data": { "device_id": "f89b55f37643c1f3", "tokens": 50 } }`
- 404 `{ "success": false, "error": "device not found" }` when the app never registered the device (do NOT create it).

### POST /hair/api/admin/tokens/add
- Headers: `x-admin-key`, `Idempotency-Key: <uuid>`, `Content-Type: application/json`
- Body: `{ "device_id": "f89b55f37643c1f3", "amount": 25, "reason": "Support gift" }`
- 200 `{ "success": true, "data": { "device_id": "...", "tokens": 75, "added": 25, "duplicate": false } }`
- Same `Idempotency-Key` again: do not add again, return the first result with `"duplicate": true`.
- 404 device unknown. 400 invalid input. 401 wrong or missing key.

## Rules
1. Key check in constant time. Key missing in the backend `.env` means the endpoints are disabled. Never log the key.
2. `device_id` must match `^[A-Za-z0-9._:-]{1,128}$` (same as `normalizeDeviceId`).
3. `amount`: positive integer, 1 to 100000.
4. Atomic `$inc` on `usages.tokens` for an existing device (like `refundTokens`): no welcome tokens, no new document, no other field changed.
5. Idempotency: remember each `Idempotency-Key` with its result (for example a small collection with a TTL of a few days).
6. HTTPS only. If possible, allow only the admin server's IP (`139.59.41.68`).
7. The Android app's existing APIs, responses and token logic stay unchanged: the app sees the new balance on its next `register-device` or generation call.
