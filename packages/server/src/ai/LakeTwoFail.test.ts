/**
 * 湖中不往自己坐過的兩張失敗隊湖（`lakeNoTwoFailTeam`，LakeTwoFail.ts）。百科〈湖中女神〉（wiki-147）十【邏輯】「若結果是兩張任務失敗，
 * 絕對不能湖原組合」；〈尾家〉（wiki-206）2-5 之後的湖中推理表・兩張失敗「不要往組合內湖」。梅林有自己的例外（wiki-147 十）。
 * 觀察都是編的（座位 P1–P10；P10 = 0家）。
 */
import { describe, expect, it } from 'vitest';
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag } from './AgentTuning';
import { deriveValidLakeTargets, pickLakeTarget } from './LakePolicy';
import { lakeTwoFailFilter, noTwoFailTeamTargets, twoFailTeamSeats } from './LakeTwoFail';
import { explainLakeTarget } from './explain';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const T = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const v = (r: number, a: number, leader: string, team: string[], approved = false) => ({
  round: r, attempt: a, leader, team, approved, votes: Object.fromEntries(IDS.map((id) => [id, team.includes(id)])),
});

/** 2-5：0家（P10）派 P10 P1 P2 P3、開出兩張失敗；0家是首湖。`r2team` 換成別人的隊 = 自己不在那隊上。 */
function lake25(over: Partial<PlayerObservation> = {}, r2team = ['P10', 'P1', 'P2', 'P3'], r2leader = 'P10'): PlayerObservation {
  return {
    myPlayerId: 'P10', myRole: 'loyal', myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 2, currentLeader: r2leader, gamePhase: 'lady_of_the_lake', failCount: 0, questResults: ['success', 'fail'],
    questHistory: [
      { round: 1, team: ['P5', 'P6', 'P7'], result: 'success', failCount: 0 },
      { round: 2, team: r2team, result: 'fail', failCount: 2 },
    ],
    voteHistory: [
      v(1, 1, 'P1', ['P1', 'P2', 'P3']), v(1, 2, 'P2', ['P2', 'P3', 'P9']), v(1, 3, 'P3', ['P3', 'P4', 'P2']), v(1, 4, 'P4', ['P4', 'P8', 'P10']),
      { ...v(1, 5, 'P5', ['P5', 'P6', 'P7'], true), votes: {} },
      v(2, 1, 'P6', ['P6', 'P5', 'P7', 'P2']), v(2, 2, 'P7', ['P7', 'P6', 'P5', 'P2']), v(2, 3, 'P8', ['P8', 'P9', 'P1', 'P4']), v(2, 4, 'P9', ['P9', 'P2', 'P5', 'P6']),
      { ...v(2, 5, r2leader, r2team, true), votes: {} },
    ],
    lakeHistory: [], myLakeResults: [], proposedTeam: [],
    ...over,
  } as unknown as PlayerObservation;
}
const MATES = ['P1', 'P2', 'P3'];

describe('lakeNoTwoFailTeam: the flag', () => {
  it('registered: all-off 0, default 1, parses 0–3', () => {
    expect(LEGACY_AGENT_TUNING.lakeNoTwoFailTeam).toBe(0);
    expect(DEFAULT_AGENT_TUNING.lakeNoTwoFailTeam).toBe(1);
    expect(parseTuningFlag('lakeNoTwoFailTeam')).toEqual({ lakeNoTwoFailTeam: 1 });
    expect(parseTuningFlag('lakeNoTwoFailTeam=3')).toEqual({ lakeNoTwoFailTeam: 3 });
    expect(() => parseTuningFlag('lakeNoTwoFailTeam=4')).toThrow();
  });
});

describe('the filter', () => {
  it('the seats of a two-fail team the holder sat on (bit 1); teams it was not on only with bit 2', () => {
    expect(twoFailTeamSeats(lake25(), 1)).toEqual(MATES);
    const notOn = lake25({}, ['P6', 'P1', 'P2', 'P3'], 'P6');
    expect(twoFailTeamSeats(notOn, 1)).toEqual([]);
    // bit 2: a four-seat team the holder was not on can hold two good seats → not filtered; a three-seat one (at most one good) is
    expect(twoFailTeamSeats(notOn, 3)).toEqual([]);
    expect(twoFailTeamSeats(lake25({}, ['P6', 'P1', 'P2'], 'P6'), 3)).toEqual(['P1', 'P2', 'P6']);
  });
  it('only when the other members hold at most one good seat: an R4 five-seat team with two fails is not filtered (wiki-147 十 is about 原組合三人)', () => {
    const r4 = lake25({
      currentRound: 4, questResults: ['success', 'success', 'fail', 'fail'],
      questHistory: [
        { round: 1, team: ['P5', 'P6', 'P7'], result: 'success', failCount: 0 },
        { round: 2, team: ['P5', 'P6', 'P7', 'P8'], result: 'success', failCount: 0 },
        { round: 3, team: ['P4', 'P5', 'P6', 'P9'], result: 'fail', failCount: 1 },
        { round: 4, team: ['P10', 'P1', 'P2', 'P3', 'P4'], result: 'fail', failCount: 2 },
      ],
    } as Partial<PlayerObservation>);
    expect(twoFailTeamSeats(r4, 1)).toEqual([]);
    expect(lakeTwoFailFilter(T(), r4, ['P1', 'P5']).removed).toEqual([]);
  });
  it('the filter reports each two-fail team it used, only for the enabled bits (the plain text explains them one by one)', () => {
    const all = deriveValidLakeTargets(lake25());
    expect(lakeTwoFailFilter(T(), lake25(), all).teams).toEqual([{ others: MATES, mine: true, fails: 2 }]);
    // bit 2 only: the holder's own team is not used, so it is not explained either
    expect(lakeTwoFailFilter(T({ lakeNoTwoFailTeam: 2 }), lake25(), all).teams).toEqual([]);
    const notOn = lake25({}, ['P6', 'P1', 'P2'], 'P6');
    expect(lakeTwoFailFilter(T({ lakeNoTwoFailTeam: 2 }), notOn, deriveValidLakeTargets(notOn)).teams).toEqual([{ others: ['P1', 'P2', 'P6'], mine: false, fails: 2 }]);
  });
  it('a team with three fail cards reports three (the plain text says the real count, #600)', () => {
    const three = lake25({ questHistory: [
      { round: 1, team: ['P5', 'P6', 'P7'], result: 'success', failCount: 0 },
      { round: 2, team: ['P10', 'P1', 'P2', 'P3'], result: 'fail', failCount: 3 },
    ] } as Partial<PlayerObservation>);
    expect(lakeTwoFailFilter(T(), three, deriveValidLakeTargets(three)).teams).toEqual([{ others: MATES, mine: true, fails: 3 }]);
  });
  it('every candidate filtered out: the original list', () => {
    expect(noTwoFailTeamTargets(lake25(), MATES, 1)).toEqual(MATES);
    expect(noTwoFailTeamTargets(lake25(), ['P1', 'P4'], 1)).toEqual(['P4']);
  });
  it('loyal and Percival holders only (Merlin has his own exception in wiki-147 十; reds are not good holders)', () => {
    const all = deriveValidLakeTargets(lake25());
    expect(lakeTwoFailFilter(T(), lake25(), all).removed).toEqual(MATES);
    expect(lakeTwoFailFilter(T(), lake25({ myRole: 'percival', knownWizards: ['P4', 'P8'] } as Partial<PlayerObservation>), all).removed).toEqual(MATES);
    expect(lakeTwoFailFilter(T(), lake25({ myRole: 'merlin', knownEvils: ['P1', 'P2'] }), all).removed).toEqual([]);
    expect(lakeTwoFailFilter(T({ lakeNoTwoFailTeam: 0 }), lake25(), all).removed).toEqual([]);
  });
});

describe('the lake pick', () => {
  it('a loyal 0家 after 2-5 with two fails does not lake his teammates', () => {
    const t = pickLakeTarget(lake25(), deriveValidLakeTargets(lake25()), T());
    expect(MATES).not.toContain(t);
  });
  it('0:2 (R1 failed too; no trust term left): the old pick laked a teammate, the new one does not', () => {
    const base = lake25();
    // 第 1 局也失敗之後，6、7 各派一次「5 6 7 全在」的隊就是派了一定有紅的隊：兩家鐵紅，加上隊友裡的兩個滿四紅，其他人全是鐵藍、沒有人可以湖。這一題換成他們好人也會派的隊。
    const led: Record<string, string[]> = { P6: ['P6', 'P5', 'P8', 'P2'], P7: ['P7', 'P6', 'P9', 'P2'] };
    const voteHistory = base.voteHistory.map((x) => (x.round === 2 && led[x.leader] ? v(2, x.attempt, x.leader, led[x.leader]) : x));
    const o = { ...base, voteHistory, questResults: ['fail', 'fail'], questHistory: [{ ...base.questHistory[0], result: 'fail', failCount: 1 }, base.questHistory[1]] } as PlayerObservation;
    const all = deriveValidLakeTargets(o);
    // 沒有這條規則時：舊的共同資訊湖到隊友；`lakeValue` 自己就不會。
    expect(MATES).toContain(pickLakeTarget(o, all, T({ lakeNoTwoFailTeam: 0, lakeValue: 0 })));
    expect(MATES).not.toContain(pickLakeTarget(o, all, T({ lakeNoTwoFailTeam: 0 })));
    expect(MATES).not.toContain(pickLakeTarget(o, all, T()));
  });
  it('the reason says how many fails there were', () => {
    const base = lake25();
    const o = { ...base, questHistory: [base.questHistory[0], { ...base.questHistory[1], failCount: 3 }] } as PlayerObservation;
    const ex = explainLakeTarget(o, pickLakeTarget(o, deriveValidLakeTargets(o), T()), deriveValidLakeTargets(o), T());
    expect(ex.plain!.choice).toContain('和它一起出過三張失敗的任務：它自己是好人，那三張失敗代表他們全是紅，不往那隊湖');
  });
  it('a Percival 0家 neither', () => {
    const o = lake25({ myRole: 'percival', knownWizards: ['P4', 'P8'] } as Partial<PlayerObservation>);
    const t = pickLakeTarget(o, deriveValidLakeTargets(o), T());
    expect(MATES).not.toContain(t);
  });
  it('with bit 2 off, a two-fail team the holder was not on is not filtered', () => {
    const o = lake25({}, ['P6', 'P1', 'P2', 'P3'], 'P6');
    const all = deriveValidLakeTargets(o);
    expect(pickLakeTarget(o, all, T())).toBe(pickLakeTarget(o, all, T({ lakeNoTwoFailTeam: 0 })));
  });
});
