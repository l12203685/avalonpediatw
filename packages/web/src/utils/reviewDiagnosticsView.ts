import { seatText } from './seatDisplay';
import { wikiHash } from './wikiHash';

/** 復盤診斷嚴重度等級（對應主線 2 reviewDiagnostics.ts 輸出結構）。 */
export type DiagnosticSeverity = 'blunder' | 'mistake' | 'inaccuracy';

/** 嚴重度篩選鍵值。 */
export type DiagnosticFilter = 'all' | DiagnosticSeverity;

/** 模擬瓦複製指令目標平台。 */
export type DiagnosticPlatform = 'line' | 'discord';

/** 關聯的阿瓦隆百科條目參照。 */
export interface DiagnosticWikiRef {
  id: string;
  title: string;
  section?: string;
}

/** 單筆復盤診斷失誤項目。 */
export interface ReviewDiagnosticItem {
  id: string;
  /** 任務回合（1–5）。 */
  round: number;
  /** 該回合第幾次提隊／投票輪次（1–5，可選）。 */
  voteTurn?: number;
  /** 1-based 座位號（1–10；10 依慣例顯示為 0家）。 */
  seat: number;
  /** 玩家角色中文名稱（如：梅林、派西維爾、忠臣、莫甘娜、刺客、莫德雷德、奧伯倫）。 */
  role?: string;
  /** 陣營（好人 good / 壞人 evil）。 */
  team?: 'good' | 'evil' | null;
  severity: DiagnosticSeverity;
  /** 勝率落差（百分點，例如 -14.2 代表 -14.2%）。 */
  winRateDelta: number;
  /** 關鍵失誤標題。 */
  title: string;
  /** 一句話診斷重點。 */
  summary: string;
  /** 展開後顯示的詳細說明或替代思路。 */
  detail?: string;
  /** 實際操作摘要（例如：提名 1、3、0家）。 */
  actualMove?: string;
  /** 建議操作摘要（例如：改提 1、3、6家）。 */
  recommendedMove?: string;
  /** 對應百科文章深連結（#wiki=wiki-NNN）。 */
  wikiRefs?: readonly DiagnosticWikiRef[];
  /** 後端若已組好專屬 /模擬 指令則優先沿用。 */
  drillCommand?: string;
  /** 殘局代碼或對局編號（組裝 /模擬 指令用）。 */
  drillSeed?: string;
}

/** 復盤診斷卡片摘要資料（對應主線 2 引擎總表輸出）。 */
export interface ReviewDiagnosticsSummary {
  gameId?: string;
  playerSeat?: number;
  playerRole?: string;
  accuracyScore?: number;
  items: readonly ReviewDiagnosticItem[];
}

/** 暗色高對比嚴重度視覺與文案規格（WCAG AA 以上對比度）。 */
export interface SeverityMeta {
  key: DiagnosticSeverity;
  label: string;
  shortLabel: string;
  symbol: string;
  badgeClass: string;
  borderClass: string;
  deltaClass: string;
  description: string;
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
    label: '重大失誤',
    shortLabel: '大失誤',
    symbol: '??',
    badgeClass: 'border-rose-500/80 bg-rose-950/90 text-rose-100',
    borderClass: 'border-rose-500/60',
    deltaClass: 'border-rose-500/70 bg-rose-950/80 text-rose-200',
    description: '直接逆轉局勢或大幅拉低陣營勝率的關鍵判斷失誤。',
  },
  mistake: {
    key: 'mistake',
    label: '失誤',
    shortLabel: '失誤',
    symbol: '?',
    badgeClass: 'border-amber-500/80 bg-amber-950/90 text-amber-100',
    borderClass: 'border-amber-500/60',
    deltaClass: 'border-amber-500/70 bg-amber-950/80 text-amber-200',
    description: '明顯偏離最佳路線、讓對手取得主動權的決策。',
  },
  inaccuracy: {
    key: 'inaccuracy',
    label: '微瑕疵',
    shortLabel: '瑕疵',
    symbol: '?!',
    badgeClass: 'border-sky-500/80 bg-sky-950/90 text-sky-100',
    borderClass: 'border-sky-500/60',
    deltaClass: 'border-sky-500/70 bg-sky-950/80 text-sky-200',
    description: '尚可接受但仍有更佳資訊效率或防刺選擇的細節。',
  },
};

export function getSeverityMeta(severity: DiagnosticSeverity): SeverityMeta {
  return SEVERITY_META_MAP[severity];
}

/** 座位號轉台灣牌桌口語稱呼：1家–9家、第 10 座一律顯示為 0家。 */
export function formatSeatLabel(seat: number): string {
  if (!Number.isFinite(seat)) return '0家';
  const normalized = Math.trunc(seat);
  if (normalized === 0 || normalized === 10) return '0家';
  return seatText(normalized);
}

/** 格式化勝率落差（單位：百分點），保留一位小數並避免 -0.0%。 */
export function formatWinRateDelta(deltaPct: number): string {
  if (!Number.isFinite(deltaPct)) return '0.0%';
  const rounded = Math.round(deltaPct * 10) / 10;
  if (Object.is(rounded, -0) || rounded === 0) return '0.0%';
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(1)}%`;
}

/**
 * 依嚴重度優先排序（重大失誤 → 失誤 → 微瑕疵），同級依勝率落差幅度較重者在前，
 * 再依回合、提隊輪次與項目編號穩定排序；不更動原陣列。
 */
export function sortDiagnostics(
  items: readonly ReviewDiagnosticItem[],
): ReviewDiagnosticItem[] {
  return [...items].sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rankDiff !== 0) return rankDiff;

    const aDelta = Number.isFinite(a.winRateDelta) ? a.winRateDelta : 0;
    const bDelta = Number.isFinite(b.winRateDelta) ? b.winRateDelta : 0;
    if (aDelta !== bDelta) return aDelta - bDelta;

    if (a.round !== b.round) return a.round - b.round;

    const turnDiff = (a.voteTurn ?? 0) - (b.voteTurn ?? 0);
    if (turnDiff !== 0) return turnDiff;

    return a.id.localeCompare(b.id);
  });
}

/** 依嚴重度篩選並回傳已排序的新陣列。 */
export function filterDiagnostics(
  items: readonly ReviewDiagnosticItem[],
  filter: DiagnosticFilter,
): ReviewDiagnosticItem[] {
  const filtered = filter === 'all' ? items : items.filter((item) => item.severity === filter);
  return sortDiagnostics(filtered);
}

/** 統計各嚴重度筆數，供篩選徽章與總覽列使用。 */
export function countDiagnosticsBySeverity(
  items: readonly ReviewDiagnosticItem[],
): Record<DiagnosticSeverity, number> {
  const counts: Record<DiagnosticSeverity, number> = {
    blunder: 0,
    mistake: 0,
    inaccuracy: 0,
  };
  for (const item of items) {
    counts[item.severity] += 1;
  }
  return counts;
}

/** 產生直連百科的 hash 連結（#wiki=wiki-NNN 或含章節錨點）。 */
export function buildWikiDeepLink(
  ref: Pick<DiagnosticWikiRef, 'id' | 'section'>,
): string {
  const cleanId = ref.id.trim();
  const cleanSection = ref.section?.trim() || undefined;
  return wikiHash(cleanId || null, cleanSection);
}

export interface PracticeDrillCommandOptions {
  platform?: DiagnosticPlatform;
  gameId?: string;
}

/**
 * 組裝 LINE／Discord 模擬瓦一鍵複製指令（/模擬 ...）。
 * 若項目本身已附帶 drillCommand，直接正規化空白後回傳。
 */
export function buildPracticeDrillCommand(
  item: ReviewDiagnosticItem,
  options: PracticeDrillCommandOptions = {},
): string {
  const custom = item.drillCommand?.trim();
  if (custom) return custom;

  const platform: DiagnosticPlatform = options.platform ?? 'line';
  const roundPart = item.voteTurn ? `R${item.round}-${item.voteTurn}` : `R${item.round}`;
  const seatLabel = formatSeatLabel(item.seat);
  const rolePart = item.role?.trim();
  const seed = (item.drillSeed ?? options.gameId)?.trim();
  const focus = (item.recommendedMove ?? item.title).trim().replace(/\s+/g, ' ');

  if (platform === 'discord') {
    const tokens = ['/模擬', `回合:${roundPart}`, `座位:${seatLabel}`];
    if (rolePart) tokens.push(`角色:${rolePart}`);
    if (seed) tokens.push(`局號:${seed}`);
    if (focus) tokens.push(`重練:${focus}`);
    return tokens.join(' ');
  }

  const tokens = ['/模擬', roundPart, seatLabel];
  if (rolePart) tokens.push(rolePart);
  if (seed) tokens.push(`局號:${seed}`);
  if (focus) tokens.push(`重練:${focus}`);
  return tokens.join(' ');
}
