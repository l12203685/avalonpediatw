/**
 * Loop 130 — 玩家在自己角色下的 mission send pattern × 3-outcome.
 *
 * Edward 2026-04-25 v7 batch2 — re-cut on real games_v2 (read-only).
 *
 * 核心問題：
 *   - 同一玩家 (跨 N>=10 場), 看他在不同角色下的 mission play 模式
 *   - mission play metric:
 *     - role baseline: 該角色全 player 的 fail rate
 *     - player baseline: 該玩家全 role 的 fail / success / mission 率
 *     - mod-from-baseline = (該玩家 in role) - (該角色 baseline) — 真信號
 *
 *   假說：
 *     - 玩家有自己 baseline (高 approve / 多 mission lift / 多 reject)
 *     - 不同角色下的 deviation 才是真 strategy signal
 *
 * Output: features_study_player_role_mission_pattern_3outcome_loop130.md
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_player_role_mission_pattern_3outcome_loop130.ts
 */
import * as fs from 'fs';
import {
  Outcome3,
  OUTCOME3_LABELS,
  OUTCOME3_ORDER,
  RoleLabel,
  ALL_TRACKED_ROLES,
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

const LOOP_ITER = 130;
const FEATURE = 'player_role_mission_pattern_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_player_role_mission_pattern_3outcome_loop${LOOP_ITER}.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_loop${LOOP_ITER}.md`;

const MIN_GAMES_PER_PLAYER = 10;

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

interface PlayerRoleStats {
  // mission stats
  missionsOnTeam: OCounts;     // 上隊次數
  missionsPassed: OCounts;     // 上隊且 mission 通過
  missionsFailed: OCounts;     // 上隊且 mission fail (該玩家上的局)

  // vote stats
  voteApprove: OCounts;
  voteReject: OCounts;

  // games appeared
  games: OCounts;
}

function newPRS(): PlayerRoleStats {
  return {
    missionsOnTeam: newOC(),
    missionsPassed: newOC(),
    missionsFailed: newOC(),
    voteApprove: newOC(),
    voteReject: newOC(),
    games: newOC(),
  };
}

interface RoleAggBaseline {
  totalLifts: number;
  totalFailMissions: number;
  totalPassMissions: number;
  totalApproves: number;
  totalRejects: number;
}

function newRAB(): RoleAggBaseline {
  return {
    totalLifts: 0, totalFailMissions: 0, totalPassMissions: 0,
    totalApproves: 0, totalRejects: 0,
  };
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  // playerId → roleLabel → PlayerRoleStats
  const playerRole: Map<string, Map<RoleLabel, PlayerRoleStats>> = new Map();

  // playerId → total games
  const playerGames: Map<string, number> = new Map();

  // role aggregate baseline
  const roleBaseline: Record<RoleLabel, RoleAggBaseline> = {} as Record<RoleLabel, RoleAggBaseline>;
  for (const r of ALL_TRACKED_ROLES) roleBaseline[r] = newRAB();

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    if (!g.missions || g.missions.length === 0) continue;

    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    for (let s = 1; s <= 10; s++) {
      const pid = g.playerSeats[s - 1];
      if (!pid) continue;
      const r = deriveRoleLabel(s, roles, playerCount);
      seatRole[s] = r;
    }

    // tag each player in this game
    const playersInGame = new Set<string>();
    for (let s = 1; s <= 10; s++) {
      const pid = g.playerSeats[s - 1];
      if (!pid) continue;
      const r = seatRole[s];
      if (!r || r === 'unknown') continue;
      playersInGame.add(pid);

      // bump games for this (player, role)
      let prMap = playerRole.get(pid);
      if (!prMap) { prMap = new Map(); playerRole.set(pid, prMap); }
      let prs = prMap.get(r);
      if (!prs) { prs = newPRS(); prMap.set(r, prs); }
      bumpOC(prs.games, o);
    }

    for (const pid of playersInGame) {
      playerGames.set(pid, (playerGames.get(pid) ?? 0) + 1);
    }

    for (const m of g.missions) {
      // votes
      const votes = m.votes;
      if (votes && votes.length > 0) {
        for (let i = 0; i < votes.length; i++) {
          const seat = i + 1;
          const pid = g.playerSeats[seat - 1];
          if (!pid) continue;
          const r = seatRole[seat];
          if (!r || r === 'unknown') continue;
          const prMap = playerRole.get(pid);
          if (!prMap) continue;
          const prs = prMap.get(r);
          if (!prs) continue;
          if (votes[i] === 'approve') {
            bumpOC(prs.voteApprove, o);
            roleBaseline[r].totalApproves++;
          } else {
            bumpOC(prs.voteReject, o);
            roleBaseline[r].totalRejects++;
          }
        }
      }

      // mission lifts
      for (const ts of m.teamSeats) {
        const pid = g.playerSeats[ts - 1];
        if (!pid) continue;
        const r = seatRole[ts];
        if (!r || r === 'unknown') continue;
        const prMap = playerRole.get(pid);
        if (!prMap) continue;
        const prs = prMap.get(r);
        if (!prs) continue;
        bumpOC(prs.missionsOnTeam, o);
        roleBaseline[r].totalLifts++;
        if (m.passed && m.questResult) {
          if (m.questResult.success) {
            bumpOC(prs.missionsPassed, o);
            roleBaseline[r].totalPassMissions++;
          } else {
            bumpOC(prs.missionsFailed, o);
            roleBaseline[r].totalFailMissions++;
          }
        }
      }
    }
  }

  // Filter players with >= MIN_GAMES
  const eligiblePlayers: string[] = [];
  for (const [pid, n] of playerGames.entries()) {
    if (n >= MIN_GAMES_PER_PLAYER) eligiblePlayers.push(pid);
  }
  eligiblePlayers.sort((a, b) => (playerGames.get(b) ?? 0) - (playerGames.get(a) ?? 0));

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
  lines.push(`# Feature Study — 玩家 in role mission pattern × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 v7 batch2 directive');
  lines.push('');
  lines.push('每玩家 (跨 N>=10 場), 看他在不同角色下：');
  lines.push('- 上隊率 = missionsOnTeam / games_as_role (該角色多常被 leader 選上)');
  lines.push('- mission fail% = missionsFailed / missionsOnTeam (打 fail 的頻率)');
  lines.push('- approve% = approves / (approves + rejects)');
  lines.push('- mod-from-baseline = (玩家 in role) - (角色全 player 平均)');
  lines.push('');
  lines.push('問題：');
  lines.push('1. 玩家是否有 personal baseline (高 approve / 多 lift)?');
  lines.push('2. 同玩家在紅方角色 vs 藍方角色 → mission/vote 模式差?');
  lines.push('3. mod-from-baseline 是否能 predict outcome (該玩家局 outcome 偏移)?');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- Total players seen: **${playerGames.size}**`);
  lines.push(`- Eligible players (>= ${MIN_GAMES_PER_PLAYER} games): **${eligiblePlayers.length}**`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');

  // Section 2: role baseline
  lines.push('## 2. Role baseline (全 player 平均)');
  lines.push('');
  lines.push('| 角色 | total lifts | mission fail% | mission pass% | approve% |');
  lines.push('|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const rb = roleBaseline[r];
    const totalMissions = rb.totalFailMissions + rb.totalPassMissions;
    const failPct = pct(rb.totalFailMissions, totalMissions);
    const passPct = pct(rb.totalPassMissions, totalMissions);
    const totalVotes = rb.totalApproves + rb.totalRejects;
    const apPct = pct(rb.totalApproves, totalVotes);
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${rb.totalLifts} | ${failPct} | ${passPct} | ${apPct} |`);
  }
  lines.push('');

  // Section 3: top eligible players overview
  lines.push('## 3. Top eligible players');
  lines.push('');
  lines.push(`顯示前 30 位最多場次玩家 (>= ${MIN_GAMES_PER_PLAYER} games)`);
  lines.push('');
  lines.push('| Player UUID (truncated) | total games | as 梅 | as 派 | as 忠 | as 刺 | as 娜 | as 德 | as 奧 |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (const pid of eligiblePlayers.slice(0, 30)) {
    const prMap = playerRole.get(pid);
    if (!prMap) continue;
    const truncId = pid.length > 16 ? `${pid.slice(0, 8)}…${pid.slice(-4)}` : pid;
    const cells = ALL_TRACKED_ROLES.map((r) => prMap.get(r)?.games.total ?? 0);
    lines.push(`| ${truncId} | ${playerGames.get(pid)} | ${cells[0]} | ${cells[1]} | ${cells[2]} | ${cells[3]} | ${cells[4]} | ${cells[5]} | ${cells[6]} |`);
  }
  lines.push('');

  // Section 4: per role × eligible players (mission fail% and approve%)
  lines.push('## 4. Per role: mission fail% / approve% per eligible player');
  lines.push('');
  for (const r of ALL_TRACKED_ROLES) {
    const rb = roleBaseline[r];
    const totalMissions = rb.totalFailMissions + rb.totalPassMissions;
    const baseFailPct = totalMissions > 0 ? (rb.totalFailMissions / totalMissions) * 100 : 0;
    const totalVotes = rb.totalApproves + rb.totalRejects;
    const baseApPct = totalVotes > 0 ? (rb.totalApproves / totalVotes) * 100 : 0;

    lines.push(`### 4.${r} ${ROLE_ZH[r]} ${r} (baseline mission fail%=${baseFailPct.toFixed(2)} · approve%=${baseApPct.toFixed(2)})`);
    lines.push('');
    lines.push('| Player UUID | games as role | mission lifts | mission fail% | mod from baseline | approve% | mod |');
    lines.push('|---|---|---|---|---|---|---|');

    // collect (pid, prs) with games_as_role >= 5
    const playersInRole: { pid: string; prs: PlayerRoleStats }[] = [];
    for (const pid of eligiblePlayers) {
      const prs = playerRole.get(pid)?.get(r);
      if (!prs) continue;
      if (prs.games.total < 5) continue;
      playersInRole.push({ pid, prs });
    }
    playersInRole.sort((a, b) => b.prs.games.total - a.prs.games.total);

    for (const { pid, prs } of playersInRole.slice(0, 20)) {
      const truncId = pid.length > 16 ? `${pid.slice(0, 8)}…${pid.slice(-4)}` : pid;
      const playerMissions = prs.missionsFailed.total + prs.missionsPassed.total;
      const playerFailPct = playerMissions > 0 ? (prs.missionsFailed.total / playerMissions) * 100 : 0;
      const failMod = playerFailPct - baseFailPct;
      const playerVotes = prs.voteApprove.total + prs.voteReject.total;
      const playerApPct = playerVotes > 0 ? (prs.voteApprove.total / playerVotes) * 100 : 0;
      const apMod = playerApPct - baseApPct;
      lines.push(`| ${truncId} | ${prs.games.total} | ${prs.missionsOnTeam.total} | ${playerFailPct.toFixed(2)} | ${failMod >= 0 ? '+' : ''}${failMod.toFixed(2)} | ${playerApPct.toFixed(2)} | ${apMod >= 0 ? '+' : ''}${apMod.toFixed(2)} |`);
    }
    lines.push('');
  }

  // Section 5: 跨角色 fingerprint per player
  lines.push('## 5. 玩家跨角色 fingerprint (top 10 by total games)');
  lines.push('');
  lines.push('每玩家在不同角色下的 mission fail% mod (vs role baseline) 對比');
  lines.push('');
  for (const pid of eligiblePlayers.slice(0, 10)) {
    const prMap = playerRole.get(pid);
    if (!prMap) continue;
    const truncId = pid.length > 16 ? `${pid.slice(0, 8)}…${pid.slice(-4)}` : pid;
    lines.push(`### 5.${truncId} (total games = ${playerGames.get(pid)})`);
    lines.push('');
    lines.push('| 角色 | games | mission lifts | fail% | mod | approve% | mod |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const r of ALL_TRACKED_ROLES) {
      const prs = prMap.get(r);
      if (!prs || prs.games.total < 5) continue;
      const rb = roleBaseline[r];
      const totalMissions = rb.totalFailMissions + rb.totalPassMissions;
      const baseFailPct = totalMissions > 0 ? (rb.totalFailMissions / totalMissions) * 100 : 0;
      const totalVotes = rb.totalApproves + rb.totalRejects;
      const baseApPct = totalVotes > 0 ? (rb.totalApproves / totalVotes) * 100 : 0;
      const playerMissions = prs.missionsFailed.total + prs.missionsPassed.total;
      const playerFailPct = playerMissions > 0 ? (prs.missionsFailed.total / playerMissions) * 100 : 0;
      const failMod = playerFailPct - baseFailPct;
      const playerVotes = prs.voteApprove.total + prs.voteReject.total;
      const playerApPct = playerVotes > 0 ? (prs.voteApprove.total / playerVotes) * 100 : 0;
      const apMod = playerApPct - baseApPct;
      lines.push(`| ${ROLE_ZH[r]} ${r} | ${prs.games.total} | ${prs.missionsOnTeam.total} | ${playerFailPct.toFixed(2)} | ${failMod >= 0 ? '+' : ''}${failMod.toFixed(2)} | ${playerApPct.toFixed(2)} | ${apMod >= 0 ? '+' : ''}${apMod.toFixed(2)} |`);
    }
    lines.push('');
  }

  // Section 6: outcome × player (該玩家局 outcome 偏移)
  lines.push('## 6. 玩家局 outcome 偏移 (top 30 players, 任 role)');
  lines.push('');
  lines.push('| Player | total games | 三紅% | 三藍活% | 三藍死% | Δ red vs base |');
  lines.push('|---|---|---|---|---|---|');
  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  for (const pid of eligiblePlayers.slice(0, 30)) {
    const prMap = playerRole.get(pid);
    if (!prMap) continue;
    let pTr = 0, pTba = 0, pTbd = 0, pTotal = 0;
    for (const prs of prMap.values()) {
      pTr += prs.games.three_red;
      pTba += prs.games.three_blue_alive;
      pTbd += prs.games.three_blue_dead;
      pTotal += prs.games.total;
    }
    if (pTotal === 0) continue;
    const trPct = (pTr / pTotal) * 100;
    const tbaPct = (pTba / pTotal) * 100;
    const tbdPct = (pTbd / pTotal) * 100;
    const truncId = pid.length > 16 ? `${pid.slice(0, 8)}…${pid.slice(-4)}` : pid;
    lines.push(`| ${truncId} | ${pTotal} | ${trPct.toFixed(2)} | ${tbaPct.toFixed(2)} | ${tbdPct.toFixed(2)} | ${(trPct - baseRedPct >= 0 ? '+' : '')}${(trPct - baseRedPct).toFixed(2)} |`);
  }
  lines.push('');

  // Section 7: aggregate insights
  lines.push('## 7. 關鍵 insights');
  lines.push('');
  lines.push('### 7.1 玩家 baseline 多樣性 (跨角色一致 vs 不一致)');
  lines.push('');
  lines.push('「同玩家不同角色 mod 差距大」= 該玩家有 role-aware strategy');
  lines.push('「同玩家不同角色 mod 接近 0」= 該玩家照 role baseline 行事 (新手?)');
  lines.push('');
  lines.push('量化：對 top 30 玩家，計算 across-role approve% 標準差');
  lines.push('');
  lines.push('| Player | approve% std (across roles) | 解讀 |');
  lines.push('|---|---|---|');
  for (const pid of eligiblePlayers.slice(0, 30)) {
    const prMap = playerRole.get(pid);
    if (!prMap) continue;
    const apPcts: number[] = [];
    for (const r of ALL_TRACKED_ROLES) {
      const prs = prMap.get(r);
      if (!prs || prs.games.total < 5) continue;
      const playerVotes = prs.voteApprove.total + prs.voteReject.total;
      if (playerVotes < 10) continue;
      apPcts.push((prs.voteApprove.total / playerVotes) * 100);
    }
    if (apPcts.length < 2) continue;
    const mean = apPcts.reduce((a, b) => a + b, 0) / apPcts.length;
    const variance = apPcts.reduce((s, x) => s + (x - mean) ** 2, 0) / apPcts.length;
    const std = Math.sqrt(variance);
    const reading = std > 10 ? 'role-aware' : 'baseline-driven';
    const truncId = pid.length > 16 ? `${pid.slice(0, 8)}…${pid.slice(-4)}` : pid;
    lines.push(`| ${truncId} | ${std.toFixed(2)} | ${reading} |`);
  }
  lines.push('');

  // Section 8: AI prior schema
  lines.push('## 8. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorPlayerRoleMissionPattern_3outcome:');
  lines.push('// P(playerStrategy | playerId, role) = role baseline + mod_from_baseline');
  lines.push('// AI 模仿玩家 X 在 role Y 下的 mission/vote 行為:');
  lines.push('//   approve% = baseline(role=Y) + mod(player=X, role=Y)');
  lines.push('//   missionFail% = baseline(role=Y) + mod(player=X, role=Y)');
  lines.push('// outcome prior: (player_outcome_3red - base_outcome_3red) reflects player skill');
  lines.push('```');
  lines.push('');

  // Section 9: limitations
  lines.push('## 9. Limitations');
  lines.push('');
  lines.push(`- 最低門檻: 玩家 >= ${MIN_GAMES_PER_PLAYER} games, 角色 cell >= 5 games`);
  lines.push('- 5-9p 一般好人 / 一般壞人 (loyal) 推斷不可靠 (deriveRoleLabel limit)');
  lines.push('- mission fail attribution: missionsFailed = 上隊且 mission 整體 fail (非該玩家打 fail)');
  lines.push('  → 故 mission fail% 是「上隊且 mission 失敗」的頻率，紅方多上隊→ fail% 高 (proxy 紅方 archetype)');
  lines.push('- vote count: 歷史 Sheets 局 votes==null 跳過');
  lines.push('- player UUID truncate (truncId) 顯示，原始 ID 保留供 downstream');
  lines.push('');

  // Section 10: invariant
  lines.push('## 10. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 3-outcome 拆分對齊 Edward v7 batch2 directive');
  lines.push('- [x] 不通知 Edward / 不 commit');
  lines.push('');

  lines.push(`_Generated by ${SCRIPT_PATH}; loop ${LOOP_ITER}; ${dur}s runtime._`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
  console.log(`players: total=${playerGames.size} eligible=${eligiblePlayers.length}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
