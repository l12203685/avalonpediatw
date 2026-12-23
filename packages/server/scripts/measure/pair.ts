/**
 * 騎士 AI 量測的成對彙總（純函式，只用 Node 內建模組；`aggregate.ts` 與 `.github/workflows/knight-measure.yml` 用）。
 *
 * - 自我對打：`percivalSelfPlay.ts --jsonl` 一局一行，兩邊用同一個局號 `i`（同種子）配對。
 * - 真人重播：`humanPrBenchmark.ts --dump` 一個決策一行，用（局、座位、種類、索引）配對。
 *
 * 用法與每個數字的意思見 docs/ai/MEASURE.md。
 */
import { createHash } from 'crypto';

const Z = 1.959964;

export interface MeanCi { mean: number; low: number; high: number; n: number }

/** 平均與 95% 區間（常態近似、樣本變異數）。成對差直接丟進來。 */
export function meanCi(xs: readonly number[]): MeanCi {
  const n = xs.length;
  if (n === 0) return { mean: 0, low: 0, high: 0, n: 0 };
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const v = n > 1 ? xs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (n - 1) : 0;
  const half = Z * Math.sqrt(v / n);
  return { mean, low: mean - half, high: mean + half, n };
}

/** 固定種子的亂數（mulberry32）：同一份輸入每次算出同一份區間。 */
export function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 排序後取 2.5%／97.5% 百分位（1000 次取第 25、974 個；2000 次取第 50、1949 個）。 */
function percentile95(xs: number[]): [number, number] {
  const s = xs.slice().sort((a, b) => a - b);
  return [s[Math.floor(s.length * 0.025)], s[Math.max(0, Math.ceil(s.length * 0.975) - 1)]];
}

// ── 自我對打 ─────────────────────────────────────────────

interface V2Mission { round: number; proposalIndex: number; leaderSeat: number; teamSeats: number[] }

/** `percivalSelfPlay.ts --jsonl` 的一行（只列用到的欄位）。 */
export interface SelfPlayGame {
  i: number;
  winner: string;
  threeBlue: boolean;
  merlinKilled: boolean;
  roles?: Record<string, string>;
  rec?: { finalResult?: { roles?: Record<string, number> }; missions?: V2Mission[] } & Record<string, unknown>;
}

const EVIL_ROLES = ['assassin', 'morgana', 'mordred', 'oberon', 'minion'];
/** 拇指＝梅林夜晚看得到的紅方（看不到莫德雷德）。 */
const THUMB_ROLES = EVIL_ROLES.filter((r) => r !== 'mordred');
/** 每一次派隊記四個數：次數、隊上有紅、隊上有拇指、隊上兩個以上拇指。 */
const PROP_FIELDS = 4;

/** 一局濃縮成彙總要用的數字。`props`：隊長分組 → [派隊次數, 有紅, 有拇指, 兩個以上拇指]；牌譜沒帶角色或派隊紀錄時是 null。 */
export interface GameStat {
  i: number;
  blue: number;
  threeBlue: number;
  killed: number;
  digest: string;
  props: Record<string, number[]> | null;
}

/** 一局的內容雜湊：去掉每次執行都不同的欄位（房號、時間）與局號、邊的標籤，其餘（角色、每一次派隊與投票、任務、湖、刺殺）都算。 */
export function gameDigest(g: SelfPlayGame): string {
  const rec = g.rec ? { ...g.rec } : undefined;
  if (rec) for (const k of ['gameId', 'playedAt', 'totalDurationMs']) delete rec[k];
  return createHash('sha256').update(JSON.stringify([g.winner, g.threeBlue, g.merlinKilled, g.roles ?? null, rec ?? null])).digest('hex');
}

/**
 * 派隊分組：忠臣／梅林／派西當隊長 ×（doomed＝第 1、2 局前四次提議，注定被否決｜real＝其他），
 * 忠臣另外逐局列（F＝第五次，尾家強制局）。紅方當隊長的不算。
 */
function proposalCounts(g: SelfPlayGame): Record<string, number[]> | null {
  const roles = g.rec?.finalResult?.roles;
  const missions = g.rec?.missions;
  if (!roles || !Array.isArray(missions)) return null;
  const seatsOf = (names: readonly string[]): Set<number> => new Set(names.map((k) => roles[k]).filter((x): x is number => typeof x === 'number'));
  const evil = seatsOf(EVIL_ROLES);
  const thumbs = seatsOf(THUMB_ROLES);
  const out: Record<string, number[]> = {};
  const add = (key: string, red: number, thumb: number, two: number): void => {
    const t = (out[key] ??= new Array<number>(PROP_FIELDS).fill(0));
    t[0] += 1; t[1] += red; t[2] += thumb; t[3] += two;
  };
  for (const m of missions) {
    if (evil.has(m.leaderSeat)) continue;
    const role = m.leaderSeat === roles.merlin ? 'merlin' : m.leaderSeat === roles.percival ? 'percival' : 'loyal';
    const red = m.teamSeats.some((x) => evil.has(x)) ? 1 : 0;
    const nThumb = m.teamSeats.filter((x) => thumbs.has(x)).length;
    const thumb = nThumb > 0 ? 1 : 0;
    const two = nThumb > 1 ? 1 : 0;
    add(`${role}:${m.round <= 2 && m.proposalIndex <= 4 ? 'doomed' : 'real'}`, red, thumb, two);
    if (role === 'loyal') add(`loyal:R${m.round}${m.proposalIndex >= 5 ? 'F' : ''}`, red, thumb, two);
  }
  return out;
}

export function summarizeGame(g: SelfPlayGame): GameStat {
  return {
    i: g.i,
    blue: g.winner === 'good' ? 1 : 0,
    threeBlue: g.threeBlue ? 1 : 0,
    killed: g.threeBlue && g.merlinKilled ? 1 : 0,
    digest: gameDigest(g),
    props: proposalCounts(g),
  };
}

/**
 * 把一局併進一邊的結果（各片依序呼叫）。同一個局號出現第二次：內容相同就略過，不同就丟錯——
 * 同一個版本、開關、種子的同一局應該每次都一樣，不一樣代表結果不能重現。
 */
export function addGame(into: Map<number, GameStat>, g: SelfPlayGame): void {
  const stat = summarizeGame(g);
  const seen = into.get(stat.i);
  if (seen && seen.digest !== stat.digest) throw new Error(`第 ${stat.i} 局出現兩次而且內容不同`);
  into.set(stat.i, stat);
}

/** 局號是不是剛好 0..n−1：缺幾局、範圍外幾局（都是 0 才完整）。 */
export function rangeGaps(games: ReadonlyMap<number, unknown>, n: number): { missing: number; outside: number } {
  let inside = 0;
  for (const i of games.keys()) if (Number.isInteger(i) && i >= 0 && i < n) inside++;
  return { missing: n - inside, outside: games.size - inside };
}

/** 一邊全部局的雜湊（照局號排序）：同一個版本、開關、種子範圍，不管怎麼分片、在哪台機器跑都應該相同。 */
export function armDigest(games: ReadonlyMap<number, GameStat>): string {
  const h = createHash('sha256');
  for (const i of [...games.keys()].sort((a, b) => a - b)) h.update(`${i}:${games.get(i)!.digest}\n`);
  return h.digest('hex');
}

/** 每局 0/1 的比率：兩邊各自的比率與成對差（候選 − 基準）的 95% 區間。不到兩局時不給區間（null）。 */
export interface PairedRate { base: number; cand: number; delta: number; low: number | null; high: number | null }
/** 「分子 ÷ 分母」型的比率（分母每局不同）：兩邊的比率、分母，差的 95% 區間用局的成對自助法。分母是 0 的那一邊比率記 null；有一邊的分母不到兩局時不給區間。 */
export interface RatioDelta { base: number | null; cand: number | null; baseN: number; candN: number; delta: number | null; low: number | null; high: number | null }

export interface ProposalRow { key: string; anyRed: RatioDelta; thumb: RatioDelta; twoThumbs: RatioDelta }

export interface SelfPlayPair {
  n: number;
  /** 藍方勝＝三藍活。 */
  blueWin: PairedRate;
  /** 任務三藍（三藍活＋三藍死）。 */
  threeBlue: PairedRate;
  /** 三藍死（三藍後梅林被刺中）。 */
  threeBlueKilled: PairedRate;
  /** 三藍之後梅林被刺中的比例（三藍死 ÷ 任務三藍）。 */
  killedGivenThreeBlue: RatioDelta;
  /** 兩邊勝負不同的局數。 */
  outcomeDiffers: number;
  /** 兩邊打出來的內容不同的局數（任何一步不同就算）。 */
  gamesChanged: number;
  digest: { base: string; cand: string };
  /** 派隊帶紅／帶拇指；牌譜沒帶派隊紀錄時是 null。 */
  proposals: ProposalRow[] | null;
}

const BOOT_SELFPLAY = 1000;

function pairedRate(ids: readonly number[], a: ReadonlyMap<number, GameStat>, b: ReadonlyMap<number, GameStat>, f: (g: GameStat) => number): PairedRate {
  const n = ids.length;
  let sa = 0;
  let sb = 0;
  const d = ids.map((i) => { const x = f(a.get(i)!); const y = f(b.get(i)!); sa += x; sb += y; return y - x; });
  const ci = meanCi(d);
  return { base: n ? sa / n : 0, cand: n ? sb / n : 0, delta: ci.mean, low: n > 1 ? ci.low : null, high: n > 1 ? ci.high : null };
}

const PROP_KEY_ORDER = ['loyal:real', 'loyal:doomed', 'merlin:real', 'merlin:doomed', 'percival:real', 'percival:doomed'];

/**
 * 兩邊的自我對打配對（只算兩邊都有的局號）。勝率類用成對差的常態區間；
 * 「刺中率（給定三藍）」與派隊帶紅／帶拇指的分母每局不同，用局的成對自助法（重抽局號 1000 次，兩邊一起抽）。
 */
export function pairSelfPlay(base: ReadonlyMap<number, GameStat>, cand: ReadonlyMap<number, GameStat>): SelfPlayPair {
  const ids = [...base.keys()].filter((i) => cand.has(i)).sort((x, y) => x - y);
  const n = ids.length;
  const A = ids.map((i) => base.get(i)!);
  const B = ids.map((i) => cand.get(i)!);

  // 自助法要重抽的欄：第 0 組＝[三藍, 三藍死]，之後每個派隊分組 4 欄；每局一列、兩邊各一份。
  const hasProps = n > 0 && A.every((g) => g.props) && B.every((g) => g.props);
  const keys = hasProps
    ? [...new Set([...A, ...B].flatMap((g) => Object.keys(g.props!)))].sort((x, y) => {
      const ix = PROP_KEY_ORDER.indexOf(x);
      const iy = PROP_KEY_ORDER.indexOf(y);
      return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy) || (x < y ? -1 : x > y ? 1 : 0);
    })
    : [];
  const width = 2 + keys.length * PROP_FIELDS;
  const pack = (gs: readonly GameStat[]): Float64Array => {
    const m = new Float64Array(gs.length * width);
    gs.forEach((g, r) => {
      m[r * width] = g.threeBlue;
      m[r * width + 1] = g.killed;
      keys.forEach((k, j) => { const t = g.props?.[k]; if (t) for (let f = 0; f < PROP_FIELDS; f++) m[r * width + 2 + j * PROP_FIELDS + f] = t[f]; });
    });
    return m;
  };
  const MA = pack(A);
  const MB = pack(B);
  const sums = (m: Float64Array, rows: Int32Array | null): Float64Array => {
    const s = new Float64Array(width);
    const count = rows ? rows.length : n;
    for (let r = 0; r < count; r++) { const o = (rows ? rows[r] : r) * width; for (let c = 0; c < width; c++) s[c] += m[o + c]; }
    return s;
  };
  // 每一個比率＝[分子欄, 分母欄]
  const ratios: Array<[number, number]> = [[1, 0]];
  keys.forEach((_, j) => { const o = 2 + j * PROP_FIELDS; ratios.push([o + 1, o], [o + 2, o], [o + 3, o]); });
  const ratio = (s: Float64Array, [num, den]: [number, number]): number | null => (s[den] > 0 ? s[num] / s[den] : null);
  const sa = sums(MA, null);
  const sb = sums(MB, null);
  const boots: number[][] = ratios.map(() => []);
  if (n > 0) {
    const rnd = seededRng(7);
    const rows = new Int32Array(n);
    for (let rep = 0; rep < BOOT_SELFPLAY; rep++) {
      for (let r = 0; r < n; r++) rows[r] = Math.floor(rnd() * n);
      const ra = sums(MA, rows);
      const rb = sums(MB, rows);
      ratios.forEach((q, k) => { const x = ratio(ra, q); const y = ratio(rb, q); if (x !== null && y !== null) boots[k].push(y - x); });
    }
  }
  const gamesWith = (m: Float64Array, col: number): number => ids.reduce((c, _, r) => c + (m[r * width + col] > 0 ? 1 : 0), 0);
  const ratioDelta = (k: number): RatioDelta => {
    const q = ratios[k];
    const x = ratio(sa, q);
    const y = ratio(sb, q);
    // 有一邊的分母只來自一局時，怎麼重抽都是同一個值；重抽有一半以上算不出來時分母也太小：都不給區間。
    const ok = x !== null && y !== null && gamesWith(MA, q[1]) > 1 && gamesWith(MB, q[1]) > 1 && boots[k].length >= BOOT_SELFPLAY / 2;
    const [low, high] = ok ? percentile95(boots[k]) : [null, null];
    return { base: x, cand: y, baseN: sa[q[1]], candN: sb[q[1]], delta: x !== null && y !== null ? y - x : null, low, high };
  };

  return {
    n,
    blueWin: pairedRate(ids, base, cand, (g) => g.blue),
    threeBlue: pairedRate(ids, base, cand, (g) => g.threeBlue),
    threeBlueKilled: pairedRate(ids, base, cand, (g) => g.killed),
    killedGivenThreeBlue: ratioDelta(0),
    outcomeDiffers: A.filter((g, r) => g.blue !== B[r].blue).length,
    gamesChanged: A.filter((g, r) => g.digest !== B[r].digest).length,
    digest: { base: armDigest(base), cand: armDigest(cand) },
    proposals: hasProps ? keys.map((key, j) => ({ key, anyRed: ratioDelta(1 + j * 3), thumb: ratioDelta(2 + j * 3), twoThumbs: ratioDelta(3 + j * 3) })) : null,
  };
}

// ── 真人重播 ─────────────────────────────────────────────

/** `humanPrBenchmark.ts --dump` 的一行（只列用到的欄位）。`idx`：刺殺沒有（一局一個）；`bot`＝機器人那個選擇的優勢（勝率）；`agree`＝和真人選的一樣。 */
export interface HumanRow { gi: number; seat: number; type: string; role: string; idx?: number; bot: number; agree: boolean; botAction: string }

export interface HumanCell {
  role: string;
  type: string;
  /** 兩邊都有的決策數。 */
  n: number;
  /** 機器人的選擇兩邊不同的決策數、牽涉的局數。 */
  changed: number;
  changedGames: number;
  /** 改到的決策上，優勢的平均差（候選 − 基準，單位：勝率）與 95% 區間（以局為單位的自助法）；沒有改到任何決策時是 null，只牽涉一局時不給區間。 */
  deltaOnChanged: number | null;
  low: number | null;
  high: number | null;
  /** 和真人選的一樣的比例。 */
  agreeBase: number;
  agreeCand: number;
}

export interface HumanPair {
  /** 兩邊各自的決策數、配得上的決策數。兩邊不一樣多＝資料集或重播的座位不同，配對不可靠。 */
  rows: { base: number; cand: number; paired: number };
  digest: { base: string; cand: string };
  cells: HumanCell[];
}

const BOOT_HUMAN = 2000;
const HUMAN_ROLES = ['loyal', 'percival', 'merlin'];
const HUMAN_TYPES = ['team', 'vote', 'quest', 'lakeTarget', 'lakeClaim', 'assassinate'];
const humanKey = (x: HumanRow): string => `${x.gi}|${x.seat}|${x.type}|${x.idx}`;
const order = (list: readonly string[], x: string): number => { const i = list.indexOf(x); return i < 0 ? list.length : i; };

function humanDigest(rows: readonly HumanRow[]): string {
  const h = createHash('sha256');
  for (const line of rows.map((x) => `${humanKey(x)}:${x.botAction}`).sort()) h.update(`${line}\n`);
  return h.digest('hex');
}

/** 一邊的決策照鍵建表。鍵重複、或沒有機器人的選擇（太舊的 humanPrBenchmark.ts）就丟錯：硬配會對到別的決策，決策數卻看不出來。 */
function indexHuman(rows: readonly HumanRow[]): Map<string, HumanRow> {
  const m = new Map<string, HumanRow>();
  for (const x of rows) {
    const k = humanKey(x);
    if (x.botAction === undefined) throw new Error(`真人重播的決策沒有 botAction 欄位（局|座位|種類|索引＝${k}）`);
    if (m.has(k)) throw new Error(`真人重播的同一個決策出現兩次（局|座位|種類|索引＝${k}）`);
    m.set(k, x);
  }
  return m;
}

/** 兩邊的真人重播配對：每個角色 × 決策種類一格。 */
export function pairHuman(base: readonly HumanRow[], cand: readonly HumanRow[]): HumanPair {
  const A = indexHuman(base);
  const groups = new Map<string, Array<{ a: HumanRow; b: HumanRow }>>();
  let paired = 0;
  for (const [key, b] of indexHuman(cand)) {
    const a = A.get(key);
    if (!a) continue;
    paired++;
    const k = `${b.role}|${b.type}`;
    const list = groups.get(k) ?? [];
    list.push({ a, b });
    groups.set(k, list);
  }
  const cells: HumanCell[] = [];
  for (const [k, pairs] of groups) {
    const [role, type] = k.split('|');
    const byGame = new Map<number, number[]>();
    let changed = 0;
    for (const p of pairs) {
      if (p.a.botAction === p.b.botAction) continue;
      changed++;
      const g = byGame.get(p.a.gi) ?? [];
      g.push(p.b.bot - p.a.bot);
      byGame.set(p.a.gi, g);
    }
    // 照局號排好再重抽：區間和決策在檔案裡的順序無關。
    const games = [...byGame].sort(([x], [y]) => x - y).map(([, d]) => [d.reduce((x, y) => x + y, 0), d.length]);
    const mean = (pick: (r: number) => number): number => {
      let s = 0;
      let c = 0;
      for (let r = 0; r < games.length; r++) { const g = games[pick(r)]; s += g[0]; c += g[1]; }
      return c ? s / c : 0;
    };
    let ci: [number | null, number | null] = [null, null];
    if (games.length > 1) {
      const rnd = seededRng(7);
      const bs: number[] = [];
      for (let rep = 0; rep < BOOT_HUMAN; rep++) bs.push(mean(() => Math.floor(rnd() * games.length)));
      ci = percentile95(bs);
    }
    cells.push({
      role, type, n: pairs.length, changed, changedGames: games.length,
      deltaOnChanged: games.length ? mean((r) => r) : null, low: ci[0], high: ci[1],
      agreeBase: pairs.filter((p) => p.a.agree).length / pairs.length,
      agreeCand: pairs.filter((p) => p.b.agree).length / pairs.length,
    });
  }
  cells.sort((x, y) => order(HUMAN_ROLES, x.role) - order(HUMAN_ROLES, y.role) || x.role.localeCompare(y.role) || order(HUMAN_TYPES, x.type) - order(HUMAN_TYPES, y.type));
  return { rows: { base: base.length, cand: cand.length, paired }, digest: { base: humanDigest(base), cand: humanDigest(cand) }, cells };
}
