/**
 * 珍珠到點提醒（2026-12-21）— 不經過任何 AI，伺服器每分鐘自己看時間發。
 *
 * Edward 2026-12-21：「能交給珍珠bot 的就全部交給他」。12/19「18:00 叫貓貓起床」因為
 * 助理那邊用量撞限沒發出去，所以有時間的提醒改由 bot 自己發。
 *
 * 指令（LINE 群組、貓腳印 Discord、站長一對一都能用；冒號可有可無）：
 *   提醒 18:00 叫貓貓起床             今天 18:00（已過就明天）
 *   提醒 明天早上8點 倒垃圾
 *   提醒 12/25 繳電費                 沒寫時間 → 09:00
 *   提醒 30分鐘後 拿衣服、提醒 2小時後 …
 *   提醒 每天 22:00 吃藥、提醒 平日 07:30 …、提醒 每週三 18:00 …、提醒 每月10號 20:00 …
 *   提醒清單                           列出還沒發的
 *   取消提醒 3
 * 群組裡設的發回群組（LINE＋Discord #chat-chat）；站長一對一設的只私訊站長。
 *
 * 存在同步試算表「提醒」分頁。先記「已發」再發：寧可漏一次，也不要重開機後重發。
 * 伺服器睡著錯過 → 12 小時內醒來補發並註明晚了多久；超過 12 小時就標「逾期未發」（重複的跳到下一次）。
 * 紀錄只印步驟和錯誤代碼，不印內容。
 */
import { a1Range, type CellValue } from '../digest/sheets';
import { formatTaipeiTime } from '../../practice/PracticeReportWriter';
import { addDays } from './calendar';

export const REMINDER_TAB = '提醒';
export const REMINDER_HEADER = ['編號', '內容', '日期', '時間', '重複', '狀態', '發到', '誰加的', '加入時間(+08)', '上次發送(+08)', '來源', '來源訊息ID'];
export const R_PENDING = '待發';
export const R_SENT = '已發';
export const R_CANCELLED = '取消';
export const R_MISSED = '逾期未發';
export const TO_GROUP = '群組';
export const TO_DIRECT = '私訊';
/** 錯過多久以內還補發。 */
export const LATE_LIMIT_MIN = 12 * 60;
export const DEFAULT_TIME = '09:00';

const TPE_OFFSET_MS = 8 * 3600_000;
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const DAY_CHAR: Record<string, number> = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

export interface ReminderSheets {
  listTabs(): Promise<Array<{ title: string }>>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
}

export interface Reminder {
  row: number;
  id: number;
  text: string;
  date: string;
  time: string;
  repeat: string;
  status: string;
  to: string;
  by: string;
}

export interface ParsedReminder {
  text: string;
  date: string;
  time: string;
  repeat: string;
  /** 沒寫時間、用預設 09:00。 */
  defaultedTime: boolean;
}

const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const pad = (n: number): string => String(n).padStart(2, '0');

function tpe(ms: number): { date: string; minutes: number } {
  const t = new Date(ms + TPE_OFFSET_MS);
  return { date: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function shortDate(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${m}/${d}（${WEEKDAYS[weekdayOf(date)]}）`;
}

function toMin(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/** 台北的 日期＋時間 → epoch ms。 */
export function reminderMs(date: string, time: string): number {
  return Date.parse(`${date}T${time}:00+08:00`);
}

function monthDay(y: number, m: number, d: number): string {
  // m 是 1..12；超過月底就用月底。
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${pad(m)}-${pad(Math.min(d, last))}`;
}

/** 重複提醒的下一次日期（嚴格晚於 date）。不認得的重複 → null。 */
export function nextDate(repeat: string, date: string): string | null {
  if (repeat === '每天') return addDays(date, 1);
  if (repeat === '平日') {
    let d = addDays(date, 1);
    while ([0, 6].includes(weekdayOf(d))) d = addDays(d, 1);
    return d;
  }
  if (/^每週[日一二三四五六]$/.test(repeat)) return addDays(date, 7);
  const m = repeat.match(/^每月(\d{1,2})號$/);
  if (m) {
    const [y, mo] = date.split('-').map(Number);
    return mo === 12 ? monthDay(y + 1, 1, Number(m[1])) : monthDay(y, mo + 1, Number(m[1]));
  }
  return null;
}

/** 重複提醒從 today 起第一個符合的日期（還沒看時間）。 */
function firstDate(repeat: string, today: string): string {
  if (repeat === '每天') return today;
  if (repeat === '平日') {
    let d = today;
    while ([0, 6].includes(weekdayOf(d))) d = addDays(d, 1);
    return d;
  }
  let m = repeat.match(/^每週([日一二三四五六])$/);
  if (m) return addDays(today, (DAY_CHAR[m[1]] - weekdayOf(today) + 7) % 7);
  m = repeat.match(/^每月(\d{1,2})號$/);
  if (m) {
    const [y, mo, d] = today.split('-').map(Number);
    const want = Number(m[1]);
    const thisMonth = monthDay(y, mo, want);
    return Number(thisMonth.slice(8)) >= d ? thisMonth : mo === 12 ? monthDay(y + 1, 1, want) : monthDay(y, mo + 1, want);
  }
  return today;
}

/** 時間詞：19:00、7點、7點半、7點15分，加上早上／下午／晚上…。找不到 → null。 */
function takeTime(input: string): { time: string | null; rest: string } {
  let rest = input;
  let hh: number | null = null;
  let mi = 0;
  let m = rest.match(/(?<!\d)(\d{1,2})[:：](\d{2})(?!\d)/);
  if (m) {
    hh = Number(m[1]);
    mi = Number(m[2]);
  } else if ((m = rest.match(/(?<!\d)(\d{1,2})\s*點\s*(半|(\d{1,2})\s*分?)?/))) {
    hh = Number(m[1]);
    mi = m[2] === '半' ? 30 : m[3] ? Number(m[3]) : 0;
  }
  if (!m || hh === null) return { time: null, rest };
  rest = rest.replace(m[0], ' ');
  const period = rest.match(/凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|半夜/)?.[0] ?? '';
  if (period) {
    rest = rest.replace(period, ' ');
    if (['下午', '傍晚', '晚上'].includes(period) && hh < 12) hh += 12;
    if (period === '中午' && hh < 11) hh += 12;
    if (period === '半夜' && hh === 12) hh = 0;
  }
  if (hh > 23 || mi > 59) return { time: null, rest: input };
  return { time: `${pad(hh)}:${pad(mi)}`, rest };
}

/** 日期詞（重複提醒不看）：今天、明天、後天、大後天、（下）週X、12/25、12月25日、2026-12-25。 */
function takeDate(input: string, today: string): { date: string | null; rest: string } {
  let rest = input;
  let date: string | null = null;
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = rest.match(re);
    if (m) rest = rest.replace(m[0], ' ');
    return m;
  };
  const [ty] = today.split('-').map(Number);
  let m: RegExpMatchArray | null;
  if ((m = take(/(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/))) {
    date = monthDayStrict(Number(m[1]), Number(m[2]), Number(m[3]));
  } else if ((m = take(/(\d{1,2})月(\d{1,2})[日號]?/)) || (m = take(/(?<![\d:])(\d{1,2})\/(\d{1,2})(?![\d/])/))) {
    let cand = monthDayStrict(ty, Number(m[1]), Number(m[2]));
    if (cand && cand < addDays(today, -31)) cand = monthDayStrict(ty + 1, Number(m[1]), Number(m[2]));
    date = cand;
  } else if (take(/大後天/)) date = addDays(today, 3);
  else if (take(/後天/)) date = addDays(today, 2);
  else if (take(/明天|明日|明早|明晚/)) date = addDays(today, 1);
  else if (take(/今天|今日|今晚/)) date = today;
  else if ((m = take(/(下)?(?:週|周|星期|禮拜)([一二三四五六日天])/))) {
    const target = DAY_CHAR[m[2]];
    const wd = weekdayOf(today);
    if (m[1]) {
      const monday = addDays(today, ((8 - wd) % 7) || 7);
      date = addDays(monday, (target + 6) % 7);
    } else {
      date = addDays(today, (target - wd + 7) % 7);
    }
  }
  if (/明晚|今晚/.test(input)) rest = `晚上 ${rest}`;
  if (/明早/.test(input)) rest = `早上 ${rest}`;
  return { date, rest };
}

function monthDayStrict(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/** 內容前後的贅字（我、我們、大家、一下、要、記得）拿掉。 */
function tidy(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:[，,、：:]\s*)+/, '')
    .replace(/^(?:我們|我|你們|你|大家|一下|要|記得)+\s*/, '')
    .replace(/^(?:[，,、：:]\s*)+/, '')
    .replace(/[。！!]+$/, '')
    .trim();
}

export type ParseResult = { ok: true; value: ParsedReminder } | { ok: false; error: string };

/**
 * 「提醒」後面那段 → 什麼時候、提醒什麼。now 是 epoch ms。
 * 錯誤訊息直接回給下指令的人。
 */
export function parseReminder(body: string, now: number): ParseResult {
  const { date: today, minutes: nowMin } = tpe(now);
  let rest = ` ${body.trim()} `;
  let repeat = '';
  let m: RegExpMatchArray | null;

  // 相對時間：30分鐘後、2小時後、半小時後、1個半小時後
  if ((m = rest.match(/(\d+(?:\.\d+)?|半)\s*(?:個)?(半)?\s*(分鐘|分|小時|鐘頭)\s*(?:之)?後/))) {
    const n = m[1] === '半' ? 0.5 : Number(m[1]) + (m[2] ? 0.5 : 0);
    const mins = Math.round(/小時|鐘頭/.test(m[3]) ? n * 60 : n);
    if (!(mins >= 1 && mins <= 7 * 24 * 60)) return { ok: false, error: '時間看不懂，例：提醒 30分鐘後 拿衣服' };
    const at = tpe(now + mins * 60_000);
    const text = tidy(rest.replace(m[0], ' '));
    if (!text) return { ok: false, error: '要提醒什麼？例：提醒 30分鐘後 拿衣服' };
    return { ok: true, value: { text, date: at.date, time: `${pad(Math.floor(at.minutes / 60))}:${pad(at.minutes % 60)}`, repeat: '', defaultedTime: false } };
  }

  if ((m = rest.match(/每天|每日|天天/))) repeat = '每天';
  else if ((m = rest.match(/平日|每個工作日|工作日|週一到週五/))) repeat = '平日';
  else if ((m = rest.match(/每(?:個)?(?:週|周|星期|禮拜)([一二三四五六日天])/))) repeat = `每週${m[1] === '天' ? '日' : m[1]}`;
  else if ((m = rest.match(/每(?:個)?月\s*(\d{1,2})\s*[號日]/))) {
    const d = Number(m[1]);
    if (d < 1 || d > 31) return { ok: false, error: '每月幾號看不懂，例：提醒 每月10號 20:00 繳卡費' };
    repeat = `每月${d}號`;
  }
  if (m && repeat) rest = rest.replace(m[0], ' ');

  let date: string | null = null;
  if (!repeat) {
    const d = takeDate(rest, today);
    date = d.date;
    rest = d.rest;
  }
  const t = takeTime(rest);
  rest = t.rest;
  const text = tidy(rest);
  if (!text) return { ok: false, error: '要提醒什麼？例：提醒 18:00 叫貓貓起床' };
  if (!t.time && !date && !repeat) return { ok: false, error: '幾點提醒？例：提醒 18:00 叫貓貓起床、提醒 明天早上8點 倒垃圾' };
  const time = t.time ?? DEFAULT_TIME;

  if (repeat) {
    let d = firstDate(repeat, today);
    if (d === today && toMin(time) <= nowMin) d = nextDate(repeat, d)!;
    return { ok: true, value: { text, date: d, time, repeat, defaultedTime: !t.time } };
  }
  if (!date) {
    // 只寫時間：今天，已過就明天。
    date = toMin(time) > nowMin ? today : addDays(today, 1);
  } else if (reminderMs(date, time) <= now) {
    return { ok: false, error: `${shortDate(date)} ${time} 已經過了。` };
  }
  return { ok: true, value: { text, date, time, repeat: '', defaultedTime: !t.time } };
}

/** 一則訊息是不是提醒指令；不是 → null。 */
export type ReminderCommand = { kind: 'remind'; body: string } | { kind: 'remindList' } | { kind: 'remindCancel'; ids: number[] };

const TIME_HINT = /\d{1,2}[:：]\d{2}|\d{1,2}\s*點|分鐘後|小時後|鐘頭後|半小時|今天|今晚|明天|明早|明晚|後天|\d{1,2}\/\d{1,2}|\d{1,2}月\d{1,2}|(?:週|周|星期|禮拜)[一二三四五六日天]|每天|每日|天天|平日|工作日|每(?:個)?月/;

export function parseReminderCommand(raw: string): ReminderCommand | null {
  const t = raw.trim().replace(/^／/, '/');
  let m: RegExpMatchArray | null;
  if (/^\/?提醒(?:清單|列表)$/.test(t) || /^(?:看|列出|查)(?:一下)?提醒(?:清單)?$/.test(t)) return { kind: 'remindList' };
  if ((m = t.match(/^\/?(?:取消提醒|刪除提醒|提醒取消)[：:\s#＃]*([#＃\d\s,，、]+)$/))) {
    const ids = [...m[1].matchAll(/\d+/g)].map((x) => Number(x[0]));
    return ids.length ? { kind: 'remindCancel', ids } : null;
  }
  // 斜線指令：一定算。不加斜線：開頭是「提醒」「幫我提醒」「記得提醒」，而且要有時間字眼，免得聊天說「提醒你喔」也被抓。
  if ((m = t.match(/^\/提醒[：:，,\s]*([\s\S]+)$/))) return { kind: 'remind', body: m[1].trim() };
  if ((m = t.match(/^(?:幫我|請|記得)?提醒(?:我們|我|大家|一下)*[：:，,\s]*([\s\S]+)$/)) && TIME_HINT.test(m[1])) {
    return { kind: 'remind', body: m[1].trim() };
  }
  return null;
}

export interface ReminderContext {
  /** 站長一對一設的 → 私訊；其他 → 群組。 */
  direct: boolean;
  speaker: string;
  platform: 'LINE' | 'DC';
  messageId: string;
  at: number;
}

export interface PearlRemindersOptions {
  sheets: ReminderSheets;
  /** 發到群組（LINE 推播＋Discord #chat-chat）。 */
  broadcast: (text: string) => Promise<void>;
  /** 私訊站長；沒設或失敗回 false。 */
  sendDirect: (text: string) => Promise<boolean>;
  now?: () => number;
}

export interface PearlReminderStats {
  added: number;
  sent: number;
  late: number;
  missed: number;
  cancelled: number;
  failures: number;
  pending: number | null;
  lastError: string | null;
}

export class PearlReminders {
  private readonly now: () => number;
  private chain: Promise<unknown> = Promise.resolve();
  private tabReady: Promise<void> | null = null;
  private ticking = false;
  readonly stats: PearlReminderStats = { added: 0, sent: 0, late: 0, missed: 0, cancelled: 0, failures: 0, pending: null, lastError: null };

  constructor(private readonly opts: PearlRemindersOptions) {
    this.now = opts.now ?? Date.now;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private ensureTab(): Promise<void> {
    this.tabReady ??= (async (): Promise<void> => {
      const tabs = (await this.opts.sheets.listTabs()).map((t) => t.title);
      if (tabs.includes(REMINDER_TAB)) return;
      await this.opts.sheets.addTab(REMINDER_TAB, { frozenRows: 1, columns: REMINDER_HEADER.length });
      await this.opts.sheets.updateValues(a1Range(REMINDER_TAB, `A1:${String.fromCharCode(64 + REMINDER_HEADER.length)}1`), [REMINDER_HEADER]);
    })().catch((err: unknown) => {
      this.tabReady = null;
      throw err;
    });
    return this.tabReady;
  }

  async read(): Promise<Reminder[]> {
    await this.ensureTab();
    const rows = await this.opts.sheets.readValues(a1Range(REMINDER_TAB, 'A2:L'));
    const out: Reminder[] = [];
    rows.forEach((r, i) => {
      const id = Number(s(r[0]));
      if (!Number.isFinite(id) || id <= 0) return;
      out.push({
        row: i + 2,
        id,
        text: s(r[1]),
        date: s(r[2]),
        time: s(r[3]),
        repeat: s(r[4]),
        status: s(r[5]) || R_PENDING,
        to: s(r[6]) || TO_GROUP,
        by: s(r[7]),
      });
    });
    return out;
  }

  private when(r: { date: string; time: string; repeat: string }): string {
    return r.repeat ? `${r.repeat} ${r.time}（下次 ${shortDate(r.date)}）` : `${shortDate(r.date)} ${r.time}`;
  }

  async add(body: string, ctx: ReminderContext): Promise<string> {
    const p = parseReminder(body, this.now());
    if (!p.ok) return p.error;
    const v = p.value;
    return this.serial(async () => {
      const all = await this.read();
      const id = all.reduce((mx, r) => Math.max(mx, r.id), 0) + 1;
      const to = ctx.direct ? TO_DIRECT : TO_GROUP;
      const row: CellValue[] = [id, v.text, v.date, v.time, v.repeat, R_PENDING, to, ctx.speaker, formatTaipeiTime(ctx.at), '', ctx.platform, ctx.messageId];
      await this.opts.sheets.appendValues(a1Range(REMINDER_TAB, 'A1:L1'), [row]);
      this.stats.added++;
      const where = ctx.direct ? '私訊提醒你' : '在群組提醒';
      return `好，${this.when(v)} ${where}：${v.text}（#${id}${v.defaultedTime ? '，沒寫時間先排 09:00' : ''}）`;
    });
  }

  async list(direct: boolean): Promise<string> {
    const open = (await this.read())
      .filter((r) => r.status === R_PENDING && (direct || r.to === TO_GROUP))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    if (open.length === 0) return '目前沒有排定的提醒。';
    return ['排定的提醒：', ...open.map((r) => `#${r.id} ${this.when(r)} ${r.text}${direct && r.to === TO_DIRECT ? '（私訊）' : ''}`)].join('\n');
  }

  async cancel(ids: number[], direct: boolean): Promise<string> {
    return this.serial(async () => {
      const all = await this.read();
      const ok: string[] = [];
      const missing: number[] = [];
      for (const id of ids) {
        const r = all.find((x) => x.id === id && (direct || x.to === TO_GROUP));
        if (!r || r.status !== R_PENDING) {
          missing.push(id);
          continue;
        }
        await this.opts.sheets.updateValues(a1Range(REMINDER_TAB, `F${r.row}`), [[R_CANCELLED]]);
        this.stats.cancelled++;
        ok.push(`#${id} ${r.text}`);
      }
      const parts: string[] = [];
      if (ok.length) parts.push(`取消了：${ok.join('、')}`);
      if (missing.length) parts.push(`找不到排定中的 ${missing.map((n) => `#${n}`).join('、')}`);
      return parts.join('\n');
    });
  }

  /** 每分鐘叫一次：到了就發。不丟錯。 */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.serial(async () => {
        const now = this.now();
        const all = await this.read();
        const pending = all.filter((r) => r.status === R_PENDING);
        this.stats.pending = pending.length;
        for (const r of pending) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !/^\d{2}:\d{2}$/.test(r.time)) continue;
          const due = reminderMs(r.date, r.time);
          if (!(due <= now)) continue;
          const lateMin = Math.floor((now - due) / 60_000);
          const stamp = formatTaipeiTime(now);
          // 重複的：算出下一次（跳過已經錯過的）。
          let next: string | null = null;
          if (r.repeat) {
            next = nextDate(r.repeat, r.date);
            while (next && reminderMs(next, r.time) <= now) next = nextDate(r.repeat, next);
          }
          const skip = lateMin > LATE_LIMIT_MIN;
          // 先記再發。
          if (next) await this.opts.sheets.updateValues(a1Range(REMINDER_TAB, `C${r.row}`), [[next]]);
          await this.opts.sheets.updateValues(a1Range(REMINDER_TAB, `F${r.row}`), [[next ? R_PENDING : skip ? R_MISSED : R_SENT]]);
          await this.opts.sheets.updateValues(a1Range(REMINDER_TAB, `J${r.row}`), [[skip ? `${stamp} 逾期未發` : stamp]]);
          if (skip) {
            this.stats.missed++;
            continue;
          }
          const text = `[提醒] ${r.time} ${r.text}${lateMin >= 5 ? `（晚了 ${lateMin} 分鐘才發）` : ''}`;
          try {
            if (r.to === TO_DIRECT) {
              if (!(await this.opts.sendDirect(text))) throw new Error('direct');
            } else {
              await this.opts.broadcast(text);
            }
            this.stats.sent++;
            if (lateMin >= 5) this.stats.late++;
          } catch (err) {
            this.stats.failures++;
            this.stats.lastError = `send-${err instanceof Error ? err.message || err.name : 'error'}`;
            console.error(`[pearl reminders] send failed (${this.stats.lastError})`);
          }
        }
      });
    } catch (err) {
      this.stats.lastError = err instanceof Error ? err.name : 'error';
      console.error(`[pearl reminders] tick failed (${this.stats.lastError})`);
    } finally {
      this.ticking = false;
    }
  }

  snapshot(): PearlReminderStats {
    return { ...this.stats };
  }
}
