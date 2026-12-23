/**
 * 湖人的理由：引擎自己的鐵邏輯閘門（`HeuristicAgent.pickLakeTarget` 最後一步）換過人時，AI騎士 和一般 AI 說的是同一件事，
 * 不把閘門換上的人說成引擎的規則挑的（PR #673 審查）。閘門用假的：把 `from` 換成 `to`。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const gate = vi.hoisted(() => ({ from: '', to: '' }));
vi.mock('./IronGate', async (load) => {
  const real = await load<typeof import('./IronGate')>();
  return { ...real, ironFixLake: (_o: unknown, _v: unknown, t: string): string => (t === gate.from ? gate.to : t) };
});

import type { PlayerObservation } from './types';
import { DEFAULT_AGENT_TUNING } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { KnightAgent } from '../arena/knightAgent';
import { explainLakeTarget, explainSnapshot } from './explain';

const IDS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'];
const VALID = ['s3', 's4', 's7'];
const obs = {
  myPlayerId: 's10', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [], currentRound: 2, currentLeader: 's3', failCount: 0,
  questResults: ['fail'], gamePhase: 'team_select', proposedTeam: [], lakeHistory: [],
  voteHistory: [{ round: 1, attempt: 1, leader: 's2', team: ['s2', 's5', 's6'], approved: true, votes: Object.fromEntries(IDS.map((id) => [id, ['s2', 's5', 's6', 's8'].includes(id)])) }],
  questHistory: [{ round: 1, team: ['s2', 's5', 's6'], result: 'fail', failCount: 1 }],
} as unknown as PlayerObservation;
const zh = (id: string): string => `${id.slice(1)}家`;
const knight = (lake?: string): KnightAgent => {
  const k = new KnightAgent('s10', DEFAULT_AGENT_TUNING, null);
  Object.assign(k.residualPolicy, { lakeTarget: (_o: unknown, _v: unknown, t: string) => lake ?? t });
  return k;
};
const say = (a: HeuristicAgent): { target: string; choice: string; rule: string } => {
  const target = a.pickLakeTarget(obs, VALID);
  const ex = explainLakeTarget(explainSnapshot(obs, a)!, target, VALID, DEFAULT_AGENT_TUNING);
  return { target, choice: ex.plain!.choice, rule: ex.rule ?? '' };
};

afterEach(() => { gate.from = ''; gate.to = ''; });

describe('湖人的理由：引擎自己的鐵邏輯閘門', () => {
  it('閘門換過、模仿層沒換：AI騎士 和一般 AI 都說被另一條規則換掉、原本要湖誰', () => {
    const engine = new HeuristicAgent('s10', undefined, undefined, DEFAULT_AGENT_TUNING).pickLakeTarget(obs, VALID);
    const to = VALID.find((id) => id !== engine)!;
    Object.assign(gate, { from: engine, to });
    for (const a of [new HeuristicAgent('s10', undefined, undefined, DEFAULT_AGENT_TUNING), knight()]) {
      const r = say(a);
      expect(r.target).toBe(to);
      expect(r.choice).toContain(`被另一條規則換掉（原本要湖 ${zh(engine)}）`);
      expect(r.choice).not.toContain('湖中是用來找好人');
      expect(r.rule).toBe(`引擎湖 ${zh(engine)}，鐵邏輯換成 ${zh(to)}`);
    }
  });

  it('閘門換過、模仿層又換：說是模仿；細節分得出規則挑的人和閘門換上的人', () => {
    const engine = new HeuristicAgent('s10', undefined, undefined, DEFAULT_AGENT_TUNING).pickLakeTarget(obs, VALID);
    const [to, want] = VALID.filter((id) => id !== engine);
    Object.assign(gate, { from: engine, to });
    const r = say(knight(want));
    expect(r.target).toBe(want);
    expect(r.choice).toMatch(/^這手是模仿/);
    expect(r.choice).toContain(`引擎本來會湖 ${zh(to)}`);
    expect(r.rule).toContain(`引擎湖 ${zh(engine)}，鐵邏輯換成 ${zh(to)}`);
  });
});
