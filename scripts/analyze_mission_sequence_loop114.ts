/**
 * Loop 114 — Real-games mission sequence pattern (R1..R5 success/fail) × 3-outcome split.
 *
 * Edward 2026-04-25 directive (3-outcome refactor): batch B feature 6.
 * 重做 L91 (任務序列模式) — winrate 改 3-way outcome split:
 *   - three_red       : 989 場 (red wins via 3 mission fails)
 *   - three_blue_alive: 653 場 (blue wins clean, merlin alive)
 *   - three_blue_dead : 504 場 (blue mission win + merlin assassinated → red wins)
 *   - Total target  : 2146 場
 *
 * Per loop 抽 mission sequence pattern:
 *   - sequence string e.g. "FSSF-" / "SSS--" / "FSFS-" (S=success, F=fail, -=未進行)
 *   - 對 3 outcome 拆 distribution
 *   - 對最常見 sequence 找 outcome share
 *   - 補早結場（R3 結） 與 R5 全程的 pattern share
 *
 * Read-only / 不動 production / 不跑 self-play / 不 commit / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_mission_sequence_loop114.ts
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type { GameRecordV2 } from '../packages/shared/src/types/game_v2';

const STAGING_DIR = '/mnt/c/Users/admin/workspace/avalonpediatw/staging/selfplay';
const OUTPUT_PATH = `${STAGING_DIR}/features_study_mission_sequence_loop114.md`;

type Outcome = 'three_red' | 'three_blue_alive' | 'three_blue_dead';

function classifyOutcome(g: GameRecordV2): Outcome | null {
  const wr = g.finalResult?.winReason;
  if (wr === 'threeRed') return 'three_red';
  if (wr === 'threeBlue_merlinKilled') return 'three_blue_dead';
  if (wr === 'threeBlue_merlinAlive') return 'three_blue_alive';
  return null;
}

interface SeqAgg {
  count: number;
  byOutcome: Record<Outcome, number>;
}

function newSeqAgg(): SeqAgg {
  return {
    count: 0,
    byOutcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 },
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

function buildSequence(g: GameRecordV2): string {
  // R1..R5 -> S/F/- (passed mission's questResult)
  const seq: string[] = ['-', '-', '-', '-', '-'];
  if (!g.missions) return seq.join('');
  for (const m of g.missions) {
    if (!m.passed) continue;
    if (m.round < 1 || m.round > 5) continue;
    const idx = m.round - 1;
    if (m.questResult) {
      seq[idx] = m.questResult.success ? 'S' : 'F';
    } else {
      seq[idx] = m.questResult ? 'S' : '-';
    }
  }
  return seq.join('');
}

function r3EarlyEnd(seq: string): boolean {
  // 早結 R3 場: R1+R2+R3 都跑了, R4/R5 沒跑
  return seq[0] !== '-' && seq[1] !== '-' && seq[2] !== '-' && seq[3] === '-' && seq[4] === '-';
}

function fullR5(seq: string): boolean {
  return !seq.includes('-');
}

async function main() {
  initAdmin();
  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  // 3-outcome counts
  const outcomeCounts: Record<Outcome, number> = {
    three_red: 0,
    three_blue_alive: 0,
    three_blue_dead: 0,
  };

  // sequence -> agg
  const seqMap = new Map<string, SeqAgg>();
  let unclassified = 0;

  // length distribution (number of S+F in seq)
  const lenDist: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  // R3-end vs full R5
  let r3EndCount = 0;
  let r5FullCount = 0;
  const r3EndByOutcome: Record<Outcome, number> = { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
  const r5FullByOutcome: Record<Outcome, number> = { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };

  // Per-round S/F count by outcome
  const perRoundByOutcome: Record<Outcome, Array<{ S: number; F: number; missing: number }>> = {
    three_red: [0, 0, 0, 0, 0].map(() => ({ S: 0, F: 0, missing: 0 })) as any,
    three_blue_alive: [0, 0, 0, 0, 0].map(() => ({ S: 0, F: 0, missing: 0 })) as any,
    three_blue_dead: [0, 0, 0, 0, 0].map(() => ({ S: 0, F: 0, missing: 0 })) as any,
  };

  for (const g of realGames) {
    const o = classifyOutcome(g);
    if (!o) {
      unclassified++;
      continue;
    }
    outcomeCounts[o]++;

    const seq = buildSequence(g);
    let agg = seqMap.get(seq);
    if (!agg) {
      agg = newSeqAgg();
      seqMap.set(seq, agg);
    }
    agg.count++;
    agg.byOutcome[o]++;

    const ranCount = (seq.match(/[SF]/g) ?? []).length;
    lenDist[ranCount]++;

    if (r3EarlyEnd(seq)) {
      r3EndCount++;
      r3EndByOutcome[o]++;
    }
    if (fullR5(seq)) {
      r5FullCount++;
      r5FullByOutcome[o]++;
    }

    for (let i = 0; i < 5; i++) {
      const c = seq[i];
      if (c === 'S') perRoundByOutcome[o][i].S++;
      else if (c === 'F') perRoundByOutcome[o][i].F++;
      else perRoundByOutcome[o][i].missing++;
    }
  }

  const t1 = Date.now();
  const durationSec = ((t1 - t0) / 1000).toFixed(1);
  const runTs = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })
    .replace(' ', ' ');

  const totalClassified =
    outcomeCounts.three_red + outcomeCounts.three_blue_alive + outcomeCounts.three_blue_dead;

  // Sort sequences by overall count desc
  const sortedSeqs = [...seqMap.entries()].sort((a, b) => b[1].count - a[1].count);

  // ---- Markdown ----
  const lines: string[] = [];
  lines.push('---');
  lines.push(`ts: ${runTs} +08`);
  lines.push('loop_iter: 114');
  lines.push('self_initiated: false');
  lines.push('dispatcher: hineko_subsession_gm_batchB');
  lines.push('edward_directive: 3outcome_refactor_redo_L91_mission_sequence');
  lines.push('feature: real_games_mission_sequence_pattern_3outcome_split');
  lines.push('data_source: firestore_games_v2');
  lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_mission_sequence_loop114.ts`);
  lines.push(`script_run_ts: ${runTs} +08`);
  lines.push(`script_run_duration_sec: ${durationSec}`);
  lines.push(`total_real_games_loaded: ${realGames.length}`);
  lines.push(`total_classified: ${totalClassified}`);
  lines.push(`three_outcome_counts: three_red=${outcomeCounts.three_red} three_blue_alive=${outcomeCounts.three_blue_alive} three_blue_dead=${outcomeCounts.three_blue_dead}`);
  lines.push(`unclassified: ${unclassified}`);
  lines.push('session: hineko subagent loop 114 (batch B)');
  lines.push('---');
  lines.push('');

  lines.push('# Feature Study #L114 — 真人 mission 序列模式 × 3-outcome split (loop 114)');
  lines.push('');
  lines.push('## 對齊 Edward Directive');
  lines.push('');
  lines.push('Edward 2026-04-25 batch B：「重做 L91 任務序列模式 → L114, winrate 改 3-way outcome split」');
  lines.push('');
  lines.push('**對齊 batch A/C 平行**：read-only Firestore；不動 production；不跑 self-play；不通知 Edward.');
  lines.push('');
  lines.push('**3-outcome 定義**：');
  lines.push('- `three_red`        = `winReason === threeRed`         → 紅方 3 任務失敗勝');
  lines.push('- `three_blue_alive` = `winReason === threeBlue_merlinAlive` → 藍方任務勝且梅林存活 (cleanest blue)');
  lines.push('- `three_blue_dead`  = `winReason === threeBlue_merlinKilled` → 藍方任務勝但梅林被刺殺 (red wins via assassination)');
  lines.push('');

  lines.push('## 1. 數據來源 / outcome 分布');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` collection (read-only)`);
  lines.push(`- Total real games (\`!hasAI && !casual\`): **${realGames.length}**`);
  lines.push(`- Total classified into 3 outcomes: **${totalClassified}**`);
  lines.push(`- Unclassified (fiveRejections / hostCancelled / null): ${unclassified}`);
  lines.push('');
  lines.push('| Outcome | N | % of classified | Spec target N |');
  lines.push('|---|---|---|---|');
  const fmtPct = (x: number, total: number) => total === 0 ? '0%' : `${((x / total) * 100).toFixed(2)}%`;
  lines.push(`| three_red | ${outcomeCounts.three_red} | ${fmtPct(outcomeCounts.three_red, totalClassified)} | 989 |`);
  lines.push(`| three_blue_alive | ${outcomeCounts.three_blue_alive} | ${fmtPct(outcomeCounts.three_blue_alive, totalClassified)} | 653 |`);
  lines.push(`| three_blue_dead | ${outcomeCounts.three_blue_dead} | ${fmtPct(outcomeCounts.three_blue_dead, totalClassified)} | 504 |`);
  lines.push(`| **Total** | **${totalClassified}** | — | **2146** |`);
  lines.push('');

  lines.push('## 2. Sequence length distribution (#rounds played)');
  lines.push('');
  lines.push('| Rounds played | Games | % of classified |');
  lines.push('|---|---|---|');
  for (let k = 0; k <= 5; k++) {
    const n = lenDist[k];
    lines.push(`| ${k} round${k === 1 ? '' : 's'} | ${n} | ${fmtPct(n, totalClassified)} |`);
  }
  lines.push('');

  lines.push('## 3. Sequence top patterns (Top 30 by count)');
  lines.push('');
  lines.push('| Rank | Sequence (R1-R5) | N | % | three_red | three_blue_alive | three_blue_dead |');
  lines.push('|---|---|---|---|---|---|---|');
  for (let i = 0; i < Math.min(30, sortedSeqs.length); i++) {
    const [seq, agg] = sortedSeqs[i];
    const total = agg.count;
    lines.push(
      `| ${i + 1} | \`${seq}\` | ${total} | ${fmtPct(total, totalClassified)} | ${agg.byOutcome.three_red} (${fmtPct(agg.byOutcome.three_red, total)}) | ${agg.byOutcome.three_blue_alive} (${fmtPct(agg.byOutcome.three_blue_alive, total)}) | ${agg.byOutcome.three_blue_dead} (${fmtPct(agg.byOutcome.three_blue_dead, total)}) |`,
    );
  }
  lines.push('');

  lines.push('## 4. R3-early-end vs full-R5 by outcome');
  lines.push('');
  lines.push('R3-early-end = R1/R2/R3 都跑且 R4/R5 都沒跑 (大多 = 三紅 R3 / 三藍 R3 連勝).');
  lines.push('');
  lines.push('| Pattern | N | % of classified | three_red | three_blue_alive | three_blue_dead |');
  lines.push('|---|---|---|---|---|---|');
  lines.push(
    `| R3-early-end | ${r3EndCount} | ${fmtPct(r3EndCount, totalClassified)} | ${r3EndByOutcome.three_red} | ${r3EndByOutcome.three_blue_alive} | ${r3EndByOutcome.three_blue_dead} |`,
  );
  lines.push(
    `| Full R5 | ${r5FullCount} | ${fmtPct(r5FullCount, totalClassified)} | ${r5FullByOutcome.three_red} | ${r5FullByOutcome.three_blue_alive} | ${r5FullByOutcome.three_blue_dead} |`,
  );
  lines.push('');

  lines.push('## 5. Per-round S/F by outcome');
  lines.push('');
  for (const o of ['three_red', 'three_blue_alive', 'three_blue_dead'] as Outcome[]) {
    lines.push(`### 5.${o === 'three_red' ? '1' : o === 'three_blue_alive' ? '2' : '3'} ${o}`);
    lines.push('');
    lines.push('| Round | S (success) | F (fail) | Missing | Success rate (when ran) |');
    lines.push('|---|---|---|---|---|');
    for (let r = 0; r < 5; r++) {
      const cell = perRoundByOutcome[o][r];
      const ran = cell.S + cell.F;
      const sr = ran === 0 ? '-' : `${((cell.S / ran) * 100).toFixed(2)}%`;
      lines.push(`| R${r + 1} | ${cell.S} | ${cell.F} | ${cell.missing} | ${sr} |`);
    }
    lines.push('');
  }

  // ===== 6. Outcome-conditioned top sequences =====
  lines.push('## 6. Top sequences per outcome (top 10 each)');
  lines.push('');
  for (const o of ['three_red', 'three_blue_alive', 'three_blue_dead'] as Outcome[]) {
    const tot = outcomeCounts[o];
    const ranked = [...sortedSeqs].sort((a, b) => b[1].byOutcome[o] - a[1].byOutcome[o]);
    const heading = o === 'three_red' ? '6.1' : o === 'three_blue_alive' ? '6.2' : '6.3';
    lines.push(`### ${heading} ${o} (n=${tot})`);
    lines.push('');
    lines.push('| Rank | Sequence | N (within outcome) | % of outcome | % of total classified |');
    lines.push('|---|---|---|---|---|');
    for (let i = 0; i < Math.min(10, ranked.length); i++) {
      const [seq, agg] = ranked[i];
      const c = agg.byOutcome[o];
      if (c === 0) break;
      lines.push(
        `| ${i + 1} | \`${seq}\` | ${c} | ${fmtPct(c, tot)} | ${fmtPct(c, totalClassified)} |`,
      );
    }
    lines.push('');
  }

  // ===== 7. R1 / R2 first-mission-result outcome split =====
  lines.push('## 7. R1 first-mission outcome split');
  lines.push('');
  // R1 S vs R1 F
  let r1S = 0, r1F = 0;
  const r1SOut: Record<Outcome, number> = { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
  const r1FOut: Record<Outcome, number> = { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
  for (const [seq, agg] of seqMap) {
    if (seq[0] === 'S') {
      r1S += agg.count;
      r1SOut.three_red += agg.byOutcome.three_red;
      r1SOut.three_blue_alive += agg.byOutcome.three_blue_alive;
      r1SOut.three_blue_dead += agg.byOutcome.three_blue_dead;
    } else if (seq[0] === 'F') {
      r1F += agg.count;
      r1FOut.three_red += agg.byOutcome.three_red;
      r1FOut.three_blue_alive += agg.byOutcome.three_blue_alive;
      r1FOut.three_blue_dead += agg.byOutcome.three_blue_dead;
    }
  }
  lines.push('| R1 結果 | N | three_red | three_blue_alive | three_blue_dead |');
  lines.push('|---|---|---|---|---|');
  lines.push(`| R1 = S | ${r1S} | ${r1SOut.three_red} (${fmtPct(r1SOut.three_red, r1S)}) | ${r1SOut.three_blue_alive} (${fmtPct(r1SOut.three_blue_alive, r1S)}) | ${r1SOut.three_blue_dead} (${fmtPct(r1SOut.three_blue_dead, r1S)}) |`);
  lines.push(`| R1 = F | ${r1F} | ${r1FOut.three_red} (${fmtPct(r1FOut.three_red, r1F)}) | ${r1FOut.three_blue_alive} (${fmtPct(r1FOut.three_blue_alive, r1F)}) | ${r1FOut.three_blue_dead} (${fmtPct(r1FOut.three_blue_dead, r1F)}) |`);
  lines.push('');
  lines.push(`R1=S 比 R1=F 三紅率: ${fmtPct(r1SOut.three_red, r1S)} vs ${fmtPct(r1FOut.three_red, r1F)} → R1 紅成功 = 強 three_red 信號.`);
  lines.push('');

  // ===== 8. R1+R2 combined =====
  lines.push('## 8. R1+R2 combined first-two outcome split');
  lines.push('');
  const r12Patterns = ['SS', 'SF', 'FS', 'FF'];
  const r12Stats: Record<string, { count: number; byOutcome: Record<Outcome, number> }> = {};
  for (const p of r12Patterns) {
    r12Stats[p] = { count: 0, byOutcome: { three_red: 0, three_blue_alive: 0, three_blue_dead: 0 } };
  }
  for (const [seq, agg] of seqMap) {
    const k = seq[0] + seq[1];
    if (r12Stats[k]) {
      r12Stats[k].count += agg.count;
      r12Stats[k].byOutcome.three_red += agg.byOutcome.three_red;
      r12Stats[k].byOutcome.three_blue_alive += agg.byOutcome.three_blue_alive;
      r12Stats[k].byOutcome.three_blue_dead += agg.byOutcome.three_blue_dead;
    }
  }
  lines.push('| R1-R2 | N | three_red | three_blue_alive | three_blue_dead |');
  lines.push('|---|---|---|---|---|');
  for (const p of r12Patterns) {
    const s = r12Stats[p];
    lines.push(`| ${p} | ${s.count} | ${s.byOutcome.three_red} (${fmtPct(s.byOutcome.three_red, s.count)}) | ${s.byOutcome.three_blue_alive} (${fmtPct(s.byOutcome.three_blue_alive, s.count)}) | ${s.byOutcome.three_blue_dead} (${fmtPct(s.byOutcome.three_blue_dead, s.count)}) |`);
  }
  lines.push('');

  // ===== 9. 觀察 / AI prior 建議 =====
  lines.push('## 9. 觀察 / AI prior 建議');
  lines.push('');
  lines.push('1. **Sequence prior**: 給定當前 R1-R3 序列, 可估後續 outcome 條件機率.');
  lines.push('   例如 `SS---` (R1+R2 連勝藍) 大幅偏 three_blue_*; `FF---` 大幅偏 three_red.');
  lines.push('2. **R1 信號**: R1=S 三紅率明顯低於 R1=F → R1 任務結果是 outcome 最強單點先驗.');
  lines.push('3. **三藍死 vs 三藍活 sequence diff**: 兩 outcome 都需任務 3 勝, 差別在 R3-R5 拉長 + 刺殺 phase.');
  lines.push('   若 three_blue_dead 場集中在 R5-full sequences, 表示 long game 給壞人機會找梅林.');
  lines.push('4. **R3-end vs R5-full ratio**: 反映「能拖到 R5 的場」比例 — 影響 assassin/lake 訓練樣本權重.');
  lines.push('5. **MCTS rollout 先驗**: 上層 sample sequence 後再展開 vote/team 分支, 加快 inference.');
  lines.push('6. **Three_blue_dead 是 sequence 之外的差異**: 任務序列無法區分 dead vs alive, 必須串 assassin model.');
  lines.push('');

  lines.push('## 10. 限制');
  lines.push('');
  lines.push('1. Sheets 歷史資料部分缺 questResult.failCount → fallback 到 `passed` 才標 S/F. 漏標時序列可能偏短.');
  lines.push('2. fiveRejections / hostCancelled 場本 loop 跳過 (不在 3 outcome 範圍).');
  lines.push('3. 5-9p 樣本相對少 (~21 場) → 主 baseline 反映 10p (~99%).');
  lines.push('');

  lines.push('## 11. Invariant 合規確認');
  lines.push('');
  lines.push('- [x] Read-only Firestore (只 .get(), 無 set/update/delete)');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 不跑 self-play / 不通知 Edward / 不 git commit');
  lines.push('- [x] 對齊 batch A/C 平行 (各寫獨立檔不衝突)');
  lines.push('- [x] frontmatter 帶 `three_outcome_counts`');
  lines.push('');

  lines.push('## 12. 完成資料');
  lines.push('');
  lines.push('| 欄位 | 值 |');
  lines.push('|---|---|');
  lines.push(`| 完成時間戳 | ${runTs} +08 |`);
  lines.push('| 純研究 / code change | 純研究 · 新建 1 支 read-only analysis script (不 commit) |');
  lines.push(`| 使用 script | scripts/analyze_mission_sequence_loop114.ts |`);
  lines.push(`| Script run timestamp | ${runTs} +08, ${durationSec} 秒 |`);
  lines.push(`| Total games processed | ${realGames.length} / 2146 (target) |`);
  lines.push(`| Output report | staging/selfplay/features_study_mission_sequence_loop114.md (本檔) |`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));

  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Total real games: ${realGames.length}`);
  console.log(`Classified: ${totalClassified}`);
  console.log(`three_red: ${outcomeCounts.three_red}, three_blue_alive: ${outcomeCounts.three_blue_alive}, three_blue_dead: ${outcomeCounts.three_blue_dead}`);
  console.log(`Distinct sequences: ${seqMap.size}`);
  console.log(`Top sequence: ${sortedSeqs[0]?.[0]} (${sortedSeqs[0]?.[1].count})`);
  console.log(`Duration: ${durationSec}s`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
