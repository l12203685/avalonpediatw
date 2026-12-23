/**
 * 站長自用 bot 的程式放在私人程式庫，不放這裡，也不進公開的映像檔（2026-12-23）。
 * 開機時用 GitHub 權杖下載打包好的一個檔來跑；這裡只負責下載、載入、把 webhook 轉過去。
 *
 * 變數（都選填；四個 PEARL_ 必填變數沒設齊就完全不下載）：
 *   PEARL_CODE_TOKEN   讀得到那個程式庫的權杖；預設 GITHUB_ACCOUNTS_TOKEN
 *   PEARL_CODE_REPO    預設 l12203685/pearl-bot
 *   PEARL_CODE_REF     預設 main
 *   PEARL_CODE_PATH    預設 dist/pearl.cjs
 *
 * 讀不到就隔一陣子再試（5 秒、30 秒、2 分，之後每 5 分鐘），載到為止。
 * 從不丟錯，阿瓦隆的啟動不受影響；log 和狀態只有代碼。
 */
import { createHash } from 'crypto';
import { createRequire } from 'module';
import vm from 'vm';
import type { Express, Request, Response } from 'express';

export const PRIVATE_BOT_API = 1;
export const PRIVATE_BOT_WEBHOOK_PATH = '/webhook/line/pearl';
const REQUIRED = ['PEARL_LINE_CHANNEL_ACCESS_TOKEN', 'PEARL_LINE_CHANNEL_SECRET', 'PEARL_LINE_GROUP_ID', 'PEARL_LOG_SHEET_ID'];
const FETCH_TIMEOUT_MS = 20_000;
/** webhook 比程式早到時等多久；等不到回 503，LINE 會重送。 */
const WEBHOOK_WAIT_MS = 10_000;
const RETRY_MS = [5_000, 30_000, 120_000, 300_000];

export interface PrivateBot {
  HOST_API: number;
  initialize(env?: NodeJS.ProcessEnv): unknown;
  start(): void;
  flush(): Promise<void>;
  status(): object;
  handleWebhook(req: Request, res: Response): Promise<boolean>;
}

export interface PrivateBotCodeStatus {
  source: 'off' | 'loading' | 'private';
  /** 載入的檔案內容 sha256 前 12 碼。 */
  version: string | null;
  error: string | null;
}

export type PrivateBotStatus = object & { code: PrivateBotCodeStatus };

/** 跑下載來的 CommonJS 檔；require 用伺服器自己的 node_modules。 */
export function evaluateBot(code: string): PrivateBot {
  const mod: { exports: unknown } = { exports: {} };
  const fn = vm.runInThisContext(`(function (module, exports, require) {${code}\n})`, { filename: 'private-bot.cjs' }) as (
    m: typeof mod,
    e: unknown,
    r: NodeRequire,
  ) => void;
  fn(mod, mod.exports, createRequire(__filename));
  const bot = mod.exports as Partial<PrivateBot>;
  if (bot.HOST_API !== PRIVATE_BOT_API) throw new Error('api-mismatch');
  for (const k of ['initialize', 'start', 'flush', 'status', 'handleWebhook'] as const) {
    if (typeof bot[k] !== 'function') throw new Error('api-mismatch');
  }
  return bot as PrivateBot;
}

/** 下載打包好的檔。錯誤只丟代碼（http-404、no-token、network），不含網址或權杖。 */
export async function downloadBot(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch = fetch): Promise<string> {
  const token = (env.PEARL_CODE_TOKEN || env.GITHUB_ACCOUNTS_TOKEN || '').trim();
  if (!token) throw new Error('no-token');
  const repo = (env.PEARL_CODE_REPO || 'l12203685/pearl-bot').trim();
  const path = (env.PEARL_CODE_PATH || 'dist/pearl.cjs').trim();
  const ref = (env.PEARL_CODE_REF || 'main').trim();
  let res: globalThis.Response;
  try {
    res = await fetchImpl(`https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw+json', 'User-Agent': 'avalon-server' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    throw new Error('network');
  }
  if (!res.ok) throw new Error(`http-${res.status}`);
  return res.text();
}

const errorCode = (err: unknown): string => {
  const m = err instanceof Error ? err.message : '';
  return /^(no-token|network|api-mismatch|http-\d{3})$/.test(m) ? m : 'load-failed';
};

/** 重新初始化就讓上一輪的重試停下來。 */
let current = 0;
let bot: PrivateBot | null = null;
let ready: Promise<PrivateBot | null> = Promise.resolve(null);
let code: PrivateBotCodeStatus = { source: 'off', version: null, error: null };

/** 開始下載（不等）。必填變數沒設齊 → 什麼都不做。 */
export function initializePrivateBot(env: NodeJS.ProcessEnv = process.env, opts: { fetchImpl?: typeof fetch; retryMs?: number[] } = {}): Promise<PrivateBot | null> {
  const run = ++current;
  bot = null;
  code = { source: 'off', version: null, error: null };
  if (REQUIRED.some((k) => !(env[k] || '').trim())) {
    ready = Promise.resolve(null);
    return ready;
  }
  code = { source: 'loading', version: null, error: null };
  ready = (async (): Promise<PrivateBot | null> => {
    const waits = opts.retryMs ?? RETRY_MS;
    let loaded: PrivateBot | null = null;
    for (let i = 0; !loaded; i++) {
      try {
        const text = await downloadBot(env, opts.fetchImpl);
        loaded = evaluateBot(text);
        code = { source: 'private', version: createHash('sha256').update(text).digest('hex').slice(0, 12), error: null };
      } catch (err) {
        const error = errorCode(err);
        if (error !== code.error) console.warn(`[private bot] not loaded (${error})`);
        code = { source: 'loading', version: null, error };
        if (run !== current) return null;
        await new Promise((r) => setTimeout(r, waits[Math.min(i, waits.length - 1)]).unref());
      }
      if (run !== current) return null;
    }
    console.log('[private bot] code=private');
    try {
      loaded.initialize(env);
    } catch (err) {
      console.error(`[private bot] init failed (${err instanceof Error ? err.name : typeof err})`);
      return null;
    }
    bot = loaded;
    return bot;
  })();
  return ready;
}

/** 沒設定就不掛，那個網址就是 404。 */
export function registerPrivateBotRoutes(app: Express, waitMs = WEBHOOK_WAIT_MS): void {
  if (code.source === 'off') return;
  app.post(PRIVATE_BOT_WEBHOOK_PATH, async (req: Request, res: Response) => {
    const b = bot ?? (await Promise.race([ready, new Promise<null>((r) => setTimeout(() => r(null), waitMs).unref())]));
    if (!b) {
      res.status(503).end();
      return;
    }
    if (!(await b.handleWebhook(req, res)) && !res.headersSent) res.status(404).end();
  });
}

/** 埠開了之後呼叫：程式載好就開始跑。 */
export function startPrivateBotAfterListen(): void {
  void ready.then((b) => b?.start()).catch(() => console.error('[private bot] start failed'));
}

export async function flushPrivateBot(): Promise<void> {
  try {
    await bot?.flush();
  } catch {
    /* 關機前盡力就好 */
  }
}

export function privateBotStatus(): PrivateBotStatus {
  let s: object = { enabled: code.source !== 'off', ready: false };
  try {
    if (bot) s = bot.status();
  } catch {
    /* 狀態頁不能因為它壞掉 */
  }
  return { ...s, code: { ...code } };
}

/** 測試用：直接放一個假的（null = 拿掉），不下載。 */
export function __setPrivateBotForTests(b: PrivateBot | null): void {
  current++;
  bot = b;
  ready = Promise.resolve(b);
  code = { source: b ? 'private' : 'off', version: null, error: null };
}
