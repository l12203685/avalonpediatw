/**
 * 紅方兩勝的第 4 局好人的票（`r4MatchPoint` 位元 2，R4MatchPointVote.ts；百科〈聽牌與決勝局〉wiki-207 一、投票；#600 第 1、8 點）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from './AgentTuning';
import { bayesOptionsOf, bayesTeamRedsBelow } from './belief/BayesBelief';
import { bayesVoteCriteria } from './BlueRound33';
import { MP207, mpOnTeamVote207, mpTailRead207 } from './R4MatchPointVote';
import type { PlayerObservation } from './types';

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

  it('隊上有嫌疑（P(兩紅同車) 過門檻）→ 內黑；尾家很可能是紅、這隊又不比他會派的隊危險 → 不內黑（否決只會推給尾家）', () => {
    // 尾家 6家（兩次失敗都在隊上）：隊長 2家。
    const o = r4mp({ currentLeader: 's2' });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s6');
    expect(t.tailRed).toBeGreaterThanOrEqual(0.5);
    const atBar = MP207.innerBlack;
    const v = mpOnTeamVote207(o, o.proposedTeam, atBar, OPTS)!;
    expect(v.vote).toBe(1 - atBar >= t.tailSafe);
    expect(v.why).toBe(1 - atBar >= t.tailSafe ? 'tailRed' : 'suspect');
    // 一定兩紅同車：照樣內黑。
    expect(mpOnTeamVote207(o, o.proposedTeam, 1, OPTS)).toEqual({ vote: false, why: 'suspect' });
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

  it('不在隊上：P(隊上不到兩個紅) ≥ MP207.outerWhite 就外白（五人隊只要一顆外白），沒過不在這裡反對', () => {
    const o = r4mp({ myPlayerId: 's8', proposedTeam: ['s4', 's3', 's1', 's10', 's9'] });
    const p2 = bayesTeamRedsBelow(o, o.proposedTeam, 2, OPTS)!;
    const v = bayesVoteCriteria(DEFAULT_AGENT_TUNING, o);
    if (p2 >= MP207.outerWhite) expect(v).toEqual({ vote: true, reason: 'mp' });
    else expect(v?.reason).not.toBe('mp');
  });
});
