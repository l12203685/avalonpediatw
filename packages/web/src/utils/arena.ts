/**
 * AI 擂台（#arena；站長 2026-11-26「提供個人AI的雛形 … 以後就可以是一堆自建AI對戰」）。
 *
 * 排行榜 arena/leaderboard.json 由 .github/workflows/arena-tournament.yml 產生（全配置大賽：1 位風格騎士對 9 位百科、成對對照；全騎士桌）、commit 在 main 的 repo 最上層
 * （不在 packages/ 裡，所以不會觸發網站或伺服器重新部署）；網站在瀏覽器裡直接讀 GitHub 上的那一份。
 * 格式見 packages/server/src/arena/report.ts（`Leaderboard`）。
 */
import { knightDisplayName } from './knightNames';
import { REPO_URL } from '../i18n/collab';

export const LEADERBOARD_URL = 'https://raw.githubusercontent.com/l12203685/avalonpediatw/main/arena/leaderboard.json';
export const BOTS_README_URL = `${REPO_URL}/blob/main/community-bots/README.md`;
export const TEMPLATE_URL = `${REPO_URL}/tree/main/community-bots/_template`;
export const BOTS_FOLDER_URL = `${REPO_URL}/tree/main/community-bots`;
/** 「想做自己的 AI騎士？」：一段話貼給你的 AI，它會帶你做（站長 2026-12-02）。 */
export const JOIN_PROMPT_URL = `${REPO_URL}/blob/main/docs/JOIN_PROMPT.md`;

export interface SideRating { rating: number; low: number; high: number }

export interface ArenaBot {
  rank: number;
  id: string;
  name: string;
  author: string | null;
  source: 'reference' | 'example' | 'house' | 'community' | 'extra';
  title: string | null;
  style: string;
  knobs: string[];
  rating: { overall: SideRating; red: SideRating; blue: SideRating };
  seats: number;
  games: number;
  red: { seats: number; winRate: number };
  blue: { seats: number; winRate: number };
  assassin: { tries: number; hits: number };
  /** 官方 AI騎士 的學習樣本數（站長 2026-11-27；舊的排行榜、其他機器人沒有）。 */
  samples?: ArenaSamples | null;
  /** 全配置大賽：換上這位騎士，他那一邊比全 AI騎士_百科 多贏幾個百分點（舊的排行榜沒有）。 */
  paired?: ArenaPaired;
  /** 全配置大賽：今天抽查幾局、全騎士桌坐了幾次。 */
  today?: { typeA: number; typeB: number };
  /** 附加功能「發言狀態影響行為」開著時的一行說明（沒開、舊的排行榜沒有）。 */
  chatMood?: string | null;
}

/** 勝率差（百分點）與 95% 區間；n = 局數。 */
export interface ArenaPaired {
  n: number; diff: number; low: number; high: number; complete: boolean;
  /** 各角色、各座位（[0] = 1家 … [9] = 0家）：局數、這位騎士的勝率、同一批全換百科的勝率（百分點）。雷達圖用（utils/knightRadar）。 */
  roles?: Record<string, ArenaCell>;
  seats?: ArenaCell[];
}
/** 一個角色或一個座位的成對抽樣：局數與兩邊的勝率（百分點）。 */
export interface ArenaCell { n: number; knight: number; control: number }

/** 涵蓋率（伺服器 fullBoard.ts `CoverageInfo` 的一部分）。 */
export interface ArenaCoverage {
  mode: 'lean' | 'full';
  reference: { games: number; total: number };
  sweep: { complete: number; knights: number; gamesPerKnight: number };
  typeA: { games: number; pct: number };
  typeB: { games: number; pct: number };
}

/** 全騎士桌（10 位都是風格騎士）：勝率、同角色同座位的平均、差（都是百分點）。 */
export interface ArenaAllKnightsRow { rank: number; id: string; name: string; n: number; winRate: number; expected: number; diff: number; low: number; high: number }
export interface ArenaAllKnights { date: string; games: number; rows: ArenaAllKnightsRow[] }

/** 學習樣本數（伺服器 `arena/samples.ts` 的 KnightSamples；只有數字）。bySeat[0] = 1家 … [9] = 0家。 */
export interface ArenaSamples {
  games: number;
  seats: number;
  bySeat: number[];
  byRole: Record<'merlin' | 'percival' | 'loyal' | 'morgana' | 'assassin' | 'mordred' | 'oberon', number>;
  byMissions: { blue3: number; red3: number };
  byResult: { red3: number; merlinKilled: number; blueWin: number };
  decisions?: { propose: number; vote: number; quest: number; lake: number; assassinate: number };
}

export interface KnobCatalogEntry {
  key: string;
  kind: 'number' | 'boolean';
  side: 'good' | 'evil' | 'assassin';
  min?: number;
  max?: number;
  default: number | boolean;
  zh: string;
  en: string;
}

/** 每日大賽的資訊（packages/server/src/arena/report.ts `DailyInfo`；舊的每週排行榜沒有）。 */
export interface ArenaDaily {
  date: string;
  gamesToday: number;
  runsToday: number;
  gamesTotal: number;
}

/** 最近幾天的總分走勢（packages/server/src/arena/daily.ts `Trend`）。 */
export interface ArenaTrend {
  dates: string[];
  ratings: Record<string, (number | null)[]>;
}

export interface ArenaLeaderboard {
  schema: number;
  generatedAt: string;
  games: number;
  sizes: number[];
  bots: ArenaBot[];
  knobCatalog?: KnobCatalogEntry[];
  daily?: ArenaDaily;
  trend?: ArenaTrend;
  coverage?: ArenaCoverage;
  allKnights?: ArenaAllKnights;
}

const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);

function parsePaired(raw: unknown): ArenaPaired | undefined {
  const p = raw as { all?: { n?: unknown; diff?: unknown; low?: unknown; high?: unknown }; complete?: unknown; roles?: unknown; seats?: unknown } | null | undefined;
  if (!p?.all || typeof p.all.diff !== 'number') return undefined;
  const roles = parseCells(p.roles);
  const seats = Array.isArray(p.seats) ? p.seats.map(parseCell) : undefined;
  return {
    n: num(p.all.n), diff: num(p.all.diff), low: num(p.all.low), high: num(p.all.high), complete: p.complete !== false,
    ...(roles ? { roles } : {}),
    ...(seats && seats.every((c): c is ArenaCell => c !== null) ? { seats } : {}),
  };
}

function parseCell(raw: unknown): ArenaCell | null {
  const c = raw as { n?: unknown; knight?: unknown; control?: unknown } | null | undefined;
  if (typeof c?.n !== 'number' || typeof c.knight !== 'number' || typeof c.control !== 'number') return null;
  if (![c.n, c.knight, c.control].every(Number.isFinite)) return null;
  return { n: c.n, knight: c.knight, control: c.control };
}

function parseCells(raw: unknown): Record<string, ArenaCell> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, ArenaCell> = {};
  for (const [k, v] of Object.entries(raw)) {
    const c = parseCell(v);
    if (c) out[k] = c;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseToday(raw: unknown): ArenaBot['today'] {
  const d = raw as { typeA?: { n?: unknown }; typeB?: unknown } | null | undefined;
  if (!d) return undefined;
  return { typeA: num(d.typeA?.n), typeB: num(d.typeB) };
}

function parseCoverage(raw: unknown): ArenaCoverage | undefined {
  const c = raw as Partial<ArenaCoverage> | null | undefined;
  if (!c || !c.typeA || !c.typeB || !c.sweep || !c.reference) return undefined;
  return {
    mode: c.mode === 'full' ? 'full' : 'lean',
    reference: { games: num(c.reference.games), total: num(c.reference.total) },
    sweep: { complete: num(c.sweep.complete), knights: num(c.sweep.knights), gamesPerKnight: num(c.sweep.gamesPerKnight) },
    typeA: { games: num(c.typeA.games), pct: num(c.typeA.pct) },
    typeB: { games: num(c.typeB.games), pct: num(c.typeB.pct) },
  };
}

function parseAllKnights(raw: unknown): ArenaAllKnights | undefined {
  const a = raw as Partial<ArenaAllKnights> | null | undefined;
  if (!a || !Array.isArray(a.rows)) return undefined;
  const rows = a.rows.filter((r): r is ArenaAllKnightsRow => typeof r?.id === 'string' && typeof r.name === 'string' && typeof r.diff === 'number');
  return { date: String(a.date ?? ''), games: num(a.games), rows };
}

function parseDaily(raw: unknown): ArenaDaily | undefined {
  const d = raw as Partial<ArenaDaily> | null | undefined;
  if (!d || typeof d.date !== 'string' || typeof d.gamesToday !== 'number' || typeof d.gamesTotal !== 'number') return undefined;
  return { date: d.date, gamesToday: d.gamesToday, runsToday: Number(d.runsToday ?? 1), gamesTotal: d.gamesTotal };
}

function parseTrend(raw: unknown): ArenaTrend | undefined {
  const t = raw as Partial<ArenaTrend> | null | undefined;
  if (!t || !Array.isArray(t.dates) || !t.ratings || typeof t.ratings !== 'object') return undefined;
  const n = t.dates.length;
  const ratings: Record<string, (number | null)[]> = {};
  for (const [id, xs] of Object.entries(t.ratings)) {
    if (Array.isArray(xs) && xs.length === n) ratings[id] = xs.map((x) => (typeof x === 'number' ? x : null));
  }
  return { dates: t.dates.map(String), ratings };
}

/** 粗略檢查格式（GitHub 上的檔案壞掉時網站顯示「讀不到」，不要整頁壞掉）。 */
export function parseLeaderboard(raw: unknown): ArenaLeaderboard | null {
  const d = raw as Partial<ArenaLeaderboard> | null;
  if (!d || d.schema !== 1 || !Array.isArray(d.bots)) return null;
  const okBot = (b: unknown): b is ArenaBot => {
    const x = b as Partial<ArenaBot>;
    return typeof x?.id === 'string' && typeof x.name === 'string' && typeof x.rating?.overall?.rating === 'number'
      && typeof x.red?.winRate === 'number' && typeof x.blue?.winRate === 'number';
  };
  if (!d.bots.every(okBot)) return null;
  return {
    schema: 1,
    generatedAt: String(d.generatedAt ?? ''),
    games: Number(d.games ?? 0),
    sizes: Array.isArray(d.sizes) ? d.sizes.map(Number) : [],
    // 舊排行榜上的「百科AI」顯示成「AI騎士_百科」（站長 2026-11-26 改名；下一次重算就是新名字）
    bots: d.bots.map((b) => ({
      ...(b.id === 'baike' ? { ...b, name: knightDisplayName(b.name) } : b),
      paired: parsePaired((b as { paired?: unknown }).paired),
      today: parseToday((b as { today?: unknown }).today),
    })),
    knobCatalog: Array.isArray(d.knobCatalog) ? d.knobCatalog : undefined,
    daily: parseDaily(d.daily),
    trend: parseTrend(d.trend),
    coverage: parseCoverage(d.coverage),
    allKnights: parseAllKnights(d.allKnights),
  };
}

/** 排行榜產生的時間，台灣時間「YYYY-MM-DD HH:mm」（讀不懂就原樣回傳日期部分）。 */
export function fmtTaipeiTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

/** 局數：12,345。 */
export function fmtCount(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/**
 * 小走勢圖的折線點（SVG 座標）。少於兩個有分數的點就不畫（回傳 null）。
 * 縱軸以這隻自己的高低為範圍，但至少 40 分高，免得小抖動看起來像大起伏。
 */
export function sparkPoints(values: readonly (number | null)[], width: number, height: number): string | null {
  const pts = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null);
  if (pts.length < 2 || values.length < 2) return null;
  const lo = Math.min(...pts.map((p) => p.v));
  const hi = Math.max(...pts.map((p) => p.v));
  const span = Math.max(hi - lo, 40);
  const mid = (hi + lo) / 2;
  const pad = 1.5;
  const x = (i: number): number => pad + (i / (values.length - 1)) * (width - 2 * pad);
  const y = (v: number): number => pad + (1 - ((v - mid) / span + 0.5)) * (height - 2 * pad);
  return pts.map((p) => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
}

export async function fetchLeaderboard(signal?: AbortSignal): Promise<ArenaLeaderboard | null> {
  const res = await fetch(LEADERBOARD_URL, { signal, cache: 'no-cache' });
  if (!res.ok) return null;
  return parseLeaderboard(await res.json());
}

/** 「給你的 AI 的提示」最後附上的開關清單（從排行榜檔的 knobCatalog 來；讀不到時只留 README 連結）。 */
export function knobLines(catalog: readonly KnobCatalogEntry[] | undefined, lang: 'zh' | 'en'): string {
  if (!catalog || catalog.length === 0) return '';
  return catalog.map((k) => {
    const range = k.kind === 'boolean' ? 'true/false' : `${k.min}–${k.max}`;
    return lang === 'en'
      ? `- ${k.key} (${range}, default ${String(k.default)}): ${k.en}`
      : /* 不翻：貼給 AI 的提示詞，中英文各一份，照 lang 挑 */ `- ${k.key}（${range}，預設 ${String(k.default)}）：${k.zh}`;
  }).join('\n');
}

export function fmtRating(r: SideRating): string {
  return Math.round(r.rating).toString();
}

export function fmtInterval(r: SideRating): string {
  return `${Math.round(r.low)}–${Math.round(r.high)}`;
}

/** 勝率差：「+1.2」「−0.8」（百分點）。 */
export function fmtDiff(x: number): string {
  const r = Math.round(x * 10) / 10;
  if (r === 0) return '0.0';
  return `${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(1)}`;
}

/**
 * 擂台頁的一句強弱（站長 2026-12-02 收攏：不放原始數字表，只說強還是弱）：
 * 基準＝AI騎士_百科；還沒打過＝還在排；95% 區間整個高於／低於 1500 才說「比百科強／弱」，其他「差不多」。
 */
export type KnightStrength = 'baseline' | 'unrated' | 'stronger' | 'weaker' | 'even';

export function knightStrength(bot: Pick<ArenaBot, 'source' | 'seats' | 'rating'>): KnightStrength {
  if (bot.source === 'reference') return 'baseline';
  if (!(Number(bot.seats) > 0)) return 'unrated';
  const { low, high } = bot.rating.overall;
  if (typeof low === 'number' && low > 1500) return 'stronger';
  if (typeof high === 'number' && high < 1500) return 'weaker';
  return 'even';
}

/** 練習台能指定的騎士 = 伺服器名冊（knights.generated.json，由擂台的官方騎士產生）＋ AI騎士_百科。示範對手、社群機器人不在名冊。 */
export function canPracticeWith(bot: Pick<ArenaBot, 'source'>): boolean {
  return bot.source === 'reference' || bot.source === 'house';
}

export { formatFractionPercent as fmtPct } from './arenaFormat';
