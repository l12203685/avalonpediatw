/**
 * 珍珠生活小工具（2026-12-22）— 全部用規則和試算表，不呼叫任何 AI。
 *
 *   購物清單  「買 貓砂、牛奶」加進清單；「買了 貓砂」或「買了 3」勾掉；「購物清單」列出。
 *             常買的東西超過平常間隔沒買，早安摘要會提一句。
 *   取貨清單  「取貨 全家 洗衣精」加進清單；「拿了 2」或「拿了 洗衣精」勾掉；「取貨清單」列出。
 *             晚上 22:30 的明天行程確認會附上還沒拿的件數。
 *   出門到家  群組裡短短一句「下班了」「到家了」「出門了」自動記下；「/在哪」或「狀態」看成員最後一次說的。
 *   吃過      「吃過 店名」記下；30 天內 /吃什麼 不會抽到它。
 *
 * 資料放同步試算表：「清單」「狀態」「吃過紀錄」「在家狀態」分頁。紀錄只印步驟和錯誤代碼，不印內容。
 *
 * 在家狀態（2026-12-22）：每人固定一列（人、狀態、更新時間），狀態變了才改。
 *   到家 → 在家；出門、上班、下班、在路上這類 → 外出；分不出人或狀態 → 不明。
 *   這一頁只在私人試算表裡；狀態頁和紀錄都不帶它的內容。
 */
import { a1Range, type CellValue } from '../digest/sheets';
import { formatTaipeiTime } from '../../practice/PracticeReportWriter';
import { addDays } from './calendar';
import { pearlMembers } from './settings';
import type { HomeStatusFile } from './homefile';

export const LIST_TAB = '清單';
export const LIST_HEADER = ['編號', '清單', '內容', '狀態', '誰加的', '加入時間(+08)', '完成時間(+08)', '來源'];
export const STATUS_TAB = '狀態';
export const STATUS_HEADER = ['時間(+08)', '誰', '狀態', '來源'];
export const HOME_TAB = '在家狀態';
export const HOME_HEADER = ['人', '狀態', '更新時間(+08)'];
export const HOME_IN = '在家';
export const HOME_OUT = '外出';
export const UNKNOWN = '不明';
export const EATEN_TAB = '吃過紀錄';
export const EATEN_HEADER = ['日期', '店名', '誰', '來源'];
export const SHOP = '購物';
export const PICKUP = '取貨';
export const PACK = '行李';
const OPEN = '待';
const DONE = '完成';
export const EATEN_DAYS = 30;
const TPE_OFFSET_MS = 8 * 3600_000;

export interface ExtrasSheets {
  listTabs(): Promise<Array<{ title: string }>>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
}

export interface ExtrasMessage {
  platform: 'LINE' | 'DC';
  text: string;
  speaker: string;
  /** 成員代號，或 null（認不出來 → 用顯示名稱）。 */
  who: string | null;
  at: number;
  direct?: boolean;
}

export type ExtrasCommand =
  | { kind: 'listAdd'; list: string; items: string[] }
  | { kind: 'listDone'; list: string; keys: string[] }
  | { kind: 'listShow'; list: string }
  | { kind: 'where' }
  | { kind: 'eaten'; name: string };

const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

function tpeDate(ms: number): string {
  return new Date(ms + TPE_OFFSET_MS).toISOString().slice(0, 10);
}

function tpeHm(ms: number): string {
  return new Date(ms + TPE_OFFSET_MS).toISOString().slice(11, 16);
}

/** 「貓砂、牛奶 和 雞蛋」→ ['貓砂','牛奶','雞蛋']。 */
export function splitItems(text: string): string[] {
  return text
    .split(/[、,，;；\n]|\s+和\s+|\s+跟\s+/)
    .map((x) => x.trim().replace(/[。！!]+$/, ''))
    .filter(Boolean)
    .slice(0, 20);
}

/** 一則訊息是不是這一檔的指令；不是 → null。 */
export function parseExtrasCommand(raw: string): ExtrasCommand | null {
  const t = raw.trim().replace(/^／/, '/');
  let m: RegExpMatchArray | null;
  if (/^\/?(?:購物清單|要買的|買什麼清單)$/.test(t)) return { kind: 'listShow', list: SHOP };
  if (/^\/?取貨清單$/.test(t)) return { kind: 'listShow', list: PICKUP };
  if ((m = t.match(/^(?:買了|買好了?|買到了?)[：:\s]+([\s\S]+)$/))) return { kind: 'listDone', list: SHOP, keys: splitItems(m[1]) };
  if ((m = t.match(/^(?:\/買|要買|購物|買)[：:\s]+([\s\S]+)$/))) return { kind: 'listAdd', list: SHOP, items: splitItems(m[1]) };
  if ((m = t.match(/^(?:拿了|取了|領了|拿到了?|取到了?)[：:\s]+([\s\S]+)$/))) return { kind: 'listDone', list: PICKUP, keys: splitItems(m[1]) };
  if ((m = t.match(/^\/?取貨[：:\s]+([\s\S]+)$/))) return { kind: 'listAdd', list: PICKUP, items: [m[1].trim()] };
  if (/^\/?行李清單$/.test(t)) return { kind: 'listShow', list: PACK };
  if ((m = t.match(/^(?:帶了|帶好了?|裝了)[：:\s]+([\s\S]+)$/))) return { kind: 'listDone', list: PACK, keys: splitItems(m[1]) };
  if ((m = t.match(/^\/?行李[：:\s]+([\s\S]+)$/))) return { kind: 'listAdd', list: PACK, items: splitItems(m[1]) };
  if (/^(?:\/在哪|\/狀態|狀態)$/.test(t)) return { kind: 'where' };
  if ((m = t.match(/^\/?吃過[：:\s]+([\s\S]{1,40})$/))) return { kind: 'eaten', name: m[1].trim() };
  return null;
}

/** 群組裡一句短短的「下班了」「到家囉」→ 狀態；不是 → null。 */
export function detectStatus(raw: string): string | null {
  const t = raw.trim();
  if ([...t].length > 12) return null;
  const m = t.match(/^(?:我)?(?:已經|剛)?(到家|出門|上班|下班|到公司|到球場|到教室|在路上|快到|上車|下車|起床|出發)(?:了|囉|啦|嘍|喔)?[!！~～。.]*$/);
  return m ? m[1] : null;
}

/** 偵測到的狀態 → 在家／外出／不明。只有「到家」算在家；還在路上的都算外出。 */
export function homeState(status: string): string {
  if (status === '到家') return HOME_IN;
  if (/^(?:出門|上班|下班|到公司|到球場|到教室|在路上|快到|上車|下車|出發)$/.test(status)) return HOME_OUT;
  return UNKNOWN;
}

/** 成員代號 → 名字；認不出來 → 不明。 */
export function homePerson(who: string | null): string {
  const m = pearlMembers();
  if (m && who === m.owner.code) return m.owner.name;
  if (m && who === m.partner.code) return m.partner.name;
  return UNKNOWN;
}

interface ListRow {
  row: number;
  id: number;
  list: string;
  text: string;
  status: string;
  by: string;
  addedAt: string;
  doneAt: string;
}

/** 名字比對用：去掉空白和數量詞。 */
function norm(x: string): string {
  return x.replace(/\s+/g, '').replace(/^\d+(?:包|罐|瓶|盒|袋|個|顆|條|箱|份)?/, '').toLowerCase();
}

export interface PearlExtrasOptions {
  sheets: ExtrasSheets;
  /** 在家狀態有變時，也覆寫站長 Drive 裡的小狀態檔（沒設就不寫）。 */
  homeFile?: HomeStatusFile | null;
  now?: () => number;
}

export interface PearlExtrasStats {
  commands: number;
  listAdded: number;
  listDone: number;
  statuses: number;
  eaten: number;
  lastError: string | null;
  /** 在家狀態檔：開機測試結果、寫入次數、錯誤代碼（不含內容）。 */
  homeFile?: { probe: string | null; writes: number; lastError: string | null } | null;
}

export class PearlExtras {
  private readonly now: () => number;
  private chain: Promise<unknown> = Promise.resolve();
  private tabs: Promise<void> | null = null;
  private lastStatus = new Map<string, { at: number; status: string }>();
  private statusLoaded = false;
  readonly stats: PearlExtrasStats = { commands: 0, listAdded: 0, listDone: 0, statuses: 0, eaten: 0, lastError: null };

  constructor(private readonly opts: PearlExtrasOptions) {
    this.now = opts.now ?? Date.now;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private ensureTabs(): Promise<void> {
    this.tabs ??= (async (): Promise<void> => {
      const have = (await this.opts.sheets.listTabs()).map((t) => t.title);
      for (const [title, header] of [
        [LIST_TAB, LIST_HEADER],
        [STATUS_TAB, STATUS_HEADER],
        [EATEN_TAB, EATEN_HEADER],
        [HOME_TAB, HOME_HEADER],
      ] as Array<[string, string[]]>) {
        if (have.includes(title)) continue;
        await this.opts.sheets.addTab(title, { frozenRows: 1, columns: header.length });
        await this.opts.sheets.updateValues(a1Range(title, `A1:${String.fromCharCode(64 + header.length)}1`), [header]);
      }
    })().catch((err: unknown) => {
      this.tabs = null;
      throw err;
    });
    return this.tabs;
  }

  // ── 清單 ──

  async readList(): Promise<ListRow[]> {
    await this.ensureTabs();
    const rows = await this.opts.sheets.readValues(a1Range(LIST_TAB, 'A2:H'));
    const out: ListRow[] = [];
    rows.forEach((r, i) => {
      const id = Number(s(r[0]));
      if (!Number.isFinite(id) || id <= 0) return;
      out.push({ row: i + 2, id, list: s(r[1]), text: s(r[2]), status: s(r[3]) || OPEN, by: s(r[4]), addedAt: s(r[5]), doneAt: s(r[6]) });
    });
    return out;
  }

  private async listAdd(list: string, items: string[], msg: ExtrasMessage): Promise<string> {
    if (!items.length) return list === SHOP ? '要買什麼？例：買 貓砂、牛奶' : list === PACK ? '要帶什麼？例：行李 護照、充電器' : '要取什麼？例：取貨 全家 洗衣精';
    return this.serial(async () => {
      const all = await this.readList();
      let id = all.reduce((mx, r) => Math.max(mx, r.id), 0);
      const openKeys = new Set(all.filter((r) => r.list === list && r.status === OPEN).map((r) => norm(r.text)));
      const rows: CellValue[][] = [];
      const added: string[] = [];
      const dup: string[] = [];
      for (const it of items) {
        if (openKeys.has(norm(it))) {
          dup.push(it);
          continue;
        }
        openKeys.add(norm(it));
        id++;
        rows.push([id, list, it, OPEN, msg.who ?? msg.speaker, formatTaipeiTime(msg.at), '', msg.platform]);
        added.push(`#${id} ${it}`);
      }
      if (rows.length) await this.opts.sheets.appendValues(a1Range(LIST_TAB, 'A1:H1'), rows);
      this.stats.listAdded += rows.length;
      const parts: string[] = [];
      if (added.length) parts.push(`加進${list}清單：${added.join('、')}`);
      if (dup.length) parts.push(`本來就在清單上：${dup.join('、')}`);
      return parts.join('\n');
    });
  }

  private async listDone(list: string, keys: string[], msg: ExtrasMessage): Promise<string> {
    return this.serial(async () => {
      const all = await this.readList();
      const open = all.filter((r) => r.list === list && r.status === OPEN);
      const doneAt = formatTaipeiTime(this.now());
      const done: string[] = [];
      const extra: CellValue[][] = [];
      let id = all.reduce((mx, r) => Math.max(mx, r.id), 0);
      const used = new Set<number>();
      for (const k of keys) {
        const num = k.match(/^[#＃]?(\d+)$/);
        const hits = num
          ? open.filter((r) => r.id === Number(num[1]))
          : open.filter((r) => norm(r.text) === norm(k) || norm(r.text).includes(norm(k)) || norm(k).includes(norm(r.text)));
        const hit = hits.find((r) => !used.has(r.id));
        if (hit) {
          used.add(hit.id);
          await this.opts.sheets.updateValues(a1Range(LIST_TAB, `D${hit.row}`), [[DONE]]);
          await this.opts.sheets.updateValues(a1Range(LIST_TAB, `G${hit.row}`), [[doneAt]]);
          done.push(hit.text);
        } else if (!num && list === SHOP) {
          // 沒在清單上也記一筆「買過」，之後才算得出多久買一次。
          id++;
          extra.push([id, list, k, DONE, msg.who ?? msg.speaker, doneAt, doneAt, msg.platform]);
          done.push(k);
        }
      }
      if (extra.length) await this.opts.sheets.appendValues(a1Range(LIST_TAB, 'A1:H1'), extra);
      this.stats.listDone += done.length;
      const left = open.length - used.size;
      if (!done.length) return `${list}清單上找不到：${keys.join('、')}`;
      return `${list === SHOP ? '買好了' : list === PACK ? '帶好了' : '拿到了'}：${done.join('、')}${left ? `（還有 ${left} 件）` : '（清單清空了）'}`;
    });
  }

  private async listShow(list: string): Promise<string> {
    const open = (await this.readList()).filter((r) => r.list === list && r.status === OPEN);
    if (!open.length) return `${list}清單是空的。`;
    return [`${list}清單（${open.length} 件）：`, ...open.map((r) => `#${r.id} ${r.text}`)].join('\n');
  }

  /** 常買的東西（買過 3 次以上）超過平常間隔沒買、也不在清單上 → 最多 3 件。 */
  async restockHints(today: string): Promise<string[]> {
    const all = await this.readList();
    const open = new Set(all.filter((r) => r.list === SHOP && r.status === OPEN).map((r) => norm(r.text)));
    const byItem = new Map<string, { name: string; dates: string[] }>();
    for (const r of all) {
      if (r.list !== SHOP || r.status !== DONE || !r.doneAt) continue;
      const k = norm(r.text);
      const e = byItem.get(k) ?? { name: r.text, dates: [] };
      e.dates.push(r.doneAt.slice(0, 10).replace(/\//g, '-'));
      byItem.set(k, e);
    }
    const days = (a: string, b: string): number => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
    const hints: Array<{ name: string; over: number }> = [];
    for (const [k, e] of byItem) {
      if (open.has(k) || e.dates.length < 3) continue;
      const ds = [...new Set(e.dates)].sort();
      if (ds.length < 3) continue;
      const gaps = ds.slice(1).map((d, i) => days(ds[i], d)).sort((a, b) => a - b);
      const median = gaps[Math.floor(gaps.length / 2)];
      const since = days(ds[ds.length - 1], today);
      const limit = Math.max(Math.round(median * 1.5), median + 3);
      if (median > 0 && since > limit) hints.push({ name: e.name, over: since - median });
    }
    return hints
      .sort((a, b) => b.over - a.over)
      .slice(0, 3)
      .map((h) => h.name);
  }

  /** 摘要用：早上（補貨提醒）、晚上（購物、取貨還剩幾件）。 */
  async digestLines(kind: 'daily' | 'evening', today: string): Promise<string[]> {
    try {
      if (kind === 'daily') {
        const hints = await this.restockHints(today);
        return hints.length ? ['', '[可能要補]', '', ...hints.map((h) => `- ${h}`)] : [];
      }
      const all = await this.readList();
      const shop = all.filter((r) => r.list === SHOP && r.status === OPEN);
      const pick = all.filter((r) => r.list === PICKUP && r.status === OPEN);
      const out: string[] = [];
      if (pick.length) out.push('', `[取貨] 還有 ${pick.length} 件沒拿`, '', ...pick.slice(0, 8).map((r) => `- #${r.id} ${r.text}`));
      if (shop.length) out.push('', `[購物] ${shop.length} 件：${shop.slice(0, 8).map((r) => r.text).join('、')}`);
      return out;
    } catch (err) {
      this.stats.lastError = err instanceof Error ? err.name : 'error';
      return [];
    }
  }

  // ── 狀態 ──

  private async loadStatus(): Promise<void> {
    if (this.statusLoaded) return;
    await this.ensureTabs();
    const rows = await this.opts.sheets.readValues(a1Range(STATUS_TAB, 'A2:C'));
    for (const r of rows.slice(-200)) {
      const at = Date.parse(`${s(r[0]).replace(' ', 'T')}+08:00`);
      if (Number.isFinite(at)) this.lastStatus.set(s(r[1]), { at, status: s(r[2]) });
    }
    this.statusLoaded = true;
  }

  async recordStatus(status: string, msg: ExtrasMessage): Promise<void> {
    await this.loadStatus();
    const who = msg.who ?? msg.speaker;
    this.lastStatus.set(who, { at: msg.at, status });
    await this.opts.sheets.appendValues(a1Range(STATUS_TAB, 'A1:D1'), [[formatTaipeiTime(msg.at), who, status, msg.platform]]);
    this.stats.statuses++;
    await this.updateHome(homePerson(msg.who), homeState(status), msg.at);
  }

  /** 在家狀態：每人一列，狀態變了才改那一列；沒有這個人就加一列。 */
  async updateHome(person: string, state: string, at: number): Promise<void> {
    await this.ensureTabs();
    const rows = await this.opts.sheets.readValues(a1Range(HOME_TAB, 'A2:C'));
    const i = rows.findIndex((r) => s(r[0]) === person);
    const line: CellValue[] = [person, state, formatTaipeiTime(at)];
    if (i < 0) {
      await this.opts.sheets.appendValues(a1Range(HOME_TAB, 'A1:C1'), [line]);
      rows.push(line);
    } else {
      if (s(rows[i][1]) === state) return;
      await this.opts.sheets.updateValues(a1Range(HOME_TAB, `A${i + 2}:C${i + 2}`), [line]);
      rows[i] = line;
    }
    if (this.opts.homeFile) await this.opts.homeFile.write(rows, formatTaipeiTime(at));
  }

  /** 開機後寫一次狀態檔（確認寫得進去）。結果只記在狀態頁：ok / skipped / 錯誤代碼。 */
  async probeHomeFile(): Promise<string> {
    const f = this.opts.homeFile;
    if (!f) return 'skipped';
    let rows: unknown[][] = [];
    try {
      await this.ensureTabs();
      rows = await this.opts.sheets.readValues(a1Range(HOME_TAB, 'A2:C'));
    } catch {
      // 讀不到分頁就寫全部「不明」
    }
    const r = await f.write(rows, formatTaipeiTime(this.now()), true);
    f.stats.probe = r;
    return r;
  }

  private async where(): Promise<string> {
    await this.loadStatus();
    if (!this.lastStatus.size) return '還沒有人說過到家、出門、下班。';
    const today = tpeDate(this.now());
    const lines = [...this.lastStatus.entries()]
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, 4)
      .map(([who, v]) => {
        const d = tpeDate(v.at);
        const when = d === today ? tpeHm(v.at) : d === addDays(today, -1) ? `昨天 ${tpeHm(v.at)}` : `${d.slice(5).replace('-', '/')} ${tpeHm(v.at)}`;
        return `${who}：${when} ${v.status}`;
      });
    return lines.join('\n');
  }

  // ── 吃過 ──

  private async eaten(name: string, msg: ExtrasMessage): Promise<string> {
    await this.ensureTabs();
    await this.opts.sheets.appendValues(a1Range(EATEN_TAB, 'A1:D1'), [[tpeDate(msg.at), name, msg.who ?? msg.speaker, msg.platform]]);
    this.stats.eaten++;
    return `記下了：${name}，${EATEN_DAYS} 天內 /吃什麼 不會抽到它。`;
  }

  /** 最近 days 天吃過的店名（比對用，已正規化）。 */
  async recentEaten(days = EATEN_DAYS): Promise<string[]> {
    try {
      await this.ensureTabs();
      const since = addDays(tpeDate(this.now()), -days);
      const rows = await this.opts.sheets.readValues(a1Range(EATEN_TAB, 'A2:B'));
      return rows.filter((r) => s(r[0]).replace(/\//g, '-') >= since && s(r[1])).map((r) => norm(s(r[1])));
    } catch {
      return [];
    }
  }

  static matchesEaten(name: string, eaten: string[]): boolean {
    const n = norm(name);
    return eaten.some((e) => e && (n === e || n.includes(e) || (e.length >= 2 && e.includes(n))));
  }

  // ── 進來的訊息 ──

  /** 指令 → 回覆文字；不是指令 → null（順便偵測「下班了」這類狀態，不回話）。不丟錯。 */
  async handle(msg: ExtrasMessage): Promise<string | null> {
    const cmd = parseExtrasCommand(msg.text);
    try {
      if (!cmd) {
        const st = detectStatus(msg.text);
        if (st) await this.recordStatus(st, msg);
        return null;
      }
      this.stats.commands++;
      switch (cmd.kind) {
        case 'listAdd':
          return await this.listAdd(cmd.list, cmd.items, msg);
        case 'listDone':
          return await this.listDone(cmd.list, cmd.keys, msg);
        case 'listShow':
          return await this.listShow(cmd.list);
        case 'where':
          return await this.where();
        case 'eaten':
          return await this.eaten(cmd.name, msg);
      }
    } catch (err) {
      this.stats.lastError = err instanceof Error ? err.name : 'error';
      console.error(`[pearl extras] failed (${this.stats.lastError})`);
      return cmd ? '剛剛沒寫進試算表，等一下再試一次。' : null;
    }
    return null;
  }

  snapshot(): PearlExtrasStats {
    return { ...this.stats, homeFile: this.opts.homeFile ? this.opts.homeFile.snapshot() : null };
  }
}
