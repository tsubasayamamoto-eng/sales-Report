"use client";

/**
 * ホーム＝アプリ・ランチャー（教材版）。
 * シェル（左 ToolNav・ヘッダー）は AppShell が担うので、ここは中央コンテンツとして
 * app_status に登録された production アプリをカード一覧で表示する。
 *
 * 元リポは「広告バナー＋ワーカー稼働状況ボード」だったが、教材版は常駐 worker を持たないため、
 * 純粋なアプリ・ランチャーに置き換えている。新しいアプリを追加すると（app_status に1行 INSERT
 * すれば）ここと左ナビに自動で出る。
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { getSession, getToken } from "@/lib/api-client";
import { linkFor, ICON_BG, type AppCard } from "@/lib/app-catalog";

export default function HomePage() {
  const [mounted, setMounted] = useState(false);
  const [apps, setApps] = useState<AppCard[]>([]);

  useEffect(() => {
    setMounted(true);
    const sess = getSession();
    if (!sess) return;
    fetch("/api/app-status", { headers: { "x-auth-token": getToken() } })
      .then((r) => (r.ok ? r.json() : []))
      .then((list: AppCard[]) => setApps(list.filter((a) => a.status === "production")))
      .catch(() => setApps([]));
  }, []);

  if (!mounted) return null;

  return (
    <main className="mx-auto w-full max-w-[1100px] px-4 py-8 sm:px-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-[#232f3e]">Seller Tools 教材版</h1>
        <p className="mt-1 text-[14px] text-[#555]">
          EC の売上データ可視化を学ぶためのマルチアプリ教材です。下のカード、または左のメニューから各ツールを開けます。
        </p>
      </div>

      {apps.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#cfd6dd] bg-white p-8 text-center text-[14px] text-[#888]">
          アプリがまだ登録されていません（<code>data/migrations</code> の app_status を確認してください）。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {apps.map((app) => {
            const { url, external } = linkFor(app);
            const bg = (app.iconColor && ICON_BG[app.iconColor]) || "#eef2f6";
            const inner = (
              <>
                <div
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-lg text-2xl"
                  style={{ background: bg }}
                  aria-hidden="true"
                >
                  {app.icon ?? "🧰"}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#232f3e]">{app.name}</span>
                    {app.tag && (
                      <span className="rounded bg-[#e6f9ee] px-1.5 py-0.5 text-[10px] font-semibold text-[#2d7d46]">
                        {app.tag}
                      </span>
                    )}
                  </div>
                  {app.desc && <p className="mt-0.5 text-[12px] text-[#666] line-clamp-2">{app.desc}</p>}
                </div>
              </>
            );
            const cls =
              "flex items-start gap-3 rounded-lg border border-[#e3e8ee] bg-white p-4 shadow-sm transition hover:border-[#146eb4] hover:shadow";
            return external ? (
              <a key={app.id} href={url} target="_blank" rel="noopener noreferrer" className={cls}>
                {inner}
              </a>
            ) : (
              <Link key={app.id} href={url} className={cls}>
                {inner}
              </Link>
            );
          })}
        </div>
      )}
    </main>
  );
}
