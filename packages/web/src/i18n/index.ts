import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

import zhTWCommon from './locales/zh-TW/common.json';
import zhTWGame from './locales/zh-TW/game.json';
import zhTWProfile from './locales/zh-TW/profile.json';
import { addEnText, setTxLocale } from './tx';
import { convertResourceTree, createRetryableLoader, getLoadedTwToCnConverter, loadTwToCnConverter } from './opencc';

export const LOCALE_STORAGE_KEY = 'avalonpediatw-locale';
export const SUPPORTED_LOCALES = ['zh-TW', 'zh-CN', 'en'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'zh-TW';

const zhTWBundles = {
  common: zhTWCommon,
  game: zhTWGame,
  profile: zhTWProfile,
} as const;

const resources = {
  'zh-TW': zhTWBundles,
} as const;

/** 英文的三大份文字：看英文的人才載入（多數人看中文）。每一頁自己的英文照舊跟著那一頁。 */
export const loadEnBundles = createRetryableLoader(async (): Promise<void> => {
  const [common, game, profile] = await Promise.all([
    import('./locales/en/common.json'),
    import('./locales/en/game.json'),
    import('./locales/en/profile.json'),
  ]);
  for (const [ns, bundle] of Object.entries({ common, game, profile })) {
    i18n.addResourceBundle('en', ns, bundle.default, true, true);
  }
  // 用 tx 包的文字（i18n/tx.ts）
  const texts = await Promise.all([
    import('./locales/en/text/account.json'),
    import('./locales/en/text/admin.json'),
    import('./locales/en/text/aiGames.json'),
    import('./locales/en/text/analysis.json'),
    import('./locales/en/text/knights.json'),
    import('./locales/en/text/players.json'),
    import('./locales/en/text/records.json'),
    import('./locales/en/text/wiki.json'),
  ]);
  for (const text of texts) addEnText(text.default);
});

const dynamicZhTWBundles = new Map<string, Record<string, unknown>>();
const zhCNConvertedNamespaces = new Set<string>();

async function ensureZhCNBundles(): Promise<void> {
  const convert = await loadTwToCnConverter();
  for (const [ns, bundle] of Object.entries(zhTWBundles)) {
    if (zhCNConvertedNamespaces.has(ns)) continue;
    i18n.addResourceBundle('zh-CN', ns, convertResourceTree(bundle, convert), true, true);
    zhCNConvertedNamespaces.add(ns);
  }
  for (const [ns, bundle] of dynamicZhTWBundles.entries()) {
    if (zhCNConvertedNamespaces.has(ns)) continue;
    i18n.addResourceBundle('zh-CN', ns, convertResourceTree(bundle, convert), true, true);
    zhCNConvertedNamespaces.add(ns);
  }
}

/**
 * 註冊各頁面專屬命名空間（zh-TW / en），並自動納入 OpenCC zh-CN 轉換管線。
 * 若使用者已切換為簡體中文且轉換表已載入，立即同步產生 zh-CN 資源。
 */
export function registerNamespaceBundles(
  ns: string,
  zhTW: Record<string, unknown>,
  en: Record<string, unknown>,
): void {
  if (!i18n.hasResourceBundle('zh-TW', ns)) i18n.addResourceBundle('zh-TW', ns, zhTW, true, true);
  if (!i18n.hasResourceBundle('en', ns)) i18n.addResourceBundle('en', ns, en, true, true);
  dynamicZhTWBundles.set(ns, zhTW);
  const loaded = getLoadedTwToCnConverter();
  if (loaded && !zhCNConvertedNamespaces.has(ns)) {
    i18n.addResourceBundle('zh-CN', ns, convertResourceTree(zhTW, loaded), true, true);
    zhCNConvertedNamespaces.add(ns);
  } else if (normalizeLocale(i18n.language) === 'zh-CN' && !zhCNConvertedNamespaces.has(ns)) {
    void ensureZhCNBundles();
  }
}

function readStoredLocale(): Locale | null {
  try {
    const v = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (v === 'zh-TW' || v === 'zh-CN' || v === 'en') return v;
  } catch {
    // Storage unavailable (private mode / SSR)
  }
  return null;
}

// 比 react 的重畫先收到：畫的時候 tx 已經是新的語言
i18n.on('languageChanged', (lng) => setTxLocale(normalizeLocale(lng)));

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: DEFAULT_LOCALE,
    supportedLngs: [...SUPPORTED_LOCALES],
    defaultNS: 'common',
    ns: ['common', 'game', 'profile'],
    interpolation: {
      escapeValue: false,
    },
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: LOCALE_STORAGE_KEY,
      caches: ['localStorage'],
    },
    returnNull: false,
  });

export function normalizeLocale(lang: string | undefined): Locale {
  if (!lang) return DEFAULT_LOCALE;
  if (lang === 'en' || lang.startsWith('en-')) return 'en';
  if (lang === 'zh-CN' || lang === 'zh-SG' || lang.startsWith('zh-Hans')) return 'zh-CN';
  return 'zh-TW';
}

/** 最後一次選的語言：文字還在下載時又改選，先選的那個載好了也不能蓋過去。 */
let latestChoice = 0;

export async function changeLocale(locale: Locale): Promise<void> {
  const choice = ++latestChoice;
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Storage not available — silently fall back to in-memory
  }
  if (locale === 'zh-CN') {
    await ensureZhCNBundles();
  } else if (locale === 'en') {
    await loadEnBundles();
  }
  if (choice !== latestChoice) return;
  await i18n.changeLanguage(locale);
}

export function getCurrentLocale(): Locale {
  return normalizeLocale(i18n.language);
}

// 若瀏覽器先前已記憶簡體中文，啟動時才非同步補載轉換表
if (typeof window !== 'undefined' && readStoredLocale() === 'zh-CN') {
  void ensureZhCNBundles().then(() => i18n.changeLanguage('zh-CN'));
}

/**
 * 第一個畫面要用的文字好了沒（main.tsx 等它才畫，看英文的人不會先閃一下中文）。載不到就先用中文。
 * 載好要再選一次英文：i18next 啟動時只有中文文字，resolvedLanguage 會停在 zh-TW。
 */
export const firstTextReady: Promise<void> = getCurrentLocale() === 'en'
  ? loadEnBundles().then(() => i18n.changeLanguage('en')).then(() => undefined, () => undefined)
  : Promise.resolve();

export default i18n;
