import { txLocale } from '../i18n/tx';

/** 「12月28日」／"Dec 28"：近期對局列表用。 */
export function formatMonthDay(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

/** 含年份的日期；沒有時間戳顯示「—」。 */
export function formatFullDate(ts: number): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString(txLocale() === 'en' ? 'en' : 'zh-TW', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** 0–1 的比率顯示成一位小數的百分比；沒有數字顯示「—」。 */
export function fmtRatePct(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}
