/**
 * 優化迴圈第 32 回合・藍方（Edward 2026-11-05 新方向）：
 * - 忠臣／派西 `goodOnTeamSuspect`：在隊上的內黑要指得出是誰。
 */
import { describe, expect, it } from 'vitest';
import type { PlayerObservation } from './types';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { onTeamSuspectKeeps } from './BlueRound32';
import { goodCleanVoteReject, goodKeyVoteReject } from './GoodCleanVote';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const asObs = (o: object) => o as unknown as PlayerObservation;

describe('round 32 tuning fields', () => {
  it('off in the legacy table; flags parse and describe', () => {
    expect(LEGACY_AGENT_TUNING.goodOnTeamSuspect).toBe(0);
    expect(LEGACY_AGENT_TUNING.goodOnTeamSuspectKey).toBe(0);
    expect(DEFAULT_AGENT_TUNING.goodOnTeamSuspectKey).toBe(0);
    expect(parseTuningFlag('goodOnTeamSuspectKey=0.9')).toEqual({ goodOnTeamSuspectKey: 0.9 });
    expect(parseTuningFlag('goodOnTeamSuspect')).toEqual({ goodOnTeamSuspect: 0.8 });
    expect(parseTuningFlag('goodOnTeamSuspect=0.7')).toEqual({ goodOnTeamSuspect: 0.7 });
    expect(() => parseTuningFlag('goodOnTeamSuspect=2')).toThrow();
    expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, goodOnTeamSuspect: 0.8 })).toBe('goodOnTeamSuspect=0.8');
  });
});

describe('goodOnTeamSuspect (round 32, loyal / Percival on-team votes)', () => {
  // R3 attempt 1: R1 P1 P2 P3 succeeded, R2 P4 P5 P6 P7 failed with one fail card. P1 proposes P1 P2 P4 P8; P2 (loyal) votes.
  const vote = (me = 'P2', team = ['P1', 'P2', 'P4', 'P8']) => asObs({
    myPlayerId: me, myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 3, currentLeader: 'P1', failCount: 0, questResults: ['success', 'fail'], gamePhase: 'team_vote',
    questHistory: [
      { round: 1, team: ['P1', 'P2', 'P3'], result: 'success', failCount: 0 },
      { round: 2, team: ['P4', 'P5', 'P6', 'P7'], result: 'fail', failCount: 1 },
    ],
    voteHistory: [], proposedTeam: team, lakeHistory: [], myLakeResults: [],
  });
  const top = (o: PlayerObservation) => Math.max(...(o.proposedTeam ?? []).filter((id) => id !== o.myPlayerId).map((id) => bayesRedShare(o, bayesOptionsOf(DEFAULT_AGENT_TUNING)).get(id) ?? 0));
  it('keeps the white only while no other member reaches the suspect threshold', () => {
    const o = vote();
    const t = top(o);
    expect(t).toBeGreaterThan(0);
    expect(onTeamSuspectKeeps({ ...DEFAULT_AGENT_TUNING, goodOnTeamSuspect: Math.min(1, t + 0.01) }, o)).toBe(true);
    expect(onTeamSuspectKeeps({ ...DEFAULT_AGENT_TUNING, goodOnTeamSuspect: Math.max(0.001, t - 0.01) }, o)).toBe(false);
    expect(onTeamSuspectKeeps(DEFAULT_AGENT_TUNING, o)).toBe(false);
  });
  it('only on the team, from R3, non-forced', () => {
    const on: AgentTuning = { ...DEFAULT_AGENT_TUNING, goodOnTeamSuspect: 1 };
    expect(onTeamSuspectKeeps(on, vote())).toBe(true);
    expect(onTeamSuspectKeeps(on, vote('P3'))).toBe(false);
    expect(onTeamSuspectKeeps(on, asObs({ ...vote(), currentRound: 2 }))).toBe(false);
    expect(onTeamSuspectKeeps(on, asObs({ ...vote(), failCount: 4 }))).toBe(false);
  });
  it('key votes (red has two fails) keep their own threshold: goodOnTeamSuspect alone leaves goodKeyVote as it was', () => {
    const key = asObs({ ...vote(), questResults: ['fail', 'fail'], questHistory: [
      { round: 1, team: ['P5', 'P6', 'P3'], result: 'fail', failCount: 1 },
      { round: 2, team: ['P4', 'P5', 'P6', 'P7'], result: 'fail', failCount: 1 },
    ] });
    const strict: AgentTuning = { ...DEFAULT_AGENT_TUNING, goodKeyVote: 0.99 };
    expect(goodKeyVoteReject(strict, key)).toBe(true);
    expect(goodKeyVoteReject({ ...strict, goodOnTeamSuspect: 1 }, key)).toBe(true);
    expect(goodKeyVoteReject({ ...strict, goodOnTeamSuspectKey: 1 }, key)).toBe(false);
    expect(onTeamSuspectKeeps({ ...DEFAULT_AGENT_TUNING, goodOnTeamSuspectKey: 1 }, key, true)).toBe(true);
    expect(onTeamSuspectKeeps({ ...DEFAULT_AGENT_TUNING, goodOnTeamSuspectKey: 1 }, key)).toBe(false);
  });
  it('turns a goodCleanVote black into white when no member is a named suspect', () => {
    const strict: AgentTuning = { ...DEFAULT_AGENT_TUNING, goodCleanVote: 0.99 };
    expect(goodCleanVoteReject(strict, vote())).toBe(true);
    expect(goodCleanVoteReject({ ...strict, goodOnTeamSuspect: 1 }, vote())).toBe(false);
    expect(goodCleanVoteReject({ ...strict, goodOnTeamSuspect: 0.001 }, vote())).toBe(true);
  });
});
