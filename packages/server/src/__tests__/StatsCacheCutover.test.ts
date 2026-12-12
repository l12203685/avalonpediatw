import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  buildTsCacheCandidate, CacheCutoverMismatch, DEFAULT_BENCHMARK_CUTS, DEFAULT_COHORT_CUTS, diffSections,
  isStrongPlayer, isStrongTable, playerTier, S_TIERS, seatCohort, STRONG_PLAYER_MIN_GAMES, STRONG_PLAYER_MIN_PR,
  STRONG_TABLE_MIN_S, tableTier, TS_CACHE_SECTION_PATHS,
} from '@avalon/shared/stats';

describe('canonical strong-player and strong-table thresholds', () => {
  it('includes the exact boundaries and excludes incomplete pre-game measurements', () => {
    expect([STRONG_PLAYER_MIN_GAMES, STRONG_PLAYER_MIN_PR, STRONG_TABLE_MIN_S]).toEqual([30, 80, 55]);
    expect(isStrongPlayer(29, 99)).toBe(false);
    expect(isStrongPlayer(30, 79)).toBe(false);
    expect(isStrongPlayer(30, 80)).toBe(true);
    expect(isStrongPlayer(30, null)).toBe(false);
    expect(isStrongPlayer(null, 90)).toBe(false);
    expect(isStrongPlayer(Infinity, 100)).toBe(false);
    expect(isStrongPlayer(30, Infinity)).toBe(false);
    expect(isStrongTable(54.9)).toBe(false);
    expect(isStrongTable(55)).toBe(true);
    expect(isStrongTable(null)).toBe(false);
    expect(isStrongTable(NaN)).toBe(false);
  });

  it('shares defaults between website views and does not promote a provisional seat', () => {
    expect(DEFAULT_BENCHMARK_CUTS.top).toBe(100 - STRONG_PLAYER_MIN_PR);
    expect(DEFAULT_COHORT_CUTS.prHi).toBe(STRONG_PLAYER_MIN_PR);
    expect(DEFAULT_COHORT_CUTS.sHi).toBe(STRONG_TABLE_MIN_S);
    expect(S_TIERS.find((tier) => tier.id === 'strong')?.min).toBe(STRONG_TABLE_MIN_S);
    const game = { lineup: { pool: 10, s: 55, prs: [100, 80], prov: [true, false], elos: null } };
    expect(playerTier(seatCohort(game, 0).pr)).toBe('unrated');
    expect(playerTier(seatCohort(game, 1).pr)).toBe('strong');
    expect(tableTier(seatCohort(game, 1).s)).toBe('high');
  });
});

const server = path.resolve(__dirname, '..', '..');
const readJson = (filename: string) => JSON.parse(readFileSync(path.join(server, filename), 'utf8'));
const games = readJson('games_cache.json');
const reference = readJson('analysis_cache.json');

describe('offline TypeScript cache cutover', () => {
  it('recomputes all 11 committed sections without changes and preserves other fields', () => {
    const actual = buildTsCacheCandidate(games, reference);
    expect(TS_CACHE_SECTION_PATHS).toHaveLength(11);
    expect(diffSections(reference, actual, '', 0).differences).toBe(0);
    for (const key of ['overview', 'players', 'playerDetails', 'missions', 'rounds', 'captainAnalysis', 'leaderboard', 'lake', 'seatOrder']) {
      expect(actual[key] === reference[key]).toBe(false);
    }
    expect(actual.rating === reference.rating).toBe(true);
    expect(actual.theoryTrend === reference.theoryTrend).toBe(true);
  });

  it('fails closed on a desynced batch, malformed cutoff or missing L141', () => {
    expect(() => buildTsCacheCandidate({ ...games, key: 'other-batch' }, reference)).toThrow('different batches');
    expect(() => buildTsCacheCandidate(games, { ...reference, leaderboard: { asOf: '2026-02-31' } })).toThrow('Invalid analysis cache context');
    expect(() => buildTsCacheCandidate(games, { ...reference, featureStudies: { features: [] } })).toThrow('Expected exactly one featureStudies.L141');
  });

  it('aborts on one discrepant section and reports no player data', () => {
    const bad = { ...reference, overview: { ...reference.overview, totalGames: -1 } };
    try {
      buildTsCacheCandidate(games, bad);
      throw new Error('Expected a parity mismatch');
    } catch (error) {
      expect(error).toBeInstanceOf(CacheCutoverMismatch);
      expect((error as CacheCutoverMismatch).mismatches).toEqual([{ section: 'overview', differences: 1 }]);
      expect((error as Error).message).toBe('TypeScript cache parity failed: overview=1');
    }
  });
});
