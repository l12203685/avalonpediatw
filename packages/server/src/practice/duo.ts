/**
 * 雙人瓦（站長 2026-12-03：「兩個玩家各帶自己的 4 位 AI騎士 對打」）。
 *
 * 一間 10 人房：2 位真人，各帶自己的 AI騎士（我的騎士認領到的那一位；沒有就從名冊挑一位）坐 4 個座位
 * （AI騎士_{名字}_01…_04）。座位照常洗牌、10 個人的角色照常隨機發——所以不是固定兩邊對打，而是兩種打法比誰贏得多：
 * 每一局看「你這一邊（你＋你的 4 位騎士）」有幾位站在贏的陣營，並記下兩位真人之間的對戰紀錄（多局累計）。
 *
 * 這個檔案只有不碰 socket 的部分：
 *   - `DuoLobby`：邀請碼、兩位玩家、各帶哪一位騎士（記憶體；另外存一份到私人試算表，伺服器重開後邀請照樣能用，
 *     見 duoInvites.ts；對局本身照練習房一樣存）。
 *   - `summarizeDuoGame`：一局結束時兩邊各自的結果。
 *   - `DuoRecordStore`：兩位玩家之間的對戰紀錄（只存雜湊過的 id，像「我的練習局」）；正式機寫私人試算表，
 *     沒設定時放記憶體。
 *
 * 對局本身就是一間練習房（`PRACTICE-DUO-…`，practice/PracticeSessions.ts 的 `duo` 欄位）：不計戰績、不公開、
 * 機器人的每一步理由局後才看得到、兩位玩家都能按「這步怪怪的」、都會存進各自的「我的練習局」。
 */
import { createHmac, hkdfSync, randomInt } from 'crypto';
import type { Room } from '@avalon/shared';
import { a1Range, createSheetsClient, type CellValue } from '../bots/digest/sheets';
import { DEFAULT_PRACTICE_REPORT_SHEET_ID, formatTaipeiTime } from './PracticeReportWriter';
import type { PracticeHistorySheets } from './PracticeHistoryStore';
import { PRACTICE_ROOM_PREFIX } from './types';
import { scoreDuoSides, type DuoSideId } from './duoLineup';

/** 雙人瓦的房間 id：`PRACTICE-DUO-` 開頭（所以照練習房處理：不計戰績、不能觀戰、不能隨便加入）。 */
export const DUO_ROOM_PREFIX = `${PRACTICE_ROOM_PREFIX}DUO-`;
/** 每一邊帶幾位 AI騎士。 */
export const DUO_BOTS_PER_SIDE = 4;
/** 代打的機器人座位名（有真人中途離開、另一位選擇讓百科接手）。 */
export const DUO_SUBSTITUTE_NAME = 'AI騎士_百科_代打';
/** 對方那份「我的練習局」的局號 = 房間 id + 這個字尾（房主那份就是房間 id）。 */
export const DUO_GUEST_GAME_SUFFIX = '-B';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const DUO_CODE_LENGTH = 6;

export const DUO_LIMITS = Object.freeze({
  /** 同時存在的邀請（全伺服器）。 */
  maxSeries: 200,
  /** 沒有任何動作這麼久 → 收掉（房間另外照練習房的規則清）。站長 2026-12-03 裁定邀請要撐過伺服器重開，過期時間 24 小時。 */
  idleTtlMs: 24 * 60 * 60 * 1000,
});

export function isDuoRoomId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(DUO_ROOM_PREFIX);
}

/** 邀請碼的寫法（大寫、去掉空白和 #）；不像邀請碼 → null。 */
export function normalizeDuoCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().replace(/^#?duo=/i, '').replace(/\s+/g, '').toUpperCase();
  if (code.length !== DUO_CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

export function newDuoCode(rand: (max: number) => number = randomInt): string {
  let s = '';
  for (let i = 0; i < DUO_CODE_LENGTH; i++) s += CODE_ALPHABET[rand(CODE_ALPHABET.length)];
  return s;
}

export type DuoRole = 'host' | 'guest';

export interface DuoMember {
  uid: string;
  name: string;
  /** 這一邊的 4 位 AI騎士 用誰（名冊 id）。 */
  knightId: string;
  /** 我的騎士認領到、名冊裡也有的那一位（訪客、沒認領 → null）。 */
  claimedKnightId: string | null;
  /** 正式帳號（訪客不能帶自己的騎士，只能從名冊挑）。 */
  account: boolean;
  socketId: string | null;
}

export interface DuoSeries {
  code: string;
  host: DuoMember;
  guest: DuoMember | null;
  /** 現在（或上一局）的房間。 */
  roomId: string | null;
  createdAt: number;
  lastActivityAt: number;
  /** 第一局開始的時間（之後這個邀請碼只給這兩位用，別人不能再加入）；還沒開過 → null。 */
  startedAt: number | null;
  /** 這兩位之間的對戰紀錄（對方加入後讀一次，每局結束更新）。房主的角度。 */
  record: DuoRecordView | null;
}

/** 對戰紀錄（從某一位的角度：me = 這一位、them = 對方）。 */
export interface DuoRecordView {
  games: number;
  /** 我贏、對方輸。 */
  meWins: number;
  /** 對方贏、我輸。 */
  themWins: number;
  /** 兩位剛好同一個陣營（一起贏）。 */
  bothWon: number;
  /** 兩位剛好同一個陣營（一起輸）。 */
  bothLost: number;
  /** 累計：我這一邊（我＋4 位騎士）站在贏的陣營的座位數。 */
  meSeatWins: number;
  themSeatWins: number;
}

export function emptyRecordView(): DuoRecordView {
  return { games: 0, meWins: 0, themWins: 0, bothWon: 0, bothLost: 0, meSeatWins: 0, themSeatWins: 0 };
}

export function flipRecordView(v: DuoRecordView): DuoRecordView {
  return {
    games: v.games,
    meWins: v.themWins,
    themWins: v.meWins,
    bothWon: v.bothWon,
    bothLost: v.bothLost,
    meSeatWins: v.themSeatWins,
    themSeatWins: v.meSeatWins,
  };
}

/** 給某一位玩家看的雙人瓦狀態（`duo:state`）。不帶對方的帳號 id。 */
export interface DuoStateView {
  code: string;
  you: DuoRole;
  host: { name: string; knightId: string; claimedKnightId: string | null; online: boolean };
  guest: { name: string; knightId: string; claimedKnightId: string | null; online: boolean } | null;
  /** 現在（或上一局）的房間；`playing` = 還在打。 */
  roomId: string | null;
  playing: boolean;
  /** 你的角度。 */
  record: DuoRecordView | null;
  /** 房主可以按開始了嗎（不行的話 `blocker` 說為什麼）。 */
  canStart: boolean;
  blocker?: string;
}

/** 開過局的邀請碼（對方離開後）不能給別人用。 */
export const DUO_USED_INVITE_ERROR = '這個邀請已經開過局了，請對方開一個新的邀請';

export type DuoResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** 邀請、加入、換騎士（記憶體）。 */
export class DuoLobby {
  private readonly series = new Map<string, DuoSeries>();

  constructor(private readonly now: () => number = Date.now, private readonly code: () => string = () => newDuoCode()) {}

  get(code: string): DuoSeries | undefined {
    return this.series.get(code);
  }

  all(): DuoSeries[] {
    return [...this.series.values()];
  }

  size(): number {
    return this.series.size;
  }

  /** 這位玩家在哪一組（最多一組）。 */
  findByUid(uid: string): DuoSeries | undefined {
    for (const s of this.series.values()) if (s.host.uid === uid || s.guest?.uid === uid) return s;
    return undefined;
  }

  findByRoom(roomId: string): DuoSeries | undefined {
    for (const s of this.series.values()) if (s.roomId === roomId) return s;
    return undefined;
  }

  roleOf(s: DuoSeries, uid: string | undefined): DuoRole | null {
    if (!uid) return null;
    if (s.host.uid === uid) return 'host';
    if (s.guest?.uid === uid) return 'guest';
    return null;
  }

  memberOf(s: DuoSeries, uid: string | undefined): DuoMember | null {
    const role = this.roleOf(s, uid);
    return role === 'host' ? s.host : role === 'guest' ? s.guest : null;
  }

  otherOf(s: DuoSeries, uid: string | undefined): DuoMember | null {
    const role = this.roleOf(s, uid);
    return role === 'host' ? s.guest : role === 'guest' ? s.host : null;
  }

  create(host: DuoMember): DuoResult<DuoSeries> {
    if (this.series.size >= DUO_LIMITS.maxSeries) return { ok: false, error: '目前開雙人瓦的人太多，請稍後再試' };
    let code = this.code();
    for (let i = 0; this.series.has(code) && i < 20; i++) code = this.code();
    if (this.series.has(code)) return { ok: false, error: '暫時無法建立邀請，請再試一次' };
    const t = this.now();
    const s: DuoSeries = { code, host: { ...host }, guest: null, roomId: null, createdAt: t, lastActivityAt: t, startedAt: null, record: null };
    this.series.set(code, s);
    return { ok: true, value: s };
  }

  /** 對方加入（同一位再加入一次 = 重新連上）。 */
  join(code: string, guest: DuoMember): DuoResult<DuoSeries> {
    const s = this.series.get(code);
    if (!s) return { ok: false, error: '找不到這個邀請碼（可能打錯，或對方已經關掉了）' };
    if (s.host.uid === guest.uid) return { ok: false, error: '這是你自己開的雙人瓦，把邀請連結傳給對方' };
    if (s.guest && s.guest.uid !== guest.uid) return { ok: false, error: '這個雙人瓦已經有兩位玩家了' };
    if (!s.guest && s.startedAt !== null) return { ok: false, error: DUO_USED_INVITE_ERROR };
    if (!s.guest) {
      // 兩邊不能帶同一位騎士（座位名會分不出是誰的）：撞到了就先換成名冊裡別的一位，玩家可以再換。
      s.guest = { ...guest };
    } else {
      s.guest.socketId = guest.socketId;
      s.guest.name = guest.name;
    }
    s.lastActivityAt = this.now();
    return { ok: true, value: s };
  }

  /** 換自己這一邊的騎士（對局中不能換）。 */
  pick(s: DuoSeries, uid: string, knightId: string, playing: boolean): DuoResult<DuoSeries> {
    const me = this.memberOf(s, uid);
    if (!me) return { ok: false, error: '你不在這個雙人瓦裡' };
    if (playing) return { ok: false, error: '對局中不能換騎士，打完再換' };
    const other = this.otherOf(s, uid);
    if (other && other.knightId === knightId) return { ok: false, error: '對方已經帶了這位騎士，請換一位' };
    me.knightId = knightId;
    s.lastActivityAt = this.now();
    return { ok: true, value: s };
  }

  /** 對方離開（房主還在，邀請碼照樣能用）；房主離開 → 整組收掉。回傳被收掉的那一組（給呼叫的人通知另一位）。 */
  leave(s: DuoSeries, uid: string): 'closed' | 'guest-left' | null {
    const role = this.roleOf(s, uid);
    if (role === 'host') {
      this.series.delete(s.code);
      return 'closed';
    }
    if (role === 'guest') {
      s.guest = null;
      s.record = null;
      s.lastActivityAt = this.now();
      return 'guest-left';
    }
    return null;
  }

  delete(code: string): void {
    this.series.delete(code);
  }

  /**
   * 伺服器重開後從存檔接回一組（duoInvites.ts）。過期的、已經有同一碼的、太多組 → null。
   * 存檔裡沒有 socket（兩位都要重新連上）、對戰紀錄另外讀。
   */
  restore(stored: Omit<DuoSeries, 'record'>): DuoSeries | null {
    if (this.series.has(stored.code)) return this.series.get(stored.code) ?? null;
    if (this.now() - stored.lastActivityAt > DUO_LIMITS.idleTtlMs) return null;
    if (this.series.size >= DUO_LIMITS.maxSeries) return null;
    const s: DuoSeries = {
      ...stored,
      host: { ...stored.host, socketId: null },
      guest: stored.guest ? { ...stored.guest, socketId: null } : null,
      record: null,
    };
    this.series.set(s.code, s);
    return s;
  }

  touch(s: DuoSeries): void {
    s.lastActivityAt = this.now();
  }

  /** 太久沒動的（不含還在打的那幾組；`playing` 由呼叫的人判斷）。 */
  expired(playing: (s: DuoSeries) => boolean): DuoSeries[] {
    const t = this.now();
    return this.all().filter((s) => !playing(s) && t - s.lastActivityAt > DUO_LIMITS.idleTtlMs);
  }
}

/** 兩邊的騎士一樣時，給對方換一位（名冊順序裡第一位不一樣的）。 */
export function distinctKnight(wanted: string, taken: string, roster: readonly string[]): string {
  if (wanted !== taken) return wanted;
  return roster.find((id) => id !== taken) ?? wanted;
}

// ─── 一局的結果 ─────────────────────────────────────────────────────────

/** 房間裡記著的雙人瓦資訊（PracticeSession.duo；跟著伺服器暫存存起來）。 */
export interface PracticeDuoInfo {
  code: string;
  hostId: string;
  guestId: string;
  hostKnight: string;
  guestKnight: string;
  /** 各自那 4 位騎士的機器人 id。 */
  hostBots: string[];
  guestBots: string[];
  /** 對方按過「這步怪怪的」的步驟（房主的在 session.flaggedEntryIds）。 */
  guestFlagged: number[];
  /** 對方那份「我的練習局」的讀取碼。 */
  guestHistoryToken?: string;
  /** 中途離開的真人（還沒回來）。 */
  away: string[];
  /** 改由百科代打的座位（原本是真人；id 不變）。 */
  replaced: string[];
}

export interface DuoSideSummary {
  /** 1-based。 */
  humanSeat: number;
  knightId: string;
  knightName: string;
  botSeats: number[];
  humanTeam: 'good' | 'evil' | null;
  humanWon: boolean;
  /** 這一邊 5 個座位裡有幾位是正義／邪惡、幾位站在贏的陣營。 */
  good: number;
  evil: number;
  seatsWon: number;
  /** 真人中途離開、改由百科代打。 */
  replaced: boolean;
}

/** 一局的雙人瓦結果，從某一位的角度（me = 看的人）。 */
export interface DuoGameSummary {
  winner: 'good' | 'evil' | null;
  me: DuoSideSummary;
  them: DuoSideSummary;
  /** me = 我贏對方輸；them = 對方贏我輸；both-won／both-lost = 同陣營；none = 沒有結果。 */
  headToHead: 'me' | 'them' | 'both-won' | 'both-lost' | 'none';
  /** 有人中途離開 → 不算進對戰紀錄。 */
  counted: boolean;
}

/** 一局結束：兩邊各自的結果（`viewer` 的角度）。座位的計分和擂台 5 對 5 同一份（duoLineup.ts `scoreDuoSides`）。 */
export function summarizeDuoGame(
  room: Room,
  info: PracticeDuoInfo,
  viewer: string,
  knightName: (id: string) => string,
): DuoGameSummary {
  const winner: 'good' | 'evil' | null = room.evilWins === true ? 'evil' : room.evilWins === false ? 'good' : null;
  const ids = Object.keys(room.players);
  const hostSeats = new Set([info.hostId, ...info.hostBots]);
  const guestSeats = new Set([info.guestId, ...info.guestBots]);
  const seatSide = ids.map((id): DuoSideId | null => (hostSeats.has(id) ? 'A' : guestSeats.has(id) ? 'B' : null));
  const seatTeam = ids.map((id) => { const t = room.players[id]?.team; return t === 'good' || t === 'evil' ? t : null; });
  const score = scoreDuoSides(seatSide, seatTeam, winner);
  const side = (sideId: DuoSideId, humanId: string, bots: readonly string[], knightId: string): DuoSideSummary => {
    const humanTeam = seatTeam[ids.indexOf(humanId)] ?? null;
    const s = score[sideId];
    return {
      humanSeat: ids.indexOf(humanId) + 1,
      knightId,
      knightName: knightName(knightId),
      botSeats: bots.map((id) => ids.indexOf(id) + 1).filter((n) => n > 0).sort((a, b) => a - b),
      humanTeam,
      humanWon: winner !== null && humanTeam === winner,
      good: s.good,
      evil: s.evil,
      seatsWon: s.seatsWon,
      replaced: info.replaced.includes(humanId),
    };
  };
  const host = side('A', info.hostId, info.hostBots, info.hostKnight);
  const guest = side('B', info.guestId, info.guestBots, info.guestKnight);
  const viewerIsGuest = viewer === info.guestId;
  const me = viewerIsGuest ? guest : host;
  const them = viewerIsGuest ? host : guest;
  const counted = winner !== null && info.replaced.length === 0;
  let headToHead: DuoGameSummary['headToHead'] = 'none';
  if (winner !== null) {
    if (me.humanWon && !them.humanWon) headToHead = 'me';
    else if (!me.humanWon && them.humanWon) headToHead = 'them';
    else headToHead = me.humanWon ? 'both-won' : 'both-lost';
  }
  return { winner, me, them, headToHead, counted };
}

/** 一局加進對戰紀錄（房主的角度）。 */
export function addGameToRecord(view: DuoRecordView, hostView: DuoGameSummary): DuoRecordView {
  const next = { ...view };
  if (!hostView.counted) return next;
  next.games += 1;
  if (hostView.headToHead === 'me') next.meWins += 1;
  else if (hostView.headToHead === 'them') next.themWins += 1;
  else if (hostView.headToHead === 'both-won') next.bothWon += 1;
  else if (hostView.headToHead === 'both-lost') next.bothLost += 1;
  next.meSeatWins += hostView.me.seatsWon;
  next.themSeatWins += hostView.them.seatsWon;
  return next;
}

// ─── 對戰紀錄（一組兩位玩家一列） ─────────────────────────────────────────

/** 存下來的一組：甲、乙是兩位玩家雜湊過的 id 照字母排（跟誰是房主無關）。 */
export interface DuoPairRecord {
  pairKey: string;
  aKey: string;
  bKey: string;
  /** 甲的角度。 */
  view: DuoRecordView;
  updatedAt: number;
}

export interface DuoRecordStore {
  /** 某一位玩家（帳號 id）→ 存的時候用的雜湊。 */
  personKey(uid: string): string;
  get(aUid: string, bUid: string): Promise<DuoRecordView | null>;
  /** 加一局（`hostView` = 房主角度的結果）；回傳加完之後房主角度的紀錄。 */
  add(hostUid: string, guestUid: string, hostView: DuoGameSummary): Promise<DuoRecordView>;
}

function orient(store: Pick<DuoRecordStore, 'personKey'>, aUid: string, bUid: string): { aKey: string; bKey: string; flipped: boolean; pairKey: string } {
  const ka = store.personKey(aUid);
  const kb = store.personKey(bUid);
  const flipped = ka > kb;
  const [first, second] = flipped ? [kb, ka] : [ka, kb];
  return { aKey: first, bKey: second, flipped, pairKey: `${first}:${second}`.slice(0, 80) };
}

export function deriveDuoKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.from('avalonpediatw-duo-record'), Buffer.from('v1'), 32));
}

/** 記憶體版（測試、或伺服器沒有試算表時；重開就沒了）。 */
export class MemoryDuoRecordStore implements DuoRecordStore {
  readonly rows = new Map<string, DuoPairRecord>();

  constructor(private readonly key: Buffer = deriveDuoKey('duo-memory'), private readonly now: () => number = Date.now) {}

  personKey(uid: string): string {
    return createHmac('sha256', this.key).update(`person:${uid}`, 'utf8').digest('hex').slice(0, 24);
  }

  async get(aUid: string, bUid: string): Promise<DuoRecordView | null> {
    const o = orient(this, aUid, bUid);
    const row = this.rows.get(o.pairKey);
    if (!row) return null;
    return o.flipped ? flipRecordView(row.view) : { ...row.view };
  }

  async add(hostUid: string, guestUid: string, hostView: DuoGameSummary): Promise<DuoRecordView> {
    const o = orient(this, hostUid, guestUid);
    const old = this.rows.get(o.pairKey);
    const hostRecord = addGameToRecord(old ? (o.flipped ? flipRecordView(old.view) : old.view) : emptyRecordView(), hostView);
    this.rows.set(o.pairKey, { pairKey: o.pairKey, aKey: o.aKey, bKey: o.bKey, view: o.flipped ? flipRecordView(hostRecord) : hostRecord, updatedAt: this.now() });
    return hostRecord;
  }
}

export const DUO_RECORD_TAB = '雙人瓦對戰紀錄';
export const DUO_RECORD_HEADER = [
  '甲（雜湊）', '乙（雜湊）', '局數', '甲贏乙輸', '乙贏甲輸', '同陣營都贏', '同陣營都輸', '甲那一邊座位贏', '乙那一邊座位贏', '更新時間(+08)',
];

/**
 * 私人試算表版：跟「我的練習局」同一份試算表，多一個分頁「雙人瓦對戰紀錄」，一組兩位玩家一列（只有雜湊過的 id 和數字）。
 * 讀寫失敗不擋遊戲：記憶體裡照樣累計，下次寫入再補。
 */
export class SheetsDuoRecordStore implements DuoRecordStore {
  private readonly memory: MemoryDuoRecordStore;
  private rows: Map<string, { row: number; rec: DuoPairRecord }> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly sheets: Pick<PracticeHistorySheets, 'listTabs' | 'addTab' | 'readValues' | 'updateValues' | 'appendValues'>, private readonly key: Buffer, private readonly now: () => number = Date.now) {
    this.memory = new MemoryDuoRecordStore(key, now);
  }

  personKey(uid: string): string {
    return this.memory.personKey(uid);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async load(): Promise<Map<string, { row: number; rec: DuoPairRecord }>> {
    if (this.rows) return this.rows;
    const tabs = await this.sheets.listTabs();
    if (!tabs.some((t) => t.title === DUO_RECORD_TAB)) {
      await this.sheets.addTab(DUO_RECORD_TAB, { frozenRows: 1, columns: DUO_RECORD_HEADER.length + 1 });
      await this.sheets.updateValues(a1Range(DUO_RECORD_TAB, 'A1:J1'), [DUO_RECORD_HEADER]);
    }
    const values = await this.sheets.readValues(a1Range(DUO_RECORD_TAB, 'A2:J'));
    const map = new Map<string, { row: number; rec: DuoPairRecord }>();
    values.forEach((cells, i) => {
      if (!Array.isArray(cells)) return;
      const aKey = typeof cells[0] === 'string' ? cells[0] : '';
      const bKey = typeof cells[1] === 'string' ? cells[1] : '';
      if (!aKey || !bKey) return;
      const n = (j: number): number => { const v = Number(cells[j]); return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0; };
      const pairKey = `${aKey}:${bKey}`.slice(0, 80);
      map.set(pairKey, {
        row: i + 2,
        rec: {
          pairKey, aKey, bKey, updatedAt: 0,
          view: { games: n(2), meWins: n(3), themWins: n(4), bothWon: n(5), bothLost: n(6), meSeatWins: n(7), themSeatWins: n(8) },
        },
      });
    });
    this.rows = map;
    return map;
  }

  get(aUid: string, bUid: string): Promise<DuoRecordView | null> {
    return this.serial(async () => {
      const o = orient(this, aUid, bUid);
      try {
        const found = (await this.load()).get(o.pairKey);
        if (found) this.memory.rows.set(o.pairKey, found.rec);
      } catch (err) {
        console.warn(`[duo] record read failed: ${err instanceof Error ? err.name : 'unknown'}`);
      }
      return this.memory.get(aUid, bUid);
    });
  }

  add(hostUid: string, guestUid: string, hostView: DuoGameSummary): Promise<DuoRecordView> {
    return this.serial(async () => {
      const o = orient(this, hostUid, guestUid);
      try {
        const found = (await this.load()).get(o.pairKey);
        if (found && !this.memory.rows.has(o.pairKey)) this.memory.rows.set(o.pairKey, found.rec);
      } catch {
        // 讀不到：照記憶體裡的累計
      }
      const hostRecord = await this.memory.add(hostUid, guestUid, hostView);
      if (!hostView.counted) return hostRecord;
      const rec = this.memory.rows.get(o.pairKey);
      if (!rec) return hostRecord;
      const v = rec.view;
      const cells: CellValue[] = [rec.aKey, rec.bKey, v.games, v.meWins, v.themWins, v.bothWon, v.bothLost, v.meSeatWins, v.themSeatWins, formatTaipeiTime(this.now())];
      try {
        const rows = await this.load();
        const existing = rows.get(o.pairKey);
        if (existing) {
          await this.sheets.updateValues(a1Range(DUO_RECORD_TAB, `A${existing.row}:J${existing.row}`), [cells]);
          existing.rec = rec;
        } else {
          await this.sheets.appendValues(a1Range(DUO_RECORD_TAB, 'A1:J1'), [cells]);
          const last = [...rows.values()].reduce((m, r) => Math.max(m, r.row), 1);
          rows.set(o.pairKey, { row: last + 1, rec });
        }
      } catch (err) {
        this.rows = null; // 下次重讀
        console.warn(`[duo] record not saved: ${err instanceof Error ? err.name : 'unknown'}`);
      }
      return hostRecord;
    });
  }
}

/** 照環境變數建：有試算表（同「我的練習局」）就寫試算表，不然放記憶體。 */
export function createDuoRecordStore(env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): DuoRecordStore {
  const secret = env.JWT_SECRET ?? '';
  const own = (env.PRACTICE_HISTORY_SHEET_ID ?? '').trim();
  const practice = (env.PRACTICE_REPORT_SHEET_ID ?? '').trim();
  if (!secret || own.toLowerCase() === 'off') return new MemoryDuoRecordStore(deriveDuoKey(secret || 'duo-memory'));
  const sheetId = own || (practice && practice.toLowerCase() !== 'off' ? practice : DEFAULT_PRACTICE_REPORT_SHEET_ID);
  const { client } = createSheetsClient(sheetId, env.GOOGLE_SERVICE_ACCOUNT_JSON, fetchImpl);
  if (!client) return new MemoryDuoRecordStore(deriveDuoKey(secret));
  return new SheetsDuoRecordStore(client, deriveDuoKey(secret));
}
