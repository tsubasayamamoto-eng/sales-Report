/**
 * product-rebate — ポイント還元後の「実質原価」係数の SSoT（読み取り専用）。
 *
 * 会計上の原価(products.cost / sales_items.cost)は据え置き（ポイントは経費側で一括計上）。
 * 広告効果測定・広告AI自動運用の利益計算でのみ、この係数で実質原価に較正する:
 *
 *   構成品の実質原価 = cost * (100 - point_rebate_rate) / 100
 *
 * 商品ページ(kind='page')の実質原価は、構成品の cost で加重したブレンド率で決める:
 *   blended_rate(page) = Σ(qty * comp.cost * comp.rate) / Σ(qty * comp.cost)
 *   factor(page)       = 1 - blended_rate/100        （= 実質原価 / 生原価。[0,1]）
 * 単一構成品ページ（例: DEMO-001 だけで構成される DEMO-001-r）は構成品の率がそのまま効く。
 * 還元率未設定(NULL)は 0 として扱う＝factor=1.0＝従来どおり生原価（seed 前は完全に無変化）。
 *
 * PAGE_REBATE_CTE は SQL 側で total_cost を line-level に較正するための CTE 断片。
 * WITH 句に差し込み、sales_items.product_code を page_rebate.product_code に LEFT JOIN して
 *   SUM(si.cost * COALESCE(page_rebate.factor, 1.0))
 * とすると実質原価合計になる（マッピングの無いページは factor=1.0）。
 */

// WITH 句に差し込む CTE 断片（先頭に `WITH ` は付けない）。
// 率は 0〜100 に clamp（API でも 400 拒否するが、直接 DB 書込みへの防御＝負の実質原価を作らない）。
// 粒度はページ(parent_product_code)単位。SKU 間で構成が異なるページで「構成品の還元率が混在」
// すると歪みが出るため、混在が生まれたら GROUP BY parent_sku_code ＋ sales_items.sku_code JOIN への
// 粒度変更を検討（既知の制約）。
const PAGE_REBATE_CTE = `page_rebate AS (
  SELECT pc.parent_product_code AS product_code,
         CASE WHEN SUM(pc.quantity * COALESCE(comp.cost, 0)) > 0
           THEN 1.0 - (
                  SUM(pc.quantity * COALESCE(comp.cost, 0) * min(100.0, max(0.0, COALESCE(comp.point_rebate_rate, 0))) / 100.0)
                  / SUM(pc.quantity * COALESCE(comp.cost, 0))
                )
           ELSE 1.0
         END AS factor
  FROM page_components pc
  JOIN products comp ON comp.product_code = pc.component_product_code
  GROUP BY pc.parent_product_code
)`;

/**
 * ページ product_code → 実質原価係数(factor) の Map を返す。
 * @param {import('better-sqlite3').Database} db
 * @returns {Map<string, number>}
 */
function getPageFactorMap(db) {
  const rows = db.prepare(`WITH ${PAGE_REBATE_CTE} SELECT product_code, factor FROM page_rebate`).all();
  return new Map(rows.map((r) => [r.product_code, r.factor]));
}

/** 構成品単体の実質原価（丸めなし）。cost/rate が無効なら cost をそのまま返す。
 * サーバ側スクリプト用の予備（UI 表示は src/lib/product-manager/format.ts の effectiveCost が同式）。 */
function effectiveComponentCost(cost, rate) {
  const c = Number(cost);
  const r = Number(rate);
  if (!Number.isFinite(c)) return cost;
  if (!Number.isFinite(r) || r <= 0) return c;
  return c * (100 - Math.min(100, r)) / 100; // 100 超は clamp＝負の実質原価を作らない
}

module.exports = { PAGE_REBATE_CTE, getPageFactorMap, effectiveComponentCost };
