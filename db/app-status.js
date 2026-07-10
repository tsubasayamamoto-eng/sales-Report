/**
 * app_status テーブルアクセサ
 */

const { getDb } = require('./index');
const { logChange } = require('./change-log');

function rowToApp(r) {
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    href: r.href,
    icon: r.icon,
    iconColor: r.icon_color,
    tag: r.tag,
    tagClass: r.tag_class,
    desc: r.desc,
    category: r.category,
    status: r.status,
    // 新リポ固有: 900_app_status_residency.sql で追加。旧リポ DB には無いので legacy フォールバック。
    residency: r.residency ?? 'legacy',
  };
}

function appToRow(a, sortOrder) {
  return {
    id: a.id,
    name: a.name,
    href: a.href,
    icon: a.icon ?? null,
    icon_color: a.iconColor ?? null,
    tag: a.tag ?? null,
    tag_class: a.tagClass ?? null,
    desc: a.desc ?? null,
    category: a.category ?? null,
    status: a.status,
    sort_order: sortOrder,
  };
}

function readAppStatus() {
  return getDb().prepare('SELECT * FROM app_status ORDER BY sort_order ASC').all().map(rowToApp);
}

function getApp(id) {
  return rowToApp(getDb().prepare('SELECT * FROM app_status WHERE id = ?').get(id));
}

function insertApp(a, sortOrder, session) {
  const db = getDb();
  const row = appToRow(a, sortOrder);
  db.prepare(
    'INSERT INTO app_status (id, name, href, icon, icon_color, tag, tag_class, desc, category, status, sort_order) VALUES (@id, @name, @href, @icon, @icon_color, @tag, @tag_class, @desc, @category, @status, @sort_order)'
  ).run(row);
  logChange(db, 'app_status', row.id, 'insert', session, null, row);
  return rowToApp(row);
}

function updateApp(id, patch, session) {
  const db = getDb();
  const before = getApp(id);
  if (!before) return null;
  const after = { ...before, ...patch };
  const row = appToRow(after, null);
  db.prepare(
    'UPDATE app_status SET name=@name, href=@href, icon=@icon, icon_color=@icon_color, tag=@tag, tag_class=@tag_class, desc=@desc, category=@category, status=@status WHERE id=@id'
  ).run(row);
  if (session) logChange(db, 'app_status', id, 'update', session, appToRow(before, null), row);
  return getApp(id);
}

function reorderApps(orderedIds, session) {
  const db = getDb();
  const tx = db.transaction(() => {
    orderedIds.forEach((id, idx) => {
      db.prepare('UPDATE app_status SET sort_order = ? WHERE id = ?').run(idx, id);
    });
  });
  tx();
  if (session) logChange(db, 'app_status', '*', 'update', session, null, { order: orderedIds });
  return readAppStatus();
}

// 新リポ固有: アプリの移行状態 (legacy/migrated) を切り替える。
function setResidency(id, residency, session) {
  const db = getDb();
  const before = getApp(id);
  if (!before) return null;
  db.prepare('UPDATE app_status SET residency = ? WHERE id = ?').run(residency, id);
  if (session) logChange(db, 'app_status', id, 'update', session, { residency: before.residency }, { residency });
  return getApp(id);
}

module.exports = { readAppStatus, getApp, insertApp, updateApp, reorderApps, setResidency };
