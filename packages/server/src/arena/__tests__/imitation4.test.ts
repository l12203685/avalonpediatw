import { describe, expect, it } from 'vitest';
import type { PlayerObservation } from '../../ai/types';
import { DEFAULT_AGENT_TUNING } from '../../ai/AgentTuning';
import { IMITATION_VERSION, ImitationPolicy, SEAT3, VOTE3, pickCandidates3, seatFeatures3, teamSpot3, voteFeatures3, type ImitationWeights } from '../imitation';
import {
  IMITATION4_VERSION, ImitationPolicy4, POOLED_MODEL4, STAGE2_DIM, pairClass, pairSpot, treesScore, validateImitation4,
  type Imitation4Bundle, type Model4, type Tree,
} from '../imitation4';
import { PAIR_FEATURES, SEAT_EXTRA4, TEAM_EXTRA4, VOTE_EXTRA4, history4, pairFeatures, seatExtra4, teamExtra4, teamSpot4, voteExtra4 } from '../imitation4Features';
import { predictWith4, type V4Spec } from '../fidelityV4';
import { vectorsOfWeights, type LakeRec3, type TeamRec3, type VoteRec3 } from '../fidelityV3';
import { imitation4Enabled, knightLayerOf } from '../knightAgent';
import { validateProfile } from '../profile';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const r3 = (x: number): number => Math.round(x * 1000) / 1000;

function obs(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P1', myRole: 'loyal' as PlayerObservation['myRole'], myTeam: 'good', playerCount: 10, allPlayerIds: IDS,
    knownEvils: [], currentRound: 1, currentLeader: 'P1', failCount: 0, questResults: [], gamePhase: 'team_select',
    voteHistory: [], questHistory: [], proposedTeam: [], lakeHistory: [], myLakeResults: [],
    ...over,
  };
}

const mid = obs({
  currentRound: 3, currentLeader: 'P1', myRole: 'percival' as PlayerObservation['myRole'], knownWizards: ['P4', 'P7'],
  questResults: ['success', 'fail'],
  questHistory: [
    { round: 1, team: ['P2', 'P3', 'P1'], result: 'success', failCount: 0 },
    { round: 2, team: ['P4', 'P5', 'P6', 'P1'], result: 'fail', failCount: 1 },
  ],
  voteHistory: [
    { round: 1, attempt: 1, leader: 'P1', team: ['P1', 'P2', 'P3'], approved: true, votes: Object.fromEntries(IDS.map((id, i) => [id, i % 3 !== 2])) },
    { round: 2, attempt: 1, leader: 'P3', team: ['P3', 'P7', 'P8', 'P9'], approved: false, votes: Object.fromEntries(IDS.map((id, i) => [id, i % 4 === 0])) },
    { round: 2, attempt: 2, leader: 'P4', team: ['P4', 'P5', 'P6', 'P1'], approved: true, votes: Object.fromEntries(IDS.map((id, i) => [id, i % 2 === 0])) },
  ],
});

/** 一棵只看第 f 欄的樹：x[f] <= 0.5 → lo，否則 hi。 */
const stump = (f: number, lo: number, hi: number): Tree => ({ f: [f], t: [0.5], l: [~0], r: [~1], v: [lo, hi] });

/** 合成的全體模型：投票、派隊座位、湖中都只看「引擎」那一欄；相認紅同隊：第 3 局起全部出失敗。 */
const ENG = SEAT3.indexOf('eng');
const TEAM_EXTRA3_SWAP1 = 4; // TEAM_EXTRA3 的 swap1PrevProp
const SYN: Model4 = {
  version: 4, adopt: { vote: true, team: true, lake: true, pair: true },
  vote: { trees: [stump(VOTE3.indexOf('eng'), -2, 2)], shift: {} },
  team: { trees: [stump(ENG, -2, 2)], stage2: Object.fromEntries(['red', 'merlin', 'percival', 'loyal'].map((g) => [g, [1, ...new Array<number>(STAGE2_DIM - 1).fill(0)]])) },
  lake: { trees: [stump(ENG, -1, 3)], phi: [1, 2, 13, 8, 5] },
  pair: { w: [new Array<number>(PAIR_FEATURES.length).fill(0), PAIR_FEATURES.map((n) => (n === 'r3' || n === 'r4' ? 5 : 0))] },
};
const V3W: ImitationWeights = { version: IMITATION_VERSION, quest: { bias: -9 } };
const bundle: Imitation4Bundle = { version: 4, layer: { version: IMITATION4_VERSION }, v3: V3W };

describe('v4 features', () => {
  it('reads abnormal votes, consensus and lake/leader order from the public record', () => {
    const h = history4(mid);
    // P1（i=0）在 R2 第 1 次（P3 的隊，沒上）投贊成 → 外白；P9（i=8）在 R2 第 2 次沒上、投贊成 → 外白。
    expect(h.oW.get('P1')).toBe(1);
    expect(h.rejected).toEqual([['P3', 'P7', 'P8', 'P9']]);
    const S4 = seatExtra4(mid);
    expect(S4).toHaveLength(10);
    expect(S4[0]).toHaveLength(SEAT_EXTRA4.length);
    // 上一次失敗的隊：P4、P5、P6、P1。
    expect(S4[3][SEAT_EXTRA4.indexOf('onLastFailed')]).toBe(1);
    expect(S4[1][SEAT_EXTRA4.indexOf('lastSuccMember')]).toBe(1);
    const spot = teamSpot4(mid);
    const mask = (xs: number[]): number => xs.reduce((m, i) => m | (1 << i), 0);
    // 4 人隊含上一次（失敗）的 4 人 → 不是「包含上一次成功的隊」；和被否決的隊一模一樣 → exactRejected。
    expect(teamExtra4(spot, mask([2, 6, 7, 8]), 4)[TEAM_EXTRA4.indexOf('exactRejected')]).toBe(1);
    expect(teamExtra4(spot, mask([0, 3, 4, 5]), 4)[TEAM_EXTRA4.indexOf('ovLastGen')]).toBe(1);
    const v = obs({ ...mid, gamePhase: 'team_vote', proposedTeam: ['P3', 'P7', 'P8', 'P9'], currentLeader: 'P5' });
    const x4 = voteExtra4(v);
    expect(x4).toHaveLength(VOTE_EXTRA4.length);
    expect(x4[VOTE_EXTRA4.indexOf('exactRejected')]).toBe(1);
    expect(pairFeatures(obs({ myTeam: 'evil', currentRound: 2, proposedTeam: ['P1', 'P2'], knownEvils: ['P2'] }), 1)).toHaveLength(PAIR_FEATURES.length);
  });
});

describe('trees', () => {
  it('walks every tree and sums the leaves', () => {
    const t: Tree = { f: [0, 1], t: [0.5, 2], l: [1, ~0], r: [~2, ~1], v: [1, 2, 3] };
    expect(treesScore([t], [0, 1])).toBe(1);
    expect(treesScore([t], [0, 5])).toBe(2);
    expect(treesScore([t], [1, 0])).toBe(3);
    expect(treesScore([t, t], [1, 0])).toBe(6);
  });

  it('ships a valid pooled model file', () => {
    expect(POOLED_MODEL4.version).toBe(4);
    for (const k of ['vote', 'team', 'lake', 'pair'] as const) expect(typeof POOLED_MODEL4.adopt[k]).toBe('boolean');
    for (const tr of [...POOLED_MODEL4.vote.trees, ...POOLED_MODEL4.team.trees, ...POOLED_MODEL4.lake.trees]) {
      expect(tr.f.length).toBe(tr.t.length);
      expect(tr.l.length).toBe(tr.f.length);
      expect(tr.v.length).toBeGreaterThan(0);
    }
  });
});

describe('ImitationPolicy4 (runtime)', () => {
  const p = new ImitationPolicy4(bundle, DEFAULT_AGENT_TUNING, SYN);

  it('ranks legal teams of the right size (engine-only model → engine team first)', () => {
    const top = p.rankTeams(mid, ['P1', 'P2', 'P5', 'P9'], 3);
    expect(top).toHaveLength(3);
    expect([...top[0].team].sort()).toEqual(['P1', 'P2', 'P5', 'P9']);
    for (const t of top) expect(new Set(t.team).size).toBe(4);
    expect(p.team(mid, ['P1', 'P2', 'P5', 'P9']).sort()).toEqual(['P1', 'P2', 'P5', 'P9']);
  });

  it('votes and picks the lake target from the trees', () => {
    const v = obs({ ...mid, gamePhase: 'team_vote', proposedTeam: ['P2', 'P4', 'P7', 'P8'], currentLeader: 'P10' });
    expect(p.vote(v, true)).toBe(true);
    expect(p.vote(v, false)).toBe(false);
    expect(p.voteLogit(v, true)).toBeCloseTo(2, 6);
    expect(p.lakeTarget(mid, ['P3', 'P6', 'P8'], 'P6')).toBe('P6');
  });

  it('two recognised reds on a mission: the mission-level model off match point, the engine at match point (A1 / INV-Q2)', () => {
    const red = (over: Partial<PlayerObservation>): PlayerObservation => obs({
      myTeam: 'evil', myRole: 'assassin' as PlayerObservation['myRole'], gamePhase: 'quest_vote', proposedTeam: ['P1', 'P2', 'P3', 'P4'], knownEvils: ['P2'], ...over,
    });
    const r3spot = red({ currentRound: 3, questResults: ['success', 'fail'] });
    expect(pairSpot(r3spot)).toBe(true);
    expect(p.questCard(r3spot, 'success')).toBe('fail');
    // 第 1 局：模型說「沒人出」→ 成功（即使引擎出失敗）。
    expect(p.questCard(red({ currentRound: 1, proposedTeam: ['P1', 'P2', 'P3'] }), 'fail')).toBe('success');
    // 聽牌：藍方已兩勝／紅方已兩敗 → 一律照引擎（不會比 INV-Q2 少出失敗）。
    for (const qr of [['success', 'success'], ['fail', 'fail'], ['success', 'fail', 'success']] as Array<Array<'success' | 'fail'>>) {
      const s = red({ currentRound: qr.length + 1, questResults: qr });
      expect(pairSpot(s)).toBe(false);
      expect(p.questCard(s, 'fail')).toBe('fail');
      expect(p.questCard(s, 'success')).toBe('success');
    }
    // 藍方永遠成功；沒有相認紅同隊 → v3。
    expect(p.questCard(obs({ myTeam: 'good', proposedTeam: ['P1', 'P2'] }), 'fail')).toBe('success');
    const solo = red({ currentRound: 2, knownEvils: ['P9'], questResults: ['success'] });
    expect(pairSpot(solo)).toBe(false);
    expect(p.questCard(solo, 'fail')).toBe(new ImitationPolicy(V3W, DEFAULT_AGENT_TUNING).questCard(solo, 'fail'));
    expect(pairClass(SYN, pairFeatures(r3spot, 1))).toBe(2);
  });

  it('falls back to v3 for actions that are not adopted', () => {
    const off: Model4 = { ...SYN, adopt: { vote: false, team: false, lake: false, pair: false } };
    const p4 = new ImitationPolicy4(bundle, DEFAULT_AGENT_TUNING, off);
    const p3 = new ImitationPolicy(V3W, DEFAULT_AGENT_TUNING);
    const v = obs({ ...mid, gamePhase: 'team_vote', proposedTeam: ['P2', 'P4', 'P7', 'P8'], currentLeader: 'P10' });
    expect(p4.vote(v, true)).toBe(p3.vote(v, true));
    expect(p4.rankTeams(mid, ['P1', 'P2', 'P5', 'P9'])).toEqual(p3.rankTeams(mid, ['P1', 'P2', 'P5', 'P9']));
    expect(p4.lakeTarget(mid, ['P3', 'P6', 'P8'], 'P6')).toBe(p3.lakeTarget(mid, ['P3', 'P6', 'P8'], 'P6'));
  });

  it('gives the same decisions as the offline evaluation on the extracted record (same scoring code)', () => {
    // 照 fidelityExtract.ts 的方式把局面存成紀錄，再用評估的 predictWith4 算一次：和上場一樣。
    const model: Model4 = {
      ...SYN,
      team: {
        ...SYN.team, trees: [stump(SEAT3.indexOf('pRed'), 1, -1), stump(ENG, 0, 0.7)],
        // 第三段（重排前 12 名）：看「和上一次提議差一個人」那一欄與 Σ自己。
        rerank: { trees: [stump(1 + TEAM_EXTRA3_SWAP1, 0, 1), stump(21, 0, -0.5)], k: 12 },
      },
    };
    const pol = new ImitationPolicy4(bundle, DEFAULT_AGENT_TUNING, model);
    const spec: V4Spec = { model, layer: bundle.layer, withPlayer: true, use: new Set(['vote', 'team', 'lake', 'pair']), v3: vectorsOfWeights(V3W), pairOf: new Map() };
    const eng = ['P1', 'P2', 'P5', 'P9'];
    const s3 = teamSpot3(mid, eng, DEFAULT_AGENT_TUNING);
    const s4 = teamSpot4(mid);
    const seat = (ix: number[]): number[] => ix.map((i) => i + 1);
    const rec: TeamRec3 = {
      t: 'T', j: 0, p: 0, r: 3, a: 1, rf: 1, bw: 1, h: [1, 2, 3, 4], d: [], k: [1, 2, 5, 9], S: s3.S.map((row) => row.map(r3)), sz: 4,
      pp: seat(s3.prev), lm: seat(s3.last), ml: seat(s3.myLast), pf: s3.pairFail.map((x) => [...x]), ps: s3.pairSucc.map((x) => [...x]),
      S4: s4.S4, lms: s4.lmSucc, rej: s4.rej, ru: s4.ru, ls: s4.ls,
    };
    const live = pol.rankTeams(mid, eng, 3).map((t) => t.team.map((id) => IDS.indexOf(id) + 1).sort((a, b) => a - b));
    expect(predictWith4(spec, rec, 'percival')).toEqual(live);
    const v = obs({ ...mid, gamePhase: 'team_vote', proposedTeam: ['P2', 'P4', 'P7', 'P8'], currentLeader: 'P10' });
    const vrec: VoteRec3 = {
      t: 'V', j: 0, p: 0, r: 3, a: 1, rf: 1, bw: 1, h: 1, d: 1, k: 1, x: voteFeatures3(v, true, DEFAULT_AGENT_TUNING).map(r3), on: 0, ld: 0, tr: 0, to: 0,
      team: [2, 4, 7, 8], vb: 0, x4: voteExtra4(v),
    };
    expect(predictWith4(spec, vrec, 'percival')).toBe(pol.vote(v, true) ? 1 : 0);
    const c = pickCandidates3(mid, ['P3', 'P6', 'P8'], 'P8', DEFAULT_AGENT_TUNING);
    const S4 = seatExtra4(mid);
    const lrec: LakeRec3 = {
      t: 'L', j: 0, r: 3, rf: 1, bw: 1, h: 3, d: 8, k: 8, c: [3, 6, 8], X: c.X.map((row) => row.map(r3)), hc: 0, X4: c.ids.map((id) => S4[IDS.indexOf(id)]),
    };
    expect((predictWith4(spec, lrec, 'percival') as number[])[0]).toBe(IDS.indexOf(pol.lakeTarget(mid, ['P3', 'P6', 'P8'], 'P8')) + 1);
    expect(seatFeatures3(mid, eng, DEFAULT_AGENT_TUNING)).toHaveLength(10);
  });
});

describe('loading v4', () => {
  const house = {
    residual: { version: 1 }, imitation: V3W, imitation4: { version: IMITATION4_VERSION, vote: { loyal_on: [0.1, -0.2, 0.3] } },
  };

  it('uses v4 when the profile has it, KNIGHT_MODEL=v3 / v2 roll back', () => {
    expect(knightLayerOf(house, {})?.version).toBe(4);
    expect(knightLayerOf(house, { KNIGHT_MODEL: 'v3' })?.version).toBe(3);
    expect(knightLayerOf(house, { KNIGHT_MODEL: 'v2' })?.version).toBe(1);
    expect(knightLayerOf({ imitation: V3W }, {})?.version).toBe(3);
    expect(imitation4Enabled({ KNIGHT_MODEL: ' V3 ' })).toBe(false);
  });

  it('validates the per-player layer', () => {
    const errors: string[] = [];
    expect(validateImitation4(house.imitation4, errors)).toEqual(house.imitation4);
    expect(errors).toEqual([]);
    const bad: string[] = [];
    expect(validateImitation4({ version: 4, vote: { loyal_on: [1, 2] }, team: { nobody: [] }, extra: 1 }, bad)).toBeUndefined();
    expect(bad.length).toBeGreaterThanOrEqual(3);
    const prof = validateProfile({ schema: 2, name: 'AI騎士_測試', author: 'AI騎士團', official: true, style: '測試', imitation: V3W, imitation4: house.imitation4 }, 'knight-test-01', { house: true });
    expect(prof.errors).toEqual([]);
    expect(prof.ok).toBe(true);
    expect(prof.profile?.imitation4).toEqual(house.imitation4);
    const community = validateProfile({ schema: 1, name: 'X', author: 'x', style: 'x', imitation4: house.imitation4 }, 'x', {});
    expect(community.ok).toBe(false);
  });
});
