/**
 * Loop 101 — Real-games tier × camp interaction analysis.
 *
 * Edward directive: 2147 場紅藍 winrate × player tier interaction.
 * L92 found Top vs Bottom tier +12.38pp winrate. L94 found per-role baseline.
 * L101 補 *interaction*: per (tier × camp) winrate matrix.
 *
 * Question: Top tier 是否雙邊都 50%+ (真高手)? 還是 only one-sided (偽高手 — e.g.
 * 只擅長藍方但紅方拉胯)?
 *
 * Per (tier × camp) aggregate:
 *   - Total games (tier 玩家當該 camp 出現的場次)
 *   - Win rate
 *   - Cross-tab heat-map: tier × camp = winrate
 *
 * Real 高手 vs Fake 高手 classification:
 *   - 真高手: top tier player with blue WR ≥ 50% AND red WR ≥ 50%
 *   - 偽高手: top tier player with only one camp ≥ 50% (one-sided)
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_tier_camp_loop101.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
  CampV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_tier_camp_loop101.md`;

const MIN_GAMES_FILTER = 10;
const MIN_CAMP_GAMES_FOR_DUAL_50 = 5; // require ≥5 games on each camp to qualify for 真高手 check

type RoleLabel =
  | 'merlin'
  | 'percival'
  | 'loyal'
  | 'assassin'
  | 'morgana'
  | 'mordred'
  | 'oberon'
  | 'unknown';

const BLUE_ROLES = new Set<RoleLabel>(['merlin', 'percival', 'loyal']);
const RED_ROLES = new Set<RoleLabel>(['assassin', 'morgana', 'mordred', 'oberon']);

interface PlayerStats {
  playerId: string;
  totalGames: number;
  totalWins: number;
  bluerGames: number;
  bluerWins: number;
  redGames: number;
  redWins: number;
  unknownCampGames: number;
  voteCastCount: number;
  voteAnomalyCount: number;
}

function newStats(playerId: string): PlayerStats {
  return {
    playerId,
    totalGames: 0,
    totalWins: 0,
    bluerGames: 0,
    bluerWins: 0,
    redGames: 0,
    redWins: 0,
    unknownCampGames: 0,
    voteCastCount: 0,
    voteAnomalyCount: 0,
  };
}

function initAdmin(): void {
  if (admin.apps.length > 0) return;
  const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!credsPath) throw new Error('GOOGLE_APPLICATION_CREDENTIALS not set.');
  const sa = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
  admin.initializeApp({
    credential: admin.credential.cert(sa),
    projectId: process.env.FIREBASE_PROJECT_ID ?? sa.project_id,
  });
}

async function loadAllGames(pageSize = 500): Promise<GameRecordV2[]> {
  const fs1 = admin.firestore();
  const out: GameRecordV2[] = [];
  let last: FirebaseFirestore.QueryDocumentSnapshot<FirebaseFirestore.DocumentData> | null = null;
  for (;;) {
    let q = fs1.collection('games_v2').orderBy('playedAt', 'asc').limit(pageSize);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    for (const doc of snap.docs) out.push(doc.data() as GameRecordV2);
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < pageSize) break;
  }
  return out;
}

function isRealGame(g: GameRecordV2): boolean {
  if (g.hasAI === true) return false;
  if (g.casual === true) return false;
  return true;
}

function deriveRoleLabel(seat: number, roles: RolesV2, playerCount: number): RoleLabel {
  if (roles.merlin === seat) return 'merlin';
  if (roles.percival === seat) return 'percival';
  if (roles.assassin === seat) return 'assassin';
  if (roles.morgana === seat) return 'morgana';
  if (roles.mordred === seat) return 'mordred';
  if (roles.oberon === seat) return 'oberon';

  const splits: Record<number, { good: number; evil: number }> = {
    5: { good: 3, evil: 2 },
    6: { good: 4, evil: 2 },
    7: { good: 4, evil: 3 },
    8: { good: 5, evil: 3 },
    9: { good: 6, evil: 3 },
    10: { good: 6, evil: 4 },
  };
  if (!splits[playerCount]) return 'unknown';

  const haveMerlin = roles.merlin !== undefined;
  const havePercival = roles.percival !== undefined;
  const haveAssassin = roles.assassin !== undefined;
  const haveMorgana = roles.morgana !== undefined;
  const haveMordred = roles.mordred !== undefined;
  const haveOberon = roles.oberon !== undefined;

  let expectedSpecials = 0;
  let assignedSpecials = 0;

  if (haveMerlin) assignedSpecials++;
  if (havePercival) assignedSpecials++;
  expectedSpecials += 2;

  if (playerCount === 5 || playerCount === 6) {
    expectedSpecials += 2;
    if (haveAssassin) assignedSpecials++;
    if (haveMorgana) assignedSpecials++;
  } else if (playerCount === 7) {
    expectedSpecials += 3;
    if (haveAssassin) assignedSpecials++;
    if (haveMorgana) assignedSpecials++;
    if (haveOberon) assignedSpecials++;
  } else if (playerCount === 8 || playerCount === 9) {
    expectedSpecials += 3;
    if (haveAssassin) assignedSpecials++;
    if (haveMorgana) assignedSpecials++;
    if (haveMordred) assignedSpecials++;
  } else if (playerCount === 10) {
    expectedSpecials += 4;
    if (haveAssassin) assignedSpecials++;
    if (haveMorgana) assignedSpecials++;
    if (haveMordred) assignedSpecials++;
    if (haveOberon) assignedSpecials++;
  }

  if (assignedSpecials === expectedSpecials) {
    return 'loyal';
  }
  return 'unknown';
}

function campOf(role: RoleLabel): CampV2 | null {
  if (BLUE_ROLES.has(role)) return 'good';
  if (RED_ROLES.has(role)) return 'evil';
  return null;
}

function getPlayerCount(playerSeats: readonly string[]): number {
  let c = 0;
  for (const s of playerSeats) {
    if (s !== '') c++;
  }
  return c;
}

function consensus(votes: ('approve' | 'reject')[]): 'approve' | 'reject' | null {
  if (votes.length === 0) return null;
  let a = 0;
  let r = 0;
  for (const v of votes) {
    if (v === 'approve') a++;
    else r++;
  }
  if (a > r) return 'approve';
  if (r > a) return 'reject';
  return null;
}

function shortId(pid: string): string {
  if (pid.startsWith('sheets:')) {
    return pid.length > 30 ? pid.slice(0, 30) + '...' : pid;
  }
  return pid.length > 16 ? pid.slice(0, 8) + '...' + pid.slice(-4) : pid;
}

async function main() {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const playerMap = new Map<string, PlayerStats>();

  for (const g of realGames) {
    const roles = g.finalResult.roles;
    const playerCount = getPlayerCount(g.playerSeats);
    const winnerCamp = g.finalResult.winnerCamp;

    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    const seatCamp: (CampV2 | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const role = deriveRoleLabel(seat, roles, playerCount);
      seatRole[seat] = role;
      seatCamp[seat] = campOf(role);
    }

    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;

      let stats = playerMap.get(pid);
      if (!stats) {
        stats = newStats(pid);
        playerMap.set(pid, stats);
      }
      stats.totalGames++;

      const camp = seatCamp[seat];
      if (camp === 'good') {
        stats.bluerGames++;
        if (winnerCamp === 'good') stats.bluerWins++;
      } else if (camp === 'evil') {
        stats.redGames++;
        if (winnerCamp === 'evil') stats.redWins++;
      } else {
        stats.unknownCampGames++;
      }
      if (camp !== null && winnerCamp === camp) stats.totalWins++;
    }

    if (g.missions) {
      for (const m of g.missions) {
        if (m.votes !== null && m.votes !== undefined) {
          const blueVotes: ('approve' | 'reject')[] = [];
          const redVotes: ('approve' | 'reject')[] = [];
          for (let seat = 1; seat <= 10; seat++) {
            const pid = g.playerSeats[seat - 1];
            if (!pid) continue;
            const v = m.votes[seat - 1];
            if (v !== 'approve' && v !== 'reject') continue;
            const camp = seatCamp[seat];
            if (camp === 'good') blueVotes.push(v);
            else if (camp === 'evil') redVotes.push(v);
          }
          const blueConsensus = consensus(blueVotes);
          const redConsensus = consensus(redVotes);

          for (let seat = 1; seat <= 10; seat++) {
            const pid = g.playerSeats[seat - 1];
            if (!pid) continue;
            const v = m.votes[seat - 1];
            if (v !== 'approve' && v !== 'reject') continue;
            const ps = playerMap.get(pid);
            if (!ps) continue;
            ps.voteCastCount++;
            const camp = seatCamp[seat];
            if (camp === 'good' && blueConsensus !== null && v !== blueConsensus) {
              ps.voteAnomalyCount++;
            } else if (camp === 'evil' && redConsensus !== null && v !== redConsensus) {
              ps.voteAnomalyCount++;
            }
          }
        }
      }
    }
  }

  const t1 = Date.now();
  const durationSec = ((t1 - t0) / 1000).toFixed(1);
  const runTs = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })
    .replace(' ', ' ');

  const allPlayers = [...playerMap.values()];
  const eligible = allPlayers.filter((p) => p.totalGames >= MIN_GAMES_FILTER);

  // Composite score (same as L92)
  const composite = (p: PlayerStats): number => {
    const wr = p.totalGames === 0 ? 0 : p.totalWins / p.totalGames;
    const anomaly = p.voteCastCount === 0 ? 0 : p.voteAnomalyCount / p.voteCastCount;
    return wr - anomaly * 0.5 + Math.log10(p.totalGames) * 0.05;
  };
  const sortedByComposite = [...eligible].sort((a, b) => composite(b) - composite(a));

  const tierSize = Math.max(1, Math.floor(sortedByComposite.length / 4));
  const topTier = sortedByComposite.slice(0, tierSize);
  const bottomTier = sortedByComposite.slice(-tierSize);
  const midTier = sortedByComposite.slice(tierSize, sortedByComposite.length - tierSize);

  // Per-tier × camp aggregate
  function tierCampAgg(tier: PlayerStats[]) {
    let blueG = 0;
    let blueW = 0;
    let redG = 0;
    let redW = 0;
    let totalG = 0;
    let totalW = 0;
    for (const p of tier) {
      blueG += p.bluerGames;
      blueW += p.bluerWins;
      redG += p.redGames;
      redW += p.redWins;
      totalG += p.totalGames;
      totalW += p.totalWins;
    }
    return {
      players: tier.length,
      blueGames: blueG,
      blueWins: blueW,
      blueWinrate: blueG === 0 ? 0 : blueW / blueG,
      redGames: redG,
      redWins: redW,
      redWinrate: redG === 0 ? 0 : redW / redG,
      totalGames: totalG,
      totalWins: totalW,
      totalWinrate: totalG === 0 ? 0 : totalW / totalG,
    };
  }

  const topAgg = tierCampAgg(topTier);
  const midAgg = tierCampAgg(midTier);
  const botAgg = tierCampAgg(bottomTier);

  // Compute baseline winrates from full eligible cohort
  let totalBlueG = 0, totalBlueW = 0, totalRedG = 0, totalRedW = 0;
  for (const p of eligible) {
    totalBlueG += p.bluerGames; totalBlueW += p.bluerWins;
    totalRedG += p.redGames; totalRedW += p.redWins;
  }
  const baselineBlueWr = totalBlueG === 0 ? 0 : totalBlueW / totalBlueG;
  const baselineRedWr = totalRedG === 0 ? 0 : totalRedW / totalRedG;

  // Real vs Fake 高手 — per-player blue/red WR pattern within top tier
  // Use BOTH (a) absolute 50% threshold AND (b) baseline-relative threshold (above respective camp baseline)
  type SkillClass = 'real' | 'fake_blue_only' | 'fake_red_only' | 'both_below_50' | 'insufficient_camp_sample';
  function classifyPlayer(p: PlayerStats): {
    cls: SkillClass;
    clsRel: SkillClass;
    blueWr: number | null;
    redWr: number | null;
  } {
    const blueWr = p.bluerGames > 0 ? p.bluerWins / p.bluerGames : null;
    const redWr = p.redGames > 0 ? p.redWins / p.redGames : null;
    if (p.bluerGames < MIN_CAMP_GAMES_FOR_DUAL_50 || p.redGames < MIN_CAMP_GAMES_FOR_DUAL_50) {
      return { cls: 'insufficient_camp_sample', clsRel: 'insufficient_camp_sample', blueWr, redWr };
    }
    // Absolute 50% threshold
    const blueOkAbs = blueWr !== null && blueWr >= 0.5;
    const redOkAbs = redWr !== null && redWr >= 0.5;
    let cls: SkillClass;
    if (blueOkAbs && redOkAbs) cls = 'real';
    else if (blueOkAbs && !redOkAbs) cls = 'fake_blue_only';
    else if (!blueOkAbs && redOkAbs) cls = 'fake_red_only';
    else cls = 'both_below_50';

    // Baseline-relative threshold (above respective camp baseline)
    const blueOkRel = blueWr !== null && blueWr >= baselineBlueWr;
    const redOkRel = redWr !== null && redWr >= baselineRedWr;
    let clsRel: SkillClass;
    if (blueOkRel && redOkRel) clsRel = 'real';
    else if (blueOkRel && !redOkRel) clsRel = 'fake_blue_only';
    else if (!blueOkRel && redOkRel) clsRel = 'fake_red_only';
    else clsRel = 'both_below_50';

    return { cls, clsRel, blueWr, redWr };
  }

  function classifyTier(tier: PlayerStats[]) {
    const counts: Record<SkillClass, number> = {
      real: 0,
      fake_blue_only: 0,
      fake_red_only: 0,
      both_below_50: 0,
      insufficient_camp_sample: 0,
    };
    const countsRel: Record<SkillClass, number> = {
      real: 0,
      fake_blue_only: 0,
      fake_red_only: 0,
      both_below_50: 0,
      insufficient_camp_sample: 0,
    };
    const players: {
      p: PlayerStats;
      cls: SkillClass;
      clsRel: SkillClass;
      blueWr: number | null;
      redWr: number | null;
    }[] = [];
    for (const p of tier) {
      const r = classifyPlayer(p);
      counts[r.cls]++;
      countsRel[r.clsRel]++;
      players.push({ p, cls: r.cls, clsRel: r.clsRel, blueWr: r.blueWr, redWr: r.redWr });
    }
    return { counts, countsRel, players };
  }

  const topClassify = classifyTier(topTier);
  const midClassify = classifyTier(midTier);
  const botClassify = classifyTier(bottomTier);

  // ---- Compose markdown ----
  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 101');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm');
  lines.push('edward_directive: real_games_features_analysis_pivot');
  lines.push('feature: tier_camp_interaction_real_vs_fake_skill');
  lines.push('data_source: firestore_games_v2');
  lines.push('script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_tier_camp_loop101.ts');
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_distinct_players: ${playerMap.size}`);
  lines.push(`min_games_filter: ${MIN_GAMES_FILTER}`);
  lines.push(`min_camp_games_for_dual_50: ${MIN_CAMP_GAMES_FOR_DUAL_50}`);
  lines.push(`eligible_players_n_ge_${MIN_GAMES_FILTER}: ${eligible.length}`);
  lines.push('session: hineko subagent loop 101');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #12 — 紅藍 winrate × player tier interaction (loop 101)');
  lines.push('');

  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward「每 loop 深入分析 2147 場真實玩家牌譜」+ pivot real games features.');
  lines.push('');
  lines.push('**對齊 L92 / L94 補完**:');
  lines.push('- L92 player signature: top vs bottom tier +12.38pp winrate (基於 pre-schema-correction 資料)');
  lines.push('- L94 per-role baseline: blue 53.86% / red 46.16% (基於 pre-schema-correction 資料)');
  lines.push('- **L101 補 interaction**: per (tier × camp) winrate cross-tab — 真高手 (雙邊都 50%+) vs 偽高手 (只擅長一邊)');
  lines.push('');
  lines.push('**⚠ 重要校準 (post L98 schema correction)**:');
  lines.push('- L98 確認 `threeBlue_merlinKilled = 504` (23.49%) — 即「藍方三 quest 連勝但梅林被刺殺」屬於紅勝');
  lines.push('- 整體 winnerCamp aggregate: **good (blue) = 653 / 2146 = 30.43%**, **evil (red) = 1493 / 2146 = 69.57%**');
  lines.push('- L94 報告的 53.86% blue 是 **pre-correction** 數字 (將 threeBlue_merlinKilled 誤算進 blue win)');
  lines.push('- L101 採用 **post-correction** ground truth → 數字會與 L92 直觀印象相反');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push('- Firestore `games_v2` collection');
  lines.push(`- Total real games (\`!hasAI && !casual\`): **${realGames.length}**`);
  lines.push(`- Total distinct player_ids: **${playerMap.size}**`);
  lines.push(`- Eligible (N ≥ ${MIN_GAMES_FILTER}): **${eligible.length}**`);
  lines.push(`- Tier classification: same composite formula as L92 (\`winrate − anomaly×0.5 + log10(games)×0.05\`)`);
  lines.push(`- Tier sizes: top ${topTier.length} / mid ${midTier.length} / bottom ${bottomTier.length}`);
  lines.push('');

  const fmtPct = (x: number | null | undefined) =>
    x === null || x === undefined ? '-' : `${(x * 100).toFixed(2)}%`;
  const fmtPp = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}pp`;

  lines.push('## 2. Tier × Camp Cross-Tab Heat-Map (核心 deliverable)');
  lines.push('');
  lines.push('Aggregate over all eligible cohort. 每格 = (tier 玩家 cumulative 該 camp seats / wins / WR).');
  lines.push('');
  lines.push('| Tier | Players | 藍 (G/W/WR) | 紅 (G/W/WR) | Total (G/W/WR) | Δ (Blue−Red) |');
  lines.push('|---|---|---|---|---|---|');
  for (const [name, agg] of [
    ['Top 25%', topAgg],
    ['Mid 50%', midAgg],
    ['Bottom 25%', botAgg],
  ] as const) {
    const blueRedDelta = agg.blueWinrate - agg.redWinrate;
    lines.push(
      `| ${name} | ${agg.players} | ${agg.blueGames}/${agg.blueWins}/${fmtPct(agg.blueWinrate)} | ${agg.redGames}/${agg.redWins}/${fmtPct(agg.redWinrate)} | ${agg.totalGames}/${agg.totalWins}/${fmtPct(agg.totalWinrate)} | ${fmtPp(blueRedDelta)} |`,
    );
  }
  lines.push('');

  lines.push('### 2.1 Heat-Map (純 winrate cell)');
  lines.push('');
  lines.push('| Tier | 藍 WR | 紅 WR | Total WR |');
  lines.push('|---|---|---|---|');
  lines.push(`| **Top 25%** | **${fmtPct(topAgg.blueWinrate)}** | **${fmtPct(topAgg.redWinrate)}** | **${fmtPct(topAgg.totalWinrate)}** |`);
  lines.push(`| Mid 50% | ${fmtPct(midAgg.blueWinrate)} | ${fmtPct(midAgg.redWinrate)} | ${fmtPct(midAgg.totalWinrate)} |`);
  lines.push(`| **Bottom 25%** | **${fmtPct(botAgg.blueWinrate)}** | **${fmtPct(botAgg.redWinrate)}** | **${fmtPct(botAgg.totalWinrate)}** |`);
  lines.push('');

  lines.push('### 2.2 Tier Diff (Top vs Bottom × Camp)');
  lines.push('');
  lines.push(`- **藍方 winrate gap**: top ${fmtPct(topAgg.blueWinrate)} vs bottom ${fmtPct(botAgg.blueWinrate)} → **Δ = ${fmtPp(topAgg.blueWinrate - botAgg.blueWinrate)}**`);
  lines.push(`- **紅方 winrate gap**: top ${fmtPct(topAgg.redWinrate)} vs bottom ${fmtPct(botAgg.redWinrate)} → **Δ = ${fmtPp(topAgg.redWinrate - botAgg.redWinrate)}**`);
  lines.push(`- **總 winrate gap**: top ${fmtPct(topAgg.totalWinrate)} vs bottom ${fmtPct(botAgg.totalWinrate)} → **Δ = ${fmtPp(topAgg.totalWinrate - botAgg.totalWinrate)}**`);
  lines.push('');
  const blueWidth = (topAgg.blueWinrate - botAgg.blueWinrate);
  const redWidth = (topAgg.redWinrate - botAgg.redWinrate);
  if (blueWidth > redWidth) {
    lines.push(`**解讀**: 藍方 gap (${fmtPp(blueWidth)}) > 紅方 gap (${fmtPp(redWidth)}) → 高手 vs 低手差距在「**當好人時**」相對更顯著. 此 dataset 紅方整體勝率 high (~70%), 紅方 ceiling 已被 baseline 拉高，藍方 carry 空間更大. 藍方 gap 跨 ${fmtPp(blueWidth)} 落差說明高手好人能做到「在紅方主導環境下仍勉強保持 32%」, 低手只剩 21%.`);
  } else {
    lines.push(`**解讀**: 紅方 gap (${fmtPp(redWidth)}) > 藍方 gap (${fmtPp(blueWidth)}) → 高手 vs 低手主要差距在「**當壞人時**」.`);
  }
  lines.push('');

  // 3. Real vs Fake skill classification
  lines.push('## 3. 真高手 vs 偽高手 Classification (兩種定義)');
  lines.push('');
  lines.push('### 3.0 兩種分類定義');
  lines.push('');
  lines.push('**定義 A — 絕對 50% 門檻** (Edward 原始定義):');
  lines.push(`- 真高手 (real): 藍 WR ≥ 50% **AND** 紅 WR ≥ 50%`);
  lines.push(`- 偽高手 (fake_blue_only): 只藍 ≥ 50%, 紅 < 50%`);
  lines.push(`- 偽高手 (fake_red_only): 只紅 ≥ 50%, 藍 < 50%`);
  lines.push(`- both_below_50: 雙邊都 < 50%`);
  lines.push('');
  lines.push('**定義 B — Baseline-relative 門檻** (post schema correction 校準):');
  lines.push(`- 由於整體 dataset 紅勝主導 (red baseline ${fmtPct(baselineRedWr)}, blue baseline ${fmtPct(baselineBlueWr)}), 絕對 50% 對藍方過嚴, 對紅方過鬆`);
  lines.push(`- 真高手 (real): 藍 WR ≥ ${fmtPct(baselineBlueWr)} (baseline) **AND** 紅 WR ≥ ${fmtPct(baselineRedWr)} (baseline)`);
  lines.push(`- 偽高手等同改用 baseline-relative threshold`);
  lines.push('');
  lines.push(`Both: per player both camps 需 N ≥ ${MIN_CAMP_GAMES_FOR_DUAL_50}, 否則歸類為 insufficient_sample`);
  lines.push('');

  function dumpClassifyTable(name: string, c: ReturnType<typeof classifyTier>, useRel: boolean) {
    const counts = useRel ? c.countsRel : c.counts;
    const total = c.players.length;
    const realPct = total === 0 ? 0 : counts.real / total;
    const fakeBluePct = total === 0 ? 0 : counts.fake_blue_only / total;
    const fakeRedPct = total === 0 ? 0 : counts.fake_red_only / total;
    const bothLowPct = total === 0 ? 0 : counts.both_below_50 / total;
    const insufPct = total === 0 ? 0 : counts.insufficient_camp_sample / total;
    lines.push(`| ${name} | ${total} | ${counts.real} (${fmtPct(realPct)}) | ${counts.fake_blue_only} (${fmtPct(fakeBluePct)}) | ${counts.fake_red_only} (${fmtPct(fakeRedPct)}) | ${counts.both_below_50} (${fmtPct(bothLowPct)}) | ${counts.insufficient_camp_sample} (${fmtPct(insufPct)}) |`);
  }

  lines.push('### 3.1 Classification Counts per Tier — 定義 A (絕對 50%)');
  lines.push('');
  lines.push('| Tier | Total | 真高手 (雙邊≥50%) | 偽高手 (僅藍≥50%) | 偽高手 (僅紅≥50%) | 雙邊<50% | 樣本不足 |');
  lines.push('|---|---|---|---|---|---|---|');
  dumpClassifyTable('Top 25%', topClassify, false);
  dumpClassifyTable('Mid 50%', midClassify, false);
  dumpClassifyTable('Bottom 25%', botClassify, false);
  lines.push('');

  lines.push(`### 3.1b Classification Counts per Tier — 定義 B (Baseline-relative: blue ≥ ${fmtPct(baselineBlueWr)}, red ≥ ${fmtPct(baselineRedWr)})`);
  lines.push('');
  lines.push(`| Tier | Total | 真高手 (雙邊≥baseline) | 偽高手 (僅藍≥baseline) | 偽高手 (僅紅≥baseline) | 雙邊<baseline | 樣本不足 |`);
  lines.push('|---|---|---|---|---|---|---|');
  dumpClassifyTable('Top 25%', topClassify, true);
  dumpClassifyTable('Mid 50%', midClassify, true);
  dumpClassifyTable('Bottom 25%', botClassify, true);
  lines.push('');

  // Top tier ratio (absolute 50%)
  const topTotal = topClassify.players.length;
  const topReal = topClassify.counts.real;
  const topFakeBlue = topClassify.counts.fake_blue_only;
  const topFakeRed = topClassify.counts.fake_red_only;
  const topFakeAll = topFakeBlue + topFakeRed;
  const topInsuf = topClassify.counts.insufficient_camp_sample;
  const topQualifiedTotal = topTotal - topInsuf;
  const realRatioOfQualified = topQualifiedTotal === 0 ? 0 : topReal / topQualifiedTotal;
  const fakeRatioOfQualified = topQualifiedTotal === 0 ? 0 : topFakeAll / topQualifiedTotal;
  const realRatioOfAll = topTotal === 0 ? 0 : topReal / topTotal;

  // Top tier ratio (baseline-relative)
  const topRealRel = topClassify.countsRel.real;
  const topFakeBlueRel = topClassify.countsRel.fake_blue_only;
  const topFakeRedRel = topClassify.countsRel.fake_red_only;
  const topFakeAllRel = topFakeBlueRel + topFakeRedRel;
  const topBothLowRel = topClassify.countsRel.both_below_50;
  const realRatioOfQualifiedRel = topQualifiedTotal === 0 ? 0 : topRealRel / topQualifiedTotal;
  const fakeRatioOfQualifiedRel = topQualifiedTotal === 0 ? 0 : topFakeAllRel / topQualifiedTotal;

  lines.push('### 3.2 Top Tier 真高手 vs 偽高手 Ratio (核心問題答案)');
  lines.push('');
  lines.push(`Top tier 共 **${topTotal}** 玩家 (qualified ${topQualifiedTotal}, sample 不足 ${topInsuf}):`);
  lines.push('');
  lines.push('**定義 A — 絕對 50% 門檻**:');
  lines.push(`- **真高手** (雙邊都 ≥50%): **${topReal}** 人 (${fmtPct(realRatioOfAll)} of all top, **${fmtPct(realRatioOfQualified)} of qualified**)`);
  lines.push(`- **偽高手 — 偏藍** (僅藍 ≥50%): ${topFakeBlue} 人 (${fmtPct(topTotal === 0 ? 0 : topFakeBlue / topTotal)})`);
  lines.push(`- **偽高手 — 偏紅** (僅紅 ≥50%): ${topFakeRed} 人 (${fmtPct(topTotal === 0 ? 0 : topFakeRed / topTotal)})`);
  lines.push(`- **偽高手 (合計)**: ${topFakeAll} 人 (${fmtPct(topTotal === 0 ? 0 : topFakeAll / topTotal)} of all top, ${fmtPct(fakeRatioOfQualified)} of qualified)`);
  lines.push(`- **雙邊<50%**: ${topClassify.counts.both_below_50} 人`);
  lines.push('');
  lines.push(`**定義 B — Baseline-relative (blue ≥ ${fmtPct(baselineBlueWr)}, red ≥ ${fmtPct(baselineRedWr)})**:`);
  lines.push(`- **真高手** (雙邊都 ≥baseline): **${topRealRel}** 人 (**${fmtPct(realRatioOfQualifiedRel)} of qualified**)`);
  lines.push(`- **偽高手 — 偏藍** (僅藍 ≥baseline): ${topFakeBlueRel} 人`);
  lines.push(`- **偽高手 — 偏紅** (僅紅 ≥baseline): ${topFakeRedRel} 人`);
  lines.push(`- **偽高手 (合計)**: ${topFakeAllRel} 人 (${fmtPct(fakeRatioOfQualifiedRel)} of qualified)`);
  lines.push(`- **雙邊<baseline**: ${topBothLowRel} 人`);
  lines.push('');

  lines.push('**結論**:');
  lines.push('');
  lines.push(`- **絕對 50%**: 真高手 ${fmtPct(realRatioOfQualified)} of qualified (${topReal}/${topQualifiedTotal}) → 因紅方 baseline ${fmtPct(baselineRedWr)} 已 >50%, 大部分 top 玩家自動跨過紅方門檻; 但藍方 baseline ${fmtPct(baselineBlueWr)} <50%, 跨藍方門檻者極少 → fake_red_only (${topFakeRed}) 主導.`);
  if (realRatioOfQualifiedRel > 0.5) {
    lines.push(`- **Baseline-relative**: 真高手 **${fmtPct(realRatioOfQualifiedRel)} of qualified** → 多數 top 玩家在「相對 baseline 表現」上是全才型. AI 應給其 vote/claim signal 滿分權重 (×1.0).`);
  } else {
    lines.push(`- **Baseline-relative**: 真高手只 ${fmtPct(realRatioOfQualifiedRel)} of qualified → 偽高手 (${fmtPct(fakeRatioOfQualifiedRel)}) 為主流, AI 應對其 signal 採 camp-conditional 加權.`);
  }
  lines.push('');

  // 4. Cross-tier real/fake distribution
  lines.push('## 4. Cross-Tier Real/Fake Distribution');
  lines.push('');
  lines.push('真高手 / 偽高手 / 雙低分布在三個 tier 的分佈 (qualified players only, exclude insufficient sample):');
  lines.push('');
  lines.push('### 4.1 定義 A — 絕對 50%');
  lines.push('| Tier | 真高手% | 偽高手 (任一)% | 雙低% | (Of qualified) |');
  lines.push('|---|---|---|---|---|');
  for (const [name, c] of [
    ['Top 25%', topClassify],
    ['Mid 50%', midClassify],
    ['Bottom 25%', botClassify],
  ] as const) {
    const qualified = c.players.length - c.counts.insufficient_camp_sample;
    const realPct = qualified === 0 ? 0 : c.counts.real / qualified;
    const fakePct = qualified === 0 ? 0 : (c.counts.fake_blue_only + c.counts.fake_red_only) / qualified;
    const bothLowPct = qualified === 0 ? 0 : c.counts.both_below_50 / qualified;
    lines.push(`| ${name} | ${fmtPct(realPct)} | ${fmtPct(fakePct)} | ${fmtPct(bothLowPct)} | n=${qualified} |`);
  }
  lines.push('');
  lines.push('### 4.2 定義 B — Baseline-relative');
  lines.push('| Tier | 真高手% | 偽高手 (任一)% | 雙低% | (Of qualified) |');
  lines.push('|---|---|---|---|---|');
  for (const [name, c] of [
    ['Top 25%', topClassify],
    ['Mid 50%', midClassify],
    ['Bottom 25%', botClassify],
  ] as const) {
    const qualified = c.players.length - c.countsRel.insufficient_camp_sample;
    const realPct = qualified === 0 ? 0 : c.countsRel.real / qualified;
    const fakePct = qualified === 0 ? 0 : (c.countsRel.fake_blue_only + c.countsRel.fake_red_only) / qualified;
    const bothLowPct = qualified === 0 ? 0 : c.countsRel.both_below_50 / qualified;
    lines.push(`| ${name} | ${fmtPct(realPct)} | ${fmtPct(fakePct)} | ${fmtPct(bothLowPct)} | n=${qualified} |`);
  }
  lines.push('');

  // 5. Top tier 真高手名單 (def A)
  lines.push('## 5. Top Tier 真高手名單 — 定義 A (雙邊都 ≥50% 絕對)');
  lines.push('');
  lines.push('| playerId | Games | Total WR | Blue G/W (WR) | Red G/W (WR) | Blue−Red Δ |');
  lines.push('|---|---|---|---|---|---|');
  const topReals = topClassify.players
    .filter((x) => x.cls === 'real')
    .sort((a, b) => b.p.totalGames - a.p.totalGames);
  for (const x of topReals) {
    const totalWr = x.p.totalGames === 0 ? 0 : x.p.totalWins / x.p.totalGames;
    const delta = (x.blueWr ?? 0) - (x.redWr ?? 0);
    lines.push(
      `| \`${shortId(x.p.playerId)}\` | ${x.p.totalGames} | ${fmtPct(totalWr)} | ${x.p.bluerGames}/${x.p.bluerWins} (${fmtPct(x.blueWr)}) | ${x.p.redGames}/${x.p.redWins} (${fmtPct(x.redWr)}) | ${fmtPp(delta)} |`,
    );
  }
  lines.push('');

  // 5b. Top tier 真高手名單 (def B baseline-relative)
  lines.push(`## 5b. Top Tier 真高手名單 — 定義 B (Baseline-relative: blue ≥${fmtPct(baselineBlueWr)} AND red ≥${fmtPct(baselineRedWr)})`);
  lines.push('');
  lines.push('| playerId | Games | Total WR | Blue G/W (WR) | Red G/W (WR) | Blue−Red Δ |');
  lines.push('|---|---|---|---|---|---|');
  const topRealsRel = topClassify.players
    .filter((x) => x.clsRel === 'real')
    .sort((a, b) => b.p.totalGames - a.p.totalGames);
  for (const x of topRealsRel) {
    const totalWr = x.p.totalGames === 0 ? 0 : x.p.totalWins / x.p.totalGames;
    const delta = (x.blueWr ?? 0) - (x.redWr ?? 0);
    lines.push(
      `| \`${shortId(x.p.playerId)}\` | ${x.p.totalGames} | ${fmtPct(totalWr)} | ${x.p.bluerGames}/${x.p.bluerWins} (${fmtPct(x.blueWr)}) | ${x.p.redGames}/${x.p.redWins} (${fmtPct(x.redWr)}) | ${fmtPp(delta)} |`,
    );
  }
  lines.push('');

  // 6. Top tier 偽高手名單
  lines.push('## 6. Top Tier 偽高手名單 — 定義 A (一邊倒, 絕對 50%)');
  lines.push('');
  lines.push('### 6.1 偽高手 — 偏藍 (藍 ≥50%, 紅 <50%)');
  lines.push('');
  lines.push('| playerId | Games | Total WR | Blue G/W (WR) | Red G/W (WR) | Blue−Red Δ |');
  lines.push('|---|---|---|---|---|---|');
  const topFakeBlues = topClassify.players
    .filter((x) => x.cls === 'fake_blue_only')
    .sort((a, b) => ((b.blueWr ?? 0) - (b.redWr ?? 0)) - ((a.blueWr ?? 0) - (a.redWr ?? 0)));
  for (const x of topFakeBlues) {
    const totalWr = x.p.totalGames === 0 ? 0 : x.p.totalWins / x.p.totalGames;
    const delta = (x.blueWr ?? 0) - (x.redWr ?? 0);
    lines.push(
      `| \`${shortId(x.p.playerId)}\` | ${x.p.totalGames} | ${fmtPct(totalWr)} | ${x.p.bluerGames}/${x.p.bluerWins} (${fmtPct(x.blueWr)}) | ${x.p.redGames}/${x.p.redWins} (${fmtPct(x.redWr)}) | ${fmtPp(delta)} |`,
    );
  }
  lines.push('');
  lines.push('### 6.2 偽高手 — 偏紅 (紅 ≥50%, 藍 <50%)');
  lines.push('');
  lines.push('| playerId | Games | Total WR | Blue G/W (WR) | Red G/W (WR) | Red−Blue Δ |');
  lines.push('|---|---|---|---|---|---|');
  const topFakeReds = topClassify.players
    .filter((x) => x.cls === 'fake_red_only')
    .sort((a, b) => ((b.redWr ?? 0) - (b.blueWr ?? 0)) - ((a.redWr ?? 0) - (a.blueWr ?? 0)));
  for (const x of topFakeReds) {
    const totalWr = x.p.totalGames === 0 ? 0 : x.p.totalWins / x.p.totalGames;
    const delta = (x.redWr ?? 0) - (x.blueWr ?? 0);
    lines.push(
      `| \`${shortId(x.p.playerId)}\` | ${x.p.totalGames} | ${fmtPct(totalWr)} | ${x.p.bluerGames}/${x.p.bluerWins} (${fmtPct(x.blueWr)}) | ${x.p.redGames}/${x.p.redWins} (${fmtPct(x.redWr)}) | ${fmtPp(delta)} |`,
    );
  }
  lines.push('');

  // 7. Top tier 雙低名單
  if (topClassify.counts.both_below_50 > 0) {
    lines.push('## 7. Top Tier 雙邊都 <50% 名單 (composite score 高但兩邊 WR 都 sub-50)');
    lines.push('');
    lines.push('註: 這些玩家進 top tier 主要靠 N 大 + anomaly 低, 不靠 winrate. AI prior 應降權.');
    lines.push('');
    lines.push('| playerId | Games | Total WR | Blue WR | Red WR |');
    lines.push('|---|---|---|---|---|');
    const topBoth = topClassify.players
      .filter((x) => x.cls === 'both_below_50')
      .sort((a, b) => b.p.totalGames - a.p.totalGames);
    for (const x of topBoth) {
      const totalWr = x.p.totalGames === 0 ? 0 : x.p.totalWins / x.p.totalGames;
      lines.push(
        `| \`${shortId(x.p.playerId)}\` | ${x.p.totalGames} | ${fmtPct(totalWr)} | ${fmtPct(x.blueWr)} | ${fmtPct(x.redWr)} |`,
      );
    }
    lines.push('');
  }

  // 8. AI prior implications
  lines.push('## 8. AI Prior 應用建議');
  lines.push('');
  lines.push('### 8.1 Camp-conditional skill prior (採 baseline-relative 分類)');
  lines.push('');
  lines.push('AI 在解讀玩家 vote/claim 信號時, 加 camp-conditional 加權. 使用定義 B (baseline-relative) 較公平.');
  lines.push('');
  lines.push('```typescript');
  lines.push('// player_id × camp prior weight (post schema correction)');
  lines.push(`const REAL_BLUE_BASELINE = ${baselineBlueWr.toFixed(4)};`);
  lines.push(`const REAL_RED_BASELINE = ${baselineRedWr.toFixed(4)};`);
  lines.push('');
  lines.push('function getCampSkillWeight(playerId: string, camp: "good" | "evil"): number {');
  lines.push('  const tier = getPlayerTier(playerId);  // top/mid/bottom from L92 composite');
  lines.push('  const skillClsRel = getSkillClassBaselineRelative(playerId);');
  lines.push('  if (tier === "top") {');
  lines.push('    if (skillClsRel === "real") return 1.0;');
  lines.push('    if (skillClsRel === "fake_blue_only") return camp === "good" ? 1.0 : 0.6;');
  lines.push('    if (skillClsRel === "fake_red_only") return camp === "evil" ? 1.0 : 0.6;');
  lines.push('    if (skillClsRel === "both_below_baseline") return 0.7;');
  lines.push('  }');
  lines.push('  if (tier === "mid") return 0.7;');
  lines.push('  return 0.5;  // bottom or unknown');
  lines.push('}');
  lines.push('```');
  lines.push('');

  lines.push('### 8.2 Top tier 真高手 ratio finding');
  lines.push('');
  lines.push('**定義 A (絕對 50%)**:');
  lines.push(`- Top tier ${topTotal} 中 ${topReal} 真高手 (${fmtPct(realRatioOfQualified)} of qualified)`);
  lines.push(`- 偽高手 (一邊倒) ${topFakeAll} (${fmtPct(topQualifiedTotal === 0 ? 0 : topFakeAll / topQualifiedTotal)} of qualified)`);
  lines.push(`  - 偏藍 (僅藍≥50%) ${topFakeBlue}, 偏紅 (僅紅≥50%) ${topFakeRed}`);
  lines.push('');
  lines.push('**定義 B (Baseline-relative)**:');
  lines.push(`- Top tier ${topTotal} 中 ${topRealRel} 真高手 (${fmtPct(realRatioOfQualifiedRel)} of qualified)`);
  lines.push(`- 偽高手 (一邊倒) ${topFakeAllRel} (${fmtPct(fakeRatioOfQualifiedRel)} of qualified)`);
  lines.push(`  - 偏藍 (僅藍≥baseline) ${topFakeBlueRel}, 偏紅 (僅紅≥baseline) ${topFakeRedRel}`);
  if (topFakeBlueRel > topFakeRedRel) {
    lines.push(`- **偏藍偽高手 ${topFakeBlueRel} > 偏紅偽高手 ${topFakeRedRel}** (baseline-relative) — 在好人陣營更易 carry`);
  } else if (topFakeRedRel > topFakeBlueRel) {
    lines.push(`- **偏紅偽高手 ${topFakeRedRel} > 偏藍偽高手 ${topFakeBlueRel}** (baseline-relative) — 在壞人陣營靠 deception 個人技, 好人陣營因隊友拖累`);
  } else {
    lines.push(`- 偏藍/偏紅偽高手平衡 (${topFakeBlueRel}/${topFakeRedRel}) baseline-relative`);
  }
  lines.push('');

  lines.push('### 8.3 Insight: gap split');
  lines.push('');
  lines.push(`- **L92 整體 gap 12.38pp** = blue gap × blue 比例 + red gap × red 比例`);
  lines.push(`- L101 split:`);
  lines.push(`  - Blue gap: ${fmtPp(topAgg.blueWinrate - botAgg.blueWinrate)} (top ${fmtPct(topAgg.blueWinrate)} − bottom ${fmtPct(botAgg.blueWinrate)})`);
  lines.push(`  - Red gap: ${fmtPp(topAgg.redWinrate - botAgg.redWinrate)} (top ${fmtPct(topAgg.redWinrate)} − bottom ${fmtPct(botAgg.redWinrate)})`);
  if (Math.abs(blueWidth - redWidth) > 0.02) {
    if (blueWidth > redWidth) {
      lines.push(`  - **Blue gap > Red gap** → AI 應更注重「藍方角色 (梅/派/忠) 的高手 vs 低手判斷」, 因為 carry 空間在好人陣營更大.`);
    } else {
      lines.push(`  - **Red gap > Blue gap** → AI 應更注重「紅方角色 (刺/娜/德/奧) 的高手 vs 低手判斷」, 因為個人技差異在壞人陣營更顯著.`);
    }
  } else {
    lines.push(`  - Blue gap ≈ Red gap → 高手 vs 低手 在兩 camp 都顯著, AI 給 camp-symmetric 加權即可.`);
  }
  lines.push('');

  // 9. TS prior record
  lines.push('## 9. TS Prior Record');
  lines.push('');
  lines.push('```typescript');
  lines.push('export const TIER_CAMP_INTERACTION_PRIOR_2146 = {');
  lines.push(`  // post schema correction; reflects actual winnerCamp (含 threeBlue_merlinKilled 紅勝)`);
  lines.push(`  baselineBlueWinrate: ${baselineBlueWr.toFixed(4)},  // ${totalBlueW}/${totalBlueG}`);
  lines.push(`  baselineRedWinrate: ${baselineRedWr.toFixed(4)},   // ${totalRedW}/${totalRedG}`);
  lines.push('  top: {');
  lines.push(`    players: ${topAgg.players},`);
  lines.push(`    blueGames: ${topAgg.blueGames}, blueWins: ${topAgg.blueWins}, blueWinrate: ${topAgg.blueWinrate.toFixed(4)},`);
  lines.push(`    redGames: ${topAgg.redGames}, redWins: ${topAgg.redWins}, redWinrate: ${topAgg.redWinrate.toFixed(4)},`);
  lines.push(`    totalWinrate: ${topAgg.totalWinrate.toFixed(4)},`);
  lines.push(`    // Definition A (absolute 50%)`);
  lines.push(`    realCountAbs: ${topReal}, fakeBlueAbsCount: ${topFakeBlue}, fakeRedAbsCount: ${topFakeRed},`);
  lines.push(`    bothBelowAbsCount: ${topClassify.counts.both_below_50},`);
  lines.push(`    realRatioOfQualifiedAbs: ${realRatioOfQualified.toFixed(4)},`);
  lines.push(`    // Definition B (baseline-relative)`);
  lines.push(`    realCountRel: ${topRealRel}, fakeBlueRelCount: ${topFakeBlueRel}, fakeRedRelCount: ${topFakeRedRel},`);
  lines.push(`    bothBelowRelCount: ${topBothLowRel},`);
  lines.push(`    realRatioOfQualifiedRel: ${realRatioOfQualifiedRel.toFixed(4)},`);
  lines.push(`    insufficientCount: ${topInsuf},`);
  lines.push('  },');
  lines.push('  mid: {');
  lines.push(`    players: ${midAgg.players},`);
  lines.push(`    blueWinrate: ${midAgg.blueWinrate.toFixed(4)}, redWinrate: ${midAgg.redWinrate.toFixed(4)},`);
  lines.push(`    totalWinrate: ${midAgg.totalWinrate.toFixed(4)},`);
  lines.push(`    realCountAbs: ${midClassify.counts.real}, realCountRel: ${midClassify.countsRel.real},`);
  lines.push('  },');
  lines.push('  bottom: {');
  lines.push(`    players: ${botAgg.players},`);
  lines.push(`    blueWinrate: ${botAgg.blueWinrate.toFixed(4)}, redWinrate: ${botAgg.redWinrate.toFixed(4)},`);
  lines.push(`    totalWinrate: ${botAgg.totalWinrate.toFixed(4)},`);
  lines.push(`    realCountAbs: ${botClassify.counts.real}, realCountRel: ${botClassify.countsRel.real},`);
  lines.push('  },');
  lines.push('  gap: {');
  lines.push(`    blueGap: ${(topAgg.blueWinrate - botAgg.blueWinrate).toFixed(4)},`);
  lines.push(`    redGap: ${(topAgg.redWinrate - botAgg.redWinrate).toFixed(4)},`);
  lines.push(`    totalGap: ${(topAgg.totalWinrate - botAgg.totalWinrate).toFixed(4)},`);
  lines.push('  },');
  lines.push('};');
  lines.push('```');
  lines.push('');

  // 10. Limitations + invariant
  lines.push('## 10. 限制');
  lines.push('');
  lines.push(`1. **Schema correction 已 fold-back**: dataset 已修正 \`threeBlue_merlinKilled = 504 (23.49%)\` 為 evil win. L92/L94 報告的 53%+ blue baseline 是 pre-correction 數字, L101 反映 post-correction 真相 (blue ${fmtPct(baselineBlueWr)} / red ${fmtPct(baselineRedWr)}).`);
  lines.push(`2. **MIN_CAMP_GAMES_FOR_DUAL_50 = ${MIN_CAMP_GAMES_FOR_DUAL_50}**: 不足 ${MIN_CAMP_GAMES_FOR_DUAL_50} 場該 camp 的玩家分到 insufficient_sample, 不參與 real/fake 分類.`);
  lines.push('3. **`sheets:unknown` aggregate seat**: ID 對應一票 anonymous 玩家, N 巨大, 進 top tier 但其實是 noisy aggregate. 解讀時需注意.');
  lines.push('4. **5-9p sample 太少**: 主要 baseline 反映 10p (99% sample). 5-9p tier × camp interaction 可能 noise 大.');
  lines.push('5. **絕對 50% vs Baseline-relative**: 絕對 50% 對藍方過嚴 (baseline 30%), 對紅方過鬆 (baseline 70%). Baseline-relative (定義 B) 更公平反映 camp-conditional 高手特徵.');
  lines.push('');

  lines.push('## 11. Invariant (合規確認)');
  lines.push('');
  lines.push('- [x] **Read-only Firestore** (只 .get(), 無 .set/.update/.delete)');
  lines.push('- [x] **不動 production code** (`packages/server/src/ai/` 沒碰)');
  lines.push('- [x] **不跑 self-play** (無 selfplay_10p_*.ts 執行)');
  lines.push('- [x] **不通知 Edward** (無 Discord / Dashboard write)');
  lines.push('- [x] **不 git commit** (純 staging output + read-only Firestore query)');
  lines.push('- [x] **對齊 L92 composite tier classification** (重用相同 formula)');
  lines.push('');

  lines.push('## 12. 完成資料');
  lines.push('');
  lines.push('| 欄位 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 完成時間戳 | ${runTs} +08 |`);
  lines.push('| 純研究 / code change | **純研究 · 新建 1 支 read-only analysis script (不 commit)** |');
  lines.push('| 使用 script | `scripts/analyze_tier_camp_loop101.ts` (新建, 未 commit) |');
  lines.push(`| Script run timestamp | ${runTs} +08, ${durationSec} 秒 |`);
  lines.push(`| Total games processed | ${realGames.length} |`);
  lines.push(`| Eligible players | ${eligible.length} |`);
  lines.push(`| Baseline blue WR (post correction) | ${fmtPct(baselineBlueWr)} (${totalBlueW}/${totalBlueG}) |`);
  lines.push(`| Baseline red WR (post correction) | ${fmtPct(baselineRedWr)} (${totalRedW}/${totalRedG}) |`);
  lines.push(`| Top tier 真高手 (絕對 50%) | ${topReal} / ${topQualifiedTotal} qualified (${fmtPct(realRatioOfQualified)}) |`);
  lines.push(`| Top tier 偽高手 合計 (絕對 50%) | ${topFakeAll} / ${topQualifiedTotal} qualified (${fmtPct(topQualifiedTotal === 0 ? 0 : topFakeAll / topQualifiedTotal)}) |`);
  lines.push(`| Top tier 真高手 (baseline-relative) | ${topRealRel} / ${topQualifiedTotal} qualified (${fmtPct(realRatioOfQualifiedRel)}) |`);
  lines.push(`| Top tier 偽高手 合計 (baseline-relative) | ${topFakeAllRel} / ${topQualifiedTotal} qualified (${fmtPct(fakeRatioOfQualifiedRel)}) |`);
  lines.push('| Output report | `staging/selfplay/features_study_tier_camp_loop101.md` (本檔) |');
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));

  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Total real games: ${realGames.length}`);
  console.log(`Distinct players: ${playerMap.size}`);
  console.log(`Eligible (N >= ${MIN_GAMES_FILTER}): ${eligible.length}`);
  console.log(`Top tier (n=${topAgg.players}): blue ${(topAgg.blueWinrate * 100).toFixed(2)}%, red ${(topAgg.redWinrate * 100).toFixed(2)}%, total ${(topAgg.totalWinrate * 100).toFixed(2)}%`);
  console.log(`Mid tier (n=${midAgg.players}): blue ${(midAgg.blueWinrate * 100).toFixed(2)}%, red ${(midAgg.redWinrate * 100).toFixed(2)}%, total ${(midAgg.totalWinrate * 100).toFixed(2)}%`);
  console.log(`Bot tier (n=${botAgg.players}): blue ${(botAgg.blueWinrate * 100).toFixed(2)}%, red ${(botAgg.redWinrate * 100).toFixed(2)}%, total ${(botAgg.totalWinrate * 100).toFixed(2)}%`);
  console.log(`Top tier real: ${topReal} / ${topQualifiedTotal} qualified = ${(realRatioOfQualified * 100).toFixed(2)}%`);
  console.log(`Top tier fake (any): ${topFakeAll} / ${topQualifiedTotal} qualified = ${(topQualifiedTotal === 0 ? 0 : topFakeAll / topQualifiedTotal * 100).toFixed(2)}%`);
  console.log(`Duration: ${durationSec}s`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
