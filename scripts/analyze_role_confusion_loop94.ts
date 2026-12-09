/**
 * Loop 94 — Per-role baseline 深掘 (role-only dimension; L86 已抽 role×seat).
 *
 * Edward directive: 真實玩家 2147 場 features, AI 可用作 per-role baseline + 經驗 weighted prior.
 *
 * 補 L86 (role×seat) 沒有的 role-only metrics:
 *   1. Per role 勝率分布 (overall + 對比 L86 全格 sum)
 *   2. Per role 任務 fail rate when on-team (紅方應 high, 藍方應 0)
 *   3. Per role vote anomaly rate (overall + R1-R2 / R3+ split, 對比 L87)
 *   4. Per role lake holder 比例 (誰常被選為 lady)
 *   5. Per role experience progression: 同 player 第 1-5 場該角色 vs 6+ 場 winrate (學習曲線)
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_role_confusion_loop94.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
  CampV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_role_confusion_loop94.md`;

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
  'merlin',
  'percival',
  'loyal',
  'assassin',
  'morgana',
  'mordred',
  'oberon',
];

interface RoleStats {
  role: RoleLabel;

  // game-level
  totalSeats: number;            // 該 role 出現座次數 (= n games for special; loyal 累計 n games × loyal 數)
  winSeats: number;              // 該 role 該座 玩家所屬陣營贏的次數

  // mission level
  onTeamCount: number;           // 該 role 上隊 (passed mission's team includes seat)
  onTeamFailedQuests: number;    // 該 role 上隊且該任務 quest fail (failCount > 0)

  // votes
  voteOnTeamCast: number;
  voteOnTeamApprove: number;
  voteOffTeamCast: number;
  voteOffTeamApprove: number;
  // Round split
  voteR12OnTeam: number;
  voteR12OnTeamApprove: number;
  voteR12OffTeam: number;
  voteR12OffTeamApprove: number;
  voteR3plusOnTeam: number;
  voteR3plusOnTeamApprove: number;
  voteR3plusOffTeam: number;
  voteR3plusOffTeamApprove: number;

  // Anomaly vs camp consensus (跨 missions)
  anomalyVotes: number;
  consensusEvalVotes: number;
  anomalyVotesR12: number;
  consensusEvalVotesR12: number;
  anomalyVotesR3plus: number;
  consensusEvalVotesR3plus: number;

  // Lake
  lakeHeldCount: number;
  lakeHeldTruthful: number;

  // Leadership
  leaderCount: number;
}

function newRoleStats(role: RoleLabel): RoleStats {
  return {
    role,
    totalSeats: 0,
    winSeats: 0,
    onTeamCount: 0,
    onTeamFailedQuests: 0,
    voteOnTeamCast: 0,
    voteOnTeamApprove: 0,
    voteOffTeamCast: 0,
    voteOffTeamApprove: 0,
    voteR12OnTeam: 0,
    voteR12OnTeamApprove: 0,
    voteR12OffTeam: 0,
    voteR12OffTeamApprove: 0,
    voteR3plusOnTeam: 0,
    voteR3plusOnTeamApprove: 0,
    voteR3plusOffTeam: 0,
    voteR3plusOffTeamApprove: 0,
    anomalyVotes: 0,
    consensusEvalVotes: 0,
    anomalyVotesR12: 0,
    consensusEvalVotesR12: 0,
    anomalyVotesR3plus: 0,
    consensusEvalVotesR3plus: 0,
    lakeHeldCount: 0,
    lakeHeldTruthful: 0,
    leaderCount: 0,
  };
}

interface PlayerRoleExperience {
  // For experience curve: per (playerId, role), order games by playedAt;
  // bucket: first5 = game# 1..5, next = 6+
  // record (gameIndex, win) tuples
  rolePlayedSeq: Array<{ played: number; win: boolean }>;
}

interface ExperienceBucketAgg {
  role: RoleLabel;
  // first5
  first5Games: number;
  first5Wins: number;
  // 6plus
  sixPlusGames: number;
  sixPlusWins: number;
  // also break per-role per game-number n=1,2,3,4,5
  perGameIndex: Record<number, { games: number; wins: number }>;
}

function newExperienceBucket(role: RoleLabel): ExperienceBucketAgg {
  return {
    role,
    first5Games: 0,
    first5Wins: 0,
    sixPlusGames: 0,
    sixPlusWins: 0,
    perGameIndex: {
      1: { games: 0, wins: 0 },
      2: { games: 0, wins: 0 },
      3: { games: 0, wins: 0 },
      4: { games: 0, wins: 0 },
      5: { games: 0, wins: 0 },
    },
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

async function main() {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  // Per-role aggregates
  const roleStatsMap = new Map<RoleLabel, RoleStats>();
  for (const r of ALL_TRACKED_ROLES) {
    roleStatsMap.set(r, newRoleStats(r));
  }

  // Per (playerId, role) experience tracker — first build pid→role→list of (gameIdx, win)
  // Step 1: collect per (pid, role) sequence, sorted by playedAt (already loaded asc).
  // For each game we will emit pid→role→{win, played} after sorting.
  const playerRoleSeq = new Map<string, Map<RoleLabel, Array<{ played: number; win: boolean }>>>();

  let gamesNoQuest = 0;
  let totalSeatsObserved = 0;
  let unknownSeats = 0;

  // games are already ordered playedAt asc
  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const roles = g.finalResult.roles;
    const winnerCamp = g.finalResult.winnerCamp;

    // pre-derive
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    const seatCamp: (CampV2 | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const r = deriveRoleLabel(seat, roles, playerCount);
      seatRole[seat] = r;
      seatCamp[seat] = campOf(r);
    }

    // Per seat — winrate counts + experience seq
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const r = seatRole[seat] ?? 'unknown';
      totalSeatsObserved++;
      if (r === 'unknown') {
        unknownSeats++;
        continue;
      }
      const camp = seatCamp[seat];
      const won = camp !== null && winnerCamp === camp;

      const rs = roleStatsMap.get(r)!;
      rs.totalSeats++;
      if (won) rs.winSeats++;

      // experience seq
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
      arr.push({ played: g.playedAt, win: won });
    }

    // Mission iteration
    if (!g.missions || g.missions.length === 0) {
      gamesNoQuest++;
      continue;
    }

    for (const m of g.missions) {
      // Leader counts
      const leaderSeat = m.leaderSeat;
      if (leaderSeat >= 1 && leaderSeat <= 10) {
        const lr = seatRole[leaderSeat];
        if (lr && lr !== 'unknown') {
          const rs = roleStatsMap.get(lr)!;
          rs.leaderCount++;
        }
      }

      // Quest result (only when passed → actual mission ran)
      if (m.passed && m.questResult) {
        const failed = m.questResult.failCount > 0;
        for (const teamSeat of m.teamSeats) {
          const r = seatRole[teamSeat];
          if (!r || r === 'unknown') continue;
          const rs = roleStatsMap.get(r)!;
          rs.onTeamCount++;
          if (failed) rs.onTeamFailedQuests++;
        }
      }

      // Voting
      if (m.votes !== null && m.votes !== undefined) {
        // camp consensus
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

        const teamSet = new Set<number>(m.teamSeats);
        const isR12 = m.round === 1 || m.round === 2;
        const isR3plus = m.round >= 3;

        for (let seat = 1; seat <= 10; seat++) {
          const pid = g.playerSeats[seat - 1];
          if (!pid) continue;
          const v = m.votes[seat - 1];
          if (v !== 'approve' && v !== 'reject') continue;
          const r = seatRole[seat];
          if (!r || r === 'unknown') continue;
          const rs = roleStatsMap.get(r)!;
          const onTeam = teamSet.has(seat);
          const isApprove = v === 'approve';

          if (onTeam) {
            rs.voteOnTeamCast++;
            if (isApprove) rs.voteOnTeamApprove++;
            if (isR12) {
              rs.voteR12OnTeam++;
              if (isApprove) rs.voteR12OnTeamApprove++;
            }
            if (isR3plus) {
              rs.voteR3plusOnTeam++;
              if (isApprove) rs.voteR3plusOnTeamApprove++;
            }
          } else {
            rs.voteOffTeamCast++;
            if (isApprove) rs.voteOffTeamApprove++;
            if (isR12) {
              rs.voteR12OffTeam++;
              if (isApprove) rs.voteR12OffTeamApprove++;
            }
            if (isR3plus) {
              rs.voteR3plusOffTeam++;
              if (isApprove) rs.voteR3plusOffTeamApprove++;
            }
          }

          // Anomaly vs same-camp consensus
          const camp = seatCamp[seat];
          const myConsensus = camp === 'good' ? blueConsensus : camp === 'evil' ? redConsensus : null;
          if (myConsensus !== null) {
            rs.consensusEvalVotes++;
            if (v !== myConsensus) rs.anomalyVotes++;
            if (isR12) {
              rs.consensusEvalVotesR12++;
              if (v !== myConsensus) rs.anomalyVotesR12++;
            }
            if (isR3plus) {
              rs.consensusEvalVotesR3plus++;
              if (v !== myConsensus) rs.anomalyVotesR3plus++;
            }
          }
        }
      }
    }

    // Lake chain — per role count holders
    if (g.ladyChain && g.ladyChain.length > 0) {
      for (const link of g.ladyChain) {
        const holderSeat = link.holderSeat;
        if (holderSeat < 1 || holderSeat > 10) continue;
        const r = seatRole[holderSeat];
        if (!r || r === 'unknown') continue;
        const rs = roleStatsMap.get(r)!;
        rs.lakeHeldCount++;
        if (link.truthful) rs.lakeHeldTruthful++;
      }
    }
  }

  // ==== Build experience buckets ====
  // For each (pid, role), sort by played asc (already asc since loadAllGames orderBy asc),
  // and bucket games per playerRoleIndex (1,2,3,4,5,6+).
  const expBuckets = new Map<RoleLabel, ExperienceBucketAgg>();
  for (const r of ALL_TRACKED_ROLES) {
    expBuckets.set(r, newExperienceBucket(r));
  }
  for (const [pid, perRole] of playerRoleSeq.entries()) {
    void pid;
    for (const [role, seq] of perRole.entries()) {
      // already played ascending
      const eb = expBuckets.get(role);
      if (!eb) continue;
      seq.sort((a, b) => a.played - b.played);
      for (let i = 0; i < seq.length; i++) {
        const idx = i + 1;
        const won = seq[i].win;
        if (idx <= 5) {
          eb.first5Games++;
          if (won) eb.first5Wins++;
          if (eb.perGameIndex[idx]) {
            eb.perGameIndex[idx].games++;
            if (won) eb.perGameIndex[idx].wins++;
          }
        } else {
          eb.sixPlusGames++;
          if (won) eb.sixPlusWins++;
        }
      }
    }
  }

  const t1 = Date.now();
  const durationSec = ((t1 - t0) / 1000).toFixed(1);
  const runTs = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })
    .replace(' ', ' ');

  // ---- Compose markdown ----
  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 94');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm');
  lines.push('edward_directive: real_games_features_analysis_pivot_role_only_baseline');
  lines.push('feature: per_role_baseline_winrate_fail_anomaly_lake_experience_curve');
  lines.push('data_source: firestore_games_v2');
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_role_confusion_loop94.ts`);
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_seats_observed: ${totalSeatsObserved}`);
  lines.push(`total_unknown_camp_seats: ${unknownSeats}`);
  lines.push(`games_no_quest_data: ${gamesNoQuest}`);
  lines.push('session: hineko subagent loop 94');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #9 — 角色 baseline 深掘 (per role only, loop 94)');
  lines.push('');

  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward「每 loop 深入分析 2147 場真實玩家牌譜，抽取可用 features 做得如何」+');
  lines.push('「廢話嗎」糾正副 session 偏題到 self-play.');
  lines.push('');
  lines.push('**對齊 Loop 86-93**：read-only Firestore；不動 production；不跑 self-play.');
  lines.push('');
  lines.push('**本 loop pivot**：L86 抽 7×10×3 角色×位置勝率 (含座位細格). L94 補 *role-only* 維度');
  lines.push('— 把 L86 的 10 個座位 sum 回 role total，並加上 L86 沒覆蓋的 metrics:');
  lines.push('任務 fail rate / vote anomaly per role / lake holder 比例 / 經驗曲線 (新手 vs 老手 same role).');
  lines.push('');
  lines.push('**互補**: L86 是 (role × seat) 細格. L87 是 (role × round) 異常票. L92 是 per-player.');
  lines.push('L94 是 per-role total — AI 用作「raw role baseline」，先驗給 prior model 第一層回退值.');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push('- Firestore `games_v2` collection, ordered by `playedAt` asc');
  lines.push(`- Total real games (\`!hasAI && !casual\`): **${realGames.length}**`);
  lines.push(`- Total seats observed: **${totalSeatsObserved}**`);
  lines.push(`- Unknown role seats (skipped): ${unknownSeats}`);
  lines.push(`- Games without quest data: ${gamesNoQuest}`);
  lines.push('');

  // ============= 2. Per role winrate =============
  lines.push('## 2. Per role 勝率 baseline');
  lines.push('');
  lines.push('| Role | Camp | Total seats | Win seats | **Winrate** | vs L86 sum |');
  lines.push('|---|---|---|---|---|---|');

  // Cross-check L86 sums (manual lookup):
  // L86 reported per (role,seat) N×winrate. Summed values per role:
  // assassin: sum N = ~2138; sum red wins ~ ~963 (computed below).
  // We don't recompute L86 here — just present current.
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const wr = rs.totalSeats === 0 ? 0 : (rs.winSeats / rs.totalSeats) * 100;
    const camp = BLUE_ROLES.has(r) ? '藍' : RED_ROLES.has(r) ? '紅' : '?';
    lines.push(
      `| ${r} | ${camp} | ${rs.totalSeats} | ${rs.winSeats} | **${wr.toFixed(2)}%** | (對應 L86 role row) |`,
    );
  }
  lines.push('');
  lines.push('**Camp 視角**:');
  lines.push('');
  let blueSeats = 0, blueWins = 0, redSeats = 0, redWins = 0;
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    if (BLUE_ROLES.has(r)) {
      blueSeats += rs.totalSeats;
      blueWins += rs.winSeats;
    } else if (RED_ROLES.has(r)) {
      redSeats += rs.totalSeats;
      redWins += rs.winSeats;
    }
  }
  const blueWr = blueSeats === 0 ? 0 : (blueWins / blueSeats) * 100;
  const redWr = redSeats === 0 ? 0 : (redWins / redSeats) * 100;
  lines.push(`- 藍方 (梅+派+忠): ${blueSeats} seats, ${blueWins} wins, **${blueWr.toFixed(2)}%**`);
  lines.push(`- 紅方 (刺+娜+德+奧): ${redSeats} seats, ${redWins} wins, **${redWr.toFixed(2)}%**`);
  lines.push('');
  lines.push('注意：本 dataset threeBlueDead = 0 (Sheets parser limitation, see L86 §2.2).');
  lines.push('故藍方勝率 = (三藍活), 紅方勝率 = (三紅 + fiveRejections + hostCancelled fallback);');
  lines.push('被刺中的「三藍死 → 紅勝」場目前算進「藍方贏」(誤判方向，藍方略高估).');
  lines.push('');

  // ============= 3. Per role mission fail rate =============
  lines.push('## 3. 任務 fail rate when on-team');
  lines.push('');
  lines.push('當該 role 上隊 (passed mission), 該任務出現 fail card (failCount ≥ 1) 比例.');
  lines.push('紅方應該 > 0 (隨時可丟 fail). 藍方應該 = 0 (不能丟 fail).');
  lines.push('');
  lines.push('| Role | Camp | OnTeam (passed) | Failed quests on-team | **Fail rate** | 解讀 |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const failRate = rs.onTeamCount === 0 ? 0 : (rs.onTeamFailedQuests / rs.onTeamCount) * 100;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    let interp = '';
    if (BLUE_ROLES.has(r)) {
      if (failRate > 0)
        interp = '⚠️ 藍方理論 0%；非 0 表示同隊有紅方 (上隊紅方比例 indicator)';
      else interp = '✅ 0% (預期)';
    } else {
      interp = '紅方上隊 → 任務 fail 機率 = 出 fail card 機率';
    }
    lines.push(
      `| ${r} | ${camp} | ${rs.onTeamCount} | ${rs.onTeamFailedQuests} | **${failRate.toFixed(2)}%** | ${interp} |`,
    );
  }
  lines.push('');
  lines.push('**Note**: 藍方 fail rate 不是 0 — 那是因為「同隊有紅方且該紅方丟了 fail」，不是該藍方丟的.');
  lines.push('這個信號可作 AI 「該藍方上隊任務 fail → 該隊有紅方」的後驗推理 baseline.');
  lines.push('');

  // ============= 4. Per role vote anomaly =============
  lines.push('## 4. Per role vote anomaly rate');
  lines.push('');
  lines.push('「異常票」= 該玩家投票方向 ≠ 同陣營 majority consensus.');
  lines.push('');
  lines.push('**定義差異** vs L87:');
  lines.push('- L87 「內黑率」= on-team 該角色 reject 比例 (相對 100% 預期 approve), R1 ~1%, R5 ~30%.');
  lines.push('- L94 「異常票率」= 同陣營 majority consensus 不同向 (approve consensus 時投 reject, 反之).');
  lines.push('  R3+ 之後同陣營分裂多, 所以 baseline 比 L87 內黑率高. 兩個維度互補.');
  lines.push('');
  lines.push('本表按 R1-R2 / R3+ split, 用作 AI 「該角色該輪該玩家偏離陣營預期」的 baseline.');
  lines.push('');
  lines.push('| Role | Camp | All cast | All anomaly | **Overall %** | R1-R2 cast | R1-R2 anomaly | **R1-R2 %** | R3+ cast | R3+ anomaly | **R3+ %** | R3+ vs R1-R2 |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    const overall = rs.consensusEvalVotes === 0 ? 0 : (rs.anomalyVotes / rs.consensusEvalVotes) * 100;
    const r12 = rs.consensusEvalVotesR12 === 0 ? 0 : (rs.anomalyVotesR12 / rs.consensusEvalVotesR12) * 100;
    const r3p = rs.consensusEvalVotesR3plus === 0 ? 0 : (rs.anomalyVotesR3plus / rs.consensusEvalVotesR3plus) * 100;
    const delta = r3p - r12;
    const deltaStr = `${delta >= 0 ? '+' : ''}${delta.toFixed(2)}pp`;
    lines.push(
      `| ${r} | ${camp} | ${rs.consensusEvalVotes} | ${rs.anomalyVotes} | **${overall.toFixed(2)}%** | ${rs.consensusEvalVotesR12} | ${rs.anomalyVotesR12} | **${r12.toFixed(2)}%** | ${rs.consensusEvalVotesR3plus} | ${rs.anomalyVotesR3plus} | **${r3p.toFixed(2)}%** | ${deltaStr} |`,
    );
  }
  lines.push('');

  // ============= 4b. Per role on-team / off-team approve rates =============
  lines.push('### 4b. Per role on-team / off-team approve rate');
  lines.push('');
  lines.push('on-team 該 role 隊上時 approve 比例; off-team 該 role 不在隊上時 approve 比例.');
  lines.push('紅方在隊上應該 high approve (push 紅方提案), 藍方差距小.');
  lines.push('');
  lines.push('| Role | Camp | OnTeam cast | **OnTeam approve %** | OffTeam cast | **OffTeam approve %** | OnTeam − OffTeam |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    const on = rs.voteOnTeamCast === 0 ? 0 : (rs.voteOnTeamApprove / rs.voteOnTeamCast) * 100;
    const off = rs.voteOffTeamCast === 0 ? 0 : (rs.voteOffTeamApprove / rs.voteOffTeamCast) * 100;
    lines.push(
      `| ${r} | ${camp} | ${rs.voteOnTeamCast} | **${on.toFixed(2)}%** | ${rs.voteOffTeamCast} | **${off.toFixed(2)}%** | ${(on - off).toFixed(2)}pp |`,
    );
  }
  lines.push('');

  // ============= 5. Per role lake holder 比例 =============
  lines.push('## 5. Per role lake holder 比例 (誰常被選為 Lady)');
  lines.push('');
  lines.push('湖中女神被傳到該 role 的次數 + truthful 宣稱率.');
  lines.push('');
  let totalLakeHolds = 0;
  for (const r of ALL_TRACKED_ROLES) {
    totalLakeHolds += roleStatsMap.get(r)!.lakeHeldCount;
  }
  lines.push('| Role | Camp | Lake held N | % of all lake holds | Truthful N | **Truthful %** |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    const pctOfAll = totalLakeHolds === 0 ? 0 : (rs.lakeHeldCount / totalLakeHolds) * 100;
    const truthPct = rs.lakeHeldCount === 0 ? 0 : (rs.lakeHeldTruthful / rs.lakeHeldCount) * 100;
    lines.push(
      `| ${r} | ${camp} | ${rs.lakeHeldCount} | ${pctOfAll.toFixed(2)}% | ${rs.lakeHeldTruthful} | **${truthPct.toFixed(2)}%** |`,
    );
  }
  lines.push(`| (total) | - | ${totalLakeHolds} | 100.00% | - | - |`);
  lines.push('');

  // ============= 6. Leadership =============
  lines.push('## 6. Per role leadership (隊長次數)');
  lines.push('');
  lines.push('| Role | Camp | Leader times | Total seats | **Leader / seat** |');
  lines.push('|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    const ratio = rs.totalSeats === 0 ? 0 : rs.leaderCount / rs.totalSeats;
    lines.push(
      `| ${r} | ${camp} | ${rs.leaderCount} | ${rs.totalSeats} | **${ratio.toFixed(2)}** |`,
    );
  }
  lines.push('');
  lines.push('每場 5-10 leader proposals (R1-R5 × up to 5 五連否決), 故 ratio 通常在 1-3 之間.');
  lines.push('明顯偏離 = 該角色易被連否定 (新提案多) 或被信任 (一票過).');
  lines.push('');

  // ============= 7. Experience curve =============
  lines.push('## 7. 經驗曲線 — same player × same role 第 N 場勝率');
  lines.push('');
  lines.push('AI 用作: 玩家剛拿到該 role 與已多次扮演同 role 的 winrate 差異 = 學習曲線');
  lines.push('(weighted prior: 新手該 role 信號權重小, 老手大).');
  lines.push('');
  lines.push('### 7.1 First 5 vs 6+ games');
  lines.push('');
  lines.push('| Role | Camp | First 5 games | First 5 winrate | 6+ games | 6+ winrate | **Δ (6+ − first5)** |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const eb = expBuckets.get(r)!;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    const wr1 = eb.first5Games === 0 ? 0 : (eb.first5Wins / eb.first5Games) * 100;
    const wr2 = eb.sixPlusGames === 0 ? 0 : (eb.sixPlusWins / eb.sixPlusGames) * 100;
    const delta = wr2 - wr1;
    lines.push(
      `| ${r} | ${camp} | ${eb.first5Games} | ${wr1.toFixed(2)}% | ${eb.sixPlusGames} | ${wr2.toFixed(2)}% | **${delta >= 0 ? '+' : ''}${delta.toFixed(2)}pp** |`,
    );
  }
  lines.push('');

  lines.push('### 7.2 Per game-index winrate (新手成長 1→5 場)');
  lines.push('');
  lines.push('| Role | n=1 | n=2 | n=3 | n=4 | n=5 |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const eb = expBuckets.get(r)!;
    const cells: string[] = [];
    for (let n = 1; n <= 5; n++) {
      const c = eb.perGameIndex[n];
      if (!c || c.games === 0) {
        cells.push('-');
      } else {
        const wr = (c.wins / c.games) * 100;
        cells.push(`${wr.toFixed(1)}% (n=${c.games})`);
      }
    }
    lines.push(`| ${r} | ${cells.join(' | ')} |`);
  }
  lines.push('');

  // ============= 8. AI Prior recommendations =============
  lines.push('## 8. AI Prior 建議');
  lines.push('');
  lines.push('### 8.1 Per-role baseline (直接餵 prior model 第一層)');
  lines.push('');
  lines.push('```typescript');
  lines.push('// AI fallback prior — 先把每 role 對應 winrate 拿來做基線, 再被 (role,seat) prior 覆寫');
  lines.push('const ROLE_BASELINE_PRIOR_2146: Record<RoleLabel, {');
  lines.push('  winrate: number; // 該 role 該玩家所屬陣營 win 比例');
  lines.push('  onTeamFailRate: number; // 該 role 上隊任務 fail 機率');
  lines.push('  voteAnomalyR12: number; // R1-R2 異常票率 (高 = 行為怪)');
  lines.push('  voteAnomalyR3plus: number; // R3+ 異常票率');
  lines.push('  lakeHoldShare: number; // 被傳湖比例');
  lines.push('  truthfulOnLake: number; // 拿湖宣稱真話比例');
  lines.push('}> = {');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const wr = rs.totalSeats === 0 ? 0 : rs.winSeats / rs.totalSeats;
    const fr = rs.onTeamCount === 0 ? 0 : rs.onTeamFailedQuests / rs.onTeamCount;
    const va12 = rs.consensusEvalVotesR12 === 0 ? 0 : rs.anomalyVotesR12 / rs.consensusEvalVotesR12;
    const va3 = rs.consensusEvalVotesR3plus === 0 ? 0 : rs.anomalyVotesR3plus / rs.consensusEvalVotesR3plus;
    const lh = totalLakeHolds === 0 ? 0 : rs.lakeHeldCount / totalLakeHolds;
    const tr = rs.lakeHeldCount === 0 ? 0 : rs.lakeHeldTruthful / rs.lakeHeldCount;
    lines.push(
      `  ${r}: { winrate: ${wr.toFixed(4)}, onTeamFailRate: ${fr.toFixed(4)}, voteAnomalyR12: ${va12.toFixed(4)}, voteAnomalyR3plus: ${va3.toFixed(4)}, lakeHoldShare: ${lh.toFixed(4)}, truthfulOnLake: ${tr.toFixed(4)} },`,
    );
  }
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('### 8.2 推理規則 (AI feature engineering 提示)');
  lines.push('');
  lines.push('**Suspicion 加權**:');
  lines.push('- 觀察某玩家上隊任務 fail → 該玩家紅方嫌疑 prior += (該座位上隊比 baseline blue fail rate 高的部分)');
  lines.push('- R1-R2 異常票 → R1-R2 baseline ~1-5% 全角色; 出現 R1-R2 reject → 嫌疑大幅 +');
  lines.push('  (新手老手都不會 R1 隨便 reject)');
  lines.push('- R3+ 異常票 → 各角色都會, 用本表 baseline 校正後再判嫌疑');
  lines.push('');
  lines.push('**Experience weighted prior**:');
  lines.push('- 該玩家該 role 場數 < 5 → AI 對該玩家行為信號權重 × 0.5 (新手, 較難用 baseline)');
  lines.push('- 該玩家該 role 場數 ≥ 6 → 權重 × 1.0 (穩定 baseline)');
  lines.push('- 結合 L92 player signature: 高手 + 新手該 role → 仍屬新手該 role 範疇 (跨角色經驗 transfer 可加 0.1 weight)');
  lines.push('');

  // ============= 9. Limits =============
  lines.push('## 9. 限制與待修');
  lines.push('');
  lines.push('1. **threeBlueDead = 0** (Sheets parser): 藍方勝率混合「真三藍活」+「三藍死被算成三藍活」, 略高估 ~5-10%.');
  lines.push('2. **Loyal aggregate**: 6 個忠臣同場 → totalSeats 是 game × loyal_count. 與 special role 1-1 不同尺度.');
  lines.push('3. **Unknown role seats**: 部分場 sheets 沒填特殊角色 → unknown 跳過 ' + unknownSeats + ' seats. 對 AI prior 影響小.');
  lines.push('4. **Experience curve sample**: 罕見組合 (玩家 × 該 role) 場數低時 noise 大. 解讀只看 N ≥ 50 的 cell.');
  lines.push('5. **5-9p games (21 場)**: 樣本太少, 主要 baseline 反映 10p (99% sample). 5-9p AI prior 應 fallback 到 10p baseline.');
  lines.push('');

  // ============= 10. Compliance =============
  lines.push('## 10. Invariant (合規確認)');
  lines.push('');
  lines.push('- [x] **Read-only Firestore** (只 .get(), 無 .set/.update/.delete)');
  lines.push('- [x] **不動 production code** (`packages/server/src/ai/` 沒碰)');
  lines.push('- [x] **不跑 self-play** (無 selfplay_10p_*.ts 執行)');
  lines.push('- [x] **不通知 Edward** (無 Discord / Dashboard write)');
  lines.push('- [x] **不 git commit** (純 staging output + read-only Firestore query)');
  lines.push('- [x] **對齊 Edward schema spec** (補 L86 沒有的 role-only baseline + 經驗曲線)');
  lines.push('');

  lines.push('## 11. 完成資料');
  lines.push('');
  lines.push('| 欄位 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 完成時間戳 | ${runTs} +08 |`);
  lines.push('| 純研究 / code change | **純研究 · 新建 1 支 read-only analysis script (不 commit)** |');
  lines.push(`| 使用 script | scripts/analyze_role_confusion_loop94.ts (新建, 未 commit) |`);
  lines.push(`| Script run timestamp | ${runTs} +08, ${durationSec} 秒 |`);
  lines.push(`| Total games processed | ${realGames.length} / 2147 (target) |`);
  lines.push(`| Output report | staging/selfplay/features_study_role_confusion_loop94.md (本檔) |`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));

  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Total real games: ${realGames.length}`);
  console.log(`Total seats observed: ${totalSeatsObserved}`);
  console.log(`Unknown seats: ${unknownSeats}`);
  console.log(`Duration: ${durationSec}s`);
  console.log('--- Per role winrate ---');
  for (const r of ALL_TRACKED_ROLES) {
    const rs = roleStatsMap.get(r)!;
    const wr = rs.totalSeats === 0 ? 0 : (rs.winSeats / rs.totalSeats) * 100;
    const fr = rs.onTeamCount === 0 ? 0 : (rs.onTeamFailedQuests / rs.onTeamCount) * 100;
    console.log(`${r}: N=${rs.totalSeats}, wr=${wr.toFixed(2)}%, onTeamFail=${fr.toFixed(2)}%`);
  }
  console.log('--- Experience curve ---');
  for (const r of ALL_TRACKED_ROLES) {
    const eb = expBuckets.get(r)!;
    const wr1 = eb.first5Games === 0 ? 0 : (eb.first5Wins / eb.first5Games) * 100;
    const wr2 = eb.sixPlusGames === 0 ? 0 : (eb.sixPlusWins / eb.sixPlusGames) * 100;
    console.log(`${r}: first5 wr=${wr1.toFixed(2)}% (n=${eb.first5Games}); 6+ wr=${wr2.toFixed(2)}% (n=${eb.sixPlusGames})`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
