/**
 * 売上テーブル（sales）のアクセサ
 *
 * - readSales / getSaleById / generateSaleId : 読み取り系
 * - insertSale / updateSale / deleteSale     : 単件書き込み（change_log 自動記録）
 * - replaceCsvEntries                        : CSV 取込用の一括置換（差分のみ change_log 記録）
 *
 * session が null の場合は changed_by_* も null になる（自動取込など）。
 */

const { getDb } = require('./index');
const { logChange } = require('./change-log');

const ALL_COLUMNS = [
  'id','source','date','mall_type','sales','units','order_count',
  'profit','profit_rate','cost','ad_cost','shipping_cost','other_expenses',
  'note','created_at','updated_at',
];

function toRow(src, fallback = {}) {
  const now = new Date().toISOString();
  return {
    id:             src.id ?? fallback.id,
    source:         src.source ?? fallback.source ?? 'manual',
    date:           src.date ?? fallback.date,
    mall_type:      src.mall_type ?? fallback.mall_type,
    sales:          src.sales ?? fallback.sales ?? 0,
    units:          src.units ?? fallback.units ?? 0,
    order_count:    src.order_count ?? fallback.order_count ?? 0,
    profit:         src.profit ?? fallback.profit ?? null,
    profit_rate:    src.profit_rate ?? fallback.profit_rate ?? null,
    cost:           src.cost ?? fallback.cost ?? null,
    ad_cost:        src.ad_cost ?? fallback.ad_cost ?? null,
    shipping_cost:  src.shipping_cost ?? fallback.shipping_cost ?? null,
    other_expenses: src.other_expenses ?? fallback.other_expenses ?? null,
    note:           src.note ?? fallback.note ?? null,
    created_at:     src.created_at ?? fallback.created_at ?? now,
    updated_at:     src.updated_at ?? now,
  };
}

function readSales() {
  return getDb().prepare('SELECT * FROM sales ORDER BY date DESC, id').all();
}

function getSaleById(id) {
  return getDb().prepare('SELECT * FROM sales WHERE id = ?').get(id);
}

function generateSaleId() {
  const row = getDb().prepare(
    `SELECT MAX(CAST(substr(id, 5) AS INTEGER)) AS max_n FROM sales WHERE id LIKE 'SAL-%'`
  ).get();
  const next = (row && row.max_n ? row.max_n : 0) + 1;
  return `SAL-${String(next).padStart(3, '0')}`;
}

const INSERT_SQL = `INSERT INTO sales (${ALL_COLUMNS.join(',')})
  VALUES (${ALL_COLUMNS.map(c => '@' + c).join(',')})`;

const UPDATE_SQL = `UPDATE sales SET
  source=@source, date=@date, mall_type=@mall_type,
  sales=@sales, units=@units, order_count=@order_count,
  profit=@profit, profit_rate=@profit_rate,
  cost=@cost, ad_cost=@ad_cost, shipping_cost=@shipping_cost, other_expenses=@other_expenses,
  note=@note, updated_at=@updated_at
  WHERE id=@id`;

function insertSale(data, session) {
  const db = getDb();
  const id = data.id || generateSaleId();
  const row = toRow({ ...data, id });
  db.prepare(INSERT_SQL).run(row);
  logChange(db, 'sales', id, 'insert', session, null, row);
  return row;
}

function updateSale(id, patch, session) {
  const db = getDb();
  const before = getSaleById(id);
  if (!before) return null;
  const after = toRow(patch, before);
  after.id = before.id;
  after.created_at = before.created_at;
  db.prepare(UPDATE_SQL).run(after);
  logChange(db, 'sales', id, 'update', session, before, after);
  return after;
}

function deleteSale(id, session) {
  const db = getDb();
  const before = getSaleById(id);
  if (!before) return false;
  db.prepare('DELETE FROM sales WHERE id = ?').run(id);
  logChange(db, 'sales', id, 'delete', session, before, null);
  return true;
}

/**
 * CSV 取込：source='csv' のエントリを一括で置き換える。
 * - 新しい CSV 結果にない既存 CSV 行は delete（change_log: delete）
 * - 既存にあれば update（数値が変わった場合のみ change_log: update）
 * - 新規は insert（change_log: insert）
 * - source='manual' は触らない
 */
function replaceCsvEntries(csvEntries, session) {
  const db = getDb();
  const insertStmt = db.prepare(INSERT_SQL);
  const updateStmt = db.prepare(UPDATE_SQL);
  const deleteStmt = db.prepare('DELETE FROM sales WHERE id = ?');

  const run = db.transaction(() => {
    const existing = db.prepare(`SELECT * FROM sales WHERE source='csv'`).all();
    const existingById = new Map(existing.map(e => [e.id, e]));
    const newIds = new Set(csvEntries.map(e => e.id));

    // 旧 CSV のうち、新結果にないものを削除
    for (const old of existing) {
      if (!newIds.has(old.id)) {
        deleteStmt.run(old.id);
        logChange(db, 'sales', old.id, 'delete', session, old, null);
      }
    }

    // 新 CSV を upsert
    for (const e of csvEntries) {
      const prev = existingById.get(e.id);
      if (prev) {
        const next = toRow({ ...e, source: 'csv' }, prev);
        next.id = prev.id;
        next.created_at = prev.created_at;
        const changed =
          prev.sales !== next.sales ||
          prev.units !== next.units ||
          prev.order_count !== next.order_count ||
          prev.cost !== next.cost ||
          prev.date !== next.date ||
          prev.mall_type !== next.mall_type ||
          prev.note !== next.note;
        updateStmt.run(next);
        if (changed) logChange(db, 'sales', next.id, 'update', session, prev, next);
      } else {
        const row = toRow({ ...e, source: 'csv' });
        insertStmt.run(row);
        logChange(db, 'sales', row.id, 'insert', session, null, row);
      }
    }
  });
  // IMMEDIATE 実行: 既定の DEFERRED は Tx 冒頭 SELECT 後の書込昇格が busy_timeout 対象外＝
  // 並行プロセスの書込（worker の job_runs 記録等）と重なると即 "database is locked"
  // （import-orders が maker-market 終了記録と同一秒衝突で 06-13/06-29/07-01 に失敗した実害）
  run.immediate();
}

module.exports = {
  readSales,
  getSaleById,
  generateSaleId,
  insertSale,
  updateSale,
  deleteSale,
  replaceCsvEntries,
};
