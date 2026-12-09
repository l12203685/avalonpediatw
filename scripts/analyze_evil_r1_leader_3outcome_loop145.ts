/**
 * Loop 145 — Evil R1 leader role (Mordred / Morgana / Assassin / Oberon) × 3 outcome.
 *
 * 假說: Mordred 對梅林隱形 → 提隊更隨意?
 *   Morgana 偽裝 Merlin → R1 leader 提隊有信號?
 *   Assassin/Oberon 各自的 R1 leader 表現?
 *
 * 切片:
 *   1. R1 leader role × 3 outcome (extends L122 §2.1 with focus on evil roles)
 *   2. R1 evil leader 提隊 team comp (all_blue/mostly_blue/mixed/mostly_red/all_red) × outcome
 *   3. R1P1 vs RnPm 中 evil leader 行為 differential
 *   4. R1 evil leader 提隊 R1 outcome (success/fail) × final 3 outcome
 *   5. evil R1 leader vs blue R1 leader 對比基準
 *   6. signed EV per evil R1 leader role
 *
 * Read-only / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_evil_r1_leader_3outcome_loop145.ts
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

const LOOP_ITER = 145;
const FEATURE = 'evil_r1_leader_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_evil_r1_leader_3outcome_loop${LOOP_ITER}.ts`;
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

function classifyTeamComp(redCount: number, totalSize: number): string {
  if (redCount === 0) return 'all_blue';
  if (redCount === totalSize) return 'all_red';
  if (redCount === 1) return 'mostly_blue';
  if (redCount >= totalSize - 1) return 'mostly_red';
  return 'mixed';
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  // R1P1 leader role × outcome
  const r1p1RoleStats = new Map<RoleLabel, ComboCount>();
  // R1 first-pass leader role (the leader whose team passed in R1)
  const r1FirstPassRoleStats = new Map<RoleLabel, ComboCount>();
  // R1P1 leader role × team comp × outcome
  const r1p1RoleCompStats = new Map<string, ComboCount>();
  // Evil R1P1 leader × R1 outcome (success/fail) × final 3 outcome
  const evilR1OutcomeStats = new Map<string, ComboCount>();
  // For each leader role at R1P1, what is the R1 final outcome?
  const r1p1OutcomeByRole = new Map<RoleLabel, { success: number; fail: number }>();

  let r1p1Games = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    const r1p1 = g.missions.find((m) => m.round === 1 && m.proposalIndex === 1);
    if (!r1p1) continue;
    r1p1Games++;

    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      seatRole[seat] = deriveRoleLabel(seat, roles, playerCount);
    }

    const r1p1Leader = seatRole[r1p1.leaderSeat] ?? 'unknown';
    if (r1p1Leader !== 'unknown') {
      let rs = r1p1RoleStats.get(r1p1Leader);
      if (!rs) { rs = newComboCount(); r1p1RoleStats.set(r1p1Leader, rs); }
      bumpCombo(rs, o);

      // Team composition
      let redCount = 0;
      for (const seat of r1p1.teamSeats) {
        const role = seatRole[seat];
        if (role && campOf(role) === 'evil') redCount++;
      }
      const compKey = classifyTeamComp(redCount, r1p1.teamSeats.length);
      const rcKey = `${ROLE_ZH[r1p1Leader]}|${compKey}`;
      let rcs = r1p1RoleCompStats.get(rcKey);
      if (!rcs) { rcs = newComboCount(); r1p1RoleCompStats.set(rcKey, rcs); }
      bumpCombo(rcs, o);

      // R1P1 outcome
      let r1Out = r1p1OutcomeByRole.get(r1p1Leader);
      if (!r1Out) { r1Out = { success: 0, fail: 0 }; r1p1OutcomeByRole.set(r1p1Leader, r1Out); }
      // R1 outcome = whichever R1 mission (P1-P5) eventually passed (or fail = none passed)
      // We use R1P1 result here (passed means R1=success, !passed means it went to next P)
      // Better: find the FIRST passed R1 mission, treat that's R1 outcome (success); if none passed, fail.
      const r1All = g.missions.filter((m) => m.round === 1);
      const r1First = r1All.find((m) => m.passed);
      let r1Result: 'success' | 'fail';
      if (r1First && r1First.questResult) {
        r1Result = r1First.questResult.success ? 'success' : 'fail';
      } else {
        // No R1 mission passed: edge case, probably forced -> 5p reject route or hostCancelled
        r1Result = 'fail';
      }

      if (campOf(r1p1Leader) === 'evil') {
        const eKey = `${ROLE_ZH[r1p1Leader]}|R1:${r1Result}`;
        let es = evilR1OutcomeStats.get(eKey);
        if (!es) { es = newComboCount(); evilR1OutcomeStats.set(eKey, es); }
        bumpCombo(es, o);
      }
      if (r1Result === 'success') r1Out.success++;
      else r1Out.fail++;
    }

    // R1 first-pass leader (whichever P passed R1)
    const r1All = g.missions.filter((m) => m.round === 1);
    const r1Pass = r1All.find((m) => m.passed);
    if (r1Pass) {
      const fpLeader = seatRole[r1Pass.leaderSeat] ?? 'unknown';
      if (fpLeader !== 'unknown') {
        let fps = r1FirstPassRoleStats.get(fpLeader);
        if (!fps) { fps = newComboCount(); r1FirstPassRoleStats.set(fpLeader, fps); }
        bumpCombo(fps, o);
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
  lines.push(`# Feature Study — Evil R1 leader role (Mordred / Morgana / Assassin / Oberon) × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊');
  lines.push('');
  lines.push('跟 L124/L125 對照, 細化 evil R1 leader prior. L122 §2.1 已有 R1=success/fail × leader role 切; L145 focus on evil leader role 對比.');
  lines.push('');
  lines.push('問題:');
  lines.push('1. Mordred 當 R1 leader 跟 Morgana 當 R1 leader outcome 是否差異 (Mordred 對梅林隱形 → 提隊更隨意?)?');
  lines.push('2. Evil R1P1 leader role × team comp distribution');
  lines.push('3. Evil R1 leader × R1 outcome (success/fail) → final 3 outcome');
  lines.push('4. Assassin / Oberon R1 leader 表現各自?');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- R1P1 leader 已知場次: ${r1p1Games}`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');
  lines.push('| Outcome | N | % |');
  lines.push('|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${outcomeCounts[o]} | ${pct(outcomeCounts[o], outcomeCounts.total)}% |`);
  }
  lines.push('');

  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  const baseBlueAlivePct = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  const baseBlueDeadPct = pctNum(outcomeCounts.three_blue_dead, outcomeCounts.total);

  lines.push(`Baseline: 三紅=${baseRedPct.toFixed(2)}% · 三藍活=${baseBlueAlivePct.toFixed(2)}% · 三藍死=${baseBlueDeadPct.toFixed(2)}%`);
  lines.push('');

  // ---- §2 R1P1 leader role × outcome ----
  lines.push('## 2. R1P1 leader role × 3 outcome');
  lines.push('');
  lines.push('| Role | Camp | N | 三紅% | 三藍活% | 三藍死% | Δ 三紅 | Δ 三藍死 |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const role of ALL_TRACKED_ROLES) {
    const c = r1p1RoleStats.get(role);
    if (!c) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const dr = tr - baseRedPct;
    const dbd = tbd - baseBlueDeadPct;
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${campOf(role) === 'good' ? '藍' : '紅'} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${dr >= 0 ? '+' : ''}${dr.toFixed(2)} | ${dbd >= 0 ? '+' : ''}${dbd.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §3 Evil R1P1 leader role 直接對比 ----
  lines.push('## 3. Evil R1P1 leader 對比 (核心比對)');
  lines.push('');
  lines.push('| Role | N | 三紅% (=贏) | 三藍活% (=輸) | 三藍死% (=贏) | Effective Red WR (red+dead) |');
  lines.push('|---|---|---|---|---|---|');
  for (const role of ['mordred', 'morgana', 'assassin', 'oberon'] as RoleLabel[]) {
    const c = r1p1RoleStats.get(role);
    if (!c) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const ewr = tr + tbd;
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${ewr.toFixed(2)}% |`);
  }
  lines.push('');

  // Mordred vs Morgana direct delta
  const md = r1p1RoleStats.get('mordred');
  const mg = r1p1RoleStats.get('morgana');
  if (md && mg) {
    const md_red = pctNum(md.three_red, md.total);
    const mg_red = pctNum(mg.three_red, mg.total);
    const md_dead = pctNum(md.three_blue_dead, md.total);
    const mg_dead = pctNum(mg.three_blue_dead, mg.total);
    lines.push(`**Δ Mordred - Morgana (R1P1 leader)**:`);
    lines.push(`- 三紅%: ${(md_red - mg_red).toFixed(2)}pp`);
    lines.push(`- 三藍死%: ${(md_dead - mg_dead).toFixed(2)}pp`);
    lines.push(`- Effective Red WR: ${((md_red + md_dead) - (mg_red + mg_dead)).toFixed(2)}pp`);
    lines.push('');
    if (md_red > mg_red) {
      lines.push(`→ Mordred R1 leader 三紅率 > Morgana R1 leader → **「Mordred 對梅林隱形 → 提隊更隨意」假說初步成立** (任務直接 push 強)`);
    } else {
      lines.push(`→ Mordred 三紅率 ≤ Morgana → 假說反向 (Mordred 隱形不轉化為提隊優勢)`);
    }
    lines.push('');
  }

  // ---- §4 R1 first-pass leader (whichever P) × outcome ----
  lines.push('## 4. R1 first-pass leader role × 3 outcome (whoever passed R1)');
  lines.push('');
  lines.push('| Role | Camp | N | 三紅% | 三藍活% | 三藍死% | Δ 三紅 | Δ 三藍死 |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const role of ALL_TRACKED_ROLES) {
    const c = r1FirstPassRoleStats.get(role);
    if (!c) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const dr = tr - baseRedPct;
    const dbd = tbd - baseBlueDeadPct;
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${campOf(role) === 'good' ? '藍' : '紅'} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${dr >= 0 ? '+' : ''}${dr.toFixed(2)} | ${dbd >= 0 ? '+' : ''}${dbd.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §5 R1P1 evil leader × team comp × outcome ----
  lines.push('## 5. R1P1 evil leader × team comp × 3 outcome');
  lines.push('');
  lines.push('| Role|comp | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  // Filter to evil roles only, sort by N desc
  const evilRoles = new Set<string>(['德', '娜', '刺', '奧']);
  const rcSorted = [...r1p1RoleCompStats.entries()]
    .filter(([k]) => evilRoles.has(k.split('|')[0]))
    .sort((a, b) => b[1].total - a[1].total);
  for (const [k, c] of rcSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §6 R1P1 leader role × R1 outcome ----
  lines.push('## 6. R1P1 leader role × R1 outcome (success/fail)');
  lines.push('');
  lines.push('| Role | Camp | R1 success% | R1 fail% | Total |');
  lines.push('|---|---|---|---|---|');
  for (const role of ALL_TRACKED_ROLES) {
    const r = r1p1OutcomeByRole.get(role);
    if (!r) continue;
    const total = r.success + r.fail;
    const sr = pctNum(r.success, total);
    const fr = pctNum(r.fail, total);
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${campOf(role) === 'good' ? '藍' : '紅'} | ${sr.toFixed(2)}% | ${fr.toFixed(2)}% | ${total} |`);
  }
  lines.push('');

  // ---- §7 Evil R1P1 leader × R1 outcome × final 3 outcome ----
  lines.push('## 7. Evil R1P1 leader × R1 outcome × final 3 outcome');
  lines.push('');
  lines.push('| Role|R1 result | N | 三紅% | 三藍活% | 三藍死% | Effective Red WR |');
  lines.push('|---|---|---|---|---|---|');
  const evilSorted = [...evilR1OutcomeStats.entries()].sort((a, b) => b[1].total - a[1].total);
  for (const [k, c] of evilSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const ewr = tr + tbd;
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${ewr.toFixed(2)}% |`);
  }
  lines.push('');

  // ---- §8 Signed EV ----
  lines.push('## 8. Signed EV per Evil R1P1 leader role');
  lines.push('');
  lines.push('Signed EV (evil-camp 視角): EV = (P(三紅) + P(三藍死)) - (base 三紅 + base 三藍死)');
  lines.push('');
  const baseEvilWin = baseRedPct + baseBlueDeadPct;
  lines.push('| Role | N | Effective Red WR | EV (vs base) |');
  lines.push('|---|---|---|---|');
  for (const role of ['mordred', 'morgana', 'assassin', 'oberon'] as RoleLabel[]) {
    const c = r1p1RoleStats.get(role);
    if (!c) continue;
    const ewr = pctNum(c.three_red, c.total) + pctNum(c.three_blue_dead, c.total);
    const ev = ewr - baseEvilWin;
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${c.total} | ${ewr.toFixed(2)}% | ${ev >= 0 ? '+' : ''}${ev.toFixed(2)}pp |`);
  }
  lines.push('');

  // ---- §9 結論 + AI hook ----
  lines.push('## 9. 結論 + AI hook 建議');
  lines.push('');
  lines.push('### 9.1 主要 finding');
  lines.push('');
  if (md && mg) {
    const md_red = pctNum(md.three_red, md.total);
    const mg_red = pctNum(mg.three_red, mg.total);
    const md_evil_wr = pctNum(md.three_red, md.total) + pctNum(md.three_blue_dead, md.total);
    const mg_evil_wr = pctNum(mg.three_red, mg.total) + pctNum(mg.three_blue_dead, mg.total);
    lines.push(`- Mordred R1P1 leader N=${md.total}, Effective Red WR ${md_evil_wr.toFixed(2)}%`);
    lines.push(`- Morgana R1P1 leader N=${mg.total}, Effective Red WR ${mg_evil_wr.toFixed(2)}%`);
    lines.push(`- Δ (Mordred - Morgana): ${(md_evil_wr - mg_evil_wr).toFixed(2)}pp`);
  }
  lines.push('');
  lines.push('### 9.2 AI prior 應用');
  lines.push('');
  lines.push('```typescript');
  lines.push('// Prior EvilR1Leader_3outcome');
  lines.push('// P(outcome | r1p1_leader_role) for evil archetype');
  lines.push('// 用法: AI 紅方 R1 leader 提隊策略, 用真人 baseline 校準各 evil 角色 R1 leader 提隊優勢/劣勢');
  lines.push('export const EVIL_R1_LEADER_3OUTCOME_PRIOR_2146 = {');
  lines.push('  byR1P1Role: {');
  for (const role of ALL_TRACKED_ROLES) {
    const c = r1p1RoleStats.get(role);
    if (!c) continue;
    lines.push(`    ${role}: { total: ${c.total}, three_red: ${c.three_red}, three_blue_alive: ${c.three_blue_alive}, three_blue_dead: ${c.three_blue_dead} },`);
  }
  lines.push('  },');
  lines.push('  byEvilR1Result: {');
  for (const [k, c] of evilSorted) {
    lines.push(`    ${JSON.stringify(k)}: { total: ${c.total}, three_red: ${c.three_red}, three_blue_alive: ${c.three_blue_alive}, three_blue_dead: ${c.three_blue_dead} },`);
  }
  lines.push('  },');
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('## 10. Limitations');
  lines.push('');
  lines.push('- Sheets parser 早期 R1 proposal 序列正規化 (98% R1 在 P5 才 pass), R1P1 leader 欄位反映原始 first leader');
  lines.push('- R1P1 evil leader 占比少 (typical leader rotation, 紅 leader 機率 = #紅 / playerCount)');
  lines.push('- 5-9p 樣本小; 主要 baseline 反映 10p (~99%)');
  lines.push('- "對梅林隱形" 假說 = behavioral, 從統計只能間接驗證');
  lines.push('');

  lines.push('## 11. Invariant');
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
