/**
 * Loop 124 — 異常票觀感 by 拇指 (派西 / 梅林雙拇指) × 3 outcome.
 *
 * Edward 2026-04-25 v7 batch1 — re-cut on real games_v2 (read-only).
 *   - 對 派西 / 梅林 (有「拇指」visibility 角色) 視角看到的異常票模式
 *   - 派西看到「拇指」 = 梅林 + 莫甘娜（無區別）
 *   - 梅林看到「拇指」 = 紅方（除莫德）= 刺客 + 莫甘娜 + 奧伯倫
 *   - 「異常票」 = 該拇指的 on-team reject (內黑) 或 off-team approve (外白)
 *   - 對應 outcome (3-way) — pattern 是否在 三紅 vs 三藍活 vs 三藍死 不同?
 *
 * Output: features_study_anomaly_thumbs_3outcome_loop124.md
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_anomaly_thumbs_3outcome_loop124.ts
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

const LOOP_ITER = 124;
const FEATURE = 'anomaly_thumbs_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_anomaly_thumbs_3outcome_loop124.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_loop${LOOP_ITER}.md`;

interface VoteCounts {
  onTeamVotes: number;
  onTeamApprove: number;
  onTeamReject: number;
  offTeamVotes: number;
  offTeamApprove: number;
  offTeamReject: number;
}

function newVC(): VoteCounts {
  return { onTeamVotes: 0, onTeamApprove: 0, onTeamReject: 0, offTeamVotes: 0, offTeamApprove: 0, offTeamReject: 0 };
}

// 拇指 viewer = percival 或 merlin
type ViewerRole = 'percival' | 'merlin';
// 拇指 target role labels (派西看到 / 梅林看到的)
type ThumbTarget = 'merlin_thumb' | 'morgana_thumb' | 'assassin_thumb' | 'oberon_thumb';

// 派西「拇指」對象：merlin + morgana
const PERCIVAL_THUMBS: RoleLabel[] = ['merlin', 'morgana'];
// 梅林「拇指」對象：紅方除莫德
const MERLIN_THUMBS: RoleLabel[] = ['assassin', 'morgana', 'oberon'];

function targetLabel(viewer: ViewerRole, role: RoleLabel): ThumbTarget | null {
  if (viewer === 'percival') {
    if (role === 'merlin') return 'merlin_thumb';
    if (role === 'morgana') return 'morgana_thumb';
    return null;
  }
  // merlin
  if (role === 'assassin') return 'assassin_thumb';
  if (role === 'morgana') return 'morgana_thumb';
  if (role === 'oberon') return 'oberon_thumb';
  return null;
}

// per (viewer × outcome × round × thumb-target)
type Aggregator = Record<ViewerRole, Record<Outcome3, Record<number, Record<ThumbTarget, VoteCounts>>>>;

function newAgg(): Aggregator {
  const out = {} as Aggregator;
  const viewers: ViewerRole[] = ['percival', 'merlin'];
  const targets: ThumbTarget[] = ['merlin_thumb', 'morgana_thumb', 'assassin_thumb', 'oberon_thumb'];
  for (const v of viewers) {
    out[v] = {} as Record<Outcome3, Record<number, Record<ThumbTarget, VoteCounts>>>;
    for (const o of OUTCOME3_ORDER) {
      out[v][o] = {};
      for (let r = 1; r <= 5; r++) {
        out[v][o][r] = {} as Record<ThumbTarget, VoteCounts>;
        for (const t of targets) out[v][o][r][t] = newVC();
      }
    }
  }
  return out;
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const agg = newAgg();
  const outcomeCounts = newOutcomeCounts();
  let percivalGames = 0;
  let merlinGames = 0;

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

    const hasPercival = roles.percival !== undefined;
    const hasMerlin = roles.merlin !== undefined;
    if (hasPercival) percivalGames++;
    if (hasMerlin) merlinGames++;

    if (!g.missions) continue;

    for (const m of g.missions) {
      if (!m.votes) continue;
      const round = m.round;
      if (round < 1 || round > 5) continue;
      const teamSet = new Set<number>(m.teamSeats);

      // For each thumb target, count their votes (on-team / off-team approve/reject)
      for (let seat = 1; seat <= 10; seat++) {
        const role = seatRole[seat];
        if (!role || role === 'unknown') continue;
        const v = m.votes[seat - 1];
        if (v !== 'approve' && v !== 'reject') continue;
        const onTeam = teamSet.has(seat);

        // Percival viewer
        if (hasPercival) {
          const tgt = targetLabel('percival', role);
          if (tgt) {
            const slot = agg.percival[o][round][tgt];
            if (onTeam) {
              slot.onTeamVotes++;
              if (v === 'approve') slot.onTeamApprove++; else slot.onTeamReject++;
            } else {
              slot.offTeamVotes++;
              if (v === 'approve') slot.offTeamApprove++; else slot.offTeamReject++;
            }
          }
        }
        // Merlin viewer
        if (hasMerlin) {
          const tgt = targetLabel('merlin', role);
          if (tgt) {
            const slot = agg.merlin[o][round][tgt];
            if (onTeam) {
              slot.onTeamVotes++;
              if (v === 'approve') slot.onTeamApprove++; else slot.onTeamReject++;
            } else {
              slot.offTeamVotes++;
              if (v === 'approve') slot.offTeamApprove++; else slot.offTeamReject++;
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
  lines.push(`# Feature Study — 異常票觀感 by 拇指 (派西 / 梅林) × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 v7 batch1 directive');
  lines.push('');
  lines.push('派西 / 梅林是「有拇指 visibility」角色：');
  lines.push('- **派西**：看到「梅林 + 莫甘娜」雙拇指（無法區分誰才是真梅林）');
  lines.push('- **梅林**：看到「紅方除莫德」三拇指 (= 刺客 + 莫甘娜 + 奧伯倫)');
  lines.push('');
  lines.push('「異常票」 = 該拇指的：');
  lines.push('- 內黑 (on-team reject) = 該拇指上隊還 reject — 自殺式');
  lines.push('- 外白 (off-team approve) = 該拇指下隊還 approve — 鬆票');
  lines.push('');
  lines.push('問題：');
  lines.push('1. 派西看到雙拇指（梅 + 娜）異常票分布不同？娜的內黑率 > 梅 → 派西可解出莫甘娜？');
  lines.push('2. 梅林看到刺/娜/奧三拇指異常票模式：誰最常外白 (鬆票) → 紅方 R3+ 突襲訊號？');
  lines.push('3. 三藍死 (被刺殺) 局：派西看到的拇指異常票是否提早出現訊號 (即使被刺)？');
  lines.push('4. 三紅局 vs 三藍活局：拇指 of-team approve % 差距?');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 含派西 game: ${percivalGames}`);
  lines.push(`- 含梅林 game: ${merlinGames}`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');
  lines.push('| Outcome | N | % |');
  lines.push('|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${outcomeCounts[o]} | ${pct(outcomeCounts[o], outcomeCounts.total)}% |`);
  }
  lines.push(`| **Total** | **${outcomeCounts.total}** | 100% |`);
  lines.push('');

  // Section 2: 派西 viewer
  lines.push('## 2. 派西視角拇指異常票 × 3 outcome');
  lines.push('');
  lines.push('派西看到 (梅 + 娜) 雙拇指 — 娜偽裝成梅。看法是異常票分離訊號。');
  lines.push('');

  for (const target of ['merlin_thumb', 'morgana_thumb'] as ThumbTarget[]) {
    const targetZh = target === 'merlin_thumb' ? '梅林拇指(真梅)' : '莫甘娜拇指(假梅)';
    lines.push(`### 2.${target === 'merlin_thumb' ? '1' : '2'} ${targetZh}`);
    lines.push('');
    lines.push('#### 內黑率 (on-team reject %) per round per outcome');
    lines.push('');
    lines.push('| Round | 三紅 N | 三紅% | 三藍活 N | 三藍活% | 三藍死 N | 三藍死% |');
    lines.push('|---|---|---|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const tr = agg.percival.three_red[r][target];
      const tba = agg.percival.three_blue_alive[r][target];
      const tbd = agg.percival.three_blue_dead[r][target];
      lines.push(`| R${r} | ${tr.onTeamVotes} | ${pct(tr.onTeamReject, tr.onTeamVotes)} | ${tba.onTeamVotes} | ${pct(tba.onTeamReject, tba.onTeamVotes)} | ${tbd.onTeamVotes} | ${pct(tbd.onTeamReject, tbd.onTeamVotes)} |`);
    }
    lines.push('');
    lines.push('#### 外白率 (off-team approve %) per round per outcome');
    lines.push('');
    lines.push('| Round | 三紅 N | 三紅% | 三藍活 N | 三藍活% | 三藍死 N | 三藍死% |');
    lines.push('|---|---|---|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const tr = agg.percival.three_red[r][target];
      const tba = agg.percival.three_blue_alive[r][target];
      const tbd = agg.percival.three_blue_dead[r][target];
      lines.push(`| R${r} | ${tr.offTeamVotes} | ${pct(tr.offTeamApprove, tr.offTeamVotes)} | ${tba.offTeamVotes} | ${pct(tba.offTeamApprove, tba.offTeamVotes)} | ${tbd.offTeamVotes} | ${pct(tbd.offTeamApprove, tbd.offTeamVotes)} |`);
    }
    lines.push('');
  }

  // Section 3: 梅林 viewer
  lines.push('## 3. 梅林視角拇指異常票 × 3 outcome');
  lines.push('');
  lines.push('梅林看到 (刺 + 娜 + 奧) 三拇指 — 莫德隱形於梅林。');
  lines.push('');

  for (const target of ['assassin_thumb', 'morgana_thumb', 'oberon_thumb'] as ThumbTarget[]) {
    const targetZh = target === 'assassin_thumb' ? '刺客拇指' : target === 'morgana_thumb' ? '莫甘娜拇指' : '奧伯倫拇指';
    const sec = target === 'assassin_thumb' ? '1' : target === 'morgana_thumb' ? '2' : '3';
    lines.push(`### 3.${sec} ${targetZh}`);
    lines.push('');
    lines.push('#### 內黑率 (on-team reject %) per round per outcome');
    lines.push('');
    lines.push('| Round | 三紅 N | 三紅% | 三藍活 N | 三藍活% | 三藍死 N | 三藍死% |');
    lines.push('|---|---|---|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const tr = agg.merlin.three_red[r][target];
      const tba = agg.merlin.three_blue_alive[r][target];
      const tbd = agg.merlin.three_blue_dead[r][target];
      lines.push(`| R${r} | ${tr.onTeamVotes} | ${pct(tr.onTeamReject, tr.onTeamVotes)} | ${tba.onTeamVotes} | ${pct(tba.onTeamReject, tba.onTeamVotes)} | ${tbd.onTeamVotes} | ${pct(tbd.onTeamReject, tbd.onTeamVotes)} |`);
    }
    lines.push('');
    lines.push('#### 外白率 (off-team approve %) per round per outcome');
    lines.push('');
    lines.push('| Round | 三紅 N | 三紅% | 三藍活 N | 三藍活% | 三藍死 N | 三藍死% |');
    lines.push('|---|---|---|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const tr = agg.merlin.three_red[r][target];
      const tba = agg.merlin.three_blue_alive[r][target];
      const tbd = agg.merlin.three_blue_dead[r][target];
      lines.push(`| R${r} | ${tr.offTeamVotes} | ${pct(tr.offTeamApprove, tr.offTeamVotes)} | ${tba.offTeamVotes} | ${pct(tba.offTeamApprove, tba.offTeamVotes)} | ${tbd.offTeamVotes} | ${pct(tbd.offTeamApprove, tbd.offTeamVotes)} |`);
    }
    lines.push('');
  }

  // Section 4: 派西雙拇指對比 (梅 vs 娜)
  lines.push('## 4. 派西雙拇指對比 — 梅林拇指 vs 莫甘娜拇指');
  lines.push('');
  lines.push('派西能否從異常票區分梅 vs 娜？理論上：');
  lines.push('- 梅 (真藍) → 內黑率低、外白率低');
  lines.push('- 娜 (真紅) → 內黑率高 (拼自殺) 或外白率高 (鬆紅)');
  lines.push('');
  lines.push('### 4.1 三紅局 — 派西看到的雙拇指異常率');
  lines.push('');
  lines.push('| Round | 梅內黑% | 娜內黑% | Δ娜-梅 | 梅外白% | 娜外白% | Δ娜-梅 |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const m = agg.percival.three_red[r].merlin_thumb;
    const n = agg.percival.three_red[r].morgana_thumb;
    const mIb = pctNum(m.onTeamReject, m.onTeamVotes);
    const nIb = pctNum(n.onTeamReject, n.onTeamVotes);
    const mOw = pctNum(m.offTeamApprove, m.offTeamVotes);
    const nOw = pctNum(n.offTeamApprove, n.offTeamVotes);
    lines.push(`| R${r} | ${mIb.toFixed(2)} | ${nIb.toFixed(2)} | ${(nIb - mIb).toFixed(2)} | ${mOw.toFixed(2)} | ${nOw.toFixed(2)} | ${(nOw - mOw).toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 4.2 三藍活局 — 派西看到的雙拇指異常率');
  lines.push('');
  lines.push('| Round | 梅內黑% | 娜內黑% | Δ娜-梅 | 梅外白% | 娜外白% | Δ娜-梅 |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const m = agg.percival.three_blue_alive[r].merlin_thumb;
    const n = agg.percival.three_blue_alive[r].morgana_thumb;
    const mIb = pctNum(m.onTeamReject, m.onTeamVotes);
    const nIb = pctNum(n.onTeamReject, n.onTeamVotes);
    const mOw = pctNum(m.offTeamApprove, m.offTeamVotes);
    const nOw = pctNum(n.offTeamApprove, n.offTeamVotes);
    lines.push(`| R${r} | ${mIb.toFixed(2)} | ${nIb.toFixed(2)} | ${(nIb - mIb).toFixed(2)} | ${mOw.toFixed(2)} | ${nOw.toFixed(2)} | ${(nOw - mOw).toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 4.3 三藍死局 — 派西看到的雙拇指異常率');
  lines.push('');
  lines.push('| Round | 梅內黑% | 娜內黑% | Δ娜-梅 | 梅外白% | 娜外白% | Δ娜-梅 |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const m = agg.percival.three_blue_dead[r].merlin_thumb;
    const n = agg.percival.three_blue_dead[r].morgana_thumb;
    const mIb = pctNum(m.onTeamReject, m.onTeamVotes);
    const nIb = pctNum(n.onTeamReject, n.onTeamVotes);
    const mOw = pctNum(m.offTeamApprove, m.offTeamVotes);
    const nOw = pctNum(n.offTeamApprove, n.offTeamVotes);
    lines.push(`| R${r} | ${mIb.toFixed(2)} | ${nIb.toFixed(2)} | ${(nIb - mIb).toFixed(2)} | ${mOw.toFixed(2)} | ${nOw.toFixed(2)} | ${(nOw - mOw).toFixed(2)} |`);
  }
  lines.push('');

  // Section 5: 梅林三拇指對比 (刺 vs 娜 vs 奧)
  lines.push('## 5. 梅林三拇指對比 — 刺 vs 娜 vs 奧');
  lines.push('');
  lines.push('梅林看到的紅方 (除莫德)。哪個 archetype 最常出異常票？');
  lines.push('');

  for (const o of OUTCOME3_ORDER) {
    lines.push(`### 5.${OUTCOME3_ORDER.indexOf(o) + 1} ${OUTCOME3_LABELS[o]}局 — 梅林三拇指外白率`);
    lines.push('');
    lines.push('| Round | 刺外白% | 娜外白% | 奧外白% | 刺-娜 Δ | 奧-娜 Δ |');
    lines.push('|---|---|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const ass = agg.merlin[o][r].assassin_thumb;
      const mor = agg.merlin[o][r].morgana_thumb;
      const obe = agg.merlin[o][r].oberon_thumb;
      const aOw = pctNum(ass.offTeamApprove, ass.offTeamVotes);
      const mOw = pctNum(mor.offTeamApprove, mor.offTeamVotes);
      const oOw = pctNum(obe.offTeamApprove, obe.offTeamVotes);
      lines.push(`| R${r} | ${aOw.toFixed(2)} | ${mOw.toFixed(2)} | ${oOw.toFixed(2)} | ${(aOw - mOw).toFixed(2)} | ${(oOw - mOw).toFixed(2)} |`);
    }
    lines.push('');
  }

  // Section 6: 跨 outcome — 拇指 off-team approve 跨結局比較
  lines.push('## 6. 跨 outcome 對比 — 同 viewer 同 round 同 thumb-target');
  lines.push('');
  lines.push('### 6.1 派西看到的莫甘娜拇指外白率（最關鍵訊號）');
  lines.push('');
  lines.push('| Round | 三紅% | 三藍活% | 三藍死% | 三紅-藍活 Δ | 三藍死-藍活 Δ |');
  lines.push('|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = pctNum(agg.percival.three_red[r].morgana_thumb.offTeamApprove, agg.percival.three_red[r].morgana_thumb.offTeamVotes);
    const tba = pctNum(agg.percival.three_blue_alive[r].morgana_thumb.offTeamApprove, agg.percival.three_blue_alive[r].morgana_thumb.offTeamVotes);
    const tbd = pctNum(agg.percival.three_blue_dead[r].morgana_thumb.offTeamApprove, agg.percival.three_blue_dead[r].morgana_thumb.offTeamVotes);
    lines.push(`| R${r} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${(tr - tba).toFixed(2)} | ${(tbd - tba).toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 6.2 梅林看到的刺客拇指外白率');
  lines.push('');
  lines.push('| Round | 三紅% | 三藍活% | 三藍死% | 三紅-藍活 Δ | 三藍死-藍活 Δ |');
  lines.push('|---|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = pctNum(agg.merlin.three_red[r].assassin_thumb.offTeamApprove, agg.merlin.three_red[r].assassin_thumb.offTeamVotes);
    const tba = pctNum(agg.merlin.three_blue_alive[r].assassin_thumb.offTeamApprove, agg.merlin.three_blue_alive[r].assassin_thumb.offTeamVotes);
    const tbd = pctNum(agg.merlin.three_blue_dead[r].assassin_thumb.offTeamApprove, agg.merlin.three_blue_dead[r].assassin_thumb.offTeamVotes);
    lines.push(`| R${r} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} | ${(tr - tba).toFixed(2)} | ${(tbd - tba).toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 6.3 派西看到的真梅外白率（基準對比莫甘娜）');
  lines.push('');
  lines.push('| Round | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const tr = pctNum(agg.percival.three_red[r].merlin_thumb.offTeamApprove, agg.percival.three_red[r].merlin_thumb.offTeamVotes);
    const tba = pctNum(agg.percival.three_blue_alive[r].merlin_thumb.offTeamApprove, agg.percival.three_blue_alive[r].merlin_thumb.offTeamVotes);
    const tbd = pctNum(agg.percival.three_blue_dead[r].merlin_thumb.offTeamApprove, agg.percival.three_blue_dead[r].merlin_thumb.offTeamVotes);
    lines.push(`| R${r} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  // Section 7: insights
  lines.push('## 7. 關鍵 insights');
  lines.push('');
  lines.push('### 7.1 派西能否解出莫甘娜？');
  lines.push('若 莫甘娜外白率 顯著 > 真梅外白率（在三紅局）→ 派西可從異常票推斷');
  lines.push('');
  lines.push('### 7.2 梅林預警三藍死');
  lines.push('若 刺客 / 莫甘娜 在三藍死局的內黑率 vs 三藍活局有顯著差 → 梅林可改變策略');
  lines.push('');

  lines.push('## 8. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorAnomalyThumb_3outcome: P(outcome | viewer, thumb_target_role, round, anomaly_type)');
  lines.push('// 派西 AI 看到莫甘娜拇指 R3 外白 → P(三紅 | 該 anomaly) ?');
  lines.push('// 梅林 AI 看到刺客拇指 R5 內黑 → 通常是「拼刺殺」訊號 → 改變 R3 投票策略');
  lines.push('```');
  lines.push('');

  lines.push('## 9. Limitations');
  lines.push('');
  lines.push('- deriveRoleLabel 5-9p loyal 推斷不可靠；派西/梅林本身判定明確 (有 role index)');
  lines.push('- 三藍死 504 場 × per round R5 部分 cell 可能 < 30');
  lines.push('- 派西 / 梅林 game count 取決於 setup（有些 game 沒有派西）');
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

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
