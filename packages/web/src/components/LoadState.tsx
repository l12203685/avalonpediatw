import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Loader, RotateCw } from 'lucide-react';

/**
 * 全站共用的「讀取中」與「讀取失敗」。
 *   - LoadError：一句話＋「重試」。文字由 utils/loadError.ts 的 loadErrorText 產生，不印原始例外。
 *   - LoadingHint：轉圈＋文字；免費伺服器剛喚醒要 30–60 秒，讀超過 4 秒就補一句提示。
 * 讀 GitHub 上的檔案（擂台、像不像…）跟伺服器喚醒無關，不用 LoadingHint。
 */

/** 讀多久才補喚醒提示。 */
export const WAKE_HINT_MS = 4000;

/** 掛上去超過 WAKE_HINT_MS → true（讀完就卸載，不用自己關）。 */
function useSlowLoad(): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setSlow(true), WAKE_HINT_MS);
    return (): void => window.clearTimeout(id);
  }, []);
  return slow;
}

/** 接在自己的「讀取中」文字後面的喚醒提示（讀太久才出現）。 */
export function WakeHint({ className = '' }: { className?: string }): JSX.Element | null {
  const { t } = useTranslation('common');
  return useSlowLoad() ? <span className={className} data-testid="wake-hint">{t('load.wakeHint')}</span> : null;
}

export function LoadingHint({
  label, className = 'flex items-center justify-center gap-3 py-10 text-gray-400', iconSize = 20, iconClassName = '',
}: {
  /** 不給 = 「載入中…」。 */
  label?: string;
  /** 外框的 class（要含 flex 或 inline-flex）；提示會換到下一行。 */
  className?: string;
  iconSize?: number;
  iconClassName?: string;
}): JSX.Element {
  const { t } = useTranslation('common');
  return (
    <div className={`${className} flex-wrap content-center`} role="status">
      <Loader size={iconSize} className={`flex-shrink-0 animate-spin ${iconClassName}`} aria-hidden="true" />
      <span className="min-w-0">{label ?? t('load.loading')}</span>
      <WakeHint className={`basis-full text-xs text-zinc-500 ${className.includes('justify-center') ? 'text-center' : ''}`} />
    </div>
  );
}

export function RetryButton({ onRetry, className = '' }: { onRetry: () => void; className?: string }): JSX.Element {
  const { t } = useTranslation('common');
  return (
    <button
      type="button"
      onClick={onRetry}
      data-testid="load-retry"
      className={`inline-flex min-h-[36px] flex-shrink-0 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-700 ${className}`}
    >
      <RotateCw size={13} aria-hidden="true" />{t('load.retry')}
    </button>
  );
}

export function LoadError({ message, onRetry, className = 'py-10', align = 'center' }: {
  /** loadErrorText(err) 的結果；沒有就用共用的「載入失敗…」。 */
  message?: string | null;
  onRetry: () => void;
  /** 上下留白、字級（跟旁邊的讀取中一致，換狀態時版面不跳）。 */
  className?: string;
  align?: 'center' | 'start';
}): JSX.Element {
  const { t } = useTranslation('common');
  return (
    <div
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 text-zinc-300 ${/(^|\s)text-(xs|\[)/.test(className) ? '' : 'text-sm'} ${align === 'center' ? 'justify-center' : ''} ${className}`}
      role="status"
      data-testid="load-error"
    >
      <p className="flex min-w-0 items-start gap-2">
        <AlertCircle size={16} className="mt-0.5 flex-shrink-0 text-amber-300" aria-hidden="true" />
        <span className="min-w-0 break-words">{message || t('load.failed')}</span>
      </p>
      {message !== t('load.unavailable') && <RetryButton onRetry={onRetry} />}
    </div>
  );
}
