/**
 * change_log テーブルへの書き込みヘルパー。
 *
 * 利用例（フェーズ2以降の API で呼ぶ想定）:
 *   const { logChange } = require('./db/change-log');
 *   logChange(db, 'sales', row.id, 'update', session, beforeRow, afterRow);
 */

function logChange(db, tableName, rowId, action, session, before, after) {
  const stmt = db.prepare(`
    INSERT INTO change_log
      (table_name, row_id, action, changed_by_id, changed_by_name, before_json, after_json, changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    tableName,
    String(rowId),
    action,
    session ? (session.id   || null) : null,
    session ? (session.name || null) : null,
    before ? JSON.stringify(before) : null,
    after  ? JSON.stringify(after)  : null,
    new Date().toISOString()
  );
}

/**
 * change_log を読み出す（商品詳細モーダルの変更履歴セクション用）
 * @param {object} opts
 * @param {string[]} [opts.tables]  対象テーブル名の配列（省略時は全件）
 * @param {string}   [opts.rowId]   特定の row_id で絞り込み（商品コード等）
 * @param {number}   [opts.limit]   取得件数上限（既定 200）
 */
function listRecentChanges({ tables, rowId, limit } = {}) {
  const db = require('./index').getDb();
  const lim = Math.max(1, Math.min(1000, Number(limit) || 200));
  const conds = [];
  const args = [];
  if (tables && tables.length) {
    conds.push(`table_name IN (${tables.map(() => '?').join(',')})`);
    args.push(...tables);
  }
  if (rowId) {
    conds.push(`row_id = ?`);
    args.push(String(rowId));
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  return db.prepare(
    `SELECT id, table_name, row_id, action, changed_by_id, changed_by_name,
            before_json, after_json, changed_at
     FROM change_log
     ${where}
     ORDER BY id DESC
     LIMIT ?`
  ).all(...args, lim);
}

module.exports = { logChange, listRecentChanges };
