import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dumbbell, Loader2 } from 'lucide-react';
import '../../i18n/aiKnights';
import { AI_KNIGHTS_NS } from '../../i18n/aiKnights';
import { getStoredToken } from '../../services/socket';
import HelpLink from '../HelpLink';
import {
  fetchMyKnight,
  setKnightPractice,
  startKnightPracticeRefit,
  type MyKnightPracticeStatus,
} from '../../services/myKnight';
import { actionErrorText } from '../../utils/loadError';
import { tx, txLocale } from '../../i18n/tx';

function fmt(ms: number | string | null | undefined): string {
  if (ms === null || ms === undefined) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(txLocale() === 'en' ? 'en' : 'zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * 我的騎士頁：「用我的練習局訓練我的 AI騎士」（站長 2026-12-03；預設關）。
 * 一個開關、一個「用我的練習局更新」按鈕、上一次的結果，加三句白話說明（用什麼、只用自己的座位、怎麼關／刪）。
 * 伺服器：PUT /api/knights/me/practice、POST /api/knights/me/practice/refit（背景跑，這裡每 4 秒重新讀一次狀態）。
 */
export default function PracticeTrainCard({ initial }: { initial: MyKnightPracticeStatus }): JSX.Element {
  const { t } = useTranslation(AI_KNIGHTS_NS);
  const [status, setStatus] = useState<MyKnightPracticeStatus>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const polls = useRef(0);

  useEffect(() => setStatus(initial), [initial]);

  // 更新中：每 4 秒重新讀一次，最多 3 分鐘。
  useEffect(() => {
    if (!status.running) { polls.current = 0; return undefined; }
    const timer = window.setTimeout(() => {
      const token = getStoredToken();
      if (!token || polls.current > 45) return;
      polls.current += 1;
      fetchMyKnight(token)
        .then((res) => { if (res.knight?.practice) setStatus(res.knight.practice); })
        .catch(() => undefined);
    }, 4000);
    return (): void => window.clearTimeout(timer);
  }, [status]);

  const toggle = async (): Promise<void> => {
    const token = getStoredToken();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await setKnightPractice(token, !status.enabled);
      setStatus(res.practice);
    } catch (err) {
      setError(actionErrorText(err, tx('沒有存成功')));
    } finally {
      setBusy(false);
    }
  };

  const refit = async (): Promise<void> => {
    const token = getStoredToken();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await startKnightPracticeRefit(token);
      setStatus({ ...res.practice, running: true });
    } catch (err) {
      setError(actionErrorText(err, tx('沒有開始')));
    } finally {
      setBusy(false);
    }
  };

  const last = status.last;
  const waiting = status.availableAt !== null && status.availableAt > Date.now();
  let lastText = t('train.lastNone');
  if (last?.note === 'tooFewGames') lastText = t('train.lastTooFew', { games: last.games, n: status.minGames });
  else if (last?.note) lastText = t('train.lastError');
  else if (last?.changed) lastText = t('train.lastChanged', { time: fmt(last.ranAt), games: last.games });
  else if (last) lastText = t('train.lastSame', { time: fmt(last.ranAt), games: last.games });

  return (
    <section className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4" data-testid="my-knight-train">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-bold text-zinc-100">
          <Dumbbell size={16} aria-hidden="true" className="flex-shrink-0 text-amber-300" />
          <span>{t('train.title')}</span>
        </h2>
        <button
          type="button"
          role="switch"
          aria-checked={status.enabled}
          aria-label={t('train.toggle')}
          disabled={busy || status.running}
          onClick={() => void toggle()}
          className={`inline-flex items-center gap-2 rounded-full border px-1 py-0.5 text-xs font-semibold disabled:opacity-60 ${status.enabled ? 'border-emerald-500/60 bg-emerald-950/60 text-emerald-200' : 'border-zinc-600 bg-zinc-950 text-zinc-400'}`}
          data-testid="my-knight-train-toggle"
        >
          <span className={`h-5 w-5 rounded-full ${status.enabled ? 'order-2 bg-emerald-400' : 'order-1 bg-zinc-600'}`} aria-hidden="true" />
          <span className={`px-1 ${status.enabled ? 'order-1' : 'order-2'}`}>{status.enabled ? t('train.on') : t('train.off')}</span>
        </button>
      </div>

      <p className="text-xs leading-relaxed text-zinc-300">{t('train.what')} <HelpLink anchor="help-knight-train" /></p>
      <p className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-2 text-[11px] leading-relaxed text-amber-100" data-testid="my-knight-train-public">
        {t('train.public')}
      </p>
      <p className="text-[11px] leading-relaxed text-zinc-400">{t('train.stop')}</p>

      {status.enabled && (
        <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950/70 p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void refit()}
              disabled={busy || status.running || waiting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-black hover:bg-amber-300 disabled:opacity-50"
              data-testid="my-knight-train-update"
            >
              {status.running ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Dumbbell size={14} aria-hidden="true" />}
              {status.running ? t('train.running') : t('train.update')}
            </button>
            <span className="text-[11px] text-zinc-500">
              {waiting ? t('train.nextAt', { time: fmt(status.availableAt) }) : t('train.needGames', { n: status.minGames })}
            </span>
          </div>
          {status.layer && status.games !== null && (
            <p className="text-xs text-emerald-300">{t('train.using', { games: status.games, time: fmt(status.fittedAt) })}</p>
          )}
          <p className="text-xs text-zinc-300" data-testid="my-knight-train-last">{lastText}</p>
          {last?.changed && last.changes.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-zinc-300">
              {last.changes.map((c) => <li key={c}>{c}</li>)}
            </ul>
          )}
        </div>
      )}
      {error && <p className="text-xs text-rose-300">{error}</p>}
    </section>
  );
}
