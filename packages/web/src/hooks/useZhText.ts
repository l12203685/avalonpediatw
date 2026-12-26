import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeLocale } from '../i18n';
import { getLoadedTwToCnConverter, isTwToCnLoaded, loadTwToCnConverter, type TextConverter } from '../i18n/opencc';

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
 * 上次選簡體的人重新打開網站時，語言一開始就是簡體、轉換表還在下載：先顯示原字，載好換一個函式，
 * 讓用它算出來的東西（搜尋、心智圖）跟著重算。
 */
export function useZhText(): TextConverter {
  const { i18n } = useTranslation();
  const isCn = normalizeLocale(i18n.resolvedLanguage ?? i18n.language) === 'zh-CN';
  const [, setLoaded] = useState(isTwToCnLoaded);
  useEffect(() => {
    if (!isCn || isTwToCnLoaded()) return;
    let alive = true;
    loadTwToCnConverter().then(() => { if (alive) setLoaded(true); }, () => undefined); // 下載失敗：照原字顯示
    return (): void => { alive = false; };
  }, [isCn]);
  return isCn && isTwToCnLoaded() ? toCn : same;
}
