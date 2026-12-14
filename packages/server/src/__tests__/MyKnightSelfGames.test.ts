/**
 * 「讓我的 AI 打 10 局」（services/myKnightSelfGames.ts、practice/myKnightSelfPlay.ts）：
 * 一局的格式與可重現、存檔與保留、只列給本人、不進訓練、排程（整台一次一批、看完門檻、RSS 暫停、有真人時放慢）、API 路由。
 */
import { randomBytes } from 'node:crypto';
import express from 'express';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { replayGameFromPracticeRecord } from '../arena/practiceFit';
import {
  derivePracticeHistoryKey,
  hashPracticeHistoryToken,
  isMyKnightSelfRecord,
  MY_KNIGHT_SELF_KEEP,
  MY_KNIGHT_SELF_SOURCE,
  myKnightChangedCount,
  myKnightReviewKeys,
  myKnightUnviewedLines,
  PracticeHistoryStore,
  summarizeRecord,
  MY_KNIGHT_MAX_BRANCHES,
  MY_KNIGHT_MAX_DEPTH,
  myKnightLineOf,
  type MyKnightActionLogItem,
  type PracticeGameRecord,
} from '../practice/PracticeHistoryStore';
import { flagRowValues, type PracticeFlagRow } from '../practice/PracticeReportWriter';
import {
  MY_KNIGHT_AGENT_ID,
  MyKnightReplayError,
  MyKnightScenarioNotFound,
  MyKnightScenarioStopped,
  playMyKnightSelfGame,
  type MyKnightScript,
} from '../practice/myKnightSelfPlay';
import { createKnightsRouter } from '../routes/knights';
import {
  gateOf,
  getMyKnightSelfGame,
  heapLimitPct,
  markMyKnightSelfViewed,
  MY_KNIGHT_BATCH_SIZE,
  MY_KNIGHT_BG_MAX_WAITS,
  MY_KNIGHT_BG_WAIT_MS,
  MY_KNIGHT_BUSY_STEP_MS,
  MY_KNIGHT_RSS_MAX_WAITS,
  myKnightSelfBusy,
  myKnightSelfIdle,
  myKnightSelfStatus,
  resetMyKnightSelfForTests,
  reportRow,
  reviewMyKnightSelf,
  startMyKnightSelfBatch,
  type MyKnightSelfDeps,
} from '../services/myKnightSelfGames';
import { getForcedGcStats, HEAP_GC_AFTER_CHECKS, resetForcedGcForTests } from '../services/heapPressure';
import { MemoryPlayerKnightsBackend, PlayerKnightsStore } from '../services/playerKnightsStore';
import { compareOwnPractice } from '../practice/myKnightOwnCompare';
import { markOwnCompare, ownPracticeReportRow } from '../services/myKnightOwnPractice';
import type { AccountRecord } from '../services/githubAuthAccounts';
import { listKnights } from '../arena/knights';
import { FakeHistorySheets } from './fixtures/fakeHistorySheets';
import { fakePracticeRecord } from './fixtures/practiceRecord';

const SECRET = 'test-my-knight-self-secret';
const KEY = derivePracticeHistoryKey('test-jwt-secret');
const token = (sub: string): string => sign({ sub, displayName: sub, provider: 'email' }, SECRET, { expiresIn: '1h' });
const account = (userId: string, primaryEmail: string): AccountRecord => ({
  userId, accountName: userId, primaryEmail, emails: [primaryEmail], emailsVerified: [primaryEmail], displayName: userId, photoUrl: null,
});
const T0 = Date.UTC(2026, 11, 9, 4, 0);

/**
 * 快的假局（不跑引擎）：玩家騎士 3 步（投票、任務牌、派隊），完整動作紀錄只有騎士的步。
 * 給了 `script`（樹狀 if 世界線）→ 分歧那一步換成玩家的動作、多打一步投票、壞人贏。
 */
function fakeSelfGame(args: { gameId: string; seed: string; knightId: string; knightName: string; batch: { batchId: string; batchStartedAt: number; index: number; batchSize: number }; now?: () => number; script?: MyKnightScript }): PracticeGameRecord {
  const rec = fakePracticeRecord(args.gameId, 4);
  const at = (args.now ?? Date.now)();
  rec.endedAt = at;
  rec.startedAt = at - 1000;
  rec.seats = rec.seats.map((s) => ({ ...s, isBot: true, name: s.seat === 4 ? `${args.knightName}_01` : 'AI騎士_百科_01', knightId: s.seat === 4 ? args.knightId : 'baike', knightName: s.seat === 4 ? args.knightName : 'AI騎士_百科' }));
  const entry = (id: number, kind: 'team_vote' | 'quest_card' | 'team_propose', action: string): PracticeGameRecord['entries'][number] => ({
    id, at, round: id, attempt: 1, kind, botSeat: 4, botRole: 'loyal', botTeam: 'good', action, detail: {}, reason: `理由 ${id}`, source: 'agent',
  });
  rec.entries = [entry(1, 'team_vote', '贊成'), entry(2, 'quest_card', '出成功'), entry(3, 'team_propose', '派隊 1、4、5家')];
  let actionLog: MyKnightActionLogItem[] = [
    { d: 1, seat: 4, kind: 'team_vote', vote: true, e: 1 },
    { d: 2, seat: 4, kind: 'quest_card', card: 'success', e: 2 },
    { d: 3, seat: 4, kind: 'team_propose', team: [1, 4, 5], e: 3 },
  ];
  if (args.script) {
    const { fork, log } = args.script;
    rec.entries.push(entry(4, 'team_vote', '反對'));
    actionLog = [...log.slice(0, 3), { d: 4, seat: 4, kind: 'team_vote', vote: false, e: 4 }].map((x) => (x.d === fork.d ? { ...x, ...fork.action } : { ...x }));
    rec.winner = 'evil';
  }
  rec.source = MY_KNIGHT_SELF_SOURCE;
  rec.myKnight = {
    ...args.batch, seed: args.seed, knightId: args.knightId, knightName: args.knightName, knightSeat: 4, reviews: {},
    actionLog,
    branches: [],
  };
  return rec;
}

class MemorySink {
  rows: PracticeFlagRow[] = [];
  async appendFlag(row: PracticeFlagRow): Promise<void> { this.rows.push(row); }
}

function setup(opts: Partial<MyKnightSelfDeps> = {}) {
  const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), undefined, { autoApprove: false });
  const sheets = new FakeHistorySheets();
  const clock = { now: T0 };
  const history = new PracticeHistoryStore(sheets, KEY, { now: () => clock.now });
  const sink = new MemorySink();
  const deps: Omit<MyKnightSelfDeps, 'store'> = {
    history: () => history,
    reportSink: () => sink,
    now: () => { clock.now += 1000; return clock.now; },
    sleep: async () => undefined,
    yieldLoop: async () => undefined,
    rssBytes: () => 100 * 1024 * 1024,
    maxRssMb: 380,
    // 不讀真的 V8 heap、不吃環境變數（測試機記憶體緊或設了 SELFPLAY_MAX_HEAP_PCT 也不會亂掉）。
    heapStats: () => ({ usedBytes: 10, limitBytes: 100 }),
    maxHeapPct: 70,
    // 不叫真的 global.gc（測試用 --expose-gc 跑也一樣）。
    collectGarbage: () => false,
    play: async (args) => fakeSelfGame(args),
    ...opts,
  };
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
        'uid-carol': account('uid-carol', 'carol@example.com'),
      } as Record<string, AccountRecord>)[uid] ?? null,
    },
    findFidelity: () => null,
    myKnightSelf: deps,
  }));
  return { app, store, history, sheets, sink, clock, deps: { ...deps, store } as MyKnightSelfDeps };
}

/** 名冊裡兩位有 profile 的官方騎士的玩家 ID。 */
function twoPlayerIds(): [string, string] {
  const ids = listKnights().filter((k) => k.profile).map((k) => k.profile!.playerId ?? k.baseName.replace(/^AI騎士_/i, ''));
  return [ids[0], ids[1]];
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

async function viewAll(app: express.Express, uid: string, skip = 0): Promise<void> {
  const st = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token(uid)}`);
  for (const g of (st.body.games as Array<{ gameId: string }>).slice(skip)) {
    const res = await request(app).post(`/api/knights/me/self-games/${g.gameId}/viewed`).set('Authorization', `Bearer ${token(uid)}`).send({});
    expect(res.status).toBe(200);
  }
}

afterEach(() => {
  resetMyKnightSelfForTests();
  // 完整回收的冷卻時間是整個程序共用的：每個測試都從「沒叫過」開始。
  resetForcedGcForTests();
});

describe('一局（真的引擎）', () => {
  it('1 席玩家騎士＋9 席百科AI；只記玩家騎士那一席；完整動作紀錄；同一個種子打出同一局', async () => {
    const knight = listKnights().find((k) => k.profile)!;
    const args = {
      gameId: 'MYKNIGHT-TEST1', seed: 'test|1', knightId: knight.id, knightName: knight.baseName,
      batch: { batchId: 'b1', batchStartedAt: T0, index: 1, batchSize: 10 },
    };
    let pauses = 0;
    const a = await playMyKnightSelfGame({ ...args, pause: async () => { pauses++; } });
    expect(a.source).toBe(MY_KNIGHT_SELF_SOURCE);
    expect(a.gameId).toBe('MYKNIGHT-TEST1');
    expect(a.seats).toHaveLength(10);
    expect(a.seats.every((s) => s.isBot)).toBe(true);
    const mine = a.seats.filter((s) => s.knightId === knight.id);
    expect(mine).toHaveLength(1);
    expect(a.seats.filter((s) => s.knightId === 'baike')).toHaveLength(9);
    expect(a.humanSeat).toBe(mine[0].seat);
    expect(a.myKnight!.knightSeat).toBe(mine[0].seat);
    expect(a.entries.length).toBeGreaterThan(0);
    expect(a.entries.every((e) => e.botSeat === a.humanSeat && e.reason.length > 0)).toBe(true);
    expect(a.winner === 'good' || a.winner === 'evil').toBe(true);
    // 每一個決定之前都讓出一次。
    expect(pauses).toBeGreaterThan(a.entries.length);
    // 完整動作紀錄：每一席的每一個決定都有一筆，d 從 1 連號；騎士的步驟用 e 連到 entries（玩家可以改的步）。
    const log = a.myKnight!.actionLog;
    expect(log.length).toBeGreaterThan(a.entries.length);
    expect(log.map((x) => x.d)).toEqual(log.map((_, i) => i + 1));
    expect(new Set(log.map((x) => x.seat)).size).toBeGreaterThan(1);
    const linked = log.filter((x) => x.e !== undefined);
    expect(linked.map((x) => x.e)).toEqual(a.entries.map((e) => e.id));
    expect(linked.every((x) => x.seat === a.humanSeat)).toBe(true);
    for (const x of log) {
      if (x.kind === 'team_propose') expect(x.team?.length).toBeGreaterThan(0);
      if (x.kind === 'team_vote') expect(typeof x.vote).toBe('boolean');
      if (x.kind === 'quest_card') expect(['success', 'fail']).toContain(x.card);
    }
    expect(a.myKnight!.branches).toEqual([]);
    // 可以改的步 = 騎士的每一步；預設都是「像我」，只差「這局看完了」（分支下一張 PR 才會長出來）。
    expect(myKnightReviewKeys(a)).toHaveLength(a.entries.length);
    expect(a.myKnight!.reviews).toEqual({});
    expect(myKnightUnviewedLines(a)).toEqual(['root']);
    // 不是真人資料：擬合用的重播拒絕這一局。
    expect(replayGameFromPracticeRecord(a)).toBeNull();
    // 可重現。
    const b = await playMyKnightSelfGame({ ...args, gameId: 'MYKNIGHT-TEST2' });
    expect(b.voteHistory).toEqual(a.voteHistory);
    expect(b.questHistory).toEqual(a.questHistory);
    expect(b.seats.map((s) => s.role)).toEqual(a.seats.map((s) => s.role));
    expect(b.myKnight!.actionLog).toEqual(log);
    expect(MY_KNIGHT_AGENT_ID).toBe('P1');
  }, 120_000);
});

describe('樹狀 if 世界線：重播（真的引擎）', () => {
  it('分歧點之前一步不差：改成原本的動作 → 整局一模一樣；改成別的 → 分歧點之前照紀錄、分歧那一步是玩家的', async () => {
    const knight = listKnights().find((k) => k.profile)!;
    const base = {
      seed: 'test|tree', knightId: knight.id, knightName: knight.baseName,
      batch: { batchId: 'b1', batchStartedAt: T0, index: 1, batchSize: 10 },
    };
    const root = await playMyKnightSelfGame({ ...base, gameId: 'MYKNIGHT-TREE' });
    const log = root.myKnight!.actionLog;
    const vote = log.find((x) => x.kind === 'team_vote' && x.e !== undefined && x.d > 1)!;
    const fork = (action: Record<string, unknown>): MyKnightScript => ({
      log, parentEntries: root.entries, fork: { d: vote.d, action: { kind: 'team_vote', ...action }, note: '我會反過來投' },
    });

    // 改成原本的動作：整局一模一樣（同一副牌、同樣座位、同樣的 AI）。
    const same = await playMyKnightSelfGame({ ...base, gameId: 'MYKNIGHT-TREE-B1', script: fork({ vote: vote.vote }) });
    expect(same.myKnight!.actionLog).toEqual(log);
    expect(same.voteHistory).toEqual(root.voteHistory);
    expect(same.questHistory).toEqual(root.questHistory);
    expect(same.winner).toBe(root.winner);
    expect(same.seats.map((x) => x.role)).toEqual(root.seats.map((x) => x.role));
    // 分歧點之前騎士的步驟與理由沿用；分歧那一步寫玩家的理由。
    const before = root.entries.filter((e) => e.id < vote.e!);
    expect(same.entries.slice(0, before.length).map((e) => [e.action, e.reason])).toEqual(before.map((e) => [e.action, e.reason]));
    expect(same.entries.find((e) => e.id === vote.e)!.reason).toBe('你改的：我會反過來投');

    // 改成反過來投：分歧點之前照紀錄，分歧那一步是玩家的，之後 AI 接著打完。
    const flipped = await playMyKnightSelfGame({ ...base, gameId: 'MYKNIGHT-TREE-B2', script: fork({ vote: !vote.vote }) });
    const fl = flipped.myKnight!.actionLog;
    expect(fl.slice(0, vote.d - 1)).toEqual(log.slice(0, vote.d - 1));
    expect(fl[vote.d - 1]).toMatchObject({ d: vote.d, seat: vote.seat, kind: 'team_vote', vote: !vote.vote });
    expect(flipped.winner === 'good' || flipped.winner === 'evil').toBe(true);
    expect(myKnightLineOf(flipped).actionLog).toBe(fl);

    // 對不上紀錄（分歧點指到百科AI 的決定）→ 不打。
    const other = log.find((x) => x.e === undefined && x.kind === 'team_vote')!;
    await expect(playMyKnightSelfGame({
      ...base, gameId: 'MYKNIGHT-TREE-B3', script: { log, parentEntries: root.entries, fork: { d: other.d, action: { kind: 'team_vote', vote: true }, note: 'x' } },
    })).rejects.toBeInstanceOf(MyKnightReplayError);
  }, 240_000);
});

describe('存檔：同一個分頁、分開算、只列給本人', () => {
  it('list() 不列「我的 AI 打的局」；listMyKnightSelf 只列自己的；兩邊各自保留', async () => {
    const sheets = new FakeHistorySheets();
    let now = T0;
    const store = new PracticeHistoryStore(sheets, KEY, { now: () => now, maxPerPlayer: 3, maxSelfPerPlayer: 2 });
    const alice = store.ownerKeyOf('uid-alice');
    const bob = store.ownerKeyOf('uid-bob');
    const save = (rec: PracticeGameRecord, owner: string): Promise<boolean> => store.save({ record: rec, ownerKey: owner, tokenHash: hashPracticeHistoryToken('k'.repeat(20)) });
    for (let i = 0; i < 3; i++) {
      now += 1000;
      const own = fakePracticeRecord(`PRACTICE-A${i}`);
      own.endedAt = now;
      await save(own, alice);
    }
    for (let i = 0; i < 4; i++) {
      now += 1000;
      await save(fakeSelfGame({ gameId: `MYKNIGHT-A${i}`, seed: 's', knightId: 'k', knightName: 'AI騎士_X', batch: { batchId: 'b1', batchStartedAt: T0, index: i + 1, batchSize: 10 }, now: () => now }), alice);
    }
    now += 1000;
    await save(fakeSelfGame({ gameId: 'MYKNIGHT-B0', seed: 's', knightId: 'k', knightName: 'AI騎士_Y', batch: { batchId: 'b9', batchStartedAt: T0, index: 1, batchSize: 10 }, now: () => now }), bob);

    const own = await store.list(alice);
    expect(own.map((g) => g.gameId)).toEqual(['PRACTICE-A2', 'PRACTICE-A1', 'PRACTICE-A0']);
    expect(own.some((g) => isMyKnightSelfRecord(g))).toBe(false);
    // 帶著讀取碼也列不出來。
    expect((await store.list(null, [{ gameId: 'MYKNIGHT-A3', key: 'k'.repeat(20) }])).length).toBe(0);
    // 自己的 AI 局：只留最近 2 局（不佔本人 3 局的額度——本人 3 局都還在）。
    const self = await store.listMyKnightSelf(alice);
    expect(self.map((g) => g.gameId)).toEqual(['MYKNIGHT-A3', 'MYKNIGHT-A2']);
    expect(self[0].source).toBe(MY_KNIGHT_SELF_SOURCE);
    expect(self[0].myKnight).toMatchObject({ batchId: 'b1', index: 4, lines: 1, unviewed: 1, changed: 0 });
    expect((await store.listMyKnightSelf(bob)).map((g) => g.gameId)).toEqual(['MYKNIGHT-B0']);
    // 被刪掉的局真的不在了。
    expect(await store.get('MYKNIGHT-A0')).toBeNull();
    // 改了一步、按了「看完了」→ 摘要跟著變。
    await store.update('MYKNIGHT-A3', (r) => { r.myKnight!.reviews.e1 = { verdict: 'unlike', note: 'x', at: now }; r.myKnight!.viewedAt = now; });
    const after = (await store.listMyKnightSelf(alice))[0];
    expect(after.myKnight).toMatchObject({ unviewed: 0, changed: 1 });
    expect(MY_KNIGHT_SELF_KEEP).toBe(20);
  });

  it('門檻算世界線：根局＋每個分支都要按過「看完了」，分支還要打完；改過的步數含分支', () => {
    const rec = fakeSelfGame({ gameId: 'MYKNIGHT-X', seed: 's', knightId: 'k', knightName: 'AI騎士_X', batch: { batchId: 'b', batchStartedAt: 1, index: 1, batchSize: 10 } });
    // 每一步預設就是「像我」：沒改任何一步也不擋，只差「這局看完了」。
    expect(summarizeRecord(rec).myKnight).toMatchObject({ lines: 1, unviewed: 1, changed: 0 });
    expect(gateOf([summarizeRecord(rec)])).toMatchObject({ batchId: 'b', pending: 1, games: [{ gameId: 'MYKNIGHT-X', index: 1, unviewed: 1 }] });
    rec.myKnight!.viewedAt = 5;
    expect(gateOf([summarizeRecord(rec)])).toMatchObject({ pending: 0, games: [] });
    // 從第 2 步分出去：分歧點以後的騎士步驟（e3、e4）可以改；分支沒按「看完了」→ 擋。
    rec.myKnight!.branches.push({
      id: 1, parent: 0, depth: 1, fromEntryId: 2, fromDecision: 2, playerAction: { kind: 'quest_card', card: 'fail' }, createdAt: 1,
      line: { ...rec, entries: [...rec.entries, { ...rec.entries[2], id: 4 }], actionLog: [...rec.myKnight!.actionLog, { d: 4, seat: 4, kind: 'team_vote', e: 4 }] },
      reviews: { e3: { verdict: 'unlike', note: '我會反對', at: 1 } },
    });
    expect(myKnightReviewKeys(rec)).toEqual(['e1', 'e2', 'e3', 'b1e3', 'b1e4']);
    expect(myKnightUnviewedLines(rec)).toEqual(['b1']);
    expect(summarizeRecord(rec).myKnight).toMatchObject({ lines: 2, unviewed: 1, changed: 1 });
    rec.myKnight!.branches[0].viewedAt = 6;
    expect(myKnightUnviewedLines(rec)).toEqual([]);
    // 還沒打完的分支：就算按過也擋。
    rec.myKnight!.branches[0].line.winner = null;
    expect(myKnightUnviewedLines(rec)).toEqual(['b1']);
  });
});

describe('排程：整台一次一批、看完門檻、記憶體、放慢', () => {
  it('一批固定 10 局；同一時間整台只跑一批，第二位排隊；10 局沒都按「這局看完了」不能再按', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const { app, history } = setup({ play: async (args) => { await hold; return fakeSelfGame(args); } });
    const [p1, p2] = twoPlayerIds();
    await claimAndApprove(app, 'uid-alice', p1);
    await claimAndApprove(app, 'uid-bob', p2);
    const a = await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(a.status).toBe(202);
    const b = await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-bob')}`);
    expect(b.status).toBe(202);
    expect(b.body.status.state).toBe('queued');
    // 同一個人不能同時兩批。
    const again = await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-bob')}`);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('running');
    const running = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(running.body).toMatchObject({ state: 'running', canStart: false, progress: { done: 0, total: 10 } });
    const queued = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-bob')}`);
    expect(queued.body).toMatchObject({ state: 'queued', queuePosition: 1 });
    release();
    await myKnightSelfIdle();
    expect(await history.listMyKnightSelf(history.ownerKeyOf('uid-alice'))).toHaveLength(MY_KNIGHT_BATCH_SIZE);
    expect(await history.listMyKnightSelf(history.ownerKeyOf('uid-bob'))).toHaveLength(MY_KNIGHT_BATCH_SIZE);

    // 看完門檻：10 局都還沒按「這局看完了」。
    const st = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(st.status).toBe(200);
    expect(st.body).toMatchObject({ eligible: true, state: 'idle', canStart: false, batchSize: 10 });
    expect(st.body.gate.pending).toBe(10);
    expect(st.body.gate.games).toHaveLength(10);
    const blocked = await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ code: 'unconfirmed', pending: 10 });

    // 按了 9 局還是不行（不用逐步點，但每一局都要按）。
    await viewAll(app, 'uid-alice', 1);
    const nine = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(nine.body.gate).toMatchObject({ pending: 1 });
    expect(nine.body.gate.games).toHaveLength(1);
    expect(nine.body.canStart).toBe(false);
    const stillBlocked = await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(stillBlocked.body.error).toContain(`第 ${nine.body.gate.games[0].index as number} 局`);
    await viewAll(app, 'uid-alice');
    const ready = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(ready.body.gate.pending).toBe(0);
    expect(ready.body.canStart).toBe(true);
    const next = await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(next.status).toBe(202);
    await myKnightSelfIdle();
    // 新的一批是門檻；保留 20 局（兩批）。
    const st2 = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(st2.body.games).toHaveLength(20);
    expect(st2.body.gate.pending).toBe(10);
  });

  it('沒有騎士、沒登入：不能按；沒訓練過要說明', async () => {
    const { app } = setup();
    const anon = await request(app).post('/api/knights/me/self-games');
    expect(anon.status).toBe(401);
    const bob = await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-bob')}`);
    expect(bob.status).toBe(403);
    expect(bob.body.code).toBe('not_approved');
    const st = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-bob')}`);
    expect(st.body).toMatchObject({ eligible: false, code: 'not_approved', canStart: false, trained: false });
    expect(st.body.reason).toContain('訓練');
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    const alice = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(alice.body).toMatchObject({ eligible: true, trained: false, canStart: true });
  });

  it('記憶體太高：等一下再打；一直太高就停在這裡', async () => {
    let checks = 0;
    const sleeps: number[] = [];
    const { app, history } = setup({
      rssBytes: () => { checks++; return (checks <= 2 ? 500 : 100) * 1024 * 1024; },
      sleep: async (ms) => { sleeps.push(ms); },
    });
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    expect(sleeps.filter((ms) => ms === 30_000)).toHaveLength(2);
    expect(await history.listMyKnightSelf(history.ownerKeyOf('uid-alice'))).toHaveLength(10);

    resetMyKnightSelfForTests();
    const stuck = setup({ rssBytes: () => 500 * 1024 * 1024 });
    await claimAndApprove(stuck.app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(stuck.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    const st = await myKnightSelfStatus('uid-alice', stuck.deps);
    expect(st.lastNote).toBe('memory');
    expect(st.games).toHaveLength(0);
    expect(MY_KNIGHT_RSS_MAX_WAITS).toBeGreaterThan(0);
  });

  it('V8 heap 快滿（RSS 還很低）：一樣等；一直太高就停在這裡', async () => {
    const MB = 1024 * 1024;
    let checks = 0;
    const sleeps: number[] = [];
    const { app, history } = setup({
      rssBytes: () => 300 * MB,
      maxHeapPct: 70,
      heapStats: () => { checks++; return { usedBytes: (checks <= 2 ? 200 : 120) * MB, limitBytes: 259 * MB }; },
      sleep: async (ms) => { sleeps.push(ms); },
    });
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    expect(sleeps.filter((ms) => ms === 30_000)).toHaveLength(2);
    expect(await history.listMyKnightSelf(history.ownerKeyOf('uid-alice'))).toHaveLength(10);

    resetMyKnightSelfForTests();
    const stuck = setup({ rssBytes: () => 300 * MB, maxHeapPct: 70, heapStats: () => ({ usedBytes: 200 * MB, limitBytes: 259 * MB }) });
    await claimAndApprove(stuck.app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(stuck.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    const st = await myKnightSelfStatus('uid-alice', stuck.deps);
    expect(st.lastNote).toBe('memory');
    expect(st.games).toHaveLength(0);
  });

  it('V8 heap 卡在門檻上（都是還沒回收的垃圾）：等兩次還是太高，叫得到回收就叫一次、再量，接著打', async () => {
    const MB = 1024 * 1024;
    let garbageMb = 150;
    let gcRuns = 0;
    const sleeps: number[] = [];
    const { app, history } = setup({
      rssBytes: () => 300 * MB,
      maxHeapPct: 70,
      heapStats: () => ({ usedBytes: (40 + garbageMb) * MB, limitBytes: 259 * MB }),
      collectGarbage: () => { gcRuns++; garbageMb = 0; return true; },
      sleep: async (ms) => { sleeps.push(ms); },
    });
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    // 先等兩次（給 V8 自己回收的時間），第三次看才叫回收；只叫一次
    expect(sleeps.filter((ms) => ms === 30_000)).toHaveLength(2);
    expect(gcRuns).toBe(1);
    expect(await history.listMyKnightSelf(history.ownerKeyOf('uid-alice'))).toHaveLength(10);
  });

  it('回收也沒用（都是活的）：5 分鐘內只叫一次，等滿 20 次就停，停之前那一次不叫', async () => {
    const MB = 1024 * 1024;
    let t = 1_800_000_000_000;
    let gcRuns = 0;
    const gcAtSleepCount: number[] = [];
    let sleeps = 0;
    const stuck = setup({
      rssBytes: () => 300 * MB,
      maxHeapPct: 70,
      // 200/259 = 77%，回收之後還是一樣
      heapStats: () => ({ usedBytes: 200 * MB, limitBytes: 259 * MB }),
      collectGarbage: () => { gcRuns++; gcAtSleepCount.push(sleeps); return true; },
      now: () => { t += 1000; return t; },
      sleep: async (ms) => { if (ms === 30_000) sleeps++; t += ms; },
    });
    await claimAndApprove(stuck.app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(stuck.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    expect(sleeps).toBe(MY_KNIGHT_RSS_MAX_WAITS);
    // 等了 2 次之後叫第一次；之後每 30 秒看一次都在 5 分鐘內，要到等了 12 次（多過 300 秒）才叫第二次；等滿 20 次那一次不叫
    expect(gcAtSleepCount).toEqual([2, 12]);
    expect(gcRuns).toBe(2);
    expect(getForcedGcStats()).toMatchObject({ runs: 2, skippedHumans: 0 });
    const st = await myKnightSelfStatus('uid-alice', stuck.deps);
    expect(st.lastNote).toBe('memory');
    expect(st.games).toHaveLength(0);
  });

  it('有真人在打：記憶體卡住也不叫完整回收（只等）；真人走了才叫', async () => {
    const MB = 1024 * 1024;
    let garbageMb = 150;
    let gcRuns = 0;
    let humans = 1;
    let sleeps = 0;
    const { app, history } = setup({
      rssBytes: () => 300 * MB,
      maxHeapPct: 70,
      heapStats: () => ({ usedBytes: (40 + garbageMb) * MB, limitBytes: 259 * MB }),
      collectGarbage: () => { gcRuns++; garbageMb = 0; return true; },
      activity: () => humans,
      // 等到第 5 次時真人走了
      sleep: async (ms) => { if (ms === 30_000) { sleeps++; if (sleeps === 5) humans = 0; } },
    });
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    expect(sleeps).toBe(5);
    expect(gcRuns).toBe(1);
    // 等了 2、3、4 次那三次看都有真人 → 沒叫
    expect(getForcedGcStats()).toEqual({ runs: 1, skippedCooldown: 0, skippedHumans: 3 });
    expect(await history.listMyKnightSelf(history.ownerKeyOf('uid-alice'))).toHaveLength(10);

    // 真人一直在打：一次都不叫，等滿就停
    resetMyKnightSelfForTests();
    resetForcedGcForTests();
    let neverRuns = 0;
    const stuck = setup({
      rssBytes: () => 300 * MB,
      maxHeapPct: 70,
      heapStats: () => ({ usedBytes: 190 * MB, limitBytes: 259 * MB }),
      collectGarbage: () => { neverRuns++; return true; },
      activity: () => 1,
    });
    await claimAndApprove(stuck.app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(stuck.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    expect(neverRuns).toBe(0);
    expect(getForcedGcStats()).toEqual({ runs: 0, skippedCooldown: 0, skippedHumans: MY_KNIGHT_RSS_MAX_WAITS - HEAP_GC_AFTER_CHECKS });
    expect((await myKnightSelfStatus('uid-alice', stuck.deps)).lastNote).toBe('memory');
  });

  it('RSS 卡在門檻上（heap 沒超過）：等兩次還是太高，一樣叫一次回收、再量，接著打', async () => {
    const MB = 1024 * 1024;
    let garbageMb = 150;
    let gcRuns = 0;
    const sleeps: number[] = [];
    const { app, history } = setup({
      // 250MB + 150MB 還沒回收的垃圾 = 400MB >= 380MB；heap 只有 39%
      rssBytes: () => (250 + garbageMb) * MB,
      maxRssMb: 380,
      maxHeapPct: 70,
      heapStats: () => ({ usedBytes: 100 * MB, limitBytes: 259 * MB }),
      collectGarbage: () => { gcRuns++; garbageMb = 0; return true; },
      sleep: async (ms) => { sleeps.push(ms); },
    });
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    expect(sleeps.filter((ms) => ms === 30_000)).toHaveLength(2);
    expect(gcRuns).toBe(1);
    expect(await history.listMyKnightSelf(history.ownerKeyOf('uid-alice'))).toHaveLength(10);
  });

  it('V8 heap 打到一半才滿：前面打完的局留著，這一批停在這裡', async () => {
    let played = 0;
    const stuck = setup({
      heapStats: () => ({ usedBytes: played >= 3 ? 80 : 10, limitBytes: 100 }),
      play: async (args) => { played++; return fakeSelfGame(args); },
    });
    await claimAndApprove(stuck.app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(stuck.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    const st = await myKnightSelfStatus('uid-alice', stuck.deps);
    expect(st.lastNote).toBe('memory');
    expect(st.games).toHaveLength(3);
    expect(played).toBe(3);
  });

  it('找 spot 的每一局之前都看記憶體：找到一半一直太高就停在這裡；找不到 spot 的那一局跳過、接著打', async () => {
    // 每一局找 spot 試 3 次；第 2 局的第 2 次之後 heap 一直太高。
    let tries = 0;
    const seen: Array<string | undefined> = [];
    const stuck = setup({
      heapStats: () => ({ usedBytes: tries >= 5 ? 80 : 10, limitBytes: 100 }),
      play: async (args) => {
        seen.push(args.scenario?.id);
        for (let k = 0; k < 3; k++) {
          tries++;
          if (args.beforeTry && !(await args.beforeTry())) throw new MyKnightScenarioStopped();
        }
        return fakeSelfGame(args);
      },
    });
    await claimAndApprove(stuck.app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(stuck.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    const st = await myKnightSelfStatus('uid-alice', stuck.deps);
    expect(st.lastNote).toBe('memory');
    expect(st.games).toHaveLength(1);
    expect(seen).toEqual(['s25lake', 's25lake']);

    resetMyKnightSelfForTests();
    // 第 3 局（1-5 忠臣）找不到：跳過，其他 9 局照樣存。
    const skip = setup({
      play: async (args) => {
        if (args.batch.index === 3) throw new MyKnightScenarioNotFound('s15', 100);
        return fakeSelfGame(args);
      },
    });
    await claimAndApprove(skip.app, 'uid-bob', twoPlayerIds()[1]);
    expect((await request(skip.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-bob')}`)).status).toBe(202);
    await myKnightSelfIdle();
    const st2 = await myKnightSelfStatus('uid-bob', skip.deps);
    expect(st2.games.map((g) => g.myKnight!.index).sort((a, b) => a - b)).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10]);
    expect(st2.lastNote).toBe('skipped');
  });

  it('heap 門檻：自己的沒設、空的、寫錯都用 SELFPLAY_MAX_HEAP_PCT；都讀不懂才是 70', () => {
    expect(heapLimitPct({})).toBe(70);
    expect(heapLimitPct({ SELFPLAY_MAX_HEAP_PCT: '55' })).toBe(55);
    expect(heapLimitPct({ MY_KNIGHT_SELF_MAX_HEAP_PCT: '60', SELFPLAY_MAX_HEAP_PCT: '55' })).toBe(60);
    expect(heapLimitPct({ MY_KNIGHT_SELF_MAX_HEAP_PCT: '60' })).toBe(60);
    for (const bad of ['', '   ', '0.6', 'abc', '96', '95.9', '-1']) {
      expect(heapLimitPct({ MY_KNIGHT_SELF_MAX_HEAP_PCT: bad, SELFPLAY_MAX_HEAP_PCT: '55' })).toBe(55);
      expect(heapLimitPct({ MY_KNIGHT_SELF_MAX_HEAP_PCT: bad })).toBe(70);
      expect(heapLimitPct({ MY_KNIGHT_SELF_MAX_HEAP_PCT: bad, SELFPLAY_MAX_HEAP_PCT: bad })).toBe(70);
    }
  });

  it('程式裡給的 heap 門檻不能用（0、NaN）→ 當成沒給，不會永遠擋或永遠不擋', async () => {
    const saved = { mine: process.env.MY_KNIGHT_SELF_MAX_HEAP_PCT, shared: process.env.SELFPLAY_MAX_HEAP_PCT };
    delete process.env.MY_KNIGHT_SELF_MAX_HEAP_PCT;
    delete process.env.SELFPLAY_MAX_HEAP_PCT;
    try {
      // 0：heap 只有 10% 照樣打完（沒有被永遠擋住）
      const zero = setup({ maxHeapPct: 0 });
      await claimAndApprove(zero.app, 'uid-alice', twoPlayerIds()[0]);
      expect((await request(zero.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
      await myKnightSelfIdle();
      expect(await zero.history.listMyKnightSelf(zero.history.ownerKeyOf('uid-alice'))).toHaveLength(10);

      // NaN：heap 80% 照樣擋（用預設 70）
      resetMyKnightSelfForTests();
      const nan = setup({ maxHeapPct: Number.NaN, heapStats: () => ({ usedBytes: 80, limitBytes: 100 }) });
      await claimAndApprove(nan.app, 'uid-alice', twoPlayerIds()[0]);
      expect((await request(nan.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
      await myKnightSelfIdle();
      const st = await myKnightSelfStatus('uid-alice', nan.deps);
      expect(st.lastNote).toBe('memory');
      expect(st.games).toHaveLength(0);
    } finally {
      if (saved.mine !== undefined) process.env.MY_KNIGHT_SELF_MAX_HEAP_PCT = saved.mine;
      if (saved.shared !== undefined) process.env.SELFPLAY_MAX_HEAP_PCT = saved.shared;
    }
  });

  it('在打或排隊的時候 myKnightSelfBusy 是 1（背景自我對戰看這個讓路），打完回 0', async () => {
    expect(myKnightSelfBusy()).toBe(0);
    const seen: number[] = [];
    const { app } = setup({ play: async (args) => { seen.push(myKnightSelfBusy()); return fakeSelfGame(args); } });
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    await myKnightSelfIdle();
    expect(seen).toHaveLength(10);
    expect(seen.every((v) => v === 1)).toBe(true);
    expect(myKnightSelfBusy()).toBe(0);
  });

  it('背景自我對戰手上那一局還在打：先等它打完才開第一局；等太久或探測壞掉就照打', async () => {
    // 每局之間等的是 200ms（沒有真人在打），跟等背景局的 MY_KNIGHT_BG_WAIT_MS 分得開。
    expect(MY_KNIGHT_BG_WAIT_MS).toBe(1000);
    const start = async (backgroundBusy: () => boolean): Promise<{ bgSleeps: number; busyAtFirstGame: boolean | null; games: number }> => {
      resetMyKnightSelfForTests();
      const sleeps: number[] = [];
      let busyAtFirstGame: boolean | null = null;
      const s = setup({
        sleep: async (ms) => { sleeps.push(ms); },
        backgroundBusy,
        play: async (args) => {
          if (busyAtFirstGame === null) { try { busyAtFirstGame = backgroundBusy(); } catch { busyAtFirstGame = true; } }
          return fakeSelfGame(args);
        },
      });
      await claimAndApprove(s.app, 'uid-alice', twoPlayerIds()[0]);
      expect((await request(s.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
      await myKnightSelfIdle();
      const games = (await s.history.listMyKnightSelf(s.history.ownerKeyOf('uid-alice'))).length;
      return { bgSleeps: sleeps.filter((ms) => ms === MY_KNIGHT_BG_WAIT_MS).length, busyAtFirstGame, games };
    };

    // 背景那一局再看 3 次才打完 → 等 3 次，第一局開打時背景已經停了
    let polls = 0;
    expect(await start(() => { polls++; return polls <= 3; })).toEqual({ bgSleeps: 3, busyAtFirstGame: false, games: 10 });
    // 沒有背景局 → 一次都不等
    expect(await start(() => false)).toEqual({ bgSleeps: 0, busyAtFirstGame: false, games: 10 });
    // 一直顯示在打（不該發生）→ 等到上限就照打，不會卡住
    expect(await start(() => true)).toEqual({ bgSleeps: MY_KNIGHT_BG_MAX_WAITS, busyAtFirstGame: true, games: 10 });
    // 探測丟例外 → 當成沒有背景局，一次都不等
    expect(await start(() => { throw new Error('probe'); })).toEqual({ bgSleeps: 0, busyAtFirstGame: true, games: 10 });
  });

  it('有真人在打：每個決定之前多等；沒人時只讓出', async () => {
    const sleeps: number[] = [];
    let yields = 0;
    let busy = 1;
    const { app } = setup({
      activity: () => busy,
      sleep: async (ms) => { sleeps.push(ms); },
      yieldLoop: async () => { yields++; },
      play: async (args) => {
        for (let i = 0; i < 3; i++) await args.pause!();
        return fakeSelfGame(args);
      },
    });
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    await myKnightSelfIdle();
    expect(sleeps.filter((ms) => ms >= MY_KNIGHT_BUSY_STEP_MS && ms <= 500).length).toBeGreaterThanOrEqual(30);
    expect(sleeps).toContain(3000);
    expect(yields).toBe(0);

    resetMyKnightSelfForTests();
    busy = 0;
    sleeps.length = 0;
    const idle = setup({
      activity: () => busy,
      sleep: async (ms) => { sleeps.push(ms); },
      yieldLoop: async () => { yields++; },
      play: async (args) => {
        for (let i = 0; i < 3; i++) await args.pause!();
        return fakeSelfGame(args);
      },
    });
    await claimAndApprove(idle.app, 'uid-alice', twoPlayerIds()[0]);
    await request(idle.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    await myKnightSelfIdle();
    expect(yields).toBe(30);
    expect(sleeps.every((ms) => ms === 200)).toBe(true);
  });

  it('伺服器中途重開：排隊與進行中清掉，不會卡住；門檻只算存下來的局，看完就能再打', async () => {
    let played = 0;
    // 打完 4 局後「伺服器重開」（第 5 局永遠不回來，舊的那一批不會再動到之後的狀態）。
    const { app, history } = setup({ play: async (args) => { if (++played > 4) await new Promise(() => undefined); return fakeSelfGame(args); } });
    const [p1, p2] = twoPlayerIds();
    await claimAndApprove(app, 'uid-alice', p1);
    await claimAndApprove(app, 'uid-bob', p2);
    expect((await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(202);
    expect((await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-bob')}`)).body.status.state).toBe('queued');
    for (let i = 0; i < 50 && (await history.listMyKnightSelf(history.ownerKeyOf('uid-alice'))).length < 4; i++) await new Promise((r) => setImmediate(r));
    expect(await history.listMyKnightSelf(history.ownerKeyOf('uid-alice'))).toHaveLength(4);
    resetMyKnightSelfForTests(); // = 重開：記憶體裡的佇列、進行中都沒了，存下來的局還在
    const st = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(st.body).toMatchObject({ state: 'idle', canStart: false, gate: { pending: 4, played: 4, batchSize: 10 } });
    // 排在後面的人也不會卡在「排隊中」：可以直接再按。
    const bob = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-bob')}`);
    expect(bob.body).toMatchObject({ state: 'idle', canStart: true });
    await viewAll(app, 'uid-alice');
    const ready = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(ready.body).toMatchObject({ canStart: true, gate: { pending: 0, played: 4 } });
  });

  it('排隊上限', async () => {
    const { deps, app } = setup({ play: () => new Promise(() => undefined) });
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    expect((await startMyKnightSelfBatch('uid-alice', deps)).ok).toBe(true);
    // 用同一位騎士的不同帳號塞滿佇列（測試直接呼叫服務，跳過認領）。
    const fakeStore = { getApprovedKnightByUid: () => deps.store!.getApprovedKnightByUid('uid-alice') } as unknown as PlayerKnightsStore;
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await startMyKnightSelfBatch(`uid-q${i}`, { ...deps, store: fakeStore }));
    expect(results.slice(0, 5).every((r) => r.ok && r.state === 'queued')).toBe(true);
    expect(results[5]).toMatchObject({ ok: false, code: 'queue_full' });
  });
});

describe('權限、改步驟、看完了與回報', () => {
  it('只能看、只能標自己的局；「我不會這樣」要寫怎麼做，寫進練習回報並標 source', async () => {
    const { app, sink } = setup();
    const [p1, p2] = twoPlayerIds();
    await claimAndApprove(app, 'uid-alice', p1);
    await claimAndApprove(app, 'uid-bob', p2);
    await request(app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    await myKnightSelfIdle();
    const st = await request(app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    const gameId = st.body.games[0].gameId as string;
    expect(gameId.startsWith('MYKNIGHT-')).toBe(true);

    const view = await request(app).get(`/api/knights/me/self-games/${gameId}`).set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(view.status).toBe(200);
    expect(view.body.trace.entries).toHaveLength(3);
    expect(view.body.trace.scoresheet.voteHistory.length).toBeGreaterThan(0);
    expect(view.body.myKnight).toMatchObject({ knightSeat: 4, unviewed: 1, branches: [], reviews: {} });
    expect(view.body.myKnight.viewedAt).toBeUndefined();
    // 完整動作紀錄留在伺服器，不送到網站。
    expect(view.body.myKnight.actionLog).toBeUndefined();

    // 別人、沒登入、不是 AI 局的局號：都看不到。
    expect((await request(app).get(`/api/knights/me/self-games/${gameId}`).set('Authorization', `Bearer ${token('uid-bob')}`)).status).toBe(404);
    expect((await request(app).get(`/api/knights/me/self-games/${gameId}`)).status).toBe(401);
    expect((await request(app).get('/api/knights/me/self-games/PRACTICE-ABC').set('Authorization', `Bearer ${token('uid-alice')}`)).status).toBe(404);
    const bobMark = await request(app).post(`/api/knights/me/self-games/${gameId}/review`).set('Authorization', `Bearer ${token('uid-bob')}`).send({ id: 1, verdict: 'unlike', note: 'x' });
    expect(bobMark.status).toBe(404);
    expect((await request(app).post(`/api/knights/me/self-games/${gameId}/viewed`).set('Authorization', `Bearer ${token('uid-bob')}`).send({})).status).toBe(404);
    expect((await request(app).post(`/api/knights/me/self-games/${gameId}/viewed`).send({})).status).toBe(401);

    const url = `/api/knights/me/self-games/${gameId}/review`;
    const auth = { Authorization: `Bearer ${token('uid-alice')}` };
    // 「改」一定要寫我會怎麼做；不存在的步、亂寫的 verdict、不存在的分支：拒絕。
    expect((await request(app).post(url).set(auth).send({ id: 1, verdict: 'unlike' })).status).toBe(400);
    expect((await request(app).post(url).set(auth).send({ id: 99, verdict: 'unlike', note: 'x' })).status).toBe(400);
    expect((await request(app).post(url).set(auth).send({ id: 1, verdict: 'maybe' })).status).toBe(400);
    expect((await request(app).post(url).set(auth).send({ branch: 7, id: 1, verdict: 'unlike', note: 'x' })).status).toBe(400);

    const change = await request(app).post(url).set(auth).send({ id: 2, verdict: 'unlike', note: '我會出失敗' });
    expect(change.status).toBe(200);
    expect(change.body).toMatchObject({ ok: true, key: 'e2', changed: 1, reportSaved: true, mark: { verdict: 'unlike', note: '我會出失敗' } });
    expect(sink.rows[0]).toMatchObject({ roomId: gameId, source: 'myKnightSelf', decision: '出成功', botSeat: 4 });
    expect(sink.rows[0].note).toContain('我會出失敗');

    // 再改：後面的蓋前面的，也再寫一列回報。
    const again = await request(app).post(url).set(auth).send({ id: 2, verdict: 'unlike', note: '我會出成功但下一輪反對' });
    expect(again.body).toMatchObject({ changed: 1, reportSaved: true });
    expect(sink.rows).toHaveLength(2);

    // 撤回：存成「像我」（explicit，沒有 implicit），不寫回報、不算改過。
    const revert = await request(app).post(url).set(auth).send({ id: 2, verdict: 'like' });
    expect(revert.body).toMatchObject({ ok: true, key: 'e2', mark: { verdict: 'like' }, changed: 0, reportSaved: null });
    expect(revert.body.mark.implicit).toBeUndefined();
    expect(sink.rows).toHaveLength(2);
    const mid = await request(app).get(`/api/knights/me/self-games/${gameId}`).set(auth);
    expect(Object.keys(mid.body.myKnight.reviews)).toEqual(['e2']);

    // 這局看完了：一次就好，重按不改時間；改步驟不影響看完。沒回饋的步（e1、e3）補存「像我」（implicit），撤回過的 e2 不動。
    const viewedUrl = `/api/knights/me/self-games/${gameId}/viewed`;
    expect((await request(app).post(viewedUrl).set(auth).send({ branch: 3 })).status).toBe(400);
    const v1 = await request(app).post(viewedUrl).set(auth).send({});
    expect(v1.body).toMatchObject({ ok: true, line: 'root', unviewed: 0, implicitLikes: 2 });
    expect(v1.body.reviews).toMatchObject({ e1: { verdict: 'like', implicit: true }, e2: { verdict: 'like' }, e3: { verdict: 'like', implicit: true } });
    expect(v1.body.reviews.e2.implicit).toBeUndefined();
    expect(sink.rows).toHaveLength(2);
    const v2 = await request(app).post(viewedUrl).set(auth).send({});
    expect(v2.body.viewedAt).toBe(v1.body.viewedAt);
    await request(app).post(url).set(auth).send({ id: 1, verdict: 'unlike', note: '我會反對' });
    const after = await request(app).get(`/api/knights/me/self-games/${gameId}`).set(auth);
    expect(after.body.myKnight).toMatchObject({ unviewed: 0, viewedAt: v1.body.viewedAt });
    expect(after.body.myKnight.reviews.e1).toMatchObject({ verdict: 'unlike', note: '我會反對' });
    // 看完之後又改的步：改過的算 1 步，其他兩步照樣是「像我」。
    const st2 = await request(app).get('/api/knights/me/self-games').set(auth);
    expect(st2.body.games.find((g: { gameId: string }) => g.gameId === gameId).myKnight.changed).toBe(1);
  });

  it('沒特別回饋的步，按「這局看完了」就當「像我」（implicit）；改過的步不被蓋掉', async () => {
    const { deps, app } = setup();
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    await startMyKnightSelfBatch('uid-alice', deps);
    await myKnightSelfIdle();
    const st = await myKnightSelfStatus('uid-alice', deps);
    const gameId = st.games[0].gameId;
    await reviewMyKnightSelf('uid-alice', gameId, { id: 3, verdict: 'unlike', note: '我會贊成' }, deps);
    const res = await markMyKnightSelfViewed('uid-alice', gameId, {}, deps);
    expect(res).toMatchObject({ ok: true, implicitLikes: 2 });
    const rec = await getMyKnightSelfGame('uid-alice', gameId, deps);
    expect(rec!.myKnight!.reviews).toMatchObject({
      e1: { verdict: 'like', implicit: true },
      e2: { verdict: 'like', implicit: true },
      e3: { verdict: 'unlike', note: '我會贊成' },
    });
    expect(myKnightChangedCount(rec!)).toBe(1);
    // 再按一次：都有回饋了，不再補。
    expect(await markMyKnightSelfViewed('uid-alice', gameId, {}, deps)).toMatchObject({ ok: true, implicitLikes: 0 });
  });

  it('練習回報寫不了：標記照樣存', async () => {
    const { deps, app } = setup({ reportSink: () => null });
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    await startMyKnightSelfBatch('uid-alice', deps);
    await myKnightSelfIdle();
    const st = await myKnightSelfStatus('uid-alice', deps);
    const res = await reviewMyKnightSelf('uid-alice', st.games[0].gameId, { id: 1, verdict: 'unlike', note: '我會反對' }, deps);
    expect(res).toMatchObject({ ok: true, reportSaved: false, changed: 1 });
  });

  it('分支裡的「我不會這樣」：練習回報 source = ifWorld，局號帶分支編號', () => {
    const rec = fakeSelfGame({ gameId: 'MYKNIGHT-B', seed: 's', knightId: 'k', knightName: 'AI騎士_B', batch: { batchId: 'b', batchStartedAt: 1, index: 1, batchSize: 10 } });
    expect(reportRow(rec, 0, 2, '我會出失敗', T0)).toMatchObject({ roomId: 'MYKNIGHT-B', source: 'myKnightSelf' });
    rec.myKnight!.branches.push({
      id: 2, parent: 0, depth: 1, fromEntryId: 1, fromDecision: 1, playerAction: { kind: 'team_propose', team: [1, 4, 7] }, createdAt: 1,
      line: { ...rec, actionLog: rec.myKnight!.actionLog }, reviews: {},
    });
    expect(reportRow(rec, 2, 3, '我會贊成', T0)).toMatchObject({ roomId: 'MYKNIGHT-B#2', source: 'ifWorld', botSeat: 4 });
  });

  it('練習回報的 source 寫在第 11 欄；一般回報沒有這欄', () => {
    const row: PracticeFlagRow = { at: T0, roomId: 'MYKNIGHT-1', round: 1, attempt: 1, botSeat: 10, botRole: 'loyal', kind: 'team_vote', decision: '贊成', reason: 'r', note: 'n' };
    expect(flagRowValues(row)).toHaveLength(10);
    const tagged = flagRowValues({ ...row, source: 'ifWorld' });
    expect(tagged).toHaveLength(11);
    expect(String(tagged[10])).toContain('ifWorld');
    expect(String(tagged[10])).toContain('只當驗證');
    expect(tagged[4]).toBe('0家');
  });
});

describe('樹狀 if 世界線：改了動作就分支', () => {
  async function ready(opts: Partial<MyKnightSelfDeps> = {}) {
    const env = setup(opts);
    await claimAndApprove(env.app, 'uid-alice', twoPlayerIds()[0]);
    await request(env.app).post('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    await myKnightSelfIdle();
    await viewAll(env.app, 'uid-alice');
    const st = await request(env.app).get('/api/knights/me/self-games').set('Authorization', `Bearer ${token('uid-alice')}`);
    expect(st.body.gate.pending).toBe(0);
    const gameId = st.body.games[0].gameId as string;
    const auth = { Authorization: `Bearer ${token('uid-alice')}` };
    const review = (body: Record<string, unknown>) => request(env.app).post(`/api/knights/me/self-games/${gameId}/review`).set(auth).send(body);
    const view = () => request(env.app).get(`/api/knights/me/self-games/${gameId}`).set(auth);
    const status = () => request(env.app).get('/api/knights/me/self-games').set(auth);
    return { ...env, gameId, auth, review, view, status };
  }

  it('改一步並給動作 → 排進佇列、重播出分支；分支要打完、按過「看完了」才放行下一批', async () => {
    let release: () => void = () => undefined;
    let hold: Promise<void> = Promise.resolve();
    const scripts: MyKnightScript[] = [];
    const t = await ready({
      play: async (args) => {
        if (args.script) { scripts.push(args.script); await hold; }
        return fakeSelfGame(args);
      },
    });
    hold = new Promise<void>((resolve) => { release = resolve; });
    const res = await t.review({ id: 1, verdict: 'unlike', note: '我會反對', action: { kind: 'team_vote', vote: false } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, key: 'e1', branch: 'queued', reportSaved: true });
    expect(t.sink.rows[0]).toMatchObject({ source: 'myKnightSelf', roomId: t.gameId });
    // 還在打的分支也擋門檻。
    const mid = await t.status();
    expect(mid.body).toMatchObject({ canStart: false, branchesRunning: 1 });
    expect(mid.body.gate.pending).toBe(1);
    expect((await request(t.app).post('/api/knights/me/self-games').set(t.auth)).body.code).toBe('running');
    const midView = await t.view();
    expect(midView.body.myKnight.branchJobs).toEqual([{ parent: 0, fromEntryId: 1, state: 'running' }]);
    // 還在打的分支也算沒看完（跟門檻一致）。
    expect(midView.body.myKnight.unviewed).toBe(1);
    expect(midView.body.myKnight.limits).toEqual({ maxBranches: MY_KNIGHT_MAX_BRANCHES, maxDepth: MY_KNIGHT_MAX_DEPTH });
    release();
    await myKnightSelfIdle();
    // 重播用同一個種子、父線的完整動作紀錄，分歧在第 1 個決定。
    expect(scripts[0].fork).toEqual({ d: 1, action: { kind: 'team_vote', vote: false }, note: '我會反對' });
    expect(scripts[0].log.map((x) => x.d)).toEqual([1, 2, 3]);
    const v = await t.view();
    const b1 = v.body.myKnight.branches[0];
    expect(b1).toMatchObject({ id: 1, parent: 0, depth: 1, fromEntryId: 1, fromDecision: 1, playerAction: { kind: 'team_vote', vote: false }, note: '我會反對', reviews: {} });
    expect(b1.line.winner).toBe('evil');
    expect(b1.line.entries).toHaveLength(4);
    expect(b1.line.actionLog).toBeUndefined();
    expect(v.body.myKnight.unviewed).toBe(1);
    const st = await t.status();
    expect(st.body).toMatchObject({ canStart: false, branchesRunning: 0 });
    expect(st.body.gate.games).toEqual([{ gameId: t.gameId, index: st.body.games.find((g: { gameId: string }) => g.gameId === t.gameId).myKnight.index, unviewed: 1 }]);
    // 分支裡的步也預設像我；改了寫 ifWorld 回報。
    const inBranch = await t.review({ branch: 1, id: 2, verdict: 'unlike', note: '我會出成功但說出來' });
    expect(inBranch.body).toMatchObject({ key: 'b1e2', reportSaved: true });
    expect(t.sink.rows[1]).toMatchObject({ source: 'ifWorld', roomId: `${t.gameId}#1` });
    // 分歧點（含）之前不能在分支裡改。
    expect((await t.review({ branch: 1, id: 1, verdict: 'unlike', note: 'x' })).status).toBe(400);
    // 按「這條世界線看完了」→ 放行。
    const seen = await request(t.app).post(`/api/knights/me/self-games/${t.gameId}/viewed`).set(t.auth).send({ branch: 1 });
    expect(seen.body).toMatchObject({ ok: true, line: 'b1', unviewed: 0 });
    expect((await t.status()).body.canStart).toBe(true);
  });

  it('上限：每局最多 3 個分支、最多 2 層；到上限照樣記「我不會這樣」、寫回報，只是不分支', async () => {
    const t = await ready();
    expect(MY_KNIGHT_MAX_BRANCHES).toBe(3);
    expect(MY_KNIGHT_MAX_DEPTH).toBe(2);
    // 跟原本一樣 → 不分支。
    expect((await t.review({ id: 1, verdict: 'unlike', note: '其實一樣', action: { kind: 'team_vote', vote: true } })).body.branch).toBe('same');
    // 不合法的動作 → 整個不存。
    expect((await t.review({ id: 3, verdict: 'unlike', note: 'x', action: { kind: 'team_propose', team: [1, 2] } })).status).toBe(400);
    expect((await t.review({ id: 3, verdict: 'unlike', note: 'x', action: { kind: 'team_vote', vote: true } })).status).toBe(400);
    expect((await t.review({ id: 2, verdict: 'unlike', note: 'x', action: { kind: 'quest_card', card: 'fail' } })).body.error).toBe('好人只能出成功');
    const rowsBefore = t.sink.rows.length;

    expect((await t.review({ id: 1, verdict: 'unlike', note: '反對', action: { kind: 'team_vote', vote: false } })).body.branch).toBe('queued');
    await myKnightSelfIdle();
    // 同一步改成同一個動作 → 已經分過。
    expect((await t.review({ id: 1, verdict: 'unlike', note: '反對', action: { kind: 'team_vote', vote: false } })).body.branch).toBe('duplicate');
    // 從分支 1 再分：第 2 層。
    expect((await t.review({ branch: 1, id: 3, verdict: 'unlike', note: '派 1、2、3', action: { kind: 'team_propose', team: [3, 2, 1] } })).body.branch).toBe('queued');
    await myKnightSelfIdle();
    const v = await t.view();
    expect(v.body.myKnight.branches.map((b: { id: number; parent: number; depth: number }) => [b.id, b.parent, b.depth])).toEqual([[1, 0, 1], [2, 1, 2]]);
    expect(v.body.myKnight.branches[1].playerAction).toEqual({ kind: 'team_propose', team: [1, 2, 3] });
    // 第 3 層 → 不分支，但照樣記。
    const deep = await t.review({ branch: 2, id: 4, verdict: 'unlike', note: '我會贊成', action: { kind: 'team_vote', vote: true } });
    expect(deep.body).toMatchObject({ ok: true, key: 'b2e4', branch: 'depth', reportSaved: true });
    // 第 3 個分支可以；第 4 個 → 不分支，但照樣記。
    expect((await t.review({ id: 3, verdict: 'unlike', note: '派 2、3、4', action: { kind: 'team_propose', team: [2, 3, 4] } })).body.branch).toBe('queued');
    await myKnightSelfIdle();
    const full = await t.review({ id: 3, verdict: 'unlike', note: '派 3、4、5', action: { kind: 'team_propose', team: [3, 4, 5] } });
    expect(full.body).toMatchObject({ ok: true, branch: 'limit', reportSaved: true });
    expect((await t.view()).body.myKnight.branches).toHaveLength(3);
    expect((await t.view()).body.myKnight.reviews.e3).toMatchObject({ verdict: 'unlike', note: '派 3、4、5' });
    // 每一次「我不會這樣」都寫了回報（有沒有分支都一樣）。
    expect(t.sink.rows.length - rowsBefore).toBe(6);
    // 門檻：三個分支都要看完。
    const st = await t.status();
    expect(st.body.gate.pending).toBe(3);
  });

  it('分支開打前也先等背景自我對戰手上那一局打完（跟打 10 局一樣）', async () => {
    let bgBusy = false;
    let polls = 0;
    const sleeps: number[] = [];
    let busyAtBranch: boolean | null = null;
    const t = await ready({
      sleep: async (ms) => { sleeps.push(ms); },
      backgroundBusy: () => { if (!bgBusy) return false; polls++; if (polls > 2) bgBusy = false; return bgBusy; },
      play: async (args) => {
        if (args.script) busyAtBranch = bgBusy;
        return fakeSelfGame(args);
      },
    });
    sleeps.length = 0;
    bgBusy = true;
    expect((await t.review({ id: 1, verdict: 'unlike', note: '反對', action: { kind: 'team_vote', vote: false } })).body.branch).toBe('queued');
    await myKnightSelfIdle();
    expect(sleeps.filter((ms) => ms === MY_KNIGHT_BG_WAIT_MS)).toHaveLength(2);
    expect(busyAtBranch).toBe(false);
    expect((await t.view()).body.myKnight.branches).toHaveLength(1);
  });

  it('同時送出：同一步同一個動作只排一次；寫回報的空檔按「打 10 局」會被擋（分支已經佔位）', async () => {
    const t = await ready({ play: async (args) => fakeSelfGame(args) });
    let releaseAppend: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { releaseAppend = resolve; });
    const append = t.sink.appendFlag.bind(t.sink);
    t.sink.appendFlag = async (row) => { await held; await append(row); };
    const body = { id: 1, verdict: 'unlike', note: '反對', action: { kind: 'team_vote', vote: false } };
    const first = t.review(body).then((r) => r);
    const second = t.review(body).then((r) => r);
    // 兩個都卡在寫回報：這時候按「打 10 局」→ 擋下（不會讓新的一批先跑、把這個分支擠出門檻）。
    await new Promise((resolve) => setTimeout(resolve, 50));
    const start = await request(t.app).post('/api/knights/me/self-games').set(t.auth);
    expect(start.body.code).toBe('running');
    expect((await t.status()).body.canStart).toBe(false);
    releaseAppend();
    const outcomes = [(await first).body.branch, (await second).body.branch].sort();
    expect(outcomes).toEqual(['duplicate', 'queued']);
    await myKnightSelfIdle();
    expect((await t.view()).body.myKnight.branches).toHaveLength(1);
  });

  it('分支寫不進去（紀錄太大）→ 不存、原因記 error；快取裡還是原本那一局', async () => {
    const t = await ready({
      play: async (args) => {
        const rec = fakeSelfGame(args);
        if (args.script) rec.entries[0] = { ...rec.entries[0], reason: randomBytes(450_000).toString('base64') };
        return rec;
      },
    });
    expect((await t.review({ id: 1, verdict: 'unlike', note: '反對', action: { kind: 'team_vote', vote: false } })).body.branch).toBe('queued');
    await myKnightSelfIdle();
    const v = await t.view();
    expect(v.body.myKnight.branches).toEqual([]);
    expect(v.body.myKnight.branchNote).toBe('error');
    const stored = await t.history.get(t.gameId);
    expect(stored?.record.myKnight?.branches).toEqual([]);
    expect((await t.status()).body.canStart).toBe(true);
  });

  it('重播對不上（或動作在那個局面不合法）→ 不存分支，打開那一局看得到原因', async () => {
    const t = await ready({
      play: async (args) => {
        if (args.script) throw new MyKnightReplayError('那一家在那個局面不能湖');
        return fakeSelfGame(args);
      },
    });
    expect((await t.review({ id: 1, verdict: 'unlike', note: '反對', action: { kind: 'team_vote', vote: false } })).body.branch).toBe('queued');
    await myKnightSelfIdle();
    const v = await t.view();
    expect(v.body.myKnight.branches).toEqual([]);
    expect(v.body.myKnight.branchNote).toBe('invalid');
    expect((await t.status()).body.canStart).toBe(true);
  });
});

describe('不進訓練', () => {
  it('「用我的練習局更新」讀不到「我的 AI 打的局」', async () => {
    const { startPracticeRefit, resetPracticeTrainingForTests } = await import('../services/practiceKnightTraining');
    const { app, store, history } = setup();
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    await store.setPracticeEnabled({ uid: 'uid-alice', enabled: true });
    const owner = history.ownerKeyOf('uid-alice');
    for (let i = 0; i < 8; i++) {
      await history.save({ record: fakeSelfGame({ gameId: `MYKNIGHT-T${i}`, seed: 's', knightId: 'k', knightName: 'AI騎士_X', batch: { batchId: 'b', batchStartedAt: T0, index: i + 1, batchSize: 10 }, now: () => T0 + i }), ownerKey: owner, tokenHash: 'x' });
    }
    const getSpy = vi.spyOn(history, 'get');
    const { start, done } = startPracticeRefit('uid-alice', { store, history: () => history, pause: async () => undefined });
    expect(start.ok).toBe(true);
    await done;
    // 一局都沒讀（list() 不列），結果是「練習局不夠」。
    expect(getSpy).not.toHaveBeenCalled();
    expect(store.getApprovedKnightByUid('uid-alice')?.practice?.last).toMatchObject({ note: 'tooFewGames', games: 0 });
    resetPracticeTrainingForTests();
  });
});

describe('本人練習局對照（ownPractice）', () => {
  it('真的引擎：玩家座位每個決策點都問騎士；同一局、同一位騎士結果一樣；刺客有刺殺', async () => {
    const knight = listKnights().find((k) => k.profile)!;
    const loyal = fakePracticeRecord('PRACTICE-OC1', 3);
    let pauses = 0;
    const a = await compareOwnPractice(loyal, knight.id, async () => { pauses++; });
    expect(a).not.toBeNull();
    expect(a!.length).toBeGreaterThan(0);
    expect(pauses).toBe(a!.length);
    expect(a!.map((i) => i.id)).toEqual(a!.map((_, i) => i + 1));
    // 3 家在第 2 輪第 2 次派隊（2、3、4、7家）。
    const team = a!.find((i) => i.kind === 'team_propose')!;
    expect(team).toMatchObject({ round: 2, attempt: 2, human: '派隊 2、3、4、7家' });
    expect(team.ai.startsWith('派隊 ')).toBe(true);
    expect(team.same).toBe(team.ai === team.human);
    for (const i of a!) {
      expect(i.reason.length).toBeGreaterThan(0);
      expect(i.same).toBe(i.ai === i.human);
      if (i.kind === 'team_vote') expect(['贊成', '反對']).toContain(i.human);
    }
    // 忠臣沒有任務牌、刺殺可以選。
    expect(a!.some((i) => i.kind === 'quest_card' || i.kind === 'assassinate')).toBe(false);
    expect(await compareOwnPractice(loyal, knight.id)).toEqual(a);
    const assassin = await compareOwnPractice(fakePracticeRecord('PRACTICE-OC2', 5), knight.id);
    expect(assassin!.find((i) => i.kind === 'assassinate')).toMatchObject({ human: '刺殺 1家' });
    // 沒打完 → 不能對照。
    expect(await compareOwnPractice(fakePracticeRecord('PRACTICE-OC3', 3, null), knight.id)).toBeNull();
  });

  it('API：只有本人、排進同一個佇列、不一樣的可以標；「我是對的」要寫原因；寫進練習回報 source = ownPractice；不擋門檻', async () => {
    const { app, history, sink, deps } = setup();
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    const alice = history.ownerKeyOf('uid-alice');
    const rec = fakePracticeRecord('PRACTICE-OWN1', 3);
    rec.endedAt = T0;
    await history.save({ record: rec, ownerKey: alice, tokenHash: hashPracticeHistoryToken('k'.repeat(20)) });
    const unfinished = fakePracticeRecord('PRACTICE-OWN2', 3, null);
    unfinished.status = 'unfinished';
    unfinished.endedAt = T0;
    await history.save({ record: unfinished, ownerKey: alice, tokenHash: 'x' });
    await history.save({ record: fakeSelfGame({ gameId: 'MYKNIGHT-OWN', seed: 's', knightId: 'k', knightName: 'AI騎士_X', batch: { batchId: 'b', batchStartedAt: T0, index: 1, batchSize: 10 } }), ownerKey: alice, tokenHash: 'x' });
    const auth = (uid: string): [string, string] => ['Authorization', `Bearer ${token(uid)}`];

    const list = await request(app).get('/api/knights/me/own-practice').set(...auth('uid-alice'));
    expect(list.status).toBe(200);
    expect(list.body.eligible).toBe(true);
    // 沒打完的、「我的 AI 打的局」都不列。
    expect(list.body.games.map((g: { gameId: string }) => g.gameId)).toEqual(['PRACTICE-OWN1']);
    expect(list.body.games[0].ownCompare).toBeUndefined();

    // 別人、沒有騎士的人、「我的 AI 打的局」不能對照。
    expect((await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN1/compare').set(...auth('uid-bob'))).status).toBe(403);
    await claimAndApprove(app, 'uid-bob', twoPlayerIds()[1]);
    expect((await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN1/compare').set(...auth('uid-bob'))).status).toBe(404);
    expect((await request(app).get('/api/knights/me/own-practice/PRACTICE-OWN1').set(...auth('uid-bob'))).status).toBe(404);
    expect((await request(app).post('/api/knights/me/own-practice/MYKNIGHT-OWN/compare').set(...auth('uid-alice'))).status).toBe(404);
    expect((await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN1/compare')).status).toBe(401);

    const start = await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN1/compare').set(...auth('uid-alice'));
    expect(start.status).toBe(202);
    await myKnightSelfIdle();
    const view = await request(app).get('/api/knights/me/own-practice/PRACTICE-OWN1').set(...auth('uid-alice'));
    expect(view.status).toBe(200);
    const oc = view.body.ownCompare as { knightName: string; items: Array<{ id: number; same: boolean; ai: string; human: string }>; marks: Record<string, unknown> };
    expect(oc.knightName.startsWith('AI騎士_')).toBe(true);
    expect(oc.items.length).toBeGreaterThan(0);
    expect(view.body.humanSeat).toBe(3);
    expect(view.body.job).toBeUndefined();
    expect(view.body.sheet.seats).toHaveLength(10);
    expect(view.body.sheet.voteHistory.length).toBeGreaterThan(0);
    expect(view.body.sheet.voteHistory[0].leader).toMatch(/^s[0-9]+$/);
    const listed = await request(app).get('/api/knights/me/own-practice').set(...auth('uid-alice'));
    expect(listed.body.games[0].ownCompare).toMatchObject({ total: oc.items.length, different: oc.items.filter((i) => !i.same).length, marked: 0 });

    // 一樣的不用標；不一樣的才標（真的引擎不一定有不一樣的：沒有就造一個）。
    const same = oc.items.find((i) => i.same);
    if (same) expect((await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN1/mark').set(...auth('uid-alice')).send({ id: same.id, verdict: 'ai_right' })).status).toBe(400);
    let diff = oc.items.find((i) => !i.same);
    if (!diff) {
      await history.update('PRACTICE-OWN1', (r) => { r.ownCompare!.items[0] = { ...r.ownCompare!.items[0], same: false, ai: '反對', human: '贊成' }; });
      diff = { ...oc.items[0], same: false, ai: '反對', human: '贊成' };
    }
    const meRight = request(app).post('/api/knights/me/own-practice/PRACTICE-OWN1/mark').set(...auth('uid-alice'));
    expect((await meRight.send({ id: diff.id, verdict: 'me_right' })).status).toBe(400);
    const ok = await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN1/mark').set(...auth('uid-alice')).send({ id: diff.id, verdict: 'me_right', note: '那時 5 家已經很可疑' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, id: diff.id, marked: 1, reportSaved: true, mark: { verdict: 'me_right', note: '那時 5 家已經很可疑' } });
    expect(sink.rows).toHaveLength(1);
    expect(sink.rows[0]).toMatchObject({ source: 'ownPractice', roomId: 'PRACTICE-OWN1', botSeat: 3, botRole: 'loyal' });
    expect(sink.rows[0].note).toContain('我是對的：那時 5 家已經很可疑');
    expect(sink.rows[0].decision).toBe(`AI：${diff.ai}｜我：${diff.human}`);
    expect(flagRowValues(sink.rows[0])[10]).toContain('ownPractice');
    // 別人標不了；撤回不寫回報。
    expect((await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN1/mark').set(...auth('uid-bob')).send({ id: diff.id, verdict: 'ai_right' })).status).toBe(404);
    const clear = await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN1/mark').set(...auth('uid-alice')).send({ id: diff.id, verdict: 'clear' });
    expect(clear.body).toMatchObject({ ok: true, mark: null, marked: 0, reportSaved: null });
    expect(sink.rows).toHaveLength(1);
    const aiRight = await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN1/mark').set(...auth('uid-alice')).send({ id: diff.id, verdict: 'ai_right' });
    expect(aiRight.body.mark.verdict).toBe('ai_right');
    expect(sink.rows[1].note).toMatch(/AI 說得對$/);

    // 不算進「這局看完了」的門檻，也不進訓練：練習局本身照舊、對照結果另外放。
    const status = await myKnightSelfStatus('uid-alice', deps);
    expect(status.gate.games.every((g) => g.gameId !== 'PRACTICE-OWN1')).toBe(true);
    const stored = await history.get('PRACTICE-OWN1');
    expect(stored!.record.entries).toEqual([]);
    expect(replayGameFromPracticeRecord(stored!.record)).not.toBeNull();
  });

  it('重新對照：同一位騎士 AI 動作沒變的標記保留、變了的清掉；排隊中再按 → 409', async () => {
    let release: () => void = () => undefined;
    let hold: Promise<void> | null = null;
    const { app, history } = setup({ yieldLoop: async () => { if (hold) await hold; } });
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    const alice = history.ownerKeyOf('uid-alice');
    const rec = fakePracticeRecord('PRACTICE-OWN3', 5);
    rec.endedAt = T0;
    await history.save({ record: rec, ownerKey: alice, tokenHash: 'x' });
    const auth: [string, string] = ['Authorization', `Bearer ${token('uid-alice')}`];
    expect((await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN3/compare').set(...auth)).status).toBe(202);
    await myKnightSelfIdle();
    const first = structuredClone((await history.get('PRACTICE-OWN3'))!.record.ownCompare!);
    const real = first.items.find((i) => !i.same);
    const other = first.items.find((i) => i !== real)!;
    // 一個真的不一樣的步（重新對照後一樣不一樣 → 保留）；一個假裝 AI 以前做了別的（→ 清掉）。
    await history.update('PRACTICE-OWN3', (r) => {
      const oc = r.ownCompare!;
      oc.items = oc.items.map((i) => (i.id === other.id ? { ...i, same: false, ai: '以前的動作' } : i));
      oc.marks = {
        [String(other.id)]: { verdict: 'ai_right', at: 1 },
        ...(real ? { [String(real.id)]: { verdict: 'me_right', note: '原因', at: 1 } } : {}),
      };
    });
    hold = new Promise<void>((resolve) => { release = resolve; });
    expect((await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN3/compare').set(...auth)).status).toBe(202);
    expect((await request(app).post('/api/knights/me/own-practice/PRACTICE-OWN3/compare').set(...auth)).status).toBe(409);
    const st = await request(app).get('/api/knights/me/own-practice/PRACTICE-OWN3').set(...auth);
    expect(st.body.job.state).toBe('running');
    const listed = await request(app).get('/api/knights/me/own-practice').set(...auth);
    expect(listed.body.games[0].job).toEqual({ state: 'running' });
    hold = null;
    release();
    await myKnightSelfIdle();
    const after = (await history.get('PRACTICE-OWN3'))!.record.ownCompare!;
    expect(after.items).toEqual(first.items);
    expect(after.marks).toEqual(real ? { [String(real.id)]: { verdict: 'me_right', note: '原因', at: 1 } } : {});
  });

  it('標記時那一步剛被重新對照改掉 → 不標、不寫回報；對照結果存不下 → 記 error', async () => {
    const { app, history, sink, deps } = setup();
    await claimAndApprove(app, 'uid-alice', twoPlayerIds()[0]);
    const rec = fakePracticeRecord('PRACTICE-OWN4', 3);
    rec.endedAt = T0;
    rec.ownCompare = { knightId: 'k', knightName: 'AI騎士_X', at: 1, items: [{ id: 1, kind: 'team_vote', round: 1, attempt: 1, human: '贊成', ai: '反對', same: false, reason: 'r' }], marks: {} };
    await history.save({ record: rec, ownerKey: history.ownerKeyOf('uid-alice'), tokenHash: 'x' });
    // 讀完之後、寫入之前，重新對照把那一步改成一樣。
    const racing = Object.create(history) as PracticeHistoryStore;
    racing.update = async (id, fn) => {
      await history.update(id, (r) => { r.ownCompare!.items[0] = { ...r.ownCompare!.items[0], ai: '贊成', same: true }; });
      return history.update(id, fn);
    };
    const res = await markOwnCompare('uid-alice', 'PRACTICE-OWN4', { id: 1, verdict: 'ai_right' }, { ...deps, history: () => racing });
    expect(res).toMatchObject({ ok: false, code: 'invalid' });
    expect(sink.rows).toHaveLength(0);
    expect((await history.get('PRACTICE-OWN4'))!.record.ownCompare!.marks).toEqual({});
    // 畫面上那一份對照（rev）跟伺服器上的不一樣（別的分頁重新對照過）→ 不標；一樣 → 標。
    await history.update('PRACTICE-OWN4', (r) => { r.ownCompare!.items[0] = { ...r.ownCompare!.items[0], ai: '反對', same: false }; });
    expect(await markOwnCompare('uid-alice', 'PRACTICE-OWN4', { id: 1, verdict: 'ai_right', rev: 2 }, deps)).toMatchObject({ ok: false, code: 'invalid' });
    expect(await markOwnCompare('uid-alice', 'PRACTICE-OWN4', { id: 1, verdict: 'ai_right', rev: 1 }, deps)).toMatchObject({ ok: true, marked: 1 });
    expect(sink.rows).toHaveLength(1);

    // 對照做完但寫不進去（update 回 false）→ 那一局的對照狀態記 error。
    const failing = Object.create(history) as PracticeHistoryStore;
    failing.update = async () => false;
    const auth: [string, string] = ['Authorization', `Bearer ${token('uid-alice')}`];
    const s2 = setup({ history: () => failing });
    await claimAndApprove(s2.app, 'uid-alice', twoPlayerIds()[0]);
    expect((await request(s2.app).post('/api/knights/me/own-practice/PRACTICE-OWN4/compare').set(...auth)).status).toBe(202);
    await myKnightSelfIdle();
    const view = await request(s2.app).get('/api/knights/me/own-practice/PRACTICE-OWN4').set(...auth);
    expect(view.body.note).toBe('error');
    expect(view.body.job).toBeUndefined();
  });

  it('練習回報的一列', () => {
    const rec = fakePracticeRecord('PRACTICE-R', 5);
    rec.ownCompare = { knightId: 'k', knightName: 'AI騎士_X', at: 1, items: [{ id: 1, kind: 'assassinate', round: 3, attempt: 0, human: '刺殺 1家', ai: '刺殺 2家', same: false, reason: '2 家最像梅林' }], marks: {} };
    const row = ownPracticeReportRow(rec, rec.ownCompare.items[0], { verdict: 'ai_right', at: 9 });
    expect(row).toEqual({
      at: 9, roomId: 'PRACTICE-R', round: 3, attempt: 0, botSeat: 5, botRole: 'assassin', kind: 'assassinate',
      decision: 'AI：刺殺 2家｜我：刺殺 1家', reason: '2 家最像梅林', note: 'AI騎士_X｜AI 說得對', source: 'ownPractice',
    });
  });
});
