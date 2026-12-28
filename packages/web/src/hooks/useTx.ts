import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { isTwToCnLoaded } from '../i18n/opencc';
import { tx } from '../i18n/tx';

/**
 * 換語言就換一個函式的 `tx`：`const tx = useTx()`，再放進 useMemo／useEffect 的依賴，算好的文字才會跟著換。
 * 一般畫面直接 import `tx` 就好（換語言時整頁會重畫）。
 */
export function useTx(): typeof tx {
  const { i18n } = useTranslation();
  // 語言或簡體轉換表一變，就換一個新的函式
  const version = `${i18n.language}:${isTwToCnLoaded()}`;
  return useMemo(() => {
    void version;
    return ((...args: Parameters<typeof tx>) => tx(...args)) as typeof tx;
  }, [version]);
}
