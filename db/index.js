/**
 * SQLite 接続シングルトン
 * - data/sellertools.db を開き、WAL・外部キーを有効化
 * - 初回アクセス時にマイグレーションを自動適用（db/migrate.js）
 *
 * 利用例:
 *   const { getDb } = require('./db');
 *   const db = getDb();
 *   const rows = db.prepare('SELECT * FROM change_log').all();
 */

const path = require('path');
const fs   = require('fs');
const Database = require('better-sqlite3');
const { applyMigrations } = require('./migrate');

const DB_FILE = path.join(__dirname, '..', 'data', 'sellertools.db');

let _db = null;

function getDb() {
  if (_db) return _db;

  const dir = path.dirname(DB_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const db = new Database(DB_FILE);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  // 書込みロック競合時に即 SQLITE_BUSY（"database is locked"）で落ちず、最大 10 秒待つ。
  // Next サーバー・worker・取込スクリプトが別プロセスで同一 DB に書くため
  // （2026-06-13 16:30 の import-orders が営業時間中の競合で失敗した事象の対策）。
  db.pragma('busy_timeout = 10000');

  applyMigrations(db);

  _db = db;
  return _db;
}

module.exports = { getDb, DB_FILE };
