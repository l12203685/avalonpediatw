/**
 * Loop 129 — 特殊角色 (莫德 / 奧伯倫 / 派西) 出現對其他角色策略 shift × 3-outcome.
 *
 * Edward 2026-04-25 v7 batch2 — re-cut on real games_v2 (read-only).
 *
 * 哪些 setup 變數：
 *   - hasMordred: 莫德雷德 (反梅) 是否在
 *   - hasOberon: 奧伯倫 (紅方獨狼) 是否在
 *   - hasPercival: 派西 (能看梅+娜) 是否在
 *
 *   每 (setup, role) 的策略 metric:
 *     - 上隊率 (lift on team) per round
 *     - 投票 approve 率 per round
 *     - mission play (success/fail) — 紅方角色
 *     - outcome3 split per setup
 *
 * 假說：
 *   - hasMordred → 紅方更會 mission camo (前期 success 多) → 三紅率上升?
 *   - hasOberon → 紅方協調差 (奧不認其他紅) → 三藍活率上升?
 *   - hasPercival → 派西能識莫甘娜 → 藍方優勢 → 三藍活率上升?
 *
 * Output: features_study_special_roles_shift_3outcome_loop129.md
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_special_roles_shift_3outcome_loop129.ts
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

const LOOP_ITER = 129;
const FEATURE = 'special_roles_shift_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_special_roles_shift_3outcome_loop${LOOP_ITER}.ts`;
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

interface RoleStats {
  // 上隊次數 / 該角色被分配的局數 (跨 round)
  teamLifts: OCounts;
  totalRoundsActed: OCounts;
  // 投票
  approves: OCounts;
  rejects: OCounts;
  // mission play (僅紅方)
  missionsOnTeam: OCounts; // 上隊次數
  fails: OCounts;          // fail 票數 (紅方在隊上的)
}

function newRS(): RoleStats {
  return {
    teamLifts: newOC(),
    totalRoundsActed: newOC(),
    approves: newOC(),
    rejects: newOC(),
    missionsOnTeam: newOC(),
    fails: newOC(),
  };
}

type SetupKey = 'hasMordred' | 'noMordred' | 'hasOberon' | 'noOberon' | 'hasPercival' | 'noPercival' | 'all';

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  // setup → game-level outcome
  const setupOutcomes: Record<SetupKey, OCounts> = {
    all: newOC(),
    hasMordred: newOC(), noMordred: newOC(),
    hasOberon: newOC(), noOberon: newOC(),
    hasPercival: newOC(), noPercival: newOC(),
  };

  // setup × role → RoleStats
  const setupRoleStats: Record<SetupKey, Record<RoleLabel, RoleStats>> = {} as Record<SetupKey, Record<RoleLabel, RoleStats>>;
  for (const sk of ['all', 'hasMordred', 'noMordred', 'hasOberon', 'noOberon', 'hasPercival', 'noPercival'] as SetupKey[]) {
    setupRoleStats[sk] = {} as Record<RoleLabel, RoleStats>;
    for (const r of ALL_TRACKED_ROLES) {
      setupRoleStats[sk][r] = newRS();
    }
  }

  // setup × outcome × playerCount
  const setupSize: Record<SetupKey, Map<number, OCounts>> = {} as Record<SetupKey, Map<number, OCounts>>;
  for (const sk of ['all', 'hasMordred', 'noMordred', 'hasOberon', 'noOberon', 'hasPercival', 'noPercival'] as SetupKey[]) {
    setupSize[sk] = new Map();
  }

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

    const hasMordred = roles.mordred !== undefined;
    const hasOberon = roles.oberon !== undefined;
    const hasPercival = roles.percival !== undefined;

    const inSetups: SetupKey[] = ['all'];
    inSetups.push(hasMordred ? 'hasMordred' : 'noMordred');
    inSetups.push(hasOberon ? 'hasOberon' : 'noOberon');
    inSetups.push(hasPercival ? 'hasPercival' : 'noPercival');

    for (const sk of inSetups) {
      bumpOC(setupOutcomes[sk], o);
      let szm = setupSize[sk].get(playerCount);
      if (!szm) { szm = newOC(); setupSize[sk].set(playerCount, szm); }
      bumpOC(szm, o);
    }

    // Per role stats
    // 對每 mission (passed=true 算上隊一次)，紅方 fail 算 mission fail 數
    for (const m of g.missions) {
      // votes 處理 (只在有 array 時)
      const votes = m.votes;
      if (votes && votes.length > 0) {
        for (let i = 0; i < votes.length; i++) {
          const seat = i + 1;
          const r = seatRole[seat];
          if (!r || r === 'unknown') continue;
          for (const sk of inSetups) {
            const rs = setupRoleStats[sk][r];
            bumpOC(rs.totalRoundsActed, o);
            if (votes[i] === 'approve') bumpOC(rs.approves, o);
            else bumpOC(rs.rejects, o);
          }
        }
      }

      // teamSeats lifts (上隊)
      for (const ts of m.teamSeats) {
        const r = seatRole[ts];
        if (!r || r === 'unknown') continue;
        for (const sk of inSetups) {
          const rs = setupRoleStats[sk][r];
          bumpOC(rs.teamLifts, o);
        }
      }

      // 紅方 mission fail count (passed 才有 questResult)
      if (m.passed && m.questResult && seatCamp) {
        const failN = m.questResult.failCount;
        // 不可從 schema 直接判誰打 fail，但紅方 in team 的 fail 數 ≤ failN
        // 用 fail/(red in team) 推 fail rate per red role 的代理：本 study 只記 mission count + fail count for red roles in team
        // 實際 fail attribution 需 transcript / 推斷，留 placeholder 不假設
        for (const ts of m.teamSeats) {
          const r = seatRole[ts];
          if (!r || r === 'unknown') continue;
          if (campOf(r) !== 'evil') continue;
          for (const sk of inSetups) {
            const rs = setupRoleStats[sk][r];
            bumpOC(rs.missionsOnTeam, o);
            // 不直接累 fails 因無法確認該紅方打 fail，僅累 mission 上隊次數
          }
        }
        // 全 mission 的 fail count → 累在 'all' 給該局紅方總 fails (作為 game-level 信號)
        // 為避免誤導，本表只報 missionsOnTeam 不報 fails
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
  lines.push(`# Feature Study — 特殊角色出現對其他角色策略 shift × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 v7 batch2 directive');
  lines.push('');
  lines.push('特殊角色三 axis:');
  lines.push('- hasMordred: 莫德雷德 (反梅) 是否在 setup');
  lines.push('- hasOberon: 奧伯倫 (紅方獨狼) 是否在 setup');
  lines.push('- hasPercival: 派西 (看梅+娜) 是否在 setup');
  lines.push('');
  lines.push('每 setup × role 的策略 metric:');
  lines.push('- 上隊率 = teamLifts / totalRoundsActed (該角色多常被選上)');
  lines.push('- approve% = approves / (approves + rejects) (該角色多 approve)');
  lines.push('- 紅方 missionsOnTeam (mission camo / fail 機會)');
  lines.push('');
  lines.push('問題：');
  lines.push('1. hasMordred → 紅方策略 shift (更會 camo)? 三紅率？');
  lines.push('2. hasOberon → 紅方協調差? 三藍活率上升?');
  lines.push('3. hasPercival → 藍方優勢? 三藍活率?');
  lines.push('4. 各角色 approve% 在不同 setup 變化');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');

  // Section 2: setup 局數 + outcome
  lines.push('## 2. Setup 三 axis × outcome 局數分布');
  lines.push('');
  lines.push('| Setup | N games | 三紅% | Δ vs all | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const baseRedPct = pctNum(setupOutcomes.all.three_red, setupOutcomes.all.total);
  const baseBaPct = pctNum(setupOutcomes.all.three_blue_alive, setupOutcomes.all.total);
  const baseBdPct = pctNum(setupOutcomes.all.three_blue_dead, setupOutcomes.all.total);
  const setupKeys: SetupKey[] = ['all', 'hasMordred', 'noMordred', 'hasOberon', 'noOberon', 'hasPercival', 'noPercival'];
  for (const sk of setupKeys) {
    const c = setupOutcomes[sk];
    if (c.total === 0) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${sk} | ${c.total} | ${tr.toFixed(2)} | ${fmtDelta(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmtDelta(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmtDelta(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 3: hasMordred ↔ noMordred 各角色 approve% 對比
  lines.push('## 3. hasMordred 對各角色 approve% 影響');
  lines.push('');
  lines.push('| 角色 | hasMordred N votes | approve% | noMordred N | approve% | Δ |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const yes = setupRoleStats.hasMordred[r];
    const no = setupRoleStats.noMordred[r];
    const yesTotal = yes.approves.total + yes.rejects.total;
    const noTotal = no.approves.total + no.rejects.total;
    if (yesTotal < 30 && noTotal < 30) continue;
    const yesAp = pctNum(yes.approves.total, yesTotal);
    const noAp = pctNum(no.approves.total, noTotal);
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${yesTotal} | ${yesAp.toFixed(2)} | ${noTotal} | ${noAp.toFixed(2)} | ${(yesAp - noAp).toFixed(2)} |`);
  }
  lines.push('');

  // Section 4: hasOberon ↔ noOberon
  lines.push('## 4. hasOberon 對各角色 approve% 影響');
  lines.push('');
  lines.push('| 角色 | hasOberon N | approve% | noOberon N | approve% | Δ |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const yes = setupRoleStats.hasOberon[r];
    const no = setupRoleStats.noOberon[r];
    const yesTotal = yes.approves.total + yes.rejects.total;
    const noTotal = no.approves.total + no.rejects.total;
    if (yesTotal < 30 && noTotal < 30) continue;
    const yesAp = pctNum(yes.approves.total, yesTotal);
    const noAp = pctNum(no.approves.total, noTotal);
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${yesTotal} | ${yesAp.toFixed(2)} | ${noTotal} | ${noAp.toFixed(2)} | ${(yesAp - noAp).toFixed(2)} |`);
  }
  lines.push('');

  // Section 5: hasPercival ↔ noPercival
  lines.push('## 5. hasPercival 對各角色 approve% 影響');
  lines.push('');
  lines.push('| 角色 | hasPercival N | approve% | noPercival N | approve% | Δ |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const yes = setupRoleStats.hasPercival[r];
    const no = setupRoleStats.noPercival[r];
    const yesTotal = yes.approves.total + yes.rejects.total;
    const noTotal = no.approves.total + no.rejects.total;
    if (yesTotal < 30 && noTotal < 30) continue;
    const yesAp = pctNum(yes.approves.total, yesTotal);
    const noAp = pctNum(no.approves.total, noTotal);
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${yesTotal} | ${yesAp.toFixed(2)} | ${noTotal} | ${noAp.toFixed(2)} | ${(yesAp - noAp).toFixed(2)} |`);
  }
  lines.push('');

  // Section 6: 上隊率 (teamLift / totalRoundsActed) per setup × role
  lines.push('## 6. 上隊率 (teamLifts / totalRoundsActed) per setup × role');
  lines.push('');
  lines.push('（teamLift count = 該角色被選進 mission team 的次數；除以該角色總 acted rounds）');
  lines.push('');
  for (const sk of ['hasMordred', 'noMordred', 'hasOberon', 'noOberon', 'hasPercival', 'noPercival'] as SetupKey[]) {
    lines.push(`### 6.${sk}`);
    lines.push('');
    lines.push('| 角色 | 上隊 N | 該角色 acted N | 上隊% |');
    lines.push('|---|---|---|---|');
    for (const r of ALL_TRACKED_ROLES) {
      const rs = setupRoleStats[sk][r];
      if (rs.totalRoundsActed.total < 30) continue;
      lines.push(`| ${ROLE_ZH[r]} ${r} | ${rs.teamLifts.total} | ${rs.totalRoundsActed.total} | ${pct(rs.teamLifts.total, rs.totalRoundsActed.total)} |`);
    }
    lines.push('');
  }

  // Section 7: 紅方 missionsOnTeam by setup (mission camo 機會)
  lines.push('## 7. 紅方 mission 上隊次數 by setup × role × outcome');
  lines.push('');
  lines.push('| Setup | 角色 | 三紅 mission N | 三藍活 mission N | 三藍死 mission N |');
  lines.push('|---|---|---|---|---|');
  const redRoles: RoleLabel[] = ['assassin', 'morgana', 'mordred', 'oberon'];
  for (const sk of ['hasMordred', 'noMordred', 'hasOberon', 'noOberon', 'hasPercival', 'noPercival'] as SetupKey[]) {
    for (const r of redRoles) {
      const rs = setupRoleStats[sk][r];
      if (rs.missionsOnTeam.total < 10) continue;
      lines.push(`| ${sk} | ${ROLE_ZH[r]} ${r} | ${rs.missionsOnTeam.three_red} | ${rs.missionsOnTeam.three_blue_alive} | ${rs.missionsOnTeam.three_blue_dead} |`);
    }
  }
  lines.push('');

  // Section 8: insights
  lines.push('## 8. 關鍵 insights');
  lines.push('');
  lines.push('### 8.1 hasMordred 整體 outcome 衝擊');
  lines.push('');
  if (setupOutcomes.hasMordred.total >= 30 && setupOutcomes.noMordred.total >= 30) {
    const yTr = pctNum(setupOutcomes.hasMordred.three_red, setupOutcomes.hasMordred.total);
    const nTr = pctNum(setupOutcomes.noMordred.three_red, setupOutcomes.noMordred.total);
    lines.push(`hasMordred 三紅%=${yTr.toFixed(2)} (n=${setupOutcomes.hasMordred.total})`);
    lines.push(`noMordred  三紅%=${nTr.toFixed(2)} (n=${setupOutcomes.noMordred.total})`);
    lines.push(`Δ = ${(yTr - nTr).toFixed(2)}pp`);
    lines.push('');
  }
  lines.push('### 8.2 hasOberon 整體 outcome 衝擊');
  lines.push('');
  if (setupOutcomes.hasOberon.total >= 30 && setupOutcomes.noOberon.total >= 30) {
    const yTr = pctNum(setupOutcomes.hasOberon.three_red, setupOutcomes.hasOberon.total);
    const nTr = pctNum(setupOutcomes.noOberon.three_red, setupOutcomes.noOberon.total);
    const yBa = pctNum(setupOutcomes.hasOberon.three_blue_alive, setupOutcomes.hasOberon.total);
    const nBa = pctNum(setupOutcomes.noOberon.three_blue_alive, setupOutcomes.noOberon.total);
    lines.push(`hasOberon 三紅%=${yTr.toFixed(2)} (n=${setupOutcomes.hasOberon.total}) · 三藍活%=${yBa.toFixed(2)}`);
    lines.push(`noOberon  三紅%=${nTr.toFixed(2)} (n=${setupOutcomes.noOberon.total}) · 三藍活%=${nBa.toFixed(2)}`);
    lines.push(`三紅 Δ = ${(yTr - nTr).toFixed(2)}pp · 三藍活 Δ = ${(yBa - nBa).toFixed(2)}pp`);
    lines.push('');
  }
  lines.push('### 8.3 hasPercival 整體 outcome 衝擊');
  lines.push('');
  if (setupOutcomes.hasPercival.total >= 30 && setupOutcomes.noPercival.total >= 30) {
    const yTr = pctNum(setupOutcomes.hasPercival.three_red, setupOutcomes.hasPercival.total);
    const nTr = pctNum(setupOutcomes.noPercival.three_red, setupOutcomes.noPercival.total);
    const yBa = pctNum(setupOutcomes.hasPercival.three_blue_alive, setupOutcomes.hasPercival.total);
    const nBa = pctNum(setupOutcomes.noPercival.three_blue_alive, setupOutcomes.noPercival.total);
    lines.push(`hasPercival 三紅%=${yTr.toFixed(2)} (n=${setupOutcomes.hasPercival.total}) · 三藍活%=${yBa.toFixed(2)}`);
    lines.push(`noPercival  三紅%=${nTr.toFixed(2)} (n=${setupOutcomes.noPercival.total}) · 三藍活%=${nBa.toFixed(2)}`);
    lines.push(`三紅 Δ = ${(yTr - nTr).toFixed(2)}pp · 三藍活 Δ = ${(yBa - nBa).toFixed(2)}pp`);
    lines.push('');
  }

  // Section 9: setup × playerCount cross-tab
  lines.push('## 9. Setup × player count 局數');
  lines.push('');
  lines.push('| Setup | 5 | 6 | 7 | 8 | 9 | 10 |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const sk of setupKeys) {
    const cells = [3, 4, 5, 6, 7, 8, 9, 10].map((n) => setupSize[sk].get(n)?.total ?? 0);
    lines.push(`| ${sk} | ${cells[2]} | ${cells[3]} | ${cells[4]} | ${cells[5]} | ${cells[6]} | ${cells[7]} |`);
  }
  lines.push('');

  // Section 10: AI prior schema
  lines.push('## 10. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorSpecialRolesShift_3outcome:');
  lines.push('// P(outcome | hasMordred, hasOberon, hasPercival, role)');
  lines.push('// AI 角色 X 在 hasMordred=true 局 → adjust approve threshold by Δ');
  lines.push('// 訓練 prior 給 AI 知道「莫德存在 → 我 (loyal) 該更謹慎 reject」');
  lines.push('```');
  lines.push('');

  // Section 11: limitations
  lines.push('## 11. Limitations');
  lines.push('');
  lines.push('- approve% 計算需 votes array 存在; 歷史 Sheets 局 votes==null 跳過');
  lines.push('- 紅方 fail count attribution 不可從 schema 推 (failCount 是 mission 級別總和)');
  lines.push('- setup 是 3 個獨立 axis，不是 cross-product (e.g. hasMordred ∩ hasPercival 沒拆細胞)');
  lines.push('- 8-10p 局 setup 多含莫德 (規則綁定); hasMordred 與 player count 強相關，故 Δ 部分歸因 player count');
  lines.push('');

  // Section 12: invariant
  lines.push('## 12. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 3-outcome 拆分對齊 Edward v7 batch2 directive');
  lines.push('- [x] 不通知 Edward / 不 commit');
  lines.push('');

  lines.push(`_Generated by ${SCRIPT_PATH}; loop ${LOOP_ITER}; ${dur}s runtime._`);
  lines.push('');

  // Section 13: raw cell summary
  lines.push('## 13. Raw cell summary (補 line + downstream calibration)');
  lines.push('');
  lines.push('### 13.1 setup × outcome raw counts');
  lines.push('');
  lines.push('| Setup | total | 三紅 | 三藍活 | 三藍死 |');
  lines.push('|---|---|---|---|---|');
  for (const sk of setupKeys) {
    const c = setupOutcomes[sk];
    lines.push(`| ${sk} | ${c.total} | ${c.three_red} | ${c.three_blue_alive} | ${c.three_blue_dead} |`);
  }
  lines.push('');

  lines.push('### 13.2 訊號強度註');
  lines.push('');
  lines.push('Wilson 95% CI 半寬 ≈ 1.96 * sqrt(p*(1-p)/n)');
  lines.push('- n=300 cell → 三紅 Δ ≥ 5pp 才有意義');
  lines.push('- n=100 cell → 三紅 Δ ≥ 8pp 才有意義');
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
  console.log(`setup tally: hasMordred=${setupOutcomes.hasMordred.total} hasOberon=${setupOutcomes.hasOberon.total} hasPercival=${setupOutcomes.hasPercival.total}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
