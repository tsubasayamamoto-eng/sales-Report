/**
 * Crossmall 商品マスター（products）のアクセサ
 *
 * 統合テーブル:
 *   kind='component' = 構成品（仕入単品マスター）
 *   kind='page'      = 商品ページ（販売ページ）
 *
 * 単件 CRUD は行単位 change_log 連動。
 * CSV 取込は kind ごとに replaceCsvProducts() で一括置換し、差分のみ change_log 記録。
 * 取込スキャンでの diff は db/crossmall-sync-log.js 側で別途記録する（このファイルは純粋な UPSERT に集中）。
 */

const { getDb } = require('./index');
const { logChange } = require('./change-log');
const syncLogDb = require('./crossmall-sync-log');

const ALL_COLUMNS = [
  'product_code', 'kind', 'product_name',
  'attr_group_1', 'attr_group_2',
  'main_category_1', 'main_category_2', 'main_category_3',
  'sub_category_1', 'sub_category_2', 'sub_category_3',
  'list_price_excl_tax', 'list_price_incl_tax',
  'sales_price_excl_tax', 'sales_price_incl_tax',
  'purchase_price_excl_tax', 'purchase_price_incl_tax',
  'cost',
  'tax_code', 'tax_name', 'reduced_tax_category',
  'shipping_code', 'shipping_name',
  'stock_mgmt_code', 'stock_mgmt_name',
  'stock_reflect_initial',
  'stock_pattern_code', 'stock_pattern_name',
  'supplier_code', 'maker_product_code',
  'remarks', 'shelf_location', 'item_type', 'classification',
  'mail_delivery', 'mail_bundleable_count',
  'supplier_name_1', 'supplier_name_2',
  'last_order_date',
  'crossmall_created_at', 'crossmall_updated_at',
  'total_stock',
  'source', 'pending_upload', 'last_synced_at', 'note',
  'reference_url',                                        // SellerTools 独自: 楽天/Amazon 等の元商品 URL（構成品 AI 草案時に使用）
  'point_rebate_rate',                                    // SellerTools 独自: 仕入時の想定ポイント還元率(%)。実質原価=cost*(100-rate)/100。広告効果測定/AI自動運用のみで使用（会計原価は据え置き）
  'discontinued',                                         // SellerTools 独自: 仕入終了フラグ(1=もう仕入れない・構成品一覧で既定非表示)。Crossmall には無い列＝同期対象外
  'created_at', 'updated_at',
];

// CSV 取込時に「差分あり」とみなすカラム（meta 系と note/source/pending_upload/reference_url/point_rebate_rate/discontinued は除外）
// point_rebate_rate / discontinued は Crossmall CSV に存在しない SellerTools 専用列＝取込で偽の競合を作らず、
// toRow の fallback(prev) でローカル値が保持される（reference_url と同扱い）。
const DIFF_COLUMNS = ALL_COLUMNS.filter(c => ![
  'product_code', 'kind', 'source', 'pending_upload', 'last_synced_at',
  'note', 'reference_url', 'point_rebate_rate', 'discontinued', 'created_at', 'updated_at',
].includes(c));

// 自動変動値（在庫・Crossmall 側メタ・発注日）。常に Crossmall を正として上書きし、
// 差分（＝人に判断を求める競合）には絶対に積まない。在庫は毎晩ずれるため必須の除外。
const VOLATILE_COLUMNS = [
  'total_stock', 'last_order_date', 'crossmall_created_at', 'crossmall_updated_at',
];

// 人が SellerTools 側で編集し UL する項目（＝真の競合になり得るカラム）。
// VOLATILE（自動変動値）と classification（UL 行頭の区分マーカー＝UL 時に CLI フラグで上書きされる
// 制御列でデータではない）は除外する。
const CONFLICT_COLUMNS = DIFF_COLUMNS.filter(c => !VOLATILE_COLUMNS.includes(c) && c !== 'classification');

// remote_wins 解決で remote_value(文字列) を書き戻す際に数値へ戻すカラム（resolve route が参照）。
const NUMERIC_COLUMNS = [
  'list_price_excl_tax', 'list_price_incl_tax',
  'sales_price_excl_tax', 'sales_price_incl_tax',
  'purchase_price_excl_tax', 'purchase_price_incl_tax',
  'cost', 'mail_bundleable_count', 'total_stock',
];

function nowIso() { return new Date().toISOString(); }

function toRow(src, fallback = {}) {
  const now = nowIso();
  const row = {};
  for (const col of ALL_COLUMNS) {
    row[col] = src[col] ?? fallback[col] ?? null;
  }
  row.source         = src.source         ?? fallback.source         ?? 'csv';
  row.pending_upload = src.pending_upload ?? fallback.pending_upload ?? 0;
  // classification は UL 行頭の区分列そのもの（'u'=更新／'d'=削除）。
  // UL 時は upload-products.js が CLI フラグで上書きするため DB 値は実質読まれないが、
  // CSV 無し新規作成で null のまま入らないよう 'u' を既定にしておく
  row.classification = src.classification ?? fallback.classification ?? 'u';
  // 送料区分は新規作成時のみ '2'/'送料込' を既定値（既存行は src/fallback 側が優先されるので破壊しない）
  row.shipping_code  = src.shipping_code  ?? fallback.shipping_code  ?? '2';
  row.shipping_name  = src.shipping_name  ?? fallback.shipping_name  ?? '送料込';
  // Crossmall UL 必須列（構成品作成 UI では入力欄が無いため DB 側で既定値を当てる）。
  // 値は実データの最頻値から決めた既定値。既存行は破壊せず新規のみ既定値が入る
  row.cost                  = src.cost                  ?? fallback.cost                  ?? 0;
  row.tax_code              = src.tax_code              ?? fallback.tax_code              ?? '2';
  row.tax_name              = src.tax_name              ?? fallback.tax_name              ?? '税込';
  row.reduced_tax_category  = src.reduced_tax_category  ?? fallback.reduced_tax_category  ?? '対象外';
  row.stock_mgmt_code       = src.stock_mgmt_code       ?? fallback.stock_mgmt_code       ?? '1';
  row.stock_mgmt_name       = src.stock_mgmt_name       ?? fallback.stock_mgmt_name       ?? 'する';
  row.stock_reflect_initial = src.stock_reflect_initial ?? fallback.stock_reflect_initial ?? 'しない';
  row.mail_delivery         = src.mail_delivery         ?? fallback.mail_delivery         ?? '非対象';
  // SellerTools 専用フラグ。新規は 0 既定（migration の DEFAULT 0 は既存行のみ・INSERT は全列 bind のため明示）
  row.discontinued          = src.discontinued          ?? fallback.discontinued          ?? 0;
  row.created_at     = src.created_at     ?? fallback.created_at     ?? now;
  row.updated_at     = src.updated_at     ?? now;
  return row;
}

function readProducts(kind) {
  const db = getDb();
  if (kind) {
    return db.prepare('SELECT * FROM products WHERE kind = ? ORDER BY product_code').all(kind);
  }
  return db.prepare('SELECT * FROM products ORDER BY kind, product_code').all();
}

function getProduct(productCode) {
  return getDb().prepare('SELECT * FROM products WHERE product_code = ?').get(productCode);
}

/**
 * 商品コード → 商品名の軽量ルックアップ（1列のみ・広告評価の表示名解決用）。
 * 楽天RPP の商品管理番号は products.product_code と一致するため、これで広告提案に
 * 「商品コードだけ」でなく商品名を出せる。未登録コードは null。
 */
function getProductName(productCode) {
  if (!productCode) return null;
  const row = getDb().prepare('SELECT product_name FROM products WHERE product_code = ?').get(String(productCode));
  return row && row.product_name ? row.product_name : null;
}

const INSERT_SQL = `INSERT INTO products (${ALL_COLUMNS.join(',')})
  VALUES (${ALL_COLUMNS.map(c => '@' + c).join(',')})`;

const UPDATE_SQL = `UPDATE products SET ${
  ALL_COLUMNS.filter(c => c !== 'product_code' && c !== 'created_at')
    .map(c => `${c}=@${c}`).join(', ')
} WHERE product_code = @product_code`;

function insertProduct(data, session) {
  const db = getDb();
  if (!data.product_code) throw new Error('product_code is required');
  if (!data.kind || !['component', 'page'].includes(data.kind)) {
    throw new Error("kind must be 'component' or 'page'");
  }
  const row = toRow(data);
  db.prepare(INSERT_SQL).run(row);
  logChange(db, 'products', row.product_code, 'insert', session, null, row);
  return row;
}

function updateProduct(productCode, patch, session) {
  const db = getDb();
  const before = getProduct(productCode);
  if (!before) return null;
  const after = toRow(patch, before);
  after.product_code = before.product_code;
  after.kind         = before.kind;
  after.created_at   = before.created_at;
  db.prepare(UPDATE_SQL).run(after);
  logChange(db, 'products', productCode, 'update', session, before, after);
  return after;
}

function deleteProduct(productCode, session) {
  const db = getDb();
  const before = getProduct(productCode);
  if (!before) return false;
  db.prepare('DELETE FROM products WHERE product_code = ?').run(productCode);
  logChange(db, 'products', productCode, 'delete', session, before, null);
  return true;
}

/**
 * CSV 取込：指定 kind × source='csv' のエントリを一括で置き換える。
 * - 新 CSV に無い既存 csv 行は delete
 * - 既存にあれば update（DIFF_COLUMNS のいずれかが変わった時のみ change_log 記録）
 * - 同 kind 既存に無い場合、反対 kind の csv 行があれば **kind 切替 update**（Crossmall のマーク 1 ON/OFF 後付け対応）
 * - 反対 kind の source='manual' 行は kind 切替しない（警告ログ）
 * - 完全な新規は insert
 * - 同じ kind でも source='manual' の行は触らない
 *
 * 差分（crossmall_sync_diffs）は「真の競合のみ」記録する（2026-06-16〜）:
 * - pending_upload=1（ローカル未送信編集あり）の行で、CONFLICT_COLUMNS（＝人が編集する項目）が
 *   Crossmall 値とぶつかった時だけ記録。この行は人が編集した項目を **上書きしない**（ローカル保持）
 *   ＝次の UL で編集が正しく送られる。在庫など VOLATILE_COLUMNS は常に Crossmall で強制上書きし差分にしない。
 * - pending_upload=0（編集なし・大多数）の行は Crossmall を全面採用して黙って取り込む（差分ゼロ）。
 *   Crossmall 由来の変更は従来どおり change_log で追える。
 * 新規 insert / delete・kind 切替は構造変化なので差分には積まない（件数のみ）。
 */
function replaceCsvProducts(kind, csvEntries, session, runId) {
  if (!['component', 'page'].includes(kind)) {
    throw new Error("kind must be 'component' or 'page'");
  }
  const db = getDb();
  const insertStmt = db.prepare(INSERT_SQL);
  const updateStmt = db.prepare(UPDATE_SQL);
  const deleteStmt = db.prepare('DELETE FROM products WHERE product_code = ?');
  const getByCodeStmt = db.prepare('SELECT * FROM products WHERE product_code = ?');
  const syncedAt   = nowIso();

  let inserted = 0, updated = 0, deleted = 0, diffCount = 0, kindSwitched = 0;

  const run = db.transaction(() => {
    const existing = db.prepare(
      `SELECT * FROM products WHERE kind = ? AND source = 'csv'`
    ).all(kind);
    const existingByCode = new Map(existing.map(e => [e.product_code, e]));
    const newCodes = new Set(csvEntries.map(e => e.product_code));

    for (const old of existing) {
      if (!newCodes.has(old.product_code)) {
        deleteStmt.run(old.product_code);
        logChange(db, 'products', old.product_code, 'delete', session, old, null);
        deleted++;
      }
    }

    for (const e of csvEntries) {
      const prev = existingByCode.get(e.product_code);
      if (prev) {
        // remote = Crossmall から来た値（全カラム）。
        const remote = toRow({ ...e, kind, source: 'csv', last_synced_at: syncedAt }, prev);
        remote.product_code = prev.product_code;
        remote.kind         = prev.kind;
        remote.created_at   = prev.created_at;

        let next;
        let conflictCols = [];
        if (prev.pending_upload === 1) {
          // ローカル未送信編集あり: 人が編集する項目はローカル保持、VOLATILE（在庫等）だけ Crossmall で強制上書き。
          next = { ...remote };
          for (const col of CONFLICT_COLUMNS) next[col] = prev[col] ?? null;
          next.pending_upload = 1; // 編集は未送信のまま維持
          // 競合 = 人が編集する項目で、ローカル値 ≠ Crossmall が送ってきた値（生の CSV 値 e）。
          // toRow が当てる既定値ではなく e で比較する＝既定値注入による偽の競合を防ぐ。
          conflictCols = CONFLICT_COLUMNS.filter(col => (prev[col] ?? null) !== (e[col] ?? null));
        } else {
          // 編集なし: Crossmall を全面採用（差分は積まない）。
          next = remote;
        }

        const changedCols = DIFF_COLUMNS.filter(col => (prev[col] ?? null) !== (next[col] ?? null));
        updateStmt.run(next);
        if (changedCols.length) {
          logChange(db, 'products', next.product_code, 'update', session, prev, next);
          updated++;
        }
        if (conflictCols.length && runId != null) {
          for (const col of conflictCols) {
            syncLogDb.recordDiff({
              runId,
              entityType: 'products',
              entityKey:  next.product_code,
              fieldName:  col,
              localValue:  prev[col],
              remoteValue: e[col],
            });
            diffCount++;
          }
        }
        continue;
      }

      // 同 kind に既存無し → 反対 kind を含めて全件チェック（Crossmall マーク 1 切替後付け対応）
      const oppositePrev = getByCodeStmt.get(e.product_code);
      if (oppositePrev) {
        if (oppositePrev.source === 'manual') {
          const sameKind = oppositePrev.kind === kind;
          console.warn(`[replaceCsvProducts] skip ${sameKind ? 'update' : 'kind switch'}: ${e.product_code} is manual (existing kind=${oppositePrev.kind}, CSV kind=${kind})`);
          continue;
        }
        // 反対 kind の csv 行 → kind 切替 update（PK 衝突回避）
        const next = toRow({ ...e, kind, source: 'csv', last_synced_at: syncedAt }, oppositePrev);
        next.product_code = oppositePrev.product_code;
        next.kind         = kind;
        next.created_at   = oppositePrev.created_at;
        updateStmt.run(next);
        logChange(db, 'products', next.product_code, 'update', session, oppositePrev, next);
        updated++;
        kindSwitched++;
        // kind 切替は Crossmall 由来の構造変化（マーク 1 ON/OFF）であり人の競合ではないため差分には積まない。
        continue;
      }

      // 完全新規 → insert
      const row = toRow({ ...e, kind, source: 'csv', last_synced_at: syncedAt });
      insertStmt.run(row);
      logChange(db, 'products', row.product_code, 'insert', session, null, row);
      inserted++;
    }
  });
  run.immediate(); // 読み→書き混在 Tx は IMMEDIATE 必須（DEFERRED の書込昇格は busy_timeout 対象外・db/CLAUDE.md）
  return { total: csvEntries.length, inserted, updated, deleted, diffCount, kindSwitched };
}

function markPendingUpload(productCode, pending, session) {
  return updateProduct(productCode, { pending_upload: pending ? 1 : 0 }, session);
}

/**
 * point_rebate_rate の NULL 化（還元率クリア）専用。
 * toRow 型 upsert は `src[col] ?? fallback[col]` のため patch に null を渡しても列をクリアできない
 * （db/CLAUDE.md 既知の罠・product-pages の clearPendingHtmlUpload と同パターン）。
 * SellerTools 専用列のため pending_upload は立てない（Crossmall UL 対象外）。
 */
function clearPointRebateRate(productCode, session) {
  const db = getDb();
  const before = getProduct(productCode);
  if (!before) return null;
  if (before.point_rebate_rate == null) return before; // 既に未設定＝change_log を汚さない
  const now = nowIso();
  db.prepare('UPDATE products SET point_rebate_rate = NULL, updated_at = ? WHERE product_code = ?').run(now, productCode);
  const after = { ...before, point_rebate_rate: null, updated_at: now };
  logChange(db, 'products', productCode, 'update', session, before, after);
  return after;
}

/**
 * 棚番一括更新: orderedCodes の並び順に従って shelf_location を 0001 連番で上書きする。
 * - 既存値と一致する行はスキップ（change_log を汚さない）
 * - 変更行は pending_upload=1 を立てる（次回 Crossmall UL で同期）
 * - 単一トランザクション内で全件処理
 * - DB に存在しない product_code は黙ってスキップ（呼び出し側で件数差を検知済みの前提）
 */
function bulkUpdateShelfLocations(orderedCodes, session) {
  const db = getDb();
  const updateStmt = db.prepare(UPDATE_SQL);
  let updated = 0;
  let skipped = 0;
  const run = db.transaction(() => {
    for (let i = 0; i < orderedCodes.length; i++) {
      const code = orderedCodes[i];
      const newShelf = String(i + 1).padStart(4, '0');
      const before = getProduct(code);
      if (!before) continue;
      if ((before.shelf_location || '') === newShelf) { skipped++; continue; }
      const after = toRow({ shelf_location: newShelf, pending_upload: 1 }, before);
      after.product_code = before.product_code;
      after.kind         = before.kind;
      after.created_at   = before.created_at;
      updateStmt.run(after);
      logChange(db, 'products', code, 'update', session, before, after);
      updated++;
    }
  });
  run.immediate(); // 読み→書き混在 Tx は IMMEDIATE 必須（DEFERRED の書込昇格は busy_timeout 対象外・db/CLAUDE.md）
  return { updated, skipped, total: orderedCodes.length };
}

function listPendingUpload(kind) {
  const db = getDb();
  if (kind) {
    return db.prepare(
      `SELECT * FROM products WHERE pending_upload = 1 AND kind = ? ORDER BY product_code`
    ).all(kind);
  }
  return db.prepare(
    `SELECT * FROM products WHERE pending_upload = 1 ORDER BY kind, product_code`
  ).all();
}

/**
 * 手動 UL 完了確認（mark-done）: pending_upload=1 の全行を 1 トランザクション内で
 * pending_upload=0 / source='csv' / last_synced_at=now / updated_at=now に倒す
 * （SELECT も UPDATE も同一 txn＝原子的スナップショット。別プロセスの割込みでの取り漏れ/取り過ぎを防ぐ）。
 * 行単位 change_log を記録（生 SQL 一括更新だと「UL したのに変更履歴に残らない」問題が出るため）。
 */
function markUploadAllPending(session) {
  const db = getDb();
  const now = new Date().toISOString();
  let count = 0;
  const txn = db.transaction(() => {
    const rows = db.prepare('SELECT * FROM products WHERE pending_upload = 1').all();
    const upd = db.prepare(
      `UPDATE products SET pending_upload = 0, source = 'csv', last_synced_at = ?, updated_at = ? WHERE product_code = ?`
    );
    for (const before of rows) {
      upd.run(now, now, before.product_code);
      const after = { ...before, pending_upload: 0, source: 'csv', last_synced_at: now, updated_at: now };
      logChange(db, 'products', String(before.product_code), 'update', session, before, after);
      count++;
    }
  });
  txn.immediate(); // 読み→書き混在 Tx は IMMEDIATE 必須（DEFERRED の書込昇格は busy_timeout 対象外・db/CLAUDE.md）
  return count;
}

module.exports = {
  ALL_COLUMNS,
  DIFF_COLUMNS,
  VOLATILE_COLUMNS,
  CONFLICT_COLUMNS,
  NUMERIC_COLUMNS,
  readProducts,
  getProduct,
  getProductName,
  insertProduct,
  updateProduct,
  deleteProduct,
  replaceCsvProducts,
  markPendingUpload,
  clearPointRebateRate,
  listPendingUpload,
  markUploadAllPending,
  bulkUpdateShelfLocations,
};
