/**
 * 自動發現的文字與連結（純函式，packages/server/src/__tests__/WebDiscovery.test.ts 測）：一句話的白話描述、差距與信賴
 * 區間的寫法、跟哪些分析分頁有關、可以套用的篩選子句或組成比較的分組。
 */
import {
  findingPages, strategyLine, type Clause, type DiscoveryFinding, type DiscoveryLink, type DecisiveRankScope, type DiscoveryPage, type StrengthGrouping,
} from '@avalon/shared/stats';
import { tx, txLocale } from '../../../i18n/tx';
import { statText } from '../strength/statText';

export const PAGE_LABELS: Record<DiscoveryPage, string> = {
  get overview() { return tx('總覽'); },
  get teams() { return tx('派隊'); },
  get votes() { return tx('投票'); },
  get missions() { return tx('任務'); },
  get lake() { return tx('湖中女神'); },
  get assassination() { return tx('刺殺'); },
  get position() { return tx('位置'); },
  get roles() { return tx('角色與默契'); },
  get strength() { return tx('陣容強度'); },
};

export function formatValue(v: number, kind: 'rate' | 'avg'): string {
  if (kind === 'avg') return v.toFixed(2);
  return `${v < 10 ? v.toFixed(1) : v.toFixed(0)}%`;
}

/** 差距：比率是百分點（pp），平均是同單位。 */
export function formatDiff(d: number, kind: 'rate' | 'avg'): string {
  const sign = d > 0 ? '+' : d < 0 ? '−' : '±';
  return kind === 'rate' ? tx`${`${sign}${Math.abs(d).toFixed(0)}`} 個百分點` : `${sign}${Math.abs(d).toFixed(2)}`;
}

/**
 * 差距的白話寫法（站長 2026-11-25：數據要一目瞭然，不寫 pp）：前一組比後一組「多 9 個百分點」「少 0.25」；
 * 四捨五入後是 0 就寫「一樣」。統計細節（信賴區間、q）另外收在卡片的「統計細節」裡。
 */
export function formatDiffPlain(d: number, kind: 'rate' | 'avg'): string {
  const abs = kind === 'rate' ? Math.abs(d).toFixed(0) : Math.abs(d).toFixed(2);
  if (Number(abs) === 0) return tx('一樣');
  if (kind === 'rate') return d > 0 ? tx`多 ${abs} 個百分點` : tx`少 ${abs} 個百分點`;
  return d > 0 ? tx`多 ${abs}` : tx`少 ${abs}`;
}

export function formatCi(f: Pick<DiscoveryFinding, 'lo' | 'hi' | 'metric'>): string {
  const k = f.metric.kind;
  const one = (v: number): string => (k === 'rate' ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(0)}` : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`);
  return k === 'rate' ? tx`95% CI ${one(f.lo)}～${one(f.hi)} 個百分點` : `95% CI ${one(f.lo)}${txLocale() === 'en' ? ' to ' : '～'}${one(f.hi)}`;
}

/** 「梅林 PR 前 1/3（≥ 62）時，刺中率 38%；後 1/3（< 24）時 47%」。 */
export function findingSentence(f: DiscoveryFinding): string {
  const k = f.metric.kind;
  const [dim, a, b, metric] = [f.dimension.label, f.a.label, f.b.label, f.metric.label].map(statText);
  const [va, vb] = [formatValue(f.a.value, k), formatValue(f.b.value, k)];
  if (f.dimension.kind !== 'category') return tx`${dim} ${a}時，${metric} ${va}；${b}時 ${vb}`;
  // 兩組直接比（強者 vs 新手、高端 vs 歡樂）時寫出另一組的名字
  if (f.dimension.pair) return tx`${dim}是「${a}」時，${metric} ${va}；「${b}」時 ${vb}`;
  return tx`${dim}是「${a}」時，${metric} ${va}；其他情況時 ${vb}`;
}

/** 補充說明：跟 S 高度相關、只拿 S 差不多的桌子互比的差；事件單位：同一個角色裡比的差。 */
export function findingNotes(f: DiscoveryFinding): string[] {
  const notes: string[] = [];
  if (typeof f.corrWithS === 'number' && Math.abs(f.corrWithS) >= 0.6) notes.push(tx`這一項跟整桌的強度（S）很有關（相關係數 ${f.corrWithS.toFixed(2)}）`);
  if (typeof f.withinS === 'number') notes.push(tx`只拿 S 差不多的桌子互比：前者平均${formatDiffPlain(f.withinS, f.metric.kind)}`);
  if (typeof f.withinRole === 'number') notes.push(tx`只拿同一個角色互比：前者平均${formatDiffPlain(f.withinRole, f.metric.kind)}`);
  return notes;
}

/** 事件單位的樣本：幾局、幾位有寫名字的玩家（檢定已算進同一局、同一位玩家的相關）。 */
export function findingClusters(f: DiscoveryFinding): string | null {
  if (!f.clustered) return null;
  const side = (g: DiscoveryFinding['a']): string => tx`${statText(g.label)} ${g.games ?? 0} 局 ${g.players ?? 0} 人`;
  return tx`${side(f.a)}、${side(f.b)}（同一局、同一人的相關已算進檢定）`;
}

/** 可能的策略那一行（沒有或不給 = null）。 */
export function findingStrategy(f: DiscoveryFinding): string | null {
  const line = f.strategy ? strategyLine(f.strategy) : null;
  return line && statText(line);
}

/** 數字所在的分頁：哪一頁、按鈕的字、那一頁要切的範圍（兩紅之後／第 3～5 局）。 */
export interface FindingLink {
  kind: DiscoveryLink;
  label: string;
  scope?: DecisiveRankScope;
  /** 那一頁沒有這個維度的拆法（例：關鍵外白／內黑沒有依第幾局拆）：只能看整體的數字。 */
  contextOnly?: boolean;
}

/**
 * 目的地有拆的維度：兩紅派隊分組有隊長分組（表）、桌的分組（九宮格）、角色、第幾局、第幾次提議；關鍵外白／內黑的分組
 * 只有做事的人的分組與桌的分組（九宮格）。其他維度（座位、局勢、紅方已兩勝…）的按鈕寫「看整體數字」。
 */
const LINK_DIMS: Record<DiscoveryLink, ReadonlySet<string>> = {
  twoRedCohort: new Set(['playerTier', 'tableTier', 'role', 'round', 'slot']),
  decisiveBoard: new Set(['playerTier', 'tableTier']),
  decisiveBoardAll: new Set(['playerTier', 'tableTier']),
};

export function findingLink(f: DiscoveryFinding): FindingLink | null {
  const kind = f.metric.link;
  if (!kind) return null;
  const contextOnly = !LINK_DIMS[kind].has(f.dimension.id);
  const verb = contextOnly ? tx('看整體數字') : tx('看數字');
  const extra = contextOnly ? { contextOnly } : {};
  if (kind === 'twoRedCohort') return { kind, label: tx`${verb}：派隊與投票 › 兩紅之後的派隊`, ...extra };
  const scope: DecisiveRankScope = f.dimension.id === 'twoRedState' && f.a.label === '紅方已兩勝' ? 'twoRed' : 'r35';
  const which = kind === 'decisiveBoard' ? tx('決定性票') : tx('全部投票');
  return { kind, scope, label: tx`${verb}：派隊與投票 › 決定性票／關鍵外白內黑（${which}、${scope === 'twoRed' ? tx('兩紅之後') : tx('第 3～5 局')}）`, ...extra };
}

/** 可以直接套用的篩選子句（分類、年份、梅林座位）；沒有 = null。 */
export function findingClause(f: DiscoveryFinding): Clause | null {
  if (f.unit !== 'game' || f.dimension.kind !== 'category') return null;
  const v = f.a.label;
  if (f.dimension.id === 'category' && /* 不翻：篩選條件的值 */ ['線瓦', '面瓦', '娛樂'].includes(v)) return { kind: 'category', in: [v as '線瓦'] };
  if (f.dimension.id === 'year' && /^\d{4}$/.test(v)) return { kind: 'date', from: `${v}-01-01`, to: `${v}-12-31` };
  // 座位標籤是「N 家」（0 家 = 第十個座位，篩選子句的座位號是 10）
  const seat = /^(\d) 家$/.exec(v);
  if (f.dimension.id === 'merlinSeat' && seat) return { kind: 'roleSeat', role: /* 不翻：篩選條件的值 */ '梅林', seats: [(seat[1] === '0' ? 10 : Number(seat[1])) as 1] };
  return null;
}

/** 可以在組成比較打開的分組（陣容維度的三分位）。 */
export function findingGrouping(f: DiscoveryFinding): StrengthGrouping | null {
  return f.grouping ?? null;
}

export interface DiscoveryQuery {
  text: string;
  page: DiscoveryPage | 'all';
  unit: DiscoveryFinding['unit'] | 'all';
  structural: boolean;
  sort: 'effect' | 'q' | 'diff';
}

export const EMPTY_DISCOVERY_QUERY: DiscoveryQuery = { text: '', page: 'all', unit: 'all', structural: false, sort: 'effect' };

/** 拿來搜尋的字：資料裡的中文，看其他語言時再加上畫面上的寫法。 */
function searchText(f: DiscoveryFinding): string {
  const words = [f.dimension.label, f.a.label, f.b.label, f.metric.label, f.metric.help, f.strategy?.text ?? ''];
  return (txLocale() === 'zh-TW' ? words : [...words, ...words.map(statText)]).join(' ').toLowerCase();
}

/** 清單的篩選與排序：關鍵字比對維度、組、指標的名字。 */
export function queryFindings(findings: readonly DiscoveryFinding[], q: DiscoveryQuery): DiscoveryFinding[] {
  const text = q.text.trim().toLowerCase();
  const out = findings.filter((f) => (q.structural || !f.dimension.structural)
    && (q.page === 'all' || findingPages(f).includes(q.page))
    && (q.unit === 'all' || f.unit === q.unit)
    && (!text || searchText(f).includes(text)));
  const key = (f: DiscoveryFinding): number => (q.sort === 'q' ? f.q : q.sort === 'diff' ? -Math.abs(f.diff) : -Math.abs(f.effect));
  return out.sort((x, y) => key(x) - key(y));
}

/** 某分頁的前幾項（不含結構性維度）。 */
export function topForPage(findings: readonly DiscoveryFinding[], page: DiscoveryPage, n = 3): DiscoveryFinding[] {
  return queryFindings(findings, { ...EMPTY_DISCOVERY_QUERY, page }).slice(0, n);
}
