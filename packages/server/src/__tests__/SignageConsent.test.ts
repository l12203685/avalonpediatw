/**
 * AI騎士 在真人房：有人不要就走、被拒絕就 24 小時不再來、主動加入的條件、每局紀錄（站長 2026-12-02）。
 * 「然後注意有沒有被拒絕 有的話一樣詢問場上 只要有人反應不希望AI騎士加入就退出」
 * 「不是 補滿的功能還是要維持 我是指主動加入局內 最多自動加一隻」
 * 純函式（scripts/signageConsent.ts、src/services/seatFillerRefusals.ts）＋ dispatcher 的拒絕查詢（假的 fetch）。沒有網路。
 */
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import {
  JOIN_NOTICE, anyObjection, eventRow, gameRow, objectionIntent, openLobbyCandidate, openSeatsCandidate, parseAutoJoinRule,
  parseMinHumans, parseSeatFillerRows, refusalKeyOfRows, summarizeSeatFillerRows,
} from '../../scripts/signageConsent';
import {
  REFUSAL_BLOCK_MS, REFUSAL_CACHE_PREFIX, fetchRefusals, parseRefusalCacheKeys, refusalCacheKey, refusalRoomHash, refusalRoomKey, roomRefusedAt,
} from '../services/seatFillerRefusals';
import { SignagePlayerDispatcher, __setSignagePlayerDispatcherForTests, parseSeatFillerArgs } from '../services/signagePlayerDispatch';
import { formatSeatFillerOutcome } from '../bots/seatFiller/commands';
import { seatFillerRouter, __resetSeatFillerIpLimitForTests } from '../routes/seatFiller';

describe('有人不希望AI騎士加入就走（objectionIntent）', () => {
  it('開局前／兩局之間：原本的「離開」照舊，再加上不要、不希望、不想、走開、踢、no AI、不要機器人', () => {
    for (const m of ['離開', '你可以走吧', '掰掰', '不要', '不想', '不希望', '走開', '退出', '踢掉', 'no AI', 'No bots', '不要機器人',
      '不希望AI加入', '不想跟機器人玩', '不要AI騎士', 'AI 走開', 'nope']) {
      expect(objectionIntent(m, 'lobby'), m).toBe('leave');
    }
  });
  it('留下優先（「不用離開」「不要走」「不要踢AI」不算趕人）；跟 AI 無關的話不算', () => {
    for (const m of ['留下', '不用離開', '不要走', '不要踢AI', '繼續打']) expect(objectionIntent(m, 'lobby'), m).toBe('stay');
    for (const m of ['等一下', 'AI 好強', '再等兩個人', '', 'wait again']) expect(objectionIntent(m, 'lobby'), m).toBeNull();
  });
  it('對局中：要直接對著 AI騎士 說才算（「我不要出這隊」「AI騎士 不要派他」是在講遊戲）', () => {
    for (const m of ['不要AI', '不要 AI', '踢掉機器人', 'AI 離開', 'AI騎士快走', 'no AI', '不想跟機器人玩', '機器人請走']) {
      expect(objectionIntent(m, 'game'), m).toBe('leave');
    }
    for (const m of ['我不要出這隊', 'AI騎士 不要派他', '不想投', '離開', '不要', 'AI 好強']) expect(objectionIntent(m, 'game'), m).toBeNull();
  });
  it('只要一個人反對就走，別人說留下也一樣', () => {
    expect(anyObjection(['留下', '不要AI'])).toBe(true);
    expect(anyObjection(['留下', '等一下'])).toBe(false);
    expect(anyObjection(['AI騎士 不要派他'], 'game')).toBe(false);
  });
  it('坐下說的一句：觀察期、不希望就直接說', () => {
    expect(JOIN_NOTICE).toContain('觀察期');
    expect(JOIN_NOTICE).toContain('不希望AI騎士加入');
  });
});

describe('主動加入（每晚規則 open；預設關）', () => {
  it('開關：只有 open 才打開；真人下限 4–9，預設 5', () => {
    expect(parseAutoJoinRule('')).toBe('last-seat');
    expect(parseAutoJoinRule(undefined)).toBe('last-seat');
    expect(parseAutoJoinRule('OPEN')).toBe('open');
    expect(parseAutoJoinRule('on')).toBe('last-seat');
    expect(parseMinHumans('')).toBe(5);
    expect(parseMinHumans('2')).toBe(4);
    expect(parseMinHumans('12')).toBe(9);
    expect(parseMinHumans('x')).toBe(5);
  });
  it('大廳：野團、等待中、5–9 人、標題沒說不要機器人；私房、開局中、滿了、太少人都不去', () => {
    const r = { name: 'Room-1', is_publish_room: true, gaming: false, length: 6, description_title: '晚上開' };
    expect(openLobbyCandidate(r, 5)).toBe(true);
    expect(openLobbyCandidate({ ...r, length: 9 }, 5)).toBe(true);
    expect(openLobbyCandidate({ ...r, is_publish_room: false }, 5)).toBe(false);
    expect(openLobbyCandidate({ ...r, gaming: true }, 5)).toBe(false);
    expect(openLobbyCandidate({ ...r, length: 10 }, 5)).toBe(false);
    expect(openLobbyCandidate({ ...r, length: 4 }, 5)).toBe(false);
    expect(openLobbyCandidate({ ...r, description_title: '不要機器人' }, 5)).toBe(false);
  });
  it('座位：全是真人；已經有任何 AI騎士 或練習台機器人就不去（每間房最多自動加一隻）', () => {
    const humans = Array.from({ length: 6 }, (_, i) => ({ name: `p${i}`, is_robot: false }));
    expect(openSeatsCandidate(humans, false, 5)).toBe(true);
    expect(openSeatsCandidate(humans, true, 5)).toBe(false);
    expect(openSeatsCandidate([...humans, { name: 'AI騎士_百科_21', is_robot: false }], false, 5)).toBe(false);
    expect(openSeatsCandidate([...humans, { name: '強化人間', is_robot: true }], false, 5)).toBe(false);
    expect(openSeatsCandidate(humans.slice(0, 4), false, 5)).toBe(false);
  });
});

describe('被拒絕的房間 24 小時不再去（Actions 快取的名字當紀錄）', () => {
  const T = Date.UTC(2026, 11, 2, 13, 0, 0);
  it('房號寫法都算同一間；名字裡只有雜湊，沒有房號原文', () => {
    expect(refusalRoomKey('Room-1460')).toBe('room-1460');
    expect(refusalRoomKey('1460')).toBe('room-1460');
    expect(refusalRoomHash('ROOM-1460')).toBe(refusalRoomHash('1460'));
    const key = refusalCacheKey(['Room-1460', '1460', '百科陪練'], T) as string;
    expect(key.startsWith(REFUSAL_CACHE_PREFIX)).toBe(true);
    expect(key).not.toContain('1460-');
    expect(key.split('-').pop()?.split('_')).toHaveLength(2);
    expect(refusalCacheKey([], T)).toBeNull();
  });
  it('讀回來：24 小時內算、超過不算；別的快取名字略過', () => {
    const map = parseRefusalCacheKeys([refusalCacheKey(['Room-1460'], T) as string, 'pnpm-store-abc', `${REFUSAL_CACHE_PREFIX}garbage`]);
    expect(roomRefusedAt(map, 'Room-1460', T + 60_000)).toBe(T);
    expect(roomRefusedAt(map, '1460', T + REFUSAL_BLOCK_MS - 1)).toBe(T);
    expect(roomRefusedAt(map, 'Room-1460', T + REFUSAL_BLOCK_MS)).toBeNull();
    expect(roomRefusedAt(map, 'Room-1461', T)).toBeNull();
  });
  it('fetchRefusals：用快取 API 的前綴查；讀不到不丟錯', async () => {
    const urls: string[] = [];
    const ok = await fetchRefusals({
      token: 't', repo: 'o/r',
      fetch: async (url) => { urls.push(url); return { ok: true, status: 200, json: async () => ({ actions_caches: [{ key: refusalCacheKey(['Room-7'], T) }] }) }; },
    });
    expect(urls[0]).toContain('/repos/o/r/actions/caches?key=seat-filler-refused-v1-');
    expect(ok.ok && roomRefusedAt(ok.refusals, 'Room-7', T)).toBe(T);
    expect(await fetchRefusals({ token: 't', repo: 'o/r', fetch: async () => ({ ok: false, status: 403, json: async () => ({}) }) })).toEqual({ ok: false, status: 403 });
    expect(await fetchRefusals({ token: 't', repo: 'o/r', fetch: async () => { throw new Error('x'); } })).toEqual({ ok: false, status: null });
  });
});

describe('每局紀錄（房號、日期、騎士、角色、陣營、勝負；不寫暱稱、聊天）', () => {
  const T = Date.UTC(2026, 11, 2, 15, 30, 0); // 台灣 12/02 23:30
  it('一局：台灣日期、勝負照陣營算', () => {
    const g = gameRow({ room: 'Room-9', at: T, mode: 'live', auto: true, knightId: 'baike', role: 'merlin', team: 'good', winner: 'evil', humans: 9, knights: 1 });
    expect(g).toMatchObject({ kind: 'game', room: 'Room-9', date: '2026-12-02', knightId: 'baike', role: 'merlin', team: 'good', winner: 'evil', result: 'loss', humans: 9 });
    expect(gameRow({ ...g, at: T, winner: '?' }).result).toBe('unknown');
    expect(Object.keys(g)).not.toContain('name');
  });
  it('反對／拒絕：只存房間雜湊；彙總對真人勝負與被拒絕次數；能算出 24 小時的快取名字', () => {
    const rows = [
      gameRow({ room: 'Room-9', at: T, mode: 'live', auto: true, knightId: 'baike', role: 'merlin', team: 'good', winner: 'good', humans: 9, knights: 1 }),
      gameRow({ room: 'Room-9', at: T, mode: 'live', auto: true, knightId: 'baike', role: 'assassin', team: 'evil', winner: 'good', humans: 9, knights: 1 }),
      gameRow({ room: 'private', at: T, mode: 'room', auto: false, knightId: 'baike', role: 'loyal', team: 'good', winner: 'good', humans: 0, knights: 10 }),
      eventRow({ kind: 'objection', room: 'Room-3', at: T, mode: 'live', auto: true, phase: 'lobby' }),
      eventRow({ kind: 'refusal', room: 'Room-4', at: T + 1000, mode: 'room', auto: false, reason: 'bounced', aliases: ['百科陪練'] }),
    ];
    expect(rows[4]).toMatchObject({ reason: 'bounced', roomHashes: [refusalRoomHash('Room-4'), refusalRoomHash('百科陪練')] });
    const text = rows.map((r) => JSON.stringify(r)).join('\n') + '\nnot json\n';
    const back = parseSeatFillerRows(text);
    expect(back).toHaveLength(5);
    const sum = summarizeSeatFillerRows(back);
    expect(sum.games).toBe(2); // 全是機器人的那局不算對真人
    expect(sum.byKnight.baike).toMatchObject({ games: 2, win: 1, loss: 1, good: 1, evil: 1 });
    expect(sum.objections).toEqual({ auto: 1, called: 0 });
    expect(sum.refusals).toEqual({ auto: 0, called: 1 });
    expect(sum.declinedRooms).toBe(2);
    const key = refusalKeyOfRows(back, 0) as string;
    const map = parseRefusalCacheKeys([key]);
    expect(roomRefusedAt(map, 'Room-3', T + 5000)).toBe(T + 1000);
    expect(roomRefusedAt(map, '百科陪練', T + 5000)).toBe(T + 1000);
    expect(refusalKeyOfRows(back.slice(0, 3), T)).toBeNull();
  });
});

describe('/補位 查拒絕紀錄（站長 2026-12-02）', () => {
  const T = Date.UTC(2026, 11, 2, 12, 0, 0);
  const req = (room: string) => {
    const p = parseSeatFillerArgs(room);
    if (!p.ok) throw new Error('parse');
    return p.request;
  };
  function make(keys: string[], opts: { refusalStatus?: number; env?: NodeJS.ProcessEnv } = {}) {
    const posts: string[] = [];
    const gets: string[] = [];
    const d = new SignagePlayerDispatcher({
      fetch: async (url) => { posts.push(url); return { status: 204, ok: true }; },
      now: () => T,
      env: () => opts.env ?? { GITHUB_DISPATCH_TOKEN: 'tok' },
      logger: { info: () => undefined, warn: () => undefined },
      refusalCheck: true,
      refusalFetch: async (url) => {
        gets.push(url);
        const st = opts.refusalStatus ?? 200;
        return { ok: st === 200, status: st, json: async () => ({ actions_caches: keys.map((key) => ({ key })) }) };
      },
    });
    return { d, posts, gets };
  }
  it('24 小時內被拒絕的房間：不派，回一句話；其他房照派', async () => {
    const h = make([refusalCacheKey(['Room-1460'], T - 3600_000) as string]);
    const out = await h.d.dispatch(req('1460'));
    expect(out.kind).toBe('refused_room');
    expect(h.posts).toHaveLength(0);
    expect(formatSeatFillerOutcome(out)).toContain('24 小時內有玩家不希望AI騎士加入');
    expect(formatSeatFillerOutcome(out)).toContain('23 小時');
    expect((await h.d.dispatch(req('1461'))).kind).toBe('dispatched');
    expect(h.posts).toHaveLength(1);
    expect(h.gets[0]).toContain('/repos/l12203685/avalonpediatw/actions/caches?key=');
  });
  it('拒絕紀錄讀不到 → 照常派；SEAT_FILLER_REFUSAL_CHECK=off → 不查', async () => {
    const h = make([], { refusalStatus: 403 });
    expect((await h.d.dispatch(req('1460'))).kind).toBe('dispatched');
    const off = make([refusalCacheKey(['Room-1460'], T) as string], { env: { GITHUB_DISPATCH_TOKEN: 'tok', SEAT_FILLER_REFUSAL_CHECK: 'off' } });
    expect((await off.d.dispatch(req('1460'))).kind).toBe('dispatched');
    expect(off.gets).toHaveLength(0);
  });
  it('補滿照舊：人數 1–9、「補滿」= 9（站長：「補滿的功能還是要維持」）', () => {
    const p = parseSeatFillerArgs('1460', '補滿');
    expect(p.ok && p.request.bots).toBe(9);
  });

  afterEach(() => { __setSignagePlayerDispatcherForTests(); __resetSeatFillerIpLimitForTests(); });
  it('網站表單：409 refused_room', async () => {
    __setSignagePlayerDispatcherForTests(make([refusalCacheKey(['Room-55'], T) as string]).d);
    const a = express();
    a.use(express.json());
    a.use('/api/seat-filler', seatFillerRouter);
    const res = await request(a).post('/api/seat-filler').set('X-Forwarded-For', '10.9.9.9').send({ room: '55' });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ ok: false, code: 'refused_room' });
  });
});
