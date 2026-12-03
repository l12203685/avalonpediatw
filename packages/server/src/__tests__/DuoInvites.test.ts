/**
 * 雙人瓦的邀請存檔（站長 2026-12-03 裁定：伺服器重開後邀請照樣能用、24 小時過期、開過局的邀請別人不能再用）。
 */
import { describe, expect, it } from 'vitest';
import { DUO_LIMITS, DUO_USED_INVITE_ERROR, DuoLobby, type DuoMember } from '../practice/duo';
import {
  DUO_INVITE_TAB,
  MemoryDuoInviteStore,
  SheetsDuoInviteStore,
  deriveDuoInviteKey,
  parseStoredInvite,
  toStoredInvite,
} from '../practice/duoInvites';
import { FakeHistorySheets } from './fixtures/fakeHistorySheets';

const member = (uid: string, knightId: string): DuoMember => ({
  uid, name: `玩家名-${uid}`, knightId, claimedKnightId: null, account: true, socketId: `sock-${uid}`,
});
const DAY = DUO_LIMITS.idleTtlMs;

function lobbyWith(clock: { t: number }, code: string): DuoLobby {
  return new DuoLobby(() => clock.t, () => code);
}

describe('雙人瓦邀請：存檔與讀回', () => {
  it('the expiry is 24 hours of no activity', () => {
    expect(DUO_LIMITS.idleTtlMs).toBe(24 * 60 * 60 * 1000);
  });

  it('stored copy has no sockets and no record; parse rejects junk', () => {
    const clock = { t: 1_000 };
    const lobby = lobbyWith(clock, 'ABCDEF');
    const made = lobby.create(member('host-1', 'ka'));
    if (!made.ok) throw new Error('create');
    made.value.record = { games: 3, meWins: 1, themWins: 1, bothWon: 1, bothLost: 0, meSeatWins: 9, themSeatWins: 8 };
    const stored = toStoredInvite(made.value);
    expect(stored.host.socketId).toBeNull();
    expect('record' in stored).toBe(false);
    expect(parseStoredInvite(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
    expect(parseStoredInvite({ ...stored, code: 'bad' })).toBeNull();
    expect(parseStoredInvite({ ...stored, host: { uid: '' } })).toBeNull();
    expect(parseStoredInvite(null)).toBeNull();
  });

  it('sheets: save → a new store (server restarted) reads it back; encrypted; expiry; remove; rows reused', async () => {
    const clock = { t: Date.UTC(2026, 11, 3, 4) };
    const sheets = new FakeHistorySheets();
    const key = deriveDuoInviteKey('test-secret');
    const store = new SheetsDuoInviteStore(sheets, key, () => clock.t);
    const lobby = lobbyWith(clock, 'ABCDEF');
    const made = lobby.create(member('host-1', 'knight_host_甲'));
    if (!made.ok) throw new Error('create');
    await store.save(made.value);
    lobby.join('ABCDEF', member('guest-1', 'knight_guest_乙'));
    await store.save(made.value); // 同一列更新
    expect(sheets.tabs.map((t) => t.title)).toEqual([DUO_INVITE_TAB]);
    expect(sheets.dataRows()).toBe(1);
    const text = sheets.allText();
    // 騎士 id 用含中文的長字串：密文只有 ASCII，短的英文 id（例如 'ka'）會偶爾碰巧出現在密文裡
    for (const secret of ['host-1', 'guest-1', '玩家名', 'ABCDEF', 'knight_host_甲', 'knight_guest_乙']) expect(text).not.toContain(secret);

    // 伺服器重開：新的 store、新的大廳
    clock.t += 60 * 60 * 1000;
    const after = new SheetsDuoInviteStore(sheets, key, () => clock.t);
    const back = await after.load('ABCDEF');
    expect(back).toMatchObject({ code: 'ABCDEF', host: { uid: 'host-1', knightId: 'knight_host_甲', socketId: null }, guest: { uid: 'guest-1', knightId: 'knight_guest_乙' }, startedAt: null });
    const lobby2 = lobbyWith(clock, 'ZZZZZZ');
    const revived = lobby2.restore(back!);
    expect(revived?.host.socketId).toBeNull();
    expect(lobby2.roleOf(revived!, 'guest-1')).toBe('guest');
    expect(await after.load('QQQQQQ')).toBeNull();
    // 金鑰不對（JWT_SECRET 換了）→ 讀不出來
    expect(await new SheetsDuoInviteStore(sheets, deriveDuoInviteKey('other'), () => clock.t).load('ABCDEF')).toBeNull();

    // 收掉 → 那一列清空，下一個邀請重複用
    await after.remove('ABCDEF');
    expect(await after.load('ABCDEF')).toBeNull();
    const l3 = lobbyWith(clock, 'GHJKLM');
    const m3 = l3.create(member('host-2', 'kc'));
    if (!m3.ok) throw new Error('create');
    await after.save(m3.value);
    expect(sheets.dataRows()).toBe(1);
    expect(await after.load('GHJKLM')).toMatchObject({ host: { uid: 'host-2' } });

    // 24 小時沒動 → 過期（讀不回來，列也清掉）
    clock.t += DAY + 1;
    const later = new SheetsDuoInviteStore(sheets, key, () => clock.t);
    expect(await later.load('GHJKLM')).toBeNull();
    expect(sheets.allText()).not.toMatch(/v1\./);
  });

  it('sheets failures do not throw (the invite just stays in memory)', async () => {
    const sheets = new FakeHistorySheets();
    sheets.fail = true;
    const store = new SheetsDuoInviteStore(sheets, deriveDuoInviteKey('x'));
    const lobby = lobbyWith({ t: Date.now() }, 'ABCDEF');
    const made = lobby.create(member('h', 'ka'));
    if (!made.ok) throw new Error('create');
    await expect(store.save(made.value)).resolves.toBeUndefined();
    await expect(store.load('ABCDEF')).resolves.toBeNull();
    await expect(store.remove('ABCDEF')).resolves.toBeUndefined();
  });

  it('memory store: expiry after 24 hours', async () => {
    const clock = { t: 5_000 };
    const store = new MemoryDuoInviteStore(() => clock.t);
    const lobby = lobbyWith(clock, 'ABCDEF');
    const made = lobby.create(member('h', 'ka'));
    if (!made.ok) throw new Error('create');
    await store.save(made.value);
    clock.t += DAY - 1;
    expect(await store.load('ABCDEF')).not.toBeNull();
    clock.t += 2;
    expect(await store.load('ABCDEF')).toBeNull();
  });

  it('restore refuses an expired invite; a started invite is closed to anyone new', () => {
    const clock = { t: 10_000 };
    const lobby = lobbyWith(clock, 'ABCDEF');
    const made = lobby.create(member('h', 'ka'));
    if (!made.ok) throw new Error('create');
    lobby.join('ABCDEF', member('g', 'kb'));
    made.value.startedAt = clock.t;
    const stored = toStoredInvite(made.value);
    // 對方離開 → 別人不能拿這個碼進來；原本兩位還是可以（同一位重新加入）
    lobby.leave(made.value, 'g');
    expect(lobby.join('ABCDEF', member('x', 'kc'))).toEqual({ ok: false, error: DUO_USED_INVITE_ERROR });

    const fresh = lobbyWith(clock, 'ZZZZZZ');
    const back = fresh.restore(stored)!;
    expect(fresh.join('ABCDEF', member('g', 'kb')).ok).toBe(true); // 原本那一位重新連上
    expect(back.startedAt).toBe(10_000);
    const late = lobbyWith({ t: clock.t + DAY + 1 }, 'ZZZZZZ');
    expect(late.restore({ ...stored, lastActivityAt: clock.t })).toBeNull();
  });
});
