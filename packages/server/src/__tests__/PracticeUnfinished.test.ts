/**
 * 沒打完的練習局也存進「我的練習局」（站長 2026-12-08 裁定）。
 *
 * - 房間在打完前清掉（閒置過期、離開、被換掉、結束這一局）→ 清之前寫一筆「未完成」；
 * - 同一局只有一筆：之後完成就覆蓋成完成版（反過來晚到的未完成不蓋掉完成版）；
 * - 伺服器重啟用 live snapshot 接回來 → 不寫；
 * - 未完成的局不進訓練、重播。
 * 不連網路：試算表是假的、玩家是編的。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import type { Room } from '@avalon/shared';
import { GameServer } from '../socket/GameServer';
import type { GameEngine } from '../game/GameEngine';
import type { RoomManager } from '../game/RoomManager';
import { PRACTICE_LIMITS, type PracticeSessions } from '../practice/PracticeSessions';
import {
  PracticeHistoryStore,
  buildPracticeGameRecord,
  derivePracticeHistoryKey,
  hashPracticeHistoryToken,
  isUnfinishedRecord,
  summarizeRecord,
} from '../practice/PracticeHistoryStore';
import { replayGameFromPracticeRecord } from '../arena/practiceFit';
import type { LiveSnapshotFile } from '../socket/liveSnapshot';
import { FakeHistorySheets } from './fixtures/fakeHistorySheets';
import { fakePracticeRecord } from './fixtures/practiceRecord';

interface Internals {
  roomManager: RoomManager;
  gameEngines: Map<string, GameEngine>;
  practice: PracticeSessions;
  roomStartTimes: Map<string, number>;
  addBotToRoom(room: Room, knightId?: string): string;
  createGameEngine(roomId: string, room: Room): GameEngine;
  sweepPracticeRooms(): void;
  disposePracticeRoom(roomId: string, reason?: string): void;
  playerToSocket: Map<string, string>;
}

const HUMAN = 'human-1';
const KEY = derivePracticeHistoryKey('unfinished-test-secret');
const servers: Internals[] = [];

function makeServer(store: PracticeHistoryStore | null): { server: GameServer; s: Internals } {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const io = new SocketIOServer(createServer());
  // 機器人延遲放大到很久：測試期間機器人不會自己動。
  const server = new GameServer(io, { practiceReportSink: null, botDelayScale: 10_000, practiceHistoryStore: store });
  const s = server as unknown as Internals;
  servers.push(s);
  return { server, s };
}

afterEach(() => {
  for (const s of servers.splice(0)) for (const e of s.gameEngines.values()) e.cleanup();
  vi.restoreAllMocks();
});

/** 一間打到一半的練習房（10 人、第一輪已派隊、一步機器人決策）。 */
function startPractice(s: Internals, roomId: string, opts: { progress?: boolean } = {}): Room {
  const room = s.roomManager.createRoom(roomId, '真人', HUMAN);
  const botIds: string[] = [];
  while (Object.keys(room.players).length < 10) botIds.push(s.addBotToRoom(room));
  const engine = s.createGameEngine(roomId, room);
  s.gameEngines.set(roomId, engine);
  s.practice.create(roomId, HUMAN, { seat: null, role: null } as never, botIds);
  engine.configurePractice({ playerId: HUMAN, quietEventLog: true });
  engine.startGame();
  s.roomStartTimes.set(roomId, 1_700_000_000_000);
  if (opts.progress !== false) {
    s.practice.record(roomId, {
      round: 1, attempt: 1, kind: 'team_vote', botSeat: 2, botRole: 'loyal', botTeam: 'good',
      action: '贊成', detail: { vote: true }, reason: 'r', source: 'agent',
    } as never);
    const size = engine.getEffectiveQuestSizes()[0];
    engine.selectQuestTeam(Object.keys(room.players).slice(0, size));
    for (const id of Object.keys(room.players)) engine.submitVote(id, true);
  }
  return s.roomManager.getRoom(roomId)!;
}

function newStore(): { sheets: FakeHistorySheets; store: PracticeHistoryStore } {
  const sheets = new FakeHistorySheets();
  return { sheets, store: new PracticeHistoryStore(sheets, KEY) };
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 30));

describe('沒打完的練習局：房間清掉前存一筆「未完成」', () => {
  it('閒置過期（sweep）→ 寫一筆未完成：到那一刻為止的派票、投票、任務、決策，結束原因與時間', async () => {
    const { sheets, store } = newStore();
    const { s } = makeServer(store);
    const room = startPractice(s, 'PRACTICE-IDLE000001');
    const session = s.practice.get('PRACTICE-IDLE000001')!;
    const voted = room.voteHistory.length;
    expect(voted).toBeGreaterThan(0);

    // 還沒過期：不動。
    s.sweepPracticeRooms();
    await settle();
    expect(sheets.dataRows()).toBe(0);

    session.lastActivityAt = Date.now() - PRACTICE_LIMITS.idleTtlMs - 1000;
    const before = Date.now();
    s.sweepPracticeRooms();
    await vi.waitFor(() => expect(sheets.dataRows()).toBe(1));

    expect(s.practice.get('PRACTICE-IDLE000001')).toBeUndefined();
    const stored = (await store.get('PRACTICE-IDLE000001'))!;
    const rec = stored.record;
    expect(isUnfinishedRecord(rec)).toBe(true);
    expect(rec).toMatchObject({ status: 'unfinished', unfinishedReason: 'idle', winner: null, gameId: 'PRACTICE-IDLE000001' });
    expect(rec.endReason).toBeUndefined();
    expect(rec.endedAt).toBeGreaterThanOrEqual(before);
    expect(rec.voteHistory).toHaveLength(voted);
    expect(rec.voteHistory[0].leader).toMatch(/^s\d+$/); // 座位代號，不是帳號 id
    expect(rec.entries).toHaveLength(1);
    expect(rec.exploit).toBeNull(); // 「被針對」沒有多寫
    expect(rec.seats).toHaveLength(10);
    expect(stored.ownerKey).toBe(store.ownerKeyOf(HUMAN));
    expect(sheets.allText()).not.toContain(HUMAN);

    const list = await store.list(store.ownerKeyOf(HUMAN));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ gameId: 'PRACTICE-IDLE000001', unfinished: true, unfinishedReason: 'idle', winner: null });
  });

  it.each(['left', 'replaced', 'abandoned', 'closed'] as const)('清掉的路徑「%s」也存，同一局清兩次只有一筆', async (reason) => {
    const { sheets, store } = newStore();
    const { s } = makeServer(store);
    startPractice(s, 'PRACTICE-WHY0000001');
    s.disposePracticeRoom('PRACTICE-WHY0000001', reason);
    s.disposePracticeRoom('PRACTICE-WHY0000001', reason);
    await vi.waitFor(() => expect(sheets.dataRows()).toBe(1));
    await settle();
    expect(sheets.dataRows()).toBe(1);
    expect((await store.get('PRACTICE-WHY0000001'))!.record.unfinishedReason).toBe(reason);
  });

  it('不存：一步都還沒走、打完了的、沒開「我的練習局」', async () => {
    const { sheets, store } = newStore();
    const a = makeServer(store);
    startPractice(a.s, 'PRACTICE-EMPTY00001', { progress: false });
    a.s.disposePracticeRoom('PRACTICE-EMPTY00001', 'left');

    // 機器人已經派隊、投票（有決策紀錄），但第一次派票還沒結算（真人還沒投）：開局看一眼就開新局 → 也不存。
    startPractice(a.s, 'PRACTICE-BOTONLY001', { progress: false });
    a.s.practice.record('PRACTICE-BOTONLY001', {
      round: 1, attempt: 1, kind: 'team_vote', botSeat: 2, botRole: 'loyal', botTeam: 'good',
      action: '贊成', detail: { vote: true }, reason: 'r', source: 'agent',
    } as never);
    expect(a.s.practice.get('PRACTICE-BOTONLY001')!.entries).toHaveLength(1);
    a.s.disposePracticeRoom('PRACTICE-BOTONLY001', 'replaced');

    const ended = startPractice(a.s, 'PRACTICE-ENDED00001');
    a.s.practice.markEnded('PRACTICE-ENDED00001');
    ended.state = 'ended';
    a.s.disposePracticeRoom('PRACTICE-ENDED00001', 'idle');
    await settle();
    expect(sheets.dataRows()).toBe(0);

    const b = makeServer(null);
    startPractice(b.s, 'PRACTICE-NOSTORE001');
    expect(() => b.s.disposePracticeRoom('PRACTICE-NOSTORE001', 'idle')).not.toThrow();
  });
});

describe('同一局只有一筆', () => {
  it('之後完成就覆蓋成完成版；晚到的未完成不會蓋掉完成版', async () => {
    const { sheets, store } = newStore();
    const { s } = makeServer(store);
    const room = startPractice(s, 'PRACTICE-ONE0000001');
    const session = s.practice.get('PRACTICE-ONE0000001')!;
    const seats = Object.keys(room.players).map((pid, i) => ({
      seat: i + 1, playerId: pid, name: `n${i}`, role: room.players[pid].role ?? null, team: room.players[pid].team ?? null, isBot: pid !== HUMAN,
    }));
    const token = hashPracticeHistoryToken('tok-0123456789abcdef');
    const owner = store.ownerKeyOf(HUMAN);

    const unfinished = buildPracticeGameRecord({ room, session, seats, unfinished: { reason: 'idle', at: Date.now() } });
    await store.save({ record: unfinished, ownerKey: owner, tokenHash: token });
    expect((await store.list(owner))[0].unfinished).toBe(true);

    session.endedAt = Date.now();
    room.evilWins = true;
    room.endReason = 'failed_quests';
    const finished = buildPracticeGameRecord({ room, session, seats });
    expect(finished.status).toBeUndefined();
    await store.save({ record: finished, ownerKey: owner, tokenHash: token });
    expect(sheets.dataRows()).toBe(1);
    let list = await store.list(owner);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ winner: 'evil', endReason: 'failed_quests' });
    expect(list[0].unfinished).toBeUndefined();
    expect(isUnfinishedRecord((await store.get('PRACTICE-ONE0000001'))!.record)).toBe(false);

    // 晚到的未完成：不動。
    expect(await store.save({ record: unfinished, ownerKey: owner, tokenHash: token })).toBe(true);
    list = await store.list(owner);
    expect(list).toHaveLength(1);
    expect(list[0].winner).toBe('evil');
    expect((await store.get('PRACTICE-ONE0000001'))!.record.status).toBeUndefined();
    expect(sheets.dataRows()).toBe(1);
  });

  it('舊紀錄沒有 status 欄位 = 已完成', () => {
    const rec = fakePracticeRecord('PRACTICE-OLD0000001');
    expect('status' in rec).toBe(false);
    expect(isUnfinishedRecord(rec)).toBe(false);
    expect(summarizeRecord(rec).unfinished).toBeUndefined();
  });
});

describe('伺服器重啟：live snapshot 接回來不當成未完成', () => {
  it('舊的那台拍照、新的那台接回來：兩邊都沒寫；接回來之後房間照樣在，之後清掉才寫一筆', async () => {
    const A = newStore();
    const a = makeServer(A.store);
    startPractice(a.s, 'PRACTICE-SNAP000001');
    const snap = JSON.parse(JSON.stringify(a.server.buildLiveSnapshot(Date.now()))) as LiveSnapshotFile;
    expect(snap.rooms).toHaveLength(1);

    const B = newStore(); // 新的那台共用同一份試算表也一樣；這裡用一份新的確認「沒有任何寫入」
    const b = makeServer(B.store);
    expect(b.server.restoreLiveSnapshot(snap)).toBe(1);
    // 重複接也不會多寫。
    expect(b.server.restoreLiveSnapshot(JSON.parse(JSON.stringify(snap)) as LiveSnapshotFile)).toBe(0);
    b.s.sweepPracticeRooms();
    await settle();
    expect(A.sheets.dataRows()).toBe(0);
    expect(B.sheets.dataRows()).toBe(0);
    expect(b.s.practice.has('PRACTICE-SNAP000001')).toBe(true);

    // 接回來的房間之後真的被清掉（閒置）→ 才寫，而且只有一筆。
    b.s.practice.get('PRACTICE-SNAP000001')!.lastActivityAt = Date.now() - PRACTICE_LIMITS.idleTtlMs - 1000;
    b.s.sweepPracticeRooms();
    await vi.waitFor(() => expect(B.sheets.dataRows()).toBe(1));
    expect(A.sheets.dataRows()).toBe(0);
  });

  it('舊的那台拍完照（freeze）之後，閒置掃描不再清房間、不寫未完成（不然新的那台接回來後可以先看角色再連回去）', async () => {
    const A = newStore();
    const a = makeServer(A.store);
    startPractice(a.s, 'PRACTICE-FROZEN0001');
    a.server.freezeForShutdown(['PRACTICE-FROZEN0001']);
    a.s.practice.get('PRACTICE-FROZEN0001')!.lastActivityAt = Date.now() - PRACTICE_LIMITS.idleTtlMs - 1000;
    a.s.sweepPracticeRooms();
    await settle();
    expect(a.s.practice.has('PRACTICE-FROZEN0001')).toBe(true);
    expect(A.sheets.dataRows()).toBe(0);
  });
});

describe('未完成的局不進統計、訓練、重播', () => {
  it('replayGameFromPracticeRecord 不收未完成的（就算有勝負欄位）', () => {
    const done = fakePracticeRecord('PRACTICE-DONE000001', 3, 'evil');
    expect(replayGameFromPracticeRecord(done)).not.toBeNull();
    const cut = { ...done, status: 'unfinished' as const, unfinishedReason: 'idle' as const };
    expect(replayGameFromPracticeRecord(cut)).toBeNull();
  });
});

describe('玩家還連線、只是想很久：不算閒置（根因：想超過 30 分鐘沒送事件，房間被清掉）', () => {
  const MIN = 60 * 1000;

  it('連線中想 45 分鐘不會被清；斷線 30 分鐘才清（並寫未完成）；斷線計時從斷線那一刻起算', async () => {
    const { sheets, store } = newStore();
    const { s } = makeServer(store);
    const id = 'PRACTICE-THINK00001';
    const room = startPractice(s, id);
    const session = s.practice.get(id)!;
    s.playerToSocket.set(HUMAN, 'sock-1');
    room.players[HUMAN].status = 'active';

    session.lastActivityAt = Date.now() - 45 * MIN;
    s.sweepPracticeRooms();
    await settle();
    expect(s.practice.has(id)).toBe(true);
    expect(sheets.dataRows()).toBe(0);

    // 斷線（計時從斷線起算）：剛斷線不會被清，即使上一個動作是 45 分鐘前。
    s.playerToSocket.delete(HUMAN);
    room.players[HUMAN].status = 'disconnected';
    s.sweepPracticeRooms();
    await settle();
    expect(s.practice.has(id)).toBe(true);

    // 斷線超過 30 分鐘 → 清掉，寫未完成。
    session.lastActivityAt = Date.now() - 31 * MIN;
    session.lastOnlineAt = Date.now() - 31 * MIN;
    s.sweepPracticeRooms();
    await vi.waitFor(() => expect(sheets.dataRows()).toBe(1));
    expect(s.practice.has(id)).toBe(false);
    expect((await store.get(id))!.record).toMatchObject({ status: 'unfinished', unfinishedReason: 'idle' });
  });

  it('連線中但 6 小時完全沒動作，還是會清', async () => {
    const { sheets, store } = newStore();
    const { s } = makeServer(store);
    const id = 'PRACTICE-LONG000001';
    const room = startPractice(s, id);
    s.playerToSocket.set(HUMAN, 'sock-1');
    room.players[HUMAN].status = 'active';
    const session = s.practice.get(id)!;
    session.lastActivityAt = Date.now() - PRACTICE_LIMITS.connectedIdleMaxMs + 60 * MIN;
    s.sweepPracticeRooms();
    await settle();
    expect(s.practice.has(id)).toBe(true);
    session.lastActivityAt = Date.now() - PRACTICE_LIMITS.connectedIdleMaxMs - MIN;
    s.sweepPracticeRooms();
    await vi.waitFor(() => expect(sheets.dataRows()).toBe(1));
    expect(s.practice.has(id)).toBe(false);
  });
});
