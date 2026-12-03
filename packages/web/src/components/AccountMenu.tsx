import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, LogIn, Settings, User } from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { useLoginProviders } from '../hooks/useLoginProviders';
import { accountChip } from '../utils/accountChip';
import AuthGateModal from './AuthGateModal';
import { GitHubLoginButton, GitHubMark, useGitHubStatus } from './GitHubLogin';
import '../i18n/start';
import { START_NS } from '../i18n/start';

/**
 * 導覽列右邊的帳號鈕（站長 2026-12-02：「網站哪邊有用 github 登入?」；結構在 utils/accountChip.ts）。
 * 訪客 →「登入」：不透明的小選單，「用 GitHub 登入」（server 設定好才有）＋「其他登入方式」（Google／Discord／LINE／Email，
 * 同建立房間時跳出的登入框 AuthGateModal；訪客看不到 LoginPage）。已登入 → @login 或暱稱：「個人頁」「設定」。
 * 手機上只有圖示（360px 不橫向捲動）。
 */
export default function AccountMenu(): JSX.Element {
  const { t } = useTranslation(START_NS);
  const player = useGameStore((s) => s.currentPlayer);
  const setGameState = useGameStore((s) => s.setGameState);
  const providers = useLoginProviders();
  const gh = useGitHubStatus();
  const chip = accountChip({ provider: player?.provider, name: player?.name, githubLogin: gh.linked ? gh.login : null }, providers);
  const [open, setOpen] = useState(false);
  const [gate, setGate] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: MouseEvent | TouchEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return (): void => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open]);

  const go = (state: 'profile' | 'settings'): void => {
    setOpen(false);
    setGameState(state);
    window.scrollTo({ top: 0 });
  };
  const item = 'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold text-zinc-100 hover:bg-zinc-800';
  const label = chip.kind === 'guest' ? t('account.login') : (chip.label || t('account.me'));

  return (
    <div ref={ref} className="relative flex-shrink-0" data-testid="account-menu">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={label}
        title={label}
        data-testid={chip.kind === 'guest' ? 'account-chip-guest' : 'account-chip-user'}
        className={`flex h-9 max-w-[9rem] items-center gap-1 rounded-lg border px-2 text-xs font-semibold transition-colors ${
          chip.kind === 'guest'
            ? 'border-emerald-500/70 bg-emerald-600 text-white hover:bg-emerald-500'
            : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white'
        }`}
      >
        {chip.kind === 'guest' ? <LogIn size={15} aria-hidden="true" className="flex-shrink-0" />
          : chip.github ? <GitHubMark size={15} className="flex-shrink-0" /> : <User size={15} aria-hidden="true" className="flex-shrink-0" />}
        <span className={`truncate ${chip.kind === 'guest' ? 'hidden min-[400px]:inline' : 'hidden sm:inline'}`}>{label}</span>
        <ChevronDown size={12} aria-hidden="true" className="hidden flex-shrink-0 sm:block" />
      </button>

      {open && (
        <div
          role="menu"
          data-testid="account-popover"
          className="absolute right-0 top-full z-50 mt-1 w-[min(16rem,calc(100vw-1.5rem))] space-y-1 rounded-xl border border-zinc-700 bg-zinc-900 p-2 shadow-2xl"
        >
          {chip.kind === 'guest' ? (
            <>
              <p className="px-1 pb-1 text-xs leading-relaxed text-zinc-400">{t('account.guestHint')}</p>
              {chip.showGitHub && (
                <GitHubLoginButton mode="login" testId="account-github-login" label={t('account.github')}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-600 bg-[#24292f] px-3 py-2 text-sm font-semibold text-white hover:bg-[#32383f] disabled:opacity-50" />
              )}
              <button type="button" role="menuitem" data-testid="account-other-login" onClick={() => { setOpen(false); setGate(true); }}
                className="w-full rounded-lg px-2.5 py-2 text-center text-xs font-semibold text-sky-300 underline-offset-2 hover:bg-zinc-800 hover:underline">
                {t('account.other')}
              </button>
            </>
          ) : (
            <>
              {chip.label && <p className="truncate px-2.5 pb-1 text-xs text-zinc-400">{chip.label}</p>}
              <button type="button" role="menuitem" data-testid="account-profile" onClick={() => go('profile')} className={item}>
                <User size={15} aria-hidden="true" />{t('account.profile')}
              </button>
              <button type="button" role="menuitem" data-testid="account-settings" onClick={() => go('settings')} className={item}>
                <Settings size={15} aria-hidden="true" />{t('account.settings')}
              </button>
            </>
          )}
        </div>
      )}
      <AuthGateModal isOpen={gate} onClose={() => setGate(false)} gateTarget="settings" />
    </div>
  );
}
