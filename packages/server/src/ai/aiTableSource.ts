/**
 * AI騎士 的真人資料表從哪一批牌局來（2026-12-08，站長裁定「改用總庫重算」的開關）。
 *
 *   - `snapshot`（預設）：現行的三張表——`assassin/assassinModelWeights.ts`（凍結的 sheets_cache，1048 局）、
 *     `belief/likelihoods.json`（1970 局）、`GoodLakeInfo.MISSION_FAIL_COUNTS`（1970 局）。線上行為不變。
 *   - `gamedb`：同一套流程改用牌譜總庫 `game_db.json` 重算的三張表（`assassinModelWeights.gamedb.ts`、
 *     `likelihoods_gamedb.json`、`missionFailCounts.gamedb.ts`）。
 *
 * 用環境變數 `AVALON_AI_TABLES=gamedb` 選；沒設、空字串或其他值一律是 `snapshot`。
 *
 * 同一個環境變數可以用逗號再加兩張「真正在預設決策路徑上」的表（各自獨立，沒寫的就是現行的表）：
 *   - `strong`：後驗讀的強者表改用總庫重算的 `belief/likelihoods_strong_gamedb.json`（強者 = 原定義，強者分面前 5）；
 *     `strong-pr80`：同一張表、強者改成站長 12/5 的定義（生涯 ≥ 30 場且開打前 PR ≥ 80 的座位，`likelihoods_strong_gamedb_pr80.json`）。
 *     兩個都寫時以 `strong-pr80` 為準。
 *   - `worldline`：刺殺的世界線表改用總庫重算的 `assassin/worldLines75Tables.gamedb.json`。
 * 例：`AVALON_AI_TABLES=strong,worldline`、`AVALON_AI_TABLES=gamedb,strong-pr80,worldline`。程序啟動時讀一次、之後不變
 * （信念有記憶化，表在執行中換掉會讀到舊值），所以量測用「同一支腳本各跑一次」比較。這不是 `AgentTuning` 的開關：
 * 三張表是整個程序共用的資料，`DEFAULT_AGENT_TUNING` 一個字都沒動。
 */
export type AiTableSource = 'snapshot' | 'gamedb';

export const AI_TABLE_SOURCE_ENV = 'AVALON_AI_TABLES';

function tokens(raw: string | undefined): Set<string> {
  return new Set((raw ?? '').toLowerCase().split(',').map((t) => t.trim()).filter((t) => t.length > 0));
}

export function parseAiTableSource(raw: string | undefined): AiTableSource {
  return tokens(raw).has('gamedb') ? 'gamedb' : 'snapshot';
}

/** 強者表：`snapshot` = 現行的 `likelihoods_strong.json`；`gamedb` = 總庫、原定義；`gamedb-pr80` = 總庫、12/5 定義。 */
export type AiStrongTableSource = 'snapshot' | 'gamedb' | 'gamedb-pr80';

export function parseAiStrongTableSource(raw: string | undefined): AiStrongTableSource {
  const t = tokens(raw);
  return t.has('strong-pr80') ? 'gamedb-pr80' : t.has('strong') ? 'gamedb' : 'snapshot';
}

/** 世界線表：`snapshot` = 現行的 `worldLines75Tables.json`；`gamedb` = 總庫重算。 */
export type AiWorldLineTableSource = 'snapshot' | 'gamedb';

export function parseAiWorldLineTableSource(raw: string | undefined): AiWorldLineTableSource {
  return tokens(raw).has('worldline') ? 'gamedb' : 'snapshot';
}

/** 這個程序用的來源（模組載入時定下來）。 */
export const AI_TABLE_SOURCE: AiTableSource = parseAiTableSource(process.env[AI_TABLE_SOURCE_ENV]);
export const AI_STRONG_TABLE_SOURCE: AiStrongTableSource = parseAiStrongTableSource(process.env[AI_TABLE_SOURCE_ENV]);
export const AI_WORLDLINE_TABLE_SOURCE: AiWorldLineTableSource = parseAiWorldLineTableSource(process.env[AI_TABLE_SOURCE_ENV]);
