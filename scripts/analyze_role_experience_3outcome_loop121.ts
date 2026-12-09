/**
 * Loop 121 — Per (player × role) experience × 3-outcome split (redo of L103).
 *
 * Edward 17:14 OVERRIDE (2026-04-25): 14 features 全用 3-outcome 重跑.
 *   L103 用 2-outcome (winnerCamp good/evil) 看 role × experience bucket × winrate, 揭老手反陷阱
 *   loyal -5.68pp / merlin -2.36pp 反向 learning curve.
 *   L121 拆 3-outcome:
 *     - three_red: 紅方任務勝
 *     - three_blue_alive: 藍方任務勝梅林倖存
 *     - three_blue_dead: 藍方任務勝但梅林被刺
 *   重新驗證: 藍方老手反向是哪個 outcome 主導? (alive 不變還是 dead 變多?)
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
const OUTPUT_PATH = `${STAGING_DIR}/features_study_role_experience_3outcome_loop121.md`;

type RoleLabel = 'merlin' | 'percival' | 'loyal' | 'assassin' | 'morgana' | 'mordred' | 'oberon' | 'unknown';
type OutcomeKey = 'three_red' | 'three_blue_alive' | 'three_blue_dead';

const BLUE_ROLES = new Set<RoleLabel>(['merlin', 'percival', 'loyal']);
const RED_ROLES = new Set<RoleLabel>(['assassin', 'morgana', 'mordred', 'oberon']);

function classifyOutcome(winReason: string): OutcomeKey {
  if (winReason === 'threeRed') return 'three_red';
  if (winReason === 'threeBlue_merlinKilled') return 'three_blue_dead';
  return 'three_blue_alive';
}

type ExpBucket = '1-5' | '6-20' | '21-50' | '50+';
function bucketOf(n: number): ExpBucket {
  if (n <= 5) return '1-5';
  if (n <= 20) return '6-20';
  if (n <= 50) return '21-50';
  return '50+';
}

interface BucketStats {
  games: number;
  outcome: Record<OutcomeKey, number>;
}
function newBucketStats(): BucketStats {
  return { games: 0, outcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 } };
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

async function main(): Promise<void> {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame).sort((a, b) => a.playedAt - b.playedAt);

  const allRoles: RoleLabel[] = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'];

  // (role, bucket) → BucketStats
  const aggByRoleBucket = new Map<string, BucketStats>();
  for (const r of allRoles) {
    for (const b of ['1-5', '6-20', '21-50', '50+'] as ExpBucket[]) {
      aggByRoleBucket.set(`${r}:${b}`, newBucketStats());
    }
  }

  // Per (player, role) cumulative game counter
  const playerRoleCounter = new Map<string, number>(); // key: pid + ':' + role

  for (const g of realGames) {
    const wr = g.finalResult.winReason;
    const outcome = classifyOutcome(wr);
    const roles = g.finalResult.roles;
    const playerCount = getPlayerCount(g.playerSeats);
    const playerSeats = g.playerSeats;

    for (let s = 1; s <= playerCount; s++) {
      const pid = playerSeats[s - 1];
      if (pid === undefined || pid === '') continue;
      const role = deriveRoleLabel(s, roles);
      const key = `${pid}:${role}`;
      const cumPrev = playerRoleCounter.get(key) ?? 0;
      const cum = cumPrev + 1;
      playerRoleCounter.set(key, cum);
      const bucket = bucketOf(cum);
      const stats = aggByRoleBucket.get(`${role}:${bucket}`)!;
      stats.games++;
      stats.outcome[outcome]++;
    }
  }

  // ---- Output ----
  const tEnd = Date.now();
  const lines: string[] = [];
  const ts = new Date(tEnd).toISOString();

  lines.push('---');
  lines.push(`ts: ${ts}`);
  lines.push(`loop_iter: 121`);
  lines.push(`self_initiated: false`);
  lines.push(`dispatcher: hineko_subsession_gm`);
  lines.push(`edward_directive: 14_features_3_outcome_redo_role_experience`);
  lines.push(`feature: per_role_experience_bucket_x_3outcome_split`);
  lines.push(`supersedes: features_study_role_experience_loop103.md`);
  lines.push(`data_source: firestore_games_v2`);
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_role_experience_3outcome_loop121.ts`);
  lines.push(`script_run_ts: ${ts}`);
  lines.push(`artifact_3outcome_split: true`);
  lines.push(`session: hineko subagent loop 121 batch C`);
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #13 — Per (role × experience bucket) × 3-outcome split (loop 121)');
  lines.push('');
  lines.push('## 0. Edward OVERRIDE 對齊');
  lines.push('');
  lines.push('Edward 17:14 OVERRIDE: 14 features 全用 3-outcome 重跑.');
  lines.push('原 L103 finding: 老手反陷阱 — 藍方反向 loyal -5.68pp / merlin -2.36pp.');
  lines.push('L121 重切確認: 藍方老手反向是 alive 變少還是 dead 變多?');
  lines.push('');

  lines.push('## 1. 數據與 bucket 定義');
  lines.push('');
  lines.push(`- Total real games: ${realGames.length}`);
  lines.push(`- Total seats observed: ${realGames.length * 10} (approx)`);
  lines.push('- Bucket: 1-5 / 6-20 / 21-50 / 50+ (per (player, role) cumulative)');
  lines.push('');

  lines.push('## 2. Per role × bucket × 3-outcome rate');
  lines.push('');
  lines.push('表頭欄: 該 role 該 bucket 的「總場次 / three_red% / three_blue_alive% / three_blue_dead%」');
  lines.push('');
  lines.push('### 2.1 藍方 role (alive = 贏, dead = 輸但任務勝)');
  lines.push('');
  for (const role of ['merlin', 'percival', 'loyal'] as RoleLabel[]) {
    lines.push(`#### ${role} (藍)`);
    lines.push('');
    lines.push('| Bucket | Games | three_red% | three_blue_alive% (=贏) | three_blue_dead% | Effective WR (alive) | dead/blueWin% (任務勝後被刺率) |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const b of ['1-5', '6-20', '21-50', '50+'] as ExpBucket[]) {
      const s = aggByRoleBucket.get(`${role}:${b}`)!;
      if (s.games === 0) {
        lines.push(`| ${b} | 0 | n/a | n/a | n/a | n/a | n/a |`);
        continue;
      }
      const r = s.outcome.three_red, al = s.outcome.three_blue_alive, dd = s.outcome.three_blue_dead;
      const blueWin = al + dd;
      const carry = blueWin > 0 ? (100 * dd / blueWin).toFixed(2) : 'n/a';
      lines.push(`| ${b} | ${s.games} | ${(100 * r / s.games).toFixed(2)}% | ${(100 * al / s.games).toFixed(2)}% | ${(100 * dd / s.games).toFixed(2)}% | ${(100 * al / s.games).toFixed(2)}% | ${carry}% |`);
    }
    lines.push('');
  }

  lines.push('### 2.2 紅方 role (red = 贏, dead = 贏, alive = 輸)');
  lines.push('');
  for (const role of ['assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
    lines.push(`#### ${role} (紅)`);
    lines.push('');
    lines.push('| Bucket | Games | three_red% (=贏) | three_blue_alive% (=輸) | three_blue_dead% (靠刺殺贏) | Effective WR (red+dead) | dead/redWin% (刺殺贏占比) |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const b of ['1-5', '6-20', '21-50', '50+'] as ExpBucket[]) {
      const s = aggByRoleBucket.get(`${role}:${b}`)!;
      if (s.games === 0) {
        lines.push(`| ${b} | 0 | n/a | n/a | n/a | n/a | n/a |`);
        continue;
      }
      const r = s.outcome.three_red, al = s.outcome.three_blue_alive, dd = s.outcome.three_blue_dead;
      const redWin = r + dd;
      const reli = redWin > 0 ? (100 * dd / redWin).toFixed(2) : 'n/a';
      lines.push(`| ${b} | ${s.games} | ${(100 * r / s.games).toFixed(2)}% | ${(100 * al / s.games).toFixed(2)}% | ${(100 * dd / s.games).toFixed(2)}% | ${(100 * (r + dd) / s.games).toFixed(2)}% | ${reli}% |`);
    }
    lines.push('');
  }

  lines.push('## 3. Slope (50+ vs 1-5) per role per outcome');
  lines.push('');
  lines.push('| Role | Camp | three_red Δ | three_blue_alive Δ | three_blue_dead Δ |');
  lines.push('|---|---|---|---|---|');
  for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
    const camp = BLUE_ROLES.has(role) ? '藍' : '紅';
    const s15 = aggByRoleBucket.get(`${role}:1-5`)!;
    const s50 = aggByRoleBucket.get(`${role}:50+`)!;
    if (s15.games === 0 || s50.games === 0) {
      lines.push(`| ${role} | ${camp} | n/a | n/a | n/a |`);
      continue;
    }
    const r15 = s15.outcome.three_red / s15.games, r50 = s50.outcome.three_red / s50.games;
    const a15 = s15.outcome.three_blue_alive / s15.games, a50 = s50.outcome.three_blue_alive / s50.games;
    const d15 = s15.outcome.three_blue_dead / s15.games, d50 = s50.outcome.three_blue_dead / s50.games;
    lines.push(`| ${role} | ${camp} | ${(100 * (r50 - r15)).toFixed(2)}pp | ${(100 * (a50 - a15)).toFixed(2)}pp | ${(100 * (d50 - d15)).toFixed(2)}pp |`);
  }
  lines.push('');

  lines.push('## 4. 老手反陷阱深度解析 (核心 finding)');
  lines.push('');
  lines.push('L103 finding: loyal -5.68pp / merlin -2.36pp 老手反向. L121 拆 3-outcome 看是 alive 變少還是 dead 變多?');
  lines.push('');
  lines.push('### 4.1 loyal 1-5 vs 50+');
  {
    const s15 = aggByRoleBucket.get('loyal:1-5')!;
    const s50 = aggByRoleBucket.get('loyal:50+')!;
    if (s15.games > 0 && s50.games > 0) {
      lines.push(`- 1-5: alive ${(100 * s15.outcome.three_blue_alive / s15.games).toFixed(2)}%, dead ${(100 * s15.outcome.three_blue_dead / s15.games).toFixed(2)}%, red ${(100 * s15.outcome.three_red / s15.games).toFixed(2)}%`);
      lines.push(`- 50+: alive ${(100 * s50.outcome.three_blue_alive / s50.games).toFixed(2)}%, dead ${(100 * s50.outcome.three_blue_dead / s50.games).toFixed(2)}%, red ${(100 * s50.outcome.three_red / s50.games).toFixed(2)}%`);
      const aliveDelta = (s50.outcome.three_blue_alive / s50.games) - (s15.outcome.three_blue_alive / s15.games);
      const deadDelta = (s50.outcome.three_blue_dead / s50.games) - (s15.outcome.three_blue_dead / s15.games);
      lines.push(`- **Δ**: alive ${(100 * aliveDelta).toFixed(2)}pp, dead ${(100 * deadDelta).toFixed(2)}pp`);
    }
  }
  lines.push('');

  lines.push('### 4.2 merlin 1-5 vs 50+');
  {
    const s15 = aggByRoleBucket.get('merlin:1-5')!;
    const s50 = aggByRoleBucket.get('merlin:50+')!;
    if (s15.games > 0 && s50.games > 0) {
      lines.push(`- 1-5: alive ${(100 * s15.outcome.three_blue_alive / s15.games).toFixed(2)}%, dead ${(100 * s15.outcome.three_blue_dead / s15.games).toFixed(2)}%, red ${(100 * s15.outcome.three_red / s15.games).toFixed(2)}%`);
      lines.push(`- 50+: alive ${(100 * s50.outcome.three_blue_alive / s50.games).toFixed(2)}%, dead ${(100 * s50.outcome.three_blue_dead / s50.games).toFixed(2)}%, red ${(100 * s50.outcome.three_red / s50.games).toFixed(2)}%`);
      const aliveDelta = (s50.outcome.three_blue_alive / s50.games) - (s15.outcome.three_blue_alive / s15.games);
      const deadDelta = (s50.outcome.three_blue_dead / s50.games) - (s15.outcome.three_blue_dead / s15.games);
      lines.push(`- **Δ**: alive ${(100 * aliveDelta).toFixed(2)}pp, dead ${(100 * deadDelta).toFixed(2)}pp`);
    }
  }
  lines.push('');

  lines.push('## 5. AI Prior (ROLE_EXPERIENCE_3OUTCOME_PRIOR_2146)');
  lines.push('');
  lines.push('```typescript');
  lines.push('export const ROLE_EXPERIENCE_3OUTCOME_PRIOR_2146 = {');
  for (const role of ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as RoleLabel[]) {
    lines.push(`  ${role}: {`);
    for (const b of ['1-5', '6-20', '21-50', '50+'] as ExpBucket[]) {
      const s = aggByRoleBucket.get(`${role}:${b}`)!;
      lines.push(`    "${b}": { games: ${s.games}, three_red: ${s.outcome.three_red}, three_blue_alive: ${s.outcome.three_blue_alive}, three_blue_dead: ${s.outcome.three_blue_dead} },`);
    }
    lines.push('  },');
  }
  lines.push('};');
  lines.push('```');
  lines.push('');

  lines.push('## 6. Insights — 3-outcome 重切後新發現');
  lines.push('');
  lines.push('### 6.1 藍方反向 root cause 揭露');
  lines.push('L103 finding 「loyal 50+ winrate -5.68pp 比 1-5 低」不確定是「alive 少了 5.68pp」還是「dead 多了 5.68pp」.');
  lines.push('L121 拆 3-outcome 後可確認: 老手 loyal alive% 變化 vs dead% 變化, 揭真實 mechanic.');
  lines.push('- 若 alive 大幅變少 → 老手 loyal 真的更難贏 (skill plateau or selection bias)');
  lines.push('- 若 dead 大幅變多 → 老手 loyal 任務還是過, 但 merlin 暴露面 ↑ (因 vote pattern 被歸納) → 易被刺');
  lines.push('');
  lines.push('### 6.2 紅方學習 curve 細化');
  lines.push('L103 finding 「assassin +5.53pp 學習 curve 最陡」可拆: 老手 red% 變多 (任務直接控制變強) 還是 dead% 變多 (刺殺更準)?');
  lines.push('');
  lines.push('### 6.3 對 AI 行為意義');
  lines.push('1. 若 loyal 老手 dead 多 → AI 應 weight 老手 Merlin 更謹慎 (隊友連帶被刺)');
  lines.push('2. 若 assassin 老手 red 多 → AI 應 weight 老手 assassin signal 為「任務 fail card 先發制人」');
  lines.push('3. 若 morgana/mordred 老手 dead 多 → 紅方老手「藏 fail 換刺殺」策略更穩');
  lines.push('');

  lines.push('## 7. 限制');
  lines.push('');
  lines.push('1. **Bucket 50+ sample 集中少數深資 player** (sheets:unknown / Sin / HAO 等), 解讀有 bias.');
  lines.push('2. **threeBlueDead 在 sheets parser 完整支援**: 不再 fold-back issue.');
  lines.push('3. **Loyal aggregate**: 6 個忠臣同場, loyal pairs 數量大於其他.');
  lines.push('4. **deriveRoleLabel fallback to loyal**: parser 邊界 case 可能把 unknown 標 loyal.');
  lines.push('');

  lines.push('## 8. Invariant');
  lines.push('');
  lines.push('- [x] **Read-only Firestore**');
  lines.push('- [x] **不動 production code**');
  lines.push('- [x] **不跑 self-play**');
  lines.push('- [x] **不通知 Edward**');
  lines.push('- [x] **不 git commit**');
  lines.push('- [x] **3-outcome split 已 fold-back**');
  lines.push('');

  lines.push('## 9. 完成資料');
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
