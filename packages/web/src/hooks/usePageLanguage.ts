import { useEffect } from 'react';
import { txLocale } from '../i18n/tx';
import { useTx } from './useTx';

const HTML_LANG = { 'zh-TW': 'zh-Hant', 'zh-CN': 'zh-Hans', en: 'en' } as const;

/** 瀏覽器分頁的標題、頁面宣告的語言跟著介面語言（分享連結的預覽仍是 index.html 的繁體）。 */
export function usePageLanguage(): void {
  const tx = useTx();
  useEffect(() => {
    document.title = tx('阿瓦隆百科 Avalon Pedia TW — 規則 / 角色 / 攻略 / 直播');
    document.documentElement.lang = HTML_LANG[txLocale()];
  }, [tx]);
}
