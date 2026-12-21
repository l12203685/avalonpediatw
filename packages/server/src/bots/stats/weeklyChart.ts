/**
 * Weekly ranking chart (2026-11-10) — the Monday digest as ONE PNG instead of
 * a text block (owner: 「每週排行能不能做成圖像式結果 不要用文字」「做成一張圖表」).
 *
 * Pure: `buildWeeklyChartSvg()` turns the digest data (statsQueries.weeklyChartData,
 * the same boards the text digest prints, plus 位置理論 / 整體理論) into an SVG string;
 * `renderWeeklyChartPng()` rasterises it with @resvg/resvg-js (prebuilt binaries, no
 * system libraries). The same image answers /排行 (title 「排行榜」, statsQueries.leaderboardChart).
 *
 * Layout (owner's third pass, 2026-11-10): one 1080-px card for a phone screen —
 *   1. a dark dated header;
 *   2. 角色理論 / 位置理論 / 整體理論 Top 10 side by side, three columns, each its own
 *      colour: rank badge, name (cut with …), a short bar from 0 and the whole %;
 *   3. 進步榜 and 新人榜 side by side;
 *   4. 角色王 at the bottom: Top 3 per role (ties share a line, 「等 N 人」), cards
 *      tinted red (刺客 莫甘娜 莫德雷德 奧伯倫) or blue (梅林 派西維爾 忠臣);
 *   5. a footer with the stats page link.
 * Weekly upgrade (Edward 2026-12-21, numbers only on the public image): a 「本週戰況」 stat card right under
 * the header (this week's new games and the three outcomes; 「本週無新局（資料至 …）」 when there are none),
 * ▲▼ rank changes vs the previous week's snapshot on the theory columns (rows carry prevRank), a
 * 刺客刺中率 Top 10 + Elo 實力評分 Top 10 pair (the Elo column on its own whole-number Elo axis, never %),
 * and a 「模擬瓦」 stat card (this week's answers, numbers only) above the footer.
 * Each bar column draws a dashed baseline at the 全體 value of its metric (the whole sample
 * scored as one player, labelled 「全體 46%」) and, under its caption, the long-term values of
 * the three Elo-PR tiers (「高 50%・中 45%・低 41%」; cache rating.theoryBaselines, see
 * statsQueries.chartBaselines). Tick marks for the tiers were dropped: on a ~90-px bar from 0
 * they would sit 1–5 px apart.
 * Every percentage is a whole number (roundHalfUp); the order is the cache's.
 * Smallest text is 22 px at 1080 px wide.
 *
 * Font: the bundled Noto Sans TC Medium (SIL OFL 1.1, assets/fonts/), loaded
 * explicitly — system fonts are never used, so the output is the same on a
 * laptop and in Render's Alpine container. One weight only; headings get a
 * thin same-colour stroke instead of a second 7 MB bold file. Characters the
 * font lacks (Hangul, simplified-only hanzi, emoji) are skipped by the
 * rasteriser; every current player name is covered.
 *
 * Player names come from the cache and are escaped for XML here (never
 * trusted as markup); control characters are dropped.
 */

import fs from 'fs';
import path from 'path';

// ─── Data ────────────────────────────────────────────────────────────────

export interface WeeklyChartBarRow {
  rank: number;
  name: string;
  /** Bar length (theory boards / 新人榜: the rate in %, 進步榜: the difference in points); null → no bar, "—". */
  value: number | null;
  /** Printed after the bar, e.g. "55%" or "+10". */
  valueLabel: string;
  /** Muted text on the right, e.g. "41% → 53%" or "13 場"; optional. */
  detail?: string;
  /**
   * Last week's rank on the same board: a number → ▲n / ▼n / – against `rank`, null → 「新」 (not on it then),
   * absent → no mark (an older cache, or no snapshot yet).
   */
  prevRank?: number | null;
}

export interface WeeklyChartBarPanel {
  /** Column heading, e.g. "角色理論勝率 Top 10". */
  title: string;
  /** The board's qualifier (period, who qualifies), a small caption under the heading. */
  note: string | null;
  rows: WeeklyChartBarRow[];
  /** Shown instead of bars when `rows` is empty. */
  emptyNote?: string;
  /** 全體 value of the metric (%): the dashed baseline, labelled 「全體 N%」; absent → no line. */
  average?: number | null;
  /** Long-term values of the Elo-PR tiers (高 PR80+ / 中 PR20~80 / 低 PR20−), one line under the caption. */
  tiers?: { high: number | null; mid: number | null; low: number | null } | null;
  /** 'elo': the bars run on a whole-number Elo axis (eloAxis), not 0–100 %; default 'percent'. */
  scale?: 'percent' | 'elo';
}

/** One number of a stat card (本週戰況, 模擬瓦). */
export interface WeeklyChartStatTile {
  label: string;
  /** The big number, already formatted ("12", "54%", "—"). */
  value: string;
  /** Muted line under the label, e.g. "上週 7 局"; optional. */
  detail?: string;
  /** Number colour: the red / blue side, else the text colour. */
  tone?: 'red' | 'blue' | null;
}

/** A card of big numbers (本週戰況 / 模擬瓦). */
export interface WeeklyChartTilesPanel {
  title: string;
  /** Small caption after the title (the dates). */
  note: string | null;
  tiles: WeeklyChartStatTile[];
  /** Shown (large) instead of the tiles when `tiles` is empty, e.g. 「本週無新局（資料至 12/10）」. */
  emptyNote?: string;
}

/** One rank of a role: the holders sharing it (ties 各給) and their rate. */
export interface WeeklyChartRoleRank {
  rank: number;
  /** In the cache's order; the card shows what fits, then 「等 N 人」. */
  names: string[];
  valueLabel: string;
}

export interface WeeklyChartRoleKing {
  role: string;
  /** Card tint: red / blue side; null → neutral. */
  side: 'red' | 'blue' | null;
  /** Top 3 (ranks ≤ 3) from roleTitles.roleTop; an older cache: the #1 holders only. */
  ranks: WeeklyChartRoleRank[];
}

export interface WeeklyChartData {
  /** Header title; default 「每週排行」 (the /排行 command uses 「排行榜」). */
  title?: string;
  /** "11/9" — the +08 date of the post (/排行: the date the boards were computed for). */
  dateLabel: string;
  /** One muted line under the title, e.g. "資料至 2026-11-08｜總計 2228 場・221 位玩家". */
  subtitle: string | null;
  main: WeeklyChartBarPanel;
  /** 位置理論勝率 Top 10 (the cache's `position` board); null when absent. */
  position?: WeeklyChartBarPanel | null;
  /** 整體理論勝率 Top 10 (the cache's `overall` board, career); null when absent. */
  overall?: WeeklyChartBarPanel | null;
  improved: WeeklyChartBarPanel | null;
  roleKings: { title: string; note: string | null; entries: WeeklyChartRoleKing[] } | null;
  newcomers: WeeklyChartBarPanel | null;
  /** 本週戰況 (overview.weekly): under the header; absent / null → no card (older cache). */
  weekly?: WeeklyChartTilesPanel | null;
  /** 刺客刺中率 Top 10 (the cache's `assassin` board). */
  assassin?: WeeklyChartBarPanel | null;
  /** Elo 實力評分 Top 10 (rating.players on the site's default board rule); scale 'elo'. */
  elo?: WeeklyChartBarPanel | null;
  /** 模擬瓦 this week (bots/stats/weeklyActivity.ts, numbers only); the Monday digest only. */
  activity?: WeeklyChartTilesPanel | null;
  /** Footer lines (muted), e.g. the how-to-look-up line. */
  footerLines: string[];
  /** The stats page, printed last (accent colour). */
  url: string;
}

// ─── Numbers ─────────────────────────────────────────────────────────────
//
// Owner 2026-11-10: no decimal points anywhere on the image — the windows are 10 / 40 / 100 games,
// so the rates are whole percents anyway (角色理論 = 4/10 × k/40 + 1/10 × Σ j/10 = an integer / 100).
// Rounded half up for display only; the order stays the cache's (never re-sorted after rounding).
// The text replies keep statsReplies.pct (one decimal).

/** Half up (x.5 → x+1, −2.5 → −2), with a little slack for binary floats (62.49999999999999, i.e. 62.5, → 63). */
export function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5 + 1e-9);
}

/** 63.4 → "63%"; null / non-finite → "—". */
export function chartPct(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${roundHalfUp(value)}%`;
}

/** Whole-point delta: 12.4 → "+12", -2.6 → "-3", 0.3 → "0"; null / non-finite → "—". */
export function chartSigned(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const n = roundHalfUp(value);
  return n > 0 ? `+${n}` : String(n === 0 ? 0 : n);
}

/**
 * The rank change against last week: ▲n (up), ▼n (down), – (same), 新 (prevRank null: not on the board last
 * week), '' (prevRank absent: nothing to compare with). Shared with the text digest (statsReplies).
 */
export function rankMove(rank: number, prevRank: number | null | undefined): string {
  if (prevRank === undefined) return '';
  if (prevRank === null || !Number.isFinite(prevRank)) return '新';
  const d = prevRank - rank;
  return d > 0 ? `▲${d}` : d < 0 ? `▼${-d}` : '–';
}

// ─── Look ────────────────────────────────────────────────────────────────

export const WEEKLY_CHART_WIDTH = 1080;
export const WEEKLY_CHART_FONT_FAMILY = 'Noto Sans TC';
/** packages/server/assets/fonts — the same three levels up from src/bots/stats and dist/bots/stats. */
export const WEEKLY_CHART_FONT_FILE = path.resolve(__dirname, '..', '..', '..', 'assets', 'fonts', 'NotoSansTC-Medium.ttf');

const C = {
  page: '#eef0f4',
  header: '#16213a',
  headerText: '#ffffff',
  headerMuted: '#c3cad8',
  accent: '#ffc53d',
  card: '#ffffff',
  text: '#0b0b0b',
  muted: '#52514e',
  grid: '#d9dce3',
  baseline: '#6b6a66',
  main: '#2a78d6',
  position: '#eb6834',
  overall: '#6250d6',
  improved: '#0f8f62',
  newcomers: '#c2477a',
  link: '#1f5fae',
  assassin: '#b42318',
  elo: '#0e7490',
  up: '#0f8f62',
  down: '#b42318',
  tile: '#f3f5f9',
  medal: ['#d99a00', '#8c8f96', '#b0652b'],
  rankText: '#ffffff',
  redCard: '#fdeceb',
  redLabel: '#b42318',
  blueCard: '#e9f1fd',
  blueLabel: '#1f5fae',
  neutralCard: '#f3f5f9',
} as const;

const W = WEEKLY_CHART_WIDTH;
const PAGE_PAD = 24;
const CARD_X = PAGE_PAD;
const CARD_W = W - PAGE_PAD * 2;
const CARD_PAD = 20;
const INNER_X = CARD_X + CARD_PAD;
const INNER_R = CARD_X + CARD_W - CARD_PAD;
const INNER_W = INNER_R - INNER_X;
const COL_GAP = 18;
const SECTION_GAP = 18;

/** Font sizes (px at 1080 wide); nothing below 22. */
const FS = { title: 56, subtitle: 24, section: 32, colTitle: 27, caption: 22, name: 24, value: 24, detail: 22, badge: 22, footer: 22 };

// ─── Text helpers ────────────────────────────────────────────────────────

/** XML-escape text content / attribute values; drops characters XML 1.0 forbids. */
export function escapeXml(text: string): string {
  return String(text)
    // eslint-disable-next-line no-control-regex -- removing the control characters XML 1.0 forbids is the point
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Drop a leading emoji (🏆 / 🚀 …) — the bundled font has none; titles read the same without it. */
export function stripLeadingEmoji(text: string): string {
  return text.replace(/^(?:\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|\uFE0F|\u200D|\s)+/u, '').trim();
}

/** Approximate advance of one character in em (Noto Sans TC): CJK / full-width 1, Latin narrower. */
function charEm(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp >= 0x2e80) return 1;
  if (ch === ' ') return 0.25;
  if (/[0-9]/.test(ch)) return 0.56;
  if (/[A-Z]/.test(ch)) return 0.64;
  if (/[a-z]/.test(ch)) return 0.54;
  if (ch === '%') return 0.85;
  if (cp >= 0x2190 && cp <= 0x21ff) return 1; // arrows (→)
  if (cp >= 0x25a0 && cp <= 0x25ff) return 1; // geometric shapes (▲ ▼)
  if (cp < 0x80) return 0.36;
  return 0.62;
}

/** Estimated rendered width in px (deliberately a little generous so nothing overflows). */
export function textWidth(text: string, size: number): number {
  let em = 0;
  for (const ch of text) em += charEm(ch);
  return em * size;
}

/** `text` cut to fit `maxWidth` px, with "…" when cut. */
export function fitText(text: string, size: number, maxWidth: number): string {
  if (textWidth(text, size) <= maxWidth) return text;
  const chars = Array.from(text);
  const ellipsis = textWidth('…', size);
  let out = '';
  let w = 0;
  for (const ch of chars) {
    const cw = charEm(ch) * size;
    if (w + cw + ellipsis > maxWidth) break;
    out += ch;
    w += cw;
  }
  return `${out.trimEnd()}…`;
}

/** Break `text` into at most `maxLines` lines of `maxWidth` px (any character may break; CJK has no spaces). */
export function wrapText(text: string, size: number, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  let w = 0;
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const cw = charEm(ch) * size;
    if (w + cw > maxWidth && line) {
      if (lines.length === maxLines - 1) {
        lines.push(fitText(line + chars.slice(i).join(''), size, maxWidth));
        return lines;
      }
      lines.push(line);
      line = '';
      w = 0;
      if (ch === ' ') continue;
    }
    line += ch;
    w += cw;
  }
  if (line) lines.push(line);
  return lines;
}

interface TextOpts {
  size: number;
  fill: string;
  anchor?: 'start' | 'middle' | 'end';
  bold?: boolean;
}

function text(x: number, y: number, content: string, o: TextOpts): string {
  const anchor = o.anchor && o.anchor !== 'start' ? ` text-anchor="${o.anchor}"` : '';
  // One weight is bundled: "bold" is a thin outline in the same colour.
  const bold = o.bold ? ` stroke="${o.fill}" stroke-width="${(o.size / 32).toFixed(2)}" stroke-linejoin="round"` : '';
  return `<text x="${r(x)}" y="${r(y)}" font-size="${o.size}" fill="${o.fill}"${anchor}${bold}>${escapeXml(content)}</text>`;
}

function r(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

function rect(x: number, y: number, w: number, h: number, fill: string, rx = 0): string {
  return `<rect x="${r(x)}" y="${r(y)}" width="${r(Math.max(0, w))}" height="${r(Math.max(0, h))}" rx="${rx}" fill="${fill}"/>`;
}

interface Drawn {
  svg: string;
  height: number;
}

// ─── Sections ────────────────────────────────────────────────────────────

function card(y: number, height: number): string {
  return rect(CARD_X, y, CARD_W, height, C.card, 20);
}

function rankBadge(cx: number, cy: number, rank: number, medals: boolean): string {
  const medal = medals ? C.medal[rank - 1] : undefined;
  const label = rank > 99 ? '…' : String(rank);
  if (medal) {
    return (
      `<circle cx="${r(cx)}" cy="${r(cy)}" r="15" fill="${medal}"/>` +
      text(cx, cy + 8, label, { size: FS.badge, fill: C.rankText, anchor: 'middle', bold: true })
    );
  }
  return (
    `<circle cx="${r(cx)}" cy="${r(cy)}" r="14" fill="none" stroke="${C.grid}" stroke-width="2"/>` +
    text(cx, cy + 8, label, { size: FS.badge, fill: C.muted, anchor: 'middle' })
  );
}

/** A bar column's look: where things go inside its width, and its colour. */
interface ColumnSpec {
  color: string;
  rowH: number;
  nameW: number;
  /** Right-hand muted detail ("41% → 53%", "13 場"); 0 = none. */
  detailW: number;
  medals: boolean;
  /** Bars run from axisMin (default 0) to this value (shared by the columns of a section, so lengths compare). */
  axisMax: number;
  axisMin?: number;
  /** Room for the ▲▼ mark right of the value (0 = none); the same for every column of a section. */
  markW?: number;
}

/** Width kept for a rank mark (「▲10」 at FS.detail). */
const MARK_W = 44;

/** True when any row of the panel can show a rank mark. */
function hasMarks(panel: WeeklyChartBarPanel | null | undefined): boolean {
  return !!panel && panel.rows.some((row) => row.prevRank !== undefined);
}

const VALUE_W = 58;
const CAPTION_LINES = 3;

/** Heading (colour tick + title) and the wrapped caption; returns the svg and its height. */
function columnHead(x: number, y: number, w: number, panel: WeeklyChartBarPanel, color: string): Drawn {
  const svg: string[] = [rect(x, y, 40, 6, color, 3)];
  let cy = y + 6 + FS.colTitle + 6;
  svg.push(text(x, cy, fitText(panel.title, FS.colTitle, w), { size: FS.colTitle, fill: C.text, bold: true }));
  if (panel.note) {
    for (const line of wrapText(panel.note, FS.caption, w, CAPTION_LINES)) {
      cy += FS.caption * 1.36;
      svg.push(text(x, cy, line, { size: FS.caption, fill: C.muted }));
    }
  }
  return { svg: svg.join(''), height: cy - y };
}

/** 「高 50%・中 45%・低 41%」 — the Elo-PR tiers' long-term values (a tier without games is left out). */
export function tierLine(tiers: WeeklyChartBarPanel['tiers']): string | null {
  if (!tiers) return null;
  const parts = ([['高', tiers.high], ['中', tiers.mid], ['低', tiers.low]] as const)
    .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
    .map(([label, v]) => `${label} ${chartPct(v)}`);
  return parts.length > 0 ? parts.join('・') : null;
}

/** Under the theory columns when they show tiers. */
export const TIER_LEGEND = '虛線 = 全體；高／中／低 = 目前 Elo PR80+／PR20~80／PR20− 的玩家合成一人的長期值';

/** The rows of a bar column from `top` (already aligned with its neighbours); returns the svg and the bottom y. */
function columnRows(x: number, top: number, w: number, panel: WeeklyChartBarPanel, spec: ColumnSpec, withAvgLabel: boolean): Drawn {
  const svg: string[] = [];
  const right = x + w;
  const nameX = x + 38;
  const barX = nameX + spec.nameW + 8;
  const markW = spec.markW ?? 0;
  const valueRight = right - spec.detailW - markW;
  const barSpan = Math.max(24, valueRight - VALUE_W - 6 - barX);
  const lo = spec.axisMin ?? 0;
  const span = Math.max(1e-9, spec.axisMax - lo);
  const scale = (v: number): number => ((Math.max(lo, Math.min(v, spec.axisMax)) - lo) / span) * barSpan;
  const rowsTop = top + (withAvgLabel ? 30 : 0);

  if (panel.rows.length === 0) {
    let cy = rowsTop;
    for (const line of wrapText(panel.emptyNote ?? '（目前沒有排行資料）', FS.detail, w, 4)) {
      cy += FS.detail * 1.45;
      svg.push(text(x, cy, line, { size: FS.detail, fill: C.muted }));
    }
    return { svg: svg.join(''), height: cy + 8 - top };
  }

  const bottom = rowsTop + panel.rows.length * spec.rowH;
  svg.push(`<line x1="${r(barX)}" y1="${r(rowsTop)}" x2="${r(barX)}" y2="${r(bottom)}" stroke="${C.grid}" stroke-width="2"/>`);
  panel.rows.forEach((row, i) => {
    const mid = rowsTop + i * spec.rowH + spec.rowH / 2;
    svg.push(rankBadge(x + 16, mid, row.rank, spec.medals));
    svg.push(text(nameX, mid + FS.name * 0.36, fitText(row.name, FS.name, spec.nameW), { size: FS.name, fill: C.text }));
    const bw = typeof row.value === 'number' && Number.isFinite(row.value) ? scale(row.value) : 0;
    if (bw > 0) svg.push(rect(barX, mid - 11, Math.max(bw, 4), 22, spec.color, 4));
    svg.push(text(valueRight, mid + FS.value * 0.36, row.valueLabel, { size: FS.value, fill: C.text, anchor: 'end', bold: true }));
    if (row.detail && spec.detailW > 0) {
      svg.push(text(right, mid + FS.detail * 0.36, fitText(row.detail, FS.detail, spec.detailW - 10), { size: FS.detail, fill: C.muted, anchor: 'end' }));
    }
    const mark = markW > 0 ? rankMove(row.rank, row.prevRank) : '';
    if (mark) {
      const fill = mark.startsWith('▲') ? C.up : mark.startsWith('▼') ? C.down : mark === '新' ? C.newcomers : C.muted;
      svg.push(text(right - spec.detailW, mid + FS.detail * 0.36, mark, { size: FS.detail, fill, anchor: 'end' }));
    }
  });

  // 全體 value of the metric: a dashed line through the rows, labelled above them.
  const avg = panel.average;
  if (typeof avg === 'number' && Number.isFinite(avg) && avg > lo && avg <= spec.axisMax) {
    const lx = barX + scale(avg);
    svg.push(`<line x1="${r(lx)}" y1="${r(rowsTop - 4)}" x2="${r(lx)}" y2="${r(bottom)}" stroke="${C.baseline}" stroke-width="2" stroke-dasharray="5 5"/>`);
    if (withAvgLabel) {
      const label = `全體 ${chartPct(avg)}`;
      const lw = textWidth(label, FS.caption);
      const cx = Math.min(Math.max(lx, x + lw / 2), right - lw / 2);
      svg.push(text(cx, rowsTop - 8, label, { size: FS.caption, fill: C.baseline, anchor: 'middle' }));
    }
  }
  return { svg: svg.join(''), height: bottom + 6 - top };
}

/** Columns side by side in one card: headings aligned, rows aligned; `legend` = one muted line at the bottom. */
function columnsSection(y: number, cols: Array<{ panel: WeeklyChartBarPanel; spec: ColumnSpec }>, legend?: string | null): Drawn {
  const n = cols.length;
  const w = (INNER_W - COL_GAP * (n - 1)) / n;
  const top = y + CARD_PAD;
  const heads = cols.map((c, i) => columnHead(INNER_X + i * (w + COL_GAP), top, w, c.panel, c.spec.color));
  const headH = Math.max(...heads.map((h) => h.height));
  const withAvg = cols.some((c) => typeof c.panel.average === 'number' && c.panel.rows.length > 0);
  // The tiers' line sits at the same height in every column, under the tallest caption.
  const tiers = cols.map((c) => tierLine(c.panel.tiers));
  let below = top + headH;
  const tierSvg: string[] = [];
  if (tiers.some(Boolean)) {
    below += FS.caption * 1.55;
    tiers.forEach((line, i) => {
      if (line) tierSvg.push(text(INNER_X + i * (w + COL_GAP), below, fitText(line, FS.caption, w), { size: FS.caption, fill: C.baseline }));
    });
  }
  const rowsTop = below + 14;
  const bodies = cols.map((c, i) => columnRows(INNER_X + i * (w + COL_GAP), rowsTop, w, c.panel, c.spec, withAvg));
  let bottom = rowsTop + Math.max(...bodies.map((b) => b.height));
  let legendSvg = '';
  if (legend) {
    bottom += FS.caption * 1.3;
    legendSvg = text(INNER_X, bottom, fitText(legend, FS.caption, INNER_W), { size: FS.caption, fill: C.muted });
    bottom += 6;
  }
  const height = bottom + CARD_PAD - 6 - y;
  return { svg: card(y, height) + heads.map((h) => h.svg).join('') + tierSvg.join('') + bodies.map((b) => b.svg).join('') + legendSvg, height };
}

/** Bars from 0 to a round 10 above the largest value (at most 100). */
function percentAxis(...panels: Array<WeeklyChartBarPanel | null | undefined>): number {
  const values = panels.flatMap((p) => (p ? [...p.rows.map((row) => row.value), p.average ?? null] : []));
  const max = Math.max(0, ...values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)));
  return Math.min(100, Math.max(10, Math.ceil(max / 10) * 10));
}

/**
 * The Elo column's axis (Edward 2026-12-21: whole Elo numbers, never %): from a round 50 at least 40 below the
 * lowest value to a round 50 above the highest, so the Top 10's differences show. {min, max}.
 */
export function eloAxis(panel: WeeklyChartBarPanel | null | undefined): { min: number; max: number } {
  const values = (panel?.rows ?? []).map((row) => row.value).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (values.length === 0) return { min: 1000, max: 2000 };
  const min = Math.floor((Math.min(...values) - 40) / 50) * 50;
  const max = Math.max(min + 50, Math.ceil((Math.max(...values) + 10) / 50) * 50);
  return { min, max };
}

const TILE_GAP = 12;
const TILE_H = 120;
const TILES_PER_ROW_MAX = 4;

/** A card of big numbers: title + note on one line, then tiles (at most 4 a row; 5–8 tiles: two even rows). */
function tilesSection(y: number, panel: WeeklyChartTilesPanel, accent: string): Drawn {
  const svg: string[] = [];
  let cy = y + CARD_PAD + FS.section * 0.9;
  svg.push(rect(INNER_X, y + CARD_PAD, 40, 6, accent, 3));
  cy += 8;
  svg.push(text(INNER_X, cy, panel.title, { size: FS.section, fill: C.text, bold: true }));
  if (panel.note) {
    const noteX = INNER_X + textWidth(panel.title, FS.section) + 16;
    svg.push(text(noteX, cy, fitText(panel.note, FS.caption, INNER_R - noteX), { size: FS.caption, fill: C.muted }));
  }
  cy += 16;
  if (panel.tiles.length === 0) {
    const lines = wrapText(panel.emptyNote ?? '—', FS.colTitle, INNER_W, 2);
    for (const line of lines) {
      cy += FS.colTitle * 1.4;
      svg.push(text(INNER_X, cy, line, { size: FS.colTitle, fill: C.text, bold: true }));
    }
    const height = cy + CARD_PAD - y;
    return { svg: card(y, height) + svg.join(''), height };
  }
  const n = panel.tiles.length;
  const perRow = n <= TILES_PER_ROW_MAX ? n : Math.ceil(n / Math.ceil(n / TILES_PER_ROW_MAX));
  const rows = Math.ceil(n / perRow);
  const tw = (INNER_W - TILE_GAP * (perRow - 1)) / perRow;
  panel.tiles.forEach((tile, i) => {
    const tx = INNER_X + (i % perRow) * (tw + TILE_GAP);
    const ty = cy + Math.floor(i / perRow) * (TILE_H + TILE_GAP);
    const fill = tile.tone === 'red' ? C.redCard : tile.tone === 'blue' ? C.blueCard : C.tile;
    const ink = tile.tone === 'red' ? C.redLabel : tile.tone === 'blue' ? C.blueLabel : C.text;
    svg.push(rect(tx, ty, tw, TILE_H, fill, 14));
    svg.push(text(tx + tw / 2, ty + 50, fitText(tile.value, 40, tw - 16), { size: 40, fill: ink, anchor: 'middle', bold: true }));
    svg.push(text(tx + tw / 2, ty + 80, fitText(tile.label, FS.caption, tw - 16), { size: FS.caption, fill: C.muted, anchor: 'middle' }));
    if (tile.detail) svg.push(text(tx + tw / 2, ty + 108, fitText(tile.detail, FS.caption, tw - 16), { size: FS.caption, fill: C.baseline, anchor: 'middle' }));
  });
  const height = cy + rows * TILE_H + (rows - 1) * TILE_GAP + CARD_PAD - y;
  return { svg: card(y, height) + svg.join(''), height };
}

/** Holders shown on one rank line before 「等 N 人」, however wide the card. */
export const ROLE_KING_NAMES_MAX = 3;

/**
 * Tied holders in one line: as many whole names as fit (at most ROLE_KING_NAMES_MAX), then
 * 「等 N 人」 (N = all holders); a single name that does not fit is cut with "…" before the suffix.
 */
export function fitNames(names: readonly string[], size: number, maxWidth: number): string {
  if (names.length === 0) return '—';
  const suffix = (k: number): string => (k < names.length ? ` 等 ${names.length} 人` : '');
  for (let k = Math.min(names.length, ROLE_KING_NAMES_MAX); k >= 1; k -= 1) {
    const label = names.slice(0, k).join('／') + suffix(k);
    if (textWidth(label, size) <= maxWidth) return label;
  }
  const tail = suffix(1);
  return fitText(names[0], size, maxWidth - textWidth(tail, size)) + tail;
}

const ROLE_RANK_LINES = 3;
const ROLE_CARD_GAP = 12;
const ROLE_LINE_H = 38;
const ROLE_LABEL_W = 122;

/** One role card: the role (side colour) on the left, then up to three rank lines. */
function roleCard(x: number, y: number, w: number, h: number, e: WeeklyChartRoleKing): string {
  const fill = e.side === 'red' ? C.redCard : e.side === 'blue' ? C.blueCard : C.neutralCard;
  const label = e.side === 'red' ? C.redLabel : e.side === 'blue' ? C.blueLabel : C.muted;
  const svg: string[] = [rect(x, y, w, h, fill, 14)];
  const first = y + 12 + ROLE_LINE_H / 2;
  svg.push(text(x + 16, first + FS.name * 0.36, fitText(e.role || '—', FS.name, ROLE_LABEL_W - 20), { size: FS.name, fill: label, bold: true }));
  const badgeX = x + ROLE_LABEL_W + 16;
  const namesX = badgeX + 24;
  const valueRight = x + w - 16;
  e.ranks.slice(0, ROLE_RANK_LINES).forEach((rk, i) => {
    const mid = first + i * ROLE_LINE_H;
    svg.push(rankBadge(badgeX, mid, rk.rank, true));
    svg.push(text(valueRight, mid + FS.value * 0.36, rk.valueLabel, { size: FS.value, fill: C.text, anchor: 'end', bold: true }));
    svg.push(text(namesX, mid + FS.name * 0.36, fitNames(rk.names, FS.name, valueRight - VALUE_W - 10 - namesX), { size: FS.name, fill: C.text }));
  });
  return svg.join('');
}

/**
 * 角色王: section title, then two columns of role cards — the red side on the left (刺客 莫甘娜
 * 莫德雷德 奧伯倫), the blue side on the right (梅林 派西維爾 忠臣); any other role joins the shorter column.
 */
function roleKingsSection(y: number, panel: NonNullable<WeeklyChartData['roleKings']>): Drawn {
  const svg: string[] = [];
  let cy = y + CARD_PAD + FS.section * 0.9;
  svg.push(text(INNER_X, cy, panel.title, { size: FS.section, fill: C.text, bold: true }));
  if (panel.note) {
    const noteX = INNER_X + textWidth(panel.title, FS.section) + 16;
    svg.push(text(noteX, cy, fitText(panel.note, FS.caption, INNER_R - noteX), { size: FS.caption, fill: C.muted }));
  }
  cy += 18;
  const left = panel.entries.filter((e) => e.side === 'red');
  const right = panel.entries.filter((e) => e.side === 'blue');
  for (const e of panel.entries.filter((x) => x.side !== 'red' && x.side !== 'blue')) (left.length <= right.length ? left : right).push(e);
  const lines = Math.max(1, ...panel.entries.map((e) => Math.min(ROLE_RANK_LINES, e.ranks.length)));
  const cardH = 24 + lines * ROLE_LINE_H - 6;
  const cw = (INNER_W - COL_GAP) / 2;
  [left, right].forEach((col, c) => {
    col.forEach((e, i) => svg.push(roleCard(INNER_X + c * (cw + COL_GAP), cy + i * (cardH + ROLE_CARD_GAP), cw, cardH, e)));
  });
  const rows = Math.max(left.length, right.length);
  const height = cy + rows * cardH + Math.max(0, rows - 1) * ROLE_CARD_GAP + CARD_PAD - y;
  return { svg: card(y, height) + svg.join(''), height };
}

// ─── Whole chart ─────────────────────────────────────────────────────────

/** The digest as one SVG document (WEEKLY_CHART_WIDTH wide, height as needed). */
export function buildWeeklyChartSvg(data: WeeklyChartData): string {
  const parts: string[] = [];

  // Header band.
  const headerH = data.subtitle ? 140 : 108;
  parts.push(rect(0, 0, W, headerH, C.header));
  const titleY = 74;
  const title = data.title || '每週排行';
  parts.push(text(PAGE_PAD + 8, titleY, title, { size: FS.title, fill: C.headerText, bold: true }));
  parts.push(text(PAGE_PAD + 8 + textWidth(title, FS.title) + 22, titleY, data.dateLabel, { size: FS.title, fill: C.accent, bold: true }));
  if (data.subtitle) {
    parts.push(text(PAGE_PAD + 8, titleY + 44, fitText(data.subtitle, FS.subtitle, W - PAGE_PAD * 2 - 16), { size: FS.subtitle, fill: C.headerMuted }));
  }

  let y = headerH + SECTION_GAP;
  const add = (d: Drawn): void => {
    parts.push(d.svg);
    y += d.height + SECTION_GAP;
  };

  // 0. 本週戰況 (numbers only).
  if (data.weekly) add(tilesSection(y, data.weekly, C.main));

  // 1. The three theory boards side by side (one shared 0–axis so bar lengths compare; the same room for the
  //    ▲▼ marks in every column, so the bars stay comparable).
  const theoryAxis = percentAxis(data.main, data.position, data.overall);
  const theoryMarks = [data.main, data.position, data.overall].some(hasMarks);
  const theory = { rowH: 46, nameW: 124, detailW: 0, medals: true, axisMax: theoryAxis, markW: theoryMarks ? MARK_W : 0 };
  const theoryCols: Array<{ panel: WeeklyChartBarPanel; spec: ColumnSpec }> = [{ panel: data.main, spec: { ...theory, color: C.main } }];
  if (data.position && data.position.rows.length > 0) theoryCols.push({ panel: data.position, spec: { ...theory, color: C.position } });
  if (data.overall && data.overall.rows.length > 0) theoryCols.push({ panel: data.overall, spec: { ...theory, color: C.overall } });
  add(columnsSection(y, theoryCols, theoryCols.some((c) => tierLine(c.panel.tiers)) ? TIER_LEGEND : null));

  // 1b. 刺客刺中率 Top 10 and Elo 實力評分 Top 10 side by side (each on its own axis: % / whole Elo points).
  const ranked: Array<{ panel: WeeklyChartBarPanel; spec: ColumnSpec }> = [];
  const pairMarks = hasMarks(data.assassin) || hasMarks(data.elo) ? MARK_W : 0;
  if (data.assassin) {
    ranked.push({ panel: data.assassin, spec: { color: C.assassin, rowH: 46, nameW: 150, detailW: 84, medals: true, axisMax: percentAxis(data.assassin), markW: pairMarks } });
  }
  if (data.elo) {
    const axis = eloAxis(data.elo);
    ranked.push({ panel: data.elo, spec: { color: C.elo, rowH: 46, nameW: 150, detailW: 84, medals: true, axisMin: axis.min, axisMax: axis.max, markW: pairMarks } });
  }
  if (ranked.length > 0) add(columnsSection(y, ranked));

  // 2. 進步榜 and 新人榜 side by side.
  const pair: Array<{ panel: WeeklyChartBarPanel; spec: ColumnSpec }> = [];
  if (data.improved && data.improved.rows.length > 0) {
    const maxDelta = Math.max(1, ...data.improved.rows.map((row) => (typeof row.value === 'number' && Number.isFinite(row.value) ? row.value : 0)));
    pair.push({ panel: data.improved, spec: { color: C.improved, rowH: 48, nameW: 150, detailW: 150, medals: false, axisMax: maxDelta } });
  }
  if (data.newcomers && data.newcomers.rows.length > 0) {
    pair.push({ panel: data.newcomers, spec: { color: C.newcomers, rowH: 48, nameW: 150, detailW: 80, medals: false, axisMax: percentAxis(data.newcomers) } });
  }
  if (pair.length > 0) add(columnsSection(y, pair));

  // 3. 角色王.
  if (data.roleKings && data.roleKings.entries.length > 0) add(roleKingsSection(y, data.roleKings));

  // 4. 模擬瓦 this week (numbers only).
  if (data.activity) add(tilesSection(y, data.activity, C.improved));

  // Footer.
  y += 4;
  for (const line of data.footerLines) {
    y += FS.footer * 1.1;
    parts.push(text(W / 2, y, fitText(line, FS.footer, W - PAGE_PAD * 2), { size: FS.footer, fill: C.muted, anchor: 'middle' }));
    y += 8;
  }
  y += FS.footer * 1.3;
  parts.push(text(W / 2, y, fitText(data.url, FS.footer + 2, W - PAGE_PAD * 2), { size: FS.footer + 2, fill: C.link, anchor: 'middle', bold: true }));
  const height = Math.ceil(y + PAGE_PAD + 4);

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" font-family="${WEEKLY_CHART_FONT_FAMILY}">` +
    rect(0, 0, W, height, C.page) +
    parts.join('') +
    '</svg>'
  );
}

let fontChecked = false;

/**
 * Rasterise the chart to PNG with the bundled font only (loadSystemFonts off).
 * Throws when the font file or the native renderer is missing — the caller
 * falls back to the text digest.
 */
export function renderWeeklyChartPng(data: WeeklyChartData, opts: { fontFile?: string } = {}): Buffer {
  const fontFile = opts.fontFile ?? WEEKLY_CHART_FONT_FILE;
  if (!fontChecked || opts.fontFile) {
    if (!fs.existsSync(fontFile)) throw new Error(`weekly chart font missing: ${fontFile}`);
    if (!opts.fontFile) fontChecked = true;
  }
  // Required lazily: a missing native binary must only cost the picture, never the module graph.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Resvg } = require('@resvg/resvg-js') as typeof import('@resvg/resvg-js');
  const svg = buildWeeklyChartSvg(data);
  const resvg = new Resvg(svg, {
    font: { fontFiles: [fontFile], loadSystemFonts: false, defaultFontFamily: WEEKLY_CHART_FONT_FAMILY },
    background: C.page,
  });
  return resvg.render().asPng();
}
