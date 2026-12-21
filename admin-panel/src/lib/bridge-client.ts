// Client for the bridge service (see /bridge). Pure: no framework imports and the config is passed in, so it can be unit-tested.

export interface BridgeConfig {
  url: string;
  key: string;
}

/** A failure talking to the bridge (unreachable, rejected key, bridge or database error). The message is safe to show to an admin. */
export class BridgeError extends Error {
  constructor(
    message: string,
    readonly kind: "unreachable" | "unauthorised" | "bad_config" | "bridge_error",
    readonly status?: number,
  ) {
    super(message);
    this.name = "BridgeError";
  }
}

type FetchLike = typeof fetch;

/** Calls the bridge (bearer key). Plain http is only allowed for localhost. Returns the HTTP status and parsed JSON body. */
export async function bridgeRaw(
  cfg: BridgeConfig,
  path: string,
  init?: { method?: "GET" | "POST"; body?: unknown },
  fetchImpl: FetchLike = fetch,
): Promise<{ status: number; ok: boolean; body: unknown }> {
  let base: URL;
  try {
    base = new URL(cfg.url);
  } catch {
    throw new BridgeError("BRIDGE_URL is not a valid URL.", "bad_config");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !local) throw new BridgeError("BRIDGE_URL must use https:// (plain http is only allowed for localhost).", "bad_config");

  let res: Response;
  try {
    res = await fetchImpl(`${cfg.url}${path}`, {
      method: init?.method ?? "GET",
      headers: { authorization: `Bearer ${cfg.key}`, ...(init?.body ? { "content-type": "application/json" } : {}) },
      body: init?.body ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    throw new BridgeError(timeout ? "The bridge did not answer in time. Check that it is running." : "Could not reach the bridge. Check that it is running and BRIDGE_URL is correct.", "unreachable");
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON body (for example a proxy error page) */
  }
  return { status: res.status, ok: res.ok, body };
}

/** Like bridgeRaw but throws a BridgeError for any non-2xx answer. */
export async function bridgeCall<T>(cfg: BridgeConfig, path: string, init?: { method?: "GET" | "POST"; body?: unknown }, fetchImpl?: FetchLike): Promise<T> {
  const r = await bridgeRaw(cfg, path, init, fetchImpl);
  if (r.ok) return r.body as T;
  if (r.status === 401) throw new BridgeError("The bridge rejected the key (check BRIDGE_KEY).", "unauthorised", 401);
  if (r.status === 502) throw new BridgeError("The bridge is running but cannot reach the database (check its MongoDB settings and the Atlas IP allowlist).", "bridge_error", 502);
  throw new BridgeError(`The bridge returned ${r.status}.`, "bridge_error", r.status);
}

/**
 * Exact device lookup through the bridge's GET /devices/:id. Resolves to null when the app never registered the device.
 * An older bridge without that route answers 404 {"error":"not found"}; in that case fall back to the list search, so the
 * panel keeps working while the bridge is being updated.
 */
export async function bridgeGetDevice<D extends { device_id: string }>(cfg: BridgeConfig, deviceId: string, fetchImpl?: FetchLike): Promise<D | null> {
  const r = await bridgeRaw(cfg, `/devices/${encodeURIComponent(deviceId)}`, undefined, fetchImpl);
  if (r.ok) return r.body as D;
  const msg = (r.body as { error?: string } | null)?.error;
  if (r.status === 404 && msg === "device not found") return null;
  if (r.status === 404) {
    const list = await bridgeCall<{ items: D[] }>(cfg, `/devices?${new URLSearchParams({ q: deviceId, page: "1", limit: "50" })}`, undefined, fetchImpl);
    return list.items.find((d) => d.device_id === deviceId) ?? null;
  }
  if (r.status === 401) throw new BridgeError("The bridge rejected the key (check BRIDGE_KEY).", "unauthorised", 401);
  if (r.status === 502) throw new BridgeError("The bridge is running but cannot reach the database (check its MongoDB settings and the Atlas IP allowlist).", "bridge_error", 502);
  throw new BridgeError(`The bridge returned ${r.status}.`, "bridge_error", r.status);
}
