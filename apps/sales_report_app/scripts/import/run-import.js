/**
 * apps/sales_report_app/{import,crossmall_download/output} の全CSVをSQLiteに取り込むCLI。
 * サーバー起動不要で実行できる（DB が無ければマイグレーションも自動適用される）。
 *
 * 使い方（リポジトリのルートから）:
 *   node apps/sales_report_app/scripts/import/run-import.js
 *   （または npm run import:orders）
 *
 * ⚠️ 原価は products / page_components（商品マスター）から取込時に焼き込むため、
 *    先に run-import-products.js（npm run import:products）を実行しておくこと。
 */

const path = require('path');
const fs = require('fs');
const { getDb } = require('../../../../db');
const { replaceCsvEntries } = require('../../../../db/sales');
const { replaceCsvItems } = require('../../../../db/sales-items');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const IMPORT_DIR = path.join(ROOT, 'apps', 'sales_report_app', 'import');
const CROSSMALL_DL_DIR = path.join(ROOT, 'apps', 'sales_report_app', 'crossmall_download', 'output');

function splitCSVLine(line) {
  const result = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { inQ = !inQ; }
    else if (ch === ',' && !inQ) { result.push(cur); cur = ''; }
    else { cur += ch; }
  }
  result.push(cur);
  return result;
}

function detectMall(storeName) {
  if (!storeName || storeName.trim() === '0' || storeName.trim() === '') return null;
  if (storeName.includes('楽天')) return '楽天市場';
  if (storeName.includes('Amazon') || storeName.includes('アマゾン')) return 'Amazon';
  if (storeName.includes('Yahoo') || storeName.includes('ヤフー')) return 'Yahoo!ショッピング';
  if (/[Qq]oo10|キューテン/i.test(storeName)) return 'Qoo10';
  return null;
}

function runImport() {
  const db = getDb(); // マイグレーション自動適用

  // 商品マスター由来の「仕入単価(税込)」を product_code → 円 でMap化。
  // 注文取込時にこの値 × 数量を per-row cost として焼き込む（取込時スナップショット）。
  // 商品マスターが後で更新されても過去 sales_items.cost は変わらない設計。
  const priceMap = new Map();
  for (const row of db.prepare(`SELECT product_code, purchase_price_incl_tax FROM products WHERE purchase_price_incl_tax IS NOT NULL`).all()) {
    priceMap.set(row.product_code, Number(row.purchase_price_incl_tax) || 0);
  }
  console.log(`[run-import] 仕入税込マスター: ${priceMap.size} 件`);

  // 親 SKU の per-unit 原価マップ（page_components × 構成品マスター）。
  // セット商品ページが構成品展開なしで取込まれた場合の親行原価を救済する。
  // key = parent_product_code + '|' + parent_sku_code → per-unit cost (円)
  const pageComponentMap = new Map();
  for (const row of db.prepare(`
    SELECT pc.parent_product_code AS pcode, pc.parent_sku_code AS pscode,
           SUM(COALESCE(p.purchase_price_incl_tax, 0) * pc.quantity) AS per_unit
    FROM page_components pc
    LEFT JOIN products p ON p.product_code = pc.component_product_code
    GROUP BY pc.parent_product_code, pc.parent_sku_code
  `).all()) {
    pageComponentMap.set(row.pcode + '|' + row.pscode, Number(row.per_unit) || 0);
  }
  console.log(`[run-import] page_components per-unit: ${pageComponentMap.size} 件`);

  const sources = [];
  if (fs.existsSync(IMPORT_DIR)) {
    fs.readdirSync(IMPORT_DIR).filter(f => f.toLowerCase().endsWith('.csv'))
      .forEach(f => sources.push({ dir: IMPORT_DIR, file: f }));
  }
  if (fs.existsSync(CROSSMALL_DL_DIR)) {
    fs.readdirSync(CROSSMALL_DL_DIR).filter(f => f.toLowerCase().endsWith('.csv'))
      .forEach(f => sources.push({ dir: CROSSMALL_DL_DIR, file: f }));
  }
  console.log(`[run-import] 読み取り対象: ${sources.length}ファイル`);
  if (sources.length === 0) return { files: 0, orders: 0, entries: 0, items: 0 };

  const ordersMap = {};
  const itemsArr = [];
  const seenOrderIds = new Set();
  const orderLineCounts = {};
  const costAgg = {};

  for (const { dir, file } of sources) {
    const buf = fs.readFileSync(path.join(dir, file));
    const text = new TextDecoder('shift_jis').decode(buf);
    const lines = text.split('\n');
    const fileOrderSeen = new Set();
    let addedForFile = 0;
    let itemsForFile = 0;

    let gOrder = null, gDate = null, gMall = null;
    let gParentCost = 0;
    let gParentItemIdx = null;     // itemsArr 内の親行インデックス
    let gChildItems = [];          // [{ idx, cost }]
    const flushGroup = () => {
      if (!gOrder || !gMall || !gDate) { gOrder = null; gParentCost = 0; gParentItemIdx = null; gChildItems = []; return; }
      const gChildCost = gChildItems.reduce((s, c) => s + c.cost, 0);
      const useChildren = gChildCost > 0;
      const final = useChildren ? gChildCost : gParentCost;
      if (final > 0) {
        const key = gDate + '|' + gMall;
        costAgg[key] = (costAgg[key] || 0) + final;
      }
      // per-row cost を sales_items に書き戻す。
      // 親行（is_component=0）: 常に「このグループの最終原価 final」を持たせる。
      //   → is_component=0 で GROUP BY sku_code すると、親SKU の実際の原価が取れる。
      // 構成品行（is_component=1）: 自身のマテリアル原価（lineCost * qty）。
      //   → useChildren=false のときは 0（原価未登録扱い）。
      // 集計時は必ず is_component フィルタを付けることで二重計上を防ぐ。
      if (gParentItemIdx != null) itemsArr[gParentItemIdx].cost = final;
      if (useChildren) {
        for (const c of gChildItems) if (c.idx != null) itemsArr[c.idx].cost = c.cost;
      } else {
        for (const c of gChildItems) if (c.idx != null) itemsArr[c.idx].cost = 0;
      }
      gOrder = null; gParentCost = 0; gParentItemIdx = null; gChildItems = [];
    };

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const cols = splitCSVLine(line);
      const orderId = (cols[0] || '').trim();
      if (!orderId || orderId === '管理番号') continue;

      const cancelFlag = (cols[64] || '').trim();
      if (cancelFlag && cancelFlag !== '通常') continue;

      if (seenOrderIds.has(orderId) && !fileOrderSeen.has(orderId)) { flushGroup(); continue; }

      const rawDate = (cols[1] || '').trim().slice(0, 10).replace(/\//g, '-');
      const storeName = (cols[3] || '').trim();
      const mall = detectMall(storeName);
      const qty = Number(cols[88]) || 0;
      const unitPrice = Number(cols[89]) || 0;
      // CSV cols[106]「原価」は使わず、商品マスターの「仕入単価(税込)」を product_code で lookup。
      // 親行で構成品展開なしの場合に備えて page_components 由来の per-unit cost も持つ。
      // 構成品行: priceMap[productCode]、親行: pageComponentMap[productCode|skuCode] → priceMap[productCode] フォールバック
      const productCode = (cols[66] || '').trim();
      const skuCode = (cols[113] || '').trim();
      const isComponent = unitPrice === 0;
      const lineCost = isComponent
        ? (priceMap.get(productCode) || 0)
        : (pageComponentMap.get(productCode + '|' + skuCode) ?? priceMap.get(productCode) ?? 0);

      // total は cols[90]（単価×数量、クーポン/ポイント割引前）の合計。
      // 書持ちクーポン（Yahoo 等）も売上に含める方針（案A）。
      if (!ordersMap[orderId]) {
        ordersMap[orderId] = { orderId, rawDate, storeName, mall, total: 0, units: 0 };
        addedForFile++;
      }
      ordersMap[orderId].units += qty;
      ordersMap[orderId].total += Number(cols[90]) || 0;

      // 先に itemsArr に push して、確定したインデックスを group state に保持。
      // flushGroup 時に親行/構成品行へ cost を書き戻す。
      let newIdx = null;
      if (mall && rawDate) {
        const lineNo = orderLineCounts[orderId] ?? 0;
        orderLineCounts[orderId] = lineNo + 1;
        newIdx = itemsArr.length;
        itemsArr.push({
          date: rawDate,
          mall_type: mall,
          order_id: orderId,
          line_no: lineNo,
          product_code: (cols[66] || '').trim() || null,
          sku_code: (cols[113] || '').trim() || null,
          product_name: (cols[67] || '').trim() || null,
          units: qty,
          unit_price: unitPrice,
          line_sales: Number(cols[90]) || 0,
          cost: null,
          is_component: isComponent ? 1 : 0,
          source: 'csv',
        });
        itemsForFile++;
      }

      if (orderId !== gOrder) flushGroup();
      if (!isComponent) {
        flushGroup();
        gOrder = orderId; gDate = rawDate; gMall = mall;
        gParentCost = lineCost * qty;
        gParentItemIdx = newIdx;
        gChildItems = [];
      } else if (gOrder === orderId) {
        gChildItems.push({ idx: newIdx, cost: lineCost * qty });
      }

      fileOrderSeen.add(orderId);
    }
    flushGroup();

    for (const id of fileOrderSeen) seenOrderIds.add(id);
    console.log(`  - ${file}: 新規注文 ${addedForFile}件 / 明細行 ${itemsForFile}件`);
  }

  const agg = {};
  Object.values(ordersMap).forEach(o => {
    if (!o.mall || !o.rawDate) return;
    const key = o.rawDate + '|' + o.mall;
    if (!agg[key]) agg[key] = { date: o.rawDate, mall_type: o.mall, sales: 0, units: 0, orderCount: 0 };
    agg[key].sales      += o.total;
    agg[key].units      += o.units;
    agg[key].orderCount += 1;
  });

  const csvEntries = Object.values(agg).map(a => ({
    id: 'CSV-' + a.date + '-' + a.mall_type.replace(/[^\w]/g, ''),
    source: 'csv',
    date: a.date,
    mall_type: a.mall_type,
    sales: a.sales,
    units: a.units,
    order_count: a.orderCount,
    profit: null,
    profit_rate: null,
    cost: costAgg[a.date + '|' + a.mall_type] > 0 ? costAgg[a.date + '|' + a.mall_type] : null,
    note: `注文${a.orderCount}件（CSV取込）`,
  }));

  replaceCsvEntries(csvEntries, null);
  replaceCsvItems(itemsArr, null);

  console.log(`[run-import] 完了: ${sources.length}ファイル / ${Object.keys(ordersMap).length}注文 / ${csvEntries.length}エントリ / ${itemsArr.length}明細行`);
  return { files: sources.length, orders: Object.keys(ordersMap).length, entries: csvEntries.length, items: itemsArr.length };
}

// CLI（npm run import:orders）で実行された時のみ取込を走らせる。
// demo-import.js からは require して runImport を呼ぶため、main ガードで二重実行を防ぐ。
if (require.main === module) {
  try {
    runImport();
  } catch (e) {
    console.error('[run-import] FAILED:', e && e.message ? e.message : e);
    process.exit(1);
  }
}

module.exports = { runImport };
