/**
 * Loop 105 — R1 outcome × R1 leader role × R1 team composition → final winrate.
 *
 * Edward directive (real games features pivot):
 *   L91 已抽 prefix prior (xx → 26%, oo → 95%) — 純 round outcome 維度.
 *   L105 加深: per R1 結局 (success / fail) × R1 leader role (7 cells) × R1 team
 *   composition (mostly blue / mostly red / mixed) → final result probability.
 *
 *   AI 可用 R1 outcome 結合 leader role 做更細 prior. 例: R1 fail leader=loyal vs
 *   R1 fail leader=assassin 後續 winrate 不同?
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_r1_outcome_final_loop105.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type { GameRecordV2, RolesV2, CampV2 } from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_r1_outcome_final_loop105.md`;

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

type R1Outcome = 'success' | 'fail';
type TeamComp = 'mostly_blue' | 'mostly_red' | 'mixed' | 'all_blue' | 'all_red';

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

/**
 * 把 (blue,red) 分類成 5 類:
 *   all_blue: 完全藍 (red=0)
 *   mostly_blue: 藍多於紅
 *   mixed: 等量
 *   mostly_red: 紅多於藍
 *   all_red: 完全紅 (blue=0)
 *
 * 註: R1 team 規模通常 2 (5p) 或 3 (10p). 在 10p R1 team size=2, 故 (2,0) (1,1) (0,2)
 * 三種; 大格分類縮為:
 *   all_blue → mostly_blue (合併, R1 team=2 沒 "mostly")
 *   all_red  → mostly_red
 *   mixed    → mixed (1,1)
 *
 * 為求 finer granularity, 同時提供 (blue,red) 計數 cross-tab.
 */
function classifyTeamComp(blueCount: number, redCount: number): TeamComp {
  if (redCount === 0) return blueCount > 1 ? 'mostly_blue' : 'all_blue';
  if (blueCount === 0) return redCount > 1 ? 'mostly_red' : 'all_red';
  if (blueCount > redCount) return 'mostly_blue';
  if (redCount > blueCount) return 'mostly_red';
  return 'mixed';
}

interface CellStats {
  count: number;
  goodWins: number;
  evilWins: number;
}

function newCell(): CellStats {
  return { count: 0, goodWins: 0, evilWins: 0 };
}

function pct(num: number, denom: number): string {
  if (denom === 0) return '–';
  return `${((num / denom) * 100).toFixed(2)}%`;
}

async function main() {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  // ---- Aggregations ----
  // (1) R1 outcome → final
  const r1OutcomeMap = new Map<R1Outcome, CellStats>();
  r1OutcomeMap.set('success', newCell());
  r1OutcomeMap.set('fail', newCell());

  // (2) R1 outcome × R1 leader role
  // key: `${outcome}:${role}`
  const outcomeByLeaderRole = new Map<string, CellStats>();
  for (const o of ['success', 'fail'] as R1Outcome[]) {
    for (const r of ALL_TRACKED_ROLES) {
      outcomeByLeaderRole.set(`${o}:${r}`, newCell());
    }
  }

  // (3) R1 outcome × R1 team composition (5-class)
  const outcomeByTeamComp = new Map<string, CellStats>();
  const TEAM_COMPS: TeamComp[] = ['all_blue', 'mostly_blue', 'mixed', 'mostly_red', 'all_red'];
  for (const o of ['success', 'fail'] as R1Outcome[]) {
    for (const c of TEAM_COMPS) {
      outcomeByTeamComp.set(`${o}:${c}`, newCell());
    }
  }

  // (4) Per (blue,red) raw count cross-tab — by playerCount sub-table
  // key: `${pc}:${outcome}:${blue}-${red}`
  const outcomeByBlueRed = new Map<string, CellStats>();

  // (5) R1 outcome × R1 leader role × R1 team comp (3-d cross-tab)
  // key: `${outcome}:${role}:${comp}`
  const outcomeByLeaderRoleAndComp = new Map<string, CellStats>();

  // (6) Leader role baseline (no R1 outcome) — 控制變量
  const leaderRoleBaseline = new Map<RoleLabel, CellStats>();
  for (const r of ALL_TRACKED_ROLES) leaderRoleBaseline.set(r, newCell());

  // diagnostics
  let gamesNoR1 = 0;
  let gamesR1NoQuest = 0; // R1 mission 沒 passed (五連否決等罕見)
  let gamesUnknownLeader = 0;
  let totalR1ProcessedGames = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const roles = g.finalResult.roles;
    const winnerCamp = g.finalResult.winnerCamp;

    // Find R1 mission (round=1, passed)
    if (!g.missions || g.missions.length === 0) {
      gamesNoR1++;
      continue;
    }
    // R1 missions; pick the one that passed (有 questResult)
    const r1Missions = g.missions.filter((m) => m.round === 1);
    if (r1Missions.length === 0) {
      gamesNoR1++;
      continue;
    }
    const r1Passed = r1Missions.find((m) => m.passed && m.questResult);
    if (!r1Passed || !r1Passed.questResult) {
      // R1 全部 reject (5 rejections at R1 — 罕見)
      gamesR1NoQuest++;
      continue;
    }

    const r1Outcome: R1Outcome = r1Passed.questResult.failCount > 0 ? 'fail' : 'success';

    // R1 leader role (the leader of the passed proposal)
    const r1LeaderSeat = r1Passed.leaderSeat;
    const r1LeaderRole = deriveRoleLabel(r1LeaderSeat, roles, playerCount);
    if (r1LeaderRole === 'unknown') {
      gamesUnknownLeader++;
      continue;
    }

    // R1 team composition: count blue / red in r1Passed.teamSeats
    let blueCount = 0;
    let redCount = 0;
    for (const ts of r1Passed.teamSeats) {
      const r = deriveRoleLabel(ts, roles, playerCount);
      const camp = campOf(r);
      if (camp === 'good') blueCount++;
      else if (camp === 'evil') redCount++;
    }
    const teamComp = classifyTeamComp(blueCount, redCount);

    const goodWon = winnerCamp === 'good';

    totalR1ProcessedGames++;

    // (1)
    {
      const c = r1OutcomeMap.get(r1Outcome)!;
      c.count++;
      if (goodWon) c.goodWins++;
      else c.evilWins++;
    }

    // (2)
    {
      const k = `${r1Outcome}:${r1LeaderRole}`;
      const c = outcomeByLeaderRole.get(k)!;
      c.count++;
      if (goodWon) c.goodWins++;
      else c.evilWins++;
    }

    // (3)
    {
      const k = `${r1Outcome}:${teamComp}`;
      const c = outcomeByTeamComp.get(k)!;
      c.count++;
      if (goodWon) c.goodWins++;
      else c.evilWins++;
    }

    // (4)
    {
      const k = `${playerCount}:${r1Outcome}:${blueCount}-${redCount}`;
      let c = outcomeByBlueRed.get(k);
      if (!c) {
        c = newCell();
        outcomeByBlueRed.set(k, c);
      }
      c.count++;
      if (goodWon) c.goodWins++;
      else c.evilWins++;
    }

    // (5)
    {
      const k = `${r1Outcome}:${r1LeaderRole}:${teamComp}`;
      let c = outcomeByLeaderRoleAndComp.get(k);
      if (!c) {
        c = newCell();
        outcomeByLeaderRoleAndComp.set(k, c);
      }
      c.count++;
      if (goodWon) c.goodWins++;
      else c.evilWins++;
    }

    // (6)
    {
      const c = leaderRoleBaseline.get(r1LeaderRole)!;
      c.count++;
      if (goodWon) c.goodWins++;
      else c.evilWins++;
    }
  }

  const t1 = Date.now();
  const durationSec = ((t1 - t0) / 1000).toFixed(1);
  const runTs = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }).replace(' ', ' ');

  // ---- Compose markdown ----
  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 105');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm');
  lines.push('edward_directive: real_games_features_analysis_pivot');
  lines.push('feature: r1_outcome_x_leader_role_x_team_composition_to_final_winrate');
  lines.push('data_source: firestore_games_v2');
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_r1_outcome_final_loop105.ts`);
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_r1_processed_games: ${totalR1ProcessedGames}`);
  lines.push(`games_no_r1_data: ${gamesNoR1}`);
  lines.push(`games_r1_no_quest: ${gamesR1NoQuest}`);
  lines.push(`games_unknown_r1_leader: ${gamesUnknownLeader}`);
  lines.push('session: hineko subagent loop 105');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #14 — R1 outcome × R1 leader role × R1 team composition → final winrate (loop 105)');
  lines.push('');

  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward「每 loop 深入分析 2147 場真實玩家牌譜，抽取可用 features 做得如何」+');
  lines.push('「廢話嗎」糾正副 session 偏題到 self-play.');
  lines.push('');
  lines.push('**對齊 L91 (quest sequences prefix prior)**: L91 已抽純 round outcome prefix prior');
  lines.push('(xx → 26.43% / oo → 95.40%). L105 補 *game-state* prior — 加深至 R1 outcome × R1 leader');
  lines.push('role (7 cells) × R1 team composition (5 類). AI 可用作: 當看到 R1 結局 + 知道 R1 leader');
  lines.push('role + 自己看得到團隊 composition (Merlin 視角 / 自己上隊視角) → 更細 prior 推 final result.');
  lines.push('');
  lines.push('**互補**: L91 是純 round outcome (5-d sequence). L88 是 R1-P1 leader pick. L86 是 role × seat baseline.');
  lines.push('L105 是 *post-R1 outcome* + leader role + team composition 三維交叉, 給 AI 中段推理用 prior.');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push('- Firestore `games_v2` collection');
  lines.push(`- Total real games (\`!hasAI && !casual\`): **${realGames.length}**`);
  lines.push(`- 含 R1 passed quest 場數 (用作分析 sample): **${totalR1ProcessedGames}**`);
  lines.push(`- 排除 — 無 missions / 無 R1 mission: ${gamesNoR1}`);
  lines.push(`- 排除 — R1 全 reject (5 rejections at R1, 罕見): ${gamesR1NoQuest}`);
  lines.push(`- 排除 — R1 leader unknown role (sheets 缺特殊角色): ${gamesUnknownLeader}`);
  lines.push('');

  // ============= 2. R1 outcome → final =============
  lines.push('## 2. R1 outcome → final winrate (baseline / control)');
  lines.push('');
  lines.push('對應 L91 §5.1 數據, 重新驗證於 L105 sample.');
  lines.push('');
  lines.push('| R1 outcome | Count | % | 好人勝 | 紅方勝 | **好人勝率** |');
  lines.push('|---|---|---|---|---|---|');
  {
    const oTotal = r1OutcomeMap.get('success')!.count + r1OutcomeMap.get('fail')!.count;
    for (const o of ['success', 'fail'] as R1Outcome[]) {
      const c = r1OutcomeMap.get(o)!;
      lines.push(
        `| R1=${o === 'success' ? 'success (o)' : 'fail (x)'} | ${c.count} | ${pct(c.count, oTotal)} | ${c.goodWins} | ${c.evilWins} | **${pct(c.goodWins, c.count)}** |`,
      );
    }
  }
  lines.push('');

  // ============= 3. R1 outcome × leader role =============
  lines.push('## 3. R1 outcome × R1 leader role → final winrate (核心交叉一)');
  lines.push('');
  lines.push('回答 Edward 提問: R1 fail leader=loyal vs R1 fail leader=assassin 後續 winrate 不同?');
  lines.push('');
  lines.push('| Leader role | Camp | R1=success Count | success 好人勝率 | R1=fail Count | fail 好人勝率 | **Δ (success−fail)** |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    const cs = outcomeByLeaderRole.get(`success:${r}`)!;
    const cf = outcomeByLeaderRole.get(`fail:${r}`)!;
    const wrS = cs.count === 0 ? null : (cs.goodWins / cs.count) * 100;
    const wrF = cf.count === 0 ? null : (cf.goodWins / cf.count) * 100;
    const delta = wrS !== null && wrF !== null ? `${(wrS - wrF >= 0 ? '+' : '') + (wrS - wrF).toFixed(2)}pp` : '–';
    lines.push(
      `| ${r} | ${camp} | ${cs.count} | ${pct(cs.goodWins, cs.count)} | ${cf.count} | ${pct(cf.goodWins, cf.count)} | **${delta}** |`,
    );
  }
  lines.push('');
  lines.push('**Leader role baseline (無條件)** 控制變量:');
  lines.push('');
  lines.push('| Leader role | Camp | Count | 好人勝率 (no R1 cond) |');
  lines.push('|---|---|---|---|');
  for (const r of ALL_TRACKED_ROLES) {
    const c = leaderRoleBaseline.get(r)!;
    const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
    lines.push(`| ${r} | ${camp} | ${c.count} | ${pct(c.goodWins, c.count)} |`);
  }
  lines.push('');

  // ============= 4. R1 outcome × team comp (5 類) =============
  lines.push('## 4. R1 outcome × R1 team composition → final winrate (核心交叉二)');
  lines.push('');
  lines.push('Team comp 5 類:');
  lines.push('- **all_blue**: team 100% 藍 (mostly 在 R1 team=2 時可能不存在 mostly_blue, 故合併)');
  lines.push('- **mostly_blue**: 藍 > 紅 (含 all_blue 在 team=2 case)');
  lines.push('- **mixed**: 藍=紅 數量');
  lines.push('- **mostly_red**: 紅 > 藍');
  lines.push('- **all_red**: team 100% 紅');
  lines.push('');
  lines.push('| Team comp | R1=success Count | success 好人勝率 | R1=fail Count | fail 好人勝率 | **Δ (success−fail)** |');
  lines.push('|---|---|---|---|---|---|');
  for (const c of TEAM_COMPS) {
    const cs = outcomeByTeamComp.get(`success:${c}`)!;
    const cf = outcomeByTeamComp.get(`fail:${c}`)!;
    const wrS = cs.count === 0 ? null : (cs.goodWins / cs.count) * 100;
    const wrF = cf.count === 0 ? null : (cf.goodWins / cf.count) * 100;
    const delta = wrS !== null && wrF !== null ? `${(wrS - wrF >= 0 ? '+' : '') + (wrS - wrF).toFixed(2)}pp` : '–';
    lines.push(
      `| ${c} | ${cs.count} | ${pct(cs.goodWins, cs.count)} | ${cf.count} | ${pct(cf.goodWins, cf.count)} | **${delta}** |`,
    );
  }
  lines.push('');

  // ============= 5. (blue,red) 細格 cross-tab per playerCount =============
  lines.push('## 5. (Blue,Red) 細格 cross-tab per playerCount');
  lines.push('');
  lines.push('精細分布 — R1 team 實際組成 (blue, red) 數量, by playerCount.');
  lines.push('');
  // collect playerCounts present
  const pcSet = new Set<number>();
  const brSet = new Set<string>(); // "blue-red"
  for (const k of outcomeByBlueRed.keys()) {
    const [pcStr, , br] = k.split(':');
    pcSet.add(Number(pcStr));
    brSet.add(br);
  }
  const pcSorted = Array.from(pcSet).sort((a, b) => a - b);
  const brSorted = Array.from(brSet).sort();

  for (const pc of pcSorted) {
    const pcCount = realGames.filter((g) => getPlayerCount(g.playerSeats) === pc).length;
    if (pcCount < 5) continue; // skip noise
    lines.push(`### 5.${pc} ${pc}-player games (N=${pcCount})`);
    lines.push('');
    lines.push('| (Blue,Red) | R1=success Count | success 好人勝率 | R1=fail Count | fail 好人勝率 |');
    lines.push('|---|---|---|---|---|');
    for (const br of brSorted) {
      const cs = outcomeByBlueRed.get(`${pc}:success:${br}`);
      const cf = outcomeByBlueRed.get(`${pc}:fail:${br}`);
      if ((!cs || cs.count === 0) && (!cf || cf.count === 0)) continue;
      const cscount = cs?.count ?? 0;
      const csWr = cs && cs.count > 0 ? pct(cs.goodWins, cs.count) : '–';
      const cfcount = cf?.count ?? 0;
      const cfWr = cf && cf.count > 0 ? pct(cf.goodWins, cf.count) : '–';
      lines.push(`| ${br} | ${cscount} | ${csWr} | ${cfcount} | ${cfWr} |`);
    }
    lines.push('');
  }

  // ============= 6. 3-d cross-tab: outcome × leader role × team comp =============
  lines.push('## 6. 3-d cross-tab: R1 outcome × R1 leader role × R1 team composition');
  lines.push('');
  lines.push('完整 heat-map (cell value = 好人勝率 / count). Cell N < 5 標 *. 主要看 N ≥ 20 的 cell.');
  lines.push('');
  for (const o of ['success', 'fail'] as R1Outcome[]) {
    lines.push(`### 6.${o === 'success' ? '1' : '2'} R1=${o}`);
    lines.push('');
    const headers = ['Leader role \\ Team comp', ...TEAM_COMPS];
    lines.push(`| ${headers.join(' | ')} |`);
    lines.push(`| ${headers.map(() => '---').join(' | ')} |`);
    for (const r of ALL_TRACKED_ROLES) {
      const camp = BLUE_ROLES.has(r) ? '藍' : '紅';
      const row = [`${r} (${camp})`];
      for (const tc of TEAM_COMPS) {
        const k = `${o}:${r}:${tc}`;
        const c = outcomeByLeaderRoleAndComp.get(k);
        if (!c || c.count === 0) {
          row.push('–');
        } else {
          const wr = (c.goodWins / c.count) * 100;
          const tag = c.count < 5 ? '*' : '';
          row.push(`${wr.toFixed(1)}% (n=${c.count}${tag})`);
        }
      }
      lines.push(`| ${row.join(' | ')} |`);
    }
    lines.push('');
  }
  lines.push('`*` = N < 5, 樣本太少 noise 大, 解讀只看 N ≥ 20 cell.');
  lines.push('');

  // ============= 7. Interesting cells =============
  lines.push('## 7. Interesting cells (N ≥ 30, 與 baseline 顯著偏離)');
  lines.push('');
  // overall baseline
  const overallSuccess = r1OutcomeMap.get('success')!;
  const overallFail = r1OutcomeMap.get('fail')!;
  const baseSuccessWr = overallSuccess.count > 0 ? (overallSuccess.goodWins / overallSuccess.count) * 100 : 0;
  const baseFailWr = overallFail.count > 0 ? (overallFail.goodWins / overallFail.count) * 100 : 0;

  lines.push(`Baseline: R1=success → 好人勝率 ${baseSuccessWr.toFixed(2)}%; R1=fail → 好人勝率 ${baseFailWr.toFixed(2)}%`);
  lines.push('');

  interface Interesting {
    outcome: R1Outcome;
    role: RoleLabel;
    comp: TeamComp;
    count: number;
    wr: number;
    delta: number;
  }
  const interesting: Interesting[] = [];
  for (const o of ['success', 'fail'] as R1Outcome[]) {
    const baseWr = o === 'success' ? baseSuccessWr : baseFailWr;
    for (const r of ALL_TRACKED_ROLES) {
      for (const c of TEAM_COMPS) {
        const k = `${o}:${r}:${c}`;
        const cc = outcomeByLeaderRoleAndComp.get(k);
        if (!cc || cc.count < 30) continue;
        const wr = (cc.goodWins / cc.count) * 100;
        const delta = wr - baseWr;
        if (Math.abs(delta) >= 10) {
          interesting.push({ outcome: o, role: r, comp: c, count: cc.count, wr, delta });
        }
      }
    }
  }
  interesting.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  if (interesting.length === 0) {
    lines.push('(無 N≥30 且 |Δ|≥10pp 的 cell — 可能 baseline 已被 R1 outcome 完全 capture)');
  } else {
    lines.push('| Outcome | Leader role | Team comp | N | 好人勝率 | Δ vs baseline | 解讀 hint |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const it of interesting) {
      const camp = BLUE_ROLES.has(it.role) ? '藍' : '紅';
      let hint = '';
      if (it.delta > 0) hint = '好人比 baseline 顯著高';
      else hint = '好人比 baseline 顯著低 (紅方優勢)';
      lines.push(
        `| R1=${it.outcome} | ${it.role} (${camp}) | ${it.comp} | ${it.count} | ${it.wr.toFixed(2)}% | ${it.delta >= 0 ? '+' : ''}${it.delta.toFixed(2)}pp | ${hint} |`,
      );
    }
  }
  lines.push('');

  // ============= 8. AI prior 建議 =============
  lines.push('## 8. AI Prior 建議 (R1_OUTCOME_LEADER_COMP_PRIOR_2146)');
  lines.push('');
  lines.push('AI 在 R1 結束後可用此 prior 替換 L91 純 prefix prior. 三層 lookup:');
  lines.push('1. 知 R1 outcome + R1 leader role + R1 team comp → 查 §6 cell');
  lines.push('2. 若 cell N < 20 → fallback 到 §3 (outcome × leader role)');
  lines.push('3. 若 leader role 無 sample → fallback 到 §2 (outcome only, = L91 §5.1)');
  lines.push('');
  lines.push('```typescript');
  lines.push('// L105 — R1 outcome × R1 leader role × R1 team composition → final good winrate');
  lines.push('export type R1OutcomeKey = "success" | "fail";');
  lines.push('export type R1TeamCompKey = "all_blue" | "mostly_blue" | "mixed" | "mostly_red" | "all_red";');
  lines.push('');
  lines.push('export interface R1Cell { count: number; goodWinrate: number; }');
  lines.push('');
  lines.push('export const R1_OUTCOME_LEADER_COMP_PRIOR_2146: {');
  lines.push('  byOutcome: Record<R1OutcomeKey, R1Cell>;');
  lines.push('  byOutcomeAndLeaderRole: Record<R1OutcomeKey, Record<RoleLabel, R1Cell>>;');
  lines.push('  byOutcomeAndComp: Record<R1OutcomeKey, Record<R1TeamCompKey, R1Cell>>;');
  lines.push('  byOutcomeAndLeaderRoleAndComp: Record<R1OutcomeKey, Record<RoleLabel, Partial<Record<R1TeamCompKey, R1Cell>>>>;');
  lines.push('} = {');
  lines.push('  byOutcome: {');
  for (const o of ['success', 'fail'] as R1Outcome[]) {
    const c = r1OutcomeMap.get(o)!;
    const wr = c.count === 0 ? 0 : c.goodWins / c.count;
    lines.push(`    ${o}: { count: ${c.count}, goodWinrate: ${wr.toFixed(4)} },`);
  }
  lines.push('  },');
  lines.push('  byOutcomeAndLeaderRole: {');
  for (const o of ['success', 'fail'] as R1Outcome[]) {
    lines.push(`    ${o}: {`);
    for (const r of ALL_TRACKED_ROLES) {
      const c = outcomeByLeaderRole.get(`${o}:${r}`)!;
      const wr = c.count === 0 ? 0 : c.goodWins / c.count;
      lines.push(`      ${r}: { count: ${c.count}, goodWinrate: ${wr.toFixed(4)} },`);
    }
    lines.push('    },');
  }
  lines.push('  },');
  lines.push('  byOutcomeAndComp: {');
  for (const o of ['success', 'fail'] as R1Outcome[]) {
    lines.push(`    ${o}: {`);
    for (const tc of TEAM_COMPS) {
      const c = outcomeByTeamComp.get(`${o}:${tc}`)!;
      const wr = c.count === 0 ? 0 : c.goodWins / c.count;
      lines.push(`      ${tc}: { count: ${c.count}, goodWinrate: ${wr.toFixed(4)} },`);
    }
    lines.push('    },');
  }
  lines.push('  },');
  lines.push('  byOutcomeAndLeaderRoleAndComp: {');
  for (const o of ['success', 'fail'] as R1Outcome[]) {
    lines.push(`    ${o}: {`);
    for (const r of ALL_TRACKED_ROLES) {
      lines.push(`      ${r}: {`);
      for (const tc of TEAM_COMPS) {
        const k = `${o}:${r}:${tc}`;
        const c = outcomeByLeaderRoleAndComp.get(k);
        if (!c || c.count === 0) continue;
        const wr = c.goodWins / c.count;
        lines.push(`        ${tc}: { count: ${c.count}, goodWinrate: ${wr.toFixed(4)} },`);
      }
      lines.push('      },');
    }
    lines.push('    },');
  }
  lines.push('  },');
  lines.push('};');
  lines.push('```');
  lines.push('');

  // ============= 9. 限制 =============
  lines.push('## 9. 限制與注意事項');
  lines.push('');
  lines.push('1. **Sheets parser 限制 (繼承 L86/L91)**: threeBlue 結局都標 merlinAlive — 故「好人勝率」混合「真三藍活」+「三藍死被刺」。AI 用此 prior 後須加 assassin hit% (L98) 條件後驗。');
  lines.push('2. **R1 leader 視角資料**: R1 leader 含自己上隊 — 但本分析 team composition 計入全部上隊 seat (含 leader 自身).');
  lines.push('3. **Mostly_blue / all_blue 在 R1 team=2 case 退化**: 10p R1 team size=2, "mostly_blue" 只能是 (2,0) (= all_blue 同義). 為 forward-compat 5p R1 team=2/3 case 保留 5 類.');
  lines.push('4. **Unknown leader 排除**: 部分場 sheets 沒填特殊角色 — 跳過 ' + gamesUnknownLeader + ' 場以避免分類錯誤.');
  lines.push('5. **Sample 集中 10p**: 99% sample 是 10p hard. 5-9p 的 cell N 極小, 直接用 10p baseline fallback.');
  lines.push('');

  // ============= 10. 對齊 v5 / Edward priorities =============
  lines.push('## 10. 與 v5 summary / Edward priorities 對齊');
  lines.push('');
  lines.push('| 對齊 | 內容 |');
  lines.push('|---|---|');
  lines.push('| L91 補強 | L91 prefix prior 加 leader role 維度 → R1 outcome × leader role 細格 |');
  lines.push('| L88 補強 | L88 R1-P1 leader pick — 本 loop 看 leader role 而非 picks. 互補. |');
  lines.push('| L98 連動 | R1=fail 後好人勝率仍部分受 assassin hit% 影響 (Sheets 限制). 需配 L98 後驗. |');
  lines.push('| 不變 priority | L98 assassin signal model 仍是最高 priority gap (3×). L105 是中-高 prior 細化, 不直接 carry. |');
  lines.push('');

  // ============= 11. Compliance =============
  lines.push('## 11. Invariant (合規確認)');
  lines.push('');
  lines.push('- [x] **Read-only Firestore** (只 .get(), 無 .set/.update/.delete)');
  lines.push('- [x] **不動 production code** (`packages/server/src/ai/` 沒碰)');
  lines.push('- [x] **不跑 self-play** (無 selfplay_10p_*.ts 執行)');
  lines.push('- [x] **不通知 Edward** (無 Discord / Dashboard write)');
  lines.push('- [x] **不 git commit** (純 staging output + read-only Firestore query)');
  lines.push('- [x] **對齊 Edward directive** (補 L91 prefix prior 的 game-state prior 細化)');
  lines.push('');

  lines.push('## 12. 完成資料');
  lines.push('');
  lines.push('| 欄位 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 完成時間戳 | ${runTs} +08 |`);
  lines.push('| 純研究 / code change | **純研究 · 新建 1 支 read-only analysis script (不 commit)** |');
  lines.push(`| 使用 script | scripts/analyze_r1_outcome_final_loop105.ts (新建, 未 commit) |`);
  lines.push(`| Script run timestamp | ${runTs} +08, ${durationSec} 秒 |`);
  lines.push(`| Total games processed | ${realGames.length} (R1-analyzed: ${totalR1ProcessedGames}) |`);
  lines.push(`| Output report | staging/selfplay/features_study_r1_outcome_final_loop105.md (本檔) |`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));

  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Total real games: ${realGames.length}`);
  console.log(`R1-analyzed: ${totalR1ProcessedGames}`);
  console.log(`Skipped: noR1=${gamesNoR1}, r1NoQuest=${gamesR1NoQuest}, unknownLeader=${gamesUnknownLeader}`);
  console.log(`Duration: ${durationSec}s`);
  console.log('--- R1 outcome → final ---');
  for (const o of ['success', 'fail'] as R1Outcome[]) {
    const c = r1OutcomeMap.get(o)!;
    const wr = c.count === 0 ? 0 : (c.goodWins / c.count) * 100;
    console.log(`R1=${o}: count=${c.count}, goodWr=${wr.toFixed(2)}%`);
  }
  console.log('--- R1 outcome × leader role (top deltas) ---');
  for (const r of ALL_TRACKED_ROLES) {
    const cs = outcomeByLeaderRole.get(`success:${r}`)!;
    const cf = outcomeByLeaderRole.get(`fail:${r}`)!;
    const wrS = cs.count === 0 ? 0 : (cs.goodWins / cs.count) * 100;
    const wrF = cf.count === 0 ? 0 : (cf.goodWins / cf.count) * 100;
    console.log(`${r}: success(n=${cs.count})=${wrS.toFixed(2)}%, fail(n=${cf.count})=${wrF.toFixed(2)}%`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
