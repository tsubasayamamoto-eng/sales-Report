import { requireSession, requireEditor } from "@/lib/server/auth";
import { salesDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/sales — sales 全件（date DESC）。 */
export async function GET(req: Request) {
  const auth = requireSession(req);
  if ("error" in auth) return auth.error;
  return Response.json(salesDb.readSales());
}

/** POST /api/sales — 手動売上追加（現フロント未使用・互換移植）。editor/admin。 */
export async function POST(req: Request) {
  const auth = requireSession(req);
  if ("error" in auth) return auth.error;
  const forbid = requireEditor(auth.session);
  if (forbid) return forbid;
  const body = ((await req.json().catch(() => ({}))) || {}) as Record<string, unknown>;
  return Response.json(salesDb.insertSale(body, auth.session), { status: 201 });
}
