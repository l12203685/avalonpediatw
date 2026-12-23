/**
 * `goodCleanVote` (optimization loop round 3): loyal / Percival reject an R3+ team whose posterior chance of
 * being clean is below the threshold — and nothing else changes.
 */
import { describe, expect, it } from 'vitest';
import type { PlayerObservation } from './types';
import { DEFAULT_AGENT_TUNING } from './AgentTuning';
import { goodCleanVoteReject, goodCleanVoteTau } from './GoodCleanVote';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const ON = { ...DEFAULT_AGENT_TUNING, goodCleanVote: 0.2 };

function obs(partial: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P1', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 3, currentLeader: 'P4', failCount: 0, questResults: ['fail'], gamePhase: 'team_vote',
    // R1: P1 (me), P2, P3 went and two fail cards came back → P2 and P3 are red.
    questHistory: [{ round: 1, team: ['P1', 'P2', 'P3'], result: 'fail', failCount: 2 }],
    voteHistory: [], proposedTeam: ['P4', 'P2', 'P5', 'P6'], lakeHistory: [], ...partial,
  } as PlayerObservation;
}

describe('goodCleanVote', () => {
  it('a team with a certain red: reject', () => {
    expect(goodCleanVoteReject(ON, obs())).toBe(true);
  });

  it('a team that can be clean, under a tiny threshold: keep the vote', () => {
    expect(goodCleanVoteReject({ ...ON, goodCleanVote: 1e-9 }, obs({ proposedTeam: ['P4', 'P5', 'P6', 'P7'] }))).toBe(false);
  });

  it('off: threshold 0, R1–R2, Merlin, red, not a vote', () => {
    expect(goodCleanVoteReject({ ...DEFAULT_AGENT_TUNING, goodCleanVote: 0 }, obs())).toBe(false);
    expect(goodCleanVoteReject(ON, obs({ currentRound: 2 }))).toBe(false);
    expect(goodCleanVoteReject(ON, obs({ myRole: 'merlin', knownEvils: ['P2', 'P3'] }))).toBe(false);
    expect(goodCleanVoteReject(ON, obs({ myRole: 'assassin', myTeam: 'evil' }))).toBe(false);
    expect(goodCleanVoteReject(ON, obs({ gamePhase: 'team_select' }))).toBe(false);
    expect(goodCleanVoteReject({ ...ON, goodCleanVoteLoyalOnly: true }, obs({ myRole: 'percival', knownWizards: ['P7', 'P8'] }))).toBe(false);
    expect(goodCleanVoteReject({ ...ON, goodCleanVoteLoyalOnly: true }, obs())).toBe(true);
    expect(goodCleanVoteReject({ ...ON, goodCleanVotePercivalOnly: true }, obs())).toBe(false);
    expect(goodCleanVoteReject({ ...ON, goodCleanVoteMaxAttempt: 3 }, obs({ failCount: 3 }))).toBe(false);
    expect(goodCleanVoteReject({ ...ON, goodCleanVoteMaxAttempt: 3 }, obs({ failCount: 2 }))).toBe(true);
  });

  it('goodCleanVoteTau: the once-scale threshold only on a vote that reads the loyal view once per action (#623)', () => {
    // 預設的忠臣視角（loyalFlowView 51）挑隊、投票都讀，每個動作只算一次（位元 32）。
    const once = { ...DEFAULT_AGENT_TUNING, goodCleanVote: 0.3, goodCleanVoteOnce: 0.29 };
    expect(goodCleanVoteTau(once, obs())).toBe(0.29);
    // 這是投票的門檻：不是投票的階段（派隊時呼叫）一律回原本的門檻，不看派隊階段讀不讀忠臣視角。
    expect(goodCleanVoteTau(once, obs({ gamePhase: 'team_select' }))).toBe(0.3);
    expect(goodCleanVoteTau(once, obs({ gamePhase: 'quest_vote' }))).toBe(0.3);
    // 這一票沒有讀「只算一次」的忠臣視角：派西（不在範圍裡）、舊的讀法（19，沒有位元 32）、開關沒開。
    expect(goodCleanVoteTau(once, obs({ myRole: 'percival', knownWizards: ['P7', 'P8'] }))).toBe(0.3);
    expect(goodCleanVoteTau({ ...once, loyalFlowView: 19 }, obs())).toBe(0.3);
    expect(goodCleanVoteTau({ ...once, goodCleanVoteOnce: 0 }, obs())).toBe(0.3);
    // goodCleanVote 關著就是關著。
    expect(goodCleanVoteTau({ ...once, goodCleanVote: 0 }, obs())).toBe(0);
  });
});
