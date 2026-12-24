/**
 * 第 91 回合（像真人、不被摸出規律；`Realism91.ts`）：開關存在、預設關、解析；關著時不改任何動作；每個開關在它的局面上做該做的事。
 * 局面只有座位（自己寫的牌譜）。
 */
import { describe, expect, it } from 'vitest';
import { AGENT_TUNING_KEYS, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { ForwardAgent } from './forward/ForwardAgent';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { buildReplayObservation, seatId } from './benchmark/replayObservation';
import { withSeededRandom } from './benchmark/agreement';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import {
  certainlyPasses, hash01, loyalReuseSkip91, nearTieTeam91, saveTimeKeepsApprove91, saveTimeRedLead91, saveTimeVote91, saveTimeWithheld91,
} from './Realism91';
import { buildCertainty, buildPublicCertainty } from './belief/Certainty';
import { loyalViewOf } from './RedR1Teammate';
import { ResidualPolicy, type ResidualWeights } from '../arena/residual';
import type { PlayerObservation } from './types';
import { residualBlueVote } from '../arena/knightAgent';

const KEYS = ['ironBite91', 'branch91', 'saveTime91', 'retroWhite91', 'winWhiten91', 'loyalReuse91'] as const;

// 6 刺客、7 莫甘娜、8 莫德雷德、9 奧伯倫、5 派西維爾、1 梅林。紅方第 1、2 局兩勝，第 3 局 1234 零張失敗（A1：那一隊是乾淨的），第 4 局 6 家（紅）當隊長。
const ROLES = '678951';
const SAVE = ['123', '234', '345', '456', '567', 'oox', '6789', '7890', '1890', '1290', '5678', 'ooxx', '1234', '1234', '1235', '1245', '1234', 'oooo'];

function setup(record: string[], ask: ScenarioAsk, tuning: AgentTuning) {
  const built = buildScenario({ id: 'r91', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture);
  const obs = observationOf(built);
  const base = new HeuristicAgent(seatId(built.seat), undefined, undefined, tuning);
  base.onGameStart(buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 }));
  return { obs, base, fwd: new ForwardAgent(seatId(built.seat), base) };
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });

describe('round 91 switches', () => {
  it('exist, default off (saveTime91 = 1 since round 91) and off in the legacy set, parse', () => {
    for (const k of KEYS) {
      expect(AGENT_TUNING_KEYS).toContain(k);
      // 第 91 回合採用 saveTime91=1（藍方贊成一定過的隊）；站長裁定 2026-12-02 retroWhite91=2.5（#302 第 2 題）；其他預設關。
      expect(DEFAULT_AGENT_TUNING[k]).toBe(k === 'saveTime91' ? 1 : k === 'retroWhite91' ? 2.5 : 0);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
    }
    expect(parseTuningFlag('ironBite91=0.9')).toEqual({ ironBite91: 0.9 });
    expect(parseTuningFlag('saveTime91=5')).toEqual({ saveTime91: 5 });
    expect(parseTuningFlag('retroWhite91=1.5')).toEqual({ retroWhite91: 1.5 });
    expect(() => parseTuningFlag('saveTime91=8')).toThrow();
    expect(() => parseTuningFlag('branch91=2')).toThrow();
  });

  it('hash01 is fixed and in [0, 1)', () => {
    expect(hash01('P3|2|0|P1,P3,P5')).toBe(hash01('P3|2|0|P1,P3,P5'));
    expect(hash01('a')).toBeGreaterThanOrEqual(0);
    expect(hash01('a')).toBeLessThan(1);
  });
});

describe('saveTime91 — R4 after an A1-clean R3 (red two fails, R3 1234 no fail card)', () => {
  it('1234 is publicly certain good; 1234 + one more cannot fail (R4 needs two fail cards)', () => {
    const { obs } = setup(SAVE, { kind: 'team', seat: '6' }, DEFAULT_AGENT_TUNING);
    const pub = buildPublicCertainty(obs);
    expect(['P1', 'P2', 'P3', 'P4'].every((id) => pub.isCertGood(id))).toBe(true);
    expect(certainlyPasses(obs, pub, ['P1', 'P2', 'P3', 'P4', 'P6'])).toBe(true);
    expect(certainlyPasses(obs, pub, ['P1', 'P2', 'P3', 'P6', 'P7'])).toBe(false);
  });

  it('bit 2: the red leader sends 1234 + itself; off = the pipeline team is kept (same object)', () => {
    const { obs, fwd } = setup(SAVE, { kind: 'team', seat: '6' }, T({ saveTime91: 2 }));
    const a = withSeededRandom('r91-red', () => fwd.decide(obs).action);
    expect(a.type === 'team_select' ? [...a.teamIds].sort() : []).toEqual(['P1', 'P2', 'P3', 'P4', 'P6']);
    const pipe = { type: 'team_select' as const, teamIds: ['P6', 'P7', 'P8', 'P1', 'P2'] };
    expect(saveTimeRedLead91(DEFAULT_AGENT_TUNING, obs, pipe)).toBe(pipe);
  });

  it('bit 1: a blue voter approves 1234 + 6; bit 4: the red voters too; off = the vote stays', () => {
    const { obs } = setup([...SAVE, '12346'], { kind: 'vote', seat: '0', team: '12346' }, DEFAULT_AGENT_TUNING);
    expect(saveTimeVote91(T({ saveTime91: 0 }), obs, false, () => true)).toBe(false);
    expect(saveTimeVote91(T({ saveTime91: 1 }), obs, false, () => true)).toBe(true);
    expect(saveTimeVote91(T({ saveTime91: 1 }), obs, false, () => false)).toBe(false);
    const red = setup([...SAVE, '12346'], { kind: 'vote', seat: '7', team: '12346' }, DEFAULT_AGENT_TUNING).obs;
    expect(saveTimeVote91(T({ saveTime91: 1 }), red, false, () => true)).toBe(false);
    expect(saveTimeVote91(T({ saveTime91: 4 }), red, false, () => true)).toBe(true);
  });

  it('bit 1 leaves Merlin alone when he sees a red on the team (INV-M1)', () => {
    const { obs } = setup([...SAVE, '12346'], { kind: 'vote', seat: '1', team: '12346' }, DEFAULT_AGENT_TUNING);
    expect(obs.knownEvils).toContain('P6');
    expect(saveTimeVote91(T({ saveTime91: 1 }), obs, false, () => true)).toBe(false);
  });
});

// Issue #488 B：站長 2026-04-24「R1~R2 是不能有異常票的」；2026-11-04 的分階段解除只放寬到「忠臣用公開資訊；梅林／派西維爾只在同樣公開資訊下的
// 忠臣也會開的範圍內」。5、6 人局梅林看得到全部紅方，第 1 局任何一支沒有紅的隊在他的確定層都「不可能失敗」——他一個人在隊外贊成，等於自己報身分。
describe('saveTime91 — never in R1–R2 (Issue #488: Merlin\'s private certainty must not cast an R1–R2 outer white)', () => {
  const merlin = (over: Partial<PlayerObservation>): PlayerObservation => ({
    myPlayerId: 'P1', myRole: 'merlin', myTeam: 'good', playerCount: 5, allPlayerIds: ['P1', 'P2', 'P3', 'P4', 'P5'],
    knownEvils: ['P4', 'P5'], currentRound: 1, currentLeader: 'P2', failCount: 0, questResults: [], gamePhase: 'team_vote',
    voteHistory: [], questHistory: [], proposedTeam: ['P2', 'P3'], ...over,
  } as PlayerObservation);
  const proposal = (round: number, attempt: number, leader: string, team: string[], approvers: string[]) => ({
    round, attempt, leader, team, approved: approvers.length >= 3,
    votes: Object.fromEntries(['P1', 'P2', 'P3', 'P4', 'P5'].map((id) => [id, approvers.includes(id)])),
  });
  const quest = (round: number, team: string[]) => ({ round, team, result: 'success' as const, failCount: 0 });

  it('5 players, R1, Merlin off a team with no red he sees: his certainty proves it, and the vote still stays a reject', () => {
    const obs = merlin({});
    expect(certainlyPasses(obs, buildCertainty(obs), ['P2', 'P3'])).toBe(true);
    expect(saveTimeVote91(T({ saveTime91: 1 }), obs, false, () => true)).toBe(false);
    for (const fc of [1, 2, 3]) expect(saveTimeVote91(T({ saveTime91: 1 }), merlin({ failCount: fc }), false, () => true)).toBe(false);
    // Bit 4 (red, public certainty; not adopted) is under the same R1–R2 rule.
    expect(saveTimeVote91(T({ saveTime91: 5 }), merlin({ myRole: 'assassin', myTeam: 'evil', knownEvils: ['P5'], myPlayerId: 'P4' }), false, () => true)).toBe(false);
  });

  it('R2 the same; from R3 on the rule is unchanged', () => {
    const r1 = [proposal(1, 1, 'P1', ['P1', 'P2'], ['P1', 'P2', 'P3'])];
    const r2obs = merlin({ currentRound: 2, questResults: ['success'], voteHistory: r1, questHistory: [quest(1, ['P1', 'P2'])], currentLeader: 'P2', proposedTeam: ['P2', 'P3', 'P1'] });
    // (5 players: three blue in all, so a red-free R2 team holds Merlin himself; the R2 exclusion is checked on the call itself.)
    expect(saveTimeVote91(T({ saveTime91: 1 }), r2obs, false, () => true)).toBe(false);
    const r2 = [...r1, proposal(2, 1, 'P2', ['P1', 'P2', 'P3'], ['P1', 'P2', 'P3'])];
    const r3obs = merlin({ currentRound: 3, questResults: ['success', 'success'], voteHistory: r2,
      questHistory: [quest(1, ['P1', 'P2']), quest(2, ['P1', 'P2', 'P3'])], currentLeader: 'P3', proposedTeam: ['P2', 'P3'] });
    expect(certainlyPasses(r3obs, buildCertainty(r3obs), ['P2', 'P3'])).toBe(true);
    expect(saveTimeVote91(T({ saveTime91: 1, rules488: 0 }), r3obs, false, () => true)).toBe(true);
  });

  // `rules488` 位元 1（Issue #488 B 的規則面）：藍方聽牌時，梅林／派西維爾在隊外的「省時間」贊成，要坐在同一個位置的忠臣也證得出來
  // （百科 wiki-207〈三種局勢下，梅林的優先序〉「藍方聽牌：隱藏優先」）。
  it('rules488 bit 1: at blue match point (2:0) Merlin off the team approves only what the loyal of his seat can prove too', () => {
    const r2 = [proposal(1, 1, 'P1', ['P1', 'P2'], ['P1', 'P2', 'P3']), proposal(2, 1, 'P2', ['P1', 'P2', 'P3'], ['P1', 'P2', 'P3'])];
    const r3 = { currentRound: 3, questResults: ['success', 'success'] as ('success' | 'fail')[], voteHistory: r2,
      questHistory: [quest(1, ['P1', 'P2']), quest(2, ['P1', 'P2', 'P3'])], currentLeader: 'P3' };
    const off = merlin({ ...r3, proposedTeam: ['P2', 'P3'] });
    // 他自己的確定層證得出來（兩個紅都看得到）；同座位的忠臣證不出來（兩次成功不能證明誰是好人）。
    expect(certainlyPasses(off, buildCertainty(off), ['P2', 'P3'])).toBe(true);
    expect(certainlyPasses(off, buildCertainty(loyalViewOf(off)), ['P2', 'P3'])).toBe(false);
    expect(saveTimeVote91(T({ saveTime91: 1, rules488: 1 }), off, false, () => true)).toBe(false);
    expect(saveTimeVote91(T({ saveTime91: 1, rules488: 0 }), off, false, () => true)).toBe(true);
    // 在隊上的贊成是正常票：照舊。
    const on = merlin({ ...r3, proposedTeam: ['P1', 'P2'] });
    expect(saveTimeVote91(T({ saveTime91: 1, rules488: 1 }), on, false, () => true)).toBe(true);
    // 殘差層那一邊（`saveTimeKeepsApprove91`）用同一個證明。
    expect(saveTimeKeepsApprove91(T({ saveTime91: 1, rules488: 1 }), off)).toBe(false);
    expect(saveTimeKeepsApprove91(T({ saveTime91: 1, rules488: 0 }), off)).toBe(true);
    expect(saveTimeKeepsApprove91(T({ saveTime91: 1, rules488: 1 }), on)).toBe(true);
    // 反過來：引擎因為位元 1 不投的贊成，殘差層不能改回來（`saveTimeWithheld91`）；位元關著、在隊上、`saveTime91` 關著時不管。
    expect(saveTimeWithheld91(T({ saveTime91: 1, rules488: 1 }), off)).toBe(true);
    expect(saveTimeWithheld91(T({ saveTime91: 1, rules488: 0 }), off)).toBe(false);
    expect(saveTimeWithheld91(T({ saveTime91: 0, rules488: 1 }), off)).toBe(false);
    expect(saveTimeWithheld91(T({ saveTime91: 1, rules488: 1 }), on)).toBe(false);
  });

  it('rules488 bit 16: at 1:1 the same proof is needed only with this bit; bit 1 alone leaves the approve (wiki-38: let a team you know is clean go)', () => {
    const obs = merlin({
      currentRound: 3, questResults: ['fail', 'success'], currentLeader: 'P3', proposedTeam: ['P2', 'P3'],
      voteHistory: [proposal(1, 1, 'P1', ['P1', 'P4'], ['P1', 'P4', 'P5']), proposal(2, 1, 'P2', ['P1', 'P2', 'P3'], ['P1', 'P2', 'P3'])],
      questHistory: [{ round: 1, team: ['P1', 'P4'], result: 'fail', failCount: 1 }, quest(2, ['P1', 'P2', 'P3'])],
    });
    expect(certainlyPasses(obs, buildCertainty(obs), ['P2', 'P3'])).toBe(true);
    expect(certainlyPasses(obs, buildCertainty(loyalViewOf(obs)), ['P2', 'P3'])).toBe(false);
    for (const [rules488, approve] of [[0, true], [1, true], [15, true], [16, false], [17, false]] as const) {
      expect(saveTimeVote91(T({ saveTime91: 1, rules488 }), obs, false, () => true), `rules488=${rules488}`).toBe(approve);
      expect(saveTimeKeepsApprove91(T({ saveTime91: 1, rules488 }), obs), `rules488=${rules488}`).toBe(approve);
      expect(saveTimeWithheld91(T({ saveTime91: 1, rules488 }), obs), `rules488=${rules488}`).toBe(!approve);
    }
  });

  // 紅方已經兩勝：再輸一局就結束，任務比隱藏重要（百科 wiki-207「紅方聽牌：任務 > 隱藏」）——梅林照舊用自己的確定層擋衝刺。
  it('rules488 bits 1 + 16: at red match point (0:2) Merlin still approves the clean team only he can prove', () => {
    const lost = (round: number, team: string[]) => ({ round, team, result: 'fail' as const, failCount: 1 });
    const obs = merlin({
      currentRound: 3, questResults: ['fail', 'fail'], currentLeader: 'P3', proposedTeam: ['P2', 'P3'],
      voteHistory: [proposal(1, 1, 'P1', ['P1', 'P4'], ['P1', 'P4', 'P5']), proposal(2, 1, 'P2', ['P1', 'P2', 'P5'], ['P1', 'P2', 'P5'])],
      questHistory: [lost(1, ['P1', 'P4']), lost(2, ['P1', 'P2', 'P5'])],
    });
    expect(certainlyPasses(obs, buildCertainty(obs), ['P2', 'P3'])).toBe(true);
    expect(certainlyPasses(obs, buildCertainty(loyalViewOf(obs)), ['P2', 'P3'])).toBe(false);
    expect(saveTimeVote91(T({ saveTime91: 1, rules488: 17 }), obs, false, () => true)).toBe(true);
    expect(saveTimeKeepsApprove91(T({ saveTime91: 1, rules488: 17 }), obs)).toBe(true);
    expect(saveTimeWithheld91(T({ saveTime91: 1, rules488: 17 }), obs)).toBe(false);
  });

  it('rules488 bit 1: a proof the loyal of the seat also has still approves — Percival off 1234 + 6 at R4 (public A1)', () => {
    const { obs } = setup([...SAVE, '12346'], { kind: 'vote', seat: '5', team: '12346' }, DEFAULT_AGENT_TUNING);
    expect(obs.myRole).toBe('percival');
    expect((obs.proposedTeam ?? []).includes(obs.myPlayerId)).toBe(false);
    expect(certainlyPasses(obs, buildCertainty(loyalViewOf(obs)), obs.proposedTeam ?? [])).toBe(true);
    expect(saveTimeVote91(T({ saveTime91: 1, rules488: 1 }), obs, false, () => true)).toBe(true);
    // 忠臣不受這個位元影響。
    const loyal = setup([...SAVE, '12346'], { kind: 'vote', seat: '0', team: '12346' }, DEFAULT_AGENT_TUNING).obs;
    expect(loyal.myRole).toBe('loyal');
    expect(saveTimeVote91(T({ saveTime91: 1, rules488: 1 }), loyal, false, () => true)).toBe(true);
  });

  // 拇指也是私人資訊。10 人局 2:1、第 4 局：2345 出過三張失敗，0 家派西維爾持湖湖到 5 家（他的一根拇指）是藍的，另一根 6 家就是莫甘娜，
  // 四個紅全找到了（2、3、4、6），15789 全好。同一座位的忠臣也湖到 5 家是藍的，但外面那一個紅是誰他不知道，證不出來。
  it('rules488 bit 1: a proof that needs Percival\'s thumbs does not count off the team; on the team it does', () => {
    const at = (team: string): PlayerObservation => observationOf(buildScenario({ id: 'r488p', cls: 'x', title: 'x', source: 'x', roles: '263405',
      record: ['178 2+ 3+ 9+', 'ooo', '2345 1+ 6+', 'oxxx', '0>5 o', '1789 2+ 3+', 'oooo', '5>7 o'], ask: { kind: 'vote', seat: '0', team }, expect: [] } as ScenarioFixture));
    for (const [team, approves] of [['15789', false], ['15780', true]] as const) {
      const obs = at(team);
      expect(obs.myRole).toBe('percival');
      expect(certainlyPasses(obs, buildCertainty(obs), obs.proposedTeam ?? [])).toBe(true);
      expect(certainlyPasses(obs, buildCertainty(loyalViewOf(obs)), obs.proposedTeam ?? [])).toBe(false);
      expect(saveTimeVote91(T({ saveTime91: 1, rules488: 0 }), obs, false, () => true)).toBe(true);
      expect(saveTimeVote91(T({ saveTime91: 1, rules488: 1 }), obs, false, () => true)).toBe(approves);
      expect(saveTimeKeepsApprove91(T({ saveTime91: 1, rules488: 1 }), obs)).toBe(approves);
      expect(saveTimeWithheld91(T({ saveTime91: 1, rules488: 1 }), obs)).toBe(!approves);
    }
  });

  // 正式路徑（`HeuristicAgent.act()`）：1 家梅林（4、5 家是紅）在隊外，3 家派 23，只有他證得出這一隊不可能失敗。第 1 局前四隊沒過、第 5 次強制（五人局的常態）。
  it('HeuristicAgent.act, rules488: 2:0 → bit 1 rejects; 1:1 → only bit 16 rejects; 0:2 → always approves; a team the loyal flow approves too is still approved', () => {
    const R1 = [proposal(1, 1, 'P1', ['P1', 'P3'], ['P1', 'P3']), proposal(1, 2, 'P2', ['P2', 'P4'], ['P2', 'P4']), proposal(1, 3, 'P3', ['P2', 'P3'], ['P2', 'P3']),
      proposal(1, 4, 'P4', ['P2', 'P4'], ['P2', 'P4']), proposal(1, 5, 'P5', ['P2', 'P5'], ['P1', 'P2', 'P3', 'P4', 'P5'])];
    const at = (fails: [number, number], second: string[], third: string[]): PlayerObservation => merlin({
      currentRound: 3, currentLeader: 'P3', failCount: 1, questResults: fails.map((n) => (n > 0 ? 'fail' : 'success')),
      voteHistory: [...R1, proposal(2, 1, 'P1', second, second), proposal(3, 1, 'P2', third, third)],
      questHistory: [['P2', 'P5'], second].map((team, i) => ({ round: i + 1, team, result: fails[i] > 0 ? 'fail' : 'success', failCount: fails[i] })),
    });
    const vote = (obs: PlayerObservation, rules488: number, over: Partial<AgentTuning> = {}): boolean | null => {
      expect(certainlyPasses(obs, buildCertainty(obs), ['P2', 'P3'])).toBe(true);
      expect(certainlyPasses(obs, buildCertainty(loyalViewOf(obs)), ['P2', 'P3'])).toBe(false);
      const agent = new HeuristicAgent('P1', undefined, undefined, T({ rules488, ...over }));
      agent.onGameStart(merlin({ gamePhase: 'team_select', proposedTeam: [] }));
      const a = withSeededRandom('488-act', () => agent.act(obs));
      return a.type === 'team_vote' ? a.vote : null;
    };
    const votes = (obs: PlayerObservation, over: Partial<AgentTuning> = {}): (boolean | null)[] => [0, 1, 16, 17].map((r) => vote(obs, r, over));
    expect(votes(at([0, 0], ['P1', 'P2', 'P5'], ['P2', 'P5']))).toEqual([true, false, true, false]);
    expect(votes(at([0, 1], ['P1', 'P2', 'P5'], ['P2', 'P5']))).toEqual([true, true, false, false]);
    expect(votes(at([1, 1], ['P1', 'P2', 'P4'], ['P1', 'P2']))).toEqual([true, true, true, true]);
    // 1 家派 12、2 家派 123 都成功：同座位的忠臣流程自己就會贊成 23（公開資訊夠用），不是靠看得到的紅，照舊贊成。
    const trustedTail = merlin({ currentRound: 3, currentLeader: 'P3', questResults: ['success', 'success'], questHistory: [quest(1, ['P1', 'P2']), quest(2, ['P1', 'P2', 'P3'])],
      voteHistory: [proposal(1, 1, 'P1', ['P1', 'P2'], ['P1', 'P2', 'P3']), proposal(2, 1, 'P2', ['P1', 'P2', 'P3'], ['P1', 'P2', 'P3'])] });
    expect(votes(trustedTail, { tailFirstVote: 0 })).toEqual([true, true, true, true]);
    // 預設的 `tailFirstVote`（#678）：尾家 2 家可信、派得出更可靠的隊，同座位的忠臣改投外黑（保尾），所以位元 1 也不讓梅林贊成。
    expect(votes(trustedTail)).toEqual([true, false, true, false]);
    // 換成尾家 5 家可疑（4 家派 23、5 家派 123 都成功，3-1 1 家派 12 沒過，2 家派 23）：忠臣會外白洗尾，梅林照舊贊成。
    expect(votes(merlin({ currentRound: 3, currentLeader: 'P2', failCount: 1, questResults: ['success', 'success'], questHistory: [quest(1, ['P2', 'P3']), quest(2, ['P1', 'P2', 'P3'])],
      voteHistory: [...R1.slice(0, 3), proposal(1, 4, 'P4', ['P2', 'P3'], ['P2', 'P3', 'P4']), proposal(2, 1, 'P5', ['P1', 'P2', 'P3'], ['P1', 'P2', 'P3', 'P5']), proposal(3, 1, 'P1', ['P1', 'P2'], ['P1', 'P2'])] }))).toEqual([true, true, true, true]);
  });

  // 同一條規則不分人數：10 人局第 4 局要兩張失敗，梅林看得到三個紅，隊上沒有他看得到的紅就「不可能失敗」。2:1（藍方聽牌），9 家梅林在隊外，6 家派 36780。
  it('HeuristicAgent.act, 10 players, 2:1 before the two-fail R4: bit 1 rejects, off approves', () => {
    const obs = observationOf(buildScenario({ id: 'r488', cls: 'x', title: 'x', source: 'x', roles: '145209',
      record: ['178', '237', '380', '247', '567', 'xoo', '1678 6-', '3780', '3780', '3789', '3780', 'oooo', '0>7 o', '1378', '2780', '3780 6+ 9+', 'oooo', '7>3 o', '13478 7- 3- 8-', '13570 0- 7- 3-'],
      ask: { kind: 'vote', seat: '9', team: '36780' }, expect: [] } as ScenarioFixture));
    const team = obs.proposedTeam ?? [];
    expect(obs.myRole).toBe('merlin');
    expect(certainlyPasses(obs, buildCertainty(obs), team)).toBe(true);
    expect(certainlyPasses(obs, buildCertainty(loyalViewOf(obs)), team)).toBe(false);
    // 2026-12-24 `evidenceOnce`（#678）開著時，同座位的忠臣自己就會贊成這一隊（下面最後一行）；位元 1 照原本的讀法驗。
    const vote = (rules488: number, evidenceOnce = 0): boolean | null => {
      const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, T({ rules488, evidenceOnce }));
      agent.onGameStart({ ...obs, gamePhase: 'team_select', currentRound: 1, failCount: 0, proposedTeam: [], voteHistory: [], questHistory: [], questResults: [] });
      const a = withSeededRandom('488-act', () => agent.act(obs));
      return a.type === 'team_vote' ? a.vote : null;
    };
    expect([0, 1, 14, 15].map((r) => vote(r))).toEqual([true, false, true, false]);
    const loyal = new HeuristicAgent(obs.myPlayerId, undefined, undefined, T({}));
    expect(withSeededRandom('488-act', () => loyal.act(loyalViewOf(obs)))).toEqual({ type: 'team_vote', vote: true });
    expect(vote(15, T({}).evidenceOnce)).toBe(true);
  });

  it('ForwardAgent: the 5-player Merlin rejects an R1 team he is not on (was: approve, "this team cannot fail")', () => {
    const obs = merlin({});
    const base = new HeuristicAgent('P1', undefined, undefined, DEFAULT_AGENT_TUNING);
    base.onGameStart(merlin({ gamePhase: 'team_select', proposedTeam: [] }));
    const d = withSeededRandom('488-b', () => new ForwardAgent('P1', base).decide(obs));
    expect(d.action).toEqual({ type: 'team_vote', vote: false });
    expect(d.reasoningTrace.summary).not.toContain('save time');
  });
});

describe('saveTime91 on the AI knight path (residual layer)', () => {
  it('a residual layer that always rejects cannot turn the engine\'s approve of a team that cannot fail into a reject (bit 1 on); off = it can', () => {
    const { obs } = setup([...SAVE, '12346'], { kind: 'vote', seat: '0', team: '12346' }, DEFAULT_AGENT_TUNING);
    const REJECT: ResidualWeights = { version: 1, vote: { loyal_off: { bias: -20 } } } as ResidualWeights;
    const offT = T({ saveTime91: 0, styleNearEqual: 0 });
    expect(residualBlueVote(new ResidualPolicy(REJECT, offT), offT, obs, true)).toBe(false);
    const on = T({ saveTime91: 1, styleNearEqual: 0 });
    expect(residualBlueVote(new ResidualPolicy(REJECT, on), on, obs, true)).toBe(true);
  });
});

describe('ironBite91 / branch91', () => {
  // R1 成功（123），第 2 局：前面兩個提議都派同一邊。
  const REC = ['123', '234', '345', '456', '123', 'ooo', '1238', '1238'];
  it('off: the same action object; on: a team of at most the margin worse that overlaps less with this round', () => {
    const { obs, fwd } = setup(REC, { kind: 'team', seat: '8' }, DEFAULT_AGENT_TUNING);
    const a = withSeededRandom('r91-b', () => fwd.decide(obs).action);
    expect(nearTieTeam91(DEFAULT_AGENT_TUNING, obs, a, () => true)).toBe(a);
    const loyal8 = { ...obs, myRole: 'loyal' as const, knownEvils: [], seatTeam: 'good' as const, myTeam: 'good' as const };
    const pipe = { type: 'team_select' as const, teamIds: ['P8', 'P1', 'P2', 'P3'] };
    const b = nearTieTeam91(T({ branch91: 0.5 }), loyal8, pipe, () => true);
    // 照派成功的隊（123 + 自己）不動：那是 (f) 的事。
    expect(b).toBe(pipe);
    const other = { type: 'team_select' as const, teamIds: ['P8', 'P1', 'P2', 'P4'] };
    const c = nearTieTeam91(T({ branch91: 0.01 }), loyal8, other, () => true);
    expect(c).not.toBe(other);
    const ov = (t: readonly string[]): number => t.filter((id) => ['P1', 'P2', 'P3', 'P8'].includes(id)).length;
    expect(c.type === 'team_select' ? ov(c.teamIds) : 9).toBeLessThan(ov(other.teamIds));
  });
});

describe('loyalReuse91 / retroWhite91 / winWhiten91', () => {
  it('loyalReuse91: loyal only, ρ = 0 never, ρ = 1 always', () => {
    const { obs } = setup(SAVE, { kind: 'team', seat: '6' }, DEFAULT_AGENT_TUNING);
    const loyal = { ...obs, myPlayerId: 'P2', myRole: 'loyal' as const, myTeam: 'good' as const, seatTeam: 'good' as const, knownEvils: [] };
    expect(loyalReuseSkip91(DEFAULT_AGENT_TUNING, loyal)).toBe(false);
    expect(loyalReuseSkip91(T({ loyalReuse91: 1 }), loyal)).toBe(true);
    expect(loyalReuseSkip91(T({ loyalReuse91: 1 }), { ...loyal, myRole: 'percival' as const })).toBe(false);
  });

  it('retroWhite91: an off-team approver of a successful R3 mission reads less red, a rejecter more red', () => {
    // 第 3 局 1234 出任務：5、0 隊外贊成（過半），6–9 反對；零張失敗。
    const rec = ['123', '234', '345', '456', '567', 'oox', '6789', '7890', '1890', '1290', '5678', 'ooxx', '1234 5+ 0+', 'oooo'];
    const { obs } = setup(rec, { kind: 'team', seat: '2' }, DEFAULT_AGENT_TUNING);
    const loyal = { ...obs, myPlayerId: 'P2', myRole: 'loyal' as const, myTeam: 'good' as const, seatTeam: 'good' as const, knownEvils: [], knownWizards: undefined };
    const b0 = bayesRedShare(loyal, bayesOptionsOf(T({ retroWhite91: 0 })));
    const b1 = bayesRedShare(loyal, bayesOptionsOf(T({ retroWhite91: 1 })));
    expect(b1.get('P5')!).toBeLessThan(b0.get('P5')!);
    expect(b1.get('P7')!).toBeGreaterThan(b0.get('P7')!);
  });

  it('winWhiten91: Percival, both thumbs on a successful team → the other teammates read redder', () => {
    // 派西 5（拇指 1、7）；第 1 局 1 7 3 成功。
    const rec = ['137 2+ 4+ 0+', 'ooo'];
    const { obs } = setup(rec, { kind: 'team', seat: '2' }, DEFAULT_AGENT_TUNING);
    const perc = { ...obs, myPlayerId: 'P5', myRole: 'percival' as const, myTeam: 'good' as const, seatTeam: 'good' as const, knownEvils: [], knownWizards: ['P1', 'P7'] };
    expect(buildCertainty(perc).minReds(['P1', 'P3', 'P7'], 'L1*')).toBeGreaterThanOrEqual(1);
    const w0 = bayesRedShare(perc, bayesOptionsOf(DEFAULT_AGENT_TUNING));
    const w1 = bayesRedShare(perc, bayesOptionsOf(T({ winWhiten91: 1 })));
    expect(Math.abs(w1.get('P3')! - w0.get('P3')!)).toBeGreaterThan(1e-6);
  });
});
