"use client";
/** 商品別売上 詳細（月セレクタ + サマリー4枚 + 日次売上折れ線 + 日次テーブル）。旧 view-product-sales。 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { salesReportApi } from "@/lib/sales-report/api";
import { fmtYen, fmtYenShort } from "@/lib/sales-report/format";
import type { MatrixResponse } from "@/lib/sales-report/types";

/** 2 軸 2 系列の折れ線チャート（旧 renderProductSalesChart を SVG で 1:1 再現）。 */
const CHART_SERIES = [
  { key: "sales" as const, label: "売上", color: "#3b82f6", axis: "left" as const },
  { key: "units" as const, label: "販売数", color: "#10b981", axis: "right" as const },
];

function monthRange(ym: string): { from: string; to: string } {
  const [y, m] = ym.split("-").map(Number);
  const from = `${y}-${String(m).padStart(2, "0")}-01`;
  const last = new Date(y, m, 0).getDate();
  const to = `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  return { from, to };
}

export function ProductSalesView({
  sku,
  isComponent,
  initialName,
  initialCode,
  onBack,
}: {
  sku: string;
  isComponent: boolean;
  initialName?: string | null;
  initialCode?: string | null;
  onBack: () => void;
}) {
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
  const [data, setData] = useState<MatrixResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const { from, to } = monthRange(month);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 外部状態(props/hash/storage)を React state へ同期する意図的な effect（挙動不変・構造変更は保留）
    setLoading(true);
    salesReportApi
      .getItemMatrix(sku, from, to, "all", isComponent)
      .then((d) => {
        setData(d);
        setLoadError(null);
      })
      .catch((e) => {
        setData(null);
        const msg = e instanceof Error ? e.message : "読込に失敗しました";
        setLoadError(msg);
        toast.error(`商品別売上の読込に失敗しました: ${msg}`);
      })
      .finally(() => setLoading(false));
  }, [sku, isComponent, month]);

  const rows = data?.rows || [];
  const activeDays = rows.filter((r) => Number(r.sales) > 0).length;
  const totalSales = rows.reduce((a, r) => a + (Number(r.sales) || 0), 0);
  const totalUnits = rows.reduce((a, r) => a + (Number(r.units) || 0), 0);
  const avgDaily = activeDays > 0 ? totalSales / activeDays : 0;
  // v1 同様、一覧でクリックした構成品名/コードを優先（直接 URL 遷移時のみ matrix の親名にフォールバック）。
  const productName = initialName || data?.product?.product_name || sku;
  const productCode = initialCode || data?.product?.product_code || "";

  function shift(delta: number) {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }

  // SVG 折れ線（売上=左軸 / 販売数=右軸）— 旧 renderProductSalesChart を移植
  const chart = useMemo(() => {
    if (!rows.length) return null;
    const W = 960,
      H = 280,
      PAD_L = 56,
      PAD_R = 56,
      PAD_T = 16,
      PAD_B = 32;
    const innerW = W - PAD_L - PAD_R;
    const innerH = H - PAD_T - PAD_B;
    const xs = rows.map((_, i) =>
      PAD_L + (rows.length === 1 ? innerW / 2 : (i * innerW) / (rows.length - 1)),
    );
    const leftMax = Math.max(1, ...rows.map((r) => Number(r.sales) || 0));
    const rightMax = Math.max(1, ...rows.map((r) => Number(r.units) || 0));
    const yLeft = (v: number) => PAD_T + innerH - (v / leftMax) * innerH;
    const yRight = (v: number) => PAD_T + innerH - (v / rightMax) * innerH;

    const polylines = CHART_SERIES.map((s) => {
      const pts = rows
        .map((d, i) => {
          const v = d[s.key];
          if (v == null) return null;
          const y = s.axis === "left" ? yLeft(Number(v)) : yRight(Number(v));
          return `${xs[i]},${y}`;
        })
        .filter(Boolean)
        .join(" ");
      return { color: s.color, points: pts };
    });

    const step = Math.max(1, Math.ceil(rows.length / 8));
    const xLabels = rows
      .map((d, i) => (i % step === 0 ? { x: xs[i], text: d.date.slice(5) } : null))
      .filter((v): v is { x: number; text: string } => v != null);

    const ticks = 4;
    const grid = Array.from({ length: ticks + 1 }, (_, i) => {
      const y = PAD_T + innerH * (i / ticks);
      const leftVal = leftMax * (1 - i / ticks);
      const rightVal = rightMax * (1 - i / ticks);
      return { y, leftLabel: fmtYenShort(leftVal), rightLabel: String(Math.round(rightVal)) };
    });

    return { W, H, PAD_L, PAD_R, PAD_B, polylines, xLabels, grid };
  }, [rows]);

  return (
    <div>
      <div className="toolbar">
        <button type="button" className="btn" onClick={onBack}>
          ← 商品別売上へ戻る
        </button>
        <button type="button" className="btn" onClick={() => shift(-1)} title="前月">
          ←
        </button>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        <button type="button" className="btn" onClick={() => shift(1)} title="次月">
          →
        </button>
      </div>
      <div className="card">
        <h2>
          {productName} <span className="muted">SKU: <b>{sku || "—"}</b></span>
          <span
            style={{
              marginLeft: 8,
              fontSize: "0.7rem",
              padding: "2px 8px",
              borderRadius: 10,
              fontWeight: 700,
              verticalAlign: "middle",
              background: isComponent ? "#fff7e6" : "#e6f4ff",
              color: isComponent ? "#ad6800" : "#0958d9",
            }}
          >
            {isComponent ? "構成品" : "通常商品"}
          </span>
          {productCode && <span className="product-code-meta">商品コード: {productCode}</span>}
        </h2>
        <div className="summary-cards">
          <div className="summary-card">
            <div className="v">{fmtYen(totalSales)}</div>
            <div className="l">期間売上</div>
          </div>
          <div className="summary-card">
            <div className="v">{totalUnits.toLocaleString()}個</div>
            <div className="l">期間販売数</div>
          </div>
          <div className="summary-card">
            <div className="v">{activeDays}日</div>
            <div className="l">売上のあった日数</div>
          </div>
          <div className="summary-card">
            <div className="v">{fmtYen(avgDaily)}</div>
            <div className="l">日平均売上</div>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
            marginTop: 8,
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 14 }}>日次売上推移（全モール合算）</div>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            {CHART_SERIES.map((s) => (
              <span
                key={s.key}
                style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#4a5568" }}
              >
                <span
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: "50%",
                    background: s.color,
                    display: "inline-block",
                  }}
                />
                {s.label}
                {s.axis === "right" ? " (右軸・個)" : ""}
              </span>
            ))}
          </div>
        </div>

        {chart ? (
          <svg
            className="line-chart"
            viewBox={`0 0 ${chart.W} ${chart.H}`}
            preserveAspectRatio="xMidYMid meet"
          >
            {chart.grid.map((g, i) => (
              <g key={`grid-${i}`}>
                <line
                  x1={chart.PAD_L}
                  y1={g.y}
                  x2={chart.W - chart.PAD_R}
                  y2={g.y}
                  stroke="#e2e8f0"
                  strokeWidth={1}
                />
                <text x={chart.PAD_L - 6} y={g.y + 4} textAnchor="end" fontSize={10} fill="#718096">
                  {g.leftLabel}
                </text>
                <text
                  x={chart.W - chart.PAD_R + 6}
                  y={g.y + 4}
                  textAnchor="start"
                  fontSize={10}
                  fill="#10b981"
                >
                  {g.rightLabel}
                </text>
              </g>
            ))}
            {chart.polylines.map((p, i) => (
              <polyline key={`line-${i}`} fill="none" stroke={p.color} strokeWidth={2} points={p.points} />
            ))}
            {chart.xLabels.map((l, i) => (
              <text
                key={`x-${i}`}
                x={l.x}
                y={chart.H - 8}
                textAnchor="middle"
                fontSize={11}
                fill="#718096"
              >
                {l.text}
              </text>
            ))}
          </svg>
        ) : (
          <div className="empty" style={{ marginTop: 8 }}>
            データがありません
          </div>
        )}

        <div style={{ fontWeight: 700, fontSize: 14, marginTop: 20, marginBottom: 4 }}>日次売上</div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>日付</th>
                <th>売上</th>
                <th>販売数</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={3} className="empty">
                    読込中…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={3} className="empty">
                    {loadError ? `読込に失敗しました（${loadError}）` : "データがありません"}
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.date}>
                    <td>{r.date}</td>
                    <td>{fmtYen(r.sales)}</td>
                    <td>{(Number(r.units) || 0).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="total">
                <td>合計</td>
                <td>{fmtYen(totalSales)}</td>
                <td>{totalUnits.toLocaleString()}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
