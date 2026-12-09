/**
 * 留言板：送出一則回覆（網站、LINE／DC 的 /reply 共用；見 services/messageBoard.ts）。
 *
 * 代號 → 那一串在 DC 同步閒聊的原訊息（services/reportBoard.ts 的 findThread）→ bot 貼一則「【留言板回覆】#R… 內容」，
 * 在 DC 是回覆原訊息；同一段文字排進 LINE 的 reply_token 佇列（免費；沒有佇列就不送，不 push）。
 * 不用審核：貼出去就會出現在網站（站長 2026-12-08）。回覆一定要有名字（name；呼叫的人先對過玩家名單）。
 * log 只寫狀態碼。
 */
import { allowCommunitySubmit, messageBoardEnabled, postToSyncTargets, type ReportSource, type SyncDeps } from './communityReports';
import { cleanBoardName, cleanReplyMessage, formatReplyMessage, normalizeThreadCode } from './messageBoard';
import { reportBoardService, type ReportBoardService } from './reportBoard';

export type ReplyResult =
  | { ok: true; code: string }
  | { ok: false; error: 'disabled' | 'bad_code' | 'empty' | 'name_required' | 'not_found' | 'rate_limited' | 'unavailable' };

export interface ReplyInput {
  code: string;
  message: string;
  source: ReportSource;
  /** 顯示的名字（必填）。 */
  name: string;
}

export interface ReplyDeps extends SyncDeps {
  userKey?: string;
  /** 測試用：換掉看板服務（null＝沒設定）。 */
  board?: Pick<ReportBoardService, 'findThread' | 'invalidate'> | null;
}

export async function submitBoardReply(input: ReplyInput, deps: ReplyDeps = {}): Promise<ReplyResult> {
  const env = deps.env ?? process.env;
  if (!messageBoardEnabled(env)) return { ok: false, error: 'disabled' };
  const code = normalizeThreadCode(input.code);
  if (!code) return { ok: false, error: 'bad_code' };
  const message = cleanReplyMessage(input.message);
  if (!message) return { ok: false, error: 'empty' };
  const name = cleanBoardName(input.name);
  if (!name) return { ok: false, error: 'name_required' };
  const board = deps.board !== undefined ? deps.board : reportBoardService(env);
  if (!board) return { ok: false, error: 'unavailable' };
  const thread = await board.findThread(code);
  if (!thread.ok) return { ok: false, error: thread.error };
  if (!allowCommunitySubmit(deps.userKey, (deps.now ?? Date.now)())) return { ok: false, error: 'rate_limited' };
  const reply = { code, message, source: input.source, name };
  const res = await postToSyncTargets(
    { discord: formatReplyMessage(reply, 'discord'), line: formatReplyMessage(reply, 'line') },
    { ...deps, discordReplyTo: thread.messageId, noLinePush: true },
  );
  if (res.discord.outcome !== 'sent') return { ok: false, error: 'unavailable' };
  board.invalidate();
  return { ok: true, code };
}
