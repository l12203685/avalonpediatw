/**
 * 網站房間聊天 → AI騎士 附加功能「發言狀態影響行為」（站長 2026-11-30）：真人點名罵它 → 心情變、開了「回一句」就回一句；
 * 沒開的騎士不受影響；量測掛鉤只記座位與罵／誇（不存原文），跟著學習語料走。假資料，不連任何外部服務。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHAT_MOOD, type Player, type Room } from '@avalon/shared';
import { GameEngine } from '../game/GameEngine';
import { GameServer } from '../socket/GameServer';
import { KnightAgent } from '../arena/knightAgent';
import type { LearningCorpusRecord } from '../services/aiLearningCorpus';

afterEach(() => {
  vi.restoreAllMocks();
});

function setup() {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const players: Record<string, Player> = {};
  for (let i = 1; i <= 7; i += 1) {
    const id = `p${i}`;
    players[id] = { id, name: i === 5 ? 'AI騎士_測試' : `名${i}`, role: null, team: null, status: 'active', createdAt: 0, isBot: i >= 5 };
  }
  const room: Room = {
    id: 'r1', name: 't', host: 'p1', state: 'lobby', players, maxPlayers: 10, currentRound: 0, maxRounds: 5, votes: {},
    questTeam: [], questResults: [], failCount: 0, evilWins: null, leaderIndex: 0, voteHistory: [], questHistory: [],
    questVotedCount: 0,
    roleOptions: { percival: true, morgana: true, oberon: true, mordred: true, ladyOfTheLake: true, ladyStart: 'seat0' },
    readyPlayerIds: [], createdAt: 0, updatedAt: 0,
  };
  const engine = new GameEngine(room);
  engine.startGame();
  const moody = new KnightAgent('p5', {}, null, [], { ...DEFAULT_CHAT_MOOD, enabled: true, chatReaction: true });
  const plain = new KnightAgent('p6', {}, null, []);
  const chat: { playerId: string; message: string }[] = [];
  const io = { to: () => ({ emit: (_e: string, m: { playerId: string; message: string }) => chat.push({ playerId: m.playerId, message: m.message }) }) };
  const server = Object.create(GameServer.prototype) as GameServer;
  Object.assign(server, {
    io,
    roomManager: { getRoom: (id: string) => (id === 'r1' ? room : undefined) },
    gameEngines: new Map([['r1', engine]]),
    redTalk: new Map(),
    botAgents: new Map<string, unknown>([['p5', moody], ['p6', plain]]),
    botKnights: new Map(),
    chatMoodSignals: new Map(),
    isPracticeRoom: () => false,
    broadcastRoomState: vi.fn(),
  });
  const s = server as unknown as {
    handleChatMessage(sock: unknown, roomId: string, msg: string): void;
    withChatSignals(roomId: string, rec: LearningCorpusRecord): LearningCorpusRecord;
  };
  const say = (playerId: string, msg: string): void =>
    s.handleChatMessage({ id: `sock-${playerId}-${Math.random()}`, data: { playerId }, emit: vi.fn() }, 'r1', msg);
  // startGame 會洗座位：「N家」照洗過的順序。
  const seat = (id: string): number => Object.keys(room.players).indexOf(id) + 1;
  const label = (id: string): string => `${seat(id) % 10}家`;
  return { room, chat, say, moody, plain, s, seat, label };
}

describe('GameServer: chat → knight chat mood', () => {
  it('a human scolding seat 5 by seat number tilts that knight, it answers once; a knight without the add-on is untouched', () => {
    const t = setup();
    t.say('p2', `${t.label('p5')}好爛`);
    expect(t.moody.chatMood!.view(t.room.currentRound).level).toBe('tilt');
    expect(t.chat.map((c) => c.message)).toEqual([`${t.label('p5')}好爛`, '嗚…']);
    expect(t.chat[1].playerId).toBe('p5');
    expect(t.plain.chatMood).toBeNull();
    t.say('p2', `${t.label('p5')}真的很雷`);
    expect(t.chat).toHaveLength(3); // 同一個任務不再回
    expect(t.moody.chatMoodNote(t.room.currentRound, (id) => id)).toContain('被罵了');
  });

  it('records the measurement hook (seats and scold/praise only) on the learning-corpus record', () => {
    const t = setup();
    t.say('p2', `${t.label('p5')}好爛`);
    t.say('p3', '大家加油');
    t.say('p3', '今天天氣不錯喔'); // 「不錯」算誇
    const rec = t.s.withChatSignals('r1', { recordId: 'x' } as LearningCorpusRecord);
    expect(rec.chatSignals).toEqual([
      { seat: t.seat('p2'), round: t.room.currentRound, scold: true, praise: false, targets: [t.seat('p5')] },
      { seat: t.seat('p3'), round: t.room.currentRound, scold: false, praise: true, targets: [] },
      { seat: t.seat('p3'), round: t.room.currentRound, scold: false, praise: true, targets: [] },
    ]);
    expect(JSON.stringify(rec)).not.toContain('好爛');
    expect(t.s.withChatSignals('r1', { recordId: 'y' } as LearningCorpusRecord).chatSignals).toBeUndefined();
  });

  it('bots talking and the lobby are ignored', () => {
    const t = setup();
    t.say('p6', `${t.label('p5')}好爛`);
    expect(t.moody.chatMood!.isNeutral(t.room.currentRound)).toBe(true);
    t.room.state = 'lobby';
    t.say('p2', `${t.label('p5')}好爛`);
    expect(t.moody.chatMood!.isNeutral(t.room.currentRound)).toBe(true);
  });
});
