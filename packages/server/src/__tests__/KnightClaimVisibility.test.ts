import express from 'express';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createKnightsRouter } from '../routes/knights';
import {
  MemoryPlayerKnightsBackend,
  PlayerKnightsStore,
  type PlayerKnightsBackend,
  type PlayerKnightsState,
} from '../services/playerKnightsStore';
import {
  formatKnightClaimAlert,
  KnightClaimDiscordAlert,
  type KnightClaimAlert,
} from '../services/knightClaimAlert';
import type { AccountRecord } from '../services/githubAuthAccounts';
import { buildBotStatus } from '../bots';

// 騎士認領：留給站長的才提醒、存不進去時回 503。資料都是編的。
const SECRET = 'test-knight-claim-visibility';

function token(sub: string, displayName: string): string {
  return sign({ sub, displayName, provider: 'email' }, SECRET, { expiresIn: '1h' });
}

function account(userId: string): AccountRecord {
  const email = `${userId}@example.test`;
  return { userId, accountName: userId, primaryEmail: email, emails: [email], emailsVerified: [email], displayName: userId, photoUrl: null };
}

/** 存檔永遠失敗的後端（GitHub 寫不進去）。 */
class FailingBackend implements PlayerKnightsBackend {
  readonly name = 'failing';
  saves = 0;
  async load(): Promise<{ state: PlayerKnightsState; version: string | null } | null> {
    return null;
  }
  async save(): Promise<{ ok: false; conflict: boolean }> {
    this.saves += 1;
    return { ok: false, conflict: false };
  }
}

function app(store: PlayerKnightsStore, claimAlert: KnightClaimAlert, claimLogger = { error: vi.fn() }) {
  const a = express();
  a.use(express.json());
  a.use('/api/knights', createKnightsRouter({
    store,
    claimAlert,
    claimLogger,
    disableRateLimit: true,
    listKnights: () => [],
    auth: { jwtSecret: SECRET, findAccountByUserId: async (uid) => account(uid) },
  }));
  return { a, claimLogger };
}

const quietLogger = { warn: (): void => undefined };
/** 逐筆核准模式（KNIGHT_CLAIMS_AUTO_APPROVE=off）：每筆都留給站長。 */
const manual = { autoApprove: false };
const auto = { autoApprove: true };

describe('POST /api/knights/claim persistence', () => {
  it('returns 503 (not 201) when the claim cannot be saved, logs one error line without the player id, and lets the player retry', async () => {
    const backend = new FailingBackend();
    const store = new PlayerKnightsStore(backend, quietLogger, manual);
    const alert = { notify: vi.fn<(pending: number) => Promise<'sent'>>(async () => 'sent') };
    const { a, claimLogger } = app(store, alert);
    const t = token('uid-p1', 'P1');

    const res = await request(a).post('/api/knights/claim').set('Authorization', `Bearer ${t}`).send({ playerId: 'ZZTEST' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('persist_failed');
    expect(alert.notify).not.toHaveBeenCalled();
    expect(claimLogger.error).toHaveBeenCalledTimes(1);
    const line = claimLogger.error.mock.calls[0][0] as string;
    expect(line).toMatch(/error/i);
    expect(line).not.toContain('ZZTEST');
    expect(line).not.toContain('uid-p1');
    // 沒存到的那筆不留在記憶體：不會算成待審，重送也不會撞到「已有待審核」。
    expect(store.pendingClaimCount()).toBe(0);
    const again = await request(a).post('/api/knights/claim').set('Authorization', `Bearer ${t}`).send({ playerId: 'ZZTEST' });
    expect(again.status).toBe(503);
    expect(again.body.code).toBe('persist_failed');
  });

  it('auto-approve: a claim that failed to save is fully undone (no knight bound), so the retry is not already_owned', async () => {
    let fail = true;
    const store = new PlayerKnightsStore({
      name: 'flaky-save',
      load: async () => null,
      save: async () => (fail ? { ok: false, conflict: false } : { ok: true, version: '1' }),
    }, quietLogger, auto);
    const alert = { notify: vi.fn<(pending: number) => Promise<'sent'>>(async () => 'sent') };
    const { a } = app(store, alert);
    const t = token('uid-q', 'Q');
    const res = await request(a).post('/api/knights/claim').set('Authorization', `Bearer ${t}`).send({ playerId: 'QQQ' });
    expect(res.status).toBe(503);
    expect(store.getApprovedKnightByUid('uid-q')).toBeNull();
    expect(store.getKnightByPlayerId('QQQ')).toBeNull();
    fail = false;
    const again = await request(a).post('/api/knights/claim').set('Authorization', `Bearer ${t}`).send({ playerId: 'QQQ' });
    expect(again.status).toBe(201);
    expect(again.body.claim.status).toBe('approved');
    expect(alert.notify).not.toHaveBeenCalled();
  });

  it('auto-approve: only a claim left pending for the admin (contested) tells the admin channel', async () => {
    const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger, auto);
    const alert = { notify: vi.fn<(pending: number) => Promise<'sent'>>(async () => 'sent') };
    const { a } = app(store, alert);
    const r1 = await request(a).post('/api/knights/claim').set('Authorization', `Bearer ${token('uid-a', 'A')}`).send({ playerId: 'AAA' });
    expect(r1.status).toBe(201);
    expect(r1.body.claim.status).toBe('approved');
    expect(alert.notify).not.toHaveBeenCalled();
    // 已有擁有者的 ID → 409，也不提醒。
    const taken = await request(a).post('/api/knights/claim').set('Authorization', `Bearer ${token('uid-b', 'B')}`).send({ playerId: 'AAA' });
    expect(taken.status).toBe(409);
    expect(alert.notify).not.toHaveBeenCalled();
    expect(store.pendingClaimCount()).toBe(0);
    // 站長撤銷後同一個帳號再認領 → 留給站長 → 提醒一次。
    const revoked = await store.revokeClaim({ claimId: r1.body.claim.id, adminEmail: 'admin@example.test' });
    expect(revoked.ok).toBe(true);
    const again = await request(a).post('/api/knights/claim').set('Authorization', `Bearer ${token('uid-a', 'A')}`).send({ playerId: 'AAA' });
    expect(again.status).toBe(201);
    expect(again.body.claim.status).toBe('pending');
    expect(alert.notify.mock.calls.map((c) => c[0])).toEqual([1]);
  });

  it('auto-approve: a knight bound by a claim still being saved is not usable yet (no adjust that a failed save would drop)', async () => {
    let release: (v: { ok: false; conflict: false }) => void = () => undefined;
    const store = new PlayerKnightsStore({
      name: 'slow-failing',
      load: async () => null,
      save: () => new Promise((r) => { release = r; }),
    }, quietLogger, auto);
    await store.ready();
    const p = store.submitClaim({ uid: 'u-s', displayName: 'S', playerId: 'SSS', knightId: null });
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getApprovedKnightByUid('u-s')).toBeNull();
    expect(store.getKnightByPlayerId('SSS')).toBeNull();
    expect(store.getPublicPayload(new Set()).knights).toEqual([]);
    // 同一個帳號送出中：同一個 ID（另一個分頁）或第二個 ID 都先擋，不說「已經綁好」。
    for (const id of ['SSS', 'SST']) {
      const again = await store.submitClaim({ uid: 'u-s', displayName: 'S', playerId: id, knightId: null });
      expect(again.ok ? 'ok' : again.code).toBe('claim_in_flight');
    }
    release({ ok: false, conflict: false });
    const r = await p;
    expect(r.ok).toBe(false);
    expect(store.getState().knights).toEqual({});
  });

  // #557：以前別的帳號這時拿到 already_claimed（網頁叫他去回報），但送出中的那筆存不進去會被收回，ID 其實是空的。
  it('auto-approve: another account claiming the same ID while the first claim is still being saved gets a retryable claim_in_flight', async () => {
    const saves: Array<(v: { ok: true; version: string } | { ok: false; conflict: boolean }) => void> = [];
    const store = new PlayerKnightsStore({
      name: 'slow',
      load: async () => null,
      save: () => new Promise((r) => { saves.push(r); }),
    }, quietLogger, auto);
    const { a } = app(store, { notify: vi.fn<(pending: number) => Promise<'sent'>>(async () => 'sent') });
    const claim = (uid: string, playerId: string) => store.submitClaim({ uid, displayName: uid, playerId, knightId: null });
    const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
    await store.ready();

    const first = claim('u-a', 'TTT');
    await tick();
    // 大小寫不同也是同一個 ID；經過路由是 409、帶可重試的代碼。
    const waiting = await claim('u-b', 'ttt');
    expect(waiting.ok ? 'ok' : waiting.code).toBe('claim_in_flight');
    const viaRoute = await request(a).post('/api/knights/claim').set('Authorization', `Bearer ${token('u-b', 'B')}`).send({ playerId: 'TTT' });
    expect(viaRoute.status).toBe(409);
    expect(viaRoute.body.code).toBe('claim_in_flight');
    expect(viaRoute.body.error).not.toContain('已被其他帳號認領');
    // 被擋下的這兩次都沒有開始存檔。
    expect(saves).toHaveLength(1);

    // 第一筆存不進去被收回：ID 是空的，第二個帳號再送就綁上。
    saves.shift()!({ ok: false, conflict: false });
    expect((await first).ok).toBe(false);
    const retry = claim('u-b', 'TTT');
    await tick();
    saves.shift()!({ ok: true, version: '1' });
    const bound = await retry;
    expect(bound.ok && bound.data.status).toBe('approved');
    expect(store.getKnightByPlayerId('TTT')?.ownerUid).toBe('u-b');
    // 存好之後別的帳號再送，才是「已被其他帳號認領」。
    const late = await claim('u-c', 'TTT');
    expect(late.ok ? 'ok' : late.code).toBe('already_claimed');
    expect(saves).toHaveLength(0);
  });

  it('auto-approve: while re-claiming a revoked knight is being saved, the public list and live overlay still treat it as unbound', async () => {
    const mem = new MemoryPlayerKnightsBackend();
    let hold: Promise<void> | null = null;
    const store = new PlayerKnightsStore({
      name: 'held',
      load: () => mem.load(),
      save: async (state, version) => {
        const snap = mem.save(state, version);
        if (hold) await hold;
        return snap;
      },
    }, quietLogger, auto);
    const c1 = await store.submitClaim({ uid: 'u-1', displayName: 'U1', playerId: 'RRR', knightId: 'k-rrr' });
    expect(c1.ok && c1.data.status).toBe('approved');
    if (c1.ok) expect((await store.revokeClaim({ claimId: c1.data.id, adminEmail: 'admin@example.test' })).ok).toBe(true);
    expect(store.liveOverlayFor('k-rrr', 'AI騎士_RRR')).toEqual({ practice: null });
    const before = store.getPublicPayload(new Set());
    let release: () => void = () => undefined;
    hold = new Promise((r) => { release = r; });
    const p = store.submitClaim({ uid: 'u-2', displayName: 'U2', playerId: 'RRR', knightId: 'k-rrr' });
    await new Promise((r) => setTimeout(r, 0));
    expect(Object.values(store.getState().knights).find((k) => k.playerId === 'RRR')?.ownerUid).toBe('u-2'); // 已經綁上、還在存
    expect(store.liveOverlayFor('k-rrr', 'AI騎士_RRR')).toEqual({ practice: null });
    expect({ ...store.getPublicPayload(new Set()), updatedAt: before.updatedAt }).toEqual(before);
    release();
    const r = await p;
    expect(r.ok && r.data.status).toBe('approved');
    expect(store.getKnightByPlayerId('RRR')?.ownerUid).toBe('u-2');
  });

  it('manual mode: a saved claim answers 201 and tells the admin channel the pending count', async () => {
    const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger, manual);
    const alert = { notify: vi.fn<(pending: number) => Promise<'sent'>>(async () => 'sent') };
    const { a, claimLogger } = app(store, alert);

    const r1 = await request(a).post('/api/knights/claim').set('Authorization', `Bearer ${token('uid-a', 'A')}`).send({ playerId: 'AAA' });
    expect(r1.status).toBe(201);
    const r2 = await request(a).post('/api/knights/claim').set('Authorization', `Bearer ${token('uid-b', 'B')}`).send({ playerId: 'BBB' });
    expect(r2.status).toBe(201);
    expect(alert.notify.mock.calls.map((c) => c[0])).toEqual([1, 2]);
    expect(store.pendingClaimCount()).toBe(2);
    expect(claimLogger.error).not.toHaveBeenCalled();
  });

  it('pendingClaimCount is null before the store is read and counts only pending claims', async () => {
    const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger, manual);
    expect(store.pendingClaimCount()).toBeNull();
    await store.ready();
    expect(store.pendingClaimCount()).toBe(0);
    const c = await store.submitClaim({ uid: 'u1', displayName: 'U1', playerId: 'PPP', knightId: null });
    expect(c.ok).toBe(true);
    expect(store.pendingClaimCount()).toBe(1);
    if (c.ok) await store.reviewClaim({ claimId: c.data.id, decision: 'rejected', adminEmail: 'admin@example.test' });
    expect(store.pendingClaimCount()).toBe(0);
  });
});

describe('store write queue', () => {
  it('a claim saved by an earlier successful write is not reported as failed by a later failing write', async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    let p4: ReturnType<PlayerKnightsStore['submitClaim']> | null = null;
    const backend: PlayerKnightsBackend = {
      name: 'scripted',
      load: async () => null,
      save: async () => {
        calls += 1;
        if (calls === 1) await gate; // 第一輪卡住，讓 QA2、QA3 排隊
        if (calls === 2) {
          // 第二輪（帶走 QA2＋QA3）存檔途中又來一筆，QA3 那一輪就有東西要存——而且那輪會失敗。
          p4 = store.submitClaim({ uid: 'u4', displayName: 'U4', playerId: 'QA4', knightId: null });
          await new Promise((r) => setTimeout(r, 0));
        }
        return calls === 3 ? { ok: false, conflict: false } : { ok: true, version: String(calls) };
      },
    };
    const store = new PlayerKnightsStore(backend, quietLogger, manual);
    await store.ready();
    const p1 = store.submitClaim({ uid: 'u1', displayName: 'U1', playerId: 'QA1', knightId: null });
    await new Promise((r) => setTimeout(r, 0));
    const p2 = store.submitClaim({ uid: 'u2', displayName: 'U2', playerId: 'QA2', knightId: null });
    const p3 = store.submitClaim({ uid: 'u3', displayName: 'U3', playerId: 'QA3', knightId: null });
    await new Promise((r) => setTimeout(r, 0));
    expect(store.pendingClaimCount()).toBe(0); // 還沒確定存到的不算
    release();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect([r1.ok, r2.ok, r3.ok]).toEqual([true, true, true]);
    expect(p4).not.toBeNull();
    const r4 = await p4!;
    // QA3 那一輪（第 3 次）失敗了，但 QA3 已在第 2 次存進去；QA4 由自己的那一輪（第 4 次）存好。
    expect(r4.ok).toBe(true);
    expect(calls).toBe(4);
    expect(store.pendingClaimCount()).toBe(4);
  });

  it('pendingClaimCount stays null while the store could not be read', async () => {
    const store = new PlayerKnightsStore({
      name: 'offline',
      load: async () => { throw new Error('offline'); },
      save: async () => ({ ok: true, version: '1' }),
    }, quietLogger, manual);
    await store.ready();
    expect(store.pendingClaimCount()).toBeNull();
  });

  it('a failed claim is taken out before the next queued save takes its snapshot', async () => {
    const snapshots: string[][] = [];
    let calls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const store = new PlayerKnightsStore({
      name: 'scripted',
      load: async () => null,
      save: async (state) => {
        calls += 1;
        snapshots.push(Object.values(state.claims).map((c) => c.playerId).sort());
        if (calls === 1) {
          await gate;
          return { ok: false, conflict: false };
        }
        return { ok: true, version: String(calls) };
      },
    }, quietLogger, manual);
    await store.ready();
    const pa = store.submitClaim({ uid: 'ua', displayName: 'A', playerId: 'RBA', knightId: null });
    await new Promise((r) => setTimeout(r, 0));
    const pb = store.submitClaim({ uid: 'ub', displayName: 'B', playerId: 'RBB', knightId: null });
    await new Promise((r) => setTimeout(r, 0));
    release();
    const [ra, rb] = await Promise.all([pa, pb]);
    expect(ra.ok).toBe(false);
    expect(rb.ok).toBe(true);
    // 第 2 輪（B 的）存檔裡沒有 A：回 503 的那筆不會被別人的存檔偷偷寫進去。
    expect(snapshots[1]).toEqual(['RBB']);
    expect(store.getClaimsByUid('ua')).toEqual([]);
  });
});

describe('knight claim Discord alert', () => {
  it('posts only the count, never pings, and is rate-limited', async () => {
    let now = 1_000_000;
    const send = vi.fn(async () => true);
    const alert = new KnightClaimDiscordAlert({
      sender: () => ({ send }),
      channelId: () => 'admin-channel',
      enabled: () => true,
      minIntervalMs: 600_000,
      now: () => now,
      logger: { warn: () => undefined, error: () => undefined },
    });
    expect(await alert.notify(1)).toBe('sent');
    expect(send).toHaveBeenCalledWith('admin-channel', { content: formatKnightClaimAlert(1), allowedMentions: { parse: [] } });
    expect(formatKnightClaimAlert(1)).toMatch(/^【騎士認領】1 筆待審/);
    now += 60_000;
    expect(await alert.notify(2)).toBe('throttled');
    now += 600_000;
    expect(await alert.notify(3)).toBe('sent');
    expect(send).toHaveBeenCalledTimes(2);
    expect(alert.snapshot()).toEqual({ enabled: true, sent: 2, skipped: 0, failed: 0, throttled: 1 });
  });

  it('a failed post does not use up the interval; no channel or sender → skipped; off → disabled', async () => {
    const send = vi.fn(async () => false);
    const alert = new KnightClaimDiscordAlert({
      sender: () => ({ send }),
      channelId: () => 'admin-channel',
      enabled: () => true,
      now: () => 5,
      logger: { warn: () => undefined, error: () => undefined },
    });
    expect(await alert.notify(1)).toBe('failed');
    send.mockResolvedValueOnce(true);
    expect(await alert.notify(1)).toBe('sent');

    const noChannel = new KnightClaimDiscordAlert({ sender: () => ({ send }), channelId: () => '', enabled: () => true, logger: { warn: () => undefined, error: () => undefined } });
    expect(await noChannel.notify(1)).toBe('skipped');
    const off = new KnightClaimDiscordAlert({ sender: () => ({ send }), channelId: () => 'x', enabled: () => false });
    expect(await off.notify(1)).toBe('disabled');
  });
});

describe('/api/bots/status', () => {
  it('carries the pending claim count (a number or null, never claim data) and the alert counters', async () => {
    const first = buildBotStatus();
    expect(first.pendingKnightClaims === null || typeof first.pendingKnightClaims === 'number').toBe(true);
    expect(first.feedback.knightClaimAlerts).toEqual(expect.objectContaining({ sent: expect.any(Number), throttled: expect.any(Number) }));
    // 第一次讀會開始讀騎士庫；讀完以後是數字。
    await new Promise((r) => setTimeout(r, 0));
    expect(typeof buildBotStatus().pendingKnightClaims).toBe('number');
  });
});
