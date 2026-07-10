import "server-only";
import { createRequire } from "node:module";
import path from "node:path";
// 売上レポートの型（CJS DB モジュールに型を付けるブリッジで使う）。
import type {
  ItemAggRow,
  MatrixResponse,
  ParentRow,
  SaleRow,
  TargetMap,
} from "@/lib/sales-report/types";

/**
 * CommonJS データ層 (db/*.js / better-sqlite3 同期API) への型付きブリッジ。
 *
 * 重要: Next(Turbopack/webpack) に静的解析させず実行時 require させるため、
 * process.cwd() ベースの計算済み絶対パスで読み込む。これにより db/*.js 内の __dirname が
 * 実ファイル位置 (<repo>/db) を指し、DB_FILE(<repo>/data/sellertools.db) と
 * MIGRATIONS_DIR(<repo>/data/migrations) が正しく解決される（バンドルされると __dirname が
 * .next/ 配下にズレてパスが壊れる）。
 *
 * 起動時は process.cwd() = リポジトリルート（next dev / next start をルートで実行）。
 *
 * ── 教材版メモ ──
 * 本リポは seller-tools-v2 の sales_report_app（売上レポート）だけを抽出した教材版。
 * 元の db.ts は全アプリのアクセサ／型を束ねていたが、ここでは
 * 「シェル土台（app_status / change_log）＋売上レポート」のモジュールだけに絞っている。
 * 売上テーブルはメインDB（data/sellertools.db）に同居させ、db/*.js は V2 のまま無改変で使う。
 */
const nodeRequire = createRequire(import.meta.url);
// Turbopack/webpack は require(...) を静的解析してパスを解決しようとし、計算済みパスで失敗する。
// require 呼び出しを Function コンストラクタの文字列内に隠すことでバンドラのトレースを回避し、
// 実行時に Node が解決する（db/*.js はバンドルされず __dirname が実ファイル位置を保つ）。
const cjsLoad = new Function("req", "p", "return req(p);") as (
  req: NodeRequire,
  p: string,
) => unknown;

const DB_DIR = path.join(process.cwd(), "db");
function loadDbModule<T>(file: string): T {
  return cjsLoad(nodeRequire, path.join(DB_DIR, file)) as T;
}

export type Role = "admin" | "editor" | "consultant" | "viewer" | "system";

export interface Session {
  id: string;
  name: string;
  role: Role;
  expiresAt: number;
}

export interface ChangeLogRow {
  id: number;
  table_name: string;
  row_id: string;
  action: string;
  changed_by_id: string | null;
  changed_by_name: string | null;
  before_json: string | null;
  after_json: string | null;
  changed_at: string;
}

export interface AppStatus {
  id: string;
  name: string;
  href: string;
  icon: string | null;
  iconColor: string | null;
  tag: string | null;
  tagClass: string | null;
  desc: string | null;
  category: string | null;
  status: "production" | "ready" | "dev" | string;
  /** 'migrated'=このリポ内リンク / 'legacy'=外部リンク（教材版では基本 migrated のみ）。 */
  residency: "migrated" | "legacy";
}

/** better-sqlite3 の最小型（@types 未導入のため自前定義）。生 SQL を叩く route 用。 */
export interface RawStatement {
  get(...args: unknown[]): unknown;
  all(...args: unknown[]): unknown[];
  run(...args: unknown[]): { changes: number; lastInsertRowid: number | bigint };
}
export interface RawDb {
  prepare(sql: string): RawStatement;
  transaction<T extends (...a: unknown[]) => unknown>(fn: T): T;
}
interface DbIndexModule {
  getDb: () => RawDb;
  DB_FILE: string;
}
interface AppStatusModule {
  readAppStatus(): AppStatus[];
  getApp(id: string): AppStatus | null;
  updateApp(id: string, patch: Partial<AppStatus>, session: Session | null): AppStatus | null;
  setResidency(id: string, residency: "migrated" | "legacy", session: Session | null): AppStatus | null;
  reorderApps(orderedIds: string[], session: Session | null): AppStatus[];
}
interface ChangeLogModule {
  logChange(
    db: unknown,
    table: string,
    rowId: string | number,
    action: string,
    session: Session | null,
    before: unknown,
    after: unknown,
  ): void;
  listRecentChanges(opts?: {
    tables?: string[];
    rowId?: string;
    limit?: number;
  }): ChangeLogRow[];
}

const dbIndex = loadDbModule<DbIndexModule>("index.js");
export const changeLogDb = loadDbModule<ChangeLogModule>("change-log.js");
export const appStatusDb = loadDbModule<AppStatusModule>("app-status.js");

// ─── 売上レポート（sales_report_app）アクセサ群 ───────────────────────
// 旧 db/sales.js 他を無改変で再利用。テーブルはメインDB（sellertools.db）に同居。
interface SalesModule {
  readSales(): SaleRow[];
  getSaleById(id: string): SaleRow | undefined;
  insertSale(data: Partial<SaleRow>, session: Session | null): SaleRow;
  updateSale(id: string, patch: Partial<SaleRow>, session: Session | null): SaleRow | null;
  deleteSale(id: string, session: Session | null): boolean;
}
interface SalesItemsModule {
  getItemsByDate(dateOrRange: { date: string } | { from: string; to: string } | string, mall: string): ItemAggRow[];
  getParentsForComponent(
    dateOrRange: { date: string } | { from: string; to: string } | string,
    componentSku: string,
    mall: string,
  ): ParentRow[];
  getItemDailyMatrix(sku: string, from: string, to: string, mall: string, isComponent: boolean): MatrixResponse;
  getAvailableDates(): string[];
}
interface SalesTargetsModule {
  readTargetsByMonth(ym: string): TargetMap;
  upsertTarget(ym: string, mall: string, targetSales: number, session: Session | null): unknown;
}

export const salesDb = loadDbModule<SalesModule>("sales.js");
export const salesItemsDb = loadDbModule<SalesItemsModule>("sales-items.js");
export const salesTargetsDb = loadDbModule<SalesTargetsModule>("sales-targets.js");

export const getDb = dbIndex.getDb;
export const DB_FILE = dbIndex.DB_FILE;
