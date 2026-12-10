/**
 * AI騎士「個性化發言」（站長 2026-12-09：自己的騎士可以設定入場打招呼、任務成功／失敗、贏了／輸了的話）。
 *
 * 這個檔只有純函式：時機清單、每句的檢查、挑一句。對局裡什麼時候發言在 `arena/knightLineTalk.ts`。
 *
 * 不洩漏角色的規則（這裡定的，寫在這裡讓之後的人知道為什麼）：
 *   1. 時機只有「公開事實」會觸發：開局（大家都看得到）、自己在任務隊上而且任務結果出來（隊伍和結果都是公開的）、
 *      整局結束（身分已經全部公開）。**沒有**「刺殺成功」「刺殺失敗」「驗到好人／壞人」「投了失敗票」這類只有某個陣營才
 *      知道、或會透露陣營的時機；也不挑「自己的陣營」：任務結果只看成功或失敗，同一句話不分好人壞人都一樣說，
 *      所以聽的人分不出這位騎士是哪一邊。
 *   2. 整局的「贏了／輸了」只在遊戲真的結束（`ended`）以後才說：藍方三次任務成功之後還要刺殺，那時局還沒結束，
 *      不能說「贏了」（會透露刺殺前的立場）。
 *   3. 每一句的文字都擋掉角色名、陣營詞、刺殺、座位號（「3家」）、網址、聯絡方式與站內已有的罵人字詞，
 *      玩家就算想在台詞裡暗示身分也寫不進去。
 */

import { classifyChatMood } from '../arena/chatMood';

export const LINE_SLOTS = ['greet', 'questSuccess', 'questFail', 'win', 'lose'] as const;
export type LineSlot = typeof LINE_SLOTS[number];

export const LINE_SLOT_LABELS: Record<LineSlot, string> = {
  greet: '入場打招呼',
  questSuccess: '我在隊上、任務成功',
  questFail: '我在隊上、任務失敗',
  win: '整局結束、我這邊贏了',
  lose: '整局結束、我這邊輸了',
};

export const LINES_PER_SLOT_MAX = 3;
export const LINE_MAX_CHARS = 40;

export type KnightLines = Partial<Record<LineSlot, string[]>>;

// eslint-disable-next-line no-control-regex
const INVISIBLE_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/;
const URL_RE = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|io|tw|cc|me|gg|ly|app|xyz|info)\b)/i;
const EMAIL_RE = /[a-z0-9._%+-]+\s*(@|at)\s*[a-z0-9.-]+\.[a-z]{2,}/i;
const AT_RE = /[@＠]/;
/** 連續 6 個以上的數字（電話、帳號）；中間夾空白、橫線也算。 */
const LONG_DIGITS_RE = /(?:\d[\s-]*){6,}/;
const CONTACT_RE = /(line\s*id|line@|加\s*line|加我|私訊|私我|\bid\s*[:：]|\big\b|instagram|telegram|\btg\b|discord|\bdc\b|微信|wechat|whatsapp|臉書|facebook|\bfb\b|ｌｉｎｅ|賴我|加賴)/i;
/** 角色名、陣營詞、刺殺、座位號：會讓人猜到這位騎士是哪個角色／哪個陣營。 */
const ROLE_LEAK_RE = /(梅林|派西維爾|派西|莫甘娜|莫德雷德|奧伯倫|刺客|刺殺|爪牙|忠臣|紅方|藍方|紅隊|藍隊|壞人|好人|邪惡|正義|湖中女神|湖女|驗.{0,2}人|查驗|merlin|percival|morgana|mordred|oberon|assassin|\d\s*家|[一二三四五六七八九十]\s*家)/i;

export interface LineCheck {
  ok: boolean;
  text: string;
  error?: string;
}

/** 檢查單一句台詞。回傳整理過的文字（去頭尾空白、全形空白換半形）。 */
export function checkKnightLine(raw: unknown, slotLabel = '台詞'): LineCheck {
  if (typeof raw !== 'string') return { ok: false, text: '', error: `${slotLabel}要是文字` };
  // 存的是玩家寫的原樣（只整理空白；全形標點、「…」不改成半形）；檢查用 NFKC 的版本（全形網址、數字也擋得到）。
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return { ok: true, text: '' };
  const len = [...text].length;
  if (len > LINE_MAX_CHARS) return { ok: false, text, error: `${slotLabel}最多 ${LINE_MAX_CHARS} 個字（現在 ${len} 個字）` };
  if (INVISIBLE_RE.test(text)) return { ok: false, text, error: `${slotLabel}不能包含控制或不可見字元` };
  const flat = text.normalize('NFKC');
  if (flat !== text) {
    // 全形的網址、數字、@ 也要擋：用展開後的版本再檢查一遍。
    const again = checkKnightLine(flat, slotLabel);
    if (!again.ok) return { ok: false, text, error: again.error };
  }
  if (URL_RE.test(text)) return { ok: false, text, error: `${slotLabel}不能放網址` };
  if (EMAIL_RE.test(text) || AT_RE.test(text)) return { ok: false, text, error: `${slotLabel}不能放信箱或 @` };
  if (LONG_DIGITS_RE.test(text) || CONTACT_RE.test(text)) return { ok: false, text, error: `${slotLabel}不能放聯絡方式（電話、帳號、請人加好友）` };
  if (ROLE_LEAK_RE.test(text)) return { ok: false, text, error: `${slotLabel}不能提到角色、陣營、刺殺或座位號（會洩漏身分）` };
  if (classifyChatMood(text)?.scold) return { ok: false, text, error: `${slotLabel}有不雅或罵人的字詞，請換個說法` };
  return { ok: true, text };
}

export interface LinesValidation {
  ok: boolean;
  errors: string[];
  lines: KnightLines;
}

/** 檢查整份台詞。不認得的時機會被拒絕；空字串略過；同一時機重複的句子只留一句。 */
export function validateKnightLines(raw: unknown): LinesValidation {
  const errors: string[] = [];
  const lines: KnightLines = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: ['台詞要是物件'], lines };
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!(LINE_SLOTS as readonly string[]).includes(key)) errors.push(`不認得的時機「${key}」`);
  }
  for (const slot of LINE_SLOTS) {
    const value = obj[slot];
    if (value === undefined || value === null) continue;
    const label = LINE_SLOT_LABELS[slot];
    if (!Array.isArray(value)) { errors.push(`「${label}」要是一串句子`); continue; }
    if (value.length > 10) { errors.push(`「${label}」最多 ${LINES_PER_SLOT_MAX} 句`); continue; }
    const kept: string[] = [];
    for (const item of value) {
      const checked = checkKnightLine(item, `「${label}」的句子`);
      if (!checked.ok) { errors.push(checked.error ?? `「${label}」有一句不能用`); continue; }
      if (checked.text && !kept.includes(checked.text)) kept.push(checked.text);
    }
    if (kept.length > LINES_PER_SLOT_MAX) { errors.push(`「${label}」最多 ${LINES_PER_SLOT_MAX} 句（現在 ${kept.length} 句）`); continue; }
    if (kept.length > 0) lines[slot] = kept;
  }
  return { ok: errors.length === 0, errors, lines: errors.length === 0 ? lines : {} };
}

/** 讀檔案裡存的台詞：壞的句子丟掉、超出上限的截掉（不丟錯）。 */
export function normalizeKnightLines(raw: unknown): KnightLines | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const out: KnightLines = {};
  const obj = raw as Record<string, unknown>;
  for (const slot of LINE_SLOTS) {
    const value = obj[slot];
    if (!Array.isArray(value)) continue;
    const kept: string[] = [];
    for (const item of value) {
      const checked = checkKnightLine(item);
      if (checked.ok && checked.text && !kept.includes(checked.text)) kept.push(checked.text);
      if (kept.length >= LINES_PER_SLOT_MAX) break;
    }
    if (kept.length > 0) out[slot] = kept;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 從某個時機的句子裡隨機挑一句；沒寫（或空的）→ null。`rng` 回 [0,1)，測試可注入。 */
export function pickKnightLine(lines: KnightLines | null | undefined, slot: LineSlot, rng: () => number = Math.random): string | null {
  const list = lines?.[slot];
  if (!list || list.length === 0) return null;
  const i = Math.min(list.length - 1, Math.floor(rng() * list.length));
  return list[i] ?? null;
}
