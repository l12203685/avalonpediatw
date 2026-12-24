/**
 * 區間判斷法的新分岔點（`loyalInterval` 位元 4／8／16／32／64、`percivalFlowLead` 位元 64；#678，LOYAL_VIEW.md §22）。
 * 局面都是百科影片、牌譜的例子（只有座位；0 = 10 號位），走騎士在房間裡的整條路徑（HeuristicAgent.act），三張桌、預設參數都跑。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { branchGroups, cleanUnderLikely, intervalPick, type IntervalCandidate } from './belief/intervalView';
import { seatId, seatOfId } from './benchmark/replayObservation';
import { withSeededRandom } from './benchmark/agreement';
import { replayRule } from './explain';
import { HeuristicAgent } from './HeuristicAgent';
import { overridesForTable } from './humanProfile';
import { justSucceededTeam, loyalIntervalPick, loyalIntervalSwap, loyalIntervalSwapPlain } from './LoyalInterval';
import { answerScenario, buildScenario, observationOf, seatChar, type BuiltScenario, type ScenarioFixture } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

const SLOW = 180_000;
const TABLES: Record<string, AgentTuning> = {
  bot: DEFAULT_AGENT_TUNING,
  human: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman') },
  practice: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) },
};
const NAMES = Object.keys(TABLES);
const spot = (roles: string, record: string, seat: string): BuiltScenario => buildScenario({
  id: 'iv', cls: 'iv', title: '', source: '', roles, record: record.split(',').map((x) => x.trim()), ask: { kind: 'team', seat }, expect: [],
} as ScenarioFixture);
const digits = (team: readonly string[]): string => team.map(seatOfId).sort((a, b) => a - b).map(seatChar).join('');
const ids = (team: string): string[] => [...team].map((c) => seatId(c === '0' ? 10 : Number(c)));
const sent = (b: BuiltScenario, table: string, over: Partial<AgentTuning> = {}): string =>
  [...answerScenario(b, { ...TABLES[table], ...over }, '').team!].sort((a, b2) => a - b2).map(seatChar).join('');
const obsOf = (b: BuiltScenario): PlayerObservation => { const o = observationOf(b); return { ...o, seatTeam: o.myTeam }; };
/** 同一局、座位換名字（名字不影響決定）。 */
const rename = (o: PlayerObservation, to: (id: string) => string): PlayerObservation => {
  const m = new Map(o.allPlayerIds.map((id) => [id, to(id)]));
  const go = (x: unknown): unknown => {
    if (typeof x === 'string') return m.get(x) ?? x;
    if (Array.isArray(x)) return x.map(go);
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [m.get(k) ?? k, go(v)]));
    return x;
  };
  return go(o) as PlayerObservation;
};

const V03 = '1236, 1237, 0128, 0129, 0123, oooo, 0>1 o, 1234, 1239, 2349, 1246';
interface Spot { id: string; roles: string; record: string; seat: string; ok: (t: string) => boolean }
const SPOTS: Spot[] = [
  // wiki-57〈無奈區間〉：0 家湖說 4 家壞人，兩個裡一定有一個、分不出是誰：1、2、7 加 3、6、8 裡一個，不帶 0（舊的派 1270）。
  { id: 'W57 忠臣 1，3-1', roles: '459327', record: '158 8- 0+, 234 8+, 369, 147, 159, oxx, 3690, 1478, 3489, 3469 8+, 3680, ooox, 0>4 x', seat: '1', ok: (t) => ['1237', '1267', '1278'].includes(t) },
  // 百科回合：開紅的 236 不照帶，2、6 都不在隊上，也不是 1234。
  { id: 'W18 忠臣 3，2-1', roles: '245078', record: '236 1+, 236 190+, oox', seat: '3', ok: (t) => !/[26]/.test(t) },
  // 紅藍紅進第 4 局：不直接沿用第 2 局開藍的 2350（wiki-207）。
  { id: 'VB6 忠臣 4，4-1', roles: '396815', record: '147, 268, 369, 489, 350, ooo, 1467, 2578, 3689, 1490, 2350, oooo, 0>2 o, 1468, 2570, 2350 17+, ooox, 2>7 o', seat: '4', ok: (t) => t === '24570' },
  { id: 'T15c 忠臣 8，2-3', roles: '642315', record: '126, 237, 348, 459, 567, oox, 1268, 1247', seat: '8', ok: (t) => t.includes('8') && !['1268', '1247', '5678'].includes(t) },
  { id: 'T3b 忠臣 0，強制局', roles: '518764', record: '123, 234, 345, 456, 158, oxx, 2567, 3578, 2468, 2469', seat: '0', ok: (t) => t.includes('0') && !/[158]/.test(t) },
  { id: 'V03a 忠臣 5，強制局（1-5 兩張失敗）', roles: '784963', record: `136, 247, 390, 469, 578, oxx, ${V03}`, seat: '5', ok: (t) => ['1350', '1250'].includes(t) },
  { id: 'V03b 忠臣 5，強制局（1-5 一張失敗）', roles: '784963', record: `136, 247, 390, 469, 578, oox, ${V03}`, seat: '5', ok: (t) => ['1350', '1250'].includes(t) },
  { id: '3-1 忠臣 1，湖過', roles: '407926', record: '147, 258, 369, 470, 345, ooo, 3456, 3457, 3458, 3459, 3450, ooxx, 0>1 o', seat: '1', ok: (t) => !t.includes('0') || !/[345]/.test(t) },
  // 第 1 局回應前面的隊長：不照抄，也不整隊反過來。
  { id: 'T26a 忠臣 2，1-2', roles: '890651', record: '147', seat: '2', ok: (t) => t.includes('2') && /[147]/.test(t) },
  { id: 'A5 忠臣 2，1-2', roles: '790651', record: '568', seat: '2', ok: (t) => t.includes('2') && /[1568]/.test(t) },
  // 站長的答案不動：Spot 3 忠臣 1256、派西 1235；Spot 2 派西 579。
  { id: 'Spot 3 忠臣 5', roles: '764983', record: '126 0+, 249, 135 8+, 378 149+, oox', seat: '5', ok: (t) => t === '1256' },
  { id: 'Spot 3 派西 5', roles: '764953', record: '126 0+, 249, 135 8+, 378 149+, oox', seat: '5', ok: (t) => t === '1235' },
  { id: 'Spot 2 派西 5', roles: '764953', record: '137, 249, 359, 479', seat: '5', ok: (t) => t === '579' },
];

describe('百科與牌譜的局面（預設、三張桌、整條路徑）', () => {
  it.each(SPOTS.flatMap((s) => NAMES.map((t) => [s.id, t, s] as const)))('%s（%s 桌）', (_, t, s) => {
    const team = sent(spot(s.roles, s.record, s.seat), t);
    expect(s.ok(team), team).toBe(true);
  }, SLOW);

  it('名字換掉：這一步挑的隊一樣，整條路徑派的隊還是對的', () => {
    for (const s of SPOTS) {
      const o = observationOf(spot(s.roles, s.record, s.seat));
      const to = (id: string): string => `玩家${(seatOfId(id) * 7) % 11}`;
      const back = new Map(o.allPlayerIds.map((id) => [to(id), id]));
      const x = rename(o, to);
      // `ownView`（第 1 局每個人固定的一點私人看法）照名字給，關掉才比得出來。
      const T = { ...TABLES.bot, ownView: 0 };
      const team = withSeededRandom('n', () => (new HeuristicAgent(x.myPlayerId, undefined, undefined, T).act(x) as { teamIds: string[] }).teamIds);
      const got = digits(team.map((n) => back.get(n)!));
      expect(s.ok(got), `${s.id} ${got}`).toBe(true);
      if (o.myRole !== 'loyal') continue;
      const seat = { ...o, seatTeam: o.myTeam };
      expect(loyalIntervalPick(T, rename(seat, to))?.team.map((n) => back.get(n)!), s.id).toEqual(loyalIntervalPick(T, seat)?.team);
    }
  }, SLOW);
});

describe('每條路剛好四個壞人；送出的隊在最說得通的幾組四壞裡有一組整隊全好', () => {
  it.each(NAMES)('%s 桌', (t) => {
    const T = TABLES[t];
    const kinds = new Set<string>();
    for (const s of SPOTS) {
      const o = obsOf(spot(s.roles, s.record, s.seat));
      if (o.myRole !== 'loyal') continue;
      const p = loyalIntervalPick(T, o);
      if (!p) continue;
      kinds.add(p.view.primary!.group.kind);
      for (const side of ['low', 'high'] as const) {
        const b = p.view.branchReds(side);
        expect(b.reds.length, s.id).toBe(4);
        expect(b.reds).not.toContain(o.myPlayerId);
        expect(b.parts.reduce((n, x) => n + x.reds, 0), s.id).toBe(4);
        for (const x of b.parts) expect(x.min).toBeLessThanOrEqual(x.max);
      }
      const post = bayesWorlds(o, bayesOptionsOf(T));
      const reds = cleanUnderLikely(post, o.allPlayerIds, ids(sent(spot(s.roles, s.record, s.seat), t)));
      if (reds) expect(reds.length).toBe(4);
    }
    // 真的用到新的分岔點。
    expect([...kinds].some((k) => ['mission', 'lake', 'leader'].includes(k)), [...kinds].join()).toBe(true);
  }, SLOW);
});

describe('分岔點', () => {
  it('湖、最近一支乾淨的隊都是分岔點；第 1 局只看前面的隊長；強制局記成全部贊成的票不當成支持', () => {
    const all = { anchors: true, leaders: true, sources: true };
    const r3 = obsOf(spot('407926', '147, 258, 369, 470, 345, ooo, 3456, 3457, 3458, 3459, 3450, ooxx, 0>1 o', '1'));
    const g = branchGroups(r3, all);
    expect(g.filter((x) => x.kind === 'lake').map((x) => digits(x.members))).toEqual(['0']);
    expect(g.filter((x) => x.kind === 'mission').map((x) => digits(x.members))).toEqual(['345']);
    // 失敗的 3450 是第 5 次（強制局）：沒有投票，不能說 1 家跟著誰派。
    expect(g.filter((x) => x.kind === 'source')).toEqual([]);
    const r1 = obsOf(spot('407926', '147, 258', '3'));
    expect(branchGroups(r1, all).map((x) => `${x.kind}${digits(x.members)}`)).toEqual(['leader1', 'leader2']);
    expect(branchGroups(r1, {})).toEqual([]);
  });

  const cand = (d: string, lo: number, hi: number): IntervalCandidate => ({ team: ids(d), byPath: [lo, hi] });
  const pick = (low: number, k: number, pool: IntervalCandidate[], opts = {}) => intervalPick(
    { spectrum: null, primary: { group: { members: ids('1'), k }, low: { weight: low }, high: { weight: 1 - low } } } as never, pool, (a, b) => digits(a.team) < digits(b.team), { ownTeams: true, ...opts })!;
  it('兩條路差不多：只挑兩條路自己的隊裡明顯比較穩的，不拼第三支；差不多穩就照比較重的那條路', () => {
    const pool = [cand('123', 0.5, 0), cand('456', 0, 0.9), cand('124', 0.45, 0.45)];
    expect(digits(pick(0.52, 1, pool).pick.team)).toBe('456');
    expect(digits(pick(0.52, 1, [cand('123', 0.5, 0), cand('456', 0, 0.55), pool[2]]).pick.team)).toBe('123');
  });
  it('一條路比較可能就照它走到底；分岔點是身分、另一支隊穩得多時例外；輸不起的局只看哪一支比較穩', () => {
    const pool = [cand('123', 0.3, 0), cand('456', 0, 0.9)];
    expect(digits(pick(0.6, 1, pool).pick.team)).toBe('123');
    expect(pick(0.6, 0, pool)).toMatchObject({ because: 'far', pick: { team: ids('456') } });
    expect(digits(pick(0.6, 0, [cand('123', 0.6, 0), cand('456', 0, 0.95)]).pick.team)).toBe('123');
    expect(pick(0.6, 1, [cand('123', 0.6, 0), cand('456', 0, 0.95)], { late: true })).toMatchObject({ because: 'late', pick: { team: ids('456') } });
  });
});

describe('第 1 局', () => {
  it('不照抄前面隊長的隊、也不整隊反過來：原本的隊是這兩種、而回應他的隊差不多穩時換掉', () => {
    const o = obsOf(spot('890651', '147', '2'));
    for (const t of NAMES) {
      const s = loyalIntervalSwap(TABLES[t], o, ids('235'))!;
      expect(s.why).toBe('path');
      expect(digits(s.team)).toMatch(/[147]/);
      expect(digits(s.team)).not.toBe('147');
    }
  });
});

describe('站長 11/03：剛成功的隊（或加上自己）不拆', () => {
  it.each(NAMES)('%s 桌', (t) => {
    const o = obsOf(spot('501832', '157, 216, 316, 469, 578, ooo', '6'));
    expect(justSucceededTeam(TABLES[t], o, ids('5678'))).toBe(true);
    expect(loyalIntervalSwap(TABLES[t], o, ids('5678'))).toBeNull();
    expect(digits(loyalIntervalPick(TABLES[t], o)!.team)).toBe('5678');
  });
});

describe('「為什麼」', () => {
  it('這一步換了隊時，重播同一隊、理由是真的換掉它的那一條，不寫機率', () => {
    let seen = 0;
    for (const s of SPOTS) for (const t of NAMES) {
      const b = spot(s.roles, s.record, s.seat);
      const o = obsOf(b);
      if (o.myRole !== 'loyal') continue;
      const agent = new HeuristicAgent(o.myPlayerId, undefined, undefined, TABLES[t]);
      const real = withSeededRandom(`why${s.id}`, () => agent.act(o));
      const why = withSeededRandom(`why${s.id}`, () => replayRule(o, agent, real, { forwardActive: true }));
      if (!why || !/loyalInterval/.test(why.rule)) continue;
      seen++;
      expect(why.mismatch, `${s.id} ${t}`).toBe(false);
      expect(why.plain).toMatch(/區間|四個壞人/);
      expect(why.plain).not.toMatch(/%|機率|機會|幾成|姆指|我|還是是/);
    }
    expect(seen).toBeGreaterThan(0);
  }, SLOW);

  it('四壞檢查換的隊：寫哪一隊每一組都帶到壞人、換上的隊在哪一組整隊全好', () => {
    const o = obsOf(spot('501832', '157, 216, 316, 469, 578, ooo', '6'));
    const plain = loyalIntervalSwapPlain(o, { why: 'four', from: ids('1236'), team: ids('5678'), reds: ids('1234') });
    expect(plain).toContain('1、2、3、6家');
    expect(plain).toContain('四個壞人是1、2、3、4家時，5、6、7、8家整隊全好');
  });
});

it('參數：預設 127；關掉新位元 = 3', () => {
  expect(DEFAULT_AGENT_TUNING.loyalInterval).toBe(127);
  expect(DEFAULT_AGENT_TUNING.percivalFlowLead).toBe(127);
  expect(parseTuningFlag('loyalInterval=3')).toEqual({ loyalInterval: 3 });
  expect(() => parseTuningFlag('loyalInterval=128')).toThrow();
});
