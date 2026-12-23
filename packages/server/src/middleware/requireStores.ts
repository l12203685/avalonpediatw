import type { RequestHandler } from 'express';

/**
 * 這些存檔都讀到了才往下走，還讀不到 → 503。
 * 不拿空的資料回答（「你還沒有騎士」「沒有頭貼」），也不照著空的資料做事（#556）。
 */
export function requireStores(...stores: Array<() => { ready(): Promise<boolean> }>): RequestHandler {
  return async (_req, res, next): Promise<void> => {
    const ready = await Promise.all(stores.map((store) => store().ready()));
    if (ready.every(Boolean)) next();
    else res.status(503).json({ error: '暫時讀不到資料，請稍後再試', code: 'unavailable' });
  };
}
