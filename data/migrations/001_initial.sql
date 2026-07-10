-- 教材版・メインDB（data/sellertools.db）の初期スキーマ。
-- 元 seller-tools-v2 は多数のアプリ用テーブルを 001〜953 で積み上げていたが、教材版はシェルに必要な
-- 「変更履歴(change_log)」と「アプリ一覧(app_status)」の2テーブルだけに絞っている。
-- （売上レポートのテーブルは 002_sales_report.sql、アプリ登録は 003_sales_report_app.sql。）

-- 変更履歴（各アクセサが logChange で追記する監査ログ）
CREATE TABLE IF NOT EXISTS change_log (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name      TEXT NOT NULL,
  row_id          TEXT NOT NULL,
  action          TEXT NOT NULL CHECK (action IN ('insert','update','delete')),
  changed_by_id   TEXT,
  changed_by_name TEXT,
  before_json     TEXT,
  after_json      TEXT,
  changed_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_change_log_table_row  ON change_log(table_name, row_id);
CREATE INDEX IF NOT EXISTS idx_change_log_changed_at ON change_log(changed_at);

-- アプリ一覧（ホームのランチャー＋左ナビの SSoT）。新アプリを足すときはここに1行 INSERT する。
--   residency: 'migrated'=このリポ内ルート(/<id>)へ内部リンク / 'legacy'=外部リンク（教材版は基本 migrated）
CREATE TABLE IF NOT EXISTS app_status (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  href        TEXT NOT NULL,
  icon        TEXT,
  icon_color  TEXT,
  tag         TEXT,
  tag_class   TEXT,
  desc        TEXT,
  category    TEXT,
  status      TEXT NOT NULL,
  sort_order  INTEGER NOT NULL,
  residency   TEXT NOT NULL DEFAULT 'migrated'
);
CREATE INDEX IF NOT EXISTS idx_app_status_order ON app_status(sort_order);
