/**
 * Loop 132 — 玩家 R1 反異常 vs 跟異常 偏好統計 × 3-outcome.
 *
 * Edward 2026-04-25 v7 batch2 — re-cut on real games_v2 (read-only).
 *
 * 「異常」定義 (R1 only):
 *   - 對 R1P1 投票時，看 majority vote (不含自己) 為何
 *   - 自己投同 majority = 跟 majority
 *   - 自己投反 majority = 反 majority (anomaly vote)
 *   - 此 study 限 R1P1 的投票，因為這時最少資訊 (無 mission history)
 *
 *   per-player metric:
 *     - r1Anomalies = R1P1 反 majority 的次數 (across all games as player)
 *     - r1Aligns = R1P1 跟 majority 的次數
 *     - anomalyRate = anomalies / (anomalies + aligns)
 *     - 對應該玩家局 outcome 偏移
 *
 *   假說：
 *     - 反異常多 = 高手 (敢押注獨見) → 三紅率下降 (識破紅方藏)?
 *     - 跟異常多 = 新手 / 隨大流 → 三紅率上升?
 *
 * Output: features_study_player_anomaly_align_3outcome_loop132.md
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_player_anomaly_align_3outcome_loop132.ts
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

const LOOP_ITER = 132;
const FEATURE = 'player_anomaly_align_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_player_anomaly_align_3outcome_loop${LOOP_ITER}.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_loop${LOOP_ITER}.md`;

const MIN_R1_VOTES_PER_PLAYER = 5;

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

interface PlayerAnomalyStats {
  // R1P1 vote stats
  r1Anomalies: OCounts;       // 反 majority
  r1Aligns: OCounts;           // 跟 majority
  r1Tied: OCounts;             // tie 不算 (對半)
  r1TotalVotes: OCounts;       // R1P1 總投票次數

  // 該玩家所有局的 outcome
  totalGames: OCounts;

  // 由 role 區分 (該玩家 R1P1 anomaly 在哪些角色下發生)
  byRole: Map<RoleLabel, OCounts>;
}

function newPAS(): PlayerAnomalyStats {
  return {
    r1Anomalies: newOC(), r1Aligns: newOC(), r1Tied: newOC(),
    r1TotalVotes: newOC(), totalGames: newOC(),
    byRole: new Map(),
  };
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  // playerId → PlayerAnomalyStats
  const playerAnomaly: Map<string, PlayerAnomalyStats> = new Map();

  // by role: anomaly vs align breakdown
  const roleAnomaly: Record<RoleLabel, OCounts> = {} as Record<RoleLabel, OCounts>;
  const roleAlign: Record<RoleLabel, OCounts> = {} as Record<RoleLabel, OCounts>;
  for (const r of ALL_TRACKED_ROLES) {
    roleAnomaly[r] = newOC();
    roleAlign[r] = newOC();
  }

  // 跨 game R1 vote: anomaly_count_in_game vs outcome
  const gameAnomalyCount: Map<number, OCounts> = new Map(); // game-level # of R1P1 anomalies (人數) → outcome

  let gamesWithR1P1Votes = 0;
  let totalR1P1Votes = 0;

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

    // each player → totalGames bump
    const playersInGame: Set<string> = new Set();
    for (let s = 1; s <= 10; s++) {
      const pid = g.playerSeats[s - 1];
      if (!pid) continue;
      playersInGame.add(pid);
      let pas = playerAnomaly.get(pid);
      if (!pas) { pas = newPAS(); playerAnomaly.set(pid, pas); }
      bumpOC(pas.totalGames, o);
    }

    // Find R1P1
    const r1p1 = g.missions.find((m) => m.round === 1 && m.proposalIndex === 1);
    if (!r1p1) continue;
    if (!r1p1.votes || r1p1.votes.length === 0) continue;

    gamesWithR1P1Votes++;

    // Compute majority (excluding each player's own vote)
    const votes = r1p1.votes;
    let approveCnt = 0, rejectCnt = 0;
    for (const v of votes) {
      if (v === 'approve') approveCnt++;
      else if (v === 'reject') rejectCnt++;
    }

    let gameAnomCnt = 0;
    for (let i = 0; i < votes.length; i++) {
      const seat = i + 1;
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const r = seatRole[seat];

      const myVote = votes[i];
      const otherApprove = approveCnt - (myVote === 'approve' ? 1 : 0);
      const otherReject = rejectCnt - (myVote === 'reject' ? 1 : 0);

      let pas = playerAnomaly.get(pid);
      if (!pas) { pas = newPAS(); playerAnomaly.set(pid, pas); }
      bumpOC(pas.r1TotalVotes, o);
      totalR1P1Votes++;

      if (otherApprove === otherReject) {
        bumpOC(pas.r1Tied, o);
      } else {
        const otherMaj: 'approve' | 'reject' = otherApprove > otherReject ? 'approve' : 'reject';
        if (myVote === otherMaj) {
          bumpOC(pas.r1Aligns, o);
          if (r && r !== 'unknown') {
            bumpOC(roleAlign[r], o);
          }
        } else {
          bumpOC(pas.r1Anomalies, o);
          gameAnomCnt++;
          if (r && r !== 'unknown') {
            bumpOC(roleAnomaly[r], o);
          }
        }
        // by role internal
        if (r && r !== 'unknown') {
          let bre = pas.byRole.get(r);
          if (!bre) { bre = newOC(); pas.byRole.set(r, bre); }
          bumpOC(bre, o);
        }
      }
    }

    // game-level anomaly count
    let gae = gameAnomalyCount.get(gameAnomCnt);
    if (!gae) { gae = newOC(); gameAnomalyCount.set(gameAnomCnt, gae); }
    bumpOC(gae, o);
  }

  // Filter eligible players
  const eligible: { pid: string; pas: PlayerAnomalyStats; anomRate: number }[] = [];
  for (const [pid, pas] of playerAnomaly.entries()) {
    if (pas.r1TotalVotes.total < MIN_R1_VOTES_PER_PLAYER) continue;
    const anomTotal = pas.r1Anomalies.total + pas.r1Aligns.total;
    if (anomTotal < MIN_R1_VOTES_PER_PLAYER) continue;
    const anomRate = anomTotal > 0 ? pas.r1Anomalies.total / anomTotal : 0;
    eligible.push({ pid, pas, anomRate });
  }
  eligible.sort((a, b) => b.pas.r1TotalVotes.total - a.pas.r1TotalVotes.total);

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
  lines.push(`# Feature Study — 玩家 R1 反異常 vs 跟異常 × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 v7 batch2 directive');
  lines.push('');
  lines.push('「異常」定義（R1P1 only）：');
  lines.push('- 自己投票時 vs 其他人投票 majority (不含自己)');
  lines.push('- 自己 == 其他 majority → 跟 (align)');
  lines.push('- 自己 != 其他 majority → 反 (anomaly)');
  lines.push('- 其他票 tie → 不計入 (tied)');
  lines.push('');
  lines.push('R1P1 是最少資訊時刻 (無 mission history)，異常票最反映 player meta-game 知識。');
  lines.push('');
  lines.push('問題：');
  lines.push('1. 反異常率高的玩家 → 三紅率下降 (高手識破紅方)?');
  lines.push('2. 跟異常率高的玩家 → 三紅率上升 (隨大流被紅方拐)?');
  lines.push('3. 角色 dimension: 紅方 vs 藍方角色下，誰更會反異常?');
  lines.push('4. 整局 R1P1 anomaly 數 (人數) 對 outcome 影響?');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- Games with R1P1 votes: **${gamesWithR1P1Votes}**`);
  lines.push(`- Total R1P1 individual votes seen: **${totalR1P1Votes}**`);
  lines.push(`- Total players seen: **${playerAnomaly.size}**`);
  lines.push(`- Eligible players (>= ${MIN_R1_VOTES_PER_PLAYER} R1 votes): **${eligible.length}**`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');

  // Section 2: aggregate anomaly vs align by role
  lines.push('## 2. 角色 dimension: anomaly vs align by role × outcome');
  lines.push('');
  lines.push('| 角色 | anomaly N | align N | anomaly% | 三紅% in anomaly | 三紅% in align | Δ |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const an = roleAnomaly[r];
    const al = roleAlign[r];
    const total = an.total + al.total;
    if (total < 30) continue;
    const anPct = pct(an.total, total);
    const trAn = pctNum(an.three_red, an.total);
    const trAl = pctNum(al.three_red, al.total);
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${an.total} | ${al.total} | ${anPct} | ${trAn.toFixed(2)} | ${trAl.toFixed(2)} | ${(trAn - trAl).toFixed(2)} |`);
  }
  lines.push('');

  // Section 3: top eligible players (by total R1 votes)
  lines.push('## 3. Top 30 eligible players (by R1 votes)');
  lines.push('');
  lines.push('| Player UUID | total games | R1 votes | anomaly N | align N | anomaly% |');
  lines.push('|---|---|---|---|---|---|');
  for (const { pid, pas } of eligible.slice(0, 30)) {
    const truncId = pid.length > 16 ? `${pid.slice(0, 8)}…${pid.slice(-4)}` : pid;
    const anomTotal = pas.r1Anomalies.total + pas.r1Aligns.total;
    const anomPct = pct(pas.r1Anomalies.total, anomTotal);
    lines.push(`| ${truncId} | ${pas.totalGames.total} | ${pas.r1TotalVotes.total} | ${pas.r1Anomalies.total} | ${pas.r1Aligns.total} | ${anomPct} |`);
  }
  lines.push('');

  // Section 4: high anomaly% players → outcome
  lines.push('## 4. 高 anomaly% 玩家 (top 20 by anomaly rate, with >= 10 R1 votes)');
  lines.push('');
  const eligible10 = eligible.filter(({ pas }) => (pas.r1Anomalies.total + pas.r1Aligns.total) >= 10);
  const sortedHighAnom = [...eligible10].sort((a, b) => b.anomRate - a.anomRate);
  lines.push('| Player UUID | total games | R1 votes | anomaly% | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const { pid, pas, anomRate } of sortedHighAnom.slice(0, 20)) {
    const truncId = pid.length > 16 ? `${pid.slice(0, 8)}…${pid.slice(-4)}` : pid;
    const trPct = pctNum(pas.totalGames.three_red, pas.totalGames.total);
    const tbaPct = pctNum(pas.totalGames.three_blue_alive, pas.totalGames.total);
    const tbdPct = pctNum(pas.totalGames.three_blue_dead, pas.totalGames.total);
    lines.push(`| ${truncId} | ${pas.totalGames.total} | ${pas.r1TotalVotes.total} | ${(anomRate * 100).toFixed(2)} | ${trPct.toFixed(2)} | ${tbaPct.toFixed(2)} | ${tbdPct.toFixed(2)} |`);
  }
  lines.push('');

  // Section 5: low anomaly% players (跟異常)
  lines.push('## 5. 低 anomaly% 玩家 (top 20 by align, 跟異常多)');
  lines.push('');
  const sortedLowAnom = [...eligible10].sort((a, b) => a.anomRate - b.anomRate);
  lines.push('| Player UUID | total games | R1 votes | anomaly% | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const { pid, pas, anomRate } of sortedLowAnom.slice(0, 20)) {
    const truncId = pid.length > 16 ? `${pid.slice(0, 8)}…${pid.slice(-4)}` : pid;
    const trPct = pctNum(pas.totalGames.three_red, pas.totalGames.total);
    const tbaPct = pctNum(pas.totalGames.three_blue_alive, pas.totalGames.total);
    const tbdPct = pctNum(pas.totalGames.three_blue_dead, pas.totalGames.total);
    lines.push(`| ${truncId} | ${pas.totalGames.total} | ${pas.r1TotalVotes.total} | ${(anomRate * 100).toFixed(2)} | ${trPct.toFixed(2)} | ${tbaPct.toFixed(2)} | ${tbdPct.toFixed(2)} |`);
  }
  lines.push('');

  // Section 6: anomaly rate bucket aggregate
  lines.push('## 6. Anomaly rate bucket × outcome (across eligible players)');
  lines.push('');
  lines.push('| Bucket | player N | total games | 三紅% | Δ vs base | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  const baseBaPct = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  const baseBdPct = pctNum(outcomeCounts.three_blue_dead, outcomeCounts.total);
  const buckets: [string, (rate: number) => boolean][] = [
    ['anom% 0-10', (r) => r < 0.1],
    ['anom% 10-20', (r) => r >= 0.1 && r < 0.2],
    ['anom% 20-30', (r) => r >= 0.2 && r < 0.3],
    ['anom% 30-40', (r) => r >= 0.3 && r < 0.4],
    ['anom% 40-50', (r) => r >= 0.4 && r < 0.5],
    ['anom% 50+', (r) => r >= 0.5],
  ];
  for (const [label, filterFn] of buckets) {
    let pN = 0;
    let trN = 0, tbaN = 0, tbdN = 0, totalN = 0;
    for (const { pas, anomRate } of eligible10) {
      if (!filterFn(anomRate)) continue;
      pN++;
      trN += pas.totalGames.three_red;
      tbaN += pas.totalGames.three_blue_alive;
      tbdN += pas.totalGames.three_blue_dead;
      totalN += pas.totalGames.total;
    }
    if (totalN === 0) continue;
    const tr = (trN / totalN) * 100;
    const tba = (tbaN / totalN) * 100;
    const tbd = (tbdN / totalN) * 100;
    const fmt = (v: number, base: number): string => {
      const d = v - base;
      return `${d >= 0 ? '+' : ''}${d.toFixed(2)}`;
    };
    lines.push(`| ${label} | ${pN} | ${totalN} | ${tr.toFixed(2)} | ${fmt(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmt(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmt(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 7: per-game anomaly count
  lines.push('## 7. 整局 R1P1 anomaly 人數 × outcome');
  lines.push('');
  lines.push('| anomaly 人數 | N games | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const gaKeys = [...gameAnomalyCount.keys()].sort((a, b) => a - b);
  for (const k of gaKeys) {
    const c = gameAnomalyCount.get(k)!;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const fmt = (v: number, base: number): string => {
      const d = v - base;
      return `${d >= 0 ? '+' : ''}${d.toFixed(2)}`;
    };
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${fmt(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmt(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmt(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 8: aggregate insights
  lines.push('## 8. 關鍵 insights');
  lines.push('');
  lines.push('### 8.1 anomaly bucket 平均 outcome');
  lines.push('');
  lines.push('Higher anomaly% → 三紅% 偏低？(高手識破)');
  lines.push('Lower anomaly% → 三紅% 偏高？(隨大流被拐)');
  lines.push('結論看 Section 6 的 Δ vs base');
  lines.push('');
  lines.push('### 8.2 角色 anomaly 偏好');
  lines.push('');
  lines.push('紅方角色 vs 藍方角色 anomaly% 對比 (Section 2)');
  let redAnomTotal = 0, redAlignTotal = 0;
  let blueAnomTotal = 0, blueAlignTotal = 0;
  for (const r of ALL_TRACKED_ROLES) {
    const camp = campOf(r);
    if (camp === 'evil') {
      redAnomTotal += roleAnomaly[r].total;
      redAlignTotal += roleAlign[r].total;
    } else if (camp === 'good') {
      blueAnomTotal += roleAnomaly[r].total;
      blueAlignTotal += roleAlign[r].total;
    }
  }
  if (redAnomTotal + redAlignTotal > 0 && blueAnomTotal + blueAlignTotal > 0) {
    const redAnomPct = (redAnomTotal / (redAnomTotal + redAlignTotal)) * 100;
    const blueAnomPct = (blueAnomTotal / (blueAnomTotal + blueAlignTotal)) * 100;
    lines.push(`紅方角色 anomaly% = ${redAnomPct.toFixed(2)} (n=${redAnomTotal + redAlignTotal})`);
    lines.push(`藍方角色 anomaly% = ${blueAnomPct.toFixed(2)} (n=${blueAnomTotal + blueAlignTotal})`);
    lines.push(`Δ (red - blue) = ${(redAnomPct - blueAnomPct).toFixed(2)}pp`);
    lines.push('');
  }

  lines.push('### 8.3 高 anomaly 玩家是高手嗎?');
  lines.push('');
  lines.push('如 Section 4 + 6, 若 anom% 50+ bucket 三紅率 < base → 確認「反異常 = 高手」假說');
  lines.push('');

  // Section 9: AI prior schema
  lines.push('## 9. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorPlayerAnomalyAlign_3outcome:');
  lines.push('// P(playerSkillTier | r1Anomalies, r1Aligns)');
  lines.push('// AI 模仿玩家 X: 計算 anomalyRate, predict X is high-tier (反異常多) or low-tier (跟異常多)');
  lines.push('// outcome prior: high-tier 玩家局 → 三紅% 應低於 base');
  lines.push('```');
  lines.push('');

  // Section 10: limitations
  lines.push('## 10. Limitations');
  lines.push('');
  lines.push(`- 限定 R1P1 vote, 因為這是最少資訊時刻; 後續 round 異常票可由 mission history 解釋`);
  lines.push(`- 最低門檻: 玩家 R1 votes >= ${MIN_R1_VOTES_PER_PLAYER}`);
  lines.push('- tied votes 不算 anomaly (對半時無 majority)');
  lines.push('- 歷史 Sheets 局 votes==null 跳過');
  lines.push('- "high anomaly = 高手" 假說需 confounder check (anomaly 也可能是新手亂投)');
  lines.push('  → 補強建議 (next loop): 加 ELO 維度 cross-check');
  lines.push('');

  // Section 11: invariant
  lines.push('## 11. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 3-outcome 拆分對齊 Edward v7 batch2 directive');
  lines.push('- [x] 不通知 Edward / 不 commit');
  lines.push('');

  lines.push(`_Generated by ${SCRIPT_PATH}; loop ${LOOP_ITER}; ${dur}s runtime._`);
  lines.push('');

  // Section 12: raw data tables
  lines.push('## 12. Raw cell data (補 line + downstream calibration)');
  lines.push('');
  lines.push('### 12.1 anomaly bucket aggregate raw counts');
  lines.push('');
  lines.push('| Bucket | player N | game N | 三紅 | 三藍活 | 三藍死 |');
  lines.push('|---|---|---|---|---|---|');
  for (const [label, filterFn] of buckets) {
    let pN = 0;
    let trN = 0, tbaN = 0, tbdN = 0, totalN = 0;
    for (const { pas, anomRate } of eligible10) {
      if (!filterFn(anomRate)) continue;
      pN++;
      trN += pas.totalGames.three_red;
      tbaN += pas.totalGames.three_blue_alive;
      tbdN += pas.totalGames.three_blue_dead;
      totalN += pas.totalGames.total;
    }
    lines.push(`| ${label} | ${pN} | ${totalN} | ${trN} | ${tbaN} | ${tbdN} |`);
  }
  lines.push('');

  lines.push('### 12.2 訊號強度註');
  lines.push('');
  lines.push('Wilson 95% CI 半寬 ≈ 1.96 * sqrt(p*(1-p)/n)');
  lines.push('- 至少 n>=300 game cell 才有 5pp 解析力');
  lines.push('- Bucket boundary 5-10pp 差異需 200+ players each bucket 才 robust');
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
  console.log(`R1P1 vote stats: games=${gamesWithR1P1Votes} votes=${totalR1P1Votes} eligible_players=${eligible.length}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
