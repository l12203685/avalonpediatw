/**
 * Loop 127 — 隊長 reject 後下一提案 pivot × 3 outcome.
 *
 * Edward 2026-04-25 v7 batch1 — re-cut on real games_v2 (read-only).
 *   - 對每 reject (vote 否決) → 看下一提案 P-index 的隊伍組合 vs 上一個提案
 *   - pivot 模式: 換多少人? 砍誰? 加誰?
 *   - 對應 outcome (該局走向)
 *
 *   主要 metric:
 *     - changeCount = |新 team \ 舊 team| + |舊 team \ 新 team|
 *     - removed = 舊 team \ 新 team (砍誰)
 *     - added = 新 team \ 舊 team (加誰)
 *     - leaderChange = 新 leader != 舊 leader (理論一定成立 — leader rotates)
 *
 * Output: features_study_leader_pivot_after_reject_3outcome_loop127.md
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_leader_pivot_after_reject_3outcome_loop127.ts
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

const LOOP_ITER = 127;
const FEATURE = 'leader_pivot_after_reject_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_leader_pivot_after_reject_3outcome_loop127.ts`;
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

interface PivotStats {
  count: OCounts;
  // 新增 / 移除人數
  added0: OCounts; // 0 人改變
  added1: OCounts; // 1 人改變
  added2: OCounts; // 2 人改變
  added3plus: OCounts;
  // 加紅 vs 加藍
  addedRed: OCounts;
  addedBlue: OCounts;
  removedRed: OCounts;
  removedBlue: OCounts;
  // 新 leader camp
  newLeaderBlue: OCounts;
  newLeaderRed: OCounts;
  // changeCount distribution
  changeCount: Map<number, OCounts>;
}

function newPS(): PivotStats {
  return {
    count: newOC(),
    added0: newOC(),
    added1: newOC(),
    added2: newOC(),
    added3plus: newOC(),
    addedRed: newOC(),
    addedBlue: newOC(),
    removedRed: newOC(),
    removedBlue: newOC(),
    newLeaderBlue: newOC(),
    newLeaderRed: newOC(),
    changeCount: new Map(),
  };
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();
  // round → PivotStats (前 P 後 P 對, 至少有後 P 存在 = 前 P 被 reject)
  const roundPivot: Map<number, PivotStats> = new Map();
  // (round, oldP) → PivotStats (e.g. R1P1→P2 vs R2P1→P2)
  const slotPivot: Map<string, PivotStats> = new Map();
  // 全聚合
  const allPivot = newPS();

  // Per-role 加/移
  type AddRemoveRole = Record<Outcome3, Map<RoleLabel, number>>;
  const addedRoleAgg: AddRemoveRole = {} as AddRemoveRole;
  const removedRoleAgg: AddRemoveRole = {} as AddRemoveRole;
  for (const o of OUTCOME3_ORDER) {
    addedRoleAgg[o] = new Map();
    removedRoleAgg[o] = new Map();
  }

  let totalPivotPairs = 0;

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

    // Sort missions by round, proposalIndex
    const sorted = [...g.missions].sort((a, b) => a.round !== b.round ? a.round - b.round : a.proposalIndex - b.proposalIndex);

    // Group by round
    const byRound: Map<number, typeof sorted> = new Map();
    for (const m of sorted) {
      let arr = byRound.get(m.round);
      if (!arr) { arr = []; byRound.set(m.round, arr); }
      arr.push(m);
    }

    for (const [round, props] of byRound.entries()) {
      // For each pair (P_k → P_{k+1}) where P_k was rejected
      for (let i = 0; i < props.length - 1; i++) {
        const prev = props[i];
        const next = props[i + 1];
        if (next.proposalIndex !== prev.proposalIndex + 1) continue; // skip non-adjacent
        if (prev.passed) continue; // only when prev was rejected
        totalPivotPairs++;

        const oldTeam = new Set<number>(prev.teamSeats);
        const newTeam = new Set<number>(next.teamSeats);
        const removed: number[] = [];
        const added: number[] = [];
        for (const s of oldTeam) if (!newTeam.has(s)) removed.push(s);
        for (const s of newTeam) if (!oldTeam.has(s)) added.push(s);
        const changeCount = removed.length + added.length;

        // record into multiple aggregators
        const aggs: PivotStats[] = [allPivot];
        let rs = roundPivot.get(round);
        if (!rs) { rs = newPS(); roundPivot.set(round, rs); }
        aggs.push(rs);

        const slotKey = `R${round}P${prev.proposalIndex}->P${next.proposalIndex}`;
        let ss = slotPivot.get(slotKey);
        if (!ss) { ss = newPS(); slotPivot.set(slotKey, ss); }
        aggs.push(ss);

        for (const a of aggs) {
          bumpOC(a.count, o);
          // changeCount bucket
          if (added.length === 0 && removed.length === 0) bumpOC(a.added0, o);
          else if (changeCount <= 2 && added.length <= 1 && removed.length <= 1) bumpOC(a.added1, o);
          else if (changeCount <= 4 && added.length <= 2 && removed.length <= 2) bumpOC(a.added2, o);
          else bumpOC(a.added3plus, o);

          // changeCount distribution
          let cm = a.changeCount.get(changeCount);
          if (!cm) { cm = newOC(); a.changeCount.set(changeCount, cm); }
          bumpOC(cm, o);

          // added camp
          let addedRed = 0, addedBlue = 0;
          for (const s of added) {
            const camp = seatCamp[s];
            if (camp === 'red') addedRed++;
            else if (camp === 'blue') addedBlue++;
          }
          if (addedRed > 0) bumpOC(a.addedRed, o);
          if (addedBlue > 0) bumpOC(a.addedBlue, o);
          // removed camp
          let removedRed = 0, removedBlue = 0;
          for (const s of removed) {
            const camp = seatCamp[s];
            if (camp === 'red') removedRed++;
            else if (camp === 'blue') removedBlue++;
          }
          if (removedRed > 0) bumpOC(a.removedRed, o);
          if (removedBlue > 0) bumpOC(a.removedBlue, o);

          // new leader camp
          const newLeaderCamp = seatCamp[next.leaderSeat];
          if (newLeaderCamp === 'blue') bumpOC(a.newLeaderBlue, o);
          else if (newLeaderCamp === 'red') bumpOC(a.newLeaderRed, o);
        }

        // role-level aggregator (added / removed)
        for (const s of added) {
          const r = seatRole[s];
          if (!r || r === 'unknown') continue;
          addedRoleAgg[o].set(r, (addedRoleAgg[o].get(r) ?? 0) + 1);
        }
        for (const s of removed) {
          const r = seatRole[s];
          if (!r || r === 'unknown') continue;
          removedRoleAgg[o].set(r, (removedRoleAgg[o].get(r) ?? 0) + 1);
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
  lines.push(`# Feature Study — 隊長 reject 後下一提案 pivot × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 v7 batch1 directive');
  lines.push('');
  lines.push('每個 reject (P_k 被否) → 後一提案 P_{k+1} 的 pivot 模式：');
  lines.push('- changeCount = |new ∖ old| + |old ∖ new| (對稱差)');
  lines.push('- removed: 舊 team 中誰被砍 (角色)');
  lines.push('- added: 新 team 中誰新加 (角色)');
  lines.push('- new leader camp');
  lines.push('');
  lines.push('問題：');
  lines.push('1. pivot 越大 → 三紅率越高 (混亂中紅方上隊)？');
  lines.push('2. 紅方加上一隊 → 三紅率上升？藍方加上 → 三藍活率上升？');
  lines.push('3. 砍誰 (removed role) 對 outcome 影響：砍真梅 → 三藍死 (因為 leader 不知 真梅)?');
  lines.push('4. 新 leader 是紅 vs 藍 → outcome 偏移?');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 總 pivot 對 (P_k reject → P_{k+1}): ${totalPivotPairs}`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');
  lines.push('| Outcome | N | % |');
  lines.push('|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${outcomeCounts[o]} | ${pct(outcomeCounts[o], outcomeCounts.total)}% |`);
  }
  lines.push(`| **Total pivot pairs** | **${allPivot.count.total}** | — |`);
  lines.push('');

  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  const baseBaPct = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  const baseBdPct = pctNum(outcomeCounts.three_blue_dead, outcomeCounts.total);

  // Section 2: changeCount distribution
  lines.push('## 2. changeCount 分布 × 3 outcome');
  lines.push('');
  lines.push('| changeCount | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const ccKeys = [...allPivot.changeCount.keys()].sort((a, b) => a - b);
  for (const k of ccKeys) {
    const c = allPivot.changeCount.get(k)!;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const dr = tr - baseRedPct;
    const dba = tba - baseBaPct;
    const dbd = tbd - baseBdPct;
    const fmt = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${fmt(dr)} | ${tba.toFixed(2)} | ${fmt(dba)} | ${tbd.toFixed(2)} | ${fmt(dbd)} |`);
  }
  lines.push('');

  // Section 3: per round
  lines.push('## 3. Per round pivot stats × 3 outcome');
  lines.push('');
  lines.push('| Round | pivot N | 三紅% | 三藍活% | 三藍死% | 加紅%(within pivots) | 砍紅%(within pivots) |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const s = roundPivot.get(r);
    if (!s || s.count.total === 0) continue;
    const tr = pctNum(s.count.three_red, s.count.total);
    const tba = pctNum(s.count.three_blue_alive, s.count.total);
    const tbd = pctNum(s.count.three_blue_dead, s.count.total);
    const ar = pctNum(s.addedRed.total, s.count.total);
    const rr = pctNum(s.removedRed.total, s.count.total);
    lines.push(`| R${r} | ${s.count.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${ar.toFixed(2)} | ${rr.toFixed(2)} |`);
  }
  lines.push('');

  // Section 4: 加紅 vs 加藍 對 outcome
  lines.push('## 4. 加紅 / 加藍 / 砍紅 / 砍藍 對 outcome 影響');
  lines.push('');
  lines.push('（per pivot pair：是否「at least one red was added」/ 「at least one blue was removed」 etc.）');
  lines.push('');
  lines.push('| 操作 | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ |');
  lines.push('|---|---|---|---|---|---|---|---|');
  const ops: [string, OCounts][] = [
    ['加紅 (≥1)', allPivot.addedRed],
    ['加藍 (≥1)', allPivot.addedBlue],
    ['砍紅 (≥1)', allPivot.removedRed],
    ['砍藍 (≥1)', allPivot.removedBlue],
  ];
  for (const [label, c] of ops) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    const fmt = (v: number, base: number): string => {
      const d = v - base;
      return `${d >= 0 ? '+' : ''}${d.toFixed(2)}`;
    };
    lines.push(`| ${label} | ${c.total} | ${tr.toFixed(2)} | ${fmt(tr, baseRedPct)} | ${tba.toFixed(2)} | ${fmt(tba, baseBaPct)} | ${tbd.toFixed(2)} | ${fmt(tbd, baseBdPct)} |`);
  }
  lines.push('');

  // Section 5: 新 leader camp
  lines.push('## 5. 新 leader camp × 3 outcome (在 pivot pair 中)');
  lines.push('');
  lines.push('| 新 leader | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const blueLead = allPivot.newLeaderBlue;
  const redLead = allPivot.newLeaderRed;
  lines.push(`| 藍方 | ${blueLead.total} | ${pct(blueLead.three_red, blueLead.total)} | ${pct(blueLead.three_blue_alive, blueLead.total)} | ${pct(blueLead.three_blue_dead, blueLead.total)} |`);
  lines.push(`| 紅方 | ${redLead.total} | ${pct(redLead.three_red, redLead.total)} | ${pct(redLead.three_blue_alive, redLead.total)} | ${pct(redLead.three_blue_dead, redLead.total)} |`);
  lines.push('');

  // Section 6: 砍誰 (removed roles per outcome)
  lines.push('## 6. 砍誰 (removed roles) per outcome');
  lines.push('');
  lines.push('| 角色 | 三紅 砍 N | 三藍活 砍 N | 三藍死 砍 N | 三紅% (within outcome) | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|---|---|');
  const allRoles: RoleLabel[] = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'];
  let trTotalRemoved = 0, tbaTotalRemoved = 0, tbdTotalRemoved = 0;
  for (const r of allRoles) {
    trTotalRemoved += removedRoleAgg.three_red.get(r) ?? 0;
    tbaTotalRemoved += removedRoleAgg.three_blue_alive.get(r) ?? 0;
    tbdTotalRemoved += removedRoleAgg.three_blue_dead.get(r) ?? 0;
  }
  for (const r of allRoles) {
    const trN = removedRoleAgg.three_red.get(r) ?? 0;
    const tbaN = removedRoleAgg.three_blue_alive.get(r) ?? 0;
    const tbdN = removedRoleAgg.three_blue_dead.get(r) ?? 0;
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${trN} | ${tbaN} | ${tbdN} | ${pct(trN, trTotalRemoved)} | ${pct(tbaN, tbaTotalRemoved)} | ${pct(tbdN, tbdTotalRemoved)} |`);
  }
  lines.push('');

  // Section 7: 加誰 (added roles per outcome)
  lines.push('## 7. 加誰 (added roles) per outcome');
  lines.push('');
  lines.push('| 角色 | 三紅 加 N | 三藍活 加 N | 三藍死 加 N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|---|---|');
  let trTotalAdded = 0, tbaTotalAdded = 0, tbdTotalAdded = 0;
  for (const r of allRoles) {
    trTotalAdded += addedRoleAgg.three_red.get(r) ?? 0;
    tbaTotalAdded += addedRoleAgg.three_blue_alive.get(r) ?? 0;
    tbdTotalAdded += addedRoleAgg.three_blue_dead.get(r) ?? 0;
  }
  for (const r of allRoles) {
    const trN = addedRoleAgg.three_red.get(r) ?? 0;
    const tbaN = addedRoleAgg.three_blue_alive.get(r) ?? 0;
    const tbdN = addedRoleAgg.three_blue_dead.get(r) ?? 0;
    lines.push(`| ${ROLE_ZH[r]} ${r} | ${trN} | ${tbaN} | ${tbdN} | ${pct(trN, trTotalAdded)} | ${pct(tbaN, tbaTotalAdded)} | ${pct(tbdN, tbdTotalAdded)} |`);
  }
  lines.push('');

  // Section 8: per slot pivot
  lines.push('## 8. Per slot pivot (R{round}P{from}→P{to}) × 3 outcome');
  lines.push('');
  lines.push('| Slot | N | 三紅% | 三藍活% | 三藍死% | 平均 changeCount |');
  lines.push('|---|---|---|---|---|---|');
  const slotKeys: string[] = [];
  for (let r = 1; r <= 5; r++) {
    for (let p = 1; p <= 4; p++) slotKeys.push(`R${r}P${p}->P${p + 1}`);
  }
  for (const k of slotKeys) {
    const s = slotPivot.get(k);
    if (!s || s.count.total === 0) continue;
    const tr = pctNum(s.count.three_red, s.count.total);
    const tba = pctNum(s.count.three_blue_alive, s.count.total);
    const tbd = pctNum(s.count.three_blue_dead, s.count.total);
    let totalCC = 0, n = 0;
    for (const [cc, c] of s.changeCount.entries()) {
      totalCC += cc * c.total;
      n += c.total;
    }
    const avgCC = n > 0 ? (totalCC / n).toFixed(2) : 'NA';
    lines.push(`| ${k} | ${s.count.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${avgCC} |`);
  }
  lines.push('');

  // Section 9: insights
  lines.push('## 9. 關鍵 insights');
  lines.push('');
  lines.push('### 9.1 pivot changeCount 對 outcome');
  lines.push('');
  if (ccKeys.length >= 2) {
    const small = allPivot.changeCount.get(ccKeys[0])!;
    const large = allPivot.changeCount.get(ccKeys[ccKeys.length - 1])!;
    lines.push(`小 pivot (changeCount=${ccKeys[0]}): n=${small.total}, 三紅%=${pct(small.three_red, small.total)}, 三藍活%=${pct(small.three_blue_alive, small.total)}`);
    lines.push(`大 pivot (changeCount=${ccKeys[ccKeys.length - 1]}): n=${large.total}, 三紅%=${pct(large.three_red, large.total)}, 三藍活%=${pct(large.three_blue_alive, large.total)}`);
    lines.push('');
  }

  lines.push('### 9.2 加紅 vs 加藍 對 outcome 衝擊');
  lines.push('');
  const arc = allPivot.addedRed;
  const abc = allPivot.addedBlue;
  if (arc.total > 0 && abc.total > 0) {
    const arRed = pctNum(arc.three_red, arc.total);
    const abRed = pctNum(abc.three_red, abc.total);
    lines.push(`加紅 → 三紅%=${arRed.toFixed(2)}% (Δ ${(arRed - baseRedPct).toFixed(2)})`);
    lines.push(`加藍 → 三紅%=${abRed.toFixed(2)}% (Δ ${(abRed - baseRedPct).toFixed(2)})`);
    lines.push(`加紅 - 加藍 三紅% Δ = ${(arRed - abRed).toFixed(2)} pp`);
    lines.push('');
  }

  lines.push('### 9.3 砍誰最致命？');
  lines.push('');
  lines.push('砍真梅 → 派西 / 真隊長失明 → 三藍死率高？');
  if (removedRoleAgg.three_blue_dead.get('merlin')) {
    const merRm = removedRoleAgg.three_blue_dead.get('merlin') ?? 0;
    const merRmTotal = (removedRoleAgg.three_red.get('merlin') ?? 0) + (removedRoleAgg.three_blue_alive.get('merlin') ?? 0) + merRm;
    const merBdPct = (merRm / merRmTotal) * 100;
    lines.push(`真梅被砍 in 三藍死局: ${merRm} / ${merRmTotal} = ${merBdPct.toFixed(2)}%`);
  }
  lines.push('');

  lines.push('### 9.4 「砍真梅」率 by outcome — 真梅遭砍與三藍死關聯');
  lines.push('');
  lines.push('| Outcome | 真梅被砍 N | 該 outcome 砍 total | 真梅被砍占比 |');
  lines.push('|---|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    const merN = removedRoleAgg[o].get('merlin') ?? 0;
    let total = 0;
    for (const r of allRoles) total += removedRoleAgg[o].get(r) ?? 0;
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${merN} | ${total} | ${pct(merN, total)} |`);
  }
  lines.push('');

  lines.push('### 9.5 「加紅方」次數 by round (紅方 sneak 上隊 trajectory)');
  lines.push('');
  lines.push('| Round | pivot N | 加紅 (≥1) N | 加紅% | 砍藍 (≥1) N | 砍藍% |');
  lines.push('|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const s = roundPivot.get(r);
    if (!s || s.count.total === 0) continue;
    lines.push(`| R${r} | ${s.count.total} | ${s.addedRed.total} | ${pct(s.addedRed.total, s.count.total)} | ${s.removedBlue.total} | ${pct(s.removedBlue.total, s.count.total)} |`);
  }
  lines.push('');

  lines.push('### 9.6 同 round 連 reject — 隨 P-idx pivot pattern 變化');
  lines.push('');
  lines.push('每個 round 內，連續 reject 後的 pivot 是否模式不同？(P1→P2 vs P2→P3 vs P3→P4 vs P4→P5)');
  lines.push('');
  lines.push('| Slot | N | avg changeCount | 加紅% | 三紅% |');
  lines.push('|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    for (let p = 1; p <= 4; p++) {
      const k = `R${r}P${p}->P${p + 1}`;
      const s = slotPivot.get(k);
      if (!s || s.count.total === 0) continue;
      let totalCC = 0, n = 0;
      for (const [cc, c] of s.changeCount.entries()) {
        totalCC += cc * c.total;
        n += c.total;
      }
      const avgCC = n > 0 ? (totalCC / n).toFixed(2) : 'NA';
      const arPct = pct(s.addedRed.total, s.count.total);
      const trPct = pct(s.count.three_red, s.count.total);
      lines.push(`| ${k} | ${s.count.total} | ${avgCC} | ${arPct} | ${trPct} |`);
    }
  }
  lines.push('');

  lines.push('## 10. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorLeaderPivot_3outcome:');
  lines.push('// P(outcome | round, prev_proposal, change_count, added_red_count, removed_role)');
  lines.push('// AI 接 R1P2 leader 後 → 上 P1 被 reject → 該 round changeCount=1 加紅 → P(三紅) ?');
  lines.push('// 紅方 leader 接 reject 後 → 加自己人 (red) → 三紅% 應升');
  lines.push('// 藍方 leader 接 reject 後 → 應砍掉懷疑紅 → 三藍活% 應升');
  lines.push('```');
  lines.push('');

  lines.push('## 11. Limitations');
  lines.push('');
  lines.push('- pivot pair 必須 prev.proposalIndex+1 = next.proposalIndex; 跳號的 mission 不算');
  lines.push('- removed/added 的角色推斷依賴 deriveRoleLabel; 5-9p loyal 推斷不可靠');
  lines.push('- 5 reject = 強制過任務 → 該 round 沒有 pivot 的最後一段（P5 過後 round 結束）');
  lines.push('- 三藍死 504 場 → 部分 cell N < 30');
  lines.push('');

  lines.push('## 12. Invariant');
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

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
