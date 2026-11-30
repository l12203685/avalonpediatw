/**
 * 一位 AI騎士 上桌時的機器人：百科AI 的引擎（HeuristicAgent，含這位騎士的開關）＋ 那位玩家的殘差層（#222，`residual.ts`）。
 *
 * 擂台（`table.ts` 的座位）、練習台、一般房間（`socket/GameServer.ts`）和補位機器人（`scripts/signagePlayer.ts`）都用這一個類別，
 * 所以同一位騎士在哪裡打都是同一套決定（站長 2026-11-27：正式對局以前只套開關、沒有套殘差層）。
 *
 * 殘差層在引擎決定之後重新打分；硬規則照 `ResidualPolicy`：藍方任務一定成功、紅方已拿兩局時任務牌照引擎（A1）、
 * 藍方湖中宣告照實（A0）、刺客不刺已知的紅、隊伍人數與湖中對象一定合法。殘差層算到一半出錯 → 照引擎原本的決定（不讓一桌卡住）。
 *
 * 繼承 HeuristicAgent：伺服器其他地方（`instanceof HeuristicAgent`、`tuning`、`assassinationReadout`、理由說明）照樣能用。
 */
import { HeuristicAgent } from '../ai/HeuristicAgent';
import { buildPublicCertainty } from '../ai/belief/Certainty';
import { enforceObserverRules, exposedRed, observerLakeBreach } from '../ai/ObserverRules';
import type { AgentTuning } from '../ai/AgentTuning';
import type { AgentAction, PlayerObservation } from '../ai/types';
import { deriveValidLakeTargets } from '../ai/LakePolicy';
import { anyGate, certaintyFor, gateOptionsFrom, goodVoteGate, teamGateBreach } from '../ai/LogicGates';
import { provenReds } from '../ai/ProvenRed';
import { ResidualPolicy, type ResidualWeights } from './residual';
import type { ResidualAction } from './profile';

/** 殘差層出錯、退回引擎決定的次數（只記次數）。 */
export const residualFallbackCounter = { errors: 0 };

/** 一個引擎決定經過殘差層之後的決定（擂台與正式對局共用）。 */
export function applyResidualAction(
  r: ResidualPolicy,
  obs: PlayerObservation,
  a: AgentAction,
  off?: ReadonlySet<ResidualAction>,
): AgentAction {
  switch (a.type) {
    case 'team_select': return off?.has('team') ? a : { type: 'team_select', teamIds: r.team(obs, a.teamIds) };
    case 'team_vote': return off?.has('vote') ? a : { type: 'team_vote', vote: r.vote(obs, a.vote) };
    case 'quest_vote': return off?.has('quest') ? a : { type: 'quest_vote', vote: r.questCard(obs, a.vote) };
    case 'assassinate': return off?.has('assassinate') ? a : { type: 'assassinate', targetId: r.assassinate(obs, a.targetId) };
  }
}

function safely<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch (err) {
    residualFallbackCounter.errors++;
    if (residualFallbackCounter.errors <= 5 || residualFallbackCounter.errors % 100 === 0) {
      console.warn(`[knight] residual layer failed (${err instanceof Error ? err.name : typeof err}); engine decision kept (total ${residualFallbackCounter.errors})`);
    }
    return fallback;
  }
}

/**
 * 藍方座位的隊伍硬規則（練習局 2026-11-29：殘差層讓派西第 2 局第 5 次派了兩根拇指都在上面的 1、5、7、0——一定有紅的隊）。
 * 殘差層換掉的隊／票不能比引擎原本的決定多破一條引擎自己守的硬規則：必敗隊、被支配的隊（`LogicGates.teamGateBreach`）、
 * 自己證明是紅的人（`ProvenRed`）、梅林看得到的紅；有引擎的隊可以比的時候，也不能比它多一個自己的確定層證明的紅
 * （第 4 局第 5 次派西照派 1、4、5、8＋自己：兩根拇指都在上面，一定有紅；引擎自己的隊沒有）。紅方座位不檢查（回傳 false）。
 */
export function blueTeamBreach(tuning: Readonly<AgentTuning>, obs: PlayerObservation, team: readonly string[], engineTeam?: readonly string[]): boolean {
  if ((obs.seatTeam ?? obs.myTeam) !== 'good') return false;
  const view = certaintyFor(obs);
  const gates = gateOptionsFrom(tuning);
  if (anyGate(gates) && teamGateBreach(obs, view, team, obs.currentRound ?? 1, gates) !== null) return true;
  if (engineTeam && view.minReds(team, 'L1*') > view.minReds(engineTeam, 'L1*')) return true;
  if (provenReds(obs).some((id) => team.includes(id))) return true;
  return obs.myRole === 'merlin' && team.some((id) => obs.knownEvils.includes(id));
}

/** 殘差層的隊：前幾名裡第一個不破藍方硬規則的（引擎的隊本身一定可以）；都不行 → 引擎的隊。 */
export function residualBlueTeam(r: ResidualPolicy, tuning: Readonly<AgentTuning>, obs: PlayerObservation, engineTeam: readonly string[]): string[] {
  const key = (t: readonly string[]): string => [...t].sort().join(',');
  const engineKey = key(engineTeam);
  for (const { team } of r.rankTeams(obs, engineTeam, 5)) {
    if (key(team) === engineKey || !blueTeamBreach(tuning, obs, team, engineTeam)) return team;
  }
  return [...engineTeam];
}

/** 殘差層的票：藍方把引擎的反對改成贊成，而這一隊過不了引擎的投票閘門（R3 起、非強制）或有梅林看得到的紅（R3 起）→ 照引擎。 */
export function residualBlueVote(r: ResidualPolicy, tuning: Readonly<AgentTuning>, obs: PlayerObservation, engineVote: boolean): boolean {
  const v = r.vote(obs, engineVote);
  if (!v || engineVote || (obs.seatTeam ?? obs.myTeam) !== 'good') return v;
  if (goodVoteGate(obs, gateOptionsFrom(tuning)) !== null) return engineVote;
  const team = obs.proposedTeam ?? [];
  if ((obs.currentRound ?? 1) >= 3 && obs.failCount < 4 && obs.myRole === 'merlin' && team.some((id) => obs.knownEvils.includes(id))) return engineVote;
  return v;
}

export class KnightAgent extends HeuristicAgent {
  readonly residualPolicy: ResidualPolicy;
  readonly residualOff: ReadonlySet<ResidualAction>;

  constructor(
    agentId: string,
    tuning: Partial<AgentTuning> | undefined,
    residual: ResidualWeights,
    residualOff?: readonly ResidualAction[],
  ) {
    super(agentId, undefined, undefined, tuning);
    this.residualPolicy = new ResidualPolicy(residual, this.tuning);
    this.residualOff = new Set(residualOff ?? []);
  }

  override act(obs: PlayerObservation): AgentAction {
    const a = super.act(obs);
    // 表壞認定規則（ObserverRules.ts）：殘差層換掉的提議／票也要過（兩個陣營都一樣；已經被公開證明是紅的座位不管）。
    return safely(() => { const r = this.residualAct(obs, a); return (this.tuning.showBadRules ?? 0) > 0 ? enforceObserverRules(obs, r) : r; }, a);
  }

  private residualAct(obs: PlayerObservation, a: AgentAction): AgentAction {
    return safely(() => {
      // 藍方座位的派隊與投票守引擎的硬規則（`blueTeamBreach`）；其他照 `applyResidualAction`。
      if ((obs.seatTeam ?? obs.myTeam) === 'good') {
        if (a.type === 'team_select' && !this.residualOff.has('team')) return { type: 'team_select', teamIds: residualBlueTeam(this.residualPolicy, this.tuning, obs, a.teamIds) };
        if (a.type === 'team_vote' && !this.residualOff.has('vote')) return { type: 'team_vote', vote: residualBlueVote(this.residualPolicy, this.tuning, obs, a.vote) };
      }
      return applyResidualAction(this.residualPolicy, obs, a, this.residualOff);
    }, a);
  }

  override pickLakeTarget(obs: PlayerObservation, validTargets?: readonly string[]): string {
    const t = super.pickLakeTarget(obs, validTargets);
    if (this.residualOff.has('lakeTarget')) return t;
    return safely(() => {
      const r = this.residualPolicy.lakeTarget(obs, validTargets ?? deriveValidLakeTargets(obs), t);
      // 表壞認定規則：殘差層的湖不能湖公開確定的紅、不能把湖交給公開確定的好（還湖除外）；已經被公開證明是紅的持湖者不交給公開確定的好人。
      if (r === t || !((this.tuning.showBadRules ?? 0) > 0)) return r;
      const pub = buildPublicCertainty(obs);
      if (pub.worlds('L1*').length === 0) return r;
      if (exposedRed(obs, pub) ? pub.isCertGood(r) && !pub.isCertGood(t) : observerLakeBreach(obs, obs.myPlayerId, r, pub) !== null) return t;
      return r;
    }, t);
  }

  override declareLake(obs: PlayerObservation, targetId: string, trueFaction: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    const c = super.declareLake(obs, targetId, trueFaction);
    if (this.residualOff.has('lakeClaim')) return c;
    return safely(() => this.residualPolicy.lakeClaim(obs, targetId, trueFaction, c), c);
  }
}

/** 正式對局要不要套殘差層：環境變數 `KNIGHT_RESIDUAL_LIVE=off` 關掉（只套開關，同 #222 以前）。擂台一律套。 */
export function liveResidualEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.KNIGHT_RESIDUAL_LIVE ?? '').trim().toLowerCase() !== 'off';
}

/** 有殘差層 → KnightAgent；沒有 → 一般的 HeuristicAgent（同樣的開關）。 */
export function buildKnightAgent(
  agentId: string,
  tuning: Partial<AgentTuning> | undefined,
  residual: ResidualWeights | undefined | null,
  residualOff?: readonly ResidualAction[],
): HeuristicAgent {
  return residual ? new KnightAgent(agentId, tuning, residual, residualOff) : new HeuristicAgent(agentId, undefined, undefined, tuning);
}
