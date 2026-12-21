import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHandler } from "../app.mjs";
import { FakeCollection, fakeDb } from "./fake-db.mjs";

const KEY = "test-key-test-key-test-key-1234"; // fake, test only
const AUTH = { authorization: `Bearer ${KEY}` };

const usages = new FakeCollection([
  { device_id: "f89b55f37643c1f3", tokens: 50, welcome_tokens_granted: 50, platform: "android", app_version: "1.0.0", last_used_at: new Date("2026-12-20T10:00:00Z"), createdAt: new Date("2026-12-01T10:00:00Z") },
  { device_id: "other-device-1", tokens: 5, platform: "android", last_used_at: new Date("2026-12-19T10:00:00Z") },
]);
const histories = new FakeCollection([
  { _id: "g1", device_id: "f89b55f37643c1f3", hairstyle: "bob", generation_status: "success", createdAt: new Date() },
  { _id: "g2", device_id: "other-device-1", hairstyle: "fade", generation_status: "failed", createdAt: new Date() },
]);
// Any other collection name throws: proves the bridge only touches these two.
const db = fakeDb({ usages, generationhistories: histories });

let server, base;
before(async () => {
  server = http.createServer(createHandler({ getDb: async () => db, bridgeKey: KEY, log: () => {} }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

const call = async (path, { method = "GET", headers = AUTH, body } = {}) => {
  const res = await fetch(base + path, { method, headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json() };
};

test("refuses to start without a strong BRIDGE_KEY", () => {
  assert.throws(() => createHandler({ getDb: async () => db, bridgeKey: "" }), /BRIDGE_KEY/);
  assert.throws(() => createHandler({ getDb: async () => db, bridgeKey: "short" }), /BRIDGE_KEY/);
});

test("GET /health works without a key", async () => {
  assert.deepEqual(await call("/health", { headers: {} }), { status: 200, json: { ok: true } });
});

test("every other path needs the key (401 without or with a wrong one)", async () => {
  for (const [path, method] of [["/devices", "GET"], ["/devices/totals", "GET"], ["/devices/f89b55f37643c1f3", "GET"], ["/generations", "GET"], ["/devices/f89b55f37643c1f3/tokens", "POST"]]) {
    assert.equal((await call(path, { method, headers: {} })).status, 401, `${method} ${path} without key`);
    assert.equal((await call(path, { method, headers: { authorization: "Bearer wrong" } })).status, 401, `${method} ${path} wrong key`);
  }
});

test("GET /devices lists devices and filters by q", async () => {
  const all = await call("/devices");
  assert.equal(all.status, 200);
  assert.equal(all.json.total, 2);
  assert.equal(all.json.items[0].device_id, "f89b55f37643c1f3"); // newest last_used_at first
  const one = await call("/devices?q=F89B");
  assert.equal(one.json.total, 1);
});

test("GET /devices/totals", async () => {
  assert.deepEqual((await call("/devices/totals")).json, { devices: 2, tokens: 55 });
});

test("GET /devices/:id returns the exact device", async () => {
  const r = await call("/devices/f89b55f37643c1f3");
  assert.equal(r.status, 200);
  assert.equal(r.json.device_id, "f89b55f37643c1f3");
  assert.equal(r.json.tokens, 50);
  assert.equal(r.json.platform, "android");
});

test("GET /devices/:id is exact (a partial id is not found) and 404 for unknown", async () => {
  assert.equal((await call("/devices/f89b")).status, 404);
  assert.equal((await call("/devices/never-registered")).status, 404);
});

test("GET /devices/:id rejects a malformed id", async () => {
  assert.equal((await call("/devices/bad%20id%24")).status, 400);
});

test("GET /generations and /generations/per-day", async () => {
  assert.equal((await call("/generations")).json.total, 2);
  assert.equal((await call("/generations?status=failed")).json.items[0].device_id, "other-device-1");
  const days = (await call("/generations/per-day?days=3")).json;
  assert.equal(days.length, 3);
  assert.equal(days.reduce((s, d) => s + d.count, 0), 2);
});

test("POST /devices/:id/tokens adds tokens and returns the new balance", async () => {
  const r = await call("/devices/f89b55f37643c1f3/tokens", { method: "POST", body: { delta: 10 } });
  assert.deepEqual(r, { status: 200, json: { balance: 60 } });
  assert.equal((await call("/devices/f89b55f37643c1f3")).json.tokens, 60);
});

test("POST can remove tokens, but never below zero", async () => {
  assert.equal((await call("/devices/other-device-1/tokens", { method: "POST", body: { delta: -3 } })).json.balance, 2);
  const tooMuch = await call("/devices/other-device-1/tokens", { method: "POST", body: { delta: -100 } });
  assert.deepEqual(tooMuch, { status: 200, json: { balance: null } }); // refused, balance unchanged
  assert.equal((await call("/devices/other-device-1")).json.tokens, 2);
});

test("POST for a device that never registered changes nothing (balance null)", async () => {
  const before = usages.docs.length;
  const r = await call("/devices/ghost-device/tokens", { method: "POST", body: { delta: 10 } });
  assert.deepEqual(r, { status: 200, json: { balance: null } });
  assert.equal(usages.docs.length, before); // no document is created
});

test("POST validates delta and device id", async () => {
  const writes = usages.writes;
  for (const delta of [0, 1.5, "abc", null, 100001, -100001]) {
    assert.equal((await call("/devices/f89b55f37643c1f3/tokens", { method: "POST", body: { delta } })).status, 400, `delta ${delta}`);
  }
  assert.equal((await call("/devices/bad%20id/tokens", { method: "POST", body: { delta: 5 } })).status, 400);
  assert.equal((await call("/devices/f89b55f37643c1f3/tokens", { method: "POST" })).status, 400); // no body -> no delta
  assert.equal(usages.writes, writes); // nothing was written
});

test("unknown paths are 404, other methods do not write", async () => {
  assert.equal((await call("/nope")).status, 404);
  assert.equal((await call("/devices/f89b55f37643c1f3", { method: "POST", body: { delta: 5 } })).status, 404);
  assert.equal((await call("/devices/f89b55f37643c1f3/tokens")).status, 404); // GET on the write path
});
