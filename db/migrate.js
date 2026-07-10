/**
 * マイグレーション適用
 * data/migrations/NNN_*.sql をファイル名順に読み、未適用のものだけをトランザクション内で実行する。
 */

const fs   = require('fs');
const path = require('path');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'data', 'migrations');

function ensureMigrationTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
}

function listMigrationFiles() {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs.readdirSync(MIGRATIONS_DIR)
    .filter(f => /^\d+_.+\.sql$/.test(f))
    .sort();
}

function getAppliedVersions(db) {
  const rows = db.prepare('SELECT version FROM schema_migrations').all();
  return new Set(rows.map(r => r.version));
}

function applyMigrations(db) {
  ensureMigrationTable(db);
  const files = listMigrationFiles();
  const applied = getAppliedVersions(db);
  const pending = files.filter(f => !applied.has(f));

  if (pending.length === 0) {
    console.log('[migrate] 未適用マイグレーションなし');
    return { applied: [] };
  }

  const insert = db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)');
  const appliedNow = [];

  for (const file of pending) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8');
    const run = db.transaction(() => {
      db.exec(sql);
      insert.run(file, new Date().toISOString());
    });
    run();
    console.log(`[migrate] 適用: ${file}`);
    appliedNow.push(file);
  }

  return { applied: appliedNow };
}

module.exports = { applyMigrations, MIGRATIONS_DIR };
