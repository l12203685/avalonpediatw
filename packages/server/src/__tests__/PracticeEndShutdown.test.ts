/**
 * 練習局打完、理由還在分段補的時候伺服器收到 SIGTERM（flushPendingWrites → buildLiveSnapshot → 結束）。
 * 拍照不存已經打完的房間，所以局後的「我的練習局」和語料一定要在關機前存好：
 * 理由補不完的不等了，還空著的寫「（伺服器更新前來不及算出這一步的理由）」，當場存。
 * 不連網路：玩家、存檔、語料都是編的。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import type { Room } from '@avalon/shared';
import type { PracticeTraceEntry } from '../practice/types';
import { GameServer } from '../socket/GameServer';
import type { GameEngine } from '../game/GameEngine';
import type { RoomManager } from '../game/RoomManager';
import type { PracticeSessions } from '../practice/PracticeSessions';
import type { PracticeExplainQueue } from '../socket/practiceExplainQueue';
import type { PracticeGameRecord, PracticeHistoryStore } from '../practice/PracticeHistoryStore';
import { DEFAULT_KNIGHT_ID, listKnights } from '../arena/knights';
import {
  setAiLearningCorpusForTest,
  type AiLearningCorpusService,
  type LearningCorpusRecord,
} from '../services/aiLearningCorpus';

interface Internals {
  roomManager: RoomManager;
  gameEngines: Map<string, GameEngine>;
  practice: PracticeSessions;
  practiceExplains: PracticeExplainQueue;
  practiceEndSaves: Map<string, Promise<void>>;
  practiceEndForce: Map<string, () => void>;
  practiceCorpusWrites: Set<Promise<unknown>>;
  practiceExploitSink: unknown;
  roomStartTimes: Map<string, number>;
  addBotToRoom(room: Room, knightId?: string): string;
  createGameEngine(roomId: string, room: Room): GameEngine;
  onPracticeGameEnded(roomId: string, room: Room): void;
  flushPendingWrites(): Promise<void>;
  disposePracticeRoom(roomId: string, reason?: string): void;
  buildLiveSnapshot(now?: number): { rooms: Array<{ room: Room }> };
}

const LOST = '（伺服器更新前來不及算出這一步的理由）';
const HUMAN = 'human-1';
const servers: Array<{ s: Internals; io: SocketIOServer }> = [];
const stops: Array<() => void> = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  for (const { s, io } of servers.splice(0)) {
    for (const e of s.gameEngines.values()) e.cleanup();
    void io.close();
  }
  setAiLearningCorpusForTest(null);
  vi.restoreAllMocks();
});

interface Harness {
  s: Internals;
  log: string[];
  saved: PracticeGameRecord[];
  corpus: LearningCorpusRecord[];
}

/**
 * `onSave`：開始寫某一局的存檔時呼叫（測「關機等待中又打完一局」用）。
 * `flush`：`onFlush(第幾次)` 在每次刷語料一開始呼叫；`flushMs` 刷一次要多久；`snapshot` 照 GitHub 批次：刷的那一次只寫開始時已經在批次裡的。
 */
function makeServer(
  onSave?: (gameId: string) => void,
  saveMs = 30,
  flush: { onFlush?: (n: number) => void; flushMs?: number; snapshot?: boolean } = {},
): Harness {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const log: string[] = [];
  const saved: PracticeGameRecord[] = [];
  const store = {
    ownerKeyOf: (uid: string): string => `owner:${uid}`,
    save: async ({ record }: { record: PracticeGameRecord }): Promise<boolean> => {
      onSave?.(record.gameId);
      await new Promise((r) => setTimeout(r, saveMs)); // 寫存檔要一點時間
      log.push(`save:${record.gameId}`);
      saved.push(JSON.parse(JSON.stringify(record)) as PracticeGameRecord);
      return true;
    },
    update: async (): Promise<boolean> => true,
    get: async (): Promise<null> => null,
    canAccess: (): boolean => false,
  } as unknown as PracticeHistoryStore;
  const corpus: LearningCorpusRecord[] = [];
  const buffered: LearningCorpusRecord[] = [];
  let flushes = 0;
  setAiLearningCorpusForTest({
    // 跟 GitHub 備援一樣：record 先放著，flush 才真的寫出去。
    record: async (entry: LearningCorpusRecord) => { buffered.push(entry); log.push('corpus:record'); return { ok: true, backend: 'github' }; },
    flush: async (): Promise<void> => {
      flushes += 1;
      const batch = flush.snapshot ? buffered.splice(0) : null; // 刷的那一次只含開始時已經在批次裡的
      flush.onFlush?.(flushes);
      await new Promise((r) => setTimeout(r, flush.flushMs ?? 10));
      const out = batch ?? buffered.splice(0);
      if (out.length > 0) log.push('corpus:flush');
      corpus.push(...out);
    },
  } as unknown as AiLearningCorpusService);
  const io = new SocketIOServer(createServer());
  const server = new GameServer(io, { practiceReportSink: null, botDelayScale: 10_000, practiceHistoryStore: store });
  const s = server as unknown as Internals;
  servers.push({ s, io });
  vi.spyOn(io, 'to').mockImplementation((() => ({ emit: (): boolean => true })) as never);
  return { s, log, saved, corpus };
}

function startPractice(s: Internals, roomId: string, knightId: string): Room {
  const room = s.roomManager.createRoom(roomId, '真人', HUMAN);
  const botIds: string[] = [];
  while (Object.keys(room.players).length < 10) botIds.push(s.addBotToRoom(room, knightId));
  const engine = s.createGameEngine(roomId, room);
  s.gameEngines.set(roomId, engine);
  s.practice.create(roomId, HUMAN, { seat: null, role: null } as never, botIds);
  engine.configurePractice({ playerId: HUMAN, quietEventLog: true });
  engine.startGame();
  s.roomStartTimes.set(roomId, 1_700_000_000_000);
  return room;
}

/** 記一筆還沒有理由的決策；`steps` 步、每步 20 毫秒（Infinity = 關機前怎樣都算不完）。 */
function queueEntry(s: Internals, roomId: string, reason: string, steps: number): PracticeTraceEntry {
  const full = s.practice.record(roomId, {
    round: 1, attempt: 1, kind: 'team_vote', botSeat: 2, botRole: 'loyal', botTeam: 'good',
    action: '贊成', detail: { vote: true }, reason: '', source: 'agent',
  } as never)!;
  let left = steps;
  let stopped = false;
  stops.push(() => { stopped = true; });
  const it: Iterator<void> = {
    next: (): IteratorResult<void> => {
      const end = performance.now() + 20;
      while (performance.now() < end) { /* busy */ }
      left -= 1;
      return left > 0 && !stopped ? { done: false, value: undefined } : { done: true, value: undefined };
    },
  };
  s.practiceExplains.push({ roomId, steps: it, run: () => { full.reason = reason; } });
  return full;
}

function endGame(s: Internals, roomId: string, room: Room): void {
  room.state = 'ended';
  room.evilWins = false;
  expect(s.practice.markEnded(roomId)).toBe(true);
  s.onPracticeGameEnded(roomId, room);
}

describe('練習局打完、理由還在補的時候伺服器要關', () => {
  it('理由補不完：不等了，空著的寫「來不及算」，存檔和語料都在關機前寫好', async () => {
    const { s, log, saved, corpus } = makeServer();
    const knight = listKnights().find((k) => k.id !== DEFAULT_KNIGHT_ID)!;
    const roomId = 'PRACTICE-SHUTDOWN01';
    const room = startPractice(s, roomId, knight.id);
    const quick = queueEntry(s, roomId, '它投贊成（算好了）', 2);
    const stuck = queueEntry(s, roomId, '它投贊成（算不完）', Infinity);
    endGame(s, roomId, room);
    expect(s.practiceEndSaves.has(roomId)).toBe(true);
    expect(log).toEqual([]);

    // 關機前等理由的那段（真的是 8 秒）縮短成 300 毫秒，其餘照真的跑。
    const drain = s.practiceExplains.drainAll.bind(s.practiceExplains);
    vi.spyOn(s.practiceExplains, 'drainAll').mockImplementation(() => drain(300));
    const t0 = performance.now();
    await s.flushPendingWrites();
    const took = performance.now() - t0;

    // 存檔：算好的那步是真的理由，算不完的那步寫「來不及算」。
    expect(log.filter((x) => x.startsWith('save:'))).toEqual([`save:${roomId}`]);
    const rec = saved[0];
    expect(rec.entries.find((e) => e.id === quick.id)?.reason).toBe('它投贊成（算好了）');
    expect(rec.entries.find((e) => e.id === stuck.id)?.reason).toBe(LOST);
    expect(rec.entries.every((e) => e.reason !== '')).toBe(true);
    expect(rec.seats.filter((x) => x.isBot).every((x) => x.knightId === knight.id)).toBe(true);
    // 語料：寫了、也刷出去了（同一份理由）。
    expect(corpus.length).toBe(1);
    expect(log.indexOf('corpus:flush')).toBeGreaterThan(log.indexOf('corpus:record'));
    // 原本那一筆不動（複本才寫「來不及算」）。
    expect(stuck.reason).toBe('');
    // 等完了、不留東西；而且很快（300 毫秒的等理由 + 存檔），遠低於 5 秒上限。
    expect(s.practiceEndSaves.size).toBe(0);
    expect(s.practiceEndForce.size).toBe(0);
    expect(s.practiceCorpusWrites.size).toBe(0);
    expect(took).toBeLessThan(3000);
    // 拍照本來就不存打完的房間（所以上面一定要存好）。
    expect(s.buildLiveSnapshot().rooms.some((r) => r.room.id === roomId)).toBe(false);
  });

  it('理由在關機前的等待裡補完：存真的理由，不寫「來不及算」', async () => {
    const { s, log, saved, corpus } = makeServer();
    const knight = listKnights().find((k) => k.id !== DEFAULT_KNIGHT_ID)!;
    const roomId = 'PRACTICE-SHUTDOWN02';
    const room = startPractice(s, roomId, knight.id);
    const entry = queueEntry(s, roomId, '它投贊成（測試）', 6);
    endGame(s, roomId, room);
    await s.flushPendingWrites();
    expect(log.filter((x) => x.startsWith('save:'))).toEqual([`save:${roomId}`]);
    expect(saved[0].entries.find((e) => e.id === entry.id)?.reason).toBe('它投贊成（測試）');
    expect(saved[0].entries.some((e) => e.reason === LOST)).toBe(false);
    expect(corpus.length).toBe(1);
    expect(s.practiceEndSaves.size).toBe(0);
  });

  it('關機等待中又打完一局：那一局也不等理由，當場存', async () => {
    const roomA = 'PRACTICE-SHUTDOWN03';
    const roomB = 'PRACTICE-SHUTDOWN04';
    let endB: (() => void) | null = null;
    const { s, log, saved, corpus } = makeServer((gameId) => {
      // A 開始寫存檔（已經在關機的等待裡）時，B 剛好打完。
      if (gameId === roomA && endB) { const f = endB; endB = null; f(); }
    });
    const knight = listKnights().find((k) => k.id !== DEFAULT_KNIGHT_ID)!;
    const a = startPractice(s, roomA, knight.id);
    const b = startPractice(s, roomB, knight.id);
    queueEntry(s, roomA, '它投贊成（A 算不完）', Infinity);
    const stuckB = queueEntry(s, roomB, '它投贊成（B 算不完）', Infinity);
    endGame(s, roomA, a);
    endB = (): void => endGame(s, roomB, b);
    const drain = s.practiceExplains.drainAll.bind(s.practiceExplains);
    vi.spyOn(s.practiceExplains, 'drainAll').mockImplementation(() => drain(200));
    const t0 = performance.now();
    await s.flushPendingWrites();
    expect(endB).toBeNull(); // B 真的是在等待裡打完的
    expect(log.filter((x) => x.startsWith('save:')).sort()).toEqual([`save:${roomA}`, `save:${roomB}`]);
    expect(saved.find((r) => r.gameId === roomB)?.entries.find((e) => e.id === stuckB.id)?.reason).toBe(LOST);
    expect(corpus.length).toBe(2);
    expect(s.practiceEndSaves.size).toBe(0);
    expect(s.practiceCorpusWrites.size).toBe(0);
    expect(performance.now() - t0).toBeLessThan(3000);
  });

  it('#544：關機刷語料的第二次刷到一半又打完一局、存檔也在刷完前寫好：那一局的語料照樣刷出去', async () => {
    const roomA = 'PRACTICE-SHUTDOWN11';
    const roomB = 'PRACTICE-SHUTDOWN12';
    let endB: (() => void) | null = null;
    let endedAt = 0;
    const { s, log, saved, corpus } = makeServer(undefined, 5, {
      flushMs: 150,
      snapshot: true,
      // 第二次刷（關機時刷兩次的第二次）一開始，B 打完；它的存檔 5 毫秒就寫好，刷一次要 150 毫秒。
      onFlush: (n) => { if (n === 2 && endB) { const f = endB; endB = null; endedAt = n; f(); } },
    });
    const knight = listKnights().find((k) => k.id !== DEFAULT_KNIGHT_ID)!;
    const a = startPractice(s, roomA, knight.id);
    const b = startPractice(s, roomB, knight.id);
    queueEntry(s, roomA, '它投贊成（A 算不完）', Infinity);
    queueEntry(s, roomB, '它投贊成（B 算不完）', Infinity);
    endGame(s, roomA, a);
    endB = (): void => endGame(s, roomB, b);
    const drain = s.practiceExplains.drainAll.bind(s.practiceExplains);
    vi.spyOn(s.practiceExplains, 'drainAll').mockImplementation(() => drain(100));
    await s.flushPendingWrites();
    expect(endedAt).toBe(2); // B 真的是在第二次刷的時候打完的
    expect(log.filter((x) => x.startsWith('save:')).sort()).toEqual([`save:${roomA}`, `save:${roomB}`]);
    expect(saved).toHaveLength(2);
    expect(corpus).toHaveLength(2);
    expect(s.practiceCorpusWrites.size).toBe(0);
  });

  it('還在等追問、理由又補不完：不無限等理由，追問照現況寫（空著的寫「來不及算」），打完的局照樣存、照樣拍照', async () => {
    const { s, log, saved } = makeServer();
    const rows: Array<{ row: { traceId: string; followUpAnswer: string }; decisions: PracticeTraceEntry[] }> = [];
    s.practiceExploitSink = {
      appendExploit: async (row: { traceId: string; followUpAnswer: string }, decisions: readonly PracticeTraceEntry[]): Promise<void> => {
        rows.push({ row, decisions: JSON.parse(JSON.stringify(decisions)) as PracticeTraceEntry[] });
      },
    };
    const knight = listKnights().find((k) => k.id !== DEFAULT_KNIGHT_ID)!;
    const roomId = 'PRACTICE-SHUTDOWN05';
    const live = 'PRACTICE-SHUTDOWN06';
    const room = startPractice(s, roomId, knight.id);
    startPractice(s, live, knight.id);
    const stuck = queueEntry(s, roomId, '它投贊成（算不完）', Infinity);
    const liveStuck = queueEntry(s, live, '它投贊成（進行中、算不完）', Infinity);
    endGame(s, roomId, room);
    const session = s.practice.get(roomId)!;
    session.exploit = {
      base: { traceId: roomId, humanSeat: 1, humanRole: 'loyal', humanTeam: 'good', winner: 'good', endReason: '' },
      flags: [], endCardDone: true, flagsRecorded: false, wholeGameCount: 0,
      pending: { at: Date.now(), source: 'player', choices: [], text: '機器人一直針對我', followUpQuestion: '哪一步？' },
    } as never;
    const drain = s.practiceExplains.drainAll.bind(s.practiceExplains);
    vi.spyOn(s.practiceExplains, 'drainAll').mockImplementation(() => drain(200));
    const t0 = performance.now();
    await s.flushPendingWrites();
    expect(performance.now() - t0).toBeLessThan(3000);
    // 追問照現況寫了，決策紀錄裡算不完的那步寫「來不及算」。
    expect(rows).toHaveLength(1);
    expect(rows[0].row.traceId).toBe(roomId);
    expect(rows[0].decisions.find((e) => e.id === stuck.id)?.reason).toBe(LOST);
    expect(session.exploit!.pending).toBeNull();
    // 打完的局照樣存。
    expect(log.filter((x) => x.startsWith('save:'))).toEqual([`save:${roomId}`]);
    expect(saved[0].entries.find((e) => e.id === stuck.id)?.reason).toBe(LOST);
    // 進行中的房間照樣拍照（理由算不完的寫「來不及算」）。
    const snap = s.buildLiveSnapshot() as unknown as { rooms: Array<{ room: Room; practice: { entries: PracticeTraceEntry[] } | null }> };
    const got = snap.rooms.find((r) => r.room.id === live);
    expect(got?.practice?.entries.find((e) => e.id === liveStuck.id)?.reason).toBe(LOST);
    // 關機用的等待都沒留下還在跑的迴圈；拍完照全部停掉。
    expect(s.practiceExplains.isFlushing(roomId)).toBe(false);
    expect(s.practiceExplains.isFlushing(live)).toBe(false);
    (s as unknown as { freezeForShutdown(ids: string[]): void }).freezeForShutdown([]);
    expect(s.practiceExplains.pending()).toBe(0);
  });

  it('沒有打完的練習局：關機不多等、不多刷語料', async () => {
    const { s, log } = makeServer();
    const t0 = performance.now();
    await s.flushPendingWrites();
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(log).toEqual([]);
  });

  it('打完的局在等理由那段就存好、語料也寫進去了：關機照樣把語料刷出去（不然那一局的語料留在緩衝裡）', async () => {
    const { s, log, saved, corpus } = makeServer();
    const knight = listKnights().find((k) => k.id !== DEFAULT_KNIGHT_ID)!;
    const roomId = 'PRACTICE-SHUTDOWN07';
    const room = startPractice(s, roomId, knight.id);
    queueEntry(s, roomId, '它投贊成（很快算好）', 2);
    endGame(s, roomId, room);
    // 存檔和語料都在關機之前（等同在 drainAll 的等待裡）做完了。
    while (s.practiceEndSaves.size > 0 || s.practiceCorpusWrites.size > 0) await new Promise((r) => setTimeout(r, 10));
    expect(saved).toHaveLength(1);
    expect(log).toContain('corpus:record');
    expect(corpus).toHaveLength(0);
    await s.flushPendingWrites();
    expect(corpus).toHaveLength(1);
  });

  it('等理由那段時間到之後：空檔不再自己算、沒打完就清掉的那局不等理由當場存（寫「來不及算」），拍照照樣算得到', async () => {
    const { s, saved } = makeServer();
    const knight = listKnights().find((k) => k.id !== DEFAULT_KNIGHT_ID)!;
    const gone = 'PRACTICE-SHUTDOWN08';
    const live = 'PRACTICE-SHUTDOWN09';
    const goneRoom = startPractice(s, gone, knight.id);
    startPractice(s, live, knight.id);
    // 沒打完的那局走了一步（派隊、投票），房間清掉時存一筆「未完成」。
    const engine = s.gameEngines.get(gone)!;
    engine.selectQuestTeam(Object.keys(goneRoom.players).slice(0, engine.getEffectiveQuestSizes()[0]));
    for (const id of Object.keys(goneRoom.players)) engine.submitVote(id, true);
    expect(goneRoom.voteHistory.length).toBeGreaterThan(0);
    const stuckGone = queueEntry(s, gone, '它投贊成（清掉的那局、算不完）', Infinity);
    // 進行中那一房：每走一步記一次，看關機後空檔還有沒有在算。
    let liveSteps = 0;
    let liveStopped = false;
    stops.push(() => { liveStopped = true; });
    s.practiceExplains.push({
      roomId: live,
      steps: { next: (): IteratorResult<void> => { liveSteps += 1; return { done: liveStopped, value: undefined }; } },
      run: () => undefined,
    });
    s.disposePracticeRoom(gone, 'left');
    expect(s.practiceExplains.pending()).toBeGreaterThan(s.practiceExplains.pending(live)); // 拿出來另外算的那幾筆
    const drain = s.practiceExplains.drainAll.bind(s.practiceExplains);
    vi.spyOn(s.practiceExplains, 'drainAll').mockImplementation(() => drain(200));
    await s.flushPendingWrites();
    // 拿出來另外算的那幾筆丟掉了，沒有還在跑的迴圈；進行中那一房的留著。
    expect(s.practiceExplains.pending()).toBe(s.practiceExplains.pending(live));
    expect(s.practiceExplains.pending(live)).toBe(1);
    const at = liveSteps;
    await new Promise((r) => setTimeout(r, 100));
    expect(liveSteps).toBe(at);
    // 清掉的那局：不等到拍完照才存，現在就存好了，算不完的寫「來不及算」。
    const rec = saved.find((r) => r.gameId === gone);
    expect(rec?.entries.find((e) => e.id === stuckGone.id)?.reason).toBe(LOST);
    // 拍照（flushSync）照樣算得到。
    s.buildLiveSnapshot();
    expect(liveSteps).toBeGreaterThan(at);
  });
  it('沒打完就清掉的那局：存檔寫得慢也等它寫完才結束（不然程序先結束就沒存到）', async () => {
    const { s, saved } = makeServer(undefined, 400);
    const knight = listKnights().find((k) => k.id !== DEFAULT_KNIGHT_ID)!;
    const gone = 'PRACTICE-SHUTDOWN10';
    const goneRoom = startPractice(s, gone, knight.id);
    const engine = s.gameEngines.get(gone)!;
    engine.selectQuestTeam(Object.keys(goneRoom.players).slice(0, engine.getEffectiveQuestSizes()[0]));
    for (const id of Object.keys(goneRoom.players)) engine.submitVote(id, true);
    const stuck = queueEntry(s, gone, '它投贊成（清掉的那局、算不完）', Infinity);
    s.disposePracticeRoom(gone, 'left');
    const drain = s.practiceExplains.drainAll.bind(s.practiceExplains);
    vi.spyOn(s.practiceExplains, 'drainAll').mockImplementation(() => drain(100));
    await s.flushPendingWrites();
    const rec = saved.find((r) => r.gameId === gone);
    expect(rec).toBeDefined();
    expect(rec?.entries.find((e) => e.id === stuck.id)?.reason).toBe(LOST);
  });
});
