import { describe, expect, it } from 'vitest';
import type { PlayerObservation } from '../../ai/types';
import { SelfPlayEngine } from '../../ai/SelfPlayEngine';
import { DEFAULT_AGENT_TUNING } from '../../ai/AgentTuning';
import {
  IMITATION_VERSION, ImitationPolicy, SEAT3, TEAM3, TEAM_EXTRA3, VOTE3, QUEST3, combosOf, prepTeam, seatFeatures3, teamScores, teamSpot3,
  validateImitation, voteFeatures3, questFeatures3, type ImitationWeights,
} from '../imitation';
import { SEAT_FEATURES, VOTE_FEATURES, seatFeatures, voteFeatures } from '../residual';
import { fitLogistic3, fitTeam3, lbfgs, logLik, teamRow } from '../imitationFit';
import { evaluateKnight, teamInScope, predictTeam, predictVote, predictQuest, type Rec3, type TeamRec3, type VoteRec3, type QuestRec3, type Meta3 } from '../fidelityV3';
import { KnightAgent, knightLayerOf } from '../knightAgent';
import { validateProfile, type BotProfile } from '../profile';
import { formatKnightProfile } from '../styleKnights';
import { playTable, quietly, type Entrant } from '../table';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);

function obs(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P1', myRole: 'loyal' as PlayerObservation['myRole'], myTeam: 'good', playerCount: 10, allPlayerIds: IDS,
    knownEvils: [], currentRound: 1, currentLeader: 'P1', failCount: 0, questResults: [], gamePhase: 'team_select',
    voteHistory: [], questHistory: [], proposedTeam: [], lakeHistory: [], myLakeResults: [],
    ...over,
  };
}

/** 只看引擎（`eng`）的權重：模仿層會照引擎選。 */
const FOLLOW: ImitationWeights = {
  version: IMITATION_VERSION,
  team: { loyal: { eng: 3, exactEng: 5 }, red: { eng: 3, exactEng: 5 }, merlin: { eng: 3 }, percival: { eng: 3 } },
  vote: Object.fromEntries(['red', 'merlin', 'percival', 'loyal'].flatMap((g) => [[`${g}_on`, { eng: 4 }], [`${g}_off`, { eng: 4 }]])),
  quest: { eng: 4 },
  lakeTarget: { good: { eng: 4 }, evil: { eng: 4 } },
  lakeClaim: { eng: 4 },
  assassinate: { eng: 4 },
};

const mid = obs({
  currentRound: 3, currentLeader: 'P1', myRole: 'percival' as PlayerObservation['myRole'], knownWizards: ['P4', 'P7'],
  questResults: ['success', 'fail'],
  questHistory: [
    { round: 1, team: ['P2', 'P3', 'P1'], result: 'success', failCount: 0 },
    { round: 2, team: ['P4', 'P5', 'P6', 'P1'], result: 'fail', failCount: 1 },
  ],
  voteHistory: [
    { round: 1, attempt: 1, leader: 'P1', team: ['P1', 'P2', 'P3'], approved: true, votes: Object.fromEntries(IDS.map((id, i) => [id, i % 3 !== 2])) },
    { round: 2, attempt: 1, leader: 'P2', team: ['P4', 'P5', 'P6', 'P1'], approved: true, votes: Object.fromEntries(IDS.map((id, i) => [id, i % 2 === 0])) },
  ],
});

describe('v3 features', () => {
  it('keeps the v2 columns as a prefix', () => {
    const S2 = seatFeatures(mid, ['P1', 'P2', 'P3', 'P4'], DEFAULT_AGENT_TUNING);
    const S3 = seatFeatures3(mid, ['P1', 'P2', 'P3', 'P4'], DEFAULT_AGENT_TUNING);
    expect(S3).toHaveLength(10);
    expect(S3[0]).toHaveLength(SEAT3.length);
    for (let i = 0; i < 10; i++) expect(S3[i].slice(0, SEAT_FEATURES.length)).toEqual(S2[i]);
    const v = obs({ ...mid, gamePhase: 'team_vote', proposedTeam: ['P2', 'P4', 'P7', 'P8'], currentLeader: 'P10' });
    const x2 = voteFeatures(v, true, DEFAULT_AGENT_TUNING);
    const x3 = voteFeatures3(v, true, DEFAULT_AGENT_TUNING);
    expect(x3).toHaveLength(VOTE3.length);
    expect(x3.slice(0, VOTE_FEATURES.length)).toEqual(x2);
    // 兩根拇指都在隊上；P1 是 P10 之後的下一任隊長。
    expect(x3[VOTE3.indexOf('teamBothThumbs')]).toBe(1);
    expect(x3[VOTE3.indexOf('nextLeaderMe')]).toBe(1);
    expect(questFeatures3(obs({ myTeam: 'evil', myRole: 'assassin' as PlayerObservation['myRole'], proposedTeam: ['P1', 'P2', 'P3'] }), 'fail')).toHaveLength(QUEST3.length);
  });

  it('marks the seat offsets and who was on missions with me', () => {
    const S = seatFeatures3(mid, ['P1', 'P2', 'P3', 'P4'], DEFAULT_AGENT_TUNING);
    expect(S[1][SEAT3.indexOf('off1')]).toBe(1);
    expect(S[9][SEAT3.indexOf('off9')]).toBe(1);
    expect(S[3][SEAT3.indexOf('failWithMe')]).toBe(1);
    expect(S[1][SEAT3.indexOf('succWithMe')]).toBe(1);
    expect(S[1][SEAT3.indexOf('inMyLast')]).toBe(1);
  });

  it('scores every legal team as seat sums plus team features', () => {
    const spot = teamSpot3(mid, ['P1', 'P2', 'P3', 'P4'], DEFAULT_AGENT_TUNING);
    expect(spot.k).toBe(4);
    const prep = prepTeam(spot);
    expect(prep.combos).toHaveLength(combosOf(10, 4).length);
    const w = TEAM3.map((_, i) => ((i * 7) % 11) / 10 - 0.5);
    const z = teamScores(spot, prep, w);
    const c = 37;
    let manual = 0;
    for (const i of prep.combos[c]) for (let f = 0; f < SEAT3.length; f++) manual += w[f] * spot.S[i][f];
    for (let e = 0; e < TEAM_EXTRA3.length; e++) manual += w[SEAT3.length + e] * prep.E[c * TEAM_EXTRA3.length + e];
    expect(z[c]).toBeCloseTo(manual, 4);
    // 引擎的隊被標成 exactEng。
    const eng = prep.combos.findIndex((t) => t.join(',') === '0,1,2,3');
    expect(prep.E[eng * TEAM_EXTRA3.length + TEAM_EXTRA3.indexOf('exactEng')]).toBe(1);
  });
});

describe('ImitationPolicy (runtime)', () => {
  const p = new ImitationPolicy(FOLLOW, DEFAULT_AGENT_TUNING);

  it('follows the engine with engine-only weights and gives a ranked top three', () => {
    const top = p.rankTeams(mid, ['P1', 'P2', 'P5', 'P9'], 3);
    expect(top).toHaveLength(3);
    expect([...top[0].team].sort()).toEqual(['P1', 'P2', 'P5', 'P9']);
    expect(top[0].p).toBeGreaterThan(top[1].p);
    const v = obs({ ...mid, gamePhase: 'team_vote', proposedTeam: ['P2', 'P4', 'P7', 'P8'], currentLeader: 'P10' });
    expect(p.vote(v, false)).toBe(false);
    expect(p.vote(v, true)).toBe(true);
  });

  it('keeps the hard rules on mission cards and blue lake claims', () => {
    expect(p.questCard(obs({ myTeam: 'good' }), 'fail')).toBe('success');
    const red = obs({ myTeam: 'evil', myRole: 'assassin' as PlayerObservation['myRole'], gamePhase: 'quest_vote', proposedTeam: ['P1', 'P2', 'P3'], knownEvils: ['P2'] });
    // 隊上有看得到的隊友 → 照引擎。
    expect(p.questCard(red, 'success')).toBe('success');
    const twoFails = obs({ myTeam: 'evil', myRole: 'assassin' as PlayerObservation['myRole'], proposedTeam: ['P1', 'P3'], questResults: ['fail', 'fail'] });
    const failing = new ImitationPolicy({ version: 3, quest: { bias: -9 } }, DEFAULT_AGENT_TUNING);
    expect(failing.questCard(twoFails, 'fail')).toBe('fail');
    expect(p.lakeClaim(obs(), 'P3', 'evil', 'evil')).toBe('evil');
  });

  it('a knight with v3 weights plays a legal, reproducible table', async () => {
    const house: BotProfile = { schema: 2, name: 'AI騎士_測試', author: 'AI騎士團', official: true, style: '測試', imitation: FOLLOW };
    const engine = new SelfPlayEngine();
    const knight: Entrant = { id: 'knight', profile: house };
    const baike: Entrant = { id: 'baike', profile: null };
    const seats = [knight, baike, knight, baike, knight, baike, knight, baike, knight, baike];
    const a = await quietly(() => playTable(engine, seats, 'imitation-test|0'));
    const b = await quietly(() => playTable(engine, seats, 'imitation-test|0'));
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.seats).toHaveLength(10);
  }, 60_000);
});

describe('profile and version flag', () => {
  const house: BotProfile = { schema: 2, name: 'AI騎士_測試', author: 'AI騎士團', official: true, style: '測試', imitation: FOLLOW, residual: { version: 1, quest: { eng: 1 } } };

  it('accepts v3 weights only on official knights and round-trips the compact format', () => {
    expect(validateProfile(house, 'knight-test-01', { house: true }).ok).toBe(true);
    const v = validateProfile({ ...house, name: 'Test', author: 'octocat', official: undefined }, 'test-bot');
    expect(v.ok).toBe(false);
    expect(v.errors.join(' ')).toMatch(/imitation/);
    const back = JSON.parse(formatKnightProfile(house)) as BotProfile;
    expect(back.imitation).toEqual(FOLLOW);
  });

  it('rejects unknown features, wrong versions and out-of-range weights', () => {
    expect(validateImitation({ version: 3, quest: { nope: 1 } }, [])).toBeUndefined();
    expect(validateImitation({ version: 2 }, [])).toBeUndefined();
    expect(validateImitation({ version: 3, vote: { loyal_on: { eng: 99 } } }, [])).toBeUndefined();
    expect(validateImitation({ version: 3, team: { red: { off1_R1: 1.5 } } }, [])).toEqual({ version: 3, team: { red: { off1_R1: 1.5 } } });
  });

  it('uses v3 when present unless KNIGHT_MODEL=v2', () => {
    expect(knightLayerOf(house, {})?.version).toBe(3);
    expect(knightLayerOf(house, { KNIGHT_MODEL: 'v2' })?.version).toBe(1);
    expect(knightLayerOf({ residual: house.residual }, {})?.version).toBe(1);
    expect(knightLayerOf(null, {})).toBeUndefined();
    expect(new KnightAgent('P1', DEFAULT_AGENT_TUNING, FOLLOW).policyVersion).toBe(3);
  });
});

describe('fitting (L-BFGS)', () => {
  it('minimizes a convex quadratic', () => {
    const x = lbfgs((b, g) => { g[0] = 2 * (b[0] - 3); g[1] = 4 * (b[1] + 1); return (b[0] - 3) ** 2 + 2 * (b[1] + 1) ** 2; }, new Float64Array(2));
    expect(x[0]).toBeCloseTo(3, 4);
    expect(x[1]).toBeCloseTo(-1, 4);
  });

  it('learns a logistic preference and shrinks toward the prior', () => {
    const rows = Array.from({ length: 400 }, (_, i) => { const x = (i % 20) / 10 - 1; return { x: [1, x], y: (x > 0.1 ? 1 : 0) as 0 | 1 }; });
    const free = fitLogistic3(rows, 2, { lambda: 0.01 });
    expect(free[1]).toBeGreaterThan(2);
    const tight = fitLogistic3(rows, 2, { lambda: 1e6, prior: [0, -1] });
    expect(tight[1]).toBeCloseTo(-1, 2);
  });

  it('learns which seats a leader picks over all legal teams', () => {
    // 這位隊長每次都帶自己和下一家（off1）、下下家（off2）。
    const spot = teamSpot3(obs(), ['P5', 'P6', 'P7'], DEFAULT_AGENT_TUNING);
    const y = combosOf(10, 3).findIndex((c) => c.join(',') === '0,1,2');
    const rows = Array.from({ length: 30 }, () => teamRow(spot, y));
    const beta = fitTeam3(rows, { lambda: 0.1 });
    expect(logLik('team', rows, beta) / rows.length).toBeGreaterThan(Math.log(0.5));
    const top = predictTeam({ t: 'T', j: 0, p: 0, r: 1, a: 1, rf: 0, bw: 0, h: [1, 2, 3], d: [5, 6, 7], k: [5, 6, 7], S: spot.S as number[][], sz: 3, pp: [], lm: [], ml: [], pf: [], ps: [] }, beta);
    expect(top[0]).toEqual([1, 2, 3]);
  });
});

describe('fidelity evaluation', () => {
  const S = Array.from({ length: 10 }, (_, i) => SEAT3.map((n) => (n === 'self' ? (i === 0 ? 1 : 0) : 0)));
  const team: TeamRec3 = { t: 'T', j: 0, p: 0, r: 1, a: 1, rf: 0, bw: 0, h: [1, 2, 3], d: [1, 2, 4], k: [1, 2, 4], S, sz: 3, pp: [], lm: [], ml: [], pf: [], ps: [] };

  it('hard rules: a blocked top team falls through to the next one, a blocked approve stays a reject', () => {
    const w = TEAM3.map((n) => (n === 'self' ? 1 : 0));
    const bm = [0]; // combo 0 = 1,2,3
    const top = predictTeam({ ...team, bm }, w);
    expect(top[0]).not.toEqual([1, 2, 3]);
    const vote: VoteRec3 = { t: 'V', j: 0, p: 1, r: 3, a: 1, rf: 1, bw: 1, h: 1, d: 0, k: 0, x: VOTE3.map((n) => (n === 'bias' ? 1 : 0)), on: 0, ld: 0, tr: 1, to: 1, team: [2, 3, 4, 5], vb: 1 };
    const approve = VOTE3.map((n) => (n === 'bias' ? 5 : 0));
    expect(predictVote(vote, approve, 'good')).toBe(0);
    expect(predictVote({ ...vote, vb: 0 }, approve, 'good')).toBe(1);
    const q: QuestRec3 = { t: 'Q', j: 0, r: 1, rf: 0, bw: 0, h: 1, d: 0, k: 0, x: QUEST3.map((n) => (n === 'bias' ? 1 : 0)), seen: 1, sz: 3, qf: 1 };
    expect(predictQuest(q, QUEST3.map(() => 5))).toBe(0);
  });

  it('counts per-action agreement, the anomaly 2×2 and hard-rule overrides', () => {
    const v = (h: 0 | 1, on: 0 | 1, x: 0 | 1): VoteRec3 => ({ t: 'V', j: 0, p: 1, r: 2, a: 1, rf: 0, bw: 1, h, d: x, k: x, x: [], on, ld: 0, tr: 0, to: 0, team: [2, 3, 4, 5], vb: 0 });
    const records: Rec3[] = [{ ...team, a: 5 }, v(1, 0, 1), v(1, 0, 0), v(0, 1, 0), v(0, 0, 0)];
    const meta = new Map<number, Meta3>([[0, { t: 'M', j: 0, role: 'loyal', thumbs: [], merlin: 5, morgana: 6, killed: 0, winner: 'good' }]]);
    const e = evaluateKnight({
      records, meta, roleOf: () => 'loyal', gameOf: () => 'g1', include: () => true, cols: ['K'], missCol: 'K',
      predict: (_c, r) => (r.t === 'T' ? [r.k] : (r as VoteRec3).k),
    });
    expect(e.rates['team.top1'].K).toEqual({ n: 1, v: 0 });
    expect(e.rates.vote.K).toEqual({ n: 4, v: 0.75 });
    expect(e.confusion['blue｜不在隊上'].K).toEqual({ humanOnly: 1, knightOnly: 0, both: 1, neither: 1 });
    expect(e.confusion['blue｜在隊上'].K).toEqual({ humanOnly: 0, knightOnly: 0, both: 1, neither: 0 });
    expect(e.f1['abn.blue'].K.f1).toBeCloseTo(0.8, 3);
    expect(Object.keys(e.misses)).toEqual(expect.arrayContaining(['派隊', '投票']));
  });

  it('scores team proposals only from round 3, plus the 5th proposal of rounds 1 and 2 (owner 2026-12-01)', () => {
    expect([[1, 1], [1, 4], [2, 4], [1, 5], [2, 5], [3, 1], [4, 3], [5, 5]].map(([r, a]) => teamInScope({ r, a }))).toEqual([false, false, false, true, true, true, true, true]);
    const meta = new Map<number, Meta3>([[0, { t: 'M', j: 0, role: 'merlin', thumbs: [], merlin: 1, morgana: 6, killed: 0, winner: 'good' }]]);
    const hit = { ...team, k: [1, 2, 3] };
    const records: Rec3[] = [
      { ...team, r: 1, a: 1 }, { ...team, r: 1, a: 4 }, { ...team, r: 2, a: 3 }, // 不算：前兩局第 1–4 次（騎士都猜錯）
      { ...hit, r: 1, a: 5 }, { ...team, r: 2, a: 5 }, { ...hit, r: 3, a: 1 }, { ...team, r: 4, a: 2 },
    ];
    const e = evaluateKnight({
      records, meta, roleOf: () => 'merlin', gameOf: () => 'g1', include: () => true, cols: ['K'], missCol: 'K',
      predict: (_c, r) => [(r as TeamRec3).k],
    });
    expect(e.rates['team.top1'].K).toEqual({ n: 4, v: 0.5 });
    expect(e.rates['team.top3'].K).toEqual({ n: 4, v: 0.5 });
    expect(e.rates.overall.K).toEqual({ n: 4, v: 0.5 });
    expect(Object.keys(e.rates).filter((k) => k.startsWith('team.R')).sort()).toEqual(['team.R1A5', 'team.R2強制', 'team.R3', 'team.R4']);
    expect(Object.values(e.misses.派隊).reduce((t, n) => t + n, 0)).toBe(2);
    expect(Object.keys(e.merlin).every((k) => !/第 [12] 局/.test(k))).toBe(true);
  });
});
