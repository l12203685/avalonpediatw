import { it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { withSeededRandom } from './benchmark/agreement';
import { percivalFlowPick, percivalFlowPlain } from './PercivalFlowLead';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 600_000 });
const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const seats = (team: readonly string[]): string => team.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
const SPOT2 = ['137', '249', '359', '479'];
function scenario(roles: string, record: string[], ask = '5'): PlayerObservation {
  const built = buildScenario({ id: 'diag', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: ask }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
function tuningOf(extra: Partial<AgentTuning> = {}): AgentTuning {
  return (new HeuristicAgent('P5', undefined, undefined, { ...extra }) as unknown as { tuning: AgentTuning }).tuning;
}
const out: string[] = [];
const f = (x: number) => x.toFixed(3);
it('diag iv2', () => {
  const S3 = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
  const S2 = { ...scenario('324059', SPOT2), currentLeader: 'P5' };
  for (const [lfv, pfl] of [[19, 31], [19, 63], [51, 31], [51, 63]]) {
    const tun = tuningOf({ loyalFlowView: lfv, percivalFlowLead: pfl });
    out.push(`\n===== lfv=${lfv} pfl=${pfl}`);
    for (const [name, obs] of [['S3', S3], ['S2', S2]] as const) {
      const p = withSeededRandom('pick', () => percivalFlowPick(tun, obs))!;
      out.push(`${name} pick=${seats(p.team)} committed=${p.committed} weight=${p.worlds.weight.map(f)} iv=${p.interval ? `[${p.interval.views.map((v) => v && v.primary ? `${seats(v.primary.group.members)} low=${f(v.primary.low.weight)} path=${v.path}` : '-').join(' | ')}] side=${p.interval.result?.side} why=${p.interval.result?.why} from=${p.interval.result?.from ? seats(p.interval.result.from.team) : '-'}` : '-'} gated=${p.gatedOut ? seats(p.gatedOut.team) : '-'}`);
      if (name === 'S3') {
        for (const c of [0, 1] as const) {
          const q = withSeededRandom('pick', () => percivalFlowPick(tun, obs, { params: { commit: c } }))!;
          out.push(`   forced ${c === 0 ? '3M' : '6M'} pick=${seats(q.team)} iv=${q.interval?.result ? `${q.interval.result.side}/${q.interval.result.because} props=${q.interval.result.proposals.map((x) => x ? seats(x.team) : "-").join(",")} why=${q.interval.result.why} from=${q.interval.result.from ? seats(q.interval.result.from.team) : '-'}` : '-'} gated=${q.gatedOut ? seats(q.gatedOut.team) : '-'} explainedFor=${q.explainedFor ? seats(q.explainedFor.team) : '-'} robustFor=${q.robustFor ? seats(q.robustFor.team) : '-'}`);
          if (pfl === 63 && lfv === 51) out.push('   PLAIN: ' + percivalFlowPlain(obs, q).plain);
        }
      }
      const a = withSeededRandom('act', () => { const ag = new HeuristicAgent('P5', undefined, undefined, { loyalFlowView: lfv, percivalFlowLead: pfl }); ag.onGameStart(obs); return ag.act(obs); });
      out.push(`   agent.act=${a.type === 'team_select' ? seats(a.teamIds) : a.type}`);
    }
  }
  writeFileSync(process.env.DIAG_OUT ?? 'diag_iv2.txt', out.join('\n'));
});
