/**
 * Loop 122 — R1 outcome × R1 leader role × R1 team comp × 3-outcome split (redo of L105).
 *
 * Edward 17:14 OVERRIDE (2026-04-25): 14 features 全用 3-outcome 重跑.
 *   L105 用 2-outcome (good/evil) 看 R1 outcome × leader role × team comp 9 cells.
 *   L121 拆 3-outcome:
 *     - three_red: 紅方任務勝 (winReason=threeRed)
 *     - three_blue_alive: 藍方任務勝梅林倖存 (winReason=threeBlue_merlinAlive)
 *     - three_blue_dead: 藍方任務勝但梅林被刺 (winReason=threeBlue_merlinKilled)
 *
 *   R1=success × loyal R1 leader → final 3-outcome 分布?
 *   R1=fail × merlin R1 leader → final 3-outcome 分布?
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_r1_outcome_3outcome_loop122.md`;

type RoleLabel = 'merlin' | 'percival' | 'loyal' | 'assassin' | 'morgana' | 'mordred' | 'oberon' | 'unknown';
type OutcomeKey = 'three_red' | 'three_blue_alive' | 'three_blue_dead';
type R1OutcomeKey = 'success' | 'fail';
type R1TeamCompKey = 'all_blue' | 'mostly_blue' | 'mixed' | 'mostly_red' | 'all_red';

const BLUE_ROLES = new Set<RoleLabel>(['merlin', 'percival', 'loyal']);
const RED_ROLES = new Set<RoleLabel>(['assassin', 'morgana', 'mordred', 'oberon']);

function classifyOutcome(winReason: string): OutcomeKey {
  if (winReason === 'threeRed') return 'three_red';
  if (winReason === 'threeBlue_merlinKilled') return 'three_blue_dead';
  return 'three_blue_alive';
}

interface CellStats3 {
  count: number;
  three_red: number;
  three_blue_alive: number;
  three_blue_dead: number;
}
function newCell(): CellStats3 {
  return { count: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
}

function addOutcome(c: CellStats3, o: OutcomeKey): void {
  c.count++;
  c[o]++;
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

function teamCompClass(blue: number, red: number): R1TeamCompKey {
  const total = blue + red;
  if (total === 0) return 'mixed';
  if (red === 0) return 'all_blue';
  if (blue === 0) return 'all_red';
  if (blue === red) return 'mixed';
  if (blue > red) return 'mostly_blue';
  return 'mostly_red';
}

async function main(): Promise<void> {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  // R1 outcome only baseline
  const byOutcome: Record<R1OutcomeKey, CellStats3> = {
    success: newCell(), fail: newCell(),
  };

  // R1 outcome × R1 leader role
  const byOutcomeAndLeaderRole = new Map<string, CellStats3>();
  for (const o of ['success', 'fail'] as R1OutcomeKey[]) {
    for (const r of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
      byOutcomeAndLeaderRole.set(`${o}:${r}`, newCell());
    }
  }

  // R1 outcome × R1 team comp
  const byOutcomeAndComp = new Map<string, CellStats3>();
  for (const o of ['success', 'fail'] as R1OutcomeKey[]) {
    for (const c of ['all_blue', 'mostly_blue', 'mixed', 'mostly_red', 'all_red'] as R1TeamCompKey[]) {
      byOutcomeAndComp.set(`${o}:${c}`, newCell());
    }
  }

  // R1 outcome × R1 leader role × R1 team comp (3-d)
  const byOutcomeAndLeaderRoleAndComp = new Map<string, CellStats3>();

  for (const g of realGames) {
    const wr = g.finalResult.winReason;
    const outcome = classifyOutcome(wr);
    const roles = g.finalResult.roles;
    const playerCount = getPlayerCount(g.playerSeats);

    if (!g.missions || g.missions.length === 0) continue;
    const r1Missions = g.missions.filter((m) => m.round === 1);
    if (r1Missions.length === 0) continue;
    const r1Passed = r1Missions.find((m) => m.passed && m.questResult);
    if (!r1Passed || !r1Passed.questResult) continue;

    const r1Outcome: R1OutcomeKey = r1Passed.questResult.failCount > 0 ? 'fail' : 'success';

    const r1LeaderSeat = r1Passed.leaderSeat;
    const r1Team = r1Passed.teamSeats;

    const leaderRole = deriveRoleLabel(r1LeaderSeat, roles);

    let blueCount = 0, redCount = 0;
    for (const seat of r1Team) {
      const r = deriveRoleLabel(seat, roles);
      if (BLUE_ROLES.has(r)) blueCount++;
      if (RED_ROLES.has(r)) redCount++;
    }
    const comp = teamCompClass(blueCount, redCount);

    addOutcome(byOutcome[r1Outcome], outcome);
    const k1 = `${r1Outcome}:${leaderRole}`;
    addOutcome(byOutcomeAndLeaderRole.get(k1)!, outcome);
    const k2 = `${r1Outcome}:${comp}`;
    addOutcome(byOutcomeAndComp.get(k2)!, outcome);
    const k3 = `${r1Outcome}:${leaderRole}:${comp}`;
    let c = byOutcomeAndLeaderRoleAndComp.get(k3);
    if (!c) {
      c = newCell();
      byOutcomeAndLeaderRoleAndComp.set(k3, c);
    }
    addOutcome(c, outcome);
  }

  // ---- Output ----
  const tEnd = Date.now();
  const lines: string[] = [];
  const ts = new Date(tEnd).toISOString();

  lines.push('---');
  lines.push(`ts: ${ts}`);
  lines.push(`loop_iter: 122`);
  lines.push(`self_initiated: false`);
  lines.push(`dispatcher: hineko_subsession_gm`);
  lines.push(`edward_directive: 14_features_3_outcome_redo_r1_outcome_x_leader_x_comp`);
  lines.push(`feature: r1_outcome_x_leader_role_x_team_comp_3_outcome_split`);
  lines.push(`supersedes: features_study_r1_outcome_final_loop105.md`);
  lines.push(`data_source: firestore_games_v2`);
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_r1_outcome_3outcome_loop122.ts`);
  lines.push(`script_run_ts: ${ts}`);
  lines.push(`artifact_3outcome_split: true`);
  lines.push(`session: hineko subagent loop 122 batch C`);
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #14 — R1 outcome × leader role × team comp × 3-outcome split (loop 122)');
  lines.push('');
  lines.push('## 0. Edward OVERRIDE 對齊');
  lines.push('');
  lines.push('Edward 17:14 OVERRIDE: 14 features 全用 3-outcome 重跑.');
  lines.push('原 L105 finding: loyal R1=success → 藍贏率 +26pp; assassin R1=success 反向陷阱.');
  lines.push('L122 拆 3-outcome 看 loyal R1 success 多偏向 alive 還是 dead?');
  lines.push('');

  lines.push('## 1. R1 outcome → final 3-outcome (baseline)');
  lines.push('');
  lines.push('| R1 outcome | Count | three_red | three_blue_alive | three_blue_dead | three_red% | alive% | dead% |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const o of ['success', 'fail'] as R1OutcomeKey[]) {
    const c = byOutcome[o];
    const tot = c.count;
    if (tot === 0) {
      lines.push(`| ${o} | 0 | 0 | 0 | 0 | n/a | n/a | n/a |`);
      continue;
    }
    lines.push(`| ${o} | ${tot} | ${c.three_red} | ${c.three_blue_alive} | ${c.three_blue_dead} | ${(100 * c.three_red / tot).toFixed(2)}% | ${(100 * c.three_blue_alive / tot).toFixed(2)}% | ${(100 * c.three_blue_dead / tot).toFixed(2)}% |`);
  }
  lines.push('');

  lines.push('## 2. R1 outcome × leader role → 3-outcome (核心交叉一)');
  lines.push('');
  for (const o of ['success', 'fail'] as R1OutcomeKey[]) {
    lines.push(`### 2.${o === 'success' ? '1' : '2'} R1=${o}`);
    lines.push('');
    lines.push('| Leader role | Camp | Count | three_red | alive | dead | three_red% | alive% | dead% | dead/blueWin% |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const r of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
      const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
      const c = byOutcomeAndLeaderRole.get(`${o}:${r}`)!;
      const tot = c.count;
      if (tot === 0) {
        lines.push(`| ${r} | ${camp} | 0 | 0 | 0 | 0 | n/a | n/a | n/a | n/a |`);
        continue;
      }
      const blueWin = c.three_blue_alive + c.three_blue_dead;
      const carry = blueWin > 0 ? (100 * c.three_blue_dead / blueWin).toFixed(2) : 'n/a';
      lines.push(`| ${r} | ${camp} | ${tot} | ${c.three_red} | ${c.three_blue_alive} | ${c.three_blue_dead} | ${(100 * c.three_red / tot).toFixed(2)}% | ${(100 * c.three_blue_alive / tot).toFixed(2)}% | ${(100 * c.three_blue_dead / tot).toFixed(2)}% | ${carry}% |`);
    }
    lines.push('');
  }

  lines.push('## 3. R1 outcome × team comp → 3-outcome');
  lines.push('');
  for (const o of ['success', 'fail'] as R1OutcomeKey[]) {
    lines.push(`### 3.${o === 'success' ? '1' : '2'} R1=${o}`);
    lines.push('');
    lines.push('| Team comp | Count | three_red% | alive% | dead% |');
    lines.push('|---|---|---|---|---|');
    for (const cc of ['all_blue', 'mostly_blue', 'mixed', 'mostly_red', 'all_red'] as R1TeamCompKey[]) {
      const c = byOutcomeAndComp.get(`${o}:${cc}`)!;
      const tot = c.count;
      if (tot === 0) {
        lines.push(`| ${cc} | 0 | n/a | n/a | n/a |`);
        continue;
      }
      lines.push(`| ${cc} | ${tot} | ${(100 * c.three_red / tot).toFixed(2)}% | ${(100 * c.three_blue_alive / tot).toFixed(2)}% | ${(100 * c.three_blue_dead / tot).toFixed(2)}% |`);
    }
    lines.push('');
  }

  lines.push('## 4. AI Prior (R1_OUTCOME_LEADER_COMP_3OUTCOME_PRIOR_2146)');
  lines.push('');
  lines.push('```typescript');
  lines.push('export const R1_OUTCOME_LEADER_COMP_3OUTCOME_PRIOR_2146 = {');
  lines.push(`  byOutcome: {`);
  for (const o of ['success', 'fail'] as R1OutcomeKey[]) {
    const c = byOutcome[o];
    lines.push(`    ${o}: { count: ${c.count}, three_red: ${c.three_red}, three_blue_alive: ${c.three_blue_alive}, three_blue_dead: ${c.three_blue_dead} },`);
  }
  lines.push(`  },`);
  lines.push(`  byOutcomeAndLeaderRole: {`);
  for (const o of ['success', 'fail'] as R1OutcomeKey[]) {
    lines.push(`    ${o}: {`);
    for (const r of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
      const c = byOutcomeAndLeaderRole.get(`${o}:${r}`)!;
      lines.push(`      ${r}: { count: ${c.count}, three_red: ${c.three_red}, three_blue_alive: ${c.three_blue_alive}, three_blue_dead: ${c.three_blue_dead} },`);
    }
    lines.push(`    },`);
  }
  lines.push(`  },`);
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('## 5. 完成資料');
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
}

main().then(() => {
  process.exit(0);
}).catch((err: unknown) => {
  console.error('FAIL', err);
  process.exit(1);
});
