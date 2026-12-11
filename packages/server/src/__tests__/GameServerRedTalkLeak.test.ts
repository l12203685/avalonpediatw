/**
 * 刺殺階段紅方討論（redTalk）殘留：房間被清掉後，等待不能留在 Map 裡，
 * 否則 liveCounts().redTalkWaits 永遠是 1，部署閘門（red_talk_waits）一直擋住。
 * 假資料，不連任何外部服務。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameServer } from '../socket/GameServer';
import { PracticeExplainQueue } from '../socket/practiceExplainQueue';

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Internals = {
  redTalk: Map<string, unknown>;
  pollRedTalk(roomId: string): void;
  disposePracticeRoom(roomId: string): void;
  liveCounts(): { redTalkWaits: number };
};

function makeServer(rooms: Map<string, unknown>) {
  const server = Object.create(GameServer.prototype) as GameServer;
  Object.assign(server, {
    roomManager: { getRoom: (id: string) => rooms.get(id), getAllRooms: () => [...rooms.values()], deleteRoom: (id: string) => rooms.delete(id) },
    gameEngines: new Map(),
    redTalk: new Map(),
    // 練習局理由佇列（GameServer 的欄位；Object.create 不跑欄位初始化，這裡補上）
    practiceExplains: new PracticeExplainQueue(),
    practice: { has: () => false, get: () => undefined, roomIds: () => [], delete: () => undefined },
    duo: { findByRoom: () => undefined },
    chatMoodSignals: new Map(),
    spectators: new Map(),
    botAgents: new Map(),
    botProfiles: new Map(),
    botKnights: new Map(),
    roomStartTimes: new Map(),
  });
  return server as unknown as Internals;
}

function addWait(s: Internals, roomId: string) {
  const timer = setInterval(() => undefined, 1000);
  s.redTalk.set(roomId, { engine: {}, assassinId: 'b1', wait: { done: false, poll: () => null }, timer });
  return timer;
}

describe('redTalk stale wait cleanup', () => {
  it('pollRedTalk：房間已不存在 → 從 Map 移除、不再計入 redTalkWaits', () => {
    vi.useFakeTimers();
    const s = makeServer(new Map());
    addWait(s, 'gone');
    expect(s.redTalk.has('gone')).toBe(true);
    s.pollRedTalk('gone');
    expect(s.redTalk.has('gone')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(s.liveCounts().redTalkWaits).toBe(0);
  });

  it('pollRedTalk：房間已離開 discussion → 同樣清掉', () => {
    vi.useFakeTimers();
    const s = makeServer(new Map([['r1', { id: 'r1', state: 'ended', players: {} }]]));
    addWait(s, 'r1');
    s.pollRedTalk('r1');
    expect(s.redTalk.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('disposePracticeRoom：房間被清理（沒經過 onGameEnded）→ Map 沒有殘留', () => {
    vi.useFakeTimers();
    const rooms = new Map<string, unknown>([['r2', { id: 'r2', state: 'discussion', players: {} }]]);
    const s = makeServer(rooms);
    addWait(s, 'r2');
    expect(s.liveCounts().redTalkWaits).toBe(1);
    s.disposePracticeRoom('r2');
    expect(s.redTalk.has('r2')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(s.liveCounts().redTalkWaits).toBe(0);
  });
});
