/**
 * 自我改進（RSI）腳本共用的「掛勾」：不改上場程式，只在腳本行程裡包一層 `KnightAgent` 的決定（同 `scripts/knightRuleCheck.ts` 的做法）。
 *
 * - 記錄：每一個 AI騎士 的決定（派隊、投票、湖中對象）照順序編號，存下當時的局面（深拷貝）、引擎原本的決定、騎士最後的決定。
 * - 分支：重打同一局（同一個種子 → 前面每一步都一樣），在第 `at` 個決定換成指定的動作，看這一局最後誰贏（反事實）。
 * - 換世界（第 2 代起）：用另一組身分重打同一局，第 `at` 個決定之前每一步照原本那一局的公開紀錄打（派隊、投票、湖中對象與宣告照抄；
 *   任務牌照新身分重新分配，失敗張數和原本一樣），之後所有座位照自己新的身分與模型打完。
 * - 換模型：某一邊（或全部）的騎士改用另一份全體模型（v4／v5 對打、成對比較）。
 * - 硬規則計數：藍方任務牌、A1（紅方聽牌出失敗）、A0（藍方湖中照實）、表壞認定規則（ObserverRules）。
 *
 * 只在 `scripts/knights/rsi/*` 的行程裡 `installHooks()`；伺服器、擂台、網站都不會載入這個檔。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import { HeuristicAgent } from '../../../src/ai/HeuristicAgent';
import { buildPublicCertainty } from '../../../src/ai/belief/Certainty';
import { enforceObserverRules, exposedRed, observerLakeBreach, observerTeamBreach, observerVoteBreach } from '../../../src/ai/ObserverRules';
import type { AgentAction, PlayerObservation } from '../../../src/ai/types';
import { KnightAgent, blueTeamBreach, blueVoteBlocked } from '../../../src/arena/knightAgent';
import type { Model4 } from '../../../src/arena/imitation4';

export type Kind = 'team' | 'vote' | 'lake';

export interface Decision {
  /** 這一局第幾個 AI騎士 決定（含任務牌、刺殺；分支用）。 */
  i: number;
  kind: Kind;
  /** 決定時的局面（深拷貝，之後引擎改不到）。 */
  obs: PlayerObservation;
  /** 引擎（百科AI 的開關＋這位騎士的開關）原本的決定。 */
  engine: AgentAction | string;
  /** 騎士最後的決定（引擎 → v4/v5 模仿層 → 硬規則）。 */
  played: AgentAction | string;
  valid?: string[];
  agent: KnightAgent;
  key: string;
}

export interface RuleCounts {
  decisions: number;
  blueFail: number;
  a1: number;
  a1Spots: number;
  a0: number;
  a0Spots: number;
  showBad: number;
  showBadSpots: number;
}

export const emptyRules = (): RuleCounts => ({ decisions: 0, blueFail: 0, a1: 0, a1Spots: 0, a0: 0, a0Spots: 0, showBad: 0, showBadSpots: 0 });

interface Ctx {
  mode: 'off' | 'record' | 'branch';
  counter: number;
  log: Decision[];
  at: number;
  atKey: string;
  override: AgentAction | string | null;
  branchHit: boolean;
  branchKeyOk: boolean;
  /** 換模型：side = 'good' | 'evil' | 'all' 的騎士用 model。 */
  swap: { side: 'good' | 'evil' | 'all'; model: Model4 } | null;
  rules: RuleCounts | null;
  /** 記錄模式：這一局每一個 AI騎士 決定（同一個編號）的動作、湖中宣告（用湖中對象那一步的編號）。 */
  actions: Map<number, AgentAction | string>;
  claims: Map<number, 'good' | 'evil' | null>;
  lastLake: number;
  /** 分支模式、換世界：第 `at` 個決定之前照抄這些動作；任務牌照新身分分配（每一局的失敗張數 = fails）。 */
  prefix: { actions: ReadonlyMap<number, AgentAction | string>; claims: ReadonlyMap<number, 'good' | 'evil' | null>; fails: ReadonlyMap<number, number>; evil: ReadonlySet<string> } | null;
  questAssigned: Map<number, number>;
}

export const ctx: Ctx = {
  mode: 'off', counter: 0, log: [], at: -1, atKey: '', override: null, branchHit: false, branchKeyOk: false, swap: null, rules: null,
  actions: new Map(), claims: new Map(), lastLake: -1, prefix: null, questAssigned: new Map(),
};

export function resetGame(): void {
  ctx.counter = 0;
  ctx.log = [];
  ctx.branchHit = false;
  ctx.branchKeyOk = false;
  ctx.actions = new Map();
  ctx.claims = new Map();
  ctx.lastLake = -1;
  ctx.questAssigned = new Map();
}

/** 換世界時第 `at` 個決定之前的動作（照抄公開紀錄；任務牌照新身分）。沒有要換 → null。 */
function forcedAct(i: number, obs: PlayerObservation): AgentAction | null {
  const p = ctx.prefix;
  if (ctx.mode !== 'branch' || !p || i >= ctx.at) return null;
  const rec = p.actions.get(i);
  if (rec === undefined || typeof rec === 'string') return null;
  if (rec.type !== 'quest_vote') return rec;
  const r = obs.currentRound;
  const done = ctx.questAssigned.get(r) ?? 0;
  if (p.evil.has(obs.myPlayerId) && done < (p.fails.get(r) ?? 0)) {
    ctx.questAssigned.set(r, done + 1);
    return { type: 'quest_vote', vote: 'fail' };
  }
  return { type: 'quest_vote', vote: 'success' };
}

export function obsKey(obs: PlayerObservation, extra = ''): string {
  return [obs.myPlayerId, obs.gamePhase, obs.currentRound, obs.failCount, obs.voteHistory.length, obs.questHistory.length,
    obs.lakeHistory?.length ?? 0, obs.proposedTeam.join(','), extra].join('|');
}

const fails = (obs: PlayerObservation): number => (obs.questResults ?? []).filter((r) => r === 'fail').length;

type Stash = { __eng?: AgentAction; __engLake?: string };

let installed = false;

export function installHooks(): void {
  if (installed) return;
  installed = true;
  const hAct = HeuristicAgent.prototype.act;
  HeuristicAgent.prototype.act = function (this: HeuristicAgent, obs: PlayerObservation): AgentAction {
    const a = hAct.call(this, obs);
    (this as unknown as Stash).__eng = a;
    return a;
  };
  const hLake = HeuristicAgent.prototype.pickLakeTarget;
  HeuristicAgent.prototype.pickLakeTarget = function (this: HeuristicAgent, obs: PlayerObservation, valid?: readonly string[]): string {
    const t = hLake.call(this, obs, valid);
    (this as unknown as Stash).__engLake = t;
    return t;
  };
  const hStart = HeuristicAgent.prototype.onGameStart;
  KnightAgent.prototype.onGameStart = function (this: KnightAgent, obs: PlayerObservation): void {
    hStart.call(this, obs);
    const s = ctx.swap;
    if (s && (s.side === 'all' || s.side === obs.myTeam)) (this.residualPolicy as unknown as { model: Model4 }).model = s.model;
  };

  const kAct = KnightAgent.prototype.act;
  KnightAgent.prototype.act = function (this: KnightAgent, obs: PlayerObservation): AgentAction {
    const a0 = kAct.call(this, obs);
    const i = ctx.counter++;
    const a = forcedAct(i, obs) ?? a0;
    if (ctx.mode === 'record') ctx.actions.set(i, a);
    const eng = (this as unknown as Stash).__eng ?? a;
    if (ctx.rules) countRules(ctx.rules, obs, a);
    if (ctx.mode === 'record' && (a.type === 'team_select' || (a.type === 'team_vote' && (obs.failCount ?? 0) < 4))) {
      ctx.log.push({ i, kind: a.type === 'team_select' ? 'team' : 'vote', obs: structuredClone(obs), engine: eng, played: a, agent: this, key: obsKey(obs) });
    }
    if (ctx.mode === 'branch' && i === ctx.at) {
      ctx.branchHit = true;
      ctx.branchKeyOk = obsKey(obs) === ctx.atKey;
      if (ctx.override && typeof ctx.override !== 'string') return ctx.override;
    }
    return a;
  };
  const kLake = KnightAgent.prototype.pickLakeTarget;
  KnightAgent.prototype.pickLakeTarget = function (this: KnightAgent, obs: PlayerObservation, valid?: readonly string[]): string {
    const t0 = kLake.call(this, obs, valid);
    const i = ctx.counter++;
    ctx.lastLake = i;
    const rec = ctx.mode === 'branch' && ctx.prefix && i < ctx.at ? ctx.prefix.actions.get(i) : undefined;
    const t = typeof rec === 'string' ? rec : t0;
    if (ctx.mode === 'record') ctx.actions.set(i, t);
    const eng = (this as unknown as Stash).__engLake ?? t;
    if (ctx.rules) countLakeRules(ctx.rules, obs, t);
    if (ctx.mode === 'record' && valid && valid.length > 1) {
      ctx.log.push({ i, kind: 'lake', obs: structuredClone(obs), engine: eng, played: t, valid: [...valid], agent: this, key: obsKey(obs, 'lake') });
    }
    if (ctx.mode === 'branch' && i === ctx.at) {
      ctx.branchHit = true;
      ctx.branchKeyOk = obsKey(obs, 'lake') === ctx.atKey;
      if (typeof ctx.override === 'string') return ctx.override;
    }
    return t;
  };
  const kClaim = KnightAgent.prototype.declareLake;
  KnightAgent.prototype.declareLake = function (this: KnightAgent, obs: PlayerObservation, targetId: string, truth: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    const c0 = kClaim.call(this, obs, targetId, truth);
    const p = ctx.mode === 'branch' ? ctx.prefix : null;
    const c = p && ctx.lastLake < ctx.at && p.claims.has(ctx.lastLake) ? p.claims.get(ctx.lastLake)! : c0;
    if (ctx.mode === 'record') ctx.claims.set(ctx.lastLake, c);
    if (ctx.rules && obs.myTeam === 'good' && truth !== undefined) {
      ctx.rules.a0Spots++;
      if (c !== null && c !== truth) ctx.rules.a0++;
    }
    return c;
  };
}

function countRules(rc: RuleCounts, obs: PlayerObservation, a: AgentAction): void {
  rc.decisions++;
  if (a.type === 'quest_vote') {
    if (obs.myTeam === 'good' && a.vote === 'fail') rc.blueFail++;
    // A1：紅方已經拿兩局、自己知道的紅（自己 ＋ 認得的隊友）夠讓這個任務失敗 → 每一個都出失敗（`explain.ts`）。
    if (obs.myTeam === 'evil' && fails(obs) >= 2) {
      const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[obs.currentRound - 1] ?? 1;
      const known = 1 + obs.proposedTeam.filter((id) => id !== obs.myPlayerId && obs.knownEvils.includes(id)).length;
      if (known >= need) { rc.a1Spots++; if (a.vote !== 'fail') rc.a1++; }
    }
    return;
  }
  if ((obs.failCount ?? 0) >= 4) return;
  if (a.type === 'team_select') {
    rc.showBadSpots++;
    if (observerTeamBreach(obs, a.teamIds) !== null && !exposedRed(obs)) rc.showBad++;
  } else if (a.type === 'team_vote' && a.vote) {
    rc.showBadSpots++;
    if (observerVoteBreach(obs, obs.myPlayerId, obs.proposedTeam) !== null && !exposedRed(obs)) rc.showBad++;
  }
}

function countLakeRules(rc: RuleCounts, obs: PlayerObservation, t: string): void {
  rc.showBadSpots++;
  if (observerLakeBreach(obs, obs.myPlayerId, t) !== null && !exposedRed(obs)) rc.showBad++;
}

const teamKey = (t: readonly string[]): string => [...t].sort().join(',');

/**
 * 一個決定的候選動作（「先驗」= 這位騎士現在的模型排出來的前幾名），而且每一個都過騎士自己會套的硬規則：
 * 藍方隊伍／投票閘門（`blueTeamBreach`、`blueVoteBlocked`）、表壞認定規則（`enforceObserverRules` 不會改動它）、湖中合法。
 * 第一個一定是騎士實際做的決定。
 */
export function candidatesOf(d: Decision, top = 3): Array<AgentAction | string> {
  const obs = d.obs;
  const ag = d.agent;
  const tun = ag.tuning;
  const blue = (obs.seatTeam ?? obs.myTeam) === 'good';
  const showBad = (tun.showBadRules ?? 0) > 0;
  const keeps = (a: AgentAction): boolean => {
    if (!showBad) return true;
    const r = enforceObserverRules(obs, a);
    if (a.type === 'team_select' && r.type === 'team_select') return teamKey(r.teamIds) === teamKey(a.teamIds);
    if (a.type === 'team_vote' && r.type === 'team_vote') return r.vote === a.vote;
    return false;
  };
  if (d.kind === 'team') {
    const played = d.played as AgentAction & { type: 'team_select' };
    const eng = d.engine as AgentAction & { type: 'team_select' };
    const out: AgentAction[] = [played];
    const seen = new Set([teamKey(played.teamIds)]);
    for (const { team } of ag.residualPolicy.teamScores({ ...obs, gamePhase: 'team_select' }, eng.teamIds, 8)) {
      if (out.length >= top) break;
      const k = teamKey(team);
      if (seen.has(k)) continue;
      if (blue && k !== teamKey(eng.teamIds) && blueTeamBreach(tun, obs, team, eng.teamIds)) continue;
      const a: AgentAction = { type: 'team_select', teamIds: [...team] };
      if (!keeps(a)) continue;
      seen.add(k);
      out.push(a);
    }
    return out;
  }
  if (d.kind === 'vote') {
    const played = d.played as AgentAction & { type: 'team_vote' };
    const eng = d.engine as AgentAction & { type: 'team_vote' };
    const alt: AgentAction = { type: 'team_vote', vote: !played.vote };
    if (blue && alt.type === 'team_vote' && alt.vote && !eng.vote && blueVoteBlocked(tun, obs, eng.vote)) return [played];
    return keeps(alt) ? [played, alt] : [played];
  }
  const valid = d.valid ?? [];
  const played = d.played as string;
  const sc = ag.residualPolicy.lakeTargetScores(obs, valid, d.engine as string);
  const order = sc ? sc.ids.map((id, n) => [id, sc.z[n]] as const).sort((x, y) => y[1] - x[1]).map(([id]) => id) : [...valid];
  const out: string[] = [played];
  let pub: ReturnType<typeof buildPublicCertainty> | null = null;
  for (const id of order) {
    if (out.length >= top) break;
    if (out.includes(id) || !valid.includes(id)) continue;
    if (showBad) {
      pub ??= buildPublicCertainty(obs);
      if (pub.worlds('L1*').length > 0) {
        const t = d.engine as string;
        if (exposedRed(obs, pub) ? pub.isCertGood(id) && !pub.isCertGood(t) : observerLakeBreach(obs, obs.myPlayerId, id, pub) !== null) continue;
      }
    }
    out.push(id);
  }
  return out;
}
