import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3, BookOpen, Flag, HelpCircle, Home, LineChart, ScrollText, Shield } from 'lucide-react';
import { openHelp } from '../utils/statsHelp';
import { useGameStore, type GameState } from '../store/gameStore';
import { fetchAdminMe } from '../services/api';
import { getStoredToken } from '../services/socket';
import { useInstallPrompt } from '../hooks/useInstallPrompt';
import IOSInstallGuide from './IOSInstallGuide';
import ForceUpdateButton from './ForceUpdateButton';
import LanguageSwitcher from './LanguageSwitcher';
import AccountMenu from './AccountMenu';
import { goSitePage } from './start/siteGo';
import { TOP_TABS, TOP_TAB_STATE, siteTabOf, type SiteTab } from '../utils/siteNav';
import '../i18n/start';
import { START_NS } from '../i18n/start';

/**
 * 全站頂端導覽列（結構在 utils/siteNav.ts）。
 *
 * 站長 2026-12-02 第三輪：「更多內容是不是其實可以全部放到列表上?」——沒有下拉選單了，六格都在列上：
 * 首頁｜戰績統計｜數據分析｜牌譜紀錄｜百科攻略｜問題回報。右邊是帳號鈕＋語言＋更新（第二輪：「右上角的 [開局] [LINE] [DC]
 * 應該都可以拿掉 因為首頁就有了」），管理員多一顆「管理」。社群連結、直播回放在首頁「一起玩阿瓦隆」。
 * 帳號鈕（站長 2026-12-02「網站哪邊有用 github 登入?」）：訪客「登入」→ 用 GitHub 登入／其他登入方式；已登入 → 個人頁、設定。
 *
 * 寬度：<640px 上列 logo＋站名＋語言＋更新，下面六格排 3×2（360px 也放得下）；640～1023px 六格排一列；
 * 1024px 以上全部一列。底色不透明（站長截圖裡半透明的選單會透出後面的字），不橫向捲動（#274）。
 */

const TAB_ICON: Record<SiteTab, typeof Home> = {
  start: Home,
  stats: BarChart3,
  analysis: LineChart,
  records: ScrollText,
  wiki: BookOpen,
  reports: Flag,
};

const tabCls = (on: boolean): string =>
  `flex min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-md px-1 py-2 text-[13px] font-bold transition-colors min-[400px]:text-sm sm:px-2 xl:gap-1.5 xl:px-3 ${
    on ? 'bg-white text-black' : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
  }`;

export default function SiteNav({ active }: { active: GameState }): JSX.Element {
  const { t } = useTranslation();
  const { t: ts } = useTranslation(START_NS);
  const currentPlayer = useGameStore((s) => s.currentPlayer);
  const setGameState = useGameStore((s) => s.setGameState);
  const [isAdmin, setIsAdmin] = useState(false);
  const tab = siteTabOf(active);
  // 左上角 logo＝加到手機桌面（Edward 2026-10-30）：能安裝時點 logo 彈安裝；iOS 開手動教學；已安裝或不支援時只是 logo。
  const { deferredPrompt, isStandalone, isIOS, promptInstall } = useInstallPrompt();
  const [showIosGuide, setShowIosGuide] = useState(false);
  const installable = !isStandalone && (deferredPrompt !== null || isIOS);
  const install = (): void => {
    if (deferredPrompt !== null) void promptInstall();
    else if (isIOS) setShowIosGuide(true);
  };

  // 管理頁的入口只給管理員（原本在「更多」選單裡）。
  useEffect(() => {
    if (!currentPlayer) return;
    const token = getStoredToken();
    if (!token) return;
    let cancelled = false;
    fetchAdminMe(token)
      .then((me) => { if (!cancelled) setIsAdmin(me.isAdmin); })
      .catch(() => { if (!cancelled) setIsAdmin(false); });
    return (): void => { cancelled = true; };
  }, [currentPlayer]);

  // 頁面裡黏在頂端的標題要停在導覽列下面：高度寫進 --site-nav-h（index.css 的 .top-nav）
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return undefined;
    const root = document.documentElement;
    const write = (): void => root.style.setProperty('--site-nav-h', `${nav.offsetHeight}px`);
    write();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(write);
    observer?.observe(nav);
    return (): void => {
      observer?.disconnect();
      root.style.removeProperty('--site-nav-h');
    };
  }, []);

  const iconBtn = 'flex h-9 flex-shrink-0 items-center justify-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 text-xs font-semibold text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white';

  return (
    <nav ref={navRef} data-testid="site-nav" className="sticky top-0 z-40 border-b border-zinc-800 bg-black pt-safe">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-3 py-2 sm:px-4 lg:flex-row lg:items-center lg:gap-3 xl:max-w-7xl">
        <div className="flex min-w-0 items-center gap-2 lg:contents">
          {installable ? (
            <button
              type="button"
              onClick={install}
              data-testid="site-install"
              title={t('home.installApp', { defaultValue: '加到手機桌面' })}
              aria-label={t('home.installApp', { defaultValue: '加到手機桌面' })}
              className="relative h-8 w-8 flex-shrink-0 rounded-full ring-2 ring-emerald-500/70 transition hover:ring-emerald-300"
            >
              <img src="/logo.png" alt="" className="h-8 w-8 rounded-full" />
              <span className="absolute -bottom-1 -right-1 rounded-full bg-emerald-500 px-1 text-[9px] font-bold leading-3 text-black">+</span>
            </button>
          ) : (
            <img src="/logo.png" alt="" aria-hidden="true" className="h-8 w-8 flex-shrink-0 rounded-full" />
          )}
          <span className="min-w-0 flex-1 truncate text-sm font-bold text-zinc-100 lg:hidden">{ts('hello')}</span>
          <div className="flex flex-shrink-0 items-center gap-1 sm:gap-1.5 lg:order-last lg:ml-auto">
            {isAdmin && (
              <button type="button" onClick={() => setGameState('adminClaims')} data-testid="site-admin" title={ts('nav.admin')} className={iconBtn}>
                <Shield size={14} aria-hidden="true" /><span className="hidden sm:inline">{ts('nav.admin')}</span>
              </button>
            )}
            {/* 全站說明區 (Edward 2026-12-12：看不懂的集中到一區) */}
            <button type="button" onClick={() => openHelp()} data-testid="site-help" title={t('helpLink')} aria-label={t('helpLink')} aria-current={active === 'help' ? 'page' : undefined} className={iconBtn}>
              <HelpCircle size={14} aria-hidden="true" /><span className="hidden sm:inline">{t('helpLink')}</span>
            </button>
            <LanguageSwitcher className="flex-shrink-0" />
            <ForceUpdateButton
              compact
              className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white disabled:cursor-wait disabled:opacity-50"
            />
            {/* 帳號鈕放最右邊：選單靠右對齊畫面，360px 也不會超出左邊 */}
            <AccountMenu />
          </div>
        </div>

        <div className="grid min-w-0 grid-cols-3 gap-0.5 rounded-lg bg-zinc-900 p-1 sm:grid-cols-6 sm:gap-1 lg:flex lg:flex-none">
          {TOP_TABS.map((id) => {
            const Icon = TAB_ICON[id];
            const on = tab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={on ? 'page' : undefined}
                data-testid={`site-tab-${id}`}
                onClick={() => goSitePage(TOP_TAB_STATE[id], id === 'records' ? { problems: false } : {})}
                className={tabCls(on)}
              >
                <Icon size={15} aria-hidden="true" className="hidden flex-shrink-0 min-[480px]:block sm:hidden md:block" />
                {ts(`nav.${id}`)}
              </button>
            );
          })}
        </div>
      </div>
      <IOSInstallGuide isOpen={showIosGuide} onClose={() => setShowIosGuide(false)} />
    </nav>
  );
}
