/**
 * Loop 98 — 真人 2146 場 刺客 pick precision 分析 (vs L62 self-play AI baseline).
 *
 * Edward directive (loop 86 onwards): 真人對局 features pivot.
 * L62 self-play 結果:
 *   - 200 games, 52 reach assassination (26.0%), 8 hit Merlin (15.38% of attempts).
 *   - Merlin top-1 in full good pool: 17.3% (≈ random of 5 candidates).
 *   - "Policy/feature gap" — AI scoring insufficient signal. 提問: 真人是否有更好 signal?
 *
 * 本 loop 抽真人 baseline:
 *   - threeBlue games (winReason in [threeBlue_merlinKilled, threeBlue_merlinAlive])
 *     → 必經刺殺階段 (好人 3 任務勝才 trigger 刺殺).
 *   - 對每場抽: 刺客 seat / Merlin seat / target seat / hit / target role / camp.
 *   - 算: hit rate / target role distribution on miss / per-player-count breakdown.
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_assassin_precision_loop98.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
  CampV2,
} from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_assassin_precision_loop98.md`;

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

interface AssassinSampleRow {
  gameId: string;
  playedAt: number;
  playerCount: number;
  assassinSeat: number | undefined;
  merlinSeat: number | undefined;
  targetSeat: number;
  hit: boolean;
  targetRole: RoleLabel; // role of the target seat
  winReason: string;
}

interface RoleAgg {
  attempts: number;
  hits: number;
  // miss → target role distribution
  missTargetRoleCount: Map<RoleLabel, number>;
  // hit → (always Merlin by definition)
  // self-shot? assassin = target?
  selfShotMisses: number;
  // target = role X, count
  targetRoleCount: Map<RoleLabel, number>;
}

function newRoleAgg(): RoleAgg {
  return {
    attempts: 0,
    hits: 0,
    missTargetRoleCount: new Map(),
    selfShotMisses: 0,
    targetRoleCount: new Map(),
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

function inc<T>(m: Map<T, number>, key: T): void {
  m.set(key, (m.get(key) ?? 0) + 1);
}

async function main(): Promise<void> {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  // Counters
  let totalGames = realGames.length;
  let blueWinGames = 0;       // winReason in threeBlue_*
  let assassinAttempts = 0;   // games with assassinTargetSeat present (= reached 刺殺)
  let hitGames = 0;
  let missGames = 0;
  let blueWinNoTarget = 0;    // threeBlue but no assassinTargetSeat (parser/sheets gap)

  // Sub-buckets
  const byPlayerCount = new Map<number, RoleAgg>();
  const byMerlinSeat = new Map<number, { att: number; hit: number }>();
  const byAssassinSeat = new Map<number, { att: number; hit: number }>();
  const byTargetSeat = new Map<number, { att: number }>();

  // Miss target role distribution
  const missTargetRoleCount = new Map<RoleLabel, number>();
  // Hit also broken down — should always be merlin role; but we record for sanity check
  const hitTargetRoleCount = new Map<RoleLabel, number>();
  // self-shot detection
  let selfShotCount = 0;
  // assassin & merlin same seat? (cannot happen by role rules, but log if data corrupt)
  let dataAnomalies = 0;

  // Sample rows for spot-check
  const samples: AssassinSampleRow[] = [];
  const MAX_SAMPLES = 20;

  // Win reason distribution among real games
  const winReasonCount = new Map<string, number>();

  for (const g of realGames) {
    const wr = g.finalResult.winReason;
    inc(winReasonCount, wr);

    if (wr !== 'threeBlue_merlinKilled' && wr !== 'threeBlue_merlinAlive') continue;
    blueWinGames++;

    const roles = g.finalResult.roles;
    const target = g.finalResult.assassinTargetSeat;
    const merlinSeat = roles.merlin;
    const assassinSeat = roles.assassin;
    const playerCount = getPlayerCount(g.playerSeats);

    // No target → 刺殺欄位缺 / 沒到刺殺階段紀錄遺漏
    if (target === undefined) {
      blueWinNoTarget++;
      continue;
    }

    assassinAttempts++;
    const hit = wr === 'threeBlue_merlinKilled';
    if (hit) hitGames++; else missGames++;

    const targetRole = deriveRoleLabel(target, roles, playerCount);
    if (hit) inc(hitTargetRoleCount, targetRole);
    else inc(missTargetRoleCount, targetRole);

    if (assassinSeat !== undefined && assassinSeat === target) selfShotCount++;
    if (assassinSeat !== undefined && merlinSeat !== undefined && assassinSeat === merlinSeat) {
      dataAnomalies++;
    }

    // Per player count
    let pcAgg = byPlayerCount.get(playerCount);
    if (!pcAgg) {
      pcAgg = newRoleAgg();
      byPlayerCount.set(playerCount, pcAgg);
    }
    pcAgg.attempts++;
    if (hit) pcAgg.hits++;
    inc(pcAgg.targetRoleCount, targetRole);
    if (!hit) inc(pcAgg.missTargetRoleCount, targetRole);
    if (assassinSeat !== undefined && assassinSeat === target) pcAgg.selfShotMisses++;

    // Per merlin seat
    if (merlinSeat !== undefined) {
      const e = byMerlinSeat.get(merlinSeat) ?? { att: 0, hit: 0 };
      e.att++;
      if (hit) e.hit++;
      byMerlinSeat.set(merlinSeat, e);
    }
    // Per assassin seat
    if (assassinSeat !== undefined) {
      const e = byAssassinSeat.get(assassinSeat) ?? { att: 0, hit: 0 };
      e.att++;
      if (hit) e.hit++;
      byAssassinSeat.set(assassinSeat, e);
    }
    // Per target seat
    {
      const e = byTargetSeat.get(target) ?? { att: 0 };
      e.att++;
      byTargetSeat.set(target, e);
    }

    if (samples.length < MAX_SAMPLES) {
      samples.push({
        gameId: g.gameId,
        playedAt: g.playedAt,
        playerCount,
        assassinSeat,
        merlinSeat,
        targetSeat: target,
        hit,
        targetRole,
        winReason: wr,
      });
    }
  }

  // ---- output ----
  const tEnd = Date.now();
  const lines: string[] = [];
  const ts = new Date(tEnd).toISOString();

  lines.push('---');
  lines.push(`ts: ${ts}`);
  lines.push(`loop_iter: 98`);
  lines.push(`self_initiated: false`);
  lines.push(`dispatcher: hineko_sub_session_gm`);
  lines.push(`edward_directive: real_games_assassin_precision_baseline_vs_L62_AI`);
  lines.push(`feature: assassin_pick_precision`);
  lines.push(`data_source: firestore_games_v2`);
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_assassin_precision_loop98.ts`);
  lines.push(`script_run_ts: ${ts}`);
  lines.push(`session: hineko GM loop`);
  lines.push('---');
  lines.push('');
  lines.push('# 真人 2146 場 刺客 pick precision 分析 (loop 98)');
  lines.push('');
  lines.push('## 0. Edward directive 對齊');
  lines.push('');
  lines.push('L62 self-play AI 刺客 hit rate 15.38% (8/52), Merlin top-1 17.3% ≈ random.');
  lines.push('提問: 真人刺客是否表現更好? 是否有 AI 沒抓到的 signal?');
  lines.push('');
  lines.push('Read-only Firestore games_v2; 不動 production; 不跑 self-play; 不 commit; 不通知 Edward.');
  lines.push('');
  lines.push('## 1. 數據來源 + Schema 完整度');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` 全集合 載入: **${allGames.length}** games`);
  lines.push(`- \`isRealGame\` 過濾後 (\`hasAI=false\` & \`casual=false\`): **${realGames.length}** games`);
  lines.push('');
  lines.push('### 1.1 winReason 分布 (real games)');
  lines.push('');
  lines.push('| winReason | N | % |');
  lines.push('|---|---|---|');
  for (const [wr, n] of Array.from(winReasonCount.entries()).sort((a, b) => b[1] - a[1])) {
    const pct = totalGames > 0 ? (100 * n / totalGames).toFixed(2) : '0.00';
    lines.push(`| \`${wr}\` | ${n} | ${pct}% |`);
  }
  lines.push('');
  lines.push('### 1.2 Schema completeness — 刺殺欄');
  lines.push('');
  lines.push(`- 好人任務勝場數 (winReason in [threeBlue_merlinKilled, threeBlue_merlinAlive]): **${blueWinGames}**`);
  lines.push(`- 其中 \`assassinTargetSeat\` 已填: **${assassinAttempts}** (${blueWinGames > 0 ? (100 * assassinAttempts / blueWinGames).toFixed(2) : '0.00'}%)`);
  lines.push(`- \`assassinTargetSeat\` 缺: **${blueWinNoTarget}** (${blueWinGames > 0 ? (100 * blueWinNoTarget / blueWinGames).toFixed(2) : '0.00'}%)`);
  lines.push(`  - 此分母為 sheets 沒記刺殺欄 / parser 邊界 / 房主中止前刺殺漏記等情況.`);
  lines.push('');
  lines.push('> Caveat: L86 報告稱 "三藍死全 0" 是看舊資料時的誤判; parser 實際支援 (`sheetsGameRecordParser.ts:332-374`). 若 `assassinCorrect` 推得且 = true 就標 `threeBlue_merlinKilled`. 因此 hit / miss 直接從 `winReason` 拆即可.');
  lines.push('');

  lines.push('## 2. 真人 hit rate (核心結論)');
  lines.push('');
  const hitRate = assassinAttempts > 0 ? (100 * hitGames / assassinAttempts) : 0;
  const missRate = assassinAttempts > 0 ? (100 * missGames / assassinAttempts) : 0;
  lines.push('| 指標 | 真人 | L62 AI baseline |');
  lines.push('|---|---|---|');
  lines.push(`| 刺殺 attempts | ${assassinAttempts} | 52 |`);
  lines.push(`| Hit (刺中梅林) | ${hitGames} (${hitRate.toFixed(2)}%) | 8 (15.38%) |`);
  lines.push(`| Miss (沒中梅林) | ${missGames} (${missRate.toFixed(2)}%) | 44 (84.62%) |`);
  lines.push(`| Self-shot (刺客刺自己) | ${selfShotCount} | 0 (impossible by code path) |`);
  lines.push(`| Data anomalies (assassin === merlin) | ${dataAnomalies} | 0 |`);
  lines.push('');
  if (assassinAttempts > 0) {
    const ai = 15.38;
    const delta = hitRate - ai;
    lines.push(`**Δ vs L62 AI**: ${delta >= 0 ? '+' : ''}${delta.toFixed(2)} pp.`);
    lines.push('');
  }

  lines.push('## 3. Miss 時刺到誰? (target role 分布)');
  lines.push('');
  lines.push('| Target role | Hit count | Miss count | Miss% of all attempts |');
  lines.push('|---|---|---|---|');
  const allTargetRoles: RoleLabel[] = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon', 'unknown'];
  for (const r of allTargetRoles) {
    const h = hitTargetRoleCount.get(r) ?? 0;
    const m = missTargetRoleCount.get(r) ?? 0;
    if (h === 0 && m === 0) continue;
    const pct = assassinAttempts > 0 ? (100 * m / assassinAttempts).toFixed(2) : '0.00';
    lines.push(`| \`${r}\` | ${h} | ${m} | ${pct}% |`);
  }
  lines.push('');
  // Among misses only, %
  const totalMissesForPct = missGames > 0 ? missGames : 1;
  lines.push('### 3.1 在 miss 場次中 target role 分布 (% of misses)');
  lines.push('');
  lines.push('| Target role | Miss count | % of misses |');
  lines.push('|---|---|---|');
  const sortedMiss = Array.from(missTargetRoleCount.entries()).sort((a, b) => b[1] - a[1]);
  for (const [r, n] of sortedMiss) {
    lines.push(`| \`${r}\` | ${n} | ${(100 * n / totalMissesForPct).toFixed(2)}% |`);
  }
  lines.push('');
  lines.push('**對比 L62 AI miss 時刺到的角色**:');
  lines.push('| Role | AI miss% | 真人 miss% |');
  lines.push('|---|---|---|');
  const aiMissPct: Record<string, number> = { loyal: 72.73, percival: 27.27 };
  for (const r of ['percival', 'loyal'] as RoleLabel[]) {
    const n = missTargetRoleCount.get(r) ?? 0;
    const human = (100 * n / totalMissesForPct).toFixed(2);
    const ai = aiMissPct[r] ?? 0;
    lines.push(`| \`${r}\` | ${ai.toFixed(2)}% | ${human}% |`);
  }
  lines.push('');

  lines.push('## 4. Player count breakdown');
  lines.push('');
  lines.push('| 人數 | Attempts | Hits | Hit rate% |');
  lines.push('|---|---|---|---|');
  for (const pc of [5, 6, 7, 8, 9, 10]) {
    const a = byPlayerCount.get(pc);
    if (!a) {
      lines.push(`| ${pc}p | 0 | 0 | n/a |`);
      continue;
    }
    const r = a.attempts > 0 ? (100 * a.hits / a.attempts).toFixed(2) : 'n/a';
    lines.push(`| ${pc}p | ${a.attempts} | ${a.hits} | ${r}% |`);
  }
  lines.push('');

  lines.push('## 5. 座號分布 (sanity check, 10p 樣本主導)');
  lines.push('');
  lines.push('### 5.1 Merlin 座號 × Hit rate');
  lines.push('');
  lines.push('| Merlin seat | Attempts | Hits | Hit% |');
  lines.push('|---|---|---|---|');
  for (let s = 1; s <= 10; s++) {
    const e = byMerlinSeat.get(s);
    if (!e || e.att === 0) {
      lines.push(`| ${s} | 0 | 0 | n/a |`);
      continue;
    }
    lines.push(`| ${s} | ${e.att} | ${e.hit} | ${(100 * e.hit / e.att).toFixed(2)}% |`);
  }
  lines.push('');
  lines.push('### 5.2 Assassin 座號 × Hit rate');
  lines.push('');
  lines.push('| Assassin seat | Attempts | Hits | Hit% |');
  lines.push('|---|---|---|---|');
  for (let s = 1; s <= 10; s++) {
    const e = byAssassinSeat.get(s);
    if (!e || e.att === 0) {
      lines.push(`| ${s} | 0 | 0 | n/a |`);
      continue;
    }
    lines.push(`| ${s} | ${e.att} | ${e.hit} | ${(100 * e.hit / e.att).toFixed(2)}% |`);
  }
  lines.push('');
  lines.push('### 5.3 Target 座號分布 (刺客選誰)');
  lines.push('');
  lines.push('| Target seat | N | % of attempts |');
  lines.push('|---|---|---|');
  for (let s = 1; s <= 10; s++) {
    const e = byTargetSeat.get(s);
    if (!e || e.att === 0) {
      lines.push(`| ${s} | 0 | 0.00% |`);
      continue;
    }
    lines.push(`| ${s} | ${e.att} | ${assassinAttempts > 0 ? (100 * e.att / assassinAttempts).toFixed(2) : '0.00'}% |`);
  }
  lines.push('');

  lines.push('## 6. 樣本 spot-check (前 ' + samples.length + ')');
  lines.push('');
  lines.push('| # | gameId | pc | assassin | merlin | target | targetRole | hit |');
  lines.push('|---|---|---|---|---|---|---|---|');
  samples.forEach((s, i) => {
    lines.push(`| ${i + 1} | \`${s.gameId.slice(0, 12)}...\` | ${s.playerCount} | ${s.assassinSeat ?? '?'} | ${s.merlinSeat ?? '?'} | ${s.targetSeat} | \`${s.targetRole}\` | ${s.hit ? 'HIT' : 'MISS'} |`);
  });
  lines.push('');

  lines.push('## 7. 與 L62 self-play AI 的 stance 對比');
  lines.push('');
  lines.push('| 維度 | L62 AI (200 sims, 52 attempts) | 真人 (本 loop) |');
  lines.push('|---|---|---|');
  lines.push(`| Reach 刺殺率 | 26.00% | (n/a, real games filtering different — see §1.1) |`);
  lines.push(`| Hit rate | 15.38% | ${hitRate.toFixed(2)}% |`);
  lines.push(`| Merlin top-1 in good pool | 17.31% | (cannot derive — 真人沒 ranking 資料) |`);
  lines.push(`| Miss → percival% | 27.27% | ${missTargetRoleCount.get('percival') ? (100 * (missTargetRoleCount.get('percival') ?? 0) / totalMissesForPct).toFixed(2) : '0.00'}% |`);
  lines.push(`| Miss → loyal% | 72.73% | ${missTargetRoleCount.get('loyal') ? (100 * (missTargetRoleCount.get('loyal') ?? 0) / totalMissesForPct).toFixed(2) : '0.00'}% |`);
  lines.push('');

  lines.push('## 8. Hypothesis & Implications');
  lines.push('');
  if (hitRate > 25) {
    lines.push(`- **真人 hit rate ${hitRate.toFixed(2)}% > AI 15.38%** → 真人有 AI 沒抓到的 signal. 候選: 私下訊息/語音的 meta info、玩家熟識(reads on body language proxy)、Percival/Merlin claim chain 的 social trust 推理. 這些都是 L62 AI 缺的 feature.`);
  } else if (hitRate < 12) {
    lines.push(`- **真人 hit rate ${hitRate.toFixed(2)}% < AI 15.38%** → 真人比 AI 還差. 解釋: 真人有 false-flag (Percival 故意演 Merlin) 干擾刺客; AI 只用 mistake/merlinScore 客觀 features 較不易被誤導.`);
  } else {
    lines.push(`- **真人 hit rate ${hitRate.toFixed(2)}% ≈ AI 15.38%** (差距 < 10pp) → AI 模型能力已逼近真人 baseline. Feature gap **不大**. 提升空間在: (a) AI 缺的 social/lake/private-channel signal, (b) **隨機因素本身就大** (好人 3 勝快結束時 Merlin signal 不夠).`);
  }
  lines.push('');
  if (missTargetRoleCount.get('percival') && totalMissesForPct > 0) {
    const pPct = 100 * (missTargetRoleCount.get('percival') ?? 0) / totalMissesForPct;
    if (pPct > 35) {
      lines.push(`- **真人 miss → percival 比例 ${pPct.toFixed(2)}% > AI 27.27%** → Percival 在真人對局中 **比 AI 對局更會吸引刺客火力** (Percival false-flag pattern 真人玩得更兇). 這是 AI 沒模擬到的 emergent meta.`);
    } else if (pPct < 20) {
      lines.push(`- **真人 miss → percival 比例 ${pPct.toFixed(2)}% < AI 27.27%** → 真人 Percival 偽裝梅林做得不夠到位, 或刺客識破 Percival 比 AI 強.`);
    }
  }
  lines.push('');

  lines.push('## 9. Caveats');
  lines.push('');
  lines.push(`- 真人對局 schema 完整度: \`assassinTargetSeat\` 有效率 ${blueWinGames > 0 ? (100 * assassinAttempts / blueWinGames).toFixed(2) : '0.00'}%; 缺少 ${blueWinNoTarget} 場 (sheets 沒填刺殺欄, 或 parser 邊界).`);
  lines.push(`- 沒有「刺客 ranking 全好人」的真人資料 (real games 不會 expose AI 內部 scoring), 因此無法直接比 Merlin top-1%; L62 AI 的 17.31% 沒有真人對應指標.`);
  lines.push(`- AI L62 baseline (52 attempts) 樣本量遠小於真人 (${assassinAttempts} attempts), 真人結果統計顯著性高很多.`);
  lines.push(`- 本表 "真人" = 所有 \`hasAI=false & casual=false\` 對局, 含混合 skill level. 進一步切 "高/中/低 ELO 玩家" 可降噪 (本 loop 不切, 留 future loop).`);
  lines.push('');

  lines.push('## 10. Suggested next loops');
  lines.push('');
  lines.push('- Loop 99: 切 ELO tier 看高/中/低分玩家刺客的 hit rate 差異 — 若高分玩家明顯更高, 證明 AI 模型缺 signal; 若無差異, 說明 hit rate 本身受 randomness 主導.');
  lines.push('- Loop 100: 真人 miss → percival% / miss → 第幾號 loyal% 的 pattern, 跨 R3 早結 vs R4-R5 拉長場次, 看是否 Percival false-flag 在 R3 早結場次更強.');
  lines.push('- Loop 101: 真人 hit 場 vs miss 場的 vote pattern 差異 — Merlin 在 hit 場是否 reject% 顯著高於 percival/loyal? 若是, 可作 AI 新 feature (目前 mistakeCount 已用, 但可細化 reject 對象).');
  lines.push('');

  lines.push('## Footer');
  lines.push('');
  lines.push(`- 完成時間: ${ts}`);
  lines.push(`- Total games loaded: ${allGames.length}`);
  lines.push(`- Real games: ${realGames.length}`);
  lines.push(`- Assassin attempts (有 target seat): ${assassinAttempts}`);
  lines.push(`- 計算耗時: ${(tEnd - t0) / 1000}s`);
  lines.push('');
  lines.push('純研究 · 無 code change to production · 不 commit · 不通知 Edward.');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'), 'utf-8');
  console.log(`Written: ${OUTPUT_PATH}`);
  console.log(`Total games: ${allGames.length}, real: ${realGames.length}`);
  console.log(`Blue win: ${blueWinGames}, attempts: ${assassinAttempts}, hits: ${hitGames}, miss: ${missGames}`);
  console.log(`Hit rate: ${hitRate.toFixed(2)}% (vs L62 AI 15.38%)`);
}

main().then(() => {
  process.exit(0);
}).catch((err: unknown) => {
  console.error('FAIL', err);
  process.exit(1);
});
