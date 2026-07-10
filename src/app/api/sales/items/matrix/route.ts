import { requireSession } from "@/lib/server/auth";
import { salesItemsDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/sales/items/matrix?sku=&from=&to=&mall=&is_component= — 商品詳細 日次マトリクス。 */
export async function GET(req: Request) {
  const auth = requireSession(req);
  if ("error" in auth) return auth.error;
  const qs = new URL(req.url).searchParams;
  const sku = qs.get("sku") || "";
  const from = qs.get("from") || "";
  const to = qs.get("to") || "";
  const mall = qs.get("mall") || "all";
  const isComp = qs.get("is_component") === "1";
  if (!sku) return Response.json({ error: "sku が必要です" }, { status: 400 });
  return Response.json(salesItemsDb.getItemDailyMatrix(sku, from, to, mall, isComp));
}
