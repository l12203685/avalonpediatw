/**
 * 百科全文覆蓋的實作批次（`docs/ai/wiki_full_coverage.md`）：開關預設關、解析、各條規則的觸發條件與 ForwardAgent 接線。
 */
import { describe, expect, it } from 'vitest';
import type { AgentTuning } from '../AgentTuning';
import type { PlayerObservation } from '../types';
import { AGENT_TUNING_KEYS, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag } from '../AgentTuning';
import { HeuristicAgent } from '../HeuristicAgent';
import { ForwardAgent } from '../forward/ForwardAgent';
import { withSeededRandom } from '../benchmark/agreement';
import { WIKICOV_DEFAULTS_WC, WIKICOV_TUNING_KEYS_WC } from './wikiCoverageTuning';
import { exposedRedWC, exposedWhiteNowWC } from './ExposedWhite';
import { rbrR4TeamWC } from './RbrR4';
import { nextRoundTailWC, noNextTailTeamWC } from './NoNextTail';
import { oberonHideNowWC } from './OberonHide';
import { nextTailAfterMissionWC, tailLakeTargetWC } from './TailLake';
import { pickLakeTargetForTeam } from '../LakePolicy';
import { doubleTailBlackWC } from './DoubleTail';
import { sourceCountsWC, sourceReadTargetWC } from './SourceRead';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const T = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });

describe('wikicov flags', () => {
  it('every key is in the tuning tables and defaults off in both (gap 2 is on in the default: a wiki principle, wiki-principles-default)', () => {
    for (const k of WIKICOV_TUNING_KEYS_WC) {
      expect(AGENT_TUNING_KEYS).toContain(k);
      expect(DEFAULT_AGENT_TUNING[k]).toBe(k === 'wcRbrR4WC' ? 1 : 0);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
      expect(WIKICOV_DEFAULTS_WC[k]).toBe(0);
    }
    expect(describeAgentTuning(DEFAULT_AGENT_TUNING).split(',').filter((p) => p.includes('WC=') && p !== 'wcRbrR4WC=1')).toEqual([]);
  });
  it('parses the ranges', () => {
    expect(parseTuningFlag('wcExposedWhiteWC')).toEqual({ wcExposedWhiteWC: 3 });
    expect(parseTuningFlag('wcExposedWhiteWC=7')).toEqual({ wcExposedWhiteWC: 7 });
    expect(() => parseTuningFlag('wcExposedWhiteWC=8')).toThrow();
    expect(parseTuningFlag('wcRbrR4WC')).toEqual({ wcRbrR4WC: 1 });
    expect(() => parseTuningFlag('wcRbrR4WC=1.5')).toThrow();
    expect(describeAgentTuning(T({ wcRbrR4WC: 2 }))).toContain('wcRbrR4WC=2');
  });
});

// Assassin P9 (teammates P3, P6). R1 P1 P4 P5 success; R2 P2 P3 P6 P9 two fails; lake P10 → P9 declared evil.
// R3: P5 proposes P1 P4 P5 P7 (no red), P9 off the team.
function exposed(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P9', myRole: 'assassin', myTeam: 'evil', playerCount: 10, allPlayerIds: IDS, knownEvils: ['P3', 'P6'],
    currentRound: 3, currentLeader: 'P5', gamePhase: 'team_vote', failCount: 0,
    questResults: ['success', 'fail'],
    questHistory: [
      { round: 1, team: ['P1', 'P4', 'P5'], result: 'success', failCount: 0 },
      { round: 2, team: ['P2', 'P3', 'P6', 'P9'], result: 'fail', failCount: 2 },
    ],
    voteHistory: [],
    proposedTeam: ['P1', 'P4', 'P5', 'P7'],
    lakeHistory: [{ round: 2, holderId: 'P10', targetId: 'P9', declaredClaim: 'evil' }],
    myLakeResults: [],
    ...over,
  } as unknown as PlayerObservation;
}

describe('wcExposedWhiteWC (gap 3: exposed red whites every proposal)', () => {
  it('lake-declared red counts with bit 2 only', () => {
    expect(exposedRedWC(2, exposed())).toBe(true);
    expect(exposedRedWC(2, exposed({ lakeHistory: [] }))).toBe(false);
  });
  it('off, blue seat, forced proposal, not exposed → no', () => {
    expect(exposedWhiteNowWC(T(), exposed())).toBe(false);
    expect(exposedWhiteNowWC(T({ wcExposedWhiteWC: 2 }), exposed({ myTeam: 'good', myRole: 'loyal', knownEvils: [] }))).toBe(false);
    expect(exposedWhiteNowWC(T({ wcExposedWhiteWC: 2 }), exposed({ failCount: 4 }))).toBe(false);
    expect(exposedWhiteNowWC(T({ wcExposedWhiteWC: 2 }), exposed({ lakeHistory: [] }))).toBe(false);
    expect(exposedWhiteNowWC(T({ wcExposedWhiteWC: 2 }), exposed())).toBe(true);
  });
  it('blue match point: only with a teammate on the team unless bit 4', () => {
    const mp = { questResults: ['success', 'fail', 'success'] as ('success' | 'fail')[], currentRound: 4, proposedTeam: ['P1', 'P4', 'P5', 'P7', 'P8'] };
    expect(exposedWhiteNowWC(T({ wcExposedWhiteWC: 2 }), exposed(mp))).toBe(false);
    expect(exposedWhiteNowWC(T({ wcExposedWhiteWC: 6 }), exposed(mp))).toBe(true);
    expect(exposedWhiteNowWC(T({ wcExposedWhiteWC: 2 }), exposed({ ...mp, proposedTeam: ['P1', 'P3', 'P5', 'P7', 'P8'] }))).toBe(true);
  });
  it('ForwardAgent: the knob turns the vote into a white', () => {
    const agent = (t: AgentTuning) => new ForwardAgent('P9', new HeuristicAgent('P9', undefined, undefined, t));
    const on = withSeededRandom('wc-exposed', () => agent(T({ wcExposedWhiteWC: 3 })).act(exposed()));
    expect(on).toEqual({ type: 'team_vote', vote: true });
    const off = withSeededRandom('wc-exposed', () => agent(T()).act(exposed()));
    expect(off).toEqual({ type: 'team_vote', vote: false });
  });
});

// Loyal P1 leads R4 after fail / success / fail; the R2 team was P2 P3 P4 P5.
function rbr(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P1', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 4, currentLeader: 'P1', gamePhase: 'team_select', failCount: 0,
    questResults: ['fail', 'success', 'fail'],
    questHistory: [
      { round: 1, team: ['P6', 'P7', 'P8'], result: 'fail', failCount: 1 },
      { round: 2, team: ['P2', 'P3', 'P4', 'P5'], result: 'success', failCount: 0 },
      { round: 3, team: ['P2', 'P3', 'P9', 'P10'], result: 'fail', failCount: 1 },
    ],
    voteHistory: [], proposedTeam: [], lakeHistory: [], myLakeResults: [],
    ...over,
  } as unknown as PlayerObservation;
}

describe('wcRbrR4WC (gap 2: red-blue-red R4 does not keep the R2 team whole)', () => {
  const team = ['P1', 'P2', 'P3', 'P4', 'P5'];
  it('off, wrong order, Merlin, or a team without the whole R2 team → null', () => {
    expect(rbrR4TeamWC(T({ wcRbrR4WC: 0 }), rbr(), team, () => true)).toBeNull();
    expect(rbrR4TeamWC(T({ wcRbrR4WC: 1 }), rbr({ questResults: ['success', 'success', 'fail'] }), team, () => true)).toBeNull();
    expect(rbrR4TeamWC(T({ wcRbrR4WC: 1 }), rbr({ myRole: 'merlin' }), team, () => true)).toBeNull();
    expect(rbrR4TeamWC(T({ wcRbrR4WC: 1 }), rbr(), ['P1', 'P2', 'P3', 'P4', 'P6'], () => true)).toBeNull();
  });
  it('swaps one R2 member (one of the R3 overlap, the most suspect) for an outsider', () => {
    const out = rbrR4TeamWC(T({ wcRbrR4WC: 1 }), rbr(), team, () => true);
    expect(out).not.toBeNull();
    expect(out).toHaveLength(5);
    expect(out).toContain('P1');
    expect(['P2', 'P3', 'P4', 'P5'].every((id) => out!.includes(id))).toBe(false);
  });
  it('respects the allowed check (none allowed → null)', () => {
    expect(rbrR4TeamWC(T({ wcRbrR4WC: 2 }), rbr(), team, () => false)).toBeNull();
  });
  it('ForwardAgent with the default tuning: the final team does not hold the whole R2 team (no later layer undoes the swap)', () => {
    const r2 = ['P2', 'P3', 'P4', 'P5'];
    const decide = (t: AgentTuning) => new ForwardAgent('P1', new HeuristicAgent('P1', undefined, undefined, t)).decide(rbr());
    const pick = (t: AgentTuning): string[] => {
      const a = decide(t).action;
      return a.type === 'team_select' ? a.teamIds : [];
    };
    // the base engine (gap 2 and the R4 match-point objective off) sends the whole R2 team
    expect(r2.every((id) => pick(T({ wcRbrR4WC: 0, r4MatchPoint: 0 })).includes(id))).toBe(true);
    const team = pick(T());
    expect(team).toHaveLength(5);
    expect(team).toContain('P1');
    expect(r2.every((id) => team.includes(id))).toBe(false);
    // the swap itself (leader objective off, votes on — the leader's own vote no longer blocks the swapped team): it survives every later layer
    const d = decide(T({ r4MatchPoint: 2 }));
    expect(d.reasoningTrace.summary).toContain('red-blue-red: not the R2 team whole');
    expect(r2.every((id) => pick(T({ r4MatchPoint: 2 })).includes(id))).toBe(false);
    expect(r2.every((id) => pick(T({ r4MatchPoint: 2, wcRbrR4WC: 0 })).includes(id))).toBe(true);
  });
});

// Assassin P5 leads 1-5 (forced); teammates P3, P7. Next round's tail leader = P10 (0家).
function tail(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P5', myRole: 'assassin', myTeam: 'evil', playerCount: 10, allPlayerIds: IDS, knownEvils: ['P3', 'P7'],
    currentRound: 1, currentLeader: 'P5', gamePhase: 'team_select', failCount: 4,
    questResults: [], questHistory: [], voteHistory: [], proposedTeam: [], lakeHistory: [], myLakeResults: [],
    ...over,
  } as unknown as PlayerObservation;
}

describe('wcNoNextTailWC (gap 4: with a teammate, not next round\'s tail leader)', () => {
  it('1-5 → 0家', () => {
    expect(nextRoundTailWC(tail())).toBe('P10');
    expect(nextRoundTailWC(tail({ currentLeader: 'P8' }))).toBe('P3');
  });
  it('swaps the next tail leader for an outsider who is not a teammate', () => {
    const out = noNextTailTeamWC(T({ wcNoNextTailWC: 1 }), tail(), ['P5', 'P3', 'P10'], () => true);
    expect(out).not.toBeNull();
    expect(out).toHaveLength(3);
    expect(out).toContain('P5');
    expect(out).toContain('P3');
    expect(out).not.toContain('P10');
    expect(out).not.toContain('P7');
  });
  it('off, no teammate, no next tail on the team, wrong attempt bit, round 5, Oberon → null', () => {
    expect(noNextTailTeamWC(T(), tail(), ['P5', 'P3', 'P10'], () => true)).toBeNull();
    expect(noNextTailTeamWC(T({ wcNoNextTailWC: 1 }), tail(), ['P5', 'P1', 'P10'], () => true)).toBeNull();
    expect(noNextTailTeamWC(T({ wcNoNextTailWC: 1 }), tail(), ['P5', 'P3', 'P1'], () => true)).toBeNull();
    expect(noNextTailTeamWC(T({ wcNoNextTailWC: 1 }), tail({ failCount: 2 }), ['P5', 'P3', 'P10'], () => true)).toBeNull();
    expect(noNextTailTeamWC(T({ wcNoNextTailWC: 2 }), tail({ failCount: 2 }), ['P5', 'P3', 'P10'], () => true)).not.toBeNull();
    expect(noNextTailTeamWC(T({ wcNoNextTailWC: 3 }), tail({ currentRound: 5 }), ['P5', 'P3', 'P10', 'P1', 'P2'], () => true)).toBeNull();
    expect(noNextTailTeamWC(T({ wcNoNextTailWC: 3 }), tail({ myRole: 'oberon', knownEvils: [] }), ['P5', 'P3', 'P10'], () => true)).toBeNull();
    expect(noNextTailTeamWC(T({ wcNoNextTailWC: 1 }), tail(), ['P5', 'P3', 'P10'], () => false)).toBeNull();
  });
  it('ForwardAgent: with the knob on, a team with a teammate never holds 0家', () => {
    const agent = new ForwardAgent('P5', new HeuristicAgent('P5', undefined, undefined, T({ wcNoNextTailWC: 3 })));
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const a = withSeededRandom(`wc-tail-${seed}`, () => agent.act(tail()));
      expect(a.type).toBe('team_select');
      if (a.type === 'team_select' && a.teamIds.some((id) => id === 'P3' || id === 'P7')) expect(a.teamIds).not.toContain('P10');
    }
  });
});

// Oberon P8 on the R2 mission. R1 P1 P2 P8 three fails → P1, P2 are sure reds (recognised: every red but Oberon is).
function obe(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P8', myRole: 'oberon', myTeam: 'evil', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 2, currentLeader: 'P4', gamePhase: 'quest_vote', failCount: 0,
    questResults: ['fail'],
    questHistory: [{ round: 1, team: ['P1', 'P2', 'P8'], result: 'fail', failCount: 3 }],
    voteHistory: [], proposedTeam: ['P8', 'P1', 'P4', 'P5'], lakeHistory: [], myLakeResults: [],
    ...over,
  } as unknown as PlayerObservation;
}

describe('wcOberonHideWC (gap 5: Oberon hides only with a sure recognised red on the mission)', () => {
  it('sure red on the team → hide; not sure / off / match point → no', () => {
    expect(oberonHideNowWC(T({ wcOberonHideWC: 1 }), obe(), true)).toBe(true);
    expect(oberonHideNowWC(T(), obe(), true)).toBe(false);
    expect(oberonHideNowWC(T({ wcOberonHideWC: 1 }), obe({ proposedTeam: ['P8', 'P3', 'P4', 'P5'] }), true)).toBe(false);
    expect(oberonHideNowWC(T({ wcOberonHideWC: 1 }), obe({ questResults: ['fail', 'fail'], currentRound: 3 }), true)).toBe(false);
    expect(oberonHideNowWC(T({ wcOberonHideWC: 1 }), obe(), false)).toBe(false);
  });
  it('bit 2 counts a lake-declared bad seat', () => {
    const o = obe({ questHistory: [{ round: 1, team: ['P1', 'P6', 'P7'], result: 'fail', failCount: 1 }], proposedTeam: ['P8', 'P3', 'P4', 'P5'],
      lakeHistory: [{ round: 2, holderId: 'P10', targetId: 'P3', declaredClaim: 'evil' }] });
    expect(oberonHideNowWC(T({ wcOberonHideWC: 1 }), o, true)).toBe(false);
    expect(oberonHideNowWC(T({ wcOberonHideWC: 2 }), o, true)).toBe(true);
  });
  it('ForwardAgent: the knob turns Oberon\'s fail into a success', () => {
    const agent = (t: AgentTuning) => new ForwardAgent('P8', new HeuristicAgent('P8', undefined, undefined, t));
    expect(withSeededRandom('wc-obe', () => agent(T()).act(obe()))).toEqual({ type: 'quest_vote', vote: 'fail' });
    expect(withSeededRandom('wc-obe', () => agent(T({ wcOberonHideWC: 1 })).act(obe()))).toEqual({ type: 'quest_vote', vote: 'success' });
  });
});

// Loyal P1 holds the first lake at 0:2; the R2 mission went on P3's proposal → R3's tail leader is P8.
function lake(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P1', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 2, currentLeader: 'P3', gamePhase: 'team_select', failCount: 0,
    questResults: ['fail', 'fail'],
    questHistory: [
      { round: 1, team: ['P2', 'P5', 'P8'], result: 'fail', failCount: 1 },
      { round: 2, team: ['P3', 'P4', 'P6', 'P9'], result: 'fail', failCount: 1 },
    ],
    voteHistory: [
      { round: 1, attempt: 1, leader: 'P1', team: ['P1', 'P2', 'P3'], approved: false, votes: {} },
      { round: 1, attempt: 2, leader: 'P2', team: ['P2', 'P5', 'P8'], approved: true, votes: {} },
      { round: 2, attempt: 1, leader: 'P3', team: ['P3', 'P4', 'P6', 'P9'], approved: true, votes: {} },
    ],
    proposedTeam: [], lakeHistory: [], myLakeResults: [],
    ...over,
  } as unknown as PlayerObservation;
}

describe('wcTailLakeWC (gap 7: lake the next tail leader when red is at match point)', () => {
  const valid = ['P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9'];
  it('next tail after the mission = approved leader + 5', () => {
    expect(nextTailAfterMissionWC(lake())).toBe('P8');
  });
  it('suspect enough → lake him; off, Merlin, 1:1, not lakeable → null', () => {
    expect(tailLakeTargetWC(T({ wcTailLakeWC: 0.05 }), lake(), valid)).toBe('P8');
    expect(tailLakeTargetWC(T({ wcTailLakeWC: 0.95 }), lake(), valid)).toBeNull();
    expect(tailLakeTargetWC(T(), lake(), valid)).toBeNull();
    expect(tailLakeTargetWC(T({ wcTailLakeWC: 0.05 }), lake({ myRole: 'merlin' }), valid)).toBeNull();
    expect(tailLakeTargetWC(T({ wcTailLakeWC: 0.05 }), lake({ questResults: ['success', 'fail'] }), valid)).toBeNull();
    expect(tailLakeTargetWC(T({ wcTailLakeWC: 0.05 }), lake(), valid.filter((x) => x !== 'P8'))).toBeNull();
  });
  it('LakePolicy: the knob picks the tail leader', () => {
    expect(pickLakeTargetForTeam('good', lake(), valid, T({ wcTailLakeWC: 0.05 }))).toBe('P8');
  });
});

// Loyal P1 off the team. R1 P2 P3 P4 failed (one fail). R2 attempt 2 (failCount 1), P7 leads: washed → next tail P2 (P7 + 5);
// kept → R2 tail P10, next tail P5. P2 sat on the failed R1 team, P5 did not.
function dt(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P1', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 2, currentLeader: 'P7', gamePhase: 'team_vote', failCount: 1,
    questResults: ['fail'],
    questHistory: [{ round: 1, team: ['P2', 'P3', 'P4'], result: 'fail', failCount: 1 }],
    voteHistory: [], proposedTeam: ['P5', 'P6', 'P7', 'P8'], lakeHistory: [], myLakeResults: [],
    ...over,
  } as unknown as PlayerObservation;
}

describe('wcDoubleTailWC (gap 6: count the double tail before washing)', () => {
  it('a more suspect next tail after the wash → black', () => {
    expect(doubleTailBlackWC(T({ wcDoubleTailWC: 0.05 }), dt(), true)).toBe(true);
    expect(doubleTailBlackWC(T({ wcDoubleTailWC: 0.9 }), dt(), true)).toBe(false);
    expect(doubleTailBlackWC(T(), dt(), true)).toBe(false);
    expect(doubleTailBlackWC(T({ wcDoubleTailWC: 0.05 }), dt(), false)).toBe(false);
    expect(doubleTailBlackWC(T({ wcDoubleTailWC: 0.05 }), dt({ proposedTeam: ['P1', 'P6', 'P7', 'P8'] }), true)).toBe(false);
    expect(doubleTailBlackWC(T({ wcDoubleTailWC: 0.05 }), dt({ myRole: 'merlin' }), true)).toBe(false);
    expect(doubleTailBlackWC(T({ wcDoubleTailWC: 0.05 }), dt({ failCount: 4 }), true)).toBe(false);
  });
});

// Assassin P9 (sees P3, P6). P1 proposes clean P1 P2 P4 first (source); P5 copies it as P5 P2 P4 (follower).
function src(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P9', myRole: 'assassin', myTeam: 'evil', playerCount: 10, allPlayerIds: IDS, knownEvils: ['P3', 'P6'],
    currentRound: 5, currentLeader: 'P1', gamePhase: 'assassination', failCount: 0,
    questResults: ['success', 'success', 'success'], questHistory: [],
    voteHistory: [
      { round: 1, attempt: 1, leader: 'P1', team: ['P1', 'P2', 'P4'], approved: false, votes: {} },
      { round: 1, attempt: 2, leader: 'P2', team: ['P2', 'P3', 'P6'], approved: false, votes: {} },
      { round: 1, attempt: 3, leader: 'P5', team: ['P5', 'P2', 'P4'], approved: true, votes: {} },
    ],
    proposedTeam: [], lakeHistory: [], myLakeResults: [],
    ...over,
  } as unknown as PlayerObservation;
}

describe('wcSourceReadWC (gap 9: the source is Merlin, the follower is not)', () => {
  it('counts sources and followers', () => {
    const c = sourceCountsWC(src());
    expect(c.get('P1')).toEqual({ source: 1, follow: 0 });
    expect(c.get('P5')).toEqual({ source: 0, follow: 1 });
    expect(c.has('P2')).toBe(false);
  });
  it('a pure follower target → the source; otherwise unchanged', () => {
    expect(sourceReadTargetWC(T({ wcSourceReadWC: 1 }), src(), 'P5')).toBe('P1');
    expect(sourceReadTargetWC(T({ wcSourceReadWC: 1 }), src(), 'P1')).toBeNull();
    expect(sourceReadTargetWC(T({ wcSourceReadWC: 1 }), src(), 'P7')).toBeNull();
    expect(sourceReadTargetWC(T(), src(), 'P5')).toBeNull();
  });
  it('never picks a red from the full evil roster (Oberon is unseen mid-game)', () => {
    // P1 is Oberon: the only source is red → no swap.
    expect(sourceReadTargetWC(T({ wcSourceReadWC: 1 }), src({ allEvilIds: ['P1', 'P3', 'P6', 'P9'] } as Partial<PlayerObservation>), 'P5')).toBeNull();
  });
});
