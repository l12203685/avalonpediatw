/**
 * S1 canonical game_db.json regression & invariant test for GoodLakeInfo.
 *
 * Replaces the hard CI dependency on legacy `sheets_cache.json` by auditing
 * `analyzeGoodLake` and `pickGoodLakeTargetInfoMax` directly against the
 * anonymous structured replays in `packages/server/game_db.json`.
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { loadGameDbReplays, orderReplayAuditGames } from './benchmark/gameDbReplay';
import { buildReplayObservation, seatId, validLakeTargetSeats } from './benchmark/replayObservation';
import { analyzeGoodLake, pickGoodLakeTargetInfoMax, type GoodLakeInfoAnalysis } from './GoodLakeInfo';

const GAME_DB_PATH = path.resolve(__dirname, '../../game_db.json');
const SEAT_ID_RE = /^P(?:[1-9]|10)$/;

function serializeAnalysis(a: GoodLakeInfoAnalysis | null): string {
  return JSON.stringify(
    a
      ? [
        a.trustWeight,
        a.uncertainty,
        a.droppedLakes,
        a.candidates.map((c) => [c.id, c.pEvil, c.pEvilCommon, c.infoGain, c.trust, c.score, c.wentOnMission]),
      ]
      : null,
  );
}

describe('GoodLakeInfo — canonical game_db.json invariants and determinism', () => {
  const doc = JSON.parse(fs.readFileSync(GAME_DB_PATH, 'utf8')) as unknown;
  const loaded = loadGameDbReplays(doc);
  const games = orderReplayAuditGames(loaded.games);

  it('loads anonymous replays without exposing player nicknames', () => {
    expect(loaded.named).toBe(0);
    expect(games.length).toBeGreaterThanOrEqual(1500);
    const leaked = games.filter((g) => g.names.some((n) => n !== ''));
    expect(leaked).toEqual([]);
  });

  it('satisfies numerical invariants, legal picks, and bit-for-bit determinism across all game_db lake decision points', () => {
    let gamesWithLakes = 0;
    let legalLakeChainGames = 0;
    let decisionPoints = 0;
    let nonNullAnalyses = 0;
    let nullAnalyses = 0;
    const violations: string[] = [];
    const record = (msg: string): void => {
      if (violations.length < 20) violations.push(msg);
    };

    for (const g of games) {
      if (g.lakes.length > 0) {
        gamesWithLakes++;
        if (g.lakeChainValid) legalLakeChainGames++;
      }

      for (let li = 0; li < g.lakes.length; li++) {
        const lake = g.lakes[li];
        const obs = buildReplayObservation(g, lake.holderSeat, { kind: 'lake', lake: li });

        if (!SEAT_ID_RE.test(obs.myPlayerId) || !obs.allPlayerIds.every((id) => SEAT_ID_RE.test(id))) {
          record(`${g.id}#L${li}: non-anonymous player id in observation`);
        }

        const cands = validLakeTargetSeats(g, li).map(seatId);
        const thumbs = new Set<string>(obs.knownWizards ?? []);
        const pools: Array<[string, string[]]> = [
          ['all', cands],
          ['nothumb', cands.filter((c) => !thumbs.has(c))],
        ];

        for (const [tag, pool] of pools) {
          if (pool.length === 0) continue;
          decisionPoints++;

          const analysis1 = analyzeGoodLake(obs, pool);
          const pick1 = pickGoodLakeTargetInfoMax(obs, pool);

          // Bit-for-bit determinism on repeated calls with identical inputs.
          const analysis2 = analyzeGoodLake(obs, pool);
          const pick2 = pickGoodLakeTargetInfoMax(obs, pool);
          if (pick2 !== pick1 || serializeAnalysis(analysis2) !== serializeAnalysis(analysis1)) {
            record(`${g.id}#L${li}[${tag}]: non-deterministic output`);
          }

          if (!analysis1) {
            nullAnalyses++;
            if (pick1 !== null) record(`${g.id}#L${li}[${tag}]: null analysis produced non-null pick`);
            continue;
          }

          nonNullAnalyses++;
          if (pick1 === null || !pool.includes(pick1) || !SEAT_ID_RE.test(pick1)) {
            record(`${g.id}#L${li}[${tag}]: illegal pick ${String(pick1)}`);
          }
          if (!Number.isFinite(analysis1.trustWeight) || analysis1.trustWeight < 0) {
            record(`${g.id}#L${li}[${tag}]: invalid trustWeight ${analysis1.trustWeight}`);
          }
          if (!Number.isFinite(analysis1.uncertainty) || analysis1.uncertainty < 0) {
            record(`${g.id}#L${li}[${tag}]: invalid uncertainty ${analysis1.uncertainty}`);
          }
          if (analysis1.candidates.length !== pool.length) {
            record(`${g.id}#L${li}[${tag}]: candidate count mismatch`);
            continue;
          }

          for (let ci = 0; ci < analysis1.candidates.length; ci++) {
            const c = analysis1.candidates[ci];
            if (c.id !== pool[ci] || !SEAT_ID_RE.test(c.id)) {
              record(`${g.id}#L${li}[${tag}]: candidate id mismatch ${c.id}`);
            }
            if (!Number.isFinite(c.pEvil) || c.pEvil < 0 || c.pEvil > 1) {
              record(`${g.id}#L${li}[${tag}]/${c.id}: pEvil out of [0,1]: ${c.pEvil}`);
            }
            if (!Number.isFinite(c.pEvilCommon) || c.pEvilCommon < 0 || c.pEvilCommon > 1) {
              record(`${g.id}#L${li}[${tag}]/${c.id}: pEvilCommon out of [0,1]: ${c.pEvilCommon}`);
            }
            if (
              !Number.isFinite(c.infoGain)
              || !Number.isFinite(c.trust)
              || !Number.isFinite(c.score)
              || Math.abs(c.score - (c.infoGain + c.trust)) > 1e-12
            ) {
              record(`${g.id}#L${li}[${tag}]/${c.id}: non-finite or inconsistent score`);
            }
          }
        }
      }
    }

    expect(violations).toEqual([]);
    expect(gamesWithLakes).toBeGreaterThanOrEqual(1500);
    expect(legalLakeChainGames).toBeGreaterThanOrEqual(1500);
    expect(decisionPoints).toBeGreaterThanOrEqual(5000);
    expect(nonNullAnalyses).toBeGreaterThan(0);
    expect(nullAnalyses / decisionPoints).toBeLessThan(0.01);
  }, 60_000);
});
