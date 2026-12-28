/**
 * 練習局局後回顧：一步決策的理由怎麼顯示（站長 2026-12-09：玩家看不懂 AI 的理由）。
 *
 * 新紀錄有 `plain`（伺服器 `ai/explainPlain.ts`）：主文是白話三段——它知道什麼、它怎麼看、所以——
 * 原本的 reason／規則原文／私有資訊／分數收進「細節」。舊紀錄沒有 `plain`（或欄位壞掉）：照舊顯示 reason 與其他欄位。
 * 純函式，元件在 components/practice/PracticeEntryReason.tsx。
 */
import { punct } from '../i18n/tx';

export interface PracticePlainReason {
  know: string;
  read: string;
  choice: string;
}

/** 只用到的欄位（PracticeTraceEntry 的子集，舊紀錄也合）。 */
export interface ReasonFields {
  reason?: unknown;
  rule?: unknown;
  knowledge?: unknown;
  suspectsLabel?: unknown;
  suspects?: unknown;
  suspectsNote?: unknown;
  plain?: unknown;
}

export type ReasonDetailKey = 'reason' | 'rule' | 'knowledge' | 'suspects';

export interface ReasonDetail {
  key: ReasonDetailKey;
  /** 「規則」這類標籤；嫌疑分數用紀錄自己的標籤（紅方嫌疑、像梅林…）。 */
  label?: string;
  text: string;
}

export interface PracticeReasonView {
  /** 白話三段；舊紀錄 null。 */
  plain: PracticePlainReason | null;
  /** 主文（舊紀錄的 reason）；有白話時 null。 */
  main: string | null;
  /** 舊紀錄直接列出、新紀錄收在「細節」裡的行。 */
  details: ReasonDetail[];
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** 三段都是非空字串才算有白話（半套的當作沒有，照舊顯示）。 */
export function plainReasonOf(entry: ReasonFields): PracticePlainReason | null {
  const p = entry.plain;
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  const know = str(o.know);
  const read = str(o.read);
  const choice = str(o.choice);
  return know && read && choice ? { know, read, choice } : null;
}

/** 「2家 0.70、5家 0.55（同分者依座位順序）」；沒有可列的時候空字串。 */
export function suspectsText(entry: ReasonFields, seatText: (seat: number) => string): string {
  const list = Array.isArray(entry.suspects)
    ? (entry.suspects as unknown[]).filter((s): s is { seat: number; score: number } =>
      !!s && typeof s === 'object' && typeof (s as { seat?: unknown }).seat === 'number' && typeof (s as { score?: unknown }).score === 'number')
    : [];
  const note = str(entry.suspectsNote);
  if (list.length > 0) {
    const body = list.map((s) => `${seatText(s.seat)} ${s.score.toFixed(2)}`).join(punct('、'));
    return note ? `${body}${punct('（')}${note}${punct('）')}` : body;
  }
  return note;
}

export function practiceReasonView(entry: ReasonFields, seatText: (seat: number) => string): PracticeReasonView {
  const plain = plainReasonOf(entry);
  const details: ReasonDetail[] = [];
  const reason = str(entry.reason);
  if (plain && reason) details.push({ key: 'reason', text: reason });
  const rule = str(entry.rule);
  if (rule) details.push({ key: 'rule', text: rule });
  const knowledge = str(entry.knowledge);
  if (knowledge) details.push({ key: 'knowledge', text: knowledge });
  const sus = suspectsText(entry, seatText);
  if (sus) details.push({ key: 'suspects', label: str(entry.suspectsLabel), text: sus });
  return { plain, main: plain ? null : reason, details };
}
