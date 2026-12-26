import { useEffect, useState } from 'react';
import { fetchLoginProviders, NO_OAUTH_PROVIDERS, type LoginProviders } from '../services/auth';

/** 問不到時（伺服器正在喚醒，要 30–60 秒）隔多久再問；問完這幾次就停。 */
const RETRY_DELAYS_MS = [5_000, 15_000, 30_000];

/**
 * The OAuth sign-ins that work on this deployment; null while asking the server (show none yet).
 * A failed request returns the NO_OAUTH_PROVIDERS object itself, so the buttons appear once a later try succeeds.
 */
export function useLoginProviders(): LoginProviders | null {
  const [providers, setProviders] = useState<LoginProviders | null>(null);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const ask = (attempt: number): void => {
      void fetchLoginProviders().then((p) => {
        if (cancelled) return;
        setProviders(p);
        if (p === NO_OAUTH_PROVIDERS && attempt < RETRY_DELAYS_MS.length) {
          timer = window.setTimeout(() => ask(attempt + 1), RETRY_DELAYS_MS[attempt]);
        }
      });
    };
    ask(0);
    return (): void => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);
  return providers;
}
