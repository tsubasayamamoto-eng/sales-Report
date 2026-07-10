"use client";
/**
 * 3ペイン・シェルの左ペイン（ツール選択）。CROSS MALL 風の縦ナビ。
 * apps は AppShell が /api/app-status から一度だけ取得して渡す（重複 fetch 回避＋タイトル導出と共有）。
 * migrated アプリは next/link の <Link>（クライアント遷移）。
 * legacy アプリは外部サイトへ別タブ（教材版では未使用。app-catalog.ts の LEGACY_BASE 参照）。
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { linkFor, type AppCard } from "@/lib/app-catalog";

function isActivePath(pathname: string, appId: string): boolean {
  return pathname === `/${appId}` || pathname.startsWith(`/${appId}/`);
}

export function ToolNav({
  apps,
  className,
  onNavigate,
}: {
  apps: AppCard[];
  className?: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const categories = [...new Set(apps.map((a) => a.category ?? "その他"))];
  const homeActive = pathname === "/";

  return (
    <nav aria-label="ツール一覧" className={`flex flex-col bg-white ${className ?? ""}`}>
      <div className="flex-1 overflow-y-auto px-2 py-3">
        {/* ホーム（アプリ・ランチャー） */}
        <Link
          href="/"
          onClick={onNavigate}
          aria-current={homeActive ? "page" : undefined}
          className={`mb-1 flex items-center gap-2 rounded-md px-3 py-2 text-sm font-semibold transition ${
            homeActive
              ? "bg-[#232f3e] text-white"
              : "text-[#232f3e] hover:bg-[#f0f3f7]"
          }`}
        >
          <span className="text-base" aria-hidden="true">🏠</span>
          <span>ホーム</span>
        </Link>

        {categories.map((cat) => {
          const catApps = apps.filter((a) => (a.category ?? "その他") === cat);
          if (catApps.length === 0) return null;
          return (
            <div key={cat} className="mt-4">
              <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#9aa6b2]">
                {cat}
              </div>
              <ul className="space-y-0.5">
                {catApps.map((app) => {
                  const { url, external } = linkFor(app);
                  const active = !external && isActivePath(pathname, app.id);
                  const inner = (
                    <>
                      <span className="w-5 shrink-0 text-center text-base" aria-hidden="true">
                        {app.icon ?? "🧰"}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{app.name}</span>
                      {external && (
                        <span className="shrink-0 text-[11px] text-[#9aa6b2]" aria-hidden="true">
                          ↗
                        </span>
                      )}
                    </>
                  );
                  const cls = `flex items-center gap-2 rounded-md px-3 py-1.5 text-[13px] transition ${
                    active
                      ? "bg-[#e8f0fb] font-semibold text-[#146eb4] ring-1 ring-[#cfe0f5]"
                      : "text-[#3a4654] hover:bg-[#f0f3f7]"
                  }`;
                  return (
                    <li key={app.id}>
                      {external ? (
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`${app.name}（外部サイト・別タブで開く）`}
                          className={cls}
                        >
                          {inner}
                        </a>
                      ) : (
                        <Link
                          href={url}
                          onClick={onNavigate}
                          aria-current={active ? "page" : undefined}
                          className={cls}
                        >
                          {inner}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </nav>
  );
}
