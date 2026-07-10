/**
 * Crossmall 同期ログ（crossmall_sync_runs / crossmall_sync_diffs）のアクセサ
 *
 * - startRun / finishRun / failRun : 取込ランの開始・完了・失敗を記録
 * - recordDiff                     : 取込時に検出した差分を冪等 upsert（同一署名の未解決行があれば更新・無ければ INSERT）
 * - clearStalePendingDiffs         : 当該 run で再検出されなかった未解決差分を一掃（page_components 専用）
 * - listRecentRuns / listPendingDiffs : 画面表示用
 * - resolveDiff                    : ユーザーが「こちらを採用」等を選択した時
 *
 * このテーブル自身は change_log を書かない（運用ログなので監査対象外）。
 */

const { getDb } = require('./index');

function nowIso() { return new Date().toISOString(); }

function startRun({ syncType, triggeredBy }) {
  const db = getDb();
  const result = db.prepare(
    `INSERT INTO crossmall_sync_runs (sync_type, started_at, status, triggered_by)
     VALUES (?, ?, 'running', ?)`
  ).run(syncType, nowIso(), triggeredBy || 'manual');
  return result.lastInsertRowid;
}

function finishRun(runId, { rowCount, diffCount }) {
  getDb().prepare(
    `UPDATE crossmall_sync_runs
     SET finished_at = ?, status = 'success', row_count = ?, diff_count = ?
     WHERE id = ?`
  ).run(nowIso(), rowCount || 0, diffCount || 0, runId);
}

function failRun(runId, errorMessage) {
  getDb().prepare(
    `UPDATE crossmall_sync_runs
     SET finished_at = ?, status = 'failed', error_message = ?
     WHERE id = ?`
  ).run(nowIso(), String(errorMessage).slice(0, 2000), runId);
}

// ── UL（upload）用の状態遷移 ───────────────────────────────
// 受付 → メール判定待ち。csv_filename はメール本文との突合キー。
function markUploadPending(runId, csvFilename, rowCount) {
  getDb().prepare(
    `UPDATE crossmall_sync_runs
     SET status = 'upload_pending', csv_filename = ?, row_count = ?
     WHERE id = ?`
  ).run(csvFilename || null, rowCount || 0, runId);
}

// 完了メール検出 or タイムアウト。finalStatus は 'upload_success' | 'upload_failed' | 'upload_timeout'
function markUploadResult(runId, finalStatus, { emailMessageId, errorMessage } = {}) {
  if (!['upload_success', 'upload_failed', 'upload_timeout'].includes(finalStatus)) {
    throw new Error(`finalStatus must be upload_success|upload_failed|upload_timeout (got ${finalStatus})`);
  }
  getDb().prepare(
    `UPDATE crossmall_sync_runs
     SET status = ?, finished_at = ?, email_message_id = ?, error_message = ?
     WHERE id = ?`
  ).run(
    finalStatus,
    nowIso(),
    emailMessageId || null,
    errorMessage ? String(errorMessage).slice(0, 2000) : null,
    runId,
  );
}

// email-watcher が監視する対象: UL 受付完了後、結果メール未到達の run
function listUploadPending() {
  return getDb().prepare(
    `SELECT * FROM crossmall_sync_runs
     WHERE status = 'upload_pending'
     ORDER BY started_at ASC`
  ).all();
}

/**
 * 楽天/Yahoo 出品 CSV の「同一バッチ（同じ商品の R1〜R4 ステップ群）」の他 run を引く。
 *
 * email-watcher が個別 step のメールを受信した時、その商品の他 step がまだ
 * upload_pending のままなら「最終確定」を遅らせる判定に使う。
 *
 * バッチの判定: その商品の **最新の R1（mallPrefix+'1-<code>-%'）** の started_at を起点に、
 * `[r1_started_at, r1_started_at + batchWindowMinutes]` の範囲を「同一バッチ」とみなす。
 * これにより、過去の失敗バッチ（古い R3 / R4 等）が紛れ込まないようにする。
 *
 * @param {object} opts
 * @param {string} opts.syncType             - 'upload_listing_csv_rakuten' | 'upload_listing_csv_yahoo'
 * @param {string} opts.mallPrefix           - 'r' | 'y' （csv_filename の先頭文字）
 * @param {string} opts.productCode          - 対象商品コード
 * @param {number} [opts.batchWindowMinutes] - 既定 15 分。R1 から最終 step までの最大経過時間
 * @param {number} [opts.excludeRunId]       - 除外する run id（通常は処理中の run）
 */
function findRelatedListingRuns({ syncType, mallPrefix, productCode, batchWindowMinutes = 15, excludeRunId = 0 }) {
  const db = getDb();

  // その商品の最新の R1 (= 同バッチの起点)
  const latestR1 = db.prepare(
    `SELECT started_at FROM crossmall_sync_runs
     WHERE sync_type = ?
       AND csv_filename LIKE ?
     ORDER BY started_at DESC LIMIT 1`
  ).get(syncType, `${mallPrefix}1-${productCode}-%`);
  if (!latestR1) return [];

  const r1Ms = Date.parse(latestR1.started_at);
  if (!Number.isFinite(r1Ms)) return [];
  const fromIso = latestR1.started_at;
  const toIso   = new Date(r1Ms + batchWindowMinutes * 60 * 1000).toISOString();

  return db.prepare(
    `SELECT id, status, csv_filename, started_at, finished_at
     FROM crossmall_sync_runs
     WHERE sync_type = ?
       AND started_at >= ?
       AND started_at <= ?
       AND csv_filename LIKE ?
       AND id != ?
     ORDER BY started_at`
  ).all(syncType, fromIso, toIso, `${mallPrefix}_-${productCode}-%`, excludeRunId);
}

/**
 * 差分を 1 件記録する（冪等 upsert）。
 *
 * 部分ユニーク index `uq_csd_pending_signature`（resolution IS NULL・mig918）を衝突ターゲットに
 * `INSERT ... ON CONFLICT DO UPDATE` で原子化する。同一署名 (entity_type, entity_key, field_name) の
 * 未解決行があれば run_id/値を更新、無ければ INSERT＝**未解決は署名ごと常に最大1行**を DB レベルで保証。
 * これにより毎取込で同じ不一致が毎日新規行として累積するのを防ぐ（再検出は 1 行に集約）。
 * 解決済み行（resolution NOT NULL）は部分 index 対象外なので衝突せず、ユーザーが解決後に再発した
 * 不一致は新しい pending として 1 行記録される。ON CONFLICT のため並行取込でも二重 pending を作らない。
 */
function recordDiff({ runId, entityType, entityKey, fieldName, localValue, remoteValue }) {
  const lv = localValue === null || localValue === undefined ? null : String(localValue);
  const rv = remoteValue === null || remoteValue === undefined ? null : String(remoteValue);
  getDb().prepare(
    `INSERT INTO crossmall_sync_diffs
       (run_id, entity_type, entity_key, field_name, local_value, remote_value)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (entity_type, entity_key, field_name) WHERE resolution IS NULL
     DO UPDATE SET run_id = excluded.run_id, local_value = excluded.local_value, remote_value = excluded.remote_value`
  ).run(runId, entityType, entityKey, fieldName, lv, rv);
}

/**
 * 当該取込で再検出されなかった（＝不一致が解消した）pending 差分を自動削除する。
 *
 * recordDiff は再検出分の run_id を当該 run に更新するため、取り残された古い run_id の pending 行＝
 * もう存在しない不一致のみが消える。entityType でスコープし、他種別・解決済み行・実データには触れない。
 *
 * ★**当該 entityType の「全件を毎回再評価する」取込からのみ呼ぶこと**（= replaceCsvPageComponents のように
 *   存在する全行を CSV と突合する文脈）。一部しか評価しない経路から呼ぶと「未評価ゆえ未検出」の pending を
 *   誤って一掃する。現状の呼び出し元は page_components のフル取込のみ。
 * @returns {number} 削除件数
 */
function clearStalePendingDiffs(entityType, runId) {
  const r = getDb().prepare(
    `DELETE FROM crossmall_sync_diffs
     WHERE entity_type = ? AND resolution IS NULL AND run_id != ?`
  ).run(entityType, runId);
  return r.changes;
}

function listRecentRuns(limit = 20) {
  return getDb().prepare(
    `SELECT * FROM crossmall_sync_runs ORDER BY started_at DESC LIMIT ?`
  ).all(limit);
}

function getRun(runId) {
  return getDb().prepare(`SELECT * FROM crossmall_sync_runs WHERE id = ?`).get(runId);
}

/** 未解決（resolution IS NULL）の差分一覧 */
function listPendingDiffs({ entityType, limit = 500 } = {}) {
  const db = getDb();
  if (entityType) {
    return db.prepare(
      `SELECT * FROM crossmall_sync_diffs
       WHERE resolution IS NULL AND entity_type = ?
       ORDER BY created_at DESC LIMIT ?`
    ).all(entityType, limit);
  }
  return db.prepare(
    `SELECT * FROM crossmall_sync_diffs
     WHERE resolution IS NULL
     ORDER BY created_at DESC LIMIT ?`
  ).all(limit);
}

function countPendingDiffs() {
  return getDb().prepare(
    `SELECT COUNT(*) AS n FROM crossmall_sync_diffs WHERE resolution IS NULL`
  ).get().n;
}

function resolveDiff(diffId, resolution, session) {
  if (!['local_wins', 'remote_wins'].includes(resolution)) {
    throw new Error("resolution must be 'local_wins' or 'remote_wins'");
  }
  getDb().prepare(
    `UPDATE crossmall_sync_diffs
     SET resolution = ?, resolved_by_id = ?, resolved_at = ?
     WHERE id = ?`
  ).run(resolution, session ? session.id : null, nowIso(), diffId);
}

/** id 指定で差分 1 件を取得（resolve route の <deleted> 特例判定に使用）。 */
function getDiff(diffId) {
  return getDb().prepare(`SELECT * FROM crossmall_sync_diffs WHERE id = ?`).get(diffId);
}

module.exports = {
  startRun,
  finishRun,
  failRun,
  markUploadPending,
  markUploadResult,
  listUploadPending,
  findRelatedListingRuns,
  recordDiff,
  clearStalePendingDiffs,
  listRecentRuns,
  getRun,
  listPendingDiffs,
  countPendingDiffs,
  resolveDiff,
  getDiff,
};
