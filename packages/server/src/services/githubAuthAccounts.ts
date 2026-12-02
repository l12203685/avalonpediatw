/**
 * GitHub-backed 帳號庫 (Edward 2026-06-26「全改 GitHub-only」)。
 *
 * 取代 firestoreAuthAccounts —— email/password 帳號改存一個 **private** GitHub
 * repo，讓整個架構只依賴 GitHub，不再需要 Firebase/Firestore。本檔導出的符號與
 * 簽名刻意與 firestoreAuthAccounts 對齊，是 routes/auth.ts 的 drop-in。
 *
 * 儲存模型（為什麼這樣設計）：
 *   - 一帳號一檔 `accounts/{sha256(emailLower)}.json`。用 email 的 sha256 當檔名 →
 *     固定長度、路徑安全、檔名本身不外洩 email；email 明文存在檔案內。查帳號 =
 *     算 hash 直接 GET 該路徑，O(1)，不需列目錄。
 *   - 註冊用 GitHub Contents API 的「建檔」語意做樂觀鎖：對已存在的路徑做無 sha
 *     的 PUT 會回 422 → 代表 email 已被註冊（或同時有人搶註冊），據此走登入。
 *   - 密碼用既有 scrypt hash（passwordHash.ts），**絕不存明文**。因為含密碼雜湊，
 *     這個 repo 必須是 private。
 *
 * 啟用（未設則回 no_store，行為等同 Firestore 未配置時）：
 *   GITHUB_ACCOUNTS_TOKEN   對該 repo 有 contents:write 的 fine-grained PAT
 *   GITHUB_ACCOUNTS_REPO    "owner/repo"，**務必 private**
 *   GITHUB_ACCOUNTS_BRANCH  預設 main
 *   GITHUB_API_BASE         預設 https://api.github.com
 *
 * 取捨：登入要打 1 次 GitHub API(~0.3-1s)、註冊 2 次(~1-2s)，比 Firestore 慢，但
 * 對休閒桌遊可接受，且換來「零 Firebase 依賴」。並非為高併發/高頻登入設計。
 */

import { createHash, randomBytes } from 'crypto';
import { hashPassword, verifyPassword, normalizeEmail } from './passwordHash';
import { repoWriteKey, serializeRepoWrite } from './githubRepoWrites';

// ── 設定 ────────────────────────────────────────────────────
const TOKEN  = process.env.GITHUB_ACCOUNTS_TOKEN  || '';
const REPO   = process.env.GITHUB_ACCOUNTS_REPO   || '';
const BRANCH = process.env.GITHUB_ACCOUNTS_BRANCH || 'main';
const API    = process.env.GITHUB_API_BASE        || 'https://api.github.com';

export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000; // 30 min（對齊 firestore 版）

/** True iff token + "owner/repo" 都設定好，帳號庫才會實際運作。 */
export function isGitHubAccountsConfigured(): boolean {
  return TOKEN.length > 0 && /^[^/\s]+\/[^/\s]+$/.test(REPO);
}

// ── 型別（與 firestoreAuthAccounts 對齊）────────────────────
interface AccountOpResult<T = void> {
  ok:      boolean;
  code?:   string;
  reason?: string;
  data?:   T;
}

export interface AccountRecord {
  userId:         string;
  accountName:    string;
  primaryEmail:   string;
  emails:         string[];
  emailsVerified: string[];
  displayName:    string;
  photoUrl:       string | null;
  /** 綁定的 GitHub 帳號（數字 id = 唯一對應；login 只是顯示用，每次登入更新）；沒綁 → null。 */
  github?:        { id: number; login: string } | null;
}

/**
 * 帳號上記的 GitHub 身分（站長 2026-12-02「用 github 帳號/信箱 來作唯一對應」）。
 * `id` 是 GitHub 的數字 user id，永遠不變，是唯一對應的鍵；`login`、`email` 會變，只當顯示／查詢欄位，
 * 每次用 GitHub 登入都重寫。這些只存在 private 帳號庫，不進公開 repo。
 */
interface StoredGitHubIdentity {
  id:        number;
  login:     string;
  /** 最近一次登入時 GitHub 回的「已驗證主要信箱」；沒有 → null。 */
  email:     string | null;
  linkedAt:  number;
  updatedAt: number;
}

/** repo 內持久化的帳號形狀（比 AccountRecord 多 passwordHash / timestamps）。 */
interface StoredAccount {
  userId:         string;
  emailLower:     string;
  primaryEmail:   string;
  accountName:    string;
  displayName:    string;
  photoUrl:       string | null;
  passwordHash:   string;
  emails:         string[];
  emailsVerified: string[];
  createdAt:      number;
  updatedAt:      number;
  github?:        StoredGitHubIdentity;
}

interface StoredResetSession {
  userId:      string;
  emailLower:  string;
  accountName: string;
  expiresAt:   number;
  consumedAt?: number;
}

// ── 帳號庫最近一次失敗（站長 2026-12-02「我點登入後畫面沒有顯示我登入的狀態」）────────
// 登入失敗時只會回「自動建立帳號失敗」，看不出是哪一步。這裡只記「讀或寫、HTTP 狀態碼、時間」——
// 不記路徑（路徑是信箱雜湊）、不記內容——給 /api/health/deep 顯示，查得出是 repo 不存在、權杖沒權限還是 repo 是空的。
export interface AccountsStoreFailure { op: 'read' | 'write'; status: number; at: string }
let lastStoreFailure: AccountsStoreFailure | null = null;

function noteStoreFailure(op: AccountsStoreFailure['op'], status: number): void {
  lastStoreFailure = { op, status, at: new Date().toISOString() };
  console.error(`[githubAuthAccounts] ${op} failed: HTTP ${status}`);
}

/** 最近一次讀寫失敗（沒有 → null）。 */
export function lastAccountsStoreFailure(): AccountsStoreFailure | null {
  return lastStoreFailure;
}

/** 測試用：清掉最近一次失敗。 */
export function resetAccountsStoreFailureForTests(): void {
  lastStoreFailure = null;
}

/**
 * 帳號庫健康檢查（只讀，不寫任何檔）：repo 讀得到嗎、是不是空的、最近一次寫入有沒有失敗。
 * 有問題 → throw 一句短的原因（不含網址或權杖）。
 */
export async function probeGitHubAccountsStore(fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!isGitHubAccountsConfigured()) throw new Error('not configured');
  const repoRes = await fetchImpl(`${API}/repos/${REPO}`, { headers: ghHeaders() });
  if (repoRes.status === 404 || repoRes.status === 403 || repoRes.status === 401) {
    throw new Error(`repo not reachable (HTTP ${repoRes.status}): repo missing or token has no access to it`);
  }
  if (!repoRes.ok) throw new Error(`repo check failed (HTTP ${repoRes.status})`);
  const commitsRes = await fetchImpl(`${API}/repos/${REPO}/commits?per_page=1&sha=${encodeURIComponent(BRANCH)}`, { headers: ghHeaders() });
  if (commitsRes.status === 409) throw new Error('repo is empty: add one commit (e.g. a README)');
  if (commitsRes.status === 404) throw new Error(`branch ${BRANCH} not found`);
  if (!commitsRes.ok) throw new Error(`branch check failed (HTTP ${commitsRes.status})`);
  if (lastStoreFailure) {
    const hint = lastStoreFailure.op === 'write' && (lastStoreFailure.status === 403 || lastStoreFailure.status === 404)
      ? ' — token likely lacks Contents: Read and write on this repo'
      : '';
    throw new Error(`last ${lastStoreFailure.op} failed HTTP ${lastStoreFailure.status} at ${lastStoreFailure.at}${hint}`);
  }
}

// ── GitHub Contents API helpers ─────────────────────────────
function ghHeaders(): Record<string, string> {
  return {
    Authorization:          `Bearer ${TOKEN}`,
    Accept:                 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent':           'avalonpediatw-accounts',
  };
}

function emailLocalPart(email: string): string {
  const at = email.indexOf('@');
  return at > 0 ? email.slice(0, at) : email;
}

function accountPath(emailLower: string): string {
  const h = createHash('sha256').update(emailLower).digest('hex');
  return `accounts/${h}.json`;
}

function resetPath(token: string): string {
  return `reset_sessions/${token}.json`;
}

/**
 * 反查索引 `users/{userId}.json` → { emailLower }。帳號檔以 email hash 為路徑，
 * 但 password-change / 編輯個人檔案這兩條路只拿得到 userId（JWT sub），Contents
 * API 又不能用欄位查詢 → 註冊時順手寫一份索引，換 O(1) 直接 GET。
 */
function userIndexPath(userId: string): string {
  return `users/${userId}.json`;
}

/** 經索引解出帳號檔的 {data, sha, path}；索引或帳號檔缺一 → null。 */
async function resolveAccountByUserId(
  userId: string,
): Promise<{ data: StoredAccount; sha: string; path: string } | null> {
  const idx = await ghGetJson<{ emailLower: string }>(userIndexPath(userId));
  if (!idx) return null;
  const path = accountPath(idx.data.emailLower);
  const acct = await ghGetJson<StoredAccount>(path);
  if (!acct) return null;
  return { data: acct.data, sha: acct.sha, path };
}

/** GET 一個 JSON 檔 → { data, sha }；404 → null；其他錯誤 → throw。 */
async function ghGetJson<T>(path: string): Promise<{ data: T; sha: string } | null> {
  const url = `${API}/repos/${REPO}/contents/${encodeURI(path)}?ref=${encodeURIComponent(BRANCH)}`;
  const res = await fetch(url, { headers: ghHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) {
    noteStoreFailure('read', res.status);
    throw new Error(`GET ${path} → ${res.status}`);
  }
  const body = (await res.json()) as { content?: string; sha: string };
  const json = Buffer.from(body.content ?? '', 'base64').toString('utf8');
  return { data: JSON.parse(json) as T, sha: body.sha };
}

/**
 * PUT 一個 JSON 檔。建檔不帶 sha；更新帶 sha。
 * 回傳 status；caller 自行處理 422（建檔撞已存在）。
 */
async function ghPutJson(path: string, obj: unknown, message: string, sha?: string): Promise<number> {
  const url = `${API}/repos/${REPO}/contents/${encodeURI(path)}`;
  const content = Buffer.from(JSON.stringify(obj, null, 2), 'utf8').toString('base64');
  const body: Record<string, unknown> = { message, content, branch: BRANCH };
  if (sha) body.sha = sha;
  // 同一個 repo 的寫入排隊（2026-11-25）：機器人的狀態檔（模擬瓦進行中的題目，最多每 25 秒寫一次）也寫這個
  // repo；同一瞬間兩個寫入會有一個被 GitHub 拒絕（409）。見 services/githubRepoWrites.ts。
  const res = await serializeRepoWrite(repoWriteKey(REPO, BRANCH), () => fetch(url, {
    method:  'PUT',
    headers: { ...ghHeaders(), 'Content-Type': 'application/json' },
    body:    JSON.stringify(body),
  }));
  // 422 = 建檔撞到已存在（唯一索引正常的「已經有了」），不算故障。
  if (res.status !== 200 && res.status !== 201 && res.status !== 422) noteStoreFailure('write', res.status);
  else if (lastStoreFailure?.op === 'write') lastStoreFailure = null;
  return res.status;
}

function toAccountRecord(a: StoredAccount): AccountRecord {
  return {
    userId:         a.userId,
    accountName:    a.accountName,
    primaryEmail:   a.primaryEmail,
    emails:         Array.isArray(a.emails) ? a.emails : [],
    emailsVerified: Array.isArray(a.emailsVerified) ? a.emailsVerified : [],
    displayName:    a.displayName,
    photoUrl:       a.photoUrl ?? null,
    github:         a.github && typeof a.github.id === 'number'
      ? { id: a.github.id, login: a.github.login }
      : null,
  };
}

// ── 公開 API（drop-in for firestoreAuthAccounts）────────────

/**
 * 登入或註冊（email 不存在→建帳號；存在+密碼對→登入；存在+密碼錯→bad_credentials）。
 * Caller 須先驗 email 格式 + 密碼強度。
 */
export async function loginOrRegister(params: {
  email:    string;
  password: string;
}): Promise<AccountOpResult<{
  userId:       string;
  accountName:  string;
  primaryEmail: string;
  displayName:  string;
  created:      boolean;
}>> {
  if (!isGitHubAccountsConfigured()) {
    return { ok: false, code: 'no_store', reason: '帳戶資料庫未配置' };
  }

  const emailTrim  = params.email.trim();
  const emailLower = normalizeEmail(params.email);
  const path       = accountPath(emailLower);

  try {
    const existing = await ghGetJson<StoredAccount>(path);

    // Path A — 登入既有帳號
    if (existing) {
      const ok = await verifyPassword(params.password, existing.data.passwordHash ?? '');
      if (!ok) return { ok: false, code: 'bad_credentials', reason: '密碼錯誤' };
      return {
        ok: true,
        data: {
          userId:       existing.data.userId,
          accountName:  existing.data.accountName ?? emailLocalPart(emailTrim),
          primaryEmail: existing.data.primaryEmail ?? emailTrim,
          displayName:  existing.data.displayName ?? emailLocalPart(emailTrim),
          created:      false,
        },
      };
    }

    // Path B — 新帳號
    let passwordHash: string;
    try {
      passwordHash = await hashPassword(params.password);
    } catch {
      return { ok: false, code: 'hash_failed', reason: '密碼處理失敗' };
    }

    const userId  = randomBytes(16).toString('hex');
    const display = emailLocalPart(emailTrim);
    const now     = Date.now();
    const record: StoredAccount = {
      userId,
      emailLower,
      primaryEmail:   emailTrim,
      accountName:    display,
      displayName:    display,
      photoUrl:       null,
      passwordHash,
      emails:         [emailTrim],
      emailsVerified: [],
      createdAt:      now,
      updatedAt:      now,
    };

    const status = await ghPutJson(path, record, `account: register ${userId}`);

    // 422 = 路徑已存在（GET 與 PUT 之間有人搶先註冊同 email）→ 退化成登入。
    if (status === 422) {
      const racer = await ghGetJson<StoredAccount>(path);
      if (racer) {
        const ok = await verifyPassword(params.password, racer.data.passwordHash ?? '');
        if (!ok) return { ok: false, code: 'bad_credentials', reason: '密碼錯誤' };
        return {
          ok: true,
          data: {
            userId:       racer.data.userId,
            accountName:  racer.data.accountName,
            primaryEmail: racer.data.primaryEmail,
            displayName:  racer.data.displayName,
            created:      false,
          },
        };
      }
    }
    if (status !== 200 && status !== 201) {
      return { ok: false, code: 'write_failed', reason: `帳號寫入失敗 (${status})` };
    }

    // best-effort：寫 userId → email 反查索引，changePassword / 編輯個人檔案靠它
    // 用 userId（JWT sub）找到帳號檔。失敗不影響註冊結果，只代表這兩個功能要
    // 等索引補上才能用——log 起來，不 throw。
    try {
      await ghPutJson(userIndexPath(userId), { emailLower }, `account: index ${userId}`);
    } catch (err) {
      console.error('[githubAuthAccounts] write user index failed:', err instanceof Error ? err.message : err);
    }

    return {
      ok: true,
      data: {
        userId,
        accountName:  display,
        primaryEmail: emailTrim,
        displayName:  display,
        created:      true,
      },
    };
  } catch (err) {
    console.error('[githubAuthAccounts] loginOrRegister error:', err instanceof Error ? err.message : err);
    return { ok: false, code: 'store_error', reason: '帳戶資料庫錯誤' };
  }
}

/** 用 email 查帳號；找不到或未配置 → null。 */
export async function findAccountByEmail(email: string): Promise<AccountRecord | null> {
  if (!isGitHubAccountsConfigured()) return null;
  try {
    const found = await ghGetJson<StoredAccount>(accountPath(normalizeEmail(email)));
    return found ? toAccountRecord(found.data) : null;
  } catch (err) {
    console.error('[githubAuthAccounts] findAccountByEmail error:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** 建立一次性密碼重設 token（caller 負責把 token 連結寄出）。 */
export async function createPasswordResetSession(params: {
  userId:      string;
  accountName: string;
  email:       string;
}): Promise<AccountOpResult<{ token: string; expiresAt: number }>> {
  if (!isGitHubAccountsConfigured()) {
    return { ok: false, code: 'no_store', reason: '帳戶資料庫未配置' };
  }
  const token     = randomBytes(32).toString('hex');
  const expiresAt = Date.now() + PASSWORD_RESET_TTL_MS;
  const session: StoredResetSession = {
    userId:      params.userId,
    emailLower:  normalizeEmail(params.email),
    accountName: params.accountName,
    expiresAt,
  };
  try {
    const status = await ghPutJson(resetPath(token), session, `reset: create ${params.userId}`);
    if (status !== 200 && status !== 201) {
      return { ok: false, code: 'write_failed', reason: `重設 session 寫入失敗 (${status})` };
    }
    return { ok: true, data: { token, expiresAt } };
  } catch (err) {
    console.error('[githubAuthAccounts] createPasswordResetSession error:', err instanceof Error ? err.message : err);
    return { ok: false, code: 'store_error', reason: '帳戶資料庫錯誤' };
  }
}

/** 消耗重設 token 並改密碼。 */
export async function consumePasswordResetAndSet(params: {
  token:       string;
  newPassword: string;
}): Promise<AccountOpResult<{ userId: string }>> {
  if (!isGitHubAccountsConfigured()) {
    return { ok: false, code: 'no_store', reason: '帳戶資料庫未配置' };
  }

  let newHash: string;
  try {
    newHash = await hashPassword(params.newPassword);
  } catch {
    return { ok: false, code: 'hash_failed', reason: '密碼處理失敗' };
  }

  try {
    // code 值對齊 firestoreAuthAccounts（routes/auth.ts 的狀態碼判斷寫死這幾個
    // 小寫字串，不是 firestore/github 哪個店家特有的命名 — 兩邊必須一致）。
    const sess = await ghGetJson<StoredResetSession>(resetPath(params.token));
    if (!sess) return { ok: false, code: 'token_invalid', reason: '連結失效' };
    if (sess.data.consumedAt) return { ok: false, code: 'token_used', reason: '連結已使用過' };
    if ((sess.data.expiresAt ?? 0) < Date.now()) {
      return { ok: false, code: 'token_expired', reason: '連結已過期' };
    }

    const acctPath = accountPath(sess.data.emailLower);
    const acct = await ghGetJson<StoredAccount>(acctPath);
    if (!acct) return { ok: false, code: 'error', reason: '帳號不存在' };

    const updated: StoredAccount = { ...acct.data, passwordHash: newHash, updatedAt: Date.now() };
    const s1 = await ghPutJson(acctPath, updated, `account: reset password ${acct.data.userId}`, acct.sha);
    if (s1 !== 200 && s1 !== 201) {
      return { ok: false, code: 'write_failed', reason: `改密碼失敗 (${s1})` };
    }

    // 標記 session 已消耗（best-effort；改密碼已成功，標記失敗不影響結果）。
    await ghPutJson(
      resetPath(params.token),
      { ...sess.data, consumedAt: Date.now() },
      `reset: consume ${acct.data.userId}`,
      sess.sha,
    ).catch(() => undefined);

    return { ok: true, data: { userId: acct.data.userId } };
  } catch (err) {
    console.error('[githubAuthAccounts] consumePasswordResetAndSet error:', err instanceof Error ? err.message : err);
    return { ok: false, code: 'store_error', reason: '帳戶資料庫錯誤' };
  }
}

/**
 * OAuth 自動建帳。GitHub-only 架構下 Discord／LINE／Google 已停用（無 UI 入口），呼叫一律回 no_store（優雅失敗）。
 *
 * `github`（站長 2026-12-02 開放「用 GitHub 登入」）：依「已驗證的 email」找帳號，找不到就建一個（密碼存隨機雜湊，
 * 之後要用信箱＋密碼登入可走「忘記密碼」）。**只負責「這個 email 的帳號」**——GitHub 數字 id 的唯一對應由
 * `loginOrRegisterWithGitHub` / `linkGitHubToAccount` 在這之後綁上（identities/github/{id}.json）。
 */
export async function ensureAccountByOAuthEmail(params: {
  provider:           'discord' | 'line' | 'google' | 'github';
  providerExternalId: string;
  email:              string;
  displayName:        string;
}): Promise<AccountOpResult<{ account: AccountRecord; created: boolean }>> {
  if (params.provider !== 'github') {
    return { ok: false, code: 'no_store', reason: 'OAuth 已停用（GitHub-only）' };
  }
  if (!isGitHubAccountsConfigured()) {
    return { ok: false, code: 'no_store', reason: '帳戶資料庫未配置' };
  }
  const emailTrim  = params.email.trim();
  if (!emailTrim.includes('@')) return { ok: false, code: 'missing_email', reason: '沒有 email' };
  const emailLower = normalizeEmail(emailTrim);
  const path       = accountPath(emailLower);
  try {
    const existing = await ghGetJson<StoredAccount>(path);
    if (existing) return { ok: true, data: { account: toAccountRecord(existing.data), created: false } };

    const userId  = randomBytes(16).toString('hex');
    const display = params.displayName.trim() || emailLocalPart(emailTrim);
    const now     = Date.now();
    const record: StoredAccount = {
      userId,
      emailLower,
      primaryEmail:   emailTrim,
      accountName:    emailLocalPart(emailTrim),
      displayName:    display,
      photoUrl:       null,
      // 沒有人知道的隨機密碼：這個帳號只能用 GitHub 登入，直到本人用「忘記密碼」設一個。
      passwordHash:   await hashPassword(randomBytes(24).toString('hex')),
      emails:         [emailTrim],
      // GitHub 回的是「已驗證」的主要信箱。
      emailsVerified: [emailTrim],
      createdAt:      now,
      updatedAt:      now,
    };
    const status = await ghPutJson(path, record, `account: register ${userId} (${params.provider})`);
    if (status === 422) {
      // GET 與 PUT 之間有人用同一個 email 註冊 → 用那個帳號。
      const racer = await ghGetJson<StoredAccount>(path);
      if (racer) return { ok: true, data: { account: toAccountRecord(racer.data), created: false } };
    }
    if (status !== 200 && status !== 201) {
      return { ok: false, code: 'write_failed', reason: `帳號寫入失敗 (${status})` };
    }
    try {
      await ghPutJson(userIndexPath(userId), { emailLower }, `account: index ${userId}`);
    } catch (err) {
      console.error('[githubAuthAccounts] write user index failed:', err instanceof Error ? err.message : err);
    }
    return { ok: true, data: { account: toAccountRecord(record), created: true } };
  } catch (err) {
    console.error('[githubAuthAccounts] ensureAccountByOAuthEmail error:', err instanceof Error ? err.message : err);
    return { ok: false, code: 'store_error', reason: '帳戶資料庫錯誤' };
  }
}

// ── GitHub 身分：一個 GitHub 帳號只對應一個站上帳號 ─────────────
//
// 唯一性（= 資料庫的 unique index）：`identities/github/{GitHub 數字 id}.json` → { userId }。
// 建這個檔用 Contents API 的「建檔」語意（PUT 不帶 sha），路徑已存在時 GitHub 回 422 —— 兩個站上帳號同時
// 搶同一個 GitHub id 也只有一個會成功。另一邊（帳號檔裡的 `github.id`）保證一個站上帳號只綁一個 GitHub。

/** GitHub 身分索引檔路徑（只用數字 id；不用 login，login 會改名）。 */
export function githubIdentityPath(githubId: number): string {
  return `identities/github/${githubId}.json`;
}

export interface GitHubIdentityInput {
  id:            number;
  login:         string;
  verifiedEmail: string | null;
  displayName:   string;
}

export type GitHubBindCode =
  | 'no_store'
  | 'missing_email'
  | 'github_already_linked'
  | 'account_has_other_github'
  | 'not_found'
  | 'write_failed'
  | 'store_error';

function isValidGitHubId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
}

async function readGitHubIndex(githubId: number): Promise<{ userId: string } | null> {
  const found = await ghGetJson<{ userId?: unknown }>(githubIdentityPath(githubId));
  if (!found || typeof found.data.userId !== 'string' || found.data.userId.length === 0) return null;
  return { userId: found.data.userId };
}

/** 用 GitHub 數字 id 找站上帳號；沒綁、未配置或讀不到 → null。 */
export async function findAccountByGitHubId(githubId: number): Promise<AccountRecord | null> {
  if (!isGitHubAccountsConfigured() || !isValidGitHubId(githubId)) return null;
  try {
    const idx = await readGitHubIndex(githubId);
    if (!idx) return null;
    const found = await resolveAccountByUserId(idx.userId);
    return found ? toAccountRecord(found.data) : null;
  } catch (err) {
    console.error('[githubAuthAccounts] findAccountByGitHubId error:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** 把帳號檔上的 github 欄位寫成這次的 login / email（id 不變）。 */
async function writeGitHubFields(
  found: { data: StoredAccount; sha: string; path: string },
  identity: GitHubIdentityInput,
): Promise<{ ok: true; account: StoredAccount } | { ok: false; status: number }> {
  const now = Date.now();
  const prev = found.data.github;
  const updated: StoredAccount = {
    ...found.data,
    github: {
      id:        identity.id,
      login:     identity.login,
      email:     identity.verifiedEmail,
      linkedAt:  prev && prev.id === identity.id ? prev.linkedAt : now,
      updatedAt: now,
    },
    updatedAt: now,
  };
  const status = await ghPutJson(found.path, updated, `account: github ${found.data.userId}`, found.sha);
  if (status !== 200 && status !== 201) return { ok: false, status };
  return { ok: true, account: updated };
}

/**
 * 把 GitHub 身分綁到指定站上帳號（已登入的人按「綁定 GitHub」，或 GitHub 登入第一次建帳之後）。
 *   - 這個 GitHub id 已綁給**別的**站上帳號 → `github_already_linked`（不會偷偷改綁、也不合併）
 *   - 這個站上帳號已綁**另一個** GitHub → `account_has_other_github`
 *   - 已經綁好同一組 → 只更新 login / email
 */
export async function linkGitHubToAccount(
  userId: string,
  identity: GitHubIdentityInput,
): Promise<AccountOpResult<{ account: AccountRecord }> & { code?: GitHubBindCode }> {
  if (!isGitHubAccountsConfigured()) return { ok: false, code: 'no_store', reason: '帳戶資料庫未配置' };
  if (!isValidGitHubId(identity.id)) return { ok: false, code: 'store_error', reason: 'GitHub id 不正確' };
  try {
    const found = await resolveAccountByUserId(userId);
    if (!found) return { ok: false, code: 'not_found', reason: '找不到帳號' };
    if (found.data.github && found.data.github.id !== identity.id) {
      return {
        ok: false,
        code: 'account_has_other_github',
        reason: `這個帳號已綁定 GitHub @${found.data.github.login}，要換請先找站長解除`,
      };
    }

    const idxPath = githubIdentityPath(identity.id);
    const idx = await readGitHubIndex(identity.id);
    if (idx && idx.userId !== userId) {
      return { ok: false, code: 'github_already_linked', reason: `GitHub @${identity.login} 已綁定另一個站上帳號` };
    }
    if (!idx) {
      const status = await ghPutJson(idxPath, { userId }, `identity: github ${identity.id} -> ${userId}`);
      if (status === 422) {
        // 有人同時搶同一個 GitHub id：看是不是自己。
        const again = await readGitHubIndex(identity.id);
        if (!again || again.userId !== userId) {
          return { ok: false, code: 'github_already_linked', reason: `GitHub @${identity.login} 已綁定另一個站上帳號` };
        }
      } else if (status !== 200 && status !== 201) {
        return { ok: false, code: 'write_failed', reason: `GitHub 綁定寫入失敗 (${status})` };
      }
    }

    const written = await writeGitHubFields(found, identity);
    if (!written.ok) return { ok: false, code: 'write_failed', reason: `GitHub 綁定寫入失敗 (${written.status})` };
    return { ok: true, data: { account: toAccountRecord(written.account) } };
  } catch (err) {
    console.error('[githubAuthAccounts] linkGitHubToAccount error:', err instanceof Error ? err.message : err);
    return { ok: false, code: 'store_error', reason: '帳戶資料庫錯誤' };
  }
}

/**
 * 「用 GitHub 登入」：
 *   1. GitHub 數字 id 已綁站上帳號 → 登入那個帳號（更新 login / email；這時 GitHub 沒給 email 也可以）
 *   2. 沒綁 → 要有已驗證的 email：`ensureAccountByOAuthEmail` 找到或建立該 email 的帳號，再綁上這個 GitHub id
 *      （那個帳號已綁另一個 GitHub → `account_has_other_github`，不覆蓋）
 */
export async function loginOrRegisterWithGitHub(
  identity: GitHubIdentityInput,
): Promise<AccountOpResult<{ account: AccountRecord; created: boolean }> & { code?: GitHubBindCode }> {
  if (!isGitHubAccountsConfigured()) return { ok: false, code: 'no_store', reason: '帳戶資料庫未配置' };
  if (!isValidGitHubId(identity.id)) return { ok: false, code: 'store_error', reason: 'GitHub id 不正確' };
  try {
    const idx = await readGitHubIndex(identity.id);
    if (idx) {
      const found = await resolveAccountByUserId(idx.userId);
      if (!found) return { ok: false, code: 'not_found', reason: '找不到 GitHub 綁定的帳號' };
      const written = await writeGitHubFields(found, identity);
      // 更新 login / email 失敗不擋登入（下次登入再寫）。
      const account = written.ok ? written.account : found.data;
      return { ok: true, data: { account: toAccountRecord(account), created: false } };
    }

    if (!identity.verifiedEmail) return { ok: false, code: 'missing_email', reason: 'GitHub 沒有已驗證的主要信箱' };
    const ensured = await ensureAccountByOAuthEmail({
      provider:           'github',
      providerExternalId: String(identity.id),
      email:              identity.verifiedEmail,
      displayName:        identity.displayName,
    });
    if (!ensured.ok || !ensured.data) {
      return { ok: false, code: (ensured.code as GitHubBindCode | undefined) ?? 'store_error', reason: ensured.reason };
    }
    const linked = await linkGitHubToAccount(ensured.data.account.userId, identity);
    if (!linked.ok || !linked.data) return { ok: false, code: linked.code ?? 'store_error', reason: linked.reason };
    return { ok: true, data: { account: linked.data.account, created: ensured.data.created } };
  } catch (err) {
    console.error('[githubAuthAccounts] loginOrRegisterWithGitHub error:', err instanceof Error ? err.message : err);
    return { ok: false, code: 'store_error', reason: '帳戶資料庫錯誤' };
  }
}

/** 用 userId（JWT sub）查帳號；找不到或未配置 → null。供 /api/user/me 補 email 顯示。 */
export async function findAccountByUserId(userId: string): Promise<AccountRecord | null> {
  if (!isGitHubAccountsConfigured()) return null;
  try {
    const found = await resolveAccountByUserId(userId);
    return found ? toAccountRecord(found.data) : null;
  } catch (err) {
    console.error('[githubAuthAccounts] findAccountByUserId error:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** 更新 display_name / photo_url（drop-in for firestoreAuthAccounts.updateAuthUserProfileFields）。 */
export async function updateAuthUserProfileFields(
  userId: string,
  patch: { display_name?: string; photo_url?: string | null },
): Promise<AccountOpResult<{ display_name: string | null; photo_url: string | null }>> {
  if (!isGitHubAccountsConfigured()) {
    return { ok: false, code: 'no_store', reason: '帳戶資料庫未配置' };
  }
  try {
    const found = await resolveAccountByUserId(userId);
    if (!found) return { ok: false, code: 'not_found', reason: '找不到帳號' };

    const updated: StoredAccount = { ...found.data, updatedAt: Date.now() };
    if (typeof patch.display_name === 'string' && patch.display_name.length > 0) {
      updated.displayName = patch.display_name;
    }
    if (patch.photo_url === null) {
      updated.photoUrl = null;
    } else if (typeof patch.photo_url === 'string') {
      updated.photoUrl = patch.photo_url;
    }

    const status = await ghPutJson(found.path, updated, `account: update profile ${userId}`, found.sha);
    if (status !== 200 && status !== 201) {
      return { ok: false, code: 'write_failed', reason: `更新個人檔案失敗 (${status})` };
    }
    return { ok: true, data: { display_name: updated.displayName, photo_url: updated.photoUrl ?? null } };
  } catch (err) {
    console.error('[githubAuthAccounts] updateAuthUserProfileFields error:', err instanceof Error ? err.message : err);
    return { ok: false, code: 'error', reason: '更新個人檔案失敗' };
  }
}

/** 變更密碼（drop-in for firestoreAuthAccounts.changePassword）。 */
export async function changePassword(params: {
  userId:          string;
  oldPassword?:    string;
  newPassword:     string;
  bypassOldCheck?: boolean;
}): Promise<AccountOpResult> {
  if (!isGitHubAccountsConfigured()) {
    return { ok: false, code: 'no_store', reason: '帳戶資料庫未配置' };
  }
  try {
    const found = await resolveAccountByUserId(params.userId);
    if (!found) return { ok: false, code: 'not_found', reason: '找不到帳號' };

    if (!params.bypassOldCheck) {
      if (typeof params.oldPassword !== 'string') {
        return { ok: false, code: 'missing_old', reason: '請輸入原密碼' };
      }
      const ok = await verifyPassword(params.oldPassword, found.data.passwordHash ?? '');
      if (!ok) return { ok: false, code: 'bad_credentials', reason: '原密碼錯誤' };
    }

    let newHash: string;
    try {
      newHash = await hashPassword(params.newPassword);
    } catch {
      return { ok: false, code: 'hash_failed', reason: '密碼處理失敗' };
    }

    const updated: StoredAccount = { ...found.data, passwordHash: newHash, updatedAt: Date.now() };
    const status = await ghPutJson(found.path, updated, `account: change password ${params.userId}`, found.sha);
    if (status !== 200 && status !== 201) {
      return { ok: false, code: 'write_failed', reason: `變更密碼失敗 (${status})` };
    }
    return { ok: true };
  } catch (err) {
    console.error('[githubAuthAccounts] changePassword error:', err instanceof Error ? err.message : err);
    return { ok: false, code: 'error', reason: '變更密碼失敗' };
  }
}
