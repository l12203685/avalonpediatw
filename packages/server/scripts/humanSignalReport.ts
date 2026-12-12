/**
 * 本機唯讀報告：從「存下來的」學習語料檔算真人訊號的基準數字（路線圖第 1 步）。
 *
 * 只讀檔案，不打 /api（/api 的語料計數存在記憶體，重啟就歸零）。只印數字：不印名字、雜湊、理由文字。
 *
 * 用法：
 *   pnpm --filter @avalon/server exec tsx scripts/humanSignalReport.ts <語料檔> [--json]
 *
 * 語料檔可以是：
 *   - `bot-state/ai-learning-corpus.json`（`{ version, savedAt, records: [...] }`）
 *   - `scripts/exportLearningCorpus.ts` 匯出的 JSONL（一行一筆）
 *   - 單純的紀錄陣列 `[...]`
 * 同一個 recordId 出現多次只算最後一筆。日期、月份用台灣時間（UTC+8）。
 *
 * 內容：
 *   1. 各來源每天幾筆紀錄、幾個決策。
 *   2. 每月真人局數（`ai_room`、`practice_table` 且至少一位真人）。
 *   3. 真人局裡「預設百科AI」座位（機器人、沒指定騎士或騎士是 baike）的結果指標，附 Wilson 95% 區間與 n：
 *      - 刺殺命中率（百科AI 自己刺的，依刺的人的角色）。
 *      - 三藍時梅林存活率（梅林是百科AI、任務成功 3 次的局；依人數）。
 *   4. 練習局被針對旗標：檔案裡有這個欄位才數（目前寫入端沒寫，會顯示「檔案裡沒有」）。
 *
 * 刻意不把「百科AI 對真人勝率」當主要數字：一般房間真人和機器人混在兩邊，陣營組成會干擾；
 * 要看出 3 個百分點的勝率差，每組大約要 4,400 局。
 */

import * as fs from 'fs';
import { wilson, type Interval } from '../src/arena/rating';
import type { LearningCorpusRecord, LearningCorpusSource } from '../src/services/aiLearningCorpus';

const SOURCES: readonly LearningCorpusSource[] = ['self_play', 'practice_table', 'ai_room', 'sim_group', 'spot_quiz'];
const HUMAN_GAME_SOURCES: readonly LearningCorpusSource[] = ['ai_room', 'practice_table'];
const DEFAULT_KNIGHT_ID = 'baike';
const TW_OFFSET_MS = 8 * 60 * 60 * 1000;

type Counts = { records: number; decisions: number };

export interface HumanSignalReport {
  totalRecords: number;
  /** 日期（YYYY-MM-DD，台灣時間）→ 來源 → 筆數／決策數。 */
  perDay: Record<string, Partial<Record<LearningCorpusSource, Counts>>>;
  /** 月份（YYYY-MM）→ 來源 → 真人局數。 */
  humanGamesPerMonth: Record<string, Partial<Record<LearningCorpusSource, number>>>;
  assassinHit: { all: Interval; byRole: Record<string, Interval> };
  merlinSurvivalThreeSuccess: { all: Interval; byPlayerCount: Record<string, Interval> };
  /** null = 檔案裡沒有任何紀錄帶旗標欄位。 */
  practiceExploitFlags: { recordsWithField: number; byFlag: Record<string, number> } | null;
}

/** 讀語料檔文字：GitHub 檔形狀、紀錄陣列或 JSONL 都可以。 */
export function parseCorpusText(text: string): LearningCorpusRecord[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  let raw: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) raw = parsed;
    else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { records?: unknown }).records)) {
      raw = (parsed as { records: unknown[] }).records;
    } else raw = [parsed];
  } catch {
    raw = trimmed.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown);
  }
  return raw.filter(
    (r): r is LearningCorpusRecord =>
      !!r && typeof (r as LearningCorpusRecord).recordId === 'string' && typeof (r as LearningCorpusRecord).source === 'string',
  );
}

function twDate(ms: number): string {
  return new Date(ms + TW_OFFSET_MS).toISOString().slice(0, 10);
}

function isHumanGame(r: LearningCorpusRecord): boolean {
  return HUMAN_GAME_SOURCES.includes(r.source) && (r.participants ?? []).some((p) => p && p.isBot === false);
}

function isDefaultAiSeat(p: { isBot: boolean; knightId?: string } | undefined): boolean {
  return !!p && p.isBot === true && (!p.knightId || p.knightId === DEFAULT_KNIGHT_ID);
}

function tally(map: Map<string, [number, number]>, key: string, hit: boolean): void {
  const cur = map.get(key) ?? [0, 0];
  map.set(key, [cur[0] + (hit ? 1 : 0), cur[1] + 1]);
}

function toIntervals(map: Map<string, [number, number]>): Record<string, Interval> {
  const out: Record<string, Interval> = {};
  for (const key of [...map.keys()].sort()) {
    const [k, n] = map.get(key)!;
    out[key] = wilson(k, n);
  }
  return out;
}

function sumAll(map: Map<string, [number, number]>): Interval {
  let k = 0;
  let n = 0;
  for (const [a, b] of map.values()) { k += a; n += b; }
  return wilson(k, n);
}

export function computeHumanSignal(input: readonly LearningCorpusRecord[]): HumanSignalReport {
  const byId = new Map<string, LearningCorpusRecord>();
  for (const r of input) byId.set(r.recordId, r);
  const records = [...byId.values()];

  const perDay: HumanSignalReport['perDay'] = {};
  const humanGamesPerMonth: HumanSignalReport['humanGamesPerMonth'] = {};
  const assassin = new Map<string, [number, number]>();
  const merlin = new Map<string, [number, number]>();
  let flagRecords = 0;
  const byFlag: Record<string, number> = {};

  for (const r of records) {
    const at = Number(r.capturedAt);
    const day = Number.isFinite(at) ? twDate(at) : 'unknown';
    const dayRow = (perDay[day] ??= {});
    const c = (dayRow[r.source] ??= { records: 0, decisions: 0 });
    c.records += 1;
    c.decisions += Array.isArray(r.decisions) ? r.decisions.length : 0;

    const extra = r as unknown as { practiceExploitFlags?: unknown; exploitFlags?: unknown };
    const flags = extra.practiceExploitFlags ?? extra.exploitFlags;
    if (Array.isArray(flags)) {
      flagRecords += 1;
      for (const f of flags) {
        const key = typeof f === 'string' ? f : typeof (f as { code?: unknown })?.code === 'string' ? (f as { code: string }).code : 'other';
        byFlag[key] = (byFlag[key] ?? 0) + 1;
      }
    }

    if (!isHumanGame(r)) continue;
    const month = day === 'unknown' ? day : day.slice(0, 7);
    const monthRow = (humanGamesPerMonth[month] ??= {});
    monthRow[r.source] = (monthRow[r.source] ?? 0) + 1;

    const parts = r.participants ?? [];
    const bySeat = new Map(parts.map((p) => [p.seat, p]));

    // 刺殺：百科AI 自己刺的（真人刺的、自動代刺都不算）
    const stab = (r.decisions ?? []).find((d) => d.phase === 'assassinate' && d.isBot === true);
    if (stab && typeof stab.action?.targetSeat === 'number') {
      const killer = bySeat.get(stab.actorSeat);
      const target = bySeat.get(stab.action.targetSeat);
      if (isDefaultAiSeat(killer) && target) {
        tally(assassin, String(killer!.role ?? stab.role ?? 'unknown'), target.role === 'merlin');
      }
    }

    // 三藍時梅林存活：梅林是百科AI、任務成功 3 次、有勝負
    const merlinSeat = parts.find((p) => p.role === 'merlin');
    const successes = (r.gameSummary?.questResults ?? []).filter((q) => q === 'success').length;
    if (isDefaultAiSeat(merlinSeat) && successes >= 3 && (r.winner === 'good' || r.winner === 'evil') && r.endReason !== 'host_cancelled') {
      tally(merlin, String(r.playerCount ?? parts.length), r.winner === 'good');
    }
  }

  return {
    totalRecords: records.length,
    perDay,
    humanGamesPerMonth,
    assassinHit: { all: sumAll(assassin), byRole: toIntervals(assassin) },
    merlinSurvivalThreeSuccess: { all: sumAll(merlin), byPlayerCount: toIntervals(merlin) },
    practiceExploitFlags: flagRecords > 0 ? { recordsWithField: flagRecords, byFlag } : null,
  };
}

function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}

function fmtInterval(iv: Interval): string {
  if (iv.n === 0) return 'n=0';
  return `${pct(iv.rate)} [${pct(iv.low)}, ${pct(iv.high)}] k=${iv.k} n=${iv.n}`;
}

export function formatHumanSignal(rep: HumanSignalReport): string {
  const lines: string[] = [];
  lines.push(`records ${rep.totalRecords}`);
  lines.push('');
  lines.push(`== per day (UTC+8): records/decisions ==`);
  lines.push(['date', ...SOURCES].join('\t'));
  for (const day of Object.keys(rep.perDay).sort()) {
    const row = rep.perDay[day];
    lines.push([day, ...SOURCES.map((s) => (row[s] ? `${row[s]!.records}/${row[s]!.decisions}` : '0/0'))].join('\t'));
  }
  lines.push('');
  lines.push('== human games per month ==');
  lines.push(['month', ...HUMAN_GAME_SOURCES, 'total'].join('\t'));
  for (const month of Object.keys(rep.humanGamesPerMonth).sort()) {
    const row = rep.humanGamesPerMonth[month];
    const vals = HUMAN_GAME_SOURCES.map((s) => row[s] ?? 0);
    lines.push([month, ...vals, vals.reduce((a, b) => a + b, 0)].join('\t'));
  }
  lines.push('');
  lines.push('== default AI (baike) seats in human games, Wilson 95% ==');
  lines.push(`assassin hit rate, all: ${fmtInterval(rep.assassinHit.all)}`);
  for (const [role, iv] of Object.entries(rep.assassinHit.byRole)) lines.push(`  stab by ${role}: ${fmtInterval(iv)}`);
  lines.push(`merlin survival when 3 quests succeed, all: ${fmtInterval(rep.merlinSurvivalThreeSuccess.all)}`);
  for (const [pc, iv] of Object.entries(rep.merlinSurvivalThreeSuccess.byPlayerCount)) lines.push(`  ${pc} players: ${fmtInterval(iv)}`);
  lines.push('');
  lines.push('== practice exploit flags ==');
  if (!rep.practiceExploitFlags) lines.push('field not present in this file');
  else {
    lines.push(`records with field ${rep.practiceExploitFlags.recordsWithField}`);
    for (const [f, n] of Object.entries(rep.practiceExploitFlags.byFlag).sort()) lines.push(`  ${f}: ${n}`);
  }
  lines.push('');
  lines.push('note: win rate vs humans is deliberately not reported (mixed teams, sample size).');
  return lines.join('\n');
}

function main(): void {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('usage: tsx scripts/humanSignalReport.ts <corpus.json|corpus.jsonl> [--json]');
    process.exit(2);
  }
  const rep = computeHumanSignal(parseCorpusText(fs.readFileSync(file, 'utf8')));
  console.log(args.includes('--json') ? JSON.stringify(rep, null, 2) : formatHumanSignal(rep));
}

if (require.main === module) main();
