import { addTokensAsAdmin } from "@/lib/add-tokens";
import { apiError, apiOk, handle, readJson } from "@/lib/admin-api";

type Ctx = RouteContext<"/api/admin/devices/[deviceId]/tokens">;

const STATUS = { VALIDATION_ERROR: 400, DEVICE_NOT_FOUND: 404, REQUEST_ID_REUSED: 409, REQUEST_IN_PROGRESS: 409, PREVIOUS_ATTEMPT_FAILED: 409, RESULT_UNKNOWN: 503, BACKEND_NOT_CONNECTED: 503 } as const;

// POST /api/admin/devices/:deviceId/tokens
//   Headers: Idempotency-Key: <uuid>    (or "request_id" in the body)
//   Body:    { "amount": 25, "reason": "Support gift" }      amount = positive whole number (1..100000)
//   -> { data: { balance, duplicate, request_id } }
//   The same Idempotency-Key never adds tokens twice: a repeat returns the first result with duplicate:true.
//   Read the balance first with GET /api/admin/devices/:deviceId.
export async function POST(request: Request, ctx: Ctx) {
  return handle(async () => {
    const body = await readJson(request);
    if (!body) return apiError(400, "INVALID_JSON", "Send a JSON object body.");
    const device_id = (await ctx.params).deviceId;
    const request_id = request.headers.get("idempotency-key") ?? body.request_id;
    const r = await addTokensAsAdmin({ device_id, amount: body.amount, request_id, reason: body.reason });
    if (r.ok) return apiOk({ balance: r.balance, duplicate: r.duplicate, request_id: r.request_id });
    return apiError(STATUS[r.code as keyof typeof STATUS] ?? 400, r.code, r.message, "fields" in r ? r.fields : undefined);
  });
}
