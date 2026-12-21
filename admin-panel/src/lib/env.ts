// Public values are inlined by Next at build time; secrets are only read on the server.
export const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export function isSupabaseConfigured() {
  return Boolean(supabaseUrl && supabaseAnonKey);
}

export const serverEnv = {
  get serviceRoleKey() {
    return process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  },
  /** Key of the existing Android app backend. Requests made with it get Android content unless they name a platform. */
  get catalogApiKey() {
    return process.env.CATALOG_API_KEY ?? "";
  },
  /** Optional key for an iOS app backend (not connected yet). Requests made with it get iOS content. */
  get catalogApiKeyIos() {
    return process.env.CATALOG_API_KEY_IOS ?? "";
  },
  get mongoUri() {
    return process.env.MONGODB_URI ?? "";
  },
  get mongoDb() {
    return process.env.MONGODB_DB ?? "hair-backend";
  },
  /** Optional: URL + key of the small bridge service running next to the backend's MongoDB (see /bridge). */
  get bridgeUrl() {
    return (process.env.BRIDGE_URL ?? "").replace(/\/+$/, "");
  },
  get bridgeKey() {
    return process.env.BRIDGE_KEY ?? "";
  },
  /** Optional: the Android backend's own admin token API (preferred for giving tokens: no database access needed here). */
  get backendApiUrl() {
    return (process.env.BACKEND_API_URL ?? "").replace(/\/+$/, "");
  },
  get backendAdminKey() {
    return process.env.BACKEND_ADMIN_KEY ?? "";
  },
  /** Path of the backend's admin token API (GET <path>/:device_id, POST <path>/add). */
  get backendTokensPath() {
    return (process.env.BACKEND_ADMIN_TOKENS_PATH ?? "/hair/api/admin/tokens").replace(/\/+$/, "");
  },
};

/** Everything the panel needs to start: public keys plus the server-only service-role key. */
export function isFullyConfigured() {
  return isSupabaseConfigured() && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
}
