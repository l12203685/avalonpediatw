/**
 * 「讓我的 AI 打 10 局」（站長 2026-12-09 規格；方案文件 `docs/ai/my_knight_self_games_plan.md`）。
 *
 * 玩家在「我的騎士」頁按一下 → 伺服器背景打 10 局（1 席是他自己的 AI騎士、9 席百科AI；`practice/myKnightSelfPlay.ts`）→
 * 每一局存進「我的練習局」同一個分頁（`source: 'myKnightSelf'`、同一個玩家欄 HMAC、另外保留最近 20 局）→
 * 玩家看每一局：騎士的每一步預設就是「確認沒問題（像我）」，不用逐步點；不像的按「改」→「我不會這樣（附我會怎麼做）」。
 * 每局看完按一次「這局看完了」。
 * 樹狀 if 世界線（從騎士的某一步改成玩家的動作接著打完）在下一張 PR；資料結構（`MyKnightSelfInfo.branches`）與門檻已經會算分支
 *（分支要打完、按過「看完了」才算）。
 *
 * 頻率怎麼控制（取代冷卻時間）：
 *   - 看完門檻：最新那一批每一局（與它的每個分支）都按過「看完了」，才能按下一批（沒看完 → 按鈕停用，顯示還剩幾局、哪幾局）。
 *   - 一個人同時最多一批（排隊中或進行中都算）。
 *   - 整台伺服器一次只跑一批；其他人排隊（最多 `MY_KNIGHT_QUEUE_MAX` 人，排隊只在記憶體裡，伺服器重開就清掉）。
 *   - 每一個決定之前讓出事件迴圈（setImmediate）；有真人在打（正式局、練習局）時每個決定之前再等「上一段算了多久」
 *     （15–500ms，最多用一半 CPU），每局之間等 `MY_KNIGHT_BUSY_GAP_MS`，讓正式局優先。單一個決定沒辦法再切
 *     （引擎派一次隊在忙碌的主機上最長量到約 0.5 秒，跟正式局裡機器人做一次決定一樣）。
 *   - 記憶體保護：每局開打前看 RSS 與 V8 heap（heap 用量到上限的 `MY_KNIGHT_SELF_MAX_HEAP_PCT`%，預設跟
 *     `SELFPLAY_MAX_HEAP_PCT` 一樣 70，也算太高）。RSS：超過 `MY_KNIGHT_SELF_MAX_RSS_MB`（預設跟 `SELFPLAY_MAX_RSS_MB` 一樣 380MB，
 *     Render 免費機 512MB）就等 `MY_KNIGHT_RSS_WAIT_MS` 再看；連續等 `MY_KNIGHT_RSS_MAX_WAITS` 次還是太高 → 這一批停在這裡
 *     （已經打完的局照樣留著、照樣要看完）。等了 2 次還是太高時會試著叫一次完整回收：整個程序 5 分鐘內最多一次
 *     （跟背景自我對戰共用），有真人在打就不叫。
 *
 * 改過的步（「我不會這樣」）寫進「練習回報」分頁（根局 `source` = myKnightSelf、分支裡 = ifWorld；只當驗證，不進訓練）。
 * 這些局不是真人資料：不進任何統計、訓練、擬合、模仿層、精準度（`PracticeHistoryStore.list()` 不列；訓練再擋一次）。
 * log 只印步驟，不印玩家或內容。
 */
import { randomBytes } from 'crypto';
import type { Knight } from '../arena/knights';
import {
  hashPracticeHistoryToken,
  isMyKnightSelfRecord,
  MY_KNIGHT_SELF_KEEP,
  MY_KNIGHT_SELF_PREFIX,
  myKnightChangedCount,
  myKnightReviewKeys,
  myKnightUnviewedLines,
  newPracticeHistoryToken,
  type PracticeGameRecord,
  type PracticeGameSummary,
  type PracticeHistoryStore,
  type SelfReviewMark,
} from '../practice/PracticeHistoryStore';
import { playMyKnightSelfGame, type MyKnightSelfGameArgs } from '../practice/myKnightSelfPlay';
import type { PracticeFlagRow, PracticeFlagSink } from '../practice/PracticeReportWriter';
import { sanitizeFlagNote } from '../practice/PracticeSessions';
import { defaultKnightOf, practiceHistorySource } from './practiceKnightTraining';
import { getPlayerKnightsStore, type PlayerKnightRecord, type PlayerKnightsStore } from './playerKnightsStore';
import {
  collectGarbageIfExposed,
  HEAP_GC_AFTER_CHECKS,
  isHeapOverLimit,
  parseHeapPct,
  readHeapStats,
  requestForcedGc,
  sanitizeHeapPct,
  type HeapStats,
} from './heapPressure';

/** 一批固定幾局。 */
export const MY_KNIGHT_BATCH_SIZE = 10;
/** 整台最多幾個人排隊（不含正在跑的那一位）。 */
export const MY_KNIGHT_QUEUE_MAX = 5;
/**
 * 有真人在打時，每個決定之前多等：上一段算了多久就等多久（最少 `MY_KNIGHT_BUSY_STEP_MS`、最多 `MY_KNIGHT_BUSY_STEP_MAX_MS`），
 * 所以最多只用掉一半的 CPU；沒人在打時只讓出一次（setImmediate）。
 */
export const MY_KNIGHT_BUSY_STEP_MS = 15;
export const MY_KNIGHT_BUSY_STEP_MAX_MS = 500;
/** 每局之間等幾毫秒（沒人在打 / 有真人在打）。 */
export const MY_KNIGHT_GAP_MS = 200;
export const MY_KNIGHT_BUSY_GAP_MS = 3000;
/** 記憶體太高時等多久再看、最多等幾次。 */
export const MY_KNIGHT_RSS_WAIT_MS = 30_000;
export const MY_KNIGHT_RSS_MAX_WAITS = 20;
/** 背景自我對戰剛好有一局在打時，每隔多久再看、最多等幾次（等不到就照打，不會卡住）。 */
export const MY_KNIGHT_BG_WAIT_MS = 1000;
export const MY_KNIGHT_BG_MAX_WAITS = 120;
/** 「我會怎麼做」最多幾個字（同「這步怪怪的」備註）。 */
export const MY_KNIGHT_NOTE_MAX = 500;

function rssLimitMb(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.MY_KNIGHT_SELF_MAX_RSS_MB ?? env.SELFPLAY_MAX_RSS_MB ?? '');
  return Number.isFinite(raw) && raw >= 128 && raw <= 4096 ? Math.round(raw) : 380;
}

/** V8 heap 用量門檻（百分比）：沒另外設就跟背景自我對戰同一個（`SELFPLAY_MAX_HEAP_PCT`，預設 70）。 */
export function heapLimitPct(env: NodeJS.ProcessEnv = process.env): number {
  // 自己這個沒設、空的、寫錯 → 用 SELFPLAY_MAX_HEAP_PCT；那個也讀不懂才是 70。
  return parseHeapPct(env.MY_KNIGHT_SELF_MAX_HEAP_PCT, parseHeapPct(env.SELFPLAY_MAX_HEAP_PCT));
}

export interface MyKnightSelfDeps {
  store?: PlayerKnightsStore;
  history?: () => PracticeHistoryStore | null;
  /** 「練習回報」（沒有 → 標記照樣存在那一局裡，只是不寫回報）。 */
  reportSink?: () => PracticeFlagSink | null;
  /** 現在有幾個真人在打的局（正式局＋練習局）。 */
  activity?: () => number;
  /** 背景自我對戰現在是不是有一局正在打（它打完手上那一局就會讓路）。沒給 = 當成沒有。 */
  backgroundBusy?: () => boolean;
  rssBytes?: () => number;
  maxRssMb?: number;
  /** V8 heap 用量與上限（bytes）；沒給就讀 `v8.getHeapStatistics()`。 */
  heapStats?: () => HeapStats;
  maxHeapPct?: number;
  /** 「叫一次完整回收」（有做回 true）；沒給就用 `global.gc`（Node 沒開 `--expose-gc` 就什麼都不做）。 */
  collectGarbage?: () => boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  yieldLoop?: () => Promise<void>;
  knightOf?: (rec: PlayerKnightRecord) => Knight | null;
  play?: (args: MyKnightSelfGameArgs) => Promise<PracticeGameRecord>;
}

let globalDeps: Pick<MyKnightSelfDeps, 'reportSink' | 'activity' | 'backgroundBusy'> = {};

/** index.ts 接上「練習回報」、「現在有幾局真人在打」、「背景自我對戰是不是正在打一局」。 */
export function setMyKnightSelfSources(deps: Pick<MyKnightSelfDeps, 'reportSink' | 'activity' | 'backgroundBusy'>): void {
  globalDeps = { ...deps };
}

interface Job {
  uid: string;
  ownerKey: string;
  knightId: string;
  knightName: string;
  batchId: string;
  batchStartedAt: number;
  deps: MyKnightSelfDeps;
}

interface Running {
  uid: string;
  batchId: string;
  done: number;
  total: number;
  waitingMemory: boolean;
}

const queue: Job[] = [];
let current: Running | null = null;
/** 上一批怎麼結束的（只在記憶體；只放代碼）。 */
const lastNote = new Map<string, 'memory' | 'error' | 'unavailable'>();
let pumping: Promise<void> | null = null;

/** 只給測試用。 */
export function resetMyKnightSelfForTests(): void {
  queue.length = 0;
  current = null;
  lastNote.clear();
  pumping = null;
  globalDeps = {};
}

/** 現在有沒有「我的 AI 打 10 局」在打或排隊（1／0）。背景自我對戰看這個讓路，兩邊不同時開局。 */
export function myKnightSelfBusy(): number {
  return current !== null || queue.length > 0 ? 1 : 0;
}

/** 只給測試用：等目前排的都跑完。 */
export async function myKnightSelfIdle(): Promise<void> {
  while (pumping) await pumping;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const defaultYield = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function historyOf(deps: MyKnightSelfDeps): PracticeHistoryStore | null {
  return (deps.history ?? practiceHistorySource)();
}

export type MyKnightSelfCode = 'not_approved' | 'no_knight' | 'unavailable' | 'unconfirmed' | 'running' | 'queue_full';

interface Eligibility {
  ok: boolean;
  code?: 'not_approved' | 'no_knight';
  reason?: string;
  knight?: Knight;
  /** 用練習局訓練過（有練習層）。沒有也能打，網站上提醒先訓練。 */
  trained: boolean;
}

function eligibility(uid: string, deps: MyKnightSelfDeps): Eligibility {
  const store = deps.store ?? getPlayerKnightsStore();
  const owned = store.getApprovedKnightByUid(uid);
  if (!owned) return { ok: false, code: 'not_approved', reason: '要先有自己的 AI騎士：完成玩家 ID 認領並由站長核准，再用練習局訓練。', trained: false };
  const knight = (deps.knightOf ?? defaultKnightOf)(owned);
  const trained = Boolean(owned.practice?.enabled && owned.practice.layer);
  if (!knight?.profile) return { ok: false, code: 'no_knight', reason: '你的 AI騎士 還沒有建好（名冊裡找不到），要先訓練。', trained };
  return { ok: true, knight, trained };
}

export interface MyKnightGateGame {
  gameId: string;
  index: number;
  /** 這局還沒看完的世界線數（根局＋分支）。 */
  unviewed: number;
}

export interface MyKnightSelfStatus {
  eligible: boolean;
  code?: 'not_approved' | 'no_knight' | 'unavailable';
  reason?: string;
  trained: boolean;
  knightName: string | null;
  batchSize: number;
  keep: number;
  /** idle 沒在跑；queued 排隊中（`queuePosition` 前面還有幾位）；running 正在打（`progress`）。 */
  state: 'idle' | 'queued' | 'running';
  queuePosition?: number;
  progress?: { done: number; total: number; waitingMemory: boolean };
  /**
   * 最新一批還沒看完的：幾條世界線（根局＋分支）、哪幾局。`played` = 這一批存下來幾局、`batchSize` = 一批應該幾局：
   * 伺服器中途重開（排隊與進行中只在記憶體）或打到一半停了，這一批就只有 `played` 局；門檻只算存下來的局，看完就能再打下一批。
   */
  gate: { batchId: string | null; pending: number; games: MyKnightGateGame[]; played: number; batchSize: number };
  canStart: boolean;
  lastNote?: 'memory' | 'error' | 'unavailable';
  /** 保留著的局（新的在前）。 */
  games: PracticeGameSummary[];
}

/** 最新一批（開始時間最大的那一批）的看完狀況。 */
export function gateOf(games: readonly PracticeGameSummary[]): MyKnightSelfStatus['gate'] {
  let latest: { batchId: string; at: number } | null = null;
  for (const g of games) {
    const m = g.myKnight;
    if (m && (!latest || m.batchStartedAt > latest.at)) latest = { batchId: m.batchId, at: m.batchStartedAt };
  }
  if (!latest) return { batchId: null, pending: 0, games: [], played: 0, batchSize: MY_KNIGHT_BATCH_SIZE };
  const batch = games
    .filter((g) => g.myKnight?.batchId === latest!.batchId)
    .map((g) => ({ gameId: g.gameId, index: g.myKnight!.index, unviewed: g.myKnight!.unviewed }))
    .sort((a, b) => a.index - b.index);
  const size = games.find((g) => g.myKnight?.batchId === latest!.batchId)?.myKnight?.batchSize ?? MY_KNIGHT_BATCH_SIZE;
  return {
    batchId: latest.batchId,
    pending: batch.reduce((n, g) => n + g.unviewed, 0),
    games: batch.filter((g) => g.unviewed > 0),
    played: batch.length,
    batchSize: size,
  };
}

function stateOf(uid: string): Pick<MyKnightSelfStatus, 'state' | 'queuePosition' | 'progress'> {
  if (current?.uid === uid) return { state: 'running', progress: { done: current.done, total: current.total, waitingMemory: current.waitingMemory } };
  const i = queue.findIndex((j) => j.uid === uid);
  if (i >= 0) return { state: 'queued', queuePosition: i + (current ? 1 : 0) };
  return { state: 'idle' };
}

/** 給網站看的狀態（只有自己的）。 */
export async function myKnightSelfStatus(uid: string, deps: MyKnightSelfDeps = {}): Promise<MyKnightSelfStatus> {
  const el = eligibility(uid, deps);
  const base = {
    trained: el.trained,
    knightName: el.knight?.baseName ?? null,
    batchSize: MY_KNIGHT_BATCH_SIZE,
    keep: MY_KNIGHT_SELF_KEEP,
    ...stateOf(uid),
    ...(lastNote.get(uid) ? { lastNote: lastNote.get(uid) } : {}),
  };
  const history = historyOf(deps);
  if (!history) {
    return { ...base, eligible: false, code: 'unavailable', reason: '這台伺服器目前存不了練習局紀錄，沒辦法讓 AI 打局。', gate: gateOf([]), canStart: false, games: [] };
  }
  const games = await history.listMyKnightSelf(history.ownerKeyOf(uid));
  const gate = gateOf(games);
  const canStart = el.ok && base.state === 'idle' && gate.pending === 0;
  return {
    ...base,
    eligible: el.ok,
    ...(el.code ? { code: el.code, reason: el.reason } : {}),
    gate,
    canStart,
    games,
  };
}

export type MyKnightSelfStart =
  | { ok: true; state: 'queued' | 'running' }
  | { ok: false; code: MyKnightSelfCode; error: string; pending?: number };

/** 按下「讓我的 AI 打 10 局」。檢查通過就排進佇列，背景開始跑（路由不等它）。 */
export async function startMyKnightSelfBatch(uid: string, deps: MyKnightSelfDeps = {}): Promise<MyKnightSelfStart> {
  const el = eligibility(uid, deps);
  if (!el.ok || !el.knight) return { ok: false, code: el.code ?? 'no_knight', error: el.reason ?? '要先訓練你的 AI騎士' };
  if (current?.uid === uid || queue.some((j) => j.uid === uid)) return { ok: false, code: 'running', error: '你的 AI 已經在打（或排隊中），打完再按' };
  const history = historyOf(deps);
  if (!history) return { ok: false, code: 'unavailable', error: '這台伺服器目前存不了練習局紀錄' };
  const ownerKey = history.ownerKeyOf(uid);
  const gate = gateOf(await history.listMyKnightSelf(ownerKey));
  if (gate.pending > 0) {
    const which = gate.games.map((g) => `第 ${g.index} 局`).join('、');
    return { ok: false, code: 'unconfirmed', error: `上一批還有 ${which} 沒按「這局看完了」，都看完才能再打 10 局`, pending: gate.pending };
  }
  // 再查一次（等試算表的時候可能已經按過了）。
  if (current?.uid === uid || queue.some((j) => j.uid === uid)) return { ok: false, code: 'running', error: '你的 AI 已經在打（或排隊中），打完再按' };
  if (queue.length >= MY_KNIGHT_QUEUE_MAX) return { ok: false, code: 'queue_full', error: '現在排隊的人太多，請過幾分鐘再試' };
  const now = (deps.now ?? Date.now)();
  queue.push({
    uid,
    ownerKey,
    knightId: el.knight.id,
    knightName: el.knight.baseName,
    batchId: `b${now.toString(36)}${randomBytes(2).toString('hex')}`,
    batchStartedAt: now,
    deps,
  });
  lastNote.delete(uid);
  kick();
  return { ok: true, state: current ? 'queued' : 'running' };
}

function kick(): void {
  if (pumping) return;
  pumping = (async (): Promise<void> => {
    try {
      while (queue.length > 0) {
        const job = queue.shift()!;
        current = { uid: job.uid, batchId: job.batchId, done: 0, total: MY_KNIGHT_BATCH_SIZE, waitingMemory: false };
        try {
          await runBatch(job, current);
        } catch (err) {
          lastNote.set(job.uid, 'error');
          console.warn(`[my-knight-self] batch failed (${err instanceof Error ? err.name : 'unknown'})`);
        } finally {
          current = null;
        }
      }
    } finally {
      pumping = null;
    }
  })();
}

async function runBatch(job: Job, run: Running): Promise<void> {
  const deps = job.deps;
  const sleep = deps.sleep ?? defaultSleep;
  const yieldLoop = deps.yieldLoop ?? defaultYield;
  const activity = deps.activity ?? globalDeps.activity ?? ((): number => 0);
  const rss = deps.rssBytes ?? ((): number => process.memoryUsage().rss);
  const maxRss = (deps.maxRssMb ?? rssLimitMb()) * 1024 * 1024;
  const heapStats = deps.heapStats ?? readHeapStats;
  const maxHeapPct = sanitizeHeapPct(deps.maxHeapPct, heapLimitPct());
  const collectGarbage = deps.collectGarbage ?? collectGarbageIfExposed;
  const play = deps.play ?? playMyKnightSelfGame;
  const now = deps.now ?? Date.now;
  let lastResume = Date.now();
  const pause = async (): Promise<void> => {
    const worked = Date.now() - lastResume;
    if (activity() > 0) await sleep(Math.min(MY_KNIGHT_BUSY_STEP_MAX_MS, Math.max(MY_KNIGHT_BUSY_STEP_MS, worked)));
    else await yieldLoop();
    lastResume = Date.now();
  };
  // 背景自我對戰手上那一局還在打就先等它打完（它每局開打前看得到我們在排隊，不會再開下一局），兩邊不疊在一起吃記憶體。
  // 最多等 MY_KNIGHT_BG_MAX_WAITS 次；等不到（或探測壞掉）就照打，後面每局開打前還有記憶體檢查。
  const backgroundBusy = deps.backgroundBusy ?? globalDeps.backgroundBusy ?? ((): boolean => false);
  const backgroundStillPlaying = (): boolean => {
    try {
      return backgroundBusy() === true;
    } catch {
      return false;
    }
  };
  for (let waited = 0; waited < MY_KNIGHT_BG_MAX_WAITS && backgroundStillPlaying(); waited++) {
    await sleep(MY_KNIGHT_BG_WAIT_MS);
  }
  for (let i = 1; i <= MY_KNIGHT_BATCH_SIZE; i++) {
    let waits = 0;
    // RSS 太高或 V8 heap 快滿都等（heap 上限比 RSS 上限低的機器上，只看 RSS 擋不到 heap 爆掉）。
    // 已經連續等了幾次還是超過（不管是 RSS 還是 heap；V8 閒著不一定自己回收，那些垃圾也算在 RSS 裡）：
    // 叫得到完整回收就叫一次、兩個都再量一次；叫不到就照舊等。
    // 完整回收會卡住事件迴圈，所以：
    //   - 整個程序 5 分鐘內最多叫一次（跟背景自我對戰共用，見 heapPressure.ts 的 requestForcedGc）；剛叫過還是超過就只是繼續等。
    //   - 有真人在打（正式局＋練習局，跟上面放慢用的是同一個探測）就不叫。這一批是使用者自己按的，可是別人的局不該因此卡住；
    //     代價是真人一直在打、垃圾又不會自己回收時，這一批等滿 MY_KNIGHT_RSS_MAX_WAITS 次就停（lastNote = memory）。
    //     大廳裡還沒開打的人不算在這個探測裡：那裡卡一下不影響對局。
    //   - 已經等滿次數、馬上要停了就不叫（叫了也用不到）。
    const memoryHigh = (): boolean => {
      const over = (): boolean => rss() >= maxRss || isHeapOverLimit(heapStats(), maxHeapPct);
      if (!over()) return false;
      if (waits < HEAP_GC_AFTER_CHECKS || waits >= MY_KNIGHT_RSS_MAX_WAITS) return true;
      if (requestForcedGc({ humansActive: activity() > 0, collect: collectGarbage, now }) !== 'ran') return true;
      return over();
    };
    while (memoryHigh()) {
      if (waits >= MY_KNIGHT_RSS_MAX_WAITS) {
        lastNote.set(job.uid, 'memory');
        console.warn('[my-knight-self] batch stopped: memory stayed high');
        return;
      }
      run.waitingMemory = true;
      waits++;
      await sleep(MY_KNIGHT_RSS_WAIT_MS);
    }
    run.waitingMemory = false;
    const history = historyOf(deps);
    if (!history) {
      lastNote.set(job.uid, 'unavailable');
      return;
    }
    const record = await play({
      gameId: `${MY_KNIGHT_SELF_PREFIX}${randomBytes(8).toString('hex').toUpperCase()}`,
      seed: `my-knight|${job.knightId}|${job.batchId}|${i}`,
      knightId: job.knightId,
      knightName: job.knightName,
      batch: { batchId: job.batchId, batchStartedAt: job.batchStartedAt, index: i, batchSize: MY_KNIGHT_BATCH_SIZE },
      pause,
      now,
    });
    // 讀取碼沒有人拿得到（只存一個隨機雜湊）：這些局只有登入的本人看得到。
    const saved = await history.save({ record, ownerKey: job.ownerKey, tokenHash: hashPracticeHistoryToken(newPracticeHistoryToken()) });
    if (!saved) console.warn('[my-knight-self] game too large to save');
    run.done = i;
    if (i < MY_KNIGHT_BATCH_SIZE) await sleep(activity() > 0 ? MY_KNIGHT_BUSY_GAP_MS : MY_KNIGHT_GAP_MS);
  }
}

/** 打開一局（只有本人；不是「我的 AI 打的局」→ 找不到）。 */
export async function getMyKnightSelfGame(uid: string, gameId: string, deps: MyKnightSelfDeps = {}): Promise<PracticeGameRecord | null> {
  if (typeof gameId !== 'string' || !gameId.startsWith(MY_KNIGHT_SELF_PREFIX) || gameId.length > 40) return null;
  const history = historyOf(deps);
  if (!history) return null;
  const stored = await history.get(gameId);
  if (!stored || stored.ownerKey !== history.ownerKeyOf(uid) || !isMyKnightSelfRecord(stored.record) || !stored.record.myKnight) return null;
  return stored.record;
}

export type MyKnightReviewResult =
  | { ok: true; key: string; mark: SelfReviewMark | null; changed: number; reportSaved: boolean | null }
  | { ok: false; code: 'not_found' | 'invalid' | 'unavailable'; error: string };

function parseBranch(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === 0) return 0;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * 改騎士的一步（每一步預設就是「像我」，不用點）：`id` = 玩家騎士那一步的 entry id；`branch` = 分支編號（沒有 = 根局；分支在下一張 PR）。
 * `verdict: 'unlike'`（必附 `note` = 我會怎麼做）→ 記下來、寫一列「練習回報」（根局 source = myKnightSelf、分支 = ifWorld；
 * 寫不了也不擋，`reportSaved` = false）；可以再改（後面的蓋前面的）。`verdict: 'like'` = 撤回、回到預設的「像我」。
 */
export async function reviewMyKnightSelf(
  uid: string,
  gameId: string,
  body: { branch?: unknown; id?: unknown; verdict?: unknown; note?: unknown },
  deps: MyKnightSelfDeps = {},
): Promise<MyKnightReviewResult> {
  const id = typeof body.id === 'number' ? body.id : Number(body.id);
  const branch = parseBranch(body.branch);
  const verdict = body.verdict === 'like' || body.verdict === 'unlike' ? body.verdict : null;
  if (!Number.isInteger(id) || id < 1 || branch === null || !verdict) return { ok: false, code: 'invalid', error: '要寫下你會怎麼做，或撤回改動' };
  const note = sanitizeFlagNote(body.note).slice(0, MY_KNIGHT_NOTE_MAX);
  if (verdict === 'unlike' && !note) return { ok: false, code: 'invalid', error: '請寫下你會怎麼做' };
  const history = historyOf(deps);
  if (!history) return { ok: false, code: 'unavailable', error: '這台伺服器目前存不了練習局紀錄' };
  const rec = await getMyKnightSelfGame(uid, gameId, deps);
  if (!rec?.myKnight) return { ok: false, code: 'not_found', error: '找不到這一局' };
  const key = branch > 0 ? `b${branch}e${id}` : `e${id}`;
  if (!myKnightReviewKeys(rec).includes(key)) return { ok: false, code: 'invalid', error: '找不到這一步' };
  const mark: SelfReviewMark | null = verdict === 'unlike' ? { verdict, note, at: (deps.now ?? Date.now)() } : null;
  let changed = 0;
  const updated = await history.update(gameId, (r) => {
    const info = r.myKnight;
    if (!info) return;
    const target = branch > 0 ? info.branches?.find((b) => b.id === branch) : info;
    if (!target) return;
    const k = `e${id}`;
    const next = { ...target.reviews };
    if (mark) next[k] = mark;
    else delete next[k];
    target.reviews = next;
    changed = myKnightChangedCount(r);
  });
  if (!updated) return { ok: false, code: 'not_found', error: '找不到這一局' };
  let reportSaved: boolean | null = null;
  if (mark) {
    const sink = (deps.reportSink ?? globalDeps.reportSink ?? ((): null => null))();
    if (!sink) reportSaved = false;
    else {
      try {
        await sink.appendFlag(reportRow(rec, branch, id, note, mark.at));
        reportSaved = true;
      } catch (err) {
        reportSaved = false;
        console.warn(`[my-knight-self] report not written (${err instanceof Error ? err.name : 'unknown'})`);
      }
    }
  }
  return { ok: true, key, mark, changed, reportSaved };
}

export type MyKnightViewedResult =
  | { ok: true; line: string; viewedAt: number; unviewed: number }
  | { ok: false; code: 'not_found' | 'invalid' | 'unavailable'; error: string };

/**
 * 「這局看完了」：一局（`branch` 沒給 = 根局；分支在下一張 PR，要打完才能按）按一次。按過就算，重按不改時間。
 * 回傳這局還沒看完的世界線數。
 */
export async function markMyKnightSelfViewed(
  uid: string,
  gameId: string,
  body: { branch?: unknown },
  deps: MyKnightSelfDeps = {},
): Promise<MyKnightViewedResult> {
  const branch = parseBranch(body.branch);
  if (branch === null) return { ok: false, code: 'invalid', error: '找不到這條世界線' };
  const history = historyOf(deps);
  if (!history) return { ok: false, code: 'unavailable', error: '這台伺服器目前存不了練習局紀錄' };
  const rec = await getMyKnightSelfGame(uid, gameId, deps);
  if (!rec?.myKnight) return { ok: false, code: 'not_found', error: '找不到這一局' };
  if (branch > 0) {
    const br = rec.myKnight.branches?.find((b) => b.id === branch);
    if (!br) return { ok: false, code: 'invalid', error: '找不到這條世界線' };
    if (!br.line.winner) return { ok: false, code: 'invalid', error: '這條世界線還沒打完' };
  }
  const now = (deps.now ?? Date.now)();
  let viewedAt = now;
  let unviewed = 0;
  const updated = await history.update(gameId, (r) => {
    const info = r.myKnight;
    if (!info) return;
    const target = branch > 0 ? info.branches?.find((b) => b.id === branch) : info;
    if (!target) return;
    target.viewedAt = target.viewedAt ?? now;
    viewedAt = target.viewedAt;
    unviewed = myKnightUnviewedLines(r).length;
  });
  if (!updated) return { ok: false, code: 'not_found', error: '找不到這一局' };
  return { ok: true, line: branch > 0 ? `b${branch}` : 'root', viewedAt, unviewed };
}

/** 「我不會這樣」→ 練習回報的一列（根局 source = myKnightSelf；分支 = ifWorld）。 */
export function reportRow(rec: PracticeGameRecord, branch: number, id: number, note: string, at: number): PracticeFlagRow {
  const info = rec.myKnight!;
  const br = branch > 0 ? info.branches.find((b) => b.id === branch) : undefined;
  const e = (br ? br.line.entries : rec.entries).find((x) => x.id === id)!;
  return {
    at,
    roomId: br ? `${rec.gameId}#${br.id}` : rec.gameId,
    round: e.round,
    attempt: e.attempt,
    botSeat: e.botSeat,
    botRole: e.botRole,
    kind: e.kind,
    decision: e.action,
    reason: e.reason + (e.rule ? `（${e.rule}）` : ''),
    note: `${info.knightName}｜我會：${note}`,
    source: br ? 'ifWorld' : 'myKnightSelf',
  };
}
