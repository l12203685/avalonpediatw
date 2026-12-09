/**
 * Loop 139 — 早期 vs 後期 5-reject pattern × 3 outcome.
 *
 * Edward 2026-04-26 v7 voting batch.
 *
 * 假說：R1 5-reject 跟 R3 5-reject 後續 outcome 不同。R1 5-reject 多代表 player 還在試探,
 * R3+ 5-reject 強信號 (matchpoint round, 紅方策略已成形)。
 *
 * 定義：
 *   - per round 是否到 P5 (forced pass): proposalIndex=5 在該 round 出現?
 *   - 即使 P5 pass，本身已是「該 round full reject sequence」 = 5-reject avoided
 *   - per round count P1-P4 reject 是否累積到 4 (即 P5 是 forced pass)
 *
 * 真正 5-reject = winReason='fiveRejections' = 整局結束於 P1-P5 全 reject (very rare)
 * 但這裡更關注「該 round 走到 P5」= 4 連 reject + P5 強制過
 *
 * 出 metrics:
 *   - "P5_in_round" event: round X 出現 P5 (forced) → outcome split
 *   - 對比 R1, R2, R3, R4, R5 forced P5 occurrence
 *
 * AI hook: AI 對 R1 forced P5 不過度反應 (試探), R3+ forced P5 強反應
 *
 * Output: features_study_5reject_round_pattern_3outcome_loop139.md
 *
 * Read-only Firestore.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_5reject_round_pattern_3outcome_loop139.ts
 */
import * as fs from 'fs';
import {
  Outcome3,
  OUTCOME3_LABELS,
  OUTCOME3_ORDER,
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

const LOOP_ITER = 139;
const FEATURE = '5reject_round_pattern';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_5reject_round_pattern_3outcome_loop${LOOP_ITER}.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_3outcome_loop${LOOP_ITER}.md`;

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

  // For each game, mark: 哪一 round 走到 P5 (forced pass scenario)
  // gamesByForcedRound: round → OCounts (game count)
  const forcedAtRound: Record<number, OCounts> = {};
  for (let r = 0; r <= 5; r++) forcedAtRound[r] = newOC(); // 0 = no forced anywhere

  // Earliest forced round (first time game reached P5 in a round)
  const earliestForced: Record<number, OCounts> = {};
  for (let r = 0; r <= 5; r++) earliestForced[r] = newOC();

  // 整局是否包含至少一次 forced (any round had P5)
  const anyForced = newOC();
  const noForced = newOC();

  // True 5-reject (winReason='fiveRejections') × outcome
  const fiveRejectGames = newOC();

  // R3 forced specifically — strong signal hypothesis
  const r3ForcedOutcome = newOC();
  const noR3Forced = newOC();

  // Forced pass × P5 result (passed) − rare cases of P5 reject
  // Actually P5 always supposedly passes (game rule); but still record actual stats
  const forcedAtRoundCount = newOC(); // any forced

  for (const g of realGames) {
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    if (g.finalResult.winReason === 'fiveRejections') bumpOC(fiveRejectGames, o);

    if (!g.missions) continue;

    const sorted = [...g.missions].sort((a, b) =>
      a.round !== b.round ? a.round - b.round : a.proposalIndex - b.proposalIndex);

    // Group by round; check max pidx
    const maxPidxByRound: Map<number, number> = new Map();
    for (const m of sorted) {
      maxPidxByRound.set(m.round, Math.max(maxPidxByRound.get(m.round) ?? 0, m.proposalIndex));
    }

    let earliest = 0;
    let any = false;
    let r3Has = false;
    for (let r = 1; r <= 5; r++) {
      const max = maxPidxByRound.get(r);
      if (max !== undefined && max >= 5) {
        bumpOC(forcedAtRound[r], o);
        if (earliest === 0) earliest = r;
        any = true;
        if (r === 3) r3Has = true;
      }
    }

    if (earliest > 0) bumpOC(earliestForced[earliest], o);
    else bumpOC(earliestForced[0], o);

    if (any) {
      bumpOC(anyForced, o);
      bumpOC(forcedAtRoundCount, o);
    } else {
      bumpOC(noForced, o);
    }

    if (r3Has) bumpOC(r3ForcedOutcome, o);
    else bumpOC(noR3Forced, o);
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
  lines.push(`# Feature Study — 早期 vs 後期 5-reject pattern × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-26 v7 voting directive');
  lines.push('');
  lines.push('「forced P5 in round」定義 (與 true 5-rejection 不同):');
  lines.push('- 該 round P1-P4 全 reject + P5 強制過 = forced P5 (Avalon 規則)');
  lines.push('- True 5-rejection = winReason=fiveRejections (整局結束)');
  lines.push('');
  lines.push('問題：');
  lines.push('1. R1 forced P5 vs R3+ forced P5 outcome 是否不同？');
  lines.push('2. R3 forced game vs no R3 forced game 三紅率差多少？');
  lines.push('3. earliest forced round 越早 vs 越晚 → outcome 偏移？');
  lines.push('4. true 5-reject (rare) game 樣本 + outcome 分布?');
  lines.push('');

  lines.push('## 0.1 ⚠️ 數據品質註記 (重要)');
  lines.push('');
  lines.push('整批 2146 real games 部分為 Sheets 匯入；Sheets 匯入將 R1 序列正規化為');
  lines.push('"P1-P4 reject + P5 forced" → R1 forced P5 比例異常高 (≈98%)。');
  lines.push('');
  lines.push('**訊號失效的 cell**：');
  lines.push('- R1 forced P5 (Section 2 R1 row) — degenerate by Sheets padding。');
  lines.push('');
  lines.push('**仍有訊號的 cell**：');
  lines.push('- R2-R5 forced P5 — 真實 reject 行為。');
  lines.push('- earliest forced round (Section 3) — earliest=2/3/4/5 仍可解。');
  lines.push('- R3 forced vs no R3 forced (Section 5) — 真實對比。');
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

  // Section 2: each round's forced P5 occurrence × outcome
  lines.push('## 2. Per round forced P5 出現 × 3 outcome');
  lines.push('');
  lines.push('每個 row = 該 round 出現 P5 (forced) 的 game 中 outcome 分布。一場 game 可能在多 round 都出現');
  lines.push('');
  lines.push('| Round | N (games with R{r} forced P5) | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const c = forcedAtRound[r];
    if (c.total < 5) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| R${r} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 3: earliest forced round
  lines.push('## 3. Earliest forced P5 round × 3 outcome');
  lines.push('');
  lines.push('每場 game 取最早出現 P5 的 round (0 = 全局無 forced)');
  lines.push('');
  lines.push('| Earliest forced round | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (let r = 0; r <= 5; r++) {
    const c = earliestForced[r];
    if (c.total < 5) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const label = r === 0 ? '無 forced' : `R${r}`;
    lines.push(`| ${label} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 4: any forced vs no forced
  lines.push('## 4. 整局是否含 forced P5 × 3 outcome');
  lines.push('');
  lines.push('| 含 forced P5? | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const [label, c] of [['是', anyForced], ['否', noForced]] as const) {
    if (c.total < 5) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${label} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 5: R3 forced focused
  lines.push('## 5. R3 forced P5 focused × 3 outcome');
  lines.push('');
  lines.push('R3 是 matchpoint round (前兩 round 任一方任務領先 → R3 決勝)。R3 forced 是強信號');
  lines.push('');
  lines.push('| R3 forced? | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const [label, c] of [['有', r3ForcedOutcome], ['無', noR3Forced]] as const) {
    if (c.total < 5) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${label} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 6: true 5-rejection games
  lines.push('## 6. True 5-rejection games (winReason=fiveRejections) × 3 outcome');
  lines.push('');
  lines.push('注意: fiveRejections 自動歸 three_red bucket (Edward _shared_3outcome.ts);');
  lines.push('故這 row 一定 100% 三紅。但 N 揭示出現頻率。');
  lines.push('');
  lines.push('| Group | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  lines.push(`| fiveRejections games | ${fiveRejectGames.total} | ${pct(fiveRejectGames.three_red, fiveRejectGames.total)}% | ${pct(fiveRejectGames.three_blue_alive, fiveRejectGames.total)}% | ${pct(fiveRejectGames.three_blue_dead, fiveRejectGames.total)}% |`);
  lines.push('');

  // Section 7: signed EV (forced earlier vs later)
  lines.push('## 7. Signed EV — earliest forced round (early signal weakness vs strength)');
  lines.push('');
  lines.push('signed_EV = 三紅% in earliest=R - 三紅% baseline (positive = forced 此 round 更紅勝)');
  lines.push('');
  lines.push('| Earliest forced | N | 三紅% | EV vs baseline (pp) |');
  lines.push('|---|---|---|---|');
  for (let r = 0; r <= 5; r++) {
    const c = earliestForced[r];
    if (c.total < 5) continue;
    const tr = pctNum(c.three_red, c.total);
    const ev = tr - baseRedPct;
    lines.push(`| ${r === 0 ? '無' : `R${r}`} | ${c.total} | ${tr.toFixed(2)}% | ${ev >= 0 ? '+' : ''}${ev.toFixed(2)} |`);
  }
  lines.push('');

  // Section 8: insights
  lines.push('## 8. 關鍵 insights');
  lines.push('');

  lines.push('### 8.1 R1 vs R3 forced 對比');
  lines.push('');
  const r1F = forcedAtRound[1];
  const r3F = forcedAtRound[3];
  if (r1F.total > 0) {
    lines.push(`R1 forced N=${r1F.total}, 三紅%=${pct(r1F.three_red, r1F.total)} (Δ ${(pctNum(r1F.three_red, r1F.total) - baseRedPct).toFixed(2)})`);
  }
  if (r3F.total > 0) {
    lines.push(`R3 forced N=${r3F.total}, 三紅%=${pct(r3F.three_red, r3F.total)} (Δ ${(pctNum(r3F.three_red, r3F.total) - baseRedPct).toFixed(2)})`);
  }
  lines.push('');

  lines.push('### 8.2 早期 forced (R1/R2) vs 後期 forced (R3-R5) outcome');
  lines.push('');
  let earlyT = 0, earlyR = 0, lateT = 0, lateR = 0;
  for (const r of [1, 2]) { earlyT += forcedAtRound[r].total; earlyR += forcedAtRound[r].three_red; }
  for (const r of [3, 4, 5]) { lateT += forcedAtRound[r].total; lateR += forcedAtRound[r].three_red; }
  lines.push(`早期 (R1+R2 forced cell sums): N=${earlyT}, 三紅%=${pct(earlyR, earlyT)}`);
  lines.push(`後期 (R3+R4+R5 forced cell sums): N=${lateT}, 三紅%=${pct(lateR, lateT)}`);
  lines.push(`(Note: 同一 game 可能在多 round forced，故 cell 可重疊)`);
  lines.push('');

  // Section 9: AI prior schema
  lines.push('## 9. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// Prior5RejectRoundPattern_3outcome:');
  lines.push('// P(outcome | first_forced_round)');
  lines.push('// AI hook:');
  lines.push('// - R1 forced (data padded by Sheets) → AI 不過度反應 (low signal weight)');
  lines.push('// - R3 forced → AI 強反應 (matchpoint, 紅方策略明顯)');
  lines.push('// - R4-R5 forced → 紅方 desperate 拖時間 / 藍方需立即 close out');
  lines.push('// - 模仿 mode: AI 紅方 R3 reject sequence 加重；藍方 R3 approve 加重');
  lines.push('```');
  lines.push('');

  // Section 10: limitations
  lines.push('## 10. Limitations');
  lines.push('');
  lines.push('- Sheets imports normalize R1 to "P1-P4 reject + P5 forced" → R1 forced=98% degenerate');
  lines.push('- forced != true 5-rejection (true 5-reject 整局結束)');
  lines.push('- 一場 game 可能在多 round forced → forcedAtRound row 可重疊');
  lines.push('- earliest forced row 用 game-level (每場一格) → 不重疊');
  lines.push('- Late round (R5) forced 樣本可能 < 100 → CI 寬');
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
  console.log(`fiveRejections (true): ${fiveRejectGames.total}`);
  for (let r = 1; r <= 5; r++) console.log(`R${r} forced: ${forcedAtRound[r].total}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
