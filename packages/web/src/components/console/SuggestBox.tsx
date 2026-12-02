import { useEffect, useState } from 'react';
import { ExternalLink, Send } from 'lucide-react';
import { SiteConsoleError, postSuggestion, type Suggestion, type SuggestionTarget } from '../../services/siteConsole';
import {
  SUGGESTION_MAX_CHARS,
  cleanSuggestion,
  hasLink,
  loadDrafts,
  saveDrafts,
  saveStateLabel,
  type SaveState,
} from '../../utils/siteConsole';

/**
 * 送意見的小框（百科主控台、牌譜紀錄的「有問題的局」共用）。
 * 寫入規則（同主控台 v38）：每次送出是新的一則（只往後加）；還沒送出的字存在這台裝置，重新整理還在；
 * 顯示「還沒送出／已儲存 hh:mm／儲存失敗」。送出的一律是意見，不會直接改資料，也不算站長裁定。
 */
export default function SuggestBox({
  draftKey,
  target,
  placeholder,
  githubUrl,
  extraText,
  canSend = true,
  allowText = true,
  sendLabel = '送出意見',
  onSent,
}: {
  /** 草稿的鍵（同一個鍵 = 同一份草稿）。 */
  draftKey: string;
  /** 送出時才算（例如修正動作、另一個局號）。 */
  target: () => SuggestionTarget | null;
  placeholder?: string;
  /** 後端還沒上線時改到這裡留言。 */
  githubUrl?: string;
  /** 加在內文前面的說明（例如「動作：這局不要記」）；可以沒有內文只送這個。 */
  extraText?: string;
  canSend?: boolean;
  /** false = 只送 `extraText`（例如座位寫錯：只用局號與座位，不讓人打名字）。 */
  allowText?: boolean;
  sendLabel?: string;
  onSent?: (s: Suggestion) => void;
}): JSX.Element {
  const [text, setText] = useState<string>(() => loadDrafts()[draftKey] ?? '');
  const [state, setState] = useState<SaveState>(() => (loadDrafts()[draftKey] ? { kind: 'dirty' } : { kind: 'idle' }));
  const [fallback, setFallback] = useState(false);
  const [posted, setPosted] = useState<string | null>(null);

  useEffect(() => {
    const drafts = loadDrafts();
    if (text) drafts[draftKey] = text; else delete drafts[draftKey];
    saveDrafts(drafts);
  }, [draftKey, text]);

  const body = [extraText?.trim(), allowText ? cleanSuggestion(text) : ''].filter(Boolean).join('\n');
  const tooLong = body.length > SUGGESTION_MAX_CHARS;
  const link = allowText && hasLink(text);

  const send = async (): Promise<void> => {
    const t = target();
    if (!t || !body || tooLong || link || state.kind === 'saving') return;
    setState({ kind: 'saving' });
    try {
      const s = await postSuggestion({ target: t, text: body, clientId: `${draftKey}:${Date.now()}` });
      if (allowText) setText('');
      setPosted(s.commentUrl ?? null);
      setState({ kind: 'saved', at: s.createdAt, detail: s.commentUrl ? '已留言到 GitHub' : '排進待處理' });
      setFallback(false);
      onSent?.(s);
    } catch (err) {
      const e = err instanceof SiteConsoleError ? err : null;
      setState({ kind: 'failed', reason: e?.message ?? '請再試一次' });
      setFallback(Boolean(githubUrl) && (!e || e.status === 0 || e.status === 404 || e.status >= 500));
    }
  };

  const label = saveStateLabel(state);
  return (
    <div className="space-y-1.5">
      {allowText && <textarea
        value={text}
        onChange={(e) => { setText(e.target.value); setState({ kind: e.target.value ? 'dirty' : 'idle' }); }}
        rows={3}
        maxLength={SUGGESTION_MAX_CHARS + 200}
        placeholder={placeholder ?? '你的意見（例如：建議選哪個、為什麼）'}
        className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-amber-400 focus:outline-none"
      />}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => { void send(); }}
          disabled={!canSend || !body || tooLong || link || state.kind === 'saving'}
          className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-black hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Send size={12} />{sendLabel}
        </button>
        {label && (
          <span className={`text-xs ${state.kind === 'failed' ? 'text-rose-300' : state.kind === 'saved' ? 'text-emerald-300' : 'text-zinc-400'}`} role="status">
            {label}
          </span>
        )}
        {posted && (
          <a href={posted} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-xs text-indigo-300 underline">
            看留言<ExternalLink size={11} />
          </a>
        )}
        {tooLong && <span className="text-xs text-rose-300">太長了（最多 {SUGGESTION_MAX_CHARS} 字）</span>}
        {link && <span className="text-xs text-rose-300">請不要貼連結</span>}
      </div>
      {fallback && githubUrl && (
        <p className="text-xs text-zinc-400">
          也可以把上面的字複製到 GitHub 留言：
          <a href={githubUrl} target="_blank" rel="noopener noreferrer" className="ml-1 text-indigo-300 underline">打開這張 Issue</a>
        </p>
      )}
      <p className="text-[11px] leading-relaxed text-zinc-500">送出的是意見，不會直接改資料；站長看過、裁定後才會套用。</p>
    </div>
  );
}
