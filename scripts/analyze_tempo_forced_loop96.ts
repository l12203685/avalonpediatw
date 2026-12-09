/**
 * Loop 96 — 真人 2146 場 強制局 (R?-P5) 節奏分析 (vs AI L77 baseline).
 *
 * Edward directive: 真實玩家 features pivot. L77 self-play 已測強制局 baseline:
 *   - 250 games, 933 forced (3.732/game), 100% games ≥1 forced.
 *   - R1=26.80%, R2=26.69%, R3=20.04%, R4=15.22%, R5=11.25%.
 *   - 紅方主動推 forced ≪ 藍方 reject 主導 cascade.
 *
 * 本 loop 抽真人對應指標 → 對比 AI vs 人類「拒絕速度」差異.
 *
 * 強制局 detection in real games:
 *   - MissionV2 schema 帶 proposalIndex (1..5).
 *   - 真實玩家對局 = mission.proposalIndex === 5 → 強制局 (前 4 提案被拒).
 *   - mission.passed === true 才算「真的跑了任務」(早結 R3 場 R4/R5 不會有).
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_tempo_forced_loop96.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
  CampV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_tempo_forced_loop96.md`;

type RoleLabel =
  | 'merlin'
  | 'percival'
  | 'loyal'
  | 'assassin'
  | 'morgana'
  | 'mordred'
  | 'oberon'
  | 'unknown';

const BLUE_ROLES = new Set<RoleLabel>(['merlin', 'percival', 'loyal']);
const RED_ROLES = new Set<RoleLabel>(['assassin', 'morgana', 'mordred', 'oberon']);
const ALL_TRACKED_ROLES: RoleLabel[] = [
  'merlin', 'percival', 'loyal',
  'assassin', 'morgana', 'mordred', 'oberon',
];

interface ForcedRoundCounts {
  R1: number; R2: number; R3: number; R4: number; R5: number;
}

interface ForcedAgg {
  totalGames: number;
  totalRounds: number;          // sum of missions with passed===true
  totalForced: number;          // missions with proposalIndex===5 & passed===true
  perRound: ForcedRoundCounts;
  perGameForcedDist: Map<number, number>; // forced count per game → game count
  gamesWithAtLeastOneForced: number;

  // Forced leader role distribution
  forcedLeaderRoleCount: Map<RoleLabel, number>;
  forcedLeaderCampCount: { good: number; evil: number };

  // Forced quest result split
  forcedQuestSuccess: number;
  forcedQuestFail: number;
  perRoundForcedOutcome: Map<number, { success: number; fail: number }>;

  // Reached counts (for forced rate per round = forced / reached)
  reachedR1: number; reachedR2: number; reachedR3: number; reachedR4: number; reachedR5: number;
}

function newAgg(): ForcedAgg {
  return {
    totalGames: 0,
    totalRounds: 0,
    totalForced: 0,
    perRound: { R1: 0, R2: 0, R3: 0, R4: 0, R5: 0 },
    perGameForcedDist: new Map(),
    gamesWithAtLeastOneForced: 0,
    forcedLeaderRoleCount: new Map(),
    forcedLeaderCampCount: { good: 0, evil: 0 },
    forcedQuestSuccess: 0,
    forcedQuestFail: 0,
    perRoundForcedOutcome: new Map(),
    reachedR1: 0, reachedR2: 0, reachedR3: 0, reachedR4: 0, reachedR5: 0,
  };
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
  for (const s of playerSeats) {
    if (s !== '') c++;
  }
  return c;
}

function deriveRoleLabel(seat: number, roles: RolesV2, playerCount: number): RoleLabel {
  if (roles.merlin === seat) return 'merlin';
  if (roles.percival === seat) return 'percival';
  if (roles.assassin === seat) return 'assassin';
  if (roles.morgana === seat) return 'morgana';
  if (roles.mordred === seat) return 'mordred';
  if (roles.oberon === seat) return 'oberon';

  const splits: Record<number, { good: number; evil: number }> = {
    5: { good: 3, evil: 2 },
    6: { good: 4, evil: 2 },
    7: { good: 4, evil: 3 },
    8: { good: 5, evil: 3 },
    9: { good: 6, evil: 3 },
    10: { good: 6, evil: 4 },
  };
  if (!splits[playerCount]) return 'unknown';

  const haveMerlin = roles.merlin !== undefined;
  const havePercival = roles.percival !== undefined;
  const haveAssassin = roles.assassin !== undefined;
  const haveMorgana = roles.morgana !== undefined;
  const haveMordred = roles.mordred !== undefined;
  const haveOberon = roles.oberon !== undefined;

  let expected = 0;
  let assigned = 0;
  if (haveMerlin) assigned++;
  if (havePercival) assigned++;
  expected += 2;

  if (playerCount === 5 || playerCount === 6) {
    expected += 2;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
  } else if (playerCount === 7) {
    expected += 3;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
    if (haveOberon) assigned++;
  } else if (playerCount === 8 || playerCount === 9) {
    expected += 3;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
    if (haveMordred) assigned++;
  } else if (playerCount === 10) {
    expected += 4;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
    if (haveMordred) assigned++;
    if (haveOberon) assigned++;
  }

  if (assigned === expected) return 'loyal';
  return 'unknown';
}

function campOf(role: RoleLabel): CampV2 | null {
  if (BLUE_ROLES.has(role)) return 'good';
  if (RED_ROLES.has(role)) return 'evil';
  return null;
}

async function main() {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const agg = newAgg();
  for (const r of ALL_TRACKED_ROLES) {
    agg.forcedLeaderRoleCount.set(r, 0);
  }
  for (let r = 1; r <= 5; r++) {
    agg.perRoundForcedOutcome.set(r, { success: 0, fail: 0 });
  }

  let gamesNoMissions = 0;

  for (const g of realGames) {
    if (!g.missions || g.missions.length === 0) {
      gamesNoMissions++;
      continue;
    }
    agg.totalGames++;
    const playerCount = getPlayerCount(g.playerSeats);
    const roles = g.finalResult.roles;

    let perGameForced = 0;
    const reachedRounds = new Set<number>();

    for (const m of g.missions) {
      if (m.passed !== true) continue;
      // Only "passed" proposals correspond to actual mission runs.
      // 強制局 = proposalIndex === 5 (前 4 提案被拒, 第 5 提案強制執行).
      reachedRounds.add(m.round);
      agg.totalRounds++;
      const isForced = m.proposalIndex === 5;
      if (isForced) {
        agg.totalForced++;
        perGameForced++;
        switch (m.round) {
          case 1: agg.perRound.R1++; break;
          case 2: agg.perRound.R2++; break;
          case 3: agg.perRound.R3++; break;
          case 4: agg.perRound.R4++; break;
          case 5: agg.perRound.R5++; break;
        }
        // Forced leader role
        const leaderSeat = m.leaderSeat;
        if (leaderSeat >= 1 && leaderSeat <= 10) {
          const lr = deriveRoleLabel(leaderSeat, roles, playerCount);
          if (lr !== 'unknown') {
            agg.forcedLeaderRoleCount.set(lr, (agg.forcedLeaderRoleCount.get(lr) ?? 0) + 1);
            const camp = campOf(lr);
            if (camp === 'good') agg.forcedLeaderCampCount.good++;
            else if (camp === 'evil') agg.forcedLeaderCampCount.evil++;
          }
        }
        // Forced quest outcome
        if (m.questResult) {
          const success = m.questResult.failCount === 0;
          if (success) agg.forcedQuestSuccess++;
          else agg.forcedQuestFail++;
          const ro = agg.perRoundForcedOutcome.get(m.round)!;
          if (success) ro.success++;
          else ro.fail++;
        }
      }
    }

    if (reachedRounds.has(1)) agg.reachedR1++;
    if (reachedRounds.has(2)) agg.reachedR2++;
    if (reachedRounds.has(3)) agg.reachedR3++;
    if (reachedRounds.has(4)) agg.reachedR4++;
    if (reachedRounds.has(5)) agg.reachedR5++;

    agg.perGameForcedDist.set(perGameForced, (agg.perGameForcedDist.get(perGameForced) ?? 0) + 1);
    if (perGameForced >= 1) agg.gamesWithAtLeastOneForced++;
  }

  const t1 = Date.now();
  const durationSec = ((t1 - t0) / 1000).toFixed(1);
  const runTs = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })
    .replace(' ', ' ');

  // L77 baseline
  const L77 = {
    games: 250,
    forcedTotal: 933,
    forcedPerGame: 3.732,
    pctGamesWithForced: 100.0,
    perRoundForced: { R1: 250, R2: 249, R3: 187, R4: 142, R5: 105 },
    perRoundPct: { R1: 26.80, R2: 26.69, R3: 20.04, R4: 15.22, R5: 11.25 },
    forcedLeaderBlue: 575, forcedLeaderEvil: 358,
    forcedQuestSuccess: 375, forcedQuestFail: 558, // 40.19%
  };

  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 96');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm');
  lines.push('edward_directive: real_games_features_analysis_pivot_tempo_forced_baseline');
  lines.push('feature: forced_mission_tempo_distribution_real_vs_ai_L77');
  lines.push('data_source: firestore_games_v2');
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_tempo_forced_loop96.ts`);
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_real_games_with_missions: ${agg.totalGames}`);
  lines.push(`games_no_missions_skipped: ${gamesNoMissions}`);
  lines.push('session: hineko subagent loop 96');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #11 — 真人 2146 場 強制局節奏 vs AI L77 baseline (loop 96)');
  lines.push('');

  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward「每 loop 深入分析 2147 場真實玩家牌譜，抽取可用 features 做得如何」+');
  lines.push('「廢話嗎」糾正副 session L54-L83 偏題到 self-play. 本 loop 補 L77 self-play 缺少的人類對比.');
  lines.push('');
  lines.push('**對齊 Loop 86-95**：read-only Firestore；不動 production；不跑 self-play.');
  lines.push('');
  lines.push('**本 loop pivot**：抽強制局 (R?-P5) 在真人對局的頻率/分布/quest outcome,');
  lines.push('對比 AI L77 self-play 250 場「forced 3.73/game · 100% games has forced」');
  lines.push('看人類玩家的「拒絕速度」是不是跟 AI 自我對局一樣狂.');
  lines.push('');
  lines.push('**Forced detection rule (real games)**：');
  lines.push('- `MissionV2` schema: `proposalIndex: 1..5` + `passed: boolean`.');
  lines.push('- 強制局 = `mission.passed === true && mission.proposalIndex === 5`.');
  lines.push('- 即「該 round 的第 5 個提案才通過 → 前 4 個被否決 → 強制執行第 5 個」');
  lines.push('  (production GameEngine.ts:643-709 在 `failCount >= 4` 時 skip vote, 但 V2 schema');
  lines.push('   一致記為 proposalIndex=5 + passed=true).');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` collection`);
  lines.push(`- Total real games (\`!hasAI && !casual\`): **${realGames.length}**`);
  lines.push(`- Games with missions data: **${agg.totalGames}**`);
  lines.push(`- Games without missions skipped: ${gamesNoMissions}`);
  lines.push(`- Total mission-runs (passed proposals): **${agg.totalRounds}**`);
  lines.push('');

  // ============ 2. Forced /game ===========
  lines.push('## 2. Forced mission per-game (vs AI L77)');
  lines.push('');
  const forcedPerGame = agg.totalGames === 0 ? 0 : agg.totalForced / agg.totalGames;
  const pctGamesWithForced = agg.totalGames === 0 ? 0 : (agg.gamesWithAtLeastOneForced / agg.totalGames) * 100;
  lines.push('| 指標 | 真人 (loop 96) | AI L77 self-play | Δ (人 − AI) |');
  lines.push('|---|---|---|---|');
  lines.push(`| 總 game 數 | ${agg.totalGames} | ${L77.games} | — |`);
  lines.push(`| 總強制局數 | ${agg.totalForced} | ${L77.forcedTotal} | — |`);
  lines.push(`| **強制局 / game** | **${forcedPerGame.toFixed(3)}** | **${L77.forcedPerGame.toFixed(3)}** | ${(forcedPerGame - L77.forcedPerGame).toFixed(3)} |`);
  lines.push(`| **有強制局的 game %** | **${pctGamesWithForced.toFixed(2)}%** | **${L77.pctGamesWithForced.toFixed(2)}%** | ${(pctGamesWithForced - L77.pctGamesWithForced).toFixed(2)}pp |`);
  lines.push('');

  // ============ 3. Per-game forced count distribution ============
  lines.push('## 3. 每場強制局次數分布');
  lines.push('');
  lines.push('| Forced /game | 真人 game count | 真人 % | AI L77 % | Δ (人 − AI) |');
  lines.push('|---|---|---|---|---|');
  const L77Dist: Record<number, number> = {
    0: 0.00, 1: 0.40, 2: 10.80, 3: 32.40, 4: 28.00, 5: 28.40,
  };
  const distKeys = Array.from(agg.perGameForcedDist.keys()).sort((a, b) => a - b);
  const maxK = Math.max(5, ...distKeys);
  for (let k = 0; k <= maxK; k++) {
    const cnt = agg.perGameForcedDist.get(k) ?? 0;
    const pct = agg.totalGames === 0 ? 0 : (cnt / agg.totalGames) * 100;
    const aiPct = L77Dist[k] ?? 0;
    const delta = pct - aiPct;
    const deltaStr = aiPct === 0 && pct === 0 ? '—' : `${delta >= 0 ? '+' : ''}${delta.toFixed(2)}pp`;
    lines.push(`| ${k} | ${cnt} | ${pct.toFixed(2)}% | ${aiPct.toFixed(2)}% | ${deltaStr} |`);
  }
  lines.push('');

  // ============ 4. Per-round forced breakdown ============
  lines.push('## 4. Per-round forced breakdown (vs AI L77)');
  lines.push('');
  lines.push('### 4.1 Absolute counts + share of all forced');
  lines.push('');
  const totalForced = agg.totalForced;
  const reachedMap: Record<number, number> = {
    1: agg.reachedR1, 2: agg.reachedR2, 3: agg.reachedR3, 4: agg.reachedR4, 5: agg.reachedR5,
  };
  const perRoundCount: Record<number, number> = {
    1: agg.perRound.R1, 2: agg.perRound.R2, 3: agg.perRound.R3, 4: agg.perRound.R4, 5: agg.perRound.R5,
  };
  lines.push('| Round | 真人 forced N | 真人 % of forced | AI L77 % of forced | Δ (人 − AI) | Round reached N | **Forced rate (forced/reached)** |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const cnt = perRoundCount[r];
    const pct = totalForced === 0 ? 0 : (cnt / totalForced) * 100;
    const aiPct = (L77.perRoundPct as any)['R' + r];
    const delta = pct - aiPct;
    const reached = reachedMap[r];
    const rate = reached === 0 ? 0 : (cnt / reached) * 100;
    lines.push(
      `| R${r} | ${cnt} | ${pct.toFixed(2)}% | ${aiPct.toFixed(2)}% | ${delta >= 0 ? '+' : ''}${delta.toFixed(2)}pp | ${reached} | **${rate.toFixed(2)}%** |`,
    );
  }
  lines.push('');
  lines.push('註 forced rate = 該 round 強制局數 / 該 round 場數. AI L77 用 absolute count 為主, 真人加上 forced rate 以校正「R3+ 早結場不會跑到」的影響.');
  lines.push('');

  // ============ 5. Forced leader role distribution ============
  lines.push('## 5. Forced leader role distribution');
  lines.push('');
  lines.push('每個強制局的 leader 是哪個 role？對比 AI L77 看真人是否有 role 偏好.');
  lines.push('');
  lines.push('| Role | Camp | 真人 forced leader N | 真人 % | AI L77 % |');
  lines.push('|---|---|---|---|---|');
  const L77LeaderDist: Record<RoleLabel, number> = {
    merlin: 12.33, percival: 9.97, loyal: 39.34,
    assassin: 8.15, morgana: 7.29, mordred: 11.90, oberon: 11.04,
    unknown: 0,
  };
  let sumLeaderTracked = 0;
  for (const r of ALL_TRACKED_ROLES) {
    sumLeaderTracked += agg.forcedLeaderRoleCount.get(r) ?? 0;
  }
  for (const r of ALL_TRACKED_ROLES) {
    const cnt = agg.forcedLeaderRoleCount.get(r) ?? 0;
    const pct = sumLeaderTracked === 0 ? 0 : (cnt / sumLeaderTracked) * 100;
    const aiPct = L77LeaderDist[r];
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    lines.push(`| ${r} | ${camp} | ${cnt} | ${pct.toFixed(2)}% | ${aiPct.toFixed(2)}% |`);
  }
  lines.push('');

  const totalLeaderClassified = agg.forcedLeaderCampCount.good + agg.forcedLeaderCampCount.evil;
  const bluePct = totalLeaderClassified === 0 ? 0 : (agg.forcedLeaderCampCount.good / totalLeaderClassified) * 100;
  const evilPct = totalLeaderClassified === 0 ? 0 : (agg.forcedLeaderCampCount.evil / totalLeaderClassified) * 100;
  const L77BluePct = (L77.forcedLeaderBlue / (L77.forcedLeaderBlue + L77.forcedLeaderEvil)) * 100;
  const L77EvilPct = (L77.forcedLeaderEvil / (L77.forcedLeaderBlue + L77.forcedLeaderEvil)) * 100;
  lines.push('### 5.1 Camp split');
  lines.push('');
  lines.push('| Camp | 真人 forced leader N | 真人 % | AI L77 % |');
  lines.push('|---|---|---|---|');
  lines.push(`| 藍方 | ${agg.forcedLeaderCampCount.good} | ${bluePct.toFixed(2)}% | ${L77BluePct.toFixed(2)}% |`);
  lines.push(`| 紅方 | ${agg.forcedLeaderCampCount.evil} | ${evilPct.toFixed(2)}% | ${L77EvilPct.toFixed(2)}% |`);
  lines.push('');
  lines.push('Baseline 10p seat rotation: 藍 60% / 紅 40%. AI 略偏藍 (61.6%), 真人若亦偏藍 → cascade 主要由藍方 reject 拖到 R5.');
  lines.push('');

  // ============ 6. Forced quest outcome ============
  lines.push('## 6. Forced quest outcome');
  lines.push('');
  const totForcedQ = agg.forcedQuestSuccess + agg.forcedQuestFail;
  const succPct = totForcedQ === 0 ? 0 : (agg.forcedQuestSuccess / totForcedQ) * 100;
  const L77SuccPct = (L77.forcedQuestSuccess / (L77.forcedQuestSuccess + L77.forcedQuestFail)) * 100;
  lines.push('| 結果 | 真人 N | 真人 % | AI L77 % | Δ (人 − AI) |');
  lines.push('|---|---|---|---|---|');
  lines.push(`| 任務 success | ${agg.forcedQuestSuccess} | ${succPct.toFixed(2)}% | ${L77SuccPct.toFixed(2)}% | ${(succPct - L77SuccPct).toFixed(2)}pp |`);
  lines.push(`| 任務 fail | ${agg.forcedQuestFail} | ${(100 - succPct).toFixed(2)}% | ${(100 - L77SuccPct).toFixed(2)}% | ${((100 - succPct) - (100 - L77SuccPct)).toFixed(2)}pp |`);
  lines.push('');

  lines.push('### 6.1 Per-round forced quest outcome');
  lines.push('');
  lines.push('| Round | Forced N | Success | Fail | **Success %** | AI L77 success % |');
  lines.push('|---|---|---|---|---|---|');
  const L77RoundSucc: Record<number, number> = { 1: 22.40, 2: 32.53, 3: 40.64, 4: 78.87, 5: 47.62 };
  for (let r = 1; r <= 5; r++) {
    const ro = agg.perRoundForcedOutcome.get(r)!;
    const total = ro.success + ro.fail;
    const sp = total === 0 ? 0 : (ro.success / total) * 100;
    const ai = L77RoundSucc[r];
    lines.push(
      `| R${r} | ${total} | ${ro.success} | ${ro.fail} | **${sp.toFixed(2)}%** | ${ai.toFixed(2)}% |`,
    );
  }
  lines.push('');

  // ============ 7. Conclusion ============
  lines.push('## 7. 結論 + AI vs 真人 解讀');
  lines.push('');
  const interpRate = forcedPerGame < L77.forcedPerGame
    ? `真人比 AI **少** ${(L77.forcedPerGame - forcedPerGame).toFixed(2)} forced/game`
    : `真人比 AI **多** ${(forcedPerGame - L77.forcedPerGame).toFixed(2)} forced/game`;

  lines.push(`1. **強制局頻率**: 真人 ${forcedPerGame.toFixed(3)}/game vs AI L77 ${L77.forcedPerGame}/game → ${interpRate}.`);
  lines.push(`2. **有強制局的 game %**: 真人 ${pctGamesWithForced.toFixed(2)}% vs AI L77 100.00% → 真人 ${pctGamesWithForced < 99 ? '**並非每場都有**強制局, AI 過度衝突 (every game has cascade)' : '幾乎每場都有 (與 AI 接近)'}.`);
  lines.push(`3. **R1 強制率**: 真人 R1 forced ${perRoundCount[1]}/${reachedMap[1]} = ${reachedMap[1] === 0 ? 0 : ((perRoundCount[1] / reachedMap[1]) * 100).toFixed(2)}% vs AI L77 R1 forced 100% (250/250)`);
  lines.push(`   → AI 在 R1 即冷啟動陷入 max-cascade, 真人 R1 較少先吵到 P5.`);
  lines.push(`4. **強制局任務成功率**: 真人 ${succPct.toFixed(2)}% vs AI L77 ${L77SuccPct.toFixed(2)}%.`);
  lines.push(`   ${succPct > L77SuccPct ? '真人較高 → 真人在強制局更傾向組純藍隊 (success); AI 強制局較容易帶紅' : '真人較低 → 真人強制局帶紅機率高 (信任不足或被迫帶嫌疑人)'}.`);
  lines.push('');

  lines.push('### 7.1 AI 行為 vs 真人行為 解讀');
  lines.push('');
  lines.push('AI L77 self-play 顯示: 100% game ≥1 forced, 平均 3.73 forced/game, R1 強制 26.80% (最高).');
  lines.push('AI heuristic 太保守 / 太多 reject → 形成「reject cascade everywhere」, 失去早期 round 的訊息差.');
  lines.push('');
  lines.push('真人若 forced/game **明顯低**, 表示真人玩家會在前幾 P 提案就妥協通過, 不會狂 reject 到 P5.');
  lines.push('AI 訓練要校準: R1-R2 reject prior 應降, 不要每場都拖到 P5.');
  lines.push('');

  lines.push('### 7.2 AI Prior 建議');
  lines.push('');
  lines.push('```typescript');
  lines.push('// L96 — 真人 vs AI L77 強制局節奏對比 prior');
  lines.push('const FORCED_TEMPO_PRIOR_2026_04_25 = {');
  lines.push(`  human: { perGame: ${forcedPerGame.toFixed(3)}, pctWithForced: ${pctGamesWithForced.toFixed(2)} },`);
  lines.push(`  ai_L77: { perGame: ${L77.forcedPerGame}, pctWithForced: ${L77.pctGamesWithForced} },`);
  lines.push('  // 校準目標: AI heuristic R1-R2 reject prior 從 self-play 降至接近真人.');
  lines.push('  // 如真人 R1 forced rate < 10%, AI heuristic 在 R1 vote phase 應將 reject prior 大幅降低.');
  lines.push('  perRound_human: {');
  for (let r = 1; r <= 5; r++) {
    const pct = totalForced === 0 ? 0 : (perRoundCount[r] / totalForced) * 100;
    lines.push(`    R${r}: ${pct.toFixed(2)}, // % of all forced`);
  }
  lines.push('  },');
  lines.push('  forcedRate_perRound_human: {');
  for (let r = 1; r <= 5; r++) {
    const reached = reachedMap[r];
    const rate = reached === 0 ? 0 : (perRoundCount[r] / reached) * 100;
    lines.push(`    R${r}: ${rate.toFixed(2)}, // forced N / reached N at that round`);
  }
  lines.push('  },');
  lines.push('};');
  lines.push('```');
  lines.push('');

  // ============ 8. Limits ============
  lines.push('## 8. 限制');
  lines.push('');
  lines.push('1. **MissionV2.proposalIndex 完整性依賴 Sheets parser** — 部分歷史 Sheets 場可能');
  lines.push('   `proposalIndex` 補 0 或缺失. 本 loop 把 `passed === true && proposalIndex === 5`');
  lines.push('   視為 forced. 若 Sheets parser 未正確 stamping → forced 會被低估.');
  lines.push('2. **早結 R3 場 R4/R5 reach = 0** → R4/R5 forced rate 分母小, 只看 absolute % share.');
  lines.push('3. **AI L77 為 250 場 self-play, 真人 2146 場 mixed-skill 玩家 pool** → 對比限於 directional, 不應做 fine-grained statistical test.');
  lines.push('4. **真人 5-9p 場 (21 場) 樣本太少** → 主要 baseline 反映 10p (99% sample).');
  lines.push('');

  // ============ 9. Compliance ============
  lines.push('## 9. Invariant (合規確認)');
  lines.push('');
  lines.push('- [x] **Read-only Firestore** (只 .get(), 無 .set/.update/.delete)');
  lines.push('- [x] **不動 production code** (`packages/server/src/ai/` + `packages/server/src/game/` 沒碰)');
  lines.push('- [x] **不跑 self-play** (無 selfplay_10p_*.ts 執行)');
  lines.push('- [x] **不通知 Edward** (無 Discord / Dashboard write)');
  lines.push('- [x] **不 git commit** (純 staging output + read-only Firestore query + 新建 1 支獨立 script)');
  lines.push('- [x] **對齊 L86-L95 pattern** (analyze_*_loop9X.ts + features_study_*_loop9X.md)');
  lines.push('');

  lines.push('## 10. 完成資料');
  lines.push('');
  lines.push('| 欄位 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 完成時間戳 | ${runTs} +08 |`);
  lines.push('| 純研究 / code change | **純研究 · 新建 1 支 read-only analysis script (不 commit)** |');
  lines.push(`| 使用 script | scripts/analyze_tempo_forced_loop96.ts (新建, 未 commit) |`);
  lines.push(`| Script run timestamp | ${runTs} +08, ${durationSec} 秒 |`);
  lines.push(`| Total games processed | ${realGames.length} / 2147 (target) |`);
  lines.push(`| Output report | staging/selfplay/features_study_tempo_forced_loop96.md (本檔) |`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));

  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Total real games: ${realGames.length}`);
  console.log(`Games with missions: ${agg.totalGames}`);
  console.log(`Total forced: ${agg.totalForced}`);
  console.log(`Forced /game: ${forcedPerGame.toFixed(3)} (vs AI L77 ${L77.forcedPerGame})`);
  console.log(`% games with ≥1 forced: ${pctGamesWithForced.toFixed(2)}% (vs AI L77 100%)`);
  console.log(`Per round: R1=${perRoundCount[1]} R2=${perRoundCount[2]} R3=${perRoundCount[3]} R4=${perRoundCount[4]} R5=${perRoundCount[5]}`);
  console.log(`Reached: R1=${reachedMap[1]} R2=${reachedMap[2]} R3=${reachedMap[3]} R4=${reachedMap[4]} R5=${reachedMap[5]}`);
  console.log(`Forced quest success rate: ${succPct.toFixed(2)}% (vs AI L77 ${L77SuccPct.toFixed(2)}%)`);
  console.log(`Duration: ${durationSec}s`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
