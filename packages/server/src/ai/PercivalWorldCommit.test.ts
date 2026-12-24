/**
 * 2026-12-15 晚上 Edward 第六輪（`docs/ai/PERCIVAL_CALIBRATION.md` §Spot 3〈2026-12-15 第六輪〉）：第五輪的 R3 讓 AI 把兩個拇指世界加權成一隊、
 * 再對「派姆指」扣平滑分，Spot 3 派出 1570——Edward：「沒道理啊 我說過了 只會有兩種世界 3梅 or 6梅」「你看你派1570」。
 *
 * 通用規則（不是 Spot 3 寫死的答案；`percivalFlowLead` 的位元）：
 *   C1／C2（位元 2）先選比較重的世界（R4），再挑那個世界裡最好的隊；R3 和子假設只在選定的世界裡比，跨世界的比較只決定選哪個世界。
 *   C6（位元 4）每一隊都要是坐在我這個位置的忠臣只看公開資訊也派得出來的隊（「6 忠臣怎麼可能鐵咬 3」）。
 *   C4（位元 8）只看隱藏資訊差不多時，選公開紀錄支持的那隊（「8 還白過 135，為什麼是 150 ＋ 7 而不是 ＋ 8」）。
 *   C7（位元 16）平滑、容錯高：選定的世界裡，分數差不多的隊選「最壞的那個子假設裡也最乾淨」的隊（「極化的決策又是正確的，要嘛剛好賭對，要嘛你就是能力者」）。
 *   C5 子假設裡的排序只靠第一名（2 ＞ 9 ＞ 4、2 ＞ 4 ＞ 9 都記）。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { overridesForTable } from './humanProfile';
import { withSeededRandom } from './benchmark/agreement';
import {
  PERCIVAL_FLOW_COMMIT, PERCIVAL_FLOW_EXPLAIN, PERCIVAL_FLOW_GATE, PERCIVAL_FLOW_MERLIN_SLOT, PERCIVAL_FLOW_ROBUST,
  percivalAvoidDisputed, percivalExplainBreak, percivalFlowBetter, percivalFlowPick, percivalFlowPlain, percivalPublicSupport, percivalPublicSupportScore, percivalRobustBreak,
  type PercivalScored,
} from './PercivalFlowLead';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';
import { PERCIVAL_STANCE_OFF } from './PercivalStance';

vi.setConfig({ testTimeout: 240_000 });

const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const seats = (team: readonly string[]): string => team.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
const ids = (digits: string): string[] => digits.split('').map((d) => (d === '0' ? 'P10' : `P${d}`));
const SPOT2 = ['137', '249', '359', '479'];
const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
const PRACTICE = overridesForTable('avgHuman', { practice: true }) as Partial<AgentTuning>;
/**
 * 2026-12-16 第七輪起預設是 `loyalFlowView` = 51（同一個動作只算一次）、`percivalFlowLead` = 63（區間判斷法）。這個檔案記的是第六輪的機制和答案，
 * 所以固定在第六輪的設定（19／31）；第七輪的答案見 `IntervalView.test.ts`、`docs/ai/PERCIVAL_CALIBRATION.md` 第七輪。
 */
const R6: Partial<AgentTuning> = { loyalFlowView: 19, percivalFlowLead: 31, ...PERCIVAL_STANCE_OFF };
const SETTINGS: [string, Partial<AgentTuning> | undefined][] = [['default', R6], ['practice', { ...PRACTICE, ...R6 }]];
// Edward 第六輪：6 是梅林的世界「156 ＋ 7/8/0 選一 或 15 ＋ 7/8 選一 ＋ 0」。
const SIX_MERLIN = ['1567', '1568', '1560', '1570', '1580'];

function scenario(roles: string, record: string[], ask = '5'): PlayerObservation {
  const built = buildScenario({ id: 'worldcommit', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: ask }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
function tuningOf(ov: Partial<AgentTuning> | undefined, extra: Partial<AgentTuning> = {}): AgentTuning {
  return (new HeuristicAgent('P5', undefined, undefined, { ...PERCIVAL_STANCE_OFF, ...(ov ?? {}), ...extra }) as unknown as { tuning: AgentTuning }).tuning;
}
function teamsOf(obs: PlayerObservation, ov: Partial<AgentTuning> | undefined, n: number, extra: Partial<AgentTuning> = {}): string[] {
  const out = new Set<string>();
  for (let i = 0; i < n; i++) {
    const a = withSeededRandom(`worldcommit-${i}`, () => {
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
const mk = (team: string[], score: number, kind: PercivalScored['kind'] = 'smooth', fromCommon = false): PercivalScored =>
  ({ team, kind, clean: [0, 0], whole: 0, bonus: 1, score, fromCommon });

describe('switch: percivalFlowLead bits (sixth round)', () => {
  it('default 63 = on 1 ＋ commit 2 ＋ approvability 4 ＋ public tie-break 8 ＋ fault-tolerant 16 ＋ interval method 32 (2026-12-16; sixth round was 31); loyalFlowView bit 4 stays off', () => {
    expect(DEFAULT_AGENT_TUNING.percivalFlowLead).toBe(1 | PERCIVAL_FLOW_COMMIT | PERCIVAL_FLOW_GATE | PERCIVAL_FLOW_EXPLAIN | PERCIVAL_FLOW_ROBUST | 32);
    expect(DEFAULT_AGENT_TUNING.loyalFlowView & 4).toBe(0);
  });
});

describe('C1／C2 — commit to one thumb world, then the best team inside it (Spot 3)', () => {
  for (const [name, ov] of SETTINGS) {
    it(`${name}: commits to 3 = Merlin (3 led 135 in line with the record, 6 has not acted) and sends that world's team — 1235 or 1350, never the cross-world 1570`, () => {
      const obs = S3();
      const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), obs))!;
      expect(p.committed).toBe(0);
      expect(p.worlds.thumbs).toEqual(['P3', 'P6']);
      expect(p.worlds.weight[0]).toBeGreaterThan(p.worlds.weight[1]);
      expect(['1235', '1350']).toContain(seats(p.team));
      expect(seats(p.team)).not.toBe('1570');
      expect(teamsOf(obs, ov, 3)).toEqual([seats(p.team)]);
    });

    it(`${name}: no cross-world smoothing — the score is the committed world's own (clean × Merlin slot × vouch／lake), and the committed world's Morgana is never sent`, () => {
      const obs = S3();
      const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), obs))!;
      const s = p.scoreOf(p.team)!;
      const slot = p.team.includes('P3') ? PERCIVAL_FLOW_MERLIN_SLOT : 1;
      expect(p.score).toBeCloseTo(s.clean[0] * slot * s.bonus, 12);
      expect(p.team).not.toContain('P6');
      // 1570 是兩個世界的妥協：在 3 是梅林的世界裡比選到的隊差很多（不在 C7／C4 的容許範圍裡）。
      const c1570 = p.scoreOf(ids('1570'))!;
      expect(c1570.clean[0] * c1570.bonus).toBeLessThan(p.score * 0.85);
    });

    it(`${name}: forced into the 6-Merlin world → 156 ＋ one of 7/8/0 (8 over 7: 8 outside-whited 135), never 5678`, () => {
      const obs = S3();
      const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), obs, { params: { commit: 1 } }))!;
      expect(p.committed).toBe(1);
      expect(SIX_MERLIN).toContain(seats(p.team));
      expect(p.team).not.toContain('P3');
      expect(seats(p.team)).not.toBe('5678');
      // recorded：1、5、6、8（C4 把只看隱藏資訊差不多的 1567 換成公開紀錄支持的 1568）。
      expect(seats(p.team)).toBe('1568');
      expect(seats(p.explainedFor!.team)).toBe('1567');
    });
  }

  it('the old weighted-worlds pick (percivalFlowLead=1) is the rejected 1570; the sixth-round default is not', () => {
    const obs = S3();
    // 2026-12-17 起忠臣視角每個動作只算一次（loyalFlowView 51）：舊的加權法在新的後驗上是 1580；這一條驗的是舊的讀法（19）上的那一題。
    expect(seats(withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined, { percivalFlowLead: 1, loyalFlowView: 19 }), obs))!.team)).toBe('1570');
    expect(seats(withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined, R6), obs))!.team)).not.toBe('1570');
  });

  it('plain reason (forced 6-Merlin): which world, the gate on 1578, the pick, then why 8 and not 7 — in public-record words', () => {
    const obs = S3();
    // 被擋掉的那一隊是照鐵讀法還沒進後驗（#678）的讀法記的：這一條驗說明文字。
    const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined, { ...R6, ironReadBelief: 0, missionRole56: 0 }), obs, { params: { commit: 1 } }))!;
    const txt = percivalFlowPlain(obs, p).plain;
    // 6 梅的世界只看隱藏資訊最好的 1578 被 C6 擋掉（帶了失敗的 378 的 7、8 = 鐵咬 3），說明裡寫出來。
    expect(p.gatedOut).not.toBeNull();
    expect(seats(p.gatedOut!.team)).toBe('1578');
    expect(p.gatedOut!.bites.map((b) => `${seats(b.took)}/${seats(b.left)}`)).toEqual(['78/3']);
    expect(txt).toContain('等於鐵咬3家');
    expect(txt).toContain('最好的是1、5、7、8家');
    expect(txt).toContain('所以照6家是梅林的世界挑');
    expect(txt).toContain('8家外白過1-3的135');
    expect(txt).toContain('所以改派1、5、6、8家');
    expect(txt).not.toMatch(/%|機率|\d\.\d/);
  });
});

describe('C6 — every team must be one a loyal in my seat could propose from public info', () => {
  it('Spot 3 with loyalFlowView bit 4 (23): the 6-Merlin world\'s hidden-info best 5678 takes 7 and 8 off the failed 378 = iron-biting 3 → gated out', () => {
    const obs = S3();
    const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined, { ...R6, loyalFlowView: 23 }), obs))!;
    expect(p.gatedOut).not.toBeNull();
    expect(seats(p.gatedOut!.team)).toBe('5678');
    expect(p.gatedOut!.bites.map((b) => `${seats(b.took)}/${seats(b.left)}`)).toEqual(['78/3']);
    expect(p.team.includes('P7') && p.team.includes('P8')).toBe(false);
    const txt = percivalFlowPlain(obs, p).plain;
    expect(txt).toContain('等於鐵咬3家');
    // 位元 4 關著時沒有這個問題要擋（預設）。
    const q = withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined), obs, { params: { commit: 1 } }))!;
    expect(q.team.includes('P7') && q.team.includes('P8')).toBe(false);
  });

  it('without bit 4 of percivalFlowLead the gate is off: with loyalFlowView 23 the pick takes both 7 and 8 off the failed 378 again', () => {
    const obs = S3();
    const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined, { loyalFlowView: 23, percivalFlowLead: 1 | PERCIVAL_FLOW_COMMIT | PERCIVAL_FLOW_EXPLAIN | PERCIVAL_FLOW_ROBUST }), obs))!;
    expect(p.team.includes('P7') && p.team.includes('P8')).toBe(true);
    expect(p.gatedOut).toBeNull();
  });
});

describe('C4 — public-record explainability tie-break (generic)', () => {
  const ring = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];
  const votes = (yes: string[]): Record<string, boolean> => Object.fromEntries(ring.map((id) => [id, yes.includes(id)]));
  const base = (passed: boolean): PlayerObservation => ({
    myPlayerId: 'P5', allPlayerIds: ring, playerCount: 10, currentRound: 2,
    // 1-1：1 派 125，8 外白（隊外），7 沒白。
    voteHistory: [{ round: 1, attempt: 1, leader: 'P1', team: ['P1', 'P2', 'P5'], approved: true, votes: votes(['P1', 'P2', 'P5', 'P8', 'P3', 'P4']) }],
    questHistory: [{ round: 1, team: ['P1', 'P2', 'P5'], result: passed ? 'success' : 'fail', failCount: passed ? 0 : 1 }],
  } as unknown as PlayerObservation);
  const better = percivalFlowBetter(base(true));

  it('7 vs 8 with equal hidden-info scores: 8 outside-whited a passed team with 1 and me → the team with 8', () => {
    const obs = base(true);
    expect(percivalPublicSupport(obs, ['P5', 'P1', 'P8']).map((s) => `${ch(s.seat)}:${s.led ? 'led' : s.passed ? 'passed' : 'white'}:${seats(s.with)}`).sort()).toEqual(['1:led:5', '1:passed:5', '8:white:15']);
    expect(percivalPublicSupportScore(obs, ['P5', 'P1', 'P8'])).toBeGreaterThan(percivalPublicSupportScore(obs, ['P5', 'P1', 'P7']));
    const t7 = mk(['P5', 'P1', 'P7'], 0.30);
    const t8 = mk(['P5', 'P1', 'P8'], 0.29);
    const sup = (t: readonly string[]): number => percivalPublicSupportScore(obs, t);
    expect(percivalExplainBreak(t7, [t7, t8], sup, [], better)).toBe(t8);
    // 差太多（隱藏資訊上不是「差不多」）→ 不換。
    const t8far = mk(['P5', 'P1', 'P8'], 0.2);
    expect(percivalExplainBreak(t7, [t7, t8far], sup, [], better)).toBe(t7);
    // 不多派姆指、不多帶有爭議的座位。
    const t8polar = mk(['P5', 'P1', 'P8'], 0.30, 'polarA');
    expect(percivalExplainBreak(t7, [t7, t8polar], sup, [], better)).toBe(t7);
    expect(percivalExplainBreak(t7, [t7, t8], sup, ['P8'], better)).toBe(t7);
    // C7：容錯比較低的隊不換。
    expect(percivalExplainBreak(t7, [t7, t8], sup, [], better, (s) => s !== t8)).toBe(t7);
  });

  it('a teammate from a clean passed mission is support: C4 does not swap him for someone who only led a rejected proposal', () => {
    const obs = {
      myPlayerId: 'P5', allPlayerIds: ring, playerCount: 10, currentRound: 2,
      voteHistory: [
        { round: 1, attempt: 1, leader: 'P7', team: ['P7', 'P1', 'P5'], approved: false, votes: votes(['P7', 'P1']) },
        { round: 1, attempt: 2, leader: 'P2', team: ['P1', 'P5', 'P8'], approved: true, votes: votes(['P1', 'P2', 'P5', 'P8', 'P3', 'P4']) },
      ],
      questHistory: [{ round: 1, team: ['P1', 'P5', 'P8'], result: 'success', failCount: 0 }],
    } as unknown as PlayerObservation;
    const sup = (t: readonly string[]): number => percivalPublicSupportScore(obs, t);
    expect(sup(['P5', 'P1', 'P8'])).toBeGreaterThan(sup(['P5', 'P1', 'P7']));
    const t8 = mk(['P5', 'P1', 'P8'], 0.30);
    const t7 = mk(['P5', 'P1', 'P7'], 0.30);
    expect(percivalExplainBreak(t8, [t8, t7], sup, [], percivalFlowBetter(obs))).toBe(t8);
  });

  it('a white on a team that then failed is no support (that team had a red); neither is a forced-round white', () => {
    const obs = base(false);
    expect(percivalPublicSupportScore(obs, ['P5', 'P1', 'P8'])).toBe(0);
    const forced = { ...base(true), voteHistory: [{ ...base(true).voteHistory![0], attempt: 5 }] } as PlayerObservation;
    expect(percivalPublicSupport(forced, ['P5', 'P1', 'P8']).some((s) => s.seat === 'P8')).toBe(false);
  });

  it('Spot 3: 1580 over 1570 and 1568 over 1567 (8 outside-whited 135 with 1 and me; 7 was only on the failed 378, which 4 led)', () => {
    const obs = S3();
    expect(percivalPublicSupportScore(obs, ids('1580'))).toBeGreaterThan(percivalPublicSupportScore(obs, ids('1570')));
    expect(percivalPublicSupportScore(obs, ids('1568'))).toBeGreaterThan(percivalPublicSupportScore(obs, ids('1567')));
    const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined), obs, { params: { commit: 1 } }))!;
    const inSix = (d: string): PercivalScored => { const s = p.scoreOf(ids(d))!; return { ...s, score: s.clean[1] * s.bonus }; };
    const t1570 = inSix('1570');
    const t1580 = inSix('1580');
    const sup = (t: readonly string[]): number => percivalPublicSupportScore(obs, t);
    expect(seats(percivalExplainBreak(t1570, [t1570, t1580], sup, [], percivalFlowBetter(obs)).team)).toBe('1580');
  });
});

describe('C7 — smooth and fault-tolerant inside the committed world (generic)', () => {
  const better = percivalFlowBetter(S3());
  it('a close team that stays clean when one sub-hypothesis is wrong beats the one that is right under a single exact assumption', () => {
    const polar = mk(['P5', 'P1', 'P3', 'P10'], 0.32, 'polarA');
    const tolerant = mk(['P5', 'P1', 'P2', 'P3'], 0.30, 'polarA');
    const robust = (t: readonly string[]): number => (t.includes('P10') ? 0 : 0.58);
    expect(percivalRobustBreak(polar, [polar, tolerant], robust, better)).toBe(tolerant);
    // 分數差太多 → 不換（容錯不是不管分數）。
    const far = mk(['P5', 'P1', 'P2', 'P3'], 0.2, 'polarA');
    expect(percivalRobustBreak(polar, [polar, far], robust, better)).toBe(polar);
    // 不換成多派姆指的隊（smooth → polar 不行），也不跨挑隊路線（交集）。
    const smooth = mk(['P5', 'P1', 'P7', 'P10'], 0.32);
    const polarB = mk(['P5', 'P1', 'P6', 'P7'], 0.31, 'polarB');
    expect(percivalRobustBreak(smooth, [smooth, polarB], (t) => (t.includes('P6') ? 0.9 : 0), better)).toBe(smooth);
    const common = mk(['P5', 'P1', 'P2', 'P3'], 0.31, 'polarA', true);
    expect(percivalRobustBreak(polar, [polar, common], robust, better)).toBe(polar);
    // 容錯只多一點點 → 不用分數去換。
    expect(percivalRobustBreak(polar, [polar, tolerant], (t) => (t.includes('P10') ? 0.45 : 0.46), better)).toBe(polar);
  });

  it('R3 cannot undo C7: a team that avoids a disputed seat but is less fault-tolerant is not taken', () => {
    const tolerant = mk(['P5', 'P1', 'P2', 'P3'], 0.30, 'polarA');
    const polar = mk(['P5', 'P1', 'P3', 'P10'], 0.30, 'polarA');
    const robust = (t: readonly string[]): number => (t.includes('P10') ? 0 : 0.58);
    expect(percivalAvoidDisputed(tolerant, [tolerant, polar], ['P2'], better)).toBe(polar);
    expect(percivalAvoidDisputed(tolerant, [tolerant, polar], ['P2'], better, (s) => robust(s.team) >= robust(tolerant.team))).toBe(tolerant);
  });

  it('整條流程真的換隊（#610）：C1 最高分的隊只在一種讀法下乾淨 → 換成分數差不多、每一種讀法下都還可能乾淨的隊；沒有位元 16 就照派原本那隊', () => {
    // 5 家派西，拇指 3、6。1-1 1 家帶了 6、4；1-3 3 家回去只帶 1 家、不帶 2、7、8 家；1-4 的 105 出一張失敗。
    // 3 是梅林的世界：278 至少兩壞（那 4 就是好人），或者 4 是紅——紅方人數只容得下其中一種。
    const obs = { ...scenario('068753', ['164 7+', '278', '315', '105 638+', 'oox']), currentLeader: 'P5' };
    const pick = (percivalFlowLead: number) => withSeededRandom('pick', () => percivalFlowPick(tuningOf(R6, { percivalFlowLead }), obs))!;
    const p = pick(31);
    expect(p.robustCells.map((j) => p.cells[j].kind)).toEqual(['main', 'alt']);
    const [m, a] = p.robustCells;
    expect(seats(p.robustFor!.team)).toBe('3459');
    expect(p.cellClean(ids('3459'))[m]).toBeGreaterThan(0.99);
    expect(p.cellClean(ids('3459'))[a]).toBeLessThan(0.01);
    expect(seats(p.team)).toBe('2359');
    for (const j of p.robustCells) expect(p.cellClean(p.team)[j]).toBeGreaterThan(0.3);
    const off = pick(31 & ~PERCIVAL_FLOW_ROBUST);
    expect(off.robustFor).toBeNull();
    expect(seats(off.team)).toBe('3459');
  });

  it('整條流程：C7 換過之後，R3 不會為了少一個有爭議的座位，再換成容錯比較低的隊（#610）', () => {
    // 5 家派西，拇指 3、6，照「3 是梅林」挑。C7 把 1580 換成 1570；1578 分數一樣、沒有有爭議的座位，但比較不容錯。
    const obs = { ...scenario('462053', ['168 9+', '280', '315 46+', '435 9721+', 'oox']), currentLeader: 'P5' };
    // 2026-12-24 `evidenceOnce`（#678）之後這一題的分數順序變了，C7 不用換；兩步的先後照原本的讀法驗。
    const p = withSeededRandom('pick', () => percivalFlowPick({ ...tuningOf(R6), evidenceOnce: 0 }, obs, { params: { commit: 0 } }))!;
    const worst = (t: readonly string[]): number => Math.min(...p.robustCells.map((j) => p.cellClean(t)[j]));
    const inWorld = (d: string): PercivalScored => { const s = p.scoreOf(ids(d))!; return { ...s, score: s.clean[0] * s.bonus, fromCommon: false }; };
    expect(seats(p.robustFor!.team)).toBe('1580');
    const [c7, other] = [inWorld('1570'), inWorld('1578')];
    expect(worst(other.team)).toBeLessThan(worst(c7.team));
    // 只看分數和爭議，R3 會換成 1578；真的派出去的還是 1570。
    expect(percivalAvoidDisputed(c7, [c7, other], p.disputed, percivalFlowBetter(obs))).toBe(other);
    expect(p.avoidedFor).toBeNull();
    expect(seats(p.team)).toBe('1570');
  });

  for (const [name, ov] of SETTINGS) {
    it(`${name}: Spot 3 inside the 3-Merlin world — 1235 is clean in「0 red」and in「249 multi-red」when the reds are 4、9; 1350 only in「249 multi-red」→ 1235`, () => {
      const obs = S3();
      const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), obs))!;
      expect(p.robustCells.map((j) => p.cells[j].kind)).toEqual(['main', 'alt']);
      const [m, a] = p.robustCells;
      const c1235 = p.cellClean(ids('1235'));
      const c1350 = p.cellClean(ids('1350'));
      expect(c1350[m]).toBeGreaterThan(0.99);
      expect(c1350[a]).toBeLessThan(0.01);
      expect(Math.min(c1235[m], c1235[a])).toBeGreaterThan(0.3);
      expect(seats(p.team)).toBe('1235');
      // C5：「0 壞」那格裡 2 最好（2 ＞ 9 ＞ 4 與 2 ＞ 4 ＞ 9 都記；不靠 4、9 的先後）。
      expect(ch(p.cells[a].ranking[0])).toBe('2');
    });
  }
});

describe('Spot 2 stays 579 (Percival 5, thumbs 2、9, 1-5 forced)', () => {
  for (const [name, ov] of SETTINGS) {
    it(`${name}: 579`, () => {
      expect(teamsOf(scenario('324059', SPOT2), ov, 3)).toEqual(['579']);
    });
  }
});

describe('#610：選世界的理由、C4／C7 白話的寫法', () => {
  const committed = (): { obs: PlayerObservation; p: NonNullable<ReturnType<typeof percivalFlowPick>> } => {
    const obs = S3();
    return { obs, p: withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined, R6), obs, { params: { commit: 1 } }))! };
  };

  it('選世界的理由四種寫法：empty、tie、even（「比較穩」）、兩根拇指都還沒當過隊長', () => {
    const { obs, p } = committed();
    const txt = (reason: 'empty' | 'tie' | 'even' | 'weight', o: PlayerObservation = obs): string => percivalFlowPlain(o, { ...p, commitReason: reason }).plain;
    expect(txt('empty')).toContain('3家是梅林的世界比較可信，但那個世界裡沒有一隊是只看公開資訊的忠臣派得出來的，所以照6家是梅林的世界挑');
    expect(txt('tie')).toContain('兩個世界一樣可信，兩邊最好的隊也一樣穩，先照其中一個，所以照6家是梅林的世界挑');
    // even：比的不只是乾淨，還算進派梅林的代價、被派過的人和湖 → 「比較穩」。
    expect(txt('even')).toContain('兩個世界一樣可信，6家是梅林的世界裡最好的隊比較穩，所以照6家是梅林的世界挑');
    expect(txt('even')).not.toContain('最好的隊比較乾淨');
    // 兩根拇指（3、6家）都還沒當過隊長：說明用的紀錄拿掉 3家當隊長的那一次提議。
    const noLead: PlayerObservation = { ...obs, voteHistory: obs.voteHistory.filter((v) => v.leader !== 'P3' && v.leader !== 'P6') };
    expect(txt('weight', noLead)).toContain('兩根拇指都還沒當過隊長，照目前的公開資訊（投票和任務），6家是梅林比較說得通');
    for (const r of ['empty', 'tie', 'even', 'weight'] as const) expect(txt(r)).not.toMatch(/%|機率|\d\.\d|姆指/);
  });

  it('C4 的說明：好幾個人一起過了同一局任務只寫一次', () => {
    // 第 1 局 378 成功；改派帶 3、7、8 的隊時，「一起過了第1局的378」三個人合成一句。
    const obs: PlayerObservation = { ...scenario('764953', ['126 0+', '249', '135 8+', '378 149+', 'ooo']), currentLeader: 'P5' };
    const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(undefined, R6), obs, { params: { commit: 1 } }))!;
    const txt = percivalFlowPlain(obs, { ...p, team: ids('3578'), explainedFor: mk(ids('1256'), 0.3), avoidedFor: null, robustFor: null }).plain;
    expect(txt).toContain('3、7、8家一起過了第1局的378');
    expect(txt.split('一起過了第1局的378').length - 1).toBe(1);
    // 跟派西自己（5家）一起過的：兩個人都寫，不寫「3家一起過了」。
    const mine: PlayerObservation = {
      ...obs,
      questHistory: obs.questHistory.map((x) => ({ ...x, team: ids('135') })),
      voteHistory: obs.voteHistory.map((v) => (v.approved ? { ...v, team: ids('135') } : v)),
    };
    expect(percivalFlowPlain(mine, { ...p, team: ids('3578'), explainedFor: mk(ids('1256'), 0.3), avoidedFor: null, robustFor: null }).plain).toContain('3、5家一起過了第1局的135');
    expect(txt).toContain('所以改派3、5、7、8家');
  });

  it('C7 的說明（換了隊、但不是一邊一定失敗）：換之後的隊最壞的那一格是「兩種讀法都不成立」時說「最壞的情況下」', () => {
    const obs = S3();
    const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(R6), obs))!;
    expect(p.robustCells.length).toBe(2);
    const [m, a] = p.robustCells;
    // 換之前的 1350 在第二格比較髒；換之後的隊（p.team）在第二格也不到「還可能乾淨」的門檻 → 走 fallback 的寫法。
    const cellClean = (t: readonly string[]): number[] => p.cells.map((_, j) => (seats(t) === '1350' ? (j === m ? 0.9 : 0.15) : (j === m ? 0.5 : 0.1)));
    const txt = (kind: 'alt' | 'rest'): string => percivalFlowPlain(obs, {
      ...p, cells: p.cells.map((c, j) => (j === a ? { ...c, kind } : c)), cellClean, robustFor: p.scoreOf(ids('1350')), avoidedFor: null, explainedFor: null,
    }).plain;
    expect(p.scoreOf(ids('1350'))).not.toBeNull();
    const to = seats(p.team).split('').join('、');
    expect(txt('rest')).toContain(`${to}家最壞的情況下也比較乾淨（一個假設錯了還可能對），整體也差不多安全，所以改派${to}家`);
    expect(txt('rest')).toContain('不過1、3、5、0家在兩種讀法都不成立時容易失敗');
    expect(txt('alt')).toContain(`${to}家最壞的那種讀法下也比較乾淨`);
  });
});
