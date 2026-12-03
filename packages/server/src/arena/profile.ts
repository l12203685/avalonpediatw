/**
 * AI 擂台的機器人設定檔（profile.json，第 1 階段：資料，不是程式）。
 *
 * 一隻機器人 = 百科AI 的引擎 ＋ 白名單裡的風格開關（`knobs.ts`）。這個模組是純函式、不讀檔：
 * 社群資料夾（`community-bots/<id>/profile.json`）、CLI 的 `arena:check`，以及之後網站上直接調的機器人
 * （「代理騎士」，存在伺服器、匯出成 profile 清單）都用同一份檢查與同一套解析。
 */
import { validateChatMood, type ChatMoodConfig } from '@avalon/shared';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../ai/AgentTuning';
import { isIronLogicKey } from '../ai/IronLogic';
import { ARENA_KNOBS, knobFor } from './knobs';
import { validateResidual, type ResidualWeights } from './residual';
import { validateImitation, type ImitationWeights } from './imitation';
import { validateImitation4, type Imitation4Layer } from './imitation4';
import { validateSamples, type KnightSamples } from './samples';

export const PROFILE_SCHEMA_VERSION = 1;
/**
 * schema 2 = schema 1 ＋ `residual`（AI騎士 精準度 v2 的每人殘差層權重，`residual.ts`）。只有官方 AI騎士 可以用；
 * 社群投稿照舊只能調開關（schema 1）。
 */
export const PROFILE_SCHEMA_RESIDUAL = 2;

export const ARENA_ROLES = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as const;
export type ArenaRole = typeof ARENA_ROLES[number];
export type ArenaSide = 'good' | 'evil';

/** 殘差層可個別關閉的動作種類（adjust.json 的 `residualOff`）。 */
export const RESIDUAL_ACTIONS = ['team', 'vote', 'quest', 'lakeTarget', 'lakeClaim', 'assassinate'] as const;
export type ResidualAction = typeof RESIDUAL_ACTIONS[number];

export type KnobValues = Partial<Record<keyof AgentTuning, number | boolean>>;

export interface BotProfile {
  schema: number;
  /** 顯示名稱（排行榜上的名字）。 */
  name: string;
  /** 作者自己選擇公開的 GitHub 帳號（不含 @）。 */
  author: string;
  /** 打法說明（作者自己寫的一段話）。 */
  style: string;
  /** 官方的 AI騎士（只有 `community-bots/_knights/` 裡的可以、而且一定要寫 `true`；作者固定 `HOUSE_AUTHOR`）。 */
  official?: boolean;
  /** 對應的玩家 ID（官方 AI騎士 統一模型：名字須為 `AI騎士_{playerId}`；站長 2026-11-27 起不帶數字，舊的 `_{##}` 照樣收）。 */
  playerId?: string;
  /** 第 1 層擬合狀態（`'none'` = 尚無牌譜／預設引擎；`'fitted'` = 已從牌譜擬合）。 */
  fit?: 'none' | 'fitted';
  /** 所有座位都套用的開關。 */
  overrides?: KnobValues;
  /** 只在這一邊套用（後蓋前：overrides → sides → roles）。 */
  sides?: Partial<Record<ArenaSide, KnobValues>>;
  /** 只在拿到這個角色時套用。 */
  roles?: Partial<Record<ArenaRole, KnobValues>>;
  /** 每人殘差層（schema 2，只有官方 AI騎士）：引擎決定之後，用那位玩家自己的牌局學到的權重重新打分。 */
  residual?: ResidualWeights;
  /** AI騎士 v3 模仿層（`imitation.ts`；全體 ＋ 他自己那一層加好的權重）。有它時上桌用 v3，`KNIGHT_MODEL=v2` 退回 `residual`。 */
  imitation?: ImitationWeights;
  /** AI騎士 v4 每人那一層（`imitation4.ts`；全體那一份在 `knightModel4.json`）。要和 `imitation` 一起有；`KNIGHT_MODEL=v3` 退回 v3。 */
  imitation4?: Imitation4Layer;
  /** 學習樣本數（只有官方 AI騎士；擬合程式從真人局算的數字，`samples.ts`）。 */
  samples?: KnightSamples;
  /** 合併第 2 層（adjust.json）後要停用殘差層的動作清單。 */
  residualOff?: ResidualAction[];
  /** 附加功能「發言狀態影響行為」（只有官方 AI騎士，來自第 2 層；預設關，`@avalon/shared` 的 `knightChatMood.ts`）。 */
  chatMood?: ChatMoodConfig;
  /**
   * 練習層（只有官方 AI騎士；站長 2026-12-03）：玩家在網站上打開「用我的練習局訓練我的 AI騎士」、按「用我的練習局更新」後
   * 通過留出檢查的開關值（`practiceFit.ts`）。綁 GitHub 的騎士由 `knights-practice-sync.yml` 同步進 profile.json。
   * 套用順序：預設 → 第 1 層（overrides → sides → roles）→ 練習層（sides → roles）→ 第 2 層。只有開關值，沒有任何一局的內容。
   */
  practice?: PracticeLayer;
}

/** 練習層（profile.json 的 `practice`）。 */
export interface PracticeLayer {
  schema: 1;
  /** 什麼時候擬合的（ISO 時間）。 */
  fittedAt: string;
  /** 用了幾局練習局、玩家自己座位的幾個決策點（只有數字）。 */
  games: number;
  decisions: number;
  sides?: Partial<Record<ArenaSide, KnobValues>>;
  roles?: Partial<Record<ArenaRole, KnobValues>>;
}

/** 第 2 層（玩家自己的調整：`community-bots/_knights/<id>/adjust.json`）。重新擬合只改 profile.json，這一層保留。 */
export interface KnightAdjust {
  schema: 1;
  /** 玩家對這次調整的說明（選填）。 */
  note?: string;
  /** 調整來源標記（例如 web、pr、migrated-from-community-bots/huohuo）。 */
  source?: string;
  overrides?: KnobValues;
  sides?: Partial<Record<ArenaSide, KnobValues>>;
  roles?: Partial<Record<ArenaRole, KnobValues>>;
  /** 在這些動作停用殘差層，改照第 1＋2 層開關決定。 */
  residualOff?: ResidualAction[];
  /** 附加功能「發言狀態影響行為」（選填，預設關；站長 2026-11-30）。 */
  chatMood?: ChatMoodConfig;
}

export interface AdjustValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  adjust?: KnightAdjust;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  profile?: BotProfile;
}

export const BOT_ID_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
export const GITHUB_HANDLE_RE = /^(?!-)[A-Za-z0-9-]{1,39}$/;
export const NAME_MAX = 24;
export const STYLE_MAX = 300;

/**
 * 官方的 AI騎士（`community-bots/_knights/`，依玩家風格建立；站長 2026-11-26）：profile 寫 `"official": true`、
 * 作者固定是這個名字（不是 GitHub 帳號），不受「一人一隻」限制。社群投稿不能寫 `official`、不能用這個作者、
 * 也不能用「AI騎士」開頭的名字（不能冒充官方騎士）。
 */
export const HOUSE_AUTHOR = 'AI騎士團';
/** 官方騎士名字的開頭（比對前先 NFKC、轉小寫、拿掉空白和分隔符號：「ＡＩ 騎士」「ai_騎士」都算）。 */
export const HOUSE_NAME_PREFIX = 'ai騎士';

/** 保留字：不能冒充官方或管理員（大小寫、空白不分）。 */
const RESERVED_NAME_PARTS = ['百科ai', '百科機器人', 'avalonpedia', '官方', 'official', '管理員', 'admin', '站長', 'moderator'];

const URL_RE = /(https?:\/\/|www\.)/i;
const MENTION_RE = /@[A-Za-z0-9-]/;
// 控制字元與看不見的字元（零寬、雙向控制）會讓名字看起來和實際不同。
// eslint-disable-next-line no-control-regex
const INVISIBLE_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/;

/** 名字比對用：全形→半形、小寫、拿掉空白與常見分隔符號（_ - . ・ · • | / \）。 */
function foldName(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/[\s_\-.・·•|/\\]+/g, '');
}

/** 這個名字是不是冒充官方的 AI騎士（「AI騎士」開頭；大小寫、全半形、空白、分隔符號不分）。 */
export function isHouseKnightName(name: string): boolean {
  return foldName(name).startsWith(HOUSE_NAME_PREFIX);
}

const TOP_KEYS = new Set(['schema', 'name', 'author', 'style', 'tag', 'official', 'playerId', 'fit', 'overrides', 'sides', 'roles', 'residual', 'imitation', 'imitation4', 'residualOff', 'samples', 'chatMood', 'practice']);
const ADJUST_KEYS = new Set(['schema', 'note', 'source', 'overrides', 'sides', 'roles', 'residualOff', 'chatMood']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function checkText(label: string, v: unknown, max: number, errors: string[], opts: { multiline?: boolean } = {}): string | undefined {
  if (typeof v !== 'string') { errors.push(`${label} 要是文字`); return undefined; }
  const s = v.trim();
  if (s.length === 0) { errors.push(`${label} 不能空白`); return undefined; }
  if ([...s].length > max) errors.push(`${label} 最多 ${max} 個字（現在 ${[...s].length}）`);
  const invisible = opts.multiline ? s.replace(/\n/g, '') : s;
  if (INVISIBLE_RE.test(invisible)) errors.push(`${label} 不能有控制字元或看不見的字元`);
  if (URL_RE.test(s)) errors.push(`${label} 不能放網址`);
  if (MENTION_RE.test(s)) errors.push(`${label} 不能 @ 別人`);
  return s;
}

function checkKnobs(where: string, raw: unknown, errors: string[], warnings: string[], side?: ArenaSide | 'role', role?: ArenaRole): KnobValues | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) { errors.push(`${where} 要是物件 {"開關": 值}`); return undefined; }
  const out: KnobValues = {};
  for (const [key, value] of Object.entries(raw)) {
    const knob = knobFor(key);
    if (!knob) { errors.push(`${where}.${key}：不在開放的開關清單裡（見 community-bots/README.md）`); continue; }
    if (knob.kind === 'boolean') {
      if (typeof value !== 'boolean') { errors.push(`${where}.${key} 要是 true 或 false`); continue; }
    } else {
      if (typeof value !== 'number' || !Number.isFinite(value)) { errors.push(`${where}.${key} 要是數字`); continue; }
      if (value < knob.min || value > knob.max) { errors.push(`${where}.${key} 要在 ${knob.min} 到 ${knob.max} 之間（現在 ${value}）`); continue; }
    }
    // 放在不會用到的區塊：沒有作用，但不算錯。
    if (side === 'good' && knob.side !== 'good') warnings.push(`${where}.${key} 是紅方／刺客的開關，放在藍方區塊沒有作用`);
    if (side === 'evil' && knob.side === 'good') warnings.push(`${where}.${key} 是藍方的開關，放在紅方區塊沒有作用`);
    if (side === 'role' && role) {
      const good = role === 'merlin' || role === 'percival' || role === 'loyal';
      if (good && knob.side !== 'good') warnings.push(`${where}.${key} 是紅方／刺客的開關，${role} 用不到`);
      if (!good && knob.side === 'good') warnings.push(`${where}.${key} 是藍方的開關，${role} 用不到`);
    }
    (out as Record<string, number | boolean>)[key] = value;
  }
  return out;
}

/**
 * 檢查一份 profile（JSON.parse 之後的物件）。`id` 是資料夾名稱（社群資料夾才有）。
 * 只看格式、白名單與範圍；「一人一隻」「名字重複」是整個名冊的檢查（`validateRoster`）。
 */
export function validateProfile(raw: unknown, id?: string, opts: { house?: boolean } = {}): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (id !== undefined && !BOT_ID_RE.test(id)) {
    errors.push(`資料夾名稱「${id}」只能用小寫英文、數字、減號，2–32 個字，開頭不能是減號`);
  }
  if (!isPlainObject(raw)) return { ok: false, errors: [...errors, 'profile.json 要是一個 JSON 物件'], warnings };
  for (const key of Object.keys(raw)) if (!TOP_KEYS.has(key)) errors.push(`不認得的欄位「${key}」`);
  const schema = raw.schema === PROFILE_SCHEMA_RESIDUAL && opts.house ? PROFILE_SCHEMA_RESIDUAL : PROFILE_SCHEMA_VERSION;
  if (raw.schema !== schema) {
    errors.push(raw.schema === PROFILE_SCHEMA_RESIDUAL ? 'schema 2（殘差層）只給官方的 AI騎士（community-bots/_knights/）用' : `schema 要是 ${PROFILE_SCHEMA_VERSION}`);
  }
  let residual: ResidualWeights | undefined;
  if (raw.residual !== undefined) {
    if (!opts.house) errors.push('residual（殘差層權重）只給官方的 AI騎士 用；社群投稿只能調開關');
    else if (raw.schema !== PROFILE_SCHEMA_RESIDUAL) errors.push('有 residual 時 schema 要是 2');
    else residual = validateResidual(raw.residual, errors);
  }
  let imitation: ImitationWeights | undefined;
  if (raw.imitation !== undefined) {
    if (!opts.house) errors.push('imitation（v3 模仿層權重）只給官方的 AI騎士 用；社群投稿只能調開關');
    else if (raw.schema !== PROFILE_SCHEMA_RESIDUAL) errors.push('有 imitation 時 schema 要是 2');
    else imitation = validateImitation(raw.imitation, errors);
  }
  let imitation4: Imitation4Layer | undefined;
  if (raw.imitation4 !== undefined) {
    if (!opts.house) errors.push('imitation4（v4 每人那一層）只給官方的 AI騎士 用；社群投稿只能調開關');
    else if (raw.schema !== PROFILE_SCHEMA_RESIDUAL) errors.push('有 imitation4 時 schema 要是 2');
    else imitation4 = validateImitation4(raw.imitation4, errors);
  }
  let samples: KnightSamples | undefined;
  if (raw.samples !== undefined) {
    if (!opts.house) errors.push('samples（學習樣本數）只給官方的 AI騎士 用');
    else samples = validateSamples(raw.samples, errors);
  }
  const name = checkText('name', raw.name, NAME_MAX, errors);
  if (name) {
    const folded = name.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    const hit = RESERVED_NAME_PARTS.find((p) => folded.includes(p));
    if (hit) errors.push(`name 不能包含「${hit}」（保留給官方）`);
    // 站長 2026-11-26：百科AI 改名 AI騎士_{風格}_{##}。「AI騎士」開頭的名字只給官方的風格騎士（_knights/）。
    if (!opts.house && isHouseKnightName(name)) errors.push('name 不能用「AI騎士」開頭（AI騎士_ 這類名字保留給官方的 AI騎士）');
  }
  if (opts.house && raw.official !== true) errors.push('官方 AI騎士 的 profile 要寫 "official": true');
  if (!opts.house && raw.official !== undefined) errors.push('official 只給官方的 AI騎士（community-bots/_knights/）用');
  let playerId: string | undefined;
  if (raw.playerId !== undefined) {
    if (!opts.house) errors.push('playerId 只給官方的 AI騎士（community-bots/_knights/）用');
    else {
      playerId = checkText('playerId', raw.playerId, 16, errors);
      if (playerId && name && !new RegExp(`^AI騎士_${playerId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:_\\d{2})?$`).test(name)) {
        errors.push(`name 要符合 AI騎士_${playerId}（現在「${name}」）`);
      }
    }
  }
  let fit: 'none' | 'fitted' | undefined;
  if (raw.fit !== undefined) {
    if (!opts.house) errors.push('fit 只給官方的 AI騎士（community-bots/_knights/）用');
    else if (raw.fit !== 'none' && raw.fit !== 'fitted') errors.push('fit 只能是 "none" 或 "fitted"');
    else fit = raw.fit;
  }
  let residualOff: ResidualAction[] | undefined;
  if (raw.residualOff !== undefined) {
    if (!opts.house) errors.push('residualOff 只給官方的 AI騎士（community-bots/_knights/）用');
    else residualOff = checkResidualOff(raw.residualOff, errors);
  }
  let chatMood: ChatMoodConfig | undefined;
  if (raw.chatMood !== undefined) {
    if (!opts.house) errors.push('chatMood（發言狀態影響行為）只給官方的 AI騎士 用（擂台沒有聊天，社群投稿用不到）');
    else chatMood = validateChatMood(raw.chatMood, errors);
  }
  let practice: PracticeLayer | undefined;
  if (raw.practice !== undefined) {
    if (!opts.house) errors.push('practice（練習層）只給官方的 AI騎士 用（網站上同步進來的）');
    else practice = validatePracticeLayer(raw.practice, errors, warnings);
  }
  let author: string | undefined;
  if (opts.house) {
    if (raw.author !== HOUSE_AUTHOR) errors.push(`官方 AI騎士 的 author 要是「${HOUSE_AUTHOR}」`);
    else author = HOUSE_AUTHOR;
  } else if (typeof raw.author !== 'string' || !GITHUB_HANDLE_RE.test(raw.author)) {
    errors.push('author 要是你的 GitHub 帳號（英文、數字、減號，不含 @）');
  } else author = raw.author;
  const style = checkText('style', raw.style, STYLE_MAX, errors, { multiline: true });
  // 舊欄位 `tag`（風格稱號）：站長 2026-11-30 裁定不再取稱號、也不顯示——還寫著的照樣收（不讓舊檔案過不了），但丟掉。
  if (raw.tag !== undefined) warnings.push('tag（風格稱號）已經不用了，不會顯示；請把它拿掉');
  const overrides = checkKnobs('overrides', raw.overrides, errors, warnings);
  let sides: BotProfile['sides'];
  if (raw.sides !== undefined) {
    if (!isPlainObject(raw.sides)) errors.push('sides 要是物件 {"good": {...}, "evil": {...}}');
    else {
      sides = {};
      for (const [k, v] of Object.entries(raw.sides)) {
        if (k !== 'good' && k !== 'evil') { errors.push(`sides 只能有 good、evil，不認得「${k}」`); continue; }
        const vals = checkKnobs(`sides.${k}`, v, errors, warnings, k);
        if (vals) sides[k] = vals;
      }
    }
  }
  let roles: BotProfile['roles'];
  if (raw.roles !== undefined) {
    if (!isPlainObject(raw.roles)) errors.push('roles 要是物件 {"merlin": {...}, ...}');
    else {
      roles = {};
      for (const [k, v] of Object.entries(raw.roles)) {
        if (!(ARENA_ROLES as readonly string[]).includes(k)) { errors.push(`roles 不認得角色「${k}」（可用：${ARENA_ROLES.join('、')}）`); continue; }
        const vals = checkKnobs(`roles.${k}`, v, errors, warnings, 'role', k as ArenaRole);
        if (vals) roles[k as ArenaRole] = vals;
      }
    }
  }
  const knobCount = Object.keys(overrides ?? {}).length
    + Object.values(sides ?? {}).reduce((n, v) => n + Object.keys(v ?? {}).length, 0)
    + Object.values(roles ?? {}).reduce((n, v) => n + Object.keys(v ?? {}).length, 0);
  if (errors.length === 0 && knobCount === 0 && !residual && !imitation) warnings.push('沒有改任何開關：這隻會和AI騎士 打得一模一樣');
  if (errors.length > 0) return { ok: false, errors, warnings };
  const profile: BotProfile = { schema, name: name!, author: author!, style: style! };
  if (opts.house) profile.official = true;
  if (playerId) profile.playerId = playerId;
  if (fit) profile.fit = fit;
  if (overrides) profile.overrides = overrides;
  if (sides) profile.sides = sides;
  if (roles) profile.roles = roles;
  if (residual) profile.residual = residual;
  if (imitation) profile.imitation = imitation;
  if (imitation4) profile.imitation4 = imitation4;
  if (samples) profile.samples = samples;
  if (residualOff && residualOff.length > 0) profile.residualOff = residualOff;
  if (chatMood) profile.chatMood = chatMood;
  if (practice) profile.practice = practice;
  return { ok: true, errors, warnings, profile };
}

const PRACTICE_KEYS = new Set(['schema', 'fittedAt', 'games', 'decisions', 'sides', 'roles']);
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** 檢查練習層：只有開關值（sides／roles）、擬合時間與兩個數字。 */
export function validatePracticeLayer(raw: unknown, errors: string[], warnings: string[] = []): PracticeLayer | undefined {
  if (!isPlainObject(raw)) { errors.push('practice 要是物件'); return undefined; }
  for (const key of Object.keys(raw)) if (!PRACTICE_KEYS.has(key)) errors.push(`practice 不認得的欄位「${key}」`);
  if (raw.schema !== 1) errors.push('practice.schema 要是 1');
  if (typeof raw.fittedAt !== 'string' || !ISO_RE.test(raw.fittedAt)) errors.push('practice.fittedAt 要是 ISO 時間（例如 2026-12-03T10:00:00.000Z）');
  const count = (k: 'games' | 'decisions'): number => {
    const v = raw[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 100_000) { errors.push(`practice.${k} 要是 0–100000 的整數`); return 0; }
    return v;
  };
  const games = count('games');
  const decisions = count('decisions');
  let sides: PracticeLayer['sides'];
  if (raw.sides !== undefined) {
    if (!isPlainObject(raw.sides)) errors.push('practice.sides 要是物件 {"good": {...}, "evil": {...}}');
    else {
      sides = {};
      for (const [k, v] of Object.entries(raw.sides)) {
        if (k !== 'good' && k !== 'evil') { errors.push(`practice.sides 只能有 good、evil，不認得「${k}」`); continue; }
        const vals = checkKnobs(`practice.sides.${k}`, v, errors, warnings, k);
        if (vals && Object.keys(vals).length) sides[k] = vals;
      }
      if (!Object.keys(sides).length) sides = undefined;
    }
  }
  let roles: PracticeLayer['roles'];
  if (raw.roles !== undefined) {
    if (!isPlainObject(raw.roles)) errors.push('practice.roles 要是物件 {"merlin": {...}, ...}');
    else {
      roles = {};
      for (const [k, v] of Object.entries(raw.roles)) {
        if (!(ARENA_ROLES as readonly string[]).includes(k)) { errors.push(`practice.roles 不認得角色「${k}」（可用：${ARENA_ROLES.join('、')}）`); continue; }
        const vals = checkKnobs(`practice.roles.${k}`, v, errors, warnings, 'role', k as ArenaRole);
        if (vals && Object.keys(vals).length) roles[k as ArenaRole] = vals;
      }
      if (!Object.keys(roles).length) roles = undefined;
    }
  }
  if (errors.length > 0) return undefined;
  const out: PracticeLayer = { schema: 1, fittedAt: raw.fittedAt as string, games, decisions };
  if (sides) out.sides = sides;
  if (roles) out.roles = roles;
  return out;
}

/** 某一層（第 2 層）設定過的所有開關名稱。 */
export function layerKnobKeys(layer: { overrides?: KnobValues; sides?: Partial<Record<ArenaSide, KnobValues>>; roles?: Partial<Record<ArenaRole, KnobValues>> } | null | undefined): Set<string> {
  const keys = new Set<string>();
  if (!layer) return keys;
  for (const k of Object.keys(layer.overrides ?? {})) keys.add(k);
  for (const v of Object.values(layer.sides ?? {})) for (const k of Object.keys(v ?? {})) keys.add(k);
  for (const v of Object.values(layer.roles ?? {})) for (const k of Object.keys(v ?? {})) keys.add(k);
  return keys;
}

/** 練習層拿掉玩家自己調過的開關（第 2 層永遠蓋在練習層上面；這裡讓它連 overrides 也蓋得過）。全部拿掉 → undefined。 */
export function practiceWithout(practice: PracticeLayer | undefined, drop: ReadonlySet<string>): PracticeLayer | undefined {
  if (!practice || drop.size === 0) return practice;
  const strip = (v: KnobValues | undefined): KnobValues | undefined => {
    if (!v) return undefined;
    const out: KnobValues = {};
    for (const [k, x] of Object.entries(v)) if (!drop.has(k)) (out as Record<string, number | boolean>)[k] = x as number | boolean;
    return Object.keys(out).length ? out : undefined;
  };
  const out: PracticeLayer = { schema: 1, fittedAt: practice.fittedAt, games: practice.games, decisions: practice.decisions };
  const sides: NonNullable<PracticeLayer['sides']> = {};
  for (const side of ['good', 'evil'] as const) { const v = strip(practice.sides?.[side]); if (v) sides[side] = v; }
  const roles: NonNullable<PracticeLayer['roles']> = {};
  for (const role of ARENA_ROLES) { const v = strip(practice.roles?.[role]); if (v) roles[role] = v; }
  if (Object.keys(sides).length) out.sides = sides;
  if (Object.keys(roles).length) out.roles = roles;
  return out.sides || out.roles ? out : undefined;
}

function checkResidualOff(raw: unknown, errors: string[]): ResidualAction[] | undefined {
  if (!Array.isArray(raw)) { errors.push('residualOff 要是字串陣列'); return undefined; }
  const out: ResidualAction[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !(RESIDUAL_ACTIONS as readonly string[]).includes(item)) {
      errors.push(`residualOff 不認得動作「${String(item)}」（可用：${RESIDUAL_ACTIONS.join('、')}）`);
      continue;
    }
    if (!out.includes(item as ResidualAction)) out.push(item as ResidualAction);
  }
  return out;
}

/** 檢查第 2 層（adjust.json）：白名單開關、範圍、說明文字與 residualOff。 */
export function validateAdjust(raw: unknown): AdjustValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isPlainObject(raw)) return { ok: false, errors: ['adjust.json 要是一個 JSON 物件'], warnings };
  for (const key of Object.keys(raw)) if (!ADJUST_KEYS.has(key)) errors.push(`adjust.json 不認得的欄位「${key}」`);
  if (raw.schema !== 1) errors.push('adjust.json 的 schema 要是 1');
  const note = raw.note === undefined ? undefined : checkText('note', raw.note, STYLE_MAX, errors, { multiline: true });
  const source = raw.source === undefined ? undefined : checkText('source', raw.source, 64, errors);
  const overrides = checkKnobs('adjust.overrides', raw.overrides, errors, warnings);
  let sides: KnightAdjust['sides'];
  if (raw.sides !== undefined) {
    if (!isPlainObject(raw.sides)) errors.push('adjust.sides 要是物件 {"good": {...}, "evil": {...}}');
    else {
      sides = {};
      for (const [k, v] of Object.entries(raw.sides)) {
        if (k !== 'good' && k !== 'evil') { errors.push(`adjust.sides 只能有 good、evil，不認得「${k}」`); continue; }
        const vals = checkKnobs(`adjust.sides.${k}`, v, errors, warnings, k);
        if (vals) sides[k] = vals;
      }
    }
  }
  let roles: KnightAdjust['roles'];
  if (raw.roles !== undefined) {
    if (!isPlainObject(raw.roles)) errors.push('adjust.roles 要是物件 {"merlin": {...}, ...}');
    else {
      roles = {};
      for (const [k, v] of Object.entries(raw.roles)) {
        if (!(ARENA_ROLES as readonly string[]).includes(k)) { errors.push(`adjust.roles 不認得角色「${k}」（可用：${ARENA_ROLES.join('、')}）`); continue; }
        const vals = checkKnobs(`adjust.roles.${k}`, v, errors, warnings, 'role', k as ArenaRole);
        if (vals) roles[k as ArenaRole] = vals;
      }
    }
  }
  const residualOff = raw.residualOff === undefined ? undefined : checkResidualOff(raw.residualOff, errors);
  const chatMood = raw.chatMood === undefined ? undefined : validateChatMood(raw.chatMood, errors, 'adjust.chatMood');
  if (chatMood && chatMood.enabled && chatMood.sensitivity === 0) warnings.push('adjust.chatMood 開了但敏感度是 0：等於沒開');
  if (chatMood && chatMood.enabled && chatMood.aspects.length === 0) warnings.push('adjust.chatMood 開了但沒有選影響的面向（aspects）：等於沒開');
  if (errors.length > 0) return { ok: false, errors, warnings };
  const adjust: KnightAdjust = { schema: 1 };
  if (note) adjust.note = note;
  if (source) adjust.source = source;
  if (overrides && Object.keys(overrides).length > 0) adjust.overrides = overrides;
  if (sides && Object.keys(sides).length > 0) adjust.sides = sides;
  if (roles && Object.keys(roles).length > 0) adjust.roles = roles;
  if (residualOff && residualOff.length > 0) adjust.residualOff = residualOff;
  if (chatMood) adjust.chatMood = chatMood;
  return { ok: true, errors, warnings, adjust };
}

/** 套用順序：預設 → 第 1 層（profile.json）→ 第 2 層（adjust.json）。不改動原物件。 */
export function mergeProfileWithAdjust(profile: BotProfile, adjust: KnightAdjust | null | undefined): BotProfile {
  if (!adjust) return profile;
  const merged: BotProfile = { ...profile };
  if (profile.overrides || adjust.overrides) {
    merged.overrides = { ...(profile.overrides ?? {}), ...(adjust.overrides ?? {}) };
  }
  if (profile.sides || adjust.sides) {
    const sides: Partial<Record<ArenaSide, KnobValues>> = {};
    for (const side of ['good', 'evil'] as const) {
      const a = profile.sides?.[side];
      const b = adjust.sides?.[side];
      if (a || b) sides[side] = { ...(a ?? {}), ...(b ?? {}) };
    }
    if (Object.keys(sides).length > 0) merged.sides = sides;
  }
  if (profile.roles || adjust.roles) {
    const roles: Partial<Record<ArenaRole, KnobValues>> = {};
    for (const role of ARENA_ROLES) {
      const a = profile.roles?.[role];
      const b = adjust.roles?.[role];
      if (a || b) roles[role] = { ...(a ?? {}), ...(b ?? {}) };
    }
    if (Object.keys(roles).length > 0) merged.roles = roles;
  }
  if (adjust.residualOff && adjust.residualOff.length > 0) {
    const prev = profile.residualOff ?? [];
    merged.residualOff = Array.from(new Set([...prev, ...adjust.residualOff]));
  }
  if (adjust.chatMood) merged.chatMood = { ...adjust.chatMood, aspects: [...adjust.chatMood.aspects] };
  // 第 2 層調過的開關，練習層不再蓋（第 2 層併進第 1 層以後，練習層排在後面，所以在這裡拿掉）。
  if (profile.practice) {
    const p = practiceWithout(profile.practice, layerKnobKeys(adjust));
    if (p) merged.practice = p;
    else delete merged.practice;
  }
  return merged;
}

export interface RosterEntry {
  id: string;
  profile: BotProfile;
}

/** 整個名冊的規則：名字不能重複（大小寫、空白不分）；一開始一人一隻。 */
export function validateRoster(entries: readonly RosterEntry[]): string[] {
  const errors: string[] = [];
  const byName = new Map<string, string>();
  const byAuthor = new Map<string, string>();
  for (const e of entries) {
    const n = e.profile.name.toLowerCase().replace(/\s+/g, '');
    const prevName = byName.get(n);
    if (prevName) errors.push(`${e.id}：名字「${e.profile.name}」和 ${prevName} 重複`);
    else byName.set(n, e.id);
    const a = e.profile.author.toLowerCase();
    const prevAuthor = byAuthor.get(a);
    if (prevAuthor) errors.push(`${e.id}：作者 ${e.profile.author} 已經有一隻（${prevAuthor}）；目前一人一隻`);
    else byAuthor.set(a, e.id);
  }
  return errors;
}

/**
 * 某個座位實際用的開關：正式預設（不讀環境變數，結果可重現）→ overrides → sides[陣營] → roles[角色] → 練習層（sides → roles）。
 * `profile` 為 null = 百科AI 本身（參考點）。
 */
export function resolveProfileTuning(profile: BotProfile | null, role: string, team: ArenaSide): AgentTuning {
  const t: AgentTuning = { ...DEFAULT_AGENT_TUNING };
  if (!profile) return t;
  const layers: (KnobValues | undefined)[] = [
    profile.overrides, profile.sides?.[team], profile.roles?.[role as ArenaRole],
    profile.practice?.sides?.[team], profile.practice?.roles?.[role as ArenaRole],
  ];
  for (const layer of layers) {
    if (!layer) continue;
    for (const [k, v] of Object.entries(layer)) {
      // 防禦：只套白名單（profile 應該已經過 validateProfile）。
      // 鐵邏輯閘門（`IronLogic.ts`）不能被 profile 關掉。
      if (!knobFor(k) || v === undefined || isIronLogicKey(k)) continue;
      (t as unknown as Record<string, unknown>)[k] = v;
    }
  }
  return t;
}

/** 這份 profile 的開關跟預設不同的地方（排行榜、報表用）。 */
export function profileKnobSummary(profile: BotProfile): string[] {
  const out: string[] = [];
  const fmt = (scope: string, vals?: KnobValues): void => {
    for (const [k, v] of Object.entries(vals ?? {})) out.push(`${scope}${k}=${v}`);
  };
  fmt('', profile.overrides);
  for (const s of ['good', 'evil'] as const) fmt(`${s}.`, profile.sides?.[s]);
  for (const r of ARENA_ROLES) fmt(`${r}.`, profile.roles?.[r]);
  for (const s of ['good', 'evil'] as const) fmt(`練習.${s}.`, profile.practice?.sides?.[s]);
  for (const r of ARENA_ROLES) fmt(`練習.${r}.`, profile.practice?.roles?.[r]);
  return out;
}

export { ARENA_KNOBS };
