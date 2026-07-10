/**
 * 商品ページ⇔構成品の紐付け（page_components）のアクセサ
 *
 * Crossmall の「セット品情報 CSV」と 1:1 対応。
 * 例: 商品ページ 0001-r SKU 0001-r-1 は構成品 0001 × 1 個。
 *
 * ## 取込ポリシー（SellerTools が SoT）
 * `replaceCsvPageComponents()` は **upsert + 差分検出** 方式。Crossmall 側で行が消えても
 * SellerTools 側からは削除せず、`crossmall_sync_diffs` に `field_name='<deleted>'` で記録するだけ。
 * ユーザーが UI で「削除を承認」or「再 UL で復活」を選んだ時のみ実テーブルが動く。
 *
 * 競合解決の優先順位（要件 1「ベース = SellerTools」に従う）:
 *   - 既存 `source='manual'` 行 → CSV と差異があっても触らない（diff `<manual_vs_csv>` で記録）
 *   - 既存 `source='csv' AND pending_upload=1` 行 → ユーザー編集中なので触らない（diff `<pending_vs_csv>`）
 *   - 既存 `source='csv' AND pending_upload=0` 行 → CSV を反映（通常 upsert）
 *   - 既存に無い CSV 行 → INSERT
 *   - CSV に無い既存 `source='csv'` 行 → 削除せず diff `<deleted>` で記録（核心ガード）
 *
 * change_log は products.replaceCsvProducts と同じく「行単位」で記録する（実際に値が変わった行のみ）。
 */

const { getDb } = require('./index');
const { logChange } = require('./change-log');
const syncLogDb = require('./crossmall-sync-log');

const ALL_COLUMNS = [
  'id', 'classification', 'parent_product_code', 'parent_sku_code',
  'component_product_code', 'component_sku_code', 'quantity',
  'source', 'pending_upload', 'last_synced_at',
  'created_at', 'updated_at',
];

// CSV 取込で「差分あり」とみなすカラム（identity 列・meta 列・運用フラグは除外）
const DIFF_COLUMNS = [
  'classification', 'parent_product_code', 'component_product_code', 'quantity',
];

function nowIso() { return new Date().toISOString(); }

function toRow(src, fallback = {}) {
  const now = nowIso();
  return {
    id:                     src.id                     ?? fallback.id                     ?? null,
    classification:         src.classification         ?? fallback.classification         ?? 'u',
    parent_product_code:    src.parent_product_code    ?? fallback.parent_product_code,
    parent_sku_code:        src.parent_sku_code        ?? fallback.parent_sku_code,
    component_product_code: src.component_product_code ?? fallback.component_product_code,
    component_sku_code:     src.component_sku_code     ?? fallback.component_sku_code,
    quantity:               Number(src.quantity ?? fallback.quantity ?? 1),
    source:                 src.source                 ?? fallback.source                 ?? 'csv',
    pending_upload:         src.pending_upload         ?? fallback.pending_upload         ?? 0,
    last_synced_at:         src.last_synced_at         ?? fallback.last_synced_at         ?? null,
    created_at:             src.created_at             ?? fallback.created_at             ?? now,
    updated_at:             src.updated_at             ?? now,
  };
}

const INSERT_SQL = `INSERT INTO page_components
  (classification, parent_product_code, parent_sku_code,
   component_product_code, component_sku_code, quantity,
   source, pending_upload, last_synced_at, created_at, updated_at)
  VALUES
  (@classification, @parent_product_code, @parent_sku_code,
   @component_product_code, @component_sku_code, @quantity,
   @source, @pending_upload, @last_synced_at, @created_at, @updated_at)`;

const UPDATE_SQL = `UPDATE page_components SET
  classification=@classification,
  parent_product_code=@parent_product_code, parent_sku_code=@parent_sku_code,
  component_product_code=@component_product_code, component_sku_code=@component_sku_code,
  quantity=@quantity,
  source=@source, pending_upload=@pending_upload, last_synced_at=@last_synced_at,
  updated_at=@updated_at
  WHERE id=@id`;

function readAll() {
  return getDb().prepare('SELECT * FROM page_components ORDER BY parent_sku_code, component_sku_code').all();
}

/**
 * 親商品コードごとの構成行数と UL 待ち件数（商品ページ親SKUタブの一覧カウント用）。
 * 全行をクライアントへ送らず DB 側で集計する（行数が増えてもペイロード一定）。
 */
function summarizeByParent() {
  return getDb().prepare(
    `SELECT parent_product_code,
            COUNT(*)                                       AS total,
            SUM(CASE WHEN pending_upload = 1 THEN 1 ELSE 0 END) AS pending
       FROM page_components
      GROUP BY parent_product_code`
  ).all();
}

function getById(id) {
  return getDb().prepare('SELECT * FROM page_components WHERE id = ?').get(id);
}

function getByKeyPair(parentSkuCode, componentSkuCode) {
  return getDb().prepare(
    `SELECT * FROM page_components
     WHERE parent_sku_code = ? AND component_sku_code = ?`
  ).get(parentSkuCode, componentSkuCode);
}

/** 商品ページから中身の構成品を取得 */
function getByParentProductCode(parentProductCode) {
  return getDb().prepare(
    `SELECT * FROM page_components
     WHERE parent_product_code = ?
     ORDER BY parent_sku_code, component_sku_code`
  ).all(parentProductCode);
}

function getByParentSkuCode(parentSkuCode) {
  return getDb().prepare(
    `SELECT * FROM page_components
     WHERE parent_sku_code = ?
     ORDER BY component_sku_code`
  ).all(parentSkuCode);
}

/** 構成品からの逆引き（どの商品ページに使われているか） */
function getUsedBy(componentProductCode) {
  return getDb().prepare(
    `SELECT * FROM page_components
     WHERE component_product_code = ?
     ORDER BY parent_sku_code`
  ).all(componentProductCode);
}

function insertPageComponent(data, session) {
  const db = getDb();
  const row = toRow(data);
  const result = db.prepare(INSERT_SQL).run(row);
  row.id = result.lastInsertRowid;
  logChange(db, 'page_components', String(row.id), 'insert', session, null, row);
  return row;
}

function updatePageComponent(id, patch, session) {
  const db = getDb();
  const before = getById(id);
  if (!before) return null;
  const after = toRow(patch, before);
  after.id = before.id;
  after.created_at = before.created_at;
  db.prepare(UPDATE_SQL).run(after);
  logChange(db, 'page_components', String(id), 'update', session, before, after);
  return after;
}

function deletePageComponent(id, session) {
  const db = getDb();
  const before = getById(id);
  if (!before) return false;
  db.prepare('DELETE FROM page_components WHERE id = ?').run(id);
  logChange(db, 'page_components', String(id), 'delete', session, before, null);
  return true;
}

function entityKey(parentSku, componentSku) {
  // crossmall_sync_diffs.entity_key 規約: page_components は parent_sku_code+component_sku_code の連結
  return `${parentSku ?? ''}|${componentSku ?? ''}`;
}

/**
 * CSV 取込：upsert + 差分検出（SellerTools SoT 方式）。
 *
 * - 既存 manual / pending_upload=1 行は触らず diff に積む
 * - CSV に無い既存 csv 行も削除せず diff に積む（`field_name='<deleted>'`）
 * - その他は通常 upsert
 *
 * @param {Array} csvEntries  parseSetRow の戻り値配列
 * @param {Object} session    change_log 用
 * @param {number?} runId     crossmall_sync_runs.id（あれば diff を recordDiff に書く）
 * @returns {{
 *   total: number, inserted: number, updated: number,
 *   kept_manual: number, kept_pending: number, missing_in_csv: number,
 *   diffCount: number
 * }}
 */
function replaceCsvPageComponents(csvEntries, session, runId) {
  const db = getDb();
  const insertStmt = db.prepare(INSERT_SQL);
  const updateStmt = db.prepare(UPDATE_SQL);
  const syncedAt   = nowIso();

  let inserted = 0, updated = 0;
  let keptManual = 0, keptPending = 0, missingInCsv = 0, diffCount = 0;

  const run = db.transaction(() => {
    const existing = db.prepare('SELECT * FROM page_components').all();
    const existingByKey = new Map(
      existing.map(e => [entityKey(e.parent_sku_code, e.component_sku_code), e])
    );
    const csvKeys = new Set();

    for (const e of csvEntries) {
      const key = entityKey(e.parent_sku_code, e.component_sku_code);
      csvKeys.add(key);
      const prev = existingByKey.get(key);

      if (!prev) {
        // 新規挿入（CSV 起点なので source='csv'）
        const row = toRow({ ...e, source: 'csv', pending_upload: 0, last_synced_at: syncedAt });
        const result = insertStmt.run(row);
        row.id = result.lastInsertRowid;
        logChange(db, 'page_components', String(row.id), 'insert', session, null, row);
        inserted++;
        continue;
      }

      // source='manual' は触らない（手動入力の保護）
      if (prev.source === 'manual') {
        const changedCols = DIFF_COLUMNS.filter(col => (prev[col] ?? null) !== (e[col] ?? null));
        if (changedCols.length && runId) {
          syncLogDb.recordDiff({
            runId,
            entityType:  'page_components',
            entityKey:   key,
            fieldName:   '<manual_vs_csv>',
            localValue:  JSON.stringify({ id: prev.id, ...Object.fromEntries(changedCols.map(c => [c, prev[c]])) }),
            remoteValue: JSON.stringify(Object.fromEntries(changedCols.map(c => [c, e[c]]))),
          });
          diffCount++;
        }
        keptManual++;
        continue;
      }

      // pending_upload=1 はユーザー編集中。CSV が違っていても触らず diff だけ積む
      if (prev.pending_upload === 1) {
        const changedCols = DIFF_COLUMNS.filter(col => (prev[col] ?? null) !== (e[col] ?? null));
        if (changedCols.length && runId) {
          syncLogDb.recordDiff({
            runId,
            entityType:  'page_components',
            entityKey:   key,
            fieldName:   '<pending_vs_csv>',
            localValue:  JSON.stringify({ id: prev.id, ...Object.fromEntries(changedCols.map(c => [c, prev[c]])) }),
            remoteValue: JSON.stringify(Object.fromEntries(changedCols.map(c => [c, e[c]]))),
          });
          diffCount++;
        }
        keptPending++;
        continue;
      }

      // 通常 upsert（source='csv' / pending_upload=0）
      const next = toRow({
        ...e,
        source: 'csv',
        pending_upload: 0,
        last_synced_at: syncedAt,
      }, prev);
      next.id = prev.id;
      next.created_at = prev.created_at;
      const changedCols = DIFF_COLUMNS.filter(col => (prev[col] ?? null) !== (next[col] ?? null));
      updateStmt.run(next);
      if (changedCols.length) {
        logChange(db, 'page_components', String(next.id), 'update', session, prev, next);
        updated++;
        if (runId) {
          for (const col of changedCols) {
            syncLogDb.recordDiff({
              runId,
              entityType:  'page_components',
              entityKey:   key,
              fieldName:   col,
              localValue:  prev[col],
              remoteValue: next[col],
            });
            diffCount++;
          }
        } else {
          diffCount += changedCols.length;
        }
      }
    }

    // CSV に無い既存 csv 行を検出（削除はせず diff だけ積む = SoT 保護の核心）
    for (const old of existing) {
      if (old.source !== 'csv') continue;
      // pending_upload=1 は「再UL待ち（Crossmall へ push 予定）」＝まだ CSV に無いのは想定内。
      // 「Crossmall で削除された」と誤検出して差分にしない（UL 往復が完了するまでの一時的な再発を防止）。
      if (old.pending_upload === 1) continue;
      const key = entityKey(old.parent_sku_code, old.component_sku_code);
      if (csvKeys.has(key)) continue;
      if (runId) {
        syncLogDb.recordDiff({
          runId,
          entityType:  'page_components',
          entityKey:   key,
          fieldName:   '<deleted>',
          localValue:  JSON.stringify({
            id: old.id,
            parent_product_code: old.parent_product_code,
            parent_sku_code: old.parent_sku_code,
            component_product_code: old.component_product_code,
            component_sku_code: old.component_sku_code,
            quantity: old.quantity,
          }),
          remoteValue: null,
        });
      }
      missingInCsv++;
      diffCount++;
    }

    // 当該取込で再検出されなかった pending 差分（＝不一致が解消した行）を自動消去。
    // recordDiff が再検出分の run_id を当該 run に更新済みなので、古い run_id の pending のみ消える。
    if (runId) syncLogDb.clearStalePendingDiffs('page_components', runId);
  });
  run.immediate(); // 読み→書き混在 Tx は IMMEDIATE 必須（DEFERRED の書込昇格は busy_timeout 対象外・db/CLAUDE.md）

  return {
    total: csvEntries.length,
    inserted,
    updated,
    kept_manual: keptManual,
    kept_pending: keptPending,
    missing_in_csv: missingInCsv,
    diffCount,
  };
}

function listPendingUpload() {
  return getDb().prepare(
    `SELECT * FROM page_components WHERE pending_upload = 1
     ORDER BY parent_product_code, parent_sku_code, component_sku_code`
  ).all();
}

/**
 * UL 受付成功時に呼ばれる：指定 id 群を一括で
 * `pending_upload=0 / source='csv' / last_synced_at=now / updated_at=now` に倒す。
 * change_log は行単位で `update` を記録（products UL と整合）。
 */
function markUploadSuccess(ids, session) {
  if (!Array.isArray(ids) || ids.length === 0) return 0;
  const db = getDb();
  const now = nowIso();
  let count = 0;
  const txn = db.transaction(() => {
    const sel = db.prepare('SELECT * FROM page_components WHERE id = ?');
    const upd = db.prepare(`
      UPDATE page_components
         SET pending_upload = 0,
             source = 'csv',
             last_synced_at = ?,
             updated_at = ?
       WHERE id = ?
    `);
    for (const id of ids) {
      const before = sel.get(id);
      if (!before) continue;
      upd.run(now, now, id);
      const after = { ...before, pending_upload: 0, source: 'csv', last_synced_at: now, updated_at: now };
      logChange(db, 'page_components', String(id), 'update', session, before, after);
      count++;
    }
  });
  txn.immediate(); // 読み→書き混在 Tx は IMMEDIATE 必須（DEFERRED の書込昇格は busy_timeout 対象外・db/CLAUDE.md）
  return count;
}

/**
 * 手動 UL 完了確認（mark-done）: pending_upload=1 の全行を 1 トランザクション内で
 * pending_upload=0 / source='csv' / last_synced_at=now / updated_at=now に倒す（原子的スナップショット）。
 * change_log は markUploadSuccess と同様に行単位記録。
 */
function markUploadAllPending(session) {
  const db = getDb();
  const now = nowIso();
  let count = 0;
  const txn = db.transaction(() => {
    const rows = db.prepare('SELECT * FROM page_components WHERE pending_upload = 1').all();
    const upd = db.prepare(
      `UPDATE page_components SET pending_upload = 0, source = 'csv', last_synced_at = ?, updated_at = ? WHERE id = ?`
    );
    for (const before of rows) {
      upd.run(now, now, before.id);
      const after = { ...before, pending_upload: 0, source: 'csv', last_synced_at: now, updated_at: now };
      logChange(db, 'page_components', String(before.id), 'update', session, before, after);
      count++;
    }
  });
  txn.immediate(); // 読み→書き混在 Tx は IMMEDIATE 必須（DEFERRED の書込昇格は busy_timeout 対象外・db/CLAUDE.md）
  return count;
}

module.exports = {
  ALL_COLUMNS,
  DIFF_COLUMNS,
  readAll,
  summarizeByParent,
  getById,
  getByKeyPair,
  getByParentProductCode,
  getByParentSkuCode,
  getUsedBy,
  insertPageComponent,
  updatePageComponent,
  deletePageComponent,
  replaceCsvPageComponents,
  listPendingUpload,
  markUploadSuccess,
  markUploadAllPending,
};
