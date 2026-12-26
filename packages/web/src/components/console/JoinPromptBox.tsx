import { useEffect, useRef, useState } from 'react';
import { Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { START_NS } from '../../i18n/start';
import { fetchJoinPrompt } from '../../services/siteConsole';
import { REPO_URL } from '../../utils/siteConsole';

export const JOIN_PROMPT_URL = `${REPO_URL}/blob/main/docs/JOIN_PROMPT.md`;

/**
 * 「貼給 AI 的整段文字」：即時讀 docs/JOIN_PROMPT.md（網站不另存一份），附複製按鈕；讀不到就只留連結。
 * 首頁「一起做AI研究」用（原本也在百科主控台 pages/SiteConsolePage.tsx；主控台 2026-12-02 搬到 GitHub）。
 */
export default function JoinPromptBox({ rows = 7 }: { rows?: number }): JSX.Element {
  const { t } = useTranslation(START_NS);
  const [prompt, setPrompt] = useState<string | null | undefined>(undefined);
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let alive = true;
    void fetchJoinPrompt().then((p) => { if (alive) setPrompt(p); });
    return (): void => { alive = false; };
  }, []);
  if (prompt === undefined) return <p className="text-xs text-zinc-500">{t('prompt.loading')}</p>;
  if (prompt === null) {
    return (
      <p className="text-xs text-zinc-400">
        <a href={JOIN_PROMPT_URL} target="_blank" rel="noopener noreferrer" className="text-indigo-300 underline">{t('prompt.failed')}</a>
      </p>
    );
  }
  const copy = (): void => {
    const fail = (): void => { setCopied('fail'); box.current?.select(); };
    try { void navigator.clipboard.writeText(prompt).then(() => setCopied('ok'), fail); } catch { fail(); }
  };
  return (
    <div className="space-y-1.5">
      <textarea ref={box} readOnly value={prompt} rows={rows} onFocus={(e) => e.currentTarget.select()} aria-label={t('prompt.label')}
        className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs leading-relaxed text-zinc-200" />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={copy} data-testid="join-prompt-copy"
          className="inline-flex min-h-[40px] items-center gap-1 rounded-md bg-amber-500 px-3 py-1.5 text-sm font-semibold text-black hover:bg-amber-400">
          <Copy size={14} />{t('prompt.copy')}
        </button>
        {copied === 'ok' && <span className="text-xs text-emerald-300" role="status">{t('prompt.copied')}</span>}
        {copied === 'fail' && <span className="text-xs text-amber-300" role="status">{t('prompt.copyFailed')}</span>}
      </div>
    </div>
  );
}
