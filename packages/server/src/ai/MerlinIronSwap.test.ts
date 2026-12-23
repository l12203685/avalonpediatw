/**
 * 梅林照派成功的隊（隊上有他看得到的紅，站長准的例外）時，鐵邏輯閘門換掉其中一個人就不是照派了：
 * 換出來的隊不留看得到的紅（INV-M1；自我對戰種子 7102 的第 4 局）。第 1、2 局注定被否決的提議不變。
 */
import { describe, expect, it, vi } from 'vitest';
import { HeuristicAgent } from './HeuristicAgent';
import { withSeededRandom } from './benchmark/agreement';
import { buildReplayObservation } from './benchmark/replayObservation';
import { ironFixTeam, ironTeamBreach } from './IronGate';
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
  it('照派 2450 加自己違反鐵邏輯 → 換出來的隊不帶 1、5、6', () => {
    const reuse = [2, 4, 5, 9, 10].map(seat);
    expect(ironTeamBreach(obs, reuse).length).toBeGreaterThan(0);
    const fixed = ironFixTeam(obs, reuse);
    expect(ironTeamBreach(obs, fixed)).toEqual([]);
    expect(fixed).toContain(seat(9));
    expect(fixed.filter((id) => obs.knownEvils.includes(id))).toEqual([]);
  });
  it('正式路徑也不帶', () => {
    const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, {});
    agent.onGameStart(buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 } as never) as PlayerObservation);
    const a = withSeededRandom('s0', () => agent.act(obs));
    if (a.type !== 'team_select') throw new Error(a.type);
    expect(a.teamIds.filter((id) => obs.knownEvils.includes(id))).toEqual([]);
  });
});
