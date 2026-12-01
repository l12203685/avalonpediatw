/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * AI騎士 對真人的每局紀錄（scripts/signagePlayer.ts --record-dir 寫的 games.jsonl；signage-player workflow 上傳成 artifact
 * `seat-filler-record-<run id>`，保留 90 天）→ 彙總，或算出「24 小時不再去」的快取名字（workflow 用）。
 *
 *   pnpm --filter @avalon/server exec tsx scripts/seatFillerSummary.ts DIR_OR_FILE…        彙總（每位騎士對真人的勝負、反對／拒絕次數）
 *   pnpm --filter @avalon/server exec tsx scripts/seatFillerSummary.ts --refusal-key DIR   有反對／拒絕就印出快取名字，沒有就不印
 *
 * 下載 artifact：gh run download <run id> -n seat-filler-record-<run id>（或 Actions 頁面）。紀錄裡沒有暱稱、沒有聊天內容。
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseSeatFillerRows, refusalKeyOfRows, summarizeSeatFillerRows, type SeatFillerRow } from './signageConsent';

function readRows(target: string): SeatFillerRow[] {
  if (!fs.existsSync(target)) return [];
  if (fs.statSync(target).isDirectory()) {
    return fs.readdirSync(target).flatMap((f) => readRows(path.join(target, f)));
  }
  return target.endsWith('.jsonl') ? parseSeatFillerRows(fs.readFileSync(target, 'utf-8')) : [];
}

const args = process.argv.slice(2);
const k = args.indexOf('--refusal-key');
if (k >= 0) {
  const key = refusalKeyOfRows(readRows(args[k + 1] ?? '.'), Date.now());
  if (key) console.log(key);
} else {
  const rows = args.flatMap(readRows);
  console.log(JSON.stringify(summarizeSeatFillerRows(rows), null, 1));
}
