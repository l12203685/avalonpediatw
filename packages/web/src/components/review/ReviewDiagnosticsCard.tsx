import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FilterChip, SeatChip } from '../ReviewChips';
import {
  SEVERITY_ORDER,
  buildPracticeDrillCommand,
  buildWikiDeepLink,
  countDiagnosticsBySeverity,
  filterDiagnostics,
  formatSeatLabel,
  formatWinRateDelta,
  getSeverityMeta,
  type DiagnosticFilter,
  type DiagnosticPlatform,
  type ReviewDiagnosticItem,
} from '../../utils/reviewDiagnosticsView';

export interface ReviewDiagnosticsCardProps {
  /** 復盤診斷失誤清單。 */
  items: readonly ReviewDiagnosticItem[];
  /** 可選對局編號（組裝 /模擬 局號用）。 */
  gameId?: string;
  /** 可選整體準確度分數（0–100）。 */
  accuracyScore?: number;
  /** 預設複製指令平台（LINE 或 Discord）。 */
  defaultPlatform?: DiagnosticPlatform;
  /** 自訂百科開啟回呼；未提供時使用原生 #wiki=wiki-NNN 錨點跳轉。 */
  onOpenWiki?: (wikiId: string, section?: string) => void;
  /** 自訂複製動作（利於測試或特殊環境覆寫）。 */
  onCopyCommand?: (command: string, item: ReviewDiagnosticItem, platform: DiagnosticPlatform) => void | Promise<void>;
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
  items,
  gameId,
  accuracyScore,
  defaultPlatform = 'line',
  onOpenWiki,
  onCopyCommand,
  className = '',
}: ReviewDiagnosticsCardProps): JSX.Element {
  const headingId = useId();
  const [filter, setFilter] = useState<DiagnosticFilter>('all');
  const [platform, setPlatform] = useState<DiagnosticPlatform>(defaultPlatform);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyStatusMessage, setCopyStatusMessage] = useState<string>('');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return (): void => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const counts = useMemo(() => countDiagnosticsBySeverity(items), [items]);
  const visibleItems = useMemo(() => filterDiagnostics(items, filter), [items, filter]);

  const toggleExpand = (id: string): void => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopy = async (item: ReviewDiagnosticItem): Promise<void> => {
    const command = buildPracticeDrillCommand(item, { platform, gameId });
    let succeeded = false;
    if (onCopyCommand) {
      try {
        await onCopyCommand(command, item, platform);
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
      setCopiedId(item.id);
      setCopyStatusMessage(`已複製 ${platform === 'discord' ? 'Discord' : 'LINE'} 模擬瓦指令`);
      copyTimerRef.current = setTimeout(() => {
        setCopiedId(null);
      }, 2200);
    } else {
      setCopiedId(null);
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
            標記高影響力決策轉折點，對照百科攻略並一鍵重練殘局。
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {typeof accuracyScore === 'number' && Number.isFinite(accuracyScore) && (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/60 bg-emerald-950/80 px-2.5 py-1 text-xs font-semibold text-emerald-100">
              <span>準確度</span>
              <span className="font-mono">{accuracyScore.toFixed(1)}%</span>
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
          全部 ({items.length})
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
      {items.length === 0 ? (
        <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-900/70 px-4 py-6 text-center">
          <p className="text-sm font-medium text-zinc-100">本局未偵測到關鍵失誤</p>
          <p className="mt-1 text-xs text-zinc-300">
            各回合提隊與投票決策維持穩定，沒有明顯勝率滑落點。
          </p>
        </div>
      ) : visibleItems.length === 0 ? (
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
          {visibleItems.map((item) => {
            const meta = getSeverityMeta(item.severity);
            const isExpanded = Boolean(expandedIds[item.id]);
            const detailId = `${headingId}-detail-${item.id}`;
            const deltaText = formatWinRateDelta(item.winRateDelta);
            const seatLabel = formatSeatLabel(item.seat);
            const drillCommand = buildPracticeDrillCommand(item, { platform, gameId });
            const hasExpandableDetail = Boolean(
              item.detail || item.actualMove || item.recommendedMove,
            );
            const isCopied = copiedId === item.id;

            return (
              <li
                key={item.id}
                className={`min-w-0 rounded-xl border bg-zinc-900/85 p-3 sm:p-4 ${meta.borderClass}`}
              >
                {/* 上排：嚴重度、回合、座位角色與勝率落差徽章 */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                    >
                      <span className="font-mono" aria-hidden="true">
                        {meta.symbol}
                      </span>
                      <span>{meta.label}</span>
                    </span>

                    <span className="inline-flex shrink-0 items-center rounded-full border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-200">
                      R{item.round}
                      {item.voteTurn ? `·第${item.voteTurn}提` : ''}
                    </span>

                    <SeatChip seat={item.seat} team={item.team} marked={false}>
                      <span className="whitespace-nowrap">
                        家{item.role ? ` ${item.role}` : ''}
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

                {/* 標題與摘要 */}
                <div className="mt-2.5 min-w-0">
                  <h3 className="break-words text-sm font-bold text-zinc-50 sm:text-[15px]">
                    {item.title}
                  </h3>
                  <p className="mt-1 break-words text-xs leading-relaxed text-zinc-200 sm:text-sm">
                    {item.summary}
                  </p>
                </div>

                {/* 可展開詳情區 */}
                {hasExpandableDetail && (
                  <div className="mt-2.5">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      aria-controls={detailId}
                      aria-label={`${isExpanded ? '收合' : '展開'} ${seatLabel} ${item.title} 的復盤詳情`}
                      onClick={(): void => toggleExpand(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800 hover:text-zinc-50"
                    >
                      <span>{isExpanded ? '收合解析' : '展開解析'}</span>
                      <span aria-hidden="true">{isExpanded ? '▲' : '▼'}</span>
                    </button>

                    {isExpanded && (
                      <div
                        id={detailId}
                        className="mt-2 space-y-2 rounded-lg border border-zinc-800 bg-zinc-950/90 p-2.5 text-xs text-zinc-200"
                      >
                        {(item.actualMove || item.recommendedMove) && (
                          <dl className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {item.actualMove && (
                              <div className="min-w-0 rounded-md border border-zinc-800 bg-zinc-900/70 px-2.5 py-1.5">
                                <dt className="text-[11px] font-semibold text-zinc-400">實戰操作</dt>
                                <dd className="mt-0.5 break-words text-zinc-100">{item.actualMove}</dd>
                              </div>
                            )}
                            {item.recommendedMove && (
                              <div className="min-w-0 rounded-md border border-emerald-700/50 bg-emerald-950/35 px-2.5 py-1.5">
                                <dt className="text-[11px] font-semibold text-emerald-200">
                                  建議替代走法
                                </dt>
                                <dd className="mt-0.5 break-words text-emerald-50">
                                  {item.recommendedMove}
                                </dd>
                              </div>
                            )}
                          </dl>
                        )}
                        {item.detail && (
                          <p className="break-words leading-relaxed text-zinc-200">{item.detail}</p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* 底部操作列：百科直連連結 + 模擬瓦一鍵複製 */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/90 pt-2.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {item.wikiRefs && item.wikiRefs.length > 0 ? (
                      item.wikiRefs.map((ref) => {
                        const href = buildWikiDeepLink(ref);
                        return (
                          <a
                            key={`${item.id}-${ref.id}-${ref.section ?? ''}`}
                            href={href}
                            onClick={(e): void => {
                              if (onOpenWiki) {
                                e.preventDefault();
                                onOpenWiki(ref.id, ref.section);
                              }
                            }}
                            aria-label={`前往阿瓦隆百科：${ref.title}（${href}）`}
                            className="inline-flex max-w-full items-center gap-1 rounded-lg border border-sky-500/60 bg-sky-950/70 px-2.5 py-1 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-900/80"
                          >
                            <span className="truncate">百科：{ref.title}</span>
                            <span aria-hidden="true" className="shrink-0">
                              ↗
                            </span>
                          </a>
                        );
                      })
                    ) : (
                      <span className="text-[11px] text-zinc-400">
                        {seatLabel} · {meta.shortLabel}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={(): void => {
                      void handleCopy(item);
                    }}
                    aria-label={`複製 ${platform === 'discord' ? 'Discord' : 'LINE'} 模擬瓦重練指令：${drillCommand}`}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                      isCopied
                        ? 'border-emerald-400 bg-emerald-900/80 text-emerald-50'
                        : 'border-zinc-600 bg-zinc-800 text-zinc-100 hover:border-zinc-400 hover:bg-zinc-700'
                    }`}
                  >
                    <span>
                      {isCopied
                        ? '已複製 /模擬 指令'
                        : `複製 ${platform === 'discord' ? 'Discord' : 'LINE'} /模擬`}
                    </span>
                  </button>
                </div>

                {/* 指令預覽（390px 手機版自動折行不溢位） */}
                <p className="mt-2 break-all rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px] text-zinc-300">
                  {drillCommand}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default ReviewDiagnosticsCard;
