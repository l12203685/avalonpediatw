/**
 * 留言板（站長 2026-12-08；services/messageBoard.ts）：提問＋回覆走原本的百科回報後端（DC 同步閒聊＋LINE），MESSAGE_BOARD 預設關。
 * DC 用 mock fetch；內容與名字都是編的。
 *   - 關著：不收提問、沒有 /reply、/api/reports 跟以前一樣（不列提問、沒有 replies、POST 回覆 404）。
 *   - 開著：提問與回覆要核可的人（群組擁有者或 ADMIN_DISCORD_IDS）按 ✅ 才上網站；舊的回報照列。
 *   - /reply 代號 內容：LINE 文字指令與 Discord 斜線指令的解析、寫回 DC（回覆那一串的原訊息）、LINE 只排佇列不 push。
 */
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportsRouter } from '../routes/reports';
import { feedbackRouter } from '../routes/feedback';
import { createReportBoardService, setReportBoardServiceForTests, type ReportBoardService } from '../services/reportBoard';
import {
  __resetSubmitLimitsForTests, formatReportMessage, messageBoardEnabled, replyHintLine, submitReport,
} from '../services/communityReports';
import { listCommunityItems, parseReportMessage } from '../services/communityReportsList';
import { applyStatus, formatStatusLine } from '../services/reportStatus';
import { formatReplyMessage, normalizeThreadCode, parseReplyMessage } from '../services/messageBoard';
import { submitBoardReply } from '../services/messageBoardReply';
import {
  answerCommunityTextCommand, BOARD_DISABLED_TEXT, isCommunityCommandText, kindOf, parseReplyText, parseReportText, reportKindChoices,
} from '../bots/reports/commands';
import { handleReplyCommand } from '../bots/reports/discordCommand';
import { buildSlashCommands } from '../bots/discord/client';
import { COMMANDS, REPLY_OPTIONS } from '../bots/discord/config';

const SYNC = '1132901301802504242';
const GUILD = '1132682489840812113';
const BOT = '800000000000000001';
const OWNER = '700000000000000001';
const ADMIN = '700000000000000002';
const HUMAN = '700000000000000009';
const sf = (ms: number): string => ((BigInt(ms) - 1420070400000n) << 22n).toString();
const T = Date.UTC(2026, 11, 8, 4);
const NOW = T + 3_600_000;
const Q1 = sf(T); // 提問，擁有者 ✅
const Q2 = sf(T + 60_000); // 提問，沒人核可
const Q3 = sf(T + 120_000); // 提問，只有路人 ✅
const Q4 = sf(T + 180_000); // 提問，每日例行作業標過狀態
const B1 = sf(T + 240_000); // 舊的錯誤回報（不用核可）
const A1 = sf(T + 300_000); // bot 貼的回覆（LINE 的 /reply），ADMIN ✅
const A2 = sf(T + 360_000); // DC 直接按回覆，擁有者 ✅
const A3 = sf(T + 420_000); // bot 貼的回覆，沒核可
const A4 = sf(T + 480_000); // bot 的其他回覆（不是留言板回覆），有 ✅ 也不列
const A5 = sf(T + 540_000); // 回覆沒核可的提問（核可了回覆，但那一串還沒公開）
const CODE = { q1: 'R0000000A', q2: 'R0000000B', q3: 'R0000000C', q4: 'R0000000D', b1: 'R0000000E' };
const ENV_ON = { DISCORD_BOT_TOKEN: 't', LOBBY_MIRROR_LINE_GROUP_ID: 'Cgroup', MESSAGE_BOARD: 'on' } as NodeJS.ProcessEnv;
const ENV_OFF = { DISCORD_BOT_TOKEN: 't', LOBBY_MIRROR_LINE_GROUP_ID: 'Cgroup' } as NodeJS.ProcessEnv;

const check = (n = 1): { reactions: unknown[] } => ({ reactions: [{ emoji: { name: '✅' }, count: n }] });
function bot(id: string, content: string, extra: Record<string, unknown> = {}) {
  return { id, author: { id: BOT, bot: true }, content, ...extra };
}
const question = (code: string, text: string): string => formatReportMessage(code, { kind: 'question', message: text, source: 'web', name: '測試甲', replyHint: true }, 'discord');

function channel() {
  return [
    bot(A5, formatReplyMessage({ code: CODE.q2, message: '這串還沒公開', source: 'discord' }, 'discord'), { message_reference: { message_id: Q2 }, ...check() }),
    bot(A4, `#${CODE.q1} 已處理，謝謝`, { message_reference: { message_id: Q1 }, ...check() }),
    bot(A3, formatReplyMessage({ code: CODE.q1, message: '還沒核可的回覆', source: 'web', name: '測試乙' }, 'discord'), { message_reference: { message_id: Q1 } }),
    { id: A2, author: { id: HUMAN }, content: '我會先看第一輪誰投贊成 <@123456789012345678>', message_reference: { message_id: Q1 }, ...check() },
    bot(A1, formatReplyMessage({ code: CODE.q1, message: '先聽 *隊長* 的理由', source: 'line' }, 'discord'), { message_reference: { message_id: Q1 }, ...check(2) }),
    bot(B1, formatReportMessage(CODE.b1, { kind: 'bug', message: '排行頁很慢', source: 'web', name: '測試丙' }, 'discord')),
    bot(Q4, `${question(CODE.q4, '湖中女神可以驗自己嗎')}\n${formatStatusLine({ status: '處理中', note: '', link: null })}`),
    bot(Q3, question(CODE.q3, '路人按勾勾的提問'), check()),
    bot(Q2, question(CODE.q2, '還沒核可的提問')),
    bot(Q1, question(CODE.q1, '第一輪被派上車要怎麼表態'), check()),
  ];
}

/** 假的 DC：頻道訊息、擁有者、每一則 ✅ 是誰按的；POST 的訊息記下來。 */
function fakeDiscord(list = channel(), reactors: Record<string, string[]> = { [Q1]: [OWNER], [Q3]: [HUMAN], [A1]: [HUMAN, ADMIN], [A2]: [OWNER], [A4]: [OWNER], [A5]: [OWNER] }) {
  const calls: string[] = [];
  const posts: Array<{ content: string; message_reference?: { message_id: string }; allowed_mentions?: unknown }> = [];
  const ok = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input).replace('https://discord.com/api/v10', '');
    calls.push(`${init?.method ?? 'GET'} ${path}`);
    if (init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)));
      return ok({ id: sf(NOW + posts.length) });
    }
    if (path === '/users/@me') return ok({ id: BOT });
    if (path === `/guilds/${GUILD}`) return ok({ owner_id: OWNER });
    if (path === `/channels/${SYNC}`) return ok({ guild_id: GUILD });
    const reaction = /^\/channels\/\d+\/messages\/(\d+)\/reactions\//.exec(path);
    if (reaction) return ok((reactors[reaction[1]] ?? []).map((id) => ({ id })));
    if (path.startsWith(`/channels/${SYNC}/messages?`)) return ok(path.includes('before=') ? [] : list);
    return new Response('{}', { status: 404 });
  });
  return { fetchImpl: f as unknown as typeof fetch, calls, posts };
}

function fakeMirror(queue = true) {
  const queued: string[] = [];
  return {
    queued,
    mirror: () => ({
      enqueueLineReplyText: (text: string): boolean => { if (queue) queued.push(text); return queue; },
      runOnDiscordSendChain: <X,>(post: () => Promise<X>): Promise<X> => post(),
    }),
  };
}

function boardService(dc = fakeDiscord(), on = true): ReportBoardService {
  return createReportBoardService({
    token: 't', channelId: SYNC, fetchImpl: dc.fetchImpl, now: () => NOW, log: () => {},
    board: on ? { guildId: GUILD, adminIds: [ADMIN] } : undefined,
  });
}

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/reports', reportsRouter);
  a.use('/api/feedback', feedbackRouter);
  return a;
}

beforeEach(() => __resetSubmitLimitsForTests());
afterEach(() => {
  setReportBoardServiceForTests(undefined);
  vi.unstubAllEnvs();
});

describe('開關 MESSAGE_BOARD（預設關）', () => {
  it('沒設＝關；on／1／true 才開', () => {
    expect(messageBoardEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(messageBoardEnabled({ MESSAGE_BOARD: 'off' } as NodeJS.ProcessEnv)).toBe(false);
    expect(messageBoardEnabled({ MESSAGE_BOARD: ' ON ' } as NodeJS.ProcessEnv)).toBe(true);
    expect(messageBoardEnabled({ MESSAGE_BOARD: '1' } as NodeJS.ProcessEnv)).toBe(true);
  });

  it('關著：/reply、/提問 不是指令，類型不認「提問」，Discord 不註冊 /reply，選單沒有提問', async () => {
    expect(parseReplyText(`/reply ${CODE.q1} 內容`)).toBeNull();
    expect(isCommunityCommandText(`/reply ${CODE.q1} 內容`)).toBe(false);
    expect(parseReportText('/提問 怎麼表態')).toBeNull();
    expect(kindOf('提問')).toBeNull();
    expect(parseReportText('/回報 提問 怎麼表態')).toEqual({ kind: 'bug', message: '提問 怎麼表態' });
    expect(await answerCommunityTextCommand(`/reply ${CODE.q1} 內容`, { platform: 'line', deps: { env: ENV_OFF } })).toBeNull();
    expect(reportKindChoices().map((c) => c.value)).toEqual(['bug', 'suggestion', 'content']);
    expect(buildSlashCommands().map((c) => (c.toJSON() as { name: string }).name)).not.toContain(COMMANDS.REPLY);
  });

  it('關著：網站不收提問、POST 回覆 404、清單不列提問也沒有 replies', async () => {
    const dc = fakeDiscord();
    setReportBoardServiceForTests(boardService(dc, false));
    const a = app();
    expect((await request(a).post('/api/feedback').send({ type: 'question', message: '怎麼表態' })).status).toBe(400);
    expect((await request(a).post(`/api/reports/${CODE.b1}/replies`).send({ message: '回覆' })).status).toBe(404);
    const res = await request(a).get('/api/reports');
    expect(res.body.board).toBe(false);
    expect(res.body.reports.map((r: { id: string }) => r.id)).toEqual([CODE.b1]);
    expect(res.body.reports[0]).not.toHaveProperty('replies');
    expect(dc.calls.some((c) => c.includes('/reactions/') || c.includes('/guilds/'))).toBe(false);
    expect(dc.posts).toEqual([]);
  });

  it('關著：回報訊息沒有回覆用法那一行（跟以前一樣）', async () => {
    const dc = fakeDiscord();
    const r = await submitReport({ kind: 'bug', message: '排行頁很慢', source: 'line' }, { env: ENV_OFF, fetchImpl: dc.fetchImpl, mirror: fakeMirror().mirror, now: () => NOW });
    expect(r.ok).toBe(true);
    expect(dc.posts[0].content).not.toContain('/reply');
  });
});

describe('訊息格式', () => {
  it('代號：大小寫、# 都可以；不是 R＋8 碼 → null', () => {
    expect(normalizeThreadCode(' #r1kz8q4m7 ')).toBe('R1KZ8Q4M7');
    expect(normalizeThreadCode('Ｒ1KZ8Q4M7')).toBe('R1KZ8Q4M7');
    for (const bad of ['', 'R123', 'C1KZ8Q4M7', 'R1KZ8Q4MI', 'R1KZ8Q4M77', '內容']) expect(normalizeThreadCode(bad)).toBeNull();
  });

  it('提問訊息帶代號與回覆用法；讀回內容時不含那一行，狀態行照樣能加', () => {
    const dc = formatReportMessage('R1KZ8Q4M7', { kind: 'question', message: '怎麼表態', source: 'line', replyHint: true }, 'discord');
    expect(dc).toBe(`【百科回報・提問】#R1KZ8Q4M7 怎麼表態\n（來自LINE）\n${replyHintLine('R1KZ8Q4M7')}`);
    expect(replyHintLine('R1KZ8Q4M7')).toBe('回覆這串：/reply R1KZ8Q4M7 內容');
    expect(parseReportMessage(dc)).toEqual({ id: 'R1KZ8Q4M7', kind: 'question', text: '怎麼表態', source: 'line' });
    const marked = applyStatus(dc, { status: '已修正', note: '已回答', link: null })!;
    expect(parseReportMessage(marked)).toMatchObject({ id: 'R1KZ8Q4M7', text: '怎麼表態' });
  });

  it('回覆訊息：DC 版跳脫 markdown；讀回來沒有暱稱', () => {
    const dc = formatReplyMessage({ code: 'R1KZ8Q4M7', message: ' 先聽 *隊長* 的理由\n（來自火星） ', source: 'web', name: '測試乙' }, 'discord');
    expect(dc.startsWith('【留言板回覆】#R1KZ8Q4M7 先聽 \\*隊長\\* 的理由')).toBe(true);
    expect(dc.endsWith('\n（來自網站・測試乙）')).toBe(true);
    expect(parseReplyMessage(dc)).toEqual({ code: 'R1KZ8Q4M7', text: '先聽 *隊長* 的理由\n（來自火星）', source: 'web' });
    expect(formatReplyMessage({ code: 'R1KZ8Q4M7', message: 'x'.repeat(5000), source: 'line' }, 'discord').length).toBeLessThanOrEqual(2000);
    expect(parseReplyMessage('【百科回報・提問】#R1KZ8Q4M7 x')).toBeNull();
  });
});

describe('GET /api/reports（留言板開著）', () => {
  it('提問要核可才列；回覆要核可才列；舊回報照列；沒有暱稱、帳號', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    const dc = fakeDiscord();
    setReportBoardServiceForTests(boardService(dc));
    const res = await request(app()).get('/api/reports');
    expect(res.status).toBe(200);
    expect(res.body.board).toBe(true);
    const reports = res.body.reports as Array<{ id: string; kind: string; kindLabel: string; text: string; replies: Array<{ text: string; source: string }> }>;
    // Q2（沒人按）、Q3（只有路人按）不列；Q4 有狀態行＝核可
    expect(reports.map((r) => r.id)).toEqual([CODE.b1, CODE.q4, CODE.q1]);
    const q1 = reports.find((r) => r.id === CODE.q1)!;
    expect(q1).toMatchObject({ kind: 'question', kindLabel: '提問', text: '第一輪被派上車要怎麼表態' });
    // 舊的在前；A3（沒核可）、A4（bot 的其他回覆）不列；DC 直接回覆的 @提及 換掉
    expect(q1.replies).toEqual([
      { createdAt: new Date(T + 300_000).toISOString(), source: 'line', text: '先聽 *隊長* 的理由' },
      { createdAt: new Date(T + 360_000).toISOString(), source: 'discord', text: '我會先看第一輪誰投贊成 @○○' },
    ]);
    expect(reports.find((r) => r.id === CODE.b1)!.replies).toEqual([]);
    const all = JSON.stringify(res.body);
    expect(all).not.toMatch(/測試[甲乙丙]|還沒核可|這串還沒公開|路人按勾勾|123456789012345678|7000000000000000|discord\.com\/channels|\/reply/);
  });

  it('回覆內容寫「已處理」不會把那一串標成已處理（看板與每日例行作業的清單都一樣）', async () => {
    const list = [
      bot(A1, formatReplyMessage({ code: CODE.b1, message: '這個已處理了嗎', source: 'line' }, 'discord'), { message_reference: { message_id: B1 } }),
      bot(B1, formatReportMessage(CODE.b1, { kind: 'bug', message: '排行頁很慢', source: 'web' }, 'discord')),
    ];
    for (const on of [true, false]) {
      const load = await boardService(fakeDiscord(list), on).listReports();
      expect(load.ok && load.reports.map((r) => r.status)).toEqual(['收到']);
    }
    const listing = await listCommunityItems({ token: 't', channelId: SYNC, fetchImpl: fakeDiscord(list).fetchImpl, now: () => NOW, log: () => {} });
    expect(listing.reports.map((r) => [r.id, r.processed])).toEqual([[CODE.b1, false]]);
  });

  it('✅ 數沒變就不重查是誰按的；擁有者只查一次', async () => {
    const dc = fakeDiscord();
    const svc = boardService(dc);
    await svc.listReports();
    svc.invalidate();
    await svc.listReports();
    expect(dc.calls.filter((c) => c.includes(`/messages/${Q1}/reactions/`)).length).toBe(1);
    expect(dc.calls.filter((c) => c.includes('/guilds/')).length).toBe(1);
  });

  it('擁有者讀不到、也沒有 ADMIN_DISCORD_IDS → 提問與回覆都不公開（不會變成沒人把關）', async () => {
    const dc = fakeDiscord();
    const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => (String(input).includes('/guilds/') ? new Response('{}', { status: 403 }) : dc.fetchImpl(input, init)));
    const svc = createReportBoardService({ token: 't', channelId: SYNC, fetchImpl: f as unknown as typeof fetch, now: () => NOW, log: () => {}, board: { guildId: GUILD, adminIds: [] } });
    const load = await svc.listReports();
    expect(load.ok && load.reports.map((r) => [r.id, r.replies])).toEqual([[CODE.b1, []], [CODE.q4, []]]);
  });

  it('findThread：公開的、待核可的、找不到的（找不到時一分鐘內只重掃一次）', async () => {
    const dc = fakeDiscord();
    const svc = boardService(dc);
    expect(await svc.findThread(CODE.q1)).toEqual({ ok: true, messageId: Q1, isPublic: true });
    expect(await svc.findThread(CODE.q2)).toEqual({ ok: true, messageId: Q2, isPublic: false });
    const scans = (): number => dc.calls.filter((c) => c.includes('/messages?limit=100') && !c.includes('before=')).length;
    const before = scans();
    expect(await svc.findThread('R9999999Z')).toEqual({ ok: false, error: 'not_found' });
    expect(await svc.findThread('R9999999Y')).toEqual({ ok: false, error: 'not_found' });
    expect(scans() - before).toBeLessThanOrEqual(1);
  });
});

describe('回覆寫回同一個後端', () => {
  it('LINE 文字指令 /reply 代號 內容 → DC 回覆那一串的原訊息、LINE 排佇列、不 @ 人', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    const dc = fakeDiscord();
    const m = fakeMirror();
    const push = vi.fn();
    const deps = { env: ENV_ON, fetchImpl: dc.fetchImpl, mirror: m.mirror, linePusher: () => ({ pushMessage: push }), now: () => NOW, board: boardService(dc) };
    expect(parseReplyText(`／回覆 #${CODE.q1.toLowerCase()}  先看票\n再看發言`)).toEqual({ code: `#${CODE.q1.toLowerCase()}`, message: '先看票\n再看發言' });
    expect(isCommunityCommandText(`/reply ${CODE.q1} 內容`)).toBe(true);
    const text = await answerCommunityTextCommand(`/reply ${CODE.q1.toLowerCase()} 先看 @everyone 第一輪的票`, { platform: 'line', userId: 'U1', deps });
    expect(text).toContain('已貼出回覆');
    expect(text).toContain(`#${CODE.q1}`);
    expect(dc.posts).toHaveLength(1);
    expect(dc.posts[0]).toMatchObject({
      content: `【留言板回覆】#${CODE.q1} 先看 @everyone 第一輪的票\n（來自LINE）`,
      message_reference: { message_id: Q1, fail_if_not_exists: false },
      allowed_mentions: { parse: [] },
    });
    expect(m.queued).toEqual([`【留言板回覆】#${CODE.q1} 先看 @everyone 第一輪的票\n（來自LINE）`]);
    expect(push).not.toHaveBeenCalled();
  });

  it('LINE 沒有 reply_token 佇列 → 不 push（不花額度），DC 照貼', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    const dc = fakeDiscord();
    const push = vi.fn();
    const r = await submitBoardReply(
      { code: CODE.q2, message: '還沒核可的提問也可以在群組裡回', source: 'discord' },
      { env: ENV_ON, fetchImpl: dc.fetchImpl, mirror: fakeMirror(false).mirror, linePusher: () => ({ pushMessage: push }), now: () => NOW, board: boardService(dc) },
    );
    expect(r).toEqual({ ok: true, code: CODE.q2 });
    expect(dc.posts[0].message_reference).toMatchObject({ message_id: Q2 });
    expect(push).not.toHaveBeenCalled();
  });

  it('提問也只排 LINE 佇列、不 push；其他回報照舊可以 push', async () => {
    const push = vi.fn(async () => ({}));
    const deps = { env: ENV_ON, fetchImpl: fakeDiscord().fetchImpl, mirror: fakeMirror(false).mirror, linePusher: () => ({ pushMessage: push }), now: () => NOW };
    const q = await submitReport({ kind: 'question', message: '怎麼表態', source: 'web' }, deps);
    expect(q.ok && q.line).toBe('skipped');
    const b = await submitReport({ kind: 'bug', message: '排行頁很慢', source: 'web' }, deps);
    expect(b.ok && b.line).toBe('pushed');
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('代號不對、不存在、沒寫內容 → 清楚的用法；都不貼文', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    const dc = fakeDiscord();
    const deps = { env: ENV_ON, fetchImpl: dc.fetchImpl, mirror: fakeMirror().mirror, now: () => NOW, board: boardService(dc) };
    for (const platform of ['line', 'discord'] as const) {
      const usage = await answerCommunityTextCommand('/reply', { platform, deps });
      expect(usage).toContain('用法：/reply 代號 內容');
      const bad = await answerCommunityTextCommand('/reply 第一輪 怎麼表態', { platform, deps });
      expect(bad).toContain('代號不對');
      expect(bad).toContain('用法：/reply 代號 內容');
      const missing = await answerCommunityTextCommand('/reply R9999999Z 內容', { platform, deps });
      expect(missing).toContain('找不到這個代號');
      expect(missing).toContain('用法：/reply 代號 內容');
      expect(await answerCommunityTextCommand(`/reply ${CODE.q1}`, { platform, deps })).toContain('用法：/reply 代號 內容');
    }
    expect(await answerCommunityTextCommand(`/reply ${CODE.q1} 內容`, { platform: 'line', redelivery: true, deps })).toContain('不會重複送出');
    expect(dc.posts).toEqual([]);
  });

  it('頻率限制、DC 貼不出去、沒設定', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    const dc = fakeDiscord();
    const deps = { env: ENV_ON, fetchImpl: dc.fetchImpl, mirror: fakeMirror().mirror, now: () => NOW, board: boardService(dc), userKey: 'line:U1' };
    for (let i = 0; i < 5; i += 1) expect((await submitBoardReply({ code: CODE.q1, message: `第 ${i} 則`, source: 'line' }, deps)).ok).toBe(true);
    expect(await submitBoardReply({ code: CODE.q1, message: 'x', source: 'line' }, deps)).toEqual({ ok: false, error: 'rate_limited' });
    expect(await submitBoardReply({ code: CODE.q1, message: 'x', source: 'line' }, { ...deps, userKey: 'line:U2', board: null })).toEqual({ ok: false, error: 'unavailable' });
    expect(await submitBoardReply({ code: CODE.q1, message: 'x', source: 'line' }, { ...deps, env: ENV_OFF })).toEqual({ ok: false, error: 'disabled' });
    const failing = vi.fn(async (input: string | URL | Request, init?: RequestInit) => (init?.method === 'POST' ? new Response('{}', { status: 403 }) : dc.fetchImpl(input, init)));
    expect(await submitBoardReply({ code: CODE.q1, message: 'x', source: 'line' }, { ...deps, userKey: 'line:U3', fetchImpl: failing as unknown as typeof fetch }))
      .toEqual({ ok: false, error: 'unavailable' });
  });

  it('LINE：/提問 內容、/回報 提問 內容 → 類型＝提問，訊息帶代號與回覆用法', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    expect(parseReportText('/提問 怎麼表態')).toEqual({ kind: 'question', message: '怎麼表態' });
    expect(parseReportText('/回報 提問 怎麼表態')).toEqual({ kind: 'question', message: '怎麼表態' });
    const dc = fakeDiscord();
    const m = fakeMirror();
    const text = await answerCommunityTextCommand('/提問 第一輪被派上車要怎麼表態', { platform: 'line', userId: 'U1', deps: { env: ENV_ON, fetchImpl: dc.fetchImpl, mirror: m.mirror, now: () => NOW, rand: () => 0 } as never });
    const code = /#(R[0-9A-Z]{8})/.exec(text ?? '')?.[1] ?? '';
    expect(code).not.toBe('');
    expect(text).toContain('/reply');
    expect(dc.posts[0].content).toBe(`【百科回報・提問】#${code} 第一輪被派上車要怎麼表態\n（來自LINE）\n回覆這串：/reply ${code} 內容`);
    expect(m.queued[0]).toContain(`回覆這串：/reply ${code} 內容`);
  });

  it('Discord 斜線指令 /reply：開著才註冊；handler 讀 代號／內容 → 寫回；回覆只有本人看得到', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    vi.stubEnv('DISCORD_BOT_TOKEN', 't');
    const defs = buildSlashCommands().map((c) => c.toJSON() as { name: string; options?: Array<{ name: string; required?: boolean }> });
    const reply = defs.find((d) => d.name === COMMANDS.REPLY)!;
    expect(reply.options?.map((o) => [o.name, o.required])).toEqual([[REPLY_OPTIONS.CODE, true], [REPLY_OPTIONS.CONTENT, true]]);
    expect(reportKindChoices().map((c) => c.value)).toContain('question');

    const dc = fakeDiscord();
    vi.stubGlobal('fetch', dc.fetchImpl);
    setReportBoardServiceForTests(boardService(dc));
    const edits: Array<{ content: string }> = [];
    const interaction = {
      user: { id: HUMAN },
      options: { getString: (name: string): string => (name === REPLY_OPTIONS.CODE ? `#${CODE.q1}` : '我會先看第一輪的票') },
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async (p: { content: string }) => { edits.push(p); }),
    };
    await handleReplyCommand(interaction as never);
    vi.unstubAllGlobals();
    expect(interaction.deferReply).toHaveBeenCalledWith(expect.objectContaining({ flags: expect.anything() }));
    expect(edits[0].content).toContain('已貼出回覆');
    expect(dc.posts[0]).toMatchObject({ content: `【留言板回覆】#${CODE.q1} 我會先看第一輪的票\n（來自DC）`, message_reference: { message_id: Q1 } });
  });

  it('Discord /reply：關著時回「還沒開放」，不貼文', async () => {
    const dc = fakeDiscord();
    vi.stubGlobal('fetch', dc.fetchImpl);
    const edits: Array<{ content: string }> = [];
    await handleReplyCommand({
      user: { id: HUMAN }, options: { getString: (): string => CODE.q1 },
      deferReply: async () => undefined, editReply: async (p: { content: string }) => { edits.push(p); },
    } as never);
    vi.unstubAllGlobals();
    expect(edits[0].content).toBe(BOARD_DISABLED_TEXT);
    expect(dc.posts).toEqual([]);
  });
});

describe('網站 API（留言板開著）', () => {
  it('POST /api/reports/:code/replies：公開的那一串可以回；待核可的提問、亂打的代號不行', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    vi.stubEnv('DISCORD_BOT_TOKEN', 't');
    const dc = fakeDiscord();
    vi.stubGlobal('fetch', dc.fetchImpl);
    setReportBoardServiceForTests(boardService(dc));
    const a = app();
    const ok = await request(a).post(`/api/reports/${CODE.q1}/replies`).send({ message: '先聽隊長的理由', name: '測試丁' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true, code: CODE.q1 });
    expect(dc.posts[0]).toMatchObject({ content: `【留言板回覆】#${CODE.q1} 先聽隊長的理由\n（來自網站・測試丁）`, message_reference: { message_id: Q1 } });
    expect((await request(a).post(`/api/reports/${CODE.q2}/replies`).send({ message: 'x' })).status).toBe(404);
    expect((await request(a).post('/api/reports/R9999999Z/replies').send({ message: 'x' })).status).toBe(404);
    expect((await request(a).post('/api/reports/abc/replies').send({ message: 'x' })).status).toBe(400);
    expect(await submitBoardReply({ code: CODE.q1, message: '   ', source: 'web' }, { env: ENV_ON, board: boardService(dc) })).toEqual({ ok: false, error: 'empty' });
    vi.unstubAllGlobals();
    expect(dc.posts).toHaveLength(1);
  });
});
