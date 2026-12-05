/**
 * 鐵紅／鐵藍的來源介面（站長 12/05 分工，轉述）：鐵邏輯模組（PR #413，分支 `claude/iron-logic-full` 的 `IronRead.ts`，純函式）
 * 吃公開歷史，輸出每家的鐵紅／鐵藍與觸發原因（含連坐推論、超過人數時的回溯；鐵規則要從任意第三方讀每個人的主觀視角都成立）。
 * 共識層的五格狀態機（`SpectrumMachine.ts`）用這裡的輸出決定鐵紅、鐵藍兩格；自己只做偏紅、中立、偏藍與交叉驗證。
 *
 * 還沒接上模組時（`ironProviderRB() === null`），狀態機用自己的暫代版（後驗 ≥ 0.999 的鐵邏輯＋連鎖推論＋回溯，見 `SpectrumMachine.ts`）；
 * 接上之後暫代版停用，兩邊的差異用 `consensusStudy.ts --part ironcompare` 列出來。
 *
 * 模組的讀法怎麼放進五格（站長裁定前的預設做法 B，協調者 12/05 轉述）：`verdictsFromIronRead`。
 *   直接讀出來的（自己的動作違反自己的主觀視角，不靠別人的讀法）→ 鐵紅；公開推得的（任務、湖、人數）→ 鐵紅／鐵藍；
 *   連坐讀（cascade：只靠之前讀出來的鐵紅才違反，或只由別人的讀法推得）→ 偏紅／偏藍；
 *   R-CHAIN（派了持湖者、沒派他湖說好的人）→ 先照鐵紅放，量測時另外列命中率；
 *   V-OVER（這一局派過的加外白過的不可能全好）→ 不讀成紅，只記一個事實：這個人認定的好人裡有紅。
 * PR #413 合併後，接線就是 `setIronProviderRB((obs) => verdictsFromIronRead(ironRead(obs), obs.allPlayerIds))`。
 */
import type { PlayerObservation } from '../types';

/** 'fact' = 不換格，只記在那一家的 `facts`（例：V-OVER）。 */
export type IronState = 'ironRed' | 'ironBlue' | 'leanRed' | 'leanBlue' | 'fact';

/** 量測用的分類：直接讀、R-CHAIN、連坐讀、公開推得、V-OVER。 */
export type IronClass = 'read' | 'chain' | 'cascade' | 'public' | 'over';

export interface IronVerdict {
  id: string;
  state: IronState;
  /** 觸發原因（給人看；例如「read V-CERT 第3局」）。 */
  reason: string;
  cls?: IronClass;
}

/** 給一個觀察者的公開歷史（到某個事件為止），回傳所有有判定的人；沒列出的人＝沒有判定。不能用私下資訊。 */
export type IronProvider = (obs: PlayerObservation) => readonly IronVerdict[];

let provider: IronProvider | null = null;

/** 接上（或拿掉，傳 null）鐵邏輯模組。 */
export function setIronProviderRB(p: IronProvider | null): void {
  provider = p;
}

export function ironProviderRB(): IronProvider | null {
  return provider;
}

/** `IronRead.ts` 的 `ironRead()` 回傳值裡這裡用得到的部分（結構型別：不 import 模組，PR #413 合併前也能編譯）。 */
export interface IronReadLike {
  seats: Readonly<Record<string, { status: 'red' | 'blue' | 'open'; reasons: readonly { kind: 'read' | 'public' | 'cascade'; rule?: string; round?: number }[] }>>;
  violations: readonly { seat: string; rule: string; round: number; status: 'applied' | 'exposed' | 'disputed' | 'gate'; cascade: boolean }[];
}

/** 做法 B：模組的讀法 → 五格（見檔頭）。每家最多一個換格的判定，另外可以有幾個 'fact'。 */
export function verdictsFromIronRead(r: IronReadLike, ids: readonly string[]): IronVerdict[] {
  const out: IronVerdict[] = [];
  for (const id of ids) {
    const st = r.seats[id];
    if (!st) continue;
    const applied = r.violations.filter((v) => v.seat === id && v.status === 'applied');
    const txt = (v: { rule: string; round: number }, tag: string): string => `${tag} ${v.rule} 第${v.round}局`;
    if (st.status === 'red') {
      const direct = applied.find((v) => !v.cascade && v.rule !== 'R-CHAIN');
      const chain = applied.find((v) => v.rule === 'R-CHAIN');
      const casc = applied.find((v) => v.cascade);
      if (direct) out.push({ id, state: 'ironRed', reason: txt(direct, '直接讀'), cls: 'read' });
      else if (chain) out.push({ id, state: 'ironRed', reason: txt(chain, '直接讀'), cls: 'chain' });
      else if (casc) out.push({ id, state: 'leanRed', reason: txt(casc, '連坐讀'), cls: 'cascade' });
      else if (st.reasons.some((x) => x.kind === 'public')) out.push({ id, state: 'ironRed', reason: '公開推得', cls: 'public' });
      else out.push({ id, state: 'leanRed', reason: '連坐推得', cls: 'cascade' });
    } else if (st.status === 'blue') {
      if (st.reasons.some((x) => x.kind === 'public')) out.push({ id, state: 'ironBlue', reason: '公開推得', cls: 'public' });
      else out.push({ id, state: 'leanBlue', reason: '連坐推得', cls: 'cascade' });
    }
    for (const v of r.violations) {
      if (v.seat === id && v.rule === 'V-OVER') out.push({ id, state: 'fact', reason: `認定的好人裡有紅（V-OVER 第${v.round}局）`, cls: 'over' });
    }
  }
  return out;
}
