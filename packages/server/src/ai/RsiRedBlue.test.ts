/**
 * 紅藍互相剝削（RSI 第 2 層）的藍方混同開關 `poolNeiHeiRB`（預設關）：忠臣／派西在紅方聽牌時，自己不確定隊乾淨就內黑。
 */
import { describe, expect, it } from 'vitest';
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { AGENT_TUNING_KEYS, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag } from './AgentTuning';
import { loyalMimicMerlinFlip, poolNeiHeiApplies, poolNeiHeiFlip, redHideMidFlip, redLakeClaimOverride, redLakeShowBadTarget, spreadLeadTeam } from './RsiRedBlue';
import { tuningForOpponent } from './humanProfile';
import { observerLakeTargets } from './ObserverRules';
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
    const old = { tailFirstVote: 0 }; // #678: a layer on top of the older vote rules
    const loyal = voteObs([2, 4, 1, 10], 2, 1);
    const base = vote(T(old), loyal);
    expect(vote(T({ ...old, poolNeiHeiRB: 1 }), loyal)).toBe(false);
    if (!base) expect(vote(T({ ...old, poolNeiHeiRB: 1 }), loyal)).toBe(base);
    const merlin = voteObs([2, 4, 1, 10], 2, 4);
    expect(vote(T({ ...old, poolNeiHeiRB: 1 }), merlin)).toBe(vote(T(old), merlin));
  });
});

describe('owner 12/03 pooling taxonomy switches (default off)', () => {
  const NEW = ['spreadLeadRB', 'spreadLeadRolesRB', 'redHideMidRB', 'redLakeShowBadRB', 'redLakeFrameRB', 'redLakeCoverRB', 'loyalMimicMerlinRB'] as const;
  it('exist, default off on bot and human tables, parse in [0, 1]', () => {
    for (const k of NEW) {
      expect(AGENT_TUNING_KEYS).toContain(k);
      expect(DEFAULT_AGENT_TUNING[k]).toBe(0);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
      for (const type of ['ai', 'weakHuman', 'avgHuman', 'strongHuman'] as const) expect(tuningForOpponent(type, DEFAULT_AGENT_TUNING)[k]).toBe(0);
    }
    expect(parseTuningFlag('redLakeFrameRB=0.25')).toEqual({ redLakeFrameRB: 0.25 });
    expect(() => parseTuningFlag('redHideMidRB=1.5')).toThrow();
    expect(parseTuningFlag('spreadLeadRolesRB=15')).toEqual({ spreadLeadRolesRB: 15 });
    expect(() => parseTuningFlag('spreadLeadRolesRB=16')).toThrow();
    expect(parseTuningFlag('loyalMimicMerlinRB')).toEqual({ loyalMimicMerlinRB: 0.2 });
  });

  const quest = (over: Partial<PlayerObservation>): PlayerObservation => ({
    myPlayerId: 'P5', myTeam: 'evil', myRole: 'assassin', gamePhase: 'quest_vote', currentRound: 3, failCount: 0,
    questResults: ['success', 'fail'], proposedTeam: ['P1', 'P5', 'P9'], knownEvils: ['P6', 'P7'], allPlayerIds: [], voteHistory: [], questHistory: [],
    ...over,
  } as unknown as PlayerObservation);

  it('redHideMidRB: only a red alone on an R3+ mission before red match point, only a fail; off → never', () => {
    expect(redHideMidFlip(T(), quest({}), true)).toBe(false);
    expect(redHideMidFlip(T({ redHideMidRB: 1 }), quest({}), true)).toBe(true);
    expect(redHideMidFlip(T({ redHideMidRB: 1 }), quest({}), false)).toBe(false);
    expect(redHideMidFlip(T({ redHideMidRB: 1 }), quest({ questResults: ['fail', 'fail'] }), true)).toBe(false); // A1: red match point
    expect(redHideMidFlip(T({ redHideMidRB: 1 }), quest({ questResults: ['success', 'success'] }), true)).toBe(false); // INV-Q2: blue match point
    expect(redHideMidFlip(T({ redHideMidRB: 1 }), quest({ currentRound: 2 }), true)).toBe(false);
    expect(redHideMidFlip(T({ redHideMidRB: 1 }), quest({ proposedTeam: ['P5', 'P6', 'P9'] }), true)).toBe(false); // a teammate on the team
    expect(redHideMidFlip(T({ redHideMidRB: 1 }), quest({ myTeam: 'good', myRole: 'loyal' }), true)).toBe(false);
  });

  it('loyalMimicMerlinRB: approve → reject only, loyals / Percival, off the forced fifth; off → never', () => {
    const o = voteObs([2, 4, 1, 10], 1, 1);
    expect(loyalMimicMerlinFlip(T(), o, true)).toBe(false);
    expect(loyalMimicMerlinFlip(T({ loyalMimicMerlinRB: 1 }), o, false)).toBe(false);
    expect(loyalMimicMerlinFlip(T({ loyalMimicMerlinRB: 1 }), voteObs([2, 4, 1, 10], 1, 4), true)).toBe(false); // Merlin himself
    expect(loyalMimicMerlinFlip(T({ loyalMimicMerlinRB: 1 }), voteObs([2, 4, 1, 10], 1, 5), true)).toBe(false); // red
    expect(loyalMimicMerlinFlip(T({ loyalMimicMerlinRB: 1 }), voteObs([2, 4, 1, 10], 1, 2), true)).toBe(false); // the leader
    expect(loyalMimicMerlinFlip(T({ loyalMimicMerlinRB: 1 }), { ...o, failCount: 4 } as PlayerObservation, true)).toBe(false);
    // R1 failed: 1家's top suspects (k = 3 in 10p) include 3家 → a team with 3家 gets the black ball
    expect(loyalMimicMerlinFlip(T({ loyalMimicMerlinRB: 1 }), voteObs([2, 3, 1, 10], 1, 1), true)).toBe(true);
    // R1 and R2 failed: the top suspects are 5家, 9家 and one of 4家／7家 — none on this team → unchanged
    expect(loyalMimicMerlinFlip(T({ loyalMimicMerlinRB: 1 }), voteObs([6, 8, 1, 3], 2, 1), true)).toBe(false);
  });

  it('redLakeFrameRB / redLakeCoverRB: lie at the rate; blue holders untouched; off → keep the old rule (null)', () => {
    const o = quest({ gamePhase: 'team_select' });
    expect(redLakeClaimOverride(T(), o, 'P2', 'good')).toBeNull();
    expect(redLakeClaimOverride(T({ redLakeFrameRB: 1 }), o, 'P2', 'good')).toBe('evil');
    expect(redLakeClaimOverride(T({ redLakeFrameRB: 0.0001 }), o, 'P2', 'good')).toBe('good');
    expect(redLakeClaimOverride(T({ redLakeCoverRB: 1 }), o, 'P6', 'evil')).toBe('good');
    expect(redLakeClaimOverride(T({ redLakeFrameRB: 1 }), o, 'P6', 'evil')).toBeNull();
    expect(redLakeClaimOverride(T({ redLakeFrameRB: 1 }), quest({ myTeam: 'good' }), 'P2', 'good')).toBeNull();
  });

  it('redLakeShowBadRB: off or a blue holder → null', () => {
    const o = voteObs([2, 4, 1, 10], 2, 5);
    expect(redLakeShowBadTarget(T(), o, ['P1', 'P2'])).toBeNull();
    expect(redLakeShowBadTarget(T({ redLakeShowBadRB: 1 }), voteObs([2, 4, 1, 10], 2, 1), ['P1', 'P2'])).toBeNull();
  });

  it('redLakeShowBadRB: a red holder lakes a target the observer rules allow (INV-SB-LR / LG are hard), the least suspicious one', () => {
    const o = voteObs([2, 4, 1, 10], 1, 5);
    const valid = ['P1', 'P2', 'P3', 'P4', 'P6', 'P7', 'P8', 'P9', 'P10'];
    const allowed = observerLakeTargets(o, valid);
    const got = redLakeShowBadTarget(T({ redLakeShowBadRB: 1 }), o, valid);
    if (allowed.length >= 2) {
      expect(got).not.toBeNull();
      expect(allowed).toContain(got);
    } else expect(got).toBeNull();
    expect(redLakeShowBadTarget(T({ redLakeShowBadRB: 1 }), o, [valid[0]])).toBeNull(); // nothing to choose
  });

  it('spreadLeadRB (外灑): off → null; on → the leader leaves his own team for an outsider, the gate callback decides', () => {
    const o = { ...voteObs([2, 4, 1, 10], 1, 1), gamePhase: 'team_select' } as PlayerObservation;
    const team = ['P1', 'P2', 'P3', 'P10'];
    expect(spreadLeadTeam(T(), o, team, () => true)).toBeNull();
    const sp = spreadLeadTeam(T({ spreadLeadRB: 1 }), o, team, () => true);
    expect(sp).not.toBeNull();
    expect(sp).not.toContain('P1');
    expect(sp!.length).toBe(team.length);
    expect(sp!.filter((x) => !team.includes(x)).length).toBe(1);
    expect(spreadLeadTeam(T({ spreadLeadRB: 1 }), o, ['P2', 'P3', 'P10'], () => true)).toBeNull(); // not on his own team already
    const red = { ...o, myPlayerId: 'P5', myTeam: 'evil', myRole: 'assassin', knownEvils: ['P6', 'P7', 'P8'] } as PlayerObservation;
    expect(spreadLeadTeam(T({ spreadLeadRB: 1 }), red, ['P5', 'P1', 'P2'], () => true)).toBeNull(); // red not in roles
    const rs = spreadLeadTeam(T({ spreadLeadRB: 1, spreadLeadRolesRB: 8 }), red, ['P5', 'P1', 'P2'], () => true);
    expect(rs).not.toContain('P5');
    expect(rs!.some((id) => ['P6', 'P7', 'P8'].includes(id))).toBe(true); // a teammate takes his place
    expect(spreadLeadTeam(T({ spreadLeadRB: 1 }), o, team, () => false)).toBeNull();
    expect(spreadLeadTeam(T({ spreadLeadRB: 1, spreadLeadRolesRB: 4 }), o, team, () => true)).toBeNull(); // Merlin only; seat 1 is loyal
    const r1 = { ...o, myPlayerId: 'P9', myRole: 'percival', questResults: [] } as PlayerObservation;
    expect(spreadLeadTeam(T({ spreadLeadRB: 1, spreadLeadRolesRB: 2 }), r1, ['P9', 'P1', 'P2'], () => true)).toBeNull(); // INV-R1NT: Percival before any mission result
  });
});
