import { requireSession } from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/product-ads/daily — 広告費日次のスタブ（教材版）。
 *
 * 元の seller-tools-v2 は Amazon 広告 API / 楽天RPP / Yahoo の広告レポートを取り込んで
 * product_ads_daily から日次集計を返すが、教材版は「売上・原価・利益・目標」に絞り
 * 広告費はスコープ外にしている。常に空の rows を返す → 画面側は ad_cost=null のまま
 * 「—」表示になる（page.tsx の広告費注入がスキップされるだけで、表は崩れない）。
 *
 * 広告費まで扱いたい場合は V2 の ads_download / run-import-ads.js 一式が必要（本教材には同梱しない）。
 */
export async function GET(req: Request) {
  const auth = requireSession(req);
  if ("error" in auth) return auth.error;
  return Response.json({ rows: [] });
}
