import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, describeAgentTuning, LEGACY_AGENT_TUNING, parseTuningFlag } from '../AgentTuning';
import { campOf } from '../benchmark/sheetsReplay';
import { overridesForTable, tuningForOpponent } from '../humanProfile';
import { answerScenario, buildScenario, observationOf, type ScenarioAsk, type ScenarioFile, type ScenarioFixture } from '../scenarios/scenarioSuite';
import { rationalityAdj50, W50_ALL } from '../Round50';
import { clearSharedRecords } from '../sharedObs';
import type { PlayerObservation } from '../types';
import { baseActStats, baseActValues, baseActLive, bayesOptionsOf, bayesWorlds } from './BayesBelief';
import { lateClasses, loyalFlowItems, loyalFlowLogs, LOYAL_FLOW_TABLE_PRIOR, LOYAL_FLOW_VIEW_ONCE, type LoyalFlowItem } from './loyalFlowView';

/**
 * 忠臣讀第 3–5 局的派票與投票（`loyalFlowLate`，#589；`docs/ai/LOYAL_VIEW.md` §18）。局面都是座位代號：
 * 〈入門行動方針〉任務結果 > 湖中 > 派票＋黑白球、〈尾家〉外置位怎麼讀尾家強制局／洗尾／保尾、〈聽牌與決勝局〉、〈黑白球投票〉、〈解讀前人派票〉照派。
 */
const P = (c: string): string => `P${c === '0' ? 10 : Number(c)}`;
const spot = (roles: string, record: readonly string[], ask: ScenarioAsk): ReturnType<typeof buildScenario> =>
  buildScenario({ id: 'late', cls: 'x', title: '', source: '', roles, record, ask, expect: [] } as unknown as ScenarioFixture);
/** 下一位隊長的觀察。 */
const obsOf = (roles: string, record: readonly string[], seat: string): PlayerObservation => ({ ...observationOf(spot(roles, record, { kind: 'team', seat })), seatTeam: 'good' } as PlayerObservation);
/** seat 對下一次提議（team）投票時的觀察。 */
const voteOf = (roles: string, record: readonly string[], seat: string, team: string): PlayerObservation => ({ ...observationOf(spot(roles, record, { kind: 'vote', seat, team })), seatTeam: 'good' } as PlayerObservation);
/** 只看讀法清單：觀察者換成 me（`loyalFlowItems` 只用座位和公開紀錄）。 */
const seenBy = (roles: string, record: readonly string[], me: string): PlayerObservation => ({ ...observationOf(spot(roles, record, { kind: 'team' })), myPlayerId: P(me) } as PlayerObservation);
const itemsOf = (obs: PlayerObservation, late = 7): LoyalFlowItem[] => loyalFlowItems(obs, 2, undefined, LOYAL_FLOW_VIEW_ONCE, { reads1215: true, late });
/** 某一個動作（「第幾局-第幾次:座位」）的讀法。 */
const termsAt = (obs: PlayerObservation, act: string, late = 7): string[] => itemsOf(obs, late).filter((x) => x.act === act).map((x) => (x.b ? `${x.term}/${x.b}` : x.term));
const tuned = (late: number): typeof DEFAULT_AGENT_TUNING => ({ ...DEFAULT_AGENT_TUNING, loyalFlowLate: late });
const post = (obs: PlayerObservation, late = 7): ReturnType<typeof bayesWorlds> => bayesWorlds(obs, bayesOptionsOf(tuned(late)));
const red = (obs: PlayerObservation, seat: string, late = 7): number => {
  const p = post(obs, late);
  return p.worlds.reduce((a, w, i) => a + ((w & p.bitOf(P(seat))) !== 0 ? p.wts[i] : 0), 0);
};

// 刺 7、娜 8、德 9、奧 0、派 1、梅 2；第 3 局隊長 3、4、5、6、7（尾家 7）。
const R = '789012';
const BLUE2 = ['123 456+', 'ooo', '1234 56+', 'oooo', '0>1 o'];
const EVEN = ['123 456+', 'ooo', '2347 56+', 'ooox', '0>1 o'];
// 1:1，失敗的隊沒有尾家 7：2、3、4、8 被結果點名。
const EVEN_OFF = ['123 456+', 'ooo', '2348 56+', 'ooox', '0>1 o'];
// 0:2，第 3 局尾家 5 強制局：刺 2、娜 7、德 9、奧 0、派 3、梅 8。1、2、4、6、7、0 上過失敗任務；3-2 的隊沒有 5，7、0 外白、3、8 內黑。
const RED2_ROLES = '279038';
const RED2 = ['123', '234', '345', '456', '125', 'oox', '3468', '3789', '3458', '6789', '4670', 'ooox', '0>3 o'];
const SPOT_35 = [...RED2, '1389', '2389 70+ 38-', '3458', '1348'];
// 1:2，第 4 局（要兩張失敗）4-2：14567 被 0 外白、1 內黑。
const R4_12 = ['145 368+', 'ooo', '2345 16+', 'ooox', '0>4 o', '3459 18+', 'ooox', '4>6 o', '13456', '14567 0+ 1-'];
// 2:2，第 5 局尾家 1：7 外灑 24569，0 外白，4、5 內黑。
const R5_22 = [...R4_12, '13568 4+', 'ooooo', '6>8 o', '24569 0+ 45-'];
// 2:1：3-1 外白 1238 的 7，強制局派 4670 失敗。
const FORCED = [...BLUE2, '1238 7+', '1246', '1258', '1269', '4670', 'ooxx', '1>5 o'];

describe('loyalFlowLate：開關與不動的範圍', () => {
  it('預設 7、舊版 0；0–7 以外不收；0 = 選項裡沒有 late', () => {
    expect(DEFAULT_AGENT_TUNING.loyalFlowLate).toBe(7);
    expect(LEGACY_AGENT_TUNING.loyalFlowLate).toBe(0);
    expect(parseTuningFlag('loyalFlowLate')).toEqual({ loyalFlowLate: 7 });
    expect(parseTuningFlag('loyalFlowLate=0')).toEqual({ loyalFlowLate: 0 });
    for (const bad of ['8', '-1', '1.5', 'x', '']) expect(() => parseTuningFlag(`loyalFlowLate=${bad}`)).toThrow();
    expect(describeAgentTuning(DEFAULT_AGENT_TUNING)).toContain('loyalFlowLate=7');
    expect(bayesOptionsOf(tuned(7)).loyalFlow?.late).toBe(7);
    expect(bayesOptionsOf(tuned(0)).loyalFlow).not.toHaveProperty('late');
  });
  it('沒有第 3 局以後的提議可讀時，讀法和後驗逐位元相同（第 1、2 局的局面、3-1 還沒有人派）', () => {
    const spots: [string, string[], string][] = [
      ['324089', ['137', '249', '359', '479'], '5'],
      ['764983', ['126 0+', '249', '135 8+', '378 149+', 'oox'], '5'],
      ['286041', ['149', '270', '346', '459'], '5'],
      [R, BLUE2, '3'],
      [R, EVEN, '3'],
    ];
    for (const [roles, record, seat] of spots) {
      const obs = obsOf(roles, record, seat);
      expect(itemsOf(obs, 7)).toEqual(itemsOf(obs, 0));
      expect(post(obs, 7).wts).toEqual(post(obs, 0).wts);
    }
  });
  it('第 1、2 局的讀法不因為讀了後面的局而改變；第 1、2 局的強制局照舊不讀', () => {
    for (const [roles, record, me] of [[R, FORCED, '5'], [RED2_ROLES, SPOT_35, '5'], [RED2_ROLES, R4_12, '6']] as const) {
      const obs = seenBy(roles, record, me);
      expect(itemsOf(obs, 7).filter((x) => x.round! <= 2)).toEqual(itemsOf(obs, 0));
      expect(itemsOf(obs, 0).some((x) => x.round! > 2)).toBe(false);
      // 位元 2、4 要有位元 1 才有作用。
      expect(itemsOf(obs, 6)).toEqual(itemsOf(obs, 0));
    }
    expect(itemsOf(seenBy(RED2_ROLES, SPOT_35, '5')).some((x) => /^[12]-5:/.test(x.act!))).toBe(false);
  });
  it('只有忠臣讀：派西、梅林坐在同一個位置，後驗逐位元相同', () => {
    const record = [...BLUE2, '1238 7+'];
    for (const roles of ['789042', '789014']) {
      const obs = obsOf(roles, record, '4');
      expect(obs.myRole).not.toBe('loyal');
      expect(post(obs, 7).wts).toEqual(post(obs, 0).wts);
    }
    const loyal = obsOf(R, record, '4');
    expect(loyal.myRole).toBe('loyal');
    expect(post(loyal, 7).wts).not.toEqual(post(loyal, 0).wts);
  });
});

describe('loyalFlowLate：第 3–5 局的隊長與外白照同一套讀法讀', () => {
  it('隊長：7 剛外白 1238，下一家 4 馬上選 7 → 他可疑（以前第 3 局的提議一項都不讀）', () => {
    const obs = seenBy(R, [...BLUE2, '1238 7+', '1247'], '6');
    expect(termsAt(obs, '3-2:P4')).toContain('quick');
    expect(termsAt(obs, '3-2:P4', 0)).toEqual([]);
  });
  it('抄、疊是跟風，不是新的證據：3-1、3-2 都帶 9，3-3 又帶 9，不讀成「5 和 9 一起紅」；第 2 局同樣的派法照讀', () => {
    const late = termsAt(seenBy(R, [...BLUE2, '1239', '1249', '1259'], '6'), '3-3:P5');
    const early = termsAt(seenBy(R, ['123 456+', 'ooo', '1239', '1349', '1459'], '6'), '2-3:P4');
    for (const t of ['stack', `copy/${P('9')}`]) {
      expect(late).not.toContain(t);
      expect(early).toContain(t);
    }
  });
  it('外白的隊後來失敗，不讀成外白的人是紅（第 3 局起外白提前出發的隊約一半會失敗）；第 2 局照讀', () => {
    // 出過任務的隊由任務結果讀：那一張外白這一層整張不讀。
    const late = itemsOf(seenBy(R, [...BLUE2, '1238 79+', 'ooox', '1>5 o'], '5'));
    expect(late.some((x) => x.act === '3-1:P7')).toBe(false);
    expect(late.some((x) => x.term === 'pushedFail')).toBe(false);
    expect(itemsOf(seenBy(R, [...EVEN, '1356'], '4')).filter((x) => x.term === 'pushedFail').map((x) => x.a).sort()).toEqual([P('5'), P('6')]);
  });
  it('外白：7 白一支沒有我的 1238 → 對我的敵意', () => {
    const obs = seenBy(R, [...BLUE2, '1238 7+'], '5');
    expect(termsAt(obs, '3-1:P7')).toContain('hostile');
    expect(termsAt(obs, '3-1:P7', 0)).toEqual([]);
  });
});

describe('loyalFlowLate：任務、湖的結果排在派票前面', () => {
  it('結果講過的人：零失敗的隊、湖宣好 = 有撐腰；出過失敗牌的隊（第 4 局一張失敗仍開藍也算）、湖宣壞的兩個人 = 被點名；其他人結果沒講到', () => {
    const cls = (record: string[], round: number): [string, string] => {
      const c = lateClasses(seenBy(R, record, '5'), round);
      const s = (x: ReadonlySet<string>): string => '1234567890'.split('').filter((k) => x.has(P(k))).join('');
      return [s(c.backed), s(c.tainted)];
    };
    expect(cls(BLUE2, 3)).toEqual(['1234', '']);
    expect(cls(EVEN, 3)).toEqual(['123', '2347']);
    // 0 湖 6 說壞：0、6 至少一壞，兩個人都被點名。
    expect(cls([...BLUE2.slice(0, 4), '0>6 x'], 3)).toEqual(['1234', '60']);
    // 第 4 局一張失敗、任務仍然成功：隊上 1、2、3、4、7 至少一壞。只用那一局開始之前的結果。
    const r4 = [...EVEN, '2347 56+', 'ooox', '1>5 o', '12347 5+', 'oooox', '5>6 o'];
    expect([3, 4, 5].map((r) => cls(r4, r)[1])).toEqual(['2347', '2347', '12347']);
  });
  it('沒被點名的人還有得挑（1:1 剩 1、5、6、8、9、0）：挑誰、空下誰就是他的看法；一隊坐得下（0:2 剩 3、8、9）才算照著結果走', () => {
    expect(lateClasses(seenBy(R, EVEN, '6'), 3).noChoice).toBe(false);
    // 9 剛外白 1238，4 馬上選 9。3 派 1348，4 自己派時帶回 8。
    expect(termsAt(seenBy(R, [...EVEN, '1238 9+', '1249'], '6'), '3-2:P4')).toContain('quick');
    expect(termsAt(seenBy(R, [...EVEN, '1348', '4580'], '6'), '3-2:P4')).toContain(`keep/${P('4')}`);
    // 0:2：1 派 1289，2 自己派時帶回 8、9——只剩三個人可以選，不是認同 1；一個都不帶才是反對他。
    const red2 = (second: string): PlayerObservation => seenBy(RED2_ROLES, [...RED2, '1289', second], '6');
    expect(lateClasses(red2('2589'), 3).noChoice).toBe(true);
    expect(termsAt(red2('2589'), '3-2:P2')).toEqual([]);
    expect(termsAt(red2('3457'), '3-2:P2')).toContain(`snub/${P('2')}`);
  });
  it('第 1 局的題目教的兩種讀法，第 3 局起不讀：帶他單獨空下的人只是反對他；白有我的隊不算對別人的敵意', () => {
    const gap = (before: string[]): string[] => termsAt(seenBy(R, before, '5'), before.length > 5 ? '3-2:P4' : '2-2:P3');
    expect(gap(['123 456+', 'ooo', '1279', '3468'])).toContain(`contra/${P('3')}`);
    expect(gap([...EVEN, '1379', '4680'])).toContain(`oppose/${P('3')}`);
    expect(gap([...EVEN, '1379', '4680']).join()).not.toContain('contra');
    const other = (before: string[]): string[] => itemsOf(seenBy(R, [...before, '2347 6+', '1239 8+'], '1')).filter((x) => x.a === P('8')).map((x) => x.term);
    expect(other(['123 456+', 'ooo'])).toContain('hostileOther');
    expect(other(BLUE2)).toContain('washTail');
    expect(other(BLUE2)).not.toContain('hostileOther');
  });
  it('從來沒出過任務的人不算有結果撐腰：1:1 的 1569（5、6、9 沒講到）不是結果支持的隊，外白和外灑照讀', () => {
    const obs = seenBy(R, [...EVEN_OFF, '1569 0+ 5-'], '4');
    expect(lateClasses(obs, 3).noChoice).toBe(false);
    expect(termsAt(obs, '3-1:P10')).toContain(`washTail/${P('7')}`);
    expect(termsAt(obs, '3-1:P3')).toContain(`washTail/${P('7')}`);
  });
  it('1 的隊只剩我沒被點名：2 連我都不帶，也是反對 1（不看是誰在看）', () => {
    for (const me of '89') expect(termsAt(seenBy(RED2_ROLES, [...RED2, '1468', '2359'], me), '3-2:P2')).toContain(`oppose/${P('1')}`);
  });
  it('讀不出東西的不算一次機會：不帶被點名的 3 之後，7 不認 5 的份量不變', () => {
    const w = (second: string): number => itemsOf(seenBy(R, [...EVEN, '1358', second, '4578', '1690', '2790', 'ooxx', '1>5 o'], '1')).find((x) => x.act === '3-5:P7' && x.term === 'recip')!.w;
    expect(w('2479')).toBe(w('1479'));
  });

  it('延伸也一樣：4 的 3689 全是照著結果走的人，6 帶不帶都讀不出延伸 → 7 延伸 5 時，這一桌還沒有人有過機會', () => {
    const obs = seenBy(RED2_ROLES, ['125 346+', 'oox', '2368', '1470 26+', 'ooox', '0>3 o', '3689', '1245', '2368', '1278'], '8');
    expect(lateClasses(obs, 3).noChoice).toBe(true);
    const ext = itemsOf(obs).find((x) => x.act === '3-4:P7' && x.term === 'extend')!;
    expect([ext.a, ext.b]).toEqual([P('5'), P('7')]);
    expect(ext.w).toBeCloseTo(-(1 - LOYAL_FLOW_TABLE_PRIOR.extend.r0), 9);
  });
  it('外灑沿用成功隊 = 照著結果走，不讀；換上沒有結果撐腰的 8 才是洗尾家 7；尾家在隊上就不是洗他', () => {
    const at = (team: string, me = '6'): string[] => termsAt(seenBy(R, [...BLUE2, '1235', '1246', team], me), '3-3:P5');
    expect(at('1234')).not.toContain(`washTail/${P('7')}`);
    expect(at('1238')).toContain(`washTail/${P('7')}`);
    expect(at('1237')).not.toContain(`washTail/${P('7')}`);
    // 尾家是我：他洗的是我 → 他偏紅。第 3 局以後外灑只讀成洗尾，不再照第 1、2 局讀成「外灑、不帶我」。
    expect(at('1238', '7')).toContain('washTail');
    for (const me of ['6', '7']) expect(at('1238', me)).not.toContain('leaderOff');
  });
  it('不帶被點名的人不是不認：3 派過 5，5 自己派時一個 2345 的人都不帶——2347 出過失敗時是照著結果走，兩次任務都成功時才是整隊不認', () => {
    const r3 = ['2345', '1348', '1589'];
    expect(termsAt(seenBy(R, [...EVEN, ...r3], '6'), '3-3:P5')).not.toContain(`snub/${P('5')}`);
    expect(termsAt(seenBy(R, [...BLUE2, ...r3], '6'), '3-3:P5')).toContain(`snub/${P('5')}`);
  });
  it('外白一支全是成功隊的人 = 放行結果支持的隊，這一張一項都不讀（敵意、洗尾、搶下一局的尾派）', () => {
    expect(termsAt(seenBy(R, [...BLUE2, '1234 7+'], '5'), '3-1:P7')).toEqual([]);
    // 8 是下一局的尾家：換上沒有結果撐腰的 7 才讀。
    expect(termsAt(seenBy(R, [...BLUE2, '1234 8+'], '5'), '3-1:P8')).toEqual([]);
    expect(termsAt(seenBy(R, [...BLUE2, '1237 8+'], '5'), '3-1:P8')).toContain('tailGrab');
  });
  it('出過任務的隊由任務結果讀：3-1 通過、出任務之後，那一次的外白和外灑一項都不讀（成功、失敗都一樣）；沒通過的照讀', () => {
    const went = (cards: string): PlayerObservation => seenBy(R, [...EVEN_OFF, '1258 679+', cards, '1>5 o'], '0');
    for (const cards of ['oooo', 'ooox']) for (const c of '3679') expect(termsAt(went(cards), `3-1:${P(c)}`)).toEqual([]);
    const refused = seenBy(R, [...EVEN_OFF, '1258 6+ 5-'], '0');
    for (const c of '36') expect(termsAt(refused, `3-1:${P(c)}`)).toContain(`washTail/${P('7')}`);
    // 第 1、2 局出過任務的隊照舊讀。
    expect(itemsOf(seenBy(R, [...EVEN, '1356'], '4')).some((x) => x.act === `2-1:${P('5')}`)).toBe(true);
  });
  it('沒得挑的時候（0:2 只有 1、2、3、6 沒上過失敗任務）派的正好是這四個人 = 照著結果走，外白不讀；換一個被點名的 8 才讀', () => {
    const red2 = (team: string): PlayerObservation => seenBy(R, ['459 1236+', 'oox', '4780 1236+', 'ooox', '0>3 o', `${team} 4+ 1-`], '6');
    expect(lateClasses(red2('1236'), 3).noChoice).toBe(true);
    expect(termsAt(red2('1236'), '3-1:P4')).toEqual([]);
    expect(termsAt(red2('1238'), '3-1:P4')).toContain('hostile');
  });
  it('放行結果支持的隊不算「這一桌多常外白」：後面那一張外白的份量不變', () => {
    const w = (first: string): number => itemsOf(seenBy(R, [...BLUE2, first, '1237 9+'], '5')).find((x) => x.act === '3-2:P9' && x.term === 'hostile')!.w;
    expect(w('1234 678+ 12-')).toBe(w('1234'));
    expect(w('1239 678+ 12-')).toBeLessThan(w('1239'));
  });
  it('第 4 局可以容許一個不確定的人：隊上一個被點名的人，外白不算敵意；兩個才算', () => {
    const r4 = [...BLUE2, '4670 35+', 'ooxx', '1>5 o'];
    expect(termsAt(seenBy(R, [...r4, '12356 9+'], '8'), '4-1:P9')).not.toContain('hostile');
    expect(termsAt(seenBy(R, [...r4, '12367 9+'], '8'), '4-1:P9')).toContain('hostile');
  });
  it('軟的讀法不改鐵邏輯：可能的世界一個不多、一個不少，確定的人照樣確定', () => {
    for (const [roles, record, seat] of [[R, [...EVEN, '1356 9+', '1489 0+'], '5'], [RED2_ROLES, SPOT_35, '5'], [RED2_ROLES, R4_12, '6']] as const) {
      const obs = obsOf(roles, record, seat);
      const a = post(obs, 0);
      const b = post(obs, 7);
      expect(b.worlds).toEqual(a.worlds);
      expect(b.wts.map((x) => x > 0)).toEqual(a.wts.map((x) => x > 0));
      expect(b.wts).not.toEqual(a.wts);
    }
    // 125 兩張失敗，隊上的 5 知道 1、2 一定都是壞人：第 3 局誰外白、誰派他們都改不了。
    const sure = voteOf('127890', ['123', '234', '345', '456', '125', 'xxo', '3456 90+', 'oooo', '0>3 o', '1278 4+', '1289 6+'], '5', '3456');
    expect(itemsOf(sure).some((x) => x.round === 3)).toBe(true);
    for (const c of '12') expect(red(sure, c)).toBeCloseTo(1, 9);
  });
});

describe('loyalFlowLate：強制局的隊長也是被讀的一方', () => {
  it('7 外白過 3-1 的 1238，輪到自己強制局卻一個都不帶 → 前後不一致；位元 2 關著時不讀', () => {
    const obs = seenBy(R, FORCED, '5');
    expect(termsAt(obs, '3-5:P7')).toContain('selfContra');
    expect(termsAt(obs, '3-5:P7', 5)).toEqual([]);
    // 帶回那一隊的人（1、2）就不是前後不一致。
    const kept = [...BLUE2, '1238 7+', '1246', '1258', '1269', '1267', 'ooox', '1>5 o'];
    expect(termsAt(seenBy(R, kept, '5'), '3-5:P7')).not.toContain('selfContra');
  });
  it('不只強制局：6 外白過 3-1 的 1238，3-4 自己派 4570 一個都不帶，也是前後不一致（位元 1）；白的是結果支持的隊 = 放行，不拿來對照', () => {
    const own = (first: string, late = 7): string[] => termsAt(seenBy(R, [...BLUE2, first, '1246', '1258', '4570'], '9'), '3-4:P6', late);
    for (const late of [7, 5, 1]) expect(own('1238 6+', late)).toContain('selfContra');
    expect(own('1238')).not.toContain('selfContra');
    expect(own('1234 6+')).not.toContain('selfContra');
    expect(termsAt(seenBy(R, [...BLUE2, '1238 6+', '1246', '1258', '4578'], '9'), '3-4:P6')).not.toContain('selfContra');
  });
  it('7 因此更紅', () => {
    const obs = voteOf(R, FORCED, '5', '12345');
    expect(red(obs, '7', 7)).toBeGreaterThan(red(obs, '7', 5));
  });
});

describe('loyalFlowLate：看尾家的動作', () => {
  it('洗尾：外白、外灑一支尾家不在上面的隊 → 和尾家一紅一藍', () => {
    for (const before of [BLUE2, EVEN_OFF]) {
      expect(termsAt(seenBy(R, [...before, '1235 6+'], '4'), '3-1:P6')).toContain(`washTail/${P('7')}`);
      expect(termsAt(seenBy(R, [...before, '1259'], '4'), '3-1:P3')).toContain(`washTail/${P('7')}`);
    }
  });
  it('尾家被結果點名（上過失敗的 2347；湖宣壞）→ 不讓他派是照著結果走，外白、外灑都不讀成洗尾；尾家是別人、是我都一樣', () => {
    const lakeBad = [...BLUE2.slice(0, 4), '0>7 x'];
    for (const before of [EVEN, lakeBad]) for (const me of '47') {
      expect(lateClasses(seenBy(R, [...before, '1235 6+'], me), 3).tainted.has(P('7'))).toBe(true);
      for (const team of ['1235 6+', '1259']) expect(itemsOf(seenBy(R, [...before, team], me)).map((x) => x.term)).not.toContain('washTail');
    }
    // 同一張外白，尾家是我、我被點名時也不讀成敵意。
    expect(termsAt(seenBy(R, [...EVEN, '1235 6+'], '7'), '3-1:P6')).not.toContain('hostile');
  });
  it('0、9 外白兩支沒有尾家 7 的隊，7 上過失敗的 2378：外白不讓 7 變乾淨（藍紅的 3-3）', () => {
    const board = ['145 267+', 'ooo', '2378 14+', 'ooox', '0>6 o', '3569 0+', '4680 9+'];
    const obs = obsOf('783926', board, '5');
    expect(itemsOf(obs).map((x) => x.term)).not.toContain('washTail');
    expect(red(obs, '7')).toBeGreaterThan(red(obs, '7', 0) - 0.03);
  });
  it('尾家是我、沒被點名：外白只讀一次（hostile），外灑讀成洗尾 → 隊長偏紅', () => {
    expect(termsAt(seenBy(R, [...BLUE2, '1235 6+'], '7'), '3-1:P6')).toContain('hostile');
    expect(termsAt(seenBy(R, [...BLUE2, '1235 6+'], '7'), '3-1:P6')).not.toContain('washTail');
    const wash = itemsOf(seenBy(R, [...BLUE2, '1259'], '7')).find((x) => x.term === 'washTail')!;
    expect([wash.a, wash.mode, wash.b, wash.w > 0]).toEqual([P('3'), 'red', undefined, true]);
  });
  it('保尾只在紅方兩勝之後讀', () => {
    for (const c of '38') expect(termsAt(seenBy(RED2_ROLES, SPOT_35, '5'), `3-2:${P(c)}`)).toContain('keepTail');
    expect(itemsOf(seenBy(R, [...EVEN, '1356 9+ 6-'], '4')).map((x) => x.term)).not.toContain('keepTail');
  });
  it('保尾看反給誰：尾家是我 → 內黑的人偏藍；尾家是沒被點名的別人 → 和尾家同一邊；尾家被點名 → 不讀', () => {
    const keep = (record: readonly string[], me: string): LoyalFlowItem | undefined => itemsOf(seenBy(RED2_ROLES, record, me)).find((x) => x.term === 'keepTail');
    const mine = keep(SPOT_35, '5')!;
    expect([mine.mode, mine.w < 0]).toEqual(['red', true]);
    const other = keep(R4_12, '6')!;
    expect([other.act, other.mode, other.b, other.w < 0]).toEqual(['4-2:P1', 'xor', P('8'), true]);
    // 別人看同一局：尾家 5 上過失敗的 125。
    expect(keep(SPOT_35, '4')).toBeUndefined();
    // 尾家 8 自己就在被內黑的隊上：1 不要的是有 8 的隊，不是把任務留給他。
    expect(keep([...R4_12.slice(0, -1), '14568 0+ 1-'], '6')).toBeUndefined();
  });
});

describe('loyalFlowLate：第 5 局', () => {
  it('2:2 的 5-1：外灑的 7、外白的 0 洗尾家 1；內黑的 4、5 保尾；第 5 局之後沒有下一局的尾派可以搶', () => {
    const obs = seenBy(RED2_ROLES, R5_22, '6');
    for (const c of '70') expect(termsAt(obs, `5-1:${P(c)}`)).toContain(`washTail/${P('1')}`);
    for (const c of '45') expect(termsAt(obs, `5-1:${P(c)}`)).toContain(`keepTail/${P('1')}`);
    expect(itemsOf(obs).some((x) => x.term === 'tailGrab' && x.round === 5)).toBe(false);
  });
});

describe('loyalFlowLate：一個動作只算一次', () => {
  const span = (v: readonly number[], wts: readonly number[]): number => {
    const live = v.filter((_, i) => wts[i] > 0);
    return Math.max(...live) - Math.min(...live);
  };
  /** 真正的後驗（這一層不讀第 3 局以後）每個世界的對數權重，減掉改過的那一個後驗；最高的世界當 0（後驗只差一個常數）。 */
  type Opts = Partial<ReturnType<typeof bayesOptionsOf>>;
  const realShare = (obs: PlayerObservation, without: { obs?: PlayerObservation; opts?: Opts }, both: Opts = {}): number[] => {
    // 只看原本的後驗：最上面的黑白球、鐵咬那一層（`evidenceOnce`）和忠臣視角這一層整個關掉（它的「這一桌多常這樣做」會跟著拿掉的票變）。
    const o = { ...bayesOptionsOf(tuned(0)), loyalFlow: undefined, ...both, evidenceBase: true };
    const a = bayesWorlds(obs, o);
    const b = bayesWorlds(without.obs ?? obs, { ...o, ...without.opts });
    expect(b.worlds).toEqual(a.worlds);
    const d = a.wts.map((x, i) => (x > 0 ? Math.log(x) - Math.log(b.wts[i]) : 0));
    const top = Math.max(...d.filter((_, i) => a.wts[i] > 0));
    return d.map((x, i) => (a.wts[i] > 0 ? x - top : 0));
  };
  const recorded = (obs: PlayerObservation, act: string): number[] => {
    const { wts } = post(obs, 0);
    const v = baseActLive(baseActValues(obs, bayesOptionsOf(tuned(0))).get(act)!, wts);
    const top = Math.max(...v.filter((_, i) => wts[i] > 0));
    return v.map((x, i) => (wts[i] > 0 ? x - top : 0));
  };
  const same = (x: readonly number[], y: readonly number[]): void => { expect(x.length).toBe(y.length); expect(Math.max(...x.map((v, i) => Math.abs(v - y[i])))).toBeLessThan(1e-9); };
  it('記下來的那一份就是真正的後驗讀進去的那一份：拿掉隊內、隊外的一票，後驗正好少那麼多（含梅林混合）', () => {
    for (const [obs, round, attempt, seat] of [[obsOf(RED2_ROLES, SPOT_35, '5'), 3, 2, '3'], [obsOf(RED2_ROLES, SPOT_35, '5'), 3, 2, '7'], [obsOf(RED2_ROLES, R4_12, '6'), 4, 2, '1']] as const) {
      const cut = { ...obs, voteHistory: obs.voteHistory.map((v) => (v.round === round && v.attempt === attempt ? { ...v, votes: Object.fromEntries(Object.entries(v.votes).filter(([id]) => id !== P(seat))) } : v)) } as PlayerObservation;
      // 隊長視角（`viewpoint53`）讀的是後面的隊長怎麼派：這一票在那裡是別的動作的背景，不是這一票自己的份，兩邊都關掉再比。
      const real = realShare(obs, { obs: cut }, { viewpoint53: undefined });
      expect(span(real, post(obs, 0).wts)).toBeGreaterThan(0.01);
      same(recorded(obs, `${round}-${attempt}:${P(seat)}`), real);
    }
  });
  it('強制局的隊長合理度（第 50 回合）也在記下來的那一份裡：關掉它，真正的後驗和記下來的少一樣多', () => {
    const obs = voteOf(R, FORCED, '5', '12345');
    const act = '3-5:P7';
    const on = baseActValues(obs, bayesOptionsOf(tuned(0))).get(act)!;
    const off = baseActValues(obs, { ...bayesOptionsOf(tuned(0)), rationality50: undefined }).get(act);
    const { wts } = post(obs, 0);
    const d = on.map((x, i) => (wts[i] > 0 ? x - (off?.[i] ?? 0) : 0));
    const top = Math.max(...d.filter((_, i) => wts[i] > 0));
    // 湖中挑誰那一份（`W50_ALL.lake`）不屬於哪一次提議，先拿掉。
    const lake = rationalityAdj50(obs, 1, { ...W50_ALL, prop: 0, tail: 0 });
    const { worlds, bitOf } = post(obs, 0);
    const both = realShare(obs, { opts: { rationality50: undefined } });
    const noLake = both.map((x, i) => (wts[i] > 0 ? x - [...lake].reduce((a, [id, v]) => a + ((worlds[i] & bitOf(id)) !== 0 ? v : 0), 0) : 0));
    const most = Math.max(...noLake.filter((_, i) => wts[i] > 0));
    const real = noLake.map((x, i) => (wts[i] > 0 ? x - most : 0));
    expect(span(real, wts)).toBeGreaterThan(0.01);
    same(d.map((x, i) => (wts[i] > 0 ? x - top : 0)), real);
  });
  it('內黑的差別（練習房的 `neiHeiRepeat98`）也在記下來的那一份裡：關掉它，真正的後驗和記下來的少一樣多', () => {
    const obs = obsOf(RED2_ROLES, R4_12, '6');
    const { wts } = post(obs, 0);
    // 機器人桌的權重加上這一項，和練習房真正用的整組選項（`ml90` 是把整個後驗往模型拉，不屬於哪一個動作，先拿掉）。
    const practice = bayesOptionsOf({ ...tuned(0), ...overridesForTable('avgHuman', { practice: true }) });
    expect(practice.neiHeiRepeat98).toBeGreaterThan(0);
    for (const opts of [{ ...bayesOptionsOf(tuned(0)), neiHeiRepeat98: 1 }, { ...practice, ml90: undefined }]) {
      const on = baseActValues(obs, opts);
      const off = baseActValues(obs, { ...opts, neiHeiRepeat98: undefined });
      // 4-2 的 1 贊成過別的隊、這一隊內黑：這一份記在他那一票上。
      expect(span(on.get('4-2:P1')!.map((x, i) => (wts[i] > 0 ? x - off.get('4-2:P1')![i] : 0)), wts)).toBeGreaterThan(0.01);
      const d = wts.map((w, i) => (w > 0 ? [...on].reduce((a, [act, v]) => a + v[i] - (off.get(act)?.[i] ?? 0), 0) : 0));
      const top = Math.max(...d.filter((_, i) => wts[i] > 0));
      same(d.map((x, i) => (wts[i] > 0 ? x - top : 0)), realShare(obs, { opts: { neiHeiRepeat98: undefined } }, { ...opts, loyalFlow: undefined }));
    }
  });
  it('第 3 局以後的每一個動作（含強制局的隊長）：同一層最多是最強的一種讀法，加上原本的後驗也不超過比較強的那一份', () => {
    for (const obs of [voteOf(R, FORCED, '5', '12345'), obsOf(RED2_ROLES, SPOT_35, '5'), obsOf(RED2_ROLES, R4_12, '6'), voteOf(RED2_ROLES, R5_22, '6', '13468')]) {
      const p = post(obs, 0);
      const base = baseActValues(obs, bayesOptionsOf(tuned(0)));
      const acts = new Map<string, LoyalFlowItem[]>();
      for (const x of itemsOf(obs)) if (x.round! > 2) acts.set(x.act!, [...(acts.get(x.act!) ?? []), x]);
      expect(acts.size).toBeGreaterThan(0);
      for (const [act, items] of acts) {
        const readings = new Map<string, LoyalFlowItem[]>();
        items.forEach((x, i) => { const k = x.reading ?? `#${i}`; readings.set(k, [...(readings.get(k) ?? []), x]); });
        const zero = p.worlds.map(() => 0);
        const top = Math.max(...[...readings.values()].map((r) => span(loyalFlowLogs(r, p.worlds, p.bitOf, LOYAL_FLOW_VIEW_ONCE) ?? zero, p.wts)));
        const b = baseActLive(base.get(act)!, p.wts);
        expect(b.length).toBe(p.worlds.length);
        const layer = loyalFlowLogs(items, p.worlds, p.bitOf, LOYAL_FLOW_VIEW_ONCE, { dedupe: true, wts: p.wts }) ?? zero;
        expect(span(layer, p.wts)).toBeLessThanOrEqual(top + 1e-9);
        const add = loyalFlowLogs(items, p.worlds, p.bitOf, LOYAL_FLOW_VIEW_ONCE, { dedupe: true, baseOf: () => b, wts: p.wts }) ?? zero;
        expect(span(add.map((x, i) => x + b[i]), p.wts)).toBeLessThanOrEqual(Math.max(top, span(b, p.wts)) + 1e-9);
      }
    }
  });
  it('這一層讀到的每一個動作，原本的後驗那一份都接得上', () => {
    for (const obs of [voteOf(R, FORCED, '5', '12345'), obsOf(RED2_ROLES, SPOT_35, '5'), obsOf(RED2_ROLES, R4_12, '6'), voteOf(RED2_ROLES, R5_22, '6', '13468')]) {
      clearSharedRecords(); // 同一份紀錄前面的測試問過：清掉才會重算、才數得到
      baseActStats.hits = 0;
      baseActStats.misses = 0;
      post(obs);
      expect(baseActStats.hits).toBeGreaterThan(0);
      expect(baseActStats.misses).toBe(0);
    }
  });
});

describe('0:2 的 3-5（兩紅之後的強制局，尾家是忠臣 5）', () => {
  // 〈聽牌與決勝局〉一：0:2 的第 3 局組合裡一個壞人都不能有，求最穩——先用任務（125 一張失敗、4670 一張失敗）和湖（0 說 3 好）撐得住的人，
  // 再讀同一局 3-1～3-4：3、8 在 2389 上面內黑，把任務留給 5。7、0 外白 2389：尾家 5 上過失敗的 125，不讓他派是照著結果走，不讀成洗尾（原本的後驗已經讀了那兩張外白）。
  it('內黑的 3、8 更藍；外白的 7、0 不讀成洗尾', () => {
    const obs = obsOf(RED2_ROLES, SPOT_35, '5');
    for (const c of '70') expect(termsAt(obs, `3-2:${P(c)}`)).not.toContain('washTail');
    for (const c of '70') expect(red(obs, c)).toBeGreaterThan(Math.max(red(obs, '3'), red(obs, '8')));
    for (const c of '38') expect(red(obs, c, 7)).toBeLessThan(red(obs, c, 0));
  });
  it('派的隊帶內黑的 3、8 和自己，不帶外白的 7、0，也不帶 2（125 失敗的人、2389 的隊長）；全藍', () => {
    const built = spot(RED2_ROLES, SPOT_35, { kind: 'team', seat: '5' });
    for (const seed of ['', 'a', 'b']) {
      const team = answerScenario(built, DEFAULT_AGENT_TUNING, seed).team!;
      expect(team).toEqual(expect.arrayContaining([3, 5, 8]));
      for (const s of [2, 7, 10]) expect(team).not.toContain(s);
      expect(team.filter((s) => campOf(built.game.seatRoles[s - 1]) === 'evil')).toEqual([]);
    }
  }, 60_000);
});

describe('站長 spot：讀了第 3 局以後的票，任務結果還是排在前面', () => {
  const file = JSON.parse(fs.readFileSync(path.join(__dirname, '../scenarios/fixtures.json'), 'utf8')) as ScenarioFile;
  const built = (id: string): ReturnType<typeof buildScenario> => buildScenario(file.scenarios.find((fx) => fx.id === id)!);
  it('藍紅紅 4-1（R4MP-loyal-bluefail-fail）：兩個紅不同車', () => {
    const b = built('R4MP-loyal-bluefail-fail');
    for (const seed of ['', 's1', 's2']) {
      const team = answerScenario(b, DEFAULT_AGENT_TUNING, seed).team!;
      expect(team.filter((s) => campOf(b.game.seatRoles[s - 1]) === 'evil').length).toBeLessThanOrEqual(1);
    }
  }, 60_000);
  it('0:2 之後 3456 成功的 4-1（A1-belief-clean-after-two-fails）：第五個人不是兩支失敗隊都在的 7，7 也不比一支都沒上過的 1 乾淨', () => {
    const fx = file.scenarios.find((x) => x.id === 'A1-belief-clean-after-two-fails')!;
    // 原題的 1 在隊外贊成 7890（789 剛失敗，一定有紅）＝鐵紅（站長 12/05），第五個人只剩 7、8、9、0，一樣都不會讓第 4 局失敗。
    // 「第五個人」用同樣的任務結果、兩支失敗隊都走強制局（沒有人在隊外贊成）來問：1 就是一支都沒上過的人。
    const forced = buildScenario({ ...fx, record: ['123', '234', '345', '456', '789', 'oox', '1236', '1247', '1258', '1269', '7890', 'ooox', '0>3 o', '1345', '2346', '3456 12+', 'oooo', '3>4 o'] });
    for (const tuning of [DEFAULT_AGENT_TUNING, tuningForOpponent('weakHuman')]) for (const seed of ['', 's1', 's2']) {
      for (const [b, clean] of [[built(fx.id), false], [forced, true]] as const) {
        const a = answerScenario(b, tuning, seed);
        expect(a.team).toEqual(expect.arrayContaining([3, 4, 5, 6]));
        expect(a.team!.includes(1) && !clean).toBe(false);
        if (clean) expect(a.team).not.toContain(7);
        // 原題的 1 是鐵紅（上面），後驗也照這樣讀（`ironReadBelief`，#678）：比「一支都沒上過的 1」只問沒有外白的那一份。
        if (clean) expect(a.pRed![6]).toBeGreaterThan(a.pRed![0]);
        else expect(a.pRed![0]).toBeGreaterThan(a.pRed![6]);
      }
    }
  }, 60_000);
});
