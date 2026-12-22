/**
 * 珍珠照護紀錄、天氣、假日補班（2026-12-22）— 規則和公開資料，不呼叫任何 AI、不用金鑰。
 *
 *   珍珠 驅蟲／珍珠 疫苗 12/10／珍珠 體重 4.2／珍珠 換水／珍珠 濾芯／珍珠 剪指甲／珍珠 貓砂全換
 *        記一筆（日期沒寫就是今天）；問句（…嗎、？）不算。
 *   /珍珠   每一項上次是哪天、下次什麼時候；最近的體重。
 *   到期或過期的項目出現在 06:30 早安摘要。間隔天數預設在 CARE_INTERVALS，可在「語音設定」
 *   pet_care_intervals 改（例：驅蟲=30, 疫苗=365）。
 *
 *   天氣：Open-Meteo（免費、不用金鑰）台北市區的最高最低溫和降雨機率，放進早安摘要（今天）和
 *         22:30 明天行程確認（明天）；降雨機率 50% 以上加「記得帶傘」。
 *   假日：TaiwanCalendar（政府辦公日曆整理成的公開 JSON，jsDelivr）。早安和晚上的摘要標出放假或補班；
 *         /假日 列出 60 天內的連假和補班。
 *
 * 資料放同步試算表「珍珠紀錄」分頁。抓不到外部資料就不顯示那一行，摘要照發。紀錄只印錯誤代碼。
 */
import { a1Range, type CellValue } from '../digest/sheets';
import { formatTaipeiTime } from '../../practice/PracticeReportWriter';
import { addDays } from './calendar';

export const CARE_TAB = '珍珠紀錄';
export const CARE_HEADER = ['日期', '項目', '數值', '誰', '加入時間(+08)'];
export const CARE_CONFIG_TAB = '語音設定';
/** 預設間隔（天）；null = 只記錄、不提醒。 */
export const CARE_INTERVALS: Record<string, number | null> = {
  驅蟲: 30,
  疫苗: 365,
  濾芯: 30,
  換水: 7,
  剪指甲: 14,
  貓砂全換: 30,
  體重: null,
  看醫生: null,
  洗澡: null,
};
const CARE_ALIASES: Array<[RegExp, string]> = [
  [/^(?:驅蟲|除蚤|點藥)/, '驅蟲'],
  [/^(?:疫苗|打疫苗|預防針)/, '疫苗'],
  [/^(?:濾芯|換濾芯)/, '濾芯'],
  [/^(?:換水|飲水機)/, '換水'],
  [/^(?:剪指甲|指甲)/, '剪指甲'],
  [/^(?:貓砂全換|全換貓砂|換貓砂)/, '貓砂全換'],
  [/^(?:體重|量體重)/, '體重'],
  [/^(?:看醫生|看獸醫|回診|健檢)/, '看醫生'],
  [/^(?:洗澡)/, '洗澡'],
];
export const WEATHER_URL =
  'https://api.open-meteo.com/v1/forecast?latitude=25.05&longitude=121.53&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FTaipei&forecast_days=3';
export const HOLIDAY_URL = (year: number): string => `https://cdn.jsdelivr.net/gh/ruyut/TaiwanCalendar/data/${year}.json`;
const RAIN_UMBRELLA = 50;
const TPE_OFFSET_MS = 8 * 3600_000;
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

export interface DailySheets {
  listTabs(): Promise<Array<{ title: string }>>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
}

export type DailyCommand = { kind: 'careAdd'; item: string; value: string; date: string | null } | { kind: 'careShow' } | { kind: 'holidays' };

const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const pad = (n: number): string => String(n).padStart(2, '0');

function tpeDate(ms: number): string {
  return new Date(ms + TPE_OFFSET_MS).toISOString().slice(0, 10);
}

function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function md(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
}

function shortDate(date: string): string {
  return `${md(date)}（${WEEKDAYS[weekdayOf(date)]}）`;
}

export function parseDailyCommand(raw: string): DailyCommand | null {
  const t = raw.trim().replace(/^／/, '/');
  if (/^\/珍珠$/.test(t) || /^珍珠紀錄$/.test(t)) return { kind: 'careShow' };
  if (/^\/?(?:假日|連假|補班)$/.test(t)) return { kind: 'holidays' };
  const m = t.match(/^珍珠\s*([\s\S]{1,30})$/);
  if (!m || /[嗎呢？?]\s*$/.test(m[1])) return null;
  let rest = m[1].trim();
  let item = '';
  for (const [re, name] of CARE_ALIASES) {
    const am = rest.match(re);
    if (am) {
      item = name;
      rest = rest.slice(am[0].length).trim();
      break;
    }
  }
  if (!item) return null;
  let date: string | null = null;
  const dm = rest.match(/(?:(\d{4})[/.-])?(\d{1,2})[/月](\d{1,2})[日號]?/);
  if (dm) {
    date = `${dm[1] ?? ''}|${pad(Number(dm[2]))}-${pad(Number(dm[3]))}`;
    rest = rest.replace(dm[0], ' ').trim();
  } else if (/昨天/.test(rest)) {
    date = 'yesterday';
    rest = rest.replace('昨天', ' ').trim();
  }
  const vm = rest.match(/(\d+(?:\.\d+)?)\s*(?:kg|公斤)?/i);
  const value = vm ? vm[1] : rest.replace(/^[了啦囉，,]+/, '').trim();
  if (item === '體重' && !vm) return null;
  return { kind: 'careAdd', item, value: item === '體重' ? value : value.slice(0, 20), date };
}

export interface Weather {
  date: string;
  max: number;
  min: number;
  rain: number | null;
}

export function parseWeather(json: unknown): Weather[] {
  const d = (json as { daily?: Record<string, unknown[]> })?.daily;
  if (!d || !Array.isArray(d.time)) return [];
  return d.time.map((t, i) => ({
    date: s(t),
    max: Number(d.temperature_2m_max?.[i]),
    min: Number(d.temperature_2m_min?.[i]),
    rain: d.precipitation_probability_max?.[i] == null ? null : Number(d.precipitation_probability_max[i]),
  }));
}

export function weatherLine(w: Weather): string {
  const temp = `${Math.round(w.min)}–${Math.round(w.max)}°C`;
  const rain = w.rain == null ? '' : `，降雨機率 ${Math.round(w.rain)}%`;
  return `${temp}${rain}${w.rain != null && w.rain >= RAIN_UMBRELLA ? '，記得帶傘' : ''}`;
}

export interface DayInfo {
  date: string;
  isHoliday: boolean;
  description: string;
}

export function parseHolidays(json: unknown): DayInfo[] {
  if (!Array.isArray(json)) return [];
  return json
    .map((o) => {
      const r = o as { date?: unknown; isHoliday?: unknown; description?: unknown };
      const d = s(r.date);
      return /^\d{8}$/.test(d) ? { date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`, isHoliday: r.isHoliday === true, description: s(r.description) } : null;
    })
    .filter((x): x is DayInfo => !!x);
}

/** 這天是放假（有名字的）還是補班；平常日、普通週末 → null。 */
export function dayNote(d: DayInfo | undefined): string | null {
  if (!d) return null;
  const wd = weekdayOf(d.date);
  if (!d.isHoliday && (wd === 0 || wd === 6)) return '補班';
  if (d.isHoliday && wd !== 0 && wd !== 6) return `放假${d.description ? `（${d.description}）` : ''}`;
  if (d.isHoliday && d.description) return d.description;
  return null;
}

export interface PearlDailyOptions {
  sheets: DailySheets;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface PearlDailyStats {
  careAdded: number;
  weatherOk: number;
  weatherErrors: number;
  holidayErrors: number;
  lastError: string | null;
}

export class PearlDaily {
  private readonly now: () => number;
  private readonly fetchImpl: typeof fetch;
  private tab: Promise<void> | null = null;
  private weather: { at: number; days: Weather[] } | null = null;
  private holidays = new Map<number, { at: number; days: DayInfo[] }>();
  readonly stats: PearlDailyStats = { careAdded: 0, weatherOk: 0, weatherErrors: 0, holidayErrors: 0, lastError: null };

  constructor(private readonly opts: PearlDailyOptions) {
    this.now = opts.now ?? Date.now;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private ensureTab(): Promise<void> {
    this.tab ??= (async (): Promise<void> => {
      if ((await this.opts.sheets.listTabs()).some((t) => t.title === CARE_TAB)) return;
      await this.opts.sheets.addTab(CARE_TAB, { frozenRows: 1, columns: CARE_HEADER.length });
      await this.opts.sheets.updateValues(a1Range(CARE_TAB, 'A1:E1'), [CARE_HEADER]);
    })().catch((err: unknown) => {
      this.tab = null;
      throw err;
    });
    return this.tab;
  }

  private async getJson(url: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const r = await this.fetchImpl(url, { signal: controller.signal });
      if (!r.ok) throw new Error(`http-${r.status}`);
      return await r.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async weatherFor(date: string): Promise<Weather | null> {
    try {
      if (!this.weather || this.now() - this.weather.at > 60 * 60_000) {
        this.weather = { at: this.now(), days: parseWeather(await this.getJson(WEATHER_URL)) };
        this.stats.weatherOk++;
      }
      return this.weather.days.find((w) => w.date === date && Number.isFinite(w.max)) ?? null;
    } catch (err) {
      this.stats.weatherErrors++;
      this.stats.lastError = `weather-${err instanceof Error ? err.message || err.name : 'error'}`;
      return null;
    }
  }

  async holidaysOf(year: number): Promise<DayInfo[]> {
    const hit = this.holidays.get(year);
    if (hit && this.now() - hit.at < 24 * 3600_000) return hit.days;
    try {
      const days = parseHolidays(await this.getJson(HOLIDAY_URL(year)));
      this.holidays.set(year, { at: this.now(), days });
      return days;
    } catch (err) {
      this.stats.holidayErrors++;
      this.stats.lastError = `holiday-${err instanceof Error ? err.message || err.name : 'error'}`;
      return hit?.days ?? [];
    }
  }

  private async dayInfo(date: string): Promise<DayInfo | undefined> {
    return (await this.holidaysOf(Number(date.slice(0, 4)))).find((d) => d.date === date);
  }

  private async listHolidays(): Promise<string> {
    const today = tpeDate(this.now());
    const end = addDays(today, 60);
    const years = [...new Set([Number(today.slice(0, 4)), Number(end.slice(0, 4))])];
    const days = (await Promise.all(years.map((y) => this.holidaysOf(y)))).flat().filter((d) => d.date >= today && d.date <= end);
    if (!days.length) return '假日資料暫時抓不到。';
    const lines: string[] = [];
    // 連在一起的放假日（含週末）只要中間有一天有名字就列成一段。
    let run: DayInfo[] = [];
    const flush = (): void => {
      const named = run.filter((d) => d.description);
      if (named.length) {
        const names = [...new Set(named.map((d) => d.description))].join('、');
        lines.push(`- ${shortDate(run[0].date)}${run.length > 1 ? `–${shortDate(run[run.length - 1].date)}` : ''} 放假 ${run.length} 天：${names}`);
      }
      run = [];
    };
    for (const d of days) {
      if (d.isHoliday) run.push(d);
      else {
        flush();
        if (dayNote(d) === '補班') lines.push(`- ${shortDate(d.date)} 補班`);
      }
    }
    flush();
    return lines.length ? ['60 天內的假日：', ...lines].join('\n') : '60 天內沒有連假或補班。';
  }

  // ── 珍珠 ──

  private async intervals(): Promise<Record<string, number | null>> {
    const out = { ...CARE_INTERVALS };
    try {
      const rows = await this.opts.sheets.readValues(a1Range(CARE_CONFIG_TAB, 'A1:B50'));
      const raw = rows.find((r) => s(r[0]).trim() === 'pet_care_intervals');
      for (const part of s(raw?.[1]).split(/[,，、]/)) {
        const m = part.trim().match(/^(\S+?)\s*=\s*(\d+)$/);
        if (m && m[1] in out) out[m[1]] = Number(m[2]);
      }
    } catch {
      /* 用預設 */
    }
    return out;
  }

  private async careRows(): Promise<Array<{ date: string; item: string; value: string }>> {
    await this.ensureTab();
    const rows = await this.opts.sheets.readValues(a1Range(CARE_TAB, 'A2:C'));
    return rows.map((r) => ({ date: s(r[0]).replace(/\//g, '-'), item: s(r[1]), value: s(r[2]) })).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.item);
  }

  private async careAdd(cmd: Extract<DailyCommand, { kind: 'careAdd' }>, who: string, at: number): Promise<string> {
    const today = tpeDate(at);
    let date = today;
    if (cmd.date === 'yesterday') date = addDays(today, -1);
    else if (cmd.date) {
      const [y, mmdd] = cmd.date.split('|');
      date = `${y || today.slice(0, 4)}-${mmdd}`;
      if (!y && date > today) date = `${Number(today.slice(0, 4)) - 1}-${mmdd}`;
    }
    await this.ensureTab();
    await this.opts.sheets.appendValues(a1Range(CARE_TAB, 'A1:E1'), [[date, cmd.item, cmd.value, who, formatTaipeiTime(at)]]);
    this.stats.careAdded++;
    const iv = (await this.intervals())[cmd.item];
    const next = iv ? `，下次 ${md(addDays(date, iv))}` : '';
    return `記下了：珍珠 ${md(date)} ${cmd.item}${cmd.item === '體重' ? ` ${cmd.value} kg` : ''}${next}`;
  }

  private async careShow(): Promise<string> {
    const rows = await this.careRows();
    if (!rows.length) return '珍珠還沒有紀錄。例：珍珠 驅蟲、珍珠 體重 4.2';
    const iv = await this.intervals();
    const last = new Map<string, { date: string; value: string }>();
    for (const r of rows) {
      const prev = last.get(r.item);
      if (!prev || r.date >= prev.date) last.set(r.item, { date: r.date, value: r.value });
    }
    const today = tpeDate(this.now());
    const lines = ['珍珠：'];
    for (const [item, v] of last) {
      if (item === '體重') {
        lines.push(`- 體重 ${v.value} kg（${md(v.date)}）`);
        continue;
      }
      const n = iv[item];
      const due = n ? addDays(v.date, n) : null;
      lines.push(`- ${item}：上次 ${md(v.date)}${due ? (due <= today ? '，該做了' : `，下次 ${md(due)}`) : ''}`);
    }
    return lines.join('\n');
  }

  private async careDue(today: string): Promise<string[]> {
    const rows = await this.careRows();
    const iv = await this.intervals();
    const last = new Map<string, string>();
    for (const r of rows) if (!last.has(r.item) || r.date > last.get(r.item)!) last.set(r.item, r.date);
    const out: string[] = [];
    for (const [item, date] of last) {
      const n = iv[item];
      if (n && addDays(date, n) <= today) out.push(`- ${item}該做了（上次 ${md(date)}）`);
    }
    return out;
  }

  // ── 摘要 ──

  /** 早安（今天）或晚上（明天）摘要要加的行；抓不到的就略過。 */
  async digestLines(kind: 'daily' | 'evening', date: string): Promise<string[]> {
    const out: string[] = [];
    const label = kind === 'daily' ? '今天' : '明天';
    const note = dayNote(await this.dayInfo(date).catch(() => undefined));
    if (note) out.push('', `[${note === '補班' ? '補班' : '假日'}] ${label}${note === '補班' ? '要補班' : note}`);
    const w = await this.weatherFor(date);
    if (w) out.push('', `[天氣] ${label}台北 ${weatherLine(w)}`);
    if (kind === 'daily') {
      try {
        const due = await this.careDue(date);
        if (due.length) out.push('', '[珍珠]', '', ...due);
      } catch (err) {
        this.stats.lastError = err instanceof Error ? err.name : 'error';
      }
    }
    return out;
  }

  // ── 指令 ──

  async handle(cmd: DailyCommand, who: string, at: number): Promise<string> {
    try {
      switch (cmd.kind) {
        case 'careAdd':
          return await this.careAdd(cmd, who, at);
        case 'careShow':
          return await this.careShow();
        case 'holidays':
          return await this.listHolidays();
      }
    } catch (err) {
      this.stats.lastError = err instanceof Error ? err.name : 'error';
      console.error(`[pearl daily] failed (${this.stats.lastError})`);
      return '剛剛沒寫進試算表，等一下再試一次。';
    }
    return '';
  }

  snapshot(): PearlDailyStats {
    return { ...this.stats };
  }
}
