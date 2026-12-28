/**
 * AI騎士 在網站上怎麼寫（站長 2026-11-30：「…那三小」——不取風格稱號）：名字 `AI騎士_{玩家ID}`（百科AI 本身 `AI騎士_百科`）
 * ＋學習樣本數＋一句量出來的白話說明。純函式（services/knights.ts 轉出去；伺服器的測試也直接測這裡）。
 */

import { tx } from '../i18n/tx';

export interface KnightTextInput {
  name: string;
  samples?: { games: number; seats: number };
}

/**
 * 拿掉舊說明裡的風格稱號「風格「X」：」（站長 2026-11-30：那些稱號是我們自己編的，不顯示）。
 * 新的名冊已經沒有；舊版伺服器、還沒重跑的排行榜可能還有，所以顯示前都過一次。
 */
export function stripStyleTitle(text: string): string {
  return text.replace(/風格「[^」]*」[：:]\s*/g, '');
}

/**
 * 一句話的說明（房間選單用）：官方 AI騎士 的說明是「依一位玩家…擬合的打法。藍方投票比其他 AI騎士鬆。和百科AI 不同的地方：…」，
 * 取第二句（量出來的方向）；社群騎士、百科取第一句。
 */
export function knightBlurb(style: string): string {
  const sentences = stripStyleTitle(style).split('。').map((s) => s.trim()).filter(Boolean);
  if (sentences.length === 0) return style.trim();
  if (sentences.length > 1 && sentences[0].includes('擬合') && !sentences[1].startsWith('和百科AI 不同的地方')) return sentences[1];
  return sentences[0];
}

/** 選單一個選項的文字：`AI騎士_ED（學習樣本 299 場）`；百科、沒有樣本數的只有名字。 */
export function knightOptionLabel(k: KnightTextInput): string {
  const n = k.samples && k.samples.games > 0 ? k.samples.games : 0;
  return n > 0 ? tx`${k.name}（學習樣本 ${n} 場）` : k.name;
}
