/**
 * 第 97 回合（Round97.ts、info/core97.ts、info/read97.ts）：資訊理論核心。只有座位（0 = 10家）；局面是匿名重建的。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { bayesOptionsOf } from './belief/BayesBelief';
import { entropyCard97, entropyCoreTeam97, entropyVoteInfo97, ironOk97, round97Stats, weights97 } from './Round97';
import { READ97, readTuning97 } from './info/read97';
import {
  cascade97, cascadeCore97, clearInfo97, entropyBits, factorView97, hasPrivateInfo97, infoText97, lastInfo97, priorEntropy97, teamCtx97, teamTerms97, views97,
} from './info/core97';
import type { PlayerObservation } from './types';

// 0 刺客、7 莫甘娜、8 莫德雷德、6 奧伯倫、4 派西、3 梅林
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
    expect(parseTuningFlag('entropyCore97')).toEqual({ entropyCore97: 63 });
    expect(parseTuningFlag('entropyCore97=6')).toEqual({ entropyCore97: 6 });
    expect(parseTuningFlag('entropyBeta97=-0.2')).toEqual({ entropyBeta97: -0.2 });
    expect(parseTuningFlag('entropyCascade97=0.5')).toEqual({ entropyCascade97: 0.5 });
    expect(() => parseTuningFlag('entropyCore97=64')).toThrow();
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
    // default weights (fitted): a finite score
    expect(Number.isFinite(a.u)).toBe(true);
  });
});

describe('entropyCoreTeam97', () => {
  const obs = obsAt(REC, { kind: 'team', seat: '1' });
  const act = { type: 'team_select' as const, teamIds: team('1590') };
  it('off: the same object', () => {
    expect(entropyCoreTeam97(T({}), obs, act, ALLOW)).toBe(act);
    expect(entropyCoreTeam97(T({ entropyCore97: 5 }), obs, act, ALLOW)).toBe(act);
  });
  it('on: the chosen team scores higher than the engine team under the fitted objective', () => {
    const t = T({ entropyCore97: 2 });
    const out = entropyCoreTeam97(t, obs, act, ALLOW);
    expect(out.type).toBe('team_select');
    const w = weights97(t);
    const c = teamCtx97(obs, bayesOptionsOf(t), 4, w)!;
    if (out !== act && out.type === 'team_select') expect(teamTerms97(c, out.teamIds, w).u).toBeGreaterThan(teamTerms97(c, act.teamIds, w).u);
    // 引擎原本不是完全照派 → 核心也不換成完全照派
    if (out !== act && out.type === 'team_select' && teamTerms97(c, act.teamIds, w).copy === 0) expect(teamTerms97(c, out.teamIds, w).copy).toBe(0);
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
  it('Merlin is left alone by bit 2 unless leaking has a price (γ > 0)', () => {
    const merlin = { ...obs, myPlayerId: P('3'), myRole: 'merlin', knownEvils: team('076') } as PlayerObservation;
    const ma = { type: 'team_select' as const, teamIds: team('3590') };
    expect(entropyCoreTeam97(T({ entropyCore97: 2 }), merlin, ma, ALLOW)).toBe(ma);
    expect(entropyCoreTeam97(T({ entropyCore97: 2, entropyGamma97: 0.5 }), merlin, ma, ALLOW).type).toBe('team_select');
  });
  it('red seats and the forced fifth proposal are not touched', () => {
    const red = { ...obs, myPlayerId: P('7'), myRole: 'morgana', myTeam: 'evil', seatTeam: 'evil', knownEvils: [P('0'), P('8')] } as PlayerObservation;
    expect(entropyCoreTeam97(T({ entropyCore97: 2 }), red, act, ALLOW)).toBe(act);
    expect(entropyCoreTeam97(T({ entropyCore97: 2 }), { ...obs, failCount: 4 }, act, ALLOW)).toBe(act);
  });
});

describe('entropyCard97 (no more fail cards than needed)', () => {
  // 第 2 局 4 人任務：7（莫甘娜）、8（莫德雷德）、0（刺客）都在隊上（練習局 12/03 匿名：一支 4 人任務出了 3 張失敗）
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
  it('the designated red fails even if the engine would hide; red at match point keeps the fail; oberon untouched', () => {
    const t = T({ entropyCore97: 4 });
    expect(entropyCard97(t, quest('8'), 'success')).toBe('success');
    expect(entropyCard97(t, quest('7'), 'success')).toBe('fail');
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

describe('E8 cascade and E1 public belief × private factor', () => {
  // 第 2 局：'6789' → '7890'（不同隊長、共用 789）= 瀑布的樣子；下一個隊長是 8 家
  const REC2 = ['134', '245', '356', '467', '159', 'ooo', '6789', '7890'];
  it('cascade core: the last two proposals by different leaders share all but one', () => {
    const obs = obsAt(REC2, { kind: 'team', seat: '8' });
    expect(cascadeCore97(obs)?.slice().sort()).toEqual(team('789').sort());
    expect(cascadeCore97(obsAt(['134', '245'], { kind: 'team', seat: '3' }))).toBeNull();
  });
  it('only a seat with private information acts on it; the suspect is the most suspicious core member', () => {
    // 8 家是下一個隊長；當成忠臣看（座位的私有資訊只有「我不是紅」）
    const loyal = { ...obsAt(REC2, { kind: 'team', seat: '8' }), myRole: 'loyal', myTeam: 'good', seatTeam: 'good', knownEvils: [] } as PlayerObservation;
    expect(hasPrivateInfo97(loyal)).toBe(false);
    const v = views97(loyal, bayesOptionsOf(T({})))!;
    expect(cascade97(loyal, v.own)).toBeNull();
    const merlin = { ...loyal, myPlayerId: P('3'), myRole: 'merlin', knownEvils: team('076') } as PlayerObservation;
    expect(hasPrivateInfo97(merlin)).toBe(true);
    const vm = views97(merlin, bayesOptionsOf(T({})))!;
    const cas = cascade97(merlin, vm.own)!;
    expect(cas).not.toBeNull();
    expect(cas.core).toContain(cas.suspect);
    // 梅林看得到 7：最可疑的就是 7
    expect(cas.suspect).toBe(P('7'));
  });
  it('the cascade term only counts with bit 16 (weight 0 otherwise → the same score)', () => {
    const merlin = { ...obsAt(REC2, { kind: 'team', seat: '8' }), myPlayerId: P('3'), myRole: 'merlin', knownEvils: team('076') } as PlayerObservation;
    const off = weights97(T({ entropyCore97: 2, entropyCascade97: 1 }));
    expect(off.cascade).toBe(0);
    const on = weights97(T({ entropyCore97: 18, entropyCascade97: 1 }));
    expect(on.cascade).toBe(1);
    const c = teamCtx97(merlin, bayesOptionsOf(T({})), 4, on)!;
    const t = teamTerms97(c, team('3789'), on);
    expect(t.cascade).toBeGreaterThan(0.99); // 7 在隊上：7 是紅的世界裡一定失敗
    const c0 = teamCtx97(merlin, bayesOptionsOf(T({})), 4, off)!;
    const t0 = teamTerms97(c0, team('3789'), off);
    expect(t0.cascade).toBe(0);
    expect(t.u).toBeCloseTo(t0.u - t.cascade, 9);
  });
  it('E1: the factorised view keeps Merlin inside his sight and reports how far the current belief is from it', () => {
    const merlin = { ...obsAt(REC, { kind: 'team', seat: '1' }), myPlayerId: P('3'), myRole: 'merlin', knownEvils: team('076') } as PlayerObservation;
    const v = views97(merlin, bayesOptionsOf(T({})))!;
    const fv = factorView97(merlin, v)!;
    expect(fv.klBits).toBeGreaterThanOrEqual(0);
    const must = team('076').reduce((m, id) => m | fv.post.bitOf(id), 0);
    fv.post.worlds.forEach((w, j) => { if (fv.post.wts[j] > 0) expect(w & must).toBe(must); });
    // 紅方不適用
    const red = { ...merlin, myRole: 'morgana', myTeam: 'evil', seatTeam: 'evil' } as PlayerObservation;
    expect(factorView97(red, v)).toBeNull();
  });
  it('bit 32 makes the leader use the factorised view; off the team pick is untouched', () => {
    const obs = obsAt(REC, { kind: 'team', seat: '1' });
    const act = { type: 'team_select' as const, teamIds: team('1590') };
    expect(entropyCoreTeam97(T({ entropyCore97: 32 }), obs, act, ALLOW)).toBe(act);
    clearInfo97();
    entropyCoreTeam97(T({ entropyCore97: 34 }), obs, act, ALLOW);
    expect(lastInfo97(obs.myPlayerId)?.factorKl).toBeGreaterThanOrEqual(0);
  });
});

describe('merlinCK97 (Merlin releases information only when the common knowledge is wrong)', () => {
  const merlinAt = (record: string[]): PlayerObservation => ({ ...obsAt(record, { kind: 'team', seat: '1' }), myPlayerId: P('3'), myRole: 'merlin', knownEvils: team('076') } as PlayerObservation);
  it('default off, parse', () => {
    expect(DEFAULT_AGENT_TUNING.merlinCK97).toBe(0);
    expect(parseTuningFlag('merlinCK97')).toEqual({ merlinCK97: 0.5 });
    expect(() => parseTuningFlag('merlinCK97=-1')).toThrow();
  });
  it('off: the same object; non-Merlin seats untouched', () => {
    const obs = merlinAt(REC);
    const act = { type: 'team_select' as const, teamIds: team('3590') };
    expect(entropyCoreTeam97(T({}), obs, act, ALLOW)).toBe(act);
    const loyal = obsAt(REC, { kind: 'team', seat: '1' });
    expect(entropyCoreTeam97(T({ merlinCK97: 0.5 }), loyal, { type: 'team_select', teamIds: team('1590') }, ALLOW)).toEqual({ type: 'team_select', teamIds: team('1590') });
  });
  it('on: records the common-knowledge error; riding along = the 忠臣 team, releasing = never more exposure than the price allows', () => {
    const obs = merlinAt(REC);
    const act = { type: 'team_select' as const, teamIds: team('3590') };
    clearInfo97();
    const out = entropyCoreTeam97(T({ merlinCK97: 0.5 }), obs, act, ALLOW);
    expect(out.type).toBe('team_select');
    const b = lastInfo97(obs.myPlayerId)!;
    expect(b.merlinCK).toBeDefined();
    const m = b.merlinCK!;
    expect(m.ckErr).toBeGreaterThanOrEqual(0);
    expect(m.ckErr).toBeLessThanOrEqual(1);
    if (m.rideAlong) {
      expect(m.extraLeak).toBe(0);
      expect(b.chosen!.team.slice().sort()).toEqual(m.loyalTeam.slice().sort());
    } else {
      expect(m.extraLeak).toBeGreaterThanOrEqual(0);
    }
    expect(infoText97(b)).toContain('梅林');
    expect(round97Stats.ckSeen).toBeGreaterThan(0);
  });
});

describe('roleCK97 (every role: release only what the common knowledge calls for)', () => {
  it('default off, parse', () => {
    expect(DEFAULT_AGENT_TUNING.roleCK97).toBe(0);
    expect(parseTuningFlag('roleCK97')).toEqual({ roleCK97: 3 });
    expect(parseTuningFlag('roleCKPrice97=0.1')).toEqual({ roleCKPrice97: 0.1 });
    expect(() => parseTuningFlag('roleCK97=4')).toThrow();
  });
  it('Percival: off = the same object; on = rides along or records how many bits beyond a 忠臣 it spends', () => {
    const base = obsAt(REC, { kind: 'team', seat: '1' });
    const pv = { ...base, myRole: 'percival', knownWizards: team('37') } as PlayerObservation;
    const act = { type: 'team_select' as const, teamIds: team('1590') };
    expect(entropyCoreTeam97(T({}), pv, act, ALLOW)).toBe(act);
    expect(entropyCoreTeam97(T({ roleCK97: 2 }), pv, act, ALLOW)).toBe(act);
    clearInfo97();
    const out = entropyCoreTeam97(T({ roleCK97: 1 }), pv, act, ALLOW);
    expect(out.type).toBe('team_select');
    const b = lastInfo97(pv.myPlayerId)!;
    expect(b.role?.kind).toBe('percival');
    if (b.role!.rideAlong) expect(b.role!.extraBits).toBe(0);
    else expect(b.role!.extraBits).toBeGreaterThanOrEqual(0);
    expect(infoText97(b)).toContain('派西維爾');
  });
  it('red leader: carries enough known reds when the common knowledge would keep them out; Oberon untouched', () => {
    const base = obsAt(REC, { kind: 'team', seat: '1' });
    const red = { ...base, myPlayerId: P('7'), myRole: 'morgana', myTeam: 'evil', seatTeam: 'evil', knownEvils: team('08') } as PlayerObservation;
    const act = { type: 'team_select' as const, teamIds: team('7159') };
    expect(entropyCoreTeam97(T({ roleCK97: 1 }), red, act, ALLOW)).toBe(act);
    clearInfo97();
    const out = entropyCoreTeam97(T({ roleCK97: 2 }), red, act, ALLOW);
    const b = lastInfo97(red.myPlayerId)!;
    expect(b.role?.kind).toBe('red');
    if (out.type === 'team_select' && !b.role!.rideAlong && out !== act) {
      // 換了隊 → 新的隊帶到需要的紅
      expect(out.teamIds.some((id) => [P('7'), P('0'), P('8')].includes(id))).toBe(true);
    }
    const ob = { ...red, myRole: 'oberon', knownEvils: [] } as PlayerObservation;
    expect(entropyCoreTeam97(T({ roleCK97: 2 }), ob, act, ALLOW)).toBe(act);
  });
});

describe('copy guard on every path (bit 2, merlinCK97, roleCK97)', () => {
  it('never switches to an exact copy of the previous proposal when the engine team was not one', () => {
    const base = obsAt(REC, { kind: 'team', seat: '1' });
    const cases: [PlayerObservation, Partial<AgentTuning>][] = [
      [{ ...base, myPlayerId: P('3'), myRole: 'merlin', knownEvils: team('076') } as PlayerObservation, { merlinCK97: 0.25 }],
      [{ ...base, myPlayerId: P('3'), myRole: 'merlin', knownEvils: team('076') } as PlayerObservation, { merlinCK97: 5 }],
      [{ ...base, myRole: 'percival', knownWizards: team('37') } as PlayerObservation, { roleCK97: 1 }],
      [{ ...base, myRole: 'percival', knownWizards: team('37') } as PlayerObservation, { roleCK97: 1, roleCKPrice97: 0.01 }],
      [{ ...base, myPlayerId: P('7'), myRole: 'morgana', myTeam: 'evil', seatTeam: 'evil', knownEvils: team('08') } as PlayerObservation, { roleCK97: 2, roleCKPrice97: 0.01 }],
    ];
    for (const [o, over] of cases) {
      const t = T(over);
      const w = weights97(t);
      const c = teamCtx97(o, bayesOptionsOf(t), 4, w)!;
      for (const ts of ['1590', '1593', '1597', '1234', '1678']) {
        const me = o.myPlayerId;
        const engineTeam = team(ts).includes(me) ? team(ts) : [me, ...team(ts).slice(1)];
        const act = { type: 'team_select' as const, teamIds: engineTeam };
        if (teamTerms97(c, engineTeam, w).copy !== 0) continue;
        const out = entropyCoreTeam97(t, o, act, ALLOW);
        if (out.type === 'team_select') expect(teamTerms97(c, out.teamIds, w).copy).toBe(0);
      }
    }
  });
});

describe('iron guard on every path (INV-M1, INV-R1NT)', () => {
  const sizes = (o: PlayerObservation): string[][] => {
    const me = o.myPlayerId;
    const others = o.allPlayerIds.filter((id) => id !== me);
    const out: string[][] = [];
    for (let a = 0; a < others.length; a++) for (let b = a + 1; b < others.length; b++) out.push([me, others[a], others[b]]);
    return out;
  };
  it('R1 Percival never adds a thumb (roleCK97, any price)', () => {
    const o = { ...obsAt(['134', '245', '356'], { kind: 'team', seat: '4' }), myPlayerId: P('4'), myRole: 'percival', knownWizards: team('37') } as PlayerObservation;
    expect(o.currentRound ?? 1).toBe(1);
    for (const price of [0.01, 0.25, 5]) {
      const t = T({ roleCK97: 1, roleCKPrice97: price });
      for (const engineTeam of sizes(o).filter((x) => !x.some((id) => team('37').includes(id)))) {
        const out = entropyCoreTeam97(t, o, { type: 'team_select', teamIds: engineTeam }, ALLOW);
        if (out.type === 'team_select') expect(out.teamIds.some((id) => team('37').includes(id))).toBe(false);
      }
    }
  });
  it('Merlin never switches to a team with a visible red (merlinCK97, bit 2 with γ > 0)', () => {
    const o = { ...obsAt(REC, { kind: 'team', seat: '1' }), myPlayerId: P('3'), myRole: 'merlin', knownEvils: team('076') } as PlayerObservation;
    const reds = team('076');
    for (const over of [{ merlinCK97: 0.25 }, { merlinCK97: 5 }, { entropyCore97: 2, entropyGamma97: 0.5 }] as Partial<AgentTuning>[]) {
      const t = T(over);
      for (const ts of ['1593', '1234', '1589', '1253', '2359']) {
        const engineTeam = team(ts).includes(P('3')) ? team(ts) : [P('3'), ...team(ts).slice(1)];
        if (engineTeam.some((id) => reds.includes(id))) continue;
        const out = entropyCoreTeam97(t, o, { type: 'team_select', teamIds: engineTeam }, ALLOW);
        if (out.type === 'team_select') expect(out.teamIds.some((id) => reds.includes(id))).toBe(false);
      }
    }
  });
  it('ironOk97 bans nothing for a loyal', () => {
    const o = obsAt(REC, { kind: 'team', seat: '1' });
    expect(ironOk97(T({}), o)(team('0786'))).toBe(true);
  });
});
