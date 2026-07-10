"use client";
import Link from "next/link";
import { useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { InsideShellContext, SHELL_HEADER_ACTIONS_ID } from "@/components/shell/shell-context";
import "./app-header.css";

/**
 * 各ツール用の共通ヘッダー（教材版）。
 * シェル内(insideShell)では、ダークバーは GlobalHeader が担うので描画せず、per-app の right アクションだけを
 * GlobalHeader 内のスロットへ portal する。シェル外（将来の /dev 等）では簡易ヘッダーを描画する。
 *
 * 元リポはここにログイン名・権限バッジ・管理者パネル・ログアウトがあったが、教材版は認証なしのため外した。
 */
export function AppHeader({ title, right }: { title?: string; right?: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const insideShell = useContext(InsideShellContext);
  useEffect(() => {
    setMounted(true);
  }, []);

  // シェル内: ダークバーは GlobalHeader が担うので描画しない。right アクションだけスロットへ portal。
  if (insideShell) {
    if (!mounted || !right) return null;
    const slot = typeof document !== "undefined" ? document.getElementById(SHELL_HEADER_ACTIONS_ID) : null;
    return slot ? createPortal(right, slot) : null;
  }

  return (
    <header className="app-header">
      <div className="header-left">
        <Link href="/" className="header-logo">
          Seller Tools 教材版
        </Link>
        {title ? (
          <>
            <span className="header-sep">/</span>
            <span className="header-title">{title}</span>
          </>
        ) : (
          <span className="header-title header-subtitle">売上レポート教材</span>
        )}
      </div>
      {right && <div className="flex items-center gap-3 text-sm">{right}</div>}
    </header>
  );
}
