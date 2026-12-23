/**
 * 派西維爾的五條線（`AgentTuning.percivalLines`，2026-12-09；站長 12/09 回報百科AI騎士 的派西維爾打得差（轉述），說明見
 * `docs/ai/percival_thumbs.md` 第 13 節）。
 *
 * 派西看到兩根拇指 A、B（一梅林一莫甘娜，分不出來）。對自己當隊長的隊，他有五條線：認 A 派 A、認 A 不派 A、認 B 派 B、認 B 不派 B、
 * A 和 B 的資訊取交集、兩根都不派。這裡用派西自己的後驗（`bayesWorlds`：每個世界恰好一根拇指是紅，好的那一根照梅林的模型讀它的提議）
 * 把五條線變成兩個假設下的成功率：
 *   - H_A = A 是梅林（B 是紅）的世界、H_B = 反過來；P_A(隊)、P_B(隊) = 該假設下這隊紅的人數少於這一局需要的失敗張數的機率。
 *     認 A 派 A／不派 A 都是在 H_A 下挑隊；交集＝兩個假設下都成立（兩者取小的那一個）。
 *   - 還沒分出來（派西自己的確定層沒有判定哪一根是紅、後驗的信心 < 門檻 τ）：分數 = (1 − α)·混合 + α·min(P_A, P_B)，
 *     α 從信心 0.5 的 1 線性降到信心 τ 的 0——越分不出來越平滑（取交集、兩根都不派；一好一壞的區域不碰），信心越高越靠向比較像梅林的那一根。
 *     兩根同時上隊在一張失敗就夠的局一定有紅，兩個假設下都是 0，不會被選到。
 *   - 分出來了（確定層判定、或信心 ≥ τ）：極化——只在梅林 M 的假設下挑隊（延伸梅林的資訊；另一根是紅），帶 M 的隊扣 λ（`percivalLinesHide`，
 *     梅林不能比派西更好認）。
 * 候選人是含自己、大小正確的所有隊；排除確定紅（`provenReds`、確定層）、過不了鐵邏輯（`ironTeamBreach`：鐵咬、第三方讀主觀視角）
 * 和邏輯閘門（`teamGateBreach`）、自己的票會反對的隊。原本的隊分數不比最好的低 ε 以上就照舊（其他層的選擇不動）。
 *
 * 只動派西（藍方、兩根拇指）當隊長的第 2 局起的提議（第 1 局照 10/14 裁定不帶拇指，`percivalNoThumbsR1`）。最後一步仍是 `enforceIronRules`。
 * 0 = 關（τ = 開關的值，只寫開關名稱 = 0.9）。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { anyGate, certaintyFor, gateOptionsFrom, teamGateBreach } from './LogicGates';
import { ironTeamBreach } from './IronGate';
import { provenReds } from './ProvenRed';
import { keepOwnTeamApprove488, ownVoteRejects } from './GoodLeadConsistent';
import { isForcedVoteRecord } from './belief/BeliefOptions';

/** 診斷計數（不影響決策）。 */
export const percivalLinesStats = { decisions: 0, replaced: 0, resolved: 0, noCandidate: 0, freshForced: 0, votes: 0, voteRejected: 0 };

/** 原本的隊在這個差距以內就照舊。 */
export const PERCIVAL_LINES_EPS = 0.02;

export interface PercivalLinesRead {
  thumbs: readonly [string, string];
  /** P(thumbs[0] 是梅林)。 */
  pFirst: number;
  /** 確定層判定的梅林（另一根是確定紅）。 */
  certainMerlin: string | null;
  /** 分出來的梅林（確定，或信心 ≥ τ）；沒分出來是 null。 */
  merlin: string | null;
}

interface Post {
  worlds: readonly number[];
  wts: readonly number[];
  bitOf: (id: string) => number;
}

function popcount(x: number): number {
  let c = 0;
  while (x) { x &= x - 1; c++; }
  return c;
}

/** 這一個決定要不要走五條線。 */
export function percivalLinesApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  return (tuning.percivalLines ?? 0) > 0
    && obs.myRole === 'percival'
    && (obs.seatTeam ?? obs.myTeam) === 'good'
    && obs.publicLoyalView !== true
    && obs.gamePhase === 'team_select'
    && (obs.currentRound ?? 1) >= 2
    && (obs.knownWizards ?? []).length === 2
    && obs.playerCount >= 6;
}

/** 讀拇指：確定層 → 後驗（每個世界恰好一根拇指是紅）。 */
export function percivalLinesRead(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, post: Post): PercivalLinesRead {
  const [a, b] = obs.knownWizards as [string, string];
  let certainMerlin: string | null = null;
  try {
    const cert = certaintyFor(obs);
    const ra = cert.isCertRed(a);
    const rb = cert.isCertRed(b);
    if (ra !== rb) certainMerlin = ra ? b : a;
  } catch {
    certainMerlin = null;
  }
  const ba = post.bitOf(a);
  const bb = post.bitOf(b);
  let tot = 0;
  let aMerlin = 0;
  post.worlds.forEach((w, i) => {
    if (((w & ba) !== 0) === ((w & bb) !== 0)) return; // 不是恰好一根紅（不該發生）
    tot += post.wts[i];
    if (w & bb) aMerlin += post.wts[i];
  });
  let pFirst = tot > 0 ? aMerlin / tot : 0.5;
  if (certainMerlin) pFirst = certainMerlin === a ? 1 : 0;
  const tau = tuning.percivalLines ?? 0.9;
  const merlin = certainMerlin ?? (pFirst >= tau ? a : 1 - pFirst >= tau ? b : null);
  return { thumbs: [a, b], pFirst, certainMerlin, merlin };
}

/**
 * 讀兩根拇指以外的人（`percivalInformedRead`）：派西知道全桌有資訊的好人只有兩根拇指裡的梅林，所以拇指以外「像有額外資訊」的人偏壞、
 * 「像一般忠臣」的人偏好。用公開的票：非強制的提議，不在隊上卻贊成（外白：在隊外替這隊背書）+1；在隊上卻反對（內黑：一般忠臣懷疑同隊的人）−1。
 * 隊長自己的票、拇指、自己不算。回傳每個人的分數（沒有出現的人 = 0）。
 */
export function percivalInformedScores(obs: PlayerObservation): Map<string, number> {
  const thumbs = new Set(obs.knownWizards ?? []);
  const me = obs.myPlayerId;
  const out = new Map<string, number>();
  for (const v of obs.voteHistory ?? []) {
    if (isForcedVoteRecord(v)) continue;
    const team = new Set(v.team);
    for (const [id, yes] of Object.entries(v.votes)) {
      if (id === me || id === v.leader || thumbs.has(id)) continue;
      const on = team.has(id);
      if (!on && yes) out.set(id, (out.get(id) ?? 0) + 1);
      if (on && !yes) out.set(id, (out.get(id) ?? 0) - 1);
    }
  }
  return out;
}

/** 後驗的世界權重照 `percivalInformedScores` 傾斜：世界裡每一個紅 j 乘 exp(κ·s_j)（κ = `percivalInformedRead`；0 = 原樣）。 */
export function percivalTiltedPost(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, post: Post): Post {
  const kappa = tuning.percivalInformedRead ?? 0;
  if (!(kappa > 0)) return post;
  const scores = [...percivalInformedScores(obs)].filter(([, v]) => v !== 0).map(([id, v]) => [post.bitOf(id), v] as const);
  if (scores.length === 0) return post;
  let tot = 0;
  const wts = post.worlds.map((w, i) => {
    let z = 0;
    for (const [b, v] of scores) if (w & b) z += v;
    const x = post.wts[i] * Math.exp(kappa * z);
    tot += x;
    return x;
  });
  return { worlds: post.worlds, wts: tot > 0 ? wts.map((x) => x / tot) : post.wts, bitOf: post.bitOf };
}

/** 派西這一局第一次當隊長的提議（`percivalLinesFresh`：第 2 局起不再整隊照派它）。 */
export function percivalFirstProposal(obs: PlayerObservation): string[] | null {
  const v = (obs.voteHistory ?? []).find((r) => r.leader === obs.myPlayerId);
  return v ? [...v.team] : null;
}

function combos(pool: readonly string[], k: number): string[][] {
  const out: string[][] = [];
  const rec = (start: number, acc: string[]): void => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i <= pool.length - (k - acc.length); i++) { acc.push(pool[i]); rec(i + 1, acc); acc.pop(); }
  };
  rec(0, []);
  return out;
}

export interface PercivalLinesScore {
  /** P(成功 | thumbs[0] 是梅林)、P(成功 | thumbs[1] 是梅林)。 */
  pA: number;
  pB: number;
  score: number;
}

/** 一個隊在兩個假設下的成功率與這一次的分數。 */
export function percivalLinesScore(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  post: Post,
  read: PercivalLinesRead,
  team: readonly string[],
): PercivalLinesScore {
  const [a, b] = read.thumbs;
  const ba = post.bitOf(a);
  const bb = post.bitOf(b);
  const mask = team.reduce((m, id) => m | post.bitOf(id), 0);
  const round = obs.currentRound ?? 1;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  let wA = 0; let sA = 0; let wB = 0; let sB = 0;
  post.worlds.forEach((w, i) => {
    const ok = popcount(w & mask) < need ? 1 : 0;
    if ((w & bb) && !(w & ba)) { wA += post.wts[i]; sA += post.wts[i] * ok; }
    else if ((w & ba) && !(w & bb)) { wB += post.wts[i]; sB += post.wts[i] * ok; }
  });
  const pA = wA > 0 ? sA / wA : 0;
  const pB = wB > 0 ? sB / wB : 0;
  const lambda = tuning.percivalLinesHide ?? 0;
  if (read.merlin) {
    const p = read.merlin === a ? pA : pB;
    return { pA, pB, score: p - (team.includes(read.merlin) ? lambda : 0) };
  }
  const tau = Math.max(0.5001, tuning.percivalLines ?? 0.9);
  const conf = Math.max(read.pFirst, 1 - read.pFirst);
  const alpha = Math.min(1, Math.max(0, (tau - conf) / (tau - 0.5)));
  const mix = read.pFirst * pA + (1 - read.pFirst) * pB;
  return { pA, pB, score: (1 - alpha) * mix + alpha * Math.min(pA, pB) };
}

/**
 * 派西當隊長的提議走五條線（`percivalLines`）。不適用、沒有後驗、沒有候選人、或原本的隊不比最好的差 ε 以上時回傳同一個動作。
 */
export function percivalLinesTeam(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction): AgentAction {
  if (action.type !== 'team_select' || !percivalLinesApplies(tuning, obs)) return action;
  percivalLinesStats.decisions++;
  const post = percivalTiltedPost(tuning, obs, bayesWorlds(obs, bayesOptionsOf(tuning)));
  if (post.worlds.length === 0) return action;
  const read = percivalLinesRead(tuning, obs, post);
  if (read.merlin) percivalLinesStats.resolved++;
  const me = obs.myPlayerId;
  const round = obs.currentRound ?? 1;
  const size = action.teamIds.length;
  let certRed: string[] = [];
  try { certRed = certaintyFor(obs).certRed(); } catch { certRed = []; }
  const barred = new Set<string>([...provenReds(obs), ...certRed, ...obs.knownEvils]);
  const gates = gateOptionsFrom(tuning);
  const ok = (team: readonly string[]): boolean => {
    if (ironTeamBreach(obs, team).length > 0) return false;
    if (anyGate(gates) && teamGateBreach(obs, certaintyFor(obs), team, round, gates) !== null) return false;
    return !ownVoteRejects(tuning, obs, team);
  };
  const pool = obs.allPlayerIds.filter((id) => id !== me && !barred.has(id));
  const scored = combos(pool, size - 1)
    .map((rest) => [me, ...rest])
    // 同分照隨機順序（不照座位序：11/10 裁定）。
    .map((team) => ({ team, s: percivalLinesScore(tuning, obs, post, read, team).score, key: Math.random() }))
    .sort((x, y) => y.s - x.s || x.key - y.key);
  // `percivalLinesFresh`：拇指的資訊進來之後（第 2 局起），不再整隊照派自己第一次的提議（原車＋1 也算）。沒有別的隊可以派時照舊。
  const first = (tuning.percivalLinesFresh ?? 0) > 0 ? percivalFirstProposal(obs) : null;
  const stale = (team: readonly string[]): boolean => !!first && first.every((id) => team.includes(id));
  const best = scored.find((c) => ok(c.team) && !stale(c.team)) ?? scored.find((c) => ok(c.team));
  if (!best) { percivalLinesStats.noCandidate++; return action; }
  const cur = percivalLinesScore(tuning, obs, post, read, action.teamIds).score;
  if (stale(action.teamIds) && !stale(best.team)) {
    percivalLinesStats.freshForced++;
    percivalLinesStats.replaced++;
    return { type: 'team_select', teamIds: best.team };
  }
  if (cur >= best.s - PERCIVAL_LINES_EPS) return action;
  percivalLinesStats.replaced++;
  return { type: 'team_select', teamIds: best.team };
}

/** `percivalInformedRead` 的投票門檻：拇指以外分數 ≥ 這個值的人在隊上、而且隊伍的成功率 < `PERCIVAL_VOTE_REJECT_BELOW` 時反對。 */
export const PERCIVAL_INFORMED_VOTE_SCORE = 2;
export const PERCIVAL_VOTE_REJECT_BELOW = 0.35;

/**
 * 派西的票（`percivalLines` 且 `percivalInformedRead` > 0）：第 3 局起非強制的提議（第 1、2 局照 D3 的一般票規則不動）、自己不是隊長
 * （也不是自己這一局派過的隊被別人再派一次：`rules488` 位元 4）；
 * 隊上有拇指以外「像有資訊」的人（分數 ≥ 2），而且傾斜後的後驗（分出梅林時只看梅林那一邊）說這隊成功率 < 0.35 → 反對。其他情況同一個動作。
 */
export function percivalLinesVote(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction): AgentAction {
  if (action.type !== 'team_vote' || !action.vote) return action;
  if (!((tuning.percivalLines ?? 0) > 0) || !((tuning.percivalInformedRead ?? 0) > 0)) return action;
  if (obs.myRole !== 'percival' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return action;
  if ((obs.knownWizards ?? []).length !== 2 || (obs.currentRound ?? 1) < 3 || (obs.failCount ?? 0) >= 4) return action;
  if (obs.currentLeader === obs.myPlayerId) return action;
  const team = obs.proposedTeam ?? [];
  if (team.length === 0 || keepOwnTeamApprove488(tuning, obs)) return action;
  const scores = percivalInformedScores(obs);
  if (!team.some((id) => (scores.get(id) ?? 0) >= PERCIVAL_INFORMED_VOTE_SCORE)) return action;
  percivalLinesStats.votes++;
  const post = percivalTiltedPost(tuning, obs, bayesWorlds(obs, bayesOptionsOf(tuning)));
  if (post.worlds.length === 0) return action;
  const read = percivalLinesRead(tuning, obs, post);
  const sc = percivalLinesScore({ ...tuning, percivalLinesHide: 0 }, obs, post, read, team);
  const p = read.merlin ? (read.merlin === read.thumbs[0] ? sc.pA : sc.pB) : read.pFirst * sc.pA + (1 - read.pFirst) * sc.pB;
  if (p >= PERCIVAL_VOTE_REJECT_BELOW) return action;
  percivalLinesStats.voteRejected++;
  return { type: 'team_vote', vote: false };
}
