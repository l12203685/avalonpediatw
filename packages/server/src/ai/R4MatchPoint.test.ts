/**
 * 紅方兩勝的第 4 局（1:2、兩張失敗）：「最多一個不確定的人」（`r4MatchPoint`，R4MatchPoint.ts）。
 * 百科〈聽牌與決勝局〉（wiki-207）一、紅方聽牌・派票【邏輯】：1:2 的第 4 局只有一個壞人時任務不會開紅，可以容許一人不確定；
 * 【經驗】核心目標是「不讓兩個壞人同車」。2:1 不改（wiki-207 二：藍方聽牌時藏梅林優先）。觀察都是編的（座位 P1–P10）。
 */
import { describe, expect, it } from 'vitest';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag } from './AgentTuning';
import { bayesOptionsOf, bayesTeamClean, bayesTeamRedsBelow } from './belief/BayesBelief';
import { goodCleanLeadTeam, R4_MATCH_POINT_EPS } from './GoodRound5';
import { goodCleanVoteReject, goodKeyVoteReject, goodTailVote, teamSafeMinReds } from './GoodCleanVote';
import { bayesVoteCriteria } from './BlueRound33';
import { r4KeepGuard, r4MatchPointCell, r4MatchPointNow } from './R4MatchPoint';
import { consensusTeamRB } from './consensus/ConsensusTeam';
import { ironTeamBreach } from './IronGate';
import { ironViewNow } from './IronRead';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
// 這些局面（「一個不確定的人」、「尾家可疑」的後驗剛好落在門檻兩邊）是照 2026-12-17 以前的忠臣視角讀法（loyalFlowView=19）搭出來的；
// 預設改成「一個動作只算一次」（51）之後同一份紀錄的後驗移了一點，門檻的前提就不成立。這裡驗的是投票規則本身，所以釘住舊的讀法。
const T = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 19, ...over });
const OFF = T({ r4MatchPoint: 0 });
const v = (r: number, a: number, leader: string, team: string[], approved = false) => ({
  round: r, attempt: a, leader, team, approved, votes: Object.fromEntries(IDS.map((id) => [id, team.includes(id)])),
});

type Q = 'success' | 'fail';
/** BlueRound47.test.ts 的紀錄（R1 P5 P6 P7、R2 P10 P8 P9 P2、R3 P3 P1 P4 P6），第 4 局；`q` = 三局的結果（紅藍紅 = 1:2，藍紅藍 = 2:1）。 */
function r4(q: [Q, Q, Q], over: Partial<PlayerObservation> = {}): PlayerObservation {
  const fails = q.map((r) => (r === 'fail' ? 1 : 0));
  return {
    myPlayerId: 'P3', myRole: 'loyal', myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 4, currentLeader: 'P3', gamePhase: 'team_select', failCount: 0, questResults: q,
    questHistory: [
      { round: 1, team: ['P5', 'P6', 'P7'], result: q[0], failCount: fails[0] },
      { round: 2, team: ['P10', 'P8', 'P9', 'P2'], result: q[1], failCount: fails[1] },
      { round: 3, team: ['P3', 'P1', 'P4', 'P6'], result: q[2], failCount: fails[2] },
    ],
    voteHistory: [
      v(1, 1, 'P1', ['P1', 'P2', 'P3']), v(1, 2, 'P2', ['P2', 'P3', 'P9']), v(1, 3, 'P3', ['P3', 'P4', 'P2']), v(1, 4, 'P4', ['P4', 'P8', 'P10']),
      { ...v(1, 5, 'P5', ['P5', 'P6', 'P7'], true), votes: {} },
      v(2, 1, 'P6', ['P6', 'P5', 'P7', 'P2']), v(2, 2, 'P7', ['P7', 'P6', 'P5', 'P2']), v(2, 3, 'P8', ['P8', 'P9', 'P10', 'P4']), v(2, 4, 'P9', ['P9', 'P2', 'P5', 'P6']),
      { ...v(2, 5, 'P10', ['P10', 'P8', 'P9', 'P2'], true), votes: {} },
      { ...v(3, 5, 'P5', ['P3', 'P1', 'P4', 'P6'], true), votes: {} },
    ],
    lakeHistory: [], myLakeResults: [], proposedTeam: [],
    ...over,
  } as unknown as PlayerObservation;
}
const RBR: [Q, Q, Q] = ['fail', 'success', 'fail'];
const BRB: [Q, Q, Q] = ['success', 'fail', 'success'];
const START: AgentAction = { type: 'team_select', teamIds: ['P3', 'P1', 'P4', 'P6', 'P7'] };
const teamOf = (a: AgentAction): string[] => (a.type === 'team_select' ? a.teamIds : []);
const opts = bayesOptionsOf(T());

describe('r4MatchPoint: the flag', () => {
  it('registered: all-off 0, default 3, parses 0–3', () => {
    expect(LEGACY_AGENT_TUNING.r4MatchPoint).toBe(0);
    expect(DEFAULT_AGENT_TUNING.r4MatchPoint).toBe(3);
    expect(parseTuningFlag('r4MatchPoint')).toEqual({ r4MatchPoint: 3 });
    expect(parseTuningFlag('r4MatchPoint=1')).toEqual({ r4MatchPoint: 1 });
    expect(() => parseTuningFlag('r4MatchPoint=4')).toThrow();
  });
  it('the cell: R4, two fails needed, score 1:2 only; a real good seat (a red\'s loyal view is not)', () => {
    expect(r4MatchPointCell(r4(RBR))).toBe(true);
    expect(r4MatchPointCell(r4(['success', 'fail', 'fail']))).toBe(true);
    expect(r4MatchPointCell(r4(BRB))).toBe(false);
    expect(r4MatchPointCell(r4(RBR, { currentRound: 3 }))).toBe(false);
    expect(r4MatchPointNow(T(), r4(RBR), 1)).toBe(true);
    expect(r4MatchPointNow(T({ r4MatchPoint: 2 }), r4(RBR), 1)).toBe(false);
    expect(r4MatchPointNow(T(), r4(RBR, { seatTeam: 'evil', redLoyalView: true } as Partial<PlayerObservation>), 2)).toBe(false);
    expect(r4MatchPointNow(T(), r4(RBR, { myRole: 'assassin', myTeam: 'evil', seatTeam: 'evil' } as Partial<PlayerObservation>), 2)).toBe(false);
  });
});

describe('A1: the loyal leader at R4 1:2', () => {
  it('(a) the team holds the best P(fewer than two reds) within ε among the iron-logic-compliant teams, cleanest among those', () => {
    // 要一份「最乾淨的隊」和「最不會兩紅同車的隊」不同的紀錄：照鐵讀法還沒進後驗（`ironReadBelief`、`missionRole56`，#678）搭的，現在這一份兩隊剛好一樣。
    const X = { ironReadBelief: 0, missionRole56: 0 };
    const opts = bayesOptionsOf(T(X));
    const o = r4(RBR);
    const dflt = teamOf(goodCleanLeadTeam(T(X), o, START));
    const clean = teamOf(goodCleanLeadTeam({ ...OFF, ...X }, o, START));
    const below2 = (t: readonly string[]): number => bayesTeamRedsBelow(o, t, 2, opts)!;
    const cleanP = (t: readonly string[]): number => bayesTeamClean(o, t, opts)!;
    const view = ironViewNow(o);
    const others = IDS.filter((id) => id !== 'P3');
    const cands: string[][] = [];
    const pick = (k: number, acc: string[]): void => {
      if (acc.length === 4) { cands.push(['P3', ...acc]); return; }
      for (let i = k; i < others.length; i++) pick(i + 1, [...acc, others[i]]);
    };
    pick(0, []);
    const ok = cands.filter((t) => ironTeamBreach(o, t, view).length === 0);
    expect(ok.length).toBeGreaterThan(0);
    const top = Math.max(...ok.map(below2));
    // the max-clean team and the match-point team differ in this record
    expect(dflt).not.toEqual(clean);
    expect(ironTeamBreach(o, dflt, view)).toEqual([]);
    expect(below2(dflt)).toBeGreaterThanOrEqual(top - R4_MATCH_POINT_EPS - 1e-9);
    for (const t of ok.filter((x) => below2(x) >= top - R4_MATCH_POINT_EPS - 1e-12)) expect(cleanP(dflt)).toBeGreaterThanOrEqual(cleanP(t) - 1e-9);
    expect(dflt[0]).toBe('P3');
  });
  it('(b) the same record at 2:1: the old cleanest team; R3 unchanged', () => {
    const o = r4(BRB);
    expect(goodCleanLeadTeam(T(), o, START)).toEqual(goodCleanLeadTeam(OFF, o, START));
    const r3 = r4(['fail', 'success', 'fail'], { currentRound: 3, questResults: ['fail', 'success'] } as Partial<PlayerObservation>);
    const a: AgentAction = { type: 'team_select', teamIds: ['P3', 'P1', 'P4', 'P6'] };
    expect(goodCleanLeadTeam(T(), r3, a)).toEqual(goodCleanLeadTeam(OFF, r3, a));
  });
  it('the gates still bind', () => {
    const o = r4(RBR);
    const dflt = teamOf(goodCleanLeadTeam(T(), o, START));
    const barred = dflt.find((id) => id !== 'P3')!;
    const gated = teamOf(goodCleanLeadTeam(T(), o, START, (t) => !t.includes(barred)));
    expect(gated).not.toContain(barred);
  });
});

describe('A2: good votes at R4 1:2 read P(fewer than two reds)', () => {
  const ONE_UNSURE = ['P3', 'P2', 'P4', 'P8', 'P10'];
  const vote = (q: [Q, Q, Q], over: Partial<PlayerObservation> = {}): PlayerObservation =>
    r4(q, { gamePhase: 'team_vote', currentLeader: 'P4', proposedTeam: ONE_UNSURE, ...over });
  it('(c) teamSafeMinReds is 2 at 1:2 (both modes), 1 at 2:1, at R3 and with the setting off', () => {
    expect(teamSafeMinReds(T(), vote(RBR), 1)).toBe(2);
    expect(teamSafeMinReds(T(), vote(RBR), 2)).toBe(2);
    expect(teamSafeMinReds(T(), vote(BRB), 1)).toBe(1);
    expect(teamSafeMinReds(T(), vote(BRB), 2)).toBe(1);
    expect(teamSafeMinReds(T(), vote(RBR, { currentRound: 3 }), 1)).toBe(1);
    expect(teamSafeMinReds(OFF, vote(RBR), 1)).toBe(1);
  });
  it('(d) a team with one uncertain seat (P(clean) < 0.3, P(<2 reds) high) is not rejected at 1:2; it is at 2:1 or with the setting off', () => {
    const o = vote(RBR);
    // 「全乾淨」要在門檻 0.3 底下：兩批讀法（`leaderReads`、`ironReadBelief`，#678）都開時剛好是 0.3001，照沒開 `leaderReads` 的讀法考。
    const X = { leaderReads: 0 };
    const opts = bayesOptionsOf(T(X));
    expect(bayesTeamClean(o, ONE_UNSURE, opts)!).toBeLessThan(0.3);
    expect(bayesTeamRedsBelow(o, ONE_UNSURE, 2, opts)!).toBeGreaterThan(0.7);
    expect(goodCleanVoteReject(T(X), o)).toBe(false);
    expect(goodKeyVoteReject(T(X), o)).toBe(false);
    expect(goodCleanVoteReject({ ...OFF, ...X }, o)).toBe(true);
    expect(goodKeyVoteReject({ ...OFF, ...X }, o)).toBe(true);
    expect(goodCleanVoteReject(T(X), vote(BRB))).toBe(true);
    // the main loyal vote path (goodBayesVote) reads the same measure: on the team it approves (reason `mp`), off it before
    expect(bayesVoteCriteria(T(X), o)).toEqual({ vote: true, reason: 'mp' });
    expect(bayesVoteCriteria({ ...OFF, ...X }, o)).toEqual({ vote: false, reason: 'bad' });
  });
  it('(e) goodTailVote at 1:2 uses the two-red measure (off the team)', () => {
    // P9 off the team; the leader P2 → the forced fifth falls to P6 (on the failed R1 and R3 teams).
    const o = vote(RBR, { myPlayerId: 'P9', currentLeader: 'P2' });
    // 門檻放在兩把尺中間，考的是「1:2 換哪一把尺」：`leaderReads` 之後這隊「少於兩紅」是 0.699，剛好在預設門檻 0.7 底下一點點，拿預設值考會變成考運氣。
    const clean = bayesTeamClean(o, ONE_UNSURE, opts)!;
    const two = bayesTeamRedsBelow(o, ONE_UNSURE, 2, opts)!;
    expect(two).toBeGreaterThan(clean + 0.4);
    const bar = (clean + two) / 2;
    expect(goodTailVote(T({ r4MatchPoint: 0, goodTailVote: bar }), o)).toBe(false);
    expect(goodTailVote(T({ goodTailVote: bar }), o)).toBe(true);
    expect(goodTailVote(T({ goodTailVote: two + 0.01 }), o)).toBe(false);
  });
  it('(f) off the team: the two-red measure only adds outer whites; below the bar the old path decides (no `mp` reject)', () => {
    // P9 off a team holding the whole failed R1 team (P5 P6 P7: one certain red) and P1 from the failed R3 team
    const o = vote(RBR, { myPlayerId: 'P9', currentLeader: 'P2', proposedTeam: ['P2', 'P5', 'P6', 'P7', 'P1'] });
    // one certain red cannot fail a two-fail mission: no `provRed` veto at 1:2 (it still is with the setting off)
    expect(bayesVoteCriteria(OFF, o)).toEqual({ vote: false, reason: 'provRed' });
    const v = bayesVoteCriteria(T(), o)!;
    expect(v.vote).toBe(false);
    expect(v.reason).toBe('offDefault');
  });
});

describe('later layers do not undo it (r4KeepGuard → consensus layer)', () => {
  it('the consensus layer keeps P(fewer than two reds) within ε of the match-point team', () => {
    const o = r4(RBR);
    const team = teamOf(goodCleanLeadTeam(T(), o, START));
    const out = teamOf(consensusTeamRB(T(), o, { type: 'team_select', teamIds: team }, () => true));
    expect(bayesTeamRedsBelow(o, out, 2, opts)!).toBeGreaterThanOrEqual(bayesTeamRedsBelow(o, team, 2, opts)! - R4_MATCH_POINT_EPS - 1e-9);
    const guard = r4KeepGuard(T(), o, team, opts, R4_MATCH_POINT_EPS)!;
    expect(guard(team)).toBe(true);
    expect(r4KeepGuard(T(), r4(BRB), team, opts, R4_MATCH_POINT_EPS)).toBeNull();
  });
  it('紅藍紅: a team without the whole R2 team stays without it', () => {
    const o = r4(RBR);
    const noR2 = ['P3', 'P10', 'P8', 'P9', 'P1'];
    const guard = r4KeepGuard(T({ r4MatchPoint: 0 }), o, noR2, opts, R4_MATCH_POINT_EPS)!;
    expect(guard(['P3', 'P10', 'P8', 'P9', 'P2'])).toBe(false);
    expect(guard(['P3', 'P10', 'P8', 'P9', 'P4'])).toBe(true);
    expect(r4KeepGuard(T({ r4MatchPoint: 0, wcRbrR4WC: 0 }), o, noR2, opts, R4_MATCH_POINT_EPS)).toBeNull();
  });
});
