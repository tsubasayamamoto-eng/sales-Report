/**
 * Crossmall Playwright スクリプト共通ヘルパ（教材版）。
 *
 * 利用元: download.js（受注CSV） / download-products.js（商品マスターCSV）。
 *
 * ここに置くのは 2 本で実装が同一の処理のみ:
 *   - .env 読込（このフォルダの .env）と BASE_URL / LOGIN_ID / LOGIN_PASSWORD の解決
 *   - assertCredentials(): 認証情報欠落時の console.error + process.exit(1) ガード
 *   - doLogin(): ログインフォーム操作（waitForSelector 付きの防御的実装）
 *   - launchBrowser() / createContext() / createPage(): ブラウザ生成 factory
 *   - makeLogger() / sleep() / todayJst() / compactTimestamp()
 *
 * スクリプト固有のロジック（CSV 生成・ダウンロード待機・結果判定・dialog ハンドラ・
 * 各画面のセレクタ操作）は各スクリプト側に残す。
 *
 * ── 教材版メモ ──
 * 元の seller-tools-v2 には「Crossmall 同時ログイン排他ロック」（worker cron・Next 経由 spawn・
 * 手動実行が同時にログインするとセッションが無効化されるためのプロセス横断ファイルロック）が
 * あったが、教材版は常駐 worker を持たずコマンドを1本ずつ手で叩く運用なので削除した。
 * ⚠️ そのため DL スクリプトを同時に2本走らせない（順に実行する）こと。
 */

const path = require('path');
const { chromium } = require('playwright');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const BASE_URL = process.env.CROSSMALL_URL || 'https://www.crossmall.jp/';
const LOGIN_ID = process.env.CROSSMALL_ID;
const LOGIN_PASSWORD = process.env.CROSSMALL_PASSWORD;

// ログインフォーム（password の name 属性は毎回ランダム生成されるため type 指定）
const SEL_LOGIN_ID = 'input#mail';
const SEL_LOGIN_PASSWORD = 'input[type="password"]';
const SEL_LOGIN_SUBMIT = 'input[name="commit"]';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** LOGIN_ID / LOGIN_PASSWORD 欠落時に errorMessage を出して exit(1) する。 */
function assertCredentials(errorMessage) {
  if (!LOGIN_ID || !LOGIN_PASSWORD) {
    console.error(errorMessage);
    process.exit(1);
  }
}

/**
 * `[prefix] HH:MM:SS msg` 形式のロガーを作る。
 * sink を渡すと同じ行を追加で受け取る（download.js のログファイル tee 用。例外は握り潰す）。
 */
function makeLogger(prefix, sink) {
  return function log(msg) {
    const line = `[${prefix}] ${new Date().toLocaleTimeString('ja-JP')} ${msg}`;
    console.log(line);
    if (sink) {
      try { sink(line); } catch (_) {}
    }
  };
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/** JST の本日日付 YYYY-MM-DD */
function todayJst() {
  const jst = new Date(Date.now() + 9 * 3600 * 1000);
  return jst.toISOString().slice(0, 10);
}

/** ファイル名用タイムスタンプ YYYYMMDDHHMMSS（UTC 基準） */
function compactTimestamp() {
  return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

/**
 * Crossmall ログイン。messages.start / messages.beforeFill で各スクリプト従来のログ文言を維持する。
 * fill 前に waitForSelector でログインフォーム出現を明示確認する防御的実装。
 */
async function doLogin(page, log, messages = {}) {
  if (messages.start) log(messages.start);
  await page.goto(BASE_URL, { waitUntil: 'load' });
  await sleep(1000);
  if (messages.beforeFill) log(messages.beforeFill);
  await page.waitForSelector(SEL_LOGIN_ID, { timeout: 10000 });
  await page.fill(SEL_LOGIN_ID, LOGIN_ID);
  await page.fill(SEL_LOGIN_PASSWORD, LOGIN_PASSWORD);
  await sleep(500);
  await page.click(SEL_LOGIN_SUBMIT);
  await page.waitForLoadState('load');
  await sleep(2000);
  log('ログイン完了');
}

/** 共通の chromium.launch 設定 */
async function launchBrowser({ headed = false } = {}) {
  return chromium.launch({
    headless: !headed,
    args: ['--no-sandbox', '--disable-gpu', '--lang=ja-JP'],
  });
}

/**
 * 共通の context 設定（ja-JP / Asia/Tokyo / 固定 UA / webdriver 偽装）。
 * DL 系のみ acceptDownloads: true を渡す。
 */
async function createContext(browser, { acceptDownloads = false } = {}) {
  const context = await browser.newContext({
    ...(acceptDownloads ? { acceptDownloads: true } : {}),
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    userAgent: USER_AGENT,
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  return context;
}

/** newPage + setDefaultTimeout(30000)（dialog ハンドラは各スクリプト側で登録） */
async function createPage(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  return page;
}

module.exports = {
  BASE_URL,
  LOGIN_ID,
  LOGIN_PASSWORD,
  SEL_LOGIN_ID,
  SEL_LOGIN_PASSWORD,
  SEL_LOGIN_SUBMIT,
  USER_AGENT,
  assertCredentials,
  makeLogger,
  sleep,
  todayJst,
  compactTimestamp,
  doLogin,
  launchBrowser,
  createContext,
  createPage,
};
