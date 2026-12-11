import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Room, Role } from '@avalon/shared';
import { SelfPlayEngine } from '../ai/SelfPlayEngine';
import { HeuristicAgent } from '../ai/HeuristicAgent';
import { SelfPlaySchedulerController } from '../ai/SelfPlayScheduler';
import {
  AiLearningCorpusService,
  buildCorpusFromAiRoomGame,
  buildCorpusFromPracticeGame,
  buildCorpusFromSelfPlay,
  buildCorpusFromSimAnswer,
  buildCorpusFromSimReveal,
  sanitizeCorpusText,
  setAiLearningCorpusForTest,
  type LearningCorpusRecord,
} from '../services/aiLearningCorpus';
import { requestForcedGc, resetForcedGcForTests } from '../services/heapPressure';
import type { PracticeSession } from '../practice/PracticeSessions';
import type { SimGame } from '../bots/simulation/scenario';
import type { SimSession } from '../bots/simulation/session';
import type { DbGameEvent } from '../services/supabase';

// ── Test Fixtures ───────────────────────────────────────────────────────────

function makeTestRoom(opts: {
  id: string;
  withHuman?: boolean;
}): Room {
  const roles: Role[] = ['merlin', 'percival', 'loyal', 'assassin', 'morgana'];
  const players: Room['players'] = {};
  for (let i = 0; i < 5; i++) {
    const isHuman = opts.withHuman && i === 0;
    const pid = isHuman ? 'firebase-uid-secret-alice' : `bot-${i + 1}`;
    const role = roles[i];
    players[pid] = {
      id: pid,
      name: isHuman ? 'Alice RealName' : `AI騎士_ED_0${i + 1}`,
      role,
      team: role === 'assassin' || role === 'morgana' ? 'evil' : 'good',
      status: 'active',
      isBot: !isHuman,
      createdAt: 1_700_000_000_000,
    };
  }
  const pIds = Object.keys(players);
  return {
    id: opts.id,
    name: 'Test Room',
    host: pIds[0],
    players,
    state: 'ended',
    currentRound: 3,
    leaderIndex: 0,
    questTeam: [],
    votes: {},
    questVotes: {},
    failCount: 0,
    questResults: ['success', 'success', 'success', 'pending', 'pending'],
    evilWins: false,
    endReason: 'assassination_failed',
    assassinTargetId: pIds[2],
    voteHistory: [
      {
        round: 1,
        attempt: 1,
        leader: pIds[0],
        team: [pIds[0], pIds[1]],
        approved: true,
        votes: {
          [pIds[0]]: true,
          [pIds[1]]: true,
          [pIds[2]]: true,
          [pIds[3]]: false,
          [pIds[4]]: false,
        },
      },
    ],
    questHistory: [
      { round: 1, team: [pIds[0], pIds[1]], result: 'success', failCount: 0 },
    ],
    ladyOfTheLakeHistory: [
      {
        round: 2,
        holderId: pIds[4],
        targetId: pIds[0],
        result: 'good',
        declared: true,
        declaredClaim: 'good',
      },
    ],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_060_000,
  };
}

function makePracticeSession(roomId: string, ownerId: string): PracticeSession {
  return {
    roomId,
    ownerId,
    options: { seat: 1, role: 'merlin', knight: 'ed', lineup: null, fill: 'baike' },
    botIds: ['bot-2', 'bot-3', 'bot-4', 'bot-5'],
    createdAt: 1_700_000_000_000,
    lastActivityAt: 1_700_000_060_000,
    endedAt: 1_700_000_060_000,
    entries: [
      {
        id: 1,
        at: 1_700_000_010_000,
        round: 1,
        attempt: 1,
        kind: 'team_vote',
        botSeat: 2,
        botRole: 'percival',
        botTeam: 'good',
        action: '贊成',
        detail: { vote: true },
        reason: '隊伍含兩名低嫌疑玩家 alice@example.com https://evil.test/secret',
        rule: 'percival_approve_clean',
      },
    ],
    flaggedEntryIds: new Set(),
    lastFlagAt: 0,
    exploit: null,
    exploitDecisionsWritten: false,
  };
}

function makeSimGame(): SimGame {
  return {
    id: 'G2026-001',
    playerCount: 10,
    seatRoles: [
      'merlin', 'percival', 'loyal', 'loyal', 'loyal', 'loyal',
      'assassin', 'morgana', 'mordred', 'oberon',
    ],
    proposals: [
      {
        round: 1,
        attempt: 1,
        leaderSeat: 1,
        teamSeats: [1, 2, 3],
        votes: [true, true, true, true, true, true, false, false, false, false],
        approved: true,
      },
    ],
    quests: [{ round: 1, teamSeats: [1, 2, 3], failCount: 0, success: true }, { round: 2, teamSeats: [1, 2, 3, 4], failCount: 0, success: true }, { round: 3, teamSeats: [1, 2, 3, 4], failCount: 0, success: true }],
    questFails: [0, 0, 0],
    lakes: [],
    winner: 'good',
  } as unknown as SimGame;
}

function makeSimSession(): SimSession {
  const answers = new Map<number, Array<{ team: number[]; coAnswer: boolean; by?: string }>>();
  answers.set(0, [
    { team: [1, 2, 3], coAnswer: false, by: 'line:abc123456789' },
    { team: [1, 2, 4], coAnswer: true, by: 'line:def987654321' },
  ]);
  return {
    key: 'line:chatHash:userHash',
    chatKey: 'line:chatHash',
    userKey: 'line:userHash',
    exerciseId: 'K7Q2M-1',
    gameId: 'G2026-001',
    game: 0,
    seat: 1,
    role: 'merlin',
    decision: 0,
    cursor: 0,
    answers,
    interval: [{ seats: [7, 8], min: 1, max: 2 }],
    phase: 'answered',
    startedAt: 1_700_000_000_000,
    lastActiveAt: 1_700_000_030_000,
    version: 2,
  };
}

// ── Tests ───────────────────────────────────────────────────────────────────

describe('SelfPlaySchedulerController — human yield, memory cap, quotas & backoff', () => {
  // The forced-collection cooldown is process-wide: start every test outside the window
  beforeEach(() => {
    resetForcedGcForTests();
  });

  it('automatically pauses and yields when active human rooms > 0 (before batch and mid-batch)', async () => {
    let activeHumans = 1;
    let gamesStarted = 0;

    const scheduler = new SelfPlaySchedulerController({
      gamesPerBatch: 3,
      interGameDelayMs: 0,
      yieldRetryMs: 5_000,
      isStorageReady: () => true,
      getActiveHumanRooms: () => activeHumans,
      getRssBytes: () => 120 * 1024 * 1024,
      getHeapStats: () => ({ usedBytes: 1, limitBytes: 100 }),
      yieldLoop: async () => {},
      runSingleGame: async () => {
        gamesStarted += 1;
        // Simulate a human entering right after game #1 finishes
        activeHumans = 1;
        return {
          roomId: `AI-TEST-${gamesStarted}`,
          winner: 'good',
          rounds: 3,
          playerCount: 5,
          eventCount: 25,
          persisted: true,
        };
      },
    });

    // 1. Pre-batch yield when human room is already active
    const first = await scheduler.runOneBatch();
    expect(first.gamesRun).toBe(0);
    expect(first.pausedReason).toBe('human_rooms_active');
    expect(first.nextDelayMs).toBe(5_000);
    expect(scheduler.getStatus().yieldCount).toBe(1);

    // 2. Human leaves -> batch starts, runs 1 game, then human enters -> yields mid-batch!
    activeHumans = 0;
    const second = await scheduler.runOneBatch();
    expect(second.gamesRun).toBe(1);
    expect(second.gamesPersisted).toBe(1);
    expect(second.pausedReason).toBe('human_rooms_active');
    // Quota spreading must not stretch the human-yield retry (1 game at the default 60/hr would be 60s)
    expect(second.nextDelayMs).toBe(5_000);
    expect(scheduler.getStatus().yieldCount).toBe(2);
  });

  it('pauses when RSS exceeds memory ceiling (Render 512MB RAM guard)', async () => {
    let rssMb = 410;
    const scheduler = new SelfPlaySchedulerController({
      gamesPerBatch: 2,
      maxRssMb: 380,
      memoryCooldownMs: 30_000,
      isStorageReady: () => true,
      getActiveHumanRooms: () => 0,
      getRssBytes: () => rssMb * 1024 * 1024,
      getHeapStats: () => ({ usedBytes: 1, limitBytes: 100 }),
      yieldLoop: async () => {},
      runSingleGame: async () => ({
        roomId: 'AI-MEM-1',
        winner: 'evil',
        rounds: 4,
        playerCount: 5,
        eventCount: 30,
        persisted: true,
      }),
    });

    const paused = await scheduler.runOneBatch();
    expect(paused.gamesRun).toBe(0);
    expect(paused.pausedReason).toBe('memory_limit');
    expect(paused.nextDelayMs).toBe(30_000);
    expect(scheduler.getStatus().memoryPauses).toBe(1);

    // Drops below cap -> resumes cleanly
    rssMb = 250;
    const resumed = await scheduler.runOneBatch();
    expect(resumed.gamesRun).toBe(2);
    expect(resumed.pausedReason).toBeNull();
  });

  it('pauses on V8 heap pressure even when RSS is far below the RSS cap', async () => {
    const MB = 1024 * 1024;
    let heapUsedMb = 200;
    let gamesStarted = 0;
    let gcAsked = 0;
    const scheduler = new SelfPlaySchedulerController({
      gamesPerBatch: 3,
      maxRssMb: 380,
      maxHeapPct: 70,
      memoryCooldownMs: 30_000,
      isStorageReady: () => true,
      getActiveHumanRooms: () => 0,
      // The production crash shape: RSS ~310MB never reaches the 380MB cap.
      getRssBytes: () => 310 * MB,
      getHeapStats: () => ({ usedBytes: heapUsedMb * MB, limitBytes: 259 * MB }),
      // Node without --expose-gc: nothing can be collected on demand
      collectGarbage: () => { gcAsked += 1; return false; },
      yieldLoop: async () => {},
      runSingleGame: async () => {
        gamesStarted += 1;
        // Heap fills up while game #2 runs -> game #3 must not start.
        if (gamesStarted === 2) heapUsedMb = 190;
        return { roomId: `AI-HEAP-${gamesStarted}`, winner: 'good', rounds: 3, playerCount: 5, eventCount: 20, persisted: true };
      },
    });

    // 200/259 = 77% >= 70% -> paused before the batch, counted in memoryPauses
    const paused = await scheduler.runOneBatch();
    expect(paused.gamesRun).toBe(0);
    expect(paused.pausedReason).toBe('memory_limit');
    expect(paused.nextDelayMs).toBe(30_000);
    expect(scheduler.getStatus().memoryPauses).toBe(1);
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(1);
    expect(typeof scheduler.getStatus().memory.gcExposed).toBe('boolean');

    // Still over the line on the next two checks -> the streak keeps counting (a stuck pause shows up in /health).
    // A collection is only asked for once two checks in a row were over (V8 gets a minute to do it by itself first).
    await scheduler.runOneBatch();
    expect(gcAsked).toBe(0);
    await scheduler.runOneBatch();
    expect(gcAsked).toBe(1);
    expect(scheduler.getStatus().memoryPauses).toBe(3);
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(3);

    // /health numbers
    const mem = scheduler.getStatus().memory;
    expect(mem).toMatchObject({ rssMb: 310, maxRssMb: 380, heapUsedMb: 200, heapLimitMb: 259, maxHeapPct: 70 });

    // 150/259 = 58% -> runs; heap crosses the line mid-batch -> stops after game #2
    heapUsedMb = 150;
    const resumed = await scheduler.runOneBatch();
    expect(resumed.gamesRun).toBe(2);
    expect(resumed.pausedReason).toBe('memory_limit');
    expect(scheduler.getStatus().memoryPauses).toBe(4);
    // Back to 0 when the batch was allowed to start, then 1 for the mid-batch pause
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(1);

    // Exactly at the threshold pauses (>=); just below runs; an unreadable limit never blocks
    const at = (usedBytes: number, limitBytes: number): boolean => {
      const s = new SelfPlaySchedulerController({
        maxHeapPct: 70,
        isStorageReady: () => true,
        getRssBytes: () => 100 * MB,
        getHeapStats: () => ({ usedBytes, limitBytes }),
      });
      return s.checkGuard().allowed;
    };
    expect(at(70 * MB, 100 * MB)).toBe(false);
    expect(at(69 * MB, 100 * MB)).toBe(true);
    expect(at(500 * MB, 0)).toBe(true);
  });

  it('heap stuck over the line on uncollected garbage: after two paused checks a collection (when the runtime exposes one) lets it resume', async () => {
    const MB = 1024 * 1024;
    let garbageMb = 150;
    let gcRuns = 0;
    const scheduler = new SelfPlaySchedulerController({
      gamesPerBatch: 1,
      maxHeapPct: 70,
      isStorageReady: () => true,
      getActiveHumanRooms: () => 0,
      getRssBytes: () => 300 * MB,
      // 40MB live + 150MB dead-but-uncollected = 73% of 259MB
      getHeapStats: () => ({ usedBytes: (40 + garbageMb) * MB, limitBytes: 259 * MB }),
      collectGarbage: () => { gcRuns += 1; garbageMb = 0; return true; },
      yieldLoop: async () => {},
      runSingleGame: async () => ({ roomId: 'AI-GC', winner: 'good', rounds: 3, playerCount: 5, eventCount: 20, persisted: true }),
    });

    expect((await scheduler.runOneBatch()).pausedReason).toBe('memory_limit');
    expect((await scheduler.runOneBatch()).pausedReason).toBe('memory_limit');
    expect(gcRuns).toBe(0);
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(2);

    const resumed = await scheduler.runOneBatch();
    expect(gcRuns).toBe(1);
    expect(resumed.gamesRun).toBe(1);
    expect(resumed.pausedReason).toBeNull();
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(0);
    expect(scheduler.getStatus().memoryPauses).toBe(2);

    // Below the line: never asked
    await scheduler.runOneBatch();
    expect(gcRuns).toBe(1);
  });

  it('RSS stuck over the cap (heap below its line): after two paused checks a collection is asked for too, and play resumes once it clears', async () => {
    const MB = 1024 * 1024;
    let garbageMb = 150;
    let gcRuns = 0;
    const scheduler = new SelfPlaySchedulerController({
      gamesPerBatch: 1,
      maxRssMb: 380,
      maxHeapPct: 70,
      isStorageReady: () => true,
      getActiveHumanRooms: () => 0,
      // 250MB + 150MB of uncollected garbage = 400MB >= 380MB; heap stays at 39%
      getRssBytes: () => (250 + garbageMb) * MB,
      getHeapStats: () => ({ usedBytes: 100 * MB, limitBytes: 259 * MB }),
      collectGarbage: () => { gcRuns += 1; garbageMb = 0; return true; },
      yieldLoop: async () => {},
      runSingleGame: async () => ({ roomId: 'AI-GC-RSS', winner: 'good', rounds: 3, playerCount: 5, eventCount: 20, persisted: true }),
    });

    expect((await scheduler.runOneBatch()).pausedReason).toBe('memory_limit');
    expect((await scheduler.runOneBatch()).pausedReason).toBe('memory_limit');
    expect(gcRuns).toBe(0);
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(2);

    const resumed = await scheduler.runOneBatch();
    expect(gcRuns).toBe(1);
    expect(resumed.gamesRun).toBe(1);
    expect(resumed.pausedReason).toBeNull();
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(0);
    expect(scheduler.getStatus().memoryPauses).toBe(2);
  });

  it('live memory over the line (a collection frees nothing): at most one forced collection per 5 minutes, shared across callers', async () => {
    const MB = 1024 * 1024;
    let t = 1_700_000_000_000;
    let gcRuns = 0;
    const scheduler = new SelfPlaySchedulerController({
      gamesPerBatch: 1,
      maxHeapPct: 70,
      now: () => t,
      isStorageReady: () => true,
      getActiveHumanRooms: () => 0,
      getRssBytes: () => 300 * MB,
      // 200/259 = 77%, all of it live: collecting changes nothing
      getHeapStats: () => ({ usedBytes: 200 * MB, limitBytes: 259 * MB }),
      collectGarbage: () => { gcRuns += 1; return true; },
      yieldLoop: async () => {},
      runSingleGame: async () => ({ roomId: 'AI-LIVE', winner: 'good', rounds: 3, playerCount: 5, eventCount: 20, persisted: true }),
    });
    const check = async (): Promise<void> => {
      expect((await scheduler.runOneBatch()).pausedReason).toBe('memory_limit');
      t += 30_000;
    };

    await check();
    await check();
    expect(gcRuns).toBe(0);
    await check(); // third check in a row: the one forced collection
    expect(gcRuns).toBe(1);
    // The next nine checks (30s apart, 4.5 minutes) only wait
    for (let i = 0; i < 9; i++) await check();
    expect(gcRuns).toBe(1);
    expect(scheduler.getStatus().memory).toMatchObject({ forcedGcRuns: 1, forcedGcSkippedCooldown: 9, forcedGcSkippedHumans: 0 });
    // The other caller (my-knight self games) is inside the same window
    let otherRuns = 0;
    expect(requestForcedGc({ collect: () => { otherRuns += 1; return true; }, now: () => t - 1 })).toBe('cooldown');
    expect(otherRuns).toBe(0);
    // Five minutes after the first one: allowed again
    await check();
    expect(gcRuns).toBe(2);
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(13);
    expect(scheduler.getStatus().memory).toMatchObject({ forcedGcRuns: 2, forcedGcSkippedCooldown: 10 });
  });

  it('a human-room or storage pause in between restarts the streak: no forced collection on the first check after humans leave', async () => {
    const MB = 1024 * 1024;
    let humans = 0;
    let storageReady = true;
    let gcRuns = 0;
    const scheduler = new SelfPlaySchedulerController({
      gamesPerBatch: 1,
      maxHeapPct: 70,
      isStorageReady: () => storageReady,
      getActiveHumanRooms: () => humans,
      getRssBytes: () => 300 * MB,
      getHeapStats: () => ({ usedBytes: 200 * MB, limitBytes: 259 * MB }),
      collectGarbage: () => { gcRuns += 1; return true; },
      yieldLoop: async () => {},
      runSingleGame: async () => ({ roomId: 'AI-STREAK', winner: 'good', rounds: 3, playerCount: 5, eventCount: 20, persisted: true }),
    });

    await scheduler.runOneBatch();
    await scheduler.runOneBatch();
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(2);

    humans = 1;
    expect((await scheduler.runOneBatch()).pausedReason).toBe('human_rooms_active');
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(0);
    expect(gcRuns).toBe(0);

    // Humans gone: two plain pauses first, the collection only on the third check
    humans = 0;
    await scheduler.runOneBatch();
    expect(gcRuns).toBe(0);
    await scheduler.runOneBatch();
    expect(gcRuns).toBe(0);
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(2);

    storageReady = false;
    expect((await scheduler.runOneBatch()).pausedReason).toBe('storage_unavailable');
    expect(scheduler.getStatus().consecutiveMemoryPauses).toBe(0);
    storageReady = true;
    await scheduler.runOneBatch();
    await scheduler.runOneBatch();
    expect(gcRuns).toBe(0);
    await scheduler.runOneBatch();
    expect(gcRuns).toBe(1);
  });

  it('spreads the hourly quota: the next batch waits games x (1h / hourly cap), never less than the cooldown', async () => {
    const run = async (opts: { gamesPerBatch: number; maxGamesPerHour: number; batchCooldownMs: number }): Promise<number> => {
      const scheduler = new SelfPlaySchedulerController({
        ...opts,
        maxGamesPerDay: 10_000,
        // Frozen clock: the spread is measured from the batch start, so a real clock would shave a few ms off
        now: () => 1_700_000_000_000,
        isStorageReady: () => true,
        getActiveHumanRooms: () => 0,
        getRssBytes: () => 150 * 1024 * 1024,
        getHeapStats: () => ({ usedBytes: 50, limitBytes: 100 }),
        // Explicit threshold: a SELFPLAY_MAX_HEAP_PCT <= 50 in the test environment must not pause this run
        maxHeapPct: 70,
        yieldLoop: async () => {},
        runSingleGame: async () => ({ roomId: 'AI-PACE', winner: 'good', rounds: 3, playerCount: 5, eventCount: 20, persisted: true }),
      });
      const out = await scheduler.runOneBatch();
      expect(out.gamesPersisted).toBe(opts.gamesPerBatch);
      return out.nextDelayMs;
    };

    // Production defaults: 3 games per batch, 60/hr -> 3 minutes, not the 15s cooldown
    expect(await run({ gamesPerBatch: 3, maxGamesPerHour: 60, batchCooldownMs: 15_000 })).toBe(180_000);
    // A large hourly cap leaves the cooldown in charge
    expect(await run({ gamesPerBatch: 3, maxGamesPerHour: 5000, batchCooldownMs: 15_000 })).toBe(15_000);
    // A longer operator-set cooldown still wins
    expect(await run({ gamesPerBatch: 1, maxGamesPerHour: 60, batchCooldownMs: 300_000 })).toBe(300_000);
    // Does not divide evenly -> rounded up (3 x 3_600_000 / 7 = 1_542_857.14...)
    expect(await run({ gamesPerBatch: 3, maxGamesPerHour: 7, batchCooldownMs: 15_000 })).toBe(1_542_858);
  });

  it('quota spreading is only a floor: counted from the batch start, and never applied to human-yield or write-backoff pauses', async () => {
    const MB = 1024 * 1024;
    const game = { roomId: 'AI-PACE', winner: 'good' as const, rounds: 3, playerCount: 5, eventCount: 20 };
    let nowMs = 1_700_000_000_000;
    const base = {
      gamesPerBatch: 3,
      maxGamesPerHour: 60,
      maxGamesPerDay: 10_000,
      batchCooldownMs: 15_000,
      yieldRetryMs: 10_000,
      memoryCooldownMs: 30_000,
      backoffBaseMs: 15_000,
      backoffMaxMs: 600_000,
      now: () => nowMs,
      isStorageReady: () => true,
      getRssBytes: () => 150 * MB,
      yieldLoop: async () => {},
    };
    const quiet = { getActiveHumanRooms: () => 0, getHeapStats: () => ({ usedBytes: 1, limitBytes: 100 }) };

    // Each game takes 40s: 3 games -> 180s spread minus 120s already spent = 60s
    const slow = new SelfPlaySchedulerController({
      ...base, ...quiet,
      runSingleGame: async () => { nowMs += 40_000; return { ...game, persisted: true }; },
    });
    expect((await slow.runOneBatch()).nextDelayMs).toBe(60_000);

    // A batch that already took longer than the spread falls back to the plain cooldown
    const verySlow = new SelfPlaySchedulerController({
      ...base, ...quiet,
      runSingleGame: async () => { nowMs += 90_000; return { ...game, persisted: true }; },
    });
    expect((await verySlow.runOneBatch()).nextDelayMs).toBe(15_000);

    // Game #1 persisted, game #2 unconfirmed -> the delay is the logged backoff, not the 60s spread
    let n = 0;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unconfirmed = new SelfPlaySchedulerController({
      ...base, ...quiet,
      runSingleGame: async () => { n += 1; return { ...game, persisted: n === 1 }; },
    });
    const u = await unconfirmed.runOneBatch();
    expect(u).toMatchObject({ gamesRun: 2, gamesPersisted: 1, pausedReason: 'write_backoff', nextDelayMs: 15_000 });
    expect(JSON.parse(String(warn.mock.calls[0][0])).backoffMs).toBe(u.nextDelayMs);
    warn.mockRestore();

    // Game #1 persisted, game #2 throws -> same
    n = 0;
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const thrown = new SelfPlaySchedulerController({
      ...base, ...quiet,
      runSingleGame: async () => { n += 1; if (n === 2) throw new Error('boom'); return { ...game, persisted: true }; },
    });
    const t = await thrown.runOneBatch();
    expect(t).toMatchObject({ gamesRun: 1, gamesPersisted: 1, pausedReason: 'write_backoff', nextDelayMs: 15_000 });
    expect(JSON.parse(String(error.mock.calls[0][0])).backoffMs).toBe(t.nextDelayMs);
    error.mockRestore();

    // Nothing persisted at all -> backoff only
    const none = new SelfPlaySchedulerController({
      ...base, ...quiet,
      runSingleGame: async () => ({ ...game, persisted: false }),
    });
    const warn2 = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await none.runOneBatch()).toMatchObject({ gamesPersisted: 0, pausedReason: 'write_backoff', nextDelayMs: 15_000 });
    warn2.mockRestore();

    // Two games persisted, then a human walks in -> retry stays at yieldRetryMs
    let humans = 0;
    n = 0;
    const yielded = new SelfPlaySchedulerController({
      ...base,
      getActiveHumanRooms: () => humans,
      getHeapStats: quiet.getHeapStats,
      runSingleGame: async () => { n += 1; if (n === 2) humans = 1; return { ...game, persisted: true }; },
    });
    expect(await yielded.runOneBatch()).toMatchObject({ gamesPersisted: 2, pausedReason: 'human_rooms_active', nextDelayMs: 10_000 });

    // Two games persisted, then the heap guard trips -> the spread still applies as a floor (120s > 30s)
    let heapUsed = 10;
    n = 0;
    const heapStop = new SelfPlaySchedulerController({
      ...base,
      maxHeapPct: 70,
      getActiveHumanRooms: () => 0,
      getHeapStats: () => ({ usedBytes: heapUsed, limitBytes: 100 }),
      runSingleGame: async () => { n += 1; if (n === 2) heapUsed = 80; return { ...game, persisted: true }; },
    });
    expect(await heapStop.runOneBatch()).toMatchObject({ gamesPersisted: 2, pausedReason: 'memory_limit', nextDelayMs: 120_000 });
  });

  it('heap threshold: reads SELFPLAY_MAX_HEAP_PCT, and an unusable injected value falls back instead of blocking forever / never', () => {
    const allowedAt = (usedPct: number, maxHeapPct?: number): { allowed: boolean; maxHeapPct: number } => {
      const s = new SelfPlaySchedulerController({
        ...(maxHeapPct === undefined ? {} : { maxHeapPct }),
        isStorageReady: () => true,
        getRssBytes: () => 100 * 1024 * 1024,
        getHeapStats: () => ({ usedBytes: usedPct, limitBytes: 100 }),
      });
      return { allowed: s.checkGuard().allowed, maxHeapPct: s.getStatus().memory.maxHeapPct };
    };
    const saved = process.env.SELFPLAY_MAX_HEAP_PCT;
    try {
      delete process.env.SELFPLAY_MAX_HEAP_PCT;
      expect(allowedAt(69)).toEqual({ allowed: true, maxHeapPct: 70 });
      expect(allowedAt(70)).toEqual({ allowed: false, maxHeapPct: 70 });
      // 0 / negative would block forever, NaN would never block -> default instead
      for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, 101]) {
        expect(allowedAt(69, bad)).toEqual({ allowed: true, maxHeapPct: 70 });
        expect(allowedAt(70, bad)).toEqual({ allowed: false, maxHeapPct: 70 });
      }
      process.env.SELFPLAY_MAX_HEAP_PCT = '55';
      expect(allowedAt(54)).toEqual({ allowed: true, maxHeapPct: 55 });
      expect(allowedAt(55)).toEqual({ allowed: false, maxHeapPct: 55 });
      expect(allowedAt(55, Number.NaN)).toEqual({ allowed: false, maxHeapPct: 55 });
      // An explicit option still wins over the env
      expect(allowedAt(60, 80)).toEqual({ allowed: true, maxHeapPct: 80 });
      process.env.SELFPLAY_MAX_HEAP_PCT = '95.9';
      expect(allowedAt(70).maxHeapPct).toBe(70);
    } finally {
      if (saved === undefined) delete process.env.SELFPLAY_MAX_HEAP_PCT;
      else process.env.SELFPLAY_MAX_HEAP_PCT = saved;
    }
  });

  it('enforces hourly and daily write quotas and resumes after window rollover', async () => {
    let nowMs = 1_700_000_000_000;
    const scheduler = new SelfPlaySchedulerController({
      gamesPerBatch: 2,
      maxGamesPerHour: 2,
      maxGamesPerDay: 3,
      quotaRetryMs: 60_000,
      now: () => nowMs,
      isStorageReady: () => true,
      getActiveHumanRooms: () => 0,
      getRssBytes: () => 150 * 1024 * 1024,
      getHeapStats: () => ({ usedBytes: 1, limitBytes: 100 }),
      yieldLoop: async () => {},
      runSingleGame: async () => ({
        roomId: `AI-Q-${nowMs}`,
        winner: 'good',
        rounds: 3,
        playerCount: 5,
        eventCount: 20,
        persisted: true,
      }),
    });

    // Batch 1: 2 games persisted -> hits hourly limit (2/hr)
    const b1 = await scheduler.runOneBatch();
    expect(b1.gamesPersisted).toBe(2);

    const b2 = await scheduler.runOneBatch();
    expect(b2.gamesRun).toBe(0);
    expect(b2.pausedReason).toBe('hourly_quota');

    // Advance 61 minutes -> hourly resets, can run 1 more before hitting daily cap (3/day)
    nowMs += 61 * 60 * 1000;
    const b3 = await scheduler.runOneBatch();
    expect(b3.gamesPersisted).toBe(1);
    expect(b3.pausedReason).toBe('daily_quota');

    const b4 = await scheduler.runOneBatch();
    expect(b4.gamesRun).toBe(0);
    expect(b4.pausedReason).toBe('daily_quota');
  });

  it('applies exponential backoff on persistence failure without stopping the scheduler', async () => {
    let shouldFail = true;
    const scheduler = new SelfPlaySchedulerController({
      gamesPerBatch: 2,
      backoffBaseMs: 1_000,
      backoffMaxMs: 16_000,
      isStorageReady: () => true,
      getActiveHumanRooms: () => 0,
      getRssBytes: () => 150 * 1024 * 1024,
      getHeapStats: () => ({ usedBytes: 1, limitBytes: 100 }),
      yieldLoop: async () => {},
      runSingleGame: async () => {
        if (shouldFail) throw new Error('supabase timeout');
        return {
          roomId: 'AI-RECOVERED',
          winner: 'good',
          rounds: 3,
          playerCount: 5,
          eventCount: 20,
          persisted: true,
        };
      },
    });

    const f1 = await scheduler.runOneBatch();
    expect(f1.pausedReason).toBe('write_backoff');
    expect(f1.nextDelayMs).toBe(1_000);

    const f2 = await scheduler.runOneBatch();
    expect(f2.pausedReason).toBe('write_backoff');
    expect(f2.nextDelayMs).toBe(2_000);
    expect(scheduler.getStatus().consecutiveWriteFailures).toBe(2);

    // Recovery resets failure streak
    shouldFail = false;
    const ok = await scheduler.runOneBatch();
    expect(ok.gamesPersisted).toBe(2);
    expect(ok.pausedReason).toBeNull();
    expect(scheduler.getStatus().consecutiveWriteFailures).toBe(0);
  });
});

describe('SelfPlayEngine — full V2 DB persistence per game', () => {
  beforeEach(() => {
    setAiLearningCorpusForTest(new AiLearningCorpusService({ supabaseReady: () => false, githubFile: null }));
  });

  afterEach(() => {
    setAiLearningCorpusForTest(null);
  });

  it('persists complete GameRecordV2 with source=self_play and knight metadata for every finished game', async () => {
    const savedEvents: DbGameEvent[] = [];
    const savedV2: Array<Record<string, unknown>> = [];

    const engine = new SelfPlayEngine();
    const agents = Array.from({ length: 5 }, (_, i) => new HeuristicAgent(`K-baike-${i + 1}`, 'normal'));
    const res = await engine.runGame(agents, true, undefined, {
      mode: 'knights',
      knightIds: ['baike', 'ed', 'baike', 'ed', 'baike'],
      knightVersion: 'knights-v10',
      persistEvents: async (events) => {
        savedEvents.push(...events);
        return true;
      },
      persistV2: async (record) => {
        savedV2.push(record as unknown as Record<string, unknown>);
        return true;
      },
    });

    expect(res.persisted).toBe(true);
    expect(res.v2Record).toBeDefined();
    expect(res.v2Record?.source).toBe('self_play');
    expect(res.v2Record?.hasAI).toBe(true);
    expect(res.v2Record?.selfPlayMeta?.mode).toBe('knights');
    expect(res.v2Record?.selfPlayMeta?.knightVersion).toBe('knights-v10');
    expect(res.v2Record?.selfPlayMeta?.knightIds).toHaveLength(5);
    expect(res.v2Record?.missions.length).toBeGreaterThanOrEqual(3);

    // Both Supabase event stream (including self_play_record_v2) and V2 repo received the game
    expect(savedEvents.some((e) => e.event_type === 'self_play_record_v2')).toBe(true);
    expect(savedV2).toHaveLength(1);
  });

  it('counts a GitHub-fallback corpus write as persisted when Supabase and Firebase are absent (no endless write_backoff)', async () => {
    setAiLearningCorpusForTest(new AiLearningCorpusService({
      supabaseReady: () => false,
      githubFlushDelayMs: 0,
      githubFile: {
        read: async () => null,
        write: async () => ({ ok: true }),
      } as never,
    }));
    const engine = new SelfPlayEngine();
    const agents = Array.from({ length: 5 }, (_, i) => new HeuristicAgent(`K-baike-${i + 1}`, 'normal'));
    const res = await engine.runGame(agents, true, undefined, {
      mode: 'knights',
      persistEvents: async () => false,
    });
    expect(res.persisted).toBe(true);
  });

  it('still reports not persisted when only the memory corpus backend exists', async () => {
    const engine = new SelfPlayEngine();
    const agents = Array.from({ length: 5 }, (_, i) => new HeuristicAgent(`K-baike-${i + 1}`, 'normal'));
    const res = await engine.runGame(agents, true, undefined, {
      mode: 'knights',
      persistEvents: async () => false,
    });
    expect(res.persisted).toBe(false);
  });
});

describe('AiLearningCorpusService — unified schema, privacy & failure isolation', () => {
  it('converts practice_table, ai_room, sim_group (answer + reveal), and self_play into unified anonymized corpus', async () => {
    const writtenEvents: DbGameEvent[] = [];
    const svc = new AiLearningCorpusService({
      supabaseReady: () => true,
      supabaseWriter: async (evs) => {
        writtenEvents.push(...evs);
        return true;
      },
    });

    // 1. Practice table
    const practiceRoom = makeTestRoom({ id: 'PRACTICE-ABC123', withHuman: true });
    const practiceSession = makePracticeSession(practiceRoom.id, 'firebase-uid-secret-alice');
    const botKnights = new Map<string, string>([
      ['bot-2', 'ed'],
      ['bot-3', 'baike'],
      ['bot-4', 'ed'],
      ['bot-5', 'baike'],
    ]);
    const recPractice = buildCorpusFromPracticeGame(practiceRoom, practiceSession, botKnights);
    const r1 = await svc.record(recPractice);
    expect(r1.ok).toBe(true);
    expect(recPractice.source).toBe('practice_table');
    expect(recPractice.decisions.length).toBeGreaterThanOrEqual(2);
    // Privacy check: no raw name, uid, email, or URL in serialized corpus
    const practiceJson = JSON.stringify(recPractice);
    expect(practiceJson).not.toContain('Alice RealName');
    expect(practiceJson).not.toContain('firebase-uid-secret-alice');
    expect(practiceJson).not.toContain('alice@example.com');
    expect(practiceJson).not.toContain('https://evil.test');

    // 2. AI room (regular room with bots)
    const aiRoom = makeTestRoom({ id: 'ROOM-PRIVATE-999', withHuman: true });
    const recAiRoom = buildCorpusFromAiRoomGame(aiRoom, botKnights);
    const r2 = await svc.record(recAiRoom);
    expect(r2.ok).toBe(true);
    expect(recAiRoom.source).toBe('ai_room');
    expect(recAiRoom.refId).toMatch(/^room:/); // room ID hashed
    expect(JSON.stringify(recAiRoom)).not.toContain('ROOM-PRIVATE-999');

    // 3. Group simulation (answer + reveal)
    const simGame = makeSimGame();
    const simSession = makeSimSession();
    const recSimAns = buildCorpusFromSimAnswer({
      game: simGame,
      session: simSession,
      req: { platform: 'line', userId: 'U_RAW_LINE_USER_999' },
      kind: 'propose',
      round: 1,
      teamSeats: [1, 2, 3],
      matchedReal: true,
      now: 1_700_000_010_000,
    });
    const recSimRev = buildCorpusFromSimReveal({
      game: simGame,
      session: simSession,
      req: { platform: 'discord' },
      now: 1_700_000_020_000,
    });
    expect((await svc.record(recSimAns)).ok).toBe(true);
    expect((await svc.record(recSimRev)).ok).toBe(true);
    expect(JSON.stringify(recSimAns)).not.toContain('U_RAW_LINE_USER_999');
    expect(recSimRev.simMeta?.eventKind).toBe('reveal');
    expect(recSimRev.simMeta?.coAnswerCount).toBe(1);
    expect(recSimRev.decisions.some((d) => d.phase === 'interval')).toBe(true);

    // 4. Self-play record
    const engine = new SelfPlayEngine();
    const agents = Array.from({ length: 5 }, (_, i) => new HeuristicAgent(`H-${i + 1}`, 'normal'));
    const spRes = await engine.runGame(agents, false);
    const recSelfPlay = buildCorpusFromSelfPlay({
      record: spRes.v2Record!,
      mode: 'knights',
      knightIds: ['baike', 'ed', 'baike', 'ed', 'baike'],
      knightVersion: 'knights-v10',
    });
    expect((await svc.record(recSelfPlay)).ok).toBe(true);

    // Verify read-only stats & export snapshot
    const stats = svc.getStats();
    expect(stats.backend).toBe('supabase');
    expect(stats.totalCaptured).toBe(5);
    expect(stats.bySource.practice_table.records).toBe(1);
    expect(stats.bySource.ai_room.records).toBe(1);
    expect(stats.bySource.sim_group.records).toBe(2);
    expect(stats.bySource.self_play.records).toBe(1);
    expect(writtenEvents).toHaveLength(5);

    const simOnly = svc.exportSnapshot({ source: 'sim_group' });
    expect(simOnly).toHaveLength(2);
  });

  it('never throws on backend write failure and falls back cleanly to GitHubJsonFile when Supabase is off', async () => {
    // Part A: Supabase throws -> never throws to caller, enters backoff
    const failingSvc = new AiLearningCorpusService({
      supabaseReady: () => true,
      supabaseWriter: async () => {
        throw new Error('network down');
      },
      backoffBaseMs: 10_000,
    });
    const room = makeTestRoom({ id: 'PRACTICE-FAIL-1', withHuman: true });
    const rec = buildCorpusFromAiRoomGame(room);
    const failRes = await failingSvc.record(rec);
    expect(failRes.ok).toBe(false);
    expect(failingSvc.getStats().health.writeErrors).toBe(1);
    expect(failingSvc.getStats().health.backoffUntilMs).not.toBeNull();

    // Second write immediately hits backoff without calling throwing writer again
    const backoffRes = await failingSvc.record({ ...rec, recordId: 'ai_room:second' });
    expect(backoffRes.ok).toBe(false);
    expect(backoffRes.skippedReason).toBe('backoff');

    // Part B: GitHubJsonFile fallback works when Supabase is not ready
    let storedText = '';
    const writeSpy = vi.fn(async (text: string) => {
      storedText = text;
      return { ok: true as const, sha: 'sha-1' };
    });
    const ghSvc = new AiLearningCorpusService({
      supabaseReady: () => false,
      githubFlushDelayMs: 0,
      githubFile: {
        read: async () => null,
        write: writeSpy,
      },
    });
    const ghRes = await ghSvc.record(rec);
    expect(ghRes.ok).toBe(true);
    expect(ghRes.backend).toBe('github');
    expect(writeSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(storedText) as { records: LearningCorpusRecord[] };
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0].recordId).toBe(rec.recordId);
  });

  it('真人刺客被自動代刺（超過 5 分鐘未選擇）：學習語料不記成他的刺殺決定', () => {
    const room = makeTestRoom({ id: 'ROOM-AUTO-1', withHuman: true });
    const assassinId = Object.keys(room.players).find((id) => room.players[id].role === 'assassin')!;
    room.players[assassinId].isBot = false;
    const normal = buildCorpusFromAiRoomGame(room);
    expect(normal.decisions.filter((d) => d.phase === 'assassinate').map((d) => d.isBot)).toEqual([false]);
    const auto = buildCorpusFromAiRoomGame(room, undefined, { autoAssassination: true });
    expect(auto.decisions.some((d) => d.phase === 'assassinate')).toBe(false);

    // 練習房：trace 的 source: 'auto' → 真人那一筆、trace 那一筆都不記
    const session = makePracticeSession(room.id, assassinId);
    session.entries.push({
      id: 2, at: 1_700_000_050_000, round: 3, attempt: 1, kind: 'assassinate', botSeat: Object.keys(room.players).indexOf(assassinId) + 1,
      botRole: 'assassin', botTeam: 'evil', action: '刺殺 3家', detail: { target: 3 }, reason: '自動代刺', source: 'auto',
    });
    const practice = buildCorpusFromPracticeGame(room, session);
    expect(practice.decisions.some((d) => d.phase === 'assassinate')).toBe(false);
    expect(practice.decisions.length).toBeGreaterThan(0);
  });

  it('同一間房「再來一局」：每一局各有自己的紀錄 id，GitHub 檔與記憶體緩衝都不會被後一局蓋掉；同一局重送仍冪等', async () => {
    const roomId = 'ROOM-REMATCH-1';
    const game1 = makeTestRoom({ id: roomId, withHuman: true });
    const game2 = makeTestRoom({ id: roomId, withHuman: true });
    game2.evilWins = true;
    game2.endReason = 'merlin_assassinated';
    game2.assassinTargetId = Object.keys(game2.players)[0];

    const rec1 = buildCorpusFromAiRoomGame(game1, undefined, { startedAt: 1_700_000_100_000 });
    const rec2 = buildCorpusFromAiRoomGame(game2, undefined, { startedAt: 1_700_000_900_000 });
    expect(rec1.refId).toBe(rec2.refId); // 同一間房：關聯代號一樣
    expect(rec1.recordId).not.toBe(rec2.recordId);
    // 同一局重送 → 同一個 id
    expect(buildCorpusFromAiRoomGame(game1, undefined, { startedAt: 1_700_000_100_000 }).recordId).toBe(rec1.recordId);
    // 去個資：不含房號、玩家 id、開局時間原文
    for (const id of [rec1.recordId, rec2.recordId]) {
      expect(id).not.toContain(roomId);
      expect(id).not.toContain('firebase-uid-secret-alice');
      expect(id).not.toContain('1700000100000');
      expect(id.startsWith('ai_room:room:')).toBe(true);
    }

    // 沒有開局時間：用這一局內容的雜湊，不同局仍不同、同一局仍相同
    const f1 = buildCorpusFromAiRoomGame(game1).recordId;
    const f2 = buildCorpusFromAiRoomGame(game2).recordId;
    expect(f1).not.toBe(f2);
    expect(buildCorpusFromAiRoomGame(game1).recordId).toBe(f1);

    let storedText = '';
    let storedSha: string | null = null;
    const ghSvc = new AiLearningCorpusService({
      supabaseReady: () => false,
      githubFlushDelayMs: 0,
      githubFile: {
        read: async () => (storedText ? { json: JSON.parse(storedText), sha: storedSha ?? 'sha-0' } : null),
        write: async (text: string) => {
          storedText = text;
          storedSha = `sha-${text.length}`;
          return { ok: true as const, sha: storedSha };
        },
      },
    });
    await ghSvc.record(rec1);
    await ghSvc.record(rec2);
    await ghSvc.record(rec1); // 重送第一局
    const parsed = JSON.parse(storedText) as { records: LearningCorpusRecord[] };
    expect(parsed.records.map((r) => r.recordId).sort()).toEqual([rec1.recordId, rec2.recordId].sort());
    expect(ghSvc.exportSnapshot({ source: 'ai_room' })).toHaveLength(2);
  });

  it('sanitizes sensitive text patterns cleanly', () => {
    expect(sanitizeCorpusText('聯絡 test@foo.bar 或 https://x.y/z 電話 0912-345-678')).toBe(
      '聯絡 [redacted] 或 [redacted] 電話 [redacted]',
    );
  });
});
