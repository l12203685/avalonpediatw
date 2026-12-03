/**
 * 擂台 5 對 5（站長 2026-12-03）：兩位 AI騎士 各坐 5 個座位，角色照 ACD／RWS 的配置發；每種配置抽一種座位分法，
 * 打兩局——第二局兩位騎士對調（同一個 seed：共同亂數），座位與角色的運氣就抵掉了。
 * 陣容和網站上的雙人瓦是同一份（src/practice/duoLineup.ts）：雙人瓦裡兩位真人都換成自己的騎士 = 這一桌。
 *
 * 這個檔案只有純函式（分塊檔的格式、彙總、95% 區間）；跑的部分在 scripts/arenaDuo.ts。
 */
import { decodeConfig } from '../../src/arena/fullCoverage';
import { scoreDuoSides, swapSides, type DuoSideId } from '../../src/practice/duoLineup';
import { configAt } from './acdStats';

export const DUO_ARENA_SCHEMA = 1;
const RED = new Set(['assassin', 'morgana', 'mordred', 'oberon']);
export const Z95 = 1.959964;

export type OutcomeCode = 'R' | 'K' | 'B';

/** 一種配置的兩局（第一局 A 坐 `split` 標 A 的座位；第二局對調）。 */
export interface DuoPairGame {
  /** ACD 位置（配置 = configAt(p)）。 */
  p: number;
  /** 第一局 A 坐哪幾家：10 位元，第 i 位 = (i+1) 家。 */
  s: number;
  o1: OutcomeCode;
  o2: OutcomeCode;
  /** 兩局整局公開紀錄是否一模一樣（1/0）。 */
  same: number;
}

export interface DuoBlockFile {
  schema: number;
  format: 'duo-block';
  seed: string;
  a: string;
  b: string;
  games: DuoPairGame[];
  elapsedSec: number;
  workers: number;
}

export function splitToMask(split: readonly DuoSideId[]): number {
  return split.reduce((m, side, i) => (side === 'A' ? m | (1 << i) : m), 0);
}

export function maskToSplit(mask: number): DuoSideId[] {
  return Array.from({ length: 10 }, (_, i) => ((mask >> i) & 1 ? 'A' : 'B'));
}

export function winnerOf(o: OutcomeCode): 'good' | 'evil' {
  return o === 'B' ? 'good' : 'evil';
}

/** 一種配置（兩局）算出來的數字。 */
export interface PairNumbers {
  /** A、B 各自的：正義座位數／贏、邪惡座位數／贏（兩局合計；每位各 6 個正義、4 個邪惡座位）。 */
  a: { good: number; goodWon: number; evil: number; evilWon: number };
  b: { good: number; goodWon: number; evil: number; evilWon: number };
  /** 成對差（A − B）：全部座位的贏的比例、正義座位、邪惡座位。 */
  d: number;
  dGood: number;
  dEvil: number;
}

export function pairNumbers(g: DuoPairGame): PairNumbers {
  const roles = decodeConfig(configAt(g.p));
  const teams = roles.map((r) => (RED.has(r) ? 'evil' : 'good') as 'good' | 'evil');
  const split1 = maskToSplit(g.s);
  const s1 = scoreDuoSides(split1, teams, winnerOf(g.o1));
  const s2 = scoreDuoSides(swapSides(split1), teams, winnerOf(g.o2));
  const sum = (x: 'A' | 'B'): PairNumbers['a'] => ({
    good: s1[x].good + s2[x].good,
    goodWon: s1[x].goodWon + s2[x].goodWon,
    evil: s1[x].evil + s2[x].evil,
    evilWon: s1[x].evilWon + s2[x].evilWon,
  });
  const a = sum('A');
  const b = sum('B');
  return {
    a, b,
    d: (a.goodWon + a.evilWon - b.goodWon - b.evilWon) / 10,
    dGood: (a.goodWon - b.goodWon) / 6,
    dEvil: (a.evilWon - b.evilWon) / 4,
  };
}

export interface Estimate { mean: number; se: number; low: number; high: number; n: number }

/**
 * 平均與標準誤。`weights`（RWS 的樣本權重）+ `strata`（每筆屬於哪一層）→ 分層估計：Σ w·y ÷ Σ w，
 * 標準誤 = √Σ_h W_h² s_h² / n_h（層內只有 1 筆的層用全部的變異）。沒給權重 → 一般平均。
 */
export function estimate(ys: readonly number[], weights?: readonly number[], strata?: readonly number[]): Estimate {
  const n = ys.length;
  if (n === 0) return { mean: 0, se: 0, low: 0, high: 0, n: 0 };
  const plainVar = (xs: readonly number[]): number => {
    if (xs.length < 2) return 0;
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    return xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
  };
  if (!weights || !strata) {
    const mean = ys.reduce((a, b) => a + b, 0) / n;
    const se = Math.sqrt(plainVar(ys) / n);
    return { mean, se, low: mean - Z95 * se, high: mean + Z95 * se, n };
  }
  const tot = weights.reduce((a, b) => a + b, 0) || 1;
  const mean = ys.reduce((a, y, i) => a + (weights[i] / tot) * y, 0);
  const pooled = plainVar(ys);
  const groups = new Map<number, { ys: number[]; w: number }>();
  ys.forEach((y, i) => {
    const g = groups.get(strata[i]) ?? { ys: [], w: 0 };
    g.ys.push(y);
    g.w += weights[i] / tot;
    groups.set(strata[i], g);
  });
  let v = 0;
  for (const g of groups.values()) v += (g.w ** 2) * (g.ys.length >= 2 ? plainVar(g.ys) : pooled) / g.ys.length;
  const se = Math.sqrt(v);
  return { mean, se, low: mean - Z95 * se, high: mean + Z95 * se, n };
}

export interface KnightRow {
  id: string;
  /** 加權後：正義座位的勝率、邪惡座位的勝率、全部座位的勝率。 */
  goodWin: number;
  evilWin: number;
  seatWin: number;
  goodSeats: number;
  evilSeats: number;
}

export interface DuoArenaSummary {
  schema: number;
  seed: string;
  a: string;
  b: string;
  pairs: number;
  games: number;
  /** 'acd'（照位置的均勻抽樣）或 'rws'（加權樣本）。 */
  design: string;
  knights: [KnightRow, KnightRow];
  /** A − B（百分點用 ×100）：全部座位、正義座位、邪惡座位的勝率差。 */
  diff: Estimate;
  diffGood: Estimate;
  diffEvil: Estimate;
  /** 兩局（對調前後）三種結局的比例。 */
  outcomes: { R: number; K: number; B: number };
  /** 對調後整局一模一樣的比例（兩位打法一樣時 = 100%）。 */
  sameGame: number;
  runnerSec: number;
}

/** 合併分塊 → 彙總。`design`：RWS 的位置 → 權重、層（沒有 → 一般平均）。 */
export function summarizeDuo(files: readonly DuoBlockFile[], design?: { weightOf: Map<number, number>; stratumOf: Map<number, number> }): DuoArenaSummary {
  if (files.length === 0) throw new Error('沒有分塊檔');
  const { seed, a, b } = files[0];
  for (const f of files) {
    if (f.seed !== seed || f.a !== a || f.b !== b) throw new Error('分塊檔的 seed 或騎士不一樣，不能合併');
  }
  const seen = new Set<number>();
  const games: DuoPairGame[] = [];
  for (const f of files) for (const g of f.games) { if (!seen.has(g.p)) { seen.add(g.p); games.push(g); } }
  games.sort((x, y) => x.p - y.p);
  const nums = games.map(pairNumbers);
  const weights = design ? games.map((g) => design.weightOf.get(g.p) ?? 0) : games.map(() => 1);
  const strata = design ? games.map((g) => design.stratumOf.get(g.p) ?? -1) : undefined;
  const w = design ? weights : undefined;
  const knight = (id: string, pick: (x: PairNumbers) => PairNumbers['a']): KnightRow => {
    let gs = 0; let gw = 0; let es = 0; let ew = 0;
    nums.forEach((x, i) => { const t = pick(x); gs += weights[i] * t.good; gw += weights[i] * t.goodWon; es += weights[i] * t.evil; ew += weights[i] * t.evilWon; });
    return {
      id,
      goodWin: gs > 0 ? gw / gs : 0,
      evilWin: es > 0 ? ew / es : 0,
      seatWin: gs + es > 0 ? (gw + ew) / (gs + es) : 0,
      goodSeats: nums.reduce((s, x) => s + pick(x).good, 0),
      evilSeats: nums.reduce((s, x) => s + pick(x).evil, 0),
    };
  };
  const out = { R: 0, K: 0, B: 0 };
  for (const g of games) { out[g.o1] += 1; out[g.o2] += 1; }
  const total = games.length * 2 || 1;
  return {
    schema: DUO_ARENA_SCHEMA,
    seed, a, b,
    pairs: games.length,
    games: games.length * 2,
    design: design ? 'rws' : 'acd',
    knights: [knight(a, (x) => x.a), knight(b, (x) => x.b)],
    diff: estimate(nums.map((x) => x.d), w, strata),
    diffGood: estimate(nums.map((x) => x.dGood), w, strata),
    diffEvil: estimate(nums.map((x) => x.dEvil), w, strata),
    outcomes: { R: out.R / total, K: out.K / total, B: out.B / total },
    sameGame: games.length ? games.reduce((s, g) => s + g.same, 0) / games.length : 0,
    runnerSec: Math.round(files.reduce((s, f) => s + f.elapsedSec, 0)),
  };
}

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const ppCi = (e: Estimate): string => `${e.mean >= 0 ? '+' : ''}${(e.mean * 100).toFixed(2)} [${(e.low * 100).toFixed(2)}, ${(e.high * 100).toFixed(2)}]`;

export function duoMarkdown(s: DuoArenaSummary, names: Record<string, string> = {}): string {
  const name = (id: string): string => names[id] ?? id;
  return [
    `### 擂台 5 對 5：${name(s.a)} vs ${name(s.b)}（seed \`${s.seed}\`，${s.design === 'rws' ? 'RWS 加權樣本' : 'ACD 均勻抽樣'}）`,
    '',
    `${s.pairs.toLocaleString('en-US')} 種配置 × 2 局（對調）= ${s.games.toLocaleString('en-US')} 局；runner 時間 ${(s.runnerSec / 3600).toFixed(2)} 小時。`,
    `兩局整局一模一樣的比例 ${pct(s.sameGame)}；三紅／三藍死／三藍活 ${pct(s.outcomes.R)}／${pct(s.outcomes.K)}／${pct(s.outcomes.B)}。`,
    '',
    '| 騎士 | 坐正義時的勝率 | 坐邪惡時的勝率 | 全部座位 |',
    '|---|---|---|---|',
    ...s.knights.map((k) => `| ${name(k.id)} | ${pct(k.goodWin)}（${k.goodSeats} 座位） | ${pct(k.evilWin)}（${k.evilSeats} 座位） | ${pct(k.seatWin)} |`),
    '',
    `勝率差（${name(s.a)} − ${name(s.b)}，百分點，[95% 區間]；同一種配置對調前後成對相減，座位與角色的運氣抵掉）：`,
    '',
    '| 全部座位 | 正義座位 | 邪惡座位 |',
    '|---|---|---|',
    `| **${ppCi(s.diff)}** | ${ppCi(s.diffGood)} | ${ppCi(s.diffEvil)} |`,
    '',
  ].join('\n');
}

// ─── 公開的對戰結果（網站「擂台 5 對 5」讀 arena/duo-matches.json） ─────────────────────────

export const DUO_MATCHES_SCHEMA = 1;
/** 最多留幾筆（新的在前）。 */
export const DUO_MATCHES_MAX = 50;

export interface DuoMatchEstimate { mean: number; low: number; high: number; se: number }

/** 一筆對戰（網站上一張卡）。只有騎士 id／名字和數字，沒有任何玩家資料。 */
export interface DuoMatch {
  /** a~b~seed~design~範圍：同一組再跑一次 → 換掉舊的那一筆。 */
  id: string;
  a: { id: string; name: string };
  b: { id: string; name: string };
  seed: string;
  design: string;
  /** 'acd 0-1000'、'rws 1000' 之類。 */
  scope: string;
  pairs: number;
  games: number;
  knights: Array<{ id: string; goodWin: number; evilWin: number; seatWin: number; goodSeats: number; evilSeats: number }>;
  diff: DuoMatchEstimate;
  diffGood: DuoMatchEstimate;
  diffEvil: DuoMatchEstimate;
  outcomes: { R: number; K: number; B: number };
  sameGame: number;
  generatedAt: string;
  runUrl?: string;
}

export interface DuoMatchesFile {
  schema: number;
  updatedAt: string;
  matches: DuoMatch[];
}

const r4 = (x: number): number => Math.round(x * 10000) / 10000;
const est = (e: Estimate): DuoMatchEstimate => ({ mean: r4(e.mean), low: r4(e.low), high: r4(e.high), se: r4(e.se) });

/** 合併好的彙總 → 一筆公開的對戰。 */
export function toDuoMatch(
  s: DuoArenaSummary,
  meta: { names: Record<string, string>; scope: string; generatedAt: string; runUrl?: string },
): DuoMatch {
  const name = (id: string): string => meta.names[id] ?? id;
  return {
    id: [s.a, s.b, s.seed, s.design, meta.scope].join('~'),
    a: { id: s.a, name: name(s.a) },
    b: { id: s.b, name: name(s.b) },
    seed: s.seed,
    design: s.design,
    scope: meta.scope,
    pairs: s.pairs,
    games: s.games,
    knights: s.knights.map((k) => ({ id: k.id, goodWin: r4(k.goodWin), evilWin: r4(k.evilWin), seatWin: r4(k.seatWin), goodSeats: k.goodSeats, evilSeats: k.evilSeats })),
    diff: est(s.diff),
    diffGood: est(s.diffGood),
    diffEvil: est(s.diffEvil),
    outcomes: { R: r4(s.outcomes.R), K: r4(s.outcomes.K), B: r4(s.outcomes.B) },
    sameGame: r4(s.sameGame),
    generatedAt: meta.generatedAt,
    ...(meta.runUrl ? { runUrl: meta.runUrl } : {}),
  };
}

/** 加進（或換掉同 id 的）公開檔；新的在最前面，最多 DUO_MATCHES_MAX 筆。 */
export function upsertDuoMatch(file: DuoMatchesFile | null, match: DuoMatch, now: string): DuoMatchesFile {
  const old = file && file.schema === DUO_MATCHES_SCHEMA && Array.isArray(file.matches) ? file.matches : [];
  return {
    schema: DUO_MATCHES_SCHEMA,
    updatedAt: now,
    matches: [match, ...old.filter((m) => m.id !== match.id)].slice(0, DUO_MATCHES_MAX),
  };
}
