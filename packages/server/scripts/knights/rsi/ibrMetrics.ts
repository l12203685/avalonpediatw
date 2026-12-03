/**
 * 輪流最佳回應（`ibr.ts`）每個候選另外記的指標——站長 12/03 混同分類：兩方混同的目的不同，指標分開看。
 *   藍方（混同是為了保護梅林和派西、讓他們有更多空間開能力）：
 *     - 梅林、派西被鎖定的程度：只讀動作的一方（刺客看得到的東西：公開紀錄＋認得的隊友）學這一組的局，梅林／派西在候選裡的平均後驗；
 *     - 梅林開能力：非強制、梅林不是隊長、隊上有他看得到的紅時，他投反對的比例。
 *   紅方（混同是為了能破壞任務、同時保留像藍方的可能）：
 *     - 出失敗之後被認出的程度：只讀動作的找紅（看真實分類，學這一組的局）給「出過失敗的任務上的紅」的平均 P(紅)；
 *     - 破壞成功率：隊上有紅的任務失敗的比例。
 *   投票：正常票／異常票（內黑 = 在隊上投反對、外白 = 不在隊上投贊成），分紅藍兩邊算頻率（非強制、不算隊長自己）。
 * 學表都是兩折交叉（局號奇偶）。純函數、不抽亂數。
 */
import type { ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';
import { assassinCandidates, isRed, seatEvents } from './lockFeatures';

export interface VoteFreq { n: number; normal: number; inner: number; outer: number }
export interface SideMetrics {
  vBlue: VoteFreq; vRed: VoteFreq;
  percivalPost: number; merlinAbility: number; merlinAbilityN: number;
  redPostFail: number; sabotage: number; sabotageN: number;
}

const MERLIN_SEES = new Set(['assassin', 'morgana', 'oberon', 'minion']);

export function voteFreq(games: readonly ReplayGame[], side: 'blue' | 'red'): VoteFreq {
  let n = 0; let inner = 0; let outer = 0;
  for (const g of games) {
    for (const p of g.proposals) {
      if (p.forced || p.votesReliable === false) continue;
      const team = new Set(p.teamSeats);
      p.votes.forEach((v, k) => {
        const seat = k + 1;
        if (seat === p.leaderSeat) return;
        if ((side === 'red') !== isRed(g.seatRoles[k])) return;
        n++;
        if (team.has(seat) && !v) inner++;
        else if (!team.has(seat) && v) outer++;
      });
    }
  }
  const d = n || 1;
  return { n, normal: (n - inner - outer) / d, inner: inner / d, outer: outer / d };
}

/** 內黑 < 外白 < 正常（站長 12/03：異常票是低頻，內黑最少）。 */
export function voteOrderOk(f: VoteFreq): boolean { return f.inner < f.outer && f.outer < f.normal; }

/** 違反「內黑 < 外白 < 正常」的量（守 = 0）。 */
export function voteOrderGap(f: VoteFreq): number { return Math.max(0, f.inner - f.outer) + Math.max(0, f.outer - f.normal); }

export function merlinAbility(games: readonly ReplayGame[]): { n: number; rate: number } {
  let n = 0; let rej = 0;
  for (const g of games) {
    const m = g.seatRoles.indexOf('merlin') + 1;
    if (m === 0) continue;
    for (const p of g.proposals) {
      if (p.forced || p.votesReliable === false || p.leaderSeat === m) continue;
      if (!p.teamSeats.some((s) => MERLIN_SEES.has(g.seatRoles[s - 1]))) continue;
      n++;
      if (!p.votes[m - 1]) rej++;
    }
  }
  return { n, rate: n ? rej / n : 0 };
}

interface Table { counts: Map<string, [number, number]>; pos: number; neg: number }

function fit(games: readonly ReplayGame[], cands: (g: ReplayGame) => number[], isPos: (g: ReplayGame, s: number) => boolean, view: 'truth' | 'red'): Table {
  const counts = new Map<string, [number, number]>();
  let pos = 0; let neg = 0;
  for (const g of games) {
    const c = new Set(cands(g));
    for (const s of c) { if (isPos(g, s)) pos++; else neg++; }
    for (const e of seatEvents(g, view)) {
      if (!c.has(e.seat)) continue;
      const x = counts.get(e.cls) ?? [0, 0];
      counts.set(e.cls, x);
      x[isPos(g, e.seat) ? 0 : 1]++;
    }
  }
  return { counts, pos, neg };
}

function score(t: Table, g: ReplayGame, seat: number, view: 'truth' | 'red'): number {
  let sc = 0;
  for (const e of seatEvents(g, view)) {
    if (e.seat !== seat) continue;
    const c = t.counts.get(e.cls);
    if (!c || c[0] + c[1] < 20) continue;
    sc += Math.log((c[0] + 1) / (t.pos + 2)) - Math.log((c[1] + 1) / (t.neg + 2));
  }
  return sc;
}

/** 某個角色在刺客的候選裡的平均後驗（softmax；學另一折）。 */
function rolePost(games: readonly ReplayGame[], role: string): number {
  const parts: ReplayGame[][] = [[], []];
  games.forEach((g, i) => parts[i % 2].push(g));
  const isPos = (g: ReplayGame, s: number): boolean => g.seatRoles[s - 1] === role;
  const tables = [fit(parts[1], assassinCandidates, isPos, 'red'), fit(parts[0], assassinCandidates, isPos, 'red')];
  let sum = 0; let n = 0;
  games.forEach((g, i) => {
    const target = g.seatRoles.indexOf(role as never) + 1;
    const cand = assassinCandidates(g);
    if (target === 0 || !cand.includes(target)) return;
    const sc = cand.map((s) => [s, score(tables[i % 2], g, s, 'red')] as const);
    const mx = Math.max(...sc.map(([, v]) => v));
    const z = sc.reduce((a, [, v]) => a + Math.exp(v - mx), 0);
    sum += Math.exp(sc.find(([s]) => s === target)![1] - mx) / z; n++;
  });
  return n ? sum / n : 0;
}

/** 出過失敗的任務上的紅，被只讀動作的找紅認出的程度（平均 P(紅)，先驗 = 紅的人數比例）＋ 破壞成功率。 */
function redAfterFail(games: readonly ReplayGame[]): { post: number; sabotage: number; sabotageN: number } {
  const parts: ReplayGame[][] = [[], []];
  games.forEach((g, i) => parts[i % 2].push(g));
  const all = (g: ReplayGame): number[] => g.seatRoles.map((_, k) => k + 1);
  const isPos = (g: ReplayGame, s: number): boolean => isRed(g.seatRoles[s - 1]);
  const tables = [fit(parts[1], all, isPos, 'truth'), fit(parts[0], all, isPos, 'truth')];
  let sum = 0; let n = 0; let withRed = 0; let failed = 0;
  games.forEach((g, i) => {
    const t = tables[i % 2];
    const prior = Math.log(t.pos / Math.max(1, t.neg));
    const failedSeats = new Set<number>();
    for (const q of g.quests) {
      const reds = q.teamSeats.filter((s) => isRed(g.seatRoles[s - 1]));
      if (reds.length === 0) continue;
      withRed++;
      if (q.failCount > 0) { failed++; for (const s of reds) failedSeats.add(s); }
    }
    for (const s of failedSeats) { sum += 1 / (1 + Math.exp(-(prior + score(t, g, s, 'truth')))); n++; }
  });
  return { post: n ? sum / n : 0, sabotage: withRed ? failed / withRed : 0, sabotageN: withRed };
}

export function sideMetrics(games: readonly ReplayGame[]): SideMetrics {
  const ma = merlinAbility(games);
  const ra = redAfterFail(games);
  return {
    vBlue: voteFreq(games, 'blue'), vRed: voteFreq(games, 'red'),
    percivalPost: rolePost(games, 'percival'), merlinAbility: ma.rate, merlinAbilityN: ma.n,
    redPostFail: ra.post, sabotage: ra.sabotage, sabotageN: ra.sabotageN,
  };
}
