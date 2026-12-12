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

// 騎士認領：站長看得到待審、存不進去時回 503。資料都是編的。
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

describe('POST /api/knights/claim persistence', () => {
  it('returns 503 (not 201) when the claim cannot be saved, logs one error line without the player id, and lets the player retry', async () => {
    const backend = new FailingBackend();
    const store = new PlayerKnightsStore(backend, quietLogger);
    const alert = { notify: vi.fn(async () => 'sent' as const) };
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

  it('a saved claim answers 201 and tells the admin channel the pending count', async () => {
    const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger);
    const alert = { notify: vi.fn(async () => 'sent' as const) };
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
    const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger);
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
