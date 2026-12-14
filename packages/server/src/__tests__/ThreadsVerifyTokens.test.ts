import { describe, expect, it } from 'vitest';
import { verifyTokens, type IgTokenApi, type ThreadsTokenApi } from '../bots/threads/publish/verifyTokens';
import { REQUIRED_SCOPES } from '../bots/threads/publish/threadsApi';

const NOW = Date.UTC(2026, 11, 14, 0, 0, 0);
const day = 86_400;

function threads(over: Partial<{ info: Awaited<ReturnType<ThreadsTokenApi['tokenInfo']>>; me: () => Promise<{ id: string; username?: string }> }> = {}): ThreadsTokenApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    tokenInfo: async () => { calls.push('tokenInfo'); return over.info !== undefined ? over.info : { valid: true, scopes: [...REQUIRED_SCOPES], expiresAt: NOW / 1000 + 45 * day + 100 }; },
    me: async () => { calls.push('me'); return over.me ? over.me() : { id: '111', username: 'avalon' }; },
  };
}

function ig(problem: string | null = null): IgTokenApi & { calls: string[] } {
  const calls: string[] = [];
  return { calls, publishingProblem: async () => { calls.push('publishingProblem'); return problem; } };
}

describe('verifyTokens（只讀的權杖檢查，不發文、不續期）', () => {
  it('both tokens valid: ok, reports days left for Threads, never prints ids, usernames or tokens', async () => {
    const t = threads();
    const i = ig();
    const r = await verifyTokens({ threads: t, ig: i, igSet: true, threadsUserId: '111', now: NOW });
    expect(r.ok).toBe(true);
    expect(r.lines.join('\n')).toContain('還有 45 天到期');
    expect(r.lines.join('\n')).not.toMatch(/111|avalon/);
    expect(t.calls).toEqual(['tokenInfo', 'me']);
    expect(i.calls).toEqual(['publishingProblem']);
    expect(r.threads).toEqual({ ok: true, daysLeft: 45 });
    expect(r.ig).toEqual({ ok: true, set: true });
  });

  it('Threads token missing, invalid, short of scopes, unreadable or for another account: fails', async () => {
    expect((await verifyTokens({ threads: null, ig: ig(), igSet: true, now: NOW })).ok).toBe(false);
    for (const info of [null, { valid: false, scopes: [...REQUIRED_SCOPES], expiresAt: 0 }, { valid: true, scopes: ['threads_basic'], expiresAt: 0 }, { valid: true, scopes: [], expiresAt: 0 }]) {
      const r = await verifyTokens({ threads: threads({ info }), ig: ig(), igSet: true, now: NOW });
      expect(r.ok, JSON.stringify(info)).toBe(false);
      expect(r.threads.ok).toBe(false);
    }
    const other = await verifyTokens({ threads: threads(), ig: ig(), igSet: true, threadsUserId: '999', now: NOW });
    expect(other.ok).toBe(false);
    expect(other.lines.join('\n')).not.toContain('999');
    const throws = await verifyTokens({ threads: threads({ me: async () => { throw new Error('GET /me → HTTP 190: access_token=***'); } }), ig: ig(), igSet: true, now: NOW });
    expect(throws.ok).toBe(false);
  });

  it('never echoes a token even if an error message carries it raw', async () => {
    const tok = 'THAAsecretTOKEN123';
    const igTok = 'IGQsecretTOKEN456';
    const r = await verifyTokens({
      threads: threads({ me: async () => { throw new Error(`GET https://graph.threads.net/v1.0/me?access_token=${tok} failed (${tok})`); } }),
      ig: null,
      igSet: true,
      igError: `bad ${igTok}`,
      secrets: [tok, igTok, ''],
      now: NOW,
    });
    expect(r.ok).toBe(false);
    const out = r.lines.join('\n');
    expect(out).not.toContain(tok);
    expect(out).not.toContain(igTok);
    expect(out).toContain('（說明不印）');
  });

  it('Threads expiry unknown is still ok (says so)', async () => {
    const r = await verifyTokens({ threads: threads({ info: { valid: true, scopes: [...REQUIRED_SCOPES], expiresAt: 0 } }), ig: ig(), igSet: true, now: NOW });
    expect(r.ok).toBe(true);
    expect(r.threads.daysLeft).toBeNull();
    expect(r.lines.join('\n')).toContain('查不到到期日');
  });

  it('an expired-by-date Threads token fails even if debug_token says valid', async () => {
    const r = await verifyTokens({ threads: threads({ info: { valid: true, scopes: [...REQUIRED_SCOPES], expiresAt: NOW / 1000 - 10 } }), ig: ig(), igSet: true, now: NOW });
    expect(r.ok).toBe(false);
  });

  it('IG: a publishing problem or an account that cannot be resolved fails; no IG token is only a note', async () => {
    expect((await verifyTokens({ threads: threads(), ig: ig('IG 今天的發文額度用完了'), igSet: true, now: NOW })).ok).toBe(false);
    const unresolved = await verifyTokens({ threads: threads(), ig: null, igSet: true, igError: '查不到 IG 帳號 id', now: NOW });
    expect(unresolved.ok).toBe(false);
    expect(unresolved.ig).toEqual({ ok: false, set: true });
    const none = await verifyTokens({ threads: threads(), ig: null, igSet: false, now: NOW });
    expect(none.ok).toBe(true);
    expect(none.ig).toEqual({ ok: true, set: false });
    expect(none.lines.join('\n')).toContain('沒有 INSTAGRAM_ACCESS_TOKEN');
  });
});
