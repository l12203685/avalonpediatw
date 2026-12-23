/**
 * 鐵紅／鐵藍的來源介面（站長 12/05 分工，轉述）：鐵邏輯模組（PR #413 的 `IronRead.ts`，純函式）
 * 吃公開歷史，輸出每家的鐵紅／鐵藍與觸發原因（含連坐推論、超過人數時的回溯；鐵規則要從任意第三方讀每個人的主觀視角都成立）。
 * 共識層的五格狀態機（`SpectrumMachine.ts`）用這裡的輸出決定鐵紅、鐵藍兩格；自己只做偏紅、中立、偏藍與交叉驗證。
 *
 * 預設接的是 `defaultIronProvider`（`ironRead`，開 `lean` 與 `knownGood`，見下）。`setIronProviderRB(null)` = 不接模組，
 * 狀態機用自己的暫代版（後驗 ≥ 0.999 的鐵邏輯＋連鎖推論＋回溯，見 `SpectrumMachine.ts`），量測對照用；`setIronProviderRB(undefined)` 回到預設。
 *
 * 模組的讀法怎麼放進五格（`verdictsFromIronRead`；站長 12/05 第二次裁定後，轉述）：
 *   直接讀出來的（自己的動作違反自己的主觀視角，不靠別人的讀法；真人命中率 93%）→ 鐵紅；公開推得的（任務、湖、人數）→ 鐵紅／鐵藍；
 *   命中率 60～70% 的讀法一律偏紅：連坐讀（cascade：只靠之前讀出來的鐵紅才違反，或只由別人的讀法推得）與 R-CHAIN（派了持湖者、沒派他湖說好的人）；
 *   在隊上贊成一定有紅、但說不出是誰的隊（V-CERT）也一樣（隊內白是預設票；真人命中率約五成）；
 *   直接讀和觀察者的後驗搭不上（合起來幾乎不可能都是紅，`READS_OVERLAP_MIN`）→ 那一組一起讓位成偏紅；
 *   V-OVER（這一局派過的加外白過的不可能全好）→ 不讀成紅，只記一個事實：這個人認定的好人裡有紅。
 *   證據的優先序：自己的內建資訊 ≥ 任務結果 ≥ 湖 ≥ 派隊＋黑白球。任務（與湖）推得的鐵藍蓋過任何讀法（偏紅的人被任務證明是好人 → 鐵藍）；
 *   讀到自己（好人）的讀法一律作廢——自己永遠不會是偏紅。
 */
import type { PlayerObservation } from '../types';
import { ironRead, viewerOptions } from '../IronRead';

/** 'fact' = 不換格，只記在那一家的 `facts`（例：V-OVER）。 */
export type IronState = 'ironRed' | 'ironBlue' | 'leanRed' | 'leanBlue' | 'fact';

/** 量測用的分類：直接讀、R-CHAIN、說不出誰是紅的隊內白、和自己的後驗搭不上而讓位的直接讀、連坐讀、公開推得、V-OVER。 */
export type IronClass = 'read' | 'chain' | 'inner' | 'yield' | 'cascade' | 'public' | 'over';

export interface IronVerdict {
  id: string;
  state: IronState;
  /** 觸發原因（給人看；例如「read V-CERT 第3局」）。 */
  reason: string;
  cls?: IronClass;
}

/** 給一個觀察者的公開歷史（到某個事件為止），回傳所有有判定的人；沒列出的人＝沒有判定。不能用私下資訊。 */
export type IronProvider = (obs: PlayerObservation) => readonly IronVerdict[];

/**
 * 預設的鐵邏輯模組：`ironRead` 開 `lean`（連坐讀、R-CHAIN、說不出誰是紅的隊內白記成偏紅，不當事實）與 `knownGood`（好人陣營的觀察者，自己一定是好人：
 * 內建資訊最優先）。和動作閘門同一份（`viewerOptions`）；呼叫端傳的是觀察者的視角（狀態機給的是忠臣視角的複本）。
 */
export const defaultIronProvider: IronProvider = (obs) =>
  verdictsFromIronRead(ironRead(obs, viewerOptions(obs)), obs.allPlayerIds);

/** undefined = 預設模組；null = 不接（暫代版）；其他 = 測試或量測換上的模組。 */
let provider: IronProvider | null | undefined;

/** 每換一次模組加一（狀態機的快取鍵用：換了模組，舊的格子不能再用）。 */
let generation = 0;

/** 換上（傳 null = 拿掉、undefined = 回到預設）鐵邏輯模組。 */
export function setIronProviderRB(p: IronProvider | null | undefined): void {
  if (p !== provider) generation++;
  provider = p;
}

export function ironProviderGenRB(): number {
  return generation;
}

export function ironProviderRB(): IronProvider | null {
  return provider === undefined ? defaultIronProvider : provider;
}

/** `IronRead.ts` 的 `ironRead()` 回傳值裡這裡用得到的部分（結構型別：不 import 模組，PR #413 合併前也能編譯）。 */
export interface IronReadLike {
  seats: Readonly<Record<string, { status: 'red' | 'blue' | 'open'; reasons: readonly { kind: 'read' | 'public' | 'cascade'; rule?: string; round?: number }[] }>>;
  violations: readonly { seat: string; rule: string; round: number; status: 'applied' | 'exposed' | 'disputed' | 'gate' | 'lean' | 'yield'; cascade: boolean }[];
}

/** 模組的讀法 → 五格（見檔頭）。每家最多一個換格的判定，另外可以有幾個 'fact'。 */
export function verdictsFromIronRead(r: IronReadLike, ids: readonly string[]): IronVerdict[] {
  const out: IronVerdict[] = [];
  for (const id of ids) {
    const st = r.seats[id];
    if (!st) continue;
    const mine = r.violations.filter((v) => v.seat === id);
    const applied = mine.filter((v) => v.status === 'applied');
    // 偏紅的讀法：連坐讀、R-CHAIN、說不出誰是紅的隊內白（開了 lean 時是 'lean'；沒開時是 'applied'，一樣放偏紅）
    const leans = mine.filter((v) => v.status === 'lean' || v.status === 'yield' || (v.status === 'applied' && (v.cascade || v.rule === 'R-CHAIN')));
    const txt = (v: { rule: string; round: number }, tag: string): string => `${tag} ${v.rule} 第${v.round}局`;
    const leanOut = (v: { rule: string; round: number; status: string; cascade: boolean }): IronVerdict => (v.status === 'yield'
      ? { id, state: 'leanRed', reason: txt(v, '讓位的直接讀'), cls: 'yield' }
      : v.rule === 'R-CHAIN' && !v.cascade
      ? { id, state: 'leanRed', reason: txt(v, 'R-CHAIN'), cls: 'chain' }
      : v.cascade ? { id, state: 'leanRed', reason: txt(v, '連坐讀'), cls: 'cascade' } : { id, state: 'leanRed', reason: txt(v, '隊內白'), cls: 'inner' });
    if (st.status === 'red') {
      const direct = applied.find((v) => !v.cascade && v.rule !== 'R-CHAIN');
      if (direct) out.push({ id, state: 'ironRed', reason: txt(direct, '直接讀'), cls: 'read' });
      else if (st.reasons.some((x) => x.kind === 'public')) out.push({ id, state: 'ironRed', reason: '公開推得', cls: 'public' });
      else if (leans.length > 0) out.push(leanOut(leans[leans.length - 1]));
      else out.push({ id, state: 'leanRed', reason: '連坐推得', cls: 'cascade' });
    } else if (st.status === 'blue') {
      // 公開推得的鐵藍（任務、湖、人數＋自己的內建資訊）蓋過偏紅的讀法
      if (st.reasons.some((x) => x.kind === 'public')) out.push({ id, state: 'ironBlue', reason: leans.length > 0 ? `公開推得（蓋過 ${leans.map((v) => v.rule).join('、')}）` : '公開推得', cls: 'public' });
      else out.push({ id, state: 'leanBlue', reason: '連坐推得', cls: 'cascade' });
    } else if (leans.length > 0) {
      out.push(leanOut(leans[leans.length - 1]));
    }
    for (const v of mine) {
      if (v.rule === 'V-OVER') out.push({ id, state: 'fact', reason: `認定的好人裡有紅（V-OVER 第${v.round}局）`, cls: 'over' });
    }
  }
  return out;
}
