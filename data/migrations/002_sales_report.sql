-- 売上レポート（sales_report_app）のテーブル一式。
--
-- 元 seller-tools-v2 では複数のマイグレーションに分散していた DDL を、教材版では
-- 「ALTER 適用後の最終形 CREATE」に畳み込んで1本にまとめている。
-- 各テーブルのコメントに出所（V2 のマイグレーション番号）を明記する。

-- ─────────────────────────────────────────────────────────────────
-- sales — 日次×モール別の売上集計（画面の主データ）。出所: V2 002_sales.sql
-- source='csv' は取込（run-import.js）、source='manual' は手動入力（現フロント未使用）。
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sales (
  id             TEXT PRIMARY KEY,
  source         TEXT NOT NULL CHECK (source IN ('csv','manual')),
  date           TEXT NOT NULL,
  mall_type      TEXT NOT NULL,
  sales          INTEGER NOT NULL DEFAULT 0,
  units          INTEGER NOT NULL DEFAULT 0,
  order_count    INTEGER NOT NULL DEFAULT 0,
  profit         INTEGER,
  profit_rate    REAL,
  cost           INTEGER,
  ad_cost        INTEGER,
  shipping_cost  INTEGER,
  other_expenses INTEGER,
  note           TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sales_date      ON sales(date);
CREATE INDEX IF NOT EXISTS idx_sales_mall      ON sales(mall_type);
CREATE INDEX IF NOT EXISTS idx_sales_date_mall ON sales(date, mall_type);
CREATE INDEX IF NOT EXISTS idx_sales_source    ON sales(source);

-- ─────────────────────────────────────────────────────────────────
-- sales_targets — 月間売上目標（月×モール）。出所: V2 018_sales_targets.sql
-- ダッシュボードの目標入力欄から PUT /api/sales-targets で upsert される。
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sales_targets (
  year_month   TEXT NOT NULL,       -- 'YYYY-MM'
  mall_type    TEXT NOT NULL,
  target_sales INTEGER NOT NULL,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (year_month, mall_type)
);
CREATE INDEX IF NOT EXISTS idx_sales_targets_ym ON sales_targets(year_month);

-- ─────────────────────────────────────────────────────────────────
-- sales_items — SKU（商品）単位の販売明細。出所: V2 019 + 024(cost) + 935(索引)
-- CrossMall 注文詳細 CSV の行単位（1注文=複数行になりうる）で保存する。
-- 構成品情報 ON で DL した CSV では、セット品が子SKUに展開された行が入る。
-- cost は取込時に商品マスターの仕入単価×数量を焼き込むスナップショット（V2 024）。
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sales_items (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  date           TEXT NOT NULL,                 -- YYYY-MM-DD（cols[1]の日付部分）
  mall_type      TEXT NOT NULL,                 -- 楽天市場 / Amazon / Yahoo!ショッピング / Qoo10
  order_id       TEXT NOT NULL,                 -- cols[0] 管理番号
  line_no        INTEGER NOT NULL DEFAULT 0,    -- 同一 order_id 内の行番号（0起点）
  product_code   TEXT,                          -- cols[66] 商品コード
  sku_code       TEXT,                          -- cols[113] SKUコード（バリエーション含む）
  product_name   TEXT,                          -- cols[67] 商品名
  units          INTEGER NOT NULL DEFAULT 0,    -- cols[88] 数量
  unit_price     INTEGER NOT NULL DEFAULT 0,    -- cols[89] 単価
  line_sales     INTEGER NOT NULL DEFAULT 0,    -- cols[90] 金額（単価×数量）
  is_component   INTEGER NOT NULL DEFAULT 0,    -- 構成品行フラグ（0=通常/親行, 1=構成品行）
  source         TEXT NOT NULL DEFAULT 'csv',
  created_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cost           REAL DEFAULT NULL              -- V2 024: 行単位の原価（取込時スナップショット）
);
CREATE INDEX IF NOT EXISTS idx_sales_items_date_mall ON sales_items(date, mall_type);
CREATE INDEX IF NOT EXISTS idx_sales_items_sku       ON sales_items(sku_code);
CREATE INDEX IF NOT EXISTS idx_sales_items_order     ON sales_items(order_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_sales_items_order_line ON sales_items(order_id, line_no);
CREATE INDEX IF NOT EXISTS idx_sales_items_sku_date  ON sales_items(sku_code, date);   -- V2 024
CREATE INDEX IF NOT EXISTS idx_sales_items_component_date                              -- V2 935
  ON sales_items (is_component, date, product_code);

-- ─────────────────────────────────────────────────────────────────
-- products — Crossmall 商品マスター（構成品 + 商品ページ）。
-- 出所: V2 021 + 057(reference_url) + 940(point_rebate_rate) + 952(discontinued)
-- 原価計算の素: purchase_price_incl_tax（仕入単価・税込）× 数量 → sales_items.cost
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS products (
  product_code              TEXT PRIMARY KEY,           -- 商品コード
  kind                      TEXT NOT NULL CHECK (kind IN ('component', 'page')),
  product_name              TEXT,                       -- 商品名
  attr_group_1              TEXT,
  attr_group_2              TEXT,
  main_category_1           TEXT,
  main_category_2           TEXT,
  main_category_3           TEXT,
  sub_category_1            TEXT,
  sub_category_2            TEXT,
  sub_category_3            TEXT,
  list_price_excl_tax       INTEGER,
  list_price_incl_tax       INTEGER,
  sales_price_excl_tax      INTEGER,
  sales_price_incl_tax      INTEGER,
  purchase_price_excl_tax   INTEGER,
  purchase_price_incl_tax   INTEGER,                    -- 仕入単価(税込)＝原価計算の素
  cost                      INTEGER,
  tax_code                  TEXT,
  tax_name                  TEXT,
  reduced_tax_category      TEXT,
  shipping_code             TEXT,
  shipping_name             TEXT,
  stock_mgmt_code           TEXT,
  stock_mgmt_name           TEXT,
  stock_reflect_initial     TEXT,
  stock_pattern_code        TEXT,
  stock_pattern_name        TEXT,
  supplier_code             TEXT,
  maker_product_code        TEXT,
  remarks                   TEXT,
  shelf_location            TEXT,
  item_type                 TEXT,
  classification            TEXT,
  mail_delivery             TEXT,
  mail_bundleable_count     INTEGER,
  supplier_name_1           TEXT,
  supplier_name_2           TEXT,
  last_order_date           TEXT,
  crossmall_created_at      TEXT,
  crossmall_updated_at      TEXT,
  total_stock               INTEGER,

  -- SellerTools 側メタ情報
  source                    TEXT NOT NULL DEFAULT 'csv' CHECK (source IN ('csv', 'manual')),
  pending_upload            INTEGER NOT NULL DEFAULT 0,
  last_synced_at            TEXT,
  note                      TEXT,

  created_at                TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

  reference_url             TEXT,                       -- V2 057: 参考URL（SellerTools 専用列）
  point_rebate_rate         REAL,                       -- V2 940: ポイント還元率 %（SellerTools 専用列）
  discontinued              INTEGER DEFAULT 0           -- V2 952: 仕入終了フラグ（SellerTools 専用列）
);
CREATE INDEX IF NOT EXISTS idx_products_kind           ON products(kind);
CREATE INDEX IF NOT EXISTS idx_products_supplier_code  ON products(supplier_code);
CREATE INDEX IF NOT EXISTS idx_products_pending_upload ON products(pending_upload);

-- ─────────────────────────────────────────────────────────────────
-- page_components — 商品ページ ⇔ 構成品の紐付け（セット品情報 CSV と 1:1）。出所: V2 022
-- セット品の per-unit 原価（構成品の仕入単価×数量の合計）の素になる。
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS page_components (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  classification        TEXT,                       -- 区分（現状全て 'u'）
  parent_product_code   TEXT NOT NULL,              -- 親商品コード（商品ページの product_code）
  parent_sku_code       TEXT NOT NULL,              -- 親SKUコード（販売バリエーション単位）
  component_product_code TEXT NOT NULL,             -- 構成品商品コード
  component_sku_code    TEXT NOT NULL,              -- 構成品SKUコード
  quantity              INTEGER NOT NULL DEFAULT 1, -- 構成数量
  source                TEXT NOT NULL DEFAULT 'csv' CHECK (source IN ('csv', 'manual')),
  pending_upload        INTEGER NOT NULL DEFAULT 0,
  last_synced_at        TEXT,
  created_at            TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_page_components_parent_child
  ON page_components(parent_sku_code, component_sku_code);
CREATE INDEX IF NOT EXISTS idx_page_components_parent_product
  ON page_components(parent_product_code);
CREATE INDEX IF NOT EXISTS idx_page_components_component_product
  ON page_components(component_product_code);
CREATE INDEX IF NOT EXISTS idx_page_components_pending_upload
  ON page_components(pending_upload);

-- ─────────────────────────────────────────────────────────────────
-- product_families — 手動ファミリー登録。出所: V2 036
-- sales-items.js の getAmazonFamily（商品別売上の関連SKU解決）が参照する。
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS product_families (
  family_id   TEXT NOT NULL,
  sku_code    TEXT NOT NULL,
  mall_type   TEXT NOT NULL DEFAULT 'Amazon',
  note        TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (sku_code, mall_type)
);
CREATE INDEX IF NOT EXISTS idx_product_families_family
  ON product_families (family_id, mall_type);

-- ─────────────────────────────────────────────────────────────────
-- product_ads_daily — 商品×日次×モールの広告データ。
-- 出所: V2 025 + 035(parent_code) + 037(ad_name) + 070(product_name) + 931(索引)
-- ★教材版は広告費をスコープ外にしているため常に空（データを入れる取込は同梱しない）。
--   ただし sales-items.js（商品別売上の詳細）がこのテーブルを JOIN するため、
--   スキーマだけは V2 最終形のまま残す（無いと no such table で落ちる）。
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS product_ads_daily (
  id           TEXT PRIMARY KEY,
  date         TEXT NOT NULL,                 -- YYYY-MM-DD
  mall_type    TEXT NOT NULL,
  sku_code     TEXT NOT NULL,
  ad_cost      REAL NOT NULL DEFAULT 0,       -- 広告費
  ad_sales     REAL DEFAULT 0,                -- 広告経由売上
  ad_units     INTEGER DEFAULT 0,             -- 広告経由販売数
  impressions  INTEGER,
  clicks       INTEGER,
  source       TEXT NOT NULL DEFAULT 'manual',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  parent_code  TEXT,                          -- V2 035
  ad_name      TEXT,                          -- V2 037
  product_name TEXT,                          -- V2 070
  UNIQUE(date, mall_type, sku_code)
);
CREATE INDEX IF NOT EXISTS idx_ads_sku_date    ON product_ads_daily(sku_code, date);
CREATE INDEX IF NOT EXISTS idx_ads_date        ON product_ads_daily(date);
CREATE INDEX IF NOT EXISTS idx_ads_parent_date ON product_ads_daily(parent_code, date);  -- V2 035
CREATE INDEX IF NOT EXISTS idx_ads_mall_parent ON product_ads_daily(mall_type, parent_code); -- V2 035
CREATE INDEX IF NOT EXISTS idx_ads_mall_date   ON product_ads_daily(mall_type, date);    -- V2 931

-- ─────────────────────────────────────────────────────────────────
-- crossmall_sync_runs / crossmall_sync_diffs — 商品マスター取込の実行履歴と差分ログ。
-- 出所: V2 023 →（028/032/034/040/059/076/917/918/947 の再構築を経た）最終形。
-- run-import-products.js（crossmall-sync-log.js 経由）が取込のたびに記録する。
-- ★uq_csd_pending_signature（部分ユニーク索引）は crossmall-sync-log.js recordDiff() の
--   ON CONFLICT ... WHERE resolution IS NULL の衝突ターゲット。無いと2回目以降の
--   商品取込（差分発生時）が「ON CONFLICT clause does not match ...」で落ちる。省略禁止。
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS crossmall_sync_runs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  -- CHECK は V2 947 の最終形を踏襲（教材版で実際に使うのは 'products' と 'page_components' のみ）
  sync_type       TEXT NOT NULL CHECK (sync_type IN (
                    'products', 'page_components', 'product_skus', 'suppliers',
                    'upload_products', 'upload_page_components', 'upload_skus', 'upload_suppliers',
                    'backup',
                    'upload_listing_csv_rakuten', 'upload_listing_csv_yahoo',
                    'upload_listing_csv_amazon'
                  )),
  started_at      TEXT NOT NULL,
  finished_at     TEXT,
  status          TEXT NOT NULL DEFAULT 'running' CHECK (status IN (
                    'running', 'success', 'failed',
                    'upload_pending', 'upload_success', 'upload_failed', 'upload_timeout'
                  )),
  row_count       INTEGER NOT NULL DEFAULT 0,
  diff_count      INTEGER NOT NULL DEFAULT 0,
  error_message   TEXT,
  triggered_by    TEXT,
  csv_filename    TEXT,
  email_message_id TEXT,
  notified_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_runs_started_at ON crossmall_sync_runs(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_runs_status     ON crossmall_sync_runs(status);
CREATE INDEX IF NOT EXISTS idx_sync_runs_notified   ON crossmall_sync_runs(status, notified_at);

CREATE TABLE IF NOT EXISTS crossmall_sync_diffs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id          INTEGER NOT NULL REFERENCES crossmall_sync_runs(id) ON DELETE CASCADE,
  entity_type     TEXT NOT NULL CHECK (entity_type IN ('products', 'page_components', 'product_skus', 'suppliers')),
  entity_key      TEXT NOT NULL,
  field_name      TEXT NOT NULL,
  local_value     TEXT,
  remote_value    TEXT,
  resolution      TEXT CHECK (resolution IN ('local_wins', 'remote_wins') OR resolution IS NULL),
  resolved_by_id  INTEGER,
  resolved_at     TEXT,
  created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_sync_diffs_run        ON crossmall_sync_diffs(run_id);
CREATE INDEX IF NOT EXISTS idx_sync_diffs_entity     ON crossmall_sync_diffs(entity_type, entity_key);
CREATE INDEX IF NOT EXISTS idx_sync_diffs_resolution ON crossmall_sync_diffs(resolution);
CREATE INDEX IF NOT EXISTS idx_csd_signature         ON crossmall_sync_diffs(entity_type, entity_key, field_name);
-- ★未解決は (entity_type, entity_key, field_name) ごと最大1行（recordDiff の冪等 upsert を DB で保証）
CREATE UNIQUE INDEX IF NOT EXISTS uq_csd_pending_signature
  ON crossmall_sync_diffs(entity_type, entity_key, field_name) WHERE resolution IS NULL;
