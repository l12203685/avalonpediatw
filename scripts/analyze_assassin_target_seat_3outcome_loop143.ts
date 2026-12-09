/**
 * Loop 143 — 刺客刺殺目標座位偏好 × 3 outcome.
 *
 * 假說: 刺客最後刺殺時, 目標座位有偏好 (e.g. 偏好對話多的座位 / 隊長次數多的)
 *
 * 切片:
 *   1. assassin target seat × 3 outcome (僅在 three_blue_alive/dead 局有 attempt)
 *   2. assassin target seat distance to assassin seat (邊距偏好)
 *   3. assassin target seat 隊長次數 (mostLeadsSeat preference)
 *   4. assassin target seat 上隊次數 (mostMissionsSeat preference)
 *   5. assassin seat × target seat heatmap (top combos)
 *   6. target relative seat (seat-distance %, 順時針)
 *
 * 既有 L119 已抽 §4 target seat distribution by outcome; L143 擴充隊長次數/上隊次數 baseline.
 *
 * Read-only / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_assassin_target_seat_3outcome_loop143.ts
 */
import * as fs from 'fs';
import {
  Outcome3,
  OUTCOME3_LABELS,
  OUTCOME3_ORDER,
  RoleLabel,
  ROLE_ZH,
  ALL_TRACKED_ROLES,
  STAGING_DIR,
  bumpOutcome,
  campOf,
  deriveRoleLabel,
  frontmatter,
  getPlayerCount,
  initAdmin,
  isRealGame,
  loadAllGames,
  newOutcomeCounts,
  outcome3Of,
  pct,
  pctNum,
} from './_shared_3outcome';

const LOOP_ITER = 143;
const FEATURE = 'assassin_target_seat_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_assassin_target_seat_3outcome_loop${LOOP_ITER}.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_loop${LOOP_ITER}.md`;

interface ComboCount {
  total: number;
  three_red: number;
  three_blue_alive: number;
  three_blue_dead: number;
}

function newComboCount(): ComboCount {
  return { total: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
}

function bumpCombo(c: ComboCount, o: Outcome3): void {
  c.total++;
  c[o]++;
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  // Target seat × outcome (where attempt exists)
  const targetSeatStats = new Map<number, ComboCount>();
  // Assassin seat × outcome (where attempt exists)
  const assassinSeatStats = new Map<number, ComboCount>();
  // Target relative position to assassin (順時針距離 mod playerCount)
  const targetRelativeStats = new Map<number, ComboCount>();
  // Target leadership tier (most leads / mid / least leads in this game)
  const targetLeadTierStats = new Map<string, ComboCount>();
  // Target mission tier (most missions / mid / least missions in this game)
  const targetMissionTierStats = new Map<string, ComboCount>();
  // Target role hit/miss
  const targetRoleByOutcome = new Map<RoleLabel, ComboCount>();
  // Heatmap: assassin seat × target seat (10p only)
  const heatmapStats = new Map<string, ComboCount>();
  // Distribution of total targeting (3-outcome split applied)

  let totalAttempts = 0;
  let three_blue_alive_attempts = 0;
  let three_blue_dead_attempts = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    if (o === 'three_red') continue; // no assassination phase
    const target = g.finalResult.assassinTargetSeat;
    if (target === undefined || target === null) continue;
    const assassinSeat = g.finalResult.roles.assassin;
    if (assassinSeat === undefined) continue;

    totalAttempts++;
    if (o === 'three_blue_alive') three_blue_alive_attempts++;
    else three_blue_dead_attempts++;

    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      seatRole[seat] = deriveRoleLabel(seat, roles, playerCount);
    }

    // Target seat × outcome
    let ts = targetSeatStats.get(target);
    if (!ts) { ts = newComboCount(); targetSeatStats.set(target, ts); }
    bumpCombo(ts, o);

    // Assassin seat × outcome
    let as = assassinSeatStats.get(assassinSeat);
    if (!as) { as = newComboCount(); assassinSeatStats.set(assassinSeat, as); }
    bumpCombo(as, o);

    // Relative position 順時針 mod playerCount
    const rel = ((target - assassinSeat) + playerCount) % playerCount;
    let rs = targetRelativeStats.get(rel);
    if (!rs) { rs = newComboCount(); targetRelativeStats.set(rel, rs); }
    bumpCombo(rs, o);

    // Heatmap (10p only)
    if (playerCount === 10) {
      const hKey = `A${assassinSeat}→T${target}`;
      let hs = heatmapStats.get(hKey);
      if (!hs) { hs = newComboCount(); heatmapStats.set(hKey, hs); }
      bumpCombo(hs, o);
    }

    // Target role
    const targetRole = seatRole[target] ?? 'unknown';
    if (targetRole !== 'unknown') {
      let tro = targetRoleByOutcome.get(targetRole);
      if (!tro) { tro = newComboCount(); targetRoleByOutcome.set(targetRole, tro); }
      bumpCombo(tro, o);
    }

    // Per-game leader tier (count leads in missions)
    const leadCount = new Array(11).fill(0);
    const missCount = new Array(11).fill(0);
    for (const m of g.missions) {
      if (m.leaderSeat >= 1 && m.leaderSeat <= 10) leadCount[m.leaderSeat]++;
      // mission count (only if passed)
      if (m.passed) {
        for (const ts of m.teamSeats) {
          if (ts >= 1 && ts <= 10) missCount[ts]++;
        }
      }
    }
    // Tier among occupied seats only
    const occupiedSeats: number[] = [];
    for (let s = 1; s <= 10; s++) if (g.playerSeats[s - 1] !== '') occupiedSeats.push(s);
    if (occupiedSeats.length === 0) continue;

    // Sort seats by leadCount desc
    const leadSorted = occupiedSeats.slice().sort((a, b) => leadCount[b] - leadCount[a]);
    const missSorted = occupiedSeats.slice().sort((a, b) => missCount[b] - missCount[a]);

    // Tier of target by leadership
    const leadIdx = leadSorted.indexOf(target);
    let leadTier: string;
    if (leadIdx < 0) leadTier = 'unknown';
    else if (leadIdx < occupiedSeats.length / 3) leadTier = 'top_leader';
    else if (leadIdx < (2 * occupiedSeats.length) / 3) leadTier = 'mid_leader';
    else leadTier = 'low_leader';
    let lts = targetLeadTierStats.get(leadTier);
    if (!lts) { lts = newComboCount(); targetLeadTierStats.set(leadTier, lts); }
    bumpCombo(lts, o);

    // Tier of target by missions on team
    const missIdx = missSorted.indexOf(target);
    let missTier: string;
    if (missIdx < 0) missTier = 'unknown';
    else if (missIdx < occupiedSeats.length / 3) missTier = 'top_miss';
    else if (missIdx < (2 * occupiedSeats.length) / 3) missTier = 'mid_miss';
    else missTier = 'low_miss';
    let mts = targetMissionTierStats.get(missTier);
    if (!mts) { mts = newComboCount(); targetMissionTierStats.set(missTier, mts); }
    bumpCombo(mts, o);
  }

  const t1 = Date.now();
  const dur = ((t1 - t0) / 1000).toFixed(1);

  const fm = frontmatter({
    loopIter: LOOP_ITER,
    feature: FEATURE,
    scriptPath: SCRIPT_PATH,
    scriptRunStartMs: t0,
    outcomeCounts,
    totalRealGamesLoaded: realGames.length,
  });

  const lines: string[] = [];
  lines.push(fm.trimEnd());
  lines.push('');
  lines.push(`# Feature Study — 刺客 target seat preference × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊');
  lines.push('');
  lines.push('刺座偏好 baseline, AI 可學模仿模式; 擴充 L119 §4 (target seat) 加 leader/mission tier 維度.');
  lines.push('');
  lines.push('問題:');
  lines.push('1. 刺客刺殺目標座位偏好? (seat 1-10 distribution)');
  lines.push('2. 相對於刺客自己座位的距離偏好?');
  lines.push('3. 偏好對話多 (top leader) / 任務多 (top mission) 的座位?');
  lines.push('4. seat → target seat heatmap (10p)');
  lines.push('5. 命中率 vs 各 tier (leader/mission)');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 三紅 (無 attempt): ${outcomeCounts.three_red}`);
  lines.push(`- 三藍活 attempts (miss): ${three_blue_alive_attempts}`);
  lines.push(`- 三藍死 attempts (hit): ${three_blue_dead_attempts}`);
  lines.push(`- 總 attempts: ${totalAttempts}`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');
  lines.push('| Outcome | N | % |');
  lines.push('|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${outcomeCounts[o]} | ${pct(outcomeCounts[o], outcomeCounts.total)}% |`);
  }
  lines.push('');

  // ---- §2 Target seat × outcome ----
  lines.push('## 2. Target seat × 3 outcome (within attempts only)');
  lines.push('');
  lines.push('| Target seat | N attempts | three_blue_alive% (miss) | three_blue_dead% (hit) | Hit rate |');
  lines.push('|---|---|---|---|---|');
  const targetSorted = [...targetSeatStats.entries()].sort((a, b) => a[0] - b[0]);
  for (const [seat, c] of targetSorted) {
    const total = c.three_blue_alive + c.three_blue_dead;
    const aliveP = pctNum(c.three_blue_alive, total);
    const deadP = pctNum(c.three_blue_dead, total);
    const hitRate = pctNum(c.three_blue_dead, total);
    lines.push(`| ${seat} | ${total} | ${aliveP.toFixed(2)} | ${deadP.toFixed(2)} | ${hitRate.toFixed(2)}% |`);
  }
  lines.push('');

  // ---- §3 Assassin seat × outcome ----
  lines.push('## 3. Assassin seat × 3 outcome (attempts only)');
  lines.push('');
  lines.push('| Assassin seat | N attempts | miss% | hit% |');
  lines.push('|---|---|---|---|');
  const asSorted = [...assassinSeatStats.entries()].sort((a, b) => a[0] - b[0]);
  for (const [seat, c] of asSorted) {
    const total = c.three_blue_alive + c.three_blue_dead;
    const aliveP = pctNum(c.three_blue_alive, total);
    const deadP = pctNum(c.three_blue_dead, total);
    lines.push(`| ${seat} | ${total} | ${aliveP.toFixed(2)} | ${deadP.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §4 Target relative position ----
  lines.push('## 4. Target relative seat (順時針 from assassin) × 3 outcome');
  lines.push('');
  lines.push('| Δseat (clockwise) | N | miss% | hit% |');
  lines.push('|---|---|---|---|');
  const trSorted = [...targetRelativeStats.entries()].sort((a, b) => a[0] - b[0]);
  for (const [rel, c] of trSorted) {
    const total = c.three_blue_alive + c.three_blue_dead;
    const aliveP = pctNum(c.three_blue_alive, total);
    const deadP = pctNum(c.three_blue_dead, total);
    lines.push(`| +${rel} | ${total} | ${aliveP.toFixed(2)} | ${deadP.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §5 Leader tier ----
  lines.push('## 5. Target leader tier (lead count vs others in game) × 3 outcome');
  lines.push('');
  lines.push('| Tier | N | miss% | hit% | comment |');
  lines.push('|---|---|---|---|---|');
  for (const tier of ['top_leader', 'mid_leader', 'low_leader', 'unknown']) {
    const c = targetLeadTierStats.get(tier);
    if (!c) continue;
    const total = c.three_blue_alive + c.three_blue_dead;
    const aliveP = pctNum(c.three_blue_alive, total);
    const deadP = pctNum(c.three_blue_dead, total);
    let comment = '';
    if (tier === 'top_leader') comment = '隊長次數最多 1/3';
    else if (tier === 'mid_leader') comment = '中間 1/3';
    else if (tier === 'low_leader') comment = '隊長次數最少 1/3';
    lines.push(`| ${tier} | ${total} | ${aliveP.toFixed(2)} | ${deadP.toFixed(2)} | ${comment} |`);
  }
  lines.push('');

  // ---- §6 Mission tier ----
  lines.push('## 6. Target mission tier (passed missions on team) × 3 outcome');
  lines.push('');
  lines.push('| Tier | N | miss% | hit% | comment |');
  lines.push('|---|---|---|---|---|');
  for (const tier of ['top_miss', 'mid_miss', 'low_miss', 'unknown']) {
    const c = targetMissionTierStats.get(tier);
    if (!c) continue;
    const total = c.three_blue_alive + c.three_blue_dead;
    const aliveP = pctNum(c.three_blue_alive, total);
    const deadP = pctNum(c.three_blue_dead, total);
    let comment = '';
    if (tier === 'top_miss') comment = '上隊最多 1/3';
    else if (tier === 'mid_miss') comment = '中間 1/3';
    else if (tier === 'low_miss') comment = '上隊最少 1/3';
    lines.push(`| ${tier} | ${total} | ${aliveP.toFixed(2)} | ${deadP.toFixed(2)} | ${comment} |`);
  }
  lines.push('');

  // ---- §7 Target role × outcome ----
  lines.push('## 7. Target role × 3 outcome (sanity: dead ≡ merlin)');
  lines.push('');
  lines.push('| Target role | N | miss% | hit% |');
  lines.push('|---|---|---|---|');
  for (const role of ALL_TRACKED_ROLES) {
    const c = targetRoleByOutcome.get(role);
    if (!c) continue;
    const total = c.three_blue_alive + c.three_blue_dead;
    if (total === 0) continue;
    const aliveP = pctNum(c.three_blue_alive, total);
    const deadP = pctNum(c.three_blue_dead, total);
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${total} | ${aliveP.toFixed(2)} | ${deadP.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §8 Heatmap (top 30) ----
  lines.push('## 8. 10p Assassin × Target seat heatmap (top 30 by N)');
  lines.push('');
  lines.push('| A→T | N | miss% | hit% |');
  lines.push('|---|---|---|---|');
  const heatSorted = [...heatmapStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  for (const [k, c] of heatSorted) {
    const total = c.three_blue_alive + c.three_blue_dead;
    const aliveP = pctNum(c.three_blue_alive, total);
    const deadP = pctNum(c.three_blue_dead, total);
    lines.push(`| ${k} | ${total} | ${aliveP.toFixed(2)} | ${deadP.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §9 Signed EV ----
  lines.push('## 9. Signed EV (per Tier, evil-camp 視角)');
  lines.push('');
  lines.push('Evil camp 在 attempt 階段, EV = P(hit) - 0.5 (對 50/50 baseline 勝率).');
  lines.push('');
  lines.push('| Cell | N | Hit rate | EV (vs 50/50) | Comment |');
  lines.push('|---|---|---|---|---|');
  const overall_hit = pctNum(three_blue_dead_attempts, totalAttempts);
  lines.push(`| **Overall (baseline)** | ${totalAttempts} | ${overall_hit.toFixed(2)}% | ${(overall_hit - 50).toFixed(2)}pp | 全 attempts |`);
  for (const tier of ['top_leader', 'mid_leader', 'low_leader']) {
    const c = targetLeadTierStats.get(tier);
    if (!c) continue;
    const total = c.three_blue_alive + c.three_blue_dead;
    const hitR = pctNum(c.three_blue_dead, total);
    lines.push(`| Lead-${tier} | ${total} | ${hitR.toFixed(2)}% | ${(hitR - 50).toFixed(2)}pp | leader tier 命中率 vs 50/50 |`);
  }
  for (const tier of ['top_miss', 'mid_miss', 'low_miss']) {
    const c = targetMissionTierStats.get(tier);
    if (!c) continue;
    const total = c.three_blue_alive + c.three_blue_dead;
    const hitR = pctNum(c.three_blue_dead, total);
    lines.push(`| Miss-${tier} | ${total} | ${hitR.toFixed(2)}% | ${(hitR - 50).toFixed(2)}pp | mission tier 命中率 vs 50/50 |`);
  }
  lines.push('');

  // ---- §10 結論 + AI hook ----
  lines.push('## 10. 結論 + AI hook 建議');
  lines.push('');
  lines.push('### 10.1 主要 finding');
  lines.push('');
  // pick top 3 cells with largest signed EV in mission_tier
  lines.push('比較 leader/mission tier hit rate, 若高 tier 顯著 +EV → 玩家偏好刺隊長/任務多座位.');
  lines.push('');
  lines.push('### 10.2 AI prior 應用');
  lines.push('');
  lines.push('```typescript');
  lines.push('// Prior AssassinTargetSeat_3outcome');
  lines.push('// P(hit | targetTier_lead, targetTier_mission, relativeSeat)');
  lines.push('// 用法: AI 模仿真人玩家刺殺座位選擇模式, 提升 hit rate.');
  lines.push('export const ASSASSIN_TARGET_SEAT_3OUTCOME_PRIOR_2146 = {');
  lines.push('  byLeaderTier: {');
  for (const tier of ['top_leader', 'mid_leader', 'low_leader', 'unknown']) {
    const c = targetLeadTierStats.get(tier);
    if (!c) continue;
    const total = c.three_blue_alive + c.three_blue_dead;
    const hit = c.three_blue_dead;
    lines.push(`    ${tier}: { attempts: ${total}, hits: ${hit}, hitRate: ${total > 0 ? (hit / total).toFixed(4) : 'null'} },`);
  }
  lines.push('  },');
  lines.push('  byMissionTier: {');
  for (const tier of ['top_miss', 'mid_miss', 'low_miss', 'unknown']) {
    const c = targetMissionTierStats.get(tier);
    if (!c) continue;
    const total = c.three_blue_alive + c.three_blue_dead;
    const hit = c.three_blue_dead;
    lines.push(`    ${tier}: { attempts: ${total}, hits: ${hit}, hitRate: ${total > 0 ? (hit / total).toFixed(4) : 'null'} },`);
  }
  lines.push('  },');
  lines.push('  byRelativeSeat: {');
  for (const [rel, c] of trSorted) {
    const total = c.three_blue_alive + c.three_blue_dead;
    const hit = c.three_blue_dead;
    lines.push(`    "+${rel}": { attempts: ${total}, hits: ${hit}, hitRate: ${total > 0 ? (hit / total).toFixed(4) : 'null'} },`);
  }
  lines.push('  },');
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('## 11. Limitations');
  lines.push('');
  lines.push('- 三紅局無 attempt → §2-§9 sample = 1130 (alive+dead).');
  lines.push('- Sheets 無對話資料, leader tier 用 leader 次數代理「對話多」.');
  lines.push('- mission tier 只算過了的 mission 上隊次數 (passed=true).');
  lines.push('- 10p 為主, 5-9p 樣本小.');
  lines.push('');

  lines.push('## 12. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 不通知 Edward');
  lines.push('- [x] 不 commit');
  lines.push('- [x] 3-outcome split');
  lines.push('');

  lines.push(`_Generated by ${SCRIPT_PATH}; loop ${LOOP_ITER}; ${dur}s runtime._`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
