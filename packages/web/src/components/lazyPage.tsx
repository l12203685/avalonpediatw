import { Suspense, createElement, lazy, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { LoadError } from './LoadState';
import { useGameStore } from '../store/gameStore';
import { rememberReloadPage } from '../utils/staleBundle';

/** 等這一頁的程式檔。跟伺服器喚醒無關，不用 LoadingHint。 */
function PageLoading(): JSX.Element {
  const { t } = useTranslation('common');
  return (
    <p role="status" data-testid="page-loading" className="relative z-10 flex items-center justify-center gap-3 py-10 text-gray-400">
      <Loader2 size={20} aria-hidden="true" className="animate-spin" />{t('load.loading')}
    </p>
  );
}

function PageLoadFailed(): JSX.Element {
  const { t } = useTranslation('common');
  const retry = (): void => { rememberReloadPage(useGameStore.getState().gameState); window.location.reload(); };
  return <div className="relative z-10 px-4"><LoadError message={t('load.chunkFailed')} onRetry={retry} /></div>;
}

/**
 * 打開才載入的頁面（進站只載首頁）。舊分頁載不到新版的程式檔時，utils/staleBundle.ts 會自動重新整理一次；
 * 還是載不到（斷線、對局中不重整）就顯示「重試」。只接載入失敗：頁面自己的錯誤照舊往上丟，App 才回報得到。
 */
export function lazyPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): (props: P) => JSX.Element {
  const Page = lazy(() => load().catch((error: unknown): { default: ComponentType<P> } => {
    // eslint-disable-next-line no-console
    console.error('[lazyPage] load failed', error);
    return { default: PageLoadFailed };
  })) as unknown as ComponentType<P>;
  return function LazyPage(props: P): JSX.Element {
    return <Suspense fallback={<PageLoading />}>{createElement(Page, props)}</Suspense>;
  };
}
