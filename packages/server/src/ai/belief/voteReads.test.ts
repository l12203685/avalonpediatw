import { describe, expect, it } from 'vitest';
import { AGENT_TUNING_KEYS, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from '../AgentTuning';
import { flowReadFor } from '../explainFlow';
import { overridesForTable, tuningForOpponent } from '../humanProfile';
import { answerScenario, buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from '../scenarios/scenarioSuite';
import type { PlayerObservation } from '../types';
import { bayesOptionsOf, bayesWorlds, evidenceReadsOf, loyalFlowReadItems } from './BayesBelief';
import { LOYAL_FLOW_VIEW_ONCE, loyalFlowActPeaks, loyalFlowStrengthsOf, type LoyalFlowItem } from './loyalFlowView';
import { contraOnce, normalVote, sameCore, sourceWeights, voteReadLogs, voteReads, voteWeight, type VoteRead } from './voteReads';

/** 一份證據只算一次（`evidenceOnce`；百科 221、222、148、38、50、177；`docs/ai/LOYAL_VIEW.md` §19）。局面都是座位代號。 */
const P = (c: string): string => `P${c === '0' ? 10 : Number(c)}`;
const seats = (s: string): string[] => [...s].map(P);
const spot = (roles: string, record: readonly string[], ask: ScenarioAsk): ReturnType<typeof buildScenario> =>
  buildScenario({ id: 'once', cls: 'x', title: '', source: '', roles, record, ask, expect: [] } as unknown as ScenarioFixture);
const obsOf = (roles: string, record: readonly string[], seat: string): PlayerObservation =>
  ({ ...observationOf(spot(roles, record, { kind: 'team', seat })), seatTeam: 'good' } as PlayerObservation);
const BOT = DEFAULT_AGENT_TUNING;
const HUMAN = tuningForOpponent('avgHuman', DEFAULT_AGENT_TUNING);
const PRACTICE: AgentTuning = { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) };
const world = (obs: PlayerObservation, evidenceOnce: number, t: AgentTuning = BOT): ReturnType<typeof bayesWorlds> => bayesWorlds(obs, bayesOptionsOf({ ...t, evidenceOnce }));
const red = (obs: PlayerObservation, seat: string, once: number, t: AgentTuning = BOT): number => {
  const p = world(obs, once, t);
  return p.worlds.reduce((a, w, i) => a + ((w & p.bitOf(P(seat))) !== 0 ? p.wts[i] : 0), 0);
};
const clean = (obs: PlayerObservation, team: string, once: number, t: AgentTuning = BOT): number => {
  const p = world(obs, once, t);
  const m = seats(team).reduce((a, id) => a | p.bitOf(id), 0);
  return p.worlds.reduce((a, w, i) => a + ((w & m) === 0 ? p.wts[i] : 0), 0);
};
const reads = (obs: PlayerObservation, bits = 55): VoteRead[] => evidenceReadsOf(obs, bayesOptionsOf({ ...BOT, evidenceOnce: bits }));
const pick = (roles: string, record: readonly string[], seat: string, t: AgentTuning = BOT): string[] =>
  [...((answerScenario(spot(roles, record, { kind: 'team', seat }), t) as { team?: number[] }).team ?? [])].map((n) => String(n % 10)).sort();

const RIDES = ['134', '245', '356', '467', '159', 'ooo', '6789', '7890', '8901', '1590 23+', 'ooox', '0>4 o', '0234'];
const T8 = [...RIDES, '1593', '1592', '1593'];
const D6 = [...RIDES.slice(0, 12), '0234', '1540'];

describe('evidenceOnce：開關', () => {
  it('預設 55（位元 8 關著）、舊版 0；四個舊的照派開關不在了', () => {
    expect(DEFAULT_AGENT_TUNING.evidenceOnce).toBe(55);
    expect(LEGACY_AGENT_TUNING.evidenceOnce).toBe(0);
    expect(parseTuningFlag('evidenceOnce')).toEqual({ evidenceOnce: 55 });
    expect(parseTuningFlag('evidenceOnce=5')).toEqual({ evidenceOnce: 5 });
    for (const bad of ['64', '-1', 'x', '']) expect(() => parseTuningFlag(`evidenceOnce=${bad}`)).toThrow();
    for (const k of ['copyDiscount55', 'copyRepeat55b', 'copyFreq55b', 'loyalCopyCap63']) expect(AGENT_TUNING_KEYS as readonly string[]).not.toContain(k);
  });
});

describe('照派只算一份', () => {
  it('同一個核心 = 同一支隊，或同樣那幾個人只多（換）一個；只重疊兩個人不算', () => {
    expect(sameCore(seats('1593'), seats('159'))).toBe(true);
    expect(sameCore(seats('1593'), seats('1592'))).toBe(true);
    expect(sameCore(seats('1590'), seats('0234'))).toBe(false);
    expect(sameCore(seats('134'), seats('135'))).toBe(false);
  });
  it('第 k 次 = 1／√k，成功隊的照派再打折；自己坐過失敗任務的隊長第一次派算一份；照派永遠不比第一次重', () => {
    const o = obsOf('078695', T8, '4');
    const w = [...sourceWeights(o.voteHistory, o)];
    // 1590（9 家以外的人照派 159）：0 家還沒有自己的來源。
    expect(w[8]).toBeLessThan(0.3);
    // 失敗之後 1 家自己坐過那一隊：算一份；2、3 家只是跟。
    expect(w[10]).toBe(1);
    expect(w[11]).toBeLessThan(0.25);
    expect(w[12]).toBeLessThan(w[11]);
    expect(Math.max(...w)).toBeLessThanOrEqual(1);
  });
  it('兩個人的隊（5～7 人局第 1 局）：照派剛開過全藍的隊一樣是大家都會做的動作，只算 0.25；重複派沒開過的兩個人不打折', () => {
    const v = (round: number, attempt: number, leader: string, team: string): PlayerObservation['voteHistory'][number] =>
      ({ round, attempt, leader: P(leader), team: seats(team), approved: false, votes: {} } as unknown as PlayerObservation['voteHistory'][number]);
    const o = { lakeHistory: [], questHistory: [{ round: 1, team: seats('12'), result: 'success', failCount: 0 }, { round: 2, team: seats('234'), result: 'fail', failCount: 1 }] } as unknown as PlayerObservation;
    // 5 家沒坐過失敗任務：照派 12 = 0.25；3 家坐過失敗的 234，有自己的來源 = 1；45、45 不是照派開過的隊 = 1。
    expect([...sourceWeights([v(3, 1, '5', '12'), v(3, 2, '3', '12'), v(3, 3, '1', '45'), v(3, 4, '5', '45')], o)]).toEqual([0.25, 1, 1, 1]);
  });
  it('三個人照派沒有自己的來源，不會把 159 讀得更乾淨（T8）：打折後忠臣 4 家回到 1459，不再派 4789', () => {
    const before = obsOf('078695', RIDES, '1');
    expect(before.voteHistory.length).toBeGreaterThan(0);
    const o = obsOf('078695', T8, '4');
    expect(clean(o, '159', 1)).toBeGreaterThan(clean(o, '159', 0) + 0.05);
    expect(pick('078695', T8, '4', { ...BOT, evidenceOnce: 0 })).not.toEqual(['1', '4', '5', '9']);
    expect(pick('078695', T8, '4')).toEqual(['1', '4', '5', '9']);
    expect(pick('078695', T8, '4', HUMAN)).toEqual(['1', '4', '5', '9']);
  });
  it('正常票：在隊上贊成、不在隊上反對 = 位元 8 開著時不是證據', () => {
    const v = { round: 1, attempt: 1, leader: P('1'), team: seats('123'), approved: false, votes: { [P('1')]: true, [P('2')]: true, [P('3')]: false, [P('4')]: false, [P('5')]: true } } as PlayerObservation['voteHistory'][number];
    expect(['1', '2', '3', '4', '5'].map((c) => normalVote(v, P(c)))).toEqual([true, true, false, true, false]);
  });
});

describe('鐵咬', () => {
  it('D6：1 家自己坐過失敗的 1590、只換掉 9 → 9 更可疑，1 家自己不變；只算第一次', () => {
    const o = obsOf('078695', D6, '2');
    expect(reads(o).filter((r) => r.kind === 'bite').map((r) => [r.actor, r.ids])).toEqual([[P('1'), [P('9')]]]);
    for (const t of [BOT, HUMAN]) {
      expect(red(o, '9', 2, t)).toBeGreaterThan(red(o, '9', 0, t) + 0.05);
      // 只看鐵咬這一條：`leaderReads` 同一次派隊不讀第二次（這裡開關鐵咬，它就跟著讓開／接手），所以先關掉。
      expect(red(o, '1', 2, { ...t, leaderReads: 0 })).toBeCloseTo(red(o, '1', 0, { ...t, leaderReads: 0 }), 6);
    }
    // 練習房不帶 9 了；機器人桌、真人桌 9 偏紅了一點，還是在最乾淨的隊上（docs/ai/LOYAL_VIEW.md §19）。
    expect(pick('078695', D6, '2', PRACTICE)).not.toContain('9');
    expect(pick('078695', D6, '2', { ...PRACTICE, evidenceOnce: 0, leaderReads: 0 })).toContain('9');
    // 下一輪同一個人又咬同一隊一次：不多讀。
    const again = { ...o, voteHistory: [...o.voteHistory, { ...o.voteHistory[o.voteHistory.length - 1], attempt: 3 }] } as PlayerObservation;
    expect(reads(again).filter((r) => r.kind === 'bite')).toHaveLength(1);
  });
  const bites = (o: PlayerObservation): VoteRead[] => reads(o).filter((r) => r.kind === 'bite');
  it('同一次失敗咬同一個人：沒坐過的人第 k 個只算 1／√k（跟著說）；坐過那一隊的人各有自己的牌，各算一份', () => {
    // 459 oox 之後 6、7、8 家都沒坐過，都換掉 4。
    const crowd = bites(obsOf('412307', ['129', '238', '347', '456', '459', 'oox', '5629', '5971', '5983'], '9'));
    expect(crowd.every((r) => r.ids.join() === P('4'))).toBe(true);
    expect(crowd.length).toBeGreaterThanOrEqual(2);
    crowd.forEach((r, i) => expect(r.k).toBeCloseTo(crowd[0].k / Math.sqrt(i + 1), 9));
    // 1590 ooox：0 家、1 家都坐過，先後放掉 9。
    const both = bites(obsOf('078695', [...RIDES.slice(0, 12), '0152', '1053'], '2'));
    expect(both.map((r) => [r.actor, r.ids])).toEqual([[P('0'), [P('9')]], [P('1'), [P('9')]]]);
    expect(both[1].k).toBeCloseTo(both[0].k, 9);
    // 咬的是不同的人：不是同一件事，不打折。
    const apart = bites(obsOf('412307', ['129', '238', '347', '456', '459', 'oox', '5629', '4971'], '8'));
    expect(new Set(apart.map((r) => r.ids.join())).size).toBe(apart.length);
    apart.forEach((r) => expect(r.k).toBeCloseTo(crowd[0].k, 9));
  });
  it('咬的份量不看失敗之前那個核心被派過幾次，也不看他自己失敗之前派過', () => {
    const k = (r2: string[]): number => bites(obsOf('269075', ['125', '236', '347', '456', '578', 'ooo', ...r2, '0789', 'ooox', '1789'], '2'))[0].k;
    expect(k(['6123', '7234', '8345', '9456'])).toBeCloseTo(k(['6789', '7891', '8792', '9783']), 9);
    const own = (first: string): number => bites(obsOf('078695', [first, ...RIDES.slice(1, 12), '0234', '1593'], '2')).find((r) => r.actor === P('1'))!.k;
    expect(own('159')).toBeCloseTo(own('134'), 9);
  });
  it('兩張失敗的任務：不讀那張表；三個只帶一個 = 普通的信任票', () => {
    const o = { ...obsOf('498032', ['149 235+', 'oxx', '1235'], '3'), myPlayerId: P('7') } as PlayerObservation;
    expect(reads(o).some((r) => r.kind === 'bite')).toBe(false);
    expect(reads(o).filter((r) => r.kind === 'trustOne').map((r) => r.ids)).toEqual([[P('1')]]);
    expect(red(o, '1', 2)).toBeLessThan(red(o, '1', 0));
  });
  it('坐過失敗任務的隊長先放掉的人，比沒坐過的人放掉的重；第 1–2 局的內黑沒有新的讀法', () => {
    // 第 2 局開紅的 1590：坐過的 1 家先派、留 5 放掉 9、0；沒坐過的 2 家派一樣的取捨。
    const rides = RIDES.slice(0, 12);
    const inside = reads(obsOf('078695', [...rides, '0234', '1523'], '2'));
    expect(inside.filter((r) => r.kind === 'insideDrop').map((r) => [r.actor, r.ids])).toEqual([[P('1'), seats('90')]]);
    const outside = reads(obsOf('078695', [...rides, '0234', '1523', '2534'], '3'));
    expect(outside.filter((r) => r.kind === 'insideDrop').map((r) => r.actor)).toEqual([P('1')]);
    expect(reads(obsOf('890653', ['148 4-'], '2'))).toEqual([]);
  });
});

describe('黑白球', () => {
  it('外白：說的是後面派隊的人（第 1–2 局只說尾家），開過很多次的人比較輕，也不動他自己', () => {
    const first = reads(obsOf('529046', ['158 234+', 'oox', '1258 9+'], '3')).filter((r) => r.kind === 'whiteTail');
    expect(first.map((r) => [r.actor, r.ids])).toEqual([[P('9'), [P('6')]]]);
    const fresh = reads(obsOf('764983', ['126', '249 7+', '137'], '4')).find((r) => r.actor === P('7'))!;
    const habit = reads(obsOf('764983', ['126 7+', '249 7+', '137'], '4')).find((r) => r.actor === P('7') && r.tag === '1-2');
    expect(habit?.k ?? 0).toBeLessThan(fresh.k);
  });
  it('外白：已經被任務或湖點名的人不算（不讓他派是照著結果走）', () => {
    // 第 3 局 2 家外白 3 家派的隊，後面還輪得到 4、5 家：4 家坐過失敗的 0467，只說 5 家（9 家看）。
    const o = { ...obsOf('467182', ['128', '239', '340', '451', '512', 'ooo', '6789', '7890', '8901', '9012', '0467', 'ooox', '0>8 x', '1230 5+', '2310', '3190 2+'], '4'), myPlayerId: P('9') } as PlayerObservation;
    const later = reads(o).filter((r) => r.kind === 'whiteLater' && r.actor === P('2'));
    expect(later.map((r) => r.ids)).toEqual([[P('5')]]);
  });
  it('位元 8（預設關）：正常票 0 份只在第 3 局起、被否決的隊；第 1–2 局、出過任務的隊照舊', () => {
    const v = (round: number, approved: boolean): PlayerObservation['voteHistory'][number] =>
      ({ round, attempt: 1, leader: P('1'), team: seats('123'), approved, votes: { [P('1')]: true, [P('2')]: true, [P('4')]: false } } as PlayerObservation['voteHistory'][number]);
    expect([v(3, false), v(2, false), v(3, true)].map((x) => voteWeight([x], 0, P('2'), 1, 8))).toEqual([0, 1, 1]);
    expect(voteWeight([v(3, false)], 0, P('2'), 0.5, 1)).toBe(0.5);
  });
  // 真的紀錄、從決策讀的同一份清單（`loyalFlowReadItems`）走：[紀錄, 誰看（觀察者換成他）, 哪一次提議, 外白的人, 沒表態的隊外的人]。
  const PUSHED: [string, string[], string, string, string, string][] = [
    ['第 1 局，在隊上看', ['125 346+', 'oox'], '2', '1-1', '346', '7890'],
    ['第 1 局，不在隊上看', ['129 3456+', 'oox'], '8', '1-1', '3456', '70'],
    ['第 2 局，在隊上看', ['123', '234', '345', '456', '567', 'ooo', '6190 234+', 'ooox'], '9', '2-1', '234', '578'],
    ['第 2 局，不在隊上看', ['123', '234', '345', '456', '567', 'ooo', '6190 23+', 'ooox'], '8', '2-1', '23', '457'],
  ];
  /** 任何一個忠臣座位看這份公開紀錄（紀錄由座位順序上下一位隊長建，再把觀察者換成 `me`、清掉他的私有資訊）。 */
  const watch = (record: string[], me: string): PlayerObservation =>
    ({ ...observationOf(buildScenario({ id: 'push', cls: 'x', title: '', source: '', roles: '178096', record, ask: { kind: 'team' }, expect: [] } as unknown as ScenarioFixture)),
      myPlayerId: P(me), myRole: 'loyal', myTeam: 'good', seatTeam: 'good', knownEvils: [], knownWizards: [], myLakeResults: [] }) as PlayerObservation;
  it.each(PUSHED)('好幾個人外白推出一支失敗的隊（%s）：每一張外白一個動作、不合成團體；一張票最多算它最強的那一種讀法', (_n, record, me, at, whites) => {
    const o = watch(record, me);
    for (const t of [BOT, HUMAN, PRACTICE]) {
      const opts = bayesOptionsOf(t);
      const st = loyalFlowStrengthsOf(opts.loyalFlow!.phases);
      const items = loyalFlowReadItems(o, opts.loyalFlow!, 55);
      const failed = items.filter((x) => x.term === 'pushedFail');
      expect(failed.map((x) => x.act).sort()).toEqual(seats(whites).map((id) => `${at}:${id}`).sort());
      expect(failed.every((x) => x.mode === 'red')).toBe(true);
      expect(failed).toEqual(loyalFlowReadItems(o, opts.loyalFlow!, 0).filter((x) => x.term === 'pushedFail'));
      const p = bayesWorlds(o, opts);
      const peaks = loyalFlowActPeaks(items, p.worlds, p.bitOf, st, { dedupe: true });
      for (const x of failed) {
        const mine = items.filter((y) => y.act === x.act);
        const readings = [...new Set(mine.map((y) => y.reading ?? y.term))].map((r) => mine.filter((y) => (y.reading ?? y.term) === r));
        expect(readings.length).toBeGreaterThan(1); // 同一張票同時有別的讀法（whiteRegion、hostile…）。
        const strongest = Math.max(...readings.map((ys) => loyalFlowActPeaks(ys, p.worlds, p.bitOf, st, { dedupe: true }).get(x.act!)!));
        expect(peaks.get(x.act!)!).toBeLessThanOrEqual(strongest + 1e-9);
      }
    }
  });
  it.each(PUSHED)('好幾個人外白推出一支失敗的隊（%s）：推的人比沒表態的人可疑，可是沒有人變成確定的紅', (_n, record, me, _at, whites, silent) => {
    const o = watch(record, me);
    const mean = (xs: number[]): number => xs.reduce((a, x) => a + x, 0) / xs.length;
    for (const t of [BOT, HUMAN, PRACTICE]) {
      const push = [...whites].map((c) => red(o, c, 55, t));
      expect(mean(push)).toBeGreaterThan(mean([...silent].map((c) => red(o, c, 55, t))));
      push.forEach((x) => expect(x).toBeLessThan(0.95));
    }
  });
  const push = (a: string, act: string, term: LoyalFlowItem['term'] = 'pushedFail'): LoyalFlowItem => ({ term, a: P(a), mode: 'red', w: 1, why: `${act.split(':')[0]} ${P(a)} x`, act, round: 1 });
  it('前後矛盾：同一個人只算最重的一次', () => {
    const xs = [push('3', '1-2:P3', 'whiteRecip'), { ...push('3', '1-3:P3', 'selfContra'), w: 0.5 }, push('4', '1-3:P4', 'selfContra')];
    expect(contraOnce(xs, 16, LOYAL_FLOW_VIEW_ONCE).map((x) => [x.term, x.a])).toEqual([['whiteRecip', P('3')], ['selfContra', P('4')]]);
    expect(contraOnce(xs, 0, LOYAL_FLOW_VIEW_ONCE)).toHaveLength(3);
  });
  it('兩個已經確定的紅外白同一支隊：隊上的人更可疑，只算一次', () => {
    const o = obsOf('789012', ['123 456+', 'ooo', '1234 56+', 'oooo', '0>1 o', '1238 79+'], '4');
    const ctx = { bits: 32, certain: new Set(seats('79')) };
    const xs = voteReads(o, ctx).filter((r) => r.kind === 'exposed');
    expect(xs).toHaveLength(1);
    // 換第四個人再外白一次 = 同一個核心，不多算；換掉兩個人才是另一件事。
    const more = (team: string): number => voteReads({ ...o, voteHistory: [...o.voteHistory, { ...o.voteHistory[o.voteHistory.length - 1], attempt: 2, leader: P('2'), team: seats(team) }] } as PlayerObservation, ctx).filter((r) => r.kind === 'exposed').length;
    expect([more('1235'), more('2356')]).toEqual([1, 2]);
    expect(voteReads(o, { bits: 32, certain: new Set(seats('7')) }).filter((r) => r.kind === 'exposed')[0].k).toBeCloseTo(xs[0].k, 9);
  });
  it('全隊只有一個人反對大家都帶的人：反對的人較好、被反對的人較可疑；他們一起失敗過就不讀', () => {
    const mk = (fail: boolean): PlayerObservation => {
      const all = Object.fromEntries('1234567890'.split('').map((c) => [P(c), false]));
      const v = (round: number, attempt: number, leader: string, team: string, no = ''): PlayerObservation['voteHistory'][number] =>
        ({ round, attempt, leader: P(leader), team: seats(team), approved: false, votes: { ...all, ...Object.fromEntries(seats(team).filter((id) => id !== (no ? P(no) : '')).map((id) => [id, true])) } } as PlayerObservation['voteHistory'][number]);
      const q = fail ? [{ round: 2, team: seats('4789'), result: 'fail', failCount: 1 }] : [];
      return { ...obsOf('789012', ['123 456+', 'ooo', '2347 56+', 'ooox', '0>1 o'], '3'), myPlayerId: P('1'), lakeHistory: [], questHistory: q,
        voteHistory: [v(1, 1, '1', '129'), v(1, 2, '2', '239'), v(1, 3, '3', '359'), v(3, 3, '5', '4569', '4')] } as unknown as PlayerObservation;
    };
    const xs = voteReads(mk(false), { bits: 32 });
    expect(xs.map((r) => [r.kind, r.actor, r.ids])).toEqual([['lone', P('4'), [P('9')]]]);
    expect(voteReads(mk(true), { bits: 32 })).toEqual([]);
    // 梅林自己不讀：他知道反對的人不是梅林；換成他的忠臣視角（`myRole` 是忠臣）照忠臣讀。
    expect(voteReads({ ...mk(false), myRole: 'merlin' } as PlayerObservation, { bits: 32 })).toEqual([]);
    // 派西：反對的人不是拇指就不讀。
    expect(voteReads(mk(false), { bits: 32, thumbs: seats('67') })).toEqual([]);
  });
});

describe('voteReadLogs', () => {
  const worlds = [0b0011, 0b0101, 0b0110, 0b1001, 0b1010, 0b1100];
  const wts = [0.1, 0.2, 0.15, 0.25, 0.2, 0.1];
  const bit = (id: string): number => ({ a: 1, b: 2, c: 4, d: 8 })[id] ?? 0;
  const r = (actor: string, ids: string[], k: number): VoteRead => ({ kind: 'bite', tag: '2-1', actor, side: 'blue', ids, k, keep: true });
  const after = (xs: VoteRead[]): number[] => { const lp = voteReadLogs(xs, worlds, wts, bit) ?? wts.map(() => 0); const e = wts.map((w, i) => w * Math.exp(lp[i])); const t = e.reduce((x, y) => x + y, 0); return e.map((x) => x / t); };
  it('和先後順序無關；一個動作不改變那個人自己', () => {
    const xs = [r('a', ['b'], 0.4), r('c', ['d', 'b'], 0.3), r('b', ['c'], 0.2)];
    after(xs).forEach((x, i) => expect(x).toBeCloseTo(after([...xs].reverse())[i], 12));
    const one = after([r('a', ['b'], 0.8)]);
    const redA = (p: readonly number[]): number => p.reduce((s, x, i) => s + ((worlds[i] & 1) !== 0 ? x : 0), 0);
    expect(redA(one)).toBeCloseTo(redA(wts), 12);
  });
  it('沒有讀法 = 不動', () => { expect(voteReadLogs([], worlds, wts, bit)).toBeNull(); });
});

describe('理由', () => {
  it('鐵咬講得出「只換掉 9家」', () => {
    const o = obsOf('078695', D6, '2');
    const v = o.voteHistory.find((x) => x.leader === P('1') && x.round === 3)!;
    expect(flowReadFor(o, bayesOptionsOf(BOT), v, undefined, P('9'), true, () => 0)?.text ?? '').toMatch(/9家/);
  });
});
