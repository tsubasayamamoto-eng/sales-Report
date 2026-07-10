"use client";
/**
 * マルチアプリ・シェル（教材版・2ペイン）。
 * ルート server layout（src/app/layout.tsx）が {children} を包んで一度だけマウントする。
 * 左 ToolNav は children の隣に常駐し、ツール間の <Link> 遷移でアンマウントされない。
 *
 * 元の seller-tools-v2 はログイン・権限ロール・右 AI ペインを持つ 3ペイン構成だったが、
 * 教材版は「ローカル単独・認証なし」のため、ログインゲートと右 AI ペインを外して
 * 「ヘッダー＋左ナビ＋中央」の 2ペインに簡略化している。
 *
 * Next 16: レイアウトはナビゲーション間で state を保持する。usePathname を読む client 側ゆえ
 * AppShell 自身は遷移ごとに再レンダリングするが、ペインを pathname で key しないため子の state は維持される。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { getSession, type ClientSession } from "@/lib/api-client";
import type { AppCard } from "@/lib/app-catalog";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { GlobalHeader } from "./GlobalHeader";
import { ToolNav } from "./ToolNav";
import { InsideShellContext } from "./shell-context";

function isPassthrough(pathname: string): boolean {
  // 将来の非ツール専用ルートはここに追加する。
  return pathname === "/dev" || pathname.startsWith("/dev/");
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  const [session, setSession] = useState<ClientSession | null>(null);
  const [apps, setApps] = useState<AppCard[]>([]);
  const [navOpen, setNavOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);

  const toggleNav = useCallback(() => setNavOpen((v) => !v), []);
  const closeDrawers = useCallback(() => setNavOpen(false), []);
  // モバイルドロワー開放中はフォーカストラップ＋Esc閉じ（デスクトップは静的列ゆえ open=false で無効）。
  useFocusTrap(navRef, navOpen, closeDrawers);

  useEffect(() => {
    setMounted(true);
    setSession(getSession());
  }, []);

  const loadApps = useCallback(async (sess: ClientSession) => {
    try {
      const res = await fetch("/api/app-status", { headers: { "x-auth-token": sess.token } });
      if (!res.ok) return;
      const published = ((await res.json()) as AppCard[]).filter((a) => a.status === "production");
      setApps(published);
    } catch {
      /* ナビは空のままでも children は描画する */
    }
  }, []);

  useEffect(() => {
    if (session) loadApps(session);
  }, [session, loadApps]);

  // 遷移したらモバイルのドロワーは閉じる。
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  // /dev 等はシェル無しで素通し。
  if (isPassthrough(pathname)) return <>{children}</>;

  // マウント前は最低限ヘッダーバーだけ描画する（初回フラッシュ抑制）。
  if (!mounted) {
    return (
      <div className="flex h-[100dvh] flex-col">
        <GlobalHeader title={undefined} />
        <div className="flex-1 bg-[#f4f6f9]" />
      </div>
    );
  }

  const seg = pathname.split("/")[1] || "";
  const currentApp = apps.find((a) => a.id === seg) ?? null;
  const title = currentApp?.name;

  return (
    <div className="flex h-[100dvh] flex-col">
      <GlobalHeader title={title} onToggleNav={toggleNav} navOpen={navOpen} />
      {/* relative にして、モバイルドロワー(absolute)をヘッダーの下＝この行の高さに収める。 */}
      <div className="relative flex min-h-0 flex-1">
        {/* 左ペイン: md+ は静的列・それ未満はオフキャンバス・ドロワー */}
        <div
          ref={navRef}
          tabIndex={-1}
          role={navOpen ? "dialog" : undefined}
          aria-modal={navOpen ? true : undefined}
          aria-label="ツール一覧"
          className={`absolute inset-y-0 left-0 z-50 w-[80%] max-w-[300px] border-r bg-white shadow-xl outline-none transition-transform md:static md:z-auto md:w-[260px] md:shadow-none ${
            navOpen ? "translate-x-0" : "-translate-x-full"
          } md:!translate-x-0`}
        >
          <ToolNav apps={apps} className="h-full" onNavigate={closeDrawers} />
        </div>

        {/* 中央ペイン: 外殻(relative)=ツールの全画面オーバーレイ(absolute inset-0)の包含ブロック、
            内側(overflow-auto)=ツール内容のスクロール層。 */}
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <div className="h-full overflow-auto bg-[#f4f6f9]">
            {/* シェル内では AppHeader はダークバーを描画せず right アクションのみ portal する */}
            <InsideShellContext.Provider value={true}>{children}</InsideShellContext.Provider>
          </div>
        </div>

        {/* モバイル・ドロワーの背景（タップで閉じる・ヘッダー下のみ） */}
        {navOpen && (
          <button
            type="button"
            aria-label="閉じる"
            onClick={closeDrawers}
            className="absolute inset-0 z-40 bg-black/30 md:hidden"
          />
        )}
      </div>
    </div>
  );
}
