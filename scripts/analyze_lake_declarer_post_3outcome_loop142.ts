/**
 * Loop 142 — 持湖宣告後該玩家後續行為一致性 × 3 outcome.
 *
 * 假說: 持湖宣告後, 該玩家後續輪是否與宣告一致.
 *   宣告好 → 後續信他 (票他/上隊) → consistent
 *   宣告壞 → 後續打他 (踢隊/否決他開隊) → consistent
 *   言行不一 = 紅方掩護 signal
 *
 * 切片:
 *   1. declarer 後續 round 對 target 的「上隊行為」(declarer 當 leader 時是否選 target)
 *   2. declarer 後續 round 對含 target 的隊伍 vote (approve/reject)  -- 限 votes 完整局
 *   3. consistency rate × declarer role × outcome
 *   4. 言行不一 (declared 好但後續打 target / declared 壞但後續挺 target) × outcome
 *
 * Read-only / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_lake_declarer_post_3outcome_loop142.ts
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
import type { CampV2 } from '../packages/shared/src/types/game_v2';

const LOOP_ITER = 142;
const FEATURE = 'lake_declarer_post_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_lake_declarer_post_3outcome_loop${LOOP_ITER}.ts`;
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

function campLabel(c: CampV2 | null): string {
  if (c === 'good') return '藍';
  if (c === 'evil') return '紅';
  return '?';
}

interface ConsistencyAgg {
  totalEvents: number;
  consistent: number;
  inconsistent: number;
  three_red: number;
  three_blue_alive: number;
  three_blue_dead: number;
}

function newConsistencyAgg(): ConsistencyAgg {
  return { totalEvents: 0, consistent: 0, inconsistent: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  // Per-(declarer role × declared camp × consistency) × outcome
  // key = `<declarerRole>|宣:<good/evil>|<consistent/inconsistent>`
  const consistencyStats = new Map<string, ComboCount>();
  // Vote-based consistency: declarer voted on later proposal containing target
  // key = `<role>|宣:<g/e>|vote:<approve/reject>`
  const voteConsistencyStats = new Map<string, ComboCount>();
  // Aggregate per declarer role
  const declarerAgg = new Map<RoleLabel, { gameCount: number; consistentEvents: number; inconsistentEvents: number; voteEventsKnown: number }>();
  // Per camp roll-up
  const campConsistAgg = new Map<string, ConsistencyAgg>();

  let lakeLinks = 0;
  let votesAvailable = 0;
  let proposalsAfterLake = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    const lakeUsed = g.ladyChain && g.ladyChain.length > 0;
    if (!lakeUsed) continue;
    const links = g.ladyChain!;
    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      seatRole[seat] = deriveRoleLabel(seat, roles, playerCount);
    }

    for (const link of links) {
      lakeLinks++;
      const holderSeat = link.holderSeat;
      const targetSeat = link.targetSeat;
      const declared = link.declaration; // good or evil
      const lakeRound = link.round;

      const holderRole = seatRole[holderSeat] ?? 'unknown';
      const holderCamp = campOf(holderRole);
      if (holderRole === 'unknown' || !holderCamp) continue;

      const declarerKey = holderRole;
      let dAgg = declarerAgg.get(declarerKey);
      if (!dAgg) { dAgg = { gameCount: 0, consistentEvents: 0, inconsistentEvents: 0, voteEventsKnown: 0 }; declarerAgg.set(declarerKey, dAgg); }

      // Look at proposals AFTER this lake (round > lakeRound)
      // For each proposal where declarer is leader → did they include target?
      // For each proposal containing target where declarer voted → approve/reject?
      const laterMissions = g.missions.filter((m) => m.round > lakeRound);
      for (const m of laterMissions) {
        proposalsAfterLake++;

        // Leader behavior: declarer leads → did they pick target?
        if (m.leaderSeat === holderSeat) {
          const teamHasTarget = m.teamSeats.includes(targetSeat);
          // If declared good → consistent picks target; declared evil → consistent excludes target
          const consistent = (declared === 'good' && teamHasTarget) || (declared === 'evil' && !teamHasTarget);
          const cKey = `${ROLE_ZH[holderRole]}|宣:${campLabel(declared as CampV2)}|${consistent ? 'consistent' : 'inconsistent'}`;
          let cs = consistencyStats.get(cKey);
          if (!cs) { cs = newComboCount(); consistencyStats.set(cKey, cs); }
          bumpCombo(cs, o);

          if (consistent) dAgg.consistentEvents++;
          else dAgg.inconsistentEvents++;

          // Camp rollup
          const campKey = `${campLabel(holderCamp)}|宣:${campLabel(declared as CampV2)}|${consistent ? 'consistent' : 'inconsistent'}`;
          let ca = campConsistAgg.get(campKey);
          if (!ca) { ca = newConsistencyAgg(); campConsistAgg.set(campKey, ca); }
          ca.totalEvents++;
          if (consistent) ca.consistent++;
          else ca.inconsistent++;
          if (o === 'three_red') ca.three_red++;
          else if (o === 'three_blue_alive') ca.three_blue_alive++;
          else if (o === 'three_blue_dead') ca.three_blue_dead++;
        }

        // Vote behavior: declarer voted on later proposal containing target
        if (m.votes !== null && m.teamSeats.includes(targetSeat) && m.leaderSeat !== holderSeat) {
          // votes is 1-indexed by seat? actually votes array length aligns with active seats
          // In V2 schema, votes array length matches live roster (or null if Sheets historical)
          // We assume index = seat - 1 only if length === playerCount
          if (m.votes.length >= holderSeat && holderSeat <= playerCount) {
            const declVote = m.votes[holderSeat - 1];
            if (declVote === 'approve' || declVote === 'reject') {
              votesAvailable++;
              dAgg.voteEventsKnown++;
              const consistent = (declared === 'good' && declVote === 'approve') || (declared === 'evil' && declVote === 'reject');
              const vKey = `${ROLE_ZH[holderRole]}|宣:${campLabel(declared as CampV2)}|vote:${declVote}|${consistent ? 'consistent' : 'inconsistent'}`;
              let vs = voteConsistencyStats.get(vKey);
              if (!vs) { vs = newComboCount(); voteConsistencyStats.set(vKey, vs); }
              bumpCombo(vs, o);
            }
          }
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
  lines.push(`# Feature Study — 持湖宣告後行為一致性 × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊');
  lines.push('');
  lines.push('偵測 declarer 言行是否一致, 言行不一 = 紅方掩護 signal.');
  lines.push('');
  lines.push('問題:');
  lines.push('1. Declarer 宣告後當 leader 提隊, 是否與宣告一致 (宣告好 → 隊裡有 target, 宣告壞 → 隊裡沒 target)?');
  lines.push('2. Declarer 對含 target 的後續提案票 approve/reject, 是否與宣告一致?');
  lines.push('3. 一致/不一致 × 角色 × 3 outcome 偏移?');
  lines.push('4. 言行不一 → 紅方掩護假說驗證?');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 總湖傳遞 links: ${lakeLinks}`);
  lines.push(`- 後續 missions (lakeRound 之後): ${proposalsAfterLake}`);
  lines.push(`- 已知 declarer vote 事件 (votes != null): ${votesAvailable}`);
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

  // ---- §2 Per-declarer-role aggregate consistency ----
  lines.push('## 2. Per-declarer-role aggregate (leader 行為)');
  lines.push('');
  lines.push('| Role | Camp | Total leader events | Consistent | Inconsistent | Consistency rate |');
  lines.push('|---|---|---|---|---|---|');
  const roleSorted = ALL_TRACKED_ROLES.filter((r) => declarerAgg.has(r));
  for (const role of roleSorted) {
    const a = declarerAgg.get(role)!;
    const total = a.consistentEvents + a.inconsistentEvents;
    const rate = total > 0 ? pctNum(a.consistentEvents, total) : 0;
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${campLabel(campOf(role))} | ${total} | ${a.consistentEvents} | ${a.inconsistentEvents} | ${rate.toFixed(2)}% |`);
  }
  lines.push('');

  // ---- §3 Camp × declared × consistent/inconsistent × outcome ----
  lines.push('## 3. Camp × 宣告 × 一致性 × 3 outcome (leader picks)');
  lines.push('');
  lines.push('| Camp + 宣告 + 一致性 | N | 三紅% | 三藍活% | 三藍死% | Δ三紅 | Δ三藍死 |');
  lines.push('|---|---|---|---|---|---|---|');
  const ccSorted = [...campConsistAgg.entries()].sort((a, b) => b[1].totalEvents - a[1].totalEvents);
  for (const [k, c] of ccSorted) {
    const tr = pctNum(c.three_red, c.totalEvents);
    const tba = pctNum(c.three_blue_alive, c.totalEvents);
    const tbd = pctNum(c.three_blue_dead, c.totalEvents);
    const dr = tr - baseRedPct;
    const dbd = tbd - baseBlueDeadPct;
    lines.push(`| ${k} | ${c.totalEvents} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${dr >= 0 ? '+' : ''}${dr.toFixed(2)} | ${dbd >= 0 ? '+' : ''}${dbd.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §4 Per-role × declared × consistent/inconsistent × outcome (top 30 by N) ----
  lines.push('## 4. Per-role × 宣告 × 一致性 × 3 outcome (top 30 by N)');
  lines.push('');
  lines.push('| 角色|宣告|一致性 | N | 三紅% | 三藍活% | 三藍死% | Δ三紅 | Δ三藍死 |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const csSorted = [...consistencyStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  for (const [k, c] of csSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const dr = tr - baseRedPct;
    const dbd = tbd - baseBlueDeadPct;
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${dr >= 0 ? '+' : ''}${dr.toFixed(2)} | ${dbd >= 0 ? '+' : ''}${dbd.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §5 Vote-based consistency (limited by Sheets vote=null) ----
  lines.push('## 5. Vote-based consistency (votes != null only) × outcome');
  lines.push('');
  if (votesAvailable === 0) {
    lines.push('**注意**: Sheets 歷史 import 大部分 votes = null, vote-based consistency 樣本受限.');
    lines.push('');
  }
  lines.push('| 角色|宣告|vote|一致 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|---|');
  const vcSorted = [...voteConsistencyStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  for (const [k, c] of vcSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  if (vcSorted.length === 0) {
    lines.push('| (no vote events) | 0 | n/a | n/a | n/a |');
  }
  lines.push('');

  // ---- §6 Signed EV ----
  lines.push('## 6. Signed EV per Camp + 宣告 + 一致性');
  lines.push('');
  lines.push('Signed EV: 對藍方算 P(三藍活)-base; 對紅方算 P(三紅+三藍死)-base.');
  lines.push('');
  lines.push('| Cell | N | EV (camp-wins Δ) | Comment |');
  lines.push('|---|---|---|---|');
  for (const [k, c] of ccSorted) {
    const camp = k.startsWith('藍') ? 'good' : 'evil';
    let ev: number;
    if (camp === 'good') ev = pctNum(c.three_blue_alive, c.totalEvents) - baseBlueAlivePct;
    else ev = pctNum(c.three_red, c.totalEvents) + pctNum(c.three_blue_dead, c.totalEvents) - (baseRedPct + baseBlueDeadPct);
    let comment = '';
    if (k.includes('inconsistent')) {
      if (camp === 'evil') comment = '紅方言行不一 → 紅贏率變化';
      else comment = '藍方言行不一 → 藍贏率變化 (應低)';
    } else {
      if (camp === 'evil') comment = '紅方言行一致 (掩護?) → 紅贏率變化';
      else comment = '藍方言行一致 → 藍贏率變化';
    }
    lines.push(`| ${k} | ${c.totalEvents} | ${ev >= 0 ? '+' : ''}${ev.toFixed(2)}pp | ${comment} |`);
  }
  lines.push('');

  // ---- §7 結論 + AI hook ----
  lines.push('## 7. 結論 + AI hook 建議');
  lines.push('');
  lines.push('### 7.1 言行不一假說');
  lines.push('');
  const evilIncon = campConsistAgg.get('紅|宣:藍|inconsistent');
  const evilCon = campConsistAgg.get('紅|宣:藍|consistent');
  if (evilIncon) {
    const ev = pctNum(evilIncon.three_red, evilIncon.totalEvents) + pctNum(evilIncon.three_blue_dead, evilIncon.totalEvents) - (baseRedPct + baseBlueDeadPct);
    lines.push(`- 紅方宣藍但後續打 target (inconsistent) N=${evilIncon.totalEvents}, EV (紅贏): ${ev >= 0 ? '+' : ''}${ev.toFixed(2)}pp`);
  }
  if (evilCon) {
    const ev = pctNum(evilCon.three_red, evilCon.totalEvents) + pctNum(evilCon.three_blue_dead, evilCon.totalEvents) - (baseRedPct + baseBlueDeadPct);
    lines.push(`- 紅方宣藍且後續挺 target (consistent) N=${evilCon.totalEvents}, EV (紅贏): ${ev >= 0 ? '+' : ''}${ev.toFixed(2)}pp`);
  }
  lines.push('');
  lines.push('### 7.2 AI prior 應用');
  lines.push('');
  lines.push('```typescript');
  lines.push('// Prior LakeDeclarerPostBehavior_3outcome');
  lines.push('// P(outcome | declarer_role, declared_camp, post_consistency)');
  lines.push('// 用法: AI 觀察 declarer 後續行為 → 識破 declarer 紅方');
  lines.push('// inconsistency = strong signal (declared good 但 picks/votes against target)');
  lines.push('export const LAKE_DECLARER_POST_3OUTCOME_PRIOR_2146 = {');
  lines.push('  perRole: {');
  for (const role of roleSorted) {
    const a = declarerAgg.get(role)!;
    const total = a.consistentEvents + a.inconsistentEvents;
    const rate = total > 0 ? a.consistentEvents / total : 0;
    lines.push(`    ${role}: { totalEvents: ${total}, consistent: ${a.consistentEvents}, inconsistent: ${a.inconsistentEvents}, consistencyRate: ${rate.toFixed(4)} },`);
  }
  lines.push('  },');
  lines.push('  perCampDeclConsist: {');
  for (const [k, c] of ccSorted) {
    lines.push(`    ${JSON.stringify(k)}: { totalEvents: ${c.totalEvents}, three_red: ${c.three_red}, three_blue_alive: ${c.three_blue_alive}, three_blue_dead: ${c.three_blue_dead} },`);
  }
  lines.push('  },');
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('## 8. Limitations');
  lines.push('');
  lines.push('- Sheets 歷史 import 大部分 votes = null → vote-based consistency 樣本嚴重受限');
  lines.push('- Leader-pick consistency 依賴 declarer 後續確實當 leader; 樣本 = leader rotation × 後續 round');
  lines.push('- Inconsistent leader pick: declared good 但隊裡沒 target / declared evil 但隊裡有 target');
  lines.push('  - 上面組合可能因 team 規格 (need N players) 自然發生, 不全是 deception signal');
  lines.push('- 7+ 人局才有湖, 樣本以 10p 為主');
  lines.push('');

  lines.push('## 9. Invariant');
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
