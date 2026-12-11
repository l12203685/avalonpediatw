/**
 * 機器人隊長的隊補到引擎人數（`BotTeamPadding.ts`，#545 (a)）：派西隊長補人絕不補姆指，第 1 局不補出夾姆指的隊；其他角色照座位順序。
 */
import { describe, expect, it } from 'vitest';
import { fitTeamToSize } from '../game/teamSize';
import { padBotTeam, padKeepsThumbRules } from './BotTeamPadding';
import { sandwichesThumb } from './PercivalR1Lead';
import { ironFixTeam, ironTeamBreach } from './IronGate';
import type { PlayerObservation } from './types';

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];

function lead(thumbs: [string, string], partial: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P1', myRole: 'percival', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [], knownWizards: thumbs,
    currentRound: 1, currentLeader: 'P1', failCount: 0, questResults: [], gamePhase: 'team_select', voteHistory: [], questHistory: [],
    proposedTeam: [], lakeHistory: [], questTeamSizes: [4, 3, 4, 5, 5], ...partial,
  } as PlayerObservation;
}

function combos<T>(xs: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  return xs.flatMap((x, i) => combos(xs.slice(i + 1), k - 1).map((rest) => [x, ...rest]));
}

const offsets = (team: readonly string[]): number[] => team.map((id) => IDS.indexOf(id));

describe('padBotTeam — Percival leader (swapR1R2 4-seat R1)', () => {
  it('the seat-order padding would add a thumb; Percival\'s padding never does and keeps the upstream pick', () => {
    const obs = lead(['P2', 'P5']);
    expect(fitTeamToSize(['P1', 'P4', 'P7'], 4, 'P1', IDS)).toContain('P2');
    const team = padBotTeam(obs, ['P1', 'P4', 'P7'], 4, 'P1', IDS);
    expect(team).toHaveLength(4);
    expect(team.slice(0, 3)).toEqual(['P1', 'P4', 'P7']);
    // P3 would sandwich P2 (P1, P3), P6 would sandwich P5 (P4, P6) → P8.
    expect(team[3]).toBe('P8');
  });

  it('every thumb-free 3-seat upstream pick, every thumb pair: no thumb padded, no new sandwich when one can be avoided', () => {
    for (const thumbs of combos(IDS.slice(1), 2) as [string, string][]) {
      const obs = lead(thumbs);
      const thumbOffs = offsets(thumbs);
      const free = IDS.filter((id) => !thumbs.includes(id));
      for (const pick of combos(free, 3)) {
        const team = padBotTeam(obs, pick, 4, 'P1', IDS);
        expect(team).toHaveLength(4);
        expect(new Set(team).size).toBe(4);
        expect(team.filter((id) => thumbs.includes(id))).toEqual([]);
        for (const id of pick) expect(team).toContain(id);
        if (!sandwichesThumb(offsets(pick), thumbOffs, 10)) {
          const avoidable = free.some((id) => !pick.includes(id) && !sandwichesThumb(offsets([...pick, id]), thumbOffs, 10));
          if (avoidable) expect(sandwichesThumb(offsets(team), thumbOffs, 10)).toBe(false);
        }
      }
    }
  });

  it('no upstream pick (agent failed): leader plus thumb-free seats', () => {
    const team = padBotTeam(lead(['P2', 'P3']), [], 4, 'P1', IDS);
    expect(team[0]).toBe('P1');
    expect(team).toHaveLength(4);
    expect(team.filter((id) => id === 'P2' || id === 'P3')).toEqual([]);
  });

  it('later rounds: still no thumb padded (sandwich check is R1 only)', () => {
    const obs = lead(['P2', 'P3'], { currentRound: 3 });
    const team = padBotTeam(obs, ['P1'], 4, 'P1', IDS);
    expect(team).toEqual(['P1', 'P4', 'P5', 'P6']);
  });

  it('an upstream thumb (e.g. the thumb-on-thumb exception) is kept; only the padded seats skip thumbs', () => {
    const team = padBotTeam(lead(['P2', 'P5'], { failCount: 1 }), ['P1', 'P5', 'P7'], 4, 'P1', IDS);
    expect(team).toContain('P5');
    expect(team).not.toContain('P2');
  });

  it('trimming never adds anyone', () => {
    expect(padBotTeam(lead(['P2', 'P5']), ['P1', 'P3', 'P4', 'P6'], 3, 'P1', IDS)).toEqual(['P1', 'P3', 'P4']);
  });
});

describe('padBotTeam — iron logic first (Codex review of #546)', () => {
  it('padding does not turn an iron-clean upstream pick into an iron breach when a clean thumb-free fill exists', () => {
    // P1 approved P10's off-team [P2,P4,P6,P7] on 1-1; on 1-2 his upstream pick [P1,P4,P8] is iron-clean.
    const obs = lead(['P2', 'P3'], {
      failCount: 1,
      voteHistory: [{ round: 1, attempt: 1, leader: 'P10', team: ['P2', 'P4', 'P6', 'P7'], approved: false, votes: { P1: true } }],
    });
    const team = padBotTeam(obs, ['P1', 'P4', 'P8'], 4, 'P1', IDS);
    expect(team.slice(0, 3)).toEqual(['P1', 'P4', 'P8']);
    expect(team.filter((id) => id === 'P2' || id === 'P3')).toEqual([]);
    expect(ironTeamBreach(obs, team)).toEqual([]);
  });
});

describe('ironFixTeam — Percival R1 thumb rules relax in order (Gemini review of #546)', () => {
  it('when every iron-clean thumb-free team sandwiches a thumb, it still adds no thumb', () => {
    // P1 approved [P2,P3,P4,P6] off-team on 1-1 (one thumb P2): every clean 4-seat team with P1 needs two of P2/P3/P4/P6,
    // and every thumb-free choice sandwiches P2 (P1,P3) or P5 (P4,P6).
    const obs = lead(['P2', 'P5'], {
      failCount: 1,
      voteHistory: [{ round: 1, attempt: 1, leader: 'P7', team: ['P2', 'P3', 'P4', 'P6'], approved: false, votes: { P1: true } }],
    });
    const candidate = ['P1', 'P7', 'P8', 'P9'];
    expect(ironTeamBreach(obs, candidate)).not.toEqual([]);
    const fixed = ironFixTeam(obs, candidate);
    expect(ironTeamBreach(obs, fixed)).toEqual([]);
    expect(fixed.filter((id) => id === 'P2' || id === 'P5')).toEqual([]);
  });
});

describe('padBotTeam — other leaders pad in seat order', () => {
  it('no view, another role, or Percival not leading → same as fitTeamToSize', () => {
    const plain = fitTeamToSize(['P1', 'P4', 'P7'], 4, 'P1', IDS);
    expect(padBotTeam(null, ['P1', 'P4', 'P7'], 4, 'P1', IDS)).toEqual(plain);
    expect(padBotTeam(lead(['P2', 'P5'], { myRole: 'loyal', knownWizards: undefined }), ['P1', 'P4', 'P7'], 4, 'P1', IDS)).toEqual(plain);
    expect(padBotTeam(lead(['P2', 'P5'], { myRole: 'merlin', knownWizards: undefined }), ['P1', 'P4', 'P7'], 4, 'P1', IDS)).toEqual(plain);
    expect(padKeepsThumbRules(lead(['P2', 'P5'], { myPlayerId: 'P9' }), 'P1')).toBe(false);
    expect(padKeepsThumbRules(lead(['P2', 'P2']), 'P1')).toBe(false);
    expect(padKeepsThumbRules(lead(['P2', 'P5']), 'P1')).toBe(true);
  });
});
