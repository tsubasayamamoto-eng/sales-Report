/**
 * Crossmall 商品マスター CSV（構成品／商品ページ／セット品情報の 3 種）を SQLite に取り込む CLI。
 *
 * 入力フォルダ:
 *   apps/sales_report_app/crossmall_download/output_products/component/*.csv
 *   apps/sales_report_app/crossmall_download/output_products/page/*.csv
 *   apps/sales_report_app/crossmall_download/output_products/set/*.csv
 *
 * 使い方（リポジトリのルートから）:
 *   node apps/sales_report_app/scripts/import/run-import-products.js                  # 3 種取込
 *   node apps/sales_report_app/scripts/import/run-import-products.js --only=component
 *   node apps/sales_report_app/scripts/import/run-import-products.js --dry            # パースのみ・DB書き込まない
 *   （または npm run import:products）
 *
 * ── 教材版メモ ──
 * 元の seller-tools-v2 は sku（SKU 情報→product_skus）と suppliers（仕入先情報→suppliers）も
 * 取り込む 5 種構成だったが、売上レポートの原価計算に使うのは
 *   component / page → products（仕入単価 purchase_price_incl_tax）
 *   set              → page_components（セット品の構成）
 * の 3 種だけなので、教材版では sku / suppliers の取込を削除している。
 */

const path = require('path');
const fs = require('fs');
const { getDb } = require('../../../../db');
const productsDb = require('../../../../db/products');
const pageComponentsDb = require('../../../../db/page-components');
const syncLogDb = require('../../../../db/crossmall-sync-log');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const DL_ROOT = path.join(ROOT, 'apps', 'sales_report_app', 'crossmall_download', 'output_products');

const ONLY = (() => {
  const arg = process.argv.find(a => a.startsWith('--only='));
  if (!arg) return null;
  const v = arg.split('=')[1];
  return ['component', 'page', 'set'].includes(v) ? v : null;
})();
const DRY = process.argv.includes('--dry');

function log(msg) {
  console.log(`[run-import-products] ${msg}`);
}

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

function readCsv(filePath) {
  const buf = fs.readFileSync(filePath);
  const txt = new TextDecoder('shift_jis').decode(buf);
  return txt.split(/\r?\n/).filter(l => l.length);
}

function numOrNull(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function strOrNull(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

/**
 * 41列の商品情報 CSV (1行) → products テーブル行オブジェクト
 */
function parseItemRow(cols) {
  return {
    product_code:            strOrNull(cols[0]),
    product_name:            strOrNull(cols[1]),
    attr_group_1:            strOrNull(cols[2]),
    attr_group_2:            strOrNull(cols[3]),
    main_category_1:         strOrNull(cols[4]),
    main_category_2:         strOrNull(cols[5]),
    main_category_3:         strOrNull(cols[6]),
    sub_category_1:          strOrNull(cols[7]),
    sub_category_2:          strOrNull(cols[8]),
    sub_category_3:          strOrNull(cols[9]),
    list_price_excl_tax:     numOrNull(cols[10]),
    list_price_incl_tax:     numOrNull(cols[11]),
    sales_price_excl_tax:    numOrNull(cols[12]),
    sales_price_incl_tax:    numOrNull(cols[13]),
    purchase_price_excl_tax: numOrNull(cols[14]),
    purchase_price_incl_tax: numOrNull(cols[15]),
    cost:                    numOrNull(cols[16]),
    tax_code:                strOrNull(cols[17]),
    tax_name:                strOrNull(cols[18]),
    reduced_tax_category:    strOrNull(cols[19]),
    shipping_code:           strOrNull(cols[20]),
    shipping_name:           strOrNull(cols[21]),
    stock_mgmt_code:         strOrNull(cols[22]),
    stock_mgmt_name:         strOrNull(cols[23]),
    stock_reflect_initial:   strOrNull(cols[24]),
    stock_pattern_code:      strOrNull(cols[25]),
    stock_pattern_name:      strOrNull(cols[26]),
    supplier_code:           strOrNull(cols[27]),
    maker_product_code:      strOrNull(cols[28]),
    remarks:                 strOrNull(cols[29]),
    shelf_location:          strOrNull(cols[30]),
    item_type:               strOrNull(cols[31]),
    classification:          strOrNull(cols[32]),
    mail_delivery:           strOrNull(cols[33]),
    mail_bundleable_count:   numOrNull(cols[34]),
    supplier_name_1:         strOrNull(cols[35]),
    supplier_name_2:         strOrNull(cols[36]),
    last_order_date:         strOrNull(cols[37]),
    crossmall_created_at:    strOrNull(cols[38]),
    crossmall_updated_at:    strOrNull(cols[39]),
    total_stock:             numOrNull(cols[40]),
  };
}

/**
 * 6列のセット品情報 CSV (1行) → page_components テーブル行オブジェクト
 */
function parseSetRow(cols) {
  return {
    classification:         strOrNull(cols[0]) || 'u',
    parent_product_code:    strOrNull(cols[1]),
    parent_sku_code:        strOrNull(cols[2]),
    component_product_code: strOrNull(cols[3]),
    component_sku_code:     strOrNull(cols[4]),
    quantity:               numOrNull(cols[5]) ?? 1,
  };
}

function listCsvs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.toLowerCase().endsWith('.csv'))
    .map(f => path.join(dir, f));
}

/**
 * kind ('component' | 'page') の item_*.csv を取り込む。
 * 複数ファイルある場合は更新日時が新しいものを採用（古い日付の CSV で上書きされない）。
 */
function importItemsKind(kind, session) {
  const dir = path.join(DL_ROOT, kind);
  const files = listCsvs(dir);
  if (files.length === 0) {
    log(`${kind}: 取込対象なし (${dir})`);
    return { kind, files: 0, rows: 0, skipped: true };
  }
  files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const latest = files[0];
  log(`${kind}: ${path.basename(latest)} を取込（他 ${files.length - 1} ファイルはスキップ・後で削除してよい）`);

  const lines = readCsv(latest);
  const header = splitCSVLine(lines[0]);
  if (header.length !== 41) {
    log(`⚠ ${kind}: 期待列数 41 に対し ${header.length} 列。先頭ヘッダー: ${lines[0].slice(0, 100)}`);
  }

  const entries = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCSVLine(lines[i]);
    if (!cols[0] || cols[0] === '商品コード') continue;
    entries.push(parseItemRow(cols));
  }
  log(`${kind}: ${entries.length} 行をパース`);

  if (DRY) {
    log(`${kind}: --dry のため DB 書き込みスキップ`);
    return { kind, files: files.length, rows: entries.length, dry: true };
  }

  const runId = syncLogDb.startRun({ syncType: 'products', triggeredBy: `import:${kind}` });
  try {
    const r = productsDb.replaceCsvProducts(kind, entries, session, runId);
    syncLogDb.finishRun(runId, { rowCount: r.total, diffCount: r.diffCount });
    log(`${kind}: insert=${r.inserted} update=${r.updated} delete=${r.deleted} diff=${r.diffCount} kindSwitched=${r.kindSwitched || 0}`);
    return { kind, files: files.length, rows: r.total, runId, ...r };
  } catch (e) {
    syncLogDb.failRun(runId, e.message);
    throw e;
  }
}

/**
 * セット品情報 CSV を取り込む（page_components 全置換）。
 */
function importSetInfo(session) {
  const dir = path.join(DL_ROOT, 'set');
  const files = listCsvs(dir);
  if (files.length === 0) {
    log(`set: 取込対象なし (${dir})`);
    return { kind: 'set', files: 0, rows: 0, skipped: true };
  }
  files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const latest = files[0];
  log(`set: ${path.basename(latest)} を取込`);

  const lines = readCsv(latest);
  const header = splitCSVLine(lines[0]);
  if (header.length !== 6) {
    log(`⚠ set: 期待列数 6 に対し ${header.length} 列`);
  }

  const entries = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCSVLine(lines[i]);
    if (!cols[1] || cols[1] === '親商品コード') continue;
    entries.push(parseSetRow(cols));
  }
  log(`set: ${entries.length} 行をパース`);

  if (DRY) {
    log(`set: --dry のため DB 書き込みスキップ`);
    return { kind: 'set', files: files.length, rows: entries.length, dry: true };
  }

  const runId = syncLogDb.startRun({ syncType: 'page_components', triggeredBy: 'import:set' });
  try {
    const r = pageComponentsDb.replaceCsvPageComponents(entries, session, runId);
    syncLogDb.finishRun(runId, { rowCount: r.total, diffCount: r.diffCount });
    log(`set: insert=${r.inserted} update=${r.updated} kept_manual=${r.kept_manual} `
      + `kept_pending=${r.kept_pending} missing_in_csv=${r.missing_in_csv} diff=${r.diffCount}`);
    return { kind: 'set', files: files.length, rows: r.total, runId, ...r };
  } catch (e) {
    syncLogDb.failRun(runId, e.message);
    throw e;
  }
}

function runProductImport(session) {
  getDb(); // マイグレーション自動適用
  const results = [];
  // 教材版: 原価計算に必要な 3 種のみ（元は sku / suppliers も含む 5 種）。
  const targets = ONLY ? [ONLY] : ['component', 'page', 'set'];

  for (const kind of targets) {
    try {
      if (kind === 'set') {
        results.push(importSetInfo(session));
      } else {
        results.push(importItemsKind(kind, session));
      }
    } catch (e) {
      log(`❌ ${kind} 失敗: ${e.message}`);
      results.push({ kind, error: e.message });
    }
  }

  log('==== 結果 ====');
  for (const r of results) log(`  ${JSON.stringify(r)}`);
  return results;
}

if (require.main === module) {
  // CLI 直叩き: change_log 上で DL（CLI手動）として記録
  runProductImport({ id: null, name: 'crossmall-dl-cli' });
}

module.exports = { runProductImport };
