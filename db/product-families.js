/**
 * product_families テーブルのアクセサ。
 *
 * Amazon バリエーション（色違いなど）のように page_components では繋がらない SKU を
 * 管理者が手動でグルーピングするためのテーブル。
 *
 * データモデル:
 *   - (sku_code, mall_type) が主キー
 *   - family_id は不透明な文字列。同じ family_id を持つ行が 1 ファミリーを構成
 *   - デフォルト mall_type='Amazon'（当面 Amazon 向け用途のみ）
 *
 * 整合性ルール:
 *   - SKU を別ファミリーへ移動するときは、置換（先に delete → insert）ではなく
 *     update で family_id を書き換える
 *   - ファミリーから外す = 行を削除
 *   - 最後の 1 件になったらファミリー自体が消滅（孤立ファミリーは持たない）
 */

const { getDb } = require('./index');
const { logChange } = require('./change-log');

function makeFamilyId() {
  return 'FAM-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function nowIso() {
  return new Date().toISOString();
}

/** sku がどのファミリーに属するか（属していなければ null） */
function getFamilyIdForSku(sku, mallType = 'Amazon') {
  const row = getDb().prepare(
    `SELECT family_id FROM product_families WHERE sku_code = ? AND mall_type = ?`
  ).get(sku, mallType);
  return row ? row.family_id : null;
}

/** family_id に所属する全 SKU の行 */
function listMembersByFamilyId(familyId, mallType = 'Amazon') {
  return getDb().prepare(
    `SELECT family_id, sku_code, mall_type, note, created_at, updated_at
     FROM product_families
     WHERE family_id = ? AND mall_type = ?
     ORDER BY sku_code`
  ).all(familyId, mallType);
}

/** sku から辿って、同じファミリーの全 SKU コード配列を返す（属していなければ [sku]） */
function listFamilyMembersBySku(sku, mallType = 'Amazon') {
  const fid = getFamilyIdForSku(sku, mallType);
  if (!fid) return [];
  return listMembersByFamilyId(fid, mallType).map(r => r.sku_code);
}

/**
 * 指定 SKU のファミリーを一括設定する（idempotent）。
 * members は「このファミリーに所属すべき SKU の完全な集合」。anchorSku はその中に必ず含める。
 *
 * 動作:
 *   - anchorSku が既にファミリーに属していれば、その family_id を再利用
 *   - 属していなければ新規 family_id を発行
 *   - 同一 family_id の既存メンバーのうち members に含まれない SKU は削除
 *   - members に含まれるが未登録の SKU は追加
 *   - members が anchorSku だけ（= 兄弟なし）なら ファミリー全体を解消（空ファミリーは残さない）
 */
function setFamily(anchorSku, members, mallType = 'Amazon', note = null, session = null) {
  const db = getDb();
  const set = new Set(members.map(s => (s || '').trim()).filter(Boolean));
  set.add(anchorSku);
  const desired = [...set];

  const run = db.transaction(() => {
    let familyId = getFamilyIdForSku(anchorSku, mallType);
    const before = familyId ? listMembersByFamilyId(familyId, mallType) : [];

    // anchor 単独ならファミリー解消
    if (desired.length <= 1) {
      if (familyId) {
        db.prepare(
          `DELETE FROM product_families WHERE family_id = ? AND mall_type = ?`
        ).run(familyId, mallType);
        logChange(db, 'product_families', familyId, 'delete', session,
          { members: before }, null);
      }
      return { family_id: null, members: [] };
    }

    if (!familyId) {
      familyId = makeFamilyId();
    }

    // 他ファミリーに既に属する SKU は、まずそこから外してから新 family_id に移す
    // （複数ファミリー所属は UK 違反になる）
    const currentMembers = listMembersByFamilyId(familyId, mallType).map(r => r.sku_code);
    const currentSet = new Set(currentMembers);
    const desiredSet = new Set(desired);

    // 削除: 既存にあって desired に無いもの
    for (const sku of currentMembers) {
      if (!desiredSet.has(sku)) {
        db.prepare(
          `DELETE FROM product_families WHERE sku_code = ? AND mall_type = ?`
        ).run(sku, mallType);
      }
    }
    // 追加／移動: desired にあって現在 family_id と違うもの
    const now = nowIso();
    const upsert = db.prepare(`
      INSERT INTO product_families (family_id, sku_code, mall_type, note, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(sku_code, mall_type) DO UPDATE SET
        family_id = excluded.family_id,
        note = COALESCE(excluded.note, product_families.note),
        updated_at = excluded.updated_at
    `);
    for (const sku of desired) {
      if (!currentSet.has(sku) ||
          getFamilyIdForSku(sku, mallType) !== familyId) {
        upsert.run(familyId, sku, mallType, note, now, now);
      }
    }

    const after = listMembersByFamilyId(familyId, mallType);
    const action = before.length ? 'update' : 'insert';
    logChange(db, 'product_families', familyId, action, session,
      before.length ? { members: before } : null,
      { members: after }
    );
    return { family_id: familyId, members: after };
  });

  return run();
}

/** sku をファミリーから外す（他メンバーが残れば ファミリーは存続） */
function removeSkuFromFamily(sku, mallType = 'Amazon', session = null) {
  const db = getDb();
  const run = db.transaction(() => {
    const familyId = getFamilyIdForSku(sku, mallType);
    if (!familyId) return { removed: false };
    const before = listMembersByFamilyId(familyId, mallType);
    db.prepare(
      `DELETE FROM product_families WHERE sku_code = ? AND mall_type = ?`
    ).run(sku, mallType);
    const after = listMembersByFamilyId(familyId, mallType);
    // 1 件だけ残った場合も、孤立ファミリーなので削除する
    if (after.length <= 1) {
      db.prepare(
        `DELETE FROM product_families WHERE family_id = ? AND mall_type = ?`
      ).run(familyId, mallType);
      logChange(db, 'product_families', familyId, 'delete', session,
        { members: before }, null);
      return { removed: true, dissolved: true };
    }
    logChange(db, 'product_families', familyId, 'update', session,
      { members: before }, { members: after });
    return { removed: true, dissolved: false };
  });
  return run();
}

module.exports = {
  getFamilyIdForSku,
  listMembersByFamilyId,
  listFamilyMembersBySku,
  setFamily,
  removeSkuFromFamily,
};
