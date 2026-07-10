"use client";
/** 売上レポート — 旧 apps/sales_report_app の Next.js 移植版。ハッシュルーティング維持。 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { AppHeader } from "@/components/AppHeader";
import { getSession, type ClientSession } from "@/lib/api-client";
import { useConsultantGuard } from "@/lib/use-consultant-guard";
import { salesReportApi } from "@/lib/sales-report/api";
import type { SaleRow } from "@/lib/sales-report/types";
import { DashboardView } from "@/components/sales-report/DashboardView";
import { MonthlyView } from "@/components/sales-report/MonthlyView";
import { ItemsDailyView } from "@/components/sales-report/ItemsDailyView";
import { ProductSalesView } from "@/components/sales-report/ProductSalesView";
import "@/components/sales-report/sales-report.css";

type Route =
  | { view: "dashboard" }
  | { view: "monthly" }
  | { view: "items" }
  | { view: "product"; sku: string; isComponent: boolean };

function parseHash(): Route {
  const h = typeof window === "undefined" ? "" : window.location.hash.replace(/^#/, "");
  if (h.startsWith("product-sales/")) {
    const [path, query] = h.slice("product-sales/".length).split("?");
    const sku = decodeURIComponent(path || "");
    const isComponent = new URLSearchParams(query || "").get("c") === "1";
    return { view: "product", sku, isComponent };
  }
  if (h === "monthly") return { view: "monthly" };
  if (h === "items-sales") return { view: "items" };
  return { view: "dashboard" };
}

export default function SalesReportPage() {
  useConsultantGuard("sales_report_app");
  const [mounted, setMounted] = useState(false);
  const [session, setSess] = useState<ClientSession | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- SSR ハイドレーション後にクライアント状態を読むためのマウント判定（意図的・旧V1挙動）
    setMounted(true);
    setSess(getSession());
  }, []);
  if (!mounted) return null;
  if (!session) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#232f3e] text-white">
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- 未ログイン時のダッシュボード復帰は AppShell の認証ゲートを再実行させるため意図的にフルリロード（Link のクライアント遷移では再ゲートされない） */}
        <a href="/" className="rounded bg-[#ff9900] px-4 py-2 font-bold text-[#232f3e]">
          ログインページへ
        </a>
      </div>
    );
  }
  return <Inner session={session} />;
}

function Inner({ session }: { session: ClientSession }) {
  const canEdit = session.role === "editor" || session.role === "admin";
  const [allSales, setAllSales] = useState<SaleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>({ view: "dashboard" });

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 外部状態(props/hash/storage)を React state へ同期する意図的な effect（挙動不変・構造変更は保留）
    setRoute(parseHash());
    const onHash = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sales, ads] = await Promise.all([salesReportApi.getAll(), salesReportApi.listDailyAds()]);
      // (date,mall) の広告費を ad_cost=null の行にだけ注入（手動値は上書きしない）
      const adMap = new Map<string, number>();
      for (const a of ads.rows || []) adMap.set(`${a.date}|${a.mall_type}`, Number(a.ad_cost) || 0);
      for (const s of sales) {
        if (s.ad_cost == null) {
          const v = adMap.get(`${s.date}|${s.mall_type}`);
          if (v != null) s.ad_cost = v;
        }
      }
      setAllSales(sales);
      setLoadError(null);
    } catch (e) {
      // 失敗時は前回値を保持（黙って空にしない）。初回失敗はビュー側でエラー表示する。
      const msg = e instanceof Error ? e.message : "読込に失敗しました";
      setLoadError(msg);
      toast.error(`売上データの読込に失敗しました: ${msg}`);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- マウント/依存変更時のデータ取得（load 内の setLoading 同期呼びは初期スピナー表示のため意図的）
    load();
  }, [load]);

  // 一覧でクリックした行の名前/コード（詳細ヘッダーに使う。v1 は構成品名を出す）。
  const [clicked, setClicked] = useState<{ name?: string | null; code?: string | null }>({});

  function go(hash: string) {
    window.location.hash = hash;
  }

  return (
    <div className="sales-report-app">
      <AppHeader title="売上レポート" />
      <div className="nav-tabs">
        <button type="button" aria-pressed={route.view === "dashboard"} className={`nav-tab ${route.view === "dashboard" ? "active" : ""}`} onClick={() => go("")}>
          📊 日別売上
        </button>
        <button type="button" aria-pressed={route.view === "monthly"} className={`nav-tab ${route.view === "monthly" ? "active" : ""}`} onClick={() => go("monthly")}>
          📅 月別売上
        </button>
        <button type="button" aria-pressed={route.view === "items" || route.view === "product"} className={`nav-tab ${route.view === "items" || route.view === "product" ? "active" : ""}`} onClick={() => go("items-sales")}>
          📈 商品別売上
        </button>
      </div>
      <div className="view">
        {loading ? (
          <p className="muted">読み込み中…</p>
        ) : loadError && allSales.length === 0 ? (
          <div className="muted">
            <p>売上データの読込に失敗しました（{loadError}）</p>
            <button type="button" className="nav-tab" onClick={load}>
              🔄 再読み込み
            </button>
          </div>
        ) : route.view === "dashboard" ? (
          <DashboardView allSales={allSales} canEdit={canEdit} />
        ) : route.view === "monthly" ? (
          <MonthlyView allSales={allSales} />
        ) : route.view === "items" ? (
          <ItemsDailyView
            onOpenProduct={(sku, isComp, name, code) => {
              setClicked({ name, code });
              go(`product-sales/${encodeURIComponent(sku)}?c=${isComp ? 1 : 0}`);
            }}
          />
        ) : (
          <ProductSalesView
            sku={route.sku}
            isComponent={route.isComponent}
            initialName={clicked.name}
            initialCode={clicked.code}
            onBack={() => go("items-sales")}
          />
        )}
      </div>
      <Toaster />
    </div>
  );
}
