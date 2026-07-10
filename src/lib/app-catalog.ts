/**
 * ダッシュボードのアプリ・カタログ共通型とリンク解決。
 * 旧 src/app/page.tsx に inline 定義されていたものを ToolNav / AppShell / 中央ホームで共有するため抽出。
 */

/**
 * 未移行（residency='legacy'）アプリの外部リンク先ベース URL。
 * 教材版では全アプリが residency='migrated' のためこの分岐は使われない（ダミー値）。
 * 元リポでは旧サイトの URL が入っていた。
 */
export const LEGACY_BASE = "https://legacy.example.com";

/** 旧 index.html の .card-icon.<color> 背景色。 */
export const ICON_BG: Record<string, string> = {
  orange: "#fff3e0",
  blue: "#e3f0ff",
  green: "#e6f9ee",
  purple: "#f0eaff",
  red: "#ffeaea",
};

/** 旧 index.html の .card-tag.<tagClass> 色。 */
export const TAG_STYLE: Record<string, { background: string; color: string }> = {
  "tag-ad": { background: "#fff3cd", color: "#7a4f00" },
  "tag-report": { background: "#d0e8ff", color: "#005a8e" },
  "tag-wip": { background: "#f0f0f0", color: "#999" },
};

export interface AppCard {
  id: string;
  name: string;
  href: string;
  icon: string | null;
  iconColor: string | null;
  tag: string | null;
  tagClass: string | null;
  desc: string | null;
  category: string | null;
  status: string;
  residency: "migrated" | "legacy";
}

export function linkFor(app: AppCard): { url: string; external: boolean } {
  if (app.residency === "migrated") return { url: `/${app.id}`, external: false };
  // href は "invoice_app/index.html" のような相対形。旧サイトの絶対 URL に組み替える。
  return { url: `${LEGACY_BASE}/${app.href}`, external: true };
}
