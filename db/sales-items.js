/**
 * 商品別販売明細（sales_items）のアクセサ
 *
 * CrossMall 注文詳細 CSV の行単位で保存する。
 * source='csv' のレコードは replaceCsvItems() で一括置換する（change_log はサマリ1件のみ記録）。
 * 個別の行数が数千〜万件規模になるため行単位 change_log は行わない。
 */

const { getDb } = require('./index');
const { logChange } = require('./change-log');
const { sqlBaseAdSku } = require('./_ad-sku');

const INSERT_SQL = `INSERT INTO sales_items
  (date, mall_type, order_id, line_no, product_code, sku_code, product_name,
   units, unit_price, line_sales, cost, is_component, source)
  VALUES
  (@date, @mall_type, @order_id, @line_no, @product_code, @sku_code, @product_name,
   @units, @unit_price, @line_sales, @cost, @is_component, @source)`;

/**
 * source='csv' のアイテムを全削除＋全挿入で置き換える。
 * change_log には 'replace_csv' アクション1件だけ記録する（before=件数, after=件数）。
 */
function replaceCsvItems(items, session) {
  const db = getDb();
  const insertStmt = db.prepare(INSERT_SQL);

  const run = db.transaction(() => {
    const before = db.prepare(`SELECT COUNT(*) AS n FROM sales_items WHERE source='csv'`).get();
    db.prepare(`DELETE FROM sales_items WHERE source='csv'`).run();
    for (const it of items) {
      insertStmt.run({
        date: it.date,
        mall_type: it.mall_type,
        order_id: it.order_id,
        line_no: it.line_no ?? 0,
        product_code: it.product_code ?? null,
        sku_code: it.sku_code ?? null,
        product_name: it.product_name ?? null,
        units: it.units ?? 0,
        unit_price: it.unit_price ?? 0,
        line_sales: it.line_sales ?? 0,
        cost: it.cost ?? null,
        is_component: it.is_component ? 1 : 0,
        source: it.source || 'csv',
      });
    }
    logChange(
      db, 'sales_items', 'csv_bulk', 'update', session,
      { count: before.n }, { count: items.length }
    );
  });
  run.immediate(); // 読み→書き混在 Tx は IMMEDIATE 必須（DEFERRED の書込昇格は busy_timeout 対象外・db/CLAUDE.md）
  return { before: null, inserted: items.length };
}

/**
 * 指定日の商品別集計（sku_code × is_component ごとに SUM）。
 * 構成品行は CrossMall 仕様で line_sales=0 のため、
 * 「同一注文内で直前にある親行（is_component=0）」の line_sales を紐付け、
 * parent_sales として合算する。モール別の units も pivot で返す。
 */
function getItemsByDate(dateOrRange, mall) {
  // 互換性のため第1引数は文字列(YYYY-MM-DD)/オブジェクト({date} or {from,to}) どちらでも受ける
  const r = typeof dateOrRange === 'string' ? { date: dateOrRange } : (dateOrRange || {});
  const from = r.from || r.date;
  const to   = r.to   || r.date;
  if (!from || !to) throw new Error('getItemsByDate: date or from/to が必要です');
  const db = getDb();
  const mallWhere = mall && mall !== 'all' ? `WHERE mall_type = @mall` : '';
  const params = { from, to, mall: mall || 'all' };
  return db.prepare(`
    WITH iwp AS (
      SELECT
        order_id, line_no, date, mall_type, sku_code, product_code, product_name,
        units, line_sales, cost, is_component,
        MAX(CASE WHEN is_component = 0 THEN line_no END)
          OVER (PARTITION BY order_id ORDER BY line_no ROWS UNBOUNDED PRECEDING)
          AS parent_line_no
      FROM sales_items
      WHERE date BETWEEN @from AND @to
    ),
    linked AS (
      SELECT
        c.order_id, c.line_no, c.mall_type, c.sku_code, c.product_code, c.product_name,
        c.units, c.line_sales, c.cost, c.is_component,
        CASE WHEN c.is_component = 1
          THEN COALESCE(p.line_sales, 0)
          ELSE 0
        END AS my_parent_sales
      FROM iwp c
      LEFT JOIN iwp p
        ON p.order_id = c.order_id AND p.line_no = c.parent_line_no
    )
    SELECT
      sku_code,
      is_component,
      MAX(product_code) AS product_code,
      MAX(product_name) AS product_name,
      GROUP_CONCAT(DISTINCT mall_type) AS malls,
      SUM(units)       AS units,
      SUM(line_sales)  AS sales,
      SUM(cost)        AS cost,
      SUM(my_parent_sales) AS parent_sales,
      COUNT(DISTINCT order_id) AS order_count,
      SUM(CASE WHEN mall_type = 'Amazon'    THEN my_parent_sales ELSE 0 END) AS sales_amazon,
      SUM(CASE WHEN mall_type = '楽天市場'  THEN my_parent_sales ELSE 0 END) AS sales_rakuten,
      SUM(CASE WHEN mall_type LIKE 'Yahoo%' THEN my_parent_sales ELSE 0 END) AS sales_yahoo,
      SUM(CASE WHEN mall_type = 'Qoo10'     THEN my_parent_sales ELSE 0 END) AS sales_qoo10
    FROM linked
    ${mallWhere}
    GROUP BY sku_code, is_component
    ORDER BY
      CASE WHEN is_component = 1 THEN SUM(my_parent_sales) ELSE SUM(line_sales) END DESC
  `).all(params);
}

/**
 * 指定日・指定 構成品SKU を含む「親商品（通常SKU）」の集計。
 * 同一注文内で直前にある is_component=0 の行を親とみなしてグルーピング。
 */
function getParentsForComponent(dateOrRange, componentSku, mall) {
  const r = typeof dateOrRange === 'string' ? { date: dateOrRange } : (dateOrRange || {});
  const from = r.from || r.date;
  const to   = r.to   || r.date;
  if (!from || !to) throw new Error('getParentsForComponent: date or from/to が必要です');
  const db = getDb();
  const mallWhere = mall && mall !== 'all' ? `AND c.mall_type = @mall` : '';
  const params = { from, to, sku: componentSku, mall: mall || 'all' };
  return db.prepare(`
    WITH iwp AS (
      SELECT
        order_id, line_no, mall_type, sku_code, product_code, product_name,
        units, line_sales, is_component,
        MAX(CASE WHEN is_component = 0 THEN line_no END)
          OVER (PARTITION BY order_id ORDER BY line_no ROWS UNBOUNDED PRECEDING)
          AS parent_line_no
      FROM sales_items
      WHERE date BETWEEN @from AND @to
    )
    SELECT
      p.sku_code,
      MAX(p.product_code) AS product_code,
      MAX(p.product_name) AS product_name,
      GROUP_CONCAT(DISTINCT p.mall_type) AS malls,
      SUM(p.units)       AS parent_units,
      SUM(p.line_sales)  AS parent_sales,
      COUNT(DISTINCT p.order_id) AS order_count,
      SUM(c.units) AS component_units
    FROM iwp c
    JOIN iwp p
      ON p.order_id = c.order_id AND p.line_no = c.parent_line_no
    WHERE c.is_component = 1
      AND c.sku_code = @sku
      ${mallWhere}
    GROUP BY p.sku_code
    ORDER BY parent_sales DESC
  `).all(params);
}

/** 期間の商品別集計 */
function getItemsByDateRange(from, to, mall) {
  const db = getDb();
  const where = mall && mall !== 'all' ? `AND mall_type = ?` : '';
  const params = mall && mall !== 'all' ? [from, to, mall] : [from, to];
  return db.prepare(`
    SELECT
      sku_code,
      MAX(product_code) AS product_code,
      MAX(product_name) AS product_name,
      GROUP_CONCAT(DISTINCT mall_type) AS malls,
      SUM(units)       AS units,
      SUM(line_sales)  AS sales,
      COUNT(DISTINCT order_id) AS order_count
    FROM sales_items
    WHERE date BETWEEN ? AND ? ${where}
    GROUP BY sku_code
    ORDER BY sales DESC
  `).all(...params);
}

// 手数料率（フロントの sales_report_app/js/config.js と同じ定義）
const FEE_RATES = { 'Amazon': 0.11, '楽天市場': 0.10, 'Yahoo!ショッピング': 0.10, 'Qoo10': 0.10 };
const FEE_DEFAULT = 0.10;
function feeRateFor(mall) {
  return FEE_RATES[mall] != null ? FEE_RATES[mall] : FEE_DEFAULT;
}

/**
 * 商品詳細ページ用：SKU × 期間の日次損益マトリクス。
 *
 * 入力: sku, from, to, mall('all' or 特定モール), isComponent(0/1)
 * 戻り値: { rows: [{ date, sales, units, cost, fee, gross, gross_rate,
 *                   ad_cost, ad_sales, ad_units, acos,
 *                   shipping_allocated, other_allocated,
 *                   marginal, operating }], summary: {...} }
 *
 * 集計方針:
 * - isComponent=0 (通常SKU): 当該 SKU の is_component=0 行をそのまま集計
 * - isComponent=1 (構成品SKU): `page_components.component_sku_code=@sku` で
 *   その SKU を含む全親 SKU を逆引きし、それらの `is_component=0` 行を集計する
 *   （＋自分自身 @sku も集合に含める — 単品販売の親ページがあるケース）
 *   → 広告は `run-import-ads.js` で構成品 SKU へ全額加算されているため、
 *     売上側もその SKU を含む親商品全体の売上と突き合わせることで ACoS / ROAS が成立する
 *
 * 計算:
 * - sales    = SUM(line_sales)  ※親行のみなので line_sales は親売上そのもの
 * - cost     = SUM(sales_items.cost)
 * - fee      = sales × feeRateFor(mall)
 * - gross    = sales - cost - fee
 * - ad_cost, ad_sales: product_ads_daily から LEFT JOIN
 * - 按分: shipping_allocated = day.shipping_cost × (sku_sales / day_total_sales)
 * - marginal = gross - ad_cost - shipping_allocated
 * - operating = marginal - other_allocated
 */
/**
 * 「Amazon 広告ファミリー」: sku が page_components で共有する構成品を介して
 * 繋がる兄弟 SKU のうち、Amazon で実売上があるものを返す（自分自身も含む）。
 *
 * Amazon 広告はブランドハロー効果で、キャンペーンの SKU 以外の同シリーズ SKU の
 * クロスセル売上も「売上」にカウントするため、売上側もファミリー単位で集計して
 * 分母を揃えないと「広告経由売上 > 実売上」の逆転が起きる。
 *
 * 判定は語尾パターンではなく sales_items.mall_type='Amazon' の実販売履歴で行う。
 */
function getAmazonFamily(sku) {
  const db = getDb();

  // 1. sku が親となる構成品を取得（＋ sku 自身も component として扱われていたら拾う）
  const comps = db.prepare(`
    SELECT DISTINCT component_sku_code, component_product_code
    FROM page_components
    WHERE parent_sku_code = ? OR parent_product_code = ?
  `).all(sku, sku);
  const compCodes = Array.from(new Set(
    comps.flatMap(c => [c.component_sku_code, c.component_product_code]).filter(Boolean)
  ));

  const candidates = new Set([sku]);

  if (compCodes.length) {
    // 2. 共通 component を持つ親 SKU を逆引き
    const ph = compCodes.map(() => '?').join(',');
    const siblings = db.prepare(`
      SELECT DISTINCT parent_sku_code
      FROM page_components
      WHERE component_sku_code IN (${ph}) OR component_product_code IN (${ph})
    `).all(...compCodes, ...compCodes);
    for (const s of siblings) if (s.parent_sku_code) candidates.add(s.parent_sku_code);
  }

  // 2b. 手動ファミリー（product_families）のメンバーを合流
  //    構成品共有では繋がらない Amazon バリエーション（色違い等）用。
  //    product-families.js を遅延 require（循環回避）。
  try {
    const { listFamilyMembersBySku } = require('./product-families');
    for (const s of listFamilyMembersBySku(sku, 'Amazon')) candidates.add(s);
  } catch (e) { /* マイグレーション未適用時などは無視 */ }

  // 3. Amazon の実売上があるものだけに絞る（注文詳細の mall_type で判定）
  const cand = [...candidates];
  if (!cand.length) return [];
  const cph = cand.map(() => '?').join(',');
  return db.prepare(`
    SELECT
      sku_code,
      MAX(product_code) AS product_code,
      MAX(product_name) AS product_name,
      SUM(line_sales)   AS lifetime_sales,
      SUM(units)        AS lifetime_units
    FROM sales_items
    WHERE mall_type = 'Amazon' AND is_component = 0 AND sku_code IN (${cph})
    GROUP BY sku_code
    ORDER BY lifetime_sales DESC
  `).all(...cand);
}

/**
 * 商品詳細ページの「広告集計対象の SKU / product_code 群」を解決する共有ヘルパ。
 *
 * 広告は Amazon=SKU 単位 / 楽天・Yahoo=商品ページ単位（parent_code = 商品管理番号）で
 * 保存されているため、1 SKU の詳細ページで「正しい広告」を拾うには逆引きが必要。
 *
 *   - c=1（構成品 SKU）: page_components.component_sku_code=@sku から
 *       親 SKU 群（Amazon 広告マッチ用）／親 product_code 群（楽天/Yahoo 広告マッチ用）を逆引き
 *   - c=0（通常 SKU）: Amazon は自身の sku_code、楽天/Yahoo は sales_items から引いた product_code
 *
 * さらに Amazon 側ではブランドハロー補正として `getAmazonFamily(sku)` の兄弟 SKU を
 * targetSkus に自動追加する。parentProductCodes は楽天/Yahoo 用なので触らない。
 *
 * 返値: { targetSkus, parentProductCodes } どちらも重複なし配列
 */
function resolveAdsTargets(sku, isComponent) {
  const db = getDb();
  const ic = isComponent ? 1 : 0;
  if (ic === 1) {
    const rows = db.prepare(`
      SELECT DISTINCT parent_sku_code, parent_product_code
      FROM page_components
      WHERE component_sku_code = ?
    `).all(sku);
    const skuSet  = new Set(rows.map(r => r.parent_sku_code).filter(Boolean));
    const codeSet = new Set(rows.map(r => r.parent_product_code).filter(Boolean));
    // 保険 1: 自分自身が親としても存在するケース（単品販売の親ページ）
    skuSet.add(sku);
    const self = db.prepare(`
      SELECT product_code FROM sales_items
      WHERE sku_code = ? AND product_code IS NOT NULL AND product_code <> ''
      ORDER BY date DESC LIMIT 1
    `).get(sku);
    if (self && self.product_code) codeSet.add(self.product_code);

    // 保険 2: code 自体が親 product_code として page_components に存在するなら、
    // 「商品ページ全体」として扱う（楽天の商品ページ code 'v0012-r' で #...?c=1 を開いた場合）
    const parentRows = db.prepare(`
      SELECT DISTINCT parent_sku_code, parent_product_code
      FROM page_components
      WHERE parent_product_code = ? OR parent_sku_code = ?
    `).all(sku, sku);
    for (const r of parentRows) {
      if (r.parent_sku_code)     skuSet.add(r.parent_sku_code);
      if (r.parent_product_code) codeSet.add(r.parent_product_code);
    }
    for (const f of getAmazonFamily(sku)) if (f.sku_code) skuSet.add(f.sku_code);
    return { targetSkus: [...skuSet], parentProductCodes: [...codeSet] };
  }
  // c=0
  const self = db.prepare(`
    SELECT product_code FROM sales_items
    WHERE sku_code = ? AND product_code IS NOT NULL AND product_code <> ''
    ORDER BY date DESC LIMIT 1
  `).get(sku);
  const skuSet  = new Set([sku]);
  const codeSet = new Set(self && self.product_code ? [self.product_code] : [sku]);
  for (const f of getAmazonFamily(sku)) if (f.sku_code) skuSet.add(f.sku_code);
  return {
    targetSkus: [...skuSet],
    parentProductCodes: [...codeSet],
  };
}

function getItemDailyMatrix(sku, from, to, mall, isComponent) {
  const db = getDb();

  // 広告と売上の両方がそろっている日まで集計終端を丸める（広告効果一覧と同一ルール）。
  // 遅延 require で循環依存を回避（product-ads-daily → sales-items の逆向き require が既にある）。
  const { getAlignedRange } = require('./product-ads-daily');
  const range = getAlignedRange({ from, to, mall });
  to = range.to;

  // 集計対象 SKU 群／親 product_code 群（Amazon=SKU 単位 / 楽天等=商品ページ単位）
  const { targetSkus, parentProductCodes } = resolveAdsTargets(sku, isComponent);

  // 売上集計も Amazon=SKU 単位 / 楽天・Yahoo=product_code 単位（商品ページ全体）。
  // 広告集計と粒度を揃えることで、広告経由売上 > 期間売上 の逆転を防ぐ。
  const wantAmazonSales = !mall || mall === 'all' || mall === 'Amazon';
  const wantPageSales   = !mall || mall === 'all' || mall !== 'Amazon';
  const salesClauses = [];
  const salesParams = [from, to];
  if (wantAmazonSales && targetSkus.length) {
    const ph = targetSkus.map(() => '?').join(',');
    salesClauses.push(`(mall_type = 'Amazon' AND sku_code IN (${ph}))`);
    salesParams.push(...targetSkus);
  }
  if (wantPageSales && parentProductCodes.length) {
    const ph = parentProductCodes.map(() => '?').join(',');
    const mallCond = (mall && mall !== 'all') ? `mall_type = ?` : `mall_type <> 'Amazon'`;
    salesClauses.push(`(${mallCond} AND product_code IN (${ph}))`);
    if (mall && mall !== 'all') salesParams.push(mall);
    salesParams.push(...parentProductCodes);
  }
  const skuDaily = salesClauses.length ? db.prepare(`
    SELECT
      date, mall_type,
      SUM(line_sales)         AS sku_sales,
      SUM(units)              AS sku_units,
      SUM(COALESCE(cost, 0))  AS sku_cost
    FROM sales_items
    WHERE date BETWEEN ? AND ?
      AND is_component = 0
      AND (${salesClauses.join(' OR ')})
    GROUP BY date, mall_type
    ORDER BY date, mall_type
  `).all(...salesParams) : [];

  const salesDaily = db.prepare(`
    SELECT date, mall_type,
      COALESCE(sales, 0)          AS day_sales,
      COALESCE(shipping_cost, 0)  AS day_shipping,
      COALESCE(other_expenses, 0) AS day_other
    FROM sales
    WHERE source='csv' AND date BETWEEN ? AND ?
  `).all(from, to);
  const salesMap = new Map();
  for (const s of salesDaily) salesMap.set(s.date + '|' + s.mall_type, s);

  // 広告は「Amazon = SKU 単位 / 楽天等 = product_code 単位」で非対称なので 2 本に分ける
  const wantAmazon = !mall || mall === 'all' || mall === 'Amazon';
  const wantPage   = !mall || mall === 'all' || mall !== 'Amazon';

  // sku_code はサフィックス付き幽霊 SKU（DEMO-001-1_キーワード 等の別キャンペーン行）も
  // 本体 SKU で拾って合算する（個別ページの広告費/TACOS 過小の解消）
  const amazonAdsPh = targetSkus.map(() => '?').join(',');
  const amazonAds = (wantAmazon && targetSkus.length) ? db.prepare(`
    SELECT date, mall_type,
      COALESCE(ad_cost, 0)     AS ad_cost,
      COALESCE(ad_sales, 0)    AS ad_sales,
      COALESCE(ad_units, 0)    AS ad_units,
      COALESCE(impressions, 0) AS impressions,
      COALESCE(clicks, 0)      AS clicks
    FROM product_ads_daily
    WHERE mall_type = 'Amazon'
      AND (sku_code IN (${amazonAdsPh}) OR ${sqlBaseAdSku('sku_code')} IN (${amazonAdsPh}))
      AND date BETWEEN ? AND ?
  `).all(...targetSkus, ...targetSkus, from, to) : [];

  const pageAdsMallFilter = (mall && mall !== 'all') ? 'AND mall_type = ?' : '';
  const pageAdsParams = [];
  if (mall && mall !== 'all') pageAdsParams.push(mall);
  pageAdsParams.push(...parentProductCodes, from, to);
  const pageAds = (wantPage && parentProductCodes.length) ? db.prepare(`
    SELECT date, mall_type,
      COALESCE(ad_cost, 0)     AS ad_cost,
      COALESCE(ad_sales, 0)    AS ad_sales,
      COALESCE(ad_units, 0)    AS ad_units,
      COALESCE(impressions, 0) AS impressions,
      COALESCE(clicks, 0)      AS clicks
    FROM product_ads_daily
    WHERE mall_type <> 'Amazon'
      ${pageAdsMallFilter}
      AND parent_code IN (${parentProductCodes.map(()=>'?').join(',')})
      AND date BETWEEN ? AND ?
  `).all(...pageAdsParams) : [];

  const adsMap = new Map();
  for (const a of [...amazonAds, ...pageAds]) {
    const k = a.date + '|' + a.mall_type;
    const cur = adsMap.get(k) || { ad_cost: 0, ad_sales: 0, ad_units: 0, impressions: 0, clicks: 0 };
    cur.ad_cost  += a.ad_cost  || 0;
    cur.ad_sales += a.ad_sales || 0;
    cur.ad_units += a.ad_units || 0;
    cur.impressions += a.impressions || 0;
    cur.clicks      += a.clicks      || 0;
    adsMap.set(k, cur);
  }

  // (date, mall_type) の全キー集合（売上のある日 + 広告のある日）
  const keys = new Set([
    ...skuDaily.map(r => r.date + '|' + r.mall_type),
    ...adsMap.keys(),
  ]);
  const skuDailyMap = new Map();
  for (const r of skuDaily) skuDailyMap.set(r.date + '|' + r.mall_type, r);

  const byDate = new Map();
  for (const key of keys) {
    const [date, mall_type] = key.split('|');
    const r = skuDailyMap.get(key) || { sku_sales: 0, sku_units: 0, sku_cost: 0 };
    const day = salesMap.get(key);
    const daySales = day ? day.day_sales : 0;
    const share = daySales > 0 ? r.sku_sales / daySales : 0;
    const shippingAlloc = day ? day.day_shipping * share : 0;
    const otherAlloc   = day ? day.day_other    * share : 0;
    const fee = r.sku_sales * feeRateFor(mall_type);
    const ad = adsMap.get(key) || { ad_cost: 0, ad_sales: 0, ad_units: 0, impressions: 0, clicks: 0 };

    const agg = byDate.get(date) || {
      date, sales: 0, units: 0, cost: 0, fee: 0,
      ad_cost: 0, ad_sales: 0, ad_units: 0, impressions: 0, clicks: 0,
      shipping_allocated: 0, other_allocated: 0,
    };
    agg.sales += r.sku_sales;
    agg.units += r.sku_units;
    agg.cost  += r.sku_cost;
    agg.fee   += fee;
    agg.ad_cost  += ad.ad_cost;
    agg.ad_sales += ad.ad_sales;
    agg.ad_units += ad.ad_units;
    agg.impressions += ad.impressions;
    agg.clicks      += ad.clicks;
    agg.shipping_allocated += shippingAlloc;
    agg.other_allocated    += otherAlloc;
    byDate.set(date, agg);
  }

  const rows = [...byDate.values()].map(r => {
    const gross = r.sales - r.cost - r.fee;
    const gross_rate = r.sales > 0 ? gross / r.sales : null;
    const acos = r.ad_sales > 0 ? r.ad_cost / r.ad_sales : null;
    const marginal = gross - r.ad_cost - r.shipping_allocated;
    const operating = marginal - r.other_allocated;
    return { ...r, gross, gross_rate, acos, marginal, operating };
  }).sort((a, b) => a.date.localeCompare(b.date));

  const summary = rows.reduce((s, r) => ({
    total_sales:    s.total_sales    + r.sales,
    total_units:    s.total_units    + r.units,
    total_cost:     s.total_cost     + r.cost,
    total_fee:      s.total_fee      + r.fee,
    total_gross:    s.total_gross    + r.gross,
    total_ad_cost:  s.total_ad_cost  + r.ad_cost,
    total_ad_sales: s.total_ad_sales + r.ad_sales,
    total_ad_units: s.total_ad_units + r.ad_units,
    total_impressions: s.total_impressions + r.impressions,
    total_clicks:      s.total_clicks      + r.clicks,
    total_shipping: s.total_shipping + r.shipping_allocated,
    total_other:    s.total_other    + r.other_allocated,
    total_marginal: s.total_marginal + r.marginal,
    total_operating:s.total_operating + r.operating,
    sales_days:     s.sales_days     + (r.sales > 0 ? 1 : 0),
  }), {
    total_sales: 0, total_units: 0, total_cost: 0, total_fee: 0, total_gross: 0,
    total_ad_cost: 0, total_ad_sales: 0, total_ad_units: 0,
    total_impressions: 0, total_clicks: 0,
    total_shipping: 0, total_other: 0, total_marginal: 0, total_operating: 0,
    sales_days: 0,
  });
  summary.acos       = summary.total_ad_sales > 0 ? summary.total_ad_cost / summary.total_ad_sales : null;
  summary.tacos      = summary.total_sales    > 0 ? summary.total_ad_cost / summary.total_sales    : null;
  summary.roas       = summary.total_ad_cost  > 0 ? summary.total_ad_sales / summary.total_ad_cost : null;
  summary.gross_rate = summary.total_sales    > 0 ? summary.total_gross / summary.total_sales      : null;
  summary.avg_daily_sales = summary.sales_days > 0 ? summary.total_sales / summary.sales_days      : 0;

  const family = getAmazonFamily(sku);

  // 対象 SKU/商品ページから代表商品名を 1 件拾う（ads_effect_app から直接遷移した場合の
  // (商品名なし) フォールバック用。itemsDailyState に依存しない形で名前を出せるようにする）。
  const nameClauses = [];
  const nameParams = [];
  if (targetSkus.length) {
    const ph = targetSkus.map(() => '?').join(',');
    nameClauses.push(`sku_code IN (${ph})`);
    nameParams.push(...targetSkus);
  }
  if (parentProductCodes.length) {
    const ph = parentProductCodes.map(() => '?').join(',');
    nameClauses.push(`product_code IN (${ph})`);
    nameParams.push(...parentProductCodes);
  }
  const product = nameClauses.length ? db.prepare(`
    SELECT product_name, product_code, sku_code
    FROM sales_items
    WHERE is_component = 0
      AND product_name IS NOT NULL AND product_name <> ''
      AND (${nameClauses.join(' OR ')})
    ORDER BY date DESC, line_no DESC
    LIMIT 1
  `).get(...nameParams) || null : null;

  // モール別売上ブレイクダウン（mall タブのデフォルト選択／無データタブの無効化判定用）。
  // mall フィルタとは独立に、対象 SKU / 商品ページが実販売されたモールの全量を返す。
  const breakClauses = [];
  const breakParams = [from, to];
  if (targetSkus.length) {
    const ph = targetSkus.map(() => '?').join(',');
    breakClauses.push(`(mall_type = 'Amazon' AND sku_code IN (${ph}))`);
    breakParams.push(...targetSkus);
  }
  if (parentProductCodes.length) {
    const ph = parentProductCodes.map(() => '?').join(',');
    breakClauses.push(`(mall_type <> 'Amazon' AND product_code IN (${ph}))`);
    breakParams.push(...parentProductCodes);
  }
  const mallBreakdown = breakClauses.length ? db.prepare(`
    SELECT mall_type,
      SUM(line_sales) AS sales,
      SUM(units)      AS units
    FROM sales_items
    WHERE date BETWEEN ? AND ?
      AND is_component = 0
      AND (${breakClauses.join(' OR ')})
    GROUP BY mall_type
    ORDER BY sales DESC
  `).all(...breakParams) : [];
  summary.mall_breakdown = mallBreakdown;

  return { rows, summary, family, product, range };
}

/** 利用可能な日付の一覧（降順） */
function getAvailableDates() {
  return getDb().prepare(
    `SELECT DISTINCT date FROM sales_items ORDER BY date DESC`
  ).all().map(r => r.date);
}

/* 教材版: 他アプリ（メーカー仕入リサーチ）連携用の getSalesByProductCodes は呼び出し元ごと未抽出のため削除した。 */

module.exports = {
  replaceCsvItems,
  getItemsByDate,
  getItemsByDateRange,
  getAvailableDates,
  getParentsForComponent,
  getItemDailyMatrix,
  resolveAdsTargets,
  getAmazonFamily,
};
