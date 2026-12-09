/**
 * Loop 140 — 隊長提名包含自己 (leader self-include) × 3 outcome.
 *
 * Edward 2026-04-26 v7 voting batch.
 *
 * 假說：隊長提名包含自己 = self-confident。紅方 R1 leader 包含自己機率應 < 藍方
 * (避免被觀察 = 紅方躲被 lake 出來；藍方信任度高敢自己上)。
 *
 * 定義：
 *   - self-include = leaderSeat ∈ teamSeats
 *   - per (round, leader_role, outcome) — self-include rate
 *
 * AI hook: AI 模仿 mode 可調紅方 leader 排自己機率，紅方傾向「躲」 = 不上 R1 隊
 *
 * Output: features_study_leader_self_include_3outcome_loop140.md
 *
 * Read-only Firestore.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_leader_self_include_3outcome_loop140.ts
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

const LOOP_ITER = 140;
const FEATURE = 'leader_self_include';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_leader_self_include_3outcome_loop${LOOP_ITER}.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_3outcome_loop${LOOP_ITER}.md`;

interface SelfIncludeCounts {
  proposals: number;
  selfIncluded: number;
  byOutcome: Record<Outcome3, { proposals: number; selfIncluded: number }>;
}
function newSI(): SelfIncludeCounts {
  return {
    proposals: 0, selfIncluded: 0,
    byOutcome: {
      three_red: { proposals: 0, selfIncluded: 0 },
      three_blue_alive: { proposals: 0, selfIncluded: 0 },
      three_blue_dead: { proposals: 0, selfIncluded: 0 },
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

  // perRole × outcome (overall — across rounds)
  const perRole: Record<RoleLabel, SelfIncludeCounts> = {} as any;
  for (const r of ALL_TRACKED_ROLES) perRole[r] = newSI();

  // perCamp × outcome
  const blueCamp = newSI();
  const redCamp = newSI();

  // perRound × camp × outcome
  type RoundCampOutcome = Record<number, Record<'blue' | 'red', SelfIncludeCounts>>;
  const perRoundCamp: RoundCampOutcome = {};
  for (let r = 1; r <= 5; r++) perRoundCamp[r] = { blue: newSI(), red: newSI() };

  // perRound × role × outcome (key signal)
  const perRoundRole: Record<number, Record<RoleLabel, SelfIncludeCounts>> = {};
  for (let r = 1; r <= 5; r++) {
    perRoundRole[r] = {} as any;
    for (const role of ALL_TRACKED_ROLES) perRoundRole[r][role] = newSI();
  }

  // R1P1 specifically — first proposal first round → strongest "early reveal" signal
  const r1p1PerRole: Record<RoleLabel, SelfIncludeCounts> = {} as any;
  for (const r of ALL_TRACKED_ROLES) r1p1PerRole[r] = newSI();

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

    if (!g.missions) continue;
    for (const m of g.missions) {
      const ldr = m.leaderSeat;
      const role = seatRole[ldr];
      if (!role || role === 'unknown') continue;
      const teamSet = new Set(m.teamSeats);
      const selfIncluded = teamSet.has(ldr);

      // perRole
      perRole[role].proposals++;
      perRole[role].byOutcome[o].proposals++;
      if (selfIncluded) {
        perRole[role].selfIncluded++;
        perRole[role].byOutcome[o].selfIncluded++;
      }

      // perCamp
      const c = campOf(role);
      const camp = c === 'good' ? blueCamp : c === 'evil' ? redCamp : null;
      const campLabel: 'blue' | 'red' | null = c === 'good' ? 'blue' : c === 'evil' ? 'red' : null;
      if (camp) {
        camp.proposals++;
        camp.byOutcome[o].proposals++;
        if (selfIncluded) {
          camp.selfIncluded++;
          camp.byOutcome[o].selfIncluded++;
        }
      }

      // perRound × camp
      if (campLabel && m.round >= 1 && m.round <= 5) {
        const rc = perRoundCamp[m.round][campLabel];
        rc.proposals++;
        rc.byOutcome[o].proposals++;
        if (selfIncluded) {
          rc.selfIncluded++;
          rc.byOutcome[o].selfIncluded++;
        }
      }

      // perRound × role
      if (m.round >= 1 && m.round <= 5) {
        const rr = perRoundRole[m.round][role];
        rr.proposals++;
        rr.byOutcome[o].proposals++;
        if (selfIncluded) {
          rr.selfIncluded++;
          rr.byOutcome[o].selfIncluded++;
        }
      }

      // R1P1
      if (m.round === 1 && m.proposalIndex === 1) {
        r1p1PerRole[role].proposals++;
        r1p1PerRole[role].byOutcome[o].proposals++;
        if (selfIncluded) {
          r1p1PerRole[role].selfIncluded++;
          r1p1PerRole[role].byOutcome[o].selfIncluded++;
        }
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

  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  const baseBaPct = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  const baseBdPct = pctNum(outcomeCounts.three_blue_dead, outcomeCounts.total);

  const lines: string[] = [];
  lines.push(fm.trimEnd());
  lines.push('');
  lines.push(`# Feature Study — 隊長提名包含自己 (leader self-include) × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-26 v7 voting directive');
  lines.push('');
  lines.push('「leader self-include」定義：');
  lines.push('- 隊長 leaderSeat 是否在 teamSeats 中 → self-included');
  lines.push('- self-rate = self-included proposals / total proposals');
  lines.push('');
  lines.push('問題：');
  lines.push('1. 紅方 leader R1 self-rate < 藍方？(紅方避免被 lake)');
  lines.push('2. 高 self-rate role 是不是藍信號？');
  lines.push('3. 紅方在三紅局 self-rate 比三藍局是否更低 (紅方躲更深)？');
  lines.push('4. R3+ matchpoint 紅方 self-rate 上升嗎 (急著翻盤)？');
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

  // Section 2: per camp overall
  lines.push('## 2. Per camp × 3 outcome — self-include rate');
  lines.push('');
  lines.push('| Camp | proposals | self-include | self% | 三紅 self% | 三藍活 self% | 三藍死 self% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const [label, agg] of [['藍方 leader', blueCamp], ['紅方 leader', redCamp]] as const) {
    const tr = agg.byOutcome.three_red;
    const tba = agg.byOutcome.three_blue_alive;
    const tbd = agg.byOutcome.three_blue_dead;
    lines.push(`| ${label} | ${agg.proposals} | ${agg.selfIncluded} | ${pct(agg.selfIncluded, agg.proposals)}% | ${pct(tr.selfIncluded, tr.proposals)}% | ${pct(tba.selfIncluded, tba.proposals)}% | ${pct(tbd.selfIncluded, tbd.proposals)}% |`);
  }
  lines.push('');

  // Section 3: per role overall
  lines.push('## 3. Per role × 3 outcome — self-include rate');
  lines.push('');
  lines.push('| 角色 | proposals | self% | 三紅 self% | 三藍活 self% | 三藍死 self% |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const c = perRole[r];
    if (c.proposals < 50) continue;
    const tr = c.byOutcome.three_red;
    const tba = c.byOutcome.three_blue_alive;
    const tbd = c.byOutcome.three_blue_dead;
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${c.proposals} | ${pct(c.selfIncluded, c.proposals)}% | ${pct(tr.selfIncluded, tr.proposals)}% | ${pct(tba.selfIncluded, tba.proposals)}% | ${pct(tbd.selfIncluded, tbd.proposals)}% |`);
  }
  lines.push('');

  // Section 4: per round × camp
  lines.push('## 4. Per round × camp — self-include rate');
  lines.push('');
  lines.push('| Round | 藍 proposals | 藍 self% | 紅 proposals | 紅 self% | Δ (藍-紅) |');
  lines.push('|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const b = perRoundCamp[r].blue;
    const rd = perRoundCamp[r].red;
    if (b.proposals < 30 || rd.proposals < 30) continue;
    const bP = pctNum(b.selfIncluded, b.proposals);
    const rP = pctNum(rd.selfIncluded, rd.proposals);
    lines.push(`| R${r} | ${b.proposals} | ${bP.toFixed(2)}% | ${rd.proposals} | ${rP.toFixed(2)}% | ${(bP - rP) >= 0 ? '+' : ''}${(bP - rP).toFixed(2)} |`);
  }
  lines.push('');

  // Section 5: R1P1 per role
  lines.push('## 5. R1P1 per role — self-include rate (early reveal)');
  lines.push('');
  lines.push('| 角色 | proposals | self% | 三紅 self% | 三藍活 self% | 三藍死 self% |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const c = r1p1PerRole[r];
    if (c.proposals < 30) continue;
    const tr = c.byOutcome.three_red;
    const tba = c.byOutcome.three_blue_alive;
    const tbd = c.byOutcome.three_blue_dead;
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${c.proposals} | ${pct(c.selfIncluded, c.proposals)}% | ${pct(tr.selfIncluded, tr.proposals)}% | ${pct(tba.selfIncluded, tba.proposals)}% | ${pct(tbd.selfIncluded, tbd.proposals)}% |`);
  }
  lines.push('');

  // Section 6: per round × role (top focus rounds)
  lines.push('## 6. Per round × role — self-include rate');
  lines.push('');
  for (let round = 1; round <= 5; round++) {
    lines.push(`### 6.R${round}`);
    lines.push('');
    lines.push('| 角色 | proposals | self% | 三紅 self% | 三藍活 self% | 三藍死 self% |');
    lines.push('|---|---|---|---|---|---|');
    for (const r of ALL_TRACKED_ROLES) {
      const c = perRoundRole[round][r];
      if (c.proposals < 30) continue;
      const tr = c.byOutcome.three_red;
      const tba = c.byOutcome.three_blue_alive;
      const tbd = c.byOutcome.three_blue_dead;
      lines.push(`| ${ROLE_ZH[r]} ${r} | ${c.proposals} | ${pct(c.selfIncluded, c.proposals)}% | ${pct(tr.selfIncluded, tr.proposals)}% | ${pct(tba.selfIncluded, tba.proposals)}% | ${pct(tbd.selfIncluded, tbd.proposals)}% |`);
    }
    lines.push('');
  }

  // Section 7: signed EV per role (R1P1)
  lines.push('## 7. Signed EV — R1P1 self-include (early reveal signal)');
  lines.push('');
  lines.push('signed_EV = self% in 三藍合 - self% in 三紅 (positive = 自信 = 藍信號)');
  lines.push('');
  lines.push('| 角色 | R1P1 self% 三紅 | R1P1 self% 三藍合 | signed_EV (pp) |');
  lines.push('|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const c = r1p1PerRole[r];
    if (c.proposals < 30) continue;
    const trS = pctNum(c.byOutcome.three_red.selfIncluded, c.byOutcome.three_red.proposals);
    const blueP = c.byOutcome.three_blue_alive.proposals + c.byOutcome.three_blue_dead.proposals;
    const blueS = c.byOutcome.three_blue_alive.selfIncluded + c.byOutcome.three_blue_dead.selfIncluded;
    const tBlueS = pctNum(blueS, blueP);
    const ev = tBlueS - trS;
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${trS.toFixed(2)}% | ${tBlueS.toFixed(2)}% | ${ev >= 0 ? '+' : ''}${ev.toFixed(2)} |`);
  }
  lines.push('');

  // Section 8: insights
  lines.push('## 8. 關鍵 insights');
  lines.push('');

  const blueOverall = pctNum(blueCamp.selfIncluded, blueCamp.proposals);
  const redOverall = pctNum(redCamp.selfIncluded, redCamp.proposals);
  lines.push('### 8.1 藍方 vs 紅方 leader self-rate 對比');
  lines.push('');
  lines.push(`藍方 leader self%: ${blueOverall.toFixed(2)}%  (n=${blueCamp.proposals})`);
  lines.push(`紅方 leader self%: ${redOverall.toFixed(2)}%  (n=${redCamp.proposals})`);
  lines.push(`Δ 藍-紅: ${(blueOverall - redOverall).toFixed(2)} pp (positive = 藍方更自信)`);
  lines.push('');

  // R1 special
  const r1B = perRoundCamp[1].blue;
  const r1R = perRoundCamp[1].red;
  if (r1B.proposals > 0 && r1R.proposals > 0) {
    const r1BP = pctNum(r1B.selfIncluded, r1B.proposals);
    const r1RP = pctNum(r1R.selfIncluded, r1R.proposals);
    lines.push('### 8.2 R1 leader self-rate 早期 reveal 對比');
    lines.push('');
    lines.push(`R1 藍方 leader: ${r1BP.toFixed(2)}% (n=${r1B.proposals})`);
    lines.push(`R1 紅方 leader: ${r1RP.toFixed(2)}% (n=${r1R.proposals})`);
    lines.push(`Δ R1 藍-紅: ${(r1BP - r1RP).toFixed(2)} pp`);
    lines.push('');
  }

  // Section 9: AI prior schema
  lines.push('## 9. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorLeaderSelfInclude_3outcome:');
  lines.push('// P(camp | leader_role, round, self_included)');
  lines.push('// AI hook:');
  lines.push('// - 觀察 mode: leader 在 R1 NOT self-include → 紅嫌疑 +X pp');
  lines.push('// - 模仿 mode: AI 紅方 R1 leader 應 NOT self-include (cover 自己), 藍方應 self-include');
  lines.push('// - 後期 (R3+) AI 紅方應反向 self-include (急著翻盤帶自己上)');
  lines.push('```');
  lines.push('');

  // Section 10: limitations
  lines.push('## 10. Limitations');
  lines.push('');
  lines.push('- 5 人局 team size 2 → leader self-include 自然偏低 (50% 機率隨意);');
  lines.push('  10 人局 team size 3+ → 自然偏高');
  lines.push('- 5-9p 一般忠 derivation 不可靠');
  lines.push('- R3+ 紅方 leader 樣本可能小 (因紅方 leader N 偏少)');
  lines.push('- 同一個玩家可能被多場記錄為 leader 多次 → 行為相關性未消');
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
  console.log(`blue leader proposals=${blueCamp.proposals} self=${blueCamp.selfIncluded} (${pct(blueCamp.selfIncluded, blueCamp.proposals)}%)`);
  console.log(`red leader proposals=${redCamp.proposals} self=${redCamp.selfIncluded} (${pct(redCamp.selfIncluded, redCamp.proposals)}%)`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
