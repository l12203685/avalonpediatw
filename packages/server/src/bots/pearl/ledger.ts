/**
 * 珍珠記帳、固定支出、旅行、私訊推送（2026-12-22）— 全部規則判斷，不呼叫 AI。
 *
 * 記帳寫進站長自己的記帳試算表（id 和分頁放同步試算表「語音設定」：ledger_sheet_id、ledger_tab；
 * 這個 repo 是公開的，所以不寫在程式裡）。欄位 A:F = 日期、項目、類型、金額、消費者、付款者。
 *   記帳 超市 100            類型、消費者照同一個項目上次的寫法；找不到用關鍵字，再不行就「雜項」
 *   記帳 午餐 180 餐飲 共 明付 2/20
 *   記帳 拉麵 1200 日幣       旅行中用旅行設定的匯率換成台幣
 * 只有兩位成員能記（代號和名字見 settings.ts）。群組裡只回「已記一筆」，不回金額和彙總；明細和摘要只私訊站長。
 * 「語音設定」的 ledger_hidden_types 列的類型，任何回覆、摘要都不顯示名稱或金額。
 *
 *   /本月（只在一對一）      這個月各類型合計
 *   每月 1 號 09:00          上個月摘要私訊站長
 *   週日 21:00               超過 7 天沒有新的一筆就私訊提醒
 *   固定支出 影音訂閱 300 娛樂 5號／固定支出清單／刪除固定支出 影音訂閱（只在一對一）
 *                            每月到了那天自動記一筆
 *   旅行 大阪 3/1-3/5 日幣 0.21／旅行／取消旅行
 *                            旅行中早安摘要加「第幾天」，記帳預設類型「旅遊」，外幣照匯率換
 *
 * 私訊推送：同步試算表「私訊推送」分頁 A:D = 時間、類型、內容、狀態。狀態「待推」的列，
 * 每分鐘私訊站長一次並改成「已推 時間」（Duet 主頻道把晨報寫進來，bot 推到 LINE）。
 *
 * 開機時（只做一次，記在「機器人紀錄」）在記帳分頁寫一列 2000/01/01 測試、讀回確認日期和金額格式、再刪掉。
 * 紀錄只印步驟和錯誤代碼，不印內容和金額。
 */
import { a1Range, type CellValue } from '../digest/sheets';
import { formatTaipeiTime } from '../../practice/PracticeReportWriter';
import { addDays } from './calendar';
import { pearlMembers } from './settings';

export const LEDGER_CONFIG_TAB = '語音設定';
export const FIXED_TAB = '固定支出';
export const FIXED_HEADER = ['品項', '金額', '類型', '消費者', '付款者', '每月幾號', '上次入帳(月)'];
export const TRIP_TAB = '旅行';
export const TRIP_HEADER = ['名稱', '開始', '結束', '幣別', '匯率(1外幣=台幣)'];
export const OUTBOX_TAB = '私訊推送';
export const OUTBOX_HEADER = ['時間(+08)', '類型', '內容', '狀態'];
export const OUTBOX_PENDING = '待推';
const BOT_LOG_TAB = '機器人紀錄';
const TPE_OFFSET_MS = 8 * 3600_000;
const DEFAULT_TYPES = ['餐飲', '雜項', '娛樂', '交通', '羽球', '醫療', '旅遊', '珍珠'];

/** 成員的各種叫法（名字、別名、代號），長的先比。 */
function memberWords(): Array<{ word: string; code: string }> {
  const m = pearlMembers();
  if (!m) return [];
  return [m.owner, m.partner]
    .flatMap((x) => [x.name, ...x.aliases, x.code].map((word) => ({ word, code: x.code })))
    .sort((a, b) => b.word.length - a.word.length);
}

const reEscape = (x: string): string => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 幣別：說法 → 代碼。 */
const CURRENCY: Array<[RegExp, string]> = [
  [/日幣|日圓|日元|円|JPY/i, 'JPY'],
  [/美金|美元|USD/i, 'USD'],
  [/韓元|韓幣|KRW/i, 'KRW'],
  [/歐元|EUR/i, 'EUR'],
  [/泰銖|THB/i, 'THB'],
  [/港幣|HKD/i, 'HKD'],
  [/人民幣|RMB|CNY/i, 'CNY'],
  [/新幣|SGD/i, 'SGD'],
  [/越南盾|VND/i, 'VND'],
];

/** 沒有歷史可抄時的關鍵字 → 類型。 */
const KEYWORD_TYPES: Array<[RegExp, string]> = [
  [/計程車|小黃|uber(?!\s*eats)|捷運|高鐵|台鐵|火車|公車|停車|加油|ubike|youbike|悠遊卡|etag/i, '交通'],
  [/練球|羽球|球拍|球場|羽毛球/, '羽球'],
  [/珍珠|貓砂|罐罐|飼料|獸醫|驅蟲/, '珍珠'],
  [/電影|ktv|遊戲|門票|展覽|演唱會|netflix|spotify|youtube/i, '娛樂'],
  [/醫院|診所|藥|看醫生|掛號|牙醫/, '醫療'],
  [/機票|飯店|住宿|旅館|民宿|訂房/, '旅遊'],
  [/早餐|午餐|晚餐|宵夜|飲料|咖啡|便當|麵|飯|火鍋|拉麵|壽司|外送|foodpanda|uber\s*eats|餐/i, '餐飲'],
];

export interface LedgerSheets {
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValuesUserEntered(range: string, values: CellValue[][]): Promise<string>;
  listTabs(): Promise<Array<{ sheetId: number; title: string }>>;
  deleteRows(sheetId: number, runs: Array<{ start: number; end: number }>): Promise<void>;
}

export interface SyncSheets {
  listTabs(): Promise<Array<{ title: string }>>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
}

export type LedgerCommand =
  | { kind: 'ledgerAdd'; body: string }
  | { kind: 'ledgerMonth' }
  | { kind: 'fixedAdd'; body: string }
  | { kind: 'fixedList' }
  | { kind: 'fixedRemove'; name: string }
  | { kind: 'tripSet'; body: string }
  | { kind: 'tripShow' }
  | { kind: 'tripCancel' };

export function parseLedgerCommand(raw: string): LedgerCommand | null {
  const t = raw.trim().replace(/^／/, '/');
  let m: RegExpMatchArray | null;
  if (/^\/?(?:本月|本月花費|這個月花費|記帳摘要)$/.test(t)) return { kind: 'ledgerMonth' };
  if ((m = t.match(/^\/?記帳[：:\s]+([\s\S]+)$/))) return { kind: 'ledgerAdd', body: m[1].trim() };
  if (/^\/?固定支出清單$/.test(t)) return { kind: 'fixedList' };
  if ((m = t.match(/^\/?(?:刪除|取消)固定支出[：:\s]+([\s\S]+)$/))) return { kind: 'fixedRemove', name: m[1].trim() };
  if ((m = t.match(/^\/?固定支出[：:\s]+([\s\S]+)$/))) return { kind: 'fixedAdd', body: m[1].trim() };
  if (/^\/?取消旅行$/.test(t)) return { kind: 'tripCancel' };
  if (/^\/旅行$/.test(t)) return { kind: 'tripShow' };
  if ((m = t.match(/^\/?旅行[：:\s]+([\s\S]+)$/))) return { kind: 'tripSet', body: m[1].trim() };
  return null;
}

const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const pad = (n: number): string => String(n).padStart(2, '0');

function tpe(ms: number): { date: string; minutes: number; weekday: number } {
  const t = new Date(ms + TPE_OFFSET_MS);
  return { date: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes(), weekday: t.getUTCDay() };
}

/** 試算表的日期（2026/12/06、2026-12-06）→ 2026-12-06；看不懂 → ''。 */
export function normDate(v: string): string {
  const m = v.trim().match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/);
  return m ? `${m[1]}-${pad(Number(m[2]))}-${pad(Number(m[3]))}` : '';
}

const slashDate = (d: string): string => d.replace(/-/g, '/');

export interface Trip {
  row: number;
  name: string;
  start: string;
  end: string;
  currency: string;
  rate: number;
}

export interface ParsedEntry {
  date: string;
  item: string;
  amount: number;
  type: string | null;
  consumer: string | null;
  payer: string | null;
  currency: string | null;
  foreign: number | null;
}

/** 「記帳」後面那段 → 欄位（類型、消費者沒寫就是 null，之後再補）。 */
export function parseEntry(body: string, today: string, types: string[]): ParsedEntry | { error: string } {
  let rest = ` ${body} `;
  let payer: string | null = null;
  let consumer: string | null = null;
  let m: RegExpMatchArray | null;
  const words = memberWords();
  const alt = words.map((w) => reEscape(w.word)).join('|');
  const codeOf = (word: string): string | null => words.find((w) => w.word === word)?.code ?? null;
  if (alt && (m = rest.match(new RegExp(`\\s(${alt})付\\s`)))) {
    payer = codeOf(m[1]);
    rest = rest.replace(m[0], ' ');
  }
  if ((m = rest.match(/\s(共|一起|兩人|兩個人)\s/))) {
    consumer = '共';
    rest = rest.replace(m[0], ' ');
  } else if (alt && (m = rest.match(new RegExp(`\\s(?:(${alt})的|給(${alt}))\\s`)))) {
    consumer = codeOf(m[1] ?? m[2]);
    rest = rest.replace(m[0], ' ');
  }
  let currency: string | null = null;
  for (const [re, code] of CURRENCY) {
    const cm = rest.match(re);
    if (cm) {
      currency = code;
      rest = rest.replace(cm[0], ' ');
      break;
    }
  }
  // 日期：沿用待辦的日期解析（今天、昨天之類也在這裡處理）。
  let date = today;
  if ((m = rest.match(/\s(昨天|前天)\s/))) {
    date = addDays(today, m[1] === '昨天' ? -1 : -2);
    rest = rest.replace(m[0], ' ');
  } else {
    const dm = rest.match(/\s(?:(\d{4})[/.-])?(\d{1,2})(?:\/|月)(\d{1,2})[日號]?\s/);
    if (dm) {
      const y = dm[1] ? Number(dm[1]) : Number(today.slice(0, 4));
      const cand = `${y}-${pad(Number(dm[2]))}-${pad(Number(dm[3]))}`;
      if (normDate(cand) && Number(dm[2]) <= 12 && Number(dm[3]) <= 31) {
        // 記帳是記過去的事：沒寫年份又落在未來一個月以上 → 算去年。
        date = !dm[1] && cand > addDays(today, 31) ? `${y - 1}${cand.slice(4)}` : cand;
        rest = rest.replace(dm[0], ' ');
      }
    }
  }
  const amounts = [...rest.matchAll(/(?<![\d.])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(?:元|塊)?(?![\d.])/g)];
  if (!amounts.length) return { error: '多少錢？例：記帳 超市 100' };
  const am = amounts[amounts.length - 1];
  const value = Number(am[1].replace(/,/g, ''));
  rest = rest.replace(am[0], ' ');
  let type: string | null = null;
  for (const ty of [...types].sort((a, b) => b.length - a.length)) {
    const tm = rest.match(new RegExp(`\\s${ty.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s`));
    if (tm) {
      type = ty;
      rest = rest.replace(tm[0], ' ');
      break;
    }
  }
  const item = rest.replace(/\s+/g, ' ').trim();
  if (!item) return { error: '記什麼？例：記帳 超市 100' };
  if (!(value > 0)) return { error: '金額要大於 0。' };
  return { date, item, amount: value, type, consumer, payer, currency, foreign: currency ? value : null };
}

export interface PearlLedgerOptions {
  sync: SyncSheets;
  /** 依試算表 id 建記帳試算表的客戶端；建不起來 → null。 */
  ledgerSheets: (sheetId: string) => LedgerSheets | null;
  sendDirect: (text: string) => Promise<boolean>;
  now?: () => number;
}

export interface LedgerMessage {
  text: string;
  who: string | null;
  direct: boolean;
  at: number;
}

export interface PearlLedgerStats {
  entries: number;
  fixedPosted: number;
  monthlySent: number;
  nudges: number;
  outboxSent: number;
  probe: string | null;
  lastError: string | null;
}

interface LedgerConfig {
  sheetId: string;
  tab: string;
  hidden: string[];
}

interface LedgerRow {
  date: string;
  item: string;
  type: string;
  amount: number;
  consumer: string;
  payer: string;
}

export class PearlLedger {
  private readonly now: () => number;
  private cfg: { value: LedgerConfig | null; at: number } | null = null;
  private client: { id: string; sheets: LedgerSheets | null } | null = null;
  private rowsCache: { rows: LedgerRow[]; at: number } | null = null;
  private tabs: Promise<void> | null = null;
  private ticking = false;
  private sentKeys: Set<string> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  readonly stats: PearlLedgerStats = { entries: 0, fixedPosted: 0, monthlySent: 0, nudges: 0, outboxSent: 0, probe: null, lastError: null };

  constructor(private readonly opts: PearlLedgerOptions) {
    this.now = opts.now ?? Date.now;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private ensureTabs(): Promise<void> {
    this.tabs ??= (async (): Promise<void> => {
      const have = (await this.opts.sync.listTabs()).map((t) => t.title);
      for (const [title, header] of [
        [FIXED_TAB, FIXED_HEADER],
        [TRIP_TAB, TRIP_HEADER],
        [OUTBOX_TAB, OUTBOX_HEADER],
      ] as Array<[string, string[]]>) {
        if (have.includes(title)) continue;
        await this.opts.sync.addTab(title, { frozenRows: 1, columns: header.length });
        await this.opts.sync.updateValues(a1Range(title, `A1:${String.fromCharCode(64 + header.length)}1`), [header]);
      }
    })().catch((err: unknown) => {
      this.tabs = null;
      throw err;
    });
    return this.tabs;
  }

  private async config(): Promise<LedgerConfig | null> {
    if (this.cfg && this.now() - this.cfg.at < 5 * 60_000) return this.cfg.value;
    try {
      const rows = await this.opts.sync.readValues(a1Range(LEDGER_CONFIG_TAB, 'A1:B50'));
      const map = new Map(rows.map((r) => [s(r[0]).trim(), s(r[1]).trim()]));
      const id = map.get('ledger_sheet_id') ?? '';
      const value = /^[\w-]{20,80}$/.test(id)
        ? {
            sheetId: id,
            tab: map.get('ledger_tab') || '記帳',
            hidden: (map.get('ledger_hidden_types') ?? '').split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean),
          }
        : null;
      this.cfg = { value, at: this.now() };
      return value;
    } catch {
      return this.cfg?.value ?? null;
    }
  }

  private async sheets(): Promise<{ cfg: LedgerConfig; sh: LedgerSheets } | null> {
    const cfg = await this.config();
    if (!cfg) return null;
    if (!this.client || this.client.id !== cfg.sheetId) this.client = { id: cfg.sheetId, sheets: this.opts.ledgerSheets(cfg.sheetId) };
    return this.client.sheets ? { cfg, sh: this.client.sheets } : null;
  }

  private async rows(force = false): Promise<LedgerRow[]> {
    if (!force && this.rowsCache && this.now() - this.rowsCache.at < 10 * 60_000) return this.rowsCache.rows;
    const l = await this.sheets();
    if (!l) return [];
    const raw = await l.sh.readValues(a1Range(l.cfg.tab, 'A2:F'));
    const rows = raw
      .map((r) => ({
        date: normDate(s(r[0])),
        item: s(r[1]),
        type: s(r[2]),
        amount: Number(s(r[3]).replace(/[,$\s]/g, '')),
        consumer: s(r[4]),
        payer: s(r[5]),
      }))
      .filter((r) => r.date && r.item);
    this.rowsCache = { rows, at: this.now() };
    return rows;
  }

  private async types(cfg: LedgerConfig): Promise<string[]> {
    const seen = new Set<string>([...DEFAULT_TYPES, ...cfg.hidden]);
    for (const r of await this.rows()) if (r.type) seen.add(r.type);
    return [...seen];
  }

  // ── 旅行 ──

  async trip(today?: string): Promise<Trip | null> {
    await this.ensureTabs();
    const rows = await this.opts.sync.readValues(a1Range(TRIP_TAB, 'A2:E'));
    const d = today ?? tpe(this.now()).date;
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      const t = { row: i + 2, name: s(r[0]), start: normDate(s(r[1])), end: normDate(s(r[2])), currency: s(r[3]), rate: Number(s(r[4])) };
      if (t.name && t.start && t.end && t.start <= d && d <= t.end) return t;
    }
    return null;
  }

  private async tripSet(body: string): Promise<string> {
    const today = tpe(this.now()).date;
    let rest = ` ${body} `;
    let start = '';
    let end = '';
    const m = rest.match(/(\d{4}[/.-])?(\d{1,2})[/.-](\d{1,2})\s*[-–~～到至]\s*(?:(\d{1,2})[/.-])?(\d{1,2})/);
    if (m) {
      const y = m[1] ? Number(m[1].slice(0, 4)) : Number(today.slice(0, 4));
      start = `${y}-${pad(Number(m[2]))}-${pad(Number(m[3]))}`;
      const em = m[4] ? Number(m[4]) : Number(m[2]);
      end = `${em < Number(m[2]) ? y + 1 : y}-${pad(em)}-${pad(Number(m[5]))}`;
      if (!m[1] && end < addDays(today, -31)) {
        start = `${y + 1}${start.slice(4)}`;
        end = `${Number(end.slice(0, 4)) + 1}${end.slice(4)}`;
      }
      rest = rest.replace(m[0], ' ');
    }
    if (!start) return '哪幾天？例：旅行 大阪 3/1-3/5 日幣 0.21';
    let currency = '';
    for (const [re, code] of CURRENCY) {
      const cm = rest.match(re);
      if (cm) {
        currency = code;
        rest = rest.replace(cm[0], ' ');
        break;
      }
    }
    const rm = rest.match(/(?<![\d])(\d+(?:\.\d+)?)(?![\d])/);
    const rate = rm ? Number(rm[1]) : 0;
    if (rm) rest = rest.replace(rm[0], ' ');
    const name = rest.replace(/\s+/g, ' ').trim() || '旅行';
    await this.ensureTabs();
    await this.opts.sync.appendValues(a1Range(TRIP_TAB, 'A1:E1'), [[name, start, end, currency, rate || '']]);
    const days = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
    return `好，${name} ${start.slice(5).replace('-', '/')}–${end.slice(5).replace('-', '/')}（${days} 天）${currency ? `，${currency} 匯率 ${rate || '沒設'}` : ''}。行李用「行李 物品」加清單。`;
  }

  private async tripShow(): Promise<string> {
    const t = await this.trip();
    if (!t) {
      await this.ensureTabs();
      const rows = await this.opts.sync.readValues(a1Range(TRIP_TAB, 'A2:E'));
      const today = tpe(this.now()).date;
      const next = rows.map((r) => ({ name: s(r[0]), start: normDate(s(r[1])) })).filter((x) => x.start > today).sort((a, b) => a.start.localeCompare(b.start))[0];
      return next ? `下一趟：${next.name}，${next.start.slice(5).replace('-', '/')} 出發。` : '現在沒有排旅行。';
    }
    return `${t.name}：${t.start.slice(5).replace('-', '/')}–${t.end.slice(5).replace('-', '/')}${t.currency ? `，${t.currency} 匯率 ${t.rate}` : ''}`;
  }

  private async tripCancel(): Promise<string> {
    const today = tpe(this.now()).date;
    await this.ensureTabs();
    const rows = await this.opts.sync.readValues(a1Range(TRIP_TAB, 'A2:E'));
    for (let i = rows.length - 1; i >= 0; i--) {
      if (normDate(s(rows[i][2])) >= today && s(rows[i][0])) {
        await this.opts.sync.updateValues(a1Range(TRIP_TAB, `C${i + 2}`), [[addDays(today, -1)]]);
        return `取消了：${s(rows[i][0])}。`;
      }
    }
    return '現在沒有排旅行。';
  }

  /** 早安摘要用：旅行中 → 「[旅行] 大阪 第 2 天／共 6 天」。 */
  async digestLines(today: string): Promise<string[]> {
    try {
      const t = await this.trip(today);
      if (!t) return [];
      const n = Math.round((Date.parse(today) - Date.parse(t.start)) / 86_400_000) + 1;
      const total = Math.round((Date.parse(t.end) - Date.parse(t.start)) / 86_400_000) + 1;
      return ['', `[旅行] ${t.name} 第 ${n} 天／共 ${total} 天`];
    } catch {
      return [];
    }
  }

  // ── 記帳 ──

  private guessType(item: string, rows: LedgerRow[], trip: Trip | null): { type: string; consumer: string | null } {
    const k = item.replace(/\s+/g, '');
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      if (r.item.replace(/\s+/g, '') === k) return { type: r.type, consumer: r.consumer || null };
    }
    if (trip) return { type: '旅遊', consumer: null };
    for (const [re, ty] of KEYWORD_TYPES) if (re.test(item)) return { type: ty, consumer: ty === '珍珠' ? '珍珠' : null };
    return { type: '雜項', consumer: null };
  }

  private async add(body: string, msg: LedgerMessage): Promise<string> {
    const mem = pearlMembers();
    if (!mem) return '設定還沒讀到，等一下再記一次。';
    if (msg.who !== mem.owner.code && msg.who !== mem.partner.code) return `記帳只收${mem.owner.code}和${mem.partner.name}的。`;
    const l = await this.sheets();
    if (!l) return '記帳還沒設定好。';
    const today = tpe(msg.at).date;
    const p = parseEntry(body, today, await this.types(l.cfg));
    if ('error' in p) return p.error;
    const trip = await this.trip(today).catch(() => null);
    let amount = p.amount;
    let item = p.item;
    if (p.currency) {
      if (!trip || trip.currency !== p.currency || !(trip.rate > 0)) return `${p.currency} 的匯率還沒設，例：旅行 大阪 3/1-3/5 日幣 0.21`;
      amount = Math.round(p.amount * trip.rate);
      item = `${p.item}（${p.currency} ${p.foreign}）`;
    }
    const rows = await this.rows();
    const g = this.guessType(p.item, rows, trip);
    const type = p.type ?? g.type;
    const consumer = p.consumer ?? (type === '珍珠' ? '珍珠' : g.consumer ?? msg.who);
    const payer = p.payer ?? msg.who;
    await this.serial(() => l.sh.appendValuesUserEntered(a1Range(l.cfg.tab, 'A1:F1'), [[slashDate(p.date), item, type, amount, consumer, payer]]));
    this.stats.entries++;
    this.rowsCache?.rows.push({ date: p.date, item, type, amount, consumer, payer });
    if (!msg.direct || l.cfg.hidden.includes(type)) return '已記一筆。';
    return `已記：${slashDate(p.date).slice(5)} ${item} ${amount}（${type}，${consumer}用、${payer}付）`;
  }

  /** 某個月（YYYY-MM）各類型合計，不含隱藏類型。 */
  async monthSummary(month: string, heading: string): Promise<string> {
    const l = await this.sheets();
    if (!l) return '記帳還沒設定好。';
    const rows = (await this.rows(true)).filter((r) => r.date.startsWith(month) && !l.cfg.hidden.includes(r.type) && Number.isFinite(r.amount));
    if (!rows.length) return `${heading}還沒有記帳。`;
    const byType = new Map<string, number>();
    const byPayer = new Map<string, number>();
    let total = 0;
    for (const r of rows) {
      byType.set(r.type, (byType.get(r.type) ?? 0) + r.amount);
      byPayer.set(r.payer, (byPayer.get(r.payer) ?? 0) + r.amount);
      total += r.amount;
    }
    const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');
    return [
      `${heading}共 ${fmt(total)}（${rows.length} 筆）`,
      ...[...byType.entries()].sort((a, b) => b[1] - a[1]).map(([t, v]) => `- ${t} ${fmt(v)}`),
      `付款：${[...byPayer.entries()].map(([p, v]) => `${p} ${fmt(v)}`).join('、')}`,
    ].join('\n');
  }

  // ── 固定支出 ──

  private async fixedRows(): Promise<Array<{ row: number; item: string; amount: number; type: string; consumer: string; payer: string; day: number; last: string }>> {
    await this.ensureTabs();
    const rows = await this.opts.sync.readValues(a1Range(FIXED_TAB, 'A2:G'));
    return rows
      .map((r, i) => ({
        row: i + 2,
        item: s(r[0]),
        amount: Number(s(r[1])),
        type: s(r[2]),
        consumer: s(r[3]),
        payer: s(r[4]),
        day: Number(s(r[5])),
        last: s(r[6]),
      }))
      .filter((f) => f.item && f.amount > 0 && f.day >= 1 && f.day <= 31);
  }

  private async fixedAdd(body: string, msg: LedgerMessage): Promise<string> {
    const l = await this.sheets();
    if (!l) return '記帳還沒設定好。';
    const owner = pearlMembers()?.owner.code;
    if (!owner) return '設定還沒讀到，等一下再記一次。';
    let rest = ` ${body} `;
    const dm = rest.match(/(?:每月)?\s*(\d{1,2})\s*[號日]/);
    if (!dm) return '每月幾號？例：固定支出 影音訂閱 300 娛樂 5號';
    rest = rest.replace(dm[0], ' ');
    const p = parseEntry(rest, tpe(this.now()).date, await this.types(l.cfg));
    if ('error' in p) return p.error;
    const g = this.guessType(p.item, await this.rows(), null);
    const type = p.type ?? g.type;
    const row: CellValue[] = [p.item, p.amount, type, p.consumer ?? g.consumer ?? msg.who ?? owner, p.payer ?? msg.who ?? owner, Number(dm[1]), ''];
    await this.opts.sync.appendValues(a1Range(FIXED_TAB, 'A1:G1'), [row]);
    return l.cfg.hidden.includes(type) ? '好，每月記一筆。' : `好，每月 ${dm[1]} 號記：${p.item} ${p.amount}（${type}）`;
  }

  private async fixedList(): Promise<string> {
    const cfg = await this.config();
    const list = (await this.fixedRows()).filter((f) => !cfg?.hidden.includes(f.type));
    if (!list.length) return '沒有固定支出。';
    return ['固定支出：', ...list.map((f) => `- 每月 ${f.day} 號 ${f.item} ${f.amount}（${f.type}）`)].join('\n');
  }

  private async fixedRemove(name: string): Promise<string> {
    const list = await this.fixedRows();
    const hit = list.find((f) => f.item === name) ?? list.find((f) => f.item.includes(name));
    if (!hit) return `找不到固定支出：${name}`;
    await this.opts.sync.updateValues(a1Range(FIXED_TAB, `F${hit.row}`), [['停用']]);
    return `停掉了：${hit.item}`;
  }

  private async postFixed(today: string): Promise<void> {
    const l = await this.sheets();
    if (!l) return;
    const month = today.slice(0, 7);
    const day = Number(today.slice(8));
    const lastDay = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
    for (const f of await this.fixedRows()) {
      if (f.last === month || day < Math.min(f.day, lastDay)) continue;
      // 先記這個月已入帳，再寫記帳：寧可漏一筆也不要重複。
      await this.opts.sync.updateValues(a1Range(FIXED_TAB, `G${f.row}`), [[month]]);
      const date = `${month}-${pad(Math.min(f.day, lastDay))}`;
      await this.serial(() => l.sh.appendValuesUserEntered(a1Range(l.cfg.tab, 'A1:F1'), [[slashDate(date), f.item, f.type, f.amount, f.consumer, f.payer]]));
      this.stats.fixedPosted++;
      this.rowsCache = null;
    }
  }

  // ── 排程 ──

  private async loadSent(): Promise<Set<string>> {
    if (this.sentKeys) return this.sentKeys;
    const rows = await this.opts.sync.readValues(a1Range(BOT_LOG_TAB, 'A2:C'));
    this.sentKeys = new Set(rows.map((r) => `${s(r[1])}:${s(r[2])}`));
    return this.sentKeys;
  }

  private async once(type: string, key: string, fn: () => Promise<void>): Promise<void> {
    const sent = await this.loadSent();
    if (sent.has(`${type}:${key}`)) return;
    await this.opts.sync.appendValues(a1Range(BOT_LOG_TAB, 'A1:C1'), [[formatTaipeiTime(this.now()), type, key]]);
    sent.add(`${type}:${key}`);
    await fn();
  }

  private async pushOutbox(): Promise<void> {
    await this.ensureTabs();
    const rows = await this.opts.sync.readValues(a1Range(OUTBOX_TAB, 'A2:D'));
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (s(r[3]).trim() !== OUTBOX_PENDING || !s(r[2]).trim()) continue;
      await this.opts.sync.updateValues(a1Range(OUTBOX_TAB, `D${i + 2}`), [[`已推 ${formatTaipeiTime(this.now())}`]]);
      const ok = await this.opts.sendDirect(s(r[2]).trim());
      if (ok) this.stats.outboxSent++;
      else {
        this.stats.lastError = 'outbox-send';
        await this.opts.sync.updateValues(a1Range(OUTBOX_TAB, `D${i + 2}`), [[`推送失敗 ${formatTaipeiTime(this.now())}`]]);
      }
    }
  }

  /** 每分鐘叫一次。不丟錯。 */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.pushOutbox();
      const n = tpe(this.now());
      if (n.minutes >= 9 * 60 && n.minutes < 12 * 60) {
        if (await this.config()) await this.postFixed(n.date);
        if (n.date.endsWith('-01')) {
          const prev = addDays(n.date, -1).slice(0, 7);
          await this.once('ledgerMonthly', prev, async () => {
            const text = await this.monthSummary(prev, `${Number(prev.slice(5))} 月記帳：`);
            if (await this.opts.sendDirect(text)) this.stats.monthlySent++;
          });
        }
      }
      if (n.weekday === 0 && n.minutes >= 21 * 60 && n.minutes < 23 * 60 && (await this.config())) {
        await this.once('ledgerNudge', n.date, async () => {
          const rows = await this.rows(true);
          const last = rows.reduce((mx, r) => (r.date > mx ? r.date : mx), '');
          const gap = last ? Math.round((Date.parse(n.date) - Date.parse(last)) / 86_400_000) : 99;
          if (gap >= 7 && (await this.opts.sendDirect(`記帳已經 ${gap} 天沒有新的一筆了，打「記帳 品項 金額」就能記。`))) this.stats.nudges++;
        });
      }
    } catch (err) {
      this.stats.lastError = err instanceof Error ? err.name : 'error';
      console.error(`[pearl ledger] tick failed (${this.stats.lastError})`);
    } finally {
      this.ticking = false;
    }
  }

  /**
   * 開機自我檢查（成功過一次就不再做）：寫一列 2000/01/01 測試資料、讀回確認日期和金額格式，再刪掉。
   * 結果在 stats.probe：'ok'、'skipped'（沒設定）、'done-before' 或錯誤代碼。
   */
  async probe(): Promise<string> {
    try {
      const l = await this.sheets();
      if (!l) return (this.stats.probe = 'skipped');
      const sent = await this.loadSent();
      if (sent.has('ledgerProbe:ok')) return (this.stats.probe = 'done-before');
      const range = await this.serial(() => l.sh.appendValuesUserEntered(a1Range(l.cfg.tab, 'A1:F1'), [['2000/01/01', '珍珠寫入測試（自動刪除）', '雜項', 1, '', '']]));
      const m = range.match(/!A(\d+):F(\d+)$/);
      if (!m) return (this.stats.probe = 'no-range');
      const rowNo = Number(m[1]);
      const back = await l.sh.readValues(a1Range(l.cfg.tab, `A${rowNo}:F${rowNo}`));
      const okRow = s(back[0]?.[1]).startsWith('珍珠寫入測試') && normDate(s(back[0]?.[0])) === '2000-01-01' && Number(s(back[0]?.[3])) === 1;
      const tab = (await l.sh.listTabs()).find((t) => t.title === l.cfg.tab);
      if (tab && s(back[0]?.[1]).startsWith('珍珠寫入測試')) await l.sh.deleteRows(tab.sheetId, [{ start: rowNo - 1, end: rowNo }]);
      if (!okRow) return (this.stats.probe = 'format-mismatch');
      await this.once('ledgerProbe', 'ok', async () => undefined);
      return (this.stats.probe = 'ok');
    } catch (err) {
      return (this.stats.probe = err instanceof Error ? `${err.name}${'step' in err ? ` ${(err as { step?: string }).step}` : ''}` : 'error');
    }
  }

  // ── 進來的訊息 ──

  async handle(cmd: LedgerCommand, msg: LedgerMessage): Promise<string> {
    try {
      switch (cmd.kind) {
        case 'ledgerAdd':
          return await this.add(cmd.body, msg);
        case 'ledgerMonth': {
          if (!msg.direct) return '記帳摘要只私訊，請在跟珍珠的一對一打「本月」。';
          const month = tpe(msg.at).date.slice(0, 7);
          return await this.monthSummary(month, `${Number(month.slice(5))} 月到目前`);
        }
        case 'fixedAdd':
          return msg.direct ? await this.fixedAdd(cmd.body, msg) : '固定支出請在跟珍珠的一對一設定。';
        case 'fixedList':
          return msg.direct ? await this.fixedList() : '固定支出請在跟珍珠的一對一查。';
        case 'fixedRemove':
          return msg.direct ? await this.fixedRemove(cmd.name) : '固定支出請在跟珍珠的一對一改。';
        case 'tripSet':
          return await this.tripSet(cmd.body);
        case 'tripShow':
          return await this.tripShow();
        case 'tripCancel':
          return await this.tripCancel();
      }
    } catch (err) {
      this.stats.lastError = err instanceof Error ? err.name : 'error';
      console.error(`[pearl ledger] failed (${this.stats.lastError})`);
      return '剛剛沒寫進去，等一下再試一次。';
    }
    return '';
  }

  snapshot(): PearlLedgerStats {
    return { ...this.stats };
  }
}
