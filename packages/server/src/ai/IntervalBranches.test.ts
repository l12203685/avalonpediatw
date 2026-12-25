/**
 * 區間判斷法的新分岔點（`loyalInterval` 位元 4／8／16／32／64、`percivalFlowLead` 位元 64；#678，LOYAL_VIEW.md §23）。
 * 局面都是百科影片、牌譜的例子（只有座位；0 = 10 號位），走騎士在房間裡的整條路徑（HeuristicAgent.act），三張桌、預設參數都跑。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { branchGroups, cleanUnderLikely, INTERVAL_PATH, intervalPick, type IntervalCandidate } from './belief/intervalView';
import { seatId, seatOfId } from './benchmark/replayObservation';
import { withSeededRandom } from './benchmark/agreement';
import { explainSnapshot, explainTeamProposal, replayRule } from './explain';
import { HeuristicAgent } from './HeuristicAgent';
import { overridesForTable } from './humanProfile';
import { intervalOverallClean, justSucceededTeam, LOYAL_INTERVAL_PAIR, loyalIntervalPick, loyalIntervalPlain, loyalIntervalSwap, loyalIntervalSwapPlain, teamsWithMe } from './LoyalInterval';
import { answerScenario, buildScenario, observationOf, seatChar, type BuiltScenario, type ScenarioFixture } from './scenarios/scenarioSuite';
import { percivalFlowPick, percivalFlowPlain, percivalIntervalLeaves } from './PercivalFlowLead';
import { respondSet } from './RespondLead';
import { selfCheckSwap } from './SelfCheck';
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
const R4C = '148, 246, 369, 460, 156, ooo, 1256, 1567, 1568, 1569, 1560, ooox, 0>4 x, 1369, 2368, 1359, 3459, 5680, oooo';
const R5A = '134, 246 1+, 380, 234, 245, ooo, 2456 89+, oooo, 0>6 x, 4570 168+ 4-, ooxx, 6>5 o, 24568 9+, ooxxx, 5>9 o';
const T2 = '138, 120 8+, 369, 456, 356, oxx, 4680 4-, 1270, 2480, 1790, 1270, ooox, 0>2 o, 1248 5+ 2-, 2480, 2347 9+ 4-';
const T3 = '179, 234, 340, 246, 458, oox, 2469, 1479, 6890, 2469, 2460, ooox, 0>4 o, 1470, 1247, 3470 47-';
interface Spot { id: string; roles: string; record: string; seat: string; ok: (t: string) => boolean }
const SPOTS: Spot[] = [
  // wiki-57〈無奈區間〉：0 家湖說 4 家壞人，兩個裡一定有一個、分不出是誰：1、2、7 加 3、6、8 裡一個，不帶 0（舊的派 1270）。
  { id: 'W57 忠臣 1，3-1', roles: '459327', record: '158 8- 0+, 234 8+, 369, 147, 159, oxx, 3690, 1478, 3489, 3469 8+, 3680, ooox, 0>4 x', seat: '1', ok: (t) => ['1237', '1267', '1278'].includes(t) },
  // 同一種局面，135 有人藏；0、3 分不出：兩個都不帶（機器人桌讀 0、3 一樣可疑，135 帶兩個也一樣穩）。1457 比帶 0 的 1570 少超過 15%，改在夠穩的隊裡挑到 1567。
  { id: 'W57b 忠臣 1，3-1', roles: '306894', record: '137, 246, 389, 470, 135, ooo, 1356, 1357, 1358, 1359, 1350, ooox, 0>3 x', seat: '1', ok: (t) => ['1457', '1567', '1359'].includes(t) },
  // 湖說壞人，可是任務已經讀得出是誰：讀成好人的 0 家照帶，不換成比較不穩的隊。
  { id: 'R4c 忠臣 6，4-1', roles: '149728', record: R4C, seat: '6', ok: (t) => t === '56780' },
  { id: 'R5a 忠臣 9，5-1', roles: '765213', record: R5A, seat: '9', ok: (t) => t === '13490' },
  // 紅方兩勝：換上的隊沒有比較穩就不換。
  { id: 'T2 忠臣 4，3-4', roles: '568013', record: T2, seat: '4', ok: (t) => t === '2480' },
  { id: 'T3 忠臣 4，3-4', roles: '135026', record: T3, seat: '4', ok: (t) => ['1247', '1470'].includes(t) },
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
        // 派某一隊的理由列的放法：隊上沒有壞人。
        expect(p.view.branchReds(side, p.team).reds.filter((id) => p.team.includes(id)), s.id).toEqual([]);
      }
      const post = bayesWorlds(o, bayesOptionsOf(T));
      expect(cleanUnderLikely(post, o.allPlayerIds, ids(sent(spot(s.roles, s.record, s.seat), t))), s.id).not.toBeNull();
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
  it('兩條路差不多：光譜、公開紀錄也不換成第三支', () => {
    const pool = [cand('123', 0.5, 0.1), cand('456', 0.1, 0.5), cand('124', 0.5, 0.1)];
    const support = (t: readonly string[]): number => (digits(t) === '124' ? 1 : 0);
    expect(digits(pick(0.52, 1, pool, { support }).pick.team)).toBe('123');
    expect(digits(pick(0.52, 1, pool, { support, ownTeams: false }).pick.team)).toBe('124');
    expect(digits(pick(0.6, 1, pool, { support }).pick.team)).toBe('124');
  });
  it('兩條路差不多：忠臣、派西挑的都是兩條路自己的隊（真人局面，三張桌）', () => {
    let seen = 0;
    for (const t of NAMES) {
      for (const s of [...SPOTS.filter((x) => obsOf(spot(x.roles, x.record, x.seat)).myRole === 'loyal'), { roles: '381620', record: '178, 249, 368, 470, 157, oox, 1368, 4780 4-, 2380 20-', seat: '9' }]) {
        const p = loyalIntervalPick(TABLES[t], obsOf(spot(s.roles, s.record, s.seat)));
        if (!p?.even) continue;
        seen++;
        expect(p.result.proposals.map((x) => x && digits(x.team)), s.record).toContain(digits(p.team));
      }
      const iv = percivalFlowPick(TABLES[t], obsOf(spot('150964', '148, 256, 380, 468, 456, oox', '6')))?.interval;
      const P = iv?.views[iv.committed]?.primary;
      if (!iv || !P || Math.max(P.low.weight, P.high.weight) >= INTERVAL_PATH) continue;
      seen++;
      expect(iv.result.proposals.map((x) => x && digits(x.team))).toContain(digits(iv.result.pick.team));
    }
    expect(seen).toBeGreaterThan(3);
  }, SLOW);
  it('一條路比較可能就照它走到底；分岔點是身分、另一支隊穩得多時例外；輸不起的局只看哪一支比較穩', () => {
    const pool = [cand('123', 0.3, 0), cand('456', 0, 0.9)];
    expect(digits(pick(0.6, 1, pool).pick.team)).toBe('123');
    expect(pick(0.6, 0, pool)).toMatchObject({ because: 'far', pick: { team: ids('456') } });
    expect(digits(pick(0.6, 0, [cand('123', 0.6, 0), cand('456', 0, 0.95)]).pick.team)).toBe('123');
    expect(pick(0.6, 1, [cand('123', 0.6, 0), cand('456', 0, 0.95)], { late: true })).toMatchObject({ because: 'late', pick: { team: ids('456') } });
  });
});

describe('湖說壞人的一對', () => {
  it.each(NAMES)('%s 桌：兩個人一樣可疑才算分不出、才寫「分不出是誰」', (t) => {
    const at = (roles: string, record: string, seat: string) => { const o = obsOf(spot(roles, record, seat)); return { o, p: loyalIntervalPick(TABLES[t], o)! }; };
    const w57 = SPOTS[0];
    const same = at(w57.roles, w57.record, w57.seat);
    expect(same.p.pairs.map(digits)).toEqual(['40']);
    expect(loyalIntervalSwapPlain(same.o, { why: 'path', team: same.p.team, pick: same.p })).toContain('4、0家一定有一個壞人、分不出是誰');
    for (const [roles, record, seat] of [['149728', R4C, '6'], ['765213', R5A, '9']]) {
      const { o, p } = at(roles, record, seat);
      expect(p.pairs).toEqual([]);
      expect(loyalIntervalSwapPlain(o, { why: 'path', team: p.team, pick: p })).not.toContain('分不出是誰');
    }
    expect(LOYAL_INTERVAL_PAIR).toBeLessThan(0.3);
  });
});

describe('輸不起的局', () => {
  it.each(NAMES)('%s 桌：不管原本是哪一隊，換上的都不會比較不穩（分不出的一對最多讓百分之二）', (t) => {
    let swapped = 0;
    for (const s of SPOTS) {
      const o = obsOf(spot(s.roles, s.record, s.seat));
      if (o.myRole !== 'loyal') continue;
      const p = loyalIntervalPick(TABLES[t], o);
      if (!p?.late) continue;
      for (const c of teamsWithMe(TABLES[t], o, p.team.length)) {
        const x = loyalIntervalSwap(TABLES[t], o, c);
        if (x?.why !== 'path') continue;
        swapped++;
        const was = intervalOverallClean(x.pick.view, c);
        expect(intervalOverallClean(x.pick.view, x.team), `${s.id} ${digits(c)}`).toBeGreaterThanOrEqual(was * (x.pick.barred(c) ? 0.98 : 1) - 1e-9);
      }
    }
    expect(swapped).toBeGreaterThan(0);
  }, SLOW);
});

describe('第 1 局', () => {
  // 全場第一次派隊的 `ownView` 是當下抽的：說明要讀當時那一份，不能自己重新抽。
  it.each(NAMES)('%s 桌：1-1 沒有換過隊就不說被別的規則換掉', (t) => {
    const o = obsOf(spot('907865', '149', '2'));
    const first: PlayerObservation = { ...o, voteHistory: [], failCount: 0 };
    delete (first as { seatTeam?: unknown }).seatTeam;
    for (let i = 0; i < 80; i++) {
      const now = { ...first };
      const agent = new HeuristicAgent(now.myPlayerId, undefined, undefined, TABLES[t]);
      const real = withSeededRandom(`first${i}`, () => agent.act(now)) as { teamIds: string[] };
      for (const x of [now, explainSnapshot(now, agent)!]) expect(explainTeamProposal(x, real.teamIds, agent).plain?.choice ?? '', String(i)).not.toContain('另一條規則換掉');
    }
  }, SLOW);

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

/** 測試自己重算：一隊沒有壞人的份量，`on` = 只看哪些紅方組合。 */
const cleanOf = (T: AgentTuning, o: PlayerObservation) => {
  const post = bayesWorlds(o, bayesOptionsOf(T));
  const worlds = post.worlds.map((w, i) => ({ reds: o.allPlayerIds.filter((id) => (w & post.bitOf(id)) !== 0), p: post.wts[i] }));
  const share = (team: readonly string[], on: (reds: string[]) => boolean = () => true): number => {
    const all = worlds.filter((w) => on(w.reds));
    return all.filter((w) => !w.reds.some((id) => team.includes(id))).reduce((a, w) => a + w.p, 0) / all.reduce((a, w) => a + w.p, 0);
  };
  return { worlds, share };
};
const seatsIn = (text: string): string[] => text.split('、').map((c) => seatId(c === '0' ? 10 : Number(c)));
const allTeams = (o: PlayerObservation, size: number): string[][] => o.allPlayerIds.filter((id) => id !== o.myPlayerId)
  .reduce<string[][]>((acc, id) => [...acc, ...acc.filter((t) => t.length < size).map((t) => [...t, id])], [[o.myPlayerId]]).filter((t) => t.length === size);
/** 忠臣坐 `seat` 的第 1 局。 */
const r1 = (record: string, seat: string): PlayerObservation => obsOf(spot([...'1234567890'].filter((c) => c !== seat).slice(3).join(''), record, seat));
const R1: [string, string][] = [['126', '2'], ['147', '2'], ['129', '2'], ['145', '2'], ['568', '2'], ['125, 258', '3'], ['123, 125', '3'], ['167, 269', '3'], ['178, 236, 234', '4'], ['189, 248, 367', '4'], ['125, 126, 139, 149', '5'], ['157, 239, 368, 480', '5']];

describe('站長 11/03：派西的新分岔點（位元 64）也不拆剛成功的隊', () => {
  it.each([
    ['142370', '148, 258, 367, 469, 258, ooo, 2568', '7', '2578', NAMES],
    ['123460', '157, 216, 316, 469, 578, ooo', '6', '5678', ['bot']],
  ])('%s：%s，%s 家派 %s', (roles, record, seat, want, tables) => {
    const b = spot(roles, record, seat);
    const o = observationOf(b);
    expect(o.myRole).toBe('percival');
    const to = (id: string): string => `玩家${(seatOfId(id) * 7) % 11}`;
    const back = new Map(o.allPlayerIds.map((id) => [to(id), id]));
    for (const t of tables) {
      expect(sent(b, t), t).toBe(want);
      const x = rename(o, to);
      const team = withSeededRandom('p', () => (new HeuristicAgent(x.myPlayerId, undefined, undefined, TABLES[t]).act(x) as { teamIds: string[] }).teamIds);
      expect(digits(team.map((n) => back.get(n)!)), `${t} 換名字`).toBe(want);
    }
  }, SLOW);
});

// 自對戰的派西局面（只有座位）：只看「某幾家全好」那條路時，拇指換成了那條路上才安全的人，整體比較髒。
const STEADY: [string, string, string, string, string, string][] = [
  ['practice', '570931', '128, 128, 238, 140, 156, ooo, 1256, 1567, 1568, 1569, 1560, ooox, 0>2 o, 1268 2-, 1258 1-', '3', '1236', '2356'],
  ['practice', '245839', '129, 259, 123, 489, 356, ooo, 2356, 3567, 3568, 3569, 3560, ooox, 0>3 o, 1235 3-, 2356', '3', '3569', '2356'],
  ['practice', '798536', '137, 235, 357, 459, 456, ooo, 2346, 4678, 4589, 4569, 4560, ooox, 0>5 x, 1468 46-, 2467 46-', '3', '3468', '3458'],
  ['practice', '597436', '159, 279, 237, 458, 560, ooo, 1680, 5670, 5680, 5690, 5680, ooox, 0>1 o, 1670, 1260 1-', '3', '1360', '1350'],
  ['bot', '530946', '168, 289, 139, 149, 459, oox, 2689, 2789, 2689, 2689, 2360, oooo, 0>2 x, 1390, 2689 68-, 1368 9+ 1-', '4', '1468', '1480'],
  ['bot', '527013', '169, 245, 139, 458, 359, ooo, 3569, 3579, 3589, 1359, 3590, ooox, 0>3 o', '1', '1359', '1579'],
];
describe('派西的新分岔點：換上的隊在選定的世界裡沒有比較乾淨就不換（位元 128）', () => {
  it.each(STEADY)('%s 桌 %s：%s，%s 家派 %s，不換成 %s', (t, roles, record, seat, want, before) => {
    const b = spot(roles, record, seat);
    expect(sent(b, t)).toBe(want);
    expect(sent(b, t, { percivalFlowLead: 127 })).toBe(before);
    const o = observationOf(b);
    const to = (id: string): string => `玩家${(seatOfId(id) * 7) % 11}`;
    const back = new Map(o.allPlayerIds.map((id) => [to(id), id]));
    const x = rename(o, to);
    const team = withSeededRandom('p', () => (new HeuristicAgent(x.myPlayerId, undefined, undefined, TABLES[t]).act(x) as { teamIds: string[] }).teamIds);
    expect(digits(team.map((n) => back.get(n)!))).toBe(want);
  }, SLOW);

  // 站長 11/03：剛成功的隊照派。只有新分岔點那一次整隊留著時，不因為比較髒就換回去。
  it.each([
    ['214573', '169, 280, 236, 470, 569, ooo, 1569', '7', '569', { bot: '5679', human: '5679', practice: '5679' }, ['bot', 'human', 'practice']],
    ['248769', '137, 250, 235, 479, 157, ooo', '6', '157', { bot: '1567', human: '1567', practice: '1567' }, ['bot']],
    ['543176', '130, 238, 357, 248, 590, ooo, 5690', '7', '590', { bot: '5790', human: '5790', practice: '5790' }, ['bot', 'human', 'practice']],
    ['276184', '178, 279, 367, 249, 259, ooo, 2569, 2579', '8', '259', { bot: '2589', human: '2589', practice: '2589' }, ['human', 'practice']],
  ] as const)('%s：%s，派西 %s 留著剛成功的 %s', (roles, record, seat, core, want, dirtier) => {
    const b = spot(roles, record, seat);
    for (const t of NAMES) {
      const team = sent(b, t);
      expect(team, t).toBe(want[t as keyof typeof want]);
      for (const c of core) expect(team, t).toContain(c);
      const o = obsOf(b);
      const p = percivalFlowPick(TABLES[t], o)!;
      const q = percivalFlowPick({ ...TABLES[t], percivalFlowLead: 63 }, o)!;
      // 這幾張桌真的是「留著的隊照讀法比較髒」，門檻要讓開才會過。
      if ((dirtier as readonly string[]).includes(t)) expect(p.scoreOf(q.team)!.clean[p.committed!], t).toBeGreaterThan(p.scoreOf(p.team)!.clean[p.committed!]);
    }
  }, SLOW);

  it('新分岔點那一次沒有挑出區間的隊時，門檻一樣有用（真人桌、練習桌 1678，不換成 1468）', () => {
    const b = spot('134587', '178, 278, 345, 478, 580, oox, 4678, 1467', '8');
    for (const t of ['human', 'practice']) {
      const raw = percivalFlowPick({ ...TABLES[t], percivalFlowLead: 127 }, obsOf(b))!;
      expect(raw.interval?.result ?? null, t).toBeNull();
      expect(digits(raw.team), t).toBe('1468');
      expect(sent(b, t), t).toBe('1678');
    }
  }, SLOW);

  it('後面的 `selfCheck` 不把門檻換回去：沒有選的那一隊不行，剛成功的隊也不拆', () => {
    let compared = 0;
    const more = ['178, 278, 345, 478, 580, oox, 4678, 1467'].map((r) => ['', '134587', r, '8']);
    for (const t of NAMES) for (const [, roles, record, seat] of [...STEADY, ...more]) {
      const b = spot(roles, record, seat);
      const o = obsOf(b);
      const p = percivalFlowPick(TABLES[t], o)!;
      if (!p.passedOver) continue;
      compared++;
      expect(percivalIntervalLeaves(TABLES[t], o, p.team)(p.passedOver), `${t} ${roles}`).toBe(false);
      expect(selfCheckSwap(TABLES[t], o, p.team)?.to ?? p.team, `${t} ${roles}`).not.toEqual(p.passedOver);
    }
    expect(compared).toBeGreaterThan(5);
    for (const t of NAMES) for (const [roles, record, seat, core] of [
      ['214573', '169, 280, 236, 470, 569, ooo, 1569', '7', '569'], ['248769', '137, 250, 235, 479, 157, ooo', '6', '157'],
      ['543176', '130, 238, 357, 248, 590, ooo, 5690', '7', '590'], ['276184', '178, 279, 367, 249, 259, ooo, 2569, 2579', '8', '259'],
    ]) {
      const o = obsOf(spot(roles, record, seat));
      const team = percivalFlowPick(TABLES[t], o)!.team;
      const after = digits(selfCheckSwap(TABLES[t], o, team)?.to ?? team);
      for (const c of core) expect(after, `${t} ${roles}`).toContain(c);
    }
  }, SLOW);

  it('三張桌：換了隊，選定的世界裡一定比沒有新分岔點的那一隊乾淨；「最好的是」真的是那條路最乾淨的隊', () => {
    let best = 0;
    let picked = 0;
    for (const t of NAMES) for (const [, roles, record, seat] of STEADY) {
      const o = obsOf(spot(roles, record, seat));
      const p = percivalFlowPick(TABLES[t], o)!;
      const q = percivalFlowPick({ ...TABLES[t], percivalFlowLead: 63 }, o)!;
      if (p.committed === null) continue;
      expect(p.committed).toBe(q.committed);
      if (digits(p.team) !== digits(q.team)) expect(p.scoreOf(p.team)!.clean[p.committed]).toBeGreaterThan(p.scoreOf(q.team)!.clean[p.committed]);
      for (const f of [p, percivalFlowPick({ ...TABLES[t], percivalFlowLead: 127 }, o)!]) {
        const iv = f.interval;
        if (!iv?.result || iv.result.because === 'same') continue;
        const v = iv.views[f.committed!]!;
        const text = percivalFlowPlain(o, f).plain;
        const said = [...text.matchAll(/這條路(最好的是|挑的是)([\d、]+)家/g)];
        iv.result.proposals.filter((c) => c !== null).forEach((c, n) => {
          const j = iv.result!.proposals.indexOf(c);
          expect(digits(seatsIn(said[n][2]))).toBe(digits(c.team));
          const top = Math.max(...allTeams(o, c.team.length).filter((x) => f.scoreOf(x) !== null).map((x) => v.cleanIn(x)[j]));
          const isTop = v.cleanIn(c.team)[j] >= top - 1e-9;
          expect(said[n][1], text).toBe(isTop ? '最好的是' : '挑的是');
          if (isTop) best++; else picked++;
        });
      }
    }
    expect(best).toBeGreaterThan(0);
    expect(picked).toBeGreaterThan(0);
  }, SLOW);
});

describe('站長 11/03：忠臣自己就在剛成功的隊上，第 4 局多帶一個人', () => {
  const RECORDS = ['147, 258, 369, 470, 278, oox, 1234, 1235, 1236, 1356, 1356, oooo, 0>6 o, 1357, 1358, 1359, 1350, 1356, oooo, 6>2 o',
    '147, 258, 369, 470, 156, ooo, 2378, 2379, 2370, 2489, 2480, ooox, 0>6 o, 1357, 1358, 1359, 1350, 1356, oooo, 6>2 o'];
  it.each(NAMES)('%s 桌：只能換多帶的那個人；這一步自己挑回剛成功的隊時，四壞檢查也不換掉它', (t) => {
    for (const record of RECORDS) {
      const b = spot('478930', record, '6');
      const o = obsOf(b);
      expect(o.myRole).toBe('loyal');
      for (const extra of '247890') {
        const team = loyalIntervalSwap(TABLES[t], o, ids(`1356${extra}`))?.team ?? ids(`1356${extra}`);
        for (const id of ids('1356')) expect(team, extra).toContain(id);
      }
      expect(sent(b, t)).toMatch(/1.*3.*5.*6/);
    }
    const r2 = obsOf(spot('501832', '157, 216, 316, 469, 578, ooo', '6'));
    for (const c of allTeams(r2, 4)) {
      const s = loyalIntervalSwap(TABLES[t], r2, c);
      if (s?.why === 'four') expect(justSucceededTeam(TABLES[t], r2, s.from)).toBe(false);
    }
  }, SLOW);
});

describe('第 1 局不照抄的門檻看真的送出的隊', () => {
  it.each(NAMES)('%s 桌：照抄、整隊反過來的隊換掉之後，不會少超過 15%；強制局一點都不少；也不會為了照抄換掉差不多穩的隊', (t) => {
    let swapped = 0;
    for (const [record, seat] of R1) {
      const o = r1(record, seat);
      const { share } = cleanOf(TABLES[t], o);
      const said = new Set(o.voteHistory.flatMap((v) => [v.leader, ...v.team]).filter((id) => id !== o.myPlayerId));
      const shy = (x: readonly string[]): boolean => !x.some((id) => said.has(id)) || o.voteHistory.some((v) => digits(v.team) === digits(x));
      const forced = o.voteHistory.length === 4;
      const tries = allTeams(o, 3).filter((x, i) => shy(x) ? i % 3 === 0 || o.voteHistory.some((v) => digits(v.team) === digits(x)) : i % 6 === 0);
      for (const c of tries) {
        const s = loyalIntervalSwap(TABLES[t], o, c);
        if (s?.why !== 'path') continue;
        const [was, now] = [share(c), share(s.team)];
        const at = `${record} ${digits(c)} → ${digits(s.team)}`;
        if (forced) expect(now, at).toBeGreaterThanOrEqual(was - 1e-9);
        else if (shy(c)) { swapped++; expect(now, at).toBeGreaterThanOrEqual(was * 0.85 - 1e-9); }
        else if (shy(s.team)) expect(was, at).toBeLessThan(now * 0.85);
      }
    }
    expect(swapped).toBeGreaterThan(0);
  }, SLOW);
  it('125、126、139、149 之後 5 家強制局不為了不照抄換掉 125', () => {
    for (const t of NAMES) expect(loyalIntervalSwap(TABLES[t], r1('125, 126, 139, 149', '5'), ids('125')), t).toBeNull();
  }, SLOW);
});

describe('和「回應前面的隊長」（respondLead）一起開', () => {
  it.each(NAMES)('%s 桌：原本的隊回應得了上家時，這一步換上的也回應得了；四壞檢查也一樣', (t) => {
    let swapped = 0;
    const r2 = ['147, 258, 369, 470, 158, oox', '147, 258, 369, 470, 189, ooo, 1589', '125, 236, 347, 458, 257, ooo'].map((r, i) => obsOf(spot('478930', r, i === 1 ? '7' : '6')));
    for (const o of [...R1.map(([r, seat]) => r1(r, seat)), ...r2]) {
      if (o.myRole !== 'loyal') continue;
      const size = o.currentRound === 1 ? 3 : 4;
      const set = respondSet(TABLES[t], o, teamsWithMe(TABLES[t], o, size));
      if (!set) continue;
      for (const c of allTeams(o, size).filter((_, i) => i % 5 === 0)) {
        const s = set.ok(c) ? loyalIntervalSwap(TABLES[t], o, c) : null;
        if (!s) continue;
        swapped++;
        expect(set.why(s.team), `${digits(c)} → ${digits(s.team)}`).toBeNull();
      }
    }
    expect(swapped).toBeGreaterThan(0);
  }, SLOW);
});

describe('理由寫的和重算的一樣', () => {
  it.each(NAMES)('%s 桌：「這條路最好的是」真的最好；有更好的隊沒拿來挑時，寫出那一隊和原因', (t) => {
    let best = 0;
    let left = 0;
    for (const [record, seat] of R1) {
      const o = r1(record, seat);
      const { share } = cleanOf(TABLES[t], o);
      for (const c of [null, ids(record.slice(0, 3)), ...allTeams(o, 3).filter((_, i) => i % 9 === 0)]) {
        if (c && !c.includes(o.myPlayerId)) continue;
        const p = loyalIntervalPick(TABLES[t], o, c);
        if (!p || p.bold) continue;
        const text = loyalIntervalPlain(o, p);
        // 不變量要避開的人：從文字讀。
        const out = [...(/（不變量）：([^。]*)/.exec(text)?.[1] ?? '').matchAll(/([\d、]+)家(?:至少|比較可疑)/g)].flatMap((m) => seatsIn(m[1]));
        const teams = allTeams(o, 3).filter((x) => !x.some((id) => out.includes(id)));
        for (const m of text.matchAll(/(\d)家是(好人|壞人)這條路(最好的是|挑的是)([\d、]+)家(?:（([\d、]+)家更好，可是([^）]+)）)?/g)) {
          const on = (reds: string[]): boolean => reds.includes(seatsIn(m[1])[0]) === (m[2] === '壞人');
          const top = Math.max(...teams.map((x) => share(x, on)));
          const mine = share(seatsIn(m[4]), on);
          if (m[3] === '挑的是' && m[5] === undefined) { expect(mine, text).toBeLessThan(Math.max(...allTeams(o, 3).map((x) => share(x, on)))); continue; }
          if (m[3] === '最好的是') { best++; expect(mine, text).toBeGreaterThanOrEqual(top - 1e-9); continue; }
          left++;
          const x = seatsIn(m[5]);
          expect(share(x, on), text).toBeCloseTo(top, 9);
          expect(share(x, on)).toBeGreaterThan(mine);
          const by = o.voteHistory.filter((v) => digits(v.team) === digits(x)).map((v) => seatOfId(v.leader) % 10);
          if (by.length > 0) expect(m[6]).toBe(`${[...new Set(by)].join('、')}家派過，不照抄`);
          else if (m[6] === '不在回應得了前面隊長、又夠穩的隊裡') expect(p.respondOut).toBeTruthy();
          else if (m[6] === '兩條路合起來不夠穩') expect(share(x)).toBeLessThan(share(p.team));
          else { expect(m[6]).toContain('整隊反過來'); expect(o.voteHistory.some((v) => [v.leader, ...v.team].some((id) => id !== o.myPlayerId && x.includes(id)))).toBe(false); }
        }
      }
    }
    expect(best).toBeGreaterThan(0);
    expect(left).toBeGreaterThan(0);
  }, SLOW);

  it.each(NAMES)('%s 桌：四壞的放法是「這隊整隊全好時」這條路上最重的那一組', (t) => {
    let seen = 0;
    for (const [roles, record, seat, team] of [...SPOTS.map((s) => [s.roles, s.record, s.seat, null] as const),
      ['235679', '178, 237, 367, 148, 458, oox, 2679, 2367, 1780, 2679, 1780, oooo, 0>8 x, 1578 5-, 2450, 2350', '4', '3450'] as const]) {
      const o = obsOf(spot(roles, record, seat));
      if (o.myRole !== 'loyal') continue;
      const p = loyalIntervalPick(TABLES[t], o, team && ids(team));
      if (!p) continue;
      const text = loyalIntervalPlain(o, p);
      expect(text).not.toContain('這條路上四個壞人最說得通的放法');
      const m = /這條路上，這隊整隊全好時，最說得通的放法：壞人在([^。]+)/.exec(text);
      if (!m) continue;
      seen++;
      const g = p.view.primary!.group;
      const on = cleanOf(TABLES[t], o).worlds.filter((w) => (w.reds.filter((id) => g.members.includes(id)).length <= g.k) === (p.result.side === 'low') && !w.reds.some((id) => p.team.includes(id)));
      const top = Math.max(...on.map((w) => w.p));
      const parts = [...m[1].matchAll(/([\d、]+?)家([一兩三四])個/g)].map((x) => ({ seats: seatsIn(x[1].replace(/^、/, '')), n: ' 一兩三四'.indexOf(x[2]) }));
      expect(parts.reduce((a, x) => a + x.n, 0), text).toBe(4);
      expect(on.some((w) => w.p >= top * (1 - 1e-9) && parts.every((x) => w.reds.filter((id) => x.seats.includes(id)).length === x.n)), text).toBe(true);
    }
    expect(seen).toBeGreaterThan(0);
  }, SLOW);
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

  // 牌譜的兩個第 4 局：原本的隊在最說得通的每一組四壞裡都帶到壞人，換成有一組整隊全好、一樣會過的隊。
  it.each([
    ['bot', '980143', '128 7+, 289, 360, 456, 589, ooo, 5689, 5789 1+, 2589 7+, 1589 7+, 5890, ooox, 0>4 o, 1589, 2589, 3469, 3460 6-, 1589, oxxx, 4>7 o', '6', '24670', '34670'],
    ['practice', '912085', '169, 289, 358, 489, 358, ooo, 3568, 3578, 3589, 3589 12+, ooox, 0>3 o, 3580, 1369, 2360, 3568 0+, 1349, ooox, 3>6 o, 35678, 35680 8-', '7', '36789', '13678'],
  ])('四壞檢查真的換隊（%s 桌）', (t, roles, record, seat, from, to) => {
    const b = spot(roles, record, seat);
    const o = obsOf(b);
    const s = loyalIntervalSwap(TABLES[t], o, ids(from))!;
    expect(s).toMatchObject({ why: 'four' });
    expect(digits(s.team)).toBe(to);
    const post = bayesWorlds(o, bayesOptionsOf(TABLES[t]));
    expect(cleanUnderLikely(post, o.allPlayerIds, ids(from))).toBeNull();
    expect(cleanUnderLikely(post, o.allPlayerIds, s.team)).not.toBeNull();
    // 五格（`ironRuler`）自己也會先換到同一隊，所以關掉它才看得出是四壞檢查換的。
    expect(sent(b, t, { loyalInterval: 127 - 16, ironRuler: 0 })).toBe(from);
    expect(sent(b, t, { ironRuler: 0 })).toBe(to);
    expect(sent(b, t)).toBe(to);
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
  expect(DEFAULT_AGENT_TUNING.percivalFlowLead).toBe(255);
  expect(parseTuningFlag('loyalInterval=3')).toEqual({ loyalInterval: 3 });
  expect(() => parseTuningFlag('loyalInterval=128')).toThrow();
});
