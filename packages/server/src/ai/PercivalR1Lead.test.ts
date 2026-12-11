/**
 * 派西 1-1 當隊長的派法（`AgentTuning.percivalR1Seats`，PercivalR1Lead.ts；Edward 2026-12-10 Spot 1 校正，
 * `docs/ai/PERCIVAL_CALIBRATION.md`）。假局面，走正式路徑（`HeuristicAgent.act` → ForwardAgent → 這一層 → 鐵邏輯）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, describeAgentTuning, parseTuningFlag } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { withSeededRandom } from './benchmark/agreement';
import { replayRule } from './explain';
import {
  PERCIVAL_R1_SPILL_BASE, PERCIVAL_R1_SPILL_FAR, PERCIVAL_R1_SPILL_NEAR, isPercivalR1SpillLeaderVote, percivalR1LeadApplies, percivalR1Pick, percivalR1SpillProb,
  percivalR1TeamLegal, percivalR1TeamSize, sandwichesThumb,
} from './PercivalR1Lead';
import type { PlayerObservation, VoteRecord } from './types';

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];

function lead(thumbs: [string, string], partial: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P1', myRole: 'percival', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [], knownWizards: thumbs,
    currentRound: 1, currentLeader: 'P1', failCount: 0, questResults: [], gamePhase: 'team_select', voteHistory: [], questHistory: [],
    proposedTeam: [], lakeHistory: [], ...partial,
  } as PlayerObservation;
}

function teams(thumbs: [string, string], seeds: number, tuning: Record<string, unknown> = {}, partial: Partial<PlayerObservation> = {}): string[][] {
  return Array.from({ length: seeds }, (_, i) => withSeededRandom(`p1l-${thumbs.join('')}-${i}`, () => {
    const a = new HeuristicAgent('P1', undefined, undefined, tuning).act(lead(thumbs, partial));
    if (a.type !== 'team_select') throw new Error('expected a team');
    return a.teamIds;
  }));
}

describe('percivalR1Seats: switch', () => {
  it('on in the default (Edward「當然是全套用」), flag 0/1, described', () => {
    expect(DEFAULT_AGENT_TUNING.percivalR1Seats).toBe(1);
    expect(parseTuningFlag('percivalR1Seats')).toEqual({ percivalR1Seats: 1 });
    expect(parseTuningFlag('percivalR1Seats=0')).toEqual({ percivalR1Seats: 0 });
    expect(() => parseTuningFlag('percivalR1Seats=2')).toThrow();
    expect(describeAgentTuning(DEFAULT_AGENT_TUNING)).toContain('percivalR1Seats=1');
  });

  it('acts only on a blue Percival leading 1-1 of a 10-player game with two thumbs', () => {
    const t = DEFAULT_AGENT_TUNING;
    expect(percivalR1LeadApplies(t, lead(['P4', 'P8']))).toBe(true);
    expect(percivalR1LeadApplies({ ...t, percivalR1Seats: 0 }, lead(['P4', 'P8']))).toBe(false);
    const v: VoteRecord = { round: 1, attempt: 1, leader: 'P10', team: ['P10', 'P1', 'P2'], approved: false, votes: {} };
    expect(percivalR1LeadApplies(t, lead(['P4', 'P8'], { voteHistory: [v], failCount: 1 }))).toBe(false);
    expect(percivalR1LeadApplies(t, lead(['P4', 'P8'], { currentRound: 2 }))).toBe(false);
    expect(percivalR1LeadApplies(t, lead(['P4', 'P8'], { knownWizards: ['P4'] }))).toBe(false);
    expect(percivalR1LeadApplies(t, lead(['P4', 'P8'], { myRole: 'loyal' }))).toBe(false);
    expect(percivalR1LeadApplies(t, lead(['P4', 'P8'], { playerCount: 9, allPlayerIds: IDS.slice(0, 9) }))).toBe(false);
    expect(percivalR1LeadApplies(t, lead(['P4', 'P8'], { gamePhase: 'team_vote' }))).toBe(false);
    expect(percivalR1LeadApplies(t, lead(['P4', 'P8'], { currentLeader: 'P2' }))).toBe(false);
    expect(percivalR1LeadApplies(t, lead(['P4', 'P8'], { failCount: 1 }))).toBe(false);
    expect(percivalR1LeadApplies(t, lead(['P4', 'P4']))).toBe(false);
  });
});

describe('Spot 1（派西 1 家、姆指 4、8、1-1 隊長）', () => {
  const picked = teams(['P4', 'P8'], 300);

  it('「100% 不會派 4 和 8」', () => {
    for (const t of picked) {
      expect(t).toHaveLength(3);
      expect(t).not.toContain('P4');
      expect(t).not.toContain('P8');
    }
  });

  it('7、9 不同時派（夾 8）；3、5 不同時派（夾 4）', () => {
    for (const t of picked) {
      expect(t.includes('P7') && t.includes('P9')).toBe(false);
      expect(t.includes('P3') && t.includes('P5')).toBe(false);
    }
  });

  it('shapes: self + two, or 外灑 with three non-thumbs; 外灑 rate around 10%', () => {
    const spill = picked.filter((t) => !t.includes('P1'));
    expect(spill.length / picked.length).toBeGreaterThan(0.04);
    expect(spill.length / picked.length).toBeLessThan(0.18);
    // 不外灑：主要是「1 ＋ 7／9 ＋ 3／6」（3、6 都上也可以）。
    const core = picked.filter((t) => t.includes('P1') && t.every((id) => ['P1', 'P3', 'P6', 'P7', 'P9'].includes(id)));
    expect(core.length / (picked.length - spill.length)).toBeGreaterThan(0.7);
    // 外灑：主要是「3、6 ＋ 7 或 9」。
    const spillCore = spill.filter((t) => t.includes('P3') && t.includes('P6'));
    expect(spillCore.length).toBeGreaterThan(spill.length / 3);
  });

  it('下一個隊長（2）、5、0 低頻', () => {
    for (const id of ['P2', 'P5', 'P10']) expect(picked.filter((t) => t.includes(id)).length / picked.length).toBeLessThan(0.12);
  });
});

describe('外灑 by thumb position（Edward：「外灑可能性 B 最高，A 次之，C 最低」）', () => {
  const rate = (th: [string, string], seeds: number): number => teams(th, seeds).filter((t) => !t.includes('P1')).length / seeds;

  it('rule: both thumbs in the next three seats 20%, both in the previous three 3%, otherwise 10%', () => {
    expect(PERCIVAL_R1_SPILL_NEAR).toBe(0.2);
    expect(PERCIVAL_R1_SPILL_FAR).toBe(0.03);
    expect(PERCIVAL_R1_SPILL_BASE).toBe(0.1);
    for (const o of [[1, 2], [1, 3], [2, 3]] as [number, number][]) expect(percivalR1SpillProb(o)).toBe(PERCIVAL_R1_SPILL_NEAR);
    for (const o of [[7, 8], [7, 9], [8, 9]] as [number, number][]) expect(percivalR1SpillProb(o)).toBe(PERCIVAL_R1_SPILL_FAR);
    for (const o of [[3, 7], [1, 9], [3, 4], [6, 7]] as [number, number][]) expect(percivalR1SpillProb(o)).toBe(PERCIVAL_R1_SPILL_BASE);
  });

  it('B（姆指 2、3）> A（姆指 4、8）> C（姆指 9、0）on the production path', () => {
    const b = rate(['P2', 'P3'], 400);
    const a = rate(['P4', 'P8'], 400);
    const c = rate(['P9', 'P10'], 400);
    expect(b).toBeGreaterThan(a);
    expect(a).toBeGreaterThan(c);
    expect(b).toBeGreaterThan(0.12);
    expect(c).toBeLessThan(0.07);
  });

  it('every thumb pair: no thumb, no sandwich, right size (pure picker, 60 draws each)', () => {
    let seed = 1;
    const rand = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let x = 1; x < 10; x++) for (let y = x + 1; y < 10; y++) {
      for (let i = 0; i < 60; i++) {
        const p = percivalR1Pick(10, 3, [x, y], undefined, rand);
        expect(p).not.toBeNull();
        expect(p!.offsets).toHaveLength(3);
        expect(p!.offsets.includes(x) || p!.offsets.includes(y)).toBe(false);
        expect(sandwichesThumb(p!.offsets, [x, y], 10)).toBe(false);
        expect(p!.spill).toBe(!p!.offsets.includes(0));
      }
    }
  });

  it('banned 1-1 seat combos (123 / 150 / 234 / 678) never come out of the production path', () => {
    for (const th of [['P7', 'P9'], ['P6', 'P9'], ['P5', 'P9']] as [string, string][]) {
      for (const t of teams(th, 150)) {
        const key = t.map((id) => { const i = IDS.indexOf(id); return i === 9 ? '0' : String(i + 1); }).sort().join('');
        expect(['123', '015', '234', '678']).not.toContain(key);
      }
    }
  });
});

describe('the leader vote on his own 外灑 team', () => {
  it('is recognised (the R1–R2 zero-anomaly exception) and approved', () => {
    const o = lead(['P4', 'P8'], { gamePhase: 'team_vote', proposedTeam: ['P3', 'P6', 'P7'] });
    expect(isPercivalR1SpillLeaderVote(o)).toBe(true);
    expect(isPercivalR1SpillLeaderVote({ ...o, proposedTeam: ['P1', 'P3', 'P6'] })).toBe(false);
    expect(isPercivalR1SpillLeaderVote({ ...o, myRole: 'loyal' })).toBe(false);
    expect(isPercivalR1SpillLeaderVote({ ...o, gamePhase: 'team_select', proposedTeam: [] })).toBe(false);
    expect(isPercivalR1SpillLeaderVote({ ...o, proposedTeam: [] })).toBe(false);
    expect(isPercivalR1SpillLeaderVote({ ...o, playerCount: 9, allPlayerIds: IDS.slice(0, 9) })).toBe(false);
    expect(isPercivalR1SpillLeaderVote({ ...o, knownWizards: ['P4'] })).toBe(false);
    // Only a spill team the picker itself could produce: no thumb, no sandwiched thumb.
    expect(isPercivalR1SpillLeaderVote({ ...o, proposedTeam: ['P3', 'P4', 'P6'] })).toBe(false);  // thumb P4
    expect(isPercivalR1SpillLeaderVote({ ...o, proposedTeam: ['P3', 'P5', 'P6'] })).toBe(false);  // P3+P5 sandwich P4
    expect(isPercivalR1SpillLeaderVote({ ...o, proposedTeam: ['P6', 'P7', 'P9'] })).toBe(false);  // P7+P9 sandwich P8
    expect(isPercivalR1SpillLeaderVote({ ...o, publicLoyalView: true })).toBe(false);
    expect(isPercivalR1SpillLeaderVote({ ...o, proposedTeam: ['P3'] })).toBe(false);  // not a 3-seat R1 team
    expect(isPercivalR1SpillLeaderVote({ ...o, proposedTeam: ['P3', 'P3', 'P6'] })).toBe(false);  // repeated seat
    expect(isPercivalR1SpillLeaderVote({ ...o, knownWizards: ['P4', 'P4'] })).toBe(false);
    const a = new HeuristicAgent('P1').act(o);
    expect(a).toEqual({ type: 'team_vote', vote: true });
  });
});

describe('the proposal explanation (explain.replayRule)', () => {
  it('names the 1-1 Percival rule and checks the real team instead of crediting the old rule', () => {
    const o = lead(['P4', 'P8']);
    const agent = new HeuristicAgent('P1');
    const self = replayRule(o, agent, { type: 'team_select', teamIds: ['P1', 'P3', 'P7'] }, { forwardActive: true });
    expect(self?.rule).toContain('percivalR1Seats');
    expect(self?.mismatch).toBe(false);
    const spill = replayRule(o, agent, { type: 'team_select', teamIds: ['P3', 'P6', 'P7'] }, { forwardActive: true });
    expect(spill?.rule).toContain('外灑');
    expect(spill?.mismatch).toBe(false);
    // A team the rule can never pick (a thumb on it, or both of a thumb's neighbours) is a mismatch.
    expect(replayRule(o, agent, { type: 'team_select', teamIds: ['P1', 'P4', 'P6'] }, { forwardActive: true })?.mismatch).toBe(true);
    expect(replayRule(o, agent, { type: 'team_select', teamIds: ['P1', 'P7', 'P9'] }, { forwardActive: true })?.mismatch).toBe(true);
    expect(replayRule(o, agent, { type: 'team_select', teamIds: ['P3', 'P3', 'P6'] }, { forwardActive: true })?.mismatch).toBe(true);
  });
});

/** 房主開 `swapR1R2`：10 人局第 1 局是 4 人車（引擎的人數 `questTeamSizes`），上游層照表只給 3 人。 */
describe('swapR1R2 room: 10-player R1 is a 4-seat team', () => {
  const SWAP = { questTeamSizes: [4, 3, 4, 5, 5] };

  it('team size comes from the game rules, not the upstream team', () => {
    expect(percivalR1TeamSize(lead(['P4', 'P8']))).toBe(3);
    expect(percivalR1TeamSize(lead(['P4', 'P8'], { questTeamSizes: [3, 4, 4, 5, 5] }))).toBe(3);
    expect(percivalR1TeamSize(lead(['P4', 'P8'], SWAP))).toBe(4);
  });

  it('production path: 4 distinct seats, no thumb, no sandwich, 外灑 still happens', () => {
    for (const th of [['P4', 'P8'], ['P2', 'P3'], ['P9', 'P10'], ['P3', 'P5']] as [string, string][]) {
      const picked = teams(th, 200, {}, SWAP);
      const [x, y] = th.map((id) => IDS.indexOf(id));
      for (const t of picked) {
        expect(t).toHaveLength(4);
        expect(new Set(t).size).toBe(4);
        expect(t.some((id) => th.includes(id))).toBe(false);
        expect(sandwichesThumb(t.map((id) => IDS.indexOf(id)), [x, y], 10)).toBe(false);
        expect(percivalR1TeamLegal(lead(th, SWAP), t)).toBe(true);
      }
      if (th[0] === 'P2') expect(picked.some((t) => !t.includes('P1'))).toBe(true);
    }
  });

  it('pure picker at size 4: every thumb pair, right size, no thumb, no sandwich', () => {
    let seed = 7;
    const rand = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let x = 1; x < 10; x++) for (let y = x + 1; y < 10; y++) {
      for (let i = 0; i < 40; i++) {
        const p = percivalR1Pick(10, 4, [x, y], undefined, rand);
        expect(p).not.toBeNull();
        expect(p!.offsets).toHaveLength(4);
        expect(new Set(p!.offsets).size).toBe(4);
        expect(p!.offsets.includes(x) || p!.offsets.includes(y)).toBe(false);
        expect(sandwichesThumb(p!.offsets, [x, y], 10)).toBe(false);
        expect(p!.spill).toBe(!p!.offsets.includes(0));
      }
    }
  });

  it('3-seat rooms are unchanged: the same seeds give the same teams with or without the standard sizes', () => {
    for (const th of [['P4', 'P8'], ['P2', 'P3'], ['P9', 'P10']] as [string, string][]) {
      expect(teams(th, 60, {}, { questTeamSizes: [3, 4, 4, 5, 5] })).toEqual(teams(th, 60));
    }
  });

  it('the leader-vote exception accepts a legal 4-seat 外灑 team and rejects a 3-seat one', () => {
    const o = lead(['P4', 'P8'], { ...SWAP, gamePhase: 'team_vote', proposedTeam: ['P2', 'P3', 'P6', 'P7'] });
    expect(isPercivalR1SpillLeaderVote(o)).toBe(true);
    expect(isPercivalR1SpillLeaderVote({ ...o, proposedTeam: ['P3', 'P6', 'P7'] })).toBe(false);  // wrong size for this room
    expect(isPercivalR1SpillLeaderVote({ ...o, proposedTeam: ['P2', 'P3', 'P4', 'P6'] })).toBe(false);  // thumb P4
    expect(isPercivalR1SpillLeaderVote({ ...o, proposedTeam: ['P3', 'P5', 'P6', 'P7'] })).toBe(false);  // P3+P5 sandwich P4
    expect(isPercivalR1SpillLeaderVote({ ...o, proposedTeam: ['P2', 'P3', 'P3', 'P6'] })).toBe(false);  // repeated seat
    expect(new HeuristicAgent('P1').act(o)).toEqual({ type: 'team_vote', vote: true });
  });

  it('the explanation checks the 4-seat team against the rules (forward reasoning still sizes from the table)', () => {
    const o = lead(['P4', 'P8'], SWAP);
    const agent = new HeuristicAgent('P1');
    const self = replayRule(o, agent, { type: 'team_select', teamIds: ['P1', 'P3', 'P6', 'P7'] }, { forwardActive: true });
    expect(self?.rule).toContain('percivalR1Seats');
    expect(self?.mismatch).toBe(false);
    const spill = replayRule(o, agent, { type: 'team_select', teamIds: ['P2', 'P3', 'P6', 'P7'] }, { forwardActive: true });
    expect(spill?.rule).toContain('外灑');
    expect(spill?.mismatch).toBe(false);
    expect(replayRule(o, agent, { type: 'team_select', teamIds: ['P1', 'P3', 'P7'] }, { forwardActive: true })?.mismatch).toBe(true);
    expect(replayRule(o, agent, { type: 'team_select', teamIds: ['P1', 'P3', 'P4', 'P6'] }, { forwardActive: true })?.mismatch).toBe(true);
  });
});
