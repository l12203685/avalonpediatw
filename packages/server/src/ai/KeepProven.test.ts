/**
 * 紅方兩勝時，自己證明一定會過的隊不能在後面的步驟弄丟（`keepProvenTeam`，KeepProven.ts；百科 wiki-207）。
 * 局面是真人牌譜（只有座位；0 = 10 號位），走騎士在房間裡的整條路徑，三張桌都跑。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { surelyPasses } from './IronGate';
import { dropsProven, keepProvenSwap } from './KeepProven';
import { seatId, seatOfId } from './benchmark/replayObservation';
import { withSeededRandom } from './benchmark/agreement';
import { checkDecision } from './invariants/checks';
import { Ledger } from './invariants/ledger';
import { setGatedThumb83InvariantTuning } from './Round83';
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

const G253 = { roles: '387210', record: '378 1+, 269 7+, 345, 347, 135, ooo, 3670, 6790, 1345 8+, 2349, 5670, ooox, 0>5 o, 1578, 1235, 2345, 2345, 2345, ooxx, 5>8 x, 15679 5- 20+, ooooo, 8>9 o, 15790 10- 2+, 15790 10-, 15790 10-', seat: '0' };
/** 名字、局面、證明一定會過的隊（只有一支）、改名字也跑。 */
const SPOTS: { id: string; roles: string; record: string; seat: string; proven: string; renamed?: true }[] = [
  { id: '1225 梅林 4，5-2', roles: '839064', record: '169, 234 3-, 234 4-, 146, 234, ooo, 2456 5- 70+, 2345 24- 70+, 7890 790-, 2349 17+, oooo, 0>2 x, 3680 36-, 2349 1567+, ooox, 2>6 o, 23469 9- 1578+, oooxx, 6>7 o, 13457 13457- 0+', seat: '4', proven: '14567', renamed: true },
  { id: '253 梅林 0，5-4', ...G253, proven: '14590' },
  { id: '52 梅林 9，5-3', roles: '301569', record: '189 2+, 279, 380, 459 2+, 589, ooo, 2589 6+, 1589 37+, ooxx, 0>6 o, 2680, 2469, 4690, 1260, 2690, ooox, 6>7 o, 23678, 24679, 45670 47-, 26790 4+, ooooo, 7>9 o, 24679 2479-, 24679 2479-', seat: '9', proven: '24679', renamed: true },
  { id: '673 梅林 0，5-4', roles: '136720', record: '178, 125, 370, 346, 450, ooo, 4560, 4570, 2458, 3490 0-, 4560, ooox, 0>7 x, 1468 6-, 1260 60-, 3469 6-, 3468 36- 1+, 3456, oooo, 7>6 o, 34569 1+, oooxx, 6>5 o, 25678 2-, 12568 26-, 15890 50-', seat: '0', proven: '25890' },
  { id: '2174 梅林 7，5-5 強制局', roles: '604517', record: '120 1-, 257, 349, 489 8-, 459, oxx, 1267, 2378 5+, 1678, 1789 1-, 1680, oooo, 0>5 x, 1680 249+, oooo, 5>7, 12680 3479+, oooxx, 7>1 o, 12378 18- 5+, 12346 1236-, 12378 18- 5+, 13678 37-', seat: '7', proven: '12378' },
  { id: '1331 梅林 3，5-4', roles: '284563', record: '125, 679 2+, 123 5+, 490 23+, 125, ooo, 4690, 1257, 1289, 4790 7- 35+, 1270, ooox, 0>4 x, 1235 3-, 1257 7-, 3790 70-, 1678 8- 4+, 1578, ooxx, 4>9 o, 16890 9-, 13679 169-, 12369 369- 8+, 13679 48+, ooooo, 9>6 o, 36790 7-, 13679 6- 5+, 36790 36790- 2+', seat: '3', proven: '13679', renamed: true },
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

  it('關著（0）：253（一把尺也關著時）、練習房的 52，梅林會換成沒有證明的隊', () => {
    const obs = spot(G253.roles, G253.record, G253.seat);
    expect(surelyPasses(obs, act(obs, { ...TABLES.bot, keepProvenTeam: 0, ironRuler: 0, merlinLoyalBase: 55 }).team)).toBe(false);
    const s = SPOTS[2];
    const o52 = spot(s.roles, s.record, s.seat);
    expect(surelyPasses(o52, act(o52, { ...TABLES.practice, keepProvenTeam: 0 }).team)).toBe(false);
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

  // 真人牌譜 1643，3-5：藍方 2:0 的強制局，梅林 5 自己確定 5689 全好。
  const G1643 = { roles: '230745', record: '127, 240 3+, 467 4- 3+, 469, 456, ooo, 4560, 4567, 4568, 4569, 4560, oooo, 0>4 x, 1570, 2570, 3560 60-, 4569 3+', seat: '5' };
  it('2：藍方 2:0 的強制局，梅林派確定全好的隊；一般提議、關著不動', () => {
    const obs = spot(G1643.roles, G1643.record, G1643.seat);
    expect(obs.failCount).toBe(4);
    for (const t of NAMES) {
      const r = act(obs, TABLES[t]);
      expect(surelyPasses(obs, r.team), t).toBe(true);
      expect(r.why?.mismatch, t).toBe(false);
      expect(r.why?.plain ?? '', t).not.toMatch(/[%％]|機率|看到|看得到|證明|自己確定|全是好人|一定會過|紅方已經兩勝/);
    }
    const bad = ids('1560');
    expect(keepProvenSwap(TABLES.bot, obs, bad, () => null)).not.toBeNull();
    expect(keepProvenSwap({ ...TABLES.bot, keepProvenTeam: 1 }, obs, bad, () => null)).toBeNull();
    expect(keepProvenSwap(TABLES.bot, { ...obs, failCount: 3 }, bad, () => null)).toBeNull();
    expect(keepProvenSwap(TABLES.bot, obs, ids('5689'), () => bad)).toBeNull();
    expect(dropsProven(TABLES.bot, obs, ids('5689'), bad)).toBe(true);
  }, SLOW);

  // 真人牌譜的 1:1 第 3 局強制局：派了就出，梅林手上有確定全好的隊。
  it.each([
    ['130295', '5', '167, 269, 348, 345, 457, ooo, 4567 1+, 1457, 4578, 4579, 4570, ooox, 0>6 o, 1567, 2567 5-, 3567 5-, 3456'],
    ['971302', '2', '178, 680 24+, 347, 460 2+, 157, ooo, 1567, 1357 46+, ooox, 0>1 x, 2580, 1579, 3560 5-, 1789 8- 4+'],
    ['380265', '5', '135, 247, 378, 450, 156, ooo, 1560, 1567 6-, 1890 10-, 1569, 1560, ooox, 0>4 o, 1569, 1256 1-, 1348 18-, 1456'],
  ])('4（預設關）：1:1 的強制局 %s，梅林派確定全好的隊；預設、一般提議、別的角色不動', (roles, seat, record) => {
    const obs = spot(roles, record, seat);
    expect([obs.failCount, obs.currentRound]).toEqual([4, 3]);
    for (const t of NAMES) {
      const on = { ...TABLES[t], keepProvenTeam: 7 };
      const r = act(obs, on);
      expect(surelyPasses(obs, r.team), t).toBe(true);
      expect(r.why?.mismatch, t).toBe(false);
      expect(r.why?.plain ?? '', t).toContain('這是強制局');
      expect(r.why?.plain ?? '', t).not.toMatch(/[%％]|機率|看到|看得到|證明|自己確定|全是好人|一定會過|兩勝/);
      const off = act(obs, TABLES[t]).team;
      expect(surelyPasses(obs, off), t).toBe(false);
      expect(keepProvenSwap(on, { ...obs, failCount: 3 }, off, () => null)).toBeNull();
      expect(keepProvenSwap(on, { ...obs, myRole: 'loyal', knownEvils: [] }, off, () => null)).toBeNull();
      // 有好幾支：忠臣會派的那支先，不然挑重疊最多的。
      const proven = all(obs, 4).filter((x) => surelyPasses(obs, x));
      for (const p of proven) expect(keepProvenSwap(on, obs, off, () => p)).toEqual(p);
      const to = keepProvenSwap(on, obs, off, () => off)!;
      const same = (x: readonly string[]): number => x.filter((id) => off.includes(id)).length;
      expect(same(to)).toBe(Math.max(...proven.map(same)));
    }
  }, SLOW);

  it('開關 0–7', () => {
    expect([DEFAULT_AGENT_TUNING.keepProvenTeam, LEGACY_AGENT_TUNING.keepProvenTeam]).toEqual([3, 0]);
    expect(parseTuningFlag('keepProvenTeam=1')).toEqual({ keepProvenTeam: 1 });
    for (const bad of ['8', '-1', 'x']) expect(() => parseTuningFlag(`keepProvenTeam=${bad}`)).toThrow();
  });
});

describe('第 4 局（要兩張失敗）：梅林換過去的隊守 INV-M1', () => {
  // 證明最多一個紅的隊有很多支，有些帶著他看得到的紅。
  const SPOT = (): PlayerObservation => spot('318769', '147, 259, 389, 470, 459, ooo, 1670, 2790, 4589, 4589 3+, 1670, ooxx, 0>5 o, 1459, 4590 0- 2+, 3459, 3459, 4589, ooox, 5>4 o, 25690 250-, 25790 50-, 25890 20-', '9');
  const breaks = (o: PlayerObservation, t: readonly string[], tuning: AgentTuning): number => {
    setGatedThumb83InvariantTuning(tuning);
    const L = new Ledger();
    checkDecision({ kind: 'team_select', obs: o, action: { type: 'team_select', teamIds: [...t] } }, L);
    setGatedThumb83InvariantTuning(null);
    return L.tallies.get('INV-M1')?.violations ?? 0;
  };

  it('不管手上是哪一支、忠臣會派哪一支，換過去的都不違反', () => {
    const o = SPOT();
    const seat = o.allPlayerIds.filter((x) => x !== o.myPlayerId);
    const go = (rest: string[], n: number): string[][] => (n === 0 ? [[]] : rest.flatMap((x, i) => go(rest.slice(i + 1), n - 1).map((r) => [x, ...r])));
    const all = go(seat, 4).map((t) => [o.myPlayerId, ...t]);
    for (const [n, tuning] of Object.entries(TABLES)) {
      const risky = all.filter((t) => surelyPasses(o, t) && breaks(o, t, tuning) > 0);
      expect(risky.length, n).toBeGreaterThan(0);
      let swapped = 0;
      for (const t of all.filter((x) => !surelyPasses(o, x))) {
        for (const loyal of [null, risky[0]]) {
          const to = keepProvenSwap(tuning, o, t, () => loyal);
          if (!to) continue;
          swapped++;
          expect(surelyPasses(o, to), n).toBe(true);
          expect(breaks(o, to, tuning), `${n} ${digits(to)}`).toBe(0);
        }
      }
      expect(swapped, n).toBeGreaterThan(0);
    }
  }, SLOW);
});
