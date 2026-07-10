-- 003_sales_report_app.sql — 売上レポートをアプリ一覧に登録する。
-- app_status に1行 INSERT するだけで、ホームのランチャーと左ナビに自動で出る（001_initial.sql 参照）。

INSERT OR IGNORE INTO app_status
  (id, name, href, icon, icon_color, tag, tag_class, desc, category, status, sort_order, residency)
VALUES
  ('sales_report_app', '売上レポート', 'sales_report_app', '📊', 'blue',
   'DEMO', 'badge-green',
   'CrossMall の売上CSVを取り込み、日別/月別/商品別に損益を可視化する', 'report',
   'production', 100, 'migrated');
