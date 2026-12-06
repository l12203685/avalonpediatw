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
}

export type WikiCovTuningKeyWC = keyof WikiCovTuningWC;

export const WIKICOV_TUNING_KEYS_WC: readonly WikiCovTuningKeyWC[] = ['wcExposedWhiteWC', 'wcRbrR4WC'];

export const WIKICOV_DEFAULTS_WC: Readonly<WikiCovTuningWC> = Object.freeze({ wcExposedWhiteWC: 0, wcRbrR4WC: 0 });

export const WIKICOV_ENV_WC: Readonly<Record<WikiCovTuningKeyWC, string>> = Object.freeze({
  wcExposedWhiteWC: 'AVALON_TUNING_WC_EXPOSED_WHITE',
  wcRbrR4WC: 'AVALON_TUNING_WC_RBR_R4',
});

/** [下限, 上限, 整數, 不帶值時的值] */
const RANGE: Readonly<Record<WikiCovTuningKeyWC, [number, number, boolean, number]>> = {
  wcExposedWhiteWC: [0, 7, true, 3],
  wcRbrR4WC: [0, 2, true, 1],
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
