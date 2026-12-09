/**
 * 接回來的練習房 → 玩家連回來 → 離開（2026-12-09 正式機：PR #498 部署後接回一間練習房，玩家離開後伺服器重開）。
 *
 * 確認這條路在本機不丟錯、沒有漏接的 promise：舊的那台存檔 → 新的那台接回來（機器人照常動）→ 玩家連回來 → 離開 →
 * 存一筆「未完成」進「我的練習局」、房間、引擎、機器人都清掉。試算表會失敗的情況也一樣（只記一行）。
 * 不連網路：試算表是假的、玩家是編的。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import type { Room } from '@avalon/shared';
import { GameServer } from '../socket/GameServer';
import type { GameEngine } from '../game/GameEngine';
import type { RoomManager } from '../game/RoomManager';
import type { PracticeSessions } from '../practice/PracticeSessions';
import type { AvalonAgent } from '../ai/types';
import { PracticeHistoryStore, derivePracticeHistoryKey, isUnfinishedRecord } from '../practice/PracticeHistoryStore';
import { parseLiveSnapshot } from '../socket/liveSnapshot';
import { FakeHistorySheets } from './fixtures/fakeHistorySheets';

interface Internals {
  roomManager: RoomManager;
  gameEngines: Map<string, GameEngine>;
  practice: PracticeSessions;
  botAgents: Map<string, AvalonAgent>;
  playerToSocket: Map<string, string>;
  frozen: boolean;
  addBotToRoom(room: Room, knightId?: string): string;
  createGameEngine(roomId: string, room: Room): GameEngine;
  handleJoinRoom(socket: unknown, roomId: string, user: unknown, password?: string): void;
  handleLeaveRoom(socket: unknown, roomId: string): void;
}

const HUMAN = 'human-1';
const ROOM = 'PRACTICE-RESTLEAVE1';
const KEY = derivePracticeHistoryKey('restore-leave-test-secret');
const made: Internals[] = [];

function makeServer(store: PracticeHistoryStore, botDelayScale: number): Internals & GameServer {
  const io = new SocketIOServer(createServer());
  const server = new GameServer(io, { practiceReportSink: null, botDelayScale, practiceHistoryStore: store });
  const s = server as unknown as Internals & GameServer;
  made.push(s);
  return s;
}

afterEach(() => {
  for (const s of made.splice(0)) for (const e of s.gameEngines.values()) e.cleanup();
  vi.restoreAllMocks();
});

/** 10 人練習房，打到第 2 輪（派票紀錄 ≥ 2 筆、還有練習決策）。 */
function practiceInProgress(a: Internals): Room {
  const room = a.roomManager.createRoom(ROOM, '真人', HUMAN);
  const botIds: string[] = [];
  while (Object.keys(room.players).length < 10) botIds.push(a.addBotToRoom(room));
  const engine = a.createGameEngine(ROOM, room);
  a.gameEngines.set(ROOM, engine);
  a.practice.create(ROOM, HUMAN, { seat: null, role: null } as never, botIds);
  engine.configurePractice({ playerId: HUMAN, quietEventLog: true });
  engine.startGame();
  a.practice.record(ROOM, {
    round: 1, attempt: 1, kind: 'team_vote', botSeat: 2, botRole: 'loyal', botTeam: 'good',
    action: '贊成', detail: { vote: true }, reason: 'r', source: 'agent',
  } as never);
  const ids = Object.keys(room.players);
  engine.selectQuestTeam(ids.slice(0, engine.getEffectiveQuestSizes()[0]));
  for (const id of ids) engine.submitVote(id, true);
  for (const id of [...room.questTeam]) engine.submitQuestVote(id, 'success');
  engine.selectQuestTeam(ids.slice(0, engine.getEffectiveQuestSizes()[1]));
  for (const id of ids) engine.submitVote(id, id !== HUMAN); // 留在第 2 輪的投票
  return room;
}

describe('接回來的練習房：玩家離開', () => {
  for (const sheetsFail of [false, true]) {
    it(`不丟錯、沒有漏接的 promise；${sheetsFail ? '試算表失敗只記一行' : '存一筆「未完成」'}，房間、引擎、機器人都清掉`, async () => {
      const leaks: unknown[] = [];
      const onLeak = (e: unknown): void => { leaks.push(e); };
      process.on('unhandledRejection', onLeak);
      process.on('uncaughtException', onLeak);
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const warns: string[] = [];
      vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { warns.push(String(a[0])); });
      try {
        const sheets = new FakeHistorySheets();
        sheets.fail = sheetsFail;
        const store = new PracticeHistoryStore(sheets, KEY);
        const A = makeServer(store, 10_000);
        const room = practiceInProgress(A);
        expect(room.voteHistory.length).toBeGreaterThanOrEqual(2);
        // 舊的那台：存檔（JSON 來回一次，和寫進試算表再讀回來一樣）、不再動。
        const snap = JSON.parse(JSON.stringify(A.buildLiveSnapshot(Date.now()))) as unknown;
        A.frozen = true;
        for (const e of A.gameEngines.values()) e.cleanup();

        // 新的那台：機器人用正常速度的 1/100（接回來之後會自己動）。
        const B = makeServer(store, 0.01);
        expect(B.restoreLiveSnapshot(parseLiveSnapshot(snap, Date.now()).file!)).toBe(1);
        const botIds = Object.values(B.roomManager.getRoom(ROOM)!.players).filter((p) => p.isBot).map((p) => p.id);
        expect(botIds.every((id) => B.botAgents.has(id))).toBe(true);

        const emits: unknown[][] = [];
        const socket = { id: 'sock-new', data: {} as Record<string, unknown>, join: vi.fn(), leave: vi.fn(), emit: (...a: unknown[]) => { emits.push(a); } };
        B.handleJoinRoom(socket, ROOM, { uid: HUMAN, displayName: '真人' });
        expect(socket.data.playerId).toBe(HUMAN);
        await new Promise((r) => setTimeout(r, 200)); // 機器人投完票

        expect(() => B.handleLeaveRoom(socket, ROOM)).not.toThrow();
        expect(emits.some((e) => e[0] === 'game:left-room')).toBe(true);
        expect(emits.some((e) => e[0] === 'error')).toBe(false);
        expect(B.roomManager.getRoom(ROOM)).toBeUndefined();
        expect(B.gameEngines.has(ROOM)).toBe(false);
        expect(B.practice.has(ROOM)).toBe(false);
        expect(botIds.some((id) => B.botAgents.has(id))).toBe(false);

        if (sheetsFail) {
          await vi.waitFor(() => expect(warns.some((w) => w.startsWith(`[practice-history] game ${ROOM} not saved`))).toBe(true));
        } else {
          await vi.waitFor(() => expect(sheets.dataRows()).toBe(1));
          const rec = (await store.get(ROOM))!.record;
          expect(isUnfinishedRecord(rec)).toBe(true);
          expect(rec.unfinishedReason).toBe('left');
          expect(rec.voteHistory.length).toBeGreaterThanOrEqual(2);
        }
        await new Promise((r) => setTimeout(r, 300)); // 已經排好的機器人計時器跑完
        expect(leaks).toEqual([]);
      } finally {
        process.off('unhandledRejection', onLeak);
        process.off('uncaughtException', onLeak);
      }
    });
  }
});
