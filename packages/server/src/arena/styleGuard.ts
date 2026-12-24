/**
 * 騎士的風格只能在差不多好的選項裡挑（`AgentTuning.styleNearEqual`；#595、#678）。
 * 預設關：擂台混編拿三藍的局變少，主要是把梅林前兩局比較乾淨的隊也擋掉了（數字見 docs/ai/UNIFIED_KNIGHTS_STATUS.md 最後一節）。
 *
 * 模仿層照那位真人的習慣重新打分。以前只擋「破了硬規則」的選擇，所以引擎挑好的穩的隊、看過尾家的票，常常被習慣換成明顯比較差的；
 * 忠臣、派西、梅林被換的次數又不一樣，第 3 局起在隊上投反對的比例三種角色分得出來。開著時：
 *  - 派隊：只從差不多穩的隊裡挑（`SelfCheck.nearlyEqual`，同一把尺），不能多帶拇指，不換掉自己確定全好的隊、關鍵局照派的隊、第 4 局 1:2 和紅藍紅的保護。
 *  - 投票：引擎的票離門檻很近才能改。門檻三種角色都照「坐在這個位置的忠臣」算，不然能力者改票的時候就露出來；派西、梅林本來就和那位忠臣投得不一樣時，
 *    風格可以改成忠臣的票（一紅就輸的局面不行）。第 1、2 局只能改回正常票（站長 12/08）。
 *  - 湖：換成的人對下一隊至少差不多有用（`LakeValue.ts`）。
 * 紅方不管（他的隊、票是偽裝）。心情層（`chatMood`）、簡單判斷換出來的也過這裡。
 */
import type { AgentTuning } from '../ai/AgentTuning';
import type { PlayerObservation } from '../ai/types';
import { bayesOptionsOf } from '../ai/belief/BayesBelief';
import { goodCleanVoteTau } from '../ai/GoodCleanVote';
import { isGoodReuseExact } from '../ai/GoodReuseExact';
import { LAKE_SAME, lakeValueChoice } from '../ai/LakeValue';
import { certaintyFor } from '../ai/LogicGates';
import { teamsWithMe } from '../ai/LoyalInterval';
import { merlinSeatLoyalObs } from '../ai/MerlinLoyalBase';
import { matchPointSafe, r4KeepGuard, safeChance } from '../ai/R4MatchPoint';
import { loyalVoteViewOf } from '../ai/RedR1Teammate';
import { nearRatio, nearlyEqual, recordView, selfRejected, SELF_CHECK_CONSISTENT } from '../ai/SelfCheck';
import { TAIL_FIRST, tailFirstApplies, tailFirstRead } from '../ai/TailFirstVote';
import { provenBlue, roundStake } from '../ai/TeamFloor';

/** 票離門檻多近，才算兩種票差不多。 */
export const STYLE_VOTE_NEAR = 0.05;

/** `styleNearEqual` 的位元：派隊、投票、湖。 */
export const STYLE_GUARD = { team: 1, vote: 2, lake: 4 } as const;

const keyOf = (t: readonly string[]): string => [...t].sort().join(',');

/** 這個座位的風格要守這一步嗎。 */
export const styleGuardOn = (tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, bit: number): boolean =>
  (Math.round(tuning.styleNearEqual ?? 0) & bit) !== 0 && (obs.seatTeam ?? obs.myTeam) === 'good' && obs.myTeam === 'good';

/** 風格可以把引擎的 `engine` 換成哪些隊；不管 = null（照舊）。 */
export function styleTeamGuard(tuning: Readonly<AgentTuning>, obs: PlayerObservation, engine: readonly string[]): ((team: readonly string[]) => boolean) | null {
  if (!styleGuardOn(tuning, obs, STYLE_GUARD.team)) return null;
  const opts = bayesOptionsOf(tuning);
  const stake = roundStake(obs);
  const only = (t: readonly string[]): boolean => keyOf(t) === keyOf(engine);
  // 證明全好的隊；強制局、一紅就輸、第 4 局照派剛成功的隊（站長 11/03）：風格不換。
  if (provenBlue(obs, engine, opts) || ((stake.key || stake.need >= 2) && isGoodReuseExact(tuning, obs, engine))) return only;
  const teams = teamsWithMe(tuning, obs, engine.length);
  const near = new Set(nearlyEqual(obs, tuning, [engine, ...teams]).map(keyOf));
  const keep = r4KeepGuard(tuning, obs, engine, opts, 0);
  const thumbs = obs.knownWizards ?? [];
  // 梅林：換成的隊，坐在他位置的忠臣看也要差不多穩（或不比引擎那一隊差），不然等於說他多知道了什麼。
  const seat = obs.myRole === 'merlin' ? recordView(merlinSeatLoyalObs(obs)) : null;
  const seen = (t: readonly string[]): number => (seat ? safeChance(seat, t, stake.need, opts) ?? 0 : 1);
  const bar = seat ? Math.min(seen(engine), nearRatio(obs) * Math.max(0, ...teamsWithMe(tuning, seat, engine.length).map(seen))) : 0;
  const own = ((tuning.selfCheck ?? 0) & SELF_CHECK_CONSISTENT) !== 0;
  return (t) => only(t) || (near.has(keyOf(t)) && thumbs.every((x) => !t.includes(x) || engine.includes(x))
    && (keep === null || keep(t)) && !(own && selfRejected(obs, t)) && seen(t) >= bar - 1e-12);
}

/** 引擎的票 `engine` 離門檻夠近，風格可以改嗎。 */
export function styleVoteOpen(tuning: Readonly<AgentTuning>, obs: PlayerObservation, engine: boolean): boolean {
  if (!styleGuardOn(tuning, obs, STYLE_GUARD.vote)) return true;
  const on = (obs.proposedTeam ?? []).includes(obs.myPlayerId);
  if ((obs.failCount ?? 0) >= 4 || obs.currentLeader === obs.myPlayerId) return false;
  // 第 1、2 局沒有門檻可以比：正常票不改成異常票，異常票可以改回正常票。
  if ((obs.currentRound ?? 1) <= 2) return engine !== on;
  const view = obs.myRole === 'loyal' ? obs : loyalVoteViewOf(obs);
  const gap = loyalGap(tuning, view, on);
  const stake = roundStake(obs);
  if (gap === null) return false;
  // 能力者自己看到的事可以讓他和忠臣投得不一樣；風格要改回忠臣會投的票，等於藏自己，一紅就輸的局面以外都可以。
  if (obs.myRole !== 'loyal' && !stake.key && (gap > 0) !== engine) return true;
  return certaintyFor(obs).minReds(obs.proposedTeam) < stake.need && Math.abs(gap) <= STYLE_VOTE_NEAR;
}

/** 第 3 局起，坐在這個位置的忠臣贊成這一隊離門檻多遠（正的 = 會贊成）；邏輯上只有一種投法、算不出來 = null。 */
function loyalGap(tuning: Readonly<AgentTuning>, view: PlayerObservation, on: boolean): number | null {
  if (certaintyFor(view).minReds(view.proposedTeam) >= roundStake(view).need) return null;
  if (tailFirstApplies(tuning, view)) {
    const r = tailFirstRead(tuning, view);
    const edge = r?.key ? TAIL_FIRST.edgeKey : TAIL_FIRST.edge;
    return !r || r.only ? null : r.value - (on ? -edge : edge);
  }
  const p = matchPointSafe(tuning, view, view.proposedTeam, bayesOptionsOf(tuning));
  return p === null ? null : p - goodCleanVoteTau(tuning, view);
}

/** 風格想把湖從 `engine` 換成 `other`：對下一隊至少差不多有用才換（梅林不湖自己看得到的紅）。 */
export function styleLakeOpen(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, engine: string, other: string): boolean {
  if (!styleGuardOn(tuning, obs, STYLE_GUARD.lake) || engine === other) return true;
  if (obs.knownEvils.includes(other) && !obs.knownEvils.includes(engine)) return false;
  const seats = lakeValueChoice(tuning, obs, [engine, other])?.seats;
  const score = (id: string): number => seats?.find((s) => s.id === id)?.score ?? Number.NaN;
  return score(other) >= score(engine) - LAKE_SAME;
}
