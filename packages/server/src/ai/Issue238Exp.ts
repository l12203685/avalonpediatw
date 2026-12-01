/**
 * Issue #238 AI 策略實驗模組（AI-01～AI-04，2026-12-01）。
 *
 * 所有開關預設為 0（關閉），關閉時不改變任何基準線行為；啟用時嚴守 A0／A1／`LogicGates`／
 * 梅林 INV-M1／湖宣告一致性與 `ObserverRules` 表壞認定硬規則。全模組純函式、無 `Math.random()`，
 * 同分一律以確定性 FNV-1a 雜湊決勝。
 *
 * 開關對照：
 * - `issue238Ai01`（0 關；(0, 1] 尾家紅率門檻，建議 0.5）：
 *   AI-01 雙紅第 3 局（0:2、非強制）藍方隊外外白強化。
 * - `issue238Ai02`（0 關；(0, 1] 替代隊乾淨比率 λ，建議 0.7）：
 *   AI-02 前段藍車後（R2 連續 3+1 擁擠）或 0 家驗車（含 R1 整隊之任務）失敗後，忠臣／派西避免無腦繼續 3+1。
 * - `issue238Ai03`（0 關；(0, 1] 多拆替代隊乾淨比率 λ，建議 0.75）：
 *   AI-03 拆車意圖明確化——已決定不照派上一局成功車但只拆 1 人時，若被拿掉者非明顯高疑目標，改為至少拆 2 人重組。
 * - `issue238Ai04`（位元，0 關；1 = 藍方雙藍 R3 照派／贊成、2 = 紅方雙藍 R3 照派 R2 成功車、3 = 雙方）：
 *   AI-04 雙藍後第 3 局節奏（對照 `saveTime91`：R4 雙紅 A1 乾淨隊已由 `saveTime91` 覆蓋，此處只補雙藍 R3）。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesRedShare, bayesTeamClean, type BayesOptions } from './belief/BayesBelief';
import { buildCertainty } from './belief/Certainty';
import { bestCleanWith, leaderAhead, tailLeaderOf } from './GoodVoteAlt';
import { goodVouchTeamConstraint } from './GoodLakeFollowUp';
import { ownVoteRejects } from './GoodLeadConsistent';
import { certaintyFor } from './LogicGates';
import { exposedRed, observerTeamBreach } from './ObserverRules';
import { reuseHidesRed1129 } from './PracticeFix1129';
import { hash01 } from './Realism91';
import { keepsRedVouch } from './RedRound25';
import { teamReuseGuard } from './TeamReuse';

/** AI-01 雙紅 R3 外白的最低隊伍乾淨機率保護下限。 */
export const AI01_MIN_CLEAN = 0.2;

/** AI-03 認定「只拆 1 人＝精準排除該人」的後驗紅率差距門檻。 */
export const AI03_TARGETED_MARGIN = 0.15;

/** 診斷計數（配對自我對打統計用，不影響決策）。 */
export const issue238ExpStats = {
  ai01White: 0,
  ai02AfterFail: 0,
  ai02CrowdSplit: 0,
  ai03TargetedKeep: 0,
  ai03MultiSplit: 0,
  ai04BlueLead: 0,
  ai04BlueVote: 0,
  ai04RedLead: 0,
};

export function resetIssue238ExpStats(): void {
  issue238ExpStats.ai01White = 0;
  issue238ExpStats.ai02AfterFail = 0;
  issue238ExpStats.ai02CrowdSplit = 0;
  issue238ExpStats.ai03TargetedKeep = 0;
  issue238ExpStats.ai03MultiSplit = 0;
  issue238ExpStats.ai04BlueLead = 0;
  issue238ExpStats.ai04BlueVote = 0;
  issue238ExpStats.ai04RedLead = 0;
}

type Allowed = (team: readonly string[]) => boolean;

const teamKey = (team: readonly string[]): string => [...team].sort().join(',');
const isSubset = (sub: readonly string[], sup: readonly string[]): boolean => sub.every((id) => sup.includes(id));

function combinations<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]): void => {
    if (acc.length === k) {
      out.push([...acc]);
      return;
    }
    for (let i = start; i <= items.length - (k - acc.length); i++) {
      acc.push(items[i]);
      pick(i + 1, acc);
      acc.pop();
    }
  };
  pick(0, []);
  return out;
}

function publicLoyalViewOf(obs: PlayerObservation): PlayerObservation {
  return {
    ...obs,
    myRole: 'loyal',
    myTeam: 'good',
    seatTeam: 'good',
    knownEvils: [],
    knownWizards: undefined,
    allEvilIds: undefined,
    publicLoyalView: false,
  } as PlayerObservation;
}

function passesGoodVouch(tuning: Readonly<AgentTuning>, obs: PlayerObservation, team: readonly string[]): boolean {
  if (!tuning.goodVouchFollowUp) return true;
  const c = goodVouchTeamConstraint(obs);
  if (!c) return true;
  return !c.banned.some((id) => team.includes(id)) && c.required.every((id) => team.includes(id));
}

function evalTwoRedR3White(view: PlayerObservation, tau: number, opts: Readonly<BayesOptions>): boolean {
  const team = view.proposedTeam ?? [];
  if (team.length === 0) return false;
  const tail = tailLeaderOf(view);
  if (tail === null || tail === view.myPlayerId) return false;
  const tailRed = bayesRedShare(view, opts).get(tail) ?? 0;
  if (tailRed < tau) return false;
  const p = bayesTeamClean(view, team, opts);
  if (p === null || p < AI01_MIN_CLEAN) return false;
  const fc = view.failCount ?? 0;
  let maxAlt: number | null = null;
  for (let o = 1; o <= 4 - fc; o++) {
    const leader = leaderAhead(view, o);
    if (leader === null) continue;
    const alt = bestCleanWith(view, leader, team.length, opts);
    if (alt !== null && (maxAlt === null || alt > maxAlt)) maxAlt = alt;
  }
  return maxAlt !== null && p >= maxAlt;
}

/**
 * AI-01：雙紅第 3 局（0:2、非強制）藍方隊外外白強化。
 * 回傳 true 代表建議投白；呼叫端仍須以 `goodVoteGate` 與 `merlinVoteFatal` 守門。
 */
export function ai01TwoRedR3White(tuning: Readonly<AgentTuning>, obs: PlayerObservation): boolean {
  const tau = tuning.issue238Ai01 ?? 0;
  if (!(tau > 0) || obs.gamePhase !== 'team_vote') return false;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return false;
  if ((obs.currentRound ?? 1) !== 3 || (obs.failCount ?? 0) >= 4) return false;
  const results = obs.questResults ?? [];
  const fails = results.filter((r) => r === 'fail').length;
  const wins = results.filter((r) => r === 'success').length;
  if (fails !== 2 || wins !== 0) return false;
  const role = obs.myRole;
  if (role !== 'loyal' && role !== 'percival' && role !== 'merlin') return false;
  const me = obs.myPlayerId;
  const team = obs.proposedTeam ?? [];
  if (team.length === 0 || team.includes(me) || obs.currentLeader === me) return false;
  // 若自己本輪後面還會帶隊，由自己帶隊處理，不強迫提早外白。
  const fc = obs.failCount ?? 0;
  for (let o = 1; o <= 4 - fc; o++) {
    if (leaderAhead(obs, o) === me) return false;
  }
  const opts = bayesOptionsOf(tuning);
  let ok = false;
  if (role === 'loyal') {
    ok = evalTwoRedR3White(obs, tau, opts);
  } else if (role === 'merlin') {
    if (team.some((id) => obs.knownEvils.includes(id))) return false;
    ok = evalTwoRedR3White(publicLoyalViewOf(obs), tau, opts);
  } else {
    ok = evalTwoRedR3White(publicLoyalViewOf(obs), tau, opts) && evalTwoRedR3White(obs, tau, opts);
  }
  if (ok) issue238ExpStats.ai01White++;
  return ok;
}

/**
 * AI-02：前段藍車後（R2 連續 3+1 擁擠）與 0 家驗車失敗（含整個 R1 成功車之任務失敗）後，
 * 避免忠臣／派西繼續無腦 3+1 第一車。
 */
export function ai02SplitR1AnchorTeam(
  tuning: Readonly<AgentTuning>,
  obs: PlayerObservation,
  action: AgentAction,
  allowed: Allowed = () => true,
): AgentAction {
  const lambda = tuning.issue238Ai02 ?? 0;
  if (!(lambda > 0) || action.type !== 'team_select') return action;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return action;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return action;
  const round = obs.currentRound ?? 1;
  if (round < 2 || (obs.failCount ?? 0) >= 4) return action;
  const q1 = obs.questHistory.find((q) => q.round === 1);
  if (!q1 || obs.questResults[0] !== 'success' || (q1.failCount ?? 0) > 0) return action;
  if (!isSubset(q1.team, action.teamIds)) return action;

  const me = obs.myPlayerId;
  const afterFail = round >= 3 && obs.questHistory.some(
    (q) => q.round >= 2 && q.round < round && (q.failCount ?? 0) > 0 && isSubset(q1.team, q.team),
  );
  const earlierRound = obs.voteHistory.filter((v) => v.round === round && v.team.length > 0);
  const crowdSplit = !afterFail
    && round === 2
    && !q1.team.includes(me)
    && earlierRound.filter((v) => isSubset(q1.team, v.team)).length >= 2;

  if (!afterFail && !crowdSplit) return action;

  const opts = bayesOptionsOf(tuning);
  const p0 = bayesTeamClean(obs, action.teamIds, opts);
  if (p0 === null || !(p0 > 0)) return action;

  const size = action.teamIds.length;
  const seenKeys = new Set(earlierRound.map((v) => teamKey(v.team)));
  const others = obs.allPlayerIds.filter((id) => id !== me);
  let best: { team: string[]; p: number; h: number } | null = null;

  for (const fill of combinations(others, size - 1)) {
    const team = [me, ...fill];
    if (isSubset(q1.team, team)) continue;
    const k = teamKey(team);
    if (seenKeys.has(k)) continue;
    const p = bayesTeamClean(obs, team, opts) ?? 0;
    if (p < lambda * p0) continue;
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${k}|ai02`);
    if (best && (p < best.p - 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h >= best.h))) continue;
    if (!allowed(team)) continue;
    if (!passesGoodVouch(tuning, obs, team)) continue;
    if (ownVoteRejects(tuning, obs, team)) continue;
    best = { team, p, h };
  }

  if (!best) return action;
  if (afterFail) issue238ExpStats.ai02AfterFail++;
  else issue238ExpStats.ai02CrowdSplit++;
  return { type: 'team_select', teamIds: best.team };
}

/**
 * AI-03：拆車意圖明確化。
 * 上一局成功、本輪非強制、藍方忠臣／派西已決定不照派但「只拆 1 人」時：
 * - 若被拿掉者明顯最可疑（確定紅／湖宣紅／紅率顯著高於留車者 ≥ 0.15），視為精準排除並保留；
 * - 否則尋找「至少拆 2 人重組」且乾淨機率 ≥ λ × 原隊的合法隊伍，避免意圖模糊。
 */
export function ai03ClarifySplitTeam(
  tuning: Readonly<AgentTuning>,
  obs: PlayerObservation,
  action: AgentAction,
  allowed: Allowed = () => true,
): AgentAction {
  const lambda = tuning.issue238Ai03 ?? 0;
  if (!(lambda > 0) || action.type !== 'team_select') return action;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return action;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return action;
  const round = obs.currentRound ?? 1;
  if (round < 2 || (obs.failCount ?? 0) >= 4) return action;
  const last = obs.questHistory.find((q) => q.round === round - 1);
  if (!last || obs.questResults[round - 2] !== 'success' || (last.failCount ?? 0) > 0) return action;
  if (last.team.length < 3) return action;

  const dropped = last.team.filter((id) => !action.teamIds.includes(id));
  if (dropped.length !== 1) return action;
  const droppedOne = dropped[0];
  const kept = last.team.filter((id) => action.teamIds.includes(id));

  const opts = bayesOptionsOf(tuning);
  const view = buildCertainty(obs);
  const share = bayesRedShare(obs, opts);
  const lakeDeclaredEvil = (obs.lakeHistory ?? []).some(
    (l) => l.targetId === droppedOne && l.declaredClaim === 'evil',
  );
  const droppedRed = share.get(droppedOne) ?? 0.5;
  const maxKeptRed = kept.length > 0 ? Math.max(...kept.map((id) => share.get(id) ?? 0.5)) : 0;

  if (view.isCertRed(droppedOne) || lakeDeclaredEvil || droppedRed - maxKeptRed >= AI03_TARGETED_MARGIN) {
    issue238ExpStats.ai03TargetedKeep++;
    return action;
  }

  const p0 = bayesTeamClean(obs, action.teamIds, opts);
  if (p0 === null || !(p0 > 0)) return action;

  const me = obs.myPlayerId;
  const size = action.teamIds.length;
  const earlierKeys = new Set(
    obs.voteHistory.filter((v) => v.round === round && v.team.length > 0).map((v) => teamKey(v.team)),
  );
  const others = obs.allPlayerIds.filter((id) => id !== me);
  let best: { team: string[]; p: number; h: number } | null = null;

  for (const fill of combinations(others, size - 1)) {
    const team = [me, ...fill];
    const droppedCount = last.team.filter((id) => !team.includes(id)).length;
    if (droppedCount < 2) continue;
    const k = teamKey(team);
    if (earlierKeys.has(k)) continue;
    const p = bayesTeamClean(obs, team, opts) ?? 0;
    if (p < lambda * p0) continue;
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${k}|ai03`);
    if (best && (p < best.p - 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h >= best.h))) continue;
    if (!allowed(team)) continue;
    if (!passesGoodVouch(tuning, obs, team)) continue;
    if (ownVoteRejects(tuning, obs, team)) continue;
    best = { team, p, h };
  }

  if (!best) return action;
  issue238ExpStats.ai03MultiSplit++;
  return { type: 'team_select', teamIds: best.team };
}

function twoBlueR3Quest2Team(obs: PlayerObservation): string[] | null {
  if ((obs.currentRound ?? 1) !== 3 || (obs.failCount ?? 0) >= 4) return null;
  const results = obs.questResults ?? [];
  const wins = results.filter((r) => r === 'success').length;
  const fails = results.filter((r) => r === 'fail').length;
  if (wins !== 2 || fails !== 0) return null;
  const q2 = obs.questHistory.find((q) => q.round === 2);
  if (!q2 || results[1] !== 'success' || (q2.failCount ?? 0) > 0) return null;
  return [...q2.team];
}

/**
 * AI-04（派隊）：雙藍後第 3 局節奏（對照 `saveTime91`：R4 雙紅 A1 已由 `saveTime91` 覆蓋）。
 * - bit 1：藍方雙藍 R3 照派 R2 成功車（不守門則不改）。
 * - bit 2：紅方雙藍 R3 照派 R2 成功車（不硬派 3+1 自己；仍守湖宣告與表壞規則）。
 */
export function ai04TwoBlueR3Team(
  tuning: Readonly<AgentTuning>,
  obs: PlayerObservation,
  action: AgentAction,
  allowed: Allowed = () => true,
): AgentAction {
  const bits = tuning.issue238Ai04 ?? 0;
  if (!bits || action.type !== 'team_select' || obs.publicLoyalView === true) return action;
  const q2Team = twoBlueR3Quest2Team(obs);
  if (!q2Team || q2Team.length !== action.teamIds.length) return action;

  const q2Key = teamKey(q2Team);
  if (teamKey(action.teamIds) === q2Key) return action;
  if (obs.voteHistory.some((v) => v.round === 3 && teamKey(v.team) === q2Key)) return action;

  const isGood = (obs.seatTeam ?? obs.myTeam) === 'good';
  if (isGood && (bits & 1) !== 0) {
    if (obs.myRole === 'merlin' && q2Team.some((id) => obs.knownEvils.includes(id))) return action;
    if (reuseHidesRed1129(tuning, obs, q2Team)) return action;
    if (!allowed(q2Team)) return action;
    if (!passesGoodVouch(tuning, obs, q2Team)) return action;
    if (!teamReuseGuard(obs)(q2Team)) return action;
    issue238ExpStats.ai04BlueLead++;
    return { type: 'team_select', teamIds: q2Team };
  }

  if (!isGood && (bits & 2) !== 0) {
    if (!keepsRedVouch(tuning, obs, q2Team)) return action;
    if (!exposedRed(obs) && observerTeamBreach(obs, q2Team) !== null) return action;
    issue238ExpStats.ai04RedLead++;
    return { type: 'team_select', teamIds: q2Team };
  }

  return action;
}

/**
 * AI-04（投票，bit 1）：雙藍後第 3 局，面對照派的 R2 成功車，藍方若未見確定紅且過閘門則直接贊成省時間。
 */
export function ai04TwoBlueR3Vote(
  tuning: Readonly<AgentTuning>,
  obs: PlayerObservation,
  vote: boolean,
  gateOk: () => boolean,
): boolean {
  if (((tuning.issue238Ai04 ?? 0) & 1) === 0 || vote || obs.gamePhase !== 'team_vote') return vote;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return vote;
  const q2Team = twoBlueR3Quest2Team(obs);
  const team = obs.proposedTeam ?? [];
  if (!q2Team || team.length === 0 || teamKey(team) !== teamKey(q2Team)) return vote;
  if (obs.myRole === 'merlin' && team.some((id) => obs.knownEvils.includes(id))) return vote;
  if (certaintyFor(obs).minReds(team, 'L1*') >= 1) return vote;
  if (!gateOk()) return vote;
  issue238ExpStats.ai04BlueVote++;
  return true;
}
