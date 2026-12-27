import type { Role } from '@avalon/shared';
import { tx } from '../i18n/tx';
import { seatText } from './seatDisplay';
import { wikiHash } from './wikiHash';

/** 對局階段（1-to-1 對齊 packages/server/src/ai/reviewDiagnostics.ts）。 */
export type ReviewPhase = 'team_select' | 'team_vote' | 'quest_card' | 'lake' | 'assassination';

/** 復盤診斷嚴重度等級（1-to-1 對齊後端 reviewDiagnostics.ts）。 */
export type DiagnosticSeverity = 'blunder' | 'mistake' | 'inaccuracy';

/** 關鍵失誤分類標籤（1-to-1 對齊後端 reviewDiagnostics.ts）。 */
export type ReviewMistakeTag =
  | 'iron_logic_breach'
  | 'red_match_point_no_fail'
  | 'lake_mischeck_or_expose'
  | 'r1_5_merlin_leak'
  | 'unjustified_copy_propose'
  | 'blue_must_pass_no_approve'
  | 'reckless_outer_white'
  | 'percival_misread'
  | 'assassination_miss'
  | 'general_blunder';

/** 嚴重度篩選鍵值。 */
export type DiagnosticFilter = 'all' | DiagnosticSeverity;

/** 模擬瓦複製指令目標平台。 */
export type DiagnosticPlatform = 'line' | 'discord';

/** 關聯的阿瓦隆百科條目參照（1-to-1 對齊後端 DiagnosticWikiRef）。 */
export interface DiagnosticWikiRef {
  id: string;
  title: string;
  hash: `#wiki=${string}`;
}

/** 後端產出的模擬瓦一鍵重練指令（1-to-1 對齊後端 SimulationDrillCommand）。 */
export interface SimulationDrillCommand {
  /** LINE 聊天室直接貼上的模擬瓦指令。 */
  line: string;
  /** Discord 斜線指令格式（對齊 docs/SIMULATION_QUICK.md）。 */
  discord: string;
  /** 前端按鈕或卡片的中文重練提示。 */
  label: string;
  /** 若主指令指向原局號，額外提供通用同題型練習指令。 */
  genericLine?: string;
  genericDiscord?: string;
}

/** 單筆復盤診斷關鍵手（1-to-1 對齊後端 DiagnosedReviewMoment）。 */
export interface DiagnosedReviewMoment {
  rank: number;
  eventId?: string;
  round: number;
  attempt?: number;
  stageLabel: string;
  phase: ReviewPhase;
  seat: number;
  seatLabel: string;
  role?: Role;
  roleLabel?: string;
  mistakeTag: ReviewMistakeTag;
  mistakeLabel: string;
  severity: DiagnosticSeverity;
  severityLabel: string;
  /** 勝率變化（0–1 小數，負值代表勝率下滑，例如 -0.24 代表下滑 24.0%）。 */
  deltaWinRate: number;
  /** 勝率落差百分點（非負數，例如 24 代表下滑 24.0%）。 */
  winRateDropPct: number;
  diagnosis: string;
  actionableTip: string;
  wiki: DiagnosticWikiRef;
  relatedWikis: readonly DiagnosticWikiRef[];
  drill: SimulationDrillCommand;
}

/** 復盤診斷總表輸出（1-to-1 對齊後端 ReviewDiagnosticsResult）。 */
export interface ReviewDiagnosticsResult {
  moments: readonly DiagnosedReviewMoment[];
  summary: string;
  counts: {
    blunder: number;
    mistake: number;
    inaccuracy: number;
  };
  evaluatedCount: number;
}

/** 暗色高對比嚴重度視覺與文案規格（WCAG AA 以上對比度）。 */
export interface SeverityMeta {
  key: DiagnosticSeverity;
  readonly label: string;
  readonly shortLabel: string;
  symbol: string;
  badgeClass: string;
  borderClass: string;
  deltaClass: string;
  readonly description: string;
}

export const SEVERITY_ORDER: readonly DiagnosticSeverity[] = [
  'blunder',
  'mistake',
  'inaccuracy',
] as const;

const SEVERITY_RANK: Record<DiagnosticSeverity, number> = {
  blunder: 0,
  mistake: 1,
  inaccuracy: 2,
};

const SEVERITY_META_MAP: Record<DiagnosticSeverity, SeverityMeta> = {
  blunder: {
    key: 'blunder',
    get label() { return tx('嚴重失誤'); },
    get shortLabel() { return tx('嚴重失誤'); },
    symbol: '??',
    badgeClass: 'border-rose-500/80 bg-rose-950/90 text-rose-100',
    borderClass: 'border-rose-500/60',
    deltaClass: 'border-rose-500/70 bg-rose-950/80 text-rose-200',
    get description() { return tx('直接逆轉局勢或大幅拉低陣營勝率的關鍵判斷失誤。'); },
  },
  mistake: {
    key: 'mistake',
    get label() { return tx('明顯失誤'); },
    get shortLabel() { return tx('明顯失誤'); },
    symbol: '?',
    badgeClass: 'border-amber-500/80 bg-amber-950/90 text-amber-100',
    borderClass: 'border-amber-500/60',
    deltaClass: 'border-amber-500/70 bg-amber-950/80 text-amber-200',
    get description() { return tx('明顯偏離最佳路線、讓對手取得主動權的決策。'); },
  },
  inaccuracy: {
    key: 'inaccuracy',
    get label() { return tx('瑕疵'); },
    get shortLabel() { return tx('瑕疵'); },
    symbol: '?!',
    badgeClass: 'border-sky-500/80 bg-sky-950/90 text-sky-100',
    borderClass: 'border-sky-500/60',
    deltaClass: 'border-sky-500/70 bg-sky-950/80 text-sky-200',
    get description() { return tx('尚可接受但仍有更佳資訊效率或防刺選擇的細節。'); },
  },
};

export function getSeverityMeta(severity: DiagnosticSeverity): SeverityMeta {
  return SEVERITY_META_MAP[severity];
}

/** 依角色推導好壞陣營，供座位徽章著色使用。 */
export function roleToTeam(role?: Role): 'good' | 'evil' | null {
  if (!role) return null;
  if (role === 'merlin' || role === 'percival' || role === 'loyal') return 'good';
  return 'evil';
}

/** 座位號轉台灣牌桌口語稱呼：1家–9家、第 10 座一律顯示為 0家。 */
export function formatSeatLabel(seat: number): string {
  if (!Number.isFinite(seat)) return seatText(10);
  const normalized = Math.trunc(seat);
  if (normalized === 0 || normalized === 10) return seatText(10);
  return seatText(normalized);
}

/** 格式化後端 0–1 小數勝率變化（例如 -0.24 → "-24.0%"），避免 -0.0%。 */
export function formatDeltaWinRate(deltaWinRate: number): string {
  if (!Number.isFinite(deltaWinRate)) return '0.0%';
  const pct = deltaWinRate * 100;
  const rounded = Math.round(pct * 10) / 10;
  if (Object.is(rounded, -0) || rounded === 0) return '0.0%';
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(1)}%`;
}

/** 格式化非負勝率落差百分點（例如 24 → "-24.0%"，0 → "0.0%"）。 */
export function formatWinRateDropPct(winRateDropPct: number): string {
  if (!Number.isFinite(winRateDropPct) || winRateDropPct <= 0) return '0.0%';
  const rounded = Math.round(winRateDropPct * 10) / 10;
  if (rounded === 0) return '0.0%';
  return `-${rounded.toFixed(1)}%`;
}

/** 產生單筆診斷項目的穩定鍵值（優先使用 eventId）。 */
export function getMomentKey(moment: DiagnosedReviewMoment): string {
  const explicit = moment.eventId?.trim();
  if (explicit) return explicit;
  return `${moment.rank}-${moment.round}-${moment.attempt ?? 0}-${moment.phase}-${moment.seat}`;
}

/**
 * 依嚴重度優先排序（嚴重失誤 → 明顯失誤 → 瑕疵），同級依勝率落差幅度較重者在前，
 * 再依 rank、回合、attempt 與座位穩定排序；不更動原陣列。
 */
export function sortDiagnostics(
  moments: readonly DiagnosedReviewMoment[],
): DiagnosedReviewMoment[] {
  return [...moments].sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rankDiff !== 0) return rankDiff;

    const aDrop = Number.isFinite(a.winRateDropPct) ? a.winRateDropPct : 0;
    const bDrop = Number.isFinite(b.winRateDropPct) ? b.winRateDropPct : 0;
    if (Math.abs(bDrop - aDrop) > 1e-6) return bDrop - aDrop;

    const aDelta = Number.isFinite(a.deltaWinRate) ? a.deltaWinRate : 0;
    const bDelta = Number.isFinite(b.deltaWinRate) ? b.deltaWinRate : 0;
    if (Math.abs(aDelta - bDelta) > 1e-6) return aDelta - bDelta;

    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.round !== b.round) return a.round - b.round;

    const attemptDiff = (a.attempt ?? 0) - (b.attempt ?? 0);
    if (attemptDiff !== 0) return attemptDiff;

    return a.seat - b.seat;
  });
}

/** 依嚴重度篩選並回傳已排序的新陣列。 */
export function filterDiagnostics(
  moments: readonly DiagnosedReviewMoment[],
  filter: DiagnosticFilter,
): DiagnosedReviewMoment[] {
  const filtered = filter === 'all' ? moments : moments.filter((m) => m.severity === filter);
  return sortDiagnostics(filtered);
}

/** 統計各嚴重度筆數，供篩選徽章與總覽列使用。 */
export function countDiagnosticsBySeverity(
  moments: readonly DiagnosedReviewMoment[],
): Record<DiagnosticSeverity, number> {
  const counts: Record<DiagnosticSeverity, number> = {
    blunder: 0,
    mistake: 0,
    inaccuracy: 0,
  };
  for (const moment of moments) {
    counts[moment.severity] += 1;
  }
  return counts;
}

/** 取得百科連結的 hash（優先使用後端回傳的 hash，缺漏時回退為 wikiHash）。 */
export function resolveWikiHref(ref: Pick<DiagnosticWikiRef, 'id' | 'hash'>): string {
  const rawHash = ref.hash?.trim();
  if (rawHash && rawHash.startsWith('#wiki=')) {
    return rawHash;
  }
  const cleanId = ref.id.trim();
  return wikiHash(cleanId || null);
}

/** 合併主百科與相關百科並依 id 去重，主百科固定排第一。 */
export function collectMomentWikiRefs(
  moment: Pick<DiagnosedReviewMoment, 'wiki' | 'relatedWikis'>,
): DiagnosticWikiRef[] {
  const seen = new Set<string>();
  const result: DiagnosticWikiRef[] = [];
  for (const ref of [moment.wiki, ...moment.relatedWikis]) {
    const id = ref.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(ref);
  }
  return result;
}

/** 依目標平台直接選取後端產出的模擬瓦主指令（絕不前端自組語法）。 */
export function selectDrillCommand(
  drill: SimulationDrillCommand,
  platform: DiagnosticPlatform,
): string {
  return (platform === 'discord' ? drill.discord : drill.line).trim();
}

/** 依目標平台選取後端提供的通用同題型練習指令（若無則回傳 null）。 */
export function selectGenericDrillCommand(
  drill: SimulationDrillCommand,
  platform: DiagnosticPlatform,
): string | null {
  const raw = platform === 'discord' ? drill.genericDiscord : drill.genericLine;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}
