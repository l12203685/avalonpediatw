/**
 * 練習局 2026-11-29 的基本錯誤（站長：「我覺得問題蠻多的 而且都是基本錯誤」；`AgentTuning.practiceFix1129`，位元，基準線 3）。
 *
 * 那一局的局面（只有座位）：1 家梅林、5 家莫甘娜、7 家刺客、4 家莫德雷德、6 家奧伯倫（真人）、0 家派西維爾；每一局都派到第 5 次。
 *
 * 位元 1 —— 忠臣／派西照派「成功的隊」之前先看自己的確定層：
 *   第 3 局 1、4、5、8 家成功（0 張失敗）；在派西眼裡 1、5 兩根拇指恰好一紅，所以那一隊一定有紅——是紅方藏牌的成功，不是乾淨的隊。
 *   第 4 局第 5 次派西照派 1、4、5、8＋自己（`goodReuseExact`「照派上一局成功的隊」），把讀成莫甘娜（P(紅) 0.97）的 5 家也帶上去。
 *   站長：「1458 在 0 派西維爾眼中明明至少一壞 而且很像兩壞 0 在 4-5 的時候應該要至少把 458 都拔掉 並且不派 7」。
 *   規則：自己的確定層（L1*：任務失敗張數、自己的視野、湖）證明那一隊至少有一個紅 → 不照派（交回正式流程自己挑的隊）。
 *   這是邏輯上一定對的：照派的理由是「成功過的隊比較乾淨」，可是自己已經證明它有紅。
 *
 * 位元 2 —— 派西的湖（站長 11/29 裁定）：
 *   第 2 局 1、5、7、0 出一張失敗之後，派西湖了 7 家（「共同資訊極大化」的分數最高）。站長：「湖 1 說好／已知 1 為梅林 就要讓場上區間變成
 *   1570 一張失敗的 失敗是在 570 出的，認 0 好人的話 57 至少一壞／這個公共資訊要傳遞出去」。
 *   規則（有條件，不是一律湖拇指）：持湖者有兩根拇指（恰好一紅）、兩根都能湖、兩根都還沒被確定層定案；自己的讀法把其中一根讀成梅林
 *   （P(紅) 至少低 `PERCIVAL_LAKE_MARGIN`），而且這一根坐過出失敗牌的任務 → 湖這一根。宣藍讓全場知道那一次的失敗出在隊上其他人身上，
 *   派西自己也一次把兩根拇指分開。
 *   真人局（10 人、湖鏈完整、派西持湖、兩根拇指都能湖）：讀成梅林的那根坐過失敗任務的 103 次湖裡，真人湖那一根 22%、百科AI 23%；
 *   被讀成梅林的那根真的是梅林 69%（讀法差 < 0.1）～81%（≥ 0.2）。這一條是照站長的裁定改，不是照真人的比例。
 */
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { certaintyFor } from './LogicGates';
import { percivalStance } from './PercivalStance';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';

/** 兩根拇指的 P(紅) 至少差這麼多，才算「讀成梅林」。那一局是 0.46 對 0.54。 */
export const PERCIVAL_LAKE_MARGIN = 0.05;

const bit = (tuning: Readonly<Partial<AgentTuning>>, b: number): boolean => ((tuning.practiceFix1129 ?? 0) & b) !== 0;

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const practiceFix1129Stats = { reuseBarred: 0, thumbLake: 0 };

/**
 * 位元 1：`team`（上一局成功、要照派的隊）在這個藍方座位自己的確定層裡至少有一個紅 → true（不要照派）。
 * 紅方座位、開關關著 → false。
 */
export function reuseHidesRed1129(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[]): boolean {
  const barred = hidesRed1129(tuning, obs, team);
  if (barred) practiceFix1129Stats.reuseBarred++;
  return barred;
}

/** 位元 1 的判斷本身：只問，不動診斷計數。 */
export function hidesRed1129(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[]): boolean {
  return bit(tuning, 1) && (obs.seatTeam ?? obs.myTeam) === 'good' && certaintyFor(obs).minReds(team, 'L1*') >= 1;
}

/**
 * 位元 2：持湖者（兩根拇指）要湖的拇指；不適用回傳 null。`candidates` = 已經拿掉不能湖、要避開的人之後的人選。
 * 只給派西（忠臣分身不用這條；INV-PL2 對這條登記豁免：站長 11/29 裁定，`AuditAgent.lakeThumb1129`）。
 */
export function percivalThumbLake1129(tuning: Readonly<AgentTuning>, obs: PlayerObservation, candidates: readonly string[]): string | null {
  if (!bit(tuning, 2) || obs.myRole !== 'percival' || (obs.seatTeam ?? obs.myTeam) !== 'good') return null;
  const thumbs = obs.knownWizards ?? [];
  if (thumbs.length !== 2 || !thumbs.every((id) => candidates.includes(id))) return null;
  const view = certaintyFor(obs);
  const settled = new Set([...view.certRed('L1*'), ...view.certGood('L1*')]);
  if (thumbs.some((id) => settled.has(id))) return null;
  const share = bayesRedShare(obs, bayesOptionsOf(tuning));
  const [a, b] = thumbs;
  const pa = share.get(a) ?? 0.5;
  const pb = share.get(b) ?? 0.5;
  // 站邊（`percivalStance`）分出來時就照那一邊；分不出來時照兩根拇指像紅的程度差多少。
  const side = percivalStance(obs, tuning)?.stance ?? 'none';
  if (side === 'none' && Math.abs(pa - pb) < PERCIVAL_LAKE_MARGIN) return null;
  const merlinRead = side === 'none' ? (pa < pb ? a : b) : side === 'A' ? a : b;
  const satOnFail = obs.questHistory.some((q) => (q.failCount ?? 0) > 0 && q.team.includes(merlinRead));
  if (!satOnFail) return null;
  practiceFix1129Stats.thumbLake++;
  return merlinRead;
}
