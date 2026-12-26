/**
 * 一步 AI 決策的卡片（全站同一套）：練習局局後回顧、百科AI 對局回顧、我的騎士頁都用這個。
 * 標頭「種類｜座位 角色｜→ 動作｜標記｜第幾局」，下面是理由（PracticeEntryReason），再下面是「這步怪怪的」或各頁自己的按鈕。
 */
import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, Flag, Loader2 } from 'lucide-react';
import { teamTone } from '../../utils/reviewTeamTone';
import type { ReasonFields } from '../../utils/practiceReasonView';
import PracticeEntryReason from './PracticeEntryReason';
import { actionErrorText } from '../../utils/loadError';

export interface DecisionFlag {
  flagged: boolean;
  /** 不能回饋：打開只顯示這句。 */
  unavailable?: string | null;
  buttonTestId: string;
  labels: { button: string; flagged: string; placeholder: string; send: string; sending: string; cancel: string };
  /** 送出按鈕旁的小字。 */
  hint?: string;
  onSend: (note: string) => Promise<{ ok: boolean; text: string }>;
}

export interface DecisionCardProps {
  testId: string;
  team?: 'good' | 'evil' | null;
  /** 種類（投票、派隊…）。 */
  tag: string;
  who: string;
  whoNote?: string;
  action: string;
  badges?: ReactNode;
  /** 第幾局第幾次。 */
  where?: string;
  reason: ReasonFields;
  /** 給了就是理由預設收起，按標頭的「理由」打開。 */
  reasonToggle?: { open: boolean; onToggle: () => void; label: string; testId?: string; reasonTestId?: string };
  flag?: DecisionFlag;
  children?: ReactNode;
}

export default function DecisionCard({ testId, team, tag, who, whoNote, action, badges, where, reason, reasonToggle, flag, children }: DecisionCardProps): JSX.Element {
  const showReason = !reasonToggle || reasonToggle.open;
  return (
    <article data-testid={testId} className={`rounded-md border px-2.5 py-2 space-y-1 ${teamTone(team)}`}>
      <header className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="rounded bg-black/40 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-200">{tag}</span>
        <span className="font-bold">{who}</span>
        {whoNote && <span className="text-[10px] text-zinc-300">{whoNote}</span>}
        <span className="text-white font-semibold">→ {action}</span>
        {badges}
        {where && <span className="text-[10px] text-zinc-400">{where}</span>}
        {reasonToggle && (
          <button
            type="button"
            onClick={reasonToggle.onToggle}
            aria-expanded={reasonToggle.open}
            className="ml-auto inline-flex items-center gap-0.5 text-[11px] text-zinc-400 hover:text-zinc-200"
            data-testid={reasonToggle.testId ?? 'decision-reason-toggle'}
          >
            {reasonToggle.label}{reasonToggle.open ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
          </button>
        )}
      </header>
      {showReason && (
        <div className={reasonToggle ? 'space-y-1 border-l border-zinc-700 pl-2' : 'space-y-1'} data-testid={reasonToggle?.reasonTestId ?? 'decision-reason'}>
          <PracticeEntryReason entry={reason} />
        </div>
      )}
      {flag && <FlagRow flag={flag} />}
      {children}
    </article>
  );
}

function FlagRow({ flag }: { flag: DecisionFlag }): JSX.Element {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const { labels } = flag;

  const send = async (): Promise<void> => {
    if (sending) return;
    setSending(true);
    setMessage(null);
    try {
      const res = await flag.onSend(note.trim());
      setMessage(res);
      if (res.ok) setOpen(false);
    } catch (err) {
      setMessage({ ok: false, text: actionErrorText(err) });
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {flag.flagged ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300"><Check size={12} />{labels.flagged}</span>
        ) : (
          <button
            type="button"
            onClick={() => { setOpen((v) => !v); setMessage(null); }}
            data-testid={flag.buttonTestId}
            className="inline-flex items-center gap-1 rounded border border-amber-600/70 bg-amber-950/40 px-2 py-0.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-900/50"
          >
            <Flag size={12} />{labels.button}
          </button>
        )}
        {message && <span className={`text-[11px] ${message.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{message.text}</span>}
      </div>
      {open && !flag.flagged && (
        flag.unavailable ? (
          <p className="pt-1 text-[11px] text-amber-300/90">{flag.unavailable}</p>
        ) : (
          <div className="space-y-1.5 pt-1">
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 500))}
              maxLength={500}
              rows={2}
              placeholder={labels.placeholder}
              className="w-full rounded border border-zinc-700 bg-black/70 px-2 py-1 text-[12px] text-white placeholder-zinc-500 focus:outline-none focus:border-zinc-400"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={sending}
                onClick={() => { void send(); }}
                className="inline-flex items-center gap-1 rounded bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-black hover:bg-amber-400 disabled:opacity-60"
              >
                {sending ? <Loader2 size={12} className="animate-spin" /> : <Flag size={12} />}
                {sending ? labels.sending : labels.send}
              </button>
              <button type="button" onClick={() => setOpen(false)} className="rounded border border-zinc-600 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800">
                {labels.cancel}
              </button>
              {flag.hint && <span className="text-[10px] text-zinc-500">{flag.hint}</span>}
            </div>
          </div>
        )
      )}
    </>
  );
}
