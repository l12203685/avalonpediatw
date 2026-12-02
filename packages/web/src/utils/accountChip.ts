/**
 * 導覽列右邊的帳號鈕（站長 2026-12-02：「網站哪邊有用 github 登入?」——訪客進站自動拿訪客身分，登入頁只在拿不到時才出現，
 * 導覽列又沒有登入入口，所以找不到）。純函式；packages/server/src/__tests__/WebSiteNav.test.ts 測。
 *   訪客（或還沒有身分）→「登入」：小選單裡「用 GitHub 登入」（server 設定好 GitHub 才有）＋「其他登入方式」。
 *   已登入 → 顯示 GitHub @login（綁了 GitHub）或暱稱：小選單裡「個人頁」「設定」。
 */
import type { LoginProviders } from './loginProviders';

export interface AccountChipInput {
  /** currentPlayer 的 provider；沒有身分是 null。 */
  provider: string | null | undefined;
  name: string | null | undefined;
  /** 綁定的 GitHub login（useGitHubStatus）；沒綁是 null。 */
  githubLogin: string | null;
}

export type AccountChip =
  | { kind: 'guest'; showGitHub: boolean }
  | { kind: 'user'; label: string; github: boolean };

export function accountChip(input: AccountChipInput, providers: LoginProviders | null): AccountChip {
  if (!input.provider || input.provider === 'guest') return { kind: 'guest', showGitHub: providers?.github === true };
  if (input.githubLogin) return { kind: 'user', label: `@${input.githubLogin}`, github: true };
  return { kind: 'user', label: (input.name ?? '').trim(), github: false };
}
