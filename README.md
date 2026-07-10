# 売上レポート教材版 — 自分の EC 売上を日別/月別/商品別に可視化する

EC 事業者向けの **売上データ可視化を学ぶための教材リポジトリ**です。
「Crossmall（クロスモール）から注文CSVを自動ダウンロード → SQLite に取り込み → 日別/月別/商品別の
損益ダッシュボードで見る」という流れを、実際に自分の売上データで動かしながら学べます。

> このリポは、複数アプリを束ねる社内ツール基盤「Seller Tools v2」から、**売上レポートアプリ1つだけ**を
> 抜き出して教材用に整えたものです（ログイン・他アプリ・広告費/経費連携・常駐ワーカーなどは外し、
> ローカル単独で動くようにしています）。マルチアプリ構成（ホームのアプリランチャー＋左ナビ）は
> そのまま残しているので、同じ仕組みで2つ目以降のアプリを足すこともできます。

技術スタック: **Next.js 16 (App Router) / React 19 / TypeScript / Tailwind CSS v4 / SQLite (better-sqlite3) / Playwright**

---

## これを動かすのに自分で用意するもの（重要）

各自が以下を用意します（このリポには著者のデータ・認証情報は一切含まれません）。

| 用意するもの | 用途 | 費用の目安 |
|---|---|---|
| **Node.js 20 以上** | 実行環境 | 無料 |
| **Crossmall アカウント（ID / パスワード）** | 注文・商品マスター CSV の自動ダウンロード | 契約による |
| **Playwright Chromium** | 自動ダウンロード用ブラウザ（約200MB） | 無料 |

> ⚠️ **Crossmall を持っていなくても大丈夫です。** 同梱の架空デモデータで画面は動きます。
> さらに `npm run demo` で練習用サンプルCSVの取込（CSV → SQLite → 画面）も体験できます。
> まずデモで画面と仕組みを掴んでから、自分の Crossmall を繋ぐ、という順番がおすすめです。

---

## セットアップ

### 1. クローン & 依存インストール

```powershell
git clone <このリポのURL> sales-report-edu
cd sales-report-edu
npm install
npx playwright install chromium   # Crossmall 自動DLを使う場合のブラウザ本体（約200MB）
```

> Windows で `better-sqlite3` のビルドに失敗する場合は、**Visual Studio Build Tools（C++）** を入れてから
> `npm install` をやり直してください（npm がエラーメッセージで案内します）。

### 2. DB 初期化 & 起動（まずはデモデータで）

```powershell
npm run migrate    # SQLite を初期化（data/sellertools.db。架空デモデータも入る）
npm run dev        # http://localhost:3000 で起動
```

ブラウザで **http://localhost:3000** を開くと、ホームのランチャーに「売上レポート」が出ます。
デモデータは **2026年7月1〜9日が日別**で入っています（日別売上タブで 2026年7月 に移動）。
2026年1〜6月は月別売上グラフ用の**月次代表値**（各月1日に月商をまとめた1行）だけなので、
日別売上タブで 6月以前を開くと 1日に月商が集中して見えます（デモの仕様です）。

### 3. 取込フローの練習（任意・Crossmall 不要）

```powershell
npm run demo       # 練習用サンプルCSV（架空）をコピーして 商品マスター → 受注 の順に取込
```

### 4. 自分の Crossmall を繋ぐ（実データ）

`apps/sales_report_app/crossmall_download/.env` に自分の Crossmall 認証を書き（**コミット禁止**・
gitignore 済み）、DL → 取込を実行します。**詳しい手順は [docs/SETUP.md](docs/SETUP.md)** にまとめています。

```powershell
npm run sync       # 商品マスターDL → 注文DL → 商品取込 → 注文取込 を一括実行
npm run dev
```

---

## 画面と使い方

| 画面 | 開き方 | 役割 |
|---|---|---|
| ホーム | `/` | アプリ・ランチャー（登録アプリ一覧） |
| 📊 日別売上 | `/sales_report_app` | 月間目標 vs 実績（モール別達成率バー）＋日別×モール別の売上/粗利ピボット。日付展開で損益明細 |
| 📅 月別売上 | 画面上部タブ | 月次売上推移（モール別積み上げ）・月次利益推移・年間損益サマリー |
| 📈 商品別売上 | 画面上部タブ | SKU別の期間集計（構成品/通常の切替・モール別内訳）→ クリックで日次詳細 |

- **月間売上目標**はダッシュボードの入力欄に直接入力すると保存されます（達成率バーが動きます）。
- **広告費・荷造運賃・その他経費は本教材ではスコープ外**です（「—」表示になります。表は崩れません）。

---

## よく使うコマンド

```powershell
npm run dev              # 開発サーバー（http://localhost:3000）
npm run migrate          # DB マイグレーション適用（初回はデモデータ投入も）
npm run demo             # 練習用サンプルCSVで取込フローを体験（Crossmall 不要）
npm run dl:products      # Crossmall から商品マスターCSVを自動DL（原価の素）
npm run dl:orders        # Crossmall から注文詳細CSVを自動DL（売上の素）
npm run import:products  # 商品マスターCSV → SQLite
npm run import:orders    # 注文CSV → SQLite（原価焼き込み。商品取込を先に！）
npm run sync             # 上記4つを正しい順で一括実行
npm run typecheck        # 型チェック（tsc --noEmit）
npm run build            # 本番ビルド
```

---

## 手数料率を自分の実費率に直す（重要）

モール手数料は **Amazon 11% / 楽天・Yahoo・Qoo10 10%** で固定計算しています。自分の実費率と違う場合は
以下の2箇所を編集してください（**表示時に毎回計算**するので、取込のやり直しは不要です）:

1. [src/lib/sales-report/format.ts](src/lib/sales-report/format.ts) の `FEE_RATE` / `FEE_RATES`（日別・月別画面用）
2. [db/sales-items.js](db/sales-items.js) の `FEE_RATES`（商品別の日次詳細用）

編集後は `npm run dev` を再起動すれば反映されます。

---

## 仕組み（学習ポイント）

- **表示と取込は完全分離**: 画面は SQLite を読むだけ。データを入れるのは取込スクリプト
  （`apps/sales_report_app/scripts/import/`）の仕事。
- **原価は取込時スナップショット**: 商品マスターの仕入単価（税込）× 数量を `sales_items.cost` に
  焼き込む。マスターを後で変えても過去の原価は変わらない。
- **利益は表示時に計算**: 粗利 = 売上 − 原価 − 手数料 / 限界利益 = 粗利 − 広告費 − 荷造運賃 /
  営業利益 = 限界利益 − その他経費（`src/lib/sales-report/format.ts` の `computeProfits`）。
- **常駐ワーカーなし**: 取込はコマンドを手で叩くオンデマンド実行（元リポは cron 常駐）。
  毎日自動化したい場合は Windows タスクスケジューラ等の OS 側ジョブに `npm run sync` を登録します
  （→ [docs/SETUP.md](docs/SETUP.md) 付録）。

---

## ライセンス

[LICENSE](LICENSE) を参照（MIT）。依存ライブラリも MIT / Apache-2.0 等の商用利用可能なものです。
