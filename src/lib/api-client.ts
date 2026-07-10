"use client";

/** localStorage.pm_session に入れるセッション（旧フロントと同形: user フィールド + token）。 */
export interface ClientSession {
  id: string;
  name: string;
  role: "admin" | "editor" | "consultant" | "viewer" | string;
  /** 日報・月報のメンバー区分。'パート' は閲覧のみ。null/'社員' は社員。 */
  employmentType?: "社員" | "パート" | null;
  token: string;
}

/**
 * 教材版（ローカル単独・認証なし）では、ログインの代わりに固定のローカルセッションを返す。
 * これでシェルは常にログイン済みとして描画され、各 fetch には x-auth-token: "local" が載る
 * （サーバー側 requireSession スタブは値を見ず常に許可する）。
 */
const LOCAL_SESSION: ClientSession = {
  id: "local",
  name: "ローカル",
  role: "admin",
  employmentType: null,
  token: "local",
};

export function getSession(): ClientSession | null {
  return LOCAL_SESSION;
}

export function setSession(_s: ClientSession): void {
  /* 教材版は固定セッションのため no-op */
}

export function clearSession(): void {
  /* 教材版は固定セッションのため no-op */
}

export function getToken(): string {
  return getSession()?.token ?? "";
}

/**
 * 旧 js/api.js の request() の TS 版。x-auth-token を付与し、204→null / !ok→throw(.error優先) /
 * content-type で JSON|Blob を自動判別する。
 */
export async function apiFetch<T = unknown>(
  method: string,
  url: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = { "x-auth-token": getToken() };
  const opts: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  if (res.status === 204) return null as T;
  if (!res.ok) {
    let err: string;
    try {
      err = (await res.json()).error;
    } catch {
      err = await res.text();
    }
    throw new Error(err || `HTTP ${res.status}`);
  }
  const ct = res.headers.get("content-type") || "";
  return (ct.includes("application/json")
    ? await res.json()
    : await res.blob()) as T;
}
