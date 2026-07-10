"use client";

/**
 * 教材版は単独ユーザー・認証なしのため、可視カテゴリのアクセス制御は不要。no-op にしている。
 * （元リポでは consultant ロールが可視カテゴリ外のアプリを開いたら / へ戻す UX ガードだった。）
 */
export function useConsultantGuard(_appId: string): void {
  /* no-op */
}
