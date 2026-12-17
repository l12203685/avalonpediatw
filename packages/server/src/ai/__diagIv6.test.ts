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
it('diag iv6', () => {
  const S3 = { ...scenario('764953', ['126 0+', '249', '135 8+', '378 149+', 'oox']), currentLeader: 'P5' };
  const L3: PlayerObservation = { ...S3, myRole: 'loyal', knownWizards: [], knownEvils: [] };
  for (const lfv of [0, 19, 51]) {
    const tun = tuningOf({ loyalFlowView: lfv, percivalFlowLead: 63, loyalInterval: 1 });
    const post = bayesWorlds(L3, bayesOptionsOf(tun));
    const v = intervalView(post, L3, { teams: [], need: 1 });
    out.push(`lfv=${lfv} L spectrum=${v.spectrum ? v.spectrum.map(ch).join('>') : '-'} low=${v.primary?.low.weight.toFixed(3)}`);
    for (const c of [0, 1] as const) {
      const q = withSeededRandom('pick', () => percivalFlowPick(tun, S3, { params: { commit: c } }))!;
      const vv = q.interval?.views[c];
      out.push(`  P ${c ? '6M' : '3M'} spectrum=${vv?.spectrum ? vv.spectrum.map(ch).join('>') : '-'} pick=${q.team.map(ch).join('')} props=${q.interval?.result?.proposals.map((x) => (x ? x.team.map(ch).join('') : '-'))} high=${vv?.primary?.high.weight.toFixed(3)}`);
    }
  }
  writeFileSync(process.env.DIAG_OUT ?? 'diag_iv6.txt', out.join('\n'));
});
