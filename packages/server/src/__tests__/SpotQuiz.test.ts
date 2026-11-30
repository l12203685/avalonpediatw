import express from 'express';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { BOT_GAME_CATEGORY } from '@avalon/shared/stats';
import { createSpotQuizRouter } from '../routes/spotQuiz';
import { AiLearningCorpusService } from '../services/aiLearningCorpus';
import type { AccountRecord } from '../services/githubAuthAccounts';
import {
  MemoryPlayerKnightsBackend,
  PlayerKnightsStore,
} from '../services/playerKnightsStore';
import {
  REPLAY_QUIZ_ACTIONS,
  type ReplayQuizDataset,
} from '../services/replayQuizService';
import {
  GitHubSpotQuizBackend,
  MemorySpotQuizBackend,
  SPOT_QUIZ_PATH,
  SPOT_QUIZ_TAGS,
  spotQuizRepoConfig,
  SpotQuizService,
  SpotQuizStore,
  type KnightPredictor,
} from '../services/spotQuizService';

const TEST_JWT_SECRET = 'test-spot-quiz-secret';
const FIXED_NOW = new Date('2026-11-30T06:00:00.000Z');

const DATASET_FIELDS = [
  'id', 'src', 'date', 'cat', 'slot', 'note', 'config', 'outcome', 'kill',
  'seats', 'missions', 'rounds', 'state', 'firstTeam', 'lakes', 'claims',
  'captains', 'votes', 'lineup',
] as const;

const TEST_PLAYERS = [
  'AlicePlayer',
  '秘銀騎士',
  '阿瓦隆王',
  '神秘路人甲',
  '湖中仙子測試員',
  '梅林大師',
  '派西維爾專家',
  '莫甘娜幻術師',
  '莫德雷德暗影',
  '奧伯倫孤狼',
] as const;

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

function makeSyntheticRow(opts: {
  id: string;
  date: string;
  catIndex?: number;
  aliceSeat?: number;
}): unknown[] {
  const aliceSeat = opts.aliceSeat ?? 1;
  const seats = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];
  const alicePos = seats.indexOf(0);
  const targetPos = aliceSeat - 1;
  [seats[alicePos], seats[targetPos]] = [seats[targetPos], seats[alicePos]];

  const votes: Array<[number, number, string, string]> = [
    [1, 1, '156', '156'],
    [1, 2, '567', '125678'],
    [2, 1, '5678', '156789'],
    [3, 1, '1567', '156780'],
    [4, 1, '56789', '567890'],
  ];

  return [
    opts.id,
    0,
    opts.date,
    opts.catIndex ?? 0,
    1,
    [],
    '123456',
    1,
    '6',
    seats,
    'ooo|oooo|ooox|ooooo|',
    'BBRB-',
    0,
    '156',
    '0117--',
    '01x17o',
    '2111',
    votes,
    [],
  ];
}

function makeTestDataset(): ReplayQuizDataset {
  return {
    fields: [...DATASET_FIELDS],
    vocab: {
      category: ['一般', BOT_GAME_CATEGORY],
      outcome: ['三紅', '三藍死', '三藍活'],
      noteTags: [],
    },
    players: [...TEST_PLAYERS],
    games: [
      makeSyntheticRow({ id: 'SECRET_GAME_OLD_001', date: '2026-10-01' }),
      makeSyntheticRow({ id: 'SECRET_GAME_BOT_002', date: '2026-09-15', catIndex: 1 }),
    ],
  };
}

async function createTestApp(opts: {
  dataset?: ReplayQuizDataset;
  predictor?: KnightPredictor;
  approveAlice?: boolean;
} = {}) {
  const spotStore = new SpotQuizStore(new MemorySpotQuizBackend());
  const knightsStore = new PlayerKnightsStore(new MemoryPlayerKnightsBackend());
  const corpus = new AiLearningCorpusService({
    now: () => FIXED_NOW.getTime(),
    supabaseReady: () => false,
    githubFile: null,
  });

  if (opts.approveAlice !== false) {
    const claim = await knightsStore.submitClaim({
      uid: 'uid-alice',
      displayName: 'Alice',
      playerId: 'AlicePlayer',
      knightId: 'knight-alice',
    });
    if (claim.ok) {
      await knightsStore.reviewClaim({
        claimId: claim.data.id,
        decision: 'approved',
        adminEmail: 'L12203685@gmail.com',
      });
    }
  }

  const service = new SpotQuizService({
    store: spotStore,
    loadDataset: () => opts.dataset ?? makeTestDataset(),
    now: () => FIXED_NOW,
    predictor: opts.predictor,
    recordCorpus: (entry) => corpus.record(entry),
  });

  const accounts: Record<string, AccountRecord> = {
    'uid-alice': makeAccount('uid-alice', 'alice-private@example.com'),
    'uid-bob': makeAccount('uid-bob', 'bob-unapproved@example.com'),
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/spot-quiz',
    createSpotQuizRouter({
      service,
      playerKnightsStore: knightsStore,
      disableRateLimit: true,
      auth: {
        jwtSecret: TEST_JWT_SECRET,
        findAccountByUserId: async (uid) => accounts[uid] ?? null,
      },
    }),
  );

  return { app, service, spotStore, knightsStore, corpus };
}

describe('SpotQuiz — 權限控管（已登入且有核准玩家 ID 即可使用）', () => {
  it('未登入、訪客回 401；已登入但未核准玩家 ID 回 403；一般已核准玩家（非站長）回 200', async () => {
    const { app } = await createTestApp();
    const guestToken = makeToken({ sub: 'guest-1', displayName: '訪客', provider: 'guest' });
    const unapprovedToken = makeToken({ sub: 'uid-bob', displayName: 'Bob', provider: 'email' });
    const approvedToken = makeToken({ sub: 'uid-alice', displayName: 'Alice', provider: 'email' });

    // 未帶 token → 401
    expect((await request(app).get('/api/spot-quiz/next')).status).toBe(401);
    expect((await request(app).get('/api/spot-quiz/me/stats')).status).toBe(401);
    expect((await request(app).post('/api/spot-quiz/answer').send({ questionId: 'q1', answer: true })).status).toBe(401);

    // 訪客 → 401
    expect((await request(app).get('/api/spot-quiz/next').set('Authorization', `Bearer ${guestToken}`)).status).toBe(401);

    // 已登入但無核准玩家 ID → 403
    const bobNext = await request(app)
      .get('/api/spot-quiz/next')
      .set('Authorization', `Bearer ${unapprovedToken}`);
    expect(bobNext.status).toBe(403);
    expect(bobNext.body.code).toBe('not_approved');

    // 一般已核准玩家（非站長）→ 200
    const aliceNext = await request(app)
      .get('/api/spot-quiz/next')
      .set('Authorization', `Bearer ${approvedToken}`);
    expect(aliceNext.status).toBe(200);
    expect(aliceNext.body.playerId).toBe('AlicePlayer');
    expect(aliceNext.body.question).toBeTruthy();
    expect(aliceNext.body.availableTags).toEqual(SPOT_QUIZ_TAGS);
  });
});

describe('SpotQuiz — 匿名座位與主動學習挑題排序', () => {
  it('題目 payload 嚴格匿名（僅用 1家～9家、0家），絕不洩漏玩家名稱、對局 ID、日期或真實答案', async () => {
    const { app } = await createTestApp();
    const aliceToken = makeToken({ sub: 'uid-alice', displayName: 'Alice', provider: 'email' });

    for (const action of REPLAY_QUIZ_ACTIONS) {
      const res = await request(app)
        .get(`/api/spot-quiz/next?action=${action}`)
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(res.status).toBe(200);
      expect(res.body.question).toBeTruthy();

      const serialized = JSON.stringify(res.body.question);
      for (const name of TEST_PLAYERS) {
        expect(serialized).not.toContain(name);
      }
      expect(serialized).not.toContain('SECRET_GAME_OLD_001');
      expect(serialized).not.toContain('2026-10-01');
      expect(serialized).not.toContain('actualAnswer');
      expect(res.body.question.seats.map((s: { label: string }) => s.label)).toContain('0家');
      expect(res.body.question.seats.map((s: { label: string }) => s.label)).toContain('1家');
    }
  });

  it('主動學習排序：優先挑出「玩家騎士與百科 AI 意見分歧」的高分歧局面', async () => {
    // 讓 predictor 只在 action === 'team' 時製造玩家騎士與百科 AI 的意見分歧
    const predictor: KnightPredictor = (item, knightId) => {
      if (item.question.action === 'team') {
        return knightId === 'knight-alice' ? [1, 2, 3] : [1, 5, 6];
      }
      if (item.question.action === 'vote') return true;
      if (item.question.action === 'lakeTarget') return 7;
      if (item.question.action === 'lakeClaim') return 'good';
      return 6;
    };

    const { app } = await createTestApp({ predictor });
    const aliceToken = makeToken({ sub: 'uid-alice', displayName: 'Alice', provider: 'email' });

    const first = await request(app)
      .get('/api/spot-quiz/next')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(first.status).toBe(200);
    // 即使 assassinate 分數高，team 因為有騎士分歧 (+50 +10 +15 = 75) > assassinate (+35 +20 +15 = 70)
    // 應優先出現分歧題
    expect(first.body.priorityKind).toBe('disagreement');
    expect(first.body.question.action).toBe('team');
  });
});

describe('SpotQuiz — 隱私嚴格分層與統一學習語料寫入', () => {
  it('理由原文僅存私人儲存，公開端點只回標籤統計，且統一語料寫入 spot_quiz 不含個資或理由原文', async () => {
    const predictor: KnightPredictor = (item, knightId) => {
      if (item.question.action === 'team') {
        return knightId === 'knight-alice' ? [1, 5, 6] : [1, 2, 3];
      }
      if (item.question.action === 'vote') return true;
      if (item.question.action === 'lakeTarget') return 7;
      if (item.question.action === 'lakeClaim') return 'good';
      return 6;
    };

    const { app, spotStore, corpus } = await createTestApp({ predictor });
    const aliceToken = makeToken({ sub: 'uid-alice', displayName: 'Alice', provider: 'email' });

    const nextRes = await request(app)
      .get('/api/spot-quiz/next?action=team')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(nextRes.status).toBe(200);
    const qId = nextRes.body.question.questionId as string;

    const secretReason = '這是我的私人思考筆記：因為 4家 第一輪的節奏很怪，聯絡信箱 alice-private@example.com';
    const ansRes = await request(app)
      .post('/api/spot-quiz/answer')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        questionId: qId,
        answer: [1, 5, 6],
        tags: ['首局不帶自己', '外白洗尾'],
        reason: secretReason,
      });

    expect(ansRes.status).toBe(200);
    expect(ansRes.body.matchedKnight).toBe(true);
    expect(ansRes.body.knightAnswer).toEqual([1, 5, 6]);
    expect(ansRes.body.tags).toEqual(['首局不帶自己', '外白洗尾']);
    expect(ansRes.body.stats.totalAnswered).toBe(1);
    expect(ansRes.body.stats.topTags[0]).toMatchObject({ count: 1 });

    // 1. 私人儲存有保留理由原文與 uid
    const savedPrivate = spotStore.getAnswersByPlayer('AlicePlayer');
    expect(savedPrivate).toHaveLength(1);
    expect(savedPrivate[0].reason).toBe(secretReason);
    expect(savedPrivate[0].uid).toBe('uid-alice');

    // 2. 公開端點 `/api/spot-quiz/public/:knightId` 只回標籤統計與次數，絕不洩漏理由原文、uid、email、對局 ID
    const pubRes = await request(app).get('/api/spot-quiz/public/knight-alice');
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.totalAnswers).toBe(1);
    expect(pubRes.body.byAction.team).toBe(1);
    expect(pubRes.body.topTags.map((t: { tag: string }) => t.tag).sort()).toEqual(['外白洗尾', '首局不帶自己']);

    const pubText = JSON.stringify(pubRes.body);
    expect(pubText).not.toContain(secretReason);
    expect(pubText).not.toContain('私人思考筆記');
    expect(pubText).not.toContain('uid-alice');
    expect(pubText).not.toContain('alice-private@example.com');
    expect(pubText).not.toContain('SECRET_GAME_OLD_001');

    // 3. 統一學習語料寫入 source='spot_quiz'，含結構化決策＋標籤，絕不含理由原文、uid、email 或玩家名
    const stats = corpus.getStats();
    expect(stats.bySource.spot_quiz.records).toBe(1);
    expect(stats.bySource.spot_quiz.decisions).toBe(1);

    const exported = corpus.exportSnapshot({ source: 'spot_quiz' });
    expect(exported).toHaveLength(1);
    expect(exported[0].source).toBe('spot_quiz');
    expect(exported[0].decisions[0].phase).toBe('team_select');
    expect(exported[0].decisions[0].action.teamSeats).toEqual([1, 5, 6]);
    expect(exported[0].decisions[0].tags).toEqual(['首局不帶自己', '外白洗尾']);
    expect(exported[0].decisions[0].reason).toBeUndefined();

    const corpusText = JSON.stringify(exported[0]);
    expect(corpusText).not.toContain('私人思考筆記');
    expect(corpusText).not.toContain('uid-alice');
    expect(corpusText).not.toContain('alice-private@example.com');
    expect(corpusText).not.toContain('AlicePlayer');

    // 4. 個人統計端點 `/me/stats` 正常回傳
    const meStats = await request(app)
      .get('/api/spot-quiz/me/stats')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(meStats.status).toBe(200);
    expect(meStats.body.stats.totalAnswered).toBe(1);
    expect(meStats.body.recent).toHaveLength(1);
  });

  it('拒絕不在白名單的思考標籤，避免自由文字透過標籤流入公開統計', async () => {
    const { app } = await createTestApp();
    const aliceToken = makeToken({ sub: 'uid-alice', displayName: 'Alice', provider: 'email' });

    const nextRes = await request(app)
      .get('/api/spot-quiz/next?action=vote')
      .set('Authorization', `Bearer ${aliceToken}`);
    const qId = nextRes.body.question.questionId as string;

    const badRes = await request(app)
      .post('/api/spot-quiz/answer')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        questionId: qId,
        answer: true,
        tags: ['任意自訂含有個資的標籤'],
      });
    expect(badRes.status).toBe(400);
    expect(badRes.body.code).toBe('invalid_tags');
  });

  it('沿用 GITHUB_ACCOUNTS_* 且不新增環境變數，指向 bot-state/spot-quiz.json', async () => {
    expect(SPOT_QUIZ_PATH).toBe('bot-state/spot-quiz.json');
    expect(spotQuizRepoConfig({})).toBeNull();

    const cfg = spotQuizRepoConfig({
      GITHUB_ACCOUNTS_TOKEN: 'ghp_test',
      GITHUB_ACCOUNTS_REPO: 'owner/private-repo',
      GITHUB_ACCOUNTS_BRANCH: 'main',
    });
    expect(cfg).toEqual({
      token: 'ghp_test',
      repo: 'owner/private-repo',
      branch: 'main',
      path: 'bot-state/spot-quiz.json',
      api: 'https://api.github.com',
    });

    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({}),
    });
    const ghBackend = new GitHubSpotQuizBackend(cfg!, mockFetch as unknown as typeof fetch);
    expect(await ghBackend.load()).toBeNull();
  });
});
