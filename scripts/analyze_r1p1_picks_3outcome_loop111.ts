/**
 * Loop 111 — R1P1 提案組合 × 3 outcome (Edward 2026-04-25 re-cut of L88).
 *
 * Re-cut L88 (R1 P1 leader-pick combos) by 3 outcomes.
 *   - 哪些 R1P1 隊伍組合（角色組合）三紅率高？
 *   - 哪些三藍活率高？哪些三藍死率高？
 *   - 隊長角色 × 隊員組合的 outcome 偏移。
 *
 * Output: features_study_r1p1_picks_3outcome_loop111.md
 *
 * Read-only / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_r1p1_picks_3outcome_loop111.ts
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

const LOOP_ITER = 111;
const FEATURE = 'r1p1_picks_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_r1p1_picks_3outcome_loop111.ts`;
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

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  // R1P1 leader role
  const leaderRoleStats: Map<RoleLabel, ComboCount> = new Map();
  // R1P1 team composition (sorted role tuple, e.g. "loyal/loyal" or "loyal/morgana")
  const teamCompStats: Map<string, ComboCount> = new Map();
  // R1P1 #reds in team (0/1/2)
  const redInTeamStats: Map<number, ComboCount> = new Map();
  // R1P1 leader role × team red count
  const leaderTeamStats: Map<string, ComboCount> = new Map();
  // Leader seat × team seats sorted (top combos)
  const seatComboStats: Map<string, ComboCount> = new Map();
  // Leader includes self? (binary)
  const leaderIncludeSelfStats: Map<string, ComboCount> = new Map();

  // Track role × seat in R1P1 for each game (10p only for combo distribution)
  let games10p = 0;
  let gamesWithR1P1 = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);
    if (playerCount === 10) games10p++;

    const roles = g.finalResult.roles;
    if (!g.missions || g.missions.length === 0) continue;
    const r1p1 = g.missions.find((m) => m.round === 1 && m.proposalIndex === 1);
    if (!r1p1) continue;
    gamesWithR1P1++;

    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      seatRole[seat] = deriveRoleLabel(seat, roles, playerCount);
    }

    const leaderSeat = r1p1.leaderSeat;
    const leaderRole = seatRole[leaderSeat] ?? 'unknown';
    if (leaderRole !== 'unknown') {
      let s = leaderRoleStats.get(leaderRole);
      if (!s) { s = newComboCount(); leaderRoleStats.set(leaderRole, s); }
      bumpCombo(s, o);
    }

    // Team composition
    const teamRoles: RoleLabel[] = [];
    for (const ts of r1p1.teamSeats) {
      const r = seatRole[ts] ?? 'unknown';
      teamRoles.push(r);
    }
    const sortedRoles = [...teamRoles].sort();
    const compKey = sortedRoles.map((r) => ROLE_ZH[r] ?? '?').join('+');
    let cs = teamCompStats.get(compKey);
    if (!cs) { cs = newComboCount(); teamCompStats.set(compKey, cs); }
    bumpCombo(cs, o);

    // # reds in team
    const redCount = teamRoles.filter((r) => campOf(r) === 'evil').length;
    let rs = redInTeamStats.get(redCount);
    if (!rs) { rs = newComboCount(); redInTeamStats.set(redCount, rs); }
    bumpCombo(rs, o);

    // leader role × red count
    if (leaderRole !== 'unknown') {
      const leaderCamp = campOf(leaderRole);
      const leaderCampStr = leaderCamp === 'good' ? '藍' : leaderCamp === 'evil' ? '紅' : '?';
      const ltKey = `${ROLE_ZH[leaderRole]}(${leaderCampStr})|reds=${redCount}`;
      let lts = leaderTeamStats.get(ltKey);
      if (!lts) { lts = newComboCount(); leaderTeamStats.set(ltKey, lts); }
      bumpCombo(lts, o);
    }

    // Leader seat × team seats
    if (playerCount === 10) {
      const sortedTeamSeats = [...r1p1.teamSeats].sort((a, b) => a - b);
      const seatKey = `L${leaderSeat}|T${sortedTeamSeats.join(',')}`;
      let ss = seatComboStats.get(seatKey);
      if (!ss) { ss = newComboCount(); seatComboStats.set(seatKey, ss); }
      bumpCombo(ss, o);
    }

    // leader include self?
    const includeSelf = r1p1.teamSeats.includes(leaderSeat);
    const isKey = includeSelf ? 'leader_in_team' : 'leader_not_in_team';
    let iss = leaderIncludeSelfStats.get(isKey);
    if (!iss) { iss = newComboCount(); leaderIncludeSelfStats.set(isKey, iss); }
    bumpCombo(iss, o);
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
  lines.push(`# Feature Study (re-cut) — R1P1 提案組合 × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 directive');
  lines.push('');
  lines.push('Re-cut L88 (R1 P1 leader-pick combos) by 3 outcomes.');
  lines.push('問題：');
  lines.push('1. R1P1 隊長角色不同 → 三 outcome 分布有顯著差？');
  lines.push('2. R1P1 隊伍含 0 紅 / 1 紅 / 2 紅 → 三 outcome 分布如何？');
  lines.push('3. 「藍方隊長帶純藍隊」vs 「藍方隊長帶 1 紅」勝率？');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 含 R1P1 mission: ${gamesWithR1P1}`);
  lines.push(`- 10p: ${games10p}`);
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

  // Section 2: Leader role
  lines.push('## 2. R1P1 隊長角色 × 3 outcome');
  lines.push('');
  lines.push('| 隊長角色 | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const leaderRolesSorted = [...leaderRoleStats.entries()].sort((a, b) => b[1].total - a[1].total);
  for (const [role, c] of leaderRolesSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const dr = tr - baseRedPct;
    const dba = tba - baseBlueAlivePct;
    const dbd = tbd - baseBlueDeadPct;
    const fmt = (v: number, hilite: boolean): string => `${v >= 0 ? '+' : ''}${v.toFixed(2)}${hilite && Math.abs(v) >= 3 ? ' ⭐' : ''}`;
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${c.total} | ${tr.toFixed(2)} | ${fmt(dr, true)} | ${tba.toFixed(2)} | ${fmt(dba, true)} | ${tbd.toFixed(2)} | ${fmt(dbd, true)} |`);
  }
  lines.push('');

  // Section 3: Team red count
  lines.push('## 3. R1P1 隊伍紅方人數 × 3 outcome');
  lines.push('');
  lines.push('| 紅方人數 | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const redCounts = [...redInTeamStats.entries()].sort((a, b) => a[0] - b[0]);
  for (const [k, c] of redCounts) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const dr = tr - baseRedPct;
    const dba = tba - baseBlueAlivePct;
    const dbd = tbd - baseBlueDeadPct;
    const fmt = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
    lines.push(`| ${k} 紅 | ${c.total} | ${tr.toFixed(2)} | ${fmt(dr)} | ${tba.toFixed(2)} | ${fmt(dba)} | ${tbd.toFixed(2)} | ${fmt(dbd)} |`);
  }
  lines.push('');

  // Section 4: Leader role × red count
  lines.push('## 4. 隊長角色 × 隊伍紅方數 × 3 outcome（top 30 by N）');
  lines.push('');
  lines.push('| 組合 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const leaderTeamSorted = [...leaderTeamStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  for (const [k, c] of leaderTeamSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  // Section 5: Team composition
  lines.push('## 5. R1P1 隊伍角色組合 × 3 outcome（top 30 by N）');
  lines.push('');
  lines.push('| 組合 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const teamCompSorted = [...teamCompStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  for (const [k, c] of teamCompSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  // Section 6: leader include self
  lines.push('## 6. 隊長是否帶自己 × 3 outcome');
  lines.push('');
  lines.push('| 帶自己? | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  for (const [k, c] of leaderIncludeSelfStats.entries()) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  // Section 7: top seat combos
  lines.push('## 7. 10p R1P1 座位組合 × 3 outcome（top 50 by N）');
  lines.push('');
  lines.push('| Leader seat | Team seats | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|---|');
  const seatComboSorted = [...seatComboStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 50);
  for (const [k, c] of seatComboSorted) {
    const m = k.match(/^L(\d+)\|T(.+)$/);
    if (!m) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${m[1]} | ${m[2]} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 8. 顯著模式 (key insights)');
  lines.push('');
  lines.push('### 8.1 R1P1 隊伍紅方人數對 outcome 強相關度');
  lines.push('');
  const r0 = redInTeamStats.get(0);
  const r1 = redInTeamStats.get(1);
  const r2 = redInTeamStats.get(2);
  if (r0 && r1 && r2) {
    lines.push('當 R1P1 隊伍**全藍 (0 紅)**：');
    lines.push(`- 三紅率: ${pct(r0.three_red, r0.total)}% (Δ ${(pctNum(r0.three_red, r0.total) - baseRedPct).toFixed(2)})`);
    lines.push(`- 三藍活率: ${pct(r0.three_blue_alive, r0.total)}% (Δ ${(pctNum(r0.three_blue_alive, r0.total) - baseBlueAlivePct).toFixed(2)})`);
    lines.push(`- 三藍死率: ${pct(r0.three_blue_dead, r0.total)}% (Δ ${(pctNum(r0.three_blue_dead, r0.total) - baseBlueDeadPct).toFixed(2)})`);
    lines.push('');
    lines.push('當 R1P1 隊伍**含 1 紅**：');
    lines.push(`- 三紅率: ${pct(r1.three_red, r1.total)}% (Δ ${(pctNum(r1.three_red, r1.total) - baseRedPct).toFixed(2)})`);
    lines.push(`- 三藍活率: ${pct(r1.three_blue_alive, r1.total)}% (Δ ${(pctNum(r1.three_blue_alive, r1.total) - baseBlueAlivePct).toFixed(2)})`);
    lines.push(`- 三藍死率: ${pct(r1.three_blue_dead, r1.total)}% (Δ ${(pctNum(r1.three_blue_dead, r1.total) - baseBlueDeadPct).toFixed(2)})`);
    lines.push('');
    lines.push('當 R1P1 隊伍**含 2 紅**：');
    lines.push(`- 三紅率: ${pct(r2.three_red, r2.total)}% (Δ ${(pctNum(r2.three_red, r2.total) - baseRedPct).toFixed(2)})`);
    lines.push(`- 三藍活率: ${pct(r2.three_blue_alive, r2.total)}% (Δ ${(pctNum(r2.three_blue_alive, r2.total) - baseBlueAlivePct).toFixed(2)})`);
    lines.push(`- 三藍死率: ${pct(r2.three_blue_dead, r2.total)}% (Δ ${(pctNum(r2.three_blue_dead, r2.total) - baseBlueDeadPct).toFixed(2)})`);
    lines.push('');
  }

  lines.push('## 9. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorR1P1_3outcome: P(outcome | leader_role, team_red_count)');
  lines.push('// AI 是 R1P1 隊長 → 評估帶 0/1/2 紅的 P(三紅) vs P(三藍活) vs P(三藍死)');
  lines.push('// 紅方隊長偏好「2 紅 1 藍」設置三紅戰；藍方隊長若帶 0 紅 → 三紅率應顯著低');
  lines.push('```');
  lines.push('');

  lines.push('## 10. Limitations');
  lines.push('');
  lines.push('- 三藍死總體 504 場 → 部分組合 cell N 稀疏');
  lines.push('- 若隊伍 unknown 角色 → 紅藍計數可能偏差（用 deriveRoleLabel 推斷 5-9p 不可靠）');
  lines.push('');

  lines.push('## 11. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 3-outcome 拆分對齊 Edward directive');
  lines.push('');

  lines.push(`_Generated by ${SCRIPT_PATH}; loop ${LOOP_ITER}; ${dur}s runtime._`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
