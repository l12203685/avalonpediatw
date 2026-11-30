/**
 * AI騎士 附加功能「發言狀態影響行為」（站長 2026-11-30）：讀房間聊天裡對這位騎士的罵／誇，記成這一局的心情，
 * 心情再影響它的決定（`knightAgent.ts`）。設定（`ChatMoodConfig`）在 `@avalon/shared` 的 `knightChatMood.ts`，預設每一位都關。
 *
 *   1. 字典（`classifyChatMood`）：固定的繁中字詞表，不用 AI 額度。一句話算「罵」或「誇」各最多一次。
 *   2. 對象（`chatMoodTarget`）：一句話點到這位騎士的座位「N家」、名字，或桌上只有它一個 AI 時說「AI／機器人」→ 全額；
 *      沒點名任何人（對整桌說）→ 打折（`TABLE_WEIGHT`）；點了別人沒點它 → 不算。
 *   3. 心情（`ChatMoodState`）：每位騎士每局一份；分數 = 誇 − 罵（加權），每進到下一個任務照 `recovery` 退回平常。
 *      過了抗壓門檻才有作用；強度 = 敏感度 ×（超過門檻多少）。另外記「誰罵它／誰誇它」（推理情緒用）。
 *
 * 擂台與自我對打沒有聊天 → 分數一直是 0 → 決定完全不變（也不抽任何亂數）。
 */
import { chatMoodActive, type ChatMoodConfig } from '@avalon/shared';

// ── 字典 ──────────────────────────────────────────────────────────

/** 罵（一句裡有任一個就算一次）。 */
const SCOLD_WORDS = [
  '爛', '白痴', '白癡', '智障', '欠罵', '廢物', '好廢', '很廢', '太廢', '真廢', '雷', '幹', '罵', '笨', '蠢', '垃圾', '腦殘',
  '北七', '低能', '會不會玩', '亂打', '亂派', '亂投', '亂出', '亂湖', '送頭', '坑', '豬隊友', '87', '搞屁', '在幹嘛', '在衝三小',
  '三小', '扯後腿', '可悲', '丟臉', '去死', '滾',
];
/** 不算罵的詞（含罵字但意思不是罵）。 */
const SCOLD_EXCEPT = [
  '幹嘛', '幹麻', '幹什麼', '能幹', '幹得好', '幹的好', '幹部', '樹幹', '骨幹', '主幹', '幹練', '雷射', '地雷', '踩雷', '排雷',
  '雷達', '坑洞', '笨鳥先飛', '不要罵', '別罵', '不罵', '罵人', '1987', '2087', '滾動',
];
/** 誇／鼓勵。 */
const PRAISE_WORDS = [
  '加油', '好棒', '很棒', '太棒', '真棒', '棒棒', '讚', '厲害', '相信你', '信你', '乖', '可愛', '好強', '很強', '太強', '真強',
  '漂亮', '好神', '太神', '神操作', '神隊友', 'nice', 'good job', 'gj', '做得好', '幹得好', '幹的好', '打得好', '打的好', '派得好',
  '投得好', '不錯', '帥', '愛你', '辛苦了', '謝謝', '感謝', '好樣的', '優秀', '聰明', '別罵', '不要罵',
];
/** 前面緊接著這些字 → 那個詞不算（「不爛」「沒有很雷」「不厲害」）。 */
const NEGATORS = ['不', '沒', '沒有', '不會', '不是', '別', '沒那麼', '不太'];

export interface ChatMoodSignal {
  scold: boolean;
  praise: boolean;
}

function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

/** 位置 `i` 開始的詞前面是不是緊接著否定詞（「不爛」「沒有很雷」：中間可隔一個「很」「太」「那麼」）。 */
function negatedAt(s: string, i: number): boolean {
  const before = s.slice(Math.max(0, i - 5), i).replace(/(很|太|那麼|那么|多|有)$/u, '');
  return NEGATORS.some((n) => before.endsWith(n));
}

function hasWord(s: string, words: readonly string[], except: readonly string[]): boolean {
  let masked = s;
  for (const e of except) masked = masked.split(e).join('□'.repeat(e.length));
  for (const w of words) {
    let from = 0;
    for (;;) {
      const i = masked.indexOf(w, from);
      if (i < 0) break;
      // 英文詞要是完整的字（「gj」不算「gjk」）。
      const ascii = /^[a-z0-9 ]+$/.test(w);
      const okEdge = !ascii || ((i === 0 || !/[a-z0-9]/.test(masked[i - 1])) && !/[a-z0-9]/.test(masked[i + w.length] ?? ''));
      if (okEdge && !negatedAt(masked, i)) return true;
      from = i + 1;
    }
  }
  return false;
}

/** 一句話是罵還是誇（兩個都可能，例如「加油啦笨蛋」；兩個都不是 → null）。 */
export function classifyChatMood(text: string): ChatMoodSignal | null {
  const s = normalize(text);
  if (!s.trim()) return null;
  // 「別罵／不要罵」是護著它：算誇，不算罵（罵字在 SCOLD_EXCEPT）。
  const scold = hasWord(s, SCOLD_WORDS, SCOLD_EXCEPT);
  const praise = hasWord(s, PRAISE_WORDS, ['不錯過', '帥哥', '帥氣']);
  return scold || praise ? { scold, praise } : null;
}

// ── 對象 ──────────────────────────────────────────────────────────

/** 對整桌說（沒點名）打的折。 */
export const TABLE_WEIGHT = 0.35;

export interface ChatMoodTargetInfo {
  /** 這位騎士的座位（1–10）。 */
  seat: number;
  /** 叫得到它的名字（`藿藿`、`AI騎士_藿藿`、`AI騎士_藿藿_01`）；比對前 NFKC＋小寫。 */
  names: readonly string[];
  /** 桌上只有它一個 AI：「AI」「機器人」就是在說它。 */
  onlyBot: boolean;
}

/** 一句話裡點到的座位（「3家」「0家」= 10、「10家」「3號」）。 */
export function mentionedSeats(text: string): number[] {
  const s = normalize(text);
  const out = new Set<number>();
  const re = /(?<![0-9])(10|[0-9])\s*(?:家|號|号)/gu;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const n = Number(m[1]);
    out.add(n === 0 ? 10 : n);
  }
  return [...out].sort((a, b) => a - b);
}

const AI_RE = /(ai|機器人|机器人|bot|電腦|电脑)/u;

/**
 * 這句話對這位騎士算多少：點到它 → 1；沒點名任何人 → `TABLE_WEIGHT`；點了別人沒點它 → 0。
 */
export function chatMoodTarget(text: string, info: ChatMoodTargetInfo): number {
  const s = normalize(text);
  const seats = mentionedSeats(s);
  if (seats.includes(info.seat)) return 1;
  const names = info.names.map((n) => normalize(n).trim()).filter((n) => n.length > 0);
  if (names.some((n) => s.includes(n))) return 1;
  // 「AI騎士_X」裡的 ai 不算在叫機器人：先拿掉名字再找。
  let rest = s;
  for (const n of names) rest = rest.split(n).join(' ');
  rest = rest.replace(/ai騎士_[^\s，。！？,.!?]*/gu, ' ');
  const saysAi = AI_RE.test(rest);
  if (saysAi && info.onlyBot) return 1;
  if (seats.length > 0) return 0;
  return TABLE_WEIGHT;
}

// ── 心情 ──────────────────────────────────────────────────────────

/** 心情對打法的方向：亂掉（打得差）、專心（打得好）、平常。 */
export type ChatMoodLevel = 'tilt' | 'focus' | 'neutral';

export interface ChatMoodView {
  level: ChatMoodLevel;
  /** 0–1。 */
  intensity: number;
  /** 起因：被罵、被誇、沒有。 */
  cause: 'scolded' | 'praised' | null;
  /** 推理情緒：記仇的座位（罵它的人）與信任的座位（誇它的人），值是 0–1 的強度。 */
  grudge: ReadonlyMap<string, number>;
  trust: ReadonlyMap<string, number>;
}

const SCORE_CAP = 6;
const NEUTRAL_VIEW: ChatMoodView = { level: 'neutral', intensity: 0, cause: null, grudge: new Map(), trust: new Map() };

/** 心情變了的時候騎士說的話（`chatReaction` 開著才說）。 */
export const CHAT_MOOD_REACTIONS: Record<string, string> = {
  'tilt:scolded': '嗚…',
  'tilt:praised': '嘿嘿～',
  'focus:praised': '好！',
  'focus:scolded': '哼，看我的。',
};

/**
 * 一位騎士一局的心情。`onChat` 收一句話（已經算好對象權重），`view(round)` 給目前的狀態（換任務時先照 `recovery` 退回平常）。
 */
export class ChatMoodState {
  private score = 0;
  private readonly bySeat = new Map<string, number>();
  private round: number | null = null;
  private lastLevelKey = 'neutral';
  private reactedRound: number | null = null;
  /** 收到的訊號數（只記次數，不記內容；量測與測試用）。 */
  readonly counts = { scold: 0, praise: 0 };

  constructor(readonly config: ChatMoodConfig) {}

  /** 開著而且有作用（敏感度 > 0、有面向）。 */
  get active(): boolean {
    return chatMoodActive(this.config);
  }

  /** 換到第 `round` 個任務：照 `recovery` 退回平常。 */
  private advance(round: number | undefined): void {
    if (round === undefined || !Number.isFinite(round)) return;
    if (this.round === null) { this.round = round; return; }
    const steps = round - this.round;
    if (steps <= 0) return;
    const keep = Math.pow(1 - this.config.recovery, steps);
    this.score *= keep;
    for (const [k, v] of this.bySeat) this.bySeat.set(k, v * keep);
    this.round = round;
  }

  /** 收一句話：`senderId` 誰說的、`weight` 對它算多少（`chatMoodTarget`）、`round` 現在第幾個任務。 */
  onChat(senderId: string, signal: ChatMoodSignal | null, weight: number, round?: number): void {
    if (!this.active || !signal || !(weight > 0)) return;
    this.advance(round);
    const d = (signal.praise ? 1 : 0) - (signal.scold ? 1 : 0);
    if (signal.scold) this.counts.scold++;
    if (signal.praise) this.counts.praise++;
    if (d === 0) return;
    this.score = Math.max(-SCORE_CAP, Math.min(SCORE_CAP, this.score + d * weight));
    // 推理情緒只記點名的話（整桌的話不算是誰對它）。
    if (weight >= 1) {
      const prev = this.bySeat.get(senderId) ?? 0;
      this.bySeat.set(senderId, Math.max(-SCORE_CAP, Math.min(SCORE_CAP, prev + d)));
    }
  }

  private strength(raw: number): number {
    const c = this.config;
    const a = Math.abs(raw);
    if (a < Math.max(c.threshold, 1e-9) || a === 0) return 0;
    return Math.min(1, (c.sensitivity * (a - c.threshold + 1)) / 3);
  }

  /** 目前的心情（`round`：現在第幾個任務，換任務時先退回）。 */
  view(round?: number): ChatMoodView {
    if (!this.active) return NEUTRAL_VIEW;
    this.advance(round);
    const c = this.config;
    const intensity = this.strength(this.score);
    const cause = intensity > 0 ? (this.score < 0 ? 'scolded' : 'praised') : null;
    let level: ChatMoodLevel = 'neutral';
    if (cause === 'scolded') level = c.direction === 'hurt' ? 'tilt' : c.direction === 'motivate' ? 'focus' : 'neutral';
    if (cause === 'praised') level = c.direction === 'hurt' ? 'focus' : c.direction === 'complacent' ? 'tilt' : 'neutral';
    const grudge = new Map<string, number>();
    const trust = new Map<string, number>();
    if (c.aspects.includes('reasoning')) {
      for (const [id, v] of this.bySeat) {
        const s = this.strength(v);
        if (s <= 0) continue;
        (v < 0 ? grudge : trust).set(id, s);
      }
    }
    if (level === 'neutral' && grudge.size === 0 && trust.size === 0) return NEUTRAL_VIEW;
    return { level, intensity: level === 'neutral' ? 0 : intensity, cause: level === 'neutral' ? null : cause, grudge, trust };
  }

  /** 完全沒有作用（決定和沒開一樣，也不抽亂數）。 */
  isNeutral(round?: number): boolean {
    const v = this.view(round);
    return v.level === 'neutral' && v.grudge.size === 0 && v.trust.size === 0;
  }

  /**
   * 心情換了一種（平常 → 亂掉／專心，或反過來）而且 `chatReaction` 開著、這個任務還沒說過 → 要說的話；否則 null。
   */
  takeReaction(round: number): string | null {
    const v = this.view(round);
    const key = v.level === 'neutral' ? 'neutral' : `${v.level}:${v.cause}`;
    const changed = key !== this.lastLevelKey;
    this.lastLevelKey = key;
    if (!changed || key === 'neutral' || !this.config.chatReaction || this.reactedRound === round) return null;
    this.reactedRound = round;
    return CHAT_MOOD_REACTIONS[key] ?? null;
  }

  /**
   * 決定理由前面加的一句（平常回 null）：「心情：被罵了，打得比較隨便」「心情：被鼓勵，認真打」，
   * 推理情緒加「記仇 3家」「信任 5家」。`seatLabel` 把玩家 id 換成「N家」。
   */
  note(round: number | undefined, seatLabel: (id: string) => string): string | null {
    const v = this.view(round);
    const parts: string[] = [];
    if (v.level === 'tilt') parts.push(v.cause === 'scolded' ? '心情：被罵了，打得比較隨便' : '心情：被誇到有點飄，打得比較隨便');
    if (v.level === 'focus') parts.push(v.cause === 'praised' ? '心情：被鼓勵，認真打' : '心情：被罵反而認真打');
    if (v.grudge.size > 0) parts.push(`記仇 ${[...v.grudge.keys()].map(seatLabel).join('、')}`);
    if (v.trust.size > 0) parts.push(`信任 ${[...v.trust.keys()].map(seatLabel).join('、')}`);
    return parts.length > 0 ? `（${parts.join('；')}）` : null;
  }
}
