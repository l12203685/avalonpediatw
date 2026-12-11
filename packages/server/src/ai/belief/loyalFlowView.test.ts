import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag } from '../AgentTuning';
import { buildScenario, observationOf } from '../scenarios/scenarioSuite';
import type { ScenarioFixture } from '../scenarios/scenarioSuite';
import type { PlayerObservation } from '../types';
import { bayesOptionsOf, bayesWorlds, ownViewMaxRound } from './BayesBelief';
import { loyalFlowItems, loyalFlowLogs, loyalFlowSeatApplies, loyalFlowViewApplies, LOYAL_FLOW_LOGIC, LOYAL_FLOW_TERMS, LOYAL_FLOW_VIEW } from './loyalFlowView';

/**
 * 忠臣視角的資訊流（`loyalFlowView`，Edward 2026-12-11；`docs/ai/LOYAL_VIEW.md`）。
 * 三題 Edward 的忠臣排序（Spot 2、Spot 3、第 53 回合 Q1）用預設選項逐條檢查；每一項訊號用最小的局面檢查會不會觸發。
 */
function obsOf(roles: string, record: string[], seat = '5'): PlayerObservation {
  const built = buildScenario({ id: 'x', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat }, expect: [] } as unknown as ScenarioFixture);
  return { ...observationOf(built), seatTeam: 'good' } as PlayerObservation;
}
/** 只讀訊號清單用：下一位隊長的觀察，觀察者換成 me（`loyalFlowItems` 只用 myPlayerId 和公開紀錄）。 */
function obsAs(roles: string, record: string[], me: string): PlayerObservation {
  const built = buildScenario({ id: 'x', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team' }, expect: [] } as unknown as ScenarioFixture);
  return { ...observationOf(built), seatTeam: 'good', myPlayerId: me === '0' ? 'P10' : `P${me}` } as PlayerObservation;
}
const S2 = (): PlayerObservation => obsOf('324089', ['137', '249', '359', '479']);
const S3 = (): PlayerObservation => obsOf('764983', ['126 0+', '249', '135 8+', '378 149+', 'oox']);
const Q1 = (): PlayerObservation => obsOf('286041', ['149', '270', '346', '459']);
const P = (c: string): string => `P${c === '0' ? 10 : Number(c)}`;

function pRed(obs: PlayerObservation, lfv: number): Map<string, number> {
  const p = bayesWorlds(obs, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: lfv }));
  const out = new Map<string, number>();
  for (const id of obs.allPlayerIds) if (id !== obs.myPlayerId) out.set(id, p.worlds.reduce((a, w, i) => a + ((w & p.bitOf(id)) !== 0 ? p.wts[i] : 0), 0));
  return out;
}
/** 預設的開關值（3 = 挑隊、投票；派西位元 4 關）。 */
const LFV = DEFAULT_AGENT_TUNING.loyalFlowView;
const rankOf = (m: Map<string, number>, c: string): number => [...m.values()].filter((x) => x > m.get(P(c))! + 1e-12).length + 1;
const terms = (obs: PlayerObservation): string[] => loyalFlowItems(obs, 2).map((x) => `${x.term}:${x.a}${x.b ? `/${x.b}` : ''}`);

describe('loyalFlowView：開關與範圍', () => {
  it('default on for loyal seats (3 = pick, vote; Percival bit 4 off); legacy off; parse range 0–15', () => {
    expect(DEFAULT_AGENT_TUNING.loyalFlowView).toBe(3);
    expect(LEGACY_AGENT_TUNING.loyalFlowView).toBe(0);
    // 裸旗標 = 預設值（3：派西位元 4 關），不是 7。
    expect(parseTuningFlag('loyalFlowView')).toEqual({ loyalFlowView: DEFAULT_AGENT_TUNING.loyalFlowView });
    expect(parseTuningFlag('loyalFlowView=0')).toEqual({ loyalFlowView: 0 });
    expect(parseTuningFlag('loyalFlowView=15')).toEqual({ loyalFlowView: 15 });
    expect(() => parseTuningFlag('loyalFlowView=16')).toThrow();
  });
  it('off → no option, ownView keeps every round; on → ownView only round 1 unless bit 8 or ownViewRounds is set', () => {
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 }).loyalFlow).toBeUndefined();
    expect(ownViewMaxRound({ loyalFlowView: 0, ownViewRounds: 0 })).toBe(0);
    expect(ownViewMaxRound({ loyalFlowView: 7, ownViewRounds: 0 })).toBe(1);
    expect(ownViewMaxRound({ loyalFlowView: 15, ownViewRounds: 0 })).toBe(0);
    expect(ownViewMaxRound({ loyalFlowView: 7, ownViewRounds: 3 })).toBe(3);
    expect(ownViewMaxRound({ loyalFlowView: 4, ownViewRounds: 0 })).toBe(0);
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 7 }).loyalFlow).toEqual({ phases: 7, maxRound: 2 });
    // 非整數照四捨五入（和 ownViewMaxRound、phases 一致）：2.6 → 3 開、0.4 → 0 關。
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 2.6 }).loyalFlow).toEqual({ phases: 3, maxRound: 2 });
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0.4 }).loyalFlow).toBeUndefined();
    // 遞迴讀法的第 0 層不讀。
    const lead = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 7 });
    expect(lead.recursiveLevel0?.loyalFlow).toBeUndefined();
  });
  it('gate: blue loyal (Percival with bit 4), 10 players, picked phases; Merlin, reds and public views untouched', () => {
    const o = S2();
    expect(loyalFlowViewApplies({ phases: 1, maxRound: 2 }, o)).toBe(true);
    expect(loyalFlowViewApplies({ phases: 2, maxRound: 2 }, o)).toBe(false);
    expect(loyalFlowViewApplies({ phases: 3, maxRound: 2 }, { ...o, myRole: 'percival' })).toBe(false);
    expect(loyalFlowViewApplies({ phases: 7, maxRound: 2 }, { ...o, myRole: 'percival' })).toBe(true);
    expect(loyalFlowViewApplies({ phases: 7, maxRound: 2 }, { ...o, myRole: 'merlin' })).toBe(false);
    expect(loyalFlowViewApplies({ phases: 7, maxRound: 2 }, { ...o, myTeam: 'evil', seatTeam: 'evil' })).toBe(false);
    expect(loyalFlowViewApplies({ phases: 7, maxRound: 2 }, { ...o, publicLoyalView: true })).toBe(false);
    expect(loyalFlowViewApplies({ phases: 7, maxRound: 2 }, { ...o, allPlayerIds: o.allPlayerIds.slice(0, 8) })).toBe(false);
  });
  it('every term has a logic strength; current strengths = Edward\'s logic values (no fitting)', () => {
    for (const t of LOYAL_FLOW_TERMS) expect(Number.isFinite(LOYAL_FLOW_LOGIC[t])).toBe(true);
    expect(LOYAL_FLOW_VIEW).toEqual(LOYAL_FLOW_LOGIC);
  });
});

describe('loyalFlowView：每一次提議當成對前面提議的回應', () => {
  it('Spot 2：3 不認派過自己的 1、抄 2 的 9（recip、copy）；4 疊 9（stack）', () => {
    const t = terms(S2());
    expect(t).toContain('recip:P3');
    expect(t).toContain('recipVictim:P3/P1');
    expect(t).toContain('copy:P3/P9');
    expect(t).toContain('stack:P4');
    expect(t).toContain('copy:P4/P9');
    expect(t.some((x) => x.startsWith('extend'))).toBe(false);
  });
  it('Spot 3：4 外灑洗掉我、馬上選剛外白的 8；9 坐過 2 的隊卻突然外白（whiteRecip）；8 的白對 0 有敵意', () => {
    const t = terms(S3());
    expect(t).toContain('leaderOff:P4');
    expect(t).toContain('quick:P4');
    expect(t).toContain('whiteRecip:P9');
    expect(t).toContain('hostileOther:P8/P10');
    expect(t).toContain('hostile:P10');
  });
  it('Q1：2 帶 1 單獨空下的 0、和 1 完全不重疊（contra）；4 帶我、延伸 1、不信 2（extend）', () => {
    const t = terms(Q1());
    expect(t).toContain('contra:P1/P2');
    expect(t).toContain('contraPick:P2/P10');
    expect(t).toContain('extend:P1/P4');
    expect(t).toContain('extendLeader:P4');
    // 4 延伸 1、不信 2 的 270、3 的 346 → B（4）藍的世界裡 7、0、6 偏紅（270 的兩個隊員各 1/2、346 的 6 是 1）。
    const rej = loyalFlowItems(Q1(), 2).filter((x) => x.term === 'extendReject').map((x) => `${x.a}/${x.b}@${x.w}`).sort();
    expect(rej).toEqual(['P10/P4@0.5', 'P6/P4@1', 'P7/P4@0.5']);
    // B 延伸的隊長本人不會因為坐在別人的隊上被讀成「B 不信」（每日一題 SV1Q8 第 1 局：4 的 456 延伸 2 的 260；1 的 124 上的 2 不算）。
    const sv = loyalFlowItems(obsAs('764983', ['124', '260', '389', '456'], '5'), 2).filter((x) => x.term === 'extendReject').map((x) => `${x.a}/${x.b}@${x.w}`).sort();
    expect(sv).toEqual(['P8/P4@0.5', 'P9/P4@0.5']);
  });
  it('百科 W5（679 1+／247／169 3+／148）：4 帶的 1 是更早的隊長（不是抄 3 的）、4 帶了 1 本人（不是跟 1 打對立）', () => {
    const t = terms(obsAs('927306', ['679 1+', '247', '169 3+', '148'], '5'));
    expect(t.filter((x) => x.startsWith('recip') || x.startsWith('copy') || x.startsWith('contra'))).toEqual([]);
    // 對照：Spot 2 的 3 抄 2 的 9（9 沒當過隊長）照樣是 recip；Spot 3 的 4 抄 3（3 就是 O 本人，不是更早的隊長）照樣是 recip。
    expect(terms(S2())).toContain('recip:P3');
    expect(terms(S3())).toContain('recip:P4');
  });
  it('my own proposals are only replied to, never read as a move; rounds 3+ are not read', () => {
    const o = S2();
    const mine = { ...o, voteHistory: o.voteHistory.map((v) => ({ ...v, leader: o.myPlayerId })) };
    expect(loyalFlowItems(mine, 2).filter((x) => x.a === o.myPlayerId)).toEqual([]);
    const late = { ...o, voteHistory: o.voteHistory.map((v) => ({ ...v, round: 3 })) };
    expect(loyalFlowItems(late, 2)).toEqual([]);
  });
  it('stack／recip reset at a mission result: picking last round\'s popular players is not a stack; one stack item per proposal, table-discounted', () => {
    // 1-1 139、1-2 239、1-3 369 過、任務 ooo；2-1 4 派 4589（9 在第 1 局被 1、2、3 選過——但中間出過任務）。
    const o = obsOf('324089', ['139', '239', '369 1247+', 'ooo', '4589']);
    const its = loyalFlowItems(o, 2);
    expect(its.filter((x) => x.term === 'stack').map((x) => `${x.a}:${x.w}`)).toEqual(['P3:0.75']);
    expect(its.filter((x) => (x.term === 'stack' || x.term === 'copy' || x.term === 'recip') && x.a === 'P4')).toEqual([]);
  });
  it('nothing fires → null (the posterior is left alone)', () => {
    expect(loyalFlowLogs([], [1, 2, 3], () => 1)).toBeNull();
  });
});

describe('loyalFlowView：Edward 的忠臣排序（預設選項）', () => {
  it('Spot 2：{3,4,9} 前三；{6,8,0} 高過 {1,7}；2 在中間（第 4–8）', () => {
    const m = pRed(S2(), LFV);
    for (const c of '349') expect(rankOf(m, c)).toBeLessThanOrEqual(3);
    for (const a of '680') for (const b of '17') expect(m.get(P(a))!).toBeGreaterThan(m.get(P(b))!);
    expect(rankOf(m, '2')).toBeGreaterThanOrEqual(4);
    expect(rankOf(m, '2')).toBeLessThanOrEqual(8);
  });
  it('Spot 3：4 最壞；9 高過 1；{1,9} 高過 0；3／7／8 至少一個前 5；2、6 最後三名', () => {
    const m = pRed(S3(), LFV);
    expect(rankOf(m, '4')).toBe(1);
    expect(m.get(P('9'))!).toBeGreaterThan(m.get(P('1'))!);
    expect(m.get(P('1'))!).toBeGreaterThan(m.get(P('0'))!);
    expect([...'378'].some((c) => rankOf(m, c) <= 5)).toBe(true);
    expect(rankOf(m, '2')).toBeGreaterThanOrEqual(7);
    expect(rankOf(m, '6')).toBeGreaterThanOrEqual(7);
  });
  it('第 53 回合 Q1（Edward 更正後：23 至少一壞、670 多壞、149 多好、8 容錯）', () => {
    const m = pRed(Q1(), LFV);
    const p = (c: string): number => m.get(P(c))!;
    const good = Math.max(...[...'149'].map(p));
    expect(Math.min(...[...'670'].map(p))).toBeGreaterThan(good);
    expect(Math.max(p('2'), p('3'))).toBeGreaterThan(good);
    expect(p('2') + p('3')).toBeLessThanOrEqual(1.3);
    expect(Math.min(p('2'), p('3'))).toBeLessThanOrEqual(Math.max(...[...'670'].map(p)));
  });
  it('flag off: the three orderings fail (the old reading — recorded, so a change shows up here)', () => {
    const m2 = pRed(S2(), 0);
    expect(['3', '4', '9'].every((c) => rankOf(m2, c) <= 3)).toBe(false);
    const m3 = pRed(S3(), 0);
    expect(rankOf(m3, '4')).not.toBe(1);
  });
});

/** 審查第 3 輪（Gemini round 1，2026-12-11）的每一條修正：讀法只配同一局、我的提議永遠不是敵意、一次提議算一次、照這一桌打折。 */
describe('loyalFlowView：審查修正（同一局、我的提議、一次提議算一次）', () => {
  const its = (o: PlayerObservation) => loyalFlowItems(o, 2);
  const has = (o: PlayerObservation, t: string): boolean => terms(o).includes(t);

  it('High 1 quick：上一次提議要同一局、沒有通過（通過出任務之後選誰是在讀任務結果）', () => {
    // 1-3 369 1247+ 通過、任務 ooo；2-1 4 派 4127（1、2、7 剛外白通過的隊）→ 不是 quick。
    expect(its(obsAs('324089', ['139', '239', '369 1247+', 'ooo', '4127'], '5')).filter((x) => x.term === 'quick')).toEqual([]);
    // 同一局、沒通過：1-2 239 78+（5 票，沒通過）之後 3 派 378 → quick:P3。
    expect(has(obsAs('324089', ['139', '239 78+', '378'], '5'), 'quick:P3')).toBe(true);
  });

  it('High 2 hostileOther：只看同一局；一次白球的敵意總量 1，平分給被排除的人', () => {
    // 1-1 123 46+（沒有我）→ 4、6 是 Y；1-2 257 8+（有我、沒有 4、6）→ 8 對 4、6 各 1/2。
    const ho = its(obsAs('764983', ['123 46+', '257 8+'], '5')).filter((x) => x.term === 'hostileOther');
    expect(ho.map((x) => `${x.a}/${x.b}@${x.w}`).sort()).toEqual(['P8/P4@0.5', 'P8/P6@0.5']);
    // 第 1 局外白過的人（1、2、7）到了第 2 局（中間出過任務）不再是 Y。
    expect(its(obsAs('324089', ['139', '239', '369 1247+', 'ooo', '4589 6+'], '5')).filter((x) => x.term === 'hostileOther')).toEqual([]);
  });

  it('High 3 recip／whiteRecip：我（已知是好人）派的隊不算「A 的反對者」', () => {
    // 我是 2：1 派 134（帶 3）、我派 256（和 134 不重疊）、3 派 367（不帶 1、帶我隊上的 6）→ 不是 recip、不是 copy、1 不因此變藍。
    const a = its(obsAs('764983', ['134', '256', '367'], '2'));
    expect(a.filter((x) => x.term === 'recip' || x.term === 'recipVictim' || x.term === 'copy')).toEqual([]);
    // 對照：同樣的形狀、中間那一隊是別人（我是 0）派的 → recip:P3。
    expect(has(obsAs('764983', ['134', '256', '367'], '0'), 'recip:P3')).toBe(true);
    // whiteRecip：3 坐過 1 的 134，我派 256，4 派 469（不帶 1、帶我隊上的 6），3 外白 → 不是 whiteRecip。
    expect(its(obsAs('764983', ['134', '256', '378', '469 3+'], '2')).filter((x) => x.term === 'whiteRecip')).toEqual([]);
  });

  it('Medium 4 snub／keep／oppose／extend／contra：只配同一局；extendLeader 每一次提議一次', () => {
    // 1-1 134、1-2 239、1-3 369 1247+ 通過、任務 ooo；2-1 4 派 4578（和第 1 局每一隊都不重疊、不帶 1、3）→ 沒有 snub／keep／oppose。
    const r2 = its(obsAs('324089', ['134', '239', '369 1247+', 'ooo', '4578'], '5'));
    expect(r2.filter((x) => (x.term === 'snub' || x.term === 'keep' || x.term === 'oppose') && x.b === 'P4' || x.a === 'P4' && (x.term === 'oppose' || x.term === 'snub'))).toEqual([]);
    // contra：1 的 149 單獨空下 0；第 2 局 4 派 0678（和 149 不重疊、帶 0）→ 不是 contra（中間出過任務）。
    expect(its(obsAs('324089', ['149', '236', '378 1246+', 'ooo', '0678'], '5')).filter((x) => x.term === 'contra' || x.term === 'contraPick')).toEqual([]);
    // extend：4 的 568 同時延伸 1 的 167 和 2 的 278（兩隊都被 3 的 390 完全不重疊地反對過）→ extend 兩筆、extendLeader 一筆。
    const ex = its(obsAs('764983', ['167', '278', '390', '568'], '5'));
    expect(ex.filter((x) => x.term === 'extend').map((x) => `${x.a}/${x.b}`).sort()).toEqual(['P1/P4', 'P2/P4']);
    expect(ex.filter((x) => x.term === 'extendLeader').map((x) => x.a)).toEqual(['P4']);
  });

  it('Medium 5 ownView 只讀第 1 局：只在開關範圍裡的座位（10 人局忠臣）；派西（沒有位元 4）照舊每局都讀', () => {
    const def = bayesOptionsOf(DEFAULT_AGENT_TUNING);
    expect(def.ownView?.maxRound).toBe(DEFAULT_AGENT_TUNING.ownViewRounds);
    expect(def.ownView?.loyalMaxRound).toBe(1);
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 }).ownView?.loyalMaxRound).toBeUndefined();
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 11 }).ownView?.loyalMaxRound).toBeUndefined();
    // 第 2 局挑隊的派西（ownViewScope 2：ownView 也讀派西）：預設（位元 4 關）和整個關掉一樣——ownView 沒有被縮成只讀第 1 局。
    const perc = { ...S3(), myRole: 'percival', knownWizards: ['P7', 'P3'] } as PlayerObservation;
    expect(loyalFlowSeatApplies(def.loyalFlow, perc)).toBe(false);
    const on = bayesWorlds(perc, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ownViewScope: 2 })).wts;
    const off = bayesWorlds({ ...perc }, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ownViewScope: 2, loyalFlowView: 0 })).wts;
    expect(on).toEqual(off);
    // 忠臣座位（範圍裡）：第 2 局 ownView 不讀 = 直接把 maxRound 設 1 的結果。
    const lo = S3();
    const forced = bayesWorlds(lo, { ...def, ownView: { ...def.ownView!, maxRound: 1, loyalMaxRound: undefined } }).wts;
    expect(bayesWorlds(S3(), def).wts).toEqual(forced);
  });

  it('Medium 6 copy 用照這一桌打折的權重、同一次提議同一人只算一次；snub／oppose 的比例拿掉同一次提議自己的配對', () => {
    const s2 = its(S2());
    const recip3 = s2.find((x) => x.term === 'recip' && x.a === 'P3')!;
    expect(s2.find((x) => x.term === 'copy' && x.a === 'P3' && x.b === 'P9')!.w).toBeCloseTo(recip3.w, 12);
    for (const o of [S2(), S3(), Q1()]) {
      const keys = its(o).filter((x) => x.term === 'copy').map((x) => `${x.why.split(' ')[0]}|${x.a}|${x.b}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
    // 1-1 134、1-2 234、1-3 356、1-4 789（我是 0）：4 的 789 一次整隊不認 1、2——比例只用 3 的那一次（2 個配對、都整隊不認）：(2 + 1) / (2 + 2) = 0.75。
    const t = its(obsAs('764983', ['134', '234', '356', '789'], '0'));
    expect(t.find((x) => x.term === 'snub' && x.a === 'P1' && x.b === 'P4')!.w).toBeCloseTo(0.25, 12);
    // oppose：4 的 789 和 134、234、356 都不重疊；比例只用 2、3 的 3 個配對（都沒有完全不重疊）：(0 + 1) / (3 + 2) = 0.2。
    expect(t.find((x) => x.term === 'oppose' && x.a === 'P4' && x.b === 'P1')!.w).toBeCloseTo(0.8, 12);
  });

  it('我外灑的提議：外白 = 贊成我的組合，不是 hostile；也不當 hostileOther 的「被排除的人」', () => {
    // 我是 1：1-1 我外灑 234、0 外白；1-2 2 派 156（有我）、8 外白。
    const a = its(obsAs('764983', ['234 0+', '156 8+'], '1'));
    expect(a.filter((x) => x.term === 'hostile' || x.term === 'hostileOther')).toEqual([]);
    // 對照：同樣的形狀、1-1 是別人（我是 5）外灑 → hostile:P10、hostileOther:P8/P10。
    const b = terms(obsAs('764983', ['234 0+', '156 8+'], '5'));
    expect(b).toContain('hostile:P10');
    expect(b).toContain('hostileOther:P8/P10');
  });

  it('Medium 7 contra：A 是我時不讀（不會出現 a = 我的項）', () => {
    const o = obsAs('764983', ['149', '270', '346', '459'], '1');
    expect(its(o).filter((x) => x.term === 'contra' || x.term === 'contraPick')).toEqual([]);
    expect(its(o).filter((x) => x.a === o.myPlayerId)).toEqual([]);
  });

  it('Low：leaderOff 的說明照實際條件（尾派 vs 這一局後面還輪得到我）', () => {
    const s3 = its(S3()).find((x) => x.term === 'leaderOff')!;
    expect(s3.why).toContain('洗掉我的尾派');
    expect(s3.w).toBe(1);
  });
});
