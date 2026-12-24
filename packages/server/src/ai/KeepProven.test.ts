/**
 * 紅方兩勝時，自己證明一定會過的隊不能在後面的步驟弄丟（`keepProvenTeam`，KeepProven.ts；百科 wiki-207）。
 * 局面是真人牌譜（只有座位；0 = 10 號位），走騎士在房間裡的整條路徑，三張桌都跑。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { ironTeamBreach, surelyPasses } from './IronGate';
import { dropsProven, keepProvenSwap, merlinCleanSwap } from './KeepProven';
import { merlinSeatLoyalObs } from './MerlinLoyalBase';
import { seatId, seatOfId } from './benchmark/replayObservation';
import { withSeededRandom } from './benchmark/agreement';
import { replayRule } from './explain';
import { overridesForTable } from './humanProfile';
import { buildScenario, observationOf, seatChar, type ScenarioFixture } from './scenarios/scenarioSuite';
import type { AgentAction, PlayerObservation } from './types';

const SLOW = 180_000;
const TABLES: Record<string, AgentTuning> = {
  bot: DEFAULT_AGENT_TUNING,
  human: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman') },
  practice: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) },
};
const NAMES = Object.keys(TABLES);
const spot = (roles: string, record: string, seat: string): PlayerObservation => observationOf(buildScenario({
  id: 'keep', cls: 'keep', title: '', source: '', roles, record: record.split(',').map((x) => x.trim()), ask: { kind: 'team', seat }, expect: [],
} as ScenarioFixture));
const ids = (team: string): string[] => [...team].map((c) => seatId(c === '0' ? 10 : Number(c)));
const digits = (team: readonly string[]): string => team.map(seatOfId).sort((a, b) => a - b).map(seatChar).join('');
const act = (obs: PlayerObservation, tuning: AgentTuning): { agent: HeuristicAgent; team: string[]; why: ReturnType<typeof replayRule> } => {
  const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning);
  const a = withSeededRandom('keep', () => agent.act(obs)) as Extract<AgentAction, { type: 'team_select' }>;
  return { agent, team: a.teamIds, why: withSeededRandom('keep', () => replayRule(obs, agent, a)) };
};
/** 座位不變、只換名字：答案不能跟著名字走。 */
const NEW = ['kiwi', 'P7', 'zed', 'P1', 'ann', 'mango', 'P10', 'bo', 'P3', 'x9'];
const rename = <T>(x: T): T => {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return /^P\d+$/.test(v) ? NEW[Number(v.slice(1)) - 1] : v;
    if (Array.isArray(v)) return v.map(walk);
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, y]) => [walk(k) as string, walk(y)])) : v;
  };
  return walk(x) as T;
};
const back = (team: readonly string[]): string[] => team.map((id) => `P${NEW.indexOf(id) + 1}`);

const G1287 = { roles: '654981', record: '147, 270, 380, 147, 578, oox, 1368, 4780, 1478, 2379, 4780, ooox, 0>5 x, 1380 0- 67+, 2380 80-, 1380 27+, oooo, 5>2, 13480 1- 2569+, ooooo, 2>7 o, 13580 1380- 69+, 12378 12378- 4569+', seat: '7' };
const G253 = { roles: '387210', record: '378 1+, 269 7+, 345, 347, 135, ooo, 3670, 6790, 1345 8+, 2349, 5670, ooox, 0>5 o, 1578, 1235, 2345, 2345, 2345, ooxx, 5>8 x, 15679 5- 20+, ooooo, 8>9 o, 15790 10- 2+, 15790 10-, 15790 10-', seat: '0' };
/** 名字、局面、證明一定會過的隊（只有一支）、改名字也跑。 */
const SPOTS: { id: string; roles: string; record: string; seat: string; proven: string; renamed?: true }[] = [
  { id: '1225 梅林 4，5-2', roles: '839064', record: '169, 234 3-, 234 4-, 146, 234, ooo, 2456 5- 70+, 2345 24- 70+, 7890 790-, 2349 17+, oooo, 0>2 x, 3680 36-, 2349 1567+, ooox, 2>6 o, 23469 9- 1578+, oooxx, 6>7 o, 13457 13457- 0+', seat: '4', proven: '14567', renamed: true },
  { id: '253 梅林 0，5-4', ...G253, proven: '14590' },
  { id: '52 梅林 9，5-3', roles: '301569', record: '189 2+, 279, 380, 459 2+, 589, ooo, 2589 6+, 1589 37+, ooxx, 0>6 o, 2680, 2469, 4690, 1260, 2690, ooox, 6>7 o, 23678, 24679, 45670 47-, 26790 4+, ooooo, 7>9 o, 24679 2479-, 24679 2479-', seat: '9', proven: '24679', renamed: true },
  { id: '673 梅林 0，5-4', roles: '136720', record: '178, 125, 370, 346, 450, ooo, 4560, 4570, 2458, 3490 0-, 4560, ooox, 0>7 x, 1468 6-, 1260 60-, 3469 6-, 3468 36- 1+, 3456, oooo, 7>6 o, 34569 1+, oooxx, 6>5 o, 25678 2-, 12568 26-, 15890 50-', seat: '0', proven: '25890' },
  { id: '2174 梅林 7，5-5 強制局', roles: '604517', record: '120 1-, 257, 349, 489 8-, 459, oxx, 1267, 2378 5+, 1678, 1789 1-, 1680, oooo, 0>5 x, 1680 249+, oooo, 5>7, 12680 3479+, oooxx, 7>1 o, 12378 18- 5+, 12346 1236-, 12378 18- 5+, 13678 37-', seat: '7', proven: '12378' },
  { id: '1331 梅林 3，5-4', roles: '284563', record: '125, 679 2+, 123 5+, 490 23+, 125, ooo, 4690, 1257, 1289, 4790 7- 35+, 1270, ooox, 0>4 x, 1235 3-, 1257 7-, 3790 70-, 1678 8- 4+, 1578, ooxx, 4>9 o, 16890 9-, 13679 169-, 12369 369- 8+, 13679 48+, ooooo, 9>6 o, 36790 7-, 13679 6- 5+, 36790 36790- 2+', seat: '3', proven: '13679', renamed: true },
  { id: '1287 忠臣 7，5-3（鐵邏輯閘門）', ...G1287, proven: '13780', renamed: true },
  { id: '2233 忠臣 2，5-1（鐵邏輯閘門）', roles: '964507', record: '180, 247, 369, 245, 590, oxx, 1670 5+, 1478 59+, ooox, 0>1 o, 1238 5+, 1579 17- 6+, 1237 2- 5690+, oooo, 1>8 o, 12378 45690+, ooooo, 8>6 x', seat: '2', proven: '12378' },
];

describe('2:2 的第 5 局：證明全好的隊一定送出去', () => {
  it.each(SPOTS.flatMap((s) => NAMES.map((t) => [s.id, t, s] as const)))('%s（%s 桌）', (_, t, s) => {
    const obs = spot(s.roles, s.record, s.seat);
    expect(surelyPasses(obs, ids(s.proven))).toBe(true);
    const r = act(obs, TABLES[t]);
    expect(digits(r.team)).toBe(s.proven);
    // 理由和送出的隊對得上，不寫機率；梅林的理由不說他知道誰。
    expect(r.why?.mismatch).toBe(false);
    expect(r.why?.plain ?? '').not.toMatch(/[%％]|機率/);
    if (obs.myRole === 'merlin') expect(r.why?.plain ?? '').not.toMatch(/看到|看得到|證明|自己確定|全是好人|一定會過/);
    if (s.renamed) expect(digits(back(act(rename(obs), TABLES[t]).team))).toBe(s.proven);
  }, SLOW);

  it('關著（0）和以前一樣：253 的梅林會換成沒有證明的隊', () => {
    const obs = spot(G253.roles, G253.record, G253.seat);
    expect(surelyPasses(obs, act(obs, { ...TABLES.bot, keepProvenTeam: 0 }).team)).toBe(false);
  }, SLOW);
});

describe('挑哪一支、什麼時候不管', () => {
  // 0:2 的第 3 局，梅林 2 有好幾支證明的隊。
  const many = (): PlayerObservation => spot('607582', '150 3+, 278 3+, 689 8- 3+, 248 6+, 258, oox, 2670 5+, 4780, 4678 3+, 2789 35+, ooox, 0>7 o, 2470 24- 5+, 1670 7-', '2');
  const all = (obs: PlayerObservation, k: number): string[][] => {
    const go = (rest: string[], n: number): string[][] => (n === 0 ? [[]] : rest.flatMap((x, i) => go(rest.slice(i + 1), n - 1).map((r) => [x, ...r])));
    return go(obs.allPlayerIds.filter((x) => x !== obs.myPlayerId), k - 1).map((t) => [obs.myPlayerId, ...t]);
  };

  it('0:2 的第 3 局一樣管；忠臣會派的那支有證明就派它，不然手上有證明的留著', () => {
    const obs = many();
    const proven = all(obs, 4).filter((t) => surelyPasses(obs, t));
    expect(proven.length).toBeGreaterThan(0);
    for (const t of NAMES) expect(surelyPasses(obs, act(obs, TABLES[t]).team), t).toBe(true);
    const bad = all(obs, 4).find((t) => !surelyPasses(obs, t))!;
    for (const p of proven) {
      expect(keepProvenSwap(TABLES.bot, obs, bad, () => p)).toEqual(p);
      expect(keepProvenSwap(TABLES.bot, obs, p, () => bad)).toBeNull();
    }
    expect(surelyPasses(obs, keepProvenSwap(TABLES.bot, obs, bad, () => null)!)).toBe(true);
  }, SLOW);

  it('紅方還沒兩勝：一個紅不會輸，梅林照舊跟忠臣，這一步不動', () => {
    const obs = { ...many(), questResults: ['success', 'fail'] as PlayerObservation['questResults'] };
    for (const t of all(obs, 4)) expect(keepProvenSwap(TABLES.bot, obs, t, () => null)).toBeNull();
  });

  it('不是藍方隊長、模仿別的視角、關著：不動', () => {
    const obs = many();
    const bad = all(obs, 4).find((t) => !surelyPasses(obs, t))!;
    expect(keepProvenSwap({ ...TABLES.bot, keepProvenTeam: 2 }, obs, bad)).toBeNull();
    expect(keepProvenSwap(LEGACY_AGENT_TUNING, obs, bad)).toBeNull();
    expect(keepProvenSwap(TABLES.bot, { ...obs, publicLoyalView: true }, bad)).toBeNull();
    expect(keepProvenSwap(TABLES.bot, { ...obs, gamePhase: 'team_vote' }, bad)).toBeNull();
  });

  it('AI騎士 模仿那一層不能把證明的隊換掉', () => {
    const obs = spot(G253.roles, G253.record, G253.seat);
    expect(dropsProven(TABLES.bot, obs, ids('14590'), ids('15690'))).toBe(true);
    expect(dropsProven(TABLES.bot, obs, ids('15690'), ids('15790'))).toBe(false);
    expect(dropsProven({ ...TABLES.bot, keepProvenTeam: 0 }, obs, ids('14590'), ids('15690'))).toBe(false);
  });

  it('開關 0–3', () => {
    expect(LEGACY_AGENT_TUNING.keepProvenTeam).toBe(0);
    expect(parseTuningFlag('keepProvenTeam=1')).toEqual({ keepProvenTeam: 1 });
    for (const bad of ['4', '-1', 'x']) expect(() => parseTuningFlag(`keepProvenTeam=${bad}`)).toThrow();
  });
});

describe('梅林的隊帶著看得到的紅、過不了鐵邏輯：先換成一個都不帶的（位元 2）', () => {
  // 2:1 的第 4 局，5890 剛成功，梅林 4 看得到 3、6、8；照派 5890＋自己過不了鐵邏輯。
  const obs = (): PlayerObservation => spot('830694', '190, 290, 367, 149, 589, ooo, 4589 6+, 5789, 5689, 1589, 5890, oooo, 0>5 o, 5890 47+, ooox, 5>9 o, 25789, 13590 1-', '4');
  const seen = (o: PlayerObservation, t: readonly string[]): boolean => t.some((id) => o.knownEvils.includes(id));

  it('開著一個都不帶、也過得了鐵邏輯；關著還留著 8；換名字一樣', () => {
    const o = obs();
    expect(ironTeamBreach(o, ids('45890'))).not.toEqual([]);
    const off = act(o, { ...TABLES.bot, keepProvenTeam: 1 }).team;
    expect(seen(o, off)).toBe(true);
    const r = act(o, TABLES.bot);
    expect(seen(o, r.team)).toBe(false);
    expect(ironTeamBreach(o, r.team)).toEqual([]);
    expect(r.why?.mismatch).toBe(false);
    expect(r.why?.plain ?? '').not.toMatch(/看到|看得到|[%％]|機率/);
    const n = rename(o);
    expect(seen(n, act(n, TABLES.bot).team)).toBe(false);
  }, SLOW);

  it('第 1、2 局非強制的提議（跟忠臣一樣的掩護）、忠臣、沒帶看得到的紅：不動', () => {
    const o = obs();
    const a: AgentAction = { type: 'team_select', teamIds: ids('45890') };
    expect(merlinCleanSwap(TABLES.bot, o, a)).not.toBe(a);
    expect(merlinCleanSwap(TABLES.bot, { ...o, currentRound: 2, failCount: 1 }, a)).toBe(a);
    expect(merlinCleanSwap(TABLES.bot, merlinSeatLoyalObs(o), a)).toBe(a);
    const clean: AgentAction = { type: 'team_select', teamIds: ids('14590') };
    expect(merlinCleanSwap(TABLES.bot, o, clean)).toBe(clean);
  });
});
