import { it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { withSeededRandom } from './benchmark/agreement';
import { percivalFlowPick, percivalFlowPlain } from './PercivalFlowLead';
import { loyalIntervalPick, loyalIntervalPlain } from './LoyalInterval';
import { intervalView } from './belief/intervalView';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 600_000 });
const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const seats = (team: readonly string[]): string => team.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
function scenario(roles: string, record: string[], ask = '5'): PlayerObservation {
  const built = buildScenario({ id: 'diag', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: ask }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
const tuningOf = (extra: Partial<AgentTuning> = {}): AgentTuning => (new HeuristicAgent('P5', undefined, undefined, { ...extra }) as unknown as { tuning: AgentTuning }).tuning;
const out: string[] = [];
it('diag iv7', () => {
  const S3 = { ...scenario('764953', ['126 0+', '249', '135 8+', '378 149+', 'oox']), currentLeader: 'P5' };
  const S2 = { ...scenario('324059', ['137', '249', '359', '479']), currentLeader: 'P5' };
  out.push('lfv pfl | S2 | S3 default (world w3M) | forced 3M | forced 6M (props low,high; high weight)');
  for (const lfv of [0, 19, 23, 51, 55]) for (const pfl of [31, 63]) {
    const tun = tuningOf({ loyalFlowView: lfv, percivalFlowLead: pfl });
    const p2 = withSeededRandom('pick', () => percivalFlowPick(tun, S2))!;
    const p3 = withSeededRandom('pick', () => percivalFlowPick(tun, S3))!;
    const f = (c: 0 | 1): string => {
      const q = withSeededRandom('pick', () => percivalFlowPick(tun, S3, { params: { commit: c } }))!;
      const r = q.interval?.result;
      const v = q.interval?.views[c];
      return `${seats(q.team)}${r ? ` (${r.proposals.map((x) => (x ? seats(x.team) : '-')).join(',')}; high ${v?.primary?.high.weight.toFixed(2)})` : ''}${q.gatedOut ? ` gated ${seats(q.gatedOut.team)}` : ''}`;
    };
    const a = withSeededRandom('act', () => { const ag = new HeuristicAgent('P5', undefined, undefined, { loyalFlowView: lfv, percivalFlowLead: pfl }); ag.onGameStart(S3); return ag.act(S3); });
    out.push(`${lfv} ${pfl} | ${seats(p2.team)} | ${seats(p3.team)} act=${a.type === 'team_select' ? seats(a.teamIds) : a.type} (${p3.worlds.weight[0].toFixed(3)}) | ${f(0)} | ${f(1)}`);
  }
  writeFileSync(process.env.DIAG_OUT ?? 'diag_iv7.txt', out.join('\n'));
});
