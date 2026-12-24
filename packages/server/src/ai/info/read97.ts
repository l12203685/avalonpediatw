/**
 * 第 97 回合 `entropyCore97` 位元 1（讀）：信念用的校準值（真人局樣本外的對數損失挑的，`scripts/infoCore97.ts --part read`、
 * `docs/ai/gap/r97/read.md`）。這個檔沒有任何 import（`belief/BayesBelief.ts` 會讀它）。已經開著的值不動。
 *   biteRead96     真人表的鐵咬（含 3＋1 續派；隊長在不在失敗的隊上）——意外程度／概似比（理論 a）。
 *   （照派只算一次改由 `evidenceOnce` 位元 1 做，每種桌都開。）
 *   neiHeiRead95   內黑多讀。
 */
export const READ97 = { biteRead96: 0.5, neiHeiRead95: 0 } as const;

interface ReadKnobs { entropyCore97?: number; biteRead96?: number; neiHeiRead95?: number }

/** 位元 1 開著時，把校準過的讀法疊到這一份設定。 */
export function readTuning97<T extends ReadKnobs>(t: T): T {
  if ((Math.floor(t.entropyCore97 ?? 0) & 1) === 0) return t;
  return {
    ...t,
    biteRead96: (t.biteRead96 ?? 0) > 0 ? t.biteRead96 : READ97.biteRead96,
    neiHeiRead95: (t.neiHeiRead95 ?? 0) > 0 ? t.neiHeiRead95 : READ97.neiHeiRead95,
  };
}
