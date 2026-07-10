"use client";
/** sales_report_app の API ラッパー。 */
import { apiFetch } from "@/lib/api-client";
import type { DailyAdRow, ItemAggRow, MatrixResponse, ParentRow, SaleRow, TargetMap } from "@/lib/sales-report/types";

type Range = { date: string } | { from: string; to: string };
function rangeQs(r: Range): string {
  return "date" in r ? `date=${r.date}` : `from=${r.from}&to=${r.to}`;
}

export const salesReportApi = {
  getAll: () => apiFetch<SaleRow[]>("GET", "/api/sales"),
  listDailyAds: (from?: string, to?: string) =>
    apiFetch<{ rows: DailyAdRow[] }>("GET", `/api/product-ads/daily${from ? `?from=${from}&to=${to}` : ""}`),
  getTargets: (ym: string) => apiFetch<TargetMap>("GET", `/api/sales-targets?ym=${ym}`),
  setTarget: (ym: string, mall: string, target: number) =>
    apiFetch<unknown>("PUT", "/api/sales-targets", { ym, mall_type: mall, target_sales: target }),
  getSalesItems: (range: Range, mall: string) =>
    apiFetch<{ rows: ItemAggRow[]; dates: string[] }>("GET", `/api/sales/items?${rangeQs(range)}&mall=${encodeURIComponent(mall)}`),
  getComponentParents: (range: Range, sku: string, mall: string) =>
    apiFetch<{ rows: ParentRow[] }>(
      "GET",
      `/api/sales/items/component-parents?${rangeQs(range)}&sku=${encodeURIComponent(sku)}&mall=${encodeURIComponent(mall)}`,
    ),
  getItemMatrix: (sku: string, from: string, to: string, mall: string, isComp: boolean) =>
    apiFetch<MatrixResponse>(
      "GET",
      `/api/sales/items/matrix?sku=${encodeURIComponent(sku)}&from=${from}&to=${to}&mall=${encodeURIComponent(mall)}&is_component=${isComp ? 1 : 0}`,
    ),
  getExpenseSummary: (year: number) => apiFetch<Record<string, unknown>>("GET", `/api/expense/summary?year=${year}`),
};
