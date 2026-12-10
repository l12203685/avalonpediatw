/**
 * 模擬瓦自動公布（Edward 2026-12-10：「設定個模擬瓦公布期限好了 超過20分鐘沒人作答就自動公布」；
 * 取代 2026-11-19「除非有人 /公布 否則不會結束」在大家都看得到的聊天室裡的部分）。
 *
 * 大家都看得到回覆的聊天室裡，一題最後一次有人作答（/派 /刺 /湖 /區間，代答也算；沒人答就從開題算）之後超過
 * SIM_AUTO_REVEAL_MINUTES（預設 20 分鐘，config.ts），就跟有人打 /公布 一樣公布：大家的答案、AI騎士、牌譜圖都照樣有，
 * 第一行講明是自動公布（replies.ts autoRevealHeader）。
 *   - Discord（回覆公開的頻道、同步頻道）：伺服器每分鐘看一次（這個檔，discord/client.ts 的計時器），時間到就貼在那個頻道；
 *     同步頻道的公布照樣排進 LINE 鏡像群（回覆佇列，不花推播額度）；之後這個頻道的每日題還沒出就接著貼（跟 /公布 一樣）。
 *   - LINE 群組（鏡像群、SIM_LINE_GROUP_IDS）：LINE 主動推播要花額度，所以等群組裡下一則一般訊息，跟著那一則的
 *     reply_token 一起回（line/client.ts）；鏡像群的公布也同步到 Discord。
 *   - 1 對 1、只有本人看得到回覆的 Discord 頻道：不自動公布（題目照舊開著，直到 /公布 或 /結束）。
 * 哪些題目：只有在大家都看得到的聊天室開的（開題時記在題目上，SimSession.shared；存檔裡也有）。這個功能上線之前開的題目
 * 沒有這個記號，不會自動公布（上線那一刻不會把幾個星期前的舊題一口氣全部公布）。每日題的頻道如果回覆不公開，只公布每日題本身。
 * 安全：
 *   - 送出去之後才 commit（跟 /公布 一樣看版本：中間有人動過這一題就不算；同一題不會公布兩次）；commit 之後馬上存檔；
 *   - 剛開機的幾分鐘、關機中不動（新舊兩台同時活著的時候，persist.ts autoRevealReady：開機後回頭再讀檔要真的讀成功過）；
 *     送出去之前再看一次（算回覆的那幾秒裡開始關機就不送）；
 *   - 重啟後對不到對局的題目（那一局已經不在題庫裡）跳過，不擋住同一個聊天室後面的題目；
 *   - 重啟後題目在哪個頻道：存檔裡只有雜湊，拿設定裡的頻道和 Discord 用戶端手上的頻道 id 雜湊回去對（不存原本的 id）；
 *   - 圖附不上去就只送文字；
 *   - 清過期的、狀態頁都不會觸發公布（只讀）；
 *   - 送不出去的頻道 10 分鐘後再試（不會每分鐘打一次 Discord）；上一輪還沒跑完就跳過這一輪。
 * 審查修正（2026-12-10）：
 *   - 模擬瓦的開關（SIM_COMMANDS_ENABLED）關著，計時器這一層就什麼都不做（不只靠 discord/client.ts）；
 *   - 送出去的前一刻（在這個頻道的隊伍裡）再看一次這一題：同一版、還到期、還是公開聊天室開的才送（SimAutoReveal.stillDue）；
 *   - 貼出去之後 commit 出錯，也不會下一分鐘再貼一次（引擎記得貼過了，session.ts）；
 *   - 同一題送了 AUTO_REVEAL_MAX_SEND_FAILS 次都送不出去（頻道刪了、機器人被拿掉發言權限）→ 這次開機 Discord 不再試這一題
 *     （不擋住後面的題目；狀態頁 autoReveal.gaveUp 只有數字），重啟後會再試；那一題有人再作答（/派 /刺 /湖 /區間）次數從頭算，
 *     /分析、打錯的指令不算；只算在 Discord 這條路：鏡像那一對的題目，LINE 鏡像群的下一則訊息照樣帶出公布；
 *   - 鏡像那一對：公布只貼／只同步到開題那一則出現過的地方（SimSession.mirrorDiscord／mirrorLine；在哪一邊開的開題時就記，
 *     另一邊等開題那一則交給同步之後才記）。LINE 群組開、沒交到同步頻道的題目只在 LINE 那邊公布（計時器不貼、LINE 那一則
 *     公布也不同步過去）；同步頻道開、沒交給 LINE 的題目只在 Discord 那邊公布（LINE 的訊息不帶出公布、也不排進 LINE）；
 *   - 送出的那段時間認領這一題（SimAutoReveal.begin → commit／failed，記憶體，跟排隊等多久無關）：送出卡住超過排隊上限時，
 *     另一條路不會再送一次，這一題的指令只回「正在公布」；送完之後這一題一定關掉（中間版本被動過也一樣）；
 *   - 圖附不上去改送文字只在 Discord 明確拒絕時（4xx）；逾時、連線中斷不再補送文字（那一則可能已經貼出去了）；
 *   - 一題的公布算不出來：這次開機跳過這一題，不擋住同一個聊天室後面的題目；
 *   - 開始關機之後不接著貼每日題（來不及存檔，新的那台會再貼一次）；
 *   - 哪些聊天室可以自動公布只問一個地方：config.ts simAutoRevealChatAllowed（之後要做逐群 opt-in 名單就改那裡）。
 * 記錄只寫固定文字和錯誤種類，不寫聊天室、使用者、題目內容。
 */
import { SIM_CONFIG, simAutoRevealChatAllowed, simDiscordPublicChannelIds, simMirrorPair, simReplyIsPublic } from './config';
import { getDailyQuiz, getSimEngine } from './index';
import { relaySimToPeer, type SimRelayInput } from './mirrorRelay';
import { renderRecordPng } from './recordImage';
import type { SimEngine } from './session';

/** 送不出去的頻道多久之後再試。 */
export const AUTO_REVEAL_RETRY_MS = 10 * 60 * 1000;
/** 同一題最多送幾次（每次隔 AUTO_REVEAL_RETRY_MS）；都送不出去就這次開機不再試這一題。 */
export const AUTO_REVEAL_MAX_SEND_FAILS = 5;
/** 記得幾題「送失敗過幾次」（只在記憶體）。 */
const AUTO_REVEAL_FAILS_MAX = 500;
/** 每一輪（每分鐘）最多公布幾個頻道；其他的下一輪。 */
export const AUTO_REVEAL_MAX_PER_TICK = 5;
/** 每一輪最多拿 Discord 用戶端手上的幾個頻道 id 來對（重啟後找回題目在哪個頻道；只算雜湊，很便宜）。 */
export const AUTO_REVEAL_MAX_CANDIDATES = 2000;

/**
 * 貼到 Discord 頻道：`png` = 整局牌譜圖（附檔）。回 true = 送出去了（有圖就連圖一起）；'text' = 圖附不上去、只送了文字；
 * false = 沒送出去。不該丟錯（丟了當作沒送出）。
 */
export type AutoRevealSend = (channelId: string, text: string, png?: Buffer) => Promise<boolean | 'text'>;

/**
 * 這個錯是不是「Discord 明確拒絕了這一則」（一定沒貼出去）：錯誤上有 HTTP 狀態碼 4xx（discord.js 的 DiscordAPIError／HTTPError
 * 都有 `status`：不能附檔 403、圖太大 413、內容不對 400…），408（逾時）不算。逾時、連線中斷、被中止、5xx、看不出來的錯
 * 都**不算**——那一則可能已經貼出去了，只是回應沒回來。
 */
export function definitelyNotPosted(err: unknown): boolean {
  const status = (err as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status < 500 && status !== 408;
}

/**
 * 先連圖一起送；Discord 明確拒絕（頻道不能附檔、圖太大；definitelyNotPosted）就只送文字再試一次（圖是附帶的）。
 * 其他的錯（逾時、連線中斷…）不再送文字、直接丟出去：連圖的那一則可能已經貼出去了，馬上再送一則文字會貼兩次
 * （2026-12-10 外部審查修正）；呼叫端當作沒送出去，照平常的 10 分鐘後再試。
 * `post(withPng)` 送不出去就丟錯。回 true = 照原樣送出去了；'text' = 只送了文字；文字也失敗 → 丟那一次的錯。
 */
export async function postWithPngFallback(hasPng: boolean, post: (withPng: boolean) => Promise<void>): Promise<true | 'text'> {
  if (!hasPng) {
    await post(false);
    return true;
  }
  try {
    await post(true);
    return true;
  } catch (err) {
    if (!definitelyNotPosted(err)) throw err;
    console.warn(`[sim] auto reveal image not sent, sending text only (${errName(err)})`);
  }
  await post(false);
  return 'text';
}

/** Discord 用戶端頻道清單裡的一個頻道（discord.js 的 Channel 符合這個形狀；測試用假的）。 */
export interface AutoRevealChannelLike {
  id: string;
  isDMBased(): boolean;
  isTextBased(): boolean;
  isSendable(): boolean;
}

/**
 * 用戶端手上的頻道裡，可能貼得了公布的那些的 id：伺服器裡（不是私訊）、文字頻道。最多 `max` 個（記憶體和時間都有上限），每一輪都從頭數。
 * `isSendable()` 只看這種頻道有沒有 send（discord.js：`'send' in this`），**不看機器人在那裡有沒有發言權限**，唯讀的頻道也算在 `max` 裡。
 * 只拿 id 去算雜湊對題目在哪個頻道，不存、不記錄；真的要貼的時候貼不出去就照送出失敗處理（重試、放棄）。
 */
export function discordChannelCandidates(channels: Iterable<AutoRevealChannelLike>, max: number = AUTO_REVEAL_MAX_CANDIDATES): string[] {
  const out: string[] = [];
  for (const ch of channels) {
    if (out.length >= max) break;
    try {
      if (!ch.isDMBased() && ch.isTextBased() && ch.isSendable()) out.push(ch.id);
    } catch {
      // 這個頻道看不出來是哪一種：不算。
    }
  }
  return out;
}

export interface DiscordAutoRevealDeps {
  engine?: () => SimEngine;
  now?: () => number;
  /** 除了這次開機有人打過模擬指令的公開頻道，還要看的頻道（預設：回覆公開的頻道設定、同步頻道、每日題的頻道）。 */
  channels?: () => Iterable<string>;
  /** 這個頻道的回覆是不是公開的（預設 config.ts simReplyIsPublic）。 */
  isPublic?: (channelId: string) => boolean;
  /**
   * 每日題會貼的頻道（預設 DailyQuiz.discordChannels）。其中回覆不公開的頻道只自動公布每日題本身（題目是直接貼在頻道裡的），
   * 玩家在那裡開的題目只有本人看得到，絕不公布。
   */
  quizChannels?: () => Iterable<string>;
  render?: typeof renderRecordPng;
  relay?: (input: SimRelayInput) => Promise<boolean>;
  /** 公布之後這個頻道的每日題（預設 DailyQuiz.discordAfterClose）。`closedQuiz`：剛公布的那一題是每日題時它的時段 key。 */
  afterClose?: (channelId: string, send: (text: string) => Promise<boolean>, closedQuiz?: string) => Promise<boolean>;
}

/** 這一輪額外的資訊（discord/client.ts）。 */
export interface AutoRevealTickOptions {
  /**
   * Discord 用戶端手上的頻道 id（伺服器裡的文字頻道；不看機器人在那裡有沒有發言權限）。存檔裡只有雜湊過的聊天室，重啟後靠這些 id 雜湊回去對，
   * 沒列在設定裡的公開頻道才找得到要貼到哪裡。有到期的題目時才會呼叫；最多看 AUTO_REVEAL_MAX_CANDIDATES 個；照樣要過 isPublic。
   */
  candidates?: () => Iterable<string>;
}

function quizChannelsOf(): string[] {
  try {
    return getDailyQuiz().discordChannels();
  } catch {
    // 每日題的設定讀不到不影響其他頻道。
    return [];
  }
}

/** 預設要看的頻道：設定裡回覆公開的頻道、鏡像的同步頻道（重啟後還沒有人打指令也找得到）。每日題的頻道另外加（quizChannels）。 */
function configuredChannels(): string[] {
  const ids = new Set(simDiscordPublicChannelIds());
  const pair = simMirrorPair();
  if (pair) ids.add(pair.discordChannelId);
  return [...ids];
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

function firstOf(ids: Iterable<string>, max: number): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (out.length >= max) break;
    out.push(id);
  }
  return out;
}

export class DiscordAutoReveal {
  private readonly retryAt = new Map<string, number>();
  /**
   * 題目的某一版（SimAutoReveal.attempt：雜湊過的 key｜開題時間｜版本）→ 連續送失敗幾次。只在記憶體，最多 AUTO_REVEAL_FAILS_MAX 筆。
   * 記號裡有版本：那一題有人再作答之後次數從頭算（舊版本的那一筆留到被擠掉為止）。
   */
  private readonly sendFails = new Map<string, number>();
  private running = false;

  constructor(private readonly deps: DiscordAutoRevealDeps = {}) {}

  /** 每分鐘一次（discord/client.ts）。回這一輪公布了幾題。不會丟錯。 */
  async tick(send: AutoRevealSend, opts: AutoRevealTickOptions = {}): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.run(send, opts);
    } catch (err) {
      console.warn(`[sim] auto reveal tick failed (${errName(err)})`);
      return 0;
    } finally {
      this.running = false;
    }
  }

  private async run(send: AutoRevealSend, opts: AutoRevealTickOptions): Promise<number> {
    // 模擬瓦整個關掉（SIM_COMMANDS_ENABLED）：不看、不貼、不同步、不接每日題。
    if (!SIM_CONFIG.commandsEnabled) return 0;
    const engine = (this.deps.engine ?? getSimEngine)();
    const now = (this.deps.now ?? Date.now)();
    for (const [id, at] of this.retryAt) if (at <= now) this.retryAt.delete(id);
    const isPublic = this.deps.isPublic ?? ((id: string): boolean => simReplyIsPublic(id));
    const quizChannels = new Set((this.deps.quizChannels ?? quizChannelsOf)());
    // 回覆不公開的每日題頻道：只公布每日題本身。其他頻道一律要回覆公開（設定裡列的、這次開機記下來的、用戶端手上的都再看一次）。
    const quizOnly = (id: string): boolean => !isPublic(id);
    const candidates = (): string[] => {
      const ids = [...(this.deps.channels ?? configuredChannels)(), ...quizChannels];
      if (opts.candidates) {
        try {
          ids.push(...firstOf(opts.candidates(), AUTO_REVEAL_MAX_CANDIDATES));
        } catch (err) {
          console.warn(`[sim] auto reveal channel list failed (${errName(err)})`);
        }
      }
      return ids;
    };
    const targets = engine
      .autoRevealDiscordTargets(candidates, quizOnly)
      .filter((id) => simAutoRevealChatAllowed({ platform: 'discord', chatId: id }) && (isPublic(id) || quizChannels.has(id)) && !this.retryAt.has(id))
      .slice(0, AUTO_REVEAL_MAX_PER_TICK);
    let revealed = 0;
    for (const channelId of targets) {
      try {
        if (await this.revealIn(engine, channelId, send, now, quizOnly(channelId))) revealed += 1;
      } catch (err) {
        console.warn(`[sim] auto reveal (discord) failed (${errName(err)})`);
      }
    }
    return revealed;
  }

  /** 這個頻道最早到期的一題：算回覆 → 貼 → commit → 同步到 LINE → 每日題，全部在這個頻道的隊伍裡。 */
  private revealIn(engine: SimEngine, channelId: string, send: AutoRevealSend, now: number, quizOnly: boolean): Promise<boolean> {
    const req = { platform: 'discord' as const, chatId: channelId };
    return engine.withLock(req, async () => {
      const reply = await engine.autoRevealFor(req, quizOnly ? { quizOnly: true } : {});
      if (!reply) return false;
      let png: Buffer | undefined;
      if (reply.image) {
        try {
          png = (this.deps.render ?? renderRecordPng)(reply.image.game, reply.image.title, reply.image.names ? { names: reply.image.names } : {});
        } catch (err) {
          console.error(`[sim] auto reveal record image failed, sending text (${errName(err)})`);
        }
      }
      // 送出去的前一刻再看一次（算回覆、畫圖要幾秒）：伺服器開始關機了（送了來不及存檔，新的那台會再公布一次）、
      // 這一題被動過（有人作答、/公布、/結束、存檔合併進別台的變動）、不再到期、別人正在送 → 不送，題目照舊。
      // 可以送就認領這一題（begin）：送出的這段時間這一題算「正在公布」，到 commit／failed 為止，跟排隊等多久無關——
      // 送出卡住超過排隊的上限，後面的指令、LINE 那條路也不會動這一題、不會再送一次（SimAutoReveal.begin）。
      if (!reply.begin()) return false;
      let sent: boolean | 'text' = false;
      try {
        sent = await send(channelId, reply.text, png);
      } catch (err) {
        console.warn(`[sim] auto reveal send failed (${errName(err)})`);
      }
      // 這一題、這一次作答之後：有人再作答（/派 /刺 /湖 /區間）是新的記號，連續失敗的次數從頭算；/分析、打錯的指令不算。
      const failKey = reply.attempt;
      if (!sent) {
        reply.failed();
        this.retryAt.set(channelId, now + AUTO_REVEAL_RETRY_MS);
        const fails = (this.sendFails.get(failKey) ?? 0) + 1;
        this.sendFails.delete(failKey);
        if (fails >= AUTO_REVEAL_MAX_SEND_FAILS) {
          // 一直送不出去（頻道沒了、不能發言）：這次開機 Discord 這邊不再試這一題，後面的題目照常。
          // 只算在 Discord：鏡像那一對的題目，LINE 鏡像群的下一則訊息照樣帶出公布（引擎分開記，session.ts）。
          reply.giveUp();
          console.warn(`[sim] auto reveal gave up on one exercise after ${fails} failed sends`);
        } else {
          this.sendFails.set(failKey, fails);
          while (this.sendFails.size > AUTO_REVEAL_FAILS_MAX) {
            const oldest = this.sendFails.keys().next().value;
            if (oldest === undefined) break;
            this.sendFails.delete(oldest);
          }
        }
        return false;
      }
      this.sendFails.delete(failKey);
      // 圖沒附上去（只送了文字）：同步到 LINE 的也不附，兩邊一樣。
      if (sent === 'text') png = undefined;
      // 已經貼出去了：commit 出錯也不能再貼一次（引擎在 commit 一開始就記下貼過了，下一輪不會再算到期）。
      // commit 裡會馬上排一次存檔（SimEngine.autoRevealFor）。
      try {
        reply.commit();
      } catch (err) {
        console.error(`[sim] auto reveal commit failed (${errName(err)})`);
      }
      // 同步頻道：也排進 LINE 鏡像群（回覆佇列，不花推播額度）；其他頻道什麼都不做。在每日題之前，順序才對。
      // 只有開題那一則交給過 LINE 鏡像群的題目才排（SimAutoReveal.relayToPeer：題目沒在 LINE 那邊出現過就不把答案送過去）。
      // 同步出錯不影響已經貼出去的公布、後面的每日題。
      if (reply.relayToPeer) {
        try {
          await (this.deps.relay ?? relaySimToPeer)({ origin: 'discord', chatId: channelId, text: reply.text, ...(png ? { png } : {}) });
        } catch (err) {
          console.warn(`[sim] auto reveal relay failed (${errName(err)})`);
        }
      }
      // 接著貼每日題：伺服器這時開始關機了就不貼（新開的題目來不及存檔，新的那台會再貼一次；它的計時器會照常出題）。
      if (reply.closes && engine.autoRevealAllowed()) {
        const afterClose = this.deps.afterClose
          ?? ((id: string, s: (text: string) => Promise<boolean>, closedQuiz?: string): Promise<boolean> => getDailyQuiz().discordAfterClose(id, s, closedQuiz));
        await afterClose(channelId, async (text) => {
          try {
            return await send(channelId, text) !== false;
          } catch {
            return false;
          }
        }, reply.closesQuiz);
      }
      return true;
    });
  }
}

let shared: DiscordAutoReveal | null = null;

/** Discord 的計時器（discord/client.ts）用這一個。 */
export function getDiscordAutoReveal(): DiscordAutoReveal {
  shared ??= new DiscordAutoReveal();
  return shared;
}
