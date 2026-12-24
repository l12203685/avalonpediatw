/**
 * 2026-12-15 Edward 裁定 Spot 3（`docs/ai/PERCIVAL_CALIBRATION.md` §Spot 3 的 2026-12-15 裁定）：
 * 「要從目前為止所有線索跟證據來做貝式推論（這是比較學術的講法，其實白話就是盡可能用資訊做參考）」；之前的 1235 收回
 * （「如果走 125 那條路，應該不太會選到 3，我上次應該說錯了」）。
 *
 * 這裡測的是通用的讀法（不是 Spot 3 寫死的答案）：
 *   - 忠臣視角：外白 = 同意那一隊的區間（`whiteRegion`）、突然跟著外白（`suddenWhite`）、搶下一局的尾派（`tailGrab`）。
 *   - 派西：拇指世界的一致性（`merlinReturn`：梅林寧願回去帶派錯的人也不帶另一隊 → 那隊多壞；`morganaReturn`：莫甘娜回去帶 A 卻不帶 A 隊上的 Y、
 *     另一根是梅林 → Y 和她相認）。
 *   - 兩個世界 × 忠臣視角的分支合成一個後驗，照原本的挑隊分數（兩個世界、θ、偏信）挑隊；Spot 2 仍是 579。
 *
 * 同一天 Edward 補充（`PERCIVAL_CALIBRATION.md` §Spot 3 的補充）＋ 他核准的四條通用規則（「通用規則 都照你建議的教給 AI」）：
 *   R1 先列出每個拇指世界 × 忠臣視角的分支，不提早押一條；R2 所有讀法一起對紅方人數檢查，同一個動作在人數上互斥的兩種讀法分成兩個子假設
 *   （各自的紅、各自最好的隊、各自的排序：「249 多壞 → 1350」「0 壞 → 135 ＋ 2 ＞ 9 ＞ 4」），不平均；R3 每一隊照所有格子加起來挑，
 *   一樣安全時避開有爭議的座位；R4 世界的份量看誰的派法和公開資訊一致、誰還沒動作。
 *   6 是梅林的世界：3 紅、23 相認、1 偏好 → 156 ＋ 780 選一，或 15 ＋ 780 選二。
 *
 * 2026-12-15 晚上 Edward 第六輪（「只會有兩種世界 3梅 or 6梅」，退回 1570）：R3 改成只在選定的世界裡比；先選世界（C1）、
 * 忠臣視角的可派性（C6）、公開資訊說得通的同分處理（C4）、平滑容錯（C7）見 `PercivalWorldCommit.test.ts`。
 * 這裡 Spot 3 的答案照第六輪：3 是梅林的世界 → 1235（容錯）或 1350；6 梅的世界 → 156 ＋ 7／8／0 選一，或 15 ＋ 7／8 選一 ＋ 0。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { overridesForTable } from './humanProfile';
import { withSeededRandom } from './benchmark/agreement';
import { bayesOptionsOf, bayesWorlds, loyalFlowReweight } from './belief/BayesBelief';
import { LOYAL_FLOW_LOGIC, LOYAL_FLOW_READS_1215, LOYAL_FLOW_VIEW, PERCIVAL_SELF_TERMS, loyalFlowItems, loyalFlowLogs, percivalConsistencyItems, type LoyalFlowItem } from './belief/loyalFlowView';
import { percivalAvoidDisputed, percivalFlowBetter, percivalFlowPick, percivalFlowPlain, type PercivalScored } from './PercivalFlowLead';
import { percivalMerlinInfo1210 } from './belief/flowRead1210';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';
import { PERCIVAL_STANCE_OFF } from './PercivalStance';

vi.setConfig({ testTimeout: 240_000 });

const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const seats = (team: readonly string[]): string => team.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
const SPOT2 = ['137', '249', '359', '479'];
const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
const PRACTICE = overridesForTable('avgHuman', { practice: true }) as Partial<AgentTuning>;
/**
 * 2026-12-16 第七輪起預設是 `loyalFlowView` = 51（同一個動作只算一次）、`percivalFlowLead` = 63（區間判斷法）。這個檔案記的是第六輪的機制和答案，
 * 所以固定在第六輪的設定（19／31）；第七輪的答案見 `IntervalView.test.ts`、`docs/ai/PERCIVAL_CALIBRATION.md` 第七輪。
 */
const R6: Partial<AgentTuning> = { loyalFlowView: 19, percivalFlowLead: 31, ...PERCIVAL_STANCE_OFF };
const SETTINGS: [string, Partial<AgentTuning> | undefined][] = [['default', R6], ['practice', { ...PRACTICE, ...R6 }]];

/** roles = 刺 娜 德 奧 派 梅 的座位（`scenarioSuite` 的記法）；ask = 誰的觀察。 */
function scenario(roles: string, record: string[], ask = '5'): PlayerObservation {
  const built = buildScenario({ id: 'spot3bayes', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: ask }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
function tuningOf(ov: Partial<AgentTuning> | undefined, extra: Partial<AgentTuning> = {}): AgentTuning {
  return (new HeuristicAgent('P5', undefined, undefined, { ...PERCIVAL_STANCE_OFF, ...(ov ?? {}), ...extra }) as unknown as { tuning: AgentTuning }).tuning;
}
function teamsOf(obs: PlayerObservation, ov: Partial<AgentTuning> | undefined, n: number, extra: Partial<AgentTuning> = {}): string[] {
  const out = new Set<string>();
  for (let i = 0; i < n; i++) {
    const a = withSeededRandom(`spot3bayes-${i}`, () => {
      const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, { ...PERCIVAL_STANCE_OFF, ...(ov ?? {}), ...extra });
      agent.onGameStart(obs);
      return agent.act(obs);
    });
    if (a.type !== 'team_select') throw new Error('expected a team');
    out.add(seats(a.teamIds));
  }
  return [...out];
}
const S3 = (): PlayerObservation => ({ ...scenario('764953', SPOT3), currentLeader: 'P5' });

describe('switch: loyalFlowView bit 16 (the 2026-12-15 reads) is on by default; bit 4 (Percival reads the loyal view) stays off', () => {
  it('default 51 = pick 1 + vote 2 + reads 16 + each act once 32 (2026-12-17; bit 4 off: human replay, Percival team picks worse); legacy 0; the flag parses 0–63', () => {
    expect(LOYAL_FLOW_READS_1215).toBe(16);
    expect(DEFAULT_AGENT_TUNING.loyalFlowView).toBe(51);
    expect(LEGACY_AGENT_TUNING.loyalFlowView).toBe(0);
    expect(parseTuningFlag('loyalFlowView=31')).toEqual({ loyalFlowView: 31 });
    expect(parseTuningFlag('loyalFlowView=51')).toEqual({ loyalFlowView: 51 });
    expect(() => parseTuningFlag('loyalFlowView=64')).toThrow();
    // 51 再加 64（派西的區間判斷法開著時讀「3 跟 0 打對立」，只給區間份量）。
    expect(bayesOptionsOf(DEFAULT_AGENT_TUNING).loyalFlow?.phases).toBe(51 | 64);
  });
  it('Percival without bit 4 (19) reads the thumb-world consistency ＋ only the「how others treat me」loyal terms; in 3’s Merlin world 2、4、9 get redder, in 6’s 2 gets redder; the loyal seats are untouched by bit 4', () => {
    expect([...PERCIVAL_SELF_TERMS].sort()).toEqual(['hostile', 'leaderOff', 'quick', 'suddenWhite', 'tailGrab', 'whiteRegion']);
    const obs = S3();
    const o19 = bayesOptionsOf(tuningOf(undefined, { loyalFlowView: 19 }));
    const p3 = bayesWorlds(obs, bayesOptionsOf(tuningOf(undefined, { loyalFlowView: 3 })));
    const p19 = bayesWorlds(obs, o19);
    expect(p19.worlds).toEqual(p3.worlds);
    const b = (id: string): number => p3.bitOf(id);
    const n = (w: readonly number[]): number[] => { const t = w.reduce((x, y) => x + y, 0); return w.map((x) => x / t); };
    const [w3, w19] = [n(p3.wts), n(p19.wts)];
    const mass = (w: readonly number[], f: (x: number) => boolean): number => p3.worlds.reduce((acc, x, i) => acc + (f(x) ? w[i] : 0), 0);
    const merlin3 = (x: number): boolean => (x & b('P3')) === 0;
    // 拇指的分法只動一點：一致性讀法只在讀它的世界之間重新分配（下面 a world-gated read 那一條）；「別人怎麼對待我」的讀法看別人的紅藍，會動幾個百分點，仍偏 3。
    expect(Math.abs(mass(w19, merlin3) - mass(w3, merlin3))).toBeLessThan(0.08);
    expect(mass(w19, merlin3)).toBeGreaterThan(0.5);
    const pop = (x: number): number => { let c = 0; for (let y = x; y; y &= y - 1) c++; return c; };
    const g249 = b('P2') | b('P4') | b('P9');
    const cond = (w: readonly number[], world: (x: number) => boolean, ev: (x: number) => boolean): number => mass(w, (x) => world(x) && ev(x)) / mass(w, world);
    expect(cond(w19, merlin3, (x) => pop(x & g249) >= 2)).toBeGreaterThan(cond(w3, merlin3, (x) => pop(x & g249) >= 2));
    const merlin6 = (x: number): boolean => (x & b('P6')) === 0;
    expect(cond(w19, merlin6, (x) => (x & b('P2')) !== 0)).toBeGreaterThan(cond(w3, merlin6, (x) => (x & b('P2')) !== 0));
    // 忠臣座位不受位元 4 影響（位元 4 只管派西）。
    const lo = scenario('764983', SPOT3);
    expect(bayesWorlds(lo, o19).wts).toEqual(bayesWorlds(lo, bayesOptionsOf(tuningOf(undefined, { loyalFlowView: 23 }))).wts);
  });
  it('the five new strengths are Edward-logic values (not fitted), the view = the logic', () => {
    for (const t of ['whiteRegion', 'suddenWhite', 'tailGrab', 'merlinReturn', 'morganaReturn'] as const) expect(LOYAL_FLOW_LOGIC[t]).toBeGreaterThan(0);
    expect(LOYAL_FLOW_VIEW).toEqual(LOYAL_FLOW_LOGIC);
  });
});

describe('loyal view: 外白 = 同意那一隊的區間、突然跟著外白、搶下一局的尾派 (bit 16)', () => {
  // 忠臣 5 家看 Spot 3 的紀錄（派西坐別的位置）。
  const loyal = (): PlayerObservation => scenario('764983', SPOT3);
  const items = (o: PlayerObservation, on: boolean): LoyalFlowItem[] => loyalFlowItems(o, 2, undefined, LOYAL_FLOW_VIEW, { reads1215: on });
  const key = (x: LoyalFlowItem): string => `${x.term}:${ch(x.a)}${x.b ? `/${ch(x.b)}` : ''}`;

  it('off → none of the three terms (the old reads unchanged)', () => {
    const o = loyal();
    const off = items(o, false);
    expect(off.some((x) => ['whiteRegion', 'suddenWhite', 'tailGrab'].includes(x.term))).toBe(false);
    const on = items(o, true).filter((x) => !['whiteRegion', 'suddenWhite', 'tailGrab'].includes(x.term));
    expect(on.map(key).sort()).toEqual(off.map(key).sort());
  });

  it('「19 突然也跟著開外白」: 4 外灑洗我 (378), 1 and 9 never whited before → suddenWhite on 1 and 9 (8 is on 378, so not an outside white there)', () => {
    const s = items(loyal(), true).filter((x) => x.term === 'suddenWhite').map(key).sort();
    expect(s).toEqual(['suddenWhite:1', 'suddenWhite:9']);
  });

  it('審查 #606 Low: a seat that outside-whited before is not「突然」— 9 whiting 126 earlier → suddenWhite on 1 only', () => {
    const o = scenario('764983', ['126 09+', '249', '135 8+', '378 149+', 'oox']);
    const s = items(o, true).filter((x) => x.term === 'suddenWhite').map(key).sort();
    expect(s).toEqual(['suddenWhite:1']);
  });

  it('「9 的外白可能是想搶第二局尾派」: if 378 passes, 9 is round 2\'s fifth leader → tailGrab on 9 (and 8 for 135: round 2 would be 4..8)', () => {
    const s = items(loyal(), true).filter((x) => x.term === 'tailGrab').map(key).sort();
    expect(s).toEqual(['tailGrab:8', 'tailGrab:9']);
  });

  it('「149 洗的 0」: an outside white = agreeing with the team\'s region → the whiter and each washed seat one red one blue; never me (hostile already reads me)', () => {
    const wr = items(loyal(), true).filter((x) => x.term === 'whiteRegion');
    const pairs = new Set(wr.map((x) => `${ch(x.a)}/${ch(x.b!)}`));
    for (const p of ['1/2', '1/0', '9/2', '9/0']) expect(pairs.has(p), p).toBe(true);
    expect(wr.some((x) => x.a === 'P5' || x.b === 'P5')).toBe(false);
    expect(wr.every((x) => x.mode === 'xor')).toBe(true);
    // 一張外白的總量 1，平分給被洗的人（378：2、6、0）。
    const one = wr.filter((x) => x.a === 'P1' && x.round === 1);
    expect(one.length).toBe(3);
    const tot = one.reduce((a, x) => a + x.w, 0);
    const sudden = items(loyal(), true).find((x) => x.term === 'suddenWhite' && x.a === 'P1')!;
    expect(tot).toBeCloseTo(sudden.w, 12);
  });

  it('my own proposal is never the object of a white read', () => {
    // 觀察者換成 4 家（`loyalFlowItems` 只用 myPlayerId 和公開紀錄）：378 149+ 是我的提議。
    const o = { ...scenario('764983', SPOT3), myPlayerId: 'P4' };
    expect(items(o, true).filter((x) => ['whiteRegion', 'suddenWhite', 'tailGrab'].includes(x.term) && x.why.includes('1-4'))).toEqual([]);
  });
});

describe('Percival: consistency reads per thumb world (bit 16; with or without bit 4)', () => {
  it('Spot 3: 3-Merlin world → 2、4、9 at least two red; 3-Morgana world (6 Merlin) → 2 red (23 相認); each read only in its own world', () => {
    const its = percivalConsistencyItems(S3(), 2);
    const m = its.find((x) => x.term === 'merlinReturn')!;
    expect(m.mode).toBe('atLeast');
    expect([...m.group!].map(ch).sort()).toEqual(['2', '4', '9']);
    expect(m.atLeast).toBe(2);
    expect(m.offIfRed).toEqual(['P3']);
    // Edward 補充：「派 135 到底資訊是 249 多壞跟 0 壞，只有其中一個能成立」——0 外白同意 1 的區間、3 回到 1 的區間卻不帶 0 → 另一種讀法 0 壞。
    expect(m.orGroup).toEqual(['P10']);
    expect(m.orAtLeast).toBe(1);
    const g = its.find((x) => x.term === 'morganaReturn')!;
    expect([...g.group!].map(ch)).toEqual(['2']);
    expect(g.atLeast).toBe(1);
    // 「2 應該跟 3 相認，這時 1 應該偏好」：1 是派錯的好人。
    expect(g.blue).toEqual(['P1']);
    expect(g.offIfRed).toEqual(['P6']);
    expect(its.length).toBe(2);
    expect(m.plain).toBe('如果3家是梅林：3家寧願回去帶派到6家的1家，也不帶2家那隊的2、4、9家和外白同意1家的0家，代表2、4、9家多壞（至少兩壞），或0家是壞人');
    expect(g.plain).toBe('如果3家是莫甘娜（6家是梅林）：3家回去帶1家卻不帶2家，1家派錯的只可能是2家，所以3家和2家相認、1家偏好');
  });

  // 第 1 局三次提議後換 4 家派（ask 4），觀察者改成派西（`percivalConsistencyItems` 只用我的座位、角色、拇指和公開紀錄）。
  const perc = (roles: string, rec: string[], me: string, thumbs: [string, string], ask = '4'): PlayerObservation =>
    ({ ...scenario(roles, rec, ask), myPlayerId: me, myRole: 'percival', knownWizards: thumbs } as PlayerObservation);

  it('審查 #606 High: merlinReturn reads the leader A who put M on — a passenger on the team of A is not「派錯」; A leading off-team (外灑) still counts', () => {
    // 1 派 126（帶了 6），2 外灑 479，3 派 235：帶回的是 1 隊上的 2（乘客），不是派錯 6 的 1 → 不讀。
    expect(percivalConsistencyItems(perc('764953', ['126', '479', '235'], 'P5', ['P3', 'P6']), 1).filter((x) => x.term === 'merlinReturn')).toEqual([]);
    // 1 外灑 264（自己不在隊上、帶了 6），2 外灑 479，3 派 135：3 回去帶派錯 6 的 1、不帶 479 → 3 是梅林的世界 4、7、9 多壞。
    const its = percivalConsistencyItems(perc('764953', ['264', '479', '135'], 'P5', ['P3', 'P6']), 1);
    const m = its.find((x) => x.term === 'merlinReturn')!;
    expect([...m.group!].map(ch).sort()).toEqual(['4', '7', '9']);
    expect(m.atLeast).toBe(2);
    expect(m.offIfRed).toEqual(['P3']);
    // 1 的區間裡 3 沒帶的：1 隊上的 2（4 在 2 那隊、6 是 M）。
    expect(m.orGroup).toEqual(['P2']);
    expect(m.plain).toBe('如果3家是梅林：3家寧願回去帶派到6家的1家，也不帶2家那隊的4、7、9家和1家隊上的2家，代表4、7、9家多壞（至少兩壞），或2家是壞人');
  });

  it('#607（#606 第 3 輪審查）: the skipped team B must come after A — 1-1 149, 1-2 267, 1-3 235 is an immediate extension of 2, not「回去」', () => {
    const its = percivalConsistencyItems(perc('764953', ['149', '267', '235'], 'P5', ['P3', 'P6']), 1);
    expect(its.filter((x) => x.term === 'merlinReturn')).toEqual([]);
    expect(its.filter((x) => x.term === 'morganaReturn')).toEqual([]);
    // 對照（拇指 4、6）：1-1 149、1-2 267、1-3 358、1-4 425 —— 4 跳過中間的 358、回去帶 2 本人 → 兩條都讀。
    const back = percivalConsistencyItems(perc('768954', ['149', '267', '358', '425'], 'P5', ['P4', 'P6'], '5'), 1);
    expect(back.filter((x) => x.term === 'merlinReturn').length).toBe(1);
    expect(back.filter((x) => x.term === 'morganaReturn').length).toBe(1);
  });

  it('#607: all three「回去」reads (redOppose too) need the skipped team B between A and X in the same round', () => {
    // 派西 5 家。A 派到另一根拇指、7 外白同意 A，拇指 X 帶回 A 本人。回傳 [merlinReturn, morganaReturn, redOppose] 各讀幾次。
    const reads = (rec: string[], thumbs: [string, string], ask: string): number[] => {
      const its = percivalConsistencyItems(perc('768954', rec, 'P5', thumbs, ask), 2, { redOppose: true });
      return (['merlinReturn', 'morganaReturn', 'redOppose'] as const).map((t) => its.filter((x) => x.term === t).length);
    };
    // B 在 A 之前（#607 的例子）：3 緊接著延伸 2。
    expect(reads(['149', '268 7+', '235'], ['P3', 'P6'], '4')).toEqual([0, 0, 0]);
    // B 在 X 之後：3 派 130 的時候還沒有 4 的 489（中間 2 的 120 帶了 1、0，不算跳過）。
    expect(reads(['168 7+', '120', '130', '489'], ['P3', 'P6'], '5')).toEqual([0, 0, 0]);
    // B 在 A、X 之間：各讀一次。隔兩隊：merlinReturn 每一隊各讀一次，另外兩條讀的是 A，還是一次。
    expect(reads(['168 7+', '249', '135'], ['P3', 'P6'], '4')).toEqual([1, 1, 1]);
    expect(reads(['168 7+', '239', '390', '145'], ['P4', 'P6'], '5')).toEqual([2, 1, 1]);
    // A 在上一局：4 在第 2 局帶 1，不是回去帶第 1 局的 1。
    expect(reads(['168 7+', '249 13567+', 'ooo', '2349', '1450'], ['P4', 'P6'], '5')).toEqual([0, 0, 0]);
  });

  it('atLeast with an alternative (orGroup) and blue: either reading adds once; a blue seat that is red cancels', () => {
    const bit = (id: string): number => 1 << (Number(id.slice(1)) - 1);
    const x: LoyalFlowItem = { term: 'merlinReturn', a: 'P2', mode: 'atLeast', group: ['P2', 'P4', 'P9'], atLeast: 2, orGroup: ['P7'], orAtLeast: 1, w: 1, why: '' };
    const k = LOYAL_FLOW_VIEW.merlinReturn;
    // 249 兩紅、只有 7 紅、兩種都成立、都不成立。
    expect(loyalFlowLogs([x], [bit('P2') | bit('P4'), bit('P7') | bit('P2'), bit('P2') | bit('P9') | bit('P7'), bit('P1')], bit)).toEqual([k, k, k, 0]);
    const y: LoyalFlowItem = { term: 'morganaReturn', a: 'P2', mode: 'atLeast', group: ['P2'], atLeast: 1, blue: ['P1'], w: 1, why: '' };
    expect(loyalFlowLogs([y], [bit('P2'), bit('P2') | bit('P1'), bit('P4')], bit)).toEqual([LOYAL_FLOW_VIEW.morganaReturn, 0, 0]);
  });

  it('審查 #606 Medium: morganaReturn is not read when the team of A also had X (A already mis-picked X in that world)', () => {
    // 派西 5 家，拇指 3（梅林）、6（莫甘娜）。1 外灑 368（帶了 3 和 6），2 外灑 479，3 派 130：不帶 8，但 1 的隊本來就派錯了 3 → 不讀。
    const withX = percivalConsistencyItems(perc('764953', ['368', '479', '130'], 'P5', ['P3', 'P6']), 1);
    expect(withX.filter((x) => x.term === 'morganaReturn')).toEqual([]);
    // 對照：1 派 168（沒有 3），3 跳過 479、回去帶 1 → 3 是莫甘娜的世界，1 派錯的只可能是 8 → 3 和 8 相認。
    const g = percivalConsistencyItems(perc('764953', ['168', '479', '130'], 'P5', ['P3', 'P6']), 1).find((x) => x.term === 'morganaReturn')!;
    expect([...g.group!].map(ch)).toEqual(['8']);
    expect(g.offIfRed).toEqual(['P6']);
  });

  it('審查 #606 第 2 輪: morganaReturn needs a real「回去」— not an immediate extension, not a partial copy of the team of A', () => {
    // 派西 5 家，拇指 2（莫甘娜）、6（梅林）。1 派 146、2 緊接著派 125：沒有被跳過的另一隊 → 不讀（不是「回去」帶 1）。
    expect(percivalConsistencyItems(perc('328956', ['146', '125'], 'P5', ['P2', 'P6'], '3'), 1).filter((x) => x.term === 'morganaReturn')).toEqual([]);
    // 第 2 局（4 人）：派西 5 家，拇指 4（莫甘娜）、7（梅林）。2 派 2178，3 派 3569，4 派 4120：跳過了 3569，但沿用了 2 隊上的 1（抄隊）→ 不讀。
    const r2 = ['123 4567+', 'ooo'];
    expect(percivalConsistencyItems(scenario('948057', [...r2, '2178', '3569', '4120']), 2).filter((x) => x.term === 'morganaReturn')).toEqual([]);
    // 對照：4 派 4205（只帶回 2 本人、跳過 3569）→ 4 是莫甘娜的世界，2 派錯的在 1、8 裡（相認）。
    const g = percivalConsistencyItems(scenario('948057', [...r2, '2178', '3569', '4205']), 2).find((x) => x.term === 'morganaReturn')!;
    expect([...g.group!].map(ch).sort()).toEqual(['1', '8']);
    expect(g.offIfRed).toEqual(['P7']);
  });

  it('Spot 2: the only thumb that led (2) put the other thumb (9) on → no consistency read; a loyal seat never gets one', () => {
    expect(percivalConsistencyItems(scenario('324059', SPOT2), 2)).toEqual([]);
    expect(percivalConsistencyItems(scenario('764983', SPOT3), 2)).toEqual([]);
  });

  it('atLeast mode: k reds in the group', () => {
    const bit = (id: string): number => 1 << (Number(id.slice(1)) - 1);
    const x: LoyalFlowItem = { term: 'merlinReturn', a: 'P2', mode: 'atLeast', group: ['P2', 'P4', 'P9'], atLeast: 2, w: 1, why: '' };
    const worlds = [bit('P2'), bit('P2') | bit('P4'), bit('P4') | bit('P9') | bit('P2'), bit('P1') | bit('P3')];
    expect(loyalFlowLogs([x], worlds, bit)).toEqual([0, LOYAL_FLOW_VIEW.merlinReturn, LOYAL_FLOW_VIEW.merlinReturn, 0]);
  });

  it('a world-gated read moves weight only inside its world: P(3 is Merlin) is unchanged by the two consistency reads', () => {
    const obs = S3();
    const p = bayesWorlds(obs, bayesOptionsOf(tuningOf(undefined)));
    const b3 = p.bitOf('P3');
    const b6 = p.bitOf('P6');
    const massA = (w: readonly number[]): number => p.worlds.reduce((a, x, i) => a + ((x & b3) === 0 && (x & b6) !== 0 ? w[i] : 0), 0);
    const tot = p.wts.reduce((a, b) => a + b, 0);
    const out = loyalFlowReweight(p, percivalConsistencyItems(obs, 2), LOYAL_FLOW_VIEW)!;
    expect(out).not.toBeNull();
    expect(massA(out)).toBeCloseTo(massA(p.wts) / tot, 9);
  });
});

describe('Spot 3 (Percival 5, thumbs 3、6, 2-1): weigh every clue — 1235 retracted; R1–R4 (Edward 2026-12-15 addendum)', () => {
  const S = (t: readonly string[]): string => [...t].map(ch).sort().join('');
  // Edward 6 是梅林的世界（第六輪）：「156 ＋ 7/8/0 選一 或 15 ＋ 7/8 選一 ＋ 0」（第五輪的「15 ＋ 780 選二」裡的 1578 不在裡面）。
  const SIX_MERLIN = new Set(['1567', '1568', '0156', '0157', '0158'].map((t) => [...t].sort().join('')));
  for (const [name, ov] of SETTINGS) {
    it(`${name}: R1/R2 — the 3-Merlin world splits into two sub-hypotheses the red count cannot both hold: 249 multi-red → 1350; 0 red → 135 ＋ 2 (2 first; C5: 2 ＞ 9 ＞ 4 and 2 ＞ 4 ＞ 9 both recorded)`, () => {
      const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), S3()))!;
      expect(pick.worlds.thumbs).toEqual(['P3', 'P6']);
      const c3 = pick.cells.filter((c) => c.world === 0);
      // 兩種讀法都不成立的紅方組合另成一格（'rest'），一個世界的份量不會漏掉（第 4 輪審查）。
      expect(c3.map((c) => c.kind)).toEqual(['main', 'alt', 'rest']);
      expect(c3.reduce((s, c) => s + c.share, 0)).toBeCloseTo(pick.pFirstMerlin, 9);
      const [main, alt] = c3;
      // 「249 多壞 ⇒ 2469 三壞、78 一壞 ⇒ 1350 全好」
      expect(S(main.best!.team)).toBe('0135');
      for (const s of ['P1', 'P10']) expect(main.red.get(s)!, s).toBeLessThan(0.05);
      // 「0 壞 ⇒ 6780 三壞、249 頂多一隻 ⇒ 最好組合是 135 ＋ 2/4/9（而且應該會是 2 ＞ 9 ＞ 4）」
      expect(S(alt.best!.team)).toBe('1235');
      // C5（第六輪）：Edward 12/15 下午寫 2 ＞ 9 ＞ 4、晚上寫 2 ＞ 4 ＞ 9——只靠「2 最好」，不靠 4、9 的先後。
      expect(alt.ranking.map(ch)[0]).toBe('2');
      expect(alt.ranking.map(ch).sort()).toEqual(['2', '4', '9']);
      expect(alt.red.get('P10')!).toBeGreaterThan(0.99);
      // 「只有其中一個能成立」
      expect(main.exclusive && alt.exclusive).toBe(true);
      // 兩個子假設都有份量（不提早押一條）。
      expect(main.share).toBeGreaterThan(0.1);
      expect(alt.share).toBeGreaterThan(0.1);
    });

    it(`${name}: the 6-Merlin world — 3 red, 23 相認, 1 leans good, 4 worst → the best team is 156 ＋ one of 780 or 15 ＋ two of 780`, () => {
      const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), S3()))!;
      const c6 = pick.cells.filter((c) => c.world === 1);
      expect(c6.map((c) => c.kind)).toEqual(['all']);
      expect(SIX_MERLIN.has(S(c6[0].best!.team))).toBe(true);
      const rb = c6[0].red;
      for (const s of ['P7', 'P8', 'P10', 'P1']) expect(rb.get('P2')!, s).toBeGreaterThan(rb.get(s)!);
      for (const s of ['P2', 'P7', 'P8', 'P10']) expect(rb.get('P1')!, s).toBeLessThan(Math.max(rb.get(s)!, rb.get('P7')! + 0.1));
      for (const s of ['P1', 'P2', 'P7', 'P8', 'P9', 'P10']) expect(rb.get('P4')!, s).toBeGreaterThanOrEqual(rb.get(s)!);
      // 兩個世界都認為 1 偏好、4 偏壞（共同資訊）。
      expect(pick.worlds.commonGood).toContain('P1');
      expect(pick.worlds.commonBad).toContain('P4');
    });

    it(`${name}: R3 (amended, sixth round: inside the committed world only) — in the 3-Merlin world 1235 (clean in「0 red」and in「249 multi-red」when the reds are 4、9) beats 1350; the disputed seat is judged in that world's cells only`, () => {
      const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), S3()))!;
      expect(pick.committed).toBe(0);
      expect(S(pick.bestIn[0]!.team)).toBe('1235');
      const t1235 = pick.scoreOf(['P5', 'P1', 'P2', 'P3'])!;
      const t1350 = pick.scoreOf(['P5', 'P1', 'P3', 'P10'])!;
      expect(t1235.clean[0]).toBeGreaterThan(t1350.clean[0]);
      // 有爭議的座位只看 3 是梅林的世界的兩格：0（249 多壞時全好、0 壞那種讀法是壞人）。第五輪跨世界時還有 2（6 是梅林的世界和 3 相認），第六輪不跨世界比。
      expect(pick.disputed.map(ch).sort()).toEqual(['0']);
    });

    it(`${name}: the pick (sixth round) — commit to 3 = Merlin (3 led 135 consistently, 6 has not acted), then that world's fault-tolerant team 1235; never the cross-world 1570`, () => {
      const obs = S3();
      const teams = teamsOf(obs, ov, 4);
      expect(teams.length).toBe(1);
      expect(['1235', '1350']).toContain(teams[0]);
      expect(teams[0]).not.toBe('1570');
      const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), obs))!;
      expect(pick.committed).toBe(0);
      // recorded：1、2、3、5（C7：兩種讀法下都還可能乾淨）。
      expect(seats(pick.team)).toBe('1235');
    });

    it(`${name}: the plain reason reads like a 覆盤 — which world and why, both readings of 3's 135 with each one's team, then the pick and why it tolerates a wrong assumption; no numbers or percentages`, () => {
      const obs = S3();
      const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), obs))!;
      const txt = percivalFlowPlain(obs, pick).plain;
      expect(txt).toContain('只會有兩個世界，先選一個、再挑那個世界裡最好的隊（不把兩個世界混成一隊）：3家當過隊長、派法和公開資訊對得上，6家還沒當過隊長，所以照3家是梅林的世界挑');
      expect(txt).toContain('代表2、4、9家多壞（至少兩壞），或0家是壞人');
      expect(txt).toContain('紅方人數只容得下其中一種讀法——2、4、9家多壞時，最乾淨的是1、3、5、0家；0家是壞人（2、4、9家最多一壞）時，最乾淨的是1、2、3、5家（2、4、9家裡2家最好）');
      expect(txt).toContain('1、3、5、0家只在2、4、9家多壞時乾淨，0家是壞人時一定失敗；1、2、3、5家兩種讀法下都還可能乾淨（一個假設錯了還可能對）');
      // 選了 3 是梅林的世界：6 是梅林的世界的讀法和隊不寫進挑隊的理由。
      expect(txt).not.toContain('3家和2家相認');
      expect(txt).not.toMatch(/只看6家是梅林的世界/);
      expect(txt).not.toMatch(/%|機率|\d\.\d/);
    });
  }

  it('R2 — over-count: the weaker read gives way to the stronger. 1 got a sudden outside white (weak), but in the 3-Merlin world Merlin 3 actively took 1 (strong) → 1 stays good there', () => {
    const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined), S3()))!;
    expect(pick.worlds.red[0].get('P1')!).toBeLessThan(0.1);
    const items = loyalFlowItems(scenario('764983', SPOT3), 2, undefined, LOYAL_FLOW_VIEW, { reads1215: true });
    expect(items.some((x) => x.term === 'suddenWhite' && x.a === 'P1')).toBe(true);
  });

  it('R4 — the worlds are weighted by whose proposals fit the public record and who has not acted: 3 led 135 (consistent), 6 never led → 3 is Merlin a bit more often', () => {
    const obs = S3();
    const p = bayesWorlds(obs, bayesOptionsOf(tuningOf(undefined, { loyalFlowView: 3 })));
    const mi = percivalMerlinInfo1210(obs, p.worlds, p.wts, p.bitOf)!;
    expect(mi.consistency[1]).toBe(1);
    expect(mi.consistency[0]).toBeGreaterThan(1);
    const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined), obs))!;
    expect(pick.worlds.weight[0]).toBeGreaterThan(0.5);
  });

  it('recorded (fifth-round pick, percivalFlowLead=1): without bit 16 the AI is where #603 left it (bit 4 alone 0125, neither bit 1235); bits 4 ＋ 16 (23) 1570 but its 6-Merlin world drops 1 (5678) — bit 4 does not match the ruling', () => {
    const obs = S3();
    const old = { percivalFlowLead: 1 };
    expect(teamsOf(obs, undefined, 2, { ...old, loyalFlowView: 7 })).toEqual(['1250']);
    expect(teamsOf(obs, undefined, 2, { ...old, loyalFlowView: 3 })).toEqual(['1235']);
    expect(teamsOf(obs, undefined, 2, { ...old, loyalFlowView: 23 })).toEqual(['1570']);
    // 第五輪的預設（19 ＋ 舊的挑法）就是 Edward 退回的 1570。
    expect(teamsOf(obs, undefined, 2, { ...old, loyalFlowView: 19 })).toEqual(['1570']);
    const p23 = withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined, { ...old, loyalFlowView: 23 }), obs))!;
    expect(seats(p23.cells.find((c) => c.world === 1)!.best!.team)).toBe('5678');
  });
});

describe('R3 — avoid a disputed seat when an equally safe team avoids it (percivalAvoidDisputed)', () => {
  const obs = S3();
  const better = percivalFlowBetter(obs);
  const mk = (team: string[], score: number, fromCommon = false, kind: PercivalScored['kind'] = 'smooth'): PercivalScored =>
    ({ team, kind, clean: [0, 0], whole: 0, bonus: 1, score, fromCommon });
  it('within the tolerance → the team without the disputed seat; outside it → unchanged; never crosses the 交集 path', () => {
    const top = mk(['P5', 'P1', 'P2', 'P7'], 0.300);
    const near = mk(['P5', 'P1', 'P8', 'P7'], 0.297);
    const far = mk(['P5', 'P1', 'P8', 'P6'], 0.25);
    expect(percivalAvoidDisputed(top, [top, near, far], ['P2'], better)).toBe(near);
    expect(percivalAvoidDisputed(top, [top, far], ['P2'], better)).toBe(top);
    expect(percivalAvoidDisputed(top, [top, near], [], better)).toBe(top);
    const common = mk(['P5', 'P1', 'P8', 'P7'], 0.299, true);
    expect(percivalAvoidDisputed(top, [top, common], ['P2'], better)).toBe(top);
  });

  it('never trades a disputed seat for a thumb (第 4 輪審查): smooth stays smooth, polar may only stay on the same thumb or drop to smooth', () => {
    const smooth = mk(['P5', 'P1', 'P2', 'P7'], 0.300);
    const polarA = mk(['P5', 'P1', 'P3', 'P7'], 0.299, false, 'polarA');
    expect(percivalAvoidDisputed(smooth, [smooth, polarA], ['P2'], better)).toBe(smooth);
    const pA = mk(['P5', 'P3', 'P2', 'P7'], 0.300, false, 'polarA');
    const pB = mk(['P5', 'P6', 'P8', 'P7'], 0.299, false, 'polarB');
    const pA2 = mk(['P5', 'P3', 'P8', 'P7'], 0.298, false, 'polarA');
    const sm = mk(['P5', 'P1', 'P8', 'P7'], 0.297);
    expect(percivalAvoidDisputed(pA, [pA, pB], ['P2'], better)).toBe(pA);
    expect(percivalAvoidDisputed(pA, [pA, pB, pA2], ['P2'], better)).toBe(pA2);
    expect(percivalAvoidDisputed(pA, [pA, pB, sm], ['P2'], better)).toBe(sm);
  });

  it('the plain reason after avoiding: the pick is explained for the team before avoiding, then the switch — no vouch／湖 credited for the lower score (第 4 輪審查; the weighted-worlds text, percivalFlowLead=1)', () => {
    const obs = S3();
    // 只測換隊之後的白話寫法：讀法固定在只讀一層的版本（loyalFlowView 19），2026-12-18 跨層只算一次之後這個舊設定挑的隊不一樣、走不到「換隊」那一段。
    const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined, { percivalFlowLead: 1, loyalFlowView: 19 }), obs))!;
    const orig = p.scoreOf(p.team)!;
    const moved: typeof p = { ...p, team: ['P1', 'P5', 'P7', 'P8'], score: orig.score * 0.99, avoidedFor: orig, disputed: ['P10'] };
    const { plain, rule } = percivalFlowPlain(obs, moved);
    expect(plain).toContain('把兩個世界照偏信的比重加起來挑最好的隊，不派3家本人');
    expect(plain).toContain('不過0家在不同的情況裡一下偏好、一下偏壞；1、5、7、8家差不多安全、又避開他，所以改派1、5、7、8家。');
    expect(rule).toContain('所以改派1、5、7、8家');
    expect(plain).not.toMatch(/比這隊好一點|補上了差距/);
  });
});

describe('Spot 2 stays 579 with the new default (Percival 5, thumbs 2、9, 1-5 forced)', () => {
  for (const [name, ov] of SETTINGS) {
    it(`${name}: 579`, () => {
      expect(teamsOf(scenario('324059', SPOT2), ov, 4)).toEqual(['579']);
    });
  }
});
