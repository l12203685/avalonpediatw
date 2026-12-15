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
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { overridesForTable } from './humanProfile';
import { withSeededRandom } from './benchmark/agreement';
import { bayesOptionsOf, bayesWorlds, loyalFlowReweight } from './belief/BayesBelief';
import { LOYAL_FLOW_LOGIC, LOYAL_FLOW_READS_1215, LOYAL_FLOW_VIEW, loyalFlowItems, loyalFlowLogs, percivalConsistencyItems, type LoyalFlowItem } from './belief/loyalFlowView';
import { percivalFlowPick, percivalFlowPlain } from './PercivalFlowLead';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 240_000 });

const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const seats = (team: readonly string[]): string => team.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
const SPOT2 = ['137', '249', '359', '479'];
const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
const PRACTICE = overridesForTable('avgHuman', { practice: true }) as Partial<AgentTuning>;
const SETTINGS: [string, Partial<AgentTuning> | undefined][] = [['default', undefined], ['practice', PRACTICE]];

/** roles = 刺 娜 德 奧 派 梅 的座位（`scenarioSuite` 的記法）；ask = 誰的觀察。 */
function scenario(roles: string, record: string[], ask = '5'): PlayerObservation {
  const built = buildScenario({ id: 'spot3bayes', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: ask }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
function tuningOf(ov: Partial<AgentTuning> | undefined, extra: Partial<AgentTuning> = {}): AgentTuning {
  return (new HeuristicAgent('P5', undefined, undefined, { ...(ov ?? {}), ...extra }) as unknown as { tuning: AgentTuning }).tuning;
}
function teamsOf(obs: PlayerObservation, ov: Partial<AgentTuning> | undefined, n: number, extra: Partial<AgentTuning> = {}): string[] {
  const out = new Set<string>();
  for (let i = 0; i < n; i++) {
    const a = withSeededRandom(`spot3bayes-${i}`, () => {
      const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, { ...(ov ?? {}), ...extra });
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
  it('default 19 = pick 1 + vote 2 + reads 16 (bit 4 off: human replay, Percival team picks worse); legacy 0; the flag parses 0–31', () => {
    expect(LOYAL_FLOW_READS_1215).toBe(16);
    expect(DEFAULT_AGENT_TUNING.loyalFlowView).toBe(19);
    expect(LEGACY_AGENT_TUNING.loyalFlowView).toBe(0);
    expect(parseTuningFlag('loyalFlowView=31')).toEqual({ loyalFlowView: 31 });
    expect(() => parseTuningFlag('loyalFlowView=32')).toThrow();
    expect(bayesOptionsOf(DEFAULT_AGENT_TUNING).loyalFlow?.phases).toBe(19);
  });
  it('Percival without bit 4 (19) reads only the thumb-world consistency: same split of the thumbs as 3; in 3’s Merlin world 2、4、9 get redder, in 6’s 2 gets redder; nothing else moves the loyal seats', () => {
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
    // 拇指的分法幾乎不變：這兩項本身只在讀它的世界之間重新分配（下面 a world-gated read 那一條）；外層的讀法看別人的紅藍，會再動一點點（這裡約 1 個百分點）。
    expect(Math.abs(mass(w19, merlin3) - mass(w3, merlin3))).toBeLessThan(0.02);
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
    const g = its.find((x) => x.term === 'morganaReturn')!;
    expect([...g.group!].map(ch)).toEqual(['2']);
    expect(g.atLeast).toBe(1);
    expect(g.offIfRed).toEqual(['P6']);
    expect(its.length).toBe(2);
    expect(m.plain).toBe('如果3家是梅林：3家寧願回去帶派到6家的1家，也不帶2家那隊的2、4、9家，代表2、4、9家多壞（至少兩壞）');
    expect(g.plain).toBe('如果3家是莫甘娜（6家是梅林）：3家回去帶1家卻不帶2家，1家派錯的只可能是2家，所以3家和2家相認');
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
    expect(m.plain).toBe('如果3家是梅林：3家寧願回去帶派到6家的1家，也不帶2家那隊的4、7、9家，代表4、7、9家多壞（至少兩壞）');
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

describe('Spot 3 (Percival 5, thumbs 3、6, 2-1): weigh every clue — 1235 retracted', () => {
  for (const [name, ov] of SETTINGS) {
    it(`${name}: per world the reads match Edward — 3-Merlin world 1350; 6-Merlin world 56 + 780; 2 red-leaning in the 3-Morgana world`, () => {
      const obs = S3();
      const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), obs))!;
      expect(pick.worlds.thumbs).toEqual(['P3', 'P6']);
      // 「3 梅林：6 壞／78 至少一壞／249 兩壞 → 1350」
      expect(seats(pick.bestIn[0]!.team)).toBe('1350');
      // 「3 莫甘娜……如果 149 至少兩壞 → 1349 三壞以上 → 剩下隨便選都是好人多」：只看這個世界最乾淨的隊是 5、6 ＋ 780 裡兩個（149 一個都不帶）；
      // 「149 至少一壞 → 56 ＋ 780 選一～二 ＋ 149 選一」是合起來挑的隊（預設 0158）那一型。
      const b = pick.bestIn[1]!.team.map(ch);
      expect(b).toContain('5');
      expect(b).toContain('6');
      expect(b.filter((s) => ['7', '8', '0'].includes(s)).length).toBe(2);
      // 「23 相認」：6 是梅林的世界裡 2 比 7、8、0 紅；3 是梅林的世界裡 1、0 是最乾淨的兩個外面座位。
      const [ra, rb] = pick.worlds.red;
      for (const s of ['P7', 'P8', 'P10']) expect(rb.get('P2')!, s).toBeGreaterThan(rb.get(s)!);
      const outside = ['P1', 'P2', 'P4', 'P7', 'P8', 'P9', 'P10'].sort((x, y) => ra.get(x)! - ra.get(y)!);
      expect(outside.slice(0, 2).sort()).toEqual(['P1', 'P10']);
    });

    it(`${name}: the team is not 1235 (retracted) and not 0125; on a 1、2、5 path 3 is never added; no 2 at all (2 leans red in both worlds)`, () => {
      const obs = S3();
      const teams = teamsOf(obs, ov, 4);
      expect(teams.length).toBe(1);
      const t = teams[0];
      expect(t).not.toBe('1235');
      expect(t).not.toBe('1250');
      expect(t.includes('2')).toBe(false);
      // 派 3 只有一種：3 是梅林的世界最乾淨的 1350（極化）；其他隊兩根拇指都不帶、或帶 6（3 莫甘娜的世界）。
      if (t.includes('3')) expect(t).toBe('1350');
      expect(t.includes('5')).toBe(true);
    });

    it(`${name}: the pick is one of Edward's — default 0、1、5、8 (5 ＋ 780 two ＋ 149 one, no thumb, smooth); practice 1、3、5、0 (the 3-Merlin world's team, polarized on 3)`, () => {
      const obs = S3();
      const want = name === 'default' ? '0158' : '0135';
      expect(teamsOf(obs, ov, 4).map((t) => [...t].sort().join(''))).toEqual([want]);
      const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), obs))!;
      expect(seats(pick.team)).toBe(name === 'default' ? '1580' : '1350');
      expect(pick.kind).toBe(name === 'default' ? 'smooth' : 'polarA');
    });

    it(`${name}: the plain reason reads like a 覆盤 — both worlds' consistency reads, each world's cleanest team, then the pick; no numbers or percentages`, () => {
      const obs = S3();
      const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), obs))!;
      const txt = percivalFlowPlain(obs, pick).plain;
      expect(txt).toContain('如果3家是梅林：3家寧願回去帶派到6家的1家，也不帶2家那隊的2、4、9家，代表2、4、9家多壞（至少兩壞）');
      expect(txt).toContain('3家和2家相認');
      expect(txt).toContain('只看3家是梅林的世界，最乾淨的是1、3、5、0家');
      expect(txt).toMatch(/只看6家是梅林的世界，最乾淨的是5、6、[780]、[780]家/);
      expect(txt).not.toMatch(/%|機率|\d\.\d/);
    });
  }

  it('recorded: without bit 16 the AI is where #603 left it (bit 4 alone 0125, neither bit 1235) — the change comes from the new reads; bits 4 ＋ 16 (23) 0157', () => {
    const obs = S3();
    expect(teamsOf(obs, undefined, 2, { loyalFlowView: 7 })).toEqual(['1250']);
    expect(teamsOf(obs, undefined, 2, { loyalFlowView: 3 })).toEqual(['1235']);
    expect(teamsOf(obs, undefined, 2, { loyalFlowView: 23 })).toEqual(['1570']);
  });
});

describe('Spot 2 stays 579 with the new default (Percival 5, thumbs 2、9, 1-5 forced)', () => {
  for (const [name, ov] of SETTINGS) {
    it(`${name}: 579`, () => {
      expect(teamsOf(scenario('324059', SPOT2), ov, 4)).toEqual(['579']);
    });
  }
});
