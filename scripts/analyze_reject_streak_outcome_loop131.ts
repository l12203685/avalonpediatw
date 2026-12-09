/**
 * Loop 131 — 連續 reject (1-1, 2-2, 3-3, 4-4) 後 outcome 走向 × 3-outcome.
 *
 * Edward 2026-04-25 v7 batch2 — re-cut on real games_v2 (read-only).
 *
 * 「連續 reject」定義：
 *   - 1-1: round 內 P1 被 reject (任 round 都算)
 *   - 2-2: 同 round P1 P2 都被 reject
 *   - 3-3: 同 round P1-P3 都被 reject
 *   - 4-4: 同 round P1-P4 都被 reject (下個 P5 強制過)
 *   - 5-5 = 整局 fiveRejections (winReason)
 *
 *   per-round metric:
 *     - max consecutive reject in round
 *     - outcome3 of game given (round, max consecutive rejects in that round)
 *
 *   per-game metric:
 *     - max reject streak across all rounds (game-level signal)
 *     - total rejects across game
 *
 *   假說：
 *     - 連 reject 越多 → forced pass 概率高 → 三紅率上升
 *     - 但「藍方拒上隊」連 reject 也可能逼出紅方 → 三藍活率上升
 *
 * Output: features_study_reject_streak_outcome_loop131.md
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_reject_streak_outcome_loop131.ts
 */
import * as fs from 'fs';
import {
  Outcome3,
  OUTCOME3_LABELS,
  OUTCOME3_ORDER,
  RoleLabel,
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

const LOOP_ITER = 131;
const FEATURE = 'reject_streak_outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_reject_streak_outcome_loop${LOOP_ITER}.ts`;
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

  // (round, maxRejectStreak in round) → OCounts (game-level outcome)
  const roundStreak: Map<string, OCounts> = new Map(); // key: `R${r}_streak${k}`
  // game-level max reject streak across all rounds
  const gameMaxStreak: Map<number, OCounts> = new Map(); // streak → OCounts
  // total rejects per game
  const gameTotalRejects: Map<number, OCounts> = new Map(); // total rejects bucketed by 5s
  // per-round mission has streak (P1-P4 reject) by outcome
  const perRoundReject1Plus: Record<Outcome3, Map<number, number>> = {
    three_red: new Map(), three_blue_alive: new Map(), three_blue_dead: new Map(),
  };
  const perRoundReject2Plus: Record<Outcome3, Map<number, number>> = {
    three_red: new Map(), three_blue_alive: new Map(), three_blue_dead: new Map(),
  };
  const perRoundReject3Plus: Record<Outcome3, Map<number, number>> = {
    three_red: new Map(), three_blue_alive: new Map(), three_blue_dead: new Map(),
  };
  const perRoundReject4Plus: Record<Outcome3, Map<number, number>> = {
    three_red: new Map(), three_blue_alive: new Map(), three_blue_dead: new Map(),
  };

  // mass-reject (game has any 4-streak) vs not
  const has4PlusStreak = newOC();
  const has3PlusStreak = newOC();
  const has2PlusStreak = newOC();
  const noStreak = newOC();

  // R1 streak (R1 開局亂局) particular focus
  const r1StreakOnly: Map<number, OCounts> = new Map();

  for (const g of realGames) {
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    if (!g.missions || g.missions.length === 0) continue;

    const sorted = [...g.missions].sort((a, b) => a.round !== b.round ? a.round - b.round : a.proposalIndex - b.proposalIndex);

    const byRound: Map<number, typeof sorted> = new Map();
    for (const m of sorted) {
      let arr = byRound.get(m.round);
      if (!arr) { arr = []; byRound.set(m.round, arr); }
      arr.push(m);
    }

    let gameMaxStreakVal = 0;
    let gameTotalRej = 0;

    for (const [round, props] of byRound.entries()) {
      // sort by proposalIndex ascending (already sorted but just in case)
      const sortedProps = [...props].sort((a, b) => a.proposalIndex - b.proposalIndex);
      // Compute max consecutive reject from start of round
      let streak = 0;
      for (const p of sortedProps) {
        if (!p.passed) {
          streak++;
          gameTotalRej++;
        } else {
          break;
        }
      }
      // streak is the leading reject count in this round (continuous from P1)
      // record per-round 1+, 2+, 3+, 4+ flags
      if (streak >= 1) perRoundReject1Plus[o].set(round, (perRoundReject1Plus[o].get(round) ?? 0) + 1);
      if (streak >= 2) perRoundReject2Plus[o].set(round, (perRoundReject2Plus[o].get(round) ?? 0) + 1);
      if (streak >= 3) perRoundReject3Plus[o].set(round, (perRoundReject3Plus[o].get(round) ?? 0) + 1);
      if (streak >= 4) perRoundReject4Plus[o].set(round, (perRoundReject4Plus[o].get(round) ?? 0) + 1);

      // bucketed roundStreak
      const k = `R${round}_streak${streak}`;
      let rs = roundStreak.get(k);
      if (!rs) { rs = newOC(); roundStreak.set(k, rs); }
      bumpOC(rs, o);

      // R1 special
      if (round === 1) {
        let r1Entry = r1StreakOnly.get(streak);
        if (!r1Entry) { r1Entry = newOC(); r1StreakOnly.set(streak, r1Entry); }
        bumpOC(r1Entry, o);
      }

      gameMaxStreakVal = Math.max(gameMaxStreakVal, streak);
    }

    // bucket game-level
    let gmEntry = gameMaxStreak.get(gameMaxStreakVal);
    if (!gmEntry) { gmEntry = newOC(); gameMaxStreak.set(gameMaxStreakVal, gmEntry); }
    bumpOC(gmEntry, o);

    const totRejBucket = Math.floor(gameTotalRej / 5) * 5; // bucket 0,5,10,15,...
    let gtEntry = gameTotalRejects.get(totRejBucket);
    if (!gtEntry) { gtEntry = newOC(); gameTotalRejects.set(totRejBucket, gtEntry); }
    bumpOC(gtEntry, o);

    if (gameMaxStreakVal >= 4) bumpOC(has4PlusStreak, o);
    if (gameMaxStreakVal >= 3) bumpOC(has3PlusStreak, o);
    if (gameMaxStreakVal >= 2) bumpOC(has2PlusStreak, o);
    if (gameMaxStreakVal === 0) bumpOC(noStreak, o);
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
  lines.push(`# Feature Study — 連續 reject streak × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 v7 batch2 directive');
  lines.push('');
  lines.push('「連續 reject streak」定義：');
  lines.push('- per round: 從 P1 起連續 reject 的 proposal 數量 (P1 reject=1, P1+P2 reject=2, ..., P1-P4 reject=4)');
  lines.push('- per game: max streak across rounds');
  lines.push('- 1-1 = 同 round 1 連 reject (P1)');
  lines.push('- 2-2 = 同 round 2 連 reject (P1+P2)');
  lines.push('- 3-3 = 同 round 3 連 reject (P1+P2+P3)');
  lines.push('- 4-4 = 同 round 4 連 reject (P1-P4) → P5 強制過');
  lines.push('');
  lines.push('問題：');
  lines.push('1. reject 越多 → 三紅率上升 (forced pass + 紅方順勢上隊)?');
  lines.push('2. R1 streak 大 → 整局 outcome 偏向?');
  lines.push('3. 連 reject 在哪 round 最多 (R1 vs R3 vs R5)?');
  lines.push('4. 三藍死路徑是否 reject 數量適中 (要保留 merlin alive 故節制)?');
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
  lines.push('');

  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  const baseBaPct = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  const baseBdPct = pctNum(outcomeCounts.three_blue_dead, outcomeCounts.total);

  // Section 2: per game max streak
  lines.push('## 2. 整局 max reject streak × 3 outcome');
  lines.push('');
  lines.push('| max streak/局 | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const gmKeys = [...gameMaxStreak.keys()].sort((a, b) => a - b);
  for (const k of gmKeys) {
    const c = gameMaxStreak.get(k)!;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 3: 整局 has streak threshold
  lines.push('## 3. 是否有 streak >= K threshold × 3 outcome');
  lines.push('');
  lines.push('| Threshold | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const groups: [string, OCounts][] = [
    ['streak >= 4 (any round 4 連 reject)', has4PlusStreak],
    ['streak >= 3', has3PlusStreak],
    ['streak >= 2', has2PlusStreak],
    ['streak == 0 (整局無 reject 連)', noStreak],
  ];
  for (const [label, c] of groups) {
    if (c.total === 0) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${label} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 4: per round streak distribution
  lines.push('## 4. Per round × streak (R{round}_streak{k}) × 3 outcome');
  lines.push('');
  lines.push('| Round_streak | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const rsKeys = [...roundStreak.keys()].sort();
  for (const k of rsKeys) {
    const c = roundStreak.get(k)!;
    if (c.total < 10) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  // Section 5: R1 streak special
  lines.push('## 5. R1 開局 streak × 3 outcome (R1 是否亂局訊號)');
  lines.push('');
  lines.push('| R1 streak | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const r1Keys = [...r1StreakOnly.keys()].sort((a, b) => a - b);
  for (const k of r1Keys) {
    const c = r1StreakOnly.get(k)!;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 6: total rejects per game (bucketed)
  lines.push('## 6. 整局總 reject 數 (bucketed by 5s) × 3 outcome');
  lines.push('');
  lines.push('| Total rejects/局 | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const grKeys = [...gameTotalRejects.keys()].sort((a, b) => a - b);
  for (const k of grKeys) {
    const c = gameTotalRejects.get(k)!;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k}-${k + 4} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 7: per outcome × round × streak threshold heatmap
  lines.push('## 7. Per outcome × round × streak threshold (1+, 2+, 3+, 4+)');
  lines.push('');
  for (const o of OUTCOME3_ORDER) {
    lines.push(`### 7.${o} ${OUTCOME3_LABELS[o]} (n=${outcomeCounts[o]})`);
    lines.push('');
    lines.push('| Round | streak ≥1 N | ratio | streak ≥2 N | ratio | streak ≥3 N | ratio | streak ≥4 N | ratio |');
    lines.push('|---|---|---|---|---|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const v1 = perRoundReject1Plus[o].get(r) ?? 0;
      const v2 = perRoundReject2Plus[o].get(r) ?? 0;
      const v3 = perRoundReject3Plus[o].get(r) ?? 0;
      const v4 = perRoundReject4Plus[o].get(r) ?? 0;
      lines.push(`| R${r} | ${v1} | ${pct(v1, outcomeCounts[o])} | ${v2} | ${pct(v2, outcomeCounts[o])} | ${v3} | ${pct(v3, outcomeCounts[o])} | ${v4} | ${pct(v4, outcomeCounts[o])} |`);
    }
    lines.push('');
  }

  // Section 8: insights
  lines.push('## 8. 關鍵 insights');
  lines.push('');
  lines.push('### 8.1 max streak 越大 → outcome 偏移');
  lines.push('');
  if (gmKeys.length >= 2) {
    const min = gameMaxStreak.get(gmKeys[0])!;
    const max = gameMaxStreak.get(gmKeys[gmKeys.length - 1])!;
    lines.push(`min streak (${gmKeys[0]}): n=${min.total}, 三紅%=${pct(min.three_red, min.total)}`);
    lines.push(`max streak (${gmKeys[gmKeys.length - 1]}): n=${max.total}, 三紅%=${pct(max.three_red, max.total)}`);
    lines.push('');
  }

  lines.push('### 8.2 R1 streak 對全局 outcome');
  lines.push('');
  for (const k of r1Keys) {
    const c = r1StreakOnly.get(k)!;
    if (c.total < 30) continue;
    const tr = pctNum(c.three_red, c.total);
    lines.push(`R1 streak=${k}: n=${c.total}, 三紅%=${tr.toFixed(2)} (Δ ${(tr - baseRedPct).toFixed(2)})`);
  }
  lines.push('');

  lines.push('### 8.3 三藍死 vs 三紅 reject 數對比');
  lines.push('');
  lines.push('三藍死局 (504) 中位 streak vs 三紅局 (989) 中位 streak — outcome path 差別?');
  lines.push('');
  let tbdTotal = 0, tbdCount = 0, trTotal = 0, trCount = 0, tbaTotal = 0, tbaCount = 0;
  for (const [k, c] of gameMaxStreak.entries()) {
    tbdTotal += k * c.three_blue_dead;
    tbdCount += c.three_blue_dead;
    trTotal += k * c.three_red;
    trCount += c.three_red;
    tbaTotal += k * c.three_blue_alive;
    tbaCount += c.three_blue_alive;
  }
  if (tbdCount > 0 && trCount > 0 && tbaCount > 0) {
    lines.push(`三紅 平均 max streak = ${(trTotal / trCount).toFixed(2)} (n=${trCount})`);
    lines.push(`三藍活 平均 max streak = ${(tbaTotal / tbaCount).toFixed(2)} (n=${tbaCount})`);
    lines.push(`三藍死 平均 max streak = ${(tbdTotal / tbdCount).toFixed(2)} (n=${tbdCount})`);
    lines.push('');
  }

  // Section 9: AI prior schema
  lines.push('## 9. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorRejectStreak_3outcome:');
  lines.push('// P(outcome | round, streak_in_round, total_rejects_so_far)');
  lines.push('// AI 看到 R1 streak=3 + (still in round 1) → predict outcome shift');
  lines.push('// 訓練: 紅方 leader 接 P1 後若被 reject → 預期下 P 加紅 (per L127); 連 reject 多 → 紅方利益增');
  lines.push('```');
  lines.push('');

  // Section 10: limitations
  lines.push('## 10. Limitations');
  lines.push('');
  lines.push('- streak 計算從 P1 連續, 不算「中間斷」case (P1 reject + P2 pass 不算 streak)');
  lines.push('  → 因 schema 本來 streak from P1 才合理 (proposalIndex linear)');
  lines.push('- gameTotalRejects 含所有 round 所有被 reject proposals');
  lines.push('- fiveRejections 局 streak=5 但全局短 (1 round only)');
  lines.push('- forced pass (streak=4 + P5 forced) → forced P5 不算 reject');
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

  // Section 12: raw cell data
  lines.push('## 12. Raw cell data (補 line + downstream calibration)');
  lines.push('');
  lines.push('### 12.1 max streak × outcome raw counts');
  lines.push('');
  lines.push('| streak | N | 三紅 | 三藍活 | 三藍死 |');
  lines.push('|---|---|---|---|---|');
  for (const k of gmKeys) {
    const c = gameMaxStreak.get(k)!;
    lines.push(`| ${k} | ${c.total} | ${c.three_red} | ${c.three_blue_alive} | ${c.three_blue_dead} |`);
  }
  lines.push('');

  lines.push('### 12.2 訊號強度註');
  lines.push('');
  lines.push('Wilson 95% CI 半寬 ≈ 1.96 * sqrt(p*(1-p)/n)');
  lines.push('- 取至少 n>=100 cell 之 Δ 才算 statistical signal');
  lines.push('- max streak >= 4 cell 應 n>=30 且 Δ ~10pp 算 medium signal');
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
  console.log(`max streak buckets: ${gmKeys.join(',')}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
