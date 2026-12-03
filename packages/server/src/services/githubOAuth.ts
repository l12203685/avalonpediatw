/**
 * 「用 GitHub 登入」— GitHub OAuth App（authorization code flow）的純函式部分（站長 2026-12-02：
 * 「你有辦法把 github 登入鑲到網站上嗎 把github 登入的功能跟這個網站整併」「這樣網站上的玩家也可以用
 * github 帳號/信箱 來作唯一對應」）。路由在 routes/auth.ts，帳號寫入在 services/githubAuthAccounts.ts。
 *
 * 身分 = GitHub 的數字 user id（永遠不變）。login 會被改名、email 會換或設成私人，所以兩者只當顯示／查詢欄位，
 * 每次登入重新寫。
 *
 * 權限只要 `read:user user:email`：讀個人資料與已驗證的主要信箱。**絕不**要 repo 或任何寫入權限；
 * 回報問題是開一個預填的 GitHub new-issue 網址，在使用者自己的瀏覽器裡送出，伺服器不代發。
 * access token 只在 callback 裡用一次（讀個人資料＋信箱），不存、不寫 log，函式回傳後就丟掉。
 *
 * state（CSRF）：既有 Discord／LINE 的 createOAuthSession／consumeOAuthSession 在沒有 Firestore／Supabase 時
 * （正式機現在就是）會把 state 檢查整個跳過、也帶不回「綁到哪個帳號」。GitHub 改用不需要資料庫的做法：
 * state 是用 JWT_SECRET 簽的短效 token（10 分鐘，內含隨機 nonce、登入或綁定、要綁的帳號 id），nonce 另外放
 * 一個只在 /auth/github 路徑送出的 HttpOnly cookie；callback 要簽章對、沒過期、nonce 跟 cookie 一樣才算數，
 * 用完就清 cookie（同一個 state 不能重放）。
 *
 * 環境變數（名字刻意避開既有的 GITHUB_ACCOUNTS_* / GITHUB_RECORDS_* / GITHUB_DISPATCH_* 權杖）：
 *   GITHUB_OAUTH_CLIENT_ID       OAuth App 的 Client ID（公開值）
 *   GITHUB_OAUTH_CLIENT_SECRET   OAuth App 的 Client secret（機密；只放 Render Dashboard）
 *   GITHUB_OAUTH_REDIRECT_URI    預設 RENDER_EXTERNAL_URL + /auth/github/callback，本機 http://localhost:3001/auth/github/callback
 * 兩個 CLIENT 值任一沒設 → 不顯示按鈕、路由回 503，其他功能照舊。
 */

import { randomBytes, timingSafeEqual } from 'crypto';
import { sign, verify, type JwtPayload } from 'jsonwebtoken';

export const GITHUB_OAUTH_SCOPE = 'read:user user:email';
export const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
export const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_API_URL = 'https://api.github.com';
export const GITHUB_STATE_COOKIE = 'gh_oauth_state';
export const GITHUB_STATE_TTL_SEC = 10 * 60;

export interface GitHubOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** 讀環境變數；CLIENT_ID 或 CLIENT_SECRET 缺一 → null（= 這個部署不能用 GitHub 登入）。 */
export function githubOAuthConfig(env: NodeJS.ProcessEnv = process.env): GitHubOAuthConfig | null {
  const clientId = (env.GITHUB_OAUTH_CLIENT_ID ?? '').trim();
  const clientSecret = (env.GITHUB_OAUTH_CLIENT_SECRET ?? '').trim();
  if (!clientId || !clientSecret) return null;
  const explicit = (env.GITHUB_OAUTH_REDIRECT_URI ?? '').trim();
  const external = (env.RENDER_EXTERNAL_URL ?? '').trim().replace(/\/+$/, '');
  const redirectUri = explicit
    || (external ? `${external}/auth/github/callback` : 'http://localhost:3001/auth/github/callback');
  return { clientId, clientSecret, redirectUri };
}

export function buildGitHubAuthorizeUrl(cfg: GitHubOAuthConfig, state: string): string {
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    scope: GITHUB_OAUTH_SCOPE,
    state,
    allow_signup: 'true',
  });
  return `${GITHUB_AUTHORIZE_URL}?${params}`;
}

// ── state（CSRF）─────────────────────────────────────────────

export type GitHubOAuthMode = 'login' | 'link';

export interface GitHubOAuthState {
  nonce: string;
  mode: GitHubOAuthMode;
  /** 綁定時要綁到的站上帳號 id（簽在 state 裡，不能被竄改）。 */
  linkUserId?: string;
}

export function newStateNonce(): string {
  return randomBytes(16).toString('hex');
}

export function signGitHubState(state: GitHubOAuthState, secret: string): string {
  const payload: Record<string, string> = { p: 'github-oauth', n: state.nonce, m: state.mode };
  if (state.linkUserId) payload.u = state.linkUserId;
  return sign(payload, secret, { expiresIn: GITHUB_STATE_TTL_SEC });
}

function sameString(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * 驗 callback 帶回的 state：簽章、期限、用途，以及 nonce 要等於瀏覽器 cookie 裡那個。
 * 任何一項不對 → null（呼叫端導回 auth_error=invalid_state）。
 */
export function verifyGitHubState(
  raw: string | undefined,
  cookieNonce: string | null,
  secret: string,
): GitHubOAuthState | null {
  if (!raw || !cookieNonce) return null;
  let payload: JwtPayload & { p?: unknown; n?: unknown; m?: unknown; u?: unknown };
  try {
    payload = verify(raw, secret) as JwtPayload & { p?: unknown; n?: unknown; m?: unknown; u?: unknown };
  } catch {
    return null;
  }
  if (payload.p !== 'github-oauth' || typeof payload.n !== 'string') return null;
  if (payload.m !== 'login' && payload.m !== 'link') return null;
  if (!sameString(payload.n, cookieNonce)) return null;
  if (payload.m === 'link' && (typeof payload.u !== 'string' || payload.u.length === 0)) return null;
  return {
    nonce: payload.n,
    mode: payload.m,
    ...(payload.m === 'link' ? { linkUserId: payload.u as string } : {}),
  };
}

/** Set-Cookie 值：只送回 /auth/github（callback 在那底下），HttpOnly，10 分鐘；https 才加 Secure。 */
export function stateCookie(nonce: string, secure: boolean): string {
  return [
    `${GITHUB_STATE_COOKIE}=${nonce}`,
    'Path=/auth/github',
    `Max-Age=${GITHUB_STATE_TTL_SEC}`,
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function clearStateCookie(secure: boolean): string {
  return [
    `${GITHUB_STATE_COOKIE}=`,
    'Path=/auth/github',
    'Max-Age=0',
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function readStateCookie(cookieHeader: string | undefined): string | null {
  if (typeof cookieHeader !== 'string' || cookieHeader.length === 0) return null;
  const target = `${GITHUB_STATE_COOKIE}=`;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(target)) {
      const value = trimmed.slice(target.length);
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

// ── code → token → 個人資料 ─────────────────────────────────

export interface GitHubIdentity {
  /** GitHub 的數字 user id —— 唯一對應用的鍵，永遠不變。 */
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  /** 已驗證的主要信箱；沒有已驗證的主要信箱 → null。 */
  verifiedEmail: string | null;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

function apiHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'avalonpediatw-login',
  };
}

/** 從 /user/emails 挑「已驗證的主要信箱」；沒有 → null（不退而求其次用未驗證的或非主要的）。 */
export function pickVerifiedPrimaryEmail(emails: unknown): string | null {
  if (!Array.isArray(emails)) return null;
  for (const e of emails) {
    if (!e || typeof e !== 'object') continue;
    const row = e as { email?: unknown; primary?: unknown; verified?: unknown };
    if (row.primary === true && row.verified === true && typeof row.email === 'string' && row.email.includes('@')) {
      return row.email;
    }
  }
  return null;
}

/**
 * 用 code 換 access token，讀 /user 與 /user/emails，回傳身分。access token 只活在這個函式裡。
 * 失敗一律 throw（呼叫端導回 auth_error=github_failed）。
 */
export async function fetchGitHubIdentityFromCode(
  cfg: GitHubOAuthConfig,
  code: string,
  fetchImpl: FetchLike = fetch,
): Promise<GitHubIdentity> {
  const tokenRes = await fetchImpl(GITHUB_TOKEN_URL, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code,
      redirect_uri: cfg.redirectUri,
    }).toString(),
  });
  const tokenData = (await tokenRes.json().catch(() => ({}))) as { access_token?: unknown };
  const accessToken = typeof tokenData.access_token === 'string' ? tokenData.access_token : '';
  if (!accessToken) throw new Error('GitHub token exchange failed');

  const userRes = await fetchImpl(`${GITHUB_API_URL}/user`, { headers: apiHeaders(accessToken) });
  if (!userRes.ok) throw new Error(`GitHub /user → ${userRes.status}`);
  const user = (await userRes.json()) as { id?: unknown; login?: unknown; name?: unknown; avatar_url?: unknown };
  if (typeof user.id !== 'number' || !Number.isSafeInteger(user.id) || user.id <= 0) {
    throw new Error('GitHub /user has no numeric id');
  }
  if (typeof user.login !== 'string' || user.login.length === 0) throw new Error('GitHub /user has no login');

  let verifiedEmail: string | null = null;
  const emailsRes = await fetchImpl(`${GITHUB_API_URL}/user/emails`, { headers: apiHeaders(accessToken) });
  if (emailsRes.ok) verifiedEmail = pickVerifiedPrimaryEmail(await emailsRes.json().catch(() => null));

  return {
    id: user.id,
    login: user.login,
    name: typeof user.name === 'string' && user.name.trim() ? user.name.trim() : null,
    avatarUrl: typeof user.avatar_url === 'string' ? user.avatar_url : null,
    verifiedEmail,
  };
}
