/**
 * 練習用サンプルCSV（data/samples/）を取込フォルダにコピーして、商品マスター → 受注の順に取り込む。
 * Crossmall アカウントが無くても「CSV → SQLite → 画面」の取込フローを一通り体験できる。
 *
 * 使い方（リポジトリのルートから）:
 *   npm run demo
 *   （= node apps/sales_report_app/scripts/import/demo-import.js）
 *
 * やること:
 *   1. data/samples/products/{component,page,set}/*.csv
 *        → apps/sales_report_app/crossmall_download/output_products/<種別>/ へコピー
 *   2. data/samples/orders/*.csv
 *        → apps/sales_report_app/import/ へコピー
 *   3. run-import-products.js（商品マスター取込。原価の素）
 *   4. run-import.js（受注取込。原価焼き込み）
 *   5. ★コピーした練習CSVを取込フォルダから削除（後始末）
 *
 * 5 の後始末が重要: 受注取込は「取込フォルダに残っている CSV 全部」を毎回読み直す方式なので、
 * 練習CSVを残したままにすると、後で自分の実データを取り込んだときに架空のデモ売上が
 * 実データに混ざってしまう。削除しておけば、次の取込（source='csv' 全置換）で
 * デモ売上は丸ごと実データに置き換わる。
 *
 * ⚠️ 同様に、同梱デモシード（004_sample_seed.sql）の売上もこの取込で置き換わる（教材の想定どおり）。
 */

const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const SAMPLES = path.join(ROOT, 'data', 'samples');
const DL_PRODUCTS = path.join(ROOT, 'apps', 'sales_report_app', 'crossmall_download', 'output_products');
const IMPORT_DIR = path.join(ROOT, 'apps', 'sales_report_app', 'import');

/** srcDir の *.csv を destDir にコピーし、コピー先パスの一覧を返す。 */
function copyCsvs(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return [];
  fs.mkdirSync(destDir, { recursive: true });
  const copied = [];
  for (const f of fs.readdirSync(srcDir)) {
    if (!f.toLowerCase().endsWith('.csv')) continue;
    const dest = path.join(destDir, f);
    fs.copyFileSync(path.join(srcDir, f), dest);
    copied.push(dest);
  }
  return copied;
}

const copiedFiles = [];

console.log('[demo-import] 練習用サンプルCSVを取込フォルダへコピー');
for (const kind of ['component', 'page', 'set']) {
  const c = copyCsvs(path.join(SAMPLES, 'products', kind), path.join(DL_PRODUCTS, kind));
  copiedFiles.push(...c);
  console.log(`  products/${kind}: ${c.length} ファイル`);
}
const orderFiles = copyCsvs(path.join(SAMPLES, 'orders'), IMPORT_DIR);
copiedFiles.push(...orderFiles);
console.log(`  orders: ${orderFiles.length} ファイル`);

try {
  console.log('[demo-import] 商品マスター取込（原価の素）');
  const { runProductImport } = require('./run-import-products');
  runProductImport({ id: null, name: 'demo-import' });

  console.log('[demo-import] 受注取込（原価焼き込み）');
  const { runImport } = require('./run-import');
  runImport();
} finally {
  // 後始末: コピーした練習CSVを取込フォルダから削除する（冒頭コメント 5 参照）。
  // DB へ取り込んだ結果は残る。もう一度デモを見たければ npm run demo を再実行すればよい。
  let removed = 0;
  for (const f of copiedFiles) {
    try { fs.unlinkSync(f); removed++; } catch {}
  }
  console.log(`[demo-import] 後始末: コピーした練習CSV ${removed} ファイルを取込フォルダから削除`);
}

console.log('[demo-import] 完了。npm run dev で http://localhost:3000/sales_report_app を開いてください');
console.log('             （サンプルの売上は 2026-07-05〜09 に入っています。月ナビで移動して確認）');
