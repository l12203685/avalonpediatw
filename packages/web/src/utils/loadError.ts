/**
 * 讀取失敗、送出失敗時給訪客看的文字。
 *
 * 規則：畫面上不印原始的例外字串（「Failed to fetch」「API 502: /overview」…），只印
 *   1. 伺服器或前端特意寫給人看的句子（「這一步已經回報過了」；前端用 tx 寫的，英文介面就是那句英文），或
 *   2. i18n `load.*` 的共用說法（中文、英文各一份）。
 * 畫面用 components/LoadState.tsx 的 LoadError（文字＋「重試」）與 LoadingHint（讀太久時補一句伺服器在喚醒）。
 */
import i18n from 'i18next';
import { isTxText } from '../i18n/tx';

const HAS_CHINESE = /[\u3400-\u9fff]/;
/** 「無法連線伺服器：xhr poll error」這類：中文後面接著英文例外，只留中文。 */
const RAW_TAIL = /[：:]\s*[^\u3400-\u9fff]*\b(?:error|failed|fail|timeout|timed out|exception|refused|unexpected|network|aborted)\b[^\u3400-\u9fff]*$/i;
/** 「讀不到問題牌譜（502）」的狀態碼。 */
const STATUS_TAIL = /\s*[（(]\d{3}[）)]\s*$/;

/** 例外裡寫給人看的句子；沒有（英文例外、空字串、狀態碼）就回 null。 */
export function humanText(err: unknown): string | null {
  const raw = typeof err === 'string' ? err : err instanceof Error ? err.message : '';
  const own = isTxText(raw);
  if (!own && !HAS_CHINESE.test(raw)) return null;
  const text = (own ? raw : raw.replace(RAW_TAIL, '')).replace(STATUS_TAIL, '').trim();
  return text || null;
}

/** HTTP 狀態碼：帶 status 的錯誤直接讀；`API 401: /path` 這種從文字讀。沒有 = 0。 */
export function errorStatus(err: unknown): number {
  const status = (err as { status?: unknown } | null | undefined)?.status;
  if (typeof status === 'number') return status;
  const m = err instanceof Error ? /^API (\d{3})\b/.exec(err.message) : null;
  return m ? Number(m[1]) : 0;
}

/** 讀取失敗要用哪一句（i18n key）。 */
export function loadErrorKey(err: unknown): 'load.notReady' | 'load.unavailable' | 'load.busy' | 'load.login' | 'load.failed' {
  if (err instanceof Error && /not yet generated/i.test(err.message)) return 'load.notReady';
  if (err instanceof Error && /not configured/i.test(err.message)) return 'load.unavailable'; // 正式站沒開的功能（好友、對局重播）
  const status = errorStatus(err);
  if (status === 429) return 'load.busy';
  if (status === 401) return 'load.login';
  return 'load.failed';
}

/** 原始例外只留在主控台，方便查問題。 */
function logRaw(err: unknown): void {
  if (humanText(err) === null) console.warn('[load]', err);
}

/** 讀取失敗的一句話（給 LoadError 的 message）。 */
export function loadErrorText(err: unknown): string {
  logRaw(err);
  return humanText(err) ?? i18n.t(loadErrorKey(err), { ns: 'common' });
}

/** 送出、儲存這類動作失敗的一句話；`fallback` = 那個按鈕自己的說法。 */
export function actionErrorText(err: unknown, fallback?: string): string {
  logRaw(err);
  return humanText(err) ?? fallback ?? i18n.t('load.actionFailed', { ns: 'common' });
}
