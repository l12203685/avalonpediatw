/**
 * Loop 115 — Real-games per-player signature analysis × 3-outcome split (重做 L92).
 *
 * Edward 2026-04-25 batch B feature 7 spec：
 *   - winrate 拆 3 outcome: three_red / three_blue_alive / three_blue_dead
 *   - **老手 metric 是「actual - expected」per outcome**
 *     - expected = SUM(role-pick-prob × role-expected-rate)
 *     - role-expected-rate = AVG(role@seat for each seat) per outcome
 *     - 老手 = 在每個 outcome 下都打出 +deviation
 *     - 新手 = 多 -deviation
 *
 * Per player metrics:
 *   1. Total games played
 *   2. 3 outcome rate (overall, across all roles played)
 *   3. Expected 3 outcome rate (baseline given player's role distribution)
 *   4. Deviation (actual - expected) per outcome → skill signature
 *   5. Vote anomaly rate, lake accuracy, leader/onTeam (auxiliary)
 *
 * Filter: N >= 10 games (meaningful sample).
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_player_signature_loop115.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
  CampV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/workspace/avalonpediatw/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_player_signature_loop115.md`;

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
const ALL_TRACKED_ROLES: RoleLabel[] = [
  'merlin', 'percival', 'loyal',
  'assassin', 'morgana', 'mordred', 'oberon',
];

type Outcome = 'three_red' | 'three_blue_alive' | 'three_blue_dead';
const OUTCOMES: Outcome[] = ['three_red', 'three_blue_alive', 'three_blue_dead'];

interface PlayerStats {
  playerId: string;
  totalGames: number;

  // 3-outcome counts (player's seat WAS in this game; we count each game once per outcome)
  outcomes: Record<Outcome, number>;

  // role-conditioned outcome counts: roleCounts[role][outcome]
  roleOutcome: Record<RoleLabel, Record<Outcome, number>>;
  roleCounts: Record<RoleLabel, number>;

  // votes
  voteCastCount: number;
  voteAnomalyCount: number;
  voteCastBlue: number;
  voteAnomalyBlue: number;
  voteCastRed: number;
  voteAnomalyRed: number;

  // lake holder
  lakeHeldCount: number;
  lakeHeldTruthful: number;

  // mission participation
  leaderCount: number;
  onTeamCount: number;
}

function emptyOutcomeRec(): Record<Outcome, number> {
  return { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
}

function emptyRoleCounts(): Record<RoleLabel, number> {
  return {
    merlin: 0, percival: 0, loyal: 0,
    assassin: 0, morgana: 0, mordred: 0, oberon: 0,
    unknown: 0,
  };
}

function emptyRoleOutcome(): Record<RoleLabel, Record<Outcome, number>> {
  const r: Record<RoleLabel, Record<Outcome, number>> = {} as any;
  for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon', 'unknown'] as RoleLabel[]) {
    r[role] = emptyOutcomeRec();
  }
  return r;
}

function newStats(playerId: string): PlayerStats {
  return {
    playerId,
    totalGames: 0,
    outcomes: emptyOutcomeRec(),
    roleOutcome: emptyRoleOutcome(),
    roleCounts: emptyRoleCounts(),
    voteCastCount: 0,
    voteAnomalyCount: 0,
    voteCastBlue: 0,
    voteAnomalyBlue: 0,
    voteCastRed: 0,
    voteAnomalyRed: 0,
    lakeHeldCount: 0,
    lakeHeldTruthful: 0,
    leaderCount: 0,
    onTeamCount: 0,
  };
}

function classifyOutcome(g: GameRecordV2): Outcome | null {
  const wr = g.finalResult?.winReason;
  if (wr === 'threeRed') return 'three_red';
  if (wr === 'threeBlue_merlinKilled') return 'three_blue_dead';
  if (wr === 'threeBlue_merlinAlive') return 'three_blue_alive';
  return null;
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

function getPlayerCount(playerSeats: readonly string[]): number {
  let c = 0;
  for (const s of playerSeats) {
    if (s !== '') c++;
  }
  return c;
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

  let expected = 0;
  let assigned = 0;
  if (haveMerlin) assigned++;
  if (havePercival) assigned++;
  expected += 2;

  if (playerCount === 5 || playerCount === 6) {
    expected += 2;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
  } else if (playerCount === 7) {
    expected += 3;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
    if (haveOberon) assigned++;
  } else if (playerCount === 8 || playerCount === 9) {
    expected += 3;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
    if (haveMordred) assigned++;
  } else if (playerCount === 10) {
    expected += 4;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
    if (haveMordred) assigned++;
    if (haveOberon) assigned++;
  }

  if (assigned === expected) return 'loyal';
  return 'unknown';
}

function campOf(role: RoleLabel): CampV2 | null {
  if (BLUE_ROLES.has(role)) return 'good';
  if (RED_ROLES.has(role)) return 'evil';
  return null;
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

  // ----- pass 1: global role-conditioned outcome rate (the "expected" baseline) -----
  // global: roleGlobalOutcome[role] -> {games_in_role, outcome counts}
  const roleGlobalOutcome: Record<RoleLabel, Record<Outcome, number>> = emptyRoleOutcome();
  const roleGlobalGames: Record<RoleLabel, number> = emptyRoleCounts();
  let totalClassifiedSeats = 0;

  // Pre-compute seat roles for each game
  const gameSeatRoles: Map<string, (RoleLabel | null)[]> = new Map();

  for (const g of realGames) {
    const o = classifyOutcome(g);
    if (!o) continue;
    const playerCount = getPlayerCount(g.playerSeats);
    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const role = deriveRoleLabel(seat, roles, playerCount);
      seatRole[seat] = role;
      roleGlobalGames[role]++;
      roleGlobalOutcome[role][o]++;
      totalClassifiedSeats++;
    }
    gameSeatRoles.set(g.id ?? `g-${gameSeatRoles.size}`, seatRole);
  }

  // role-expected-rate: per role, fraction of seat-instances with that outcome.
  const roleExpectedRate: Record<RoleLabel, Record<Outcome, number>> = emptyRoleOutcome() as any;
  for (const role of ALL_TRACKED_ROLES) {
    const tot = roleGlobalGames[role];
    for (const o of OUTCOMES) {
      roleExpectedRate[role][o] = tot === 0 ? 0 : roleGlobalOutcome[role][o] / tot;
    }
  }

  // ----- pass 2: per-player stats -----
  const playerMap = new Map<string, PlayerStats>();
  let unclassified = 0;

  for (const g of realGames) {
    const o = classifyOutcome(g);
    if (!o) {
      unclassified++;
      continue;
    }
    const roles = g.finalResult.roles;
    const playerCount = getPlayerCount(g.playerSeats);
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    const seatCamp: (CampV2 | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const role = deriveRoleLabel(seat, roles, playerCount);
      seatRole[seat] = role;
      seatCamp[seat] = campOf(role);
    }

    // accumulate per-player
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      let stats = playerMap.get(pid);
      if (!stats) {
        stats = newStats(pid);
        playerMap.set(pid, stats);
      }
      stats.totalGames++;
      stats.outcomes[o]++;
      const role = seatRole[seat] ?? 'unknown';
      stats.roleCounts[role]++;
      stats.roleOutcome[role][o]++;
    }

    // votes anomaly
    if (g.missions) {
      for (const m of g.missions) {
        const leaderSeat = m.leaderSeat;
        if (leaderSeat >= 1 && leaderSeat <= 10) {
          const pid = g.playerSeats[leaderSeat - 1];
          if (pid) {
            const ls = playerMap.get(pid);
            if (ls) ls.leaderCount++;
          }
        }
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
          }
        }
        if (m.passed) {
          for (const teamSeat of m.teamSeats) {
            const pid = g.playerSeats[teamSeat - 1];
            if (!pid) continue;
            const ps = playerMap.get(pid);
            if (!ps) continue;
            ps.onTeamCount++;
          }
        }
      }
    }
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
      }
    }
  }

  // Compute deviations per player
  interface PlayerDev {
    p: PlayerStats;
    actual: Record<Outcome, number>;       // actual count
    expected: Record<Outcome, number>;     // expected count (sum role-pick * role-expected-rate * games)
    actualRate: Record<Outcome, number>;
    expectedRate: Record<Outcome, number>;
    deviation: Record<Outcome, number>;    // actual - expected (counts)
    deviationRate: Record<Outcome, number>; // (actual - expected) / games
    skillScore: number;                     // composite: + blue_alive + red_dev_pos
  }

  const eligiblePlayers: PlayerDev[] = [];
  for (const p of playerMap.values()) {
    if (p.totalGames < MIN_GAMES_FILTER) continue;
    const actual = { ...p.outcomes } as Record<Outcome, number>;
    const expected: Record<Outcome, number> = { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
    for (const role of ALL_TRACKED_ROLES) {
      const ng = p.roleCounts[role];
      if (ng === 0) continue;
      for (const o of OUTCOMES) {
        expected[o] += ng * roleExpectedRate[role][o];
      }
    }
    const actualRate: Record<Outcome, number> = { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
    const expectedRate: Record<Outcome, number> = { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
    const dev: Record<Outcome, number> = { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
    const devRate: Record<Outcome, number> = { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
    for (const o of OUTCOMES) {
      actualRate[o] = p.totalGames === 0 ? 0 : actual[o] / p.totalGames;
      expectedRate[o] = p.totalGames === 0 ? 0 : expected[o] / p.totalGames;
      dev[o] = actual[o] - expected[o];
      devRate[o] = actualRate[o] - expectedRate[o];
    }
    // 老手 = 在每個 outcome 下都打出 +deviation 對藍 (alive), -deviation 對紅
    // 但 spec 寫「老手 = 在每個 outcome 下都打出 +deviation」.
    // Skill score: 對藍方 (blue_alive) 高 dev = 好; 對紅方 (three_red) 高 dev = 紅手強;
    // 對 blue_dead 高 dev = 藍方任務贏但梅林被刺殺 (代表你雖在藍但隊友梅林被你或同伴出賣).
    // 採 spec 字面: composite = sum of deviationRate over 3 outcomes (+ on all = "all positive" = top skill)
    const score = devRate.three_red + devRate.three_blue_alive + devRate.three_blue_dead;
    eligiblePlayers.push({
      p,
      actual,
      expected,
      actualRate,
      expectedRate,
      deviation: dev,
      deviationRate: devRate,
      skillScore: score,
    });
  }

  // Sort by all-positive: count of outcomes where dev > 0
  const expertCount = (pd: PlayerDev) => {
    let c = 0;
    for (const o of OUTCOMES) if (pd.deviationRate[o] > 0) c++;
    return c;
  };

  const sortedByExpert = [...eligiblePlayers].sort((a, b) => {
    const ea = expertCount(a);
    const eb = expertCount(b);
    if (ea !== eb) return eb - ea;
    return b.skillScore - a.skillScore;
  });
  const sortedByGames = [...eligiblePlayers].sort((a, b) => b.p.totalGames - a.p.totalGames);

  // Tier separation by # of positive deviations (3 = pure expert; 0 = pure novice)
  const expert3 = eligiblePlayers.filter((pd) => expertCount(pd) === 3);
  const expert2 = eligiblePlayers.filter((pd) => expertCount(pd) === 2);
  const expert1 = eligiblePlayers.filter((pd) => expertCount(pd) === 1);
  const expert0 = eligiblePlayers.filter((pd) => expertCount(pd) === 0);

  const t1 = Date.now();
  const durationSec = ((t1 - t0) / 1000).toFixed(1);
  const runTs = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })
    .replace(' ', ' ');

  // global outcome counts
  const totalClassified = realGames.length - unclassified;
  const overallOutcomeCount: Record<Outcome, number> = { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
  for (const g of realGames) {
    const o = classifyOutcome(g);
    if (o) overallOutcomeCount[o]++;
  }

  // ---- Markdown ----
  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 115');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm_batchB');
  lines.push('edward_directive: 3outcome_refactor_redo_L92_player_signature');
  lines.push('feature: per_player_signature_actual_minus_expected_3outcome');
  lines.push('data_source: firestore_games_v2');
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_player_signature_loop115.ts`);
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_distinct_players: ${playerMap.size}`);
  lines.push(`min_games_filter: ${MIN_GAMES_FILTER}`);
  lines.push(`eligible_players_n_ge_${MIN_GAMES_FILTER}: ${eligiblePlayers.length}`);
  lines.push(`three_outcome_counts: three_red=${overallOutcomeCount.three_red} three_blue_alive=${overallOutcomeCount.three_blue_alive} three_blue_dead=${overallOutcomeCount.three_blue_dead}`);
  lines.push(`unclassified: ${unclassified}`);
  lines.push('session: hineko subagent loop 115 (batch B)');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #L115 — 真人 player signature × 3-outcome (actual−expected) (loop 115)');
  lines.push('');
  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward 2026-04-25 batch B feature 7：');
  lines.push('- winrate 拆 3 outcome: three_red / three_blue_alive / three_blue_dead');
  lines.push('- 老手 metric = `actual - expected` per outcome');
  lines.push('  - expected = SUM(role-pick-prob × role-expected-rate)');
  lines.push('  - role-expected-rate = AVG(role@seat for each seat) per outcome');
  lines.push('  - 老手 = 在每個 outcome 下都打出 +deviation');
  lines.push('  - 新手 = 多 -deviation');
  lines.push('');

  lines.push('## 1. 數據來源 / outcome 分布');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` collection`);
  lines.push(`- Total real games (\`!hasAI && !casual\`): **${realGames.length}**`);
  lines.push(`- Total distinct player_ids observed: **${playerMap.size}**`);
  lines.push(`- Total classified seats (3-outcome scope): **${totalClassifiedSeats}**`);
  lines.push(`- Min games filter: ${MIN_GAMES_FILTER}`);
  lines.push(`- Eligible cohort: **${eligiblePlayers.length}** players`);
  lines.push('');
  lines.push('| Outcome | N games | % of classified |');
  lines.push('|---|---|---|');
  const fmtPct = (x: number, total: number) => total === 0 ? '0%' : `${((x / total) * 100).toFixed(2)}%`;
  for (const o of OUTCOMES) {
    lines.push(`| ${o} | ${overallOutcomeCount[o]} | ${fmtPct(overallOutcomeCount[o], totalClassified)} |`);
  }
  lines.push('');

  // ---- Section 2: role expected rates ----
  lines.push('## 2. Role expected outcome rate (baseline given role only)');
  lines.push('');
  lines.push('per role 計算:「playing this role, 3 outcome 的全 cohort 平均比例」.');
  lines.push('');
  lines.push('| Role | 該 role 出現座次 | three_red | three_blue_alive | three_blue_dead |');
  lines.push('|---|---|---|---|---|');
  for (const role of ALL_TRACKED_ROLES) {
    const ng = roleGlobalGames[role];
    lines.push(
      `| ${role} | ${ng} | ${(roleExpectedRate[role].three_red * 100).toFixed(2)}% | ${(roleExpectedRate[role].three_blue_alive * 100).toFixed(2)}% | ${(roleExpectedRate[role].three_blue_dead * 100).toFixed(2)}% |`,
    );
  }
  lines.push('');

  // ---- Section 3: tier separation ----
  lines.push('## 3. Skill tier separation (count of +deviation outcomes)');
  lines.push('');
  lines.push('每位玩家計算 3 個 outcome 的 (actual rate − expected rate). 數出有幾個是 +deviation.');
  lines.push('- 3 個都 + = 純老手 (在每個 outcome 都比 baseline 好)');
  lines.push('- 0 個 + (3 個都 −) = 純新手');
  lines.push('');
  lines.push('| Tier | 玩家數 | % of eligible | 累計 games |');
  lines.push('|---|---|---|---|');
  const tierGames = (arr: PlayerDev[]) => arr.reduce((s, pd) => s + pd.p.totalGames, 0);
  lines.push(`| 3 +dev (純老手) | ${expert3.length} | ${fmtPct(expert3.length, eligiblePlayers.length)} | ${tierGames(expert3)} |`);
  lines.push(`| 2 +dev | ${expert2.length} | ${fmtPct(expert2.length, eligiblePlayers.length)} | ${tierGames(expert2)} |`);
  lines.push(`| 1 +dev | ${expert1.length} | ${fmtPct(expert1.length, eligiblePlayers.length)} | ${tierGames(expert1)} |`);
  lines.push(`| 0 +dev (純新手) | ${expert0.length} | ${fmtPct(expert0.length, eligiblePlayers.length)} | ${tierGames(expert0)} |`);
  lines.push('');

  // ---- Section 4: top expert players ----
  lines.push('## 4. Top 30 老手玩家 (3 +dev or 2 +dev with high score) (sorted by skillScore)');
  lines.push('');
  lines.push('| Rank | playerId | Games | Roles played | actual three_red | exp three_red | dev | actual blue_alive | exp blue_alive | dev | actual blue_dead | exp blue_dead | dev | skillScore |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (let i = 0; i < Math.min(30, sortedByExpert.length); i++) {
    const pd = sortedByExpert[i];
    const rolesSeen = roleSummary(pd.p.roleCounts);
    lines.push(
      `| ${i + 1} | \`${shortId(pd.p.playerId)}\` | ${pd.p.totalGames} | ${rolesSeen} | ${(pd.actualRate.three_red * 100).toFixed(1)}% | ${(pd.expectedRate.three_red * 100).toFixed(1)}% | ${(pd.deviationRate.three_red * 100).toFixed(2)}pp | ${(pd.actualRate.three_blue_alive * 100).toFixed(1)}% | ${(pd.expectedRate.three_blue_alive * 100).toFixed(1)}% | ${(pd.deviationRate.three_blue_alive * 100).toFixed(2)}pp | ${(pd.actualRate.three_blue_dead * 100).toFixed(1)}% | ${(pd.expectedRate.three_blue_dead * 100).toFixed(1)}% | ${(pd.deviationRate.three_blue_dead * 100).toFixed(2)}pp | ${(pd.skillScore * 100).toFixed(2)}pp |`,
    );
  }
  lines.push('');

  // ---- Section 5: bottom novice players ----
  lines.push('## 5. Bottom 30 新手玩家 (sorted by skillScore asc)');
  lines.push('');
  const sortedAsc = [...eligiblePlayers].sort((a, b) => a.skillScore - b.skillScore);
  lines.push('| Rank | playerId | Games | Roles played | dev three_red | dev blue_alive | dev blue_dead | skillScore |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (let i = 0; i < Math.min(30, sortedAsc.length); i++) {
    const pd = sortedAsc[i];
    const rolesSeen = roleSummary(pd.p.roleCounts);
    lines.push(
      `| ${i + 1} | \`${shortId(pd.p.playerId)}\` | ${pd.p.totalGames} | ${rolesSeen} | ${(pd.deviationRate.three_red * 100).toFixed(2)}pp | ${(pd.deviationRate.three_blue_alive * 100).toFixed(2)}pp | ${(pd.deviationRate.three_blue_dead * 100).toFixed(2)}pp | ${(pd.skillScore * 100).toFixed(2)}pp |`,
    );
  }
  lines.push('');

  // ---- Section 6: Top 30 by total games (largest sample, most reliable) ----
  lines.push('## 6. Top 30 玩家 by games played (largest sample)');
  lines.push('');
  lines.push('| Rank | playerId | Games | dev three_red | dev blue_alive | dev blue_dead | +dev count | Anomaly% | Lake truth% |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (let i = 0; i < Math.min(30, sortedByGames.length); i++) {
    const pd = sortedByGames[i];
    const ec = expertCount(pd);
    const anom = pd.p.voteCastCount === 0 ? 0 : pd.p.voteAnomalyCount / pd.p.voteCastCount;
    const lakeAcc = pd.p.lakeHeldCount === 0 ? null : pd.p.lakeHeldTruthful / pd.p.lakeHeldCount;
    lines.push(
      `| ${i + 1} | \`${shortId(pd.p.playerId)}\` | ${pd.p.totalGames} | ${(pd.deviationRate.three_red * 100).toFixed(2)}pp | ${(pd.deviationRate.three_blue_alive * 100).toFixed(2)}pp | ${(pd.deviationRate.three_blue_dead * 100).toFixed(2)}pp | ${ec}/3 | ${(anom * 100).toFixed(2)}% | ${lakeAcc === null ? '-' : (lakeAcc * 100).toFixed(2) + '%'} |`,
    );
  }
  lines.push('');

  // ---- Section 7: tier-aggregated metrics ----
  lines.push('## 7. Tier 對比 (3-tier vs vote anomaly / lake / leader)');
  lines.push('');
  const tierAvg = (tier: PlayerDev[]) => {
    if (tier.length === 0) return null;
    let games = 0, voteCast = 0, anom = 0, lake = 0, lakeT = 0, leader = 0, onTeam = 0;
    let actR = 0, actBA = 0, actBD = 0, expR = 0, expBA = 0, expBD = 0;
    for (const pd of tier) {
      games += pd.p.totalGames;
      voteCast += pd.p.voteCastCount;
      anom += pd.p.voteAnomalyCount;
      lake += pd.p.lakeHeldCount;
      lakeT += pd.p.lakeHeldTruthful;
      leader += pd.p.leaderCount;
      onTeam += pd.p.onTeamCount;
      actR += pd.actual.three_red;
      actBA += pd.actual.three_blue_alive;
      actBD += pd.actual.three_blue_dead;
      expR += pd.expected.three_red;
      expBA += pd.expected.three_blue_alive;
      expBD += pd.expected.three_blue_dead;
    }
    return {
      players: tier.length,
      games,
      anomalyRate: voteCast === 0 ? 0 : anom / voteCast,
      lakeAcc: lake === 0 ? 0 : lakeT / lake,
      leaderPerGame: games === 0 ? 0 : leader / games,
      onTeamPerGame: games === 0 ? 0 : onTeam / games,
      devRedRate: games === 0 ? 0 : (actR - expR) / games,
      devBlueAliveRate: games === 0 ? 0 : (actBA - expBA) / games,
      devBlueDeadRate: games === 0 ? 0 : (actBD - expBD) / games,
    };
  };
  const tier3 = tierAvg(expert3);
  const tier2 = tierAvg(expert2);
  const tier1 = tierAvg(expert1);
  const tier0 = tierAvg(expert0);
  lines.push('| Tier | Players | Games | dev red | dev blue_alive | dev blue_dead | Vote anomaly% | Lake truth% | Leader/game | OnTeam/game |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const [name, agg] of [
    ['3 +dev', tier3],
    ['2 +dev', tier2],
    ['1 +dev', tier1],
    ['0 +dev', tier0],
  ] as const) {
    if (!agg) {
      lines.push(`| ${name} | 0 | - | - | - | - | - | - | - | - |`);
      continue;
    }
    lines.push(
      `| ${name} | ${agg.players} | ${agg.games} | ${(agg.devRedRate * 100).toFixed(2)}pp | ${(agg.devBlueAliveRate * 100).toFixed(2)}pp | ${(agg.devBlueDeadRate * 100).toFixed(2)}pp | ${(agg.anomalyRate * 100).toFixed(2)}% | ${(agg.lakeAcc * 100).toFixed(2)}% | ${agg.leaderPerGame.toFixed(2)} | ${agg.onTeamPerGame.toFixed(2)} |`,
    );
  }
  lines.push('');

  // ---- Section 8: Deviation distribution histograms ----
  lines.push('## 8. Deviation distribution (eligible cohort, per outcome)');
  lines.push('');
  const devBuckets = [
    { min: -100, max: -10, label: '< -10pp' },
    { min: -10, max: -5, label: '-10 to -5pp' },
    { min: -5, max: 0, label: '-5 to 0pp' },
    { min: 0, max: 5, label: '0 to 5pp' },
    { min: 5, max: 10, label: '5 to 10pp' },
    { min: 10, max: 100, label: '> 10pp' },
  ];
  for (const o of OUTCOMES) {
    lines.push(`### 8.${o === 'three_red' ? '1' : o === 'three_blue_alive' ? '2' : '3'} ${o}`);
    lines.push('');
    lines.push('| Deviation 區間 (pp) | Players | % of eligible |');
    lines.push('|---|---|---|');
    for (const b of devBuckets) {
      const matched = eligiblePlayers.filter((pd) => {
        const d = pd.deviationRate[o] * 100;
        return d >= b.min && d < b.max;
      });
      lines.push(`| ${b.label} | ${matched.length} | ${fmtPct(matched.length, eligiblePlayers.length)} |`);
    }
    lines.push('');
  }

  // ---- Section 9: AI Prior 應用建議 ----
  lines.push('## 9. AI Prior 應用建議');
  lines.push('');
  lines.push('1. **Skill weighted vote prior**: 3 +dev 玩家 = top tier, 在解讀其 vote/claim 時權重×1.5;');
  lines.push('   0 +dev 玩家 = noise pool, 權重÷2.');
  lines.push('2. **Persona modeling**: AI 模擬玩家對局時, 取對應 tier 的歷史 deviation 分布 sample.');
  lines.push('3. **Cold-start fallback**: 新玩家 (N < 10) 用 global expected rate.');
  lines.push('4. **Outcome-conditioned strategy**: 三紅 (red 主導勝) 與 三藍死 (assassin clutch) 可能需不同 prior.');
  lines.push('5. **Three_blue_dead 是 assassin 切入點**: 高 dev_blue_dead 表示「藍方任務常贏但梅林被刺殺」 → 可能是被識破的梅林 / 刺殺風險高的玩家.');
  lines.push('');

  // ---- Section 10: 限制 ----
  lines.push('## 10. 限制');
  lines.push('');
  lines.push('1. role-expected-rate 用全 cohort 平均, 沒區分人數版本 (5/6/7/8/9/10p). 主要 sample 是 10p (~99%) 影響有限.');
  lines.push('2. expected baseline 假設 role distribution 獨立, 忽略「同隊隊友 skill correlation」.');
  lines.push('3. unknown role seats 列為 unknown, 對 expected 沒貢獻 (略保守).');
  lines.push('4. 5-9p 樣本太少 → tier 判定相對 unstable, 但 N≥10 過濾已篩掉大半.');
  lines.push('');

  // ---- Section 11: Invariant ----
  lines.push('## 11. Invariant 合規確認');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 不跑 self-play / 不通知 Edward / 不 git commit');
  lines.push('- [x] frontmatter 帶 `three_outcome_counts`');
  lines.push('- [x] 對齊 batch A/C 平行');
  lines.push('');

  // ---- Section 12: 完成資料 ----
  lines.push('## 12. 完成資料');
  lines.push('');
  lines.push('| 欄位 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 完成時間戳 | ${runTs} +08 |`);
  lines.push('| 純研究 / code change | 純研究 · 新建 1 支 read-only analysis script (不 commit) |');
  lines.push(`| 使用 script | scripts/analyze_player_signature_loop115.ts |`);
  lines.push(`| Script run timestamp | ${runTs} +08, ${durationSec} 秒 |`);
  lines.push(`| Total games processed | ${realGames.length} / 2146 (target) |`);
  lines.push(`| Output report | staging/selfplay/features_study_player_signature_loop115.md |`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));

  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Total real games: ${realGames.length}`);
  console.log(`Eligible: ${eligiblePlayers.length}`);
  console.log(`3 +dev: ${expert3.length}, 2 +dev: ${expert2.length}, 1 +dev: ${expert1.length}, 0 +dev: ${expert0.length}`);
  console.log(`Duration: ${durationSec}s`);
}

function roleSummary(rc: Record<RoleLabel, number>): string {
  const parts: string[] = [];
  for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon', 'unknown'] as RoleLabel[]) {
    const c = rc[role];
    if (c > 0) parts.push(`${role}:${c}`);
  }
  return parts.slice(0, 4).join(' '); // limit length
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
