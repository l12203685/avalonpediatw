/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * AI騎士 去 avalon-game.com（開源 MIT 的阿瓦隆網站，Socket.IO）——旁觀記錄、或下場玩。
 *
 *   pnpm --filter @avalon/server exec tsx scripts/avalonGameCom.ts --mode record --max-games 2 --hours 1 --out DIR
 *   pnpm --filter @avalon/server exec tsx scripts/avalonGameCom.ts --mode play   --max-games 1 --hours 2 --out DIR
 *
 * 規矩（不能放寬；scripts/externalSiteRules.ts）：
 *   - 只收原始基本局（梅林、派西、莫甘娜、刺客、莫德雷德、奧伯倫、忠臣、爪牙，可開湖）；其他角色或卡的房間不看、不記、不玩。
 *   - 全程只開一條連線（網站限制每個 IP 每分鐘 60 次連線）；斷線重連至少隔 5 秒，每分鐘最多 6 次。
 *   - 不註冊帳號、不碰驗證碼。record 模式不登入（匿名旁觀公開房間，只讀，不送任何遊戲動作、不說話）。
 *   - play 模式用站長自己註冊的帳號（AVALONGAME_USERNAME／AVALONGAME_PASSWORD；就是站長本人的帳號）；沒有就不開，登入失敗就停
 *     （不重試）。不改站長的暱稱：暱稱看不出是 AI騎士 時，坐下那句說明一定要講（本來每次都講）；開局前有人反對就走，對局中有人反對就說「這局打完就走」（網站不讓中途離開）；
 *     每間房只去一隻、桌上至少 4 個真人；房裡有站長自己的另一個連線（同一個帳號已經坐在房裡、或聊天室出現不是程式送的
 *     同帳號訊息）、或 AVALONGAME_AVOID_IDS 列的帳號，就不去／開局前離開。
 *   - 存的只有遊戲動作、結果與座號（scripts/avalonGameAdapter.ts gameFile）：不存使用者 id、暱稱、聊天。存檔目錄由 workflow
 *     加密成 artifact（同 RECORDER_ARCHIVE_KEY），不進 repo。
 *   - 公開 log 只有時間、房間雜湊、狀態與數量。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { DEFAULT_KNIGHT_ID, createKnightAgent } from '../src/arena/knights';
import { overridesForExternalSite } from '../src/ai/humanProfile';
import type { PlayerObservation } from '../src/ai/types';
import type { AiDecision } from '../src/services/aiGameTrace';
import {
  ENDED_STAGE, actDelayMs, buildObservationAgc, countsOf, evilRolesAtAssassinationAgc, finishedGame, gameFile, gameSetupReason,
  joinCandidate, lakeTargetsAgc, lobbyRolesOfGame, missionCardAgc, msLeft, myLakeResults, nextSelectStep, pendingDecisionAgc,
  publicHistory, readKnowledgeAgc, roomRef, roomSetupReason, seatOfId, seatOfSid, sidOfSeat, spectateCandidate, teamSizeOf,
  type AgcDecision, type AgcGame, type AgcKnowledge, type AgcRoomInfo, type AgcRoomState,
} from './avalonGameAdapter';
import {
  BOT_DISPLAY_NAME, DISCLOSURE_LINE, LEAVE_AFTER_GAME_LINE, LEAVE_NOW_LINE, credentialsFor, credentialsLogLine, hasBotMark,
  humansOutnumberBots, isObjection,
} from './externalSiteRules';
import { draftDecision, type DecisionInput } from './signageAiTrace';
import { io, type Socket } from 'socket.io-client';

type Sock = Socket;

const SITE = 'https://avalon-game.com';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? String(process.argv[i + 1]) : dflt;
}
const MODE = arg('mode', 'record') === 'play' ? 'play' : 'record';
const MAX_GAMES = Math.max(1, Math.min(20, Math.floor(Number(arg('max-games', '2')) || 2)));
const HOURS = Math.max(0.05, Math.min(5.7, Number(arg('hours', '1')) || 1));
const OUT = arg('out', 'agc-records');
/** record：同一條連線最多同時旁觀幾間（網站上限 20；這裡最多 3）。 */
const PARALLEL = Math.max(1, Math.min(3, Math.floor(Number(arg('parallel', '3')) || 3)));
const END_AT = Date.now() + HOURS * 3600_000;
const ts = (): string => new Date(Date.now() + 8 * 3600_000).toISOString().slice(11, 19);
const log = (msg: string): void => console.log(`[${ts()}] ${msg}`);

// ── 一條連線（含重連節流）────────────────────────────────────────────────────────────────
class Conn {
  sock: Sock | null = null;
  private connects: number[] = [];
  /** 網站回的錯誤（例：動作不合規則、被限流）次數。 */
  serverErrors = 0;
  constructor(private token?: string) {}

  /** 連上（或重連）。每分鐘最多 6 次、至少隔 5 秒（網站：每 IP 每分鐘 60 次）。 */
  async open(): Promise<void> {
    for (;;) {
      const now = Date.now();
      this.connects = this.connects.filter((t) => now - t < 60_000);
      const last = this.connects[this.connects.length - 1] ?? 0;
      if (this.connects.length >= 6 || now - last < 5000) { await sleep(Math.max(5000 - (now - last), 10_000)); continue; }
      this.connects.push(now);
      this.close();
      const sock = io(SITE, { transports: ['websocket'], reconnection: false, timeout: 20_000, auth: this.token ? { token: this.token } : {} });
      const ok = await new Promise<boolean>((resolve) => {
        sock.once('connect', () => resolve(true));
        sock.once('connect_error', () => resolve(false));
      });
      if (ok) { sock.on('serverError', () => { this.serverErrors++; }); this.sock = sock; return; }
      sock.close();
      log('連線失敗，稍後再試');
      if (Date.now() > END_AT) throw new Error('time is up');
    }
  }
  get connected(): boolean { return Boolean(this.sock?.connected); }
  async ensure(): Promise<void> { if (!this.connected) await this.open(); }
  setToken(token: string): void { this.token = token; }
  close(): void { try { this.sock?.removeAllListeners(); this.sock?.close(); } catch { /* ignore */ } this.sock = null; }
  emit(event: string, ...args: unknown[]): void { this.sock?.emit(event, ...args); }
  /** 送出並等回覆（逾時回傳 null）。 */
  ask<T>(event: string, ...args: unknown[]): Promise<T | null> {
    return new Promise((resolve) => {
      if (!this.sock) { resolve(null); return; }
      const timer = setTimeout(() => resolve(null), 15_000);
      this.sock.emit(event, ...args, (res: T) => { clearTimeout(timer); resolve(res); });
    });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 網站的事件型別不在這個 repo
  on(event: string, fn: (...a: any[]) => void): void { this.sock?.on(event, fn); }
}

const isErr = (x: unknown): x is { error: string } => Boolean(x && typeof x === 'object' && 'error' in (x as object));
async function rooms(c: Conn): Promise<AgcRoomInfo[]> {
  const list = await c.ask<AgcRoomInfo[] | { error: string }>('getRoomsList');
  return Array.isArray(list) ? list : [];
}
async function roomState(c: Conn, uuid: string): Promise<AgcRoomState | null> {
  const st = await c.ask<AgcRoomState | { error: string }>('joinRoom', uuid);
  return st && !isErr(st) ? st : null;
}
function save(file: ReturnType<typeof gameFile>): string {
  fs.mkdirSync(OUT, { recursive: true });
  const name = `${file.startedAt.slice(0, 10)}_${file.room}_${file.mode}.json`;
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(file, null, 1));
  return name;
}
const joinedAtOf = (g: AgcGame): { round: number; attempt: number } => {
  const h = publicHistory(g);
  const round = h.quests.length + 1;
  return { round, attempt: h.votes.filter((v) => v.round === round).length + 1 };
};

// ── record：旁觀進行中的基本局，打完存一局 ────────────────────────────────────────────────
interface Watch { uuid: string; since: number; lastChange: number; key: string; joinedAt: { round: number; attempt: number }; startedAt: string }

async function record(): Promise<void> {
  const c = new Conn();
  await c.open();
  log(`record 模式：最多 ${MAX_GAMES} 局、${HOURS} 小時、同時最多旁觀 ${PARALLEL} 間（匿名，只讀）`);
  const watching = new Map<string, Watch>();
  const done = new Set<string>();
  let saved = 0; let skipped = 0;
  const handle = (uuid: string, st: AgcRoomState | null): void => {
    const w = watching.get(uuid);
    if (!w) return;
    const g = st?.game;
    if (!st || !g) { if (Date.now() - w.lastChange > 10 * 60_000) { log(`${roomRef(uuid)} 房間不見了，放棄`); drop(uuid); } return; }
    const why = gameSetupReason(g, st.options);
    if (why) { log(`${roomRef(uuid)} 不是原始基本局（${why}），不記錄`); skipped++; drop(uuid); return; }
    const key = `${g.stage}|${g.history?.length ?? 0}|${g.mission}|${g.vote}`;
    if (key !== w.key) { w.key = key; w.lastChange = Date.now(); }
    if (g.stage === ENDED_STAGE && g.result) {
      const f = finishedGame(g);
      if (f && (g.result.reason === 'manualy' || !f.winner)) { log(`${roomRef(uuid)} 房主手動結束，不記錄`); skipped++; drop(uuid); return; }
      if (f) {
        const name = save(gameFile(f, { mode: 'record', roomID: uuid, startedAt: w.startedAt, endedAt: new Date().toISOString(), joinedAt: w.joinedAt }));
        saved++;
        log(`存了第 ${saved} 局 ${name}：${countsOf(f)}（從第 ${w.joinedAt.round} 局第 ${w.joinedAt.attempt} 次提議開始看）`);
      }
      drop(uuid);
      return;
    }
    if (Date.now() - w.lastChange > 25 * 60_000 || Date.now() - w.since > 120 * 60_000) { log(`${roomRef(uuid)} 太久沒有進展，放棄`); drop(uuid); }
  };
  const drop = (uuid: string): void => { watching.delete(uuid); done.add(uuid); c.emit('leaveRoom', uuid); };
  const listen = (): void => {
    c.on('gameUpdated', (g: AgcGame) => { if (g?.uuid && watching.has(g.uuid)) void roomState(c, g.uuid).then((st) => handle(g.uuid, st)); });
    c.on('destroyRoom', (uuid: string) => { if (watching.has(uuid)) { log(`${roomRef(uuid)} 房間被關掉`); drop(uuid); } });
  };
  listen();
  let lastList = 0;
  while (saved < MAX_GAMES && Date.now() < END_AT) {
    if (!c.connected) { await c.open(); listen(); for (const uuid of watching.keys()) handle(uuid, await roomState(c, uuid)); }
    if (watching.size < PARALLEL && Date.now() - lastList > 30_000) {
      lastList = Date.now();
      const list = await rooms(c);
      const pick = list.filter((r) => spectateCandidate(r) && !done.has(r.uuid) && !watching.has(r.uuid))
        .sort((a, b) => b.players - a.players);
      for (const r of pick.slice(0, PARALLEL - watching.size)) {
        const st = await roomState(c, r.uuid);
        if (!st?.game) { done.add(r.uuid); continue; }
        watching.set(r.uuid, { uuid: r.uuid, since: Date.now(), lastChange: Date.now(), key: '', joinedAt: joinedAtOf(st.game), startedAt: st.startAt ? new Date(st.startAt).toISOString() : new Date().toISOString() });
        log(`開始旁觀 ${roomRef(r.uuid)}（${r.players} 人，第 ${joinedAtOf(st.game).round} 局）`);
        handle(r.uuid, st);
      }
      if (!pick.length && !watching.size) log(`大廳 ${list.length} 間，沒有進行中的基本局，30 秒後再看`);
    }
    // 保底：每 20 秒重抓一次旁觀中的房間（伺服器有時很久才推一次）
    for (const uuid of [...watching.keys()]) handle(uuid, await roomState(c, uuid));
    await sleep(20_000);
  }
  for (const uuid of [...watching.keys()]) drop(uuid);
  c.close();
  log(`record 結束：存了 ${saved} 局，略過 ${skipped} 間（不是基本局或手動結束）`);
}

// ── play：AI騎士 進一間等待中的基本局 ─────────────────────────────────────────────────────
interface Me { id: string; name: string }

async function login(c: Conn, user: string, pass: string): Promise<Me | null> {
  const res = await c.ask<{ id?: string; name?: string; token?: string; error?: string }>('login', user, pass);
  if (!res || res.error || !res.token || !res.id) { log('登入失敗（帳密錯誤或被限制）'); return null; }
  c.setToken(res.token);
  await c.open();
  const name = String(res.name ?? '');
  // 帳號是站長自己的（站長 12/02：同一個帳號），不改他的暱稱；暱稱看不出是 AI騎士 時，坐下那句說明一定要講（本來就每次都講）
  log(`暱稱${hasBotMark(name) ? '是' : '不是'}站長指定的外站暱稱（阿瓦隆百科／avalonpediatw）或 AI騎士 標記；坐下一定先說明自己是 AI 機器人`);
  return { id: res.id, name };
}

/** 站長自己的其他帳號（使用者 id，逗號分隔；選填 secret AVALONGAME_AVOID_IDS）：同房就不去。 */
const AVOID_IDS = new Set((process.env.AVALONGAME_AVOID_IDS ?? '').split(',').map((x) => x.trim()).filter(Boolean));

class PlaySeat {
  agent!: HeuristicAgent;
  k!: AgcKnowledge;
  lobbyRoles!: ReturnType<typeof lobbyRolesOfGame>;
  plan: number[] | null = null;
  planKey = '';
  /** 送過的決定（key → 時間）：網站沒收到（同一步 20 秒後還輪到自己）就再送一次。 */
  acted = new Map<string, number>();
  claim(key: string): boolean {
    const at = this.acted.get(key);
    if (at !== undefined && Date.now() - at < 20_000) return false;
    this.acted.set(key, Date.now());
    return true;
  }
  lake: { targetId: string; result: 'good' | 'evil' } | null = null;
  decisions: AiDecision[] = [];
  lastToggle: { id: string; at: number } | null = null;
  constructor(readonly me: Me) {}
  start(g: AgcGame): void {
    this.k = readKnowledgeAgc(g, this.me.id);
    this.lobbyRoles = lobbyRolesOfGame(g);
    this.agent = createKnightAgent('avalon-game-com', DEFAULT_KNIGHT_ID, this.k.role, this.k.team, overridesForExternalSite('avgHuman'));
    this.agent.onGameStart(this.obs(g, 'team_select'));
  }
  obs(g: AgcGame, phase: PlayerObservation['gamePhase'], extra: Partial<PlayerObservation> = {}): PlayerObservation {
    return buildObservationAgc(this.k, g, publicHistory(g), myLakeResults(g, this.me.id, this.lake), phase, this.lobbyRoles, extra);
  }
  note(input: DecisionInput, obs: PlayerObservation | null, g: AgcGame, source: 'agent' | 'fallback'): void {
    try {
      const h = publicHistory(g);
      const round = Math.min(5, h.quests.length + 1);
      const d = draftDecision(input, { obs, seat: this.k.seat, nick: BOT_DISPLAY_NAME, role: this.k.role, team: this.k.team, round, attempt: h.votes.filter((v) => v.round === round).length + 1, source, agent: this.agent });
      this.decisions.push({ ...d, id: this.decisions.length + 1 });
    } catch { /* 紀錄失敗不影響打牌 */ }
  }
}

/** 輪到自己：問 AI、送出（每個決定只送一次）。 */
async function act(c: Conn, uuid: string, seat: PlaySeat, g: AgcGame, d: AgcDecision): Promise<void> {
  const key = `${d}|${g.mission}|${g.vote}|${g.history?.length ?? 0}`;
  const safe = <T>(f: () => T, dflt: T): { v: T; src: 'agent' | 'fallback' } => { try { return { v: f(), src: 'agent' }; } catch { return { v: dflt, src: 'fallback' }; } };
  if (d === 'team') {
    if (seat.planKey !== key) {
      await sleep(actDelayMs(d, msLeft(g, Date.now())));
      const need = teamSizeOf(g);
      const dflt = [seat.k.seat, ...g.players.map((_, i) => i + 1).filter((x) => x !== seat.k.seat)].slice(0, need);
      const o = seat.obs(g, 'team_select');
      const a = safe(() => seat.agent.act(o), { type: 'team_select' as const, teamIds: dflt.map(sidOfSeat) });
      const good = a.v.type === 'team_select' && a.v.teamIds.length === need;
      seat.plan = good && a.v.type === 'team_select' ? a.v.teamIds.map(seatOfSid) : dflt;
      seat.planKey = key;
      seat.note({ kind: 'team', teamIds: seat.plan.map(sidOfSeat) }, o, g, good ? a.src : 'fallback');
    }
    const step = nextSelectStep(g, seat.plan ?? []);
    if (step === 'done') { if (seat.claim(`send|${key}`)) c.emit('sentSelectedPlayers', uuid); return; }
    // 同一個人 3 秒內不重點（畫面還沒更新時避免點兩次又取消）
    if (seat.lastToggle && seat.lastToggle.id === step && Date.now() - seat.lastToggle.at < 3000) return;
    seat.lastToggle = { id: step, at: Date.now() };
    c.emit('selectPlayer', uuid, step);
    return;
  }
  const retry = seat.acted.has(key);
  if (!seat.claim(key)) return;
  if (!retry) await sleep(actDelayMs(d, msLeft(g, Date.now())));
  switch (d) {
    case 'vote': {
      const o = seat.obs(g, 'team_vote');
      const a = safe(() => seat.agent.act(o), { type: 'team_vote' as const, vote: true });
      const yes = a.v.type === 'team_vote' ? a.v.vote : true;
      if (!retry) seat.note({ kind: 'vote', vote: yes, team: o.proposedTeam }, o, g, a.src);
      c.emit('voteForMission', uuid, yes ? 'approve' : 'reject');
      return;
    }
    case 'mission': {
      const o = seat.obs(g, 'quest_vote');
      const a = safe(() => seat.agent.act(o), { type: 'quest_vote' as const, vote: 'success' as const });
      const card = missionCardAgc(seat.k.team, a.v.type === 'quest_vote' ? a.v.vote : undefined);
      if (!retry) seat.note({ kind: 'mission', card }, o, g, a.src);
      c.emit('actionOnMission', uuid, card);
      return;
    }
    case 'lakeTarget': {
      const valid = lakeTargetsAgc(g, seat.me.id);
      const o = seat.obs(g, 'team_select', { atLake: true });
      const a = safe(() => seat.agent.pickLakeTarget(o, valid), valid[0]);
      const pick = valid.includes(a.v) ? a.v : valid[0];
      if (!retry) seat.note({ kind: 'lake', targetId: pick, eligible: valid }, o, g, a.src);
      for (let i = 0; i < 4; i++) {
        const st = await roomState(c, uuid);
        const cur = st?.game;
        if (!cur || cur.stage !== 'checkLoyalty') break;
        const step = nextSelectStep(cur, [seatOfSid(pick)]);
        if (step === 'done') { c.emit('checkLoyalty', uuid); break; }
        c.emit('selectPlayer', uuid, step);
        await sleep(800);
      }
      return;
    }
    case 'lakeDeclare': {
      const loyalty = await c.ask<string>('getLoyalty', uuid);
      const target = g.players.findIndex((p) => p.features?.isSelected) + 1;
      const actual = loyalty === 'evil' || loyalty === 'good' ? loyalty : null;
      if (!actual || target <= 0) { seat.acted.delete(key); return; }
      seat.lake = { targetId: sidOfSeat(target), result: actual };
      const o = seat.obs(g, 'team_select', { atLake: true });
      const a = safe(() => seat.agent.declareLake(o, sidOfSeat(target), actual), actual);
      // 網站一定要宣告（不能不說）：AI 選不宣告時照實說
      const claim = a.v ?? actual;
      if (!retry) seat.note({ kind: 'declare', targetId: sidOfSeat(target), claim, actual }, o, g, a.src);
      c.emit('announceLoyalty', uuid, claim);
      return;
    }
    case 'assassinate': {
      const allEvilRoles = evilRolesAtAssassinationAgc(g, seat.k);
      const goods = g.players.map((_, i) => sidOfSeat(i + 1)).filter((id) => !(id in allEvilRoles));
      const o = seat.obs(g, 'assassination', { allEvilIds: Object.keys(allEvilRoles), allEvilRoles });
      const a = safe(() => seat.agent.act(o), { type: 'assassinate' as const, targetId: goods[0] });
      const target = a.v.type === 'assassinate' && goods.includes(a.v.targetId) ? a.v.targetId : goods[0];
      if (!retry) seat.note({ kind: 'assassinate', targetId: target }, o, g, a.src);
      for (let i = 0; i < 4; i++) {
        const st = await roomState(c, uuid);
        const cur = st?.game;
        if (!cur || cur.stage !== 'assassinate') break;
        const step = nextSelectStep(cur, [seatOfSid(target)]);
        if (step === 'done') { c.emit('assassinate', uuid, 'merlin'); break; }
        c.emit('selectPlayer', uuid, step);
        await sleep(800);
      }
      return;
    }
  }
}

/** 房裡有沒有不能同房的人（同一個帳號已經在房裡＝站長自己正在用；或站長其他帳號）。 */
let objections = 0;
let joins = 0;
let actionErrors = 0;
const ownerPresent = (st: AgcRoomState, me: Me): boolean => st.players.some((p) => (p.id === me.id) || AVOID_IDS.has(p.id));

/** 坐進一間房打一局；回傳 'played' | 'left'。 */
async function playRoom(c: Conn, me: Me, uuid: string): Promise<'played' | 'left'> {
  const ref = roomRef(uuid);
  let st = await roomState(c, uuid);
  // 站長本人（同一個帳號）坐在房裡、或聊天室有這個帳號說過話（他在這間房）→ 不去
  if (!st || st.stage !== 'created' || ownerPresent(st, me) || (st.chat ?? []).some((m) => m.userID === me.id)) { c.emit('leaveRoom', uuid); return 'left'; }
  const humans0 = st.players.length;
  if (!humansOutnumberBots(humans0, 1) || humans0 < 4 || roomSetupReason(st.options, humans0 + 1)) { c.emit('leaveRoom', uuid); return 'left'; }
  c.emit('joinGame', uuid);
  await sleep(1500);
  st = await roomState(c, uuid);
  if (!st || !st.players.some((p) => p.id === me.id)) { log(`${ref} 加入不了`); c.emit('leaveRoom', uuid); return 'left'; }
  const seenChat = new Set<string>((st.chat ?? []).map((m) => `${m.timestamp}|${m.userID}`));
  /** 自己送出的聊天（requestID）；同一個帳號、不是自己送的 → 站長本人的另一個連線也在這間房。 */
  const mine = new Set<string>();
  let ownerSession = false;
  const say = async (text: string): Promise<void> => {
    const rid = `agc-${Date.now()}-${mine.size}`;
    mine.add(text);
    await c.ask('sendMessage', uuid, text, rid);
  };
  await say(DISCLOSURE_LINE);
  joins++;
  log(`${ref} 坐下（${humans0} 個真人），已說明自己是 AI 機器人`);
  const newChats = (s: AgcRoomState): string[] => {
    const out: string[] = [];
    for (const m of s.chat ?? []) {
      const k = `${m.timestamp}|${m.userID}`;
      if (seenChat.has(k)) continue;
      seenChat.add(k);
      if (m.userID === me.id) { if (m.message && !mine.has(m.message)) ownerSession = true; continue; }
      if (m.kind !== 'sticker' && m.message) out.push(m.message);
    }
    return out;
  };
  const leaveNow = async (why: string): Promise<'left'> => {
    log(`${ref} 離開：${why}`);
    await say(LEAVE_NOW_LINE);
    c.emit('leaveGame', uuid); c.emit('leaveRoom', uuid);
    return 'left';
  };
  // 等開局（最多 15 分鐘）
  const waitUntil = Date.now() + 15 * 60_000;
  for (;;) {
    await sleep(4000);
    await c.ensure();
    st = await roomState(c, uuid);
    if (!st) return 'left';
    if (newChats(st).some((m) => isObjection(m, 'lobby'))) { objections++; return leaveNow('有人不希望機器人加入'); }
    if (ownerSession) return leaveNow('同一個帳號的另一個連線（站長本人）也在這間房');
    if (st.stage === 'started' && st.game) break;
    const humans = st.players.filter((p) => p.id !== me.id).length;
    if (!st.players.some((p) => p.id === me.id)) { log(`${ref} 座位不見了（被請出），不再回來`); c.emit('leaveRoom', uuid); return 'left'; }
    if (st.players.some((p) => AVOID_IDS.has(p.id))) return leaveNow('不能同房的帳號進來了');
    if (st.leaderID === me.id) return leaveNow('變成房主（不幫別人開局）');
    if (humans < 4) return leaveNow('真人少於 4 個');
    if (roomSetupReason(st.options, st.players.length)) return leaveNow('設定改成不是原始基本局');
    if (Date.now() > waitUntil || Date.now() > END_AT) return leaveNow('等太久沒開局');
  }
  const g0 = st.game as AgcGame;
  const why = gameSetupReason(g0, st.options);
  if (why) log(`${ref} 開局後發現不是原始基本局（${why}）：網站不讓中途離開，照常打完，不存檔`);
  const seat = new PlaySeat(me);
  seat.start(g0);
  const startedAt = new Date().toISOString();
  const joinedAt = joinedAtOf(g0);
  log(`${ref} 開局：${g0.players.length} 人，坐 ${seatOfId(g0, me.id)} 家`);
  let objected = false;
  let last = Date.now(); let lastKey = '';
  let game = g0;
  const onUpdate = (g: AgcGame): void => { if (g?.uuid === uuid || g?.uuid === game.uuid) game = g; };
  c.on('gameUpdated', onUpdate);
  while (game.stage !== ENDED_STAGE) {
    await sleep(2000);
    if (!c.connected) { await c.ensure(); c.on('gameUpdated', onUpdate); }
    const fresh = await roomState(c, uuid);
    if (fresh?.game) game = fresh.game;
    if (fresh && !objected && newChats(fresh).some((m) => isObjection(m, 'game'))) {
      objected = true;
      objections++;
      await say(LEAVE_AFTER_GAME_LINE);
      log(`${ref} 對局中有人反對：這局打完就走`);
    }
    const key = `${game.stage}|${game.history?.length ?? 0}|${game.vote}`;
    if (key !== lastKey) { lastKey = key; last = Date.now(); }
    if (Date.now() - last > 20 * 60_000) { log(`${ref} 整桌 20 分鐘沒動，放棄`); break; }
    const d = pendingDecisionAgc(game, me.id);
    if (d) { try { await act(c, uuid, seat, game, d); } catch (e) { actionErrors++; log(`動作失敗：${String(e).slice(0, 60)}`); } }
  }
  const f = finishedGame(game);
  if (f && !why) {
    const name = save(gameFile(f, { mode: 'play', roomID: uuid, startedAt, endedAt: new Date().toISOString(), joinedAt, aiSeat: seat.k.seat, decisions: seat.decisions }));
    const win = f.winner ? (f.winner === seat.k.team ? '贏' : '輸') : '沒有勝負';
    log(`${ref} 打完：${win}；${countsOf(f)}；存成 ${name}`);
  }
  await say(objected ? LEAVE_NOW_LINE : 'AI騎士：謝謝大家，我先離開 / Thanks for the game!');
  // 房主按「再來一局」時，網站會把整桌（含自己）搬進新房間，只通知還在舊房間的人：留著聽 3 分鐘，收到就離開新房間，
  // 免得新的一局有一個不會動的座位
  let moved = false;
  c.on('restartGame', (next: string) => { moved = true; c.emit('leaveGame', next); c.emit('leaveRoom', next); log(`${ref} 房主開了下一局，已退出新房間`); });
  for (let i = 0; i < 36 && !moved; i++) await sleep(5000);
  c.emit('leaveRoom', uuid);
  return f ? 'played' : 'left';
}

async function play(): Promise<void> {
  const cred = credentialsFor('avalon-game.com');
  log(credentialsLogLine(cred));
  if (!cred) { log('沒有 AVALONGAME_USERNAME／AVALONGAME_PASSWORD，play 模式不開'); return; }
  const c = new Conn();
  await c.open();
  const me = await login(c, cred.username, cred.password);
  if (!me) { c.close(); return; }
  log(`play 模式：最多 ${MAX_GAMES} 局、${HOURS} 小時`);
  const tried = new Set<string>();
  let played = 0;
  let lastLobbyLog = 0;
  while (played < MAX_GAMES && Date.now() < END_AT) {
    await c.ensure();
    const list = await rooms(c);
    const pick = list.filter((r) => joinCandidate(r) && !tried.has(r.uuid)).sort((a, b) => b.players - a.players)[0];
    if (!pick) {
      // 每 10 分鐘寫一次大廳的情況（只有數量）
      if (Date.now() - lastLobbyLog > 10 * 60_000) {
        lastLobbyLog = Date.now();
        const waiting = list.filter((r) => r.state === 'created' && !r.ai);
        const base = waiting.filter((r) => roomSetupReason(r.options, Math.max(5, r.players + 1)) === null);
        log(`大廳 ${list.length} 間：等待中 ${waiting.length} 間、其中基本局 ${base.length} 間、基本局而且有 4 人以上在等 ${base.filter((r) => r.players >= 4 && r.players <= 9).length} 間`);
      }
      await sleep(30_000);
      continue;
    }
    tried.add(pick.uuid);
    if ((await playRoom(c, me, pick.uuid)) === 'played') played++;
    await sleep(10_000);
  }
  c.close();
  log(`play 結束：坐下 ${joins} 次、打完 ${played} 局、被反對 ${objections} 次、動作錯誤 ${actionErrors} 次、網站回錯誤 ${c.serverErrors} 次`);
}

async function main(): Promise<void> {
  try {
    if (MODE === 'play') await play(); else await record();
  } catch (e) {
    log(`結束：${String((e as Error)?.message ?? e).slice(0, 80)}`);
  }
  process.exit(0);
}

if (process.argv[1] && /avalonGameCom\.ts$/.test(process.argv[1])) void main();

