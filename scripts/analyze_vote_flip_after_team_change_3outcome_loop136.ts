/**
 * Loop 136 — 投票翻轉率 (vote flip after team change) × 3 outcome.
 *
 * Edward 2026-04-26 v7 voting batch.
 *
 * 假說：隊長換隊伍重提後，同一玩家是否投不同票 = 翻轉。藍方翻轉率應 > 紅方
 * (紅方傾向一致 cover 自己人；藍方根據隊伍組成靈活)。
 *
 * 定義：
 *   - 對同 game 內的兩個 proposal P_a (round=r, pidx=k), P_b (round=r, pidx=k+1)
 *     teamSeats(P_a) != teamSeats(P_b) → "team changed"
 *   - 同一玩家 seat s 在 P_a 與 P_b 都有 vote → 是否 flip
 *   - flip = vote(P_a) !== vote(P_b)
 *
 * AI hook: 玩家高翻轉率 = 跟隨隊伍（藍信號），低翻轉率 = 一致投票（紅嫌疑）
 *
 * Output: features_study_vote_flip_after_team_change_3outcome_loop136.md
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_vote_flip_after_team_change_3outcome_loop136.ts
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

const LOOP_ITER = 136;
const FEATURE = 'vote_flip_after_team_change';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_vote_flip_after_team_change_3outcome_loop${LOOP_ITER}.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_3outcome_loop${LOOP_ITER}.md`;

interface FlipCounts {
  // 一個 (chance) = 玩家在連續兩個 team-changed proposal 中都有投票
  chances: number;
  flips: number;
  // outcome breakdown
  byOutcome: Record<Outcome3, { chances: number; flips: number }>;
}

function newFC(): FlipCounts {
  return {
    chances: 0,
    flips: 0,
    byOutcome: {
      three_red: { chances: 0, flips: 0 },
      three_blue_alive: { chances: 0, flips: 0 },
      three_blue_dead: { chances: 0, flips: 0 },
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

  // Per role aggregation
  const perRole: Record<RoleLabel, FlipCounts> = {} as Record<RoleLabel, FlipCounts>;
  for (const r of ALL_TRACKED_ROLES) perRole[r] = newFC();

  // Per camp aggregation (combined)
  const blueAgg = newFC();
  const redAgg = newFC();

  // Per outcome × per round (chances/flips for "average player" — sum over all seats)
  const perRoundOutcome: Record<Outcome3, Record<number, { chances: number; flips: number }>> = {
    three_red: {}, three_blue_alive: {}, three_blue_dead: {},
  };
  for (const o of OUTCOME3_ORDER) {
    for (let r = 1; r <= 5; r++) perRoundOutcome[o][r] = { chances: 0, flips: 0 };
  }

  // Per (round) flip rate × per role × outcome heat (top-level table)
  // Actually: flip rate per role per outcome (already in perRole.byOutcome)

  // Per game flip rate bucketed × outcome
  const gameFlipBuckets: Map<string, { count: number; outcomes: Record<Outcome3, number> }> = new Map();
  // bucket: 0-10%, 10-20%, ... 90-100%
  for (let i = 0; i <= 9; i++) {
    const lo = i * 10, hi = lo + 10;
    gameFlipBuckets.set(`${lo}-${hi}`, { count: 0, outcomes: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 } });
  }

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

    // sort by (round, pidx)
    const sorted = [...g.missions].sort((a, b) =>
      a.round !== b.round ? a.round - b.round : a.proposalIndex - b.proposalIndex);

    let gameChances = 0, gameFlips = 0;

    for (let i = 0; i + 1 < sorted.length; i++) {
      const A = sorted[i];
      const B = sorted[i + 1];
      // must be same round, consecutive pidx
      if (A.round !== B.round) continue;
      if (B.proposalIndex !== A.proposalIndex + 1) continue;
      if (!A.votes || !B.votes) continue;
      // team must be different
      const teamSetA = new Set(A.teamSeats);
      const teamSetB = new Set(B.teamSeats);
      let same = teamSetA.size === teamSetB.size;
      if (same) {
        for (const s of teamSetA) if (!teamSetB.has(s)) { same = false; break; }
      }
      if (same) continue; // no team change

      for (let seat = 1; seat <= 10; seat++) {
        const role = seatRole[seat];
        if (!role || role === 'unknown') continue;
        const vA = A.votes[seat - 1];
        const vB = B.votes[seat - 1];
        if ((vA !== 'approve' && vA !== 'reject') || (vB !== 'approve' && vB !== 'reject')) continue;
        const flipped = vA !== vB;

        // perRole + camp
        perRole[role].chances++;
        perRole[role].byOutcome[o].chances++;
        if (flipped) {
          perRole[role].flips++;
          perRole[role].byOutcome[o].flips++;
        }
        const c = campOf(role);
        const campAgg = c === 'good' ? blueAgg : c === 'evil' ? redAgg : null;
        if (campAgg) {
          campAgg.chances++;
          campAgg.byOutcome[o].chances++;
          if (flipped) {
            campAgg.flips++;
            campAgg.byOutcome[o].flips++;
          }
        }

        perRoundOutcome[o][A.round].chances++;
        if (flipped) perRoundOutcome[o][A.round].flips++;

        gameChances++;
        if (flipped) gameFlips++;
      }
    }

    if (gameChances > 0) {
      const gameFlipRate = gameFlips / gameChances;
      const bucketIdx = Math.min(9, Math.floor(gameFlipRate * 10));
      const lo = bucketIdx * 10, hi = lo + 10;
      const k = `${lo}-${hi}`;
      const b = gameFlipBuckets.get(k)!;
      b.count++;
      b.outcomes[o]++;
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

  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  const baseBaPct = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  const baseBdPct = pctNum(outcomeCounts.three_blue_dead, outcomeCounts.total);

  const lines: string[] = [];
  lines.push(fm.trimEnd());
  lines.push('');
  lines.push(`# Feature Study — 投票翻轉率 (vote flip after team change) × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-26 v7 voting directive');
  lines.push('');
  lines.push('「投票翻轉」定義：');
  lines.push('- 同 game 同 round 連續兩個 proposal P_k, P_{k+1}，teamSeats 不同 (team changed)');
  lines.push('- 同一玩家 seat 在兩個 proposal 都有投票 → 一個 chance');
  lines.push('- 兩票不同 (approve ≠ reject) → flip');
  lines.push('- flipRate = flips / chances');
  lines.push('');
  lines.push('問題：');
  lines.push('1. 藍方翻轉率 > 紅方？(紅方一致 cover 自己人)');
  lines.push('2. 高翻轉率玩家是否藍信號？(=> AI 對該 seat camp prior 偏藍)');
  lines.push('3. 紅方在三紅局的翻轉率比三藍局是否更低 (cover 行動更一致)？');
  lines.push('4. 高 flip-rate game 是否藍勝率高？');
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

  // Section 2: per camp flip rate × outcome
  lines.push('## 2. Per camp × 3 outcome — 翻轉率');
  lines.push('');
  lines.push('| Camp | chances | flips | flip% | 三紅 chances | 三紅 flips | 三紅 flip% | 三藍活 chances | 三藍活 flips | 三藍活 flip% | 三藍死 chances | 三藍死 flips | 三藍死 flip% |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const [label, agg] of [['藍方', blueAgg], ['紅方', redAgg]] as const) {
    const tr = agg.byOutcome.three_red;
    const tba = agg.byOutcome.three_blue_alive;
    const tbd = agg.byOutcome.three_blue_dead;
    lines.push(`| ${label} | ${agg.chances} | ${agg.flips} | ${pct(agg.flips, agg.chances)}% | ${tr.chances} | ${tr.flips} | ${pct(tr.flips, tr.chances)}% | ${tba.chances} | ${tba.flips} | ${pct(tba.flips, tba.chances)}% | ${tbd.chances} | ${tbd.flips} | ${pct(tbd.flips, tbd.chances)}% |`);
  }
  lines.push('');

  // Section 3: per role flip rate × outcome
  lines.push('## 3. Per role × 3 outcome — 翻轉率');
  lines.push('');
  lines.push('| 角色 | chances | flip% | 三紅 flip% | 三藍活 flip% | 三藍死 flip% |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const c = perRole[r];
    if (c.chances < 50) continue;
    const tr = c.byOutcome.three_red;
    const tba = c.byOutcome.three_blue_alive;
    const tbd = c.byOutcome.three_blue_dead;
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${c.chances} | ${pct(c.flips, c.chances)}% | ${pct(tr.flips, tr.chances)}% | ${pct(tba.flips, tba.chances)}% | ${pct(tbd.flips, tbd.chances)}% |`);
  }
  lines.push('');

  // Section 4: per round × outcome flip rate
  lines.push('## 4. Per round × outcome — 翻轉率 (across all seats)');
  lines.push('');
  lines.push('| Round | 三紅 chances | 三紅 flip% | 三藍活 chances | 三藍活 flip% | 三藍死 chances | 三藍死 flip% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = perRoundOutcome.three_red[r];
    const tba = perRoundOutcome.three_blue_alive[r];
    const tbd = perRoundOutcome.three_blue_dead[r];
    lines.push(`| R${r} | ${tr.chances} | ${pct(tr.flips, tr.chances)}% | ${tba.chances} | ${pct(tba.flips, tba.chances)}% | ${tbd.chances} | ${pct(tbd.flips, tbd.chances)}% |`);
  }
  lines.push('');

  // Section 5: 整局 flip rate bucketed × outcome
  lines.push('## 5. 整局 flip rate bucketed × 3 outcome');
  lines.push('');
  lines.push('每場 game 一個 flipRate (跨所有 team-changed proposals across rounds)');
  lines.push('');
  lines.push('| Flip-rate bucket | N | 三紅 N | 三紅% | Δ | 三藍活 N | 三藍活% | Δ | 三藍死 N | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const [bucket, b] of gameFlipBuckets.entries()) {
    if (b.count < 5) continue;
    const tr = pctNum(b.outcomes.three_red, b.count);
    const tba = pctNum(b.outcomes.three_blue_alive, b.count);
    const tbd = pctNum(b.outcomes.three_blue_dead, b.count);
    lines.push(`| ${bucket}% | ${b.count} | ${b.outcomes.three_red} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${b.outcomes.three_blue_alive} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${b.outcomes.three_blue_dead} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 6: signed EV per role
  lines.push('## 6. Signed EV by role (flip pp delta · 三紅 vs 三藍合)');
  lines.push('');
  lines.push('signed_EV = flip% in 三藍局 (alive+dead) - flip% in 三紅局 (positive = blue signal of flip)');
  lines.push('');
  lines.push('| 角色 | flip% 三紅 | flip% 三藍合 | signed_EV (pp) |');
  lines.push('|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const c = perRole[r];
    if (c.chances < 50) continue;
    const trF = pctNum(c.byOutcome.three_red.flips, c.byOutcome.three_red.chances);
    const blueChances = c.byOutcome.three_blue_alive.chances + c.byOutcome.three_blue_dead.chances;
    const blueFlips = c.byOutcome.three_blue_alive.flips + c.byOutcome.three_blue_dead.flips;
    const tBlueF = pctNum(blueFlips, blueChances);
    const ev = tBlueF - trF;
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${trF.toFixed(2)}% | ${tBlueF.toFixed(2)}% | ${ev >= 0 ? '+' : ''}${ev.toFixed(2)} |`);
  }
  lines.push('');

  // Section 7: insights
  lines.push('## 7. 關鍵 insights');
  lines.push('');

  const blueFlipPct = pctNum(blueAgg.flips, blueAgg.chances);
  const redFlipPct = pctNum(redAgg.flips, redAgg.chances);
  lines.push('### 7.1 藍方 vs 紅方總翻轉率對比');
  lines.push('');
  lines.push(`藍方 flip%: ${blueFlipPct.toFixed(2)}%  (n=${blueAgg.chances})`);
  lines.push(`紅方 flip%: ${redFlipPct.toFixed(2)}%  (n=${redAgg.chances})`);
  lines.push(`Δ 藍-紅: ${(blueFlipPct - redFlipPct).toFixed(2)} pp`);
  lines.push('');

  lines.push('### 7.2 各角色 Signed EV ranking (flip pp delta = blue signal strength)');
  lines.push('');
  const ranking: { role: RoleLabel; ev: number; n: number }[] = [];
  for (const r of ALL_TRACKED_ROLES) {
    const c = perRole[r];
    if (c.chances < 50) continue;
    const trF = pctNum(c.byOutcome.three_red.flips, c.byOutcome.three_red.chances);
    const blueChances = c.byOutcome.three_blue_alive.chances + c.byOutcome.three_blue_dead.chances;
    const blueFlips = c.byOutcome.three_blue_alive.flips + c.byOutcome.three_blue_dead.flips;
    const tBlueF = pctNum(blueFlips, blueChances);
    ranking.push({ role: r, ev: tBlueF - trF, n: c.chances });
  }
  ranking.sort((a, b) => b.ev - a.ev);
  for (const x of ranking) {
    lines.push(`- ${ROLE_ZH[x.role]} ${x.role}: signed_EV ${x.ev >= 0 ? '+' : ''}${x.ev.toFixed(2)} pp (n=${x.n})`);
  }
  lines.push('');

  // Section 8: AI prior schema
  lines.push('## 8. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorVoteFlipRate_3outcome:');
  lines.push('// P(camp | flipRate, round) — 玩家 seat s 在 R{r} 觀察到 flipRate=f');
  lines.push('// AI hook:');
  lines.push('// - 高 flip rate (>50%) → 藍信號 weak → P(blue|seat) 上調 ~5pp');
  lines.push('// - 低 flip rate (<20%) → 紅嫌疑 → P(red|seat) 上調 ~3pp');
  lines.push('// - 整局 flipRate < 10% → high 三紅 prior');
  lines.push('// 模仿 mode: AI 紅方應減少 flip (cover 一致), AI 藍方可保持自然 flip');
  lines.push('```');
  lines.push('');

  // Section 9: limitations
  lines.push('## 9. Limitations');
  lines.push('');
  lines.push('- 必須有兩 proposal 連續 (R fixed, pidx ↑1)，且 team 不同');
  lines.push('- 「team 不同」=symmetric diff > 0；同人但順序不同算同 team');
  lines.push('- 玩家未投票 (沒對齊 seat) → 跳過該 chance');
  lines.push('- deriveRoleLabel 對 5-9p 一般忠不可靠 → loyal cell N 高但分類粗糙');
  lines.push('- 3 cells × 7 roles → 部分 role × outcome cell 樣本可能稀疏 (oberon 等)');
  lines.push('');

  // Section 10: invariant
  lines.push('## 10. Invariant');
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
  console.log(`blue chances=${blueAgg.chances} flips=${blueAgg.flips} (${pct(blueAgg.flips, blueAgg.chances)}%)`);
  console.log(`red chances=${redAgg.chances} flips=${redAgg.flips} (${pct(redAgg.flips, redAgg.chances)}%)`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
