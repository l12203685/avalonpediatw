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

/**
 * 我們自己的錯誤文字（中文）只在不含英數字時照印；允許的英文字只有這幾個固定詞（權限名、secret 名）。
 * 其他任何英數字都可能是權杖片段：整段換成「說明不印」。
 */
const SAFE_WORDS = /(?<![A-Za-z0-9_])(?:IG|id|instagram_business_basic|instagram_business_content_publish|THREADS_USER_ID|THREADS_ACCESS_TOKEN|INSTAGRAM_ACCESS_TOKEN|debug_token|docs\/THREADS\.md)(?![A-Za-z0-9_])/g;
const NOT_SHOWN = '（說明不印）';

export function safeLocalText(text: string): string {
  // 我們自己的說明一定有中文；沒有中文（例如只剩 |IG|）、有 | 或換行／控制字元＝不是我們寫的，不印。
  if (!/[一-鿿]/.test(text) || /[|\p{Cc}]/u.test(text)) return NOT_SHOWN;
  return /[A-Za-z0-9]/.test(text.replace(SAFE_WORDS, '')) ? NOT_SHOWN : text;
}

/** 印得出來的端點：只有 verify 會打的這幾支（數字帳號 id 換成 {id}）；其他一律寫「API」。 */
const KNOWN_ENDPOINTS = new Set(['/me', '/debug_token', '/{id}/content_publishing_limit', '/refresh_access_token']);
const KNOWN_TYPES = new Set(['OAuthException', 'GraphMethodException', 'FacebookApiException', 'IGApiException']);

function safeEndpoint(path: string): string {
  const m = /^(\/v\d{1,2}\.\d{1,2})?(\/.*)$/.exec(path);
  if (!m) return 'API';
  const rest = m[2].replace(/\/\d{1,25}(?=\/|$)/g, '/{id}');
  return KNOWN_ENDPOINTS.has(rest) ? `${m[1] ?? ''}${rest}` : 'API';
}

/** Meta 常見的錯誤說明 → 固定的中文說明（不照抄對方的文字：對方可能把權杖片段放進說明）。 */
const KNOWN_ERRORS: readonly [RegExp, string][] = [
  [/cannot parse access token/i, '權杖格式解析不了（Cannot parse access token）'],
  [/session has expired|has expired/i, '權杖已過期（Session has expired）'],
  [/changed (the|their) password|session has been invalidated|logged out/i, '權杖已被作廢（改密碼、登出或撤銷）'],
  [/has not authorized application|not authorized/i, '帳號撤銷了這個 app 的授權'],
  [/did not match the viewing app/i, 'debug_token 的兩把權杖不是同一個 app'],
  [/tester/i, '要 Threads 測試者權杖或 app 權杖'],
  [/malformed access token/i, '權杖格式不對（Malformed access token）'],
  [/invalid oauth access token/i, '權杖無效（Invalid OAuth access token）'],
  [/unsupported get request|does not exist|missing permissions/i, '查不到或不支援這個請求（可能少權限）'],
  [/permission/i, '權限不足'],
  [/rate limit|too many calls|request limit/i, '呼叫太頻繁（rate limit）'],
];

function describeProviderMessage(msg: string): string {
  return KNOWN_ERRORS.find(([re]) => re.test(msg))?.[1] ?? '其他錯誤（說明不印）';
}

/**
 * API 錯誤（threadsApi／instagramApi 的訊息：`GET /v1.0/me → HTTP 400: {"error":{…}}`）整理成固定格式：
 * 認得的端點、HTTP 狀態、數字的 code／subcode、認得的 Exception 型別、固定的中文說明。對方回應的文字一個字都不照抄。
 */
export function safeApiError(text: string): string {
  const head = /^(IG )?(GET|POST) (\/[\w./-]*)(?: → HTTP (\d{3})|(?=:|$))/.exec(text);
  if (!head) return NOT_SHOWN;
  // code／subcode／type／message 只從有 HTTP 狀態的回應本文抓（連線失敗的文字不算）；數字後面要接 , 或 } 才算。
  const body = head[4] ? text.slice(head[0].length) : '';
  const code = /"code":\s*(\d{1,6})(?=\s*[,}])/.exec(body)?.[1];
  const sub = /"error_subcode":\s*(\d{1,6})(?=\s*[,}])/.exec(body)?.[1];
  const rawType = /"type":\s*"([A-Za-z]{1,40})"/.exec(body)?.[1];
  const type = rawType && KNOWN_TYPES.has(rawType) ? rawType : undefined;
  const msg = /"message":\s*"((?:[^"\\]|\\.){0,300})/.exec(body)?.[1];
  const meta = [code && `code ${code}`, sub && `subcode ${sub}`, type].filter(Boolean).join('、');
  const where = `${head[1] ?? ''}${head[2]} ${safeEndpoint(head[3])}${head[4] ? ` → HTTP ${head[4]}` : ''}`;
  const detail = !head[4] ? `連線失敗或沒有回應${NOT_SHOWN}` : msg ? describeProviderMessage(msg) : '';
  return `${where}${meta ? `（${meta}）` : ''}${detail ? `：${detail}` : ''}`;
}

/**
 * 任何錯誤文字：前面我們自己的說明照 safeLocalText 的規則（只有中文與固定詞才印），
 * 後面的 API 錯誤換成 safeApiError 的固定格式；沒有 API 錯誤的未知文字＝說明不印。
 */
export function safeErrorText(text: string): string {
  const i = text.search(/(?<![A-Za-z0-9_])(IG )?(GET|POST) \//);
  if (i < 0) return safeLocalText(text);
  const local = text.slice(0, i);
  const prefix = local && safeLocalText(local) !== NOT_SHOWN ? local : local ? `${NOT_SHOWN}：` : '';
  return `${prefix}${safeApiError(text.slice(i))}`;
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
          if (input.threads.tokenInfoError) lines.push(`  - debug_token 的錯誤：${safeErrorText(input.threads.tokenInfoError)}`);
          // 分辨「權杖本身壞了」還是「只有 debug_token 查不了」：同一把權杖打 /me 看看（只讀）。
          try {
            await input.threads.me();
            lines.push('  - 同一把權杖 /me 成功：權杖本身能用，是 debug_token 查不了權限（仍然不通過，確認不了權限就不發）');
          } catch (err) {
            lines.push(`  - 同一把權杖 /me 也失敗：${safeErrorText(message(err))}`);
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
      lines.push(`- Threads：❌ 查不了權杖：${safeErrorText(message(err))}`);
    }
  }

  const ig: VerifyTokensResult['ig'] = { ok: false, set: input.igSet };
  if (!input.igSet) {
    ig.ok = true;
    lines.push('- Instagram：沒有 INSTAGRAM_ACCESS_TOKEN（不同步 IG）');
  } else if (!input.ig) {
    lines.push(`- Instagram：❌ ${input.igError ? safeErrorText(input.igError) : '查不到 IG 帳號'}`);
  } else {
    try {
      const problem = await input.ig.publishingProblem();
      if (problem) {
        lines.push(`- Instagram：❌ ${safeErrorText(problem)}`);
      } else {
        ig.ok = true;
        lines.push('- Instagram：✅ 權杖有效、查得到帳號與發文額度（IG 的 API 不回報到期日）');
      }
    } catch (err) {
      lines.push(`- Instagram：❌ 查不了權杖：${safeErrorText(message(err))}`);
    }
  }
  const ok = threads.ok && ig.ok;
  lines.push(ok ? '- 結果：通過' : '- 結果：沒通過');
  const secrets = (input.secrets ?? []).filter((t) => t.length > 0);
  const safe = lines.map((line) => secrets.reduce((text, token) => redact(text, token), redact(line, '')));
  return { ok, lines: safe, threads, ig };
}
