import "server-only";
import { requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { adjustTokens, getDevice, isMongoConfigured } from "@/lib/mongo";
import { serverEnv } from "@/lib/env";
import { backendAddTokens, backendGetDevice } from "@/lib/backend-tokens-client";
import { grantTokens, DEVICE_ID_RE, type GrantResult } from "@/lib/token-grants";
import { supabaseGrantStore } from "@/lib/token-grants-store";

/** The app backend's own admin token API is preferred (no database access here); the bridge / MongoDB is the fallback. */
const backendCfg = () => ({ url: serverEnv.backendApiUrl, key: serverEnv.backendAdminKey, path: serverEnv.backendTokensPath });
const viaBackendApi = () => Boolean(serverEnv.backendApiUrl && serverEnv.backendAdminKey);
const isConnected = () => viaBackendApi() || isMongoConfigured();

const NOT_CONNECTED = { ok: false, code: "BACKEND_NOT_CONNECTED", message: "Not connected to the app backend. Set BACKEND_API_URL and BACKEND_ADMIN_KEY." } as const;
export type AddTokensResult = GrantResult | typeof NOT_CONNECTED;

/** Admin-only: add tokens to a device exactly once per request_id. Throws PermissionError / BridgeError (mapped by callers). */
export async function addTokensAsAdmin(input: unknown): Promise<AddTokensResult> {
  const session = await requirePermission("devices:write");
  if (!isConnected()) return NOT_CONNECTED;
  const result = await grantTokens(
    viaBackendApi()
      ? {
          store: supabaseGrantStore,
          getDevice: (id) => backendGetDevice(backendCfg(), id),
          addTokens: (id, amount, ctx) => backendAddTokens(backendCfg(), { device_id: id, amount, ...ctx }),
        }
      : {
          store: supabaseGrantStore,
          getDevice: async (id) => {
            const d = await getDevice(id);
            return d ? { device_id: d.device_id, tokens: d.tokens } : null;
          },
          addTokens: (id, amount) => adjustTokens(id, amount),
        },
    input,
    { id: session.userId, email: session.email },
  );
  if (result.ok && !result.duplicate) {
    const i = input as { device_id: string; amount: number; reason: string };
    await audit(session, { action: "update", entity: "device_tokens", entityId: i.device_id, summary: `+${i.amount} tokens (${i.reason})`, details: { amount: i.amount, reason: i.reason, balance: result.balance, request_id: result.request_id } });
  }
  return result;
}

/** Admin-only: does the device exist, and what is its balance? */
export async function lookupDeviceAsAdmin(deviceId: string): Promise<{ ok: true; exists: false } | { ok: true; exists: true; device_id: string; balance: number } | typeof NOT_CONNECTED | { ok: false; code: "VALIDATION_ERROR"; message: string }> {
  await requirePermission("devices:write");
  if (!isConnected()) return NOT_CONNECTED;
  const id = deviceId.trim();
  if (!DEVICE_ID_RE.test(id)) return { ok: false, code: "VALIDATION_ERROR", message: "Invalid device id." };
  const d = viaBackendApi() ? await backendGetDevice(backendCfg(), id) : await getDevice(id);
  return d ? { ok: true, exists: true, device_id: d.device_id, balance: d.tokens ?? 0 } : { ok: true, exists: false };
}
