import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/shell/AppShell";

// v1 とのフォント・パリティのため Google Font(Geist) を使わず、
// v1 と同じシステムフォントスタックに統一する（実フォントは globals.css の --font-sans/--font-mono で定義）。

export const metadata: Metadata = {
  title: "売上レポート教材版",
  description: "Crossmall の売上CSVを取り込み、日別/月別/商品別に損益を可視化する教材アプリ",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        {/* 3ペイン・シェル（左ツールナビ / 中央=children / 右 AI）。/dev 等はパススルー。 */}
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
