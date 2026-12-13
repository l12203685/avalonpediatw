/**
 * 單機練習局完場「文字牌譜與角色答案」匯出與 AI 學習紀錄狀態卡（Issue #238）。
 *
 * 功能：
 * - 一鍵複製文字牌譜：預設是牌譜紀錄同一套簡寫（站長 2026-12-02），可切到「詳細版」（逐派贊成／反對）
 * - 下載 `.txt` 保存本局紀錄
 * - 牌譜圖（全站共用的 RecordSheet，跟牌譜紀錄、每日一題同一套）
 * - 可展開／收合文字預覽（簡寫版照記號上色；390px 手機版自動換行不溢位）
 * - 明確顯示「已收錄至 AI 學習紀錄」狀態與檢視連結（前往 AI 騎士團對局頁）
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Sparkles,
} from 'lucide-react';
import type { Room } from '@avalon/shared';
import '../../i18n/practice';
import { PRACTICE_NS } from '../../i18n/practice';
import type { PracticeSeatInfo } from '../../services/practice';
import { useGameStore } from '../../store/gameStore';
import { usePracticeStore } from '../../store/practiceStore';
import { practiceHistoryHash } from '../../utils/practiceLinks';
import {
  buildPracticeReplayFilename,
  formatPracticeReplayDetailText,
  formatPracticeReplayText,
  getPracticeOutcomeSummary,
  practiceRecordGame,
} from '../../utils/practiceReplayText';
import { seatOf } from '../../utils/seatDisplay';
import { seatChar } from '../../utils/recordAdapters';
import { RecordSheet } from '../records/RecordSheet';
import { RecordTextBlock } from '../records/RecordTextLine';

interface Props {
  room: Room;
  currentPlayerId: string;
  seats?: ReadonlyArray<PracticeSeatInfo>;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below when Clipboard API is blocked (e.g. non-secure context)
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function downloadTextFile(filename: string, content: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
    return false;
  }
  try {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

export default function PracticeReplayExportCard({
  room,
  currentPlayerId,
  seats,
}: Props): JSX.Element {
  const { t } = useTranslation(PRACTICE_NS);
  const [expanded, setExpanded] = useState(false);
  const [detailed, setDetailed] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [saved, setSaved] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => (): void => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
  }, []);

  const outcome = useMemo(() => getPracticeOutcomeSummary(room), [room]);
  const record = useMemo(() => practiceRecordGame(room), [room]);
  const mySeat = seatOf(currentPlayerId, room.players);
  const replayText = useMemo(
    () => (detailed
      ? formatPracticeReplayDetailText(room, { currentPlayerId, seats })
      : formatPracticeReplayText(room, { currentPlayerId })),
    [room, currentPlayerId, seats, detailed],
  );

  const handleCopy = async (): Promise<void> => {
    const ok = await copyTextToClipboard(replayText);
    setCopyState(ok ? 'copied' : 'failed');
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopyState('idle'), 2500);
  };

  const handleDownload = (): void => {
    const filename = buildPracticeReplayFilename(room);
    const ok = downloadTextFile(filename, replayText);
    if (ok) {
      setSaved(true);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => setSaved(false), 2500);
    }
  };

  // 練習局打完都存進「我的練習局」（PracticeHistoryStore，#253）；有讀取碼就直接開這一局。
  const historyKey = usePracticeStore((s) => s.traces[room.id]?.history?.key);
  const historyHash = practiceHistoryHash(room.id, historyKey);

  const handleOpenPracticeHistory = (e: React.MouseEvent<HTMLAnchorElement>): void => {
    e.preventDefault();
    useGameStore.getState().setRoom(null);
    useGameStore.getState().setGameState('practice');
    usePracticeStore.getState().openHistory(historyKey ? { id: room.id, key: historyKey } : null);
  };

  const outcomeTone = outcome.winner === 'evil'
    ? 'border-rose-600/70 bg-rose-950/60 text-rose-200'
    : outcome.winner === 'good'
      ? 'border-sky-600/70 bg-sky-950/60 text-sky-200'
      : 'border-zinc-700 bg-zinc-800 text-zinc-200';

  return (
    <section
      data-testid="practice-replay-export"
      className="rounded-lg border border-emerald-700/60 bg-zinc-900/85 p-3 space-y-2.5 min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-white min-w-0">
          <FileText size={15} className="shrink-0 text-emerald-300" />
          <span className="truncate">{t('replayExport.title')}</span>
        </h3>
        <span
          data-testid="practice-replay-outcome"
          className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${outcomeTone}`}
        >
          {outcome.shortLabel}
        </span>
      </div>

      <RecordSheet game={record} toggles highlightSeat={mySeat > 0 ? seatChar(mySeat) : undefined} />

      {/* 操作列：390px 手機版自動折行不溢位 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => { void handleCopy(); }}
          data-testid="practice-copy-replay"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors ${
            copyState === 'copied'
              ? 'border-emerald-400 bg-emerald-500/30 text-emerald-100'
              : copyState === 'failed'
                ? 'border-rose-500 bg-rose-950/60 text-rose-200'
                : 'border-emerald-500 bg-emerald-600/85 text-white hover:bg-emerald-500'
          }`}
        >
          {copyState === 'copied' ? <Check size={14} className="shrink-0" /> : <Copy size={14} className="shrink-0" />}
          <span>
            {copyState === 'copied'
              ? t('replayExport.copied')
              : copyState === 'failed'
                ? t('replayExport.copyFailed')
                : t('replayExport.copyButton')}
          </span>
        </button>

        <button
          type="button"
          onClick={handleDownload}
          data-testid="practice-download-replay"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
            saved
              ? 'border-emerald-500/80 bg-emerald-950/60 text-emerald-200'
              : 'border-zinc-600 bg-zinc-800/80 text-zinc-100 hover:bg-zinc-700/80'
          }`}
        >
          {saved ? <Check size={14} className="shrink-0" /> : <Download size={14} className="shrink-0" />}
          <span>{saved ? t('replayExport.saved') : t('replayExport.saveButton')}</span>
        </button>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls="practice-replay-text-preview"
          data-testid="practice-toggle-replay-preview"
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800"
        >
          <span>{expanded ? t('replayExport.hidePreview') : t('replayExport.showPreview')}</span>
          {expanded ? <ChevronUp size={14} className="shrink-0" /> : <ChevronDown size={14} className="shrink-0" />}
        </button>

        <button
          type="button"
          onClick={() => setDetailed((v) => !v)}
          aria-pressed={detailed}
          data-testid="practice-toggle-replay-detail"
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
            detailed
              ? 'border-emerald-600/70 bg-emerald-950/50 text-emerald-100'
              : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
          }`}
        >
          {detailed ? t('replayExport.compactToggle') : t('replayExport.detailToggle')}
        </button>
      </div>

      {/* 可展開／預覽的純文字牌譜與角色答案 */}
      {expanded && (
        <pre
          id="practice-replay-text-preview"
          data-testid="practice-replay-preview"
          className="max-h-72 overflow-y-auto overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-zinc-800 bg-black/75 p-2.5 font-mono text-[11px] leading-relaxed text-zinc-200 select-all"
        >
          {detailed ? replayText : <RecordTextBlock text={replayText} seats={record.seats} />}
        </pre>
      )}

      {/* 已收錄至 AI 學習紀錄狀態與檢視連結 */}
      <div
        data-testid="practice-learning-status"
        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-800/60 bg-emerald-950/35 px-2.5 py-2 text-[11px] leading-relaxed"
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="inline-flex items-center gap-1 font-semibold text-emerald-200">
            <Sparkles size={12} className="shrink-0 text-emerald-300" />
            <span>{t('replayExport.learningRecordedBadge')}</span>
          </p>
        </div>
        <a
          href={historyHash}
          onClick={handleOpenPracticeHistory}
          data-testid="practice-learning-link"
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-600/70 bg-emerald-900/40 px-2.5 py-1 font-semibold text-emerald-100 hover:bg-emerald-800/60"
        >
          <span>{t('replayExport.viewLearningLink')}</span>
          <ExternalLink size={12} className="shrink-0" />
        </a>
      </div>
    </section>
  );
}
