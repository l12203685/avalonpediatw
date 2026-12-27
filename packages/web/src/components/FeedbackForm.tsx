import { useEffect, useState } from 'react';
import { Bug, BookOpen, ExternalLink, HelpCircle, Lightbulb, Loader, Send } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BOARD_NS } from '../i18n/board';
import { useGameStore } from '../store/gameStore';
import { submitFeedback } from '../services/api';
import { getStoredToken } from '../services/socket';
import { boardNeedsLogin, feedbackPage, loadBoardDraft, rememberMyReport, saveBoardDraft } from '../utils/reports';
import BoardLoginPrompt, { useBoardEnabled } from './BoardLoginPrompt';
import { feedbackIssueUrl } from '../utils/githubAccount';
import { GitHubMark, GuestGitHubLogin, useGitHubStatus } from './GitHubLogin';
import { tx } from '../i18n/tx';

/**
 * 問題回報的表單（右下角「問題回報」與「回報與修正」頁共用；站長 2026-11-19 把回報頁做成留言板）。
 * 送出 → POST /api/feedback → 伺服器貼到 LINE 群組和 DC #同步閒聊（「【百科回報・錯誤】#編號 …」），
 * 也會出現在網站「回報與修正」頁（不顯示暱稱）。編號記在這個瀏覽器，清單上標「你送的」。
 *
 * 留言板開著（伺服器 MESSAGE_BOARD=on；站長 2026-12-08）：多一個「提問」；要登入才能送出（訪客不算）— 沒登入時送出按鈕的位置
 * 換成說明＋登入按鈕（BoardLoginPrompt），打到一半的內容存在瀏覽器、登入完回來還在；名字用登入的，不用另外填。
 * 伺服器也會擋（401）。關著時跟以前一樣，不用登入。
 */

export type FeedbackType = 'bug' | 'suggestion' | 'content' | 'question';

export const FEEDBACK_TYPES: { id: FeedbackType; label: string; Icon: typeof Bug; on: string; placeholder: string }[] = [
  { id: 'bug', get label() { return tx('錯誤'); }, Icon: Bug, on: 'bg-red-900/50 border-red-600 text-red-200', get placeholder() { return tx('哪一頁、做了什麼、看到什麼，例如：牌譜紀錄在手機上表格超出畫面'); } },
  { id: 'content', get label() { return tx('文章內容'); }, Icon: BookOpen, on: 'bg-sky-900/50 border-sky-600 text-sky-200', get placeholder() { return tx('哪篇文章、哪一段有誤或需要補充'); } },
  { id: 'suggestion', get label() { return tx('建議'); }, Icon: Lightbulb, on: 'bg-yellow-900/50 border-yellow-600 text-yellow-200', get placeholder() { return tx('想看到什麼功能或改法'); } },
];

// 不翻：寫進 GitHub Issue 標題的類型，站長看中文
const ISSUE_TYPE_LABEL: Record<FeedbackType, string> = { bug: '錯誤', content: '文章內容', suggestion: '建議', question: '提問' };

export default function FeedbackForm({ onSent, extra, board: boardProp }: {
  /** 留言板開著（呼叫的人已經知道時直接給；沒給就自己問伺服器）。 */
  board?: boolean;
  /** 送出成功（id＝伺服器給的編號，沒貼到 DC 時 null）。 */
  onSent?: (id: string | null) => void;
  /** 說明文字上面要多放的東西（例如右下角的「ID 認領」連結）。 */
  extra?: JSX.Element;
}): JSX.Element {
  const addToast = useGameStore((s) => s.addToast);
  const gameState = useGameStore((s) => s.gameState);
  const { t } = useTranslation(BOARD_NS);
  const boardAsked = useBoardEnabled();
  const board = boardProp ?? boardAsked;
  const currentPlayer = useGameStore((s) => s.currentPlayer);
  /** 伺服器回 401（以為登入了其實沒有）：也換成登入按鈕。 */
  const [rejected, setRejected] = useState(false);
  const needLogin = boardNeedsLogin(board, currentPlayer) || (board && rejected);
  const [picked, setType] = useState<FeedbackType | null>(null);
  const types = board
    ? [{ id: 'question' as const, label: t('typeQuestion'), Icon: HelpCircle, on: 'bg-violet-900/50 border-violet-600 text-violet-200', placeholder: t('questionPlaceholder') }, ...FEEDBACK_TYPES]
    : FEEDBACK_TYPES;
  const type: FeedbackType = picked && types.some((x) => x.id === picked) ? picked : types[0].id;
  const [message, setMessage] = useState('');
  // 留言板：打到一半去登入，回來接著寫（草稿只存在這個瀏覽器）
  useEffect(() => {
    if (!board) return;
    const draft = loadBoardDraft();
    if (draft && draft.thread === '') {
      setMessage((m) => m || draft.message);
      if (draft.type) setType((x) => x ?? (draft.type as FeedbackType));
    }
  }, [board]);
  const [name, setName] = useState('');
  const [sending, setSending] = useState(false);
  const current = types.find((x) => x.id === type) ?? types[0];
  // 2026-12-02：綁了 GitHub 的人可以改用自己的 GitHub 帳號開 Issue（預填網址，在他自己的瀏覽器送出；伺服器不代發）。
  const gh = useGitHubStatus();

  const handleSubmit = async (): Promise<void> => {
    if (!message.trim() || sending || needLogin) return;
    setSending(true);
    try {
      const page = feedbackPage(window.location.pathname, window.location.hash, gameState);
      const { id } = await submitFeedback({ type, message: message.trim(), name: name.trim() || undefined, page }, getStoredToken() ?? undefined);
      if (id) rememberMyReport(id);
      addToast(id ? tx`已送出（編號 #${id}），謝謝！處理進度會寫在「問題回報」頁` : tx('已送出，謝謝！管理者每天處理'), 'success');
      setMessage('');
      if (board) saveBoardDraft(null);
      onSent?.(id);
    } catch (err) {
      if ((err as { status?: number } | null)?.status === 401) {
        setRejected(true);
        addToast(t('loginRequiredToast'), 'error');
        return;
      }
      addToast(tx('送出失敗，請稍後再試，或在 LINE／DC 打 /回報 內容'), 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3" data-testid="feedback-form">
      <div className="flex gap-1.5">
        {types.map(({ id, label, Icon, on }) => (
          <button
            key={id}
            type="button"
            onClick={() => setType(id)}
            aria-pressed={type === id}
            className={`flex flex-1 items-center justify-center gap-1 rounded-lg border py-1.5 text-xs font-semibold transition ${
              type === id ? on : 'border-zinc-700 bg-zinc-800 text-zinc-400 hover:text-white'
            }`}
          >
            <Icon size={12} /> {label}
          </button>
        ))}
      </div>

      <textarea
        value={message}
        onChange={(e) => { setMessage(e.target.value); if (board) saveBoardDraft({ thread: '', type, message: e.target.value }); }}
        placeholder={current.placeholder}
        rows={4}
        maxLength={1000}
        aria-label={tx('回報內容')}
        className="w-full resize-none rounded-lg border border-zinc-700 bg-zinc-800 p-2.5 text-sm text-white placeholder-zinc-500 focus:border-sky-500 focus:outline-none"
      />
      {/* 留言板開著：名字用登入的，不另外填 */}
      {board ? (
        !needLogin && <p className="text-xs text-zinc-400" data-testid="feedback-login-name-note">{t('nameLoggedIn')}</p>
      ) : (
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={tx('暱稱（選填，只貼到 LINE／DC，網站上不顯示）')}
        maxLength={32}
        aria-label={tx('暱稱（選填）')}
        className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-sm text-white placeholder-zinc-500 focus:border-sky-500 focus:outline-none"
      />
      )}
      {extra}
      <p className="text-xs leading-relaxed text-zinc-500" data-testid="feedback-public-note">
        {board ? t('formNote') : tx('送出就公開在「問題回報」頁（不顯示暱稱）和 LINE／DC（顯示暱稱）；請不要寫別人的名字或個人資料。')}
      </p>
      {/* 訪客：可以先用 GitHub 登入（站長 2026-12-02「網站哪邊有用 github 登入?」）；不登入也能回報 */}
      {!board && <GuestGitHubLogin testId="feedback-github-login" hint={tx('不登入也能回報；登入後可以改用自己的 GitHub 帳號回報。')} />}
      {/* 留言板開著、還沒登入：送出按鈕的位置換成說明＋登入按鈕 */}
      {needLogin && <BoardLoginPrompt testId="feedback-board-login" />}
      {gh.linked && gh.login && (
        <a
          href={feedbackIssueUrl(message, ISSUE_TYPE_LABEL[type])}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="feedback-github-issue"
          className="flex items-center gap-1.5 text-xs text-zinc-300 underline-offset-2 hover:text-white hover:underline"
        >
          <GitHubMark size={12} />
          {tx`改用我的 GitHub 帳號（@${gh.login}）回報（公開在 GitHub，帶入上面的內容）`}
          <ExternalLink size={11} aria-hidden="true" />
        </a>
      )}
      {!needLogin && (
      <div className="flex items-center justify-between">
        <span className="text-xs text-zinc-600">{message.length}/1000</span>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={!message.trim() || sending}
          className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-700 disabled:opacity-40"
        >
          {sending ? <Loader size={12} className="animate-spin" /> : <Send size={12} />}
          {tx('送出')}
        </button>
      </div>
      )}
    </div>
  );
}
