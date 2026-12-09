/**
 * Loop 141 — 湖中宣告真假率 (declaration accuracy) × 3 outcome.
 *
 * 假說: 持湖玩家對目標宣告好/壞時是否真實?
 *   藍方 → 應誠實
 *   紅方 → 應說謊或說真 (confuse)
 *
 * 切片:
 *   1. declarer role × declared (good/evil) × actual (good/evil) × outcome.
 *   2. declarer camp × outcome (per-camp truth/lie 分布).
 *   3. per-role declared/actual matrix.
 *   4. 真/假宣告對 outcome 的條件機率 (P(outcome | declarer_role, lie/truth)).
 *
 * 既有 H5 lakeDeclareLiePrior 已 ship; L141 用真實玩家 declaration accuracy 細化 prior.
 *
 * Read-only / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_lake_declare_accuracy_3outcome_loop141.ts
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

const LOOP_ITER = 141;
const FEATURE = 'lake_declare_accuracy_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_lake_declare_accuracy_3outcome_loop${LOOP_ITER}.ts`;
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

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  // Per-role × declared × actual × outcome
  // key = `<role>|D:<good/evil>|A:<good/evil>`
  const declarerStats = new Map<string, ComboCount>();
  // Per-camp truth/lie × outcome
  // key = `<blue/red>|<truthful/lie>`
  const campTruthStats = new Map<string, ComboCount>();
  // Per-role lie/truth × outcome
  // key = `<role>|<truthful/lie>`
  const roleLieStats = new Map<string, ComboCount>();
  // Aggregate truth rate: per-role num truthful / total
  const roleTotalCount = new Map<string, { total: number; truthful: number; lie: number }>();
  // Per-role declared 好 vs 壞 統計 (P(declared good | role))
  const roleDeclaredCount = new Map<string, { declaredGood: number; declaredEvil: number; total: number }>();

  let lakeLinks = 0;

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
      const holderRole = seatRole[link.holderSeat] ?? 'unknown';
      const holderCamp = campOf(holderRole);
      const truthKey = link.truthful ? 'truthful' : 'lie';

      // Per-role × declared × actual
      if (holderRole !== 'unknown') {
        const declarerKey = `${ROLE_ZH[holderRole]}|宣:${campLabel(link.declaration as CampV2)}|實:${campLabel(link.actual as CampV2)}`;
        let ds = declarerStats.get(declarerKey);
        if (!ds) { ds = newComboCount(); declarerStats.set(declarerKey, ds); }
        bumpCombo(ds, o);

        // Per-role lie/truth rollup
        const rkey = `${ROLE_ZH[holderRole]}|${truthKey}`;
        let rs = roleLieStats.get(rkey);
        if (!rs) { rs = newComboCount(); roleLieStats.set(rkey, rs); }
        bumpCombo(rs, o);

        // Per-role total count
        let rtc = roleTotalCount.get(holderRole);
        if (!rtc) { rtc = { total: 0, truthful: 0, lie: 0 }; roleTotalCount.set(holderRole, rtc); }
        rtc.total++;
        if (link.truthful) rtc.truthful++;
        else rtc.lie++;

        // Per-role declared-camp count
        let rdc = roleDeclaredCount.get(holderRole);
        if (!rdc) { rdc = { declaredGood: 0, declaredEvil: 0, total: 0 }; roleDeclaredCount.set(holderRole, rdc); }
        rdc.total++;
        if (link.declaration === 'good') rdc.declaredGood++;
        else rdc.declaredEvil++;
      }

      // Per-camp truth × outcome
      if (holderCamp) {
        const cKey = `${holderCamp === 'good' ? '藍' : '紅'}|${truthKey}`;
        let cs = campTruthStats.get(cKey);
        if (!cs) { cs = newComboCount(); campTruthStats.set(cKey, cs); }
        bumpCombo(cs, o);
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
  lines.push(`# Feature Study — 湖中宣告真假率 × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊');
  lines.push('');
  lines.push('既有 H5 `lakeDeclareLiePrior` 已 ship; 用真實玩家 declaration accuracy 細化 prior.');
  lines.push('');
  lines.push('問題:');
  lines.push('1. 持湖玩家對目標宣告好/壞時是否真實? (好人應該誠實, 壞人應該說謊或說真 confuse)');
  lines.push('2. 哪些角色說謊比例最高/最低? per-role lie rate baseline.');
  lines.push('3. 真宣告/假宣告 × 3 outcome 條件機率分布?');
  lines.push('4. 紅方/藍方 holder 的 truthful/lie 分布在 3 outcome 偏移?');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 總湖傳遞 links: ${lakeLinks}`);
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

  // ---- §2 Per-role lie rate baseline ----
  lines.push('## 2. Per-role lie rate baseline');
  lines.push('');
  lines.push('| Role | Camp | Total links | Truthful% | Lie% |');
  lines.push('|---|---|---|---|---|');
  const roleSorted = ALL_TRACKED_ROLES.filter((r) => roleTotalCount.has(r));
  for (const role of roleSorted) {
    const rtc = roleTotalCount.get(role)!;
    const camp = campOf(role);
    const truthful = pctNum(rtc.truthful, rtc.total);
    const lie = pctNum(rtc.lie, rtc.total);
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${campLabel(camp)} | ${rtc.total} | ${truthful.toFixed(2)} | ${lie.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §3 Per-role declared 好 vs 壞 distribution ----
  lines.push('## 3. Per-role declared 好/壞 分布 (P(declared | role))');
  lines.push('');
  lines.push('| Role | Camp | Total | Declared 藍% | Declared 紅% |');
  lines.push('|---|---|---|---|---|');
  for (const role of roleSorted) {
    const rdc = roleDeclaredCount.get(role)!;
    const camp = campOf(role);
    const decGoodPct = pctNum(rdc.declaredGood, rdc.total);
    const decEvilPct = pctNum(rdc.declaredEvil, rdc.total);
    lines.push(`| ${ROLE_ZH[role]} ${role} | ${campLabel(camp)} | ${rdc.total} | ${decGoodPct.toFixed(2)} | ${decEvilPct.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §4 Camp × truth/lie × 3 outcome ----
  lines.push('## 4. 持湖 camp × truthful/lie × 3 outcome');
  lines.push('');
  lines.push('| Camp + 行為 | N | 三紅% | 三藍活% | 三藍死% | Δ三紅 | Δ三藍死 |');
  lines.push('|---|---|---|---|---|---|---|');
  const campTruthSorted = [...campTruthStats.entries()].sort((a, b) => b[1].total - a[1].total);
  for (const [k, c] of campTruthSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const dr = tr - baseRedPct;
    const dbd = tbd - baseBlueDeadPct;
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${dr >= 0 ? '+' : ''}${dr.toFixed(2)} | ${dbd >= 0 ? '+' : ''}${dbd.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §5 Per-role × truth/lie × 3 outcome ----
  lines.push('## 5. Per-role × truth/lie × 3 outcome');
  lines.push('');
  lines.push('| Role|行為 | N | 三紅% | 三藍活% | 三藍死% | Δ三紅 | Δ三藍死 |');
  lines.push('|---|---|---|---|---|---|---|');
  const roleLieSorted = [...roleLieStats.entries()].sort((a, b) => b[1].total - a[1].total);
  for (const [k, c] of roleLieSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const dr = tr - baseRedPct;
    const dbd = tbd - baseBlueDeadPct;
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${dr >= 0 ? '+' : ''}${dr.toFixed(2)} | ${dbd >= 0 ? '+' : ''}${dbd.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §6 Per-role × declared × actual × outcome (top 30 by N) ----
  lines.push('## 6. Per-role × 宣告 × 實際 × 3 outcome (top 30 by N)');
  lines.push('');
  lines.push('| 角色|宣告|實際 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|---|');
  const dsSorted = [...declarerStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  for (const [k, c] of dsSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  // ---- §7 Signed EV (signed Δ for each role)  ----
  lines.push('## 7. Signed EV per (camp + 行為)');
  lines.push('');
  lines.push('Signed EV (camp prior 觀): 對藍方 lie/truth 算 P(三藍活)-base, 對紅方算 P(三紅+三藍死)-base.');
  lines.push('');
  lines.push('| Camp+行為 | N | EV (camp wins) | Comment |');
  lines.push('|---|---|---|---|');
  for (const [k, c] of campTruthSorted) {
    const camp = k.startsWith('藍') ? 'good' : 'evil';
    let ev: number;
    if (camp === 'good') {
      // good wins on three_blue_alive only
      ev = pctNum(c.three_blue_alive, c.total) - baseBlueAlivePct;
    } else {
      // evil wins on three_red + three_blue_dead
      ev = pctNum(c.three_red, c.total) + pctNum(c.three_blue_dead, c.total) - (baseRedPct + baseBlueDeadPct);
    }
    let comment = '';
    if (camp === 'good' && k.includes('truthful')) comment = '藍方真話 → 藍贏率變化';
    else if (camp === 'good' && k.includes('lie')) comment = '藍方謊話 → 罕見, 藍贏率變化';
    else if (camp === 'evil' && k.includes('truthful')) comment = '紅方真話 (混淆) → 紅贏率變化';
    else if (camp === 'evil' && k.includes('lie')) comment = '紅方謊話 (典型) → 紅贏率變化';
    lines.push(`| ${k} | ${c.total} | ${ev >= 0 ? '+' : ''}${ev.toFixed(2)}pp | ${comment} |`);
  }
  lines.push('');

  // ---- §8 結論 + AI hook ----
  lines.push('## 8. 結論 + AI hook 建議');
  lines.push('');
  lines.push('### 8.1 紅方謊話 vs 真話 (核心比對)');
  lines.push('');
  const redLie = campTruthStats.get('紅|lie');
  const redTruth = campTruthStats.get('紅|truthful');
  if (redLie) {
    lines.push(`- 紅謊話 N=${redLie.total} (lie rate ${pct(redLie.total, (redLie.total + (redTruth?.total ?? 0)))}%): 三紅率=${pct(redLie.three_red, redLie.total)}% (Δ=${(pctNum(redLie.three_red, redLie.total) - baseRedPct).toFixed(2)})`);
  }
  if (redTruth) {
    lines.push(`- 紅真話 N=${redTruth.total}: 三紅率=${pct(redTruth.three_red, redTruth.total)}% (Δ=${(pctNum(redTruth.three_red, redTruth.total) - baseRedPct).toFixed(2)})`);
  }
  lines.push('');
  lines.push('### 8.2 AI prior 應用');
  lines.push('');
  lines.push('```typescript');
  lines.push('// Prior LakeDeclareAccuracy_3outcome');
  lines.push('// P(outcome | declarer_role, declared_camp, actual_camp)');
  lines.push('// 用法: AI 是藍方觀察湖宣告 → 結合 declarer 角色 prior 估真假機率');
  lines.push('// 例: 紅方某角色實 lie rate / lie 後三紅率, 影響推論該宣告可信度');
  lines.push('export const LAKE_DECLARE_ACCURACY_3OUTCOME_PRIOR_2146 = {');
  lines.push('  perRoleLieRate: {');
  for (const role of roleSorted) {
    const rtc = roleTotalCount.get(role)!;
    const lie = pctNum(rtc.lie, rtc.total);
    lines.push(`    ${role}: { total: ${rtc.total}, truthful: ${rtc.truthful}, lie: ${rtc.lie}, lieRate: ${(lie / 100).toFixed(4)} },`);
  }
  lines.push('  },');
  lines.push('  perCampLieRateOutcome: {');
  for (const [k, c] of campTruthSorted) {
    lines.push(`    ${JSON.stringify(k)}: { total: ${c.total}, three_red: ${c.three_red}, three_blue_alive: ${c.three_blue_alive}, three_blue_dead: ${c.three_blue_dead} },`);
  }
  lines.push('  },');
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('## 9. Limitations');
  lines.push('');
  lines.push('- Sheets parser 早期可能標 declaration 為 actual (待 Edward 確認 bug 範圍)');
  lines.push('- 7+ 人局才啟用湖 → 樣本以 10p 為主');
  lines.push('- 部分玩家 (sheets:Sin/HAO/etc) 在多角色都有大量湖樣本, prior 偏向資深玩家行為');
  lines.push('- Lie/truth 由 declared !== actual 推得 (link.truthful), 對 unknown 角色 (parser 邊界 case) 不計');
  lines.push('');

  lines.push('## 10. Invariant');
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
