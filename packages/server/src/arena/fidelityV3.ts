/**
 * AI騎士 像不像（v3）：抽出來的決策點格式（`scripts/knights/fidelityExtract.ts` 寫、`fidelityFit.ts`／`fidelityDaily.ts` 讀）。
 *
 * 座位一律 1..n（幾家）；特徵欄位照 `imitation.ts`（v2 的欄是前綴）。
 */

/** 一個座位（一位玩家坐過的一局的一個位置）。 */
export interface Job3 {
  g: string;
  s: number;
  /** 入選清單裡的位置 */
  p: number;
  date: string;
  /** 資料庫裡的順序（同一天的先後） */
  ord: number;
  /** 0 = 擬合（較舊的局）、1 = 測試（較新的局）；同一局所有座位一樣。 */
  time: 0 | 1;
  /** 依局號分 5 份（0..4）；同一局所有座位一樣。 */
  fold: number;
}

export interface Meta3 {
  t: 'M';
  j: number;
  role: string;
  thumbs: number[];
  merlin: number;
  morgana: number;
  killed: number;
  winner: string;
}

/** rf = 這一局之前紅方贏的局數；bw = 藍方贏的局數。 */
interface Base3 { j: number; r: number; rf: number; bw: number }

/** 派隊。S = n × SEAT3；pp／lm／ml = 上一次提議／上一次出任務的隊／我上一次派的隊；pf／ps = 成對 [a, b, 次數]（座位索引 0..n-1）；
 * bm = 藍方硬規則會擋下的候選隊（`combosOf(n, sz)` 的索引；只有藍方座位有）。 */
export interface TeamRec3 extends Base3 {
  t: 'T'; p: number; a: number; h: number[]; d: number[]; k: number[]; S: number[][]; sz: number;
  pp: number[]; lm: number[]; ml: number[]; pf: number[][]; ps: number[][]; bm?: number[];
}
/** 投票（1 = 贊成）；vb = 藍方、引擎反對時，贊成會被硬規則擋下。 */
export interface VoteRec3 extends Base3 { t: 'V'; p: number; a: number; h: 0 | 1; d: 0 | 1; k: 0 | 1; x: number[]; on: 0 | 1; ld: 0 | 1; tr: 0 | 1; to: 0 | 1; team: number[]; vb: 0 | 1 }
/** 紅方任務牌（1 = 失敗）；qf = 照引擎的局面（硬規則）。 */
export interface QuestRec3 extends Base3 { t: 'Q'; h: 0 | 1; d: 0 | 1; k: 0 | 1; x: number[]; seen: number; sz: number; qf: 0 | 1 }
export interface LakeRec3 extends Base3 { t: 'L'; h: number; d: number; k: number; c: number[]; X: number[][]; hc: 0 | 1 }
export interface ClaimRec3 extends Base3 { t: 'C'; h: 0 | 1; d: number; k: number; x: number[]; te: 0 | 1; ally: 0 | 1; tg: number }
export interface AssassinRec3 extends Base3 { t: 'A'; h: number; d: number; k: number; c: number[]; X: number[][]; m: number }

export type Rec3 = TeamRec3 | VoteRec3 | QuestRec3 | LakeRec3 | ClaimRec3 | AssassinRec3;
