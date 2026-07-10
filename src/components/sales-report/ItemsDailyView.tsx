"use client";
/** 商品別売上（期間集計・区分タブ・ソート・構成品の親展開）。旧 view-items-daily を 1:1 移植。 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { salesReportApi } from "@/lib/sales-report/api";
import { fmtYen, mallColor } from "@/lib/sales-report/format";
import type { ItemAggRow, ParentRow } from "@/lib/sales-report/types";

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function daysAgoIso(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

type Tab = "component" | "normal" | "all";
type Preset = "today" | "7d" | "30d" | "this-month" | "last-month" | "";
// 旧 switchItemsTab: タブごとの妥当な初期ソートキー（component=parent_sales / それ以外=sales、DESC）
function defaultSortKeyFor(tab: Tab): string {
  return tab === "component" ? "parent_sales" : "sales";
}

interface Col {
  key: string;
  label: string;
  num?: boolean;
  left?: boolean;
  width?: number;
  sortable?: boolean;
}

/** タブごとの列定義（旧 itemsColumnsFor を 1:1）。 */
function columnsFor(tab: Tab): Col[] {
  const common: Col[] = [
    { key: "rank", label: "#", width: 48, num: true, sortable: false },
    { key: "product_name", label: "商品名", sortable: true, left: true },
    { key: "sku_code", label: "SKU", width: 140, sortable: true },
  ];
  if (tab === "component") {
    return [
      ...common,
      { key: "units", label: "販売個数", width: 90, num: true, sortable: true },
      { key: "sales_amazon", label: "Amazon", width: 110, num: true, sortable: true },
      { key: "sales_rakuten", label: "楽天", width: 110, num: true, sortable: true },
      { key: "sales_yahoo", label: "Yahoo!", width: 110, num: true, sortable: true },
      { key: "sales_qoo10", label: "Qoo10", width: 110, num: true, sortable: true },
      { key: "parent_sales", label: "関連売上", width: 130, num: true, sortable: true },
      { key: "cost", label: "原価", width: 120, num: true, sortable: true },
    ];
  }
  // normal / all
  return [
    ...common,
    { key: "units", label: "数量", width: 90, num: true, sortable: true },
    { key: "sales", label: "売上", width: 140, num: true, sortable: true },
    { key: "cost", label: "原価", width: 120, num: true, sortable: true },
    { key: "order_count", label: "注文数", width: 90, num: true, sortable: true },
    { key: "malls", label: "モール", width: 160, sortable: true },
  ];
}

const NUMERIC_KEYS = new Set([
  "units", "sales", "cost", "order_count", "parent_sales",
  "sales_amazon", "sales_rakuten", "sales_yahoo", "sales_qoo10",
]);
const SUM_KEYS = ["units", "sales", "cost", "order_count", "parent_sales", "sales_amazon", "sales_rakuten", "sales_yahoo", "sales_qoo10"];

function MallDots({ malls }: { malls: string | null }) {
  const list = (malls || "").split(",").filter(Boolean);
  return (
    <>
      {list.map((m) => (
        <span key={m} style={{ marginRight: 6, whiteSpace: "nowrap" }}>
          <span
            style={{ display: "inline-block", width: 10, height: 10, borderRadius: "50%", marginRight: 4, background: mallColor(m), verticalAlign: "middle" }}
          />
          {m}
        </span>
      ))}
    </>
  );
}

export function ItemsDailyView({
  onOpenProduct,
}: {
  onOpenProduct: (sku: string, isComponent: boolean, name?: string | null, code?: string | null) => void;
}) {
  // 旧 openItemsDaily の既定: 当日（最新売上日）の単日。preset='today'。
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const [preset, setPreset] = useState<Preset>("today");
  const mall = "all"; // 旧 itemsDailyState.mall は固定 'all'（UI なし）
  const [tab, setTab] = useState<Tab>("component");
  const [rows, setRows] = useState<ItemAggRow[]>([]);
  const [loading, setLoading] = useState(false);
  // 旧 itemsDailyState.sortKey 初期値 = 'parent_sales'（component タブ既定）, sortDir = DESC
  const [sortKey, setSortKey] = useState("parent_sales");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [expanded, setExpanded] = useState<Record<string, ParentRow[] | null>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { rows: r } = await salesReportApi.getSalesItems({ from, to }, mall);
      setRows(r);
    } finally {
      setLoading(false);
    }
  }, [from, to, mall]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- マウント/依存変更時のデータ取得（load 内の setLoading 同期呼びは初期スピナー表示のため意図的）
    load();
  }, [load]);

  const cols = useMemo(() => columnsFor(tab), [tab]);

  const filtered = useMemo(() => {
    let r = rows;
    if (tab === "component") r = r.filter((x) => Number(x.is_component) === 1);
    else if (tab === "normal") r = r.filter((x) => Number(x.is_component) !== 1);
    if (!sortKey || sortKey === "rank") return [...r];
    const dir = sortDir === "asc" ? 1 : -1;
    return [...r].sort((a, b) => {
      const va = a[sortKey] ?? "";
      const vb = b[sortKey] ?? "";
      // 旧 renderItemsDaily: 数値列は (Number差)*dir、非数値列は生の文字列比較（Unicode コードポイント順）
      if (NUMERIC_KEYS.has(sortKey)) return (Number(va) - Number(vb)) * dir;
      return String(va) < String(vb) ? -dir : String(va) > String(vb) ? dir : 0;
    });
  }, [rows, tab, sortKey, sortDir]);

  function sortBy(k: string) {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setSortDir("desc");
    }
  }

  async function toggleExpand(sku: string) {
    if (sku in expanded) {
      setExpanded((e) => {
        const n = { ...e };
        delete n[sku];
        return n;
      });
      return;
    }
    setExpanded((e) => ({ ...e, [sku]: null })); // 読み込み中
    try {
      const { rows: parents } = await salesReportApi.getComponentParents({ from, to }, sku, mall);
      setExpanded((e) => ({ ...e, [sku]: parents }));
    } catch {
      setExpanded((e) => ({ ...e, [sku]: [] }));
    }
  }

  const totalUnits = filtered.reduce((a, r) => a + (Number(r.units) || 0), 0);
  const totalSales = tab === "component"
    ? filtered.reduce((a, r) => a + (Number(r.parent_sales) || 0), 0)
    : filtered.reduce((a, r) => a + (Number(r.sales) || 0), 0);
  const salesLabel = tab === "component" ? "関連売上" : "合計";

  const totals: Record<string, number> = {};
  for (const k of SUM_KEYS) totals[k] = filtered.reduce((s, r) => s + (Number(r[k]) || 0), 0);

  // 旧 applyItemsPreset の日数計算に合わせる（当日含む）: 過去7日=today-6, 過去30日=today-29。
  const presets: [string, Preset, () => void][] = [
    ["当日", "today", () => { setFrom(todayIso()); setTo(todayIso()); }],
    ["過去7日", "7d", () => { setFrom(daysAgoIso(6)); setTo(todayIso()); }],
    ["過去30日", "30d", () => { setFrom(daysAgoIso(29)); setTo(todayIso()); }],
    ["今月", "this-month", () => {
      const d = new Date();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      setFrom(`${d.getFullYear()}-${m}-01`);
      setTo(todayIso());
    }],
    ["先月", "last-month", () => {
      const d = new Date();
      const first = new Date(d.getFullYear(), d.getMonth() - 1, 1);
      const last = new Date(d.getFullYear(), d.getMonth(), 0);
      setFrom(`${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, "0")}-01`);
      setTo(`${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}-${String(last.getDate()).padStart(2, "0")}`);
    }],
  ];

  // 旧 itemsDailyState の期間ラベル（単日なら日付、範囲なら from 〜 to）
  const periodLabel = from === to ? from : `${from} 〜 ${to}`;

  return (
    <div>
      <div className="toolbar">
        <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPreset(""); }} />
        <span>〜</span>
        <input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPreset(""); }} />
        {presets.map(([l, p, fn]) => (
          <button type="button"
            className={`btn ${preset === p ? "btn-primary" : "btn-secondary"}`}
            key={l}
            onClick={() => { fn(); setPreset(p); }}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="items-tab-bar">
        {(["component", "normal", "all"] as Tab[]).map((t) => (
          <button type="button"
            key={t}
            className={`items-tab-btn ${tab === t ? "active" : ""}`}
            onClick={() => {
              // 旧 switchItemsTab: タブ切替で妥当な既定ソートキー（DESC）をセットし展開を閉じる
              setTab(t);
              setSortKey(defaultSortKeyFor(t));
              setSortDir("desc");
              setExpanded({});
            }}
          >
            {t === "all" ? "すべて" : t === "normal" ? "通常商品" : "構成品"}
          </button>
        ))}
      </div>

      <div className="card">
        {/* 旧: 件数バッジは常時表示、集計サマリは別バッジ・0件時は空 */}
        <div style={{ marginBottom: 8, display: "flex", gap: 8, flexWrap: "wrap" }}>
          <span className="count-badge">{filtered.length} 件</span>
          {filtered.length > 0 && (
            <span className="count-badge">
              {salesLabel} {totalUnits.toLocaleString()}個 / {fmtYen(totalSales)}
            </span>
          )}
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {cols.map((c) => {
                  const arrow = c.sortable && sortKey === c.key ? (sortDir === "desc" ? " ▼" : " ▲") : "";
                  return (
                    <th
                      key={c.key}
                      className={`${c.num ? "num " : ""}${c.left ? "left " : ""}${c.sortable ? "sortable" : ""}`.trim()}
                      style={c.width ? { width: c.width } : undefined}
                      onClick={c.sortable ? () => sortBy(c.key) : undefined}
                    >
                      {c.label}{arrow}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={cols.length} className="empty">読込中…</td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={cols.length} className="empty">{periodLabel} のデータがありません</td>
                </tr>
              ) : (
                filtered.map((r, i) => (
                  <ItemRow
                    key={r.sku_code}
                    r={r}
                    rank={i + 1}
                    cols={cols}
                    tab={tab}
                    onOpenProduct={onOpenProduct}
                    expanded={r.sku_code in expanded ? expanded[r.sku_code] : undefined}
                    toggleExpand={() => toggleExpand(r.sku_code)}
                  />
                ))
              )}
            </tbody>
            {filtered.length > 0 && (
              <tfoot>
                <tr className="total">
                  {cols.map((c) => {
                    let val: React.ReactNode = "";
                    if (c.key === "product_name") val = <b>合計</b>;
                    else if (c.key === "units") val = <b>{totals.units.toLocaleString()}</b>;
                    else if (c.key === "order_count") val = <b>{totals.order_count.toLocaleString()}</b>;
                    else if (SUM_KEYS.includes(c.key)) val = <b>{fmtYen(totals[c.key])}</b>;
                    return (
                      <td key={c.key} className={c.num ? "num" : c.left ? "left" : undefined}>
                        {val}
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}

function ItemRow({
  r,
  rank,
  cols,
  tab,
  onOpenProduct,
  expanded,
  toggleExpand,
}: {
  r: ItemAggRow;
  rank: number;
  cols: Col[];
  tab: Tab;
  onOpenProduct: (sku: string, isComponent: boolean, name?: string | null, code?: string | null) => void;
  expanded: ParentRow[] | null | undefined;
  toggleExpand: () => void;
}) {
  const isComp = Number(r.is_component) === 1;
  const showChevron = tab === "component" || (tab === "all" && isComp);

  function cell(key: string): React.ReactNode {
    switch (key) {
      case "rank": return rank;
      case "product_name":
        return (
          <>
            {showChevron && (
              <span className="link" style={{ marginRight: 6 }} onClick={toggleExpand}>
                {expanded !== undefined ? "▼" : "▶"}
              </span>
            )}
            <span className="link" onClick={() => onOpenProduct(r.sku_code, isComp, r.product_name, r.product_code)}>
              {r.product_name || "(商品名なし)"}
            </span>
            {tab === "all" && isComp && (
              <span className="count-badge" style={{ marginLeft: 6, background: "#fef3c7", color: "#92400e" }}>
                構成品
              </span>
            )}
          </>
        );
      case "sku_code": return r.sku_code || "—";
      case "units": return (Number(r.units) || 0).toLocaleString();
      case "sales": return fmtYen(r.sales);
      case "cost": return r.cost ? fmtYen(r.cost) : "—";
      case "parent_sales": return fmtYen(r.parent_sales);
      case "order_count": return (Number(r.order_count) || 0).toLocaleString();
      case "sales_amazon": return fmtYen(r.sales_amazon);
      case "sales_rakuten": return fmtYen(r.sales_rakuten);
      case "sales_yahoo": return fmtYen(r.sales_yahoo);
      case "sales_qoo10": return fmtYen(r.sales_qoo10);
      case "malls": return <MallDots malls={r.malls} />;
      default: return "";
    }
  }

  return (
    <>
      <tr>
        {cols.map((c) => (
          <td key={c.key} className={c.num ? "num" : c.left ? "left" : undefined}>
            {cell(c.key)}
          </td>
        ))}
      </tr>
      {expanded !== undefined && (
        <tr className="comp-children">
          <td colSpan={cols.length}>
            {expanded === null ? (
              <div className="empty">読み込み中…</div>
            ) : expanded.length === 0 ? (
              <div className="empty">親商品が見つかりません</div>
            ) : (
              <div>
                <div className="comp-children-title">📦 この構成品を含む親商品（通常商品）</div>
                <table className="comp-children-table">
                  <thead>
                    <tr>
                      <th>親商品名</th>
                      <th style={{ width: 140 }}>親SKU</th>
                      <th className="num" style={{ width: 100 }}>親販売数</th>
                      <th className="num" style={{ width: 120 }}>この構成品使用数</th>
                      <th className="num" style={{ width: 120 }}>親売上</th>
                      <th className="num" style={{ width: 90 }}>注文数</th>
                      <th style={{ width: 160 }}>モール</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expanded.map((p) => (
                      <tr key={p.sku_code}>
                        <td>{p.product_name || "(商品名なし)"}</td>
                        <td>{p.sku_code || "—"}</td>
                        <td className="num">{(Number(p.parent_units) || 0).toLocaleString()}</td>
                        <td className="num">{(Number(p.component_units) || 0).toLocaleString()}</td>
                        <td className="num">{fmtYen(p.parent_sales)}</td>
                        <td className="num">{(Number(p.order_count) || 0).toLocaleString()}</td>
                        <td><MallDots malls={p.malls} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
