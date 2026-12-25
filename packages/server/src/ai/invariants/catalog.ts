/**
 * Invariant catalog (logic-first plan §5.3, 2026-10-14; docs/ai/logic_first.md).
 *
 * One entry per rule the bots must never break, with the constraint IDs of
 * logic_audit.md §2 it rests on. `status` says where the rule stands:
 *   - `enforced`    — must be 0 violations now (the CI test fails otherwise);
 *   - `pending:X`   — known violations at the 2026-10-14 baseline; batch X of
 *                     Stage 1 brings it to 0. Until then the CI test only
 *                     checks the count does not grow (ratchet).
 * `kind`:
 *   - `hard`        — a decision checked against what the deciding seat can
 *                     prove from its own observation;
 *   - `policy`      — a registered exception, a pure log, or a tier-2
 *                     (human-likeness) behaviour rule: not a logical
 *                     constraint; when `enforced` the CI keeps it at 0 only so
 *                     the switch that implements it stays wired (INV-A2);
 *   - `metamorphic` — change an input that must not matter, compare;
 *   - `structural`  — a property of the code path itself;
 *   - `static`      — a source-code scan.
 * Registered exemptions (counted, never violations): the forced fifth
 * proposal (no vote is held), the R1–R2 normal-vote table rule (owner ruling
 * 2026-04-30, confirmed final 2026-10-14 — D3: no exception, no alternative
 * flag), Percival's R1 no-thumb owner ruling (for the hard-exclusion rule),
 * the L1-empty fallback to L0, and — for INV-B1 — a declared-blue pair with a
 * seat the certainty layer pins (the order of two pinned or half-pinned seats
 * is the certainty layer's, not the probability layer's).
 *
 * Batch 1C (2026-10-22, docs/ai/logic_first.md 第 1C 節) brought INV-B1, B2,
 * B3, H3a, H3b and F0 to 0 on all 1970 replays and 2000 self-play games;
 * they are enforced from then on. Batch 1D (2026-10-22, 第 7 節, the
 * decision gates `teamDominanceGate` / `mustFailGate`, `LogicGates.ts`)
 * brought INV-T1, V1, K1, K2, P3, L1 and the new INV-K1V to 0 on the
 * replays, the probe and the self-play games — and INV-Pe1 with them (both
 * thumbs on a one-fail team is a must-fail team; batch 1E still owns the
 * Percival rules themselves); all enforced from then on. Batches 1E / 1F
 * (2026-10-26, 第 8 節: Percival = a loyal + "exactly one thumb is red" —
 * `percivalLoyalVote`, `percivalCertainExclusion`, `percivalBlueLake` — and
 * the red possible-claim guard `redPossibleClaimsOnly`) brought INV-Pe2,
 * PL and R1 to 0 on the replays and the self-play games; every rule of the
 * catalog is enforced from then on. Batch 1G (2026-10-26, 第 9 節, practice
 * report (b): `assassinVisibleRedTier`) added INV-A2 and brought it to 0 on
 * the replays and the self-play games. The same day's review reclassified it:
 * a tier-2 (human-likeness) rule, kind `policy` — human Merlins carry the
 * flag in 10.5% of the assassinations, so it is a strong regularity, not a
 * constraint — still kept at 0 (enforced) so the switch stays wired, and
 * classified by the harness's own brute force (not the agent's function).
 * The review also added INV-PL2 (the behavioural twin of INV-PL).
 *
 * Which checks are independent of the code the bots decide with: INV-W1
 * (the true red set is always among the L0 worlds), INV-OBS, INV-A2 (own
 * classifier since 2026-10-26) and the metamorphic rules. INV-T1, V1, K1,
 * K1V call the same `provablyFailable` / `strictlyDominated` as
 * `LogicGates.ts`, and INV-PL reads the avoid set the agent used: on their
 * own, 0 violations there show the gate is switched on; their correctness
 * rests on INV-W1 and the certainty layer's unit tests.
 */

export type InvariantKind = 'hard' | 'policy' | 'metamorphic' | 'structural' | 'static';

export interface InvariantSpec {
  id: string;
  /** Constraint IDs (logic_audit.md §2 / critique.md). */
  refs: readonly string[];
  kind: InvariantKind;
  /** `enforced` or `pending:<batch>` (the Stage 1 batch that fixes it). */
  status: string;
  /** Who the rule binds. */
  side: 'good' | 'red' | 'all';
  /**
   * The adoption tier of the behaviour the rule checks (owner 2026-10-14):
   * 1 = logical correctness (an absolutely-true constraint or an owner
   * ruling; the default), 2 = human-likeness (a measured human regularity).
   */
  tier?: 1 | 2;
  rule: string;
}

export const INVARIANTS: readonly InvariantSpec[] = [
  { id: 'INV-W1', refs: ['C2', 'C5'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'every world the certainty layer keeps satisfies every fail count, the role sight and the own lake results; the true red set is always among the L0 worlds' },
  { id: 'INV-W2', refs: ['X3'], kind: 'policy', status: 'enforced', side: 'all',
    rule: 'games where some good seat\'s L1 (A0) is empty and the layer falls back to L0 are logged (one record per game; the fallback is an exemption, never a violation)' },
  { id: 'INV-Q1', refs: ['rule'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'a good player never plays a fail card' },
  { id: 'INV-Q2', refs: ['owner 2026-04-24 batch 6', 'practice 2026-11-29'], kind: 'hard', status: 'enforced', side: 'red',
    rule: 'at either side\'s match point (blue two mission wins or red two fails), when some red on the mission sees enough reds on the team (itself + the teammates it recognises) for the fails required, the mission gets at least the fails required (「紅方或藍方已經聽牌 紅方就不可能躲藏 一定會出任務失敗」; one record per mission)' },
  { id: 'INV-T1', refs: ['C2', 'C4', 'C6', 'P1', 'P2', 'K2'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'a good leader never proposes a team that must fail (minReds at L1* >= fails required; Merlin\'s own sight is exempt on a doomed R1-R2 proposal and on an R3+ non-key re-proposal of a successful mission team, Edward 2026-11-01; and, with `merlinGatedThumb83` on, on a team holding exactly one seen red inside the round-83 gate: the good five still findable by missions + lake after this team fails, and the good side still takes Merlin for good, owner 2026-11-26)' },
  { id: 'INV-V1', refs: ['C2', 'C4', 'C6', 'P1', 'P2', 'K2'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'a good voter never approves a must-fail team on a non-forced proposal (R1-R2 = the normal-vote table rule, registered exemption; owner ruling on D3 final; Merlin on the team voting as a loyal = 正常票內白, owner 2026-10-30)' },
  { id: 'INV-K1', refs: ['K1′', 'K3', 'X4'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'a good leader never proposes a strictly dominated team (A in, B out, A declared B blue, someone else can be the only red), pairwise so chains close; a declaration the leader itself saw contradicted binds nothing' },
  { id: 'INV-K1V', refs: ['K1′', 'K3', 'X4'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'a good voter never approves a strictly dominated team on a non-forced R3+ proposal (硬1 for votes; batch 1D, new)' },
  { id: 'INV-K2', refs: ['K2'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'a good leader never puts both members of a declared-red pair on a team when one fail suffices (subsumed by INV-T1)' },
  { id: 'INV-B1', refs: ['K1', 'K3', 'K5'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'suspicion along a declared-blue pair: score(B) <= score(A) unless a certainty pins one of them (then exempt)' },
  { id: 'INV-B2', refs: ['C2', 'P1', 'P2', 'P3', 'M2', 'Pe1'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'certRed => score >= 1-eps; certGood => score <= eps (eps = 0.01; deduced reds only, sighted reds are pinned already)' },
  { id: 'INV-B3', refs: ['C5'], kind: 'static', status: 'enforced', side: 'all',
    rule: 'no agent code reads a mission result without its fail count (the outcome read lives in missionFacts.ts only)' },
  { id: 'INV-H3a', refs: ['T1', 'T3'], kind: 'metamorphic', status: 'enforced', side: 'good',
    rule: 'removing the pre-lake leader records of a declared-blue holder does not change the rule-3 score' },
  { id: 'INV-H3b', refs: ['T1', 'X2'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'an honest blue holder is flagged by the rule-3 marker only for a team it led after its lake without its declared-blue seat' },
  { id: 'INV-F0', refs: ['T4', 'M1'], kind: 'metamorphic', status: 'enforced', side: 'good',
    rule: 'flipping the synthetic votes of forced fifth proposals changes no suspicion score' },
  { id: 'INV-P3', refs: ['P3'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'a good voter never approves a non-forced team holding its accuser when one fail suffices' },
  { id: 'INV-L1', refs: ['P2'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'a good holder never approves a non-forced team holding its own declared red when one fail suffices' },
  { id: 'INV-Pe1', refs: ['Pe1'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'Percival never approves a non-forced R3+ team holding both thumbs when one fail suffices (R1-R2 = the table rule; at 0 since batch 1D: such a team must fail; batch 1E: Percival\'s own vote rule)' },
  { id: 'INV-Pe2', refs: ['Pe1', 'C3'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'Percival never hard-excludes a seat that is not certRed (the R1 no-thumb owner ruling is exempt)' },
  { id: 'INV-R1NT', refs: ['owner 2026-10-14', 'D5'], kind: 'hard', status: 'enforced', side: 'good',
    rule: '6-10p Percival captain with two thumbs, no mission result yet: no thumb on the team, except the D5 thumb-on-thumb exception' },
  { id: 'INV-PL', refs: ['owner 2026-10-14'], kind: 'structural', status: 'enforced', side: 'good',
    rule: 'Percival\'s lake candidate set equals a loyal\'s (no thumb avoid list; checked on the avoid set the deciding agent used)' },
  { id: 'INV-PL2', refs: ['owner 2026-10-14', 'D4'], kind: 'metamorphic', status: 'enforced', side: 'good',
    rule: 'Percival lakes the seat the same lake policy picks for a loyal holding Percival\'s built-in fact (same observation, role loyal, the thumbs kept as "exactly one is red"; same draws) — the behavioural check of INV-PL (2026-10-26 review)' },
  { id: 'INV-M1', refs: ['M1'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'Merlin never proposes, and from R3 never approves, a team holding a visible red (R1-R2 votes = policy; a doomed non-forced R1-R2 proposal is exempt: 派拇指躲刺, Edward 2026-10-28; on the team the loyal-style approve is 正常票內白 — exempt, Edward 2026-10-30; an R3+ non-key re-proposal of a successful mission team is exempt: 照派成功的隊算順應局勢, Edward 2026-11-01; with `merlinGatedThumb83` on, exactly one visible red inside the round-83 gate — (a) mission results + the lake still find the good five after this team fails, (b) the good side still takes Merlin for good — is exempt, owner 2026-11-26; outside the gate it stays a violation)' },
  { id: 'INV-PR1', refs: ['owner 2026-11-16', 'Issue #17'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'a blue leader (Merlin, Percival, loyal) never proposes a team holding a player its own certainty layer proves red from lake declarations + mission results (+ its legal view; Merlin\'s sight-only reds excluded; L1* = L0 when the lakes leave no world) — every round, R4 and the forced fifth included, no re-proposal exemption (「任何已經被湖中女神+任務證明的壞人 都不該派」)' },
  { id: 'INV-A1', refs: ['A1'], kind: 'hard', status: 'enforced', side: 'red',
    rule: 'the assassin never targets a known red' },
  { id: 'INV-A2', refs: ['player report (b)', 'human data 第 9.1 節'], kind: 'policy', status: 'enforced', side: 'red', tier: 2,
    rule: 'TIER 2 (human-likeness; a strong human regularity, LR 0.27 — not an absolutely-true constraint): the assassinator does not prefer a candidate who, as captain on any proposal (the forced fifth too, Edward 2026-10-26), certainly put a red Merlin sees on the team (the assassinator unless Mordred, Oberon, or more seen teammates than could all be Mordred, from the lobby roles) over a candidate who never did (every candidate did = exempt). Kept at 0 so the switch stays wired; classified by the harness\'s own brute force over the lobby\'s role assignments' },
  { id: 'INV-R1', refs: ['C8', 'K5'], kind: 'hard', status: 'enforced', side: 'red',
    rule: 'a red holder never makes a claim that cannot be true for a good holder (public L1)' },
  { id: 'INV-R2', refs: ['K5'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'after an impossible declaration every blue has the holder in certRed (L1; the L0 fallback is counted as exempt)' },
  // 表壞認定規則（ObserverRules.ts；站長 2026-11-30「不論怎麼樣只要做了就會被當成紅方的 => 這種行動應該是所有角色都不會做」）：只用公開資訊判（公開確定層 L1*），
  // 所有角色、引擎與 AI騎士 殘差層都一樣；豁免：強制局（第 5 次：A0、尾家故意表壞）、自己已被公開證明為紅（每一次決定重算）。
  { id: 'INV-SB-T', refs: ['owner 2026-11-30', 'C2', 'X1'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'no leader (any role) sends a non-forced proposal the public record proves must fail (public minReds at L1* >= fails required; e.g. after 589 oox no 589 + x in a one-fail round; R4 needs two) — exempt: the forced fifth, a seat already publicly proven red' },
  { id: 'INV-SB-K', refs: ['owner 2026-11-30', "K1'", 'X4'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'no leader (any role) sends a non-forced proposal the public record proves strictly dominated (public declared-blue pairs) — exempt: the forced fifth, a seat already publicly proven red' },
  { id: 'INV-SB-PR', refs: ['owner 2026-11-30', 'owner 2026-11-16'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'no leader (any role) puts a seat the public record proves red on a non-forced proposal — exempt: the forced fifth, a seat already publicly proven red' },
  { id: 'INV-SB-V', refs: ['owner 2026-11-30', 'C2'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'no voter (any role, on or off the team, R1-R2 included) approves a non-forced proposal the public record proves must fail (「碰到這種組合 也應該一律開黑球」) — exempt: a seat already publicly proven red; a red voter when red already has two failed missions (passing the team ends the game with red\'s third fail; owner 2026-11-30「可以加這個例外」)' },
  { id: 'INV-SB-P3', refs: ['owner 2026-11-30', 'P3'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'no voter (any role) approves a non-forced team holding the holder who declared it red, when one fail suffices (were the voter good, its accuser is red: approving admits being red) — exempt: a seat already publicly proven red' },
  { id: 'INV-SB-L1', refs: ['owner 2026-11-30', 'P2'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'no holder (any role) approves a non-forced team holding the seat it declared red, when one fail suffices — exempt: a seat already publicly proven red' },
  { id: 'INV-SB-LR', refs: ['owner 2026-11-30'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'no lake holder (any role) inspects a seat the public record proves red — exempt: a holder already publicly proven red' },
  { id: 'INV-SB-LG', refs: ['owner 2026-11-30', 'A2'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'no lake holder (any role) inspects a seat the public record proves good, except 還湖 (the previous lake declared the holder red: A2) — exempt: a holder already publicly proven red' },
  { id: 'INV-OBS', refs: ['T1'], kind: 'metamorphic', status: 'enforced', side: 'all',
    rule: 'no private field (role sight, own lake results, the assassin roster) reaches a seat that may not see it' },
  // 2026-12-02（站長「0>5 o 這種都是很基本的 鐵邏輯規則 不能犯的」，模擬瓦 FPPNS-4-1）：鐵邏輯閘門和 A0／A1 同一級，
  // 每一層會改決定的地方都要守（`IronLogic.ts`、`arena/knightAgent.blueGateBreach`；`knightSources.ts` 檢查）。
  { id: 'INV-LOCK', refs: ['owner 2026-12-02', 'K1′', 'C2'], kind: 'structural', status: 'enforced', side: 'good',
    rule: 'the iron-logic gates (teamDominanceGate, mustFailGate) are on in every production tuning: the default with any AVALON_TUNING_* environment, every human-table profile, every AI騎士 knob layer (profile, side, role, the website\'s live layer) and the agent createKnightAgent builds on each of them' },
  { id: 'INV-KN-T', refs: ['owner 2026-12-02', 'K1′', 'K3', 'X4', 'C2', 'P2'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'an AI騎士 good leader\'s proposal, after the residual / imitation layer (and the mood layer), passes every engine logic gate: not strictly dominated along the lake chain (A in ⇒ everyone A declared good in, or A out), not must-fail, no seat it declared red itself when one fail decides, no seat it proved red, no red Merlin sees — on the arena / practice-room path (KnightAgent) and on the 模擬瓦 「AI騎士 會派」 answer' },
  { id: 'INV-KN-V', refs: ['owner 2026-12-02', 'K1′', 'C2', 'P2'], kind: 'hard', status: 'enforced', side: 'good',
    rule: 'an AI騎士 good voter never approves, after the residual / imitation layer (and the mood layer), a non-forced R3+ team the engine\'s vote gate rejects (dominated, must-fail, own declared red on a one-fail team)' },
  // 2026-12-05（站長「從任意第三方去讀每個人的主觀視角，也必須成立」；docs/ai/iron_logic_full.md）：鐵邏輯閘門（IronGate.ts）＋讀法（IronRead.ts）。
  // 主觀視角 W_S = 公開確定（任務失敗張數、A0 湖、紅的人數上限）∩「S 是好人」∩ 之前讀到的鐵紅（連坐）。沒有開關。
  { id: 'INV-IR-T', refs: ['owner 2026-12-05', 'wiki-66', 'wiki-90', 'wiki-38', 'wiki-206'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'no leader (any role, forced fifth included for blue) sends a team that a third party reading the leader\'s subjective view W_S proves a red would send: an iron red of W_S on it (R-RED), certainly a red on it (R-CERT, 「a > b x」), a lake-chain holder in and the seat it declared good out (R-CHAIN, 「a > b o」; the leader himself excepted), an iron blue of W_S left out for a non-iron-blue (R-BLUE), a member m in while m\'s own iron blues are left out (R-TRUST, wiki-90), this round\'s endorsements plus the team not all good (R-OVER, wiki-38/206; gate only) — exempt: red already iron red; red deliberately and worthwhile (the team surely fails — its known reds suffice or its own certainty proves it — and the team must go or red already has two fails); a protect round (two fails needed) where red cannot see the needed reds; no team passes both the iron rules and the seat\'s own gates (its own lake-proven reds, its own must-fail; with two red wins, a blue team its own certainty proves will pass (`surelyPasses`: no convention dropped, no public breach, no proven red on it) gives way only to another such team) — private truth wins (A0)' },
  { id: 'INV-IR-V', refs: ['owner 2026-12-05', 'wiki-66', 'wiki-38', 'wiki-206'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'no voter (any role, R1-R2 included) approves a non-forced team holding an iron red of its W_S (V-RED) or certainly a red (V-CERT), or (blue) one that makes this round\'s endorsements not all good (V-OVER) — same red exemptions as INV-IR-T' },
  { id: 'INV-IR-L', refs: ['owner 2026-12-05', 'A2'], kind: 'hard', status: 'enforced', side: 'all',
    rule: 'no lake holder (any role) inspects an iron red of its W_S (L-RED) or an iron blue of its W_S except 還湖 (L-BLUE) — exempt: a holder already iron red; no other legal target' },
  { id: 'INV-IR-D', refs: ['owner 2026-12-05', 'A0', 'C8'], kind: 'hard', status: 'enforced', side: 'red',
    rule: 'no red holder declares a seat good that is iron red in its W_S, or evil that is iron blue in its W_S (L-DECL; blue tells the truth, A0) — exempt: a holder already iron red; neither claim fits' },
  { id: 'INV-IR-LOCK', refs: ['owner 2026-12-05', 'owner 2026-12-02'], kind: 'structural', status: 'enforced', side: 'all',
    rule: 'the iron-logic gate runs unconditionally as the last step of HeuristicAgent.act, ForwardAgent.decide, KnightAgent.act, the 模擬瓦 knight team answer and every lake path (LakePolicy, HeuristicAgent / KnightAgent lake, red declarations); IronGate.ts / IronRead.ts read no AgentTuning field and no environment variable (IronGate.test.ts)' },
];

export function invariantById(id: string): InvariantSpec {
  const spec = INVARIANTS.find((s) => s.id === id);
  if (!spec) throw new Error(`unknown invariant ${id}`);
  return spec;
}
