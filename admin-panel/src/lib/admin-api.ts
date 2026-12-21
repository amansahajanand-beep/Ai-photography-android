import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { PermissionError } from "@/lib/auth";
import { BridgeError } from "@/lib/bridge-client";
import { BackendApiError } from "@/lib/backend-tokens-client";
import { adminClient } from "@/lib/supabase/admin";
import type { ActionResult } from "@/lib/action";

/** Consistent envelope for the admin REST API: { data } on success, { error: { code, message, fields? } } on failure. */
export function apiOk<T>(data: T, status = 200) {
  return NextResponse.json({ data }, { status, headers: { "Cache-Control": "no-store" } });
}
export function apiError(status: number, code: string, message: string, fields?: Record<string, string>) {
  return NextResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status, headers: { "Cache-Control": "no-store" } });
}

/** Maps a server-action result to an HTTP response. */
export function fromResult<T>(res: ActionResult<T>, okStatus = 200) {
  if (res.ok) return apiOk(res.data ?? null, okStatus);
  if (/not signed in/i.test(res.error)) return apiError(401, "UNAUTHORIZED", res.error);
  if (/do not have permission/i.test(res.error)) return apiError(403, "FORBIDDEN", res.error);
  if (/not found|no longer exists/i.test(res.error)) return apiError(404, "NOT_FOUND", res.error);
  return apiError(res.fieldErrors ? 400 : 409, res.fieldErrors ? "VALIDATION_ERROR" : "CONFLICT", res.error, res.fieldErrors);
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Runs a handler, turning thrown permission/unexpected errors into JSON responses. */
export async function handle(fn: () => Promise<Response>) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PermissionError) return apiError(/not signed in/i.test(e.message) ? 401 : 403, /not signed in/i.test(e.message) ? "UNAUTHORIZED" : "FORBIDDEN", e.message);
    if (e instanceof BackendApiError) return apiError(503, "BACKEND_UNAVAILABLE", e.message);
    if (e instanceof BridgeError) return apiError(503, "BRIDGE_UNAVAILABLE", e.message);
    console.error(e);
    return apiError(500, "INTERNAL_ERROR", "Something went wrong.");
  }
}

const uuid = z.string().uuid();

/** Accepts a uuid or the public slug and returns the row's uuid (or null). */
export async function resolveId(table: "categories" | "templates", idOrSlug: string): Promise<string | null> {
  if (uuid.safeParse(idOrSlug).success) return idOrSlug;
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(idOrSlug)) return null;
  const { data } = await adminClient().from(table).select("id").eq("slug", idOrSlug).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}
