/**
 * 牌譜總庫版的強者表與世界線表（2026-12-08）：形狀與值域、12/5 定義那一版重算的決定性（同一批資料才比逐字，見 `strongDigest`）、`AVALON_AI_TABLES` 的 `strong`／`strong-pr80`／
 * `worldline`（預設仍是現行的表）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  AI_STRONG_TABLE_SOURCE, AI_TABLE_SOURCE_ENV, AI_WORLDLINE_TABLE_SOURCE, parseAiStrongTableSource, parseAiTableSource, parseAiWorldLineTableSource,
} from './aiTableSource';
import { WORLD_LINE_COMPS, WORLD_LINE_TABLES_75, type WorldLineTables } from './assassin/WorldLines75';
import WL_SNAPSHOT from './assassin/worldLines75Tables.json';
import WL_GAMEDB from './assassin/worldLines75Tables.gamedb.json';
import { bayesVoteCell } from './belief/BayesBelief';
import { STRONG_TABLE_SECTIONS, fitStrongTable, pr80Selector, renderStrongTable, strongSelectionDigest } from './belief/fitLikelihoods';
import STRONG_SNAPSHOT from './belief/likelihoods_strong.json';
import STRONG_GAMEDB from './belief/likelihoods_strong_gamedb.json';
import STRONG_GAMEDB_PR80 from './belief/likelihoods_strong_gamedb_pr80.json';
import { joinDataset, tableGamesFromGameDb } from './benchmark/tableGames';

type Cells = Record<string, [number, number]>;
type Json = Record<string, unknown>;
const META = ['source', 'games', 'fittedAt', 'inputDigest', 'strongDigest'];
const strongOld = STRONG_SNAPSHOT as unknown as Json;
const strongNew: Record<string, Json> = { facet: STRONG_GAMEDB as unknown as Json, pr80: STRONG_GAMEDB_PR80 as unknown as Json };
const wlOld = WL_SNAPSHOT as unknown as WorldLineTables;
const wlNew = WL_GAMEDB as unknown as WorldLineTables;
const serverDir = path.resolve(__dirname, '..', '..');
const smooth = (c: number[]): number => (c[0] + 1) / (c[1] + 2);

describe('總庫版強者表：形狀與值域', () => {
  for (const [def, table] of Object.entries(strongNew)) {
    it(`${def}：和現行強者表同一組欄位，現行表有的格子都在`, () => {
      expect(Object.keys(table).filter((k) => !META.includes(k))).toEqual([...STRONG_TABLE_SECTIONS]);
      expect(Object.keys(strongOld).filter((k) => !META.includes(k))).toEqual([...STRONG_TABLE_SECTIONS]);
      for (const name of STRONG_TABLE_SECTIONS) {
        const missing = Object.keys(strongOld[name] as Json).filter((k) => !(k in (table[name] as Json)));
        expect(missing, name).toEqual([]);
      }
      expect(table.games as number).toBeGreaterThanOrEqual(strongOld.games as number);
      expect(table.inputDigest).toMatch(/^[0-9a-f]{64}$/);
    });

    it(`${def}：[次數, 總數] 的格子 0 ≤ 次數 ≤ 總數、提議的次數是正的、任務牌的分布非負`, () => {
      for (const name of ['vote', 'voteRole', 'voteKey', 'voteAlone', 'voteBite', 'redLake'] as const) {
        for (const [key, [hit, n]] of Object.entries(table[name] as Cells)) {
          expect(Number.isFinite(hit) && Number.isFinite(n), `${name} ${key}`).toBe(true);
          expect(hit, `${name} ${key}`).toBeGreaterThanOrEqual(0);
          expect(hit, `${name} ${key}`).toBeLessThanOrEqual(n);
          expect(n, `${name} ${key}`).toBeGreaterThan(0);
        }
      }
      for (const name of ['proposal', 'proposalRole'] as const) {
        for (const [key, c] of Object.entries(table[name] as Record<string, number>)) expect(c, `${name} ${key}`).toBeGreaterThan(0);
      }
      for (const [key, dist] of Object.entries(table.mission as Record<string, number[]>)) {
        expect(dist.every((x) => Number.isInteger(x) && x >= 0), key).toBe(true);
      }
    });

    it(`${def}：格子的 key 沒有座位編號，也沒有玩家名（只有陣營／角色、在不在隊上、第幾局這一類）`, () => {
      const allowed = /^[a-z0-9|+\-_.]+$/i;
      for (const name of STRONG_TABLE_SECTIONS) {
        for (const key of Object.keys(table[name] as Json)) {
          expect(key, `${name} ${key}`).toMatch(allowed);
          expect(key, `${name} ${key}`).not.toMatch(/seat/i);
        }
        expect(Object.keys(table[name] as Json).sort(), name).toEqual(Object.keys(strongOld[name] as Json).sort());
      }
    });
  }

  it('12/5 定義那一版：重算是決定性的；和表頭同一批資料（兩個 digest 都一樣）時，和存的表逐字相同', () => {
    const games = tableGamesFromGameDb(JSON.parse(fs.readFileSync(path.join(serverDir, 'game_db.json'), 'utf8')));
    const info = joinDataset(games.games, JSON.parse(fs.readFileSync(path.join(serverDir, 'games_cache.json'), 'utf8')));
    const sel = pr80Selector(games.games, info);
    const pr80 = strongNew.pr80;
    const meta = {
      source: String(pr80.source), games: games.games.length, fittedAt: games.lastDate, inputDigest: games.digest,
      strongDigest: strongSelectionDigest(games.games, sel),
    };
    const fit = (): string => renderStrongTable(fitStrongTable(games.games, sel, 200, meta));
    const first = fit();
    expect(fit()).toBe(first);
    expect(Object.keys(JSON.parse(first) as Json)).toEqual(Object.keys(pr80));
    expect(pr80.strongDigest).toMatch(/^[0-9a-f]{64}$/);
    // 存的表是表頭那一批資料算的。每晚更新加了局（inputDigest 變），或座位更正改了之後每一局的開打前 PR（strongDigest 變；
    // #582 之後第一次更新就是這樣：兩局的重複座位修好，原本沒有開打前 PR 的這兩局進了 PR 計算），就不是同一批，不比逐字——
    // 不然每晚更新都會讓 main 變紅。要換成新資料的表：npx tsx scripts/fitBeliefLikelihoods.ts --strong --source gamedb --strong-def pr80。
    // 表頭的 fittedAt 來自局的日期，不在 inputDigest 裡（只改日期時兩個 digest 不變），所以也要一樣才算同一批。
    const sameBatch = meta.inputDigest === pr80.inputDigest && meta.strongDigest === pr80.strongDigest && meta.fittedAt === pr80.fittedAt;
    if (sameBatch) {
      const saved = fs.readFileSync(path.join(__dirname, 'belief', 'likelihoods_strong_gamedb_pr80.json'), 'utf8').replace(/\r\n/g, '\n');
      expect(first).toBe(saved);
    }
  }, 120_000);

  it('strongDigest：誰算強者變了（開打前 PR、暫定、局）就變；不影響誰是強者的（名字）不變', () => {
    type Seat = { names: string[]; prs: number[] | null; prov: boolean[] | null };
    const roles = Array.from({ length: 10 }, () => 'loyal');
    const games = [{ id: 'g1', seatRoles: roles }, { id: 'g2', seatRoles: roles }];
    const seat = (prs: number[] | null, prov = Array.from({ length: 10 }, () => false), names = Array.from({ length: 10 }, () => '')): Seat => ({ names, prs, prov });
    const prs = [90, 10, 85, 20, 30, 40, 50, 60, 70, 79];
    const digest = (info: Map<string, Seat>, gs = games): string => strongSelectionDigest(gs, pr80Selector(gs, info));
    const base = digest(new Map([['g1', seat(prs)], ['g2', seat(null)]]));
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(digest(new Map([['g1', seat(prs)], ['g2', seat(null)]]))).toBe(base);
    expect(digest(new Map([['g1', seat(prs, undefined, prs.map((_, i) => `p${i}`))], ['g2', seat(null)]]))).toBe(base);
    expect(digest(new Map([['g1', seat(prs.map((p, i) => (i === 1 ? p + 5 : p)))], ['g2', seat(null)]]))).toBe(base);
    expect(digest(new Map([['g1', seat(prs.map((p, i) => (i === 9 ? 80 : p)))], ['g2', seat(null)]]))).not.toBe(base);
    expect(digest(new Map([['g1', seat(prs, prs.map((_, i) => i === 0))], ['g2', seat(null)]]))).not.toBe(base);
    expect(digest(new Map([['g1', seat(prs)], ['g2', seat(prs)]]))).not.toBe(base);
    expect(digest(new Map([['g1', seat(prs)], ['g2', seat(null)]]), [games[0], { id: 'g3', seatRoles: roles }])).not.toBe(base);
  });
});

describe('總庫版世界線表：形狀與值域', () => {
  it('同一組分量、同一個收縮強度，權重是有限的數', () => {
    expect([...wlNew.comps]).toEqual([...WORLD_LINE_COMPS]);
    expect([...wlOld.comps]).toEqual([...WORLD_LINE_COMPS]);
    expect(wlNew.kappa).toBe(wlOld.kappa);
    expect(wlNew.weights).toHaveLength(WORLD_LINE_COMPS.length);
    expect(wlNew.weights.every(Number.isFinite)).toBe(true);
    expect(wlNew.version).toMatch(/^r75-full-\d+$/);
  });

  it('現行表有的格子都在；每一格 [次數, 發生的次數] 是整數且 0 ≤ 發生 ≤ 次數；湖的類別一樣', () => {
    expect(Object.keys(wlOld.bin).filter((k) => !(k in wlNew.bin))).toEqual([]);
    for (const [key, [n, hit]] of Object.entries(wlNew.bin)) {
      expect(Number.isInteger(n) && Number.isInteger(hit), key).toBe(true);
      expect(hit, key).toBeGreaterThanOrEqual(0);
      expect(hit, key).toBeLessThanOrEqual(n);
    }
    expect(Object.keys(wlNew.lake).sort()).toEqual(Object.keys(wlOld.lake).sort());
    for (const [holder, row] of Object.entries(wlNew.lake)) {
      expect(Object.keys(row).sort(), holder).toEqual(Object.keys(wlOld.lake[holder]).sort());
      for (const c of Object.values(row)) expect(Number.isInteger(c) && c >= 0, holder).toBe(true);
    }
  });

  it('子格的次數不超過上一層的格（往上收縮的階層是一致的）', () => {
    for (const [key, [n]] of Object.entries(wlNew.bin)) {
      const cut = key.lastIndexOf('|');
      const parent = wlNew.bin[key.slice(0, cut)];
      if (cut > 0 && parent) expect(n, key).toBeLessThanOrEqual(parent[0]);
    }
  });
});

describe('AVALON_AI_TABLES 的 strong／strong-pr80／worldline', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

  it('逗號分開、各自獨立；沒寫的就是現行的表', () => {
    expect(parseAiStrongTableSource(undefined)).toBe('snapshot');
    expect(parseAiStrongTableSource('gamedb')).toBe('snapshot');
    expect(parseAiStrongTableSource('strong')).toBe('gamedb');
    expect(parseAiStrongTableSource(' Strong-PR80 ')).toBe('gamedb-pr80');
    expect(parseAiStrongTableSource('strong,strong-pr80')).toBe('gamedb-pr80');
    expect(parseAiWorldLineTableSource('')).toBe('snapshot');
    expect(parseAiWorldLineTableSource('strong')).toBe('snapshot');
    expect(parseAiWorldLineTableSource('gamedb, worldline')).toBe('gamedb');
    expect(parseAiTableSource('strong,worldline')).toBe('snapshot');
    expect(parseAiTableSource('strong,gamedb')).toBe('gamedb');
  });

  it('預設（線上）讀的是現行的強者表與世界線表', () => {
    expect(process.env[AI_TABLE_SOURCE_ENV]).toBeUndefined();
    expect(AI_STRONG_TABLE_SOURCE).toBe('snapshot');
    expect(AI_WORLDLINE_TABLE_SOURCE).toBe('snapshot');
    expect(WORLD_LINE_TABLES_75.version).toBe(wlOld.version);
    expect(bayesVoteCell({ strongTables: true }, 'good', true, true, 1)).toBeCloseTo(smooth((strongOld.vote as Cells)['good|on|red|r12']), 12);
  });

  for (const [token, def] of [['strong', 'facet'], ['strong-pr80', 'pr80']] as const) {
    it(`AVALON_AI_TABLES=${token}：後驗讀總庫版強者表，世界線表不動`, async () => {
      vi.stubEnv(AI_TABLE_SOURCE_ENV, token);
      vi.resetModules();
      const belief = await import('./belief/BayesBelief');
      const wl = await import('./assassin/WorldLines75');
      const cell = (strongNew[def].vote as Cells)['good|on|red|r12'];
      expect(belief.bayesVoteCell({ strongTables: true }, 'good', true, true, 1)).toBeCloseTo(smooth(cell), 12);
      expect(belief.bayesVoteCell({ strongTables: true }, 'good', true, true, 1)).not.toBe(bayesVoteCell({ strongTables: true }, 'good', true, true, 1));
      expect(wl.WORLD_LINE_TABLES_75.version).toBe(wlOld.version);
    });
  }

  it('AVALON_AI_TABLES=worldline：刺殺讀總庫版世界線表，強者表不動', async () => {
    vi.stubEnv(AI_TABLE_SOURCE_ENV, 'worldline');
    vi.resetModules();
    const belief = await import('./belief/BayesBelief');
    const wl = await import('./assassin/WorldLines75');
    const round75 = await import('./Round75');
    expect(wl.WORLD_LINE_TABLES_75.version).toBe(wlNew.version);
    expect(round75.worldLineTables75().version).toBe(wlNew.version);
    expect(belief.bayesVoteCell({ strongTables: true }, 'good', true, true, 1)).toBeCloseTo(smooth((strongOld.vote as Cells)['good|on|red|r12']), 12);
  });
});
