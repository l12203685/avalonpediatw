/**
 * AI騎士 的真人資料表從哪一批牌局來（2026-12-08，站長裁定「改用總庫重算」的開關）。
 *
 *   - `snapshot`（預設）：現行的三張表——`assassin/assassinModelWeights.ts`（凍結的 sheets_cache，1048 局）、
 *     `belief/likelihoods.json`（1970 局）、`GoodLakeInfo.MISSION_FAIL_COUNTS`（1970 局）。線上行為不變。
 *   - `gamedb`：同一套流程改用牌譜總庫 `game_db.json` 重算的三張表（`assassinModelWeights.gamedb.ts`、
 *     `likelihoods_gamedb.json`、`missionFailCounts.gamedb.ts`）。
 *
 * 用環境變數 `AVALON_AI_TABLES=gamedb` 選；沒設、空字串或其他值一律是 `snapshot`。程序啟動時讀一次、之後不變
 * （信念有記憶化，表在執行中換掉會讀到舊值），所以量測用「同一支腳本各跑一次」比較。這不是 `AgentTuning` 的開關：
 * 三張表是整個程序共用的資料，`DEFAULT_AGENT_TUNING` 一個字都沒動。
 */
export type AiTableSource = 'snapshot' | 'gamedb';

export const AI_TABLE_SOURCE_ENV = 'AVALON_AI_TABLES';

export function parseAiTableSource(raw: string | undefined): AiTableSource {
  return raw?.trim().toLowerCase() === 'gamedb' ? 'gamedb' : 'snapshot';
}

/** 這個程序用的來源（模組載入時定下來）。 */
export const AI_TABLE_SOURCE: AiTableSource = parseAiTableSource(process.env[AI_TABLE_SOURCE_ENV]);
