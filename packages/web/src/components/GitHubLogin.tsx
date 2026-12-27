import { useEffect, useState } from 'react';
import { Loader } from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { useLoginProviders } from '../hooks/useLoginProviders';
import { useMemberTokenLikely } from '../hooks/useMemberTokenLikely';
import { gitHubLoginVisible } from '../utils/loginProviders';
import { fetchGitHubStatus, signInWithGitHub, NO_GITHUB, type GitHubStatus } from '../services/auth';
import { getStoredToken } from '../services/socket';
import { fetchMyKnight } from '../services/myKnight';
import { claimedPlayerId, gitHubPlayerMappingText, gitHubSignedInText } from '../utils/githubAccount';
import { tx } from '../i18n/tx';

/**
 * 「用 GitHub 登入」（站長 2026-12-02：「把github 登入的功能跟這個網站整併」「網站上的玩家也可以用github
 * 帳號/信箱 來作唯一對應」）。按鈕只在 server 說設定好了（GET /auth/providers → github:true）才出現。
 * 身分 = GitHub 數字 id，存在私人帳號庫；網站只拿 login 來顯示。
 */

export function GitHubMark({ size = 16, className }: { size?: number; className?: string }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

let statusCache: { token: string; request: Promise<GitHubStatus> } | null = null;

/** 目前登入帳號綁的 GitHub（訪客、沒登入、server 舊版 → 沒綁）。同一顆 token 一次頁面載入只問一次。 */
export function useGitHubStatus(): GitHubStatus {
  const provider = useGameStore((s) => s.currentPlayer?.provider);
  const [status, setStatus] = useState<GitHubStatus>(NO_GITHUB);
  useEffect(() => {
    const token = getStoredToken();
    if (!token || !provider || provider === 'guest') {
      setStatus(NO_GITHUB);
      return;
    }
    if (!statusCache || statusCache.token !== token) {
      statusCache = { token, request: fetchGitHubStatus(token) };
    }
    let cancelled = false;
    void statusCache.request.then((s) => { if (!cancelled) setStatus(s); });
    return (): void => { cancelled = true; };
  }, [provider]);
  return status;
}

/**
 * 「用 GitHub 登入」／「綁定 GitHub」按鈕。server 沒設定 GitHub OAuth → 不渲染（不給一顆按了會 503 的按鈕）。
 * mode='bind' 需要目前的站上 JWT；拿不到就退回登入。
 */
export function GitHubLoginButton({ mode = 'login', testId, className, label: labelOverride }: {
  mode?: 'login' | 'bind';
  testId?: string;
  className?: string;
  /** 換掉按鈕上的字（例：英文介面）；沒給用預設的字。 */
  label?: string;
}): JSX.Element | null {
  const providers = useLoginProviders();
  const [busy, setBusy] = useState(false);
  if (!gitHubLoginVisible(providers)) return null;
  const label = labelOverride ?? (mode === 'bind' ? tx('綁定 GitHub 帳號') : tx('用 GitHub 登入'));
  return (
    <button
      type="button"
      onClick={() => {
        setBusy(true);
        const jwt = mode === 'bind' ? getStoredToken() : null;
        signInWithGitHub(jwt ? 'bind' : 'login', jwt ?? undefined);
      }}
      disabled={busy}
      data-testid={testId ?? `github-btn-${mode}`}
      className={className ?? 'w-full inline-flex items-center justify-center gap-2 bg-[#24292f] hover:bg-[#32383f] disabled:opacity-50 text-white font-semibold py-2.5 px-3 rounded-xl border border-zinc-600 transition-colors'}
    >
      {busy ? <Loader size={16} className="animate-spin" /> : <GitHubMark />}
      {label}
    </button>
  );
}

/**
 * 給訪客的「用 GitHub 登入」＋一句為什麼（首頁「一起做AI研究」、ID 認領、問題回報；站長 2026-12-02「網站哪邊有用 github 登入?」）。
 * 已登入（不是訪客）或 server 沒設定 GitHub → 不渲染。
 */
export function GuestGitHubLogin({ hint, testId, label }: { hint?: string; testId: string; label?: string }): JSX.Element | null {
  const provider = useGameStore((s) => s.currentPlayer?.provider);
  const providers = useLoginProviders();
  const memberLikely = useMemberTokenLikely();
  if (!provider && memberLikely) return null; // 正式帳號還在連線：先不畫，免得出現又消失、把下面推來推去（#663）
  if ((provider && provider !== 'guest') || !gitHubLoginVisible(providers)) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5" data-testid={`${testId}-wrap`}>
      <GitHubLoginButton
        mode="login"
        testId={testId}
        label={label}
        className="inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-600 bg-[#24292f] px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-[#32383f] disabled:opacity-50"
      />
      {hint && <span className="text-xs leading-relaxed text-zinc-400">{hint}</span>}
    </div>
  );
}

/**
 * 「已用 GitHub 帳號 @login 登入」（用別的方式登入但綁了 GitHub → 「已綁定 GitHub 帳號 @login」）。沒綁 → 不渲染。
 * 沒給 className 是放在標題右邊的樣子：窄的時候折成兩行（再長就 …），不比標題那一行（28px）高。
 */
export function GitHubSignedInNote({ className, testId }: { className?: string; testId?: string }): JSX.Element | null {
  const gh = useGitHubStatus();
  if (!gh.linked || !gh.login) return null;
  return (
    <p className={className ?? 'flex min-w-0 items-center gap-1.5 text-xs leading-[1.16] text-zinc-300'} data-testid={testId ?? 'github-signed-in-note'}>
      <GitHubMark size={13} className="flex-shrink-0" />
      <span className="line-clamp-2 [overflow-wrap:anywhere]">{gh.signedInWithGitHub ? gitHubSignedInText(gh.login) : tx`已綁定 GitHub 帳號 @${gh.login}`}</span>
    </p>
  );
}

/**
 * 個人頁：「GitHub @login ↔ 玩家 ID」。玩家 ID 來自已核准的騎士認領（或等核准的那筆），都只在私人儲存裡；
 * 沒綁 GitHub → 不渲染。
 */
export function GitHubPlayerMapping(): JSX.Element | null {
  const gh = useGitHubStatus();
  const [mapped, setMapped] = useState<{ playerId: string; pending: boolean } | null | undefined>(undefined);
  useEffect(() => {
    if (!gh.linked) return;
    const token = getStoredToken();
    if (!token) return;
    let cancelled = false;
    fetchMyKnight(token)
      .then((r) => { if (!cancelled) setMapped(claimedPlayerId(r.knight, r.claims)); })
      .catch(() => { if (!cancelled) setMapped(null); });
    return (): void => { cancelled = true; };
  }, [gh.linked]);
  if (!gh.linked || !gh.login) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900/70 px-3 py-2 text-sm text-zinc-200" data-testid="github-player-mapping">
      <GitHubMark size={14} />
      <span>{gitHubPlayerMappingText(gh.login, mapped?.playerId ?? null, mapped?.pending === true)}</span>
      {mapped === null && (
        <a href="#my-knight" className="text-xs text-sky-300 underline-offset-2 hover:underline">{tx('去認領我的玩家 ID')}</a>
      )}
    </div>
  );
}

/** 設定頁「帳號綁定」裡的 GitHub 那一列：訪客 → 用 GitHub 登入；已登入沒綁 → 綁定；已綁 → 顯示 @login。 */
export function GitHubBindRow({ isGuest }: { isGuest: boolean }): JSX.Element | null {
  const gh = useGitHubStatus();
  const providers = useLoginProviders();
  if (!isGuest && gh.linked) {
    return <GitHubSignedInNote className="flex items-center gap-1.5 text-sm text-zinc-200" testId="settings-github-linked" />;
  }
  if (!gitHubLoginVisible(providers)) return null;
  return (
    <div className="space-y-1">
      <GitHubLoginButton
        mode={isGuest ? 'login' : 'bind'}
        testId={isGuest ? 'settings-btn-login-github' : 'settings-btn-bind-github'}
        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-[#24292f] hover:bg-[#32383f] disabled:opacity-50 text-white font-semibold py-2 px-3 rounded-lg border border-zinc-600 transition-colors"
      />
      <p className="text-[11px] text-zinc-500">
        {tx('只讀名稱與已驗證信箱，不會代你發文或改你的程式碼。')}
      </p>
    </div>
  );
}
