/**
 * 梅林照派成功的隊（隊上有他看得到的紅，站長准的例外）時，鐵邏輯閘門換掉其中一個人就不是照派了：
 * 換出來的隊不留看得到的紅（INV-M1；自我對戰種子 7102 的第 4 局）。只有 `respondLead` 在這張桌開著時才換（`respondMerlinSwap`）；關著和以前一樣。
 */
import { describe, expect, it, vi } from 'vitest';
import { HeuristicAgent } from './HeuristicAgent';
import { withSeededRandom } from './benchmark/agreement';
import { buildReplayObservation } from './benchmark/replayObservation';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from './AgentTuning';
import { enforceIronRules, ironTeamBreach } from './IronGate';
import { respondMerlinSwap } from './RespondLead';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 120_000 });

describe('鐵邏輯換掉梅林照派的隊', () => {
  // 梅林 9 看得到 1、5、6；第 2 局 2450 成功（5 在隊上），第 4 局第 4 次輪到他。
  const built = buildScenario({
    id: 'merlinironswap', cls: 'x', title: '', source: '', roles: '154679',
    record: ['120', '290', '370', '245', '250', 'ooo', '2560', '2570', '2580', '2590', '2450', 'oooo', '0>4 x', '1250', '2570', '2350', '2468 28-', '2580', 'ooox', '4>2 o', '12360', '25790', '57890'],
    ask: { kind: 'team', seat: '9' }, expect: [],
  } as never);
  const obs = observationOf(built) as PlayerObservation;
  const seat = (n: number): string => obs.allPlayerIds[n - 1];
  const tuning = (respondLead: number): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, respondLead, merlinSwapNarrow: 0 }); // 每次都先換的樣子；預設見 MerlinSwapNarrow.test.ts
  it('照派 2450 加自己違反鐵邏輯 → 換出來的隊不帶 1、5、6', () => {
    const reuse = [2, 4, 5, 9, 10].map(seat);
    expect(ironTeamBreach(obs, reuse).length).toBeGreaterThan(0);
    const on = respondMerlinSwap(tuning(47), obs, { type: 'team_select', teamIds: reuse });
    const a = enforceIronRules(obs, on);
    if (a.type !== 'team_select') throw new Error(a.type);
    expect(a).toBe(on); // 閘門不用再換
    const fixed = a.teamIds;
    expect(ironTeamBreach(obs, fixed)).toEqual([]);
    expect(fixed).toContain(seat(9));
    expect(fixed.filter((id) => obs.knownEvils.includes(id))).toEqual([]);
  });
  it('這張桌沒開、第 1、2 局、別的角色：不動', () => {
    const action = { type: 'team_select' as const, teamIds: [2, 4, 5, 9, 10].map(seat) };
    for (const bits of [44, 0, 46]) expect(respondMerlinSwap(tuning(bits), obs, action)).toBe(action);
    expect(respondMerlinSwap({ ...tuning(47), respondLeadOff: 1023 }, obs, action)).toBe(action);
    expect(respondMerlinSwap(tuning(47), { ...obs, currentRound: 2 }, action)).toBe(action);
    expect(respondMerlinSwap(tuning(47), { ...obs, myRole: 'loyal' } as PlayerObservation, action)).toBe(action);
  });
  it('正式路徑（預設）也不帶', () => {
    const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning(47));
    agent.onGameStart(buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 } as never) as PlayerObservation);
    const a = withSeededRandom('s0', () => agent.act(obs));
    if (a.type !== 'team_select') throw new Error(a.type);
    expect(a.teamIds.filter((id) => obs.knownEvils.includes(id))).toEqual([]);
  });
});
