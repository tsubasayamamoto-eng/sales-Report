const path = require('path');
const fs = require('fs');
const {
  assertCredentials,
  makeLogger,
  sleep,
  doLogin,
  launchBrowser,
  createContext,
  createPage,
} = require('./_shared');

// ── CLI引数 ──────────────────────────
const HEADED = process.argv.includes('--headed');

// ── セレクタ設定 ──────────────────────────
// CSVダウンロードページ
const DOWNLOAD_PAGE_URL = 'https://www.crossmall.jp/download/?download_id=0&umId=0';
const SEL_CSV_TYPE = '#csv_type';                         // CSVタイプ選択
const CSV_TYPE_ORDER_DETAIL = '11';                       // 注文詳細
const SEL_PHASE = 'select[name="phase"]';                 // 処理フェーズ
const PHASE_ALL = '-1';                                   // 全て（発送前/発送済み/キャンセル含む）
const SEL_CREATING_SOURCE = 'select[name="creating_source_type"]';  // 生成方法
const CREATING_SOURCE_ALL = '99';                         // 全て（FBA注文を含む。デフォルトは"98"=FBA注文以外）
const SEL_ORDER_DT_ST = '#stserch';                       // 注文日時 開始日
const SEL_ORDER_DT_ED = '#edserch';                       // 注文日時 終了日
const SEL_ORDER_DT_HOUR1 = '#order_dt_hour1';             // 開始時
const SEL_ORDER_DT_MIN1 = '#order_dt_min1';               // 開始分
const SEL_ORDER_DT_HOUR2 = '#order_dt_hour2';             // 終了時
const SEL_ORDER_DT_MIN2 = '#order_dt_min2';               // 終了分
const SEL_CSV_GENERATE = 'input[name="order_down"]';      // CSVファイル生成ボタン
const SEL_COMPONENT_FLG = '#component_flg';               // 注文構成品「構成品商品情報を出力する」

// 過去何日分を取得するか（当日含む）
const LOOKBACK_DAYS = 7;

// ── 出力設定 ──────────────────────────
const OUTPUT_DIR = path.join(__dirname, 'output');
const LOG_DIR = path.join(__dirname, 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });
const RUN_TS = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19); // YYYY-MM-DDTHH-MM-SS
const LOG_FILE = path.join(LOG_DIR, `download_${RUN_TS}.log`);
const logStream = fs.createWriteStream(LOG_FILE, { flags: 'a' });
process.on('exit', () => { try { logStream.end(); } catch (_) {} });

// ── ユーティリティ ──────────────────────────
const log = makeLogger('CrossMall', line => logStream.write(line + '\n'));

async function debugScreenshot(page, name) {
  // タイムスタンプ付きで失敗時の状況を残す（同名上書きで過去の証跡が消えないよう）
  const filePath = path.join(__dirname, `debug_${name}_${RUN_TS}.png`);
  const latestPath = path.join(__dirname, `debug_${name}.png`);
  try {
    await page.screenshot({ path: filePath, fullPage: true });
    await page.screenshot({ path: latestPath, fullPage: true });
    log(`デバッグスクリーンショット保存: ${filePath}`);
  } catch (e) {
    log(`スクリーンショット保存失敗: ${e.message}`);
  }
}

// ── メイン処理 ──────────────────────────
async function main() {
  assertCredentials('[CrossMall] エラー: .env に CROSSMALL_ID と CROSSMALL_PASSWORD を設定してください');

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  log(`開始 (モード: ${HEADED ? 'ヘッデッド' : 'ヘッドレス'})`);

  const browser = await launchBrowser({ headed: HEADED });

  try {
    const context = await createContext(browser, { acceptDownloads: true });

    const page = await createPage(context);

    // ── 1. ログイン ──────────────────────────
    try {
      await doLogin(page, log, {
        start: 'ログインページへ遷移中...',
        beforeFill: 'ログイン情報を入力中...',
      });
    } catch (e) {
      log(`ログイン失敗: ${e.message}`);
      await debugScreenshot(page, 'login_error');
      throw new Error('ログインに失敗しました。');
    }

    // ── 2. CSVダウンロードページへ遷移 ──────────────────────────
    log('CSVダウンロードページへ遷移中...');
    await page.goto(DOWNLOAD_PAGE_URL, { waitUntil: 'load' });
    await sleep(2000);
    log('CSVダウンロードページを開きました');

    // ── 3. 注文詳細を選択 ──────────────────────────
    log('CSVタイプ: 注文詳細を選択中...');
    try {
      await page.selectOption(SEL_CSV_TYPE, CSV_TYPE_ORDER_DETAIL);
      await sleep(2000); // ページの動的更新を待つ
      log('注文詳細を選択しました');
    } catch (e) {
      log(`CSVタイプ選択失敗: ${e.message}`);
      await debugScreenshot(page, 'csv_type_error');
      throw new Error('CSVタイプの選択に失敗しました。');
    }

    // ── 4. 注文日時の期間（過去N日分）と全フェーズを設定 ──────────────────────────
    // 「発送待ち」のみだと、発送済みに移った過去注文が取れないため、全フェーズ×過去N日分で取得する。
    // 分セレクタは 00/15/30/45 の4値しか選べない仕様のため、終了日を「翌日」に+時刻00:00にして
    // 当日23:59までを確実に含める（以前は23:45で切れて15分取りこぼしていた）。
    log(`注文日時の期間を設定: 過去${LOOKBACK_DAYS}日分...`);
    try {
      const now = new Date();
      const start = new Date(now);
      start.setDate(start.getDate() - LOOKBACK_DAYS);
      const endExclusive = new Date(now);
      endExclusive.setDate(endExclusive.getDate() + 1); // 翌日00:00を終端にする
      const fmt = (d) => `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
      const startStr = fmt(start);
      const endStr = fmt(endExclusive);

      await page.fill(SEL_ORDER_DT_ST, startStr);
      await page.fill(SEL_ORDER_DT_ED, endStr);
      try { await page.selectOption(SEL_ORDER_DT_HOUR1, '00'); } catch (_) {}
      try { await page.selectOption(SEL_ORDER_DT_MIN1, '00'); } catch (_) {}
      try { await page.selectOption(SEL_ORDER_DT_HOUR2, '00'); } catch (_) {}
      try { await page.selectOption(SEL_ORDER_DT_MIN2, '00'); } catch (_) {}
      log(`注文日時範囲: ${startStr} 00:00 〜 ${endStr} 00:00 (翌日起点・当日全時刻を含む)`);
    } catch (e) {
      log(`注文日時期間の設定失敗: ${e.message}`);
      await debugScreenshot(page, 'date_range_error');
      throw new Error('注文日時の期間設定に失敗しました。');
    }

    log('処理フェーズ: 全てを選択中...');
    try {
      await page.selectOption(SEL_PHASE, PHASE_ALL);
      await sleep(500);
      log('全フェーズを選択しました');
    } catch (e) {
      log(`フェーズ選択失敗: ${e.message}`);
      await debugScreenshot(page, 'phase_error');
      throw new Error('処理フェーズの選択に失敗しました。');
    }

    log('生成方法: 全て（FBA注文を含む）を選択中...');
    try {
      await page.selectOption(SEL_CREATING_SOURCE, CREATING_SOURCE_ALL);
      await sleep(500);
      log('生成方法=全て を選択しました');
    } catch (e) {
      log(`生成方法の選択失敗: ${e.message}`);
      await debugScreenshot(page, 'creating_source_error');
      throw new Error('生成方法の選択に失敗しました。');
    }

    log('構成品商品情報を出力するにチェック...');
    try {
      // 注文詳細セクション以外にも同名IDが存在するため、可視要素の先頭を選ぶ
      const flg = page.locator(`${SEL_COMPONENT_FLG}:visible`).first();
      await flg.check();
      log('構成品商品情報=ON');
      await debugScreenshot(page, 'before_generate');
    } catch (e) {
      log(`構成品チェックの設定失敗: ${e.message}`);
      await debugScreenshot(page, 'component_flg_error');
      // 構成品チェックが失敗しても処理は継続（従来の親SKU単位のCSVは取れる）
    }

    // ── 5. CSVファイル生成（生成前の履歴スナップショットを取る） ──────────────────────────
    // 注文詳細の onclick 属性一覧を「生成前」に取得し、生成後に増えた分だけをダウンロードする。
    // これをしないと、過去に生成済みの古い CSV をつかんでしまう。
    async function listOrderDetailOnclicks() {
      const links = await page.$$('a[onclick*="download_csv"]');
      const out = [];
      for (const l of links) {
        const oc = await l.getAttribute('onclick');
        if (oc && oc.includes('注文詳細')) out.push(oc);
      }
      return out;
    }

    await page.goto(DOWNLOAD_PAGE_URL, { waitUntil: 'load' });
    await sleep(1500);
    // ダウンロードページ側で再度注文詳細を選んだ直後に生成する形にするため、もう一度選択してから期間/phaseを再設定
    await page.selectOption(SEL_CSV_TYPE, CSV_TYPE_ORDER_DETAIL);
    await sleep(2000);
    const beforeList = await listOrderDetailOnclicks();
    log(`生成前の注文詳細リンク数: ${beforeList.length}`);

    // 期間・phase を再設定（終了日は翌日00:00までで当日23:59を含める）
    const _now2 = new Date();
    const _start2 = new Date(_now2); _start2.setDate(_start2.getDate() - LOOKBACK_DAYS);
    const _endEx = new Date(_now2); _endEx.setDate(_endEx.getDate() + 1);
    const _fmt = (d) => `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`;
    await page.fill(SEL_ORDER_DT_ST, _fmt(_start2));
    await page.fill(SEL_ORDER_DT_ED, _fmt(_endEx));
    try { await page.selectOption(SEL_ORDER_DT_HOUR1, '00'); } catch (_) {}
    try { await page.selectOption(SEL_ORDER_DT_MIN1, '00'); } catch (_) {}
    try { await page.selectOption(SEL_ORDER_DT_HOUR2, '00'); } catch (_) {}
    try { await page.selectOption(SEL_ORDER_DT_MIN2, '00'); } catch (_) {}
    await page.selectOption(SEL_PHASE, PHASE_ALL);
    await page.selectOption(SEL_CREATING_SOURCE, CREATING_SOURCE_ALL);
    try {
      await page.locator(`${SEL_COMPONENT_FLG}:visible`).first().check();
    } catch (_) {}
    await sleep(500);

    log('CSVファイル生成中...');
    try {
      page.on('dialog', async dialog => {
        log(`ダイアログ: ${dialog.message()}`);
        await dialog.accept();
      });

      await page.click(SEL_CSV_GENERATE);
      await sleep(3000);
      log('CSVファイル生成リクエスト送信');
      await debugScreenshot(page, 'after_generate');
    } catch (e) {
      log(`CSVファイル生成失敗: ${e.message}`);
      await debugScreenshot(page, 'generate_error');
      throw new Error('CSVファイル生成に失敗しました。');
    }

    // ── 6. 新しく増えたリンクが出るまでリロードして待つ ──────────────────────────
    log('CSVファイルのダウンロードリンクを待機中（新規生成分が出現するまで）...');
    try {
      let downloaded = false;
      // 最大 60 回 × 約5秒 = 約 5 分待つ（営業時間帯の混雑で CSV 生成が遅延することがあるため）。
      // 途中（半分経過）で新規リンクが出ていなければ、生成ボタンを再クリックして再度キックする。
      const MAX_RETRIES = 60;
      const REGENERATE_AT = 30;
      for (let retry = 0; retry < MAX_RETRIES; retry++) {
        await page.reload({ waitUntil: 'load' });
        await sleep(2500);
        const now = await listOrderDetailOnclicks();
        const newOnes = now.filter(oc => !beforeList.includes(oc));
        if (newOnes.length > 0) {
          // 新規生成分の1つ目をダウンロード
          const targetOnclick = newOnes[0];
          const links = await page.$$('a[onclick*="download_csv"]');
          let targetLink = null;
          for (const l of links) {
            if ((await l.getAttribute('onclick')) === targetOnclick) { targetLink = l; break; }
          }
          if (!targetLink) continue;
          log('新規生成ファイルを発見。ダウンロード開始...');

          const [download] = await Promise.all([
            page.waitForEvent('download', { timeout: 30000 }),
            targetLink.click(),
          ]);

          const suggestedName = download.suggestedFilename();
          // ファイル名はAsia/Tokyoの本日日付で保存（toISOStringはUTCなので使わない）
          // JST 12:00 以前の DL は朝スナップショット → "_morning" サフィックス付き別ファイル
          // （shipping_docs_app が朝の発送待ちリストを 16:00 上書きから守るため。2026-05-27）
          const jst = new Date(Date.now() + 9 * 3600 * 1000);
          const today = jst.toISOString().slice(0, 10);
          const hourJst = jst.getUTCHours(); // jst は UTC を +9h ずらした Date なので getUTCHours が JST 時刻
          const suffix = hourJst < 12 ? '_morning' : '';
          const ext = path.extname(suggestedName) || '.csv';
          const outputPath = path.join(OUTPUT_DIR, `crossmall_orders_${today}${suffix}${ext}`);

          await download.saveAs(outputPath);
          log(`ダウンロード完了: ${outputPath}`);
          log(`元ファイル名: ${suggestedName}`);
          downloaded = true;
          break;
        }
        log(`新規リンク未検出。リトライ ${retry + 1}/${MAX_RETRIES}...`);
        if (retry + 1 === REGENERATE_AT) {
          log('半分経過しても新規リンクが出ないため、CSVファイル生成ボタンを再クリックします。');
          try {
            await page.click(SEL_CSV_GENERATE);
            await sleep(3000);
            await debugScreenshot(page, 'after_regenerate');
          } catch (e) {
            log(`再生成クリック失敗: ${e.message}`);
          }
        }
        await sleep(2500);
      }

      if (!downloaded) {
        await debugScreenshot(page, 'download_not_found');
        throw new Error('新規生成ファイルが見つかりませんでした。');
      }
    } catch (e) {
      if (e.message.includes('新規生成ファイル')) throw e;
      log(`ダウンロード失敗: ${e.message}`);
      await debugScreenshot(page, 'download_error');
      throw new Error('CSVダウンロードに失敗しました。');
    }

    log('全処理完了');

  } finally {
    await browser.close();
    log('ブラウザを閉じました');
  }
}

main().catch((e) => {
  const line = `[CrossMall] 致命的エラー: ${e.message}\n${e.stack || ''}`;
  console.error(line);
  try { logStream.write(line + '\n'); } catch (_) {}
  process.exit(1);
});
