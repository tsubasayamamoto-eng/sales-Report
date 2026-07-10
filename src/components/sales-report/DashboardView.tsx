"use client";
/** ダッシュボード（日別売上ピボット + 月間目標）。旧 renderDashboard/renderDashboardTargets。 */
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { salesReportApi } from "@/lib/sales-report/api";
import { computeProfits, feeRateFor, fmtYen, mallColor, MALLS, TARGET_MALLS } from "@/lib/sales-report/format";
import type { SaleRow, TargetMap } from "@/lib/sales-report/types";

const profitStyle = (v: number | null, pos: string) =>
  v == null ? undefined : ({ color: v >= 0 ? pos : "#dc2626", fontWeight: 600 } as const);

function ym(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function lastDayOfMonth(ymStr: string): string {
  const [y, m] = ymStr.split("-").map(Number);
  return `${ymStr}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
}
/** from〜to の全日を昇順で生成（取込の無い日も含める）。 */
function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const d = new Date(fy, fm - 1, fd);
  const end = new Date(ty, tm - 1, td);
  let guard = 0;
  while (d <= end && guard++ < 400) {
    out.push(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
    );
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export function DashboardView({ allSales, canEdit }: { allSales: SaleRow[]; canEdit: boolean }) {
  const [month, setMonth] = useState(() => ym(new Date()));
  const [mode, setMode] = useState<"month" | "custom">("month");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [targets, setTargets] = useState<TargetMap>({});
  const [open, setOpen] = useState<Set<string>>(new Set());

  const loadTargets = useCallback(async () => {
    try {
      setTargets(await salesReportApi.getTargets(month));
    } catch {
      setTargets({});
    }
  }, [month]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- マウント/依存変更時のデータ取得（load 内の setLoading 同期呼びは初期スピナー表示のため意図的）
    loadTargets();
  }, [loadTargets]);

  // 表示範囲: 月単位（当月 1 日〜末日）or カスタム範囲（from〜to）
  const range = useMemo(() => {
    if (mode === "custom" && customFrom && customTo && customFrom <= customTo)
      return { from: customFrom, to: customTo };
    return { from: `${month}-01`, to: lastDayOfMonth(month) };
  }, [mode, customFrom, customTo, month]);

  const rows = useMemo(
    () => allSales.filter((s) => (s.date || "") >= range.from && (s.date || "") <= range.to),
    [allSales, range.from, range.to],
  );
  // 範囲内の全日を昇順生成（取込の無い日も — で表示。旧 renderDashboard と同じ）
  const allDays = useMemo(() => daysBetween(range.from, range.to), [range.from, range.to]);
  const byDate = useMemo(() => {
    const m = new Map<string, SaleRow[]>();
    for (const r of rows) {
      const arr = m.get(r.date) || [];
      arr.push(r);
      m.set(r.date, arr);
    }
    return allDays.map((d) => [d, m.get(d) || []] as [string, SaleRow[]]);
  }, [rows, allDays]);

  // ピボット列: 標準4モール固定（Amazon/楽天/Yahoo/Qoo10）+ データのある追加モールを後置
  const malls = useMemo(() => {
    const ordered = [...TARGET_MALLS];
    const extra = new Set<string>();
    for (const r of rows) {
      const mt = r.mall_type || "その他";
      if (!ordered.includes(mt) && (Number(r.sales) || 0) !== 0) extra.add(mt);
    }
    MALLS.forEach((m) => { if (extra.has(m) && !ordered.includes(m)) ordered.push(m); });
    extra.forEach((m) => { if (!ordered.includes(m)) ordered.push(m); });
    return ordered;
  }, [rows]);
  const colSpan = malls.length + 2;
  const rangeByMall = useMemo(() => {
    const map: Record<string, SaleRow[]> = {};
    for (const r of rows) (map[r.mall_type || "その他"] ||= []).push(r);
    return map;
  }, [rows]);
  const toggle = (date: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(date)) n.delete(date);
      else n.add(date);
      return n;
    });

  // 目標: モール別売上
  const salesByMall: Record<string, number> = {};
  for (const r of rows) salesByMall[r.mall_type] = (salesByMall[r.mall_type] || 0) + (Number(r.sales) || 0);

  async function saveTarget(mall: string, v: string) {
    try {
      await salesReportApi.setTarget(month, mall, Number(v) || 0);
      toast.success("目標を保存しました");
      await loadTargets();
    } catch (e) {
      toast.error("保存失敗: " + (e instanceof Error ? e.message : ""));
    }
  }

  function shiftMonth(delta: number) {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(ym(d));
  }

  return (
    <div>
      <h1 style={{ margin: "0 0 12px" }}>売上推移</h1>
      {mode === "month" && (
        <>
          <div className="targets-title" style={{ margin: "0 0 8px" }}>
            月間売上目標 ({month})
          </div>

          <div className="target-cards">
            {TARGET_MALLS.map((mall) => {
              const actual = salesByMall[mall] || 0;
              const target = Number(targets[mall]) || 0;
              const rate = target > 0 ? (actual / target) * 100 : null;
              const barPct = Math.min(100, Math.max(0, rate || 0));
              const rateCls =
                rate == null ? "rate-none" : rate >= 100 ? "rate-achieved" : rate >= 80 ? "rate-near" : "rate-low";
              const color = mallColor(mall);
              return (
                <div className="target-card" key={mall}>
                  <div className="target-head">
                    <span className="target-mall-dot" style={{ background: color }} />
                    <span className="target-mall-name">{mall}</span>
                  </div>
                  <div className="target-row">
                    <span className="target-key">目標</span>
                    {/* 旧 renderDashboardTargets: 編集不可ロールでも readonly の input を表示（value=target||''・placeholder="0"） */}
                    <span className="target-input-wrap">
                      <span className="target-yen">¥</span>
                      <input
                        type="number"
                        min={0}
                        step={1000}
                        className="target-input"
                        defaultValue={target || ""}
                        placeholder="0"
                        readOnly={!canEdit}
                        onBlur={
                          canEdit
                            ? (e) => {
                                if (Number(e.target.value) !== target) saveTarget(mall, e.target.value);
                              }
                            : undefined
                        }
                      />
                    </span>
                  </div>
                  <div className="target-row">
                    <span className="target-key">実績</span>
                    <span className="target-actual">{fmtYen(actual)}</span>
                  </div>
                  <div className="target-bar-wrap">
                    <div className={`target-bar ${rateCls}`} style={{ width: `${barPct}%`, background: color }} />
                  </div>
                  <div className={`target-rate ${rateCls}`}>
                    {rate == null ? "達成率 —" : `達成率 ${rate.toFixed(1)}%`}
                  </div>
                </div>
              );
            })}
            {(() => {
              const totalTarget = TARGET_MALLS.reduce((s, m) => s + (Number(targets[m]) || 0), 0);
              const totalActual = TARGET_MALLS.reduce((s, m) => s + (salesByMall[m] || 0), 0);
              const rate = totalTarget > 0 ? (totalActual / totalTarget) * 100 : null;
              const barPct = Math.min(100, Math.max(0, rate || 0));
              const rateCls =
                rate == null ? "rate-none" : rate >= 100 ? "rate-achieved" : rate >= 80 ? "rate-near" : "rate-low";
              return (
                <div className="target-card target-card-total">
                  <div className="target-head">
                    <span className="target-mall-name">4モール合計</span>
                  </div>
                  <div className="target-row">
                    <span className="target-key">目標</span>
                    <span className="target-actual">{fmtYen(totalTarget)}</span>
                  </div>
                  <div className="target-row">
                    <span className="target-key">実績</span>
                    <span className="target-actual">{fmtYen(totalActual)}</span>
                  </div>
                  <div className="target-bar-wrap">
                    <div className={`target-bar ${rateCls}`} style={{ width: `${barPct}%`, background: "#232f3e" }} />
                  </div>
                  <div className={`target-rate ${rateCls}`}>
                    {rate == null ? "達成率 —" : `達成率 ${rate.toFixed(1)}%`}
                  </div>
                </div>
              );
            })()}
          </div>
        </>
      )}

      <div className="toolbar" style={{ alignItems: "center" }}>
        <button type="button"
          className={`btn ${mode === "month" ? "btn-primary" : ""}`}
          onClick={() => setMode("month")}
        >
          月単位
        </button>
        <button type="button"
          className={`btn ${mode === "custom" ? "btn-primary" : ""}`}
          onClick={() => {
            if (!customFrom) setCustomFrom(`${month}-01`);
            if (!customTo) setCustomTo(lastDayOfMonth(month));
            setMode("custom");
          }}
        >
          カスタム範囲
        </button>
        {mode === "month" ? (
          <>
            <button type="button" className="btn" onClick={() => shiftMonth(-1)}>
              ← 前月
            </button>
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            <button type="button" className="btn" onClick={() => shiftMonth(1)}>
              次月 →
            </button>
          </>
        ) : (
          <>
            <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            <span style={{ alignSelf: "center" }}>〜</span>
            <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
          </>
        )}
        <span className="muted" style={{ marginLeft: "auto" }}>
          {range.from} 〜 {range.to}
        </span>
      </div>

      <div className="table-wrap pivot-wrap">
          <table>
            <thead>
              <tr>
                <th>日付</th>
                {malls.map((m) => (
                  <th key={m} style={{ color: mallColor(m) }}>{m}</th>
                ))}
                <th>合計</th>
              </tr>
            </thead>
            <tbody>
              {byDate.length === 0 ? (
                <tr>
                  <td colSpan={colSpan} className="empty">データがありません</td>
                </tr>
              ) : (
                byDate.map(([date, dayRows]) => {
                  const cellByMall: Record<string, SaleRow[]> = {};
                  for (const r of dayRows) (cellByMall[r.mall_type || "その他"] ||= []).push(r);
                  const isOpen = open.has(date);
                  return (
                    <Fragment key={date}>
                      <tr>
                        <td>
                          <span className="link" onClick={() => toggle(date)}>
                            {isOpen ? "▼" : "▶"} {date}
                          </span>
                        </td>
                        {malls.map((m) => (
                          <PivotCell key={m} items={cellByMall[m]} />
                        ))}
                        <PivotCell items={dayRows} isTotal />
                      </tr>
                      {isOpen &&
                        (dayRows.length > 0 ? (
                          <DetailRow date={date} cellByMall={cellByMall} malls={malls} colSpan={colSpan} />
                        ) : (
                          <tr>
                            <td colSpan={colSpan} className="empty">この日のデータはありません</td>
                          </tr>
                        ))}
                    </Fragment>
                  );
                })
              )}
            </tbody>
            <tfoot>
              <tr className="total">
                <td><strong>期間合計</strong></td>
                {malls.map((m) => (
                  <PivotCell key={m} items={rangeByMall[m]} />
                ))}
                <PivotCell items={rows} isTotal />
              </tr>
            </tfoot>
          </table>
      </div>
    </div>
  );
}

/** ピボットセル: 売上 + 粗利（±色付き）。データ無し/売上0かつ原価無しは「—」。旧 pivotCellHtml。 */
function PivotCell({ items, isTotal }: { items: SaleRow[] | undefined; isTotal?: boolean }) {
  const bg = isTotal ? { background: "#f7fafc" } : undefined;
  if (!items || items.length === 0) return <td style={{ textAlign: "right", ...bg }}>—</td>;
  const p = computeProfits(items);
  if (p.sales === 0 && !p.hasCost) return <td style={{ textAlign: "right", ...bg }}>—</td>;
  return (
    <td style={{ textAlign: "right", ...bg }}>
      <div>{fmtYen(p.sales)}</div>
      {p.hasCost ? (
        <div style={{ fontSize: 11, color: p.gross >= 0 ? "#15803d" : "#dc2626" }}>
          {p.gross >= 0 ? "+" : ""}
          {fmtYen(p.gross)}
        </div>
      ) : (
        <div style={{ fontSize: 11 }} className="muted">—</div>
      )}
    </td>
  );
}

/** 日付展開時の 12 列 3 階層損益（モール明細 + 合計行）。旧 renderDateDetail。 */
function DetailRow({
  date,
  cellByMall,
  malls,
  colSpan,
}: {
  date: string;
  cellByMall: Record<string, SaleRow[]>;
  malls: string[];
  colSpan: number;
}) {
  const allItems = malls.flatMap((m) => cellByMall[m] || []);
  const p = computeProfits(allItems);
  const hasMarg = p.hasCost && (p.hasAd || p.hasShip);
  const hasOp = hasMarg && p.hasOther;
  return (
    <tr>
      <td colSpan={colSpan} style={{ background: "#fafbfc", padding: 10 }}>
        <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>{date} の詳細</div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>モール</th>
                <th>売上</th>
                <th>販売数</th>
                <th>原価</th>
                <th>手数料</th>
                <th>粗利</th>
                <th>広告費</th>
                <th>荷造運賃</th>
                <th>限界利益</th>
                <th>その他経費</th>
                <th>営業利益</th>
                <th>備考</th>
              </tr>
            </thead>
            <tbody>
              {malls.flatMap((mall) =>
                (cellByMall[mall] || []).map((item) => {
                  const sales = Number(item.sales) || 0;
                  const fee = sales * feeRateFor(item.mall_type || mall);
                  const cost = item.cost != null ? Number(item.cost) : null;
                  const ad = item.ad_cost != null ? Number(item.ad_cost) : null;
                  const ship = item.shipping_cost != null ? Number(item.shipping_cost) : null;
                  const other = item.other_expenses != null ? Number(item.other_expenses) : null;
                  const gross = cost != null ? sales - cost - fee : null;
                  const marginal = gross != null && (ad != null || ship != null) ? gross - (ad || 0) - (ship || 0) : null;
                  const operating = marginal != null && other != null ? marginal - other : null;
                  return (
                    <tr key={item.id}>
                      <td>
                        <span className="dot" style={{ background: mallColor(mall) }} />
                        {mall}
                      </td>
                      <td>{fmtYen(sales)}</td>
                      <td>{item.units != null ? Number(item.units).toLocaleString() : "—"}</td>
                      <td>{cost != null ? fmtYen(cost) : "—"}</td>
                      <td>{fmtYen(fee)}</td>
                      <td style={profitStyle(gross, "#15803d")}>{gross != null ? fmtYen(gross) : "—"}</td>
                      <td>{ad != null ? fmtYen(ad) : "—"}</td>
                      <td>{ship != null ? fmtYen(ship) : "—"}</td>
                      <td style={profitStyle(marginal, "#b45309")}>{marginal != null ? fmtYen(marginal) : "—"}</td>
                      <td>{other != null ? fmtYen(other) : "—"}</td>
                      <td style={profitStyle(operating, "#2563eb")}>{operating != null ? fmtYen(operating) : "—"}</td>
                      <td style={{ textAlign: "left" }}>{item.note || ""}</td>
                    </tr>
                  );
                }),
              )}
              <tr className="total">
                <td><strong>合計</strong></td>
                <td><strong>{fmtYen(p.sales)}</strong></td>
                <td><strong>{p.units.toLocaleString()}</strong></td>
                <td><strong>{p.hasCost ? fmtYen(p.cost) : "—"}</strong></td>
                <td><strong>{fmtYen(p.fee)}</strong></td>
                <td><strong>{p.hasCost ? fmtYen(p.gross) : "—"}</strong></td>
                <td><strong>{p.hasAd ? fmtYen(p.ad) : "—"}</strong></td>
                <td><strong>{p.hasShip ? fmtYen(p.ship) : "—"}</strong></td>
                <td><strong>{hasMarg ? fmtYen(p.marginal) : "—"}</strong></td>
                <td><strong>{p.hasOther ? fmtYen(p.other) : "—"}</strong></td>
                <td><strong>{hasOp ? fmtYen(p.operating) : "—"}</strong></td>
                <td></td>
              </tr>
            </tbody>
          </table>
        </div>
      </td>
    </tr>
  );
}
