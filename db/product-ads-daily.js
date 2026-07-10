/**
 * product_ads_daily テーブルのアクセサ。
 * 商品（SKU）×日×モール単位の広告データ（ad_cost / ad_sales / ad_units 等）。
 * 当面は手動登録、将来 Amazon Ads / 楽天RPP 等から外部取込する。
 */

const { getDb } = require('./index');
const { logChange } = require('./change-log');
const { sqlBaseAdSku } = require('./_ad-sku');
const { PAGE_REBATE_CTE } = require('./product-rebate');

function makeId(date, mall, sku) {
  return `ADS-${date}-${mall}-${sku}`.replace(/[^\w\-]/g, '_');
}

/**
 * SKU に紐づく広告を取得する。
 *
 * isComponent が渡された場合（0/1）、商品詳細ページと同じ逆引きロジックを使う:
 *   - Amazon: 構成品を含む全親 SKU（targetSkus）を sku_code 一致で探す
 *   - 楽天/Yahoo: 親 product_code 群を parent_code 一致で探す
 * isComponent が未指定の場合は従来どおり sku_code=@sku の直接一致のみ。
 */
function listBySku(sku, from, to, isComponent) {
  const db = getDb();

  if (isComponent === undefined || isComponent === null) {
    // 後方互換: 直接一致のみ
    if (from && to) {
      return db.prepare(
        `SELECT * FROM product_ads_daily
         WHERE sku_code=? AND date BETWEEN ? AND ?
         ORDER BY date, mall_type`
      ).all(sku, from, to);
    }
    return db.prepare(
      `SELECT * FROM product_ads_daily WHERE sku_code=? ORDER BY date, mall_type`
    ).all(sku);
  }

  // 遅延 require で循環依存を回避
  const { resolveAdsTargets } = require('./sales-items');
  const { targetSkus, parentProductCodes } = resolveAdsTargets(sku, isComponent);

  const clauses = [];
  const params = [];
  if (targetSkus.length) {
    // サフィックス付き幽霊 SKU（別キャンペーン行）も本体 SKU で拾う（Fix1・2026-07-05）
    const ph = targetSkus.map(() => '?').join(',');
    clauses.push(`(mall_type = 'Amazon' AND (sku_code IN (${ph}) OR ${sqlBaseAdSku('sku_code')} IN (${ph})))`);
    params.push(...targetSkus, ...targetSkus);
  }
  if (parentProductCodes.length) {
    const ph = parentProductCodes.map(() => '?').join(',');
    clauses.push(`(mall_type <> 'Amazon' AND parent_code IN (${ph}))`);
    params.push(...parentProductCodes);
  }
  if (!clauses.length) return [];

  const where = [`(${clauses.join(' OR ')})`];
  if (from && to) { where.push('date BETWEEN ? AND ?'); params.push(from, to); }

  return db.prepare(
    `SELECT * FROM product_ads_daily
     WHERE ${where.join(' AND ')}
     ORDER BY date, mall_type, sku_code`
  ).all(...params);
}

function getById(id) {
  return getDb().prepare('SELECT * FROM product_ads_daily WHERE id=?').get(id);
}

/**
 * UNIQUE(date, mall_type, sku_code) で upsert。既存があれば差分を change_log に記録。
 */
function upsertAd(data, session) {
  const db = getDb();
  const now = new Date().toISOString();
  const id = data.id || makeId(data.date, data.mall_type, data.sku_code);
  const existing = db.prepare(
    `SELECT * FROM product_ads_daily
     WHERE date=? AND mall_type=? AND sku_code=?`
  ).get(data.date, data.mall_type, data.sku_code);

  const row = {
    id,
    date: data.date,
    mall_type: data.mall_type,
    sku_code: data.sku_code,
    parent_code: data.parent_code != null ? String(data.parent_code) : data.sku_code,
    ad_cost: Number(data.ad_cost) || 0,
    ad_sales: data.ad_sales != null ? Number(data.ad_sales) : 0,
    ad_units: data.ad_units != null ? Number(data.ad_units) : 0,
    impressions: data.impressions != null ? Number(data.impressions) : null,
    clicks: data.clicks != null ? Number(data.clicks) : null,
    ad_name: data.ad_name != null ? String(data.ad_name) : null,
    product_name: data.product_name != null ? String(data.product_name) : null,
    source: data.source || 'manual',
    created_at: existing ? existing.created_at : now,
    updated_at: now,
  };

  if (existing) {
    row.id = existing.id;
    db.prepare(`
      UPDATE product_ads_daily SET
        parent_code=@parent_code,
        ad_cost=@ad_cost, ad_sales=@ad_sales, ad_units=@ad_units,
        impressions=@impressions, clicks=@clicks,
        ad_name=@ad_name,
        product_name=@product_name,
        source=@source, updated_at=@updated_at
      WHERE id=@id
    `).run(row);
    logChange(db, 'product_ads_daily', row.id, 'update', session, existing, row);
  } else {
    db.prepare(`
      INSERT INTO product_ads_daily
        (id, date, mall_type, sku_code, parent_code, ad_cost, ad_sales, ad_units,
         impressions, clicks, ad_name, product_name, source, created_at, updated_at)
      VALUES
        (@id, @date, @mall_type, @sku_code, @parent_code, @ad_cost, @ad_sales, @ad_units,
         @impressions, @clicks, @ad_name, @product_name, @source, @created_at, @updated_at)
    `).run(row);
    logChange(db, 'product_ads_daily', row.id, 'insert', session, null, row);
  }
  return row;
}

/**
 * CSV 取込前に対象範囲を一括削除するためのヘルパ。source/mall/date 範囲で絞る。
 * 楽天取込の仕様変更（構成品展開 → 商品管理番号1行）で古い展開済みデータを
 * 掃除するために使う。冪等なので取込のたびに呼んで良い。
 */
function deleteBySourceAndDateRange({ source, mall_type, from, to }, session) {
  const db = getDb();
  const conds = [];
  const params = [];
  if (source)    { conds.push('source = ?');    params.push(source); }
  if (mall_type) { conds.push('mall_type = ?'); params.push(mall_type); }
  if (from)      { conds.push('date >= ?');     params.push(from); }
  if (to)        { conds.push('date <= ?');     params.push(to); }
  if (!conds.length) return 0;
  const where = conds.join(' AND ');
  const before = db.prepare(`SELECT * FROM product_ads_daily WHERE ${where}`).all(...params);
  if (!before.length) return 0;
  db.prepare(`DELETE FROM product_ads_daily WHERE ${where}`).run(...params);
  // 行数が多くなり得るのでサマリ 1 件だけ change_log に残す。
  logChange(db, 'product_ads_daily', `BULK-DELETE-${Date.now()}`, 'delete', session,
    { summary: `reset ${before.length} rows`, filter: { source, mall_type, from, to } }, null);
  return before.length;
}

function deleteAd(id, session) {
  const db = getDb();
  const before = getById(id);
  if (!before) return false;
  db.prepare('DELETE FROM product_ads_daily WHERE id=?').run(id);
  logChange(db, 'product_ads_daily', id, 'delete', session, before, null);
  return true;
}

/**
 * 期間×日×モール の広告集計（sales_report_app ダッシュボードの日別ビューに
 * Amazon / 楽天等の広告費を反映するための軽量エンドポイント）。
 * 返値: [{ date, mall_type, ad_cost, ad_sales, ad_units, impressions, clicks }]
 */
function getDailyMallAggregates(from, to) {
  const db = getDb();
  const conds = [];
  const params = [];
  if (from) { conds.push('date >= ?'); params.push(from); }
  if (to)   { conds.push('date <= ?'); params.push(to); }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  return db.prepare(`
    SELECT
      date, mall_type,
      COALESCE(SUM(ad_cost), 0)     AS ad_cost,
      COALESCE(SUM(ad_sales), 0)    AS ad_sales,
      COALESCE(SUM(ad_units), 0)    AS ad_units,
      COALESCE(SUM(impressions), 0) AS impressions,
      COALESCE(SUM(clicks), 0)      AS clicks
    FROM product_ads_daily
    ${where}
    GROUP BY date, mall_type
    ORDER BY date, mall_type
  `).all(...params);
}

/**
 * モール別の最終取込日 + 最終 updated_at。
 * ダッシュボード健全性チェック（セッション失効の早期発見）用。
 * 返値: [{ mall_type, latest_date, latest_updated_at }]
 */
function getLatestPerMall() {
  const db = getDb();
  return db.prepare(`
    SELECT mall_type,
           MAX(date)       AS latest_date,
           MAX(updated_at) AS latest_updated_at
    FROM product_ads_daily
    GROUP BY mall_type
    ORDER BY mall_type
  `).all();
}

/**
 * 期間×SKU の広告サマリー（Phase 3 のサマリーカード用）。
 */
function getAdSummary(sku, from, to) {
  const db = getDb();
  return db.prepare(`
    SELECT
      COALESCE(SUM(ad_cost), 0)  AS ad_cost,
      COALESCE(SUM(ad_sales), 0) AS ad_sales,
      COALESCE(SUM(ad_units), 0) AS ad_units,
      COALESCE(SUM(impressions), 0) AS impressions,
      COALESCE(SUM(clicks), 0)      AS clicks
    FROM product_ads_daily
    WHERE sku_code=? AND date BETWEEN ? AND ?
  `).get(sku, from, to);
}

/**
 * 広告(product_ads_daily)と売上(sales_items)の「両方がそろっている日」まで集計終端を丸める。
 * 広告APIの取込は売上CSVより1〜2日遅れるため、末尾の「売上だけある日」を混ぜると
 * TACOS・営業益・総販売数などが広告費ゼロ分だけ実態より良く見える（2026-07-05 指摘）。
 * to を min(要求to, 広告最終日, 売上最終日) にクランプする。クランプ結果が from を
 * 下回る場合（例: 広告を長期停止中のモール）は期間内に整合日が無いので丸めずに返す。
 * 契約: from / to は 'YYYY-MM-DD' 必須（比較は文字列辞書順。呼び出し側で検証済み前提）。
 * mall='all' または未指定時は全モール横断の MAX(date) を使う（モール別に絞らない）。
 * 返値: { from, to, requested_to, ads_last_date, sales_last_date, clamped }
 */
function getAlignedRange({ from, to, mall }) {
  const db = getDb();
  const byMall = mall && mall !== 'all';
  const adsLast = (byMall
    ? db.prepare('SELECT MAX(date) AS d FROM product_ads_daily WHERE mall_type = ?').get(mall)
    : db.prepare('SELECT MAX(date) AS d FROM product_ads_daily').get()).d || null;
  const salesLast = (byMall
    ? db.prepare('SELECT MAX(date) AS d FROM sales_items WHERE mall_type = ?').get(mall)
    : db.prepare('SELECT MAX(date) AS d FROM sales_items').get()).d || null;
  let effTo = to;
  if (adsLast && adsLast < effTo) effTo = adsLast;
  if (salesLast && salesLast < effTo) effTo = salesLast;
  if (from && effTo < from) {
    return { from, to, requested_to: to, ads_last_date: adsLast, sales_last_date: salesLast, clamped: false };
  }
  return { from, to: effTo, requested_to: to, ads_last_date: adsLast, sales_last_date: salesLast, clamped: effTo !== to };
}

/**
 * 「広告効果」タブ用のサマリ集計。
 * Amazon は「構成品 SKU 単位」、楽天/Yahoo は「商品ページ単位（parent_code）」で集計する。
 *
 * Amazon: ads.sku_code ↔ sales_items.sku_code (is_component=0) の line_sales を分母にする
 * 楽天/Yahoo: ads.parent_code ↔ sales_items.product_code (is_component=0) の line_sales
 *
 * 返値の1行 = 1ユニット（SKU または商品ページ）。ad_* / total_sales / total_units から
 * ACoS / ROAS / TACoS を UI 側で計算する。
 */
function getAdsEffectSummary({ from, to, mall, alignedTo }) {
  const db = getDb();
  // 広告と売上の両方がそろっている日までで集計（末尾の売上だけの日を除外）。
  // 呼び出し側が getAlignedRange 済みなら alignedTo で渡す（route が表示用に計算した range と
  // 実集計期間を確実に一致させる＋同一リクエスト内の MAX(date) 再計算を省く）。
  to = alignedTo != null ? alignedTo : getAlignedRange({ from, to, mall }).to;
  const sql = `
    WITH ${PAGE_REBATE_CTE},
    ads AS (
      -- Amazon はサフィックス付き幽霊 SKU（例: DEMO-001-1_キーワード）を本体 SKU に正規化して
      -- 同一商品の複数キャンペーンを 1 行に統合する（行の実体は取込のまま）。
      SELECT t.mall_type,
             t.nsku    AS sku_code,
             t.nparent AS parent_code,
             SUM(t.ad_cost)     AS ad_cost,
             SUM(t.ad_sales)    AS ad_sales,
             SUM(t.ad_units)    AS ad_units,
             SUM(t.impressions) AS impressions,
             SUM(t.clicks)      AS clicks,
             -- 同一 SKU に複数キャンペーンがある場合は期間内で最大 ad_cost のキャンペーン名を代表にする。
             -- 単純に MAX/MIN だと文字列辞書順になるため、ad_cost でスコアリングした上位1件を選ぶ。
             (SELECT p.ad_name
                FROM product_ads_daily p
                WHERE p.mall_type = t.mall_type
                  AND (CASE WHEN p.mall_type = 'Amazon' THEN ${sqlBaseAdSku('p.sku_code')} ELSE p.sku_code END) = t.nsku
                  AND (CASE WHEN p.mall_type = 'Amazon' THEN ${sqlBaseAdSku('p.parent_code')} ELSE p.parent_code END) = t.nparent
                  AND p.ad_name IS NOT NULL AND p.ad_name <> ''
                  AND p.date BETWEEN @from AND @to
                ORDER BY COALESCE(p.ad_cost, 0) DESC, p.date DESC LIMIT 1) AS ad_name
      FROM (
        SELECT mall_type,
               CASE WHEN mall_type = 'Amazon' THEN ${sqlBaseAdSku('sku_code')} ELSE sku_code END       AS nsku,
               CASE WHEN mall_type = 'Amazon' THEN ${sqlBaseAdSku('parent_code')} ELSE parent_code END AS nparent,
               ad_cost, ad_sales, ad_units, impressions, clicks
        FROM product_ads_daily
        WHERE date BETWEEN @from AND @to
          ${mall && mall !== 'all' ? 'AND mall_type = @mall' : ''}
      ) t
      GROUP BY t.mall_type, t.nsku, t.nparent
    ),
    amazon_rows AS (
      SELECT a.mall_type,
             'sku'          AS unit_kind,
             a.sku_code     AS unit_key,
             a.sku_code     AS sku_code,
             a.parent_code  AS parent_code,
             a.ad_cost, a.ad_sales, a.ad_units, a.impressions, a.clicks, a.ad_name,
             (SELECT COALESCE(SUM(si.line_sales), 0)
                FROM sales_items si
                WHERE si.is_component = 0
                  AND si.mall_type = a.mall_type
                  AND si.sku_code  = a.sku_code
                  AND si.date BETWEEN @from AND @to) AS total_sales,
             (SELECT COALESCE(SUM(si.units), 0)
                FROM sales_items si
                WHERE si.is_component = 0
                  AND si.mall_type = a.mall_type
                  AND si.sku_code  = a.sku_code
                  AND si.date BETWEEN @from AND @to) AS total_units,
             (SELECT COALESCE(SUM(COALESCE(si.cost, 0)), 0)
                FROM sales_items si
                WHERE si.is_component = 0
                  AND si.mall_type = a.mall_type
                  AND si.sku_code  = a.sku_code
                  AND si.date BETWEEN @from AND @to) AS total_cost,
             -- 実質原価（ポイント還元後）: line ごとに page_rebate.factor を掛けて集計。
             (SELECT COALESCE(SUM(COALESCE(si.cost, 0) * COALESCE(pr.factor, 1.0)), 0)
                FROM sales_items si
                LEFT JOIN page_rebate pr ON pr.product_code = si.product_code
                WHERE si.is_component = 0
                  AND si.mall_type = a.mall_type
                  AND si.sku_code  = a.sku_code
                  AND si.date BETWEEN @from AND @to) AS effective_total_cost,
             (SELECT COALESCE(SUM(
                       si.line_sales * COALESCE(s.shipping_cost, 0) / NULLIF(s.sales, 0)
                     ), 0)
                FROM sales_items si
                LEFT JOIN sales s
                  ON s.date = si.date AND s.mall_type = si.mall_type AND s.source = 'csv'
                WHERE si.is_component = 0
                  AND si.mall_type = a.mall_type
                  AND si.sku_code  = a.sku_code
                  AND si.date BETWEEN @from AND @to) AS shipping_alloc,
             (SELECT COALESCE(SUM(
                       si.line_sales * COALESCE(s.other_expenses, 0) / NULLIF(s.sales, 0)
                     ), 0)
                FROM sales_items si
                LEFT JOIN sales s
                  ON s.date = si.date AND s.mall_type = si.mall_type AND s.source = 'csv'
                WHERE si.is_component = 0
                  AND si.mall_type = a.mall_type
                  AND si.sku_code  = a.sku_code
                  AND si.date BETWEEN @from AND @to) AS other_alloc,
             COALESCE(
               (SELECT p.product_name
                  FROM sales_items p
                  WHERE p.sku_code = a.sku_code
                  ORDER BY p.date DESC LIMIT 1),
               (SELECT pad.product_name
                  FROM product_ads_daily pad
                  WHERE pad.mall_type = a.mall_type
                    AND pad.sku_code  = a.sku_code
                    AND pad.product_name IS NOT NULL AND pad.product_name <> ''
                  ORDER BY pad.date DESC LIMIT 1)
             ) AS product_name
      FROM ads a
      WHERE a.mall_type = 'Amazon'
    ),
    page_rows AS (
      SELECT a.mall_type,
             'page'         AS unit_kind,
             a.parent_code  AS unit_key,
             a.sku_code     AS sku_code,
             a.parent_code  AS parent_code,
             a.ad_cost, a.ad_sales, a.ad_units, a.impressions, a.clicks, a.ad_name,
             (SELECT COALESCE(SUM(si.line_sales), 0)
                FROM sales_items si
                WHERE si.is_component = 0
                  AND si.mall_type    = a.mall_type
                  AND si.product_code = a.parent_code
                  AND si.date BETWEEN @from AND @to) AS total_sales,
             (SELECT COALESCE(SUM(si.units), 0)
                FROM sales_items si
                WHERE si.is_component = 0
                  AND si.mall_type    = a.mall_type
                  AND si.product_code = a.parent_code
                  AND si.date BETWEEN @from AND @to) AS total_units,
             (SELECT COALESCE(SUM(COALESCE(si.cost, 0)), 0)
                FROM sales_items si
                WHERE si.is_component = 0
                  AND si.mall_type    = a.mall_type
                  AND si.product_code = a.parent_code
                  AND si.date BETWEEN @from AND @to) AS total_cost,
             -- 実質原価（ポイント還元後）: line ごとに page_rebate.factor を掛けて集計。
             (SELECT COALESCE(SUM(COALESCE(si.cost, 0) * COALESCE(pr.factor, 1.0)), 0)
                FROM sales_items si
                LEFT JOIN page_rebate pr ON pr.product_code = si.product_code
                WHERE si.is_component = 0
                  AND si.mall_type    = a.mall_type
                  AND si.product_code = a.parent_code
                  AND si.date BETWEEN @from AND @to) AS effective_total_cost,
             (SELECT COALESCE(SUM(
                       si.line_sales * COALESCE(s.shipping_cost, 0) / NULLIF(s.sales, 0)
                     ), 0)
                FROM sales_items si
                LEFT JOIN sales s
                  ON s.date = si.date AND s.mall_type = si.mall_type AND s.source = 'csv'
                WHERE si.is_component = 0
                  AND si.mall_type    = a.mall_type
                  AND si.product_code = a.parent_code
                  AND si.date BETWEEN @from AND @to) AS shipping_alloc,
             (SELECT COALESCE(SUM(
                       si.line_sales * COALESCE(s.other_expenses, 0) / NULLIF(s.sales, 0)
                     ), 0)
                FROM sales_items si
                LEFT JOIN sales s
                  ON s.date = si.date AND s.mall_type = si.mall_type AND s.source = 'csv'
                WHERE si.is_component = 0
                  AND si.mall_type    = a.mall_type
                  AND si.product_code = a.parent_code
                  AND si.date BETWEEN @from AND @to) AS other_alloc,
             COALESCE(
               (SELECT p.product_name
                  FROM sales_items p
                  WHERE p.product_code = a.parent_code
                  ORDER BY p.date DESC LIMIT 1),
               (SELECT pad.product_name
                  FROM product_ads_daily pad
                  WHERE pad.mall_type   = a.mall_type
                    AND pad.parent_code = a.parent_code
                    AND pad.product_name IS NOT NULL AND pad.product_name <> ''
                  ORDER BY pad.date DESC LIMIT 1)
             ) AS product_name
      FROM ads a
      WHERE a.mall_type <> 'Amazon'
    )
    SELECT * FROM amazon_rows
    UNION ALL
    SELECT * FROM page_rows
    ORDER BY ad_cost DESC
  `;
  const rows = db.prepare(sql).all({ from, to, mall: mall || 'all' });

  // Amazon ブランドハロー補正:
  // SQL では a.sku_code 単独の line_sales しか分母に取れないため、シリーズ商品で
  // ad_sales > total_sales（広告経由売上が単一 SKU の売上を超える）逆転が起きる。
  // 商品詳細ビュー (resolveAdsTargets) と同じ getAmazonFamily(sku) で兄弟 SKU 群を
  // 引き、family 全体の合算売上で total_sales / total_units を上書きする。
  // これにより一覧の TACOS = ads_effect_app 商品詳細の TACOS と一致する。
  const { getAmazonFamily } = require('./sales-items');  // 循環 require 回避
  const familyAggStmt = db.prepare(`
    WITH ${PAGE_REBATE_CTE}
    SELECT COALESCE(SUM(si.line_sales), 0)        AS total_sales,
           COALESCE(SUM(si.units), 0)             AS total_units,
           COALESCE(SUM(COALESCE(si.cost, 0)), 0) AS total_cost,
           COALESCE(SUM(COALESCE(si.cost, 0) * COALESCE(pr.factor, 1.0)), 0) AS effective_total_cost
    FROM sales_items si
    LEFT JOIN page_rebate pr ON pr.product_code = si.product_code
    WHERE si.is_component = 0
      AND si.mall_type = 'Amazon'
      AND si.sku_code IN (SELECT value FROM json_each(?))
      AND si.date BETWEEN ? AND ?
  `);
  const familyAllocStmt = db.prepare(`
    SELECT
      COALESCE(SUM(si.line_sales * COALESCE(s.shipping_cost, 0)  / NULLIF(s.sales, 0)), 0) AS shipping_alloc,
      COALESCE(SUM(si.line_sales * COALESCE(s.other_expenses, 0) / NULLIF(s.sales, 0)), 0) AS other_alloc
    FROM sales_items si
    LEFT JOIN sales s
      ON s.date = si.date AND s.mall_type = si.mall_type AND s.source = 'csv'
    WHERE si.is_component = 0
      AND si.mall_type = 'Amazon'
      AND si.sku_code IN (SELECT value FROM json_each(?))
      AND si.date BETWEEN ? AND ?
  `);
  for (const r of rows) {
    if (r.mall_type !== 'Amazon' || r.unit_kind !== 'sku') continue;
    const family = getAmazonFamily(r.sku_code);
    if (family.length <= 1) { r.family_size = family.length; continue; }
    const skuList = family.map(f => f.sku_code);
    const skuJson = JSON.stringify(skuList);
    const agg   = familyAggStmt.get(skuJson, from, to);
    const alloc = familyAllocStmt.get(skuJson, from, to);
    r.total_sales    = agg.total_sales;
    r.total_units    = agg.total_units;
    r.total_cost     = agg.total_cost;
    r.effective_total_cost = agg.effective_total_cost;
    r.shipping_alloc = alloc.shipping_alloc;
    r.other_alloc    = alloc.other_alloc;
    r.family_size    = family.length;
  }
  return rows;
}

/**
 * ACoS / TACoS が閾値を超えている (SKU or 商品ページ) を抽出する。
 * ダッシュボード「広告効率警告」バナー / ads_effect_app の行ハイライト共通の
 * 判定ロジック。getAdsEffectSummary の結果を JS 側でフィルタする（行数は
 * 商品数オーダーなので問題なし）。
 *
 * @param {object} opts
 * @param {string} opts.from
 * @param {string} opts.to
 * @param {number} [opts.acosThreshold=15]   - ACoS の閾値（%）。これを超える行を警告
 * @param {number} [opts.tacosThreshold=10]  - TACoS の閾値（%）。これを超える行を警告
 * @param {number} [opts.minAdCost=100]      - 広告費がこれ未満の行は無視（%が暴れるため）
 * @returns {{ count: number, items: Array }}
 */
function getAdsAlerts({ from, to, acosThreshold = 15, tacosThreshold = 10, minAdCost = 100 } = {}) {
  if (!from || !to) return { count: 0, items: [] };
  const rows = getAdsEffectSummary({ from, to, mall: 'all' });
  const items = [];
  for (const r of rows) {
    const adCost     = Number(r.ad_cost)     || 0;
    const adSales    = Number(r.ad_sales)    || 0;
    const totalSales = Number(r.total_sales) || 0;
    if (adCost < minAdCost) continue;
    const acos  = adSales    > 0 ? (adCost / adSales)    * 100 : null;
    const tacos = totalSales > 0 ? (adCost / totalSales) * 100 : null;
    const acosOver  = acos  != null && acos  > acosThreshold;
    const tacosOver = tacos != null && tacos > tacosThreshold;
    if (!acosOver && !tacosOver) continue;
    const flags = [];
    if (acosOver)  flags.push('acos');
    if (tacosOver) flags.push('tacos');
    items.push({
      mall_type:    r.mall_type,
      unit_kind:    r.unit_kind,
      unit_key:     r.unit_key,
      sku_code:     r.sku_code,
      parent_code:  r.parent_code,
      product_name: r.product_name,
      ad_name:      r.ad_name,
      ad_cost:      adCost,
      ad_sales:     adSales,
      total_sales:  totalSales,
      acos,
      tacos,
      flags,
    });
  }
  items.sort((a, b) => (b.ad_cost || 0) - (a.ad_cost || 0));
  return { count: items.length, items };
}

module.exports = {
  listBySku,
  getById,
  upsertAd,
  deleteAd,
  deleteBySourceAndDateRange,
  getAdSummary,
  getDailyMallAggregates,
  getAlignedRange,
  getAdsEffectSummary,
  getLatestPerMall,
  getAdsAlerts,
};
