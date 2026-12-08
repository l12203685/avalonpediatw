import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FilterChip, SeatChip } from '../ReviewChips';
import {
  SEVERITY_ORDER,
  collectMomentWikiRefs,
  countDiagnosticsBySeverity,
  filterDiagnostics,
  formatDeltaWinRate,
  formatSeatLabel,
  getMomentKey,
  getSeverityMeta,
  resolveWikiHref,
  roleToTeam,
  selectDrillCommand,
  selectGenericDrillCommand,
  type DiagnosedReviewMoment,
  type DiagnosticFilter,
  type DiagnosticPlatform,
  type DiagnosticWikiRef,
} from '../../utils/reviewDiagnosticsView';

export interface ReviewDiagnosticsCardProps {
  /** 後端 reviewDiagnostics.ts 產出的復盤診斷關鍵手清單。 */
  moments: readonly DiagnosedReviewMoment[];
  /** 可選後端診斷摘要文字（對應 ReviewDiagnosticsResult.summary）。 */
  summary?: string;
  /** 可選已評估事件筆數（對應 ReviewDiagnosticsResult.evaluatedCount）。 */
  evaluatedCount?: number;
  /** 預設複製指令平台（LINE 或 Discord）。 */
  defaultPlatform?: DiagnosticPlatform;
  /** 自訂百科開啟回呼；未提供時使用原生 #wiki=wiki-NNN 錨點跳轉。 */
  onOpenWiki?: (ref: DiagnosticWikiRef) => void;
  /** 自訂複製動作（利於測試或特殊環境覆寫）。 */
  onCopyCommand?: (
    command: string,
    moment: DiagnosedReviewMoment,
    platform: DiagnosticPlatform,
  ) => void | Promise<void>;
  className?: string;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below when clipboard permission is unavailable
    }
  }
  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}

export function ReviewDiagnosticsCard({
  moments,
  summary,
  evaluatedCount,
  defaultPlatform = 'line',
  onOpenWiki,
  onCopyCommand,
  className = '',
}: ReviewDiagnosticsCardProps): JSX.Element {
  const headingId = useId();
  const [filter, setFilter] = useState<DiagnosticFilter>('all');
  const [platform, setPlatform] = useState<DiagnosticPlatform>(defaultPlatform);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyStatusMessage, setCopyStatusMessage] = useState<string>('');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return (): void => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const counts = useMemo(() => countDiagnosticsBySeverity(moments), [moments]);
  const visibleMoments = useMemo(() => filterDiagnostics(moments, filter), [moments, filter]);

  const toggleExpand = (key: string): void => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleCopy = async (
    moment: DiagnosedReviewMoment,
    command: string,
    targetKey: string,
  ): Promise<void> => {
    let succeeded = false;
    if (onCopyCommand) {
      try {
        await onCopyCommand(command, moment, platform);
        succeeded = true;
      } catch {
        succeeded = false;
      }
    } else {
      succeeded = await copyTextToClipboard(command);
    }

    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }

    if (succeeded) {
      setCopiedKey(targetKey);
      setCopyStatusMessage(`已複製 ${platform === 'discord' ? 'Discord' : 'LINE'} 模擬瓦指令`);
      copyTimerRef.current = setTimeout(() => {
        setCopiedKey(null);
      }, 2200);
    } else {
      setCopiedKey(null);
      setCopyStatusMessage('複製失敗，請手動選取指令文字複製');
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      className={`w-full max-w-full overflow-x-hidden rounded-2xl border border-zinc-800 bg-zinc-950/95 p-3.5 text-zinc-100 shadow-lg sm:p-5 ${className}`}
    >
      {/* 標題與總覽列 */}
      <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-zinc-800 pb-3">
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="text-base font-bold tracking-tight text-zinc-50 sm:text-lg">
            復盤關鍵診斷
          </h2>
          <p className="mt-0.5 text-xs text-zinc-300">
            {summary?.trim() || '標記高影響力決策轉折點，對照百科攻略並一鍵重練模擬瓦。'}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {typeof evaluatedCount === 'number' && Number.isFinite(evaluatedCount) && (
            <span className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-semibold text-zinc-200">
              <span>已評估</span>
              <span className="font-mono">{evaluatedCount}</span>
              <span>手</span>
            </span>
          )}

          {/* LINE / Discord 指令格式切換 */}
          <div
            role="group"
            aria-label="模擬瓦指令平台切換"
            className="inline-flex rounded-full border border-zinc-700 bg-zinc-900 p-0.5"
          >
            <button
              type="button"
              aria-pressed={platform === 'line'}
              aria-label="切換為 LINE 模擬瓦指令格式"
              onClick={(): void => setPlatform('line')}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                platform === 'line'
                  ? 'bg-emerald-500 text-zinc-950'
                  : 'text-zinc-300 hover:text-zinc-100'
              }`}
            >
              LINE
            </button>
            <button
              type="button"
              aria-pressed={platform === 'discord'}
              aria-label="切換為 Discord 模擬瓦指令格式"
              onClick={(): void => setPlatform('discord')}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                platform === 'discord'
                  ? 'bg-indigo-400 text-zinc-950'
                  : 'text-zinc-300 hover:text-zinc-100'
              }`}
            >
              Discord
            </button>
          </div>
        </div>
      </div>

      {/* 嚴重度篩選列 */}
      <div
        role="group"
        aria-label="依嚴重度篩選診斷項目"
        className="mt-3 flex flex-wrap items-center gap-1.5"
      >
        <FilterChip active={filter === 'all'} onClick={(): void => setFilter('all')}>
          全部 ({moments.length})
        </FilterChip>
        {SEVERITY_ORDER.map((severity) => {
          const meta = getSeverityMeta(severity);
          return (
            <FilterChip
              key={severity}
              active={filter === severity}
              onClick={(): void => setFilter(severity)}
            >
              {meta.symbol} {meta.label} ({counts[severity]})
            </FilterChip>
          );
        })}
      </div>

      {/* 無障礙複製狀態播報 */}
      <div className="sr-only" aria-live="polite" role="status">
        {copyStatusMessage}
      </div>

      {/* 內容列表或空狀態 */}
      {moments.length === 0 ? (
        <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-900/70 px-4 py-6 text-center">
          <p className="text-sm font-medium text-zinc-100">沒有診斷資料</p>
          {summary?.trim() && (
            <p className="mt-1 text-xs text-zinc-300">{summary.trim()}</p>
          )}
        </div>
      ) : visibleMoments.length === 0 ? (
        <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-900/70 px-4 py-5 text-center">
          <p className="text-sm text-zinc-200">目前篩選條件下沒有符合的診斷項目。</p>
          <button
            type="button"
            onClick={(): void => setFilter('all')}
            aria-label="顯示全部診斷項目"
            className="mt-2.5 rounded-lg border border-zinc-600 bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-100 hover:bg-zinc-700"
          >
            顯示全部項目
          </button>
        </div>
      ) : (
        <ul className="mt-3.5 space-y-3" aria-label="關鍵失誤清單">
          {visibleMoments.map((moment) => {
            const key = getMomentKey(moment);
            const meta = getSeverityMeta(moment.severity);
            const severityText = moment.severityLabel || meta.label;
            const isExpanded = Boolean(expandedKeys[key]);
            const detailId = `${headingId}-detail-${key}`;
            const deltaText = formatDeltaWinRate(moment.deltaWinRate);
            const seatLabel = moment.seatLabel || formatSeatLabel(moment.seat);
            const team = roleToTeam(moment.role);
            const wikiRefs = collectMomentWikiRefs(moment);
            const primaryDrillCommand = selectDrillCommand(moment.drill, platform);
            const genericDrillCommand = selectGenericDrillCommand(moment.drill, platform);
            const primaryCopyKey = `${key}:primary`;
            const genericCopyKey = `${key}:generic`;
            const isPrimaryCopied = copiedKey === primaryCopyKey;
            const isGenericCopied = copiedKey === genericCopyKey;

            return (
              <li
                key={key}
                className={`min-w-0 rounded-xl border bg-zinc-900/85 p-3 sm:p-4 ${meta.borderClass}`}
              >
                {/* 上排：嚴重度、階段、座位角色與勝率落差徽章 */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                    >
                      <span className="font-mono" aria-hidden="true">
                        {meta.symbol}
                      </span>
                      <span>{severityText}</span>
                    </span>

                    <span className="inline-flex shrink-0 items-center rounded-full border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[11px] font-semibold text-zinc-200">
                      {moment.stageLabel}
                    </span>

                    <SeatChip seat={moment.seat} team={team} marked={false}>
                      <span className="whitespace-nowrap">
                        家{moment.roleLabel ? ` ${moment.roleLabel}` : ''}
                      </span>
                    </SeatChip>
                  </div>

                  <span
                    className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold ${meta.deltaClass}`}
                    aria-label={`勝率落差 ${deltaText}`}
                  >
                    勝率 {deltaText}
                  </span>
                </div>

                {/* 失誤類型標題與白話診斷 */}
                <div className="mt-2.5 min-w-0">
                  <h3 className="break-words text-sm font-bold text-zinc-50 sm:text-[15px]">
                    {moment.mistakeLabel}
                  </h3>
                  <p className="mt-1 break-words text-xs leading-relaxed text-zinc-200 sm:text-sm">
                    {moment.diagnosis}
                  </p>
                </div>

                {/* 可展開修正建議區 */}
                {moment.actionableTip && (
                  <div className="mt-2.5">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      aria-controls={detailId}
                      aria-label={`${isExpanded ? '收合' : '展開'} ${seatLabel} ${moment.mistakeLabel} 的修正建議`}
                      onClick={(): void => toggleExpand(key)}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800 hover:text-zinc-50"
                    >
                      <span>{isExpanded ? '收合修正建議' : '展開修正建議'}</span>
                      <span aria-hidden="true">{isExpanded ? '▲' : '▼'}</span>
                    </button>

                    {isExpanded && (
                      <div
                        id={detailId}
                        className="mt-2 rounded-lg border border-emerald-700/50 bg-emerald-950/35 p-2.5 text-xs text-emerald-50"
                      >
                        <p className="text-[11px] font-semibold text-emerald-200">修正建議</p>
                        <p className="mt-1 break-words leading-relaxed">{moment.actionableTip}</p>
                      </div>
                    )}
                  </div>
                )}

                {/* 底部操作列：主百科＋相關百科連結 + 模擬瓦一鍵複製 */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/90 pt-2.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {wikiRefs.map((ref, idx) => {
                      const href = resolveWikiHref(ref);
                      const isPrimary = idx === 0;
                      return (
                        <a
                          key={`${key}-${ref.id}`}
                          href={href}
                          onClick={(e): void => {
                            if (onOpenWiki) {
                              e.preventDefault();
                              onOpenWiki(ref);
                            }
                          }}
                          aria-label={`前往阿瓦隆百科：${ref.title}（${href}）`}
                          className={`inline-flex max-w-full items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                            isPrimary
                              ? 'border-sky-500/60 bg-sky-950/70 text-sky-100 hover:bg-sky-900/80'
                              : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800'
                          }`}
                        >
                          <span className="truncate">
                            {isPrimary ? `百科：${ref.title}` : ref.title}
                          </span>
                          <span aria-hidden="true" className="shrink-0">
                            ↗
                          </span>
                        </a>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={(): void => {
                      void handleCopy(moment, primaryDrillCommand, primaryCopyKey);
                    }}
                    aria-label={`複製 ${platform === 'discord' ? 'Discord' : 'LINE'} 模擬瓦指令：${primaryDrillCommand}`}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                      isPrimaryCopied
                        ? 'border-emerald-400 bg-emerald-900/80 text-emerald-50'
                        : 'border-zinc-600 bg-zinc-800 text-zinc-100 hover:border-zinc-400 hover:bg-zinc-700'
                    }`}
                  >
                    <span>
                      {isPrimaryCopied
                        ? '已複製 /模擬 指令'
                        : moment.drill.label || `複製 ${platform === 'discord' ? 'Discord' : 'LINE'} /模擬`}
                    </span>
                  </button>
                </div>

                {/* 主指令預覽（390px 手機版自動折行不溢位） */}
                <p className="mt-2 break-all rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px] text-zinc-300">
                  {primaryDrillCommand}
                </p>

                {/* 可選通用同題型練習指令 */}
                {genericDrillCommand && genericDrillCommand !== primaryDrillCommand && (
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-950/70 px-2.5 py-1.5">
                    <span className="min-w-0 break-all font-mono text-[11px] text-zinc-400">
                      通用同題型：{genericDrillCommand}
                    </span>
                    <button
                      type="button"
                      onClick={(): void => {
                        void handleCopy(moment, genericDrillCommand, genericCopyKey);
                      }}
                      aria-label={`複製 ${platform === 'discord' ? 'Discord' : 'LINE'} 通用同題型模擬瓦指令：${genericDrillCommand}`}
                      className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                        isGenericCopied
                          ? 'border-emerald-400 bg-emerald-900/80 text-emerald-50'
                          : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800'
                      }`}
                    >
                      {isGenericCopied ? '已複製' : '複製通用題'}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default ReviewDiagnosticsCard;
