/**
 * private repo 存檔共用的那一層（services/privateJsonStore.ts；#556）：換版交接時的舊資料、沒存到的改動、第一次就讀不到。
 * 不連網路：檔案是記憶體裡的，可以讓讀或寫失敗；時間用假的計時器。
 */
import express from 'express';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConceptStateStore, GitHubBackend } from '../bots/conceptDaily/store';
import { createKnightsRouter } from '../routes/knights';
import { createReplayQuizRouter } from '../routes/replayQuiz';
import { createSpotQuizRouter } from '../routes/spotQuiz';
import { AvatarStore, MemoryAvatarBackend, type AvatarBackend } from '../services/knightAvatar';
import { MemoryPlayerKnightsBackend, PlayerKnightsStore } from '../services/playerKnightsStore';
import { flushPrivateStores, PrivateJsonStore, privateStoresHealth } from '../services/privateJsonStore';
import { MemoryReplayQuizBackend, ReplayQuizService, ReplayQuizStore } from '../services/replayQuizService';
import { MemorySpotQuizBackend, SpotQuizService, SpotQuizStore } from '../services/spotQuizService';

const quiet = { warn: (): void => undefined };
const img = (s: string): Buffer => Buffer.from(s);
const SEC = 1_000;
const MIN = 60 * SEC;

/** 大家共用的一個檔案；讀或寫可以失敗，也記下什麼時候試著寫。 */
class FakeFile implements AvatarBackend {
  readonly name = 'fake';
  private readonly file = new MemoryAvatarBackend();
  loads = 0;
  readonly saveTimes: number[] = [];
  readable = true;
  writable = true;

  get saves(): number {
    return this.saveTimes.length;
  }

  async load(): ReturnType<AvatarBackend['load']> {
    this.loads += 1;
    if (!this.readable) throw new Error('state GET 503');
    return this.file.load();
  }

  async save(...args: Parameters<AvatarBackend['save']>): ReturnType<AvatarBackend['save']> {
    this.saveTimes.push(Date.now());
    return this.writable ? this.file.save(...args) : { ok: false, conflict: false };
  }

  /** 檔案裡現在有誰的頭貼。 */
  async players(): Promise<string[]> {
    const got = await this.file.load();
    return Object.values(got?.state.avatars ?? {}).filter((e) => e.jpegBase64 !== null).map((e) => e.playerId).sort();
  }
}

const shown = (s: AvatarStore): string[] => s.list().map((a) => a.entry.playerId).sort();
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

describe('時間相關（假的計時器）', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('換版：舊的一台關機前才寫的，新的一台不用等下一次寫入就換成新的', async () => {
    const file = new FakeFile();
    const old = new AvatarStore(file, quiet);
    await old.set('P1', 'u1', img('a'));
    const fresh = new AvatarStore(file, quiet);
    await fresh.ready();
    await pass(80 * SEC);
    await old.remove('P1', 'u1');
    await old.set('P2', 'u2', img('b'));
    const saves = file.saves;
    expect(shown(fresh)).toEqual(['P1']);
    await pass(10 * SEC);
    expect(shown(fresh)).toEqual(['P2']);
    expect(file.saves).toBe(saves);
  });

  it('換版：交接特別慢，第 5 分鐘再看一次；之後就不再讀', async () => {
    const file = new FakeFile();
    const old = new AvatarStore(file, quiet);
    const fresh = new AvatarStore(file, quiet);
    await old.ready();
    await fresh.ready();
    await pass(2 * MIN);
    await old.set('P1', 'u1', img('a'));
    expect(shown(fresh)).toEqual([]);
    await pass(3 * MIN);
    expect(shown(fresh)).toEqual(['P1']);
    const loads = file.loads;
    await pass(60 * MIN);
    expect(file.loads).toBe(loads);
  });

  it('再讀一次是合併：記憶體裡還沒存到的改動留著，最後兩邊的都在檔案裡', async () => {
    const file = new FakeFile();
    const old = new AvatarStore(file, quiet);
    const fresh = new AvatarStore(file, quiet);
    await old.set('P1', 'u1', img('a'));
    await fresh.ready();
    file.writable = false;
    await pass(SEC);
    await fresh.remove('P1', 'u1'); // 比檔案新、還沒存到
    await fresh.set('P3', 'u3', img('c'));
    await pass(80 * SEC);
    file.writable = true;
    await old.set('P2', 'u2', img('b'));
    await pass(10 * MIN);
    expect(shown(fresh)).toEqual(['P2', 'P3']);
    expect(await file.players()).toEqual(['P2', 'P3']);
  });

  it('沒存到的改動自己再試：30 秒開始、每次加倍、最久 5 分鐘一次；存到就停', async () => {
    const file = new FakeFile();
    const store = new AvatarStore(file, quiet);
    file.writable = false;
    await store.set('P1', 'u1', img('a'));
    await pass(60 * MIN);
    const at = file.saveTimes.map((t) => (t - file.saveTimes[0]) / SEC);
    expect(at.slice(0, 7)).toEqual([0, 30, 90, 210, 450, 750, 1050]);
    expect(at.length).toBeLessThanOrEqual(16);
    file.writable = true;
    await store.set('P2', 'u2', img('b')); // 存到了，之前的也一起
    expect(await file.players()).toEqual(['P1', 'P2']);
    file.writable = false;
    await store.set('P3', 'u3', img('c')); // 又沒存到：重新從 30 秒算起，不是等之前排的那次
    file.writable = true;
    await pass(30 * SEC);
    expect(await file.players()).toEqual(['P1', 'P2', 'P3']);
    const { saves } = file;
    await pass(60 * MIN);
    expect(file.saves).toBe(saves);
  });

  it('關機：還沒存到的再寫一次；寫不進去也馬上結束，不等下一次重試', async () => {
    const file = new FakeFile();
    const store = new AvatarStore(file, quiet);
    const { unsaved } = privateStoresHealth();
    file.writable = false;
    await store.set('P1', 'u1', img('a'));
    await flushPrivateStores(); // 假的時間沒有往前走，所以這裡沒有在等
    expect(await file.players()).toEqual([]);
    expect(privateStoresHealth().unsaved).toBe(unsaved + 1);
    file.writable = true;
    await flushPrivateStores();
    expect(await file.players()).toEqual(['P1']);
    expect(privateStoresHealth().unsaved).toBe(unsaved);
  });

  it('第一次就讀不到：不是空的——不收改動、不寫檔、不說「沒有」；讀到以後原本的還在', async () => {
    const file = new FakeFile();
    await new AvatarStore(file, quiet).set('P1', 'u1', img('a'));
    const { saves } = file;
    const { unreadable } = privateStoresHealth();
    file.readable = false;
    const store = new AvatarStore(file, quiet);
    expect(await store.ready()).toBe(false);
    expect(privateStoresHealth().unreadable).toBe(unreadable + 1);
    await expect(store.set('P2', 'u2', img('b'))).rejects.toThrow();
    await expect(store.remove('P1', 'u1')).rejects.toThrow();
    await flushPrivateStores();
    expect(file.saves).toBe(saves);

    // 30 秒內一直有人來問也不會每次都打 GitHub；沒有人問，時間到了自己再讀。
    const loads = file.loads;
    for (let i = 0; i < 20; i++) expect(await store.ready()).toBe(false);
    expect(file.loads).toBe(loads);
    file.readable = true;
    vi.setSystemTime(Date.now() - 1); // 計時器和時鐘可以差一點點
    await pass(30 * SEC);
    expect(shown(store)).toEqual(['P1']);
    expect(privateStoresHealth().unreadable).toBe(unreadable);
    await store.set('P2', 'u2', img('b'));
    expect(await file.players()).toEqual(['P1', 'P2']);
  });

  it('一直讀不到時越隔越久才再讀，好了以後還是會自己讀到', async () => {
    const file = new FakeFile();
    file.readable = false;
    const store = new AvatarStore(file, quiet);
    await store.ready();
    await pass(60 * MIN);
    expect(file.loads).toBeGreaterThan(5);
    expect(file.loads).toBeLessThanOrEqual(16);
    file.readable = true;
    await pass(5 * MIN);
    expect(store.isLoaded()).toBe(true);
  });

  it('騎士主檔也一樣：舊的一台最後存的調整，新的一台 90 秒後就用', async () => {
    const backend = new MemoryPlayerKnightsBackend();
    const old = new PlayerKnightsStore(backend, quiet, { autoApprove: true });
    await old.submitClaim({ uid: 'u1', displayName: 'U1', playerId: 'P1', knightId: 'k1' });
    const fresh = new PlayerKnightsStore(backend, quiet, { autoApprove: true });
    await fresh.ready();
    await pass(80 * SEC);
    expect((await old.saveAdjust({ uid: 'u1', adjust: { schema: 1, overrides: { redNormalVote: 0.7 } } })).ok).toBe(true);
    await pass(10 * SEC);
    expect(fresh.liveOverlayFor('k1', 'AI騎士_P1')).toMatchObject({ overrides: { redNormalVote: 0.7 } });
  });

  it('認領回「沒存到」、其實寫進去了（逾時）：收回以後照樣再試，30 秒後兩邊一致', async () => {
    const backend = new MemoryPlayerKnightsBackend();
    const save = backend.save.bind(backend);
    vi.spyOn(backend, 'save').mockImplementationOnce(async (...args) => {
      await save(...args);
      throw new Error('timeout');
    });
    const store = new PlayerKnightsStore(backend, quiet, { autoApprove: true });
    const claim = await store.submitClaim({ uid: 'u1', displayName: 'U1', playerId: 'P1', knightId: null });
    expect(claim.ok ? 'ok' : claim.code).toBe('persist_failed');
    expect(store.getApprovedKnightByUid('u1')).toBeNull();
    await pass(30 * SEC);
    expect(store.getApprovedKnightByUid('u1')?.playerId).toBe('P1');
  });
});

it('每一個存 private repo 的 store 都走同一層；健康檢查只有數字', () => {
  for (const s of [ConceptStateStore, AvatarStore, ReplayQuizStore, SpotQuizStore, PlayerKnightsStore]) {
    expect(s.prototype).toBeInstanceOf(PrivateJsonStore);
  }
  const health = privateStoresHealth();
  expect(Object.keys(health).sort()).toEqual(['readFailures', 'saveFailures', 'total', 'unreadable', 'unsaved']);
  expect(Object.values(health).every((n) => Number.isInteger(n))).toBe(true);
});

it('重試和再讀的計時器不會讓程序結束不了；每個請求都有期限', async () => {
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const file = new FakeFile();
  const store = new AvatarStore(file, quiet);
  file.writable = false;
  await store.set('P1', 'u1', img('a'));
  const mine = timers.mock.results.filter((_, i) => Number(timers.mock.calls[i][1]) >= 30 * SEC).map((r) => r.value as NodeJS.Timeout);
  expect(mine).toHaveLength(3); // 90 秒、5 分鐘、第一次重試
  expect(mine.some((t) => t.hasRef())).toBe(false);
  timers.mockRestore();
  file.writable = true;
  await store.flushNow();

  const signals: unknown[] = [];
  const github = new GitHubBackend(
    { token: 't', repo: 'o/private', branch: 'main', path: 'bot-state/x.json', api: 'https://api.example.test' },
    (async (_url: string, init: RequestInit) => {
      signals.push(init.signal);
      return new Response('{}', { status: init.method === 'PUT' ? 200 : 404 });
    }) as unknown as typeof fetch,
  );
  await github.load();
  await github.save({ version: 1, days: {}, sent: {}, messages: {} }, null);
  expect(signals.map((s) => s instanceof AbortSignal)).toEqual([true, true]);
});

describe('網站：存檔還讀不到 → 503，不拿空的資料回答', () => {
  const SECRET = 'test-private-json-store';
  const bearer = (uid: string): string => `Bearer ${sign({ sub: uid, displayName: uid, provider: 'email' }, SECRET, { expiresIn: '1h' })}`;
  const auth = {
    jwtSecret: SECRET,
    findAccountByUserId: async (uid: string) => ({ userId: uid, accountName: uid, primaryEmail: null, emails: [], emailsVerified: [], displayName: uid, photoUrl: null }),
  };
  const broken = async (): Promise<never> => { throw new Error('state GET 503'); };

  function app(knightsDown: boolean, quizDown: boolean): express.Express {
    const knights = new MemoryPlayerKnightsBackend();
    const replay = new MemoryReplayQuizBackend();
    const spot = new MemorySpotQuizBackend();
    if (knightsDown) knights.load = broken;
    if (quizDown) { replay.load = broken; spot.load = broken; }
    const store = new PlayerKnightsStore(knights, quiet);
    const common = { playerKnightsStore: store, auth, disableRateLimit: true };
    const a = express();
    a.use(express.json());
    a.use('/knights', createKnightsRouter({ store, avatarStore: new AvatarStore(new MemoryAvatarBackend(), quiet), auth, disableRateLimit: true, listKnights: () => [], findFidelity: () => null }));
    a.use('/replay', createReplayQuizRouter({ ...common, service: new ReplayQuizService({ store: new ReplayQuizStore(replay, quiet), loadDataset: () => null }) }));
    a.use('/spot', createSpotQuizRouter({ ...common, service: new SpotQuizService({ store: new SpotQuizStore(spot, quiet), loadDataset: () => null }) }));
    return a;
  }
  async function status(a: express.Express, method: 'get' | 'post' | 'put', path: string, body: object = {}): Promise<unknown[]> {
    const res = await request(a)[method](path).set('Authorization', bearer('u1')).send(method === 'get' ? undefined : body);
    return [res.status, res.body.code];
  }

  it('騎士庫讀不到：不說「還沒有騎士」「找不到這筆」；不用騎士庫的照常', async () => {
    const a = app(true, false);
    expect(await status(a, 'get', '/knights/public')).toEqual([503, 'unavailable']);
    expect(await status(a, 'get', '/knights/me')).toEqual([503, 'unavailable']);
    expect(await status(a, 'post', '/knights/claim', { playerId: 'P1' })).toEqual([503, 'unavailable']);
    expect(await status(a, 'put', '/knights/me/lines', { lines: {} })).toEqual([503, 'unavailable']);
    expect(await status(a, 'post', '/knights/admin/claims/x/review', { decision: 'approved' })).toEqual([503, 'unavailable']);
    expect(await status(a, 'get', '/spot/me/stats')).toEqual([503, 'unavailable']);
    expect(await status(a, 'get', '/knights/knobs')).toEqual([200, undefined]);
  });

  it('作答紀錄讀不到：不出題、不收答案，騎士頁照常', async () => {
    const a = app(false, true);
    expect(await status(a, 'get', '/spot/public/k1')).toEqual([503, 'unavailable']);
    expect(await status(a, 'post', '/spot/answer', { questionId: 'q' })).toEqual([503, 'unavailable']);
    expect(await status(a, 'get', '/replay/stats')).toEqual([503, 'unavailable']);
    expect(await status(a, 'get', '/knights/me')).toEqual([200, undefined]);
  });
});
