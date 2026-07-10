import { requireSession } from "@/lib/server/auth";
import { salesItemsDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/sales/items/component-parents?date=|from=&to=&sku=&mall= — 構成品の親商品一覧。 */
export async function GET(req: Request) {
  const auth = requireSession(req);
  if ("error" in auth) return auth.error;
  const qs = new URL(req.url).searchParams;
  const mall = qs.get("mall") || "all";
  const sku = qs.get("sku") || "";
  const from = qs.get("from");
  const to = qs.get("to");
  const date = qs.get("date");
  const range = from && to ? { from, to } : date ? { date } : { date: "" };
  return Response.json({ rows: salesItemsDb.getParentsForComponent(range, sku, mall) });
}
