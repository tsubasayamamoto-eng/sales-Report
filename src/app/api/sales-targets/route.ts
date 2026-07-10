import { requireSession, requireEditor } from "@/lib/server/auth";
import { salesTargetsDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/sales-targets?ym=YYYY-MM — モール別目標マップ。 */
export async function GET(req: Request) {
  const auth = requireSession(req);
  if ("error" in auth) return auth.error;
  const ym = new URL(req.url).searchParams.get("ym") || "";
  if (!/^\d{4}-\d{2}$/.test(ym)) return Response.json({ error: "ym は YYYY-MM 形式" }, { status: 400 });
  return Response.json(salesTargetsDb.readTargetsByMonth(ym));
}

/** PUT /api/sales-targets — 目標 UPSERT。editor/admin。 */
export async function PUT(req: Request) {
  const auth = requireSession(req);
  if ("error" in auth) return auth.error;
  const forbid = requireEditor(auth.session);
  if (forbid) return forbid;
  const body = ((await req.json().catch(() => ({}))) || {}) as Record<string, unknown>;
  const ym = String(body.ym || "");
  if (!/^\d{4}-\d{2}$/.test(ym)) return Response.json({ error: "ym は YYYY-MM 形式" }, { status: 400 });
  return Response.json(
    salesTargetsDb.upsertTarget(ym, String(body.mall_type || ""), Number(body.target_sales) || 0, auth.session),
  );
}
