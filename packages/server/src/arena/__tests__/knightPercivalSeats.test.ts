/**
 * AI騎士 殘差層／心情／簡單判斷換掉的隊也守派西的姆指規則（#545 (b)，`blueTeamBreach` → `percivalSeatRulesBreach`）：
 *   1-1 當隊長（`percivalR1Seats`）：不派姆指、不夾姆指、不派 1-1 禁組（`percivalR1TeamLegal`）；
 *   第 1 局其他提議（`percivalNoThumbsR1`）：不派姆指，`percivalR1ThumbOnThumb` 的例外姆指可以。
 * 依據：docs/avalon-wiki/角色/派西維爾.md〈派西維爾要點〉。
 */
import { describe, expect, it } from 'vitest';
import type { PlayerObservation, VoteRecord } from '../../ai/types';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../../ai/AgentTuning';
import { withSeededRandom } from '../../ai/benchmark/agreement';
import { percivalR1TeamLegal, percivalSeatRulesBreach } from '../../ai/PercivalR1Lead';
import { ironFixTeam } from '../../ai/IronGate';
import { HeuristicAgent } from '../../ai/HeuristicAgent';
import { KnightAgent, blueTeamBreach, guardedKnightTeam, residualTeam, type KnightPolicy } from '../knightAgent';
import { RESIDUAL_VERSION, ResidualPolicy, type RankedTeam } from '../residual';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const PROD: AgentTuning = { ...DEFAULT_AGENT_TUNING };
const LEAD_OFF: AgentTuning = { ...DEFAULT_AGENT_TUNING, percivalR1Seats: 0 };

/** 派西 P1 當 1-1 隊長，姆指 P2（+1）、P5（+4）。 */
function lead(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P1', myRole: 'percival', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [], knownWizards: ['P2', 'P5'],
    currentRound: 1, currentLeader: 'P1', failCount: 0, questResults: [], gamePhase: 'team_select', voteHistory: [], questHistory: [],
    proposedTeam: [], lakeHistory: [], myLakeResults: [], ...over,
  } as PlayerObservation;
}

const vote = (attempt: number, leader: string, team: string[]): VoteRecord => ({ round: 1, attempt, leader, team, approved: false, votes: {} });

function stubPolicy(teams: string[][]): KnightPolicy {
  const base = new ResidualPolicy({ version: RESIDUAL_VERSION }, DEFAULT_AGENT_TUNING);
  const rank = (engineTeam: readonly string[], top = 3): RankedTeam[] =>
    [...teams, [...engineTeam]].slice(0, top).map((team) => ({ team: [...team], p: 1 / top }));
  return Object.assign(Object.create(base) as KnightPolicy, {
    rankTeams: (_o: PlayerObservation, engineTeam: readonly string[], top?: number) => rank(engineTeam, top),
    team: (_o: PlayerObservation, engineTeam: readonly string[]) => rank(engineTeam, 1)[0].team,
    teamScores: (_o: PlayerObservation, engineTeam: readonly string[], top: number) => rank(engineTeam, top).map(({ team }, i) => ({ team, z: -i })),
  });
}

const SANDWICH = ['P1', 'P4', 'P6']; // P4、P6 夾住姆指 P5
const THUMB = ['P1', 'P5', 'P7'];
const key = (t: readonly string[]): string => [...t].sort().join(',');

/** 一支守規則、又不是 SANDWICH／THUMB 的 1-1 隊（避開 1-1 禁組）。 */
function legalTeams(o: PlayerObservation): string[][] {
  const out: string[][] = [];
  for (let a = 2; a <= 10; a++) for (let b = a + 1; b <= 10; b++) {
    const t = ['P1', `P${a}`, `P${b}`];
    if (percivalR1TeamLegal(o, t)) out.push(t);
  }
  return out;
}

describe('percivalSeatRulesBreach', () => {
  it('1-1 lead: thumb and sandwich both breach; a legal team does not', () => {
    const o = lead();
    const [legal] = legalTeams(o);
    expect(percivalSeatRulesBreach(PROD, o, SANDWICH)).toBe(true);
    expect(percivalSeatRulesBreach(PROD, o, THUMB)).toBe(true);
    expect(percivalSeatRulesBreach(PROD, o, legal)).toBe(false);
  });

  it('lead layer off: thumbs still breach (percivalNoThumbsR1), a sandwich is not this seat\'s rule', () => {
    const o = lead();
    expect(percivalSeatRulesBreach(LEAD_OFF, o, THUMB)).toBe(true);
    expect(percivalSeatRulesBreach(LEAD_OFF, o, SANDWICH)).toBe(false);
    // Both switches off: the engine still drops thumbs on the game's first proposal (HeuristicAgent R1P1 branch) …
    expect(percivalSeatRulesBreach({ ...LEAD_OFF, percivalNoThumbsR1: false }, o, THUMB)).toBe(true);
    // … but not on a later R1 proposal.
    const later = lead({ failCount: 1, voteHistory: [vote(1, 'P9', ['P9', 'P8', 'P7'])] });
    expect(percivalSeatRulesBreach({ ...LEAD_OFF, percivalNoThumbsR1: false }, later, THUMB)).toBe(false);
    expect(percivalSeatRulesBreach(LEAD_OFF, later, THUMB)).toBe(true);
  });

  it('5-player first proposal (both thumb switches inactive): matches the engine, which still drops thumbs (Codex review of #546)', () => {
    const IDS5 = ['P1', 'P2', 'P3', 'P4', 'P5'];
    const o = lead({ playerCount: 5, allPlayerIds: IDS5, questTeamSizes: [2, 3, 2, 3, 3] });
    const engine = new HeuristicAgent('P1', undefined, undefined, PROD).act(o);
    if (engine.type !== 'team_select') throw new Error('expected a team');
    expect(engine.teamIds.filter((id) => id === 'P2' || id === 'P5')).toEqual([]);
    expect(percivalSeatRulesBreach(PROD, o, ['P1', 'P2'])).toBe(true);
    expect(blueTeamBreach(PROD, o, ['P1', 'P2'], ['P1', 'P4'])).toBe(true);
    expect(blueTeamBreach(PROD, o, ['P1', 'P3'], ['P1', 'P4'])).toBe(false);
    // A thumb the engine's own team already carries (e.g. put there by the iron gate) is not swapped "back in".
    expect(percivalSeatRulesBreach(PROD, o, ['P1', 'P2'], ['P1', 'P2'])).toBe(false);
    // Later 5-player R1 proposal: the engine has no thumb rule there → neither does the guard.
    const later = lead({ playerCount: 5, allPlayerIds: IDS5, failCount: 1, voteHistory: [vote(1, 'P4', ['P4', 'P3'])] });
    expect(percivalSeatRulesBreach(PROD, later, ['P1', 'P2'])).toBe(false);
  });

  it('with the engine team (every knight path): no thumb the engine left out, whichever engine path chose it (Codex review of #546)', () => {
    // 6 players, both switches off: the engine may take a thumb itself; an override may drop it but not add / swap in the other one.
    const IDS6 = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
    const off = { ...LEAD_OFF, percivalNoThumbsR1: false };
    const o = lead({ playerCount: 6, allPlayerIds: IDS6, knownWizards: ['P2', 'P3'] });
    expect(percivalSeatRulesBreach(off, o, ['P1', 'P2'], ['P1', 'P2'])).toBe(false);
    expect(percivalSeatRulesBreach(off, o, ['P1', 'P4'], ['P1', 'P2'])).toBe(false);
    expect(percivalSeatRulesBreach(off, o, ['P1', 'P3'], ['P1', 'P2'])).toBe(true);
    // Later R1 proposal where the engine left its predicted Morgana (P3) out: the override cannot bring her back.
    const later = lead({ playerCount: 6, allPlayerIds: IDS6, knownWizards: ['P2', 'P3'], failCount: 1, voteHistory: [vote(1, 'P6', ['P6', 'P4'])] });
    expect(blueTeamBreach(off, later, ['P1', 'P3'], ['P1', 'P2'])).toBe(true);
    // Round 2+: not this rule.
    expect(percivalSeatRulesBreach(off, { ...later, currentRound: 2 }, ['P1', 'P3'], ['P1', 'P2'])).toBe(false);
  });

  it("only Percival's own team proposal: voting on another leader's team is never a seat-rule breach (Gemini review of #546)", () => {
    expect(percivalSeatRulesBreach(PROD, lead({ currentLeader: 'P9' }), THUMB)).toBe(false);
    expect(percivalSeatRulesBreach(PROD, lead({ gamePhase: 'team_vote' } as Partial<PlayerObservation>), THUMB)).toBe(false);
  });

  it('lone thumb (Morgana off): excluded on the first proposal unless percivalNoThumbsR1 marks it a certain Merlin', () => {
    const o = lead({ knownWizards: ['P2'] });
    const off = { ...LEAD_OFF, percivalNoThumbsR1: false };
    expect(percivalSeatRulesBreach(off, o, ['P1', 'P2', 'P7'])).toBe(true);
    expect(percivalSeatRulesBreach({ ...off, percivalNoThumbsR1: true }, o, ['P1', 'P2', 'P7'])).toBe(false);
  });

  it('later R1 proposal: only the thumb-on-thumb exception thumb may go on', () => {
    // Morgana/Merlin P2 put P5 on her own R1 team → P5 is the exception, P2 never.
    const o = lead({ failCount: 1, currentLeader: 'P1', voteHistory: [vote(1, 'P2', ['P2', 'P5', 'P8'])] });
    expect(percivalSeatRulesBreach(PROD, o, ['P1', 'P5', 'P7'])).toBe(false);
    expect(percivalSeatRulesBreach(PROD, o, ['P1', 'P2', 'P7'])).toBe(true);
    expect(percivalSeatRulesBreach({ ...PROD, percivalR1ThumbOnThumb: false }, o, ['P1', 'P5', 'P7'])).toBe(true);
  });

  it('not a blue Percival or not R1 → never', () => {
    expect(percivalSeatRulesBreach(PROD, lead({ myRole: 'loyal' }), THUMB)).toBe(false);
    expect(percivalSeatRulesBreach(PROD, lead({ currentRound: 2 }), THUMB)).toBe(false);
    expect(percivalSeatRulesBreach(PROD, lead({ seatTeam: 'evil' } as Partial<PlayerObservation>), THUMB)).toBe(false);
  });
});

describe('knight layers keep the Percival seat rules', () => {
  it('blueTeamBreach (residual, mood and shallow guards) flags a sandwich / thumb swap on 1-1', () => {
    const o = lead();
    const [legal] = legalTeams(o);
    expect(blueTeamBreach(PROD, o, SANDWICH, legal)).toBe(true);
    expect(blueTeamBreach(PROD, o, THUMB, legal)).toBe(true);
    expect(blueTeamBreach(PROD, o, legal, legal)).toBe(false);
  });

  it('residualTeam skips the sandwich and thumb teams for the next legal one', () => {
    const o = lead();
    const [engine, other] = legalTeams(o);
    expect(key(residualTeam(stubPolicy([SANDWICH, THUMB, other]), PROD, o, engine))).toBe(key(other));
    // Nothing legal ranked → the engine's team.
    expect(residualTeam(stubPolicy([SANDWICH, THUMB, SANDWICH, THUMB]), PROD, o, engine)).toEqual(engine);
  });

  it('KnightAgent.act: a residual layer that ranks a sandwich first still submits a legal 1-1 team', () => {
    for (let i = 0; i < 30; i++) {
      const o = lead();
      const k = new KnightAgent('P1', PROD, { version: RESIDUAL_VERSION });
      (k as unknown as { residualPolicy: KnightPolicy }).residualPolicy = stubPolicy([SANDWICH, THUMB]);
      const a = withSeededRandom(`knight-p1l-${i}`, () => k.act(o));
      if (a.type !== 'team_select') throw new Error('expected a team');
      expect(percivalR1TeamLegal(o, a.teamIds)).toBe(true);
    }
  });

  it('the final iron-logic rewrite does not bring a thumb back (Codex review of #546: swapped R1, 2nd proposal)', () => {
    // Seat ids as in the review's reproduction (the gate breaks ties by a hash of the ids).
    const X = IDS.map((id) => `${id}x0`);
    const [p1, p2, p3, p4, p5, p6, p7, p8, p9] = X;
    // P1 approved P4's off-team [P2,P4,P5,P6]; P1's own team must then stay consistent with that endorsement (iron logic).
    const o = lead({
      myPlayerId: p1, currentLeader: p1, allPlayerIds: X, knownWizards: [p2, p3], failCount: 1, questTeamSizes: [4, 3, 4, 5, 5],
      voteHistory: [{ round: 1, attempt: 1, leader: p4, team: [p2, p4, p5, p6], approved: false, votes: { [p1]: true } }],
    });
    const engine = [p1, p4, p5, p7];
    const candidate = [p1, p7, p8, p9];
    expect(blueTeamBreach(PROD, o, candidate, engine)).toBe(false);
    const fixed = ironFixTeam(o, candidate);
    expect(fixed).not.toEqual(candidate); // the iron gate does rewrite it…
    expect(fixed.filter((id) => id === p2 || id === p3)).toEqual([]); // …without adding a thumb
    const team = guardedKnightTeam(stubPolicy([candidate]), PROD, o, engine);
    expect(percivalSeatRulesBreach(PROD, o, team)).toBe(false);
  });

  it('the final iron-logic rewrite does not add a lone thumb (Morgana off = Merlin) when a thumb-free repair exists (Codex review of #546)', () => {
    const X = IDS.map((id) => `${id}x0`);
    const [p1, p2, p4, p5, p6, p7, p8, p9] = [X[0], X[1], X[3], X[4], X[5], X[6], X[7], X[8]];
    const o = lead({
      myPlayerId: p1, currentLeader: p1, allPlayerIds: X, knownWizards: [p2], failCount: 1, questTeamSizes: [4, 3, 4, 5, 5],
      voteHistory: [{ round: 1, attempt: 1, leader: p4, team: [p2, p4, p5, p6], approved: false, votes: { [p1]: true } }],
    });
    const candidate = [p1, p7, p8, p9];
    const fixed = ironFixTeam(o, candidate);
    expect(fixed).not.toEqual(candidate);
    expect(fixed).not.toContain(p2);
    expect(ironFixTeam(o, fixed)).toEqual(fixed); // already iron-clean
  });
});
