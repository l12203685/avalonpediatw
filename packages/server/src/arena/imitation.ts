/**
 * AI騎士 v3：模仿真人的那一步（站長 2026-11-30：「這些AI騎士 在真實對戰局面上 碰到同樣情境 都能做出該玩家的同樣行動」）。
 *
 * 和 v2（`residual.ts`）一樣是「引擎先決定、這一層再對同一組合法選項重新打分」，差在三件事：
 *   1. 分兩層（階層式模仿）：先用所有入選玩家的全部決策點擬合一個「全體真人」模型（不再只抽 3000 點），
 *      再用每位玩家自己的牌局擬合他的那一層，往全體收縮（資料少的玩家自動靠向全體）。上場時存的是兩層加起來的權重。
 *   2. 特徵多了真人讀局面的方式：座位相對位置（第 1 局的派法習慣）、和上一次提議／自己上一次提議差幾個人、
 *      誰和自己一起上過成功／失敗的任務、自己是不是下一任隊長、自己湖中看到的結果在不在隊上、兩根拇指在不在隊上……
 *   3. 派隊是「所有合法的隊一起排名」（listwise softmax），座位特徵加總 ＋ 整隊特徵（成對、相鄰、差一個人），給前三名。
 *
 * v3 的特徵是 v2 特徵後面再接新的欄（前面的欄和 v2 完全一樣），所以同一份抽出來的資料可以重擬 v2 來對照。
 * 擬合在 `imitationFit.ts`（L-BFGS，純 TypeScript、決定性），抽資料／評估在 `scripts/knights/`。
 *
 * 硬規則照 v2：模型挑「最像他」的合法動作，之後才套硬規則（`knightAgent.ts`：藍方隊伍與投票的引擎閘門、A0、A1……）。
 */
import { sampledQuestCard98 } from '../ai/Round98';
import { loneRedR1Card99 } from '../ai/LoneRedR1Card99';
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from '../ai/AgentTuning';
import type { PlayerObservation } from '../ai/types';
import {
  CLAIM_FEATURES, QUEST_FEATURES, SEAT_FEATURES, TEAM_GROUPS, VOTE_FEATURES, VOTE_GROUPS,
  claimFeatures, combinations, history, questFeatures, seatFeatures, sigmoid, softmax, teamGroupOf, topK, voteFeatures, voteGroupOf,
  type History, type RankedTeam, type TeamGroup, type VoteGroup, type Weights,
} from './residual';

export const IMITATION_VERSION = 3;

// ── 特徵清單（v2 的欄在前、v3 新的欄接在後面） ─────────────────

const OFFSETS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
/** 座位多的欄。off{d} = 從自己往後數第 d 家（同一個座位圈）。 */
export const SEAT_EXTRA3 = [
  ...OFFSETS.map((d) => `off${d}`),
  ...OFFSETS.map((d) => `off${d}_R1`),
  'inMyLast', 'failWithMe', 'succWithMe', 'lastMissionSucc', 'approvedLastMission', 'ledLastMission',
] as const;
export const SEAT3 = [...SEAT_FEATURES, ...SEAT_EXTRA3] as const;
/** 整隊的欄（v2 的三個在前）。 */
export const TEAM_EXTRA3 = [
  'exactEng', 'exactPrevProp', 'exactLastMission',
  'ovPrevProp', 'swap1PrevProp', 'swap1LastMission', 'exactMyLast', 'swap1MyLast', 'ovMyLast', 'pairFail', 'pairSucc', 'consec', 'consec_R1',
] as const;
export const TEAM3 = [...SEAT3, ...TEAM_EXTRA3] as const;
export const VOTE_EXTRA3 = [
  'nextLeaderMe', 'iLeadBeforeForced', 'teamOvMyLast', 'teamMyRejecters', 'teamFailExpAvg', 'r1', 'r1a1', 'leaderAppMe',
  'teamMyLakeGood', 'teamMyLakeBad', 'teamFailWithMe', 'teamSuccAll', 'leaderThumb', 'teamBothThumbs', 'teamOneThumb', 'exactMyLast',
] as const;
export const VOTE3 = [...VOTE_FEATURES, ...VOTE_EXTRA3] as const;
export const QUEST_EXTRA3 = ['r1', 'leaderMe', 'needTwo', 'lastFailed', 'seenR1', 'redAhead', 'blueAhead'] as const;
export const QUEST3 = [...QUEST_FEATURES, ...QUEST_EXTRA3] as const;
export const CLAIM_EXTRA3 = ['targetFailWithMe', 'targetOnLastMission', 'r3', 'targetLeader', 'targetApprovedMe'] as const;
export const CLAIM3 = [...CLAIM_FEATURES, ...CLAIM_EXTRA3] as const;

export const V2_LEN = {
  seat: SEAT_FEATURES.length, teamExtra: 3, vote: VOTE_FEATURES.length, quest: QUEST_FEATURES.length, claim: CLAIM_FEATURES.length,
} as const;

export type LakeSide = 'good' | 'evil';

/** 一隻 AI騎士 的 v3 權重（全體 ＋ 他自己那一層，已經加好）。 */
export interface ImitationWeights {
  version: number;
  team?: Partial<Record<TeamGroup, Weights>>;
  vote?: Partial<Record<VoteGroup, Weights>>;
  quest?: Weights;
  lakeTarget?: Partial<Record<LakeSide, Weights>>;
  lakeClaim?: Weights;
  assassinate?: Weights;
}

// ── 小工具 ─────────────────────────────────────────────────

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x));
}

const fails = (obs: PlayerObservation): number => (obs.questResults ?? []).filter((r) => r === 'fail').length;
const wins = (obs: PlayerObservation): number => (obs.questResults ?? []).filter((r) => r === 'success').length;

function teamSizeOf(obs: PlayerObservation): number {
  return AVALON_CONFIG[obs.playerCount]?.questTeams[obs.currentRound - 1] ?? 3;
}

function failsNeededOf(obs: PlayerObservation): number {
  return AVALON_CONFIG[obs.playerCount]?.questFailsRequired[obs.currentRound - 1] ?? 1;
}

const comboCache = new Map<string, number[][]>();
export function combosOf(n: number, k: number): number[][] {
  const key = `${n}|${k}`;
  let c = comboCache.get(key);
  if (!c) { c = combinations(n, k); comboCache.set(key, c); }
  return c;
}

/** v3 多看的公開紀錄（每個決策點算一次）。 */
export interface History3 {
  /** 我上一次（這一場）派的隊。 */
  myLast: readonly string[];
  /** 和我一起上過失敗／成功任務的次數。 */
  failWithMe: Map<string, number>;
  succWithMe: Map<string, number>;
  /** 上一次任務成功了沒。 */
  lastMissionSucc: boolean;
  /** 上一次出任務的那一隊：誰投贊成、誰是隊長。 */
  approvedLastMission: Set<string>;
  ledLastMission: string | null;
  /** 我上一次派隊投反對的人。 */
  rejMine: Set<string>;
  appMine: Set<string>;
  /** 一起上過失敗／成功任務的成對次數（`a|b`，a < b 的座位索引）。 */
  pairFail: Map<string, number>;
  pairSucc: Map<string, number>;
}

export function history3(obs: PlayerObservation): History3 {
  const me = obs.myPlayerId;
  const votes = obs.voteHistory ?? [];
  let mine: (typeof votes)[number] | undefined;
  for (const v of votes) if (v.leader === me) mine = v;
  const failWithMe = new Map<string, number>();
  const succWithMe = new Map<string, number>();
  const pairFail = new Map<string, number>();
  const pairSucc = new Map<string, number>();
  const idx = new Map(obs.allPlayerIds.map((id, i) => [id, i]));
  for (const q of obs.questHistory) {
    const failed = q.result === 'fail';
    if (q.team.includes(me)) {
      const m = failed ? failWithMe : succWithMe;
      for (const id of q.team) if (id !== me) m.set(id, (m.get(id) ?? 0) + 1);
    }
    const pm = failed ? pairFail : pairSucc;
    const seats = q.team.map((id) => idx.get(id) ?? -1).filter((i) => i >= 0).sort((a, b) => a - b);
    for (let a = 0; a < seats.length; a++) for (let b = a + 1; b < seats.length; b++) {
      const key = `${seats[a]}|${seats[b]}`;
      pm.set(key, (pm.get(key) ?? 0) + 1);
    }
  }
  const lastQ = obs.questHistory.length ? obs.questHistory[obs.questHistory.length - 1] : undefined;
  const passed = lastQ ? [...votes].reverse().find((v) => v.round === lastQ.round && v.approved && sameSet(v.team, lastQ.team)) : undefined;
  const approvedLastMission = new Set(Object.entries(passed?.votes ?? {}).filter(([, y]) => y).map(([id]) => id));
  const rejMine = new Set<string>();
  const appMine = new Set<string>();
  for (const [id, y] of Object.entries(mine?.votes ?? {})) if (id !== me) (y ? appMine : rejMine).add(id);
  return {
    myLast: mine?.team ?? [], failWithMe, succWithMe, lastMissionSucc: lastQ?.result === 'success', approvedLastMission,
    ledLastMission: passed?.leader ?? null, rejMine, appMine, pairFail, pairSucc,
  };
}

// ── 座位與派隊 ─────────────────────────────────────────────

/** 每個座位的 v3 特徵（`SEAT3` 的順序；前面的欄 = v2 的 `seatFeatures`）。 */
export function seatFeatures3(
  obs: PlayerObservation, engine: readonly string[], tuning: Readonly<Partial<AgentTuning>>, h: History = history(obs), h3: History3 = history3(obs),
): number[][] {
  const base = seatFeatures(obs, engine, tuning, h);
  const ids = obs.allPlayerIds;
  const n = ids.length;
  const me = ids.indexOf(obs.myPlayerId);
  const r1 = obs.currentRound === 1 ? 1 : 0;
  const myLast = new Set(h3.myLast);
  const lastMission = new Set(h.lastMission);
  return ids.map((id, i) => {
    const d = (i - me + n) % n;
    const off = OFFSETS.map((o) => (d === o ? 1 : 0));
    return [
      ...base[i],
      ...off,
      ...off.map((v) => v * r1),
      myLast.has(id) ? 1 : 0,
      Math.min(2, h3.failWithMe.get(id) ?? 0),
      Math.min(3, h3.succWithMe.get(id) ?? 0),
      lastMission.has(id) && h3.lastMissionSucc ? 1 : 0,
      h3.approvedLastMission.has(id) ? 1 : 0,
      h3.ledLastMission === id ? 1 : 0,
    ];
  });
}

/** 一個派隊決策點（擬合時從抽出來的資料重建，上場時從局面算；兩邊用同一個打分函式）。座位用索引 0..n-1。 */
export interface TeamSpot3 {
  n: number;
  k: number;
  r1: boolean;
  /** n × SEAT3 */
  S: readonly (readonly number[])[];
  eng: readonly number[];
  prev: readonly number[];
  last: readonly number[];
  myLast: readonly number[];
  /** 成對：[a, b, 次數]（a < b）。 */
  pairFail: ReadonlyArray<readonly [number, number, number]>;
  pairSucc: ReadonlyArray<readonly [number, number, number]>;
}

export function teamSpot3(obs: PlayerObservation, engineTeam: readonly string[], tuning: Readonly<Partial<AgentTuning>>): TeamSpot3 {
  const h = history(obs);
  const h3 = history3(obs);
  const ids = obs.allPlayerIds;
  const ix = (xs: readonly string[]): number[] => xs.map((id) => ids.indexOf(id)).filter((i) => i >= 0).sort((a, b) => a - b);
  const pairs = (m: Map<string, number>): Array<[number, number, number]> =>
    [...m.entries()].map(([key, c]) => { const [a, b] = key.split('|').map(Number); return [a, b, c] as [number, number, number]; }).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return {
    n: ids.length, k: teamSizeOf(obs), r1: obs.currentRound === 1,
    S: seatFeatures3(obs, engineTeam, tuning, h, h3),
    eng: ix(engineTeam), prev: ix(h.lastProp), last: ix(h.lastMission), myLast: ix(h3.myLast),
    pairFail: pairs(h3.pairFail), pairSucc: pairs(h3.pairSucc),
  };
}

const maskOf = (xs: readonly number[]): number => xs.reduce((m, i) => m | (1 << i), 0);
function popcount(x: number): number {
  let c = 0;
  while (x) { x &= x - 1; c++; }
  return c;
}

/** 每一組候選隊的整隊特徵所需的預先整理（一個決策點一次）。 */
export interface TeamPrep {
  combos: number[][];
  masks: Int32Array;
  /** 每組候選的整隊特徵（C × TEAM_EXTRA3），扁平（float32：擬合時一次存上萬個決策點）。 */
  E: Float32Array;
}

export function prepTeam(spot: TeamSpot3): TeamPrep {
  const { n, k } = spot;
  const combos = combosOf(n, k);
  const E3 = TEAM_EXTRA3.length;
  const E = new Float32Array(combos.length * E3);
  const masks = new Int32Array(combos.length);
  const mEng = maskOf(spot.eng); const mPrev = maskOf(spot.prev); const mLast = maskOf(spot.last); const mMine = maskOf(spot.myLast);
  const pf = new Float64Array(n * n); const ps = new Float64Array(n * n);
  for (const [a, b, c] of spot.pairFail) { pf[a * n + b] = c; pf[b * n + a] = c; }
  for (const [a, b, c] of spot.pairSucc) { ps[a * n + b] = c; ps[b * n + a] = c; }
  const pairsK = Math.max(1, (k * (k - 1)) / 2);
  for (let c = 0; c < combos.length; c++) {
    const t = combos[c];
    const m = maskOf(t);
    masks[c] = m;
    const o = c * E3;
    const ov = (mm: number, size: number): number => (size === k ? popcount(m & mm) : -1);
    const ovEng = ov(mEng, spot.eng.length); const ovPrev = ov(mPrev, spot.prev.length); const ovLast = ov(mLast, spot.last.length); const ovMine = ov(mMine, spot.myLast.length);
    let pFail = 0; let pSucc = 0; let consec = 0;
    for (let a = 0; a < t.length; a++) for (let b = a + 1; b < t.length; b++) { pFail += pf[t[a] * n + t[b]]; pSucc += ps[t[a] * n + t[b]]; }
    for (let a = 0; a < t.length; a++) if (m & (1 << ((t[a] + 1) % n))) consec++;
    const cons = consec / Math.max(1, k - 1);
    E[o] = ovEng === k ? 1 : 0;
    E[o + 1] = ovPrev === k ? 1 : 0;
    E[o + 2] = ovLast === k ? 1 : 0;
    E[o + 3] = ovPrev >= 0 ? ovPrev / k : 0;
    E[o + 4] = ovPrev === k - 1 ? 1 : 0;
    E[o + 5] = ovLast === k - 1 ? 1 : 0;
    E[o + 6] = ovMine === k ? 1 : 0;
    E[o + 7] = ovMine === k - 1 ? 1 : 0;
    E[o + 8] = ovMine >= 0 ? ovMine / k : 0;
    E[o + 9] = Math.min(3, pFail / pairsK * 3);
    E[o + 10] = Math.min(3, pSucc / pairsK * 3);
    E[o + 11] = Math.min(1, cons);
    E[o + 12] = spot.r1 ? Math.min(1, cons) : 0;
  }
  return { combos, masks, E };
}

/** 每組候選隊的分數（座位分數加總 ＋ 整隊特徵）。w = TEAM3 順序的權重向量。 */
export function teamScores(spot: TeamSpot3, prep: TeamPrep, w: ArrayLike<number>): Float64Array {
  const F = SEAT3.length;
  const E3 = TEAM_EXTRA3.length;
  const u = new Float64Array(spot.n);
  for (let i = 0; i < spot.n; i++) { const s = spot.S[i]; let v = 0; for (let f = 0; f < F; f++) if (s[f] !== 0) v += w[f] * s[f]; u[i] = v; }
  const z = new Float64Array(prep.combos.length);
  for (let c = 0; c < prep.combos.length; c++) {
    let v = 0;
    for (const i of prep.combos[c]) v += u[i];
    const o = c * E3;
    for (let e = 0; e < E3; e++) { const x = prep.E[o + e]; if (x !== 0) v += w[F + e] * x; }
    z[c] = v;
  }
  return z;
}

// ── 投票、任務牌、湖中宣告 ──────────────────────────────────

export function voteFeatures3(obs: PlayerObservation, engineVote: boolean, tuning: Readonly<Partial<AgentTuning>>): number[] {
  const base = voteFeatures(obs, engineVote, tuning);
  const h = history(obs);
  const h3 = history3(obs);
  const ids = obs.allPlayerIds;
  const n = ids.length;
  const me = obs.myPlayerId;
  const team = obs.proposedTeam;
  const others = team.filter((id) => id !== me);
  const k = Math.max(1, team.length);
  const li = ids.indexOf(obs.currentLeader);
  const mi = ids.indexOf(me);
  const attempt = (obs.failCount ?? 0) + 1;
  const ahead = (mi - li + n) % n; // 我在隊長之後第幾家
  const thumbs = obs.knownWizards ?? [];
  const myLakeGood = new Set((obs.myLakeResults ?? []).filter((l) => l.result === 'good').map((l) => l.targetId));
  const myLakeBad = new Set((obs.myLakeResults ?? []).filter((l) => l.result === 'evil').map((l) => l.targetId));
  const thumbsOn = thumbs.filter((id) => team.includes(id)).length;
  return [
    ...base,
    ahead === 1 ? 1 : 0,
    ahead >= 1 && ahead <= 5 - attempt ? 1 : 0,
    h3.myLast.length ? team.filter((id) => h3.myLast.includes(id)).length / k : 0,
    others.filter((id) => h3.rejMine.has(id)).length,
    // 隊上（自己以外）的人在失敗任務上的平均份量（v2 的 `teamFailExp` 是加總，這裡除以隊伍人數）。
    others.reduce((s, id) => s + Math.min(2, h.failExp.get(id) ?? 0), 0) / k,
    obs.currentRound === 1 ? 1 : 0,
    obs.currentRound === 1 && attempt === 1 ? 1 : 0,
    obs.currentLeader !== me && h3.appMine.has(obs.currentLeader) ? 1 : 0,
    others.filter((id) => myLakeGood.has(id)).length,
    others.filter((id) => myLakeBad.has(id)).length,
    others.reduce((s, id) => s + Math.min(2, h3.failWithMe.get(id) ?? 0), 0),
    others.filter((id) => h.succAll.has(id)).length / k,
    thumbs.includes(obs.currentLeader) && obs.currentLeader !== me ? 1 : 0,
    thumbs.length === 2 && thumbsOn === 2 ? 1 : 0,
    thumbs.length === 2 && thumbsOn === 1 ? 1 : 0,
    h3.myLast.length === team.length && sameSet(h3.myLast, team) ? 1 : 0,
  ];
}

export function questFeatures3(obs: PlayerObservation, engineCard: 'success' | 'fail'): number[] {
  const base = questFeatures(obs, engineCard);
  const seen = base[QUEST_FEATURES.indexOf('teamKnownRed')];
  const lastQ = obs.questHistory.length ? obs.questHistory[obs.questHistory.length - 1] : undefined;
  return [
    ...base,
    obs.currentRound === 1 ? 1 : 0,
    obs.currentLeader === obs.myPlayerId ? 1 : 0,
    failsNeededOf(obs) >= 2 ? 1 : 0,
    lastQ?.result === 'fail' ? 1 : 0,
    obs.currentRound === 1 ? seen : 0,
    fails(obs) > wins(obs) ? 1 : 0,
    wins(obs) > fails(obs) ? 1 : 0,
  ];
}

export function claimFeatures3(obs: PlayerObservation, targetId: string, truth: 'good' | 'evil', engineClaim: 'good' | 'evil' | null, tuning: Readonly<Partial<AgentTuning>>): number[] {
  const base = claimFeatures(obs, targetId, truth, engineClaim, tuning);
  const h = history(obs);
  const h3 = history3(obs);
  return [
    ...base,
    Math.min(2, h3.failWithMe.get(targetId) ?? 0),
    h.lastMission.includes(targetId) ? 1 : 0,
    obs.currentRound >= 3 ? 1 : 0,
    h.ledRound.has(targetId) ? 1 : 0,
    h3.appMine.has(targetId) ? 1 : 0,
  ];
}

/** 湖中對象／刺殺的候選與 v3 座位特徵。 */
export function pickCandidates3(obs: PlayerObservation, candidates: readonly string[], engineTarget: string, tuning: Readonly<Partial<AgentTuning>>): { ids: string[]; X: number[][] } {
  const S = seatFeatures3(obs, [engineTarget], tuning);
  const ids = candidates.filter((id) => obs.allPlayerIds.includes(id));
  return { ids, X: ids.map((id) => S[obs.allPlayerIds.indexOf(id)]) };
}

// ── 權重向量 ───────────────────────────────────────────────

const vecCache = new WeakMap<Weights, Map<readonly string[], Float64Array>>();
/** `{特徵: 權重}` → 照特徵順序的向量（沒寫的 = 0）。 */
export function vectorOf(w: Weights, names: readonly string[]): Float64Array {
  let m = vecCache.get(w);
  if (!m) { m = new Map(); vecCache.set(w, m); }
  let v = m.get(names);
  if (!v) { v = Float64Array.from(names.map((k) => w[k] ?? 0)); m.set(names, v); }
  return v;
}

export function dotv(w: ArrayLike<number>, x: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== 0) s += w[i] * x[i];
  return s;
}

// ── 上場用 ─────────────────────────────────────────────────

/** 依分數排出前幾名的隊（同分照候選順序）。 */
export function rankTeams3(spot: TeamSpot3, w: Weights, top: number, ids: readonly string[]): RankedTeam[] {
  const prep = prepTeam(spot);
  const z = Array.from(teamScores(spot, prep, vectorOf(w, TEAM3)));
  const p = softmax(z);
  return topK(z, top).map((c) => ({ team: prep.combos[c].map((i) => ids[i]), p: p[c] }));
}

/**
 * 一隻 v3 AI騎士 的模仿層（同 `ResidualPolicy` 的介面，`knightAgent.ts` 兩種都能接）。沒有那一種決策的權重時照引擎。
 */
export class ImitationPolicy {
  constructor(private readonly weights: ImitationWeights, private readonly tuning: Readonly<Partial<AgentTuning>>) {}

  rankTeams(obs: PlayerObservation, engineTeam: readonly string[], top = 3): RankedTeam[] {
    const w = this.weights.team?.[teamGroupOf(obs.myRole as string, obs.myTeam)];
    if (!w) return [{ team: [...engineTeam], p: 1 }];
    const spot = teamSpot3(obs, engineTeam, this.tuning);
    if (spot.k > spot.n || engineTeam.length !== spot.k) return [{ team: [...engineTeam], p: 1 }];
    return rankTeams3(spot, w, top, obs.allPlayerIds);
  }

  team(obs: PlayerObservation, engineTeam: readonly string[]): string[] {
    return this.rankTeams(obs, engineTeam, 1)[0].team;
  }

  approveProb(obs: PlayerObservation, engineVote: boolean): number | null {
    const on = obs.proposedTeam.includes(obs.myPlayerId);
    const w = this.weights.vote?.[voteGroupOf(obs.myRole as string, obs.myTeam, on)];
    if (!w) return null;
    return sigmoid(dotv(vectorOf(w, VOTE3), voteFeatures3(obs, engineVote, this.tuning)));
  }

  vote(obs: PlayerObservation, engineVote: boolean): boolean {
    const p = this.approveProb(obs, engineVote);
    return p === null ? engineVote : p >= 0.5;
  }

  questCard(obs: PlayerObservation, engineCard: 'success' | 'fail'): 'success' | 'fail' {
    if (obs.myTeam !== 'evil') return 'success';
    // 同 v2 的硬規則：紅方已拿兩局（A1）、藍方已拿兩局、隊上有自己認得的紅（相認紅的約定）→ 照引擎。
    if (questCardForced(obs)) return engineCard;
    const w = this.weights.quest;
    if (!w) return engineCard;
    const p = sigmoid(dotv(vectorOf(w, QUEST3), questFeatures3(obs, engineCard)));
    // 第 98 回合 `overFail98b`：照機率抽（固定雜湊），不取最大值（關著 → null）。
    // `loneRedR1Card99`（LoneRedR1Card99.ts）：第 1 局落單的紅不取最大值（關著 → null，照原本）。
    return loneRedR1Card99(this.tuning, obs, p, engineCard) ?? sampledQuestCard98(this.tuning, obs, p) ?? (p >= 0.5 ? 'fail' : 'success');
  }

  lakeTarget(obs: PlayerObservation, valid: readonly string[], engineTarget: string): string {
    const w = this.weights.lakeTarget?.[obs.myTeam];
    if (!w || valid.length === 0) return engineTarget;
    const c = pickCandidates3(obs, valid, engineTarget, this.tuning);
    if (c.ids.length === 0) return engineTarget;
    const v = vectorOf(w, SEAT3);
    return c.ids[topK(c.X.map((x) => dotv(v, x)), 1)[0]];
  }

  lakeClaim(obs: PlayerObservation, targetId: string, truth: 'good' | 'evil' | undefined, engineClaim: 'good' | 'evil' | null): 'good' | 'evil' | null {
    if (obs.myTeam !== 'evil' || truth === undefined) return engineClaim; // A0：藍方照實。
    const w = this.weights.lakeClaim;
    if (!w) return engineClaim;
    return sigmoid(dotv(vectorOf(w, CLAIM3), claimFeatures3(obs, targetId, truth, engineClaim, this.tuning))) >= 0.5 ? 'evil' : 'good';
  }

  assassinate(obs: PlayerObservation, engineTarget: string): string {
    const w = this.weights.assassinate;
    if (!w) return engineTarget;
    const evil = new Set([...(obs.allEvilIds ?? []), ...obs.knownEvils, obs.myPlayerId]);
    const cands = obs.allPlayerIds.filter((id) => !evil.has(id));
    if (cands.length === 0) return engineTarget;
    const c = pickCandidates3(obs, cands, engineTarget, this.tuning);
    const v = vectorOf(w, SEAT3);
    return c.ids[topK(c.X.map((x) => dotv(v, x)), 1)[0]];
  }

  // ── 給「發言狀態影響行為」（`knightAgent.ts`）用的原始分數：同一組權重，只是不取最大值（同 `ResidualPolicy`）。 ──

  voteLogit(obs: PlayerObservation, engineVote: boolean): number | null {
    const on = obs.proposedTeam.includes(obs.myPlayerId);
    const w = this.weights.vote?.[voteGroupOf(obs.myRole as string, obs.myTeam, on)];
    if (!w) return null;
    return dotv(vectorOf(w, VOTE3), voteFeatures3(obs, engineVote, this.tuning));
  }

  questFailLogit(obs: PlayerObservation, engineCard: 'success' | 'fail'): number | null {
    if (obs.myTeam !== 'evil' || questCardForced(obs)) return null;
    const w = this.weights.quest;
    if (!w) return null;
    return dotv(vectorOf(w, QUEST3), questFeatures3(obs, engineCard));
  }

  lakeTargetScores(obs: PlayerObservation, valid: readonly string[], engineTarget: string): { ids: string[]; z: number[] } | null {
    const w = this.weights.lakeTarget?.[obs.myTeam];
    if (!w || valid.length === 0) return null;
    const c = pickCandidates3(obs, valid, engineTarget, this.tuning);
    if (c.ids.length === 0) return null;
    const v = vectorOf(w, SEAT3);
    return { ids: c.ids, z: c.X.map((x) => dotv(v, x)) };
  }

  lakeClaimLogit(obs: PlayerObservation, targetId: string, truth: 'good' | 'evil' | undefined, engineClaim: 'good' | 'evil' | null): number | null {
    if (obs.myTeam !== 'evil' || truth === undefined) return null;
    const w = this.weights.lakeClaim;
    if (!w) return null;
    return dotv(vectorOf(w, CLAIM3), claimFeatures3(obs, targetId, truth, engineClaim, this.tuning));
  }

  assassinateScores(obs: PlayerObservation, engineTarget: string): { ids: string[]; z: number[] } | null {
    const w = this.weights.assassinate;
    if (!w) return null;
    const evil = new Set([...(obs.allEvilIds ?? []), ...obs.knownEvils, obs.myPlayerId]);
    const cands = obs.allPlayerIds.filter((id) => !evil.has(id));
    if (cands.length === 0) return null;
    const c = pickCandidates3(obs, cands, engineTarget, this.tuning);
    const v = vectorOf(w, SEAT3);
    return { ids: c.ids, z: c.X.map((x) => dotv(v, x)) };
  }

  teamScores(obs: PlayerObservation, engineTeam: readonly string[], top: number): { team: string[]; z: number }[] {
    const w = this.weights.team?.[teamGroupOf(obs.myRole as string, obs.myTeam)];
    if (!w) return [{ team: [...engineTeam], z: 0 }];
    const spot = teamSpot3(obs, engineTeam, this.tuning);
    if (spot.k > spot.n || engineTeam.length !== spot.k) return [{ team: [...engineTeam], z: 0 }];
    const prep = prepTeam(spot);
    const z = Array.from(teamScores(spot, prep, vectorOf(w, TEAM3)));
    return topK(z, top).map((c) => ({ team: prep.combos[c].map((i) => obs.allPlayerIds[i]), z: z[c] }));
  }
}

/** 紅方任務牌照引擎的局面（硬規則）：紅方已拿兩局（A1）、藍方已拿兩局、隊上有自己認得的紅。 */
export function questCardForced(obs: PlayerObservation): boolean {
  if (fails(obs) >= 2 || wins(obs) >= 2) return true;
  return obs.proposedTeam.some((id) => id !== obs.myPlayerId && obs.knownEvils.includes(id));
}

// ── 檢查（profile.ts 用） ───────────────────────────────────

const WEIGHT_MAX = 50;

function checkWeights(where: string, raw: unknown, names: readonly string[], errors: string[]): Weights | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) { errors.push(`${where} 要是物件 {"特徵": 權重}`); return undefined; }
  const out: Weights = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!names.includes(k)) { errors.push(`${where}.${k}：不認得的特徵`); continue; }
    if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > WEIGHT_MAX) { errors.push(`${where}.${k} 要是 −${WEIGHT_MAX} 到 ${WEIGHT_MAX} 的數字`); continue; }
    out[k] = v;
  }
  return out;
}

function checkGroups<G extends string>(where: string, raw: unknown, groups: readonly G[], names: readonly string[], errors: string[]): Partial<Record<G, Weights>> | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) { errors.push(`${where} 要是物件`); return undefined; }
  const out: Partial<Record<G, Weights>> = {};
  for (const [g, v] of Object.entries(raw)) {
    if (!(groups as readonly string[]).includes(g)) { errors.push(`${where} 不認得「${g}」（可用：${groups.join('、')}）`); continue; }
    const w = checkWeights(`${where}.${g}`, v, names, errors);
    if (w) out[g as G] = w;
  }
  return out;
}

const KEYS = new Set(['version', 'team', 'vote', 'quest', 'lakeTarget', 'lakeClaim', 'assassinate']);

/** 檢查 profile 的 `imitation`（v3）；回傳整理過的權重（有錯時 undefined）。 */
export function validateImitation(raw: unknown, errors: string[]): ImitationWeights | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) { errors.push('imitation 要是物件'); return undefined; }
  const r = raw as Record<string, unknown>;
  const before = errors.length;
  for (const k of Object.keys(r)) if (!KEYS.has(k)) errors.push(`imitation 不認得的欄位「${k}」`);
  if (r.version !== IMITATION_VERSION) errors.push(`imitation.version 要是 ${IMITATION_VERSION}`);
  const out: ImitationWeights = { version: IMITATION_VERSION };
  const team = checkGroups('imitation.team', r.team, TEAM_GROUPS, TEAM3, errors);
  if (team) out.team = team;
  const vote = checkGroups('imitation.vote', r.vote, VOTE_GROUPS, VOTE3, errors);
  if (vote) out.vote = vote;
  if (r.quest !== undefined) { const w = checkWeights('imitation.quest', r.quest, QUEST3, errors); if (w) out.quest = w; }
  const lake = checkGroups('imitation.lakeTarget', r.lakeTarget, ['good', 'evil'] as const, SEAT3, errors);
  if (lake) out.lakeTarget = lake;
  if (r.lakeClaim !== undefined) { const w = checkWeights('imitation.lakeClaim', r.lakeClaim, CLAIM3, errors); if (w) out.lakeClaim = w; }
  if (r.assassinate !== undefined) { const w = checkWeights('imitation.assassinate', r.assassinate, SEAT3, errors); if (w) out.assassinate = w; }
  return errors.length === before ? out : undefined;
}
