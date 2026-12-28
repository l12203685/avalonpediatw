/**
 * AI騎士「像不像」（站長 2026-11-30：「這些AI騎士 在真實對戰局面上 碰到同樣情境 都能做出該玩家的同樣行動」）。
 *
 * arena/fidelity.json 由 .github/workflows/knight-fidelity-daily.yml 每天產生：每位玩家真實牌局的每一個決策點重播一次，
 * 比「玩家做了什麼」和「他的 AI騎士 會做什麼」。commit 在 main 的 arena/（不會觸發部署），網站直接讀 GitHub 上的那一份。
 * 格式見 packages/server/scripts/knights/fidelityFit.ts（`--mode daily --summary`）。
 *
 * 欄：V3 = 沒看過那一局的模型（主數字）；V3in = 看過答案的（只當參考）；D = AI騎士_百科（基準）；NEW = 擬合之後才進來的新局。
 *
 * schema 2（2026-12-01，站長：「派隊組合 可以從第三局後再開始評估 前兩局只要評估 1-5 & 2-5 就好」）：有 `teamScope` 的檔，
 * 派隊（team.*）與「全部」只算第 3 局起的每一次派隊，加上第 1、2 局的第 5 次。欄位名稱不變；走勢只接同一種算法的日子。
 */

import { tx } from '../i18n/tx';

/**
 * 網站上的一行說明：派隊那句只有有 `teamScope` 的檔才寫。
 * 刺殺本來就只有三藍的局才有（站長 2026-12-01：「刺殺對象也可以只評估三藍局」）；新舊檔都成立。
 */
export function fidelityScopeNote(teamScope: string | undefined): string {
  return teamScope ? tx('派隊只算第 3 局起，前兩局只算第 5 次派隊；刺殺只算三藍局。') : tx('刺殺只算三藍局。');
}

export const FIDELITY_URL = 'https://raw.githubusercontent.com/l12203685/avalonpediatw/main/arena/fidelity.json';

export interface FidRate { n: number; v: number | null; lo?: number | null; hi?: number | null }
export interface FidF1 { f1: number | null; precision: number | null; recall: number | null; humanAbn: number; lo?: number | null; hi?: number | null }
export interface FidConfusion { humanOnly: number; knightOnly: number; both: number; neither: number }

export interface FidKnight {
  knight: string;
  games: number;
  rates: Record<string, Record<string, FidRate> | undefined>;
  f1: Record<string, Record<string, FidF1> | undefined>;
  confusion: Record<string, Record<string, FidConfusion> | undefined>;
  where: Record<string, Record<string, { human: number; knight: number; both: number }> | undefined>;
  overrides: Record<string, { spots: number; overridden: number }>;
  misses: Array<{ type: string; n: number }>;
}

export interface FidHistoryDay { date: string; teamScope?: string; knights: Record<string, Record<string, number | null>> }

export interface FidelityFile {
  generatedAt: string;
  method: string;
  /** 派隊的評估範圍（schema 2 起才有；沒有 = 舊的算法，每一次派隊都算）。 */
  teamScope?: string;
  cols: string[];
  knights: FidKnight[];
  history?: FidHistoryDay[];
}

export function parseFidelity(raw: unknown): FidelityFile | null {
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as Partial<FidelityFile>;
  if (!Array.isArray(f.knights) || !Array.isArray(f.cols) || typeof f.generatedAt !== 'string') return null;
  const knights = f.knights.filter((k): k is FidKnight => !!k && typeof k === 'object' && typeof (k as FidKnight).knight === 'string'
    && !!(k as FidKnight).rates && typeof (k as FidKnight).rates === 'object' && !Array.isArray((k as FidKnight).rates))
    .map((k) => ({ ...k, f1: k.f1 ?? {}, confusion: k.confusion ?? {}, where: k.where ?? {}, overrides: k.overrides ?? {}, misses: Array.isArray(k.misses) ? k.misses : [] }));
  return {
    generatedAt: f.generatedAt, method: typeof f.method === 'string' ? f.method : '', cols: f.cols, knights, history: Array.isArray(f.history) ? f.history : [],
    ...(typeof f.teamScope === 'string' && f.teamScope ? { teamScope: f.teamScope } : {}),
  };
}

export async function fetchFidelity(signal?: AbortSignal): Promise<FidelityFile | null> {
  const res = await fetch(FIDELITY_URL, { signal, cache: 'no-cache' });
  if (!res.ok) return null;
  return parseFidelity(await res.json());
}

/** 一個動作的數字（沒有 → null）。 */
export function rateOf(k: FidKnight, key: string, col = 'V3'): FidRate | null {
  return k.rates[key]?.[col] ?? null;
}

export function fmtFidPct(v: number | null | undefined): string {
  return v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`;
}

/** 離 90% 還差幾個百分點（已到 → 0）。 */
export function gapTo90(v: number | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  return Math.max(0, Math.round((0.9 - v) * 100));
}

/** 樣本少（決策點太少，數字會晃）：全部 < 1500 或派隊 < 80（只算第 3 局起與前兩局第 5 次的檔：< 40，派隊點大約少一半）。 */
export function smallSample(k: FidKnight, teamScope?: string): boolean {
  return (rateOf(k, 'overall')?.n ?? 0) < 1500 || (rateOf(k, 'team.top1')?.n ?? 0) < (teamScope ? 40 : 80);
}

/** 依「全部」的像不像排（主數字 V3），同分照名字。 */
export function sortKnights(ks: readonly FidKnight[]): FidKnight[] {
  return [...ks].sort((a, b) => (rateOf(b, 'overall')?.v ?? -1) - (rateOf(a, 'overall')?.v ?? -1) || a.knight.localeCompare(b.knight));
}

/** 這隻騎士最近幾天「全部」的走勢（主數字）。只接和現在同一種派隊算法（`teamScope`）的日子。 */
export function trendOf(history: readonly FidHistoryDay[] | undefined, knight: string, key = 'overall', days = 30, teamScope?: string): Array<number | null> {
  const n = Math.floor(days);
  if (!(n > 0)) return []; // slice(-0) 會拿全部：0 天（不到 1 天、壞的天數）直接回空的
  return (history ?? []).filter((d) => (d.teamScope ?? undefined) === teamScope).slice(-n).map((d) => d.knights[knight]?.[key] ?? null);
}
