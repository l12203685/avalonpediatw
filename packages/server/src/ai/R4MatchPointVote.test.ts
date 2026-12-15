/**
 * 紅方兩勝的第 4 局好人的票（`r4MatchPoint` 位元 2，R4MatchPointVote.ts；百科〈聽牌與決勝局〉wiki-207 一、投票；#600 第 1、8 點）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from './AgentTuning';
import { bayesOptionsOf, bayesTeamRedsBelow } from './belief/BayesBelief';
import { bayesVoteCriteria } from './BlueRound33';
import { MP207, mpOnTeamVote207, mpOuterWhite207, mpTailRead207, mpTrustedAheadSafe207 } from './R4MatchPointVote';
import type { PlayerObservation } from './types';
import { merlinOwnViewReject } from './forward/ForwardAgent';

const IDS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'];
const sv = (r: number, a: number, leader: string, team: string[], approved = false) => ({
  round: r, attempt: a, leader, team, approved, votes: Object.fromEntries(IDS.map((id) => [id, team.includes(id)])),
});

/** 紅藍紅進第 4 局（1:2）：R1 5 6 7 失敗、R2 10 8 9 2 成功、R3 3 1 4 6 失敗（各一張失敗）。3家是忠臣。 */
function r4mp(over: Partial<PlayerObservation>): PlayerObservation {
  return {
    myPlayerId: 's3', myRole: 'loyal', myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 4, currentLeader: 's4', gamePhase: 'team_vote', failCount: 0, questResults: ['fail', 'success', 'fail'],
    questHistory: [
      { round: 1, team: ['s5', 's6', 's7'], result: 'fail', failCount: 1 },
      { round: 2, team: ['s10', 's8', 's9', 's2'], result: 'success', failCount: 0 },
      { round: 3, team: ['s3', 's1', 's4', 's6'], result: 'fail', failCount: 1 },
    ],
    voteHistory: [
      sv(1, 1, 's1', ['s1', 's2', 's3']), sv(1, 2, 's2', ['s2', 's3', 's9']), sv(1, 3, 's3', ['s3', 's4', 's2']), sv(1, 4, 's4', ['s4', 's8', 's10']),
      { ...sv(1, 5, 's5', ['s5', 's6', 's7'], true), votes: {} },
      sv(2, 1, 's6', ['s6', 's5', 's7', 's2']), sv(2, 2, 's7', ['s7', 's6', 's5', 's2']), sv(2, 3, 's8', ['s8', 's9', 's10', 's4']), sv(2, 4, 's9', ['s9', 's2', 's5', 's6']),
      { ...sv(2, 5, 's10', ['s10', 's8', 's9', 's2'], true), votes: {} },
      { ...sv(3, 5, 's5', ['s3', 's1', 's4', 's6'], true), votes: {} },
    ],
    lakeHistory: [], myLakeResults: [], proposedTeam: ['s4', 's3', 's1', 's6', 's7'],
    ...over,
  } as unknown as PlayerObservation;
}

const OPTS = bayesOptionsOf(DEFAULT_AGENT_TUNING);

describe('紅方兩勝的第 4 局：在隊上先看尾家（wiki-207 一、投票）', () => {
  it('自己是尾家（鐵好）：自己派得出更不可能兩紅同車的隊 → 內黑防守；這隊已經夠乾淨 → 贊成', () => {
    // 尾家 = 第 5 次提議的隊長（failCount 0：隊長往後數 4 位）。3家是尾家：隊長 9家。
    const o = r4mp({ currentLeader: 's9' });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s3');
    expect(t.tailRed).toBe(0);
    // 隊上「不到兩個紅」比自己派的少 MP207.tailMargin 以上、又還沒到「有嫌疑」：內黑防守（尾派為鐵好）。
    expect(t.tailSafe).toBeGreaterThan(1 - MP207.innerBlack + MP207.tailMargin + 0.01);
    expect(mpOnTeamVote207(o, o.proposedTeam, 1 - (t.tailSafe - MP207.tailMargin - 0.01), OPTS)).toEqual({ vote: false, why: 'tail' });
    // 跟自己派的差不多乾淨：贊成。
    expect(mpOnTeamVote207(o, o.proposedTeam, Math.max(0, 1 - t.tailSafe), OPTS)).toEqual({ vote: true, why: 'clear' });
  });

  it('隊上有嫌疑 → 內黑；尾家很可能是紅、前面又沒有可靠的隊長 → 不內黑（否決只會推給尾家）', () => {
    // 4-4（failCount 3）：下一個就是尾家 6家（兩次失敗都在隊上）。
    const o = r4mp({ currentLeader: 's5', failCount: 3 });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s6');
    expect(t.tailRed).toBeGreaterThanOrEqual(0.5);
    // 紅方尾家會放進兩個紅：他派的隊不到兩紅的機率最多是他是藍的機率（審查 #603）。
    expect(t.tailSafe).toBeLessThanOrEqual(1 - t.tailRed + 1e-9);
    expect(mpTrustedAheadSafe207(o, 5, OPTS)).toBe(0);
    expect(mpOnTeamVote207(o, o.proposedTeam, 0.45, OPTS)).toEqual({ vote: true, why: 'tailRed' });
    // 隊上已經很可能兩紅同車（≥ tailRedCap）、或一定兩紅同車：照樣內黑。
    expect(mpOnTeamVote207(o, o.proposedTeam, MP207.tailRedCap, OPTS)).toEqual({ vote: false, why: 'suspect' });
    expect(mpOnTeamVote207(o, o.proposedTeam, 1, OPTS)).toEqual({ vote: false, why: 'suspect' });
  });

  it('尾家很可能是紅，但自己就是下一任隊長、派得出明顯更乾淨的隊 → 照樣內黑（否決是交給自己，不是交給尾家）', () => {
    // 4-1：隊長 2家，下一任 3家（自己），尾家 6家。
    const o = r4mp({ currentLeader: 's2' });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s6');
    expect(t.tailRed).toBeGreaterThanOrEqual(0.5);
    expect(mpTrustedAheadSafe207(o, 5, OPTS)).toBeGreaterThanOrEqual(1 - 0.45 + MP207.tailMargin);
    expect(mpOnTeamVote207(o, o.proposedTeam, 0.45, OPTS)).toEqual({ vote: false, why: 'suspect' });
  });

  it('梅林在隊上：忠臣視角「交給可信的尾家」的內黑，只有在梅林看得到尾家是紅時才改用自己的視角（審查 #603）', () => {
    const o = r4mp({ currentLeader: 's2', myRole: 'merlin' });
    expect(merlinOwnViewReject('mpTail', { ...o, knownEvils: ['s6'] })).toBe(true);
    expect(merlinOwnViewReject('mpTail', { ...o, knownEvils: ['s5'] })).toBe(false);
    expect(merlinOwnViewReject('bad', o)).toBe(true);
    expect(merlinOwnViewReject('mp', { ...o, knownEvils: ['s6'] })).toBe(false);
  });

  it('強制局（沒有尾家）不適用', () => {
    expect(mpOnTeamVote207(r4mp({ failCount: 4 }), ['s4', 's3', 's1', 's6', 's7'], 0.5, OPTS)).toBeNull();
  });

  it('覆盤：派 4 3 1 10 9——1、4家都坐過第 3 局失敗的隊、還可疑，3家自己是尾家 → 內黑防守；尾家換成 6家（兩次失敗都在隊上）→ 贊成', () => {
    const team = ['s4', 's3', 's1', 's10', 's9'];
    // 9家當隊長：往後數 4 位是 3家（自己）。舊的位元 2 只看 P(兩紅同車) ≥ 0.7，這裡會贊成。
    expect(bayesVoteCriteria(DEFAULT_AGENT_TUNING, r4mp({ currentLeader: 's9', proposedTeam: team }))).toEqual({ vote: false, reason: 'mpTail' });
    // 2家當隊長：尾家是 6家（很可能是紅）。否決只會把局面推給他。
    expect(bayesVoteCriteria(DEFAULT_AGENT_TUNING, r4mp({ currentLeader: 's2', proposedTeam: team }))).toEqual({ vote: true, reason: 'mp' });
  });

  it('預設（r4MatchPoint 3）的 bayesVoteCriteria 在隊上走這條：理由是 mp／mpTail／mpTailRed，票跟 mpOnTeamVote207 一致', () => {
    for (const [leader, team] of ['s9', 's2', 's4', 's5', 's6'].flatMap((l) => [['s4', 's3', 's1', 's6', 's7'], ['s4', 's3', 's1', 's10', 's9'], ['s4', 's3', 's2', 's8', 's1']].map((t) => [l, t] as const))) {
      const o = r4mp({ currentLeader: leader, proposedTeam: [...team] });
      const v = bayesVoteCriteria(DEFAULT_AGENT_TUNING, o)!;
      expect(['mp', 'mpTail', 'mpTailRed', 'provFail']).toContain(v.reason);
      if (v.reason === 'provFail') continue;
      const below = bayesTeamRedsBelow(o, o.proposedTeam, 2, OPTS)!;
      const w = mpOnTeamVote207(o, o.proposedTeam, 1 - below, OPTS)!;
      expect(v.vote, `${leader} ${team}`).toBe(w.vote);
      expect(v.reason).toBe(w.why === 'tail' ? 'mpTail' : w.why === 'tailRed' ? 'mpTailRed' : 'mp');
    }
  });

  it('不在隊上、自己是尾家而且派得出明顯更乾淨的隊 → 不外白（wiki-207：後面的隊長可信時把任務留給他）；尾家是紅 → 外白', () => {
    // 3家驗過 2、10、8 是好人；隊長 9家，3家是尾家，派 9 10 8 2 7（3家不在隊上）。
    const lk = [{ round: 2, targetId: 's2', result: 'good' as const }, { round: 3, targetId: 's10', result: 'good' as const }, { round: 3, targetId: 's8', result: 'good' as const }];
    const team = ['s9', 's10', 's8', 's2', 's7'];
    const o = r4mp({ currentLeader: 's9', proposedTeam: team, myLakeResults: lk });
    const p2 = bayesTeamRedsBelow(o, team, 2, OPTS)!;
    expect(p2).toBeGreaterThanOrEqual(MP207.outerWhite);
    expect(mpTrustedAheadSafe207(o, 5, OPTS)).toBeGreaterThanOrEqual(p2 + MP207.tailMargin);
    expect(mpOuterWhite207(o, team, p2, OPTS)).toBe(false);
    expect(bayesVoteCriteria(DEFAULT_AGENT_TUNING, o)).not.toEqual({ vote: true, reason: 'mp' });
    // 4-4（下一個就是尾家 6家，很可能是紅）：同一隊外白。
    const r = r4mp({ currentLeader: 's5', failCount: 3, proposedTeam: team, myLakeResults: lk });
    expect(mpOuterWhite207(r, team, bayesTeamRedsBelow(r, team, 2, OPTS)!, OPTS)).toBe(true);
    expect(bayesVoteCriteria(DEFAULT_AGENT_TUNING, r)).toEqual({ vote: true, reason: 'mp' });
  });

  it('不在隊上：P(隊上不到兩個紅) ≥ MP207.outerWhite 就外白（五人隊只要一顆外白），沒過不在這裡反對', () => {
    const o = r4mp({ myPlayerId: 's8', proposedTeam: ['s4', 's3', 's1', 's10', 's9'] });
    const p2 = bayesTeamRedsBelow(o, o.proposedTeam, 2, OPTS)!;
    const v = bayesVoteCriteria(DEFAULT_AGENT_TUNING, o);
    if (p2 !== null && mpOuterWhite207(o, o.proposedTeam, p2, OPTS)) expect(v).toEqual({ vote: true, reason: 'mp' });
    else expect(v?.reason).not.toBe('mp');
  });
});
