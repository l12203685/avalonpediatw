/**
 * AI騎士 v4：v3 特徵之外多看的公開紀錄（`imitation4.ts` 上場、`scripts/knights/fidelityExtract.ts` 抽資料，兩邊用同一組函式）。
 *
 * v3 之後還是不像的地方（v3 錯誤分析，#255）：R3 起藍方在隊上投反對、R2/R3 的隊差一個人、R3 起不在隊上投贊成、R2/R3 湖誰。
 * 這裡加的是真人讀這些局面時看的東西：
 *   - 每個座位的「異常票」紀錄（外白、內黑幾次；外白的隊後來失敗幾次）；
 *   - 別的隊長提議帶這個座位的比例（大家的共識）、這個座位是不是很快要當隊長（強制局之前）；
 *   - 隊伍和上一次出任務的隊、上一次提議、這一局所有提議的關係（不同人數也算：包含上一次成功的隊、重複被否決過的隊）。
 * 全部只看公開紀錄＋自己的身分視野；數值都四捨五入到小數三位（擬合用的抽出資料也是，上場和擬合的特徵一模一樣）。
 */
import type { PlayerObservation } from '../ai/types';

const r3 = (x: number): number => Math.round(x * 1000) / 1000;

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x));
}

/** 每個座位多看的欄（湖中對象、派隊的座位分數都用）。 */
export const SEAT_EXTRA4 = [
  'oW', 'iB', 'oWFail', 'iBRound', 'popOthers', 'popAll', 'leadSoon', 'myPropCount', 'lastSuccMember', 'onLastFailed',
] as const;
/** 整隊多看的欄（派隊）。 */
export const TEAM_EXTRA4 = ['supLast', 'supLastSucc', 'ovLastGen', 'ovPrevGen', 'exactRejected', 'ovRoundUnion', 'nLeadSoon'] as const;
/** 投票多看的欄。 */
export const VOTE_EXTRA4 = [
  'teamOW', 'teamIB', 'leaderOW', 'leaderIB', 'teamPopOthers', 'exactRejected', 'supLastSucc', 'ovLastGen', 'teamLastSucc', 'teamOnLastFailed', 'attempt4',
] as const;

/** 一個決策點算一次的公開紀錄。 */
export interface History4 {
  oW: Map<string, number>;
  iB: Map<string, number>;
  oWFail: Map<string, number>;
  iBRound: Map<string, number>;
  popOthers: Map<string, number>;
  popAll: Map<string, number>;
  myProp: Map<string, number>;
  leadSoon: Set<string>;
  /** 上一次出任務的隊、結果。 */
  lastMission: readonly string[];
  lastMissionSucc: boolean;
  lastSucc: readonly string[];
  lastFailed: readonly string[];
  /** 上一次提議。 */
  lastProp: readonly string[];
  /** 這一場被否決過的提議（隊伍）。 */
  rejected: ReadonlyArray<readonly string[]>;
  /** 這一局（同一個任務回合）所有提議帶過的人。 */
  roundUnion: Set<string>;
}

export function history4(obs: PlayerObservation): History4 {
  const votes = obs.voteHistory ?? [];
  const me = obs.myPlayerId;
  const ids = obs.allPlayerIds;
  const n = ids.length;
  const oW = new Map<string, number>();
  const iB = new Map<string, number>();
  const oWFail = new Map<string, number>();
  const iBRound = new Map<string, number>();
  const popOthers = new Map<string, number>();
  const popAll = new Map<string, number>();
  const myProp = new Map<string, number>();
  const others = new Map<string, number>();
  const add = (m: Map<string, number>, id: string, v = 1): void => { m.set(id, (m.get(id) ?? 0) + v); };
  const failedTeams = obs.questHistory.filter((q) => q.result === 'fail');
  const outcomeFail = (v: (typeof votes)[number]): boolean => v.approved && failedTeams.some((q) => q.round === v.round && sameSet(q.team, v.team));
  const rejected: string[][] = [];
  const roundUnion = new Set<string>();
  for (const v of votes) {
    const forced = (v.attempt ?? 1) >= 5;
    const failed = outcomeFail(v);
    if (!v.approved) rejected.push([...v.team]);
    if (v.round === obs.currentRound) for (const id of v.team) roundUnion.add(id);
    for (const id of v.team) add(popAll, id);
    if (v.leader === me) for (const id of v.team) add(myProp, id);
    for (const id of ids) if (id !== v.leader && id !== me) { add(others, id); if (v.team.includes(id)) add(popOthers, id); }
    if (forced) continue;
    for (const [id, yes] of Object.entries(v.votes ?? {})) {
      const on = v.team.includes(id) || v.leader === id;
      if (!on && yes) { add(oW, id); if (failed) add(oWFail, id); }
      if (on && !yes) { add(iB, id); if (v.round === obs.currentRound) add(iBRound, id); }
    }
  }
  for (const id of ids) {
    popAll.set(id, votes.length ? (popAll.get(id) ?? 0) / votes.length : 0);
    const o = others.get(id) ?? 0;
    popOthers.set(id, o ? (popOthers.get(id) ?? 0) / o : 0);
  }
  // 強制局之前還會當隊長的人（現在的隊長之後，照座位順序）。
  const leadSoon = new Set<string>();
  const li = ids.indexOf(obs.currentLeader);
  const left = Math.max(0, 4 - (obs.failCount ?? 0));
  if (li >= 0) for (let d = 1; d <= left; d++) leadSoon.add(ids[(li + d) % n]);
  const lastQ = obs.questHistory.length ? obs.questHistory[obs.questHistory.length - 1] : undefined;
  const succ = obs.questHistory.filter((q) => q.result === 'success');
  return {
    oW, iB, oWFail, iBRound, popOthers, popAll, myProp, leadSoon,
    lastMission: lastQ?.team ?? [], lastMissionSucc: lastQ?.result === 'success',
    lastSucc: succ.length ? succ[succ.length - 1].team : [], lastFailed: failedTeams.length ? failedTeams[failedTeams.length - 1].team : [],
    lastProp: votes.length ? votes[votes.length - 1].team : [], rejected, roundUnion,
  };
}

/** 每個座位的 v4 多看的欄（`SEAT_EXTRA4` 的順序），座位照 `obs.allPlayerIds`。 */
export function seatExtra4(obs: PlayerObservation, h: History4 = history4(obs)): number[][] {
  const lastSucc = new Set(h.lastSucc);
  const lastFailed = new Set(h.lastFailed);
  return obs.allPlayerIds.map((id) => [
    Math.min(3, h.oW.get(id) ?? 0) / 3,
    Math.min(3, h.iB.get(id) ?? 0) / 3,
    Math.min(2, h.oWFail.get(id) ?? 0) / 2,
    Math.min(2, h.iBRound.get(id) ?? 0) / 2,
    h.popOthers.get(id) ?? 0,
    h.popAll.get(id) ?? 0,
    h.leadSoon.has(id) ? 1 : 0,
    Math.min(3, h.myProp.get(id) ?? 0) / 3,
    lastSucc.has(id) ? 1 : 0,
    lastFailed.has(id) ? 1 : 0,
  ].map(r3));
}

/** 派隊決策點的 v4 資料（擬合時存下來、上場時從局面算）。座位索引 0..n-1。 */
export interface TeamSpot4 {
  /** n × SEAT_EXTRA4 */
  S4: number[][];
  /** 上一次出任務的隊、上一次成功的隊、上一次提議、被否決過的提議（座位索引）。 */
  lm: number[];
  lmSucc: 0 | 1;
  pp: number[];
  rej: number[][];
  /** 這一局所有提議帶過的人、強制局之前會當隊長的人。 */
  ru: number[];
  ls: number[];
}

export function teamSpot4(obs: PlayerObservation): TeamSpot4 {
  const h = history4(obs);
  const ids = obs.allPlayerIds;
  const ix = (xs: Iterable<string>): number[] => [...xs].map((id) => ids.indexOf(id)).filter((i) => i >= 0).sort((a, b) => a - b);
  return {
    S4: seatExtra4(obs, h), lm: ix(h.lastMission), lmSucc: h.lastMissionSucc ? 1 : 0, pp: ix(h.lastProp),
    rej: h.rejected.map((t) => ix(t)), ru: ix(h.roundUnion), ls: ix(h.leadSoon),
  };
}

const maskOf = (xs: readonly number[]): number => xs.reduce((m, i) => m | (1 << i), 0);
function popcount(x: number): number {
  let c = 0;
  while (x) { x &= x - 1; c++; }
  return c;
}

/** 一組候選隊（座位索引的位元）的 v4 整隊欄（`TEAM_EXTRA4` 的順序）。 */
export function teamExtra4(spot: TeamSpot4, teamMask: number, k: number): number[] {
  const mL = maskOf(spot.lm); const nL = spot.lm.length;
  const mP = maskOf(spot.pp); const nP = spot.pp.length;
  const ovL = popcount(teamMask & mL);
  const sup = nL > 0 && nL < k && ovL === nL ? 1 : 0;
  let exactRej = 0;
  for (const t of spot.rej) if (t.length === k && maskOf(t) === teamMask) { exactRej = 1; break; }
  return [
    sup,
    sup * spot.lmSucc,
    nL ? r3(ovL / nL) : 0,
    nP ? r3(popcount(teamMask & mP) / nP) : 0,
    exactRej,
    r3(popcount(teamMask & maskOf(spot.ru)) / Math.max(1, k)),
    r3(popcount(teamMask & maskOf(spot.ls)) / Math.max(1, k)),
  ];
}

/** 投票的 v4 多看的欄（`VOTE_EXTRA4` 的順序）。 */
export function voteExtra4(obs: PlayerObservation): number[] {
  const h = history4(obs);
  const me = obs.myPlayerId;
  const team = obs.proposedTeam;
  const others = team.filter((id) => id !== me);
  const k = Math.max(1, team.length);
  const ko = Math.max(1, others.length);
  const avg = (m: Map<string, number>, cap: number): number => others.reduce((s, id) => s + Math.min(cap, m.get(id) ?? 0) / cap, 0) / ko;
  const leader = obs.currentLeader;
  const lastSet = new Set(h.lastMission);
  const ovL = team.filter((id) => lastSet.has(id)).length;
  const nL = h.lastMission.length;
  const sup = nL > 0 && nL < team.length && ovL === nL ? 1 : 0;
  const succSet = new Set(h.lastSucc);
  const failSet = new Set(h.lastFailed);
  return [
    avg(h.oW, 3),
    avg(h.iB, 3),
    Math.min(3, h.oW.get(leader) ?? 0) / 3,
    Math.min(3, h.iB.get(leader) ?? 0) / 3,
    others.reduce((s, id) => s + (h.popOthers.get(id) ?? 0), 0) / ko,
    h.rejected.some((t) => sameSet(t, team)) ? 1 : 0,
    sup && h.lastMissionSucc ? 1 : 0,
    nL ? ovL / nL : 0,
    team.filter((id) => succSet.has(id)).length / k,
    team.filter((id) => failSet.has(id)).length / k,
    (obs.failCount ?? 0) >= 3 ? 1 : 0,
  ].map(r3);
}

// ── 紅方任務牌：兩個（以上）相認紅同隊時一起看（站長的決定 1b） ─────────────

/** 紅方任務牌的「同隊相認紅」欄（任務層級：同一隊的相認紅看到的一樣，所以兩個人算出來的一致）。 */
export const PAIR_FEATURES = [
  'bias', 'r1', 'r2', 'r3', 'r4', 'r5', 'need2', 'rf1', 'bw1', 'reds3', 'leaderRed', 'sz', 'prevFailWithMate', 'lastFailed',
] as const;

/** 我認得的、在這一隊上的紅（不含自己）。 */
export function matesOnTeam(obs: PlayerObservation): string[] {
  return obs.proposedTeam.filter((id) => id !== obs.myPlayerId && obs.knownEvils.includes(id));
}

export function pairFeatures(obs: PlayerObservation, failsNeeded: number): number[] {
  const mates = matesOnTeam(obs);
  const reds = new Set([obs.myPlayerId, ...mates]);
  const r = obs.currentRound;
  const fails = (obs.questResults ?? []).filter((x) => x === 'fail').length;
  const wins = (obs.questResults ?? []).filter((x) => x === 'success').length;
  const lastQ = obs.questHistory.length ? obs.questHistory[obs.questHistory.length - 1] : undefined;
  const prevFail = obs.questHistory.some((q) => q.result === 'fail' && [...reds].filter((id) => q.team.includes(id)).length >= 2);
  return [
    1, r === 1 ? 1 : 0, r === 2 ? 1 : 0, r === 3 ? 1 : 0, r === 4 ? 1 : 0, r === 5 ? 1 : 0,
    failsNeeded >= 2 ? 1 : 0, fails >= 1 ? 1 : 0, wins >= 1 ? 1 : 0, reds.size >= 3 ? 1 : 0,
    reds.has(obs.currentLeader) ? 1 : 0,
    obs.proposedTeam.length / 5, prevFail ? 1 : 0, lastQ?.result === 'fail' ? 1 : 0,
  ];
}
