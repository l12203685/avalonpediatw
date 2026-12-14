/**
 * 只讀的權杖檢查（threads-publish.yml 手動選 mode=verify-tokens → scripts/threadsPublish.ts verify）。
 *
 * Threads：debug_token（有效、權限齊全、到期日）＋ /me（THREADS_USER_ID 有設就要對得上）。
 * Instagram：/me ＋ 發文額度（content_publishing_limit，要 instagram_business_content_publish）；IG 的 API 不回報到期日。
 * 全部是 GET：不發文、不續期、不寫 secrets。輸出不含權杖、帳號 id 或名稱（Actions 的紀錄是公開的）；
 * API 的錯誤訊息在 threadsApi／instagramApi 已經遮掉權杖。
 */

import { redact, tokenProblem, type TokenInfo } from './threadsApi';

export interface ThreadsTokenApi {
  tokenInfo(): Promise<TokenInfo | null>;
  /** tokenInfo 回 null 時的原因（已遮掉權杖）。 */
  tokenInfoError?: string | null;
  me(): Promise<{ id: string; username?: string }>;
}

export interface IgTokenApi {
  /** null＝可以發；確認不了也算問題。 */
  publishingProblem(): Promise<string | null>;
}

export interface VerifyTokensResult {
  ok: boolean;
  lines: string[];
  threads: { ok: boolean; daysLeft: number | null };
  ig: { ok: boolean; set: boolean };
}

export interface VerifyTokensInput {
  /** null＝沒有 THREADS_ACCESS_TOKEN。 */
  threads: ThreadsTokenApi | null;
  threadsUserId?: string;
  /** null＝沒有 IG 權杖，或查不到 IG 帳號（igError）。 */
  ig: IgTokenApi | null;
  /** 有沒有設 INSTAGRAM_ACCESS_TOKEN。 */
  igSet: boolean;
  /** 查 IG 帳號時的錯誤（已遮掉權杖）。 */
  igError?: string;
  /** 權杖形狀的說明（describeTokenShape：長度、種類前綴、有沒有空白或引號；不含權杖）。 */
  shapes?: readonly string[];
  /** 輸出前要遮掉的權杖（每一行都遮，含 access_token=…）。 */
  secrets?: readonly string[];
  now?: number;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Threads 權杖沒設、失效、少權限、查不到權限、過期或帳號對不上＝不通過；IG 有設但不能發＝不通過；IG 沒設只註記。 */
export async function verifyTokens(input: VerifyTokensInput): Promise<VerifyTokensResult> {
  const now = input.now ?? Date.now();
  const lines: string[] = ['### 權杖檢查（只讀，不發文）', ...(input.shapes ?? [])];
  const threads: VerifyTokensResult['threads'] = { ok: false, daysLeft: null };
  if (!input.threads) {
    lines.push('- Threads：❌ 沒有 THREADS_ACCESS_TOKEN（GitHub secrets）');
  } else {
    try {
      const info = await input.threads.tokenInfo();
      const problem = tokenProblem(info);
      const daysLeft = info && info.expiresAt > 0 ? Math.floor((info.expiresAt * 1000 - now) / 86_400_000) : null;
      threads.daysLeft = daysLeft;
      if (problem) {
        lines.push(`- Threads：❌ ${problem}`);
        if (!info) {
          if (input.threads.tokenInfoError) lines.push(`  - debug_token 的錯誤：${input.threads.tokenInfoError}`);
          // 分辨「權杖本身壞了」還是「只有 debug_token 查不了」：同一把權杖打 /me 看看（只讀）。
          try {
            await input.threads.me();
            lines.push('  - 同一把權杖 /me 成功：權杖本身能用，是 debug_token 查不了權限（仍然不通過，確認不了權限就不發）');
          } catch (err) {
            lines.push(`  - 同一把權杖 /me 也失敗：${message(err)}`);
          }
        }
      } else if (info && info.expiresAt > 0 && info.expiresAt * 1000 <= now) {
        lines.push('- Threads：❌ 權杖已過期：請照 docs/THREADS.md〈自動發佈〉重新產生並更新 secrets');
      } else {
        const me = await input.threads.me();
        if (input.threadsUserId && me.id !== input.threadsUserId) {
          lines.push('- Threads：❌ THREADS_USER_ID 和權杖的帳號不一樣');
        } else {
          threads.ok = true;
          lines.push(`- Threads：✅ 權杖有效、權限齊全（${daysLeft === null ? '查不到到期日' : `還有 ${daysLeft} 天到期`}）`);
        }
      }
    } catch (err) {
      lines.push(`- Threads：❌ 查不了權杖：${message(err)}`);
    }
  }

  const ig: VerifyTokensResult['ig'] = { ok: false, set: input.igSet };
  if (!input.igSet) {
    ig.ok = true;
    lines.push('- Instagram：沒有 INSTAGRAM_ACCESS_TOKEN（不同步 IG）');
  } else if (!input.ig) {
    lines.push(`- Instagram：❌ ${input.igError ?? '查不到 IG 帳號'}`);
  } else {
    try {
      const problem = await input.ig.publishingProblem();
      if (problem) {
        lines.push(`- Instagram：❌ ${problem}`);
      } else {
        ig.ok = true;
        lines.push('- Instagram：✅ 權杖有效、查得到帳號與發文額度（IG 的 API 不回報到期日）');
      }
    } catch (err) {
      lines.push(`- Instagram：❌ 查不了權杖：${message(err)}`);
    }
  }
  const ok = threads.ok && ig.ok;
  lines.push(ok ? '- 結果：通過' : '- 結果：沒通過');
  const secrets = (input.secrets ?? []).filter((t) => t.length > 0);
  const safe = lines.map((line) => secrets.reduce((text, token) => redact(text, token), redact(line, '')));
  return { ok, lines: safe, threads, ig };
}
