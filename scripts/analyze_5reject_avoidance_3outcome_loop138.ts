/**
 * Loop 138 — 5-rejection avoidance × 3 outcome.
 *
 * Edward 2026-04-26 v7 voting batch.
 *
 * 假說：接近 5-reject 時 (4-th proposal in round)，玩家會更妥協投通過。
 * 藍方更妥協 (避免 auto fail = 一輪計入失敗)，紅方反向 (希望 5-reject 觸發 auto fail
 * 等同壞人贏該 round)。
 *
 * 注意 Avalon 規則: 5-reject in same round = 該 round 失敗 (任務 auto fail，計入紅方)，
 * 故藍方應急著過、紅方反而樂於拉到 P5。
 *
 * 定義：
 *   - per (proposal_index in round) × per role × outcome — approve rate
 *   - 重點 cell: pidx=4 (4-th proposal, 即 P4) — 距離 auto-fail 一步
 *   - 對比 pidx=1 vs pidx=4 vs pidx=5 (P5 強制過 unique)
 *
 * AI hook: 4-th proposal 階段 AI 可調行為 prior (藍 approve↑, 紅 approve↓)
 *
 * Output: features_study_5reject_avoidance_3outcome_loop138.md
 *
 * Read-only Firestore.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_5reject_avoidance_3outcome_loop138.ts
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

const LOOP_ITER = 138;
const FEATURE = '5reject_avoidance';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_5reject_avoidance_3outcome_loop${LOOP_ITER}.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_3outcome_loop${LOOP_ITER}.md`;

interface ApproveCounts {
  votes: number;
  approves: number;
  byOutcome: Record<Outcome3, { votes: number; approves: number }>;
}

function newAC(): ApproveCounts {
  return {
    votes: 0, approves: 0,
    byOutcome: {
      three_red: { votes: 0, approves: 0 },
      three_blue_alive: { votes: 0, approves: 0 },
      three_blue_dead: { votes: 0, approves: 0 },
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

  // perRole × pidx (1..5) × outcome — approve rate
  const perRolePidx: Record<RoleLabel, Record<number, ApproveCounts>> = {} as any;
  for (const r of ALL_TRACKED_ROLES) {
    perRolePidx[r] = {};
    for (let p = 1; p <= 5; p++) perRolePidx[r][p] = newAC();
  }

  // perCamp × pidx × outcome
  const blueCampPidx: Record<number, ApproveCounts> = {};
  const redCampPidx: Record<number, ApproveCounts> = {};
  for (let p = 1; p <= 5; p++) {
    blueCampPidx[p] = newAC();
    redCampPidx[p] = newAC();
  }

  // P4 specifically focused — 4-th proposal voter behavior split by team membership
  // (是否在 team 上 → 該玩家 approve rate 是否變了)
  // P_k: leader's team; voter on-team vs off-team approve rate at pidx=4
  type OnOff = { on: { votes: number; approves: number }; off: { votes: number; approves: number } };
  const p4ByCampOnOff: Record<'blue' | 'red', Record<Outcome3, OnOff>> = {
    blue: { three_red: { on: { votes: 0, approves: 0 }, off: { votes: 0, approves: 0 } },
            three_blue_alive: { on: { votes: 0, approves: 0 }, off: { votes: 0, approves: 0 } },
            three_blue_dead: { on: { votes: 0, approves: 0 }, off: { votes: 0, approves: 0 } } },
    red:  { three_red: { on: { votes: 0, approves: 0 }, off: { votes: 0, approves: 0 } },
            three_blue_alive: { on: { votes: 0, approves: 0 }, off: { votes: 0, approves: 0 } },
            three_blue_dead: { on: { votes: 0, approves: 0 }, off: { votes: 0, approves: 0 } } },
  };

  // Round-level pass rate at pidx=4 by outcome (proposal level not voter level)
  const p4PassByOutcome: Record<Outcome3, { proposals: number; passes: number }> = {
    three_red: { proposals: 0, passes: 0 },
    three_blue_alive: { proposals: 0, passes: 0 },
    three_blue_dead: { proposals: 0, passes: 0 },
  };

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    const seatCamp: ('blue' | 'red' | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const r = deriveRoleLabel(seat, roles, playerCount);
      seatRole[seat] = r;
      const c = campOf(r);
      seatCamp[seat] = c === 'good' ? 'blue' : c === 'evil' ? 'red' : null;
    }

    if (!g.missions) continue;
    for (const m of g.missions) {
      if (!m.votes) continue;
      const pidx = m.proposalIndex;
      if (pidx < 1 || pidx > 5) continue;
      const teamSet = new Set(m.teamSeats);

      if (pidx === 4) {
        p4PassByOutcome[o].proposals++;
        if (m.passed) p4PassByOutcome[o].passes++;
      }

      for (let seat = 1; seat <= 10; seat++) {
        const v = m.votes[seat - 1];
        if (v !== 'approve' && v !== 'reject') continue;
        const role = seatRole[seat];
        if (!role || role === 'unknown') continue;
        const camp = seatCamp[seat];

        const slot = perRolePidx[role][pidx];
        slot.votes++;
        slot.byOutcome[o].votes++;
        if (v === 'approve') {
          slot.approves++;
          slot.byOutcome[o].approves++;
        }

        if (camp === 'blue') {
          blueCampPidx[pidx].votes++;
          blueCampPidx[pidx].byOutcome[o].votes++;
          if (v === 'approve') {
            blueCampPidx[pidx].approves++;
            blueCampPidx[pidx].byOutcome[o].approves++;
          }
        } else if (camp === 'red') {
          redCampPidx[pidx].votes++;
          redCampPidx[pidx].byOutcome[o].votes++;
          if (v === 'approve') {
            redCampPidx[pidx].approves++;
            redCampPidx[pidx].byOutcome[o].approves++;
          }
        }

        if (pidx === 4 && camp !== null) {
          const onOff = p4ByCampOnOff[camp][o];
          const slot2 = teamSet.has(seat) ? onOff.on : onOff.off;
          slot2.votes++;
          if (v === 'approve') slot2.approves++;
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
  lines.push(`# Feature Study — 5-rejection avoidance × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-26 v7 voting directive');
  lines.push('');
  lines.push('「5-reject avoidance」定義：');
  lines.push('- 距 5-reject 越近 (P4) 玩家越急著過 → approve rate 上升');
  lines.push('- 藍方應 P4 approve% > P1; 紅方應 P4 approve% ≈ P1 或下降 (希望觸發 auto-fail)');
  lines.push('');
  lines.push('問題：');
  lines.push('1. 藍方 P4 approve% > 紅方 P4 approve%？');
  lines.push('2. 紅方 P4 approve% < 紅方 P1 approve%？(故意不過)');
  lines.push('3. P4 pass% 在三紅局 vs 三藍局 vs 三藍死哪邊高？');
  lines.push('4. P4 on-team vs off-team approve rate (紅方 off-team approve = 外白)');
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

  // Section 2: per camp × pidx approve rate
  lines.push('## 2. Per camp × pidx — approve rate');
  lines.push('');
  lines.push('| Camp | pidx | votes | approve% | 三紅 votes | 三紅 approve% | 三藍活 votes | 三藍活 approve% | 三藍死 votes | 三藍死 approve% |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const [label, agg] of [['藍方', blueCampPidx], ['紅方', redCampPidx]] as const) {
    for (let p = 1; p <= 5; p++) {
      const c = agg[p];
      const tr = c.byOutcome.three_red;
      const tba = c.byOutcome.three_blue_alive;
      const tbd = c.byOutcome.three_blue_dead;
      lines.push(`| ${label} | P${p} | ${c.votes} | ${pct(c.approves, c.votes)}% | ${tr.votes} | ${pct(tr.approves, tr.votes)}% | ${tba.votes} | ${pct(tba.approves, tba.votes)}% | ${tbd.votes} | ${pct(tbd.approves, tbd.votes)}% |`);
    }
  }
  lines.push('');

  // Section 3: per role × pidx approve rate (focus P1, P4)
  lines.push('## 3. Per role × pidx — approve rate (focus P1, P4)');
  lines.push('');
  lines.push('| 角色 | P1 votes | P1 approve% | P4 votes | P4 approve% | Δ (P4 - P1) |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const p1 = perRolePidx[r][1];
    const p4 = perRolePidx[r][4];
    if (p1.votes < 50 || p4.votes < 50) continue;
    const p1Rate = pctNum(p1.approves, p1.votes);
    const p4Rate = pctNum(p4.approves, p4.votes);
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${p1.votes} | ${p1Rate.toFixed(2)}% | ${p4.votes} | ${p4Rate.toFixed(2)}% | ${(p4Rate - p1Rate) >= 0 ? '+' : ''}${(p4Rate - p1Rate).toFixed(2)} |`);
  }
  lines.push('');

  // Section 4: per role × P4 × outcome
  lines.push('## 4. Per role × P4 × outcome');
  lines.push('');
  lines.push('| 角色 | P4 三紅 approve% | P4 三藍活 approve% | P4 三藍死 approve% |');
  lines.push('|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const p4 = perRolePidx[r][4];
    if (p4.votes < 50) continue;
    const tr = p4.byOutcome.three_red;
    const tba = p4.byOutcome.three_blue_alive;
    const tbd = p4.byOutcome.three_blue_dead;
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${pct(tr.approves, tr.votes)}% (n=${tr.votes}) | ${pct(tba.approves, tba.votes)}% (n=${tba.votes}) | ${pct(tbd.approves, tbd.votes)}% (n=${tbd.votes}) |`);
  }
  lines.push('');

  // Section 5: P4 pass rate per outcome
  lines.push('## 5. P4 pass rate per outcome');
  lines.push('');
  lines.push('| Outcome | P4 proposals | P4 pass% |');
  lines.push('|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    const p4 = p4PassByOutcome[o];
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${p4.proposals} | ${pct(p4.passes, p4.proposals)}% |`);
  }
  lines.push('');

  // Section 6: P4 on-team vs off-team approve rate
  lines.push('## 6. P4 on-team vs off-team approve rate × 3 outcome');
  lines.push('');
  lines.push('| Camp | Outcome | on-team votes | on-team approve% | off-team votes | off-team approve% | 內黑率 (1-on%) | 外白率 (off%) |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const camp of ['blue', 'red'] as const) {
    for (const o of OUTCOME3_ORDER) {
      const onOff = p4ByCampOnOff[camp][o];
      const onAppPct = pctNum(onOff.on.approves, onOff.on.votes);
      const offAppPct = pctNum(onOff.off.approves, onOff.off.votes);
      lines.push(`| ${camp === 'blue' ? '藍方' : '紅方'} | ${OUTCOME3_LABELS[o]} | ${onOff.on.votes} | ${onAppPct.toFixed(2)}% | ${onOff.off.votes} | ${offAppPct.toFixed(2)}% | ${(100 - onAppPct).toFixed(2)}% | ${offAppPct.toFixed(2)}% |`);
    }
  }
  lines.push('');

  // Section 7: signed EV
  lines.push('## 7. Signed EV (P4 approve% in 三紅 vs 三藍合 by role)');
  lines.push('');
  lines.push('signed_EV = approve% in 三藍合 - approve% in 三紅 (positive = 妥協 = 藍信號)');
  lines.push('');
  lines.push('| 角色 | P4 三紅 approve% | P4 三藍合 approve% | signed_EV (pp) |');
  lines.push('|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const p4 = perRolePidx[r][4];
    if (p4.votes < 50) continue;
    const trA = pctNum(p4.byOutcome.three_red.approves, p4.byOutcome.three_red.votes);
    const blueV = p4.byOutcome.three_blue_alive.votes + p4.byOutcome.three_blue_dead.votes;
    const blueA = p4.byOutcome.three_blue_alive.approves + p4.byOutcome.three_blue_dead.approves;
    const tBlueA = pctNum(blueA, blueV);
    const ev = tBlueA - trA;
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${trA.toFixed(2)}% | ${tBlueA.toFixed(2)}% | ${ev >= 0 ? '+' : ''}${ev.toFixed(2)} |`);
  }
  lines.push('');

  // Section 8: insights
  lines.push('## 8. 關鍵 insights');
  lines.push('');

  lines.push('### 8.1 藍 vs 紅 在 P1 vs P4 approve rate');
  lines.push('');
  const blueP1 = pctNum(blueCampPidx[1].approves, blueCampPidx[1].votes);
  const blueP4 = pctNum(blueCampPidx[4].approves, blueCampPidx[4].votes);
  const redP1 = pctNum(redCampPidx[1].approves, redCampPidx[1].votes);
  const redP4 = pctNum(redCampPidx[4].approves, redCampPidx[4].votes);
  lines.push(`藍方: P1=${blueP1.toFixed(2)}% → P4=${blueP4.toFixed(2)}% (Δ ${(blueP4 - blueP1).toFixed(2)} pp)`);
  lines.push(`紅方: P1=${redP1.toFixed(2)}% → P4=${redP4.toFixed(2)}% (Δ ${(redP4 - redP1).toFixed(2)} pp)`);
  lines.push(`P4 藍-紅 approve% 差: ${(blueP4 - redP4).toFixed(2)} pp`);
  lines.push('');

  lines.push('### 8.2 P4 pass rate 三紅 vs 三藍 (這是 round-level)');
  lines.push('');
  for (const o of OUTCOME3_ORDER) {
    const p4 = p4PassByOutcome[o];
    lines.push(`${OUTCOME3_LABELS[o]}: P4 pass%=${pct(p4.passes, p4.proposals)}% (n=${p4.proposals})`);
  }
  lines.push('');

  // Section 9: AI prior schema
  lines.push('## 9. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// Prior5RejectAvoidance_3outcome:');
  lines.push('// P(approve | role, pidx) — at pidx=4 critical');
  lines.push('// AI hook:');
  lines.push('// - 藍方 AI 在 P4 應提 approve baseline (avoid auto-fail)');
  lines.push('// - 紅方 AI 在 P4 應降 approve (希望 5-reject)');
  lines.push('// - 觀察 mode: AI 看到「該 seat P4 reject 但 P1 approve」 → 紅嫌疑');
  lines.push('// - 模仿 mode: AI 紅方 P4 應主動 reject 製造混亂');
  lines.push('```');
  lines.push('');

  // Section 10: limitations
  lines.push('## 10. Limitations');
  lines.push('');
  lines.push('- P5 為強制過 → P5 approve% 接近 100% 沒對比意義');
  lines.push('- pidx=4 在 R1 因 Sheets normalization 樣本特殊 (R1 P4 多為 reject)');
  lines.push('- on-team vs off-team 差異反映「投自己人」 vs 「投別人」自然偏差');
  lines.push('- deriveRoleLabel 對 5-9p 一般忠不可靠');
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
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
