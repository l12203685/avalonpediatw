/**
 * 「用我的練習局更新」（站長 2026-12-03）：伺服器上、玩家按了才跑的擬合。
 *
 * 誰可以：登入的正式帳號、騎士已經認領核准給這個帳號（`playerKnightsStore.getApprovedKnightByUid`）、
 * 而且自己打開了「用我的練習局訓練我的 AI騎士」（預設關）。
 * 用什麼：「我的練習局」裡同一個帳號存下來、打完的練習局（帳號 → 玩家欄的 HMAC 要一樣，訪客身分打的不算），
 * 每一局只用玩家自己那個座位的決策（`arena/practiceFit.ts`）。
 * 多快一次：同一個人每 `PRACTICE_REFIT_COOLDOWN_MS`（6 小時）一次；練習局不夠時 10 分鐘後可以再試。
 * 整台伺服器一次只跑一個；重播時每一步讓出事件迴圈（setImmediate），正在打的局不會卡。
 * 結果只存開關值與數字（`savePracticeRun`）；log 只印步驟，不印玩家或內容。
 */
import { getKnight, listKnights, type Knight } from '../arena/knights';
import { collectPracticeSpots, fitPracticeLayer, PRACTICE_MIN_GAMES, replayGameFromPracticeRecord } from '../arena/practiceFit';
import { layerKnobKeys } from '../arena/profile';
import type { ReplayGame } from '../ai/benchmark/sheetsReplay';
import { isMyKnightSelfRecord, isUnfinishedRecord, type PracticeHistoryStore } from '../practice/PracticeHistoryStore';
import {
  getPlayerKnightsStore,
  normalizePlayerIdKey,
  practiceBindingOf,
  type PlayerKnightPracticeLayer,
  type PlayerKnightPracticeRun,
  type PlayerKnightRecord,
  type PlayerKnightsStore,
} from './playerKnightsStore';

export const PRACTICE_REFIT_COOLDOWN_MS = 6 * 60 * 60 * 1000;
export const PRACTICE_RETRY_SHORT_MS = 10 * 60 * 1000;
/** 最多讀幾局（「我的練習局」本來就只留最近 50 局）。 */
export const PRACTICE_REFIT_MAX_GAMES = 50;

let historySource: (() => PracticeHistoryStore | null) | null = null;

/** index.ts 接上 GameServer 的「我的練習局」（沒接 → 讀不到，回 unavailable）。 */
export function setPracticeHistorySource(fn: (() => PracticeHistoryStore | null) | null): void {
  historySource = fn;
}

/** 目前接上的「我的練習局」（沒接 → null）。 */
export function practiceHistorySource(): PracticeHistoryStore | null {
  return historySource ? historySource() : null;
}

export interface PracticeTrainingDeps {
  store?: PlayerKnightsStore;
  history?: () => PracticeHistoryStore | null;
  /** 玩家 ID → 官方騎士（第 1 層與真人局樣本數）。 */
  knightOf?: (rec: PlayerKnightRecord) => Knight | null;
  now?: () => number;
  pause?: () => Promise<void>;
}

/** 現在誰在跑（帳號 uid；只放在記憶體）。 */
const running = new Set<string>();
let busy = false;

export function practiceRefitRunning(uid: string): boolean {
  return running.has(uid);
}

/** 只給測試用：清掉「正在跑」的狀態。 */
export function resetPracticeTrainingForTests(): void {
  running.clear();
  busy = false;
}

/** 玩家騎士紀錄 → 名冊裡的官方騎士（「我的 AI 打 10 局」也用）。 */
export function defaultKnightOf(rec: PlayerKnightRecord): Knight | null {
  if (rec.knightId) {
    const k = getKnight(rec.knightId);
    if (k?.profile) return k;
  }
  const key = normalizePlayerIdKey(rec.playerId);
  for (const k of listKnights()) {
    if (!k.profile) continue;
    const pid = k.profile.playerId ?? k.baseName.replace(/^AI騎士_/i, '');
    if (normalizePlayerIdKey(pid) === key) return k;
  }
  return null;
}

/** 下一次可以按的時間（ms；0 = 現在就可以）。 */
export function practiceRefitAvailableAt(rec: PlayerKnightRecord | null): number {
  const last = rec?.practice?.last;
  if (!last) return 0;
  const t = Date.parse(last.ranAt);
  if (!Number.isFinite(t)) return 0;
  const wait = last.note ? PRACTICE_RETRY_SHORT_MS : PRACTICE_REFIT_COOLDOWN_MS;
  return t + wait;
}

export type PracticeRefitStart =
  | { ok: true; started: true }
  | { ok: false; code: 'not_approved' | 'not_enabled' | 'cooldown' | 'busy' | 'running' | 'unavailable'; error: string; retryAt?: number };

/**
 * 開始一次「用我的練習局更新」（背景跑；結果寫進玩家騎士紀錄的 `practice.last`，網站重新整理就看得到）。
 * 回傳 Promise 給測試等結果；路由不等它。
 */
export function startPracticeRefit(uid: string, deps: PracticeTrainingDeps = {}): { start: PracticeRefitStart; done: Promise<void> } {
  const store = deps.store ?? getPlayerKnightsStore();
  const now = deps.now ?? Date.now;
  const owned = store.getApprovedKnightByUid(uid);
  const fail = (start: Exclude<PracticeRefitStart, { ok: true }>): { start: PracticeRefitStart; done: Promise<void> } => ({ start, done: Promise.resolve() });
  if (!owned) return fail({ ok: false, code: 'not_approved', error: '請先完成玩家 ID 認領並由站長核准' });
  if (!owned.practice?.enabled) return fail({ ok: false, code: 'not_enabled', error: '請先打開「用我的練習局訓練我的 AI騎士」' });
  if (running.has(uid)) return fail({ ok: false, code: 'running', error: '正在更新，請稍等' });
  const retryAt = practiceRefitAvailableAt(owned);
  if (retryAt > now()) return fail({ ok: false, code: 'cooldown', error: '剛更新過，晚一點再試', retryAt });
  const history = (deps.history ?? historySource ?? ((): PracticeHistoryStore | null => null))();
  if (!history) return fail({ ok: false, code: 'unavailable', error: '這台伺服器目前讀不到練習局紀錄' });
  if (busy) return fail({ ok: false, code: 'busy', error: '伺服器正在幫別人更新，請過幾分鐘再試' });
  busy = true;
  running.add(uid);
  // 同意的版本：寫回前核對，中途關掉（或關掉又打開）過 → 結果丟掉。
  const generation = owned.practice.generation;
  const done = runRefit(uid, generation, owned, history, store, deps, now)
    .catch(async (err: unknown) => {
      console.warn(`[practice-knight] refit failed (${err instanceof Error ? err.name : 'unknown'})`);
      await store.savePracticeRun({ uid, generation, binding: practiceBindingOf(owned), run: emptyRun(now(), 'error') }).catch(() => undefined);
    })
    .finally(() => { running.delete(uid); busy = false; });
  return { start: { ok: true, started: true }, done };
}

function emptyRun(at: number, note: PlayerKnightPracticeRun['note'], games = 0): PlayerKnightPracticeRun {
  return { ranAt: new Date(at).toISOString(), games, decisions: 0, heldN: 0, heldCurrent: 0, heldNew: 0, changed: false, changes: [], ...(note ? { note } : {}) };
}

const yieldLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function runRefit(
  uid: string,
  generation: number,
  owned: PlayerKnightRecord,
  history: PracticeHistoryStore,
  store: PlayerKnightsStore,
  deps: PracticeTrainingDeps,
  now: () => number,
): Promise<void> {
  // 1. 這個帳號自己的練習局（玩家欄 = HMAC(帳號)；只有同一個登入帳號打的）。
  const ownerKey = history.ownerKeyOf(uid);
  // 沒打完的局先排除（不佔訓練用的局數上限）。
  const summaries = (await history.list(ownerKey)).filter((sum) => !sum.unfinished).slice(0, PRACTICE_REFIT_MAX_GAMES);
  const games: Array<{ game: ReplayGame; seat: number }> = [];
  for (const sum of summaries) {
    const stored = await history.get(sum.gameId);
    // 「我的 AI 打的局」不是真人資料，不進訓練（list() 本來就不列；這裡再擋一次）。
    if (!stored || stored.ownerKey !== ownerKey || isUnfinishedRecord(stored.record) || isMyKnightSelfRecord(stored.record)) continue;
    const game = replayGameFromPracticeRecord(stored.record);
    if (game) games.push({ game, seat: stored.record.humanSeat });
  }
  if (games.length < PRACTICE_MIN_GAMES) {
    await store.savePracticeRun({ uid, generation, binding: practiceBindingOf(owned), run: emptyRun(now(), 'tooFewGames', games.length) });
    return;
  }
  // 2. 重播＋擬合（只有玩家自己的座位）。
  const spots = await collectPracticeSpots(games, deps.pause ?? yieldLoop);
  const knight = (deps.knightOf ?? defaultKnightOf)(owned);
  const profile = knight?.profile ?? null;
  const fresh = store.getApprovedKnightByUid(uid) ?? owned;
  const result = fitPracticeLayer({
    spots,
    layer1: profile ? { overrides: profile.overrides, sides: profile.sides, roles: profile.roles } : undefined,
    practice: fresh.practice?.layer,
    manualKeys: layerKnobKeys(fresh.adjust),
    samples: profile?.samples,
  });
  const run: PlayerKnightPracticeRun = {
    ranAt: new Date(now()).toISOString(),
    games: games.length,
    decisions: result.stats.decisions,
    heldN: result.stats.heldN,
    heldCurrent: Math.round(result.stats.heldCurrent * 100) / 100,
    heldNew: Math.round(result.stats.heldNew * 100) / 100,
    changed: result.changed,
    changes: result.changes,
  };
  await store.savePracticeRun({ uid, generation, binding: practiceBindingOf(owned), run, layer: result.layer });
}

/** 給網站看的練習訓練狀態（只有自己的；沒有任何一局的內容）。 */
export function practiceStatusOf(rec: PlayerKnightRecord | null, uid: string, nowMs = Date.now()): {
  enabled: boolean;
  running: boolean;
  availableAt: number | null;
  minGames: number;
  layer: PlayerKnightPracticeLayer | null;
  fittedAt: string | null;
  games: number | null;
  last: PlayerKnightPracticeRun | null;
} {
  const p = rec?.practice;
  const at = practiceRefitAvailableAt(rec);
  return {
    enabled: p?.enabled === true,
    running: running.has(uid),
    availableAt: at > nowMs ? at : null,
    minGames: PRACTICE_MIN_GAMES,
    layer: p?.layer ?? null,
    fittedAt: p?.fittedAt ?? null,
    games: p?.games ?? null,
    last: p?.last ?? null,
  };
}
