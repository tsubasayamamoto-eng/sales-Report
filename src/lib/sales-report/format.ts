/** sales_report_app の純関数（旧 config.js + app.js から 1:1 移植。集計式は一切変えない）。 */
import { formatYen } from "@/lib/format";
import type { MonthlyDatum, Profits, SaleRow } from "@/lib/sales-report/types";

export const MALLS = ["Amazon", "楽天市場", "Yahoo!ショッピング", "Qoo10", "自社EC", "その他"];
export const TARGET_MALLS = ["Amazon", "楽天市場", "Yahoo!ショッピング", "Qoo10"];
export const MONTHS = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"];

export const MALL_COLORS: Record<string, string> = {
  Amazon: "#ff9900",
  楽天市場: "#bf0000",
  楽天: "#bf0000",
  "Yahoo!ショッピング": "#ff0033",
  Qoo10: "#e91e63",
  自社EC: "#38a169",
  その他: "#718096",
};
const FEE_RATE = 0.1;
const FEE_RATES: Record<string, number> = { Amazon: 0.11, 楽天市場: 0.1, "Yahoo!ショッピング": 0.1, Qoo10: 0.1 };

export function feeRateFor(mall: string): number {
  if (mall && FEE_RATES[mall] != null) return FEE_RATES[mall];
  return FEE_RATE;
}
export function mallColor(mall: string): string {
  return MALL_COLORS[mall] || "#718096";
}

/** null→"—"・負数は "-¥1,234" 形式（V1 パリティ）。正準 @/lib/format の薄ラッパ。 */
export function fmtYen(n: number | null | undefined): string {
  return formatYen(n, { nullText: "—", signBeforeYen: true });
}
export function fmtRate(r: number | null | undefined, digits = 1): string {
  if (r == null || isNaN(Number(r))) return "—";
  return Number(r).toFixed(digits) + "%";
}
export function fmtYenShort(v: number | null | undefined): string {
  if (v == null) return "";
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs >= 1e8) return sign + (abs / 1e8).toFixed(1) + "億";
  if (abs >= 1e4) return sign + Math.round(abs / 1e4).toLocaleString("ja-JP") + "万";
  if (abs >= 1) return sign + Math.round(abs).toLocaleString("ja-JP");
  return "0";
}

export function niceScale(maxVal: number, ticks = 5): { max: number; step: number; ticks: number[] } {
  void ticks;
  if (maxVal <= 0) return { max: 1, step: 0.2, ticks: [0, 0.2, 0.4, 0.6, 0.8, 1] };
  const exp = Math.floor(Math.log10(maxVal));
  const factor = Math.pow(10, exp);
  const norm = maxVal / factor;
  let step;
  if (norm <= 1) step = 0.2 * factor;
  else if (norm <= 2) step = 0.5 * factor;
  else if (norm <= 5) step = 1 * factor;
  else step = 2 * factor;
  const niceMax = Math.ceil(maxVal / step) * step;
  const list: number[] = [];
  for (let v = 0; v <= niceMax + 1e-9; v += step) list.push(v);
  return { max: niceMax, step, ticks: list };
}

export function computeProfits(items: Partial<SaleRow>[]): Profits {
  let sales = 0,
    units = 0,
    cost = 0,
    ad = 0,
    ship = 0,
    other = 0,
    fee = 0;
  let anyCost = false,
    anyAd = false,
    anyShip = false,
    anyOther = false;
  for (const d of items) {
    const s = Number(d.sales) || 0;
    sales += s;
    fee += s * feeRateFor(String(d.mall_type));
    units += Number(d.units) || 0;
    if (d.cost != null) {
      cost += Number(d.cost) || 0;
      anyCost = true;
    }
    if (d.ad_cost != null) {
      ad += Number(d.ad_cost) || 0;
      anyAd = true;
    }
    if (d.shipping_cost != null) {
      ship += Number(d.shipping_cost) || 0;
      anyShip = true;
    }
    if (d.other_expenses != null) {
      other += Number(d.other_expenses) || 0;
      anyOther = true;
    }
  }
  const gross = sales - cost - fee;
  const marginal = gross - ad - ship;
  const operating = marginal - other;
  return {
    sales,
    units,
    cost,
    ad,
    ship,
    other,
    fee,
    gross,
    marginal,
    operating,
    grossRate: sales > 0 ? (gross / sales) * 100 : null,
    marginalRate: sales > 0 ? (marginal / sales) * 100 : null,
    operatingRate: sales > 0 ? (operating / sales) * 100 : null,
    hasCost: anyCost,
    hasAd: anyAd,
    hasShip: anyShip,
    hasOther: anyOther,
  };
}

/** 月報の expense 由来サマリ型（/api/expense/summary のレスポンス部分集合）。 */
interface ExpSummaryLite {
  byCategory?: Record<string, Record<string, number>>;
  categories?: { id: string; role: string }[];
  subtotalByMonth?: Record<string, number>;
  revenueExtras?: { month: number; points: number; personal_income: number }[];
}

/** 旧 getMonthlyData。expSummary を流し込み「総売上ベース」へ切替。 */
export function getMonthlyData(
  allSales: SaleRow[],
  year: number,
  expSummary: ExpSummaryLite | null,
): (MonthlyDatum | { empty: true; month: number } | null)[] {
  const thisMonth = new Date();
  thisMonth.setDate(1);
  thisMonth.setHours(0, 0, 0, 0);
  const result: (MonthlyDatum | { empty: true; month: number } | null)[] = [];
  const expShipByMonth: Record<number, number> = {};
  const expOtherByMonth: Record<number, number> = {};
  const revenueExtrasByMonth: Record<number, { points: number; personal_income: number }> = {};
  if (expSummary && expSummary.byCategory && expSummary.categories) {
    for (const c of expSummary.categories) {
      if (c.role === "shipping") {
        for (let m = 1; m <= 12; m++)
          expShipByMonth[m] = (expShipByMonth[m] || 0) + (expSummary.byCategory[c.id]?.[m] || 0);
      }
    }
    for (let m = 1; m <= 12; m++) expOtherByMonth[m] = expSummary.subtotalByMonth?.[m] || 0;
  }
  if (expSummary && Array.isArray(expSummary.revenueExtras)) {
    for (const re of expSummary.revenueExtras)
      revenueExtrasByMonth[re.month] = { points: Number(re.points) || 0, personal_income: Number(re.personal_income) || 0 };
  }
  for (let m = 0; m < 12; m++) {
    const ym = `${year}-${String(m + 1).padStart(2, "0")}`;
    const items = allSales.filter((d) => (d.date || "").startsWith(ym));
    const isFuture = new Date(year, m, 1) > thisMonth;
    if (items.length === 0) {
      result.push(isFuture ? null : { empty: true, month: m });
    } else {
      const p = computeProfits(items);
      const monthIdx = m + 1;
      const expShip = expShipByMonth[monthIdx];
      const expOther = expOtherByMonth[monthIdx];
      if (expShip != null && expShip > 0) {
        p.ship = expShip;
        p.hasShip = true;
      }
      if (expOther != null && expOther > 0) {
        p.other = expOther;
        p.hasOther = true;
      }
      const re = revenueExtrasByMonth[monthIdx] || { points: 0, personal_income: 0 };
      p.points = re.points;
      p.personalIncome = re.personal_income;
      p.totalSales = p.sales + p.points + p.personalIncome;
      p.gross = p.totalSales - p.cost - p.fee;
      p.marginal = p.gross - p.ad - p.ship;
      p.operating = p.marginal - p.other;
      const denom = p.totalSales > 0 ? p.totalSales : p.sales > 0 ? p.sales : null;
      p.grossRate = denom ? (p.gross / denom) * 100 : null;
      p.marginalRate = denom ? (p.marginal / denom) * 100 : null;
      p.operatingRate = denom ? (p.operating / denom) * 100 : null;
      const byMall: Record<string, number> = {};
      items.forEach((d) => {
        const mall = d.mall_type || "その他";
        byMall[mall] = (byMall[mall] || 0) + (Number(d.sales) || 0);
      });
      result.push({ month: m, profits: p, byMall });
    }
  }
  return result;
}
