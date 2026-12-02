import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BookOpen, ChevronDown, ExternalLink, Home, Play, Shield, Sparkles, Users,
} from 'lucide-react';
import { PLAY_PLATFORM_URL } from '@avalon/shared';
import { useGameStore, type GameState } from '../store/gameStore';
import { fetchAdminMe } from '../services/api';
import { getStoredToken } from '../services/socket';
import { useInstallPrompt } from '../hooks/useInstallPrompt';
import IOSInstallGuide from './IOSInstallGuide';
import ForceUpdateButton from './ForceUpdateButton';
import LanguageSwitcher from './LanguageSwitcher';
import { COMMUNITY_LINKS, RECORDS_PROBLEMS_KEY, goSitePage } from './start/siteGo';
import { MORE_ITEMS, activeMoreItem, siteTabOf, type MoreGroup, type SiteTab } from '../utils/siteNav';
import '../i18n/start';
import { START_NS } from '../i18n/start';

/**
 * 全站頂端導覽列。
 *
 * 站長 2026-12-02：「百科頁面的內容看起來很豐富 但太雜亂無章了 … 我們最終目標是要引導他們 1 加入群組來玩阿瓦隆
 * 2 用AI協助這個系統發展 … 策略優化 AI騎士優化 數據分細 勝率展示等等的 那都是其次」。
 * 所以上層只剩五格：首頁｜來玩｜一起做｜百科｜更多（結構在 utils/siteNav.ts）。原本的五個頁籤（戰績排行、數據分析、
 * 百科攻略、直播回放、牌譜紀錄）與「AI騎士團」「ID認領」按鈕，連同百科主控台、回報與修正、有問題的局，都收進「更多」；
 * 頁面和舊網址都還在。
 *
 * 右邊：開局（外連遊玩頁，最醒目）＋ LINE／DC（加入群組）＋語言＋更新；IG／YT 在 1280px 以上才放在列上，其他寬度在「更多」裡。
 * 寬度不到 1024px 時兩列：上列五格平分寬度（360px 也放得下），下列開局＋LINE＋DC＋語言＋更新，不橫向捲動（#274）。
 */

const GROUPS: readonly MoreGroup[] = ['data', 'knights', 'help'];

function problemsOn(): boolean {
  try { return window.localStorage.getItem(RECORDS_PROBLEMS_KEY) === '1'; } catch { return false; }
}

export default function SiteNav({ active }: { active: GameState }): JSX.Element {
  const { t } = useTranslation();
  const { t: ts } = useTranslation(START_NS);
  const currentPlayer = useGameStore((s) => s.currentPlayer);
  const setGameState = useGameStore((s) => s.setGameState);
  const [isAdmin, setIsAdmin] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const tab = siteTabOf(active);
  // 左上角 logo＝加到手機桌面（Edward 2026-10-30）：能安裝時點 logo 彈安裝；iOS 開手動教學；已安裝或不支援時只是 logo。
  const { deferredPrompt, isStandalone, isIOS, promptInstall } = useInstallPrompt();
  const [showIosGuide, setShowIosGuide] = useState(false);
  const installable = !isStandalone && (deferredPrompt !== null || isIOS);
  const install = (): void => {
    if (deferredPrompt !== null) void promptInstall();
    else if (isIOS) setShowIosGuide(true);
  };

  // 管理頁的入口只給管理員（原本在首頁）。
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

  // 換頁、按 Esc、點選單外面：關掉「更多」
  const [seenActive, setSeenActive] = useState(active);
  if (seenActive !== active) {
    setSeenActive(active);
    setMoreOpen(false);
  }
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') setMoreOpen(false); };
    const onDown = (e: MouseEvent | TouchEvent): void => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return (): void => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [moreOpen]);

  const tabs: { id: Exclude<SiteTab, 'more'>; Icon: typeof Home }[] = [
    { id: 'start', Icon: Home },
    { id: 'play', Icon: Users },
    { id: 'contribute', Icon: Sparkles },
    { id: 'wiki', Icon: BookOpen },
  ];
  const tabCls = (on: boolean): string =>
    `flex min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-md px-0.5 py-2 text-[13px] font-bold transition-colors min-[400px]:text-sm sm:gap-1.5 sm:px-3 ${
      on ? 'bg-white text-black' : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
    }`;
  const chip = 'flex h-9 flex-shrink-0 items-center justify-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 text-xs font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 hover:text-white';
  const current = moreOpen ? activeMoreItem(active, problemsOn()) : null;

  return (
    <nav
      ref={navRef}
      data-testid="site-nav"
      className={`sticky top-0 border-b border-zinc-800 bg-black/90 backdrop-blur pt-safe ${moreOpen ? 'z-[55]' : 'z-40'}`}
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-3 py-2 sm:px-4 lg:flex-row lg:items-center lg:gap-3 xl:max-w-7xl">
        <div className="flex min-w-0 items-center gap-2">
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
          <div className="grid min-w-0 flex-1 grid-cols-5 gap-0.5 rounded-lg bg-zinc-900 p-1 sm:gap-1 lg:flex-none">
            {tabs.map(({ id, Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={tab === id ? 'page' : undefined}
                data-testid={`site-tab-${id}`}
                onClick={() => goSitePage(id)}
                className={tabCls(tab === id)}
              >
                <Icon size={15} aria-hidden="true" className="hidden flex-shrink-0 min-[480px]:block" />
                {ts(`nav.${id}`)}
              </button>
            ))}
            <button
              type="button"
              data-testid="site-tab-more"
              aria-haspopup="true"
              aria-expanded={moreOpen}
              aria-controls="site-more-menu"
              onClick={() => setMoreOpen((v) => !v)}
              className={tabCls(tab === 'more' || moreOpen)}
            >
              {ts('nav.more')}
              <ChevronDown size={14} aria-hidden="true" className={`flex-shrink-0 transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
            </button>
          </div>
        </div>

        <div className="flex min-w-0 items-center gap-1 sm:gap-1.5 lg:ml-auto">
          <a
            href={PLAY_PLATFORM_URL}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="site-play"
            title={t('home.playOnPlatform')}
            className="flex h-9 min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-amber-400 px-2 text-sm font-bold text-black transition-colors hover:bg-amber-300 sm:gap-1.5 sm:px-3 lg:flex-none"
          >
            <Play size={16} aria-hidden="true" className="flex-shrink-0" />
            {t('home.playShort', { defaultValue: '開局' })}
            <ExternalLink size={13} aria-hidden="true" className="flex-shrink-0" />
          </a>
          {COMMUNITY_LINKS.map(({ key, label, short, href, Icon }) => (
            <a
              key={key}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={`site-link-${key}`}
              title={label}
              className={`${chip} ${key === 'instagram' || key === 'youtube' ? 'hidden xl:flex' : ''}`}
            >
              <Icon size={15} aria-hidden="true" className="hidden flex-shrink-0 min-[400px]:block" />
              <span className="xl:hidden">{short}</span>
              <span className="hidden xl:inline">{label}</span>
            </a>
          ))}
          <LanguageSwitcher className="flex-shrink-0" />
          <ForceUpdateButton
            compact
            className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white disabled:cursor-wait disabled:opacity-50"
          />
        </div>
      </div>

      {moreOpen && (
        <div className="absolute inset-x-0 top-full">
          <div className="mx-auto flex max-w-6xl justify-end px-3 sm:px-4 xl:max-w-7xl">
            <div
              id="site-more-menu"
              data-testid="site-more-menu"
              className="mt-1 max-h-[calc(100dvh-8rem)] w-full overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-950/95 p-3 shadow-2xl backdrop-blur sm:w-[560px]"
            >
              <p className="mb-2 text-xs font-semibold text-zinc-400">{ts('nav.moreTitle')}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {GROUPS.map((group) => (
                  <div key={group} className="min-w-0">
                    <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-zinc-500">{ts(`nav.groups.${group}`)}</p>
                    <ul className="space-y-0.5">
                      {MORE_ITEMS.filter((m) => m.group === group).map((m) => {
                        const on = current === m.id;
                        return (
                          <li key={m.id}>
                            <button
                              type="button"
                              data-testid={`site-more-${m.id}`}
                              aria-current={on ? 'page' : undefined}
                              onClick={() => {
                                setMoreOpen(false);
                                goSitePage(m.state, m.state === 'records' ? { problems: m.problems === true } : {});
                              }}
                              className={`flex w-full min-w-0 flex-col items-start rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                                on ? 'bg-white text-black' : 'text-zinc-100 hover:bg-zinc-800'
                              }`}
                            >
                              <span className="text-sm font-bold">{ts(`nav.items.${m.id}`)}</span>
                              <span className={`text-xs ${on ? 'text-zinc-700' : 'text-zinc-400'}`}>{ts(`nav.hints.${m.id}`)}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
                <div className="min-w-0">
                  <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-zinc-500">{ts('nav.groups.social')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {COMMUNITY_LINKS.map(({ key, label, href, Icon }) => (
                      <a key={key} href={href} target="_blank" rel="noopener noreferrer" className={chip}>
                        <Icon size={14} aria-hidden="true" className="flex-shrink-0" />{label}
                      </a>
                    ))}
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => { setMoreOpen(false); setGameState('adminClaims'); }}
                      className={`${chip} mt-2 text-zinc-400`}
                    >
                      <Shield size={14} aria-hidden="true" />{ts('nav.admin')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      <IOSInstallGuide isOpen={showIosGuide} onClose={() => setShowIosGuide(false)} />
    </nav>
  );
}
