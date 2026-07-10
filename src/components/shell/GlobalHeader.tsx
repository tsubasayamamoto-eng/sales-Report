"use client";
/**
 * マルチアプリ・シェル共通のグローバルヘッダー（教材版）。
 * Amazon ダークブルー #232f3e / ロゴ #ff9900。app-header.css をそのまま再利用する。
 *
 * 元リポはここにログイン名・権限バッジ・管理者パネル・ログアウト・AI トグルを置いていたが、
 * 教材版は認証なし・2ペインのため、ロゴ／タイトル／（モバイル用）左ナビ開閉と
 * per-app の right アクション portal スロットだけに簡略化している。
 */
import Link from "next/link";
import { SHELL_HEADER_ACTIONS_ID } from "./shell-context";
import "@/components/app-header.css";

export function GlobalHeader({
  title,
  onToggleNav,
  navOpen,
}: {
  title?: string;
  onToggleNav?: () => void;
  navOpen?: boolean;
}) {
  return (
    <header className="app-header">
      <div className="header-left">
        {/* モバイル: 左ナビ開閉（md 以上は ToolNav 常時表示なので隠す） */}
        {onToggleNav && (
          <button
            type="button"
            aria-label="ツール一覧"
            aria-expanded={!!navOpen}
            onClick={onToggleNav}
            className="md:hidden -ml-1 mr-1 grid h-11 w-11 place-items-center rounded text-white/90 hover:bg-white/10"
          >
            ☰
          </button>
        )}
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
      <div className="flex items-center gap-3 text-sm">
        {/* per-app AppHeader が right アクションを portal するスロット（ダークバー上＝白文字スタイルが活きる） */}
        <div id={SHELL_HEADER_ACTIONS_ID} className="flex items-center gap-2" />
      </div>
    </header>
  );
}
