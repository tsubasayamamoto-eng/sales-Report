# 売上レポート教材版 — プロジェクトルール

このリポは、EC の売上データ可視化を学ぶ **学習用の Web アプリ**です。
複数アプリ基盤「Seller Tools v2」から **売上レポートアプリ1つ**を抽出し、ローカル単独・認証なしで
動くように軽量化した教材版です。

- 言語: やり取りは日本語。ターミナルは OS 標準シェル。
- 編集時は依頼範囲に集中し、無関係なリファクタを増やさない。

---

## アプリ構成

- **app_status テーブル（SQL）→ 自動ナビ**方式。`data/migrations/003_sales_report_app.sql` の1行 INSERT で
  ホームのランチャーと左ナビに出る（新アプリも同様に足せる）。
- ルート: ページ=`src/app/sales_report_app/`、API=`src/app/api/sales*`（V2 由来のフラットパスを維持）、
  ロジック/型=`src/lib/sales-report/`、UI=`src/components/sales-report/`、DB アクセサ=`db/*.js`（CommonJS）、
  マイグレーション=`data/migrations/*.sql`。
- **DB は単一構成**: メインDB `data/sellertools.db` にシェル土台（app_status/change_log）と売上テーブルを同居。
  V2 の `db/*.js` を無改変で使うための意図的な選択（seller-tools-edu のマルチDB方式とは異なる）。
- 認証はローカル用にスタブ化（`src/lib/server/auth.ts` が常に許可・`src/lib/api-client.ts` が固定セッション）。
- パスエイリアス: `@/* → ./src/*`。ポート 3000。

## 責務境界（厳守）

- **表示と取込は完全分離**。画面（API）は SQLite を読むだけで再計算・再取込しない。
- **原価は取込時スナップショット**: `run-import.js` が商品マスターの仕入単価×数量を `sales_items.cost` に焼き込む。
- **利益は表示時計算**: `src/lib/sales-report/format.ts` の `computeProfits`（手数料率もここ。
  商品別詳細のサーバ側計算は `db/sales-items.js` の同名定義）。
- **広告費・月次経費はスコープ外**: `/api/product-ads/daily` と `/api/expense/summary` はスタブ
  （空を返し画面は「—」表示）。`product_ads_daily` テーブルはスキーマのみ残す（sales-items.js が JOIN するため削除禁止）。

## データパイプライン（オンデマンド実行のみ・常駐なし）

- DL: `apps/sales_report_app/crossmall_download/`（Playwright。認証は同フォルダの `.env`）。
- 取込: `apps/sales_report_app/scripts/import/`（商品マスター → 受注の順が必須）。
- 一括: `npm run sync`。練習: `npm run demo`（`data/samples/` の架空CSV）。
- デモシード（`004_sample_seed.sql`）は source='csv' なので取込実行で置き換わる設計。

## 禁止事項

- `.env`・実CSV・`data/*.db`・`debug_*.png` をコミットしない（.gitignore 済み）。
- 抽出元 Seller Tools v2 のリポジトリには一切書き込まない。
- 同梱データは架空（DEMO-*）のみ。実売上・実商品を混ぜない。
