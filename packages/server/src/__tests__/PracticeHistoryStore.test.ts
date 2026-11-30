/**
 * 「我的練習局」的存放（practice/PracticeHistoryStore.ts）：一局一列、加密、只有這局的玩家（同帳號或讀取碼）讀得到、
 * 每位玩家最近 50 局／30 天，超過的整列刪掉。
 */
import { describe, expect, it } from 'vitest';
import type { Room } from '@avalon/shared';
import {
  PRACTICE_HISTORY_TAB,
  PracticeHistoryStore,
  buildPracticeGameRecord,
  createPracticeHistoryStore,
  derivePracticeHistoryKey,
  hashPracticeHistoryToken,
  newPracticeHistoryToken,
  summarizeRecord,
  type PracticeGameRecord,
} from '../practice/PracticeHistoryStore';
import { FakeHistorySheets } from './fixtures/fakeHistorySheets';

const KEY = derivePracticeHistoryKey('test-jwt-secret');
const T0 = Date.UTC(2026, 10, 30, 4, 0);

function record(gameId: string, endedAt: number, extra: Partial<PracticeGameRecord> = {}): PracticeGameRecord {
  return {
    v: 1,
    gameId,
    startedAt: endedAt - 20 * 60 * 1000,
    endedAt,
    winner: 'evil',
    endReason: 'merlin_assassinated',
    humanSeat: 3,
    seats: Array.from({ length: 10 }, (_, i) => ({
      seat: i + 1,
      playerId: `s${i + 1}`,
      name: i === 2 ? '' : `AI騎士_百科_0${i}`,
      role: i === 2 ? 'merlin' : 'loyal',
      team: i === 2 ? 'good' : 'good',
      isBot: i !== 2,
      ...(i !== 2 ? { knightId: 'baike', knightName: 'AI騎士_百科' } : {}),
    })),
    voteHistory: [{ round: 1, attempt: 1, leader: 's1', team: ['s1', 's3', 's5'], approved: true, votes: { s1: true, s3: false } }],
    questHistory: [{ round: 1, team: ['s1', 's3', 's5'], result: 'fail', failCount: 1 }],
    ladyOfTheLakeHistory: [],
    entries: [{
      id: 1, at: endedAt - 1000, round: 1, attempt: 1, kind: 'team_vote', botSeat: 1, botRole: 'loyal', botTeam: 'good',
      action: '贊成', detail: { vote: true }, reason: '第一局通常放行', source: 'agent',
    }],
    flaggedEntryIds: [],
    exploit: null,
    decisionsWritten: false,
    ...extra,
  };
}

function newStore(now = (): number => T0, opts: { maxPerPlayer?: number } = {}): { sheets: FakeHistorySheets; store: PracticeHistoryStore } {
  const sheets = new FakeHistorySheets();
  return { sheets, store: new PracticeHistoryStore(sheets, KEY, { now, ...opts }) };
}

describe('PracticeHistoryStore', () => {
  it('saves a game in one encrypted row and reads it back for the owner or the link holder only', async () => {
    const { sheets, store } = newStore();
    const token = newPracticeHistoryToken();
    const owner = store.ownerKeyOf('uid-alice');
    expect(await store.save({ record: record('PRACTICE-AAAA000001', T0), ownerKey: owner, tokenHash: hashPracticeHistoryToken(token) })).toBe(true);

    expect(sheets.tabs.map((t) => t.title)).toEqual([PRACTICE_HISTORY_TAB]);
    expect(sheets.dataRows()).toBe(1);
    const text = sheets.allText();
    // 試算表裡看不到帳號 id、讀取碼、角色或理由。
    for (const plain of ['uid-alice', token, 'merlin', '第一局通常放行', 'AI騎士_百科']) expect(text).not.toContain(plain);

    // 換一個 store（重開機）照樣讀得到。
    const again = new PracticeHistoryStore(sheets, KEY, { now: () => T0 });
    const got = await again.get('PRACTICE-AAAA000001');
    expect(got?.record.entries[0].reason).toBe('第一局通常放行');
    expect(again.canAccess(got!, 'uid-alice', undefined)).toBe(true);
    expect(again.canAccess(got!, 'uid-bob', undefined)).toBe(false);
    expect(again.canAccess(got!, 'uid-bob', token)).toBe(true);
    expect(again.canAccess(got!, 'uid-bob', `${token}x`)).toBe(false);
    expect(again.canAccess(got!, null, 'short')).toBe(false);

    // 金鑰不同（JWT_SECRET 換了）→ 當成沒有。
    const other = new PracticeHistoryStore(sheets, derivePracticeHistoryKey('another-secret'), { now: () => T0 });
    expect(await other.get('PRACTICE-AAAA000001')).toBeNull();
  });

  it('lists the owner\'s games (newest first) plus games whose link the browser remembers', async () => {
    const { store } = newStore();
    const alice = store.ownerKeyOf('alice');
    const bob = store.ownerKeyOf('bob');
    const tb = newPracticeHistoryToken();
    await store.save({ record: record('PRACTICE-A1', T0 - 3000), ownerKey: alice, tokenHash: hashPracticeHistoryToken('a1-token-xxxxxxxxxx') });
    await store.save({ record: record('PRACTICE-A2', T0 - 1000), ownerKey: alice, tokenHash: hashPracticeHistoryToken('a2-token-xxxxxxxxxx') });
    await store.save({ record: record('PRACTICE-B1', T0 - 2000), ownerKey: bob, tokenHash: hashPracticeHistoryToken(tb) });

    expect((await store.list(alice)).map((g) => g.gameId)).toEqual(['PRACTICE-A2', 'PRACTICE-A1']);
    expect((await store.list(alice, [{ gameId: 'PRACTICE-B1', key: tb }])).map((g) => g.gameId)).toEqual(['PRACTICE-A2', 'PRACTICE-B1', 'PRACTICE-A1']);
    expect((await store.list(alice, [{ gameId: 'PRACTICE-B1', key: 'wrong-token-xxxxxxxx' }])).map((g) => g.gameId)).toEqual(['PRACTICE-A2', 'PRACTICE-A1']);
    const s = (await store.list(bob))[0];
    expect(s).toMatchObject({ gameId: 'PRACTICE-B1', humanSeat: 3, humanRole: 'merlin', winner: 'evil', knights: ['AI騎士_百科'], decisionCount: 1, flaggedCount: 0 });
  });

  it('updates a game in place (flags, feedback) and keeps the row', async () => {
    const { sheets, store } = newStore();
    const owner = store.ownerKeyOf('alice');
    await store.save({ record: record('PRACTICE-U1', T0), ownerKey: owner, tokenHash: 'x' });
    await store.save({ record: record('PRACTICE-U2', T0 + 1), ownerKey: owner, tokenHash: 'y' });
    expect(await store.update('PRACTICE-U1', (r) => { r.flaggedEntryIds.push(1); })).toBe(true);
    expect(await store.update('PRACTICE-NOPE', () => undefined)).toBe(false);
    expect(sheets.dataRows()).toBe(2);
    const fresh = new PracticeHistoryStore(sheets, KEY, { now: () => T0 });
    expect((await fresh.get('PRACTICE-U1'))?.record.flaggedEntryIds).toEqual([1]);
    expect((await fresh.get('PRACTICE-U2'))?.record.flaggedEntryIds).toEqual([]);
    expect((await fresh.list(owner)).find((g) => g.gameId === 'PRACTICE-U1')?.flaggedCount).toBe(1);
  });

  it('keeps each player\'s newest games and nothing older than 30 days (rows deleted)', async () => {
    let now = T0;
    const { sheets, store } = newStore(() => now, { maxPerPlayer: 3 });
    const alice = store.ownerKeyOf('alice');
    const bob = store.ownerKeyOf('bob');
    await store.save({ record: record('PRACTICE-OLD', T0 - 31 * 24 * 3600 * 1000), ownerKey: bob, tokenHash: 'b' });
    for (let i = 1; i <= 5; i++) await store.save({ record: record(`PRACTICE-A${i}`, T0 + i), ownerKey: alice, tokenHash: `a${i}` });
    await store.save({ record: record('PRACTICE-B2', T0), ownerKey: bob, tokenHash: 'b2' });
    expect(sheets.dataRows()).toBe(4); // A3..A5 + B2
    expect((await store.list(alice)).map((g) => g.gameId)).toEqual(['PRACTICE-A5', 'PRACTICE-A4', 'PRACTICE-A3']);
    expect(await store.get('PRACTICE-A1')).toBeNull();
    expect(await store.get('PRACTICE-OLD')).toBeNull();
    expect((await store.get('PRACTICE-A4'))?.record.gameId).toBe('PRACTICE-A4');
    // 時間過了 30 天：列表看不到；下一次寫入時刪掉。
    now = T0 + 31 * 24 * 3600 * 1000;
    expect(await store.list(alice)).toEqual([]);
    await store.save({ record: record('PRACTICE-NEW', now), ownerKey: bob, tokenHash: 'n' });
    expect(sheets.dataRows()).toBe(1);
  });

  it('builds a record from the room: seat keys instead of account ids, the human name not stored', () => {
    const ids = ['bot-1', 'bot-2', 'human-uid', ...Array.from({ length: 7 }, (_, i) => `bot-${i + 3}`)];
    const players = Object.fromEntries(ids.map((id, i) => [id, {
      id, name: id === 'human-uid' ? '我的暱稱' : `AI騎士_百科_0${i}`, isBot: id !== 'human-uid', role: i === 2 ? 'assassin' : 'loyal', team: i === 2 ? 'evil' : 'good',
    }]));
    const room = {
      players,
      evilWins: false,
      endReason: 'assassination_failed',
      assassinTargetId: 'bot-2',
      voteHistory: [{ round: 1, attempt: 1, leader: 'bot-1', team: ['bot-1', 'human-uid'], approved: true, votes: { 'bot-1': true, 'human-uid': true } }],
      questHistory: [{ round: 1, team: ['bot-1', 'human-uid'], result: 'success', failCount: 0 }],
      ladyOfTheLakeHistory: [{ round: 2, holderId: 'human-uid', targetId: 'bot-1', result: 'good' }],
    } as unknown as Room;
    const rec = buildPracticeGameRecord({
      room,
      session: {
        roomId: 'PRACTICE-R1', ownerId: 'human-uid', createdAt: T0 - 1000, endedAt: T0, entries: [], flaggedEntryIds: new Set([4]),
        exploit: null, exploitDecisionsWritten: false,
      },
      seats: ids.map((id, i) => ({ seat: i + 1, playerId: id, name: players[id].name, role: players[id].role as 'loyal', team: players[id].team as 'good', isBot: players[id].isBot })),
    });
    expect(rec.humanSeat).toBe(3);
    expect(rec.winner).toBe('good');
    expect(rec.assassinTargetSeat).toBe(2);
    expect(rec.voteHistory[0]).toMatchObject({ leader: 's1', team: ['s1', 's3'], votes: { s1: true, s3: true } });
    expect(rec.questHistory[0].team).toEqual(['s1', 's3']);
    expect(rec.ladyOfTheLakeHistory[0]).toMatchObject({ holderId: 's3', targetId: 's1' });
    expect(rec.flaggedEntryIds).toEqual([4]);
    const json = JSON.stringify(rec);
    expect(json).not.toContain('human-uid');
    expect(json).not.toContain('我的暱稱');
    expect(summarizeRecord(rec).humanRole).toBe('assassin');
  });

  it('is off without credentials, a secret, or with PRACTICE_HISTORY_SHEET_ID=off', () => {
    expect(createPracticeHistoryStore({ JWT_SECRET: 'x' } as NodeJS.ProcessEnv).status).toBe('no-credentials');
    expect(createPracticeHistoryStore({ GOOGLE_SERVICE_ACCOUNT_JSON: '{}' } as NodeJS.ProcessEnv).status).toBe('no-secret');
    expect(createPracticeHistoryStore({ PRACTICE_HISTORY_SHEET_ID: 'off', JWT_SECRET: 'x' } as NodeJS.ProcessEnv).status).toBe('disabled');
  });
});
