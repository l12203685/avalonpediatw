/**
 * 派西第 3 局起：不看後驗有沒有被改到（`percivalFlowLate` 位元 8）、派梅林照 θ 代價（位元 16）、第 4 局 1:2 的「最多一個不確定的人」（#590）。
 *
 * 百科〈派西維爾〉（wiki-176）〈思考 SOP〉：派 A 拇指＝信 A 梅 B 娜的最佳組合、派 B……、不派 A、B——不分第幾局、也不分有沒有拇指派過隊。
 * 〈聽牌與決勝局〉（wiki-207）一【邏輯】1:2 的第 4 局「可以容許一人不確定；兩個壞人就會輸」；二【經驗】藍方聽牌「選公開資訊推得出來的組合。
 * 組合有理由，也是在保護梅林」「公開資訊會派錯時，先利用藍方的容錯，用最小幅度修正」；派西「保護梅林、不要出賣資訊來源」。
 * `docs/ai/PERCIVAL_CALIBRATION.md`：「一般能不派梅林就盡量不派」（θ）。局面都是編的（只有座位）；牌譜寫法見 `scenarios/scenarioSuite.ts`。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING as DEFAULTS, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { tuningForOpponent } from './humanProfile';
import { ForwardAgent } from './forward/ForwardAgent';
import { withSeededRandom } from './benchmark/agreement';
import { bayesOptionsOf, bayesTeamRedsBelow, flowReadFired } from './belief/BayesBelief';
import { percivalRead39, percivalThumbPlan39 } from './BlueRound39Percival';
import {
  PERCIVAL_DECIDING_NEAR, PERCIVAL_DECIDING_SAME, PERCIVAL_FLOW_MERLIN_SLOT, PERCIVAL_FLOW_ROBUST_TOL, PERCIVAL_LATE_ALWAYS, PERCIVAL_LATE_UNSURE, percivalFlowLeadApplies, percivalFlowLeadRoute, percivalFlowLeadStats, percivalFlowLeadTeam, percivalFlowPick,
  percivalFlowPlain, percivalThumbSeatApplies, percivalThumbSeatCheck, percivalThumbSeatPlain,
} from './PercivalFlowLead';
import { PERCIVAL_LATE_THETA, percivalThetaLate } from './PercivalThumbs';
import { R4_MATCH_POINT_EPS } from './GoodRound5';
import { answerScenario, buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { AgentAction, PlayerObservation } from './types';
import { PERCIVAL_STANCE_OFF } from './PercivalStance';

/** 這個檔案驗的是站邊（`percivalStance`，#678）之前就有的那幾層，所以把站邊那一組關掉；預設（全部打開）的答案在 `PercivalStance.test.ts`。 */
const DEFAULT_AGENT_TUNING: AgentTuning = { ...DEFAULTS, ...PERCIVAL_STANCE_OFF };

vi.setConfig({ testTimeout: 240_000 });

/** 前向流程替每一個候選隊算角色加減分時，有幾個候選隊算到「帶比較像梅林的那根」「帶比較像莫甘娜的那根」（照原本的函式算，只多記一筆）。 */
const bias = vi.hoisted(() => ({ on: false, n: 0, withA: 0, withB: 0 }));
vi.mock('./forward/RoleStrategy', async (orig) => {
  const real = await orig<typeof import('./forward/RoleStrategy')>();
  return {
    ...real,
    applyRoleBias: (...args: Parameters<typeof real.applyRoleBias>) => {
      if (bias.on) {
        bias.n += 1;
        if (args[3].teamIncludesPercivalA) bias.withA += 1;
        if (args[3].teamIncludesPercivalB) bias.withB += 1;
      }
      return real.applyRoleBias(...args);
    },
  };
});

const T = (late: number, over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, percivalFlowLate: late, ...over });
/** 全開（預設）。 */
const NEW = T(31);
/** 這幾題的前提（哪一隊比較乾淨、派西的讀法改到後驗沒有）是照「一份證據只算一次」（`evidenceOnce`，#678）之前的後驗搭的：前提用這一份驗，派的隊照預設驗。 */
const PRE = T(31, { evidenceOnce: 0 });
/** #601 當時的預設：只有第 3 局照兩個世界。 */
const OLD = T(1);
const id = (c: string): string => (c === '0' ? 'P10' : `P${c}`);
const ids = (t: string): string[] => [...t].map(id);
const ch = (x: string): string => (x === 'P10' ? '0' : x.slice(1));
const seats = (team: readonly string[]): string => team.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
const PROB_WORDS = /[0-9]+%|成[）)，；]|機會|機率|估計|分數最高|排第/;

type Ask = { kind: 'team'; seat: string } | { kind: 'vote'; seat: string; team: string };
interface Sc { roles: string; record: string[] }
function built(s: Sc, ask: Ask) {
  return buildScenario({ id: 'theta-late', cls: 'x', title: '', source: '', roles: s.roles, record: s.record, ask, expect: [] } as never);
}
function obsOf(s: Sc, ask: Ask): PlayerObservation {
  const o = observationOf(built(s, ask));
  return { ...o, seatTeam: o.myTeam };
}
function act(obs: PlayerObservation, tuning: AgentTuning, seed = 'theta-late'): AgentAction {
  return withSeededRandom(seed, () => {
    const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning);
    agent.onGameStart(obs);
    return agent.act(obs);
  });
}
const teamOf = (a: AgentAction): string => (a.type === 'team_select' ? seats(a.teamIds) : `(${a.type})`);
const select = (team: string): AgentAction => ({ type: 'team_select', teamIds: ids(team) });

// roles = 刺客／莫甘娜／莫德雷德／奧伯倫／派西維爾／梅林 的座位。
/** 第 3 局 2:0（好人兩勝）：5 家派西當隊長，拇指 2（梅林）、7（莫甘娜）。第 1 局 2、3、6 成功（2 派的），第 2 局 1、2、3、6 成功。 */
const S20: Sc = { roles: '970452', record: ['123', '236 1+ 5+ 8+', 'ooo', '1236 7+', '1236 5+ 8+', 'oooo', '0>8 o'] };
/** 第 4 局 2:1（好人兩勝）：7 家派西當隊長，拇指 3（梅林）、9（莫甘娜）。2、3、5 成功；2、3、5、4 一張失敗；2、3、5、6 成功；兩次湖。 */
const S21: Sc = { roles: '491073', record: ['125', '235 6+ 7+ 8+', 'ooo', '2356', '2354 9+ 0+', 'ooox', '0>2 o', '2356 7+', '2356 7+ 8+', 'oooo', '2>4 x'] };
/** 第 3 局 1:1：5 家派西當隊長，拇指 8（梅林）、9（莫甘娜）都還沒當過隊長。 */
const S11: Sc = { roles: '193058', record: ['124', '246 5+ 7+ 8+', 'ooo', '2463', '2461 3+ 9+', 'ooox', '0>6 o'] };
/**
 * 第 4 局 2:1 的強制局（第 5 次提議）：9 家派西當隊長，拇指 7（莫甘娜）、8（梅林）。2、3、6 成功；2、3、6、4 一張失敗；2、3、5、8 成功
 * （8 上過沒有失敗牌的任務）；第 4 局前四次提議都被否決。
 */
const S21F: Sc = { roles: '471098', record: ['123', '236 1+ 5+ 8+', 'ooo', '2364 9+ 0+', 'ooox', '0>2 o', '2358 6+ 7+', 'oooo', '2>4 x', '23569', '23568', '23567', '23568'] };
/** 站長優先 spot「藍紅紅＋二湖後第四局」：8 家派西當隊長（1:2），拇指 1（梅林）、4（莫甘娜）。 */
const BRR: Sc = { roles: '749081', record: ['123', '236 1+ 5+ 8+', 'ooo', '2365', '2364 7+ 9+', 'ooox', '0>3 o', '2356', '2356 1+', '2367 9+ 0+ 4+', 'ooox', '3>7 x'] };

describe('percivalFlowLate bits 8 / 16: scope', () => {
  it('bit values; percivalThetaLate only from R3, 10 players, two thumbs, the flow pick on', () => {
    expect(PERCIVAL_LATE_ALWAYS).toBe(8);
    expect(PERCIVAL_LATE_THETA).toBe(16);
    const o = obsOf(S20, { kind: 'team', seat: '5' });
    expect(o.currentRound).toBe(3);
    expect(percivalThetaLate(NEW, o)).toBe(true);
    expect(percivalThetaLate(T(16), o)).toBe(true);
    expect(percivalThetaLate(T(15), o)).toBe(false);
    expect(percivalThetaLate(T(31, { percivalFlowLead: 0 }), o)).toBe(false);
    for (const r of [1, 2]) expect(percivalThetaLate(NEW, { ...o, currentRound: r })).toBe(false);
    expect(percivalThetaLate(NEW, { ...o, myRole: 'loyal' })).toBe(false);
    expect(percivalThetaLate(NEW, { ...o, playerCount: 9 })).toBe(false);
    expect(percivalThetaLate(NEW, { ...o, knownWizards: [o.knownWizards![0]] })).toBe(false);
    // 拇指那一格的檢查：同一個範圍，而且要是自己當隊長、好人座位。
    expect(percivalThumbSeatApplies(NEW, o)).toBe(true);
    expect(percivalThumbSeatApplies(T(15), o)).toBe(false);
    expect(percivalThumbSeatApplies(NEW, { ...o, currentLeader: 'P6' })).toBe(false);
    expect(percivalThumbSeatApplies(NEW, { ...o, gamePhase: 'team_vote' })).toBe(false);
    expect(percivalThumbSeatApplies(NEW, { ...o, publicLoyalView: true })).toBe(false);
  });
});

/** 有自己、剛好帶一根拇指、人數對的每一隊。 */
function oneThumbTeams(o: PlayerObservation): string[][] {
  const me = o.myPlayerId;
  const th = o.knownWizards ?? [];
  const size = o.currentRound === 3 ? 4 : 5;
  const others = o.allPlayerIds.filter((x) => x !== me);
  const out: string[][] = [];
  const walk = (start: number, cur: string[]): void => {
    if (cur.length === size) { if (cur.filter((x) => th.includes(x)).length === 1) out.push(cur); return; }
    for (let i = start; i < others.length; i++) walk(i + 1, [...cur, others[i]]);
  };
  walk(0, [me]);
  return out;
}

/** 帶一根拇指的每一隊都過一次拇指那一格的檢查（不加拇指、最多換一格、照選定的世界和 θ、過 C6、說明照實寫），回傳每種情況出現幾次。 */
function checkSeats(o: PlayerObservation) {
  const p = percivalFlowPick(NEW, o)!;
  const [A, B] = p.worlds.thumbs;
  const seen = { keepExplained: 0, keepTheta: 0, swapMerlin: 0, swapMorgana: 0, gated: 0, asClean: 0 };
  for (const base of oneThumbTeams(o)) {
    const c = percivalThumbSeatCheck(NEW, o, base);
    const s0 = p.scoreOf(base);
    // 本來就不能派的隊（確定紅、鐵邏輯）不管，交給後面的鐵邏輯那一步。
    if (!s0) { expect(c, seats(base)).toBeNull(); continue; }
    expect(c, seats(base)).not.toBeNull();
    const X = base.includes(A) ? A : B;
    const kX = X === A ? 0 : 1;
    const kO = kX === 0 ? 1 : 0;
    expect(c!.thumb).toBe(X);
    expect(c!.blueMatch).toBe(true);
    // 只換拇指那一格，換上來的不是拇指，自己還在。
    expect(c!.team.includes(o.myPlayerId)).toBe(true);
    if (c!.swapIn === null) expect(c!.team).toEqual(base);
    else {
      expect([A, B]).not.toContain(c!.swapIn);
      expect(seats(c!.team)).toBe(seats(base.map((x) => (x === X ? c!.swapIn! : x))));
      expect(p.scoreOf(c!.team)).not.toBeNull();
      // C6：換完的隊忠臣只看公開資訊也派得出來；原本的隊自己就過不了時，不會更說不通。
      if (p.publicBlock(base) === null) expect(p.publicBlock(c!.team), seats(base)).toBeNull();
      // 換完的隊沒有拇指：再檢查一次不會再動。
      expect(percivalThumbSeatCheck(NEW, o, c!.team)).toBeNull();
    }
    const even = Math.abs(p.worlds.weight[0] - p.worlds.weight[1]) < 1e-9;
    const believedMorgana = !even && p.worlds.weight[kX] < p.worlds.weight[kO];
    expect(c!.why).toBe(even ? 'even' : believedMorgana ? 'morgana' : 'merlin');
    const legalSwaps = o.allPlayerIds.filter((y) => !base.includes(y) && y !== A && y !== B).map((y) => base.map((x) => (x === X ? y : x))).filter((t) => p.scoreOf(t) !== null);
    const openSwaps = legalSwaps.filter((t) => p.publicBlock(t) === null);
    // 比較相信他是莫甘娜：那個世界裡換了比較乾淨就換（公開資訊會派錯時用最小幅度修正）。
    // 比較相信他是梅林（或分不出來）：留著他乘 θ；有公開理由（隊裡留著一整支他上過、沒出失敗牌的任務隊）不打折。
    const k = believedMorgana ? kO : kX;
    const theta = believedMorgana || c!.explained ? 1 : PERCIVAL_FLOW_MERLIN_SLOT;
    const gain = (t: readonly string[]): boolean => p.scoreOf(t)!.clean[k] > s0.clean[k] * theta + 1e-9;
    const swaps = openSwaps.some(gain) || p.publicBlock(base) === null ? openSwaps : legalSwaps;
    expect(c!.swapIn !== null, seats(base)).toBe(swaps.some(gain));
    // C6 真的管到人選：只比乾淨會換上來的人，忠臣只看公開資訊派不出來，所以換別人（或留著原本的隊）。
    if (swaps === openSwaps && legalSwaps.some((t) => p.publicBlock(t) !== null && gain(t))) seen.gated++;
    if (believedMorgana) { if (c!.swapIn) seen.swapMorgana++; } else if (c!.explained) { expect(c!.swapIn).toBeNull(); seen.keepExplained++; } else if (c!.swapIn) seen.swapMerlin++; else seen.keepTheta++;
    // 掛點：照檢查的結果換；位元 16 關著（#601 的預設）原樣回傳。
    const a = select(seats(base));
    const led = percivalFlowLeadTeam(NEW, o, a, { record: false });
    expect(teamOf(led)).toBe(seats(c!.team));
    if (c!.swapIn === null) expect(led).toBe(a);
    expect(percivalFlowLeadTeam(OLD, o, a, { record: false })).toBe(a);
    expect(percivalFlowLeadTeam(T(15), o, a, { record: false })).toBe(a);
    // 理由：只講邏輯、不寫機率；沒換就沒有理由要寫。
    const txt = percivalThumbSeatPlain(o, c!);
    if (c!.swapIn === null || believedMorgana) expect(c!.asClean).toBe(false);
    if (c!.swapIn === null) { expect(txt).toBeNull(); continue; }
    expect(txt!.plain).not.toMatch(PROB_WORDS);
    expect(txt!.plain).toContain('藏梅林優先');
    expect(txt!.plain).toContain(`${ch(X)}家`);
    expect(txt!.plain).toContain(believedMorgana ? '莫甘娜' : '能不派梅林就不派');
    if (believedMorgana) expect(txt!.plain).not.toContain('比較沒把握');
    else {
      // 他是梅林的世界裡，換完一樣穩就寫一樣穩；不然照實寫「比較沒把握」（靠 θ 才換）。
      const same = p.scoreOf(c!.team)!.clean[kX] > s0.clean[kX] - 1e-9;
      expect(c!.asClean, seats(base)).toBe(same);
      if (same) seen.asClean++;
      expect(txt!.plain).toContain(`換成${ch(c!.swapIn)}家${same ? '這隊一樣穩' : '比較沒把握，但比讓刺客看出梅林划算'}`);
      expect(txt!.plain.includes('兩根拇指還分不出來')).toBe(even);
    }
  }
  return seen;
}

describe('the thumb-seat check at blue two wins (bit 16; wiki-207 二): the public team is the base, only the thumb seat is looked at', () => {
  for (const [name, s, seat, forced] of [['R3 2:0', S20, '5', false], ['R4 2:1', S21, '7', false], ['R4 2:1 forced (5th proposal)', S21F, '9', true]] as const) {
    it(`${name}: every team with one thumb — never adds a thumb, changes one seat at most, and follows the committed world and θ`, () => {
      const o = obsOf(s, { kind: 'team', seat });
      expect(percivalFlowLeadApplies(NEW, o)).toBe(false);
      expect(percivalFlowLeadRoute(NEW, o)).toBe('seat');
      expect(percivalFlowLeadRoute(OLD, o)).toBeNull();
      const p = percivalFlowPick(NEW, o)!;
      // 好人兩勝時照樣藏梅林優先（開藍就直接進刺殺，開紅還有容錯），強制局也一樣：派梅林付 θ、C6 也要過，不是「只看開不開藍」。
      expect(p.worlds.forced).toBe(forced);
      expect(p.worlds.onlyWin).toBe(false);
      expect(p.slot).toEqual([PERCIVAL_FLOW_MERLIN_SLOT, PERCIVAL_FLOW_MERLIN_SLOT]);
      const seen = checkSeats(o);
      // 三種情況都出現過：有公開理由的梅林留著、沒有公開理由的梅林換掉、比較像莫甘娜的換掉；C6 也真的管到人選（強制局一樣）。
      for (const k of ['keepExplained', 'swapMerlin', 'swapMorgana', 'gated'] as const) expect(seen[k], k).toBeGreaterThan(0);
    });
  }

  it('the two thumbs cannot be told apart (same public record): whichever is on the team is treated as if he were Merlin — kept only when hiding him costs more than θ', () => {
    // 9、0 家（拇指）的公開紀錄一模一樣：都沒派過、沒上過任務。1、2、3 成功；1、2、3、4 成功。
    const o = {
      myPlayerId: 'P5', myRole: 'percival', knownWizards: ['P9', 'P10'], myTeam: 'good', seatTeam: 'good', playerCount: 10,
      allPlayerIds: Array.from({ length: 10 }, (_, i) => `P${i + 1}`), knownEvils: [], currentRound: 3, currentLeader: 'P5', gamePhase: 'team_select', failCount: 0,
      questResults: ['success', 'success'],
      questHistory: [{ round: 1, team: ids('123'), result: 'success', failCount: 0 }, { round: 2, team: ids('1234'), result: 'success', failCount: 0 }],
      voteHistory: [], lakeHistory: [], myLakeResults: [], proposedTeam: [],
    } as unknown as PlayerObservation;
    const seen = checkSeats(o);
    expect(seen.swapMerlin).toBeGreaterThan(0);
    expect(seen.keepTheta).toBeGreaterThan(0);
    expect(seen.swapMorgana).toBe(0);
  });

  it('R4 2:1 after a two-fail mission: the reds left over cannot sink the team, so Merlin comes off at no cost — and the text says "just as safe", not "less certain"', () => {
    // 4 家派西當隊長，拇指 5（梅林）、6（莫甘娜）。第 1 局 7、8、9 兩張失敗；第 2 局 1、2、3、4 成功；第 3 局 1、2、3、0 成功。
    // 5 是梅林的世界：7、8、9 至少兩紅、6 是紅，1、2、3、0 最多一紅；第 4 局要兩張失敗才失敗。
    const o = obsOf({ roles: '768945', record: ['789 1+ 2+ 6+', 'xxo', '1234 5+ 0+', 'oooo', '0>1 o', '1230 4+ 5+', 'oooo', '1>2 o'] }, { kind: 'team', seat: '4' });
    const p = percivalFlowPick(NEW, o)!;
    const k = p.worlds.thumbs.indexOf('P5');
    expect(p.worlds.weight[k]).toBeGreaterThan(0.5);
    const c = percivalThumbSeatCheck(NEW, o, ids('12345'))!;
    expect(c).toMatchObject({ thumb: 'P5', why: 'merlin', explained: false, swapIn: 'P10', asClean: true });
    for (const t of [ids('12345'), c.team]) expect(p.scoreOf(t)!.clean[k], seats(t)).toBeCloseTo(1, 12);
    const txt = percivalThumbSeatPlain(o, c)!.plain;
    expect(txt).toContain('換成0家這隊一樣穩');
    expect(txt).not.toContain('比較沒把握');
    expect(checkSeats(o).asClean).toBeGreaterThan(0);
  });

  it('a thumb the public certainty layer already knows is good costs nothing: he stays, even with no clean mission team of his on it', () => {
    // 第 2 局 1、2、3、4 四張失敗：四個紅都確定了，拇指 6 公開就是鐵藍；6 沒有上過成功的任務。
    const o = obsOf({ roles: '123456', record: ['789 1+ 2+ 3+', 'ooo', '1234 7+ 8+', 'xxxx', '0>7 o', '1237', '7890 1+ 5+', 'oooo', '7>8 o'] }, { kind: 'team', seat: '5' });
    expect(o.currentRound).toBe(4);
    const p = percivalFlowPick(NEW, o)!;
    expect(p.slot[p.worlds.thumbs.indexOf('P6')]).toBe(1);
    const c = percivalThumbSeatCheck(NEW, o, ids('56789'))!;
    expect((o.questHistory ?? []).some((h) => h.result === 'success' && h.team.includes('P6'))).toBe(false);
    expect(c).toMatchObject({ thumb: 'P6', why: 'merlin', explained: true, swapIn: null });
    expect(percivalFlowLeadTeam(NEW, o, select('56789'), { record: false })).toEqual(select('56789'));
  });

  it('red two wins with that round\'s bit off (R4 1:2): only whether this mission succeeds — a thumb stays exactly when nobody makes the team steadier', () => {
    const o = obsOf(BRR, { kind: 'team', seat: '8' });
    const off4 = T(31 - 2);
    expect(percivalFlowLeadRoute(off4, o)).toBe('seat');
    const p = percivalFlowPick(NEW, o)!;
    const seen = { keep: 0, swap: 0 };
    for (const base of oneThumbTeams(o)) {
      const s0 = p.scoreOf(base);
      const c = percivalThumbSeatCheck(off4, o, base);
      if (!s0) { expect(c, seats(base)).toBeNull(); continue; }
      const X = c!.thumb;
      const best = Math.max(...o.allPlayerIds.filter((y) => !base.includes(y) && !p.worlds.thumbs.includes(y)).map((y) => p.scoreOf(base.map((x) => (x === X ? y : x)))?.whole ?? -1));
      expect(c!.why).toBe('win');
      expect(c!.blueMatch).toBe(false);
      expect(c!.swapIn !== null, seats(base)).toBe(best > s0.whole + 1e-9);
      if (c!.swapIn === null) { seen.keep++; continue; }
      seen.swap++;
      // 不打折、不分世界：換完就是最穩的那個人選；理由也只講開不開藍，不說藏梅林。
      expect(p.scoreOf(c!.team)!.whole).toBeCloseTo(best, 9);
      const txt = percivalThumbSeatPlain(o, c!)!.plain;
      expect(txt).toContain('這隊只看開不開藍');
      expect(txt).not.toContain('藏梅林');
      expect(txt).not.toMatch(PROB_WORDS);
    }
    expect(seen.keep).toBeGreaterThan(0);
    expect(seen.swap).toBeGreaterThan(0);
  });

  it('no thumb on the team, both thumbs, or the leader not on it: untouched (never adds Merlin by itself)', () => {
    const o = obsOf(S20, { kind: 'team', seat: '5' });
    for (const base of ['1356', '2567', '1236']) {
      expect(percivalThumbSeatCheck(NEW, o, ids(base)), base).toBeNull();
      const a = select(base);
      expect(percivalFlowLeadTeam(NEW, o, a, { record: false })).toBe(a);
    }
  });

  it('diagnostic counter: a swap is counted once; an explain replay (record: false) does not count', () => {
    const o = obsOf(S20, { kind: 'team', seat: '5' });
    const base = oneThumbTeams(o).find((t) => percivalThumbSeatCheck(NEW, o, t)?.swapIn)!;
    const before = percivalFlowLeadStats.seatSwaps;
    percivalFlowLeadTeam(NEW, o, select(seats(base)), { record: false });
    expect(percivalFlowLeadStats.seatSwaps).toBe(before);
    percivalFlowLeadTeam(NEW, o, select(seats(base)));
    expect(percivalFlowLeadStats.seatSwaps).toBe(before + 1);
  });
});

describe('bit 16 replaces the two ad-hoc bonuses for sending the likelier Merlin (from R3 only)', () => {
  const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
  const vote = (round: number, attempt: number, leader: string, team: string[], yes: string[], approved: boolean) => ({
    round, attempt, leader, team, approved, votes: Object.fromEntries(IDS.map((x) => [x, yes.includes(x)])),
  });
  /**
   * 5 家派西、拇指 1、2。第 1 局：1 派過 1、5、6（帶了我；被否決），3 派的 3、1、2 成功（兩根拇指都在上面）；第 2 局 4、6、7、8 一張失敗；
   * 第 3 局第 1 次 9 派的被否決，現在是第 2 次。兩根拇指只差「1 派過我」：讀法略偏 1，信心不到帶拇指的門檻；1 只上過成功的任務。
   */
  const planObs = (round: number): PlayerObservation => ({
    myPlayerId: 'P5', myRole: 'percival', knownWizards: ['P1', 'P2'], myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: round, currentLeader: 'P5', gamePhase: 'team_select', failCount: round === 3 ? 1 : 0,
    questResults: round === 3 ? ['success', 'fail'] : ['success'],
    questHistory: [
      { round: 1, team: ['P3', 'P1', 'P2'], result: 'success', failCount: 0 },
      ...(round === 3 ? [{ round: 2, team: ['P4', 'P6', 'P7', 'P8'], result: 'fail', failCount: 1 }] : []),
    ],
    voteHistory: [
      vote(1, 1, 'P1', ['P1', 'P5', 'P6'], ['P1', 'P5', 'P6'], false),
      vote(1, 2, 'P3', ['P3', 'P1', 'P2'], ['P1', 'P2', 'P3', 'P4', 'P6', 'P7'], true),
      ...(round === 3 ? [
        vote(2, 1, 'P4', ['P4', 'P6', 'P7', 'P8'], ['P4', 'P6', 'P7', 'P8', 'P9', 'P10'], true),
        vote(3, 1, 'P9', ['P9', 'P3', 'P10', 'P6'], ['P9', 'P3', 'P10', 'P6'], false),
      ] : []),
    ],
    lakeHistory: [], myLakeResults: [], proposedTeam: [],
  } as unknown as PlayerObservation);

  it('the forward pipeline scores no team higher for carrying the likelier Merlin from R3 on; the penalty for the likelier Morgana stays; R2 unchanged', () => {
    const count = (o: PlayerObservation, tuning: AgentTuning) => {
      Object.assign(bias, { on: true, n: 0, withA: 0, withB: 0 });
      withSeededRandom('theta-late', () => {
        const h = new HeuristicAgent(o.myPlayerId, undefined, undefined, tuning);
        h.onGameStart(o);
        new ForwardAgent(o.myPlayerId, h).decide(o);
      });
      bias.on = false;
      return { n: bias.n, withA: bias.withA, withB: bias.withB };
    };
    // 第 4 局 2:1，讀法很確定 3 家是梅林、9 家是莫甘娜。
    const r4 = obsOf(S21, { kind: 'team', seat: '7' });
    const before = count(r4, T(15));
    expect(before.withA).toBeGreaterThan(0);
    const now = count(r4, NEW);
    expect(now.n).toBe(before.n);
    expect(now.withA).toBe(0);
    expect(now.withB).toBe(before.withB);
    // 第 2 局：帶比較像梅林的那根照舊加分。
    const r2 = count(planObs(2), NEW);
    expect(r2).toEqual(count(planObs(2), T(15)));
    expect(r2.withA).toBeGreaterThan(0);
  });

  it('percivalThumbPlan39 (hard mode): "only sat on succeeded missions" no longer carries by itself from R3; R2 unchanged', () => {
    const o3 = planObs(3);
    const read = percivalRead39(o3)!;
    expect(read.fav).toBe('P1');
    // 信心不到第 3 局的門檻（0.64）：帶不帶只剩「只上過成功的任務」這一條在決定。
    expect(read.conf).toBeGreaterThan(0.55);
    expect(read.conf).toBeLessThan(0.64);
    const hard = (late: number): AgentTuning => T(late, { percivalCarry39: 1 });
    expect(percivalThumbPlan39(hard(7), o3)!.carryFav).toBe(true);
    expect(percivalThumbPlan39(hard(15), o3)!.carryFav).toBe(true);
    const now = percivalThumbPlan39(hard(31), o3)!;
    expect(now.carryFav).toBe(false);
    expect(now.barred.has('P1')).toBe(true);
    // 預設的軟模式：計畫只改加減分；位元 16 開著時第 3 局起沒有「帶 A」的加分，計畫不再讓比較像梅林的那根有任何好處。
    expect(percivalThumbPlan39(T(31), o3)!.soft).toBe(true);
    expect(percivalThumbPlan39(T(31), o3)!.carryFav).toBe(false);
    // 第 2 局：兩種設定同一個計畫。
    const o2 = planObs(2);
    for (const mode of [1, 3]) {
      const a = percivalThumbPlan39(T(7, { percivalCarry39: mode }), o2)!;
      const b = percivalThumbPlan39(T(31, { percivalCarry39: mode }), o2)!;
      expect(b.carryFav).toBe(a.carryFav);
      expect([...b.barred].sort()).toEqual([...a.barred].sort());
      expect(a.carryFav).toBe(true);
    }
  });
});

/** 派西能派的隊：有自己、人數對、不同時帶兩根拇指、`scoreOf` 算得出來（不帶確定紅、過鐵邏輯）。 */
function legalTeams(o: PlayerObservation, p: NonNullable<ReturnType<typeof percivalFlowPick>>): string[][] {
  const me = o.myPlayerId;
  const size = o.currentRound === 3 ? 4 : 5;
  const others = o.allPlayerIds.filter((x) => x !== me);
  const out: string[][] = [];
  const walk = (start: number, cur: string[]): void => {
    if (cur.length === size) { if (p.scoreOf(cur) !== null) out.push(cur); return; }
    for (let i = start; i < others.length; i++) walk(i + 1, [...cur, others[i]]);
  };
  walk(0, [me]);
  return out;
}

describe('bit 8: from R3 the two-world pick no longer waits for "a thumb has led a team" (wiki-176 思考 SOP)', () => {
  it('R3 1:1, neither thumb has led: without bit 8 the pick is skipped; with it Percival commits to a world and picks inside it', () => {
    const o = obsOf(S11, { kind: 'team', seat: '5' });
    expect(o.currentRound).toBe(3);
    expect(flowReadFired(o, bayesOptionsOf(PRE))).toBe(false);
    expect(percivalFlowLeadApplies(NEW, o)).toBe(true);
    const pre = (late: number): AgentTuning => T(late, { evidenceOnce: 0 });
    expect(percivalFlowLeadRoute(pre(7), o)).toBeNull();
    expect(percivalFlowLeadRoute(pre(23), o)).toBe('seat');
    expect(percivalFlowLeadRoute(pre(15), o)).toBe('worlds');
    expect(percivalFlowLeadRoute(NEW, o)).toBe('worlds');
    const p = percivalFlowPick(NEW, o)!;
    expect(p.worlds.onlyWin).toBe(false);
    expect(p.committed).not.toBeNull();
    // 1:1 沒有一方兩勝：區間判斷法照走（和忠臣一樣）。
    expect(p.interval).not.toBeNull();
    const k = p.committed!;
    const [A, B] = p.worlds.thumbs;
    const mer = k === 0 ? A : B;
    const mor = k === 0 ? B : A;
    // 選了世界：不帶那個世界的莫甘娜；帶那個世界的梅林要付 θ（公開資訊沒認定他鐵藍）。
    expect(p.team).not.toContain(mor);
    expect(p.slot[k]).toBe(PERCIVAL_FLOW_MERLIN_SLOT);
    const mine = p.scoreOf(p.team)!;
    const value = (s: NonNullable<ReturnType<typeof p.scoreOf>>): number => s.clean[k] * (s.team.includes(mer) ? p.slot[k] : 1);
    // 這隊在選定的世界裡（算進 θ）不輸任何一隊太多：C4／C7 只在差不多好的隊裡挑。
    const top = Math.max(...legalTeams(o, p).filter((t) => !t.includes(mor) && p.publicBlock(t) === null).map((t) => value(p.scoreOf(t)!)));
    expect(value(mine)).toBeGreaterThan(top - 0.1);
    // 整個代理人：就是這一隊；位元 8 關著（7）時不是從這裡來的。
    expect(teamOf(act(o, NEW))).toBe(seats(p.team));
    expect(teamOf(percivalFlowLeadTeam(NEW, o, select('1235'), { record: false }))).toBe(seats(p.team));
    expect(teamOf(percivalFlowLeadTeam(pre(7), o, select('1235'), { record: false }))).toBe('1235');
    const txt = percivalFlowPlain(o, percivalFlowPick(NEW, o, { loyalView: true })!).plain;
    expect(txt).toContain('兩個世界');
    expect(txt).not.toMatch(PROB_WORDS);
  });

  it('R1 / R2 are untouched: same route, same team, same vote with and without the new bits (Spot 2 / Spot 3 records included)', () => {
    const SPOT2 = ['137', '249', '359', '479'];
    const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
    const R1 = S11.record.slice(0, 1);
    const R2 = S11.record.slice(0, 3);
    const cases: [string, Sc, Ask][] = [
      // Spot 3：5 家派西第 2 局第 1 次提議（拇指 3、6）。答案釘在 `PercivalSpot3Bayes.test.ts`、`IntervalView.test.ts`。
      ['Spot 3 (2-1 lead)', { roles: '764953', record: SPOT3 }, { kind: 'team', seat: '5' }],
      // Spot 2 的牌譜：5 家派西第 1 局第 5 次提議（強制局）。
      ['Spot 2 record (1-5 lead)', { roles: '324059', record: SPOT2 }, { kind: 'team', seat: '5' }],
      // 第 2 局第 1 次提議，兩根拇指（8、9）都還沒派過隊。
      ['2-1 lead, no thumb has led', { roles: '195038', record: R2 }, { kind: 'team', seat: '3' }],
      ['1-2 vote', { roles: '193058', record: R1 }, { kind: 'vote', seat: '5', team: '246' }],
      ['2-1 vote, a thumb on the team', { roles: '193058', record: R2 }, { kind: 'vote', seat: '5', team: '2368' }],
      ['2-1 vote, both thumbs on the team', { roles: '193058', record: R2 }, { kind: 'vote', seat: '5', team: '3589' }],
    ];
    for (const [name, sc, ask] of cases) {
      const o = obsOf(sc, ask);
      expect(o.currentRound, name).toBeLessThan(3);
      expect(percivalThetaLate(NEW, o), name).toBe(false);
      expect(percivalThumbSeatApplies(NEW, o), name).toBe(false);
      expect(percivalFlowLeadRoute(NEW, o), name).toBe(percivalFlowLeadRoute(OLD, o));
      expect(percivalFlowLeadRoute(NEW, o), name).not.toBe('seat');
      for (const seed of ['a', 'b', 'c']) expect(act(o, NEW, seed), `${name} ${seed}`).toEqual(act(o, OLD, seed));
    }
  });
});

describe('priority spot「藍紅紅＋二湖後第四局」(R4 1:2, Percival leads 4-1): at most one uncertain seat (wiki-207 一)', () => {
  it('only whether this mission succeeds: the steadiest teams, of those the cleanest (a thumb costs θ there); never both thumbs — here 2、3、6 ＋ himself ＋ one uncertain seat, Merlin stays off', () => {
    const o = obsOf(BRR, { kind: 'team', seat: '8' });
    expect(o.currentRound).toBe(4);
    expect(o.questResults).toEqual(['success', 'fail', 'fail']);
    expect((o.lakeHistory ?? []).length).toBe(2);
    expect(percivalFlowLeadRoute(NEW, o)).toBe('worlds');
    // #601 當時的預設（只開第 3 局）：這一格不走兩個世界挑隊。
    expect(percivalFlowLeadRoute(OLD, o)).toBeNull();
    const p = percivalFlowPick(NEW, o)!;
    expect(p.worlds.cell).toBe('redKey4');
    expect(p.worlds.onlyWin).toBe(true);
    const [A, B] = p.worlds.thumbs;
    expect(p.team.includes(A) && p.team.includes(B)).toBe(false);
    const opts = bayesOptionsOf(NEW);
    const legal = legalTeams(o, p);
    const top = Math.max(...legal.map((t) => p.scoreOf(t)!.whole));
    const mine = p.scoreOf(p.team)!;
    // 先求不讓兩個紅方同車（和最穩的隊差不到 ε）……
    expect(mine.whole).toBeGreaterThanOrEqual(top - R4_MATCH_POINT_EPS - 1e-9);
    expect(mine.whole).toBeCloseTo(bayesTeamRedsBelow(o, p.team, 2, opts)!, 9);
    // ……一樣穩的隊裡，隊上沒有紅的機率最高（「可以容許一人不確定」不是多帶一個也沒差）；帶拇指要乘 θ（這一局的勝算一樣時不讓梅林更好認）。
    const near = legal.filter((t) => p.scoreOf(t)!.whole >= top - R4_MATCH_POINT_EPS);
    const cleanTheta = (t: readonly string[]): number => bayesTeamRedsBelow(o, t, 1, opts)! * (t.includes(A) || t.includes(B) ? PERCIVAL_FLOW_MERLIN_SLOT : 1);
    expect(cleanTheta(p.team)).toBeCloseTo(Math.max(...near.map(cleanTheta)), 9);
    // 這個局面：2、3、6（第 1 局成功）＋自己＋ 5 家（一個不確定的人）。帶 1 家（照讀法是梅林）的 1、2、3、6、8 一樣穩、也更乾淨，
    // 但保護局本來就容許一個不確定的人，不需要把梅林放上隊。
    expect(seats(p.team)).toBe('23568');
    expect(near.map((t) => seats(t))).toContain('12368');
    expect(bayesTeamRedsBelow(o, ids('12368'), 1, opts)!).toBeGreaterThan(bayesTeamRedsBelow(o, p.team, 1, opts)!);
    expect(p.steadiest).toBeNull();
    // 讀法：4 家（派過開紅的 2、3、4、6）是莫甘娜、1 家是梅林。
    expect(p.worlds.thumbs).toEqual(['P1', 'P4']);
    expect(p.worlds.weight[0]).toBeGreaterThan(0.9);
    // 整個代理人派的就是這一隊；白話只講邏輯。
    expect(teamOf(act(o, NEW))).toBe(seats(p.team));
    const txt = percivalFlowPlain(o, percivalFlowPick(NEW, o, { loyalView: true })!).plain;
    expect(txt).toContain('這局開紅就輸');
    expect(txt).toContain('兩個紅方同車');
    expect(txt).not.toMatch(PROB_WORDS);
  });
});

describe('R5 2:2 (both sides on match point; wiki-207 三): two worlds, commit, θ for sending Merlin', () => {
  /** 兩個世界都還在：5 家派西當隊長，拇指 1（梅林）、8（莫甘娜；沒派過隊、沒出過任務）。第 4 局 2、3、4、5、6 五個成功。 */
  const BOTH: Sc = { roles: '789051', record: ['134 2+ 5+ 6+', 'ooo', '2347 1+ 6+', 'ooox', '0>3 x', '3469 1+ 2+', 'ooox', '3>7 x', '23456 1+', 'ooooo', '7>6 o'] };
  /** 只剩一個世界：上面「藍紅紅」那個局面打到 2:2（8 家派的 1、2、3、6、8 五個成功；7 家湖 9 家說紅），9 家派西當隊長，拇指 1、4；4 家確定是莫甘娜。 */
  const ONE: Sc = { roles: '745091', record: [...BRR.record, '12368 9+', 'ooooo', '7>9 x'] };

  it('both worlds alive: commits to one, never sends its Morgana, and Merlin rides only when the team is enough cleaner to pay θ', () => {
    const o = obsOf(BOTH, { kind: 'team', seat: '5' });
    expect(o.currentRound).toBe(5);
    expect(o.questResults!.filter((r) => r === 'success').length).toBe(2);
    expect(percivalFlowLeadRoute(NEW, o)).toBe('worlds');
    expect(percivalFlowLeadRoute(OLD, o)).toBeNull();
    const p = percivalFlowPick(NEW, o)!;
    // 2:2 不是「只看開不開藍」：開藍就直接進刺殺，任務和藏梅林一起決定。
    expect(p.worlds.onlyWin).toBe(false);
    expect(p.worlds.alive).toEqual([true, true]);
    expect(p.committed).not.toBeNull();
    const k = p.committed!;
    const [A, B] = p.worlds.thumbs;
    const mer = k === 0 ? A : B;
    const mor = k === 0 ? B : A;
    expect(p.team).not.toContain(mor);
    expect(p.slot[k]).toBe(PERCIVAL_FLOW_MERLIN_SLOT);
    // 照派剛過的 2、3、4、5、6：帶梅林的 1、2、3、4、5 只乾淨一點點，不值得付 θ（隊裡有第 1 局的 1、3、4，但多了兩個人，不算照派）。
    expect(seats(p.team)).toBe('23456');
    expect(p.repeats).toBe(false);
    expect(p.scoreOf(ids('12345'))!.clean[k]).toBeGreaterThan(p.scoreOf(p.team)!.clean[k]);
    // 有一方兩勝時不走區間判斷法（忠臣也不走）：開紅就輸，照那個世界整體的讀法挑，不只照比較重的那條路。
    expect(p.interval).toBeNull();
    const value = (t: readonly string[]): number => { const x = p.scoreOf(t)!; return x.clean[k] * (t.includes(mer) ? p.slot[k] : 1) * x.bonus; };
    const pool = legalTeams(o, p).filter((t) => !t.includes(mor) && p.publicBlock(t) === null);
    // C4／C7 只在差不多好的隊裡挑：付完 θ 之後，不輸任何一隊太多（帶梅林、不帶梅林都比）。
    expect(value(p.team)).toBeGreaterThanOrEqual(Math.max(...pool.map(value)) * (1 - PERCIVAL_FLOW_ROBUST_TOL) - 1e-9);
    expect(teamOf(act(o, NEW))).toBe(seats(p.team));
    const txt = percivalFlowPlain(o, percivalFlowPick(NEW, o, { loyalView: true })!).plain;
    expect(txt).toContain('兩個世界');
    expect(txt).not.toMatch(PROB_WORDS);
  });

  it('only one world left (Morgana is proven): nothing to commit to; every team without Merlin is clearly less clean, so he rides (a red mission loses for certain)', () => {
    const o = obsOf(ONE, { kind: 'team', seat: '9' });
    expect(o.currentRound).toBe(5);
    expect(percivalFlowLeadRoute(NEW, o)).toBe('worlds');
    const p = percivalFlowPick(NEW, o)!;
    expect(p.worlds.onlyWin).toBe(false);
    expect(p.worlds.thumbs).toEqual(['P1', 'P4']);
    expect(p.worlds.alive).toEqual([true, false]);
    expect(p.committed).toBeNull();
    expect(p.team).not.toContain('P4');
    expect(p.slot[0]).toBe(PERCIVAL_FLOW_MERLIN_SLOT);
    // 只照 θ 打折的話會派不帶梅林的 2、3、6、8、9；那隊明顯比較沒把握，決勝局不換（#669 第 1 輪審查）。
    const clean = (t: readonly string[]): number => p.scoreOf(t)!.clean[0];
    const all = legalTeams(o, p);
    const max = Math.max(...all.map(clean));
    const noMerlin = Math.max(...all.filter((t) => !t.includes('P1')).map(clean));
    expect(noMerlin).toBeLessThan(max * PERCIVAL_DECIDING_NEAR);
    const q = percivalFlowPick(PRE, o)!;
    const was = legalTeams(o, q).map((t) => ({ t, c: q.scoreOf(t)!.clean[0] }));
    expect(Math.max(...was.filter((x) => !x.t.includes('P1')).map((x) => x.c))).toBeGreaterThan(Math.max(...was.map((x) => x.c)) * PERCIVAL_FLOW_MERLIN_SLOT);
    expect(q.team).toContain('P1');
    expect(p.team).toContain('P1');
    expect(clean(p.team)).toBeGreaterThanOrEqual(max * PERCIVAL_DECIDING_NEAR - 1e-9);
    expect(teamOf(act(o, NEW))).toBe(seats(p.team));
    expect(teamOf(act(o, OLD))).toContain('1');
    const txt = percivalFlowPlain(o, percivalFlowPick(PRE, o, { loyalView: true })!).plain;
    expect(txt).toContain('已經分出來');
    expect(txt).toContain('不帶他的隊沒有這隊穩');
    expect(txt).not.toContain('這隊還是最好');
    expect(txt).not.toMatch(PROB_WORDS);
  });
});

describe('Percival as a voter from R3 on: his votes already follow his own two-world posterior — unchanged by the new bits', () => {
  /** [名稱, 局面, 誰投、投哪一隊, 預期（true = 贊成）]。只有座位。 */
  const R5: string[] = [...BRR.record, '12368 5+', 'ooooo', '7>9 o'];
  const cases: [string, Sc, { seat: string; team: string }, boolean][] = [
    // 第 3 局 1:1（一張失敗就開紅）。7 家派西，拇指 8、9。
    ['R3 1:1 both thumbs on the team: one of them is Morgana, so the mission can fail (wiki-176 兩根拇指同隊必有莫甘娜)', { roles: '193078', record: S11.record }, { seat: '7', team: '5689' }, false],
    ['R3 1:1 on a team with no thumb: nothing shows a red on it', { roles: '193078', record: S11.record }, { seat: '7', team: '2567' }, true],
    // 第 4 局 1:2（要兩張失敗；wiki-207 一「不讓兩個壞人同車」）。5 家派西，拇指 1、4；7 家被湖宣告是紅。
    ['R4 1:2 clean five, off the team: one more approval sends it (外白)', { roles: '749051', record: BRR.record }, { seat: '5', team: '12368' }, true],
    ['R4 1:2 on the team, one uncertain seat at most', { roles: '749051', record: BRR.record }, { seat: '5', team: '23568' }, true],
    ['R4 1:2 the thumb he reads as Morgana and the lake-declared red together', { roles: '749051', record: BRR.record }, { seat: '5', team: '34678' }, false],
    ['R4 1:2 both thumbs', { roles: '749051', record: BRR.record }, { seat: '5', team: '12348' }, false],
    // 第 5 局 2:2（一張失敗就開紅）。
    ['R5 2:2 the five who just passed R4 with no fail card', { roles: '749051', record: R5 }, { seat: '5', team: '12368' }, true],
    ['R5 2:2 the thumb he reads as Morgana on the team', { roles: '749051', record: R5 }, { seat: '5', team: '12468' }, false],
  ];
  for (const [name, sc, ask, want] of cases) {
    it(name, () => {
      const o = obsOf(sc, { kind: 'vote', ...ask });
      expect(o.currentRound).toBeGreaterThanOrEqual(3);
      for (const seed of ['a', 'b', 'c']) {
        const now = act(o, NEW, seed);
        expect(now.type).toBe('team_vote');
        expect((now as { vote: boolean }).vote, seed).toBe(want);
        // 新位元不碰投票：和 #601 當時的預設同一票。
        expect(now).toEqual(act(o, OLD, seed));
      }
      // 題庫的答案（`answerScenario`）也是同一票。
      expect(answerScenario(built(sc, { kind: 'vote', ...ask }), NEW, 'theta-late').vote).toBe(want ? 'approve' : 'reject');
    });
  }
});

describe('R5 2:2: a red mission loses for certain, so only teams about as clean as the cleanest compete (wiki-207 三; #669 review round 1)', () => {
  // 自對戰的局面（只有座位）。[名稱, 局面, 派西, 要派的隊, 是不是證明全好, 是不是照派沒有失敗牌的隊]
  const cases: [string, Sc, string, string, boolean, boolean][] = [
    ['4, 5, 8, 9 and himself are proven good: not swapped for a team with an unproven seat just to keep Merlin off', { roles: '312604', record: ['189', '238', '345', '438', '519', 'oox', '6809', '7238', '8349', '9238', '0348', 'ooox', '0>1 x', '1489 4- 8- 9-', '2389 8- 9-', '3560 5- 0-', '4890', '5890', 'oooo', '1>2 x', '65890 7+', 'ooooo', '2>6 o', '75890 4+ 5-', '85690 0-', '95680 0-'] }, '0', '45890', true, false],
    ['a second proven team with Merlin on it', { roles: '479081', record: ['160', '239', '369', '439', '560', 'oox', '6237', '7236', '8267', '9237', '0239', 'ooxx', '0>3 x', '1568 5- 6- 8-', '2678 0+', '3267 2- 6-', '4726 0+', '5268', 'oooo', '3>2 o', '62578 3+ 4+ 9+ 0+', 'ooooo', '2>7 x', '71680 1- 6- 8-'] }, '8', '12568', true, false],
    ['the five who just passed R4 with no fail card: Merlin rides at no cost (θ = 1)', { roles: '201694', record: ['178', '270', '389', '427', '589', 'ooo', '6589', '7589', '8359', '9580', '0589', 'ooox', '0>5 o', '1589', '2589', '3789 8- 9-', '4589 5-', '5689', 'ooox', '5>6 x', '12689 8- 9- 0+', '74589 6+', 'ooooo', '6>1 o', '84579'] }, '9', '45789', false, true],
    ['C6 would leave only near-certain losers: it picks among the clean teams instead', { roles: '603742', record: ['143', '247', '370', '478', '530', 'ooo', '6530', '7530', '8350', '9350', '0153', 'oooo', '0>1 x', '1357 5-', '2359 5-', '3458 5-', '4503', '5360', 'ooox', '1>3 x', '60458 4- 5- 8-', '72350 2-', '83570 5-', '93450 4- 5-', '03458', 'oooxx', '3>6 o', '12479 2- 4- 9-', '21459 2- 5- 9-', '36459 4- 5- 9-'] }, '4', '14589', false, false],
    ['C6 again, one world left', { roles: '652917', record: ['134', '205', '314', '489', '547', 'ooo', '6547', '7456', '8457', '9547', '0457', 'ooox', '0>4 o', '1245 4-', '2547 4-', '3457', '4679', '5647', 'ooxx', '4>1 o', '62149 1- 4-', '71340 3- 4- 0-', '81490 1- 0-', '91345 3- 4-', '01348', 'ooooo', '1>5 x'] }, '1', '13470', false, false],
  ];
  for (const [name, sc, seat, want, proven, repeats] of cases) {
    it(name, () => {
      const o = obsOf(sc, { kind: 'team', seat });
      expect(o.questResults!.filter((r) => r === 'success').length).toBe(2);
      expect(o.currentRound).toBe(5);
      const p = percivalFlowPick(NEW, o)!;
      expect(p.deciding).toBe(true);
      expect(p.worlds.onlyWin).toBe(false);
      expect(p.repeats).toBe(repeats);
      expect(seats(p.team)).toBe(want);
      const k = p.committed ?? (p.worlds.alive[0] ? 0 : 1);
      const clean = (t: readonly string[]): number => p.scoreOf(t)!.clean[k];
      const max = Math.max(...legalTeams(o, p).map(clean));
      expect(max > 1 - 1e-9).toBe(proven);
      expect(clean(p.team)).toBeGreaterThanOrEqual((proven ? 1 : max * PERCIVAL_DECIDING_NEAR) - 1e-9);
      // 85% 也要在兩個世界合起來時成立（#669 第 2 輪審查）。
      const whole = (t: readonly string[]): number => p.scoreOf(t)!.whole;
      expect(whole(p.team)).toBeGreaterThanOrEqual(Math.max(...legalTeams(o, p).map(whole)) * PERCIVAL_DECIDING_NEAR - 1e-9);
      expect(teamOf(act(o, NEW))).toBe(want);
      const txt = percivalFlowPlain(o, percivalFlowPick(NEW, o, { loyalView: true })!).plain;
      expect(txt).toContain('先求開藍');
      expect(txt.includes('照派他上過、沒有失敗牌的隊')).toBe(repeats);
      expect(txt).not.toMatch(PROB_WORDS);
    });
  }
});

describe('R5 2:2: inside the chosen world, a team without Merlin that is as safe as a certain one goes first (θ decides; #669 review round 3)', () => {
  /** 0 家派西，拇指 2（梅林）、9（莫甘娜，派過 2）：1、3、4、6 靠兩支全成功的隊和三次湖幾乎確定全好。 */
  const N04: Sc = { roles: '897502', record: ['138', '246 0+', '136 2+ 4+ 0+', 'ooo', '1347 2+ 6+', 'ooox', '0>6 o', '5789', '1346 2+ 0+', 'oooo', '6>1 o', '13678 5+ 9+', 'oooxx', '1>4 o', '45789', '23469 7+ 8+'] };
  /** 自對戰：0 家派西，拇指 2（梅林）、8；3、4、7、9、0 剛剛五張成功。 */
  const G3341: Sc = { roles: '685102', record: ['169', '245', '349', '467', '539', 'oox', '6148', '7146', '8146', '9146', '0168', 'ooxx', '0>3 o', '1356 3-', '2347 1+ 3- 4-', '3470 1+ 4-', '4370 1+ 2+ 9+', 'oooo', '3>5 x', '56812 2-', '23468 1+ 2- 3- 4-', '73490 1+ 2+', 'ooooo', '5>2 o', '83470 3- 4- 5+ 6+ 7- 0-', '92370 3- 4+ 7- 9- 0-'] };
  const tables: [string, AgentTuning][] = [['bot table', NEW], ['average-human table', tuningForOpponent('avgHuman', NEW)], ['strong-human table', tuningForOpponent('strongHuman', NEW)]];
  // G3341 只有機器人桌：真人桌的讀法裡 3、4、7、9、0 比帶梅林的隊差 3% 以上，見下一題。
  for (const [name, sc, want, on] of [['N04', N04, '13460', tables], ['G3341', G3341, '34790', tables.slice(0, 1)]] as [string, Sc, string, typeof tables][]) {
    for (const [table, tuning] of on) {
      it(`${name}, ${table}: Merlin stays off`, () => {
        const o = obsOf(sc, { kind: 'team', seat: '0' });
        const p = percivalFlowPick(tuning, o, { loyalView: true })!;
        expect(p.deciding).toBe(true);
        expect(seats(p.team)).toBe(want);
        const k = p.committed!;
        const clean = (t: readonly string[]): number => p.scoreOf(t)!.clean[k];
        expect(clean(p.team)).toBeGreaterThanOrEqual(Math.max(...legalTeams(o, p).map(clean)) - PERCIVAL_DECIDING_SAME - 1e-9);
        expect(teamOf(act(o, tuning))).toBe(want);
        const txt = percivalFlowPlain(o, p).plain;
        expect(txt).toContain('不派2家本人');
        expect(txt).not.toMatch(PROB_WORDS);
      });
    }
  }

  for (const [table, tuning] of tables.slice(1)) {
    it(`G3341, ${table}: the team without Merlin is clearly less clean there, so he rides and the reason says it is for winning the mission`, () => {
      const o = obsOf(G3341, { kind: 'team', seat: '0' });
      const p = percivalFlowPick(tuning, o, { loyalView: true })!;
      const k = p.committed!;
      expect(p.scoreOf(ids('34790'))!.clean[k]).toBeLessThan(p.scoreOf(p.team)!.clean[k] - 5 * PERCIVAL_DECIDING_SAME);
      expect(seats(p.team)).toBe('23470');
      expect(p.paidForClean).toBe(true);
      const txt = percivalFlowPlain(o, p).plain;
      expect(txt).toContain('不帶他的隊沒有這隊穩');
      expect(txt).not.toContain('這隊還是最好');
    });
  }
});

describe('forced fifth proposal with red on two wins: a red mission loses for certain, so the cleanest team goes (wiki-207 一、三; #669 fresh reading)', () => {
  /** 前四局照牌譜，第 5 局接四次被否決的提議（只有隊上的人贊成），第 5 次輪到派西。編的局面：隊長沒有照座位輪（差一家），要驗的只有挑隊。 */
  function forcedR5(sc: Sc, seat: string, proposals: [string, string][]): PlayerObservation {
    const o = obsOf(sc, { kind: 'vote', seat, team: proposals[0][1] });
    const history = (o.voteHistory ?? []).filter((v) => v.round < 5);
    proposals.forEach(([leader, t], i) => {
      const team = ids(t);
      history.push({ round: 5, attempt: i + 1, leader: id(leader), team, approved: false, votes: Object.fromEntries(o.allPlayerIds.map((x) => [x, team.includes(x)])) });
    });
    return { ...o, gamePhase: 'team_select', currentLeader: id(seat), proposedTeam: [], failCount: 4, voteHistory: history };
  }
  /** [局面, 派西, 第 5 局前四次提議（隊長, 隊）；空的 = 牌譜裡已經有, 要派的隊, 以前被 vouch 換成的隊] */
  const cases: [Sc, string, [string, string][], string, string][] = [
    [{ roles: '432109', record: ['129', '284', '384', '413', '534', 'oox', '6289', '7248', '8247', '9247', '0247', 'ooox', '0>4 x', '1690 6- 9- 0-', '2789 7- 8- 9-', '3250 5- 0-', '4567 5- 6- 7-', '5670', 'oooo', '4>3 x', '65790 8+', 'ooooo', '3>9 o'] }, '0', [['6', '34689'], ['7', '13478'], ['8', '12458'], ['9', '23469']], '56790', '25790'],
    [{ roles: '108394', record: ['130', '210', '349', '468', '510', 'oox', '6480', '7680', '8640', '9468', '0648', 'ooox', '0>1 o', '1846 4- 6-', '2346 4- 6-', '3789 7- 9-', '4679 2+', '5469', 'oooo', '1>8 o', '64589 1+ 2+ 7+ 8-', 'ooooo', '8>2 o'] }, '9', [['5', '14578'], ['6', '56780'], ['7', '56780'], ['8', '23789']], '24569', '34569'],
    [{ roles: '406729', record: ['178', '234', '327', '439', '523', 'ooo', '6235', '7235', '8235', '9235', '0235', 'ooox', '0>2 o', '1235', '2359', '3247 2-', '4235 2-', '5268', 'ooox', '2>6 x', '64358 3- 5- 8-', '71290 2- 9-', '82359 1+', 'ooooo', '6>4 o'] }, '2', [['8', '27890'], ['9', '13469'], ['0', '34890'], ['1', '12478']], '23589', '23579'],
    // 自對戰裡真的走到第 5 次提議的一局。
    [{ roles: '932601', record: ['156', '259', '316', '490', '516', 'ooo', '6145', '7156', '8156', '9153', '0156', 'oooo', '0>5 o', '0156 4+ 7+ 8+', 'ooox', '5>6 x', '23150 0-', '39150 1- 0-', '41250 2- 5-', '51290 4+ 7+ 8+', 'oooxx', '6>1 o', '12678 1- 7- 8-', '71580 0-', '81570 0-', '92146 1- 4-'] }, '0', [], '45780', '15780'],
  ];
  for (const [sc, seat, proposals, want, dirtier] of cases) {
    it(`R5 2:2, roles ${sc.roles}: ${want}, not ${dirtier}`, () => {
      const o = proposals.length > 0 ? forcedR5(sc, seat, proposals) : obsOf(sc, { kind: 'team', seat });
      expect([o.currentRound, o.failCount, o.questResults!.filter((r) => r === 'fail').length]).toEqual([5, 4, 2]);
      const p = percivalFlowPick(NEW, o, { loyalView: true })!;
      expect(teamOf(act(o, NEW))).toBe(want);
      expect(p.worlds.onlyWin).toBe(true);
      expect(p.lastStand).toBe(true);
      const whole = (t: readonly string[]): number => p.scoreOf(t)!.whole;
      const max = Math.max(...legalTeams(o, p).map(whole));
      // vouch 讓比較髒的隊分數比較高，但差的不是一點點。
      const q = percivalFlowPick(PRE, o, { loyalView: true })!;
      expect(q.scoreOf(ids(dirtier))!.score).toBeGreaterThan(q.scoreOf(ids(want))!.score);
      expect(seats(q.team)).toBe(want);
      expect(whole(ids(dirtier))).toBeLessThan(max - PERCIVAL_DECIDING_SAME);
      expect(whole(p.team)).toBeGreaterThanOrEqual(max >= 1 - 1e-9 ? 1 - 1e-9 : max - PERCIVAL_DECIDING_SAME);
      expect(seats(p.team)).toBe(want);
      const txt = percivalFlowPlain(o, p).plain;
      expect(txt).toContain('開紅就輸');
      expect(txt).not.toContain('沒有比最乾淨的隊');
      expect(txt).not.toMatch(PROB_WORDS);
    });
  }

  it('R3 0:2 and R4 1:2: the steadiest team too — no vouch, no lake holder, no θ', () => {
    /** 5 家派西，拇指 8（梅林）、9；前兩局都開紅。 */
    const R302: Sc = { roles: '193058', record: ['124 3+ 6+ 7+ 8+', 'oox', '2463', '2467', '2461 3+ 9+', 'ooox', '0>6 o'] };
    for (const [sc, seat] of [[R302, '5'], [BRR, '8']] as [Sc, string][]) {
      const o = { ...obsOf(sc, { kind: 'team', seat }), failCount: 4 };
      expect(o.questResults!.filter((r) => r === 'fail').length).toBe(2);
      const p = percivalFlowPick(NEW, o)!;
      expect(p.worlds.keyRound).toBe(true);
      const all = legalTeams(o, p);
      const whole = (t: readonly string[]): number => p.scoreOf(t)!.whole;
      const max = Math.max(...all.map(whole));
      expect(all.every((t) => p.scoreOf(t)!.bonus === 1)).toBe(true);
      const eps = o.currentRound === 4 && max < 1 - 1e-9 ? R4_MATCH_POINT_EPS : 0;
      expect(whole(p.team)).toBeGreaterThanOrEqual(max - eps - 1e-9);
      expect(teamOf(act(o, NEW))).toBe(seats(p.team));
      if (o.currentRound !== 4) continue;
      // 一樣穩的隊裡挑隊上沒有紅的機率最高的，帶拇指不打折。
      const bayes = bayesOptionsOf(NEW);
      const noRed = (t: readonly string[]): number => bayesTeamRedsBelow(o, t, 1, bayes)!;
      const near = all.filter((t) => whole(t) >= (eps > 0 ? max - eps : 1 - 1e-9));
      expect(noRed(p.team)).toBeGreaterThanOrEqual(Math.max(...near.map(noRed)) - 1e-9);
    }
  });

  it('red not on two wins (Spot 2 and the like): nothing changes, the vouch still counts', () => {
    const p = percivalFlowPick(NEW, { ...obsOf(S11, { kind: 'team', seat: '5' }), failCount: 4 })!;
    expect(p.worlds.forced).toBe(true);
    expect(p.worlds.onlyWin).toBe(true);
    expect(p.lastStand).toBe(false);
  });
});

describe('R5 2:2, the two worlds weigh the same and C6 blocks the teams with neither thumb: still no world is chosen (#669 review round 2)', () => {
  /** 5 家派西，拇指 2（梅林）、9（莫甘娜）。 */
  const D13: Sc = { roles: '897052', record: ['123 456+', 'ooo', '2347 156+', 'ooox', '0>5 o', '3689 12+', 'ooox', '5>1 o', '13459 6+', 'oooox', '1>6 o'] };
  for (const [name, base] of [['bot table', NEW], ['strong-human table', tuningForOpponent('strongHuman', NEW)]] as [string, AgentTuning][]) {
    it(`${name}: a team that passes C6 and is about as clean overall as the cleanest one`, () => {
      const o = obsOf(D13, { kind: 'team', seat: '5' });
      const p = percivalFlowPick(base, o)!;
      expect(p.deciding).toBe(true);
      const whole = (t: readonly string[]): number => p.scoreOf(t)!.whole;
      const max = Math.max(...legalTeams(o, p).map(whole));
      expect(whole(p.team)).toBeGreaterThanOrEqual(max * PERCIVAL_DECIDING_NEAR - 1e-9);
      expect(p.publicBlock(p.team)).toBeNull();
      expect(p.team).not.toContain('P9');
      expect(percivalFlowPlain(o, percivalFlowPick(base, o, { loyalView: true })!).plain).not.toMatch(PROB_WORDS);
    });
  }

  it('strong-human table: 13456 is blocked by C6, so 12356 goes — not the 13569 of the world that is heavier by a hair', () => {
    const o = obsOf(D13, { kind: 'team', seat: '5' });
    const p = percivalFlowPick(tuningForOpponent('strongHuman', NEW), o)!;
    expect(Math.abs(p.worlds.weight[0] - p.worlds.weight[1])).toBeLessThanOrEqual(PERCIVAL_LATE_UNSURE);
    expect(p.unsure).toBe(true);
    expect(p.committed).toBeNull();
    expect(p.publicBlock(ids('13456'))).not.toBeNull();
    expect(seats(p.team)).toBe('12356');
    const txt = percivalFlowPlain(o, p).plain;
    expect(txt).toContain('分不出誰是梅林');
    expect(txt).toContain('不代表認定他是梅林');
    expect(txt).not.toContain('極化');
    expect(txt).not.toMatch(PROB_WORDS);
  });
});

describe('R3 1:1, the two worlds weigh the same: no blind pick (wiki-176「分不出來時不要賭：可以兩根拇指都不派」; #669 review round 1)', () => {
  it('neither thumb has acted: the best team with neither thumb, no world is chosen; a clear lean still commits', () => {
    const o = obsOf({ roles: '295037', record: ['134 2+ 5+ 6+', 'ooo', '2456 1+ 3+', 'ooox', '0>3 o'] }, { kind: 'team', seat: '3' });
    const p = percivalFlowPick(NEW, o)!;
    expect(Math.abs(p.worlds.weight[0] - p.worlds.weight[1])).toBeLessThanOrEqual(PERCIVAL_LATE_UNSURE);
    expect(p.unsure).toBe(true);
    expect(p.committed).toBeNull();
    expect(p.kind).toBe('smooth');
    expect(seats(p.team)).toBe('1346');
    expect(teamOf(act(o, NEW))).toBe('1346');
    const txt = percivalFlowPlain(o, percivalFlowPick(NEW, o, { loyalView: true })!).plain;
    expect(txt).toContain('分不出誰是梅林就不賭');
    expect(txt).not.toMatch(PROB_WORDS);
    // 位元 8 沒開（之前的設定）：這條規則不存在，照舊選一個世界。
    expect(percivalFlowPick(T(7), o)!.unsure).toBe(false);
    const lean = percivalFlowPick(NEW, obsOf(S11, { kind: 'team', seat: '5' }))!;
    expect(Math.abs(lean.worlds.weight[0] - lean.worlds.weight[1])).toBeGreaterThan(PERCIVAL_LATE_UNSURE);
    expect(lean.unsure).toBe(false);
    expect(lean.committed).not.toBeNull();
  });
});

describe('Percival never votes against the team he has just proposed (`rules488` bit 4, #671; the teams this flag picks included)', () => {
  const cases: [string, Sc, string][] = [
    ['R3 1:1', S11, '5'], ['R3 2:0', S20, '5'], ['R4 2:1', S21, '7'], ['R4 1:2', BRR, '8'],
    ['R4 1:2, no thumb on the team', { roles: '326480', record: ['179', '257', '342', '456', '527', 'oox', '6103', '7139', '8670', '9147', '0678', 'ooox', '0>7 o', '1790 7- 9-', '2379 7- 9-', '3179 1- 7- 9-', '4568 5- 8-', '5789', 'oooo', '7>6 x', '62314 1-', '71589 8- 0+'] }, '8'],
    ['R4 1:2, Merlin on the team', { roles: '032568', record: ['183', '236', '312', '478', '549', 'oox', '6123', '7138', '8137', '9237', '0927', 'ooox', '0>9 x', '1270 5+ 7-', '2378 5+ 7- 8-', '3178 5+ 7- 8-', '4678 5+ 9+', 'oooo', '9>4 o', '54678 4- 6- 7- 8-'] }, '6'],
    ['R4 2:1, after the thumb-seat check', { roles: '067425', record: ['130', '247', '324', '479', '579', 'ooo', '6579', '7659', '8579', '9567 1+ 3+ 8+', 'oooo', '0>5 o', '0759 8+', '9567 1+ 3+ 8+ 0+', 'ooox', '5>7 x'] }, '2'],
    ['R5 2:2, no thumb on the team', { roles: '720893', record: ['174', '290', '350', '427', '523', 'oox', '6290', '7290', '8692', '9270', '0629', 'oooo', '0>2 o', '0629 1+ 4+ 5+', 'ooox', '2>3 o', '27039 3- 9-', '31469 4- 6-', '42369 9-', '53689 3- 6-', '63479', 'ooooo', '3>5 o', '73569 2+ 3- 6- 9- 0+', '34578 3- 4- 5-'] }, '9'],
    ['R5 2:2, both worlds alive', { roles: '603742', record: ['143', '247', '370', '478', '530', 'ooo', '6530', '7530', '8350', '9350', '0153', 'oooo', '0>1 x', '1357 5-', '2359 5-', '3458 5-', '4503', '5360', 'ooox', '1>3 x', '60458 4- 5- 8-', '72350 2-', '83570 5-', '93450 4- 5-', '03458', 'oooxx', '3>6 o', '12479 2- 4- 9-', '21459 2- 5- 9-', '36459 4- 5- 9-'] }, '4'],
  ];
  const ownVote = (sc: Sc, seat: string, team: string, tuning: AgentTuning): boolean => {
    const o = obsOf(sc, { kind: 'vote', seat, team });
    expect(o.currentLeader).toBe(o.myPlayerId);
    return (act(o, tuning) as { vote: boolean }).vote;
  };
  it('proposes, then approves — also where the consensus layer alone would turn his vote black', () => {
    let flipped = 0;
    for (const [name, sc, seat] of cases) {
      const team = teamOf(act(obsOf(sc, { kind: 'team', seat }), NEW));
      expect(ownVote(sc, seat, team, NEW), `${name} ${team}`).toBe(true);
      if (!ownVote(sc, seat, team, T(31, { rules488: (NEW.rules488 ?? 0) & ~4 }))) flipped++;
    }
    expect(flipped).toBeGreaterThan(0);
  });

  it('a team that must fail in his own view is still rejected, whoever led it', () => {
    // 第 3 局 1:1（一張失敗就失敗），隊上兩根拇指 8、9：一定有莫甘娜。
    expect(ownVote(S11, '5', '5189', NEW)).toBe(false);
  });
});
