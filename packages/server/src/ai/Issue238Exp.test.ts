import { describe, it, expect, beforeEach } from 'vitest';
import {
  AGENT_TUNING_ENV,
  AGENT_TUNING_KEYS,
  DEFAULT_AGENT_TUNING,
  LEGACY_AGENT_TUNING,
  describeAgentTuning,
  parseTuningFlag,
  type AgentTuning,
} from './AgentTuning';
import {
  ai01TwoRedR3White,
  ai02SplitR1AnchorTeam,
  ai03ClarifySplitTeam,
  ai04TwoBlueR3Team,
  ai04TwoBlueR3Vote,
  issue238ExpStats,
  resetIssue238ExpStats,
} from './Issue238Exp';
import { ForwardAgent } from './forward/ForwardAgent';
import { HeuristicAgent } from './HeuristicAgent';
import type { AgentAction, PlayerObservation } from './types';

const IDS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];
const KEYS = ['issue238Ai01', 'issue238Ai02', 'issue238Ai03', 'issue238Ai04'] as const;

// `ownView` draws a per-seat prior with Math.random on a game's first proposal (team_select, empty voteHistory: every fixture here),
// which made these checks flaky in CI (AI-03 failed on Node 22); the fixtures read the belief without it.
const T = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ownView: 0, ...over });

function baseObs(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: '6',
    myRole: 'loyal',
    myTeam: 'good',
    seatTeam: 'good',
    playerCount: 10,
    allPlayerIds: IDS,
    knownEvils: [],
    currentRound: 3,
    currentLeader: '6',
    failCount: 0,
    questResults: ['success', 'success'],
    gamePhase: 'team_select',
    voteHistory: [],
    questHistory: [],
    lakeHistory: [],
    myLakeResults: [],
    ...over,
  };
}

describe('Issue #238 AI experiments — tuning registration', () => {
  it('registers all four switches with default 0 in DEFAULT and LEGACY, env vars, parser, and description', () => {
    for (const k of KEYS) {
      expect(AGENT_TUNING_KEYS).toContain(k);
      expect(AGENT_TUNING_ENV[k]).toMatch(/^AVALON_TUNING_ISSUE_238_AI_0[1-4]$/);
      expect(DEFAULT_AGENT_TUNING[k]).toBe(0);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
    }
    expect(parseTuningFlag('issue238Ai01')).toEqual({ issue238Ai01: 0.5 });
    expect(parseTuningFlag('issue238Ai02=0.7')).toEqual({ issue238Ai02: 0.7 });
    expect(parseTuningFlag('issue238Ai03=0.75')).toEqual({ issue238Ai03: 0.75 });
    expect(parseTuningFlag('issue238Ai04')).toEqual({ issue238Ai04: 3 });
    expect(parseTuningFlag('issue238Ai04=2')).toEqual({ issue238Ai04: 2 });
    expect(() => parseTuningFlag('issue238Ai01=1.5')).toThrow();
    expect(() => parseTuningFlag('issue238Ai04=4')).toThrow();
    expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, issue238Ai01: 0.5, issue238Ai04: 2 }))
      .toBe('issue238Ai01=0.5,issue238Ai04=2');
  });
});

describe('Issue #238 AI experiments — off matches baseline identically', () => {
  beforeEach(() => resetIssue238ExpStats());

  it('all five helpers are strict no-ops when switches are 0', () => {
    const off = T();
    const obsTeam = baseObs({
      currentRound: 3,
      questResults: ['success', 'success'],
      questHistory: [
        { round: 1, team: ['1', '2', '3'], result: 'success', failCount: 0 },
        { round: 2, team: ['1', '2', '3', '4'], result: 'success', failCount: 0 },
      ],
    });
    const act: AgentAction = { type: 'team_select', teamIds: ['6', '1', '2', '3'] };
    expect(ai02SplitR1AnchorTeam(off, obsTeam, act)).toBe(act);
    expect(ai03ClarifySplitTeam(off, obsTeam, act)).toBe(act);
    expect(ai04TwoBlueR3Team(off, obsTeam, act)).toBe(act);

    const obsVote = baseObs({
      gamePhase: 'team_vote',
      currentRound: 3,
      currentLeader: '1',
      failCount: 3,
      questResults: ['fail', 'fail'],
      proposedTeam: ['1', '2', '3', '4'],
    });
    expect(ai01TwoRedR3White(off, obsVote)).toBe(false);
    expect(ai04TwoBlueR3Vote(off, obsVote, false, () => true)).toBe(false);
    expect(issue238ExpStats).toEqual({
      ai01White: 0,
      ai02AfterFail: 0,
      ai02CrowdSplit: 0,
      ai03TargetedKeep: 0,
      ai03MultiSplit: 0,
      ai04BlueLead: 0,
      ai04BlueVote: 0,
      ai04RedLead: 0,
    });
  });

  it('ForwardAgent produces identical decisions with explicit 0 overrides vs DEFAULT_AGENT_TUNING', () => {
    const obs = baseObs({
      currentRound: 3,
      questResults: ['success', 'success'],
      questHistory: [
        { round: 1, team: ['1', '2', '3'], result: 'success', failCount: 0 },
        { round: 2, team: ['1', '2', '3', '4'], result: 'success', failCount: 0 },
      ],
    });
    const baseFwd = new ForwardAgent('6', new HeuristicAgent('6', undefined, undefined, DEFAULT_AGENT_TUNING));
    const zeroFwd = new ForwardAgent(
      '6',
      new HeuristicAgent('6', undefined, undefined, T({ issue238Ai01: 0, issue238Ai02: 0, issue238Ai03: 0, issue238Ai04: 0 })),
    );
    expect(zeroFwd.decide(obs).action).toEqual(baseFwd.decide(obs).action);
  });
});

describe('AI-01 — two-red R3 outer white reinforcement', () => {
  beforeEach(() => resetIssue238ExpStats());

  const twoRedR3Obs = (over: Partial<PlayerObservation> = {}): PlayerObservation => baseObs({
    myPlayerId: '6',
    myRole: 'loyal',
    gamePhase: 'team_vote',
    currentRound: 3,
    currentLeader: '1',
    failCount: 3, // next leader = '2' is forced tail
    questResults: ['fail', 'fail'],
    questHistory: [
      { round: 1, team: ['2', '8', '9'], result: 'fail', failCount: 2 },
      { round: 2, team: ['2', '7', '9', '10'], result: 'fail', failCount: 3 },
    ],
    lakeHistory: [
      { round: 2, holderId: '6', targetId: '1', declaredClaim: 'good' },
    ],
    myLakeResults: [{ round: 2, targetId: '1', result: 'good' }],
    proposedTeam: ['1', '3', '4', '5'],
    ...over,
  });

  it('approves off-team clean proposal in R3 (0:2) when tail leader is likely red', () => {
    const obs = twoRedR3Obs();
    expect(ai01TwoRedR3White(T({ issue238Ai01: 0.5 }), obs)).toBe(true);
    expect(issue238ExpStats.ai01White).toBe(1);
  });

  it('never fires for Merlin when the proposed team includes a known evil (INV-M1)', () => {
    const obs = twoRedR3Obs({
      myRole: 'merlin',
      knownEvils: ['3', '8', '9'], // '3' is on proposedTeam
    });
    expect(ai01TwoRedR3White(T({ issue238Ai01: 0.5 }), obs)).toBe(false);
    expect(issue238ExpStats.ai01White).toBe(0);
  });

  it('does not fire on non-0:2 rounds, forced proposal, or when self leads later this round', () => {
    expect(ai01TwoRedR3White(T({ issue238Ai01: 0.5 }), twoRedR3Obs({ questResults: ['success', 'fail'] }))).toBe(false);
    expect(ai01TwoRedR3White(T({ issue238Ai01: 0.5 }), twoRedR3Obs({ failCount: 4 }))).toBe(false);
    // leader='1', failCount=2 => remaining leaders are '2' and '3'; if myPlayerId='3', self leads later
    expect(ai01TwoRedR3White(
      T({ issue238Ai01: 0.5 }),
      twoRedR3Obs({ myPlayerId: '3', failCount: 2, proposedTeam: ['1', '4', '5', '6'] }),
    )).toBe(false);
  });
});

describe('AI-02 — split crowded R2 3+1 or failed R1-anchor 3+1', () => {
  beforeEach(() => resetIssue238ExpStats());

  it('splits R1+1 in R3 after a failed R2 mission containing the full R1 team and stays deterministic', () => {
    const obs = baseObs({
      myPlayerId: '6',
      currentRound: 3,
      currentLeader: '6',
      failCount: 0,
      questResults: ['success', 'fail'],
      questHistory: [
        { round: 1, team: ['1', '2', '3'], result: 'success', failCount: 0 },
        { round: 2, team: ['1', '2', '3', '10'], result: 'fail', failCount: 1 },
      ],
      lakeHistory: [{ round: 2, holderId: '6', targetId: '4', declaredClaim: 'good' }],
      myLakeResults: [{ round: 2, targetId: '4', result: 'good' }],
    });
    const orig: AgentAction = { type: 'team_select', teamIds: ['6', '1', '2', '3'] };
    const res1 = ai02SplitR1AnchorTeam(T({ issue238Ai02: 0.1 }), obs, orig, () => true);
    const res2 = ai02SplitR1AnchorTeam(T({ issue238Ai02: 0.1 }), obs, orig, () => true);
    expect(res1.type).toBe('team_select');
    if (res1.type === 'team_select' && res2.type === 'team_select') {
      expect(res1.teamIds).toEqual(res2.teamIds);
      expect(res1.teamIds).toContain('6');
      expect(['1', '2', '3'].every((id) => res1.teamIds.includes(id))).toBe(false);
    }
    expect(issue238ExpStats.ai02AfterFail).toBe(2);
  });

  it('splits crowded R2 3+1 when two earlier R2 proposals already kept the full R1 team', () => {
    const obs = baseObs({
      myPlayerId: '6',
      currentRound: 2,
      currentLeader: '6',
      failCount: 2,
      questResults: ['success'],
      questHistory: [{ round: 1, team: ['1', '2', '3'], result: 'success', failCount: 0 }],
      voteHistory: [
        { round: 2, attempt: 1, leader: '4', team: ['1', '2', '3', '4'], votes: {}, passed: false },
        { round: 2, attempt: 2, leader: '5', team: ['1', '2', '3', '5'], votes: {}, passed: false },
      ],
    });
    const orig: AgentAction = { type: 'team_select', teamIds: ['6', '1', '2', '3'] };
    const res = ai02SplitR1AnchorTeam(T({ issue238Ai02: 0.1 }), obs, orig, () => true);
    expect(res.type).toBe('team_select');
    if (res.type === 'team_select') {
      expect(res.teamIds).toContain('6');
      expect(['1', '2', '3'].every((id) => res.teamIds.includes(id))).toBe(false);
    }
    expect(issue238ExpStats.ai02CrowdSplit).toBe(1);
  });

  it('respects the allowed gate and keeps original action if no legal alternative passes', () => {
    const obs = baseObs({
      myPlayerId: '6',
      currentRound: 3,
      questResults: ['success', 'fail'],
      questHistory: [
        { round: 1, team: ['1', '2', '3'], result: 'success', failCount: 0 },
        { round: 2, team: ['1', '2', '3', '10'], result: 'fail', failCount: 1 },
      ],
    });
    const orig: AgentAction = { type: 'team_select', teamIds: ['6', '1', '2', '3'] };
    const res = ai02SplitR1AnchorTeam(T({ issue238Ai02: 0.1 }), obs, orig, () => false);
    expect(res).toBe(orig);
  });
});

describe('AI-03 — clarify split intent (single-drop vs multi-drop)', () => {
  beforeEach(() => resetIssue238ExpStats());

  it('expands an ambiguous single-drop into a multi-seat split (>= 2 dropped)', () => {
    const obs = baseObs({
      myPlayerId: '6',
      currentRound: 2,
      currentLeader: '6',
      failCount: 0,
      questResults: ['success'],
      questHistory: [{ round: 1, team: ['1', '2', '3'], result: 'success', failCount: 0 }],
    });
    // Drops only '3', keeps '1' and '2'
    const orig: AgentAction = { type: 'team_select', teamIds: ['6', '1', '2', '4'] };
    const res = ai03ClarifySplitTeam(T({ issue238Ai03: 0.1 }), obs, orig, () => true);
    expect(res.type).toBe('team_select');
    if (res.type === 'team_select') {
      const dropped = ['1', '2', '3'].filter((id) => !res.teamIds.includes(id));
      expect(dropped.length).toBeGreaterThanOrEqual(2);
    }
    expect(issue238ExpStats.ai03MultiSplit).toBe(1);
  });

  it('keeps a targeted single-drop when the dropped seat was lake-declared evil', () => {
    const obs = baseObs({
      myPlayerId: '6',
      currentRound: 3,
      currentLeader: '6',
      failCount: 0,
      questResults: ['fail', 'success'],
      questHistory: [
        { round: 1, team: ['3', '8', '9'], result: 'fail', failCount: 1 },
        { round: 2, team: ['1', '2', '3', '4'], result: 'success', failCount: 0 },
      ],
      lakeHistory: [{ round: 2, holderId: '5', targetId: '3', declaredClaim: 'evil' }],
    });
    const orig: AgentAction = { type: 'team_select', teamIds: ['6', '1', '2', '4'] };
    const res = ai03ClarifySplitTeam(T({ issue238Ai03: 0.1 }), obs, orig, () => true);
    expect(res).toBe(orig);
    expect(issue238ExpStats.ai03TargetedKeep).toBe(1);
  });
});

describe('AI-04 — double-blue R3 tempo (blue & red reuse of R2 team)', () => {
  beforeEach(() => resetIssue238ExpStats());

  const twoBlueObs = (over: Partial<PlayerObservation> = {}): PlayerObservation => baseObs({
    myPlayerId: '6',
    myRole: 'loyal',
    myTeam: 'good',
    seatTeam: 'good',
    currentRound: 3,
    currentLeader: '6',
    failCount: 0,
    questResults: ['success', 'success'],
    questHistory: [
      { round: 1, team: ['1', '2', '3'], result: 'success', failCount: 0 },
      { round: 2, team: ['1', '2', '3', '4'], result: 'success', failCount: 0 },
    ],
    ...over,
  });

  it('bit 1: blue leader re-proposes R2 clean team; blue voter approves unless Merlin sees evil or gate blocks', () => {
    const orig: AgentAction = { type: 'team_select', teamIds: ['6', '1', '2', '3'] };
    const led = ai04TwoBlueR3Team(T({ issue238Ai04: 1 }), twoBlueObs(), orig, () => true);
    expect(led).toEqual({ type: 'team_select', teamIds: ['1', '2', '3', '4'] });
    expect(issue238ExpStats.ai04BlueLead).toBe(1);

    const voteObs = twoBlueObs({ gamePhase: 'team_vote', currentLeader: '5', proposedTeam: ['1', '2', '3', '4'] });
    expect(ai04TwoBlueR3Vote(T({ issue238Ai04: 1 }), voteObs, false, () => true)).toBe(true);
    expect(ai04TwoBlueR3Vote(T({ issue238Ai04: 1 }), voteObs, false, () => false)).toBe(false);
    expect(ai04TwoBlueR3Vote(
      T({ issue238Ai04: 1 }),
      { ...voteObs, myRole: 'merlin', knownEvils: ['4', '8', '9'] },
      false,
      () => true,
    )).toBe(false);
  });

  it('bit 2: red leader re-proposes R2 clean team instead of forcing 3+1 self', () => {
    const redObs = twoBlueObs({
      myPlayerId: '8',
      myRole: 'assassin',
      myTeam: 'evil',
      seatTeam: 'evil',
      knownEvils: ['7', '9'],
      currentLeader: '8',
    });
    const orig: AgentAction = { type: 'team_select', teamIds: ['8', '1', '2', '3'] };
    expect(ai04TwoBlueR3Team(T({ issue238Ai04: 1 }), redObs, orig)).toBe(orig);
    const led = ai04TwoBlueR3Team(T({ issue238Ai04: 2 }), redObs, orig);
    expect(led).toEqual({ type: 'team_select', teamIds: ['1', '2', '3', '4'] });
    expect(issue238ExpStats.ai04RedLead).toBe(1);
  });
});
