import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import type { Server as SocketIOServer } from 'socket.io';

import { GameServer } from '../socket/GameServer';
import { guardedSocketOn } from '../socket/guardedSocketOn';
import { textField } from '../routes/bodyText';

/** 送壞資料的測試：直接對處理函式送事件。名字和房間都是編的。 */
class FakeSocket extends EventEmitter {
  data: Record<string, unknown>;
  sent: Array<[string, unknown]> = [];
  constructor(public id: string, uid: string) {
    super();
    this.data = { user: { uid, displayName: `玩家${uid}`, provider: 'guest' } };
  }
  use(): void { /* 這裡不測中介層 */ }
  join(): void { /* 不需要真的房間 */ }
  leave(): void { /* 同上 */ }
  override emit(event: string, payload?: unknown): boolean { this.sent.push([event, payload]); return true; }
  receive(event: string, ...args: unknown[]): void { super.emit(event, ...args); }
  errors(): unknown[] { return this.sent.filter(([e]) => e === 'error').map(([, m]) => m); }
}

interface Internals {
  roomManager: {
    getAllRooms(): Array<{ id: string; name: string; maxPlayers: number; readyPlayerIds?: string[]; isPrivate?: boolean; state: string; players: Record<string, Record<string, unknown>> }>;
    getRoomPassword(id: string): string | null;
  };
  gameEngines: Map<string, unknown>;
}

const JUNK: unknown[] = [
  undefined, null, 0, 123, NaN, Infinity, -1, true, '', ' ', 'x'.repeat(200_000), '__proto__', 'constructor', 'toString',
  [], [null], [['a']], {}, { trim: 1 }, { length: 3 }, { toString: null }, '\u0000', '\ud800',
];

const EVENTS = [
  'game:create-room', 'game:join-room', 'game:set-room-password', 'game:start-game', 'game:vote', 'game:select-quest-team',
  'game:submit-quest-vote', 'game:assassinate', 'game:lady-of-the-lake', 'game:declare-lake-result', 'game:skip-lake-declaration',
  'chat:send-message', 'lobby:join', 'lobby:send-message', 'game:kick-player', 'game:remove-bot', 'game:rematch',
  'game:set-max-players', 'game:set-role-options', 'game:toggle-ready', 'game:set-timer-multiplier', 'game:spectate-room',
  'game:leave-spectate', 'game:list-rooms', 'duo:pick', 'duo:start', 'duo:leave', 'duo:takeover', 'duo:abandon',
];

describe('送壞資料給遊戲伺服器', () => {
  let io: EventEmitter;
  let internals: Internals;
  let host: FakeSocket;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.useFakeTimers();
    io = new EventEmitter();
    const room = { emit: () => true };
    Object.assign(io, { to: () => room, in: () => room, sockets: { sockets: new Map(), adapter: { rooms: new Map() } } });
    const server = new GameServer(io as unknown as SocketIOServer);
    server.start();
    internals = server as unknown as Internals;
    host = new FakeSocket('s1', 'u1');
    io.emit('connection', host);
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const openRoom = (): string => {
    host.receive('game:create-room', '房主');
    return internals.roomManager.getAllRooms()[0].id;
  };

  it('每個事件的每個位置都送怪東西：沒有一個把錯誤丟到外面', () => {
    const roomId = openRoom();
    for (const event of EVENTS) {
      for (const junk of JUNK) {
        expect(() => host.receive(event, junk), `${event} 第 1 格`).not.toThrow();
        // 離開或改掉房間的事件跑過之後，房間可能已經不在；這裡只看會不會丟錯。
        expect(() => host.receive(event, roomId, junk), `${event} 第 2 格`).not.toThrow();
        expect(() => host.receive(event, roomId, 'u1', junk), `${event} 第 3 格`).not.toThrow();
      }
    }
  });

  it('密碼不是文字：不收，原本的密碼還在（不能把上鎖的房間打開）', () => {
    const roomId = openRoom();
    host.receive('game:set-room-password', roomId, ' 1234 ');
    expect(internals.roomManager.getRoomPassword(roomId)).toBe('1234');
    for (const bad of [123, 0, false, {}, []]) {
      host.receive('game:set-room-password', roomId, bad);
      expect(internals.roomManager.getRoomPassword(roomId)).toBe('1234');
    }
    host.receive('game:set-room-password', roomId, null);
    expect(internals.roomManager.getRoomPassword(roomId)).toBeNull();
  });

  it('開房時密碼不是文字：不開，不留下沒有引擎的空房；名字不是文字就用登入的名字', () => {
    host.receive('game:create-room', '房主', 1234);
    expect(internals.roomManager.getAllRooms()).toHaveLength(0);
    expect(host.errors()).toEqual(['Invalid password']);
    host.receive('game:create-room', { a: 1 }, '1234');
    const [room] = internals.roomManager.getAllRooms();
    expect(room.name).toBe("玩家u1's Game");
    expect(internals.gameEngines.has(room.id)).toBe(true);
  });

  it('人數上限不是數字：維持原本的；正常的數字照舊夾在 5～10', () => {
    const roomId = openRoom();
    const [room] = internals.roomManager.getAllRooms();
    for (const bad of [NaN, Infinity, 'abc', null, undefined, {}]) {
      host.receive('game:set-max-players', roomId, bad);
      expect(room.maxPlayers).toBe(10);
    }
    host.receive('game:set-max-players', roomId, 7);
    expect(room.maxPlayers).toBe(7);
    host.receive('game:set-max-players', roomId, 99);
    expect(room.maxPlayers).toBe(10);
  });

  it('準備：只記房裡的人', () => {
    const roomId = openRoom();
    const [room] = internals.roomManager.getAllRooms();
    for (const bad of ['沒有這個人', 'x'.repeat(100_000), 'toString', 5, {}, null]) host.receive('game:toggle-ready', roomId, bad);
    expect(room.readyPlayerIds ?? []).toEqual([]);
    host.receive('game:toggle-ready', roomId, 'u1');
    expect(room.readyPlayerIds).toEqual(['u1']);
  });

  it('選隊：同一個人選兩次、不在房裡、不是清單都不收；正常的隊照舊交給引擎', () => {
    const roomId = openRoom();
    const [room] = internals.roomManager.getAllRooms();
    room.players.u2 = { ...room.players.u1, id: 'u2', name: '玩家二' };
    room.state = 'voting';
    const picked = vi.fn();
    internals.gameEngines.set(roomId, { getCurrentLeaderId: () => 'u1', selectQuestTeam: picked });
    for (const bad of [['u1', 'u1'], ['u1', 'toString'], ['u1', 3], ['u1', null], 'u1', { length: 2 }, null]) {
      host.receive('game:select-quest-team', roomId, bad);
    }
    expect(picked).not.toHaveBeenCalled();
    host.receive('game:select-quest-team', roomId, ['u1', 'u2']);
    expect(picked).toHaveBeenCalledWith(['u1', 'u2']);
  });
});

describe('guardedSocketOn', () => {
  it('處理函式丟錯：接住、回那個人一則錯誤，紀錄不含送來的內容；下一個事件照常', () => {
    const socket = new FakeSocket('s', 'u');
    const lines: string[] = [];
    const seen: string[] = [];
    const on = guardedSocketOn(socket as unknown as Parameters<typeof guardedSocketOn>[0], (l) => lines.push(l));
    on('x', (v: string) => { seen.push(v.trim()); });
    expect(() => socket.receive('x', { secret: '玩家打的字' })).not.toThrow();
    expect(lines[0]).toBe('[socket] x failed: TypeError');
    expect(lines[1]).toMatch(/^\s+at /);
    expect(lines.join('\n')).not.toContain('玩家打的字');
    expect(socket.errors()).toHaveLength(1);
    socket.receive('x', ' ok ');
    expect(seen).toEqual(['ok']);
  });

  it('送的那邊在等回應：直接回失敗，不再另外跳一則錯誤', () => {
    const socket = new FakeSocket('s', 'u');
    const on = guardedSocketOn(socket as unknown as Parameters<typeof guardedSocketOn>[0], () => undefined);
    on('x', () => { throw new Error('壞了'); });
    const ack = vi.fn();
    socket.receive('x', {}, ack);
    expect(ack).toHaveBeenCalledWith({ ok: false, error: '操作失敗，請再試一次' });
    expect(socket.errors()).toHaveLength(0);
  });
});

describe('textField', () => {
  it('只收文字', () => {
    expect(textField('  a ')).toBe('a');
    for (const bad of [undefined, null, 1, {}, [], ['a'], true]) expect(textField(bad)).toBe('');
  });
});
