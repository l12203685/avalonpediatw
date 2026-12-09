/**
 * Loop 103 — Per (player × role) experience × winrate 深度分析.
 *
 * Edward directive: 真實玩家 2147 場深掘 — L92 player tier (overall winrate);
 * L94 role baseline + 紅方 +3-4pp first-5 vs 6+ learning curve hint.
 * L103 deep dive: per-role experience buckets (1-5 / 6-20 / 21-50 / 50+) 細粒度
 * 學習 curve, 揭哪 role 學習最陡 / 最平, AI 可用 per-player-per-role experience prior.
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_role_experience_loop103.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
  CampV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_role_experience_loop103.md`;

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

type BucketKey = '1-5' | '6-20' | '21-50' | '50+';
const BUCKETS: BucketKey[] = ['1-5', '6-20', '21-50', '50+'];

function bucketOf(playerRoleIdx: number): BucketKey {
  if (playerRoleIdx <= 5) return '1-5';
  if (playerRoleIdx <= 20) return '6-20';
  if (playerRoleIdx <= 50) return '21-50';
  return '50+';
}

interface BucketAgg {
  games: number;
  wins: number;
}

interface RoleExperienceAgg {
  role: RoleLabel;
  buckets: Record<BucketKey, BucketAgg>;
  // Distinct players who reached each bucket at least once
  playersInBucket: Record<BucketKey, Set<string>>;
  // Per-game-index for n=1..10 (more granular than L94 n=1..5)
  perGameIndex: Record<number, BucketAgg>;
}

function newRoleExperienceAgg(role: RoleLabel): RoleExperienceAgg {
  const buckets: Record<BucketKey, BucketAgg> = {
    '1-5': { games: 0, wins: 0 },
    '6-20': { games: 0, wins: 0 },
    '21-50': { games: 0, wins: 0 },
    '50+': { games: 0, wins: 0 },
  };
  const playersInBucket: Record<BucketKey, Set<string>> = {
    '1-5': new Set(),
    '6-20': new Set(),
    '21-50': new Set(),
    '50+': new Set(),
  };
  const perGameIndex: Record<number, BucketAgg> = {};
  for (let i = 1; i <= 10; i++) {
    perGameIndex[i] = { games: 0, wins: 0 };
  }
  return { role, buckets, playersInBucket, perGameIndex };
}

interface PlayerRoleSummary {
  playerId: string;
  role: RoleLabel;
  totalGames: number;
  totalWins: number;
  // Per bucket attribution
  perBucket: Record<BucketKey, BucketAgg>;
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

async function main() {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  // Per (playerId, role) sequence (sorted by playedAt asc — already asc from query).
  const playerRoleSeq = new Map<string, Map<RoleLabel, Array<{ played: number; win: boolean }>>>();

  let totalSeatsObserved = 0;
  let unknownSeats = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const roles = g.finalResult.roles;
    const winnerCamp = g.finalResult.winnerCamp;

    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const r = deriveRoleLabel(seat, roles, playerCount);
      totalSeatsObserved++;
      if (r === 'unknown') {
        unknownSeats++;
        continue;
      }
      const camp = campOf(r);
      const won = camp !== null && winnerCamp === camp;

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
  }

  // Per-role experience aggregates
  const roleExpAgg = new Map<RoleLabel, RoleExperienceAgg>();
  for (const r of ALL_TRACKED_ROLES) {
    roleExpAgg.set(r, newRoleExperienceAgg(r));
  }

  // Per (player, role) summary (for top-tier interaction)
  const playerRoleSummaries: PlayerRoleSummary[] = [];

  for (const [pid, perRole] of playerRoleSeq.entries()) {
    for (const [role, seq] of perRole.entries()) {
      seq.sort((a, b) => a.played - b.played);

      const summary: PlayerRoleSummary = {
        playerId: pid,
        role,
        totalGames: seq.length,
        totalWins: seq.filter((x) => x.win).length,
        perBucket: {
          '1-5': { games: 0, wins: 0 },
          '6-20': { games: 0, wins: 0 },
          '21-50': { games: 0, wins: 0 },
          '50+': { games: 0, wins: 0 },
        },
      };

      const agg = roleExpAgg.get(role)!;
      for (let i = 0; i < seq.length; i++) {
        const idx = i + 1;
        const won = seq[i].win;
        const bk = bucketOf(idx);

        // Bucket aggregate
        agg.buckets[bk].games++;
        if (won) agg.buckets[bk].wins++;
        agg.playersInBucket[bk].add(pid);

        // Per-player-role bucket
        summary.perBucket[bk].games++;
        if (won) summary.perBucket[bk].wins++;

        // Per-game-index n=1..10
        if (idx >= 1 && idx <= 10) {
          agg.perGameIndex[idx].games++;
          if (won) agg.perGameIndex[idx].wins++;
        }
      }

      playerRoleSummaries.push(summary);
    }
  }

  // Players who reached 50+ in some role
  const playersWithDeepRole = new Map<RoleLabel, Array<{ pid: string; n: number; w: number }>>();
  for (const r of ALL_TRACKED_ROLES) {
    playersWithDeepRole.set(r, []);
  }
  for (const summary of playerRoleSummaries) {
    if (summary.totalGames >= 50) {
      playersWithDeepRole.get(summary.role)!.push({
        pid: summary.playerId,
        n: summary.totalGames,
        w: summary.totalWins,
      });
    }
  }

  const t1 = Date.now();
  const durationSec = ((t1 - t0) / 1000).toFixed(1);
  const runTs = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })
    .replace(' ', ' ');

  // -------- Compose markdown --------
  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 103');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm');
  lines.push('edward_directive: real_games_features_pivot_role_experience_deep_dive');
  lines.push('feature: per_player_per_role_experience_buckets_winrate_curve');
  lines.push('data_source: firestore_games_v2');
  lines.push('script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_role_experience_loop103.ts');
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_seats_observed: ${totalSeatsObserved}`);
  lines.push(`total_unknown_role_seats: ${unknownSeats}`);
  lines.push('session: hineko subagent loop 103');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #13 — Per (player × role) experience × winrate (loop 103)');
  lines.push('');

  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward「每 loop 深入分析 2147 場真實玩家牌譜，抽取可用 features 做得如何」.');
  lines.push('');
  lines.push('**前置 baseline**:');
  lines.push('- L92 (player tier): top 25% 53.32% vs bottom 25% 40.94% (Δ +12.38pp). overall winrate.');
  lines.push('- L94 (role baseline + first-5 vs 6+ hint): 紅方 first-5 vs 6+ winrate Δ +3-4pp;');
  lines.push('  藍方 merlin/loyal Δ -0.77/-2.61pp (反向); percival +2.41pp.');
  lines.push('');
  lines.push('**本 loop 深掘**: 把 L94 的 first5 / 6+ 二段 split 拆成 4 個 buckets:');
  lines.push('1-5 / 6-20 / 21-50 / 50+. 揭哪 role 學習 curve 最陡, 哪 role 最平,');
  lines.push('以及深資老手 (50+ same role) winrate 與新手差多少. AI 可用作 per-(player, role)');
  lines.push('experience-weighted prior, 而非只用 player overall tier 或 role baseline 二選一.');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push('- Firestore `games_v2` collection, ordered by `playedAt` asc');
  lines.push(`- Total real games (\`!hasAI && !casual\`): **${realGames.length}**`);
  lines.push(`- Total seats observed: **${totalSeatsObserved}**`);
  lines.push(`- Unknown role seats (skipped): ${unknownSeats}`);
  lines.push('');
  lines.push('**Bucket 定義** (per (playerId, role) cumulative game count):');
  lines.push('- `1-5`: 該玩家該 role 第 1 至第 5 場 (新手期)');
  lines.push('- `6-20`: 第 6 至第 20 場 (穩定期入門)');
  lines.push('- `21-50`: 第 21 至第 50 場 (中堅)');
  lines.push('- `50+`: 第 51 場起 (深資老手, 該 role baseline 最穩定)');
  lines.push('');

  // -------- 2. Per (player, role) games count distribution --------
  lines.push('## 2. Per (player × role) games count distribution');
  lines.push('');
  lines.push('每位玩家在每個 role 累計幾場? 多少 (player × role) pair 有 50+ 場?');
  lines.push('');

  // Distribution of total games per (pid, role)
  const distBuckets: Record<string, number> = { '1': 0, '2-5': 0, '6-20': 0, '21-50': 0, '50+': 0 };
  for (const summary of playerRoleSummaries) {
    if (summary.totalGames === 1) distBuckets['1']++;
    else if (summary.totalGames <= 5) distBuckets['2-5']++;
    else if (summary.totalGames <= 20) distBuckets['6-20']++;
    else if (summary.totalGames <= 50) distBuckets['21-50']++;
    else distBuckets['50+']++;
  }
  lines.push('| Cumulative games | (player × role) pairs | % |');
  lines.push('|---|---|---|');
  const totalPairs = playerRoleSummaries.length;
  for (const k of ['1', '2-5', '6-20', '21-50', '50+']) {
    const c = distBuckets[k];
    const pct = totalPairs === 0 ? 0 : (c / totalPairs) * 100;
    lines.push(`| ${k} | ${c} | ${pct.toFixed(2)}% |`);
  }
  lines.push(`| **(total)** | **${totalPairs}** | 100.00% |`);
  lines.push('');

  // -------- 3. Per role × bucket winrate (核心發現) --------
  lines.push('## 3. Per role × bucket winrate (學習 curve 細粒度)');
  lines.push('');
  lines.push('表頭欄: 該 role 在該 bucket 的「總場次 / 總勝場 / **winrate**」');
  lines.push('');
  lines.push('| Role | Camp | 1-5 (G/W/WR) | 6-20 (G/W/WR) | 21-50 (G/W/WR) | 50+ (G/W/WR) | **Curve slope (50+ − 1-5)** |');
  lines.push('|---|---|---|---|---|---|---|');

  function fmtBucket(b: BucketAgg): string {
    if (b.games === 0) return '- / - / -';
    const wr = (b.wins / b.games) * 100;
    return `${b.games} / ${b.wins} / **${wr.toFixed(2)}%**`;
  }

  // Collect curve slopes for ranking
  const slopes: Array<{ role: RoleLabel; slope: number; first5Wr: number; bigWr: number; firstN: number; bigN: number }> = [];
  for (const r of ALL_TRACKED_ROLES) {
    const agg = roleExpAgg.get(r)!;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    const b1 = agg.buckets['1-5'];
    const b2 = agg.buckets['6-20'];
    const b3 = agg.buckets['21-50'];
    const b4 = agg.buckets['50+'];
    const wr1 = b1.games === 0 ? 0 : (b1.wins / b1.games) * 100;
    const wr4 = b4.games === 0 ? 0 : (b4.wins / b4.games) * 100;
    const slope = wr4 - wr1;
    slopes.push({ role: r, slope, first5Wr: wr1, bigWr: wr4, firstN: b1.games, bigN: b4.games });
    const slopeStr = `${slope >= 0 ? '+' : ''}${slope.toFixed(2)}pp`;
    lines.push(
      `| ${r} | ${camp} | ${fmtBucket(b1)} | ${fmtBucket(b2)} | ${fmtBucket(b3)} | ${fmtBucket(b4)} | **${slopeStr}** |`,
    );
  }
  lines.push('');

  // -------- 4. Curve ranking (核心 insight) --------
  lines.push('## 4. 學習 curve ranking (slope = 50+ winrate − 1-5 winrate)');
  lines.push('');
  lines.push('**Slope 越大 → 該 role 學習曲線越陡 (新手 vs 老手 winrate 差距大)**');
  lines.push('**Slope 越小 / 負值 → 該 role 學習曲線最平 (新手老手 winrate 差不多, 或新手反而高)**');
  lines.push('');
  const sortedSlopes = [...slopes].sort((a, b) => b.slope - a.slope);
  lines.push('| Rank | Role | Camp | 1-5 winrate | 50+ winrate | **Slope** | 1-5 N | 50+ N | 解讀 |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  let rank = 1;
  for (const s of sortedSlopes) {
    const camp = BLUE_ROLES.has(s.role) ? '藍' : '紅';
    let interp = '';
    if (s.slope >= 5) interp = '⬆️ 陡 — 經驗加成大';
    else if (s.slope >= 1) interp = '↗️ 微升 — 有經驗加成';
    else if (s.slope >= -1) interp = '➡️ 平 — 經驗影響小';
    else interp = '⬇️ 反 — 老手反而 winrate 低 (sample 偏差? hard role?)';
    const slopeStr = `${s.slope >= 0 ? '+' : ''}${s.slope.toFixed(2)}pp`;
    lines.push(
      `| ${rank} | ${s.role} | ${camp} | ${s.first5Wr.toFixed(2)}% | ${s.bigWr.toFixed(2)}% | **${slopeStr}** | ${s.firstN} | ${s.bigN} | ${interp} |`,
    );
    rank++;
  }
  lines.push('');

  // -------- 5. Per game index n=1..10 (granular newbie curve) --------
  lines.push('## 5. Per game-index n=1..10 winrate (新手成長 1→10 場細粒度)');
  lines.push('');
  lines.push('L94 只看 n=1..5; L103 補 n=6..10 (穩定期入門前段).');
  lines.push('');
  lines.push('| Role | n=1 | n=2 | n=3 | n=4 | n=5 | n=6 | n=7 | n=8 | n=9 | n=10 |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const agg = roleExpAgg.get(r)!;
    const cells: string[] = [];
    for (let n = 1; n <= 10; n++) {
      const c = agg.perGameIndex[n];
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

  // -------- 6. Bucket player counts --------
  lines.push('## 6. Bucket distinct players (該 bucket 有多少不同玩家貢獻)');
  lines.push('');
  lines.push('Bucket 50+ 的場次都是少數人提供 (如 unknown / Sin / HAO 等深資). 看 distinct count 防止 sample bias.');
  lines.push('');
  lines.push('| Role | 1-5 distinct players | 6-20 | 21-50 | 50+ |');
  lines.push('|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const agg = roleExpAgg.get(r)!;
    lines.push(
      `| ${r} | ${agg.playersInBucket['1-5'].size} | ${agg.playersInBucket['6-20'].size} | ${agg.playersInBucket['21-50'].size} | ${agg.playersInBucket['50+'].size} |`,
    );
  }
  lines.push('');

  // -------- 7. Top deep players per role --------
  lines.push('## 7. Top deep players per role (累計 ≥ 50 場 same role)');
  lines.push('');
  lines.push('哪些玩家在哪個 role 累積最深? 該 player × role 組合的 winrate 是多少?');
  lines.push('');
  for (const r of ALL_TRACKED_ROLES) {
    const lst = playersWithDeepRole.get(r)!;
    lst.sort((a, b) => b.n - a.n);
    if (lst.length === 0) continue;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    lines.push(`### ${r} (${camp})`);
    lines.push('');
    lines.push('| playerId | Games (this role) | Wins | Winrate |');
    lines.push('|---|---|---|---|');
    for (const e of lst.slice(0, 15)) {
      const wr = (e.w / e.n) * 100;
      lines.push(`| \`${e.pid}\` | ${e.n} | ${e.w} | ${wr.toFixed(2)}% |`);
    }
    lines.push('');
  }

  // -------- 8. 對比 L94 first-5 vs 6+ baseline --------
  lines.push('## 8. 對比 L94 first-5 vs 6+ (深掘後校正)');
  lines.push('');
  lines.push('L94 把全部 6+ 都歸一桶 → 沒區分 6-20 / 21-50 / 50+ 之間的 winrate 變化.');
  lines.push('L103 拆 3 個深桶後可看出: 紅方 +3-4pp 是均勻提升, 還是某 sub-bucket 帶動?');
  lines.push('');
  lines.push('| Role | Camp | L94 first-5 WR | L103 1-5 WR (cross-check) | L94 6+ WR | L103 6-20 WR | L103 21-50 WR | L103 50+ WR | 6-20 vs 50+ |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  // L94 reference values (from features_study_role_confusion_loop94.md table 7.1)
  const L94_FIRST5: Record<RoleLabel, number> = {
    merlin: 54.46, percival: 51.87, loyal: 56.29,
    assassin: 43.65, morgana: 43.00, mordred: 43.13, oberon: 46.45,
    unknown: 0,
  };
  const L94_SIXPLUS: Record<RoleLabel, number> = {
    merlin: 53.69, percival: 54.28, loyal: 53.68,
    assassin: 46.68, morgana: 46.87, mordred: 46.81, oberon: 46.16,
    unknown: 0,
  };
  for (const r of ALL_TRACKED_ROLES) {
    const agg = roleExpAgg.get(r)!;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    const wr15 = agg.buckets['1-5'].games === 0 ? 0 : (agg.buckets['1-5'].wins / agg.buckets['1-5'].games) * 100;
    const wr620 = agg.buckets['6-20'].games === 0 ? 0 : (agg.buckets['6-20'].wins / agg.buckets['6-20'].games) * 100;
    const wr2150 = agg.buckets['21-50'].games === 0 ? 0 : (agg.buckets['21-50'].wins / agg.buckets['21-50'].games) * 100;
    const wr50p = agg.buckets['50+'].games === 0 ? 0 : (agg.buckets['50+'].wins / agg.buckets['50+'].games) * 100;
    const subDelta = wr50p - wr620;
    lines.push(
      `| ${r} | ${camp} | ${L94_FIRST5[r].toFixed(2)}% | ${wr15.toFixed(2)}% | ${L94_SIXPLUS[r].toFixed(2)}% | ${wr620.toFixed(2)}% | ${wr2150.toFixed(2)}% | ${wr50p.toFixed(2)}% | ${subDelta >= 0 ? '+' : ''}${subDelta.toFixed(2)}pp |`,
    );
  }
  lines.push('');

  // -------- 9. AI Prior --------
  lines.push('## 9. AI Prior (per-player-per-role experience-weighted)');
  lines.push('');
  lines.push('### 9.1 Per-role bucket winrate prior');
  lines.push('');
  lines.push('```typescript');
  lines.push('// Loop 103 — per (player, role) experience bucket prior');
  lines.push('// AI 用作: 知道某 pid 該 role 累積場數後, fallback 到該 role 該 bucket baseline');
  lines.push('// (而非只用 L94 first5/6+ 二段或 L92 player overall tier)');
  lines.push('export type ExpBucket = "1-5" | "6-20" | "21-50" | "50+";');
  lines.push('');
  lines.push('export const ROLE_EXPERIENCE_BUCKET_PRIOR_2146: Record<RoleLabel, Record<ExpBucket, {');
  lines.push('  games: number;');
  lines.push('  wins: number;');
  lines.push('  winrate: number;');
  lines.push('}>> = {');
  for (const r of ALL_TRACKED_ROLES) {
    const agg = roleExpAgg.get(r)!;
    lines.push(`  ${r}: {`);
    for (const bk of BUCKETS) {
      const b = agg.buckets[bk];
      const wr = b.games === 0 ? 0 : b.wins / b.games;
      lines.push(`    "${bk}": { games: ${b.games}, wins: ${b.wins}, winrate: ${wr.toFixed(4)} },`);
    }
    lines.push('  },');
  }
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('### 9.2 推理規則 (AI feature engineering 提示)');
  lines.push('');
  lines.push('**Lookup 順序** (per (playerId, role)):');
  lines.push('1. 該 (pid, role) 累計場數 `n` → 落到 bucket B');
  lines.push('2. 若 B = "50+" → 該 player 該 role 已是深資, 用其個人該 role winrate (high confidence)');
  lines.push('3. 若 B = "21-50" → 中堅, 個人 winrate × 0.7 + bucket baseline × 0.3');
  lines.push('4. 若 B = "6-20" → 入門期, 個人 winrate × 0.4 + bucket baseline × 0.6');
  lines.push('5. 若 B = "1-5" → 新手該 role, 個人 winrate × 0.1 + bucket baseline × 0.9 (or 直接用 bucket baseline)');
  lines.push('6. 完全沒玩過該 role (n=0) → 用 L94 ROLE_BASELINE_PRIOR_2146 fallback');
  lines.push('');
  lines.push('**Per role 學習 curve 應用** (見表 4 ranking):');
  lines.push('- 陡 curve role (slope ≥ 5pp): AI 對該 (pid, role) 的 1-5 場行為「不可信任 baseline」, 必須用 bucket baseline');
  lines.push('- 平 curve role (slope -1 ~ +1pp): 1-5 vs 50+ winrate 差不多, AI 可直接用個人 winrate (即使 N 小)');
  lines.push('- 反 curve role (slope < -1pp): sample bias warning — 看 50+ N 是否太少 / 該 role 是否「老手只挑場」造成的逆 selection');
  lines.push('');

  // -------- 10. Limits --------
  lines.push('## 10. 限制與待修');
  lines.push('');
  lines.push('1. **threeBlueDead = 0** (Sheets parser, L86 已記): 藍方 winrate 略高估 ~5-10%; 跨 bucket 比較相對可比.');
  lines.push('2. **Loyal aggregate**: 6 個忠臣同場 → loyal pairs 數量遠大於其他. winrate 可比, 但 distinct players 數比例需注意.');
  lines.push('3. **`sheets:unknown` 大組合**: unknown player_id 是 sheets 沒填名的合併桶, 該 (unknown, role) 場數會非常大 (千場級), 會主導 50+ bucket. 看表 7 top deep players 確認分布.');
  lines.push('4. **50+ bucket sample bias**: 只有少數人 (top tier per role) 提供 50+ 樣本. winrate 可能 confound「該 player 本身強」+「該 role 經驗加成」, 不易拆乾淨.');
  lines.push('5. **Per game-index n=10 樣本**: n=10 cells 樣本通常少 (~30-50). 解讀方向, 不解讀絕對值.');
  lines.push('');

  // -------- 11. Compliance --------
  lines.push('## 11. Invariant (合規確認)');
  lines.push('');
  lines.push('- [x] **Read-only Firestore** (只 .get(), 無 .set/.update/.delete)');
  lines.push('- [x] **不動 production code** (`packages/server/src/ai/` 沒碰)');
  lines.push('- [x] **不跑 self-play** (無 selfplay_10p_*.ts 執行)');
  lines.push('- [x] **不通知 Edward** (無 Discord / Dashboard write)');
  lines.push('- [x] **不 git commit** (純 staging output + read-only Firestore query)');
  lines.push('- [x] **對齊 Edward directive** (補 L92 + L94 沒覆蓋的 per-(player, role) experience bucket)');
  lines.push('');

  lines.push('## 12. 完成資料');
  lines.push('');
  lines.push('| 欄位 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 完成時間戳 | ${runTs} +08 |`);
  lines.push('| 純研究 / code change | **純研究 · 新建 1 支 read-only analysis script (不 commit)** |');
  lines.push('| 使用 script | scripts/analyze_role_experience_loop103.ts (新建, 未 commit) |');
  lines.push(`| Script run timestamp | ${runTs} +08, ${durationSec} 秒 |`);
  lines.push(`| Total games processed | ${realGames.length} / 2147 (target) |`);
  lines.push(`| Total (player × role) pairs | ${totalPairs} |`);
  lines.push(`| Output report | staging/selfplay/features_study_role_experience_loop103.md (本檔) |`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));

  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Total real games: ${realGames.length}`);
  console.log(`Total seats observed: ${totalSeatsObserved}`);
  console.log(`Unknown seats: ${unknownSeats}`);
  console.log(`Total (player × role) pairs: ${totalPairs}`);
  console.log(`Duration: ${durationSec}s`);
  console.log('--- Per role bucket winrate ---');
  for (const r of ALL_TRACKED_ROLES) {
    const agg = roleExpAgg.get(r)!;
    const parts: string[] = [];
    for (const bk of BUCKETS) {
      const b = agg.buckets[bk];
      const wr = b.games === 0 ? 0 : (b.wins / b.games) * 100;
      parts.push(`${bk}: ${wr.toFixed(1)}% (n=${b.games})`);
    }
    console.log(`${r}: ${parts.join(' | ')}`);
  }
  console.log('--- Curve slope ranking ---');
  const sortedSlopes2 = [...slopes].sort((a, b) => b.slope - a.slope);
  for (const s of sortedSlopes2) {
    console.log(`${s.role}: 1-5=${s.first5Wr.toFixed(2)}% → 50+=${s.bigWr.toFixed(2)}% (slope ${s.slope >= 0 ? '+' : ''}${s.slope.toFixed(2)}pp)`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
