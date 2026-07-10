/**
 * Next.js 起動時に 1 回だけ走るフック。
 * getDb() を呼んで data/migrations/*.sql の未適用分を自動適用する
 * （シェル土台 app_status/change_log ＋ 売上レポートの全テーブル。単一DB構成）。
 * NEXT_RUNTIME==='nodejs' ガードで Edge 評価時のネイティブ呼び出しを防ぐ。
 *
 * 教材版メモ: 元リポはここでユーザー seed・期限切れセッション掃除も行っていたが、
 * 認証を外したため migrations 適用のみに簡略化している。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getDb } = await import("@/lib/db");
    getDb();
    console.log("[instrumentation] db ready, migrations applied");
  }
}
