import "server-only";
import { MongoClient, type Document } from "mongodb";
import { serverEnv } from "@/lib/env";
import { bridgeCall, bridgeGetDevice } from "@/lib/bridge-client";

// Optional bridge to the EXISTING backend's MongoDB (collections written by the Node backend:
// "usages" = device token balances, "generationhistories" = hairstyle / beard generations).
// This panel never creates, migrates or deletes anything there; the only write is the audited token adjustment.

const globalForMongo = globalThis as unknown as { __mongo?: Promise<MongoClient> };

const viaBridge = () => Boolean(serverEnv.bridgeUrl && serverEnv.bridgeKey);
export const isMongoConfigured = () => viaBridge() || Boolean(serverEnv.mongoUri);

const bridgeCfg = () => ({ url: serverEnv.bridgeUrl, key: serverEnv.bridgeKey });
/** Calls the bridge service (HTTPS + bearer key; plain http only for localhost). Throws a BridgeError the admin can read. */
const bridge = <T>(path: string, init?: { method?: "GET" | "POST"; body?: unknown }) => bridgeCall<T>(bridgeCfg(), path, init);
const qs = (o: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString();

async function db() {
  globalForMongo.__mongo ??= new MongoClient(serverEnv.mongoUri, { maxPoolSize: 5, serverSelectionTimeoutMS: 4000 }).connect();
  const client = await globalForMongo.__mongo;
  return client.db(serverEnv.mongoDb || undefined);
}

export interface DeviceRow {
  device_id: string;
  tokens: number | null;
  welcome_tokens_granted: number | null;
  platform: string | null;
  app_version: string | null;
  last_used_at: string | null;
  created_at: string | null;
}

export interface GenerationRow {
  id: string;
  device_id: string | null;
  hairstyle: string | null;
  hair_color: string | null;
  provider: string | null;
  status: string | null;
  processing_time: number | null;
  platform: string | null;
  app_version: string | null;
  generated_image: string | null;
  error_message: string | null;
  created_at: string | null;
}

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function listDevices({ q, page, limit }: { q?: string; page: number; limit: number }): Promise<{ items: DeviceRow[]; total: number }> {
  if (viaBridge()) return bridge(`/devices?${qs({ q, page, limit })}`);
  const col = (await db()).collection("usages");
  const filter: Document = q ? { device_id: { $regex: escapeRe(q), $options: "i" } } : {};
  const [rows, total] = await Promise.all([
    col.find(filter).sort({ last_used_at: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    col.countDocuments(filter),
  ]);
  const items: DeviceRow[] = rows.map((r) => ({
    device_id: String(r.device_id),
    tokens: r.tokens ?? null,
    welcome_tokens_granted: r.welcome_tokens_granted ?? null,
    platform: r.platform ?? null,
    app_version: r.app_version ?? null,
    last_used_at: iso(r.last_used_at),
    created_at: iso(r.createdAt),
  }));
  return { items, total };
}

/** One device by its exact id (null when the app has never registered it). */
export async function getDevice(deviceId: string): Promise<DeviceRow | null> {
  if (viaBridge()) return bridgeGetDevice<DeviceRow>(bridgeCfg(), deviceId);
  const r = await (await db()).collection("usages").findOne({ device_id: deviceId });
  if (!r) return null;
  return {
    device_id: String(r.device_id),
    tokens: r.tokens ?? null,
    welcome_tokens_granted: r.welcome_tokens_granted ?? null,
    platform: r.platform ?? null,
    app_version: r.app_version ?? null,
    last_used_at: iso(r.last_used_at),
    created_at: iso(r.createdAt),
  };
}

export async function deviceTotals(): Promise<{ devices: number; tokens: number }> {
  if (viaBridge()) return bridge("/devices/totals");
  const col = (await db()).collection("usages");
  const [agg] = await col
    .aggregate([{ $group: { _id: null, devices: { $sum: 1 }, tokens: { $sum: { $ifNull: ["$tokens", 0] } } } }])
    .toArray();
  return { devices: (agg?.devices as number) ?? 0, tokens: (agg?.tokens as number) ?? 0 };
}

export async function listGenerations({ q, status, page, limit }: { q?: string; status?: string; page: number; limit: number }): Promise<{ items: GenerationRow[]; total: number }> {
  if (viaBridge()) return bridge(`/generations?${qs({ q, status, page, limit })}`);
  const col = (await db()).collection("generationhistories");
  const filter: Document = {};
  if (q) filter.$or = [{ device_id: { $regex: escapeRe(q), $options: "i" } }, { hairstyle: { $regex: escapeRe(q), $options: "i" } }];
  if (status) filter.generation_status = status;
  const [rows, total] = await Promise.all([
    col.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    col.countDocuments(filter),
  ]);
  const items: GenerationRow[] = rows.map((r) => ({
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
  }));
  return { items, total };
}

export async function generationsPerDay(days = 14): Promise<{ day: string; count: number }[]> {
  if (viaBridge()) return bridge(`/generations/per-day?${qs({ days })}`);
  const col = (await db()).collection("generationhistories");
  const since = new Date(Date.now() - days * 86400_000);
  const rows = await col
    .aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ])
    .toArray();
  const map = new Map(rows.map((r) => [String(r._id), r.count as number]));
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(since.getTime() + (i + 1) * 86400_000).toISOString().slice(0, 10);
    return { day, count: map.get(day) ?? 0 };
  });
}

/** Adds (or removes) tokens atomically. Never lets a balance go below zero. Returns the new balance or null. */
export async function adjustTokens(deviceId: string, delta: number): Promise<number | null> {
  if (viaBridge()) return (await bridge<{ balance: number | null }>(`/devices/${encodeURIComponent(deviceId)}/tokens`, { method: "POST", body: { delta } })).balance;
  const col = (await db()).collection("usages");
  const filter: Document = delta < 0 ? { device_id: deviceId, tokens: { $gte: -delta } } : { device_id: deviceId };
  const res = await col.findOneAndUpdate(filter, { $inc: { tokens: delta } }, { returnDocument: "after" });
  return res ? ((res.tokens as number) ?? 0) : null;
}
