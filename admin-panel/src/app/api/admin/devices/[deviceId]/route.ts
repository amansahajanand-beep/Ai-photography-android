import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { getDevice, isMongoConfigured, listGenerations } from "@/lib/mongo";
import { apiError, apiOk, handle } from "@/lib/admin-api";
import { lookupDeviceAsAdmin } from "@/lib/add-tokens";
import { serverEnv } from "@/lib/env";

type Ctx = RouteContext<"/api/admin/devices/[deviceId]">;
const deviceIdSchema = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);

// GET /api/admin/devices/:deviceId  -> is this device known (has it used the app)? + coin balance + last 5 generations
export async function GET(_req: Request, ctx: Ctx) {
  return handle(async () => {
    await requirePermission("devices:write");
    // Through the app backend's admin token API (no database access here): exists + coins only.
    if (serverEnv.backendApiUrl && serverEnv.backendAdminKey) {
      const r = await lookupDeviceAsAdmin((await ctx.params).deviceId);
      if (!r.ok) return apiError(r.code === "VALIDATION_ERROR" ? 400 : 503, r.code, r.message);
      return apiOk(r.exists ? { exists: true, device_id: r.device_id, coins: r.balance } : { exists: false, device_id: (await ctx.params).deviceId });
    }
    if (!isMongoConfigured()) return apiError(503, "BACKEND_NOT_CONNECTED", "The backend database is not connected.");
    const id = deviceIdSchema.safeParse((await ctx.params).deviceId);
    if (!id.success) return apiError(400, "VALIDATION_ERROR", "Invalid device id.");
    const device = await getDevice(id.data);
    if (!device) return apiOk({ exists: false, device_id: id.data });
    const recent = await listGenerations({ q: id.data, page: 1, limit: 5 }).catch(() => ({ items: [], total: 0 }));
    return apiOk({
      exists: true,
      ...device,
      coins: device.tokens ?? 0,
      generations_total: recent.total,
      recent_generations: recent.items.filter((g) => g.device_id === id.data),
    });
  });
}
