// Run: npm run test:bridge-client   (uses tsx to load the .ts client; no database, no network beyond 127.0.0.1)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { bridgeCall, bridgeGetDevice, BridgeError } from "../src/lib/bridge-client.ts";
import { createHandler } from "../bridge/app.mjs";
import { FakeCollection, fakeDb } from "../bridge/test/fake-db.mjs";

const KEY = "test-key-test-key-test-key-1234"; // fake, test only
const usages = new FakeCollection([
  { device_id: "f89b55f37643c1f3", tokens: 50, platform: "android", app_version: "1.0.0", last_used_at: new Date("2026-12-20T10:00:00Z") },
  { device_id: "f89b55f37643c1f3-extra", tokens: 7, platform: "android" },
]);
const db = fakeDb({ usages, generationhistories: new FakeCollection([]) });

let server, cfg;
before(async () => {
  server = http.createServer(createHandler({ getDb: async () => db, bridgeKey: KEY, log: () => {} }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  cfg = { url: `http://127.0.0.1:${server.address().port}`, key: KEY };
});
after(() => new Promise((r) => server.close(r)));

test("bridgeGetDevice finds the exact device through the real bridge handler", async () => {
  const d = await bridgeGetDevice(cfg, "f89b55f37643c1f3");
  assert.equal(d.device_id, "f89b55f37643c1f3");
  assert.equal(d.tokens, 50); // not the "-extra" device that also matches a prefix search
});

test("bridgeGetDevice returns null for a device that never registered", async () => {
  assert.equal(await bridgeGetDevice(cfg, "never-registered"), null);
});

test("token adjust goes through the bridge and the balance reads back", async () => {
  const r = await bridgeCall(cfg, "/devices/f89b55f37643c1f3/tokens", { method: "POST", body: { delta: 10 } });
  assert.deepEqual(r, { balance: 60 });
  assert.equal((await bridgeGetDevice(cfg, "f89b55f37643c1f3")).tokens, 60);
});

test("a wrong key gives a readable 'rejected the key' error", async () => {
  await assert.rejects(bridgeGetDevice({ ...cfg, key: "x".repeat(30) }, "f89b55f37643c1f3"), (e) => e instanceof BridgeError && e.kind === "unauthorised" && /BRIDGE_KEY/.test(e.message));
  await assert.rejects(bridgeCall({ ...cfg, key: "x".repeat(30) }, "/devices"), (e) => e instanceof BridgeError && e.kind === "unauthorised");
});

test("bridge not running -> BridgeError 'unreachable' (not a raw ECONNREFUSED)", async () => {
  const dead = { url: "http://127.0.0.1:1", key: KEY };
  for (const call of [() => bridgeGetDevice(dead, "abc"), () => bridgeCall(dead, "/devices/totals")]) {
    await assert.rejects(call(), (e) => e instanceof BridgeError && e.kind === "unreachable" && !/ECONNREFUSED/.test(e.message));
  }
});

test("timeout is reported as unreachable", async () => {
  const slow = async () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); };
  await assert.rejects(bridgeCall(cfg, "/devices", undefined, slow), (e) => e.kind === "unreachable" && /in time/.test(e.message));
});

test("bridge up but database down (502) is explained", async () => {
  const f = async () => new Response(JSON.stringify({ error: "bridge error" }), { status: 502 });
  await assert.rejects(bridgeGetDevice(cfg, "abc", f), (e) => e.kind === "bridge_error" && /database/.test(e.message));
  await assert.rejects(bridgeCall(cfg, "/devices", undefined, f), (e) => e.kind === "bridge_error" && /database/.test(e.message));
});

test("an older bridge without GET /devices/:id still works (falls back to the list search)", async () => {
  const calls = [];
  const old = async (url) => {
    calls.push(String(url));
    if (/\/devices\/[^?]+$/.test(String(url))) return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    return new Response(JSON.stringify({ total: 2, items: [{ device_id: "abc-2", tokens: 1 }, { device_id: "abc", tokens: 9 }] }), { status: 200 });
  };
  assert.equal((await bridgeGetDevice(cfg, "abc", old)).tokens, 9);
  assert.equal(await bridgeGetDevice(cfg, "zzz", old), null);
  assert.ok(calls.some((c) => c.includes("/devices?q=abc")));
});

test("http BRIDGE_URL on a non-local host is refused; bad URL is a config error", async () => {
  await assert.rejects(bridgeCall({ url: "http://bridge.example.com", key: KEY }, "/devices"), (e) => e.kind === "bad_config" && /https/.test(e.message));
  await assert.rejects(bridgeCall({ url: "not a url", key: KEY }, "/devices"), (e) => e.kind === "bad_config");
});

test("the key is sent as a bearer header and never in the URL", async () => {
  let seen;
  const spy = async (url, init) => { seen = { url: String(url), auth: init.headers.authorization }; return new Response("{}", { status: 200 }); };
  await bridgeCall(cfg, "/devices/totals", undefined, spy);
  assert.equal(seen.auth, `Bearer ${KEY}`);
  assert.ok(!seen.url.includes(KEY));
});
