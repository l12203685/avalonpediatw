import { useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { OWNER_LOGIN, issueUrl, loadDrafts, saveDrafts } from '../../utils/siteConsole';
import { tx } from '../../i18n/tx';

/**
 * 送意見到 GitHub 的小框（百科主控台、牌譜紀錄的「有問題的局」共用）。網站自己不收意見、沒有伺服器金鑰：
 * 站長 2026-12-02：「我覺得這樣好了 要回覆意見的可以登入 github 這樣就可以跟AI協作/AI騎士 全部綁定在一起 對方也可以fork 這個專案?」
 *
 *   - 已經有 Issue（站長決定、問題牌譜那組）：打開那張 Issue＋給人複製預先寫好的留言（GitHub 不能預先帶入留言）。
 *   - 還沒有 Issue：打開帶入好的新 Issue 表單（.github/ISSUE_TEMPLATE）；網址太長帶不進去的欄位，畫面上給人複製。
 *
 * 還沒送出的字存在這台裝置（重新整理還在）；開了 GitHub 不代表送出了，所以字不會自動清掉。
 */
export type GithubTarget =
  | { kind: 'comment'; issue: number; comment: (text: string) => string }
  | { kind: 'new'; open: (text: string) => { url: string; dropped: string[] }; copy: (text: string) => string };

export default function SuggestBox({
  draftKey,
  target,
  placeholder,
  canSend = true,
  allowText = true,
  sendLabel,
}: {
  /** 草稿的鍵（同一個鍵 = 同一份草稿）。 */
  draftKey: string;
  target: GithubTarget;
  placeholder?: string;
  canSend?: boolean;
  /** false = 不給打字（例如座位寫錯：只用局號與座位，不讓人在公開的地方打名字）。 */
  allowText?: boolean;
  sendLabel?: string;
}): JSX.Element {
  const [text, setText] = useState<string>(() => (allowText ? loadDrafts()[draftKey] ?? '' : ''));
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const preview = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!allowText) return;
    const drafts = loadDrafts();
    if (text) drafts[draftKey] = text; else delete drafts[draftKey];
    saveDrafts(drafts);
  }, [draftKey, text, allowText]);

  const isComment = target.kind === 'comment';
  const issueNo = target.kind === 'comment' ? target.issue : 0;
  const opened = target.kind === 'new' ? target.open(text) : null;
  const copyText = target.kind === 'comment' ? target.comment(text) : opened && opened.dropped.length ? target.copy(text) : '';
  const href = target.kind === 'comment' ? issueUrl(target.issue) : opened?.url ?? '';
  const ready = canSend && (!isComment || Boolean(copyText));

  const copy = (): void => {
    if (!copyText) return;
    const fail = (): void => { setCopied('fail'); preview.current?.select(); };
    try {
      void navigator.clipboard.writeText(copyText).then(() => setCopied('ok'), fail);
    } catch {
      fail();
    }
  };

  const btn = 'inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-semibold';
  return (
    <div className="space-y-1.5" data-testid="github-feedback">
      {allowText && (
        <textarea
          value={text}
          onChange={(e) => { setText(e.target.value); setCopied(null); }}
          rows={3}
          maxLength={3000}
          placeholder={placeholder ?? tx('你的意見（例如：建議選哪個、為什麼）')}
          className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-amber-400 focus:outline-none"
        />
      )}
      {copyText && (
        <div className="space-y-1">
          <p className="text-[11px] text-zinc-400">
            {isComment ? tx`要貼到 #${issueNo} 的留言（GitHub 不能先幫你填好，請複製後貼上）：` : tx('這段太長、帶不進表單，請複製後貼到表單的「補充」：')}
          </p>
          <textarea
            ref={preview}
            readOnly
            value={copyText}
            rows={Math.min(6, copyText.split('\n').length + 1)}
            onFocus={(e) => e.currentTarget.select()}
            aria-label={tx('預先寫好的留言')}
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-200"
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {copyText && (
          <button type="button" onClick={copy} disabled={!ready} className={`${btn} border border-zinc-600 text-zinc-100 hover:border-amber-400 disabled:cursor-not-allowed disabled:opacity-40`}>
            <Copy size={12} />{tx('複製')}
          </button>
        )}
        <a
          href={ready ? href : undefined}
          target="_blank"
          rel="noopener noreferrer"
          aria-disabled={!ready}
          onClick={(e) => { if (!ready) { e.preventDefault(); return; } copy(); }}
          className={`${btn} bg-amber-500 text-black hover:bg-amber-400 ${ready ? '' : 'pointer-events-none opacity-40'}`}
        >
          <ExternalLink size={12} />{sendLabel ?? (isComment ? tx`複製並打開 #${issueNo} 留言` : tx('到 GitHub 開新 Issue'))}
        </a>
        {copied === 'ok' && <span className="text-xs text-emerald-300" role="status">{tx('已複製，到 GitHub 貼上就好')}</span>}
        {copied === 'fail' && <span className="text-xs text-amber-300" role="status">{tx('沒辦法自動複製，上面的字已選好，請自己複製')}</span>}
      </div>
      <p className="text-[11px] leading-relaxed text-zinc-500">
        {tx`要先登入 GitHub（免費註冊）。用你自己的帳號送，大家都看得到，請不要寫玩家名字。這是意見：只有站長本人（${OWNER_LOGIN}）寫「站長裁定：」的留言才算決定。`}
      </p>
    </div>
  );
}
