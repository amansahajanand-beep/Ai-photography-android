// Client for the Android backend's admin token API (the backend owns the database; this panel never touches it).
//   GET  <path>/:device_id   -> 200 { success, data: { device_id, tokens } } | 404 device unknown
//   POST <path>/add          -> 200/201 { success, data: { device_id, tokens, added, duplicate } } | 404 device unknown
//        headers: x-admin-key, Idempotency-Key      body: { device_id, amount, reason }
// Pure: no framework imports, config and fetch are passed in, so it can be unit-tested.

export interface BackendTokensConfig {
  url: string;
  key: string;
  path?: string;
}

export class BackendApiError extends Error {
  constructor(
    message: string,
    readonly kind: "unreachable" | "unauthorised" | "bad_config" | "backend_error",
    readonly status?: number,
  ) {
    super(message);
    this.name = "BackendApiError";
  }
}

type FetchLike = typeof fetch;

async function call(cfg: BackendTokensConfig, suffix: string, init: { method: "GET" | "POST"; headers?: Record<string, string>; body?: unknown }, fetchImpl: FetchLike) {
  let base: URL;
  try {
    base = new URL(cfg.url);
  } catch {
    throw new BackendApiError("BACKEND_API_URL is not a valid URL.", "bad_config");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !local) throw new BackendApiError("BACKEND_API_URL must use https:// (plain http is only allowed for localhost).", "bad_config");
  if (!cfg.key) throw new BackendApiError("BACKEND_ADMIN_KEY is not set.", "bad_config");

  const path = (cfg.path ?? "/hair/api/admin/tokens").replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.url.replace(/\/+$/, "")}${path}${suffix}`, {
      method: init.method,
      headers: { "x-admin-key": cfg.key, ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
      body: init.body ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    throw new BackendApiError(timeout ? "The app backend did not answer in time." : "Could not reach the app backend. Check BACKEND_API_URL and that the backend is running.", "unreachable");
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON answer (for example a proxy error page) */
  }
  if (res.status === 401 || res.status === 403) throw new BackendApiError("The app backend rejected the admin key (check BACKEND_ADMIN_KEY).", "unauthorised", res.status);
  return { status: res.status, ok: res.ok, body: body as { success?: boolean; data?: { tokens?: unknown; device_id?: unknown } } | null };
}

const balanceOf = (b: { data?: { tokens?: unknown } } | null): number => {
  const t = b?.data?.tokens;
  if (typeof t !== "number" || !Number.isFinite(t)) throw new BackendApiError("The app backend answered in an unexpected format.", "backend_error");
  return t;
};

/** Current balance, or null when the app never registered the device. */
export async function backendGetDevice(cfg: BackendTokensConfig, deviceId: string, fetchImpl: FetchLike = fetch): Promise<{ device_id: string; tokens: number } | null> {
  const r = await call(cfg, `/${encodeURIComponent(deviceId)}`, { method: "GET" }, fetchImpl);
  if (r.status === 404) return null;
  if (!r.ok) throw new BackendApiError(`The app backend returned ${r.status}.`, "backend_error", r.status);
  return { device_id: deviceId, tokens: balanceOf(r.body) };
}

/** Adds tokens (positive integer). Returns the new balance, or null when the device does not exist. The backend applies Idempotency-Key as well. */
export async function backendAddTokens(cfg: BackendTokensConfig, input: { device_id: string; amount: number; reason: string; request_id: string }, fetchImpl: FetchLike = fetch): Promise<number | null> {
  const r = await call(cfg, "/add", { method: "POST", headers: { "Idempotency-Key": input.request_id }, body: { device_id: input.device_id, amount: input.amount, reason: input.reason } }, fetchImpl);
  if (r.status === 404) return null;
  if (!r.ok) throw new BackendApiError(`The app backend returned ${r.status}.`, "backend_error", r.status);
  return balanceOf(r.body);
}
