/**
 * Loop 125 — 雙拇指交集 (派西 vs 梅林) × 3 outcome.
 *
 * Edward 2026-04-25 v7 batch1 — re-cut on real games_v2 (read-only).
 *   - 派西看到 (梅 + 莫甘娜) candidates
 *   - 梅林看到 (紅方 - 莫德) = (刺 + 莫甘娜 + 奧伯倫)
 *   - 雙拇指交集 = {梅, 娜} ∩ {刺, 娜, 奧} = {莫甘娜}
 *   - 假說：雙拇指交集座號 = 莫甘娜真身（派西看 + 梅林看）
 *   - 驗證：在實際 game 中，從派西+梅林雙視角同時被「拇指化」的座號，是不是 100% 莫甘娜?
 *   - 該座號是否可從外部 anomaly votes 預測 (反推) → 對應 outcome 影響
 *
 * Output: features_study_dual_thumb_intersection_3outcome_loop125.md
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_dual_thumb_intersection_3outcome_loop125.ts
 */
import * as fs from 'fs';
import {
  Outcome3,
  OUTCOME3_LABELS,
  OUTCOME3_ORDER,
  RoleLabel,
  ROLE_ZH,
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

const LOOP_ITER = 125;
const FEATURE = 'dual_thumb_intersection_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_dual_thumb_intersection_3outcome_loop125.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_loop${LOOP_ITER}.md`;

interface OCounts {
  total: number;
  three_red: number;
  three_blue_alive: number;
  three_blue_dead: number;
}

function newOC(): OCounts {
  return { total: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
}

function bumpOC(c: OCounts, o: Outcome3): void {
  c.total++;
  c[o]++;
}

interface ThumbStats {
  votes: number;
  approve: number;
  reject: number;
  onTeam: number;
  offTeam: number;
  onTeamReject: number; // 內黑
  offTeamApprove: number; // 外白
}

function newTS(): ThumbStats {
  return { votes: 0, approve: 0, reject: 0, onTeam: 0, offTeam: 0, onTeamReject: 0, offTeamApprove: 0 };
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  // Mapping verification: the intersection of {percival sees} and {merlin sees}
  // 假說 = morgana (在所有 setup 中)
  // 不過：派西看到的「拇指」實際是「梅+娜」（理論派西不知是誰）
  // 梅林看到的「拇指」是「紅方除莫德」(刺+娜+奧)
  // 在標準 game roles 下，交集 = {莫甘娜}
  // 驗證：在實際 setup 中，sample game 是否所有都符合
  const intersectionRoleDistribution: Map<RoleLabel, number> = new Map();
  // 派西看到單獨拇指（不在交集）= {梅林}
  // 梅林看到單獨拇指（不在交集）= {刺, 奧}
  const percivalOnlyDistribution: Map<RoleLabel, number> = new Map();
  const merlinOnlyDistribution: Map<RoleLabel, number> = new Map();

  // Outcome distribution conditional on setup having all 4: percival, merlin, morgana, +red
  let bothPercAndMerlinGames = 0;
  // Verify: setup has both → intersection size = 1 (morgana only)?
  let intersectionSize1 = 0;
  let intersectionSizeOther = 0;

  // For games with both percival+merlin, track per-game outcome
  const dualSetupOutcome: OCounts = newOC();
  // Anomaly stats for the morgana-intersection seat per outcome
  // i.e. seats which BOTH percival and merlin see thumb, and check anomaly votes
  type Aggregator = Record<Outcome3, Record<number, ThumbStats>>;
  const intersectionAnomaly: Aggregator = {} as Aggregator;
  const percivalOnlyAnomaly: Aggregator = {} as Aggregator;
  const merlinOnlyAnomaly: Aggregator = {} as Aggregator;
  for (const o of OUTCOME3_ORDER) {
    intersectionAnomaly[o] = {};
    percivalOnlyAnomaly[o] = {};
    merlinOnlyAnomaly[o] = {};
    for (let r = 1; r <= 5; r++) {
      intersectionAnomaly[o][r] = newTS();
      percivalOnlyAnomaly[o][r] = newTS();
      merlinOnlyAnomaly[o][r] = newTS();
    }
  }

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    const roles = g.finalResult.roles;
    const hasPercival = roles.percival !== undefined;
    const hasMerlin = roles.merlin !== undefined;
    if (!hasPercival || !hasMerlin) continue;
    bothPercAndMerlinGames++;
    bumpOC(dualSetupOutcome, o);

    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    for (let s = 1; s <= 10; s++) {
      const pid = g.playerSeats[s - 1];
      if (!pid) continue;
      seatRole[s] = deriveRoleLabel(s, roles, playerCount);
    }

    // 派西看到的拇指座號 = (梅, 娜)
    const percSet = new Set<number>();
    if (roles.merlin !== undefined) percSet.add(roles.merlin);
    if (roles.morgana !== undefined) percSet.add(roles.morgana);
    // 梅林看到的拇指座號 = (刺, 娜, 奧)
    const merlinSet = new Set<number>();
    if (roles.assassin !== undefined) merlinSet.add(roles.assassin);
    if (roles.morgana !== undefined) merlinSet.add(roles.morgana);
    if (roles.oberon !== undefined) merlinSet.add(roles.oberon);

    // 交集
    const intersection = new Set<number>();
    for (const s of percSet) if (merlinSet.has(s)) intersection.add(s);

    // 紀錄交集 size
    if (intersection.size === 1) intersectionSize1++;
    else intersectionSizeOther++;

    // 交集座號 → 真實角色 distribution
    for (const s of intersection) {
      const r = seatRole[s] ?? 'unknown';
      intersectionRoleDistribution.set(r, (intersectionRoleDistribution.get(r) ?? 0) + 1);
    }

    // 派西單看（不在交集）= {梅}
    for (const s of percSet) {
      if (intersection.has(s)) continue;
      const r = seatRole[s] ?? 'unknown';
      percivalOnlyDistribution.set(r, (percivalOnlyDistribution.get(r) ?? 0) + 1);
    }

    // 梅林單看（不在交集）= {刺, 奧}
    for (const s of merlinSet) {
      if (intersection.has(s)) continue;
      const r = seatRole[s] ?? 'unknown';
      merlinOnlyDistribution.set(r, (merlinOnlyDistribution.get(r) ?? 0) + 1);
    }

    // anomaly votes — track seats in 3 categories
    if (!g.missions) continue;
    for (const m of g.missions) {
      if (!m.votes) continue;
      const round = m.round;
      if (round < 1 || round > 5) continue;
      const teamSet = new Set<number>(m.teamSeats);

      const tally = (seat: number, agg: Aggregator): void => {
        const v = m.votes![seat - 1];
        if (v !== 'approve' && v !== 'reject') return;
        const slot = agg[o][round];
        slot.votes++;
        if (v === 'approve') slot.approve++; else slot.reject++;
        const onTeam = teamSet.has(seat);
        if (onTeam) {
          slot.onTeam++;
          if (v === 'reject') slot.onTeamReject++;
        } else {
          slot.offTeam++;
          if (v === 'approve') slot.offTeamApprove++;
        }
      };

      for (const s of intersection) tally(s, intersectionAnomaly);
      for (const s of percSet) {
        if (intersection.has(s)) continue;
        tally(s, percivalOnlyAnomaly);
      }
      for (const s of merlinSet) {
        if (intersection.has(s)) continue;
        tally(s, merlinOnlyAnomaly);
      }
    }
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
  lines.push(`# Feature Study — 雙拇指交集 (派西 vs 梅林) × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 v7 batch1 directive');
  lines.push('');
  lines.push('派西看到拇指 = {梅林, 莫甘娜}');
  lines.push('梅林看到拇指 = {刺客, 莫甘娜, 奧伯倫}');
  lines.push('');
  lines.push('交集 = {莫甘娜} （理論預期 100% 命中率）');
  lines.push('派西單看（不在交集）= {梅林}');
  lines.push('梅林單看（不在交集）= {刺, 奧}');
  lines.push('');
  lines.push('問題：');
  lines.push('1. 雙拇指交集座號的真實角色 distribution → 是 100% 莫甘娜?');
  lines.push('2. 派西+梅林二手都活著的 game (= dual setup)，3-outcome 分布?');
  lines.push('3. 在交集座號（理論=莫甘娜）的 anomaly votes pattern → 對應 outcome?');
  lines.push('4. 派西單看 (梅林)、梅林單看 (刺/奧) 的異常票 vs 交集 (莫甘娜) — 哪個最早出現訊號?');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 派西+梅林雙 setup game: ${bothPercAndMerlinGames}`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');
  lines.push('| Outcome | N (全體) | % | N (雙 setup) | %  |');
  lines.push('|---|---|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${outcomeCounts[o]} | ${pct(outcomeCounts[o], outcomeCounts.total)}% | ${dualSetupOutcome[o]} | ${pct(dualSetupOutcome[o], dualSetupOutcome.total)}% |`);
  }
  lines.push(`| **Total** | **${outcomeCounts.total}** | 100% | **${dualSetupOutcome.total}** | 100% |`);
  lines.push('');

  // Section 2: intersection verification
  lines.push('## 2. 交集驗證 — 假說「交集 = 莫甘娜」是否成立?');
  lines.push('');
  lines.push(`雙 setup game: ${bothPercAndMerlinGames}`);
  lines.push(`- 交集大小 = 1: ${intersectionSize1} (${pct(intersectionSize1, bothPercAndMerlinGames)}%)`);
  lines.push(`- 交集大小 ≠ 1: ${intersectionSizeOther} (${pct(intersectionSizeOther, bothPercAndMerlinGames)}%)`);
  lines.push('');
  lines.push('### 2.1 交集座號真實角色 distribution');
  lines.push('');
  lines.push('| 角色 | N | % |');
  lines.push('|---|---|---|');
  const totalInter = [...intersectionRoleDistribution.values()].reduce((a, b) => a + b, 0);
  const sortedInter = [...intersectionRoleDistribution.entries()].sort((a, b) => b[1] - a[1]);
  for (const [role, n] of sortedInter) {
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${n} | ${pct(n, totalInter)}% |`);
  }
  lines.push('');
  if (sortedInter.length > 0 && sortedInter[0][0] === 'morgana') {
    lines.push(`> ✓ 交集首位 = ${ROLE_ZH.morgana} morgana ${pct(sortedInter[0][1], totalInter)}% — 假說成立`);
  }
  lines.push('');

  lines.push('### 2.2 派西單看（不在交集）真實角色 distribution');
  lines.push('');
  lines.push('| 角色 | N | % |');
  lines.push('|---|---|---|');
  const totalPercOnly = [...percivalOnlyDistribution.values()].reduce((a, b) => a + b, 0);
  const sortedPercOnly = [...percivalOnlyDistribution.entries()].sort((a, b) => b[1] - a[1]);
  for (const [role, n] of sortedPercOnly) {
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${n} | ${pct(n, totalPercOnly)}% |`);
  }
  lines.push('');
  if (sortedPercOnly.length > 0 && sortedPercOnly[0][0] === 'merlin') {
    lines.push(`> ✓ 派西單看首位 = ${ROLE_ZH.merlin} merlin (真梅) ${pct(sortedPercOnly[0][1], totalPercOnly)}%`);
  }
  lines.push('');

  lines.push('### 2.3 梅林單看（不在交集）真實角色 distribution');
  lines.push('');
  lines.push('| 角色 | N | % |');
  lines.push('|---|---|---|');
  const totalMerlinOnly = [...merlinOnlyDistribution.values()].reduce((a, b) => a + b, 0);
  const sortedMerlinOnly = [...merlinOnlyDistribution.entries()].sort((a, b) => b[1] - a[1]);
  for (const [role, n] of sortedMerlinOnly) {
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${n} | ${pct(n, totalMerlinOnly)}% |`);
  }
  lines.push('');

  // Section 3: 交集座號 (= 莫甘娜) anomaly votes per outcome × round
  lines.push('## 3. 交集座號 (莫甘娜) 異常票 × 3 outcome');
  lines.push('');
  lines.push('### 3.1 內黑率 (on-team reject %)');
  lines.push('');
  lines.push('| Round | 三紅 N | 三紅% | 三藍活 N | 三藍活% | 三藍死 N | 三藍死% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = intersectionAnomaly.three_red[r];
    const tba = intersectionAnomaly.three_blue_alive[r];
    const tbd = intersectionAnomaly.three_blue_dead[r];
    lines.push(`| R${r} | ${tr.onTeam} | ${pct(tr.onTeamReject, tr.onTeam)} | ${tba.onTeam} | ${pct(tba.onTeamReject, tba.onTeam)} | ${tbd.onTeam} | ${pct(tbd.onTeamReject, tbd.onTeam)} |`);
  }
  lines.push('');

  lines.push('### 3.2 外白率 (off-team approve %)');
  lines.push('');
  lines.push('| Round | 三紅 N | 三紅% | 三藍活 N | 三藍活% | 三藍死 N | 三藍死% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = intersectionAnomaly.three_red[r];
    const tba = intersectionAnomaly.three_blue_alive[r];
    const tbd = intersectionAnomaly.three_blue_dead[r];
    lines.push(`| R${r} | ${tr.offTeam} | ${pct(tr.offTeamApprove, tr.offTeam)} | ${tba.offTeam} | ${pct(tba.offTeamApprove, tba.offTeam)} | ${tbd.offTeam} | ${pct(tbd.offTeamApprove, tbd.offTeam)} |`);
  }
  lines.push('');

  // Section 4: 派西單看 (= 梅林) anomaly
  lines.push('## 4. 派西單看 (梅林) 異常票 × 3 outcome');
  lines.push('');
  lines.push('### 4.1 內黑率 (on-team reject %)');
  lines.push('');
  lines.push('| Round | 三紅 N | 三紅% | 三藍活 N | 三藍活% | 三藍死 N | 三藍死% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = percivalOnlyAnomaly.three_red[r];
    const tba = percivalOnlyAnomaly.three_blue_alive[r];
    const tbd = percivalOnlyAnomaly.three_blue_dead[r];
    lines.push(`| R${r} | ${tr.onTeam} | ${pct(tr.onTeamReject, tr.onTeam)} | ${tba.onTeam} | ${pct(tba.onTeamReject, tba.onTeam)} | ${tbd.onTeam} | ${pct(tbd.onTeamReject, tbd.onTeam)} |`);
  }
  lines.push('');

  lines.push('### 4.2 外白率 (off-team approve %)');
  lines.push('');
  lines.push('| Round | 三紅 N | 三紅% | 三藍活 N | 三藍活% | 三藍死 N | 三藍死% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = percivalOnlyAnomaly.three_red[r];
    const tba = percivalOnlyAnomaly.three_blue_alive[r];
    const tbd = percivalOnlyAnomaly.three_blue_dead[r];
    lines.push(`| R${r} | ${tr.offTeam} | ${pct(tr.offTeamApprove, tr.offTeam)} | ${tba.offTeam} | ${pct(tba.offTeamApprove, tba.offTeam)} | ${tbd.offTeam} | ${pct(tbd.offTeamApprove, tbd.offTeam)} |`);
  }
  lines.push('');

  // Section 5: 梅林單看 (= 刺/奧) anomaly
  lines.push('## 5. 梅林單看 (刺/奧) 異常票 × 3 outcome');
  lines.push('');
  lines.push('### 5.1 內黑率 (on-team reject %)');
  lines.push('');
  lines.push('| Round | 三紅 N | 三紅% | 三藍活 N | 三藍活% | 三藍死 N | 三藍死% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = merlinOnlyAnomaly.three_red[r];
    const tba = merlinOnlyAnomaly.three_blue_alive[r];
    const tbd = merlinOnlyAnomaly.three_blue_dead[r];
    lines.push(`| R${r} | ${tr.onTeam} | ${pct(tr.onTeamReject, tr.onTeam)} | ${tba.onTeam} | ${pct(tba.onTeamReject, tba.onTeam)} | ${tbd.onTeam} | ${pct(tbd.onTeamReject, tbd.onTeam)} |`);
  }
  lines.push('');

  lines.push('### 5.2 外白率 (off-team approve %)');
  lines.push('');
  lines.push('| Round | 三紅 N | 三紅% | 三藍活 N | 三藍活% | 三藍死 N | 三藍死% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = merlinOnlyAnomaly.three_red[r];
    const tba = merlinOnlyAnomaly.three_blue_alive[r];
    const tbd = merlinOnlyAnomaly.three_blue_dead[r];
    lines.push(`| R${r} | ${tr.offTeam} | ${pct(tr.offTeamApprove, tr.offTeam)} | ${tba.offTeam} | ${pct(tba.offTeamApprove, tba.offTeam)} | ${tbd.offTeam} | ${pct(tbd.offTeamApprove, tbd.offTeam)} |`);
  }
  lines.push('');

  // Section 6: 三類對比
  lines.push('## 6. 三類拇指對比 — 交集 (莫甘娜) vs 派西單看 (梅) vs 梅林單看 (刺/奧)');
  lines.push('');
  lines.push('### 6.1 三紅局 — 三類外白率對比');
  lines.push('');
  lines.push('| Round | 交集(娜)外白% | 派西單看(梅)外白% | 梅林單看(刺/奧)外白% | 交-梅 Δ | 刺/奧-梅 Δ |');
  lines.push('|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const i = pctNum(intersectionAnomaly.three_red[r].offTeamApprove, intersectionAnomaly.three_red[r].offTeam);
    const p = pctNum(percivalOnlyAnomaly.three_red[r].offTeamApprove, percivalOnlyAnomaly.three_red[r].offTeam);
    const m = pctNum(merlinOnlyAnomaly.three_red[r].offTeamApprove, merlinOnlyAnomaly.three_red[r].offTeam);
    lines.push(`| R${r} | ${i.toFixed(2)} | ${p.toFixed(2)} | ${m.toFixed(2)} | ${(i - p).toFixed(2)} | ${(m - p).toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 6.2 三藍活局 — 三類外白率對比');
  lines.push('');
  lines.push('| Round | 交集(娜)外白% | 派西單看(梅)外白% | 梅林單看(刺/奧)外白% | 交-梅 Δ | 刺/奧-梅 Δ |');
  lines.push('|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const i = pctNum(intersectionAnomaly.three_blue_alive[r].offTeamApprove, intersectionAnomaly.three_blue_alive[r].offTeam);
    const p = pctNum(percivalOnlyAnomaly.three_blue_alive[r].offTeamApprove, percivalOnlyAnomaly.three_blue_alive[r].offTeam);
    const m = pctNum(merlinOnlyAnomaly.three_blue_alive[r].offTeamApprove, merlinOnlyAnomaly.three_blue_alive[r].offTeam);
    lines.push(`| R${r} | ${i.toFixed(2)} | ${p.toFixed(2)} | ${m.toFixed(2)} | ${(i - p).toFixed(2)} | ${(m - p).toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 6.3 三藍死局 — 三類外白率對比');
  lines.push('');
  lines.push('| Round | 交集(娜)外白% | 派西單看(梅)外白% | 梅林單看(刺/奧)外白% | 交-梅 Δ | 刺/奧-梅 Δ |');
  lines.push('|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const i = pctNum(intersectionAnomaly.three_blue_dead[r].offTeamApprove, intersectionAnomaly.three_blue_dead[r].offTeam);
    const p = pctNum(percivalOnlyAnomaly.three_blue_dead[r].offTeamApprove, percivalOnlyAnomaly.three_blue_dead[r].offTeam);
    const m = pctNum(merlinOnlyAnomaly.three_blue_dead[r].offTeamApprove, merlinOnlyAnomaly.three_blue_dead[r].offTeam);
    lines.push(`| R${r} | ${i.toFixed(2)} | ${p.toFixed(2)} | ${m.toFixed(2)} | ${(i - p).toFixed(2)} | ${(m - p).toFixed(2)} |`);
  }
  lines.push('');

  // Section 7: 內黑對比
  lines.push('### 6.4 內黑率對比 (三類 × 3 outcome)');
  lines.push('');
  lines.push('| Outcome | Round | 交集(娜)內黑% | 派西單看(梅)內黑% | 梅林單看(刺/奧)內黑% |');
  lines.push('|---|---|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    for (let r = 1; r <= 5; r++) {
      const i = pctNum(intersectionAnomaly[o][r].onTeamReject, intersectionAnomaly[o][r].onTeam);
      const p = pctNum(percivalOnlyAnomaly[o][r].onTeamReject, percivalOnlyAnomaly[o][r].onTeam);
      const m = pctNum(merlinOnlyAnomaly[o][r].onTeamReject, merlinOnlyAnomaly[o][r].onTeam);
      lines.push(`| ${OUTCOME3_LABELS[o]} | R${r} | ${i.toFixed(2)} | ${p.toFixed(2)} | ${m.toFixed(2)} |`);
    }
  }
  lines.push('');

  // Section 8: insights
  lines.push('## 7. 關鍵 insights');
  lines.push('');
  lines.push('### 7.1 交集驗證 — 假說成立?');
  if (sortedInter.length > 0 && sortedInter[0][0] === 'morgana') {
    const morganaPct = pct(sortedInter[0][1], totalInter);
    lines.push(`✓ 交集 = 莫甘娜 ${morganaPct}% (剩餘為 setup 變異 / unknown)`);
  } else {
    lines.push(`✗ 交集首位 ≠ 莫甘娜 — 反假說`);
  }
  lines.push('');

  lines.push('### 7.2 雙 setup 對 outcome 的影響');
  lines.push('');
  const dualRedPct = pctNum(dualSetupOutcome.three_red, dualSetupOutcome.total);
  const dualBaPct = pctNum(dualSetupOutcome.three_blue_alive, dualSetupOutcome.total);
  const dualBdPct = pctNum(dualSetupOutcome.three_blue_dead, dualSetupOutcome.total);
  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  const baseBaPct = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  const baseBdPct = pctNum(outcomeCounts.three_blue_dead, outcomeCounts.total);
  lines.push(`派西+梅林雙 setup vs baseline:`);
  lines.push(`- 三紅: dual=${dualRedPct.toFixed(2)}% vs base=${baseRedPct.toFixed(2)}% Δ${(dualRedPct - baseRedPct).toFixed(2)}`);
  lines.push(`- 三藍活: dual=${dualBaPct.toFixed(2)}% vs base=${baseBaPct.toFixed(2)}% Δ${(dualBaPct - baseBaPct).toFixed(2)}`);
  lines.push(`- 三藍死: dual=${dualBdPct.toFixed(2)}% vs base=${baseBdPct.toFixed(2)}% Δ${(dualBdPct - baseBdPct).toFixed(2)}`);
  lines.push('');

  lines.push('### 7.3 莫甘娜在交集座號是否最容易暴露?');
  lines.push('若 交集(娜)外白率 > 派西單看(梅)外白率（在三紅局），即莫甘娜外白特徵 > 真梅 → 派西可從這推 morgana');
  lines.push('');

  lines.push('## 8. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorDualThumbIntersection_3outcome:');
  lines.push('// 派西+梅林雙視角同時被「拇指化」的座號 → P(morgana) ≈ 100%');
  lines.push('// AI 是派西 → 若可推「梅林某座位看到的拇指 - 派西看到的拇指 = 刺/奧」→ 反推 morgana');
  lines.push('// 但因為派西不知梅林視角 → 須從 anomaly votes 反推');
  lines.push('// PriorIntersectionAnomalyVote: P(seat=morgana | offTeamApprove rate, round)');
  lines.push('```');
  lines.push('');

  lines.push('## 9. Limitations');
  lines.push('');
  lines.push('- 雙 setup game 限制樣本到 percival+merlin 都存在的 game (典型 7-10p)');
  lines.push('- deriveRoleLabel 5-9p loyal 推斷不可靠；但 percival/merlin/morgana 由 role index 直接判定');
  lines.push('- 三藍死樣本進一步縮小到雙 setup → cell 級可能稀疏');
  lines.push('- 派西單看「梅林」永遠只 1 座，梅林單看「刺/奧」可能 1-2 座（取決於是否有奧伯倫）');
  lines.push('');

  lines.push('## 10. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 3-outcome 拆分對齊 Edward v7 batch1 directive');
  lines.push('- [x] 不通知 Edward / 不 commit');
  lines.push('');

  lines.push(`_Generated by ${SCRIPT_PATH}; loop ${LOOP_ITER}; ${dur}s runtime._`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
