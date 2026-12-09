import { useEffect, useState } from 'react';
import { LogIn } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BOARD_NS } from '../i18n/board';
import { fetchBoardEnabled } from '../services/reports';
import { markBoardReturn } from '../utils/reports';
import AuthGateModal from './AuthGateModal';
import { GitHubLoginButton } from './GitHubLogin';

/**
 * 留言板：還沒登入時，放在送出按鈕原本位置的說明＋登入按鈕（站長 2026-12-08：「不接受匿名回覆或回饋，要求登入，
 * 並把登入按鈕放在旁邊」）。沿用現有的登入元件：
 *   - 「用 GitHub 登入」（GitHubLoginButton；伺服器沒設定 GitHub OAuth 就不出現）
 *   - 「其他登入方式」開現有的登入框 AuthGateModal（Google／Discord／LINE／Email，同樣只列伺服器設定好的）
 * 按下去之前記下「登入完回留言板」（utils/reports.ts 的 markBoardReturn；App 登入完讀它），草稿由表單自己存。
 */
export default function BoardLoginPrompt({ testId = 'board-login' }: { testId?: string }): JSX.Element {
  const { t } = useTranslation(BOARD_NS);
  const [gate, setGate] = useState(false);
  return (
    <div className="space-y-2 rounded-lg border border-amber-700/70 bg-amber-950/30 p-2.5" data-testid={testId}>
      <p className="text-xs leading-relaxed text-amber-100">{t('loginNeeded')}</p>
      {/* onClickCapture：按任何一顆登入按鈕（含離開這頁的 GitHub）之前先記下要回來 */}
      <div className="flex flex-wrap items-center gap-2" onClickCapture={() => markBoardReturn()}>
        <GitHubLoginButton
          mode="login"
          testId={`${testId}-github`}
          label={t('loginGitHub')}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-600 bg-[#24292f] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#32383f] disabled:opacity-50"
        />
        <button
          type="button"
          onClick={() => setGate(true)}
          data-testid={`${testId}-other`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-600 bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-700"
        >
          <LogIn size={13} />{t('loginOther')}
        </button>
      </div>
      <p className="text-[11px] leading-relaxed text-zinc-400">{t('loginKeepsDraft')}</p>
      <AuthGateModal isOpen={gate} onClose={() => setGate(false)} gateTarget="reports" />
    </div>
  );
}

/** 伺服器開了留言板沒（MESSAGE_BOARD=on）；還在問、問不到 → false（照舊不用登入）。 */
export function useBoardEnabled(): boolean {
  const [board, setBoard] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void fetchBoardEnabled().then((b) => { if (!cancelled) setBoard(b); });
    return (): void => { cancelled = true; };
  }, []);
  return board;
}
