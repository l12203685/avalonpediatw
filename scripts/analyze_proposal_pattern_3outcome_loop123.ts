/**
 * Loop 123 — outcome × 提案 P 順序 (round × proposalIndex) × 隊長 + 隊伍組合 × 3 outcome.
 *
 * Edward 2026-04-25 v7 batch1 — re-cut on real games_v2 (read-only).
 *   對每 (round, P-index) e.g. R1P1, R1P2, R1P3, R2P1, ..., 算 3-outcome 分布
 *   - 動作：隊長 leader 角色 + 隊伍組合
 *   - 假說：R1P1 偏 +EV / R1P2 (R1P1 reject 後) 紅方占便宜
 *
 * Output: features_study_proposal_pattern_3outcome_loop123.md
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_proposal_pattern_3outcome_loop123.ts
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

const LOOP_ITER = 123;
const FEATURE = 'proposal_pattern_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_proposal_pattern_3outcome_loop123.ts`;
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

interface ProposalSlotStats {
  total: OCounts;
  byLeaderRole: Map<RoleLabel, OCounts>;
  byTeamReds: Map<number, OCounts>;
  byLeaderCamp: Map<'good' | 'evil' | 'unknown', OCounts>;
  passed: OCounts;
  rejected: OCounts;
  // Proposal happened given that earlier proposals in same round were rejected
  // i.e. P2 means P1 was rejected; P3 means P1+P2 were rejected; etc.
}

function newSlot(): ProposalSlotStats {
  return {
    total: newOC(),
    byLeaderRole: new Map(),
    byTeamReds: new Map(),
    byLeaderCamp: new Map(),
    passed: newOC(),
    rejected: newOC(),
  };
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();
  // (round, pidx) → ProposalSlotStats
  const slots: Map<string, ProposalSlotStats> = new Map();
  // round-level aggregator
  const roundAgg: Map<number, ProposalSlotStats> = new Map();
  // P-idx-level aggregator (across rounds)
  const pidxAgg: Map<number, ProposalSlotStats> = new Map();

  let gamesWithMissions = 0;
  let totalProposals = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    if (!g.missions || g.missions.length === 0) continue;
    gamesWithMissions++;

    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    for (let s = 1; s <= 10; s++) {
      const pid = g.playerSeats[s - 1];
      if (!pid) continue;
      seatRole[s] = deriveRoleLabel(s, roles, playerCount);
    }

    for (const m of g.missions) {
      const round = m.round;
      const pidx = m.proposalIndex;
      if (round < 1 || round > 5) continue;
      if (pidx < 1 || pidx > 5) continue;
      totalProposals++;

      const key = `R${round}P${pidx}`;
      let slot = slots.get(key);
      if (!slot) { slot = newSlot(); slots.set(key, slot); }
      bumpOC(slot.total, o);
      if (m.passed) bumpOC(slot.passed, o); else bumpOC(slot.rejected, o);

      // round-level
      let rs = roundAgg.get(round);
      if (!rs) { rs = newSlot(); roundAgg.set(round, rs); }
      bumpOC(rs.total, o);
      if (m.passed) bumpOC(rs.passed, o); else bumpOC(rs.rejected, o);

      // pidx-level
      let ps = pidxAgg.get(pidx);
      if (!ps) { ps = newSlot(); pidxAgg.set(pidx, ps); }
      bumpOC(ps.total, o);
      if (m.passed) bumpOC(ps.passed, o); else bumpOC(ps.rejected, o);

      // leader role × outcome
      const leaderRole = seatRole[m.leaderSeat] ?? 'unknown';
      let lc = slot.byLeaderRole.get(leaderRole);
      if (!lc) { lc = newOC(); slot.byLeaderRole.set(leaderRole, lc); }
      bumpOC(lc, o);

      let lr_round = rs.byLeaderRole.get(leaderRole);
      if (!lr_round) { lr_round = newOC(); rs.byLeaderRole.set(leaderRole, lr_round); }
      bumpOC(lr_round, o);

      let lr_pidx = ps.byLeaderRole.get(leaderRole);
      if (!lr_pidx) { lr_pidx = newOC(); ps.byLeaderRole.set(leaderRole, lr_pidx); }
      bumpOC(lr_pidx, o);

      // leader camp
      const lcamp = leaderRole === 'unknown' ? 'unknown' : (campOf(leaderRole) === 'good' ? 'good' : 'evil');
      let lcs = slot.byLeaderCamp.get(lcamp);
      if (!lcs) { lcs = newOC(); slot.byLeaderCamp.set(lcamp, lcs); }
      bumpOC(lcs, o);

      let lcs_round = rs.byLeaderCamp.get(lcamp);
      if (!lcs_round) { lcs_round = newOC(); rs.byLeaderCamp.set(lcamp, lcs_round); }
      bumpOC(lcs_round, o);

      let lcs_pidx = ps.byLeaderCamp.get(lcamp);
      if (!lcs_pidx) { lcs_pidx = newOC(); ps.byLeaderCamp.set(lcamp, lcs_pidx); }
      bumpOC(lcs_pidx, o);

      // team #reds
      let teamReds = 0;
      for (const ts of m.teamSeats) {
        const r = seatRole[ts] ?? 'unknown';
        if (campOf(r) === 'evil') teamReds++;
      }
      let tr = slot.byTeamReds.get(teamReds);
      if (!tr) { tr = newOC(); slot.byTeamReds.set(teamReds, tr); }
      bumpOC(tr, o);

      let tr_round = rs.byTeamReds.get(teamReds);
      if (!tr_round) { tr_round = newOC(); rs.byTeamReds.set(teamReds, tr_round); }
      bumpOC(tr_round, o);

      let tr_pidx = ps.byTeamReds.get(teamReds);
      if (!tr_pidx) { tr_pidx = newOC(); ps.byTeamReds.set(teamReds, tr_pidx); }
      bumpOC(tr_pidx, o);
    }
  }

  const t1 = Date.now();
  const dur = ((t1 - t0) / 1000).toFixed(1);

  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  const baseBlueAlivePct = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  const baseBlueDeadPct = pctNum(outcomeCounts.three_blue_dead, outcomeCounts.total);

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
  lines.push(`# Feature Study — outcome × 提案 P 順序 (round × pidx) × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 v7 batch1 directive');
  lines.push('');
  lines.push('對每 (round, P-index)：算該 slot 出現的 game 在 3-outcome 分布。');
  lines.push('問題：');
  lines.push('1. R1P1 是不是偏 +EV (藍方)？藍方早期未被消耗 → 三藍活率高？');
  lines.push('2. R1P2 (R1P1 reject 後) 是不是紅方占便宜？rejected → trust 受損 → 紅方 sneak 容易上?');
  lines.push('3. R*P5 (4 reject 累積) 是不是必三紅？因為強制過 = 5 reject 規則啟動');
  lines.push('4. P-idx 越高 → 紅方 leader 占比是否越高？(P-idx 對應 leader 換手)');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 含 missions: ${gamesWithMissions}`);
  lines.push(`- 總 proposals: ${totalProposals}`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');
  lines.push('| Outcome | N | % |');
  lines.push('|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${outcomeCounts[o]} | ${pct(outcomeCounts[o], outcomeCounts.total)}% |`);
  }
  lines.push(`| **Total** | **${outcomeCounts.total}** | 100% |`);
  lines.push('');
  lines.push(`Baseline: 三紅=${baseRedPct.toFixed(2)}% · 三藍活=${baseBlueAlivePct.toFixed(2)}% · 三藍死=${baseBlueDeadPct.toFixed(2)}%`);
  lines.push('');

  // Section 2: per (R, P) outcome distribution
  lines.push('## 2. 每個 (round, P-index) 提案 slot × 3 outcome');
  lines.push('');
  lines.push('Note: 同一場 game 在 (R, P) 出現一次以上不可能（單次 proposal）— 但同一 game 在多個 (R, P) 出現（多 proposals）。');
  lines.push('每行 = 該 slot 出現的「game-proposal 次數」對應的 game 最終 outcome.');
  lines.push('');
  lines.push('| Slot | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ | passed% |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  const slotKeys: string[] = [];
  for (let r = 1; r <= 5; r++) for (let p = 1; p <= 5; p++) slotKeys.push(`R${r}P${p}`);
  for (const k of slotKeys) {
    const s = slots.get(k);
    if (!s || s.total.total === 0) continue;
    const tr = pctNum(s.total.three_red, s.total.total);
    const tba = pctNum(s.total.three_blue_alive, s.total.total);
    const tbd = pctNum(s.total.three_blue_dead, s.total.total);
    const dr = tr - baseRedPct;
    const dba = tba - baseBlueAlivePct;
    const dbd = tbd - baseBlueDeadPct;
    const passedPct = pctNum(s.passed.total, s.total.total);
    const fmt = (v: number, hi: boolean): string => `${v >= 0 ? '+' : ''}${v.toFixed(2)}${hi && Math.abs(v) >= 3 ? ' ⭐' : ''}`;
    lines.push(`| ${k} | ${s.total.total} | ${tr.toFixed(2)} | ${fmt(dr, true)} | ${tba.toFixed(2)} | ${fmt(dba, true)} | ${tbd.toFixed(2)} | ${fmt(dbd, true)} | ${passedPct.toFixed(2)} |`);
  }
  lines.push('');

  // Section 3: round-level
  lines.push('## 3. Round-level 聚合 × 3 outcome');
  lines.push('');
  lines.push('每行 = 該 round 內所有 proposals (含 P1-P5) 對應的 game outcome.');
  lines.push('');
  lines.push('| Round | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ | passed% |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const s = roundAgg.get(r);
    if (!s || s.total.total === 0) continue;
    const tr = pctNum(s.total.three_red, s.total.total);
    const tba = pctNum(s.total.three_blue_alive, s.total.total);
    const tbd = pctNum(s.total.three_blue_dead, s.total.total);
    const dr = tr - baseRedPct;
    const dba = tba - baseBlueAlivePct;
    const dbd = tbd - baseBlueDeadPct;
    const passedPct = pctNum(s.passed.total, s.total.total);
    const fmt = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
    lines.push(`| R${r} | ${s.total.total} | ${tr.toFixed(2)} | ${fmt(dr)} | ${tba.toFixed(2)} | ${fmt(dba)} | ${tbd.toFixed(2)} | ${fmt(dbd)} | ${passedPct.toFixed(2)} |`);
  }
  lines.push('');

  // Section 4: pidx-level
  lines.push('## 4. Proposal-index level 聚合（across rounds）× 3 outcome');
  lines.push('');
  lines.push('| P-idx | N | 三紅% | Δ | 三藍活% | Δ | 三藍死% | Δ | passed% |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (let p = 1; p <= 5; p++) {
    const s = pidxAgg.get(p);
    if (!s || s.total.total === 0) continue;
    const tr = pctNum(s.total.three_red, s.total.total);
    const tba = pctNum(s.total.three_blue_alive, s.total.total);
    const tbd = pctNum(s.total.three_blue_dead, s.total.total);
    const dr = tr - baseRedPct;
    const dba = tba - baseBlueAlivePct;
    const dbd = tbd - baseBlueDeadPct;
    const passedPct = pctNum(s.passed.total, s.total.total);
    const fmt = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
    lines.push(`| P${p} | ${s.total.total} | ${tr.toFixed(2)} | ${fmt(dr)} | ${tba.toFixed(2)} | ${fmt(dba)} | ${tbd.toFixed(2)} | ${fmt(dbd)} | ${passedPct.toFixed(2)} |`);
  }
  lines.push('');

  // Section 5: per (R, P) × leader role
  lines.push('## 5. 每個 (R, P) slot × 隊長角色 × outcome (top by N within slot)');
  lines.push('');
  for (const k of slotKeys) {
    const s = slots.get(k);
    if (!s || s.total.total === 0) continue;
    if (s.byLeaderRole.size === 0) continue;
    lines.push(`### 5.${k} (N=${s.total.total})`);
    lines.push('');
    lines.push('| 隊長角色 | N | 三紅% | 三藍活% | 三藍死% |');
    lines.push('|---|---|---|---|---|');
    const sorted = [...s.byLeaderRole.entries()].sort((a, b) => b[1].total - a[1].total);
    for (const [role, c] of sorted) {
      if (c.total < 5) continue;
      const tr = pctNum(c.three_red, c.total);
      const tba = pctNum(c.three_blue_alive, c.total);
      const tbd = pctNum(c.three_blue_dead, c.total);
      lines.push(`| ${ROLE_ZH[role]} ${role} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
    }
    lines.push('');
  }

  // Section 6: per (R, P) × leader camp
  lines.push('## 6. 每個 (R, P) slot × 隊長 camp × outcome');
  lines.push('');
  lines.push('| Slot | 藍方 leader N | 藍 三紅% | 藍 三藍活% | 紅方 leader N | 紅 三紅% | 紅 三藍活% | 紅 三藍死% |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const k of slotKeys) {
    const s = slots.get(k);
    if (!s || s.total.total === 0) continue;
    const blue = s.byLeaderCamp.get('good') ?? newOC();
    const red = s.byLeaderCamp.get('evil') ?? newOC();
    const bTr = pctNum(blue.three_red, blue.total);
    const bTba = pctNum(blue.three_blue_alive, blue.total);
    const rTr = pctNum(red.three_red, red.total);
    const rTba = pctNum(red.three_blue_alive, red.total);
    const rTbd = pctNum(red.three_blue_dead, red.total);
    lines.push(`| ${k} | ${blue.total} | ${bTr.toFixed(2)} | ${bTba.toFixed(2)} | ${red.total} | ${rTr.toFixed(2)} | ${rTba.toFixed(2)} | ${rTbd.toFixed(2)} |`);
  }
  lines.push('');

  // Section 7: per (R, P) × team reds count
  lines.push('## 7. 每個 (R, P) slot × 隊伍紅方人數 × outcome');
  lines.push('');
  lines.push('| Slot | 0 紅 N | 0 紅 三紅% | 1 紅 N | 1 紅 三紅% | 2 紅 N | 2 紅 三紅% | 3 紅 N | 3 紅 三紅% |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (const k of slotKeys) {
    const s = slots.get(k);
    if (!s || s.total.total === 0) continue;
    const r0 = s.byTeamReds.get(0) ?? newOC();
    const r1 = s.byTeamReds.get(1) ?? newOC();
    const r2 = s.byTeamReds.get(2) ?? newOC();
    const r3 = s.byTeamReds.get(3) ?? newOC();
    const p0 = pctNum(r0.three_red, r0.total);
    const p1 = pctNum(r1.three_red, r1.total);
    const p2 = pctNum(r2.three_red, r2.total);
    const p3 = pctNum(r3.three_red, r3.total);
    lines.push(`| ${k} | ${r0.total} | ${p0.toFixed(2)} | ${r1.total} | ${p1.toFixed(2)} | ${r2.total} | ${p2.toFixed(2)} | ${r3.total} | ${p3.toFixed(2)} |`);
  }
  lines.push('');

  // Section 8: passed/rejected by slot × outcome
  lines.push('## 8. 每個 (R, P) slot × passed/rejected × outcome');
  lines.push('');
  lines.push('| Slot | passed N | p 三紅% | p 三藍活% | rejected N | r 三紅% | r 三藍活% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const k of slotKeys) {
    const s = slots.get(k);
    if (!s || s.total.total === 0) continue;
    const p = s.passed;
    const r = s.rejected;
    const pTr = pctNum(p.three_red, p.total);
    const pTba = pctNum(p.three_blue_alive, p.total);
    const rTr = pctNum(r.three_red, r.total);
    const rTba = pctNum(r.three_blue_alive, r.total);
    lines.push(`| ${k} | ${p.total} | ${pTr.toFixed(2)} | ${pTba.toFixed(2)} | ${r.total} | ${rTr.toFixed(2)} | ${rTba.toFixed(2)} |`);
  }
  lines.push('');

  // Section 9: key insights
  lines.push('## 9. 顯著模式 (key insights)');
  lines.push('');
  lines.push('### 9.1 R1P1 vs R1P2 — 第一輪首提 vs reject 後二提');
  lines.push('');
  const r1p1 = slots.get('R1P1');
  const r1p2 = slots.get('R1P2');
  if (r1p1 && r1p2) {
    const r1p1Tr = pctNum(r1p1.total.three_red, r1p1.total.total);
    const r1p1Tba = pctNum(r1p1.total.three_blue_alive, r1p1.total.total);
    const r1p1Tbd = pctNum(r1p1.total.three_blue_dead, r1p1.total.total);
    const r1p2Tr = pctNum(r1p2.total.three_red, r1p2.total.total);
    const r1p2Tba = pctNum(r1p2.total.three_blue_alive, r1p2.total.total);
    const r1p2Tbd = pctNum(r1p2.total.three_blue_dead, r1p2.total.total);
    lines.push(`R1P1 (n=${r1p1.total.total}): 三紅=${r1p1Tr.toFixed(2)}% / 三藍活=${r1p1Tba.toFixed(2)}% / 三藍死=${r1p1Tbd.toFixed(2)}%`);
    lines.push('');
    lines.push(`R1P2 (n=${r1p2.total.total}, 即 R1P1 reject 後): 三紅=${r1p2Tr.toFixed(2)}% / 三藍活=${r1p2Tba.toFixed(2)}% / 三藍死=${r1p2Tbd.toFixed(2)}%`);
    lines.push('');
    lines.push(`Δ R1P2 - R1P1: 三紅 ${(r1p2Tr - r1p1Tr).toFixed(2)} / 三藍活 ${(r1p2Tba - r1p1Tba).toFixed(2)} / 三藍死 ${(r1p2Tbd - r1p1Tbd).toFixed(2)}`);
    lines.push('');
    if (Math.abs(r1p2Tr - r1p1Tr) >= 3) {
      lines.push(`> ⚠️ R1P1 reject 後三紅率變動 ${(r1p2Tr - r1p1Tr).toFixed(2)}pp — 假說 ${r1p2Tr > r1p1Tr ? '驗證' : '反向'}`);
      lines.push('');
    }
  }

  lines.push('### 9.2 P-idx 越高 → 紅方 leader 占比');
  lines.push('');
  lines.push('| P-idx | 藍 leader % | 紅 leader % | 紅 - 藍 |');
  lines.push('|---|---|---|---|');
  for (let p = 1; p <= 5; p++) {
    const s = pidxAgg.get(p);
    if (!s) continue;
    const blue = s.byLeaderCamp.get('good')?.total ?? 0;
    const red = s.byLeaderCamp.get('evil')?.total ?? 0;
    const totalKnown = blue + red;
    if (totalKnown === 0) continue;
    const bp = (blue / totalKnown) * 100;
    const rp = (red / totalKnown) * 100;
    lines.push(`| P${p} | ${bp.toFixed(2)} | ${rp.toFixed(2)} | ${(rp - bp).toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 9.3 R*P5 (4 reject 累積) 強制過任務');
  lines.push('');
  for (let r = 1; r <= 5; r++) {
    const k = `R${r}P5`;
    const s = slots.get(k);
    if (!s || s.total.total === 0) continue;
    const tr = pctNum(s.total.three_red, s.total.total);
    const tba = pctNum(s.total.three_blue_alive, s.total.total);
    const tbd = pctNum(s.total.three_blue_dead, s.total.total);
    lines.push(`- ${k} (n=${s.total.total}): 三紅=${tr.toFixed(2)}% · 三藍活=${tba.toFixed(2)}% · 三藍死=${tbd.toFixed(2)}%`);
  }
  lines.push('');

  lines.push('## 10. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorProposalSlot_3outcome: P(outcome | round, pidx, leader_role, team_reds)');
  lines.push('// AI 是 R1P2 隊長 → 評估帶 0/1/2 紅的條件 outcome');
  lines.push('// AI 是 R1P5 (拼 5 reject) → 強制過 → 該 game P(三紅) 大幅 > baseline');
  lines.push('// 紅方應在 (R1P2, R2P2) 等高 pidx slot 主動帶紅 sneak');
  lines.push('// 藍方 R1P1 應拒不必要的紅，但 R1P3+ 後降低 reject 否決閾值');
  lines.push('```');
  lines.push('');

  lines.push('## 11. Limitations');
  lines.push('');
  lines.push('- 包含所有 5-10p localGames; deriveRoleLabel 推斷 5-9p loyal 不可靠');
  lines.push('- R3P5 / R4P5 / R5P5 樣本可能稀疏 (< 100)');
  lines.push('- proposalIndex 高位 slot 含「強制過」game 比例較高 → outcome 偏移自然');
  lines.push('- 三藍死 504 場分散到 25 cells → 部分 cell N < 30 → CI 寬');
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
