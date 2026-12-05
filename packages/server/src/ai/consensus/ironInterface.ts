/**
 * 鐵紅／鐵藍的來源介面（站長 12/05 分工，轉述）：鐵邏輯模組（另一個分支 `claude/iron-logic-full`，純函式）給公開歷史，
 * 輸出每家的鐵紅／鐵藍與觸發原因（含連坐推論、超過人數時的回溯；鐵規則要從任意第三方讀每個人的主觀視角都成立）。
 * 共識層的五格狀態機（`SpectrumMachine.ts`）用這裡的輸出決定鐵紅、鐵藍兩格；自己只做偏紅、中立、偏藍與交叉驗證。
 *
 * 還沒接上模組時（`ironProviderRB() === null`），狀態機用自己的暫代版（後驗 ≥ 0.999 的鐵邏輯＋連鎖推論＋回溯，見 `SpectrumMachine.ts`）；
 * 接上之後暫代版停用，兩邊的差異用 `consensusStudy.ts --part ironcompare` 列出來。
 */
import type { PlayerObservation } from '../types';

export type IronState = 'ironRed' | 'ironBlue';

export interface IronVerdict {
  id: string;
  state: IronState;
  /** 觸發原因（給人看；例如「任務 2 兩張失敗，隊上只剩他」「派了 3家沒派 5家（3家驗 5家宣藍）」）。 */
  reason: string;
}

/** 給一個觀察者的公開歷史（到某個事件為止），回傳所有鐵的人；沒列出的人＝不是鐵。不能用私下資訊。 */
export type IronProvider = (obs: PlayerObservation) => readonly IronVerdict[];

let provider: IronProvider | null = null;

/** 接上（或拿掉，傳 null）鐵邏輯模組。 */
export function setIronProviderRB(p: IronProvider | null): void {
  provider = p;
}

export function ironProviderRB(): IronProvider | null {
  return provider;
}
