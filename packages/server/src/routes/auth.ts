/**
 * HTTP `/auth` routes — Phase C email-only architecture (2026-04-23).
 *
 * Edward 原話：
 *   「帳號 = email，註冊的時候設定新密碼，不用再特別有個建立新帳號的頁面；
 *   直接在帳號登入那邊就備註 登入 or 註冊；不存在的 email 就等同註冊，
 *   存在的 email 就是登入。」
 *
 * 變化：
 *   - `/auth/login`   body {email, password}。email 不存在 → 註冊 + JWT；
 *                     存在且密碼對 → 登入 + JWT；存在但密碼錯 → 401。
 *   - `/auth/register` 保留為 alias，呼叫同一 handler，讓舊 client 不壞。
 *   - `/auth/forgot-password` body {email} — 不再要求 accountName。
 *   - `/auth/reset-password`  body {token, newPassword} 不變。
 *
 * OAuth (Discord / Line / Google) 維持原樣，那是次要入口；帳密走極簡路徑。
 */

import { Router, Request, Response, IRouter } from 'express';
import { sign, verify, JwtPayload } from 'jsonwebtoken';
import { randomBytes } from 'crypto';
import {
  upsertUser,
  createOAuthSession,
  consumeOAuthSession,
  findUserIdByProviderIdentity,
  linkProviderIdentity,
  mergeUserAccounts,
  absorbGuestIntoUser,
  ensureUserForProviderIdentity,
  type LinkProvider,
} from '../services/supabase';
import {
  loginOrRegister,
  findAccountByEmail,
  ensureAccountByOAuthEmail,
  createPasswordResetSession,
  consumePasswordResetAndSet,
  PASSWORD_RESET_TTL_MS,
  isGitHubAccountsConfigured,
  findAccountByUserId,
  loginOrRegisterWithGitHub,
  linkGitHubToAccount,
  type GitHubIdentityInput,
} from '../services/githubAuthAccounts';
import {
  githubOAuthConfig,
  buildGitHubAuthorizeUrl,
  newStateNonce,
  signGitHubState,
  verifyGitHubState,
  stateCookie,
  clearStateCookie,
  readStateCookie,
  fetchGitHubIdentityFromCode,
  type GitHubOAuthMode,
} from '../services/githubOAuth';
import { isFirestoreReady } from '../services/firestoreAccounts';
import { verifyIdToken, isFirebaseAdminReady } from '../services/firebase';
import {
  validatePasswordStrength,
  validateEmail,
} from '../services/passwordHash';
import { sendPasswordResetEmail } from '../services/mailer';
import { createKeyedRateLimit, createHttpRateLimit } from '../middleware/rateLimit';
import { mintGuestToken, verifyGuestToken } from '../middleware/guestAuth';

const router: IRouter = Router();

const JWT_SECRET   = process.env.JWT_SECRET as string;
const JWT_EXPIRES  = process.env.JWT_EXPIRES_IN || '7d';
// 登入完導回哪個網站。沒設 FRONTEND_URL 時用 render.yaml 已經有的 WEB_BASE_URL（玩家前端），
// 不然正式機會把剛登入的人導到 localhost（2026-12-02 加 GitHub 登入時補上）。
const FRONTEND_URL = (process.env.FRONTEND_URL || process.env.WEB_BASE_URL || 'http://localhost:5173').replace(/\/+$/, '');

// Discord OAuth
const DISCORD_CLIENT_ID     = process.env.DISCORD_CLIENT_ID     || '';
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || '';
const DISCORD_REDIRECT_URI  = process.env.DISCORD_REDIRECT_URI  ||
  'http://localhost:3001/auth/discord/callback';
// The Application ID alone does not mean Discord OAuth is configured: the
// Discord bot needs the same ID to register slash commands (render.yaml
// pre-fills it), while login / link also need the client secret for the code
// exchange. Without both, these routes keep answering 503 instead of sending
// users through Discord's consent screen to a guaranteed failure (2026-10-09).
const DISCORD_OAUTH_READY = DISCORD_CLIENT_ID !== '' && DISCORD_CLIENT_SECRET !== '';

// Line OAuth
const LINE_CHANNEL_ID       = process.env.LINE_CHANNEL_ID       || '';
const LINE_CHANNEL_SECRET   = process.env.LINE_CHANNEL_SECRET   || '';
const LINE_REDIRECT_URI     = process.env.LINE_REDIRECT_URI     ||
  'http://localhost:3001/auth/line/callback';
// Same rule as Discord: the callback's code exchange needs the channel secret
// too, so without both the routes answer 503 instead of sending users through
// LINE's consent screen to a guaranteed failure (2026-10-13).
const LINE_OAUTH_READY = LINE_CHANNEL_ID !== '' && LINE_CHANNEL_SECRET !== '';

// GitHub OAuth（站長 2026-12-02「把github 登入的功能跟這個網站整併」；services/githubOAuth.ts）。
// 跟 Discord / LINE 同一條規則：Client ID 與 secret 都要有；另外還要有帳號庫（GITHUB_ACCOUNTS_TOKEN／REPO），
// 不然 callback 一定建不了帳號。缺任何一個 → 不顯示按鈕、路由回 503，其他功能不受影響。
const GITHUB_OAUTH = githubOAuthConfig();
const GITHUB_OAUTH_READY = GITHUB_OAUTH !== null && isGitHubAccountsConfigured();

// ── Helpers ─────────────────────────────────────────────────

function issueJwt(payload: { sub: string; displayName: string; provider: string }): string {
  return sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES } as object);
}

function randomState(): string {
  return randomBytes(16).toString('hex');
}

// ── Rate limiters ──────────────────────────────────────────
//
// login/register 同一 endpoint，按 email 做 keyed rate-limit（5/15min per email）
// 才不會讓攻擊者撞單一 email 無限嘗試；register 額外擋 IP flood（10/min）給
// 註冊新 email 用。

const emailFloodLimiter = createHttpRateLimit(60 * 1000, 20);

const loginLimiter = createKeyedRateLimit({
  windowMs:    15 * 60 * 1000,
  maxRequests: 10,
  keyFrom:     (req) => {
    const body = (req.body ?? {}) as { email?: unknown };
    return typeof body.email === 'string' ? `login:${body.email.trim().toLowerCase()}` : undefined;
  },
  message:     '登入次數過多，請 15 分鐘後再試',
  code:        'login_rate_limited',
});

const forgotLimiter = createKeyedRateLimit({
  windowMs:    60 * 60 * 1000,
  maxRequests: 3,
  keyFrom:     (req) => {
    const body = (req.body ?? {}) as { email?: unknown; primaryEmail?: unknown };
    const e = typeof body.email === 'string' ? body.email
           : typeof body.primaryEmail === 'string' ? body.primaryEmail : '';
    return e ? `forgot:${e.trim().toLowerCase()}` : undefined;
  },
  message:     '重設密碼次數過多，請 1 小時後再試',
  code:        'forgot_rate_limited',
});

// ── OAuth primary login + auto-register (2026-04-23) ─────────────
//
// Edward 原話（2026-04-23 23:00）：
//   「如果綁 google => email 直接填入 gmail 信箱。
//    簡單說 email 綁定是 for 同時沒有 google/line/dc 的」。
//
// 新語意：OAuth 成為主登入路徑。Discord/LINE callback 或 Google ID token 驗完拿
// email → `ensureAccountByOAuthEmail`。已在庫 → 登入 + 補綁 provider id；不在庫
// → **自動建新帳號**（email = OAuth email、display_name = OAuth displayName、
// 密碼存隨機 hash，使用者之後要走 email 備援可用「忘記密碼」重設）。
//
// email + 密碼流程仍保留，給沒有任何 OAuth 帳號的使用者。
//
// 舊 `provider_not_linked` 分支已改成 auto-register，前端不再會收到該錯誤；保留
// 錯誤字串定義在前端為 defensive 訊息（例如 OAuth email 缺失、後端 no_store 等）。

/** provider email 缺失（使用者在 Discord/LINE 未授權 email scope）→ 回錯誤 redirect。 */
function respondAutoRegisterMissingEmail(
  res:      Response,
  provider: 'discord' | 'line' | 'google' | 'github',
): void {
  const qs = new URLSearchParams({
    auth_error: 'provider_no_email',
    provider,
  });
  res.redirect(`${FRONTEND_URL}?${qs}`);
}

/** provider 自動建帳失敗（Firestore 未配置 / 寫入錯）→ 回錯誤 redirect。 */
function respondAutoRegisterFailed(
  res:      Response,
  provider: 'discord' | 'line' | 'google' | 'github',
): void {
  const qs = new URLSearchParams({
    auth_error: 'oauth_autoregister_failed',
    provider,
  });
  res.redirect(`${FRONTEND_URL}?${qs}`);
}

/**
 * 從 LINE OpenID id_token 取 email。id_token 是 JWS (JWT)，格式
 * header.payload.signature。我們只要 payload，且只在 quick-login 模式下用（嚴格
 * 講應該驗簽但 CSRF state + access_token exchange 已保護，payload 作為
 * Firestore 查詢 key 而非身份授權，先解不驗足夠）。
 */
function parseEmailFromLineIdToken(idToken: string | undefined): string | undefined {
  if (!idToken || typeof idToken !== 'string') return undefined;
  const parts = idToken.split('.');
  if (parts.length < 2) return undefined;
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], 'base64').toString('utf8'),
    ) as { email?: unknown };
    return typeof payload.email === 'string' ? payload.email : undefined;
  } catch {
    return undefined;
  }
}

/**
 * OAuth login-or-autoregister — 核心進入點，三個 provider callback 共用。
 *
 * 行為：
 *   - email 不存在 → 建新帳號 + 回 JWT + created=true
 *   - email 已存在 → 登入，並把 provider externalId 補綁到該 row（idempotent）
 *   - email 缺失 / store 不通 → 回 error object（caller 決定錯誤路徑）
 */
async function oauthLoginOrAutoRegister(params: {
  provider:           'discord' | 'line' | 'google';
  providerExternalId: string;
  email:              string | undefined;
  displayName:        string;
}): Promise<
  | {
      token:        string;
      userId:       string;
      accountName:  string;
      displayName:  string;
      primaryEmail: string;
      created:      boolean;
    }
  | { error: 'missing_email' | 'autoregister_failed' }
> {
  if (!params.email || params.email.trim().length === 0) {
    return { error: 'missing_email' };
  }
  const ensured = await ensureAccountByOAuthEmail({
    provider:           params.provider,
    providerExternalId: params.providerExternalId,
    email:              params.email,
    displayName:        params.displayName,
  });
  if (!ensured.ok || !ensured.data) {
    return { error: 'autoregister_failed' };
  }
  const { account, created } = ensured.data;
  const token = issueJwt({
    sub:         account.userId,
    displayName: account.displayName,
    provider:    params.provider,
  });
  return {
    token,
    userId:       account.userId,
    accountName:  account.accountName,
    displayName:  account.displayName,
    primaryEmail: account.primaryEmail,
    created,
  };
}

// ── Bind identity helper (kept for OAuth /auth/link/* routes) ─

interface BindIdentity {
  userId:  string;
  isGuest: boolean;
}

/**
 * Resolve the caller's bind identity from either a custom JWT (password /
 * Discord / LINE / guest) or a Firebase ID token (Google users whose stored
 * token flips to a Firebase ID token on socket reconnect — see
 * `packages/web/src/services/socket.ts:76-89`).
 *
 * Returns the **auth_users doc id** (not the Firebase uid), so downstream
 * `handleLinkCallback` can treat the return value as the authoritative
 * user row id without additional lookups. Falls back to `ensureAccountByOAuthEmail`
 * to create/find the row when the Firebase-verified email is new on this
 * site (matches the existing Google quick-login behaviour).
 *
 * Parallels `resolvePlayerAuth` in `routes/api.ts`; kept as a separate helper
 * because the `/auth/link/*` endpoints must tolerate `queryToken` (query-string
 * token passed via redirect flow) and classify guests explicitly.
 */
async function parseBearerUserId(
  authHeader: string | undefined,
  queryToken?: string,
): Promise<BindIdentity | null> {
  let token: string | null = null;
  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  } else if (typeof queryToken === 'string' && queryToken.length > 0) {
    token = queryToken;
  }
  if (!token || token.split('.').length !== 3) return null;

  // Path 1 — custom JWT issued by this server (password / discord / line / guest).
  try {
    const payload = verify(token, JWT_SECRET) as JwtPayload & { sub?: string; provider?: string };
    if (payload.sub) {
      return {
        userId:  payload.sub,
        isGuest: payload.provider === 'guest',
      };
    }
  } catch {
    // Fall through — maybe a Firebase ID token.
  }

  // Path 2 — Firebase ID token (Google quick-login + socket reconnect path).
  // Resolve the Firebase uid to the auth_users doc id so downstream callers
  // can treat the returned userId as authoritative.
  if (!isFirebaseAdminReady()) return null;
  let decodedUid:   string | undefined;
  let decodedEmail: string | undefined;
  let decodedName:  string | undefined;
  try {
    const decoded = await verifyIdToken(token);
    decodedUid   = decoded.uid;
    decodedEmail = decoded.email ?? undefined;
    decodedName  = (decoded.name as string | undefined) ?? undefined;
  } catch {
    return null;
  }
  if (!decodedUid) return null;

  // Prefer an existing auth_users row already linked to this Firebase uid.
  try {
    const existing = await findUserIdByProviderIdentity('google', decodedUid);
    if (existing) {
      return { userId: existing, isGuest: false };
    }
  } catch {
    // fall through
  }

  // No linked row yet — fall back to `ensureAccountByOAuthEmail` (idempotent)
  // so the link callback writes against the correct auth_users doc id.
  if (isFirestoreReady() && decodedEmail) {
    const ensured = await ensureAccountByOAuthEmail({
      provider:           'google',
      providerExternalId: decodedUid,
      email:              decodedEmail,
      displayName:        decodedName ?? decodedEmail.split('@')[0],
    });
    if (ensured.ok && ensured.data) {
      return { userId: ensured.data.account.userId, isGuest: false };
    }
  }

  // Last resort — no email claim and no pre-linked row. Return the Firebase
  // uid so the callback still functions for legacy rows keyed by uid; the
  // link will fail cleanly rather than 401ing silently.
  return { userId: decodedUid, isGuest: false };
}

async function handleLinkCallback(
  res: Response,
  currentUserId: string,
  provider: LinkProvider,
  externalId: string,
  options: {
    isGuest:     boolean;
    displayName: string;
    avatarUrl?:  string;
    email?:      string;
  },
): Promise<void> {
  try {
    const existing = await findUserIdByProviderIdentity(provider, externalId);

    if (options.isGuest) {
      let realUserId: string | null = existing;
      if (!realUserId) {
        realUserId = await ensureUserForProviderIdentity(
          provider,
          externalId,
          options.displayName,
          options.avatarUrl,
          options.email,
        );
        if (!realUserId) {
          // 2026-04-24 (LINE bind landing fix): redirect to root (`/`) + query
          // flag instead of `/profile?...`. SPA has no client-side router and
          // was serving index.html cold at `/profile`, dropping the user back
          // onto HomePage with no notice ("跳到舊訪客頁面"). App.tsx now reads
          // `link_ok` / `link_merged` / `link_error` off the root URL, toasts
          // the result, and routes back into SettingsPage so the user lands
          // where they started the bind from.
          res.redirect(`${FRONTEND_URL}?link_error=create_failed&provider=${provider}`);
          return;
        }
      }
      await absorbGuestIntoUser(currentUserId, realUserId);
      const jwt = issueJwt({
        sub:         realUserId,
        displayName: options.displayName,
        provider,
      });
      res.redirect(
        `${FRONTEND_URL}?oauth_token=${encodeURIComponent(jwt)}&provider=${provider}&link_merged=1`,
      );
      return;
    }

    if (existing && existing !== currentUserId) {
      const merged = await mergeUserAccounts(currentUserId, existing);
      if (!merged) {
        res.redirect(`${FRONTEND_URL}?link_error=merge_failed&provider=${provider}`);
        return;
      }
      res.redirect(`${FRONTEND_URL}?link_merged=1&provider=${provider}`);
      return;
    }

    if (!existing) {
      // 2026-04-24 UX Phase 1：帶 email 進去讓 linkProviderIdentity 寫 per-provider
      // email 欄位並重算 primaryEmail（google > discord > emailOnly）。
      const ok = await linkProviderIdentity(currentUserId, provider, externalId, options.email);
      if (!ok) {
        res.redirect(`${FRONTEND_URL}?link_error=link_failed&provider=${provider}`);
        return;
      }
    }
    res.redirect(`${FRONTEND_URL}?link_ok=1&provider=${provider}`);
  } catch (err) {
    console.error('[auth/link-callback]', err);
    res.redirect(`${FRONTEND_URL}?link_error=exception&provider=${provider}`);
  }
}

// ── Phase C: email-only login/register ────────────────────────

/**
 * 核心 handler — /auth/login + /auth/register 都走這個函式。
 *
 *   body: { email, password }
 *   email 不存在 → 201 + JWT + user.isNew=true
 *   email 存在 + 密碼對 → 200 + JWT
 *   email 存在 + 密碼錯 → 401 bad_credentials
 *   格式 / 強度不對 → 400
 */
async function handleLoginOrRegister(req: Request, res: Response): Promise<Response> {
  const body = (req.body ?? {}) as {
    email?:    unknown;
    password?: unknown;
  };

  const emailCheck = validateEmail(body.email);
  if (!emailCheck.ok) {
    return res.status(400).json({ error: emailCheck.reason, code: emailCheck.code });
  }
  const pwCheck = validatePasswordStrength(body.password);
  if (!pwCheck.ok) {
    return res.status(400).json({ error: pwCheck.reason, code: pwCheck.code });
  }

  const email    = (body.email as string).trim();
  const password = body.password as string;

  const result = await loginOrRegister({ email, password });
  if (!result.ok || !result.data) {
    const status = result.code === 'no_store' ? 503
                 : result.code === 'bad_credentials' ? 401
                 : 500;
    return res.status(status).json({ error: result.reason ?? '登入失敗', code: result.code });
  }

  const token = issueJwt({
    sub:         result.data.userId,
    displayName: result.data.displayName,
    provider:    'password',
  });
  return res.status(result.data.created ? 201 : 200).json({
    token,
    user: {
      uid:            result.data.userId,
      accountName:    result.data.accountName,
      displayName:    result.data.displayName,
      provider:       'password',
      primaryEmail:   result.data.primaryEmail,
      emailsVerified: [],
      isNew:          result.data.created,
    },
  });
}

router.post('/login',    emailFloodLimiter, loginLimiter, handleLoginOrRegister);
// `/auth/register` 保留成 alias，讓舊 client 不壞 — 行為跟 /auth/login 一模一樣。
router.post('/register', emailFloodLimiter, loginLimiter, handleLoginOrRegister);

// ── Guest session (2026-04-26 Edward landing-route fix) ─────────────
//
// Cold-start 進站直接進大廳 → 前端先試 /auth/guest/resume cookie 續簽，
// 失敗就 mint 新 /auth/guest JWT。Phase A 砍過這兩個 endpoint，現在因
// 「不要強制經 LoginPage」需求重新接回；mintGuestToken middleware 一直
// 都還在，只是 router 沒掛 handler。Cookie httpOnly 30 天（同 JWT 期）
// 讓玩家清快取後重 reload 仍可續簽訪客身份，不會每次拿新 uid。
const GUEST_COOKIE_NAME = 'guest_session';
const GUEST_COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60;

function setGuestCookie(res: Response, token: string): void {
  // SameSite=None + Secure 是必要的：前端 (Firebase Hosting / CF Pages) 跟
  // 後端 (cloudflared tunnel) 是不同 origin，Browser 只在 cross-site 接受
  // SameSite=None 的 cookie；同時 None 必須搭 Secure（HTTPS）。
  const cookieParts = [
    `${GUEST_COOKIE_NAME}=${token}`,
    'Path=/',
    `Max-Age=${GUEST_COOKIE_MAX_AGE_SEC}`,
    'HttpOnly',
    'Secure',
    'SameSite=None',
  ];
  res.setHeader('Set-Cookie', cookieParts.join('; '));
}

function readGuestCookie(req: Request): string | null {
  const raw = req.headers.cookie;
  if (typeof raw !== 'string' || raw.length === 0) return null;
  const target = `${GUEST_COOKIE_NAME}=`;
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(target)) {
      return trimmed.slice(target.length);
    }
  }
  return null;
}

router.post('/guest', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as { displayName?: unknown };
  const raw = typeof body.displayName === 'string' ? body.displayName : '';
  const minted = mintGuestToken(raw);
  setGuestCookie(res, minted.token);
  return res.json({ token: minted.token, uid: minted.uid, displayName: minted.displayName });
});

router.get('/guest/resume', (req: Request, res: Response) => {
  const existing = readGuestCookie(req);
  if (!existing) return res.status(404).json({ error: 'no guest cookie' });
  const verified = verifyGuestToken(existing);
  if (!verified) return res.status(404).json({ error: 'invalid guest cookie' });
  return res.json({
    token: existing,
    user: { uid: verified.uid, displayName: verified.displayName },
  });
});

/**
 * POST /auth/forgot-password
 * body: { email }（舊 client 傳 primaryEmail 也接）
 * → 202 { ok: true }  — 不論命中與否都回 202，避免 enumeration
 */
router.post('/forgot-password', forgotLimiter, async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as { email?: unknown; primaryEmail?: unknown };
  const rawEmail = typeof body.email === 'string' ? body.email
                 : typeof body.primaryEmail === 'string' ? body.primaryEmail : '';
  if (!rawEmail) {
    return res.status(400).json({ error: '信箱必填', code: 'missing_fields' });
  }

  const respondOk = (): Response => res.status(202).json({ ok: true, ttl_ms: PASSWORD_RESET_TTL_MS });

  const account = await findAccountByEmail(rawEmail);
  if (!account) return respondOk();

  const session = await createPasswordResetSession({
    userId:      account.userId,
    accountName: account.accountName,
    email:       rawEmail,
  });
  if (!session.ok || !session.data) {
    return respondOk();
  }

  const resetUrl = `${FRONTEND_URL}/reset-password?token=${encodeURIComponent(session.data.token)}`;
  sendPasswordResetEmail(rawEmail, account.accountName, resetUrl).catch((err) => {
    console.error('[auth/forgot-password] mailer error', err);
  });
  return respondOk();
});

/**
 * POST /auth/reset-password
 * body: { token, newPassword } — 不變
 */
router.post('/reset-password', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as { token?: unknown; newPassword?: unknown };
  if (typeof body.token !== 'string' || body.token.length === 0) {
    return res.status(400).json({ error: '缺少重設 token', code: 'missing_token' });
  }
  const pwCheck = validatePasswordStrength(body.newPassword);
  if (!pwCheck.ok) {
    return res.status(400).json({ error: pwCheck.reason, code: pwCheck.code });
  }

  const result = await consumePasswordResetAndSet({
    token:       body.token,
    newPassword: body.newPassword as string,
  });
  if (!result.ok || !result.data) {
    const status = result.code === 'token_invalid' || result.code === 'token_expired' || result.code === 'token_used'
      ? 400 : 500;
    return res.status(status).json({ error: result.reason, code: result.code });
  }
  return res.json({ ok: true, userId: result.data.userId });
});

// ── Which sign-in methods work here ───────────────────────────
//
// GET /auth/providers → { discord, line, google } booleans: whether this
// deployment can complete that OAuth flow (Discord: client id + secret; LINE:
// channel id + secret; Google: Firebase admin). The web shows only those
// buttons — players took the failing LINE / Discord buttons for "the stats need
// a login" (2026-10-13). Public, read-only, no OAuth session is created.
// Email / password login is always offered and is not listed here.
export function loginProviders(): { discord: boolean; line: boolean; google: boolean; github: boolean } {
  return {
    discord: DISCORD_OAUTH_READY,
    line:    LINE_OAUTH_READY,
    google:  isFirebaseAdminReady(),
    github:  GITHUB_OAUTH_READY,
  };
}

router.get('/providers', (_req: Request, res: Response) => {
  res.set('Cache-Control', 'public, max-age=300');
  return res.json(loginProviders());
});

// ── Discord OAuth ─────────────────────────────────────────────

router.get('/discord', async (_req: Request, res: Response) => {
  if (!DISCORD_OAUTH_READY) {
    return res.status(503).json({ error: 'Discord OAuth 未設定' });
  }
  const state = randomState();
  await createOAuthSession(state, 'discord');

  const params = new URLSearchParams({
    client_id:    DISCORD_CLIENT_ID,
    redirect_uri: DISCORD_REDIRECT_URI,
    response_type: 'code',
    scope:        'identify email',
    state,
  });
  return res.redirect(`https://discord.com/api/oauth2/authorize?${params}`);
});

router.get('/discord/callback', async (req: Request, res: Response) => {
  const { code, state, error } = req.query as Record<string, string>;

  if (error || !code) {
    return res.redirect(`${FRONTEND_URL}?auth_error=discord_denied`);
  }

  const session = await consumeOAuthSession(state, 'discord');
  if (!session) {
    return res.redirect(`${FRONTEND_URL}?auth_error=invalid_state`);
  }
  const linkUserId = session.linkUserId;
  const isGuestBind = session.isGuest === true;
  const quickLoginMode = session.mode === 'quickLogin';

  try {
    const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id:     DISCORD_CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type:    'authorization_code',
        code,
        redirect_uri:  DISCORD_REDIRECT_URI,
      }),
    });
    const tokenData = await tokenRes.json() as { access_token?: string; error?: string };
    if (!tokenData.access_token) throw new Error('Discord token exchange failed');

    const userRes = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const discordUser = await userRes.json() as {
      id: string; username: string; global_name?: string; avatar?: string; email?: string;
    };

    const displayName = discordUser.global_name || discordUser.username;
    const avatarUrl = discordUser.avatar
      ? `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png`
      : undefined;

    // OAuth primary login (2026-04-23 Edward)：以 provider email 為主識別。
    // 已在庫 → 登入（補綁 discord_id）；不在庫 → 自動建新帳號；email 缺失/建帳
    // 失敗 → 分別導回 auth_error。
    if (quickLoginMode) {
      const outcome = await oauthLoginOrAutoRegister({
        provider:           'discord',
        providerExternalId: discordUser.id,
        email:              discordUser.email,
        displayName,
      });
      if ('error' in outcome) {
        if (outcome.error === 'missing_email') respondAutoRegisterMissingEmail(res, 'discord');
        else                                   respondAutoRegisterFailed(res, 'discord');
        return;
      }
      const qs = new URLSearchParams({
        oauth_token: outcome.token,
        provider:    'discord',
        quick_login: '1',
        ...(outcome.created ? { oauth_created: '1' } : {}),
      });
      return res.redirect(`${FRONTEND_URL}?${qs}`);
    }

    if (linkUserId) {
      await handleLinkCallback(res, linkUserId, 'discord', discordUser.id, {
        isGuest:     isGuestBind,
        displayName,
        avatarUrl,
        email:       discordUser.email,
      });
      return;
    }

    const dbUserId = await upsertUser({
      discord_id:   discordUser.id,
      display_name: displayName,
      email:        discordUser.email,
      photo_url:    avatarUrl,
      provider:     'discord',
    });

    const jwt = issueJwt({
      sub:         dbUserId || discordUser.id,
      displayName: displayName,
      provider:    'discord',
    });

    return res.redirect(`${FRONTEND_URL}?oauth_token=${encodeURIComponent(jwt)}&provider=discord`);
  } catch (err) {
    console.error('[discord-oauth]', err);
    return res.redirect(`${FRONTEND_URL}?auth_error=discord_failed`);
  }
});

// ── Line Login ────────────────────────────────────────────────

router.get('/line', async (_req: Request, res: Response) => {
  if (!LINE_OAUTH_READY) {
    return res.status(503).json({ error: 'Line Login 未設定' });
  }
  const state = randomState();
  await createOAuthSession(state, 'line');

  const params = new URLSearchParams({
    response_type: 'code',
    client_id:     LINE_CHANNEL_ID,
    redirect_uri:  LINE_REDIRECT_URI,
    state,
    scope:         'profile openid email',
  });
  return res.redirect(`https://access.line.me/oauth2/v2.1/authorize?${params}`);
});

router.get('/line/callback', async (req: Request, res: Response) => {
  const { code, state, error } = req.query as Record<string, string>;

  if (error || !code) {
    return res.redirect(`${FRONTEND_URL}?auth_error=line_denied`);
  }

  const session = await consumeOAuthSession(state, 'line');
  if (!session) {
    return res.redirect(`${FRONTEND_URL}?auth_error=invalid_state`);
  }
  const linkUserId = session.linkUserId;
  const isGuestBind = session.isGuest === true;
  const quickLoginMode = session.mode === 'quickLogin';

  try {
    const tokenRes = await fetch('https://api.line.me/oauth2/v2.1/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type:    'authorization_code',
        code,
        redirect_uri:  LINE_REDIRECT_URI,
        client_id:     LINE_CHANNEL_ID,
        client_secret: LINE_CHANNEL_SECRET,
      }),
    });
    const tokenData = await tokenRes.json() as { access_token?: string; id_token?: string; error?: string };
    if (!tokenData.access_token) throw new Error('Line token exchange failed');

    const profileRes = await fetch('https://api.line.me/v2/profile', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const lineUser = await profileRes.json() as {
      userId: string; displayName: string; pictureUrl?: string;
    };

    // LINE email 在 id_token 裡（OpenID Connect payload），不在 /v2/profile。
    // 2026-04-24 UX Phase 1：quickLogin + link 兩路徑都嘗試拿 email（LINE 通常沒，
    // 但有就存 lineEmail 到 row 供前端顯示；primary 優先序仍不選 LINE）。
    const lineEmail: string | undefined = parseEmailFromLineIdToken(tokenData.id_token);

    if (quickLoginMode) {
      const outcome = await oauthLoginOrAutoRegister({
        provider:           'line',
        providerExternalId: lineUser.userId,
        email:              lineEmail,
        displayName:        lineUser.displayName,
      });
      if ('error' in outcome) {
        if (outcome.error === 'missing_email') respondAutoRegisterMissingEmail(res, 'line');
        else                                   respondAutoRegisterFailed(res, 'line');
        return;
      }
      const qs = new URLSearchParams({
        oauth_token: outcome.token,
        provider:    'line',
        quick_login: '1',
        ...(outcome.created ? { oauth_created: '1' } : {}),
      });
      return res.redirect(`${FRONTEND_URL}?${qs}`);
    }

    if (linkUserId) {
      await handleLinkCallback(res, linkUserId, 'line', lineUser.userId, {
        isGuest:     isGuestBind,
        displayName: lineUser.displayName,
        avatarUrl:   lineUser.pictureUrl,
        email:       lineEmail,
      });
      return;
    }

    const dbUserId = await upsertUser({
      line_id:      lineUser.userId,
      display_name: lineUser.displayName,
      photo_url:    lineUser.pictureUrl,
      provider:     'line',
    });

    const jwt = issueJwt({
      sub:         dbUserId || lineUser.userId,
      displayName: lineUser.displayName,
      provider:    'line',
    });

    return res.redirect(`${FRONTEND_URL}?oauth_token=${encodeURIComponent(jwt)}&provider=line`);
  } catch (err) {
    console.error('[line-oauth]', err);
    return res.redirect(`${FRONTEND_URL}?auth_error=line_failed`);
  }
});

// ── Link additional providers (#42 kept path) ────────────────

router.get('/link/discord', async (req: Request, res: Response) => {
  if (!DISCORD_OAUTH_READY) {
    return res.status(503).json({ error: 'Discord OAuth 未設定' });
  }
  const queryToken = (req.query.token as string | undefined) ?? undefined;
  const identity = await parseBearerUserId(req.headers.authorization, queryToken);
  if (!identity) {
    return res.status(401).json({ error: 'Unauthorized — login first' });
  }
  const state = randomState();
  await createOAuthSession(state, 'discord', identity.userId, identity.isGuest);

  const params = new URLSearchParams({
    client_id:     DISCORD_CLIENT_ID,
    redirect_uri:  DISCORD_REDIRECT_URI,
    response_type: 'code',
    scope:         'identify email',
    state,
  });
  return res.redirect(`https://discord.com/api/oauth2/authorize?${params}`);
});

router.get('/link/line', async (req: Request, res: Response) => {
  if (!LINE_OAUTH_READY) {
    return res.status(503).json({ error: 'Line Login 未設定' });
  }
  const queryToken = (req.query.token as string | undefined) ?? undefined;
  const identity = await parseBearerUserId(req.headers.authorization, queryToken);
  if (!identity) {
    return res.status(401).json({ error: 'Unauthorized — login first' });
  }
  const state = randomState();
  await createOAuthSession(state, 'line', identity.userId, identity.isGuest);

  const params = new URLSearchParams({
    response_type: 'code',
    client_id:     LINE_CHANNEL_ID,
    redirect_uri:  LINE_REDIRECT_URI,
    state,
    scope:         'profile openid email',
  });
  return res.redirect(`https://access.line.me/oauth2/v2.1/authorize?${params}`);
});

// ── GitHub OAuth（2026-12-02）────────────────────────────────
//
//   GET /auth/github                 302 到 GitHub（登入；第一次用的人自動建帳）
//   GET /auth/oauth/login/github     同上（跟 Discord / LINE 的快速登入同一個網址樣式）
//   GET /auth/link/github?token=JWT  已登入的人把 GitHub 綁到目前帳號（訪客 = 改走登入）
//   GET /auth/github/callback        GitHub 導回來：驗 state → 換 token → 讀個人資料＋已驗證信箱 → 丟掉 token
//   GET /auth/github/me              Bearer JWT → { linked, login }（網站顯示「已用 GitHub 帳號 @login 登入」）
//
// 身分 = GitHub 數字 id（identities/github/{id}.json，一個 GitHub 只對應一個站上帳號）；權限只有
// read:user user:email；state 不靠資料庫（簽章 token ＋ HttpOnly cookie，見 services/githubOAuth.ts）。

function githubCookieSecure(): boolean {
  return (GITHUB_OAUTH?.redirectUri ?? '').startsWith('https://');
}

function redirectToGitHub(res: Response, mode: GitHubOAuthMode, linkUserId?: string): void {
  if (!GITHUB_OAUTH) return;
  const nonce = newStateNonce();
  const state = signGitHubState({ nonce, mode, ...(linkUserId ? { linkUserId } : {}) }, JWT_SECRET);
  res.append('Set-Cookie', stateCookie(nonce, githubCookieSecure()));
  res.redirect(buildGitHubAuthorizeUrl(GITHUB_OAUTH, state));
}

function startGitHubLogin(_req: Request, res: Response): void {
  if (!GITHUB_OAUTH_READY) {
    res.status(503).json({ error: 'GitHub 登入未設定' });
    return;
  }
  redirectToGitHub(res, 'login');
}

router.get('/github', startGitHubLogin);
router.get('/oauth/login/github', startGitHubLogin);

router.get('/link/github', async (req: Request, res: Response) => {
  if (!GITHUB_OAUTH_READY) {
    return res.status(503).json({ error: 'GitHub 登入未設定' });
  }
  const queryToken = (req.query.token as string | undefined) ?? undefined;
  const identity = await parseBearerUserId(req.headers.authorization, queryToken);
  if (!identity) {
    return res.status(401).json({ error: 'Unauthorized — login first' });
  }
  // 訪客沒有站上帳號可以綁 → 當成「用 GitHub 登入」。
  if (identity.isGuest) {
    redirectToGitHub(res, 'login');
    return;
  }
  redirectToGitHub(res, 'link', identity.userId);
});

router.get('/github/callback', async (req: Request, res: Response) => {
  const { code, state, error } = req.query as Record<string, string | undefined>;
  const cookieNonce = readStateCookie(req.headers.cookie);
  // state cookie 一次性：不管成功失敗都清掉。
  res.append('Set-Cookie', clearStateCookie(githubCookieSecure()));

  if (!GITHUB_OAUTH_READY || !GITHUB_OAUTH) {
    return res.redirect(`${FRONTEND_URL}?auth_error=github_failed&provider=github`);
  }
  if (error || !code) {
    return res.redirect(`${FRONTEND_URL}?auth_error=github_denied&provider=github`);
  }
  const parsedState = verifyGitHubState(state, cookieNonce, JWT_SECRET);
  if (!parsedState) {
    return res.redirect(`${FRONTEND_URL}?auth_error=invalid_state&provider=github`);
  }

  let ghIdentity: GitHubIdentityInput;
  try {
    // access token 只活在 fetchGitHubIdentityFromCode 裡面：不存、不寫 log。
    const fetched = await fetchGitHubIdentityFromCode(GITHUB_OAUTH, code);
    ghIdentity = {
      id:            fetched.id,
      login:         fetched.login,
      verifiedEmail: fetched.verifiedEmail,
      displayName:   fetched.name || fetched.login,
    };
  } catch (err) {
    console.error('[github-oauth]', err instanceof Error ? err.message : 'failed');
    return res.redirect(`${FRONTEND_URL}?auth_error=github_failed&provider=github`);
  }

  if (parsedState.mode === 'link' && parsedState.linkUserId) {
    const linked = await linkGitHubToAccount(parsedState.linkUserId, ghIdentity);
    if (!linked.ok) {
      const reason = linked.code === 'github_already_linked' || linked.code === 'account_has_other_github'
        ? linked.code
        : 'link_failed';
      return res.redirect(`${FRONTEND_URL}?link_error=${reason}&provider=github`);
    }
    return res.redirect(`${FRONTEND_URL}?link_ok=1&provider=github`);
  }

  const outcome = await loginOrRegisterWithGitHub(ghIdentity);
  if (!outcome.ok || !outcome.data) {
    if (outcome.code === 'missing_email') {
      respondAutoRegisterMissingEmail(res, 'github');
      return;
    }
    if (outcome.code === 'account_has_other_github') {
      return res.redirect(`${FRONTEND_URL}?auth_error=github_conflict&provider=github`);
    }
    respondAutoRegisterFailed(res, 'github');
    return;
  }
  const { account, created } = outcome.data;
  const token = issueJwt({
    sub:         account.userId,
    displayName: account.displayName || ghIdentity.login,
    provider:    'github',
  });
  const qs = new URLSearchParams({
    oauth_token: token,
    provider:    'github',
    quick_login: '1',
    ...(created ? { oauth_created: '1' } : {}),
  });
  return res.redirect(`${FRONTEND_URL}?${qs}`);
});

router.get('/github/me', async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : '';
  let sub = '';
  let provider = '';
  try {
    const payload = verify(token, JWT_SECRET) as JwtPayload & { sub?: string; provider?: string };
    sub = payload.sub ?? '';
    provider = payload.provider ?? '';
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!sub || provider === 'guest') {
    return res.json({ linked: false, login: null, signedInWithGitHub: false });
  }
  const account = await findAccountByUserId(sub);
  const gh = account?.github ?? null;
  return res.json({
    linked:             gh !== null,
    login:              gh ? gh.login : null,
    signedInWithGitHub: provider === 'github' && gh !== null,
  });
});

// ── OAuth quick-login entry points (2026-04-23 Edward) ───────
//
//   GET  /auth/oauth/login/discord — 302 到 Discord OAuth（state.mode=quickLogin）
//   GET  /auth/oauth/login/line    — 302 到 LINE   OAuth（同）
//   POST /auth/oauth/login/google  { idToken } — Firebase idToken 驗完查 email
//
// 語意：provider 的 email 已存在於 auth_users（= email-only 帳號那邊的 emailsLower），
// callback / handler 直接發 JWT 登入；找不到回 auth_error=provider_not_linked。
//
// 為什麼不合併 `/auth/discord` 跟 `/auth/oauth/login/discord`：原 `/auth/discord`
// callback 找不到 email 會 upsertUser 建新 row（= 傳統 OAuth 登入），是刻意保留
// 給「從來沒用 email 註冊、就是 Discord 用戶」的情境。quickLogin 是嚴格禁止建
// 新帳號的模式，所以要 split state。

router.get('/oauth/login/discord', async (_req: Request, res: Response) => {
  if (!DISCORD_OAUTH_READY) {
    return res.status(503).json({ error: 'Discord OAuth 未設定' });
  }
  const state = randomState();
  await createOAuthSession(state, 'discord', undefined, false, 'quickLogin');

  const params = new URLSearchParams({
    client_id:     DISCORD_CLIENT_ID,
    redirect_uri:  DISCORD_REDIRECT_URI,
    response_type: 'code',
    scope:         'identify email',
    state,
  });
  return res.redirect(`https://discord.com/api/oauth2/authorize?${params}`);
});

router.get('/oauth/login/line', async (_req: Request, res: Response) => {
  if (!LINE_OAUTH_READY) {
    return res.status(503).json({ error: 'Line Login 未設定' });
  }
  const state = randomState();
  await createOAuthSession(state, 'line', undefined, false, 'quickLogin');

  const params = new URLSearchParams({
    response_type: 'code',
    client_id:     LINE_CHANNEL_ID,
    redirect_uri:  LINE_REDIRECT_URI,
    state,
    scope:         'profile openid email',
  });
  return res.redirect(`https://access.line.me/oauth2/v2.1/authorize?${params}`);
});

/**
 * POST /auth/oauth/login/google { idToken }
 *
 *   idToken: Firebase Auth popup 拿到的 Google user.getIdToken()（前端用
 *   GoogleAuthProvider + signInWithPopup 取得）。
 *
 *   200 + { token, user, user.isNew=false } — email 已在庫，登入（補綁 firebase_uid）
 *   201 + { token, user, user.isNew=true }  — email 不在庫，**自動建帳**
 *   400 bad_id_token / missing_fields / provider_no_email — idToken 問題 / 無 email
 *   500 oauth_autoregister_failed — Firestore 寫入失敗
 *   503 — Firebase admin 未設定
 */
router.post('/oauth/login/google', emailFloodLimiter, async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as { idToken?: unknown };
  if (typeof body.idToken !== 'string' || body.idToken.length === 0) {
    return res.status(400).json({ error: 'idToken required', code: 'missing_fields' });
  }
  if (!isFirebaseAdminReady()) {
    return res.status(503).json({ error: 'Firebase admin 未設定' });
  }

  let email:       string | undefined;
  let googleUid:   string = '';
  let displayName: string = '';
  try {
    const decoded = await verifyIdToken(body.idToken);
    email       = decoded.email ?? undefined;
    googleUid   = decoded.uid || '';
    displayName = (decoded.name as string | undefined) ?? (email ? email.split('@')[0] : 'Google User');
  } catch {
    return res.status(400).json({ error: 'Invalid Firebase ID token', code: 'bad_id_token' });
  }

  const outcome = await oauthLoginOrAutoRegister({
    provider:           'google',
    providerExternalId: googleUid,
    email,
    displayName,
  });
  if ('error' in outcome) {
    if (outcome.error === 'missing_email') {
      return res.status(400).json({
        error: 'Google 帳號沒有授權 email scope，無法自動建帳',
        code:  'provider_no_email',
      });
    }
    return res.status(500).json({
      error: 'Google 自動建帳失敗，請稍後再試',
      code:  'oauth_autoregister_failed',
    });
  }

  return res.status(outcome.created ? 201 : 200).json({
    token: outcome.token,
    user: {
      uid:            outcome.userId,
      accountName:    outcome.accountName,
      displayName:    outcome.displayName,
      primaryEmail:   outcome.primaryEmail,
      provider:       'google',
      emailsVerified: outcome.created ? [outcome.primaryEmail] : [],
      isNew:          outcome.created,
    },
  });
});

export { router as authRouter };
export { handleLinkCallback as _handleLinkCallbackForTest };
