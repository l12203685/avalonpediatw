/**
 * 模擬瓦 /公布 要看哪一位 AI騎士（站長 2026-11-27：「模擬局好像還不能選自建的AI騎士？」）。
 * `/公布 藿藿`、`/公布 ED`、`/公布 AI騎士_ED`（舊名字 `AI騎士_ED_01` 也認得）→ 名冊 id；大小寫、全半形不論。
 * 對法同補位機器人（arena/knights.ts resolveKnightRef；名冊同練習台、房間）。
 */
import { DEFAULT_KNIGHT_ID, resolveKnightRef } from '../../arena/knights';

/** 打的名字 → 名冊 id；空的 → 預設（百科）；不認得 → null。 */
export function resolveSimKnight(word: string | null | undefined): string | null {
  const w = (word ?? '').normalize('NFKC').replace(/[\u200b-\u200f\u2060-\u2064\ufeff]/g, '').trim();
  if (w === '' || w.toLowerCase() === 'ai騎士') return DEFAULT_KNIGHT_ID;
  return resolveKnightRef(w);
}
