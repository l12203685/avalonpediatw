/**
 * 雙人瓦（站長 2026-12-03）— end-to-end over real sockets: two scripted humans, each with 4 of their own AI騎士.
 *
 *   - invite → join → pick knights → start; seats and roles stay random; 8 bot seats named AI騎士_{名字}_01..04;
 *   - both humans get the trace only after the end, each with their own seat, the 雙人瓦 summary and the head-to-head record;
 *   - 「這步怪怪的」 per human; rematch keeps the lineup;
 *   - a human leaves mid-game → the other gets「讓百科代打／結束」; takeover finishes the game with AI騎士_百科_代打
 *     (not counted, the replaced player cannot come back); abandon closes the room without a result.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, Server as HttpServer } from 'http';
import { AddressInfo } from 'net';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import { AVALON_CONFIG, Room } from '@avalon/shared';

vi.hoisted(() => { process.env.JWT_SECRET ??= 'duo-mode-test-secret'; });

vi.mock('../../services/supabase', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    saveRoom: vi.fn(async () => true),
    updateRoomState: vi.fn(async () => true),
    saveGameRecords: vi.fn(async () => true),
    saveGameEvents: vi.fn(async () => true),
    awardBadges: vi.fn(async () => undefined),
  };
});
vi.mock('../../middleware/rateLimit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../middleware/rateLimit')>();
  class FastSocketRateLimiter extends actual.SocketRateLimiter {
    isAllowed(): boolean {
      return true;
    }
  }
  return { ...actual, SocketRateLimiter: FastSocketRateLimiter };
});
vi.mock('../../services/GitHubGameArchive', () => ({
  archiveGameRecordToGitHub: vi.fn(async () => undefined),
}));
vi.mock('../../services/liveGameToV2', () => ({
  buildV2RecordFromRoom: vi.fn(() => ({})),
}));

import * as supabase from '../../services/supabase';
import { archiveGameRecordToGitHub } from '../../services/GitHubGameArchive';
import { GameHistoryRepository } from '../../services/GameHistoryRepository';
import { GameHistoryRepositoryV2 } from '../../services/GameHistoryRepositoryV2';
import { ComputedStatsRepositoryV2 } from '../../services/ComputedStatsRepositoryV2';
import { GameServer } from '../../socket/GameServer';
import { authenticateSocket } from '../../middleware/auth';
import type { PracticeFlagRow, PracticeFlagSink } from '../../practice/PracticeReportWriter';
import type { PracticeFlagResult, PracticeTracePayload } from '../../practice/types';
import { DUO_SUBSTITUTE_NAME, DUO_USED_INVITE_ERROR, MemoryDuoRecordStore, type DuoStateView } from '../../practice/duo';
import type { HeuristicAgent } from '../../ai/HeuristicAgent';
import { overridesForTable } from '../../ai/humanProfile';
import { MemoryDuoInviteStore } from '../../practice/duoInvites';

const BOT_DELAY_SCALE = 0.02;
const HOST_KNIGHT = 'knight-ed-01';
const GUEST_KNIGHT = 'baike';

interface Player {
  uid: string;
  socket: ClientSocket;
  latest: Room | null;
  started: Room | null;
  ended: Room | null;
  trace: PracticeTracePayload | null;
  duo: DuoStateView | null;
  partner: Array<{ roomId: string; state: string; seat: number }>;
  names: string[];
  errors: string[];
  /** 自動打（false = 停手，像是人走開了）。 */
  active: boolean;
  stop: () => void;
}

async function waitFor<T>(predicate: () => T | null | undefined | false, { timeoutMs = 20000, label = 'condition' } = {}): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = predicate();
    if (v !== null && v !== undefined && v !== false) return v as T;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

function connect(port: number, uid: string): Promise<ClientSocket> {
  const socket = ioClient(`http://127.0.0.1:${port}`, {
    transports: ['websocket'],
    reconnection: false,
    auth: { token: JSON.stringify({ uid, displayName: `測試-${uid}` }) },
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
    setTimeout(() => reject(new Error(`connect timeout ${uid}`)), 4000);
  });
}

function emitAck<T>(socket: ClientSocket, event: string, ...args: unknown[]): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.timeout(4000).emit(event, ...args, (err: Error | null, res: T) => (err ? reject(err) : resolve(res)));
  });
}

/** 照 PracticeMode.test.ts 的腳本玩家：輪到自己就動。 */
function makePlayer(socket: ClientSocket, uid: string): Player {
  const h: Player = {
    uid, socket, latest: null, started: null, ended: null, trace: null, duo: null, partner: [], names: [], errors: [],
    active: true, stop: () => undefined,
  };
  socket.onAny((name: string) => { h.names.push(name); });
  socket.on('game:state-updated', (room: Room) => { h.latest = room; });
  socket.on('game:started', (room: Room) => { h.started = room; h.latest = room; h.ended = null; h.trace = null; });
  socket.on('game:ended', (room: Room) => { h.ended = room; h.latest = room; });
  socket.on('practice:trace', (payload: PracticeTracePayload) => { h.trace = payload; });
  socket.on('duo:state', (s: DuoStateView) => { h.duo = s; });
  socket.on('duo:partner', (p: { roomId: string; state: string; seat: number }) => { h.partner.push(p); });
  socket.on('error', (msg: string) => { h.errors.push(msg); });
  const lastSent: Record<string, number> = {};
  const once = (key: string, gapMs: number, fn: () => void): void => {
    const now = Date.now();
    if (lastSent[key] !== undefined && now - lastSent[key] < gapMs) return;
    lastSent[key] = now;
    fn();
  };
  const cards: Record<string, true> = {};
  const tick = (): void => {
    const room = h.latest;
    if (!h.active || !room || room.state === 'ended' || room.state === 'lobby') return;
    const ids = Object.keys(room.players);
    const me = room.players[uid];
    if (!me || me.isBot) return;
    const leaderId = ids[room.leaderIndex % ids.length];
    const round = room.currentRound;
    if (room.state === 'voting' && room.questTeam.length === 0 && leaderId === uid) {
      const size = AVALON_CONFIG[ids.length].questTeams[round - 1];
      const team = [uid, ...ids.filter((id) => id !== uid)].slice(0, size);
      once(`team-${round}-${room.failCount}`, 1500, () => socket.emit('game:select-quest-team', room.id, team));
    } else if (room.state === 'voting' && room.questTeam.length > 0 && !(uid in room.votes)) {
      once(`vote-${round}-${room.failCount}`, 400, () => socket.emit('game:vote', room.id, uid, room.questTeam.includes(uid)));
    } else if (room.state === 'quest' && room.questTeam.includes(uid) && !cards[`${room.id}-${round}`]) {
      cards[`${room.id}-${round}`] = true;
      socket.emit('game:submit-quest-vote', room.id, uid, me.team === 'evil' ? 'fail' : 'success');
    } else if (room.state === 'lady_of_the_lake') {
      const hist = room.ladyOfTheLakeHistory ?? [];
      const last = hist[hist.length - 1];
      if (room.ladyOfTheLakeHolder === uid && !room.ladyOfTheLakeTarget) {
        const used = room.ladyOfTheLakeUsed ?? [];
        const target = ids.find((id) => id !== uid && !used.includes(id));
        if (target) once(`lake-${round}`, 2000, () => socket.emit('game:lady-of-the-lake', room.id, uid, target));
      } else if (last && last.holderId === uid && last.round === round && !last.declared && room.ladyOfTheLakeResult) {
        once(`declare-${round}`, 2000, () => socket.emit('game:declare-lake-result', room.id, room.ladyOfTheLakeResult));
      }
    } else if (room.state === 'discussion' && me.role === 'assassin') {
      const target = ids.find((id) => id !== uid && room.players[id].team !== 'evil');
      if (target) once('assassinate', 3000, () => socket.emit('game:assassinate', room.id, uid, target));
    }
  };
  const timer = setInterval(tick, 25);
  h.stop = () => clearInterval(timer);
  return h;
}

class FakeSink implements PracticeFlagSink {
  rows: PracticeFlagRow[] = [];
  async appendFlag(row: PracticeFlagRow): Promise<void> {
    this.rows.push(row);
  }
}

type Ack<T = object> = { ok: boolean; error?: string } & T;

let live: GameServer | null = null;

describe('雙人瓦 — two humans over sockets', () => {
  let httpServer: HttpServer;
  let io: SocketIOServer;
  let port: number;
  let sink: FakeSink;
  let records: MemoryDuoRecordStore;
  const players: Player[] = [];
  const spies: Array<ReturnType<typeof vi.spyOn>> = [];

  async function boot(invites?: MemoryDuoInviteStore): Promise<void> {
    httpServer = createServer();
    io = new SocketIOServer(httpServer, { cors: { origin: true, credentials: true } });
    io.use(authenticateSocket);
    records ??= new MemoryDuoRecordStore();
    const gameServer = new GameServer(io, {
      botDelayScale: BOT_DELAY_SCALE,
      redTalkWaitScale: BOT_DELAY_SCALE,
      practiceReportSink: sink,
      practiceHistoryStore: null,
      duoRecordStore: records,
      ...(invites ? { duoInviteStore: invites } : {}),
    });
    gameServer.start();
    live = gameServer;
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    port = (httpServer.address() as AddressInfo).port;
  }

  async function player(uid: string): Promise<Player> {
    const p = makePlayer(await connect(port, uid), uid);
    players.push(p);
    return p;
  }

  /** 開邀請、加入、選騎士；回邀請碼。 */
  async function lobby(host: Player, guest: Player): Promise<string> {
    const made = await emitAck<Ack<{ state: DuoStateView }>>(host.socket, 'duo:create', { knight: HOST_KNIGHT });
    expect(made.ok).toBe(true);
    const code = made.state.code;
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(made.state.canStart).toBe(false);
    // 帶同一位 → 自動換一位；再自己選回想要的
    const joined = await emitAck<Ack<{ state: DuoStateView }>>(guest.socket, 'duo:join', { code: code.toLowerCase(), knight: HOST_KNIGHT });
    expect(joined.ok).toBe(true);
    expect(joined.state.you).toBe('guest');
    expect(joined.state.guest?.knightId).not.toBe(HOST_KNIGHT);
    const same = await emitAck<Ack>(guest.socket, 'duo:pick', { code, knight: HOST_KNIGHT });
    expect(same.ok).toBe(false);
    const picked = await emitAck<Ack<{ state: DuoStateView }>>(guest.socket, 'duo:pick', { code, knight: GUEST_KNIGHT });
    expect(picked.ok).toBe(true);
    // 第三位進不來；對方不能按開始
    const third = await player('duo-third');
    expect((await emitAck<Ack>(third.socket, 'duo:join', { code })).ok).toBe(false);
    expect((await emitAck<Ack>(guest.socket, 'duo:start', { code })).ok).toBe(false);
    await waitFor(() => host.duo?.canStart && host.duo.guest?.knightId === GUEST_KNIGHT, { label: 'host sees guest ready' });
    return code;
  }

  async function playToEnd(host: Player, guest: Player, code: string): Promise<{ roomId: string }> {
    host.ended = null; guest.ended = null; host.trace = null; guest.trace = null;
    const started = await emitAck<Ack<{ roomId: string }>>(host.socket, 'duo:start', { code });
    expect(started.ok, started.error).toBe(true);
    const roomId = started.roomId;
    await waitFor(() => host.started?.id === roomId && guest.started?.id === roomId, { label: 'both started' });
    // 對局中：拿不到過程
    const early = await emitAck<Ack>(guest.socket, 'practice:get-trace', roomId);
    expect(early.ok).toBe(false);
    await waitFor(() => host.ended && guest.ended, { label: 'duo game ends', timeoutMs: 60000 });
    await waitFor(() => host.trace && guest.trace, { label: 'both traces' });
    return { roomId };
  }

  beforeEach(() => {
    sink = new FakeSink();
    vi.mocked(supabase.saveRoom).mockClear();
    vi.mocked(supabase.saveGameRecords).mockClear();
    vi.mocked(archiveGameRecordToGitHub).mockClear();
    spies.push(
      vi.spyOn(GameHistoryRepository.prototype, 'saveGameRecord').mockResolvedValue(undefined as never),
      vi.spyOn(GameHistoryRepositoryV2.prototype, 'saveV2').mockResolvedValue(undefined as never),
      vi.spyOn(ComputedStatsRepositoryV2.prototype, 'recomputeForGame').mockResolvedValue(undefined as never),
    );
  });

  async function shutdown(): Promise<void> {
    for (const p of players.splice(0)) { p.stop(); if (p.socket.connected) p.socket.disconnect(); }
    await new Promise<void>((resolve) => io.close(() => httpServer.close(() => resolve())));
  }

  afterEach(async () => {
    await shutdown();
    for (const s of spies.splice(0)) s.mockRestore();
    records = undefined as unknown as MemoryDuoRecordStore;
  });

  it('invite → full game → per-side summary, record, flags per human → rematch keeps the lineup', async () => {
    await boot();
    const host = await player('duo-host');
    const guest = await player('duo-guest');
    const code = await lobby(host, guest);
    const { roomId } = await playToEnd(host, guest, code);
    expect(roomId.startsWith('PRACTICE-DUO-')).toBe(true);

    const start = host.started!;
    const ids = Object.keys(start.players);
    expect(ids).toHaveLength(10);
    const bots = Object.values(start.players).filter((p) => p.isBot);
    expect(bots).toHaveLength(8);
    expect(start.players['duo-host'].isBot).toBeFalsy();
    expect(start.players['duo-guest'].isBot).toBeFalsy();
    // 每一邊 4 位，名字 AI騎士_{名字}_01..04（兩位的騎士名字不一樣）
    const prefixes = new Map<string, string[]>();
    for (const b of bots) {
      const m = /^(AI騎士_.+)_(0[1-4])$/.exec(b.name);
      expect(m, b.name).not.toBeNull();
      prefixes.set(m![1], [...(prefixes.get(m![1]) ?? []), m![2]]);
    }
    expect([...prefixes.values()].map((v) => v.sort())).toEqual([['01', '02', '03', '04'], ['01', '02', '03', '04']]);
    // 角色藏著：看不到別人的角色
    expect(Object.values(start.players).filter((p) => p.id !== 'duo-host').every((p) => p.role === null)).toBe(true);

    // 兩位都收到過程，一次、在結束之後；各自的座位、各自的角度
    for (const [me, other] of [[host, guest], [guest, host]] as const) {
      const t = me.trace!;
      expect(t.roomId).toBe(roomId);
      expect(t.humanSeat).toBe(ids.indexOf(me.uid) + 1);
      expect(me.names.filter((n) => n === 'practice:trace')).toHaveLength(1);
      expect(me.names.indexOf('practice:trace')).toBeGreaterThan(me.names.indexOf('game:ended'));
      expect(t.exploitAsk?.enabled).toBe(false);
      const duo = t.duo!;
      expect(duo).toBeTruthy();
      expect(duo.me.humanSeat).toBe(ids.indexOf(me.uid) + 1);
      expect(duo.them.humanSeat).toBe(ids.indexOf(other.uid) + 1);
      expect(duo.me.botSeats).toHaveLength(4);
      expect(duo.me.good + duo.me.evil).toBe(5);
      expect(duo.me.good + duo.them.good).toBe(6);
      expect(duo.winner).toBe(me.ended!.evilWins ? 'evil' : 'good');
      expect(duo.counted).toBe(true);
      expect(t.seats.filter((s) => s.isBot)).toHaveLength(8);
    }
    const flip: Record<string, string> = { me: 'them', them: 'me', 'both-won': 'both-won', 'both-lost': 'both-lost' };
    expect(guest.trace!.duo!.headToHead).toBe(flip[host.trace!.duo!.headToHead]);

    // 對戰紀錄：1 局，兩邊看到的方向相反
    await waitFor(() => host.duo?.record?.games === 1 && guest.duo?.record?.games === 1, { label: 'record updated' });
    expect(host.duo!.record!.meWins).toBe(guest.duo!.record!.themWins);
    expect(await records.get('duo-host', 'duo-guest')).toMatchObject({ games: 1 });

    // 「這步怪怪的」：各自回報、各自的額度；陌生人不行
    const entry = host.trace!.entries[0];
    const h1 = await emitAck<PracticeFlagResult>(host.socket, 'practice:flag', { roomId, entryId: entry.id, note: '房主' });
    expect(h1.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 2100));
    const g1 = await emitAck<PracticeFlagResult>(guest.socket, 'practice:flag', { roomId, entryId: entry.id, note: '對方' });
    expect(g1.ok).toBe(true);
    expect(sink.rows.map((r) => r.note)).toEqual(['房主', '對方']);
    const pulled = await emitAck<Ack<{ payload: PracticeTracePayload }>>(guest.socket, 'practice:get-trace', roomId);
    expect(pulled.payload.flaggedEntryIds).toEqual([entry.id]);
    expect(pulled.payload.duo?.me.humanSeat).toBe(ids.indexOf('duo-guest') + 1);
    const stranger = players.find((p) => p.uid === 'duo-third')!;
    expect((await emitAck<Ack>(stranger.socket, 'practice:flag', { roomId, entryId: entry.id })).ok).toBe(false);
    expect((await emitAck<Ack>(stranger.socket, 'practice:get-trace', roomId)).ok).toBe(false);

    // 再來一局：同樣的陣容、新的房間、重新洗座位
    const second = await playToEnd(host, guest, code);
    expect(second.roomId).not.toBe(roomId);
    const again = Object.values(host.started!.players).filter((p) => p.isBot).map((p) => p.name).sort();
    expect(again).toEqual(bots.map((p) => p.name).sort());
    await waitFor(() => host.duo?.record?.games === 2, { label: 'record 2 games' });
    expect(supabase.saveGameRecords).not.toHaveBeenCalled();
    expect(archiveGameRecordToGitHub).not.toHaveBeenCalled();
  }, 180000);

  it('a human leaves mid-game: takeover by AI騎士_百科 (not counted, no rejoin); abandon closes without a result', async () => {
    await boot();
    const host = await player('duo-host-2');
    const guest = await player('duo-guest-2');
    const code = await lobby(host, guest);

    // 第一局：對方離開 → 房主讓百科代打
    const started = await emitAck<Ack<{ roomId: string }>>(host.socket, 'duo:start', { code });
    const roomId = started.roomId;
    await waitFor(() => host.started?.id === roomId && guest.started?.id === roomId, { label: 'started' });
    guest.active = false;
    guest.socket.emit('game:leave-room', roomId);
    const note = await waitFor(() => host.partner.find((p) => p.roomId === roomId && p.state === 'left'), { label: 'host told' });
    expect(note.seat).toBe(Object.keys(host.started!.players).indexOf('duo-guest-2') + 1);
    const took = await emitAck<Ack>(host.socket, 'duo:takeover', { roomId });
    expect(took.ok, took.error).toBe(true);
    await waitFor(() => host.latest?.players['duo-guest-2']?.name === DUO_SUBSTITUTE_NAME, { label: 'substitute seat' });
    expect(host.latest!.players['duo-guest-2'].isBot).toBe(true);
    // 代打和同桌的機器人同一套練習房設定（派西的不照抄放寬也在裡面）。
    const agents = (live as unknown as { botAgents: Map<string, HeuristicAgent> }).botAgents;
    expect(agents.get('duo-guest-2')!.tuning).toMatchObject(overridesForTable('avgHuman', { practice: true }));
    expect(agents.get('duo-guest-2')!.tuning.percivalForcedCopy).toBe(0.85);
    // 代打的座位不能再回來
    guest.socket.emit('game:join-room', roomId);
    await waitFor(() => guest.errors.some((e) => e.includes('代打')), { label: 'rejoin refused' });
    await waitFor(() => host.ended?.id === roomId, { label: 'finished with substitute', timeoutMs: 60000 });
    await waitFor(() => host.trace?.roomId === roomId, { label: 'host trace' });
    expect(host.trace!.duo!.counted).toBe(false);
    expect(host.trace!.duo!.them.replaced).toBe(true);
    expect(guest.trace).toBeNull();
    expect(await records.get('duo-host-2', 'duo-guest-2')).toMatchObject({ games: 0 });

    // 第二局：房主離開 → 對方選結束
    guest.active = true;
    host.started = null; guest.started = null;
    const next = await emitAck<Ack<{ roomId: string }>>(host.socket, 'duo:start', { code });
    expect(next.ok, next.error).toBe(true);
    await waitFor(() => host.started?.id === next.roomId && guest.started?.id === next.roomId, { label: 'second started' });
    host.active = false;
    host.socket.emit('game:leave-room', next.roomId);
    await waitFor(() => guest.partner.find((p) => p.roomId === next.roomId && p.state === 'left'), { label: 'guest told' });
    const abandoned = new Promise<void>((resolve) => guest.socket.once('duo:abandoned', () => resolve()));
    expect((await emitAck<Ack>(guest.socket, 'duo:abandon', { roomId: next.roomId })).ok).toBe(true);
    await abandoned;
    expect((await emitAck<Ack>(guest.socket, 'practice:get-trace', next.roomId)).ok).toBe(false);
    expect(await records.get('duo-host-2', 'duo-guest-2')).toMatchObject({ games: 0 });
    // 邀請還在：房主可以再開
    await waitFor(() => host.duo && !host.duo.playing, { label: 'series back in lobby' });

    // 房主關掉 → 對方收到
    const closed = new Promise<void>((resolve) => guest.socket.once('duo:closed', () => resolve()));
    expect((await emitAck<Ack>(host.socket, 'duo:leave', { code })).ok).toBe(true);
    await closed;
  }, 180000);
  it('invites survive a server restart; an invite that already started a game is closed to anyone new', async () => {
    const invites = new MemoryDuoInviteStore();
    await boot(invites);
    let host = await player('duo-host-3');
    const made = await emitAck<Ack<{ state: DuoStateView }>>(host.socket, 'duo:create', { knight: HOST_KNIGHT });
    const code = made.state.code;
    await waitFor(() => invites.rows.has(code), { label: 'invite saved' });

    // 伺服器重開（記憶體清空，只剩存檔）：對方照樣用邀請碼加入，房主重新連上也接得回來
    await shutdown();
    await boot(invites);
    let guest = await player('duo-guest-3');
    const joined = await emitAck<Ack<{ state: DuoStateView }>>(guest.socket, 'duo:join', { code, knight: GUEST_KNIGHT });
    expect(joined.ok, joined.error).toBe(true);
    expect(joined.state).toMatchObject({ you: 'guest', host: { knightId: HOST_KNIGHT, online: false }, guest: { knightId: GUEST_KNIGHT } });
    host = await player('duo-host-3');
    const back = await emitAck<Ack<{ state: DuoStateView }>>(host.socket, 'duo:join', { code });
    expect(back.state.you).toBe('host');
    await waitFor(() => host.duo?.canStart, { label: 'ready after restart' });

    // 開一局 → 存檔記下開過局；對方離開這個邀請 → 別人不能拿同一碼進來（重開後也一樣）
    const started = await emitAck<Ack<{ roomId: string }>>(host.socket, 'duo:start', { code });
    expect(started.ok, started.error).toBe(true);
    await waitFor(() => invites.rows.get(code)?.startedAt, { label: 'started saved' });
    await waitFor(() => host.started && guest.started, { label: 'started' });
    await waitFor(() => host.ended && guest.ended, { label: 'ends', timeoutMs: 60000 });
    expect((await emitAck<Ack>(guest.socket, 'duo:leave', { code })).ok).toBe(true);
    const stranger = await player('duo-stranger-3');
    expect(await emitAck<Ack>(stranger.socket, 'duo:join', { code })).toMatchObject({ ok: false, error: DUO_USED_INVITE_ERROR });
    await waitFor(() => host.duo?.blocker?.includes('開過局'), { label: 'host told to open a new invite' });
    await waitFor(() => invites.rows.get(code)?.guest === null, { label: 'guest-left saved' });
    await shutdown();
    await boot(invites);
    const stranger2 = await player('duo-stranger-4');
    expect(await emitAck<Ack>(stranger2.socket, 'duo:join', { code })).toMatchObject({ ok: false, error: DUO_USED_INVITE_ERROR });

    // 房主關掉 → 存檔也清掉
    host = await player('duo-host-3');
    expect((await emitAck<Ack>(host.socket, 'duo:join', { code })).ok).toBe(true);
    expect((await emitAck<Ack>(host.socket, 'duo:leave', { code })).ok).toBe(true);
    await waitFor(() => !invites.rows.has(code), { label: 'invite removed' });
    guest = await player('duo-guest-5');
    expect((await emitAck<Ack>(guest.socket, 'duo:join', { code })).ok).toBe(false);
  }, 180000);
});
