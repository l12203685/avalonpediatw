/**
 * Pending-invariant baseline of the CI sample (`invariants.ci.test.ts` and
 * `invariants.selfplay.ci.test.ts`). Data only, no test code.
 */
/**
 * Bot violations of the pending invariants on this sample at the 2026-10-22
 * baseline (batch 1D, production default). Lower is fine (update the number);
 * higher fails.
 *
 * History: the 2026-10-14 baseline (batch 1A/1B) was replay T1 7 / V1 13 /
 * K1 7 / K2 1 / B1 200 / B2 654 / H3a 105 / H3b 40 / F0 1134 / Pe1 4 / Pe2 152
 * / PL 20, probe T1 68 / K1 30 / K2 4, self-play T1 20 / V1 45 / K1 2 / B1
 * 102 / B2 506 / H3a 46 / H3b 9 / F0 474 / Pe1 1 / Pe2 62 / PL 7 / R1 5, and
 * 27 static INV-B3 reads. Batch 1C brought B1 / B2 / B3 / H3a / H3b / F0 to 0
 * (enforced) and left replay T1 2 / V1 15 / K1 4 / K2 1 / Pe1 4, probe T1 4 /
 * K1 6 / K2 1, self-play T1 1 / V1 7 / K2 1 / Pe1 1 (V1 15: teams that must
 * fail as a set, no single certain seat). Batch 1D's gates (LogicGates.ts)
 * brought T1 / V1 / K1 / K2 / P3 / L1, the new K1V and Pe1 to 0 on this
 * sample and on the full run (all 1970 replays, the probe, 2000 self-play
 * games) — all enforced now. Self-play INV-PL (batch 1E's) reads 7 when this
 * file runs alone and 6 inside the full vitest run; the ratchet kept 7
 * (2026-10-26 review: not reproducible. The file alone and inside the full
 * vitest run print the same INV-PL counts at the batch-1D commit (7 and 7)
 * and at the batch-1E / 1F commit (6 opportunities, 0 violations, both), and
 * identical tables on the review commit, with or without
 * USE_FORWARD_REASONING — vitest isolates each file and the AuditAgent calls
 * the ForwardAgent directly. The "6" most likely came from a full run on the
 * 1E / 1F working tree while its Percival switches were already in, not from
 * state leaking between tests; docs/ai/logic_first.md 第 10 節).
 * Batch 1D left replay Pe2 149 / PL 20 / R1 0, self-play Pe2 49 / PL 7 /
 * R1 4; batches 1E / 1F (Percival = loyal + thumb constraint, blue lake;
 * red possible claims only) brought all three to 0 here and on the full
 * run — enforced. Batch 1G added INV-A2 (the assassination tier) and
 * brought it to 0 here and on the full run (enforced; before the batch:
 * replay 6 of 22, self-play 0 of 3 on this sample). Nothing is pending now.
 */
export const PENDING_BASELINE: Record<'replay' | 'probe' | 'selfplay', Record<string, number>> = {
  replay: {},
  probe: {},
  selfplay: {},
};
