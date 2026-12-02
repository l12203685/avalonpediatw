/**
 * avalon-game.com（開源 MIT：github.com/Razdva122/avalon）Socket.IO 狀態 ⇄ 百科 AI（HeuristicAgent）的轉接層。
 *
 * 純函式（不連網路）；scripts/avalonGameCom.ts（旁觀記錄員、下場玩）用。單元測試：src/__tests__/AvalonGameAdapter.test.ts
 * （假資料，不含任何真人暱稱）。照 scripts/signageAdapter.ts 的寫法。
 *
 * 網站送來的資料（伺服器事件 gameUpdated／roomUpdated，joinRoom 的回覆）：
 *   - room：roomID、players[{ id }]（只有使用者 id，沒有暱稱）、options（角色數量、配件、規則開關）、chat、game。
 *   - game（VisualGameState）：stage（selectTeam／votingForTeam／onMission／checkLoyalty／announceLoyalty／assassinate／end）、
 *     players[{ id, index, role（自己看得到的身分；看不到是 'unknown'，梅林／紅方看到紅方是 'evil'，派西看到 'mysteryWizard'）,
 *     features{ isLeader, isSelected, isSent, waitForAction, ladyOfLake, isAssassin } }]、
 *     history（做完的投票、任務、湖、刺殺；局結束後全部公開，含每個人的任務牌）、settings.roles、timer。
 *   - 座號：players 陣列的順序（1 起算，第 10 家寫 0家），整局固定；隊長照這個順序輪。
 *
 * 和百科規則的差異（照網站）：沒有固定的刺客牌——三藍時伺服器從紅方隨機挑一位當刺客（features.isAssassin）；
 * 第 5 次提議是強制局（不投票直接出任務）；湖的宣告一定要選好或壞（不能不宣告）。
 */
import { createHash } from 'node:crypto';
import type { Role } from '@avalon/shared';
import type { LakePublicRecord, PlayerObservation, PrivateLakeResult, QuestRecord, VoteRecord } from '../src/ai/types';
import { seatZh, type AiDecision, type AiGameLake, type AiGameMission, type AiGameProposal, type AiGameSeat, type AiGameTrace, type Camp } from '../src/services/aiGameTrace';
import { EVIL_COUNT, baseGameSetupReason, isEvilBaseRole, type BaseRole } from './externalSiteRules';

// ── 網站資料（只取用得到的欄位）──────────────────────────────────────────────────────────
export type AgcVoteOption = 'approve' | 'reject';
export interface AgcPlayerFeatures {
  isLeader?: boolean; isSelected?: boolean; isSent?: boolean; waitForAction?: boolean;
  ladyOfLake?: 'has' | 'active' | 'used'; isAssassin?: boolean; [k: string]: unknown;
}
export interface AgcPlayer { index: number; id: string; role: string; features: AgcPlayerFeatures }
export interface AgcVoteHistory {
  type: 'vote'; index: number; result: AgcVoteOption; leaderID: string; team: { id: string }[]; forced: boolean; anonymous: boolean;
  votes: { playerID: string; value: AgcVoteOption | 'unvoted'; onMission?: boolean }[] | { approve: number; reject: number };
}
export interface AgcMissionHistory {
  type: 'mission'; index: number; leaderID?: string; hidden?: boolean;
  actions?: { playerID: string; value?: 'success' | 'fail' }[]; result?: 'success' | 'fail'; fails?: number;
}
export interface AgcCheckHistory { type: 'checkLoyalty'; validatorID: string; inspectedID: string }
export interface AgcAnnounceHistory { type: 'announceLoyalty'; announcerID: string; targetID: string; announced: string; actual?: string }
export interface AgcAssassinateHistory { type: 'assassinate'; result: 'hit' | 'miss'; assassinID: string; assassinateType: string; killedIDs: string[] }
export type AgcHistory = AgcVoteHistory | AgcMissionHistory | AgcCheckHistory | AgcAnnounceHistory | AgcAssassinateHistory | { type: string };
export interface AgcTimer { active?: boolean; endTime?: number; durationSeconds?: number; stage?: string; playerID?: string }
export interface AgcGame {
  uuid: string; stage: string; vote: number; mission: number;
  result?: { winner?: Camp; reason: string };
  settings: { total: number; roles: { good: string[]; evil: string[] } };
  missionState: { players: number; failsRequired: number; result?: 'success' | 'fail'; fails?: number }[];
  history: AgcHistory[]; players: AgcPlayer[];
  addonsData?: Record<string, unknown>; features?: Record<string, unknown>; timer?: AgcTimer;
}
export interface AgcOptions {
  roles?: Record<string, number | undefined>; addons?: Record<string, boolean | undefined>; features?: Record<string, unknown>;
}
export interface AgcRoomInfo { uuid: string; state: 'created' | 'started' | 'locked'; players: number; ai?: boolean; options?: AgcOptions; result?: { winner?: Camp; reason: string }; startAt?: string; createAt?: string }
export interface AgcChat { userID?: string; message?: string; timestamp?: number; kind?: string; id?: string }
export interface AgcRoomState {
  roomID: string; stage: 'created' | 'locked' | 'started'; leaderID?: string; players: { id: string }[];
  options?: AgcOptions; chat?: AgcChat[]; game?: AgcGame; archived?: boolean; ai?: unknown; startAt?: string;
}

export const ENDED_STAGE = 'end';

// ── 角色與基本局檢查 ───────────────────────────────────────────────────────────────────
/** 網站角色名 → 原始基本局角色。網站沒有刺客牌（三藍時從紅方隨機挑），其餘基本局角色同名，忠臣是 servant。 */
export const AGC_ROLE: Readonly<Record<string, BaseRole>> = {
  merlin: 'merlin', percival: 'percival', servant: 'loyal', morgana: 'morgana', mordred: 'mordred', oberon: 'oberon', minion: 'minion',
};
/** 基本局以外、但不影響規則的開關（顯示座號、找人、計時）。 */
const HARMLESS_FEATURES = new Set(['displayIndex', 'lookingForPlayers', 'useCustomTimer', 'timerDurations']);

/** 房間設定開了哪些配件／特殊規則（湖以外都會讓它不是基本局）。 */
export function extrasOf(options: AgcOptions | undefined): string[] {
  const addons = Object.entries(options?.addons ?? {}).filter(([, v]) => v).map(([k]) => k);
  const feats = Object.entries(options?.features ?? {}).filter(([k, v]) => v && !HARMLESS_FEATURES.has(k)).map(([k]) => k);
  return [...addons, ...feats];
}

/** 大廳上的房間設定 → 完整角色清單（網站用忠臣、爪牙補滿標準人數）。 */
export function rolesFromOptions(options: AgcOptions | undefined, players: number): string[] {
  const roles: string[] = [];
  for (const [name, n] of Object.entries(options?.roles ?? {})) for (let i = 0; i < (n ?? 0); i++) roles.push(name);
  const evilWant = EVIL_COUNT[players] ?? 0;
  const evilHave = roles.filter((r) => AGC_ROLE[r] ? isEvilBaseRole(AGC_ROLE[r]) : /evil|witch|brute|lunatic|trickster|revealer|wraith/i.test(r)).length;
  for (let i = evilHave; i < evilWant; i++) roles.push('minion');
  while (roles.length < players) roles.push('servant');
  return roles;
}

/** 大廳上的房間能不能收（原始基本局；不行時回傳原因）。`players`：要用的人數（等待中的房間＝加入後的人數）。 */
export function roomSetupReason(options: AgcOptions | undefined, players: number): string | null {
  return baseGameSetupReason({ players, roles: rolesFromOptions(options, players), extras: extrasOf(options) }, AGC_ROLE);
}

/** 開局後的設定（settings.roles 是實際發的牌）＋房間的配件開關。 */
export function gameSetupReason(game: AgcGame, options: AgcOptions | undefined): string | null {
  const roles = [...(game.settings?.roles?.good ?? []), ...(game.settings?.roles?.evil ?? [])];
  const extras = extrasOf(options);
  for (const p of game.players ?? []) if (p.features?.excalibur) extras.push('excalibur');
  return baseGameSetupReason({ players: game.players?.length ?? 0, roles, extras }, AGC_ROLE);
}

/** 百科角色（AI 用）；不是基本局的角色回傳 null。 */
export const roleOfAgc = (name: string): Role | null => (AGC_ROLE[name] ?? null) as Role | null;

/** 實際發的牌 → AI 的 lobbyRoles（網站沒有刺客牌，照實給；百科 AI 在沒有刺客時由莫德雷德／莫甘娜／爪牙刺殺）。 */
export function lobbyRolesOfGame(game: AgcGame): Role[] {
  return [...(game.settings?.roles?.good ?? []), ...(game.settings?.roles?.evil ?? [])].map((r) => (AGC_ROLE[r] ?? 'loyal') as Role);
}

// ── 座號 ──────────────────────────────────────────────────────────────────────────────
/** 座號（1 起算，players 陣列的順序）；不在桌上回傳 0。 */
export const seatOfId = (game: Pick<AgcGame, 'players'>, id: string | undefined): number => (id ? game.players.findIndex((p) => p.id === id) + 1 : 0);
export const sidOfSeat = (seat: number): string => `S${seat}`;
export const seatOfSid = (sid: string): number => Number(sid.slice(1));
export const idOfSeat = (game: Pick<AgcGame, 'players'>, seat: number): string | undefined => game.players[seat - 1]?.id;
const sidOf = (game: Pick<AgcGame, 'players'>, id: string): string => sidOfSeat(seatOfId(game, id));
export const allSids = (game: Pick<AgcGame, 'players'>): string[] => game.players.map((_, i) => sidOfSeat(i + 1));

/** 局末：使用者 id 不留，只留座號。 */
const isVote = (h: AgcHistory): h is AgcVoteHistory => h.type === 'vote';
const isMission = (h: AgcHistory): h is AgcMissionHistory => h.type === 'mission';
const isCheck = (h: AgcHistory): h is AgcCheckHistory => h.type === 'checkLoyalty';
const isAnnounce = (h: AgcHistory): h is AgcAnnounceHistory => h.type === 'announceLoyalty';
const isAssassinate = (h: AgcHistory): h is AgcAssassinateHistory => h.type === 'assassinate';

// ── 公開紀錄 ──────────────────────────────────────────────────────────────────────────
export interface AgcPublicHistory { votes: VoteRecord[]; quests: QuestRecord[]; lakes: LakePublicRecord[] }

const claimOf = (announced: string | undefined): Camp | null => {
  if (announced === 'good' || announced === 'evil') return announced;
  const r = announced ? AGC_ROLE[announced] : undefined;
  return r ? (isEvilBaseRole(r) ? 'evil' : 'good') : null;
};

/**
 * 歷史 → AI 的投票、任務、湖（座位 id 'S1'…）。網站只放做完的投票（進行中的那次不在歷史裡）。
 * 匿名投票（局中只有贊成／反對票數）的那幾次，每個人的票記不到：votes 留空物件。
 */
export function publicHistory(game: AgcGame): AgcPublicHistory {
  const votes: VoteRecord[] = [];
  const quests: QuestRecord[] = [];
  const lakes: LakePublicRecord[] = [];
  let done = 0;
  let pendingCheck: AgcCheckHistory | null = null;
  const ids = allSids(game);
  for (const h of game.history ?? []) {
    if (isVote(h)) {
      const per: Record<string, boolean> = {};
      if (Array.isArray(h.votes)) for (const v of h.votes) per[sidOf(game, v.playerID)] = h.forced ? true : v.value === 'approve';
      else if (h.forced) for (const id of ids) per[id] = true;
      votes.push({ round: done + 1, attempt: h.index + 1, leader: sidOf(game, h.leaderID), team: h.team.map((t) => sidOf(game, t.id)), approved: h.result === 'approve', votes: per });
    } else if (isMission(h)) {
      done = h.index + 1;
      const fails = h.fails ?? (h.actions ?? []).filter((a) => a.value === 'fail').length;
      quests.push({ round: h.index + 1, team: (h.actions ?? []).map((a) => sidOf(game, a.playerID)), result: h.result === 'fail' ? 'fail' : 'success', failCount: fails });
    } else if (isCheck(h)) {
      pendingCheck = h;
    } else if (isAnnounce(h)) {
      const claim = claimOf(h.announced);
      lakes.push({ round: done, holderId: sidOf(game, h.announcerID), targetId: sidOf(game, h.targetID), declaredClaim: claim ?? 'none' });
      pendingCheck = null;
    }
  }
  void pendingCheck;
  return { votes, quests, lakes };
}

/** 自己湖到的結果：歷史裡自己宣告過的那幾次（actual 只給持湖者），加上剛問到、還沒宣告的那次（getLoyalty 的回覆）。 */
export function myLakeResults(game: AgcGame, myId: string, pending?: { targetId: string; result: Camp } | null): PrivateLakeResult[] {
  const out: PrivateLakeResult[] = [];
  let done = 0;
  for (const h of game.history ?? []) {
    if (isMission(h)) done = h.index + 1;
    if (isAnnounce(h) && h.announcerID === myId) {
      const actual = claimOf(h.actual);
      if (actual) out.push({ round: done, targetId: sidOf(game, h.targetID), result: actual });
    }
  }
  if (pending && !out.some((m) => m.round === done)) out.push({ round: done, targetId: pending.targetId, result: pending.result });
  return out;
}

// ── 夜晚資訊 ──────────────────────────────────────────────────────────────────────────
export interface AgcKnowledge {
  me: string; seat: number; role: Role; team: Camp; knownEvils: string[]; knownWizards: string[] | undefined;
  /** 角色是基本局以外的（不應該發生：開局前就會略過這種房間）。 */
  unsupported: boolean;
}

/**
 * 自己畫面上的身分 → 夜晚資訊：梅林看到紅方（莫德雷德除外）是 'evil'、紅方看到隊友（奧伯倫除外）是 'evil'、
 * 派西維爾看到梅林＋莫甘娜是 'mysteryWizard'；忠臣、奧伯倫什麼都看不到。
 */
export function readKnowledgeAgc(game: AgcGame, myId: string): AgcKnowledge {
  const seat = seatOfId(game, myId);
  const mine = game.players[seat - 1];
  const base = AGC_ROLE[mine?.role ?? ''];
  const role = (base ?? 'loyal') as Role;
  const team: Camp = base && isEvilBaseRole(base) ? 'evil' : 'good';
  const others = game.players.map((p, i) => ({ p, sid: sidOfSeat(i + 1) })).filter(({ p }) => p.id !== myId);
  const isRed = (v: string): boolean => v === 'evil' || (AGC_ROLE[v] !== undefined && isEvilBaseRole(AGC_ROLE[v]));
  let knownEvils: string[] = [];
  let knownWizards: string[] | undefined;
  if (role === 'percival') knownWizards = others.filter(({ p }) => p.role === 'mysteryWizard' || p.role === 'merlin' || p.role === 'morgana').map((x) => x.sid);
  else if (role === 'merlin' || (team === 'evil' && role !== 'oberon')) knownEvils = others.filter(({ p }) => isRed(p.role)).map((x) => x.sid);
  return { me: sidOfSeat(seat), seat, role, team, knownEvils, knownWizards, unsupported: !base };
}

/** 刺殺階段：網站把紅方的角色公開給所有人 → 座位 → 角色（含自己）。 */
export function evilRolesAtAssassinationAgc(game: AgcGame, k: Pick<AgcKnowledge, 'me' | 'role' | 'team'>): Record<string, Role> {
  const out: Record<string, Role> = k.team === 'evil' ? { [k.me]: k.role } : {};
  game.players.forEach((p, i) => {
    const r = AGC_ROLE[p.role];
    if (r && isEvilBaseRole(r)) out[sidOfSeat(i + 1)] = r as Role;
    else if (p.role === 'evil') out[sidOfSeat(i + 1)] ??= 'minion';
  });
  return out;
}

// ── 現在輪到我做什麼 ────────────────────────────────────────────────────────────────────
export type AgcDecision = 'team' | 'vote' | 'mission' | 'lakeTarget' | 'lakeDeclare' | 'assassinate';

export function pendingDecisionAgc(game: AgcGame, myId: string): AgcDecision | null {
  const me = game.players.find((p) => p.id === myId);
  if (!me || game.stage === ENDED_STAGE || game.result) return null;
  const f = me.features ?? {};
  switch (game.stage) {
    case 'selectTeam': return f.isLeader ? 'team' : null;
    case 'votingForTeam': return f.waitForAction ? 'vote' : null;
    case 'onMission': return f.waitForAction && f.isSent ? 'mission' : null;
    case 'checkLoyalty': return f.ladyOfLake === 'active' ? 'lakeTarget' : null;
    case 'announceLoyalty': return f.ladyOfLake === 'active' && f.waitForAction ? 'lakeDeclare' : null;
    case 'assassinate': return f.isAssassin && f.waitForAction ? 'assassinate' : null;
  }
  return null;
}

/** 現在這次提議要派幾個人。 */
export const teamSizeOf = (game: AgcGame): number => game.missionState?.[game.mission]?.players ?? 0;

/**
 * 派隊（或湖、刺殺選人）：網站的 selectPlayer 是「點一下切換」，一次一個動作。回傳下一個要點的使用者 id；
 * 選好了回傳 'done'（派隊＝按 sentSelectedPlayers；湖＝checkLoyalty；刺殺＝assassinate）。
 */
export function nextSelectStep(game: AgcGame, wantSeats: readonly number[]): string | 'done' {
  const want = new Set(wantSeats);
  const extra = game.players.find((p, i) => p.features?.isSelected && !want.has(i + 1));
  if (extra) return extra.id;
  const missing = game.players.find((p, i) => !p.features?.isSelected && want.has(i + 1));
  return missing ? missing.id : 'done';
}

/** 可以湖的人：不是自己、沒拿過湖（features.ladyOfLake 沒有值）。 */
export function lakeTargetsAgc(game: AgcGame, myId: string): string[] {
  return game.players.map((p, i) => ({ p, sid: sidOfSeat(i + 1) })).filter(({ p }) => p.id !== myId && !p.features?.ladyOfLake).map((x) => x.sid);
}

/** 任務牌：藍方一律成功；紅方照 AI。 */
export const missionCardAgc = (team: Camp, agentVote: 'success' | 'fail' | undefined): 'success' | 'fail' => (team === 'good' ? 'success' : agentVote === 'fail' ? 'fail' : 'success');

/** 現在這一步還剩幾毫秒（網站有開計時才有；沒開時回傳 null）。 */
export function msLeft(game: AgcGame, now: number): number | null {
  const t = game.timer;
  if (!t?.active || typeof t.endTime !== 'number') return null;
  return t.endTime - now;
}

/**
 * 輪到自己時等多久再動作（像真人，但一定在時限內）：派隊多等一點讓大家討論（最多 20 秒），其他 2–4 秒；
 * 有計時時最晚在時限前 6 秒、而且不超過剩餘時間的一半。
 */
export function actDelayMs(d: AgcDecision, left: number | null, rand = Math.random()): number {
  const want = d === 'team' ? 8000 + rand * 12000 : d === 'assassinate' ? 10000 + rand * 10000 : 2000 + rand * 2000;
  if (left === null) return Math.round(want);
  return Math.max(0, Math.round(Math.min(want, left / 2, left - 6000)));
}

export function buildObservationAgc(
  k: AgcKnowledge, game: AgcGame, hist: AgcPublicHistory, myLake: PrivateLakeResult[], phase: PlayerObservation['gamePhase'],
  lobbyRoles: Role[], extra: Partial<PlayerObservation> = {},
): PlayerObservation {
  const round = Math.min(5, hist.quests.length + 1);
  const leader = game.players.findIndex((p) => p.features?.isLeader);
  return {
    myPlayerId: k.me, myRole: k.role, myTeam: k.team, playerCount: game.players.length, allPlayerIds: allSids(game),
    knownEvils: k.knownEvils, knownWizards: k.knownWizards,
    currentRound: round, currentLeader: leader >= 0 ? sidOfSeat(leader + 1) : k.me,
    failCount: hist.votes.filter((v) => v.round === round && !v.approved).length,
    questResults: hist.quests.map((q) => q.result), gamePhase: phase,
    voteHistory: hist.votes, questHistory: hist.quests,
    proposedTeam: game.players.map((p, i) => (p.features?.isSent ? sidOfSeat(i + 1) : '')).filter(Boolean),
    lakeHistory: hist.lakes, myLakeResults: myLake,
    evilCount: lobbyRoles.filter((r) => isEvilBaseRole(r as BaseRole)).length, lobbyRoles,
    ...extra,
  };
}

// ── 局末 → 牌譜（compact record）與 trace ─────────────────────────────────────────────
/** 中文角色名（同百科牌譜：梅林、派西維爾、忠臣、刺客、莫甘娜、莫德雷德、奧伯倫、爪牙）。 */
export const ROLE_ZH: Readonly<Record<BaseRole, string>> = {
  merlin: '梅林', percival: '派西維爾', loyal: '忠臣', assassin: '刺客', morgana: '莫甘娜', mordred: '莫德雷德', oberon: '奧伯倫', minion: '爪牙',
};
const d = (seat: number): string => (seat === 10 ? '0' : String(seat));
const digits = (seats: Iterable<number>): string => [...seats].sort((a, b) => a - b).map(d).join('');

export interface AgcFinished {
  seats: { seat: number; role: BaseRole | null; roleName: string; team: Camp | null; assassin: boolean }[];
  proposals: AiGameProposal[]; missions: AiGameMission[]; lakes: AiGameLake[];
  assassination: { assassin: number; target: number | null; hit: boolean } | null;
  winner: Camp | null; reason: string;
}

/** 局末的狀態（角色、每個人的票與任務牌都公開了）→ 只有座號的整局資料。沒打完（stage 不是 end）回傳 null。 */
export function finishedGame(game: AgcGame): AgcFinished | null {
  if (game.stage !== ENDED_STAGE || !game.result) return null;
  const s = (id: string): number => seatOfId(game, id);
  const assassinate = (game.history ?? []).find(isAssassinate) ?? null;
  const assassinSeat = assassinate ? s(assassinate.assassinID) : game.players.findIndex((p) => p.features?.isAssassin) + 1;
  const seats = game.players.map((p, i) => {
    const role = AGC_ROLE[p.role] ?? null;
    return { seat: i + 1, role, roleName: role ? ROLE_ZH[role] : p.role, team: role ? (isEvilBaseRole(role) ? 'evil' as const : 'good' as const) : null, assassin: assassinSeat === i + 1 };
  });
  const proposals: AiGameProposal[] = [];
  const missions: AiGameMission[] = [];
  const lakes: AiGameLake[] = [];
  let done = 0;
  for (const h of game.history ?? []) {
    if (isVote(h)) {
      const per = Array.isArray(h.votes) ? h.votes : [];
      const approve = h.forced ? [] : per.filter((v) => v.value === 'approve').map((v) => s(v.playerID)).sort((a, b) => a - b);
      const reject = h.forced ? [] : per.filter((v) => v.value === 'reject').map((v) => s(v.playerID)).sort((a, b) => a - b);
      proposals.push({ round: done + 1, attempt: h.index + 1, leader: s(h.leaderID), team: h.team.map((t) => s(t.id)).sort((a, b) => a - b), approve, reject, approved: h.result === 'approve', forced: h.forced });
    } else if (isMission(h)) {
      done = h.index + 1;
      const fails = h.fails ?? (h.actions ?? []).filter((a) => a.value === 'fail').length;
      missions.push({ round: done, team: (h.actions ?? []).map((a) => s(a.playerID)).sort((a, b) => a - b), fails, result: h.result === 'fail' ? 'fail' : 'success' });
    } else if (isAnnounce(h)) {
      lakes.push({ round: done, holder: s(h.announcerID), target: s(h.targetID), claim: claimOf(h.announced) });
    }
  }
  const killed = assassinate?.killedIDs?.[0];
  return {
    seats, proposals, missions, lakes,
    assassination: assassinate ? { assassin: s(assassinate.assassinID), target: killed ? s(killed) : null, hit: assassinate.result === 'hit' } : null,
    winner: game.result.winner ?? null, reason: game.result.reason,
  };
}

/** 六碼配置：刺娜德奧派梅的座位（網站沒有刺客牌：三藍時被挑中刺殺的人；三紅沒有刺殺寫 ?）。 */
export function configDigits(f: AgcFinished): string {
  const at = (pred: (x: AgcFinished['seats'][number]) => boolean): string => { const x = f.seats.find(pred); return x ? d(x.seat) : '?'; };
  return [at((x) => x.assassin), at((x) => x.role === 'morgana'), at((x) => x.role === 'mordred'), at((x) => x.role === 'oberon'),
    at((x) => x.role === 'percival'), at((x) => x.role === 'merlin')].join('');
}

/**
 * 牌譜（百科〈遊戲紀錄〉的寫法，同 scripts/signagePaipu.ts，但不寫暱稱）：一行一次提議（隊伍座位；`-` 內黑、`+` 外白；
 * 強制局不標）、任務 o／x、湖 `x>y o/x`、「刺客刺殺:X」（三紅寫 x）、六碼。座位 10 寫 0。
 */
export function compactRecord(f: AgcFinished): string {
  const lines: string[] = [];
  let mi = 0;
  for (const p of f.proposals) {
    let line = digits(p.team);
    if (!p.forced) {
      const team = new Set(p.team);
      const blackIn = p.reject.filter((x) => team.has(x));
      const whiteOut = p.approve.filter((x) => !team.has(x));
      if (blackIn.length) line += ` ${digits(blackIn)}-`;
      if (whiteOut.length) line += ` ${digits(whiteOut)}+`;
    }
    lines.push(line);
    if (p.approved) {
      const m = f.missions[mi];
      if (m) {
        lines.push('o'.repeat(m.team.length - m.fails) + 'x'.repeat(m.fails));
        const lake = f.lakes.find((l) => l.round === m.round);
        if (lake) lines.push(`${d(lake.holder)}>${d(lake.target)} ${lake.claim === 'good' ? 'o' : lake.claim === 'evil' ? 'x' : '?'}`);
        mi += 1;
      }
    }
  }
  lines.push(`刺客刺殺:${f.assassination?.target ? d(f.assassination.target) : 'x'}`);
  lines.push(configDigits(f));
  return lines.join('\n');
}

/** trace 的網站來源（百科 AiGameTrace 只有 signage-cloud；這裡用自己的值，其他欄位同格式）。 */
export type AgcGameTrace = Omit<AiGameTrace, 'source'> & { source: 'avalon-game.com' };

/** 房號不留原文（只留雜湊，同一間房認得出來）。 */
export const roomRef = (roomID: string): string => createHash('sha256').update(`agc:${roomID}`).digest('hex').slice(0, 12);

/** 局末 → trace（暱稱一律空字串；`aiSeat` 是 AI騎士 自己的座位，旁觀時沒有）。 */
export function toTrace(f: AgcFinished, a: { roomID: string; startedAt: string; endedAt: string; aiSeat?: number; decisions?: AiDecision[]; notes?: string[] }): AgcGameTrace {
  const seats: AiGameSeat[] = f.seats.map((x) => ({ seat: x.seat, name: x.seat === a.aiSeat ? 'AI騎士_百科' : '', role: x.assassin && x.role !== 'merlin' ? `${x.roleName}（刺客）` : x.roleName, team: x.team, ai: x.seat === a.aiSeat }));
  return {
    format: 'avalon-ai-game', version: 1, source: 'avalon-game.com', room: roomRef(a.roomID), title: '',
    startedAt: a.startedAt, endedAt: a.endedAt, winner: f.winner, seats,
    proposals: f.proposals, missions: f.missions, lakes: f.lakes,
    assassination: f.assassination ? { target: f.assassination.target, hit: f.assassination.hit } : null,
    decisions: a.decisions ?? [], notes: a.notes ?? [],
  };
}

/** 一局存檔（加密 artifact 裡的一個 JSON；不含使用者 id、暱稱、聊天）。 */
export interface AgcGameFile {
  format: 'avalon-game-com-record'; version: 1; site: 'avalon-game.com'; mode: 'record' | 'play';
  room: string; startedAt: string; endedAt: string; players: number; winner: Camp | null; reason: string;
  /** 座位 → 角色（中文）。 */
  roles: string[];
  record: string;
  trace: AgcGameTrace;
  /** 從第幾次提議開始看的（中途進來旁觀；局末資料仍是整局）。 */
  joinedAt: { round: number; attempt: number };
}

export function gameFile(f: AgcFinished, a: Parameters<typeof toTrace>[1] & { mode: 'record' | 'play'; joinedAt: { round: number; attempt: number } }): AgcGameFile {
  return {
    format: 'avalon-game-com-record', version: 1, site: 'avalon-game.com', mode: a.mode, room: roomRef(a.roomID),
    startedAt: a.startedAt, endedAt: a.endedAt, players: f.seats.length, winner: f.winner, reason: f.reason,
    roles: f.seats.map((x) => x.roleName), record: compactRecord(f), trace: toTrace(f, a), joinedAt: a.joinedAt,
  };
}

/** 一局的中文摘要（log 用：只有數量，不含座位角色）。 */
export function countsOf(f: AgcFinished): string {
  return `${f.seats.length} 人、提議 ${f.proposals.length} 次、任務 ${f.missions.length} 個、湖 ${f.lakes.length} 次、${f.assassination ? '有刺殺' : '沒有刺殺'}、${f.winner === 'good' ? '藍方勝' : f.winner === 'evil' ? '紅方勝' : '沒有勝負'}`;
}

// ── 大廳 ──────────────────────────────────────────────────────────────────────────────
/** 開局超過這麼久還沒結束的房間多半是大家走光、卡住的桌子（網站留在大廳最多 10 小時），不去看。 */
export const STALE_GAME_MS = 90 * 60_000;

/** 旁觀：進行中（開局不到 90 分鐘）、不是網站自己的 AI 房、原始基本局。 */
export function spectateCandidate(r: AgcRoomInfo, now = Date.now()): boolean {
  const started = r.startAt ? Date.parse(r.startAt) : NaN;
  if (Number.isFinite(started) && now - started > STALE_GAME_MS) return false;
  return r.state === 'started' && !r.result && !r.ai && roomSetupReason(r.options, r.players) === null;
}

/**
 * 下場：等待中（created）、不是網站的 AI 房、加入後是原始基本局、桌上至少 4 個真人在等（加入後 5–10 人，機器人只有自己一隻）。
 */
export function joinCandidate(r: AgcRoomInfo, minHumans = 4): boolean {
  return r.state === 'created' && !r.ai && r.players >= minHumans && r.players <= 9 && roomSetupReason(r.options, r.players + 1) === null;
}

export { seatZh };
