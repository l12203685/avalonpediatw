/**
 * 珍珠公車到站（2026-12-22）— 臺北市公車動態開放資料，不用金鑰、不呼叫 AI。
 *
 *   /公車 226 中山國小     兩個方向在那一站的預估到站
 *   /公車 226              用「語音設定」bus_default_stops 設的站（例：226=中山國小, 72=民權西路站）
 *   公車到站 226 中山國小   同上（不加斜線的寫法）
 *
 * 資料：tcgbusfs.blob.core.windows.net/blobbus 的 GetRoute.gz、GetStop.gz（每天換一次快取）和
 * GetEstimateTime.gz（每次問就抓，臺北市每 20 秒左右更新）。欄位名稱大小寫不一，讀的時候不分大小寫。
 * 只有臺北市的路線；新北市路線查不到時會說找不到。紀錄只印錯誤代碼。
 */
import { gunzipSync } from 'zlib';
import { a1Range } from '../digest/sheets';

export const BUS_BASE = 'https://tcgbusfs.blob.core.windows.net/blobbus';
export const BUS_CONFIG_TAB = '語音設定';
const DAY_MS = 24 * 3600_000;

export type BusCommand = { kind: 'bus'; route: string; stop: string };

export function parseBusCommand(raw: string): BusCommand | null {
  const t = raw.trim().replace(/^／/, '/');
  const m = t.match(/^(?:\/公車|公車到站)[：:\s]*(\S{1,12})(?:\s+([\s\S]{1,20}))?$/);
  if (!m) return null;
  return { kind: 'bus', route: m[1].trim(), stop: (m[2] ?? '').trim() };
}

const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** 不分大小寫取欄位。 */
export function field(o: Record<string, unknown>, ...names: string[]): string {
  for (const n of names) {
    for (const k of Object.keys(o)) if (k.toLowerCase() === n.toLowerCase()) return s(o[k]);
  }
  return '';
}

export function busInfo(json: unknown): Array<Record<string, unknown>> {
  const o = json as Record<string, unknown>;
  const key = o && typeof o === 'object' ? Object.keys(o).find((k) => k.toLowerCase() === 'businfo') : undefined;
  const arr = key ? o[key] : Array.isArray(json) ? json : [];
  return Array.isArray(arr) ? (arr as Array<Record<string, unknown>>) : [];
}

/** 秒數或代碼 → 給人看的字。 */
export function etaText(v: string): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '沒有資料';
  if (n === -1) return '尚未發車';
  if (n === -2) return '交管不停靠';
  if (n === -3) return '末班已過';
  if (n === -4) return '今日不營運';
  if (n < 0) return '沒有資料';
  if (n < 60) return '進站中';
  return `${Math.floor(n / 60)} 分`;
}

interface Route {
  id: string;
  name: string;
  from: string;
  to: string;
}

interface Stop {
  id: string;
  routeId: string;
  name: string;
  goBack: string;
  seq: number;
}

export interface BusSheets {
  readValues(range: string): Promise<unknown[][]>;
}

export interface PearlBusOptions {
  sheets: BusSheets;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface PearlBusStats {
  queries: number;
  /** 開機檢查載到的路線、站牌筆數（0 = 欄位或網址不對）。 */
  routes: number | null;
  stops: number | null;
  lastError: string | null;
}

export class PearlBus {
  private readonly now: () => number;
  private readonly fetchImpl: typeof fetch;
  private static: { at: number; routes: Route[]; stops: Stop[] } | null = null;
  readonly stats: PearlBusStats = { queries: 0, routes: null, stops: null, lastError: null };

  constructor(private readonly opts: PearlBusOptions) {
    this.now = opts.now ?? Date.now;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async getGz(name: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const r = await this.fetchImpl(`${BUS_BASE}/${name}`, { signal: controller.signal });
      if (!r.ok) throw new Error(`http-${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      const text = (buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf) : buf).toString('utf-8').replace(/^\uFEFF/, '');
      return JSON.parse(text);
    } finally {
      clearTimeout(timer);
    }
  }

  private async staticData(): Promise<{ routes: Route[]; stops: Stop[] }> {
    if (this.static && this.now() - this.static.at < DAY_MS) return this.static;
    const [r, st] = await Promise.all([this.getGz('GetRoute.gz'), this.getGz('GetStop.gz')]);
    const routes = busInfo(r).map((o) => ({
      id: field(o, 'Id', 'RouteID'),
      name: field(o, 'nameZh', 'RouteNameZh'),
      from: field(o, 'departureZh'),
      to: field(o, 'destinationZh'),
    }));
    const stops = busInfo(st).map((o) => ({
      id: field(o, 'Id', 'StopID'),
      routeId: field(o, 'routeId', 'RouteID'),
      name: field(o, 'nameZh', 'StopName'),
      goBack: field(o, 'goBack', 'GoBack'),
      seq: Number(field(o, 'seqNo', 'StopSequence')) || 0,
    }));
    this.static = { at: this.now(), routes, stops };
    this.stats.routes = routes.filter((r) => r.id && r.name).length;
    this.stats.stops = stops.filter((x) => x.id && x.name).length;
    return this.static;
  }

  /** 開機後載一次路線和站牌，筆數放進狀態頁。不丟錯。 */
  async probe(): Promise<void> {
    try {
      await this.staticData();
    } catch (err) {
      this.stats.lastError = err instanceof Error ? err.message || err.name : 'error';
    }
  }

  private async defaultStop(route: string): Promise<string> {
    try {
      const rows = await this.opts.sheets.readValues(a1Range(BUS_CONFIG_TAB, 'A1:B50'));
      const raw = s(rows.find((r) => s(r[0]).trim() === 'bus_default_stops')?.[1]);
      for (const part of raw.split(/[,，、]/)) {
        const m = part.trim().match(/^(\S+?)\s*=\s*(.+)$/);
        if (m && m[1] === route) return m[2].trim();
      }
    } catch {
      /* 沒設 */
    }
    return '';
  }

  async query(route: string, stopWord: string): Promise<string> {
    this.stats.queries++;
    const stopName = stopWord || (await this.defaultStop(route));
    if (!stopName) return `要哪一站？例：/公車 ${route} 中山國小`;
    try {
      const { routes, stops } = await this.staticData();
      const rs = routes.filter((r) => r.name === route);
      if (!rs.length) return `找不到 ${route}（只查得到臺北市公車）。`;
      const ids = new Set(rs.map((r) => r.id));
      const key = stopName.replace(/站$/, '');
      const hits = stops.filter((st) => ids.has(st.routeId) && st.name.replace(/站$/, '').includes(key));
      if (!hits.length) return `${route} 沒有「${stopName}」這一站。`;
      const est = busInfo(await this.getGz('GetEstimateTime.gz'));
      const byStop = new Map<string, string>();
      for (const o of est) {
        if (ids.has(field(o, 'RouteID', 'RouteId'))) byStop.set(`${field(o, 'StopID', 'StopId')}|${field(o, 'GoBack')}`, field(o, 'EstimateTime'));
      }
      const lines: string[] = [];
      const seen = new Set<string>();
      for (const st of hits.sort((a, b) => a.goBack.localeCompare(b.goBack))) {
        const k = `${st.goBack}|${st.name}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const r = rs.find((x) => x.id === st.routeId);
        const toward = r ? (st.goBack === '1' ? r.from : r.to) : '';
        const eta = byStop.get(`${st.id}|${st.goBack}`) ?? byStop.get(`${st.id}|`) ?? '';
        lines.push(`- 往${toward || (st.goBack === '1' ? '返程' : '去程')}：${etaText(eta)}`);
      }
      return [`${route} ${hits[0].name}`, ...lines].join('\n');
    } catch (err) {
      this.stats.lastError = err instanceof Error ? err.message || err.name : 'error';
      console.error(`[pearl bus] failed (${this.stats.lastError})`);
      return '公車資料暫時抓不到，等一下再試。';
    }
  }

  snapshot(): PearlBusStats {
    return { ...this.stats };
  }
}
