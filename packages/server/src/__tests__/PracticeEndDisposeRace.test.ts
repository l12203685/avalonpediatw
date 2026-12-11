/**
 * 練習局打完、理由還在分段補（practiceExplains.flush，本機 12～20 秒）的時候，玩家按再來一局或離開 → 房間清掉
 * （disposePracticeRoom 清掉 botKnights、罵／誇訊號、玩家的連線對照，也先跑清房間時的寫回）。
 * 之後才做的語料、「我的練習局」、局後回顧要用局結束那一刻拍下的：AI騎士、罵／誇訊號都在；寫回排在整局存檔之後。
 * 不連網路：玩家、存檔、語料都是編的。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import type { Room } from '@avalon/shared';
import type { PracticeTraceEntry, PracticeTracePayload } from '../practice/types';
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
  type LearningCorpusChatSignal,
  type LearningCorpusRecord,
} from '../services/aiLearningCorpus';

interface Internals {
  roomManager: RoomManager;
  gameEngines: Map<string, GameEngine>;
  practice: PracticeSessions;
  practiceExplains: PracticeExplainQueue;
  practiceEndSaves: Map<string, Promise<void>>;
  roomStartTimes: Map<string, number>;
  botKnights: Map<string, string>;
  playerToSocket: Map<string, string>;
  chatMoodSignals: Map<string, { engine: unknown; signals: LearningCorpusChatSignal[] }>;
  addBotToRoom(room: Room, knightId?: string): string;
  createGameEngine(roomId: string, room: Room): GameEngine;
  onPracticeGameEnded(roomId: string, room: Room): void;
  disposePracticeRoom(roomId: string, reason?: string): void;
}

const HUMAN = 'human-1';
const SOCKET = 'sock-human-1';
const servers: Array<{ s: Internals; io: SocketIOServer }> = [];

afterEach(() => {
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
  emits: Array<{ to: string; event: string; payload: unknown }>;
}

function makeServer(): Harness {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const log: string[] = [];
  const saved: PracticeGameRecord[] = [];
  const store = {
    ownerKeyOf: (uid: string): string => `owner:${uid}`,
    save: async ({ record }: { record: PracticeGameRecord }): Promise<boolean> => {
      log.push(`save:${record.gameId}`);
      saved.push(JSON.parse(JSON.stringify(record)) as PracticeGameRecord);
      return true;
    },
    update: async (gameId: string, mutate: (rec: PracticeGameRecord) => void): Promise<boolean> => {
      const rec = saved.find((r) => r.gameId === gameId);
      log.push(`update:${gameId}:${rec ? 'found' : 'missing'}`);
      if (rec) mutate(rec);
      return !!rec;
    },
    get: async (): Promise<null> => null,
    canAccess: (): boolean => false,
  } as unknown as PracticeHistoryStore;
  const corpus: LearningCorpusRecord[] = [];
  setAiLearningCorpusForTest({
    record: async (entry: LearningCorpusRecord) => { corpus.push(entry); return { ok: true, backend: 'memory' }; },
  } as unknown as AiLearningCorpusService);
  const io = new SocketIOServer(createServer());
  const server = new GameServer(io, { practiceReportSink: null, botDelayScale: 10_000, practiceHistoryStore: store });
  const s = server as unknown as Internals;
  servers.push({ s, io });
  const emits: Harness['emits'] = [];
  vi.spyOn(io, 'to').mockImplementation(((to: string) => ({
    emit: (event: string, payload: unknown): boolean => { emits.push({ to, event, payload }); return true; },
  })) as never);
  return { s, log, saved, corpus, emits };
}

/** 一間練習房：真人 1 家，9 位機器人都帶同一位（不是百科的）AI騎士；真人有一條連線。 */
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

/**
 * 一位機器人現在坐的座位（1 起算）。開局會洗座位（GameEngine.startGame → shufflePlayerSeats），真人可能坐任何一家：
 * 不能寫死座位號，寫死的那一家有 1/10 的機會是真人（語料裡真人那家沒有 AI騎士）。
 */
function botSeatOf(room: Room): number {
  const idx = Object.values(room.players).findIndex((p) => p.isBot === true);
  if (idx < 0) throw new Error('no bot seated');
  return idx + 1;
}

/** 記一筆某位機器人還沒有理由的決策，理由排進佇列：好幾步、每步 20 毫秒 → flush 要分好幾段、跨好幾輪事件迴圈。 */
function queueSlowEntry(s: Internals, room: Room, reason: string): PracticeTraceEntry {
  const roomId = room.id;
  const full = s.practice.record(roomId, {
    round: 1, attempt: 1, kind: 'team_vote', botSeat: botSeatOf(room), botRole: 'loyal', botTeam: 'good',
    action: '贊成', detail: { vote: true }, reason: '', source: 'agent',
  } as never)!;
  let left = 6;
  const steps: Iterator<void> = {
    next: (): IteratorResult<void> => {
      const end = performance.now() + 20;
      while (performance.now() < end) { /* busy */ }
      left -= 1;
      return left > 0 ? { done: false, value: undefined } : { done: true, value: undefined };
    },
  };
  s.practiceExplains.push({ roomId, steps, run: () => { full.reason = reason; } });
  return full;
}

describe('練習局打完、理由還在補的時候房間被清掉', () => {
  it('存檔有 AI騎士、語料有 AI騎士和罵／誇訊號、局後回顧照送、寫回排在整局存檔之後', async () => {
    const { s, log, saved, corpus, emits } = makeServer();
    const knight = listKnights().find((k) => k.id !== DEFAULT_KNIGHT_ID)!;
    expect(knight).toBeTruthy();
    const roomId = 'PRACTICE-ENDRACE01';
    const room = startPractice(s, roomId, knight.id);
    // 真人的連線（清房間時會被清掉對照）。
    const fakeSocket = { data: { roomId }, leave: (): void => undefined };
    (s as unknown as { io: SocketIOServer }).io.sockets.sockets.set(SOCKET, fakeSocket as never);
    s.playerToSocket.set(HUMAN, SOCKET);
    const signal: LearningCorpusChatSignal = { seat: 1, round: 1, scold: true, praise: false, targets: [2] };
    s.chatMoodSignals.set(roomId, { engine: s.gameEngines.get(roomId), signals: [signal] });
    const entry = queueSlowEntry(s, room, '它投贊成（測試）');

    // 局結束（handleGameEnded 做的那幾件）
    room.state = 'ended';
    room.evilWins = false;
    expect(s.practice.markEnded(roomId)).toBe(true);
    s.onPracticeGameEnded(roomId, room);
    const endSave = s.practiceEndSaves.get(roomId);
    expect(endSave).toBeDefined();
    expect(entry.reason).toBe('');

    // 理由還沒補完，玩家就離開 → 房間清掉。
    s.disposePracticeRoom(roomId, 'left');
    expect(s.botKnights.size).toBe(0);
    expect(s.chatMoodSignals.has(roomId)).toBe(false);
    expect(s.playerToSocket.has(HUMAN)).toBe(false);
    expect(s.practice.has(roomId)).toBe(false);
    expect(log).toEqual([]);

    await endSave;
    // 清房間時的寫回（等整局存檔之後才寫）
    await vi.waitFor(() => { expect(log.length).toBe(2); }, { timeout: 3000 });
    expect(entry.reason).toBe('它投贊成（測試）');

    // 「我的練習局」：先整局存檔，再寫回（寫回找得到那一筆）。
    expect(log).toEqual([`save:${roomId}`, `update:${roomId}:found`]);
    const rec = saved[0];
    const bots = rec.seats.filter((x) => x.isBot);
    expect(bots.length).toBe(9);
    for (const b of bots) {
      expect(b.knightId).toBe(knight.id);
      expect(b.knightName).toBe(knight.baseName);
    }
    expect(rec.entries.find((e) => e.id === entry.id)?.reason).toBe('它投贊成（測試）');

    // 語料：AI騎士和罵／誇訊號都在。
    expect(corpus.length).toBe(1);
    const c = corpus[0];
    expect(c.chatSignals).toEqual([signal]);
    const botParts = c.participants.filter((p) => p.isBot);
    expect(botParts.length).toBe(9);
    for (const p of botParts) expect(p.knightId).toBe(knight.id);
    const traced = c.decisions.filter((d) => d.isBot && d.actorSeat === entry.botSeat && d.phase === 'team_vote');
    expect(traced.some((d) => d.knightId === knight.id)).toBe(true);

    // 局後回顧：送到局結束時那條還連著的連線；座位有 AI騎士、理由補好了、帶讀取碼。
    const traces = emits.filter((e) => e.event === 'practice:trace');
    expect(traces.length).toBe(1);
    expect(traces[0].to).toBe(SOCKET);
    const payload = traces[0].payload as PracticeTracePayload;
    expect(payload.roomId).toBe(roomId);
    expect(payload.seats.filter((x) => x.isBot).every((x) => x.knightId === knight.id)).toBe(true);
    expect(payload.entries.find((e) => e.id === entry.id)?.reason).toBe('它投贊成（測試）');
    expect(payload.history?.key).toBeTruthy();
    expect(s.practiceEndSaves.has(roomId)).toBe(false);
  });

  it('房間沒清掉：照常存檔、送到現在的連線', async () => {
    const { s, log, saved, corpus, emits } = makeServer();
    const knight = listKnights().find((k) => k.id !== DEFAULT_KNIGHT_ID)!;
    const roomId = 'PRACTICE-ENDRACE02';
    const room = startPractice(s, roomId, knight.id);
    s.playerToSocket.set(HUMAN, SOCKET);
    queueSlowEntry(s, room, '它投贊成（測試）');
    room.state = 'ended';
    room.evilWins = true;
    s.practice.markEnded(roomId);
    s.onPracticeGameEnded(roomId, room);
    await s.practiceEndSaves.get(roomId);
    expect(log).toEqual([`save:${roomId}`]);
    expect(saved[0].seats.filter((x) => x.isBot).every((x) => x.knightId === knight.id)).toBe(true);
    expect(corpus.length).toBe(1);
    expect(corpus[0].chatSignals).toBeUndefined();
    expect(emits.filter((e) => e.event === 'practice:trace').map((e) => e.to)).toEqual([SOCKET]);
    s.disposePracticeRoom(roomId, 'closed');
    await vi.waitFor(() => { expect(log).toEqual([`save:${roomId}`, `update:${roomId}:found`]); }, { timeout: 3000 });
  });
});
