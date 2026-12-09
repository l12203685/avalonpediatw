/**
 * Loop 112 — 湖中 (Lady of the Lake) 順序流向 × 3 outcome (Edward 2026-04-25 re-cut of L89).
 *
 * Re-cut L89 (lake transition graph) by 3 outcomes.
 *   - 各 (holder camp → target camp) transition 在 3 outcome 中分布如何？
 *   - 第 1 / 2 / 3 次湖（依序傳遞）的 outcome 分布
 *   - 「真話 vs 假話」湖宣稱 × outcome
 *   - 「藍持湖刺紅」vs 「紅持湖刺藍」的 outcome 影響
 *
 * Output: features_study_lake_flow_3outcome_loop112.md
 *
 * Read-only / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_lake_flow_3outcome_loop112.ts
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
import type { CampV2 } from '../packages/shared/src/types/game_v2';

const LOOP_ITER = 112;
const FEATURE = 'lake_flow_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_lake_flow_3outcome_loop112.ts`;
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

  // Lake transitions: holder camp → target camp 4 buckets
  const transitionStats: Map<string, ComboCount> = new Map();
  // Per-link sequence index (1st lake, 2nd, 3rd...)
  const linkIndexStats: Map<number, ComboCount> = new Map();
  // Truth bucket
  const truthStats: Map<string, ComboCount> = new Map();
  // Holder role × target role transitions
  const roleRoleStats: Map<string, ComboCount> = new Map();
  // Holder role × declared camp
  const declarationStats: Map<string, ComboCount> = new Map();
  // Game-level: was lake even used?
  const lakeUsageStats: Map<string, ComboCount> = new Map();
  // # of lake links per game
  const linkCountStats: Map<number, ComboCount> = new Map();
  // Lake link by round number (round of lake usage)
  const linkByRoundStats: Map<number, ComboCount> = new Map();
  // First lake direction (holder camp → target camp at first lake)
  const firstLakeDirStats: Map<string, ComboCount> = new Map();
  // Holder seat at first lake (10p only)
  const firstLakeHolderSeatStats: Map<number, ComboCount> = new Map();
  // Truth × link index
  const truthByLinkIdxStats: Map<string, ComboCount> = new Map();
  // 紅方 holder 的「謊報」vs「真話」分布
  const redHolderTruthStats: Map<string, ComboCount> = new Map();
  // 藍方 holder 的「真話」vs「謊報」分布
  const blueHolderTruthStats: Map<string, ComboCount> = new Map();

  let gamesWithLake = 0;
  let totalLinks = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    const lakeUsed = g.ladyChain && g.ladyChain.length > 0;
    let usageKey = lakeUsed ? 'lake_used' : 'no_lake';
    let usageStats = lakeUsageStats.get(usageKey);
    if (!usageStats) { usageStats = newComboCount(); lakeUsageStats.set(usageKey, usageStats); }
    bumpCombo(usageStats, o);

    if (!lakeUsed) continue;
    gamesWithLake++;

    const links = g.ladyChain!;
    const linkCount = links.length;
    let lcs = linkCountStats.get(linkCount);
    if (!lcs) { lcs = newComboCount(); linkCountStats.set(linkCount, lcs); }
    bumpCombo(lcs, o);

    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      seatRole[seat] = deriveRoleLabel(seat, roles, playerCount);
    }

    for (let i = 0; i < links.length; i++) {
      const link = links[i];
      totalLinks++;
      const holderRole = seatRole[link.holderSeat] ?? 'unknown';
      const targetRole = seatRole[link.targetSeat] ?? 'unknown';
      const holderCamp = campOf(holderRole);
      const targetCamp = campOf(targetRole);

      // Transition (holder camp → target camp)
      const transKey = `${campLabel(holderCamp)}→${campLabel(targetCamp)}`;
      let ts = transitionStats.get(transKey);
      if (!ts) { ts = newComboCount(); transitionStats.set(transKey, ts); }
      bumpCombo(ts, o);

      // Link index (1st, 2nd, 3rd lake)
      const linkIdx = i + 1;
      let lis = linkIndexStats.get(linkIdx);
      if (!lis) { lis = newComboCount(); linkIndexStats.set(linkIdx, lis); }
      bumpCombo(lis, o);

      // Truth
      const truthKey = link.truthful ? 'truthful' : 'lie';
      let trus = truthStats.get(truthKey);
      if (!trus) { trus = newComboCount(); truthStats.set(truthKey, trus); }
      bumpCombo(trus, o);

      // Truth × link idx
      const truthIdxKey = `idx${linkIdx}|${truthKey}`;
      let tisl = truthByLinkIdxStats.get(truthIdxKey);
      if (!tisl) { tisl = newComboCount(); truthByLinkIdxStats.set(truthIdxKey, tisl); }
      bumpCombo(tisl, o);

      // Per-camp truth split
      if (holderCamp === 'evil') {
        let rht = redHolderTruthStats.get(truthKey);
        if (!rht) { rht = newComboCount(); redHolderTruthStats.set(truthKey, rht); }
        bumpCombo(rht, o);
      } else if (holderCamp === 'good') {
        let bht = blueHolderTruthStats.get(truthKey);
        if (!bht) { bht = newComboCount(); blueHolderTruthStats.set(truthKey, bht); }
        bumpCombo(bht, o);
      }

      // Lake link by round (the ladyChain link.round)
      const lakeRound = link.round;
      if (lakeRound >= 1 && lakeRound <= 5) {
        let lbrs = linkByRoundStats.get(lakeRound);
        if (!lbrs) { lbrs = newComboCount(); linkByRoundStats.set(lakeRound, lbrs); }
        bumpCombo(lbrs, o);
      }

      // First lake direction
      if (i === 0) {
        let fl = firstLakeDirStats.get(transKey);
        if (!fl) { fl = newComboCount(); firstLakeDirStats.set(transKey, fl); }
        bumpCombo(fl, o);
        if (playerCount === 10 && link.holderSeat >= 1 && link.holderSeat <= 10) {
          let flh = firstLakeHolderSeatStats.get(link.holderSeat);
          if (!flh) { flh = newComboCount(); firstLakeHolderSeatStats.set(link.holderSeat, flh); }
          bumpCombo(flh, o);
        }
      }

      // Holder role × target role (skip unknown)
      if (holderRole !== 'unknown' && targetRole !== 'unknown') {
        const rkey = `${ROLE_ZH[holderRole]}→${ROLE_ZH[targetRole]}`;
        let rs = roleRoleStats.get(rkey);
        if (!rs) { rs = newComboCount(); roleRoleStats.set(rkey, rs); }
        bumpCombo(rs, o);
      }

      // Holder × declaration
      if (holderRole !== 'unknown') {
        const dkey = `${ROLE_ZH[holderRole]}|宣稱:${campLabel(link.declaration as CampV2)}|實際:${campLabel(link.actual as CampV2)}`;
        let ds = declarationStats.get(dkey);
        if (!ds) { ds = newComboCount(); declarationStats.set(dkey, ds); }
        bumpCombo(ds, o);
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
  lines.push(`# Feature Study (re-cut) — 湖中順序流向 × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 directive');
  lines.push('');
  lines.push('Re-cut L89 (lake transition graph) by 3 outcomes.');
  lines.push('問題：');
  lines.push('1. 湖中傳遞 (holder camp → target camp) 在 3 outcome 下的分布偏移？');
  lines.push('2. 真話/假話宣稱在 3 outcome 下分布？「謊報」是否預示三藍死（紅方持湖騙藍方）？');
  lines.push('3. 第 1/2/3 次湖（依序）對 outcome 的影響？');
  lines.push('4. 不用湖 vs 用湖 → 三 outcome 分布差？');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 含湖場數: ${gamesWithLake}`);
  lines.push(`- 總湖傳遞 links: ${totalLinks}`);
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

  lines.push('## 2. 用湖 vs 不用湖 × 3 outcome');
  lines.push('');
  lines.push('| 狀態 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  for (const [k, c] of lakeUsageStats.entries()) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 3. 湖傳遞陣營 transition × 3 outcome');
  lines.push('');
  lines.push('Holder camp → Target camp 4 種：藍→藍、藍→紅、紅→藍、紅→紅');
  lines.push('');
  lines.push('| Transition | N | 三紅% | 三藍活% | 三藍死% | Δ 三紅 | Δ 三藍死 |');
  lines.push('|---|---|---|---|---|---|---|');
  const transSorted = [...transitionStats.entries()].sort((a, b) => b[1].total - a[1].total);
  for (const [k, c] of transSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const dr = tr - baseRedPct;
    const dbd = tbd - baseBlueDeadPct;
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${dr >= 0 ? '+' : ''}${dr.toFixed(2)} | ${dbd >= 0 ? '+' : ''}${dbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 4. 湖中真話/假話 × 3 outcome');
  lines.push('');
  lines.push('| 宣告 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  for (const [k, c] of truthStats.entries()) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 5. 第 N 次湖 × 3 outcome');
  lines.push('');
  lines.push('| 順序 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const linkIdxSorted = [...linkIndexStats.entries()].sort((a, b) => a[0] - b[0]);
  for (const [i, c] of linkIdxSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| 第 ${i} 次 | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 6. Holder role × Target role × 3 outcome (top 30 by N)');
  lines.push('');
  lines.push('| 角色 transition | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const roleRoleSorted = [...roleRoleStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  for (const [k, c] of roleRoleSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7. Holder role × 宣稱結果 × 3 outcome (top 30 by N)');
  lines.push('');
  lines.push('| Holder/宣稱/實際 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const decSorted = [...declarationStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  for (const [k, c] of decSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7.5 湖傳遞 round (link.round) × 3 outcome');
  lines.push('');
  lines.push('| Round | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const lbrSorted = [...linkByRoundStats.entries()].sort((a, b) => a[0] - b[0]);
  for (const [r, c] of lbrSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| R${r} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7.6 第一次湖：方向 × 3 outcome');
  lines.push('');
  lines.push('| 第一湖 transition | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const fldSorted = [...firstLakeDirStats.entries()].sort((a, b) => b[1].total - a[1].total);
  for (const [k, c] of fldSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7.7 第一次湖 holder seat (10p only) × 3 outcome');
  lines.push('');
  lines.push('| Holder seat | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const flhSorted = [...firstLakeHolderSeatStats.entries()].sort((a, b) => a[0] - b[0]);
  for (const [s, c] of flhSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${s} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7.8 紅方 holder 真話 vs 謊報 × 3 outcome');
  lines.push('');
  lines.push('| 紅方 holder 行為 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  for (const [k, c] of redHolderTruthStats.entries()) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7.9 藍方 holder 真話 vs 謊報 × 3 outcome');
  lines.push('');
  lines.push('| 藍方 holder 行為 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  for (const [k, c] of blueHolderTruthStats.entries()) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7.10 真話 vs 謊報 × link 順序 × 3 outcome');
  lines.push('');
  lines.push('| 順序+真假 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const tilSorted = [...truthByLinkIdxStats.entries()].sort((a, b) => {
    const ai = parseInt(a[0].split('|')[0].slice(3));
    const bi = parseInt(b[0].split('|')[0].slice(3));
    if (ai !== bi) return ai - bi;
    return a[0].localeCompare(b[0]);
  });
  for (const [k, c] of tilSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 8. 湖傳遞次數 × 3 outcome');
  lines.push('');
  lines.push('| 湖次數 | N games | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const lcSorted = [...linkCountStats.entries()].sort((a, b) => a[0] - b[0]);
  for (const [k, c] of lcSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} 次 | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 9. 顯著模式');
  lines.push('');
  lines.push('### 9.1 紅方持湖（紅→? transition）outcome 偏移');
  lines.push('');
  const redToBlue = transitionStats.get('紅→藍');
  const redToRed = transitionStats.get('紅→紅');
  if (redToBlue) {
    lines.push(`紅→藍：N=${redToBlue.total}, 三紅率=${pct(redToBlue.three_red, redToBlue.total)}%（baseline ${baseRedPct.toFixed(2)}%, Δ=${(pctNum(redToBlue.three_red, redToBlue.total) - baseRedPct).toFixed(2)}）, 三藍死率=${pct(redToBlue.three_blue_dead, redToBlue.total)}%（baseline ${baseBlueDeadPct.toFixed(2)}%, Δ=${(pctNum(redToBlue.three_blue_dead, redToBlue.total) - baseBlueDeadPct).toFixed(2)}）`);
  }
  if (redToRed) {
    lines.push(`紅→紅：N=${redToRed.total}, 三紅率=${pct(redToRed.three_red, redToRed.total)}%, 三藍死率=${pct(redToRed.three_blue_dead, redToRed.total)}%（紅方刻意傳給紅方 = self-info loss）`);
  }
  lines.push('');

  lines.push('### 9.2 假話宣稱 outcome 偏移');
  lines.push('');
  const liarSlot = truthStats.get('lie');
  const truthSlot = truthStats.get('truthful');
  if (liarSlot && truthSlot) {
    lines.push(`謊報 N=${liarSlot.total} (${pct(liarSlot.total, totalLinks)}% of links): 三紅率=${pct(liarSlot.three_red, liarSlot.total)}%, 三藍死率=${pct(liarSlot.three_blue_dead, liarSlot.total)}%, 三藍活率=${pct(liarSlot.three_blue_alive, liarSlot.total)}%`);
    lines.push(`真話 N=${truthSlot.total}: 三紅率=${pct(truthSlot.three_red, truthSlot.total)}%, 三藍死率=${pct(truthSlot.three_blue_dead, truthSlot.total)}%, 三藍活率=${pct(truthSlot.three_blue_alive, truthSlot.total)}%`);
  }
  lines.push('');

  lines.push('## 10. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorLakeFlow_3outcome:');
  lines.push('//   P(outcome | holderCamp, targetCamp, linkIdx)');
  lines.push('//   P(outcome | declaration vs actual)');
  lines.push('// AI 是藍方 + 觀察湖傳遞 → 估該傳遞之後的 outcome bayesian update');
  lines.push('// 例：紅→紅 → 三藍死率上升 (=紅方自肥) → AI 應加強對下游紅方嫌疑');
  lines.push('```');
  lines.push('');

  lines.push('## 11. Limitations');
  lines.push('');
  lines.push('- 湖中只在 7+ 人局啟用 → 樣本以 10p 為主');
  lines.push('- declaration vs actual：早期 Sheets parser 可能標 declaration 為 actual（待 Edward 確認 bug 範圍）');
  lines.push('');

  lines.push('## 12. Invariant');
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
