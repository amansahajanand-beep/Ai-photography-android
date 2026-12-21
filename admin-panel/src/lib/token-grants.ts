// Core of "give tokens to a device": validation + idempotency + the bridge call, with its dependencies injected
// so it can be tested with a fake store and a fake bridge. No framework imports.
import { z } from "zod";

export const DEVICE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
export const MAX_GRANT = 100_000;

export const grantInputSchema = z.object({
  device_id: z.string().trim().regex(DEVICE_ID_RE, "Invalid device id"),
  amount: z.number({ error: "Enter a whole number of tokens" }).int("Enter a whole number of tokens").min(1, "Amount must be at least 1").max(MAX_GRANT, `Amount cannot exceed ${MAX_GRANT}`),
  request_id: z.string().uuid("request_id must be a UUID"),
  reason: z.string().trim().min(3, "Give a reason").max(300),
});
export type GrantInput = z.infer<typeof grantInputSchema>;

export interface GrantRow {
  request_id: string;
  device_id: string;
  amount: number;
  status: "pending" | "done" | "failed";
  balance_after: number | null;
  error: string | null;
}

export interface GrantStore {
  /** Inserts a pending row. `inserted:false` + the existing row when the request_id was already used. */
  insertPending(row: GrantInput & { actor_id: string | null; actor_email: string | null }): Promise<{ inserted: true } | { inserted: false; existing: GrantRow }>;
  markDone(request_id: string, balance_after: number): Promise<void>;
  markFailed(request_id: string, error: string): Promise<void>;
}

export interface GrantDeps {
  store: GrantStore;
  /** Current device (null when the app never registered it). */
  getDevice(deviceId: string): Promise<{ device_id: string; tokens: number | null } | null>;
  /** Atomic +amount on the device. Returns the new balance, or null when the device does not exist. */
  addTokens(deviceId: string, amount: number, ctx: { request_id: string; reason: string }): Promise<number | null>;
}

export type GrantResult =
  | { ok: true; balance: number; duplicate: boolean; request_id: string }
  | { ok: false; code: "VALIDATION_ERROR" | "DEVICE_NOT_FOUND" | "REQUEST_ID_REUSED" | "REQUEST_IN_PROGRESS" | "PREVIOUS_ATTEMPT_FAILED" | "RESULT_UNKNOWN"; message: string; fields?: Record<string, string> };

export function validateGrant(input: unknown): { ok: true; data: GrantInput } | { ok: false; message: string; fields: Record<string, string> } {
  const parsed = grantInputSchema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  const fields: Record<string, string> = {};
  for (const i of parsed.error.issues) fields[i.path.join(".") || "form"] ??= i.message;
  return { ok: false, message: Object.values(fields)[0] ?? "Invalid input", fields };
}

export async function grantTokens(deps: GrantDeps, raw: unknown, actor: { id: string | null; email: string | null }): Promise<GrantResult> {
  const v = validateGrant(raw);
  if (!v.ok) return { ok: false, code: "VALIDATION_ERROR", message: v.message, fields: v.fields };
  const input = v.data;

  const notFound = { ok: false, code: "DEVICE_NOT_FOUND", message: "Device not found. The app must be opened on that device once before it can receive tokens." } as const;
  // Unknown device: nothing is recorded and the bridge is never asked to write.
  const device = await deps.getDevice(input.device_id);
  if (!device) return notFound;

  // The request_id is the idempotency key: a request id that was already used never reaches the bridge again.
  const ins = await deps.store.insertPending({ ...input, actor_id: actor.id, actor_email: actor.email });

  if (!ins.inserted) {
    const e = ins.existing;
    if (e.device_id !== input.device_id || e.amount !== input.amount) {
      return { ok: false, code: "REQUEST_ID_REUSED", message: "This request id was already used for a different grant. Start a new request." };
    }
    if (e.status === "done" && e.balance_after !== null) return { ok: true, balance: e.balance_after, duplicate: true, request_id: e.request_id };
    if (e.status === "failed") return { ok: false, code: "PREVIOUS_ATTEMPT_FAILED", message: e.error ?? "The previous attempt with this request id did not add any tokens. Start a new request." };
    return { ok: false, code: "REQUEST_IN_PROGRESS", message: "This request is already being processed, or its result is unknown. Check the device balance before trying again." };
  }

  let balance: number | null;
  try {
    balance = await deps.addTokens(input.device_id, input.amount, { request_id: input.request_id, reason: input.reason });
  } catch (e) {
    // The bridge may or may not have applied the change: leave the row 'pending' (never blind-retry) and tell the admin.
    const why = e instanceof Error ? e.message.replace(/\.$/, "") + ". " : "";
    return { ok: false, code: "RESULT_UNKNOWN", message: `${why}The tokens may or may not have been added: check the device balance before trying again.` };
  }
  if (balance === null) {
    await deps.store.markFailed(input.request_id, "Device not found");
    return notFound;
  }
  await deps.store.markDone(input.request_id, balance);
  return { ok: true, balance, duplicate: false, request_id: input.request_id };
}
