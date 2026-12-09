/**
 * Loop 133 — ELO × anomaly cross-check × 3-outcome split.
 *
 * Hypothesis: 高 ELO 玩家 anomaly score 應該 lower (穩定行為), 低 ELO 玩家 anomaly score 高.
 * 若 ELO 高 ↔ anomaly low 強相關, 可用 anomaly 當 ELO proxy 給新玩家估初始 ELO + 偵測 smurf.
 *
 * 測法:
 *   1) Replay 全 2146 場 chronological → per-player ELO (proxy: starting 1000, K=20, win/loss only).
 *   2) Per-player anomaly% = 1 - (R1P1 align votes / R1P1 total votes).
 *   3) ELO 區段 (0-1100/1100-1300/1300+) × anomaly 區段 (low/med/high) × 3-outcome cross-tab.
 *   4) Per-role anomaly avg by ELO bucket.
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_elo_anomaly_3outcome_loop133.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_elo_anomaly_3outcome_loop133.md`;

type RoleLabel = 'merlin' | 'percival' | 'loyal' | 'assassin' | 'morgana' | 'mordred' | 'oberon' | 'unknown';
type OutcomeKey = 'three_red' | 'three_blue_alive' | 'three_blue_dead';
type EloBucket = 'low' | 'mid' | 'high';
type AnomalyBucket = 'low' | 'mid' | 'high';

const BLUE_ROLES = new Set<RoleLabel>(['merlin', 'percival', 'loyal']);
const RED_ROLES = new Set<RoleLabel>(['assassin', 'morgana', 'mordred', 'oberon']);

// Proxy ELO config (simplified)
const STARTING_ELO = 1000;
const K_FACTOR = 20;

function classifyOutcome(winReason: string): OutcomeKey {
  if (winReason === 'threeRed') return 'three_red';
  if (winReason === 'threeBlue_merlinKilled') return 'three_blue_dead';
  return 'three_blue_alive';
}

// Bucket boundaries set dynamically based on actual ELO distribution (terciles).
// Proxy ELO with K=20 has narrow range (typically 800-1041), so fixed 1100/1300
// thresholds collapse all players into 'low'. Use distribution-relative buckets.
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

function anomalyBucketOf(rate: number): AnomalyBucket {
  if (rate < 0.30) return 'low';
  if (rate < 0.40) return 'mid';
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
  wins: number;
  losses: number;
  // R1P1 anomaly tracking
  r1AnomalyN: number;
  r1AlignN: number;
  // Per-role anomaly
  perRoleAnomalyN: Record<RoleLabel, number>;
  perRoleAlignN: Record<RoleLabel, number>;
  // Outcome at game-time
  outcomes: Record<OutcomeKey, number>;
}

function newPlayerHistory(): PlayerEloHistory {
  const initRoleN = (): Record<RoleLabel, number> => ({
    merlin: 0, percival: 0, loyal: 0, assassin: 0, morgana: 0, mordred: 0, oberon: 0, unknown: 0,
  });
  return {
    finalElo: STARTING_ELO,
    totalGames: 0, wins: 0, losses: 0,
    r1AnomalyN: 0, r1AlignN: 0,
    perRoleAnomalyN: initRoleN(),
    perRoleAlignN: initRoleN(),
    outcomes: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
  };
}

async function main(): Promise<void> {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame).sort((a, b) => a.playedAt - b.playedAt);

  const playerHistory = new Map<string, PlayerEloHistory>();

  for (const g of realGames) {
    const wr = g.finalResult.winReason;
    const outcome = classifyOutcome(wr);
    const winnerCamp = g.finalResult.winnerCamp;
    const roles = g.finalResult.roles;
    const playerCount = getPlayerCount(g.playerSeats);
    const playerSeats = g.playerSeats;

    // Phase 1: collect current ELOs
    interface SeatInfo {
      pid: string;
      seat: number;
      role: RoleLabel;
      camp: 'good' | 'evil' | null;
      elo: number;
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
        h = newPlayerHistory();
        playerHistory.set(pid, h);
      }
      const won = (camp === 'good' && winnerCamp === 'good') || (camp === 'evil' && winnerCamp === 'evil');
      seats.push({ pid, seat: s, role, camp, elo: h.finalElo, won });
    }

    // Phase 2: compute team avg
    const goodElos = seats.filter(x => x.camp === 'good').map(x => x.elo);
    const evilElos = seats.filter(x => x.camp === 'evil').map(x => x.elo);
    const goodAvg = goodElos.length > 0 ? goodElos.reduce((a, b) => a + b, 0) / goodElos.length : STARTING_ELO;
    const evilAvg = evilElos.length > 0 ? evilElos.reduce((a, b) => a + b, 0) / evilElos.length : STARTING_ELO;

    // Phase 3: update ELO for each player
    for (const s of seats) {
      if (s.camp === null) continue;
      const opponentAvg = s.camp === 'good' ? evilAvg : goodAvg;
      const expected = expectedScore(s.elo, opponentAvg);
      const actual = s.won ? 1 : 0;
      const newElo = Math.round(s.elo + K_FACTOR * (actual - expected));
      const h = playerHistory.get(s.pid)!;
      h.finalElo = Math.max(800, newElo);
      h.totalGames++;
      if (s.won) h.wins++; else h.losses++;
      h.outcomes[outcome]++;
    }

    // Phase 4: process R1P1 anomaly
    const r1p1 = g.missions.find(m => m.round === 1 && m.proposalIndex === 1);
    if (r1p1 && r1p1.votes && r1p1.votes.length === playerCount) {
      for (let s = 1; s <= playerCount; s++) {
        const pid = playerSeats[s - 1];
        if (pid === undefined || pid === '') continue;
        const myVote = r1p1.votes[s - 1];
        if (myVote === undefined) continue;
        // Other votes (excluding self)
        let otherApprove = 0, otherReject = 0;
        for (let j = 1; j <= playerCount; j++) {
          if (j === s) continue;
          const v = r1p1.votes[j - 1];
          if (v === 'approve') otherApprove++;
          else if (v === 'reject') otherReject++;
        }
        if (otherApprove === otherReject) continue; // tied
        const otherMaj = otherApprove > otherReject ? 'approve' : 'reject';
        const role = deriveRoleLabel(s, roles);
        const h = playerHistory.get(pid)!;
        if (myVote === otherMaj) {
          h.r1AlignN++;
          h.perRoleAlignN[role]++;
        } else {
          h.r1AnomalyN++;
          h.perRoleAnomalyN[role]++;
        }
      }
    }
  }

  // ---- Aggregations ----
  // ELO bucket × anomaly bucket × 3-outcome
  const cellCounts = new Map<string, { games: number; outcome: Record<OutcomeKey, number>; players: Set<string> }>();
  // ELO bucket × per-role anomaly avg
  const eloRoleAgg = new Map<string, { anomalyN: number; alignN: number; players: Set<string> }>();

  // Eligible: >= 5 R1 votes (matches L132)
  const MIN_R1 = 5;
  const MIN_GAMES = 10;

  // Compute ELO terciles based on actual eligible distribution
  const elosForBucketing = Array.from(playerHistory.values())
    .filter(h => h.totalGames >= MIN_GAMES && (h.r1AnomalyN + h.r1AlignN >= MIN_R1))
    .map(h => h.finalElo)
    .sort((a, b) => a - b);
  if (elosForBucketing.length >= 3) {
    const p33 = elosForBucketing[Math.floor(elosForBucketing.length * 0.33)];
    const p67 = elosForBucketing[Math.floor(elosForBucketing.length * 0.67)];
    setEloThresholds(p33, p67);
  }

  for (const [pid, h] of playerHistory.entries()) {
    if (h.totalGames < MIN_GAMES) continue;
    const r1Total = h.r1AnomalyN + h.r1AlignN;
    if (r1Total < MIN_R1) continue;
    const anomalyRate = r1Total > 0 ? h.r1AnomalyN / r1Total : 0;
    const eloB = eloBucketOf(h.finalElo);
    const anomB = anomalyBucketOf(anomalyRate);
    const key = `${eloB}:${anomB}`;
    let cell = cellCounts.get(key);
    if (!cell) {
      cell = { games: 0, outcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 }, players: new Set() };
      cellCounts.set(key, cell);
    }
    cell.games += h.totalGames;
    cell.outcome.three_red += h.outcomes.three_red;
    cell.outcome.three_blue_alive += h.outcomes.three_blue_alive;
    cell.outcome.three_blue_dead += h.outcomes.three_blue_dead;
    cell.players.add(pid);

    // Per-role anomaly by ELO bucket
    for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
      const aN = h.perRoleAnomalyN[role];
      const lN = h.perRoleAlignN[role];
      if (aN + lN === 0) continue;
      const ekey = `${eloB}:${role}`;
      let er = eloRoleAgg.get(ekey);
      if (!er) {
        er = { anomalyN: 0, alignN: 0, players: new Set() };
        eloRoleAgg.set(ekey, er);
      }
      er.anomalyN += aN;
      er.alignN += lN;
      er.players.add(pid);
    }
  }

  // ELO bucket aggregate (all anomalies pooled)
  const eloAgg = new Map<EloBucket, { players: number; games: number; outcome: Record<OutcomeKey, number>; r1Anom: number; r1Align: number }>();
  for (const [pid, h] of playerHistory.entries()) {
    if (h.totalGames < MIN_GAMES) continue;
    const r1Total = h.r1AnomalyN + h.r1AlignN;
    if (r1Total < MIN_R1) continue;
    const eloB = eloBucketOf(h.finalElo);
    let a = eloAgg.get(eloB);
    if (!a) { a = { players: 0, games: 0, outcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 }, r1Anom: 0, r1Align: 0 }; eloAgg.set(eloB, a); }
    a.players++;
    a.games += h.totalGames;
    a.outcome.three_red += h.outcomes.three_red;
    a.outcome.three_blue_alive += h.outcomes.three_blue_alive;
    a.outcome.three_blue_dead += h.outcomes.three_blue_dead;
    a.r1Anom += h.r1AnomalyN;
    a.r1Align += h.r1AlignN;
  }

  // ELO distribution stats
  const eligibleElos = Array.from(playerHistory.values())
    .filter(h => h.totalGames >= MIN_GAMES && (h.r1AnomalyN + h.r1AlignN >= MIN_R1))
    .map(h => h.finalElo)
    .sort((a, b) => a - b);
  const eloMin = eligibleElos[0];
  const eloMax = eligibleElos[eligibleElos.length - 1];
  const eloMedian = eligibleElos[Math.floor(eligibleElos.length / 2)];
  const eloMean = eligibleElos.reduce((a, b) => a + b, 0) / eligibleElos.length;

  // Top players by ELO
  const topPlayers = Array.from(playerHistory.entries())
    .filter(([, h]) => h.totalGames >= MIN_GAMES && (h.r1AnomalyN + h.r1AlignN >= MIN_R1))
    .sort((a, b) => b[1].finalElo - a[1].finalElo)
    .slice(0, 20);

  // ---- Output ----
  const tEnd = Date.now();
  const lines: string[] = [];
  const ts = new Date(tEnd).toISOString();

  lines.push('---');
  lines.push(`ts: ${ts}`);
  lines.push(`loop_iter: 133`);
  lines.push(`self_initiated: false`);
  lines.push(`dispatcher: main_session_gm_batch_3`);
  lines.push(`edward_directive: v7_batch3_features_2026-04-26`);
  lines.push(`feature: elo_anomaly_3outcome`);
  lines.push(`data_source: firestore_games_v2`);
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_elo_anomaly_3outcome_loop133.ts`);
  lines.push(`script_run_ts: ${ts}`);
  lines.push(`artifact_3outcome_split: true`);
  lines.push(`session: GM batch 3 loop 133`);
  lines.push(`elo_method: proxy (starting 1000, K=20, expected score by team avg)`);
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study — ELO × R1P1 anomaly cross-check × 3-outcome (loop 133)');
  lines.push('');
  lines.push('## 0. Hypothesis');
  lines.push('');
  lines.push('高 ELO 玩家 anomaly score 應該 lower (穩定行為), 低 ELO 玩家 anomaly score 高 (亂玩).');
  lines.push('若 ELO 高 ↔ anomaly low 強相關, 可用 anomaly 當 ELO proxy 給新玩家估初始 ELO + 偵測 smurf.');
  lines.push('');
  lines.push('## 1. 數據與方法');
  lines.push('');
  lines.push(`- Total real games: ${realGames.length}`);
  lines.push(`- Total players seen: ${playerHistory.size}`);
  lines.push(`- Eligible (>=${MIN_GAMES} games, >=${MIN_R1} R1 votes): ${eligibleElos.length}`);
  lines.push(`- ELO method: proxy replay (starting ${STARTING_ELO}, K=${K_FACTOR}, expected = 1/(1+10^((opp-self)/400)))`);
  lines.push(`- ELO buckets (tercile by actual distribution): low <${ELO_LOW_THRESHOLD} / mid ${ELO_LOW_THRESHOLD}-${ELO_HIGH_THRESHOLD} / high ≥${ELO_HIGH_THRESHOLD}`);
  lines.push(`- Anomaly buckets: low <30% / mid 30-40% / high ≥40%`);
  lines.push(`- ELO distribution: min ${eloMin}, median ${eloMedian}, mean ${eloMean.toFixed(0)}, max ${eloMax}`);
  lines.push('');

  lines.push('## 2. ELO bucket aggregate (anomaly% + 3-outcome)');
  lines.push('');
  lines.push('| ELO bucket | Players | Games | mean anomaly% | three_red% | three_blue_alive% | three_blue_dead% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    const a = eloAgg.get(eloB);
    if (!a || a.players === 0) {
      lines.push(`| ${eloB} | 0 | 0 | n/a | n/a | n/a | n/a |`);
      continue;
    }
    const anomRate = (a.r1Anom + a.r1Align) > 0 ? 100 * a.r1Anom / (a.r1Anom + a.r1Align) : 0;
    lines.push(`| ${eloB} | ${a.players} | ${a.games} | ${anomRate.toFixed(2)}% | ${(100 * a.outcome.three_red / a.games).toFixed(2)}% | ${(100 * a.outcome.three_blue_alive / a.games).toFixed(2)}% | ${(100 * a.outcome.three_blue_dead / a.games).toFixed(2)}% |`);
  }
  lines.push('');

  lines.push('## 3. ELO bucket × anomaly bucket × 3-outcome cross-tab (核心)');
  lines.push('');
  lines.push('| ELO | anomaly | players | games | three_red% | three_blue_alive% | three_blue_dead% |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    for (const anomB of ['low', 'mid', 'high'] as AnomalyBucket[]) {
      const c = cellCounts.get(`${eloB}:${anomB}`);
      if (!c) {
        lines.push(`| ${eloB} | ${anomB} | 0 | 0 | n/a | n/a | n/a |`);
        continue;
      }
      lines.push(`| ${eloB} | ${anomB} | ${c.players.size} | ${c.games} | ${(100 * c.outcome.three_red / c.games).toFixed(2)}% | ${(100 * c.outcome.three_blue_alive / c.games).toFixed(2)}% | ${(100 * c.outcome.three_blue_dead / c.games).toFixed(2)}% |`);
    }
  }
  lines.push('');

  lines.push('## 4. Per-role anomaly avg by ELO bucket');
  lines.push('');
  lines.push('| ELO | role | players | anomaly N | align N | anomaly% |');
  lines.push('|---|---|---|---|---|---|');
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
      const er = eloRoleAgg.get(`${eloB}:${role}`);
      if (!er || (er.anomalyN + er.alignN) === 0) {
        lines.push(`| ${eloB} | ${role} | 0 | 0 | 0 | n/a |`);
        continue;
      }
      const tot = er.anomalyN + er.alignN;
      lines.push(`| ${eloB} | ${role} | ${er.players.size} | ${er.anomalyN} | ${er.alignN} | ${(100 * er.anomalyN / tot).toFixed(2)}% |`);
    }
  }
  lines.push('');

  lines.push('## 5. Top 20 players by ELO');
  lines.push('');
  lines.push('| Player | Games | Wins | WR% | Final ELO | R1 anomaly N | R1 align N | anomaly% |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const [pid, h] of topPlayers) {
    const wr = h.totalGames > 0 ? 100 * h.wins / h.totalGames : 0;
    const r1Total = h.r1AnomalyN + h.r1AlignN;
    const aRate = r1Total > 0 ? 100 * h.r1AnomalyN / r1Total : 0;
    lines.push(`| ${pid} | ${h.totalGames} | ${h.wins} | ${wr.toFixed(2)}% | ${h.finalElo} | ${h.r1AnomalyN} | ${h.r1AlignN} | ${aRate.toFixed(2)}% |`);
  }
  lines.push('');

  lines.push('## 6. Signed EV table (per ELO bucket)');
  lines.push('');
  lines.push('Signed EV = three_red%×(-1) + three_blue_alive%×(+1) + three_blue_dead%×(-0.5) (藍方視角)');
  lines.push('');
  lines.push('| ELO | EV (blue view) | EV (red view = -EV blue) |');
  lines.push('|---|---|---|');
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    const a = eloAgg.get(eloB);
    if (!a || a.players === 0) {
      lines.push(`| ${eloB} | n/a | n/a |`);
      continue;
    }
    const tr = a.outcome.three_red / a.games;
    const tba = a.outcome.three_blue_alive / a.games;
    const tbd = a.outcome.three_blue_dead / a.games;
    const evBlue = tr * (-1) + tba * 1 + tbd * (-0.5);
    lines.push(`| ${eloB} | ${evBlue.toFixed(3)} | ${(-evBlue).toFixed(3)} |`);
  }
  lines.push('');

  // Compute correlation between ELO and anomaly rate (Pearson)
  const points = Array.from(playerHistory.values())
    .filter(h => h.totalGames >= MIN_GAMES && (h.r1AnomalyN + h.r1AlignN >= MIN_R1))
    .map(h => ({ elo: h.finalElo, anom: h.r1AnomalyN / (h.r1AnomalyN + h.r1AlignN) }));
  let pearson = 0;
  if (points.length > 1) {
    const meanElo = points.reduce((a, p) => a + p.elo, 0) / points.length;
    const meanAnom = points.reduce((a, p) => a + p.anom, 0) / points.length;
    let num = 0, denomA = 0, denomB = 0;
    for (const p of points) {
      num += (p.elo - meanElo) * (p.anom - meanAnom);
      denomA += (p.elo - meanElo) ** 2;
      denomB += (p.anom - meanAnom) ** 2;
    }
    pearson = num / Math.sqrt(denomA * denomB);
  }

  lines.push('## 7. ELO ↔ anomaly% correlation');
  lines.push('');
  lines.push(`Pearson r = ${pearson.toFixed(4)} (n=${points.length})`);
  lines.push('');
  lines.push('Interpretation:');
  lines.push('- r ≈ 0: no linear relationship → anomaly cannot serve as ELO proxy');
  lines.push('- r < -0.3: strong negative → 高 ELO 真的反異常多 (高手 take contrarian stance)');
  lines.push('- r > 0.3: strong positive → 高 ELO 跟異常多 (高手 follow consensus)');
  lines.push('');

  lines.push('## 8. AI Prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('export const ELO_ANOMALY_3OUTCOME_PRIOR_2146 = {');
  lines.push(`  meta: { totalPlayers: ${playerHistory.size}, eligible: ${eligibleElos.length}, pearson_elo_anomaly: ${pearson.toFixed(4)} },`);
  lines.push(`  byEloBucket: {`);
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    const a = eloAgg.get(eloB);
    if (!a) {
      lines.push(`    ${eloB}: { players: 0, games: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0, r1Anomaly: 0, r1Align: 0 },`);
      continue;
    }
    lines.push(`    ${eloB}: { players: ${a.players}, games: ${a.games}, three_red: ${a.outcome.three_red}, three_blue_alive: ${a.outcome.three_blue_alive}, three_blue_dead: ${a.outcome.three_blue_dead}, r1Anomaly: ${a.r1Anom}, r1Align: ${a.r1Align} },`);
  }
  lines.push(`  },`);
  lines.push(`  byEloAndAnomalyBucket: {`);
  for (const eloB of ['low', 'mid', 'high'] as EloBucket[]) {
    lines.push(`    ${eloB}: {`);
    for (const anomB of ['low', 'mid', 'high'] as AnomalyBucket[]) {
      const c = cellCounts.get(`${eloB}:${anomB}`);
      if (!c) {
        lines.push(`      ${anomB}: { players: 0, games: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },`);
        continue;
      }
      lines.push(`      ${anomB}: { players: ${c.players.size}, games: ${c.games}, three_red: ${c.outcome.three_red}, three_blue_alive: ${c.outcome.three_blue_alive}, three_blue_dead: ${c.outcome.three_blue_dead} },`);
    }
    lines.push(`    },`);
  }
  lines.push(`  },`);
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('## 9. AI Hook 建議');
  lines.push('');
  lines.push(`### 9.1 ELO bootstrap from anomaly (smurf detection)`);
  lines.push(`若 |Pearson r| ≥ 0.3 → 可建 \`anomaly → initial_elo\` 對映表給新玩家估開局 ELO.`);
  lines.push(`Pearson r 實測 = ${pearson.toFixed(4)}.`);
  if (Math.abs(pearson) >= 0.3) {
    lines.push(`→ **建議 v8 hook**: smurf detection — 新玩家 5 場 R1P1 後若 anomaly% 偏離 ELO bucket 中位 > 1σ → flag 為 smurf 候選.`);
  } else {
    lines.push(`→ **不建議**: 相關性弱, anomaly 不能當 ELO proxy. (但仍可保留 per-role anomaly prior 給 AI 行為模仿)`);
  }
  lines.push('');
  lines.push(`### 9.2 Per-role anomaly prior 給 AI 模仿`);
  lines.push(`AI 模仿 X 玩家時, 根據 X 的 ELO bucket 抽該 bucket 的 per-role anomaly% 作為 prior, 而非 X 的個人 anomaly% (人少 noise 大).`);
  lines.push('');

  lines.push('## 10. 限制');
  lines.push('');
  lines.push('1. **Proxy ELO**: 用簡化 K=20 win/loss replay, 沒套 EloConfig 的 role weight / outcome weight, 排序與真 ELO 接近但絕對值不同.');
  lines.push('2. **Anomaly 限定 R1P1**: 與 L132 對齊, 後續 round 異常票可由 mission history 解釋.');
  lines.push('3. **Min thresholds**: 10 games + 5 R1 votes (寬鬆 baseline).');
  lines.push('4. **`sheets:unknown`** 是占位 UUID 涵蓋所有歷史不識玩家, 在 ELO 計算上會被當單一玩家(高估其 ELO 變動). 解讀建議過濾掉看 robust delta.');
  lines.push('');

  lines.push('## 11. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 不跑 self-play');
  lines.push('- [x] 不通知 Edward');
  lines.push('- [x] 不 git commit');
  lines.push('- [x] 3-outcome split 已 fold-back');
  lines.push('');

  lines.push('## 12. 完成資料');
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
  console.log(`Total games: ${allGames.length}, real: ${realGames.length}, players: ${playerHistory.size}, eligible: ${eligibleElos.length}, pearson: ${pearson.toFixed(4)}`);
}

main().then(() => {
  process.exit(0);
}).catch((err: unknown) => {
  console.error('FAIL', err);
  process.exit(1);
});
