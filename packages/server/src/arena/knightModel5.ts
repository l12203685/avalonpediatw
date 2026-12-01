/**
 * AI騎士 v5 的全體那一份（自我改進第 1 層「專家迭代」的產物；`docs/ai/rsi/README.md`）。
 *
 * v5 和 v4 同一種格式、同一套上場程式（`imitation4.ts` 的 `ImitationPolicy4`）：只換全體那一份樹，
 * 每人那一層照舊用 profile 的 `imitation4`。擬合：`scripts/knights/ml/fit_v5.py`（真人牌譜當「像不像」的錨 ＋ 搜尋挑出來的動作當「變強」的目標）。
 *
 * 開關：環境變數 `KNIGHT_MODEL=v5` 才用；預設（沒設、或 v4）照 `knightModel4.json`，和這個檔案不存在時一模一樣。
 * `KNIGHT_MODEL=v3`／`v2` 照舊退回 v3／v2（`knightAgent.ts`）。
 * 現在這份是第 2 代只用派隊的那一版（2026-12-01，`rsi.label` = 20261201-g2team）：過了固定門檻（每一格都沒有顯著變差），
 * 但擂台量不出變強、三藍率往離真人遠的方向走 4pp（不顯著；`docs/ai/rsi/README.md`）。只換派隊的樹，投票、湖中照 v4。預設照 v4。
 */
import type { Model4 } from './imitation4';
import MODEL5 from './knightModel5.json';

export const POOLED_MODEL5: Model4 = MODEL5 as unknown as Model4;

/** `KNIGHT_MODEL=v5` → true。 */
export function knightModel5Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.KNIGHT_MODEL ?? '').trim().toLowerCase() === 'v5';
}
