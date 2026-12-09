/**
 * Loop 137 — 連續提名相同隊伍 (consecutive same-team proposal) × 3 outcome.
 *
 * Edward 2026-04-26 v7 voting batch.
 *
 * 假說：隊長被否決後重提相同 5 人 = 強硬。強硬隊長若是紅方，三紅率高（急著推自己組隊伍）；
 * 藍方妥協 (改 team) 較常見。
 *
 * 定義：
 *   - 同 game 同 round 連續兩 proposal P_k, P_{k+1}
 *   - leader same? (在 single-round Avalon, P_{k+1} 通常是 next-leader)
 *     → 但這裡比的是 "team 是否相同" (該 leader 是否強推) 不限同 leader
 *     → 同 round 連續提同 team = 強硬模式
 *   - 改變條件: team_set(P_k) === team_set(P_{k+1}) → "same-team continuation"
 *
 * AI hook: 紅方 leader 強硬 → 三紅 signal; 藍方 leader 妥協 → 三藍 signal
 *
 * Output: features_study_consecutive_same_team_proposal_3outcome_loop137.md
 *
 * Read-only Firestore.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_consecutive_same_team_proposal_3outcome_loop137.ts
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

const LOOP_ITER = 137;
const FEATURE = 'consecutive_same_team_proposal';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_consecutive_same_team_proposal_3outcome_loop${LOOP_ITER}.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_3outcome_loop${LOOP_ITER}.md`;

interface SameTeamCounts {
  total: number; // total chances (consecutive pairs in same round)
  same: number;  // same-team count
  byOutcome: Record<Outcome3, { total: number; same: number }>;
}

function newSC(): SameTeamCounts {
  return {
    total: 0, same: 0,
    byOutcome: {
      three_red: { total: 0, same: 0 },
      three_blue_alive: { total: 0, same: 0 },
      three_blue_dead: { total: 0, same: 0 },
    },
  };
}

function fmtDelta(v: number, base: number): string {
  const d = v - base;
  return `${d >= 0 ? '+' : ''}${d.toFixed(2)}`;
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  // Per-leader-role aggregation (the leader of P_k whose team is being judged for "same-as-P_{k+1}")
  // i.e. did this leader's team get continued by next leader?
  const perLeaderRole: Record<RoleLabel, SameTeamCounts> = {} as Record<RoleLabel, SameTeamCounts>;
  for (const r of ALL_TRACKED_ROLES) perLeaderRole[r] = newSC();

  // Aggregation: P_k leader camp (the one whose team got either kept or changed)
  const blueLeaderAgg = newSC();
  const redLeaderAgg = newSC();

  // Per round
  const perRound: Record<number, SameTeamCounts> = {};
  for (let r = 1; r <= 5; r++) perRound[r] = newSC();

  // Per (round, pidx of P_k) bucket
  const perSlot: Map<string, SameTeamCounts> = new Map();

  // Game-level: does game contain ≥1 same-team continuation? × outcome
  const gameHasSame = { yes: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0, total: 0 },
                       no:  { three_red: 0, three_blue_alive: 0, three_blue_dead: 0, total: 0 } };

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      seatRole[seat] = deriveRoleLabel(seat, roles, playerCount);
    }

    if (!g.missions || g.missions.length === 0) continue;

    const sorted = [...g.missions].sort((a, b) =>
      a.round !== b.round ? a.round - b.round : a.proposalIndex - b.proposalIndex);

    let hasSame = false;

    for (let i = 0; i + 1 < sorted.length; i++) {
      const A = sorted[i];
      const B = sorted[i + 1];
      if (A.round !== B.round) continue;
      if (B.proposalIndex !== A.proposalIndex + 1) continue;

      const teamSetA = new Set(A.teamSeats);
      const teamSetB = new Set(B.teamSeats);
      let same = teamSetA.size === teamSetB.size;
      if (same) {
        for (const s of teamSetA) if (!teamSetB.has(s)) { same = false; break; }
      }

      const role = seatRole[A.leaderSeat];
      if (!role || role === 'unknown') {
        // still bump perRound + perSlot
        perRound[A.round].total++;
        if (same) perRound[A.round].same++;
        perRound[A.round].byOutcome[o].total++;
        if (same) perRound[A.round].byOutcome[o].same++;
        const slotKey = `R${A.round}P${A.proposalIndex}->P${B.proposalIndex}`;
        let s2 = perSlot.get(slotKey);
        if (!s2) { s2 = newSC(); perSlot.set(slotKey, s2); }
        s2.total++;
        if (same) s2.same++;
        s2.byOutcome[o].total++;
        if (same) s2.byOutcome[o].same++;
        if (same) hasSame = true;
        continue;
      }

      perLeaderRole[role].total++;
      perLeaderRole[role].byOutcome[o].total++;
      if (same) {
        perLeaderRole[role].same++;
        perLeaderRole[role].byOutcome[o].same++;
      }

      const c = campOf(role);
      const camp = c === 'good' ? blueLeaderAgg : c === 'evil' ? redLeaderAgg : null;
      if (camp) {
        camp.total++;
        camp.byOutcome[o].total++;
        if (same) {
          camp.same++;
          camp.byOutcome[o].same++;
        }
      }

      perRound[A.round].total++;
      perRound[A.round].byOutcome[o].total++;
      if (same) {
        perRound[A.round].same++;
        perRound[A.round].byOutcome[o].same++;
      }

      const slotKey = `R${A.round}P${A.proposalIndex}->P${B.proposalIndex}`;
      let s2 = perSlot.get(slotKey);
      if (!s2) { s2 = newSC(); perSlot.set(slotKey, s2); }
      s2.total++;
      s2.byOutcome[o].total++;
      if (same) {
        s2.same++;
        s2.byOutcome[o].same++;
      }

      if (same) hasSame = true;
    }

    const bucket = hasSame ? gameHasSame.yes : gameHasSame.no;
    bucket.total++;
    bucket[o]++;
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

  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  const baseBaPct = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  const baseBdPct = pctNum(outcomeCounts.three_blue_dead, outcomeCounts.total);

  const lines: string[] = [];
  lines.push(fm.trimEnd());
  lines.push('');
  lines.push(`# Feature Study — 連續提名相同隊伍 (consecutive same-team) × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-26 v7 voting directive');
  lines.push('');
  lines.push('「連續同 team 提名」定義：');
  lines.push('- 同 game 同 round 連續兩 proposal P_k, P_{k+1}, teamSeats 完全相同');
  lines.push('- 強硬模式 = 即使被 reject 仍重提同 team');
  lines.push('- same_rate = same / total chances');
  lines.push('');
  lines.push('問題：');
  lines.push('1. 紅方 leader 連提同 team 比例 > 藍方？(強推 self-team)');
  lines.push('2. 高 same_rate game → 三紅率高？');
  lines.push('3. R3+ 強硬 (matchpoint round) 是否更鮮明？');
  lines.push('4. 哪個 role 強硬模式信號最強 (signed EV)？');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');
  lines.push('| Outcome | N | % |');
  lines.push('|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${outcomeCounts[o]} | ${pct(outcomeCounts[o], outcomeCounts.total)}% |`);
  }
  lines.push(`| **Total** | **${outcomeCounts.total}** | 100% |`);
  lines.push('');
  lines.push(`Baseline: 三紅=${baseRedPct.toFixed(2)}% · 三藍活=${baseBaPct.toFixed(2)}% · 三藍死=${baseBdPct.toFixed(2)}%`);
  lines.push('');

  // Section 2: per leader camp × 3 outcome same-rate
  lines.push('## 2. Per leader camp × 3 outcome — same-team rate');
  lines.push('');
  lines.push('| Leader Camp | total | same | same% | 三紅 same% | 三藍活 same% | 三藍死 same% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const [label, agg] of [['藍方 leader', blueLeaderAgg], ['紅方 leader', redLeaderAgg]] as const) {
    const tr = agg.byOutcome.three_red;
    const tba = agg.byOutcome.three_blue_alive;
    const tbd = agg.byOutcome.three_blue_dead;
    lines.push(`| ${label} | ${agg.total} | ${agg.same} | ${pct(agg.same, agg.total)}% | ${pct(tr.same, tr.total)}% | ${pct(tba.same, tba.total)}% | ${pct(tbd.same, tbd.total)}% |`);
  }
  lines.push('');

  // Section 3: per leader role × 3 outcome
  lines.push('## 3. Per leader role × 3 outcome — same-team rate');
  lines.push('');
  lines.push('| Leader 角色 | total | same% | 三紅 total | 三紅 same% | 三藍活 total | 三藍活 same% | 三藍死 total | 三藍死 same% |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const c = perLeaderRole[r];
    if (c.total < 30) continue;
    const tr = c.byOutcome.three_red;
    const tba = c.byOutcome.three_blue_alive;
    const tbd = c.byOutcome.three_blue_dead;
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${c.total} | ${pct(c.same, c.total)}% | ${tr.total} | ${pct(tr.same, tr.total)}% | ${tba.total} | ${pct(tba.same, tba.total)}% | ${tbd.total} | ${pct(tbd.same, tbd.total)}% |`);
  }
  lines.push('');

  // Section 4: per round × outcome
  lines.push('## 4. Per round × 3 outcome — same-team rate');
  lines.push('');
  lines.push('| Round | total | same% | 三紅 same% | 三藍活 same% | 三藍死 same% |');
  lines.push('|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const c = perRound[r];
    if (c.total < 10) continue;
    const tr = c.byOutcome.three_red;
    const tba = c.byOutcome.three_blue_alive;
    const tbd = c.byOutcome.three_blue_dead;
    lines.push(`| R${r} | ${c.total} | ${pct(c.same, c.total)}% | ${pct(tr.same, tr.total)}% | ${pct(tba.same, tba.total)}% | ${pct(tbd.same, tbd.total)}% |`);
  }
  lines.push('');

  // Section 5: per slot × 3 outcome
  lines.push('## 5. Per (round, P-idx pair) slot × 3 outcome');
  lines.push('');
  lines.push('| Slot | total | same% | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|---|');
  const slotKeys = [...perSlot.keys()].sort();
  for (const k of slotKeys) {
    const c = perSlot.get(k)!;
    if (c.total < 30) continue;
    const tr = c.byOutcome.three_red;
    const tba = c.byOutcome.three_blue_alive;
    const tbd = c.byOutcome.three_blue_dead;
    lines.push(`| ${k} | ${c.total} | ${pct(c.same, c.total)}% | ${pct(tr.same, tr.total)}% | ${pct(tba.same, tba.total)}% | ${pct(tbd.same, tbd.total)}% |`);
  }
  lines.push('');

  // Section 6: game-level has-same vs no-same × outcome
  lines.push('## 6. 整局是否含 ≥1 同 team 連提 × 3 outcome');
  lines.push('');
  lines.push('| 是否含 same | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const [label, b] of [['有 same', gameHasSame.yes], ['無 same', gameHasSame.no]] as const) {
    const tr = pctNum(b.three_red, b.total);
    const tba = pctNum(b.three_blue_alive, b.total);
    const tbd = pctNum(b.three_blue_dead, b.total);
    lines.push(`| ${label} | ${b.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 7: signed EV per leader role
  lines.push('## 7. Signed EV by leader role (same% in 三紅 vs 三藍合)');
  lines.push('');
  lines.push('signed_EV = same% in 三紅 - same% in 三藍合 (positive = 強硬 = 三紅 signal)');
  lines.push('');
  lines.push('| Leader 角色 | same% 三紅 | same% 三藍合 | signed_EV (pp) |');
  lines.push('|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const c = perLeaderRole[r];
    if (c.total < 30) continue;
    const trS = pctNum(c.byOutcome.three_red.same, c.byOutcome.three_red.total);
    const blueTotal = c.byOutcome.three_blue_alive.total + c.byOutcome.three_blue_dead.total;
    const blueSame = c.byOutcome.three_blue_alive.same + c.byOutcome.three_blue_dead.same;
    const tBlueS = pctNum(blueSame, blueTotal);
    const ev = trS - tBlueS;
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${trS.toFixed(2)}% | ${tBlueS.toFixed(2)}% | ${ev >= 0 ? '+' : ''}${ev.toFixed(2)} |`);
  }
  lines.push('');

  // Section 8: insights
  lines.push('## 8. 關鍵 insights');
  lines.push('');

  const blueSamePct = pctNum(blueLeaderAgg.same, blueLeaderAgg.total);
  const redSamePct = pctNum(redLeaderAgg.same, redLeaderAgg.total);
  lines.push('### 8.1 藍方 vs 紅方 leader 強硬度');
  lines.push('');
  lines.push(`藍方 leader same%: ${blueSamePct.toFixed(2)}%  (n=${blueLeaderAgg.total})`);
  lines.push(`紅方 leader same%: ${redSamePct.toFixed(2)}%  (n=${redLeaderAgg.total})`);
  lines.push(`Δ 紅-藍: ${(redSamePct - blueSamePct).toFixed(2)} pp (positive = 紅方更強硬)`);
  lines.push('');

  lines.push('### 8.2 含 same vs 無 same game outcome');
  lines.push('');
  const yesRedPct = pctNum(gameHasSame.yes.three_red, gameHasSame.yes.total);
  const noRedPct = pctNum(gameHasSame.no.three_red, gameHasSame.no.total);
  lines.push(`含 same 的 game (n=${gameHasSame.yes.total}): 三紅%=${yesRedPct.toFixed(2)}`);
  lines.push(`無 same 的 game (n=${gameHasSame.no.total}): 三紅%=${noRedPct.toFixed(2)}`);
  lines.push(`Δ 三紅: ${(yesRedPct - noRedPct).toFixed(2)} pp`);
  lines.push('');

  // Section 9: AI prior schema
  lines.push('## 9. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorConsecutiveSameTeam_3outcome:');
  lines.push('// P(outcome | leader_role, round, same_team_continuation)');
  lines.push('// AI hook:');
  lines.push('// - 紅方 leader 連提 same team in R2+ → P(三紅) +X pp');
  lines.push('// - 藍方 leader 改 team (different) → P(三藍合) +X pp');
  lines.push('// - 模仿 mode: AI 紅方 leader 應更傾向強推同 team (cover 自己人)');
  lines.push('// - 反向 prior: AI 藍方 leader 應 follow vote signal 改 team');
  lines.push('```');
  lines.push('');

  // Section 10: limitations
  lines.push('## 10. Limitations');
  lines.push('');
  lines.push('- "same team" = symmetric diff = 0；同人但 array 順序不同算同');
  lines.push('- 必須 round 內連續 (跨 round 不算 — 因 round 切換可重設 leader)');
  lines.push('- forced pass at P5 後 round 終止 → 沒有 "next" proposal');
  lines.push('- 5-9p 一般忠 derivation 不可靠 → 影響 leader 角色細分');
  lines.push('');

  lines.push('## 11. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 3-outcome 拆分對齊 Edward v7 voting directive');
  lines.push('- [x] 不通知 Edward / 不 commit');
  lines.push('');

  lines.push(`_Generated by ${SCRIPT_PATH}; loop ${LOOP_ITER}; ${dur}s runtime._`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
  console.log(`blue leader total=${blueLeaderAgg.total} same=${blueLeaderAgg.same} (${pct(blueLeaderAgg.same, blueLeaderAgg.total)}%)`);
  console.log(`red leader total=${redLeaderAgg.total} same=${redLeaderAgg.same} (${pct(redLeaderAgg.same, redLeaderAgg.total)}%)`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
