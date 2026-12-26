/**
 * 留言板（站長 2026-12-08；services/messageBoard.ts）：提問＋回覆走原本的百科回報後端（DC 同步閒聊＋LINE），MESSAGE_BOARD 預設關。
 * DC 用 mock fetch；內容與名字都是編的。
 *   - 關著：不收提問、沒有 /reply、/api/reports 跟以前一樣（不列提問、沒有 replies、POST 回覆 404）。
 *   - 開著：不用審核，送出就列；提問與回覆具名（LINE／DC 顯示名稱、網站登入的名字，對玩家名單），舊的回報不具名。
 *   - 網站要登入才能留言（訪客不算）：沒登入 401；關著時照舊不用登入。
 *   - /reply 代號 內容：LINE 文字指令與 Discord 斜線指令的解析、寫回 DC（回覆那一串的原訊息）、LINE 只排佇列不 push。
 *   - 下架：DC 那一則刪掉，或整串標「隱藏」。
 */
// routes/feedback.ts 在載入時讀 JWT_SECRET：先給一個測試用的
vi.hoisted(() => { process.env.JWT_SECRET ||= 'message-board-test-secret'; });

import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sign } from 'jsonwebtoken';
import { reportsRouter } from '../routes/reports';
import { boardAuthor, feedbackRouter } from '../routes/feedback';
import { createReportBoardService, setReportBoardServiceForTests, type ReportBoardService } from '../services/reportBoard';
import {
  __resetSubmitLimitsForTests, formatReportMessage, messageBoardEnabled, replyHintLine, submitReport,
} from '../services/communityReports';
import { listCommunityItems, parseReportMessage } from '../services/communityReportsList';
import { applyStatus, formatStatusLine } from '../services/reportStatus';
import {
  cleanBoardName, formatReplyMessage, normalizeThreadCode, parseFromLine, parseReplyMessage, resolveBoardName,
} from '../services/messageBoard';
import { submitBoardReply } from '../services/messageBoardReply';
import {
  answerCommunityTextCommand, BOARD_DISABLED_TEXT, isCommunityCommandText, kindOf, parseReplyText, parseReportText, reportKindChoices,
} from '../bots/reports/commands';
import { handleReplyCommand, handleReportCommand } from '../bots/reports/discordCommand';
import { buildSlashCommands } from '../bots/discord/client';
import { COMMANDS, REPLY_OPTIONS, REPORT_OPTIONS } from '../bots/discord/config';

const SYNC = '1132901301802504242';
const GUILD = '1132682489840812113';
const BOT = '800000000000000001';
const HUMAN = '700000000000000009';
const sf = (ms: number): string => ((BigInt(ms) - 1420070400000n) << 22n).toString();
const T = Date.UTC(2026, 11, 8, 4);
const NOW = T + 3_600_000;
const Q1 = sf(T); // 提問（LINE，對到玩家）
const Q2 = sf(T + 60_000); // 提問（網站，登入的）
const Q4 = sf(T + 180_000); // 提問，整串標了「隱藏」
const B1 = sf(T + 240_000); // 留言板開以前的舊錯誤回報（有自己填的暱稱：不公開、不回溯）
const B2 = sf(T + 200_000); // 留言板開著時送的功能建議（登入的名字：具名）
const B3 = sf(T + 210_000); // 留言板開著時 LINE 送的錯誤回報（具名）
const A1 = sf(T + 300_000); // bot 貼的回覆（LINE 的 /reply）
const A2 = sf(T + 360_000); // 有人在 DC 直接按回覆打字：不算
const A3 = sf(T + 420_000); // bot 貼的回覆（網站，登入的）
const A4 = sf(T + 480_000); // bot 的其他回覆（不是留言板回覆）
const A5 = sf(T + 540_000); // 回覆舊的錯誤回報（DC 的 /reply）
const CODE = { q1: 'R0000000A', q2: 'R0000000B', q4: 'R0000000D', b1: 'R0000000E', b2: 'R0000000F', b3: 'R0000000G' };
const ENV_ON = { DISCORD_BOT_TOKEN: 't', LOBBY_MIRROR_LINE_GROUP_ID: 'Cgroup', MESSAGE_BOARD: 'on' } as NodeJS.ProcessEnv;
const ENV_OFF = { DISCORD_BOT_TOKEN: 't', LOBBY_MIRROR_LINE_GROUP_ID: 'Cgroup', MESSAGE_BOARD: 'off' } as NodeJS.ProcessEnv;
/** 假的玩家名單（場數多的在前）與 player_aliases（舊名 → 正式名字）。 */
const NAMES = { playerNames: async () => ['星野路', 'Kip Lune', '測試玩家'], aliases: async () => ({ 小路: '星野路' }) };

function bot(id: string, content: string, extra: Record<string, unknown> = {}) {
  return { id, author: { id: BOT, bot: true }, content, ...extra };
}
const question = (code: string, text: string, name: string, source: 'web' | 'line' = 'line'): string =>
  formatReportMessage(code, { kind: 'question', message: text, source, name, page: source === 'web' ? '/#reports' : undefined, replyHint: true }, 'discord');
const jwt = (payload: Record<string, unknown>): string => `Bearer ${sign(payload, process.env.JWT_SECRET as string)}`;
const LOGIN = (): string => jwt({ sub: 'u1', displayName: '登入名稱', provider: 'github' });
const GUEST = (): string => jwt({ sub: 'g1', displayName: '訪客123', provider: 'guest' });

function channel() {
  return [
    bot(A5, formatReplyMessage({ code: CODE.b1, message: '我這邊也很慢', source: 'discord', name: 'Kip Lune' }, 'discord'), { message_reference: { message_id: B1 } }),
    bot(A4, `#${CODE.q1} 已處理，謝謝`, { message_reference: { message_id: Q1 } }),
    bot(A3, formatReplyMessage({ code: CODE.q1, message: '看發言順序 <@123456789012345678>', source: 'web', name: '星野路' }, 'discord'), { message_reference: { message_id: Q1 } }),
    { id: A2, author: { id: HUMAN, username: 'someaccount', global_name: '路過的人' }, content: '我只是在 DC 隨口回一句', message_reference: { message_id: Q1 } },
    bot(A1, formatReplyMessage({ code: CODE.q1, message: '先聽 *隊長* 的理由', source: 'line', name: '測試玩家' }, 'discord'), { message_reference: { message_id: Q1 } }),
    bot(B1, formatReportMessage(CODE.b1, { kind: 'bug', message: '排行頁很慢', source: 'web', name: '測試丙' }, 'discord')),
    bot(B3, formatReportMessage(CODE.b3, { kind: 'bug', message: '房間進不去', source: 'line', name: '測試玩家', replyHint: true }, 'discord')),
    bot(B2, formatReportMessage(CODE.b2, { kind: 'suggestion', message: '想要夜間模式', source: 'web', name: '@octo-user', page: '/#reports', replyHint: true }, 'discord')),
    bot(Q4, `${question(CODE.q4, '這題被下架了', '測試丁')}\n${formatStatusLine({ status: '隱藏', note: '', link: null })}`),
    bot(Q2, question(CODE.q2, '湖中女神可以驗自己嗎', 'Kip Lune', 'web')),
    bot(Q1, question(CODE.q1, '第一輪被派上車要怎麼表態', '星野路')),
  ];
}

/** 假的 DC：頻道訊息；POST 的訊息記下來。 */
function fakeDiscord(list = channel()) {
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
    if (path === `/guilds/${GUILD}`) return ok({ owner_id: HUMAN });
    if (path === `/channels/${SYNC}`) return ok({ guild_id: GUILD });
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
  return createReportBoardService({ token: 't', channelId: SYNC, fetchImpl: dc.fetchImpl, now: () => NOW, log: () => {}, board: on });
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
  vi.unstubAllGlobals();
});

describe('開關 MESSAGE_BOARD（預設開，off 才關）', () => {
  it('沒設＝開；off／0／false／no 才關', () => {
    expect(messageBoardEnabled({} as NodeJS.ProcessEnv)).toBe(true);
    expect(messageBoardEnabled({ MESSAGE_BOARD: 'off' } as NodeJS.ProcessEnv)).toBe(false);
    expect(messageBoardEnabled({ MESSAGE_BOARD: ' 0 ' } as NodeJS.ProcessEnv)).toBe(false);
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

  it('關著：網站不收提問（登入了也一樣）、POST 回覆 404、清單不列提問、沒有 replies 也沒有名字', async () => {
    const dc = fakeDiscord();
    setReportBoardServiceForTests(boardService(dc, false));
    const a = app();
    expect((await request(a).get('/api/reports/board')).body).toEqual({ board: false });
    expect((await request(a).post('/api/feedback').set('Authorization', LOGIN()).send({ type: 'question', message: '怎麼表態' })).status).toBe(400);
    expect((await request(a).post(`/api/reports/${CODE.b1}/replies`).set('Authorization', LOGIN()).send({ message: '回覆' })).status).toBe(404);
    const res = await request(a).get('/api/reports');
    expect(res.body.board).toBe(false);
    expect(res.body.reports.map((r: { id: string }) => r.id)).toEqual([CODE.b1, CODE.b3, CODE.b2]);
    for (const r of res.body.reports) expect(r).not.toHaveProperty('name'); // 關著：留言板開著時送的也不給名字
    expect(res.body.reports[0]).not.toHaveProperty('replies');
    expect(res.body.reports[0]).not.toHaveProperty('name');
    expect(JSON.stringify(res.body)).not.toMatch(/星野路|Kip Lune|測試[玩丙丁]|octo-user/);
    expect(dc.posts).toEqual([]);
  });

  it('關著：回報訊息沒有回覆用法那一行（跟以前一樣）', async () => {
    const dc = fakeDiscord();
    const r = await submitReport({ kind: 'bug', message: '排行頁很慢', source: 'line' }, { env: ENV_OFF, fetchImpl: dc.fetchImpl, mirror: fakeMirror().mirror, now: () => NOW });
    expect(r.ok).toBe(true);
    expect(dc.posts[0].content).not.toContain('/reply');
  });
});

describe('訊息格式與名字', () => {
  it('代號：大小寫、# 都可以；不是 R＋8 碼 → null', () => {
    expect(normalizeThreadCode(' #r1kz8q4m7 ')).toBe('R1KZ8Q4M7');
    expect(normalizeThreadCode('Ｒ1KZ8Q4M7')).toBe('R1KZ8Q4M7');
    for (const bad of ['', 'R123', 'C1KZ8Q4M7', 'R1KZ8Q4MI', 'R1KZ8Q4M77', '內容']) expect(normalizeThreadCode(bad)).toBeNull();
  });

  it('提問訊息帶代號、名字與回覆用法；讀回內容時不含那幾行，狀態行照樣能加', () => {
    const dc = formatReportMessage('R1KZ8Q4M7', { kind: 'question', message: '怎麼表態', source: 'line', name: '星野路', replyHint: true }, 'discord');
    expect(dc).toBe(`【百科回報・提問】#R1KZ8Q4M7 怎麼表態\n（來自LINE・星野路）\n${replyHintLine('R1KZ8Q4M7')}`);
    expect(replyHintLine('R1KZ8Q4M7')).toBe('回覆這串：/reply R1KZ8Q4M7 內容');
    expect(parseReportMessage(dc)).toEqual({ id: 'R1KZ8Q4M7', kind: 'question', text: '怎麼表態', source: 'line' });
    const marked = applyStatus(dc, { status: '已修正', note: '已回答', link: null })!;
    expect(parseReportMessage(marked)).toMatchObject({ id: 'R1KZ8Q4M7', text: '怎麼表態' });
  });

  it('回覆訊息：DC 版跳脫 markdown；讀回來有名字', () => {
    const dc = formatReplyMessage({ code: 'R1KZ8Q4M7', message: ' 先聽 *隊長* 的理由\n（來自火星） ', source: 'web', name: 'a_b・c' }, 'discord');
    expect(dc.startsWith('【留言板回覆】#R1KZ8Q4M7 先聽 \\*隊長\\* 的理由')).toBe(true);
    expect(dc.endsWith('\n（來自網站・a\\_b·c）')).toBe(true);
    expect(parseReplyMessage(dc)).toEqual({ code: 'R1KZ8Q4M7', text: '先聽 *隊長* 的理由\n（來自火星）', source: 'web', name: 'a_b·c' });
    const line = formatReplyMessage({ code: 'R1KZ8Q4M7', message: 'x', source: 'line', name: '' }, 'line');
    expect(line).toBe('【留言板回覆】#R1KZ8Q4M7 x\n（來自LINE・LINE 成員）');
    expect(parseReplyMessage(line)).toMatchObject({ name: 'LINE 成員' });
    expect(formatReplyMessage({ code: 'R1KZ8Q4M7', message: 'x'.repeat(5000), source: 'line', name: '甲' }, 'discord').length).toBeLessThanOrEqual(2000);
    expect(parseReplyMessage('【百科回報・提問】#R1KZ8Q4M7 x')).toBeNull();
  });

  it('名字：去控制字元、長度上限；「（來自…）」那行讀得回來', () => {
    expect(cleanBoardName('  星野\n路\u0007 ')).toBe('星野 路');
    expect([...cleanBoardName('字'.repeat(80))]).toHaveLength(32);
    expect(cleanBoardName(123)).toBe('');
    expect(parseFromLine('（來自網站・測試甲・頁面 <https://avalon-game-platform.web.app/#reports>）')).toBe('測試甲');
    expect(parseFromLine('（來自DC・Kip Lune）')).toBe('Kip Lune');
    expect(parseFromLine('（來自LINE）')).toBeNull();
    expect(parseFromLine('（來自網站・頁面 <https://avalon-game-platform.web.app/#reports>）')).toBeNull();
  });

  it('名字對照：跟 /戰績 同一套（玩家名單＋player_aliases）— 對得到用正式寫法，對不到用原來的', async () => {
    expect(await resolveBoardName('kip  lune', NAMES)).toBe('Kip Lune'); // 只差大小寫、空白
    expect(await resolveBoardName('ＫＩＰ ＬＵＮＥ', NAMES)).toBe('Kip Lune'); // 全形
    expect(await resolveBoardName('小路', NAMES)).toBe('星野路'); // player_aliases 的舊名
    expect(await resolveBoardName('星野', NAMES)).toBe('星野'); // 只有一部分：不算同一個人
    expect(await resolveBoardName('路人甲', NAMES)).toBe('路人甲');
    expect(await resolveBoardName('  ', NAMES)).toBe('');
    // 名單讀不到：用原來的名字
    expect(await resolveBoardName('小路', { playerNames: async () => { throw new Error('x'); }, aliases: async () => ({}) })).toBe('小路');
  });
});

describe('GET /api/reports（留言板開著）：不用審核、具名', () => {
  it('提問、回報問題、功能建議送出就列、都帶名字；回覆帶名字；留言板開以前的舊回報不回溯；DC 直接回覆的不算', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    const dc = fakeDiscord();
    setReportBoardServiceForTests(boardService(dc));
    const res = await request(app()).get('/api/reports');
    expect(res.status).toBe(200);
    expect(res.body.board).toBe(true);
    const reports = res.body.reports as Array<Record<string, unknown> & { id: string; replies: unknown[] }>;
    expect(reports.map((r) => r.id)).toEqual([CODE.b1, CODE.b3, CODE.b2, CODE.q2, CODE.q1]); // Q4 標了隱藏
    // 三類統一具名（站長 2026-12-08）：留言板開著時送的回報問題、功能建議也帶名字
    expect(reports.find((r) => r.id === CODE.b2)).toMatchObject({ kind: 'suggestion', text: '想要夜間模式', name: '@octo-user' });
    expect(reports.find((r) => r.id === CODE.b3)).toMatchObject({ kind: 'bug', text: '房間進不去', name: '測試玩家' });
    const q1 = reports.find((r) => r.id === CODE.q1)!;
    expect(q1).toMatchObject({ kind: 'question', kindLabel: '提問', text: '第一輪被派上車要怎麼表態', name: '星野路' });
    expect(reports.find((r) => r.id === CODE.q2)).toMatchObject({ name: 'Kip Lune', page: '/#reports', replies: [] });
    expect((await request(app()).get('/api/reports/board')).body).toEqual({ board: true });
    // 舊的在前；A2（DC 直接回覆）、A4（bot 的其他回覆）不列；內容的 @提及 換掉
    expect(q1.replies).toEqual([
      { createdAt: new Date(T + 300_000).toISOString(), source: 'line', text: '先聽 *隊長* 的理由', name: '測試玩家' },
      { createdAt: new Date(T + 420_000).toISOString(), source: 'web', text: '看發言順序 @○○', name: '星野路' },
    ]);
    // 留言板開以前的舊回報：不回溯（沒有 name 欄位、自己填的暱稱不公開），底下的回覆具名
    const b1 = reports.find((r) => r.id === CODE.b1)!;
    expect(b1).not.toHaveProperty('name');
    expect(b1.replies).toEqual([{ createdAt: new Date(T + 540_000).toISOString(), source: 'discord', text: '我這邊也很慢', name: 'Kip Lune' }]);
    const all = JSON.stringify(res.body);
    expect(all).not.toContain('guest');
    expect(all).not.toMatch(/測試丙|測試丁|下架|隨口回一句|路過的人|someaccount|123456789012345678|7000000000000000|discord\.com\/channels|\/reply/);
    // 不查誰按了什麼反應（沒有審核）
    expect(dc.calls.some((c) => c.includes('/reactions/') || c.includes('/guilds/'))).toBe(false);
  });

  it('下架：DC 那一則刪掉 → 下一次讀就沒有；整串標「隱藏」→ 整串（含回覆）不列、也不能回', async () => {
    const list = channel();
    const dc = fakeDiscord(list);
    const svc = boardService(dc);
    const before = await svc.listReports();
    expect(before.ok && before.reports.find((r) => r.id === CODE.q1)!.replies).toHaveLength(2);
    list.splice(list.findIndex((m) => m.id === A3), 1); // 站長在 DC 刪掉那則回覆
    const q2 = list.find((m) => m.id === Q2)!;
    q2.content = `${q2.content}\n${formatStatusLine({ status: '隱藏', note: '', link: null })}`; // listCommunityReports --status 隱藏
    svc.invalidate();
    const after = await svc.listReports();
    expect(after.ok && after.reports.map((r) => r.id)).toEqual([CODE.b1, CODE.b3, CODE.b2, CODE.q1]);
    expect(after.ok && after.reports.find((r) => r.id === CODE.q1)!.replies!.map((r) => r.name)).toEqual(['測試玩家']);
    expect(await svc.findThread(CODE.q2)).toEqual({ ok: false, error: 'not_found' });
  });

  it('回覆內容寫「已處理」不會把那一串標成已處理（看板與每日例行作業的清單都一樣）', async () => {
    const list = [
      bot(A1, formatReplyMessage({ code: CODE.b1, message: '這個已處理了嗎', source: 'line', name: '測試玩家' }, 'discord'), { message_reference: { message_id: B1 } }),
      bot(B1, formatReportMessage(CODE.b1, { kind: 'bug', message: '排行頁很慢', source: 'web' }, 'discord')),
    ];
    for (const on of [true, false]) {
      const load = await boardService(fakeDiscord(list), on).listReports();
      expect(load.ok && load.reports.map((r) => r.status)).toEqual(['收到']);
    }
    const listing = await listCommunityItems({ token: 't', channelId: SYNC, fetchImpl: fakeDiscord(list).fetchImpl, now: () => NOW, log: () => {} });
    expect(listing.reports.map((r) => [r.id, r.processed])).toEqual([[CODE.b1, false]]);
  });

  it('findThread：找得到的、找不到的（找不到時一分鐘內只重掃一次）', async () => {
    const dc = fakeDiscord();
    const svc = boardService(dc);
    expect(await svc.findThread(CODE.q1)).toEqual({ ok: true, messageId: Q1 });
    expect(await svc.findThread(CODE.b1)).toEqual({ ok: true, messageId: B1 });
    const scans = (): number => dc.calls.filter((c) => c.includes('/messages?limit=100') && !c.includes('before=')).length;
    const before = scans();
    expect(await svc.findThread('R9999999Z')).toEqual({ ok: false, error: 'not_found' });
    expect(await svc.findThread('R9999999Y')).toEqual({ ok: false, error: 'not_found' });
    expect(scans() - before).toBeLessThanOrEqual(1);
  });
});

describe('回覆寫回同一個後端（LINE／DC 具名）', () => {
  it('LINE 文字指令 /reply 代號 內容 → 具名（群組顯示名稱對到玩家＝正式寫法）、DC 回覆原訊息、LINE 排佇列、不 @ 人', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    const dc = fakeDiscord();
    const m = fakeMirror();
    const push = vi.fn();
    const deps = { env: ENV_ON, fetchImpl: dc.fetchImpl, mirror: m.mirror, linePusher: () => ({ pushMessage: push }), now: () => NOW, board: boardService(dc), ...NAMES };
    expect(parseReplyText(`／回覆 #${CODE.q1.toLowerCase()}  先看票\n再看發言`)).toEqual({ code: `#${CODE.q1.toLowerCase()}`, message: '先看票\n再看發言' });
    expect(isCommunityCommandText(`/reply ${CODE.q1} 內容`)).toBe(true);
    const text = await answerCommunityTextCommand(`/reply ${CODE.q1.toLowerCase()} 先看 @everyone 第一輪的票`, { platform: 'line', userId: 'U1', deps, submitterName: async () => '小路' });
    expect(text).toContain('已貼出回覆');
    expect(text).toContain(`#${CODE.q1}`);
    expect(dc.posts).toHaveLength(1);
    expect(dc.posts[0]).toMatchObject({
      content: `【留言板回覆】#${CODE.q1} 先看 @everyone 第一輪的票\n（來自LINE・星野路）`,
      message_reference: { message_id: Q1, fail_if_not_exists: false },
      allowed_mentions: { parse: [] },
    });
    expect(m.queued).toEqual([`【留言板回覆】#${CODE.q1} 先看 @everyone 第一輪的票\n（來自LINE・星野路）`]);
    expect(push).not.toHaveBeenCalled();
    // 對不到玩家：用 LINE 的顯示名稱；讀不到顯示名稱：「LINE 成員」
    await answerCommunityTextCommand(`/reply ${CODE.q1} 第二則`, { platform: 'line', userId: 'U2', deps, submitterName: async () => '路人甲' });
    await answerCommunityTextCommand(`/reply ${CODE.q1} 第三則`, { platform: 'line', userId: 'U3', deps, submitterName: async () => { throw new Error('x'); } });
    await answerCommunityTextCommand(`/reply ${CODE.q1} 第四則`, { platform: 'line', userId: 'U4', deps });
    expect(dc.posts.slice(1).map((p) => p.content.split('\n').pop())).toEqual(['（來自LINE・路人甲）', '（來自LINE・LINE 成員）', '（來自LINE・LINE 成員）']);
  });

  it('LINE 沒有 reply_token 佇列 → 不 push（不花額度），DC 照貼', async () => {
    const dc = fakeDiscord();
    const push = vi.fn();
    const r = await submitBoardReply(
      { code: CODE.q2, message: '可以', source: 'discord', name: 'Kip Lune' },
      { env: ENV_ON, fetchImpl: dc.fetchImpl, mirror: fakeMirror(false).mirror, linePusher: () => ({ pushMessage: push }), now: () => NOW, board: boardService(dc) },
    );
    expect(r).toEqual({ ok: true, code: CODE.q2 });
    expect(dc.posts[0].message_reference).toMatchObject({ message_id: Q2 });
    expect(push).not.toHaveBeenCalled();
  });

  it('提問也只排 LINE 佇列、不 push；其他回報照舊可以 push', async () => {
    const push = vi.fn(async () => ({}));
    const deps = { env: ENV_ON, fetchImpl: fakeDiscord().fetchImpl, mirror: fakeMirror(false).mirror, linePusher: () => ({ pushMessage: push }), now: () => NOW };
    const q = await submitReport({ kind: 'question', message: '怎麼表態', source: 'web', name: '測試甲' }, deps);
    expect(q.ok && q.line).toBe('skipped');
    const b = await submitReport({ kind: 'bug', message: '排行頁很慢', source: 'web' }, deps);
    expect(b.ok && b.line).toBe('pushed');
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('代號不對、不存在、沒寫內容 → 清楚的用法；都不貼文、也不去讀名字', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    const dc = fakeDiscord();
    const deps = { env: ENV_ON, fetchImpl: dc.fetchImpl, mirror: fakeMirror().mirror, now: () => NOW, board: boardService(dc), ...NAMES };
    for (const platform of ['line', 'discord'] as const) {
      const usage = await answerCommunityTextCommand('/reply', { platform, deps });
      expect(usage).toContain('用法：/reply 代號 內容');
      const bad = await answerCommunityTextCommand('/reply 第一輪 怎麼表態', { platform, deps });
      expect(bad).toContain('代號不對');
      expect(bad).toContain('用法：/reply 代號 內容');
      const missing = await answerCommunityTextCommand('/reply R9999999Z 內容', { platform, deps, submitterName: () => '測試玩家' });
      expect(missing).toContain('找不到這個代號');
      expect(missing).toContain('用法：/reply 代號 內容');
      const name = vi.fn(() => '測試玩家');
      expect(await answerCommunityTextCommand(`/reply ${CODE.q1}`, { platform, deps, submitterName: name })).toContain('用法：/reply 代號 內容');
      expect(name).not.toHaveBeenCalled();
    }
    expect(await answerCommunityTextCommand(`/reply ${CODE.q1} 內容`, { platform: 'line', redelivery: true, deps })).toContain('不會重複送出');
    expect(dc.posts).toEqual([]);
  });

  it('頻率限制、沒有名字、DC 貼不出去、沒設定', async () => {
    const dc = fakeDiscord();
    const deps = { env: ENV_ON, fetchImpl: dc.fetchImpl, mirror: fakeMirror().mirror, now: () => NOW, board: boardService(dc), userKey: 'line:U1' };
    const reply = { code: CODE.q1, message: 'x', source: 'line' as const, name: '測試玩家' };
    for (let i = 0; i < 5; i += 1) expect((await submitBoardReply({ ...reply, message: `第 ${i} 則` }, deps)).ok).toBe(true);
    expect(await submitBoardReply(reply, deps)).toEqual({ ok: false, error: 'rate_limited' });
    expect(await submitBoardReply({ ...reply, name: ' \n ' }, { ...deps, userKey: 'line:U9' })).toEqual({ ok: false, error: 'name_required' });
    expect(await submitBoardReply({ ...reply, message: '   ' }, { ...deps, userKey: 'line:U9' })).toEqual({ ok: false, error: 'empty' });
    expect(await submitBoardReply(reply, { ...deps, userKey: 'line:U2', board: null })).toEqual({ ok: false, error: 'unavailable' });
    expect(await submitBoardReply(reply, { ...deps, env: ENV_OFF })).toEqual({ ok: false, error: 'disabled' });
    const failing = vi.fn(async (input: string | URL | Request, init?: RequestInit) => (init?.method === 'POST' ? new Response('{}', { status: 403 }) : dc.fetchImpl(input, init)));
    expect(await submitBoardReply(reply, { ...deps, userKey: 'line:U3', fetchImpl: failing as unknown as typeof fetch })).toEqual({ ok: false, error: 'unavailable' });
  });

  it('LINE：/提問 內容、/回報 提問 內容 → 類型＝提問，訊息帶名字、代號與回覆用法；/回報 錯誤 也帶名字（三類統一具名）', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    expect(parseReportText('/提問 怎麼表態')).toEqual({ kind: 'question', message: '怎麼表態' });
    expect(parseReportText('/回報 提問 怎麼表態')).toEqual({ kind: 'question', message: '怎麼表態' });
    const dc = fakeDiscord();
    const m = fakeMirror();
    const ctx = { platform: 'line' as const, userId: 'U1', deps: { env: ENV_ON, fetchImpl: dc.fetchImpl, mirror: m.mirror, now: () => NOW, rand: () => 0, ...NAMES } as never, submitterName: async () => 'kip lune' };
    const text = await answerCommunityTextCommand('/提問 第一輪被派上車要怎麼表態', ctx);
    const code = /#(R[0-9A-Z]{8})/.exec(text ?? '')?.[1] ?? '';
    expect(code).not.toBe('');
    expect(text).toContain('/reply');
    expect(dc.posts[0].content).toBe(`【百科回報・提問】#${code} 第一輪被派上車要怎麼表態\n（來自LINE・Kip Lune）\n回覆這串：/reply ${code} 內容`);
    expect(m.queued[0]).toContain(`回覆這串：/reply ${code} 內容`);
    const got = await answerCommunityTextCommand('/回報 錯誤 排行頁很慢', ctx);
    expect(got).toContain('顯示你的名字');
    expect(dc.posts[1].content).toContain('排行頁很慢\n（來自LINE・Kip Lune）\n回覆這串：');
    // 留言板關著：照舊不帶名字、不去讀名字
    const read = vi.fn(async () => 'kip lune');
    const off = await answerCommunityTextCommand('/回報 錯誤 排行頁很慢', { ...ctx, deps: { ...(ctx.deps as object), env: ENV_OFF } as never, submitterName: read });
    expect(off).not.toContain('顯示你的名字');
    expect(dc.posts[2].content).toContain('排行頁很慢\n（來自LINE）');
    expect(read).not.toHaveBeenCalled();
  });

  it('Discord 斜線指令 /reply：開著才註冊；handler 讀 代號／內容 → 具名（伺服器顯示名稱）寫回；回覆只有本人看得到', async () => {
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
      user: { id: HUMAN, username: 'someaccount', globalName: '全域名稱' },
      member: { displayName: '伺服器暱稱' },
      options: { getString: (name: string): string => (name === REPLY_OPTIONS.CODE ? `#${CODE.q1}` : '我會先看第一輪的票') },
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async (p: { content: string }) => { edits.push(p); }),
    };
    await handleReplyCommand(interaction as never);
    expect(interaction.deferReply).toHaveBeenCalledWith(expect.objectContaining({ flags: expect.anything() }));
    expect(edits[0].content).toContain('已貼出回覆');
    // 這個測試沒有玩家名單（戰績快取讀不到）→ 對不到，用伺服器顯示名稱；不是帳號名稱
    expect(dc.posts[0]).toMatchObject({ content: `【留言板回覆】#${CODE.q1} 我會先看第一輪的票\n（來自DC・伺服器暱稱）`, message_reference: { message_id: Q1 } });

    // /回報 類型:提問 也具名
    await handleReportCommand({
      ...interaction,
      options: { getString: (name: string): string => (name === REPORT_OPTIONS.KIND ? 'question' : '刺客要怎麼選') },
    } as never);
    expect(dc.posts[1].content).toMatch(/^【百科回報・提問】#R[0-9A-Z]{8} 刺客要怎麼選\n（來自DC・伺服器暱稱）\n回覆這串：/);
  });

  it('Discord /reply：關著時回「還沒開放」，不貼文', async () => {
    const dc = fakeDiscord();
    vi.stubGlobal('fetch', dc.fetchImpl);
    const edits: Array<{ content: string }> = [];
    await handleReplyCommand({
      user: { id: HUMAN }, options: { getString: (): string => CODE.q1 },
      deferReply: async () => undefined, editReply: async (p: { content: string }) => { edits.push(p); },
    } as never);
    expect(edits[0].content).toBe(BOARD_DISABLED_TEXT);
    expect(dc.posts).toEqual([]);
  });
});

describe('網站 API（留言板開著）：要登入才能留言（站長 2026-12-08：不接受匿名）', () => {
  it('boardAuthor：登入的 → 登入的顯示名稱；訪客 token、沒有 token、亂的 token → null；名字只有電子郵件 →「網站會員」', async () => {
    expect(await boardAuthor(LOGIN())).toEqual({ name: '登入名稱' });
    // 綁了 GitHub → @login（跟右上角帳號鈕同一條規則）；訪客就算查得到也不算
    expect(await boardAuthor(LOGIN(), async () => 'octo-cat')).toEqual({ name: '@octo-cat' });
    expect(await boardAuthor(GUEST(), async () => 'octo-cat')).toBeNull();
    expect(await boardAuthor(LOGIN(), async () => { throw new Error('x'); })).toEqual({ name: '登入名稱' });
    expect(await boardAuthor(jwt({ sub: 'u2', displayName: '小路', provider: 'line' }))).toEqual({ name: '小路' });
    expect(await boardAuthor(GUEST())).toBeNull();
    expect(await boardAuthor(undefined)).toBeNull();
    expect(await boardAuthor('Bearer not-a-token')).toBeNull();
    expect(await boardAuthor(jwt({ sub: 'u3', displayName: 'someone@example.com', provider: 'email' }))).toEqual({ name: '網站會員' });
  });

  it('POST /api/reports/:code/replies：沒登入、訪客 → 401、不貼文；登入 → 用登入的名字貼出去（自己填的名字不算）', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    vi.stubEnv('DISCORD_BOT_TOKEN', 't');
    const dc = fakeDiscord();
    vi.stubGlobal('fetch', dc.fetchImpl);
    setReportBoardServiceForTests(boardService(dc));
    const a = app();
    const anon = await request(a).post(`/api/reports/${CODE.q1}/replies`).send({ message: '先聽隊長的理由', name: '星野路' });
    expect(anon.status).toBe(401);
    expect(anon.body).toMatchObject({ ok: false, error: 'login required' });
    expect(anon.body.message).toContain('請先登入');
    expect((await request(a).post(`/api/reports/${CODE.q1}/replies`).set('Authorization', GUEST()).send({ message: 'x', name: '星野路' })).status).toBe(401);
    expect(dc.posts).toEqual([]);
    const ok = await request(a).post(`/api/reports/${CODE.q1}/replies`).set('Authorization', LOGIN()).send({ message: '先聽隊長的理由', name: '想冒用的名字' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true, code: CODE.q1 });
    expect(dc.posts[0]).toMatchObject({ content: `【留言板回覆】#${CODE.q1} 先聽隊長的理由\n（來自網站・登入名稱）`, message_reference: { message_id: Q1 } });
    expect((await request(a).post(`/api/reports/${CODE.q4}/replies`).set('Authorization', LOGIN()).send({ message: 'x' })).status).toBe(404); // 隱藏的那一串
    expect(dc.posts).toHaveLength(1);
  });

  it('POST /api/feedback：留言板開著，提問與回報都要登入（訪客 401）；登入 → 名字用登入的', async () => {
    vi.stubEnv('MESSAGE_BOARD', 'on');
    vi.stubEnv('DISCORD_BOT_TOKEN', 't');
    const dc = fakeDiscord();
    vi.stubGlobal('fetch', dc.fetchImpl);
    setReportBoardServiceForTests(boardService(dc));
    const a = app();
    for (const type of ['question', 'bug']) { // 每個 IP 每分鐘 10 次，測兩種就好
      const anon = await request(a).post('/api/feedback').send({ type, message: '怎麼表態', name: '測試甲' });
      expect(anon.status).toBe(401);
      expect(anon.body.error).toBe('login required');
      expect((await request(a).post('/api/feedback').set('Authorization', GUEST()).send({ type, message: '怎麼表態', name: '測試甲' })).status).toBe(401);
    }
    expect(dc.posts).toEqual([]);
    expect((await request(a).post('/api/feedback').set('Authorization', LOGIN()).send({ type: 'question', message: '刺客要怎麼選', name: '想冒用的名字' })).status).toBe(200);
    expect(dc.posts[0].content).toMatch(/^【百科回報・提問】#R[0-9A-Z]{8} 刺客要怎麼選\n（來自網站・登入名稱）\n回覆這串：/);
    expect((await request(a).post('/api/feedback').set('Authorization', LOGIN()).send({ type: 'bug', message: '排行頁很慢', name: '想冒用的名字' })).status).toBe(200);
    expect(dc.posts[1].content).toContain('排行頁很慢\n（來自網站・登入名稱）\n');
  });

  it('留言板關著：網站回報照舊不用登入', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', 't');
    const dc = fakeDiscord();
    vi.stubGlobal('fetch', dc.fetchImpl);
    const res = await request(app()).post('/api/feedback').send({ type: 'bug', message: '排行頁很慢', name: '測試甲' });
    expect(res.status).toBe(200);
    expect(dc.posts[0].content).toMatch(/排行頁很慢\n（來自網站・測試甲）$/);
  });
});
