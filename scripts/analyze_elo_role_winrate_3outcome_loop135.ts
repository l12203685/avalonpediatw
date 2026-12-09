/**
 * Loop 135 — ELO bucket × role × 3-outcome split.
 *
 * Hypothesis: 高 ELO 玩家當紅方 vs 藍方 winrate 差異大 (高手知道紅方該打信息戰).
 *             低 ELO 反向 (低手紅方亂打輸多, 藍方佔人數多被帶贏多).
 *
 * 測法: ELO 區段 × 7 角色 × 3-outcome → table
 * 給 AI bot 排座 / 誤導對手 強度 baseline.
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_elo_role_winrate_3outcome_loop135.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_elo_role_winrate_3outcome_loop135.md`;

type RoleLabel = 'merlin' | 'percival' | 'loyal' | 'assassin' | 'morgana' | 'mordred' | 'oberon' | 'unknown';
type OutcomeKey = 'three_red' | 'three_blue_alive' | 'three_blue_dead';
type EloBucket = 'low' | 'mid' | 'high';

const BLUE_ROLES = new Set<RoleLabel>(['merlin', 'percival', 'loyal']);
const RED_ROLES = new Set<RoleLabel>(['assassin', 'morgana', 'mordred', 'oberon']);

const STARTING_ELO = 1000;
const K_FACTOR = 20;

function classifyOutcome(winReason: string): OutcomeKey {
  if (winReason === 'threeRed') return 'three_red';
  if (winReason === 'threeBlue_merlinKilled') return 'three_blue_dead';
  return 'three_blue_alive';
}

// Bucket boundaries set dynamically based on actual ELO distribution (terciles).
// Proxy ELO with K=20 has narrow range, so fixed 1100/1300 collapses all to 'low'.
let ELO_LOW_THRESHOLD = 1100;
let ELO_HIGH_THRESHOLD = 1300;

function setEloThresholds(p33: number, p67: number): void {
  ELO_LOW_THRESHOLD = p33;
  ELO_HIGH_THRESHOLD = p67;
}

function eloBucketOf(elo: number): EloBucket {
  if (elo < ELO_LOW_THRESHOLD) return 'low';
  if (elo < ELO_HIGH_THRESHOLD) return 'mid';
  return 'high';
}

function expectedScore(eloA: number, eloB: number): number {
  return 1 / (1 + Math.pow(10, (eloB - eloA) / 400));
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
  for (const s of playerSeats) if (s !== '') c++;
  return c;
}

function deriveRoleLabel(seat: number, roles: RolesV2): RoleLabel {
  if (roles.merlin === seat) return 'merlin';
  if (roles.percival === seat) return 'percival';
  if (roles.assassin === seat) return 'assassin';
  if (roles.morgana === seat) return 'morgana';
  if (roles.mordred === seat) return 'mordred';
  if (roles.oberon === seat) return 'oberon';
  return 'loyal';
}

interface PlayerEloHistory {
  finalElo: number;
  totalGames: number;
}

async function main(): Promise<void> {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame).sort((a, b) => a.playedAt - b.playedAt);

  // Pass 0: replay games to capture seat-time ELO samples for bucketing
  {
    const tmpHist = new Map<string, { finalElo: number; totalGames: number }>();
    const eloSamples: number[] = [];
    for (const g of realGames) {
      const winnerCamp = g.finalResult.winnerCamp;
      const roles = g.finalResult.roles;
      const playerCount = getPlayerCount(g.playerSeats);
      const playerSeats = g.playerSeats;
      interface SeatTmp { pid: string; camp: 'good' | 'evil' | null; elo: number; won: boolean; }
      const seats: SeatTmp[] = [];
      for (let s = 1; s <= playerCount; s++) {
        const pid = playerSeats[s - 1];
        if (pid === undefined || pid === '') continue;
        const role = deriveRoleLabel(s, roles);
        const camp = BLUE_ROLES.has(role) ? 'good' as const : RED_ROLES.has(role) ? 'evil' as const : null;
        let h = tmpHist.get(pid);
        if (!h) {
          h = { finalElo: STARTING_ELO, totalGames: 0 };
          tmpHist.set(pid, h);
        }
        const won = (camp === 'good' && winnerCamp === 'good') || (camp === 'evil' && winnerCamp === 'evil');
        seats.push({ pid, camp, elo: h.finalElo, won });
        if (camp !== null) eloSamples.push(h.finalElo);
      }
      const goodElos = seats.filter(x => x.camp === 'good').map(x => x.elo);
      const evilElos = seats.filter(x => x.camp === 'evil').map(x => x.elo);
      const goodAvg = goodElos.length > 0 ? goodElos.reduce((a, b) => a + b, 0) / goodElos.length : STARTING_ELO;
      const evilAvg = evilElos.length > 0 ? evilElos.reduce((a, b) => a + b, 0) / evilElos.length : STARTING_ELO;
      for (const s of seats) {
        if (s.camp === null) continue;
        const opponentAvg = s.camp === 'good' ? evilAvg : goodAvg;
        const expected = expectedScore(s.elo, opponentAvg);
        const actual = s.won ? 1 : 0;
        const newElo = Math.round(s.elo + K_FACTOR * (actual - expected));
        const h = tmpHist.get(s.pid)!;
        h.finalElo = Math.max(800, newElo);
        h.totalGames++;
      }
    }
    eloSamples.sort((a, b) => a - b);
    if (eloSamples.length >= 3) {
      const p33 = eloSamples[Math.floor(eloSamples.length * 0.33)];
      const p67 = eloSamples[Math.floor(eloSamples.length * 0.67)];
      setEloThresholds(p33, p67);
    }
  }

  // Phase 1: Replay all games to build per-player ELO timeline (we need to record ELO at the time of each seat-play to bucket the seat).
  const playerHistory = new Map<string, PlayerEloHistory>();

  // Phase 2: Aggregate per (eloAtTime, role, outcome)
  interface CellAgg {
    games: number;
    outcome: Record<OutcomeKey, number>;
  }
  const newCell = (): CellAgg => ({ games: 0, outcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 } });

  // ELO bucket × role
  const aggByEloRole = new Map<string, CellAgg>();
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
      aggByEloRole.set(`${eloB}:${role}`, newCell());
    }
  }

  // ELO bucket × camp (aggregate)
  const aggByEloCamp = new Map<string, CellAgg>();
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    for (const camp of ['blue', 'red']) {
      aggByEloCamp.set(`${eloB}:${camp}`, newCell());
    }
  }

  for (const g of realGames) {
    const wr = g.finalResult.winReason;
    const outcome = classifyOutcome(wr);
    const winnerCamp = g.finalResult.winnerCamp;
    const roles = g.finalResult.roles;
    const playerCount = getPlayerCount(g.playerSeats);
    const playerSeats = g.playerSeats;

    interface SeatInfo {
      pid: string;
      seat: number;
      role: RoleLabel;
      camp: 'good' | 'evil' | null;
      elo: number;
      eloBucket: EloBucket;
      won: boolean;
    }
    const seats: SeatInfo[] = [];
    for (let s = 1; s <= playerCount; s++) {
      const pid = playerSeats[s - 1];
      if (pid === undefined || pid === '') continue;
      const role = deriveRoleLabel(s, roles);
      const camp = BLUE_ROLES.has(role) ? 'good' as const : RED_ROLES.has(role) ? 'evil' as const : null;
      let h = playerHistory.get(pid);
      if (!h) {
        h = { finalElo: STARTING_ELO, totalGames: 0 };
        playerHistory.set(pid, h);
      }
      const won = (camp === 'good' && winnerCamp === 'good') || (camp === 'evil' && winnerCamp === 'evil');
      seats.push({
        pid, seat: s, role, camp,
        elo: h.finalElo,
        eloBucket: eloBucketOf(h.finalElo),
        won,
      });

      // Aggregate to ELO×role and ELO×camp before update (so ELO reflects pre-game state)
      if (camp !== null) {
        const cellRole = aggByEloRole.get(`${eloBucketOf(h.finalElo)}:${role}`)!;
        cellRole.games++;
        cellRole.outcome[outcome]++;
        const campKey = camp === 'good' ? 'blue' : 'red';
        const cellCamp = aggByEloCamp.get(`${eloBucketOf(h.finalElo)}:${campKey}`)!;
        cellCamp.games++;
        cellCamp.outcome[outcome]++;
      }
    }

    // Update ELO
    const goodElos = seats.filter(x => x.camp === 'good').map(x => x.elo);
    const evilElos = seats.filter(x => x.camp === 'evil').map(x => x.elo);
    const goodAvg = goodElos.length > 0 ? goodElos.reduce((a, b) => a + b, 0) / goodElos.length : STARTING_ELO;
    const evilAvg = evilElos.length > 0 ? evilElos.reduce((a, b) => a + b, 0) / evilElos.length : STARTING_ELO;

    for (const s of seats) {
      if (s.camp === null) continue;
      const opponentAvg = s.camp === 'good' ? evilAvg : goodAvg;
      const expected = expectedScore(s.elo, opponentAvg);
      const actual = s.won ? 1 : 0;
      const newElo = Math.round(s.elo + K_FACTOR * (actual - expected));
      const h = playerHistory.get(s.pid)!;
      h.finalElo = Math.max(800, newElo);
      h.totalGames++;
    }
  }

  // ELO distribution
  const finalElos = Array.from(playerHistory.values())
    .filter(h => h.totalGames >= 10)
    .map(h => h.finalElo)
    .sort((a, b) => a - b);
  const eloMin = finalElos[0];
  const eloMax = finalElos[finalElos.length - 1];
  const eloMedian = finalElos[Math.floor(finalElos.length / 2)];
  const eloMean = finalElos.reduce((a, b) => a + b, 0) / finalElos.length;
  // Bucket population (final ELO)
  const popByBucket: Record<EloBucket, number> = { low: 0, mid: 0, high: 0 };
  for (const e of finalElos) popByBucket[eloBucketOf(e)]++;

  // ---- Output ----
  const tEnd = Date.now();
  const lines: string[] = [];
  const ts = new Date(tEnd).toISOString();

  lines.push('---');
  lines.push(`ts: ${ts}`);
  lines.push(`loop_iter: 135`);
  lines.push(`self_initiated: false`);
  lines.push(`dispatcher: main_session_gm_batch_3`);
  lines.push(`edward_directive: v7_batch3_features_2026-04-26`);
  lines.push(`feature: elo_role_winrate_3outcome`);
  lines.push(`data_source: firestore_games_v2`);
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_elo_role_winrate_3outcome_loop135.ts`);
  lines.push(`script_run_ts: ${ts}`);
  lines.push(`artifact_3outcome_split: true`);
  lines.push(`session: GM batch 3 loop 135`);
  lines.push(`elo_method: proxy (starting 1000, K=20, expected score by team avg)`);
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study — ELO bucket × role × 3-outcome (loop 135)');
  lines.push('');
  lines.push('## 0. Hypothesis');
  lines.push('');
  lines.push('高 ELO 玩家當紅方 vs 藍方 winrate 差異大 (高手知道紅方該打信息戰).');
  lines.push('低 ELO 反向 (低手紅方亂打輸多, 藍方靠人數多被帶贏多).');
  lines.push('');
  lines.push('給 AI bot 排座/誤導對手 強度 baseline. 同一玩家在不同 ELO 階段 seat-by-seat 計入該階段 ELO bucket.');
  lines.push('');
  lines.push('## 1. 數據與方法');
  lines.push('');
  lines.push(`- Total real games: ${realGames.length}`);
  lines.push(`- Total players seen: ${playerHistory.size}`);
  lines.push(`- Final ELO distribution (>=10 games, n=${finalElos.length}): min ${eloMin}, median ${eloMedian}, mean ${eloMean.toFixed(0)}, max ${eloMax}`);
  lines.push(`- Final ELO bucket population: low=${popByBucket.low}, mid=${popByBucket.mid}, high=${popByBucket.high}`);
  lines.push(`- ELO method: proxy replay (starting ${STARTING_ELO}, K=${K_FACTOR})`);
  lines.push(`- ELO buckets (tercile by seat-time samples): low <${ELO_LOW_THRESHOLD} / mid ${ELO_LOW_THRESHOLD}-${ELO_HIGH_THRESHOLD} / high ≥${ELO_HIGH_THRESHOLD}`);
  lines.push(`- Bucket 切分依 **seat-time ELO** (pre-game), 同一玩家可能跨多 bucket`);
  lines.push('');

  lines.push('## 2. ELO bucket × camp × 3-outcome (aggregate)');
  lines.push('');
  lines.push('### 2.1 藍方 seat (alive=贏, dead=輸)');
  lines.push('');
  lines.push('| ELO | Blue games | three_red% | three_blue_alive% (=贏) | three_blue_dead% | Effective Blue WR |');
  lines.push('|---|---|---|---|---|---|');
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    const c = aggByEloCamp.get(`${eloB}:blue`)!;
    if (c.games === 0) {
      lines.push(`| ${eloB} | 0 | n/a | n/a | n/a | n/a |`);
      continue;
    }
    lines.push(`| ${eloB} | ${c.games} | ${(100 * c.outcome.three_red / c.games).toFixed(2)}% | ${(100 * c.outcome.three_blue_alive / c.games).toFixed(2)}% | ${(100 * c.outcome.three_blue_dead / c.games).toFixed(2)}% | ${(100 * c.outcome.three_blue_alive / c.games).toFixed(2)}% |`);
  }
  lines.push('');
  lines.push('### 2.2 紅方 seat (red=贏, dead=贏, alive=輸)');
  lines.push('');
  lines.push('| ELO | Red games | three_red% (=贏) | three_blue_alive% (=輸) | three_blue_dead% (=贏) | Effective Red WR (red+dead) |');
  lines.push('|---|---|---|---|---|---|');
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    const c = aggByEloCamp.get(`${eloB}:red`)!;
    if (c.games === 0) {
      lines.push(`| ${eloB} | 0 | n/a | n/a | n/a | n/a |`);
      continue;
    }
    lines.push(`| ${eloB} | ${c.games} | ${(100 * c.outcome.three_red / c.games).toFixed(2)}% | ${(100 * c.outcome.three_blue_alive / c.games).toFixed(2)}% | ${(100 * c.outcome.three_blue_dead / c.games).toFixed(2)}% | ${(100 * (c.outcome.three_red + c.outcome.three_blue_dead) / c.games).toFixed(2)}% |`);
  }
  lines.push('');

  lines.push('## 3. ELO bucket × role × 3-outcome (per-role baseline)');
  lines.push('');
  lines.push('### 3.1 藍方 roles');
  lines.push('');
  for (const role of ['merlin', 'percival', 'loyal'] as RoleLabel[]) {
    lines.push(`#### ${role} (藍)`);
    lines.push('');
    lines.push('| ELO | Games | three_red% | three_blue_alive% (=贏) | three_blue_dead% | Effective WR |');
    lines.push('|---|---|---|---|---|---|');
    for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
      const c = aggByEloRole.get(`${eloB}:${role}`)!;
      if (c.games === 0) {
        lines.push(`| ${eloB} | 0 | n/a | n/a | n/a | n/a |`);
        continue;
      }
      const r = c.outcome.three_red, al = c.outcome.three_blue_alive, dd = c.outcome.three_blue_dead;
      lines.push(`| ${eloB} | ${c.games} | ${(100 * r / c.games).toFixed(2)}% | ${(100 * al / c.games).toFixed(2)}% | ${(100 * dd / c.games).toFixed(2)}% | ${(100 * al / c.games).toFixed(2)}% |`);
    }
    lines.push('');
  }
  lines.push('### 3.2 紅方 roles');
  lines.push('');
  for (const role of ['assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
    lines.push(`#### ${role} (紅)`);
    lines.push('');
    lines.push('| ELO | Games | three_red% (=贏) | three_blue_alive% (=輸) | three_blue_dead% (=贏) | Effective WR |');
    lines.push('|---|---|---|---|---|---|');
    for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
      const c = aggByEloRole.get(`${eloB}:${role}`)!;
      if (c.games === 0) {
        lines.push(`| ${eloB} | 0 | n/a | n/a | n/a | n/a |`);
        continue;
      }
      const r = c.outcome.three_red, al = c.outcome.three_blue_alive, dd = c.outcome.three_blue_dead;
      lines.push(`| ${eloB} | ${c.games} | ${(100 * r / c.games).toFixed(2)}% | ${(100 * al / c.games).toFixed(2)}% | ${(100 * dd / c.games).toFixed(2)}% | ${(100 * (r + dd) / c.games).toFixed(2)}% |`);
    }
    lines.push('');
  }

  lines.push('## 4. Slope (high vs low) per role per outcome');
  lines.push('');
  lines.push('| Role | Camp | three_red Δ | three_blue_alive Δ | three_blue_dead Δ |');
  lines.push('|---|---|---|---|---|');
  for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
    const camp = BLUE_ROLES.has(role) ? '藍' : '紅';
    const cLow = aggByEloRole.get(`low:${role}`)!;
    const cHigh = aggByEloRole.get(`high:${role}`)!;
    if (cLow.games === 0 || cHigh.games === 0) {
      lines.push(`| ${role} | ${camp} | n/a | n/a | n/a |`);
      continue;
    }
    const dR = (cHigh.outcome.three_red / cHigh.games) - (cLow.outcome.three_red / cLow.games);
    const dA = (cHigh.outcome.three_blue_alive / cHigh.games) - (cLow.outcome.three_blue_alive / cLow.games);
    const dD = (cHigh.outcome.three_blue_dead / cHigh.games) - (cLow.outcome.three_blue_dead / cLow.games);
    lines.push(`| ${role} | ${camp} | ${(100 * dR).toFixed(2)}pp | ${(100 * dA).toFixed(2)}pp | ${(100 * dD).toFixed(2)}pp |`);
  }
  lines.push('');

  lines.push('## 5. Signed EV per (ELO, role)');
  lines.push('');
  lines.push('Signed EV (藍方視角, 與 L132/L133 一致): three_red×(-1) + three_blue_alive×(+1) + three_blue_dead×(-0.5)');
  lines.push('紅方視角 = -EV blue.');
  lines.push('');
  lines.push('| Role | low EV | mid EV | high EV |');
  lines.push('|---|---|---|---|');
  for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
    const evs: string[] = [];
    for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
      const c = aggByEloRole.get(`${eloB}:${role}`)!;
      if (c.games === 0) {
        evs.push('n/a');
        continue;
      }
      const tr = c.outcome.three_red / c.games;
      const tba = c.outcome.three_blue_alive / c.games;
      const tbd = c.outcome.three_blue_dead / c.games;
      const evBlue = tr * (-1) + tba * 1 + tbd * (-0.5);
      const evView = BLUE_ROLES.has(role) ? evBlue : -evBlue;
      evs.push(evView.toFixed(3));
    }
    lines.push(`| ${role} | ${evs[0]} | ${evs[1]} | ${evs[2]} |`);
  }
  lines.push('');

  lines.push('## 6. Camp WR vs ELO (核心 Hypothesis test)');
  lines.push('');
  lines.push('| ELO | Blue WR (alive%) | Red WR (red+dead%) | Δ (red - blue) |');
  lines.push('|---|---|---|---|');
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    const blue = aggByEloCamp.get(`${eloB}:blue`)!;
    const red = aggByEloCamp.get(`${eloB}:red`)!;
    if (blue.games === 0 || red.games === 0) {
      lines.push(`| ${eloB} | n/a | n/a | n/a |`);
      continue;
    }
    const blueWR = 100 * blue.outcome.three_blue_alive / blue.games;
    const redWR = 100 * (red.outcome.three_red + red.outcome.three_blue_dead) / red.games;
    lines.push(`| ${eloB} | ${blueWR.toFixed(2)}% | ${redWR.toFixed(2)}% | ${(redWR - blueWR).toFixed(2)}pp |`);
  }
  lines.push('');

  lines.push('## 7. AI Prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('export const ELO_ROLE_WINRATE_3OUTCOME_PRIOR_2146 = {');
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    lines.push(`  ${eloB}: {`);
    for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
      const c = aggByEloRole.get(`${eloB}:${role}`)!;
      lines.push(`    ${role}: { games: ${c.games}, three_red: ${c.outcome.three_red}, three_blue_alive: ${c.outcome.three_blue_alive}, three_blue_dead: ${c.outcome.three_blue_dead} },`);
    }
    lines.push(`  },`);
  }
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('## 8. AI Hook 建議');
  lines.push('');
  lines.push('### 8.1 ELO-aware role prior');
  lines.push('AI bot 排座時, 對對手 ELO 已知 → 用 `ELO_ROLE_WINRATE_3OUTCOME_PRIOR_2146[bucket]` 估該對手在每 role 下的 outcome 分布, 反推「對手對我的最佳對抗 strategy」.');
  lines.push('');
  lines.push('### 8.2 Smurf-aware mismatched bot');
  lines.push('若 bot 對手 ELO bucket 與其行為 anomaly% 不一致 (smurf detected from L133), 改用 `high` bucket prior 計算對抗.');
  lines.push('');
  lines.push('### 8.3 Per-role ELO sensitivity ranking');
  lines.push('Slope (Section 4) 越陡的 role 表示 skill 對 outcome 影響越強, AI bot 模仿這類 role 時要更精細模仿 skill tier 行為:');
  lines.push('- Slope > 5pp 的 role 為「skill-sensitive」 — AI 必先匹配玩家 ELO 才能模仿好');
  lines.push('- Slope < 2pp 的 role 為「skill-insensitive」 — AI 用 bucket-mid prior 即可');
  lines.push('');

  lines.push('## 9. 限制');
  lines.push('');
  lines.push('1. **Proxy ELO 同 L133**: K=20 win/loss replay, 排序與真 ELO 接近.');
  lines.push('2. **Seat-time bucket**: 同一玩家在 ELO 上升期可能 cross bucket, 導致 high bucket 含早期還在低 ELO 階段的 ELO=1100 邊界 sample.');
  lines.push('3. **`sheets:unknown` 偽玩家**: 涵蓋大量歷史不識玩家, ELO 計算扁平化 (持續被 K=20 拉, 但因實際分佈是多人總和, 估計值 noisy). 建議解讀大方向不解讀絕對值.');
  lines.push('4. **Min thresholds**: 10 games (per player) 才入 final ELO 統計; 但 seat-time aggregation 不限 (能反映 ELO 學習途中行為).');
  lines.push('');

  lines.push('## 10. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 不跑 self-play');
  lines.push('- [x] 不通知 Edward');
  lines.push('- [x] 不 git commit');
  lines.push('- [x] 3-outcome split 已 fold-back');
  lines.push('');

  lines.push('## 11. 完成資料');
  lines.push('');
  lines.push('| 欄位 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 完成時間戳 | ${ts} |`);
  lines.push(`| Total games processed | ${realGames.length} |`);
  lines.push(`| 計算耗時 | ${(tEnd - t0) / 1000}s |`);
  lines.push(`| Output report | ${OUTPUT_PATH} |`);
  lines.push('');
  lines.push('純研究 · 無 code change to production · 不 commit · 不通知 Edward.');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'), 'utf-8');
  console.log(`Written: ${OUTPUT_PATH}`);
  console.log(`Total games: ${allGames.length}, real: ${realGames.length}, players: ${playerHistory.size}`);
}

main().then(() => {
  process.exit(0);
}).catch((err: unknown) => {
  console.error('FAIL', err);
  process.exit(1);
});
