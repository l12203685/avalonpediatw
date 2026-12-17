import { it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { withSeededRandom } from './benchmark/agreement';
import { percivalFlowPick } from './PercivalFlowLead';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 600_000 });
const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const seats = (team: readonly string[]): string => team.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
const ids = (s: string) => s.split('').map((c) => (c === '0' ? 'P10' : `P${c}`));
function scenario(roles: string, record: string[], ask = '5'): PlayerObservation {
  const built = buildScenario({ id: 'diag', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: ask }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
const tuningOf = (extra: Partial<AgentTuning> = {}): AgentTuning => (new HeuristicAgent('P5', undefined, undefined, { ...extra }) as unknown as { tuning: AgentTuning }).tuning;
const out: string[] = [];
const f = (x: number) => x.toFixed(3);
it('diag iv3', () => {
  const S3 = { ...scenario('764953', ['126 0+', '249', '135 8+', '378 149+', 'oox']), currentLeader: 'P5' };
  for (const lfv of [19, 51]) {
    const tun = tuningOf({ loyalFlowView: lfv, percivalFlowLead: 63 });
    for (const c of [0, 1] as const) {
      const q = withSeededRandom('pick', () => percivalFlowPick(tun, S3, { params: { commit: c } }))!;
      const v = q.interval!.views[c]!;
      out.push(`lfv=${lfv} ${c ? '6M' : '3M'} low=${f(v.primary!.low.weight)}`);
      for (const side of ['low', 'high'] as const) out.push(`  ${side} red: ${[...v.primary![side].red.entries()].map(([k, x]) => `${ch(k)}=${f(x)}`).join(' ')}`);
      out.push(`  inv: ${v.invariants.map((b) => `${seats(b.seats)}${b.dir}${b.n}`).join(' ')}  spectrum=${v.spectrum ? seats(v.spectrum) : '-'}`);
      for (const t of ['1560', '5670', '5680', '1567', '1568', '1356', '2560', '1235', '1350', '1359', '5600', '1250']) {
        const ci = v.cleanIn(ids(t));
        out.push(`   ${t} clean=${f(ci[0])}/${f(ci[1])} safe=${v.safe(ids(t))}`);
      }
      const r = q.interval!.result;
      out.push(`  props=${r?.proposals.map((x) => (x ? `${seats(x.team)}:${f(x.byPath[0])}/${f(x.byPath[1])}` : '-'))} pick=${seats(q.team)}`);
    }
  }
  writeFileSync(process.env.DIAG_OUT ?? 'diag_iv3.txt', out.join('\n'));
});
