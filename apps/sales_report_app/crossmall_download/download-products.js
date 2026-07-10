/**
 * Crossmall から商品マスター CSV を自動ダウンロードする（構成品 / 商品ページ / セット品情報の 3 種）。
 *
 * 既存 download.js（注文詳細専用）とは独立。
 *
 * 使い方（リポジトリのルートから）:
 *   node apps/sales_report_app/crossmall_download/download-products.js                  # 3 種すべて
 *   node apps/sales_report_app/crossmall_download/download-products.js --only=component # 構成品のみ
 *   node apps/sales_report_app/crossmall_download/download-products.js --only=page
 *   node apps/sales_report_app/crossmall_download/download-products.js --only=set
 *   node apps/sales_report_app/crossmall_download/download-products.js --headed         # ブラウザ表示
 *
 * 出力:
 *   apps/sales_report_app/crossmall_download/output_products/component/item_YYYY-MM-DD.csv
 *   apps/sales_report_app/crossmall_download/output_products/page/item_YYYY-MM-DD.csv
 *   apps/sales_report_app/crossmall_download/output_products/set/set_YYYY-MM-DD.csv
 *
 * 取込側 (scripts/import/run-import-products.js) はフォルダ毎に読み出す設計。
 *
 * ── 教材版メモ ──
 * 元の seller-tools-v2 は sku（SKU 情報）/ suppliers（仕入先情報）も含む 5 種を DL していたが、
 * 教材版の売上レポートで原価計算に使うのは component / page（→ products テーブル）と
 * set（→ page_components テーブル）の 3 種だけなので、既定の実行対象を 3 種に絞っている。
 */

const path = require('path');
const fs = require('fs');
const {
  assertCredentials,
  makeLogger,
  sleep,
  todayJst,
  doLogin,
  launchBrowser,
  createContext,
  createPage,
} = require('./_shared');

const HEADED = process.argv.includes('--headed');
const ONLY = (() => {
  const arg = process.argv.find(a => a.startsWith('--only='));
  if (!arg) return null;
  const v = arg.split('=')[1];
  return ['component', 'page', 'set'].includes(v) ? v : null; // 教材版: sku/suppliers は対象外
})();

const DOWNLOAD_PAGE_URL = 'https://www.crossmall.jp/download/?download_id=0&umId=0';
const SEL_CSV_TYPE       = '#csv_type';
const SEL_CSV_GROUP      = '#csv_group_id';

// ── CSV 出力項目テンプレート（csv_group_id） ──────────────────────────
// Crossmall の「CSV 出力項目テンプレート」はアカウントごとに ID が異なるため .env で指定する
// （crossmall_download/.env に以下のキー。未指定なら画面の既定テンプレートのまま生成する）:
//   CROSSMALL_CSV_GROUP_ITEM=…   ← 商品情報用（構成品 / 商品ページ共通。41列の標準レイアウト）
//   CROSSMALL_CSV_GROUP_SET=…    ← セット品情報用（6列の標準レイアウト）
// 取込側（run-import-products.js）は列位置固定で読むため、テンプレートの列順が標準と
// 異なる場合は取込が列ズレする（docs/SETUP.md §4 参照）。
const CSV_GROUP_ITEM = process.env.CROSSMALL_CSV_GROUP_ITEM || null;
const CSV_GROUP_SET  = process.env.CROSSMALL_CSV_GROUP_SET || null;

const PROFILES = {
  component: {
    csvType:     '1',
    csvGroupId:  CSV_GROUP_ITEM,
    checkMark1:  '1',
    generateBtn: 'input[name="item_down"]',
    expectedPrefix: 'item_',
    label: '構成品（商品情報・マーク1=有）',
    outSubdir: 'component',
  },
  page: {
    csvType:     '1',
    csvGroupId:  CSV_GROUP_ITEM,
    checkMark1:  '2',
    generateBtn: 'input[name="item_down"]',
    expectedPrefix: 'item_',
    label: '商品ページ（商品情報・マーク1=無）',
    outSubdir: 'page',
  },
  set: {
    csvType:     '41',
    csvGroupId:  CSV_GROUP_SET,
    checkMark1:  null,
    generateBtn: 'input[name="component_down"]',
    expectedPrefix: 'set_',
    label: 'セット品情報',
    outSubdir: 'set',
  },
};

const OUTPUT_ROOT = path.join(__dirname, 'output_products');

const log = makeLogger('products-dl');

async function listDownloadOnclicks(page) {
  return await page.$$eval('a[onclick*="download_csv"]', els =>
    els.map(el => el.getAttribute('onclick'))
  );
}

async function downloadOne(page, mode) {
  const profile = PROFILES[mode];
  const outDir = path.join(OUTPUT_ROOT, profile.outSubdir);
  fs.mkdirSync(outDir, { recursive: true });

  log(`--- ${mode}: ${profile.label} ---`);

  log('ダウンロードページへ...');
  await page.goto(DOWNLOAD_PAGE_URL, { waitUntil: 'load' });
  await sleep(2000);

  log(`csv_type=${profile.csvType} を選択`);
  await page.selectOption(SEL_CSV_TYPE, profile.csvType);
  await sleep(2500);

  if (profile.csvGroupId) {
    log(`csv_group_id=${profile.csvGroupId} を選択`);
    try { await page.selectOption(SEL_CSV_GROUP, profile.csvGroupId); await sleep(500); } catch (e) {
      log(`⚠ csv_group_id 選択失敗（続行・既定テンプレートで生成）: ${e.message}`);
      log(`⚠ .env の CROSSMALL_CSV_GROUP_* が自分のアカウントの ID か確認してください（docs/SETUP.md §4）`);
    }
  } else {
    log('csv_group_id 未指定（.env の CROSSMALL_CSV_GROUP_*）→ 画面の既定テンプレートで生成');
  }

  if (profile.checkMark1) {
    log(`check_mark1=${profile.checkMark1} を選択`);
    try { await page.selectOption('select[name="check_mark1"]', profile.checkMark1); await sleep(500); } catch (e) {
      log(`check_mark1 選択失敗（続行）: ${e.message}`);
    }
  }

  const before = await listDownloadOnclicks(page);
  log(`生成前リンク数: ${before.length}`);

  log(`CSV 生成ボタン (${profile.generateBtn}) クリック`);
  await page.click(profile.generateBtn);
  await sleep(3000);

  log('新規ダウンロードリンク出現を待機中...');
  let targetOnclick = null;
  const beforeSet = new Set(before);
  for (let i = 0; i < 30; i++) {
    await page.reload({ waitUntil: 'load' });
    await sleep(2500);
    const now = await listDownloadOnclicks(page);
    const newOnes = now.filter(oc => !beforeSet.has(oc));
    if (newOnes.length > 0) {
      targetOnclick = newOnes[0];
      log(`新規リンク検出: ${targetOnclick}`);
      break;
    }
    log(`待機 ${i + 1}/30...`);
    await sleep(2000);
  }

  if (!targetOnclick) {
    throw new Error(`${mode}: 新規ダウンロードリンクが出現しませんでした`);
  }

  const links = await page.$$('a[onclick*="download_csv"]');
  let target = null;
  for (const l of links) {
    if ((await l.getAttribute('onclick')) === targetOnclick) { target = l; break; }
  }
  if (!target) throw new Error(`${mode}: ターゲットリンク再取得に失敗`);

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    target.click(),
  ]);

  const suggested = download.suggestedFilename();
  const today = todayJst();
  const outPath = path.join(outDir, `${profile.expectedPrefix}${today}.csv`);
  await download.saveAs(outPath);
  log(`保存完了: ${outPath}（元: ${suggested}）`);

  if (!suggested.startsWith(profile.expectedPrefix)) {
    log(`⚠ 想定プレフィックス ${profile.expectedPrefix} と一致しませんでした（処理は続行）`);
  }

  const buf = fs.readFileSync(outPath);
  const txt = new TextDecoder('shift_jis').decode(buf);
  const lines = txt.split(/\r?\n/).filter(l => l.length);
  log(`  総行数: ${lines.length} / ヘッダー列数: ${(lines[0] || '').split(',').length}`);
  return { outPath, rows: lines.length - 1 };
}

async function main() {
  assertCredentials('[products-dl] .env に CROSSMALL_ID / CROSSMALL_PASSWORD が必要です');
  fs.mkdirSync(OUTPUT_ROOT, { recursive: true });

  // 教材版: 原価計算に必要な 3 種のみ（元は sku / suppliers も含む 5 種）。
  const modes = ONLY ? [ONLY] : ['component', 'page', 'set'];
  log(`実行対象: ${modes.join(' → ')}`);

  const browser = await launchBrowser({ headed: HEADED });

  const results = [];
  try {
    const context = await createContext(browser, { acceptDownloads: true });

    const page = await createPage(context);
    page.on('dialog', async dialog => {
      log(`ダイアログ: ${dialog.message()}`);
      await dialog.accept();
    });

    await doLogin(page, log, { start: 'ログインページへ遷移中...' });

    for (const mode of modes) {
      try {
        const r = await downloadOne(page, mode);
        results.push({ mode, ok: true, ...r });
      } catch (e) {
        log(`❌ ${mode} 失敗: ${e.message}`);
        results.push({ mode, ok: false, error: e.message });
      }
    }
  } finally {
    await browser.close();
  }

  const okCount = results.filter(r => r.ok).length;
  log(`==== 結果: ${okCount}/${results.length} 成功 ====`);
  for (const r of results) {
    if (r.ok) log(`  ✔ ${r.mode}: ${r.outPath} (${r.rows}行)`);
    else      log(`  ✖ ${r.mode}: ${r.error}`);
  }

  if (okCount < results.length) process.exit(1);
}

main().catch((e) => {
  console.error(`[products-dl] 致命的エラー: ${e.message}`);
  process.exit(1);
});
