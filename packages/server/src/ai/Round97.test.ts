/**
 * 第 97 回合（Round97.ts、info/core97.ts、info/read97.ts）：資訊理論核心。只有座位（0 = 10家）；局面是匿名重建的。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { bayesOptionsOf } from './belief/BayesBelief';
import { entropyCard97, entropyCoreTeam97, entropyVoteInfo97, round97Stats, weights97 } from './Round97';
import { READ97, readTuning97 } from './info/read97';
import { clearInfo97, entropyBits, infoText97, lastInfo97, priorEntropy97, teamCtx97, teamTerms97, views97 } from './info/core97';
import type { PlayerObservation } from './types';

// 0 刺客、7 莫甘娜、8 莫德雷得、6 奧伯倫、4 派西、3 梅林
const ROLES = '078643';
const REC = ['134', '245', '356', '467', '159', 'ooo', '6789', '7890', '8901', '1590 23+', 'ooox', '0>4 o', '0234'];
const P = (s: string): string => `P${s === '0' ? 10 : s}`;
const team = (t: string): string[] => [...t].map(P);
function obsAt(record: string[], ask: ScenarioAsk): PlayerObservation {
  return observationOf(buildScenario({ id: 'r97', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture));
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const ALLOW = (): boolean => true;

describe('round 97 knobs', () => {
  it('default off and parse', () => {
    expect(DEFAULT_AGENT_TUNING.entropyCore97).toBe(0);
    expect(parseTuningFlag('entropyCore97')).toEqual({ entropyCore97: 15 });
    expect(parseTuningFlag('entropyCore97=6')).toEqual({ entropyCore97: 6 });
    expect(parseTuningFlag('entropyBeta97=-0.2')).toEqual({ entropyBeta97: -0.2 });
    expect(() => parseTuningFlag('entropyCore97=16')).toThrow();
    expect(() => parseTuningFlag('entropyAlpha97=99')).toThrow();
  });
  it('bit 1 lays the calibrated reading on top; off = the same object', () => {
    const t = T({});
    expect(readTuning97(t)).toBe(t);
    const on = readTuning97(T({ entropyCore97: 1 }));
    expect(on.biteRead96).toBe(READ97.biteRead96);
    expect(on.copyDiscount55).toBe(READ97.copyDiscount55);
    // a value already on is kept
    expect(readTuning97(T({ entropyCore97: 1, biteRead96: 2 })).biteRead96).toBe(2);
    expect(bayesOptionsOf(T({ entropyCore97: 1 })).biteRead96).toBe(READ97.biteRead96);
    expect(bayesOptionsOf(T({})).biteRead96).toBeUndefined();
  });
});

describe('information core terms', () => {
  it('entropy, prior entropy (10 players: C(9,4) = 126 worlds = 6.98 bits)', () => {
    expect(entropyBits([1, 1, 1, 1])).toBeCloseTo(2, 9);
    expect(entropyBits([1, 0])).toBe(0);
    const obs = obsAt(['134'], { kind: 'team', seat: '2' });
    expect(priorEntropy97(obs)).toBeCloseTo(Math.log2(126), 9);
  });
  it('own view vs public view: Merlin knows more than the public (lower entropy)', () => {
    const merlin = { ...obsAt(REC, { kind: 'team', seat: '1' }), myPlayerId: P('3'), myRole: 'merlin', knownEvils: team('076') } as PlayerObservation;
    const v = views97(merlin, bayesOptionsOf(T({})))!;
    expect(v.hOwn).toBeLessThan(v.hPublic);
    expect(v.divergence).toBeGreaterThan(0);
    const loyal = obsAt(REC, { kind: 'team', seat: '1' });
    const vl = views97(loyal, bayesOptionsOf(T({})))!;
    expect(vl.prior - vl.hOwn).toBeGreaterThan(0);
  });
  it('a team: risk, EIG, signal; the team the public listener expects carries fewer bits than an unexpected one', () => {
    const obs = obsAt(REC, { kind: 'team', seat: '1' });
    const w = weights97(T({}));
    const c = teamCtx97(obs, bayesOptionsOf(T({})), 4, w)!;
    const a = teamTerms97(c, team('1594'), w);
    const b = teamTerms97(c, team('1678'), w);
    expect(a.pDirty).toBeGreaterThanOrEqual(0);
    expect(a.pDirty).toBeLessThanOrEqual(1);
    expect(a.eig).toBeGreaterThanOrEqual(0);
    expect(a.eigVotes).toBeGreaterThanOrEqual(0);
    // the publicly cleaner team is the less surprising one for the listener
    if (a.cleanPub > b.cleanPub) expect(a.signal).toBeLessThan(b.signal);
    // default weights: U = −risk = −pDirty
    expect(a.u).toBeCloseTo(-a.pDirty, 12);
  });
});

describe('entropyCoreTeam97', () => {
  const obs = obsAt(REC, { kind: 'team', seat: '1' });
  const act = { type: 'team_select' as const, teamIds: team('1590') };
  it('off: the same object', () => {
    expect(entropyCoreTeam97(T({}), obs, act, ALLOW)).toBe(act);
    expect(entropyCoreTeam97(T({ entropyCore97: 5 }), obs, act, ALLOW)).toBe(act);
  });
  it('on (risk only): a loyal leader does not keep a team its own view says is dirtier than another allowed one', () => {
    const t = T({ entropyCore97: 2 });
    const out = entropyCoreTeam97(t, obs, act, ALLOW);
    expect(out.type).toBe('team_select');
    const w = weights97(t);
    const c = teamCtx97(obs, bayesOptionsOf(t), 4, w)!;
    if (out !== act && out.type === 'team_select') expect(teamTerms97(c, out.teamIds, w).pDirty).toBeLessThan(teamTerms97(c, act.teamIds, w).pDirty);
    // the gates stay: nothing allowed → unchanged
    expect(entropyCoreTeam97(t, obs, act, () => false)).toBe(act);
  });
  it('records the per-term breakdown for the decision trace', () => {
    clearInfo97();
    entropyCoreTeam97(T({ entropyCore97: 2 }), obs, act, ALLOW);
    const b = lastInfo97(obs.myPlayerId)!;
    expect(b.kind).toBe('team');
    expect(b.chosen).toBeDefined();
    expect(infoText97(b)).toContain('資訊核心');
  });
  it('red seats and the forced fifth proposal are not touched', () => {
    const red = { ...obs, myPlayerId: P('7'), myRole: 'morgana', myTeam: 'evil', seatTeam: 'evil', knownEvils: [P('0'), P('8')] } as PlayerObservation;
    expect(entropyCoreTeam97(T({ entropyCore97: 2 }), red, act, ALLOW)).toBe(act);
    expect(entropyCoreTeam97(T({ entropyCore97: 2 }), { ...obs, failCount: 4 }, act, ALLOW)).toBe(act);
  });
});

describe('entropyCard97 (no more fail cards than needed)', () => {
  // 第 2 局 4 人任務：7（莫甘娜）、8（莫德雷得）、0（刺客）都在隊上（練習局 12/03 匿名：一支 4 人任務出了 3 張失敗）
  const base = obsAt(['134', '245', '356', '467', '159', 'ooo'], { kind: 'team', seat: '6' });
  const quest = (seat: string): PlayerObservation => ({
    ...base, myPlayerId: P(seat), myRole: seat === '0' ? 'assassin' : seat === '7' ? 'morgana' : 'mordred', myTeam: 'evil', seatTeam: 'evil',
    knownEvils: ['7', '8', '0'].filter((s) => s !== seat).map(P), proposedTeam: team('7802'), gamePhase: 'quest_vote', currentRound: 2,
  } as PlayerObservation);
  it('off: unchanged', () => {
    expect(entropyCard97(T({}), quest('8'), 'fail')).toBe('fail');
  });
  it('on: exactly one of the three fails (the first in seat order), the others play success', () => {
    const t = T({ entropyCore97: 4 });
    const cards = ['7', '8', '0'].map((s) => entropyCard97(t, quest(s), 'fail'));
    expect(cards.filter((c) => c === 'fail')).toHaveLength(1);
    expect(entropyCard97(t, quest('7'), 'fail')).toBe('fail');
    expect(round97Stats.cardCap).toBeGreaterThan(0);
  });
  it('a success stays a success; red at match point keeps the fail; oberon untouched', () => {
    const t = T({ entropyCore97: 4 });
    expect(entropyCard97(t, quest('8'), 'success')).toBe('success');
    expect(entropyCard97(t, { ...quest('8'), questResults: ['fail', 'fail'] }, 'fail')).toBe('fail');
    expect(entropyCard97(t, { ...quest('8'), myRole: 'oberon' } as PlayerObservation, 'fail')).toBe('fail');
  });
});

describe('vote breakdown (bit 8) does not change the vote', () => {
  it('records surprisal of approve / reject', () => {
    clearInfo97();
    const obs = { ...obsAt(REC, { kind: 'team', seat: '1' }), myPlayerId: P('2'), myRole: 'loyal', proposedTeam: team('1594'), gamePhase: 'team_vote' } as PlayerObservation;
    entropyVoteInfo97(T({ entropyCore97: 8 }), obs, true);
    const b = lastInfo97(obs.myPlayerId)!;
    expect(b.kind).toBe('vote');
    expect(b.vote!.signalApprove).toBeGreaterThan(0);
    entropyVoteInfo97(T({}), { ...obs, myPlayerId: P('5') } as PlayerObservation, true);
    expect(lastInfo97(P('5'))).toBeUndefined();
  });
});
