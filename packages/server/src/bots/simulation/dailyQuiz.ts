/**
 * 每日思考題（站長 2026-11-27：「出題時一天可以多出幾題 除了群組玩家自己開題 也可以每天至少出個4題 早（0700）中（1100）午（1500）晚（1900）這樣」
 * 「我覺得對於理解思考幫助最大的應該會是2-5的選擇跟湖中（沒有失敗/一張失敗/兩張失敗 分別會湖誰）」）。
 *
 * 每天幾個時段（台北），在已經能玩模擬瓦的群組／頻道各開一題大家一起答的模擬瓦題目（session.ts startQuiz）：
 *   - 偶數個時段（預設 07:00、15:00）：2-5（第 2 局第 5 次、強制出發，派誰）；
 *   - 奇數個時段（預設 11:00、19:00）：湖中題，「前一局 0／1／2 張失敗」每天輪流（站長 2026-12-01 改，見 lakeQuiz.ts：
 *     湖的當下藍已經兩次成功的不出；分組看湖前面那一局的失敗牌張數，不是出了幾次任務失敗）。題庫裡剛好沒有那一種 → 改出不限張數的湖中題。
 * 題目從真人局挑（名字只在公布時照網站寫法列，跟一般 /模擬 一樣）；作答時同一行寫一句為什麼，公布時存進私人那份試算表（answerLog.ts）。
 * 公布：照一般 /公布（百科＋最多兩位決策跟百科不同的 AI騎士，每一題都一樣，見 session.ts chooseRevealKnights）。
 *
 * 怎麼送出去（不用新的付費服務）：
 *   - Discord：時間到就直接貼在頻道（伺服器每分鐘看一次）；開著的題目一 /公布、/結束 就馬上貼（discordAfterClose）。
 *   - LINE：主動推播（push）有每月則數上限，所以跟每日小觀念一樣，只跟著群組訊息的回覆一起送（reply 不算則數）。
 *
 * 不打斷正在進行的題目（站長 2026-12-01：「現在每日一題的思考 有時候會打斷目前正在進行的模擬題 所以除非當下的模擬題已經結束/公布
 * 不然不要提供每日一題」）：聊天室裡還有沒公布／結束的題目（玩家開的、之前的每日題都算）就先不出、也不記成出過，絕不蓋掉或打斷它。
 * 時段已經過了就只出「現在這個時段」的，不補前面的。
 *
 * 題目一結束就出（站長 2026-12-01：「不可能 因為有人開題你才會出題」——群組裡大家一題接一題開，上面那條規則讓每日題幾乎出不去）：
 *   - LINE：/公布、/結束（以及其他會把題目關掉的指令，SimReply.closes）的那一則回覆，先放公布、再接著放每日題，
 *     同一個 reply token、不用推播。先 commit 公布（題目關掉）再 commit 每日題（line/client.ts）；
 *     每日題排在每日小觀念前面（一則回覆最多 5 則訊息，放不下的小觀念下一則再送）。
 *   - LINE：聊天室裡沒有開著的題目、這個時段的每日題還沒出，有人打沒有選項的 /模擬 → 開的就是每日題（開頭講明）；
 *     有選項（/模擬 湖、/模擬 3家、/模擬 題號…）照他要的開，每日題等下一次公布。
 *   - 其他訊息照舊：沒有開著的題目時，時段到了之後的第一則一般訊息順便回這一題。
 *   - Discord：照舊每分鐘看一次；另外 /公布、/結束 之後馬上貼。
 *
 * LINE 鏡像群 ↔ Discord 同步頻道（站長 2026-12-02：「還有 AI出題的時候 DC那邊看不到」）：兩邊是同一間（config.ts simRoomOf），
 * 一個時段只開一題、兩邊都看得到。其中一邊在名單上就算；Discord 照舊時間到就貼，同一題排進 LINE 回覆佇列（不花推播）；
 * 先在 LINE 開的（跟著回覆送出的）也貼到 Discord（`relay`，mirrorRelay.ts）。
 *
 * 環境變數（都不是機密，都不用設）：
 *   SIM_DAILY_QUIZ=off                        關掉（預設開）
 *   SIM_DAILY_QUIZ_TIMES=07:00,11:00,15:00,19:00  時段（台北，逗號分隔）
 *   SIM_DAILY_QUIZ_LINE_GROUP_IDS=…           LINE 群組；沒設 = 能玩模擬瓦的群（鏡像群 LOBBY_MIRROR_LINE_GROUP_ID ＋ SIM_LINE_GROUP_IDS）
 *   SIM_DAILY_QUIZ_DISCORD_CHANNEL_IDS=…      Discord 頻道；沒設 = SIM_DISCORD_PUBLIC_CHANNEL_IDS（模擬瓦回覆公開的頻道）
 *   SIM_DAILY_QUIZ_KNIGHTS=ED,藿藿            每一題公布時先拿哪幾位 AI騎士 跟百科比（之後照學習樣本多到少，最多看 6 位）
 *   SIM_DAILY_QUIZ_IDLE_HOURS=…               開著的題目超過幾小時沒人動就不再擋每日題（1–720）；沒設 = 一律擋（照站長的話）
 */
import { listKnights, resolveKnightRef } from '../../arena/knights';
import { parseStartTime } from '../conceptDaily/config';
import { taipeiNow } from '../conceptDaily/schedule';
import { simDiscordPublicChannelIds, simLineGroupIds, simMirrorPair, simMirrorPeer, simRoomOf } from './config';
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
    /**
     * 題目已經在 `origin` 這一邊送出：貼到鏡像的另一邊（不是鏡像的聊天室什麼都不做；mirrorRelay.ts）。不會丟錯。
     * 回 true（或 resolve 成 true）= 交給另一邊了：這時才記下題目在另一邊出現過（SimReply.mirrored；自動公布只貼／只同步到
     * 出現過的地方）。沒回東西 = 當作沒交出去。
     */
    private readonly relay: (origin: SimPlatform, chatId: string, text: string) => unknown = () => undefined,
  ) {}

  /** 「出過了」記在哪一間：鏡像的那一對是同一間。 */
  private chatOf(platform: SimPlatform, chatId: string): string {
    const room = simRoomOf({ platform, chatId });
    return `${room.platform}:${room.chatId}`;
  }

  private targets(platform: SimPlatform, cfg: DailyQuizConfig): Set<string> {
    return platform === 'line' ? cfg.lineGroupIds : cfg.discordChannelIds;
  }

  /** 這個聊天室要出每日題：在名單上，或是鏡像的那一對、另一邊在名單上。 */
  private targeted(platform: SimPlatform, chatId: string, cfg: DailyQuizConfig): boolean {
    if (this.targets(platform, cfg).has(chatId)) return true;
    const peer = simMirrorPeer({ platform, chatId });
    return !!peer && this.targets(peer.platform, cfg).has(peer.chatId);
  }

  /** Discord 計時器要看的頻道：名單上的，加上鏡像那一對（LINE 那邊在名單上時）。 */
  /** 每日題會貼的 Discord 頻道（自動公布也看這些頻道，autoReveal.ts：重啟後還沒有人打指令也找得到題目要貼哪裡）。 */
  discordChannels(): string[] {
    return this.discordTargets(this.config());
  }

  private discordTargets(cfg: DailyQuizConfig): string[] {
    const ids = new Set(cfg.discordChannelIds);
    const pair = simMirrorPair();
    if (pair && this.targeted('discord', pair.discordChannelId, cfg)) ids.add(pair.discordChannelId);
    return [...ids];
  }

  private relayed(origin: SimPlatform, chatId: string, text: string, mirrored?: () => void): void {
    try {
      const handed: unknown = this.relay(origin, chatId, text);
      if (!mirrored || handed === undefined) return;
      void Promise.resolve(handed).then((ok) => { if (ok === true) mirrored(); }).catch(() => undefined);
    } catch {
      // 另一邊送不出去不影響這一邊。
    }
  }

  /**
   * 這個聊天室現在該開的那一題（已經開過、不在名單、關掉 → null）。回覆送出去之後呼叫 commit()。
   * 聊天室裡還有沒公布／結束的題目 → null，而且不記成出過（下次再看；站長 2026-12-01）。
   * `opts.closedQuiz`：剛公布／結束（或同一則回覆正要結束）的那一題本身是每日題：它的時段 key（SimReply.closesQuiz）。
   * 就是現在這個時段 → 這個時段出過了，不再出第二題（「出過了」只記在記憶體；重啟後讀回來的每日題一結束，沒有這個會同一個
   * 時段再出一題，2026-12-10 自動公布之後會沒有人在場就發生）。
   */
  async startFor(platform: SimPlatform, chatId: string, opts: { closing?: string; asked?: boolean; eventKey?: string; closedQuiz?: string } = {}): Promise<SimReply | null> {
    const cfg = this.config();
    if (!this.targeted(platform, chatId, cfg)) return null;
    const slot = currentQuizSlot(this.now(), cfg);
    if (slot && opts.closedQuiz === slot.key) this.posted.set(this.chatOf(platform, chatId), slot.key);
    if (!slot || this.posted.get(this.chatOf(platform, chatId)) === slot.key) return null;
    const quiz = { key: slot.key, label: slot.label, ...(slot.fallback ? { fallback: slot.fallback } : {}) };
    const reply = await this.engine().startQuiz({ platform, chatId }, slot.spec, quiz, cfg.idleMs, opts);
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
   * LINE：跟著這則群組訊息的回覆一起送這一題（reply 不算推播則數）。不會丟錯。呼叫端已經在這個聊天室的 withLock 裡。
   * `lead`：這則訊息本身的模擬瓦回覆（還沒送出、還沒 commit）。
   *   - 會把開著的題目關掉（/公布、/結束，`closes`）→ 那一題不算開著，每日題接在公布後面（呼叫端先 commit 公布再 commit 這一題）；
   *   - 其他模擬瓦指令（例如 /模擬 開新題、/派）→ 不附，免得跟玩家剛開的題目一起出、或打斷作答。
   */
  async lineReplies(groupId: string, lead: { sim?: boolean; closes?: string; closesQuiz?: string } = {}): Promise<QuizReply[]> {
    if (lead.sim && !lead.closes) return [];
    try {
      const r = await this.startFor('line', groupId, lead.closes ? { closing: lead.closes, ...(lead.closesQuiz ? { closedQuiz: lead.closesQuiz } : {}) } : {});
      if (!r) return [];
      return [{
        kind: 'daily',
        text: r.text,
        delivered: (): void => {
          r.commit();
          this.relayed('line', groupId, r.text, r.mirrored);
        },
        failed: (): void => undefined,
      }];
    } catch (err) {
      console.warn(`[sim] daily quiz (line) failed (${err instanceof Error ? err.name : typeof err})`);
      return [];
    }
  }

  /**
   * LINE：有人打了沒有選項的 /模擬，而聊天室裡沒有開著的題目、這個時段的每日題還沒出 → 開的就是每日題（開頭講明，站長 2026-12-01）。
   * 不是 → null（照一般 /模擬）。呼叫端已經在 withLock 裡；回覆送出去之後呼叫 commit()。不會丟錯。
   */
  async lineOnPlainStart(groupId: string, eventKey?: string): Promise<SimReply | null> {
    try {
      return await this.startFor('line', groupId, { asked: true, ...(eventKey ? { eventKey } : {}) });
    } catch (err) {
      console.warn(`[sim] daily quiz (line /模擬) failed (${err instanceof Error ? err.name : typeof err})`);
      return null;
    }
  }

  /**
   * Discord：/公布、/結束 的回覆送出去、commit 之後（題目已經關掉），這個頻道的每日題還沒出就馬上貼，不等下一分鐘。
   * 呼叫端已經在這個頻道的 withLock 裡。`send` 回 true = 送出去了。回 true = 貼了。不會丟錯。
   * `closedQuiz`：剛關掉的那一題是每日題時它的時段 key（SimReply.closesQuiz）：同一個時段不再出（startFor）。
   */
  async discordAfterClose(channelId: string, send: (text: string) => Promise<boolean>, closedQuiz?: string): Promise<boolean> {
    try {
      const r = await this.startFor('discord', channelId, closedQuiz ? { closedQuiz } : {});
      if (!r || !(await send(r.text))) return false;
      r.commit();
      this.relayed('discord', channelId, r.text, r.mirrored);
      return true;
    } catch (err) {
      console.warn(`[sim] daily quiz (discord after reveal) failed (${err instanceof Error ? err.name : typeof err})`);
      return false;
    }
  }

  /** Discord：每分鐘看一次，時間到就貼到每個頻道。`send` 回 true = 送出去了。不會丟錯。 */
  async discordTick(send: (channelId: string, text: string) => Promise<boolean>): Promise<number> {
    let sent = 0;
    for (const channelId of this.discordTargets(this.config())) {
      try {
        await this.engine().withLock({ platform: 'discord', chatId: channelId }, async () => {
          const r = await this.startFor('discord', channelId);
          if (r && (await send(channelId, r.text))) {
            r.commit();
            sent += 1;
            this.relayed('discord', channelId, r.text, r.mirrored);
          }
        });
      } catch (err) {
        console.warn(`[sim] daily quiz (discord) failed (${err instanceof Error ? err.name : typeof err})`);
      }
    }
    return sent;
  }
}
