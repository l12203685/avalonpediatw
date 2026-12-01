/**
 * 每日思考題（站長 2026-11-27：「出題時一天可以多出幾題 除了群組玩家自己開題 也可以每天至少出個4題 早（0700）中（1100）午（1500）晚（1900）這樣」
 * 「我覺得對於理解思考幫助最大的應該會是2-5的選擇跟湖中（沒有失敗/一張失敗/兩張失敗 分別會湖誰）」）。
 *
 * 每天幾個時段（台北），在已經能玩模擬瓦的群組／頻道各開一題大家一起答的模擬瓦題目（session.ts startQuiz）：
 *   - 偶數個時段（預設 07:00、15:00）：2-5（第 2 局第 5 次、強制出發，派誰）；
 *   - 奇數個時段（預設 11:00、19:00）：湖中題，「前一局 0／1／2 張失敗」每天輪流（站長 2026-12-01 改，見 lakeQuiz.ts：
 *     湖的當下藍已經兩次成功的不出；分組看湖前面那一局的失敗牌張數，不是出了幾次任務失敗）。題庫裡剛好沒有那一種 → 改出不限張數的湖中題。
 * 題目從真人局挑（名字只在公布時照網站寫法列，跟一般 /模擬 一樣）；作答時同一行寫一句為什麼，公布時存進私人那份試算表（answerLog.ts）。
 * 公布：照一般 /公布，再加 2 位 AI騎士 的前幾名（SimEngine 的 quizKnights）。玩家自己開題照舊。
 *
 * 怎麼送出去（不用新的付費服務）：
 *   - Discord：時間到就直接貼在頻道（伺服器每分鐘看一次）。
 *   - LINE：主動推播（push）有每月則數上限，所以跟每日小觀念一樣，時間到之後群組裡的第一則訊息才順便回這一題（reply 不算則數）。
 *
 * 不打斷正在進行的題目（站長 2026-12-01：「現在每日一題的思考 有時候會打斷目前正在進行的模擬題 所以除非當下的模擬題已經結束/公布
 * 不然不要提供每日一題」）：聊天室裡還有沒公布／結束的題目（玩家開的、之前的每日題都算）就先不出、也不記成出過；
 * 等那題公布／結束之後，Discord 下一分鐘、LINE 下一則群組訊息再出。那時時段已經過了就只出「現在這個時段」的，不補前面的。
 * LINE 那則訊息本身是模擬瓦指令（例如 /模擬 開新題）時也不附，免得跟玩家剛開的題目一起出。
 *
 * 環境變數（都不是機密，都不用設）：
 *   SIM_DAILY_QUIZ=off                        關掉（預設開）
 *   SIM_DAILY_QUIZ_TIMES=07:00,11:00,15:00,19:00  時段（台北，逗號分隔）
 *   SIM_DAILY_QUIZ_LINE_GROUP_IDS=…           LINE 群組；沒設 = 能玩模擬瓦的群（鏡像群 LOBBY_MIRROR_LINE_GROUP_ID ＋ SIM_LINE_GROUP_IDS）
 *   SIM_DAILY_QUIZ_DISCORD_CHANNEL_IDS=…      Discord 頻道；沒設 = SIM_DISCORD_PUBLIC_CHANNEL_IDS（模擬瓦回覆公開的頻道）
 *   SIM_DAILY_QUIZ_KNIGHTS=ED,藿藿            公布時另外列哪兩位 AI騎士；沒設 = 學習樣本最多的兩位
 *   SIM_DAILY_QUIZ_IDLE_HOURS=…               開著的題目超過幾小時沒人動就不再擋每日題（1–720）；沒設 = 一律擋（照站長的話）
 */
import { listKnights, resolveKnightRef } from '../../arena/knights';
import { parseStartTime } from '../conceptDaily/config';
import { taipeiNow } from '../conceptDaily/schedule';
import { simDiscordPublicChannelIds, simLineGroupIds } from './config';
import { lakeFailsLabel } from './lakeQuiz';
import type { SimPlatform } from './replies';
import type { QuizStartSpec, SimEngine, SimReply } from './session';

export const DAILY_QUIZ_DEFAULT_TIMES = '07:00,11:00,15:00,19:00';
const OFF = ['off', 'false', '0', 'no'];

function idList(raw: string | undefined): Set<string> {
  return new Set((raw || '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean));
}

export interface DailyQuizConfig {
  enabled: boolean;
  /** 一天中的第幾分鐘（台北），由小到大。 */
  times: number[];
  lineGroupIds: Set<string>;
  discordChannelIds: Set<string>;
  /** 公布時另外列的騎士（名冊 id）。 */
  knights: string[];
  /** 開著的題目超過這麼久沒人動就不再擋（毫秒）；沒有 = 一律擋。 */
  idleMs?: number;
}

/** 學習樣本最多的兩位官方騎士。 */
function defaultQuizKnights(): string[] {
  return listKnights()
    .filter((k) => k.profile?.samples)
    .sort((a, b) => (b.profile!.samples!.games - a.profile!.samples!.games) || a.id.localeCompare(b.id))
    .slice(0, 2)
    .map((k) => k.id);
}

export function dailyQuizConfig(env: NodeJS.ProcessEnv = process.env): DailyQuizConfig {
  const times = [...new Set((env.SIM_DAILY_QUIZ_TIMES || DAILY_QUIZ_DEFAULT_TIMES).split(/[\s,]+/).map((t) => parseStartTime(t)).filter((m): m is number => m !== null))]
    .sort((a, b) => a - b);
  const mirror = (env.LOBBY_MIRROR_LINE_GROUP_ID || '').trim();
  const line = env.SIM_DAILY_QUIZ_LINE_GROUP_IDS !== undefined
    ? idList(env.SIM_DAILY_QUIZ_LINE_GROUP_IDS)
    : new Set([...simLineGroupIds(env), ...(mirror ? [mirror] : [])]);
  const discord = env.SIM_DAILY_QUIZ_DISCORD_CHANNEL_IDS !== undefined ? idList(env.SIM_DAILY_QUIZ_DISCORD_CHANNEL_IDS) : simDiscordPublicChannelIds(env);
  const idleHours = Number.parseInt((env.SIM_DAILY_QUIZ_IDLE_HOURS || '').trim(), 10);
  const named = [...idList(env.SIM_DAILY_QUIZ_KNIGHTS)].map((w) => resolveKnightRef(w)).filter((id): id is string => !!id && id !== 'baike');
  return {
    enabled: !OFF.includes((env.SIM_DAILY_QUIZ || '').trim().toLowerCase()) && times.length > 0,
    times,
    lineGroupIds: line,
    discordChannelIds: discord,
    knights: named.length ? named.slice(0, 2) : defaultQuizKnights(),
    ...(Number.isFinite(idleHours) && idleHours >= 1 && idleHours <= 720 ? { idleMs: idleHours * 3_600_000 } : {}),
  };
}

export type QuizSpec = QuizStartSpec;

export interface QuizSlot {
  /** `2026-11-30#1`：哪一天第幾個時段。 */
  key: string;
  index: number;
  spec: QuizSpec;
  /** 標題裡的字：`11:00・湖中（前一局 1 張失敗，湖誰）`。 */
  label: string;
  /** 湖中題：題庫裡沒有這種張數時改出的（不限張數）。 */
  fallback?: { spec: QuizSpec; label: string };
}

function hhmm(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** 第 `index` 個時段出什麼：偶數 2-5，奇數湖中（前一局幾張失敗每天輪：0、1、2）。 */
export function slotSpec(date: string, index: number, slotsPerDay: number): { midRound: number } | { lake: { fails: number } } {
  if (index % 2 === 0) return { midRound: 2 };
  const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
  const lakesPerDay = Math.floor(slotsPerDay / 2);
  return { lake: { fails: (day * Math.max(1, lakesPerDay) + Math.floor(index / 2)) % 3 } };
}

/** 現在屬於哪一個時段（今天已經到的最後一個）；今天第一個時段之前 → null。 */
export function currentQuizSlot(now: number, cfg: DailyQuizConfig): QuizSlot | null {
  if (!cfg.enabled) return null;
  const t = taipeiNow(now);
  let index = -1;
  cfg.times.forEach((m, i) => { if (m <= t.minute) index = i; });
  if (index < 0) return null;
  const spec = slotSpec(t.date, index, cfg.times.length);
  const at = hhmm(cfg.times[index]);
  const key = `${t.date}#${index}`;
  if ('midRound' in spec) return { key, index, spec, label: `${at}・2-5（第 2 局第 5 次，派誰）` };
  return {
    key,
    index,
    spec,
    label: `${at}・湖中（${lakeFailsLabel(spec.lake.fails)}，湖誰）`,
    fallback: { spec: { lake: { fails: null } }, label: `${at}・湖中（湖誰）` },
  };
}

/** 給 LINE 的回覆清單用（跟每日小觀念的 ConceptReply 同一個形狀）。 */
export interface QuizReply {
  kind: 'daily';
  text: string;
  delivered(messageId?: string): void;
  failed(): void;
}

/**
 * 每個聊天室、每個時段只開一次。記在記憶體（重啟會忘）；聊天室裡有開著的題目（包括重啟後讀回來的）時先不出（SimEngine.startQuiz）。
 */
export class DailyQuiz {
  private readonly posted = new Map<string, string>();

  constructor(
    private readonly engine: () => SimEngine,
    private readonly config: () => DailyQuizConfig = dailyQuizConfig,
    private readonly now: () => number = Date.now,
  ) {}

  private chatOf(platform: SimPlatform, chatId: string): string {
    return `${platform}:${chatId}`;
  }

  private targets(platform: SimPlatform, cfg: DailyQuizConfig): Set<string> {
    return platform === 'line' ? cfg.lineGroupIds : cfg.discordChannelIds;
  }

  /**
   * 這個聊天室現在該開的那一題（已經開過、不在名單、關掉 → null）。回覆送出去之後呼叫 commit()。
   * 聊天室裡還有沒公布／結束的題目 → null，而且不記成出過（下次再看；站長 2026-12-01）。
   */
  async startFor(platform: SimPlatform, chatId: string): Promise<SimReply | null> {
    const cfg = this.config();
    if (!this.targets(platform, cfg).has(chatId)) return null;
    const slot = currentQuizSlot(this.now(), cfg);
    if (!slot || this.posted.get(this.chatOf(platform, chatId)) === slot.key) return null;
    const quiz = { key: slot.key, label: slot.label, ...(slot.fallback ? { fallback: slot.fallback } : {}) };
    const reply = await this.engine().startQuiz({ platform, chatId }, slot.spec, quiz, cfg.idleMs);
    if (!reply) return null;
    const commit = reply.commit;
    return {
      ...reply,
      commit: (): void => {
        commit();
        this.posted.set(this.chatOf(platform, chatId), slot.key);
      },
    };
  }

  /**
   * LINE：時間到之後群組裡的第一則訊息，順便回這一題（reply 不算推播則數）。不會丟錯。
   * `simCommand`：觸發的那則訊息本身是模擬瓦指令（它的回覆還沒送出、題目還沒開／關）→ 這則不附，等下一則。
   */
  async lineReplies(groupId: string, simCommand = false): Promise<QuizReply[]> {
    if (simCommand) return [];
    try {
      const r = await this.startFor('line', groupId);
      if (!r) return [];
      return [{ kind: 'daily', text: r.text, delivered: (): void => r.commit(), failed: (): void => undefined }];
    } catch (err) {
      console.warn(`[sim] daily quiz (line) failed (${err instanceof Error ? err.name : typeof err})`);
      return [];
    }
  }

  /** Discord：每分鐘看一次，時間到就貼到每個頻道。`send` 回 true = 送出去了。不會丟錯。 */
  async discordTick(send: (channelId: string, text: string) => Promise<boolean>): Promise<number> {
    let sent = 0;
    for (const channelId of this.config().discordChannelIds) {
      try {
        await this.engine().withLock({ platform: 'discord', chatId: channelId }, async () => {
          const r = await this.startFor('discord', channelId);
          if (r && (await send(channelId, r.text))) {
            r.commit();
            sent += 1;
          }
        });
      } catch (err) {
        console.warn(`[sim] daily quiz (discord) failed (${err instanceof Error ? err.name : typeof err})`);
      }
    }
    return sent;
  }
}
