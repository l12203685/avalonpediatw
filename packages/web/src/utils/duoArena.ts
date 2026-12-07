/**
 * 擂台 5 對 5（站長 2026-12-03 裁定：「擂台 5 對 5 現在就做網站頁面」）：兩位 AI騎士 各坐 5 個座位的對戰結果。
 * 資料 = repo main 上的 arena/duo-matches.json（.github/workflows/arena-duo.yml 從 main 跑完後寫進去；
 * 格式見 packages/server/scripts/arena/duoArena.ts `DuoMatchesFile`）。只有騎士 id／名字和數字，沒有玩家資料。
 */
export const DUO_MATCHES_URL = 'https://raw.githubusercontent.com/l12203685/avalonpediatw/main/arena/duo-matches.json';

export interface DuoMatchEstimate { mean: number; low: number; high: number; se: number }

export interface DuoMatchKnight { id: string; goodWin: number; evilWin: number; seatWin: number; goodSeats: number; evilSeats: number }

export interface DuoMatch {
  id: string;
  a: { id: string; name: string };
  b: { id: string; name: string };
  seed: string;
  design: string;
  scope: string;
  pairs: number;
  games: number;
  knights: [DuoMatchKnight, DuoMatchKnight];
  diff: DuoMatchEstimate;
  diffGood: DuoMatchEstimate;
  diffEvil: DuoMatchEstimate;
  generatedAt: string;
  runUrl?: string;
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function parseEstimate(x: unknown): DuoMatchEstimate | null {
  if (!x || typeof x !== 'object') return null;
  const e = x as Record<string, unknown>;
  return isNum(e.mean) && isNum(e.low) && isNum(e.high) ? { mean: e.mean, low: e.low, high: e.high, se: isNum(e.se) ? e.se : 0 } : null;
}

function parseKnight(x: unknown): DuoMatchKnight | null {
  if (!x || typeof x !== 'object') return null;
  const k = x as Record<string, unknown>;
  if (typeof k.id !== 'string' || !isNum(k.goodWin) || !isNum(k.evilWin) || !isNum(k.seatWin)) return null;
  return { id: k.id, goodWin: k.goodWin, evilWin: k.evilWin, seatWin: k.seatWin, goodSeats: isNum(k.goodSeats) ? k.goodSeats : 0, evilSeats: isNum(k.evilSeats) ? k.evilSeats : 0 };
}

function parseSide(x: unknown): { id: string; name: string } | null {
  if (!x || typeof x !== 'object') return null;
  const s = x as Record<string, unknown>;
  return typeof s.id === 'string' && typeof s.name === 'string' ? { id: s.id, name: s.name } : null;
}

/** 讀進來的檔案檢查一遍（壞掉的那一筆略過）。 */
export function parseDuoMatches(raw: unknown): DuoMatch[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as Record<string, unknown>;
  if (f.schema !== 1 || !Array.isArray(f.matches)) return null;
  const out: DuoMatch[] = [];
  for (const m of f.matches as unknown[]) {
    if (!m || typeof m !== 'object') continue;
    const r = m as Record<string, unknown>;
    const a = parseSide(r.a);
    const b = parseSide(r.b);
    const ks = Array.isArray(r.knights) ? r.knights.map(parseKnight) : [];
    const diff = parseEstimate(r.diff);
    const diffGood = parseEstimate(r.diffGood);
    const diffEvil = parseEstimate(r.diffEvil);
    if (!a || !b || ks.length !== 2 || !ks[0] || !ks[1] || !diff || !diffGood || !diffEvil || !isNum(r.games) || !isNum(r.pairs)) continue;
    out.push({
      id: String(r.id ?? `${a.id}~${b.id}`),
      a, b,
      seed: String(r.seed ?? ''),
      design: String(r.design ?? 'acd'),
      scope: String(r.scope ?? ''),
      pairs: r.pairs,
      games: r.games,
      knights: [ks[0], ks[1]],
      diff, diffGood, diffEvil,
      generatedAt: String(r.generatedAt ?? ''),
      ...(typeof r.runUrl === 'string' && r.runUrl.startsWith('https://github.com/') ? { runUrl: r.runUrl } : {}),
    });
  }
  return out;
}

export async function fetchDuoMatches(signal?: AbortSignal): Promise<DuoMatch[] | null> {
  const res = await fetch(DUO_MATCHES_URL, { signal, cache: 'no-cache' });
  if (!res.ok) return null;
  return parseDuoMatches(await res.json());
}

/** A/B 只用於篩選，不改寫原報告方向或勝率差。 */
export function filterDuoMatches(matches: readonly DuoMatch[], first: string, second: string): DuoMatch[] {
  if (first && first === second) return [];
  return matches.filter(({ a, b }) =>
    (!first || a.id === first || b.id === first) &&
    (!second || a.id === second || b.id === second));
}

/** 勝率差的結論：區間跨過 0 → 分不出高下；不然是哪一位比較強。 */
export type DuoVerdict = { kind: 'even' } | { kind: 'a' } | { kind: 'b' };

export function duoVerdict(diff: DuoMatchEstimate): DuoVerdict {
  if (diff.low > 0) return { kind: 'a' };
  if (diff.high < 0) return { kind: 'b' };
  return { kind: 'even' };
}

/** 0.2957 → '29.6%'。 */
export function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}

/** 百分點，帶正負號：-0.0092 → '−0.9'。 */
export function pp(x: number): string {
  const v = Math.round(x * 1000) / 10;
  if (v === 0) return '0.0';
  return `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`;
}
