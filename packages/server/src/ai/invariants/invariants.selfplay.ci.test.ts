/**
 * Invariant harness — CI sample, self-play half (split from
 * `invariants.ci.test.ts` on 2026-12-19 so neither test runs near the 300 s
 * limit on the Node 20 runner; same games, same assertions). 30 ten-player
 * self-play games (seeds 7101 / 7102 / 7103, ten games each), 5-, 7- and
 * 9-player self-play (seeds 7101 / 7102, five games each) and 8-player games
 * with Percival switched off in the lobby (seeds 7101 / 7102, five games
 * each), production default tuning. See `invariants.ci.test.ts` for the
 * rules checked.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from '../AgentTuning';
import { INVARIANTS } from './catalog';
import { auditSelfPlay, emptyResult, type HarnessResult } from './sources';
import { PENDING_BASELINE } from './ciBaseline';

describe('invariant harness — CI sample (self-play)', () => {
  it('enforced rules hold, pending rules do not regress, exemptions are counted (self-play)', async () => {
    const tuning = { ...DEFAULT_AGENT_TUNING };
    const result: HarnessResult = emptyResult();
    for (const seed of [7101, 7102, 7103]) {
      await auditSelfPlay({ tuning, seed, games: 10, playerCount: 10, observationChecks: true }, result);
    }
    // Plan M8 (2026-10-26 review): other player counts and a lobby role switch.
    for (const playerCount of [5, 7, 9]) {
      for (const seed of [7101, 7102]) await auditSelfPlay({ tuning, seed, games: 5, playerCount, observationChecks: true }, result);
    }
    for (const seed of [7101, 7102]) {
      await auditSelfPlay({ tuning, seed, games: 5, playerCount: 8, observationChecks: true, roleToggles: { percival: false } }, result);
    }

    // Aggregates only.
    process.stdout.write(`${[
      result.selfplay.formatTable('CI self-play (30 ten-player games + 5/7/9-player and 8-player Percival-off games)', false),
      `L1-empty games: self-play ${result.l1EmptyGames.selfplay}/${result.l1EmptyGames.selfplayGames}`,
    ].join('\n\n')}\n`);

    for (const source of ['selfplay'] as const) {
      const ledger = result[source];
      expect(ledger.get('forward.fallbacks')).toBe(0);
      for (const spec of INVARIANTS) {
        const t = ledger.tallies.get(spec.id);
        if (!t) continue;
        if (spec.status === 'enforced') {
          expect({ source, id: spec.id, violations: t.violations }).toEqual({ source, id: spec.id, violations: 0 });
        } else if (spec.kind !== 'static') {
          expect(PENDING_BASELINE[source][spec.id], `${source} ${spec.id} has a baseline`).toBeDefined();
          expect(t.violations, `${source} ${spec.id}`).toBeLessThanOrEqual(PENDING_BASELINE[source][spec.id]);
        }
      }
    }
    expect(result.selfplay.tallies.get('INV-M1')?.exempt['R1-R2 normal vote (D3)'] ?? 0).toBeGreaterThan(0);
    // The batch-1E / 1F rules have opportunities on this sample, not only exemptions.
    for (const id of ['INV-PL', 'INV-R1']) {
      expect(result.selfplay.tallies.get(id)?.opportunities ?? 0, `self-play ${id} opportunities`).toBeGreaterThan(0);
    }
    expect(result.selfplay.tallies.get('INV-A2')?.opportunities ?? 0, 'self-play INV-A2 opportunities').toBeGreaterThan(0);
    // Review 2026-10-26: the 7-player Mordred assassinates (it used to be
    // skipped), the other player counts and the Mordred-off lobby ran, and
    // Percival's lake has a behavioural check (INV-PL2).
    expect(result.selfplay.get('A.7p.mordred'), '7-player Mordred assassinations').toBeGreaterThan(0);
    for (const k of ['games.5p', 'games.7p', 'games.9p', 'games.8p.percivalOff']) expect(result.selfplay.get(k), k).toBeGreaterThan(0);
    expect(result.selfplay.get('A2.rosterMismatch')).toBe(0);
    expect(result.selfplay.tallies.get('INV-PL2')?.opportunities ?? 0, 'selfplay INV-PL2 opportunities').toBeGreaterThan(0);
  }, 300_000);
});
