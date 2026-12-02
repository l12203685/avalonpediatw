/**
 * 模擬瓦的回覆貼到鏡像的另一邊（站長 2026-12-02：「還有 AI出題的時候 DC那邊看不到 應該指令要雙向觸發
 * (line/dc單邊觸發的時候 line + dc 同時回應)」）。
 *
 * 只有 LINE 鏡像群 ↔ Discord 同步頻道（config.ts simMirrorPair）；其他聊天室什麼都不做。
 * 走既有的機器人回覆同步（ChatMirror.relayBotReply）：
 *   - LINE → Discord：Discord 送出鏈直接貼（牌譜圖直接附檔）；
 *   - Discord → LINE：只排進 LINE 回覆佇列（下一次有人在 LINE 群說話時用 reply_token 一起送，不花推播額度）；
 *     牌譜圖走跟 LINE 的 /公布 同一條圖片中繼，沒有免費的圖片路就在文字後面加「（附圖在 Discord）」。
 * 機器人自己的貼文兩邊都不會再被同步成聊天（Discord 不收 bot 的貼文，LINE 的回覆不會產生 webhook 事件），所以不會貼兩次。
 * 從不丟錯。
 */
import { getChatMirror, type ChatMirror } from '../ChatMirror';
import { plainForLine } from '../discord/replyRelay';
import { simMirrorPeer } from './config';
import type { SimPlatform } from './replies';

export interface SimRelayInput {
  /** 指令是在哪一邊打的（回覆已經在這一邊送出）。 */
  origin: SimPlatform;
  chatId: string;
  text: string;
  /** 指令那一句（另一邊沒看到時）。 */
  command?: string;
  /** 打指令的人（Discord 的 slash 指令沒有訊息，先送一行「名字 指令」）。 */
  asker?: string;
  /** /公布 的整局牌譜圖（PNG）。 */
  png?: Buffer;
}

/** true = 送到（或排進）另一邊了。 */
export async function relaySimToPeer(input: SimRelayInput, mirror: Pick<ChatMirror, 'relayBotReply'> | null = getChatMirror()): Promise<boolean> {
  try {
    if (!mirror || !simMirrorPeer({ platform: input.origin, chatId: input.chatId })) return false;
    const reply = input.origin === 'discord' ? plainForLine(input.text) : input.text.trim();
    if (!reply) return false;
    return await mirror.relayBotReply({
      origin: input.origin,
      reply,
      ...(input.command ? { command: input.command } : {}),
      ...(input.asker ? { asker: input.asker } : {}),
      ...(input.png ? { image: input.png } : {}),
    });
  } catch {
    return false;
  }
}
