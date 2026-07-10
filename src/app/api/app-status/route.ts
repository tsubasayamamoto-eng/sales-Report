import { requireSession } from "@/lib/server/auth";
import { appStatusDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/app-status → AppStatus[]（ダッシュボードのカード SSoT。residency 付き）
export async function GET(req: Request) {
  const auth = requireSession(req);
  if ("error" in auth) return auth.error;
  return Response.json(appStatusDb.readAppStatus());
}
