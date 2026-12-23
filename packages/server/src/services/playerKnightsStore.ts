/**
 * 統一 AI騎士（B2）— 私人儲存與認領狀態（站長 2026-11-27 裁決）。
 *
 * 沿用每日小觀念／模擬瓦同一套 `GitHubJsonFile`（`bots/conceptDaily/store.ts`），存放在
 * private repo `bot-state/player-knights.json`，沿用既有 `GITHUB_ACCOUNTS_*` 環境變數，
 * 不新增任何環境變數。沒有設定 repo 時退回記憶體（測試與本機開發直接可用）。
 *
 * 內容（皆為私人資料，只存在 private repo）：
 *   - `claims`: 帳號 uid ↔ 玩家 ID 的認領申請（pending / approved / rejected）。預設送出就直接核准（`reviewedBy='auto'`；
 *     站長 2026-12-12「大部分先核准，有人反應再調整」）；有衝突的才留 pending 給站長，站長可以撤銷已核准的認領。
 *     `KNIGHT_CLAIMS_AUTO_APPROVE=0` 切回「全部等站長逐筆核准」。
 *   - `knights`: 已核准玩家的騎士第 2 層調整（`adjust`，只接受 `ARENA_KNOBS` 白名單開關）與改動紀錄（含私人回饋原文）。
 *
 * 公開投影（`buildPublicKnightsPayload` → `GET /api/knights/public`）：
 *   只輸出公開開關與必要公開欄位（`playerId`、`knightId`、`adjust` 裡的白名單開關與 `residualOff`、`updatedAt`），
 *   **絕不輸出** `uid`、`ownerUid`、`email`、`note`、`feedback`、`history`、`reviewedBy` 或未核准認領。
 */

import { randomBytes } from 'crypto';
import type { ConceptStateRepoConfig } from '../bots/conceptDaily/config';
import { GitHubJsonFile } from '../bots/conceptDaily/store';
import { describeChatMood, validateChatMood, type ChatMoodConfig } from '@avalon/shared';
import { knobFor } from '../arena/knobs';
import { loadOwnersFile } from '../arena/registry';
import { normalizeKnightLines, validateKnightLines, type KnightLines } from './knightLines';
import {
  ARENA_ROLES,
  STYLE_MAX,
  type ArenaRole,
  type ArenaSide,
  type KnobValues,
} from '../arena/profile';

export const PLAYER_KNIGHTS_VERSION = 1;
export const PLAYER_KNIGHTS_PATH = 'bot-state/player-knights.json';
export const CLAIM_NOTE_MAX = 200;
export const FEEDBACK_MAX = 500;
export const PLAYER_ID_MAX = 32;
export const HISTORY_MAX = 50;

export const RESIDUAL_ACTION_KEYS = [
  'team',
  'vote',
  'quest',
  'lakeTarget',
  'lakeClaim',
  'assassinate',
] as const;
export type ResidualActionKey = typeof RESIDUAL_ACTION_KEYS[number];

export type ClaimStatus = 'pending' | 'approved' | 'rejected';

export interface PlayerIdClaim {
  id: string;
  uid: string;
  displayName: string;
  playerId: string;
  knightId: string | null;
  note?: string;
  status: ClaimStatus;
  createdAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewReason?: string;
  /**
   * 有爭議、留給站長的時間：合併時因為衝突被改回 pending（讓另一台舊的自動核准蓋不回來），
   * 或直接核准開著、送出時就有衝突。有這個的 pending 開機時不會被直接核准（就算之後站長只處理了爭議的另一方）。
   */
  demotedAt?: string;
  /** 這筆認領的版本號（每次狀態轉換 +1；合併時同一級的兩份取版本較大的）。 */
  rev?: number;
}

/** 第 2 層（玩家自己的調整），結構與 B1 `KnightAdjust` 對齊。 */
export interface PlayerKnightAdjust {
  schema: 1;
  note?: string;
  source?: string;
  overrides?: KnobValues;
  sides?: Partial<Record<ArenaSide, KnobValues>>;
  roles?: Partial<Record<ArenaRole, KnobValues>>;
  residualOff?: ResidualActionKey[];
  /** 附加功能「發言狀態影響行為」（預設關；站長 2026-11-30）。 */
  chatMood?: ChatMoodConfig;
}

export interface PlayerKnightHistoryEntry {
  id: string;
  at: string;
  byUid: string;
  source: string;
  note?: string;
  feedback?: string;
  summary: string;
  adjust: PlayerKnightAdjust;
}

/** 練習層的開關（只有 sides／roles；`arena/practiceFit.ts` 擬合）。 */
export interface PlayerKnightPracticeLayer {
  sides?: Partial<Record<ArenaSide, KnobValues>>;
  roles?: Partial<Record<ArenaRole, KnobValues>>;
}

/** 上一次「用我的練習局更新」的結果（只有數字和白話的改動，沒有任何一局的內容）。 */
export interface PlayerKnightPracticeRun {
  ranAt: string;
  /** 用到幾局（打完、自己帳號存下來的練習局）。 */
  games: number;
  /** 玩家自己座位、有開關可以擬合的決策點。 */
  decisions: number;
  /** 留出的一半：決策點數、目前的值／新的值的期望一致數。 */
  heldN: number;
  heldCurrent: number;
  heldNew: number;
  changed: boolean;
  /** 採用的改動（白話）。 */
  changes: string[];
  /** 沒有擬合的原因：tooFewGames = 練習局不夠；unavailable = 這台伺服器讀不到練習局；error = 中途出錯。 */
  note?: 'tooFewGames' | 'unavailable' | 'error';
}

/**
 * 「用我的練習局訓練我的 AI騎士」（站長 2026-12-03；預設關）。
 * 關掉 = 不再用練習局，已經學到的練習層一起清掉（騎士回到真人局擬合＋第 2 層）。
 */
export interface PlayerKnightPractice {
  enabled: boolean;
  /** 最後一次開／關的時間。 */
  changedAt: string;
  /**
   * 每開／關一次 +1。擬合開始時記下來，寫回前核對；中途關掉（或關掉又打開）過 → 丟掉那次結果，
   * 已經撤回的同意不會被舊的擬合寫回去。
   */
  generation: number;
  /** 目前採用的練習層（沒有 = 還沒學到任何東西）。 */
  layer?: PlayerKnightPracticeLayer;
  /** 練習層是哪一次擬合的、用了幾局幾個決策點。 */
  fittedAt?: string;
  games?: number;
  decisions?: number;
  last?: PlayerKnightPracticeRun;
}

export interface PlayerKnightRecord {
  playerId: string;
  knightId: string | null;
  ownerUid: string;
  /** 綁定這隻騎士的認領 ID（那筆認領被撤銷以後，舊紀錄合併時不會被帶回來）。 */
  claimId?: string;
  adjust: PlayerKnightAdjust;
  updatedAt: string;
  history: PlayerKnightHistoryEntry[];
  practice?: PlayerKnightPractice;
  /** 個性化發言（站長 2026-12-09；`knightLines.ts`）。只有擁有者能改，不進公開投影。 */
  lines?: KnightLines;
}

export interface PlayerKnightsState {
  version: number;
  updatedAt: string;
  claims: Record<string, PlayerIdClaim>;
  knights: Record<string, PlayerKnightRecord>;
}

/** 公開端點 `/api/knights/public` 單筆騎士形狀（不含任何個資／回饋原文）。 */
export interface PublicPlayerKnightAdjust {
  schema: 1;
  overrides?: KnobValues;
  sides?: Partial<Record<ArenaSide, KnobValues>>;
  roles?: Partial<Record<ArenaRole, KnobValues>>;
  residualOff?: ResidualActionKey[];
  chatMood?: ChatMoodConfig;
}

export interface PublicPlayerKnight {
  playerId: string;
  knightId: string | null;
  adjust: PublicPlayerKnightAdjust;
  updatedAt: string;
  /**
   * 練習層（玩家打開、有學到東西、而且騎士綁了 GitHub 才有；只有開關值、擬合時間和兩個數字）。
   * `knights-practice-sync.yml` 讀這個寫進公開 repo 的騎士檔。沒綁 GitHub 的騎士只在網站上的對局用，不放進公開資料。
   */
  practice?: { fittedAt: string; games: number; decisions: number } & PlayerKnightPracticeLayer;
}

export interface PublicKnightsPayload {
  schema: 1;
  updatedAt: string;
  knights: PublicPlayerKnight[];
  /**
   * 綁了 GitHub 的騎士資料夾 ID 裡、網站上現在沒有擁有者的（站長撤銷以後）：每日同步拿掉 profile.json 裡前一個擁有者的練習層。
   * 資料夾 ID 本來就公開（`_owners.json`）；沒有就不放這個欄位。
   */
  unbound?: string[];
}

export interface AdjustValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  adjust?: PlayerKnightAdjust;
}

// eslint-disable-next-line no-control-regex
const INVISIBLE_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/;
const URL_RE = /(https?:\/\/|www\.)/i;
const MENTION_RE = /@[A-Za-z0-9-]/;
const ADJUST_TOP_KEYS = new Set(['schema', 'note', 'source', 'overrides', 'sides', 'roles', 'residualOff', 'chatMood']);
const ROLE_SET = new Set<string>(ARENA_ROLES);
const RESIDUAL_SET = new Set<string>(RESIDUAL_ACTION_KEYS);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 玩家 ID 正規化鍵值（NFKC、去空白、小寫），用於避免大小寫／全半形重複認領。 */
export function normalizePlayerIdKey(playerId: string): string {
  return playerId.normalize('NFKC').trim().toLowerCase();
}

export function validatePlayerId(raw: unknown): { ok: true; playerId: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: '玩家 ID 要是文字' };
  const s = raw.normalize('NFKC').trim();
  if (!s) return { ok: false, error: '請輸入玩家 ID' };
  if ([...s].length > PLAYER_ID_MAX) return { ok: false, error: `玩家 ID 最多 ${PLAYER_ID_MAX} 個字` };
  if (INVISIBLE_RE.test(s)) return { ok: false, error: '玩家 ID 不能包含控制或不可見字元' };
  if (URL_RE.test(s) || MENTION_RE.test(s)) return { ok: false, error: '玩家 ID 不能包含網址或 @ 標記' };
  return { ok: true, playerId: s };
}

function checkOptionalText(label: string, raw: unknown, max: number, errors: string[], opts: { allowMention?: boolean } = {}): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') { errors.push(`${label} 要是文字`); return undefined; }
  const s = raw.trim();
  if (!s) return undefined;
  if ([...s].length > max) errors.push(`${label} 最多 ${max} 個字（現在 ${[...s].length}）`);
  if (INVISIBLE_RE.test(s.replace(/\n/g, ''))) errors.push(`${label} 不能包含控制或不可見字元`);
  if (URL_RE.test(s)) errors.push(`${label} 不能放網址`);
  if (!opts.allowMention && MENTION_RE.test(s)) errors.push(`${label} 不能 @ 別人`);
  return s;
}

function checkKnobsBlock(
  where: string,
  raw: unknown,
  errors: string[],
  warnings: string[],
  side?: ArenaSide | 'role',
  role?: ArenaRole,
): KnobValues | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) { errors.push(`${where} 要是物件 {"開關": 值}`); return undefined; }
  const out: KnobValues = {};
  for (const [key, value] of Object.entries(raw)) {
    const knob = knobFor(key);
    if (!knob) {
      errors.push(`${where}.${key}：不在開放的白名單開關清單裡`);
      continue;
    }
    if (knob.kind === 'boolean') {
      if (typeof value !== 'boolean') {
        errors.push(`${where}.${key} 要是 true 或 false`);
        continue;
      }
    } else {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        errors.push(`${where}.${key} 要是數字`);
        continue;
      }
      if (value < knob.min || value > knob.max) {
        errors.push(`${where}.${key} 要在 ${knob.min} 到 ${knob.max} 之間（現在 ${value}）`);
        continue;
      }
    }
    if (side === 'good' && knob.side !== 'good') warnings.push(`${where}.${key} 是紅方／刺客開關，放在藍方區塊沒有作用`);
    if (side === 'evil' && knob.side === 'good') warnings.push(`${where}.${key} 是藍方開關，放在紅方區塊沒有作用`);
    if (side === 'role' && role) {
      const isGood = role === 'merlin' || role === 'percival' || role === 'loyal';
      if (isGood && knob.side !== 'good') warnings.push(`${where}.${key} 是紅方／刺客開關，${role} 用不到`);
      if (!isGood && knob.side === 'good') warnings.push(`${where}.${key} 是藍方開關，${role} 用不到`);
    }
    (out as Record<string, number | boolean>)[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 驗證第 2 層調整物件（白名單開關、範圍、residualOff、說明文字）。 */
export function validatePlayerKnightAdjust(raw: unknown): AdjustValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isPlainObject(raw)) {
    return { ok: false, errors: ['調整內容要是 JSON 物件'], warnings };
  }
  for (const k of Object.keys(raw)) {
    if (!ADJUST_TOP_KEYS.has(k)) {
      errors.push(`不認得的欄位「${k}」（只接受 schema、note、source、overrides、sides、roles、residualOff、chatMood）`);
    }
  }
  if (raw.schema !== undefined && raw.schema !== 1) {
    errors.push(`schema 必須是 1（現在 ${String(raw.schema)}）`);
  }

  const note = checkOptionalText('note', raw.note, STYLE_MAX, errors);
  const source = checkOptionalText('source', raw.source, 64, errors);
  const overrides = checkKnobsBlock('overrides', raw.overrides, errors, warnings);

  let sides: Partial<Record<ArenaSide, KnobValues>> | undefined;
  if (raw.sides !== undefined) {
    if (!isPlainObject(raw.sides)) {
      errors.push('sides 要是物件 {"good": {...}, "evil": {...}}');
    } else {
      const s: Partial<Record<ArenaSide, KnobValues>> = {};
      for (const [k, v] of Object.entries(raw.sides)) {
        if (k !== 'good' && k !== 'evil') {
          errors.push(`sides.${k}：只接受 good 或 evil`);
          continue;
        }
        const checked = checkKnobsBlock(`sides.${k}`, v, errors, warnings, k);
        if (checked) s[k] = checked;
      }
      if (Object.keys(s).length > 0) sides = s;
    }
  }

  let roles: Partial<Record<ArenaRole, KnobValues>> | undefined;
  if (raw.roles !== undefined) {
    if (!isPlainObject(raw.roles)) {
      errors.push('roles 要是物件 {"merlin": {...}, ...}');
    } else {
      const r: Partial<Record<ArenaRole, KnobValues>> = {};
      for (const [k, v] of Object.entries(raw.roles)) {
        if (!ROLE_SET.has(k)) {
          errors.push(`roles.${k}：不認得的角色（只接受 ${ARENA_ROLES.join('、')}）`);
          continue;
        }
        const role = k as ArenaRole;
        const checked = checkKnobsBlock(`roles.${k}`, v, errors, warnings, 'role', role);
        if (checked) r[role] = checked;
      }
      if (Object.keys(r).length > 0) roles = r;
    }
  }

  let residualOff: ResidualActionKey[] | undefined;
  if (raw.residualOff !== undefined) {
    if (!Array.isArray(raw.residualOff)) {
      errors.push('residualOff 要是動作名稱陣列');
    } else {
      const seen = new Set<ResidualActionKey>();
      for (const item of raw.residualOff) {
        if (typeof item !== 'string' || !RESIDUAL_SET.has(item)) {
          errors.push(`residualOff 含不認得的動作「${String(item)}」（只接受 ${RESIDUAL_ACTION_KEYS.join('、')}）`);
          continue;
        }
        seen.add(item as ResidualActionKey);
      }
      if (seen.size > 0) residualOff = [...seen];
    }
  }

  const chatMood = raw.chatMood === undefined ? undefined : validateChatMood(raw.chatMood, errors);
  if (chatMood?.enabled && (chatMood.sensitivity === 0 || chatMood.aspects.length === 0)) {
    warnings.push('chatMood 開了但敏感度是 0 或沒選影響的面向：等於沒開');
  }

  if (errors.length > 0) return { ok: false, errors, warnings };

  const adjust: PlayerKnightAdjust = { schema: 1 };
  if (note) adjust.note = note;
  if (source) adjust.source = source;
  if (overrides) adjust.overrides = overrides;
  if (sides) adjust.sides = sides;
  if (roles) adjust.roles = roles;
  if (residualOff) adjust.residualOff = residualOff;
  if (chatMood) adjust.chatMood = chatMood;
  return { ok: true, errors, warnings, adjust };
}

/** 計算第 2 層改動摘要（存入私人改動紀錄，顯示在我的騎士頁）。 */
export function summarizeAdjustDiff(prev: PlayerKnightAdjust | undefined, next: PlayerKnightAdjust): string {
  const parts: string[] = [];
  const describeLayer = (prefix: string, a?: KnobValues, b?: KnobValues): void => {
    const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
    for (const k of keys) {
      const av = (a as Record<string, unknown> | undefined)?.[k];
      const bv = (b as Record<string, unknown> | undefined)?.[k];
      if (av === bv) continue;
      if (bv === undefined) parts.push(`移除 ${prefix}${k}`);
      else if (av === undefined) parts.push(`${prefix}${k}=${String(bv)}`);
      else parts.push(`${prefix}${k}: ${String(av)}→${String(bv)}`);
    }
  };
  describeLayer('', prev?.overrides, next.overrides);
  for (const side of ['good', 'evil'] as const) {
    describeLayer(`${side}.`, prev?.sides?.[side], next.sides?.[side]);
  }
  for (const role of ARENA_ROLES) {
    describeLayer(`${role}.`, prev?.roles?.[role], next.roles?.[role]);
  }
  const prevOff = (prev?.residualOff ?? []).join(',');
  const nextOff = (next.residualOff ?? []).join(',');
  if (prevOff !== nextOff) {
    parts.push(nextOff ? `停用殘差(${nextOff})` : '啟用全部殘差');
  }
  const prevMood = describeChatMood(prev?.chatMood);
  const nextMood = describeChatMood(next.chatMood);
  if (prevMood !== nextMood) {
    parts.push(nextMood ? (prevMood ? '調整發言狀態影響行為' : '開啟發言狀態影響行為') : '關閉發言狀態影響行為');
  }
  if (parts.length === 0 && (prev?.note ?? '') !== (next.note ?? '')) {
    parts.push('更新說明文字');
  }
  return parts.length > 0 ? parts.slice(0, 8).join('、') : '無開關變動';
}

export function emptyPlayerKnightsState(): PlayerKnightsState {
  return {
    version: PLAYER_KNIGHTS_VERSION,
    updatedAt: new Date(0).toISOString(),
    claims: emptyRecordMap<PlayerIdClaim>(),
    knights: emptyRecordMap<PlayerKnightRecord>(),
  };
}

const num = (v: unknown, max = 1_000_000): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : 0);

/** 練習層的開關只收白名單（同第 2 層的檢查）；沒有任何開關 → undefined。 */
export function normalizePracticeLayer(raw: unknown): PlayerKnightPracticeLayer | undefined {
  if (!isPlainObject(raw)) return undefined;
  const v = validatePlayerKnightAdjust({ schema: 1, ...(raw.sides !== undefined ? { sides: raw.sides } : {}), ...(raw.roles !== undefined ? { roles: raw.roles } : {}) });
  if (!v.ok || !v.adjust) return undefined;
  const out: PlayerKnightPracticeLayer = {};
  if (v.adjust.sides) out.sides = v.adjust.sides;
  if (v.adjust.roles) out.roles = v.adjust.roles;
  return out.sides || out.roles ? out : undefined;
}

export function normalizePractice(raw: unknown): PlayerKnightPractice | undefined {
  if (!isPlainObject(raw) || typeof raw.enabled !== 'boolean') return undefined;
  const p: PlayerKnightPractice = {
    enabled: raw.enabled,
    changedAt: typeof raw.changedAt === 'string' ? raw.changedAt : new Date(0).toISOString(),
    generation: Math.round(num(raw.generation, Number.MAX_SAFE_INTEGER)),
  };
  const layer = raw.enabled ? normalizePracticeLayer(raw.layer) : undefined;
  if (layer) {
    p.layer = layer;
    if (typeof raw.fittedAt === 'string') p.fittedAt = raw.fittedAt;
    p.games = Math.round(num(raw.games));
    p.decisions = Math.round(num(raw.decisions));
  }
  if (isPlainObject(raw.last) && typeof raw.last.ranAt === 'string') {
    const l = raw.last;
    const note = l.note === 'tooFewGames' || l.note === 'unavailable' || l.note === 'error' ? l.note : undefined;
    p.last = {
      ranAt: l.ranAt as string,
      games: Math.round(num(l.games)),
      decisions: Math.round(num(l.decisions)),
      heldN: Math.round(num(l.heldN)),
      heldCurrent: num(l.heldCurrent),
      heldNew: num(l.heldNew),
      changed: l.changed === true,
      changes: Array.isArray(l.changes) ? l.changes.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 120)).slice(0, 20) : [],
      ...(note ? { note } : {}),
    };
  }
  return p;
}

export function normalizePlayerKnightsState(raw: unknown): PlayerKnightsState {
  const s = emptyPlayerKnightsState();
  if (!isPlainObject(raw)) return s;
  if (typeof raw.updatedAt === 'string') s.updatedAt = raw.updatedAt;

  if (isPlainObject(raw.claims)) {
    for (const [id, c] of Object.entries(raw.claims)) {
      if (!isPlainObject(c)) continue;
      if (
        typeof c.id === 'string' &&
        typeof c.uid === 'string' &&
        typeof c.playerId === 'string' &&
        (c.status === 'pending' || c.status === 'approved' || c.status === 'rejected') &&
        typeof c.createdAt === 'string' &&
        c.id === id
      ) {
        s.claims[id] = {
          id: c.id,
          uid: c.uid,
          displayName: typeof c.displayName === 'string' ? c.displayName : c.uid,
          playerId: c.playerId,
          knightId: typeof c.knightId === 'string' ? c.knightId : null,
          ...(typeof c.note === 'string' ? { note: c.note } : {}),
          status: c.status,
          createdAt: c.createdAt,
          ...(typeof c.reviewedAt === 'string' ? { reviewedAt: c.reviewedAt } : {}),
          ...(typeof c.reviewedBy === 'string' ? { reviewedBy: c.reviewedBy } : {}),
          ...(typeof c.reviewReason === 'string' ? { reviewReason: c.reviewReason } : {}),
          ...(typeof c.demotedAt === 'string' ? { demotedAt: c.demotedAt } : {}),
          ...(Number.isSafeInteger(c.rev) && (c.rev as number) > 0 ? { rev: c.rev as number } : {}),
        };
      }
    }
  }

  if (isPlainObject(raw.knights)) {
    for (const [key, k] of Object.entries(raw.knights)) {
      if (!isPlainObject(k)) continue;
      if (typeof k.playerId !== 'string' || typeof k.ownerUid !== 'string') continue;
      const checked = validatePlayerKnightAdjust(k.adjust ?? { schema: 1 });
      const adjust: PlayerKnightAdjust = checked.ok && checked.adjust ? checked.adjust : { schema: 1 };
      const history: PlayerKnightHistoryEntry[] = [];
      if (Array.isArray(k.history)) {
        for (const h of k.history) {
          if (!isPlainObject(h) || typeof h.id !== 'string' || typeof h.at !== 'string' || typeof h.byUid !== 'string') continue;
          const hv = validatePlayerKnightAdjust(h.adjust ?? { schema: 1 });
          history.push({
            id: h.id,
            at: h.at,
            byUid: h.byUid,
            source: typeof h.source === 'string' ? h.source : 'web',
            ...(typeof h.note === 'string' ? { note: h.note } : {}),
            ...(typeof h.feedback === 'string' ? { feedback: h.feedback } : {}),
            summary: typeof h.summary === 'string' ? h.summary : '',
            adjust: hv.ok && hv.adjust ? hv.adjust : { schema: 1 },
          });
        }
      }
      const practice = normalizePractice(k.practice);
      const lines = normalizeKnightLines(k.lines);
      s.knights[key] = {
        playerId: k.playerId,
        knightId: typeof k.knightId === 'string' ? k.knightId : null,
        ownerUid: k.ownerUid,
        ...(typeof k.claimId === 'string' ? { claimId: k.claimId } : {}),
        adjust,
        updatedAt: typeof k.updatedAt === 'string' ? k.updatedAt : s.updatedAt,
        history: history.slice(-HISTORY_MAX),
        ...(practice ? { practice } : {}),
        ...(lines ? { lines } : {}),
      };
    }
  }

  return s;
}

/** 沒有原型的空物件：玩家 ID／認領 ID 當鍵值時，`__proto__`、`constructor` 之類的 ID 不會碰到 Object 原型。 */
export function emptyRecordMap<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

/**
 * 同一筆認領的狀態全序（每次轉換只會往上走，所以舊的那份永遠排在後面）：
 *   站長退回／撤銷 4 > 站長核准 3 > 合併時改回 pending 2 > 自動核准 1 > 一般 pending 0。
 * 舊資料沒記審核者的核准／退回算站長的決定。
 */
export function claimStateRank(c: PlayerIdClaim): number {
  if (c.status === 'rejected') return 4;
  if (c.status === 'approved') return c.reviewedBy === AUTO_REVIEWER ? 1 : 3;
  return c.demotedAt ? 2 : 0;
}

/** 認領的下一個版本號（每次轉換 +1）。 */
function nextRev(c: PlayerIdClaim): number {
  return (c.rev ?? 0) + 1;
}

/** 同一筆認領的兩份取哪份：先看狀態全序，同一級看版本號，再一樣就照內容排（跟合併順序無關，不看時鐘）。 */
function pickClaim(a: PlayerIdClaim, b: PlayerIdClaim): PlayerIdClaim {
  const r = claimStateRank(a) - claimStateRank(b);
  if (r !== 0) return r > 0 ? a : b;
  const v = (a.rev ?? 0) - (b.rev ?? 0);
  if (v !== 0) return v > 0 ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

const isAdminApproved = (c: PlayerIdClaim): boolean => c.status === 'approved' && c.reviewedBy !== AUTO_REVIEWER;
const isAutoApproved = (c: PlayerIdClaim): boolean => c.status === 'approved' && c.reviewedBy === AUTO_REVIEWER;
const approvedAtOf = (c: PlayerIdClaim): string => c.reviewedAt ?? c.createdAt;

/**
 * 一個帳號在一個 ID 上的地位（只看合併後的認領；被退回／撤銷過的帳號在這個 ID 上的自動核准已先作廢）：
 *   3 = 站長核准；2 = 自動核准；-1 = 只剩 pending／被退回；1 = 沒有任何認領的舊資料（只出現在騎士紀錄上）。
 */
function standingOf(claims: readonly PlayerIdClaim[], uid: string): number {
  const mine = claims.filter((c) => c.uid === uid);
  if (mine.some(isAdminApproved)) return 3;
  if (mine.some(isAutoApproved)) return 2;
  return mine.length > 0 ? -1 : 1;
}

/** 只讀物件自己的鍵（呼叫端傳進來的可能是一般物件，`__proto__` 之類的鍵不能讀到原型）。 */
function own<T>(map: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

/** 依 (時間, id) 排序，同時間也有固定順序（合併結果跟兩份的先後無關）。 */
function byTimeThenId(time: (c: PlayerIdClaim) => string): (a: PlayerIdClaim, b: PlayerIdClaim) => number {
  return (a, b) => {
    const ta = time(a);
    const tb = time(b);
    if (ta !== tb) return ta < tb ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };
}

function earliest(times: string[]): string {
  return times.reduce((a, b) => (b < a ? b : a), '9999-12-31T23:59:59.999Z');
}

function tombstone(k: PlayerKnightRecord, at: string): PlayerKnightRecord {
  return { playerId: k.playerId, knightId: k.knightId, ownerUid: '', adjust: { schema: 1 }, updatedAt: at, history: [] };
}

function demoteToPending(s: PlayerKnightsState, c: PlayerIdClaim, now: string): void {
  const back: PlayerIdClaim = { ...c, status: 'pending', demotedAt: now, rev: nextRev(c) };
  delete back.reviewedAt;
  delete back.reviewedBy;
  s.claims[c.id] = back;
}

/**
 * 寫入衝突時合併兩份狀態（兩台伺服器同時寫；平常只有一台，部署交接時才可能）。
 *   1. 每一筆認領照 `claimStateRank` 的全序取較後面的狀態（`pickClaim`）。
 *   2. 每一個 ID 的擁有者只從合併後的認領推出來（`standingOf`）：站長核准 > 自動核准（最早的先得）> 沒有認領的舊資料；
 *      被退回／撤銷過的帳號在這個 ID 上的自動核准全部作廢（撤銷套用到這個帳號＋ID 的所有核准）。
 *   3. 騎士紀錄只留綁在擁有者「目前仍核准」的那筆認領上的；綁在已撤銷認領上的舊紀錄（含調整、練習層）不會被帶回來。
 *   4. 自動核准但沒拿到 ID 的認領 → 改回 pending 給站長。
 *   5. 一個帳號只留一個 ID：留站長核准的（或沒有認領的舊資料），否則留最早自動核准的；其他 ID 的自動核准全部改回 pending。
 */
export function mergePlayerKnightsStates(base: PlayerKnightsState, mine: PlayerKnightsState): PlayerKnightsState {
  const updatedAt = base.updatedAt > mine.updatedAt ? base.updatedAt : mine.updatedAt;
  // 改回 pending 的時間記成兩份裡較新的更新時間（同樣兩份不管何時、哪個順序合併都得到一樣的結果）。
  const now = updatedAt;
  const out: PlayerKnightsState = {
    version: PLAYER_KNIGHTS_VERSION,
    updatedAt,
    claims: emptyRecordMap<PlayerIdClaim>(),
    knights: emptyRecordMap<PlayerKnightRecord>(),
  };
  for (const side of [base, mine]) {
    for (const [id, c] of Object.entries(side.claims)) {
      const prev = out.claims[id];
      out.claims[id] = prev ? pickClaim(prev, c) : c;
    }
  }

  const claimsByKey = new Map<string, PlayerIdClaim[]>();
  for (const c of Object.values(out.claims)) {
    const key = normalizePlayerIdKey(c.playerId);
    claimsByKey.set(key, [...(claimsByKey.get(key) ?? []), c]);
  }
  const keys = new Set<string>([...Object.keys(base.knights), ...Object.keys(mine.knights)]);
  for (const c of Object.values(out.claims)) if (c.status === 'approved') keys.add(normalizePlayerIdKey(c.playerId));

  const ownerStanding = new Map<string, number>();
  for (const key of keys) {
    // 撤銷套用到這個帳號＋ID 的所有核准：被退回／撤銷過的帳號在這個 ID 上的自動核准一律作廢
    //（直接核准本來就不會給被退回過的帳號，所以這些只會是另一台還沒看到撤銷時留下的）。
    for (const c of claimsByKey.get(key) ?? []) {
      if (!isAutoApproved(c)) continue;
      const rejection = (claimsByKey.get(key) ?? [])
        .filter((r) => r.uid === c.uid && r.status === 'rejected')
        .sort(byTimeThenId((r) => r.reviewedAt ?? ''))[0];
      if (!rejection) continue;
      const voided: PlayerIdClaim = { ...c, status: 'rejected', rev: nextRev(c) };
      delete voided.reviewedAt;
      delete voided.reviewedBy;
      delete voided.reviewReason;
      if (rejection.reviewedAt) voided.reviewedAt = rejection.reviewedAt;
      if (rejection.reviewedBy) voided.reviewedBy = rejection.reviewedBy;
      if (rejection.reviewReason) voided.reviewReason = rejection.reviewReason;
      out.claims[c.id] = voided;
    }
    const claims = (claimsByKey.get(key) ?? []).map((c) => out.claims[c.id]);
    const records = [own(base.knights, key), own(mine.knights, key)].filter((k): k is PlayerKnightRecord => !!k);
    // 擁有者：地位最高的帳號；同地位時站長核准／自動核准看誰先核准，舊資料看紀錄較新的，最後照帳號排序。
    const uids = new Set<string>([...claims.filter((c) => c.status === 'approved').map((c) => c.uid), ...records.map((k) => k.ownerUid).filter(Boolean)]);
    /** 同地位時誰先：站長核准／自動核准 = 最早核准的；舊資料 = 紀錄較新的。回傳負數 = a 先。 */
    const firstApproved = (uid: string, pred: (c: PlayerIdClaim) => boolean): string =>
      earliest(claims.filter((c) => c.uid === uid && pred(c)).map(approvedAtOf));
    const latestRecord = (uid: string): string =>
      records.filter((k) => k.ownerUid === uid).reduce((a, k) => (k.updatedAt > a ? k.updatedAt : a), '');
    const before = (a: string, b: string, st: number): number => {
      if (st === 1) {
        const la = latestRecord(a);
        const lb = latestRecord(b);
        return la > lb ? -1 : la < lb ? 1 : 0;
      }
      const pred = st === 3 ? isAdminApproved : isAutoApproved;
      const ta = firstApproved(a, pred);
      const tb = firstApproved(b, pred);
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    };
    let owner = '';
    let best = 0;
    for (const uid of [...uids].sort()) {
      const st = standingOf(claims, uid);
      if (st <= 0) continue;
      if (st > best || (st === best && before(uid, owner, st) < 0)) { owner = uid; best = st; }
    }
    // 只有自動核准、但別的帳號在這個 ID 上還有一般 pending 的認領：直接核准時看得到的話根本不會核准
    //（有爭議留給站長；ID 已有擁有者時也收不到新的認領），所以這是兩台同時寫留下的 → 全部交給站長。
    if (best === 2 && claims.some((c) => c.uid !== owner && claimStateRank(c) === 0)) {
      // 另一個帳號的 pending 也標成「有爭議」：站長退回自動核准的那筆以後，重開機不會直接核准它（一樣留給站長）。
      for (const c of claims) {
        if (c.uid !== owner && claimStateRank(c) === 0) demoteToPending(out, c, now);
      }
      owner = '';
      best = 0;
    }
    if (owner) ownerStanding.set(`${owner}\u0000${key}`, best);

    // 騎士紀錄：綁在擁有者目前核准的認領上 3 > 擁有者的舊紀錄（沒記綁定的認領）2 > 沒有擁有者 1 > 其他（作廢）0。
    const recordRank = (k: PlayerKnightRecord): number => {
      if (!k.ownerUid) return 1;
      if (!owner || k.ownerUid !== owner) return 0;
      if (k.claimId === undefined) return 2;
      const bound = out.claims[k.claimId];
      return bound && bound.status === 'approved' && bound.uid === owner && normalizePlayerIdKey(bound.playerId) === key ? 3 : 0;
    };
    let pick: PlayerKnightRecord | undefined;
    for (const k of records) {
      if (!pick) { pick = k; continue; }
      const r = recordRank(k) - recordRank(pick);
      if (r > 0 || (r === 0 && (k.updatedAt > pick.updatedAt || (k.updatedAt === pick.updatedAt && JSON.stringify(k) > JSON.stringify(pick))))) pick = k;
    }
    if (owner && (!pick || recordRank(pick) < 2)) {
      // 擁有者沒有有效的紀錄（例如重新核准以後只剩被撤銷前的舊紀錄）→ 從空白開始。
      const bound = claims
        .filter((c) => c.uid === owner && c.status === 'approved')
        .sort((a, b) => claimStateRank(b) - claimStateRank(a) || byTimeThenId(approvedAtOf)(a, b))[0];
      out.knights[key] = {
        playerId: bound?.playerId ?? pick?.playerId ?? key,
        knightId: bound?.knightId ?? pick?.knightId ?? null,
        ownerUid: owner,
        ...(bound ? { claimId: bound.id } : {}),
        adjust: { schema: 1 },
        updatedAt: bound ? approvedAtOf(bound) : (pick?.updatedAt ?? out.updatedAt),
        history: [],
      };
    } else if (pick) {
      out.knights[key] = recordRank(pick) === 0 ? tombstone(pick, pick.updatedAt) : pick;
    }

    // 自動核准但沒拿到這個 ID 的 → 改回 pending 給站長。
    for (const c of claims) {
      if (isAutoApproved(c) && c.uid !== owner) demoteToPending(out, c, now);
    }
  }

  // 一個帳號只留一個 ID。
  const keysByUid = new Map<string, string[]>();
  for (const [key, k] of Object.entries(out.knights)) {
    if (k.ownerUid) keysByUid.set(k.ownerUid, [...(keysByUid.get(k.ownerUid) ?? []), key]);
  }
  for (const [uid, owned] of keysByUid) {
    if (owned.length < 2) continue;
    const st = (key: string): number => ownerStanding.get(`${uid}\u0000${key}`) ?? 1;
    const autoKeys = owned.filter((key) => st(key) === 2);
    if (autoKeys.length === 0) continue;
    const autoClaimsOf = (key: string): PlayerIdClaim[] => (claimsByKey.get(key) ?? [])
      .filter((c) => c.uid === uid && isAutoApproved(out.claims[c.id]));
    const firstAt = (key: string): string => earliest(autoClaimsOf(key).map(approvedAtOf));
    const sorted = [...autoKeys].sort((a, b) => {
      const ta = firstAt(a);
      const tb = firstAt(b);
      if (ta !== tb) return ta < tb ? -1 : 1;
      return a < b ? -1 : a > b ? 1 : 0;
    });
    const manualKept = owned.length > autoKeys.length;
    for (const key of manualKept ? sorted : sorted.slice(1)) {
      for (const c of autoClaimsOf(key)) demoteToPending(out, out.claims[c.id], now);
      out.knights[key] = tombstone(out.knights[key], out.knights[key].updatedAt);
    }
  }
  return out;
}

/**
 * 公開投影（給 `GET /api/knights/public` 與每日擂台用）：
 * 只輸出已核准騎士的白名單開關與 `residualOff`，**絕不洩漏** `uid`、`ownerUid`、`email`、`note`、`feedback`、`history`、`claims`。
 */
export function buildPublicKnightsPayload(
  state: PlayerKnightsState,
  opts: {
    /** 哪些騎士資料夾 ID 綁了 GitHub（`community-bots/_owners.json`）；只有這些騎士放練習層。沒給 = 誰都不放。 */
    practiceKnightIds?: ReadonlySet<string>;
  } = {},
): PublicKnightsPayload {
  const knights: PublicPlayerKnight[] = [];
  for (const record of Object.values(state.knights)) {
    if (!record.ownerUid) continue; // 被撤銷、目前沒有擁有者
    const cleanAdjust: PublicPlayerKnightAdjust = { schema: 1 };
    if (record.adjust.overrides && Object.keys(record.adjust.overrides).length > 0) {
      cleanAdjust.overrides = { ...record.adjust.overrides };
    }
    if (record.adjust.sides && Object.keys(record.adjust.sides).length > 0) {
      cleanAdjust.sides = {};
      if (record.adjust.sides.good) cleanAdjust.sides.good = { ...record.adjust.sides.good };
      if (record.adjust.sides.evil) cleanAdjust.sides.evil = { ...record.adjust.sides.evil };
    }
    if (record.adjust.roles && Object.keys(record.adjust.roles).length > 0) {
      cleanAdjust.roles = {};
      for (const [role, knobs] of Object.entries(record.adjust.roles)) {
        if (knobs) cleanAdjust.roles[role as ArenaRole] = { ...knobs };
      }
    }
    if (record.adjust.residualOff && record.adjust.residualOff.length > 0) {
      cleanAdjust.residualOff = [...record.adjust.residualOff];
    }
    // 附加功能的設定只是參數（不含任何聊天內容），可以公開。
    if (record.adjust.chatMood) cleanAdjust.chatMood = { ...record.adjust.chatMood, aspects: [...record.adjust.chatMood.aspects] };
    const pk: PublicPlayerKnight = {
      playerId: record.playerId,
      knightId: record.knightId,
      adjust: cleanAdjust,
      updatedAt: record.updatedAt,
    };
    // 練習層只放開關值、擬合時間和兩個數字（不放上一次的白話結果、不放任何一局的內容）。
    const pr = record.practice;
    const bound = record.knightId !== null && opts.practiceKnightIds?.has(record.knightId) === true;
    if (bound && pr?.enabled && pr.layer && pr.fittedAt) {
      pk.practice = {
        fittedAt: pr.fittedAt,
        games: pr.games ?? 0,
        decisions: pr.decisions ?? 0,
        ...(pr.layer.sides ? { sides: JSON.parse(JSON.stringify(pr.layer.sides)) as PlayerKnightPracticeLayer['sides'] } : {}),
        ...(pr.layer.roles ? { roles: JSON.parse(JSON.stringify(pr.layer.roles)) as PlayerKnightPracticeLayer['roles'] } : {}),
      };
    }
    knights.push(pk);
  }
  knights.sort((a, b) => a.playerId.localeCompare(b.playerId, 'zh-Hant'));
  const owned = new Set(knights.map((k) => k.knightId));
  const unbound = [...new Set(Object.values(state.knights)
    .filter((r) => !r.ownerUid && r.knightId !== null && !owned.has(r.knightId) && opts.practiceKnightIds?.has(r.knightId) === true)
    .map((r) => r.knightId as string))].sort();
  return {
    schema: 1,
    updatedAt: state.updatedAt,
    knights,
    ...(unbound.length > 0 ? { unbound } : {}),
  };
}

/**
 * 沿用既有 `GITHUB_ACCOUNTS_*`（不新增環境變數），寫到 private repo 的 `bot-state/player-knights.json`。
 */
export function playerKnightsRepoConfig(env: NodeJS.ProcessEnv = process.env): ConceptStateRepoConfig | null {
  const token = (env.GITHUB_ACCOUNTS_TOKEN || '').trim();
  const repo = (env.GITHUB_ACCOUNTS_REPO || '').trim();
  if (!token || !/^[^/\s]+\/[^/\s]+$/.test(repo)) return null;
  return {
    token,
    repo,
    branch: (env.GITHUB_ACCOUNTS_BRANCH || 'main').trim(),
    path: PLAYER_KNIGHTS_PATH,
    api: (env.GITHUB_API_BASE || 'https://api.github.com').trim(),
  };
}

export interface PlayerKnightsBackend {
  readonly name: string;
  load(): Promise<{ state: PlayerKnightsState; version: string | null } | null>;
  save(state: PlayerKnightsState, version: string | null): Promise<{ ok: true; version: string | null } | { ok: false; conflict: boolean }>;
}

export class MemoryPlayerKnightsBackend implements PlayerKnightsBackend {
  readonly name = 'memory';
  private raw: string | null = null;
  private v = 0;

  async load(): Promise<{ state: PlayerKnightsState; version: string | null } | null> {
    if (!this.raw) return null;
    return { state: normalizePlayerKnightsState(JSON.parse(this.raw)), version: String(this.v) };
  }

  async save(state: PlayerKnightsState, version: string | null): Promise<{ ok: true; version: string } | { ok: false; conflict: boolean }> {
    if (this.raw !== null && version !== String(this.v)) return { ok: false, conflict: true };
    this.raw = JSON.stringify(state);
    this.v += 1;
    return { ok: true, version: String(this.v) };
  }
}

export class GitHubPlayerKnightsBackend implements PlayerKnightsBackend {
  readonly name = 'github';
  private readonly file: GitHubJsonFile;

  constructor(private readonly cfg: ConceptStateRepoConfig, private readonly fetchImpl: typeof fetch = fetch, private readonly timeoutMs = 8_000) {
    this.file = new GitHubJsonFile(cfg, fetchImpl, timeoutMs);
  }

  async load(): Promise<{ state: PlayerKnightsState; version: string | null } | null> {
    const got = await this.file.read();
    if (got) return { state: normalizePlayerKnightsState(got.json), version: got.sha };
    // GitHub 對「沒有權限的 private repo」也回 404：確認 repo 本身讀得到，才當成「還沒有檔案」。
    const res = await this.fetchImpl(`${this.cfg.api}/repos/${this.cfg.repo}`, {
      headers: { Authorization: `Bearer ${this.cfg.token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'avalonpediatw-bot' },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`repo GET ${res.status}`);
    // 設定的分支不存在（例如改名）也是讀取失敗：讀寫都碰不到那個分支，不能當成「還沒有檔案」。
    const br = await this.fetchImpl(`${this.cfg.api}/repos/${this.cfg.repo}/branches/${encodeURIComponent(this.cfg.branch)}`, {
      headers: { Authorization: `Bearer ${this.cfg.token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'avalonpediatw-bot' },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!br.ok) throw new Error(`branch GET ${br.status}`);
    return null;
  }

  async save(state: PlayerKnightsState, version: string | null): Promise<{ ok: true; version: string | null } | { ok: false; conflict: boolean }> {
    const res = await this.file.write(
      `${JSON.stringify(state, null, 2)}\n`,
      `bot-state: player knights ${state.updatedAt.slice(0, 10)}`,
      version,
    );
    return res.ok ? { ok: true, version: res.sha } : res;
  }
}

/** 開機讀不到儲存以後，隔多久再讀一次。 */
const LOAD_RETRY_MS = 30_000;

/** 一隻騎士目前的綁定（玩家 ID＋綁定的認領）；練習擬合開始時記下來，寫回前核對。 */
export function practiceBindingOf(rec: PlayerKnightRecord): string {
  return `${normalizePlayerIdKey(rec.playerId)}\u0000${rec.claimId ?? ''}`;
}

/** 認領送出就直接核准時記在 `reviewedBy` 的值。 */
export const AUTO_REVIEWER = 'auto';

/**
 * 認領是否送出就直接核准（預設是；站長 2026-12-12）。`KNIGHT_CLAIMS_AUTO_APPROVE` 設成 0／false／off／no 切回「等站長逐筆核准」。
 */
export function knightClaimsAutoApprove(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.KNIGHT_CLAIMS_AUTO_APPROVE ?? '').trim().toLowerCase();
  return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

export interface PlayerKnightsStoreOptions {
  /** 沒給 = 看 `KNIGHT_CLAIMS_AUTO_APPROVE`（預設直接核准）。 */
  autoApprove?: boolean;
  /** 從玩家 ID 找官方騎士資料夾 ID（開機直接核准舊的 pending 時用）。 */
  resolveKnightId?: (playerId: string) => string | null;
}

export type StoreOpResult<T> = { ok: true; data: T } | { ok: false; code: string; error: string };

let imageOwnerIds: ReadonlySet<string> | null = null;

/**
 * 綁了 GitHub 的騎士資料夾 ID（伺服器映像裡的 `community-bots/_owners.json`；Docker `COPY . .` 帶進來）。
 * 映像只在伺服器重新部署時更新：剛綁的人要等下一次部署才會出現在公開端點（晚放、不會多放）；
 * 剛解除的人在下一次部署前仍在這份，但每日同步另外用 repo 最新的 `_owners.json` 篩，不會再寫進騎士檔。
 */
export function boundKnightIdsFromImage(): ReadonlySet<string> {
  imageOwnerIds ??= new Set(Object.keys(loadOwnersFile()));
  return imageOwnerIds;
}

export class PlayerKnightsStore {
  private state: PlayerKnightsState = emptyPlayerKnightsState();
  private version: string | null = null;
  private loading: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private dirty = false;
  /** 讀到過儲存裡的狀態（或確認還沒有檔案）。讀不到時不直接核准：空的記憶體狀態看不到既有的擁有者。 */
  private loaded = false;
  private loadFailedAt: number | null = null;
  private resolveKnightId: ((playerId: string) => string | null) | null;
  readonly autoApprove: boolean;
  /** 每次改動 +1；persistedGen＝最後一次存成功時已包含到第幾次改動（判斷「這一次改動存到了沒」）。 */
  private gen = 0;
  private persistedGen = 0;
  /**
   * 送出中、還沒確定存到的認領 → 送出前那個 ID 的騎士紀錄（沒有就 undefined）。這些認領不算進待審筆數、
   * 不給站長看；直接核准綁上的騎士也先不對外（對外照送出前的樣子）。
   */
  private readonly unconfirmedClaimIds = new Map<string, PlayerKnightRecord | undefined>();
  /** 存檔撞到衝突、跟儲存合併過幾次（合併過就不收回沒存到的認領：合併可能已經動到別人的認領）。 */
  private merges = 0;

  constructor(
    readonly backend: PlayerKnightsBackend,
    private readonly logger: { warn: (m: string) => void; info?: (m: string) => void } = {
      warn: (m) => console.warn(`[player-knights] ${m}`),
      // eslint-disable-next-line no-console
      info: (m) => console.info(`[player-knights] ${m}`),
    },
    opts: PlayerKnightsStoreOptions = {},
  ) {
    this.autoApprove = opts.autoApprove ?? knightClaimsAutoApprove();
    this.resolveKnightId = opts.resolveKnightId ?? null;
  }

  /** 從玩家 ID 找官方騎士資料夾 ID（開機直接核准舊的 pending 時用，跟站長核准時同一套）。 */
  setKnightIdResolver(fn: ((playerId: string) => string | null) | null): void {
    this.resolveKnightId = fn;
  }

  ready(): Promise<void> {
    // 上一次讀不到儲存：過一段時間再讀一次（不是每個請求都等一次逾時）。
    if (this.loading && !this.loaded && this.loadFailedAt !== null && Date.now() - this.loadFailedAt >= LOAD_RETRY_MS) {
      this.loading = null;
    }
    this.loading ??= (async (): Promise<void> => {
      this.loadFailedAt = null;
      try {
        const got = await this.backend.load();
        if (got) {
          this.state = mergePlayerKnightsStates(got.state, this.state);
          this.version = got.version;
        }
        this.loaded = true;
      } catch (err) {
        this.loadFailedAt = Date.now();
        this.logger.warn(`loading state from ${this.backend.name} failed (${err instanceof Error ? err.message.slice(0, 80) : typeof err})`);
      }
      if (this.autoApprove && this.loaded) {
        try {
          await this.approvePendingWithoutConflict();
        } catch (err) {
          this.logger.warn(`auto-approving pending claims failed (${err instanceof Error ? err.name : typeof err})`);
        }
      }
    })();
    return this.loading;
  }

  getState(): PlayerKnightsState {
    return this.state;
  }

  getPublicPayload(practiceKnightIds: ReadonlySet<string> = boundKnightIdsFromImage()): PublicKnightsPayload {
    const state = this.unconfirmedClaimIds.size === 0 ? this.state : { ...this.state, knights: this.visibleKnights() };
    return buildPublicKnightsPayload(state, { practiceKnightIds });
  }

  /** 對外看到的騎士：送出中的認領綁上的換回送出前的紀錄。 */
  private visibleKnights(): Record<string, PlayerKnightRecord> {
    if (this.unconfirmedClaimIds.size === 0) return this.state.knights;
    const out = emptyRecordMap<PlayerKnightRecord>();
    for (const [key, k] of Object.entries(this.state.knights)) {
      const shown = this.unconfirmed(k) ? this.unconfirmedClaimIds.get(k.claimId as string) : k;
      if (shown) out[key] = shown;
    }
    return out;
  }

  /** 送出中、還沒確定存到的認領綁上的騎士。 */
  private unconfirmed(k: PlayerKnightRecord): boolean {
    return k.claimId !== undefined && this.unconfirmedClaimIds.has(k.claimId);
  }

  /** 帳號擁有的騎士，含送出中還沒確定存到的（擋同一個帳號同時綁兩個 ID 用）。 */
  private ownedKnightByUid(uid: string): PlayerKnightRecord | null {
    for (const k of Object.values(this.state.knights)) {
      if (k.ownerUid === uid) return k;
    }
    return null;
  }

  getClaimsByUid(uid: string): PlayerIdClaim[] {
    return Object.values(this.state.claims)
      .filter((c) => c.uid === uid && !this.unconfirmedClaimIds.has(c.id))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  /** 待站長審核的認領筆數；騎士庫還沒讀進來時回 null（/api/bots/status 只放這個數字）。 */
  pendingClaimCount(): number | null {
    if (!this.loaded) return null;
    let n = 0;
    for (const c of Object.values(this.state.claims)) if (c.status === 'pending' && !this.unconfirmedClaimIds.has(c.id)) n += 1;
    return n;
  }

  getAllClaims(): PlayerIdClaim[] {
    const rank = (s: ClaimStatus): number => (s === 'pending' ? 0 : s === 'approved' ? 1 : 2);
    return Object.values(this.state.claims).filter((c) => !this.unconfirmedClaimIds.has(c.id)).sort((a, b) => {
      const r = rank(a.status) - rank(b.status);
      if (r !== 0) return r;
      return a.createdAt < b.createdAt ? 1 : -1;
    });
  }

  getApprovedKnightByUid(uid: string): PlayerKnightRecord | null {
    const k = this.ownedKnightByUid(uid);
    return k && !this.unconfirmed(k) ? k : null;
  }

  getKnightByPlayerId(playerId: string): PlayerKnightRecord | null {
    const k = this.state.knights[normalizePlayerIdKey(playerId)];
    return k && k.ownerUid && !this.unconfirmed(k) ? k : null;
  }

  getKnightByKnightId(knightId: string): PlayerKnightRecord | null {
    for (const k of Object.values(this.state.knights)) {
      if (k.ownerUid && k.knightId === knightId && !this.unconfirmed(k)) return k;
    }
    return null;
  }

  /**
   * 正式對局即時疊加的第 2 層（`arena/knights.ts` 的 `setLiveKnightAdjustProvider`）。
   * 現在有擁有者 → 擁有者的調整＋練習層（關掉或還沒學到 → null，profile.json 同步進來的也不用）。
   * 網站上有這位騎士、但現在沒有核准的擁有者（撤銷／解除綁定留下的空白紀錄）→ 也不用 profile.json 同步進來的練習層：
   * 那份是前一個擁有者的，綁定已經不在了。網站上完全沒有這位騎士 → null（照 profile.json）。
   */
  liveOverlayFor(knightId: string, baseName: string): (PlayerKnightAdjust & { practice: PlayerKnightPracticeLayer | null }) | { practice: null } | null {
    const playerId = baseName.replace(/^AI騎士_/i, '');
    const rec = this.getKnightByKnightId(knightId) ?? this.getKnightByPlayerId(playerId);
    if (rec) {
      const practice = rec.practice?.enabled && rec.practice.layer ? rec.practice.layer : null;
      return { ...rec.adjust, practice };
    }
    const key = normalizePlayerIdKey(playerId);
    const unbound = Object.values(this.visibleKnights()).some((k) => !k.ownerUid && (k.knightId === knightId || normalizePlayerIdKey(k.playerId) === key));
    return unbound ? { practice: null } : null;
  }

  /**
   * 這筆認領現在能不能直接核准（不用站長看）：ID 沒有別人擁有、帳號還沒綁別的 ID、
   * 也沒有別的帳號在申請／已核准同一個 ID（有爭議的留給站長）。
   */
  private autoApprovable(claim: PlayerIdClaim): boolean {
    if (!this.loaded) return false;
    const key = normalizePlayerIdKey(claim.playerId);
    if (this.state.knights[key]?.ownerUid) return false;
    if (this.ownedKnightByUid(claim.uid)) return false;
    for (const c of Object.values(this.state.claims)) {
      if (c.id === claim.id || normalizePlayerIdKey(c.playerId) !== key) continue;
      if (c.uid !== claim.uid && (c.status === 'pending' || c.status === 'approved')) return false;
      if (c.uid === claim.uid && c.status === 'rejected') return false; // 被退回／撤銷過的再申請，給站長看
    }
    return true;
  }

  /** 把認領的帳號綁到騎士上（同一個擁有者才沿用舊紀錄；被撤銷過或換人的從空白重新開始）。 */
  private static bindKnight(s: PlayerKnightsState, claim: PlayerIdClaim, knightId: string | null, now: string): void {
    const key = normalizePlayerIdKey(claim.playerId);
    const prev = s.knights[key];
    s.knights[key] = prev && prev.ownerUid === claim.uid
      ? { ...prev, ownerUid: claim.uid, claimId: claim.id, knightId, updatedAt: now }
      : { playerId: claim.playerId, knightId, ownerUid: claim.uid, claimId: claim.id, adjust: { schema: 1 }, updatedAt: now, history: [] };
  }

  /**
   * 打開「直接核准」以前留下的 pending：沒有衝突的一次核准（重跑不會重複，只動 pending）。
   * 同一個帳號同時申請好幾個不同 ID 的、或同一個 ID 有好幾個帳號在申請的，留給站長。
   */
  private async approvePendingWithoutConflict(): Promise<void> {
    const pending = Object.values(this.state.claims)
      .filter((c) => c.status === 'pending')
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    const pendingIdsByUid = new Map<string, Set<string>>();
    for (const c of pending) {
      const set = pendingIdsByUid.get(c.uid) ?? new Set<string>();
      set.add(normalizePlayerIdKey(c.playerId));
      pendingIdsByUid.set(c.uid, set);
    }
    const now = new Date().toISOString();
    const approved: PlayerIdClaim[] = [];
    const approvedKeys = new Set<string>();
    const approvedUids = new Set<string>();
    // 因為衝突沒核准的也標記起來（跟送出時就有衝突的一樣），站長只退回另一方再重開機也不會被直接核准。
    const contested: PlayerIdClaim[] = [];
    for (const c of pending) {
      const key = normalizePlayerIdKey(c.playerId);
      if (!validatePlayerId(c.playerId).ok) continue;
      if (c.demotedAt) continue; // 合併時因為衝突改回 pending 的，留給站長
      if (
        (pendingIdsByUid.get(c.uid)?.size ?? 0) !== 1
        || approvedKeys.has(key) || approvedUids.has(c.uid)
        || !this.autoApprovable(c)
      ) {
        contested.push(c);
        continue;
      }
      approved.push(c);
      approvedKeys.add(key);
      approvedUids.add(c.uid);
    }
    if (approved.length === 0 && contested.length === 0) return;
    await this.mutate((s) => {
      for (const c of approved) {
        s.claims[c.id] = { ...c, status: 'approved', reviewedAt: now, reviewedBy: AUTO_REVIEWER, rev: nextRev(c) };
        const knightId = c.knightId ?? this.resolveKnightId?.(c.playerId) ?? s.knights[normalizePlayerIdKey(c.playerId)]?.knightId ?? null;
        PlayerKnightsStore.bindKnight(s, c, knightId, now);
      }
      for (const c of contested) {
        s.claims[c.id] = { ...c, demotedAt: now, rev: nextRev(c) };
      }
      s.updatedAt = now;
    });
    if (approved.length > 0) this.logger.info?.(`auto-approved ${approved.length} pending claim(s)`);
  }

  /** 玩家送出「這個 ID 是我」認領申請（預設沒有衝突就直接核准；有衝突或關掉直接核准時進入 pending，等站長核准）。 */
  async submitClaim(params: {
    uid: string;
    displayName: string;
    playerId: string;
    knightId: string | null;
    note?: string;
  }): Promise<StoreOpResult<PlayerIdClaim>> {
    await this.ready();
    // 讀不到儲存時不收認領：空的記憶體狀態看不到既有的擁有者，收下來的認領合併時會誤當成爭議。
    if (!this.loaded) return { ok: false, code: 'unavailable', error: '暫時讀不到認領資料，請稍後再試' };
    const checkedId = validatePlayerId(params.playerId);
    if (!checkedId.ok) return { ok: false, code: 'invalid_player_id', error: checkedId.error };

    const noteErrors: string[] = [];
    const note = checkOptionalText('補充說明', params.note, CLAIM_NOTE_MAX, noteErrors);
    if (noteErrors.length > 0) return { ok: false, code: 'invalid_note', error: noteErrors[0] };

    const key = normalizePlayerIdKey(checkedId.playerId);
    // 同一個帳號上一筆還在存（例如開兩個分頁）：先別下結論，那筆可能存不進去而被收回。
    if (Object.values(this.state.claims).some((c) => c.uid === params.uid && this.unconfirmedClaimIds.has(c.id))) {
      return { ok: false, code: 'claim_in_flight', error: '上一筆認領還在送出，請稍後到「我的騎士」看結果' };
    }
    const existingOwner = this.state.knights[key]?.ownerUid ? this.state.knights[key] : undefined;
    if (existingOwner && existingOwner.ownerUid !== params.uid) {
      // 別的帳號對這個 ID 的認領還在存（#557）：存不進去會被收回、ID 其實是空的，先請他過幾秒再送，不說「已被認領」。
      if (this.unconfirmed(existingOwner)) {
        return { ok: false, code: 'claim_in_flight', error: '這個玩家 ID 有另一筆認領還在送出，請過幾秒再送一次' };
      }
      return { ok: false, code: 'already_claimed', error: `玩家 ID「${checkedId.playerId}」已被其他帳號認領` };
    }
    if (existingOwner && existingOwner.ownerUid === params.uid) {
      return { ok: false, code: 'already_owned', error: `你已經擁有玩家 ID「${existingOwner.playerId}」` };
    }

    const myExistingKnight = this.ownedKnightByUid(params.uid);
    if (myExistingKnight) {
      return { ok: false, code: 'user_already_has_knight', error: `你的帳號已綁定玩家 ID「${myExistingKnight.playerId}」` };
    }

    const dupPending = Object.values(this.state.claims).find(
      (c) => c.uid === params.uid && c.status === 'pending' && normalizePlayerIdKey(c.playerId) === key,
    );
    if (dupPending) {
      return { ok: false, code: 'duplicate_pending', error: '這個玩家 ID 已有待審核的認領申請' };
    }

    const now = new Date().toISOString();
    const claim: PlayerIdClaim = {
      id: `claim_${Date.now()}_${randomBytes(4).toString('hex')}`,
      uid: params.uid,
      displayName: params.displayName.trim() || params.uid,
      playerId: checkedId.playerId,
      knightId: params.knightId,
      ...(note ? { note } : {}),
      status: 'pending',
      createdAt: now,
    };
    if (this.autoApprove && this.autoApprovable(claim)) {
      claim.status = 'approved';
      claim.reviewedAt = now;
      claim.reviewedBy = AUTO_REVIEWER;
      claim.rev = 1;
    } else if (this.autoApprove) {
      // 送出時就有衝突：留給站長，之後站長只退回爭議的另一方再重開機，也不會被直接核准。
      claim.demotedAt = now;
    }

    const prevKnight = this.state.knights[key];
    this.unconfirmedClaimIds.set(claim.id, prevKnight);
    const saved = await this.mutate(
      (s) => {
        s.claims[claim.id] = claim;
        if (claim.status === 'approved') {
          PlayerKnightsStore.bindKnight(s, claim, claim.knightId ?? s.knights[key]?.knightId ?? null, now);
        }
        s.updatedAt = now;
      },
      // 沒存進騎士庫：在寫入佇列裡、下一輪存檔之前收回這筆（站長還沒動過才收；直接核准綁上的騎士也還原），
      // 玩家看到「沒存到、請再試」，重送不會撞到 duplicate_pending／already_owned。萬一其實已寫進去（逾時），
      // 之後衝突合併會帶回來，等同送成功。
      (s) => {
        const c = s.claims[claim.id];
        if (!c || !(c.status === 'pending' || c.reviewedBy === AUTO_REVIEWER)) return;
        delete s.claims[claim.id];
        if (s.knights[key]?.claimId === claim.id) {
          if (prevKnight) s.knights[key] = prevKnight;
          else delete s.knights[key];
        }
      },
    );
    this.unconfirmedClaimIds.delete(claim.id);
    if (!saved) {
      return { ok: false, code: 'persist_failed', error: '認領沒有存到，請稍後再試一次' };
    }
    // 寫入衝突合併時可能被改回 pending（另一台同時核准了同一個 ID），回傳合併後的狀態。
    return { ok: true, data: this.state.claims[claim.id] ?? claim };
  }

  /** 站長逐筆核准或退回認領申請。 */
  async reviewClaim(params: {
    claimId: string;
    decision: 'approved' | 'rejected';
    adminEmail: string;
    reason?: string;
    resolveKnightId?: (playerId: string) => string | null;
  }): Promise<StoreOpResult<PlayerIdClaim>> {
    await this.ready();
    const existing = this.state.claims[params.claimId];
    if (!existing) return { ok: false, code: 'not_found', error: '找不到這筆認領申請' };
    if (existing.status !== 'pending') {
      return { ok: false, code: 'already_reviewed', error: `這筆申請已經處理過（${existing.status}）` };
    }

    const reasonErrors: string[] = [];
    const reason = checkOptionalText('審核備註', params.reason, CLAIM_NOTE_MAX, reasonErrors);
    if (reasonErrors.length > 0) return { ok: false, code: 'invalid_reason', error: reasonErrors[0] };

    const key = normalizePlayerIdKey(existing.playerId);
    if (params.decision === 'approved') {
      const owned = this.state.knights[key];
      if (owned?.ownerUid && owned.ownerUid !== existing.uid) {
        return { ok: false, code: 'already_claimed', error: `玩家 ID「${existing.playerId}」已被其他帳號認領` };
      }
      const userOwned = this.ownedKnightByUid(existing.uid);
      if (userOwned && normalizePlayerIdKey(userOwned.playerId) !== key) {
        return { ok: false, code: 'user_already_has_knight', error: `該帳號已綁定其他玩家 ID（${userOwned.playerId}）` };
      }
    }

    const now = new Date().toISOString();
    const existingRest: PlayerIdClaim = { ...existing };
    delete existingRest.demotedAt;
    const updatedClaim: PlayerIdClaim = {
      ...existingRest,
      status: params.decision,
      reviewedAt: now,
      reviewedBy: params.adminEmail,
      ...(reason ? { reviewReason: reason } : {}),
      rev: nextRev(existing),
    };

    await this.mutate((s) => {
      s.claims[existing.id] = updatedClaim;
      if (params.decision === 'approved') {
        const knightId = existing.knightId ?? params.resolveKnightId?.(existing.playerId) ?? s.knights[key]?.knightId ?? null;
        PlayerKnightsStore.bindKnight(s, existing, knightId, now);
      }
      s.updatedAt = now;
    });

    return { ok: true, data: updatedClaim };
  }

  /**
   * 站長撤銷一筆已核准的認領（直接核准以後有人反應認錯人時用）。
   * 認領改成 rejected；騎士解除綁定，原擁有者的調整、改動紀錄、練習層、發言一起清掉（留一筆沒有擁有者的空白紀錄，
   * 多台伺服器合併時才不會被舊的那份蓋回來）。之後別的帳號可以重新認領這個 ID。
   */
  async revokeClaim(params: { claimId: string; adminEmail: string; reason?: string }): Promise<StoreOpResult<PlayerIdClaim>> {
    await this.ready();
    const existing = this.state.claims[params.claimId];
    if (!existing) return { ok: false, code: 'not_found', error: '找不到這筆認領申請' };
    if (existing.status !== 'approved') {
      return { ok: false, code: 'not_approved', error: `只能撤銷已核准的認領（這筆是 ${existing.status}）` };
    }
    const reasonErrors: string[] = [];
    const reason = checkOptionalText('撤銷原因', params.reason, CLAIM_NOTE_MAX, reasonErrors);
    if (reasonErrors.length > 0) return { ok: false, code: 'invalid_reason', error: reasonErrors[0] };

    const now = new Date().toISOString();
    const existingRest: PlayerIdClaim = { ...existing };
    delete existingRest.demotedAt;
    const updatedClaim: PlayerIdClaim = {
      ...existingRest,
      status: 'rejected',
      reviewedAt: now,
      reviewedBy: params.adminEmail,
      ...(reason ? { reviewReason: reason } : { reviewReason: '站長撤銷' }),
      rev: nextRev(existing),
    };
    const key = normalizePlayerIdKey(existing.playerId);
    await this.mutate((s) => {
      s.claims[existing.id] = updatedClaim;
      // 同一個帳號在這個 ID 上的其他核准（兩台同時自動核准留下的重複）一起撤銷，舊的那筆才不會把綁定帶回來。
      for (const c of Object.values(s.claims)) {
        if (c.id === existing.id || c.uid !== existing.uid || c.status !== 'approved' || normalizePlayerIdKey(c.playerId) !== key) continue;
        const dup: PlayerIdClaim = { ...c, status: 'rejected', reviewedAt: now, reviewedBy: params.adminEmail, reviewReason: updatedClaim.reviewReason, rev: nextRev(c) };
        delete dup.demotedAt;
        s.claims[c.id] = dup;
      }
      const k = s.knights[key];
      if (k && k.ownerUid === existing.uid) {
        s.knights[key] = { playerId: k.playerId, knightId: k.knightId, ownerUid: '', adjust: { schema: 1 }, updatedAt: now, history: [] };
      }
      s.updatedAt = now;
    });
    return { ok: true, data: updatedClaim };
  }

  /** 已核准的玩家更新自己的第 2 層 `adjust` 並寫入私人改動紀錄。 */
  async saveAdjust(params: {
    uid: string;
    adjust: unknown;
    feedback?: string;
    source?: string;
  }): Promise<StoreOpResult<{ record: PlayerKnightRecord; warnings: string[] }>> {
    await this.ready();
    const owned = this.getApprovedKnightByUid(params.uid);
    if (!owned) {
      return { ok: false, code: 'not_approved', error: '請先完成玩家 ID 認領並由站長核准，才能調整自己的騎士' };
    }

    const validated = validatePlayerKnightAdjust(params.adjust);
    if (!validated.ok || !validated.adjust) {
      return { ok: false, code: 'invalid_adjust', error: validated.errors.join('；') };
    }

    const fbErrors: string[] = [];
    const feedback = checkOptionalText('回饋說明', params.feedback, FEEDBACK_MAX, fbErrors, { allowMention: false });
    if (fbErrors.length > 0) return { ok: false, code: 'invalid_feedback', error: fbErrors[0] };

    const source = (params.source?.trim() || validated.adjust.source || 'web').slice(0, 64);
    const nextAdjust: PlayerKnightAdjust = { ...validated.adjust, source };
    const now = new Date().toISOString();
    const summary = summarizeAdjustDiff(owned.adjust, nextAdjust);
    const entry: PlayerKnightHistoryEntry = {
      id: `adj_${Date.now()}_${randomBytes(3).toString('hex')}`,
      at: now,
      byUid: params.uid,
      source,
      ...(nextAdjust.note ? { note: nextAdjust.note } : {}),
      ...(feedback ? { feedback } : {}),
      summary,
      adjust: nextAdjust,
    };

    const key = normalizePlayerIdKey(owned.playerId);
    let saved!: PlayerKnightRecord;
    await this.mutate((s) => {
      const current = s.knights[key];
      const history = [...(current?.history ?? []), entry].slice(-HISTORY_MAX);
      saved = {
        ...owned,
        adjust: nextAdjust,
        updatedAt: now,
        history,
      };
      s.knights[key] = saved;
      s.updatedAt = now;
    });

    return { ok: true, data: { record: saved, warnings: validated.warnings } };
  }

  /**
   * 擁有者存自己騎士的個性化發言（站長 2026-12-09）。只認「登入帳號 = 這隻騎士已核准的擁有者」，
   * 不收別人的 playerId：要改哪一隻完全由伺服器從 uid 查出來。整份取代；空物件 = 全部清掉。
   */
  async saveLines(params: { uid: string; lines: unknown }): Promise<StoreOpResult<PlayerKnightRecord>> {
    await this.ready();
    const owned = this.getApprovedKnightByUid(params.uid);
    if (!owned) return { ok: false, code: 'not_approved', error: '請先完成玩家 ID 認領並由站長核准，才能設定自己騎士的發言' };
    const checked = validateKnightLines(params.lines);
    if (!checked.ok) return { ok: false, code: 'invalid_lines', error: checked.errors.join('；') };
    const now = new Date().toISOString();
    const key = normalizePlayerIdKey(owned.playerId);
    let saved!: PlayerKnightRecord;
    await this.mutate((s) => {
      const current = s.knights[key] ?? owned;
      const { lines: _old, ...rest } = current;
      void _old;
      saved = { ...rest, ...(Object.keys(checked.lines).length > 0 ? { lines: checked.lines } : {}), updatedAt: now };
      s.knights[key] = saved;
      s.updatedAt = now;
    });
    return { ok: true, data: saved };
  }

  /**
   * 打開／關掉「用我的練習局訓練我的 AI騎士」（只有已核准、騎士屬於這個帳號的人）。
   * 關掉：不再用練習局，已經學到的練習層、上一次的結果一起清掉。
   */
  async setPracticeEnabled(params: { uid: string; enabled: boolean }): Promise<StoreOpResult<PlayerKnightRecord>> {
    await this.ready();
    const owned = this.getApprovedKnightByUid(params.uid);
    if (!owned) return { ok: false, code: 'not_approved', error: '請先完成玩家 ID 認領並由站長核准，才能用練習局訓練自己的騎士' };
    const now = new Date().toISOString();
    const key = normalizePlayerIdKey(owned.playerId);
    let saved!: PlayerKnightRecord;
    await this.mutate((s) => {
      const current = s.knights[key] ?? owned;
      const generation = (current.practice?.generation ?? 0) + 1;
      const practice: PlayerKnightPractice = params.enabled
        ? { ...(current.practice?.enabled ? current.practice : {}), enabled: true, changedAt: now, generation }
        : { enabled: false, changedAt: now, generation };
      saved = { ...current, practice, updatedAt: now };
      s.knights[key] = saved;
      s.updatedAt = now;
    });
    return { ok: true, data: saved };
  }

  /**
   * 存一次「用我的練習局更新」的結果。玩家在擬合途中關掉了、或騎士已經不是這個帳號的 → 不存（not_enabled／not_approved）。
   * `generation` = 擬合開始時記下的 `practice.generation`；中途開／關過（就算又打開了）→ 不存（stale）。
   * `layer` 只有在 `run.changed` 時換掉；沒有改到東西時練習層照舊、只更新上一次的結果。
   */
  async savePracticeRun(params: {
    uid: string;
    generation: number;
    /** 擬合開始時的綁定（`practiceBindingOf`）；撤銷後重新綁定（換 ID 或同 ID 新的認領）的騎士不收前一次綁定的結果。 */
    binding?: string;
    run: PlayerKnightPracticeRun;
    layer?: PlayerKnightPracticeLayer;
  }): Promise<StoreOpResult<PlayerKnightRecord>> {
    await this.ready();
    // 從這裡到 mutate 套用之間沒有 await：核對和寫入看到的是同一份狀態。
    const owned = this.getApprovedKnightByUid(params.uid);
    if (!owned) return { ok: false, code: 'not_approved', error: '騎士已經不屬於這個帳號' };
    if (!owned.practice?.enabled) return { ok: false, code: 'not_enabled', error: '「用我的練習局訓練」已經關掉了' };
    if (owned.practice.generation !== params.generation) return { ok: false, code: 'stale', error: '擬合途中開關被改過，這次結果不用' };
    if (params.binding !== undefined && practiceBindingOf(owned) !== params.binding) return { ok: false, code: 'stale', error: '擬合途中騎士換了綁定，這次結果不用' };
    const now = new Date().toISOString();
    const key = normalizePlayerIdKey(owned.playerId);
    const layer = params.run.changed ? normalizePracticeLayer(params.layer) : undefined;
    let saved!: PlayerKnightRecord;
    await this.mutate((s) => {
      const current = s.knights[key] ?? owned;
      const prev: PlayerKnightPractice = current.practice ?? owned.practice!;
      const practice: PlayerKnightPractice = { ...prev, last: { ...params.run, changes: params.run.changes.slice(0, 20) } };
      if (params.run.changed) {
        if (layer) {
          practice.layer = layer;
          practice.fittedAt = params.run.ranAt;
          practice.games = params.run.games;
          practice.decisions = params.run.decisions;
        } else {
          delete practice.layer;
          delete practice.fittedAt;
          delete practice.games;
          delete practice.decisions;
        }
      }
      saved = { ...current, practice, updatedAt: now };
      s.knights[key] = saved;
      s.updatedAt = now;
    });
    return { ok: true, data: saved };
  }

  /**
   * 改狀態並排進寫入佇列；resolve 成 true＝有一次成功的存檔已包含這次改動（自己這輪或同一批的前一輪），
   * false＝排到的那輪沒存到。
   */
  private mutate(fn: (s: PlayerKnightsState) => void, onNotSaved?: (s: PlayerKnightsState) => void): Promise<boolean> {
    fn(this.state);
    this.dirty = true;
    const mine = ++this.gen;
    const mergesBefore = this.merges;
    const result = this.writing
      .then(() => this.flush())
      .then(() => {
        const ok = this.persistedGen >= mine;
        // 在佇列裡收尾：下一輪存檔一定在這之後才拿 state。合併過就不收（合併可能因為這筆改了別人的認領，
        // 收掉這筆也改不回去；留著讓下一輪存檔一起存）。
        if (!ok && onNotSaved && this.merges === mergesBefore) onNotSaved(this.state);
        return ok;
      });
    this.writing = result.then(() => undefined);
    return result;
  }

  private async flush(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // backend.save 一開始就把 state 序列化，所以這輪存的是到 gen 為止的改動。
        const gen = this.gen;
        const res = await this.backend.save(this.state, this.version);
        if (res.ok) {
          this.version = res.version;
          this.persistedGen = Math.max(this.persistedGen, gen);
          this.loaded = true;
          return;
        }
        if (!res.conflict) break;
        const fresh = await this.backend.load();
        if (fresh) {
          this.state = mergePlayerKnightsStates(fresh.state, this.state);
          this.merges += 1;
          this.version = fresh.version;
          this.loaded = true;
        } else {
          this.version = null;
        }
      } catch (err) {
        this.logger.warn(`saving state to ${this.backend.name} failed (${err instanceof Error ? err.message.slice(0, 80) : typeof err})`);
        break;
      }
    }
    this.dirty = true;
  }
}

let singleton: PlayerKnightsStore | null = null;

export function getPlayerKnightsStore(): PlayerKnightsStore {
  if (!singleton) {
    const cfg = playerKnightsRepoConfig();
    const backend: PlayerKnightsBackend = cfg
      ? new GitHubPlayerKnightsBackend(cfg)
      : new MemoryPlayerKnightsBackend();
    if (!cfg) {
      console.warn('[player-knights] GITHUB_ACCOUNTS_REPO/TOKEN not set; using in-memory store');
    }
    singleton = new PlayerKnightsStore(backend);
  }
  return singleton;
}
