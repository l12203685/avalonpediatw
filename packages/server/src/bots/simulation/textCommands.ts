/**
 * 模擬瓦（2026-10-14）— LINE 打字指令：/模擬 /派 /分析 /區間 /公布（/解答）/結束（/下一步 2026-11-17 拿掉）。
 *
 * 跟 /戰績 一樣：只回這幾個指令，一般聊天一律不回；回覆在送出成功後才 commit()（見 session.ts）。
 *
 * Edward 2026-10-14 審查修正：
 *   - withSimLock()：同一個聊天室的模擬指令排隊，「算回覆 → 送出 → commit」一次一個；
 *   - isActiveSimCommand()：1 對 1 裡模擬指令沒有回覆（限流、重送、沒有題目的 /派西 2）時，
 *     不交給舊的指令處理（不然會回「未知指令」，限流也形同虛設）；
 *   - hideSimFollowUp()：鏡像群裡開著題目的人打的後續指令預設不同步到 Discord／大廳；
 *   - simHelpFor()：只回模擬的練習群（SIM_LINE_GROUP_IDS）也回 /指令。
 *
 * 2026-10-22 代答：群組裡自己沒開題的人打的寫對的後續指令（/派 /區間 /公布 /結束）會作用在
 * 這個聊天室最新開的一題上，所以不同步（hideSimFollowUp）照那一題算；看不懂的 /派、/區間 不代答，
 * 沒有自己的題目時照舊同步。排隊（withSimLock）是整個聊天室一條（代答要動哪一題，輪到它時才決定）。
 */

import { isSimCommandText, parseSimCommand } from './commands';
import { SIM_CONFIG, simMirrorFollowUps } from './config';
import { getSimEngine } from './index';
import { SIM_HELP_TEXT } from './replies';
import type { SimReply, SimRequest } from './session';

/** 模擬指令的回覆，或 null（不是模擬指令／不該回）。 */
export function answerSimTextCommand(text: string, req: SimRequest): Promise<SimReply | null> {
  return getSimEngine().handleText(text, req);
}

/** 沒有任何選項的 /模擬（站長 2026-12-01：這時候有每日題還沒出，就開每日題，dailyQuiz.ts lineOnPlainStart）。 */
export function isPlainSimStart(text: string): boolean {
  if (!SIM_CONFIG.commandsEnabled) return false;
  const cmd = parseSimCommand(text);
  return !!cmd && cmd.kind === 'start' && Object.keys(cmd).length === 1;
}

/** 開關開著、而且這段文字是模擬指令（含看不懂的 /派西 2）。 */
export function isActiveSimCommand(text: string): boolean {
  return SIM_CONFIG.commandsEnabled && isSimCommandText(text);
}

/**
 * 模擬指令時，把 `fn`（算回覆、送出、commit）排在同一個聊天室的前一個模擬指令後面；其他文字直接跑。
 * `force`：一般文字也排（自動公布要跟著這則訊息的回覆送，simAutoRevealDue）。
 */
export function withSimLock<T>(req: Pick<SimRequest, 'platform' | 'chatId'>, text: string, fn: () => Promise<T>, opts: { force?: boolean } = {}): Promise<T> {
  if (!opts.force && !isActiveSimCommand(text)) return fn();
  return getSimEngine().withLock(req, fn);
}

/**
 * 自動公布（autoReveal.ts，2026-12-10）：這個 LINE 群組有題目超過期限沒人作答 → 這則訊息排進聊天室的隊伍
 * （withSimLock 的 `force`），沒有別的回覆時帶出公布（answerSimAutoReveal）。只讀、很便宜；從不丟錯。
 */
export function simAutoRevealDue(req: Pick<SimRequest, 'platform' | 'chatId'>): boolean {
  if (!SIM_CONFIG.commandsEnabled) return false;
  try {
    return getSimEngine().autoRevealDue(req);
  } catch {
    return false;
  }
}

/** 自動公布的回覆算好之後、送出去之前再看一次：現在還可以自動公布嗎（伺服器開始關機了就不送）。從不丟錯。 */
export function simAutoRevealAllowed(): boolean {
  try {
    return SIM_CONFIG.commandsEnabled && getSimEngine().autoRevealAllowed();
  } catch {
    return false;
  }
}

/** 自動公布的回覆（呼叫端已經在這個聊天室的隊伍裡，回覆送出去之後才 commit）；沒有到期的 → null。 */
export function answerSimAutoReveal(req: Pick<SimRequest, 'platform' | 'chatId'>): Promise<SimReply | null> {
  return getSimEngine().autoRevealFor(req);
}

/**
 * 鏡像群：這段文字是後續指令（/派 /區間 /公布 /結束，含看不懂的 /派、/區間），會作用在打的人
 * 自己開著的題目、或（寫對的指令）代答這個聊天室裡別人的題目，而且 SIM_MIRROR_FOLLOWUPS 沒開
 * → 不同步到 Discord／大廳（答案本來就不同步，只剩指令行會洗版）。
 */
export function hideSimFollowUp(text: string, req: Pick<SimRequest, 'platform' | 'chatId' | 'userId' | 'shared'>): boolean {
  if (!SIM_CONFIG.commandsEnabled || simMirrorFollowUps()) return false;
  const cmd = parseSimCommand(text);
  return !!cmd && getSimEngine().answersFollowUp(req, cmd);
}

/** 只回模擬的練習群裡的 /指令、/help、/說明（後面可以接 模擬）→ 模擬瓦的指令說明（LINE 版）；其他 null。 */
export function simHelpFor(text: string): string | null {
  if (!SIM_CONFIG.commandsEnabled) return null;
  return /^[/／]\s*(指令|help|說明|说明)\s*(模擬瓦?|模拟瓦?|sim)?\s*$/iu.test((text ?? '').normalize('NFKC').trim()) ? SIM_HELP_TEXT : null;
}

/** LINE 1 對 1 的快速按鈕（群組裡不放：按鈕要放在最後一則，鏡像群的最後一則是同步訊息）。 */
export const SIM_QUICK_REPLY_TEXTS: readonly string[] = ['/分析', '/區間', '/公布', '/結束'];

export function simQuickReply(): { items: { type: 'action'; action: { type: 'message'; label: string; text: string } }[] } {
  return {
    items: SIM_QUICK_REPLY_TEXTS.map((text) => ({ type: 'action', action: { type: 'message', label: text.slice(1), text } })),
  };
}
