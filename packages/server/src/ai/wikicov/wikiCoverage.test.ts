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

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const T = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });

describe('wikicov flags', () => {
  it('every key is in the tuning tables and defaults off in both', () => {
    for (const k of WIKICOV_TUNING_KEYS_WC) {
      expect(AGENT_TUNING_KEYS).toContain(k);
      expect(DEFAULT_AGENT_TUNING[k]).toBe(0);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
      expect(WIKICOV_DEFAULTS_WC[k]).toBe(0);
    }
    expect(describeAgentTuning(DEFAULT_AGENT_TUNING)).not.toContain('WC=');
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
    expect(rbrR4TeamWC(T(), rbr(), team, () => true)).toBeNull();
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
});
