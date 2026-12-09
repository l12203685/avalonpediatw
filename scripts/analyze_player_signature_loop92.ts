/**
 * Loop 92 — Real-games per-player signature analysis.
 *
 * Edward directive: 真實玩家 2147 場深入 features，每 loop 抽取 AI 可用 features.
 * 本 loop 抽 player_id × multi-feature signatures — 高手 vs 新手 differentiation,
 * AI 可作 player-skill weighted prior (高手 vote/claim 信號權重大).
 *
 * Per player metrics:
 *   1. Total games played
 *   2. Winrate (overall, per faction blue/red)
 *   3. Vote anomaly rate (vote diverged from camp consensus on missions with non-null votes)
 *   4. Lake holder accuracy (declaration matches actual when player held lake)
 *   5. Mission participation (leader times / on-team times)
 *   6. Role sample distribution (per role count)
 *
 * Filter: N >= 10 games (meaningful sample).
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_player_signature_loop92.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
  CampV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_player_signature_loop92.md`;

const MIN_GAMES_FILTER = 10;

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
  // sample form for displayName lookup later
  sampleSheetsName?: string;

  totalGames: number;

  // win counts
  totalWins: number;

  // by faction
  bluerGames: number;
  bluerWins: number;
  redGames: number;
  redWins: number;
  unknownCampGames: number;

  // role distribution
  roleCounts: Record<RoleLabel, number>;

  // voting anomalies — over missions with non-null votes
  voteCastCount: number;            // total votes cast (excluding null vote arrays)
  voteAnomalyCount: number;         // votes that diverged from majority of own camp on that mission
  voteApproveCount: number;
  voteRejectCount: number;

  // by-faction anomaly split
  voteCastBlue: number;
  voteAnomalyBlue: number;          // 內白 (blue voted against blue consensus)
  voteCastRed: number;
  voteAnomalyRed: number;           // 外紅 (red voted against red consensus)

  // lake holder
  lakeHeldCount: number;
  lakeHeldTruthful: number;
  lakeHeldByFactionBlue: number;
  lakeHeldTruthfulBlue: number;
  lakeHeldByFactionRed: number;
  lakeHeldTruthfulRed: number;

  // mission participation
  leaderCount: number;              // times being leader of any proposal
  onTeamCount: number;              // times being on a passed quest team
  onTeamRoundsByR: Record<number, number>; // per round 1..5 on-team count
}

function emptyRoleCounts(): Record<RoleLabel, number> {
  return {
    merlin: 0,
    percival: 0,
    loyal: 0,
    assassin: 0,
    morgana: 0,
    mordred: 0,
    oberon: 0,
    unknown: 0,
  };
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
    roleCounts: emptyRoleCounts(),
    voteCastCount: 0,
    voteAnomalyCount: 0,
    voteApproveCount: 0,
    voteRejectCount: 0,
    voteCastBlue: 0,
    voteAnomalyBlue: 0,
    voteCastRed: 0,
    voteAnomalyRed: 0,
    lakeHeldCount: 0,
    lakeHeldTruthful: 0,
    lakeHeldByFactionBlue: 0,
    lakeHeldTruthfulBlue: 0,
    lakeHeldByFactionRed: 0,
    lakeHeldTruthfulRed: 0,
    leaderCount: 0,
    onTeamCount: 0,
    onTeamRoundsByR: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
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

/**
 * Determine role label for a given seat (1..10).
 * Returns 'unknown' if the seat has special role conflict / not in roles map / loyal-pool ambiguous.
 *
 * For our analysis we DO accept "loyal" when special seats are exhausted and remaining pool is all loyal —
 * else we mark unknown.
 */
function deriveRoleLabel(seat: number, roles: RolesV2, playerCount: number): RoleLabel {
  if (roles.merlin === seat) return 'merlin';
  if (roles.percival === seat) return 'percival';
  if (roles.assassin === seat) return 'assassin';
  if (roles.morgana === seat) return 'morgana';
  if (roles.mordred === seat) return 'mordred';
  if (roles.oberon === seat) return 'oberon';

  // Not a special seat — derive based on AVALON_CONFIG counts.
  // Player counts: 5/6/7/8/9/10 with known good/evil splits.
  // 5: 3g/2e, 6: 4g/2e, 7: 4g/3e, 8: 5g/3e, 9: 6g/3e, 10: 6g/4e
  const splits: Record<number, { good: number; evil: number; specials: { merlin: 1; percival: 1; assassin: 1; morgana: 1; mordred?: 1; oberon?: 1 } }> = {
    5: { good: 3, evil: 2, specials: { merlin: 1, percival: 1, assassin: 1, morgana: 1 } },
    6: { good: 4, evil: 2, specials: { merlin: 1, percival: 1, assassin: 1, morgana: 1 } },
    7: { good: 4, evil: 3, specials: { merlin: 1, percival: 1, assassin: 1, morgana: 1, oberon: 1 } },
    8: { good: 5, evil: 3, specials: { merlin: 1, percival: 1, assassin: 1, morgana: 1, mordred: 1 } },
    9: { good: 6, evil: 3, specials: { merlin: 1, percival: 1, assassin: 1, morgana: 1, mordred: 1 } },
    10: { good: 6, evil: 4, specials: { merlin: 1, percival: 1, assassin: 1, morgana: 1, mordred: 1, oberon: 1 } },
  };

  const conf = splits[playerCount];
  if (!conf) return 'unknown';

  // Count assigned roles in `roles` map
  const haveMerlin = roles.merlin !== undefined;
  const havePercival = roles.percival !== undefined;
  const haveAssassin = roles.assassin !== undefined;
  const haveMorgana = roles.morgana !== undefined;
  const haveMordred = roles.mordred !== undefined;
  const haveOberon = roles.oberon !== undefined;

  // What special evil roles exist for this player count?
  // 5/6 evil = assassin + morgana (no mordred/oberon)
  // 7 evil = assassin + morgana + oberon
  // 8/9 evil = assassin + morgana + mordred
  // 10 evil = assassin + morgana + mordred + oberon
  // If all "expected" specials are assigned, then the remaining unassigned non-special seats are all loyal.

  let expectedSpecials = 0;
  let assignedSpecials = 0;

  // good specials (merlin + percival expected)
  if (haveMerlin) assignedSpecials++;
  if (havePercival) assignedSpecials++;
  expectedSpecials += 2;

  // evil specials by count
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

  // If all expected specials are assigned, remaining must be loyal (good).
  if (assignedSpecials === expectedSpecials) {
    return 'loyal';
  }

  // Otherwise we cannot determine without more info.
  return 'unknown';
}

function campOf(role: RoleLabel): CampV2 | null {
  if (BLUE_ROLES.has(role)) return 'good';
  if (RED_ROLES.has(role)) return 'evil';
  return null;
}

interface PlayerCount {
  count: number;
}

function getPlayerCount(playerSeats: readonly string[]): number {
  let c = 0;
  for (const s of playerSeats) {
    if (s !== '') c++;
  }
  return c;
}

async function main() {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const playerMap = new Map<string, PlayerStats>();

  let gamesNoQuestData = 0;
  let totalSeatsObserved = 0;
  let totalUnknownCamps = 0;

  for (const g of realGames) {
    const roles = g.finalResult.roles;
    const playerCount = getPlayerCount(g.playerSeats);
    const winnerCamp = g.finalResult.winnerCamp;

    // Pre-derive each seat's role/camp for this game.
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null); // index 1..10
    const seatCamp: (CampV2 | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const role = deriveRoleLabel(seat, roles, playerCount);
      seatRole[seat] = role;
      seatCamp[seat] = campOf(role);
    }

    // For each seat — register stats
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      totalSeatsObserved++;

      let stats = playerMap.get(pid);
      if (!stats) {
        stats = newStats(pid);
        if (pid.startsWith('sheets:')) {
          stats.sampleSheetsName = pid.substring('sheets:'.length);
        }
        playerMap.set(pid, stats);
      }
      stats.totalGames++;

      const role = seatRole[seat] ?? 'unknown';
      stats.roleCounts[role]++;
      const camp = seatCamp[seat];
      if (camp === 'good') {
        stats.bluerGames++;
        if (winnerCamp === 'good') stats.bluerWins++;
      } else if (camp === 'evil') {
        stats.redGames++;
        if (winnerCamp === 'evil') stats.redWins++;
      } else {
        stats.unknownCampGames++;
        totalUnknownCamps++;
      }
      if (camp !== null && winnerCamp === camp) stats.totalWins++;
    }

    // Mission iteration
    if (!g.missions || g.missions.length === 0) {
      gamesNoQuestData++;
      continue;
    }

    for (const m of g.missions) {
      // Leader credit
      const leaderSeat = m.leaderSeat;
      if (leaderSeat >= 1 && leaderSeat <= 10) {
        const pid = g.playerSeats[leaderSeat - 1];
        if (pid) {
          const ls = playerMap.get(pid);
          if (ls) ls.leaderCount++;
        }
      }

      // Voting anomaly: only when votes is non-null
      if (m.votes !== null && m.votes !== undefined) {
        // Compute camp consensus: majority approve/reject within each camp.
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
          if (v === 'approve') ps.voteApproveCount++;
          else ps.voteRejectCount++;

          const camp = seatCamp[seat];
          if (camp === 'good') {
            ps.voteCastBlue++;
            if (blueConsensus !== null && v !== blueConsensus) {
              ps.voteAnomalyBlue++;
              ps.voteAnomalyCount++;
            }
          } else if (camp === 'evil') {
            ps.voteCastRed++;
            if (redConsensus !== null && v !== redConsensus) {
              ps.voteAnomalyRed++;
              ps.voteAnomalyCount++;
            }
          }
          // unknown camp: don't count as anomaly (no consensus reference)
        }
      }

      // Team participation (only on passed missions — the actual quest team)
      if (m.passed) {
        for (const teamSeat of m.teamSeats) {
          const pid = g.playerSeats[teamSeat - 1];
          if (!pid) continue;
          const ps = playerMap.get(pid);
          if (!ps) continue;
          ps.onTeamCount++;
          ps.onTeamRoundsByR[m.round] = (ps.onTeamRoundsByR[m.round] ?? 0) + 1;
        }
      }
    }

    // Lake chain
    if (g.ladyChain && g.ladyChain.length > 0) {
      for (const link of g.ladyChain) {
        const holderSeat = link.holderSeat;
        if (holderSeat < 1 || holderSeat > 10) continue;
        const pid = g.playerSeats[holderSeat - 1];
        if (!pid) continue;
        const ps = playerMap.get(pid);
        if (!ps) continue;
        ps.lakeHeldCount++;
        if (link.truthful) ps.lakeHeldTruthful++;
        const holderCamp = seatCamp[holderSeat];
        if (holderCamp === 'good') {
          ps.lakeHeldByFactionBlue++;
          if (link.truthful) ps.lakeHeldTruthfulBlue++;
        } else if (holderCamp === 'evil') {
          ps.lakeHeldByFactionRed++;
          if (link.truthful) ps.lakeHeldTruthfulRed++;
        }
      }
    }
  }

  const t1 = Date.now();
  const durationSec = ((t1 - t0) / 1000).toFixed(1);
  const runTs = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })
    .replace(' ', ' ');

  // Filter players with N >= MIN_GAMES_FILTER
  const allPlayers = [...playerMap.values()];
  const eligible = allPlayers.filter((p) => p.totalGames >= MIN_GAMES_FILTER);

  // Sort by totalGames desc for top sample listing
  const sortedByGames = [...eligible].sort((a, b) => b.totalGames - a.totalGames);
  const sortedByWinrate = [...eligible].sort((a, b) => {
    const aw = a.totalGames === 0 ? 0 : a.totalWins / a.totalGames;
    const bw = b.totalGames === 0 ? 0 : b.totalWins / b.totalGames;
    return bw - aw;
  });

  // Tier separation: top 25%, mid 50%, bottom 25% by composite signal score.
  // Score: weighted combo of (winrate - 0.5) — rewards skill, penalizes noise.
  // Ties broken by N (more games = more reliable).
  const composite = (p: PlayerStats): number => {
    const wr = p.totalGames === 0 ? 0 : p.totalWins / p.totalGames;
    const anomaly = p.voteCastCount === 0 ? 0 : p.voteAnomalyCount / p.voteCastCount;
    // Higher = better. Anomaly reduces score; winrate increases.
    return wr - anomaly * 0.5 + Math.log10(p.totalGames) * 0.05;
  };
  const sortedByComposite = [...eligible].sort((a, b) => composite(b) - composite(a));

  const tierSize = Math.max(1, Math.floor(sortedByComposite.length / 4));
  const topTier = sortedByComposite.slice(0, tierSize);
  const bottomTier = sortedByComposite.slice(-tierSize);
  const midTier = sortedByComposite.slice(tierSize, sortedByComposite.length - tierSize);

  const tierAvg = (tier: PlayerStats[]) => {
    if (tier.length === 0) return null;
    let games = 0;
    let wins = 0;
    let cast = 0;
    let anomaly = 0;
    let castB = 0;
    let anomB = 0;
    let castR = 0;
    let anomR = 0;
    let lake = 0;
    let lakeTrue = 0;
    let bluerG = 0;
    let bluerW = 0;
    let redG = 0;
    let redW = 0;
    let leader = 0;
    let onTeam = 0;
    for (const p of tier) {
      games += p.totalGames;
      wins += p.totalWins;
      cast += p.voteCastCount;
      anomaly += p.voteAnomalyCount;
      castB += p.voteCastBlue;
      anomB += p.voteAnomalyBlue;
      castR += p.voteCastRed;
      anomR += p.voteAnomalyRed;
      lake += p.lakeHeldCount;
      lakeTrue += p.lakeHeldTruthful;
      bluerG += p.bluerGames;
      bluerW += p.bluerWins;
      redG += p.redGames;
      redW += p.redWins;
      leader += p.leaderCount;
      onTeam += p.onTeamCount;
    }
    return {
      players: tier.length,
      games,
      wins,
      winrate: games === 0 ? 0 : wins / games,
      cast,
      anomaly,
      anomalyRate: cast === 0 ? 0 : anomaly / cast,
      anomalyBlueRate: castB === 0 ? 0 : anomB / castB,
      anomalyRedRate: castR === 0 ? 0 : anomR / castR,
      lake,
      lakeTrue,
      lakeAccuracy: lake === 0 ? 0 : lakeTrue / lake,
      blueWinrate: bluerG === 0 ? 0 : bluerW / bluerG,
      redWinrate: redG === 0 ? 0 : redW / redG,
      leaderRate: games === 0 ? 0 : leader / games,
      onTeamRate: games === 0 ? 0 : onTeam / games,
    };
  };

  const topAvg = tierAvg(topTier);
  const midAvg = tierAvg(midTier);
  const botAvg = tierAvg(bottomTier);

  // ---- Compose markdown ----
  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 92');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm');
  lines.push('edward_directive: real_games_features_analysis_pivot');
  lines.push('feature: per_player_signature_skill_tier_separation');
  lines.push('data_source: firestore_games_v2');
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_player_signature_loop92.ts`);
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_distinct_players: ${playerMap.size}`);
  lines.push(`total_seats_observed: ${totalSeatsObserved}`);
  lines.push(`total_unknown_camp_seats: ${totalUnknownCamps}`);
  lines.push(`min_games_filter: ${MIN_GAMES_FILTER}`);
  lines.push(`eligible_players_n_ge_${MIN_GAMES_FILTER}: ${eligible.length}`);
  lines.push('session: hineko subagent loop 92');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #7 — 真人 player signature 分析 (loop 92)');
  lines.push('');

  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward「每 loop 深入分析 2147 場真實玩家牌譜，抽取可用 features 做得如何」+');
  lines.push('「廢話嗎」糾正副 session 偏題到 self-play.');
  lines.push('');
  lines.push('**對齊 Loop 86-91**：read-only Firestore；不動 production；不跑 self-play.');
  lines.push('');
  lines.push('**本 loop pivot**：每 player_id 累積多場 metrics — winrate / vote anomaly / lake accuracy /');
  lines.push('mission 參與 / role distribution. 找 high-skill vs casual separators，AI 可作 player-skill');
  lines.push('weighted prior（高手 vote/claim 信號權重大，新手權重小）.');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push('- Firestore `games_v2` collection');
  lines.push(`- Total real games (\`!hasAI && !casual\`): **${realGames.length}**`);
  lines.push(`- Total distinct player_ids observed: **${playerMap.size}**`);
  lines.push(`- Total seats observed (player-game pairs): **${totalSeatsObserved}**`);
  lines.push(`- Unknown-camp seat instances: ${totalUnknownCamps} (camp not derivable due to incomplete role map)`);
  lines.push(`- Games without quest data: ${gamesNoQuestData}`);
  lines.push('');
  lines.push(`**Eligibility filter (N ≥ ${MIN_GAMES_FILTER} games)**: **${eligible.length}** players`);
  lines.push('');

  lines.push('## 2. Player ID 分布總覽（all players, including N<filter）');
  lines.push('');
  // games count distribution buckets
  const buckets = [
    { min: 1, max: 1, label: '1 game' },
    { min: 2, max: 4, label: '2-4 games' },
    { min: 5, max: 9, label: '5-9 games' },
    { min: 10, max: 19, label: '10-19 games' },
    { min: 20, max: 49, label: '20-49 games' },
    { min: 50, max: 99, label: '50-99 games' },
    { min: 100, max: 9999, label: '100+ games' },
  ];
  lines.push('| Games-played 區間 | Players | % of all players |');
  lines.push('|---|---|---|');
  for (const b of buckets) {
    const n = allPlayers.filter((p) => p.totalGames >= b.min && p.totalGames <= b.max).length;
    const pct = playerMap.size === 0 ? 0 : (n / playerMap.size) * 100;
    lines.push(`| ${b.label} | ${n} | ${pct.toFixed(2)}% |`);
  }
  lines.push('');

  lines.push('## 3. Tier 對比（top 25% / mid 50% / bottom 25% by composite score）');
  lines.push('');
  lines.push('**Composite score formula**: `winrate − anomaly_rate × 0.5 + log10(games) × 0.05`');
  lines.push('— 高 winrate + 低 anomaly + 多 games (穩定) = 好玩家.');
  lines.push('');
  lines.push('| Tier | Players | 累計場數 | Avg winrate | Avg vote anomaly | Avg blue anomaly (內白) | Avg red anomaly (外白/外紅) | Avg lake accuracy | Avg blue winrate | Avg red winrate | Leader/game | OnTeam/game |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  const fmtPct = (x: number | null | undefined) =>
    x === null || x === undefined ? '-' : `${(x * 100).toFixed(2)}%`;
  const fmtNum = (x: number | null | undefined, d = 2) =>
    x === null || x === undefined ? '-' : x.toFixed(d);
  for (const [name, agg] of [
    ['Top 25%', topAvg],
    ['Mid 50%', midAvg],
    ['Bottom 25%', botAvg],
  ] as const) {
    if (!agg) {
      lines.push(`| ${name} | 0 | - | - | - | - | - | - | - | - | - | - |`);
      continue;
    }
    lines.push(
      `| ${name} | ${agg.players} | ${agg.games} | ${fmtPct(agg.winrate)} | ${fmtPct(agg.anomalyRate)} | ${fmtPct(agg.anomalyBlueRate)} | ${fmtPct(agg.anomalyRedRate)} | ${fmtPct(agg.lakeAccuracy)} | ${fmtPct(agg.blueWinrate)} | ${fmtPct(agg.redWinrate)} | ${fmtNum(agg.leaderRate)} | ${fmtNum(agg.onTeamRate)} |`,
    );
  }
  lines.push('');

  lines.push('### Tier diff (Top vs Bottom)');
  lines.push('');
  if (topAvg && botAvg) {
    lines.push(`- **Winrate gap**: top ${fmtPct(topAvg.winrate)} vs bottom ${fmtPct(botAvg.winrate)} → **Δ = ${((topAvg.winrate - botAvg.winrate) * 100).toFixed(2)}pp**`);
    lines.push(`- **Vote anomaly gap**: top ${fmtPct(topAvg.anomalyRate)} vs bottom ${fmtPct(botAvg.anomalyRate)} → **Δ = ${((topAvg.anomalyRate - botAvg.anomalyRate) * 100).toFixed(2)}pp**`);
    lines.push(`- **Blue anomaly gap (內白)**: top ${fmtPct(topAvg.anomalyBlueRate)} vs bottom ${fmtPct(botAvg.anomalyBlueRate)} → **Δ = ${((topAvg.anomalyBlueRate - botAvg.anomalyBlueRate) * 100).toFixed(2)}pp**`);
    lines.push(`- **Red anomaly gap**: top ${fmtPct(topAvg.anomalyRedRate)} vs bottom ${fmtPct(botAvg.anomalyRedRate)} → **Δ = ${((topAvg.anomalyRedRate - botAvg.anomalyRedRate) * 100).toFixed(2)}pp**`);
    lines.push(`- **Lake accuracy gap**: top ${fmtPct(topAvg.lakeAccuracy)} vs bottom ${fmtPct(botAvg.lakeAccuracy)} → **Δ = ${((topAvg.lakeAccuracy - botAvg.lakeAccuracy) * 100).toFixed(2)}pp**`);
    lines.push(`- **Blue winrate gap**: top ${fmtPct(topAvg.blueWinrate)} vs bottom ${fmtPct(botAvg.blueWinrate)} → **Δ = ${((topAvg.blueWinrate - botAvg.blueWinrate) * 100).toFixed(2)}pp**`);
    lines.push(`- **Red winrate gap**: top ${fmtPct(topAvg.redWinrate)} vs bottom ${fmtPct(botAvg.redWinrate)} → **Δ = ${((topAvg.redWinrate - botAvg.redWinrate) * 100).toFixed(2)}pp**`);
  }
  lines.push('');

  lines.push('## 4. Top 30 玩家 by games played (N ≥ 10 cohort)');
  lines.push('');
  lines.push('| Rank | playerId (or sheets:name) | Games | Wins | Winrate | Blue G/W (winrate) | Red G/W (winrate) | Vote cast | Anomaly% | Lake held | Lake truth% | Leader | OnTeam |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (let i = 0; i < Math.min(30, sortedByGames.length); i++) {
    const p = sortedByGames[i];
    const wr = p.totalGames === 0 ? 0 : p.totalWins / p.totalGames;
    const anom = p.voteCastCount === 0 ? 0 : p.voteAnomalyCount / p.voteCastCount;
    const lakeAcc = p.lakeHeldCount === 0 ? null : p.lakeHeldTruthful / p.lakeHeldCount;
    const blueWr = p.bluerGames === 0 ? null : p.bluerWins / p.bluerGames;
    const redWr = p.redGames === 0 ? null : p.redWins / p.redGames;
    lines.push(
      `| ${i + 1} | \`${shortId(p.playerId)}\` | ${p.totalGames} | ${p.totalWins} | ${fmtPct(wr)} | ${p.bluerGames}/${p.bluerWins} (${fmtPct(blueWr)}) | ${p.redGames}/${p.redWins} (${fmtPct(redWr)}) | ${p.voteCastCount} | ${fmtPct(anom)} | ${p.lakeHeldCount} | ${fmtPct(lakeAcc)} | ${p.leaderCount} | ${p.onTeamCount} |`,
    );
  }
  lines.push('');

  lines.push('## 5. Top 15 by winrate (N ≥ 10)');
  lines.push('');
  lines.push('| Rank | playerId | Games | Winrate | Anomaly% | Lake truth% | Roles seen |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let i = 0; i < Math.min(15, sortedByWinrate.length); i++) {
    const p = sortedByWinrate[i];
    const wr = p.totalGames === 0 ? 0 : p.totalWins / p.totalGames;
    const anom = p.voteCastCount === 0 ? 0 : p.voteAnomalyCount / p.voteCastCount;
    const lakeAcc = p.lakeHeldCount === 0 ? null : p.lakeHeldTruthful / p.lakeHeldCount;
    const rolesSeen = roleSummary(p.roleCounts);
    lines.push(
      `| ${i + 1} | \`${shortId(p.playerId)}\` | ${p.totalGames} | ${fmtPct(wr)} | ${fmtPct(anom)} | ${fmtPct(lakeAcc)} | ${rolesSeen} |`,
    );
  }
  lines.push('');

  lines.push('## 6. Bottom 15 by winrate (N ≥ 10)');
  lines.push('');
  lines.push('| Rank | playerId | Games | Winrate | Anomaly% | Lake truth% | Roles seen |');
  lines.push('|---|---|---|---|---|---|---|');
  const sortedByWinrateAsc = [...sortedByWinrate].reverse();
  for (let i = 0; i < Math.min(15, sortedByWinrateAsc.length); i++) {
    const p = sortedByWinrateAsc[i];
    const wr = p.totalGames === 0 ? 0 : p.totalWins / p.totalGames;
    const anom = p.voteCastCount === 0 ? 0 : p.voteAnomalyCount / p.voteCastCount;
    const lakeAcc = p.lakeHeldCount === 0 ? null : p.lakeHeldTruthful / p.lakeHeldCount;
    const rolesSeen = roleSummary(p.roleCounts);
    lines.push(
      `| ${i + 1} | \`${shortId(p.playerId)}\` | ${p.totalGames} | ${fmtPct(wr)} | ${fmtPct(anom)} | ${fmtPct(lakeAcc)} | ${rolesSeen} |`,
    );
  }
  lines.push('');

  lines.push('## 7. Vote anomaly distribution (eligible cohort, N ≥ 10)');
  lines.push('');
  // Histogram
  const anomBuckets = [
    { min: 0, max: 0.05, label: '0-5%' },
    { min: 0.05, max: 0.10, label: '5-10%' },
    { min: 0.10, max: 0.15, label: '10-15%' },
    { min: 0.15, max: 0.20, label: '15-20%' },
    { min: 0.20, max: 0.30, label: '20-30%' },
    { min: 0.30, max: 0.50, label: '30-50%' },
    { min: 0.50, max: 1.01, label: '50%+' },
  ];
  lines.push('| Anomaly% 區間 | Players | Avg winrate |');
  lines.push('|---|---|---|');
  for (const b of anomBuckets) {
    const matched = eligible.filter((p) => {
      const a = p.voteCastCount === 0 ? 0 : p.voteAnomalyCount / p.voteCastCount;
      return a >= b.min && a < b.max;
    });
    if (matched.length === 0) {
      lines.push(`| ${b.label} | 0 | - |`);
      continue;
    }
    const games = matched.reduce((s, p) => s + p.totalGames, 0);
    const wins = matched.reduce((s, p) => s + p.totalWins, 0);
    const wr = games === 0 ? 0 : wins / games;
    lines.push(`| ${b.label} | ${matched.length} | ${fmtPct(wr)} |`);
  }
  lines.push('');

  lines.push('## 8. Lake holder accuracy distribution (only players who held lake ≥ 3 times)');
  lines.push('');
  const lakeHolders = eligible.filter((p) => p.lakeHeldCount >= 3);
  const lakeBuckets = [
    { min: 0, max: 0.50, label: '0-50%' },
    { min: 0.50, max: 0.70, label: '50-70%' },
    { min: 0.70, max: 0.85, label: '70-85%' },
    { min: 0.85, max: 1.01, label: '85%+' },
  ];
  lines.push(`Lake holder cohort: ${lakeHolders.length} players (held lake ≥ 3 times)`);
  lines.push('');
  lines.push('| Lake truth% 區間 | Players | Avg winrate | Avg vote anomaly |');
  lines.push('|---|---|---|---|');
  for (const b of lakeBuckets) {
    const matched = lakeHolders.filter((p) => {
      const acc = p.lakeHeldCount === 0 ? 0 : p.lakeHeldTruthful / p.lakeHeldCount;
      return acc >= b.min && acc < b.max;
    });
    if (matched.length === 0) {
      lines.push(`| ${b.label} | 0 | - | - |`);
      continue;
    }
    const games = matched.reduce((s, p) => s + p.totalGames, 0);
    const wins = matched.reduce((s, p) => s + p.totalWins, 0);
    const cast = matched.reduce((s, p) => s + p.voteCastCount, 0);
    const anom = matched.reduce((s, p) => s + p.voteAnomalyCount, 0);
    const wr = games === 0 ? 0 : wins / games;
    const ar = cast === 0 ? 0 : anom / cast;
    lines.push(`| ${b.label} | ${matched.length} | ${fmtPct(wr)} | ${fmtPct(ar)} |`);
  }
  lines.push('');

  lines.push('## 9. Role exposure distribution (eligible cohort)');
  lines.push('');
  // For each role, how many players have seen it at least once / N times
  const roleStats: Record<RoleLabel, { seenAtLeast1: number; total: number }> = {
    merlin: { seenAtLeast1: 0, total: 0 },
    percival: { seenAtLeast1: 0, total: 0 },
    loyal: { seenAtLeast1: 0, total: 0 },
    assassin: { seenAtLeast1: 0, total: 0 },
    morgana: { seenAtLeast1: 0, total: 0 },
    mordred: { seenAtLeast1: 0, total: 0 },
    oberon: { seenAtLeast1: 0, total: 0 },
    unknown: { seenAtLeast1: 0, total: 0 },
  };
  for (const p of eligible) {
    for (const role of Object.keys(p.roleCounts) as RoleLabel[]) {
      roleStats[role].total += p.roleCounts[role];
      if (p.roleCounts[role] >= 1) roleStats[role].seenAtLeast1++;
    }
  }
  lines.push('| Role | Players who saw ≥1 | % of eligible | Total occurrences |');
  lines.push('|---|---|---|---|');
  for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon', 'unknown'] as RoleLabel[]) {
    const stat = roleStats[role];
    const pct = eligible.length === 0 ? 0 : (stat.seenAtLeast1 / eligible.length) * 100;
    lines.push(`| ${role} | ${stat.seenAtLeast1} | ${pct.toFixed(2)}% | ${stat.total} |`);
  }
  lines.push('');

  lines.push('## 10. AI Prior 應用建議');
  lines.push('');
  lines.push('1. **Player-skill weighted vote prior**: AI 在解讀 vote pattern 時，');
  lines.push(`   按 player_id 查 cohort percentile (top/mid/bottom). 高手 vote 異常 (>${(((topAvg?.anomalyRate ?? 0) + (botAvg?.anomalyRate ?? 0)) / 2 * 100).toFixed(1)}% threshold) 是強信號 (intentional);`);
  lines.push('   新手異常多半是 misclick / 隨意按 → 信號權重 ÷ 2.');
  lines.push('');
  lines.push('2. **Lake declaration weighted prior**: 高手持湖 truth% 高 → AI 對其 declaration 採信度高;');
  lines.push('   新手持湖 truth% 低（看第 8 節 distribution）→ 信任分數打折.');
  lines.push('');
  lines.push('3. **Cold-start fallback**: 新玩家 (N < 10) 沒 signature → AI 用 global priors (overall 53.87% blue winrate, etc.).');
  lines.push('   累積到 N ≥ 10 後切換為 individualized prior.');
  lines.push('');
  lines.push('4. **Camp-conditional winrate**: blue/red winrate gap (見第 3 節 tier diff) 是好玩家標誌 — top tier');
  lines.push('   兩邊勝率都高，bottom tier 兩邊都差. AI 可在 blueprint 階段給高手 +EV 預期, 新手 −EV.');
  lines.push('');
  lines.push('5. **MCTS rollout 加權**: 模擬時，將 player_id 的 historical vote-flip 機率 (anomaly%) 作為');
  lines.push('   該座 vote 噪聲分布的 prior. 高手 deterministic, 新手 high-variance.');
  lines.push('');
  lines.push('## 11. 對比 AI self-play player signature');
  lines.push('');
  lines.push('**No prior baseline**: AI self-play 無 player_id 個人軌跡 (每場 fresh agent). 本 loop 真人');
  lines.push('player signature 是首份 reference data, 後續 AI bot 可吸收這些 signature 做 persona 模擬');
  lines.push('(e.g. 模擬「新手玩家」persona 用於訓練 AI 對抗 noisy opponents).');
  lines.push('');

  lines.push('## 附錄 A — Eligible cohort 完整 player list (sorted by games desc)');
  lines.push('');
  lines.push('| playerId (truncated) | Games | Wins | Winrate | Blue WR | Red WR | Anomaly% | Lake N | Lake truth% | Leader | OnTeam |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const p of sortedByGames) {
    const wr = p.totalGames === 0 ? 0 : p.totalWins / p.totalGames;
    const anom = p.voteCastCount === 0 ? 0 : p.voteAnomalyCount / p.voteCastCount;
    const lakeAcc = p.lakeHeldCount === 0 ? null : p.lakeHeldTruthful / p.lakeHeldCount;
    const blueWr = p.bluerGames === 0 ? null : p.bluerWins / p.bluerGames;
    const redWr = p.redGames === 0 ? null : p.redWins / p.redGames;
    lines.push(
      `| \`${shortId(p.playerId)}\` | ${p.totalGames} | ${p.totalWins} | ${fmtPct(wr)} | ${fmtPct(blueWr)} | ${fmtPct(redWr)} | ${fmtPct(anom)} | ${p.lakeHeldCount} | ${fmtPct(lakeAcc)} | ${p.leaderCount} | ${p.onTeamCount} |`,
    );
  }
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));

  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Total real games: ${realGames.length}`);
  console.log(`Distinct players: ${playerMap.size}`);
  console.log(`Eligible (N >= ${MIN_GAMES_FILTER}): ${eligible.length}`);
  if (topAvg && botAvg) {
    console.log(`Top tier (n=${topAvg.players}): winrate ${(topAvg.winrate * 100).toFixed(2)}%, anomaly ${(topAvg.anomalyRate * 100).toFixed(2)}%, lake truth ${(topAvg.lakeAccuracy * 100).toFixed(2)}%`);
    console.log(`Bot tier (n=${botAvg.players}): winrate ${(botAvg.winrate * 100).toFixed(2)}%, anomaly ${(botAvg.anomalyRate * 100).toFixed(2)}%, lake truth ${(botAvg.lakeAccuracy * 100).toFixed(2)}%`);
  }
  console.log(`Duration: ${durationSec}s`);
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
  return null; // tie — no consensus
}

function shortId(pid: string): string {
  if (pid.startsWith('sheets:')) {
    return pid.length > 30 ? pid.slice(0, 30) + '...' : pid;
  }
  return pid.length > 16 ? pid.slice(0, 8) + '...' + pid.slice(-4) : pid;
}

function roleSummary(rc: Record<RoleLabel, number>): string {
  const parts: string[] = [];
  for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon', 'unknown'] as RoleLabel[]) {
    const c = rc[role];
    if (c > 0) parts.push(`${role}:${c}`);
  }
  return parts.join(' ');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
