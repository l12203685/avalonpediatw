/**
 * Which OAuth sign-ins this deployment can finish (server GET /auth/providers,
 * 2026-10-13). Players took the LINE / Discord buttons — which ended on a raw
 * 503 page because those flows are not configured — for "the stats need a
 * login". The UI shows only the ready ones; viewing stats never needs a login.
 * Google also needs the Firebase web config on this build.
 */
export interface LoginProviders {
  google: boolean;
  discord: boolean;
  line: boolean;
  /** 「用 GitHub 登入」（2026-12-02）：server 有 OAuth App 的 id／secret 與帳號庫才是 true。 */
  github: boolean;
}

export const NO_OAUTH_PROVIDERS: LoginProviders = { google: false, discord: false, line: false, github: false };

/** Coerce a /auth/providers body: anything but `true` is "not ready" (an old server has no route → all false). */
export function parseLoginProviders(body: unknown, firebaseConfigured: boolean): LoginProviders {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  return {
    google: b.google === true && firebaseConfigured,
    discord: b.discord === true,
    line: b.line === true,
    github: b.github === true,
  };
}

/** 「用 GitHub 登入／綁定 GitHub」按鈕要不要出現：還在問 server（null）或 server 說沒設定 → 不出現。 */
export function gitHubLoginVisible(providers: LoginProviders | null): boolean {
  return providers?.github === true;
}

export type GuestGitHubLoginSlot = 'hidden' | 'loading' | 'button';

/**
 * 訪客的「用 GitHub 登入」區塊現在畫什麼（#663、#696）：
 * 已登入或正式帳號還在連線 → hidden；訪客還在問 /auth/providers → loading（先留一樣高的位置）；
 * 回來有開 GitHub OAuth → button，沒開或問不到 → hidden。
 */
export function guestGitHubLoginSlot(
  provider: string | null | undefined,
  providers: LoginProviders | null,
  memberLikely: boolean,
): GuestGitHubLoginSlot {
  if ((provider && provider !== 'guest') || (!provider && memberLikely)) return 'hidden';
  if (providers === null) return 'loading';
  return gitHubLoginVisible(providers) ? 'button' : 'hidden';
}
