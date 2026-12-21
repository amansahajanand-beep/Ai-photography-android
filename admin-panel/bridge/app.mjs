// Request handler of the Global Admin bridge. No database driver and no environment access here:
// the database is injected (`getDb`), so the handler can be tested with a fake one (see test/).
// It only touches two collections ("usages" and "generationhistories"); its only write is an atomic token change.
import crypto from "node:crypto";

const iso = (d) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const int = (v, def, min, max) => Math.min(Math.max(Number.parseInt(v ?? "", 10) || def, min), max);
const DEVICE_ID = /^[A-Za-z0-9._:-]{1,128}$/;

const deviceRow = (r) => ({
  device_id: String(r.device_id),
  tokens: r.tokens ?? null,
  welcome_tokens_granted: r.welcome_tokens_granted ?? null,
  platform: r.platform ?? null,
  app_version: r.app_version ?? null,
  last_used_at: iso(r.last_used_at),
  created_at: iso(r.createdAt),
});

const readJson = (req) =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 4096) return reject(new Error("body too large"));
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(new Error("invalid JSON"));
      }
    });
  });

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

/**
 * @param {{ getDb: () => Promise<{ collection(name: string): any }>, bridgeKey: string, log?: (msg: unknown) => void }} opts
 * @returns {(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => Promise<void>}
 */
export function createHandler({ getDb, bridgeKey, log = console.error }) {
  if (!bridgeKey || bridgeKey.length < 24) throw new Error("BRIDGE_KEY must be set and at least 24 characters long");

  // --- auth (constant time) and a tiny per-IP rate limit ---
  const keyBuf = crypto.createHash("sha256").update(bridgeKey).digest();
  const authorised = (req) => {
    const h = req.headers.authorization ?? "";
    const token = h.startsWith("Bearer ") ? h.slice(7) : "";
    return crypto.timingSafeEqual(crypto.createHash("sha256").update(token).digest(), keyBuf);
  };
  const hits = new Map();
  const limited = (ip) => {
    const now = Date.now();
    const w = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
    w.push(now);
    hits.set(ip, w);
    return w.length > 240;
  };

  const routes = {
    async devices(url) {
      const col = (await getDb()).collection("usages");
      const q = url.searchParams.get("q");
      const page = int(url.searchParams.get("page"), 1, 1, 100000);
      const limit = int(url.searchParams.get("limit"), 30, 1, 100);
      const filter = q ? { device_id: { $regex: escapeRe(q.slice(0, 100)), $options: "i" } } : {};
      const [rows, total] = await Promise.all([col.find(filter).sort({ last_used_at: -1 }).skip((page - 1) * limit).limit(limit).toArray(), col.countDocuments(filter)]);
      return { total, items: rows.map(deviceRow) };
    },
    /** Exact lookup. Returns null when the app has never registered this device. */
    async device(deviceId) {
      if (!DEVICE_ID.test(deviceId)) return { status: 400, body: { error: "invalid device id" } };
      const r = await (await getDb()).collection("usages").findOne({ device_id: deviceId });
      return r ? { status: 200, body: deviceRow(r) } : { status: 404, body: { error: "device not found" } };
    },
    async deviceTotals() {
      const col = (await getDb()).collection("usages");
      const [agg] = await col.aggregate([{ $group: { _id: null, devices: { $sum: 1 }, tokens: { $sum: { $ifNull: ["$tokens", 0] } } } }]).toArray();
      return { devices: agg?.devices ?? 0, tokens: agg?.tokens ?? 0 };
    },
    async generations(url) {
      const col = (await getDb()).collection("generationhistories");
      const q = url.searchParams.get("q");
      const status = url.searchParams.get("status");
      const page = int(url.searchParams.get("page"), 1, 1, 100000);
      const limit = int(url.searchParams.get("limit"), 30, 1, 100);
      const filter = {};
      if (q) filter.$or = [{ device_id: { $regex: escapeRe(q.slice(0, 100)), $options: "i" } }, { hairstyle: { $regex: escapeRe(q.slice(0, 100)), $options: "i" } }];
      if (status && /^[a-z_]{1,20}$/.test(status)) filter.generation_status = status;
      const [rows, total] = await Promise.all([col.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(), col.countDocuments(filter)]);
      return {
        total,
        items: rows.map((r) => ({
          id: String(r._id),
          device_id: r.device_id ?? null,
          hairstyle: r.hairstyle ?? null,
          hair_color: r.hair_color ?? null,
          provider: r.provider ?? null,
          status: r.generation_status ?? null,
          processing_time: r.processing_time ?? null,
          platform: r.platform ?? null,
          app_version: r.app_version ?? null,
          generated_image: r.generated_image ?? null,
          error_message: r.error_message ?? null,
          created_at: iso(r.createdAt),
        })),
      };
    },
    async perDay(url) {
      const days = int(url.searchParams.get("days"), 14, 1, 90);
      const col = (await getDb()).collection("generationhistories");
      const since = new Date(Date.now() - days * 86400_000);
      const rows = await col
        .aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }])
        .toArray();
      const map = new Map(rows.map((r) => [String(r._id), r.count]));
      return Array.from({ length: days }, (_, i) => {
        const day = new Date(since.getTime() + (i + 1) * 86400_000).toISOString().slice(0, 10);
        return { day, count: map.get(day) ?? 0 };
      });
    },
    async adjust(deviceId, body) {
      const delta = Number(body?.delta);
      if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) return { status: 400, body: { error: "delta must be a non-zero integer (max 100000)" } };
      if (!DEVICE_ID.test(deviceId)) return { status: 400, body: { error: "invalid device id" } };
      const col = (await getDb()).collection("usages");
      const filter = delta < 0 ? { device_id: deviceId, tokens: { $gte: -delta } } : { device_id: deviceId };
      const res = await col.findOneAndUpdate(filter, { $inc: { tokens: delta } }, { returnDocument: "after" });
      return { status: 200, body: { balance: res ? (res.tokens ?? 0) : null } };
    },
  };

  return async function handler(req, res) {
    try {
      const url = new URL(req.url ?? "/", "http://bridge");
      const ip = req.socket?.remoteAddress ?? "?";
      if (url.pathname === "/health") return send(res, 200, { ok: true });
      if (limited(ip)) return send(res, 429, { error: "slow down" });
      if (!authorised(req)) return send(res, 401, { error: "unauthorised" });

      if (req.method === "GET") {
        if (url.pathname === "/devices") return send(res, 200, await routes.devices(url));
        if (url.pathname === "/devices/totals") return send(res, 200, await routes.deviceTotals());
        if (url.pathname === "/generations") return send(res, 200, await routes.generations(url));
        if (url.pathname === "/generations/per-day") return send(res, 200, await routes.perDay(url));
        const one = url.pathname.match(/^\/devices\/([^/]+)$/);
        if (one) {
          const out = await routes.device(decodeURIComponent(one[1]));
          return send(res, out.status, out.body);
        }
      }
      const m = req.method === "POST" && url.pathname.match(/^\/devices\/([^/]+)\/tokens$/);
      if (m) {
        const out = await routes.adjust(decodeURIComponent(m[1]), await readJson(req));
        return send(res, out.status, out.body);
      }
      return send(res, 404, { error: "not found" });
    } catch (e) {
      log(e instanceof Error ? e.message : e);
      return send(res, 502, { error: "bridge error" });
    }
  };
}
