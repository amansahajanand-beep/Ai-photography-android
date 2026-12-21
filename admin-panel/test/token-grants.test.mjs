// Run: npm run test:token-grants   (fake store + the real bridge handler on a fake database; never touches a real database)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { grantTokens, validateGrant } from "../src/lib/token-grants.ts";
import { bridgeCall, bridgeGetDevice, BridgeError } from "../src/lib/bridge-client.ts";
import { createHandler } from "../bridge/app.mjs";
import { FakeCollection, fakeDb } from "../bridge/test/fake-db.mjs";

const KEY = "test-key-test-key-test-key-1234"; // fake, test only
const DEVICE = "f89b55f37643c1f3";
const ACTOR = { id: "00000000-0000-4000-8000-000000000001", email: "admin@example.test" };

let usages, server, cfg, rows, bridgeCalls;

/** In-memory stand-in for the Supabase token_grants table (unique request_id). */
const makeStore = () => ({
  async insertPending(r) {
    if (rows.has(r.request_id)) return { inserted: false, existing: { ...rows.get(r.request_id) } };
    rows.set(r.request_id, { request_id: r.request_id, device_id: r.device_id, amount: r.amount, status: "pending", balance_after: null, error: null });
    return { inserted: true };
  },
  async markDone(id, balance) { Object.assign(rows.get(id), { status: "done", balance_after: balance }); },
  async markFailed(id, error) { Object.assign(rows.get(id), { status: "failed", error }); },
});

const deps = (over = {}) => ({
  store: makeStore(),
  getDevice: async (id) => bridgeGetDevice(cfg, id),
  addTokens: async (id, amount) => { bridgeCalls++; return (await bridgeCall(cfg, `/devices/${encodeURIComponent(id)}/tokens`, { method: "POST", body: { delta: amount } })).balance; },
  ...over,
});
const input = (over = {}) => ({ device_id: DEVICE, amount: 25, request_id: randomUUID(), reason: "Support gift", ...over });

before(async () => {
  usages = new FakeCollection([{ device_id: DEVICE, tokens: 50, platform: "android" }]);
  const db = fakeDb({ usages, generationhistories: new FakeCollection([]) });
  server = http.createServer(createHandler({ getDb: async () => db, bridgeKey: KEY, log: () => {} }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  cfg = { url: `http://127.0.0.1:${server.address().port}`, key: KEY };
});
after(() => new Promise((r) => server.close(r)));
beforeEach(() => { rows = new Map(); bridgeCalls = 0; usages.docs[0].tokens = 50; usages.writes = 0; });

test("adds tokens: balance goes up by the amount and the grant is recorded as done", async () => {
  const i = input();
  const r = await grantTokens(deps(), i, ACTOR);
  assert.deepEqual(r, { ok: true, balance: 75, duplicate: false, request_id: i.request_id });
  assert.equal(usages.docs[0].tokens, 75);
  assert.deepEqual([rows.get(i.request_id).status, rows.get(i.request_id).balance_after], ["done", 75]);
});

test("the same request_id twice adds only once (duplicate returns the first result)", async () => {
  const d = deps();
  const i = input();
  const a = await grantTokens(d, i, ACTOR);
  const b = await grantTokens(d, i, ACTOR);
  assert.equal(a.ok && a.duplicate, false);
  assert.deepEqual([b.ok, b.balance, b.duplicate], [true, 75, true]);
  assert.equal(usages.docs[0].tokens, 75);
  assert.equal(bridgeCalls, 1);
});

test("a double click (two simultaneous identical requests) adds only once", async () => {
  const d = deps();
  const i = input({ amount: 10 });
  const results = await Promise.all([grantTokens(d, i, ACTOR), grantTokens(d, i, ACTOR)]);
  assert.equal(usages.docs[0].tokens, 60);
  assert.equal(bridgeCalls, 1);
  assert.equal(results.filter((r) => r.ok && !r.duplicate).length, 1);
  assert.ok(results.some((r) => !r.ok ? r.code === "REQUEST_IN_PROGRESS" : r.duplicate));
});

test("two different request_ids are two grants", async () => {
  const d = deps();
  await grantTokens(d, input({ amount: 5 }), ACTOR);
  await grantTokens(d, input({ amount: 5 }), ACTOR);
  assert.equal(usages.docs[0].tokens, 60);
});

test("reusing a request_id for a different amount or device is refused and adds nothing", async () => {
  const d = deps();
  const i = input();
  await grantTokens(d, i, ACTOR);
  const r = await grantTokens(d, { ...i, amount: 999 }, ACTOR);
  assert.equal(r.ok, false);
  assert.equal(r.code, "REQUEST_ID_REUSED");
  assert.equal(usages.docs[0].tokens, 75);
});

test("amount must be a positive whole number (1..100000)", async () => {
  for (const amount of [0, -5, 1.5, "10", null, undefined, NaN, 100001]) {
    const r = await grantTokens(deps(), input({ amount }), ACTOR);
    assert.equal(r.ok, false, `amount ${String(amount)}`);
    assert.equal(r.code, "VALIDATION_ERROR");
  }
  assert.equal(usages.writes, 0);
  assert.equal(rows.size, 0);
  assert.equal((await grantTokens(deps(), input({ amount: 100000 }), ACTOR)).ok, true);
});

test("device id, request id and reason are validated; nothing is recorded or written", async () => {
  for (const bad of [{ device_id: "bad id!" }, { device_id: "" }, { device_id: "x".repeat(129) }, { request_id: "not-a-uuid" }, { request_id: undefined }, { reason: "" }, { reason: "ab" }]) {
    const r = await grantTokens(deps(), input(bad), ACTOR);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.equal(r.code, "VALIDATION_ERROR");
  }
  assert.equal(usages.writes, 0);
  assert.equal(rows.size, 0);
  assert.equal(validateGrant(input()).ok, true);
});

test("unknown device: 404-style result, no grant row, nothing written, no document created", async () => {
  const docs = usages.docs.length;
  const r = await grantTokens(deps(), input({ device_id: "never-registered" }), ACTOR);
  assert.deepEqual([r.ok, r.code], [false, "DEVICE_NOT_FOUND"]);
  assert.equal(rows.size, 0);
  assert.equal(usages.docs.length, docs);
  assert.equal(usages.writes, 0);
});

test("device vanishes between lookup and add: grant marked failed, retry with the same id is explained", async () => {
  const d = deps({ addTokens: async () => null });
  const i = input();
  assert.equal((await grantTokens(d, i, ACTOR)).code, "DEVICE_NOT_FOUND");
  assert.equal(rows.get(i.request_id).status, "failed");
  assert.equal((await grantTokens(d, i, ACTOR)).code, "PREVIOUS_ATTEMPT_FAILED");
});

test("bridge down before anything happens: readable error, thrown by the lookup (no row left behind)", async () => {
  const dead = { url: "http://127.0.0.1:1", key: KEY };
  const d = deps({ getDevice: (id) => bridgeGetDevice(dead, id) });
  await assert.rejects(grantTokens(d, input(), ACTOR), (e) => e instanceof BridgeError && e.kind === "unreachable");
  assert.equal(rows.size, 0);
});

test("bridge fails during the add: result unknown, row stays pending, a retry never blind-adds", async () => {
  const d = deps({ addTokens: async () => { throw new BridgeError("The bridge did not answer in time. Check that it is running.", "unreachable"); } });
  const i = input();
  const r = await grantTokens(d, i, ACTOR);
  assert.deepEqual([r.ok, r.code], [false, "RESULT_UNKNOWN"]);
  assert.match(r.message, /check the device balance/i);
  assert.equal(rows.get(i.request_id).status, "pending");
  const again = await grantTokens(deps(), i, ACTOR); // same id, bridge now fine
  assert.equal(again.code, "REQUEST_IN_PROGRESS");
  assert.equal(usages.docs[0].tokens, 50); // nothing was added behind the admin's back
});

test("only the token balance field changes on the device document", async () => {
  const before = { ...usages.docs[0] };
  await grantTokens(deps(), input(), ACTOR);
  const { tokens: t1, ...rest1 } = usages.docs[0];
  const { tokens: t0, ...rest0 } = before;
  assert.deepEqual(rest1, rest0);
  assert.equal(t1 - t0, 25);
});
