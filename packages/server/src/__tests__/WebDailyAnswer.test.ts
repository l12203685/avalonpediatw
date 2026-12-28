/**
 * 首頁每日一題直接作答（站長 2026-12-14：「那邊就純粹放真正的每日一題（跟 threads & IG 一致）」「直接給回覆區塊」）。
 * 題庫是編的（fixtures/simGames.ts），沒有真實玩家。
 *
 * 確認：今天那一題要畫的東西（精簡牌譜、你是誰、要選幾家、可以選哪幾家）跟模擬瓦開題一樣、不含真人那一步；
 * 一個帳號一天一次；存檔合併留第一次的答案、只留 3 天、寫入衝突會重讀合併；POST /answer 的登入、題號、座位檢查；
 * /me 給我今天、昨天的答案，昨天的附真人那一步；作答也寫進「模擬瓦作答紀錄」（來源 web、雜湊帳號）；網站的解析與作答區的純函式。
 * #572／#569：/me 隔一陣子重讀存檔（別台剛收的答案）；登入權杖過期先請他登入；伺服器還在讀就補讀；今天那一題的連結。
 * 2026-12-24 答完就能看答案：/reveal 只給今天已經答過的那個帳號真人那一步和任務結果；角色、刺殺有沒有刺中不給；隔天接同一局時不會破梗；「複製到群組」的字 LINE 讀得懂。
 * #674：重讀不打斷作答（畫面上的題目、我的答案留著，讀到新的才換）；/me 先用記憶體回答；有精簡牌譜就不送牌譜頁連結。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import { questionDetailOf, realChoiceOf, validAnswerSeats } from '../bots/dailyQuestion/detail';
import {
  DailyWebAnswers, mergeWebAnswers, parseWebAnswers, pruneWebAnswers, webAnswerKey,
  type WebAnswersBackend, type WebAnswersSnapshot,
} from '../bots/dailyQuestion/webAnswers';
import type { DailyQuestion, DailyQuestionLoad, YesterdayLoad } from '../bots/dailyQuestion/commands';
import { TEAM_SIZES, eventIndexOfProposal, isRed, publicEvents } from '../bots/simulation/scenario';
import { compactEventLines } from '../bots/simulation/replies';
import { parseSimCommand } from '../bots/simulation/commands';
import { continuationOf } from '../bots/threads/plan';
import type { SimChoiceRow } from '../bots/simulation/session';
import type { Role } from '@avalon/shared';
import { fetchEarlyAnswer, fetchMyDailyAnswers, parseDailyQuizBoard, parseMyDailyAnswers, threadsStillLoading } from '../../../web/src/services/dailyQuiz';
import { addMyAnswers, canSend, dailyAnswerView, dailyQuizLinks, groupQuizCommand, keepShownQuiz, myAnswerKey, sameSeats, seatsText, toggleSeat } from '../../../web/src/utils/dailyAnswer';
import { parseRecordText } from '../../../web/src/utils/recordParse';
import { fixtureBankWithMid } from './fixtures/simGames';

const BANK = fixtureBankWithMid();
const GAME = BANK.games[0];
/** 第 2 局最後一次派票（前面有第 1 局的派票、任務）。 */
const PROPOSAL = GAME.proposals.findIndex((p, i) => p.round === 2 && GAME.proposals[i + 1]?.round !== 2);
const ASSASSIN_SEAT = GAME.seatRoles.indexOf('assassin') + 1;

describe('questionDetailOf: what the site draws for today\'s question', () => {
  it('proposal question: record up to the question, team size, every seat selectable, the real team kept on the server', () => {
    expect(PROPOSAL).toBeGreaterThan(0);
    const p = GAME.proposals[PROPOSAL];
    const d = questionDetailOf(GAME, { proposal: PROPOSAL, seat: p.leaderSeat });
    expect(d.pick).toBe(TEAM_SIZES[p.round - 1]);
    expect(d.choices).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(d.kind).toBe(`${p.round}-${p.attempt}`);
    expect(d.redLine).toBeNull();
    expect(d.identity).toContain('你是');
    // 只到出題那一刻：牌譜裡沒有這一次派票（隊長數 = 前面的派票數）
    expect(d.leaders).toHaveLength(PROPOSAL);
    expect(d.leaders).toEqual(GAME.proposals.slice(0, PROPOSAL).map((x) => x.leaderSeat));
    // 網站畫得出全站共用的牌譜圖
    const sheet = parseRecordText(d.events.join('\n'), { leaders: d.leaders });
    expect(sheet?.complete).toBe(true);
    expect(d.real).toEqual([...p.teamSeats].sort((a, b) => a - b));
    expect(realChoiceOf(GAME, { proposal: PROPOSAL })).toEqual(d.real);
  });

  it('assassin question: pick 1, cannot pick yourself or a red player (all reds are shown), red line shown', () => {
    const d = questionDetailOf(GAME, { proposal: null, seat: ASSASSIN_SEAT });
    expect(d.pick).toBe(1);
    expect(d.kind).toBe('刺殺');
    expect(d.redLine).toContain('紅方');
    expect(d.choices).not.toContain(ASSASSIN_SEAT);
    for (const s of d.choices) expect(isRed(GAME.seatRoles[s - 1] as Role)).toBe(false);
    expect(d.choices).toHaveLength(GAME.seatRoles.filter((r) => !isRed(r as Role)).length);
    expect(d.real).toEqual(GAME.assassinTargetSeat ? [GAME.assassinTargetSeat] : []);
  });

  it('realResult: the mission cards everyone at the table saw, no good/evil count; an assassin question has none (hit or miss = who Merlin is)', () => {
    GAME.proposals.forEach((p, i) => {
      const { realResult } = questionDetailOf(GAME, { proposal: i, seat: p.leaderSeat });
      const q = GAME.quests.find((x) => x.round === p.round);
      if (!p.wentOnMission) expect(realResult).toBe('沒有出發');
      else if (q) expect(realResult).toBe(`${'o'.repeat(q.successCount)}${'x'.repeat(q.failCount)} 任務${q.failed ? '失敗' : '成功'}`);
      expect(realResult).not.toMatch(/好|壞|紅|藍/);
    });
    expect(questionDetailOf(GAME, { proposal: null, seat: ASSASSIN_SEAT }).realResult).toBeNull();
  });

  it('seeing today\'s answer early never spoils tomorrow\'s question on the same game: its record already shows this team and its result', () => {
    let checked = 0;
    for (const game of BANK.games) {
      // 週三 1-5 → 週四 3-5、週五 2-5 → 週六 4-5
      for (const [from, to] of [[1, 3], [2, 4]]) {
        const first = continuationOf(game, from);
        const next = continuationOf(game, to);
        if (!first || !next) continue;
        checked += 1;
        const events = publicEvents(game);
        const at = eventIndexOfProposal(events, first.proposal as number);
        const tomorrow = questionDetailOf(game, next);
        const own = compactEventLines(events.slice(0, at + 2), next.seat, game).filter((l) => !compactEventLines(events.slice(0, at), next.seat, game).includes(l));
        expect(own.length).toBeGreaterThan(0);
        for (const line of own) expect(tomorrow.events).toContain(line);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('validAnswerSeats: exactly `pick` distinct seats from `choices`, sorted', () => {
    const d = { pick: 3, choices: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] };
    expect(validAnswerSeats([10, 4, 6], d)).toEqual([4, 6, 10]);
    expect(validAnswerSeats([4, 6], d)).toBeNull();
    expect(validAnswerSeats([4, 4, 6], d)).toBeNull();
    expect(validAnswerSeats([4, 6, 11], d)).toBeNull();
    expect(validAnswerSeats([4, 6, '7'], d)).toBeNull();
    expect(validAnswerSeats([4, 6, 1.5], d)).toBeNull();
    expect(validAnswerSeats('469', d)).toBeNull();
    expect(validAnswerSeats([3], { pick: 1, choices: [1, 2] })).toBeNull();
  });
});

/** 讓背景在做的事（重讀存檔）做完。 */
const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

/** 記憶體裡的假存檔（跟試算表那一列一樣：版本不對 → conflict）。 */
function fakeBackend(): WebAnswersBackend & { json: unknown; version: string | null; writes: number; failReads: number } {
  const b = {
    json: null as unknown,
    version: null as string | null,
    writes: 0,
    failReads: 0,
    async read(): Promise<{ json: unknown; version: string } | null> {
      if (b.failReads > 0) { b.failReads -= 1; throw new Error('read failed'); }
      return b.version === null ? null : { json: JSON.parse(JSON.stringify(b.json)), version: b.version };
    },
    async write(json: unknown, expectVersion: string | null): Promise<{ ok: true; version: string | null } | { ok: false; conflict: boolean }> {
      if (expectVersion !== b.version) return { ok: false, conflict: true };
      b.writes += 1;
      b.json = JSON.parse(JSON.stringify(json));
      b.version = `v${b.writes}`;
      return { ok: true, version: b.version };
    },
  };
  return b;
}

describe('DailyWebAnswers: one answer per account per day, saved', () => {
  it('second answer from the same account is refused and keeps the first one', () => {
    let now = 1000;
    const s = new DailyWebAnswers(null, { now: () => now });
    expect(s.submit('2026-12-14', 'X-1-5', 'k1', [1, 2, 3])).toEqual({ ok: true, answer: { seats: [1, 2, 3], at: 1000 } });
    now = 2000;
    expect(s.submit('2026-12-14', 'X-1-5', 'k1', [4, 5, 6])).toEqual({ ok: false, reason: 'already', answer: { seats: [1, 2, 3], at: 1000 } });
    expect(s.submit('2026-12-14', 'X-1-5', 'k2', [4, 5, 6]).ok).toBe(true);
    expect(s.get('2026-12-14', 'X-1-5', 'k1')?.seats).toEqual([1, 2, 3]);
    // 題號不同（不是那一題的答案）→ 沒有
    expect(s.get('2026-12-14', 'Y-A', 'k1')).toBeNull();
  });

  it('merge keeps the earlier answer; prune keeps 3 days; parse drops broken parts', () => {
    const a: WebAnswersSnapshot = { version: 1, days: { '2026-12-14': { exerciseId: 'X', by: { k1: { seats: [1], at: 5 }, k2: { seats: [2], at: 1 } } } } };
    const b: WebAnswersSnapshot = { version: 1, days: { '2026-12-14': { exerciseId: 'X', by: { k1: { seats: [9], at: 3 }, k3: { seats: [3], at: 2 } } }, '2026-12-10': { exerciseId: 'Z', by: {} } } };
    const m = mergeWebAnswers(a, b);
    expect(m.days['2026-12-14'].by).toEqual({ k1: { seats: [9], at: 3 }, k2: { seats: [2], at: 1 }, k3: { seats: [3], at: 2 } });
    expect(Object.keys(pruneWebAnswers(m, '2026-12-14').days)).toEqual(['2026-12-14']);
    expect(Object.keys(pruneWebAnswers({ version: 1, days: { '2026-12-12': { exerciseId: 'A', by: {} }, '2026-12-11': { exerciseId: 'B', by: {} } } }, '2026-12-14').days)).toEqual(['2026-12-12']);
    expect(parseWebAnswers({ version: 1, days: { bad: { exerciseId: 'X', by: {} }, '2026-12-14': { exerciseId: 'X', by: { k: { seats: [11], at: 1 }, j: { seats: [2], at: 1 } } } } }))
      .toEqual({ version: 1, days: { '2026-12-14': { exerciseId: 'X', by: { j: { seats: [2], at: 1 } } } } });
    expect(parseWebAnswers({ version: 2, days: {} })).toEqual({ version: 1, days: {} });
    expect(parseWebAnswers(null)).toEqual({ version: 1, days: {} });
  });

  it('saves after an answer, reads back after a restart, and merges when another server wrote first', async () => {
    const backend = fakeBackend();
    const s1 = new DailyWebAnswers(backend, { now: () => 100, flushDelayMs: 1 });
    await s1.ready();
    s1.submit('2026-12-14', 'X', 'k1', [1, 2, 3]);
    await s1.flush();
    expect(backend.writes).toBe(1);
    // 另一台（舊的那台）先寫了 k2；新的這台還不知道
    const s2 = new DailyWebAnswers(backend, { now: () => 200, flushDelayMs: 1 });
    await s2.ready();
    expect(s2.get('2026-12-14', 'X', 'k1')?.seats).toEqual([1, 2, 3]); // 重啟後讀回來
    s1.submit('2026-12-14', 'X', 'k2', [4, 5, 6]);
    await s1.flush();
    s2.submit('2026-12-14', 'X', 'k3', [7, 8, 9]);
    await s2.flush(); // 寫之前重讀、合併：k2 不會被蓋掉
    const s3 = new DailyWebAnswers(backend);
    await s3.ready();
    for (const k of ['k1', 'k2', 'k3']) expect(s3.get('2026-12-14', 'X', k)).not.toBeNull();
    // 同一個帳號兩台都答了：留比較早的
    s1.submit('2026-12-14', 'X', 'k9', [1, 2, 3]);
    const late = new DailyWebAnswers(backend, { now: () => 999 });
    await late.ready();
    late.submit('2026-12-14', 'X', 'k9', [4, 5, 6]);
    await late.flush();
    await s1.flush();
    const s4 = new DailyWebAnswers(backend);
    await s4.ready();
    expect(s4.get('2026-12-14', 'X', 'k9')).toEqual({ seats: [1, 2, 3], at: 100 });
  });

  it('old days in the saved file are not brought back on the next write (only 3 days kept)', async () => {
    const backend = fakeBackend();
    backend.version = 'v0';
    backend.json = { version: 1, days: { '2026-12-01': { exerciseId: 'OLD', by: { k: { seats: [1], at: 1 } } }, '2026-12-13': { exerciseId: 'Y', by: {} } } };
    const s = new DailyWebAnswers(backend);
    await s.ready();
    s.submit('2026-12-14', 'X', 'k1', [1, 2, 3]);
    await s.flush();
    expect(Object.keys((backend.json as WebAnswersSnapshot).days).sort()).toEqual(['2026-12-13', '2026-12-14']);
    expect(s.get('2026-12-01', 'OLD', 'k')).toBeNull();
  });

  it('sync() re-reads before answering: an answer another server already took is not taken again', async () => {
    const backend = fakeBackend();
    const a = new DailyWebAnswers(backend, { now: () => 10 });
    const b = new DailyWebAnswers(backend, { now: () => 20 });
    await a.ready();
    await b.ready(); // b 讀過了（還是空的）
    a.submit('2026-12-14', 'X', 'k1', [1, 2, 3]);
    await a.flush();
    expect(await b.sync()).toBe(true);
    expect(b.submit('2026-12-14', 'X', 'k1', [4, 5, 6])).toEqual({ ok: false, reason: 'already', answer: { seats: [1, 2, 3], at: 10 } });
    // 從來沒讀到過存檔 → false（先不收）；之前讀過、這次讀不到 → true（照記憶體）
    const never = new DailyWebAnswers(backend);
    backend.failReads = 1;
    expect(await never.sync()).toBe(false);
    backend.failReads = 1;
    expect(await b.sync()).toBe(true);
    expect(await new DailyWebAnswers(null).sync()).toBe(true);
  });

  it('ready(wait, maxAge) re-reads in the background once the last read is that old: an answer another server just took shows up (#572, #674)', async () => {
    const backend = fakeBackend();
    let reads = 0;
    const counted: WebAnswersBackend = { read: () => { reads += 1; return backend.read(); }, write: (json, v) => backend.write(json, v) };
    let now = 1_000;
    const a = new DailyWebAnswers(backend, { now: () => 10 });
    const b = new DailyWebAnswers(counted, { now: () => now });
    await a.ready();
    await b.ready(); // b 讀過了（還是空的）
    expect(reads).toBe(1);
    a.submit('2026-12-14', 'X', 'k1', [1, 2, 3]);
    await a.flush();
    // 沒給期限、或還在期限內：不重讀
    await b.ready();
    await b.ready(1_000, 30_000);
    expect(reads).toBe(1);
    expect(b.get('2026-12-14', 'X', 'k1')).toBeNull();
    // 過了期限：背景重讀一次，看得到別台收的；期限內不再讀
    now += 30_000;
    await b.ready(1_000, 30_000);
    await settle();
    expect(reads).toBe(2);
    expect(b.get('2026-12-14', 'X', 'k1')).toEqual({ seats: [1, 2, 3], at: 10 });
    await b.ready(1_000, 30_000);
    expect(reads).toBe(2);
    // 重讀失敗：照記憶體，1 分鐘內不再試
    now += 30_000;
    backend.failReads = 1;
    await b.ready(1_000, 30_000);
    await settle();
    await b.ready(1_000, 30_000);
    expect(reads).toBe(3);
    expect(b.get('2026-12-14', 'X', 'k1')).not.toBeNull();
    now += 60_000;
    await b.ready(1_000, 30_000);
    await settle();
    expect(reads).toBe(4);
    // 讀失敗之後、別的地方又讀到了（作答前的重讀）：不用再等那 1 分鐘
    now += 30_000;
    backend.failReads = 1;
    await b.ready(1_000, 30_000);
    await settle();
    expect(await b.sync()).toBe(true);
    expect(reads).toBe(6);
    now += 30_000;
    await b.ready(1_000, 30_000);
    await settle();
    expect(reads).toBe(7);
  });

  it('only the first read is waited for; a slow re-read does not hold anyone up and does not undo an answer taken meanwhile (#674)', async () => {
    const backend = fakeBackend();
    let gate: Promise<void> = Promise.resolve();
    let open = (): void => undefined;
    const hold = (): void => { gate = new Promise((r) => { open = r; }); };
    const slow: WebAnswersBackend = { read: async () => { const g = gate; const cur = await backend.read(); await g; return cur; }, write: (json, v) => backend.write(json, v) };
    let now = 1_000;
    const s = new DailyWebAnswers(slow, { now: () => now, flushDelayMs: 60_000 });
    // 第一次：等（最多 waitMs）
    hold();
    let first = false;
    const ready = s.ready(5_000, 30_000).then(() => { first = true; });
    await settle();
    expect(first).toBe(false);
    open();
    await ready;
    expect(s.isLoaded).toBe(true);
    // 之後：不等。重讀回來的是作答之前的存檔 → 剛收的答案還在
    now += 30_000;
    hold();
    await s.ready(60_000, 30_000);
    s.submit('2026-12-14', 'X', 'k1', [1, 2, 3]);
    open();
    await settle();
    expect(s.get('2026-12-14', 'X', 'k1')?.seats).toEqual([1, 2, 3]);
  });

  it('a failed read does not block answering; the next write still merges what was saved', async () => {
    const backend = fakeBackend();
    const first = new DailyWebAnswers(backend);
    first.submit('2026-12-14', 'X', 'old', [1, 2, 3]);
    await first.flush();
    backend.failReads = 1;
    const s = new DailyWebAnswers(backend, { now: () => 5 });
    await s.ready();
    expect(s.isLoaded).toBe(false);
    expect(s.submit('2026-12-14', 'X', 'new', [4, 5, 6]).ok).toBe(true);
    await s.flush();
    const after = new DailyWebAnswers(backend);
    await after.ready();
    expect(after.get('2026-12-14', 'X', 'old')).not.toBeNull();
    expect(after.get('2026-12-14', 'X', 'new')).not.toBeNull();
  });

  it('the stored key is a hash, not the account id', () => {
    expect(webAnswerKey('user-123')).toMatch(/^[0-9a-f]{12}$/);
    expect(webAnswerKey('user-123')).not.toContain('user');
    expect(webAnswerKey('user-123')).toBe(webAnswerKey('user-123'));
    expect(webAnswerKey('user-124')).not.toBe(webAnswerKey('user-123'));
  });
});

describe('/api/daily-quiz answering on the site', () => {
  let server: import('http').Server | null = null;
  afterEach(async () => {
    server?.close();
    server = null;
    const { __setDailyAnswerDepsForTests } = await import('../routes/dailyQuiz');
    __setDailyAnswerDepsForTests({ loads: null, resolveUser: null, answers: null, logChoices: null });
  });

  const p = GAME.proposals[PROPOSAL];
  const detail = questionDetailOf(GAME, { proposal: PROPOSAL, seat: p.leaderSeat });
  const question: DailyQuestion = {
    date: '2026-12-14', exerciseId: `W0000-${p.round}-${p.attempt}`, question: '派誰？', seat: p.leaderSeat, role: GAME.seatRoles[p.leaderSeat - 1] as Role,
    assassin: false, recordUrl: 'https://example.test/#records=1&upto=7&seat=1', detail,
  };
  const yesterday: YesterdayLoad = {
    kind: 'found',
    answer: { date: '2026-12-13', exerciseId: 'W0001-A', question: '刺誰？', seat: ASSASSIN_SEAT, role: 'assassin', lines: ['真人：刺 3家'], held: false, real: [3] },
  };

  async function start(opts: { today?: DailyQuestionLoad; store?: DailyWebAnswers } = {}): Promise<{ url: string; rows: SimChoiceRow[]; store: DailyWebAnswers }> {
    const { dailyQuizRouter, __setDailyAnswerDepsForTests } = await import('../routes/dailyQuiz');
    const store = opts.store ?? new DailyWebAnswers(null, { now: () => 1234 });
    const rows: SimChoiceRow[] = [];
    __setDailyAnswerDepsForTests({
      loads: { today: async () => opts.today ?? { kind: 'found', question }, yesterday: async () => yesterday },
      // 測試的登入：Bearer u:<uid>；guest 或沒帶 → 沒登入
      resolveUser: async (h) => (h?.startsWith('Bearer u:') ? { uid: h.slice(9), displayName: 'x', provider: 'email' } : null),
      answers: () => store,
      logChoices: (r) => { rows.push(...r); },
    });
    server?.close();
    const app = express();
    app.use(express.json());
    app.use('/api/daily-quiz', dailyQuizRouter);
    server = app.listen(0);
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/daily-quiz`, rows, store };
  }

  // 作答每個 IP 每分鐘 10 次：每個請求換一個 IP（這裡測的不是次數限制）
  let ip = 0;
  const post = (url: string, body: unknown, who: string | null = 'u:alice'): Promise<Response> => fetch(`${url}/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.0.${(ip += 1)}`, ...(who ? { Authorization: `Bearer ${who}` } : {}) },
    body: JSON.stringify(body),
  });

  it('guests and logged-out users get 401 (for /answer and /me)', async () => {
    const { url } = await start();
    expect((await post(url, { exerciseId: question.exerciseId, seats: [1, 2, 3] }, null)).status).toBe(401);
    expect((await post(url, { exerciseId: question.exerciseId, seats: [1, 2, 3] }, 'guest-token')).status).toBe(401);
    expect((await fetch(`${url}/me`)).status).toBe(401);
  });

  it('answers once: 200 with the answer, then 409 already; bad seats 400; old question id 409 stale; still loading 503', async () => {
    const { url, rows } = await start();
    const seats = Array.from({ length: detail.pick }, (_, i) => i + 1);
    expect((await post(url, { exerciseId: question.exerciseId, seats: seats.slice(1) })).status).toBe(400);
    expect((await post(url, { exerciseId: question.exerciseId, seats: [...seats.slice(1), 11] })).status).toBe(400);
    const stale = await post(url, { exerciseId: 'W0000-1-1', seats });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { code: string }).code).toBe('stale');
    const ok = await post(url, { exerciseId: question.exerciseId, seats: [...seats].reverse(), why: '  因為他們都沒出過任務  ' });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(await ok.json()).toEqual({ ok: true, answer: { seats, at: 1234 } });
    const again = await post(url, { exerciseId: question.exerciseId, seats: seats.map((s) => s + 1) });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ ok: false, code: 'already', answer: { seats, at: 1234 } });
    // 作答紀錄：一列，來源 web、帳號是雜湊、有真人那一步可以比
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      exerciseId: question.exerciseId, kind: detail.kind, quiz: '每日一題 2026-12-14', seat: question.seat, platform: 'web',
      by: webAnswerKey('alice'), answer: seats.map((s) => (s === 10 ? 0 : s)).join(''), why: '因為他們都沒出過任務', type: '作答',
      real: detail.real.map((s) => (s === 10 ? 0 : s)).join(''), sameAsReal: sameSeats(seats, detail.real),
    });
    expect(JSON.stringify(rows)).not.toContain('alice');
    // 別的帳號照樣能答
    expect((await post(url, { exerciseId: question.exerciseId, seats }, 'u:bob')).status).toBe(200);

    const loading = await start({ today: { kind: 'loading' } });
    expect((await post(loading.url, { exerciseId: question.exerciseId, seats })).status).toBe(503);
    const none = await start({ today: { kind: 'none', date: '2026-12-14' } });
    expect((await post(none.url, { exerciseId: question.exerciseId, seats })).status).toBe(409);
    // 存檔從來沒讀到過（試算表壞了）→ 先不收（免得同一個帳號在兩台各收一次）
    const broken = fakeBackend();
    broken.failReads = 5;
    const down = await start({ store: new DailyWebAnswers(broken) });
    const r = await post(down.url, { exerciseId: question.exerciseId, seats }, 'u:carol');
    expect(r.status).toBe(503);
    expect(down.rows).toHaveLength(0);
  });

  it('/me: my answer today (none before answering), yesterday\'s with the real move', async () => {
    const store = new DailyWebAnswers(null, { now: () => 77 });
    store.submit('2026-12-13', 'W0001-A', webAnswerKey('alice'), [5]);
    const { url } = await start({ store });
    const me = (u: string): Promise<Response> => fetch(`${url}/me`, { headers: { Authorization: `Bearer u:${u}` } });
    const before = await me('alice');
    expect(before.status).toBe(200);
    expect(before.headers.get('cache-control')).toBe('no-store');
    expect(await before.json()).toEqual({
      ok: true,
      today: { date: '2026-12-14', exerciseId: question.exerciseId, answer: null },
      yesterday: { date: '2026-12-13', exerciseId: 'W0001-A', answer: { seats: [5], at: 77 }, real: [3] },
    });
    const seats = Array.from({ length: detail.pick }, (_, i) => i + 1);
    expect((await post(url, { exerciseId: question.exerciseId, seats })).status).toBe(200);
    const after = (await (await me('alice')).json()) as { today: { answer: unknown } };
    expect(after.today.answer).toEqual({ seats, at: 77 });
    // 別人看不到我的
    const bob = (await (await me('bob')).json()) as { today: { answer: unknown }; yesterday: { answer: unknown } };
    expect(bob.today.answer).toBeNull();
    expect(bob.yesterday.answer).toBeNull();
    // 網站的解析
    expect(parseMyDailyAnswers({ ok: true, ...after })?.today?.answer).toEqual({ seats, at: 77 });
  });

  it('/reveal: only an account that already answered today gets the real move and the mission result; nobody else does', async () => {
    const { url, store } = await start();
    const reveal = (u: string | null, id: string = question.exerciseId): Promise<Response> => fetch(`${url}/reveal?exerciseId=${encodeURIComponent(id)}`, {
      headers: { 'X-Forwarded-For': `10.1.0.${(ip += 1)}`, ...(u ? { Authorization: `Bearer ${u}` } : {}) },
    });
    const seats = Array.from({ length: detail.pick }, (_, i) => i + 1);
    // 沒登入、訪客、還沒作答：都拿不到，回應裡也沒有答案
    for (const [who, status, code] of [[null, 401, 'unauthorized'], ['guest-token', 401, 'unauthorized'], ['u:alice', 403, 'not-answered']] as const) {
      const r = await reveal(who);
      expect(r.status).toBe(status);
      const body = (await r.json()) as Record<string, unknown>;
      expect(body.code).toBe(code);
      expect(body).not.toHaveProperty('real');
      expect(body).not.toHaveProperty('result');
    }
    expect((await post(url, { exerciseId: question.exerciseId, seats })).status).toBe(200);
    const ok = await reveal('u:alice');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    // 只有這幾樣：沒有角色、幾好幾壞、牌譜連結
    expect(await ok.json()).toEqual({ ok: true, exerciseId: question.exerciseId, real: detail.real, result: detail.realResult });
    // 別的帳號、舊的題號照樣不行；看過之後不能再答一次
    expect((await reveal('u:bob')).status).toBe(403);
    expect((await reveal('u:alice', 'W0001-A')).status).toBe(409);
    expect((await post(url, { exerciseId: question.exerciseId, seats: detail.real })).status).toBe(409);
    expect(store.get(question.date, question.exerciseId, webAnswerKey('alice'))?.seats).toEqual(seats);
    // 昨天答過不算
    store.submit('2026-12-13', 'W0001-A', webAnswerKey('carol'), [5]);
    expect((await reveal('u:carol')).status).toBe(403);
    // 不用登入的 GET / 和 /me 都不帶今天的答案
    for (const [path, headers] of [['', {}], ['/me', { Authorization: 'Bearer u:alice' }]] as const) {
      const today = ((await (await fetch(`${url}${path}`, { headers })).json()) as { today?: unknown; threads?: { today: unknown } });
      expect(JSON.stringify(path ? today.today : today.threads?.today)).not.toMatch(/"real|"result/);
    }
    expect((await fetch(`${(await start({ today: { kind: 'loading' } })).url}/reveal?exerciseId=x`, { headers: { Authorization: 'Bearer u:alice' } })).status).toBe(503);
  });

  it('/reveal re-reads the saved answers before saying no (answered on the other server); never read → 503', async () => {
    const backend = fakeBackend();
    const { url } = await start({ store: new DailyWebAnswers(backend, { now: () => 1_000 }) });
    const reveal = (u: string): Promise<Response> => fetch(`${u}/reveal?exerciseId=${question.exerciseId}`, { headers: { 'X-Forwarded-For': `10.2.0.${(ip += 1)}`, Authorization: 'Bearer u:alice' } });
    expect((await reveal(url)).status).toBe(403);
    const other = new DailyWebAnswers(backend, { now: () => 500 });
    await other.ready();
    other.submit('2026-12-14', question.exerciseId, webAnswerKey('alice'), [1, 2, 3]);
    await other.flush();
    expect((await reveal(url)).status).toBe(200);
    const broken = fakeBackend();
    broken.failReads = 5;
    expect((await reveal((await start({ store: new DailyWebAnswers(broken) })).url)).status).toBe(503);
  });

  it('/reveal on an assassin question: who was stabbed, not whether it hit', async () => {
    const d = questionDetailOf(GAME, { proposal: null, seat: ASSASSIN_SEAT });
    const q: DailyQuestion = { ...question, exerciseId: 'W0000-A', seat: ASSASSIN_SEAT, role: 'assassin', assassin: true, detail: d };
    const { url } = await start({ today: { kind: 'found', question: q } });
    expect((await post(url, { exerciseId: 'W0000-A', seats: [d.choices[0]] })).status).toBe(200);
    const r = await fetch(`${url}/reveal?exerciseId=W0000-A`, { headers: { 'X-Forwarded-For': `10.3.0.${(ip += 1)}`, Authorization: 'Bearer u:alice' } });
    expect(await r.json()).toEqual({ ok: true, exerciseId: 'W0000-A', real: d.real, result: null });
  });

  it('/me answers from memory; the saved answers are re-read in the background when the last read is over 30 s old (#572, #674)', async () => {
    const backend = fakeBackend();
    let gate: Promise<void> = Promise.resolve();
    const slow: WebAnswersBackend = { read: async () => { await gate; return backend.read(); }, write: (json, v) => backend.write(json, v) };
    let now = 1_000;
    const { url } = await start({ store: new DailyWebAnswers(slow, { now: () => now }) });
    const mine = async (): Promise<unknown> => {
      const res = await fetch(`${url}/me`, { headers: { Authorization: 'Bearer u:alice' } });
      return ((await res.json()) as { today: { answer: unknown } }).today.answer;
    };
    expect(await mine()).toBeNull(); // 這一台讀過存檔了
    // 另一台收了同一個帳號的答案
    const other = new DailyWebAnswers(backend, { now: () => 500 });
    await other.ready();
    other.submit('2026-12-14', question.exerciseId, webAnswerKey('alice'), [1, 2, 3]);
    await other.flush();
    expect(await mine()).toBeNull(); // 30 秒內不重讀
    now += 30_000;
    let open = (): void => undefined;
    gate = new Promise((r) => { open = r; });
    const before = Date.now();
    expect(await mine()).toBeNull(); // 存檔讀得慢：先用記憶體回答，不等（以前等滿 4 秒）
    expect(Date.now() - before).toBeLessThan(3_000);
    open();
    await settle();
    expect(await mine()).toEqual({ seats: [1, 2, 3], at: 500 });
  });

  it('rate limit: at most 10 answers a minute from one IP', async () => {
    const { url } = await start();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const r = await fetch(`${url}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.9', Authorization: `Bearer u:rl${i}` },
        body: JSON.stringify({ exerciseId: 'nope', seats: [] }),
      });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 409)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it('GET / gives today\'s detail without the real move', async () => {
    const { url } = await start();
    const body = (await (await fetch(url)).json()) as { threads: { today: Record<string, unknown> } };
    expect(body.threads.today.detail).toEqual({
      identity: detail.identity, redLine: null, events: detail.events, leaders: detail.leaders, pick: detail.pick, choices: detail.choices,
    });
    expect(JSON.stringify(body.threads.today)).not.toMatch(/"real"|"kind"/);
    expect(parseDailyQuizBoard(body)?.threads.today?.detail?.pick).toBe(detail.pick);
  });

  it('GET / leaves out the record page link when the cut record is there: that page loads the whole game (#674)', async () => {
    const today = async (q: DailyQuestion): Promise<Record<string, unknown>> => {
      const { url } = await start({ today: { kind: 'found', question: q } });
      return ((await (await fetch(url)).json()) as { threads: { today: Record<string, unknown> } }).threads.today;
    };
    expect(detail.events.length).toBeGreaterThan(0);
    expect((await today(question)).recordUrl).toBeNull();
    // 沒有牌譜可以畫（題庫讀不到那一局、第一次派票之前就出題）：連結照給
    const { detail: _detail, ...bare } = question;
    expect((await today(bare)).recordUrl).toBe(question.recordUrl);
    expect((await today({ ...question, detail: { ...detail, events: [] } })).recordUrl).toBe(question.recordUrl);
  });
});

describe('web: parsers and the answer box helpers', () => {
  it('parseDailyQuizBoard drops a broken detail (only links shown, no answer box)', () => {
    const today = { date: 'd', question: 'q', exerciseId: 'X', seatLabel: '3家', roleLabel: '梅林', recordUrl: null, threadsUrl: null };
    const read = (detail: unknown): unknown => parseDailyQuizBoard({ ok: true, threads: { today: { ...today, detail }, yesterday: null } })?.threads.today?.detail;
    expect(read({ identity: 'i', redLine: null, events: ['a'], leaders: [1, 11], pick: 3, choices: [1, 2, 3, 0] })).toEqual({ identity: 'i', redLine: null, events: ['a'], leaders: [1], pick: 3, choices: [1, 2, 3] });
    expect(read({ identity: 'i', pick: 3, choices: [1, 2] })).toBeNull(); // 可以選的比要選的少
    expect(read({ identity: 'i', pick: 0, choices: [1] })).toBeNull();
    expect(read(undefined)).toBeNull();
    expect(parseDailyQuizBoard({ ok: false })).toBeNull();
    expect(parseMyDailyAnswers({ ok: true, today: { date: 'd', exerciseId: 'X', answer: { seats: [], at: 1 } }, yesterday: null })?.today?.answer).toBeNull();
  });

  it('toggleSeat / canSend / seatsText / dailyAnswerView', () => {
    const all = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(toggleSeat([], 3, 3, all)).toEqual([3]);
    expect(toggleSeat([3, 7], 1, 3, all)).toEqual([1, 3, 7]);
    expect(toggleSeat([1, 3, 7], 9, 3, all)).toEqual([1, 3, 7]); // 選滿了
    expect(toggleSeat([1, 3, 7], 3, 3, all)).toEqual([1, 7]); // 取消
    expect(toggleSeat([4], 6, 1, all)).toEqual([6]); // 只選 1 家 → 換
    expect(toggleSeat([], 4, 1, [1, 2])).toEqual([]); // 不能選的
    expect(canSend([1, 3], 3)).toBe(false);
    expect(canSend([1, 3, 7], 3)).toBe(true);
    expect(seatsText([3, 4, 10])).toBe('3家 4家 0家');
    expect(dailyAnswerView(null, undefined, 'X')).toBe('login');
    expect(dailyAnswerView('email:1', undefined, 'X')).toBe('loading');
    expect(dailyAnswerView('email:1', null, 'X')).toBe('open');
    expect(dailyAnswerView('email:1', { exerciseId: 'X', answer: null }, 'X')).toBe('open');
    expect(dailyAnswerView('email:1', { exerciseId: 'X', answer: { seats: [1] } }, 'X')).toBe('answered');
    expect(dailyAnswerView('email:1', { exerciseId: 'OLD', answer: { seats: [1] } }, 'X')).toBe('open');
  });

  it('fetchEarlyAnswer: ok / login / stale / error; an answer for another question is not shown', async () => {
    const reply = (status: number, body: unknown): void => { vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status })); };
    try {
      reply(200, { ok: true, exerciseId: 'X-1-5', real: [1, 3, 10], result: 'oox 任務失敗' });
      expect(await fetchEarlyAnswer('t', 'X-1-5')).toEqual({ kind: 'ok', answer: { real: [1, 3, 10], result: 'oox 任務失敗' } });
      expect(await fetchEarlyAnswer('t', 'Y-1-5')).toEqual({ kind: 'error' });
      reply(200, { ok: true, exerciseId: 'X-A', real: [3], result: null });
      expect(await fetchEarlyAnswer('t', 'X-A')).toEqual({ kind: 'ok', answer: { real: [3], result: null } });
      for (const [status, kind] of [[401, 'login'], [409, 'stale'], [403, 'error'], [503, 'error']] as const) {
        reply(status, { ok: false });
        expect(await fetchEarlyAnswer('t', 'X-A')).toEqual({ kind });
      }
      vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
      expect(await fetchEarlyAnswer('t', 'X-A')).toEqual({ kind: 'error' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('「複製到群組」: LINE opens that exact question from the copied text', () => {
    for (const id of ['K7Q2M-3-5', 'K7Q2M-1-4', 'K7Q2M-A']) {
      expect(groupQuizCommand(id)).toBe(`/模擬 題號:${id}`);
      expect(parseSimCommand(groupQuizCommand(id))).toEqual({ kind: 'start', exerciseId: id });
    }
  });

  it('/me 401 (login token expired) → \'login\', so the answer box asks to log in first; other failures → null (#572)', async () => {
    const reply = (status: number, body: unknown): void => { vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status })); };
    try {
      reply(401, { ok: false, code: 'unauthorized' });
      expect(await fetchMyDailyAnswers('expired')).toBe('login');
      reply(500, { ok: false });
      expect(await fetchMyDailyAnswers('t')).toBeNull();
      reply(200, { ok: true, today: { date: 'd', exerciseId: 'X', answer: { seats: [3], at: 1 } }, yesterday: null });
      expect(await fetchMyDailyAnswers('t')).toEqual({ today: { date: 'd', exerciseId: 'X', answer: { seats: [3], at: 1 } }, yesterday: null });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('threadsStillLoading: re-read soon while the server is still reading today\'s question or yesterday\'s answer (#569)', () => {
    const threads = (extra: Record<string, unknown>): ReturnType<typeof parseDailyQuizBoard> => parseDailyQuizBoard({ ok: true, threads: { today: null, yesterday: null, ...extra } });
    expect(threadsStillLoading(threads({ pending: true })?.threads)).toBe(true);
    expect(threadsStillLoading(threads({ pending: false, yesterdayPending: true })?.threads)).toBe(true);
    expect(threadsStillLoading(threads({ pending: false })?.threads)).toBe(false);
    expect(threadsStillLoading(threads({ pending: false, yesterdayPending: 'yes' })?.threads)).toBe(false);
    expect(threadsStillLoading(null)).toBe(false);
  });

  it('keepShownQuiz: what is on the page stays while the server is still reading it, until Taipei midnight; an older reply is ignored (#674)', () => {
    const today = { date: '2026-12-14', question: 'q', exerciseId: 'X', seatLabel: '3家', roleLabel: '梅林', recordUrl: null, threadsUrl: null, detail: null };
    const yesterday = { date: '2026-12-13', question: 'q', exerciseId: 'W', seatLabel: '1家', roleLabel: '忠臣', lines: ['a'] };
    const board = (at: string, threads: Record<string, unknown> = {}): NonNullable<ReturnType<typeof parseDailyQuizBoard>> =>
      parseDailyQuizBoard({ ok: true, now: Date.parse(`2026-12-${at}+08:00`), threads: { today: null, yesterday: null, pending: false, ...threads } })!;
    const reading = { pending: true, yesterdayPending: true };
    const shown = keepShownQuiz(null, board('14T23:50:00', { today, yesterday }));
    // 伺服器重啟、重算太久：同一天的題目和昨天的答案留著，照樣標「還在讀」（會補讀）
    const kept = keepShownQuiz(shown, board('14T23:59:59', reading));
    expect(kept.threads).toEqual({ today, yesterday, pending: true, yesterdayPending: true });
    // 過了午夜：昨天的題目不當成今天的
    expect(keepShownQuiz(kept, board('15T00:00:00', reading)).threads).toEqual({ today: null, yesterday: null, pending: true, yesterdayPending: true });
    // 讀完了就照伺服器的：換了題目、今天真的沒有題目
    expect(keepShownQuiz(shown, board('14T23:51:00', { today: { ...today, exerciseId: 'Y' } })).threads.today?.exerciseId).toBe('Y');
    expect(keepShownQuiz(shown, board('14T23:51:00')).threads).toEqual({ today: null, yesterday: null, pending: false });
    // 晚到的舊回應：不蓋掉比較新的
    expect(keepShownQuiz(shown, board('14T23:49:00', { today: { ...today, exerciseId: 'OLD' } }))).toBe(shown);
  });

  it('addMyAnswers: one slot per account and question; an old reply or a failed re-read never takes an answer back (#674)', () => {
    const entry = (exerciseId: string, seats: number[] | null) => ({ date: 'd', exerciseId, answer: seats && { seats, at: 1 } });
    const seen = (b: ReturnType<typeof addMyAnswers>, account: string, id: string): unknown => { const m = b[myAnswerKey(account, id)]; return m ? m.answer?.seats ?? 'open' : m; };
    let b = addMyAnswers({}, 'line:a', ['X', 'W'], { today: entry('X', null), yesterday: null });
    expect([seen(b, 'line:a', 'X'), seen(b, 'line:a', 'W')]).toEqual(['open', null]); // 回應裡沒有的：讀過了、沒有資料
    b = addMyAnswers(b, 'line:a', ['X', 'W'], { today: entry('X', [1, 2]), yesterday: { ...entry('W', [5]), real: [3] } }); // 剛送出＋讀到昨天的
    b = addMyAnswers(b, 'line:a', ['X', 'W'], { today: entry('X', null), yesterday: null }); // 送出之前就發出去的回應晚到
    b = addMyAnswers(b, 'line:a', ['X', 'W'], null); // 重讀失敗
    expect([seen(b, 'line:a', 'X'), seen(b, 'line:a', 'W')]).toEqual([[1, 2], [5]]);
    expect(b[myAnswerKey('line:a', 'W')]?.real).toEqual([3]);
    // 換帳號、換題目：那一格還沒讀 → undefined（讀取中），不會看到別人的、上一題的
    expect([seen(b, 'discord:b', 'X'), seen(b, 'line:a', 'NEXT')]).toEqual([undefined, undefined]);
    // 讀不到：記成 null，照樣可以作答
    expect(seen(addMyAnswers(b, 'discord:b', ['X', null], null), 'discord:b', 'X')).toBeNull();
    // 伺服器先換了題目、畫面還沒換：上一題答過的照舊
    b = addMyAnswers(b, 'line:a', ['X', 'W'], { today: entry('NEXT', null), yesterday: { ...entry('X', [1, 2]), real: [7] } });
    expect([seen(b, 'line:a', 'X'), seen(b, 'line:a', 'NEXT')]).toEqual([[1, 2], 'open']);
    // 換日前送出、換日後才收到的那一份沒有真人那一步：讀過的留著；反過來（只讀到真人那一步）答案也留著
    b = addMyAnswers(b, 'line:a', ['NEXT', 'X'], { today: entry('X', [1, 2]), yesterday: null });
    expect(b[myAnswerKey('line:a', 'X')]).toMatchObject({ answer: { seats: [1, 2] }, real: [7] });
    b = addMyAnswers(addMyAnswers({}, 'line:a', ['X'], { today: entry('X', [1, 2]), yesterday: null }), 'line:a', ['X'], { today: null, yesterday: { ...entry('X', null), real: [7] } });
    expect(b[myAnswerKey('line:a', 'X')]).toMatchObject({ answer: { seats: [1, 2] }, real: [7] });
  });

  it('the card re-reads in the background: what it shows is merged, not cleared first (#674)', () => {
    const c = readFileSync(resolve(__dirname, '../../../web/src/components/start/DailyQuizLive.tsx'), 'utf8');
    expect(c).toContain('setBoard((cur) => keepShownQuiz(cur, b))');
    expect(c).toContain('setBook((cur) => addMyAnswers(cur, account, [todayId, yesterdayId], read))');
    expect(c.match(/set(?:Board|Book)\(/g)).toHaveLength(2); // 沒有別的地方會清掉
    // 作答區 key 只能是題號：改成每次重讀都會變的值，背景重讀就會把打到一半的字清掉（#696）
    expect(c).toMatch(/<AnswerBox\s+key=\{today\.exerciseId\}\s/);
    expect(c.match(/<AnswerBox\b/g)).toHaveLength(1);
  });

  it('dailyQuizLinks: no record link once the cut record is drawn on the page; no link without an address (#572, #569)', () => {
    const site = { threads: 'https://www.threads.com/@x', ig: 'https://www.instagram.com/x/' };
    const q = { recordUrl: 'https://example.test/#records=1&upto=7', threadsUrl: 'https://www.threads.com/@x/post/1' };
    expect(dailyQuizLinks(q, true, site)).toEqual([{ key: 'threads', href: q.threadsUrl }, { key: 'ig', href: site.ig }]);
    // 沒有畫牌譜（舊伺服器、題庫讀不到那一局）：照舊給牌譜連結
    expect(dailyQuizLinks(q, false, site).map((l) => l.key)).toEqual(['record', 'threads', 'ig']);
    expect(dailyQuizLinks({ recordUrl: null, threadsUrl: null }, false, site)).toEqual([{ key: 'threads', href: site.threads }, { key: 'ig', href: site.ig }]);
    expect(dailyQuizLinks({ recordUrl: null, threadsUrl: null }, false, { threads: '', ig: '' })).toEqual([]);
  });
});
