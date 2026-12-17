import { it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 600_000 });
const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const P = (d: string): string => (d === '0' ? 'P10' : `P${d}`);
function scenario(roles: string, record: string[], ask = '5'): PlayerObservation {
  const built = buildScenario({ id: 'diag', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: ask }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
const tuningOf = (extra: Partial<AgentTuning> = {}): AgentTuning => (new HeuristicAgent('P5', undefined, undefined, { ...extra }) as unknown as { tuning: AgentTuning }).tuning;
const out: string[] = [];
const f = (x: number) => x.toFixed(3);
const popc = (x: number): number => { let c = 0; for (let y = x; y; y &= y - 1) c++; return c; };
it('diag iv5', () => {
  const S3 = { ...scenario('764953', ['126 0+', '249', '135 8+', '378 149+', 'oox']), currentLeader: 'P5' };
  const L3: PlayerObservation = { ...S3, myRole: 'loyal', knownWizards: [], knownEvils: [] };
  for (const lfv of [0, 19, 51]) {
    const tun = tuningOf({ loyalFlowView: lfv });
    out.push(`===== lfv=${lfv}`);
    const post = bayesWorlds(S3, bayesOptionsOf(tun));
    const b = (d: string): number => post.bitOf(P(d));
    const m = (ds: string): number => ds.split('').reduce((a, d) => a | b(d), 0);
    const cond = (name: string, pred: (w: number) => boolean) => {
      let t = 0; const r: Record<string, number> = {}; const cl: Record<string, number> = {};
      const seatsL = '1247890'.split('');
      const teams = ['5670', '5680', '5678', '1567', '1568', '1560', '2560'];
      post.worlds.forEach((w, i) => {
        if (!pred(w)) return; const x = post.wts[i]; t += x;
        for (const s of seatsL) if (w & b(s)) r[s] = (r[s] ?? 0) + x;
        for (const tm of teams) if ((w & m(tm)) === 0) cl[tm] = (cl[tm] ?? 0) + x;
      });
      out.push(`${name} mass=${f(t)} red: ${seatsL.map((s) => `${s}=${f((r[s] ?? 0) / t)}`).join(' ')} | clean: ${teams.map((tm) => `${tm}=${f((cl[tm] ?? 0) / t)}`).join(' ')}`);
    };
    const in6M = (w: number) => (w & b('3')) !== 0 && (w & b('6')) === 0;
    const hi = (w: number) => popc(w & m('149')) >= 2;
    cond('6M', in6M);
    cond('6M hi', (w) => in6M(w) && hi(w));
    cond('6M hi 2red(23相認)', (w) => in6M(w) && hi(w) && (w & b('2')) !== 0);
    cond('6M hi 2good', (w) => in6M(w) && hi(w) && (w & b('2')) === 0);
    cond('6M lo', (w) => in6M(w) && !hi(w));
    cond('6M lo 2good', (w) => in6M(w) && !hi(w) && (w & b('2')) === 0);
    // loyal spectrum
    const lp = bayesWorlds(L3, bayesOptionsOf({ ...tun, percivalMerlinInfo: 0 }));
    const lb = (d: string): number => lp.bitOf(P(d));
    const g = lb('1') | lb('4') | lb('9');
    for (let j = 0; j <= 3; j++) {
      let t = 0; const r: Record<string, number> = {};
      lp.worlds.forEach((w, i) => { if (popc(w & g) !== j) return; t += lp.wts[i]; for (const s of ['1', '4', '9', '0', '2', '6']) if (w & lb(s)) r[s] = (r[s] ?? 0) + lp.wts[i]; });
      out.push(`loyal 149=${j} mass=${f(t)} ${['1', '4', '9', '0', '2', '6'].map((s) => `${s}=${f((r[s] ?? 0) / Math.max(t, 1e-12))}`).join(' ')}`);
    }
  }
  writeFileSync(process.env.DIAG_OUT ?? 'diag_iv5.txt', out.join('\n'));
});
