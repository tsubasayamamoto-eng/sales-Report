"use client";
/** 月報（売上推移／利益推移 SVG + 月次損益サマリー）。旧 renderMonthly/renderSalesChart/renderProfitChart/renderMonthlyTable を SVG で再現。 */
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { salesReportApi } from "@/lib/sales-report/api";
import { getMonthlyData, fmtYen, fmtRate, fmtYenShort, mallColor, niceScale, MONTHS } from "@/lib/sales-report/format";
import type { MonthlyDatum, Profits, SaleRow } from "@/lib/sales-report/types";

type Cell = MonthlyDatum | { empty: true; month: number } | null;
function isFilled(d: Cell): d is MonthlyDatum {
  return !!d && !("empty" in d);
}

// SVG チャート寸法（旧 bar-chart 高さ200px + padding-top20px + Y軸52px を踏襲）
const PAD_L = 52; // Y軸ラベル領域
const PAD_R = 8;
const PAD_T = 20; // 旧 padding-top:20px
const PLOT_H = 200; // 旧 bar-chart height
const PAD_B = 22; // 月ラベル領域
const CHART_W = 560;
const CHART_H = PAD_T + PLOT_H + PAD_B;

/** バンド（12ヶ月）配置。旧 flex space-between 相当に列中心を計算。 */
function bands(): { cx: number; bw: number; x: (i: number) => number }[] {
  const inner = CHART_W - PAD_L - PAD_R;
  const n = 12;
  const slot = inner / n;
  const bw = slot * 0.6; // 旧 bar-stack width:80% / profit width だが SVG では 60% で余白確保
  return MONTHS.map((_, i) => {
    const left = PAD_L + slot * i;
    const cx = left + slot / 2;
    return { cx, bw, x: () => left };
  });
}
// 12ヶ月の列配置は定数なのでモジュールスコープで 1 度だけ計算（useMemo 不要）。
const SLOTS = bands();

export function MonthlyView({ allSales }: { allSales: SaleRow[] }) {
  const years = useMemo(() => {
    const ys = new Set<number>([new Date().getFullYear()]);
    allSales.forEach((s) => {
      const y = Number((s.date || "").slice(0, 4));
      if (y) ys.add(y);
    });
    return [...ys].sort((a, b) => b - a);
  }, [allSales]);
  const [year, setYear] = useState(years[0] || new Date().getFullYear());
  const [exp, setExp] = useState<Record<string, unknown> | null>(null);

  // 旧 attachChartTooltip: バーホバーで合計＋モール(/利益)別内訳を色ドット付きで浮かせる。
  // SVG <title> の簡易テキストの代わりに、hover state + fixed 配置 div でカスタム描画する。
  type TipRow = { label: string; val: number; color?: string };
  type Tip = { x: number; y: number; title: string; total?: number; rows: TipRow[] };
  const [tip, setTip] = useState<Tip | null>(null);
  // カーソル右上に表示。画面右端/下端をはみ出しそうなら反対側へ（旧 mousemove ロジック踏襲）。
  const tipPos = (e: { clientX: number; clientY: number }) => {
    const W = 200,
      H = 40 + 0; // 概算サイズ（はみ出し判定用・実寸は translate で微調整不要）
    let left = e.clientX + 14;
    let top = e.clientY - 12;
    if (typeof window !== "undefined") {
      if (left + W > window.innerWidth - 8) left = e.clientX - W - 14;
      if (top + H > window.innerHeight - 8) top = e.clientY - H - 14;
    }
    return { left, top };
  };

  useEffect(() => {
    // 経費サマリが取れないと利益系列が欠けたグラフになる＝黙って null にせず通知する。
    salesReportApi
      .getExpenseSummary(year)
      .then(setExp)
      .catch(() => {
        setExp(null);
        toast.error("経費サマリの読込に失敗しました（利益グラフが経費未反映になります）");
      });
  }, [year]);

  const data: Cell[] = useMemo(() => getMonthlyData(allSales, year, exp as never), [allSales, year, exp]);
  const filled = data.filter(isFilled);

  const malls = useMemo(() => {
    const set = new Set<string>();
    filled.forEach((d) => Object.keys(d.byMall).forEach((m) => set.add(m)));
    const order: Record<string, number> = { Amazon: 1, 楽天市場: 2, 楽天: 2, "Yahoo!ショッピング": 3, Qoo10: 4 };
    return [...set].sort((a, b) => (order[a] || 9) - (order[b] || 9));
  }, [filled]);

  // 旧 renderSalesChart: rawMax = 各月 profits.sales（モール合計）の最大
  const salesScale = niceScale(Math.max(1, ...filled.map((d) => d.profits.sales)));
  // 旧 renderProfitChart: rawMax = 粗利の絶対値の最大
  const profitScale = niceScale(Math.max(1, ...filled.map((d) => Math.abs(d.profits.gross || 0))));

  const slots = SLOTS;
  const yOf = (v: number, scale: { max: number }) => PAD_T + (1 - v / scale.max) * PLOT_H; // 値→Y座標
  const baseY = PAD_T + PLOT_H; // 0 ライン

  // ─── 月次損益サマリー 行定義（旧 renderMonthlyTable の rowDefs を符号/インデント/行種別ごと忠実移植） ───
  const rowDefs: {
    label: string;
    cls: string; // 旧 row-label / row-total / row-profit
    fn: (p: Profits) => ReactNode;
  }[] = [
    { label: "売上（モール合計）", cls: "", fn: (p) => fmtYen(p.sales) },
    { label: "　＋ ポイント", cls: "row-label", fn: (p) => (p.points ? fmtYen(p.points) : "—") },
    { label: "　＋ 個人収入", cls: "row-label", fn: (p) => (p.personalIncome ? fmtYen(p.personalIncome) : "—") },
    { label: "総売上", cls: "row-total", fn: (p) => fmtYen(p.totalSales ?? p.sales) },
    { label: "　商品原価", cls: "row-label", fn: (p) => (p.hasCost ? "-" + fmtYen(p.cost) : "—") },
    { label: "　モール手数料", cls: "row-label", fn: (p) => "-" + fmtYen(p.fee) },
    { label: "粗利", cls: "row-total row-profit", fn: (p) => (p.hasCost ? fmtYen(p.gross) : "—") },
    { label: "　粗利率", cls: "row-label", fn: (p) => (p.hasCost ? fmtRate(p.grossRate) : "—") },
    { label: "　広告宣伝費", cls: "row-label", fn: (p) => (p.hasAd ? "-" + fmtYen(p.ad) : "—") },
    { label: "　荷造運賃", cls: "row-label", fn: (p) => (p.hasShip ? "-" + fmtYen(p.ship) : "—") },
    {
      label: "限界利益",
      cls: "row-total row-profit",
      fn: (p) => (p.hasCost && (p.hasAd || p.hasShip) ? fmtYen(p.marginal) : "—"),
    },
    {
      label: "　限界利益率",
      cls: "row-label",
      fn: (p) => (p.hasCost && (p.hasAd || p.hasShip) ? fmtRate(p.marginalRate) : "—"),
    },
    { label: "　その他経費", cls: "row-label", fn: (p) => (p.hasOther ? "-" + fmtYen(p.other) : "—") },
    {
      label: "営業利益",
      cls: "row-total",
      fn: (p) => {
        const hasOp = p.hasCost && (p.hasAd || p.hasShip) && p.hasOther;
        if (!hasOp) return "—";
        return <span className={p.operating >= 0 ? "row-profit" : "row-loss"}>{fmtYen(p.operating)}</span>;
      },
    },
    {
      label: "　営業利益率",
      cls: "row-label",
      fn: (p) => {
        const hasOp = p.hasCost && (p.hasAd || p.hasShip) && p.hasOther;
        return hasOp ? fmtRate(p.operatingRate) : "—";
      },
    },
  ];

  // Y軸ティック（描画は scale.ticks を上から）
  const ticks = (scale: { ticks: number[]; max: number }) =>
    scale.ticks.map((v) => ({ v, y: yOf(v, scale) }));

  return (
    <div className="monthly-view">
      {/* 旧 #monthly-table の行種別スタイルをこのコンポーネント内に閉じて再現（共有 CSS を触らない）。 */}
      <style>{`
        .monthly-view .monthly-table tbody td:first-child { text-align: left; font-weight: 600; color: #555; white-space: nowrap; }
        .monthly-view .monthly-table tr.row-label td { color: #888; font-size: 0.78rem; }
        .monthly-view .monthly-table tr.row-label td:first-child { color: #888; font-weight: 500; }
        .monthly-view .monthly-table tr.row-total td { background: #fafbfc; font-weight: 700; color: #232f3e; border-top: 1px solid #e2e8f0; }
        .monthly-view .monthly-table tr.row-profit td { color: #2f855a; font-weight: 700; }
        .monthly-view .monthly-table .row-profit { color: #2f855a; font-weight: 700; }
        .monthly-view .monthly-table .row-loss { color: #c53030; font-weight: 700; }
        .monthly-view .monthly-table .future-cell { color: #bbb; font-style: italic; font-weight: 400; }
        /* 旧 .chart-tooltip を踏襲（共有 CSS を触らずこのコンポーネント内に閉じる） */
        .sr-chart-tooltip { position: fixed; background: rgba(26,32,44,0.95); color: #fff; padding: 8px 12px; border-radius: 6px; font-size: 12px; pointer-events: none; z-index: 100; box-shadow: 0 2px 8px rgba(0,0,0,0.2); white-space: nowrap; }
        .sr-chart-tooltip .tt-title { font-weight: 700; margin-bottom: 4px; }
        .sr-chart-tooltip .tt-row { display: flex; justify-content: space-between; gap: 12px; }
        .sr-chart-tooltip .tt-row .tt-label { color: #cbd5e0; display: inline-flex; align-items: center; }
        .sr-chart-tooltip .tt-row .tt-val { font-weight: 600; }
        .sr-chart-tooltip .tt-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; }
      `}</style>
      <div className="toolbar">
        <h1 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>月次レポート</h1>
        <select className="year-select" value={year} onChange={(e) => setYear(Number(e.target.value))}>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}年
            </option>
          ))}
        </select>
      </div>

      <div className="chart-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 18 }}>
        {/* ─── 売上推移（モール別積み上げ） ─── */}
        <div className="card">
          <h2>月次売上推移（モール別積み上げ）</h2>
          <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="xMidYMid meet" style={{ width: "100%", height: 220 }}>
            {/* グリッド線 + Y軸ラベル */}
            {ticks(salesScale).map((t, i) => (
              <g key={`sg-${i}`}>
                <line x1={PAD_L} y1={t.y} x2={CHART_W - PAD_R} y2={t.y} stroke="#edf2f7" strokeWidth={1} strokeDasharray="3 3" />
                <text x={PAD_L - 6} y={t.y} textAnchor="end" dominantBaseline="middle" fontSize={10} fill="#718096">
                  {fmtYenShort(t.v)}
                </text>
              </g>
            ))}
            {/* 0 ライン */}
            <line x1={PAD_L} y1={baseY} x2={CHART_W - PAD_R} y2={baseY} stroke="#cbd5e0" strokeWidth={1} />
            {/* 積み上げバー */}
            {data.map((d, i) => {
              const s = slots[i];
              const label = (
                <text key={`sl-${i}`} x={s.cx} y={baseY + 14} textAnchor="middle" fontSize={11} fill="#718096">
                  {MONTHS[i]}
                </text>
              );
              if (!isFilled(d)) {
                const bg = d === null ? "#e2e8f0" : "#f0f0f0";
                return (
                  <g key={`sb-${i}`}>
                    <rect x={s.cx - s.bw / 2} y={baseY - 6} width={s.bw} height={6} fill={bg} rx={2} />
                    {label}
                  </g>
                );
              }
              const total = d.profits.sales;
              let cursorY = baseY; // 下から積み上げる
              const segs = malls.map((m) => {
                const v = d.byMall[m] || 0;
                if (!v || total <= 0) return null;
                const h = (v / salesScale.max) * PLOT_H;
                const y = cursorY - h;
                cursorY = y;
                return <rect key={m} x={s.cx - s.bw / 2} y={y} width={s.bw} height={Math.max(h, 0.5)} fill={mallColor(m)} />;
              });
              // 旧 ttPayload: 総売上 + モール別内訳（値ありのみ・色ドット付き）
              const rows: TipRow[] = malls
                .map((m) => ({ label: m, val: d.byMall[m] || 0, color: mallColor(m) }))
                .filter((r) => r.val);
              const show = (e: { clientX: number; clientY: number }) =>
                setTip({ x: e.clientX, y: e.clientY, title: `${MONTHS[i]} 総売上`, total, rows });
              return (
                <g
                  key={`sb-${i}`}
                  onMouseEnter={show}
                  onMouseMove={show}
                  onMouseLeave={() => setTip(null)}
                  style={{ cursor: "default" }}
                >
                  {/* ホバー判定を列全体に広げる透明矩形（細いバーでも反応させる） */}
                  <rect x={s.cx - s.bw / 2} y={PAD_T} width={s.bw} height={PLOT_H} fill="transparent" />
                  {segs}
                  {label}
                </g>
              );
            })}
          </svg>
          {/* モール凡例 */}
          <div className="mall-legend" style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 8, fontSize: 12, color: "#555" }}>
            {malls.map((m) => (
              <span key={m} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span style={{ width: 10, height: 10, borderRadius: 2, background: mallColor(m), display: "inline-block" }} />
                {m}
              </span>
            ))}
          </div>
        </div>

        {/* ─── 利益推移（3層） ─── */}
        <div className="card">
          <h2>月次利益推移（3層）</h2>
          <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="xMidYMid meet" style={{ width: "100%", height: 220 }}>
            {ticks(profitScale).map((t, i) => (
              <g key={`pg-${i}`}>
                <line x1={PAD_L} y1={t.y} x2={CHART_W - PAD_R} y2={t.y} stroke="#edf2f7" strokeWidth={1} strokeDasharray="3 3" />
                <text x={PAD_L - 6} y={t.y} textAnchor="end" dominantBaseline="middle" fontSize={10} fill="#718096">
                  {fmtYenShort(t.v)}
                </text>
              </g>
            ))}
            <line x1={PAD_L} y1={baseY} x2={CHART_W - PAD_R} y2={baseY} stroke="#cbd5e0" strokeWidth={1} />
            {data.map((d, i) => {
              const s = slots[i];
              const label = (
                <text key={`pl-${i}`} x={s.cx} y={baseY + 14} textAnchor="middle" fontSize={11} fill="#718096">
                  {MONTHS[i]}
                </text>
              );
              if (!isFilled(d)) {
                const bg = d === null ? "#e2e8f0" : "#f0f0f0";
                return (
                  <g key={`pb-${i}`}>
                    <rect x={s.cx - s.bw / 2} y={baseY - 6} width={s.bw} height={6} fill={bg} rx={2} />
                    {label}
                  </g>
                );
              }
              const p = d.profits;
              // 旧 renderProfitChart 同様の段階ゲート
              const gp = p.hasCost ? p.gross : null;
              const mp = p.hasCost && (p.hasAd || p.hasShip) ? p.marginal : null;
              const op = p.hasCost && (p.hasAd || p.hasShip) && p.hasOther ? p.operating : null;
              const opPos = op != null && op >= 0;
              const segDefs: { v: number | null; color: string }[] = [
                { v: gp, color: "#38a169" },
                { v: mp, color: "#d69e2e" },
                { v: op, color: opPos ? "#3182ce" : "#e53e3e" },
              ];
              const present = segDefs.filter((sd) => sd.v != null);
              const n = Math.max(present.length, 1);
              const gap = 2;
              const subW = (s.bw - gap * (n - 1)) / n;
              let drawn = 0;
              const bars = segDefs.map((sd, k) => {
                if (sd.v == null) return null;
                // 負値も絶対値で高さを出し、色だけ赤に切替（赤字を可視化）
                const h = (Math.min(Math.abs(sd.v), profitScale.max) / profitScale.max) * PLOT_H;
                const x = s.cx - s.bw / 2 + drawn * (subW + gap);
                drawn += 1;
                return <rect key={k} x={x} y={baseY - h} width={subW} height={Math.max(h, 0.5)} fill={sd.color} rx={1} />;
              });
              // 旧 ttPayload: 利益内訳（値ありの段階のみ・色ドット付き／営業赤字は赤ラベル）
              const rows: TipRow[] = ([
                gp != null ? { label: "粗利", val: gp, color: "#38a169" } : null,
                mp != null ? { label: "限界利益", val: mp, color: "#d69e2e" } : null,
                op != null ? { label: opPos ? "営業利益" : "営業赤字", val: op, color: opPos ? "#3182ce" : "#e53e3e" } : null,
              ] as (TipRow | null)[]).filter((r): r is TipRow => r != null);
              const show = (e: { clientX: number; clientY: number }) =>
                setTip({ x: e.clientX, y: e.clientY, title: `${MONTHS[i]} 利益内訳`, rows });
              return (
                <g
                  key={`pb-${i}`}
                  onMouseEnter={show}
                  onMouseMove={show}
                  onMouseLeave={() => setTip(null)}
                  style={{ cursor: "default" }}
                >
                  {/* ホバー判定を列全体に広げる透明矩形 */}
                  <rect x={s.cx - s.bw / 2} y={PAD_T} width={s.bw} height={PLOT_H} fill="transparent" />
                  {bars}
                  {label}
                </g>
              );
            })}
          </svg>
          {/* 利益凡例（旧と同一：粗利 / 限界利益 / 営業利益 / 営業赤字） */}
          <div className="mall-legend" style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 8, fontSize: 12, color: "#555" }}>
            {[
              { c: "#38a169", l: "粗利" },
              { c: "#d69e2e", l: "限界利益" },
              { c: "#3182ce", l: "営業利益" },
              { c: "#e53e3e", l: "営業赤字" },
            ].map((x) => (
              <span key={x.l} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span style={{ width: 10, height: 10, borderRadius: 2, background: x.c, display: "inline-block" }} />
                {x.l}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* ─── 月次損益サマリー表 ─── */}
      <div className="card">
        <h2>月次損益サマリー（{year}年度）</h2>
        <div className="table-wrap">
          <table className="monthly-table">
            <thead>
              <tr>
                <th>項目</th>
                {MONTHS.map((m) => (
                  <th key={m}>{m}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rowDefs.map((rd, ri) => (
                <tr key={rd.label} className={rd.cls}>
                  <td>{rd.label}</td>
                  {data.map((d, i) => {
                    // 未来月(null): 売上行(最初の行)にだけ「予定」、他行は空セル
                    if (d === null) {
                      return (
                        <td key={i} className="future-cell">
                          {ri === 0 ? "予定" : ""}
                        </td>
                      );
                    }
                    if (!isFilled(d)) {
                      return (
                        <td key={i} className="muted">
                          —
                        </td>
                      );
                    }
                    return <td key={i}>{rd.fn(d.profits)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 旧 chart-tooltip-floating: バーホバー時のみ fixed 配置で表示 */}
      {tip && (
        <div className="sr-chart-tooltip" style={tipPos({ clientX: tip.x, clientY: tip.y })}>
          <div className="tt-title">{tip.title}</div>
          {tip.total != null && (
            <div className="tt-row">
              <span className="tt-label">合計</span>
              <span className="tt-val">{fmtYen(tip.total)}</span>
            </div>
          )}
          {tip.rows.map((r, k) => (
            <div className="tt-row" key={`${r.label}-${k}`}>
              <span className="tt-label">
                {r.color && <span className="tt-dot" style={{ background: r.color }} />}
                {r.label}
              </span>
              <span className="tt-val">{fmtYen(r.val)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
