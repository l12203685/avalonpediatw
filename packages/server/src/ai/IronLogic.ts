/**
 * 鐵邏輯閘門的鎖（站長 2026-12-02，原話：「0>5 o 這種都是很基本的 鐵邏輯規則 不能犯的」）。
 *
 * 引擎的邏輯閘門（`LogicGates.ts`）和 A0／A1 同一級：正式的每一條路都一律開著，任何開關、AI騎士、真人桌的讀法、
 * 網站上即時調的第 2 層、環境變數都關不掉：
 *   - `teamDominanceGate`  湖鏈支配：藍方隊長不派、藍方 R3 起（非強制）不贊成「隊上有 A、A 宣告好人的 B（或沿著宣告好人的鏈）
 *                          不在隊上、隊上另一個人可能是唯一的紅」的隊（相信 A 就要帶 A 說是好人的人；不相信 A 就不要帶 A）；
 *   - `mustFailGate`       一定失敗：藍方隊長不派、藍方 R3 起（非強制）不贊成自己的確定層證明一定失敗的隊；一張失敗就決定的局，
 *                          隊上有自己湖過宣告紅的人也不贊成（P2）；指控自己是紅的人（S1-5）算確定的紅。
 *
 * 開關本身留著（`AgentTuning`），只給量測腳本和示範舊行為的測試在**明確傳入**時用；正式的預設（`getDefaultAgentTuning`，
 * 含環境變數）、真人桌的讀法（`humanProfile.tuningForOpponent`）、AI騎士 的開關（`arena/knights.knightTuningOverrides`、
 * `arena/profile.resolveProfileTuning`、`createKnightAgent`）都經過這裡。AI騎士 的殘差層／心情層另外用同一組閘門擋
 * （`arena/knightAgent.blueGateBreach`）。不變量 INV-LOCK、INV-KN-T、INV-KN-V（`invariants/catalog.ts`）在 CI 檢查。
 *
 * 2026-12-05（站長「從任意第三方去讀每個人的主觀視角，也必須成立」；`docs/ai/iron_logic_full.md`）：上面兩道閘門的兩個限制
 * ——「R3 起」與「隊上另一個人可能是唯一的紅」——對**公開可讀**的事實不再限制：`IronGate.ts` 在每一局（R1 起、強制局的藍方隊長也算）
 * 無條件擋「a > b o 派 a 不派 b」（R-CHAIN，只有 b 是隊長自己可以）、「a > b x 同派」（R-CERT）、派／贊成主觀視角的鐵紅
 * （R-RED／V-RED）與一定有紅的隊（R-CERT／V-CERT），兩個陣營都一樣（紅方只有已經鐵紅、刻意出手而且值得兩個例外）。
 * 「R3 起」只剩私人資訊（梅林看到的紅、派西的拇指）的部分，照站長 D3（R1–R2 正常票）。那一層沒有開關（INV-IR-LOCK）。
 */
import type { AgentTuning } from './AgentTuning';

/** 鎖住的開關（一律 true）。 */
export const IRON_LOGIC_GATE_KEYS = ['teamDominanceGate', 'mustFailGate'] as const;
export type IronLogicGateKey = (typeof IRON_LOGIC_GATE_KEYS)[number];

const IRON: ReadonlySet<string> = new Set(IRON_LOGIC_GATE_KEYS);

/** `key` 是不是鎖住的開關。 */
export function isIronLogicKey(key: string): key is IronLogicGateKey {
  return IRON.has(key);
}

/** 完整的參數：鎖住的開關改回開著（其他照舊；回傳新物件）。 */
export function lockIronLogic<T extends Partial<AgentTuning>>(tuning: T): T {
  const out = { ...tuning } as T & Record<string, unknown>;
  for (const k of IRON_LOGIC_GATE_KEYS) out[k] = true;
  return out;
}

/** 疊在上面的覆寫：拿掉鎖住的開關（不能用覆寫把閘門關掉；回傳新物件）。 */
export function stripIronLogic<T extends Partial<AgentTuning>>(overrides: T): T {
  const out = { ...overrides } as T & Record<string, unknown>;
  for (const k of IRON_LOGIC_GATE_KEYS) delete out[k];
  return out;
}

/** 這一份參數裡被關掉的鎖住開關（空 = 都開著）。 */
export function ironLogicOff(tuning: Readonly<Partial<AgentTuning>>): IronLogicGateKey[] {
  return IRON_LOGIC_GATE_KEYS.filter((k) => tuning[k] === false);
}
