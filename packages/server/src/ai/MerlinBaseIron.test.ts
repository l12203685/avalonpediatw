/**
 * #616 第 6 點：梅林地基（`merlinLoyalBase`）挑完隊之後，鐵邏輯閘門又換了隊時，網站的理由照鐵邏輯寫，不拿地基的理由解釋最後派的隊。
 * 地基只從過得了關卡的隊裡挑，正常不會被鐵邏輯換掉；這裡把閘門換成「指定換成某一隊」的版本，確認解釋走對的那一條。
 * 觀察是編的（座位 P1–P10）。
 */
import { describe, expect, it, vi } from 'vitest';
import { HeuristicAgent } from './HeuristicAgent';
import { ForwardAgent } from './forward/ForwardAgent';
import { withSeededRandom } from './benchmark/agreement';
import { IRON_TRACE } from './IronGate';
import { MERLIN_BASE_TRACE, merlinLoyalBasePlain } from './MerlinLoyalBase';
import { replayRule } from './explain';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { AgentAction, PlayerObservation } from './types';

const swap = vi.hoisted(() => ({ team: null as string[] | null }));
vi.mock('./IronGate', async (importOriginal) => {
  const real = await importOriginal<typeof import('./IronGate')>();
  return {
    ...real,
    enforceIronRules: (obs: PlayerObservation, a: AgentAction): AgentAction =>
      (swap.team && a.type === 'team_select' ? { type: 'team_select', teamIds: [...swap.team] } : real.enforceIronRules(obs, a)),
  };
});

vi.setConfig({ testTimeout: 240_000 });

describe('梅林地基之後鐵邏輯又換了隊：理由照鐵邏輯寫', () => {
  it('沒換：理由是地基的；換了：trace 的結尾是鐵邏輯，理由不是地基的那一段', () => {
    const built = buildScenario({ id: 'merlinbaseiron', cls: 'x', title: '', source: '', roles: '394265', record: ['126 0+', '249', '135 8+', '378 149+', 'oox'], ask: { kind: 'team', seat: '5' }, expect: [] } as never);
    const seen = observationOf(built);
    const obs: PlayerObservation = { ...seen, seatTeam: seen.myTeam };
    const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, {});
    agent.onGameStart(obs);
    const decide = (): { fa: ForwardAgent; action: AgentAction; summary: string } => {
      const fa = new ForwardAgent(obs.myPlayerId, new HeuristicAgent(obs.myPlayerId, undefined, undefined, {}));
      const d = withSeededRandom('merlinbase', () => fa.decide(obs));
      return { fa, action: d.action, summary: String(d.reasoningTrace.summary) };
    };
    const a = decide();
    const mb = a.fa.merlinLoyalBaseLast!;
    expect(mb).not.toBeNull();
    expect(a.summary.endsWith(MERLIN_BASE_TRACE)).toBe(true);
    const base = withSeededRandom('merlinbase', () => replayRule(obs, agent, a.action, { forwardActive: true }))!;
    expect(base.mismatch).toBe(false);
    expect(base.plain).toBe(merlinLoyalBasePlain(obs, mb));

    swap.team = [obs.myPlayerId, ...obs.allPlayerIds.filter((id) => id !== obs.myPlayerId && !mb.team.includes(id)).slice(0, mb.team.length - 1)];
    try {
      const b = decide();
      expect(b.summary.endsWith(IRON_TRACE)).toBe(true);
      const r = withSeededRandom('merlinbase', () => replayRule(obs, agent, b.action, { forwardActive: true }))!;
      expect(r.mismatch).toBe(false);
      expect(r.rule).not.toContain('merlinLoyalBase');
      expect(r.plain).not.toBe(merlinLoyalBasePlain(obs, b.fa.merlinLoyalBaseLast!));
    } finally {
      swap.team = null;
    }
  });
});
