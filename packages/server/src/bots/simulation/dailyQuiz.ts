/**
 * 每日思考題（站長 2026-11-27 起：聊天室固定時段出題）。
 *
 * 站長 2026-12-14：「每日一題只要 line 沒人傳訊息就會卡住 先不要固定出每日一題好了 (一樣把每日一題設計在 threads & IG 上)」
 * → 每日一題由 Threads／IG 的每日貼文出（scripts/threadsPublish.ts、conceptDaily/threadsToday.ts；群組裡 /每日一題、網站首頁看同一題）。
 * 這裡的聊天室固定出題**預設關掉**，而且**只在 Discord**：LINE 只能跟著別人的訊息回覆（不推播），等不到訊息題目就公布不了、
 * 後面每個時段都卡住。所以 LINE 群組、跟 LINE 鏡像群同一間的 Discord 同步頻道（config.ts simRoomOf）一律不出。LINE 照舊有人問才回。
 *
 * 打開（SIM_DAILY_QUIZ=on）時：每天幾個時段（台北），在名單上的 Discord 頻道各開一題大家一起答的題目（session.ts startQuiz）：
 *   - 偶數個時段（預設 07:00、15:00）：2-5（第 2 局第 5 次、強制出發，派誰）；
 *   - 奇數個時段（預設 11:00、19:00）：湖中題，「前一局 0／1／2 張失敗」每天輪流（lakeQuiz.ts）；題庫裡剛好沒有那一種 → 不限張數。
 * 伺服器每分鐘看一次，時間到就貼；開著的題目一 /公布、/結束 就馬上貼（discordAfterClose）。
 * 頻道裡還有沒公布／結束的題目就先不出、也不記成出過（站長 2026-12-01：不打斷進行中的模擬題）。時段過了只出現在這個時段的。
 *
 * 環境變數（都不是機密）：
 *   SIM_DAILY_QUIZ=on                         打開（預設關）
 *   SIM_DAILY_QUIZ_TIMES=07:00,11:00,15:00,19:00  時段（台北，逗號分隔）
 *   SIM_DAILY_QUIZ_DISCORD_CHANNEL_IDS=…      Discord 頻道；沒設 = SIM_DISCORD_PUBLIC_CHANNEL_IDS。同步頻道一律除外
 *   SIM_DAILY_QUIZ_KNIGHTS=ED,藿藿            公布時先拿哪幾位 AI騎士 跟百科比（之後照學習樣本多到少；所有模擬題的公布都用）
 *   SIM_DAILY_QUIZ_IDLE_HOURS=…               開著的題目超過幾小時沒人動就不再擋每日題（1–720）；沒設 = 一律擋
 */
import { listKnights, resolveKnightRef } from '../../arena/knights';
import { parseStartTime } from '../conceptDaily/config';
import { taipeiNow } from '../conceptDaily/schedule';
import { simDiscordPublicChannelIds, simMirrorPair } from './config';
import { lakeFailsLabel } from './lakeQuiz';
import type { QuizStartSpec, SimEngine, SimReply } from './session';

export const DAILY_QUIZ_DEFAULT_TIMES = '07:00,11:00,15:00,19:00';
const ON = ['on', 'true', '1', 'yes'];

function idList(raw: string | undefined): Set<string> {
  return new Set((raw || '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean));
}

export interface DailyQuizConfig {
  enabled: boolean;
  /** 一天中的第幾分鐘（台北），由小到大。 */
  times: number[];
  /** 出題的 Discord 頻道（LINE 不出，見最上面；同步頻道已經拿掉）。 */
  discordChannelIds: Set<string>;
  /** 公布時拿來跟百科比的騎士（名冊 id，先試的在前；session.ts chooseRevealKnights 挑兩位決策不同的列）。 */
  knights: string[];
  /** 開著的題目超過這麼久沒人動就不再擋（毫秒）；沒有 = 一律擋。 */
  idleMs?: number;
}

/** 有學習樣本的官方騎士，樣本多的在前。 */
function knightsBySamples(): string[] {
  return listKnights()
    .filter((k) => k.profile?.samples)
    .sort((a, b) => (b.profile!.samples!.games - a.profile!.samples!.games) || a.id.localeCompare(b.id))
    .map((k) => k.id);
}

export function dailyQuizConfig(env: NodeJS.ProcessEnv = process.env): DailyQuizConfig {
  const times = [...new Set((env.SIM_DAILY_QUIZ_TIMES || DAILY_QUIZ_DEFAULT_TIMES).split(/[\s,]+/).map((t) => parseStartTime(t)).filter((m): m is number => m !== null))]
    .sort((a, b) => a - b);
  const discord = env.SIM_DAILY_QUIZ_DISCORD_CHANNEL_IDS !== undefined ? idList(env.SIM_DAILY_QUIZ_DISCORD_CHANNEL_IDS) : new Set(simDiscordPublicChannelIds(env));
  // 同步頻道跟 LINE 鏡像群是同一間：在那裡開題，LINE 那邊要等有人說話才看得到、才公布得了 → 不出。
  const synced = simMirrorPair(env)?.discordChannelId;
  if (synced) discord.delete(synced);
  const idleHours = Number.parseInt((env.SIM_DAILY_QUIZ_IDLE_HOURS || '').trim(), 10);
  const named = [...idList(env.SIM_DAILY_QUIZ_KNIGHTS)].map((w) => resolveKnightRef(w)).filter((id): id is string => !!id && id !== 'baike');
  return {
    enabled: ON.includes((env.SIM_DAILY_QUIZ || '').trim().toLowerCase()) && times.length > 0 && discord.size > 0,
    times,
    discordChannelIds: discord,
    knights: [...new Set([...named, ...knightsBySamples()])],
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

/** 現在屬於哪一個時段（今天已經到的最後一個）；今天第一個時段之前、關掉 → null。 */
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

/**
 * Discord 頻道每個時段只開一次。記在記憶體（重啟會忘）；頻道裡有開著的題目（包括重啟後讀回來的）時先不出（SimEngine.startQuiz）。
 */
export class DailyQuiz {
  private readonly posted = new Map<string, string>();

  constructor(
    private readonly engine: () => SimEngine,
    private readonly config: () => DailyQuizConfig = dailyQuizConfig,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * 每日題會貼的 Discord 頻道（自動公布也看這些頻道，autoReveal.ts：重啟後還沒有人打指令也找得到題目要貼哪裡）。
   * 關掉時也照列：之前出過、還開著的每日題照樣自動公布。
   */
  discordChannels(): string[] {
    return [...this.config().discordChannelIds];
  }

  /**
   * 這個頻道現在該開的那一題（已經開過、不在名單、關掉 → null）。回覆送出去之後呼叫 commit()。
   * 頻道裡還有沒公布／結束的題目 → null，而且不記成出過（下次再看；站長 2026-12-01）。
   * `opts.closedQuiz`：剛公布／結束的那一題本身是每日題：它的時段 key（SimReply.closesQuiz）。就是現在這個時段 → 這個時段出過了
   * （「出過了」只記在記憶體；重啟後讀回來的每日題一結束，沒有這個會同一個時段再出一題）。
   */
  async startFor(channelId: string, opts: { closedQuiz?: string } = {}): Promise<SimReply | null> {
    const cfg = this.config();
    if (!cfg.enabled || !cfg.discordChannelIds.has(channelId)) return null;
    const slot = currentQuizSlot(this.now(), cfg);
    if (slot && opts.closedQuiz === slot.key) this.posted.set(channelId, slot.key);
    if (!slot || this.posted.get(channelId) === slot.key) return null;
    const quiz = { key: slot.key, label: slot.label, ...(slot.fallback ? { fallback: slot.fallback } : {}) };
    const reply = await this.engine().startQuiz({ platform: 'discord', chatId: channelId }, slot.spec, quiz, cfg.idleMs);
    if (!reply) return null;
    const commit = reply.commit;
    return {
      ...reply,
      commit: (): void => {
        commit();
        this.posted.set(channelId, slot.key);
      },
    };
  }

  /**
   * /公布、/結束 的回覆送出去、commit 之後（題目已經關掉），這個頻道的每日題還沒出就馬上貼，不等下一分鐘。
   * 呼叫端已經在這個頻道的 withLock 裡。`send` 回 true = 送出去了。回 true = 貼了。不會丟錯。
   * `closedQuiz`：剛關掉的那一題是每日題時它的時段 key（SimReply.closesQuiz）：同一個時段不再出（startFor）。
   */
  async discordAfterClose(channelId: string, send: (text: string) => Promise<boolean>, closedQuiz?: string): Promise<boolean> {
    try {
      const r = await this.startFor(channelId, closedQuiz ? { closedQuiz } : {});
      if (!r || !(await send(r.text))) return false;
      r.commit();
      return true;
    } catch (err) {
      console.warn(`[sim] daily quiz (discord after reveal) failed (${err instanceof Error ? err.name : typeof err})`);
      return false;
    }
  }

  /** 每分鐘看一次，時間到就貼到每個頻道。`send` 回 true = 送出去了。不會丟錯。 */
  async discordTick(send: (channelId: string, text: string) => Promise<boolean>): Promise<number> {
    if (!this.config().enabled) return 0;
    let sent = 0;
    for (const channelId of this.discordChannels()) {
      try {
        await this.engine().withLock({ platform: 'discord', chatId: channelId }, async () => {
          const r = await this.startFor(channelId);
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
