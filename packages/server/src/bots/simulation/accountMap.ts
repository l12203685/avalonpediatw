/**
 * 模擬瓦帳號對照（站長 2026-12-10：「你可以把帳號記錄下來 我直接幫忙做連結綁定對照 mapping」）。
 *
 * 目的：從模擬瓦的作答學每個人的派法。作答紀錄以前只有 `平台:雜湊`，對不到玩家，LINE 和 Discord 的同一個人也是兩個人。
 * 所以在作答紀錄同一份私人試算表另開分頁「模擬瓦帳號對照」，程式記帳號、站長手填玩家暱稱：
 *
 *   A 平台（LINE／DC）  B 帳號（`line:原始userId`／`discord:原始userId`）  C 雜湊（作答紀錄「作答者（雜湊）」那一欄的值，`line:xxxxxxxxxxxx`）
 *   D 顯示名稱（LINE profile、Discord global name／username；拿不到空白）  E 第一次作答  F 最近作答  G 作答數（作答紀錄的列數）
 *   H 玩家暱稱（**站長手填；程式只讀不寫**）  I 備註（站長自由寫；程式不碰）
 *
 *   - 新帳號：新增一列（只寫 A～G）。舊帳號：只改 F、G（D 空白而這次拿到名字才補）。程式從不寫 H、I。
 *     站長先手動加了「只有雜湊、帳號空白」的列（回推舊作答列）→ 那個人下次作答時把帳號補進那一列，不另開一列。
 *   - 批次寫：作答當下只記在記憶體，SIM_ACCOUNT_FLUSH_MS（1 分鐘）一起寫一次（先讀整張表找列號，再一次 batchUpdate＋一次 append）。
 *     寫不進去：那一批放回去，照 5 秒、10 秒…（最多 10 分鐘）重試。
 *   - 開機讀一次、之後每 SIM_ACCOUNT_REFRESH_MS（10 分鐘）讀一次（每次寫之前也會讀）：建 帳號→玩家、雜湊→玩家 的記憶體對照，
 *     作答紀錄的「玩家」欄、學習語料（對到玩家記暱稱，對不到照舊記雜湊）用。
 *   - LINE 群組拿不到 userId（`line:*`）：不新增對照列。
 *
 * 隱私邊界（站長授權的範圍）：原始帳號 id 只寫進這份私人試算表；不進公開 repo、公開 API、LINE／DC 回覆、log、語料、bot-state 存檔
 * （存檔照舊只有雜湊）。log 只有筆數與錯誤代碼。玩家暱稱可以公開。
 * 環境變數：跟作答紀錄同一份（SIM_CHOICE_SHEET_ID → SIM_WHY_SHEET_ID → PRACTICE_REPORT_SHEET_ID）；作答紀錄關掉（off）這裡也關。
 */
import { a1Range, createSheetsClient, type CellValue } from '../digest/sheets';
import { DEFAULT_PRACTICE_REPORT_SHEET_ID, formatTaipeiTime } from '../../practice/PracticeReportWriter';
import { retryDelayMs, type SimWhySheets } from './answerLog';
import { isSharedAccount, type SimChoiceMeta, type SimChoiceRow } from './session';

export const SIM_ACCOUNT_TAB = '模擬瓦帳號對照';
export const SIM_ACCOUNT_HEADER = ['平台', '帳號', '雜湊', '顯示名稱', '第一次作答', '最近作答', '作答數', '玩家暱稱', '備註'];
/** 作答後多久一起寫一次。 */
export const SIM_ACCOUNT_FLUSH_MS = 60_000;
/** 多久讀回一次對照表（站長填的暱稱多久生效）。 */
export const SIM_ACCOUNT_REFRESH_MS = 10 * 60_000;
/** 顯示名稱最多幾個字。 */
const NAME_MAX = 60;

const PLATFORM_LABEL: Record<string, string> = { line: 'LINE', discord: 'DC' };

export interface SimAccountSheets extends SimWhySheets {
  readValues(range: string): Promise<unknown[][]>;
  batchUpdateValues(data: Array<{ range: string; values: CellValue[][] }>): Promise<void>;
}

/** 表上的一列（列號是試算表的列號，2 起算）。 */
export interface SimAccountSheetRow {
  row: number;
  account: string;
  hash: string;
  name: string;
  first: string;
  count: number;
  player: string;
}

/** 還沒寫出去的：這段時間的作答數、第一次／最近作答時間、拿到的顯示名稱。 */
interface PendingAccount {
  platform: string;
  account: string;
  hash: string;
  first: number;
  last: number;
  count: number;
  name: string;
}

const cell = (v: unknown): string => (v === undefined || v === null ? '' : String(v)).trim();

/** 讀回來的表（A2:I）→ 每一列。空白列跳過（列號照算）。 */
export function parseAccountRows(values: readonly unknown[][]): SimAccountSheetRow[] {
  const out: SimAccountSheetRow[] = [];
  values.forEach((r, i) => {
    const row = Array.isArray(r) ? r : [];
    const account = cell(row[1]);
    const hash = cell(row[2]);
    if (!account && !hash) return;
    const count = Number(cell(row[6]));
    out.push({
      row: i + 2,
      account,
      hash,
      name: cell(row[3]),
      first: cell(row[4]),
      count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0,
      player: cell(row[7]),
    });
  });
  return out;
}

/** 顯示名稱：去掉控制字元、多餘空白，最多 NAME_MAX 字。 */
export function cleanDisplayName(raw: string | null | undefined): string {
  // eslint-disable-next-line no-control-regex
  return (raw ?? '').replace(/[\u0000-\u001f\u007f]/gu, '').replace(/\s+/gu, ' ').trim().slice(0, NAME_MAX);
}

/** Discord 的顯示名稱：global name 和 username 都有而且不一樣 → `global（@username）`，否則有哪個用哪個。 */
export function discordDisplayName(user: { globalName?: string | null; username?: string | null }): string {
  const g = cleanDisplayName(user.globalName);
  const u = cleanDisplayName(user.username);
  if (g && u && g !== u) return `${g}（@${u}）`;
  return g || u;
}

export interface SimAccountMapOptions {
  flushMs?: number;
  refreshMs?: number;
}

export class SimAccountMap {
  private tabReady: Promise<void> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private pending = new Map<string, PendingAccount>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private failures = 0;
  /** 帳號 → 玩家暱稱；雜湊 → 玩家暱稱（站長填的）。 */
  private byAccount = new Map<string, string>();
  private byHash = new Map<string, string>();
  /** 表上已經有顯示名稱的帳號（不再去拿）。 */
  private named = new Set<string>();
  /** 這次開機已經試過拿顯示名稱的帳號（一個帳號最多拿一次）。 */
  private nameTried = new Set<string>();
  private readonly flushMs: number;
  private readonly refreshMs: number;

  constructor(private readonly sheets: SimAccountSheets, opts: SimAccountMapOptions = {}) {
    this.flushMs = opts.flushMs ?? SIM_ACCOUNT_FLUSH_MS;
    this.refreshMs = opts.refreshMs ?? SIM_ACCOUNT_REFRESH_MS;
  }

  /** 開機：馬上讀一次，之後每 refreshMs 讀一次（不擋開機、不丟錯）。 */
  start(): void {
    void this.refresh();
    if (this.refreshMs > 0 && !this.refreshTimer) {
      this.refreshTimer = setInterval(() => { void this.refresh(); }, this.refreshMs);
      this.refreshTimer.unref?.();
    }
  }

  stop(): void {
    if (this.refreshTimer) { clearInterval(this.refreshTimer); this.refreshTimer = null; }
  }

  /** 狀態（只有數字）。 */
  status(): { players: number; pending: number; failures: number } {
    return { players: new Set([...this.byAccount.values(), ...this.byHash.values()]).size, pending: this.pending.size, failures: this.failures };
  }

  /** 帳號（優先）或雜湊查到的玩家暱稱；查不到空字串。`line:*` 這種共用的不查。 */
  playerFor(account: string, hash = ''): string {
    if (!isSharedAccount(account)) {
      const p = this.byAccount.get(account);
      if (p) return p;
    }
    if (!isSharedAccount(hash)) return this.byHash.get(hash) ?? '';
    return '';
  }

  /** choiceSink 那幾列：每一列「作答」記一次（公布AI 列、`line:*` 不記）。不等、不丟錯。 */
  noteChoices(rows: readonly SimChoiceRow[], meta?: SimChoiceMeta): void {
    for (const r of rows) {
      if (r.type !== '作答' || !r.account) continue;
      this.note({ platform: r.platform, account: r.account, hash: r.by, at: r.at, ...(meta?.nameOf ? { nameOf: meta.nameOf } : {}) });
    }
  }

  /** 記一次作答（只在記憶體，之後一起寫）。 */
  note(input: { platform: string; account: string; hash: string; at: number; nameOf?: () => Promise<string> }): void {
    const { account } = input;
    if (isSharedAccount(account)) return;
    const p = this.pendingFor(input.platform, account, input.hash, input.at);
    p.count += 1;
    if (input.nameOf && !this.named.has(account) && !this.nameTried.has(account)) {
      this.nameTried.add(account);
      const nameOf = input.nameOf;
      void Promise.resolve()
        .then(() => nameOf())
        .then((raw) => {
          const name = cleanDisplayName(raw);
          if (!name || this.named.has(account)) return;
          // 那一批可能已經寫出去了：另排一筆（作答數 +0），下次寫的時候補顯示名稱。
          this.pendingFor(input.platform, account, input.hash, input.at).name = name;
          this.scheduleFlush(this.flushMs);
        })
        .catch(() => undefined);
    }
    this.scheduleFlush(this.flushMs);
  }

  private pendingFor(platform: string, account: string, hash: string, at: number): PendingAccount {
    let p = this.pending.get(account);
    if (!p) {
      p = { platform, account, hash, first: at, last: at, count: 0, name: '' };
      this.pending.set(account, p);
    }
    p.first = Math.min(p.first, at);
    p.last = Math.max(p.last, at);
    if (hash && !isSharedAccount(hash)) p.hash = hash;
    return p;
  }

  private scheduleFlush(ms: number): void {
    if (ms <= 0) { void this.flush(); return; }
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => { this.flushTimer = null; void this.flush(); }, ms);
    this.flushTimer.unref?.();
  }

  private ensureTab(): Promise<void> {
    this.tabReady ??= (async (): Promise<void> => {
      const tabs = await this.sheets.listTabs();
      if (!tabs.some((t) => t.title === SIM_ACCOUNT_TAB)) {
        await this.sheets.addTab(SIM_ACCOUNT_TAB, { frozenRows: 1, columns: SIM_ACCOUNT_HEADER.length });
        await this.sheets.updateValues(a1Range(SIM_ACCOUNT_TAB, 'A1:I1'), [SIM_ACCOUNT_HEADER]);
      }
    })().catch((err: unknown) => {
      this.tabReady = null;
      throw err;
    });
    return this.tabReady;
  }

  /** 讀整張表、重建記憶體對照。 */
  private async load(): Promise<SimAccountSheetRow[]> {
    await this.ensureTab();
    const rows = parseAccountRows(await this.sheets.readValues(a1Range(SIM_ACCOUNT_TAB, 'A2:I')));
    const byAccount = new Map<string, string>();
    const byHash = new Map<string, string>();
    const named = new Set<string>();
    for (const r of rows) {
      if (r.account && r.name) named.add(r.account);
      if (!r.player) continue;
      if (r.account && !byAccount.has(r.account)) byAccount.set(r.account, r.player);
      if (r.hash && !byHash.has(r.hash)) byHash.set(r.hash, r.player);
    }
    this.byAccount = byAccount;
    this.byHash = byHash;
    this.named = named;
    return rows;
  }

  /** 讀回對照表（開機、每 10 分鐘）。回傳的 promise 不會丟錯。 */
  refresh(): Promise<void> {
    const run = async (): Promise<void> => {
      try {
        await this.load();
      } catch (err) {
        console.error(`[sim] account map read failed (${err instanceof Error ? err.name : typeof err})`);
      }
    };
    this.queue = this.queue.then(run, run).catch(() => undefined);
    return this.queue;
  }

  /** 現在就把排著的寫出去（關機前、測試用）。回傳的 promise 不會丟錯。 */
  flush(): Promise<void> {
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    const run = async (): Promise<void> => {
      if (this.pending.size === 0) return;
      const batch = this.pending;
      this.pending = new Map();
      let unsent = [...batch.values()];
      try {
        const rows = await this.load();
        const byAccount = new Map<string, SimAccountSheetRow>();
        const hashOnly = new Map<string, SimAccountSheetRow>();
        for (const r of rows) {
          if (r.account) { if (!byAccount.has(r.account)) byAccount.set(r.account, r); }
          else if (r.hash && !hashOnly.has(r.hash)) hashOnly.set(r.hash, r);
        }
        const updates: Array<{ range: string; values: CellValue[][] }> = [];
        const updated: PendingAccount[] = [];
        const appends: CellValue[][] = [];
        const appended: PendingAccount[] = [];
        for (const p of batch.values()) {
          const label = PLATFORM_LABEL[p.platform] ?? p.platform;
          const existing = byAccount.get(p.account) ?? hashOnly.get(p.hash);
          if (existing) {
            if (!existing.account) hashOnly.delete(p.hash);
            updates.push({
              range: a1Range(SIM_ACCOUNT_TAB, `A${existing.row}:G${existing.row}`),
              values: [[label, p.account, existing.hash || p.hash, existing.name || p.name, existing.first || formatTaipeiTime(p.first), formatTaipeiTime(p.last), existing.count + p.count]],
            });
            updated.push(p);
          } else {
            appends.push([label, p.account, p.hash, p.name, formatTaipeiTime(p.first), formatTaipeiTime(p.last), p.count]);
            appended.push(p);
          }
        }
        if (updates.length) await this.sheets.batchUpdateValues(updates);
        unsent = appended;
        if (appends.length) await this.sheets.appendValues(a1Range(SIM_ACCOUNT_TAB, 'A1:I1'), appends);
        unsent = [];
        for (const p of [...updated, ...appended]) if (p.name) this.named.add(p.account);
        this.failures = 0;
      } catch (err) {
        for (const p of unsent) this.restore(p);
        this.failures += 1;
        const wait = retryDelayMs(this.failures);
        console.error(`[sim] account map write failed (${err instanceof Error ? err.name : typeof err}; ${unsent.length} accounts; retry in ${Math.round(wait / 1000)}s)`);
        if (!this.flushTimer) {
          this.flushTimer = setTimeout(() => { this.flushTimer = null; void this.flush(); }, wait);
          this.flushTimer.unref?.();
        }
      }
    };
    this.queue = this.queue.then(run, run).catch(() => undefined);
    return this.queue;
  }

  /** 沒寫出去的那一筆放回去（跟之後排進來的合併）。 */
  private restore(p: PendingAccount): void {
    const cur = this.pending.get(p.account);
    if (!cur) { this.pending.set(p.account, p); return; }
    cur.count += p.count;
    cur.first = Math.min(cur.first, p.first);
    cur.last = Math.max(cur.last, p.last);
    cur.name ||= p.name;
  }
}

/** 照環境變數建（跟作答紀錄同一份試算表）；沒有憑證或關掉 → null（作答照常，只是不對照）。 */
export function createSimAccountMap(env: NodeJS.ProcessEnv = process.env, opts: SimAccountMapOptions = {}): SimAccountMap | null {
  const own = (env.SIM_CHOICE_SHEET_ID ?? '').trim();
  const why = (env.SIM_WHY_SHEET_ID ?? '').trim();
  if (own.toLowerCase() === 'off' || (!own && why.toLowerCase() === 'off')) return null;
  const practice = (env.PRACTICE_REPORT_SHEET_ID ?? '').trim();
  const sheetId = own || why || (practice && practice.toLowerCase() !== 'off' ? practice : DEFAULT_PRACTICE_REPORT_SHEET_ID);
  const { client } = createSheetsClient(sheetId, env.GOOGLE_SERVICE_ACCOUNT_JSON);
  return client ? new SimAccountMap(client, opts) : null;
}
