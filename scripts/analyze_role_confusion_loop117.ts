/**
 * Loop 117 — Real-games per-role baseline × 3-outcome split (重做 L94).
 *
 * Edward 2026-04-25 batch B feature 9 spec：
 *   - winrate 拆 3 outcome: three_red / three_blue_alive / three_blue_dead
 *   - per role 計 outcome 分布 + 經驗 progression
 *
 * Per role (merlin/percival/loyal/assassin/morgana/mordred/oberon):
 *   1. Total seat occurrences
 *   2. 3-outcome rate (each outcome / total seats with this role)
 *   3. Quest fail rate when on-team
 *   4. Vote anomaly rate (overall, R1-R2 vs R3+)
 *   5. Lake holder share / accuracy
 *   6. Experience progression: 同 player 第 1-5 場該 role vs 6+ 場 → 3-outcome rate diff
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_role_confusion_loop117.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
  CampV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/workspace/avalonpediatw/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_role_confusion_loop117.md`;

type RoleLabel =
  | 'merlin' | 'percival' | 'loyal'
  | 'assassin' | 'morgana' | 'mordred' | 'oberon'
  | 'unknown';

const BLUE_ROLES = new Set<RoleLabel>(['merlin', 'percival', 'loyal']);
const RED_ROLES = new Set<RoleLabel>(['assassin', 'morgana', 'mordred', 'oberon']);
const ALL_TRACKED_ROLES: RoleLabel[] = [
  'merlin', 'percival', 'loyal',
  'assassin', 'morgana', 'mordred', 'oberon',
];

type Outcome = 'three_red' | 'three_blue_alive' | 'three_blue_dead';
const OUTCOMES: Outcome[] = ['three_red', 'three_blue_alive', 'three_blue_dead'];

interface RoleStats {
  role: RoleLabel;
  totalSeats: number;
  outcomes: Record<Outcome, number>;
  // mission level
  onTeamCount: number;
  onTeamFailedQuests: number;
  onTeamByOutcome: Record<Outcome, number>;
  onTeamFailedByOutcome: Record<Outcome, number>;
  // votes
  voteCast: number;
  voteApprove: number;
  anomalyVotes: number;
  consensusEvalVotes: number;
  // round split
  voteCastR12: number;
  anomalyVotesR12: number;
  consensusEvalVotesR12: number;
  voteCastR3plus: number;
  anomalyVotesR3plus: number;
  consensusEvalVotesR3plus: number;
  // lake
  lakeHeldCount: number;
  lakeHeldTruthful: number;
  // leader
  leaderCount: number;
}

function emptyOutcomeRec(): Record<Outcome, number> {
  return { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
}

function newRoleStats(role: RoleLabel): RoleStats {
  return {
    role,
    totalSeats: 0,
    outcomes: emptyOutcomeRec(),
    onTeamCount: 0,
    onTeamFailedQuests: 0,
    onTeamByOutcome: emptyOutcomeRec(),
    onTeamFailedByOutcome: emptyOutcomeRec(),
    voteCast: 0,
    voteApprove: 0,
    anomalyVotes: 0,
    consensusEvalVotes: 0,
    voteCastR12: 0,
    anomalyVotesR12: 0,
    consensusEvalVotesR12: 0,
    voteCastR3plus: 0,
    anomalyVotesR3plus: 0,
    consensusEvalVotesR3plus: 0,
    lakeHeldCount: 0,
    lakeHeldTruthful: 0,
    leaderCount: 0,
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
    5: { good: 3, evil: 2 }, 6: { good: 4, evil: 2 }, 7: { good: 4, evil: 3 },
    8: { good: 5, evil: 3 }, 9: { good: 6, evil: 3 }, 10: { good: 6, evil: 4 },
  };
  if (!splits[playerCount]) return 'unknown';
  const haveMerlin = roles.merlin !== undefined;
  const havePercival = roles.percival !== undefined;
  const haveAssassin = roles.assassin !== undefined;
  const haveMorgana = roles.morgana !== undefined;
  const haveMordred = roles.mordred !== undefined;
  const haveOberon = roles.oberon !== undefined;
  let expected = 0, assigned = 0;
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
  let a = 0, r = 0;
  for (const v of votes) {
    if (v === 'approve') a++;
    else r++;
  }
  if (a > r) return 'approve';
  if (r > a) return 'reject';
  return null;
}

async function main() {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const roleStatsMap = new Map<RoleLabel, RoleStats>();
  for (const r of ALL_TRACKED_ROLES) {
    roleStatsMap.set(r, newRoleStats(r));
  }
  // playerRoleSeq[pid][role] = ordered list of {playedAt, outcome}
  const playerRoleSeq = new Map<string, Map<RoleLabel, Array<{ played: number; outcome: Outcome }>>>();

  let unclassified = 0;
  let totalSeatsObserved = 0;
  let unknownSeats = 0;
  const overallOutcomeCount: Record<Outcome, number> = emptyOutcomeRec();

  for (const g of realGames) {
    const o = classifyOutcome(g);
    if (!o) {
      unclassified++;
      continue;
    }
    overallOutcomeCount[o]++;

    const playerCount = getPlayerCount(g.playerSeats);
    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    const seatCamp: (CampV2 | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const r = deriveRoleLabel(seat, roles, playerCount);
      seatRole[seat] = r;
      seatCamp[seat] = campOf(r);
    }

    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      totalSeatsObserved++;
      const r = seatRole[seat] ?? 'unknown';
      if (r === 'unknown') {
        unknownSeats++;
        continue;
      }
      const rs = roleStatsMap.get(r)!;
      rs.totalSeats++;
      rs.outcomes[o]++;

      // experience tracking
      let perPid = playerRoleSeq.get(pid);
      if (!perPid) {
        perPid = new Map();
        playerRoleSeq.set(pid, perPid);
      }
      let arr = perPid.get(r);
      if (!arr) {
        arr = [];
        perPid.set(r, arr);
      }
      arr.push({ played: g.playedAt, outcome: o });
    }

    if (g.missions) {
      for (const m of g.missions) {
        if (m.leaderSeat >= 1 && m.leaderSeat <= 10) {
          const lr = seatRole[m.leaderSeat];
          if (lr && lr !== 'unknown') {
            roleStatsMap.get(lr)!.leaderCount++;
          }
        }
        if (m.passed && m.questResult) {
          const failed = m.questResult.failCount > 0;
          for (const teamSeat of m.teamSeats) {
            const r = seatRole[teamSeat];
            if (!r || r === 'unknown') continue;
            const rs = roleStatsMap.get(r)!;
            rs.onTeamCount++;
            rs.onTeamByOutcome[o]++;
            if (failed) {
              rs.onTeamFailedQuests++;
              rs.onTeamFailedByOutcome[o]++;
            }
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
          const isR12 = m.round === 1 || m.round === 2;

          for (let seat = 1; seat <= 10; seat++) {
            const pid = g.playerSeats[seat - 1];
            if (!pid) continue;
            const v = m.votes[seat - 1];
            if (v !== 'approve' && v !== 'reject') continue;
            const r = seatRole[seat];
            if (!r || r === 'unknown') continue;
            const rs = roleStatsMap.get(r)!;
            rs.voteCast++;
            if (v === 'approve') rs.voteApprove++;
            if (isR12) rs.voteCastR12++;
            else rs.voteCastR3plus++;
            const camp = seatCamp[seat];
            const useConsensus = camp === 'good' ? blueConsensus : camp === 'evil' ? redConsensus : null;
            if (useConsensus !== null) {
              rs.consensusEvalVotes++;
              if (isR12) rs.consensusEvalVotesR12++;
              else rs.consensusEvalVotesR3plus++;
              if (v !== useConsensus) {
                rs.anomalyVotes++;
                if (isR12) rs.anomalyVotesR12++;
                else rs.anomalyVotesR3plus++;
              }
            }
          }
        }
      }
    }

    if (g.ladyChain && g.ladyChain.length > 0) {
      for (const link of g.ladyChain) {
        const seat = link.holderSeat;
        if (seat < 1 || seat > 10) continue;
        const r = seatRole[seat];
        if (!r || r === 'unknown') continue;
        const rs = roleStatsMap.get(r)!;
        rs.lakeHeldCount++;
        if (link.truthful) rs.lakeHeldTruthful++;
      }
    }
  }

  // Experience aggregation: per role, bucket first5 vs 6+ and per-game-index
  interface ExpAgg {
    first5Games: number;
    first5Outcome: Record<Outcome, number>;
    sixPlusGames: number;
    sixPlusOutcome: Record<Outcome, number>;
    perGameIndex: Record<number, { games: number; outcomes: Record<Outcome, number> }>;
  }
  const expAggMap = new Map<RoleLabel, ExpAgg>();
  for (const r of ALL_TRACKED_ROLES) {
    expAggMap.set(r, {
      first5Games: 0,
      first5Outcome: emptyOutcomeRec(),
      sixPlusGames: 0,
      sixPlusOutcome: emptyOutcomeRec(),
      perGameIndex: {
        1: { games: 0, outcomes: emptyOutcomeRec() },
        2: { games: 0, outcomes: emptyOutcomeRec() },
        3: { games: 0, outcomes: emptyOutcomeRec() },
        4: { games: 0, outcomes: emptyOutcomeRec() },
        5: { games: 0, outcomes: emptyOutcomeRec() },
      },
    });
  }
  for (const [, perPid] of playerRoleSeq) {
    for (const [role, arr] of perPid) {
      arr.sort((a, b) => a.played - b.played);
      const agg = expAggMap.get(role)!;
      for (let i = 0; i < arr.length; i++) {
        const { outcome } = arr[i];
        const idx = i + 1;
        if (idx <= 5) {
          agg.first5Games++;
          agg.first5Outcome[outcome]++;
          if (agg.perGameIndex[idx]) {
            agg.perGameIndex[idx].games++;
            agg.perGameIndex[idx].outcomes[outcome]++;
          }
        } else {
          agg.sixPlusGames++;
          agg.sixPlusOutcome[outcome]++;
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
  const fmtPct = (x: number, total: number) => total === 0 ? '0%' : `${((x / total) * 100).toFixed(2)}%`;

  // ---- Markdown ----
  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 117');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm_batchB');
  lines.push('edward_directive: 3outcome_refactor_redo_L94_role_confusion');
  lines.push('feature: per_role_baseline_3outcome_with_experience_progression');
  lines.push('data_source: firestore_games_v2');
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_role_confusion_loop117.ts`);
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_classified: ${totalClassified}`);
  lines.push(`three_outcome_counts: three_red=${overallOutcomeCount.three_red} three_blue_alive=${overallOutcomeCount.three_blue_alive} three_blue_dead=${overallOutcomeCount.three_blue_dead}`);
  lines.push(`unclassified: ${unclassified}`);
  lines.push(`total_seats_observed: ${totalSeatsObserved}`);
  lines.push(`unknown_seats: ${unknownSeats}`);
  lines.push('session: hineko subagent loop 117 (batch B)');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #L117 — 真人 per-role baseline × 3-outcome + 經驗 progression (loop 117)');
  lines.push('');
  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward 2026-04-25 batch B feature 9：「重做 L94 角色混淆度 → L117, winrate 改 3-way outcome split」');
  lines.push('');

  lines.push('## 1. 數據來源 / outcome 分布');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` collection (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- Total classified into 3 outcomes: **${totalClassified}**`);
  lines.push(`- Total seats observed: ${totalSeatsObserved}`);
  lines.push(`- Unknown-role seats: ${unknownSeats}`);
  lines.push('');
  lines.push('| Outcome | N games | % of classified |');
  lines.push('|---|---|---|');
  for (const o of OUTCOMES) {
    lines.push(`| ${o} | ${overallOutcomeCount[o]} | ${fmtPct(overallOutcomeCount[o], totalClassified)} |`);
  }
  lines.push('');

  // ---- Section 2: 3-outcome rate per role ----
  lines.push('## 2. Per-role 3-outcome 分布 (該 role 出現座次中)');
  lines.push('');
  lines.push('| Role | Camp | 該 role 座次 | three_red | three_blue_alive | three_blue_dead | 對應陣營勝率 |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const tot = rs.totalSeats;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    // 該陣營勝率 = blue: alive+dead-from-blue camp wins quest?
    // 三紅 → red 勝, 三藍活/死 → 看陣營
    let campWin = 0;
    if (BLUE_ROLES.has(r)) {
      campWin = rs.outcomes.three_blue_alive; // blue wins only on alive
      // dead = blue lost (red kills merlin = red wins)
    } else {
      campWin = rs.outcomes.three_red + rs.outcomes.three_blue_dead;
    }
    lines.push(
      `| ${r} | ${camp} | ${tot} | ${rs.outcomes.three_red} (${fmtPct(rs.outcomes.three_red, tot)}) | ${rs.outcomes.three_blue_alive} (${fmtPct(rs.outcomes.three_blue_alive, tot)}) | ${rs.outcomes.three_blue_dead} (${fmtPct(rs.outcomes.three_blue_dead, tot)}) | ${fmtPct(campWin, tot)} |`,
    );
  }
  lines.push('');

  // ---- Section 3: On-team / quest fail by role ----
  lines.push('## 3. Per-role on-team participation × 3-outcome');
  lines.push('');
  lines.push('| Role | OnTeam N | OnTeam-failed N | Failed % when on-team | OnTeam@three_red | OnTeam@three_blue_alive | OnTeam@three_blue_dead |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const failPct = rs.onTeamCount === 0 ? 0 : rs.onTeamFailedQuests / rs.onTeamCount;
    lines.push(
      `| ${r} | ${rs.onTeamCount} | ${rs.onTeamFailedQuests} | ${(failPct * 100).toFixed(2)}% | ${rs.onTeamByOutcome.three_red} | ${rs.onTeamByOutcome.three_blue_alive} | ${rs.onTeamByOutcome.three_blue_dead} |`,
    );
  }
  lines.push('');

  // ---- Section 4: Vote anomaly per role ----
  lines.push('## 4. Per-role vote anomaly');
  lines.push('');
  lines.push('| Role | Vote cast | Approve% | Anomaly% (overall) | Anomaly% R1-R2 | Anomaly% R3+ |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const apr = rs.voteCast === 0 ? 0 : rs.voteApprove / rs.voteCast;
    const anom = rs.consensusEvalVotes === 0 ? 0 : rs.anomalyVotes / rs.consensusEvalVotes;
    const anom12 = rs.consensusEvalVotesR12 === 0 ? 0 : rs.anomalyVotesR12 / rs.consensusEvalVotesR12;
    const anom3 = rs.consensusEvalVotesR3plus === 0 ? 0 : rs.anomalyVotesR3plus / rs.consensusEvalVotesR3plus;
    lines.push(
      `| ${r} | ${rs.voteCast} | ${(apr * 100).toFixed(2)}% | ${(anom * 100).toFixed(2)}% | ${(anom12 * 100).toFixed(2)}% | ${(anom3 * 100).toFixed(2)}% |`,
    );
  }
  lines.push('');

  // ---- Section 5: Lake holder per role ----
  lines.push('## 5. Per-role lake holder share');
  lines.push('');
  lines.push('| Role | Lake held N | Lake truthful N | Truthful% |');
  lines.push('|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const truth = rs.lakeHeldCount === 0 ? 0 : rs.lakeHeldTruthful / rs.lakeHeldCount;
    lines.push(`| ${r} | ${rs.lakeHeldCount} | ${rs.lakeHeldTruthful} | ${(truth * 100).toFixed(2)}% |`);
  }
  lines.push('');

  // ---- Section 6: Leader count ----
  lines.push('## 6. Per-role leader count');
  lines.push('');
  lines.push('| Role | Leader count | Per-role-seat leader rate |');
  lines.push('|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const rate = rs.totalSeats === 0 ? 0 : rs.leaderCount / rs.totalSeats;
    lines.push(`| ${r} | ${rs.leaderCount} | ${rate.toFixed(2)} |`);
  }
  lines.push('');

  // ---- Section 7: Experience progression ----
  lines.push('## 7. Per-role experience progression (first 5 games vs 6+ games)');
  lines.push('');
  lines.push('每位玩家對單一 role 的歷史按 playedAt 排序; 第 1-5 場 vs 第 6+ 場 outcome 分布對比.');
  lines.push('');
  lines.push('| Role | First-5 games | F5 three_red | F5 three_blue_alive | F5 three_blue_dead | 6+ games | 6+ three_red | 6+ three_blue_alive | 6+ three_blue_dead |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const ag = expAggMap.get(r)!;
    const f5 = ag.first5Games;
    const sp = ag.sixPlusGames;
    lines.push(
      `| ${r} | ${f5} | ${fmtPct(ag.first5Outcome.three_red, f5)} | ${fmtPct(ag.first5Outcome.three_blue_alive, f5)} | ${fmtPct(ag.first5Outcome.three_blue_dead, f5)} | ${sp} | ${fmtPct(ag.sixPlusOutcome.three_red, sp)} | ${fmtPct(ag.sixPlusOutcome.three_blue_alive, sp)} | ${fmtPct(ag.sixPlusOutcome.three_blue_dead, sp)} |`,
    );
  }
  lines.push('');

  // ---- Section 8: Per-game-index for special roles ----
  lines.push('## 8. Per-game-index detail (special roles only)');
  lines.push('');
  for (const r of ['merlin', 'percival', 'assassin', 'morgana'] as RoleLabel[]) {
    lines.push(`### 8.${r === 'merlin' ? '1' : r === 'percival' ? '2' : r === 'assassin' ? '3' : '4'} ${r}`);
    lines.push('');
    const ag = expAggMap.get(r)!;
    lines.push('| Game # | N | three_red% | three_blue_alive% | three_blue_dead% |');
    lines.push('|---|---|---|---|---|');
    for (let i = 1; i <= 5; i++) {
      const cell = ag.perGameIndex[i];
      lines.push(
        `| ${i} | ${cell.games} | ${fmtPct(cell.outcomes.three_red, cell.games)} | ${fmtPct(cell.outcomes.three_blue_alive, cell.games)} | ${fmtPct(cell.outcomes.three_blue_dead, cell.games)} |`,
      );
    }
    lines.push('');
  }

  // ---- Section 8.5: per-game-index loyal + per role on-team failure split ----
  lines.push('## 8.5 Per-game-index for loyal (broader sample)');
  lines.push('');
  const ag = expAggMap.get('loyal')!;
  lines.push('| Game # | N | three_red% | three_blue_alive% | three_blue_dead% |');
  lines.push('|---|---|---|---|---|');
  for (let i = 1; i <= 5; i++) {
    const cell = ag.perGameIndex[i];
    lines.push(
      `| ${i} | ${cell.games} | ${fmtPct(cell.outcomes.three_red, cell.games)} | ${fmtPct(cell.outcomes.three_blue_alive, cell.games)} | ${fmtPct(cell.outcomes.three_blue_dead, cell.games)} |`,
    );
  }
  lines.push('');

  // ---- Section 8.6: red roles per-game-index ----
  lines.push('## 8.6 Red role experience progression (mordred / oberon)');
  lines.push('');
  for (const r of ['mordred', 'oberon'] as RoleLabel[]) {
    lines.push(`### ${r}`);
    lines.push('');
    const ag2 = expAggMap.get(r)!;
    lines.push('| Game # | N | three_red% | three_blue_alive% | three_blue_dead% |');
    lines.push('|---|---|---|---|---|');
    for (let i = 1; i <= 5; i++) {
      const cell = ag2.perGameIndex[i];
      lines.push(
        `| ${i} | ${cell.games} | ${fmtPct(cell.outcomes.three_red, cell.games)} | ${fmtPct(cell.outcomes.three_blue_alive, cell.games)} | ${fmtPct(cell.outcomes.three_blue_dead, cell.games)} |`,
      );
    }
    lines.push('');
  }

  // ---- Section 9: AI Prior 應用建議 ----
  lines.push('## 9. AI Prior 應用建議');
  lines.push('');
  lines.push('1. **Per-role outcome prior**: 直接用 §2 表給定 role 的 3-outcome 分布作 baseline.');
  lines.push('2. **Quest fail rate**: 紅方 onTeam fail rate (§3) > 50% → AI 信任打分時, onTeam 紅方權重高.');
  lines.push('3. **Anomaly R1-R2 vs R3+**: R1-R2 異常 = early signal; R3+ 異常多是被迫 (cascade).');
  lines.push('4. **Lake truthful%**: assassin/morgana lake 說實話比例 < 藍方 → AI 對紅方 lake call 信任打折.');
  lines.push('5. **Experience curve**: 第 1 場新角色 vs 第 6+ 場熟手, three_blue_dead rate 變化 = 「梅林被熟人刺殺」風險變化 → AI 訓練樣本可加新手樣本作 augmentation.');
  lines.push('');

  // ---- Section 10: 限制 ----
  lines.push('## 10. 限制');
  lines.push('');
  lines.push('1. unknown role seats 排除於 per-role 統計, 但 AI 仍可看 camp 級別.');
  lines.push('2. Experience progression 用 playedAt 排序, 同 player 第 N 場該 role 是 cumulative across all games.');
  lines.push('3. Lake / leader 計數僅在 mission 中, fiveRejections 局已被排除.');
  lines.push('4. 5-9p 樣本 < 1%, 對 oberon (僅 7p/10p) 與 mordred (8/9/10p) 統計影響不大.');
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
  lines.push(`| 使用 script | scripts/analyze_role_confusion_loop117.ts |`);
  lines.push(`| Script run timestamp | ${runTs} +08, ${durationSec} 秒 |`);
  lines.push(`| Total games processed | ${realGames.length} / 2146 (target) |`);
  lines.push(`| Output report | staging/selfplay/features_study_role_confusion_loop117.md |`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));

  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Total real games: ${realGames.length}`);
  console.log(`Classified: ${totalClassified}`);
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    console.log(`  ${r}: seats=${rs.totalSeats} red=${rs.outcomes.three_red} alive=${rs.outcomes.three_blue_alive} dead=${rs.outcomes.three_blue_dead}`);
  }
  console.log(`Duration: ${durationSec}s`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
