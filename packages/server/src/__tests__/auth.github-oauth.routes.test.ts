/**
 * 「用 GitHub 登入」（站長 2026-12-02）路由層測試。
 *
 * 帳號庫跑正式的 githubAuthAccounts，網路層換成假的 GitHub Contents API（同 auth.oauth-quick.routes.test）；
 * github.com 的 token 交換與 api.github.com 的 /user、/user/emails 也是假的，不會打到真 GitHub。
 *
 * 覆蓋：
 *   - /auth/providers 回 github:true；/auth/github 302 到 GitHub，權限只有 read:user user:email，帶 state cookie
 *   - 第一次登入：建帳號、綁 GitHub 數字 id（identities/github/{id}.json）、發 provider=github 的 JWT；
 *     access token 不寫進帳號庫
 *   - 再次登入：用數字 id 找回同一個帳號（login 改名、這次沒給 email 也行），login 更新
 *   - state 不對（cookie 不同 / 沒 cookie / 竄改）→ invalid_state，連 token 交換都不做
 *   - 沒有已驗證的主要信箱 → provider_no_email，不建帳號
 *   - 已登入的人 /auth/link/github → 綁上；GitHub id 已綁別的帳號 → link_error=github_already_linked，不改綁
 *   - 該 email 的帳號已綁另一個 GitHub → auth_error=github_conflict
 *   - /auth/github/me 回 login
 *   - 沒設 Client secret（ready=false）→ github:false、所有 GitHub 路由 503
 */

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import express, { type Express } from 'express';
import request from 'supertest';
import { verify, sign } from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-github-oauth';
const SECRET = process.env.JWT_SECRET;
process.env.FRONTEND_URL = 'https://test-frontend.example.com';
process.env.GITHUB_OAUTH_CLIENT_ID = 'test-gh-client-id';
process.env.GITHUB_OAUTH_CLIENT_SECRET = 'test-gh-client-secret';
process.env.GITHUB_OAUTH_REDIRECT_URI = 'https://server.example.test/auth/github/callback';
delete process.env.DISCORD_CLIENT_SECRET;
delete process.env.LINE_CHANNEL_SECRET;

const GH_API = 'https://api.github-contents.test';
const GH_REPO = 'test-owner/test-accounts';
process.env.GITHUB_ACCOUNTS_TOKEN = 'test-accounts-token';
process.env.GITHUB_ACCOUNTS_REPO = GH_REPO;
process.env.GITHUB_ACCOUNTS_BRANCH = 'main';
process.env.GITHUB_API_BASE = GH_API;

vi.mock('../services/firebase', () => ({
  isFirebaseAdminReady: () => false,
  getAdminFirestore: () => null,
  verifyIdToken: vi.fn(),
  initializeFirebase: vi.fn(),
}));

vi.mock('../services/supabase', () => ({
  upsertUser: vi.fn().mockResolvedValue('stub-id'),
  createOAuthSession: vi.fn(),
  consumeOAuthSession: vi.fn().mockResolvedValue(null),
  findUserIdByProviderIdentity: vi.fn().mockResolvedValue(null),
  linkProviderIdentity: vi.fn().mockResolvedValue(false),
  mergeUserAccounts: vi.fn().mockResolvedValue(false),
  absorbGuestIntoUser: vi.fn().mockResolvedValue(false),
  ensureUserForProviderIdentity: vi.fn().mockResolvedValue(null),
  ensureSupabaseUserForFirebase: vi.fn().mockResolvedValue(null),
  isSupabaseReady: () => false,
}));

vi.mock('../services/mailer', () => ({
  sendPasswordResetEmail: vi.fn(async () => ({ ok: true, messageId: 'stub' })),
  sendEmailVerificationEmail: vi.fn(),
  sendMail: vi.fn(),
  isMailerReady: vi.fn().mockResolvedValue(true),
  __setMailerForTest: vi.fn(),
}));

// ── 假 GitHub Contents API（帳號庫）────────────────────────────
let ghRepo = new Map<string, { content: string; sha: string }>();
let shaSeq = 0;
const CONTENTS_PREFIX = `${GH_API}/repos/${GH_REPO}/contents/`;

function fakeContents(url: string, opts?: { method?: string; body?: string }): Response {
  const path = decodeURI(url.slice(CONTENTS_PREFIX.length).split('?')[0]);
  const file = ghRepo.get(path);
  if ((opts?.method ?? 'GET') === 'GET') {
    return file
      ? { ok: true, status: 200, json: async () => ({ content: file.content, sha: file.sha }) } as Response
      : { ok: false, status: 404, json: async () => ({ message: 'Not Found' }) } as Response;
  }
  const body = JSON.parse(opts?.body ?? '{}') as { content: string; sha?: string };
  if (file && !body.sha) return { ok: false, status: 422, json: async () => ({}) } as Response;
  if (file && body.sha !== file.sha) return { ok: false, status: 409, json: async () => ({}) } as Response;
  ghRepo.set(path, { content: body.content, sha: `sha-${++shaSeq}` });
  return { ok: true, status: file ? 200 : 201, json: async () => ({}) } as Response;
}

function repoJson<T>(path: string): T | null {
  const f = ghRepo.get(path);
  return f ? JSON.parse(Buffer.from(f.content, 'base64').toString('utf8')) as T : null;
}

function repoText(): string {
  return Array.from(ghRepo.values(), (f) => Buffer.from(f.content, 'base64').toString('utf8')).join('\n');
}

// ── 假 GitHub OAuth / REST ─────────────────────────────────────
const ACCESS_TOKEN = 'gho_fake_access_token_never_stored';
let ghUser: { id: number; login: string; name: string | null } = { id: 4242, login: 'octo-player', name: 'Octo Player' };
let ghEmails: Array<{ email: string; primary: boolean; verified: boolean }> = [];
const fetchCalls: string[] = [];

beforeAll(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (global as any).fetch = vi.fn(async (url: string, opts?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    fetchCalls.push(url);
    if (url.startsWith(CONTENTS_PREFIX)) return fakeContents(url, opts);
    if (url === 'https://github.com/login/oauth/access_token') {
      const body = new URLSearchParams(opts?.body ?? '');
      const okBody = body.get('code') === 'good-code'
        && body.get('client_id') === 'test-gh-client-id'
        && body.get('client_secret') === 'test-gh-client-secret';
      return { ok: true, status: 200, json: async () => (okBody ? { access_token: ACCESS_TOKEN, scope: 'read:user,user:email' } : { error: 'bad_verification_code' }) } as Response;
    }
    const authed = opts?.headers?.Authorization === `Bearer ${ACCESS_TOKEN}`;
    if (url === 'https://api.github.com/user') {
      return authed
        ? { ok: true, status: 200, json: async () => ({ ...ghUser, avatar_url: null }) } as Response
        : { ok: false, status: 401, json: async () => ({}) } as Response;
    }
    if (url === 'https://api.github.com/user/emails') {
      return authed
        ? { ok: true, status: 200, json: async () => ghEmails } as Response
        : { ok: false, status: 401, json: async () => ({}) } as Response;
    }
    return { ok: false, status: 599, json: async () => ({}) } as Response;
  });
});

let app: Express;
let loginOrRegister: (p: { email: string; password: string }) => Promise<{ ok: boolean; data?: { userId: string } }>;

beforeAll(async () => {
  const { authRouter } = await import('../routes/auth');
  app = express();
  app.use(express.json());
  app.use('/auth', authRouter);
  loginOrRegister = (await import('../services/githubAuthAccounts')).loginOrRegister;
});

beforeEach(() => {
  ghRepo = new Map();
  shaSeq = 0;
  fetchCalls.length = 0;
  ghUser = { id: 4242, login: 'octo-player', name: 'Octo Player' };
  ghEmails = [{ email: 'octo@example.com', primary: true, verified: true }];
});

/** /auth/github（或 link）→ 取 GitHub 授權網址上的 state 與 Set-Cookie 裡的 nonce。 */
async function startFlow(path = '/auth/github'): Promise<{ state: string; cookie: string; location: string }> {
  const res = await request(app).get(path);
  expect(res.status).toBe(302);
  const location = res.headers.location as string;
  const state = new URL(location).searchParams.get('state') ?? '';
  const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const stateCookie = setCookie.find((c) => c.startsWith('gh_oauth_state=')) ?? '';
  return { state, cookie: stateCookie.split(';')[0], location };
}

async function callback(state: string, cookie: string | null, code = 'good-code'): Promise<URL> {
  let req = request(app).get(`/auth/github/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`);
  if (cookie) req = req.set('Cookie', cookie);
  const res = await req;
  expect(res.status).toBe(302);
  return new URL(res.headers.location as string);
}

function jwtOf(url: URL): { sub: string; provider: string; displayName: string } {
  const token = url.searchParams.get('oauth_token');
  expect(token).toBeTruthy();
  return verify(token as string, SECRET) as { sub: string; provider: string; displayName: string };
}

describe('GitHub OAuth start', () => {
  it('/auth/providers reports github:true when client id + secret + account store are set', async () => {
    const res = await request(app).get('/auth/providers');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ discord: false, line: false, google: false, github: true });
  });

  it('/auth/github redirects to GitHub with minimal scopes and sets an HttpOnly state cookie', async () => {
    const res = await request(app).get('/auth/github');
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.location as string);
    expect(`${loc.origin}${loc.pathname}`).toBe('https://github.com/login/oauth/authorize');
    expect(loc.searchParams.get('client_id')).toBe('test-gh-client-id');
    expect(loc.searchParams.get('redirect_uri')).toBe('https://server.example.test/auth/github/callback');
    expect(loc.searchParams.get('scope')).toBe('read:user user:email');
    expect(loc.searchParams.get('scope')).not.toMatch(/repo|write|admin/);
    expect(loc.searchParams.get('state')).toBeTruthy();
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('gh_oauth_state='));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/auth\/github/);
    expect(cookie).toMatch(/Secure/);
  });

  it('/auth/oauth/login/github is the same login entry', async () => {
    const res = await request(app).get('/auth/oauth/login/github');
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain('https://github.com/login/oauth/authorize?');
  });
});

describe('GitHub OAuth callback — login / auto-register', () => {
  it('first login creates an account keyed by the numeric GitHub id and issues a github JWT', async () => {
    const { state, cookie } = await startFlow();
    const url = await callback(state, cookie);
    expect(url.origin).toBe('https://test-frontend.example.com');
    expect(url.searchParams.get('provider')).toBe('github');
    expect(url.searchParams.get('oauth_created')).toBe('1');
    const payload = jwtOf(url);
    expect(payload.provider).toBe('github');
    expect(payload.displayName).toBe('Octo Player');

    const idx = repoJson<{ userId: string }>('identities/github/4242.json');
    expect(idx?.userId).toBe(payload.sub);
    const acct = await (await import('../services/githubAuthAccounts')).findAccountByUserId(payload.sub);
    expect(acct?.github).toEqual({ id: 4242, login: 'octo-player' });
    expect(acct?.primaryEmail).toBe('octo@example.com');
    // The access token is used once and never written anywhere.
    expect(repoText()).not.toContain(ACCESS_TOKEN);
  });

  it('a returning user is found by numeric id even after renaming and without an email; login is refreshed', async () => {
    const first = jwtOf(await callback(...Object.values(await startFlow()).slice(0, 2) as [string, string]));
    ghUser = { id: 4242, login: 'octo-renamed', name: null };
    ghEmails = [];
    const { state, cookie } = await startFlow();
    const url = await callback(state, cookie);
    const second = jwtOf(url);
    expect(second.sub).toBe(first.sub);
    expect(url.searchParams.get('oauth_created')).toBeNull();
    const acct = await (await import('../services/githubAuthAccounts')).findAccountByUserId(second.sub);
    expect(acct?.github?.login).toBe('octo-renamed');
  });

  it('logs into an existing password account with the same verified email and binds the GitHub id', async () => {
    const pw = await loginOrRegister({ email: 'octo@example.com', password: 'abcd1234' });
    const { state, cookie } = await startFlow();
    const payload = jwtOf(await callback(state, cookie));
    expect(payload.sub).toBe(pw.data?.userId);
    expect(repoJson<{ userId: string }>('identities/github/4242.json')?.userId).toBe(pw.data?.userId);
  });

  it('state signed for another browser (cookie nonce differs) → invalid_state, no token exchange', async () => {
    const a = await startFlow();
    const b = await startFlow();
    fetchCalls.length = 0;
    const url = await callback(a.state, b.cookie);
    expect(url.searchParams.get('auth_error')).toBe('invalid_state');
    expect(url.searchParams.get('oauth_token')).toBeNull();
    expect(fetchCalls.some((u) => u.includes('github.com/login/oauth/access_token'))).toBe(false);
  });

  it('missing state cookie → invalid_state', async () => {
    const { state } = await startFlow();
    const url = await callback(state, null);
    expect(url.searchParams.get('auth_error')).toBe('invalid_state');
  });

  it('forged state (not signed by this server) → invalid_state', async () => {
    const forged = sign({ p: 'github-oauth', n: 'abc', m: 'login' }, 'some-other-secret');
    const url = await callback(forged, 'gh_oauth_state=abc');
    expect(url.searchParams.get('auth_error')).toBe('invalid_state');
  });

  it('GitHub denied (no code) → github_denied', async () => {
    const res = await request(app).get('/auth/github/callback?error=access_denied');
    expect(res.status).toBe(302);
    expect(new URL(res.headers.location as string).searchParams.get('auth_error')).toBe('github_denied');
  });

  it('no verified primary email for a new user → provider_no_email, no account created', async () => {
    ghEmails = [
      { email: 'unverified@example.com', primary: true, verified: false },
      { email: 'secondary@example.com', primary: false, verified: true },
    ];
    const { state, cookie } = await startFlow();
    const url = await callback(state, cookie);
    expect(url.searchParams.get('auth_error')).toBe('provider_no_email');
    expect(url.searchParams.get('provider')).toBe('github');
    expect(url.searchParams.get('oauth_token')).toBeNull();
    expect(ghRepo.size).toBe(0);
  });

  it('the email account is already bound to another GitHub id → github_conflict, nothing rebound', async () => {
    const { state, cookie } = await startFlow();
    const owner = jwtOf(await callback(state, cookie));
    ghUser = { id: 9999, login: 'someone-else', name: null };
    const second = await startFlow();
    const url = await callback(second.state, second.cookie);
    expect(url.searchParams.get('auth_error')).toBe('github_conflict');
    expect(ghRepo.has('identities/github/9999.json')).toBe(false);
    const acct = await (await import('../services/githubAuthAccounts')).findAccountByUserId(owner.sub);
    expect(acct?.github?.id).toBe(4242);
  });
});

describe('GitHub OAuth — link to a logged-in account', () => {
  async function passwordUserJwt(email: string): Promise<{ jwt: string; userId: string }> {
    const r = await loginOrRegister({ email, password: 'abcd1234' });
    const userId = r.data?.userId ?? '';
    return { userId, jwt: sign({ sub: userId, displayName: 'pw', provider: 'password' }, SECRET) };
  }

  it('binds GitHub to the current account (state carries the signed user id)', async () => {
    ghEmails = [{ email: 'different@example.com', primary: true, verified: true }];
    const me = await passwordUserJwt('linker@example.com');
    const { state, cookie, location } = await startFlow(`/auth/link/github?token=${encodeURIComponent(me.jwt)}`);
    expect(location).toContain('scope=read%3Auser+user%3Aemail');
    const url = await callback(state, cookie);
    expect(url.searchParams.get('link_ok')).toBe('1');
    expect(url.searchParams.get('provider')).toBe('github');
    expect(repoJson<{ userId: string }>('identities/github/4242.json')?.userId).toBe(me.userId);

    const meRes = await request(app).get('/auth/github/me').set('Authorization', `Bearer ${me.jwt}`);
    expect(meRes.body).toEqual({ linked: true, login: 'octo-player', signedInWithGitHub: false });
  });

  it('a GitHub id already bound to another account fails with github_already_linked and is not rebound', async () => {
    const a = await passwordUserJwt('alice@example.com');
    const b = await passwordUserJwt('bob@example.com');
    const first = await startFlow(`/auth/link/github?token=${encodeURIComponent(a.jwt)}`);
    expect((await callback(first.state, first.cookie)).searchParams.get('link_ok')).toBe('1');

    const second = await startFlow(`/auth/link/github?token=${encodeURIComponent(b.jwt)}`);
    const url = await callback(second.state, second.cookie);
    expect(url.searchParams.get('link_error')).toBe('github_already_linked');
    expect(repoJson<{ userId: string }>('identities/github/4242.json')?.userId).toBe(a.userId);
    const acctB = await (await import('../services/githubAuthAccounts')).findAccountByUserId(b.userId);
    expect(acctB?.github ?? null).toBeNull();
  });

  it('link without a token → 401', async () => {
    const res = await request(app).get('/auth/link/github');
    expect(res.status).toBe(401);
  });

  it('/auth/github/me after a GitHub login says signedInWithGitHub', async () => {
    const { state, cookie } = await startFlow();
    const url = await callback(state, cookie);
    const token = url.searchParams.get('oauth_token') as string;
    const res = await request(app).get('/auth/github/me').set('Authorization', `Bearer ${token}`);
    expect(res.body).toEqual({ linked: true, login: 'octo-player', signedInWithGitHub: true });
  });
});

describe('GitHub OAuth not configured (ready=false)', () => {
  it('hides the provider and answers 503 on every GitHub route', async () => {
    const saved = process.env.GITHUB_OAUTH_CLIENT_SECRET;
    process.env.GITHUB_OAUTH_CLIENT_SECRET = '';
    vi.resetModules();
    try {
      const { authRouter } = await import('../routes/auth');
      const bare = express();
      bare.use('/auth', authRouter);
      const providers = await request(bare).get('/auth/providers');
      expect(providers.body.github).toBe(false);
      for (const path of ['/auth/github', '/auth/oauth/login/github', '/auth/link/github']) {
        const res = await request(bare).get(path);
        expect(res.status).toBe(503);
        expect(res.headers.location).toBeUndefined();
      }
      const cb = await request(bare).get('/auth/github/callback?code=x&state=y');
      expect(new URL(cb.headers.location as string).searchParams.get('auth_error')).toBe('github_failed');
    } finally {
      process.env.GITHUB_OAUTH_CLIENT_SECRET = saved;
      vi.resetModules();
    }
  });
});
