/**
 * 紅藍互相剝削（RSI 第 2 層）的藍方混同開關 `poolNeiHeiRB`（預設關）：忠臣／派西在紅方聽牌時，自己不確定隊乾淨就內黑。
 */
import { describe, expect, it } from 'vitest';
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { AGENT_TUNING_KEYS, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag } from './AgentTuning';
import { poolNeiHeiApplies, poolNeiHeiFlip } from './RsiRedBlue';
import { tuningForOpponent } from './humanProfile';
import { buildReplayObservation } from './benchmark/replayObservation';
import type { ReplayGame, ReplayProposal } from './benchmark/sheetsReplay';
import { ForwardAgent } from './forward/ForwardAgent';
import { HeuristicAgent } from './HeuristicAgent';

const KEYS = ['poolNeiHeiRB', 'poolNeiHeiMixRB', 'poolNeiHeiScopeRB'] as const;
const T = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });

/**
 * 虛構的十人局（同 Round87.test.ts）：第 1、2 局（1、5、9家；2、6、8、0家），`fails` 把前兩局改成失敗；
 * 第 3 局第 1 次提議 1、2、3、0家被否決，第 2 次提議隊長 2家、隊伍 `team`。忠臣 1、2、3、0家，梅林 4家，派西 9家。
 */
function game(team: number[], fails: number): ReplayGame {
  const roles = ['loyal', 'loyal', 'loyal', 'merlin', 'assassin', 'morgana', 'mordred', 'oberon', 'percival', 'loyal'];
  const mk = (g: number, round: number, attempt: number, t: number[], went: boolean, leader = g + 1): ReplayProposal => {
    const votes = Array.from({ length: 10 }, (_, k) => (went ? true : t.includes(k + 1)));
    return { round, attempt, globalIndex: g, leaderSeat: leader, teamSeats: t, plusSeats: [], minusSeats: [], votes,
      approveCount: votes.filter(Boolean).length, forced: false, wentOnMission: went, votesReliable: true };
  };
  const proposals = [mk(0, 1, 1, [1, 5, 9], true), mk(1, 2, 1, [2, 6, 8, 10], true), mk(2, 3, 1, [1, 2, 3, 10], false), mk(3, 3, 2, team, false, 2)];
  const quests = [
    { round: 1, teamSeats: [1, 5, 9], successCount: fails >= 1 ? 2 : 3, failCount: fails >= 1 ? 1 : 0, failed: fails >= 1 },
    { round: 2, teamSeats: [2, 6, 8, 10], successCount: fails >= 2 ? 3 : 4, failCount: fails >= 2 ? 1 : 0, failed: fails >= 2 },
  ];
  return { id: 'rb', playerCount: 10, names: Array(10).fill(''), proposals, seatRoles: roles, quests, lakes: [], lakeChainValid: true, winner: 'good' } as unknown as ReplayGame;
}

const voteObs = (team: number[], fails: number, seat: number): PlayerObservation => buildReplayObservation(game(team, fails), seat, { kind: 'team_vote', proposal: 3 });

describe('RSI red-blue flags', () => {
  it('exist, default off everywhere (bot and human tables), parse and describe', () => {
    for (const k of KEYS) {
      expect(AGENT_TUNING_KEYS).toContain(k);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
      expect(DEFAULT_AGENT_TUNING[k]).toBe(0);
      for (const type of ['ai', 'weakHuman', 'avgHuman', 'strongHuman'] as const) expect(tuningForOpponent(type, DEFAULT_AGENT_TUNING)[k]).toBe(0);
    }
    expect(parseTuningFlag('poolNeiHeiRB')).toEqual({ poolNeiHeiRB: 0.9 });
    expect(parseTuningFlag('poolNeiHeiRB=0.7')).toEqual({ poolNeiHeiRB: 0.7 });
    expect(parseTuningFlag('poolNeiHeiMixRB=0.5')).toEqual({ poolNeiHeiMixRB: 0.5 });
    expect(() => parseTuningFlag('poolNeiHeiRB=2')).toThrow();
    expect(parseTuningFlag('poolNeiHeiScopeRB=1')).toEqual({ poolNeiHeiScopeRB: 1 });
    expect(() => parseTuningFlag('poolNeiHeiScopeRB=4')).toThrow();
    expect(describeAgentTuning(T({ poolNeiHeiRB: 0.8 }))).toContain('poolNeiHeiRB=0.8');
    expect(describeAgentTuning(T())).not.toContain('poolNeiHei');
  });
});

describe('poolNeiHeiRB', () => {
  it('scope: loyal / Percival on the team, not leader, red at two wins, about to approve', () => {
    const on = T({ poolNeiHeiRB: 0.9 });
    expect(poolNeiHeiApplies(on, voteObs([2, 4, 1, 10], 2, 1), true)).toBe(true);
    expect(poolNeiHeiApplies(on, voteObs([2, 4, 9, 10], 2, 9), true)).toBe(true); // Percival
    expect(poolNeiHeiApplies(T(), voteObs([2, 4, 1, 10], 2, 1), true)).toBe(false); // off
    expect(poolNeiHeiApplies(on, voteObs([2, 4, 1, 10], 2, 1), false)).toBe(false); // already a reject
    expect(poolNeiHeiApplies(on, voteObs([2, 4, 1, 10], 1, 1), true)).toBe(false); // red has one win
    expect(poolNeiHeiApplies(T({ poolNeiHeiRB: 0.9, poolNeiHeiScopeRB: 1 }), voteObs([2, 4, 1, 10], 1, 1), true)).toBe(true); // bit 1: R3+ too
    expect(poolNeiHeiApplies(on, voteObs([2, 4, 1, 10], 2, 2), true)).toBe(false); // the leader
    expect(poolNeiHeiApplies(on, voteObs([2, 4, 1, 10], 2, 3), true)).toBe(false); // off the team
    expect(poolNeiHeiApplies(on, voteObs([2, 4, 1, 10], 2, 4), true)).toBe(false); // Merlin
  });

  it('threshold and mix: θ = 1 flips every unsure approve; θ ≈ 0 none; mix 0.0001 almost never', () => {
    const o = voteObs([2, 4, 1, 10], 2, 1);
    expect(poolNeiHeiFlip(T({ poolNeiHeiRB: 1 }), o, true)).toBe(true);
    expect(poolNeiHeiFlip(T({ poolNeiHeiRB: 0.0001 }), o, true)).toBe(false);
    expect(poolNeiHeiFlip(T({ poolNeiHeiRB: 1, poolNeiHeiMixRB: 0.0001 }), o, true)).toBe(false);
  });

  it('in the agent: off → the usual vote; on → a loyal approve at red match point becomes a reject; Merlin unchanged', () => {
    const vote = (tuning: AgentTuning, o: PlayerObservation): boolean => {
      const fa = new ForwardAgent(o.myPlayerId, new HeuristicAgent(o.myPlayerId, undefined, undefined, tuning));
      const a = fa.act(o);
      return a.type === 'team_vote' ? a.vote : (() => { throw new Error(a.type); })();
    };
    const loyal = voteObs([2, 4, 1, 10], 2, 1);
    const base = vote(T(), loyal);
    expect(vote(T({ poolNeiHeiRB: 1 }), loyal)).toBe(false);
    if (!base) expect(vote(T({ poolNeiHeiRB: 1 }), loyal)).toBe(base);
    const merlin = voteObs([2, 4, 1, 10], 2, 4);
    expect(vote(T({ poolNeiHeiRB: 1 }), merlin)).toBe(vote(T(), merlin));
  });
});
