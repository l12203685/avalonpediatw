/**
 * 百科全文覆蓋（`docs/ai/wiki_full_coverage.md`）實作批次的開關。放在自己的檔案裡，`AgentTuning.ts` 只用幾行接進去（展開預設、
 * 鍵清單、環境變數、解析、描述），方便和同時在改 `AgentTuning.ts` 的其他工作合併。型別用模組擴充接到 `AgentTuning` 介面上，
 * 不改介面那一行。這個檔不在執行期 import 任何東西。
 *
 * 全部預設關（0）；關著時對局逐一相同。每個開關的規則編號對照 `docs/ai/wiki_coverage/rules.tsv`。
 */

export interface WikiCovTuningWC {
  /**
   * 缺口 3（W106-12、W177-8、W177-13、W38-4、W72-3；站長 11/05「表壞就一直表壞」）：已經曝光的紅方無限開白——
   * 不是強制局、不在乎在不在隊上，一律贊成，讓隊友的隊只差一顆白、也讓藍方分不出他的隊友是誰。位元，0 = 關：
   * 1 = 公開紀錄（任務結果＋湖中宣告，不含任何私有資訊）已經確定他是紅；2 = 有人湖他宣告「壞」；
   * 4 = 藍方聽牌（兩藍）而且隊上沒有他看得到的隊友時也開（不開這一位時照原本投——衝到全好的隊等於送藍方第三局）。
   */
  wcExposedWhiteWC: number;
  /**
   * 缺口 2（W207-4）：紅藍紅（第 1 局失敗、第 2 局成功、第 3 局失敗）進第 4 局時，藍方隊長不照派第 2 局開藍的隊：
   * 第 2 局如果真的全好，第 3 局通常會照派而開藍，走到紅藍紅代表第 2 局的隊多半藏著紅。
   * 值 = 換掉的人數上限（1 或 2）；0 = 關。
   */
  wcRbrR4WC: number;
  /**
   * 缺口 4（W21-10、W206-15）：相認紅當隊長、隊上帶了看得到的隊友時，不帶下一局的尾家（這一任往後數 5 家；1-5 就是 0 家）：
   * 隊伍失敗的話，那個尾家（好人）下一局通常不會再派這隊的其他人，兩個紅都被排除。換成隊外公開視角最像好人的人。
   * 位元：1 = 強制局（第 5 次提議）；2 = 第 1–4 次提議；0 = 關。
   */
  wcNoNextTailWC: number;
  /**
   * 缺口 5（W156-4、W32-3、W21〈任務為主〉）：奧伯倫確認任務裡有相認紅（隊上確定是紅的其他人數 ≥ 要的失敗張數）才藏、出成功；
   * 不確定就照原本出失敗。兩邊有人兩勝時照舊一定出失敗（A1 不動）。位元：1 = 自己的確定性；2 = 也算被湖宣告「壞」的人；0 = 關。
   */
  wcOberonHideWC: number;
  /**
   * 缺口 7（W147-6、W147-27）：忠臣、派西持湖，紅方已兩勝（0:2、1:2）或最後一湖（2:2）時，下一局的尾家（第 5 次提議的隊長）
   * 在自己的後驗裡是紅的比例 ≥ 這個值、又還沒確定是紅 → 湖他（定尾派）。0 = 關。
   */
  wcTailLakeWC: number;
  /**
   * 缺口 6（W206-22）：忠臣、派西要開外白洗尾時先看雙尾派：這隊過了的下一局尾家（這一任往後數 5 家）比不洗時的下一局尾家
   * （當局尾家往後數 5 家）在自己的後驗裡是紅的比例高出 ≥ 這個值 → 不開外白、照正常票投黑。0 = 關。
   */
  wcDoubleTailWC: number;
  /**
   * 缺口 9（W12-21、W12-15）：刺客讀資訊的源頭與跟隨：原本的目標只照派過別人的正確資訊（跟隨）、從來不是源頭 → 改刺當過最多次源頭的人。
   * 1 = 開；0 = 關。
   */
  wcSourceReadWC: number;
}

export type WikiCovTuningKeyWC = keyof WikiCovTuningWC;

export const WIKICOV_TUNING_KEYS_WC: readonly WikiCovTuningKeyWC[] = ['wcExposedWhiteWC', 'wcRbrR4WC', 'wcNoNextTailWC', 'wcOberonHideWC', 'wcTailLakeWC', 'wcDoubleTailWC', 'wcSourceReadWC'];

export const WIKICOV_DEFAULTS_WC: Readonly<WikiCovTuningWC> = Object.freeze({ wcExposedWhiteWC: 0, wcRbrR4WC: 0, wcNoNextTailWC: 0, wcOberonHideWC: 0, wcTailLakeWC: 0, wcDoubleTailWC: 0, wcSourceReadWC: 0 });

export const WIKICOV_ENV_WC: Readonly<Record<WikiCovTuningKeyWC, string>> = Object.freeze({
  wcExposedWhiteWC: 'AVALON_TUNING_WC_EXPOSED_WHITE',
  wcRbrR4WC: 'AVALON_TUNING_WC_RBR_R4',
  wcNoNextTailWC: 'AVALON_TUNING_WC_NO_NEXT_TAIL',
  wcOberonHideWC: 'AVALON_TUNING_WC_OBERON_HIDE',
  wcTailLakeWC: 'AVALON_TUNING_WC_TAIL_LAKE',
  wcDoubleTailWC: 'AVALON_TUNING_WC_DOUBLE_TAIL',
  wcSourceReadWC: 'AVALON_TUNING_WC_SOURCE_READ',
});

/** [下限, 上限, 整數, 不帶值時的值] */
const RANGE: Readonly<Record<WikiCovTuningKeyWC, [number, number, boolean, number]>> = {
  wcExposedWhiteWC: [0, 7, true, 3],
  wcRbrR4WC: [0, 2, true, 1],
  wcNoNextTailWC: [0, 3, true, 1],
  wcOberonHideWC: [0, 3, true, 1],
  wcTailLakeWC: [0, 0.95, false, 0.3],
  wcDoubleTailWC: [0, 1, false, 0.15],
  wcSourceReadWC: [0, 1, true, 1],
};

export function isWikiCovKeyWC(name: string): name is WikiCovTuningKeyWC {
  return (WIKICOV_TUNING_KEYS_WC as readonly string[]).includes(name);
}

/** `parseTuningFlag` 的一段：不是本檔的鍵 → null。 */
export function parseWikiCovFlagWC(name: string, raw: string | undefined): Partial<WikiCovTuningWC> | null {
  if (!isWikiCovKeyWC(name)) return null;
  const [lo, hi, int, bare] = RANGE[name];
  const value = raw === undefined ? bare : Number.parseFloat(raw);
  if (!Number.isFinite(value) || value < lo || value > hi || (int && !Number.isInteger(value))) {
    throw new Error(`${name} needs ${int ? 'an integer' : 'a number'} in [${lo}, ${hi}], got "${raw}"`);
  }
  return { [name]: value } as Partial<WikiCovTuningWC>;
}

/** `describeAgentTuning` 的一段：和預設不同才印。 */
export function describeWikiCovWC(t: Readonly<WikiCovTuningWC>, key: WikiCovTuningKeyWC): string[] {
  return t[key] === WIKICOV_DEFAULTS_WC[key] ? [] : [`${key}=${t[key]}`];
}

declare module '../AgentTuning' {
  // eslint-disable-next-line @typescript-eslint/no-empty-interface
  interface AgentTuning extends WikiCovTuningWC {}
}
