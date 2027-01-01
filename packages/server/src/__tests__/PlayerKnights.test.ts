import express from 'express';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getKnight,
  knightTuningOverrides,
  listKnights,
  setLiveKnightAdjustProvider,
} from '../arena/knights';
import { createKnightsRouter } from '../routes/knights';
import {
  buildPublicKnightsPayload,
  GitHubPlayerKnightsBackend,
  MemoryPlayerKnightsBackend,
  PLAYER_KNIGHTS_PATH,
  playerKnightsRepoConfig,
  knightClaimsAutoApprove,
  mergePlayerKnightsStates,
  PlayerKnightsStore,
  practiceBindingOf,
  validatePlayerKnightAdjust,
} from '../services/playerKnightsStore';
import {
  resolveAuthenticatedKnightUser,
  resolveKnightAdminEmail,
} from '../services/knightAdminAuth';
import type { AccountRecord } from '../services/githubAuthAccounts';

const TEST_JWT_SECRET = 'test-player-knights-secret';

function makeToken(payload: { sub: string; displayName: string; provider?: string }): string {
  return sign(
    { sub: payload.sub, displayName: payload.displayName, provider: payload.provider ?? 'email' },
    TEST_JWT_SECRET,
    { expiresIn: '1h' },
  );
}

function makeAccount(userId: string, primaryEmail: string): AccountRecord {
  return {
    userId,
    accountName: userId,
    primaryEmail,
    emails: [primaryEmail],
    emailsVerified: [primaryEmail],
    displayName: userId,
    photoUrl: null,
  };
}

function createTestApp(opts: {
  accounts?: Record<string, AccountRecord | null>;
  store?: PlayerKnightsStore;
} = {}) {
  const store = opts.store ?? new PlayerKnightsStore(new MemoryPlayerKnightsBackend());
  const accounts = opts.accounts ?? {
    'uid-admin': makeAccount('uid-admin', 'L12203685@gmail.com'),
    'uid-alice': makeAccount('uid-alice', 'alice@example.com'),
    'uid-bob': makeAccount('uid-bob', 'bob@example.com'),
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/knights',
    createKnightsRouter({
      store,
      disableRateLimit: true,
      auth: {
        jwtSecret: TEST_JWT_SECRET,
        findAccountByUserId: async (uid) => accounts[uid] ?? null,
      },
      findFidelity: (q) => (q.toLowerCase().includes('ed')
        ? {
            knight: 'AI騎士_ED_01',
            generatedAt: '2026-11-26T15:24:48.129Z',
            method: '真人局重播',
            time: {
              overall: { n: 1000, D: 0.81, K: 0.83, V2: 0.86 },
              vote: { n: 400, D: 0.9, K: 0.92, V2: 0.94 },
            },
            half: null,
          }
        : null),
    }),
  );

  return { app, store };
}

afterEach(() => {
  setLiveKnightAdjustProvider(null);
});

describe('playerKnightsStore config & GitHub backend', () => {
  it('reuses GITHUB_ACCOUNTS_* without introducing new env vars', () => {
    expect(playerKnightsRepoConfig({})).toBeNull();
    expect(playerKnightsRepoConfig({ GITHUB_ACCOUNTS_TOKEN: 'tok', GITHUB_ACCOUNTS_REPO: 'badrepo' })).toBeNull();

    const cfg = playerKnightsRepoConfig({
      GITHUB_ACCOUNTS_TOKEN: 'ghp_test',
      GITHUB_ACCOUNTS_REPO: 'l12203685/private-state',
      GITHUB_ACCOUNTS_BRANCH: 'prod',
      GITHUB_API_BASE: 'https://api.github.example',
    });
    expect(cfg).toEqual({
      token: 'ghp_test',
      repo: 'l12203685/private-state',
      branch: 'prod',
      path: PLAYER_KNIGHTS_PATH,
      api: 'https://api.github.example',
    });
    expect(PLAYER_KNIGHTS_PATH).toBe('bot-state/player-knights.json');
  });

  it('reads and writes via GitHubJsonFile and merges on 409 conflict', async () => {
    let remoteState = {
      version: 1,
      updatedAt: '2026-11-27T01:00:00.000Z',
      claims: {},
      knights: {},
    };
    let remoteSha = 'sha-1';
    let putCalls = 0;

    const fakeFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        const content = Buffer.from(JSON.stringify(remoteState), 'utf8').toString('base64');
        return new Response(JSON.stringify({ content, sha: remoteSha }), { status: 200 });
      }
      putCalls += 1;
      const body = JSON.parse(String(init.body)) as { content: string; sha?: string };
      if (putCalls === 1) {
        // Simulate concurrent write on remote before our first PUT
        remoteSha = 'sha-2';
        return new Response(JSON.stringify({ message: 'conflict' }), { status: 409 });
      }
      expect(body.sha).toBe('sha-2');
      remoteState = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
      remoteSha = 'sha-3';
      return new Response(JSON.stringify({ content: { sha: remoteSha } }), { status: 200 });
    }) as unknown as typeof fetch;

    const backend = new GitHubPlayerKnightsBackend(
      {
        token: 'tok',
        repo: 'owner/private-repo',
        branch: 'main',
        path: PLAYER_KNIGHTS_PATH,
        api: 'https://api.github.com',
      },
      fakeFetch,
    );
    const store = new PlayerKnightsStore(backend);
    const res = await store.submitClaim({
      uid: 'uid-alice',
      displayName: 'Alice',
      playerId: 'ED',
      knightId: null,
      note: 'private note',
    });
    expect(res.ok).toBe(true);
    expect(putCalls).toBe(2);
    expect(Object.keys(remoteState.claims)).toHaveLength(1);
  });
});

describe('validatePlayerKnightAdjust', () => {
  it('accepts valid whitelist knobs and residualOff', () => {
    const res = validatePlayerKnightAdjust({
      schema: 1,
      note: '紅方大膽一點',
      source: 'ai-paste',
      overrides: { redNormalVote: 0.65, redR1Teammate: false },
      sides: { good: { goodBayesGood: 0.75 } },
      roles: { merlin: { merlinNormalVote: 0.85 } },
      residualOff: ['vote', 'team'],
    });
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.adjust?.overrides).toEqual({ redNormalVote: 0.65, redR1Teammate: false });
    expect(res.adjust?.residualOff).toEqual(['vote', 'team']);
  });

  it('rejects non-whitelist knobs, out-of-range values, URLs, and unknown residualOff actions', () => {
    const res = validatePlayerKnightAdjust({
      schema: 1,
      note: 'see https://evil.example',
      overrides: { notARealKnob: 1, redNormalVote: 1.5, redR1Teammate: 'yes' },
      residualOff: ['hack'],
      extraField: true,
    });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('notARealKnob'))).toBe(true);
    expect(res.errors.some((e) => e.includes('redNormalVote'))).toBe(true);
    expect(res.errors.some((e) => e.includes('redR1Teammate'))).toBe(true);
    expect(res.errors.some((e) => e.includes('hack'))).toBe(true);
    expect(res.errors.some((e) => e.includes('extraField'))).toBe(true);
    expect(res.errors.some((e) => e.includes('網址'))).toBe(true);
  });
});

describe('knightAdminAuth (GitHub accounts email check without Firestore)', () => {
  it('rejects guest JWT and resolves email/OAuth JWT', async () => {
    const guestToken = makeToken({ sub: 'guest-1', displayName: 'Guest_1', provider: 'guest' });
    expect(await resolveAuthenticatedKnightUser(`Bearer ${guestToken}`, { jwtSecret: TEST_JWT_SECRET })).toBeNull();

    const userToken = makeToken({ sub: 'uid-alice', displayName: 'Alice', provider: 'email' });
    const user = await resolveAuthenticatedKnightUser(`Bearer ${userToken}`, { jwtSecret: TEST_JWT_SECRET });
    expect(user).toEqual({ uid: 'uid-alice', displayName: 'Alice', provider: 'email' });
  });

  it('verifies admin strictly by findAccountByUserId -> primaryEmail against SEED_ADMIN_EMAILS', async () => {
    const adminUser = { uid: 'uid-admin', displayName: 'Edward', provider: 'email' };
    const normalUser = { uid: 'uid-alice', displayName: 'Alice', provider: 'email' };

    const adminEmail = await resolveKnightAdminEmail(adminUser, {
      findAccountByUserId: async () => makeAccount('uid-admin', '  AVALONPEDIATW@GMAIL.COM '),
    });
    expect(adminEmail).toBe('avalonpediatw@gmail.com');

    const nonAdmin = await resolveKnightAdminEmail(normalUser, {
      findAccountByUserId: async () => makeAccount('uid-alice', 'alice@example.com'),
    });
    expect(nonAdmin).toBeNull();

    const missing = await resolveKnightAdminEmail(normalUser, {
      findAccountByUserId: async () => null,
    });
    expect(missing).toBeNull();
  });
});

describe('Knights API: claim lifecycle, admin review, Layer 2 adjust & public privacy', () => {
  it('requires non-guest auth for /me and /claim', async () => {
    const { app } = createTestApp();
    expect((await request(app).get('/api/knights/me')).status).toBe(401);

    const guestToken = makeToken({ sub: 'g-1', displayName: 'Guest', provider: 'guest' });
    expect(
      (await request(app).post('/api/knights/claim').set('Authorization', `Bearer ${guestToken}`).send({ playerId: 'ED' })).status,
    ).toBe(401);
  });

  it('enforces admin-only review and full claim -> approve -> adjust -> public flow without leaking PII', async () => {
    // 手動審核模式（KNIGHT_CLAIMS_AUTO_APPROVE=0）的完整流程。
    const { app, store } = createTestApp({ store: new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), undefined, { autoApprove: false }) });
    const aliceToken = makeToken({ sub: 'uid-alice', displayName: 'Alice' });
    const bobToken = makeToken({ sub: 'uid-bob', displayName: 'Bob' });
    const adminToken = makeToken({ sub: 'uid-admin', displayName: 'Edward' });

    // 1. Non-admin cannot view admin claims
    const nonAdminList = await request(app)
      .get('/api/knights/admin/claims')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(nonAdminList.status).toBe(403);

    // 2. Alice submits claim "ED"
    const claimRes = await request(app)
      .post('/api/knights/claim')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ playerId: 'ED', note: 'private-claim-note-do-not-leak' });
    expect(claimRes.status).toBe(201);
    expect(claimRes.body.claim.status).toBe('pending');
    const claimId = claimRes.body.claim.id as string;

    // Duplicate pending claim rejected
    const dupRes = await request(app)
      .post('/api/knights/claim')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ playerId: 'ed' });
    expect(dupRes.status).toBe(409);

    // 3. Before approval, Alice cannot save Layer 2 adjustments
    const prematureAdjust = await request(app)
      .put('/api/knights/me/adjust')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ adjust: { schema: 1, overrides: { redNormalVote: 0.7 } } });
    expect(prematureAdjust.status).toBe(403);

    // Public endpoint must NOT include pending claims
    const pubBefore = await request(app).get('/api/knights/public');
    expect(pubBefore.status).toBe(200);
    expect(pubBefore.body.knights).toEqual([]);

    // 4. Non-admin cannot review claim
    const nonAdminReview = await request(app)
      .post(`/api/knights/admin/claims/${claimId}/review`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ decision: 'approved' });
    expect(nonAdminReview.status).toBe(403);

    // 5. Admin lists pending claims and approves Alice's claim
    const adminList = await request(app)
      .get('/api/knights/admin/claims')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminList.status).toBe(200);
    expect(adminList.body.claims).toHaveLength(1);
    expect(adminList.body.claims[0].id).toBe(claimId);

    const approveRes = await request(app)
      .post(`/api/knights/admin/claims/${claimId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', reason: '確認本人' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.claim.status).toBe('approved');
    expect(approveRes.body.claim.reviewedBy).toBe('l12203685@gmail.com');

    // Bob cannot claim already-approved playerId "ED"
    const bobClaim = await request(app)
      .post('/api/knights/claim')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ playerId: 'ED' });
    expect(bobClaim.status).toBe(409);

    // Bob submits another claim and admin rejects it
    const bobOther = await request(app)
      .post('/api/knights/claim')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ playerId: 'PendingOnlyPlayer', note: 'bob-secret-note' });
    expect(bobOther.status).toBe(201);
    const rejectRes = await request(app)
      .post(`/api/knights/admin/claims/${bobOther.body.claim.id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'rejected', reason: '資料不符' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.claim.status).toBe('rejected');

    // 6. Alice validates and saves Layer 2 adjust with private note & feedback
    const validateRes = await request(app)
      .post('/api/knights/me/adjust/validate')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        adjust: {
          schema: 1,
          note: 'private-adjust-note-do-not-leak',
          overrides: { redNormalVote: 0.6 },
          sides: { good: { goodBayesGood: 0.72 } },
          residualOff: ['vote'],
        },
      });
    expect(validateRes.status).toBe(200);
    expect(validateRes.body.ok).toBe(true);
    expect(validateRes.body.diffSummary).toContain('redNormalVote=0.6');

    const saveRes = await request(app)
      .put('/api/knights/me/adjust')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        adjust: {
          schema: 1,
          note: 'private-adjust-note-do-not-leak',
          overrides: { redNormalVote: 0.6 },
          sides: { good: { goodBayesGood: 0.72 } },
          residualOff: ['vote'],
        },
        feedback: 'secret-feedback-raw-text-from-alice',
        source: 'web',
      });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.ok).toBe(true);
    expect(saveRes.body.history).toHaveLength(1);
    expect(saveRes.body.history[0].feedback).toBe('secret-feedback-raw-text-from-alice');

    // 7. Alice fetches /me and sees her knight, fidelity, and history
    const meRes = await request(app)
      .get('/api/knights/me')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.isAdmin).toBe(false);
    expect(meRes.body.knight.playerId).toBe('ED');
    expect(meRes.body.knight.adjust.overrides.redNormalVote).toBe(0.6);
    expect(meRes.body.knight.history).toHaveLength(1);
    expect(meRes.body.fidelity.knight).toBe('AI騎士_ED_01');

    // 8. Public endpoint GET /api/knights/public exposes ONLY whitelisted knobs and ZERO PII
    const pubAfter = await request(app).get('/api/knights/public');
    expect(pubAfter.status).toBe(200);
    expect(pubAfter.body.schema).toBe(1);
    expect(pubAfter.body.knights).toHaveLength(1);
    expect(pubAfter.body.knights[0]).toMatchObject({
      playerId: 'ED',
      adjust: {
        schema: 1,
        overrides: { redNormalVote: 0.6 },
        sides: { good: { goodBayesGood: 0.72 } },
        residualOff: ['vote'],
      },
    });

    const serialized = JSON.stringify(pubAfter.body);
    expect(serialized).not.toContain('uid-alice');
    expect(serialized).not.toContain('uid-admin');
    expect(serialized).not.toContain('uid-bob');
    expect(serialized).not.toContain('ownerUid');
    expect(serialized).not.toContain('email');
    expect(serialized).not.toContain('l12203685');
    expect(serialized).not.toContain('alice@example.com');
    expect(serialized).not.toContain('private-claim-note-do-not-leak');
    expect(serialized).not.toContain('private-adjust-note-do-not-leak');
    expect(serialized).not.toContain('secret-feedback-raw-text-from-alice');
    expect(serialized).not.toContain('bob-secret-note');
    expect(serialized).not.toContain('PendingOnlyPlayer');
    expect(serialized).not.toContain('history');
    expect(serialized).not.toContain('reviewedBy');

    // Direct helper check as well
    const directPublic = buildPublicKnightsPayload(store.getState());
    expect(Object.keys(directPublic.knights[0].adjust)).not.toContain('note');
  });

  it('merges live Layer 2 overlay on top of Layer 1 in knightTuningOverrides', () => {
    const sample = listKnights().find((k) => k.id !== 'baike' && k.profile);
    expect(sample).toBeDefined();
    if (!sample) return;

    const before = knightTuningOverrides(sample.id, 'loyal', 'good');
    setLiveKnightAdjustProvider((knightId) =>
      knightId === sample.id
        ? { overrides: { redNormalVote: 0.42 }, sides: { good: { goodBayesGood: 0.88 } } }
        : null,
    );
    const after = knightTuningOverrides(sample.id, 'loyal', 'good');
    expect(after.redNormalVote).toBe(0.42);
    expect(after.goodBayesGood).toBe(0.88);
    expect(getKnight(sample.id)?.id).toBe(sample.id);
    // Clean up restores original
    setLiveKnightAdjustProvider(null);
    expect(knightTuningOverrides(sample.id, 'loyal', 'good')).toEqual(before);
  });
});

describe('Knight claims auto-approve (owner 2026-12-12: approve by default, adjust if someone reports a problem)', () => {
  const quietLogger = (): { warn: ReturnType<typeof vi.fn>; info: ReturnType<typeof vi.fn> } => ({ warn: vi.fn(), info: vi.fn() });

  it('defaults to auto-approve and can be switched back with KNIGHT_CLAIMS_AUTO_APPROVE', () => {
    expect(knightClaimsAutoApprove({})).toBe(true);
    expect(knightClaimsAutoApprove({ KNIGHT_CLAIMS_AUTO_APPROVE: '1' })).toBe(true);
    for (const v of ['0', 'false', 'OFF', 'no']) expect(knightClaimsAutoApprove({ KNIGHT_CLAIMS_AUTO_APPROVE: v })).toBe(false);
  });

  it('approves a valid claim immediately, still rejects conflicts, and lets the admin revoke', async () => {
    const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger(), { autoApprove: true });
    const { app } = createTestApp({ store });
    const aliceToken = makeToken({ sub: 'uid-alice', displayName: 'Alice' });
    const bobToken = makeToken({ sub: 'uid-bob', displayName: 'Bob' });
    const adminToken = makeToken({ sub: 'uid-admin', displayName: 'Edward' });

    const claimRes = await request(app).post('/api/knights/claim').set('Authorization', `Bearer ${aliceToken}`).send({ playerId: 'ED' });
    expect(claimRes.status).toBe(201);
    expect(claimRes.body.claim.status).toBe('approved');
    const claimId = claimRes.body.claim.id as string;
    const stored = store.getAllClaims().find((c) => c.id === claimId);
    expect(stored?.reviewedBy).toBe('auto');
    expect(typeof stored?.reviewedAt).toBe('string');

    // Usable right away, no admin step.
    const saveRes = await request(app).put('/api/knights/me/adjust').set('Authorization', `Bearer ${aliceToken}`)
      .send({ adjust: { schema: 1, overrides: { redNormalVote: 0.6 } } });
    expect(saveRes.status).toBe(200);
    expect((await request(app).get('/api/knights/public')).body.knights).toHaveLength(1);

    // Conflicts still rejected: ID owned by someone else; invalid ID; a second ID for the same account.
    expect((await request(app).post('/api/knights/claim').set('Authorization', `Bearer ${bobToken}`).send({ playerId: 'ed' })).status).toBe(409);
    expect((await request(app).post('/api/knights/claim').set('Authorization', `Bearer ${bobToken}`).send({ playerId: '' })).status).toBe(400);
    expect((await request(app).post('/api/knights/claim').set('Authorization', `Bearer ${aliceToken}`).send({ playerId: 'Other' })).status).toBe(409);

    // Only the admin can revoke, and only approved claims.
    expect((await request(app).post(`/api/knights/admin/claims/${claimId}/revoke`).set('Authorization', `Bearer ${bobToken}`).send({})).status).toBe(403);
    const revoke = await request(app).post(`/api/knights/admin/claims/${claimId}/revoke`).set('Authorization', `Bearer ${adminToken}`).send({ reason: '認錯人' });
    expect(revoke.status).toBe(200);
    expect(revoke.body.claim.status).toBe('rejected');
    expect((await request(app).post(`/api/knights/admin/claims/${claimId}/revoke`).set('Authorization', `Bearer ${adminToken}`).send({})).status).toBe(409);
    expect((await request(app).post('/api/knights/admin/claims/nope/revoke').set('Authorization', `Bearer ${adminToken}`).send({})).status).toBe(404);

    // After revoke: Alice has no knight, public list is empty, she can no longer adjust.
    const me = await request(app).get('/api/knights/me').set('Authorization', `Bearer ${aliceToken}`);
    expect(me.body.knight).toBeNull();
    expect((await request(app).get('/api/knights/public')).body.knights).toEqual([]);
    expect(store.getKnightByPlayerId('ED')).toBeNull();
    expect((await request(app).put('/api/knights/me/adjust').set('Authorization', `Bearer ${aliceToken}`)
      .send({ adjust: { schema: 1, overrides: { redNormalVote: 0.5 } } })).status).toBe(403);

    // The ID can be claimed again, starting from a blank knight (Alice's adjust is not inherited).
    const bobClaim = await request(app).post('/api/knights/claim').set('Authorization', `Bearer ${bobToken}`).send({ playerId: 'ED' });
    expect(bobClaim.status).toBe(201);
    expect(bobClaim.body.claim.status).toBe('approved');
    expect(store.getApprovedKnightByUid('uid-bob')?.adjust).toEqual({ schema: 1 });
  });

  it('a revoke survives reload and a merge against an older copy of the state', async () => {
    const backend = new MemoryPlayerKnightsBackend();
    const store = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
    const claim = await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'Rv', knightId: null });
    expect(claim.ok && claim.data.status).toBe('approved');
    await store.saveAdjust({ uid: 'uid-a', adjust: { schema: 1, overrides: { redNormalVote: 0.6 } } });
    const before = JSON.parse(JSON.stringify(store.getState()));
    await new Promise((r) => setTimeout(r, 5));
    const rv = await store.revokeClaim({ claimId: claim.ok ? claim.data.id : '', adminEmail: 'admin@example.com' });
    expect(rv.ok).toBe(true);

    const reloaded = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
    await reloaded.ready();
    expect(reloaded.getApprovedKnightByUid('uid-a')).toBeNull();
    expect(reloaded.getKnightByPlayerId('Rv')).toBeNull();
    expect(reloaded.getPublicPayload(new Set()).knights).toEqual([]);

    const merged = mergePlayerKnightsStates(before, reloaded.getState());
    expect(Object.values(merged.knights).every((k) => k.ownerUid === '')).toBe(true);
    expect(Object.values(merged.claims)[0].status).toBe('rejected');
    expect(buildPublicKnightsPayload(merged).knights).toEqual([]);

    // A stale copy that saved a newer adjust for the former owner still cannot undo the revoke.
    const stale = JSON.parse(JSON.stringify(before));
    for (const k of Object.values(stale.knights) as Array<{ updatedAt: string }>) k.updatedAt = '2999-01-01T00:00:00.000Z';
    const merged2 = mergePlayerKnightsStates(stale, reloaded.getState());
    expect(Object.values(merged2.knights).every((k) => k.ownerUid === '')).toBe(true);
    expect(buildPublicKnightsPayload(merged2).knights).toEqual([]);
  });

  it('two instances auto-approving the same ID: the merge sends the loser back to pending', async () => {
    const a = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger(), { autoApprove: true });
    const b = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger(), { autoApprove: true });
    await a.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'Race', knightId: null });
    await new Promise((r) => setTimeout(r, 5));
    await b.submitClaim({ uid: 'uid-b', displayName: 'B', playerId: 'Race', knightId: null });
    // The earlier auto-approval keeps the ID whichever side is merged in.
    for (const merged of [mergePlayerKnightsStates(a.getState(), b.getState()), mergePlayerKnightsStates(b.getState(), a.getState())]) {
      expect(Object.values(merged.knights)[0].ownerUid).toBe('uid-a');
      const statuses = Object.values(merged.claims).map((c) => [c.uid, c.status]);
      expect(statuses).toContainEqual(['uid-a', 'approved']);
      expect(statuses).toContainEqual(['uid-b', 'pending']);
    }
  });

  it('merge: a demotion, an admin decision or a revoke is not undone by a stale auto-approved copy', () => {
    const t = (n: number): string => `2026-12-12T00:00:0${n}.000Z`;
    const knight = (playerId: string, ownerUid: string, updatedAt: string) => ({
      playerId, knightId: null, ownerUid, adjust: { schema: 1 as const }, updatedAt, history: [],
    });
    const auto = (id: string, uid: string, playerId: string, at: string) => ({
      id, uid, displayName: uid, playerId, knightId: null, status: 'approved' as const, createdAt: at, reviewedAt: at, reviewedBy: 'auto',
    });
    // Alice (t1) and Bob (t2) auto-claimed the same ID on two instances; the merge keeps Alice and demotes Bob.
    const sideA = { version: 1, updatedAt: t(1), claims: { a: auto('a', 'uid-alice', 'Z', t(1)) }, knights: { z: knight('Z', 'uid-alice', t(1)) } };
    const sideB = { version: 1, updatedAt: t(2), claims: { b: auto('b', 'uid-bob', 'Z', t(2)) }, knights: { z: knight('Z', 'uid-bob', t(2)) } };
    const m1 = mergePlayerKnightsStates(sideA, sideB);
    expect(m1.knights.z.ownerUid).toBe('uid-alice');
    expect(m1.claims.b.status).toBe('pending');
    // Stale Bob instance saves a newer tweak: still Alice's, Bob still pending.
    const staleB = { ...sideB, updatedAt: t(5), knights: { z: knight('Z', 'uid-bob', t(5)) } };
    const m2 = mergePlayerKnightsStates(m1, staleB);
    expect(m2.knights.z.ownerUid).toBe('uid-alice');
    expect(m2.claims.b.status).toBe('pending');
    // Admin revokes Alice: the stale Bob copy cannot grab the ID without the admin.
    const revoked = JSON.parse(JSON.stringify(m2));
    revoked.claims.a = { ...revoked.claims.a, status: 'rejected', reviewedAt: '2999-01-01T00:00:00.000Z', reviewedBy: 'admin@example.com' };
    revoked.knights.z = knight('Z', '', '2999-01-01T00:00:00.000Z');
    for (const merged of [mergePlayerKnightsStates(revoked, staleB), mergePlayerKnightsStates(staleB, revoked)]) {
      expect(merged.knights.z.ownerUid).toBe('');
      expect(merged.claims.a.status).toBe('rejected');
      expect(merged.claims.b.status).toBe('pending');
    }

    // Admin rejected a pending claim on one instance; the other auto-approved its stale pending copy later.
    const pending = { id: 'p', uid: 'uid-p', displayName: 'p', playerId: 'P', knightId: null, status: 'pending' as const, createdAt: t(0) };
    const adminSide = { version: 1, updatedAt: t(1), claims: { p: { ...pending, status: 'rejected' as const, reviewedAt: t(1), reviewedBy: 'admin@example.com' } }, knights: {} };
    const autoSide = { version: 1, updatedAt: t(3), claims: { p: { ...pending, status: 'approved' as const, reviewedAt: t(3), reviewedBy: 'auto' } }, knights: { p: knight('P', 'uid-p', t(3)) } };
    for (const merged of [mergePlayerKnightsStates(adminSide, autoSide), mergePlayerKnightsStates(autoSide, adminSide)]) {
      expect(merged.claims.p.status).toBe('rejected');
      expect(merged.knights.p.ownerUid).toBe('');
    }
  });

  it('merge: the earlier auto-approval wins even when its account sorts later, and a demotion survives a future-dated stale copy', () => {
    const knight = (playerId: string, ownerUid: string, updatedAt: string) => ({
      playerId, knightId: null, ownerUid, adjust: { schema: 1 as const }, updatedAt, history: [],
    });
    const auto = (id: string, uid: string, playerId: string, at: string) => ({
      id, uid, displayName: uid, playerId, knightId: null, status: 'approved' as const, createdAt: at, reviewedAt: at, reviewedBy: 'auto',
    });
    // Timestamps after wall-clock time (clock skew between instances).
    const early = '2999-01-01T00:00:01.000Z';
    const late = '2999-01-01T00:00:02.000Z';
    const zed = { version: 1, updatedAt: early, claims: { z: auto('z', 'uid-zed', 'Q', early) }, knights: { q: knight('Q', 'uid-zed', early) } };
    const amy = { version: 1, updatedAt: late, claims: { y: auto('y', 'uid-amy', 'Q', late) }, knights: { q: knight('Q', 'uid-amy', late) } };
    for (const m of [mergePlayerKnightsStates(zed, amy), mergePlayerKnightsStates(amy, zed)]) {
      expect(m.knights.q.ownerUid).toBe('uid-zed');
      expect(m.claims.z.status).toBe('approved');
      expect(m.claims.y.status).toBe('pending');
      // Amy's stale instance (approved, later timestamp) writes again: the demotion stays.
      const staleAmy = { ...amy, updatedAt: '2999-01-01T00:00:09.000Z', knights: { q: knight('Q', 'uid-amy', '2999-01-01T00:00:09.000Z') } };
      for (const m2 of [mergePlayerKnightsStates(m, staleAmy), mergePlayerKnightsStates(staleAmy, m)]) {
        expect(m2.knights.q.ownerUid).toBe('uid-zed');
        expect(m2.claims.y.status).toBe('pending');
      }
    }
  });

  it('a claim demoted by a merge stays with the admin after a restart, even once the ID is free', async () => {
    const at = '2026-12-12T00:00:01.000Z';
    const backend = new MemoryPlayerKnightsBackend();
    await backend.save({
      version: 1,
      updatedAt: at,
      claims: {
        a: { id: 'a', uid: 'uid-a', displayName: 'a', playerId: 'Free', knightId: null, status: 'rejected', createdAt: at, reviewedAt: at, reviewedBy: 'admin@example.com' },
        b: { id: 'b', uid: 'uid-b', displayName: 'b', playerId: 'Free', knightId: null, status: 'pending', createdAt: at, demotedAt: at },
      },
      knights: { free: { playerId: 'Free', knightId: null, ownerUid: '', adjust: { schema: 1 }, updatedAt: at, history: [] } },
    }, null);
    const store = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
    await store.ready();
    expect(store.getAllClaims().find((c) => c.id === 'b')?.status).toBe('pending');
    expect(store.getKnightByPlayerId('Free')).toBeNull();
  });

  it('merge: a demotion beats a stale approval with the same timestamp; a legacy decision without reviewer beats auto', () => {
    const at = '2026-12-12T00:00:01.000Z';
    const base = { id: 'b', uid: 'uid-b', displayName: 'b', playerId: 'T', knightId: null, createdAt: at };
    const demoted = { version: 1, updatedAt: at, claims: { b: { ...base, status: 'pending' as const, demotedAt: at } }, knights: {} };
    const stale = { version: 1, updatedAt: at, claims: { b: { ...base, status: 'approved' as const, reviewedAt: at, reviewedBy: 'auto' } }, knights: { t: { playerId: 'T', knightId: null, ownerUid: 'uid-b', adjust: { schema: 1 as const }, updatedAt: at, history: [] } } };
    for (const m of [mergePlayerKnightsStates(demoted, stale), mergePlayerKnightsStates(stale, demoted)]) {
      expect(m.claims.b.status).toBe('pending');
      expect(m.knights.t.ownerUid).toBe('');
    }
    const legacy = { version: 1, updatedAt: at, claims: { b: { ...base, status: 'rejected' as const, reviewedAt: at } }, knights: {} };
    const later = { ...stale, claims: { b: { ...stale.claims.b, reviewedAt: '2026-12-12T00:00:05.000Z' } } };
    for (const m of [mergePlayerKnightsStates(legacy, later), mergePlayerKnightsStates(later, legacy)]) {
      expect(m.claims.b.status).toBe('rejected');
      expect(m.knights.t.ownerUid).toBe('');
    }
  });

  it('revoking also revokes a duplicate approval of the same account and ID (two instances)', async () => {
    const at = '2026-12-12T00:00:01.000Z';
    const backend = new MemoryPlayerKnightsBackend();
    const dup = (id: string) => ({ id, uid: 'uid-d', displayName: 'd', playerId: 'Dup', knightId: null, status: 'approved' as const, createdAt: at, reviewedAt: at, reviewedBy: 'auto' });
    const knights = { dup: { playerId: 'Dup', knightId: null, ownerUid: 'uid-d', adjust: { schema: 1 as const }, updatedAt: at, history: [] } };
    await backend.save({ version: 1, updatedAt: at, claims: { c1: dup('c1'), c2: dup('c2') }, knights }, null);
    const store = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
    const rv = await store.revokeClaim({ claimId: 'c1', adminEmail: 'admin@example.com' });
    expect(rv.ok).toBe(true);
    expect(store.getAllClaims().map((c) => c.status)).toEqual(['rejected', 'rejected']);
    // A stale copy that still has both approvals and a newer tweak cannot bring the binding back.
    const stale = { version: 1, updatedAt: '2999-01-01T00:00:00.000Z', claims: { c1: dup('c1'), c2: dup('c2') }, knights: { dup: { ...knights.dup, updatedAt: '2999-01-01T00:00:00.000Z' } } };
    for (const m of [mergePlayerKnightsStates(store.getState(), stale), mergePlayerKnightsStates(stale, store.getState())]) {
      expect(m.knights.dup.ownerUid).toBe('');
    }
  });

  it('merge: same account with two auto-approved IDs at the same time keeps the same one in both orders', () => {
    const at = '2026-12-12T00:00:01.000Z';
    const auto = (id: string, playerId: string) => ({
      id, uid: 'uid-c', displayName: 'c', playerId, knightId: null, status: 'approved' as const, createdAt: at, reviewedAt: at, reviewedBy: 'auto',
    });
    const knight = (playerId: string) => ({ playerId, knightId: null, ownerUid: 'uid-c', adjust: { schema: 1 as const }, updatedAt: at, history: [] });
    const one = { version: 1, updatedAt: at, claims: { p: auto('p', 'P1') }, knights: { p1: knight('P1') } };
    const two = { version: 1, updatedAt: at, claims: { q: auto('q', 'P2') }, knights: { p2: knight('P2') } };
    for (const m of [mergePlayerKnightsStates(one, two), mergePlayerKnightsStates(two, one)]) {
      expect(m.knights.p1.ownerUid).toBe('uid-c');
      expect(m.knights.p2.ownerUid).toBe('');
      expect(m.claims.q.status).toBe('pending');
    }
  });

  it('a revoked or rejected account re-claiming the same ID goes to the admin', async () => {
    const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger(), { autoApprove: true });
    const first = await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'Again', knightId: null });
    await store.revokeClaim({ claimId: first.ok ? first.data.id : '', adminEmail: 'admin@example.com' });
    const again = await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'again', knightId: null });
    expect(again.ok && again.data.status).toBe('pending');
    expect(store.getApprovedKnightByUid('uid-a')).toBeNull();
  });

  it('merge: a stale former owner does not wipe the new owner; admin approval beats auto; one ID per account', async () => {
    const t = (n: number): string => `2026-12-12T00:00:0${n}.000Z`;
    const knight = (playerId: string, ownerUid: string, updatedAt: string, v = 0.5) => ({
      playerId, knightId: null, ownerUid, adjust: { schema: 1 as const, overrides: { redNormalVote: v } }, updatedAt, history: [],
    });
    const claim = (id: string, uid: string, playerId: string, status: 'approved' | 'rejected', reviewedAt: string, reviewedBy = 'auto') => ({
      id, uid, displayName: uid, playerId, knightId: null, status, createdAt: t(0), reviewedAt, reviewedBy,
    });
    // B revoked Alice and approved Bob; A (stale) saved a newer adjust for Alice.
    const remote = { version: 1, updatedAt: t(3), claims: { c1: claim('c1', 'uid-alice', 'ED', 'rejected', t(2), 'admin'), c2: claim('c2', 'uid-bob', 'ED', 'approved', t(3)) }, knights: { ed: knight('ED', 'uid-bob', t(3), 0.7) } };
    const stale = { version: 1, updatedAt: t(4), claims: { c1: claim('c1', 'uid-alice', 'ED', 'approved', t(1)) }, knights: { ed: knight('ED', 'uid-alice', t(4)) } };
    const m1 = mergePlayerKnightsStates(remote, stale);
    expect(m1.knights.ed.ownerUid).toBe('uid-bob');
    expect(m1.knights.ed.adjust.overrides?.redNormalVote).toBe(0.7);
    expect(m1.claims.c2.status).toBe('approved');

    // Admin approved Ann on one instance; the other auto-approved Ben later on the same ID.
    const adminSide = { version: 1, updatedAt: t(1), claims: { a: claim('a', 'uid-ann', 'X', 'approved', t(1), 'admin') }, knights: { x: knight('X', 'uid-ann', t(1)) } };
    const autoSide = { version: 1, updatedAt: t(2), claims: { b: claim('b', 'uid-ben', 'X', 'approved', t(2)) }, knights: { x: knight('X', 'uid-ben', t(2)) } };
    const m2 = mergePlayerKnightsStates(adminSide, autoSide);
    expect(m2.knights.x.ownerUid).toBe('uid-ann');
    expect(m2.claims.a.status).toBe('approved');
    expect(m2.claims.b.status).toBe('pending');

    // Same account auto-approved two different IDs on two instances: keep the earlier one.
    const one = { version: 1, updatedAt: t(1), claims: { p: claim('p', 'uid-c', 'P1', 'approved', t(1)) }, knights: { p1: knight('P1', 'uid-c', t(1)) } };
    const two = { version: 1, updatedAt: t(2), claims: { q: claim('q', 'uid-c', 'P2', 'approved', t(2)) }, knights: { p2: knight('P2', 'uid-c', t(2)) } };
    const m3 = mergePlayerKnightsStates(one, two);
    expect(m3.knights.p1.ownerUid).toBe('uid-c');
    expect(m3.knights.p2.ownerUid).toBe('');
    expect(m3.claims.p.status).toBe('approved');
    expect(m3.claims.q.status).toBe('pending');
  });

  it('migration skips stored pending claims with an invalid player ID', async () => {
    const backend = new MemoryPlayerKnightsBackend();
    await backend.save({
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
      claims: { c1: { id: 'c1', uid: 'uid-z', displayName: 'z', playerId: '   ', knightId: null, status: 'pending', createdAt: '2026-12-01T00:00:00.000Z' } },
      knights: {},
    }, null);
    const store = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
    await store.ready();
    expect(store.getAllClaims()[0].status).toBe('pending');
    expect(store.getPublicPayload(new Set()).knights).toEqual([]);
  });

  it('leaves contested claims pending for the admin', async () => {
    const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger(), { autoApprove: false });
    const first = await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'Shared', knightId: null });
    expect(first.ok && first.data.status).toBe('pending');
    // Same store switched to auto-approve: another account claiming the same ID is contested -> pending.
    (store as unknown as { autoApprove: boolean }).autoApprove = true;
    const second = await store.submitClaim({ uid: 'uid-b', displayName: 'B', playerId: 'shared', knightId: null });
    expect(second.ok && second.data.status).toBe('pending');
  });

  it('approves old pending claims without conflict once on load (idempotent, count-only log)', async () => {
    const backend = new MemoryPlayerKnightsBackend();
    const manual = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: false });
    const submit = (uid: string, playerId: string) => manual.submitClaim({ uid, displayName: uid, playerId, knightId: null });
    await submit('uid-b', 'Contested');
    await submit('uid-c', 'Contested');
    await submit('uid-d', 'Many1');
    await submit('uid-d', 'Many2');
    await submit('uid-e', 'Solo');
    await submit('uid-f', 'Taken');
    await submit('uid-g', 'Taken');
    const taken = manual.getAllClaims().find((c) => c.uid === 'uid-f');
    await manual.reviewClaim({ claimId: taken!.id, decision: 'approved', adminEmail: 'admin@example.com' });

    const logger = quietLogger();
    const auto = new PlayerKnightsStore(backend, logger, { autoApprove: true });
    await auto.ready();
    const byUid = (uid: string) => auto.getAllClaims().filter((c) => c.uid === uid).map((c) => c.status);
    expect(byUid('uid-e')).toEqual(['approved']);
    expect(auto.getAllClaims().find((c) => c.uid === 'uid-e')?.reviewedBy).toBe('auto');
    expect(auto.getApprovedKnightByUid('uid-e')?.playerId).toBe('Solo');
    expect(byUid('uid-b')).toEqual(['pending']);
    expect(byUid('uid-c')).toEqual(['pending']);
    expect(byUid('uid-d')).toEqual(['pending', 'pending']);
    expect(byUid('uid-g')).toEqual(['pending']);
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info.mock.calls[0][0]).toBe('auto-approved 1 pending claim(s)');

    // Re-loading changes nothing and logs nothing.
    const again = new PlayerKnightsStore(backend, logger, { autoApprove: true });
    await again.ready();
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(again.getAllClaims().filter((c) => c.status === 'approved')).toHaveLength(2);

    // With the flag off nothing is migrated.
    const backend2 = new MemoryPlayerKnightsBackend();
    const m2 = new PlayerKnightsStore(backend2, quietLogger(), { autoApprove: false });
    await m2.submitClaim({ uid: 'uid-x', displayName: 'x', playerId: 'Xid', knightId: null });
    const off = new PlayerKnightsStore(backend2, quietLogger(), { autoApprove: false });
    await off.ready();
    expect(off.getAllClaims()[0].status).toBe('pending');
  });
  describe('merge uses one total order for claim states (state rank, then per-claim rev)', () => {
    const T = (n: number): string => `2026-12-12T00:00:${String(n).padStart(2, '0')}.000Z`;
    type Status = 'pending' | 'approved' | 'rejected';
    const claim = (id: string, uid: string, playerId: string, status: Status, at: string, reviewedBy = 'auto', extra: Record<string, unknown> = {}) => ({
      id, uid, displayName: uid, playerId, knightId: null, status, createdAt: T(0),
      ...(status === 'pending' ? {} : { reviewedAt: at, reviewedBy }), ...extra,
    });
    const knight = (playerId: string, ownerUid: string, updatedAt: string, extra: Record<string, unknown> = {}) => ({
      playerId, knightId: null, ownerUid, adjust: { schema: 1 as const }, updatedAt, history: [], ...extra,
    });
    const state = (claims: Record<string, unknown>, knights: Record<string, unknown>, updatedAt = T(1)) =>
      ({ version: 1, updatedAt, claims, knights }) as unknown as Parameters<typeof mergePlayerKnightsStates>[0];
    const both = (a: Parameters<typeof mergePlayerKnightsStates>[0], b: Parameters<typeof mergePlayerKnightsStates>[0]) =>
      [mergePlayerKnightsStates(a, b), mergePlayerKnightsStates(b, a)];

    it('a duplicate approval first seen during the merge cannot undo a revoke', () => {
      // Instance A revoked c1 without ever seeing c2 (same account + ID, auto-approved on instance B).
      const revokedA = state(
        { c1: claim('c1', 'uid-d', 'Dup', 'rejected', T(5), 'admin@example.com', { rev: 2 }) },
        { dup: knight('Dup', '', T(5)) },
      );
      const staleB = state(
        { c1: claim('c1', 'uid-d', 'Dup', 'approved', T(1), 'auto', { rev: 1 }), c2: claim('c2', 'uid-d', 'Dup', 'approved', T(2), 'auto', { rev: 1 }) },
        { dup: knight('Dup', 'uid-d', T(9), { claimId: 'c2', adjust: { schema: 1, overrides: { redNormalVote: 0.6 } } }) },
      );
      for (const m of both(revokedA, staleB)) {
        expect(m.knights.dup.ownerUid).toBe('');
        expect(m.claims.c2.status).toBe('rejected');
        expect(buildPublicKnightsPayload(m).knights).toEqual([]);
      }
      // Someone else auto-claimed the ID after the revoke: the revoked account's earlier approval does not steal it back.
      const bobAfter = state(
        { c1: claim('c1', 'uid-d', 'Dup', 'rejected', T(5), 'admin@example.com', { rev: 2 }), b: claim('b', 'uid-bob', 'Dup', 'approved', T(6), 'auto', { rev: 1 }) },
        { dup: knight('Dup', 'uid-bob', T(6), { claimId: 'b' }) },
      );
      for (const m of both(bobAfter, staleB)) {
        expect(m.knights.dup.ownerUid).toBe('uid-bob');
        expect(m.claims.b.status).toBe('approved');
        expect(m.claims.c2.status).toBe('rejected');
      }
    });

    it('an admin revoke beats a stale admin approval with the same or a later timestamp', () => {
      const approved = state({ a: claim('a', 'uid-a', 'Adm', 'approved', T(3), 'admin@example.com', { rev: 1 }) }, { adm: knight('Adm', 'uid-a', T(3), { claimId: 'a' }) });
      const revoked = state({ a: claim('a', 'uid-a', 'Adm', 'rejected', T(3), 'admin@example.com', { rev: 2 }) }, { adm: knight('Adm', '', T(3)) });
      const future = state({ a: claim('a', 'uid-a', 'Adm', 'approved', '2999-01-01T00:00:00.000Z', 'admin@example.com', { rev: 1 }) }, { adm: knight('Adm', 'uid-a', '2999-01-01T00:00:00.000Z', { claimId: 'a' }) });
      for (const stale of [approved, future]) {
        for (const m of both(revoked, stale)) {
          expect(m.claims.a.status).toBe('rejected');
          expect(m.knights.adm.ownerUid).toBe('');
        }
      }
    });

    it('one ID per account: every approval on the losing ID is demoted, and the earliest approval decides the winner', () => {
      // Two auto-approvals for X (instances A and B) and an earlier one for Y: X loses, both X claims go back to pending.
      const s1 = state(
        { x1: claim('x1', 'uid-c', 'X', 'approved', T(3)), y: claim('y', 'uid-c', 'Y', 'approved', T(1)) },
        { x: knight('X', 'uid-c', T(3), { claimId: 'x1' }), y: knight('Y', 'uid-c', T(1), { claimId: 'y' }) },
      );
      const s2 = state({ x2: claim('x2', 'uid-c', 'X', 'approved', T(4)) }, { x: knight('X', 'uid-c', T(4), { claimId: 'x2' }) });
      for (const m of both(s1, s2)) {
        expect(m.knights.y.ownerUid).toBe('uid-c');
        expect(m.knights.x.ownerUid).toBe('');
        expect(m.claims.x1.status).toBe('pending');
        expect(m.claims.x2.status).toBe('pending');
        expect(m.claims.y.status).toBe('approved');
      }
      // X's earliest approval is listed second: X still wins over Y.
      const s3 = state(
        { xa: claim('xa', 'uid-e', 'X', 'approved', T(8)), xb: claim('xb', 'uid-e', 'X', 'approved', T(0)), y: claim('y', 'uid-e', 'Y', 'approved', T(1)) },
        { x: knight('X', 'uid-e', T(8), { claimId: 'xa' }), y: knight('Y', 'uid-e', T(1), { claimId: 'y' }) },
      );
      for (const m of both(s3, state({}, {}, T(0)))) {
        expect(m.knights.x.ownerUid).toBe('uid-e');
        expect(m.knights.y.ownerUid).toBe('');
        expect(m.claims.y.status).toBe('pending');
        expect(m.claims.xa.status).toBe('approved');
      }
    });

    it('a stale record of a revoked binding does not restore cleared tweaks after the same account is re-approved', async () => {
      const backend = new MemoryPlayerKnightsBackend();
      const store = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
      const first = await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'Back', knightId: null });
      await store.saveAdjust({ uid: 'uid-a', adjust: { schema: 1, overrides: { redNormalVote: 0.6 } } });
      const before = JSON.parse(JSON.stringify(store.getState()));
      await store.revokeClaim({ claimId: first.ok ? first.data.id : '', adminEmail: 'admin@example.com' });
      const again = await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'Back', knightId: null });
      expect(again.ok && again.data.status).toBe('pending');
      await store.reviewClaim({ claimId: again.ok ? again.data.id : '', decision: 'approved', adminEmail: 'admin@example.com' });
      expect(store.getApprovedKnightByUid('uid-a')?.adjust).toEqual({ schema: 1 });
      // The stale instance still serves the old binding and saves another tweak later.
      const stale = JSON.parse(JSON.stringify(before));
      for (const k of Object.values(stale.knights) as Array<{ updatedAt: string; adjust: unknown }>) {
        k.updatedAt = '2999-01-01T00:00:00.000Z';
        k.adjust = { schema: 1, overrides: { redNormalVote: 0.9 } };
      }
      for (const m of both(store.getState(), stale)) {
        expect(m.knights.back.ownerUid).toBe('uid-a');
        expect(m.knights.back.adjust).toEqual({ schema: 1 });
        expect(m.knights.back.history).toEqual([]);
      }
    });

    it('revoke, then admin re-approval: an unseen duplicate auto-approval is revoked and its old tweaks stay cleared', () => {
      const aSide = state(
        {
          c1: claim('c1', 'uid-a', 'Re', 'rejected', T(5), 'admin@example.com', { rev: 2 }),
          c3: claim('c3', 'uid-a', 'Re', 'approved', T(7), 'admin@example.com', { rev: 1 }),
        },
        { re: knight('Re', 'uid-a', T(7), { claimId: 'c3' }) },
      );
      const staleB = state(
        { c1: claim('c1', 'uid-a', 'Re', 'approved', T(1), 'auto', { rev: 1 }), c2: claim('c2', 'uid-a', 'Re', 'approved', T(2), 'auto', { rev: 1 }) },
        { re: knight('Re', 'uid-a', T(9), { claimId: 'c2', adjust: { schema: 1, overrides: { redNormalVote: 0.6 } } }) },
      );
      for (const m of both(aSide, staleB)) {
        expect(m.knights.re.ownerUid).toBe('uid-a');
        expect(m.knights.re.claimId).toBe('c3');
        expect(m.knights.re.adjust).toEqual({ schema: 1 });
        expect(m.claims.c2.status).toBe('rejected');
        expect(m.claims.c2.reviewedBy).toBe('admin@example.com');
        expect(m.claims.c3.status).toBe('approved');
      }
    });

    it('voiding a duplicate copies one rejection deterministically, whichever side is merged first', () => {
      const one = state({ r1: claim('r1', 'uid-a', 'Two', 'rejected', T(4), 'admin1@example.com', { rev: 1 }) }, {});
      const two = state(
        { r2: claim('r2', 'uid-a', 'Two', 'rejected', T(3), 'admin2@example.com', { rev: 1 }), d: claim('d', 'uid-a', 'Two', 'approved', T(1), 'auto', { rev: 1 }) },
        { two: knight('Two', 'uid-a', T(1), { claimId: 'd' }) },
      );
      const [m1, m2] = both(one, two);
      expect(m1.claims.d).toEqual(m2.claims.d);
      expect(m1.claims.d.status).toBe('rejected');
      expect(m1.claims.d.reviewedBy).toBe('admin2@example.com');
      expect(m1.knights.two).toEqual(m2.knights.two);
      // A legacy rejection without a reviewer does not leave 'auto' on the voided claim.
      const legacy = state({ r: { ...claim('r', 'uid-b', 'Leg', 'rejected', T(2)), reviewedBy: undefined, reviewedAt: undefined } }, {});
      const dupe = state({ e: claim('e', 'uid-b', 'Leg', 'approved', T(1)) }, { leg: knight('Leg', 'uid-b', T(1), { claimId: 'e' }) });
      for (const m of both(legacy, dupe)) {
        expect(m.claims.e.status).toBe('rejected');
        expect(m.claims.e.reviewedBy).toBeUndefined();
        expect(m.knights.leg.ownerUid).toBe('');
      }
    });

    it('merging plain JSON objects never reads prototype keys for IDs like __proto__ or constructor', () => {
      for (const id of ['__proto__', 'constructor', 'toString']) {
        const withTomb = JSON.parse(`{"version":1,"updatedAt":"${T(1)}","claims":{},"knights":{"${id}":{"playerId":"${id}","knightId":null,"ownerUid":"","adjust":{"schema":1},"updatedAt":"${T(1)}","history":[]}}}`);
        const empty = JSON.parse(`{"version":1,"updatedAt":"${T(0)}","claims":{},"knights":{}}`);
        for (const m of both(withTomb, empty)) {
          expect(Object.prototype.hasOwnProperty.call(m.knights, id)).toBe(true);
          expect(m.knights[id].playerId).toBe(id);
          expect(m.knights[id].ownerUid).toBe('');
          expect(Object.keys(m.knights)).toEqual([id]);
        }
      }
    });

    it('an unseen pending claim of another account turns a racing auto-approval into an admin decision', () => {
      const oldSide = state({ p: claim('p', 'uid-alice', 'Race2', 'pending', T(1)) }, {});
      const newSide = state({ b: claim('b', 'uid-bob', 'Race2', 'approved', T(2), 'auto', { rev: 1 }) }, { race2: knight('Race2', 'uid-bob', T(2), { claimId: 'b' }) });
      const [m1, m2] = both(oldSide, newSide);
      for (const m of [m1, m2]) {
        expect(m.knights.race2.ownerUid).toBe('');
        expect(m.claims.b.status).toBe('pending');
        expect(m.claims.p.status).toBe('pending');
      }
      // Same inputs give the same result whichever order (and whenever) they are merged.
      expect(m1.claims).toEqual(m2.claims);
      expect(m1.knights).toEqual(m2.knights);
      // Both claims are marked as merge-demoted, so neither is auto-approved later.
      expect(m1.claims.p.demotedAt).toBeDefined();
      expect(m1.claims.b.demotedAt).toBeDefined();
    });

    it('after the admin rejects the racing auto-approval, a restart does not auto-approve the other contested claim', async () => {
      const oldSide = state({ p: claim('p', 'uid-alice', 'Race3', 'pending', T(1)) }, {});
      const newSide = state({ b: claim('b', 'uid-bob', 'Race3', 'approved', T(2), 'auto', { rev: 1 }) }, { race3: knight('Race3', 'uid-bob', T(2), { claimId: 'b' }) });
      const backend = new MemoryPlayerKnightsBackend();
      await backend.save(mergePlayerKnightsStates(oldSide, newSide), null);
      const admin = new PlayerKnightsStore(backend, { warn: vi.fn(), info: vi.fn() }, { autoApprove: true });
      await admin.ready();
      expect(admin.getAllClaims().find((c) => c.id === 'p')?.status).toBe('pending');
      const rej = await admin.reviewClaim({ claimId: 'b', decision: 'rejected', adminEmail: 'admin@example.com' });
      expect(rej.ok).toBe(true);
      const restarted = new PlayerKnightsStore(backend, { warn: vi.fn(), info: vi.fn() }, { autoApprove: true });
      await restarted.ready();
      expect(restarted.getAllClaims().find((c) => c.id === 'p')?.status).toBe('pending');
      expect(restarted.getKnightByPlayerId('Race3')).toBeNull();
    });

    it('refuses new claims while the stored state could not be read, and reads it again later', async () => {
      const backend = new MemoryPlayerKnightsBackend();
      const seed = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
      await seed.submitClaim({ uid: 'uid-owner', displayName: 'O', playerId: 'Taken2', knightId: null });
      let fail = true;
      const load = backend.load.bind(backend);
      backend.load = async () => { if (fail) throw new Error('offline'); return load(); };
      const store = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
      const res = await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'Taken2', knightId: null });
      expect(res.ok).toBe(false);
      expect(!res.ok && res.code).toBe('unavailable');
      expect(store.getAllClaims()).toEqual([]);
      // The stored owner is untouched; after the retry interval the state is read again.
      fail = false;
      const realNow = Date.now();
      const spy = vi.spyOn(Date, 'now').mockReturnValue(realNow + 31_000);
      try {
        const again = await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'Taken2', knightId: null });
        expect(!again.ok && again.code).toBe('already_claimed');
        expect(store.getKnightByPlayerId('Taken2')?.ownerUid).toBe('uid-owner');
      } finally {
        spy.mockRestore();
      }
    });

    it('GitHub: a 404 for the whole repo or a file too large to inline is a read failure, not an empty state', async () => {
      const cfg = { token: 'tok', repo: 'owner/private-repo', branch: 'main', path: PLAYER_KNIGHTS_PATH, api: 'https://api.github.com' };
      const lostAccess = vi.fn(async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
      await expect(new GitHubPlayerKnightsBackend(cfg, lostAccess).load()).rejects.toThrow();
      const store = new PlayerKnightsStore(new GitHubPlayerKnightsBackend(cfg, lostAccess), quietLogger(), { autoApprove: true });
      const res = await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'Gh', knightId: null });
      expect(!res.ok && res.code).toBe('unavailable');
      // File genuinely missing (repo readable): an empty state.
      const noFile = vi.fn(async (url: string | URL | Request) => new Response('{}', { status: String(url).includes('/contents/') ? 404 : 200 })) as unknown as typeof fetch;
      expect(await new GitHubPlayerKnightsBackend(cfg, noFile).load()).toBeNull();
      // Configured branch missing (repo readable): also a read failure.
      const noBranch = vi.fn(async (url: string | URL | Request) => new Response('{}', { status: String(url).includes('/contents/') || String(url).includes('/branches/') ? 404 : 200 })) as unknown as typeof fetch;
      await expect(new GitHubPlayerKnightsBackend(cfg, noBranch).load()).rejects.toThrow();
      const branchStore = new PlayerKnightsStore(new GitHubPlayerKnightsBackend(cfg, noBranch), quietLogger(), { autoApprove: true });
      const res2 = await branchStore.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'Gh', knightId: null });
      expect(!res2.ok && res2.code).toBe('unavailable');
      // Over 1 MB GitHub gives no inline content: the raw content is read instead (#679); if that fails it is a read failure.
      const tooLarge = (rawStatus: number): typeof fetch => vi.fn(async (_url: string | URL | Request, init?: RequestInit) => (
        String((init?.headers as Record<string, string>).Accept).includes('raw')
          ? new Response(JSON.stringify({ version: 1, updatedAt: '2026-12-01T00:00:00.000Z', claims: {}, knights: {} }), { status: rawStatus })
          : new Response(JSON.stringify({ sha: 'sha-big', content: '', encoding: 'none' }), { status: 200 })
      )) as unknown as typeof fetch;
      await expect(new GitHubPlayerKnightsBackend(cfg, tooLarge(500)).load()).rejects.toThrow();
      expect((await new GitHubPlayerKnightsBackend(cfg, tooLarge(200)).load())?.version).toBe('sha-big');
    });

    it('a revoked knight does not fall back to the practice layer synced into its shipped profile', async () => {
      const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger(), { autoApprove: true });
      // Never on the website: the shipped profile decides.
      expect(store.liveOverlayFor('k-other', 'AI騎士_Other')).toBeNull();
      const sub = await store.submitClaim({ uid: 'uid-r', displayName: 'r', playerId: 'Rev', knightId: 'k-rev' });
      expect(sub.ok).toBe(true);
      expect(store.liveOverlayFor('k-rev', 'AI騎士_Rev')).toMatchObject({ practice: null });
      const claimId = store.getClaimsByUid('uid-r')[0].id;
      expect((await store.revokeClaim({ claimId, adminEmail: 'admin@example.com' })).ok).toBe(true);
      // Revoked: still an explicit "no practice layer", by knight ID or by player ID.
      expect(store.liveOverlayFor('k-rev', 'AI騎士_Rev')).toEqual({ practice: null });
      expect(store.liveOverlayFor('k-unknown', 'AI騎士_rev')).toEqual({ practice: null });
      // The daily GitHub sync is told to drop the synced layer of a GitHub-linked knight that has no owner now.
      expect(buildPublicKnightsPayload(store.getState(), { practiceKnightIds: new Set(['k-rev']) }).unbound).toEqual(['k-rev']);
      expect(buildPublicKnightsPayload(store.getState()).unbound).toBeUndefined();
    });

    it('a claim that was contested when submitted stays for the admin after the other side is rejected and the server restarts', async () => {
      const backend = new MemoryPlayerKnightsBackend();
      const store = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
      const first = await store.submitClaim({ uid: 'uid-a', displayName: 'a', playerId: 'Both', knightId: null });
      expect(first.ok && first.data.status).toBe('approved');
      if (!first.ok) return;
      expect((await store.revokeClaim({ claimId: first.data.id, adminEmail: 'admin@example.com' })).ok).toBe(true);
      const again = await store.submitClaim({ uid: 'uid-a', displayName: 'a', playerId: 'Both', knightId: null });
      const other = await store.submitClaim({ uid: 'uid-b', displayName: 'b', playerId: 'Both', knightId: null });
      expect(again.ok && again.data.status).toBe('pending');
      expect(other.ok && other.data.status).toBe('pending');
      if (!again.ok || !other.ok) return;
      expect((await store.reviewClaim({ claimId: again.data.id, decision: 'rejected', adminEmail: 'admin@example.com' })).ok).toBe(true);
      const restarted = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
      await restarted.ready();
      expect(restarted.getAllClaims().find((c) => c.id === other.data.id)?.status).toBe('pending');
      expect(restarted.getKnightByPlayerId('Both')).toBeNull();
      // The admin can still approve it.
      expect((await restarted.reviewClaim({ claimId: other.data.id, decision: 'approved', adminEmail: 'admin@example.com' })).ok).toBe(true);
      expect(restarted.getKnightByPlayerId('Both')?.ownerUid).toBe('uid-b');
    });

    it('a claim left pending by the startup pass because of a conflict stays for the admin after the other side is rejected and the server restarts', async () => {
      const backend = new MemoryPlayerKnightsBackend();
      const manual = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: false });
      const a = await manual.submitClaim({ uid: 'uid-a', displayName: 'a', playerId: 'Shared', knightId: null });
      const b = await manual.submitClaim({ uid: 'uid-b', displayName: 'b', playerId: 'Shared', knightId: null });
      if (!a.ok || !b.ok) throw new Error('submit failed');
      const first = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
      await first.ready();
      expect(first.getAllClaims().find((c) => c.id === a.data.id)?.status).toBe('pending');
      expect(first.getAllClaims().find((c) => c.id === b.data.id)?.status).toBe('pending');
      expect((await first.reviewClaim({ claimId: a.data.id, decision: 'rejected', adminEmail: 'admin@example.com' })).ok).toBe(true);
      const restarted = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
      await restarted.ready();
      expect(restarted.getAllClaims().find((c) => c.id === b.data.id)?.status).toBe('pending');
      expect(restarted.getKnightByPlayerId('Shared')).toBeNull();
      // The admin can still approve it.
      expect((await restarted.reviewClaim({ claimId: b.data.id, decision: 'approved', adminEmail: 'admin@example.com' })).ok).toBe(true);
      expect(restarted.getKnightByPlayerId('Shared')?.ownerUid).toBe('uid-b');
    });

    it('startup migration resolves the official knight like a manual approval', async () => {
      const backend = new MemoryPlayerKnightsBackend();
      const manual = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: false });
      await manual.submitClaim({ uid: 'uid-k', displayName: 'k', playerId: 'Shipped', knightId: null });
      const auto = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true, resolveKnightId: (pid) => (pid === 'Shipped' ? 'AI騎士_Shipped_01' : null) });
      await auto.ready();
      expect(auto.getApprovedKnightByUid('uid-k')?.knightId).toBe('AI騎士_Shipped_01');
    });

    it('a practice fit started for a revoked binding is not saved on the next knight of the same account', async () => {
      const run = { ranAt: T(9), games: 5, decisions: 5, heldN: 1, heldCurrent: 0, heldNew: 1, changed: true, changes: [] };
      const layer = { roles: { merlin: { merlinNormalVote: 0 } } };
      for (const nextId of ['FitB', 'FitA']) {
        const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), quietLogger(), { autoApprove: true });
        const first = await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: 'FitA', knightId: null });
        await store.setPracticeEnabled({ uid: 'uid-a', enabled: true });
        const started = store.getApprovedKnightByUid('uid-a')!;
        const generation = started.practice!.generation;
        const binding = practiceBindingOf(started);
        await store.revokeClaim({ claimId: first.ok ? first.data.id : '', adminEmail: 'admin@example.com' });
        if (nextId === 'FitA') {
          // Same ID again: re-claim goes to the admin, who approves it.
          const again = await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: nextId, knightId: null });
          await store.reviewClaim({ claimId: again.ok ? again.data.id : '', decision: 'approved', adminEmail: 'admin@example.com' });
        } else {
          expect((await store.submitClaim({ uid: 'uid-a', displayName: 'A', playerId: nextId, knightId: null })).ok).toBe(true);
        }
        await store.setPracticeEnabled({ uid: 'uid-a', enabled: true });
        expect(store.getApprovedKnightByUid('uid-a')!.practice!.generation).toBe(generation);
        const late = await store.savePracticeRun({ uid: 'uid-a', generation, binding, run, layer });
        expect(!late.ok && late.code).toBe('stale');
        expect(store.getApprovedKnightByUid('uid-a')?.practice?.layer).toBeUndefined();
        // The current binding still saves.
        const cur = store.getApprovedKnightByUid('uid-a')!;
        expect((await store.savePracticeRun({ uid: 'uid-a', generation, binding: practiceBindingOf(cur), run, layer })).ok).toBe(true);
      }
    });

    it('player IDs such as __proto__ and constructor are stored, persisted and merged like any other ID', async () => {
      const backend = new MemoryPlayerKnightsBackend();
      const store = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
      const ids = ['__proto__', 'constructor', 'toString'];
      for (const [i, playerId] of ids.entries()) {
        const res = await store.submitClaim({ uid: `uid-${i}`, displayName: `p${i}`, playerId, knightId: null });
        expect(res.ok && res.data.status).toBe('approved');
        expect(store.getApprovedKnightByUid(`uid-${i}`)?.playerId).toBe(playerId);
        expect(store.getKnightByPlayerId(playerId)?.ownerUid).toBe(`uid-${i}`);
      }
      expect(store.getPublicPayload(new Set()).knights.map((k) => k.playerId).sort()).toEqual([...ids].sort());
      const reloaded = new PlayerKnightsStore(backend, quietLogger(), { autoApprove: true });
      await reloaded.ready();
      for (const [i, playerId] of ids.entries()) expect(reloaded.getKnightByPlayerId(playerId)?.ownerUid).toBe(`uid-${i}`);
      const merged = mergePlayerKnightsStates(JSON.parse(JSON.stringify(store.getState())), reloaded.getState());
      expect(buildPublicKnightsPayload(merged).knights).toHaveLength(3);
      // A claim ID that looks like a prototype key is just "not found".
      expect((await store.revokeClaim({ claimId: '__proto__', adminEmail: 'admin@example.com' })).ok).toBe(false);
      expect((await store.reviewClaim({ claimId: 'constructor', decision: 'approved', adminEmail: 'admin@example.com' })).ok).toBe(false);
    });
  });
});
