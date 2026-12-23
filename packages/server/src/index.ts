import { createServer } from 'http';
import path from 'path';
import express, { Express } from 'express';
import cors from 'cors';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { Server as SocketIOServer } from 'socket.io';
import { initializeFirebase } from './services/firebase';
import { isSupabaseReady } from './services/supabase';
import { authenticateSocket } from './middleware/auth';
import { GameServer } from './socket/GameServer';
import { authRouter } from './routes/auth';
import { apiRouter } from './routes/api';
import { friendsRouter } from './routes/friends';
import { feedbackRouter } from './routes/feedback';
import { aiGamesRouter } from './routes/aiGames';
import { dailyQuizRouter } from './routes/dailyQuiz';
import { flushDailyWebAnswers } from './bots/dailyQuestion/webAnswers';
import { findOfficialKnightByPlayerId, knightsRouter } from './routes/knights';
import { replayQuizRouter } from './routes/replayQuiz';
import { spotQuizRouter } from './routes/spotQuiz';
import { listKnights, setLiveKnightAdjustProvider } from './arena/knights';
import { getPlayerKnightsStore } from './services/playerKnightsStore';
import { setPracticeHistorySource } from './services/practiceKnightTraining';
import { myKnightSelfBusy, setMyKnightSelfSources } from './services/myKnightSelfGames';
import { createPracticeReportWriter } from './practice/PracticeReportWriter';
import { reportsRouter } from './routes/reports';
import { seatFillerRouter } from './routes/seatFiller';
import { analysisRouter } from './routes/analysis';
import { statsRouter } from './routes/stats';
import { claimsRouter } from './routes/claims';
import { adminImportRouter } from './routes/adminImport';
import { healthDeepRouter } from './routes/healthDeep';
import { versionRouter } from './routes/version';
import {
  startSelfPlayScheduler,
  stopSelfPlayScheduler,
  getSelfPlayStatus,
  setSelfPlayActivityProbe,
} from './ai/SelfPlayScheduler';
import { flushLearningCorpus } from './services/aiLearningCorpus';
import { flushPrivateStores, privateStoresHealth } from './services/privateJsonStore';
import { ensureAdminsSeed } from './services/AdminService';
import {
  initializeBots,
  registerBotRoutes,
  shutdownBots,
  syncLineWebhookEndpointAtBoot,
  startLineWebhookWatchdog,
  startStatsDigest,
} from './bots/index';
import { mountJsonBodyParsers } from './middleware/rawBody';
import { startPearlAfterListen } from './bots/pearl';
import { startSijiPush } from './bots/siji';
import { initializeAsyncNotifier } from './services/AsyncNotifier';
import { startKeepAlive } from './services/keepAlive';
import { startNightlyDispatch } from './services/nightlyDispatch';
import { startThreadsDispatch } from './services/threadsDispatch';
import { setLiveRestartStatusSource, setLiveRoomCountsSource } from './services/deploySafety';
import { getLiveStateStore } from './services/liveStateStore';
import { LiveRestore } from './socket/liveSnapshot';
import { getProcessGuardStatus, installProcessGuards } from './services/processGuards';

// 漏接的 promise 錯誤只記一行，不讓整台重開、房間全丟（2026-12-09；services/processGuards.ts）。
installProcessGuards();

const app: Express = express();

// Environment
const NODE_ENV = process.env.NODE_ENV || 'development';
// Allow all origins for prototype; lock down later with CORS_ORIGIN env var
// Parse comma-separated origins into an array so cors() matches per-request
const CORS_ORIGIN: string | string[] | true = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.includes(',')
    ? process.env.CORS_ORIGIN.split(',').map(o => o.trim())
    : process.env.CORS_ORIGIN
  : true;

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(cors({ origin: CORS_ORIGIN, credentials: true }));

// ── Reverse proxy: /line/* → edward-listen-bot on localhost:5678 ──────────────
// Shares the avalon backend tunnel (cloudflared quick tunnel as of 2026-04-26;
// historically ngrok, since deprecated) so edward-listen-bot can receive LINE
// webhooks without needing its own public hostname.
// MUST be mounted BEFORE express.json() so the raw request body reaches the
// LINE bot unchanged — LINE signature verification depends on exact byte match.
// Using v3 pathFilter (instead of app.use('/line', ...)) so the full original
// URL (/line/webhook/<bot>) is forwarded — with app.use mount, req.url is
// stripped of the mount prefix and Flask returns 404.
const LISTEN_BOT_TARGET =
  process.env.LISTEN_BOT_TARGET || 'http://localhost:5678';
app.use(
  createProxyMiddleware({
    target: LISTEN_BOT_TARGET,
    changeOrigin: false,
    pathFilter: '/line/**',
  })
);

// Keep the raw bytes for LINE webhook signature verification (middleware/rawBody.ts).
// The LINE webhook gets a 1 MB limit (several long texts in one delivery).
mountJsonBodyParsers(app);

// ── 極簡 HTML 多人客戶端 (packages/server/public) ──────────────────────────────
// 與 Socket.IO 同源（避免 CORS），玩家直接開 `<backend>/play` 就能用純 HTML 多人。
// __dirname 在 dev(tsx=src) 與 prod(node=dist) 下 `../public` 都指向 packages/server/public。
// express.static 只命中實體檔案，不會遮蔽 /auth、/api 等路由。
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
app.use(express.static(PUBLIC_DIR));
app.get('/play', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'play.html')));

// OAuth routes（不需要 Socket 認證，掛在 Socket 之前）
app.use('/auth', authRouter);

// REST API routes
app.use('/api', apiRouter);
app.use('/api/friends', friendsRouter);
app.use('/api/feedback', feedbackRouter);
// 網站「百科AI 對局」：DC 論壇的百科AI對局紀錄＋「這步怪怪的」回饋（Edward 2026-11-05）
app.use('/api/ai-games', aiGamesRouter);
app.use('/api/daily-quiz', dailyQuizRouter);
// 統一 AI騎士（B2）：帳號認領玩家 ID、站長審核、第 2 層私人儲存與公開開關 API
app.use('/api/knights', knightsRouter);
// 統一 AI騎士（C）：站長私人重玩測驗（30 天以前歷史局，全匿名座位，私人作答統計）
app.use('/api/replay-quiz', replayQuizRouter);
// 出題學思考（4.6）：所有已核准玩家匿名出題、主動學習挑題與去個資學習語料
app.use('/api/spot-quiz', spotQuizRouter);
// 網站「回報與修正」：百科回報與處理狀態（DC 同步閒聊裡 bot 貼的【百科回報】＋狀態行；站長 2026-11-19）
app.use('/api/reports', reportsRouter);
// 網站「叫百科AI 補位」：不在 LINE／DC 群組的人也能叫補位機器人（站長 2026-11-19；限制跟 LINE／DC 共用）
app.use('/api/seat-filler', seatFillerRouter);
app.use('/api/analysis', analysisRouter);
// #98 追蹤對戰統計：同贏率 / 同敗率 / 獨立勝率 + 50 場時間序列
app.use('/api/stats', statsRouter);
// Claim system: /api/claims/* (player) + /api/admin/* (admin whitelist)
app.use('/api', claimsRouter);
// #49 history import (hineko_20260424_1035): admin-only bulk game import
//   POST /api/admin/games/import/json — upload ProAvalon JSON array
//   POST /api/admin/games/import/sheets — 501 stub (CLI only for now)
app.use('/api', adminImportRouter);
// Deep health: /api/health/deep — dependency probe (Plan v2 R0-C)
app.use('/api', healthDeepRouter);
// Build version: /api/version — used by web client to detect deploys and
// prompt refresh on stale browser/PWA cache (P0 2026-04-23 guest stabilize)
app.use('/api', versionRouter);

// HTTP server (needed for Socket.IO)
const httpServer = createServer(app);

// Socket.IO server
const io = new SocketIOServer(httpServer, {
  cors: {
    origin: CORS_ORIGIN,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

// Health check — must be defined before main() so listen() can serve it immediately
let firebaseInitialized = false;
app.get('/health', (_req, res) => {
  res.json({
    status: firebaseInitialized ? 'ok' : 'initializing',
    timestamp: new Date().toISOString(),
    environment: NODE_ENV,
    supabase: isSupabaseReady() ? 'connected' : 'not configured',
    selfPlay: getSelfPlayStatus(),
    process: getProcessGuardStatus(),
    stores: privateStoresHealth(),
  });
});

const PORT = process.env.PORT || 3001;

// Bootstrap: fully prepare Socket.IO (Firebase + auth middleware + connection handler)
// BEFORE binding the HTTP port. This eliminates the Render cold-start race where
// clients connected into a listening socket whose connection handler wasn't attached
// yet, causing `socket.once('auth:success')` to time out on the client.
async function main() {
  // 0. Critical env vars — fail fast before binding any port
  if (!process.env.JWT_SECRET) {
    console.error('[FATAL] JWT_SECRET env var is not set. Refusing to start.');
    process.exit(1);
  }

  // 1. Firebase — required for ID-token verification in authenticateSocket middleware
  try {
    await initializeFirebase();
    firebaseInitialized = true;
    console.log('✓ Firebase initialized');
    // Seed admin whitelist (idempotent — no-op if already seeded)
    await ensureAdminsSeed();
  } catch (err) {
    console.error('Firebase initialization failed:', err);
    // Continue anyway — individual auth will fail but health checks + guest-only
    // flows should still be reachable. Flag stays false so /health reports 'initializing'.
  }

  // 2. Attach Socket.IO auth middleware (must run before any connection lands)
  io.use(authenticateSocket);

  // 3. Start GameServer — this binds `io.on('connection', ...)` handlers
  const gameServer = new GameServer(io);
  gameServer.start();
  // /api/bots/status → live：現在重啟的話誰會丟掉東西（scripts/deployGate.mjs 讀它）。
  setLiveRoomCountsSource(() => gameServer.liveCounts());
  // 伺服器更新時保存進度（socket/liveSnapshot.ts）：開機把舊的那台存的房間接回來，之後 5 分鐘內每 10 秒再看一次
  // （舊的那台在新的起來 60 秒後才收到 SIGTERM、才存檔）。存在私人試算表（services/liveStateStore.ts），不用新設定。
  liveRestore = new LiveRestore(gameServer, getLiveStateStore().store);
  gameServer.attachLiveRestore(liveRestore);
  setLiveRestartStatusSource(() => liveRestore?.status() ?? null);
  liveRestore.startBootPolling();
  console.log(
    firebaseInitialized
      ? '✓ Socket.IO game server started'
      : 'Socket.IO game server started (Firebase unavailable)'
  );

  // 3b. 預載玩家騎士第 2 層私人儲存，並接上正式對局即時疊加
  const playerKnightsStore = getPlayerKnightsStore();
  // 開機直接核准舊的 pending 時，跟站長核准一樣從玩家 ID 找官方騎士。
  playerKnightsStore.setKnightIdResolver((pid) => findOfficialKnightByPlayerId(listKnights(), pid)?.id ?? null);
  void playerKnightsStore.ready();
  // 擁有者的調整＋練習層；撤銷／解除綁定的騎士連 profile.json 同步進來的練習層也不用（`liveOverlayFor`）。
  setLiveKnightAdjustProvider((knightId, baseName) => playerKnightsStore.liveOverlayFor(knightId, baseName));
  // 「用我的練習局更新」讀 GameServer 的「我的練習局」（services/practiceKnightTraining.ts）。
  setPracticeHistorySource(() => gameServer.getPracticeHistoryStore());
  // 「讓我的 AI 打 10 局」（services/myKnightSelfGames.ts）：「我不會這樣」寫進練習回報（標 source，只當驗證）；
  // 有真人在打（正式局、練習局）時放慢。
  const myKnightReport = createPracticeReportWriter(process.env).writer;
  setMyKnightSelfSources({
    reportSink: () => myKnightReport,
    activity: () => {
      const c = gameServer.liveCounts();
      return c.roomsInGameWithHumans + c.practiceInGame;
    },
    // 背景自我對戰手上那一局還沒打完就先等（它打完會讓路），兩邊不同時開局。
    backgroundBusy: () => getSelfPlayStatus().batchRunning,
  });

  // 4. Start self-play scheduler after game server is ready (yields whenever human rooms are active)
  setSelfPlayActivityProbe(() => {
    const c = gameServer.liveCounts();
    // 「我的 AI 打 10 局」在打的時候背景自我對戰也讓路：兩邊各自只在開局前看記憶體，同時開局會疊在一起。
    return c.roomsInGameWithHumans + c.practiceInGame + c.roomsInLobbyWithHumans + myKnightSelfBusy();
  });
  startSelfPlayScheduler();

  // 5. Initialize Line/Discord bots and register their webhook + status routes.
  //    Safe even when bot env vars are missing — init no-ops and routes skip
  //    the adapter whose bot didn't come up. Keep this before listen() so that
  //    /webhook/line is reachable the moment the HTTP port binds.
  try {
    await initializeBots();
    registerBotRoutes(app);
    // #82 three-way sync: now that the ChatMirror singleton exists, wire the
    // lobby ingest callback so inbound LINE / Discord messages appear in the
    // lobby UI. Must run AFTER initializeBots, before the HTTP port binds so
    // the very first webhook delivery lands in a fully-wired pipeline.
    gameServer.wireChatMirrorIngest();
  } catch (err) {
    console.error('Bot initialization failed:', err);
    // Non-fatal in development; production rethrows inside initializeBots.
  }

  // 5b. Initialise the AsyncNotifier singleton (棋瓦 P2). Must run AFTER
  //     initializeBots so the live Discord / LINE adapters can resolve the
  //     bot singletons lazily. Idempotent; safe under hot-reload.
  //     `webBaseUrl` defaults to process.env.WEB_BASE_URL → http://localhost:5173
  //     (handled inside AsyncNotifierConfig).
  initializeAsyncNotifier({
    webBaseUrl: process.env.WEB_BASE_URL,
  });
  console.log('✓ AsyncNotifier initialised (async-mode push fan-out armed)');

  // 6. Finally bind the HTTP port — now any connection has a complete handler chain
  httpServer.listen(PORT, () => {
    console.log(`\nAvalon server running on port ${PORT}`);
    console.log(`CORS Origin: ${CORS_ORIGIN}`);
    console.log(`Environment: ${NODE_ENV}\n`);

    // 7. LINE webhook URL ownership (Layer 1) — must run after the port is
    //    bound because LINE test-calls the endpoint. Fire-and-forget; the
    //    outcome is logged and exposed on /api/bots/status. Re-tests for a few
    //    minutes while a Render deploy still routes traffic to the old instance.
    void syncLineWebhookEndpointAtBoot().finally(() => startLineWebhookWatchdog());
    // 珍珠（貓腳印）：自己的 LINE 頻道 webhook 網址＋選填的 Discord bot；沒開就什麼也不做。
    startPearlAfterListen();
    // 四季（站長自用的 LINE 推播，bots/siji）：沒設 token 就什麼也不做。
    startSijiPush();

    // 8. Render Free sleeps after 15 min without inbound traffic, which drops
    //    the Discord gateway and wipes in-memory state. Self-ping the public
    //    URL (no-op off Render / when KEEP_ALIVE=false). services/keepAlive.ts
    startKeepAlive();
    // 每晚 18:35（台灣）觸發牌譜記錄員＋百科AI 每晚補位（不再只靠 Claude 排程）。services/nightlyDispatch.ts
    startNightlyDispatch();
    // 每天 07:07（台灣，THREADS_POST_HOUR）觸發 Threads 每日發文：整併跑完時 workflow 自己會先發，這裡是一大早的備援。services/threadsDispatch.ts
    startThreadsDispatch();

    // 9. Weekly stats digest — Mondays 12:00 +08, leaderboard to the Discord
    //    mirror channel + LINE reply queue (STATS_DIGEST_ENABLED=false = off).
    startStatsDigest();
  });
}

main().catch(err => {
  console.error('Fatal: server bootstrap failed', err);
  process.exit(1);
});

let liveRestore: LiveRestore | null = null;

// Graceful shutdown (2026-11-25). Render sends SIGTERM on every deploy (and
// before a free instance sleeps) and waits 30 s before SIGKILL. Use that time
// to write the open 模擬瓦 exercises to the private state repo so they are
// still there after the restart (bots/simulation/persist.ts). Before this
// there was no handler at all: node runs as PID 1 in the container, where an
// unhandled SIGTERM is ignored, so the old instance simply ran on until it was
// killed. A second signal exits right away.
//
// 2026-11-26（站長：「…或是會影響就會儲存進度」）：同時把有真人的房間存起來（遊戲內回饋、練習局回答先寫掉），
// 新的那台接回來（socket/liveSnapshot.ts）。Render 預設只等 30 秒，所以最多等 25 秒就結束。
let shuttingDown = false;
const SHUTDOWN_BUDGET_MS = 25_000;
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) process.exit(0);
  shuttingDown = true;
  console.log(`${signal} received: saving rooms and bot state before exit`);
  setTimeout(() => process.exit(0), SHUTDOWN_BUDGET_MS).unref();
  stopSelfPlayScheduler();
  void Promise.allSettled([
    liveRestore ? liveRestore.saveOnShutdown() : Promise.resolve(0),
    shutdownBots(),
    flushLearningCorpus(),
    flushDailyWebAnswers(),
    flushPrivateStores(),
  ]).finally(() => process.exit(0));
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

export { app };
