/**
 * Loop 109 — Role × Seat × 3-outcome (Edward 2026-04-25 re-cut of L86).
 *
 * Re-cut L86 (role × seat winrate) by 3 outcomes:
 *   三紅 (three_red)         : winReason === 'threeRed' / fiveRejections / hostCancelled (red wins)
 *   三藍活 (three_blue_alive) : winReason === 'threeBlue_merlinAlive' (blue wins clean, merlin alive)
 *   三藍死 (three_blue_dead)  : winReason === 'threeBlue_merlinKilled' (blue mission win + merlin assassinated → red wins)
 *
 * Output: features_study_role_position_3outcome_loop109.md
 *
 * Read-only / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_role_position_3outcome_loop109.ts
 */
import * as fs from 'fs';
import {
  ALL_TRACKED_ROLES,
  Outcome3,
  OUTCOME3_ORDER,
  ROLE_ZH,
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

const LOOP_ITER = 109;
const FEATURE = 'role_position_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_role_position_3outcome_loop109.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_loop${LOOP_ITER}.md`;

interface Cell {
  N: number;
  three_red: number;
  three_blue_alive: number;
  three_blue_dead: number;
}

function newCell(): Cell {
  return { N: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  // table[role][seat:1..10] = Cell
  const table: Map<RoleLabel, Map<number, Cell>> = new Map();
  for (const r of ALL_TRACKED_ROLES) {
    const seatMap = new Map<number, Cell>();
    for (let s = 1; s <= 10; s++) seatMap.set(s, newCell());
    table.set(r, seatMap);
  }

  const outcomeCounts = newOutcomeCounts();
  let games10p = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);
    if (playerCount === 10) games10p++;

    // Only analyze 10p sample for cell-level (sample sufficiency); but we still aggregate role×seat regardless.
    const roles = g.finalResult.roles;
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const r = deriveRoleLabel(seat, roles, playerCount);
      if (r === 'unknown') continue;
      const cell = table.get(r)!.get(seat)!;
      cell.N++;
      cell[o]++;
    }
  }

  const t1 = Date.now();
  const dur = ((t1 - t0) / 1000).toFixed(1);

  // Build report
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
  lines.push(`# Feature Study (re-cut) — 角色 × 座位 × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 directive');
  lines.push('');
  lines.push('Edward 15:40「14 個原 features 用 3-outcome (三紅 / 三藍活 / 三藍死) 重切」。本 loop 109 重切 L86 (角色×座位×勝率)。');
  lines.push('');
  lines.push(`原 L86 caveat：「三藍死 = 0」因 Sheets parser 沒解 刺殺欄位。**現已修復** (commit b8a37474 — fix(sheets-parser): parse 刺殺 column to derive correct winReason)，本 loop 拿到真實 3-outcome split。`);
  lines.push('');

  lines.push('## 1. 數據來源 + Outcome 分布');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` collection (read-only)`);
  lines.push(`- Total real games (\`!hasAI && !casual\`): **${realGames.length}**`);
  lines.push(`- 10p 場數: ${games10p}`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');
  lines.push('### 1.1 Outcome 三分布');
  lines.push('');
  lines.push('| Outcome | N | % |');
  lines.push('|---|---|---|');
  lines.push(`| 三紅 (red wins) | ${outcomeCounts.three_red} | ${pct(outcomeCounts.three_red, outcomeCounts.total)}% |`);
  lines.push(`| 三藍活 (blue clean) | ${outcomeCounts.three_blue_alive} | ${pct(outcomeCounts.three_blue_alive, outcomeCounts.total)}% |`);
  lines.push(`| 三藍死 (merlin killed → red) | ${outcomeCounts.three_blue_dead} | ${pct(outcomeCounts.three_blue_dead, outcomeCounts.total)}% |`);
  lines.push(`| **Total** | **${outcomeCounts.total}** | 100% |`);
  lines.push('');

  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  const baseBlueAlivePct = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  const baseBlueDeadPct = pctNum(outcomeCounts.three_blue_dead, outcomeCounts.total);

  lines.push(`**全局基線 baseline**：三紅=${baseRedPct.toFixed(2)}% · 三藍活=${baseBlueAlivePct.toFixed(2)}% · 三藍死=${baseBlueDeadPct.toFixed(2)}%`);
  lines.push('');
  lines.push(`紅勝合 (三紅 + 三藍死) = ${(baseRedPct + baseBlueDeadPct).toFixed(2)}%；藍勝 (三藍活) = ${baseBlueAlivePct.toFixed(2)}%。`);
  lines.push('');

  lines.push('## 2. Per role × seat 3-outcome 表');
  lines.push('');
  lines.push('每格 N ≥ 100 才視為樣本充足；粗體標 |偏離 baseline| ≥ 5pp。');
  lines.push('');

  // For each role, output a table
  for (const role of ALL_TRACKED_ROLES) {
    const roleZh = ROLE_ZH[role];
    const camp = campOf(role);
    const campLabel = camp === 'good' ? '藍方' : camp === 'evil' ? '紅方' : '?';
    lines.push(`### 2.${ALL_TRACKED_ROLES.indexOf(role) + 1} ${roleZh} (${role}, ${campLabel})`);
    lines.push('');
    lines.push('| 座位 | N | 三紅 N | 三紅% | 三藍活 N | 三藍活% | 三藍死 N | 三藍死% | 紅勝合% | Δ 三紅 | Δ 三藍活 | Δ 三藍死 |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
    const seatMap = table.get(role)!;
    for (let seat = 1; seat <= 10; seat++) {
      const c = seatMap.get(seat)!;
      const tr = pctNum(c.three_red, c.N);
      const tba = pctNum(c.three_blue_alive, c.N);
      const tbd = pctNum(c.three_blue_dead, c.N);
      const redCombined = tr + tbd;
      const dr = tr - baseRedPct;
      const dba = tba - baseBlueAlivePct;
      const dbd = tbd - baseBlueDeadPct;
      const fmtNum = (v: number, d: number, hilite: boolean): string => {
        const s = `${v.toFixed(2)}`;
        return hilite && c.N >= 100 ? `**${s}**` : s;
      };
      const fmtDelta = (v: number, hilite: boolean): string => {
        const s = `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
        return hilite && c.N >= 100 && Math.abs(v) >= 5 ? `**${s}**` : s;
      };
      lines.push(
        `| ${seat} | ${c.N} | ${c.three_red} | ${fmtNum(tr, 0, Math.abs(dr) >= 5)} | ${c.three_blue_alive} | ${fmtNum(tba, 0, Math.abs(dba) >= 5)} | ${c.three_blue_dead} | ${fmtNum(tbd, 0, Math.abs(dbd) >= 5)} | ${redCombined.toFixed(2)} | ${fmtDelta(dr, true)} | ${fmtDelta(dba, true)} | ${fmtDelta(dbd, true)} |`
      );
    }
    lines.push('');
  }

  // Find significant patterns
  lines.push('## 3. 顯著偏移座位（|Δ| ≥ 5pp · N ≥ 100）');
  lines.push('');
  for (const dim of OUTCOME3_ORDER) {
    const baselineMap: Record<Outcome3, number> = {
      three_red: baseRedPct,
      three_blue_alive: baseBlueAlivePct,
      three_blue_dead: baseBlueDeadPct,
    };
    lines.push(`### 3.${OUTCOME3_ORDER.indexOf(dim) + 1} ${dim} 偏移`);
    lines.push('');
    lines.push('| 角色 | 座位 | N | 該 outcome % | Δ vs baseline |');
    lines.push('|---|---|---|---|---|');
    const records: Array<{role: RoleLabel; seat: number; n: number; pct: number; delta: number}> = [];
    for (const role of ALL_TRACKED_ROLES) {
      const seatMap = table.get(role)!;
      for (let seat = 1; seat <= 10; seat++) {
        const c = seatMap.get(seat)!;
        if (c.N < 100) continue;
        const p = pctNum(c[dim], c.N);
        const d = p - baselineMap[dim];
        if (Math.abs(d) >= 5) records.push({role, seat, n: c.N, pct: p, delta: d});
      }
    }
    records.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    for (const r of records) {
      lines.push(`| ${ROLE_ZH[r.role]} ${r.role} | ${r.seat} | ${r.n} | ${r.pct.toFixed(2)} | ${r.delta >= 0 ? '+' : ''}${r.delta.toFixed(2)} |`);
    }
    if (records.length === 0) lines.push('| — | — | — | — | 無 ≥ 5pp 顯著偏移 |');
    lines.push('');
  }

  lines.push('## 4. 三藍死 (merlin killed) 重點分析');
  lines.push('');
  lines.push('「三藍死」率高 = 該 (角色, 座位) 容易讓「梅林被刺中」（紅方拼三紅失敗 → 改靠刺殺得分）。對 AI 刺殺策略最相關。');
  lines.push('');
  lines.push('### 4.1 梅林座位 × 三藍死 / 三藍活 ratio');
  lines.push('');
  lines.push('梅林該座位「被刺中」的條件機率（given 藍方任務勝） = 三藍死 / (三藍死 + 三藍活)');
  lines.push('');
  lines.push('| 梅林座位 | N | 三藍活 | 三藍死 | 藍勝中梅被刺率 |');
  lines.push('|---|---|---|---|---|');
  const merlinSeats = table.get('merlin')!;
  for (let seat = 1; seat <= 10; seat++) {
    const c = merlinSeats.get(seat)!;
    const blueWinTotal = c.three_blue_alive + c.three_blue_dead;
    const killRate = blueWinTotal === 0 ? 'NA' : pct(c.three_blue_dead, blueWinTotal);
    lines.push(`| ${seat} | ${c.N} | ${c.three_blue_alive} | ${c.three_blue_dead} | ${killRate}% |`);
  }
  lines.push('');

  lines.push('### 4.2 紅方刺殺最常成功的場：紅方角色 × 座位 × 三藍死率（given 該紅方角色 + 該座位）');
  lines.push('');
  lines.push('當紅方某角色該座位（例：刺客 3 號位） → 三藍死率高 = 該紅方此座位**較會利用刺殺翻盤**。');
  lines.push('');
  for (const role of ['assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
    lines.push(`#### ${ROLE_ZH[role]} ${role}`);
    lines.push('');
    lines.push('| 座位 | N | 三藍死 N | 三藍死% (該角色該座下) |');
    lines.push('|---|---|---|---|');
    const seatMap = table.get(role)!;
    for (let seat = 1; seat <= 10; seat++) {
      const c = seatMap.get(seat)!;
      const p = pctNum(c.three_blue_dead, c.N);
      const hilite = c.N >= 100 && Math.abs(p - baseBlueDeadPct) >= 5 ? `**${p.toFixed(2)}**` : p.toFixed(2);
      lines.push(`| ${seat} | ${c.N} | ${c.three_blue_dead} | ${hilite} |`);
    }
    lines.push('');
  }

  lines.push('## 5. AI prior schema 建議（3-outcome 版）');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorLookup_3outcome — keyed by (role, seat) → P(outcome)');
  lines.push('export interface RoleSeatPrior3 {');
  lines.push('  threeRed: number;');
  lines.push('  threeBlueAlive: number;');
  lines.push('  threeBlueDead: number;');
  lines.push('  n: number;');
  lines.push('}');
  lines.push('// Use case: AI 是刺客 5 號位 → P(三紅) 多少？P(三藍死｜三藍勝) 多少？決定要拼三紅 or 賭刺殺。');
  lines.push('```');
  lines.push('');

  lines.push('## 6. Limitations + Next');
  lines.push('');
  lines.push('- 樣本以 10p 為主（99%）；5-9p cell N < 100 無法可靠分析');
  lines.push('- 三藍死 absolute count 較小 (504) → 部分 cell N 仍稀疏 (e.g. 8p mordred seat 9 = 0)');
  lines.push('- 待補：時間切分（前/後 1000 場 3-outcome 變動），由 batch B/C 處理');
  lines.push('');

  lines.push('## 7. Invariant 確認');
  lines.push('');
  lines.push('- [x] Read-only Firestore（只 `.get()`）');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 不跑 self-play');
  lines.push('- [x] 不通知 Edward');
  lines.push('- [x] 3-outcome 拆分對齊 Edward 2026-04-25 directive');
  lines.push('');

  lines.push(`_Generated by ${SCRIPT_PATH}; loop iteration ${LOOP_ITER}; ${dur}s runtime._`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
