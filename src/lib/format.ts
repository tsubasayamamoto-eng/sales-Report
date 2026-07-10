/**
 * 金額・数値・日時フォーマットの正準プリミティブ（2026-07-03 新設）。
 *
 * 背景: yen/fmtYen が 7 ファイルに分散し、null 表示（"-"/"—"/"¥0"）・符号位置（¥-1,234 / -¥1,234）・
 * round 有無がアプリごとに異なっていた。既存アプリの各 format.ts は本モジュールを呼ぶ薄ラッパとして
 * **出力仕様を維持**する（V1 パリティ）。**新規コードはこのモジュールを直接使う**こと。
 *
 * 空欄表示規約（CLAUDE.md）: テキスト＝空白／金額・数値・日付＝"-"。新規は既定オプションで書く。
 */

export interface YenOptions {
  /** null/undefined/NaN の表示（既定 "-"）。 */
  nullText?: string;
  /** true なら null/NaN を 0 として "¥0" を出す（invoice/expense/report 系の互換）。 */
  zeroForNull?: boolean;
  /** true なら負数を "-¥1,234"（sales-report 互換）。既定 false = "¥-1,234"。 */
  signBeforeYen?: boolean;
  /** Math.round するか（既定 true）。invoice 系は小数を保持するため false。 */
  round?: boolean;
}

/** ¥ 付き金額。既定: null/NaN → "-"・round あり・"¥-1,234" 形式。 */
export function formatYen(n: number | null | undefined, opts: YenOptions = {}): string {
  const { nullText = "-", zeroForNull = false, signBeforeYen = false, round = true } = opts;
  let v = Number(n);
  if (n === null || n === undefined || Number.isNaN(v)) {
    if (!zeroForNull) return nullText;
    v = 0;
  }
  if (!zeroForNull && !Number.isFinite(v)) return nullText;
  if (round) v = Math.round(v);
  if (signBeforeYen) return (v < 0 ? "-¥" : "¥") + Math.abs(v).toLocaleString("ja-JP");
  return "¥" + v.toLocaleString("ja-JP");
}

export interface NumOptions {
  nullText?: string;
  zeroForNull?: boolean;
  round?: boolean;
}

/** カンマ区切り数値。既定: null/NaN → "-"・round なし。 */
export function formatNum(n: number | null | undefined, opts: NumOptions = {}): string {
  const { nullText = "-", zeroForNull = false, round = false } = opts;
  let v = Number(n);
  if (n === null || n === undefined || Number.isNaN(v)) {
    if (!zeroForNull) return nullText;
    v = 0;
  }
  if (!zeroForNull && !Number.isFinite(v)) return nullText;
  if (round) v = Math.round(v);
  return v.toLocaleString("ja-JP");
}

/**
 * DB 文字列をそのまま "YYYY-MM-DD HH:MM" に整形（V1 crossmall.js の _cmDate 相当・正準）。
 * new Date() を介さない＝タイムゾーン補正しない（保存値をそのまま表示）。空なら "-"。
 * ★日時表示は必ずこれを使う（new Date() 経由の cmDate は JST +9h 補正で V1 とズレる罠がある）。
 */
export function cmDateRaw(s: string | null | undefined): string {
  if (!s) return "-";
  return String(s).replace("T", " ").replace("Z", "").slice(0, 16);
}

/** ローカル（=JST）暦日の "YYYY-MM-DD"。 */
export function isoToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
