# セットアップ詳細 — 自分の Crossmall を繋いで実売上を見る

このドキュメントは、[README.md](../README.md) のセットアップの続きとして、
**自分の Crossmall（クロスモール）アカウントを繋いで実売上データを取り込む**手順を説明します。

## 1. 全体像

```
Crossmall（クロスモール）
   │  ① Playwright が自動ログインして CSV をダウンロード
   ▼
Shift_JIS の CSV ファイル
   ├─ 注文詳細CSV      → apps/sales_report_app/crossmall_download/output/
   └─ 商品マスターCSV  → apps/sales_report_app/crossmall_download/output_products/{component,page,set}/
   │  ② 取込スクリプトがパースして SQLite へ
   ▼
SQLite（data/sellertools.db）
   ├─ sales / sales_items（売上・明細。原価はここで焼き込み）
   └─ products / page_components（商品マスター。原価の素）
   │  ③ 画面は DB を読むだけ
   ▼
売上レポート画面（http://localhost:3000/sales_report_app）
```

- ①②は `npm run sync` で一括実行できます（内部は 商品DL → 注文DL → 商品取込 → 注文取込 の順）。
- **順番が大事**: 原価は「商品マスターの仕入単価 × 数量」を注文取込時に計算するため、
  **商品マスターの取込が先**です（`sync` は正しい順で実行します）。

## 2. Crossmall 認証（.env）

認証ファイルの置き場所は **ルートではなく** ダウンローダと同じフォルダです:

```
apps/sales_report_app/crossmall_download/.env
```

中身（値は自分のものに置き換え）:

```
CROSSMALL_ID=（Crossmall のログインメールアドレス）
CROSSMALL_PASSWORD=（Crossmall のパスワード）
CROSSMALL_URL=https://www.crossmall.jp/
# 任意: 商品マスターDLで使う「CSV出力項目テンプレート」の ID（§4 参照。未指定なら画面の既定のまま）
CROSSMALL_CSV_GROUP_ITEM=
CROSSMALL_CSV_GROUP_SET=
```

- `CROSSMALL_URL` は通常省略可（既定値が上記）。
- ⚠️ **このファイルは絶対にコミットしないでください**（`.gitignore` 済みですが、`git status` で
  出てこないことを一度確認すると安心です）。
- Gmail 連携などの追加設定は不要です（ID/PW だけでログインできます。2段階認証はありません）。

## 3. 初回はブラウザを目視確認（--headed）

いきなり自動実行せず、初回は実際のブラウザを表示して動きを確認するのがおすすめです:

```powershell
node apps/sales_report_app/crossmall_download/download.js --headed
```

ログイン → ダウンロードページ → CSV 生成 → ダウンロード完了までが見えます。
失敗すると `debug_*.png`（スクリーンショット）が同フォルダに保存されるので原因確認に使えます。

商品マスター側も同様に確認できます:

```powershell
node apps/sales_report_app/crossmall_download/download-products.js --headed
```

## 4. Crossmall 側の CSV 出力設定（重要）

取込スクリプトは CSV の **列位置を固定**で読んでいます。以下の前提が崩れると取込が列ズレします。

### 注文詳細CSV（売上の素）

- CSV タイプは「**注文詳細**」（スクリプトが画面上で自動選択します）
- 「**構成品商品情報を出力する**」= **ON**（スクリプトが自動設定。**原価計算に必須**）
- 処理フェーズ = 全て / 生成方法 = 全て（FBA 含む。スクリプトが自動設定）

⚠️ Crossmall の CSV 出力項目テンプレートをカスタマイズしているアカウントでは、列の並びが標準と
異なる可能性があります。心配な場合は一度 Crossmall の画面から手動で注文詳細CSVを出力し、
**1列目が「管理番号」、114列目付近が「商品SKUコード」** になっているか確認してください
（列レイアウトの詳細は §7 の表）。

### 商品マスターCSV（原価の素）

商品マスターDL（`dl:products`）は「CSV出力項目テンプレート」（画面のプルダウン）を使います。
テンプレートの **ID はアカウントごとに異なる**ため、標準以外のテンプレートを使いたい場合は
`.env` の `CROSSMALL_CSV_GROUP_ITEM`（商品情報用）/ `CROSSMALL_CSV_GROUP_SET`（セット品情報用）に
自分のアカウントの ID を設定します（未指定なら画面の既定テンプレートのまま生成）。

- ID の調べ方: Crossmall のダウンロード画面でテンプレートのプルダウンを開き、ブラウザの開発者
  ツールで `<select id="csv_group_id">` の `<option value="…">` を確認（`--headed` で開くと楽です）。
- 取込側の前提: 商品情報 = **41列**の標準レイアウト（1列目「商品コード」・16列目「仕入単価(税込)」）、
  セット品情報 = **6列**（区分/親商品コード/親SKU/構成品コード/構成品SKU/数量）。
  取込時に列数が違うと警告ログが出ます — その場合はテンプレートを見直してください。

## 5. DL → 取込 → 起動（PowerShell）

```powershell
# 一括実行（推奨・順番も正しい）
npm run sync

# または1本ずつ
npm run dl:products      # 商品マスターCSV DL（component / page / set の3種）
npm run dl:orders        # 注文詳細CSV DL（直近7日分）
npm run import:products  # 商品マスター → SQLite（原価の素）
npm run import:orders    # 注文 → SQLite（原価焼き込み）

# 起動
npm run dev              # http://localhost:3000/sales_report_app
```

### ⚠️ output/ の古い CSV を消さない

注文取込は `output/`（と `import/`）に**残っている CSV 全部**を読み直して `sales` を作り直します
（毎回 source='csv' 全置換）。古い CSV を消すと**その期間の売上が画面から消えます**。
CSV はダウンロードされた分だけ残しておいてください（同じ注文は自動で重複排除されます）。

### 過去分をまとめて取りたい（初回）

注文DLの取得範囲は既定で**直近7日**です。初回に過去分をまとめて取りたい場合は
[apps/sales_report_app/crossmall_download/download.js](../apps/sales_report_app/crossmall_download/download.js) の
`LOOKBACK_DAYS = 7` を一時的に大きくして（例: 90）、1回 DL してから 7 に戻してください。

### ⚠️ DL スクリプトは同時に2本走らせない

同時に Crossmall にログインするとセッションが無効化されることがあります。
`npm run sync` のように順に実行してください（タスクスケジューラ登録時も重複起動に注意）。

## 6. 取込後にデモデータはどうなる？

同梱のデモ売上（架空の DEMO-* 商品）は `source='csv'` で入っているため、
**取込（`npm run demo` や `npm run import:orders`）を実行すると丸ごと置き換わります**。
「デモを見る → 練習CSVで取込を体験 → 実データを取り込む」と進むほど、デモが自然に消えていきます。

- `npm run demo` は取込後に**コピーした練習CSVを取込フォルダから自動削除**します。そのため、
  後で自分の実データを取り込んでも架空のデモ売上が混ざることはありません（取込は毎回
  「フォルダに残っている CSV 全部」から作り直す方式のため、この後始末が必要）。
- 月間売上目標だけは取込に影響されず残ります。画面から上書きしてください。

## 7. 手動CSV投入（Crossmall のアカウントを繋がない場合）

Crossmall の自動DLを使わなくても、**注文詳細CSVを手で置いて取り込む**ことができます:

1. Shift_JIS の注文詳細CSV を `apps/sales_report_app/import/` に置く
2. `npm run import:orders`

取込スクリプト（[run-import.js](../apps/sales_report_app/scripts/import/run-import.js)）が読む列（0始まり）:

| 列# | 内容 | 取込での役割 |
|---|---|---|
| 0 | 管理番号 | 注文ID。空行・ヘッダー行（「管理番号」）は無視 |
| 1 | 受注日時 | 先頭10文字を日付として使用（`/` → `-` 変換） |
| 3 | 店舗名 | 「楽天」「Amazon」「Yahoo」「Qoo10」を含むかでモール判定（含まない店名は集計対象外） |
| 64 | 処理区分 | 「通常」以外（キャンセル等）の行は除外 |
| 66 | 商品コード | 商品マスターと突合して原価を lookup |
| 67 | 商品名 | 明細表示用 |
| 88 | 数量 | 販売数 |
| 89 | 単価 | **0 の行は「構成品行」**とみなす（セット品の子明細） |
| 90 | 金額 | 売上（単価×数量） |
| 113 | 商品SKUコード | 商品別集計のキー |

- 文字コードは **Shift_JIS** のまま置いてください（UTF-8 に変換すると文字化けします）。
- 形式のお手本は練習用サンプル [data/samples/orders/crossmall_orders_demo.csv](../data/samples/orders/crossmall_orders_demo.csv)
  （架空データ）を参照してください。

## 8. トラブルシュート

| 症状 | 原因 | 対処 |
|---|---|---|
| `npm install` で better-sqlite3 が失敗 | ネイティブビルド環境なし | Visual Studio Build Tools（C++）を入れて `npm install` をやり直す |
| ログイン失敗 | ID/PW 誤り・アカウントロック・Crossmall の画面変更 | `.env` を確認 → `--headed` で目視 → 時間をおいて再試行。注文DL（download.js）は失敗時に `debug_*.png` を残すので原因確認に使える（商品マスターDLはスクリーンショットを残さない） |
| CSV が生成されない / DL されない | Crossmall 側の生成遅延・画面変更 | スクリプトは数分待って再試行する。改善しなければ `--headed` で画面を確認 |
| 画面の文字が化ける・列がズレる | CSV を UTF-8 で保存し直した / CSV 項目テンプレのカスタマイズ | Shift_JIS のまま置く。§4 の列順確認 |
| **原価が全部 0 / 空** | 商品マスター未取込のまま注文を取り込んだ | `npm run import:products` → `npm run import:orders` の順で再実行 |
| 過去の日の売上が消えた | `output/` の古い CSV を削除した | CSV を残す運用にする（§5）。復元には該当期間の CSV を再DL |
| 売上はあるのに目標バーが出ない | その月の目標が未入力 | 日別売上画面の「月間売上目標」に入力（即保存） |

## 9. 付録: 毎日自動で同期したい（任意）

このリポは常駐ワーカーを持ちません。定期実行したい場合は **OS のジョブスケジューラ**に登録します
（PC を使っていない時間は実行されない点・PC 再起動後も設定が残る点はスケジューラ側の仕様に従います）。

Windows タスクスケジューラの例（毎朝 6:00 に同期）:

```powershell
schtasks /Create /TN "sales-report-edu sync" /SC DAILY /ST 06:00 `
  /TR "cmd /c cd /d C:\path\to\sales-report-edu && npm run sync"
```

⚠️ スケジュール実行の時間帯に手動で `dl:*` を叩かないこと（§5 の同時ログイン注意）。
