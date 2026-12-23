/**
 * 資訊流研究原型（src/ai/infl）的單元測試（2026-11-04）。正式流程沒有讀這些模組；這裡只確認原型算的是它說的東西。
 * 固定局 = `benchmark/benchmark.test.ts` 的牌譜 #1（手工核對過）。
 */
import { describe, it, expect } from 'vitest';
import { parseReplayGame, type PaipuRow, type ReplayGame } from '../benchmark/sheetsReplay';
import { fitLogisticRegression, sigmoid } from './logistic';
import { bitOf, flowOfGame, lakeSig, popcount, sameFactsBefore, seatViewObs, type Flow } from './flow';
import { BASE_FEATURES, FlowFeatures, N_BASE, N_EXTRA } from './voteFeatures';
import { PolicyVoteReader, featureColumns, truthOf, type PolicyModel } from './policyModel';
import { fitCellTables } from './cellTables';
import { bestTeamMask, sharesOf, skeletonPosterior } from './posterior';
import { RecursiveProposalReader, recursiveModels } from './recursiveRead';
import { roleKingLabel, roleKings } from './roleKings';
import { buildReplayObservation } from '../benchmark/replayObservation';
import { ROLE_CLASSES } from './voteFeatures';

const NAMES = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A0'];
function row(text: string, code: string, result: string): PaipuRow {
  const r: Record<string, string> = { 流水號: 'T1', 文字記錄: text, 配置: code, 結果: result, 刺殺: '' };
  ['玩1', '玩2', '玩3', '玩4', '玩5', '玩6', '玩7', '玩8', '玩9', '玩0'].forEach((col, i) => { r[col] = NAMES[i]; });
  return r;
}
const GAME1_TEXT = [
  '147', '269', '349', '468', '358', 'ooo',
  '3589 6+', '3578', '4589', '3589 1+', '3590', 'ooox',
  '0>2 x',
  '1358 5-', '2358 5-', '3459 59-', '3457 45-', '3568', 'ooox',
  '2>8 x',
  '12347 7- 6+', '14679', 'oooxx',
].join('\n');
function game1(): ReplayGame {
  const res = parseReplayGame(row(GAME1_TEXT, '901836', '三紅'));
  if (!res.ok) throw new Error(res.reason);
  return res.game;
}

describe('fitLogisticRegression', () => {
  it('recovers the coefficients of a synthetic logistic model', () => {
    let s = 12345;
    const rnd = (): number => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    const xs: number[][] = [];
    const ys: number[] = [];
    for (let n = 0; n < 20000; n++) {
      const x = [1, rnd() * 2 - 1, rnd() < 0.5 ? 1 : 0];
      xs.push(x);
      ys.push(rnd() < sigmoid(-0.5 + 2 * x[1] + 1.2 * x[2]) ? 1 : 0);
    }
    const b = fitLogisticRegression(xs, ys, { lambda: 0.01 });
    expect(b[0]).toBeCloseTo(-0.5, 0);
    expect(b[1]).toBeCloseTo(2, 0);
    expect(b[2]).toBeCloseTo(1.2, 0);
  });

  it('keeps masked columns at zero', () => {
    const b = fitLogisticRegression([[1, 1], [1, 0], [1, 1], [1, 0]], [1, 0, 1, 1], { cols: [1, 0] });
    expect(b[1]).toBe(0);
  });
});

describe('flow — INFL as seen from a seat at a proposal', () => {
  const g = game1();
  const flow = flowOfGame(g);
  const truth = truthOf(g, flow);

  it('cuts the history at the proposal and adds only the seat’s own lake results (under the world)', () => {
    // proposal 12 = R3 third proposal (3459); the R2 lake 10>2 is public by then, the R3 lake 2>8 is not.
    const o = seatViewObs(flow, 12, 'P10', truth.w);
    expect(o.voteHistory).toHaveLength(12);
    expect(o.questHistory.map((q) => q.round)).toEqual([1, 2]);
    expect(o.lakeHistory?.map((l) => l.holderId)).toEqual(['P10']);
    expect(o.myLakeResults).toEqual([{ round: 2, targetId: 'P2', result: 'good' }]);
    // In a world where P2 is red, P10 saw red.
    expect(seatViewObs(flow, 12, 'P10', truth.w | bitOf(flow, 'P2')).myLakeResults?.[0].result).toBe('evil');
    expect(lakeSig(flow, 12, 'P10', truth.w)).not.toBe(lakeSig(flow, 12, 'P10', truth.w | bitOf(flow, 'P2')));
    expect(lakeSig(flow, 12, 'P3', truth.w)).toBe(lakeSig(flow, 12, 'P3', truth.w | bitOf(flow, 'P2')));
  });

  it('marks 鐵咬: R3 3459 keeps the R2 failed team 3590 but seat 10', () => {
    const ff = new FlowFeatures(flow);
    const bite = BASE_FEATURES.indexOf('bite');
    expect(ff.base(12, 'P10', truth.w)[bite]).toBe(1);
    expect(ff.base(12, 'P9', truth.w)[bite]).toBe(0);
    expect(ff.base(10, 'P10', truth.w)[bite]).toBe(0); // 1358 drops 9 and 10
  });
});

describe('policy posterior', () => {
  const g = game1();
  const flow = flowOfGame(g);
  const ff = new FlowFeatures(flow);
  const cells = fitCellTables([g]);
  const obs = buildReplayObservation(g, 2, { kind: 'team_vote', proposal: 16 });

  it('a flat vote model (p = ½ for every vote) reads nothing: same posterior as not reading votes', () => {
    const zero: PolicyModel = { beta: Object.fromEntries(ROLE_CLASSES.map((c) => [c, new Float64Array(N_BASE + N_EXTRA)])) as PolicyModel['beta'], residual: false, useBayesView: false };
    const pol = skeletonPosterior(obs, cells, { kind: 'policy', reader: new PolicyVoteReader(zero, ff) });
    const none = skeletonPosterior(obs, cells, { kind: 'none' });
    expect(pol.worlds).toEqual(none.worlds);
    pol.wts.forEach((w, i) => expect(w).toBeCloseTo(none.wts[i], 10));
    expect(sharesOf(pol)[1]).toBe(0); // the viewer (P2, loyal) is never red
  });

  it('feature columns: no residual and no Bayes view drop exactly those columns', () => {
    const cols = featureColumns({ residual: false, useBayesView: false });
    expect(cols.reduce((a, b) => a + b, 0)).toBe(N_BASE + N_EXTRA - 2 - 5);
  });

  it('bestTeamMask enumerates every team with the leader', () => {
    let seen = 0;
    const best = bestTeamMask((m) => { seen++; return m === 0b1111 ? 1 : 0; }, flow.ids, 'P1', 4);
    expect(seen).toBe(84); // C(9, 3)
    expect(best.mask).toBe(0b1111);
  });
});

describe('讀者接著同一局較短的資訊流算（只求快，數字不變）', () => {
  const full = flowOfGame(game1());
  /** 走到第 n 次提議（不含）為止看得到的資訊流。 */
  const upTo = (n: number): Flow => {
    const { round } = full.votes[n];
    return { ...full, votes: full.votes.slice(0, n), quests: full.quests.filter((q) => q.round < round), lakes: full.lakes.filter((l) => l.round < round) };
  };
  const { vote, proposal } = recursiveModels();
  const features = (f: Flow): FlowFeatures => new FlowFeatures(f, { useBayesView: true });
  const worlds = Array.from({ length: 1 << 10 }, (_, w) => w).filter((w) => popcount(w) === 4);
  const viewers = [['P1', null], ['P5', null], ['P9', null], ['P3', bitOf(full, 'P9') | bitOf(full, 'P1') | bitOf(full, 'P8')]] as const;

  it('一次一次接手，和每次從頭算完全一樣（票、派隊、每個觀察者、每個世界）', () => {
    // 第 1–5 次提議是第 1 局、6–10 第 2 局、11–15 第 3 局（前面多一個湖）、16 起第 4 局（再多一個湖）。
    let from = 4;
    let ff = features(upTo(from));
    let votes = new PolicyVoteReader(vote, ff);
    let teams = new RecursiveProposalReader(proposal, ff);
    for (const n of [7, 11, 13, 16]) {
      for (const w of worlds) for (const [id, sees] of viewers) { votes.worldLog(id, from, w, sees); teams.worldLog(id, from, w, () => false); }
      const longer = features(upTo(n));
      longer.adoptFrom(ff, from);
      const v2 = new PolicyVoteReader(vote, longer);
      v2.adoptFrom(votes, from);
      const t2 = new RecursiveProposalReader(proposal, longer, { reader: teams, upTo: from });
      const fresh = features(upTo(n));
      const v0 = new PolicyVoteReader(vote, fresh);
      const t0 = new RecursiveProposalReader(proposal, fresh);
      for (const [id, sees] of viewers) {
        expect(worlds.map((w) => v2.worldLog(id, n, w, sees))).toEqual(worlds.map((w) => v0.worldLog(id, n, w, sees)));
        expect(worlds.map((w) => t2.worldLog(id, n, w, (l) => l === 'P2'))).toEqual(worlds.map((w) => t0.worldLog(id, n, w, (l) => l === 'P2')));
      }
      ff = longer; votes = v2; teams = t2; from = n;
    }
  });

  it('之前的任務或湖不一樣就不能接手；之後才有的不影響', () => {
    const a = upTo(12);
    expect(sameFactsBefore(a, upTo(16), 3)).toBe(true);
    expect(sameFactsBefore(a, { ...a, quests: a.quests.map((q) => ({ ...q, failCount: 0, result: 'success' as const })) }, 3)).toBe(false);
    expect(sameFactsBefore(full, { ...full, lakes: full.lakes.slice(1) }, 4)).toBe(false);
    expect(sameFactsBefore(full, { ...full, lakes: full.lakes.slice(0, 1) }, 3)).toBe(true);
    expect(sameFactsBefore(a, { ...a, evilCount: 3 }, 1)).toBe(false);
  });
});

describe('roleKings', () => {
  it('ranks by raw win rate with a game floor and labels by role and rank only', () => {
    expect(roleKingLabel('merlin', 1)).toBe('梅林王#1');
    const c = roleKings([], 3);
    expect(c.rank.size).toBe(0);
  });
});
