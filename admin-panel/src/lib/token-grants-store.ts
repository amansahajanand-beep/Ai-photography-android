import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import type { GrantRow, GrantStore } from "@/lib/token-grants";

const COLS = "request_id,device_id,amount,status,balance_after,error";

/** Supabase-backed idempotency store (table public.token_grants, migration 0006). */
export const supabaseGrantStore: GrantStore = {
  async insertPending(row) {
    const db = adminClient();
    const { error } = await db.from("token_grants").insert({
      request_id: row.request_id,
      device_id: row.device_id,
      amount: row.amount,
      reason: row.reason,
      actor_id: row.actor_id,
      actor_email: row.actor_email,
      status: "pending",
    });
    if (!error) return { inserted: true };
    if (error.code !== "23505") throw new Error(`Could not record the grant: ${error.message}`);
    const { data, error: readError } = await db.from("token_grants").select(COLS).eq("request_id", row.request_id).single();
    if (readError || !data) throw new Error("Could not read the earlier grant for this request id.");
    return { inserted: false, existing: data as GrantRow };
  },
  async markDone(request_id, balance_after) {
    const { error } = await adminClient().from("token_grants").update({ status: "done", balance_after, completed_at: new Date().toISOString() }).eq("request_id", request_id);
    if (error) console.error("token_grants markDone failed:", error.message);
  },
  async markFailed(request_id, message) {
    const { error } = await adminClient().from("token_grants").update({ status: "failed", error: message, completed_at: new Date().toISOString() }).eq("request_id", request_id);
    if (error) console.error("token_grants markFailed failed:", error.message);
  },
};
