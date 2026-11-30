/**
 * AI騎士 附加功能「發言狀態影響行為」的設定（站長 2026-11-30：「我覺得這個應該做成附加功能 屬於發言狀態影響行為的一種
 * 有些人實際上的確會受到發言影響 有些人完全不會」）。
 *
 * 純資料與檢查（伺服器的 adjust.json、網站「我的騎士」頁、玩家自己的 AI 貼回的 JSON 共用）。每一位騎士預設都是關的；
 * 只有玩家在第 2 層（adjust.json 或網站即時調整）寫 `chatMood: { "enabled": true, ... }` 才會開。
 * 實際怎麼讀聊天、怎麼影響決定在伺服器 `packages/server/src/arena/chatMood.ts`。
 */

/** 被罵／被誇之後往哪個方向變。 */
export const CHAT_MOOD_DIRECTIONS = ['hurt', 'motivate', 'complacent'] as const;
export type ChatMoodDirection = typeof CHAT_MOOD_DIRECTIONS[number];

/** 受影響的面向（可以多選）。 */
export const CHAT_MOOD_ASPECTS = ['execution', 'reasoning', 'logic', 'risk'] as const;
export type ChatMoodAspect = typeof CHAT_MOOD_ASPECTS[number];

export interface ChatMoodConfig {
  /** 開關（預設關）。 */
  enabled: boolean;
  /** 敏感度 0–2：0 = 完全不受影響。 */
  sensitivity: number;
  /** hurt：被罵打得差、被鼓勵打得好；motivate：被罵反而認真；complacent：被誇會飄、打得隨便。 */
  direction: ChatMoodDirection;
  /** 抗壓門檻 0–5：累積到這麼多句（針對它的）才開始受影響；0 = 一句就有感。 */
  threshold: number;
  /** 恢復速度 0–1：每進到下一個任務，心情退回平常的比例（1 = 每局重新開始，0 = 整場都記著）。 */
  recovery: number;
  /** 受影響的面向。 */
  aspects: ChatMoodAspect[];
  /** 冒險程度 −1–1（只在 aspects 有 risk 時用）：正 = 心情亂的時候比較敢（多投贊成、紅方早出失敗），負 = 比較縮。 */
  risk: number;
  /** 心情變了在聊天室回一句短的（「嗚…」「好！」；一個任務最多一次）。預設關。 */
  chatReaction: boolean;
}

export const CHAT_MOOD_RANGES = {
  sensitivity: { min: 0, max: 2 },
  threshold: { min: 0, max: 5 },
  recovery: { min: 0, max: 1 },
  risk: { min: -1, max: 1 },
} as const;

export const DEFAULT_CHAT_MOOD: Readonly<ChatMoodConfig> = Object.freeze({
  enabled: false,
  sensitivity: 1,
  direction: 'hurt',
  threshold: 1,
  recovery: 0.5,
  aspects: ['execution'] as ChatMoodAspect[],
  risk: 0.5,
  chatReaction: false,
});

export const CHAT_MOOD_DIRECTION_ZH: Record<ChatMoodDirection, string> = {
  hurt: '被罵會打得比較差、被鼓勵會更認真',
  motivate: '被罵反而更認真（被誇沒影響）',
  complacent: '被誇會飄、打得比較隨便（被罵沒影響）',
};

export const CHAT_MOOD_ASPECT_ZH: Record<ChatMoodAspect, string> = {
  execution: '出手準度',
  reasoning: '推理情緒（記仇罵它的人、信任誇它的人）',
  logic: '邏輯深度（壓力大時改用簡單的判斷）',
  risk: '冒險程度',
};

const KEYS = new Set(['enabled', 'sensitivity', 'direction', 'threshold', 'recovery', 'aspects', 'risk', 'chatReaction']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * 檢查 `chatMood`（沒寫的欄位用預設值）；錯誤寫進 `errors`，有錯回 undefined。`where` 是錯誤訊息的前綴。
 */
export function validateChatMood(raw: unknown, errors: string[], where = 'chatMood'): ChatMoodConfig | undefined {
  if (!isPlainObject(raw)) { errors.push(`${where} 要是物件`); return undefined; }
  const before = errors.length;
  for (const k of Object.keys(raw)) if (!KEYS.has(k)) errors.push(`${where} 不認得的欄位「${k}」（可用：${[...KEYS].join('、')}）`);
  const out: ChatMoodConfig = { ...DEFAULT_CHAT_MOOD, aspects: [...DEFAULT_CHAT_MOOD.aspects] };
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') errors.push(`${where}.enabled 要是 true 或 false`);
    else out.enabled = raw.enabled;
  }
  if (raw.chatReaction !== undefined) {
    if (typeof raw.chatReaction !== 'boolean') errors.push(`${where}.chatReaction 要是 true 或 false`);
    else out.chatReaction = raw.chatReaction;
  }
  for (const key of ['sensitivity', 'threshold', 'recovery', 'risk'] as const) {
    const v = raw[key];
    if (v === undefined) continue;
    const { min, max } = CHAT_MOOD_RANGES[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) errors.push(`${where}.${key} 要是 ${min} 到 ${max} 的數字`);
    else out[key] = v;
  }
  if (raw.direction !== undefined) {
    if (typeof raw.direction !== 'string' || !(CHAT_MOOD_DIRECTIONS as readonly string[]).includes(raw.direction)) {
      errors.push(`${where}.direction 只能是 ${CHAT_MOOD_DIRECTIONS.join('、')}`);
    } else out.direction = raw.direction as ChatMoodDirection;
  }
  if (raw.aspects !== undefined) {
    if (!Array.isArray(raw.aspects)) errors.push(`${where}.aspects 要是陣列（可用：${CHAT_MOOD_ASPECTS.join('、')}）`);
    else {
      const seen: ChatMoodAspect[] = [];
      for (const a of raw.aspects) {
        if (typeof a !== 'string' || !(CHAT_MOOD_ASPECTS as readonly string[]).includes(a)) {
          errors.push(`${where}.aspects 不認得「${String(a)}」（可用：${CHAT_MOOD_ASPECTS.join('、')}）`);
          continue;
        }
        if (!seen.includes(a as ChatMoodAspect)) seen.push(a as ChatMoodAspect);
      }
      out.aspects = seen;
    }
  }
  return errors.length === before ? out : undefined;
}

/** 真的會有作用：開著、敏感度大於 0、至少一個面向。 */
export function chatMoodActive(cfg: ChatMoodConfig | null | undefined): cfg is ChatMoodConfig {
  return !!cfg && cfg.enabled && cfg.sensitivity > 0 && cfg.aspects.length > 0;
}

function fmt(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/**
 * 騎士頁上的一行白話說明（沒開回空字串）：
 * 「發言狀態影響行為：被罵會打得比較差、被鼓勵會更認真；影響出手準度；敏感度 1、抗壓門檻 1 句、每局恢復 50%」。
 */
export function describeChatMood(cfg: ChatMoodConfig | null | undefined): string {
  if (!chatMoodActive(cfg)) return '';
  const aspects = cfg.aspects.map((a) => (a === 'risk' ? `${CHAT_MOOD_ASPECT_ZH.risk}（${cfg.risk >= 0 ? '變得比較敢' : '變得比較縮'}）` : CHAT_MOOD_ASPECT_ZH[a]));
  const tail = [`敏感度 ${fmt(cfg.sensitivity)}`, `抗壓門檻 ${fmt(cfg.threshold)} 句`, `每局恢復 ${Math.round(cfg.recovery * 100)}%`];
  if (cfg.chatReaction) tail.push('會在聊天室回一句');
  return `發言狀態影響行為：${CHAT_MOOD_DIRECTION_ZH[cfg.direction]}；影響${aspects.join('、')}；${tail.join('、')}`;
}
