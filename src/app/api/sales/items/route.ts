import { requireSession } from "@/lib/server/auth";
import { salesItemsDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/sales/items?date=|from=&to=&mall= — 商品別集計 + 利用可能日付。旧 server.js。 */
export async function GET(req: Request) {
  const auth = requireSession(req);
  if ("error" in auth) return auth.error;
  const qs = new URL(req.url).searchParams;
  const mall = qs.get("mall") || "all";
  const from = qs.get("from");
  const to = qs.get("to");
  const date = qs.get("date");
  const range = from && to ? { from, to } : date ? { date } : { date: "" };
  const rows = salesItemsDb.getItemsByDate(range, mall);
  return Response.json({ rows, dates: salesItemsDb.getAvailableDates() });
}
