/**
 * `AgentTuning.percivalLines`（PercivalLines.ts）：派西的五條線。假局面。
 */
import { describe, it, expect } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, resolveAgentTuning, type AgentTuning } from './AgentTuning';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { percivalFirstProposal, percivalInformedScores, percivalLinesApplies, percivalLinesRead, percivalLinesScore, percivalLinesTeam, percivalLinesVote, percivalTiltedPost } from './PercivalLines';
import { HeuristicAgent } from './HeuristicAgent';
import { ironTeamBreach } from './IronGate';
import type { AgentAction, PlayerObservation, QuestRecord, VoteRecord } from './types';

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];
const ON: AgentTuning = resolveAgentTuning({ percivalLines: 0.9 }, { ...DEFAULT_AGENT_TUNING });

function votesFor(team: readonly string[]): Record<string, boolean> {
  return Object.fromEntries(IDS.map((id) => [id, team.includes(id)]));
}

/** R1：四次否決、第五次（P5）的隊出任務。 */
function r1History(team: string[], fails: number): { voteHistory: VoteRecord[]; questHistory: QuestRecord[] } {
  const voteHistory: VoteRecord[] = [1, 2, 3, 4].map((a) => {
    const leader = IDS[a - 1];
    const t = [leader, IDS[a % 10], IDS[(a + 1) % 10]];
    return { round: 1, attempt: a, leader, team: t, approved: false, votes: votesFor(t) };
  });
  voteHistory.push({ round: 1, attempt: 5, leader: 'P5', team, approved: true, votes: votesFor(IDS) });
  return { voteHistory, questHistory: [{ round: 1, team, result: fails > 0 ? 'fail' : 'success', failCount: fails }] };
}

/** 派西 P6 當 R2 第一個隊長。 */
function r2(thumbs: [string, string], hist: { voteHistory: VoteRecord[]; questHistory: QuestRecord[] }, partial: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P6',
    myRole: 'percival',
    myTeam: 'good',
    playerCount: 10,
    allPlayerIds: IDS,
    knownEvils: [],
    knownWizards: thumbs,
    currentRound: 2,
    currentLeader: 'P6',
    failCount: 0,
    questResults: hist.questHistory.map((q) => q.result),
    gamePhase: 'team_select',
    voteHistory: hist.voteHistory,
    questHistory: hist.questHistory,
    proposedTeam: [],
    lakeHistory: [],
    ...partial,
  };
}

const select = (teamIds: string[]): AgentAction => ({ type: 'team_select', teamIds });

describe('percivalLines 開關', () => {
  it('基準線與 legacy 都關；只寫名稱 = 0.9；λ 只寫名稱 = 0.03', () => {
    expect(LEGACY_AGENT_TUNING.percivalLines).toBe(0);
    expect(LEGACY_AGENT_TUNING.percivalLinesHide).toBe(0);
    expect(parseTuningFlag('percivalLines')).toEqual({ percivalLines: 0.9 });
    expect(parseTuningFlag('percivalLinesHide')).toEqual({ percivalLinesHide: 0.03 });
    expect(() => parseTuningFlag('percivalLines=2')).toThrow();
  });

  it('關著時回傳同一個動作；只動派西當隊長、第 2 局起', () => {
    const obs = r2(['P1', 'P9'], r1History(['P5', 'P7', 'P8'], 0));
    const a = select(['P6', 'P1', 'P9', 'P2']);
    expect(percivalLinesTeam(resolveAgentTuning({ percivalLines: 0 }, { ...DEFAULT_AGENT_TUNING }), obs, a)).toBe(a);
    expect(percivalLinesApplies(ON, obs)).toBe(true);
    expect(percivalLinesApplies(ON, { ...obs, myRole: 'loyal' })).toBe(false);
    expect(percivalLinesApplies(ON, { ...obs, currentRound: 1 })).toBe(false);
    expect(percivalLinesApplies(ON, { ...obs, gamePhase: 'team_vote' })).toBe(false);
    expect(percivalLinesApplies(ON, { ...obs, knownWizards: ['P1'] })).toBe(false);
  });
});

describe('還沒分出來：不同時派兩根拇指、不靠任何一根', () => {
  it('兩根拇指同隊（一張失敗就夠）兩個假設下都是 0 → 換掉', () => {
    const obs = r2(['P1', 'P9'], r1History(['P5', 'P7', 'P8'], 0));
    const out = percivalLinesTeam(ON, obs, select(['P6', 'P1', 'P9', 'P2']));
    expect(out.type).toBe('team_select');
    const team = (out as { teamIds: string[] }).teamIds;
    expect(team).toContain('P6');
    expect(team.filter((id) => id === 'P1' || id === 'P9').length).toBeLessThan(2);
  });

  it('沒有資訊時：換出來的隊兩根拇指都不帶（交集）', () => {
    const obs = r2(['P1', 'P9'], r1History(['P5', 'P7', 'P8'], 0));
    const post = bayesWorlds(obs, bayesOptionsOf(ON));
    const read = percivalLinesRead(ON, obs, post);
    expect(read.merlin).toBeNull();
    const out = percivalLinesTeam(ON, obs, select(['P6', 'P1', 'P9', 'P2'])) as { teamIds: string[] };
    expect(out.teamIds.some((id) => id === 'P1' || id === 'P9')).toBe(false);
  });
});

describe('分出來了：採用梅林的資訊', () => {
  it('自己湖到莫甘娜 → 另一根是梅林；只照梅林那一邊的世界挑隊，莫甘娜不上隊', () => {
    const hist = r1History(['P5', 'P7', 'P8'], 1);
    // R2 的湖：派西湖了 P9（紅＝莫甘娜）→ P1 是梅林。
    const obs = r2(['P1', 'P9'], hist, {
      currentRound: 3,
      questHistory: [...hist.questHistory, { round: 2, team: ['P2', 'P3', 'P4', 'P10'], result: 'success', failCount: 0 }],
      questResults: ['fail', 'success'],
      voteHistory: [...hist.voteHistory, { round: 2, attempt: 1, leader: 'P6', team: ['P2', 'P3', 'P4', 'P10'], approved: true, votes: votesFor(IDS) }],
      lakeHistory: [{ round: 2, holderId: 'P6', targetId: 'P9', declaredClaim: 'evil' }],
      myLakeResults: [{ round: 2, targetId: 'P9', result: 'evil' }],
    });
    const post = bayesWorlds(obs, bayesOptionsOf(ON));
    const read = percivalLinesRead(ON, obs, post);
    expect(read.certainMerlin).toBe('P1');
    expect(read.merlin).toBe('P1');
    // 梅林的世界：派莫甘娜的隊一定失敗。
    expect(percivalLinesScore(ON, obs, post, read, ['P6', 'P9', 'P2', 'P3']).score).toBe(0);
    const out = percivalLinesTeam(ON, obs, select(['P6', 'P9', 'P2', 'P3'])) as { teamIds: string[] };
    expect(out.teamIds).not.toContain('P9');
    expect(out.teamIds).toContain('P6');
  });

  it('梅林自己派過的隊（梅林看得到的紅不在上面）在梅林的世界裡比較乾淨', () => {
    const hist = r1History(['P5', 'P7', 'P8'], 1);
    // P1（梅林）在 R2 派了 P1 P2 P3 P4（被否決）；派西湖了 P9＝紅。
    const merlinTeam = ['P1', 'P2', 'P3', 'P4'];
    const obs = r2(['P1', 'P9'], hist, {
      currentRound: 2,
      currentLeader: 'P6',
      failCount: 1,
      voteHistory: [...hist.voteHistory, { round: 2, attempt: 1, leader: 'P1', team: merlinTeam, approved: false, votes: votesFor(merlinTeam) }],
      myLakeResults: [{ round: 1, targetId: 'P9', result: 'evil' }],
      lakeHistory: [{ round: 1, holderId: 'P6', targetId: 'P9', declaredClaim: 'evil' }],
    });
    const post = bayesWorlds(obs, bayesOptionsOf(ON));
    const read = percivalLinesRead(ON, obs, post);
    expect(read.merlin).toBe('P1');
    const withMerlinsPicks = percivalLinesScore(ON, obs, post, read, ['P6', 'P2', 'P3', 'P4']).pA;
    const withR1Fail = percivalLinesScore(ON, obs, post, read, ['P6', 'P5', 'P7', 'P8']).pA;
    expect(withMerlinsPicks).toBeGreaterThan(withR1Fail);
  });

  it('λ：分數相同時帶梅林的隊扣分', () => {
    const hist = r1History(['P5', 'P7', 'P8'], 1);
    const obs = r2(['P1', 'P9'], hist, { myLakeResults: [{ round: 1, targetId: 'P9', result: 'evil' }], lakeHistory: [{ round: 1, holderId: 'P6', targetId: 'P9', declaredClaim: 'evil' }] });
    const hide = resolveAgentTuning({ percivalLines: 0.9, percivalLinesHide: 0.05 }, { ...DEFAULT_AGENT_TUNING });
    const post = bayesWorlds(obs, bayesOptionsOf(hide));
    const read = percivalLinesRead(hide, obs, post);
    const s = percivalLinesScore(hide, obs, post, read, ['P6', 'P1', 'P2', 'P3']);
    expect(s.score).toBeCloseTo(s.pA - 0.05, 9);
  });
});

describe('鐵邏輯', () => {
  it('換出來的隊不違反鐵邏輯（第三方讀主觀視角、鐵咬）', () => {
    const hist = r1History(['P5', 'P7', 'P8'], 1);
    for (const thumbs of [['P1', 'P9'], ['P2', 'P10'], ['P3', 'P7']] as Array<[string, string]>) {
      const obs = r2(thumbs, hist);
      const out = percivalLinesTeam(ON, obs, select(['P6', ...thumbs, 'P4']));
      if (out.type !== 'team_select') throw new Error('expected a team');
      expect(ironTeamBreach(obs, out.teamIds)).toEqual([]);
    }
  });

  it('HeuristicAgent 開著時派西 R2 的提議最後一步仍過鐵邏輯', () => {
    const hist = r1History(['P5', 'P7', 'P8'], 1);
    const obs = r2(['P1', 'P9'], hist);
    const agent = new HeuristicAgent('P6', undefined, undefined, { percivalLines: 0.9 });
    agent.onGameStart(obs);
    const a = agent.act(obs);
    if (a.type !== 'team_select') throw new Error('expected a team');
    expect(a.teamIds).toContain('P6');
    expect(ironTeamBreach(obs, a.teamIds)).toEqual([]);
    expect(a.teamIds.filter((id) => id === 'P1' || id === 'P9').length).toBeLessThan(2);
  });
});

describe('第 2 局起不再照派自己第一次的提議（percivalLinesFresh）', () => {
  /** R1：派西（P6）第一次當隊長派 P6 P2 P3（否決），之後 P5 的隊出任務成功。 */
  function withFirst(): { voteHistory: VoteRecord[]; questHistory: QuestRecord[] } {
    const h = r1History(['P5', 'P7', 'P8'], 0);
    h.voteHistory[3] = { round: 1, attempt: 4, leader: 'P6', team: ['P6', 'P2', 'P3'], approved: false, votes: votesFor(['P6', 'P2', 'P3']) };
    return h;
  }
  const FRESH = resolveAgentTuning({ percivalLines: 0.9, percivalLinesFresh: 1 }, { ...DEFAULT_AGENT_TUNING });

  it('找得到自己第一次的提議', () => {
    expect(percivalFirstProposal(r2(['P1', 'P9'], withFirst()))).toEqual(['P6', 'P2', 'P3']);
  });

  it('原車＋1（整隊照派第一次的提議）會被換掉；關著時照舊', () => {
    const obs = r2(['P1', 'P9'], withFirst());
    const stale = select(['P6', 'P2', 'P3', 'P4']);
    const out = percivalLinesTeam(FRESH, obs, stale) as { teamIds: string[] };
    expect(['P6', 'P2', 'P3'].every((id) => out.teamIds.includes(id))).toBe(false);
    expect(out.teamIds).toContain('P6');
    const off = resolveAgentTuning({ percivalLines: 0.9, percivalLinesFresh: 0 }, { ...DEFAULT_AGENT_TUNING });
    const kept = percivalLinesTeam(off, obs, stale) as { teamIds: string[] };
    // 關著時只照分數換（不一定換）；開著時一定不是原車＋1。
    expect(kept.teamIds).toContain('P6');
  });

  it('拇指的資訊進來之後，提議跟著變（湖到莫甘娜 → 梅林派過的人上隊）', () => {
    const h = withFirst();
    // R2：梅林候選 P1 派了 P1 P4 P7 P10（否決）；派西接著當隊長。
    const p1Team = ['P1', 'P4', 'P7', 'P10'];
    const base: Partial<PlayerObservation> = {
      failCount: 1,
      voteHistory: [...h.voteHistory, { round: 2, attempt: 1, leader: 'P1', team: p1Team, approved: false, votes: votesFor(p1Team) }],
    };
    const before = percivalLinesTeam(FRESH, r2(['P1', 'P9'], h, base), select(['P6', 'P2', 'P3', 'P4'])) as { teamIds: string[] };
    const after = percivalLinesTeam(FRESH, r2(['P1', 'P9'], h, {
      ...base,
      myLakeResults: [{ round: 1, targetId: 'P9', result: 'evil' }],
      lakeHistory: [{ round: 1, holderId: 'P6', targetId: 'P9', declaredClaim: 'evil' }],
    }), select(['P6', 'P2', 'P3', 'P4'])) as { teamIds: string[] };
    expect([...after.teamIds].sort()).not.toEqual([...before.teamIds].sort());
    expect(after.teamIds).not.toContain('P9');
  });
});

describe('讀拇指以外的人（percivalInformedRead）', () => {
  /** R3：P4 在隊外贊成兩次（外白），P2 在隊上反對（內黑）。 */
  function history(): VoteRecord[] {
    const h = r1History(['P5', 'P7', 'P8'], 0).voteHistory;
    const t1 = ['P3', 'P5', 'P7', 'P8'];
    const t2 = ['P2', 'P3', 'P5', 'P10'];
    const v1 = votesFor(t1); v1.P4 = true;
    const v2 = votesFor(t2); v2.P4 = true; v2.P2 = false;
    return [...h, { round: 3, attempt: 1, leader: 'P3', team: t1, approved: false, votes: v1 }, { round: 3, attempt: 2, leader: 'P10', team: t2, approved: false, votes: v2 }];
  }

  it('外白 +1、內黑 −1；拇指、隊長、自己不算', () => {
    const obs = r2(['P1', 'P9'], { voteHistory: history(), questHistory: [] }, { currentRound: 3 });
    const sc = percivalInformedScores(obs);
    expect(sc.get('P4')).toBe(2);
    expect(sc.get('P2')).toBe(-1);
    expect(sc.has('P1')).toBe(false);
    expect(sc.has('P9')).toBe(false);
    expect(sc.has('P6')).toBe(false);
  });

  it('傾斜後「像有資訊」的人比較紅、「像忠臣」的人比較好', () => {
    const obs = r2(['P1', 'P9'], { voteHistory: history(), questHistory: [{ round: 1, team: ['P5', 'P7', 'P8'], result: 'success', failCount: 0 }] }, { currentRound: 3 });
    const tun = resolveAgentTuning({ percivalLines: 0.9, percivalInformedRead: 0.5 }, { ...DEFAULT_AGENT_TUNING });
    const post = bayesWorlds(obs, bayesOptionsOf(tun));
    const tilt = percivalTiltedPost(tun, obs, post);
    const red = (p: { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number }, id: string): number =>
      p.worlds.reduce((acc, w, i) => acc + ((w & p.bitOf(id)) ? p.wts[i] : 0), 0) / p.wts.reduce((a, b) => a + b, 0);
    expect(red(tilt, 'P4')).toBeGreaterThan(red(post, 'P4'));
    expect(red(tilt, 'P2')).toBeLessThan(red(post, 'P2'));
  });

  it('投票：第 3 局起隊上有「像有資訊」的人、成功率低 → 反對；第 1、2 局不動', () => {
    const tun = resolveAgentTuning({ percivalLines: 0.9, percivalInformedRead: 0.5 }, { ...DEFAULT_AGENT_TUNING });
    // 第 1 局失敗的隊（P4 P5 P9）＋外白兩次的 P4：成功率低。
    const h = r1History(['P4', 'P5', 'P9'], 1);
    const vh = [...h.voteHistory, ...history().slice(5)];
    const team = ['P3', 'P4', 'P5', 'P9'];
    const obs = r2(['P1', 'P9'], { voteHistory: vh, questHistory: h.questHistory }, {
      currentRound: 3, currentLeader: 'P3', gamePhase: 'team_vote', proposedTeam: team, failCount: 2,
    });
    expect(percivalLinesVote(tun, obs, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: false });
    expect(percivalLinesVote(tun, { ...obs, currentRound: 2 }, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: true });
    expect(percivalLinesVote(resolveAgentTuning({ percivalLines: 0.9 }, { ...DEFAULT_AGENT_TUNING }), obs, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: true });
  });

  it('投票：自己這一局派過的隊被別人再派一次，不改成反對（`rules488` 位元 4）；沒派過的一樣反對', () => {
    const tun = (rules488: number): AgentTuning => resolveAgentTuning({ percivalLines: 0.9, percivalInformedRead: 0.5, rules488 }, { ...DEFAULT_AGENT_TUNING });
    const h = r1History(['P4', 'P5', 'P9'], 1);
    const mine = ['P6', 'P2', 'P4', 'P5'];
    const led = { round: 3, attempt: 3, leader: 'P6', team: mine, approved: false, votes: votesFor(mine) };
    const at = (leader: string): PlayerObservation => r2(['P1', 'P9'], { voteHistory: [...h.voteHistory, ...history().slice(5), { ...led, leader }], questHistory: h.questHistory },
      { currentRound: 3, currentLeader: 'P7', gamePhase: 'team_vote', proposedTeam: mine, failCount: 3 });
    const approve: AgentAction = { type: 'team_vote', vote: true };
    expect([0, 4].map((r) => percivalLinesVote(tun(r), at('P6'), approve))).toEqual([{ type: 'team_vote', vote: false }, approve]);
    expect([0, 4].map((r) => percivalLinesVote(tun(r), at('P2'), approve))).toEqual([{ type: 'team_vote', vote: false }, { type: 'team_vote', vote: false }]);
  });
});
