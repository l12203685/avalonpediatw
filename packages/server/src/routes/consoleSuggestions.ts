/**
 * `/api/console`：百科主控台（網站 #console）與牌譜紀錄「有問題的局」的意見（公開、不用登入；services/consoleSuggestions.ts）。
 *
 *   GET  /api/console/suggestions   最新 200 則意見＋存哪裡（sheet／memory）＋會不會直接留言到 GitHub
 *   POST /api/console/suggestions   {target, text, clientId} → {suggestion}；不合格 400、觀念卡別處改過 409、太頻繁 429
 *
 * 防濫用：每個 IP 10 分鐘 5 則、一天 30 則；body 最多 16 KB（express.json 的全域上限之外再擋一次）。
 */
import { Router, type IRouter, type Request, type Response, type NextFunction } from 'express';
import CONCEPTS_FILE from '../bots/threads/concepts.json';
import { createHttpRateLimit } from '../middleware/rateLimit';
import { getLiveStateStore } from '../services/liveStateStore';
import { CONCEPT_FIELDS, SuggestionError, SuggestionStore, type ConceptText } from '../services/consoleSuggestions';

function conceptLookup(raw: unknown = CONCEPTS_FILE): (id: string) => ConceptText | null {
  const list = ((raw as { concepts?: unknown[] } | null)?.concepts ?? []) as Record<string, unknown>[];
  const byId = new Map<string, ConceptText>();
  for (const c of list) {
    if (typeof c.id !== 'string') continue;
    const t = {} as ConceptText;
    for (const f of CONCEPT_FIELDS) t[f] = typeof c[f] === 'string' ? (c[f] as string) : '';
    byId.set(c.id, t);
  }
  return (id) => byId.get(id) ?? null;
}

let shared: SuggestionStore | null = null;
export function getSuggestionStore(): SuggestionStore {
  shared ??= new SuggestionStore({ live: getLiveStateStore().store, currentConcept: conceptLookup() });
  return shared;
}

export interface ConsoleRouterDeps {
  store?: () => SuggestionStore;
  disableRateLimit?: boolean;
}

const BODY_MAX = 16 * 1024;

export function createConsoleRouter(deps: ConsoleRouterDeps = {}): IRouter {
  const router = Router();
  const getStore = deps.store ?? getSuggestionStore;
  const pass = (_req: Request, _res: Response, next: NextFunction): void => next();
  const readLimit = deps.disableRateLimit ? pass : createHttpRateLimit(60 * 1000, 60);
  const burstLimit = deps.disableRateLimit ? pass : createHttpRateLimit(10 * 60 * 1000, 5);
  const dayLimit = deps.disableRateLimit ? pass : createHttpRateLimit(24 * 60 * 60 * 1000, 30);

  router.get('/suggestions', readLimit, async (_req: Request, res: Response) => {
    const store = getStore();
    await store.ready();
    res.set('Cache-Control', 'no-store');
    res.json({ suggestions: store.list(), store: store.store, issuePosting: store.issuePosting });
  });

  router.post('/suggestions', burstLimit, dayLimit, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (JSON.stringify(body).length > BODY_MAX) {
      res.status(413).json({ error: '內容太長了', code: 'too_long' });
      return;
    }
    try {
      const suggestion = await getStore().add({ target: body.target, text: body.text, clientId: body.clientId });
      res.status(201).json({ suggestion });
    } catch (err) {
      if (err instanceof SuggestionError) {
        res.status(err.status).json({ error: err.message, code: err.code, ...(err.fields ? { fields: err.fields } : {}) });
        return;
      }
      res.status(500).json({ error: '伺服器出錯，請再試一次', code: 'server_error' });
    }
  });

  return router;
}

export const consoleRouter = createConsoleRouter();
