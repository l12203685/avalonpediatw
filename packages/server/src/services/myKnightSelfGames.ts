/**
 * 「讓我的 AI 打 10 局」（站長 2026-12-09 規格；方案文件 `docs/ai/my_knight_self_games_plan.md`）。
 *
 * 玩家在「我的騎士」頁按一下 → 伺服器背景打 10 局（1 席是他自己的 AI騎士、9 席百科AI；`practice/myKnightSelfPlay.ts`）→
 * 每一局存進「我的練習局」同一個分頁（`source: 'myKnightSelf'`、同一個玩家欄 HMAC、另外保留最近 20 局）→
 * 玩家看每一局：騎士的每一步預設就是「確認沒問題（像我）」，不用逐步點；不像的按「改」→「我不會這樣（附我會怎麼做）」。
 * 每局看完按一次「這局看完了」。
 * 樹狀 if 世界線：「改」的時候可以順便給一個動作（例如 1-4 派 149 改成 478）→ 排進同一個佇列，用同一個種子重播到那一步、
 * 換成玩家的動作、同樣的 AI 接著打完，存成那一局的一個分支（`MyKnightSelfInfo.branches`）。每局最多 `MY_KNIGHT_MAX_BRANCHES` 個分支、
 * 最多 `MY_KNIGHT_MAX_DEPTH` 層；到上限時「我不會這樣」照樣記、照樣寫回報，只是不再分支。
 * 分支也要打完、按過「看完了」才算看完（還在排隊或打的分支也擋門檻）。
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
  MY_KNIGHT_MAX_BRANCHES,
  MY_KNIGHT_MAX_DEPTH,
  myKnightChangedCount,
  myKnightLineById,
  myKnightLineOf,
  myKnightLineReviewKeys,
  myKnightReviewKeys,
  myKnightUnviewedLines,
  type MyKnightActionLogItem,
  type MyKnightBranch,
  newPracticeHistoryToken,
  type PracticeGameRecord,
  type PracticeGameSummary,
  type PracticeHistoryStore,
  type SelfReviewMark,
} from '../practice/PracticeHistoryStore';
import { myKnightBatchPlan } from '../practice/myKnightFocus';
import {
  MyKnightReplayError,
  MyKnightScenarioNotFound,
  MyKnightScenarioStopped,
  playMyKnightSelfGame,
  type MyKnightPlayerAction,
  type MyKnightSelfGameArgs,
} from '../practice/myKnightSelfPlay';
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

/** 「練習回報」（沒接上 → null）。 */
export function myKnightReportSink(deps: MyKnightSelfDeps = {}): PracticeFlagSink | null {
  return (deps.reportSink ?? globalDeps.reportSink ?? ((): null => null))();
}

interface BatchJob {
  type: 'batch';
  uid: string;
  ownerKey: string;
  knightId: string;
  knightName: string;
  batchId: string;
  batchStartedAt: number;
  deps: MyKnightSelfDeps;
}

/** 樹狀 if 世界線：從 `parent`（0 = 根局）那條線上第 `fromDecision` 個決定（騎士的 `fromEntryId` 那一步）改成 `action` 接著打完。 */
interface BranchJob {
  type: 'branch';
  uid: string;
  ownerKey: string;
  gameId: string;
  parent: number;
  depth: number;
  fromEntryId: number;
  fromDecision: number;
  action: MyKnightPlayerAction;
  note: string;
  deps: MyKnightSelfDeps;
}

/**
 * 其他背景工作（例如本人練習局對照 `services/myKnightOwnPractice.ts`）：排進同一個佇列，一次一件、用同一套限流。
 * `run` 回 'memory' = 記憶體一直太高沒做；丟錯 = 失敗。`key` 同一位玩家同一件工作只排一次。
 */
interface TaskJob {
  type: 'task';
  uid: string;
  key: string;
  run: (pace: MyKnightPace) => Promise<'memory' | 'invalid' | 'error' | void>;
  deps: MyKnightSelfDeps;
}

/** 給背景工作用的限流：每個決定之前呼叫 `pause`；開工前 `waitMemory`（false = 一直太高）。 */
export interface MyKnightPace {
  pause: () => Promise<void>;
  waitMemory: () => Promise<boolean>;
}

type Job = BatchJob | BranchJob | TaskJob;

interface Running {
  job: Job;
  done: number;
  total: number;
  waitingMemory: boolean;
}

const queue: Job[] = [];
let current: Running | null = null;
/** 上一批怎麼結束的（只在記憶體；只放代碼）。 */
const lastNote = new Map<string, 'memory' | 'error' | 'unavailable' | 'skipped'>();
/** 分支沒打成的原因（局號 → 代碼；只在記憶體）。 */
const branchNote = new Map<string, 'invalid' | 'memory' | 'error' | 'limit'>();
/** 背景工作上一次沒做成的原因（`uid|key` → 代碼；只在記憶體）。 */
const taskNote = new Map<string, 'invalid' | 'memory' | 'error'>();
let pumping: Promise<void> | null = null;
/**
 * 分支在「寫紀錄、寫練習回報」的空檔先佔位（還沒進佇列）：同一步同時按兩次、同時按很多步、同時開新的一批，
 * 都看得到這個位置（重複、上限、排隊上限、開新一批的檢查都算進去）。進佇列或放棄時同步拿掉。
 */
const branchReserved: Array<{ uid: string; gameId: string; parent: number; fromEntryId: number; action: MyKnightPlayerAction }> = [];

/** 只給測試用。 */
export function resetMyKnightSelfForTests(): void {
  queue.length = 0;
  branchReserved.length = 0;
  current = null;
  lastNote.clear();
  branchNote.clear();
  taskNote.clear();
  pumping = null;
  globalDeps = {};
}

function allJobs(): Array<{ job: Job; running: boolean }> {
  return [...(current ? [{ job: current.job, running: true }] : []), ...queue.map((job) => ({ job, running: false }))];
}

/** 這位玩家排隊中／正在打的分支。 */
function branchJobsOf(uid: string, gameId?: string): Array<{ job: BranchJob; running: boolean }> {
  return allJobs().filter((x): x is { job: BranchJob; running: boolean } => x.job.type === 'branch' && x.job.uid === uid && (!gameId || x.job.gameId === gameId));
}

function hasBatchJob(uid: string): boolean {
  return allJobs().some((x) => x.job.type === 'batch' && x.job.uid === uid);
}

/** 現在有沒有「我的 AI 打 10 局」在打或排隊（1／0；分支也算）。背景自我對戰看這個讓路，兩邊不同時開局。 */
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

/** 這位玩家的這件背景工作：排隊中（前面還有幾件）／正在做／沒有。 */
export function myKnightTaskState(uid: string, key: string): { state: 'queued' | 'running'; queuePosition?: number } | null {
  if (current?.job.type === 'task' && current.job.uid === uid && current.job.key === key) return { state: 'running' };
  const i = queue.findIndex((j) => j.type === 'task' && j.uid === uid && j.key === key);
  return i >= 0 ? { state: 'queued', queuePosition: i + (current ? 1 : 0) } : null;
}

/** 這件背景工作上一次沒做成的原因（做成了就清掉）。 */
export function myKnightTaskNote(uid: string, key: string): 'invalid' | 'memory' | 'error' | undefined {
  return taskNote.get(`${uid}|${key}`);
}

/** 排一件背景工作（同一件已經在排 → exists；排隊的太多 → queue_full）。 */
export function enqueueMyKnightTask(
  uid: string,
  key: string,
  run: TaskJob['run'],
  deps: MyKnightSelfDeps = {},
): 'queued' | 'running' | 'exists' | 'queue_full' {
  if (myKnightTaskState(uid, key)) return 'exists';
  // 分支在寫回報時先佔的位置也算（不然分支進佇列時會超過上限）。
  if (queue.length + branchReserved.length >= MY_KNIGHT_QUEUE_MAX * 2) return 'queue_full';
  queue.push({ type: 'task', uid, key, run, deps });
  taskNote.delete(`${uid}|${key}`);
  const state = current ? 'queued' : 'running';
  kick();
  return state;
}

export type MyKnightSelfCode = 'not_approved' | 'no_knight' | 'unavailable' | 'unconfirmed' | 'running' | 'queue_full';

export interface MyKnightEligibility {
  ok: boolean;
  code?: 'not_approved' | 'no_knight';
  reason?: string;
  knight?: Knight;
  /** 用練習局訓練過（有練習層）。沒有也能打，網站上提醒先訓練。 */
  trained: boolean;
}

/** 有沒有自己的 AI騎士（給其他用到騎士的功能，例如本人練習局對照）。 */
export function myKnightEligibility(uid: string, deps: MyKnightSelfDeps = {}): MyKnightEligibility {
  return eligibility(uid, deps);
}

function eligibility(uid: string, deps: MyKnightSelfDeps): MyKnightEligibility {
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
   * 最新一批還沒看完的：幾條世界線（根局＋分支，含還在打的分支）、哪幾局。`played` = 這一批存下來幾局、`batchSize` = 一批應該幾局：
   * 伺服器中途重開（排隊與進行中只在記憶體）或打到一半停了，這一批就只有 `played` 局；門檻只算存下來的局，看完就能再打下一批。
   */
  gate: { batchId: string | null; pending: number; games: MyKnightGateGame[]; played: number; batchSize: number };
  /** 排隊中或正在打的分支數（打完才能叫下一批）。 */
  branchesRunning?: number;
  canStart: boolean;
  lastNote?: 'memory' | 'error' | 'unavailable' | 'skipped';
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
  if (current?.job.type === 'batch' && current.job.uid === uid) {
    return { state: 'running', progress: { done: current.done, total: current.total, waitingMemory: current.waitingMemory } };
  }
  const i = queue.findIndex((j) => j.type === 'batch' && j.uid === uid);
  if (i >= 0) return { state: 'queued', queuePosition: i + (current ? 1 : 0) };
  return { state: 'idle' };
}

/** 門檻再加上還在排隊或正在打的分支（還沒打完 = 還沒看完）。 */
function withBranchJobs(gate: MyKnightSelfStatus['gate'], games: readonly PracticeGameSummary[], uid: string): MyKnightSelfStatus['gate'] {
  if (!gate.batchId) return gate;
  const jobs = branchJobsOf(uid);
  if (jobs.length === 0) return gate;
  const byGame = new Map(gate.games.map((g) => [g.gameId, { ...g }]));
  let extra = 0;
  for (const { job } of jobs) {
    const g = games.find((x) => x.gameId === job.gameId && x.myKnight?.batchId === gate.batchId);
    if (!g) continue;
    extra++;
    const row = byGame.get(job.gameId) ?? { gameId: job.gameId, index: g.myKnight!.index, unviewed: 0 };
    row.unviewed++;
    byGame.set(job.gameId, row);
  }
  return { ...gate, pending: gate.pending + extra, games: [...byGame.values()].sort((a, b) => a.index - b.index) };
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
    return { ...base, eligible: false, code: 'unavailable', reason: '這台伺服器目前存不了練習局紀錄，沒辦法讓 AI 打局。', gate: gateOf([]), branchesRunning: 0, canStart: false, games: [] };
  }
  const games = await history.listMyKnightSelf(history.ownerKeyOf(uid));
  const gate = withBranchJobs(gateOf(games), games, uid);
  const branchesRunning = branchJobsOf(uid).length;
  // 還在寫回報、還沒進佇列的分支（佔位）也不能開新的一批（跟按下去時的檢查一致）。
  const canStart = el.ok && base.state === 'idle' && gate.pending === 0 && branchesRunning === 0 && !branchReserved.some((r) => r.uid === uid);
  return {
    ...base,
    eligible: el.ok,
    ...(el.code ? { code: el.code, reason: el.reason } : {}),
    gate,
    branchesRunning,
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
  if (hasBatchJob(uid)) return { ok: false, code: 'running', error: '你的 AI 已經在打（或排隊中），打完再按' };
  if (branchJobsOf(uid).length > 0 || branchReserved.some((r) => r.uid === uid)) return { ok: false, code: 'running', error: '你改的 if 世界線還在打，打完、看完再按' };
  const history = historyOf(deps);
  if (!history) return { ok: false, code: 'unavailable', error: '這台伺服器目前存不了練習局紀錄' };
  const ownerKey = history.ownerKeyOf(uid);
  const listed = await history.listMyKnightSelf(ownerKey);
  const gate = withBranchJobs(gateOf(listed), listed, uid);
  if (gate.pending > 0) {
    const which = gate.games.map((g) => `第 ${g.index} 局`).join('、');
    return { ok: false, code: 'unconfirmed', error: `上一批還有 ${which} 沒按「這局看完了」，都看完才能再打 10 局`, pending: gate.pending };
  }
  // 再查一次（等試算表的時候可能已經按過了）。
  if (hasBatchJob(uid) || branchJobsOf(uid).length > 0 || branchReserved.some((r) => r.uid === uid)) return { ok: false, code: 'running', error: '你的 AI 已經在打（或排隊中），打完再按' };
  if (queue.length + branchReserved.length >= MY_KNIGHT_QUEUE_MAX) return { ok: false, code: 'queue_full', error: '現在排隊的人太多，請過幾分鐘再試' };
  const now = (deps.now ?? Date.now)();
  queue.push({
    type: 'batch',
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
        current = { job, done: 0, total: job.type === 'batch' ? MY_KNIGHT_BATCH_SIZE : 1, waitingMemory: false };
        try {
          if (job.type === 'batch') await runBatch(job, current);
          else if (job.type === 'branch') await runBranch(job, current);
          else await runTask(job, current);
        } catch (err) {
          if (job.type === 'batch') lastNote.set(job.uid, 'error');
          else if (job.type === 'branch') branchNote.set(job.gameId, err instanceof MyKnightReplayError ? 'invalid' : 'error');
          else taskNote.set(`${job.uid}|${job.key}`, 'error');
          console.warn(`[my-knight-self] ${job.type} failed (${err instanceof Error ? err.name : 'unknown'})`);
        } finally {
          current = null;
        }
      }
    } finally {
      pumping = null;
    }
  })();
}

/** 限流：每個決定之前的讓出、每局開打前的記憶體檢查（批次與分支共用）。 */
function pacing(deps: MyKnightSelfDeps, run: Running): {
  sleep: (ms: number) => Promise<void>;
  activity: () => number;
  pause: () => Promise<void>;
  waitMemory: () => Promise<boolean>;
  waitBackground: () => Promise<void>;
} {
  const sleep = deps.sleep ?? defaultSleep;
  const yieldLoop = deps.yieldLoop ?? defaultYield;
  const activity = deps.activity ?? globalDeps.activity ?? ((): number => 0);
  const rss = deps.rssBytes ?? ((): number => process.memoryUsage().rss);
  const maxRss = (deps.maxRssMb ?? rssLimitMb()) * 1024 * 1024;
  const heapStats = deps.heapStats ?? readHeapStats;
  const maxHeapPct = sanitizeHeapPct(deps.maxHeapPct, heapLimitPct());
  const collectGarbage = deps.collectGarbage ?? collectGarbageIfExposed;
  const now = deps.now ?? Date.now;
  let lastResume = Date.now();
  const pause = async (): Promise<void> => {
    const worked = Date.now() - lastResume;
    if (activity() > 0) await sleep(Math.min(MY_KNIGHT_BUSY_STEP_MAX_MS, Math.max(MY_KNIGHT_BUSY_STEP_MS, worked)));
    else await yieldLoop();
    lastResume = Date.now();
  };
  // 背景自我對戰手上那一局還在打就先等它打完（它每局開打前看得到我們在排隊，不會再開下一局），兩邊不疊在一起吃記憶體。
  // 最多等 MY_KNIGHT_BG_MAX_WAITS 次；等不到（或探測壞掉）就照打，後面每局開打前還有記憶體檢查。批次與分支開工前各叫一次。
  const backgroundBusy = deps.backgroundBusy ?? globalDeps.backgroundBusy ?? ((): boolean => false);
  const backgroundStillPlaying = (): boolean => {
    try {
      return backgroundBusy() === true;
    } catch {
      return false;
    }
  };
  const waitBackground = async (): Promise<void> => {
    for (let waited = 0; waited < MY_KNIGHT_BG_MAX_WAITS && backgroundStillPlaying(); waited++) {
      await sleep(MY_KNIGHT_BG_WAIT_MS);
    }
  };
  /** false = 一直太高，放棄。 */
  const waitMemory = async (): Promise<boolean> => {
    let waits = 0;
    // RSS 太高或 V8 heap 快滿都等（heap 上限比 RSS 上限低的機器上，只看 RSS 擋不到 heap 爆掉）。
    // 已經連續等了幾次還是超過（不管是 RSS 還是 heap；V8 閒著不一定自己回收，那些垃圾也算在 RSS 裡）：
    // 叫得到完整回收就叫一次、兩個都再量一次；叫不到就照舊等。
    // 完整回收會卡住事件迴圈，所以：
    //   - 整個程序 5 分鐘內最多叫一次（跟背景自我對戰共用，見 heapPressure.ts 的 requestForcedGc）；剛叫過還是超過就只是繼續等。
    //   - 有真人在打（正式局＋練習局，跟上面放慢用的是同一個探測）就不叫。這一批是使用者自己按的，可是別人的局不該因此卡住；
    //     代價是真人一直在打、垃圾又不會自己回收時，等滿 MY_KNIGHT_RSS_MAX_WAITS 次就停（批次 lastNote = memory、分支 branchNote = memory）。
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
      if (waits >= MY_KNIGHT_RSS_MAX_WAITS) return false;
      run.waitingMemory = true;
      waits++;
      await sleep(MY_KNIGHT_RSS_WAIT_MS);
    }
    run.waitingMemory = false;
    lastResume = Date.now();
    return true;
  };
  return { sleep, activity, pause, waitMemory, waitBackground };
}

async function runBatch(job: BatchJob, run: Running): Promise<void> {
  const deps = job.deps;
  const { sleep, activity, pause, waitMemory, waitBackground } = pacing(deps, run);
  const play = deps.play ?? playMyKnightSelfGame;
  const now = deps.now ?? Date.now;
  await waitBackground();
  // 10 局 = 2 個角色 × 5 個 spot（practice/myKnightFocus.ts），照 S1～S5、先忠臣再派西排。
  // 每一局是自然打出 spot 的局：對不上就換種子重打（practice/myKnightSelfPlay.ts findMyKnightScenarioGame），每打一局之前都看記憶體。
  const plan = myKnightBatchPlan();
  let skipped = 0;
  for (let i = 1; i <= MY_KNIGHT_BATCH_SIZE; i++) {
    if (!(await waitMemory())) {
      lastNote.set(job.uid, 'memory');
      console.warn('[my-knight-self] batch stopped: memory stayed high');
      return;
    }
    const history = historyOf(deps);
    if (!history) {
      lastNote.set(job.uid, 'unavailable');
      return;
    }
    let record: PracticeGameRecord;
    try {
      record = await play({
        gameId: `${MY_KNIGHT_SELF_PREFIX}${randomBytes(8).toString('hex').toUpperCase()}`,
        seed: `my-knight|${job.knightId}|${job.batchId}|${i}`,
        knightId: job.knightId,
        knightName: job.knightName,
        batch: { batchId: job.batchId, batchStartedAt: job.batchStartedAt, index: i, batchSize: MY_KNIGHT_BATCH_SIZE },
        scenario: plan[i - 1],
        pause,
        now,
        beforeTry: waitMemory,
      });
    } catch (err) {
      if (err instanceof MyKnightScenarioStopped) {
        lastNote.set(job.uid, 'memory');
        console.warn('[my-knight-self] batch stopped: memory stayed high');
        return;
      }
      // 自然打＋備案都找不到這個 spot（極少）：這一局跳過，接著打下一局（門檻只算存下來的局）；打完告訴玩家少了局（`skipped`）。
      if (err instanceof MyKnightScenarioNotFound) {
        console.warn(`[my-knight-self] game ${i} skipped: ${err.message}`);
        skipped++;
        run.done = i;
        continue;
      }
      throw err;
    }
    // 讀取碼沒有人拿得到（只存一個隨機雜湊）：這些局只有登入的本人看得到。
    const saved = await history.save({ record, ownerKey: job.ownerKey, tokenHash: hashPracticeHistoryToken(newPracticeHistoryToken()) });
    if (!saved) console.warn('[my-knight-self] game too large to save');
    run.done = i;
    if (i < MY_KNIGHT_BATCH_SIZE) await sleep(activity() > 0 ? MY_KNIGHT_BUSY_GAP_MS : MY_KNIGHT_GAP_MS);
  }
  if (skipped > 0) lastNote.set(job.uid, 'skipped');
}

/** 打一個分支：同一個種子重播到分歧點、換成玩家的動作、接著打完，存進那一局的 `branches`。 */
async function runBranch(job: BranchJob, run: Running): Promise<void> {
  const deps = job.deps;
  const { pause, waitMemory, waitBackground } = pacing(deps, run);
  const play = deps.play ?? playMyKnightSelfGame;
  const now = deps.now ?? Date.now;
  const history = historyOf(deps);
  if (!history) {
    branchNote.set(job.gameId, 'error');
    return;
  }
  const stored = await history.get(job.gameId);
  const rec = stored && stored.ownerKey === job.ownerKey && isMyKnightSelfRecord(stored.record) ? stored.record : null;
  const info = rec?.myKnight;
  const parent = rec ? myKnightLineById(rec, job.parent) : null;
  if (!rec || !info || !parent) {
    branchNote.set(job.gameId, 'error');
    return;
  }
  if ((info.branches ?? []).length >= MY_KNIGHT_MAX_BRANCHES) {
    branchNote.set(job.gameId, 'limit');
    return;
  }
  await waitBackground();
  if (!(await waitMemory())) {
    branchNote.set(job.gameId, 'memory');
    console.warn('[my-knight-self] branch skipped: memory stayed high');
    return;
  }
  const played = await play({
    gameId: `${rec.gameId}-B${(info.branches ?? []).length + 1}`,
    seed: info.seed,
    knightId: info.knightId,
    knightName: info.knightName,
    batch: { batchId: info.batchId, batchStartedAt: info.batchStartedAt, index: info.index, batchSize: info.batchSize },
    // spot 的局：照父線的座位與角色重播（第四局派票每局的座位不一定一樣）。
    ...(info.scenario ? { scenario: info.scenario, knightSeat: info.knightSeat } : {}),
    pause,
    now,
    script: { log: parent.line.actionLog, parentEntries: parent.line.entries, fork: { d: job.fromDecision, action: job.action, note: job.note } },
  });
  let saved = false;
  let duplicate = false;
  const written = await history.update(job.gameId, (r) => {
    const target = r.myKnight;
    if (!target) return;
    const branches = target.branches ?? [];
    if (branches.length >= MY_KNIGHT_MAX_BRANCHES) return;
    // 同一條線、同一步、同一個動作已經有分支了（例如兩個請求撞在一起）→ 不再存一份。
    if (branches.some((b) => b.parent === job.parent && b.fromEntryId === job.fromEntryId && sameAction(b.playerAction, job.action))) {
      duplicate = true;
      return;
    }
    const branch: MyKnightBranch = {
      id: branches.reduce((m, b) => Math.max(m, b.id), 0) + 1,
      parent: job.parent,
      depth: job.depth,
      fromEntryId: job.fromEntryId,
      fromDecision: job.fromDecision,
      playerAction: job.action,
      note: job.note,
      createdAt: now(),
      line: myKnightLineOf(played),
      reviews: {},
    };
    target.branches = [...branches, branch];
    saved = true;
  });
  // 寫不進去（紀錄太大、找不到那一列）→ 沒存，原因記 error；寫進去了但已經滿 3 個 → limit。
  if (!written) branchNote.set(job.gameId, 'error');
  else if (!saved && !duplicate) branchNote.set(job.gameId, 'limit');
  else branchNote.delete(job.gameId);
  run.done = 1;
}

async function runTask(job: TaskJob, run: Running): Promise<void> {
  const { pause, waitMemory, waitBackground } = pacing(job.deps, run);
  // 跟批次、分支一樣：背景自我對戰手上那一局先等它打完（最多等 MY_KNIGHT_BG_MAX_WAITS 次）。
  await waitBackground();
  const result = await job.run({ pause, waitMemory });
  if (result) taskNote.set(`${job.uid}|${job.key}`, result);
  else taskNote.delete(`${job.uid}|${job.key}`);
  run.done = 1;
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

/**
 * 「改」的時候給了動作 → 分支的結果：queued 排進佇列；same 跟原本一樣（不分支）；limit 這局已經 `MY_KNIGHT_MAX_BRANCHES` 個分支；
 * depth 已經是第 `MY_KNIGHT_MAX_DEPTH` 層；duplicate 同一步已經改成同一個動作分過了；queue_full 排隊的太多。
 * 除了 queued，「我不會這樣」都照樣記、照樣寫回報。
 */
export type MyKnightBranchOutcome = 'queued' | 'same' | 'limit' | 'depth' | 'duplicate' | 'queue_full';

export type MyKnightReviewResult =
  | { ok: true; key: string; mark: SelfReviewMark | null; changed: number; reportSaved: boolean | null; branch?: MyKnightBranchOutcome }
  | { ok: false; code: 'not_found' | 'invalid' | 'unavailable'; error: string };

const isSeat = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 10;

/**
 * 玩家給的動作 → 跟完整動作紀錄同一種寫法；不合法 → 錯誤訊息。`orig` = 原本那一步（種類、隊伍大小、湖的目標都照它）。
 * 這裡只擋一眼看得出來的；在那個局面合不合法（例如湖過的人不能再湖）由重播檢查。
 */
export function normalizeMyKnightAction(raw: unknown, orig: MyKnightActionLogItem, knightTeam: 'good' | 'evil'): MyKnightPlayerAction | string {
  if (!raw || typeof raw !== 'object') return '動作格式不對';
  const a = raw as Record<string, unknown>;
  if (a.kind !== orig.kind) return '只能改成同一種動作';
  switch (orig.kind) {
    case 'team_propose': {
      const team = Array.isArray(a.team) ? a.team : [];
      const uniq = [...new Set(team)];
      if (!uniq.every(isSeat) || uniq.length !== team.length || uniq.length !== (orig.team ?? []).length) return `要選 ${(orig.team ?? []).length} 家`;
      return { kind: 'team_propose', team: (uniq as number[]).sort((x, y) => x - y) };
    }
    case 'team_vote':
      return typeof a.vote === 'boolean' ? { kind: 'team_vote', vote: a.vote } : '要選贊成或反對';
    case 'quest_card':
      if (a.card !== 'success' && a.card !== 'fail') return '要選成功或失敗';
      if (a.card === 'fail' && knightTeam !== 'evil') return '好人只能出成功';
      return { kind: 'quest_card', card: a.card };
    case 'lake_target':
      return isSeat(a.target) && a.target !== orig.seat ? { kind: 'lake_target', target: a.target } : '要選另一家';
    case 'lake_declare':
      return a.claim === 'good' || a.claim === 'evil' || a.claim === null
        ? { kind: 'lake_declare', target: orig.target, claim: a.claim }
        : '要選好人、壞人或不公開';
    case 'assassinate':
      return isSeat(a.target) && a.target !== orig.seat ? { kind: 'assassinate', target: a.target } : '要選另一家';
    default:
      return '這一步不能改';
  }
}

function sameAction(a: MyKnightPlayerAction, b: MyKnightPlayerAction): boolean {
  return a.kind === b.kind
    && [...(a.team ?? [])].sort((x, y) => x - y).join(',') === [...(b.team ?? [])].sort((x, y) => x - y).join(',')
    && a.vote === b.vote && a.card === b.card && a.target === b.target
    && (a.kind !== 'lake_declare' || (a.claim ?? null) === (b.claim ?? null));
}

function actionOf(it: MyKnightActionLogItem): MyKnightPlayerAction {
  const out: Partial<MyKnightActionLogItem> = { ...it };
  delete out.d;
  delete out.seat;
  delete out.e;
  return out as MyKnightPlayerAction;
}

function parseBranch(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === 0) return 0;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * 改騎士的一步（每一步預設就是「像我」，不用點）：`id` = 玩家騎士那一步的 entry id；`branch` = 在哪條世界線上（沒有 = 根局）。
 * `verdict: 'unlike'`（必附 `note` = 我會怎麼做）→ 記下來、寫一列「練習回報」（根局 source = myKnightSelf、分支 = ifWorld；
 * 寫不了也不擋，`reportSaved` = false）；可以再改（後面的蓋前面的）。`verdict: 'like'` = 撤回、存成「像我」（explicit；不寫回報）。
 * 另外給 `action`（我會改成的動作）→ 開一條樹狀 if 世界線：從這一步換成這個動作接著打完（見 `MyKnightBranchOutcome`）。
 */
export async function reviewMyKnightSelf(
  uid: string,
  gameId: string,
  body: { branch?: unknown; id?: unknown; verdict?: unknown; note?: unknown; action?: unknown },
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
  // 要開分支：先檢查動作（不合法就整個不存，讓玩家改）。
  let fork: { action: MyKnightPlayerAction; depth: number; fromDecision: number; outcome: MyKnightBranchOutcome } | null = null;
  if (verdict === 'unlike' && body.action !== undefined && body.action !== null) {
    const parent = myKnightLineById(rec, branch);
    const orig = parent?.line.actionLog.find((x) => x.e === id);
    const entry = parent?.line.entries.find((x) => x.id === id);
    if (!parent || !orig || !entry) return { ok: false, code: 'invalid', error: '這一步沒有完整動作紀錄，不能從這裡分支' };
    const action = normalizeMyKnightAction(body.action, orig, entry.botTeam);
    if (typeof action === 'string') return { ok: false, code: 'invalid', error: action };
    const depth = parent.depth + 1;
    const existing = [
      ...(rec.myKnight.branches ?? []).map((b) => ({ parent: b.parent, fromEntryId: b.fromEntryId, action: b.playerAction })),
      ...branchJobsOf(uid, gameId).map(({ job }) => ({ parent: job.parent, fromEntryId: job.fromEntryId, action: job.action })),
      ...branchReserved.filter((r) => r.uid === uid && r.gameId === gameId),
    ];
    let outcome: MyKnightBranchOutcome = 'queued';
    if (sameAction(action, actionOf(orig))) outcome = 'same';
    else if (depth > MY_KNIGHT_MAX_DEPTH) outcome = 'depth';
    else if (existing.some((b) => b.parent === branch && b.fromEntryId === id && sameAction(b.action, action))) outcome = 'duplicate';
    else if (existing.length >= MY_KNIGHT_MAX_BRANCHES) outcome = 'limit';
    else if (queue.length + branchReserved.length >= MY_KNIGHT_QUEUE_MAX * 2) outcome = 'queue_full';
    fork = { action, depth, fromDecision: orig.d, outcome };
  }
  // 要排分支：上面的檢查跟下面真的排進佇列之間還要等試算表與練習回報，先同步佔位，結束時（不管成不成）同步拿掉。
  const reservation = fork?.outcome === 'queued' ? { uid, gameId, parent: branch, fromEntryId: id, action: fork.action } : null;
  if (reservation) branchReserved.push(reservation);
  const release = (): void => {
    const i = reservation ? branchReserved.indexOf(reservation) : -1;
    if (i >= 0) branchReserved.splice(i, 1);
  };
  const reviewAndQueue = async (): Promise<MyKnightReviewResult> => {
    const at = (deps.now ?? Date.now)();
    const mark: SelfReviewMark = verdict === 'unlike' ? { verdict, note, at } : { verdict: 'like', at };
    let changed = 0;
    const updated = await history.update(gameId, (r) => {
      const info = r.myKnight;
      if (!info) return;
      const target = branch > 0 ? info.branches?.find((b) => b.id === branch) : info;
      if (!target) return;
      const k = `e${id}`;
      const next = { ...target.reviews };
      next[k] = mark;
      target.reviews = next;
      changed = myKnightChangedCount(r);
    });
    if (!updated) return { ok: false, code: 'not_found', error: '找不到這一局' };
    let reportSaved: boolean | null = null;
    if (mark.verdict === 'unlike') {
      const sink = myKnightReportSink(deps);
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
    if (fork?.outcome === 'queued') {
      release();
      queue.push({
        type: 'branch',
        uid,
        ownerKey: history.ownerKeyOf(uid),
        gameId,
        parent: branch,
        depth: fork.depth,
        fromEntryId: id,
        fromDecision: fork.fromDecision,
        action: fork.action,
        note,
        deps,
      });
      branchNote.delete(gameId);
      kick();
    }
    return { ok: true, key, mark, changed, reportSaved, ...(fork ? { branch: fork.outcome } : {}) };
  };
  try {
    return await reviewAndQueue();
  } finally {
    release();
  }
}

/** 打開一局時另外帶的：分支上限、還在排隊或打的分支、上一個分支沒打成的原因。 */
export function myKnightBranchStatus(uid: string, gameId: string): {
  limits: { maxBranches: number; maxDepth: number };
  branchJobs: Array<{ parent: number; fromEntryId: number; state: 'queued' | 'running' }>;
  branchNote?: 'invalid' | 'memory' | 'error' | 'limit';
} {
  const note = branchNote.get(gameId);
  return {
    limits: { maxBranches: MY_KNIGHT_MAX_BRANCHES, maxDepth: MY_KNIGHT_MAX_DEPTH },
    branchJobs: branchJobsOf(uid, gameId).map(({ job, running }) => ({ parent: job.parent, fromEntryId: job.fromEntryId, state: running ? 'running' : 'queued' })),
    ...(note ? { branchNote: note } : {}),
  };
}

export type MyKnightViewedResult =
  | { ok: true; line: string; viewedAt: number; unviewed: number; reviews: Record<string, SelfReviewMark>; implicitLikes: number }
  | { ok: false; code: 'not_found' | 'invalid' | 'unavailable'; error: string };

/**
 * 「這局看完了」：一局（`branch` 沒給 = 根局；分支要打完才能按）按一次。按過就算，重按不改時間。
 * 站長 2026-12-13「其他沒特別回饋的就視為動作相同」：這條世界線上你的 AI騎士 每一步，沒有回饋的都補存「像我」（`implicit: true`）。
 * 回傳這局還沒看完的世界線數、這條線存好的回饋（`reviews`）、這次補了幾步（`implicitLikes`）。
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
  let reviews: Record<string, SelfReviewMark> = {};
  let implicitLikes = 0;
  const updated = await history.update(gameId, (r) => {
    const info = r.myKnight;
    if (!info) return;
    const target = branch > 0 ? info.branches?.find((b) => b.id === branch) : info;
    if (!target) return;
    const next = { ...target.reviews };
    implicitLikes = 0;
    for (const k of myKnightLineReviewKeys(r, branch)) {
      if (next[k]) continue;
      next[k] = { verdict: 'like', at: now, implicit: true };
      implicitLikes++;
    }
    target.reviews = next;
    reviews = next;
    target.viewedAt = target.viewedAt ?? now;
    viewedAt = target.viewedAt;
    unviewed = myKnightUnviewedLines(r).length + branchJobsOf(uid, gameId).length;
  });
  if (!updated) return { ok: false, code: 'not_found', error: '找不到這一局' };
  return { ok: true, line: branch > 0 ? `b${branch}` : 'root', viewedAt, unviewed, reviews, implicitLikes };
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
