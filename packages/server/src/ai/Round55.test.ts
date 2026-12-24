/**
 * 第 55 回合（站長 2026-11-19「第二局的任務結果資訊 跟第一局任務結果資訊要合起來看」）：照派最近一次乾淨成功任務隊的提議以權重 1 − d 讀
 * （2026-12-24 起：`evidenceOnce` 位元 1，同一個核心只算一份）。驗收案例：網站回報的那一局（第 54 回合），忠臣 1 家在 3-1。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from './AgentTuning';
import { bayesOptionsOf, bayesRedShare, bayesTeamClean } from './belief/BayesBelief';
import { buildReplayObservation } from './benchmark/replayObservation';
import type { ReplayGame, ReplayProposal } from './benchmark/sheetsReplay';
import type { PlayerObservation } from './types';

// Round 56b: the reported-game numbers were pinned before the leader-viewpoint reading (V3P) became the default (2026-11-20).
// 2026-12-11: also without loyalFlowView (the loyal-view layer that became the default later).
const PRE_V3P = { ...DEFAULT_AGENT_TUNING, viewpoint53: 0, viewpointPow53: 0, loyalFlowView: 0 };

function reportedGame(): ReplayGame {
  const rounds = [
    [[1, 2, 3], [2, 6, 8], [3, 9, 10], [4, 1, 6], [4, 5, 7]],
    [[4, 5, 6, 7], [4, 5, 7, 1], [4, 5, 7, 8], [4, 5, 7, 9], [4, 5, 7, 10]],
    [[4, 5, 7, 1]],
  ];
  const went = new Set([4, 9]);
  const proposals: ReplayProposal[] = [];
  let g = 0;
  rounds.forEach((rp, ri) => rp.forEach((t, ai) => {
    const votes = Array.from({ length: 10 }, (_, k) => t.includes(k + 1));
    proposals.push({ round: ri + 1, attempt: ai + 1, globalIndex: g, leaderSeat: (g % 10) + 1, teamSeats: t, plusSeats: [], minusSeats: [], votes,
      approveCount: votes.filter(Boolean).length, forced: ai === 4, wentOnMission: went.has(g), votesReliable: ai < 4 });
    g++;
  }));
  return {
    id: 'R55', playerCount: 10, names: Array(10).fill(''), proposals,
    seatRoles: ['loyal', 'merlin', 'assassin', 'loyal', 'morgana', 'loyal', 'mordred', 'oberon', 'loyal', 'percival'],
    quests: [{ round: 1, teamSeats: [4, 5, 7], successCount: 3, failCount: 0, failed: false }, { round: 2, teamSeats: [4, 5, 7, 10], successCount: 3, failCount: 1, failed: true }],
    lakes: [{ round: 2, holderSeat: 10, targetSeat: 4, claim: 'good' }], lakeChainValid: true, winner: 'evil',
  } as unknown as ReplayGame;
}

const loyal1 = (): PlayerObservation => {
  const o = buildReplayObservation(reportedGame(), 1, { kind: 'team_select', proposal: 10 });
  return { ...o, seatTeam: o.myTeam };
};
const pCoreRedOpts = (o: Partial<typeof DEFAULT_AGENT_TUNING>): number => 1 - (bayesTeamClean(loyal1(), ['P4', 'P5', 'P7'], bayesOptionsOf({ ...PRE_V3P, ...o })) ?? 0);

describe('照派只算一份（evidenceOnce 位元 1）', () => {
  it('回報的那一局：同一個成功隊被照派四次又失敗，打折後 457 沒有原本讀的那麼乾淨', () => {
    expect(pCoreRedOpts({ evidenceOnce: 1 })).toBeGreaterThan(pCoreRedOpts({ evidenceOnce: 0 }) + 0.02);
  });
  it('紅方座位不變（只給藍方座位）', () => {
    const o = buildReplayObservation(reportedGame(), 3, { kind: 'team_select', proposal: 10 });
    const red = { ...o, seatTeam: o.myTeam } as PlayerObservation;
    const a = bayesRedShare(red, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, evidenceOnce: 0 }));
    const b = bayesRedShare(red, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING }));
    expect([...b.entries()]).toEqual([...a.entries()]);
  });
});
