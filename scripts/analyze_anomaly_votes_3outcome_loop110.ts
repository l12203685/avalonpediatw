/**
 * Loop 110 — 異常票 (內黑/外白) × 3 outcome (Edward 2026-04-25 re-cut of L87).
 *
 * Re-cut L87 (anomaly votes per role per round) by 3 outcomes.
 * Asks: 異常票 pattern 是否在三紅 / 三藍活 / 三藍死 三種結局下不同？
 *
 * Output: features_study_anomaly_votes_3outcome_loop110.md
 *
 * Read-only / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_anomaly_votes_3outcome_loop110.ts
 */
import * as fs from 'fs';
import {
  Outcome3,
  OUTCOME3_LABELS,
  OUTCOME3_ORDER,
  RoleLabel,
  STAGING_DIR,
  ROLE_ZH,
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

const LOOP_ITER = 110;
const FEATURE = 'anomaly_votes_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_anomaly_votes_3outcome_loop110.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_loop${LOOP_ITER}.md`;

interface RoundCamp {
  // on-team votes (該 camp 該 round)
  onTeamVotes: number;
  onTeamApprove: number;
  onTeamReject: number; // = innerBlack
  // off-team votes
  offTeamVotes: number;
  offTeamApprove: number; // = outerWhite
  offTeamReject: number;
}

function newRoundCamp(): RoundCamp {
  return { onTeamVotes: 0, onTeamApprove: 0, onTeamReject: 0, offTeamVotes: 0, offTeamApprove: 0, offTeamReject: 0 };
}

interface PerRoundPerCampPerOutcome {
  // 5 rounds × 2 camps × 3 outcomes
  data: Record<Outcome3, Record<'blue' | 'red', Record<number, RoundCamp>>>;
}

function newAggregator(): PerRoundPerCampPerOutcome {
  const out: PerRoundPerCampPerOutcome = { data: {} as Record<Outcome3, Record<'blue' | 'red', Record<number, RoundCamp>>> };
  for (const o of OUTCOME3_ORDER) {
    out.data[o] = { blue: {}, red: {} };
    for (let r = 1; r <= 5; r++) {
      out.data[o].blue[r] = newRoundCamp();
      out.data[o].red[r] = newRoundCamp();
    }
  }
  return out;
}

// Per role per round per outcome
type PerRolePerRoundPerOutcome = Record<RoleLabel, Record<Outcome3, Record<number, RoundCamp>>>;

function newRoleAgg(): PerRolePerRoundPerOutcome {
  const out = {} as PerRolePerRoundPerOutcome;
  const roles: RoleLabel[] = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'];
  for (const role of roles) {
    out[role] = {} as Record<Outcome3, Record<number, RoundCamp>>;
    for (const o of OUTCOME3_ORDER) {
      out[role][o] = {};
      for (let r = 1; r <= 5; r++) out[role][o][r] = newRoundCamp();
    }
  }
  return out;
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const agg = newAggregator();
  const roleAgg = newRoleAgg();
  const outcomeCounts = newOutcomeCounts();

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
      if (m.votes === null || m.votes === undefined) continue;
      const round = m.round;
      if (round < 1 || round > 5) continue;
      const teamSet = new Set<number>(m.teamSeats);

      for (let seat = 1; seat <= 10; seat++) {
        const v = m.votes[seat - 1];
        if (v !== 'approve' && v !== 'reject') continue;
        const camp = seatCamp[seat];
        if (camp === null) continue;
        const role = seatRole[seat];
        if (!role || role === 'unknown') continue;
        const onTeam = teamSet.has(seat);

        const slot = agg.data[o][camp][round];
        const roleSlot = roleAgg[role][o][round];

        if (onTeam) {
          slot.onTeamVotes++;
          roleSlot.onTeamVotes++;
          if (v === 'approve') {
            slot.onTeamApprove++;
            roleSlot.onTeamApprove++;
          } else {
            slot.onTeamReject++;
            roleSlot.onTeamReject++;
          }
        } else {
          slot.offTeamVotes++;
          roleSlot.offTeamVotes++;
          if (v === 'approve') {
            slot.offTeamApprove++;
            roleSlot.offTeamApprove++;
          } else {
            slot.offTeamReject++;
            roleSlot.offTeamReject++;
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
  lines.push(`# Feature Study (re-cut) — 異常票 (內黑/外白) × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 directive');
  lines.push('');
  lines.push('Re-cut L87 with 3-outcome split. 問題：紅方在三紅 / 三藍死 / 三藍活 三種結局下，外白率 / 內黑率是否不同 pattern？藍方在三藍死 (被刺) 結局是否該 round 已有訊號？');
  lines.push('');

  lines.push('## 1. 數據來源 + Outcome 分布');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` collection (read-only)`);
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

  lines.push('## 2. Per outcome × camp × round 異常票率');
  lines.push('');
  lines.push('內黑率 = on-team reject / on-team votes');
  lines.push('外白率 = off-team approve / off-team votes');
  lines.push('');

  for (const o of OUTCOME3_ORDER) {
    lines.push(`### 2.${OUTCOME3_ORDER.indexOf(o) + 1} ${OUTCOME3_LABELS[o]} (n=${outcomeCounts[o]})`);
    lines.push('');
    lines.push('#### 藍方 (梅+派+忠 合併)');
    lines.push('');
    lines.push('| Round | on-team N | on-approve% | 內黑率 | off-team N | 外白率 |');
    lines.push('|---|---|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const c = agg.data[o].blue[r];
      lines.push(`| R${r} | ${c.onTeamVotes} | ${pct(c.onTeamApprove, c.onTeamVotes)}% | ${pct(c.onTeamReject, c.onTeamVotes)}% | ${c.offTeamVotes} | ${pct(c.offTeamApprove, c.offTeamVotes)}% |`);
    }
    lines.push('');
    lines.push('#### 紅方 (刺+娜+德+奧 合併)');
    lines.push('');
    lines.push('| Round | on-team N | on-approve% | 紅內黑率 | off-team N | 紅外白率 |');
    lines.push('|---|---|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const c = agg.data[o].red[r];
      lines.push(`| R${r} | ${c.onTeamVotes} | ${pct(c.onTeamApprove, c.onTeamVotes)}% | ${pct(c.onTeamReject, c.onTeamVotes)}% | ${c.offTeamVotes} | ${pct(c.offTeamApprove, c.offTeamVotes)}% |`);
    }
    lines.push('');
  }

  lines.push('## 3. 跨 outcome 對比 — 同 round 同 camp 三 outcome 並排');
  lines.push('');
  lines.push('### 3.1 紅方外白率（off-team approve %）');
  lines.push('');
  lines.push('| Round | 三紅% | 三藍活% | 三藍死% | 三紅 vs 藍活 Δ | 三藍死 vs 藍活 Δ |');
  lines.push('|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = pctNum(agg.data.three_red.red[r].offTeamApprove, agg.data.three_red.red[r].offTeamVotes);
    const tba = pctNum(agg.data.three_blue_alive.red[r].offTeamApprove, agg.data.three_blue_alive.red[r].offTeamVotes);
    const tbd = pctNum(agg.data.three_blue_dead.red[r].offTeamApprove, agg.data.three_blue_dead.red[r].offTeamVotes);
    lines.push(`| R${r} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${(tr - tba >= 0 ? '+' : '') + (tr - tba).toFixed(2)} | ${(tbd - tba >= 0 ? '+' : '') + (tbd - tba).toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 3.2 紅方內黑率（on-team reject % — 自殺式投票）');
  lines.push('');
  lines.push('| Round | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = pctNum(agg.data.three_red.red[r].onTeamReject, agg.data.three_red.red[r].onTeamVotes);
    const tba = pctNum(agg.data.three_blue_alive.red[r].onTeamReject, agg.data.three_blue_alive.red[r].onTeamVotes);
    const tbd = pctNum(agg.data.three_blue_dead.red[r].onTeamReject, agg.data.three_blue_dead.red[r].onTeamVotes);
    lines.push(`| R${r} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 3.3 藍方內黑率（藍方上隊還 reject — 罕見訊號）');
  lines.push('');
  lines.push('| Round | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = pctNum(agg.data.three_red.blue[r].onTeamReject, agg.data.three_red.blue[r].onTeamVotes);
    const tba = pctNum(agg.data.three_blue_alive.blue[r].onTeamReject, agg.data.three_blue_alive.blue[r].onTeamVotes);
    const tbd = pctNum(agg.data.three_blue_dead.blue[r].onTeamReject, agg.data.three_blue_dead.blue[r].onTeamVotes);
    lines.push(`| R${r} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 3.4 藍方外白率（藍方下隊還 approve — 鬆票訊號）');
  lines.push('');
  lines.push('| Round | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = pctNum(agg.data.three_red.blue[r].offTeamApprove, agg.data.three_red.blue[r].offTeamVotes);
    const tba = pctNum(agg.data.three_blue_alive.blue[r].offTeamApprove, agg.data.three_blue_alive.blue[r].offTeamVotes);
    const tbd = pctNum(agg.data.three_blue_dead.blue[r].offTeamApprove, agg.data.three_blue_dead.blue[r].offTeamVotes);
    lines.push(`| R${r} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 4. Per role × outcome 拆分（深掘）');
  lines.push('');

  for (const role of ['assassin', 'morgana', 'mordred', 'oberon', 'merlin', 'percival', 'loyal'] as RoleLabel[]) {
    lines.push(`### 4.${['assassin','morgana','mordred','oberon','merlin','percival','loyal'].indexOf(role) + 1} ${ROLE_ZH[role]} ${role}`);
    lines.push('');
    lines.push('#### 內黑率 (on-team reject %) per round per outcome');
    lines.push('');
    lines.push('| Round | 三紅 | 三藍活 | 三藍死 |');
    lines.push('|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const tr = roleAgg[role].three_red[r];
      const tba = roleAgg[role].three_blue_alive[r];
      const tbd = roleAgg[role].three_blue_dead[r];
      lines.push(`| R${r} | ${pct(tr.onTeamReject, tr.onTeamVotes)}% (${tr.onTeamReject}/${tr.onTeamVotes}) | ${pct(tba.onTeamReject, tba.onTeamVotes)}% (${tba.onTeamReject}/${tba.onTeamVotes}) | ${pct(tbd.onTeamReject, tbd.onTeamVotes)}% (${tbd.onTeamReject}/${tbd.onTeamVotes}) |`);
    }
    lines.push('');
    lines.push('#### 外白率 (off-team approve %) per round per outcome');
    lines.push('');
    lines.push('| Round | 三紅 | 三藍活 | 三藍死 |');
    lines.push('|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const tr = roleAgg[role].three_red[r];
      const tba = roleAgg[role].three_blue_alive[r];
      const tbd = roleAgg[role].three_blue_dead[r];
      lines.push(`| R${r} | ${pct(tr.offTeamApprove, tr.offTeamVotes)}% (${tr.offTeamApprove}/${tr.offTeamVotes}) | ${pct(tba.offTeamApprove, tba.offTeamVotes)}% (${tba.offTeamApprove}/${tba.offTeamVotes}) | ${pct(tbd.offTeamApprove, tbd.offTeamVotes)}% (${tbd.offTeamApprove}/${tbd.offTeamVotes}) |`);
    }
    lines.push('');
  }

  lines.push('## 5. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorAnomalyVote_3outcome: P(anomaly | role, round, outcome)');
  lines.push('// Use case: AI 是刺客 R3 內黑了 → 該行為在三藍死局更常見 → 預期我方拼刺殺，');
  lines.push('// 同隊紅方應準備刺殺策略而非繼續任務 fail.');
  lines.push('```');
  lines.push('');

  lines.push('## 6. Limitations');
  lines.push('');
  lines.push('- 樣本以 10p 為主');
  lines.push('- 三藍死 sample 504 → cell 級 R5 紅方 on-team reject 樣本可能 < 100');
  lines.push('');

  lines.push('## 7. Invariant');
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
