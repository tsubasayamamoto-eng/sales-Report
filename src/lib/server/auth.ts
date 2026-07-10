import "server-only";
import type { Session, Role } from "@/lib/db";

/**
 * 認証スタブ（教材版・ローカル単独運用）。
 *
 * 元の seller-tools-v2 はログイン・セッション・権限ロールを持つ複数ユーザー前提だったが、
 * 教材版は「クローンして自分のPCで動かす」ローカル単独運用なので認証を外している。
 * ここでは全リクエストを固定のローカル管理者セッションとして通す。
 *
 * 元と同じ関数名・シグネチャを保つことで、各 API route（requireSession / requireSessionOrInternal /
 * requireEditor 等を呼ぶ）を無改造のまま通せる。
 *
 * ※ これは「ローカル限定」前提の割り切り。インターネットに公開する場合は本物の認証を入れること。
 */

const LOCAL_SESSION: Session = {
  id: "local",
  name: "ローカル",
  role: "admin",
  expiresAt: Number.MAX_SAFE_INTEGER,
};

type AuthResult = { session: Session } | { error: Response };

/** 旧 getSession(req) 相当。教材版は常にローカル管理者を返す。 */
export function getSession(_req: Request, _opts?: { allowQueryToken?: boolean }): Session | null {
  return LOCAL_SESSION;
}

/** AI/スクリプト経路用。教材版は常にローカルセッションを返す。 */
export function getInternalSession(_req: Request): Session | null {
  return LOCAL_SESSION;
}

/** route handler 冒頭で使う。教材版は常に許可。 */
export function requireSession(_req: Request, _opts?: { allowQueryToken?: boolean }): AuthResult {
  return { session: LOCAL_SESSION };
}

/** 通常セッション or 内部トークン許可。教材版は常に許可。 */
export function requireSessionOrInternal(_req: Request, _opts?: { allowQueryToken?: boolean }): AuthResult {
  return { session: LOCAL_SESSION };
}

/** 指定 role でなければ 403。教材版は常に許可（null）。 */
export function requireRole(_session: Session, _roles: Role[]): Response | null {
  return null;
}

/** editor / admin が必要な write 用。教材版は常に許可。 */
export function requireEditor(_session: Session): Response | null {
  return null;
}

/** admin 専用操作用。教材版は常に許可。 */
export function requireAdmin(_session: Session): Response | null {
  return null;
}

/** 日報・月報のパート判定。教材版は常に false（社員扱い）。 */
export function isPartTimer(_session: Session): boolean {
  return false;
}

/** パートなら 403。教材版は常に許可。 */
export function requireNotPartTimer(_session: Session): Response | null {
  return null;
}
