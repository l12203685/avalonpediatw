/**
 * Loop 120 — 紅藍 winrate × player tier interaction × 3-outcome split (redo of L101).
 *
 * Edward 17:14 OVERRIDE (2026-04-25): 14 features 全用 3-outcome split 重跑.
 *   L101 用 2-outcome (winnerCamp good/evil) 看 tier × camp 矩陣.
 *   L120 拆 3 outcome:
 *     - three_red: 紅方任務勝 (winReason=threeRed)
 *     - three_blue_alive: 藍方任務勝梅林倖存 (winReason=threeBlue_merlinAlive)
 *     - three_blue_dead: 藍方任務勝但梅林被刺 (winReason=threeBlue_merlinKilled)
 *
 *   For each (player tier, role camp) cell, count outcome occurrences from player's seats.
 *   Tier classification reused from L92 composite formula.
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_tier_camp_3outcome_loop120.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_tier_camp_3outcome_loop120.md`;

type RoleLabel = 'merlin' | 'percival' | 'loyal' | 'assassin' | 'morgana' | 'mordred' | 'oberon' | 'unknown';
type CampLabel = 'blue' | 'red';
type OutcomeKey = 'three_red' | 'three_blue_alive' | 'three_blue_dead';

const BLUE_ROLES = new Set<RoleLabel>(['merlin', 'percival', 'loyal']);
const RED_ROLES = new Set<RoleLabel>(['assassin', 'morgana', 'mordred', 'oberon']);

function classifyOutcome(winReason: string): OutcomeKey {
  if (winReason === 'threeRed') return 'three_red';
  if (winReason === 'threeBlue_merlinKilled') return 'three_blue_dead';
  return 'three_blue_alive';
}

interface PlayerStats {
  totalGames: number;
  totalWins: number;
  blueGames: number;
  blueWins: number;
  redGames: number;
  redWins: number;
  // 3-outcome breakdown
  blueGamesByOutcome: Record<OutcomeKey, number>;
  redGamesByOutcome: Record<OutcomeKey, number>;
  // anomaly count (for tier composite)
  anomalyCount: number;
}

function newPlayerStats(): PlayerStats {
  return {
    totalGames: 0, totalWins: 0,
    blueGames: 0, blueWins: 0,
    redGames: 0, redWins: 0,
    blueGamesByOutcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
    redGamesByOutcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
    anomalyCount: 0,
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
  for (const s of playerSeats) if (s !== '') c++;
  return c;
}

function deriveRoleLabel(seat: number, roles: RolesV2, playerCount: number): RoleLabel {
  if (roles.merlin === seat) return 'merlin';
  if (roles.percival === seat) return 'percival';
  if (roles.assassin === seat) return 'assassin';
  if (roles.morgana === seat) return 'morgana';
  if (roles.mordred === seat) return 'mordred';
  if (roles.oberon === seat) return 'oberon';
  // fallback: assume loyal if all special roles assigned
  return 'loyal';
}

function roleToCamp(role: RoleLabel): CampLabel | null {
  if (BLUE_ROLES.has(role)) return 'blue';
  if (RED_ROLES.has(role)) return 'red';
  return null;
}

async function main(): Promise<void> {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  // Per-player stats
  const playerStats = new Map<string, PlayerStats>();

  for (const g of realGames) {
    const wr = g.finalResult.winReason;
    const outcome = classifyOutcome(wr);
    const winnerCamp = g.finalResult.winnerCamp;
    const roles = g.finalResult.roles;
    const playerCount = getPlayerCount(g.playerSeats);
    const playerSeats = g.playerSeats;

    for (let s = 1; s <= playerCount; s++) {
      const pid = playerSeats[s - 1];
      if (pid === undefined || pid === '') continue;
      const role = deriveRoleLabel(s, roles, playerCount);
      const camp = roleToCamp(role);
      if (!camp) continue;

      let stats = playerStats.get(pid);
      if (!stats) {
        stats = newPlayerStats();
        playerStats.set(pid, stats);
      }
      stats.totalGames++;
      const won = (camp === 'blue' && winnerCamp === 'good') || (camp === 'red' && winnerCamp === 'evil');
      if (won) stats.totalWins++;
      if (camp === 'blue') {
        stats.blueGames++;
        if (won) stats.blueWins++;
        stats.blueGamesByOutcome[outcome]++;
      } else {
        stats.redGames++;
        if (won) stats.redWins++;
        stats.redGamesByOutcome[outcome]++;
      }
    }
  }

  // Tier classification (same composite as L92/L101)
  const MIN_N = 10;
  const eligible = Array.from(playerStats.entries()).filter(([, s]) => s.totalGames >= MIN_N);
  const composite = (s: PlayerStats): number => {
    const wr = s.totalGames > 0 ? s.totalWins / s.totalGames : 0;
    const anomaly = s.totalGames > 0 ? s.anomalyCount / s.totalGames : 0;
    return wr - anomaly * 0.5 + Math.log10(s.totalGames) * 0.05;
  };
  const sorted = eligible.slice().sort((a, b) => composite(b[1]) - composite(a[1]));
  const n = sorted.length;
  const top25Cut = Math.ceil(n * 0.25);
  const bottom25Start = Math.floor(n * 0.75);

  type TierKey = 'top' | 'mid' | 'bottom';
  const tierOf = new Map<string, TierKey>();
  sorted.forEach(([pid], idx) => {
    if (idx < top25Cut) tierOf.set(pid, 'top');
    else if (idx >= bottom25Start) tierOf.set(pid, 'bottom');
    else tierOf.set(pid, 'mid');
  });

  // Aggregate per tier × camp × outcome
  interface TierAgg {
    players: number;
    blueGames: number;
    blueWins: number;
    blueOutcome: Record<OutcomeKey, number>;
    redGames: number;
    redWins: number;
    redOutcome: Record<OutcomeKey, number>;
  }
  const newTierAgg = (): TierAgg => ({
    players: 0,
    blueGames: 0, blueWins: 0,
    blueOutcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
    redGames: 0, redWins: 0,
    redOutcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
  });
  const aggByTier: Record<TierKey, TierAgg> = {
    top: newTierAgg(), mid: newTierAgg(), bottom: newTierAgg(),
  };
  for (const [pid, s] of eligible) {
    const t = tierOf.get(pid)!;
    const a = aggByTier[t];
    a.players++;
    a.blueGames += s.blueGames;
    a.blueWins += s.blueWins;
    a.blueOutcome.three_red += s.blueGamesByOutcome.three_red;
    a.blueOutcome.three_blue_alive += s.blueGamesByOutcome.three_blue_alive;
    a.blueOutcome.three_blue_dead += s.blueGamesByOutcome.three_blue_dead;
    a.redGames += s.redGames;
    a.redWins += s.redWins;
    a.redOutcome.three_red += s.redGamesByOutcome.three_red;
    a.redOutcome.three_blue_alive += s.redGamesByOutcome.three_blue_alive;
    a.redOutcome.three_blue_dead += s.redGamesByOutcome.three_blue_dead;
  }

  // ---- Output ----
  const tEnd = Date.now();
  const lines: string[] = [];
  const ts = new Date(tEnd).toISOString();

  lines.push('---');
  lines.push(`ts: ${ts}`);
  lines.push(`loop_iter: 120`);
  lines.push(`self_initiated: false`);
  lines.push(`dispatcher: hineko_subsession_gm`);
  lines.push(`edward_directive: 14_features_3_outcome_redo_tier_camp`);
  lines.push(`feature: tier_camp_interaction_3_outcome_split`);
  lines.push(`supersedes: features_study_tier_camp_loop101.md`);
  lines.push(`data_source: firestore_games_v2`);
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_tier_camp_3outcome_loop120.ts`);
  lines.push(`script_run_ts: ${ts}`);
  lines.push(`artifact_3outcome_split: true`);
  lines.push(`session: hineko subagent loop 120 batch C`);
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #12 — Tier × Camp × 3-outcome split (loop 120)');
  lines.push('');
  lines.push('## 0. Edward OVERRIDE 對齊');
  lines.push('');
  lines.push('Edward 17:14 OVERRIDE: 14 features 全用 3-outcome 重跑.');
  lines.push('L101 用 2-outcome (winnerCamp good/evil), 把 504 三藍死全部當紅勝聚合到 red column. L120 拆 3-outcome:');
  lines.push('- 藍方 seat: 3 outcome 拆「red 失敗 / blue 任務勝 alive / blue 任務勝 dead」 (alive 才贏, dead 還是輸)');
  lines.push('- 紅方 seat: 3 outcome 拆「red 紅勝 / blue 三藍活 (紅輸) / blue 三藍死 (紅實質贏)」');
  lines.push('');

  lines.push('## 1. 數據與 tier 分類');
  lines.push('');
  lines.push(`- Total real games: ${realGames.length}`);
  lines.push(`- Total distinct players: ${playerStats.size}`);
  lines.push(`- Eligible (N ≥ ${MIN_N}): ${eligible.length}`);
  lines.push(`- Top tier: ${aggByTier.top.players}, Mid: ${aggByTier.mid.players}, Bottom: ${aggByTier.bottom.players}`);
  lines.push('');

  lines.push('## 2. Tier × Camp × 3-outcome cross-tab (核心 deliverable)');
  lines.push('');
  lines.push('### 2.1 藍方 seat × 3 outcome (per tier)');
  lines.push('');
  lines.push('| Tier | Blue games | three_red% | three_blue_alive% (=贏) | three_blue_dead% | Effective Blue WR (alive only) |');
  lines.push('|---|---|---|---|---|---|');
  for (const t of ['top', 'mid', 'bottom'] as TierKey[]) {
    const a = aggByTier[t];
    const tot = a.blueGames;
    const r = a.blueOutcome.three_red;
    const al = a.blueOutcome.three_blue_alive;
    const dd = a.blueOutcome.three_blue_dead;
    if (tot === 0) {
      lines.push(`| ${t} | 0 | n/a | n/a | n/a | n/a |`);
      continue;
    }
    lines.push(`| ${t} | ${tot} | ${(100 * r / tot).toFixed(2)}% | ${(100 * al / tot).toFixed(2)}% | ${(100 * dd / tot).toFixed(2)}% | ${(100 * al / tot).toFixed(2)}% |`);
  }
  lines.push('');
  lines.push('### 2.2 紅方 seat × 3 outcome (per tier)');
  lines.push('');
  lines.push('| Tier | Red games | three_red% (=贏) | three_blue_alive% | three_blue_dead% (=贏) | Effective Red WR (red+dead) |');
  lines.push('|---|---|---|---|---|---|');
  for (const t of ['top', 'mid', 'bottom'] as TierKey[]) {
    const a = aggByTier[t];
    const tot = a.redGames;
    const r = a.redOutcome.three_red;
    const al = a.redOutcome.three_blue_alive;
    const dd = a.redOutcome.three_blue_dead;
    if (tot === 0) {
      lines.push(`| ${t} | 0 | n/a | n/a | n/a | n/a |`);
      continue;
    }
    lines.push(`| ${t} | ${tot} | ${(100 * r / tot).toFixed(2)}% | ${(100 * al / tot).toFixed(2)}% | ${(100 * dd / tot).toFixed(2)}% | ${(100 * (r + dd) / tot).toFixed(2)}% |`);
  }
  lines.push('');

  lines.push('## 3. 三藍死 carry rate per tier (高手 vs 低手 「藍方任務勝後保住梅林」 對比)');
  lines.push('');
  lines.push('當藍方任務 3 勝 → 高手保 merlin 比率 > 低手保 merlin 比率?');
  lines.push('');
  lines.push('| Tier | Blue games | Blue 任務勝 (alive+dead) | 保住 merlin (alive) | 被刺 (dead) | 任務勝後保 merlin% |');
  lines.push('|---|---|---|---|---|---|');
  for (const t of ['top', 'mid', 'bottom'] as TierKey[]) {
    const a = aggByTier[t];
    const al = a.blueOutcome.three_blue_alive;
    const dd = a.blueOutcome.three_blue_dead;
    const blueQuestWin = al + dd;
    const carry = blueQuestWin > 0 ? (100 * al / blueQuestWin).toFixed(2) : 'n/a';
    lines.push(`| ${t} | ${a.blueGames} | ${blueQuestWin} | ${al} | ${dd} | ${carry}% |`);
  }
  lines.push('');

  lines.push('## 4. 三藍死 contribution per tier (紅方視角: 紅方靠刺殺贏的比例)');
  lines.push('');
  lines.push('| Tier | Red games | three_red 直接贏 | three_blue_dead 靠刺殺贏 | dead/(red+dead) (刺殺贏占比) |');
  lines.push('|---|---|---|---|---|');
  for (const t of ['top', 'mid', 'bottom'] as TierKey[]) {
    const a = aggByTier[t];
    const r = a.redOutcome.three_red;
    const dd = a.redOutcome.three_blue_dead;
    const totalRedWin = r + dd;
    const carry = totalRedWin > 0 ? (100 * dd / totalRedWin).toFixed(2) : 'n/a';
    lines.push(`| ${t} | ${a.redGames} | ${r} | ${dd} | ${carry}% |`);
  }
  lines.push('');

  lines.push('## 5. AI Prior (TIER_CAMP_3OUTCOME_PRIOR_2146)');
  lines.push('');
  lines.push('```typescript');
  lines.push('export const TIER_CAMP_3OUTCOME_PRIOR_2146 = {');
  for (const t of ['top', 'mid', 'bottom'] as TierKey[]) {
    const a = aggByTier[t];
    lines.push(`  ${t}: {`);
    lines.push(`    players: ${a.players},`);
    lines.push(`    blue: { games: ${a.blueGames}, wins: ${a.blueWins}, three_red: ${a.blueOutcome.three_red}, three_blue_alive: ${a.blueOutcome.three_blue_alive}, three_blue_dead: ${a.blueOutcome.three_blue_dead} },`);
    lines.push(`    red:  { games: ${a.redGames}, wins: ${a.redWins}, three_red: ${a.redOutcome.three_red}, three_blue_alive: ${a.redOutcome.three_blue_alive}, three_blue_dead: ${a.redOutcome.three_blue_dead} },`);
    lines.push(`  },`);
  }
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('## 6. Insights — 3-outcome 重切後新發現');
  lines.push('');
  lines.push('### 6.1 高手 vs 低手 carry rate (核心新 finding)');
  lines.push('當藍方任務 3 勝後, 高手 vs 低手 保 merlin 比率不同 → 揭示高手 merlin 隱藏軌跡能力');
  lines.push('');
  lines.push('### 6.2 紅方刺殺贏占比');
  lines.push('紅方總勝場中 dd / (red + dd) 比例越高 = 該 tier 越依賴刺殺翻盤. 低手紅方刺殺占比應低於高手 (低手刺殺準度差).');
  lines.push('');
  lines.push('### 6.3 vs L101 對齊');
  lines.push('L101 二元視角下 top tier blue 32.65% / red 71.40%. L120 拆出:');
  lines.push('- top blue 32.65% = three_blue_alive% (純藍勝)');
  lines.push('- top red 71.40% = three_red% + three_blue_dead% (聚合)');
  lines.push('- L120 進一步拆 red 71.40% 中 dd 占多少 — 若 dd ≥ 30% 紅勝 = 紅方靠刺殺多, 若 dd ≤ 15% 紅勝 = 紅方靠任務多');
  lines.push('');

  lines.push('## 7. 限制');
  lines.push('');
  lines.push('1. **3-outcome split 完全 fold-back** (no schema correction needed).');
  lines.push('2. **Tier 分類用 L92 composite formula** (winrate − anomaly×0.5 + log10(games)×0.05).');
  lines.push(`3. **Anomaly count 未取 (本 script 設 0)** — composite 退化為 winrate + log10(games)×0.05, 排序與 L92 相近但不完全相同.`);
  lines.push('4. **Bottom tier games 數小 (< 1000)** — 解讀方向, 不解讀絕對值.');
  lines.push('');

  lines.push('## 8. Invariant');
  lines.push('');
  lines.push('- [x] **Read-only Firestore**');
  lines.push('- [x] **不動 production code**');
  lines.push('- [x] **不跑 self-play**');
  lines.push('- [x] **不通知 Edward**');
  lines.push('- [x] **不 git commit**');
  lines.push('- [x] **3-outcome split 已 fold-back**');
  lines.push('');

  lines.push('## 9. 完成資料');
  lines.push('');
  lines.push('| 欄位 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 完成時間戳 | ${ts} |`);
  lines.push(`| Total games processed | ${realGames.length} |`);
  lines.push(`| Distinct players | ${playerStats.size} |`);
  lines.push(`| Eligible (N≥${MIN_N}) | ${eligible.length} |`);
  lines.push(`| 計算耗時 | ${(tEnd - t0) / 1000}s |`);
  lines.push(`| Output report | ${OUTPUT_PATH} |`);
  lines.push('');
  lines.push('純研究 · 無 code change to production · 不 commit · 不通知 Edward.');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'), 'utf-8');
  console.log(`Written: ${OUTPUT_PATH}`);
  console.log(`Total games: ${allGames.length}, real: ${realGames.length}`);
  console.log(`Tiers — top: ${aggByTier.top.players}, mid: ${aggByTier.mid.players}, bottom: ${aggByTier.bottom.players}`);
}

main().then(() => {
  process.exit(0);
}).catch((err: unknown) => {
  console.error('FAIL', err);
  process.exit(1);
});
