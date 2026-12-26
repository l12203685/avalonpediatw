import { useTranslation } from 'react-i18next';
import { normalizeLocale } from '../i18n';
import { getLoadedTwToCnConverter, type TextConverter } from '../i18n/opencc';

const same: TextConverter = (text) => text;

/** 簡體頁把站上寫死的繁體字轉成簡體；繁體、英文照原字。同一句只轉一次。 */
const converted = new Map<string, string>();
function toCn(text: string): string {
  const convert = getLoadedTwToCnConverter();
  if (!convert) return text;
  const known = converted.get(text);
  if (known !== undefined) return known;
  const out = convert(text);
  converted.set(text, out);
  return out;
}

/**
 * 給還沒進 i18n 字典的畫面用（百科的文章、觀念卡、心智圖）：`const zh = useZhText()`、`zh('觀念卡')`。
 * 切到簡體時 i18n 會先載好轉換表才換語言（i18n/index.ts changeLocale），所以換過去就轉得到。
 */
export function useZhText(): TextConverter {
  const { i18n } = useTranslation();
  const isCn = normalizeLocale(i18n.resolvedLanguage ?? i18n.language) === 'zh-CN';
  return isCn ? toCn : same;
}
