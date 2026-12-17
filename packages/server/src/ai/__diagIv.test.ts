import { it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { intervalView } from './belief/intervalView';
import { AVALON_CONFIG } from '@avalon/shared';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 600_000 });
const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const seats = (team: readonly string[]): string => team.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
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
function teamsOf(obs: PlayerObservation): string[][] {
  const size = AVALON_CONFIG[10].questTeams[(obs.currentRound ?? 1) - 1];
  const others = obs.allPlayerIds.filter((x) => x !== obs.myPlayerId);
  const res: string[][] = [];
  const walk = (s: number, cur: string[]) => { if (cur.length === size) { res.push([...cur]); return; } for (let k = s; k < others.length; k++) walk(k + 1, [...cur, others[k]]); };
  walk(0, [obs.myPlayerId]);
  return res;
}
function show(label: string, post: { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number }, obs: PlayerObservation, filter?: (w: number) => boolean) {
  const teams = teamsOf(obs);
  const v = intervalView(post, obs, { teams, need: 1, filter });
  out.push(`--- ${label}`);
  for (const s of v.splits) out.push(`  split ${seats(s.group.members)} k=${s.group.k} kind=${s.group.kind} regret=${f(s.regret)} low.w=${f(s.low.weight)} best=${s.low.best ? seats(s.low.best) : '-'} leans=${s.low.leans.map((l) => ch(l.seat) + l.dir[0]).join(',')} | high.w=${f(s.high.weight)} best=${s.high.best ? seats(s.high.best) : '-'} leans=${s.high.leans.map((l) => ch(l.seat) + l.dir[0]).join(',')}`);
  if (v.primary) {
    const lo = v.primary.low.red, hi = v.primary.high.red;
    out.push(`  red low: ${obs.allPlayerIds.map((id) => ch(id) + '=' + f(lo.get(id)!)).join(' ')}`);
    out.push(`  red high: ${obs.allPlayerIds.map((id) => ch(id) + '=' + f(hi.get(id)!)).join(' ')}`);
  }
  out.push(`  spectrum=${v.spectrum ? v.spectrum.map(ch).join('>') : 'null'} path=${v.path} flips=${v.flips.map((x) => ch(x.seat) + ':' + x.low + '/' + x.high).join(',')} invLeans=${v.invariantLeans.map((x) => ch(x.seat) + x.dir[0]).join(',')}`);
  {
    const b2 = post.bitOf('P2'), b6 = post.bitOf('P6'), b1=post.bitOf('P1'),b4=post.bitOf('P4'),b9=post.bitOf('P9');
    const pc=(x:number)=>{let c=0;for(let y=x;y;y&=y-1)c++;return c;};
    for (const side of ['lo','hi']) {
      let t=0,a=0; post.worlds.forEach((w,i)=>{ if (filter && !filter(w)) return; const hi = pc(w&(b1|b4|b9))>=2; if ((side==='hi')!==hi) return; t+=post.wts[i]; if (pc(w&(b2|b6))<=1) a+=post.wts[i]; });
      out.push(`  P(26<=1|${side})=${f(a/t)}`);
    }
  }
  out.push(`  invariants=${v.invariants.map((b) => seats(b.seats) + (b.dir === 'atMost' ? '<=' : '>=') + b.n).join(' ')}`);
  const cands = ['1235', '1350', '1250', '1567', '1568', '5670', '5680', '5678', '2560', '2567', '2568', '1256'];
  out.push(`  cleanIn: ${cands.map((t) => { const c = v.cleanIn(t.split('').map((d) => (d === '0' ? 'P10' : 'P' + d))); return `${t}=${f(c[0])}/${f(c[1])}${v.safe(t.split('').map((d) => (d === '0' ? 'P10' : 'P' + d))) ? '*' : ''}`; }).join(' ')}`);
}
it('diag iv', () => {
  for (const lfv of [0, 19, 51]) {
    const obs = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const tun = tuningOf({ loyalFlowView: lfv });
    out.push(`\n===== lfv=${lfv}`);
    const post = bayesWorlds(obs, bayesOptionsOf(tun));
    const b3 = post.bitOf('P3'); const b6 = post.bitOf('P6');
    show('Percival 3M', post, obs, (w) => (w & b3) === 0 && (w & b6) !== 0);
    show('Percival 6M', post, obs, (w) => (w & b6) === 0 && (w & b3) !== 0);
    const lo: PlayerObservation = { ...obs, myRole: 'loyal', knownWizards: [], knownEvils: [] };
    const pl = bayesWorlds(lo, bayesOptionsOf({ ...tun, percivalMerlinInfo: 0 }));
    show('Loyal-5', pl, lo);
  }
  writeFileSync(process.env.DIAG_OUT ?? 'diag_iv.txt', out.join('\n'));
});
