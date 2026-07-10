/** sales_report_app（売上レポート）の型。旧 db/sales.js / sales-items.js / sales-targets.js / product-ads-daily.js の I/O に一致。 */

export interface SaleRow {
  id: string;
  source: string;
  date: string;
  mall_type: string;
  sales: number;
  units: number;
  order_count: number;
  cost: number | null;
  ad_cost: number | null;
  shipping_cost: number | null;
  other_expenses: number | null;
  note: string | null;
  [key: string]: unknown;
}

export interface ItemAggRow {
  sku_code: string;
  is_component: number;
  product_code: string | null;
  product_name: string | null;
  malls: string | null;
  units: number;
  sales: number;
  cost: number | null;
  parent_sales: number | null;
  order_count: number;
  sales_amazon?: number;
  sales_rakuten?: number;
  sales_yahoo?: number;
  sales_qoo10?: number;
  [key: string]: unknown;
}

export interface ParentRow {
  sku_code: string;
  product_code: string | null;
  product_name: string | null;
  malls: string | null;
  parent_units: number;
  parent_sales: number;
  order_count: number;
  component_units: number;
  [key: string]: unknown;
}

export interface MatrixDayRow {
  date: string;
  sales: number;
  units: number;
  cost: number;
  fee: number;
  ad_cost: number;
  ad_sales: number;
  ad_units: number;
  gross: number;
  gross_rate: number | null;
  acos: number | null;
  marginal: number;
  operating: number;
  [key: string]: unknown;
}

/** 広告×売上の整合期間（両方がそろっている日まで to をクランプした結果）。 */
export interface AlignedRange {
  from: string;
  to: string;
  requested_to: string;
  ads_last_date: string | null;
  sales_last_date: string | null;
  clamped: boolean;
}

export interface MatrixResponse {
  rows: MatrixDayRow[];
  summary: Record<string, unknown> & {
    total_sales: number;
    total_units: number;
    sales_days: number;
    avg_daily_sales: number;
  };
  family: Record<string, unknown>[];
  product: { product_name?: string; product_code?: string; sku_code?: string } | null;
  range?: AlignedRange;
}

export interface DailyAdRow {
  date: string;
  mall_type: string;
  ad_cost: number;
  ad_sales: number;
  ad_units: number;
  impressions: number;
  clicks: number;
  [key: string]: unknown;
}

export type TargetMap = Record<string, number>;

/** computeProfits の返り値。 */
export interface Profits {
  sales: number;
  units: number;
  cost: number;
  ad: number;
  ship: number;
  other: number;
  fee: number;
  gross: number;
  marginal: number;
  operating: number;
  grossRate: number | null;
  marginalRate: number | null;
  operatingRate: number | null;
  hasCost: boolean;
  hasAd: boolean;
  hasShip: boolean;
  hasOther: boolean;
  points?: number;
  personalIncome?: number;
  totalSales?: number;
}

export interface MonthlyDatum {
  month: number;
  profits: Profits;
  byMall: Record<string, number>;
}
