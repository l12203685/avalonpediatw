/**
 * AI騎士 去別的阿瓦隆網站（avalon-game.com，之後 ProAvalon）共用的規矩（純函式；單元測試 src/__tests__/AvalonGameAdapter.test.ts）。
 *
 * 站長（原話）：「ProAvalon 有很多自創角色 我只想玩原始設定基本局就好」。所以旁觀記錄和下場玩都只收「原始基本局」：
 *   梅林、派西維爾、莫甘娜、刺客、莫德雷德、奧伯倫、忠臣、一般爪牙，可以開湖中女神；
 *   其他角色或卡（王者之劍、戀人、蘭斯洛特、自創角色、劇情卡…）的房間一律略過，也不記錄。
 *
 * 行為規矩（不能放寬）：
 *   - 不假裝真人：外站暱稱照站長指定（GitHub #306，站長 2026-12-04 更正）：收中文的網站用 `阿瓦隆百科`，只收英文的用 `avalonpediatw`；坐下時一定說一句自己是機器人（DISCLOSURE_LINE），有人反對就走（isObjection）。
 *   - 每間房最多一隻、永遠不佔多數（BOT_MAX_SHARE）。
 *   - 不寫程式註冊帳號、不碰驗證碼；只存遊戲動作、結果與座號，不存別人的暱稱和聊天。
 */
import { objectionIntent } from './signageConsent';

/** 原始基本局的角色（各網站的角色名先換成這幾個）。 */
export type BaseRole = 'merlin' | 'percival' | 'loyal' | 'assassin' | 'morgana' | 'mordred' | 'oberon' | 'minion';
export const BASE_ROLES: readonly BaseRole[] = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon', 'minion'];
/** 原始基本局可以開的配件：只有湖中女神。 */
export const BASE_EXTRAS: readonly string[] = ['ladyOfLake'];
const EVIL: ReadonlySet<BaseRole> = new Set<BaseRole>(['assassin', 'morgana', 'mordred', 'oberon', 'minion']);
export const isEvilBaseRole = (r: BaseRole): boolean => EVIL.has(r);

/** 標準人數的紅方人數（5–10 人）。 */
export const EVIL_COUNT: Readonly<Record<number, number>> = { 5: 2, 6: 2, 7: 3, 8: 3, 9: 3, 10: 4 };

export interface SetupInfo {
  players: number;
  /** 每一個角色（已換成網站自己的角色名或 BaseRole）；數量要等於人數。 */
  roles: readonly string[];
  /** 開了哪些配件或特殊規則（網站自己的名字，例：ladyOfLake、excalibur、plotCards、anonymousVoting）。 */
  extras?: readonly string[];
}

/**
 * 這個設定是不是原始基本局；不是時回傳原因（固定的中文字，log 用，不含暱稱）。
 * `roleMap`：網站角色名 → BaseRole（查不到的角色＝不是基本局）。
 */
export function baseGameSetupReason(setup: SetupInfo, roleMap: Readonly<Record<string, BaseRole>> = IDENTITY): string | null {
  if (!Number.isInteger(setup.players) || setup.players < 5 || setup.players > 10) return `人數 ${setup.players}`;
  const extra = (setup.extras ?? []).find((x) => !BASE_EXTRAS.includes(x));
  if (extra) return `有基本局以外的配件或規則（${extra}）`;
  if (setup.roles.length !== setup.players) return `角色數 ${setup.roles.length} 和人數 ${setup.players} 不合`;
  const mapped = setup.roles.map((r) => roleMap[r]);
  const bad = setup.roles.find((r, i) => !mapped[i]);
  if (bad) return `有基本局以外的角色（${bad}）`;
  const rs = mapped as BaseRole[];
  if (!rs.includes('merlin')) return '沒有梅林';
  const evil = rs.filter(isEvilBaseRole).length;
  if (evil !== EVIL_COUNT[setup.players]) return `紅方 ${evil} 人，不是標準人數`;
  for (const once of ['merlin', 'percival', 'assassin', 'morgana', 'mordred', 'oberon'] as const) {
    if (rs.filter((r) => r === once).length > 1) return `${once} 不只一個`;
  }
  return null;
}
const IDENTITY: Readonly<Record<string, BaseRole>> = Object.fromEntries(BASE_ROLES.map((r) => [r, r]));

// ── 身分揭露 ─────────────────────────────────────────────────────────────────────────

/**
 * AI騎士 在別的網站用的暱稱（GitHub #306；站長 2026-12-04 更正：不是兩個合在一起）：收中文的網站用「阿瓦隆百科」，只收英文的網站用「avalonpediatw」；
 * 兩個都不收（太長、字元限制）時，先回報實際限制，等站長補裁定（程式不自己改成別的）。帳號由站長自己註冊（程式不註冊帳號、不碰驗證碼），帳密放 GitHub Actions secrets：
 * avalon-game.com 用 AVALONGAME_USERNAME／AVALONGAME_PASSWORD；之後的 ProAvalon 先讀 PROAVALON_*，沒有就用同一組 AVALONGAME_*
 * （站長兩邊用同一組帳密）。log 只寫「credentials present: yes/no」，不印值。
 */
export const BOT_DISPLAY_NAME = '阿瓦隆百科';
/** 只收英文暱稱的網站用這個。 */
export const BOT_DISPLAY_NAME_ASCII = 'avalonpediatw';
/** 暱稱看得出是百科的機器人（站長指定的「阿瓦隆百科」或「avalonpediatw」，或「AI騎士」、英文 AIKnight）。不管有沒有，坐下的揭露那句一定要說（本來就每次都說）。 */
export const hasBotMark = (name: string): boolean => /avalonpediatw|阿瓦隆百科|AI騎士|AI\s*Knight/i.test(String(name ?? ''));
/** 坐下時說的一句（中文為主，後面附短英文，讓外國玩家也看得懂這是機器人）。 */
export const DISCLOSURE_LINE = '我是 AI騎士（機器人），有人不想跟機器人玩說一聲我就離開 / I am an AI bot; say so and I will leave.';
/** 開局前有人反對：說完就走。 */
export const LEAVE_NOW_LINE = '好，我先離開，謝謝！ / OK, leaving now. Thanks!';
/** 對局中有人反對：網站不讓中途離開（離開會讓整桌卡住），這局打完就走。 */
export const LEAVE_AFTER_GAME_LINE = 'AI騎士：收到，這局打完我就離開 / Got it, I will leave after this game.';
/** 機器人最多佔桌上幾成（每間房只放一隻，而且真人要多於機器人）。 */
export const BOT_MAX_SHARE = 0.5;
/** 加入後桌上真人有沒有多於機器人（`bots` 含自己）。 */
export const humansOutnumberBots = (humans: number, bots: number): boolean => bots <= 1 && humans > bots && bots / (humans + bots) < BOT_MAX_SHARE;

// ── 反對（中文沿用 signageConsent，再加英文、俄文：avalon-game.com 多是外國玩家）──────────────

const BOT_WORD = /\b(?:ai|bots?|robots?)\b|бот|робот|\bии\b|нейросет/iu;
const NO_WORD = /\b(?:no|don'?t|do not|kick|ban|remove|leave|go away|get out|not welcome)\b|не\s*(?:надо|хочу|нужен|нужно)|уйди|уходи|выйди|кик|вон|убер/iu;
const BARE_NO = /^(?:no|nope|leave|go away|нет|уйди|уходи)[!.~]*$/iu;

/**
 * 一則聊天算不算「不要 AI騎士」。'lobby'（開局前、兩局之間）：提到 AI／bot 又說不要、或單獨一句 no／нет；
 * 'game'（對局中）：一定要提到 AI／bot（免得把遊戲討論當成趕人）。中文規則照 signageConsent.objectionIntent。
 */
export function isObjection(msg: string, phase: 'lobby' | 'game' = 'lobby'): boolean {
  const m = String(msg ?? '').normalize('NFKC').trim();
  if (!m) return false;
  const zh = objectionIntent(m, phase);
  if (zh === 'stay') return false;
  if (zh === 'leave') return true;
  if (BOT_WORD.test(m) && NO_WORD.test(m)) return true;
  return phase === 'lobby' && BARE_NO.test(m);
}

// ── 帳密（站長自己註冊的帳號；只從環境變數讀，不印值）───────────────────────────────────────

export type ExternalSite = 'avalon-game.com' | 'proavalon';
export interface Credentials { username: string; password: string }

/**
 * 某個網站的帳密：avalon-game.com 讀 AVALONGAME_USERNAME／AVALONGAME_PASSWORD；ProAvalon 先讀 PROAVALON_USERNAME／
 * PROAVALON_PASSWORD，缺了就用 AVALONGAME_* 那一組（站長兩邊用同一組）。兩個都要有才算有，否則 null（下場模式就不開）。
 */
export function credentialsFor(site: ExternalSite, env: Readonly<Record<string, string | undefined>> = process.env): Credentials | null {
  const pair = (prefix: string): Credentials | null => {
    const username = (env[`${prefix}_USERNAME`] ?? '').trim();
    const password = env[`${prefix}_PASSWORD`] ?? '';
    return username && password ? { username, password } : null;
  };
  return site === 'proavalon' ? pair('PROAVALON') ?? pair('AVALONGAME') : pair('AVALONGAME');
}

/** 公開 log 用的一行（只有有沒有，不印值）。 */
export const credentialsLogLine = (c: Credentials | null): string => `credentials present: ${c ? 'yes' : 'no'}`;
