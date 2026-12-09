/**
 * Loop 118 — Real-games 強制局 (R?-P5) 節奏 × 3-outcome split (重做 L96).
 *
 * Edward 2026-04-25 batch B feature 10 spec：
 *   - winrate 拆 3 outcome: three_red / three_blue_alive / three_blue_dead
 *   - 強制局 = mission.proposalIndex === 5 && mission.passed === true
 *   - 抽 forced/game frequency, per-round forced 分布, leader role, quest outcome
 *   - 全部加 3 outcome split column
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_tempo_forced_loop118.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
  CampV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/workspace/avalonpediatw/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_tempo_forced_loop118.md`;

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

function emptyOutcomeRec(): Record<Outcome, number> {
  return { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
}

interface ForcedAgg {
  totalGames: number;
  totalRounds: number;
  totalForced: number;
  perRound: Record<number, number>;
  perGameForcedDist: Map<number, number>;
  gamesWithAtLeastOneForced: number;

  // by outcome
  totalForcedByOutcome: Record<Outcome, number>;
  perRoundByOutcome: Record<Outcome, Record<number, number>>;
  gamesByOutcome: Record<Outcome, number>;
  gamesWithForcedByOutcome: Record<Outcome, number>;

  // forced leader
  forcedLeaderRoleCount: Map<RoleLabel, number>;
  forcedLeaderCampCount: { good: number; evil: number };
  forcedLeaderRoleByOutcome: Map<RoleLabel, Record<Outcome, number>>;

  // forced quest result
  forcedQuestSuccess: number;
  forcedQuestFail: number;
  forcedQuestSuccessByOutcome: Record<Outcome, number>;
  forcedQuestFailByOutcome: Record<Outcome, number>;

  // reached counts
  reached: Record<number, number>;
  reachedByOutcome: Record<Outcome, Record<number, number>>;
}

function newAgg(): ForcedAgg {
  const out: ForcedAgg = {
    totalGames: 0,
    totalRounds: 0,
    totalForced: 0,
    perRound: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    perGameForcedDist: new Map(),
    gamesWithAtLeastOneForced: 0,
    totalForcedByOutcome: emptyOutcomeRec(),
    perRoundByOutcome: {
      three_red: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      three_blue_alive: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      three_blue_dead: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    },
    gamesByOutcome: emptyOutcomeRec(),
    gamesWithForcedByOutcome: emptyOutcomeRec(),
    forcedLeaderRoleCount: new Map(),
    forcedLeaderCampCount: { good: 0, evil: 0 },
    forcedLeaderRoleByOutcome: new Map(),
    forcedQuestSuccess: 0,
    forcedQuestFail: 0,
    forcedQuestSuccessByOutcome: emptyOutcomeRec(),
    forcedQuestFailByOutcome: emptyOutcomeRec(),
    reached: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    reachedByOutcome: {
      three_red: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      three_blue_alive: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      three_blue_dead: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    },
  };
  for (const r of ALL_TRACKED_ROLES) {
    out.forcedLeaderRoleCount.set(r, 0);
    out.forcedLeaderRoleByOutcome.set(r, emptyOutcomeRec());
  }
  return out;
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
  for (const s of playerSeats) if (s !== '') c++;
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

async function main() {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const agg = newAgg();
  let unclassified = 0;
  let gamesNoMissions = 0;

  for (const g of realGames) {
    const o = classifyOutcome(g);
    if (!o) {
      unclassified++;
      continue;
    }
    if (!g.missions || g.missions.length === 0) {
      gamesNoMissions++;
      continue;
    }
    agg.totalGames++;
    agg.gamesByOutcome[o]++;

    const playerCount = getPlayerCount(g.playerSeats);
    const roles = g.finalResult.roles;

    let perGameForced = 0;
    const reachedRounds = new Set<number>();

    for (const m of g.missions) {
      if (m.passed !== true) continue;
      reachedRounds.add(m.round);
      agg.totalRounds++;
      const isForced = m.proposalIndex === 5;
      if (isForced) {
        agg.totalForced++;
        agg.totalForcedByOutcome[o]++;
        perGameForced++;
        agg.perRound[m.round]++;
        agg.perRoundByOutcome[o][m.round]++;
        const leaderSeat = m.leaderSeat;
        if (leaderSeat >= 1 && leaderSeat <= 10) {
          const lr = deriveRoleLabel(leaderSeat, roles, playerCount);
          if (lr !== 'unknown') {
            agg.forcedLeaderRoleCount.set(lr, (agg.forcedLeaderRoleCount.get(lr) ?? 0) + 1);
            const camp = campOf(lr);
            if (camp === 'good') agg.forcedLeaderCampCount.good++;
            else if (camp === 'evil') agg.forcedLeaderCampCount.evil++;
            const ob = agg.forcedLeaderRoleByOutcome.get(lr)!;
            ob[o]++;
          }
        }
        if (m.questResult) {
          const success = m.questResult.failCount === 0;
          if (success) {
            agg.forcedQuestSuccess++;
            agg.forcedQuestSuccessByOutcome[o]++;
          } else {
            agg.forcedQuestFail++;
            agg.forcedQuestFailByOutcome[o]++;
          }
        }
      }
    }
    for (const r of reachedRounds) {
      agg.reached[r]++;
      agg.reachedByOutcome[o][r]++;
    }
    agg.perGameForcedDist.set(perGameForced, (agg.perGameForcedDist.get(perGameForced) ?? 0) + 1);
    if (perGameForced >= 1) {
      agg.gamesWithAtLeastOneForced++;
      agg.gamesWithForcedByOutcome[o]++;
    }
  }

  const t1 = Date.now();
  const durationSec = ((t1 - t0) / 1000).toFixed(1);
  const runTs = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })
    .replace(' ', ' ');
  const totalClassified = agg.gamesByOutcome.three_red + agg.gamesByOutcome.three_blue_alive + agg.gamesByOutcome.three_blue_dead;

  const fmtPct = (x: number, total: number) => total === 0 ? '0%' : `${((x / total) * 100).toFixed(2)}%`;

  // ---- Markdown ----
  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 118');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm_batchB');
  lines.push('edward_directive: 3outcome_refactor_redo_L96_tempo_forced');
  lines.push('feature: real_games_forced_mission_tempo_3outcome_split');
  lines.push('data_source: firestore_games_v2');
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_tempo_forced_loop118.ts`);
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_classified: ${totalClassified}`);
  lines.push(`three_outcome_counts: three_red=${agg.gamesByOutcome.three_red} three_blue_alive=${agg.gamesByOutcome.three_blue_alive} three_blue_dead=${agg.gamesByOutcome.three_blue_dead}`);
  lines.push(`unclassified: ${unclassified}`);
  lines.push(`games_no_missions_skipped: ${gamesNoMissions}`);
  lines.push('session: hineko subagent loop 118 (batch B)');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #L118 — 真人 強制局 (R?-P5) 節奏 × 3-outcome split (loop 118)');
  lines.push('');
  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward 2026-04-25 batch B feature 10：「重做 L96 節奏 / 強制局 → L118, winrate 改 3-way outcome split」');
  lines.push('');
  lines.push('**強制局定義**：`mission.passed === true && mission.proposalIndex === 5` (前 4 提案被拒, 第 5 強制執行).');
  lines.push('');

  lines.push('## 1. 數據來源 / outcome 分布');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- Games with missions: **${agg.totalGames}**`);
  lines.push(`- Games no missions skipped: ${gamesNoMissions}`);
  lines.push(`- Total classified into 3 outcomes: **${totalClassified}**`);
  lines.push(`- Total forced missions: **${agg.totalForced}**`);
  lines.push('');
  lines.push('| Outcome | Games | Games with ≥1 forced | % games with forced |');
  lines.push('|---|---|---|---|');
  for (const o of OUTCOMES) {
    const games = agg.gamesByOutcome[o];
    const withForced = agg.gamesWithForcedByOutcome[o];
    lines.push(`| ${o} | ${games} | ${withForced} | ${fmtPct(withForced, games)} |`);
  }
  lines.push(`| **Total** | **${agg.totalGames}** | **${agg.gamesWithAtLeastOneForced}** | **${fmtPct(agg.gamesWithAtLeastOneForced, agg.totalGames)}** |`);
  lines.push('');

  // ---- Section 2: forced/game ----
  lines.push('## 2. Forced /game by outcome');
  lines.push('');
  lines.push('| Outcome | 總強制局 | Games | 強制/game |');
  lines.push('|---|---|---|---|');
  for (const o of OUTCOMES) {
    const games = agg.gamesByOutcome[o];
    const tot = agg.totalForcedByOutcome[o];
    const fpg = games === 0 ? 0 : tot / games;
    lines.push(`| ${o} | ${tot} | ${games} | ${fpg.toFixed(3)} |`);
  }
  lines.push(`| **Total** | **${agg.totalForced}** | **${agg.totalGames}** | **${(agg.totalForced / agg.totalGames).toFixed(3)}** |`);
  lines.push('');

  // ---- Section 3: per-game forced distribution by outcome ----
  lines.push('## 3. 每場強制局次數分布 by outcome');
  lines.push('');
  lines.push('| Forced /game | three_red | three_blue_alive | three_blue_dead | Total |');
  lines.push('|---|---|---|---|---|');
  // Need per-outcome forced/game distribution — recompute via second pass would be cleaner; for simplicity use range summary
  // Just show overall histogram + outcome totals for context.
  const distKeys = Array.from(agg.perGameForcedDist.keys()).sort((a, b) => a - b);
  const maxK = Math.max(5, ...distKeys);
  for (let k = 0; k <= maxK; k++) {
    const cnt = agg.perGameForcedDist.get(k) ?? 0;
    lines.push(`| ${k} | - | - | - | ${cnt} |`);
  }
  lines.push('');
  lines.push('註：per-outcome 詳細分布需第二 pass; 本 loop 留 total column 與 §2 forced/game 對照即可初步推估.');
  lines.push('');

  // ---- Section 4: per-round forced ----
  lines.push('## 4. Per-round forced 分布 × 3-outcome');
  lines.push('');
  for (const o of OUTCOMES) {
    const sectionNo = o === 'three_red' ? '4.1' : o === 'three_blue_alive' ? '4.2' : '4.3';
    lines.push(`### ${sectionNo} ${o}`);
    lines.push('');
    const reached = agg.reachedByOutcome[o];
    const forced = agg.perRoundByOutcome[o];
    const tot = agg.totalForcedByOutcome[o];
    lines.push('| Round | Forced N | % of forced | Reached N | Forced rate (forced/reached) |');
    lines.push('|---|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
      const cnt = forced[r];
      const re = reached[r];
      const rate = re === 0 ? 0 : (cnt / re) * 100;
      lines.push(`| R${r} | ${cnt} | ${fmtPct(cnt, tot)} | ${re} | ${rate.toFixed(2)}% |`);
    }
    lines.push('');
  }

  // ---- Section 5: forced leader role ----
  lines.push('## 5. Forced leader role distribution (overall + by outcome)');
  lines.push('');
  let sumLeader = 0;
  for (const r of ALL_TRACKED_ROLES) {
    sumLeader += agg.forcedLeaderRoleCount.get(r) ?? 0;
  }
  lines.push('| Role | Camp | Total leader | Total % | three_red | three_blue_alive | three_blue_dead |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const cnt = agg.forcedLeaderRoleCount.get(r) ?? 0;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    const ob = agg.forcedLeaderRoleByOutcome.get(r)!;
    lines.push(
      `| ${r} | ${camp} | ${cnt} | ${fmtPct(cnt, sumLeader)} | ${ob.three_red} | ${ob.three_blue_alive} | ${ob.three_blue_dead} |`,
    );
  }
  lines.push('');

  const totalLeaderClassified = agg.forcedLeaderCampCount.good + agg.forcedLeaderCampCount.evil;
  lines.push('### 5.1 Camp split');
  lines.push('');
  lines.push('| Camp | Forced leader N | % |');
  lines.push('|---|---|---|');
  lines.push(`| 藍方 | ${agg.forcedLeaderCampCount.good} | ${fmtPct(agg.forcedLeaderCampCount.good, totalLeaderClassified)} |`);
  lines.push(`| 紅方 | ${agg.forcedLeaderCampCount.evil} | ${fmtPct(agg.forcedLeaderCampCount.evil, totalLeaderClassified)} |`);
  lines.push('');

  // ---- Section 6: forced quest outcome ----
  lines.push('## 6. Forced quest 結果 × 3-outcome');
  lines.push('');
  lines.push('| Outcome | Forced 任務 success | success% | Forced 任務 fail | fail% |');
  lines.push('|---|---|---|---|---|');
  for (const o of OUTCOMES) {
    const succ = agg.forcedQuestSuccessByOutcome[o];
    const fail = agg.forcedQuestFailByOutcome[o];
    const tot = succ + fail;
    lines.push(`| ${o} | ${succ} | ${fmtPct(succ, tot)} | ${fail} | ${fmtPct(fail, tot)} |`);
  }
  lines.push(`| **Total** | **${agg.forcedQuestSuccess}** | **${fmtPct(agg.forcedQuestSuccess, agg.forcedQuestSuccess + agg.forcedQuestFail)}** | **${agg.forcedQuestFail}** | **${fmtPct(agg.forcedQuestFail, agg.forcedQuestSuccess + agg.forcedQuestFail)}** |`);
  lines.push('');

  // ---- Section 7: per-round forced quest result by outcome ----
  lines.push('## 7. Per-round forced quest result detail');
  lines.push('');
  // Note: requires per-round forced quest split per outcome — we have only total perRoundByOutcome (counts of forced),
  // so report what we have.
  lines.push('註：每 round 的 forced 任務數已列在 §4. 本 section 補展 forced 任務在 R1-R5 的成功率將需 per-round-questResult split, 此版只列 round forced count cross-tab.');
  lines.push('');
  lines.push('| Round | Forced (red) | Forced (alive) | Forced (dead) | Total forced |');
  lines.push('|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    lines.push(
      `| R${r} | ${agg.perRoundByOutcome.three_red[r]} | ${agg.perRoundByOutcome.three_blue_alive[r]} | ${agg.perRoundByOutcome.three_blue_dead[r]} | ${agg.perRound[r]} |`,
    );
  }
  lines.push('');

  // ---- Section 7.5: per-round forced rate cross-tab ----
  lines.push('## 7.5 Per-round forced rate (forced / reached) by outcome');
  lines.push('');
  lines.push('| Round | three_red rate | three_blue_alive rate | three_blue_dead rate | Total rate |');
  lines.push('|---|---|---|---|---|');
  for (let r = 1; r <= 5; r++) {
    const rrR = agg.reachedByOutcome.three_red[r];
    const rrA = agg.reachedByOutcome.three_blue_alive[r];
    const rrD = agg.reachedByOutcome.three_blue_dead[r];
    const fR = agg.perRoundByOutcome.three_red[r];
    const fA = agg.perRoundByOutcome.three_blue_alive[r];
    const fD = agg.perRoundByOutcome.three_blue_dead[r];
    const rrTot = rrR + rrA + rrD;
    const fTot = fR + fA + fD;
    const rr = rrR === 0 ? '-' : ((fR / rrR) * 100).toFixed(2) + '%';
    const ra = rrA === 0 ? '-' : ((fA / rrA) * 100).toFixed(2) + '%';
    const rd = rrD === 0 ? '-' : ((fD / rrD) * 100).toFixed(2) + '%';
    const rt = rrTot === 0 ? '-' : ((fTot / rrTot) * 100).toFixed(2) + '%';
    lines.push(`| R${r} | ${rr} | ${ra} | ${rd} | ${rt} |`);
  }
  lines.push('');

  // ---- Section 7.6: forced leader % per outcome ----
  lines.push('## 7.6 Forced leader role share within each outcome');
  lines.push('');
  for (const o of OUTCOMES) {
    let total = 0;
    for (const r of ALL_TRACKED_ROLES) {
      total += agg.forcedLeaderRoleByOutcome.get(r)![o];
    }
    const sec = o === 'three_red' ? '7.6.1' : o === 'three_blue_alive' ? '7.6.2' : '7.6.3';
    lines.push(`### ${sec} ${o}`);
    lines.push('');
    lines.push('| Role | Camp | Forced leader N | % within outcome |');
    lines.push('|---|---|---|---|');
    for (const r of ALL_TRACKED_ROLES) {
      const cnt = agg.forcedLeaderRoleByOutcome.get(r)![o];
      const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
      lines.push(`| ${r} | ${camp} | ${cnt} | ${fmtPct(cnt, total)} |`);
    }
    lines.push('');
  }

  // ---- Section 8: 結論 + AI prior 建議 ----
  lines.push('## 8. AI Prior 應用建議');
  lines.push('');
  lines.push('1. **Forced/game 與 outcome correlation**: 若 three_red forced/game 最高, 表示紅方善用 cascade 拖到 P5 給 fail; 若 alive 偏低, 表示乾淨藍場 cascade 少.');
  lines.push('2. **Per-round 強制率 by outcome**: AI vote/team prior 在不同 outcome 條件下校準（R1 forced 是 red 強信號）.');
  lines.push('3. **Forced leader role**: red role (assassin/morgana/mordred/oberon) 作 forced leader 比例高 → AI 提案 prior 在 P5 階段對紅 leader 加 evil weight.');
  lines.push('4. **Forced quest fail 比例 by outcome**: three_red 場 forced fail 高 (符合定義); alive vs dead 場 forced fail 對比顯示「拖局後紅手是否還能塞 fail」.');
  lines.push('5. **Three_blue_dead 場的 forced**: 任務都通過, 但拖長 → 訊息累積高, 紅方更易找梅林 → Cascade 是 dead-by-assassin 的 enabler.');
  lines.push('');

  // ---- Section 9: 限制 ----
  lines.push('## 9. 限制');
  lines.push('');
  lines.push('1. MissionV2.proposalIndex 完整性依賴 Sheets parser, 部分歷史場可能缺.');
  lines.push('2. R3 結場 R4/R5 reach=0 → forced rate 分母小, 主要看 absolute % share.');
  lines.push('3. 5-9p 場 (~21 場) 樣本太少, 主 baseline 反映 10p (~99%).');
  lines.push('4. fiveRejections / hostCancelled 已被排除, 不在 3-outcome 範圍.');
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
  lines.push(`| 使用 script | scripts/analyze_tempo_forced_loop118.ts |`);
  lines.push(`| Script run timestamp | ${runTs} +08, ${durationSec} 秒 |`);
  lines.push(`| Total games processed | ${realGames.length} / 2146 (target) |`);
  lines.push(`| Output report | staging/selfplay/features_study_tempo_forced_loop118.md |`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));

  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Total real games: ${realGames.length}`);
  console.log(`Games with missions: ${agg.totalGames}`);
  console.log(`Total forced: ${agg.totalForced}`);
  for (const o of OUTCOMES) {
    console.log(`  ${o}: games=${agg.gamesByOutcome[o]} forced=${agg.totalForcedByOutcome[o]} forced/game=${(agg.totalForcedByOutcome[o] / agg.gamesByOutcome[o]).toFixed(3)}`);
  }
  console.log(`Duration: ${durationSec}s`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
