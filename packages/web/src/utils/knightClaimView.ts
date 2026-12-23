/**
 * 騎士認領（帳號 ↔ 玩家 ID）給玩家看的狀態文字（2026-12-12）。
 *
 * 認領通常直接核准；有爭議（或站長關掉直接核准）的留給站長。玩家要分得出「在等站長」還是「沒送成」：
 *   - 我的騎士：自己有留給站長的那筆 → 「等站長確認（送出於 …）」；
 *   - ID 認領頁勾了「同時綁到我的帳號」但沒送成 → 說清楚為什麼（沒登入／登入過期／伺服器的原因／沒存到），
 *     並指去「我的騎士」再送。
 * 純函式（tests/knight-claim-view.test.mjs）。
 */

export interface ClaimLike {
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  playerId: string;
}

/** 自己最新的一筆待審認領；沒有就 null。 */
export function ownPendingClaim<T extends ClaimLike>(claims: readonly T[]): T | null {
  let best: T | null = null;
  for (const c of claims) {
    if (c.status !== 'pending') continue;
    if (!best || c.createdAt > best.createdAt) best = c;
  }
  return best;
}

/** 「等站長確認（送出於 2026/12/12 18:30）」 */
export function pendingClaimText(claim: ClaimLike, fmtTime: (iso: string) => string): string {
  return `等站長確認（送出於 ${fmtTime(claim.createdAt)}）`;
}

/** 送出失敗的原因：沒登入（沒有 token），或伺服器回的狀態碼＋原因。 */
export type KnightClaimFailure =
  | { kind: 'no_token' }
  | { kind: 'http'; status: number; code?: string; message?: string }
  | { kind: 'network' };

const PREFIX = '主 ID 沒有綁到你的帳號：';
const RETRY = '到「我的騎士」再送一次';

/** 給玩家看的一句話（不含連結；連結由頁面接在後面）。 */
export function knightClaimFailureText(f: KnightClaimFailure): string {
  if (f.kind === 'no_token') return `${PREFIX}你還沒登入（或登入已失效），請先登入，再${RETRY}。`;
  if (f.kind === 'network') return `${PREFIX}連不到伺服器，請稍後${RETRY}。`;
  const reason = (f.message ?? '').trim();
  // 伺服器沒給原因時，knightFetch 會用「API 400」這種字，不給玩家看。
  const serverReason = reason && !/^API \d+$/.test(reason) ? reason : '';
  switch (f.status) {
    case 401:
      return `${PREFIX}登入已過期，請重新登入後${RETRY}。`;
    case 400:
      return `${PREFIX}${serverReason || '內容不對（玩家 ID 格式？）'}。請修正後${RETRY}。`;
    case 409:
      // 自己的上一筆、或別的帳號對同一個 ID 的那筆還在存：都是過幾秒看結果，沒綁上再送。
      if (f.code === 'claim_in_flight') return `${PREFIX}有一筆認領還在送出，過幾秒到「我的騎士」看結果，沒綁上再送一次。`;
      return f.code === 'duplicate_pending'
        ? `${PREFIX}${serverReason || '這個玩家 ID 已有待審核的申請'}，不用再送；在「我的騎士」看審核進度。`
        : `${PREFIX}${serverReason || '這個玩家 ID 已經有人綁了'}。有問題請用 /回報 告訴站長。`;
    case 429:
      return `${PREFIX}送出太頻繁了，請過幾分鐘再${RETRY}。`;
    case 503:
      return `${PREFIX}伺服器沒有存到（不是你的問題），請稍後${RETRY}。`;
    default:
      return `${PREFIX}伺服器出了問題（${f.status}），請稍後${RETRY}。`;
  }
}
