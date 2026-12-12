import express from 'express';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { knightTuningOverrides, listKnights, setLiveKnightAdjustProvider } from '../arena/knights';
import { fakePracticeRecord } from './fixtures/practiceRecord';
import type { PracticeGameSummary, PracticeHistoryStore, StoredPracticeGame } from '../practice/PracticeHistoryStore';
import { summarizeRecord } from '../practice/PracticeHistoryStore';
import { createKnightsRouter } from '../routes/knights';
import { buildPublicKnightsPayload, MemoryPlayerKnightsBackend, PlayerKnightsStore } from '../services/playerKnightsStore';
import { practiceRefitRunning, PRACTICE_REFIT_COOLDOWN_MS, resetPracticeTrainingForTests } from '../services/practiceKnightTraining';
import type { AccountRecord } from '../services/githubAuthAccounts';

const SECRET = 'test-practice-knight-secret';
const token = (sub: string): string => sign({ sub, displayName: sub, provider: 'email' }, SECRET, { expiresIn: '1h' });
const account = (userId: string, primaryEmail: string): AccountRecord => ({
  userId, accountName: userId, primaryEmail, emails: [primaryEmail], emailsVerified: [primaryEmail], displayName: userId, photoUrl: null,
});

/** 假的「我的練習局」：玩家欄 = `k:` ＋ 帳號。 */
class FakeHistory {
  games = new Map<string, StoredPracticeGame>();
  reads = 0;
  ownerKeyOf(uid: string): string { return `k:${uid}`; }
  add(uid: string, rec = fakePracticeRecord(`PRACTICE-${this.games.size}`), ownerOverride?: string): void {
    this.games.set(rec.gameId, { record: rec, ownerKey: ownerOverride ?? this.ownerKeyOf(uid), tokenHash: 'x' });
  }
  /** 列表照「玩家欄」篩；`listedAs` 讓一局假裝在某人的列表裡（測試第二道檢查）。 */
  listedAs = new Map<string, string>();
  async list(ownerKey: string | null): Promise<PracticeGameSummary[]> {
    return [...this.games.values()]
      .filter((g) => (this.listedAs.get(g.record.gameId) ?? g.ownerKey) === ownerKey)
      .map((g) => summarizeRecord(g.record));
  }
  async get(gameId: string): Promise<StoredPracticeGame | null> {
    this.reads += 1;
    return this.games.get(gameId) ?? null;
  }
}

function setup(opts: { pause?: () => Promise<void> } = {}) {
  const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), undefined, { autoApprove: false });
  const history = new FakeHistory();
  const clock = { now: Date.parse('2026-12-03T10:00:00.000Z') };
  const app = express();
  app.use(express.json());
  app.use('/api/knights', createKnightsRouter({
    store,
    disableRateLimit: true,
    auth: {
      jwtSecret: SECRET,
      findAccountByUserId: async (uid) => ({
        'uid-admin': account('uid-admin', 'L12203685@gmail.com'),
        'uid-alice': account('uid-alice', 'alice@example.com'),
        'uid-bob': account('uid-bob', 'bob@example.com'),
      } as Record<string, AccountRecord>)[uid] ?? null,
    },
    findFidelity: () => null,
    practice: {
      history: () => history as unknown as PracticeHistoryStore,
      now: () => clock.now,
      pause: opts.pause ?? (async () => undefined),
    },
  }));
  return { app, store, history, clock };
}

async function claimAndApprove(app: express.Express, uid: string, playerId: string): Promise<void> {
  const claim = await request(app).post('/api/knights/claim').set('Authorization', `Bearer ${token(uid)}`).send({ playerId });
  expect(claim.status).toBe(201);
  const review = await request(app)
    .post(`/api/knights/admin/claims/${claim.body.claim.id as string}/review`)
    .set('Authorization', `Bearer ${token('uid-admin')}`)
    .send({ decision: 'approved' });
  expect(review.status).toBe(200);
}

async function refitAndWait(app: express.Express, uid: string): Promise<request.Response> {
  const res = await request(app).post('/api/knights/me/practice/refit').set('Authorization', `Bearer ${token(uid)}`);
  if (res.status === 202) await vi.waitFor(() => expect(practiceRefitRunning(uid)).toBe(false), { timeout: 60_000, interval: 20 });
  return res;
}

afterEach(() => {
  setLiveKnightAdjustProvider(null);
  resetPracticeTrainingForTests();
});

describe('「用我的練習局訓練我的 AI騎士」— opt-in and ownership', () => {
  it('is off by default and only the approved owner can turn it on', async () => {
    const { app } = setup();
    await claimAndApprove(app, 'uid-alice', 'ED');
    const me = await request(app).get('/api/knights/me').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(me.status).toBe(200);
    expect(me.body.knight.practice.enabled).toBe(false);
    expect(me.body.knight.practice.layer).toBeNull();

    // 沒打開不能更新。
    const early = await request(app).post('/api/knights/me/practice/refit').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(early.status).toBe(400);
    expect(early.body.code).toBe('not_enabled');

    // 沒有騎士的帳號、沒登入：都不行。
    const bob = await request(app).put('/api/knights/me/practice').set('Authorization', `Bearer ${token('uid-bob')}`).send({ enabled: true });
    expect(bob.status).toBe(403);
    const anon = await request(app).put('/api/knights/me/practice').send({ enabled: true });
    expect(anon.status).toBe(401);
    const guest = await request(app)
      .put('/api/knights/me/practice')
      .set('Authorization', `Bearer ${sign({ sub: 'uid-alice', displayName: 'g', provider: 'guest' }, SECRET)}`)
      .send({ enabled: true });
    expect(guest.status).toBe(401);
    const bad = await request(app).put('/api/knights/me/practice').set('Authorization', `Bearer ${token('uid-alice')}`).send({ enabled: 'yes' });
    expect(bad.status).toBe(400);

    const on = await request(app).put('/api/knights/me/practice').set('Authorization', `Bearer ${token('uid-alice')}`).send({ enabled: true });
    expect(on.status).toBe(200);
    expect(on.body.practice.enabled).toBe(true);
  });

  it('uses only this account’s own practice games, with a cooldown', async () => {
    const { app, store, history, clock } = setup();
    await claimAndApprove(app, 'uid-alice', 'ED');
    await request(app).put('/api/knights/me/practice').set('Authorization', `Bearer ${token('uid-alice')}`).send({ enabled: true });
    for (let i = 0; i < 4; i++) history.add('uid-alice');
    for (let i = 0; i < 5; i++) history.add('uid-bob');
    // 一局被列在 Alice 的列表裡，但存的玩家欄是 Bob：不能用。
    history.add('uid-bob', fakePracticeRecord('PRACTICE-SNEAK'));
    history.listedAs.set('PRACTICE-SNEAK', history.ownerKeyOf('uid-alice'));

    const first = await refitAndWait(app, 'uid-alice');
    expect(first.status).toBe(202);
    let rec = store.getApprovedKnightByUid('uid-alice')!;
    expect(rec.practice?.last?.note).toBe('tooFewGames');
    expect(rec.practice?.last?.games).toBe(4); // Bob 的 5 局、偷塞的 1 局都沒算
    expect(rec.practice?.layer).toBeUndefined();

    // 練習局不夠：10 分鐘內不能再按。
    const again = await request(app).post('/api/knights/me/practice/refit').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(again.status).toBe(429);
    expect(again.body.code).toBe('cooldown');

    for (let i = 0; i < 6; i++) history.add('uid-alice', fakePracticeRecord(`PRACTICE-A${i}`, i % 2 ? 2 : 3));
    clock.now += 11 * 60 * 1000;
    const second = await refitAndWait(app, 'uid-alice');
    expect(second.status).toBe(202);
    rec = store.getApprovedKnightByUid('uid-alice')!;
    expect(rec.practice?.last?.note).toBeUndefined();
    expect(rec.practice?.last?.games).toBe(10);
    expect(rec.practice?.last?.decisions).toBeGreaterThan(0);

    // 真的擬合過：6 小時內不能再按。
    clock.now += PRACTICE_REFIT_COOLDOWN_MS - 60_000;
    const third = await request(app).post('/api/knights/me/practice/refit').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(third.status).toBe(429);
    clock.now += 2 * 60_000;
    expect((await refitAndWait(app, 'uid-alice')).status).toBe(202);
  }, 120_000);

  it('沒打完的練習局不進訓練：不算局數、不佔上限、不重播', async () => {
    const { app, store, history } = setup();
    await claimAndApprove(app, 'uid-alice', 'ED');
    await request(app).put('/api/knights/me/practice').set('Authorization', `Bearer ${token('uid-alice')}`).send({ enabled: true });
    for (let i = 0; i < 4; i++) history.add('uid-alice', fakePracticeRecord(`PRACTICE-F${i}`));
    // 未完成的：有勝負欄位也一樣被排除（以 status 為準）。
    for (let i = 0; i < 5; i++) history.add('uid-alice', { ...fakePracticeRecord(`PRACTICE-U${i}`), status: 'unfinished', unfinishedReason: 'idle' });
    const res = await refitAndWait(app, 'uid-alice');
    expect(res.status).toBe(202);
    const rec = store.getApprovedKnightByUid('uid-alice')!;
    expect(rec.practice?.last?.note).toBe('tooFewGames');
    expect(rec.practice?.last?.games).toBe(4);
    expect(rec.practice?.layer).toBeUndefined();
    // 未完成的連讀都沒讀（列表就排除了）。
    expect(history.reads).toBe(4);
  }, 120_000);

  it('public payload carries only the switch values, only for GitHub-bound knights; turning off clears them', async () => {
    const { app, store } = setup();
    await claimAndApprove(app, 'uid-alice', 'ED');
    await request(app).put('/api/knights/me/practice').set('Authorization', `Bearer ${token('uid-alice')}`).send({ enabled: true });
    const generation = store.getApprovedKnightByUid('uid-alice')!.practice!.generation;
    const saved = await store.savePracticeRun({
      uid: 'uid-alice',
      generation,
      run: { ranAt: '2026-12-03T10:00:00.000Z', games: 12, decisions: 90, heldN: 40, heldCurrent: 20, heldNew: 24, changed: true, changes: ['梅林第 3 局起約 100% 的票照自己看到的紅投（比較明顯）'] },
      layer: { roles: { merlin: { merlinNormalVote: 0 }, loyal: { notAKnob: 1 } as never } },
    });
    expect(saved.ok).toBe(true);
    const rec = store.getApprovedKnightByUid('uid-alice')!;
    expect(rec.practice?.layer).toBeUndefined(); // 有不在白名單的開關：整份不收
    await store.savePracticeRun({
      uid: 'uid-alice',
      generation,
      run: { ranAt: '2026-12-03T10:00:00.000Z', games: 12, decisions: 90, heldN: 40, heldCurrent: 20, heldNew: 24, changed: true, changes: ['x'] },
      layer: { roles: { merlin: { merlinNormalVote: 0 } } },
    });
    const knightId = store.getApprovedKnightByUid('uid-alice')!.knightId;
    expect(knightId).not.toBeNull();
    // 沒綁 GitHub：公開資料不放練習層（只在網站的對局用）。
    expect(buildPublicKnightsPayload(store.getState()).knights[0].practice).toBeUndefined();
    expect(store.getPublicPayload(new Set(['knight-someone-else'])).knights[0].practice).toBeUndefined();
    const bound = new Set([knightId as string]);
    expect(store.getPublicPayload(bound).knights[0].practice).toBeDefined();
    const pub = buildPublicKnightsPayload(store.getState(), { practiceKnightIds: bound });
    expect(pub.knights[0].practice).toEqual({ fittedAt: '2026-12-03T10:00:00.000Z', games: 12, decisions: 90, roles: { merlin: { merlinNormalVote: 0 } } });
    const text = JSON.stringify(pub);
    expect(text).not.toContain('uid-alice');
    expect(text).not.toContain('heldNew');
    expect(text).not.toContain('changes');

    const off = await request(app).put('/api/knights/me/practice').set('Authorization', `Bearer ${token('uid-alice')}`).send({ enabled: false });
    expect(off.status).toBe(200);
    expect(off.body.practice.enabled).toBe(false);
    expect(off.body.practice.layer).toBeNull();
    expect(buildPublicKnightsPayload(store.getState(), { practiceKnightIds: bound }).knights[0].practice).toBeUndefined();
    // 關掉以後送來的結果不存。
    const late = await store.savePracticeRun({ uid: 'uid-alice', generation, run: { ranAt: 'x', games: 1, decisions: 1, heldN: 0, heldCurrent: 0, heldNew: 0, changed: true, changes: [] }, layer: { roles: { merlin: { merlinNormalVote: 0 } } } });
    expect(late.ok).toBe(false);
  });

  it('live games: the site practice layer sits between Layer 1 and Layer 2; null turns it off', () => {
    const k = listKnights().find((x) => x.id !== 'baike' && x.profile);
    expect(k).toBeDefined();
    if (!k) return;
    setLiveKnightAdjustProvider((id) => (id === k.id ? { practice: { roles: { merlin: { merlinNormalVote: 0.25 } } } } : null));
    expect(knightTuningOverrides(k.id, 'merlin', 'good').merlinNormalVote).toBe(0.25);
    setLiveKnightAdjustProvider((id) => (id === k.id ? { roles: { merlin: { merlinNormalVote: 0.75 } }, practice: { roles: { merlin: { merlinNormalVote: 0.25 } } } } : null));
    expect(knightTuningOverrides(k.id, 'merlin', 'good').merlinNormalVote).toBe(0.75);
    const fromProfile = knightTuningOverrides(k.id, 'merlin', 'good');
    setLiveKnightAdjustProvider((id) => (id === k.id ? { practice: null } : null));
    expect(knightTuningOverrides(k.id, 'merlin', 'good').merlinNormalVote).toBe(k.profile?.roles?.merlin?.merlinNormalVote);
    expect(fromProfile).toBeDefined();
  });
});

describe('「用我的練習局訓練我的 AI騎士」— withdrawn consent during a refit', () => {
  /** 讓擬合停在重播的第一步，等測試放行。 */
  function gate(): { pause: () => Promise<void>; reached: () => boolean; release: () => void } {
    let hit = false;
    let open!: () => void;
    const opened = new Promise<void>((resolve) => { open = resolve; });
    return {
      pause: async () => { hit = true; await opened; },
      reached: () => hit,
      release: () => open(),
    };
  }

  async function startHeld(): Promise<{ app: express.Express; store: PlayerKnightsStore; g: ReturnType<typeof gate> }> {
    const g = gate();
    const { app, store, history } = setup({ pause: g.pause });
    await claimAndApprove(app, 'uid-alice', 'ED');
    await request(app).put('/api/knights/me/practice').set('Authorization', `Bearer ${token('uid-alice')}`).send({ enabled: true });
    for (let i = 0; i < 8; i++) history.add('uid-alice', fakePracticeRecord(`PRACTICE-R${i}`, i % 2 ? 2 : 3));
    const res = await request(app).post('/api/knights/me/practice/refit').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(res.status).toBe(202);
    await vi.waitFor(() => expect(g.reached()).toBe(true), { timeout: 10_000, interval: 10 });
    return { app, store, g };
  }

  const toggle = (app: express.Express, enabled: boolean): request.Test =>
    request(app).put('/api/knights/me/practice').set('Authorization', `Bearer ${token('uid-alice')}`).send({ enabled });

  it('start A → turn off → turn on again → A finishes: A is not written', async () => {
    const { app, store, g } = await startHeld();
    expect((await toggle(app, false)).status).toBe(200);
    expect((await toggle(app, true)).status).toBe(200);
    g.release();
    await vi.waitFor(() => expect(practiceRefitRunning('uid-alice')).toBe(false), { timeout: 60_000, interval: 20 });
    const rec = store.getApprovedKnightByUid('uid-alice')!;
    expect(rec.practice?.enabled).toBe(true);
    expect(rec.practice?.last).toBeUndefined();
    expect(rec.practice?.layer).toBeUndefined();
    expect(rec.practice?.fittedAt).toBeUndefined();
  }, 120_000);

  it('start A → turn off → A finishes: A is not written', async () => {
    const { app, store, g } = await startHeld();
    expect((await toggle(app, false)).status).toBe(200);
    g.release();
    await vi.waitFor(() => expect(practiceRefitRunning('uid-alice')).toBe(false), { timeout: 60_000, interval: 20 });
    const rec = store.getApprovedKnightByUid('uid-alice')!;
    expect(rec.practice?.enabled).toBe(false);
    expect(rec.practice?.last).toBeUndefined();
    expect(rec.practice?.layer).toBeUndefined();
  }, 120_000);
});
