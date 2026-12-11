import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag } from '../AgentTuning';
import { overridesForTable } from '../humanProfile';
import { buildScenario, observationOf } from '../scenarios/scenarioSuite';
import type { ScenarioFixture } from '../scenarios/scenarioSuite';
import type { PlayerObservation } from '../types';
import { bayesOptionsOf, bayesWorlds, ownViewMaxRound } from './BayesBelief';
import {
  loyalFlowItems, loyalFlowLogs, loyalFlowOwnViewApplies, loyalFlowSeatApplies, loyalFlowViewApplies, loyalTableWeight,
  LOYAL_FLOW_DONE_ROUND_DECAY, LOYAL_FLOW_LOGIC, LOYAL_FLOW_TABLE_PRIOR, LOYAL_FLOW_TERMS, LOYAL_FLOW_VIEW,
} from './loyalFlowView';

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
    // 4 延伸 1、不信 2 的 270、3 的 346 → B（4）藍的世界裡 7、0、6 偏紅（270 的兩個隊員各 1/2、346 的 6 是 1），再乘延伸的這一桌權重
    // （同一局別的延伸機會：3 的 346 帶回 1 的 4 但沒有帶我＝不是計分的那個選擇〔第六輪〕、沒有延伸 2 → 0／2 次）。
    const fx = loyalTableWeight(0, 2, LOYAL_FLOW_TABLE_PRIOR.extend);
    const rej = loyalFlowItems(Q1(), 2).filter((x) => x.term === 'extendReject').map((x) => `${x.a}/${x.b}@${(x.w / fx).toFixed(6)}`).sort();
    expect(rej).toEqual(['P10/P4@0.500000', 'P6/P4@1.000000', 'P7/P4@0.500000']);
    // B 延伸的隊長本人不會因為坐在別人的隊上被讀成「B 不信」（每日一題 SV1Q8 第 1 局：4 的 456 延伸 2 的 260；1 的 124 上的 2 不算）。
    const sv = loyalFlowItems(obsAs('764983', ['124', '260', '389', '456'], '5'), 2).filter((x) => x.term === 'extendReject');
    expect(sv.map((x) => x.a).sort()).toEqual(['P8', 'P9']);
    expect(sv[0].w).toBeCloseTo(sv[1].w, 12);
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
    // 3 的 369 疊 9（1、2 都選過）：這一桌沒有別的疊的機會 → 先驗 1 − 0.25；第 1 局已經出過任務，2-1 讀它時再乘衰減。
    expect(its.filter((x) => x.term === 'stack').map((x) => `${x.a}:${x.w}`)).toEqual([`P3:${0.75 * LOYAL_FLOW_DONE_ROUND_DECAY}`]);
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
  it('第 53 回合 Q1（Edward 更正後：23 至少一壞、670 多壞、149 多好、8 容錯）：預設和練習房設定都過硬門檻', () => {
    for (const t of [DEFAULT_AGENT_TUNING, { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) }]) {
      const pr = bayesWorlds(Q1(), bayesOptionsOf(t));
      const p = (c: string): number => pr.worlds.reduce((a, w, i) => a + ((w & pr.bitOf(P(c))) !== 0 ? pr.wts[i] : 0), 0);
      const good = Math.max(...[...'149'].map(p));
      expect(Math.min(...[...'670'].map(p))).toBeGreaterThan(good);
      expect(Math.max(p('2'), p('3'))).toBeGreaterThan(good);
      expect(p('2') + p('3')).toBeLessThanOrEqual(1.3);
      // 2、3 不會兩家都在 6、7、0 之上（第五輪審查後一度沒過；第六輪：比例和計分的資格一致之後恢復，docs/ai/LOYAL_VIEW.md §9）。
      expect(Math.min(p('2'), p('3'))).toBeLessThanOrEqual(Math.max(...[...'670'].map(p)));
    }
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
    expect(ho.map((x) => `${x.a}/${x.b}`).sort()).toEqual(['P8/P4', 'P8/P6']);
    expect(ho[0].w).toBeCloseTo(ho[1].w, 12);
    const hostile4 = its(obsAs('764983', ['123 46+', '257 8+'], '5')).find((x) => x.term === 'hostile' && x.a === 'P4')!;
    expect(ho[0].w + ho[1].w).toBeLessThan(hostile4.w + 1e-12);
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
    // 1-1 134、1-2 234、1-3 356、1-4 789（我是 0）：4 的 789 和 134、234、356 都不重疊（oppose），也整隊不認坐過的 1、2、3 的隊（snub）——
    // 同一對只算一次（oppose 0.3 × 0.8 > snub 0.5 × 0）。oppose 的比例拿掉 4 這一次提議的配對：2、3 的 3 個配對都沒有完全不重疊 → (3/3)(3 + 1)/(3 + 2) = 0.8。
    // snub：3 的 356 整隊不認 1、2（2 個配對，都整隊不認）→ 4 的整隊不認 = 習慣，權重 0。
    const t = its(obsAs('764983', ['134', '234', '356', '789'], '0'));
    expect(t.find((x) => x.term === 'oppose' && x.a === 'P4' && x.b === 'P1')!.w).toBeCloseTo(0.8, 12);
    expect(t.filter((x) => x.term === 'snub' && x.b === 'P4')).toEqual([]);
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
    // 尾派 = 1 × 這一桌的外灑權重（同一局另外 3 次提議都沒有外灑）× 任務結果之後的衰減。
    expect(s3.w).toBeCloseTo(loyalTableWeight(0, 3, LOYAL_FLOW_TABLE_PRIOR.leaderOff) * LOYAL_FLOW_DONE_ROUND_DECAY, 12);
  });
});

/** 第五輪審查（Codex，2026-12-11）：我的提議永遠不當白球讀法的對象、習慣沒有資訊、出過任務的局讓位給任務結果、一個選擇只算一次、extendReject、位元 2。 */
describe('loyalFlowView：第五輪審查（Codex）', () => {
  const its = (o: PlayerObservation) => loyalFlowItems(o, 2);
  const key = (x: { term: string; a: string; b?: string; why: string }): string => `${x.term}|${x.a}|${x.b ?? ''}|${x.why}`;

  it('High 1 我的提議不當 whiteRecip／pushedFail／hostileOther 的對象（外白我的隊 = 贊成我）', () => {
    // 我是 3：1 派 139、2 派 245（和 139 不重疊）、我派 345，9 外白——9 坐過 1 的隊、白了不帶 1、帶 2 那邊的人的隊，但那是我的隊。
    expect(its(obsAs('764983', ['139', '245', '345 9+'], '3')).filter((x) => x.term === 'whiteRecip' || (x.term === 'recipVictim' && x.a === 'P9'))).toEqual([]);
    // 對照：同樣的形狀、345 是別人（我是 0）派的 → whiteRecip:P9。
    expect(terms(obsAs('764983', ['139', '245', '345 9+'], '0'))).toContain('whiteRecip:P9');
    // 我的 345 通過、任務失敗：衝我那一隊的外白不算 pushedFail（對照：345 不是我派的就算）。
    expect(its(obsAs('764983', ['139', '245', '345 6789+', 'xoo'], '3')).filter((x) => x.term === 'pushedFail')).toEqual([]);
    expect(terms(obsAs('764983', ['139', '245', '345 6789+', 'xoo'], '0'))).toContain('pushedFail:P9');
    // hostileOther：1 的 124（沒有我）6 外白；我派 357，8 外白——8 贊成我的組合，不是對 6 有敵意（對照：357 是別人派的、我在隊上〔我是 5〕→ 算）。
    expect(its(obsAs('764983', ['124 6+', '256', '357 8+'], '3')).filter((x) => x.term === 'hostileOther')).toEqual([]);
    expect(terms(obsAs('764983', ['124 6+', '256', '357 8+'], '5'))).toContain('hostileOther:P8/P6');
  });

  it('High 2 習慣沒有資訊：每一次機會都這樣做的桌，權重 = 0（沒有平滑留下的正殘差）', () => {
    for (const p of Object.values(LOYAL_FLOW_TABLE_PRIOR)) {
      for (let n = 1; n <= 6; n++) expect(loyalTableWeight(n, n, p)).toBe(0);
      expect(loyalTableWeight(0, 0, p)).toBeCloseTo(1 - p.r0, 12);
      expect(loyalTableWeight(0, 3, p)).toBeGreaterThan(1 - p.r0);
      expect(loyalTableWeight(1, 3, p)).toBeLessThan(loyalTableWeight(0, 3, p));
    }
    // 外白：每一個隊外的人都外白 → 外白沒有我的隊不是敵意。
    expect(its(obsAs('764983', ['123 456789+', '234 156789+'], '0')).filter((x) => x.term === 'hostile')).toEqual([]);
    // 外灑：每一位隊長都外灑 → leaderOff 沒有資訊。
    expect(its(obsAs('764983', ['234', '345', '456'], '0')).filter((x) => x.term === 'leaderOff')).toEqual([]);
    // 反對：每一對提議都完全不重疊 → oppose 沒有資訊。
    expect(its(obsAs('764983', ['145', '267', '389'], '0')).filter((x) => x.term === 'oppose' || x.term === 'contra')).toEqual([]);
    // quick：每一位隊長都馬上選上一次剛外白的人 → 沒有資訊。
    expect(its(obsAs('764983', ['123 4+', '245 6+', '367'], '0')).filter((x) => x.term === 'quick')).toEqual([]);
    // 對照：只有 3 這樣做（2 沒有選剛外白的 4）→ quick:P3 有權重。
    expect(terms(obsAs('764983', ['123 4+', '256 7+', '378'], '0'))).toContain('quick:P3');
  });

  it('Medium 3 出過任務的局讓位給任務結果；第 2 局的機會不回頭改第 1 局的讀法', () => {
    // Spot 3 在 2-1 讀第 1 局：每一項（pushedFail 以外）= 沒有任務結果時的權重 × 衰減。
    const o = S3();
    const withQ = its(o).filter((x) => x.term !== 'pushedFail');
    const noQ = new Map(its({ ...o, questHistory: [] }).map((x) => [key(x), x.w]));
    expect(withQ.length).toBe(noQ.size);
    for (const x of withQ) expect(x.w).toBeCloseTo(noQ.get(key(x))! * LOYAL_FLOW_DONE_ROUND_DECAY, 12);
    // 第 2 局多了三次提議（含完全不重疊的 5678／4123），第 1 局的讀法完全不變。
    const r1 = (rec: string[]): string[] => its(obsAs('764983', rec, '0')).filter((x) => x.round === 1).map((x) => `${key(x)}@${x.w}`).sort();
    expect(r1(['145', '267', '389 1245+', 'ooo', '4123', '5678', '6012'])).toEqual(r1(['145', '267', '389 1245+', 'ooo', '4123']));
    expect(r1(['145', '267', '389 1245+', 'ooo', '4123']).length).toBeGreaterThan(0);
  });

  it('Medium 4 一個選擇只算一次：Q1 的 270 對 149 只有一筆（contra 取代 oppose）；459 對 149 只有一筆（extend，不再加 keep）', () => {
    const q = its(Q1());
    const pair = (a: string, b: string, sign: number) => q.filter((x) => x.b !== undefined && [x.a, x.b].sort().join('/') === [a, b].sort().join('/') && Math.sign(x.w) === sign && x.term !== 'contraPick');
    expect(pair('P1', 'P2', 1).map((x) => x.term)).toEqual(['contra']);
    expect(pair('P1', 'P4', -1).map((x) => x.term)).toEqual(['extend']);
    // contra 的強度 × 權重 = oppose 的那一份 ＋ 空格的加強（不會比單純的 oppose 弱，也不會是兩筆相加）。
    const c = pair('P1', 'P2', 1)[0];
    const fOpp = loyalTableWeight(0, 3, LOYAL_FLOW_TABLE_PRIOR.oppose);
    expect(LOYAL_FLOW_VIEW.contra * c.w).toBeGreaterThanOrEqual(LOYAL_FLOW_VIEW.oppose * fOpp - 1e-12);
    expect(LOYAL_FLOW_VIEW.contra * c.w).toBeLessThanOrEqual(LOYAL_FLOW_VIEW.contra * fOpp + 1e-12);
  });

  it('Low 5 extendReject：延伸的 B 帶了那一隊的隊長 = 沒有不信那一隊', () => {
    // 1 派 149、2 派 270、3 派 347（和 149、270 都有重疊：沒有被反對過，4 帶 3 不是「延伸 3」）、4 派 359（帶我、延伸 1、也帶了 3 本人）
    // → 4 沒有不信 3 的隊，347 的 7 不因此偏紅；270 的 7、0 照樣偏紅（各 1/2）。
    const rej = its(obsAs('286041', ['149', '270', '347', '359'], '5')).filter((x) => x.term === 'extendReject');
    expect(rej.map((x) => x.a).sort()).toEqual(['P10', 'P7']);
    expect(rej.every((x) => x.why.includes('不信 P2'))).toBe(true);
  });

  it('Low 6 只開投票（位元 2）時，挑隊的 ownView 照舊每局都讀（和整個關掉一樣）', () => {
    expect(loyalFlowOwnViewApplies({ phases: 2, maxRound: 2 }, S3())).toBe(false);
    expect(loyalFlowOwnViewApplies({ phases: 1, maxRound: 2 }, S3())).toBe(true);
    expect(loyalFlowOwnViewApplies({ phases: 1, maxRound: 2 }, { ...S3(), gamePhase: 'team_vote' } as PlayerObservation)).toBe(false);
    const on2 = bayesWorlds(S3(), bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 2 })).wts;
    const off = bayesWorlds(S3(), bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 })).wts;
    expect(on2).toEqual(off);
    // 對照：挑隊開著（位元 1）時 ownView 只讀第 1 局、而且讀資訊流，後驗不一樣。
    expect(bayesWorlds(S3(), bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 1 })).wts).not.toEqual(off);
  });
});

/** 第六輪審查（Codex 複查 103fc50，2026-12-11）：「這一桌也這樣做」和計分用同一個資格（docs/ai/LOYAL_VIEW.md §9）。 */
describe('loyalFlowView：第六輪審查（比例和計分的資格一致）', () => {
  const its = (o: PlayerObservation) => loyalFlowItems(o, 2);
  const w = (o: PlayerObservation, term: string, a: string, b?: string): number | undefined => its(o).find((x) => x.term === term && x.a === a && (b === undefined || x.b === b))?.w;

  it('延伸：沒帶我的隊不算「也延伸過」（Q1 的 346 沒有 5）；帶了我的隊才算', () => {
    // Q1：149／270／346／459。346 帶回 1 的 4 但沒有 5 → 不是延伸的「也這樣做」；4 的延伸權重 = 兩次別的機會都沒這樣做。
    expect(w(Q1(), 'extend', 'P1', 'P4')).toBeCloseTo(-loyalTableWeight(0, 2, LOYAL_FLOW_TABLE_PRIOR.extend), 12);
    // 對照：3 改派 345（帶回 4、也帶了我）= 延伸過 1 一次 → 4 的延伸權重照「別人也這樣做」打折。
    const o = obsOf('286041', ['149', '270', '345', '459']);
    expect(w(o, 'extend', 'P1', 'P4')).toBeCloseTo(-loyalTableWeight(1, 2, LOYAL_FLOW_TABLE_PRIOR.extend), 12);
  });

  it('空格：空下我的那一格不算「這一桌也這樣空」（計分也不讀空下我）；空下別人的才算', () => {
    // 從 contra（= fOpp ×（oppose ＋（contra − oppose）× fGap）／contra）和 contraPick（= fOpp × fGap）解出 fGap。
    const fGapOf = (o: PlayerObservation): number => {
      const c = w(o, 'contra', 'P1', 'P2')!;
      const pick = w(o, 'contraPick', 'P2', 'P10')!;
      const { contra: sc, oppose: so } = LOYAL_FLOW_VIEW;
      const fOpp = (c * sc - (sc - so) * pick) / so;
      return pick / fOpp;
    };
    // Q1：346 空下的是 5（我）、459 沒有空格 → 別人的空格比例 0／2。
    expect(fGapOf(Q1())).toBeCloseTo(loyalTableWeight(0, 2, LOYAL_FLOW_TABLE_PRIOR.gap), 12);
    // 對照：3 改派 368（單獨空下 7）→ 別人的空格比例 1／2。
    expect(fGapOf(obsOf('286041', ['149', '270', '368', '459']))).toBeCloseTo(loyalTableWeight(1, 2, LOYAL_FLOW_TABLE_PRIOR.gap), 12);
  });
});
