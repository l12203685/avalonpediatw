/**
 * Loop 144 — 藍方角色 retain rate (loyal vs percival) × player tier × 3 outcome.
 *
 * 假說: 玩 loyal 跟玩 percival winrate 差異 (派西難玩 → loyal winrate 應 >).
 *   同 tier 下 loyal vs percival 差距.
 *
 * 切片:
 *   1. Player tier (top/mid/bottom 由 composite L92/L101 公式) × 角色 × 3 outcome
 *   2. Per-role winrate (alive=贏) by tier
 *   3. 整體 loyal vs percival 對比 (allTiers + perTier delta)
 *   4. Merlin 比較作 reference (因 merlin 也是藍方關鍵角色)
 *   5. Effective WR (alive only) per role per tier
 *
 * 重要對比: 同 tier 下 loyal effective WR vs percival effective WR.
 *   若 loyal > percival → 派西難玩驗證
 *   若 percival ≥ loyal → 假說反向 (派西資訊優勢補足難度)
 *
 * Read-only / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_loyal_vs_percival_3outcome_loop144.ts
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
import type { GameRecordV2 } from '../packages/shared/src/types/game_v2';

const LOOP_ITER = 144;
const FEATURE = 'loyal_vs_percival_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_loyal_vs_percival_3outcome_loop${LOOP_ITER}.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_loop${LOOP_ITER}.md`;

type TierKey = 'top' | 'mid' | 'bottom';

interface PlayerStats {
  totalGames: number;
  totalWins: number;
  // per-role breakdown
  perRole: Record<RoleLabel, {
    games: number;
    wins: number;
    three_red: number;
    three_blue_alive: number;
    three_blue_dead: number;
  }>;
}

function newPlayerStats(): PlayerStats {
  return {
    totalGames: 0, totalWins: 0,
    perRole: {
      merlin: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      percival: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      loyal: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      assassin: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      morgana: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      mordred: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      oberon: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      unknown: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
    },
  };
}

interface TierAgg {
  players: number;
  perRole: Record<RoleLabel, {
    games: number;
    wins: number;
    three_red: number;
    three_blue_alive: number;
    three_blue_dead: number;
  }>;
}

function newTierAgg(): TierAgg {
  return {
    players: 0,
    perRole: {
      merlin: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      percival: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      loyal: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      assassin: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      morgana: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      mordred: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      oberon: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
      unknown: { games: 0, wins: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
    },
  };
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  const playerStats = new Map<string, PlayerStats>();

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);

    const winnerCamp = g.finalResult.winnerCamp;
    const roles = g.finalResult.roles;
    for (let s = 1; s <= 10; s++) {
      const pid = g.playerSeats[s - 1];
      if (!pid) continue;
      const role = deriveRoleLabel(s, roles, playerCount);
      const camp = campOf(role);
      if (camp === null) continue;
      const won = (camp === 'good' && winnerCamp === 'good') || (camp === 'evil' && winnerCamp === 'evil');

      let ps = playerStats.get(pid);
      if (!ps) { ps = newPlayerStats(); playerStats.set(pid, ps); }
      ps.totalGames++;
      if (won) ps.totalWins++;
      const pr = ps.perRole[role];
      pr.games++;
      if (won) pr.wins++;
      pr[o]++;
    }
  }

  // Tier classification per L92/L101 composite
  const MIN_N = 10;
  const eligible = [...playerStats.entries()].filter(([, s]) => s.totalGames >= MIN_N);
  const composite = (s: PlayerStats): number => {
    const wr = s.totalGames > 0 ? s.totalWins / s.totalGames : 0;
    return wr + Math.log10(s.totalGames) * 0.05;
  };
  const sorted = eligible.slice().sort((a, b) => composite(b[1]) - composite(a[1]));
  const n = sorted.length;
  const top25Cut = Math.ceil(n * 0.25);
  const bottom25Start = Math.floor(n * 0.75);

  const tierOf = new Map<string, TierKey>();
  sorted.forEach(([pid], idx) => {
    if (idx < top25Cut) tierOf.set(pid, 'top');
    else if (idx >= bottom25Start) tierOf.set(pid, 'bottom');
    else tierOf.set(pid, 'mid');
  });

  // Aggregate per tier × role
  const aggByTier: Record<TierKey, TierAgg> = {
    top: newTierAgg(),
    mid: newTierAgg(),
    bottom: newTierAgg(),
  };
  for (const [pid, ps] of eligible) {
    const t = tierOf.get(pid)!;
    const a = aggByTier[t];
    a.players++;
    for (const role of Object.keys(ps.perRole) as RoleLabel[]) {
      const pr = ps.perRole[role];
      const ar = a.perRole[role];
      ar.games += pr.games;
      ar.wins += pr.wins;
      ar.three_red += pr.three_red;
      ar.three_blue_alive += pr.three_blue_alive;
      ar.three_blue_dead += pr.three_blue_dead;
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
  lines.push(`# Feature Study — Loyal vs Percival × player tier × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊');
  lines.push('');
  lines.push('AI bot 派角色時對藍方角色強度 baseline.');
  lines.push('');
  lines.push('問題:');
  lines.push('1. 同 tier 下 loyal effective WR vs percival effective WR?');
  lines.push('2. 派西難玩假說: percival WR < loyal WR?');
  lines.push('3. tier 內 alive/dead 拆分: 派西梅林被刺率 vs loyal?');
  lines.push('4. Merlin reference: top tier 玩 merlin/percival/loyal 三 role 的 WR diff?');
  lines.push('');

  lines.push('## 1. 數據來源 + tier 分類');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- Total distinct players: ${playerStats.size}`);
  lines.push(`- Eligible (N ≥ ${MIN_N}): ${eligible.length}`);
  lines.push(`- Top tier players: ${aggByTier.top.players}, Mid: ${aggByTier.mid.players}, Bottom: ${aggByTier.bottom.players}`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');
  lines.push('| Outcome | N | % |');
  lines.push('|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${outcomeCounts[o]} | ${pct(outcomeCounts[o], outcomeCounts.total)}% |`);
  }
  lines.push('');

  // ---- §2 全 player loyal vs percival overall ----
  lines.push('## 2. 全 player aggregate × loyal vs percival vs merlin (reference)');
  lines.push('');
  // sum across all eligible
  function sumRole(role: RoleLabel) {
    let games = 0, wins = 0, tr = 0, tba = 0, tbd = 0;
    for (const [, ps] of eligible) {
      const r = ps.perRole[role];
      games += r.games;
      wins += r.wins;
      tr += r.three_red;
      tba += r.three_blue_alive;
      tbd += r.three_blue_dead;
    }
    return { games, wins, tr, tba, tbd };
  }
  const agg_loyal = sumRole('loyal');
  const agg_per = sumRole('percival');
  const agg_mer = sumRole('merlin');

  lines.push('| Role | Games | Wins | Effective WR (alive%) | three_red% | three_blue_dead% (任務勝後被刺) |');
  lines.push('|---|---|---|---|---|---|');
  lines.push(`| 梅 merlin | ${agg_mer.games} | ${agg_mer.wins} | ${pctNum(agg_mer.tba, agg_mer.games).toFixed(2)}% | ${pctNum(agg_mer.tr, agg_mer.games).toFixed(2)}% | ${pctNum(agg_mer.tbd, agg_mer.games).toFixed(2)}% |`);
  lines.push(`| 派 percival | ${agg_per.games} | ${agg_per.wins} | ${pctNum(agg_per.tba, agg_per.games).toFixed(2)}% | ${pctNum(agg_per.tr, agg_per.games).toFixed(2)}% | ${pctNum(agg_per.tbd, agg_per.games).toFixed(2)}% |`);
  lines.push(`| 忠 loyal | ${agg_loyal.games} | ${agg_loyal.wins} | ${pctNum(agg_loyal.tba, agg_loyal.games).toFixed(2)}% | ${pctNum(agg_loyal.tr, agg_loyal.games).toFixed(2)}% | ${pctNum(agg_loyal.tbd, agg_loyal.games).toFixed(2)}% |`);
  lines.push('');
  const aggLoyalAlive = pctNum(agg_loyal.tba, agg_loyal.games);
  const aggPerAlive = pctNum(agg_per.tba, agg_per.games);
  lines.push(`**Δ loyal - percival (alive%)**: ${(aggLoyalAlive - aggPerAlive).toFixed(2)}pp`);
  lines.push('');
  lines.push(aggLoyalAlive > aggPerAlive
    ? '→ Loyal alive% > Percival alive% — **派西難玩假說初步成立** (整體 aggregate)'
    : '→ Loyal alive% ≤ Percival alive% — **派西資訊優勢補足難度** (假說反向)');
  lines.push('');

  // ---- §3 Per tier × loyal vs percival vs merlin ----
  lines.push('## 3. Per tier × 藍方角色 × 3 outcome');
  lines.push('');
  for (const tier of ['top', 'mid', 'bottom'] as TierKey[]) {
    const a = aggByTier[tier];
    lines.push(`### 3.${tier === 'top' ? 1 : tier === 'mid' ? 2 : 3} ${tier.toUpperCase()} tier (${a.players} players)`);
    lines.push('');
    lines.push('| Role | Games | three_red% | three_blue_alive% (=贏) | three_blue_dead% | Effective WR (alive) |');
    lines.push('|---|---|---|---|---|---|');
    for (const role of ['merlin', 'percival', 'loyal'] as RoleLabel[]) {
      const r = a.perRole[role];
      const total = r.games;
      if (total === 0) {
        lines.push(`| ${ROLE_ZH[role]} ${role} | 0 | n/a | n/a | n/a | n/a |`);
        continue;
      }
      const trP = pctNum(r.three_red, total);
      const tbaP = pctNum(r.three_blue_alive, total);
      const tbdP = pctNum(r.three_blue_dead, total);
      lines.push(`| ${ROLE_ZH[role]} ${role} | ${total} | ${trP.toFixed(2)} | ${tbaP.toFixed(2)} | ${tbdP.toFixed(2)} | ${tbaP.toFixed(2)}% |`);
    }
    lines.push('');
    const lr = a.perRole.loyal;
    const pr = a.perRole.percival;
    if (lr.games > 0 && pr.games > 0) {
      const lwr = pctNum(lr.three_blue_alive, lr.games);
      const pwr = pctNum(pr.three_blue_alive, pr.games);
      lines.push(`**Δ loyal alive% - percival alive%** (${tier}): ${(lwr - pwr).toFixed(2)}pp`);
    }
    lines.push('');
  }

  // ---- §4 Tier × loyal/percival/merlin alive comparison ----
  lines.push('## 4. Tier × 藍方角色 alive% comparison (核心比對)');
  lines.push('');
  lines.push('| Tier | Loyal alive% | Percival alive% | Merlin alive% | Δ loyal-percival | Δ loyal-merlin |');
  lines.push('|---|---|---|---|---|---|');
  for (const tier of ['top', 'mid', 'bottom'] as TierKey[]) {
    const a = aggByTier[tier];
    const lr = a.perRole.loyal;
    const pr = a.perRole.percival;
    const mr = a.perRole.merlin;
    const lwr = lr.games > 0 ? pctNum(lr.three_blue_alive, lr.games) : 0;
    const pwr = pr.games > 0 ? pctNum(pr.three_blue_alive, pr.games) : 0;
    const mwr = mr.games > 0 ? pctNum(mr.three_blue_alive, mr.games) : 0;
    lines.push(`| ${tier} | ${lwr.toFixed(2)}% | ${pwr.toFixed(2)}% | ${mwr.toFixed(2)}% | ${(lwr - pwr).toFixed(2)}pp | ${(lwr - mwr).toFixed(2)}pp |`);
  }
  lines.push('');

  // ---- §5 Tier × dead rate (任務勝後被刺) ----
  lines.push('## 5. Tier × 藍方 任務勝後被刺率 (dead/blueWin%)');
  lines.push('');
  lines.push('| Tier | Loyal dead/win% | Percival dead/win% | Merlin dead/win% | Comment |');
  lines.push('|---|---|---|---|---|');
  for (const tier of ['top', 'mid', 'bottom'] as TierKey[]) {
    const a = aggByTier[tier];
    const lr = a.perRole.loyal;
    const pr = a.perRole.percival;
    const mr = a.perRole.merlin;
    const ldn = lr.three_blue_alive + lr.three_blue_dead;
    const pdn = pr.three_blue_alive + pr.three_blue_dead;
    const mdn = mr.three_blue_alive + mr.three_blue_dead;
    const ldr = ldn > 0 ? pctNum(lr.three_blue_dead, ldn) : 0;
    const pdr = pdn > 0 ? pctNum(pr.three_blue_dead, pdn) : 0;
    const mdr = mdn > 0 ? pctNum(mr.three_blue_dead, mdn) : 0;
    lines.push(`| ${tier} | ${ldr.toFixed(2)}% | ${pdr.toFixed(2)}% | ${mdr.toFixed(2)}% | percival 是否較易牽連被刺? |`);
  }
  lines.push('');

  // ---- §6 Signed EV  ----
  lines.push('## 6. Signed EV (per Tier × Role, blue-camp 視角)');
  lines.push('');
  lines.push('Signed EV (blue-camp 角色觀): EV = P(三藍活|tier,role) - aggregate baseline P(三藍活).');
  lines.push('');
  const baseBlueAlive = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  lines.push('| Tier × Role | N | alive% | EV (vs base) |');
  lines.push('|---|---|---|---|');
  for (const tier of ['top', 'mid', 'bottom'] as TierKey[]) {
    const a = aggByTier[tier];
    for (const role of ['loyal', 'percival', 'merlin'] as RoleLabel[]) {
      const r = a.perRole[role];
      if (r.games === 0) continue;
      const aliveP = pctNum(r.three_blue_alive, r.games);
      const ev = aliveP - baseBlueAlive;
      lines.push(`| ${tier} × ${ROLE_ZH[role]} ${role} | ${r.games} | ${aliveP.toFixed(2)}% | ${ev >= 0 ? '+' : ''}${ev.toFixed(2)}pp |`);
    }
  }
  lines.push('');

  // ---- §7 結論 + AI hook ----
  lines.push('## 7. 結論 + AI hook 建議');
  lines.push('');
  lines.push('### 7.1 派西難玩假說驗證');
  lines.push('');
  if (aggLoyalAlive > aggPerAlive) {
    lines.push(`- 整體: loyal alive% ${aggLoyalAlive.toFixed(2)}% > percival ${aggPerAlive.toFixed(2)}% (Δ=${(aggLoyalAlive - aggPerAlive).toFixed(2)}pp) → **派西比 loyal 難玩驗證**`);
  } else {
    lines.push(`- 整體: loyal alive% ${aggLoyalAlive.toFixed(2)}% ≤ percival ${aggPerAlive.toFixed(2)}% (Δ=${(aggLoyalAlive - aggPerAlive).toFixed(2)}pp) → 派西資訊優勢補足難度`);
  }
  lines.push('');
  lines.push('### 7.2 AI bot 派角度建議');
  lines.push('');
  lines.push('- AI 派 bot 角色時, 對 percival 應給更高 baseline aggression (因實 WR 對應的 deception detection 表現)');
  lines.push('- Loyal AI 可 lean 跟 majority (信號較少, 但 baseline 高)');
  lines.push('- Tier 適配: top tier loyal/percival 差距 vs bottom tier 差距, 反映 skill ceiling');
  lines.push('');
  lines.push('### 7.3 AI prior 應用');
  lines.push('');
  lines.push('```typescript');
  lines.push('// Prior LoyalVsPercival_3outcome');
  lines.push('// P(outcome | tier, role) for blue camp');
  lines.push('// 用法: AI 配 bot 角色強度時, 用真人 baseline 校準 percival vs loyal 難度');
  lines.push('export const LOYAL_VS_PERCIVAL_3OUTCOME_PRIOR_2146 = {');
  lines.push('  aggregateBlueRoles: {');
  lines.push(`    merlin: { games: ${agg_mer.games}, three_red: ${agg_mer.tr}, three_blue_alive: ${agg_mer.tba}, three_blue_dead: ${agg_mer.tbd} },`);
  lines.push(`    percival: { games: ${agg_per.games}, three_red: ${agg_per.tr}, three_blue_alive: ${agg_per.tba}, three_blue_dead: ${agg_per.tbd} },`);
  lines.push(`    loyal: { games: ${agg_loyal.games}, three_red: ${agg_loyal.tr}, three_blue_alive: ${agg_loyal.tba}, three_blue_dead: ${agg_loyal.tbd} },`);
  lines.push('  },');
  lines.push('  byTier: {');
  for (const tier of ['top', 'mid', 'bottom'] as TierKey[]) {
    const a = aggByTier[tier];
    lines.push(`    ${tier}: {`);
    for (const role of ['loyal', 'percival', 'merlin'] as RoleLabel[]) {
      const r = a.perRole[role];
      lines.push(`      ${role}: { games: ${r.games}, three_red: ${r.three_red}, three_blue_alive: ${r.three_blue_alive}, three_blue_dead: ${r.three_blue_dead} },`);
    }
    lines.push('    },');
  }
  lines.push('  },');
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('## 8. Limitations');
  lines.push('');
  lines.push('- Tier 由 composite (overall WR + log10(N) bonus) 分; 沒有 anomaly 分量 (相對 L92 簡化)');
  lines.push('- "ELO" 用 tier proxy; 真 ELO 計算需 head-to-head matrix, 此處不算');
  lines.push('- Loyal seat aggregate 包含 unknown 推斷 fallback (parser 邊界)');
  lines.push('- Percival 在 8/9p 局可能不存在 (依 setup); 多數樣本仍是 10p (~99%)');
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
