/**
 * 雙人瓦（站長 2026-12-03）— 不碰 socket 的部分：陣容（和擂台 5 對 5 同一份）、邀請、一局的結果、對戰紀錄、
 * 每位真人各自的「這步怪怪的」。
 */
import { describe, expect, it } from 'vitest';
import type { Player, Room } from '@avalon/shared';
import {
  DUO_SUBSTITUTE_NAME,
  DuoLobby,
  MemoryDuoRecordStore,
  SheetsDuoRecordStore,
  DUO_RECORD_TAB,
  addGameToRecord,
  distinctKnight,
  emptyRecordView,
  flipRecordView,
  isDuoRoomId,
  normalizeDuoCode,
  newDuoCode,
  summarizeDuoGame,
  type DuoMember,
  type PracticeDuoInfo,
} from '../practice/duo';
import { duoBotSeats, duoLineup, duoSeatSplit, scoreDuoSides, swapSides } from '../practice/duoLineup';
import { PracticeSessions, flaggedFor, isPracticeHuman, practiceHumans } from '../practice/PracticeSessions';
import { isPracticeRoomId } from '../practice/types';
import { FakeHistorySheets } from './fixtures/fakeHistorySheets';

const member = (uid: string, knightId: string, socketId = `sock-${uid}`): DuoMember => ({
  uid, name: `玩家${uid}`, knightId, claimedKnightId: null, account: true, socketId,
});

describe('雙人瓦 lineup (shared with the arena 5v5)', () => {
  it('two humans: each side = 1 human + 4 of their own knight; no humans = 5 v 5 knights', () => {
    const duo = duoLineup({ knightId: 'ka', human: true }, { knightId: 'kb', human: true });
    expect(duo).toHaveLength(10);
    expect(duo.filter((s) => s.human)).toEqual([
      { side: 'A', knightId: 'ka', human: true },
      { side: 'B', knightId: 'kb', human: true },
    ]);
    const bots = duoBotSeats(duo);
    expect(bots.filter((s) => s.side === 'A' && s.knightId === 'ka')).toHaveLength(4);
    expect(bots.filter((s) => s.side === 'B' && s.knightId === 'kb')).toHaveLength(4);
    // 兩位真人都換成自己的騎士 = 擂台那一桌
    const arena = duoLineup({ knightId: 'ka', human: false }, { knightId: 'kb', human: false });
    expect(arena.filter((s) => s.knightId === 'ka')).toHaveLength(5);
    expect(arena.filter((s) => s.knightId === 'kb')).toHaveLength(5);
    expect(arena.map((s) => [s.side, s.knightId])).toEqual(duo.map((s) => [s.side, s.knightId]));
  });

  it('seat split: always 5 + 5, deterministic for one seed; swap flips every seat', () => {
    let x = 0;
    const rand = (): number => { x = (x * 9301 + 49297) % 233280; return x / 233280; };
    for (let i = 0; i < 50; i++) {
      const split = duoSeatSplit(rand);
      expect(split.filter((s) => s === 'A')).toHaveLength(5);
      const sw = swapSides(split);
      split.forEach((s, j) => expect(sw[j]).not.toBe(s));
    }
  });

  it('scores each side: seats per camp and seats on the winning camp', () => {
    const sides = ['A', 'A', 'A', 'A', 'A', 'B', 'B', 'B', 'B', 'B'] as const;
    const teams = ['good', 'good', 'evil', 'good', 'evil', 'good', 'good', 'good', 'evil', 'evil'] as const;
    const s = scoreDuoSides(sides, teams, 'good');
    expect(s.A).toEqual({ good: 3, evil: 2, seatsWon: 3, goodWon: 3, evilWon: 0 });
    expect(s.B).toEqual({ good: 3, evil: 2, seatsWon: 3, goodWon: 3, evilWon: 0 });
    const e = scoreDuoSides(sides, teams, 'evil');
    expect(e.A.seatsWon + e.B.seatsWon).toBe(4);
    expect(scoreDuoSides(sides, teams, null).A.seatsWon).toBe(0);
  });
});

describe('雙人瓦 invites (DuoLobby)', () => {
  it('codes: 6 characters without look-alikes; normalize accepts links and lower case', () => {
    const code = newDuoCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(normalizeDuoCode(` #duo=${code.toLowerCase()} `)).toBe(code);
    expect(normalizeDuoCode('ABC')).toBeNull();
    expect(normalizeDuoCode('ABCDE0')).toBeNull(); // 0 不在字母表
    expect(normalizeDuoCode(42)).toBeNull();
  });

  it('create → join → pick; one guest only; host cannot join own; same knight refused; host leaving closes', () => {
    let t = 1000;
    const lobby = new DuoLobby(() => t, () => 'ABCDEF');
    const made = lobby.create(member('h', 'ka'));
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const s = made.value;
    expect(lobby.join('ABCDEF', member('h', 'kb')).ok).toBe(false);
    expect(lobby.join('ZZZZZZ', member('g', 'kb')).ok).toBe(false);
    expect(lobby.join('ABCDEF', member('g', 'kb')).ok).toBe(true);
    expect(lobby.join('ABCDEF', member('x', 'kc'))).toEqual({ ok: false, error: '這個雙人瓦已經有兩位玩家了' });
    // 同一位再加入 = 重新連上（換 socket）
    expect(lobby.join('ABCDEF', member('g', 'kb', 'sock-new')).ok).toBe(true);
    expect(s.guest?.socketId).toBe('sock-new');
    expect(lobby.roleOf(s, 'h')).toBe('host');
    expect(lobby.roleOf(s, 'g')).toBe('guest');
    expect(lobby.otherOf(s, 'g')?.uid).toBe('h');
    expect(lobby.pick(s, 'g', 'ka', false).ok).toBe(false); // 對方帶了
    expect(lobby.pick(s, 'g', 'kc', true).ok).toBe(false); // 對局中
    expect(lobby.pick(s, 'g', 'kc', false).ok).toBe(true);
    expect(s.guest?.knightId).toBe('kc');
    expect(lobby.findByUid('g')).toBe(s);
    expect(lobby.leave(s, 'g')).toBe('guest-left');
    expect(s.guest).toBeNull();
    t += 25 * 60 * 60 * 1000;
    expect(lobby.expired(() => false)).toEqual([s]);
    expect(lobby.expired(() => true)).toEqual([]);
    expect(lobby.leave(s, 'h')).toBe('closed');
    expect(lobby.get('ABCDEF')).toBeUndefined();
  });

  it('distinct knight: the guest gets another roster knight when both would bring the same one', () => {
    expect(distinctKnight('baike', 'baike', ['baike', 'k1', 'k2'])).toBe('k1');
    expect(distinctKnight('k2', 'baike', ['baike', 'k1', 'k2'])).toBe('k2');
  });

  it('duo rooms are practice rooms', () => {
    expect(isDuoRoomId('PRACTICE-DUO-ABCD1234')).toBe(true);
    expect(isPracticeRoomId('PRACTICE-DUO-ABCD1234')).toBe(true);
    expect(isDuoRoomId('PRACTICE-ABCD123456')).toBe(false);
  });
});

function roomWith(order: Array<[string, 'good' | 'evil', boolean]>, evilWins: boolean | null): Room {
  const players: Record<string, Player> = {};
  for (const [id, team, isBot] of order) {
    players[id] = { id, name: id, role: team === 'good' ? 'loyal' : 'morgana', team, status: 'active', createdAt: 0, ...(isBot ? { isBot: true } : {}) } as Player;
  }
  return { id: 'PRACTICE-DUO-TEST0001', players, evilWins } as unknown as Room;
}

const info = (over: Partial<PracticeDuoInfo> = {}): PracticeDuoInfo => ({
  code: 'ABCDEF', hostId: 'H', guestId: 'G', hostKnight: 'ka', guestKnight: 'kb',
  hostBots: ['a1', 'a2', 'a3', 'a4'], guestBots: ['b1', 'b2', 'b3', 'b4'],
  guestFlagged: [], away: [], replaced: [], ...over,
});

describe('雙人瓦 game summary and head-to-head record', () => {
  // 座位：H a1 b1 a2 G b2 a3 b3 a4 b4；紅方 = a2、b2、a4、b4（各 2 位）
  const seats: Array<[string, 'good' | 'evil', boolean]> = [
    ['H', 'good', false], ['a1', 'good', true], ['b1', 'good', true], ['a2', 'evil', true], ['G', 'good', false],
    ['b2', 'evil', true], ['a3', 'good', true], ['b3', 'good', true], ['a4', 'evil', true], ['b4', 'evil', true],
  ];
  const name = (id: string): string => `AI騎士_${id}`;

  it('both humans on the winning camp → both-won; seats per side from the shared scorer', () => {
    const room = roomWith(seats, false);
    const host = summarizeDuoGame(room, info(), 'H', name);
    expect(host.winner).toBe('good');
    expect(host.me).toMatchObject({ humanSeat: 1, knightName: 'AI騎士_ka', botSeats: [2, 4, 7, 9], humanTeam: 'good', humanWon: true, good: 3, evil: 2, seatsWon: 3 });
    expect(host.them).toMatchObject({ humanSeat: 5, botSeats: [3, 6, 8, 10], seatsWon: 3 });
    expect(host.headToHead).toBe('both-won');
    expect(host.counted).toBe(true);
    const guest = summarizeDuoGame(room, info(), 'G', name);
    expect(guest.me.humanSeat).toBe(5);
    expect(guest.them.humanSeat).toBe(1);
  });

  it('humans on different camps → one wins; replaced human → not counted', () => {
    const s2 = seats.map((x) => (x[0] === 'G' ? ['G', 'evil', false] : x[0] === 'b4' ? ['b4', 'good', true] : x)) as typeof seats;
    const room = roomWith(s2, true);
    const host = summarizeDuoGame(room, info(), 'H', name);
    expect(host.headToHead).toBe('them');
    expect(summarizeDuoGame(room, info(), 'G', name).headToHead).toBe('me');
    const sub = summarizeDuoGame(room, info({ replaced: ['G'] }), 'H', name);
    expect(sub.counted).toBe(false);
    expect(sub.them.replaced).toBe(true);
    let rec = addGameToRecord(emptyRecordView(), host);
    rec = addGameToRecord(rec, sub);
    expect(rec).toMatchObject({ games: 1, themWins: 1, meWins: 0 });
    expect(flipRecordView(rec)).toMatchObject({ meWins: 1, themWins: 0, meSeatWins: rec.themSeatWins });
    expect(DUO_SUBSTITUTE_NAME).toMatch(/^AI騎士_百科_/);
  });

  it('record store: hashed person keys, orientation independent of who hosts; sheets copy has no ids', async () => {
    const room = roomWith(seats, false);
    const store = new MemoryDuoRecordStore();
    const won = summarizeDuoGame(room, info(), 'H', name);
    const after = await store.add('H', 'G', won);
    expect(after.games).toBe(1);
    // 下次換對方當房主：同一組
    const flipped = await store.get('G', 'H');
    expect(flipped).toMatchObject({ games: 1, bothWon: 1 });
    expect(store.personKey('H')).not.toContain('H');

    const sheets = new FakeHistorySheets();
    const s = new SheetsDuoRecordStore(sheets, Buffer.alloc(32, 7));
    await s.add('uid-host', 'uid-guest', won);
    await s.add('uid-guest', 'uid-host', summarizeDuoGame(room, info({ hostId: 'H', guestId: 'G' }), 'H', name));
    const dump = JSON.stringify(sheets);
    expect(dump).toContain(DUO_RECORD_TAB);
    expect(dump).not.toContain('uid-host');
    expect(dump).not.toContain('uid-guest');
    // 新開一個（伺服器重開）讀回來
    const again = new SheetsDuoRecordStore(sheets, Buffer.alloc(32, 7));
    expect(await again.get('uid-host', 'uid-guest')).toMatchObject({ games: 2 });
  });
});

describe('雙人瓦 practice session: two humans, separate 「這步怪怪的」', () => {
  it('each human flags their own steps; quota per human; replaced human is no longer a human', () => {
    let t = 10_000;
    const ps = new PracticeSessions(() => t);
    const s = ps.create('PRACTICE-DUO-AAAA0001', 'H', { seat: null, role: null, knight: 'baike', lineup: null, fill: 'baike' }, []);
    s.duo = info();
    ps.record(s.roomId, { round: 1, attempt: 1, kind: 'team_vote', botSeat: 2, botRole: 'loyal', botTeam: 'good', action: '贊成', detail: {}, reason: '理由理由', source: 'agent' });
    ps.markEnded(s.roomId);
    expect(practiceHumans(s)).toEqual(['H', 'G']);
    expect(ps.checkFlag(s.roomId, 1, 'X').ok).toBe(false);
    expect(ps.checkFlag(s.roomId, 1, 'G').ok).toBe(true);
    ps.commitFlag(s.roomId, 1, 'G');
    expect(flaggedFor(s, 'G')).toEqual([1]);
    expect(flaggedFor(s, 'H')).toEqual([]);
    t += 5000;
    expect(ps.checkFlag(s.roomId, 1, 'G')).toEqual({ ok: false, error: '這一步已經回報過了' });
    expect(ps.checkFlag(s.roomId, 1, 'H').ok).toBe(true);
    expect(ps.flagsLeft(s.roomId, 'G')).toBe(ps.flagsLeft(s.roomId, 'H') - 1);
    ps.releaseFlag(s.roomId, 1, 'G');
    expect(flaggedFor(s, 'G')).toEqual([]);
    s.duo.replaced.push('G');
    expect(isPracticeHuman(s, 'G')).toBe(false);
    expect(isPracticeHuman(s, 'H')).toBe(true);
    // 伺服器更新後讀回來：雙人瓦的欄位也接回來
    const copy = new PracticeSessions(() => t);
    copy.restore({ ...s, flaggedEntryIds: new Set(s.flaggedEntryIds) });
    expect(copy.get(s.roomId)?.duo?.replaced).toEqual(['G']);
  });
});
