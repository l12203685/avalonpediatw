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
const f = (x: number) => x.toFixed(3);
it('diag iv4', () => {
  const S3 = { ...scenario('764953', ['126 0+', '249', '135 8+', '378 149+', 'oox']), currentLeader: 'P5' };
  const L3: PlayerObservation = { ...S3, myRole: 'loyal', knownWizards: [], knownEvils: [] };
  const S2 = { ...scenario('324059', ['137', '249', '359', '479']), currentLeader: 'P5' };
  for (const lfv of [19, 51]) {
    const tun = tuningOf({ loyalFlowView: lfv, percivalFlowLead: 63, loyalInterval: 1 });
    out.push(`===== lfv=${lfv}`);
    for (const c of [0, 1] as const) {
      const q = withSeededRandom('pick', () => percivalFlowPick(tun, S3, { params: { commit: c } }))!;
      const r = q.interval?.result;
      out.push(`P ${c ? '6M' : '3M'} pick=${seats(q.team)} side=${r?.side} because=${r?.because} why=${r?.why} props=${r?.proposals.map((x) => (x ? seats(x.team) : '-'))} from=${r?.from ? seats(r.from.team) : '-'} gated=${q.gatedOut ? seats(q.gatedOut.team) : '-'}`);
      if (lfv === 51) out.push('  ' + percivalFlowPlain(S3, q).plain);
    }
    const p0 = withSeededRandom('pick', () => percivalFlowPick(tun, S3))!;
    out.push(`P default pick=${seats(p0.team)} committed=${p0.committed}`);
    const p2 = withSeededRandom('pick', () => percivalFlowPick(tun, S2))!;
    out.push(`P S2 pick=${seats(p2.team)}`);
    const post = bayesWorlds(L3, bayesOptionsOf(tun));
    const v = intervalView(post, L3, { teams: [], need: 1 });
    out.push(`L view group=${v.primary ? seats(v.primary.group.members) : '-'} low=${v.primary ? f(v.primary.low.weight) : '-'} spectrum=${v.spectrum ? seats(v.spectrum) : '-'} flips=${v.flips.map((x) => `${ch(x.seat)}:${x.low}/${x.high}`)} inv=${v.invariants.map((b) => `${seats(b.seats)}${b.dir}${b.n}`)}`);
    if (v.primary) for (const side of ['low', 'high'] as const) out.push(`  ${side} red: ${[...v.primary[side].red.entries()].map(([k, x]) => `${ch(k)}=${f(x)}`).join(' ')}`);
    const lp = loyalIntervalPick(tun, L3);
    out.push(`L pick=${lp ? seats(lp.team) : '-'} props=${lp?.result.proposals.map((x) => (x ? seats(x.team) : '-'))} side=${lp?.result.side}`);
    if (lp) out.push('  ' + loyalIntervalPlain(L3, lp));
  }
  writeFileSync(process.env.DIAG_OUT ?? 'diag_iv4.txt', out.join('\n'));
});
