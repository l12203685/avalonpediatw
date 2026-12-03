/**
 * 第 96 回合 `biteRead96`（站長 12/03「極化的動作 代表那個人傳遞的資訊很強烈 比如 鐵咬 照派」「鐵咬不是純粹從任務結果派票上……
 * 1 繼續派 159 + ?（三加一）那也代表他在鐵咬 0 家」）：一次提議是不是鐵咬、咬了誰、是不是「3＋1 續派」。
 * 這個檔不 import 任何決策模組（`BayesBelief` 會用到，避免循環）；任務結果只經由 `missionFacts`（INV-B3）。
 *
 * 鐵咬：上一局的任務失敗（隊 T、f 張失敗、|T| − f ≥ 1），這一隊剛好留下 T 裡 |T| − f 人；被咬的 E = T − 這一隊（|E| = f，不含隊長自己）。
 * 3＋1 續派：留下的核心 K = 這一隊 ∩ T 剛好是更早一局成功任務的那一隊（站長的例子：159 ooo、1590 ooox、之後 1 派 159＋?）。
 *
 * 讀人的表（`scripts/polar96.py`，真人 10 人局，日期較早的 2/3 擬合；每一個鐵咬機會 × 每一個可能被咬的 E：剛好咬這個 E 的比例）。
 * 照站長 12/03 的補充（大家都知道的是公開資訊；每個人用自己的私有資訊＋公開資訊形成看法再傳出去）分「隊長自己在不在失敗的隊上」——在隊上的人
 * 知道自己出的牌（私有資訊），咬人的訊號比較強：
 *                     隊長藍、E 有紅   隊長藍、E 全藍   隊長紅、E 有紅   隊長紅、E 全藍
 *   在隊上、一般          0.0926          0.0366          0.0818          0.0426
 *   不在隊上、一般        0.0282          0.0143          0.0242          0.0171
 *   在隊上、3＋1          0.471           0.375           0.370           0.250
 *   不在隊上、3＋1        0.275           0.164           0.166           0.097
 * （日期較新的 1/3 驗證：在隊上一般 0.110／0.037／0.097／0.053；不在隊上一般 0.033／0.017／0.029／0.016。）
 */

import { missionFailed } from '../missionFacts';

export interface BiteQuest { round: number; team: readonly string[]; result: 'success' | 'fail'; failCount: number }
export interface BiteRecord { round: number; attempt: number; leader: string; team: readonly string[] }

/** 鐵咬的樣子：被咬的人、是不是 3＋1 續派。不是鐵咬 → null。 */
export interface Bite96 { bitten: string[]; plus31: boolean; leaderOn: boolean }

export function bite96(quests: readonly BiteQuest[], v: BiteRecord): Bite96 | null {
  if (v.attempt >= 5 || v.round < 2) return null;
  const last = quests.find((q) => q.round === v.round - 1);
  if (!last || !missionFailed(last)) return null;
  const f = last.failCount;
  const keepN = last.team.length - f;
  if (f < 1 || keepN < 1 || v.team.length < keepN) return null;
  const kept = last.team.filter((id) => v.team.includes(id));
  if (kept.length !== keepN) return null;
  const bitten = last.team.filter((id) => !v.team.includes(id));
  if (bitten.includes(v.leader)) return null;
  const keptKey = [...kept].sort().join(',');
  const plus31 = quests.some((q) => q.round < v.round - 1 && !missionFailed(q) && q.team.length === kept.length && [...q.team].sort().join(',') === keptKey);
  return { bitten, plus31, leaderOn: last.team.includes(v.leader) };
}

/** P(剛好咬這個 E | 隊長陣營, E 裡有沒有紅, 隊長在不在失敗的隊上, 3＋1)：見檔頭的表。 */
const BITE96: Readonly<Record<string, number>> = {
  'b|r|1|0': 0.0926, 'b|g|1|0': 0.0366, 'r|r|1|0': 0.0818, 'r|g|1|0': 0.0426,
  'b|r|0|0': 0.0282, 'b|g|0|0': 0.0143, 'r|r|0|0': 0.0242, 'r|g|0|0': 0.0171,
  'b|r|1|1': 0.471, 'b|g|1|1': 0.375, 'r|r|1|1': 0.370, 'r|g|1|1': 0.250,
  'b|r|0|1': 0.275, 'b|g|0|1': 0.164, 'r|r|0|1': 0.166, 'r|g|0|1': 0.097,
};

export function biteLog96(leaderRed: boolean, bittenRed: boolean, leaderOn: boolean, plus31: boolean): number {
  return Math.log(BITE96[`${leaderRed ? 'r' : 'b'}|${bittenRed ? 'r' : 'g'}|${leaderOn ? 1 : 0}|${plus31 ? 1 : 0}`]);
}
