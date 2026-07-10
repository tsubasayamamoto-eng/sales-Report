import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // ネイティブ/CommonJS 依存はバンドルせず、実行時に Node が require する。
  // better-sqlite3 の *.node や pdfkit/sharp/playwright のバイナリ収集事故を防ぐ。
  // self-host は素の `next start`。output: 'standalone' は使わない（ネイティブ収集が壊れやすいため）。
  serverExternalPackages: [
    "better-sqlite3",
    "pdfkit",
    "sharp",
    "playwright",
    "@google/genai",
    "discord.js",
    "archiver",
  ],
};

export default nextConfig;
