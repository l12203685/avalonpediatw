/**
 * 鐵邏輯閘門在 AI騎士 的每一層都守（站長 2026-12-02：「0>5 o 怎麼會派0沒派5 HAO AI 这很基本的錯誤」
 * 「0>5 o 這種都是很基本的 鐵邏輯規則 不能犯的」）。
 *
 * 模擬瓦 FPPNS-4-1：自己是 6家（忠臣），第 4 局第 1 次自己當隊長；公開的湖 0家 驗 5家 說好人（`0>5 o`）。
 * AI騎士（百科）派 2、5、6、7、0；AI騎士_HAO 以前派 2、6、7、8、0——帶了湖主 0家、沒帶 0家 說是好人的 5家
 * （相信 0家 就要帶 5家；不相信 0家 就不要帶 0家）。原因：模擬瓦 /公布 的騎士作答直接用殘差層的第一名，沒有經過
 * 擂台、練習局 `KnightAgent` 用的護欄（`residualTeam`）。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, getDefaultAgentTuning, AGENT_TUNING_ENV, type AgentTuning } from '../../ai/AgentTuning';
import { seatId, seatOfId } from '../../ai/benchmark/replayObservation';
import { withSeededRandom } from '../../ai/benchmark/agreement';
import { IRON_LOGIC_GATE_KEYS } from '../../ai/IronLogic';
import { tuningForOpponent } from '../../ai/humanProfile';
import { combinations } from '../../ai/worlds';
import type { PlayerObservation } from '../../ai/types';
import { aiPicks, decisionObservation } from '../../bots/simulation/aiRead';
import { blueLeaderSpots, layeredKnights, loadSimBank } from '../../ai/invariants/knightSources';
import {
  blueGateBreach, blueTeamBreach, blueVoteBlocked, guardedKnightTeam, knightLayerOf, knightPolicyOf, residualBlueVote, residualTeam,
  type KnightPolicy,
} from '../knightAgent';
import { createKnightAgent, getKnight, knightTuningOverrides, setLiveKnightAdjustProvider } from '../knights';
import type { RankedTeam } from '../residual';

const HAO = 'knight-hao-01';
const GATES_OFF: Partial<AgentTuning> = { teamDominanceGate: false, mustFailGate: false };
const seats = (ids: readonly string[]): number[] => ids.map(seatOfId).sort((a, b) => a - b);
const ids = (s: string): string[] => [...s].map((c) => seatId(c === '0' ? 10 : Number(c)));

function fppns(): { obs: PlayerObservation; game: ReturnType<typeof loadSimBank>['games'][number]; seat: number; proposal: number } {
  const bank = loadSimBank();
  const game = bank.games[bank.byId.get('FPPNS')!];
  const p = game.proposals.find((x) => x.round === 4 && x.attempt === 1)!;
  return { obs: decisionObservation(game, p.leaderSeat, { kind: 'team_select', proposal: p.globalIndex }), game, seat: p.leaderSeat, proposal: p.globalIndex };
}

/** 一位騎士自己的殘差層，但前幾名換成 `bad`（對抗：殘差層最想派的都是破閘門的隊）。 */
function adversarial(base: KnightPolicy, bad: readonly string[][]): KnightPolicy {
  return Object.assign(Object.create(base) as KnightPolicy, {
    rankTeams: (o: PlayerObservation, engineTeam: readonly string[], top = 3): RankedTeam[] =>
      [...bad, ...(bad.length >= 5 ? [] : base.rankTeams(o, engineTeam, top).map((r) => r.team))].slice(0, top).map((team) => ({ team: [...team], p: 1 / top })),
    team: (_o: PlayerObservation, engineTeam: readonly string[]) => [...(bad[0] ?? engineTeam)],
  });
}

/** 這一刻隊長能派的每一隊（含自己）裡，破閘門的。 */
function breachingTeams(obs: PlayerObservation, size: number): string[][] {
  const others = obs.allPlayerIds.filter((id) => id !== obs.myPlayerId);
  return combinations(others.map((_, k) => k), size - 1)
    .map((mask) => [obs.myPlayerId, ...others.filter((_, k) => (mask & (1 << k)) !== 0)])
    .filter((t) => blueGateBreach(obs, t) !== null);
}

afterEach(() => setLiveKnightAdjustProvider(null));

describe('FPPNS-4-1（0>5 o）回歸', () => {
  it('the spot: 0家 vouched for 5家; HAO\'s raw residual pick 2-6-7-8-0 is lake-chain dominated, the engine\'s 2-5-6-7-0 is not', () => {
    const { obs } = fppns();
    expect(obs.myRole).toBe('loyal');
    expect(obs.lakeHistory?.[0]).toMatchObject({ holderId: seatId(10), targetId: seatId(5), declaredClaim: 'good' });
    expect(blueGateBreach(obs, ids('26780'))).toBe('dominated');
    expect(blueGateBreach(obs, ids('25670'))).toBeNull();
    // 不看騎士／這一桌自己的開關：閘門關掉的參數也一樣擋。
    expect(blueTeamBreach({ ...DEFAULT_AGENT_TUNING, ...GATES_OFF }, obs, ids('26780'), ids('25670'))).toBe(true);
  });

  it('AI騎士_HAO on the 模擬瓦 reveal now proposes a team that takes 5家 whenever it takes 0家, and passes every gate', async () => {
    const { obs, game, seat, proposal } = fppns();
    const r = await aiPicks(game, seat, { kind: 'team_select', proposal }, { knightId: HAO, yieldFn: async () => undefined });
    expect(r?.knight).toBe('AI騎士_HAO');
    for (const p of r!.picks) {
      expect(p.seats).not.toEqual([2, 6, 7, 8, 10]);
      if (p.seats.includes(10)) expect(p.seats).toContain(5);
      expect(blueGateBreach(obs, p.seats.map(seatId))).toBeNull();
    }
  });

  it('AI騎士_HAO on the practice-room path (createKnightAgent) passes every gate too', () => {
    const { obs, seat } = fppns();
    for (const base of [undefined, tuningForOpponent('avgHuman'), { ...tuningForOpponent('weakHuman'), ...GATES_OFF }]) {
      const agent = createKnightAgent(seatId(seat), HAO, 'loyal', 'good', base, { residual: true });
      const a = withSeededRandom('fppns|practice', () => agent.act(obs));
      expect(a.type).toBe('team_select');
      if (a.type === 'team_select') expect(blueGateBreach(obs, a.teamIds), seats(a.teamIds).join('')).toBeNull();
    }
  });

  it('the residual layer\'s own first choice there is the dominated team (so the guard is what fixes it)', () => {
    const { obs } = fppns();
    const k = getKnight(HAO)!;
    // 模擬瓦騎士作答用的參數（真人桌 avgHuman ＋ 騎士的開關，同 `aiRead.simKnight`）。
    // 2026-12-11：loyalFlowView（之後的預設）關著——開著時殘差層自己的第一名已經是 2-5-6-8-0（帶 0 也帶 5），這裡要示範的是護欄。
    const tuning = { ...tuningForOpponent('avgHuman', { ...DEFAULT_AGENT_TUNING, loyalFlowView: 0, evidenceOnce: 0 }), ...knightTuningOverrides(HAO, 'loyal', 'good') };
    const policy = knightPolicyOf(knightLayerOf(k.profile)!, tuning);
    expect(seats(policy.team(obs, ids('25670')))).toEqual([2, 6, 7, 8, 10]);
    expect(seats(residualTeam(policy, tuning, obs, ids('25670')))).not.toEqual([2, 6, 7, 8, 10]);
    expect(blueGateBreach(obs, guardedKnightTeam(policy, tuning, obs, ids('25670')))).toBeNull();
  });

  it('a blue vote cannot be flipped to approve the dominated team, even with the gates switched off in the tuning', () => {
    const { game, seat, proposal } = fppns();
    const v = decisionObservation(game, seat, { kind: 'team_vote', proposal });
    const obs: PlayerObservation = { ...v, proposedTeam: ids('26780') };
    const off = { ...DEFAULT_AGENT_TUNING, ...GATES_OFF };
    expect(blueVoteBlocked(off, obs, false)).toBe(true);
    const k = getKnight(HAO)!;
    const approve = Object.assign(Object.create(knightPolicyOf(knightLayerOf(k.profile)!, off)) as KnightPolicy, { vote: () => true });
    expect(residualBlueVote(approve, off, obs, false)).toBe(false);
  });
});

describe('every AI騎士: the residual layer never picks a gate-breaking team for a blue leader', () => {
  const knights = layeredKnights();
  const bank = loadSimBank();
  const spots = blueLeaderSpots(bank, 6, 'kn-iron-test');

  it('covers all knights and the FPPNS spot', () => {
    expect(knights.length).toBeGreaterThan(20);
    expect(bank.games[spots[0].game].id).toBe('FPPNS');
  });

  it.each(knights.map((k) => [k.baseName, k.id]))('%s — own policy and an adversarial ranking', (_name, id) => {
    const k = getKnight(id)!;
    for (const s of spots) {
      const g = bank.games[s.game];
      const obs = decisionObservation(g, s.seat, { kind: 'team_select', proposal: s.proposal });
      const role = g.seatRoles[s.seat - 1];
      const tuning = { ...DEFAULT_AGENT_TUNING, ...knightTuningOverrides(id, role, 'good') };
      const policy = knightPolicyOf(knightLayerOf(k.profile)!, tuning);
      const engine = createKnightAgent(seatId(s.seat), id, role, 'good', undefined, { residual: false });
      const a = withSeededRandom(`${g.id}|${s.proposal}|engine`, () => engine.act(obs));
      if (a.type !== 'team_select') continue;
      const engineOk = blueGateBreach(obs, a.teamIds) === null;
      // 騎士自己的殘差層。
      const own = guardedKnightTeam(policy, tuning, obs, a.teamIds);
      if (engineOk) expect(blueGateBreach(obs, own), `${g.id}-${s.proposal} own ${seats(own).join('')}`).toBeNull();
      // 對抗：前幾名都是破閘門的隊 → 跳過；全部都破 → 引擎的隊。
      const bad = breachingTeams(obs, a.teamIds.length).slice(0, 5);
      const pick = residualTeam(adversarial(policy, bad), tuning, obs, a.teamIds);
      if (engineOk) expect(blueGateBreach(obs, pick), `${g.id}-${s.proposal} adversarial ${seats(pick).join('')}`).toBeNull();
      if (bad.length >= 5) expect(seats(pick)).toEqual(seats(a.teamIds));
    }
  });
});

describe('鐵邏輯閘門的鎖（IronLogic.ts）', () => {
  it('no environment variable, human-table profile, knight layer or live adjustment turns a gate off', () => {
    const env: NodeJS.ProcessEnv = {};
    for (const k of IRON_LOGIC_GATE_KEYS) env[AGENT_TUNING_ENV[k]] = '0';
    const off = Object.fromEntries(IRON_LOGIC_GATE_KEYS.map((k) => [k, false]));
    setLiveKnightAdjustProvider(() => ({ overrides: off, sides: { good: off }, roles: { loyal: off } }));
    const tunings = [
      getDefaultAgentTuning(env),
      tuningForOpponent('weakHuman'),
      tuningForOpponent('avgHuman', getDefaultAgentTuning(env)),
      createKnightAgent('P1', HAO, 'loyal', 'good', off, { residual: true }).tuning,
    ];
    for (const t of tunings) for (const k of IRON_LOGIC_GATE_KEYS) expect(t[k]).toBe(true);
    expect(Object.keys(knightTuningOverrides(HAO, 'loyal', 'good')).filter((k) => (IRON_LOGIC_GATE_KEYS as readonly string[]).includes(k))).toEqual([]);
  });
});
