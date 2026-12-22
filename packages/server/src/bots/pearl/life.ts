/**
 * 珍珠生活整合 — 待辦、共用日曆、每日摘要、餐廳清單（2026-12-18）。
 *
 * 指令（LINE 群組和貓腳印 Discord 公開頻道都能用，回覆只回在下指令的地方）：
 *   /待辦 內容 [日期] [時間]   或「待辦 內容…」（冒號可有可無） 記一件待辦；有日期就同時放進共用日曆
 *   /完成 3 [5 …]             或「完成：3」       標記完成（日曆活動標題前加 ✓）
 *   /待辦清單                                    列出還沒完成的
 *   /今天、/明天                                  那天的行程和到期待辦
 *   /吃什麼 [條件]                                從餐廳清單隨機挑三家（條件比對菜系、類型、價位；「寵物」= 可帶寵物）
 *   /說明                                         列出指令
 * 有人貼 Google 地圖連結 → 自動收進「餐廳清單」分頁（同一個連結只收一次），Discord 上按一個 🍽 表示收到。
 *
 * 摘要：每天 06:30 發當天行程和待辦；每天 22:30 發明天行程確認（週日先發一週回顧）。發到 Discord #chat-chat，也推到 LINE 群組
 * （bot 自己發的 Discord 訊息不會被同步轉到 LINE，所以兩邊各發一次）。伺服器睡著錯過時間，
 * 醒來後在補發時限內補一次；發過的記在「機器人紀錄」分頁，重開機不會重發。
 *
 * 日曆沒分享給服務帳號時，待辦照樣記在試算表，回覆會說日曆還沒開權限。
 * 紀錄（console）只印步驟和錯誤代碼，絕不印內容、名字或 id。
 */
import { a1Range, type CellValue, type SheetTab } from '../digest/sheets';
import { formatTaipeiTime } from '../../practice/PracticeReportWriter';
import { addDays, taipeiIso, type CalendarEvent, type PearlCalendarApi } from './calendar';
import { parseReminderCommand, type PearlReminders } from './reminders';
import { PearlExtras, parseExtrasCommand, type ExtrasMessage } from './extras';
import { parseDailyCommand, type DailyCommand, type PearlDaily } from './daily';
import { parseLedgerCommand, type LedgerCommand, type PearlLedger } from './ledger';
import { parseBusCommand, type BusCommand, type PearlBus } from './bus';

export const TODO_TAB = '待辦';
export const TODO_HEADER = ['編號', '內容', '日期', '時間', '狀態', '誰加的', '加入時間(+08)', '完成時間(+08)', '日曆事件ID', '來源', '來源訊息ID'];
export const RESTAURANT_TAB = '餐廳清單';
export const RESTAURANT_HEADER = ['店名', 'Google 地圖連結', '狀態', '誰加的', '加入日期', '備註', '來源訊息ID', '菜系', '類型', '價位', '可帶寵物', '來源清單', '分類依據'];
export const BOT_LOG_TAB = '機器人紀錄';
export const DAILY_NOTES_TAB = '每日摘要';
export const WEEKLY_NOTES_TAB = '每週回顧';

const OPEN = '未完成';
const DONE = '完成';
const TPE_OFFSET_MS = 8 * 3600_000;
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** 每日摘要 06:30；每晚 22:30 明天行程確認、週日同時段一週回顧；錯過時最晚補到幾點（分鐘數）。 */
export const DAILY_AT_MIN = 6 * 60 + 30;
export const DAILY_LATEST_MIN = 11 * 60;
export const WEEKLY_AT_MIN = 22 * 60 + 30;
export const WEEKLY_LATEST_MIN = 24 * 60;
export const EVENING_AT_MIN = 22 * 60 + 30;
export const EVENING_LATEST_MIN = 24 * 60;

// ─── 台北日期 ──────────────────────────────────────────────────────────────

export interface TaipeiNow {
  date: string; // YYYY-MM-DD
  weekday: number; // 0 = 週日
  minutes: number; // 0..1439
}

export function taipeiNow(ms: number): TaipeiNow {
  const t = new Date(ms + TPE_OFFSET_MS);
  return { date: t.toISOString().slice(0, 10), weekday: t.getUTCDay(), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** 12/19（六） */
export function shortDate(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${m}/${d}（${WEEKDAYS[weekdayOf(date)]}）`;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

const DAY_CHAR: Record<string, number> = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

export interface ParsedTodo {
  text: string;
  date: string | null;
  time: string | null;
}

/**
 * 從「待辦」內容抓出日期和時間，剩下的當內容。看得懂：今天／明天／後天／大後天、
 * （下）週六、星期六、禮拜六、12/20、2026/12/20、2026-12-20、12月20日（號）、
 * 19:00、7點、7點半、7點15分、早上／上午／中午／下午／晚上。年份沒寫：已過一個月以上的算明年。
 */
export function parseTodo(input: string, today: string): ParsedTodo {
  let rest = ` ${input.trim()} `;
  let date: string | null = null;
  let time: string | null = null;
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = rest.match(re);
    if (m) rest = rest.replace(m[0], ' ');
    return m;
  };
  const [ty, tm] = today.split('-').map(Number);

  let m: RegExpMatchArray | null;
  if ((m = take(/(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/))) {
    date = validDate(Number(m[1]), Number(m[2]), Number(m[3]));
  } else if ((m = take(/(\d{1,2})月(\d{1,2})[日號]?/)) || (m = take(/(?<![\d:])(\d{1,2})\/(\d{1,2})(?![\d/])/))) {
    const mm = Number(m[1]);
    const dd = Number(m[2]);
    let cand = validDate(ty, mm, dd);
    if (cand && cand < addDays(today, -31)) cand = validDate(ty + 1, mm, dd);
    date = cand;
    void tm;
  } else if ((m = take(/大後天/))) {
    date = addDays(today, 3);
  } else if ((m = take(/後天/))) {
    date = addDays(today, 2);
  } else if ((m = take(/明天|明日/))) {
    date = addDays(today, 1);
  } else if ((m = take(/今天|今日|今晚/))) {
    date = today;
    if (m[0] === '今晚') rest = `晚上 ${rest}`;
  } else if ((m = take(/(下)?(?:週|周|星期|禮拜)([一二三四五六日天])/))) {
    const target = DAY_CHAR[m[2]];
    const wd = weekdayOf(today);
    if (m[1]) {
      // 下週X：下一個日曆週（週一開始）的那天
      const toNextMonday = ((8 - wd) % 7) || 7;
      const monday = addDays(today, toNextMonday);
      date = addDays(monday, (target + 6) % 7);
    } else {
      date = addDays(today, (target - wd + 7) % 7);
    }
  }

  const period = rest.match(/早上|上午|中午|下午|晚上|傍晚/)?.[0] ?? '';
  let hh: number | null = null;
  let mi = 0;
  if ((m = take(/(?<!\d)(\d{1,2}):(\d{2})(?!\d)/))) {
    hh = Number(m[1]);
    mi = Number(m[2]);
  } else if ((m = take(/(?<!\d)(\d{1,2})點(半|(\d{1,2})分?)?/))) {
    hh = Number(m[1]);
    mi = m[2] === '半' ? 30 : m[3] ? Number(m[3]) : 0;
  }
  if (hh !== null) {
    if (period) rest = rest.replace(period, ' ');
    if ((period === '下午' || period === '晚上' || period === '傍晚') && hh < 12) hh += 12;
    if (period === '中午' && hh < 11) hh += 12;
    if (hh <= 23 && mi <= 59) time = `${pad(hh)}:${pad(mi)}`;
    if (time && !date) date = today;
  }
  const text = rest.replace(/\s+/g, ' ').trim();
  return { text, date, time };
}

export interface ParsedEvent extends ParsedTodo {
  /** 結束時間（HH:MM），沒寫就是 null。 */
  endTime: string | null;
}

/**
 * 「行程」內容：跟待辦一樣抓日期和開始時間，另外看得懂時間區間：
 * 20:00-22:00、20:00~22:00、20:00到22:00、晚上7點到9點半。
 */
export function parseEvent(input: string, today: string): ParsedEvent {
  let src = input;
  let endTime: string | null = null;
  let m = src.match(/(?<!\d)(\d{1,2}:\d{2})\s*[-–—~～到至]\s*(\d{1,2}):(\d{2})(?!\d)/);
  if (m) {
    const [eh, em] = [Number(m[2]), Number(m[3])];
    if (eh <= 24 && em <= 59) endTime = `${pad(eh % 24)}:${pad(em)}`;
    src = src.replace(m[0], ` ${m[1]} `);
  } else if ((m = src.match(/(?<!\d)(\d{1,2})點(半|\d{1,2}分?)?\s*[-–—~～到至]\s*(\d{1,2})點(半|(\d{1,2})分?)?/))) {
    let eh = Number(m[3]);
    const em = m[4] === '半' ? 30 : m[5] ? Number(m[5]) : 0;
    const period = src.match(/早上|上午|中午|下午|晚上|傍晚/)?.[0] ?? '';
    if ((period === '下午' || period === '晚上' || period === '傍晚') && eh < 12) eh += 12;
    if (period === '中午' && eh < 11) eh += 12;
    if (eh <= 24 && em <= 59) endTime = `${pad(eh % 24)}:${pad(em)}`;
    src = src.replace(m[0], ` ${m[1]}點${m[2] ?? ''} `);
  }
  const p = parseTodo(src, today);
  return { ...p, endTime: p.time ? endTime : null };
}

/** 兩個 HH:MM 之間幾分鐘；結束比開始早就當跨午夜。 */
function minutesBetween(start: string, end: string): number {
  const toMin = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const d = toMin(end) - toMin(start);
  return d > 0 ? d : d + 24 * 60;
}

// ─── 試算表 ────────────────────────────────────────────────────────────────

export interface PearlLifeSheets {
  listTabs(): Promise<SheetTab[]>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number; index?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
}

export interface Todo {
  row: number; // 試算表列號（1-based）
  id: number;
  text: string;
  date: string;
  time: string;
  status: string;
  by: string;
  addedAt: string;
  doneAt: string;
  eventId: string;
  source: string;
  messageId: string;
}

function s(v: unknown): string {
  return v === undefined || v === null ? '' : String(v);
}

export interface Restaurant {
  name: string;
  link: string;
  status: string;
  cuisine: string;
  kind: string;
  price: string;
  pets: string;
  note: string;
}

const MAPS_LINK_RE = /https:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.com(?:\.tw)?\/maps)\/[^\s<>"'）)]+/gi;

export function findMapsLinks(text: string): string[] {
  return [...new Set(text.match(MAPS_LINK_RE) ?? [])];
}

/** google.com/maps/place/店名/… → 店名；不是 place 網址 → 空字串。 */
export function placeNameFromUrl(url: string): string {
  const m = url.match(/\/maps\/place\/([^/@?]+)/);
  if (!m) return '';
  try {
    return decodeURIComponent(m[1].replace(/\+/g, ' ')).trim();
  } catch {
    return m[1].replace(/\+/g, ' ').trim();
  }
}

export function mapsSearchLink(name: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}`;
}

// ─── 指令 ──────────────────────────────────────────────────────────────────

export type LifeCommand =
  | { kind: 'todo'; body: string }
  | { kind: 'event'; body: string }
  | { kind: 'done'; ids: number[] }
  | { kind: 'list' }
  | { kind: 'day'; offset: number }
  | { kind: 'eat'; filter: string }
  | { kind: 'help' }
  | { kind: 'remind'; body: string }
  | { kind: 'remindList' }
  | { kind: 'remindCancel'; ids: number[] }
  | { kind: 'extra' }
  | { kind: 'daily'; cmd: DailyCommand }
  | { kind: 'ledger'; cmd: LedgerCommand }
  | { kind: 'bus'; cmd: BusCommand };

const HAS_DATE_WORD = /\d{1,2}\/\d{1,2}|\d{1,2}月\d{1,2}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|今天|今晚|明天|後天|(?:週|周|星期|禮拜)[一二三四五六日天]/;

/** 一則訊息是不是指令；不是 → null。 */
export function parseCommand(raw: string): LifeCommand | null {
  const t = raw.trim().replace(/^／/, '/');
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(?:\/待辦清單|待辦清單)$/))) return { kind: 'list' };
  const rc = parseReminderCommand(t);
  if (rc) return rc;
  if (parseExtrasCommand(t)) return { kind: 'extra' };
  const dc = parseDailyCommand(t);
  if (dc) return { kind: 'daily', cmd: dc };
  const lc = parseLedgerCommand(t);
  if (lc) return { kind: 'ledger', cmd: lc };
  const bc = parseBusCommand(t);
  if (bc) return { kind: 'bus', cmd: bc };
  // 冒號可有可無（Edward 2026-12-21：「不用冒號，待辦開頭的都算」）。
  if ((m = t.match(/^\/?待辦[：:，,、\s]*([\s\S]+)$/))) return { kind: 'todo', body: m[1].trim() };
  if ((m = t.match(/^(?:\/(?:行程|活動)\s+|(?:行程|活動)[：:]\s*)([\s\S]+)$/))) return { kind: 'event', body: m[1].trim() };
  // 「行程」不加冒號也算，但要有日期字眼，免得聊天說「行程好滿」也被當成指令。
  if ((m = t.match(/^行程\s*([\s\S]+)$/)) && HAS_DATE_WORD.test(m[1])) return { kind: 'event', body: m[1].trim() };
  if ((m = t.match(/^\/?完成[：:\s]*([#＃\d\s,，、]+)$/))) {
    const ids = [...m[1].matchAll(/\d+/g)].map((x) => Number(x[0]));
    return ids.length ? { kind: 'done', ids } : null;
  }
  if (/^\/今天$/.test(t)) return { kind: 'day', offset: 0 };
  if (/^\/明天$/.test(t)) return { kind: 'day', offset: 1 };
  if ((m = t.match(/^\/吃什麼(?:\s+([\s\S]*))?$/))) return { kind: 'eat', filter: (m[1] ?? '').trim() };
  if (/^\/(?:說明|指令|help)$/i.test(t)) return { kind: 'help' };
  return null;
}

export const HELP_TEXT = [
  '貓腳印指令：',
  '/待辦 內容 日期 時間（例：/待辦 帶珍珠打疫苗 12/20 下午3點）',
  '待辦 內容（冒號可加可不加）',
  '行程 日期 時間 內容（例：行程 12/24 20:00-22:00 聖誕晚餐；沒寫時間就是全天）',
  '完成 編號（例：完成 3）',
  '提醒 時間 內容（例：提醒 18:00 叫貓貓起床、提醒 明天早上8點 倒垃圾、提醒 30分鐘後 拿衣服）',
  '提醒 每天／平日／每週三／每月5號 時間 內容（重複提醒）',
  '提醒清單、取消提醒 編號',
  '買 貓砂、牛奶／買了 貓砂／購物清單',
  '取貨 全家 洗衣精／拿了 編號／取貨清單',
  '吃過 店名（30 天內 /吃什麼 不抽它）',
  '/在哪（看兩人最後說的下班、到家、出門）',
  '珍珠 驅蟲／珍珠 體重 4.2／/珍珠（看上次和下次）',
  '/假日（60 天內的連假和補班）',
  '記帳 品項 金額（例：記帳 全聯 714、記帳 午餐 180 共 可付）',
  '旅行 東京 1/10-1/15 日幣 0.21／行李 護照／帶了 護照／行李清單',
  '/公車 226 中山國小（臺北市公車到站）',
  '/待辦清單',
  '/今天、/明天',
  '/吃什麼 條件（例：/吃什麼 日式、/吃什麼 寵物）',
  '貼 Google 地圖連結會自動收進餐廳清單。',
].join('\n');

// ─── 主體 ──────────────────────────────────────────────────────────────────

export interface LifeMessage {
  platform: 'LINE' | 'DC';
  text: string;
  speaker: string;
  /** 發話人的 LINE user id 或 Discord user id（群組待辦轉收件匣時認人用）；不寫進試算表。 */
  authorId?: string;
  messageId: string;
  at: number;
  /** 站長一對一（LINE 私訊 bot）傳的；提醒只私訊他。 */
  direct?: boolean;
  /** 狒、可（認得出來才有）。 */
  who?: string | null;
}

/** 群組裡新增一件待辦（給收件匣用）。 */
export interface TodoAddedEvent {
  id: number;
  text: string;
  date: string;
  time: string;
  msg: LifeMessage;
}

export interface LifeReply {
  /** 回覆文字（null = 不回）。 */
  text: string | null;
  /** Discord 上對原訊息按的表情。 */
  react?: string;
}

export interface PearlLifeOptions {
  sheets: PearlLifeSheets;
  calendar: PearlCalendarApi | null;
  /** 摘要發到 Discord #chat-chat 和 LINE 群組。 */
  broadcast: (text: string) => Promise<void>;
  /** 新增待辦之後呼叫（不等它、不管它成不成功）。 */
  onTodoAdded?: (ev: TodoAddedEvent) => Promise<void> | void;
  /** 到點提醒（沒給 → 提醒指令回「還沒開」）。 */
  reminders?: PearlReminders | null;
  /** 購物、取貨、狀態、吃過。 */
  extras?: PearlExtras | null;
  /** 珍珠照護、天氣、假日。 */
  daily?: PearlDaily | null;
  /** 記帳、固定支出、旅行、私訊推送。 */
  ledger?: PearlLedger | null;
  /** 公車到站。 */
  bus?: PearlBus | null;
  /** 發話人是誰（狒、可）；認不出來 → null。 */
  whoIs?: (msg: LifeMessage) => Promise<string | null>;
  fetchImpl?: typeof fetch;
  now?: () => number;
  random?: () => number;
}

export interface PearlLifeStats {
  commands: number;
  todosAdded: number;
  todosDone: number;
  eventsAdded: number;
  calendarWrites: number;
  calendarErrors: number;
  restaurantsAdded: number;
  digestsSent: number;
  lastError: string | null;
  /** 開機自我檢查日曆權限：'ok'、'skipped'（沒設日曆）、或錯誤碼（例如 CalendarError insert 403 forbidden）。 */
  calendarProbe: string | null;
}

function errCode(err: unknown): string {
  if (err && typeof err === 'object' && 'step' in err) {
    const e = err as { name?: string; step?: string; status?: number | null; reason?: string };
    return `${e.name ?? 'Error'} ${e.step} ${e.status ?? '-'}${e.reason ? ` ${e.reason}` : ''}`;
  }
  return err instanceof Error ? err.name : typeof err;
}

export class PearlLife {
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly fetchImpl: typeof fetch;
  private chain: Promise<unknown> = Promise.resolve();
  private tabsReady: Promise<void> | null = null;
  private sentKeys: Set<string> | null = null;
  private ticking = false;
  readonly stats: PearlLifeStats = {
    commands: 0,
    todosAdded: 0,
    todosDone: 0,
    eventsAdded: 0,
    calendarWrites: 0,
    calendarErrors: 0,
    restaurantsAdded: 0,
    digestsSent: 0,
    lastError: null,
    calendarProbe: null,
  };

  constructor(private readonly opts: PearlLifeOptions) {
    this.now = opts.now ?? Date.now;
    this.random = opts.random ?? Math.random;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  /** 一次只做一件寫試算表的事（編號不會撞）。 */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private ensureTabs(): Promise<void> {
    this.tabsReady ??= (async (): Promise<void> => {
      const tabs = (await this.opts.sheets.listTabs()).map((t) => t.title);
      const want: Array<[string, string[]]> = [
        [TODO_TAB, TODO_HEADER],
        [RESTAURANT_TAB, RESTAURANT_HEADER],
        [BOT_LOG_TAB, ['時間(+08)', '類型', '鍵']],
      ];
      for (const [title, header] of want) {
        if (tabs.includes(title)) continue;
        await this.opts.sheets.addTab(title, { frozenRows: 1, columns: header.length });
        await this.opts.sheets.updateValues(a1Range(title, `A1:${String.fromCharCode(64 + header.length)}1`), [header]);
      }
    })().catch((err: unknown) => {
      this.tabsReady = null;
      throw err;
    });
    return this.tabsReady;
  }

  // ── 待辦 ──

  async readTodos(): Promise<Todo[]> {
    await this.ensureTabs();
    const rows = await this.opts.sheets.readValues(a1Range(TODO_TAB, 'A2:K'));
    const out: Todo[] = [];
    rows.forEach((r, i) => {
      const id = Number(s(r[0]));
      if (!Number.isFinite(id) || id <= 0) return;
      out.push({
        row: i + 2,
        id,
        text: s(r[1]),
        date: s(r[2]),
        time: s(r[3]),
        status: s(r[4]) || OPEN,
        by: s(r[5]),
        addedAt: s(r[6]),
        doneAt: s(r[7]),
        eventId: s(r[8]),
        source: s(r[9]),
        messageId: s(r[10]),
      });
    });
    return out;
  }

  private todoLine(t: Todo, today: string): string {
    let when = '';
    if (t.date) {
      when = t.date === today ? '今天' : t.date < today ? `過期 ${shortDate(t.date)}` : shortDate(t.date);
      if (t.time) when += ` ${t.time}`;
    }
    return `#${t.id} ${t.text}${when ? `（${when}）` : ''}`;
  }

  private async addTodo(body: string, msg: LifeMessage): Promise<string> {
    const today = taipeiNow(this.now()).date;
    const p = parseTodo(body, today);
    if (!p.text) return '要記什麼？例：/待辦 繳電費 12/25';
    return this.serial(async () => {
      const todos = await this.readTodos();
      const id = todos.reduce((mx, t) => Math.max(mx, t.id), 0) + 1;
      let eventId = '';
      let calNote = '';
      if (p.date) {
        if (this.opts.calendar) {
          try {
            eventId = await this.opts.calendar.insertEvent({
              summary: p.text,
              description: `貓腳印待辦 #${id}（${msg.speaker || msg.platform}）`,
              date: p.date,
              time: p.time ?? undefined,
            });
            this.stats.calendarWrites++;
            calNote = '，已放進共用日曆';
          } catch (err) {
            this.stats.calendarErrors++;
            this.stats.lastError = errCode(err);
            console.error(`[pearl life] calendar insert failed (${this.stats.lastError})`);
            calNote = '；日曆還沒開權限，先只記在清單';
          }
        } else {
          calNote = '；日曆還沒接上，先只記在清單';
        }
      }
      const row: CellValue[] = [
        id,
        p.text,
        p.date ?? '',
        p.time ?? '',
        OPEN,
        msg.speaker,
        formatTaipeiTime(msg.at),
        '',
        eventId,
        msg.platform,
        msg.messageId,
      ];
      await this.opts.sheets.appendValues(a1Range(TODO_TAB, 'A1:K1'), [row]);
      this.stats.todosAdded++;
      const hook = this.opts.onTodoAdded;
      if (hook) {
        const ev: TodoAddedEvent = { id, text: p.text, date: p.date ?? '', time: p.time ?? '', msg };
        void Promise.resolve()
          .then(() => hook(ev))
          .catch(() => undefined);
      }
      const when = p.date ? `（${shortDate(p.date)}${p.time ? ` ${p.time}` : ''}）` : '';
      return `記下了 #${id} ${p.text}${when}${calNote}。`;
    });
  }

  /** 「行程」只放進共用日曆，不進待辦清單。 */
  private async addEvent(body: string, msg: LifeMessage): Promise<string> {
    const today = taipeiNow(this.now()).date;
    const p = parseEvent(body, today);
    if (!p.text) return '要加什麼行程？例：行程 12/24 20:00-22:00 聖誕晚餐';
    if (!p.date) return '這個行程是哪一天？例：行程 12/24 20:00-22:00 聖誕晚餐';
    if (!this.opts.calendar) return '日曆還沒接上，這筆沒加進去。';
    try {
      await this.opts.calendar.insertEvent({
        summary: p.text,
        description: `貓腳印（${msg.speaker || msg.platform}）`,
        date: p.date,
        time: p.time ?? undefined,
        durationMin: p.time && p.endTime ? minutesBetween(p.time, p.endTime) : undefined,
      });
    } catch (err) {
      this.stats.calendarErrors++;
      this.stats.lastError = errCode(err);
      console.error(`[pearl life] calendar insert failed (${this.stats.lastError})`);
      return '這筆沒加進日曆，等一下再試一次。';
    }
    this.stats.calendarWrites++;
    this.stats.eventsAdded++;
    const when = p.time ? `${p.time}${p.endTime ? `–${p.endTime}` : ''}` : '全天';
    return `已加進共用日曆：${shortDate(p.date)} ${when} ${p.text}`;
  }

  private async completeTodos(ids: number[]): Promise<string> {
    return this.serial(async () => {
      const todos = await this.readTodos();
      const done: string[] = [];
      const missing: number[] = [];
      for (const id of ids) {
        const t = todos.find((x) => x.id === id);
        if (!t) {
          missing.push(id);
          continue;
        }
        if (t.status === DONE) {
          done.push(`#${id}（之前就完成了）`);
          continue;
        }
        const doneAt = formatTaipeiTime(this.now());
        await this.opts.sheets.updateValues(a1Range(TODO_TAB, `E${t.row}:H${t.row}`), [[DONE, t.by, t.addedAt, doneAt]]);
        this.stats.todosDone++;
        if (t.eventId && this.opts.calendar) {
          try {
            await this.opts.calendar.patchSummary(t.eventId, `✓ ${t.text}`);
            this.stats.calendarWrites++;
          } catch (err) {
            this.stats.calendarErrors++;
            this.stats.lastError = errCode(err);
          }
        }
        done.push(`#${id} ${t.text}`);
      }
      const parts: string[] = [];
      if (done.length) parts.push(`完成：${done.join('、')}`);
      if (missing.length) parts.push(`找不到 ${missing.map((n) => `#${n}`).join('、')}`);
      return parts.join('\n');
    });
  }

  private async listTodos(): Promise<string> {
    const today = taipeiNow(this.now()).date;
    const open = (await this.readTodos()).filter((t) => t.status !== DONE);
    if (open.length === 0) return '目前沒有未完成的待辦。';
    const dated = open.filter((t) => t.date).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const undated = open.filter((t) => !t.date);
    return ['未完成的待辦：', ...dated.map((t) => this.todoLine(t, today)), ...undated.map((t) => this.todoLine(t, today))].join('\n');
  }

  // ── 日曆 ──

  private async events(fromDate: string, days: number): Promise<CalendarEvent[] | null> {
    if (!this.opts.calendar) return null;
    try {
      return await this.opts.calendar.listEvents(taipeiIso(fromDate, '00:00'), taipeiIso(addDays(fromDate, days), '00:00'));
    } catch (err) {
      this.stats.calendarErrors++;
      this.stats.lastError = errCode(err);
      console.error(`[pearl life] calendar list failed (${this.stats.lastError})`);
      return null;
    }
  }

  private eventLine(e: CalendarEvent, withDate: boolean): string {
    if (e.allDay) {
      const lastDay = addDays(e.end, -1);
      const span = lastDay > e.start ? `${shortDate(e.start)}–${shortDate(lastDay)} ` : withDate ? `${shortDate(e.start)} ` : '';
      return `- ${span}全天 ${e.summary}`;
    }
    const st = taipeiNow(Date.parse(e.start));
    const en = taipeiNow(Date.parse(e.end));
    const hm = (n: TaipeiNow): string => `${pad(Math.floor(n.minutes / 60))}:${pad(n.minutes % 60)}`;
    return `- ${withDate ? `${shortDate(st.date)} ` : ''}${hm(st)}–${hm(en)} ${e.summary}`;
  }

  private eventsOn(evs: CalendarEvent[], date: string): CalendarEvent[] {
    return evs.filter((e) => {
      if (e.allDay) return e.start <= date && date < e.end;
      return taipeiNow(Date.parse(e.start)).date === date;
    });
  }

  /** 格式照 Edward 給的範本：標題、[行程]、[待辦]，段落之間空一行。 */
  async dayView(date: string, heading: string, opts: { undatedHint?: boolean } = {}): Promise<string> {
    const [evs, todos] = await Promise.all([this.events(date, 1), this.readTodos()]);
    const today = taipeiNow(this.now()).date;
    const lines = [heading, '', '[行程]', ''];
    if (evs === null) lines.push('- （日曆讀不到）');
    else {
      const on = this.eventsOn(evs, date);
      lines.push(...(on.length ? on.map((e) => this.eventLine(e, false)) : ['- 沒有']));
    }
    const due = todos
      .filter((t) => t.status !== DONE && t.date && (t.date === date || (date === today && t.date < today)))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    lines.push('', '[待辦]', '');
    lines.push(...(due.length ? due.map((t) => `- ${this.todoLine(t, today).replace(/^- /, '')}`) : ['- 沒有到期的']));
    const undated = todos.filter((t) => t.status !== DONE && !t.date).length;
    if (opts.undatedHint && undated) lines.push('', `沒有日期的待辦還有 ${undated} 件，打 /待辦清單 看全部。`);
    return lines.join('\n');
  }

  // ── 餐廳 ──

  async readRestaurants(): Promise<Restaurant[]> {
    await this.ensureTabs();
    const rows = await this.opts.sheets.readValues(a1Range(RESTAURANT_TAB, 'A2:M'));
    return rows
      .map((r) => ({
        name: s(r[0]),
        link: s(r[1]),
        status: s(r[2]),
        note: s(r[5]),
        cuisine: s(r[7]),
        kind: s(r[8]),
        price: s(r[9]),
        pets: s(r[10]),
      }))
      .filter((r) => r.name && r.name !== '待解析');
  }

  private async pickRestaurants(filter: string): Promise<string> {
    const all = await this.readRestaurants();
    let pool = all.filter((r) => ['想吃', '清單內', '清單'].includes(r.status) && r.cuisine !== '非餐廳');
    const eaten = this.opts.extras ? await this.opts.extras.recentEaten() : [];
    if (eaten.length) {
      const fresh = pool.filter((r) => !PearlExtras.matchesEaten(r.name, eaten));
      if (fresh.length) pool = fresh;
    }
    const words = filter.split(/\s+/).filter(Boolean);
    for (const w of words) {
      if (/寵物|珍珠|貓/.test(w)) pool = pool.filter((r) => r.pets.startsWith('可'));
      else pool = pool.filter((r) => [r.name, r.cuisine, r.kind, r.price, r.note].some((f) => f.includes(w)));
    }
    if (pool.length === 0) return filter ? `清單裡找不到符合「${filter}」的店。` : '餐廳清單還是空的。';
    const picks: Restaurant[] = [];
    const left = [...pool];
    while (picks.length < 3 && left.length) picks.push(left.splice(Math.floor(this.random() * left.length), 1)[0]);
    const lines = picks.map((r, i) => {
      const tags = [r.cuisine, r.kind, r.price === '未知' ? '' : r.price].filter((x) => x && x !== '未知').join('／');
      return `${i + 1}. ${r.name}${tags ? `（${tags}）` : ''}\n${r.link || mapsSearchLink(r.name)}`;
    });
    return [`從 ${pool.length} 家裡挑了 ${picks.length} 家：`, ...lines].join('\n');
  }

  /** 短網址跟著轉址找出店名（最多 5 次）；找不到 → 空字串。 */
  async resolvePlaceName(url: string): Promise<string> {
    let cur = url;
    for (let i = 0; i < 5; i++) {
      const name = placeNameFromUrl(cur);
      if (name) return name;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8_000);
        const r = await this.fetchImpl(cur, { method: 'GET', redirect: 'manual', signal: controller.signal }).finally(() =>
          clearTimeout(timer),
        );
        const loc = r.headers.get('location');
        if (!loc) return '';
        cur = new URL(loc, cur).toString();
      } catch {
        return '';
      }
    }
    return placeNameFromUrl(cur);
  }

  private async logRestaurants(links: string[], msg: LifeMessage): Promise<number> {
    const resolved = await Promise.all(links.map(async (l) => ({ link: l, name: await this.resolvePlaceName(l) })));
    return this.serial(async () => {
      await this.ensureTabs();
      const existing = await this.opts.sheets.readValues(a1Range(RESTAURANT_TAB, 'A2:B'));
      const have = new Set(existing.map((r) => s(r[1])).filter(Boolean));
      const rows: CellValue[][] = [];
      for (const { link, name } of resolved) {
        if (have.has(link)) continue;
        have.add(link);
        rows.push([
          name || '待解析',
          link,
          '想吃',
          msg.speaker,
          taipeiNow(msg.at).date,
          '',
          msg.messageId,
          '未知',
          '未知',
          '未知',
          '未知',
          msg.platform === 'LINE' ? 'LINE 群組' : 'Discord',
          name ? '' : '短連結未解析',
        ]);
      }
      if (rows.length) await this.opts.sheets.appendValues(a1Range(RESTAURANT_TAB, 'A1:M1'), rows);
      this.stats.restaurantsAdded += rows.length;
      return rows.length;
    });
  }

  private async extrasMsg(msg: LifeMessage): Promise<ExtrasMessage> {
    let who = msg.who ?? null;
    if (!who && this.opts.whoIs) who = await this.opts.whoIs(msg).catch(() => null);
    return { platform: msg.platform, text: msg.text, speaker: msg.speaker, who, at: msg.at, direct: msg.direct };
  }

  // ── 進來的訊息 ──

  /** 群組裡每則文字訊息都過一次；回傳要回的話（null = 不回）。不丟錯。 */
  async handleMessage(msg: LifeMessage): Promise<LifeReply> {
    try {
      const cmd = parseCommand(msg.text);
      if (cmd) {
        this.stats.commands++;
        const today = taipeiNow(this.now()).date;
        switch (cmd.kind) {
          case 'todo':
            return { text: await this.addTodo(cmd.body, msg) };
          case 'event':
            return { text: await this.addEvent(cmd.body, msg) };
          case 'done':
            return { text: await this.completeTodos(cmd.ids) };
          case 'list':
            return { text: await this.listTodos() };
          case 'day': {
            const date = addDays(today, cmd.offset);
            return { text: await this.dayView(date, `${cmd.offset === 0 ? '今天' : '明天'} ${shortDate(date)}`, { undatedHint: true }) };
          }
          case 'eat':
            return { text: await this.pickRestaurants(cmd.filter) };
          case 'help':
            return { text: HELP_TEXT };
          case 'daily': {
            const d = this.opts.daily;
            if (!d) return { text: '這個功能還沒開。' };
            const x = await this.extrasMsg(msg);
            return { text: await d.handle(cmd.cmd, x.who ?? msg.speaker, msg.at) };
          }
          case 'ledger': {
            const lg = this.opts.ledger;
            if (!lg) return { text: '記帳還沒開。' };
            const x = await this.extrasMsg(msg);
            return { text: await lg.handle(cmd.cmd, { text: msg.text, who: x.who, direct: !!msg.direct, at: msg.at }) };
          }
          case 'bus': {
            const b = this.opts.bus;
            return { text: b ? await b.query(cmd.cmd.route, cmd.cmd.stop) : '這個功能還沒開。' };
          }
          case 'extra': {
            const x = this.opts.extras;
            if (!x) return { text: '這個功能還沒開。' };
            return { text: await x.handle(await this.extrasMsg(msg)) };
          }
          case 'remind':
          case 'remindList':
          case 'remindCancel': {
            const r = this.opts.reminders;
            if (!r) return { text: '提醒功能還沒開。' };
            const ctx = { direct: !!msg.direct, speaker: msg.speaker, platform: msg.platform, messageId: msg.messageId, at: msg.at };
            if (cmd.kind === 'remind') return { text: await r.add(cmd.body, ctx) };
            if (cmd.kind === 'remindList') return { text: await r.list(!!msg.direct) };
            return { text: await r.cancel(cmd.ids, !!msg.direct) };
          }
        }
      }
      if (this.opts.extras) await this.opts.extras.handle(await this.extrasMsg(msg));
      const links = findMapsLinks(msg.text);
      if (links.length) {
        const added = await this.logRestaurants(links, msg);
        return { text: null, react: added > 0 ? '🍽️' : undefined };
      }
      return { text: null };
    } catch (err) {
      this.stats.lastError = errCode(err);
      console.error(`[pearl life] message failed (${this.stats.lastError})`);
      return parseCommand(msg.text) ? { text: '剛剛沒寫進試算表，等一下再試一次。' } : { text: null };
    }
  }

  // ── 摘要 ──

  async buildDaily(date: string): Promise<string> {
    const base = await this.dayView(date, `早安，今天是 ${shortDate(date)}`);
    const extra = this.opts.extras ? await this.opts.extras.digestLines('daily', date) : [];
    const day = this.opts.daily ? await this.opts.daily.digestLines('daily', date) : [];
    const trip = this.opts.ledger ? await this.opts.ledger.digestLines(date) : [];
    return [base, ...day, ...trip, ...extra].join('\n');
  }

  /** 每晚 22:30：明天的行程和待辦，讓大家在群組補充或修正。 */
  async buildEvening(tomorrow: string): Promise<string> {
    const base = await this.dayView(tomorrow, `明天是 ${shortDate(tomorrow)}，行程確認一下，要補充或修正直接在群組說`);
    const extra = this.opts.extras ? await this.opts.extras.digestLines('evening', addDays(tomorrow, -1)) : [];
    const day = this.opts.daily ? await this.opts.daily.digestLines('evening', tomorrow) : [];
    return [base, ...day, ...extra].join('\n');
  }

  /** 按天分組：每天一個 [M/D（週X）] 標頭，下面每行「時間 活動」；沒有行程的日子不列。 */
  private groupedDays(evs: CalendarEvent[], from: string, days: number): string[] {
    const lines: string[] = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(from, i);
      const on = this.eventsOn(evs, d);
      if (on.length === 0) continue;
      lines.push(`[${shortDate(d)}]`);
      lines.push(...on.map((e) => this.eventLine(e, false).replace(/^- /, '')));
    }
    return lines;
  }

  /**
   * 週日晚上，分兩則：
   * 1. 一週回顧（週一到今天，按天分組）＋ [待辦事項]（未完成、這週已完成）
   * 2. 下週行程（按天分組）
   */
  async buildWeekly(sunday: string): Promise<string[]> {
    const monday = addDays(sunday, -6);
    const nextMonday = addDays(sunday, 1);
    const [evs, todos] = await Promise.all([this.events(monday, 14), this.readTodos()]);
    const recap = [`一週回顧 ${shortDate(monday)}–${shortDate(sunday)}`];
    if (evs === null) recap.push('（日曆讀不到）');
    else recap.push(...this.groupedDays(evs, monday, 7));
    const open = todos.filter((t) => t.status !== DONE);
    const doneThisWeek = todos.filter((t) => t.status === DONE && t.doneAt.slice(0, 10).replace(/\//g, '-') >= monday);
    recap.push('[待辦事項]');
    recap.push(`未完成 ${open.length} 件:`);
    recap.push(...open.map((t) => this.todoLine(t, sunday)));
    recap.push(`已完成 ${doneThisWeek.length} 件:`);
    recap.push(...doneThisWeek.map((t) => `#${t.id} ${t.text}`));
    const next = ['下週行程'];
    if (evs === null) next.push('（日曆讀不到）');
    else {
      const grouped = this.groupedDays(evs, nextMonday, 7);
      next.push(...(grouped.length ? grouped : ['沒有']));
    }
    return [recap.join('\n'), next.join('\n')];
  }

  private async loadSentKeys(): Promise<Set<string>> {
    if (this.sentKeys) return this.sentKeys;
    await this.ensureTabs();
    const rows = await this.opts.sheets.readValues(a1Range(BOT_LOG_TAB, 'A2:C'));
    this.sentKeys = new Set(rows.map((r) => `${s(r[1])}:${s(r[2])}`));
    return this.sentKeys;
  }

  /** 每分鐘叫一次：到了時間、還沒發過就發。不丟錯。 */
  async tick(): Promise<void> {
    void this.opts.reminders?.tick();
    void this.opts.ledger?.tick();
    if (this.ticking) return;
    this.ticking = true;
    try {
      const n = taipeiNow(this.now());
      const due: Array<{ type: string; key: string; build: () => Promise<string | string[]> }> = [];
      if (n.minutes >= DAILY_AT_MIN && n.minutes < DAILY_LATEST_MIN) due.push({ type: 'daily', key: n.date, build: () => this.buildDaily(n.date) });
      if (n.weekday === 0 && n.minutes >= WEEKLY_AT_MIN && n.minutes < WEEKLY_LATEST_MIN)
        due.push({ type: 'weekly', key: n.date, build: () => this.buildWeekly(n.date) });
      if (n.minutes >= EVENING_AT_MIN && n.minutes < EVENING_LATEST_MIN) {
        const tomorrow = addDays(n.date, 1);
        due.push({ type: 'evening', key: tomorrow, build: () => this.buildEvening(tomorrow) });
      }
      if (due.length === 0) return;
      const sent = await this.loadSentKeys();
      for (const d of due) {
        const k = `${d.type}:${d.key}`;
        if (sent.has(k)) continue;
        const built = await d.build();
        // 先記再發：寧可漏一次，也不要重開機後重發。
        await this.opts.sheets.appendValues(a1Range(BOT_LOG_TAB, 'A1:C1'), [[formatTaipeiTime(this.now()), d.type, d.key]]);
        sent.add(k);
        for (const text of Array.isArray(built) ? built : [built]) {
          await this.opts.broadcast(text);
          this.stats.digestsSent++;
        }
      }
    } catch (err) {
      this.stats.lastError = errCode(err);
      console.error(`[pearl life] digest failed (${this.stats.lastError})`);
    } finally {
      this.ticking = false;
    }
  }

  /**
   * 開機自我檢查：讀一次共用日曆，再在 2000-01-01 寫一筆測試活動並立刻刪掉。
   * 結果放在 stats.calendarProbe（/api/bots/status 看得到），不發任何訊息到群組。
   */
  async probeCalendar(): Promise<string> {
    const cal = this.opts.calendar;
    if (!cal) {
      this.stats.calendarProbe = 'skipped';
      return 'skipped';
    }
    let eventId = '';
    try {
      const today = taipeiNow(this.now()).date;
      await cal.listEvents(taipeiIso(today, '00:00'), taipeiIso(addDays(today, 1), '00:00'));
      eventId = await cal.insertEvent({ summary: '貓腳印權限測試（自動刪除）', date: '2000-01-01' });
      await cal.deleteEvent(eventId);
      eventId = '';
      this.stats.calendarProbe = 'ok';
    } catch (err) {
      this.stats.calendarProbe = errCode(err);
      console.error(`[pearl life] calendar probe failed (${this.stats.calendarProbe})`);
      if (eventId) {
        // 刪除失敗時再試一次，避免留下測試活動。
        await cal.deleteEvent(eventId).catch(() => undefined);
      }
    }
    return this.stats.calendarProbe;
  }

  snapshot(): PearlLifeStats {
    return { ...this.stats };
  }
}
