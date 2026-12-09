/**
 * Loop 116 — Real-games player pair co-team × 3-outcome split (重做 L93).
 *
 * Edward 2026-04-25 batch B feature 8 spec：
 *   - winrate 拆 3 outcome: three_red / three_blue_alive / three_blue_dead
 *   - per pair (a < b) 累積 same-game / co-team counts AND outcome split
 *   - top pairs 表加 outcome breakdown
 *
 * Per pair:
 *   - same-game count (兩人在同 game 出現)
 *   - co-team count (兩人同 mission team, passed)
 *   - co-team outcome split (3-way)
 *   - same-game outcome split (3-way)
 *
 * Filters: each player ≥ 5 games, pair ≥ 10 co-team for top tables.
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_player_pairs_loop116.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type { GameRecordV2 } from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/workspace/avalonpediatw/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_player_pairs_loop116.md`;

const MIN_GAMES_PLAYER = 5;
const MIN_CO_TEAM = 10;
const TOP_N = 50;

type Outcome = 'three_red' | 'three_blue_alive' | 'three_blue_dead';
const OUTCOMES: Outcome[] = ['three_red', 'three_blue_alive', 'three_blue_dead'];

function classifyOutcome(g: GameRecordV2): Outcome | null {
  const wr = g.finalResult?.winReason;
  if (wr === 'threeRed') return 'three_red';
  if (wr === 'threeBlue_merlinKilled') return 'three_blue_dead';
  if (wr === 'threeBlue_merlinAlive') return 'three_blue_alive';
  return null;
}

function pairKey(p1: string, p2: string): string {
  return p1 < p2 ? `${p1}|${p2}` : `${p2}|${p1}`;
}

function splitPair(k: string): { a: string; b: string } {
  const [a, b] = k.split('|');
  return { a, b };
}

interface PairStats {
  sameGameCount: number;
  sameGameByOutcome: Record<Outcome, number>;
  coTeamCount: number;
  coTeamByOutcome: Record<Outcome, number>;
  coTeamByRound: Record<number, number>;
  bothVoteCount: number;
  sameVoteCount: number;
  coTeamPassedCount: number;
}

function newPairStats(): PairStats {
  return {
    sameGameCount: 0,
    sameGameByOutcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
    coTeamCount: 0,
    coTeamByOutcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
    coTeamByRound: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    bothVoteCount: 0,
    sameVoteCount: 0,
    coTeamPassedCount: 0,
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

function shortId(pid: string): string {
  if (pid.startsWith('sheets:')) return pid.length > 18 ? pid.substring(0, 16) + '..' : pid;
  return pid.length > 12 ? pid.substring(0, 8) + '..' : pid;
}

async function main() {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const playerGames = new Map<string, number>();
  const pairMap = new Map<string, PairStats>();
  let unclassified = 0;

  const overallOutcomeCount: Record<Outcome, number> = { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };

  for (const g of realGames) {
    const o = classifyOutcome(g);
    if (!o) {
      unclassified++;
      continue;
    }
    overallOutcomeCount[o]++;

    const seatPids: (string | null)[] = new Array(11).fill(null);
    const distinctPids = new Set<string>();
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      seatPids[seat] = pid;
      distinctPids.add(pid);
    }

    for (const pid of distinctPids) {
      playerGames.set(pid, (playerGames.get(pid) ?? 0) + 1);
    }

    const idArr = Array.from(distinctPids);
    for (let i = 0; i < idArr.length; i++) {
      for (let j = i + 1; j < idArr.length; j++) {
        const k = pairKey(idArr[i], idArr[j]);
        let ps = pairMap.get(k);
        if (!ps) {
          ps = newPairStats();
          pairMap.set(k, ps);
        }
        ps.sameGameCount++;
        ps.sameGameByOutcome[o]++;
      }
    }

    if (g.missions) {
      for (const m of g.missions) {
        if (!m.passed) continue;
        const teamPids = new Set<string>();
        for (const seat of m.teamSeats) {
          const pid = seatPids[seat];
          if (pid) teamPids.add(pid);
        }
        const teamArr = Array.from(teamPids);
        for (let i = 0; i < teamArr.length; i++) {
          for (let j = i + 1; j < teamArr.length; j++) {
            const k = pairKey(teamArr[i], teamArr[j]);
            let ps = pairMap.get(k);
            if (!ps) {
              ps = newPairStats();
              pairMap.set(k, ps);
            }
            ps.coTeamCount++;
            ps.coTeamByOutcome[o]++;
            ps.coTeamByRound[m.round] = (ps.coTeamByRound[m.round] ?? 0) + 1;
            if (m.questResult?.success) ps.coTeamPassedCount++;
            if (m.votes !== null && m.votes !== undefined) {
              const seatA = findSeatForPid(g, teamArr[i]);
              const seatB = findSeatForPid(g, teamArr[j]);
              if (seatA && seatB) {
                const va = m.votes[seatA - 1];
                const vb = m.votes[seatB - 1];
                const validA = va === 'approve' || va === 'reject';
                const validB = vb === 'approve' || vb === 'reject';
                if (validA && validB) {
                  ps.bothVoteCount++;
                  if (va === vb) ps.sameVoteCount++;
                }
              }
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

  const totalClassified = realGames.length - unclassified;
  const totalPairs = pairMap.size;

  // Eligible pairs
  type EnrichedPair = {
    a: string;
    b: string;
    coTeam: number;
    sameGame: number;
    coTeamByOutcome: Record<Outcome, number>;
    sameGameByOutcome: Record<Outcome, number>;
    coTeamByRound: Record<number, number>;
    coTeamRate: number;
    aGames: number;
    bGames: number;
    bothVote: number;
    sameVote: number;
    sameVoteRate: number | null;
  };
  const enriched: EnrichedPair[] = [];
  for (const [k, ps] of pairMap) {
    if (ps.coTeamCount < MIN_CO_TEAM) continue;
    const { a, b } = splitPair(k);
    const aGames = playerGames.get(a) ?? 0;
    const bGames = playerGames.get(b) ?? 0;
    if (aGames < MIN_GAMES_PLAYER || bGames < MIN_GAMES_PLAYER) continue;
    const denom = Math.max(aGames, bGames);
    const coTeamRate = denom === 0 ? 0 : ps.coTeamCount / denom;
    enriched.push({
      a,
      b,
      coTeam: ps.coTeamCount,
      sameGame: ps.sameGameCount,
      coTeamByOutcome: ps.coTeamByOutcome,
      sameGameByOutcome: ps.sameGameByOutcome,
      coTeamByRound: ps.coTeamByRound,
      coTeamRate,
      aGames,
      bGames,
      bothVote: ps.bothVoteCount,
      sameVote: ps.sameVoteCount,
      sameVoteRate: ps.bothVoteCount === 0 ? null : ps.sameVoteCount / ps.bothVoteCount,
    });
  }

  const sortedByCount = [...enriched].sort((a, b) => b.coTeam - a.coTeam);
  const sortedByRate = [...enriched].sort((a, b) => b.coTeamRate - a.coTeamRate);

  // co-team count distribution
  const coTeamBuckets = [
    { min: 1, max: 1, label: '1' },
    { min: 2, max: 2, label: '2' },
    { min: 3, max: 4, label: '3-4' },
    { min: 5, max: 9, label: '5-9' },
    { min: 10, max: 19, label: '10-19' },
    { min: 20, max: 49, label: '20-49' },
    { min: 50, max: 99, label: '50-99' },
    { min: 100, max: 999999, label: '100+' },
  ];

  const fmtPct = (x: number, total: number) => total === 0 ? '0%' : `${((x / total) * 100).toFixed(2)}%`;

  // ---- Markdown ----
  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 116');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm_batchB');
  lines.push('edward_directive: 3outcome_refactor_redo_L93_player_pairs');
  lines.push('feature: real_games_player_pair_co_team_3outcome_split');
  lines.push('data_source: firestore_games_v2');
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_player_pairs_loop116.ts`);
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_classified: ${totalClassified}`);
  lines.push(`three_outcome_counts: three_red=${overallOutcomeCount.three_red} three_blue_alive=${overallOutcomeCount.three_blue_alive} three_blue_dead=${overallOutcomeCount.three_blue_dead}`);
  lines.push(`unclassified: ${unclassified}`);
  lines.push(`total_distinct_pairs: ${totalPairs}`);
  lines.push(`pairs_with_co_team_ge_${MIN_CO_TEAM}: ${enriched.length}`);
  lines.push('session: hineko subagent loop 116 (batch B)');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #L116 — 真人 player pair co-team × 3-outcome split (loop 116)');
  lines.push('');
  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward 2026-04-25 batch B feature 8：「重做 L93 玩家對配 → L116, winrate 改 3-way outcome split」');
  lines.push('');

  lines.push('## 1. 數據來源 / outcome 分布');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` collection`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- Total classified into 3 outcomes: **${totalClassified}**`);
  lines.push(`- Total distinct players: **${playerGames.size}**`);
  lines.push(`- Total distinct pairs: **${totalPairs}**`);
  lines.push(`- Pairs eligible (each player ≥${MIN_GAMES_PLAYER} games, co-team ≥${MIN_CO_TEAM}): **${enriched.length}**`);
  lines.push('');
  lines.push('| Outcome | N games | % of classified |');
  lines.push('|---|---|---|');
  for (const o of OUTCOMES) {
    lines.push(`| ${o} | ${overallOutcomeCount[o]} | ${fmtPct(overallOutcomeCount[o], totalClassified)} |`);
  }
  lines.push('');

  // ---- Section 2: Co-team count distribution ----
  lines.push('## 2. Co-team count distribution');
  lines.push('');
  lines.push('| Co-team N 區間 | Pairs | % of all pairs |');
  lines.push('|---|---|---|');
  for (const b of coTeamBuckets) {
    let n = 0;
    for (const ps of pairMap.values()) {
      if (ps.coTeamCount >= b.min && ps.coTeamCount <= b.max) n++;
    }
    lines.push(`| ${b.label} | ${n} | ${fmtPct(n, totalPairs)} |`);
  }
  lines.push('');

  // ---- Section 3: Top 50 pairs by co-team count ----
  lines.push(`## 3. Top ${TOP_N} pairs by co-team count (3-outcome split)`);
  lines.push('');
  lines.push('| Rank | A | B | A games | B games | Co-team N | Co-team rate | three_red | three_blue_alive | three_blue_dead | Same-vote% |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (let i = 0; i < Math.min(TOP_N, sortedByCount.length); i++) {
    const p = sortedByCount[i];
    const tot = p.coTeamByOutcome.three_red + p.coTeamByOutcome.three_blue_alive + p.coTeamByOutcome.three_blue_dead;
    // co-team is mission level; we attribute by game-level outcome (each co-team mission = the game's outcome)
    lines.push(
      `| ${i + 1} | \`${shortId(p.a)}\` | \`${shortId(p.b)}\` | ${p.aGames} | ${p.bGames} | ${p.coTeam} | ${(p.coTeamRate * 100).toFixed(2)}% | ${p.coTeamByOutcome.three_red} (${fmtPct(p.coTeamByOutcome.three_red, tot)}) | ${p.coTeamByOutcome.three_blue_alive} (${fmtPct(p.coTeamByOutcome.three_blue_alive, tot)}) | ${p.coTeamByOutcome.three_blue_dead} (${fmtPct(p.coTeamByOutcome.three_blue_dead, tot)}) | ${p.sameVoteRate === null ? '-' : (p.sameVoteRate * 100).toFixed(2) + '%'} |`,
    );
  }
  lines.push('');

  // ---- Section 4: Top 30 pairs by co-team RATE ----
  lines.push('## 4. Top 30 pairs by co-team rate (clustered/social)');
  lines.push('');
  lines.push('| Rank | A | B | A games | B games | Co-team N | Rate | three_red | three_blue_alive | three_blue_dead |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  for (let i = 0; i < Math.min(30, sortedByRate.length); i++) {
    const p = sortedByRate[i];
    const tot = p.coTeamByOutcome.three_red + p.coTeamByOutcome.three_blue_alive + p.coTeamByOutcome.three_blue_dead;
    lines.push(
      `| ${i + 1} | \`${shortId(p.a)}\` | \`${shortId(p.b)}\` | ${p.aGames} | ${p.bGames} | ${p.coTeam} | ${(p.coTeamRate * 100).toFixed(2)}% | ${p.coTeamByOutcome.three_red} | ${p.coTeamByOutcome.three_blue_alive} | ${p.coTeamByOutcome.three_blue_dead} |`,
    );
  }
  lines.push('');

  // ---- Section 5: 3-outcome dominant pairs (skewed) ----
  lines.push('## 5. Outcome-skewed pairs (top 10 each — 哪些 pair 偏向特定 outcome)');
  lines.push('');
  for (const o of OUTCOMES) {
    const sorted = [...enriched].sort((a, b) => {
      const aTot = a.coTeamByOutcome.three_red + a.coTeamByOutcome.three_blue_alive + a.coTeamByOutcome.three_blue_dead;
      const bTot = b.coTeamByOutcome.three_red + b.coTeamByOutcome.three_blue_alive + b.coTeamByOutcome.three_blue_dead;
      const aRate = aTot === 0 ? 0 : a.coTeamByOutcome[o] / aTot;
      const bRate = bTot === 0 ? 0 : b.coTeamByOutcome[o] / bTot;
      return bRate - aRate;
    });
    const heading = o === 'three_red' ? '5.1' : o === 'three_blue_alive' ? '5.2' : '5.3';
    lines.push(`### ${heading} Top 10 偏 ${o}`);
    lines.push('');
    lines.push('| Rank | A | B | Co-team N | three_red | three_blue_alive | three_blue_dead | Skew rate |');
    lines.push('|---|---|---|---|---|---|---|---|');
    for (let i = 0; i < Math.min(10, sorted.length); i++) {
      const p = sorted[i];
      const tot = p.coTeamByOutcome.three_red + p.coTeamByOutcome.three_blue_alive + p.coTeamByOutcome.three_blue_dead;
      const rate = tot === 0 ? 0 : p.coTeamByOutcome[o] / tot;
      lines.push(
        `| ${i + 1} | \`${shortId(p.a)}\` | \`${shortId(p.b)}\` | ${p.coTeam} | ${p.coTeamByOutcome.three_red} | ${p.coTeamByOutcome.three_blue_alive} | ${p.coTeamByOutcome.three_blue_dead} | ${(rate * 100).toFixed(2)}% |`,
      );
    }
    lines.push('');
  }

  // ---- Section 6: Co-team rate distribution ----
  lines.push('## 6. Co-team rate distribution (eligible cohort)');
  lines.push('');
  const rateBuckets = [
    { min: 0, max: 0.05, label: '0-5%' },
    { min: 0.05, max: 0.10, label: '5-10%' },
    { min: 0.10, max: 0.20, label: '10-20%' },
    { min: 0.20, max: 0.30, label: '20-30%' },
    { min: 0.30, max: 0.50, label: '30-50%' },
    { min: 0.50, max: 0.70, label: '50-70%' },
    { min: 0.70, max: 1.01, label: '70%+' },
  ];
  lines.push('| Co-team rate | Pairs | Avg same-vote% (when both voted) | Avg three_red% | Avg three_blue_alive% | Avg three_blue_dead% |');
  lines.push('|---|---|---|---|---|---|');
  for (const b of rateBuckets) {
    const matched = enriched.filter((p) => p.coTeamRate >= b.min && p.coTeamRate < b.max);
    if (matched.length === 0) {
      lines.push(`| ${b.label} | 0 | - | - | - | - |`);
      continue;
    }
    let voteCount = 0, voteSame = 0;
    let red = 0, alive = 0, dead = 0, totSum = 0;
    for (const m of matched) {
      voteCount += m.bothVote;
      voteSame += m.sameVote;
      red += m.coTeamByOutcome.three_red;
      alive += m.coTeamByOutcome.three_blue_alive;
      dead += m.coTeamByOutcome.three_blue_dead;
      totSum += m.coTeamByOutcome.three_red + m.coTeamByOutcome.three_blue_alive + m.coTeamByOutcome.three_blue_dead;
    }
    const sv = voteCount === 0 ? '-' : ((voteSame / voteCount) * 100).toFixed(2) + '%';
    lines.push(
      `| ${b.label} | ${matched.length} | ${sv} | ${fmtPct(red, totSum)} | ${fmtPct(alive, totSum)} | ${fmtPct(dead, totSum)} |`,
    );
  }
  lines.push('');

  // ---- Section 7: Per-round co-team distribution ----
  lines.push('## 7. Co-team round distribution (top 30 pairs)');
  lines.push('');
  lines.push('| Rank | A | B | Total | R1 | R2 | R3 | R4 | R5 |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (let i = 0; i < Math.min(30, sortedByCount.length); i++) {
    const p = sortedByCount[i];
    lines.push(
      `| ${i + 1} | \`${shortId(p.a)}\` | \`${shortId(p.b)}\` | ${p.coTeam} | ${p.coTeamByRound[1]} | ${p.coTeamByRound[2]} | ${p.coTeamByRound[3]} | ${p.coTeamByRound[4]} | ${p.coTeamByRound[5]} |`,
    );
  }
  lines.push('');

  // ---- Section 8: AI prior 應用建議 ----
  lines.push('## 8. AI Prior 應用建議');
  lines.push('');
  lines.push('1. **Social trust prior**: 高 co-team rate 的 pair 互投 vote 可能 strategic correlated, 不是 random.');
  lines.push('2. **Outcome-skewed pairs**: 偏 three_red 的 pair = 紅手默契組合 / 偏 blue_dead 的 pair = 容易讓梅林被刺殺.');
  lines.push('3. **Same-vote rate**: 越高 → 越可能同陣營 (或熟悉對方節奏).');
  lines.push('4. **Co-team round distribution**: R1 vs R5 偏好揭示 social proposal pattern (老朋友傾向 R1 一起組隊).');
  lines.push('5. **AI persona injection**: 模擬熟人玩家對局時, 取對應 outcome-skew 樣本.');
  lines.push('');

  // ---- Section 9: 限制 ----
  lines.push('## 9. 限制');
  lines.push('');
  lines.push('1. Co-team 只計 passed mission, 拒絕的 proposal team 不算 (避免 over-weight 拒絕循環).');
  lines.push('2. Outcome split 是 game-level → 同一 game 內 pair 的多次 co-team 共享同 outcome.');
  lines.push('3. Sheets 歷史資料部分缺 votes → same-vote rate 對某些 pair 計算數據量小.');
  lines.push('4. 5-9p 樣本較少, pair 同隊機會密度與 10p 不同 (注意統計推論時校正).');
  lines.push('');

  // ---- Section 10: Invariant ----
  lines.push('## 10. Invariant 合規確認');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 不跑 self-play / 不通知 Edward / 不 git commit');
  lines.push('- [x] frontmatter 帶 `three_outcome_counts`');
  lines.push('- [x] 對齊 batch A/C 平行');
  lines.push('');

  // ---- Section 11: 完成資料 ----
  lines.push('## 11. 完成資料');
  lines.push('');
  lines.push('| 欄位 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 完成時間戳 | ${runTs} +08 |`);
  lines.push('| 純研究 / code change | 純研究 · 新建 1 支 read-only analysis script (不 commit) |');
  lines.push(`| 使用 script | scripts/analyze_player_pairs_loop116.ts |`);
  lines.push(`| Script run timestamp | ${runTs} +08, ${durationSec} 秒 |`);
  lines.push(`| Total games processed | ${realGames.length} / 2146 (target) |`);
  lines.push(`| Output report | staging/selfplay/features_study_player_pairs_loop116.md |`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));

  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Total real games: ${realGames.length}`);
  console.log(`Classified: ${totalClassified}`);
  console.log(`Total pairs: ${totalPairs}, Eligible: ${enriched.length}`);
  console.log(`Duration: ${durationSec}s`);
}

function findSeatForPid(g: GameRecordV2, pid: string): number | null {
  for (let s = 0; s < g.playerSeats.length; s++) {
    if (g.playerSeats[s] === pid) return s + 1;
  }
  return null;
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
