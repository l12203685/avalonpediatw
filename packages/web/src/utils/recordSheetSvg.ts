/**
 * 牌譜圖 → SVG 文字（「牌譜轉圖」存成圖片用）。畫的東西和網頁上的牌譜圖（components/records/RecordSheet.tsx 的 Scoresheet）一樣：
 * 隊長｜座位（白 = 贊成、黑 = 反對、盾牌 = 上隊）｜結果｜文字紀錄，黃列任務、青列湖；票、隊長、文字都用 records.ts 同一組函式算。
 * 版面沿用機器人整局牌譜圖的尺寸（packages/server/src/bots/simulation/recordImage.ts：寬 1080、深色卡片）。
 * 純函式；轉成 PNG 在 utils/svgToPng.ts。
 */
import {
  RECORDS_SEATS,
  RESULT_TAGS,
  approveCount,
  gameLeaders,
  gameSeats,
  isForcedProposal,
  lakeClaimLabel,
  lakeLine,
  missionFails,
  missionIsRed,
  proposalLine,
  proposalVotes,
  recordLineParts,
  seatLabel,
  seatRole,
  type RecordDisplayPrefs,
  type RecordGame,
  type RecordTextPart,
  zhTx,
} from './records';

export const RECORD_SVG_WIDTH = 1080;
/** 標題列右邊留給標誌的位置（標誌另外畫在畫布上：Safari 不畫 SVG 裡面再包的圖）。 */
export const RECORD_SVG_LOGO = { x: RECORD_SVG_WIDTH - 126, y: 20, size: 86, radius: 16 } as const;
const HEADER_H = 126;
const PAD = 40;
const LEAD_W = 64;
const RES_W = 100;
const TEXT_W = 220;
const NAME_SIZE = 18;
const FONT = "'Noto Sans TC','PingFang TC','Microsoft JhengHei','Heiti TC',system-ui,sans-serif";

const C = {
  page: '#131316', ink: '#f4f4f5', soft: '#a1a1aa', faint: '#8b8b95', header: '#1f2a44', headerSoft: '#c9d4ea',
  red: '#f87171', blue: '#93c5fd', loyal: '#7dd3fc', lead: '#facc15', line: '#3f3f46',
} as const;

const PART_FILL: Record<RecordTextPart['kind'], string> = {
  team: C.ink, mark: '#34d399', missionRed: '#fca5a5', missionBlue: C.blue, lake: '#a5f3fc', claimGood: C.blue, claimEvil: '#fca5a5', plain: C.ink,
};

type Anchor = 'start' | 'middle';
interface Seg { t: string; fill?: string; bold?: boolean }

function escapeXml(s: string): string {
  // XML 1.0 不收的控制字元會讓整張圖畫不出來
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function segs(x: number, y: number, parts: readonly Seg[], size: number, anchor: Anchor = 'start'): string {
  const spans = parts.map((p) => `<tspan fill="${p.fill ?? C.ink}"${p.bold ? ' font-weight="700"' : ''}>${escapeXml(p.t)}</tspan>`).join('');
  return `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" xml:space="preserve">${spans}</text>`;
}

const label = (x: number, y: number, t: string, size: number, fill: string, anchor: Anchor = 'start', bold = false): string =>
  segs(x, y, [{ t, fill, bold }], size, anchor);

const box = (x: number, y: number, w: number, h: number, fill: string, extra = ''): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${extra}/>`;

/** 盾牌（ScoresheetIcons 的 ShieldIcon 同一個形狀）。 */
function shield(cx: number, cy: number, size: number): string {
  const k = size / 24;
  return `<path transform="translate(${(cx - 12 * k).toFixed(1)} ${(cy - 12 * k).toFixed(1)}) scale(${k.toFixed(3)})" d="M12 2L4 5v6c0 5 3.5 9.5 8 11 4.5-1.5 8-6 8-11V5l-8-3z" fill="${C.lead}" stroke="#1c1917" stroke-width="1"/>`;
}

const isWide = (ch: string): boolean => (ch.codePointAt(0) ?? 0) >= 0x1100;
/** 字的大約寬度（em）；寧可算寬一點。 */
const textEm = (s: string): number => [...s].reduce((n, c) => n + (isWide(c) ? 1 : 0.64), 0);

/** 名字放進一欄：最多兩行，放不下加「…」。 */
export function wrapName(name: string, width: number, size = NAME_SIZE): string[] {
  const max = width / size;
  const lines: string[] = [''];
  for (const ch of name.trim()) {
    const cur = lines[lines.length - 1];
    if (textEm(cur + ch) <= max) lines[lines.length - 1] = cur + ch;
    else if (lines.length < 2) lines.push(ch);
    else {
      let cut = [...cur];
      while (cut.length > 0 && textEm(cut.join('')) + 1 > max) cut = cut.slice(0, -1);
      lines[1] = `${cut.join('')}…`;
      break;
    }
  }
  return lines.map((l) => l.trim()).filter(Boolean);
}

export interface RecordSvgOptions extends RecordDisplayPrefs {
  /** 結果那一句（inputResultText，一樣給 zhTx）。 */
  result: string;
}

/** 不翻：存成圖片的牌譜圖固定用繁體（貼到 LINE、DC 群組給別人看），不跟著網站語言；共用的句子一律給 zhTx。 */
export function recordSheetSvg(game: RecordGame, opts: RecordSvgOptions): { svg: string; width: number; height: number } {
  const seats = gameSeats(game);
  const n = game.seats ?? RECORDS_SEATS.length;
  const leaders = gameLeaders(game);
  const lakes = new Map(game.lakes.map((l) => [l.after, l]));
  const rowCount = game.rounds.reduce((k, r, i) => k + r.proposals.length + (r.mission ? 1 : 0) + (lakes.has(i + 1) ? 1 : 0), 0);
  const rh = Math.max(34, Math.min(52, Math.floor(1050 / Math.max(1, rowCount))));
  const fs = Math.round(Math.max(18, Math.min(25, rh * 0.5)));
  const seatW = (RECORD_SVG_WIDTH - PAD * 2 - LEAD_W - RES_W - TEXT_W) / seats.length;
  const seatX = (i: number): number => PAD + LEAD_W + seatW * i;
  const midX = seatX(seats.length / 2);
  const resX = seatX(seats.length);
  const textX = resX + RES_W + 12;
  const out: string[] = [];

  out.push(box(0, 0, RECORD_SVG_WIDTH, HEADER_H, C.header));
  out.push(label(PAD, 56, game.outcome ? RESULT_TAGS[game.outcome] : '牌譜', 38, '#ffffff', 'start', true));
  out.push(label(PAD, 98, opts.result, 24, C.headerSoft));

  let y = HEADER_H + 14;
  const headY = y + 26;
  out.push(label(PAD + LEAD_W / 2, headY, leaders ? '隊長' : '次', 20, C.faint, 'middle'));
  const names = seats.map((_, i) => (opts.names ? wrapName(game.names[i] ?? '', seatW - 4) : []));
  seats.forEach((seat, i) => {
    const cx = seatX(i) + seatW / 2;
    let ty = headY;
    out.push(label(cx, ty, seat, 26, C.ink, 'middle', true));
    if (opts.roles) {
      const role = seatRole(game, seat);
      ty += 30;
      out.push(label(cx, ty, role.short, 22, role.red ? C.red : role.name === '忠臣' ? C.loyal : C.blue, 'middle', true));
    }
    names[i].forEach((line, k) => out.push(label(cx, ty + 26 + k * (NAME_SIZE + 4), line, NAME_SIZE, C.soft, 'middle')));
  });
  out.push(label(resX + RES_W / 2, headY, '結果', 20, C.faint, 'middle'));
  out.push(label(textX, headY, '文字紀錄', 20, C.faint));
  const nameRows = Math.max(0, ...names.map((l) => l.length));
  y += 40 + (opts.roles ? 30 : 0) + (nameRows > 0 ? 4 + nameRows * (NAME_SIZE + 4) : 0);
  out.push(box(PAD, y - 2, RECORD_SVG_WIDTH - PAD * 2, 2, C.line));

  const textLine = (mid: number, line: string, round?: number): string =>
    segs(textX, mid, recordLineParts(line, round, n).map((p) => ({ t: p.text, fill: PART_FILL[p.kind], bold: p.kind !== 'team' && p.kind !== 'lake' && p.kind !== 'plain' })), fs);

  game.rounds.forEach((round, r) => {
    round.proposals.forEach((p, a) => {
      const mid = y + rh / 2 + fs * 0.36;
      const votes = proposalVotes(p, a, seats);
      const yes = approveCount(p, a, seats);
      const forced = isForcedProposal(a, p);
      const passed = a === round.proposals.length - 1 && (!!round.mission || (yes ?? 0) * 2 > n);
      const leader = leaders?.[r]?.[a];
      out.push(label(PAD + LEAD_W / 2, mid, leader ?? `${r + 1}-${a + 1}`, fs, leader ? C.lead : C.soft, 'middle', !!leader));
      seats.forEach((seat, i) => {
        const v = votes?.[seat];
        out.push(box(seatX(i), y, seatW, rh, v === 'approve' ? '#ffffff' : v === 'reject' ? '#000000' : '#1f1f23', ' stroke="#3f3f46" stroke-width="1"'));
        if (p.team.includes(seat)) out.push(shield(seatX(i) + seatW / 2, y + rh / 2, Math.min(seatW, rh) - 6));
      });
      out.push(label(resX + RES_W / 2, mid, forced ? '強制' : `${yes ?? '?'}票${passed ? '過' : ''}`, fs - 2, forced ? '#fcd34d' : passed ? '#6ee7b7' : C.faint, 'middle'));
      out.push(textLine(mid, proposalLine(p, a)));
      y += rh;
    });
    if (round.mission) {
      const mid = y + rh / 2 + fs * 0.36;
      const red = missionIsRed(round.mission, r, n);
      const fails = missionFails(round.mission);
      out.push(box(PAD, y, RECORD_SVG_WIDTH - PAD * 2, rh, '#3a2408'), box(PAD, y, LEAD_W, rh, '#713f12'));
      out.push(label(PAD + LEAD_W / 2, mid, '任務', fs - 4, '#fef08a', 'middle', true));
      out.push(segs(midX, mid, [
        { t: `第 ${r + 1} 局任務 `, fill: '#fef9c3', bold: true },
        ...[...round.mission].map((c) => ({ t: '●', fill: c === 'x' ? '#ef4444' : '#3b82f6' })),
        { t: red ? ` 失敗（${fails} 張）` : fails ? ` 成功（${fails} 張失敗）` : ' 成功', fill: red ? '#fca5a5' : C.blue, bold: true },
      ], fs - 2, 'middle'));
      out.push(box(resX, y, RES_W, rh, red ? '#b91c1c' : '#1d4ed8'));
      out.push(label(resX + RES_W / 2, mid, round.mission, fs - 2, '#ffffff', 'middle', true));
      out.push(textLine(mid, round.mission, r));
      y += rh;
    }
    const lake = lakes.get(r + 1);
    if (lake) {
      const mid = y + rh / 2 + fs * 0.36;
      out.push(box(PAD, y, RECORD_SVG_WIDTH - PAD * 2, rh, '#0b3442'), box(PAD, y, LEAD_W, rh, '#164e63'));
      out.push(label(PAD + LEAD_W / 2, mid, '湖中', fs - 4, '#a5f3fc', 'middle', true));
      const who = `${seatLabel(game, lake.holder, opts, zhTx)} 驗 ${seatLabel(game, lake.target, opts, zhTx)} → `;
      const claim = lakeClaimLabel(lake.claim, zhTx);
      // 名字加角色可能很長：縮到放得進座位那幾欄
      const size = Math.min(fs - 2, Math.floor((seatW * seats.length - 12) / textEm(who + claim)));
      out.push(segs(midX, mid, [
        { t: who, fill: '#ecfeff' },
        { t: claim, fill: lake.claim === 'o' ? '#bfdbfe' : lake.claim === 'x' ? '#fca5a5' : C.soft, bold: true },
      ], size, 'middle'));
      out.push(box(resX, y, RES_W, rh, '#0e7490'));
      out.push(label(resX + RES_W / 2, mid, lakeLine(lake), fs - 2, '#ffffff', 'middle', true));
      out.push(textLine(mid, lakeLine(lake)));
      y += rh;
    }
  });

  y += 34;
  out.push(label(PAD, y, `盾牌 = 上隊｜白 = 贊成、黑 = 反對${leaders && !game.leaders ? '｜隊長依輪替推算' : ''}`, 20, C.faint));
  y += 30;
  out.push(label(PAD, y, '阿瓦隆百科・牌譜轉圖 avalon-game-platform.web.app/#draw', 20, C.faint));
  const height = Math.ceil(y + 26);
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${RECORD_SVG_WIDTH}" height="${height}" viewBox="0 0 ${RECORD_SVG_WIDTH} ${height}" font-family="${FONT}">${box(0, 0, RECORD_SVG_WIDTH, height, C.page)}${out.join('')}</svg>`,
    width: RECORD_SVG_WIDTH,
    height,
  };
}
