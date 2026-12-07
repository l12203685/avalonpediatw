/**
 * 留言板：送出一則回覆（網站、LINE／DC 的 /reply 共用；見 services/messageBoard.ts）。
 *
 * 代號 → 那一串在 DC 同步閒聊的原訊息（services/reportBoard.ts 的 findThread）→ bot 貼一則「【留言板回覆】#R… 內容」，
 * 在 DC 是回覆原訊息；同一段文字排進 LINE 的 reply_token 佇列（免費；沒有佇列就不送，不 push）。
 * 貼出去的回覆要核可的人在 DC 那則按 ✅ 才會出現在網站。log 只寫狀態碼。
 */
import { allowCommunitySubmit, messageBoardEnabled, postToSyncTargets, type ReportSource, type SyncDeps } from './communityReports';
import { cleanReplyMessage, formatReplyMessage, normalizeThreadCode } from './messageBoard';
import { reportBoardService, type ReportBoardService } from './reportBoard';

export type ReplyResult =
  | { ok: true; code: string }
  | { ok: false; error: 'disabled' | 'bad_code' | 'empty' | 'not_found' | 'rate_limited' | 'unavailable' };

export interface ReplyInput {
  code: string;
  message: string;
  source: ReportSource;
  name?: string;
}

export interface ReplyDeps extends SyncDeps {
  userKey?: string;
  /** 測試用：換掉看板服務（null＝沒設定）。 */
  board?: Pick<ReportBoardService, 'findThread' | 'invalidate'> | null;
  /** 只能回網站上看得到的那幾串（網站的回覆表單）。 */
  publicOnly?: boolean;
}

export async function submitBoardReply(input: ReplyInput, deps: ReplyDeps = {}): Promise<ReplyResult> {
  const env = deps.env ?? process.env;
  if (!messageBoardEnabled(env)) return { ok: false, error: 'disabled' };
  const code = normalizeThreadCode(input.code);
  if (!code) return { ok: false, error: 'bad_code' };
  const message = cleanReplyMessage(input.message);
  if (!message) return { ok: false, error: 'empty' };
  const board = deps.board !== undefined ? deps.board : reportBoardService(env);
  if (!board) return { ok: false, error: 'unavailable' };
  const thread = await board.findThread(code);
  if (!thread.ok) return { ok: false, error: thread.error };
  if (deps.publicOnly && !thread.isPublic) return { ok: false, error: 'not_found' };
  if (!allowCommunitySubmit(deps.userKey, (deps.now ?? Date.now)())) return { ok: false, error: 'rate_limited' };
  const reply = { code, message, source: input.source, name: input.name };
  const res = await postToSyncTargets(
    { discord: formatReplyMessage(reply, 'discord'), line: formatReplyMessage(reply, 'line') },
    { ...deps, discordReplyTo: thread.messageId, noLinePush: true },
  );
  if (res.discord.outcome !== 'sent') return { ok: false, error: 'unavailable' };
  board.invalidate();
  return { ok: true, code };
}
