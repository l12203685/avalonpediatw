/**
 * 「用 GitHub 登入」（站長 2026-12-02）網站端的純函式：文字、回報網址、綁定錯誤訊息。
 * 身分 = GitHub 的數字 id（server 端存在私人帳號庫）；網站只拿得到 login 拿來顯示。
 */
import { newIssueUrl } from './siteConsole';
import { tx } from '../i18n/tx';

/** 首頁「一起做AI研究」與個人頁顯示的那一行。 */
export function gitHubSignedInText(login: string): string {
  return tx`已用 GitHub 帳號 @${login} 登入`;
}

/** 個人頁：「GitHub @login ↔ 玩家 ID」。沒有認領的玩家 ID → 只寫 GitHub 那半。 */
export function gitHubPlayerMappingText(login: string, playerId: string | null, pending = false): string {
  if (!playerId) return tx`GitHub @${login} ↔ 玩家 ID（還沒認領）`;
  return pending ? tx`GitHub @${login} ↔ ${playerId}（等站長核准）` : `GitHub @${login} ↔ ${playerId}`;
}

/**
 * 回報問題 → 用自己的 GitHub 帳號開 Issue：預填 repo 既有的「網站／AI騎士 意見」表單（feedback.yml，
 * 它會自動加上「網站意見」標籤，不用對方有標籤權限）。在對方自己的瀏覽器裡送出，伺服器不代發。
 */
export function feedbackIssueUrl(message: string, typeLabel: string): string {
  const firstLine = message.trim().split('\n')[0].slice(0, 60);
  const title = firstLine ? `${typeLabel}：${firstLine}` : typeLabel;
  return newIssueUrl('feedback.yml', title, { /* 不翻：Issue 表單的選項值 */ area: '網站', details: message.trim() }).url;
}

/** /auth/link/github 導回來的 link_error 代碼 → 給人看的原因。 */
export function describeGitHubLinkError(code: string): string {
  switch (code) {
    case 'github_already_linked':
      return tx('這個 GitHub 帳號已經綁定另一個站上帳號，一個 GitHub 只能對應一個帳號');
    case 'account_has_other_github':
      return tx('你的帳號已經綁定另一個 GitHub 帳號');
    case 'link_failed':
      return tx('寫入失敗，請稍後再試');
    default:
      return code;
  }
}

/**
 * 個人頁要寫的玩家 ID：已核准的（我的騎士）優先；沒有就最新一筆等站長核准的認領；都沒有 → null。
 * 對應關係只存在私人帳號庫／騎士庫，不進公開 repo。
 */
export function claimedPlayerId(
  knight: { playerId: string } | null | undefined,
  claims: ReadonlyArray<{ playerId: string; status: string; createdAt: string }> | null | undefined,
): { playerId: string; pending: boolean } | null {
  if (knight?.playerId) return { playerId: knight.playerId, pending: false };
  const pending = (claims ?? [])
    .filter((c) => c.status === 'pending')
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  return pending.length > 0 ? { playerId: pending[0].playerId, pending: true } : null;
}
