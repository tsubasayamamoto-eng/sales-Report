import { requireSession } from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/expense/summary — 月次経費サマリのスタブ（教材版）。
 *
 * 元の seller-tools-v2 では経費アプリ（expense_app）が荷造運賃・その他経費・ポイント等の
 * 月次集計を返し、月別売上（MonthlyView）が「総売上ベース」の損益に切り替えていた。
 * 教材版は経費アプリを持たないため常に空オブジェクトを返す
 * → getMonthlyData（src/lib/sales-report/format.ts）は byCategory/categories が無い場合
 *   売上ベースのみで計算する設計なので、月別売上は売上・原価・手数料・粗利で正しく描画される
 *   （荷造運賃・その他経費・ポイント欄は 0 / 「—」になるだけ）。
 */
export async function GET(req: Request) {
  const auth = requireSession(req);
  if ("error" in auth) return auth.error;
  return Response.json({});
}
