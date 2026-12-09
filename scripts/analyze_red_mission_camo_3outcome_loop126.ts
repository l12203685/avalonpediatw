/**
 * Loop 126 — 紅方 mission camo by 角色 × 3 outcome.
 *
 * Edward 2026-04-25 v7 batch1 — re-cut on real games_v2 (read-only).
 *   - 紅方 (刺/娜/德/奧) 各自 mission 上隊時 success card % (camo 偽裝)
 *   - 假說：莫德雷德最會藏 (mostly success), 刺客最不藏 (success 率最低)
 *   - 對應 3-outcome (camo 過後是否走向 三紅 vs 三藍死)
 *   - 紅方在 mission 上時 play success = 偽裝藍方; play fail = 暴露
 *
 * Output: features_study_red_mission_camo_3outcome_loop126.md
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_red_mission_camo_3outcome_loop126.ts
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

const LOOP_ITER = 126;
const FEATURE = 'red_mission_camo_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_red_mission_camo_3outcome_loop126.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_loop${LOOP_ITER}.md`;

interface CamoStats {
  // 紅角色上 mission 多少次 (passed proposals only — 才有 questResult)
  onMissionCount: number;
  // 該 mission 結果 = success 或 fail (但 we know 紅方上 mission 的 fail 是來自紅方的 fail card)
  // Approximation: failCount in mission tells us how many red played fail
  // 紅方上 mission 但無人 play fail (success card) → camo 成功偽裝
  // (single red on team with success → certainly camo'd)
  // (multi red on team with mixed → can't tell which played fail without per-card data)
  // We use heuristic: count red-on-mission cards
  // expected_total = onMissionCount = total red-card-plays
  // success_total = onMissionCount - all_fails
  // we estimate red role's success% as proportional to (success/total) on missions where THAT role was the only red
  redSoloOnMission: number;
  redSoloPlayedSuccess: number;
  redSoloPlayedFail: number;
  // multi-red missions: track separately
  redMultiOnMission: number;
  redMultiAllSuccess: number;
  redMultiSomeFail: number;
}

function newCS(): CamoStats {
  return {
    onMissionCount: 0,
    redSoloOnMission: 0,
    redSoloPlayedSuccess: 0,
    redSoloPlayedFail: 0,
    redMultiOnMission: 0,
    redMultiAllSuccess: 0,
    redMultiSomeFail: 0,
  };
}

const RED_ROLE_LIST: RoleLabel[] = ['assassin', 'morgana', 'mordred', 'oberon'];

// per (role × outcome × round)
type Aggregator = Record<RoleLabel, Record<Outcome3, Record<number, CamoStats>>>;

function newAgg(): Aggregator {
  const out = {} as Aggregator;
  for (const role of RED_ROLE_LIST) {
    out[role] = {} as Record<Outcome3, Record<number, CamoStats>>;
    for (const o of OUTCOME3_ORDER) {
      out[role][o] = {};
      for (let r = 1; r <= 5; r++) out[role][o][r] = newCS();
    }
  }
  return out;
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();
  const agg = newAgg();
  // 全聚合 (跨 round)
  type RoleOutcomeAgg = Record<RoleLabel, Record<Outcome3, CamoStats>>;
  const roleOutcomeAgg = {} as RoleOutcomeAgg;
  for (const r of RED_ROLE_LIST) {
    roleOutcomeAgg[r] = {} as Record<Outcome3, CamoStats>;
    for (const o of OUTCOME3_ORDER) roleOutcomeAgg[r][o] = newCS();
  }

  let gamesWithMissions = 0;
  let totalPassedProposals = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    for (let s = 1; s <= 10; s++) {
      const pid = g.playerSeats[s - 1];
      if (!pid) continue;
      seatRole[s] = deriveRoleLabel(s, roles, playerCount);
    }

    if (!g.missions) continue;
    gamesWithMissions++;

    for (const m of g.missions) {
      if (!m.passed) continue;
      if (!m.questResult) continue;
      totalPassedProposals++;
      const round = m.round;
      if (round < 1 || round > 5) continue;

      const failCount = m.questResult.failCount;
      // Find red roles on team
      const redOnTeam: { role: RoleLabel; seat: number }[] = [];
      for (const ts of m.teamSeats) {
        const r = seatRole[ts] ?? 'unknown';
        if (RED_ROLES_LIST_HAS(r)) redOnTeam.push({ role: r, seat: ts });
      }
      const numRedOnTeam = redOnTeam.length;
      if (numRedOnTeam === 0) continue;

      if (numRedOnTeam === 1) {
        // SOLO: failCount=0 → camo, failCount>=1 → exposed
        const role = redOnTeam[0].role;
        const slot = agg[role][o][round];
        slot.redSoloOnMission++;
        slot.onMissionCount++;
        if (failCount === 0) slot.redSoloPlayedSuccess++;
        else slot.redSoloPlayedFail++;

        const allSlot = roleOutcomeAgg[role][o];
        allSlot.redSoloOnMission++;
        allSlot.onMissionCount++;
        if (failCount === 0) allSlot.redSoloPlayedSuccess++;
        else allSlot.redSoloPlayedFail++;
      } else {
        // MULTI: assign on a per-role basis (each red on team contributes a "presence")
        for (const { role } of redOnTeam) {
          const slot = agg[role][o][round];
          slot.redMultiOnMission++;
          slot.onMissionCount++;
          if (failCount === 0) slot.redMultiAllSuccess++;
          else slot.redMultiSomeFail++;

          const allSlot = roleOutcomeAgg[role][o];
          allSlot.redMultiOnMission++;
          allSlot.onMissionCount++;
          if (failCount === 0) allSlot.redMultiAllSuccess++;
          else allSlot.redMultiSomeFail++;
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

  const lines: string[] = [];
  lines.push(fm.trimEnd());
  lines.push('');
  lines.push(`# Feature Study — 紅方 mission camo by 角色 × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 v7 batch1 directive');
  lines.push('');
  lines.push('紅方上 mission 時的 camo (偽裝) 行為：');
  lines.push('- camo 成功 = 紅方上隊但 mission success (= 該紅方 play success card)');
  lines.push('- 暴露 = 紅方上隊且 mission fail (= 至少一紅方 play fail)');
  lines.push('');
  lines.push('限制: 我們無法逐 card 追蹤是哪個紅方 play fail (privacy);');
  lines.push('因此用兩個 channels:');
  lines.push('- **SOLO** = 該 mission 只有 1 紅 → fail 必是該紅 play 出來');
  lines.push('  - successRate (solo) = 該角色 camo 率 (純 signal)');
  lines.push('- **MULTI** = mission 上有 ≥2 紅 → fail count 不能定位');
  lines.push('  - 顯示「at-least-one-fail rate」(輔助 signal)');
  lines.push('');
  lines.push('問題：');
  lines.push('1. 莫德雷德 SOLO 上隊 success rate 是不是最高？(camo 最強)');
  lines.push('2. 刺客 SOLO 上隊 success rate 是不是最低？(camo 最弱)');
  lines.push('3. SOLO camo 走向 三紅 vs 三藍死 — 該角色 SOLO success → 三藍死 % 高?');
  lines.push('   (camo 過後藍方信任 → 後續刺殺 → 三藍死)');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 含 missions: ${gamesWithMissions}`);
  lines.push(`- 總 passed proposals (有 questResult): ${totalPassedProposals}`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');
  lines.push('| Outcome | N | % |');
  lines.push('|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${outcomeCounts[o]} | ${pct(outcomeCounts[o], outcomeCounts.total)}% |`);
  }
  lines.push(`| **Total** | **${outcomeCounts.total}** | 100% |`);
  lines.push('');

  // Section 2: SOLO success rate per role per outcome
  lines.push('## 2. SOLO 紅方 mission success rate per 角色 per outcome');
  lines.push('');
  lines.push('「SOLO」 = 該 mission 上只有 1 紅方 → fail 必是該紅 play.');
  lines.push('');
  lines.push('| 角色 | Outcome | SOLO 上隊 N | success N | success% (camo率) | fail N | fail% (暴露率) |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const role of RED_ROLE_LIST) {
    for (const o of OUTCOME3_ORDER) {
      const c = roleOutcomeAgg[role][o];
      const sr = c.redSoloOnMission;
      lines.push(`| ${ROLE_ZH[role]} ${role} | ${OUTCOME3_LABELS[o]} | ${sr} | ${c.redSoloPlayedSuccess} | ${pct(c.redSoloPlayedSuccess, sr)} | ${c.redSoloPlayedFail} | ${pct(c.redSoloPlayedFail, sr)} |`);
    }
  }
  lines.push('');

  // Section 3: 跨 outcome — 同角色 SOLO success rate 對比
  lines.push('## 3. 跨 outcome — 同角色 SOLO success rate 對比');
  lines.push('');
  lines.push('| 角色 | 三紅 SOLO N | 三紅 success% | 三藍活 SOLO N | 三藍活 success% | 三藍死 SOLO N | 三藍死 success% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const role of RED_ROLE_LIST) {
    const tr = roleOutcomeAgg[role].three_red;
    const tba = roleOutcomeAgg[role].three_blue_alive;
    const tbd = roleOutcomeAgg[role].three_blue_dead;
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${tr.redSoloOnMission} | ${pct(tr.redSoloPlayedSuccess, tr.redSoloOnMission)} | ${tba.redSoloOnMission} | ${pct(tba.redSoloPlayedSuccess, tba.redSoloOnMission)} | ${tbd.redSoloOnMission} | ${pct(tbd.redSoloPlayedSuccess, tbd.redSoloOnMission)} |`);
  }
  lines.push('');

  // Section 4: SOLO success per role × round per outcome
  lines.push('## 4. SOLO success rate per role × round per outcome');
  lines.push('');
  for (const role of RED_ROLE_LIST) {
    lines.push(`### 4.${RED_ROLE_LIST.indexOf(role) + 1} ${ROLE_ZH[role]} ${role}`);
    lines.push('');
    lines.push('| Round | 三紅 SOLO N | 三紅 success% | 三藍活 SOLO N | 三藍活 success% | 三藍死 SOLO N | 三藍死 success% |');
    lines.push('|---|---|---|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const tr = agg[role].three_red[r];
      const tba = agg[role].three_blue_alive[r];
      const tbd = agg[role].three_blue_dead[r];
      lines.push(`| R${r} | ${tr.redSoloOnMission} | ${pct(tr.redSoloPlayedSuccess, tr.redSoloOnMission)} | ${tba.redSoloOnMission} | ${pct(tba.redSoloPlayedSuccess, tba.redSoloOnMission)} | ${tbd.redSoloOnMission} | ${pct(tbd.redSoloPlayedSuccess, tbd.redSoloOnMission)} |`);
    }
    lines.push('');
  }

  // Section 5: MULTI red mission stats
  lines.push('## 5. MULTI (≥2 紅) 上隊 mission stats per role per outcome');
  lines.push('');
  lines.push('「MULTI」 = mission 上有 ≥2 紅方; 該角色 + 其他紅方共同上.');
  lines.push('「success%」 = mission success (i.e. 全紅方 play success).');
  lines.push('「fail%」 = at least one red played fail.');
  lines.push('');
  lines.push('| 角色 | Outcome | MULTI 上隊 N | success N | success% | someFail N | someFail% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const role of RED_ROLE_LIST) {
    for (const o of OUTCOME3_ORDER) {
      const c = roleOutcomeAgg[role][o];
      const mr = c.redMultiOnMission;
      lines.push(`| ${ROLE_ZH[role]} ${role} | ${OUTCOME3_LABELS[o]} | ${mr} | ${c.redMultiAllSuccess} | ${pct(c.redMultiAllSuccess, mr)} | ${c.redMultiSomeFail} | ${pct(c.redMultiSomeFail, mr)} |`);
    }
  }
  lines.push('');

  // Section 6: aggregate (all outcomes combined) SOLO success rate
  lines.push('## 6. 角色 SOLO camo 排名 (合併 outcomes)');
  lines.push('');
  lines.push('| 角色 | SOLO 總 N | success N | camo率 | fail N | 暴露率 |');
  lines.push('|---|---|---|---|---|---|');
  const totalRows: { role: RoleLabel; total: number; success: number; fail: number }[] = [];
  for (const role of RED_ROLE_LIST) {
    let total = 0, success = 0, fail = 0;
    for (const o of OUTCOME3_ORDER) {
      total += roleOutcomeAgg[role][o].redSoloOnMission;
      success += roleOutcomeAgg[role][o].redSoloPlayedSuccess;
      fail += roleOutcomeAgg[role][o].redSoloPlayedFail;
    }
    totalRows.push({ role, total, success, fail });
  }
  totalRows.sort((a, b) => (b.success / Math.max(1, b.total)) - (a.success / Math.max(1, a.total)));
  for (const row of totalRows) {
    lines.push(`| ${ROLE_ZH[row.role]} ${row.role} | ${row.total} | ${row.success} | ${pct(row.success, row.total)} | ${row.fail} | ${pct(row.fail, row.total)} |`);
  }
  lines.push('');

  if (totalRows.length > 0) {
    const top = totalRows[0];
    const bot = totalRows[totalRows.length - 1];
    lines.push(`> 最會藏: **${ROLE_ZH[top.role]} ${top.role}** (camo率 ${pct(top.success, top.total)})`);
    lines.push(`> 最不藏: **${ROLE_ZH[bot.role]} ${bot.role}** (camo率 ${pct(bot.success, bot.total)})`);
    lines.push('');
  }

  // Section 7: insights
  lines.push('## 7. 關鍵 insights');
  lines.push('');
  lines.push('### 7.1 莫德 vs 刺客 camo 差距');
  lines.push('');
  const mordRow = totalRows.find((r) => r.role === 'mordred');
  const assRow = totalRows.find((r) => r.role === 'assassin');
  if (mordRow && assRow) {
    const mPct = pctNum(mordRow.success, mordRow.total);
    const aPct = pctNum(assRow.success, assRow.total);
    lines.push(`莫德 SOLO success% = ${mPct.toFixed(2)}%`);
    lines.push(`刺客 SOLO success% = ${aPct.toFixed(2)}%`);
    lines.push(`Δ 莫德 - 刺客 = ${(mPct - aPct).toFixed(2)} pp`);
    if (mPct > aPct + 5) {
      lines.push(`> ✓ 假說驗證: 莫德 > 刺客 camo`);
    } else if (mPct < aPct - 5) {
      lines.push(`> ✗ 假說反向: 刺客 > 莫德 camo`);
    } else {
      lines.push(`> ≈ 莫德 vs 刺客 camo 接近 (5pp 內)`);
    }
  }
  lines.push('');

  lines.push('### 7.2 三藍死局: 紅方 SOLO success rate (哪個紅最常 camo 過後刺中梅?)');
  lines.push('');
  lines.push('三藍死 = 藍方任務勝但梅林被刺。紅方在 mission 上時通常選擇 camo (success) 累積信任');
  lines.push('再在最後刺殺。若該角色三藍死 SOLO success% 高 → 該角色傾向「camo + 刺殺」 strategy');
  lines.push('');
  for (const role of RED_ROLE_LIST) {
    const tr = roleOutcomeAgg[role].three_red;
    const tbd = roleOutcomeAgg[role].three_blue_dead;
    const trPct = pctNum(tr.redSoloPlayedSuccess, tr.redSoloOnMission);
    const tbdPct = pctNum(tbd.redSoloPlayedSuccess, tbd.redSoloOnMission);
    lines.push(`- ${ROLE_ZH[role]} ${role}: 三紅 SOLO success%=${trPct.toFixed(2)}; 三藍死 SOLO success%=${tbdPct.toFixed(2)}; Δ=${(tbdPct - trPct).toFixed(2)}`);
  }
  lines.push('');

  // Section 7.3 — round trajectory per role (SOLO success% by round across outcomes)
  lines.push('### 7.3 紅角色 SOLO success% 隨 round 變化 (合併 outcome)');
  lines.push('');
  lines.push('camo strategy 是否隨 round 變化？早期 round (R1-R2) 紅方傾向 camo 累積信任；後期 (R3+) 拼直接 fail？');
  lines.push('');
  lines.push('| 角色 | R1 SOLO N | R1 success% | R2 SOLO N | R2 success% | R3 SOLO N | R3 success% | R4 SOLO N | R4 success% | R5 SOLO N | R5 success% |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const role of RED_ROLE_LIST) {
    const cells: string[] = [`${ROLE_ZH[role]} ${role}`];
    for (let r = 1; r <= 5; r++) {
      let total = 0, success = 0;
      for (const o of OUTCOME3_ORDER) {
        total += agg[role][o][r].redSoloOnMission;
        success += agg[role][o][r].redSoloPlayedSuccess;
      }
      cells.push(`${total}`);
      cells.push(`${pct(success, total)}`);
    }
    lines.push('| ' + cells.join(' | ') + ' |');
  }
  lines.push('');

  lines.push('### 7.4 三紅 vs 三藍死 SOLO success rate Δ — camo→刺殺策略訊號');
  lines.push('');
  lines.push('若三藍死 SOLO success% 顯著 > 三紅 SOLO success% → 該紅方在「打算刺殺」局更會 camo');
  lines.push('（因為三藍死路徑：紅方 mission camo → 任務藍勝 → 刺殺刺中 → 紅勝）');
  lines.push('');
  lines.push('| 角色 | 三紅 SOLO success% | 三藍死 SOLO success% | Δ (三藍死 - 三紅) |');
  lines.push('|---|---|---|---|');
  for (const role of RED_ROLE_LIST) {
    const tr = roleOutcomeAgg[role].three_red;
    const tbd = roleOutcomeAgg[role].three_blue_dead;
    const trPct = pctNum(tr.redSoloPlayedSuccess, tr.redSoloOnMission);
    const tbdPct = pctNum(tbd.redSoloPlayedSuccess, tbd.redSoloOnMission);
    const delta = tbdPct - trPct;
    const flag = Math.abs(delta) >= 5 ? ' ⭐' : '';
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${trPct.toFixed(2)} | ${tbdPct.toFixed(2)} | ${delta >= 0 ? '+' : ''}${delta.toFixed(2)}${flag} |`);
  }
  lines.push('');

  lines.push('### 7.5 MULTI 紅 mission 全 success% (合作 camo 信號)');
  lines.push('');
  lines.push('當 ≥2 紅同上隊，全 success 意味全紅方協調 camo (不出 fail card) — 罕見且顯著');
  lines.push('');
  lines.push('| Outcome | MULTI N (合計 role-presence) | MULTI all-success N | all-success% |');
  lines.push('|---|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    let multiN = 0, multiSucc = 0;
    for (const role of RED_ROLE_LIST) {
      multiN += roleOutcomeAgg[role][o].redMultiOnMission;
      multiSucc += roleOutcomeAgg[role][o].redMultiAllSuccess;
    }
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${multiN} | ${multiSucc} | ${pct(multiSucc, multiN)} |`);
  }
  lines.push('');

  lines.push('## 8. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorRedMissionCamo_3outcome: P(success_card | role, round, on_team_red_count)');
  lines.push('// AI 是莫德 SOLO 上隊 R2 → P(camo) baseline');
  lines.push('// AI 是刺客 SOLO 上隊 R3+ → 通常 fail (暴露) 還是 success (拼刺)?');
  lines.push('// 若 三藍死 局 角色 SOLO success% > 三紅 局 → 該角色刺殺 strategy 偏好');
  lines.push('```');
  lines.push('');

  lines.push('## 9. Limitations');
  lines.push('');
  lines.push('- MULTI red mission 無法逐 card attribute → solo signal 才是純');
  lines.push('- 莫德/奧伯倫 setup 數量限制 sample (8-10p only typically)');
  lines.push('- failCount 來源為 questResult (passed proposals only); 失敗 proposals 不計');
  lines.push('- 5-9p deriveRoleLabel loyal 推斷不可靠，但紅方 role index 直接判定不影響');
  lines.push('');

  lines.push('## 10. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 3-outcome 拆分對齊 Edward v7 batch1 directive');
  lines.push('- [x] 不通知 Edward / 不 commit');
  lines.push('');

  lines.push(`_Generated by ${SCRIPT_PATH}; loop ${LOOP_ITER}; ${dur}s runtime._`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
}

function RED_ROLES_LIST_HAS(r: RoleLabel): boolean {
  return r === 'assassin' || r === 'morgana' || r === 'mordred' || r === 'oberon';
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
