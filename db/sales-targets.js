/**
 * 売上目標（sales_targets）のアクセサ
 * PK: (year_month, mall_type)、UPSERT 運用。
 * 書き込みは change_log に記録する。
 */

const { getDb } = require('./index');
const { logChange } = require('./change-log');

function readTargetsByMonth(ym) {
  const rows = getDb().prepare(
    'SELECT year_month, mall_type, target_sales, updated_at FROM sales_targets WHERE year_month = ?'
  ).all(ym);
  const byMall = {};
  for (const r of rows) byMall[r.mall_type] = r.target_sales;
  return byMall;
}

function getTarget(ym, mall) {
  return getDb().prepare(
    'SELECT * FROM sales_targets WHERE year_month = ? AND mall_type = ?'
  ).get(ym, mall);
}

function upsertTarget(ym, mall, targetSales, session) {
  const db = getDb();
  const before = getTarget(ym, mall);
  const now = new Date().toISOString();
  const row = { year_month: ym, mall_type: mall, target_sales: Math.max(0, Math.round(Number(targetSales) || 0)), updated_at: now };
  db.prepare(`
    INSERT INTO sales_targets (year_month, mall_type, target_sales, updated_at)
    VALUES (@year_month, @mall_type, @target_sales, @updated_at)
    ON CONFLICT(year_month, mall_type) DO UPDATE SET
      target_sales = excluded.target_sales,
      updated_at   = excluded.updated_at
  `).run(row);
  logChange(db, 'sales_targets', `${ym}:${mall}`, before ? 'update' : 'insert', session, before, row);
  return row;
}

function deleteTarget(ym, mall, session) {
  const db = getDb();
  const before = getTarget(ym, mall);
  if (!before) return false;
  db.prepare('DELETE FROM sales_targets WHERE year_month = ? AND mall_type = ?').run(ym, mall);
  logChange(db, 'sales_targets', `${ym}:${mall}`, 'delete', session, before, null);
  return true;
}

module.exports = { readTargetsByMonth, getTarget, upsertTarget, deleteTarget };
