"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { adjustTokens, isMongoConfigured } from "@/lib/mongo";
import { addTokensAsAdmin, lookupDeviceAsAdmin } from "@/lib/add-tokens";
import { fail, guard, ok, zodFail, type ActionResult } from "@/lib/action";

export async function adjustDeviceTokens(input: { device_id: string; delta: number; reason: string }): Promise<ActionResult<{ balance: number }>> {
  return guard(async () => {
    const session = await requirePermission("devices:write");
    if (!isMongoConfigured()) return fail("The backend database is not connected.");
    const parsed = z
      .object({ device_id: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/), delta: z.coerce.number().int().min(-100000).max(100000).refine((n) => n !== 0, "Enter a non-zero amount"), reason: z.string().trim().min(3, "Give a reason").max(300) })
      .safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const { device_id, delta, reason } = parsed.data;
    const balance = await adjustTokens(device_id, delta);
    if (balance === null) return fail(delta < 0 ? "Not enough tokens on this device for that deduction." : "Device not found.");
    await audit(session, { action: "update", entity: "device_tokens", entityId: device_id, summary: `${delta > 0 ? "+" : ""}${delta} tokens (${reason})`, details: { delta, reason, balance } });
    revalidatePath("/users");
    return ok({ balance });
  });
}

/** "Give tokens" dialog, step 1: current balance of a device id. */
export async function lookupDevice(deviceId: string): Promise<ActionResult<{ exists: boolean; balance: number }>> {
  return guard(async () => {
    const r = await lookupDeviceAsAdmin(deviceId);
    if (!r.ok) return fail(r.message);
    return ok({ exists: r.exists, balance: r.exists ? r.balance : 0 });
  });
}

/** "Give tokens" dialog, step 2: add a positive number of tokens, exactly once per request_id. */
export async function addDeviceTokens(input: { device_id: string; amount: number; request_id: string; reason: string }): Promise<ActionResult<{ balance: number; duplicate: boolean }>> {
  return guard(async () => {
    const r = await addTokensAsAdmin(input);
    if (!r.ok) return fail(r.message, "fields" in r ? r.fields : undefined);
    revalidatePath("/users");
    return ok({ balance: r.balance, duplicate: r.duplicate });
  });
}
