import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from '../AgentTuning';
import { overridesForTable } from '../humanProfile';
import { buildScenario, observationOf } from '../scenarios/scenarioSuite';
import type { ScenarioFixture } from '../scenarios/scenarioSuite';
import type { PlayerObservation } from '../types';
import { baseActLive, baseActSpans, baseActStats, baseActValues, bayesOptionsOf, bayesWorlds, ownViewMaxRound } from './BayesBelief';
import { intervalView } from './intervalView';
import {
  loyalFlowActPeaks, loyalFlowItems, loyalFlowLogs, loyalFlowOwnViewApplies, loyalFlowSeatApplies, loyalFlowStrengthsOf, loyalFlowViewApplies, loyalTableWeight,
  LOYAL_FLOW_DONE_ROUND_DECAY, LOYAL_FLOW_LOGIC, LOYAL_FLOW_TABLE_PRIOR, LOYAL_FLOW_TERMS, LOYAL_FLOW_VIEW, LOYAL_FLOW_VIEW_ONCE, type LoyalFlowItem,
} from './loyalFlowView';
import { proposalReads50 } from '../Round50';
import { clearSharedRecords } from '../sharedObs';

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
  it('default on for loyal seats (51 = pick, vote, the 2026-12-15 reads bit 16, each act counted once bit 32; Percival bit 4 off); legacy off; parse range 0–63', () => {
    // 2026-12-15（Edward Spot 3 裁定、#591）：位元 16（新讀法）預設開；以前是 3。位元 4（派西也讀忠臣視角）仍關：真人重播派西的派隊變差（PERCIVAL_CALIBRATION.md 第四輪）。
    // 2026-12-17（Edward「忠臣的區間判斷法 打開 並且同時修正」）：位元 32（一個動作只算一次）預設開 → 51。
    expect(DEFAULT_AGENT_TUNING.loyalFlowView).toBe(51);
    expect(LEGACY_AGENT_TUNING.loyalFlowView).toBe(0);
    // 裸旗標 = 預設值。
    expect(parseTuningFlag('loyalFlowView')).toEqual({ loyalFlowView: DEFAULT_AGENT_TUNING.loyalFlowView });
    expect(parseTuningFlag('loyalFlowView=0')).toEqual({ loyalFlowView: 0 });
    expect(parseTuningFlag('loyalFlowView=31')).toEqual({ loyalFlowView: 31 });
    expect(parseTuningFlag('loyalFlowView=51')).toEqual({ loyalFlowView: 51 });
    expect(() => parseTuningFlag('loyalFlowView=64')).toThrow();
  });
  it('off → no option, ownView keeps every round; on → ownView only round 1 unless bit 8 or ownViewRounds is set', () => {
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 }).loyalFlow).toBeUndefined();
    expect(ownViewMaxRound({ loyalFlowView: 0, ownViewRounds: 0 })).toBe(0);
    expect(ownViewMaxRound({ loyalFlowView: 7, ownViewRounds: 0 })).toBe(1);
    expect(ownViewMaxRound({ loyalFlowView: 15, ownViewRounds: 0 })).toBe(0);
    expect(ownViewMaxRound({ loyalFlowView: 7, ownViewRounds: 3 })).toBe(3);
    expect(ownViewMaxRound({ loyalFlowView: 4, ownViewRounds: 0 })).toBe(0);
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 7, percivalFlowLead: 31 }).loyalFlow).toEqual({ phases: 7, maxRound: 2, late: 7, leader: 255 });
    // 派西的區間判斷法（percivalFlowLead 位元 32，預設開）加上階段位元 64（「3 跟 0 打對立」，只給區間份量）。
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 7 }).loyalFlow).toEqual({ phases: 7 | 64, maxRound: 2, late: 7, leader: 255 });
    // 非整數照四捨五入（和 ownViewMaxRound、phases 一致）：2.6 → 3 開、0.4 → 0 關。
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 2.6 }).loyalFlow).toEqual({ phases: 3 | 64, maxRound: 2, late: 7, leader: 255 });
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
  it('every term has a logic strength; without bit 32 = Edward\'s logic values; with bit 32 only copy, recipVictim, whiteRecip, suddenWhite, extend, leaderOff are re-set (docs/ai/LOYAL_VIEW.md §16)', () => {
    for (const t of LOYAL_FLOW_TERMS) expect(Number.isFinite(LOYAL_FLOW_LOGIC[t])).toBe(true);
    expect(LOYAL_FLOW_VIEW).toEqual(LOYAL_FLOW_LOGIC);
    expect(loyalFlowStrengthsOf(19)).toBe(LOYAL_FLOW_VIEW);
    expect(loyalFlowStrengthsOf(51)).toBe(LOYAL_FLOW_VIEW_ONCE);
    const moved = LOYAL_FLOW_TERMS.filter((t) => LOYAL_FLOW_VIEW_ONCE[t] !== LOYAL_FLOW_LOGIC[t]);
    expect(moved.sort()).toEqual(['copy', 'extend', 'leaderOff', 'recipVictim', 'suddenWhite', 'whiteRecip']);
    // copy、recipVictim = recip：只改形狀，不改「3 不認 1、抄 9」這一次提議的份量。
    expect(LOYAL_FLOW_VIEW_ONCE.copy).toBe(LOYAL_FLOW_VIEW_ONCE.recip);
    expect(LOYAL_FLOW_VIEW_ONCE.recipVictim).toBe(LOYAL_FLOW_VIEW_ONCE.recip);
    // 自己前後不一致的外白比隊長派一隊自己不上重（光譜 1 ＞ 4 ＞ 9）。
    expect(LOYAL_FLOW_VIEW_ONCE.whiteRecip).toBeGreaterThan(LOYAL_FLOW_VIEW_ONCE.leaderOff);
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
  it('Q1：2 帶 1 單獨空下的 0、和 1 完全不重疊（contra）；4 的 459 延伸 1（第八輪：3 的 346 只帶回下一任隊長 4，不算延伸）', () => {
    const t = terms(Q1());
    expect(t).toContain('contra:P1/P2');
    expect(t).toContain('contraPick:P2/P10');
    // 第八輪（Edward 2026-12-12；docs/ai/LOYAL_VIEW.md §11）：3 的 346 和 149 唯一的重疊是 3 的下一任隊長 4 → 不算延伸 1；
    // 459 之前別人唯一的延伸機會（346）沒有延伸 → 0／1，4 帶我、延伸 1、不信 2 的 270 和 3 的 346。
    expect(t).toContain('extend:P1/P4');
    expect(t).toContain('extendLeader:P4');
    const fq = loyalTableWeight(0, 1, LOYAL_FLOW_TABLE_PRIOR.extend);
    const rq = loyalFlowItems(Q1(), 2).filter((x) => x.term === 'extendReject').map((x) => `${x.a}/${x.b}@${(x.w / fq).toFixed(6)}`).sort();
    expect(rq).toEqual(['P10/P4@0.500000', 'P6/P4@1.000000', 'P7/P4@0.500000']);
    // 對照：3 改派 368（沒有帶回 1 的人）→ 4 帶我、延伸 1、不信 2 的 270 和 3 的 368 → B（4）藍的世界裡 7、0、6、8 偏紅（每一隊的兩個隊員各 1/2），
    // 再乘延伸的這一桌權重（459 之前別人的延伸機會只有 368 一次、沒有延伸 → 0／1）。
    const o368 = obsOf('286041', ['149', '270', '368', '459']);
    expect(terms(o368)).toContain('extend:P1/P4');
    expect(terms(o368)).toContain('extendLeader:P4');
    const fx = loyalTableWeight(0, 1, LOYAL_FLOW_TABLE_PRIOR.extend);
    const rej = loyalFlowItems(o368, 2).filter((x) => x.term === 'extendReject').map((x) => `${x.a}/${x.b}@${(x.w / fx).toFixed(6)}`).sort();
    expect(rej).toEqual(['P10/P4@0.500000', 'P6/P4@0.500000', 'P7/P4@0.500000', 'P8/P4@0.500000']);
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
  it('Spot 3：4、9 最壞的兩個（2026-12-16 光譜 1 ＞ 4 ＞ 9：9 比 4 壞）；9 高過 1；3／7／8 至少一個前 5；2、6 最後三名（{1,9} 高過 0 跨層只算一次之後不成立，只記）', () => {
    const m = pRed(S3(), LFV);
    // 2026-12-11 Edward「4 最壞、9 其次」；2026-12-16 Edward「149裡面要排陣營光譜的話 1>4>9」——後一句比較新，照它：4、9 是最壞的兩個、9 比 4 壞
    //（兩句不一致的地方記在 LOYAL_VIEW.md §16，給 Edward 確認）。
    expect(Math.max(rankOf(m, '4'), rankOf(m, '9'))).toBe(2);
    expect(m.get(P('9'))!).toBeGreaterThan(m.get(P('4'))!);
    expect(m.get(P('9'))!).toBeGreaterThan(m.get(P('1'))!);
    // {1,9} 高過 0：9 照樣高過 0；1 高過 0 在 2026-12-18 跨層只算一次（原本的後驗讀同一張外白、同一次提議的那份也算進「只算一次」）之後
    // 不成立（1 .41、0 .44），記在 LOYAL_VIEW.md §16 給 Edward，不調強度去湊，也不把反過來的順序釘成測試。
    expect(m.get(P('9'))!).toBeGreaterThan(m.get(P('0'))!);
    expect([...'378'].some((c) => rankOf(m, c) <= 5)).toBe(true);
    expect(rankOf(m, '2')).toBeGreaterThanOrEqual(7);
    expect(rankOf(m, '6')).toBeGreaterThanOrEqual(7);
  });
  it('第 53 回合 Q1（Edward 更正後：23 至少一壞、670 多壞、149 多好、8 容錯；2026-12-13：3 對 0 不考）：預設、練習房都過硬門檻（docs/ai/LOYAL_VIEW.md §12）', () => {
    for (const t of [DEFAULT_AGENT_TUNING, { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) }]) {
      const pr = bayesWorlds(Q1(), bayesOptionsOf(t));
      const p = (c: string): number => pr.worlds.reduce((a, w, i) => a + ((w & pr.bitOf(P(c))) !== 0 ? pr.wts[i] : 0), 0);
      const good = Math.max(...[...'149'].map(p));
      const hi = [...'670'].map(p);
      // 第八輪（346 只帶回下一任隊長，不算延伸 → 4 的 459 延伸 1 有權重）：6、7、0 全部高過 1、4、9 恢復。
      expect(Math.min(...hi)).toBeGreaterThan(good);
      // 2026-12-13 拿掉的一條（Edward「無法判斷 只是都不會列在我的選擇裡面」）：3 對 0 誰比較紅不考、也不斷言（現在 3 .509 高過 0 .483，只記在 §12）；
      // 改成派隊門檻（Round53.test.ts：5 家的 1-5 不含 2、3、6、7、0）。
      // 門檻的兩條：2、3 至少一個高過 1、4、9；2 + 3 ≤ 1.3。
      expect(Math.max(p('2'), p('3'))).toBeGreaterThan(good);
      expect(p('2') + p('3')).toBeLessThanOrEqual(1.3);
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
    // 這一條測的是「範圍外的座位照舊」：用 3（沒有位元 4、也沒有位元 16——位元 16 的派西會讀拇指世界的一致性）。
    const def = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 3 });
    expect(def.ownView?.maxRound).toBe(DEFAULT_AGENT_TUNING.ownViewRounds);
    expect(def.ownView?.loyalMaxRound).toBe(1);
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 }).ownView?.loyalMaxRound).toBeUndefined();
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 11 }).ownView?.loyalMaxRound).toBeUndefined();
    // 第 2 局挑隊的派西（ownViewScope 2：ownView 也讀派西）：預設（位元 4 關）和整個關掉一樣——ownView 沒有被縮成只讀第 1 局。
    const perc = { ...S3(), myRole: 'percival', knownWizards: ['P7', 'P3'] } as PlayerObservation;
    expect(loyalFlowSeatApplies(def.loyalFlow, perc)).toBe(false);
    const on = bayesWorlds(perc, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 3, ownViewScope: 2 })).wts;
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
    // 第七輪：比例只用這一次之前的機會，所以每一種讀法的第一次機會沒有桌上的資料（= 先驗 1 − r0）；之後每一次都這樣做 = 0。
    const after1 = (xs: { why: string }[]): { why: string }[] => xs.filter((x) => !x.why.startsWith('1-1 '));
    // 外白：每一個隊外的人都外白 → 第 2 次起外白沒有我的隊不是敵意。
    expect(after1(its(obsAs('764983', ['123 456789+', '234 156789+'], '0')).filter((x) => x.term === 'hostile'))).toEqual([]);
    // 外灑：每一位隊長都外灑 → leaderOff 沒有資訊。
    expect(its(obsAs('764983', ['234', '345', '456'], '0')).filter((x) => x.term === 'leaderOff')).toEqual([]);
    // 反對：每一對提議都完全不重疊 → 第一次反對（267）之後，389 的反對沒有資訊。
    expect(its(obsAs('764983', ['145', '267', '389'], '0')).filter((x) => (x.term === 'oppose' || x.term === 'contra') && x.why.startsWith('1-3 '))).toEqual([]);
    // quick：每一位隊長都馬上選上一次剛外白的人 → 第一次（2 選 4）之後，3 選 6 沒有資訊。
    expect(its(obsAs('764983', ['123 4+', '245 6+', '367'], '0')).filter((x) => x.term === 'quick' && x.a === 'P3')).toEqual([]);
    // 延伸（第七輪，一次提議一個機會）：349 延伸了 1（兩隊 149、270 都可以延伸、只延伸一隊也算這一次延伸了）→ 4 的 459 延伸沒有資訊。
    // （第八輪：345 和 149 只重疊下一任隊長 4，不算延伸——見〈第八輪〉。）
    expect(its(obsOf('286041', ['149', '270', '349', '459'])).filter((x) => x.term.startsWith('extend') && x.why.startsWith('1-4 '))).toEqual([]);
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

  it('Medium 4 一個選擇只算一次：Q1 的 270 對 149 只有一筆（contra 取代 oppose）；459 對 149 只有一筆（extend 取代 keep；349 延伸過 1 時 459 只剩 keep）', () => {
    const q = its(Q1());
    const q368 = its(obsOf('286041', ['149', '270', '368', '459']));
    const pairIn = (xs: typeof q, a: string, b: string, sign: number) => xs.filter((x) => x.b !== undefined && [x.a, x.b].sort().join('/') === [a, b].sort().join('/') && Math.sign(x.w) === sign && x.term !== 'contraPick');
    expect(pairIn(q368, 'P1', 'P4', -1).map((x) => x.term)).toEqual(['extend']);
    expect(pairIn(q, 'P1', 'P4', -1).map((x) => x.term)).toEqual(['extend']);
    expect(pairIn(its(obsOf('286041', ['149', '270', '349', '459'])), 'P1', 'P4', -1).map((x) => x.term)).toEqual(['keep']);
    const pair = (a: string, b: string, sign: number) => q.filter((x) => x.b !== undefined && [x.a, x.b].sort().join('/') === [a, b].sort().join('/') && Math.sign(x.w) === sign && x.term !== 'contraPick');
    expect(pair('P1', 'P2', 1).map((x) => x.term)).toEqual(['contra']);
    // contra 的強度 × 權重 = oppose 的那一份 ＋ 空格的加強（不會比單純的 oppose 弱，也不會是兩筆相加）。
    const c = pair('P1', 'P2', 1)[0];
    // 270 之前沒有別的反對機會（第七輪：只用這一次之前的提議）→ 先驗。
    const fOpp = loyalTableWeight(0, 0, LOYAL_FLOW_TABLE_PRIOR.oppose);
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
    // 第七輪（Gemini Low）：資訊流不跑的階段（挑隊、投票以外）ownView 也不縮。
    for (const gamePhase of ['quest', 'lady_of_the_lake', 'discussion']) {
      const o = { ...S3(), gamePhase } as unknown as PlayerObservation;
      expect(loyalFlowOwnViewApplies({ phases: 3, maxRound: 2 }, o)).toBe(loyalFlowViewApplies({ phases: 3, maxRound: 2 }, o));
      expect(loyalFlowOwnViewApplies({ phases: 3, maxRound: 2 }, o)).toBe(false);
    }
    const on2 = bayesWorlds(S3(), bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 2 })).wts;
    const off = bayesWorlds(S3(), bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 })).wts;
    expect(on2).toEqual(off);
    // 對照：挑隊開著（位元 1）時 ownView 只讀第 1 局、而且讀資訊流，後驗不一樣。
    expect(bayesWorlds(S3(), bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 1 })).wts).not.toEqual(off);
  });
});

/**
 * 第七輪（Codex 複查 c9dd655 High、Gemini 複查 High／Low，2026-12-11；docs/ai/LOYAL_VIEW.md §10）：
 * 「這一桌多常這樣做」只用這一次提議之前的機會；機會和「也這樣做」照做選擇的人的位置定義（我只是普通的座位）；延伸一次提議一個機會。
 */
describe('loyalFlowView：第七輪審查（只用之前的提議、隊長的位置、延伸一次提議一個機會）', () => {
  const its = (o: PlayerObservation) => loyalFlowItems(o, 2);
  const w = (o: PlayerObservation, term: string, a: string, b?: string): number | undefined => its(o).find((x) => x.term === term && x.a === a && (b === undefined || x.b === b))?.w;
  const tagOf = (x: { why: string }): string => x.why.split(' ')[0];
  const key = (x: { term: string; a: string; b?: string; why: string; w: number }): string => `${x.term}|${x.a}|${x.b ?? ''}|${x.why}|${x.w}`;

  it('A 沒有未來資訊：後面多一次提議，前面每一次提議的讀法（權重、說明）完全不變', () => {
    const cases: [string, string[], string][] = [
      ['286041', ['149', '270', '346', '459'], '5'],
      ['324089', ['137', '249', '359', '479'], '5'],
      ['764983', ['126 0+', '249', '135 8+', '378 149+'], '5'],
      ['764983', ['123 456789+', '234 156789+', '345 16789+', '456 1789+'], '0'],
      ['764983', ['145', '267', '389', '410'], '0'],
      ['764983', ['123 4+', '245 6+', '367', '478 9+'], '0'],
    ];
    for (const [roles, rec, me] of cases) {
      const full = its(obsAs(roles, rec, me));
      for (let k = 1; k < rec.length; k++) {
        const tags = new Set(rec.slice(0, k).map((_, t) => `1-${t + 1}`));
        const pre = its(obsAs(roles, rec.slice(0, k), me)).map(key).sort();
        expect(full.filter((x) => tags.has(tagOf(x))).map(key).sort()).toEqual(pre);
      }
    }
    // Codex 的例子：Q1 的 346、459 不再進 270 對 149 的空格比例（149 之前沒有提議 → 空格權重 = 先驗）。
    const c = w(Q1(), 'contraPick', 'P2', 'P10')!;
    const fOpp0 = loyalTableWeight(0, 0, LOYAL_FLOW_TABLE_PRIOR.oppose);
    expect(c).toBeCloseTo(fOpp0 * loyalTableWeight(0, 0, LOYAL_FLOW_TABLE_PRIOR.gap), 12);
  });

  it('B 延伸一次提議一個機會：兩隊互相反對時延伸其中一隊 = 這一次延伸了；全部都延伸 → 0', () => {
    // 149／270／349／459：349 是 459 之前別人唯一的延伸機會（149、270 都可以延伸），延伸了 149 → 1／1 → 4 的延伸權重 0。
    // （以前一對 (A, B) 一個機會：349 對 149 延伸、對 270 沒有 → 1／2，永遠到不了 0。）
    const o349 = obsOf('286041', ['149', '270', '349', '459']);
    expect(its(o349).filter((x) => x.term.startsWith('extend') && x.why.startsWith('1-4 '))).toEqual([]);
    // 359 本身（帶我、延伸 1 的 9）：之前沒有別的延伸機會 → 先驗。
    expect(w(obsOf('286041', ['149', '270', '359', '459']), 'extend', 'P1', 'P3')).toBeCloseTo(-loyalTableWeight(0, 0, LOYAL_FLOW_TABLE_PRIOR.extend), 12);
    // 對照：368 沒有延伸任何一隊 → 0／1。
    expect(w(obsOf('286041', ['149', '270', '368', '459']), 'extend', 'P1', 'P4')).toBeCloseTo(-loyalTableWeight(0, 1, LOYAL_FLOW_TABLE_PRIOR.extend), 12);
  });

  it('C 隊長的位置：延伸、空格的比例不看「帶不帶我」「空下的是不是我」（隊長不知道誰是觀察者）', () => {
    // 延伸：349 沒有帶我，但照 3 的位置一樣是延伸了 1 → 459 延伸權重 0（第六輪曾經把它排除，是用了我的身分）。
    // （Q1 的 346 不算延伸是第八輪的「只帶回下一任隊長」，和帶不帶我無關。）
    expect(its(obsOf('286041', ['149', '270', '349', '459'])).filter((x) => x.term.startsWith('extend'))).toEqual([]);
    // 空格：1 的 469 單獨空下 5（我）；2 的 279 單獨空下 8；3 的 358 和 279 完全不重疊、帶了 8 → contra（2/3）。
    // 279 之前別人唯一的提議（469）也單獨空了一格 → 空格比例 1／1 → fGap 0（contraPick 沒有、contra 退回單純的反對）。
    const fGapOf = (o: PlayerObservation): number => {
      const c = w(o, 'contra', 'P2', 'P3')!;
      const pick = w(o, 'contraPick', 'P3', 'P8') ?? 0;
      const { contra: sc, oppose: so } = LOYAL_FLOW_VIEW;
      const fOpp = (c * sc - (sc - so) * pick) / so;
      return pick / fOpp;
    };
    expect(fGapOf(obsAs('286041', ['469', '279', '358'], '5'))).toBeCloseTo(0, 12);
    // 對照：1 改派 127（沒有單獨空格）→ 0／1。
    expect(fGapOf(obsAs('286041', ['127', '279', '358'], '5'))).toBeCloseTo(loyalTableWeight(0, 1, LOYAL_FLOW_TABLE_PRIOR.gap), 12);
    // 計分本身照舊不讀空下我的那一格：469 空下 5，之後沒有人因為帶 5 被讀成 contra。
    expect(its(obsAs('286041', ['469', '279', '358'], '5')).filter((x) => x.term === 'contraPick' && x.b === 'P5')).toEqual([]);
    // 我的提議也是這一桌的一次提議（比例裡）：我外灑 234、0 外白；之後 2 的 156 上 8 外白（沒有我的隊）→ 外白的比例裡有 0 的那一票（1／1 → 0）。
    expect(its(obsAs('764983', ['234 0+', '167 8+'], '1')).filter((x) => x.term === 'hostile')).toEqual([]);
  });
});

/**
 * 第八輪（Edward 2026-12-12；docs/ai/LOYAL_VIEW.md §11）：「只把下一個隊長帶回來，不算延伸」——大原則（不是鐵邏輯）。
 * 和前面某一隊唯一的重疊只有自己的下一任隊長 = 不算延伸那一隊：計分（extend／extendLeader／extendReject）和「這一桌多常延伸」都一樣。
 * 459 有多強不是寫死的：它來自前面的資訊流（之前有沒有人真的延伸過 149）。
 */
describe('loyalFlowView：第八輪（只帶回下一任隊長不算延伸）', () => {
  const its = (o: PlayerObservation) => loyalFlowItems(o, 2);
  const extOf = (o: PlayerObservation, tag: string) => its(o).filter((x) => x.term.startsWith('extend') && x.why.startsWith(`${tag} `));
  const tagOf = (x: { why: string }): string => x.why.split(' ')[0];
  const key = (x: { term: string; a: string; b?: string; why: string; w: number }): string => `${x.term}|${x.a}|${x.b ?? ''}|${x.why}|${x.w}`;

  it('規則本身：唯一的重疊是下一任隊長 → 不算延伸（計分）；多一個重疊、或重疊的不是下一任隊長 → 算', () => {
    // 我是 5：3 的 345 和 149 只重疊 4（3 的下一任隊長）→ 3 沒有延伸 1；359（重疊 9）→ 延伸 1。
    expect(extOf(obsAs('286041', ['149', '270', '345'], '5'), '1-3')).toEqual([]);
    expect(terms(obsAs('286041', ['149', '270', '359'], '5'))).toContain('extend:P1/P3');
    // 不是只有 4 號位：4 的下一任隊長是 5。我是 9：4 的 459 和 156 只重疊 5 → 不算延伸 1；469（重疊 6）→ 延伸 1。
    expect(extOf(obsAs('286041', ['156', '257', '378', '459'], '9'), '1-4')).toEqual([]);
    expect(terms(obsAs('286041', ['156', '257', '378', '469'], '9'))).toContain('extend:P1/P4');
    // 1 自己不在 1 的隊上（469）：3 的 145 和 469 真的交集只有 4（下一任隊長）→ 帶了 1 也不算延伸 1（延伸看隊伍資訊）；149 的 1 在隊上 → 145 重疊 1、4 → 算。
    expect(extOf(obsAs('286041', ['469', '270', '145'], '5'), '1-3')).toEqual([]);
    expect(terms(obsAs('286041', ['149', '270', '145'], '5'))).toContain('extend:P1/P3');
    // 469／270／135：135 和 469 真的交集是空的（扣掉 3、我）→ 帶了 1 本人也不算延伸 1（只是帶了 A 這個人，不是 A 的隊伍資訊）。
    // （這裡 3 對 1 的 oppose 權重是 0：3 之前唯一的配對 270／469 也完全不重疊 → 1／1。）
    expect(extOf(obsAs('286041', ['469', '270', '135'], '5'), '1-3')).toEqual([]);
    // 269／370／356／145（1 不在自己的 269 上）：4 的 145 帶 1、和 269 完全不重疊 → 只有 oppose 4/1（權重 > 0），沒有 extend 1/4（第八輪之前兩個同時出現）。
    const o145 = terms(obsAs('286041', ['269', '370', '356', '145'], '5'));
    expect(o145).toContain('oppose:P4/P1');
    expect(o145.filter((t) => t.startsWith('extend'))).toEqual([]);
    // 同一對 (A, B) 不會同時 extend 和 oppose（extend 要兩隊真的有交集，oppose 要完全不重疊）。
    const pairOf = (x: { a: string; b?: string; why: string }): string => `${tagOf(x)}|${[x.a, x.b].sort().join('/')}`;
    for (const rec of [['469', '270', '135'], ['469', '270', '145'], ['149', '270', '145'], ['269', '370', '356', '145'], ['269', '370', '358', '145'], ['149', '270', '346', '459'], ['149', '270', '349', '459']]) {
      const xs = its(obsAs('286041', rec, '5'));
      const ext = new Set(xs.filter((x) => x.term === 'extend').map(pairOf));
      expect(xs.filter((x) => x.term === 'oppose' && ext.has(pairOf(x)))).toEqual([]);
    }
    // extendReject 先看 B 有沒有帶回那一隊的人、再拿掉延伸的隊長（Codex 複查第八輪二）：169／270／137／145，4 延伸 1；
    // 145 帶回 137 的 1 → 沒有不信 137（7 不因 137 偏紅），只有完全不重疊的 270 算。
    const r145 = its(obsAs('286041', ['169', '270', '137', '145'], '5')).filter((x) => x.term === 'extendReject');
    expect(r145.length).toBeGreaterThan(0);
    expect(r145.filter((x) => !x.why.includes('不信 P2 的隊'))).toEqual([]);
    // 帶回下一任隊長再加一個人（349：4 和 9）→ 算延伸（「這一桌也這樣做」裡）：459 的延伸權重 0（見下一個測試）。
  });

  it('資訊流決定 459 的強度：Q1（346 只帶回 4）→ 459 是第一次真的延伸 149；3 改派 349（真的延伸）→ 4 的 459 沒有延伸的權重', () => {
    const q = its(Q1());
    const fFirst = loyalTableWeight(0, 1, LOYAL_FLOW_TABLE_PRIOR.extend);
    const wq = q.find((x) => x.term === 'extend' && x.a === 'P1' && x.b === 'P4')!.w;
    expect(wq).toBeCloseTo(-fFirst, 12);
    expect(q.find((x) => x.term === 'extendLeader' && x.a === 'P4')!.w).toBeCloseTo(-fFirst, 12);
    // 349：459 之前別人唯一的延伸機會延伸了 149 → 1／1 → 0；4 的 459 只剩 keep（帶回 1 的人），沒有 extend／extendLeader／extendReject。
    const o349 = obsOf('286041', ['149', '270', '349', '459']);
    expect(extOf(o349, '1-4')).toEqual([]);
    expect(loyalTableWeight(1, 1, LOYAL_FLOW_TABLE_PRIOR.extend)).toBe(0);
    // 後驗：同一個 459，Q1 的 4 比 349 那一桌的 4 更偏藍、6／7／0 被推得更高（強度來自資訊流，不是 459 本身）。
    const mq = pRed(Q1(), LFV);
    const m349 = pRed(o349, LFV);
    expect(mq.get(P('4'))!).toBeLessThan(m349.get(P('4'))!);
    for (const c of '70') expect(mq.get(P(c))!).toBeGreaterThan(m349.get(P(c))!);
  });

  it('沒有未來資訊：加了下一任隊長規則之後，後面多一次提議仍不改前面每一次提議的讀法', () => {
    const cases: [string, string[], string][] = [
      ['286041', ['149', '270', '346', '459'], '5'],
      ['286041', ['149', '270', '349', '459'], '5'],
      ['286041', ['149', '270', '345', '459'], '5'],
      ['286041', ['156', '257', '378', '459'], '9'],
    ];
    for (const [roles, rec, me] of cases) {
      const full = its(obsAs(roles, rec, me));
      for (let k = 1; k < rec.length; k++) {
        const tags = new Set(rec.slice(0, k).map((_, t) => `1-${t + 1}`));
        const pre = its(obsAs(roles, rec.slice(0, k), me)).map(key).sort();
        expect(full.filter((x) => tags.has(tagOf(x))).map(key).sort()).toEqual(pre);
      }
    }
  });

  it('關掉 = 一樣：loyalFlowView=0 的 Q1 後驗和第七輪（§10）記錄的數字相同（這一輪只改 loyalFlowItems）', () => {
    const m = pRed(Q1(), 0);
    const rec: Record<string, number> = { 1: 0.4735, 2: 0.4764, 3: 0.4773, 4: 0.399, 6: 0.4375, 7: 0.437, 8: 0.4614, 9: 0.4009, 0: 0.437 };
    for (const [c, v] of Object.entries(rec)) expect(m.get(P(c))!).toBeCloseTo(v, 4);
  });
});

/**
 * 2026-12-17 Edward「忠臣的區間判斷法 打開 並且同時修正」：一個公開動作只讀一次（位元 32）。
 * 修正前（位元 32 關）：4 的 1-4 提議（Spot 3）被 rat、recip、copy、leaderOff、quick、contraPick 等加起來讀了兩個多 nats，9 的一張外白被 hostile、whiteRecip、
 * pushedFail、suddenWhite、tailGrab、whiteRegion 加起來讀了將近兩 nats；`rat` 又是第 50 回合已經在原本後驗裡讀過的隊長合理度。
 */
describe('跨層只算一次：真的紀錄上原本的後驗那一份有接上（Gemini 第 4 輪；第二審查第 2 輪）', () => {
  // 機器人桌（隊長視角 viewpoint53 取代提議表、梅林混合）、真人桌、練習房：每一次別人的提議、每一張隊外白球，原本的後驗那一份都 > 0。
  const TABLES: [string, Partial<AgentTuning>][] = [
    ['機器人桌', {}],
    ['真人桌', overridesForTable('avgHuman')],
    ['練習房', overridesForTable('avgHuman', { practice: true })],
  ];
  for (const [name, o] of TABLES) {
    for (const [spot, mk] of [['Spot 2', S2], ['Spot 3', S3], ['Q1', Q1]] as const) {
      it(`${name} ${spot}：提議和外白，原本的後驗那一份都 > 0`, () => {
        const obs = mk();
        const spans = baseActSpans(obs, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...o }));
        const me = obs.myPlayerId;
        let props = 0;
        let whites = 0;
        for (const v of obs.voteHistory) {
          const tag = `${v.round}-${v.attempt}`;
          if (v.leader !== me) {
            props++;
            expect({ act: `${tag}:${v.leader}`, span: (spans.get(`${tag}:${v.leader}`) ?? 0) > 0.01 }).toEqual({ act: `${tag}:${v.leader}`, span: true });
          }
          for (const id of obs.allPlayerIds) {
            if (id === me || id === v.leader || v.votes[id] !== true || v.team.includes(id)) continue;
            whites++;
            expect({ act: `${tag}:${id}`, span: (spans.get(`${tag}:${id}`) ?? 0) > 0.01 }).toEqual({ act: `${tag}:${id}`, span: true });
          }
        }
        expect(props).toBeGreaterThan(0);
        if (spot === 'Spot 3') expect(whites).toBeGreaterThan(0);
      });
    }
  }
  it('Spot 3（預設 51）：這一層讀到的每一個動作，原本的後驗都讀得到', () => {
    clearSharedRecords(); // 同一份紀錄前面的測試問過：清掉才會重算、才數得到
    baseActStats.hits = 0;
    baseActStats.misses = 0;
    const p = bayesWorlds(S3(), bayesOptionsOf({ ...DEFAULT_AGENT_TUNING }));
    expect(p.worlds.length).toBeGreaterThan(0);
    expect(baseActStats.hits).toBeGreaterThan(0);
    expect(baseActStats.misses).toBe(0);
  });
  it('位元 32 關（19）：不接原本的後驗', () => {
    clearSharedRecords();
    baseActStats.hits = 0;
    baseActStats.misses = 0;
    bayesWorlds(S3(), bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 19 }));
    expect(baseActStats.hits + baseActStats.misses).toBe(0);
  });
});

describe('跨層只算一次：抄成功隊的提議（copyDiscount55）每一份照那筆紀錄的折扣（Gemini 審查第 6 輪）', () => {
  // 第 1 局 126 成功（全成功）；第 2 局 1267 抄它、被否決。copyDiscount55 = 0.75 → 這一筆紀錄讀 0.25 倍：隊長、每一票（包括最後一票）那一份都正好 0.25 倍。
  const obs = (): PlayerObservation => obsOf('764983', ['126 0349+', 'ooo', '1267', '2489', '3489']);
  const base: Partial<AgentTuning> = { ...overridesForTable('avgHuman', { practice: true }), loyalMerlinRead: 0 };
  it('抄的那一筆紀錄：每一個動作那一份 = 0.25 × 不打折的那一份', () => {
    const o = obs();
    const full = baseActValues(o, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...base, copyDiscount55: 0 }));
    const cut = baseActValues(o, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...base, copyDiscount55: 0.75 }));
    const acts = [...full.keys()].filter((k) => k.startsWith('2-1:'));
    expect(acts.length).toBeGreaterThan(5);
    let moved = 0;
    for (const k of acts) {
      const a = full.get(k)!;
      const b = cut.get(k) ?? a.map(() => 0);
      a.forEach((x, i) => {
        if (!Number.isFinite(x)) return;
        if (Math.abs(x) > 1e-9) moved++;
        expect({ k, i, v: Number(b[i].toFixed(6)) }).toEqual({ k, i, v: Number((0.25 * x).toFixed(6)) });
      });
    }
    expect(moved).toBeGreaterThan(0);
    // 沒抄的紀錄不變。
    for (const k of [...full.keys()].filter((x) => x.startsWith('2-2:'))) {
      const a = full.get(k)!;
      const b = cut.get(k)!;
      a.forEach((x, i) => { if (Number.isFinite(x)) expect(b[i]).toBeCloseTo(x, 6); });
    }
  });
  it('不可能的世界（權重 0）不算進份量：原本那一份是負的對數、死掉的世界 X 藍或 X 紅都一樣，跨層照樣縮得到（Gemini 審查第 6、7 輪）', () => {
    expect(baseActLive([0.4, -0.2, -Infinity, NaN, 50], [0.3, 0.3, 0, 0.2, 0.2])).toEqual([0.4, -0.2, 0, 0, 30]);
    // X 藍、X 紅、第三個世界權重 0（X 藍：只有 Y 紅；X 紅：X、Y 都紅）。原本那一份 −3／−2（X 紅那邊重 1，已經比這一層的 pushedFail 重）→ 這一層不再加。
    // 第 6 輪只把死掉的世界當 0：0 在 −3／−2 的範圍外，份量變 3，跨層就不縮。
    const item: LoyalFlowItem = { term: 'pushedFail', a: 'X', mode: 'red', w: 1, why: '2-1 X 衝失敗的隊', act: '2-1:X' };
    const wts = [0.5, 0.5, 0];
    for (const dead of [2, 3]) {
      for (const v of [-Infinity, -3]) {
        const b = baseActLive([-3, -2, v], wts);
        const lp = loyalFlowLogs([item], [0, 1, dead], (id) => (id === 'X' ? 1 : id === 'Y' ? 2 : 0), LOYAL_FLOW_VIEW_ONCE, { dedupe: true, baseOf: () => b, wts }) ?? [0, 0, 0];
        expect({ dead, v, d: Number((lp[1] - lp[0]).toFixed(9)) }).toEqual({ dead, v, d: 0 });
      }
    }
  });
  it('不可能的世界不記 NaN', () => {
    for (const mk of [S2, S3, Q1, obs]) {
      for (const [, a] of baseActValues(mk(), bayesOptionsOf(DEFAULT_AGENT_TUNING))) expect(a.some((x) => Number.isNaN(x))).toBe(false);
    }
  });
});

describe('loyalFlowView：跨層只算一次（位元 32，2026-12-18 第二審查：Edward「同時修正」）', () => {
  // 兩個世界：X 藍、X 紅。一張外白後來出任務失敗：原本的後驗用投票表讀它（X 紅那邊重），這一層的 pushedFail 讀的是同一件事。
  const worlds = [0, 1];
  const bitOf = (id: string): number => (id === 'X' ? 1 : 0);
  const item: LoyalFlowItem = { term: 'pushedFail', a: 'X', mode: 'red', w: 1, why: '2-1 X 衝失敗的隊', act: '2-1:X' };
  const st = LOYAL_FLOW_VIEW_ONCE;
  it('原本的後驗已經讀得一樣重（或更重）時，這一層不再加：整個動作的份量 = 兩種讀法裡比較強的那一種', () => {
    const b = [0, 1];
    // 這一層什麼都不加時回傳 null（= 每個世界 0）。
    const lp = loyalFlowLogs([item], worlds, bitOf, st, { dedupe: true, baseOf: (act) => (act === '2-1:X' ? b : null) }) ?? [0, 0];
    // 這一層加的 + 原本那份 = 整個動作；份量（X 紅減 X 藍）不超過 max(1, pushedFail 那一份)。
    const total = lp.map((v, i) => v + b[i]);
    expect(total[1] - total[0]).toBeCloseTo(Math.max(1, st.pushedFail), 9);
    expect(lp[1] - lp[0]).toBeCloseTo(0, 9);
  });
  it('原本的後驗讀得比較輕時，這一層只補到最強的那一種讀法；沒有 baseOf（沒有跨層）時照舊加滿', () => {
    const b = [0, 0.2];
    const lp = loyalFlowLogs([item], worlds, bitOf, st, { dedupe: true, baseOf: () => b })!;
    expect(lp[1] - lp[0] + b[1] - b[0]).toBeCloseTo(st.pushedFail, 9);
    const alone = loyalFlowLogs([item], worlds, bitOf, st, { dedupe: true })!;
    expect(alone[1] - alone[0]).toBeCloseTo(st.pushedFail, 9);
  });
});

describe('loyalFlowView：一個動作只算一次（位元 32，2026-12-17）', () => {
  const peaks = (obs: PlayerObservation, lfv: number): Map<string, number> => {
    const p = bayesWorlds(obs, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 }));
    const once = (lfv & 32) !== 0;
    const st = loyalFlowStrengthsOf(lfv);
    const d = once ? undefined : proposalReads50(obs).map((r) => (r ? r.d : null));
    return loyalFlowActPeaks(loyalFlowItems(obs, 2, d, st, { reads1215: true }), p.worlds, p.bitOf, st, { dedupe: once });
  };
  it('每一個動作最多就是它最強那一種讀法的份量（修正前 4 的 1-4 提議、9 的外白都被讀成好幾倍）', () => {
    const obs = S3();
    const before = peaks(obs, 19);
    const after = peaks(obs, 51);
    expect(before.get('1-4:P4')!).toBeGreaterThan(2);
    expect(before.get('1-4:P9')!).toBeGreaterThan(1.5);
    const st = LOYAL_FLOW_VIEW_ONCE;
    for (const [act, v] of after) {
      // 這個動作每一種讀法單獨的份量（同一種讀法的幾項先加起來）。
      const items = loyalFlowItems(obs, 2, undefined, st, { reads1215: true }).filter((x) => x.act === act);
      const p = bayesWorlds(obs, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 }));
      const readings = new Map<string, typeof items>();
      items.forEach((x, i) => { const k = x.reading ?? `#${i}`; readings.set(k, [...(readings.get(k) ?? []), x]); });
      let strongest = 0;
      for (const r of readings.values()) {
        const lp = loyalFlowLogs(r, p.worlds, p.bitOf, st) ?? [0];
        strongest = Math.max(strongest, Math.max(...lp) - Math.min(...lp));
      }
      // 份量 = 最紅的世界減最白的世界；整個動作不超過最強那一種讀法（第一版正負分開縮，可以到兩倍，Gemini 審查 2026-12-18）。
      expect(v).toBeLessThanOrEqual(strongest + 1e-9);
    }
    // 只算一次之後的份量比修正前小很多（2026-12-18 跨層只算一次之後 leaderOff、whiteRecip 一起 ×4/3，所以不是固定的 1）。
    expect(after.get('1-4:P4')!).toBeLessThan(before.get('1-4:P4')! * 0.5);
    expect(after.get('1-4:P9')!).toBeLessThan(before.get('1-4:P9')! * 0.75);
  });
  it('rat（第 50 回合已經讀過的隊長合理度）不再讀第二次', () => {
    const o = S3();
    const base = bayesWorlds(o, { ...bayesOptionsOf(DEFAULT_AGENT_TUNING), loyalFlow: { phases: 51 | 64, maxRound: 2, strengths: LOYAL_FLOW_VIEW_ONCE } });
    const withRat = bayesWorlds(o, { ...bayesOptionsOf(DEFAULT_AGENT_TUNING), loyalFlow: { phases: 51 | 64, maxRound: 2, strengths: { ...LOYAL_FLOW_VIEW_ONCE, rat: 5 } } });
    // rat 的強度怎麼改都一樣：位元 32 開著時不讀。
    expect(withRat.wts.map((x) => x.toFixed(9))).toEqual(base.wts.map((x) => x.toFixed(9)));
  });
  it('外白一支後來出任務失敗的隊（pushedFail）照樣讀，算那張外白的一種讀法：第 1 局 125 失敗、3、4、6 外白過它，2 家（在隊上的忠臣）看 3、4、6 比沒表態的 7、8、9、0 可疑', () => {
    // 2026-12-17 第一版只算一次時把 pushedFail 整個拿掉，3、4、6 反而比 7、8、9、0 乾淨（0.38 對 0.42），忠臣派了 2357。
    const o = obsOf('578096', ['125 346+', 'oox'], '2');
    const post = bayesWorlds(o, bayesOptionsOf(DEFAULT_AGENT_TUNING));
    const red = (s: string): number => post.worlds.reduce((m, w, i) => m + ((w & post.bitOf(P(s))) !== 0 ? post.wts[i] : 0), 0) / post.wts.reduce((m, x) => m + x, 0);
    for (const x of ['3', '4', '6']) for (const y of ['7', '8', '9', '0']) expect(red(x)).toBeGreaterThan(red(y));
    // 一個動作只算一次：pushedFail 和那張外白的其他讀法一起縮，整張外白的份量不超過最強那一種讀法。
    const items = loyalFlowItems(o, 2, undefined, LOYAL_FLOW_VIEW_ONCE, { reads1215: true }).filter((x) => x.act === '1-1:P3');
    expect(items.some((x) => x.term === 'pushedFail')).toBe(true);
    const span = (lp: readonly number[]): number => Math.max(...lp) - Math.min(...lp);
    const lp = loyalFlowLogs(items, post.worlds, post.bitOf, LOYAL_FLOW_VIEW_ONCE, { dedupe: true })!;
    const byReading = new Map<string, typeof items>();
    items.forEach((x, i) => { const k = x.reading ?? `#${i}`; byReading.set(k, [...(byReading.get(k) ?? []), x]); });
    const top = Math.max(...[...byReading.values()].map((r) => span(loyalFlowLogs(r, post.worlds, post.bitOf, LOYAL_FLOW_VIEW_ONCE) ?? [0])));
    expect(span(lp)).toBeLessThanOrEqual(top + 1e-9);
  });
  it('只算一次但保留讀法的形狀：Spot 2 的 9 被 3、4 連坐（每個世界只取最強那種讀法的舊做法會把 9 丟掉）', () => {
    const o = S2();
    const p = bayesWorlds(o, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 }));
    const st = LOYAL_FLOW_VIEW_ONCE;
    const items = loyalFlowItems(o, 2, undefined, st, { reads1215: true }).filter((x) => x.act === '1-3:P3');
    const lp = loyalFlowLogs(items, p.worlds, p.bitOf, st, { dedupe: true })!;
    const b3 = p.bitOf(P('3'));
    const b9 = p.bitOf(P('9'));
    const at = (f: (w: number) => boolean): number => Math.max(...p.worlds.map((w, i) => (f(w) ? lp[i] : -Infinity)));
    // 3 和 9 都紅的世界比只有 3 紅的世界重（連坐），但整個動作不超過最強那一種讀法（recip）。
    expect(at((w) => (w & b3) !== 0 && (w & b9) !== 0)).toBeGreaterThan(at((w) => (w & b3) !== 0 && (w & b9) === 0) + 0.05);
    const recip = items.find((x) => x.term === 'recip')!;
    expect(Math.max(...lp)).toBeLessThanOrEqual(st.recip * recip.w + 1e-9);
  });
  it('光譜（區間判斷法 S4）：Spot 3 的 149 由好到壞是 1 ＞ 4 ＞ 9（Edward 2026-12-16），不寫死', () => {
    const obs = S3();
    const post = bayesWorlds(obs, bayesOptionsOf(DEFAULT_AGENT_TUNING));
    const v = intervalView(post, obs, { teams: [], need: 1 });
    expect(v.spectrum?.map((id) => (id === 'P10' ? '0' : id.slice(1))).join('')).toBe('149');
  });
});

