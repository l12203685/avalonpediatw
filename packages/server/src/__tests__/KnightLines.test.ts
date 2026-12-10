/**
 * AI騎士 個性化發言（站長 2026-12-09）：每句的檢查（長度、網址、聯絡方式、角色洩漏、罵人字詞）、
 * 只有擁有者能存、對局中的觸發時機（開局、任務成功／失敗、整局結束）、同一局同時機最多一次、不洩漏角色。
 */
import express from 'express';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Player, Room } from '@avalon/shared';
import { KnightLineTalk } from '../arena/knightLineTalk';
import { listKnights } from '../arena/knights';
import { createKnightsRouter } from '../routes/knights';
import { GameServer } from '../socket/GameServer';
import { AvatarStore, MemoryAvatarBackend } from '../services/knightAvatar';
import { LINE_MAX_CHARS, checkKnightLine, normalizeKnightLines, pickKnightLine, validateKnightLines, type KnightLines } from '../services/knightLines';
import { MemoryPlayerKnightsBackend, PlayerKnightsStore, getPlayerKnightsStore } from '../services/playerKnightsStore';
import type { AccountRecord } from '../services/githubAuthAccounts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('checkKnightLine / validateKnightLines', () => {
  it('accepts plain short lines and trims them', () => {
    expect(checkKnightLine('  大家好，請多指教！ ')).toEqual({ ok: true, text: '大家好，請多指教！' });
    expect(checkKnightLine('')).toEqual({ ok: true, text: '' });
  });

  it('enforces the length limit by characters, not bytes', () => {
    expect(checkKnightLine('好'.repeat(LINE_MAX_CHARS)).ok).toBe(true);
    const over = checkKnightLine('好'.repeat(LINE_MAX_CHARS + 1));
    expect(over.ok).toBe(false);
    expect(over.error).toContain(String(LINE_MAX_CHARS));
  });

  it('rejects URLs, e-mail/@, phone numbers, contact requests and invisible characters', () => {
    for (const bad of [
      '看這裡 https://evil.example', 'www.test.tw', 'abc.com 找我', 'a@b.com', '@someone 你好', '0912-345-678', '加我 line', '私訊我', 'discord 找我',
      '你好​', '你好‮',
    ]) {
      expect(checkKnightLine(bad).ok, bad).toBe(false);
    }
  });

  it('rejects text that names roles, teams, assassination or seats (it would leak who the knight is)', () => {
    for (const bad of ['我是梅林', '刺殺成功', '紅方加油', '藍方贏了', '我是好人', '壞人別跑', '3家你好', '三家加油', '我是莫德雷德', 'I am Merlin', '驗到人了', '忠臣報到']) {
      expect(checkKnightLine(bad).ok, bad).toBe(false);
    }
  });

  it('rejects the scold words the site already filters in chat (reuses classifyChatMood)', () => {
    for (const bad of ['你好爛', '白痴', '垃圾隊友']) expect(checkKnightLine(bad).ok, bad).toBe(false);
    expect(checkKnightLine('沒關係，下次再來').ok).toBe(true);
  });

  it('allows 0 to 3 lines per slot, de-duplicates, drops blanks, refuses unknown slots', () => {
    const ok = validateKnightLines({ greet: ['嗨', '嗨', '  ', '哈囉'], questFail: ['唉…'], win: [] });
    expect(ok.ok).toBe(true);
    expect(ok.lines).toEqual({ greet: ['嗨', '哈囉'], questFail: ['唉…'] });
    expect(validateKnightLines({ greet: ['1', '2', '3', '4'] }).ok).toBe(false);
    expect(validateKnightLines({ nope: ['x'] }).ok).toBe(false);
    expect(validateKnightLines({ greet: '嗨' }).ok).toBe(false);
    expect(validateKnightLines(null).ok).toBe(false);
    expect(validateKnightLines([]).ok).toBe(false);
    const mixed = validateKnightLines({ greet: ['嗨', 'https://x.y'], win: ['贏了'] });
    expect(mixed.ok).toBe(false);
    expect(mixed.lines).toEqual({}); // 有錯就整份不收
    expect(validateKnightLines({}).lines).toEqual({});
  });

  it('normalizeKnightLines (reading the file) drops bad lines instead of throwing, and caps each slot', () => {
    expect(normalizeKnightLines({ greet: ['嗨', 'https://x.y', 5, '哈囉', '三', '四'], bad: ['x'] })).toEqual({ greet: ['嗨', '哈囉', '三'] });
    expect(normalizeKnightLines('x')).toBeUndefined();
    expect(normalizeKnightLines({ greet: [] })).toBeUndefined();
  });

  it('pickKnightLine picks at random from the slot and is null when nothing was written', () => {
    const lines: KnightLines = { greet: ['a', 'b', 'c'] };
    expect(pickKnightLine(lines, 'greet', () => 0)).toBe('a');
    expect(pickKnightLine(lines, 'greet', () => 0.5)).toBe('b');
    expect(pickKnightLine(lines, 'greet', () => 0.999999)).toBe('c');
    expect(pickKnightLine(lines, 'win')).toBeNull();
    expect(pickKnightLine(null, 'greet')).toBeNull();
    expect(pickKnightLine({ greet: [] }, 'greet')).toBeNull();
  });
});

// ── 對局裡的時機 ──────────────────────────────────────────────

function makeRoom(over: Partial<Room> = {}): Room {
  const players: Record<string, Player> = {};
  const specs: Array<[string, boolean, 'good' | 'evil']> = [
    ['h1', false, 'good'], ['kg', true, 'good'], ['ke', true, 'evil'], ['plain', true, 'good'], ['h2', false, 'evil'],
  ];
  for (const [id, isBot, team] of specs) {
    players[id] = { id, name: id, role: null, team, status: 'active', createdAt: 0, isBot } as unknown as Player;
  }
  return {
    id: 'r1', name: 't', host: 'h1', state: 'team_select', players, maxPlayers: 10, currentRound: 1, maxRounds: 5, votes: {},
    questTeam: [], questResults: [], failCount: 0, evilWins: null, leaderIndex: 0, voteHistory: [], questHistory: [],
    questVotedCount: 0,
    roleOptions: { percival: true, morgana: true, oberon: true, mordred: true, ladyOfTheLake: true, ladyStart: 'seat0' },
    readyPlayerIds: [], createdAt: 0, updatedAt: 0, ...over,
  } as unknown as Room;
}

const ALL: KnightLines = {
  greet: ['大家好'], questSuccess: ['太好了'], questFail: ['唉…'], win: ['贏了！'], lose: ['下次再來'],
};
const linesOf = (id: string): KnightLines | null => (id === 'kg' || id === 'ke' ? ALL : null);

describe('KnightLineTalk', () => {
  it('greets once when the room first leaves the lobby, only knights with lines, never twice', () => {
    const talk = new KnightLineTalk(() => 0);
    const r = makeRoom({ state: 'lobby' });
    expect(talk.observe('r1', r, linesOf)).toEqual([]);
    r.state = 'team_select';
    const first = talk.observe('r1', r, linesOf);
    expect(first.map((s) => [s.botId, s.slot, s.text])).toEqual([['kg', 'greet', '大家好'], ['ke', 'greet', '大家好']]);
    expect(talk.observe('r1', r, linesOf)).toEqual([]);
    r.state = 'voting';
    expect(talk.observe('r1', r, linesOf)).toEqual([]);
  });

  it('a quest result makes the knights on that quest team speak, success and fail slots, once per slot per game', () => {
    const talk = new KnightLineTalk(() => 0);
    const r = makeRoom();
    talk.observe('r1', r, linesOf);
    r.questHistory = [{ round: 1, team: ['h1', 'kg', 'plain'], result: 'success', failCount: 0 }];
    r.state = 'team_select';
    let out = talk.observe('r1', r, linesOf);
    expect(out.map((s) => [s.botId, s.slot])).toEqual([['kg', 'questSuccess']]); // plain 沒寫、h1 是真人、ke 不在隊上
    r.questHistory = [...r.questHistory, { round: 2, team: ['kg', 'ke'], result: 'fail', failCount: 1 }];
    out = talk.observe('r1', r, linesOf);
    expect(out.map((s) => [s.botId, s.slot, s.text]).sort()).toEqual([['ke', 'questFail', '唉…'], ['kg', 'questFail', '唉…']]);
    // 同一個時機同一局不再說第二次
    r.questHistory = [...r.questHistory, { round: 3, team: ['kg', 'ke'], result: 'success', failCount: 0 }, { round: 4, team: ['kg'], result: 'fail', failCount: 1 }];
    out = talk.observe('r1', r, linesOf);
    expect(out.map((s) => [s.botId, s.slot])).toEqual([['ke', 'questSuccess']]); // kg 的成功、失敗都說過了
  });

  it('does not leak the role: a good and an evil knight on the same team speak the same way, and the trigger ignores their side', () => {
    const run = (team: 'good' | 'evil'): Array<[string, string, string]> => {
      const talk = new KnightLineTalk(() => 0);
      const r = makeRoom();
      r.players.kg.team = team;
      talk.observe('r1', r, linesOf);
      r.questHistory = [{ round: 1, team: ['kg'], result: 'fail', failCount: 1 }];
      return talk.observe('r1', r, linesOf).map((s) => [s.botId, s.slot, s.text]);
    };
    expect(run('good')).toEqual(run('evil'));
    // 沒有任何時機叫「刺殺」「驗人」：時機清單固定只有五個。
    const slots = new Set<string>();
    const talk = new KnightLineTalk(() => 0);
    const r = makeRoom();
    for (const s of talk.observe('r1', r, linesOf)) slots.add(s.slot);
    r.state = 'discussion'; // 藍方三次成功、等刺殺：什麼都不說
    r.questHistory = [];
    expect(talk.observe('r1', r, linesOf)).toEqual([]);
    expect([...slots].every((s) => ['greet', 'questSuccess', 'questFail', 'win', 'lose'].includes(s))).toBe(true);
  });

  it('win / lose only after the game has ended, from the side each knight is on; host-cancelled games stay silent', () => {
    const talk = new KnightLineTalk(() => 0);
    const r = makeRoom();
    talk.observe('r1', r, linesOf);
    r.state = 'discussion'; // 三次任務成功、刺殺還沒發生：局還沒結束
    expect(talk.observe('r1', r, linesOf)).toEqual([]);
    r.state = 'ended';
    r.evilWins = true; // 刺殺成功，紅方贏
    const out = talk.observe('r1', r, linesOf);
    expect(out.map((s) => [s.botId, s.slot, s.text])).toEqual([['kg', 'lose', '下次再來'], ['ke', 'win', '贏了！']]);
    expect(talk.observe('r1', r, linesOf)).toEqual([]);

    const t2 = new KnightLineTalk(() => 0);
    const c = makeRoom();
    t2.observe('r1', c, linesOf);
    c.state = 'ended';
    c.evilWins = false;
    c.endReason = 'host_cancelled';
    expect(t2.observe('r1', c, linesOf)).toEqual([]);
  });

  it('a new game in the same room (back to the lobby) starts over; reconnecting mid-game does not greet or replay old quests', () => {
    const talk = new KnightLineTalk(() => 0);
    const r = makeRoom({ state: 'ended', evilWins: false });
    r.questHistory = [{ round: 1, team: ['kg'], result: 'success', failCount: 0 }];
    expect(talk.observe('r1', r, linesOf)).toEqual([]); // 結束的房間第一次被看到（伺服器重開）：不補說
    r.state = 'lobby';
    r.evilWins = null;
    r.questHistory = [];
    expect(talk.observe('r1', r, linesOf)).toEqual([]);
    r.state = 'team_select';
    expect(talk.observe('r1', r, linesOf)).toHaveLength(2); // 下一局重新打招呼

    const mid = new KnightLineTalk(() => 0);
    const m = makeRoom({ state: 'voting' });
    m.questHistory = [{ round: 1, team: ['kg'], result: 'fail', failCount: 1 }];
    expect(mid.observe('r1', m, linesOf)).toEqual([]);
  });

  it('knights without lines stay silent exactly as before', () => {
    const talk = new KnightLineTalk(() => 0);
    const r = makeRoom();
    expect(talk.observe('r1', r, () => null)).toEqual([]);
    r.questHistory = [{ round: 1, team: ['kg', 'ke'], result: 'success', failCount: 0 }];
    expect(talk.observe('r1', r, () => null)).toEqual([]);
    r.state = 'ended';
    r.evilWins = false;
    expect(talk.observe('r1', r, () => null)).toEqual([]);
  });
});

describe('GameServer: knight lines reach the room chat', () => {
  it('a knight with lines greets at game start and speaks for its quest; the Baike AI and others stay silent', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const official = listKnights().find((k) => k.profile !== null);
    expect(official).toBeTruthy();
    const playerId = official!.baseName.replace(/^AI騎士_/, '');
    const store = getPlayerKnightsStore();
    await store.ready();
    const claim = await store.submitClaim({ uid: 'uid-owner', displayName: 'Owner', playerId, knightId: official!.id });
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    const rv = await store.reviewClaim({ claimId: claim.data.id, decision: 'approved', reviewerEmail: 'admin@example.com' });
    expect(rv.ok).toBe(true);
    const saved = await store.saveLines({ uid: 'uid-owner', lines: { greet: ['大家好，我來了'], questSuccess: ['派成功了！'], win: ['贏啦'] } });
    expect(saved.ok).toBe(true);

    const room = makeRoom({ state: 'lobby' });
    const chat: Array<{ playerId: string; message: string }> = [];
    const io = { to: () => ({ emit: (_e: string, m: { playerId: string; message: string }) => chat.push({ playerId: m.playerId, message: m.message }) }) };
    const server = Object.create(GameServer.prototype) as GameServer;
    Object.assign(server, {
      io,
      roomManager: { getRoom: (id: string) => (id === 'r1' ? room : undefined) },
      botKnights: new Map([['kg', official!.id], ['ke', 'baike']]),
      knightLineTalk: new KnightLineTalk(() => 0),
    });
    const s = server as unknown as { speakKnightLines(roomId: string, room: Room): void };
    s.speakKnightLines('r1', room);
    expect(chat).toEqual([]);
    room.state = 'team_select';
    s.speakKnightLines('r1', room);
    expect(chat).toEqual([{ playerId: 'kg', message: '大家好，我來了' }]);
    room.questHistory = [{ round: 1, team: ['kg', 'ke', 'h1'], result: 'success', failCount: 0 }];
    s.speakKnightLines('r1', room);
    expect(chat.map((c) => c.message)).toEqual(['大家好，我來了', '派成功了！']);
    room.state = 'ended';
    room.evilWins = false; // kg 是好人 → 贏
    s.speakKnightLines('r1', room);
    expect(chat.map((c) => c.message)).toEqual(['大家好，我來了', '派成功了！', '贏啦']);
    expect(chat.every((c) => c.playerId === 'kg')).toBe(true);
  });
});

// ── 路由：只有擁有者能存 ──────────────────────────────────────

const SECRET = 'test-knight-lines-secret';
const token = (uid: string): string => sign({ sub: uid, displayName: uid, provider: 'email' }, SECRET, { expiresIn: '1h' });
const account = (uid: string, email: string): AccountRecord => ({ userId: uid, accountName: uid, primaryEmail: email, emails: [email], emailsVerified: [email], displayName: uid, photoUrl: null });

function setupRoutes() {
  const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend());
  const accounts: Record<string, AccountRecord> = {
    'uid-admin': account('uid-admin', 'L12203685@gmail.com'),
    'uid-alice': account('uid-alice', 'alice@example.com'),
    'uid-bob': account('uid-bob', 'bob@example.com'),
    'uid-carol': account('uid-carol', 'carol@example.com'),
  };
  const app = express();
  app.use(express.json());
  app.use('/api/knights', createKnightsRouter({
    store,
    avatarStore: new AvatarStore(new MemoryAvatarBackend()),
    disableRateLimit: true,
    auth: { jwtSecret: SECRET, findAccountByUserId: async (uid) => accounts[uid] ?? null },
    findFidelity: () => null,
  }));
  return { app, store };
}
const auth = (uid: string): [string, string] => ['Authorization', `Bearer ${token(uid)}`];

async function claim(app: express.Express, uid: string, playerId: string, approve: boolean): Promise<void> {
  const c = await request(app).post('/api/knights/claim').set(...auth(uid)).send({ playerId });
  expect(c.status).toBe(201);
  if (approve) {
    const r = await request(app).post(`/api/knights/admin/claims/${c.body.claim.id}/review`).set(...auth('uid-admin')).send({ decision: 'approved' });
    expect(r.status).toBe(200);
  }
}

describe('PUT /api/knights/me/lines', () => {
  it('refuses anonymous, unclaimed, pending and (by construction) other people; the owner can save, read back and clear', async () => {
    const { app, store } = setupRoutes();
    await claim(app, 'uid-alice', 'ED', true);
    await claim(app, 'uid-bob', 'Bobby', false);

    const body = { lines: { greet: ['大家好'], questFail: ['唉…'] } };
    expect((await request(app).put('/api/knights/me/lines').send(body)).status).toBe(401);
    expect((await request(app).put('/api/knights/me/lines').set(...auth('uid-carol')).send(body)).status).toBe(403);
    expect((await request(app).put('/api/knights/me/lines').set(...auth('uid-bob')).send(body)).status).toBe(403);
    expect(store.getKnightByPlayerId('ED')?.lines).toBeUndefined();

    // 請求裡指定別人的 ID 沒有用：只會寫到登入帳號自己的騎士。
    const own = await request(app).put('/api/knights/me/lines').set(...auth('uid-alice')).send({ ...body, playerId: 'Bobby' });
    expect(own.status).toBe(200);
    expect(own.body.lines).toEqual({ greet: ['大家好'], questFail: ['唉…'] });
    expect(store.getKnightByPlayerId('ED')?.lines).toEqual(body.lines);
    expect(store.getKnightByPlayerId('Bobby')).toBeNull();

    const me = await request(app).get('/api/knights/me').set(...auth('uid-alice'));
    expect(me.body.knight.lines).toEqual(body.lines);
    expect(me.body.lineRules.maxChars).toBe(LINE_MAX_CHARS);
    expect(me.body.lineRules.slots).toHaveLength(5);

    const cleared = await request(app).put('/api/knights/me/lines').set(...auth('uid-alice')).send({ lines: {} });
    expect(cleared.status).toBe(200);
    expect(store.getKnightByPlayerId('ED')?.lines).toBeUndefined();
  });

  it('refuses over-long, link, contact, role-leaking and scolding lines with 400, and keeps what was saved before', async () => {
    const { app, store } = setupRoutes();
    await claim(app, 'uid-alice', 'ED', true);
    await request(app).put('/api/knights/me/lines').set(...auth('uid-alice')).send({ lines: { greet: ['原本的'] } });
    for (const bad of ['好'.repeat(LINE_MAX_CHARS + 1), 'https://a.b', '加我 line', '我是梅林', '你好爛']) {
      const res = await request(app).put('/api/knights/me/lines').set(...auth('uid-alice')).send({ lines: { greet: [bad] } });
      expect(res.status, bad).toBe(400);
      expect(res.body.code).toBe('invalid_lines');
    }
    expect((await request(app).put('/api/knights/me/lines').set(...auth('uid-alice')).send({ lines: { greet: ['1', '2', '3', '4'] } })).status).toBe(400);
    expect((await request(app).put('/api/knights/me/lines').set(...auth('uid-alice')).send({ lines: 'x' })).status).toBe(400);
    expect(store.getKnightByPlayerId('ED')?.lines).toEqual({ greet: ['原本的'] });
  });

  it('lines never appear in the public knights payload', async () => {
    const { app } = setupRoutes();
    await claim(app, 'uid-alice', 'ED', true);
    await request(app).put('/api/knights/me/lines').set(...auth('uid-alice')).send({ lines: { greet: ['只有自己看得到的字串'] } });
    const pub = await request(app).get('/api/knights/public');
    expect(JSON.stringify(pub.body)).not.toContain('只有自己看得到的字串');
  });
});
