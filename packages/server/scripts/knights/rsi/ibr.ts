/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 紅藍輪流最佳回應（iterated best response；站長 2026-12-03，`docs/ai/rsi/redblue/ibr.md`）的評估器與狀態機。
 *
 * 一步：固定對手現在的打法，動的那一方搜尋最佳回應（候選見 `ibrCandidates.ts`）：
 *   1. 粗篩：每個候選和現行用同一批種子各打 screenGames 局（成對）；
 *   2. 確認：粗篩的前 finalists 名（剝削量 > 0）換新種子各打 confirmGames 局；最好的那個剝削量 < bigGap、或區間含 0、
 *      或第二名離它 bigGap 以內 → 同一批種子加到 bigGames 局；
 *   3. 確認後最好的那個顯著勝過現行（成對 95% 區間不含 0）→ 成為這一方的新現行，換對方走；不顯著 → 這一方這一步不動。
 * 停：連續兩步（紅、藍各一步）都沒有顯著的剝削 → 這一輪收斂；最多 maxSteps 步。
 * 循環（某一方換回自己以前用過的打法）→ 改成虛擬對局：動的一方回應對手歷史上所有打法的平均（第 g 局用第 g % H 個），並記錄循環。
 *
 * 評估：紅方勝率（三紅或刺中梅林）。紅方的讀鎖刺客（τ）是刺殺時換掉目標——刺殺是最後一步，所以在同一批局上換、不用重打；
 * 讀鎖的表用這一組自己的局學（局號奇偶兩折交叉），所以讀鎖的刺客永遠在讀「對手現在這個打法」——混同有沒有用，就看它讀不讀得到。
 * 每個候選另外記鎖定帳的指標：梅林的平均後驗（只讀動作、學這一組的局）、讀鎖刺客刺中率。
 * 跟真人結局的距離（`docs/ai/rsi/gates.json` 的基準，總變異距離）只記錄，不拿來排除候選。
 *
 *   npx tsx scripts/knights/rsi/ibr.ts init --catalog CAT --out STATE [--from PREV_STATE] [--round NAME] [--seed-base S] [--max-steps 10]
 *   npx tsx scripts/knights/rsi/ibr.ts advance --catalog CAT --state STATE [--in DIR[,DIR]] --out STATE2 --cfg SIM_CFG [--gh-output FILE]
 *   npx tsx scripts/knights/rsi/ibr.ts report --catalog CAT --state STATE --md OUT.md [--final-json OUT.json]
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';
import { gameOfCompact } from './redBlueSim';
import { fitLockTable, lockPick, lockPickIfSure, merlinPosterior, type LockTable } from './lockAssassin';
import { reachedAssassination } from './lockFeatures';
import { parseTuningFlag } from '../../../src/ai/AgentTuning';
import { sideMetrics, voteOrderGap, type SideMetrics, type VoteFreq } from './ibrMetrics';
import type { Flags, IbrSimConfig, IbrStrat, SimRow } from './ibrSim';
import { atomsIn, canonId, generateCandidates, lockVariants, makeStrat, type Cand, type Catalog, type SideName, type Strat } from './ibrCandidates';
import { prune, slotsOf, solveZeroSum } from './ibrNash';

export interface Eval {
  id: string; name: string; cell: string; lockTau: number | null; kind?: string; atom?: string; pool?: boolean; fam?: string;
  n: number; redWin: number; threeRed: number; killed: number; threeBlue: number; dist: number;
  /** 動的那一方比現行多贏幾（0–1），成對 95% 區間。 */
  gain: number; lo: number; hi: number;
  /** 跟參照逐局不一樣的局數（0 = 沒作用）。 */
  nDiff: number;
  /** 鎖定帳：走到刺殺的局數、梅林的平均後驗、讀鎖刺客（一律換）刺中率、原本刺客刺中率。 */
  reached: number; merlinPost: number; lockHit: number; engineHit: number;
  /** 站長 12/03 混同分類的指標（`ibrMetrics.ts`）：三種票的頻率、派西後驗、梅林開能力、紅方出失敗後被認出的程度、破壞成功率。 */
  m?: SideMetrics;
  /** 動的那一方的票守不守「內黑 < 外白 < 正常」（現行已經不守時：不能比現行更不守；見 `voteOrderAllowed`）。 */
  voteOrder?: boolean;
}
export interface StepLog {
  step: number; mover: SideName; mode: 'ibr' | 'fp'; opponent: string;
  screened: number; noops: number;
  screenTop: Eval[]; pool: Eval[]; confirmed: Eval[]; K: number;
  moved: boolean; from: string; to: string;
  result: Eval | null;
  /** 這一步之後的現行對打（紅方勝率等）。 */
  pair: { red: string; blue: string; redWin: number; threeBlue: number; dist: number; merlinPost: number; lockHit?: number; n: number; m?: SideMetrics };
  cycle?: string;
  /** 第 3 輪 PSRO：這一步的元賽局（動之前）、族群大小、加入的打法、它的候選族、各族粗篩最好的剝削、λ 掃描、演化搜尋的 σ。 */
  psro?: {
    nash: { red: number[]; blue: number[]; value: number }; pop: [number, number]; added?: string; fam?: string;
    families: Record<string, { n: number; best: number; bestName: string }>;
    lambdaPick: { lambda: number; name: string; gain: number; dkl: number; fam?: string }[];
    sigma: number; nashAfter?: { red: number[]; blue: number[]; value: number }; refKl: number;
    /** 第 3 輪新族（不含 r2）每個候選在粗篩的結果（同一格只留讀鎖最好的）＋資訊診斷：給 `docs/ai/rsi/PAPERS.md` 逐族對照。 */
    rows?: FamRow[];
  };
}
interface FamRow {
  fam: string; atom?: string; kind: string; name: string; n: number; nDiff: number; gain: number; lo: number; hi: number; kl: number;
  merlinPost: number; merlinBits?: number; merlinSignalBits?: number; redPostFail: number; redBits?: number;
  vRed: [number, number, number]; vBlue: [number, number, number];
}
interface Pending {
  cands: Cand[];
  opp: { strat: Strat; mix: Strat[] | null };
  /** PSRO：動的一方的參照是自己的元賽局混合（每一格的打法）；null = 單一打法。 */
  refMix?: Strat[] | null;
  /** PSRO：新成員加進族群後補矩陣的格子 [紅 i, 藍 j]。 */
  fill?: [number, number][];
  screen?: Eval[];
  finalists?: string[];
  confirm?: Eval[];
  big?: string[];
  noops?: number;
}
export interface State {
  version: 1; round: string; seedBase: string;
  maxSteps: number; screenGames: number; confirmGames: number; bigGames: number; bigGap: number; finalists: number; probe: number;
  step: number; mover: SideName; mode: 'ibr' | 'fp'; streak: number;
  red: { current: Strat; history: Strat[] }; blue: { current: Strat; history: Strat[] };
  lastSingles: Record<SideName, { atom: string; gain: number }[]>;
  phase: 'idle' | 'screen' | 'confirm' | 'big' | 'fill';
  pending?: Pending;
  log: StepLog[]; cycles: string[]; done: boolean; reason?: string;
  /** 第 3 輪：'psro' = 族群＋受限元賽局 Nash＋最佳回應（含演化搜尋、KL 正則化）；沒寫 = 'ibr'（第 1、2 輪的輪流最佳回應）。 */
  algo?: 'ibr' | 'psro';
  pop?: { red: Strat[]; blue: Strat[] };
  /** 紅方勝率矩陣 M[紅 i][藍 j]（NaN = 還沒量）與局數。 */
  M?: number[][]; Mn?: number[][];
  nash?: { red: number[]; blue: number[]; value: number };
  /** piKL：選最佳回應的分數 = 剝削 − λ ×（KL 候選 − KL 參照）；λ 單位 = 勝率／nat。 */
  lambda?: number;
  /** piKL 的 KL 參照：'top' = 前 20% 玩家的表（站長 2026-12-05），'all' = 全部真人。 */
  klAnchor?: 'all' | 'top';
  es?: { n: number; sigma: Record<SideName, number> };
  fillGames?: number;
}

const argv = process.argv.slice(2);
const arg = (name: string, d?: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : d; };
const other = (s: SideName): SideName => (s === 'red' ? 'blue' : 'red');

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** 成對差 b − a 的平均與 95% 區間（重抽樣 1000 次，固定種子）。 */
export function pairedCI(a: readonly number[], b: readonly number[], B = 1000): [number, number, number] {
  const n = a.length;
  if (n === 0) return [0, 0, 0];
  const d = a.map((x, k) => b[k] - x);
  const mean = d.reduce((s, x) => s + x, 0) / n;
  if (d.every((x) => x === 0)) return [0, 0, 0];
  const rnd = mulberry(1203);
  const bs: number[] = [];
  for (let k = 0; k < B; k++) { let s = 0; for (let t = 0; t < n; t++) s += d[Math.floor(rnd() * n)]; bs.push(s / n); }
  bs.sort((x, y) => x - y);
  return [mean, bs[Math.floor(0.025 * B)], bs[Math.floor(0.975 * B)]];
}

export function tvDistance(o: readonly number[], ref: { threeRed: number; merlinKilled: number; threeBlue: number }): number {
  const n = o.length || 1;
  const c = [0, 0, 0];
  for (const x of o) c[x]++;
  return 0.5 * (Math.abs(c[0] / n - ref.threeRed) + Math.abs(c[1] / n - ref.merlinKilled) + Math.abs(c[2] / n - ref.threeBlue));
}

type Cells = Map<string, Map<number, SimRow>>;

export function loadDirs(dirs: readonly string[]): Cells {
  const cells: Cells = new Map();
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    const files = (fs.readdirSync(dir, { recursive: true } as never) as unknown as string[]).map(String).filter((f) => f.endsWith('.json'));
    for (const f of files) {
      const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { cells?: Record<string, SimRow[]> };
      for (const [k, rows] of Object.entries(d.cells ?? {})) {
        const m = cells.get(k) ?? new Map<number, SimRow>();
        cells.set(k, m);
        for (const r of rows) m.set(r[0], r);
      }
    }
  }
  return cells;
}

interface CellData { games: number[]; outcome: Map<number, number>; hash: Map<number, string>; rg: Map<number, ReplayGame | null>; tables: [LockTable, LockTable] }

function cellData(cells: Cells, key: string, games: readonly number[]): CellData {
  const m = cells.get(key);
  if (!m) throw new Error(`missing cell ${key}`);
  const outcome = new Map<number, number>(); const hash = new Map<number, string>(); const rg = new Map<number, ReplayGame | null>();
  const pool: ReplayGame[][] = [[], []];
  for (const g of games) {
    const r = m.get(g);
    if (!r) continue;
    outcome.set(g, r[1]); hash.set(g, r[2]);
    const x = r[3] ? gameOfCompact(`${key}#${g}`, r[3]) : null;
    rg.set(g, x);
    if (x) pool[g % 2].push(x);
  }
  return { games: games.filter((g) => m.has(g)), outcome, hash, rg, tables: [fitLockTable(pool[1]), fitLockTable(pool[0])] };
}

/** 一局在讀鎖 τ 下的結局（null = 原本的刺客）。 */
function outcomeWithLock(d: CellData, g: number, tau: number | null): number {
  const o = d.outcome.get(g)!;
  const x = d.rg.get(g);
  if (tau === null || !x || !reachedAssassination(x)) return o;
  const pick = lockPickIfSure(d.tables[g % 2], x, tau);
  if (pick === null) return o;
  return pick === x.seatRoles.indexOf('merlin') + 1 ? 1 : 2;
}

interface Variant { id: string; name: string; cell: string; tauAt: (g: number) => number | null; kind?: string; atom?: string; pool?: boolean; fam?: string; lockTau: number | null }

/** 每個變體對參照的評估（同一批局：每一組都有的局）。 */
/**
 * 站長 12/03「內黑 < 外白 < 正常」：候選的票要守這個順序。現行（參考格）已經不守時（真人藍方的內黑也比外白多，見 human_metrics.json），
 * 候選不能比現行更不守（違反量多 0.2pp 以上就不行）。
 */
export function voteOrderAllowed(mover: SideName, cand: SideMetrics, ref: SideMetrics): boolean {
  const c = voteOrderGap(mover === 'red' ? cand.vRed : cand.vBlue);
  const r = voteOrderGap(mover === 'red' ? ref.vRed : ref.vBlue);
  return c === 0 || c <= r + 0.002;
}

export function evaluate(cells: Cells, ref: Variant, variants: readonly Variant[], mover: SideName,
  gates: { threeRed: number; merlinKilled: number; threeBlue: number }): Eval[] {
  const keys = [...new Set([ref.cell, ...variants.map((v) => v.cell)])];
  const data = new Map<string, CellData>();
  const refRows = cells.get(ref.cell);
  if (!refRows) throw new Error(`missing reference cell ${ref.cell}`);
  const allGames = [...refRows.keys()].sort((a, b) => a - b);
  for (const k of keys) data.set(k, cellData(cells, k, allGames));
  const refD = data.get(ref.cell)!;
  const metrics = new Map<string, SideMetrics>();
  const metricsOf = (cell: string): SideMetrics => {
    const got = metrics.get(cell);
    if (got) return got;
    const d = data.get(cell)!;
    const gs = d.games.filter((g) => refD.outcome.has(g)).map((g) => d.rg.get(g)).filter((x): x is ReplayGame => !!x);
    const m = sideMetrics(gs);
    metrics.set(cell, m);
    return m;
  };
  const one = (v: Variant): Eval => {
    const d = data.get(v.cell)!;
    const G = d.games.filter((g) => refD.outcome.has(g));
    const oRef = G.map((g) => outcomeWithLock(refD, g, ref.tauAt(g)));
    const o = G.map((g) => outcomeWithLock(d, g, v.tauAt(g)));
    const winRef = oRef.map((x): number => (x < 2 ? 1 : 0));
    const win = o.map((x): number => (x < 2 ? 1 : 0));
    const [m, lo, hi] = mover === 'red' ? pairedCI(winRef, win) : pairedCI(win, winRef);
    let reached = 0; let post = 0; let lockHit = 0; let engineHit = 0;
    for (const g of G) {
      const x = d.rg.get(g);
      if (!x || !reachedAssassination(x)) continue;
      const t = d.tables[g % 2];
      const merlin = x.seatRoles.indexOf('merlin') + 1;
      reached++; post += merlinPosterior(t, x);
      if (lockPick(t, x) === merlin) lockHit++;
      if (x.assassinTargetSeat === merlin) engineHit++;
    }
    const n = G.length || 1;
    return {
      id: v.id, name: v.name, cell: v.cell, lockTau: v.lockTau, kind: v.kind, atom: v.atom, pool: v.pool,
      n: G.length, redWin: win.reduce((s, x) => s + x, 0) / n,
      threeRed: o.filter((x) => x === 0).length / n, killed: o.filter((x) => x === 1).length / n, threeBlue: o.filter((x) => x === 2).length / n,
      dist: tvDistance(o, gates), gain: m, lo, hi,
      nDiff: G.filter((g) => d.hash.get(g) !== refD.hash.get(g)).length,
      reached, merlinPost: reached ? post / reached : 0, lockHit: reached ? lockHit / reached : 0, engineHit: reached ? engineHit / reached : 0,
      m: metricsOf(v.cell), voteOrder: voteOrderAllowed(mover, metricsOf(v.cell), metricsOf(ref.cell)),
    };
  };
  return [one(ref), ...variants.map(one)].map((e) => ({ ...e, fam: variants.find((v) => v.id === e.id && v.cell === e.cell)?.fam }));
}

// ───────────────────────── 狀態機 ─────────────────────────

/** 每個開關值都要過 `parseTuningFlag`（清單打錯的值不能讓整步的對打全部失敗）。 */
export function validFlags(f: Flags): boolean {
  try {
    for (const [k, v] of Object.entries(f)) parseTuningFlag(`${k}=${v}`);
    return true;
  } catch {
    return false;
  }
}

const DEFAULT_STRAT = (cat: Catalog, side: SideName): Strat => makeStrat(cat[side], {}, null);

export function initState(cat: Catalog, opts: { round: string; seedBase: string; maxSteps?: number; from?: State; algo?: 'ibr' | 'psro'; lambda?: number; esN?: number; klAnchor?: 'all' | 'top' }): State {
  const red = opts.from ? opts.from.red.current : DEFAULT_STRAT(cat, 'red');
  const blue = opts.from ? opts.from.blue.current : DEFAULT_STRAT(cat, 'blue');
  const algo = opts.algo ?? opts.from?.algo ?? 'ibr';
  const psro: Partial<State> = algo !== 'psro' ? {} : opts.from?.algo === 'psro' && opts.from.pop
    // 接著上一輪的族群、矩陣、Nash（持續強化：族群只會長大）
    ? { algo, pop: opts.from.pop, M: opts.from.M, Mn: opts.from.Mn, nash: opts.from.nash, lambda: opts.lambda ?? opts.from.lambda ?? 1, klAnchor: opts.klAnchor ?? opts.from.klAnchor ?? 'all', es: { n: opts.esN ?? opts.from.es?.n ?? 6, sigma: opts.from.es?.sigma ?? { red: 0.2, blue: 0.2 } }, fillGames: opts.from.fillGames ?? 2000 }
    : { algo, pop: { red: [red], blue: [blue] }, M: [[NaN]], Mn: [[0]], nash: { red: [1], blue: [1], value: NaN }, lambda: opts.lambda ?? 1, klAnchor: opts.klAnchor ?? 'all', es: { n: opts.esN ?? 6, sigma: { red: 0.2, blue: 0.2 } }, fillGames: 2000 };
  return {
    ...psro,
    version: 1, round: opts.round, seedBase: opts.seedBase,
    maxSteps: opts.maxSteps ?? 10, screenGames: 2000, confirmGames: 3000, bigGames: 20000, bigGap: 0.015, finalists: 3, probe: 6,
    step: 0, mover: 'red', mode: 'ibr', streak: 0,
    red: { current: red, history: [red] }, blue: { current: blue, history: [blue] },
    lastSingles: opts.from ? opts.from.lastSingles : { red: [], blue: [] },
    phase: 'idle', log: [], cycles: [], done: false,
  };
}

function uniq(xs: Strat[]): Strat[] { const seen = new Set<string>(); return xs.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true))); }

/** 對手：現行（ibr）或歷史上所有打法的平均（fp）。 */
/** PSRO：一方的元賽局混合 → 對打用的格子（單一打法時 mix = null）。 */
export function mixtureOf(st: State, side: SideName): { strat: Strat; mix: Strat[] | null } {
  const pop = st.pop![side];
  const w = st.nash![side];
  const idx = slotsOf(w, 20);
  const members = [...new Set(idx)];
  if (members.length <= 1) return { strat: pop[members[0] ?? 0], mix: null };
  const mix = idx.map((i) => pop[i]);
  const name = members.map((i) => `${pop[i].name}×${(w[i]).toFixed(2)}`).join('／');
  return { strat: { id: `mix(${members.map((i) => `${pop[i].id}@${w[i].toFixed(3)}`).join(' ; ')})`, name: `混合(${name})`, flags: {}, lockTau: null }, mix };
}

function opponentOf(st: State): { strat: Strat; mix: Strat[] | null } {
  if (st.algo === 'psro') return mixtureOf(st, other(st.mover));
  const o = st[other(st.mover)];
  if (st.mode === 'fp') {
    const mix = uniq(o.history);
    if (mix.length > 1) return { strat: { id: `mix(${mix.map((x) => x.id).join(' ; ')})`, name: `平均(${mix.map((x) => x.name).join('／')})`, flags: {}, lockTau: null }, mix };
  }
  return { strat: o.current, mix: null };
}

function simStratOf(id: string, s: Strat, mix: Strat[] | null): IbrStrat {
  return mix ? { id, flags: {}, mix: mix.map((m) => ({ flags: m.flags })) } : { id, flags: s.flags };
}

/** 動的一方的候選開關組（依序 c0 = 現行、c1…）→ 對打設定。 */
function simConfig(st: State, seed: string, start: number, games: number, candIdx: number[], probe: number): IbrSimConfig {
  const p = st.pending!;
  const opp = simStratOf('opp', p.opp.strat, p.opp.mix);
  const mine: IbrStrat[] = candIdx.map((i) => (i === 0 && p.refMix ? { id: 'c0', flags: {}, mix: p.refMix.map((m) => ({ flags: m.flags })) } : { id: `c${i}`, flags: p.cands[i].strat.flags }));
  const cells: [string, string][] = mine.map((m) => (st.mover === 'red' ? [m.id, 'opp'] : ['opp', m.id]));
  return st.mover === 'red'
    ? { seed, start, games, red: mine, blue: [opp], cells, probe }
    : { seed, start, games, red: [opp], blue: mine, cells, probe };
}

/** 變體：紅方動時每組開關 × 讀鎖 τ；藍方動時讀鎖照紅方（對手）的設定。 */
function variantsOf(st: State, cat: Catalog, candIdx: number[]): { ref: Variant; vars: Variant[] } {
  const p = st.pending!;
  const cellOf = (i: number): string => (st.mover === 'red' ? `c${i}|opp` : `opp|c${i}`);
  const rm = p.refMix ?? null;
  if (st.mover === 'red') {
    const cur = rm ? p.cands[0].strat : st.red.current;
    const ref: Variant = { id: cur.id, name: cur.name, cell: cellOf(0), tauAt: rm ? (g) => rm[g % rm.length].lockTau : () => cur.lockTau, lockTau: rm ? null : cur.lockTau, kind: 'current' };
    const vars: Variant[] = [];
    for (const i of candIdx) {
      if (i === 0 && rm) continue;
      const c = p.cands[i];
      for (const v of lockVariants(cat, c.strat)) {
        if (v.id === ref.id) continue;
        vars.push({ id: v.id, name: v.name, cell: cellOf(i), tauAt: () => v.lockTau, lockTau: v.lockTau, kind: c.kind, atom: c.atom, pool: c.pool, fam: c.fam });
      }
    }
    return { ref, vars };
  }
  const mix = p.opp.mix;
  const tauAt = (g: number): number | null => (mix ? mix[g % mix.length].lockTau : p.opp.strat.lockTau);
  const cur = rm ? p.cands[0].strat : st.blue.current;
  const ref: Variant = { id: cur.id, name: cur.name, cell: cellOf(0), tauAt, lockTau: null, kind: 'current' };
  const vars = candIdx.filter((i) => i !== 0).map((i): Variant => {
    const c = p.cands[i];
    return { id: c.strat.id, name: c.strat.name, cell: cellOf(i), tauAt, lockTau: null, kind: c.kind, atom: c.atom, pool: c.pool, fam: c.fam };
  });
  return { ref, vars };
}

function candIndexOfVariant(st: State, ev: Eval): number { return Number(ev.cell.split('|')[st.mover === 'red' ? 0 : 1].slice(1)); }

function gatesRef(): { threeRed: number; merlinKilled: number; threeBlue: number } {
  const g = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../../docs/ai/rsi/gates.json'), 'utf8')) as { reference: { threeRed: number; merlinKilled: number; threeBlue: number } };
  return g.reference;
}

export interface AdvanceOut { phase: State['phase'] | 'done'; cfg: IbrSimConfig | null; games: number }

/** 讀這一階段的結果（有的話）→ 決定下一階段，回傳下一個對打設定。 */
export function advance(st: State, cat: Catalog, cells: Cells | null, gates = gatesRef()): AdvanceOut {
  const seed = (ph: string): string => `${st.seedBase}|s${st.step + 1}|${ph}`;
  const total = (cfg: IbrSimConfig): number => cfg.cells.length * (cfg.games - (cfg.start ?? 0));
  if (st.done) return { phase: 'done', cfg: null, games: 0 };
  if (st.phase === 'idle') {
    const mover = st.mover;
    if (st.algo === 'psro') {
      // 最佳回應對手的元賽局混合；候選從自己族群裡權重最大的那一個出發（清單＋演化搜尋），參照 = 自己的元賽局混合。
      const w = st.nash![mover];
      const base = st.pop![mover][w.indexOf(Math.max(...w))];
      const es = st.es && st.es.n > 0 ? { n: st.es.n, sigma: st.es.sigma[mover], seed: `${st.seedBase}|s${st.step + 1}|es` } : undefined;
      let cands = generateCandidates(mover, base, cat, st.lastSingles[mover], es).filter((c) => validFlags(c.strat.flags));
      const mine = mixtureOf(st, mover);
      if (mine.mix) cands = [{ strat: mine.strat, kind: 'current', pool: false }, { ...cands[0], kind: 'base' }, ...cands.slice(1)];
      st.pending = { cands, opp: opponentOf(st), refMix: mine.mix };
    } else {
      const cands = generateCandidates(mover, st[mover].current, cat, st.lastSingles[mover]).filter((c) => validFlags(c.strat.flags));
      st.pending = { cands, opp: opponentOf(st) };
    }
    const cands = st.pending.cands;
    st.phase = 'screen';
    const cfg = simConfig(st, seed('screen'), 0, st.screenGames, cands.map((_, i) => i), st.probe);
    return { phase: 'screen', cfg, games: total(cfg) };
  }
  const p = st.pending!;
  if (!cells) throw new Error(`phase ${st.phase} needs --in`);
  if (st.phase === 'fill') return finishFill(st, cells);
  const sc = (e: Eval, ref: Eval): number => scoreKl(st, e, ref);
  // 勝出 = 照 piKL 分數排序後，第一個本身顯著（成對區間 > 0）且分數 > 0 的候選。
  // （第 3 輪重跑第 5 步：分數最高的是 KL 降很多、但剝削不顯著的候選，舊寫法只看第一名 → 顯著的 +0.7 被略過。）
  const winnerOf = (fin: readonly Eval[], ref: Eval): Eval | null => fin.find((e) => e.lo > 0 && sc(e, ref) > 0) ?? null;
  if (st.phase === 'screen') {
    const idx = p.cands.map((_, i) => i).filter((i) => cells.has(st.mover === 'red' ? `c${i}|opp` : `opp|c${i}`) && (cells.get(st.mover === 'red' ? `c${i}|opp` : `opp|c${i}`)!.size > 0));
    const { ref, vars } = variantsOf(st, cat, idx);
    const evs = evaluate(cells, ref, vars, st.mover, gates);
    p.screen = evs;
    // 單獨加進來的每一項的剝削量（下一次組合用）
    st.lastSingles[st.mover] = evs.filter((e) => e.kind === 'add' && e.atom && e.lockTau === (st.mover === 'red' ? st.red.current.lockTau : null))
      .map((e) => ({ atom: e.atom!, gain: e.gain }));
    // 至少要有粗篩局數的 1/4（大部分份都提早停的候選只剩幾十局，點估計是雜訊）。
    // 動的那一方的票要守「內黑 < 外白 < 正常」（站長 12/03；和真人的距離只記錄、不排除，這一條是硬的順序）。
    // 第 3 輪 piKL：排序用 剝削 − λ × ΔKL（λ = 0 時跟第 1、2 輪一樣）。
    const alive = evs.slice(1).filter((e) => e.gain > 0 && sc(e, evs[0]) > 0 && e.n >= st.screenGames / 4 && e.voteOrder !== false && (e.nDiff > 0 || e.lockTau !== evs[0].lockTau)).sort((a, b) => sc(b, evs[0]) - sc(a, evs[0]));
    p.finalists = alive.slice(0, st.finalists).map((e) => e.id);
    p.noops = (p.cands.length - idx.length) + idx.filter((i) => i > 0).filter((i) => {
      const e = evs.find((x) => x.cell === (st.mover === 'red' ? `c${i}|opp` : `opp|c${i}`) && x.lockTau === evs[0].lockTau);
      return !e || e.nDiff === 0;
    }).length;
    if (p.finalists.length === 0) return finishStep(st, cat, null, evs, [], 0);
    st.phase = 'confirm';
    const ci = [...new Set([0, ...p.finalists.map((id) => candIndexOfVariant(st, evs.find((e) => e.id === id)!))])];
    const cfg = simConfig(st, seed('confirm'), 0, st.confirmGames, ci, 0);
    return { phase: 'confirm', cfg, games: total(cfg) };
  }
  const finalistVariants = (ids: readonly string[]): Eval[] => {
    const idx = [...new Set([0, ...ids.map((id) => candIndexOfVariant(st, p.screen!.find((e) => e.id === id)!))])];
    const { ref, vars } = variantsOf(st, cat, idx);
    const evs = evaluate(cells, ref, vars.filter((v) => ids.includes(v.id)), st.mover, gates);
    return evs;
  };
  if (st.phase === 'confirm') {
    const evs = finalistVariants(p.finalists!);
    p.confirm = evs;
    const fin = evs.slice(1).sort((a, b) => sc(b, evs[0]) - sc(a, evs[0]));
    const best = fin.find((e) => e.gain > 0) ?? fin[0]; // 只有正的剝削才值得加打
    const needBig = best && best.gain > 0 && (best.lo <= 0 || best.gain < st.bigGap || fin.slice(1).some((e) => e.gain > 0 && sc(best, evs[0]) - sc(e, evs[0]) <= st.bigGap));
    if (!needBig) return finishStep(st, cat, winnerOf(fin, evs[0]), p.screen!, evs, st.confirmGames);
    p.big = fin.filter((e) => e.gain > 0 && sc(best, evs[0]) - sc(e, evs[0]) <= st.bigGap).map((e) => e.id);
    st.phase = 'big';
    const ci = [...new Set([0, ...p.big.map((id) => candIndexOfVariant(st, p.screen!.find((e) => e.id === id)!))])];
    const cfg = simConfig(st, seed('confirm'), st.confirmGames, st.bigGames, ci, 0);
    return { phase: 'big', cfg, games: total(cfg) };
  }
  // big：確認的局（0..confirmGames−1）＋加打的局一起算
  const evs = finalistVariants(p.big!);
  const fin = evs.slice(1).sort((a, b) => sc(b, evs[0]) - sc(a, evs[0]));
  return finishStep(st, cat, winnerOf(fin, evs[0]), p.screen!, [...evs, ...(p.confirm ?? []).slice(1).filter((e) => !p.big!.includes(e.id))], st.bigGames);
}

/** 動的那一方的 KL（nat／決定）。 */
export function klOf(mover: SideName, e: Eval, anchor: 'all' | 'top' = 'all'): number {
  const m = e.m;
  if (anchor === 'top') return (mover === 'red' ? m?.klRedTop ?? m?.klRed : m?.klBlueTop ?? m?.klBlue) ?? 0;
  return (mover === 'red' ? m?.klRed : m?.klBlue) ?? 0;
}

/** piKL（Jacob et al. 2022）：剝削 − λ ×（KL 候選 − KL 參照）。λ 沒設 = 0。 */
export function scoreKl(st: Pick<State, 'mover' | 'lambda' | 'klAnchor'>, e: Eval, ref: Eval, lambda = st.lambda ?? 0): number {
  return e.gain - lambda * (klOf(st.mover, e, st.klAnchor) - klOf(st.mover, ref, st.klAnchor));
}

export const LAMBDA_SWEEP = [0, 0.5, 1, 2, 4];

/** PSRO 一步的結尾：有顯著的最佳回應 → 加進族群、補矩陣（fill）；沒有 → 這一方這一步不動。 */
function finishPsro(st: State, cat: Catalog, winner: Eval | null, screen: Eval[], confirmed: Eval[], K: number): AdvanceOut {
  const mover = st.mover;
  const p = st.pending!;
  const ref = confirmed[0] ?? screen[0];
  const families: Record<string, { n: number; best: number; bestName: string }> = {};
  const seenCell = new Set<string>();
  for (const e of screen.slice(1)) {
    const f = e.fam ?? 'r2';
    const x = families[f] ?? { n: 0, best: -Infinity, bestName: '' };
    families[f] = x;
    if (!seenCell.has(e.cell)) { seenCell.add(e.cell); x.n++; }
    if (e.n >= st.screenGames / 4 && e.gain > x.best) { x.best = e.gain; x.bestName = e.name; }
  }
  const pool = screen.slice(1).filter((e) => e.n >= st.screenGames / 4 && e.voteOrder !== false);
  const lambdaPick = LAMBDA_SWEEP.map((lambda) => {
    const b = [...pool].sort((x, y) => scoreKl(st, y, screen[0], lambda) - scoreKl(st, x, screen[0], lambda))[0];
    return b ? { lambda, name: b.name, gain: b.gain, dkl: klOf(mover, b, st.klAnchor) - klOf(mover, screen[0], st.klAnchor), fam: b.fam } : { lambda, name: '—', gain: 0, dkl: 0 };
  });
  let to: Strat | null = null;
  let cycle: string | undefined;
  if (winner) {
    const ci = candIndexOfVariant(st, winner);
    to = makeStrat(cat[mover], p.cands[ci].strat.flags, mover === 'red' ? winner.lockTau : null);
    if (st.pop![mover].some((h) => h.id === to!.id)) {
      cycle = `${side(mover)}第 ${st.step + 1} 步的最佳回應「${to.name}」已經在族群裡（元賽局權重 0 → 量到的勝過是雜訊），不加`;
      st.cycles.push(cycle);
      to = null;
    }
  }
  if (st.es) st.es.sigma[mover] = Math.min(0.5, Math.max(0.05, st.es.sigma[mover] * (to && winner?.kind === 'es' ? 1.5 : 0.85)));
  const fam = winner ? (winner.fam ?? 'r2') : undefined;
  const bestOfCell = new Map<string, Eval>();
  for (const e of screen.slice(1)) {
    if ((e.fam ?? 'r2') === 'r2') continue;
    const b = bestOfCell.get(e.cell);
    if (!b || e.gain > b.gain) bestOfCell.set(e.cell, e);
  }
  const vf = (v: SideMetrics['vRed'] | undefined): [number, number, number] => (v ? [v.normal, v.outer, v.inner] : [0, 0, 0]);
  const rows: FamRow[] = [...bestOfCell.values()].map((e) => ({
    fam: e.fam ?? 'r2', atom: e.atom, kind: e.kind ?? '', name: e.name, n: e.n, nDiff: e.nDiff, gain: e.gain, lo: e.lo, hi: e.hi, kl: klOf(mover, e, st.klAnchor),
    merlinPost: e.merlinPost, merlinBits: e.m?.merlinBits, merlinSignalBits: e.m?.merlinSignalBits, redPostFail: e.m?.redPostFail ?? 0, redBits: e.m?.redBits,
    vRed: vf(e.m?.vRed), vBlue: vf(e.m?.vBlue),
  }));
  const nash = { red: [...st.nash!.red], blue: [...st.nash!.blue], value: st.nash!.value };
  st.log.push({
    step: st.step + 1, mover, mode: st.mode, opponent: p.opp.strat.name,
    screened: p.cands.length - 1, noops: p.noops ?? 0,
    screenTop: screen.slice(1).sort((a, b) => scoreKl(st, b, screen[0]) - scoreKl(st, a, screen[0])).slice(0, 8), pool: poolRows(screen.slice(1).sort((a, b) => b.gain - a.gain)), confirmed, K,
    moved: !!to, from: p.cands[0].strat.name, to: to ? to.name : p.cands[0].strat.name, result: to ? winner : null,
    pair: { red: mover === 'red' ? p.cands[0].strat.name : p.opp.strat.name, blue: mover === 'blue' ? p.cands[0].strat.name : p.opp.strat.name, redWin: ref.redWin, threeBlue: ref.threeBlue, dist: ref.dist, merlinPost: ref.merlinPost, lockHit: ref.lockHit, n: ref.n, m: ref.m },
    cycle,
    psro: { nash, pop: [st.pop!.red.length, st.pop!.blue.length], added: to?.name, fam: to ? fam : undefined, families, lambdaPick, sigma: st.es?.sigma[mover] ?? 0, refKl: klOf(mover, ref, st.klAnchor), rows },
  });
  if (to) {
    st.pop![mover].push(to);
    st[mover].history.push(to);
    if (mover === 'red') { st.M!.push(st.pop!.blue.map(() => NaN)); st.Mn!.push(st.pop!.blue.map(() => 0)); }
    else { st.M!.forEach((r) => r.push(NaN)); st.Mn!.forEach((r) => r.push(0)); }
    const fill: [number, number][] = [];
    st.Mn!.forEach((r, i) => r.forEach((n, j) => { if (n === 0) fill.push([i, j]); }));
    p.fill = fill;
    st.streak = 0;
    st.phase = 'fill';
    const red = st.pop!.red.map((x, i): IbrStrat => ({ id: `r${i}`, flags: x.flags }));
    const blue = st.pop!.blue.map((x, j): IbrStrat => ({ id: `b${j}`, flags: x.flags }));
    const cfg: IbrSimConfig = { seed: `${st.seedBase}|s${st.step + 1}|fill`, start: 0, games: st.fillGames ?? 2000, red, blue, cells: fill.map(([i, j]) => [`r${i}`, `b${j}`]), probe: 0 };
    return { phase: 'fill', cfg, games: cfg.cells.length * cfg.games };
  }
  st.streak++;
  return nextStep(st);
}

function nextStep(st: State): AdvanceOut {
  st.step++;
  st.mover = other(st.mover);
  st.phase = 'idle';
  st.pending = undefined;
  if (st.streak >= 2) { st.done = true; st.reason = st.algo === 'psro' ? '收斂：紅方、藍方各連續一步都找不到顯著勝過對手元賽局混合的最佳回應（受限元賽局的 Nash 在擴大後的策略空間裡也剝削不到）' : '收斂：紅方、藍方各連續一步都找不到顯著的剝削'; }
  else if (st.step >= st.maxSteps) { st.done = true; st.reason = `到了最多 ${st.maxSteps} 步`; }
  return { phase: st.done ? 'done' : 'idle', cfg: null, games: 0 };
}

/** PSRO：補完矩陣 → 重算受限元賽局的 Nash → 換對方。 */
function finishFill(st: State, cells: Cells): AdvanceOut {
  const p = st.pending!;
  for (const [i, j] of p.fill ?? []) {
    const key = `r${i}|b${j}`;
    const m = cells.get(key);
    if (!m || m.size === 0) throw new Error(`missing fill cell ${key}`);
    const d = cellData(cells, key, [...m.keys()].sort((a, b) => a - b));
    const tau = st.pop!.red[i].lockTau;
    let w = 0;
    for (const g of d.games) if (outcomeWithLock(d, g, tau) < 2) w++;
    st.M![i][j] = w / Math.max(1, d.games.length);
    st.Mn![i][j] = d.games.length;
  }
  const sol = solveZeroSum(st.M!);
  const red = prune(sol.x); const blue = prune(sol.y);
  const value = st.M!.reduce((a, r, i) => a + red[i] * r.reduce((b, v, j) => b + (Number.isFinite(v) ? v : 0.5) * blue[j], 0), 0);
  st.nash = { red, blue, value };
  st.red.current = st.pop!.red[red.indexOf(Math.max(...red))];
  st.blue.current = st.pop!.blue[blue.indexOf(Math.max(...blue))];
  const last = st.log[st.log.length - 1];
  if (last?.psro) last.psro.nashAfter = { red: [...red], blue: [...blue], value };
  return nextStep(st);
}

function finishStep(st: State, cat: Catalog, winner: Eval | null, screen: Eval[], confirmed: Eval[], K: number): AdvanceOut {
  if (st.algo === 'psro') return finishPsro(st, cat, winner, screen, confirmed, K);
  const mover = st.mover;
  const p = st.pending!;
  const from = st[mover].current;
  const ref = (confirmed[0] ?? screen[0]);
  let to = from;
  let cycle: string | undefined;
  if (winner) {
    const ci = candIndexOfVariant(st, winner);
    to = makeStrat(cat[mover], p.cands[ci].strat.flags, mover === 'red' ? winner.lockTau : null);
    if (st[mover].history.some((h) => h.id === to.id)) {
      cycle = `${mover === 'red' ? '紅方' : '藍方'}第 ${st.step + 1} 步換回以前用過的「${to.name}」→ 改用虛擬對局（回應對手歷史打法的平均）`;
      st.cycles.push(cycle);
      st.mode = 'fp';
    }
    st[mover].current = to;
    st[mover].history.push(to);
    st.streak = 0;
  } else {
    st.streak++;
  }
  const res = winner ?? ref;
  const red = mover === 'red' ? to : st.red.current;
  const blue = mover === 'blue' ? to : st.blue.current;
  const screenSorted = screen.slice(1).sort((a, b) => b.gain - a.gain);
  st.log.push({
    step: st.step + 1, mover, mode: st.mode, opponent: p.opp.strat.name,
    screened: p.cands.length - 1, noops: p.noops ?? 0,
    screenTop: screenSorted.slice(0, 6), pool: poolRows(screenSorted), confirmed, K,
    moved: !!winner, from: from.name, to: to.name, result: winner,
    pair: { red: red.name, blue: blue.name, redWin: res.redWin, threeBlue: res.threeBlue, dist: res.dist, merlinPost: res.merlinPost, lockHit: res.lockHit, n: res.n, m: res.m },
    cycle,
  });
  st.step++;
  st.mover = other(mover);
  st.phase = 'idle';
  st.pending = undefined;
  if (st.streak >= 2) { st.done = true; st.reason = '收斂：紅方、藍方各連續一步都找不到顯著的剝削'; }
  else if (st.step >= st.maxSteps) { st.done = true; st.reason = `到了最多 ${st.maxSteps} 步`; }
  return { phase: st.done ? 'done' : 'idle', cfg: null, games: 0 };
}

// ───────────────────────── 報表 ─────────────────────────

const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;
const pp = (x: number): string => `${x >= 0 ? '+' : ''}${(100 * x).toFixed(1)}`;
const ci = (e: Eval): string => `${pp(e.gain)} [${pp(e.lo)}, ${pp(e.hi)}]`;
const side = (s: SideName): string => (s === 'red' ? '紅方' : '藍方');

export function flagDiff(s: Strat): string {
  const ks = Object.keys(s.flags).sort();
  const parts = ks.map((k) => `\`${k}=${typeof s.flags[k] === 'boolean' ? (s.flags[k] ? 'true' : 'false') : s.flags[k]}\``);
  if (s.lockTau !== null) parts.push(`讀鎖的刺客 τ=${s.lockTau}（還不是引擎開關）`);
  return parts.length ? parts.join('、') : '（跟預設一樣）';
}

const vf = (f: VoteFreq | undefined): string => (f ? `${(100 * f.normal).toFixed(1)}／${(100 * f.outer).toFixed(1)}／${(100 * f.inner).toFixed(1)}` : '—');
const mx = (m: SideMetrics | undefined, k: 'percivalPost' | 'merlinAbility' | 'redPostFail' | 'sabotage'): string => (m ? pct(m[k]) : '—');

export interface ReportExtra {
  /** PSRO 的報告要用清單標族群成員的候選族。 */
  cat?: Catalog;
  human?: { all: SideMetrics & { games: number }; strong: SideMetrics & { games: number } };
  anchors?: { anchors: { anchor: string; blueWin: number; threeBlue: number; assassinHit: number }[] };
}

/** 混同／混合候選：每一組開關留讀鎖門檻最好的那一個，全部列（不只前幾名），報告才看得到每一個混同候選的結果。 */
function poolRows(sorted: readonly Eval[]): Eval[] {
  const seen = new Set<string>();
  return sorted.filter((e) => e.pool && !seen.has(e.cell) && (seen.add(e.cell), true));
}

const b3 = (x: number | undefined): string => (x === undefined || !Number.isFinite(x) ? '—' : x.toFixed(3));
const FAM: Record<string, string> = { r2: '第 2 輪原有', human: '真人模仿', wiki: '百科', piKL: 'piKL', cheapTalk: '兩個聽眾的廉價訊息', persuasion: '貝氏說服（忠臣雜訊）', rebel: '公開信念（ReBeL）', conv: '慣例價值（藍方關掉慣例）', es: '演化搜尋（連續參數）', recon: '二階視角（ReCon）', tiers: '真人分層（前 20% 學、後 20% 避）', within: '梅林學忠臣（站長 12/05）' };
const famName = (f: string | undefined): string => (f ? FAM[f] ?? f : '—');

/** 一個打法用到清單裡哪些候選族。 */
export function familiesOf(cat: Catalog | undefined, side: SideName, s: Strat): string[] {
  if (!cat) return [];
  return [...new Set(atomsIn(cat[side], s.flags).map((a) => a.fam ?? 'r2'))];
}

export function reportPsro(st: State, extra: ReportExtra = {}): string {
  const L: string[] = [];
  const cat = extra.cat;
  L.push(`### 第 ${st.round} 輪（PSRO；種子 \`${st.seedBase}\`）`, '');
  L.push(`每一步：動的一方對**對手族群的元賽局 Nash 混合**找最佳回應——候選 = 自己族群裡權重最大的打法 ＋ 清單（新增／挪參數／拿掉／組合）＋ 演化搜尋 ${st.es?.n ?? 0} 個（連續參數加常態雜訊）。`);
  L.push(`參照 = 自己的元賽局混合（同一批種子成對）。粗篩 ${st.screenGames} 局 → 新種子確認 ${st.confirmGames} 局 → 差距小時加到 ${st.bigGames} 局；排序用 piKL 分數 剝削 − λ×ΔKL（λ = ${st.lambda ?? 0} 勝率／nat，KL = 動作分布對真人表；piKL 用的參照 = ${st.klAnchor === 'top' ? '前 20% 玩家的表' : '全部真人的表'}，下表兩種參照都列）。`);
  L.push(`顯著勝過混合（成對 95% 區間不含 0、分數 > 0）→ 加進族群，新成員對對手族群每一個打法各打 ${st.fillGames ?? 2000} 局補矩陣，重算 Nash（權重 < 3% 的去掉）。紅方、藍方各連續一步加不進新成員 → 收斂。`);
  L.push(`狀態：${st.done ? st.reason : `進行中（第 ${st.step + 1} 步，${side(st.mover)}動，階段 ${st.phase}）`}`, '');
  L.push('| 步 | 誰動 | 對手（元賽局混合） | 候選（沒作用） | 演化 σ | 最好的回應（族） | 剝削 vs 自己的混合 [95%] | 局數 | 加入族群 | 族群 紅／藍 | 元賽局值（紅勝率）之後 |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const s of st.log) {
    const best = s.result ?? [...s.confirmed.slice(1)].sort((a, b) => b.gain - a.gain)[0] ?? s.screenTop[0];
    const ps = s.psro;
    L.push(`| ${s.step} | ${side(s.mover)} | ${s.opponent} | ${s.screened}（${s.noops}） | ${ps ? ps.sigma.toFixed(2) : '—'} | ${best ? `${best.name}（${famName(best.fam)}）` : '—'} | ${best ? ci(best) : '—'} | ${s.K || '—'} | ${s.moved ? `**是**（${famName(ps?.fam)}）` : '否'} | ${ps ? `${ps.pop[0] + (s.moved && s.mover === 'red' ? 1 : 0)}／${ps.pop[1] + (s.moved && s.mover === 'blue' ? 1 : 0)}` : '—'} | ${ps?.nashAfter ? pct(ps.nashAfter.value) : ps ? pct(ps.nash.value) : '—'} |`);
  }
  L.push('');
  L.push('差距指標（每一步的參照對打＝兩方的元賽局混合，粗篩那一批局；票 = 正常／外白／內黑 %）：', '');
  L.push('| 步 | 紅方勝率 | 藍方票 | 紅方票 | 紅方出失敗後被認出 | 梅林後驗 | 派西後驗 | 梅林開能力 | 破壞成功率 | 梅林洩漏（位元） | 梅林票的訊號（位元／票） | 紅方出失敗後洩漏（位元） | KL 紅（nat） | KL 藍（nat） | KL 紅對前 20%（nat） | KL 藍對前 20%（nat） |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const s of st.log) {
    const m = s.pair.m;
    L.push(`| ${s.step} | ${pct(s.pair.redWin)} | ${vf(m?.vBlue)} | ${vf(m?.vRed)} | ${mx(m, 'redPostFail')} | ${pct(s.pair.merlinPost)} | ${mx(m, 'percivalPost')} | ${mx(m, 'merlinAbility')} | ${mx(m, 'sabotage')} | ${b3(m?.merlinBits)} | ${b3(m?.merlinSignalBits)} | ${b3(m?.redBits)} | ${b3(m?.klRed)} | ${b3(m?.klBlue)} | ${b3(m?.klRedTop)} | ${b3(m?.klBlueTop)} |`);
  }
  for (const [k, h] of [['真人全部', extra.human?.all], ['真人強者桌', extra.human?.strong]] as const) {
    if (h) L.push(`| ${k}（${h.games} 局） | — | ${vf(h.vBlue)} | ${vf(h.vRed)} | ${pct(h.redPostFail)} | — | ${pct(h.percivalPost)} | ${pct(h.merlinAbility)} | ${pct(h.sabotage)} | ${b3(h.merlinBits)} | ${b3(h.merlinSignalBits)} | ${b3(h.redBits)} | ${b3(h.klRed)} | ${b3(h.klBlue)} | ${b3(h.klRedTop)} | ${b3(h.klBlueTop)} |`);
  }
  L.push('', '（梅林後驗用讀鎖的刺客表；梅林洩漏位元用 `ibrMetrics.ts` 的只讀動作表，兩者是不同的讀者。真人的 KL 是對前一半擬合的表算全部局，所以偏低。）', '');
  const fams = [...new Set(st.log.flatMap((s) => Object.keys(s.psro?.families ?? {})))].sort();
  if (fams.length) {
    L.push('各候選族粗篩最好的剝削（pp；每一族的候選數）：', '');
    L.push(`| 步 | 誰動 | ${fams.map(famName).join(' | ')} |`, `|---|---|${fams.map(() => '---').join('|')}|`);
    for (const s of st.log) {
      const f = s.psro?.families ?? {};
      L.push(`| ${s.step} | ${side(s.mover)} | ${fams.map((k) => (f[k] ? `${f[k].best === -Infinity ? '—' : pp(f[k].best)}（${f[k].n}）` : '')).join(' | ')} |`);
    }
    L.push('');
  }
  L.push('λ 掃描（piKL：粗篩候選裡分數 剝削 − λ×ΔKL 最高的；ΔKL = 候選 − 參照，nat／決定）：', '');
  L.push(`| 步 | 誰動 | ${LAMBDA_SWEEP.map((x) => `λ=${x}`).join(' | ')} |`, `|---|---|${LAMBDA_SWEEP.map(() => '---').join('|')}|`);
  for (const s of st.log) {
    const lp = s.psro?.lambdaPick ?? [];
    L.push(`| ${s.step} | ${side(s.mover)} | ${LAMBDA_SWEEP.map((x) => { const r = lp.find((y) => y.lambda === x); return r ? `${r.name}（${famName(r.fam)}；${pp(r.gain)}，ΔKL ${r.dkl >= 0 ? '+' : ''}${r.dkl.toFixed(3)}）` : '—'; }).join(' | ')} |`);
  }
  L.push('');
  const rows = st.log.flatMap((s) => (s.psro?.rows ?? []).map((r) => ({ s, r })));
  if (rows.length) {
    const v3 = (v: [number, number, number]): string => v.map((x) => (100 * x).toFixed(1)).join('／');
    const b = (x?: number): string => (x === undefined ? '—' : x.toFixed(3));
    L.push('<details><summary>第 3 輪新族每個候選（粗篩；同一格只留讀鎖最好的）＋資訊診斷</summary>', '');
    L.push('| 步 | 誰動 | 族 | 候選 | 局數（不一樣） | 剝削 [95%] | KL | 梅林後驗 | 梅林洩漏（位元） | 梅林票訊號（位元／票） | 紅出失敗後被認出 | 紅洩漏（位元） | 紅方票 | 藍方票 |');
    L.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const { s, r } of rows.sort((x, y) => x.s.step - y.s.step || x.r.fam.localeCompare(y.r.fam) || y.r.gain - x.r.gain)) {
      L.push(`| ${s.step} | ${side(s.mover)} | ${famName(r.fam)} | ${r.name} | ${r.n}（${r.nDiff}） | ${pp(r.gain)} [${pp(r.lo)}, ${pp(r.hi)}] | ${r.kl.toFixed(3)} | ${pct(r.merlinPost)} | ${b(r.merlinBits)} | ${b(r.merlinSignalBits)} | ${pct(r.redPostFail)} | ${b(r.redBits)} | ${v3(r.vRed)} | ${v3(r.vBlue)} |`);
    }
    L.push('', '</details>', '');
  }
  if (st.pop && st.nash) {
    L.push('**元賽局 Nash 混合（最後）**', '');
    for (const sd of ['red', 'blue'] as const) {
      L.push(`- ${side(sd)}（值 = 紅方勝率 ${pct(st.nash.value)}）：`);
      st.pop[sd].forEach((x, i) => { if ((st.nash![sd][i] ?? 0) > 0) L.push(`  - ${(100 * st.nash![sd][i]).toFixed(0)}%：${x.name}（候選族：${familiesOf(cat, sd, x).map(famName).join('、') || '—'}）；開關 ${flagDiff(x)}`); });
    }
    L.push('', '紅方勝率矩陣（列 = 紅方族群、欄 = 藍方族群；每格 ' + (st.fillGames ?? 2000) + ' 局，讀鎖照紅方的設定）：', '');
    L.push(`| 紅＼藍 | ${st.pop.blue.map((_, j) => `b${j}`).join(' | ')} |`, `|---|${st.pop.blue.map(() => '---').join('|')}|`);
    st.M?.forEach((r, i) => L.push(`| r${i} | ${r.map((v) => (Number.isFinite(v) ? pct(v) : '—')).join(' | ')} |`));
    L.push('', '族群成員：', '');
    st.pop.red.forEach((x, i) => L.push(`- r${i}：${x.name}`));
    st.pop.blue.forEach((x, j) => L.push(`- b${j}：${x.name}`));
    L.push('');
  }
  for (const c of st.cycles) L.push(`- ${c}`);
  L.push('', '<details><summary>每一步粗篩前幾名（照 piKL 分數）、確認</summary>', '');
  for (const s of st.log) {
    L.push(`#### 第 ${s.step} 步（${side(s.mover)}；對手 ${s.opponent}）`, '');
    L.push('| 候選 | 族 | 階段 | 局數 | 剝削 | KL（動的一方） | 紅方勝率 | 梅林後驗 | 出失敗後被認出 | 自己的票 | 不一樣的局 |', '|---|---|---|---|---|---|---|---|---|---|---|');
    const row = (e: Eval, ph: string): string => `| ${e.name} | ${famName(e.fam)} | ${ph} | ${e.n} | ${ci(e)} | ${b3(klOf(s.mover, e, st.klAnchor))} | ${pct(e.redWin)} | ${pct(e.merlinPost)} | ${mx(e.m, 'redPostFail')} | ${vf(s.mover === 'red' ? e.m?.vRed : e.m?.vBlue)}${e.voteOrder === false ? '（順序不守）' : ''} | ${e.nDiff} |`;
    for (const e of s.screenTop) L.push(row(e, '粗篩'));
    for (const e of s.confirmed) L.push(row(e, '確認'));
    L.push('');
  }
  L.push('</details>', '');
  return L.join('\n');
}

export function reportMd(st: State, extra: ReportExtra = {}): string {
  if (st.algo === 'psro') return reportPsro(st, extra);
  const L: string[] = [];
  L.push(`### 第 ${st.round} 輪（種子 \`${st.seedBase}\`）`, '');
  L.push(`粗篩 ${st.screenGames} 局、確認 ${st.confirmGames} 局（新種子），差距 ${(100 * st.bigGap).toFixed(1)}pp 以內或區間含 0 時加到 ${st.bigGames} 局。剝削量 = 動的那一方比現行多贏幾個百分點（成對 95% 區間）。`);
  L.push(`狀態：${st.done ? st.reason : `進行中（第 ${st.step + 1} 步，${side(st.mover)}動，階段 ${st.phase}）`}`, '');
  L.push('| 步 | 誰動 | 對手 | 候選（沒作用） | 換成 | 剝削 [95% 區間] | 局數 | 紅方勝率 | 三藍率 | 結局距離 | 梅林後驗 | 讀鎖刺客刺中 |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const s of st.log) {
    const best = s.result ?? [...s.confirmed.slice(1)].sort((a, b) => b.gain - a.gain)[0] ?? s.screenTop[0];
    const gainTxt = best ? `${ci(best)}${s.moved ? '' : '（不顯著，不動）'}` : '—';
    L.push(`| ${s.step} | ${side(s.mover)}${s.mode === 'fp' ? '（虛擬對局）' : ''} | ${s.opponent} | ${s.screened}（${s.noops}） | ${s.moved ? `**${s.to}**` : `不動（最好：${best?.name ?? '—'}）`} | ${gainTxt} | ${s.K || '—'} | ${pct(s.pair.redWin)} | ${pct(s.pair.threeBlue)} | ${s.pair.dist.toFixed(3)} | ${pct(s.pair.merlinPost)} | ${(s.pair.lockHit ?? s.result?.lockHit) === undefined ? '—' : pct((s.pair.lockHit ?? s.result?.lockHit)!)} |`);
  }
  L.push('');
  L.push('混同指標（每一步之後的一對；票 = 正常／外白／內黑 %，非強制、不算隊長自己；兩方分開看）：', '');
  L.push('| 步 | 藍方票 | 紅方票 | 梅林後驗 | 派西後驗 | 梅林開能力 | 紅方出失敗後被認出 | 破壞成功率 |', '|---|---|---|---|---|---|---|---|');
  for (const s of st.log) {
    const m = s.pair.m;
    L.push(`| ${s.step} | ${vf(m?.vBlue)} | ${vf(m?.vRed)} | ${pct(s.pair.merlinPost)} | ${mx(m, 'percivalPost')} | ${mx(m, 'merlinAbility')} | ${mx(m, 'redPostFail')} | ${mx(m, 'sabotage')} |`);
  }
  for (const [k, h] of [['真人全部', extra.human?.all], ['真人強者桌', extra.human?.strong]] as const) {
    if (h) L.push(`| ${k}（${h.games} 局） | ${vf(h.vBlue)} | ${vf(h.vRed)} | — | ${pct(h.percivalPost)} | ${pct(h.merlinAbility)} | ${pct(h.redPostFail)} | ${pct(h.sabotage)} |`);
  }
  L.push('');
  if (extra.anchors) {
    L.push('退化錨點（`ibrAnchors.ts` 的小模型，不是引擎模擬；真正的打法應該落在中間）：', '');
    L.push('| 錨點 | 藍方勝率 | 三藍率 | 刺客刺中 |', '|---|---|---|---|');
    const nm: Record<string, string> = { separatingBlue: 'a) 藍方分離（只有梅林、派西照資訊）', separatingRed: 'b) 紅方分離（紅方一動就被認出）', noInfo: 'c) 沒有人照資訊' };
    for (const a of extra.anchors.anchors) L.push(`| ${nm[a.anchor] ?? a.anchor} | ${pct(a.blueWin)} | ${pct(a.threeBlue)} | ${pct(a.assassinHit)} |`);
    L.push('');
  }
  for (const c of st.cycles) L.push(`- 循環：${c}`);
  L.push('', `**最後的一對打法**`, '', `- 紅方：${st.red.current.name}；開關 ${flagDiff(st.red.current)}`, `- 藍方：${st.blue.current.name}；開關 ${flagDiff(st.blue.current)}`, '');
  L.push('<details><summary>每一步粗篩前幾名、確認、混同候選</summary>', '');
  for (const s of st.log) {
    L.push(`#### 第 ${s.step} 步（${side(s.mover)}；對手 ${s.opponent}）`, '');
    const myVotes = (e: Eval): string => vf(s.mover === 'red' ? e.m?.vRed : e.m?.vBlue) + (e.voteOrder === false ? '（順序不守）' : '');
    const sideCols = (e: Eval): string => (s.mover === 'blue' ? `${mx(e.m, 'percivalPost')} | ${mx(e.m, 'merlinAbility')}` : `${mx(e.m, 'redPostFail')} | ${mx(e.m, 'sabotage')}`);
    const sideHead = s.mover === 'blue' ? '派西後驗 | 梅林開能力' : '出失敗後被認出 | 破壞成功率';
    L.push(`| 候選 | 階段 | 局數 | 剝削 | 紅方勝率 | 三藍率 | 結局距離 | 梅林後驗 | 讀鎖刺中 | ${sideHead} | 自己的票 | 不一樣的局 |`, '|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    const row = (e: Eval, ph: string): string => `| ${e.name} | ${ph} | ${e.n} | ${ci(e)} | ${pct(e.redWin)} | ${pct(e.threeBlue)} | ${e.dist.toFixed(3)} | ${pct(e.merlinPost)} | ${pct(e.lockHit)} | ${sideCols(e)} | ${myVotes(e)} | ${e.nDiff} |`;
    for (const e of s.screenTop) L.push(row(e, '粗篩'));
    for (const e of s.confirmed) L.push(row(e, '確認'));
    L.push('', '混同／混合候選（粗篩）：', '');
    L.push(`| 候選 | 局數 | 剝削 | 梅林後驗 | 讀鎖刺中 | ${sideHead} | 自己的票 | 結局距離 |`, '|---|---|---|---|---|---|---|---|---|');
    for (const e of s.pool) L.push(`| ${e.name} | ${e.n} | ${ci(e)} | ${pct(e.merlinPost)} | ${pct(e.lockHit)} | ${sideCols(e)} | ${myVotes(e)} | ${e.dist.toFixed(3)} |`);
    L.push('');
  }
  L.push('</details>', '');
  return L.join('\n');
}

export function finalJson(st: State): Record<string, unknown> {
  const env = (s: Strat): string[] => Object.keys(s.flags).sort().map((k) => `${k}=${typeof s.flags[k] === 'boolean' ? (s.flags[k] ? 'true' : 'false') : s.flags[k]}`);
  const nash = st.algo === 'psro' && st.pop && st.nash ? {
    value: st.nash.value,
    red: st.pop.red.map((x, i) => ({ weight: st.nash!.red[i], name: x.name, flags: env(x), lockTau: x.lockTau })).filter((x) => x.weight > 0),
    blue: st.pop.blue.map((x, j) => ({ weight: st.nash!.blue[j], name: x.name, flags: env(x) })).filter((x) => x.weight > 0),
  } : undefined;
  return {
    algo: st.algo ?? 'ibr', nash,
    note: '輪流最佳回應這一輪最後的一對打法（開關組合）。全部是現有開關，預設值不動；要不要開由站長決定。紅方、藍方分開用（模擬裡紅方座位只用紅方的開關、藍方座位只用藍方的）。',
    round: st.round, seedBase: st.seedBase, done: st.done, reason: st.reason ?? null, steps: st.step,
    red: { name: st.red.current.name, flags: env(st.red.current), lockTau: st.red.current.lockTau },
    blue: { name: st.blue.current.name, flags: env(st.blue.current) },
  };
}

// ───────────────────────── CLI ─────────────────────────

function readJson<T>(p: string): T { return JSON.parse(fs.readFileSync(p, 'utf8')) as T; }

function main(): void {
  const cmd = argv[0];
  const cat = readJson<Catalog>(arg('--catalog')!);
  if (cmd === 'init') {
    const fromPath = arg('--from');
    // --from 給了就一定要讀得到（路徑錯了不能默默從預設開始）。
    if (fromPath && !fs.existsSync(fromPath)) throw new Error(`--from ${fromPath}: no such file`);
    const from = fromPath ? readJson<State>(fromPath) : undefined;
    const algo = arg('--algo') as 'ibr' | 'psro' | undefined;
    if (algo && algo !== 'ibr' && algo !== 'psro') throw new Error('--algo ibr|psro');
    const lam = arg('--lambda'); const esN = arg('--es');
    const anchor = arg('--kl-anchor') as 'all' | 'top' | undefined;
    if (anchor && anchor !== 'all' && anchor !== 'top') throw new Error('--kl-anchor all|top');
    const st = initState(cat, { round: arg('--round', 'r1')!, seedBase: arg('--seed-base', 'ibr')!, maxSteps: Number(arg('--max-steps', '10')), from, algo,
      lambda: lam !== undefined ? Number(lam) : undefined, esN: esN !== undefined ? Number(esN) : undefined, klAnchor: anchor });
    const games = arg('--screen'); if (games) st.screenGames = Number(games);
    const conf = arg('--confirm'); if (conf) st.confirmGames = Number(conf);
    const big = arg('--big'); if (big) st.bigGames = Number(big);
    const fill = arg('--fill'); if (fill) st.fillGames = Number(fill);
    fs.writeFileSync(arg('--out')!, JSON.stringify(st, null, 1));
    console.log(`init ${st.round}: red ${st.red.current.name} / blue ${st.blue.current.name}${from ? ` (continues ${from.round})` : ''}`);
    return;
  }
  if (cmd === 'advance') {
    const st = readJson<State>(arg('--state')!);
    const dirs = (arg('--in') ?? '').split(',').filter(Boolean);
    const cells = dirs.length ? loadDirs(dirs) : null;
    const out = advance(st, cat, cells);
    fs.writeFileSync(arg('--out')!, JSON.stringify(st, null, 1));
    if (out.cfg) fs.writeFileSync(arg('--cfg')!, JSON.stringify(out.cfg));
    const gh = arg('--gh-output');
    const line = `phase=${out.phase}\ngames=${out.games}\ndone=${st.done}\nstep=${st.step}\n`;
    if (gh) fs.appendFileSync(gh, line);
    console.log(line.trim().replace(/\n/g, ' '));
    return;
  }
  if (cmd === 'report') {
    const st = readJson<State>(arg('--state')!);
    const opt = <T>(k: string, def: string): T | undefined => { const p = arg(k) ?? path.resolve(__dirname, def); return fs.existsSync(p) ? readJson<T>(p) : undefined; };
    const extra: ReportExtra = {
      cat,
      human: opt<ReportExtra['human']>('--human', '../../../../../docs/ai/rsi/redblue/human_metrics.json'),
      anchors: opt<ReportExtra['anchors']>('--anchors', '../../../../../docs/ai/rsi/redblue/anchors.json'),
    };
    fs.writeFileSync(arg('--md')!, reportMd(st, extra));
    const fj = arg('--final-json');
    if (fj) fs.writeFileSync(fj, JSON.stringify(finalJson(st), null, 2));
    return;
  }
  throw new Error('usage: ibr.ts init|advance|report');
}

if (require.main === module) main();

export { canonId };
export type { Flags };
