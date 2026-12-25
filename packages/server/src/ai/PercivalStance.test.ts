/**
 * 派西的站邊（`percivalStance`、`percivalWorldRead`、`percivalLeaderReads`；PercivalStance.ts，#678）。
 * 局面都是百科盤點的題目（只有座位），走完整的 `HeuristicAgent.act`，三種桌、幾種改名都要成立；規則裡沒有任何一題的特例。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { percivalFlowLeadRoute, percivalFlowPick, percivalFlowPlain } from './PercivalFlowLead';
import { percivalStance, stanceOf, thumbListOf } from './PercivalStance';
import { r4MatchPointNow } from './R4MatchPoint';
import { bayesOptionsOf, bayesWorlds, flowReadFired } from './belief/BayesBelief';
import { ironActs } from './belief/ironReads';
import { PERCIVAL_LEADER_TERMS, percivalImpossibleLeads, percivalMerlinInfo1210, percivalWorldApplies } from './belief/flowRead1210';
import { LOYAL_FLOW_TERMS, PERCIVAL_SELF_TERMS } from './belief/loyalFlowView';
import { withSeededRandom } from './benchmark/agreement';
import { explainSnapshot, replayRule } from './explain';
import { overridesForTable } from './humanProfile';
import { buildScenario, observationOf, seatChar } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 240_000 });

const TABLES: Record<string, Partial<AgentTuning>> = {
  bot: {}, human: overridesForTable('avgHuman'), practice: overridesForTable('avgHuman', { practice: true }),
};
/** 位元 4（第 1、2 局的一般提議也站邊）預設關：第 1、2 局的題目另外打開來驗。 */
const EARLY: Partial<AgentTuning> = { percivalStance: 31 };
const OFF: Partial<AgentTuning> = { percivalStance: 0, percivalLeaderReads: 0, percivalWorldRead: 0 };
const tuningOf = (ov: Partial<AgentTuning>): AgentTuning => new HeuristicAgent('P1', undefined, undefined, ov).tuning;

function spot(roles: string, record: string, seat: string): PlayerObservation {
  const b = buildScenario({ id: 't', cls: 'percival', title: '', source: '', roles, record: record.split(', '), ask: { kind: 'team', seat }, expect: [] } as never);
  const o = observationOf(b);
  return { ...o, seatTeam: o.myTeam };
}
/** 換名字（座位順序不變）：答案不能照名字走。 */
function renamed(o: PlayerObservation, k: number): PlayerObservation {
  if (k === 0) return o;
  const to = new Map(o.allPlayerIds.map((id, i) => [id, `u${(i * (k === 1 ? 7 : 3) + k) % 10}`]));
  const walk = (x: unknown): unknown => {
    if (typeof x === 'string') return to.get(x) ?? x;
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([a, b]) => [to.get(a) ?? a, walk(b)]));
    return x;
  };
  return walk(o) as PlayerObservation;
}
const digits = (o: PlayerObservation, t: readonly string[]): string =>
  t.map((id) => o.allPlayerIds.indexOf(id) + 1).sort((a, b) => a - b).map((n) => seatChar(n)).join('');
function sent(o: PlayerObservation, ov: Partial<AgentTuning>, seed = 's'): string {
  const a = withSeededRandom(seed, () => { const g = new HeuristicAgent(o.myPlayerId, undefined, undefined, ov); g.onGameStart(o); return g.act(o); });
  if (a.type !== 'team_select') throw new Error(a.type);
  return digits(o, a.teamIds);
}
/** 每一種桌、每一種名字的答案都要通過。 */
function everywhere(o: PlayerObservation, ok: (team: string, table: string) => void, over: Partial<AgentTuning> = {}): void {
  for (const [name, ov] of Object.entries(TABLES)) for (const k of [0, 1, 2]) ok(sent(renamed(o, k), { ...ov, ...over }), name);
}
const none = (thumbs: string) => (team: string, table: string): void => { for (const t of thumbs) expect(team, `${table} ${team}`).not.toContain(t); };

/** 派西當隊長時，讀不讀拇指自己的動作會派不同隊的局面：[桌, 角色, 牌譜, 派西, 讀, 不讀]。 */
const ACTS_ONLY_LEAD = [
  ['bot', '618049', '140, 260, 368, 470, 568, oox, 1246, 2670, 1890, 1890, 1890, ooox, 0>8 o, 1280 2-, 1280, 2380 2-', '4', '1248', '1480'],
  ['practice', '290341', '170, 279, 359, 470, 359, ooo, 3569, 3579, 3589, 3589, 3590, ooxx, 0>1 o, 1467 67-, 2367, 2367', '4', '1460', '3467'],
] as const;

/** 機器人桌，隊長視角那一位（位元 4）會讓派西派不同隊的局面：[角色, 牌譜, 派西, 讀, 不讀]。 */
const VIEW_ONLY_LEAD = [
  ['087639', '147, 247, 360, 348, 157, oox, 1469, 1678, 2478, 1469, 2780, ooox, 0>7 o, 1678, 1267 1-', '3', '1347', '1349'],
  ['875129', '160, 245, 137, 247, 245, oox, 1367, 1367, 1378, 1379, 1370, ooxx, 0>5 x, 1680 60-', '2', '2460', '2490'],
  ['697214', '167, 248, 234, 234, 245, oox, 3689, 1678, 3689, 3689, 1670, ooox, 0>4 o', '1', '1689', '1234'],
] as const;

describe('分不出來：兩根都不帶（第 1、2 局一般提議要開位元 4）', () => {
  it.each([
    ['T49a 1-5 一張失敗，兩根都說得通', '798063', '124, 235, 346, 457, 358, oox', '6', '39'],
    ['VA4a 兩根都沒當過隊長', '185049', '125, 236, 137 246+, oox', '4', '89'],
    ['VA4c 兩根都沒當過隊長', '578930', '124, 235 146+, oox', '3', '70'],
    ['BT1 兩根都沒當過隊長', '380947', '125, 269, 359 126+, oox', '4', '78'],
    ['g41-1-8 第 2 局', '509187', '140 67+, 129, 280 2- 37+, 245, 245, oox, 4670 1+, 2367 6- 4+', '8', '0'],
  ])('%s', (_t, roles, rec, seat, thumbs) => { everywhere(spot(roles, rec, seat), none(thumbs), EARLY); });

  it('第 1 局：不把拇指換成自己、照抄他派過的那一隊（126／247／370 不派 470；147／258 不派 347；145／267 不派 345）', () => {
    for (const [roles, rec, seat, copy] of [['837245', '126, 247, 370', '4', '470'], ['819032', '147, 258', '3', '347'], ['819032', '145, 267', '3', '345']] as const) {
      everywhere(spot(roles, rec, seat), (t) => expect(t).not.toBe(copy), EARLY);
    }
  });

  it('預設（位元 4 關）：沒有拇指的資訊改到後驗，第 2 局的一般提議不走兩個世界，也不會因此多帶一根拇指', () => {
    for (const [roles, rec, seat, thumbs] of [['578930', '124, 235 146+, oox', '3', '70'], ['380947', '125, 269, 359 126+, oox', '4', '78'], ['185049', '125, 236, 137 246+, oox', '4', '89']] as const) {
      const o = spot(roles, rec, seat);
      for (const [name, ov] of [...Object.entries(TABLES), ['strong', overridesForTable('strongHuman')] as const]) {
        expect(flowReadFired(o, bayesOptionsOf(tuningOf(ov))), name).toBe(false);
        expect(percivalFlowLeadRoute(tuningOf(ov), o), name).toBeNull();
        if (name !== 'bot') none(thumbs)(sent(o, ov), name); // 機器人桌這一步是原本流程的隊，站邊之前就帶一根
      }
    }
  });

  it('wiki-176 範例 1（2-5 強制局，拇指 7、9）：帶了 7 就派 7 的世界最好的隊 5670（他自己派過的也算），不為了不照抄換成 3670', () => {
    for (const inner of [' 6-', '']) {
      const o = spot('398207', `147, 260, 238, 478, 358, oox, 2360, 5670${inner}, 3680, 1349`, '0');
      const allowed = ['5670', '1570', '2570', '4570', '1390', '3490', '1340', '1360', '1450', '1560', '1350'];
      everywhere(o, (t, n) => expect(allowed, `${n} ${t}`).toContain(t));
      expect(sent(o, overridesForTable('strongHuman'))).toBe('5670');
      expect(sent(o, TABLES.human)).toBe('5670');
    }
  });

  it('1-5 強制局（478 是拇指 4 的隊）：先比不帶拇指的隊；機器人桌不派 578；真人桌、練習房換的隊差太多，照派 578', () => {
    const o = spot('391054', '128, 246, 379, 478', '5');
    everywhere(o, (t, n) => {
      if (n === 'bot') expect(t).not.toBe('578');
      else expect(t, n).toBe('578');
      none('49')(t, n);
    });
  });

  it('出過任務成功的隊可以照帶：578 開藍後派 5678、125 開藍後派 1259', () => {
    everywhere(spot('927061', '145, 278, 390, 469, 578, ooo', '6'), (t) => expect(t).toBe('5678'), EARLY);
    everywhere(spot('437096', '125, 256, 125, 124, 125, ooo, 1256, 1257, 1258', '9'), (t) => expect(t).toBe('1259'), EARLY);
  });
});

describe('分得出來：整隊照那個世界', () => {
  it('站長 Spot 3：派 1235（不是 1570／1580），Spot 2：派 579', () => {
    everywhere(spot('764953', '126 0+, 249, 135 8+, 378 149+, oox', '5'), (t) => expect(t).toBe('1235'));
    everywhere(spot('324059', '137, 249, 359, 479', '5'), (t) => expect(t).toBe('579'));
  });

  it('任務推翻原本的讀法就換邊：1:2 的第 4 局站到 9（B），隊上沒有 2', () => {
    const o = spot('328069', '147, 258, 369, 467, 579, ooo, 5679, 1479, 1568, 4579, 1270, ooox, 0>2 o, 1457, 1257, 3579, 1479, 2579, ooox, 2>8 o', '6');
    for (const ov of Object.values(TABLES)) expect(percivalStance(o, tuningOf(ov))!.stance).toBe('B');
    everywhere(o, none('2'));
  });

  it('確定的事實剩一個世界：梅林是 8，兩根都帶、帶莫甘娜 5 的隊都不派', () => {
    const o = spot('753028', '126, 269, 346, 148, 156, ooo, 1468, 1479, 3468, 3469, 2570, oxxx, 0>3 o, 1469', '2');
    everywhere(o, (t, n) => none('570')(t, n));
    expect(percivalStance(o, tuningOf({}))).toMatchObject({ stance: 'B', why: 'certain' });
  });
});

describe('紅方兩勝的第 4 局（要兩張失敗）：兩根都帶（#602 第 7 點）', () => {
  it('4、7 已經確定是好人，別的隊都明顯比較不穩：派 13478，理由說清楚；位元 8 關著就不會', () => {
    // 湖：3 家自己湖過 7、4，兩個都說好。原本的紀錄 8 在 582 失敗之後又派 5、2 都在的 8125，鐵邏輯（#704）讀成鐵紅、不能派，所以那一次改成 8137。
    const o0 = spot('285931', '102, 201, 392, 450, 582, oox, 6952, 7180, 8137, 9056 123+, oooo, 0>3 o, 0596, 1058, 2961 345+, ooox, 3>4 o', '3');
    const id = (n: number): string => o0.allPlayerIds[n - 1];
    const o: PlayerObservation = { ...o0, lakeHistory: [{ ...o0.lakeHistory![0], holderId: id(3), targetId: id(7) }, o0.lakeHistory![1]], myLakeResults: [{ ...o0.myLakeResults![0], round: 2, targetId: id(7) }, o0.myLakeResults![0]] };
    // 機器人桌的讀法認為 34678 也差不多穩（不到 0.85 才算明顯），所以不用兩根都帶。
    everywhere(o, (t, n) => expect(t, n).toBe(n === 'bot' ? '34678' : '13478'));
    const p = percivalFlowPick(tuningOf(TABLES.human), o)!;
    expect(percivalFlowPlain(o, p).plain).toMatch(/要兩張失敗才失敗；兩根拇指裡只有莫甘娜是紅.*兩根都帶也過得了/);
    const off = sent(o, { ...TABLES.human, percivalStance: 7 });
    expect(off.includes('1') && off.includes('8')).toBe(false);
  });
});

describe('站邊的規則', () => {
  it('stanceOf：確定 → 拇指的動作（差距再小也選）→ 份量；其他分不出來', () => {
    expect(stanceOf(0.5, [true, false], [false, false], 0.65)).toMatchObject({ stance: 'A', why: 'certain' });
    expect(stanceOf(0.51, [true, true], [true, false], 0.65)).toMatchObject({ stance: 'A', why: 'acts' });
    expect(stanceOf(0.49, [true, true], [true, false], 0.65)).toMatchObject({ stance: 'none', why: null });
    expect(stanceOf(0.35, [true, true], [false, false], 0.65)).toMatchObject({ stance: 'B', why: 'share' });
    expect(stanceOf(0.64, [true, true], [false, false], 0.65)).toMatchObject({ stance: 'none' });
    expect(stanceOf(0.5, [true, true], [true, true], 0.65)).toMatchObject({ stance: 'none' });
  });

  it('照抄：拇指派過的整隊，出過任務成功的不算；換成自己只有分不出來時算', () => {
    const o = spot('798063', '124, 235, 346, 457, 358, oox', '6');
    const T = (s: string): string[] => [...s].map((c) => o.allPlayerIds[(Number(c) || 10) - 1]);
    expect(thumbListOf(o, T('346'), false)).toBe(T('3')[0]);
    expect(thumbListOf(o, T('467'), true)).toBeNull();
    const r = spot('819032', '147, 258', '3');
    expect([thumbListOf(r, T('347'), true), thumbListOf(r, T('347'), false)]).toEqual([T('1')[0], null]);
  });

  it('關著 = 之前的派法；開關的值', () => {
    const o = spot('798063', '124, 235, 346, 457, 358, oox', '6');
    expect(sent(o, OFF)).toBe('2346');
    expect(percivalStance(o, tuningOf(OFF))).toBeNull();
    expect(parseTuningFlag('percivalStance')).toEqual({ percivalStance: 27 });
    expect(parseTuningFlag('percivalWorldRead=3')).toEqual({ percivalWorldRead: 3 });
    expect(parseTuningFlag('percivalLeaderReads=0.25')).toEqual({ percivalLeaderReads: 0.25 });
    expect(parseTuningFlag('percivalStanceTau')).toEqual({ percivalStanceTau: 0.65 });
    for (const bad of ['percivalStance=32', 'percivalWorldRead=8', 'percivalStanceTau=0.4', 'percivalLeaderReads=2']) expect(() => parseTuningFlag(bad)).toThrow();
  });

  it('位元 16：第 4 局 1:2 的規則不套到模仿用的公開忠臣視角', () => {
    const o = { ...spot('328069', '147, 258, 369, 467, 579, ooo, 5679, 1479, 1568, 4579, 1270, ooox, 0>2 o, 1457, 1257, 3579, 1479, 2579, ooox, 2>8 o', '6'), myRole: 'loyal' as const, publicLoyalView: true };
    expect(r4MatchPointNow({ ...DEFAULT_AGENT_TUNING, percivalStance: 15 }, o, 1)).toBe(true);
    expect(r4MatchPointNow(DEFAULT_AGENT_TUNING, o, 1)).toBe(false);
  });
});

describe('兩個拇指世界的讀法', () => {
  it('一位莫德雷德：同一個紅派錯兩次比兩個不同的紅合理', () => {
    const base = spot('798063', '124, 235, 346, 457, 358, oox', '6');
    const id = (n: number): string => base.allPlayerIds[n - 1];
    const lead = (team: number[], attempt: number): never => ({ round: 1, attempt, leader: id(3), team: team.map(id), approved: false, votes: {} }) as never;
    const bit = (x: string): number => 1 << base.allPlayerIds.indexOf(x);
    const w = (...xs: number[]): number => xs.reduce((m, n) => m | bit(id(n)), 0);
    // 3 是梅林、9 是莫甘娜；2 只有一個人在兩隊上，或 1、2 各在一隊上。
    const o = { ...base, voteHistory: [lead([3, 2, 4], 1), lead([3, 2, 5], 2)] };
    const p = { eps: 0.03, kappa: 0.4, temper: 1 };
    const worlds = [w(9, 2, 7, 8), w(9, 4, 5, 8), w(3, 7, 8, 1)];
    const f = (one: boolean): number[] => percivalMerlinInfo1210(o, worlds, [1, 1, 1], bit, { ...p, oneMordred: one })!.wts;
    expect(f(true)[0] / f(true)[1]).toBeGreaterThan(5 * (f(false)[0] / f(false)[1]));
  });

  it('忠臣做不到的派隊：125 一張失敗之後派整組 125 的人算；要兩張失敗的局、當時還沒出的任務不算', () => {
    const o = spot('798063', '124, 235, 346, 457, 358, oox', '6');
    const p = { ...o, myPlayerId: o.allPlayerIds[6], voteHistory: [...o.voteHistory, { round: 2, attempt: 1, leader: o.allPlayerIds[5], team: [2, 4, 7, 9].map((i) => o.allPlayerIds[i]), approved: false, votes: {} }], myRole: 'percival' as const, knownWizards: [o.allPlayerIds[0], o.allPlayerIds[8]] };
    expect(percivalWorldApplies(p)).toBe(true);
    expect(percivalImpossibleLeads(p, () => false)).toEqual([o.allPlayerIds[5]]);
    expect(percivalImpossibleLeads(p, () => true)).toEqual([]);
  });

  it('拇指自己的動作（percivalWorldRead 位元 1）只有挑隊時讀，投票不讀（#710）', () => {
    for (const [table, roles, record, seat, withRead, without] of ACTS_ONLY_LEAD) for (const k of [0, 1, 2]) {
      const o = renamed(spot(roles, record, seat), k);
      const at = (phase: 'team_select' | 'team_vote', worldRead: number, team: readonly string[] = []): { wts: number[]; act: unknown } => {
        const obs = (phase === 'team_select' ? o : { ...o, gamePhase: phase, currentLeader: team[0], proposedTeam: [...team] }) as PlayerObservation;
        const ov = { ...TABLES[table], percivalWorldRead: worldRead };
        const act = withSeededRandom('s', () => { const g = new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov); g.onGameStart(obs); return g.act(obs); });
        return { wts: [...bayesWorlds(obs, bayesOptionsOf(tuningOf(ov))).wts], act };
      };
      // 當隊長：讀了，派的隊跟著變。
      expect(at('team_select', 7).wts, `${table} 挑隊`).not.toEqual(at('team_select', 6).wts);
      expect([sent(o, { ...TABLES[table] }), sent(o, { ...TABLES[table], percivalWorldRead: 6 })]).toEqual([withRead, without]);
      // 別人派這兩隊給他投：份量和票都跟沒有這一位時一樣。
      for (const t of [withRead, without]) {
        const team = [...t].map((x) => o.allPlayerIds[(Number(x) + 9) % 10]).filter((id) => id !== o.myPlayerId);
        const four = [...team, ...o.allPlayerIds.filter((id) => id !== o.myPlayerId && !team.includes(id))].slice(0, t.length);
        expect(at('team_vote', 7, four), `${table} 投票 ${t}`).toEqual(at('team_vote', 6, four));
      }
    }
  });

  it('隊長視角減半（percivalWorldRead 位元 4）只有挑隊時讀，投票不讀', () => {
    for (const [roles, record, seat, withRead, without] of VIEW_ONLY_LEAD) for (const k of [0, 1, 2]) {
      const o = renamed(spot(roles, record, seat), k);
      const at = (worldRead: number, obs: PlayerObservation): { wts: number[]; act: unknown } => {
        const ov = { percivalWorldRead: worldRead };
        const act = withSeededRandom('s', () => { const g = new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov); g.onGameStart(obs); return g.act(obs); });
        return { wts: [...bayesWorlds(obs, bayesOptionsOf(tuningOf(ov))).wts], act };
      };
      expect(at(7, o).wts).not.toEqual(at(3, o).wts);
      expect([sent(o, {}), sent(o, { percivalWorldRead: 3 })]).toEqual([withRead, without]);
      // 別人派這兩隊給他投：份量和票都跟沒有這一位時一樣。
      const id = (x: string): string => o.allPlayerIds[(Number(x) + 9) % 10];
      for (const t of [withRead, without]) {
        const team = [...t].map(id);
        const leader = team.find((x) => x !== o.myPlayerId)!;
        const vote = { ...o, gamePhase: 'team_vote', currentLeader: leader, proposedTeam: team } as PlayerObservation;
        expect(at(7, vote), `投票 ${t}`).toEqual(at(3, vote));
      }
    }
  });

  it('讀其他人只在每個拇指世界裡重分配：誰是梅林的份量不變', () => {
    const o = spot('509187', '140 67+, 129, 280 2- 37+, 245, 245, oox, 4670 1+, 2367 6- 4+', '8');
    const t = tuningOf(TABLES.human);
    const q = (x: AgentTuning): number => {
      const p = bayesWorlds(o, bayesOptionsOf(x));
      const [a, b] = o.knownWizards!.map(p.bitOf);
      let A = 0; let B = 0;
      p.worlds.forEach((w, i) => { if (!(w & a) && (w & b)) A += p.wts[i]; else if (!(w & b) && (w & a)) B += p.wts[i]; });
      return A / (A + B);
    };
    expect(q(t)).toBeCloseTo(q({ ...t, percivalLeaderReads: 0, percivalWorldRead: 5 }), 9);
  });

  it('派西讀其他人的清單是一項一項選的：忠臣的 leaderReads（#706）不在裡面，也不改派西的讀法', () => {
    const leaderReads = ['correct', 'correctMate', 'extendSeat', 'putIn', 'leftOut', 'relay', 'twoMates', 'smallFix', 'solo', 'keepCore', 'voteDiff'];
    for (const x of leaderReads) expect(PERCIVAL_LEADER_TERMS, x).not.toContain(x);
    // 每一項都要有歸屬：忠臣加了新讀法，要在這裡決定派西讀不讀。
    expect([...PERCIVAL_LEADER_TERMS, ...PERCIVAL_SELF_TERMS, ...leaderReads].sort()).toEqual([...LOYAL_FLOW_TERMS].sort());
    for (const [roles, rec, seat] of [['764953', '126 0+, 249, 135 8+, 378 149+, oox', '5'], ['209637', '128, 245, 358, 249, 245, ooo, 2456 8+, 2378, 2458 1+, 1245 9+, 2450, ooxx, 0>8 o, 2378 1+, 2378 1+', '3']] as const) {
      const o = spot(roles, rec, seat);
      for (const ov of Object.values(TABLES)) {
        const w = (leaderReads: number): readonly number[] => bayesWorlds(o, bayesOptionsOf({ ...tuningOf(ov), leaderReads })).wts;
        expect(w(127)).toEqual(w(0));
        const t = (leaderReads: number): unknown => { const p = percivalFlowPick({ ...tuningOf(ov), leaderReads }, o)!; return [p.team, p.gatedOut]; };
        expect(t(127)).toEqual(t(0));
      }
    }
  });
});

describe('理由', () => {
  const BAD = /[0-9]+%|機會|機率|幾成|姆指|我/;
  it('站邊換過隊時重播對得上、說的是真的那一步，沒有機率用語', () => {
    for (const [roles, rec, seat, says] of [
      ['798063', '124, 235, 346, 457, 358, oox', '6', '兩根都不帶'],
      ['391054', '128, 246, 379, 478', '5', '自己派過的隊把他換成自己'],
      ['764953', '126 0+, 249, 135 8+, 378 149+, oox', '5', '3家'],
      ['324059', '137, 249, 359, 479', '5', '強制局'],
    ] as const) {
      const o = spot(roles, rec, seat);
      for (const ov of Object.values(TABLES).flatMap((t) => (says === '兩根都不帶' ? [{ ...t, ...EARLY }] : [t, { ...t, ...EARLY }]))) {
        const g = new HeuristicAgent(o.myPlayerId, undefined, undefined, ov);
        g.onGameStart(o);
        const a = withSeededRandom('s', () => g.act(o));
        const p = percivalFlowPick(g.tuning, o)!;
        const txt = percivalFlowPlain(o, p);
        expect(txt.plain).toContain(says);
        expect(txt.plain).not.toMatch(BAD);
        const again = new HeuristicAgent(o.myPlayerId, undefined, undefined, ov);
        expect(withSeededRandom('s', () => replayRule(explainSnapshot(o, again)!, again, a))?.mismatch).toBe(false);
      }
    }
  });

  /** 送出的隊、挑隊的結果、說明（重播要對得上）。 */
  function told(o: PlayerObservation, ov: Partial<AgentTuning>): { team: string; p: NonNullable<ReturnType<typeof percivalFlowPick>>; rule: string; plain: string } {
    const g = new HeuristicAgent(o.myPlayerId, undefined, undefined, ov);
    const p = percivalFlowPick(g.tuning, o)!;
    return { team: digits(o, p.team), p, ...percivalFlowPlain(o, p) };
  }

  it('1:2 的第 4 局照站的那個世界挑：不說「不分世界、不偏信」；站邊關著才說', () => {
    const o = spot('328069', '147, 258, 369, 467, 579, ooo, 5679, 1479, 1568, 4579, 1270, ooox, 0>2 o, 1457, 1257, 3579, 1479, 2579, ooox, 2>8 o', '6');
    let moved = 0;
    for (const [n, ov] of Object.entries(TABLES)) {
      const t = told(o, ov);
      expect(t.p.keyWorld, n).toBe(o.allPlayerIds[8]);
      for (const x of [t.plain, t.rule]) expect(x, n).not.toMatch(/不分世界|不偏信/);
      expect(t.plain).not.toMatch(BAD);
      if (t.p.steadiest?.world) { moved++; expect(t.plain, n).toContain('照讀法梅林是9家，那樣看這隊最不會讓兩個紅方同車'); }
      const off = told(o, { ...ov, ...OFF });
      expect(off.p.keyWorld).toBeNull();
      expect(off.rule).toContain('不分世界、不偏信');
    }
    expect(moved).toBeGreaterThan(0);
  });

  it('站了邊、不照抄拇指派過的隊才換掉的：理由先說拿掉哪一隊（真人桌 2347 → 3467）；沒有換掉就不說', () => {
    const o = spot('984732', '138, 247, 359, 469, 590, oox, 2467, 4679, 2489, 1467, 1560, oooo, 1467, 2347', '3');
    const t = told(o, TABLES.human);
    expect(digits(o, t.p.copied!.team)).toBe('2347');
    expect(t.team).not.toBe('2347');
    for (const x of [t.plain, t.rule]) expect(x).toContain('2、3、4、7家是拇指2家自己派過、還沒成功的隊，照抄等於替他背書，所以先拿掉那一隊');
    expect(t.plain).not.toMatch(BAD);
    const spot3 = told(spot('764953', '126 0+, 249, 135 8+, 378 149+, oox', '5'), TABLES.human);
    expect(spot3.p.copied).toBeNull();
    expect(spot3.plain).not.toContain('先拿掉');
  });

  it('不照抄只在最後挑隊時拿掉那一隊：區間怎麼分、選哪個世界和沒有這一條時一樣；改到答案才說', () => {
    // 派西 3（拇指 7、0）：會派的 2367 不是照抄，之前卻因為先拿掉 2378，區間從 1、2、8 家換成 2、4、9 家，改派 2368。
    // 派西 4（拇指 2、5）：會派的 2480 是 2 家派過的隊，拿掉之後照同一個區間（4 家湖 0 家說好人）派 1480。
    // 位元 128（預設開）：1480 在選定的世界裡比沒有新分岔點時的 1248 髒，所以整個照沒有新分岔點的讀法派 1248（區間和那一份讀法的一樣）。
    const cases = [
      ['209637', '128, 245, 358, 249, 245, ooo, 2456 8+, 2378, 2458 1+, 1245 9+, 2450, ooxx, 0>8 o, 2378 1+, 2378 1+', '3', '2367', null, 127, 127],
      ['209637', '128, 245, 358, 249, 245, ooo, 2456 8+, 2378, 2458 1+, 1245 9+, 2450, ooxx, 0>8 o, 2378 1+, 2378 1+', '3', '2367', null, 255, 255],
      ['156042', '147, 248, 359, 140, 357, ooo, 3567, 3579, 2480, 3579, 3570, ooxx, 0>4 o, 1248, 2480 4-, 3469', '4', '1480', '2480', 127, 127],
      ['156042', '147, 248, 359, 140, 357, ooo, 3567, 3579, 2480, 3579, 3570, ooxx, 0>4 o, 1248, 2480 4-, 3469', '4', '1248', '2480', 255, 63],
    ] as const;
    const read = (o: PlayerObservation, p: NonNullable<ReturnType<typeof percivalFlowPick>>): unknown => {
      const g = p.interval!.views[p.committed!]!.primary!.group;
      return [p.committed, digits(o, g.members), g.k];
    };
    for (const [roles, rec, seat, team, copy, lead, reading] of cases) {
      const o = spot(roles, rec, seat);
      for (const n of ['human', 'practice']) {
        const t = told(o, { ...TABLES[n], percivalFlowLead: lead });
        const free = percivalFlowPick(tuningOf({ ...TABLES[n], percivalFlowLead: reading }), o, { copies: true })!;
        expect(t.team, `${n} ${seat}`).toBe(team);
        expect(read(o, t.p), `${n} ${seat}`).toEqual(read(o, free));
        expect(t.p.copied && digits(o, t.p.copied.team), `${n} ${seat}`).toBe(copy);
        if (copy) expect(t.plain).toContain('2、4、8、0家是拇指2家自己派過、還沒成功的隊，照抄等於替他背書，所以先拿掉那一隊');
        else expect(t.plain).not.toContain('拿掉');
        expect(t.plain).not.toMatch(BAD);
      }
    }
  });

  describe('第 1 局強制局還分不出來（`percivalForcedCopy`）：不照抄要換成的隊差太多才照派', () => {
    const KEEP_BAN = { percivalForcedCopy: 0 };
    const whole = (t: ReturnType<typeof told>, team: readonly string[]): number => t.p.scoreOf(team)!.whole;

    it.each([
      ['468352', '148, 128, 369, 147', '5', '158', '145', '2家自己派過的隊把他換成自己'],
      ['280451', '139, 128, 389, 478', '5', '359', '569', '1家自己派過的隊把他換成自己'],
      ['387451', '170, 246, 390, 468', '5', '570', '590', '1家自己派過的隊把他換成自己'],
    ])('真人桌、練習房照派、機器人桌照舊不照抄：%s %s，派西 %s 派 %s，不換成 %s', (roles, rec, seat, team, other, whose) => {
      for (const [n, ov] of Object.entries(TABLES)) for (const k of [0, 1, 2]) {
        const o = renamed(spot(roles, rec, seat), k);
        const t = told(o, ov);
        if (n === 'bot') {
          expect([t.team, digits(o, t.p.copied!.team), t.p.copyKept]).toEqual([other, team, null]);
          expect(sent(o, ov)).not.toBe(team);
          continue;
        }
        expect([t.team, digits(o, t.p.copyKept!.instead), t.p.copied], n).toEqual([team, other, null]);
        expect(whole(t, t.p.copyKept!.instead)).toBeLessThan(0.85 * whole(t, t.p.team));
        // 後面的步驟（`teamFloor`）認得這一隊可以派，別的照抄隊照舊不行；整個流程送出的也是這隊。
        expect(t.p.copyOf(t.p.team)).toBeNull();
        expect(sent(o, ov), n).toBe(team);
        for (const x of [t.plain, t.rule]) {
          expect(x, n).toContain(`這隊是拇指${whose}，本來不照抄，不過強制局派了就出，換成`);
          expect(x, n).toContain('比較不穩，所以照派，不代表相信他');
          expect(x, n).not.toMatch(/不派|照抄等於/);
        }
        expect(t.plain).not.toMatch(BAD);
        // 關著 = 一律不照抄。
        const off = told(o, { ...ov, ...KEEP_BAN });
        expect([off.team, digits(o, off.p.copied!.team), off.p.copyKept], n).toEqual([other, team, null]);
      }
    });

    it.each([
      [['human', 'practice'], '846953', '138, 237, 137, 240', '125', '250'],
      [['human', 'practice'], '321950', '147, 237, 139, 478', '359', '357'],
      [['bot'], '438152', '126, 259, 134, 140', '159', '145'],
    ] as const)('照舊不照抄（換的隊差不多穩）：%s %s %s 派 %s、不派 %s', (tables, roles, rec, team, copy) => {
      for (const n of tables) for (const k of [0, 1, 2]) {
        const o = renamed(spot(roles, rec, '5'), k);
        const t = told(o, TABLES[n]);
        expect([t.team, digits(o, t.p.copied!.team), t.p.copyKept], n).toEqual([team, copy, null]);
        expect(whole(t, t.p.team)).toBeGreaterThanOrEqual(0.85 * whole(t, t.p.copied!.team));
        expect(t.p.copyOf(t.p.copied!.team)).not.toBeNull();
        expect(t.plain).toContain('照抄等於相信他');
      }
    });

    it('已經站了邊：開不開都一樣', () => {
      for (const [roles, rec] of [['468352', '148, 128, 369, 147'], ['280451', '139, 128, 389, 478'], ['387451', '170, 246, 390, 468']] as const) {
        const o = spot(roles, rec, '5');
        for (const [n, ov] of Object.entries(TABLES)) {
          const side = { ...ov, percivalStanceTau: 0.5 };
          const t = told(o, side);
          expect(t.p.stance!.stance, n).not.toBe('none');
          expect(t.p.copyKept).toBeNull();
          expect([t.team, t.plain]).toEqual((({ team, plain }) => [team, plain])(told(o, { ...side, ...KEEP_BAN })));
        }
      }
    });

    it('第 1 局的一般提議、第 2 局的強制局：換的隊差再多也照舊不照抄', () => {
      let wide = 0;
      for (const [roles, rec, seat] of [
        ['837245', '126, 247, 370', '4'], ['569407', '169, 128, 367, 245, 259, oox, 2346, 2347, 2589, 2679', '0'], ['541206', '124, 267, 359, 148, 458, oox, 1368, 2457, 1248, 2379', '0'],
      ] as const) {
        const o = spot(roles, rec, seat);
        for (const [n, ov] of Object.entries(TABLES)) {
          const t = told(o, { ...ov, ...EARLY });
          expect(t.p.copyKept, n).toBeNull();
          expect([t.team, t.plain]).toEqual((({ team, plain }) => [team, plain])(told(o, { ...ov, ...EARLY, ...KEEP_BAN })));
          if (t.p.copied && whole(t, t.p.team) < 0.85 * whole(t, t.p.copied.team)) wide++;
        }
      }
      expect(wide).toBeGreaterThanOrEqual(3);
    });

    it('開關的值', () => {
      expect(Object.values(TABLES).map((ov) => tuningOf(ov).percivalForcedCopy)).toEqual([0, 0.85, 0.85]);
      expect(parseTuningFlag('percivalForcedCopy')).toEqual({ percivalForcedCopy: 0.85 });
      expect(parseTuningFlag('percivalForcedCopy=0')).toEqual(KEEP_BAN);
      expect(() => parseTuningFlag('percivalForcedCopy=2')).toThrow();
    });
  });

  it('只剩一個世界、分不出來的局：不照抄改到答案時一樣要說', () => {
    let certain = 0;
    let none = 0;
    for (const [roles, rec, seat] of [
      ['391054', '128, 246, 379, 478', '5'],
      // 0 家自己湖過 3 家是壞人，所以 8 家一定是梅林；1260 是 8 家派過的隊（機器人桌會派它）。
      ['437908', '147, 258, 346 125+, oox, 4579, 4579, 1256 480+, oooo, 0>3 x, 4579, 1260, 4790', '0'],
    ] as const) {
      const o = spot(roles, rec, seat);
      for (const [n, ov] of Object.entries(TABLES)) {
        const t = told(o, ov);
        const free = percivalFlowPick(tuningOf(ov), o, { copies: true })!;
        expect(t.p.copied === null, n).toBe(digits(o, free.team) === t.team);
        if (!t.p.copied) continue;
        if (t.p.stance?.why === 'certain') { certain++; expect(t.plain, n).toContain('所以先拿掉那一隊'); expect(t.rule, n).toContain('所以先拿掉那一隊'); } else { none++; expect(t.plain, n).toContain('照抄等於相信他'); }
      }
    }
    expect(none).toBeGreaterThan(0);
    expect(certain).toBeGreaterThan(0);
  });

  it('兩個世界都過得了才說「不管誰是梅林都站得住」；只是比較不差的隊照實說', () => {
    const seen = { firm: 0, weak: 0 };
    for (const [roles, rec, seat] of [
      ['798063', '124, 235, 346, 457, 358, oox', '6'], ['391054', '128, 246, 379, 478', '5'], ['578930', '124, 235 146+, oox', '3'],
      ['692704', '158, 467, 345, 458, 358, ooo, 3568, 3578, 3458, 3589', '0'],
    ] as const) {
      const o = spot(roles, rec, seat);
      for (const ov of Object.values(TABLES)) {
        const t = told(o, { ...ov, ...EARLY });
        if (!t.p.noneBy || t.p.kind !== 'smooth') continue;
        const firm = Math.min(...t.p.scoreOf(t.p.team)!.clean) >= 0.5;
        seen[firm ? 'firm' : 'weak']++;
        for (const x of [t.plain, t.rule]) {
          if (firm) expect(x).toContain('不管誰是梅林');
          else { expect(x).not.toMatch(/不管誰是梅林|都站得住/); expect(x).toContain('兩根都不帶；'); expect(x).toContain('也不算穩，只是在不帶拇指的隊裡，兩個世界都看，它算比較不差的'); }
        }
        expect(t.plain).not.toMatch(BAD);
      }
    }
    expect(seen.firm).toBeGreaterThan(0);
    expect(seen.weak).toBeGreaterThan(0);
  });
});

describe('鐵讀法（`ironReadBelief`）和拇指：一個動作只付一次、誰是梅林的份量不動（#678）', () => {
  /** [角色, 牌譜, 派西, 拇指]：每一題都有拇指以外的人做了好人說不通的事。 */
  const IRON = [
    ['517096', '123, 234, 345, 456, 158, oxx, 2567, 3578, 2468', '9', '16'],
    ['287359', '124, 235 146+, oxx, 1346, 2347', '5', '89'],
      ] as const;
  const optsOf = (ov: Partial<AgentTuning>) => bayesOptionsOf({ ...tuningOf(ov), ownView: 0, ownViewKeep: 0 });
  const share = (o: PlayerObservation, ov: Partial<AgentTuning>, seat: string): number => {
    const w = bayesWorlds(o, optsOf(ov));
    const b = w.bitOf(o.allPlayerIds[(Number(seat) || 10) - 1]);
    const all = w.wts.reduce((x, y) => x + y, 0);
    return w.worlds.reduce((s, x, i) => s + ((x & b) !== 0 ? w.wts[i] : 0), 0) / all;
  };
  const logit = (p: number): number => Math.log(p / (1 - p));

  it.each(IRON)('%s：%s：別人變紅，兩根拇指誰是紅的不變', (roles, rec, seat, thumbs) => {
    const o = spot(roles, rec, seat);
    expect(digits(o, o.knownWizards!)).toBe(thumbs);
    const acts = ironActs(o).filter((x) => !o.knownWizards!.includes(x.seat));
    expect(acts.length).toBeGreaterThan(0);
    for (const [name, ov] of Object.entries(TABLES)) {
      for (const t of thumbs) expect(share(o, ov, t), `${name} 拇指 ${t}`).toBeCloseTo(share(o, { ...ov, ironReadBelief: 0 }, t), 9);
      // 拇指世界的讀法（percivalWorld）關著時，鐵讀法真的有補。
      const bare = { ...ov, percivalLeaderReads: 0, percivalWorldRead: 0 };
      expect(acts.some((x) => { const s = digits(o, [x.seat]); return share(o, bare, s) > share(o, { ...bare, ironReadBelief: 0 }, s) + 1e-6; }), name).toBe(true);
    }
  });

  it('拇指自己派一定有紅的 3578：分不出梅林和莫甘娜，鐵讀法不補，後驗一樣', () => {
    const o = spot('578091', '123, 234, 345, 456, 158, oxx, 2567, 3578, 2468', '9');
    expect(digits(o, o.knownWizards!)).toBe('17');
    expect(ironActs(o).map((x) => digits(o, [x.seat]))).toContain('7');
    for (const [name, ov] of Object.entries(TABLES)) for (const s of '17') expect(share(o, ov, s), `${name} ${s}`).toBeCloseTo(share(o, { ...ov, ironReadBelief: 0 }, s), 9);
  });

  it('7 派一定有紅的 3578：兩個拇指世界已經讀過這一次派隊，鐵讀法只補差的', () => {
    const o = spot('517096', '123, 234, 345, 456, 158, oxx, 2567, 3578, 2468', '9');
    expect(percivalImpossibleLeads(o, () => false)).toContain(o.allPlayerIds[6]);
    for (const [name, ov] of Object.entries(TABLES)) {
      const add = (x: Partial<AgentTuning>): number => logit(share(o, { ...ov, ...x }, '7')) - logit(share(o, { ...ov, ...x, ironReadBelief: 0 }, '7'));
      // 已經付夠了：不再往紅推（別人的動作讓別人變紅，他的份只會少一點點）。
      expect(add({}), name).toBeLessThan(0.05);
      expect(add({}), name).toBeGreaterThan(-0.3);
      expect(add({}), name).toBeLessThan(add({ percivalLeaderReads: 0, percivalWorldRead: 0 }) - 0.5);
    }
  });

  it('鐵讀法改到後驗，不算「拇指的資訊改到後驗」（`flowReadFired`）', () => {
    const o = spot('287359', '124, 235 146+, oxx, 1346, 2347', '5');
    for (const [name, ov] of Object.entries(TABLES)) {
      expect(share(o, ov, '4'), name).not.toBeCloseTo(share(o, { ...ov, percivalLeaderReads: 0, percivalWorldRead: 0, ironReadBelief: 0 }, '4'), 6);
      expect(flowReadFired(o, bayesOptionsOf(tuningOf(ov))), name).toBe(false);
      expect(flowReadFired(o, bayesOptionsOf(tuningOf({ ...ov, percivalLeaderReads: 0, percivalWorldRead: 0 }))), name).toBe(false);
    }
  });
});
