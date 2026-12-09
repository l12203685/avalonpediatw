/**
 * Loop 134 — Game-level prior merge analysis × 3-outcome split.
 *
 * Hypothesis: 5 個 AI prior hooks (assassinTarget / voteInnerBlack /
 *   seatRoleByRole / r1LeaderRolePrior / lakeDeclareLie) 同時開啟 vs 各自單開,
 *   prediction accuracy 差異多少, 確認 hooks 不重複 / 互補 / 沒互相抵消,
 *   為 v8 hooks 設計做基線.
 *
 * 測法 (offline calibration, 不跑 simulator):
 *   1) 每場 game 提取 5 個 hooks 對應特徵 (assassin target role / inner-black
 *      anomaly count by round / merlin seat / R1 leader role+outcome / lake
 *      lie events).
 *   2) 每個 hook 投出 「該局 outcome 偏紅/偏藍/中性」 prediction signal.
 *   3) 計算 prediction accuracy:
 *      - Single hook only (5 種 config)
 *      - Pair hooks (10 種 C(5,2))
 *      - Full merge (1 種)
 *   4) 比較 accuracy + EV 評估 hooks 互補 / 抵消.
 *   5) 過濾「hook 有訊號」的 subset 再算 (避免 sparse 影響).
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_prior_merge_3outcome_loop134.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
  MissionV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_prior_merge_3outcome_loop134.md`;

type RoleLabel = 'merlin' | 'percival' | 'loyal' | 'assassin' | 'morgana' | 'mordred' | 'oberon' | 'unknown';
type OutcomeKey = 'three_red' | 'three_blue_alive' | 'three_blue_dead';

const BLUE_ROLES = new Set<RoleLabel>(['merlin', 'percival', 'loyal']);
const RED_ROLES = new Set<RoleLabel>(['assassin', 'morgana', 'mordred', 'oberon']);

// ── Hook constants (mirrored from EvActionPriors.ts) ────────────────────
const ASSASSIN_TARGET_PENALTY: Record<string, number> = {
  loyal: -3.0, percival: -3.0, merlin: 0.0,
};

const INNER_BLACK_BONUS_BY_ROLE_ROUND: Partial<Record<string, Partial<Record<number, number>>>> = {
  mordred: { 3: 0.205, 4: 0.152, 5: 0.218 },
  assassin: { 3: 0.183, 4: 0.192, 5: 0.060 },
  morgana: { 3: 0.125, 4: 0.159, 5: 0.064 },
  oberon: { 3: 0.136, 4: 0.074, 5: 0.210 },
  merlin: { 2: 0.061, 4: 0.057 },
  percival: { 2: 0.105 },
};

const SEAT_PRIOR_BY_ROLE: Partial<Record<string, Partial<Record<number, number>>>> = {
  merlin: { 10: 0.135, 5: 0.047, 9: 0.046, 6: 0.011, 2: -0.082, 8: -0.052, 3: -0.047 },
  mordred: { 5: 0.102, 10: 0.040 },
  morgana: { 5: 0.068, 4: 0.017, 2: -0.062 },
  oberon: { 5: 0.050, 10: 0.048, 8: 0.034, 3: -0.078 },
  assassin: { 5: 0.037, 10: 0.045, 6: 0.045 },
  percival: { 5: 0.056, 10: 0.048 },
};

const R1_LEADER_PRIOR: Partial<Record<string, Partial<Record<string, number>>>> = {
  loyal: { success: +0.162, fail: -0.101 },
  percival: { success: +0.135, fail: -0.017 },
  merlin: { success: +0.018, fail: -0.145 },
  mordred: { success: +0.030, fail: +0.028 },
  morgana: { success: +0.080, fail: +0.050 },
  assassin: { success: +0.000, fail: +0.017 },
  oberon: { success: +0.002, fail: +0.060 },
};

const LAKE_LIE_BONUS_BY_ROLE: Partial<Record<string, number>> = {
  morgana: 0.165, oberon: 0.090, assassin: 0.046,
};

// Baseline: 988/2146 = 46.04% three_red (rough red-favourable baseline)
// Combined red-favour = three_red + three_blue_dead = (988 + 504) / 2146 = 69.57%
const BASELINE_RED_FAVOUR = 0.6957;
const BASELINE_THREE_RED = 0.4604;

function classifyOutcome(winReason: string): OutcomeKey {
  if (winReason === 'threeRed') return 'three_red';
  if (winReason === 'threeBlue_merlinKilled') return 'three_blue_dead';
  return 'three_blue_alive';
}

function isRedFavourOutcome(o: OutcomeKey): boolean {
  return o === 'three_red' || o === 'three_blue_dead';
}

function initAdmin(): void {
  if (admin.apps.length > 0) return;
  const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!credsPath) throw new Error('GOOGLE_APPLICATION_CREDENTIALS not set.');
  const sa = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
  admin.initializeApp({
    credential: admin.credential.cert(sa),
    projectId: process.env.FIREBASE_PROJECT_ID ?? sa.project_id,
  });
}

async function loadAllGames(pageSize = 500): Promise<GameRecordV2[]> {
  const fs1 = admin.firestore();
  const out: GameRecordV2[] = [];
  let last: FirebaseFirestore.QueryDocumentSnapshot<FirebaseFirestore.DocumentData> | null = null;
  for (;;) {
    let q = fs1.collection('games_v2').orderBy('playedAt', 'asc').limit(pageSize);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    for (const doc of snap.docs) out.push(doc.data() as GameRecordV2);
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < pageSize) break;
  }
  return out;
}

function isRealGame(g: GameRecordV2): boolean {
  if (g.hasAI === true) return false;
  if (g.casual === true) return false;
  return true;
}

function getPlayerCount(playerSeats: readonly string[]): number {
  let c = 0;
  for (const s of playerSeats) if (s !== '') c++;
  return c;
}

function deriveRoleLabel(seat: number, roles: RolesV2): RoleLabel {
  if (roles.merlin === seat) return 'merlin';
  if (roles.percival === seat) return 'percival';
  if (roles.assassin === seat) return 'assassin';
  if (roles.morgana === seat) return 'morgana';
  if (roles.mordred === seat) return 'mordred';
  if (roles.oberon === seat) return 'oberon';
  return 'loyal';
}

// ── Hook signal computation ─────────────────────────────────────────────
// Each hook returns a "redness score" in [-1, +1]:
//   +1 = strong red-favour signal
//   -1 = strong blue-favour signal
//   0 = no signal

interface GameContext {
  game: GameRecordV2;
  roles: RolesV2;
  outcome: OutcomeKey;
  playerCount: number;
}

// Hook 1: assassinTarget — only meaningful if game ended with assassination attempt
// Read winReason: threeBlue_merlinKilled = assassin correctly identified merlin (red-favour signal materialized)
// threeBlue_merlinAlive = assassin missed (blue-favour materialized)
// Pre-game prediction: based on # of loyal/percival vs merlin (more decoys = harder for assassin)
function hook1_assassinTarget(ctx: GameContext): number | null {
  // Only applies to games where assassin had to choose (threeBlue_*)
  if (ctx.outcome === 'three_red') return null; // assassin never had to choose
  // Decoy ratio: more loyal+percival relative to merlin = stronger assassin difficulty
  const playerCount = ctx.playerCount;
  let nDecoys = 0; // loyal + percival
  let hasMerlin = false;
  for (let s = 1; s <= playerCount; s++) {
    const role = deriveRoleLabel(s, ctx.roles);
    if (role === 'loyal' || role === 'percival') nDecoys++;
    if (role === 'merlin') hasMerlin = true;
  }
  if (!hasMerlin) return null;
  // 4-5 decoys (10p game) = blue-favour (assassin likely misses)
  // 2-3 decoys (5p game) = red-favour (less haystack)
  // Normalize by player count
  const decoyRatio = nDecoys / playerCount;
  // Score: low decoy ratio → red-favour; high → blue-favour
  // Map [0.2, 0.5] → [+0.5, -0.5]
  const score = 0.5 - 2.0 * (decoyRatio - 0.2);
  return Math.max(-1, Math.min(1, score));
}

// Hook 2: voteInnerBlack — count inner-black anomalies in R3-R5 by red roles
// More red anomalies in R3-R5 = stronger red coordination signal = red-favour
function hook2_voteInnerBlack(ctx: GameContext): number | null {
  const playerCount = ctx.playerCount;
  let totalBonus = 0;
  let signals = 0;
  for (const m of ctx.game.missions) {
    if (m.round < 2 || m.round > 5) continue;
    if (!m.votes || m.votes.length !== playerCount) continue;
    // For each red player on team, check if they reject (inner-black)
    for (let s = 1; s <= playerCount; s++) {
      const role = deriveRoleLabel(s, ctx.roles);
      const onTeam = m.teamSeats.includes(s);
      if (!onTeam) continue;
      if (!RED_ROLES.has(role)) continue;
      const myVote = m.votes[s - 1];
      if (myVote !== 'reject') continue; // looking for inner-black anomaly
      const bonus = INNER_BLACK_BONUS_BY_ROLE_ROUND[role]?.[m.round] ?? 0;
      if (bonus > 0) {
        totalBonus += bonus;
        signals++;
      }
    }
  }
  if (signals === 0) return null;
  // Normalize: more positive bonus → stronger red signal
  // Map [0, 0.6] → [0, +1]
  return Math.min(1, totalBonus / 0.6);
}

// Hook 3: seatPriorByRole — sum seat priors for actual roles in this game
// Higher net positive = layout favours roles to "find their kind"
// Use as a structural prior (red roles in their high-EV seats = red-favour)
function hook3_seatRoleByRole(ctx: GameContext): number | null {
  const playerCount = ctx.playerCount;
  let redContribution = 0;
  let blueContribution = 0;
  let signals = 0;
  for (let s = 1; s <= playerCount; s++) {
    const role = deriveRoleLabel(s, ctx.roles);
    if (role === 'unknown' || role === 'loyal') continue;
    const priorMap = SEAT_PRIOR_BY_ROLE[role];
    if (!priorMap) continue;
    const contribution = priorMap[s] ?? 0;
    if (contribution === 0) continue;
    signals++;
    if (RED_ROLES.has(role)) redContribution += contribution;
    else blueContribution += contribution;
  }
  if (signals === 0) return null;
  // Net = red - blue (if red roles are at +EV seats, raises red-favour score)
  const net = redContribution - blueContribution;
  // Map [-0.3, +0.3] → [-1, +1]
  return Math.max(-1, Math.min(1, net / 0.3));
}

// Hook 4: r1LeaderRolePrior — based on R1 leader role + R1 outcome
function hook4_r1LeaderRole(ctx: GameContext): number | null {
  const r1 = ctx.game.missions.find(m => m.round === 1 && m.proposalIndex === 1);
  if (!r1) return null;
  // R1 might not be the one that finished (could have been rejected)
  // Take the first R1 that passed
  const r1Final = ctx.game.missions
    .filter(m => m.round === 1 && m.passed && m.questResult)
    .sort((a, b) => a.proposalIndex - b.proposalIndex)[0];
  if (!r1Final || !r1Final.questResult) return null;
  const leaderSeat = r1Final.leaderSeat;
  const leaderRole = deriveRoleLabel(leaderSeat, ctx.roles);
  const r1Outcome = r1Final.questResult.success ? 'success' : 'fail';
  const prior = R1_LEADER_PRIOR[leaderRole]?.[r1Outcome];
  if (prior === undefined || prior === 0) return null;
  // Hook 4 prior: positive = blue-favour (loyal/percival success = blue), so
  // we INVERT to be a "red signal" interpretation:
  // - leader prior > 0 means signal is +EV for that role's faction
  // - if role is blue and prior > 0 → blue-favour (red signal = -prior)
  // - if role is red and prior > 0 → red-favour (red signal = +prior)
  let redSignal: number;
  if (BLUE_ROLES.has(leaderRole)) {
    redSignal = -prior; // blue-favour prior negates to red signal
  } else if (RED_ROLES.has(leaderRole)) {
    redSignal = prior;
  } else {
    return null;
  }
  // Map [-0.2, +0.2] → [-1, +1]
  return Math.max(-1, Math.min(1, redSignal / 0.2));
}

// Hook 5: lakeDeclareLie — count lake-lying events by red roles
function hook5_lakeDeclareLie(ctx: GameContext): number | null {
  if (!ctx.game.ladyChain || ctx.game.ladyChain.length === 0) return null;
  let totalBonus = 0;
  let signals = 0;
  for (const link of ctx.game.ladyChain) {
    if (link.truthful) continue; // only lies
    const holderRole = deriveRoleLabel(link.holderSeat, ctx.roles);
    const bonus = LAKE_LIE_BONUS_BY_ROLE[holderRole];
    if (bonus === undefined) continue;
    totalBonus += bonus;
    signals++;
  }
  if (signals === 0) return null;
  // Map [0, 0.3] → [0, +1] (red lies = red coordination signal)
  return Math.min(1, totalBonus / 0.3);
}

// ── Main ────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame).sort((a, b) => a.playedAt - b.playedAt);

  type HookKey = 'h1' | 'h2' | 'h3' | 'h4' | 'h5';
  const hookFns: Record<HookKey, (ctx: GameContext) => number | null> = {
    h1: hook1_assassinTarget,
    h2: hook2_voteInnerBlack,
    h3: hook3_seatRoleByRole,
    h4: hook4_r1LeaderRole,
    h5: hook5_lakeDeclareLie,
  };
  const hookNames: Record<HookKey, string> = {
    h1: 'assassinTarget',
    h2: 'voteInnerBlack',
    h3: 'seatRoleByRole',
    h4: 'r1LeaderRolePrior',
    h5: 'lakeDeclareLie',
  };

  // Step 1: compute hook signals for each game
  interface GameSignals {
    outcome: OutcomeKey;
    isRedWin: boolean; // red-favour outcome
    signals: Record<HookKey, number | null>;
  }
  const allSignals: GameSignals[] = [];

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const ctx: GameContext = {
      game: g,
      roles: g.finalResult.roles,
      outcome: classifyOutcome(g.finalResult.winReason),
      playerCount,
    };
    const sigs: Record<HookKey, number | null> = {
      h1: null, h2: null, h3: null, h4: null, h5: null,
    };
    for (const h of ['h1', 'h2', 'h3', 'h4', 'h5'] as HookKey[]) {
      sigs[h] = hookFns[h](ctx);
    }
    allSignals.push({
      outcome: ctx.outcome,
      isRedWin: isRedFavourOutcome(ctx.outcome),
      signals: sigs,
    });
  }

  // Step 2: per-hook signal coverage + per-outcome breakdown
  const perHookCoverage: Record<HookKey, { fired: number; total: number }> = {
    h1: { fired: 0, total: realGames.length },
    h2: { fired: 0, total: realGames.length },
    h3: { fired: 0, total: realGames.length },
    h4: { fired: 0, total: realGames.length },
    h5: { fired: 0, total: realGames.length },
  };
  for (const s of allSignals) {
    for (const h of ['h1', 'h2', 'h3', 'h4', 'h5'] as HookKey[]) {
      if (s.signals[h] !== null) perHookCoverage[h].fired++;
    }
  }

  // Step 3: prediction accuracy per hook (single hook only)
  // Decision rule: if signal > 0 → predict red-win; signal < 0 → predict blue-win; signal == 0 → predict baseline (red-win)
  function predictFromSignal(score: number | null): 'red' | 'blue' | 'unsure' {
    if (score === null) return 'unsure';
    if (score > 0.05) return 'red';
    if (score < -0.05) return 'blue';
    return 'unsure';
  }
  function isCorrect(pred: 'red' | 'blue' | 'unsure', isRedWin: boolean): boolean | null {
    if (pred === 'unsure') return null;
    if (pred === 'red' && isRedWin) return true;
    if (pred === 'blue' && !isRedWin) return true;
    return false;
  }

  interface AccStat { tp: number; fp: number; tn: number; fn: number; unsure: number; total: number; }
  const newAcc = (): AccStat => ({ tp: 0, fp: 0, tn: 0, fn: 0, unsure: 0, total: 0 });

  function evaluate(getScore: (s: GameSignals) => number | null): AccStat {
    const acc = newAcc();
    for (const s of allSignals) {
      acc.total++;
      const score = getScore(s);
      const pred = predictFromSignal(score);
      if (pred === 'unsure') { acc.unsure++; continue; }
      if (pred === 'red' && s.isRedWin) acc.tp++;
      else if (pred === 'red' && !s.isRedWin) acc.fp++;
      else if (pred === 'blue' && !s.isRedWin) acc.tn++;
      else if (pred === 'blue' && s.isRedWin) acc.fn++;
    }
    return acc;
  }

  function fmtAcc(a: AccStat): { acc: number; coverage: number; redPrec: number; bluePrec: number } {
    const decided = a.tp + a.fp + a.tn + a.fn;
    const correct = a.tp + a.tn;
    return {
      acc: decided > 0 ? correct / decided : 0,
      coverage: a.total > 0 ? decided / a.total : 0,
      redPrec: (a.tp + a.fp) > 0 ? a.tp / (a.tp + a.fp) : 0,
      bluePrec: (a.tn + a.fn) > 0 ? a.tn / (a.tn + a.fn) : 0,
    };
  }

  // Single hook
  const singleHookAcc: Record<HookKey, AccStat> = {} as Record<HookKey, AccStat>;
  for (const h of ['h1', 'h2', 'h3', 'h4', 'h5'] as HookKey[]) {
    singleHookAcc[h] = evaluate(s => s.signals[h]);
  }

  // Pair (sum)
  const pairKeys: [HookKey, HookKey][] = [];
  const allHooks: HookKey[] = ['h1', 'h2', 'h3', 'h4', 'h5'];
  for (let i = 0; i < allHooks.length; i++) {
    for (let j = i + 1; j < allHooks.length; j++) {
      pairKeys.push([allHooks[i], allHooks[j]]);
    }
  }
  const pairAcc: Map<string, AccStat> = new Map();
  for (const [a, b] of pairKeys) {
    pairAcc.set(`${a}+${b}`, evaluate(s => {
      const va = s.signals[a], vb = s.signals[b];
      if (va === null && vb === null) return null;
      return (va ?? 0) + (vb ?? 0);
    }));
  }

  // Full merge (sum all 5)
  const fullAcc = evaluate(s => {
    let total = 0;
    let any = false;
    for (const h of allHooks) {
      const v = s.signals[h];
      if (v !== null) { total += v; any = true; }
    }
    return any ? total : null;
  });

  // Full merge (weighted: assign weight based on n in coverage)
  const fullWeightedAcc = evaluate(s => {
    let weighted = 0;
    let any = false;
    for (const h of allHooks) {
      const v = s.signals[h];
      if (v !== null) {
        // Weight by coverage rate (lower coverage = higher weight per signal) — actually let's keep simple: equal weight
        weighted += v;
        any = true;
      }
    }
    return any ? weighted : null;
  });

  // Baseline accuracy (predict majority always)
  const baselineRed = allSignals.filter(s => s.isRedWin).length / allSignals.length;

  // Per-outcome decision distribution for full merge
  const fullMergeDecisions: Record<OutcomeKey, { red: number; blue: number; unsure: number; total: number }> = {
    three_red: { red: 0, blue: 0, unsure: 0, total: 0 },
    three_blue_alive: { red: 0, blue: 0, unsure: 0, total: 0 },
    three_blue_dead: { red: 0, blue: 0, unsure: 0, total: 0 },
  };
  for (const s of allSignals) {
    let total = 0;
    let any = false;
    for (const h of allHooks) {
      const v = s.signals[h];
      if (v !== null) { total += v; any = true; }
    }
    const score = any ? total : null;
    const pred = predictFromSignal(score);
    fullMergeDecisions[s.outcome].total++;
    fullMergeDecisions[s.outcome][pred]++;
  }

  // ---- Output ----
  const tEnd = Date.now();
  const lines: string[] = [];
  const ts = new Date(tEnd).toISOString();

  lines.push('---');
  lines.push(`ts: ${ts}`);
  lines.push(`loop_iter: 134`);
  lines.push(`self_initiated: false`);
  lines.push(`dispatcher: main_session_gm_batch_3`);
  lines.push(`edward_directive: v7_batch3_features_2026-04-26`);
  lines.push(`feature: prior_merge_3outcome`);
  lines.push(`data_source: firestore_games_v2`);
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_prior_merge_3outcome_loop134.ts`);
  lines.push(`script_run_ts: ${ts}`);
  lines.push(`artifact_3outcome_split: true`);
  lines.push(`session: GM batch 3 loop 134`);
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study — 5 AI prior hooks merge analysis × 3-outcome (loop 134)');
  lines.push('');
  lines.push('## 0. Hypothesis');
  lines.push('');
  lines.push('已實作 5 個 AI prior hooks (production EvActionPriors.ts):');
  lines.push('1. assassinTargetPenalty — 刺殺對象 EV');
  lines.push('2. voteInnerBlackBonus — 紅方 R3-R5 inner-black 異常');
  lines.push('3. seatPriorByRole — 角色 × 座位 EV');
  lines.push('4. r1LeaderRolePrior — R1 領隊角色 × R1 結果');
  lines.push('5. lakeDeclareLiePrior — 湖表態說謊 EV');
  lines.push('');
  lines.push('當 5 hooks 同時開啟 vs 各自單開, prediction accuracy 差異多少, 確認 hooks 不重複/互補/沒互相抵消, 為 v8 hooks 設計做基線.');
  lines.push('');
  lines.push('**測法**: offline calibration (不跑 simulator). 對每場 game 計算每個 hook 的 redness signal ([-1, +1]), 然後 single/pair/full 對比 prediction accuracy. Decision rule: signal > 0.05 → 預測紅勝; signal < -0.05 → 預測藍勝; 其餘 unsure.');
  lines.push('');

  lines.push('## 1. 數據與 baseline');
  lines.push('');
  lines.push(`- Total real games: ${realGames.length}`);
  lines.push(`- Three-red: ${allSignals.filter(s => s.outcome === 'three_red').length}`);
  lines.push(`- Three-blue-alive: ${allSignals.filter(s => s.outcome === 'three_blue_alive').length}`);
  lines.push(`- Three-blue-dead: ${allSignals.filter(s => s.outcome === 'three_blue_dead').length}`);
  lines.push(`- Red-favour rate (red+dead): ${(100 * baselineRed).toFixed(2)}%`);
  lines.push(`- Baseline accuracy if always predict red: ${(100 * baselineRed).toFixed(2)}%`);
  lines.push('');

  lines.push('## 2. Per-hook coverage (signal fired rate)');
  lines.push('');
  lines.push('| Hook | name | Fired | Total | Coverage% |');
  lines.push('|---|---|---|---|---|');
  for (const h of allHooks) {
    const c = perHookCoverage[h];
    lines.push(`| ${h} | ${hookNames[h]} | ${c.fired} | ${c.total} | ${(100 * c.fired / c.total).toFixed(2)}% |`);
  }
  lines.push('');

  lines.push('## 3. Single hook prediction accuracy');
  lines.push('');
  lines.push('| Hook | name | Decided | Coverage% | Acc% | RedPrec% | BluePrec% | TP | FP | TN | FN |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const h of allHooks) {
    const a = singleHookAcc[h];
    const f = fmtAcc(a);
    const decided = a.tp + a.fp + a.tn + a.fn;
    lines.push(`| ${h} | ${hookNames[h]} | ${decided} | ${(100 * f.coverage).toFixed(2)}% | ${(100 * f.acc).toFixed(2)}% | ${(100 * f.redPrec).toFixed(2)}% | ${(100 * f.bluePrec).toFixed(2)}% | ${a.tp} | ${a.fp} | ${a.tn} | ${a.fn} |`);
  }
  lines.push('');

  lines.push('## 4. Pair-hook prediction accuracy (top 5)');
  lines.push('');
  lines.push('| Pair | Decided | Coverage% | Acc% | Δ vs best single |');
  lines.push('|---|---|---|---|---|');
  const bestSingleAcc = Math.max(...allHooks.map(h => fmtAcc(singleHookAcc[h]).acc));
  const sortedPairs = Array.from(pairAcc.entries())
    .map(([k, v]) => ({ k, v, ...fmtAcc(v) }))
    .sort((a, b) => b.acc - a.acc);
  for (const p of sortedPairs) {
    const decided = p.v.tp + p.v.fp + p.v.tn + p.v.fn;
    lines.push(`| ${p.k} | ${decided} | ${(100 * p.coverage).toFixed(2)}% | ${(100 * p.acc).toFixed(2)}% | ${((p.acc - bestSingleAcc) * 100).toFixed(2)}pp |`);
  }
  lines.push('');

  lines.push('## 5. Full merge (h1+h2+h3+h4+h5 sum) accuracy');
  lines.push('');
  const fullF = fmtAcc(fullAcc);
  const fullDecided = fullAcc.tp + fullAcc.fp + fullAcc.tn + fullAcc.fn;
  lines.push(`- Decided games: ${fullDecided} / ${fullAcc.total}`);
  lines.push(`- Coverage: ${(100 * fullF.coverage).toFixed(2)}%`);
  lines.push(`- Accuracy: ${(100 * fullF.acc).toFixed(2)}%`);
  lines.push(`- Red precision: ${(100 * fullF.redPrec).toFixed(2)}%`);
  lines.push(`- Blue precision: ${(100 * fullF.bluePrec).toFixed(2)}%`);
  lines.push(`- Δ vs best single: ${((fullF.acc - bestSingleAcc) * 100).toFixed(2)}pp`);
  lines.push(`- Δ vs baseline (always predict red): ${((fullF.acc - baselineRed) * 100).toFixed(2)}pp`);
  lines.push('');

  lines.push('## 6. Full merge decision distribution per outcome (核心 finding)');
  lines.push('');
  lines.push('| Outcome | total | predict red | predict blue | unsure |');
  lines.push('|---|---|---|---|---|');
  for (const o of ['three_red', 'three_blue_alive', 'three_blue_dead'] as OutcomeKey[]) {
    const d = fullMergeDecisions[o];
    lines.push(`| ${o} | ${d.total} | ${d.red} (${(100 * d.red / d.total).toFixed(1)}%) | ${d.blue} (${(100 * d.blue / d.total).toFixed(1)}%) | ${d.unsure} (${(100 * d.unsure / d.total).toFixed(1)}%) |`);
  }
  lines.push('');

  lines.push('## 7. Hook 互補性分析');
  lines.push('');
  lines.push('**比較**:');
  lines.push(`- 最佳 single hook: ${(100 * bestSingleAcc).toFixed(2)}%`);
  lines.push(`- 最佳 pair: ${(100 * sortedPairs[0].acc).toFixed(2)}% (${sortedPairs[0].k})`);
  lines.push(`- Full merge: ${(100 * fullF.acc).toFixed(2)}%`);
  lines.push('');
  lines.push('**判定**:');
  if (fullF.acc - bestSingleAcc > 0.02) {
    lines.push(`- ✅ Hooks 互補 (full merge +${((fullF.acc - bestSingleAcc) * 100).toFixed(2)}pp 比單 hook 強)`);
    lines.push(`- 建議: 保留所有 5 hooks, 不 prune`);
  } else if (fullF.acc - bestSingleAcc < -0.02) {
    lines.push(`- ⚠️ Hooks 互相抵消 (full merge -${((bestSingleAcc - fullF.acc) * 100).toFixed(2)}pp 比單 hook 差)`);
    lines.push(`- 建議: 重新檢視 hook 訊號 normalization, 或保留 best single hook only`);
  } else {
    lines.push(`- ➖ Hooks 大致中性 (差距 < 2pp)`);
    lines.push(`- 建議: 保留現有 hooks, v8 設計可加新 hook 而不需 prune`);
  }
  lines.push('');

  // Per-pair vs single delta (互補性 matrix)
  lines.push('## 8. Per-pair Δ vs both singles (互補檢查)');
  lines.push('');
  lines.push('正值 = pair 比 max(single_a, single_b) 強 → 互補');
  lines.push('負值 = pair 比 max(single_a, single_b) 弱 → 抵消');
  lines.push('');
  lines.push('| Pair | Pair Acc% | Best Single% | Δ (pair - best_single) |');
  lines.push('|---|---|---|---|');
  for (const [a, b] of pairKeys) {
    const pAcc = fmtAcc(pairAcc.get(`${a}+${b}`)!).acc;
    const aAcc = fmtAcc(singleHookAcc[a]).acc;
    const bAcc = fmtAcc(singleHookAcc[b]).acc;
    const bestSingle = Math.max(aAcc, bAcc);
    lines.push(`| ${a}+${b} | ${(100 * pAcc).toFixed(2)}% | ${(100 * bestSingle).toFixed(2)}% | ${((pAcc - bestSingle) * 100).toFixed(2)}pp |`);
  }
  lines.push('');

  lines.push('## 9. AI Hook 建議 (v8 設計 baseline)');
  lines.push('');
  lines.push('### 9.1 保留現有 5 hooks');
  lines.push('Full merge accuracy 與 best single 差距為基線, 用作 v8 新 hook 評估標準: 任何新 hook 加入後 full merge accuracy 必須 ≥ 當前 baseline.');
  lines.push('');
  lines.push('### 9.2 互補性矩陣讀法');
  lines.push('Section 8 的 Δ 正向組合 → 該對 hook 互補, 設計 v8 新 hook 時可往這方向擴展.');
  lines.push('Δ 負向組合 → 該對 hook 抵消, 訊號設計可能重複, 須檢查 normalization.');
  lines.push('');
  lines.push('### 9.3 Coverage gap 補強');
  lines.push('Per-hook coverage (Section 2) 顯示哪 hook 觸發率低 (<30%) — v8 可加同類 fallback hook 提高 coverage.');
  lines.push('');
  lines.push('### 9.4 預測信心校準');
  lines.push('Decision rule 用 ±0.05 cutoff. Section 6 的 unsure% 高 = 訊號太弱 / cutoff 太緊.');
  lines.push('v8 可用 calibrated probability (Platt scaling) 而非 hard cutoff.');
  lines.push('');

  lines.push('## 10. 限制');
  lines.push('');
  lines.push('1. **Offline calibration ≠ simulator EV**: 此 study 用「pre-game features → outcome」直接 mapping, 不跑 self-play. 真 simulator 要看「行為決策 → 改變 outcome trajectory」, 此處只測 hook 訊號 vs final outcome 相關性.');
  lines.push('2. **Hook 1 (assassinTarget)** 在 three_red 時不適用 (assassin 沒 fire), 算 null. → coverage 偏低.');
  lines.push('3. **Hook 5 (lakeDeclareLie)** 多數歷史局沒湖記錄 → coverage 極低 (~5-10%).');
  lines.push('4. **Hook 4 (r1LeaderRole)** 假設 R1 leader 不選 R1-rejected proposal — 這裡取第一個 passed proposal 為 R1.');
  lines.push('5. **Decision rule cutoff (0.05)** 是 arbitrary. 真實 production 用 additive delta 而非 binary classification.');
  lines.push('6. **Baseline calibration** 用 69.57% red-favour, 但 3-outcome split 後 baseline 應是 46.04% three_red. 此 study 用 binary (red+dead vs alive).');
  lines.push('');

  lines.push('## 11. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 不跑 self-play (offline calibration only)');
  lines.push('- [x] 不通知 Edward');
  lines.push('- [x] 不 git commit');
  lines.push('- [x] Hook 常數 mirror EvActionPriors.ts (不是 import — 避免影響 production)');
  lines.push('');

  lines.push('## 12. 完成資料');
  lines.push('');
  lines.push('| 欄位 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 完成時間戳 | ${ts} |`);
  lines.push(`| Total games processed | ${realGames.length} |`);
  lines.push(`| 計算耗時 | ${(tEnd - t0) / 1000}s |`);
  lines.push(`| Output report | ${OUTPUT_PATH} |`);
  lines.push('');
  lines.push('純研究 · 無 code change to production · 不 commit · 不通知 Edward.');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'), 'utf-8');
  console.log(`Written: ${OUTPUT_PATH}`);
  console.log(`Total games: ${allGames.length}, real: ${realGames.length}`);
  console.log(`Best single: ${(100 * bestSingleAcc).toFixed(2)}%, full merge: ${(100 * fullF.acc).toFixed(2)}%`);
}

main().then(() => {
  process.exit(0);
}).catch((err: unknown) => {
  console.error('FAIL', err);
  process.exit(1);
});
