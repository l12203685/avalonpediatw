/**
 * 共識層（`ConsensusLayer.ts`）的開關與參數。放在自己的檔案裡，`AgentTuning.ts` 只用幾行把它們接進去（`extends`、展開預設、解析、描述），
 * 方便和同時在改 `AgentTuning.ts` 的其他工作合併。這個檔不 import 任何東西（`AgentTuning.ts` 會 import 它）。
 *
 * `consensusLayerRB`（位元，0 = 關；關著時對局逐一相同；`DEFAULT_AGENT_TUNING` 預設 7 = 藍方三個位元，見 `CONSENSUS_ON_RB`）：整個共識層（五格狀態機＋五格決策鐵規則，`SpectrumMachine.ts`、`ConsensusTeam.ts`）
 *   對哪些角色開：1 = 忠臣；2 = 派西維爾（多看雙拇指）；4 = 梅林（梅林學忠臣：用公開視角的格子）；8 = 紅方隊長與刺客（讀藍方的格子）。
 *   五格決策是鐵規則，不是可調參數；開關只控制開或關。
 * 其他鍵（α、κ、δ、μ、B、θ）只給連續版的比較用（`ConsensusLayer.ts` 的 `consensusTerms`／`sourceStates`、`scripts/consensusStudy.ts`
 *   的 fit／accuracy）；五格決策不讀它們（見 `docs/ai/consensus_layer.md` §6）。
 */
export interface ConsensusTuningRB {
  /** 共識層的開關（位元 1 忠臣、2 派西、4 梅林、8 紅方；0 = 關）。 */
  consensusLayerRB: number;
  /** α：每一單位「像能力者的程度」（0–1）加在「他是紅」的對數勝算上（雙姆指以外的能力者都是紅方）。 */
  consensusAbilityRB: number;
  /** κ：每一單位「被前面的隊長派進隊」（尊重、打折之後）從「他是紅」的對數勝算扣掉多少。 */
  consensusRespectRB: number;
  /** δ：同一個人第 n 次被派進隊只算 δ^(n−1)（扣掉資訊瀑布的重複計算；1 = 不扣）。 */
  consensusCascadeRB: number;
  /** μ：新隊的分數（log 乾淨機率）要比引擎原本的隊高出多少才換（nats）。 */
  consensusMarginRB: number;
  /** B：梅林的隊在忠臣共識下最多比忠臣最想派的隊少多少 log 乾淨機率（nats；超過 = 忠臣做不到 = 放能力）。 */
  consensusMerlinSlackRB: number;
  /** θ：派西認定某根拇指是梅林的門檻（自己的看法：那一根是好人的機率）。 */
  consensusThumbRB: number;
}

export type ConsensusTuningKeyRB = keyof ConsensusTuningRB;

export const CONSENSUS_TUNING_KEYS_RB: readonly ConsensusTuningKeyRB[] = [
  'consensusLayerRB',
  'consensusAbilityRB',
  'consensusRespectRB',
  'consensusCascadeRB',
  'consensusMarginRB',
  'consensusMerlinSlackRB',
  'consensusThumbRB',
];

/** 關著的值（`LEGACY_AGENT_TUNING` 用）：開關關、權重是真人局前半擬合的值（`scripts/consensusStudy.ts --part fit`；`docs/ai/consensus_layer.md`）。 */
export const CONSENSUS_DEFAULTS_RB: Readonly<ConsensusTuningRB> = Object.freeze({
  consensusLayerRB: 0,
  consensusAbilityRB: 1,
  consensusRespectRB: 0.3,
  consensusCascadeRB: 0.5,
  consensusMarginRB: 0.1,
  consensusMerlinSlackRB: 1,
  consensusThumbRB: 0.8,
});

/**
 * `DEFAULT_AGENT_TUNING` 用的值：藍方三個位元預設開（1 忠臣 | 2 派西 | 4 梅林 = 7）。站長 12/05 裁定（轉述）：站長提的開關即使勝率沒升也預設開，
 * 因為其他因素可能還沒調好。紅方位元 8（照公開格子刺殺）是我們自己加的，不是站長提的，維持關。
 */
export const CONSENSUS_ON_RB: Readonly<ConsensusTuningRB> = Object.freeze({ ...CONSENSUS_DEFAULTS_RB, consensusLayerRB: 7 });

export const CONSENSUS_ENV_RB: Readonly<Record<ConsensusTuningKeyRB, string>> = Object.freeze({
  consensusLayerRB: 'AVALON_TUNING_CONSENSUS_LAYER_RB',
  consensusAbilityRB: 'AVALON_TUNING_CONSENSUS_ABILITY_RB',
  consensusRespectRB: 'AVALON_TUNING_CONSENSUS_RESPECT_RB',
  consensusCascadeRB: 'AVALON_TUNING_CONSENSUS_CASCADE_RB',
  consensusMarginRB: 'AVALON_TUNING_CONSENSUS_MARGIN_RB',
  consensusMerlinSlackRB: 'AVALON_TUNING_CONSENSUS_MERLIN_SLACK_RB',
  consensusThumbRB: 'AVALON_TUNING_CONSENSUS_THUMB_RB',
});

const RANGE: Readonly<Record<ConsensusTuningKeyRB, [number, number, boolean]>> = {
  consensusLayerRB: [0, 15, true],
  consensusAbilityRB: [-5, 10, false],
  consensusRespectRB: [-5, 10, false],
  consensusCascadeRB: [0, 1, false],
  consensusMarginRB: [0, 10, false],
  consensusMerlinSlackRB: [0, 20, false],
  consensusThumbRB: [0.5, 1, false],
};

export function isConsensusKeyRB(name: string): name is ConsensusTuningKeyRB {
  return (CONSENSUS_TUNING_KEYS_RB as readonly string[]).includes(name);
}

/** `parseTuningFlag` 的一段：不是共識層的鍵 → null。不帶值的 `consensusLayerRB` = 15（全開）。 */
export function parseConsensusFlagRB(name: string, raw: string | undefined): Partial<ConsensusTuningRB> | null {
  if (!isConsensusKeyRB(name)) return null;
  const [lo, hi, int] = RANGE[name];
  const value = raw === undefined ? (name === 'consensusLayerRB' ? 15 : CONSENSUS_DEFAULTS_RB[name]) : Number.parseFloat(raw);
  if (!Number.isFinite(value) || value < lo || value > hi || (int && !Number.isInteger(value))) {
    throw new Error(`${name} needs ${int ? 'an integer' : 'a number'} in [${lo}, ${hi}], got "${raw}"`);
  }
  return { [name]: value } as Partial<ConsensusTuningRB>;
}

/** `describeAgentTuning` 的一段：開關照數值印；權重只在開關開著、又和預設不同時印。 */
export function describeConsensusRB(t: Readonly<ConsensusTuningRB>, key: ConsensusTuningKeyRB): string[] {
  if (key === 'consensusLayerRB') return t.consensusLayerRB ? [`consensusLayerRB=${t.consensusLayerRB}`] : [];
  if (!t.consensusLayerRB || t[key] === CONSENSUS_DEFAULTS_RB[key]) return [];
  return [`${key}=${t[key]}`];
}
