/**
 * Invariant harness — CI sample (logic-first plan §5.2; docs/ai/logic_first.md).
 *
 * 60 canonical replay games (stable ascending sheet IDs first, with the
 * loyal-leader probe) and 30 self-play games (seeds 7101 / 7102 / 7103, ten
 * games each), production default tuning; since the 2026-10-26 review also
 * 5-, 7- and 9-player self-play (seeds 7101 / 7102, five games each) and
 * 8-player games with Percival switched off in the lobby (seeds 7101 / 7102,
 * five games each; the only role switch the engine's canonical 7-role lock
 * accepts) — the plan's M8 coverage (the 7-player games exercise the Mordred
 * assassinator). Asserts:
 *   - every `enforced` invariant has 0 violations (the static INV-B3 scan
 *     included);
 *   - every `pending:<batch>` invariant has no more violations than the
 *     baseline below (a ratchet: the batch that fixes it lowers the number to
 *     0 and flips the catalog entry to `enforced`; since batches 1E / 1F
 *     no rule is pending — the ratchet stays for the next new rule);
 *   - the registered exemptions are counted (the R1–R2 normal-vote rule);
 *   - 0 ForwardAgent fallbacks.
 * 2026-12-19: the self-play half lives in `invariants.selfplay.ci.test.ts`
 * (same games, same assertions, own ledger; the two halves never shared a
 * ledger) so neither test runs near the 300 s limit on the Node 20 runner;
 * the pending baseline is in `ciBaseline.ts`.
 * The full canonical replay run is `scripts/invariantHarness.ts`.
 * Historical 1970-game baseline: docs/ai/logic_first.md §4.
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_AGENT_TUNING } from '../AgentTuning';
import type { ReplayGame } from '../benchmark/sheetsReplay';
import { loadGameDbReplays, orderReplayAuditGames } from '../benchmark/gameDbReplay';
import { INVARIANTS } from './catalog';
import { auditReplayGame, emptyResult, type HarnessResult } from './sources';
import { PENDING_BASELINE } from './ciBaseline';
import { staticResultReads } from './staticScan';
import { Ledger } from './ledger';
import { auditKnightBank, auditKnightSelfPlay, checkIronLogicLock } from './knightSources';


function loadGames(n: number): ReplayGame[] {
  const db = path.resolve(__dirname, '../../../game_db.json');
  const data: unknown = JSON.parse(fs.readFileSync(db, 'utf8'));
  const games = orderReplayAuditGames(loadGameDbReplays(data).games);
  // Avoid a silently empty or reduced audit after a schema change.
  expect(games.length).toBeGreaterThanOrEqual(n);
  return games.slice(0, n);
}

describe('invariant harness — CI sample', () => {
  it('enforced rules hold, pending rules do not regress, exemptions are counted (replay + probe)', () => {
    const tuning = { ...DEFAULT_AGENT_TUNING };
    const result: HarnessResult = emptyResult();
    for (const g of loadGames(60)) auditReplayGame(g, { tuning, observationChecks: true, probe: true }, result);

    // Aggregates only.
    process.stdout.write(`${[
      result.replay.formatTable('CI replay (60 games)', true),
      result.probe.formatTable('CI probe', false),
      `L1-empty games: replay ${result.l1EmptyGames.replay}/${result.l1EmptyGames.replayGames}`,
    ].join('\n\n')}\n`);

    for (const source of ['replay', 'probe'] as const) {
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
    // The registered R1–R2 normal-vote exemption is counted, not hidden.
    expect(result.replay.tallies.get('INV-V1')?.exempt['R1-R2 normal vote (D3)'] ?? 0).toBeGreaterThan(0);
    // The batch-1D gates have something to gate on this sample (opportunities, not exemptions only).
    for (const id of ['INV-T1', 'INV-V1', 'INV-K1', 'INV-K1V']) {
      expect(result.replay.tallies.get(id)?.opportunities ?? 0, `replay ${id} opportunities`).toBeGreaterThan(0);
    }
    // The batch-1E / 1F rules have opportunities on this sample (Percival's
    // team exclusions and lakes, red claims), not only exemptions.
    for (const id of ['INV-PL', 'INV-R1']) {
      expect(result.replay.tallies.get(id)?.opportunities ?? 0, `replay ${id} opportunities`).toBeGreaterThan(0);
    }
    // Batch 1G: the assassination tier has opportunities (some candidate certainly
    // proposed a seen red, not every one did).
    expect(result.replay.tallies.get('INV-A2')?.opportunities ?? 0, 'replay INV-A2 opportunities').toBeGreaterThan(0);
    expect(result.replay.get('A2.rosterMismatch')).toBe(0);
    expect(result.replay.tallies.get('INV-PL2')?.opportunities ?? 0, 'replay INV-PL2 opportunities').toBeGreaterThan(0);
    const pe2 = result.replay.tallies.get('INV-Pe2');
    expect((pe2?.opportunities ?? 0) - Object.values(pe2?.exempt ?? {}).reduce((a, b) => a + b, 0), 'replay INV-Pe2 non-exempt').toBeGreaterThan(0);
    // INV-B3 (static), enforced since batch 1C: no agent code reads a mission result without its fail count.
    expect(staticResultReads(path.resolve(__dirname, '..'))).toEqual([]);
  }, 300_000);

  // 2026-12-02（站長「0>5 o 這種都是很基本的 鐵邏輯規則 不能犯的」，模擬瓦 FPPNS-4-1）：鐵邏輯閘門在每一份正式參數都開著（INV-LOCK），
  // 每一位 AI騎士 的殘差層／模仿層之後，藍方的提議（擂台、練習局那條路、模擬瓦「AI騎士 會派」）和投票都過引擎的邏輯閘門（INV-KN-T／V）。
  // 新的開關、新的騎士、網站上即時調的第 2 層要是讓任何一條路破了閘門，這裡就失敗。
  it('AI騎士 iron-logic gates hold on every layer (INV-LOCK, INV-KN-T, INV-KN-V)', async () => {
    const L = new Ledger();
    checkIronLogicLock(L);
    await auditKnightSelfPlay({ seed: 'ci-knights', games: 4 }, L);
    await auditKnightBank({ seed: 'ci-knights', leads: 3, votes: 3, reveal: true }, L);
    process.stdout.write(`${L.formatTable('CI AI騎士 iron-logic gates', false)}\n`);
    for (const id of ['INV-LOCK', 'INV-KN-T', 'INV-KN-V']) {
      const t = L.tallies.get(id);
      expect(t?.opportunities ?? 0, `${id} opportunities`).toBeGreaterThan(0);
      expect({ id, violations: t?.violations ?? -1 }).toEqual({ id, violations: 0 });
    }
    expect(L.get('games.knights')).toBe(4);
  }, 300_000);
});
