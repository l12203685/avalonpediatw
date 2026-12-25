/**
 * `respondLead`（RespondLead.ts，#678）：第 1、2 局先判斷上家是誰，再決定延伸、尊重、修正還是反對。
 * 預設關掉其中四條（`respondLeadOff=135`）；這裡十條全開（0）來驗每一條，預設另外驗。
 * 走完整的路徑（HeuristicAgent.act）：機器人桌、真人桌、練習房三張表，座位名字換過幾輪也要成立。局面只拿來驗收，程式裡沒有寫死任何一題。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { withSeededRandom } from './benchmark/agreement';
import { buildReplayObservation } from './benchmark/replayObservation';
import { replayRule } from './explain';
import { plainTeamSteps, unknownTeamSteps } from './explainPlain';
import { overridesForTable } from './humanProfile';
import { teamsWithMe } from './LoyalInterval';
import { merlinSeatLoyalObs } from './MerlinLoyalBase';
import { bayesOptionsOf, bayesTeamClean, shareOwnViewOffsets } from './belief/BayesBelief';
import { percivalFlowPick, percivalFlowPlain } from './PercivalFlowLead';
import { provenReds } from './ProvenRed';
import { RESPOND_BAND, RULES_ALL, RULE_CARRIED, RULE_CORE, RULE_FLOOR, RULE_IDENTICAL, RULE_IDENTITY, RULE_REJECTED, RULE_STANCE, RULE_SUPPORT, RULE_SWAP, RULE_UNNAMED, respondApplies, respondKeeps, respondLeadTeam, respondOwnsCopy, respondRead, respondSet, respondStands } from './RespondLead';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 240_000 });

const TABLES: Record<string, AgentTuning> = {
  機器人桌: { ...DEFAULT_AGENT_TUNING, respondLead: 47, respondLeadOff: 0 } as AgentTuning,
  真人桌: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman'), respondLead: 47, respondLeadOff: 0 } as AgentTuning,
  練習房: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }), respondLead: 47, respondLeadOff: 0 } as AgentTuning,
};
/** 座位名字的排列：第 i 家叫什麼（只換名字，座位、牌、票都一樣）。 */
const NAMES = ['1234567890', '7305918264', '4826159703'];

interface Spot { roles: string; record: string[]; seat: string }

function rename<T>(x: T, names: string): T {
  const of = (id: string): string => `Q${names[Number(id.slice(1)) - 1]}`;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return /^P\d+$/.test(v) ? of(v) : v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, y]) => [/^P\d+$/.test(k) ? of(k) : k, walk(y)]));
    return v;
  };
  return walk(x) as T;
}
const digits = (obs: PlayerObservation, team: readonly string[]): string =>
  team.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((a, b) => a - b).map((n) => n % 10).join('');

function observe(s: Spot, names = NAMES[0]): { obs: PlayerObservation; start: PlayerObservation } {
  const built = buildScenario({ id: 'respond', cls: 'x', title: '', source: '', roles: s.roles, record: s.record, ask: { kind: 'team', seat: s.seat }, expect: [] } as never);
  const start = buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 } as never) as PlayerObservation;
  return { obs: rename(observationOf(built), names), start: rename(start, names) };
}
/** 正式路徑派出的隊（座位數字）。 */
function send(s: Spot, tuning: AgentTuning, names = NAMES[0], seed = 's0'): string {
  const { obs, start } = observe(s, names);
  const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning);
  agent.onGameStart(start);
  const a = withSeededRandom(seed, () => agent.act(obs));
  if (a.type !== 'team_select') throw new Error(a.type);
  return digits(obs, a.teamIds);
}
function every(s: Spot, check: (team: string, where: string) => void, extra: Partial<AgentTuning> = {}): void {
  for (const [table, t] of Object.entries(TABLES)) for (const names of NAMES) check(send(s, { ...t, ...extra }, names), `${table} ${names}`);
}
const shares = (a: string, b: string): number => [...a].filter((c) => b.includes(c)).length;

const H1 = ['126', '237', '348', '459', '567', 'oox'];
const T26a: Spot = { roles: '890651', record: ['147'], seat: '2' };
const T15a: Spot = { roles: '837245', record: ['126', '247', '370', '247', '570', 'oox', '2670', '2467', '2678'], seat: '9' };
const T15c: Spot = { roles: '642315', record: [...H1, '1268', '1247'], seat: '8' };
const T15e: Spot = { roles: '642305', record: [...H1, '1268', '1370', '1489'], seat: '9' };

describe('第 1、2 局對上家的回應（完整路徑）', () => {
  it('147 之後忠臣 2：留一個、不整組反對', () => {
    every(T26a, (t, w) => { expect(shares(t.replace('2', ''), '147'), `${w} ${t}`).toBe(1); });
  });
  it.each([['156', '279'], ['137', '289']])('%s 之後忠臣 2 不整組反對（%s）', (rec) => {
    every({ roles: '890653', record: [rec], seat: '2' }, (t, w) => { expect(shares(t.replace('2', ''), rec), `${w} ${t}`).toBeGreaterThan(0); });
  });
  it('2670、2467、2678 之後忠臣 9 不派 2679（只把隊長換成自己）', () => {
    // 不帶 2 的隊都明顯比較差（d 的例外），所以 2 可以留，但不能是同一隊換隊長。
    every(T15a, (t, w) => { expect(t, w).not.toBe('2679'); });
  });
  it('1268、1247 之後忠臣 8 不重派 1268', () => {
    every(T15c, (t, w) => { expect(['1268', '1247'], w).not.toContain(t); });
  });
  it('1 已經在這一局三支隊上 → 忠臣 9 不派第四次', () => {
    every(T15e, (t, w) => { expect(t, w).not.toContain('1'); });
  });
  it('2467、4578 之後忠臣 8 不重派 7 剛派的 4578（還是帶著成功的 458）', () => {
    every({ roles: '164923', record: ['127', '270', '369', '478', '458', 'ooo', '2467', '4578'], seat: '8' }, (t, w) => {
      expect(t, w).not.toBe('4578');
      expect(shares(t, '458'), `${w} ${t}`).toBe(3);
    });
  });
  it.each(['314928', '384921', '319824'])('125 之後派西 2 不照派 125（1 是拇指；%s）', (roles) => {
    every({ roles, record: ['125'], seat: '2' }, (t, w) => { expect(t, w).not.toBe('125'); });
  });
  it.each([['718325', '147'], ['758321', '147'], ['718324', '136']])('拇指 1 剛派過 → 派西 2 不只是把 1 換成自己（%s、%s）', (roles, rec) => {
    every({ roles, record: [rec], seat: '2' }, (t, w) => { expect(shares(t, rec.slice(1)), `${w} ${t}`).toBe(1); });
  });
  it.each(['718325', '758321'])('拇指 1 外灑 460 → 派西 2 至少留 460 一個，不帶拇指（wiki-18 範例二；%s）', (roles) => {
    every({ roles, record: ['460 1+'], seat: '2' }, (t, w) => {
      expect(shares(t, '460'), `${w} ${t}`).toBeGreaterThan(0);
      expect(shares(t, '15'), `${w} ${t}`).toBe(0);
    });
  });
  it('已知兩個紅之後，身分照剩下的底看：兩個都帶過的 3 像紅方，忠臣 4 不帶他', () => {
    const s: Spot = { roles: '258961', record: ['147', '245 1368+', 'oxx', '2357'], seat: '4' };
    for (const t of Object.values(TABLES)) expect(respondRead(t, observe(s).obs).at(-1)!.identity).toBe('red');
    every(s, (t, w) => { expect(shares(t, '235'), `${w} ${t}`).toBe(0); });
  });
  it('唯一可以重派的：成功的隊加自己（5789 沒過，9 家還是 5789，不拆掉成功的 578）；自己在成功的隊上就要換一個人', () => {
    const record = ['157', '246', '390', '460', '578', 'ooo', '5678', '1578', '5789'];
    every({ roles: '234106', record, seat: '9' }, (t, w) => { expect(t, w).toBe('5789'); });
    every({ roles: '234106', record: record.slice(0, 7), seat: '7' }, (t, w) => { expect(t, w).not.toBe('5678'); });
  });
  it('1-4：三個隊長都帶過 7 → 4 不再帶 7', () => {
    every({ roles: '890651', record: ['127', '237', '378'], seat: '4' }, (t, w) => { expect(t, w).not.toContain('7'); });
  });
  it('578 成功之後 7 加人：加派過 157 的 1，不加派了反邊的人', () => {
    every({ roles: '234906', record: ['157', '246', '390', '460', '578', 'ooo', '5678'], seat: '7' }, (t, w) => { expect(t, w).toBe('1578'); });
  });
  it('450 第 4 次就過了、2、3、9 投贊成；成功之後 5 加人：加 3，不加沒支持過的 1（位元 8）', () => {
    // 有投票的才算支持：強制局的贊成是補的（下面「預設」那一組）。
    const s: Spot = { roles: '678901', record: ['179', '235', '380', '450 239+', 'ooo'], seat: '5' };
    every(s, (t, w) => { expect(t, w).toMatch(/45/); expect(shares(t, '239'), `${w} ${t}`).toBe(1); });
    // 對照：關掉這一條會加 1。區間判斷法補完之後自己就會挑 3450，看不出差別，所以釘在補完之前的位元。
    for (const t of Object.values(TABLES)) expect(send(s, { ...t, respondLead: 47 - 8, loyalInterval: 3 })).toBe('1450');
  });
  it('第 4 次提議對下一家 5 和尾家 0 表態：不兩個一起帶（位元 32）', () => {
    const s: Spot = { roles: '890651', record: ['168', '123', '345'], seat: '4' };
    every(s, (t, w) => { expect(shares(t, '50'), `${w} ${t}`).toBeLessThan(2); });
    expect(send(s, { ...TABLES.機器人桌, respondLead: 47 - 32 })).toBe('450');
  });
  it('成功的隊加自己：第三個人也派得出來（5678、1578 之後 9 家 → 5789）', () => {
    every({ roles: '234106', record: ['157', '246', '390', '460', '578', 'ooo', '5678', '1578', '2578'], seat: '9' }, (t, w) => { expect(t, w).toBe('5789'); });
  });
  it('上家讀起來像紅方（隊上兩個人都反對他的隊）→ 1-2 可以整組反對，而且不帶他', () => {
    const s: Spot = { roles: '390651', record: ['147 47-'], seat: '2' };
    const out: string[] = [];
    every(s, (t, w) => { expect(t, w).not.toContain('1'); out.push(t); });
    expect(out.some((t) => shares(t, '147') === 0)).toBe(true);
    const { obs } = observe(s);
    expect(respondRead(TABLES.機器人桌, obs)[0].identity).toBe('red');
  });
  it('169 而且 6、9 都反對 → 不帶 1，他帶的人最多留一個', () => {
    const s: Spot = { roles: '390651', record: ['169 69-'], seat: '2' };
    every(s, (t, w) => { expect(t, w).not.toContain('1'); expect(shares(t, '69'), `${w} ${t}`).toBeLessThan(2); });
    expect(send(s, { ...TABLES.機器人桌, respondLead: 0 })).toContain('1');
  });
  it('第 1、2 局任何一次提議：不照派、不只是把隊長換成自己', () => {
    for (const seat of ['3', '4']) {
      const record = seat === '3' ? ['147', '268'] : ['147', '268', '359'];
      every({ roles: '190652', record, seat }, (t, w) => {
        for (const r of record) {
          expect(t, w).not.toBe(r);
          if (!r.includes(seat)) expect(shares(t, r.slice(1)), `${w} ${t}`).toBeLessThan(2);
        }
      });
    }
  });
});

describe('派西第 2 局：不為了守規則派髒很多的隊、不拆自己坐過的成功隊', () => {
  // 刺娜德奧派梅。
  it('518 紅開，6278、7268、8267 之後派西 9（拇指 7、0）：合規則的都髒很多就放寬，不派 3489', () => {
    for (const roles of ['502197', '572190']) {
      const s: Spot = { roles, record: ['164', '278', '357', '457', '518', 'oox', '6278', '7268', '8267'], seat: '9' };
      for (const [table, t] of Object.entries(TABLES)) for (const names of NAMES) {
        const { obs } = observe(s, names);
        const ids = (team: string): string[] => [...team].map((c) => obs.allPlayerIds[(Number(c) + 9) % 10]);
        const clean = (team: string): number => bayesTeamClean(obs, ids(team), bayesOptionsOf(t)) ?? 0;
        const sent = send(s, t, names);
        expect(sent, `${table} ${names}`).not.toBe('3489');
        expect(clean(sent), `${table} ${names} ${sent}`).toBeGreaterThanOrEqual(RESPOND_BAND * clean('2689') * RESPOND_BAND);
      }
    }
  });
  it.each<[string, Spot]>([
    ['589', { roles: '482691', record: ['189', '234', '348', '239 4+', '589', 'ooo', '1589 6+', '5789', '2589'], seat: '9' }],
    ['567', { roles: '162479', record: ['127', '124', '347', '470', '567', 'ooo', '5670'], seat: '7' }],
    ['569', { roles: '174896', record: ['147', '258', '369', '480', '569', 'ooo', '3569', '1679', '5689'], seat: '9' }],
  ])('自己出過的 %s 成功：留著整隊，換加進來的人', (core, s) => {
    every(s, (t, w) => {
      expect(shares(t, core), `${w} ${t}`).toBe(3);
      expect(s.record, w).not.toContain(t);
    });
  });
  it('不篩時挑的隊合規則就照舊：245 成功，2456、2457、2458 之後派西 9（拇指 1、5）還是 2459', () => {
    every({ roles: '813095', record: ['123', '234', '345', '146', '245', 'ooo', '2456', '2457', '2458'], seat: '9' }, (t, w) => { expect(t, w).toBe('2459'); });
  });
  it('拿掉的隊寫進理由：不說帶那根拇指的隊沒有這隊好，說那一隊這一局派過', () => {
    const { obs } = observe({ roles: '482691', record: ['189', '234', '348', '239 4+', '589', 'ooo', '1589 6+', '5789', '2589'], seat: '9' });
    const p = percivalFlowPick(TABLES.機器人桌, obs)!;
    expect(digits(obs, p.team)).toMatch(/589/);
    if (p.respondOut) expect(percivalFlowPlain(obs, p).plain).toMatch(/照讀法本來會選.*(不重派|不派)/);
    expect(p.respondOut).not.toBeNull();
  });
});

describe('合規則的隊也要差不多乾淨（最乾淨的合格隊的 .8 倍）', () => {
  /** 座位數字的隊 → 座位名字；和這個位置這一次的候選集合。 */
  const setOf = (s: Spot, t: AgentTuning, names: string) => {
    const { obs } = observe(s, names);
    return { obs, ids: (team: string): string[] => [...team].map((c) => obs.allPlayerIds[(Number(c) + 9) % 10]), set: respondSet(t, obs, teamsWithMe(t, obs, 4))! };
  };
  // 刺娜德奧派梅。
  const low: [string, Spot][] = [
    ['568 紅開、3479 之後派西 7（拇指 6、0）：共識層不換成髒一半的 2578', { roles: '801576', record: ['138', '258', '146', '469', '568', 'oox', '3479'], seat: '7' }],
    ['346 紅開、1679、1279、1358 之後忠臣 9：區間判斷法不換成 4679', { roles: '620431', record: ['158', '269', '370', '456', '346', 'oox', '1679', '1279', '1358'], seat: '9' }],
    ['345 紅開、1679、1370 之後忠臣 8', { roles: '751094', record: ['167', '240', '345', '469', '345', 'oox', '1679', '1370'], seat: '8' }],
    ['135 藍開、4689、2578、4689 之後忠臣 9', { roles: '831026', record: ['147', '258', '358', '479', '135', 'ooo', '4689', '2578', '4689'], seat: '9' }],
  ];
  it.each(low)('%s', (_, s) => {
    for (const [table, t] of Object.entries(TABLES)) for (const names of NAMES) {
      const { ids, set } = setOf(s, t, names);
      const sent = send(s, t, names);
      expect(set.why(ids(sent)), `${table} ${names} ${sent}`).toBeNull();
      expect(set.low(ids(sent)), `${table} ${names} ${sent}`).toBe(false);
    }
  });
  it('最後一步：合規則但是髒很多的隊換掉，差不多乾淨的留著', () => {
    for (const [, s] of low) for (const t of Object.values(TABLES)) for (const names of NAMES) {
      const { obs, set } = setOf(s, t, names);
      const gate = (): boolean => true;
      const fits = teamsWithMe(t, obs, 4).filter((x) => set.ok(x));
      const dirty = fits.filter((x) => set.low(x));
      expect(dirty.length).toBeGreaterThan(0);
      for (const teamIds of dirty.slice(0, 5)) {
        const r = respondLeadTeam(t, obs, { type: 'team_select', teamIds }, gate);
        expect(r.why).toBe('clean');
        expect(r.action.type === 'team_select' && r.set!.band.has([...r.action.teamIds].sort().join(','))).toBe(true);
      }
      const keep = { type: 'team_select' as const, teamIds: set.best!.team };
      expect(respondLeadTeam(t, obs, keep, gate).action).toBe(keep);
    }
  });
  it('證明整隊都是好人的隊，上家剛派過也不拿掉：359 三張失敗，派西 7（拇指 1、2）知道 4、6、8、0 都是好人', () => {
    const s: Spot = { roles: '315972', record: ['127', '234', '340', '459', '359', 'xxx', '4678'], seat: '7' };
    for (const [table, t] of Object.entries(TABLES)) for (const names of NAMES) {
      const { obs, ids, set } = setOf(s, t, names);
      const same = { type: 'team_select' as const, teamIds: ids('4678') };
      expect(set.proven(same.teamIds)).toBe(true);
      expect(set.proven(ids('1678'))).toBe(false);
      expect(set.why(same.teamIds)).toBeNull();
      expect(respondLeadTeam(t, obs, same, () => true).action).toBe(same);
      const sent = send(s, t, names);
      expect(shares(sent, '46780'), `${table} ${names} ${sent}`).toBe(4);
    }
  });
});

describe('梅林', () => {
  /** 坐在他位置的忠臣為什麼不派這一隊（null = 派得出來），和有沒有忠臣派得出來、又不帶看得到的紅的隊。 */
  const judge = (s: Spot, t: AgentTuning, names: string): { why: string | null; team: string; free: boolean } => {
    const { obs, start } = observe(s, names);
    const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, t);
    agent.onGameStart(start);
    const a = withSeededRandom('s0', () => agent.act(obs));
    if (a.type !== 'team_select') throw new Error(a.type);
    const seat = merlinSeatLoyalObs(obs);
    const teams = teamsWithMe(t, seat, a.teamIds.length);
    const set = respondSet(t, seat, teams)!;
    return { why: set.why(a.teamIds), team: digits(obs, a.teamIds), free: teams.some((x) => set.ok(x) && !x.some((id) => obs.knownEvils.includes(id))) };
  };
  it('派的隊是坐在他位置的忠臣回應得出來的隊（三張表）', () => {
    // 刺娜德奧派梅；梅林是最後一碼。
    const spots: Spot[] = [
      { roles: '390652', record: ['168'], seat: '2' }, { roles: '890653', record: ['147', '260'], seat: '3' }, { roles: '457612', record: ['128'], seat: '2' },
      { roles: '890654', record: ['127', '237', '378'], seat: '4' }, { roles: '368129', record: ['169', '125', '360', '489', '570', 'ooo', '4678', '3679', '4578'], seat: '9' },
      { roles: '680129', record: ['159', '120', '230', '349', '589', 'oox', '5689', '4567', '4680'], seat: '9' },
    ];
    let seen = 0;
    for (const s of spots) for (const [table, t] of Object.entries(TABLES)) for (const names of NAMES) {
      const r = judge(s, t, names);
      if (!r.free) continue;
      seen++;
      expect(r.why, `${table} ${names} ${s.record.join(' ')} → ${r.team}`).toBeNull();
    }
    expect(seen).toBeGreaterThan(40);
  });
  it('忠臣派得出來的隊全都帶看得到的紅 → 真人桌用能力避開，但不照派', () => {
    for (const s of [{ roles: '790512', record: ['129'], seat: '2' }, { roles: '790513', record: ['135', '237'], seat: '3' }, { roles: '790624', record: ['157', '125', '390'], seat: '4' }]) {
      for (const t of [TABLES.真人桌, TABLES.練習房]) expect(judge(s, t, NAMES[0]).why).not.toBe('copy');
    }
  });
});

describe('1-1：把其他座位切成差不多大的區間（位元 16，預設關）', () => {
  it('忠臣 1 的隊比關掉時分得平均，也不會每次都一樣', () => {
    // 每一隊最大的區間減最小的區間，40 次開局的平均；關掉位元 16 當對照。
    const spread = (t: string): number => {
      const at = [...t.replace('0', '')].map(Number).concat(t.includes('0') ? [10] : []);
      const gaps = at.map((x, i) => (at[i + 1] ?? 11) - x - 1);
      return Math.max(...gaps) - Math.min(...gaps);
    };
    for (const t of Object.values(TABLES)) {
      const run = (bits: number): string[] => Array.from({ length: 40 }, (_, i) => send({ roles: '890652', record: [], seat: '1' }, { ...t, respondLead: bits }, NAMES[i % 3], `r${i}`));
      const on = run(63);
      const off = run(63 - 16);
      const mean = (xs: string[]): number => xs.reduce((a, x) => a + spread(x), 0) / xs.length;
      expect(new Set(on).size).toBeGreaterThan(4);
      expect(mean(on)).toBeLessThan(mean(off) - 1);
      // 5、0 少帶，不是不帶的硬規則。
      const ends = (xs: string[]): number => xs.filter((x) => /[50]/.test(x)).length;
      expect(ends(on)).toBeLessThan(ends(off));
    }
  });
});

/** 正式的預設（`respondLead`、`respondLeadOff` 都不改），三張桌。 */
const PRESET: Record<string, AgentTuning> = {
  機器人桌: { ...DEFAULT_AGENT_TUNING } as AgentTuning,
  真人桌: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman') } as AgentTuning,
  練習房: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) } as AgentTuning,
};
const SEEDS = ['s0', 's1', 's2'];
/** 正式路徑派的隊，和站內顯示的理由。 */
function told(s: Spot, t: AgentTuning, seed = 's0'): { team: string; plain: string; summary: string; mismatch: boolean } {
  const { obs, start } = observe(s);
  const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, t);
  agent.onGameStart(start);
  const real = withSeededRandom(seed, () => agent.act(obs));
  if (real.type !== 'team_select') throw new Error(real.type);
  const snap = structuredClone(obs);
  shareOwnViewOffsets(obs, snap);
  const r = withSeededRandom('replay', () => replayRule(snap, agent, real, { forwardActive: true }))!;
  return { team: digits(obs, real.teamIds), plain: r.plain ?? '', summary: r.summary ?? '', mismatch: r.mismatch };
}

describe('預設（完整路徑）', () => {
  // 刺娜德奧派梅。三題都是忠臣 9 不在成功的隊上。
  const CORE_AND_ME: [string, Spot][] = [
    ['580', { roles: '538214', record: ['158 0+', '125 5-', '123 6+', '234 2-0+', '580', 'ooo', '5680', '5678', '1578'], seat: '9' }],
    ['350', { roles: '162704', record: ['159 4+', '129', '139', '345 780+', '350', 'ooo', '3560 7+', '1670 2+', '6780 7-'], seat: '9' }],
    ['560', { roles: '423760', record: ['180 9+', '120', '390 90-', '460 1+', '560', 'ooo', '5690 5-', '2567 1+', '2568 2-0+'], seat: '9' }],
  ];
  it.each(CORE_AND_ME)('成功的 %s ＋自己：關著時會派的，開著也派（站長 11/03）', (core, s) => {
    let same = 0;
    for (const [table, t] of Object.entries(PRESET)) for (const seed of SEEDS) {
      const off = send(s, { ...t, respondLead: 0 }, NAMES[0], seed);
      if (off.length !== 4 || shares(off, core) !== 3) continue;
      same++;
      for (const respondLeadOff of [DEFAULT_AGENT_TUNING.respondLeadOff, 0]) expect(send(s, { ...t, respondLeadOff }, NAMES[0], seed), `${table} ${seed} ${respondLeadOff}`).toBe(off);
    }
    expect(same).toBeGreaterThan(0);
  });
  it('成功的隊＋自己：每一條單獨開、最後一步都不換；沒有成功過的隊不保', () => {
    for (const [core, s] of CORE_AND_ME) for (const t of Object.values(PRESET)) {
      const { obs } = observe(s);
      const teamIds = [...core, '9'].map((c) => obs.allPlayerIds[(Number(c) + 9) % 10]);
      expect(respondStands(obs, teamIds)).toBe(true);
      const action = { type: 'team_select' as const, teamIds };
      for (const rule of [0, 1, 2, 4, 8, 16, 32, 64, 128, 256, 512].map((x) => (x === 0 ? 0 : RULES_ALL & ~x))) {
        expect(respondLeadTeam({ ...t, respondLeadOff: rule }, obs, action, () => true).action, `${core} ${rule}`).toBe(action);
      }
    }
    // 不是成功的隊就不保。
    const { obs } = observe({ roles: '580214', record: ['158', '125', '123', '234', '580', 'oxx', '5680'], seat: '7' });
    expect(respondStands(obs, ['5', '8', '0', '7'].map((c) => obs.allPlayerIds[(Number(c) + 9) % 10]))).toBe(false);
  });
  it('自己就在成功的 259 上、關著時留著整隊：開著可以換加進來的人，不拆 259（對下一家和尾家表態也一樣）', () => {
    const s: Spot = { roles: '573462', record: ['135', '129 48+', '139 6+', '149 5+', '259', 'ooo', '2670', '2567 6-', '2890'], seat: '9' };
    let same = 0;
    for (const [table, t] of Object.entries(PRESET)) for (const seed of SEEDS) {
      if (shares(send(s, { ...t, respondLead: 0 }, NAMES[0], seed), '259') !== 3) continue;
      same++;
      for (const respondLeadOff of [DEFAULT_AGENT_TUNING.respondLeadOff, 7, 0]) expect(shares(send(s, { ...t, respondLeadOff }, NAMES[0], seed), '259'), `${table} ${seed} ${respondLeadOff}`).toBe(3);
    }
    expect(same).toBeGreaterThan(0);
  });
  it('自己在成功的隊上：每一條單獨開，最後一步換出來的隊都留著整隊；證明是紅的人在隊上就不保', () => {
    const s: Spot = { roles: '573462', record: ['135', '129 48+', '139 6+', '149 5+', '259', 'ooo', '2670', '2567 6-', '2890'], seat: '9' };
    const { obs } = observe(s);
    const seats = (x: string): string[] => [...x].map((ch) => obs.allPlayerIds[(Number(ch) + 9) % 10]);
    let moved = 0;
    for (const t of Object.values(PRESET)) for (const rule of [0, 1, 2, 4, 8, 16, 32, 64, 128, 256, 512].map((x) => (x === 0 ? 0 : RULES_ALL & ~x))) for (const add of '1346780') {
      const action = { type: 'team_select' as const, teamIds: seats(`259${add}`) };
      const r = respondLeadTeam({ ...t, respondLeadOff: rule }, obs, action, () => true).action;
      if (r.type !== 'team_select') throw new Error(r.type);
      if (r !== action) moved++;
      expect(shares(digits(obs, r.teamIds), '259'), `${rule} ${add}`).toBe(3);
    }
    expect(moved).toBeGreaterThan(0); // 加進來的人照樣可以換
    expect(respondKeeps(obs, seats('2590'), seats('1269'))).toBe(false);
    expect(respondKeeps(obs, seats('2590'), seats('2569'))).toBe(true);
    expect(respondKeeps(obs, seats('1269'), seats('1267'))).toBe(true); // 原本就沒有留著整隊
    // 自己湖過 2、看到紅的：不保。
    const red = { ...obs, lakeHistory: [{ round: 1, holderId: obs.myPlayerId, targetId: seats('2')[0], declaredClaim: 'evil' }], myLakeResults: [{ round: 1, targetId: seats('2')[0], result: 'evil' }] } as PlayerObservation;
    expect(provenReds(red)).toEqual(seats('2'));
    expect(respondKeeps(red, seats('2590'), seats('1269'))).toBe(true);
  });
  it('g 預設關：上家的隊員反對他，不會因為這樣連反對的人一起不帶（1、6 反對 8 派的 1689 之後，不因此拿掉 1690）', () => {
    const s: Spot = { roles: '487210', record: ['147 7-', '268', '369 9-', '248', '458', 'oox', '6790', '3670', '1689 16-'], seat: '9' };
    for (const t of Object.values(PRESET)) {
      const { obs } = observe(s);
      expect(respondRead(t, obs).some((r) => r.rejected)).toBe(false);
      expect(respondRead({ ...t, respondLeadOff: 7 }, obs).at(-1)!.rejected).toBe(true);
      const teams = teamsWithMe(t, obs, 4);
      const t1690 = teams.find((x) => digits(obs, x) === '1690')!;
      // 6 這一局三個隊長都帶過，有的桌「不帶第四次」自己就會拿掉 1690，所以只看 g。
      expect(respondSet({ ...t, respondLeadOff: RULES_ALL & ~RULE_REJECTED }, obs, teams)!.why(t1690)).toBe('oppose');
      const now = respondSet(t, obs, teams)!;
      for (const x of teams) expect(now.why(x)).not.toBe('oppose');
    }
    expect(send(s, { ...PRESET.真人桌, respondLeadOff: 7 })).toBe('1790');
    expect(send(s, PRESET.真人桌)).toBe('1789');
  });
  it('強制局補的全員贊成不算支持：456 強制出、成功之後忠臣 6 加派過 345 的 3，不加沒支持過的 9', () => {
    const forced: Spot = { roles: '238719', record: ['170', '289', '345', '469', '456', 'ooo'], seat: '6' };
    const { obs } = observe(forced);
    const id = (c: string): string => obs.allPlayerIds[(Number(c) + 9) % 10];
    const only = { ...PRESET.機器人桌, respondLeadOff: RULES_ALL & ~RULE_SUPPORT };
    const set = respondSet(only, obs, teamsWithMe(only, obs, 4))!;
    for (const c of ['1', '2', '7', '8', '9', '0']) expect(set.pref(['4', '5', '6', c].map(id)), c).toBe(0);
    // 區間判斷法補完之後，機器人桌自己會加 9（剛成功的 4 家派過 469），和強制局的贊成無關；只有這張桌釘在補完之前的位元。
    for (const [table, t] of Object.entries(PRESET)) for (const seed of SEEDS) expect(send(forced, table === '機器人桌' ? { ...t, loyalInterval: 3 } : t, NAMES[0], seed), table).not.toMatch(/45.*9/);
  });
  it('「成功的隊＋自己」看不出支持：579 成功、6 派 5679 之後，6 不算支持者；自己的隊帶別人、還帶著兩個以上的才算', () => {
    const pref = (s: Spot, team: string): number => {
      const { obs } = observe(s);
      const only = { ...PRESET.機器人桌, respondLeadOff: RULES_ALL & ~RULE_SUPPORT };
      return respondSet(only, obs, teamsWithMe(only, obs, 4))!.pref([...team].map((c) => obs.allPlayerIds[(Number(c) + 9) % 10]));
    };
    expect(pref({ roles: '248360', record: ['147', '267', '349', '149', '579', 'ooo', '5679'], seat: '7' }, '5679')).toBe(0);
    // 對照：1 派過 157，帶著 578 裡的兩個。
    expect(pref({ roles: '234906', record: ['157', '246', '390', '460', '578', 'ooo', '5678'], seat: '7' }, '1578')).toBe(1);
  });
  it('換出來的隊不會是新的照派：128 之後派西 2 不從別的隊換成 128', () => {
    for (const roles of ['348970', '348760', '459671', '358760']) for (const [table, t] of Object.entries(PRESET)) for (const seed of SEEDS) {
      const s: Spot = { roles, record: ['128'], seat: '2' };
      const off = send(s, { ...t, respondLead: 0 }, NAMES[0], seed);
      const on = send(s, t, NAMES[0], seed);
      if (off !== '128') expect(on, `${table} ${roles} ${off}`).not.toBe('128');
    }
  });
  it('換的隊、排先後都不拿照派來用（每一隊當原本的隊問一次）', () => {
    const spots: Spot[] = [T26a, T15a, T15c, T15e, { roles: '890651', record: ['168', '123', '345'], seat: '4' }, { roles: '348970', record: ['128'], seat: '2' }];
    for (const s of spots) for (const t of Object.values(PRESET)) {
      const { obs } = observe(s);
      const teams = teamsWithMe(t, obs, obs.currentRound === 1 ? 3 : 4);
      const set = respondSet(t, obs, teams)!;
      for (const teamIds of teams) {
        const r = respondLeadTeam(t, obs, { type: 'team_select', teamIds }, () => true);
        if (r.why !== null && r.action.type === 'team_select') expect(set.dup(r.action.teamIds)).toBe(false);
      }
    }
  });
  it('g 打開時（respondLeadOff=7），上家被自己的隊員反對：派西的理由說的是這件事，不是「沒有回應到前面隊長派的人」', () => {
    const s: Spot = { roles: '219836', record: ['127 27-', '127 17-'], seat: '3' };
    let said = 0;
    for (const t of Object.values(PRESET)) for (const seed of SEEDS) {
      const r = told(s, { ...t, respondLeadOff: 7 }, seed);
      expect(r.mismatch).toBe(false);
      expect(r.plain).not.toContain('沒有回應到前面隊長派的人');
      if (/照讀法本來會選/.test(r.plain)) { said++; expect(r.plain).toMatch(/2家派的1、2、7家，隊上有兩個人以上反對，2家讀起來像紅方，不帶他/); }
    }
    expect(said).toBeGreaterThan(0);
  });
  it('理由說的是真的差在哪裡：原本的隊和換的隊一樣有支持者時，說的是表態', () => {
    let [support, stance] = [0, 0];
    const spots: Spot[] = CORE_AND_ME.map(([, s]) => s).concat([{ roles: '890651', record: ['168', '123', '345'], seat: '4' }, { roles: '234906', record: ['139', '246', '390', '460', '578', 'ooo', '5678'], seat: '7' },
      { roles: '234906', record: ['157', '246', '390', '460', '578', 'ooo', '5678'], seat: '7' }]);
    for (const s of spots) for (const t of Object.values(PRESET)) {
      const { obs } = observe(s);
      const teams = teamsWithMe(t, obs, obs.currentRound === 1 ? 3 : 4);
      const [set, e, f] = [t.respondLeadOff!, RULES_ALL & ~RULE_SUPPORT, RULES_ALL & ~RULE_STANCE].map((respondLeadOff) => respondSet({ ...t, respondLeadOff }, obs, teams)!);
      for (const x of teams) {
        const why = set.outranked(x);
        if (why === 'support') { support++; expect(e.pref(set.best!.team)).toBeGreaterThan(e.pref(x)); }
        if (why === 'stance') { stance++; expect(f.pref(set.best!.team)).toBeGreaterThan(f.pref(x)); }
      }
    }
    expect(support).toBeGreaterThan(0);
    expect(stance).toBeGreaterThan(0);
  });
});

describe('範圍', () => {
  it('關著、強制局、第 3 局、紅方、旁觀的公開視角都不走', () => {
    const { obs } = observe(T26a);
    const bot = TABLES.機器人桌;
    expect(respondApplies(bot, obs)).toBe(true);
    expect(respondApplies({ ...bot, respondLead: 0 }, obs)).toBe(false);
    for (const t of Object.values(TABLES)) {
      expect(respondApplies(t, obs)).toBe(true);
      expect(respondApplies({ ...t, respondLead: DEFAULT_AGENT_TUNING.respondLead, respondLeadOff: DEFAULT_AGENT_TUNING.respondLeadOff }, obs)).toBe(true); // 預設：每張桌都開
    }
    expect(respondApplies({ ...bot, respondLead: 2 }, obs)).toBe(false);
    expect(respondApplies({ ...TABLES.真人桌, respondLead: 2 }, obs)).toBe(true);
    expect(respondApplies({ ...TABLES.真人桌, respondLead: 1 }, obs)).toBe(false);
    expect(respondApplies(bot, { ...obs, failCount: 4 })).toBe(false);
    expect(respondApplies(bot, { ...obs, currentRound: 3 })).toBe(false);
    expect(respondApplies(bot, { ...obs, publicLoyalView: true })).toBe(false);
    expect(respondApplies(bot, { ...obs, myRole: 'assassin', myTeam: 'evil', seatTeam: 'evil' } as PlayerObservation)).toBe(false);
  });
  it('預設：不重派、不只換隊長、照身分回應、隊員反對的隊長這四條不拿掉隊；不帶第四次照樣拿掉', () => {
    const { respondLead, respondLeadOff } = DEFAULT_AGENT_TUNING;
    expect([respondLead, respondLeadOff]).toEqual([47, RULE_IDENTICAL | RULE_SWAP | RULE_IDENTITY | RULE_REJECTED]);
    const whysOf = (s: Spot): Set<string | null> => {
      const { obs } = observe(s);
      const teams = teamsWithMe(TABLES.機器人桌, obs, obs.currentRound === 1 ? 3 : 4);
      const set = respondSet({ ...DEFAULT_AGENT_TUNING }, obs, teams)!;
      return new Set(teams.map((x) => set.why(x)));
    };
    for (const s of [T26a, T15a, T15c, T15e]) for (const w of whysOf(s)) expect([null, 'unnamed', 'carried']).toContain(w);
    expect([...whysOf(T15e)]).toContain('carried');
  });
  it('強制局和第 3 局派的隊跟關著時一樣', () => {
    const spots: Spot[] = [
      { roles: '324059', record: ['137', '249', '359', '479'], seat: '5' },
      { roles: '890651', record: ['147', '258', '369', '470', '157', 'ooo', '1567 23+', 'oooo'], seat: '7' },
    ];
    for (const s of spots) for (const t of Object.values(TABLES)) expect(send(s, t)).toBe(send(s, { ...t, respondLead: 0 }));
  });
  it('開關解析', () => {
    expect(parseTuningFlag('respondLead')).toEqual({ respondLead: 47 });
    expect(DEFAULT_AGENT_TUNING.respondLead).toBe(47);
    expect(parseTuningFlag('respondLead=5')).toEqual({ respondLead: 5 });
    expect(() => parseTuningFlag('respondLead=64')).toThrow();
  });
});

describe('說明', () => {
  it('理由對得上真的觸發的那一條：只拿沒人提過的人湊滿，和「沒有理由認定他是紅方」是兩句', () => {
    const { obs } = observe({ roles: '912065', record: ['128', '278 78-'], seat: '3' });
    for (const t of Object.values(TABLES)) {
      expect(respondRead(t, obs).map((r) => r.identity).at(-1)).toBe('red');
      const teams = teamsWithMe(t, obs, 3);
      const set = respondSet(t, obs, teams)!;
      const whys = new Set(teams.map((x) => set.why(x)));
      expect(whys.has('reversed')).toBe(false); // 上家像紅方時沒有這一條
      expect(whys.has('unnamed')).toBe(true);
    }
    const said = (why: string): string => plainTeamSteps(`team → answers the leaders before him: ${why} (respondLead)`).steps[0];
    expect(said('unnamed')).not.toBe(said('reversed'));
    expect(said('unnamed')).not.toMatch(/上家一個人|他是紅方/);
    expect(new Set(['copy', 'oppose', 'extend', 'respect', 'span', 'reversed', 'unnamed', 'carried', 'core', 'support', 'stance', 'regions', 'clean'].map(said)).size).toBe(13);
  });
  it('重播和實際派的隊一致，白話只講邏輯', () => {
    const spots: Spot[] = [T26a, T15a, T15c, T15e, { roles: '890653', record: ['156'], seat: '2' }, { roles: '890653', record: ['137'], seat: '2' },
      { roles: '890652', record: [], seat: '1' }, { roles: '314928', record: ['125'], seat: '2' }];
    let shown = 0;
    for (const s of spots) for (const t of Object.values(TABLES)) for (const names of NAMES) {
      const { obs, start } = observe(s, names);
      const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, t);
      agent.onGameStart(start);
      const real = withSeededRandom('s0', () => agent.act(obs));
      const snap = structuredClone(obs);
      shareOwnViewOffsets(obs, snap); // 正式路徑（GameServer）拍照時也這樣做
      const r = withSeededRandom('replay', () => replayRule(snap, agent, real, { forwardActive: true }))!;
      expect(r.mismatch, `${s.record} ${names} ${r.rule}`).toBe(false);
      // 後面還有區間判斷法、派西的兩個世界：理由由那一步說。
      if (obs.myRole === 'percival' && (r.summary ?? '').includes('(respondLead)') && /不放拇指/.test(r.rule)) expect(r.plain).toMatch(/上家|避開這一局提過/);
      if (!(r.summary ?? '').includes('(respondLead)') || /區間判斷|兩個世界/.test(`${r.rule}${r.plain}`)) continue;
      shown++;
      expect(r.plain).toMatch(/上家|避開這一局提過|三個隊長|切成差不多大|支持過成功的隊|尾家表態/);
      expect(unknownTeamSteps(r.summary!)).toEqual([]);
      expect(r.plain).not.toMatch(/%|\d\.\d|respond/);
    }
    expect(shown).toBeGreaterThan(5);
  });
});

describe('每一條規則各自的位元（respondLeadOff 關掉其他的）', () => {
  const NONE = RULES_ALL;
  const teamsOf = (obs: PlayerObservation): string[][] => teamsWithMe(TABLES.機器人桌, obs, obs.currentRound === 1 ? 3 : 4);
  const whys = (s: Spot, rules: number, table = '機器人桌'): Set<string> => {
    const { obs } = observe(s);
    const set = respondSet({ ...TABLES[table], respondLeadOff: RULES_ALL & ~rules }, obs, teamsOf(obs));
    return new Set(teamsOf(obs).map((t) => set?.why(t) ?? 'ok'));
  };
  const spot = (record: string[], seat: string, roles = '642305'): Spot => ({ roles, record, seat });
  it('只開一條：說得出來的原因就只有那一條的', () => {
    const cases: [number, Spot, string[]][] = [
      [RULE_IDENTICAL, T15c, ['copy']],
      [RULE_SWAP, T15a, ['copy']],
      [RULE_IDENTITY, T26a, ['oppose', 'reversed', 'extend', 'respect', 'span']],
      [RULE_UNNAMED, T26a, ['unnamed']],
      [RULE_CARRIED, T15e, ['carried']],
      [RULE_CORE, { roles: '174896', record: ['147', '258', '369', '480', '569', 'ooo', '3569', '1679', '5689'], seat: '9' }, ['core']],
    ];
    for (const [rule, s, may] of cases) {
      const got = [...whys(s, rule)].filter((w) => w !== 'ok');
      expect(got.every((w) => may.includes(w)), `${rule} ${got.join()}`).toBe(true);
      expect(got.length, String(rule)).toBeGreaterThan(0);
      for (const w of whys(s, RULES_ALL & ~rule)) if (rule === RULE_UNNAMED || rule === RULE_CARRIED || rule === RULE_CORE) expect(may, String(rule)).not.toContain(w);
    }
    for (const rule of [RULE_SUPPORT, RULE_STANCE, RULE_FLOOR]) for (const s of [T26a, T15a, T15c, T15e]) expect([...whys(s, rule)], String(rule)).toEqual(['ok']);
  });
  it('重派一模一樣、只換隊長分得開', () => {
    const { obs } = observe(T15a);
    const seats = (d: string): string[] => [...d].map((c) => obs.allPlayerIds[(Number(c) + 9) % 10]);
    const at = (rules: number, team: string): string | null => respondSet({ ...TABLES.機器人桌, respondLeadOff: RULES_ALL & ~rules }, obs, teamsOf(obs))!.why(seats(team));
    expect(at(RULE_SWAP, '2679')).toBe('copy'); // 2678 把隊長 8 換成 9
    expect(at(RULE_IDENTICAL, '2679')).toBe(null);
  });
  it('g 單獨開：只對自己的隊員反對的隊長照「像紅方」回應', () => {
    const s: Spot = { roles: '390651', record: ['169 69-'], seat: '2' };
    const { obs } = observe(s);
    expect(respondRead({ ...TABLES.機器人桌, respondLeadOff: RULES_ALL & ~RULE_REJECTED }, obs)[0].rejected).toBe(true);
    expect([...whys(s, RULE_REJECTED)].filter((w) => w !== 'ok')).toEqual(['oppose']);
    expect([...whys(T26a, RULE_REJECTED)]).toEqual(['ok']);
  });
  it('只剩骨架（沒有一條規則有作用）= 整個沒開：每一條單獨量的時候沒有共同的部分', () => {
    const bare = { respondLead: 15, respondLeadOff: RULES_ALL & ~RULE_STANCE }; // f 還要 `respondLead` 位元 32
    const spots: Spot[] = [T26a, T15a, T15c, T15e, { roles: '390651', record: ['169 69-'], seat: '2' }, { roles: '137250', record: ['147', '258'], seat: '3' },
      { roles: '174896', record: ['147', '258', '369', '480', '569', 'ooo', '3569', '1679', '5689'], seat: '9' }, { roles: '390645', record: ['126', '237', '348'], seat: '4' }];
    for (const s of spots) for (const [w, t] of Object.entries(TABLES)) for (const seed of ['s0', 's1', 's2']) {
      expect(send(s, { ...t, ...bare }, NAMES[0], seed), `${w} ${s.record.join()} ${seed}`).toBe(send(s, { ...t, respondLead: 0 }, NAMES[0], seed));
    }
  });
  it('舊的 exactCopy93 只有「不只換隊長」那一位開著時才讓開', () => {
    const { obs } = observe(T15a);
    const on = (off: number): boolean => respondOwnsCopy({ ...TABLES.機器人桌, respondLeadOff: off }, obs);
    expect([on(0), on(RULES_ALL & ~RULE_SWAP), on(RULE_SWAP), on(RULES_ALL & ~RULE_IDENTITY)]).toEqual([true, true, false, false]);
    expect(respondOwnsCopy({ ...TABLES.機器人桌, respondLead: 0 }, obs)).toBe(false);
  });
  it('全部關 = 整個沒開', () => {
        expect(parseTuningFlag('respondLeadOff=5')).toEqual({ respondLeadOff: 5 });
    expect(() => parseTuningFlag('respondLeadOff=1024')).toThrow();
    for (const t of Object.values(TABLES)) for (const s of [T26a, T15a, T15c]) {
      expect(respondApplies({ ...t, respondLeadOff: NONE }, observe(s).obs)).toBe(false);
      expect(send(s, { ...t, respondLeadOff: NONE })).toBe(send(s, { ...t, respondLead: 0 }));
    }
  });
});
