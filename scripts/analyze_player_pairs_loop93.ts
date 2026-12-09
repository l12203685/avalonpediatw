/**
 * Loop 93 — Real-games player pair co-team analysis.
 *
 * Edward directive (real_games_features pivot #8):
 *   2147 場 player pair 隊友共現 — 找頻繁同隊的 pair = 朋友 / 熟人 / 同社群.
 *   AI 可作 social trust prior — pair 互投 vote 可能 strategic correlated, 不是 random.
 *
 * Per (player_a, player_b) pair (a < b lexicographically):
 *   - co-team count: 兩人在同 round mission team 上的次數（R1-R5 sum）
 *   - same-game count: 在同 game 出現次數（不管同隊與否）
 *   - co-team rate = co-team / max(games_a, games_b)
 *   - co-team vote correlation: 兩人同隊 mission, 兩人都投票時, vote 一致比例
 *
 * Top pairs by co-team rate (≥10 co-team filter), 看是否有 strong cluster.
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_player_pairs_loop93.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type { GameRecordV2 } from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_player_pairs_loop93.md`;

// Filters
const MIN_GAMES_PLAYER = 5;        // exclude very low-N players from per-pair denom noise
const MIN_CO_TEAM = 10;            // pair filter for top tables / rate calc
const TOP_N = 50;                   // number of top pairs to print

interface PairKey {
  a: string;
  b: string;
}

function pairKey(p1: string, p2: string): string {
  return p1 < p2 ? `${p1}|${p2}` : `${p2}|${p1}`;
}

function splitPair(k: string): PairKey {
  const [a, b] = k.split('|');
  return { a, b };
}

interface PairStats {
  // same-game co-occurrence (regardless of team)
  sameGameCount: number;
  // co-team count: both players on same mission team (R1..R5 sum across all games)
  coTeamCount: number;
  // per-round break-down
  coTeamByRound: Record<number, number>;
  // votes when both on same team in a mission with non-null votes
  bothVoteCount: number;        // both cast valid vote in same-team mission
  sameVoteCount: number;        // both voted same direction
  // win correlation: when both on same team, did the team mission pass?
  coTeamPassedCount: number;
}

interface PlayerSeen {
  totalGames: number;
}

function newPairStats(): PairStats {
  return {
    sameGameCount: 0,
    coTeamCount: 0,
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
  let last: FirebaseFirestore.QueryDocumentSnapshot<FirebaseFirestore.DocumentData> | null =
    null;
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
  if (pid.startsWith('sheets:')) return pid; // keep sheets name visible
  return pid.length > 12 ? `${pid.substring(0, 8)}...` : pid;
}

async function main() {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const playerStats = new Map<string, PlayerSeen>();
  const pairMap = new Map<string, PairStats>();

  let totalSameGameContributions = 0;
  let totalCoTeamContributions = 0;
  let gamesNoMissions = 0;

  for (const g of realGames) {
    // Collect distinct player ids in this game
    const seatPids: (string | null)[] = new Array(11).fill(null);
    const distinctPids: string[] = [];
    const seenInGame = new Set<string>();
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      seatPids[seat] = pid;
      if (!seenInGame.has(pid)) {
        seenInGame.add(pid);
        distinctPids.push(pid);
      }
    }

    // Update player totals
    for (const pid of distinctPids) {
      let ps = playerStats.get(pid);
      if (!ps) {
        ps = { totalGames: 0 };
        playerStats.set(pid, ps);
      }
      ps.totalGames++;
    }

    // Same-game pair contributions: every pair of distinct ids in this game
    for (let i = 0; i < distinctPids.length; i++) {
      for (let j = i + 1; j < distinctPids.length; j++) {
        const k = pairKey(distinctPids[i], distinctPids[j]);
        let ps = pairMap.get(k);
        if (!ps) {
          ps = newPairStats();
          pairMap.set(k, ps);
        }
        ps.sameGameCount++;
        totalSameGameContributions++;
      }
    }

    // Mission iteration for co-team
    if (!g.missions || g.missions.length === 0) {
      gamesNoMissions++;
      continue;
    }
    for (const m of g.missions) {
      if (!m.passed) continue; // only count actually-played teams (teamSeats list represents proposed team; passed means the team went on the quest)
      // NOTE: spec says "R1-R5 任務 team" so we count all proposed team configs that actually became the questing team. Use passed = true (this mission's team did the quest).

      const teamPids: string[] = [];
      for (const seat of m.teamSeats) {
        const pid = seatPids[seat];
        if (pid) teamPids.push(pid);
      }
      // Dedup (shouldn't have dups, but defensive)
      const uniqueTeam = Array.from(new Set(teamPids));

      // For each pair on the same team
      for (let i = 0; i < uniqueTeam.length; i++) {
        for (let j = i + 1; j < uniqueTeam.length; j++) {
          const k = pairKey(uniqueTeam[i], uniqueTeam[j]);
          let ps = pairMap.get(k);
          if (!ps) {
            ps = newPairStats();
            pairMap.set(k, ps);
          }
          ps.coTeamCount++;
          ps.coTeamByRound[m.round] = (ps.coTeamByRound[m.round] ?? 0) + 1;
          totalCoTeamContributions++;
          if (m.questResult?.success) ps.coTeamPassedCount++;

          // Vote correlation: when both on team and both have votes recorded
          // (Note: even though m.passed=true, we still check votes for the proposal that got accepted)
          if (m.votes !== null && m.votes !== undefined) {
            // We need to find the vote of each player. teamSeats are the team; votes is by SEAT 1..10.
            const seatA = findSeatForPid(g, uniqueTeam[i]);
            const seatB = findSeatForPid(g, uniqueTeam[j]);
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

  const t1 = Date.now();
  const durationSec = ((t1 - t0) / 1000).toFixed(1);
  const runTs = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })
    .replace(' ', ' ');

  // ---- Aggregations ----
  const totalPairs = pairMap.size;

  // co-team count distribution
  const coTeamBuckets = [
    { min: 1, max: 1, label: '1' },
    { min: 2, max: 2, label: '2' },
    { min: 3, max: 4, label: '3-4' },
    { min: 5, max: 9, label: '5-9' },
    { min: 10, max: 19, label: '10-19' },
    { min: 20, max: 49, label: '20-49' },
    { min: 50, max: 99, label: '50-99' },
    { min: 100, max: 999_999, label: '100+' },
  ];
  const coTeamBucketStats = coTeamBuckets.map((b) => {
    let n = 0;
    for (const [, ps] of pairMap) {
      if (ps.coTeamCount >= b.min && ps.coTeamCount <= b.max) n++;
    }
    return { ...b, count: n };
  });
  const pairsWithAtLeastOne = [...pairMap.values()].filter(
    (p) => p.coTeamCount >= 1,
  ).length;
  const pairsAtLeastTen = [...pairMap.values()].filter(
    (p) => p.coTeamCount >= MIN_CO_TEAM,
  ).length;

  // Filter eligible pairs (both players ≥ MIN_GAMES_PLAYER, co-team ≥ MIN_CO_TEAM)
  type PairWithRate = {
    a: string;
    b: string;
    coTeam: number;
    sameGame: number;
    coTeamRate: number;
    aGames: number;
    bGames: number;
    bothVote: number;
    sameVote: number;
    sameVoteRate: number | null;
    coTeamPassedRate: number | null;
    coTeamByRound: Record<number, number>;
  };
  const enriched: PairWithRate[] = [];
  for (const [k, ps] of pairMap) {
    if (ps.coTeamCount < MIN_CO_TEAM) continue;
    const { a, b } = splitPair(k);
    const aGames = playerStats.get(a)?.totalGames ?? 0;
    const bGames = playerStats.get(b)?.totalGames ?? 0;
    if (aGames < MIN_GAMES_PLAYER || bGames < MIN_GAMES_PLAYER) continue;
    const denom = Math.max(aGames, bGames);
    const coTeamRate = denom === 0 ? 0 : ps.coTeamCount / denom;
    enriched.push({
      a,
      b,
      coTeam: ps.coTeamCount,
      sameGame: ps.sameGameCount,
      coTeamRate,
      aGames,
      bGames,
      bothVote: ps.bothVoteCount,
      sameVote: ps.sameVoteCount,
      sameVoteRate: ps.bothVoteCount === 0 ? null : ps.sameVoteCount / ps.bothVoteCount,
      coTeamPassedRate:
        ps.coTeamCount === 0 ? null : ps.coTeamPassedCount / ps.coTeamCount,
      coTeamByRound: ps.coTeamByRound,
    });
  }

  const sortedByRate = [...enriched].sort((a, b) => b.coTeamRate - a.coTeamRate);
  const sortedByCount = [...enriched].sort((a, b) => b.coTeam - a.coTeam);

  // Distribution: co-team rate buckets among eligible pairs
  const rateBuckets = [
    { min: 0, max: 0.05, label: '0-5%' },
    { min: 0.05, max: 0.10, label: '5-10%' },
    { min: 0.10, max: 0.20, label: '10-20%' },
    { min: 0.20, max: 0.30, label: '20-30%' },
    { min: 0.30, max: 0.50, label: '30-50%' },
    { min: 0.50, max: 0.70, label: '50-70%' },
    { min: 0.70, max: 1.01, label: '70%+' },
  ];
  const rateBucketStats = rateBuckets.map((b) => {
    const matched = enriched.filter(
      (p) => p.coTeamRate >= b.min && p.coTeamRate < b.max,
    );
    let voteCount = 0;
    let voteSame = 0;
    for (const m of matched) {
      voteCount += m.bothVote;
      voteSame += m.sameVote;
    }
    return {
      ...b,
      count: matched.length,
      avgCoTeam:
        matched.length === 0
          ? 0
          : matched.reduce((s, p) => s + p.coTeam, 0) / matched.length,
      avgSameVoteRate: voteCount === 0 ? null : voteSame / voteCount,
    };
  });

  // Vote correlation overall
  let totalBothVote = 0;
  let totalSameVote = 0;
  for (const p of enriched) {
    totalBothVote += p.bothVote;
    totalSameVote += p.sameVote;
  }
  const overallSameVoteRate =
    totalBothVote === 0 ? null : totalSameVote / totalBothVote;

  // Baseline: pairs with co-team < MIN_CO_TEAM (loose acquaintances)
  let lowCoBoth = 0;
  let lowCoSame = 0;
  for (const [, ps] of pairMap) {
    if (ps.coTeamCount >= MIN_CO_TEAM) continue;
    lowCoBoth += ps.bothVoteCount;
    lowCoSame += ps.sameVoteCount;
  }
  const baselineSameVoteRate = lowCoBoth === 0 ? null : lowCoSame / lowCoBoth;

  // High-co-team cluster: pairs with co-team ≥ 50
  const highCoCluster = enriched.filter((p) => p.coTeam >= 50);
  let hcBoth = 0;
  let hcSame = 0;
  for (const p of highCoCluster) {
    hcBoth += p.bothVote;
    hcSame += p.sameVote;
  }
  const highClusterSameVoteRate = hcBoth === 0 ? null : hcSame / hcBoth;

  // ---- Compose markdown ----
  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 93');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm');
  lines.push('edward_directive: real_games_features_analysis_pivot');
  lines.push('feature: player_pair_co_team_social_trust_prior');
  lines.push('data_source: firestore_games_v2');
  lines.push(
    `script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_player_pairs_loop93.ts`,
  );
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_distinct_players: ${playerStats.size}`);
  lines.push(`total_distinct_pairs: ${totalPairs}`);
  lines.push(`pairs_with_at_least_one_co_team: ${pairsWithAtLeastOne}`);
  lines.push(`pairs_with_co_team_ge_${MIN_CO_TEAM}: ${pairsAtLeastTen}`);
  lines.push(`min_player_games_filter: ${MIN_GAMES_PLAYER}`);
  lines.push(`min_co_team_filter: ${MIN_CO_TEAM}`);
  lines.push(`eligible_pairs: ${enriched.length}`);
  lines.push(`games_no_missions: ${gamesNoMissions}`);
  lines.push(`total_same_game_pair_contributions: ${totalSameGameContributions}`);
  lines.push(`total_co_team_pair_contributions: ${totalCoTeamContributions}`);
  lines.push('session: hineko subagent loop 93');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #8 — 真人 player pair 隊友共現分析 (loop 93)');
  lines.push('');

  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward「每 loop 深入分析 2147 場真實玩家牌譜，抽取可用 features 做得如何」+');
  lines.push('「廢話嗎」糾正副 session 偏題到 self-play.');
  lines.push('');
  lines.push('**對齊 Loop 86-92**：read-only Firestore；不動 production；不跑 self-play.');
  lines.push('');
  lines.push('**本 loop pivot**：每場 game 上有 player pair 同隊 (R1-R5 mission team) 紀錄.');
  lines.push('找頻繁同隊的 pair = 朋友 / 熟人 / 同社群. AI 可作 social trust prior —');
  lines.push('pair 互投 vote 可能 strategic correlated, 不是 random.');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push('- Firestore `games_v2` collection');
  lines.push(`- Total real games (\`!hasAI && !casual\`): **${realGames.length}**`);
  lines.push(`- Total distinct player_ids observed: **${playerStats.size}**`);
  lines.push(`- Total distinct pairs (any same-game co-occurrence): **${totalPairs}**`);
  lines.push(`- Pairs with co-team count ≥ 1: **${pairsWithAtLeastOne}**`);
  lines.push(`- Pairs with co-team count ≥ ${MIN_CO_TEAM}: **${pairsAtLeastTen}**`);
  lines.push(`- Co-team team aggregation: only counted on \`mission.passed === true\` (proposal that became actual quest team).`);
  lines.push('');
  lines.push(`**Eligibility filter**: both players have ≥ ${MIN_GAMES_PLAYER} games AND co-team ≥ ${MIN_CO_TEAM} → **${enriched.length}** pairs`);
  lines.push('');

  lines.push('## 2. Co-team count distribution（all pairs with ≥1 same-game）');
  lines.push('');
  lines.push('| Co-team 區間 | Pairs | % of pairs (any co-team) |');
  lines.push('|---|---|---|');
  for (const b of coTeamBucketStats) {
    const pct =
      pairsWithAtLeastOne === 0 ? 0 : (b.count / pairsWithAtLeastOne) * 100;
    lines.push(`| ${b.label} | ${b.count} | ${pct.toFixed(2)}% |`);
  }
  lines.push('');

  lines.push(`## 3. Co-team rate distribution (eligible cohort, both N ≥ ${MIN_GAMES_PLAYER}, co-team ≥ ${MIN_CO_TEAM})`);
  lines.push('');
  lines.push('Rate = co-team / max(games_a, games_b) — 越高代表 pair 在共同活躍期內幾乎場場同隊.');
  lines.push('');
  lines.push('| Co-team rate 區間 | Pairs | Avg co-team | Avg same-vote rate (when both vote) |');
  lines.push('|---|---|---|---|');
  for (const b of rateBucketStats) {
    const avgCT = b.avgCoTeam.toFixed(1);
    const avgSV =
      b.avgSameVoteRate === null
        ? '-'
        : `${(b.avgSameVoteRate * 100).toFixed(2)}%`;
    lines.push(`| ${b.label} | ${b.count} | ${avgCT} | ${avgSV} |`);
  }
  lines.push('');

  lines.push(`## 4. Top ${TOP_N} pairs by co-team rate (≥${MIN_CO_TEAM} co-team)`);
  lines.push('');
  lines.push('| Rank | Player A | Player B | Games A | Games B | Co-team | Same-game | Co-team rate | Both-vote N | Same-vote% | Co-team pass% | R1/R2/R3/R4/R5 |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (let i = 0; i < Math.min(TOP_N, sortedByRate.length); i++) {
    const p = sortedByRate[i];
    const sv =
      p.sameVoteRate === null ? '-' : `${(p.sameVoteRate * 100).toFixed(2)}%`;
    const passPct =
      p.coTeamPassedRate === null
        ? '-'
        : `${(p.coTeamPassedRate * 100).toFixed(1)}%`;
    const rounds = `${p.coTeamByRound[1] ?? 0}/${p.coTeamByRound[2] ?? 0}/${p.coTeamByRound[3] ?? 0}/${p.coTeamByRound[4] ?? 0}/${p.coTeamByRound[5] ?? 0}`;
    lines.push(
      `| ${i + 1} | \`${shortId(p.a)}\` | \`${shortId(p.b)}\` | ${p.aGames} | ${p.bGames} | ${p.coTeam} | ${p.sameGame} | ${(p.coTeamRate * 100).toFixed(2)}% | ${p.bothVote} | ${sv} | ${passPct} | ${rounds} |`,
    );
  }
  lines.push('');

  lines.push(`## 5. Top ${TOP_N} pairs by raw co-team count (≥${MIN_CO_TEAM} co-team)`);
  lines.push('');
  lines.push('| Rank | Player A | Player B | Games A | Games B | Co-team | Same-game | Co-team rate | Both-vote N | Same-vote% |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  for (let i = 0; i < Math.min(TOP_N, sortedByCount.length); i++) {
    const p = sortedByCount[i];
    const sv =
      p.sameVoteRate === null ? '-' : `${(p.sameVoteRate * 100).toFixed(2)}%`;
    lines.push(
      `| ${i + 1} | \`${shortId(p.a)}\` | \`${shortId(p.b)}\` | ${p.aGames} | ${p.bGames} | ${p.coTeam} | ${p.sameGame} | ${(p.coTeamRate * 100).toFixed(2)}% | ${p.bothVote} | ${sv} |`,
    );
  }
  lines.push('');

  lines.push('## 6. Vote correlation summary (co-team vote alignment)');
  lines.push('');
  lines.push('When two players are on the same questing team and both cast valid votes on the team proposal, do they vote the same direction?');
  lines.push('');
  const fmtRate = (x: number | null) =>
    x === null ? '-' : `${(x * 100).toFixed(2)}%`;
  lines.push('| Cohort | Both-vote events | Same-vote events | Same-vote rate |');
  lines.push('|---|---|---|---|');
  lines.push(
    `| Eligible pairs (co-team ≥ ${MIN_CO_TEAM}) | ${totalBothVote} | ${totalSameVote} | ${fmtRate(overallSameVoteRate)} |`,
  );
  lines.push(
    `| High-co-team cluster (co-team ≥ 50) | ${hcBoth} | ${hcSame} | ${fmtRate(highClusterSameVoteRate)} |`,
  );
  lines.push(
    `| Loose pairs (co-team < ${MIN_CO_TEAM}) | ${lowCoBoth} | ${lowCoSame} | ${fmtRate(baselineSameVoteRate)} |`,
  );
  lines.push('');
  lines.push(
    '**Reading**: 同隊投票時，兩人 vote 同方向是 baseline ~90%+（因為團隊 propose 後通常 approve 過關，少數人 reject）.',
  );
  lines.push(
    '若 high-cluster pairs 的 same-vote rate 顯著高於 baseline，代表頻繁同隊 pair 在 vote 時更同步（朋友協同 strategic vote）.',
  );
  lines.push(
    '若無顯著差異，代表 vote 的 strategic correlation 不從 social cluster 來，而是 mission-pass 的客觀理性.',
  );
  lines.push('');

  lines.push('## 7. Strong cluster identification');
  lines.push('');
  lines.push('Strong cluster = 多個 pair 之間互相高 co-team rate → 同社群 / 朋友圈.');
  lines.push('我們做 connected-components 分析：以 co-team rate ≥ 30% 為邊；找出 cluster 群組.');
  lines.push('');
  // Build adjacency from rate >= 0.30
  const adj = new Map<string, Set<string>>();
  const RATE_THRESHOLD = 0.30;
  for (const p of enriched) {
    if (p.coTeamRate < RATE_THRESHOLD) continue;
    if (!adj.has(p.a)) adj.set(p.a, new Set());
    if (!adj.has(p.b)) adj.set(p.b, new Set());
    adj.get(p.a)!.add(p.b);
    adj.get(p.b)!.add(p.a);
  }
  // BFS to find components
  const visited = new Set<string>();
  const components: string[][] = [];
  for (const node of adj.keys()) {
    if (visited.has(node)) continue;
    const stack = [node];
    const comp: string[] = [];
    while (stack.length > 0) {
      const x = stack.pop()!;
      if (visited.has(x)) continue;
      visited.add(x);
      comp.push(x);
      for (const nb of adj.get(x) ?? []) {
        if (!visited.has(nb)) stack.push(nb);
      }
    }
    if (comp.length >= 2) components.push(comp);
  }
  components.sort((a, b) => b.length - a.length);

  lines.push(
    `Total clusters (≥2 nodes, edge = co-team rate ≥ ${(RATE_THRESHOLD * 100).toFixed(0)}%): **${components.length}**`,
  );
  lines.push('');
  lines.push('| Cluster # | Size | Member sample (up to 8) |');
  lines.push('|---|---|---|');
  for (let i = 0; i < Math.min(15, components.length); i++) {
    const c = components[i];
    const sample = c
      .slice(0, 8)
      .map((p) => `\`${shortId(p)}\``)
      .join(', ');
    lines.push(`| ${i + 1} | ${c.length} | ${sample}${c.length > 8 ? ', …' : ''} |`);
  }
  lines.push('');

  lines.push('## 8. AI Prior 應用建議');
  lines.push('');
  lines.push(
    '1. **Social trust prior**: 兩 player 同 cluster (co-team rate > 30%) → AI 推測為朋友 / 同社群,',
  );
  lines.push(
    '   兩人 vote 一致時權重 ÷ 1.3（社群協同非獨立信號），vote 不一致權重 × 1.3（朋友 split 是強信號）.',
  );
  lines.push('');
  lines.push(
    '2. **Strategic vote correlation**: 若 high-co-team cluster 的 same-vote rate 顯著高於 baseline,',
  );
  lines.push(
    '   AI 在解讀「friend-pair 都 reject」時應視為「事先協調的策略性反對」(高權重 evil 信號 / 高權重情報),',
  );
  lines.push('   而非各自獨立判斷.',
  );
  lines.push('');
  lines.push(
    '3. **Cross-game memory**: AI 可在 long-form session 中記住「player X 與 player Y 共玩多場」,',
  );
  lines.push('   提升解讀 X 對 Y vote/claim 的 belief stability.',
  );
  lines.push('');
  lines.push(
    '4. **Cold-start fallback**: 新 pair (co-team < 5) 用 global priors，不啟用 social weighting.',
  );
  lines.push('');
  lines.push(
    '5. **Cluster-conditional team-build prior**: leader 提 team 時，若選擇 high-co-team partner,',
  );
  lines.push(
    '   AI 應視為「習慣性組隊」而非「策略性信任」(降低從 team 組成推 leader role 的權重).',
  );
  lines.push('');

  lines.push('## 9. 限制 / 後續');
  lines.push('');
  lines.push('- 本 loop 只看 `mission.passed === true` 的 quest team（實際出 quest 那組）;');
  lines.push('  rejected proposals 不計入 co-team — 因為 propose-but-rejected 不代表「同隊執行任務」.');
  lines.push(`- co-team rate 用 max(games_a, games_b) 為分母，避免低 N player 與高 N player pair 出現分母失真.`);
  lines.push('- vote correlation 可能被 mission outcome bias (大家想過關都 approve) 拉高 baseline.');
  lines.push('  進一步分析可拆 by-vote-direction 或 controlling for 任務難度.');
  lines.push('- 沒切 camp（同陣營 vs 對立陣營 pair 的 vote correlation 不同）— 後續 loop 可加 camp-conditional.');
  lines.push('');

  lines.push('## 10. Files / Outputs');
  lines.push('');
  lines.push(`- Markdown report: \`${OUTPUT_PATH}\``);
  lines.push(
    `- Script: \`/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_player_pairs_loop93.ts\``,
  );
  lines.push(`- Generated: ${runTs} +08`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'), 'utf-8');

  // Console summary (for hineko subagent return)
  console.log('=== Loop 93 player pair co-team analysis ===');
  console.log(`Real games: ${realGames.length}`);
  console.log(`Distinct players: ${playerStats.size}`);
  console.log(`Total pairs: ${totalPairs}`);
  console.log(`Pairs with co-team ≥ ${MIN_CO_TEAM}: ${pairsAtLeastTen}`);
  console.log(`Eligible pairs (both N ≥ ${MIN_GAMES_PLAYER} & co-team ≥ ${MIN_CO_TEAM}): ${enriched.length}`);
  console.log('');
  console.log('Top 5 by co-team rate:');
  for (let i = 0; i < Math.min(5, sortedByRate.length); i++) {
    const p = sortedByRate[i];
    console.log(
      `  ${i + 1}. ${shortId(p.a)} ↔ ${shortId(p.b)}  co-team=${p.coTeam} rate=${(p.coTeamRate * 100).toFixed(2)}% same-vote=${p.sameVoteRate === null ? '-' : `${(p.sameVoteRate * 100).toFixed(1)}%`}`,
    );
  }
  console.log('');
  console.log('Co-team rate distribution:');
  for (const b of rateBucketStats) {
    console.log(`  ${b.label}: ${b.count} pairs (avg co-team ${b.avgCoTeam.toFixed(1)})`);
  }
  console.log('');
  console.log(
    `Vote correlation — eligible: ${fmtRate(overallSameVoteRate)} (n=${totalBothVote})`,
  );
  console.log(
    `Vote correlation — high cluster (co-team≥50): ${fmtRate(highClusterSameVoteRate)} (n=${hcBoth})`,
  );
  console.log(
    `Vote correlation — loose (co-team<${MIN_CO_TEAM}): ${fmtRate(baselineSameVoteRate)} (n=${lowCoBoth})`,
  );
  console.log('');
  console.log(`Output: ${OUTPUT_PATH}`);
}

// helper: find seat for a pid in a game
function findSeatForPid(g: GameRecordV2, pid: string): number | null {
  for (let s = 1; s <= 10; s++) {
    if (g.playerSeats[s - 1] === pid) return s;
  }
  return null;
}

main().catch((err: unknown) => {
  console.error('Loop 93 analysis failed:', err);
  process.exit(1);
});
