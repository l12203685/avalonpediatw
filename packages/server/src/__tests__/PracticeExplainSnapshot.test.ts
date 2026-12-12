/**
 * 練習局的理由排在空檔算（socket/practiceExplainQueue.ts）。伺服器更新前拍照（buildLiveSnapshot）時還在排隊的理由
 * 要先補上，不能存成空白、接回來之後永遠空白；真的來不及的寫明。
 * 不連網路：玩家是編的。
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

interface Internals {
  roomManager: RoomManager;
  gameEngines: Map<string, GameEngine>;
  practice: PracticeSessions;
  practiceExplains: PracticeExplainQueue;
  roomStartTimes: Map<string, number>;
  addBotToRoom(room: Room): string;
  createGameEngine(roomId: string, room: Room): GameEngine;
}

const HUMAN = 'human-1';
const servers: Internals[] = [];

function makeServer(): { server: GameServer; s: Internals } {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const io = new SocketIOServer(createServer());
  const server = new GameServer(io, { practiceReportSink: null, botDelayScale: 10_000, practiceHistoryStore: null });
  const s = server as unknown as Internals;
  servers.push(s);
  return { server, s };
}

afterEach(() => {
  for (const s of servers.splice(0)) for (const e of s.gameEngines.values()) e.cleanup();
  vi.restoreAllMocks();
});

function startPractice(s: Internals, roomId: string): void {
  const room = s.roomManager.createRoom(roomId, '真人', HUMAN);
  const botIds: string[] = [];
  while (Object.keys(room.players).length < 10) botIds.push(s.addBotToRoom(room));
  const engine = s.createGameEngine(roomId, room);
  s.gameEngines.set(roomId, engine);
  s.practice.create(roomId, HUMAN, { seat: null, role: null } as never, botIds);
  engine.configurePractice({ playerId: HUMAN, quietEventLog: true });
  engine.startGame();
  s.roomStartTimes.set(roomId, 1_700_000_000_000);
}

/** 記一筆還沒有理由的決策，理由排進佇列（跟 commitPracticeTrace 一樣）。 */
function queueEntry(s: Internals, roomId: string, steps: Iterator<void>, reason: string): PracticeTraceEntry {
  const full = s.practice.record(roomId, {
    round: 1, attempt: 1, kind: 'team_vote', botSeat: 2, botRole: 'loyal', botTeam: 'good',
    action: '贊成', detail: { vote: true }, reason: '', source: 'agent',
  } as never)!;
  s.practiceExplains.push({ roomId, steps, run: () => { full.reason = reason; } });
  return full;
}

describe('伺服器更新前拍照：排隊中的理由先補上', () => {
  it('還在排隊的理由寫進存檔（不是空白）', () => {
    const { server, s } = makeServer();
    startPractice(s, 'PRACTICE-SNAPEXPL01');
    const entry = queueEntry(s, 'PRACTICE-SNAPEXPL01', [undefined, undefined][Symbol.iterator](), '它投贊成（測試）');
    expect(s.practiceExplains.pending('PRACTICE-SNAPEXPL01')).toBe(1);
    const file = server.buildLiveSnapshot(Date.now());
    const snap = file.rooms.find((r) => r.room.id === 'PRACTICE-SNAPEXPL01')!;
    expect(snap.practice!.entries.map((e) => e.reason)).toEqual(['它投贊成（測試）']);
    expect(entry.reason).toBe('它投贊成（測試）');
    expect(s.practiceExplains.pending('PRACTICE-SNAPEXPL01')).toBe(0);
  });

  it('時間內算不完的：存檔寫明來不及，不存空白；記憶體裡的那筆不動', () => {
    const { server, s } = makeServer();
    startPractice(s, 'PRACTICE-SNAPEXPL02');
    // 一步就超過拍照時的時間額度（1.5 秒）
    const slow: Iterator<void> = {
      next: (): IteratorResult<void> => {
        const end = performance.now() + 1600;
        while (performance.now() < end) { /* busy */ }
        return { done: false, value: undefined };
      },
    };
    const entry = queueEntry(s, 'PRACTICE-SNAPEXPL02', slow, '不會用到');
    const file = server.buildLiveSnapshot(Date.now());
    const snap = file.rooms.find((r) => r.room.id === 'PRACTICE-SNAPEXPL02')!;
    const saved = snap.practice!.entries[0].reason;
    expect(saved).not.toBe('');
    expect(saved).toContain('來不及');
    expect(entry.reason).toBe('');
    s.practiceExplains.drop('PRACTICE-SNAPEXPL02');
  });
});
