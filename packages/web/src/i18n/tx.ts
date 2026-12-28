import { getLoadedTwToCnConverter } from './opencc';

/**
 * 介面文字：程式裡直接寫繁體，用 `tx` 包起來，照網站現在的語言顯示。
 *
 * - `tx('重新讀取')`、``tx`第 ${n} 局` ``。
 * - 簡體：自動轉換，不用另外寫。變數（玩家名字、玩家打的字）照原樣，不轉。
 * - 英文：寫在 `locales/en/text/*.json`，用中文原句當 key，變數依序是 {0}、{1}……
 *   單複數寫 `{0} {0|game|games}`。沒寫的話 `tests/translated-text.test.mjs` 會擋下來。
 * - 句子中間有元件（連結、粗體）用 `hooks/txNode.ts`。
 * - 要在畫的時候才呼叫：檔案最外層的常數寫成 `get label() { return tx('…'); }` 或函式，不然會停在載入當時的語言。
 * - 給程式比對、存檔、送出去的中文不要包，前面加註解 `不翻：原因`。
 */
export type TxParam = string | number | null | undefined;
export type TxLocale = 'zh-TW' | 'zh-CN' | 'en';

let locale: TxLocale = 'zh-TW';
const enText = new Map<string, string>();
const cnText = new Map<string, string>();
/** 英文介面組出來的句子（最近的），給 isTxText 用。 */
const enShown = new Set<string>();
const keys = new WeakMap<TemplateStringsArray, string>();

export const txLocale = (): TxLocale => locale;
export function setTxLocale(next: TxLocale): void { locale = next; }
export function addEnText(texts: Record<string, string>): void {
  for (const [zh, en] of Object.entries(texts)) enText.set(zh, en);
  enValueSet = null;
}

function toCn(text: string): string {
  const convert = getLoadedTwToCnConverter();
  if (!convert) return text; // 轉換表還在下載：先顯示原字，載好會整個重畫
  let out = cnText.get(text);
  if (out === undefined) {
    out = convert(text);
    cnText.set(text, out);
  }
  return out;
}

let enValueSet: Set<string> | null = null;
const enValues = (): Set<string> => (enValueSet ??= new Set(enText.values()));

/** 一句中文 → 現在語言的那一句（變數還是 {0}、{1}）。英文漏寫時顯示中文。 */
export function txSentence(text: string): string {
  if (locale === 'en') return enText.get(text) ?? text;
  return locale === 'zh-CN' ? toCn(text) : text;
}

/** 樣板字串 → 字典的 key：``第 ${n} 局`` 是「第 {0} 局」。 */
export function txKey(strings: TemplateStringsArray): string {
  let key = keys.get(strings);
  if (key === undefined) {
    key = strings.reduce((all, part, i) => `${all}{${i - 1}}${part}`);
    keys.set(strings, key);
  }
  return key;
}

export const TX_SLOT = /\{(\d+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g;

export function tx(text: string): string;
export function tx(strings: TemplateStringsArray, ...params: TxParam[]): string;
export function tx(text: string | TemplateStringsArray, ...params: TxParam[]): string {
  if (typeof text === 'string') return txSentence(text);
  const out = txSentence(txKey(text)).replace(TX_SLOT, (_, i: string, one?: string, many?: string) => {
    const value = params[Number(i)];
    if (one !== undefined) return Number(value) === 1 ? one : many ?? '';
    return String(value ?? '');
  });
  if (locale === 'en') {
    if (enShown.size >= 2000) enShown.clear();
    enShown.add(out);
  }
  return out;
}

/** 這句英文是不是網站自己寫的（tx 給的），不是瀏覽器或程式庫的原始例外。 */
export const isTxText = (text: string): boolean => enShown.has(text) || enValues().has(text);

const EN_MARK = { '：': ': ', '（': ' (', '）': ')', '、': ', ', '，': ', ', '；': '; ', '｜': ' | ' } as const;
/** 接在兩段翻好的字中間的標點：中文全形、英文半形。整句話請直接用 `tx`。 */
export const punct = (mark: keyof typeof EN_MARK): string => (locale === 'en' ? EN_MARK[mark] : mark);
