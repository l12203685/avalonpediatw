/**
 * 牌譜總庫版的三張真人資料表（2026-12-08）：形狀與值域、重算流程的決定性、`AVALON_AI_TABLES` 開關（預設仍是凍結快照）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { AI_TABLE_SOURCE, AI_TABLE_SOURCE_ENV, parseAiTableSource } from './aiTableSource';
import { ASSASSIN_FEATURE_NAMES, bundledAssassinModelWeights } from './assassin/AssassinModel';
import { ASSASSIN_MODEL_WEIGHTS } from './assassin/assassinModelWeights';
import { ASSASSIN_MODEL_WEIGHTS_GAMEDB } from './assassin/assassinModelWeights.gamedb';
import { buildExample, fitAssassinWeights, renderAssassinWeightsTs, type Example } from './assassin/assassinTrain';
import { bayesMissionCell } from './belief/BayesBelief';
import {
  HUMAN_TABLE_SECTIONS, buildHumanTable, missionFailCounts, renderHumanTable, renderMissionFailCountsTs,
} from './belief/fitLikelihoods';
import TABLE_SNAPSHOT from './belief/likelihoods.json';
import TABLE_GAMEDB from './belief/likelihoods_gamedb.json';
import { tableGamesFromGameDb, type TableGames } from './benchmark/tableGames';
import { MISSION_FAIL_COUNTS, missionLikelihood } from './GoodLakeInfo';
import { MISSION_FAIL_COUNTS_GAMEDB } from './missionFailCounts.gamedb';

type Cells = Record<string, [number, number]>;
type Json = Record<string, unknown>;
const snapshot = TABLE_SNAPSHOT as unknown as Json;
const gamedb = TABLE_GAMEDB as unknown as Json;
const trim = (t: readonly (readonly (readonly number[])[])[]): number[][][] =>
  t.map((row) => row.map((d) => { const x = [...d]; while (x.length && x[x.length - 1] === 0) x.pop(); return x; }));

let cachedDb: unknown;
function gameDb(): unknown {
  cachedDb ??= JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'game_db.json'), 'utf8'));
  return cachedDb;
}
const metaOf = (g: TableGames) => ({ source: g.label, games: g.games.length, fittedAt: g.lastDate, inputDigest: g.digest });

describe('牌譜總庫版的表：形狀與值域', () => {
  it('信念表和現行真人表同一組欄位，現行表有的格子都在', () => {
    expect(Object.keys(gamedb).filter((k) => !['source', 'games', 'fittedAt', 'inputDigest'].includes(k)).sort()).toEqual([...HUMAN_TABLE_SECTIONS].sort());
    expect(Object.keys(snapshot).filter((k) => !['source', 'games', 'fittedAt'].includes(k)).sort()).toEqual([...HUMAN_TABLE_SECTIONS].sort());
    for (const name of HUMAN_TABLE_SECTIONS) {
      const missing = Object.keys(snapshot[name] as Json).filter((k) => !(k in (gamedb[name] as Json)));
      expect(missing, name).toEqual([]);
    }
    expect(gamedb.games as number).toBeGreaterThanOrEqual(snapshot.games as number);
    expect(gamedb.inputDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(gamedb.fittedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('[次數, 總數] 的格子：整數、0 ≤ 次數 ≤ 總數', () => {
    for (const name of ['vote', 'voteRole', 'voteBite', 'redLake'] as const) {
      for (const [key, [hit, n]] of Object.entries(gamedb[name] as Cells)) {
        expect(Number.isInteger(hit) && Number.isInteger(n), `${name} ${key}`).toBe(true);
        expect(hit, `${name} ${key}`).toBeGreaterThanOrEqual(0);
        expect(hit, `${name} ${key}`).toBeLessThanOrEqual(n);
        expect(n, `${name} ${key}`).toBeGreaterThan(0);
      }
    }
    for (const name of ['proposal', 'proposalRole'] as const) {
      for (const [key, c] of Object.entries(gamedb[name] as Record<string, number>)) {
        expect(Number.isInteger(c) && c > 0, `${name} ${key}`).toBe(true);
        expect(key).toMatch(/^(good|evil|merlin|morgana)\|(r12|r3)\|[0-4]$/);
      }
    }
  });

  it('任務失敗張數：失敗牌不會比隊上的紅多；每一局的任務都數到', () => {
    const mission = gamedb.mission as Record<string, number[]>;
    let missions = 0;
    for (const [key, dist] of Object.entries(mission)) {
      expect(key).toMatch(/^[1-5]\|[0-4]$/);
      const reds = Number(key.split('|')[1]);
      expect(dist).toHaveLength(6);
      dist.forEach((c, f) => {
        expect(Number.isInteger(c) && c >= 0, key).toBe(true);
        if (f > reds) expect(c, `${key} 失敗 ${f}`).toBe(0);
        missions += c;
      });
    }
    // 一局 3–5 個任務
    expect(missions).toBeGreaterThanOrEqual(3 * (gamedb.games as number));
    expect(missions).toBeLessThanOrEqual(5 * (gamedb.games as number));
  });

  it('好人湖的任務失敗牌表 = 信念表的 mission 欄（總庫版逐格相同；現行表也是——這是它的來源）', () => {
    expect(missionFailCounts(gamedb.mission as Record<string, number[]>)).toEqual(MISSION_FAIL_COUNTS_GAMEDB);
    expect(trim(missionFailCounts(snapshot.mission as Record<string, number[]>))).toEqual(trim(MISSION_FAIL_COUNTS));
    expect(MISSION_FAIL_COUNTS_GAMEDB).toHaveLength(5);
    MISSION_FAIL_COUNTS_GAMEDB.forEach((row) => {
      expect(row).toHaveLength(5);
      row.forEach((dist, k) => expect(dist.length === 0 || dist.length === k + 1).toBe(true));
    });
    // 現行表有資料的格子，總庫版也都有，而且次數不會少太多（總庫是快照的超集，只有少數局被更正）
    MISSION_FAIL_COUNTS.forEach((row, r) => row.forEach((dist, k) => {
      const now = MISSION_FAIL_COUNTS_GAMEDB[r][k];
      const sum = (d: readonly number[]): number => d.reduce((a, b) => a + b, 0);
      if (sum(dist) > 0) expect(sum(now), `R${r + 1} 紅 ${k}`).toBeGreaterThanOrEqual(sum(dist) - 5);
    }));
  });

  it('刺殺權重：特徵和模型同序、數值有限、量級合理', () => {
    expect(ASSASSIN_MODEL_WEIGHTS_GAMEDB.features).toEqual([...ASSASSIN_FEATURE_NAMES]);
    expect(ASSASSIN_MODEL_WEIGHTS_GAMEDB.weights).toHaveLength(ASSASSIN_FEATURE_NAMES.length);
    for (const w of ASSASSIN_MODEL_WEIGHTS_GAMEDB.weights) {
      expect(Number.isFinite(w)).toBe(true);
      expect(Math.abs(w)).toBeLessThan(20);
    }
    expect(ASSASSIN_MODEL_WEIGHTS_GAMEDB.weights.some((w) => w !== 0)).toBe(true);
    expect(ASSASSIN_MODEL_WEIGHTS_GAMEDB.version).toMatch(/^game_db（資料到 \d{4}-\d{2}-\d{2}） \d+ games \(train \d+\), λ=[0-9.]+$/);
    expect(ASSASSIN_MODEL_WEIGHTS_GAMEDB.version).not.toBe(ASSASSIN_MODEL_WEIGHTS.version);
  });
});

describe('重算流程是決定性的', () => {
  it('同一份總庫重跑、或把總庫裡的局倒過來排，信念表與任務表逐位元相同', () => {
    const doc = gameDb() as { games: unknown[] };
    const a = tableGamesFromGameDb(doc);
    const b = tableGamesFromGameDb({ ...doc, games: [...doc.games].reverse() });
    expect(a.games.length).toBeGreaterThan(2000);
    expect(b.digest).toBe(a.digest);
    expect(b.games.map((g) => g.id)).toEqual(a.games.map((g) => g.id));
    const ta = buildHumanTable(a.games, metaOf(a));
    const tb = buildHumanTable(b.games, metaOf(b));
    expect(renderHumanTable(tb)).toBe(renderHumanTable(ta));
    expect(renderHumanTable(buildHumanTable(a.games, metaOf(a)))).toBe(renderHumanTable(ta));
    const ts = (t: Json, g: TableGames): string => renderMissionFailCountsTs(missionFailCounts(t.mission as Record<string, number[]>), metaOf(g));
    expect(ts(tb, b)).toBe(ts(ta, a));
    // 不帶名字、不帶單局內容
    expect(a.games.every((g) => g.names.every((n) => n === ''))).toBe(true);
    expect(Object.keys(ta)).toEqual(['source', 'games', 'fittedAt', 'inputDigest', ...HUMAN_TABLE_SECTIONS]);
  });

  it('局的內容變了，digest 跟著變', () => {
    const doc = gameDb() as { games: { status?: string }[] };
    const a = tableGamesFromGameDb(doc);
    const firstOk = doc.games.findIndex((g) => g.status === 'ok');
    const fewer = tableGamesFromGameDb({ ...doc, games: doc.games.filter((_, i) => i !== firstOk) });
    expect(fewer.games.length).toBeLessThan(a.games.length);
    expect(fewer.digest).not.toBe(a.digest);
  });

  it('刺殺模型：同一批局擬合兩次，權重檔逐位元相同', () => {
    const games = tableGamesFromGameDb(gameDb()).games;
    const examples = games.map(buildExample).filter((e): e is Example => e !== null).slice(0, 150);
    expect(examples).toHaveLength(150);
    const fit = (): string => {
      const f = fitAssassinWeights(examples, { l2: 0.1, folds: 5, iters: 60 });
      return renderAssassinWeightsTs({ version: 'test', features: [...ASSASSIN_FEATURE_NAMES], weights: f.weights }, 'ASSASSIN_MODEL_WEIGHTS_GAMEDB', ['x']);
    };
    const first = fit();
    expect(fit()).toBe(first);
    expect(first).toContain('export const ASSASSIN_MODEL_WEIGHTS_GAMEDB: AssassinModelWeights = {');
    for (const ex of examples) {
      expect(ex.label).toBeGreaterThanOrEqual(0);
      expect(ex.rows).toHaveLength(ex.candidates.length);
      for (const row of ex.rows) expect(row.every(Number.isFinite)).toBe(true);
    }
  });
});

describe('AVALON_AI_TABLES 開關', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

  it('沒設、空字串、亂填都是凍結快照；只有 gamedb 才換', () => {
    expect(parseAiTableSource(undefined)).toBe('snapshot');
    expect(parseAiTableSource('')).toBe('snapshot');
    expect(parseAiTableSource('snapshot')).toBe('snapshot');
    expect(parseAiTableSource('true')).toBe('snapshot');
    expect(parseAiTableSource('gamedb')).toBe('gamedb');
    expect(parseAiTableSource(' GameDB ')).toBe('gamedb');
  });

  it('預設（線上）讀的是現行三張表', () => {
    expect(process.env[AI_TABLE_SOURCE_ENV]).toBeUndefined();
    expect(AI_TABLE_SOURCE).toBe('snapshot');
    expect(bundledAssassinModelWeights()).toBe(ASSASSIN_MODEL_WEIGHTS);
    const [fail0, fail1] = MISSION_FAIL_COUNTS[0][1];
    expect(missionLikelihood(1, 1, 1)).toBeCloseTo((fail1 + 0.5) / (fail0 + fail1 + 1), 12);
    const d = (snapshot.mission as Record<string, number[]>)['1|1'];
    expect(bayesMissionCell({}, 1, 1, 1)).toBeCloseTo((d[1] + 1) / (d[0] + d[1] + 2), 12);
  });

  it('AVALON_AI_TABLES=gamedb：三張表一起換成總庫版', async () => {
    vi.stubEnv(AI_TABLE_SOURCE_ENV, 'gamedb');
    vi.resetModules();
    const src = await import('./aiTableSource');
    const model = await import('./assassin/AssassinModel');
    const weights = await import('./assassin/assassinModelWeights.gamedb');
    const lake = await import('./GoodLakeInfo');
    const belief = await import('./belief/BayesBelief');
    expect(src.AI_TABLE_SOURCE).toBe('gamedb');
    expect(model.bundledAssassinModelWeights()).toBe(weights.ASSASSIN_MODEL_WEIGHTS_GAMEDB);
    const [fail0, fail1] = MISSION_FAIL_COUNTS_GAMEDB[0][1];
    expect(lake.missionLikelihood(1, 1, 1)).toBeCloseTo((fail1 + 0.5) / (fail0 + fail1 + 1), 12);
    // 匯出的現行表不動（舊表沒有刪、沒有改）
    expect(lake.MISSION_FAIL_COUNTS).toEqual(MISSION_FAIL_COUNTS);
    const d = (gamedb.mission as Record<string, number[]>)['1|1'];
    expect(belief.bayesMissionCell({}, 1, 1, 1)).toBeCloseTo((d[1] + 1) / (d[0] + d[1] + 2), 12);
    expect(belief.bayesMissionCell({}, 1, 1, 1)).not.toBe(bayesMissionCell({}, 1, 1, 1));
  });
});
