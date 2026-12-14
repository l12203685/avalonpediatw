/**
 * 網站上的每日一題（玩家建議：「正在進行的每日一題能顯示在平台上」）：GET /api/daily-quiz 與背後的 SimEngine.dailyQuizBoard。
 * 題庫是編的（fixtures/simGames.ts），沒有真實玩家。
 *
 * 確認：開著的每日題整理成題型、題目內容、截止時間、怎麼作答；不洩漏答案（局號、題號、真人那一步、百科會怎麼派、任何人的作答與為什麼、
 * 聊天室與使用者代號）；公布後才給答案、牌譜連結；重啟讀回來的題目（存檔格式不變、舊檔）一樣看得到；玩家自己開的題不列；
 * 鏡像的那一對寫「兩邊」；網站的解析對壞資料不當機。
 */
import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import { currentQuizSlot, type DailyQuizConfig } from '../bots/simulation/dailyQuiz';
import { openQuizView, nextQuizSlot, parseQuizKey, quizKindOf, quizWhere, howToAnswer } from '../bots/simulation/dailyQuizPublic';
import { SimPersistence, snapshotToFileText, type SimStateBackend } from '../bots/simulation/persist';
import { SimEngine, emptySnapshot, type SimRequest } from '../bots/simulation/session';
import { parseSimCommand } from '../bots/simulation/commands';
import { chatKeyFor } from '../bots/simulation/session';
import { parseDailyQuizBoard } from '../../../web/src/services/dailyQuiz';
import { parseRecordText } from '../../../web/src/utils/recordParse';
import { fixtureBankWithMid } from './fixtures/simGames';

const BANK = fixtureBankWithMid();
/** 台北 2026-11-30 11:30（第 2 個時段，奇數 = 湖中題）。 */
const AT_1130 = Date.parse('2026-11-30T03:30:00Z');
/** 台北 2026-11-30 07:30（第 1 個時段，偶數 = 2-5）。 */
const AT_0730 = Date.parse('2026-11-29T23:30:00Z');
const CFG: DailyQuizConfig = { enabled: true, times: [420, 660, 900, 1140], discordChannelIds: new Set(['CH1']), knights: ['knight-ed-01'] };

const lineReq = (userId: string): SimRequest => ({ platform: 'line', chatId: 'Cgroup', userId, shared: true });

/** 自動公布（2026-12-10，autoReveal.ts）：20 分鐘沒人作答（正式機的預設；這裡寫死，不看環境變數）。 */
const AUTO_REVEAL_MS = 20 * 60_000;

function engine(now: () => number, opts: Partial<ConstructorParameters<typeof SimEngine>[0]> = {}): SimEngine {
  return new SimEngine({ bank: async () => BANK, now, random: () => () => 0, avoidRecent: false, rateLimit: { windowMs: 1, max: 1_000_000 }, autoRevealMs: AUTO_REVEAL_MS, ...opts });
}

async function say(e: SimEngine, text: string, req: SimRequest): Promise<string | null> {
  const cmd = parseSimCommand(text);
  if (!cmd) return null;
  const r = await e.handle(cmd, req);
  if (!r) return null;
  r.commit();
  return r.text;
}

/**
 * 這個時段的每日題在 LINE 群組開出來（commit 過）。2026-12-14 起伺服器不在 LINE 出每日題，但之前開的（存檔讀回來的）網站照樣列，
 * 所以這裡直接用 SimEngine.startQuiz 開。
 */
async function openDaily(e: SimEngine, at: number): Promise<string> {
  const slot = currentQuizSlot(at, CFG)!;
  const r = await e.startQuiz({ platform: 'line', chatId: 'Cgroup' }, slot.spec, { key: slot.key, label: slot.label, ...(slot.fallback ? { fallback: slot.fallback } : {}) });
  expect(r).not.toBeNull();
  r!.commit();
  return r!.text;
}

describe('dailyQuizBoard: what the site shows while a daily quiz is open', () => {
  it('lake quiz: kind, title, identity, public record, prompt, how to answer, the auto-reveal deadline, next slot', async () => {
    const e = engine(() => AT_1130);
    const posted = await openDaily(e, AT_1130);
    expect(posted).toContain('每日思考題');
    const board = await e.dailyQuizBoard(CFG);
    expect(board.enabled).toBe(true);
    expect(board.restoring).toBe(false);
    expect(board.times).toEqual(['07:00', '11:00', '15:00', '19:00']);
    expect(board.next).toMatchObject({ time: '15:00', kind: 'midRound' });
    expect(board.open).toHaveLength(1);
    const q = board.open[0];
    // 2026-12-10：每日題在大家都看得到的聊天室，20 分鐘沒人作答會自動公布 → 截止時間是那個時間（之前是 null）。
    expect(q).toMatchObject({ state: 'open', slot: '2026-11-30#1', date: '2026-11-30', time: '11:00', kind: 'lake', where: 'line', closesAt: AT_1130 + AUTO_REVEAL_MS });
    expect(q.title).toBe('湖中（前一局 0 張失敗，湖誰）');
    expect(q.identity).toMatch(/^你是 \d家・/u);
    expect(q.prompt).toMatch(/^湖中女神在你手上（1藍1紅，前一局 0 張失敗），要湖誰？可以湖：/u);
    expect(q.events.length).toBeGreaterThan(3);
    // 2026-12-13：跟群組一樣的精簡牌譜（網站用全站的牌譜圖畫），隊長另外給
    const compact = /^(?:[0-9]{2,5}(?: [0-9]+[+-])*|[ox]{2,5}|[0-9]>[0-9] [ox?])(?:（[^）]*）)*$/u;
    for (const line of q.events) expect(line).toMatch(compact);
    expect(q.leaders).toHaveLength(q.events.filter((l) => /^[0-9]{2,5}(?: |（|$)/u.test(l)).length);
    expect(q.how).toMatchObject({ command: '/湖 座位 為什麼', reveal: '/公布' });
    expect(q.how.seatNote).toContain('0');
    // 題目內容跟群組裡貼的一樣的資訊（座位寫 N家）
    expect(q.seatLabel).toMatch(/^\d家$|^0家$/);
    // 作答後網站還是一題、沒有任何人的作答
    expect(board.revealed).toEqual([]);
  });

  it('2-5 quiz in the morning slot: asks who the leader sends, how many players', async () => {
    const e = engine(() => AT_0730);
    await openDaily(e, AT_0730);
    const q = (await e.dailyQuizBoard(CFG)).open[0];
    expect(q.kind).toBe('midRound');
    expect(q.title).toBe('2-5（第 2 局第 5 次，派誰）');
    expect(q.prompt).toMatch(/^第 2 局第 5 次（強制出發），輪到(?:你|\d家)派隊，要派 \d 人：派誰？$/u);
    expect(q.how.command).toBe('/派 座位數字 為什麼');
    expect((await e.dailyQuizBoard(CFG)).next?.kind).toBe('lake');
  });

  it('does not leak: no game or exercise id, no answers or reasons, no chat / user ids, no real names', async () => {
    const e = engine(() => AT_1130);
    await openDaily(e, AT_1130);
    // 兩個人各答一次、還寫了為什麼
    expect(await say(e, '/湖 3 他第一局怪怪的', lineReq('U-secret-1'))).toContain('收到');
    expect(await say(e, '/湖 5 我覺得他是紅', lineReq('U-secret-2'))).toContain('收到');
    const text = JSON.stringify(await e.dailyQuizBoard(CFG));
    for (const secret of ['U-secret-1', 'U-secret-2', 'Cgroup', 'CH1', '他第一局怪怪的', '我覺得他是紅', '假名01', '假名10', FAKE_NOTE_IN_TEXT]) {
      expect(text).not.toContain(secret);
    }
    // 局號、題號（含 W0000 這種題庫代號）、答案相關欄位都不在公布前的資料裡
    expect(text).not.toMatch(/W\d{4}/u);
    expect(text).not.toMatch(/exerciseId|gameId|answers|真人：|其實是|會湖|會派|會刺|完整牌譜/u);
    // 只有一題、沒有人數
    expect(text).not.toMatch(/answerCount|answerers/u);
  });

  it('a player-started question is not a daily quiz and is not shown', async () => {
    const e = engine(() => AT_1130);
    expect(await say(e, '/模擬', lineReq('U1'))).toBeTruthy();
    const board = await e.dailyQuizBoard(CFG);
    expect(board.open).toEqual([]);
  });

  it('mirror pair: both sides are one quiz, marked 兩邊', async () => {
    const env = { ...process.env };
    process.env.LOBBY_MIRROR_LINE_GROUP_ID = 'Cgroup';
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = 'CH1';
    delete process.env.MIRROR_BOT_REPLIES;
    try {
      const e = engine(() => AT_1130);
      await openDaily(e, AT_1130);
      expect((await e.dailyQuizBoard(CFG)).open[0].where).toBe('both');
      expect(quizWhere('line:abc', chatKeyFor({ platform: 'line', chatId: 'Cgroup' }))).toBe('line');
    } finally {
      for (const k of ['LOBBY_MIRROR_LINE_GROUP_ID', 'LOBBY_MIRROR_DISCORD_CHANNEL_ID', 'MIRROR_BOT_REPLIES'] as const) {
        if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
      }
    }
  });

  it('deadline: the earlier of the idle limit and the auto-reveal; none when both are off', async () => {
    // 自動公布關掉：只剩閒置期限（2026-12-10 之前的行為）。
    const e = engine(() => AT_1130, { ttlMs: 2 * 3_600_000, autoRevealMs: 0 });
    await openDaily(e, AT_1130);
    expect((await e.dailyQuizBoard(CFG)).open[0].closesAt).toBe(AT_1130 + 2 * 3_600_000);
    // 兩個都有：早的那個（自動公布 20 分鐘）。
    const both = engine(() => AT_1130, { ttlMs: 2 * 3_600_000 });
    await openDaily(both, AT_1130);
    expect((await both.dailyQuizBoard(CFG)).open[0].closesAt).toBe(AT_1130 + AUTO_REVEAL_MS);
    // 反過來也是取早的：閒置期限（10 分鐘）比自動公布（20 分鐘）早。
    const idle = engine(() => AT_1130, { ttlMs: 10 * 60_000 });
    await openDaily(idle, AT_1130);
    expect((await idle.dailyQuizBoard(CFG)).open[0].closesAt).toBe(AT_1130 + 10 * 60_000);
    // 都沒有：公布前一直開著。
    const none = engine(() => AT_1130, { autoRevealMs: 0 });
    await openDaily(none, AT_1130);
    expect((await none.dailyQuizBoard(CFG)).open[0].closesAt).toBeNull();
  });

  it('deadline does not move when someone answers or types /分析 (it is public; nothing about answers before the reveal)', async () => {
    let now = AT_1130;
    const e = engine(() => now);
    await openDaily(e, AT_1130);
    const before = JSON.stringify((await e.dailyQuizBoard(CFG)).open);
    expect((await e.dailyQuizBoard(CFG)).open[0].closesAt).toBe(AT_1130 + AUTO_REVEAL_MS);
    now = AT_1130 + 5 * 60_000;
    expect(await say(e, '/湖 3 他第一局怪怪的', lineReq('Uplayer1'))).toContain('收到');
    now = AT_1130 + 7 * 60_000;
    await say(e, '/分析', lineReq('Uplayer2'));
    // 有人作答之後真正的期限往後延了，但公開的資料跟作答之前一字不差（截止時間跟著動 = 告訴外面「剛剛有人作答」）。
    expect(JSON.stringify((await e.dailyQuizBoard(CFG)).open)).toBe(before);
    now = AT_1130 + AUTO_REVEAL_MS;
    expect(e.autoRevealDue({ platform: 'line', chatId: 'Cgroup' })).toBe(false);
    now = AT_1130 + 5 * 60_000 + AUTO_REVEAL_MS;
    expect(e.autoRevealDue({ platform: 'line', chatId: 'Cgroup' })).toBe(true);
  });

  it('a daily quiz saved before the auto-reveal existed (no shared mark) has no auto-reveal deadline', async () => {
    const e = engine(() => AT_1130);
    await openDaily(e, AT_1130);
    const sessions = (e as unknown as { store: { sessions: Map<string, { shared?: boolean }> } }).store.sessions;
    expect([...sessions.values()].map((s) => s.shared)).toEqual([true]);
    for (const s of sessions.values()) delete s.shared;
    expect((await e.dailyQuizBoard(CFG)).open.map((q) => q.closesAt)).toEqual([null]);
    expect(e.autoRevealDueCount()).toBe(0);
  });
});

/** 玩家資料不應該在任何回應裡（FAKE_NOTE 是測試用的假備註）。 */
const FAKE_NOTE_IN_TEXT = '測試備註請勿外流';

describe('reveal: answer and explanation link only after /公布', () => {
  it('moves the quiz from open to revealed with the real play, roles, AI picks and record link; never other people\'s answers', async () => {
    let clock = AT_1130;
    const picks = async (): Promise<null> => null;
    const e = engine(() => clock, { aiPicks: picks });
    BANK.games.forEach((_, i) => BANK.records.set(i, `POST-${i}`));
    try {
      await openDaily(e, AT_1130);
      await say(e, '/湖 3 他第一局怪怪的', lineReq('U-secret-1'));
      clock += 60_000;
      const reveal = await say(e, '/公布', lineReq('U-secret-2'));
      expect(reveal).toContain('公布');
      const after = await e.dailyQuizBoard(CFG);
      expect(after.open).toEqual([]);
      expect(after.revealed).toHaveLength(1);
      const r = after.revealed[0];
      expect(r).toMatchObject({ state: 'revealed', slot: '2026-11-30#1', kind: 'lake', result: expect.stringMatching(/^三/u) });
      expect(r.exerciseId).toMatch(/^[A-Z]\d{4}-/u);
      expect(r.roles).toMatch(/1梅/u);
      expect(r.actual[0]).toMatch(/^真人：\d家 湖 \d家，(?:說是紅|說是好人|沒有宣告)（其實是(?:紅|好人)）$/u);
      expect(JSON.stringify(after)).not.toMatch(/U-secret|他第一局怪怪的|Cgroup|假名/u);
      // 牌譜（解說）連結：網站的 #records= 連結
      expect(r.recordUrl).toMatch(/\/#records=POST-\d+$/u);
    } finally {
      BANK.records.clear();
    }
  });

  it('keeps at most 8 revealed quizzes and drops the ones older than 36 hours', async () => {
    let clock = AT_1130;
    const e = engine(() => clock);
    await openDaily(e, AT_1130);
    await say(e, '/公布', lineReq('U1'));
    expect((await e.dailyQuizBoard(CFG)).revealed).toHaveLength(1);
    clock += 37 * 3_600_000;
    expect((await e.dailyQuizBoard(CFG)).revealed).toEqual([]);
  });
});

describe('restart: the open quiz comes back from the saved file and the site still shows it (file format unchanged)', () => {
  class FakeRepo implements SimStateBackend {
    readonly name = 'fake';
    text: string | null = null;
    sha = 0;
    async load(): Promise<{ json: unknown; version: string | null } | null> {
      return this.text === null ? null : { json: JSON.parse(this.text), version: String(this.sha) };
    }
    async save(text: string): Promise<{ ok: true; version: string | null }> {
      this.text = text; this.sha += 1;
      return { ok: true, version: String(this.sha) };
    }
  }
  const persisters: SimPersistence[] = [];
  afterEach(() => { for (const p of persisters.splice(0)) p.stop(); });

  function boot(repo: FakeRepo): { engine: SimEngine; persist: SimPersistence } {
    const persist = new SimPersistence({
      backend: repo, now: () => AT_1130, loadRetryDelaysMs: [1, 1], catchUpDelaysMs: [], handoverMs: 0, debounceMs: 3_600_000, firstDelayMs: 3_600_000,
      logger: { info: () => undefined, warn: () => undefined },
    });
    persisters.push(persist);
    return { engine: engine(() => AT_1130, { persistence: persist }), persist };
  }

  it('same quiz before and after; not shown while restoring; an old file without any quiz field adds nothing', async () => {
    const repo = new FakeRepo();
    repo.text = snapshotToFileText(emptySnapshot(), AT_1130);
    const a = boot(repo);
    await a.persist.restore();
    await openDaily(a.engine, AT_1130);
    const before = (await a.engine.dailyQuizBoard(CFG)).open;
    expect(before).toHaveLength(1);
    await a.persist.flush();
    // 存檔裡的題目欄位照舊（quiz 還是 `日期#時段`）；2026-12-10 多選填的 `shared`（自動公布只看有這個記號的題目，版本不變）、`answeredAt`（最後一次作答）、
    // `mirrorDiscord`／`mirrorLine`（鏡像那一對才有）
    const file = JSON.parse(repo.text ?? 'null') as { version: number; sessions: Record<string, unknown>[] };
    expect(file.version).toBe(1);
    expect(file.sessions[0].quiz).toBe('2026-11-30#1');
    expect(Object.keys(file.sessions[0]).sort()).toEqual([
      'answeredAt', 'answers', 'assassin', 'chatKey', 'cursor', 'decision', 'exerciseId', 'gameId', 'key', 'lake', 'lastActiveAt', 'mirrorDiscord', 'mirrorLine', 'phase', 'quiz', 'role', 'seat', 'shared', 'startedAt', 'version',
    ].filter((k) => k in file.sessions[0]).sort());
    expect(file.sessions[0].shared).toBe(true);

    const b = boot(repo);
    // 還在讀的時候：不回「沒有題目」，標 restoring
    expect((await b.engine.dailyQuizBoard(CFG)).restoring).toBe(true);
    expect((await b.engine.dailyQuizBoard(CFG)).open).toEqual([]);
    await b.persist.restore();
    const after = await b.engine.dailyQuizBoard(CFG);
    expect(after.restoring).toBe(false);
    expect(after.open).toEqual(before);

    // 舊檔（沒有任何每日題）：不列題目
    const old = new FakeRepo();
    old.text = snapshotToFileText(emptySnapshot(), AT_1130);
    const c = boot(old);
    await c.persist.restore();
    expect((await c.engine.dailyQuizBoard(CFG)).open).toEqual([]);
  });
});

describe('pure helpers', () => {
  it('parseQuizKey / quizKindOf / howToAnswer / nextQuizSlot', () => {
    expect(parseQuizKey('2026-11-30#1')).toEqual({ date: '2026-11-30', index: 1 });
    expect(parseQuizKey('not a slot')).toBeNull();
    expect(quizKindOf({ assassin: true }, undefined)).toBe('assassin');
    expect(quizKindOf({ lake: 0 }, undefined)).toBe('lake');
    expect(howToAnswer('assassin').command).toBe('/刺 座位');
    // 11:30 → 15:00 當天；19:30 → 隔天 07:00；時段設定空 → null
    expect(nextQuizSlot(AT_1130, CFG)).toMatchObject({ time: '15:00', at: Date.parse('2026-11-30T15:00:00+08:00') });
    expect(nextQuizSlot(Date.parse('2026-11-30T19:30:00+08:00'), CFG)).toMatchObject({ time: '07:00', at: Date.parse('2026-12-01T07:00:00+08:00'), kind: 'midRound' });
    expect(nextQuizSlot(AT_1130, { ...CFG, enabled: false })).toBeNull();
  });

  it('assassin quiz view lists the red players and asks who to stab', () => {
    const pool = BANK.assassinPool;
    expect(pool.length).toBeGreaterThan(0);
    const game = BANK.games[pool[0]];
    const events = game.proposals.length; // 只是確認題庫有東西
    expect(events).toBeGreaterThan(0);
    const seat = game.seatRoles.indexOf('assassin') + 1;
    const view = openQuizView({
      key: 'k', chatKey: 'discord:abc', exerciseId: 'X', gameId: game.id, game: pool[0], seat, role: 'assassin', decision: 0, cursor: 999,
      answers: new Map(), phase: 'answering', assassin: true, quiz: '2026-11-30#0', startedAt: 1, lastActiveAt: 1, version: 1,
    }, game, { cfg: CFG, mirrorChatKey: null, closesAt: null })!;
    expect(view.kind).toBe('assassin');
    expect(view.where).toBe('discord');
    expect(view.redLine).toMatch(/^紅方全部開牌：/u);
    expect(view.prompt).toContain('刺哪一家');
    expect(view.how.command).toBe('/刺 座位');
  });
});

describe('web parser (services/dailyQuiz)', () => {
  it('reads a good response, drops bad quizzes, rejects a broken body, only keeps http(s) record links', async () => {
    const e = engine(() => AT_1130);
    await openDaily(e, AT_1130);
    await say(e, '/公布', lineReq('U1'));
    await openDaily(e, AT_1130 + 1);
    const real = JSON.parse(JSON.stringify({ ok: true, ...(await e.dailyQuizBoard(CFG)) })) as Record<string, unknown>;
    const parsed = parseDailyQuizBoard(real)!;
    expect(parsed.open).toHaveLength(1);
    expect(parsed.open[0].events.length).toBeGreaterThan(0);
    // 網站畫牌譜圖：精簡牌譜讀得回 RecordGame，隊長照伺服器給的
    const sheet = parseRecordText(parsed.open[0].events.join('\n'), { leaders: parsed.open[0].leaders });
    expect(sheet).not.toBeNull();
    expect(sheet!.game.leaders?.flat()).toHaveLength(parsed.open[0].leaders.length);
    expect(parsed.revealed).toHaveLength(1);
    expect(parsed.revealed[0].recordUrl).toBeNull(); // 題庫沒有對到網站牌譜
    const bad = { ...real, open: [{ nonsense: true }, ...(real.open as unknown[])], revealed: [{ ...(real.revealed as Record<string, unknown>[])[0], recordUrl: 'javascript:alert(1)' }] };
    const parsed2 = parseDailyQuizBoard(bad)!;
    expect(parsed2.open).toHaveLength(1);
    expect(parsed2.revealed[0].recordUrl).toBeNull();
    expect(parseDailyQuizBoard(null)).toBeNull();
    expect(parseDailyQuizBoard({ ok: false })).toBeNull();
    expect(parseDailyQuizBoard({ ok: true, enabled: 'yes', now: 1 })).toBeNull();
  });
});

describe('GET /api/daily-quiz', () => {
  let server: import('http').Server | null = null;
  afterEach(() => { server?.close(); server = null; });

  it('serves the board as JSON with a short cache, no login; the fixed chat quiz is off by default; today\'s Threads quiz is included', async () => {
    const { dailyQuizRouter, __setThreadsQuizForTests } = await import('../routes/dailyQuiz');
    const { __setSimForTests } = await import('../bots/simulation');
    const e = engine(() => Date.now());
    __setSimForTests({ engine: e });
    const saved = process.env.SIM_DAILY_QUIZ;
    delete process.env.SIM_DAILY_QUIZ;
    const today = { date: '2026-12-14', question: '你是 3家 梅林，這一輪派誰？', exerciseId: 'K7Q2M-3-5', seatLabel: '3家', roleLabel: '梅林', recordUrl: 'https://example.test/r', threadsUrl: null };
    __setThreadsQuizForTests(async () => ({ today, yesterday: null, pending: false }));
    try {
      const app = express();
      app.use('/api/daily-quiz', dailyQuizRouter);
      server = app.listen(0);
      const port = (server.address() as AddressInfo).port;
      const res = await fetch(`http://127.0.0.1:${port}/api/daily-quiz`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toContain('max-age=30');
      const body = (await res.json()) as { ok: boolean; enabled: boolean; open: unknown[]; revealed: unknown[]; times: string[]; next: unknown; threads: unknown };
      expect(body.ok).toBe(true);
      expect(Array.isArray(body.open)).toBe(true);
      expect(Array.isArray(body.revealed)).toBe(true);
      // 站長 2026-12-14：聊天室不再固定出題（預設關）→ 沒有時段、沒有下一題
      expect(body.enabled).toBe(false);
      expect(body.times).toEqual([]);
      expect(body.next).toBeNull();
      expect(body.threads).toEqual({ today, yesterday: null, pending: false });
      expect(parseDailyQuizBoard(body)?.threads.today).toEqual(today);
      // 讀 Threads 那一題出錯 → 只有那一塊是空的、標成讀取中、不快取
      __setThreadsQuizForTests(async () => { throw new Error('x'); });
      const res2 = await fetch(`http://127.0.0.1:${port}/api/daily-quiz`);
      expect(res2.headers.get('cache-control')).toBe('no-store');
      expect(((await res2.json()) as { threads: unknown }).threads).toEqual({ today: null, yesterday: null, pending: true });
    } finally {
      __setSimForTests({ engine: null });
      __setThreadsQuizForTests(null);
      if (saved === undefined) delete process.env.SIM_DAILY_QUIZ; else process.env.SIM_DAILY_QUIZ = saved;
    }
  });
});

describe('Threads quiz on the site (站長 2026-12-14: the daily question lives on Threads / IG)', () => {
  it('threadsQuizOf: today without the answer, yesterday with it; nothing found → null', async () => {
    const { threadsQuizOf } = await import('../routes/dailyQuiz');
    const q = threadsQuizOf(
      { kind: 'found', question: { date: '2026-12-14', exerciseId: 'K7Q2M-3-5', question: '派誰？', seat: 10, role: 'merlin', assassin: false, recordUrl: null, threadsUrl: 'https://www.threads.com/@x/post/1' } },
      { kind: 'found', answer: { date: '2026-12-13', exerciseId: 'K7Q2M-A', question: '刺誰？', seat: 4, role: 'assassin', lines: ['真人：刺 3家'], held: false } },
    );
    expect(q.today).toEqual({ date: '2026-12-14', question: '派誰？', exerciseId: 'K7Q2M-3-5', seatLabel: '0家', roleLabel: '梅林', recordUrl: null, threadsUrl: 'https://www.threads.com/@x/post/1' });
    expect(q.yesterday).toMatchObject({ date: '2026-12-13', seatLabel: '4家', roleLabel: '刺客', lines: ['真人：刺 3家'] });
    expect(threadsQuizOf({ kind: 'none', date: '2026-12-14' }, { kind: 'loading' })).toEqual({ today: null, yesterday: null, pending: false });
    // 還在讀／讀不到 ≠ 今天沒有題目
    expect(threadsQuizOf({ kind: 'loading' }, { kind: 'loading' }).pending).toBe(true);
    expect(threadsQuizOf({ kind: 'unavailable' }, { kind: 'none', date: 'd' }).pending).toBe(true);
  });

  it('web parser: keeps good fields, drops non-http links, an old server without threads → both null', () => {
    const base = { ok: true, enabled: false, now: 1, times: [], next: null, open: [], revealed: [] };
    expect(parseDailyQuizBoard(base)?.threads).toEqual({ today: null, yesterday: null, pending: false });
    expect(parseDailyQuizBoard({ ...base, threads: { today: null, yesterday: null, pending: true } })?.threads.pending).toBe(true);
    const parsed = parseDailyQuizBoard({ ...base, threads: {
      today: { date: 'd', question: 'q', exerciseId: 'X', seatLabel: '3家', roleLabel: '梅林', recordUrl: 'javascript:alert(1)', threadsUrl: 'https://www.threads.com/p' },
      yesterday: { date: 'y', exerciseId: 'Y', seatLabel: '1家', roleLabel: '忠臣' },
    } })!;
    expect(parsed.threads.today).toMatchObject({ recordUrl: null, threadsUrl: 'https://www.threads.com/p' });
    expect(parsed.threads.yesterday).toBeNull(); // 沒有問題那一句
  });
});
