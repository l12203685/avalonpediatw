/**
 * 四季 LINE 推播（2026-12-22）— 站長自用、第三個完全獨立的 LINE 官方帳號，只推給站長一個人。
 *
 * 排程把要說的話寫一列到私人試算表「四季推播」分頁，這裡每分鐘看一次，新的就用
 * 四季自己的 LINE 頻道推給站長。只推播：不收 webhook、不回話、不接任何 AI。
 *
 * 啟用條件：SIJI_LINE_CHANNEL_ACCESS_TOKEN 有值。沒設 → 什麼都不做，其他 bot 不受影響。
 *   SIJI_LINE_CHANNEL_ACCESS_TOKEN  四季頻道的 long-lived channel access token（機密）
 * 選填：
 *   SIJI_LINE_USER_ID               站長的 LINE user id；預設讀試算表「語音設定」的 owner_line_user_id
 *                                   （同一個 provider 底下 user id 相同，所以四季和珍珠要放同一個 provider）
 *   SIJI_SHEET_ID                   試算表 id；預設 PEARL_LOG_SHEET_ID
 *
 * 分頁欄位：時間(+08，20261222T1213)、內容、狀態、處理時間(+08)。狀態空白 = 待發。
 * 先記「已發」再發：寧可漏一次，也不要重開機後重發。寫進去超過 2 小時還沒發的標「逾期未發」。
 * console 和 /api/bots/status 只有開關、數字和代碼，沒有內容、名字或 id。
 */
import { randomUUID } from 'crypto';
import { a1Range, createSheetsClient, SheetError, type CellValue, type SheetsClientReason } from '../digest/sheets';
import { formatTaipeiTime } from '../../practice/PracticeReportWriter';

export const SIJI_TAB = '四季推播';
export const SIJI_HEADER = ['時間(+08)', '內容', '狀態', '處理時間(+08)'];
export const S_SENT = '已發';
export const S_EXPIRED = '逾期未發';
export const S_BAD_TIME = '時間看不懂';
export const S_CAPPED = '超過每日上限';
const S_FAILED = '失敗';

/** 寫進去多久以內還發。 */
export const SIJI_MAX_AGE_MS = 2 * 3600_000;
/** 時鐘誤差：比現在晚這麼多以內還算現在。 */
const SIJI_AHEAD_MS = 10 * 60_000;
/** 一天最多推幾則（排程一天 3 則；免費額度每月 200 則）。 */
export const SIJI_DAILY_CAP = 5;
export const SIJI_TEXT_MAX = 1_000;
const LINE_API = 'https://api.line.me';
const CONFIG_TAB = '語音設定';
const PROBE_OK_MS = 6 * 3600_000;
const PROBE_RETRY_MS = 5 * 60_000;
const PUSH_RETRY_MS = [2_000, 10_000];

type EnvLike = Record<string, string | undefined>;

export interface SijiSheets {
  listTabs(): Promise<Array<{ title: string }>>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
}

export interface SijiStatus {
  enabled: boolean;
  sheet: SheetsClientReason | null;
  /** LINE 收不收這個 token：ok、HTTP 狀態碼、network；null = 還沒查。 */
  token: string | null;
  /** 站長有沒有把四季加為好友；null = 還沒查到。 */
  friend: boolean | null;
  quota: { limit: number | null; used: number } | null;
  sent: number;
  failed: number;
  expired: number;
  skipped: number;
  lastError: string | null;
}

const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim();
const isUserId = (v: string): boolean => /^U[0-9a-f]{32}$/.test(v);

/** 20261222T1213、2026-12-22 12:13(:ss)、2026/12/22 12:13 → epoch ms（台北）。看不懂 → null。 */
export function parseSijiTime(raw: string): number | null {
  const m = raw.trim().match(/^(\d{4})[-/]?(\d{2})[-/]?(\d{2})[T ]?(\d{2}):?(\d{2})(?::?\d{2})?$/);
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  const ms = Date.parse(`${day}T${m[4]}:${m[5]}:00+08:00`);
  // 2 月 30 日這種會被自動進位，當成看不懂。
  return Number.isNaN(ms) || taipeiDay(ms) !== day ? null : ms;
}

/** 帳號本身就是四季，主頻道用的「[四季]」開頭拿掉。 */
export function sijiText(raw: string): string {
  const t = raw.replace(/^\s*[[［【]\s*四季\s*[\]］】]\s*/, '').trim();
  return [...t].slice(0, SIJI_TEXT_MAX).join('');
}

function taipeiDay(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}

function errorCode(err: unknown): string {
  if (err instanceof SheetError) return `${err.step} ${err.status ?? '-'}`;
  return err instanceof Error ? err.name : typeof err;
}

export interface SijiPushOptions {
  sheets: SijiSheets;
  token: string;
  userId?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class SijiPush {
  private readonly now: () => number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private tabReady = false;
  private ticking = false;
  private owner: string | null = null;
  private probedAt = 0;
  readonly stats: Omit<SijiStatus, 'enabled' | 'sheet'> = {
    token: null,
    friend: null,
    quota: null,
    sent: 0,
    failed: 0,
    expired: 0,
    skipped: 0,
    lastError: null,
  };

  constructor(private readonly opts: SijiPushOptions) {
    this.now = opts.now ?? Date.now;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? ((ms): Promise<void> => new Promise((r) => setTimeout(r, ms)));
  }

  private async line(path: string, body?: unknown, retryKey?: string): Promise<{ status: number | null; json: Record<string, unknown> }> {
    try {
      const r = await this.fetchImpl(`${LINE_API}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Authorization: `Bearer ${this.opts.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(retryKey ? { 'X-Line-Retry-Key': retryKey } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      return { status: r.status, json };
    } catch {
      return { status: null, json: {} };
    }
  }

  private async ensureTab(): Promise<void> {
    if (this.tabReady) return;
    const tabs = await this.opts.sheets.listTabs();
    if (!tabs.some((t) => t.title === SIJI_TAB)) {
      await this.opts.sheets.addTab(SIJI_TAB, { frozenRows: 1, columns: SIJI_HEADER.length });
      await this.opts.sheets.updateValues(a1Range(SIJI_TAB, 'A1:D1'), [SIJI_HEADER]);
    }
    this.tabReady = true;
  }

  private async ownerId(): Promise<string | null> {
    if (this.owner) return this.owner;
    const explicit = s(this.opts.userId);
    if (isUserId(explicit)) return (this.owner = explicit);
    const rows = await this.opts.sheets.readValues(a1Range(CONFIG_TAB, 'A1:B50'));
    const id = s(rows.find((r) => s(r[0]) === 'owner_line_user_id')?.[1]);
    return isUserId(id) ? (this.owner = id) : null;
  }

  /** token 能不能用、站長加好友了沒、這個月用了幾則。沒過就 5 分鐘後再查。 */
  private async probe(): Promise<void> {
    const okBefore = this.stats.token === 'ok' && this.stats.friend === true;
    if (this.probedAt && this.now() - this.probedAt < (okBefore ? PROBE_OK_MS : PROBE_RETRY_MS)) return;
    this.probedAt = this.now();
    const info = await this.line('/v2/bot/info');
    this.stats.token = info.status === 200 ? 'ok' : info.status === null ? 'network' : String(info.status);
    if (info.status !== 200) return;
    const owner = await this.ownerId();
    if (!owner) {
      this.stats.friend = null;
      this.stats.lastError = 'no-user-id';
      return;
    }
    const profile = await this.line(`/v2/bot/profile/${owner}`);
    // 404 = 沒加好友（或四季和珍珠不在同一個 provider，user id 對不上）。
    if (profile.status === 200) this.stats.friend = true;
    else if (profile.status === 404) this.stats.friend = false;
    const [quota, used] = [await this.line('/v2/bot/message/quota'), await this.line('/v2/bot/message/quota/consumption')];
    if (quota.status === 200 && used.status === 200) {
      this.stats.quota = {
        limit: quota.json.type === 'limited' ? Number(quota.json.value) : null,
        used: Number(used.json.totalUsage ?? 0),
      };
    }
  }

  /** 推一則；同一個重試鍵，LINE 不會重複送。回 null = 送出，否則錯誤代碼。 */
  private async push(to: string, text: string): Promise<string | null> {
    const key = randomUUID();
    for (let i = 0; ; i++) {
      const { status } = await this.line('/v2/bot/message/push', { to, messages: [{ type: 'text', text }] }, key);
      // 409 = 這個重試鍵先前已經收下。
      if (status === 200 || (status === 409 && i > 0)) return null;
      const retryable = status === null || status >= 500;
      if (!retryable || i >= PUSH_RETRY_MS.length) return status === null ? 'network' : String(status);
      await this.sleep(PUSH_RETRY_MS[i]);
    }
  }

  /** 每分鐘叫一次。不丟錯。 */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.ensureTab();
      await this.probe();
      if (this.stats.token !== 'ok' || this.stats.friend !== true || !this.owner) return;
      const rows = await this.opts.sheets.readValues(a1Range(SIJI_TAB, 'A2:D'));
      const now = this.now();
      const today = taipeiDay(now);
      const stamp = formatTaipeiTime(now);
      let sentToday = rows.filter((r) => {
        const at = parseSijiTime(s(r[0]));
        return s(r[2]) === S_SENT && at !== null && taipeiDay(at) === today;
      }).length;
      for (let i = 0; i < rows.length; i++) {
        const text = sijiText(s(rows[i][1]));
        if (!text || s(rows[i][2])) continue;
        const mark = (status: string): Promise<void> =>
          this.opts.sheets.updateValues(a1Range(SIJI_TAB, `C${i + 2}:D${i + 2}`), [[status, stamp]]);
        const at = parseSijiTime(s(rows[i][0]));
        if (at === null || at > now + SIJI_AHEAD_MS) {
          await mark(S_BAD_TIME);
          this.stats.skipped++;
          continue;
        }
        if (now - at > SIJI_MAX_AGE_MS) {
          await mark(S_EXPIRED);
          this.stats.expired++;
          continue;
        }
        if (sentToday >= SIJI_DAILY_CAP) {
          await mark(S_CAPPED);
          this.stats.skipped++;
          continue;
        }
        // 先記再發。
        await mark(S_SENT);
        sentToday++;
        const err = await this.push(this.owner, text);
        if (err) {
          this.stats.failed++;
          this.stats.lastError = `push ${err}`;
          console.error(`[siji] push failed (${err})`);
          await mark(`${S_FAILED} ${err}`);
        } else {
          this.stats.sent++;
        }
      }
    } catch (err) {
      this.stats.lastError = errorCode(err);
      console.error(`[siji] tick failed (${this.stats.lastError})`);
    } finally {
      this.ticking = false;
    }
  }
}

let runtime: { sheet: SheetsClientReason | null; push: SijiPush | null } | null = null;

/** 開機後叫一次；token 沒設就什麼也不做。不丟錯。 */
export function startSijiPush(env: EnvLike = process.env, opts: { fetchImpl?: typeof fetch; schedule?: boolean } = {}): SijiPush | null {
  const token = s(env.SIJI_LINE_CHANNEL_ACCESS_TOKEN);
  if (!token) return null;
  const { client, reason } = createSheetsClient(s(env.SIJI_SHEET_ID) || s(env.PEARL_LOG_SHEET_ID), env.GOOGLE_SERVICE_ACCOUNT_JSON, opts.fetchImpl);
  runtime = { sheet: reason, push: null };
  if (!client) {
    console.error(`[siji] off — sheet client not available (${reason})`);
    return null;
  }
  const push = new SijiPush({ sheets: client, token, userId: env.SIJI_LINE_USER_ID, fetchImpl: opts.fetchImpl });
  runtime.push = push;
  if (opts.schedule !== false) {
    void push.tick();
    setInterval(() => void push.tick(), 60_000).unref();
  }
  console.log('[siji] on');
  return push;
}

/** /api/bots/status 的 siji 區塊：只有開關、數字和代碼。 */
export function sijiStatus(): SijiStatus {
  const stats = runtime?.push?.stats;
  return {
    enabled: !!runtime?.push,
    sheet: runtime?.sheet ?? null,
    token: stats?.token ?? null,
    friend: stats?.friend ?? null,
    quota: stats?.quota ? { ...stats.quota } : null,
    sent: stats?.sent ?? 0,
    failed: stats?.failed ?? 0,
    expired: stats?.expired ?? 0,
    skipped: stats?.skipped ?? 0,
    lastError: stats?.lastError ?? null,
  };
}

export function __resetSijiForTests(): void {
  runtime = null;
}
