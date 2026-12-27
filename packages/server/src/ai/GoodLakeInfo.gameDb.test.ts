/**
 * S1 canonical game_db.json regression & invariant test for GoodLakeInfo.
 *
 * Replaces the hard CI dependency on legacy `sheets_cache.json` by auditing
 * `analyzeGoodLake` and `pickGoodLakeTargetInfoMax` directly against the
 * anonymous structured replays in `packages/server/game_db.json`.
 *
 * Pinned behavioral regression digest (`DIGEST_GAMEDB_FIXED`):
 * - Fixed ID snapshot: all eligible games in `orderReplayAuditGames` with
 *   sheet ID `S1..S2146` (1,307 games) or Discord snowflake ID
 *   `<= 1578801971505397951` (1,016 games) — 2,323 games total (2,321 with
 *   lakes, 2,249 legal lake chains, 8,818 decision points across `all` and
 *   `nothumb`, 12 null analyses).
 * - Future additions to `game_db.json` with newer IDs fall outside the fixed
 *   snapshot so they are still audited by the full-DB invariants without
 *   breaking the pinned SHA-256 digest. So do older sheet games that a 站長
 *   correction made readable after the snapshot (`JOINED_AFTER_SNAPSHOT`).
 */
import { describe, expect, it } from 'vitest';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { loadGameDbReplays, orderReplayAuditGames } from './benchmark/gameDbReplay';
import { buildReplayObservation, seatId, validLakeTargetSeats } from './benchmark/replayObservation';
import { analyzeGoodLake, pickGoodLakeTargetInfoMax, type GoodLakeInfoAnalysis } from './GoodLakeInfo';

const GAME_DB_PATH = path.resolve(__dirname, '../../game_db.json');
const SEAT_ID_RE = /^P(?:[1-9]|10)$/;

const FIXED_MAX_SHEET_ID = 2146;
const FIXED_MAX_SNOWFLAKE_ID = '1578801971505397951';
const DIGEST_GAMEDB_FIXED = 'dbb77ce101638628a4df5630b50846098df5805f2f52052deb14a948c3572d7f';

// 站長更正 2026-12-27：原本是錯誤局或「這局不要記」，更正後才進總庫。
const JOINED_AFTER_SNAPSHOT = new Set(['S1786', 'S1794', 'S1970', 'S2013', 'S2015', 'S2035']);

function isFixedSnapshotGame(id: string): boolean {
  if (JOINED_AFTER_SNAPSHOT.has(id)) return false;
  if (/^S[0-9]+$/.test(id)) {
    return Number(id.slice(1)) <= FIXED_MAX_SHEET_ID;
  }
  if (/^[0-9]+$/.test(id)) {
    return id.length < FIXED_MAX_SNOWFLAKE_ID.length
      || (id.length === FIXED_MAX_SNOWFLAKE_ID.length && id <= FIXED_MAX_SNOWFLAKE_ID);
  }
  return false;
}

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

describe('GoodLakeInfo — canonical game_db.json invariants and regression digest', () => {
  const doc = JSON.parse(fs.readFileSync(GAME_DB_PATH, 'utf8')) as unknown;
  const loaded = loadGameDbReplays(doc);
  const games = orderReplayAuditGames(loaded.games);

  it('loads anonymous replays without exposing player nicknames', () => {
    expect(loaded.named).toBe(0);
    expect(games.length).toBeGreaterThanOrEqual(2300);
    expect(games.filter((g) => isFixedSnapshotGame(g.id))).toHaveLength(2323);
    const leaked = games.filter((g) => g.names.some((n) => n !== ''));
    expect(leaked).toEqual([]);
  });

  it('satisfies numerical invariants, legal picks, bit-for-bit determinism, and pinned SHA-256 regression across game_db', () => {
    let gamesWithLakes = 0;
    let legalLakeChainGames = 0;
    let decisionPoints = 0;
    let nonNullAnalyses = 0;
    let nullAnalyses = 0;

    let fixedGames = 0;
    let fixedGamesWithLakes = 0;
    let fixedLegalLakeChainGames = 0;
    let fixedNullAnalyses = 0;
    const fixedLines: string[] = [];

    const violations: string[] = [];
    const record = (msg: string): void => {
      if (violations.length < 20) violations.push(msg);
    };

    for (const g of games) {
      const inFixed = isFixedSnapshotGame(g.id);
      if (inFixed) fixedGames++;

      if (g.lakes.length > 0) {
        gamesWithLakes++;
        if (inFixed) fixedGamesWithLakes++;
        if (g.lakeChainValid) {
          legalLakeChainGames++;
          if (inFixed) fixedLegalLakeChainGames++;
        }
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
          const serialized1 = serializeAnalysis(analysis1);

          // Bit-for-bit determinism on repeated calls with identical inputs.
          const analysis2 = analyzeGoodLake(obs, pool);
          const pick2 = pickGoodLakeTargetInfoMax(obs, pool);
          if (pick2 !== pick1 || serializeAnalysis(analysis2) !== serialized1) {
            record(`${g.id}#L${li}[${tag}]: non-deterministic output`);
          }

          if (inFixed) {
            if (!analysis1) fixedNullAnalyses++;
            fixedLines.push(
              `${g.id}|${g.lakeChainValid ? 1 : 0}|${li}|${tag}|${pick1 ?? 'null'}|${serialized1}`,
            );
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

    // Pinned exact counts and SHA-256 behavioral regression digest on the fixed snapshot.
    expect(fixedGames).toBe(2323);
    expect(fixedGamesWithLakes).toBe(2321);
    expect(fixedLegalLakeChainGames).toBe(2249);
    expect(fixedLines).toHaveLength(8818);
    expect(fixedNullAnalyses).toBe(12);
    const digest = crypto.createHash('sha256').update(`${fixedLines.join('\n')}\n`).digest('hex');
    expect(digest).toBe(DIGEST_GAMEDB_FIXED);

    // Full-DB coverage thresholds tightened close to actual counts.
    expect(gamesWithLakes).toBeGreaterThanOrEqual(2300);
    expect(legalLakeChainGames).toBeGreaterThanOrEqual(2200);
    expect(decisionPoints).toBeGreaterThanOrEqual(8500);
    expect(nonNullAnalyses).toBeGreaterThanOrEqual(8500);
    expect(nullAnalyses / decisionPoints).toBeLessThan(0.005);
  }, 60_000);
});
