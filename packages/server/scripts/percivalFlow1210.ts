/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 派西校正（2026-12-10）`flowRead1210`／`percivalMerlinInfo` 的牌譜校正（第 2 步，2026-12-11；Edward「可以 先照我的邏輯做 再看牌譜校正」）。
 *
 * 決策點 = 每一局第 3 局第 1 次提議的挑隊點（第 1–2 局的提議與任務都看得到），每個藍方忠臣／派西座位。
 * 兩種量法：
 *   1. 單看（Edward 的說法在牌譜裡成不成立）：被標記的人（或隊長）是紅的對數勝算比，對照組是同一群裡沒被標記的。
 *   2. 疊加（程式真正用的強度）：AI 原本的後驗（三個開關關著）當基準，每個世界乘 exp(Σ 強度 × 特徵)；
 *      強度取「真實紅方集合的後驗機率」對數概似最大的值（條件 logit，凸問題，牛頓法）。基準已經讀到的部分不會再算一次。
 *   派西的 ε、κ：疊在校正後的資訊流之上，格點找對數概似最大的值。
 * 區間都是以局為單位的 bootstrap 95%。
 *
 *   cd packages/server && npx tsx scripts/percivalFlow1210.ts [--boot 200] [--limit N] [--json out.json]
 * 輸出只有合計數字（沒有玩家名字）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_AGENT_TUNING } from '../src/ai/AgentTuning';
import { bayesOptionsOf, bayesWorlds } from '../src/ai/belief/BayesBelief';
import { buildCertainty } from '../src/ai/belief/Certainty';
import {
  EDWARD_FLOW_1210, EDWARD_MERLIN_INFO_1210, FLOW_1210, FLOW_TERMS_1210, flowFeatures1210, flowMarks1210,
  flowRecords1210, merlinInfoApplies1210, percivalMerlinInfo1210, type FlowTerm1210,
} from '../src/ai/belief/flowRead1210';
import { buildReplayObservation } from '../src/ai/benchmark/replayObservation';
import { campOf } from '../src/ai/benchmark/sheetsReplay';
import { replayGamesFromDataset, type DatasetHeader, type DatasetTuple } from '../src/ai/benchmark/datasetReplay';
import { hideLobbyOrder } from '../src/bots/simulation/aiRead';
import { seededRandom } from '../src/ai/benchmark/agreement';
import type { PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const BOOT = Number(arg('--boot') ?? 200);
const LIMIT = Number(arg('--limit') ?? 0);
const NT = FLOW_TERMS_1210.length;
const TI = (t: FlowTerm1210): number => FLOW_TERMS_1210.indexOf(t);

/** 2×2 格：a = 標記且紅、b = 標記且藍、c = 對照且紅、d = 對照且藍。 */
type Cell = [number, number, number, number];
const addCell = (c: Cell, marked: boolean, red: boolean): void => { c[(marked ? 0 : 2) + (red ? 0 : 1)] += 1; };
const logOR = (c: Cell): number => Math.log(((c[0] + 0.5) * (c[3] + 0.5)) / ((c[1] + 0.5) * (c[2] + 0.5)));
const sumCells = (cs: Cell[]): Cell => cs.reduce<Cell>((a, c) => [a[0] + c[0], a[1] + c[1], a[2] + c[2], a[3] + c[3]], [0, 0, 0, 0]);

/** 一個決策點：基準後驗、每個世界的特徵、真實世界的位置。 */
interface Point {
  game: number;
  wts: Float64Array;
  F: Float32Array; // worlds × NT
  nW: number;
  truth: number;
  /** 每個不確定座位：位元、真的紅。 */
  seats: { b: number; red: boolean; marks: string[] }[];
  worlds: readonly number[];
  /** 派西的梅林資訊用。 */
  perc?: { obs: PlayerObservation; bitOf: (id: string) => number; merlinFirst: boolean };
}

const MARGINAL = ['hostile', 'quick', 'quickAny', 'taint', 'pushedFail', 'ingratitude', 'ingratOld', 'ingratExcl', 'ingratitude | sat on A, left A out'] as const;
type MarginalKey = (typeof MARGINAL)[number];

function main(): void {
  const t0 = Date.now();
  const root = path.resolve(__dirname, '..');
  const dataset = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8')) as DatasetHeader & { games: readonly DatasetTuple[] };
  let all = replayGamesFromDataset(dataset).games.filter((g) => g.game.playerCount === 10 && !g.noteTags.some((t) => t === 'flag:badGame' || t === 'flag:incident'));
  if (LIMIT > 0) all = all.slice(0, LIMIT);
  const off = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 0, percivalMerlinInfo: 0 });
  const points: Point[] = [];
  const marg: Record<string, Cell>[] = [];
  const t7: { pairs: Cell; base: Cell }[] = [];
  type PairG = Record<'stack' | 'hostileOther', { pairs: Cell; base: Cell }>;
  const pairG: PairG[] = [];
  const thumbOnThumb: [number, number][] = [];
  let games = 0;
  let unreliable = 0;
  let noTruth = 0;
  for (const d of all) {
    const g = d.game;
    const pi = g.proposals.findIndex((p) => p.round === 3 && p.attempt === 1);
    if (pi < 0) continue;
    if (g.proposals.slice(0, pi).some((p) => !p.forced && !p.votesReliable)) { unreliable++; continue; }
    const gi = games++;
    const red = (id: string): boolean => campOf(g.seatRoles[Number(id.slice(1)) - 1]) === 'evil';
    const mc: Record<string, Cell> = {};
    const cell = (k: MarginalKey): Cell => (mc[k] ??= [0, 0, 0, 0]);
    const t7g = { pairs: [0, 0, 0, 0] as Cell, base: [0, 0, 0, 0] as Cell };
    const pg: PairG = { stack: { pairs: [0, 0, 0, 0], base: [0, 0, 0, 0] }, hostileOther: { pairs: [0, 0, 0, 0], base: [0, 0, 0, 0] } };
    const tot: [number, number] = [0, 0];
    for (let seat = 1; seat <= 10; seat++) {
      const role = g.seatRoles[seat - 1];
      if (role !== 'loyal' && role !== 'percival') continue;
      const obs0 = hideLobbyOrder(buildReplayObservation(g, seat, { kind: 'team_select', proposal: pi }));
      const obs: PlayerObservation = { ...obs0, seatTeam: 'good' };
      const me = obs.myPlayerId;
      const thumbs = role === 'percival' ? obs.knownWizards ?? [] : [];
      const cert = buildCertainty(obs);
      const ids = obs.allPlayerIds;
      const unsure = (id: string): boolean => id !== me && !thumbs.includes(id) && !cert.isCertRed(id) && !cert.isCertGood(id);
      const U = ids.filter(unsure);
      const m = flowMarks1210(obs);
      const vh = flowRecords1210(obs);
      // 單看。
      for (const id of U) {
        addCell(cell('hostile'), m.hostile.has(id), red(id));
        if (vh.some((v) => v.approved && obs.questHistory.some((q) => q.round === v.round && q.result === 'fail'))) addCell(cell('pushedFail'), m.pushedFail.has(id), red(id));
      }
      const leaders = [...new Set(vh.map((v) => v.leader))].filter((id) => U.includes(id));
      const tainted = new Set(vh.filter((v) => v.team.some((id) => id !== v.leader && m.hostile.has(id))).map((v) => v.leader));
      for (const id of leaders) {
        addCell(cell('quick'), m.quick.includes(id), red(id));
        addCell(cell('quickAny'), m.quickAny.includes(id), red(id));
        addCell(cell('taint'), tainted.has(id), red(id));
        addCell(cell('ingratitude'), m.ingratitude.includes(id), red(id));
        addCell(cell('ingratOld'), m.ingratOld.includes(id), red(id));
        addCell(cell('ingratExcl'), m.ingratExcl.includes(id), red(id));
        if (m.ingratExcl.includes(id)) addCell(cell('ingratitude | sat on A, left A out'), m.ingratitude.includes(id), red(id));
      }
      // T7 單看：D 反對過的隊上的 X：D 紅 vs D 藍時 X 紅的勝算；對照 = D 沒反對的較早的隊上的 X。
      vh.forEach((v, j) => {
        const D = v.leader;
        if (D === me || !U.includes(D)) return;
        for (const q of vh.slice(0, j)) {
          if (q.leader === D) continue;
          const disjoint = !q.team.some((id) => v.team.includes(id));
          const ingr = q.team.includes(D) && !v.team.includes(q.leader);
          for (const X of q.team) {
            if (X === me || X === D || !U.includes(X)) continue;
            addCell(disjoint || ingr ? t7g.pairs : t7g.base, red(D), red(X));
          }
        }
      });
      // 成對的單看：stack（校正版）= 隊長 L 帶了別的隊長先派過的 id：L 紅 vs L 藍時 id 紅的勝算；對照 = L 帶的、沒人先派過的 id。
      // hostileOther = X 的白球對 Y 有敵意：X 紅 vs X 藍時 Y 紅的勝算；對照 = 所有不確定座位的成對。
      vh.forEach((v, j) => {
        const L = v.leader;
        if (L === me || !U.includes(L)) return;
        for (const id of v.team) {
          if (id === L || !U.includes(id)) continue;
          const stacked = vh.slice(0, j).some((q) => q.leader !== L && q.leader !== id && q.leader !== me && q.team.includes(id));
          addCell(stacked ? pg.stack.pairs : pg.stack.base, red(L), red(id));
        }
      });
      for (const [x, y] of m.hostileOther) if (U.includes(x) && U.includes(y)) addCell(pg.hostileOther.pairs, red(x), red(y));
      for (const x of U) for (const y of U) if (x !== y) addCell(pg.hostileOther.base, red(x), red(y));
      if (thumbs.length === 2) {
        for (const v of obs.voteHistory) {
          if (v.attempt >= 5 || !thumbs.includes(v.leader)) continue;
          const other = thumbs.find((t) => t !== v.leader)!;
          if (v.team.includes(v.leader) && v.team.includes(other)) { tot[1]++; if (g.seatRoles[Number(v.leader.slice(1)) - 1] === 'merlin') tot[0]++; }
        }
      }
      // 疊加：基準後驗＋特徵。
      const p = bayesWorlds(obs, off);
      if (p.worlds.length === 0) { noTruth++; continue; }
      let truthMask = 0;
      for (const id of ids) if (id !== me && red(id)) truthMask |= p.bitOf(id);
      const truth = p.worlds.indexOf(truthMask);
      if (truth < 0 || !(p.wts[truth] > 0)) { noTruth++; continue; }
      const F0 = flowFeatures1210(obs, p.worlds, p.bitOf, thumbs);
      const nW = p.worlds.length;
      const F = new Float32Array(nW * NT);
      if (F0) F0.forEach((row, w) => row.forEach((x, k) => { F[w * NT + k] = x; }));
      const seats = U.map((id) => ({
        b: p.bitOf(id), red: red(id),
        marks: [m.hostile.has(id) ? 'hostile' : '', m.ingratitude.includes(id) ? 'ingratitude' : '', m.quick.includes(id) ? 'quick' : '', tainted.has(id) ? 'taint' : '', m.pushedFail.has(id) ? 'pushedFail' : ''].filter(Boolean),
      }));
      const merlin = thumbs.find((t) => g.seatRoles[Number(t.slice(1)) - 1] === 'merlin');
      const perc = thumbs.length === 2 && merlin && merlinInfoApplies1210(obs) ? { obs, bitOf: p.bitOf, merlinFirst: thumbs[0] === merlin } : undefined;
      points.push({ game: gi, wts: Float64Array.from(p.wts), F, nW, truth, seats, worlds: p.worlds, perc });
    }
    marg.push(mc);
    t7.push(t7g);
    pairG.push(pg);
    thumbOnThumb.push(tot);
  }
  console.log(`games used ${games} (10-player, reached R3; ${unreliable} skipped for unreliable R1–R2 votes); decision points ${points.length} (${noTruth} without the true red set in the base posterior); ${((Date.now() - t0) / 1000).toFixed(0)}s`);

  // ---------- 單看 ----------
  const rnd = seededRandom('percivalFlow1210');
  const resample = (n: number): number[] => Array.from({ length: n }, () => Math.floor(rnd() * n));
  const bootIdx = Array.from({ length: BOOT }, () => resample(games));
  const ci = (xs: number[]): [number, number] => { const s = [...xs].sort((a, b) => a - b); return [s[Math.floor(0.025 * s.length)], s[Math.min(s.length - 1, Math.floor(0.975 * s.length))]]; };
  const fmt = (x: number): string => (x >= 0 ? ' ' : '') + x.toFixed(2);
  console.log('\n## 1. Marginal (does the pattern predict red at all?)');
  console.log('| term | marked n (red%) | baseline n (red%) | log OR [95%] |');
  console.log('|---|---|---|---|');
  for (const k of MARGINAL) {
    const c = sumCells(marg.map((x) => x[k] ?? [0, 0, 0, 0]));
    const bs = bootIdx.map((ix) => logOR(sumCells(ix.map((i) => marg[i][k] ?? [0, 0, 0, 0]))));
    const [lo, hi] = ci(bs);
    const pct = (r: number, n: number): string => (n > 0 ? `${((100 * r) / n).toFixed(1)}%` : '—');
    console.log(`| ${k} | ${c[0] + c[1]} (${pct(c[0], c[0] + c[1])}) | ${c[2] + c[3]} (${pct(c[2], c[2] + c[3])}) | ${fmt(logOR(c))} [${fmt(lo)}, ${fmt(hi)}] |`);
  }
  {
    const st = (ix: number[]): number => logOR(sumCells(ix.map((i) => t7[i].pairs))) - logOR(sumCells(ix.map((i) => t7[i].base)));
    const [lo, hi] = ci(bootIdx.map(st));
    console.log(`| opposed (D red vs blue → X red, minus baseline pairs) | ${sumCells(t7.map((x) => x.pairs)).reduce((a, b) => a + b, 0)} pairs | ${sumCells(t7.map((x) => x.base)).reduce((a, b) => a + b, 0)} pairs | ${fmt(st(t7.map((_, i) => i)))} [${fmt(lo)}, ${fmt(hi)}] |`);
  }
  for (const k of ['stack', 'hostileOther'] as const) {
    const st = (ix: number[]): number => logOR(sumCells(ix.map((i) => pairG[i][k].pairs))) - logOR(sumCells(ix.map((i) => pairG[i][k].base)));
    const [lo, hi] = ci(bootIdx.map(st));
    const label = k === 'stack' ? 'stack (leader red vs blue → stacked seat red, minus unstacked pairs)' : 'hostileOther (X red vs blue → Y red, minus all pairs)';
    console.log(`| ${label} | ${sumCells(pairG.map((x) => x[k].pairs)).reduce((a, b) => a + b, 0)} pairs | ${sumCells(pairG.map((x) => x[k].base)).reduce((a, b) => a + b, 0)} pairs | ${fmt(st(pairG.map((_, i) => i)))} [${fmt(lo)}, ${fmt(hi)}] |`);
  }
  const tt = thumbOnThumb.reduce((a, x) => [a[0] + x[0], a[1] + x[1]], [0, 0]);
  console.log(`Thumb proposing the other thumb (with himself): the proposer is Merlin ${tt[0]}/${tt[1]} (${((100 * tt[0]) / Math.max(1, tt[1])).toFixed(1)}%)`);

  // ---------- 疊加：條件 logit ----------
  const byGame: number[][] = Array.from({ length: games }, () => []);
  points.forEach((p, i) => byGame[p.game].push(i));
  /** 對數概似、梯度、黑塞（只看 `ks` 這幾個特徵；其他強度固定在 `fixed`）。 */
  const llOf = (pts: number[], ks: number[], beta: number[], fixed: number[]): { ll: number; g: number[]; h: number[][] } => {
    const K = ks.length;
    let ll = 0;
    const g = new Array<number>(K).fill(0);
    const h = Array.from({ length: K }, () => new Array<number>(K).fill(0));
    const e = new Float64Array(K);
    const e2 = new Float64Array(K * K);
    for (const pi of pts) {
      const p = points[pi];
      let Z = 0;
      e.fill(0);
      e2.fill(0);
      let lt = 0;
      for (let w = 0; w < p.nW; w++) {
        const off = w * NT;
        let lp = 0;
        for (let k = 0; k < NT; k++) if (fixed[k] !== 0) lp += fixed[k] * p.F[off + k];
        for (let a = 0; a < K; a++) lp += beta[a] * p.F[off + ks[a]];
        const x = p.wts[w] * Math.exp(lp);
        if (w === p.truth) lt = lp;
        Z += x;
        for (let a = 0; a < K; a++) {
          const fa = p.F[off + ks[a]];
          if (fa === 0) continue;
          e[a] += x * fa;
          for (let b = 0; b < K; b++) e2[a * K + b] += x * fa * p.F[off + ks[b]];
        }
      }
      ll += Math.log(p.wts[p.truth]) + lt - Math.log(Z);
      for (let a = 0; a < K; a++) {
        const ea = e[a] / Z;
        g[a] += p.F[p.truth * NT + ks[a]] - ea;
        for (let b = 0; b < K; b++) h[a][b] -= e2[a * K + b] / Z - ea * (e[b] / Z);
      }
    }
    return { ll, g, h };
  };
  const solve = (A: number[][], b: number[]): number[] => {
    const n = b.length;
    const M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      [M[c], M[piv]] = [M[piv], M[c]];
      if (Math.abs(M[c][c]) < 1e-12) return new Array<number>(n).fill(0);
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / M[i][i]);
  };
  const fit = (pts: number[], ks: number[], start?: number[], iters = 30): { beta: number[]; ll: number } => {
    const fixed = new Array<number>(NT).fill(0);
    let beta = start ? [...start] : new Array<number>(ks.length).fill(0);
    let cur = llOf(pts, ks, beta, fixed);
    for (let it = 0; it < iters; it++) {
      // 牛頓步（加一點點脊，避免完全共線）；步長減半直到概似不降。
      const negH = cur.h.map((r, i) => r.map((x, j) => -x + (i === j ? 1e-6 * pts.length : 0)));
      const step = solve(negH, cur.g);
      let t = 1;
      let next = cur;
      let nb = beta;
      for (let s = 0; s < 20; s++) {
        nb = beta.map((b, i) => b + t * Math.max(-3, Math.min(3, step[i])));
        next = llOf(pts, ks, nb, fixed);
        if (next.ll >= cur.ll - 1e-9) break;
        t /= 2;
      }
      const moved = Math.max(...nb.map((b, i) => Math.abs(b - beta[i])));
      beta = nb;
      cur = next;
      if (moved < 1e-6) break;
    }
    return { beta, ll: cur.ll };
  };
  const allPts = points.map((_, i) => i);
  const bootPts = bootIdx.map((ix) => ix.flatMap((gi) => byGame[gi]));
  const report = (title: string, terms: FlowTerm1210[], boot: boolean): Record<string, { est: number; lo: number; hi: number }> => {
    const ks = terms.map(TI);
    const f = fit(allPts, ks);
    const bs = boot ? bootPts.map((pts) => fit(pts, ks, f.beta, 8).beta) : [];
    console.log(`\n### ${title} (log-likelihood ${f.ll.toFixed(1)} vs base ${llOf(allPts, [], [], new Array<number>(NT).fill(0)).ll.toFixed(1)})`);
    console.log('| term | fitted strength [95%] | Edward |');
    console.log('|---|---|---|');
    const out: Record<string, { est: number; lo: number; hi: number }> = {};
    terms.forEach((t, a) => {
      const [lo, hi] = boot ? ci(bs.map((b) => b[a])) : [NaN, NaN];
      out[t] = { est: f.beta[a], lo, hi };
      console.log(`| ${t} | ${fmt(f.beta[a])}${boot ? ` [${fmt(lo)}, ${fmt(hi)}]` : ''} | ${EDWARD_FLOW_1210[t].toFixed(2)} |`);
    });
    return out;
  };
  console.log('\n## 2. On top of the AI\'s own posterior (conditional logit; the strength the code uses)');
  console.log('\n### Each term alone');
  console.log('| term | fitted strength |');
  console.log('|---|---|');
  for (const t of FLOW_TERMS_1210) {
    const f = fit(allPts, [TI(t)]);
    console.log(`| ${t} | ${fmt(f.beta[0])} |`);
  }
  report('Step-1 specs together', ['hostile', 'quick', 'taint', 'ingratOld', 'opposed', 'stackNarrow', 'pushedFail', 'noGrounds'], false);
  const corrected = report('Corrected specs together', ['hostile', 'hostileOther', 'quick', 'taint', 'ingratitude', 'opposed', 'stack', 'pushedFail', 'noGrounds'], BOOT > 0);

  // 採用的強度：點估計、上限 Edward 的值；區間含 0 或方向不對 → 0。
  const zeroStrengths = (): Record<FlowTerm1210, number> => Object.fromEntries(FLOW_TERMS_1210.map((t) => [t, 0])) as Record<FlowTerm1210, number>;
  const chosen = zeroStrengths();
  for (const [t, r] of Object.entries(corrected)) {
    const supported = r.est > 0 && (Number.isNaN(r.lo) || r.lo > 0);
    chosen[t as FlowTerm1210] = supported ? Math.min(EDWARD_FLOW_1210[t as FlowTerm1210], Math.round(r.est * 100) / 100) : 0;
  }
  console.log(`\nRule (point estimate, capped at Edward, 0 when the interval includes 0 or the sign is wrong): ${JSON.stringify(chosen)}`);
  console.log(`In code now: ${JSON.stringify(FLOW_1210)}`);

  // ---------- 校準：三種強度下的座位 P(紅) ----------
  const fixedOf = (s: Record<FlowTerm1210, number>): number[] => FLOW_TERMS_1210.map((t) => s[t]);
  const post = (p: Point, fixed: number[]): Float64Array => {
    const out = new Float64Array(p.nW);
    let Z = 0;
    for (let w = 0; w < p.nW; w++) { let lp = 0; for (let k = 0; k < NT; k++) if (fixed[k] !== 0) lp += fixed[k] * p.F[w * NT + k]; out[w] = p.wts[w] * Math.exp(lp); Z += out[w]; }
    for (let w = 0; w < p.nW; w++) out[w] /= Z;
    return out;
  };
  const models: [string, number[]][] = [['base (off)', new Array<number>(NT).fill(0)], ['Edward step 1', fixedOf({ ...EDWARD_FLOW_1210, hostileOther: 0, quickAny: 0, ingratOld: 0, ingratExcl: 0, stackNarrow: 0 })], ['calibrated rule', fixedOf(chosen)], ['in code now', fixedOf(FLOW_1210 as Record<FlowTerm1210, number>)], ['marginal log OR as strength', fixedOf({ ...zeroStrengths(), hostile: 0.33, pushedFail: 0.31, ingratitude: 0.11, stackNarrow: 0.24, noGrounds: 0.23 })]];
  console.log('\n## 3. Seat calibration (unsure seats): mean log-likelihood of the true red set, Brier per seat, marked seats real vs predicted');
  console.log('| model | mean log P(true world) | Brier | hostile real / P | ingratitude real / P | quick real / P | taint real / P | pushedFail real / P |');
  console.log('|---|---|---|---|---|---|---|---|');
  for (const [name, fixed] of models) {
    let ll = 0; let br = 0; let nb = 0;
    const mk: Record<string, [number, number, number]> = {};
    for (const p of points) {
      const q = post(p, fixed);
      ll += Math.log(q[p.truth]);
      for (const s of p.seats) {
        let pr = 0;
        for (let w = 0; w < p.nW; w++) if ((p.worlds[w] & s.b) !== 0) pr += q[w];
        br += (pr - (s.red ? 1 : 0)) ** 2; nb++;
        for (const k of s.marks) { const r = (mk[k] ??= [0, 0, 0]); r[0]++; r[1] += s.red ? 1 : 0; r[2] += pr; }
      }
    }
    const cellTxt = (k: string): string => { const r = mk[k]; return r ? `${(r[1] / r[0]).toFixed(3)} / ${(r[2] / r[0]).toFixed(3)}` : '—'; };
    console.log(`| ${name} | ${(ll / points.length).toFixed(4)} | ${(br / nb).toFixed(4)} | ${cellTxt('hostile')} | ${cellTxt('ingratitude')} | ${cellTxt('quick')} | ${cellTxt('taint')} | ${cellTxt('pushedFail')} |`);
  }

  // ---------- 派西：ε、γ、κ ----------
  const pp = points.map((p, i) => [p, i] as const).filter(([p]) => p.perc);
  if (pp.length > 0) {
    const EPS = [0.03, 0.05, 0.1, 0.2, 0.35, 0.6, 1];
    const GAM = [0, 0.1, 0.2, 0.3, 0.5, 0.75, 1];
    const KAP = Array.from({ length: 31 }, (_, i) => i / 10);
    const NG = EPS.length * GAM.length * KAP.length;
    const idx = (a: number, g: number, b: number): number => (a * GAM.length + g) * KAP.length + b;
    const fixed = fixedOf(chosen);
    // 每個派西點：沒有梅林資訊的真實世界對數概似、真梅林那根的機率；每個 (ε, γ, κ) 的同樣兩個數。
    const noInfo: number[] = [];
    const noInfoSplit: number[] = [];
    const table: Float64Array[] = [];
    const split: Float64Array[] = [];
    for (const [p] of pp) {
      const base = Array.from(post(p, fixed));
      const thumbs = p.perc!.obs.knownWizards!;
      const ba = p.perc!.bitOf(thumbs[0]);
      const bb = p.perc!.bitOf(thumbs[1]);
      const pTrue = (wts: readonly number[]): number => {
        let pa = 0;
        let pb = 0;
        p.worlds.forEach((w, i) => { if ((w & ba) === 0 && (w & bb) !== 0) pa += wts[i]; else if ((w & bb) === 0 && (w & ba) !== 0) pb += wts[i]; });
        const pf = pa + pb > 0 ? pa / (pa + pb) : 0.5;
        return p.perc!.merlinFirst ? pf : 1 - pf;
      };
      noInfo.push(Math.log(base[p.truth]));
      noInfoSplit.push(pTrue(base));
      const row = new Float64Array(NG);
      const srow = new Float64Array(NG);
      EPS.forEach((eps, a) => GAM.forEach((temper, g) => KAP.forEach((kappa, b) => {
        const mi = percivalMerlinInfo1210(p.perc!.obs, p.worlds, base, p.perc!.bitOf, { eps, kappa, temper });
        const wts = mi ? mi.wts : base;
        const Z = wts.reduce((x, y) => x + y, 0);
        row[idx(a, g, b)] = Math.log(Math.max(1e-300, wts[p.truth] / Z));
        srow[idx(a, g, b)] = pTrue(wts);
      })));
      table.push(row);
      split.push(srow);
    }
    const ppByGame = new Map<number, number[]>();
    pp.forEach(([p], i) => { const a = ppByGame.get(p.game) ?? []; a.push(i); ppByGame.set(p.game, a); });
    const sumOf = (sel: number[]): Float64Array => { const acc = new Float64Array(NG); for (const i of sel) { const r = table[i]; for (let k = 0; k < NG; k++) acc[k] += r[k]; } return acc; };
    const argmax = (acc: Float64Array): number => { let bi = 0; for (let k = 1; k < NG; k++) if (acc[k] > acc[bi]) bi = k; return bi; };
    const parts = (k: number): { eps: number; temper: number; kappa: number } => ({ eps: EPS[Math.floor(k / (GAM.length * KAP.length))], temper: GAM[Math.floor(k / KAP.length) % GAM.length], kappa: KAP[k % KAP.length] });
    const allSel = pp.map((_, i) => i);
    const accAll = sumOf(allSel);
    const k0 = argmax(accAll);
    const best0 = parts(k0);
    const noInfoAll = noInfo.reduce((a, b) => a + b, 0);
    const bs: { eps: number; temper: number; kappa: number; gain: number }[] = [];
    for (const ix of bootIdx) {
      const sel = ix.flatMap((gi) => ppByGame.get(gi) ?? []);
      if (sel.length === 0) continue;
      const acc = sumOf(sel);
      const k = argmax(acc);
      bs.push({ ...parts(k), gain: acc[k0] - sel.reduce((a, i) => a + noInfo[i], 0) });
    }
    const at = (eps: number, temper: number, kappa: number): number => idx(EPS.indexOf(eps), GAM.indexOf(temper), KAP.findIndex((x) => Math.abs(x - kappa) < 1e-9));
    const meanSplit = (k: number | null): number => (k === null ? noInfoSplit : split.map((r) => r[k])).reduce((a, b) => a + b, 0) / pp.length;
    const logSplit = (k: number | null): number => (k === null ? noInfoSplit : split.map((r) => r[k])).reduce((a, b) => a + Math.log(Math.max(1e-12, b)), 0);
    const ed = at(EDWARD_MERLIN_INFO_1210.eps, EDWARD_MERLIN_INFO_1210.temper, EDWARD_MERLIN_INFO_1210.kappa);
    const civ = (xs: number[]): string => { const [lo, hi] = ci(xs); return `[${lo}, ${hi}]`; };
    console.log(`\n## 4. Percival Merlin info (${pp.length} Percival points, on top of the calibrated flow terms)`);
    console.log(`best ε ${best0.eps} ${civ(bs.map((b) => b.eps))}, γ ${best0.temper} ${civ(bs.map((b) => b.temper))}, κ ${best0.kappa.toFixed(1)} ${civ(bs.map((b) => b.kappa))}`);
    const [gLo, gHi] = ci(bs.map((b) => b.gain));
    console.log(`log-lik of the true red set: best ${accAll[k0].toFixed(1)} vs no Merlin info ${noInfoAll.toFixed(1)} (gain ${(accAll[k0] - noInfoAll).toFixed(1)} [${gLo.toFixed(1)}, ${gHi.toFixed(1)}]); Edward (ε 0.03, γ 1, κ 3) ${accAll[ed].toFixed(1)}`);
    console.log('| params | log-lik true set | mean P(real Merlin thumb) | log-lik thumb split |');
    console.log('|---|---|---|---|');
    console.log(`| no Merlin info | ${noInfoAll.toFixed(1)} | ${meanSplit(null).toFixed(3)} | ${logSplit(null).toFixed(1)} |`);
    for (const [name, k] of [['best', k0], ['Edward', ed], ['ε 0.03 γ 0 κ 3 (split only)', at(0.03, 0, 3)], ['ε 0.2 γ 0 κ 1', at(0.2, 0, 1)]] as const) {
      console.log(`| ${name} | ${accAll[k].toFixed(1)} | ${meanSplit(k).toFixed(3)} | ${logSplit(k).toFixed(1)} |`);
    }
    // 只看姆指分法的最佳（γ 不影響分法）。
    let ks = 0;
    for (let k = 1; k < NG; k++) if (logSplit(k) > logSplit(ks)) ks = k;
    console.log(`best for the thumb split alone: ${JSON.stringify(parts(ks))}, log-lik split ${logSplit(ks).toFixed(1)}, mean P ${meanSplit(ks).toFixed(3)}`);
  }
  const out = arg('--json');
  if (out) fs.writeFileSync(out, JSON.stringify({ corrected, chosen }));
  console.log(`\ndone in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

main();
