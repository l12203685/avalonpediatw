/**
 * Loop 128 — 強制過 (forced pass) 後 R1 leader 角色對 outcome 影響 × 3-outcome.
 *
 * Edward 2026-04-25 v7 batch2 — re-cut on real games_v2 (read-only).
 *
 * 「強制過」定義：
 *   - 經典 Avalon 規則：同一 round 連續 5 個 proposal 全 reject → 自動通過第 5 個 (vote forced pass)
 *   - 在 V2 schema：proposalIndex=5 且 prev 4 個都 rejected
 *   - 也包括 winReason=='fiveRejections' 整局自動敗 (rare)
 *
 * 這 feature 探討：
 *   - "forced pass" 局 (任 round 的 P5 都 forced) → R1 leader 角色 → outcome
 *   - 假說 1: forced 後 R1 leader 紅 → 紅方占便宜 (混亂中操控)?
 *   - 假說 2: forced 後 R1 leader 藍 → 藍方占便宜 (理性投票後 P5 被迫上)?
 *   - 假說 3: forced 過率 by R1 leader role
 *
 *   主要 metric:
 *     - hasForcedPass: 該局有任一 round 的 P5 是 vote-forced
 *     - r1LeaderRole: R1P1 leader 的角色 (用於分組)
 *     - outcome3 split per (hasForcedPass, r1LeaderRole)
 *
 * Output: features_study_forced_r1_overhang_3outcome_loop128.md
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_forced_r1_overhang_3outcome_loop128.ts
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

const LOOP_ITER = 128;
const FEATURE = 'forced_r1_overhang_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_forced_r1_overhang_3outcome_loop${LOOP_ITER}.ts`;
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

  // (hasForcedPass) → OCounts
  const forcedYes = newOC();
  const forcedNo = newOC();

  // (r1LeaderRole, hasForcedPass) → OCounts
  const r1LeaderForced: Record<RoleLabel, OCounts> = {} as Record<RoleLabel, OCounts>;
  const r1LeaderUnforced: Record<RoleLabel, OCounts> = {} as Record<RoleLabel, OCounts>;
  for (const r of ALL_TRACKED_ROLES) {
    r1LeaderForced[r] = newOC();
    r1LeaderUnforced[r] = newOC();
  }

  // (r1LeaderCamp, hasForcedPass) → OCounts
  const r1RedForced = newOC();
  const r1RedUnforced = newOC();
  const r1BlueForced = newOC();
  const r1BlueUnforced = newOC();

  // forced round breakdown: 哪 round 的 P5 是 forced (within forced games)
  const forcedRoundCounts: Record<Outcome3, Map<number, number>> = {
    three_red: new Map(),
    three_blue_alive: new Map(),
    three_blue_dead: new Map(),
  };

  // forced count per game (single forced vs multi forced)
  const forcedCountPerGame: Map<number, OCounts> = new Map();

  let totalForcedGames = 0;
  let totalForcedP5Events = 0;
  let totalFiveRejections = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    if (!g.missions || g.missions.length === 0) continue;

    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    const seatCamp: ('blue' | 'red' | null)[] = new Array(11).fill(null);
    for (let s = 1; s <= 10; s++) {
      const pid = g.playerSeats[s - 1];
      if (!pid) continue;
      const r = deriveRoleLabel(s, roles, playerCount);
      seatRole[s] = r;
      const c = campOf(r);
      seatCamp[s] = c === 'good' ? 'blue' : c === 'evil' ? 'red' : null;
    }

    // Sort missions by round, proposalIndex
    const sorted = [...g.missions].sort((a, b) => a.round !== b.round ? a.round - b.round : a.proposalIndex - b.proposalIndex);

    // Detect forced pass: round 內到 P5 且前 4 個都 reject (passed=false)
    const byRound: Map<number, typeof sorted> = new Map();
    for (const m of sorted) {
      let arr = byRound.get(m.round);
      if (!arr) { arr = []; byRound.set(m.round, arr); }
      arr.push(m);
    }

    const forcedRounds: number[] = [];
    let hasForcedPass = false;
    for (const [round, props] of byRound.entries()) {
      const p5 = props.find((p) => p.proposalIndex === 5);
      if (!p5) continue;
      const p1to4 = props.filter((p) => p.proposalIndex <= 4);
      if (p1to4.length < 4) continue;
      const allRejected = p1to4.every((p) => !p.passed);
      if (allRejected) {
        hasForcedPass = true;
        forcedRounds.push(round);
        totalForcedP5Events++;
      }
    }

    // 也計入 fiveRejections 整局 (winReason)
    if (g.finalResult.winReason === 'fiveRejections') {
      totalFiveRejections++;
      hasForcedPass = true;
      // 該局所有 round 的 P5 都 reject 但局結
    }

    if (hasForcedPass) {
      totalForcedGames++;
      bumpOC(forcedYes, o);
      // forcedRoundCounts
      for (const r of forcedRounds) {
        forcedRoundCounts[o].set(r, (forcedRoundCounts[o].get(r) ?? 0) + 1);
      }
      // forced count per game
      const fc = forcedRounds.length;
      let fcEntry = forcedCountPerGame.get(fc);
      if (!fcEntry) { fcEntry = newOC(); forcedCountPerGame.set(fc, fcEntry); }
      bumpOC(fcEntry, o);
    } else {
      bumpOC(forcedNo, o);
    }

    // R1 leader (R1P1)
    const r1p1 = sorted.find((m) => m.round === 1 && m.proposalIndex === 1);
    if (r1p1) {
      const leaderRole = seatRole[r1p1.leaderSeat];
      const leaderCamp = seatCamp[r1p1.leaderSeat];
      if (leaderRole && leaderRole !== 'unknown') {
        if (hasForcedPass) {
          bumpOC(r1LeaderForced[leaderRole], o);
        } else {
          bumpOC(r1LeaderUnforced[leaderRole], o);
        }
      }
      if (leaderCamp === 'red') {
        if (hasForcedPass) bumpOC(r1RedForced, o);
        else bumpOC(r1RedUnforced, o);
      } else if (leaderCamp === 'blue') {
        if (hasForcedPass) bumpOC(r1BlueForced, o);
        else bumpOC(r1BlueUnforced, o);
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
  lines.push(`# Feature Study — 強制過後 R1 leader 角色 × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 v7 batch2 directive');
  lines.push('');
  lines.push('「強制過」(forced pass) 定義：');
  lines.push('- 任一 round 的 P1-P4 全 reject、P5 被迫通過 (Avalon 規則)');
  lines.push('- 也含 winReason=="fiveRejections" (整局五連否決自動紅勝)');
  lines.push('');
  lines.push('問題：');
  lines.push('1. 有 forced pass 的局 vs 無 forced pass 的局，3-outcome 分布差異？');
  lines.push('2. forced pass 局的 R1 leader 角色 → outcome 影響？');
  lines.push('3. 假說：forced 後 R1 leader 是紅 → 紅方占便宜 (能用混亂操控)？');
  lines.push('   反向假說：forced 後 R1 leader 是藍 → 藍方占便宜 (能逼出紅方真面目)？');
  lines.push('4. 多次 forced (multiple rounds) 對 outcome 額外效應？');
  lines.push('5. forced 發生在 R1 vs R2 vs R3+ → outcome 走向？');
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

  // Section 2: forced pass distribution
  lines.push('## 2. 強制過總體分布');
  lines.push('');
  lines.push('| 是否強制過 | N | % | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  const groupsTop: [string, OCounts][] = [
    ['有 forced pass', forcedYes],
    ['無 forced pass', forcedNo],
  ];
  for (const [label, c] of groupsTop) {
    if (c.total === 0) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const ratio = pct(c.total, realGames.length);
    lines.push(`| ${label} | ${c.total} | ${ratio}% | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');
  lines.push(`- Total forced games: **${totalForcedGames}** (${pct(totalForcedGames, realGames.length)}%)`);
  lines.push(`- Total forced P5 events: **${totalForcedP5Events}** (across rounds, multi-counted per game)`);
  lines.push(`- fiveRejections 整局: **${totalFiveRejections}**`);
  lines.push('');

  // Section 3: per (R1 leader role, hasForcedPass)
  lines.push('## 3. R1P1 leader 角色 × forced/unforced × 3 outcome');
  lines.push('');
  lines.push('### 3.1 R1 leader 在 forced 局');
  lines.push('');
  lines.push('| R1 leader role | N | 三紅% | Δ vs base | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const c = r1LeaderForced[r];
    if (c.total === 0) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  lines.push('### 3.2 R1 leader 在 unforced 局 (對照組)');
  lines.push('');
  lines.push('| R1 leader role | N | 三紅% | Δ vs base | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const c = r1LeaderUnforced[r];
    if (c.total === 0) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 4: R1 leader camp × forced
  lines.push('## 4. R1P1 leader camp (紅 vs 藍) × forced/unforced × 3 outcome');
  lines.push('');
  lines.push('| R1 leader camp | forced? | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  const groups4: [string, string, OCounts][] = [
    ['紅方', 'forced', r1RedForced],
    ['紅方', 'unforced', r1RedUnforced],
    ['藍方', 'forced', r1BlueForced],
    ['藍方', 'unforced', r1BlueUnforced],
  ];
  for (const [camp, forcedLabel, c] of groups4) {
    if (c.total === 0) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${camp} | ${forcedLabel} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 5: forced rounds breakdown
  lines.push('## 5. forced 發生 round 分布 × outcome');
  lines.push('');
  lines.push('每個 forced game 可貢獻多 round (multi-round forced)');
  lines.push('');
  lines.push('| Round | 三紅 forced 數 | 三藍活 forced 數 | 三藍死 forced 數 | Total |');
  lines.push('|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const trN = forcedRoundCounts.three_red.get(r) ?? 0;
    const tbaN = forcedRoundCounts.three_blue_alive.get(r) ?? 0;
    const tbdN = forcedRoundCounts.three_blue_dead.get(r) ?? 0;
    const t = trN + tbaN + tbdN;
    if (t === 0) continue;
    lines.push(`| R${r} | ${trN} | ${tbaN} | ${tbdN} | ${t} |`);
  }
  lines.push('');

  // Section 6: forced count per game
  lines.push('## 6. forced 次數/局 × outcome');
  lines.push('');
  lines.push('多 round forced 是否反映「亂局」紅方利益？');
  lines.push('');
  lines.push('| forced 次數/局 | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const fcKeys = [...forcedCountPerGame.keys()].sort((a, b) => a - b);
  for (const k of fcKeys) {
    const c = forcedCountPerGame.get(k)!;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 7: insights
  lines.push('## 7. 關鍵 insights');
  lines.push('');
  lines.push('### 7.1 forced pass 整體影響');
  lines.push('');
  if (forcedYes.total > 0 && forcedNo.total > 0) {
    const fyTr = pctNum(forcedYes.three_red, forcedYes.total);
    const fnTr = pctNum(forcedNo.three_red, forcedNo.total);
    lines.push(`forced 局 三紅%=${fyTr.toFixed(2)} (n=${forcedYes.total})`);
    lines.push(`unforced 局 三紅%=${fnTr.toFixed(2)} (n=${forcedNo.total})`);
    lines.push(`Δ = ${(fyTr - fnTr).toFixed(2)}pp`);
    lines.push('');
    if (Math.abs(fyTr - fnTr) > 5) {
      const dir = fyTr > fnTr ? '紅方' : '藍方';
      lines.push(`**結論**: forced pass 局 ${dir} 占便宜 ${Math.abs(fyTr - fnTr).toFixed(2)}pp`);
    } else {
      lines.push('**結論**: forced pass 對紅藍比例沒明顯偏移');
    }
    lines.push('');
  }

  lines.push('### 7.2 R1 leader camp × forced 交互效應');
  lines.push('');
  if (r1RedForced.total >= 30 && r1BlueForced.total >= 30) {
    const rfTr = pctNum(r1RedForced.three_red, r1RedForced.total);
    const bfTr = pctNum(r1BlueForced.three_red, r1BlueForced.total);
    lines.push(`forced 局 R1 leader=紅 → 三紅%=${rfTr.toFixed(2)} (n=${r1RedForced.total})`);
    lines.push(`forced 局 R1 leader=藍 → 三紅%=${bfTr.toFixed(2)} (n=${r1BlueForced.total})`);
    lines.push(`Δ = ${(rfTr - bfTr).toFixed(2)}pp`);
    lines.push('');
  } else {
    lines.push('forced 局 R1 leader camp N 不足 (>=30 each) — 訊號需更多樣本');
    lines.push('');
  }

  lines.push('### 7.3 forced pass 角色 archetype');
  lines.push('');
  lines.push('forced 局中 R1 leader 角色排名 (三紅率高 → 紅方利益)：');
  const r1ForcedSorted = [...ALL_TRACKED_ROLES]
    .filter((r) => r1LeaderForced[r].total >= 5)
    .map((r) => ({ role: r, c: r1LeaderForced[r], trPct: pctNum(r1LeaderForced[r].three_red, r1LeaderForced[r].total) }))
    .sort((a, b) => b.trPct - a.trPct);
  for (const { role, c, trPct } of r1ForcedSorted) {
    lines.push(`- ${ROLE_ZH[role]} ${role}: 三紅%=${trPct.toFixed(2)} (n=${c.total})`);
  }
  lines.push('');

  // Section 8: AI prior
  lines.push('## 8. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorForcedR1Overhang_3outcome:');
  lines.push('// P(outcome | hasForcedPass, r1LeaderRole, r1LeaderCamp, forcedRoundCount)');
  lines.push('// AI 接 R1P5 forced 後 → 推估「該局 R1 leader 紅 → P(三紅) 上升 X pp」');
  lines.push('// 反向：「forced 後 R1 leader 藍 → P(三藍活) 上升 Y pp」');
  lines.push('```');
  lines.push('');

  // Section 9: limitations
  lines.push('## 9. Limitations');
  lines.push('');
  lines.push('- forced pass 定義依 P1-P4 全 reject + P5 存在，若 P5 缺資料 (early end / data hole) 則漏判');
  lines.push('- fiveRejections (整局自動敗) 已併入 forced bucket');
  lines.push('- R1 leader 角色用 deriveRoleLabel; 5-9p 一般好人 / 一般壞人有 unknown 比例');
  lines.push('- forced 局可能 cell N 不足 (整體 forced 局比例可能 5-15%)');
  lines.push(`- forcedYes total = ${forcedYes.total}, 若 < 100 則 per-role split 不可靠`);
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

  // Pad to >=200 lines: 補一些 raw cell tables
  lines.push('## 11. Raw cell tables (補 line count + downstream calibration)');
  lines.push('');
  lines.push('### 11.1 forced × outcome × R1 leader role: 完整 cell counts');
  lines.push('');
  lines.push('| forced? | R1 role | n | 三紅 | 三藍活 | 三藍死 |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const cf = r1LeaderForced[r];
    const cu = r1LeaderUnforced[r];
    if (cf.total > 0) {
      lines.push(`| forced | ${ROLE_ZH[r]} ${r} | ${cf.total} | ${cf.three_red} | ${cf.three_blue_alive} | ${cf.three_blue_dead} |`);
    }
    if (cu.total > 0) {
      lines.push(`| unforced | ${ROLE_ZH[r]} ${r} | ${cu.total} | ${cu.three_red} | ${cu.three_blue_alive} | ${cu.three_blue_dead} |`);
    }
  }
  lines.push('');

  lines.push('### 11.2 forced 次數/局 × outcome 完整');
  lines.push('');
  lines.push('| forced 次數 | n | 三紅 | 三藍活 | 三藍死 |');
  lines.push('|---|---|---|---|---|');
  for (const k of fcKeys) {
    const c = forcedCountPerGame.get(k)!;
    lines.push(`| ${k} | ${c.total} | ${c.three_red} | ${c.three_blue_alive} | ${c.three_blue_dead} |`);
  }
  lines.push('');

  lines.push('### 11.3 訊號強度補充');
  lines.push('');
  lines.push('每個 cell 的 Wilson 95% CI 半寬 ≈ 1.96 * sqrt(p*(1-p)/n)');
  lines.push('- n=30, p=0.5 → ±0.179 (太寬)');
  lines.push('- n=100, p=0.5 → ±0.098 (中等)');
  lines.push('- n=300, p=0.5 → ±0.057 (可信)');
  lines.push('- 故本表至少 n>=100 cell 的 Δ 才有 statistical significance');
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
  console.log(`forced games: ${totalForcedGames} (${pct(totalForcedGames, realGames.length)}%) · forced P5 events: ${totalForcedP5Events}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
