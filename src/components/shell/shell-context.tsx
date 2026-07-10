"use client";
import { createContext } from "react";

/**
 * 3ペイン・シェルの内側かどうか。AppShell が children を value=true で包む。
 * AppHeader はこれを見て、シェル内ではダークバーを描画せず（GlobalHeader が担う）、
 * per-app の `right` アクションだけを GlobalHeader のスロットへ portal する。
 * /dev 等のパススルー（provider 外）では default=false ＝従来のフルヘッダーを描画する。
 */
export const InsideShellContext = createContext(false);

/** GlobalHeader 内の portal 先スロットの DOM id。 */
export const SHELL_HEADER_ACTIONS_ID = "shell-header-actions";
