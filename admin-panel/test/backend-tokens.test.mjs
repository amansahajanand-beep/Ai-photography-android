// Run: npm run test:backend-tokens   (a mock of the app backend's admin token API on 127.0.0.1; no real backend, no database)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { backendGetDevice, backendAddTokens, BackendApiError } from "../src/lib/backend-tokens-client.ts";
import { grantTokens } from "../src/lib/token-grants.ts";

const KEY = "mock-admin-key-mock-admin-key-1"; // fake, test only
const DEVICE = "f89b55f37643c1f3";
const ACTOR = { id: null, email: "admin@example.test" };

let server, cfg, balances, seen, idem, rows;

// Mock of the spec given to the backend developer.
const handler = (req, res) => {
  const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  seen.push({ method: req.method, url: req.url, key: req.headers["x-admin-key"], idem: req.headers["idempotency-key"] });
  if (req.headers["x-admin-key"] !== KEY) return send(401, { success: false, error: "unauthorised" });
  const url = new URL(req.url, "http://x");
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const m = url.pathname.match(/^\/hair\/api\/admin\/tokens\/([^/]+)$/);
    if (req.method === "GET" && m && m[1] !== "add") {
      const id = decodeURIComponent(m[1]);
      return balances.has(id) ? send(200, { success: true, data: { device_id: id, tokens: balances.get(id) } }) : send(404, { success: false, error: "device not found" });
    }
    if (req.method === "POST" && url.pathname === "/hair/api/admin/tokens/add") {
      const b = JSON.parse(raw || "{}");
      if (!balances.has(b.device_id)) return send(404, { success: false, error: "device not found" });
      const k = req.headers["idempotency-key"];
      if (idem.has(k)) return send(200, { ...idem.get(k), data: { ...idem.get(k).data, duplicate: true } });
      balances.set(b.device_id, balances.get(b.device_id) + b.amount);
      const out = { success: true, data: { device_id: b.device_id, tokens: balances.get(b.device_id), added: b.amount, duplicate: false } };
      idem.set(k, out);
      return send(200, out);
    }
    send(404, { success: false, error: "not found" });
  });
};

before(async () => {
  server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  cfg = { url: `http://127.0.0.1:${server.address().port}`, key: KEY };
});
after(() => new Promise((r) => server.close(r)));
beforeEach(() => { balances = new Map([[DEVICE, 50]]); seen = []; idem = new Map(); rows = new Map(); });

const store = () => ({
  async insertPending(r) { if (rows.has(r.request_id)) return { inserted: false, existing: { ...rows.get(r.request_id) } }; rows.set(r.request_id, { request_id: r.request_id, device_id: r.device_id, amount: r.amount, status: "pending", balance_after: null, error: null }); return { inserted: true }; },
  async markDone(id, b) { Object.assign(rows.get(id), { status: "done", balance_after: b }); },
  async markFailed(id, e) { Object.assign(rows.get(id), { status: "failed", error: e }); },
});
const deps = (c = cfg) => ({ store: store(), getDevice: (id) => backendGetDevice(c, id), addTokens: (id, amount, ctx) => backendAddTokens(c, { device_id: id, amount, ...ctx }) });
const input = (o = {}) => ({ device_id: DEVICE, amount: 25, request_id: randomUUID(), reason: "Support gift", ...o });

test("balance lookup: known device -> tokens, unknown -> null", async () => {
  assert.deepEqual(await backendGetDevice(cfg, DEVICE), { device_id: DEVICE, tokens: 50 });
  assert.equal(await backendGetDevice(cfg, "never-registered"), null);
});

test("add tokens through the backend API: balance goes up and the request carries the admin key + idempotency key", async () => {
  const i = input();
  const r = await grantTokens(deps(), i, ACTOR);
  assert.deepEqual(r, { ok: true, balance: 75, duplicate: false, request_id: i.request_id });
  const post = seen.find((s) => s.method === "POST");
  assert.equal(post.key, KEY);
  assert.equal(post.idem, i.request_id);
  assert.ok(seen.every((s) => !s.url.includes(KEY))); // never in the URL
});

test("the same request twice adds once (panel-side protection, and the backend also gets the same Idempotency-Key)", async () => {
  const d = deps();
  const i = input();
  await grantTokens(d, i, ACTOR);
  const again = await grantTokens(d, i, ACTOR);
  assert.deepEqual([again.ok, again.balance, again.duplicate], [true, 75, true]);
  assert.equal(balances.get(DEVICE), 75);
  assert.equal(seen.filter((s) => s.method === "POST").length, 1);
  // even if the panel did call the backend twice with one key, the backend adds once
  const direct1 = await backendAddTokens(cfg, { device_id: DEVICE, amount: 5, reason: "x", request_id: "k1" });
  const direct2 = await backendAddTokens(cfg, { device_id: DEVICE, amount: 5, reason: "x", request_id: "k1" });
  assert.equal(direct1, 80);
  assert.equal(direct2, 80);
});

test("unknown device: nothing is added or recorded", async () => {
  const r = await grantTokens(deps(), input({ device_id: "never-registered" }), ACTOR);
  assert.deepEqual([r.ok, r.code], [false, "DEVICE_NOT_FOUND"]);
  assert.equal(rows.size, 0);
  assert.equal(seen.filter((s) => s.method === "POST").length, 0);
});

test("negative, zero and fractional amounts never reach the backend", async () => {
  for (const amount of [0, -1, 2.5]) assert.equal((await grantTokens(deps(), input({ amount }), ACTOR)).code, "VALIDATION_ERROR");
  assert.equal(seen.length, 0);
});

test("wrong admin key -> readable 'rejected the key' error", async () => {
  const bad = { ...cfg, key: "x".repeat(30) };
  await assert.rejects(backendGetDevice(bad, DEVICE), (e) => e instanceof BackendApiError && e.kind === "unauthorised" && /BACKEND_ADMIN_KEY/.test(e.message));
});

test("backend down: lookup throws a readable error, an add leaves the grant 'pending' (result unknown)", async () => {
  const dead = { url: "http://127.0.0.1:1", key: KEY };
  await assert.rejects(backendGetDevice(dead, DEVICE), (e) => e.kind === "unreachable" && !/ECONNREFUSED/.test(e.message));
  const d = { ...deps(), addTokens: (id, amount, ctx) => backendAddTokens(dead, { device_id: id, amount, ...ctx }) };
  const i = input();
  const r = await grantTokens(d, i, ACTOR);
  assert.deepEqual([r.ok, r.code], [false, "RESULT_UNKNOWN"]);
  assert.equal(rows.get(i.request_id).status, "pending");
  assert.equal(balances.get(DEVICE), 50);
});

test("config checks: http on a non-local host, bad URL and a missing key are refused before any request", async () => {
  await assert.rejects(backendGetDevice({ url: "http://api.example.com", key: KEY }, DEVICE), (e) => e.kind === "bad_config" && /https/.test(e.message));
  await assert.rejects(backendGetDevice({ url: "nope", key: KEY }, DEVICE), (e) => e.kind === "bad_config");
  await assert.rejects(backendGetDevice({ url: cfg.url, key: "" }, DEVICE), (e) => e.kind === "bad_config");
  assert.equal(seen.length, 0);
});

test("the backend's token path is configurable", async () => {
  const custom = http.createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ success: true, data: { tokens: 7, url: req.url } })); });
  await new Promise((r) => custom.listen(0, "127.0.0.1", r));
  try {
    const c = { url: `http://127.0.0.1:${custom.address().port}`, key: KEY, path: "/v2/admin/coins/" };
    assert.deepEqual(await backendGetDevice(c, DEVICE), { device_id: DEVICE, tokens: 7 });
  } finally { await new Promise((r) => custom.close(r)); }
});

test("an unexpected answer format is an error, not a silent 0", async () => {
  const odd = http.createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ success: true, data: {} })); });
  await new Promise((r) => odd.listen(0, "127.0.0.1", r));
  try {
    await assert.rejects(backendGetDevice({ url: `http://127.0.0.1:${odd.address().port}`, key: KEY }, DEVICE), (e) => e instanceof BackendApiError && /unexpected format/.test(e.message));
  } finally { await new Promise((r) => odd.close(r)); }
});
