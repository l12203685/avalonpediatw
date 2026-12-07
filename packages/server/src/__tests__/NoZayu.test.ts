/**
 * 守門：使用者看得到、或程式產生的文字不寫「雜魚」，一律寫「忠臣」。
 * 站長 2026-12-02 原話：「然後不要出現"雜魚" 一律 都稱"忠臣" (但其他人口語習慣你要聽的懂 雜魚 = 忠臣)」。
 *
 * 掃：百科（wiki_data.json 的標題、摘要、內文、標籤；docs/avalon-wiki 的 Markdown 副本）、觀念卡、網站介面字串與程式、
 * 網站首頁 HTML、Threads 留言與範本、伺服器程式（LINE／DC 機器人、模擬瓦、AI騎士 的開關說明、對局紀錄文字），以及
 * repo 裡 AI騎士 的設定檔（community-bots）。
 *
 * 不掃（不是我們寫給人看的字）：玩家原始紀錄（records_cache.json 等）、試算表來的文字、content/wiki_legacy 封存、
 * 練習台頁面的存檔（assets/素材）、測試檔。
 *
 * 「聽得懂」的地方必須留著「雜魚」：下面的 INPUT_ALIASES 逐行列出（檔案＋那一行要符合的樣子＋理由），其他行出現就擋。
 * 站長 2026-12-06（百科回報 RNHAJR9EF）：只在 wiki-165 的忠臣暱稱表列出「雜魚」，其他用字照舊。
 * 站長 2026-12-08：wiki-204（牌譜記錄格式與常用術語）的別稱對照表也列，正文仍寫忠臣。
 * 檔名不改（GitHub 上的 docs/avalon-wiki 沒有轉址），所以 `…雜魚….md` 這種路徑不算。
 */
import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const SERVER = path.join(ROOT, 'packages', 'server');
const WEB = path.join(ROOT, 'packages', 'web');
const WORD = /雜魚|杂鱼/u;
/** 沒改名的檔案路徑（GitHub 連結）。 */
const PATH_TOKEN = /[^\s\][()`'"<>|]*(?:雜魚|杂鱼)[^\s\][()`'"<>|]*\.(?:md|jpg|png)/gu;

/** 讀玩家打的字、或讀練習台資料的地方：只能在這些行出現。 */
const INPUT_ALIASES: Record<string, { line: RegExp; why: string }[]> = {
  'packages/server/src/bots/simulation/commands.ts': [
    { line: /\['雜魚', 'loyal'\], \['杂鱼', 'loyal'\]/u, why: '/模擬 的角色別名（打「雜魚」＝忠臣）' },
    { line: /^\s*\/\/ 2026-11-30.*雜魚 只打一個字/u, why: '別名表的註解（「/模擬 0雜」）' },
  ],
  'packages/web/src/utils/roleSlang.ts': [
    { line: /^\s*\['(?:雜魚|杂鱼)', '忠臣'\],$/u, why: '網站搜尋的口語對照表' },
    { line: /^\s*\* /u, why: '對照表的說明' },
    { line: /^\s*\/\*\* .*「雜魚/u, why: '函式說明' },
    { line: /return \/\^\(\?:雜魚\|杂鱼\|忠臣\)/u, why: '練習台角色名「雜魚1」→ 忠臣' },
  ],
  'packages/web/src/data/wikiRedirects.ts': [
    { line: /^\s*'[^']*雜魚[^']*': '[^'雜]*',$/u, why: 'WIKI_SECTION_ALIASES 的舊錨點（認舊連結，值是改名後的標題）' },
    { line: /^\s*\* .*雜魚/u, why: '別名表的說明（站長原話）' },
  ],
  'packages/server/src/services/aiGameTrace.ts': [
    { line: /^\s*\/\*\* 開牌後的角色名（練習台的寫法：梅林、派西維爾、雜魚1/u, why: '練習台資料的欄位說明（原始資料照存）' },
    { line: /^\s*\* 練習台的角色名 → 顯示用：練習台把忠臣寫成「雜魚1」/u, why: 'seatRoleText 的說明' },
    { line: /return \/\^\(\?:雜魚\|杂鱼\|忠臣\)/u, why: '練習台角色名「雜魚1」→ 忠臣' },
  ],
};

// 正式角色名仍用「忠臣」；顯示例外只有這兩篇別稱對照表裡各一列的社群口語。
const LOYAL_NICKNAME_ROW = '| 亞瑟的忠臣 | 雜魚、忠、平民、村民、民、水民（源自狼人殺的「表水」） |';
const LOYAL_NICKNAME_ROW_204 = '| 亞瑟的忠臣 | 忠 | 雜魚、平民、村民、水民 |';
const NICKNAME_ROWS: Record<string, string> = { 'wiki-165': LOYAL_NICKNAME_ROW, 'wiki-204': LOYAL_NICKNAME_ROW_204 };

function wikiContentForScan(id: string, content: unknown): unknown {
  const allowedRow = NICKNAME_ROWS[id];
  if (allowedRow === undefined || typeof content !== 'string') return content;
  // Only exempt the first exact row; two copies or any other wording still fail.
  let rowSeen = false;
  return content.split('\n').map((line) => {
    if (rowSeen || line !== allowedRow) return line;
    rowSeen = true;
    return '';
  }).join('\n');
}

interface Hit { where: string; text: string }

function scanText(where: string, text: string, hits: Hit[]): void {
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(PATH_TOKEN, '');
    if (!WORD.test(line)) return;
    if ((INPUT_ALIASES[where] ?? []).some((a) => a.line.test(raw))) return;
    hits.push({ where: `${where}:${i + 1}`, text: raw.trim().slice(0, 160) });
  });
}

function walk(dir: string, accept: (p: string) => boolean, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '__tests__' || e.name === 'dist') continue;
      walk(p, accept, out);
    } else if (accept(p)) out.push(p);
  }
  return out;
}

function stringsOf(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => stringsOf(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => stringsOf(x, out));
  return out;
}

const rel = (p: string): string => path.relative(ROOT, p).split(path.sep).join('/');
const isTest = (p: string): boolean => /\.(?:test|spec)\.tsx?$/.test(p);

function collect(): Hit[] {
  const hits: Hit[] = [];
  // 百科：wiki_data.json 每篇（標題、摘要、內文、標籤）
  const wiki = JSON.parse(fs.readFileSync(path.join(SERVER, 'wiki_data.json'), 'utf8')) as Array<Record<string, unknown>>;
  for (const a of wiki) {
    const id = String(a.id);
    for (const s of stringsOf([a.title, a.excerpt, wikiContentForScan(id, a.content), a.tags])) scanText(id, s, hits);
  }
  // 百科的 Markdown 副本
  for (const p of walk(path.join(ROOT, 'docs', 'avalon-wiki'), (f) => f.endsWith('.md'))) scanText(rel(p), fs.readFileSync(p, 'utf8'), hits);
  // 觀念卡
  const concepts = JSON.parse(fs.readFileSync(path.join(SERVER, 'src', 'bots', 'threads', 'concepts.json'), 'utf8')) as unknown;
  for (const s of stringsOf(concepts)) scanText('packages/server/src/bots/threads/concepts.json', s, hits);
  // 網站：介面字串、程式、首頁 HTML、靜態檔裡的文字
  for (const p of walk(path.join(WEB, 'src'), (f) => /\.(tsx?|json|css|html)$/.test(f) && !isTest(f))) scanText(rel(p), fs.readFileSync(p, 'utf8'), hits);
  for (const p of walk(path.join(WEB, 'public'), (f) => /\.(html|json|txt|xml|webmanifest)$/.test(f))) scanText(rel(p), fs.readFileSync(p, 'utf8'), hits);
  const webIndex = path.join(WEB, 'index.html');
  if (fs.existsSync(webIndex)) scanText(rel(webIndex), fs.readFileSync(webIndex, 'utf8'), hits);
  // Threads 第一則留言與貼文範本
  for (const p of walk(path.join(ROOT, 'docs', 'threads'), (f) => f.endsWith('.md'))) scanText(rel(p), fs.readFileSync(p, 'utf8'), hits);
  const template = path.join(SERVER, 'threads_template.json');
  if (fs.existsSync(template)) for (const s of stringsOf(JSON.parse(fs.readFileSync(template, 'utf8')))) scanText(rel(template), s, hits);
  // 伺服器程式（機器人回覆、模擬瓦、AI騎士 開關說明、對局紀錄文字；註解也算，免得被複製進回覆）
  for (const p of walk(path.join(SERVER, 'src'), (f) => /\.tsx?$/.test(f) && !isTest(f))) scanText(rel(p), fs.readFileSync(p, 'utf8'), hits);
  // repo 裡 AI騎士 的設定檔與說明
  for (const p of walk(path.join(ROOT, 'community-bots'), (f) => /\.(json|md)$/.test(f))) scanText(rel(p), fs.readFileSync(p, 'utf8'), hits);
  return hits;
}

describe('no 雜魚 in user-facing text (站長 2026-12-02：一律稱「忠臣」)', () => {
  it('no user-facing source or generated wiki/concept output writes 雜魚', () => {
    expect(collect().map((h) => `${h.where} ${h.text}`)).toEqual([]);
  });

  it('every input-alias allowance still matches a line (no stale exception left behind)', () => {
    for (const [file, list] of Object.entries(INPUT_ALIASES)) {
      const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
      for (const a of list) expect(lines.some((l) => a.line.test(l) && WORD.test(l)), `${file}: ${a.why}`).toBe(true);
    }
  });

  it('keeps the authorized nickname row in wiki-165', () => {
    const wiki = JSON.parse(fs.readFileSync(path.join(SERVER, 'wiki_data.json'), 'utf8')) as Array<{ id: string; content: string }>;
    const lines = wiki.find((a) => a.id === 'wiki-165')?.content.split('\n') ?? [];
    expect(lines.filter((line) => line === LOYAL_NICKNAME_ROW)).toHaveLength(1);
  });

  it('allows the exact nickname row only in wiki-165 article content', () => {
    const hits: Hit[] = [];
    scanText('wiki-165 title', LOYAL_NICKNAME_ROW, hits);
    scanText('wiki-165', String(wikiContentForScan('wiki-165', LOYAL_NICKNAME_ROW)), hits);
    scanText('wiki-25', String(wikiContentForScan('wiki-25', LOYAL_NICKNAME_ROW)), hits);
    scanText('wiki-165', String(wikiContentForScan('wiki-165', LOYAL_NICKNAME_ROW + '\n' + LOYAL_NICKNAME_ROW)), hits);
    scanText('wiki-165', String(wikiContentForScan('wiki-165', LOYAL_NICKNAME_ROW + ' 雜魚')), hits);
    expect(hits.map((h) => h.where)).toEqual(['wiki-165 title:1', 'wiki-25:1', 'wiki-165:2', 'wiki-165:1']);
  });

  it('keeps the authorized nickname row in wiki-204', () => {
    const wiki = JSON.parse(fs.readFileSync(path.join(SERVER, 'wiki_data.json'), 'utf8')) as Array<{ id: string; content: string }>;
    const lines = wiki.find((a) => a.id === 'wiki-204')?.content.split('\n') ?? [];
    expect(lines.filter((line) => line === LOYAL_NICKNAME_ROW_204)).toHaveLength(1);
  });

  it('allows the exact wiki-204 row only in wiki-204 article content', () => {
    const hits: Hit[] = [];
    scanText('wiki-204 title', LOYAL_NICKNAME_ROW_204, hits);
    scanText('wiki-204', String(wikiContentForScan('wiki-204', LOYAL_NICKNAME_ROW_204)), hits);
    scanText('wiki-165', String(wikiContentForScan('wiki-165', LOYAL_NICKNAME_ROW_204)), hits);
    scanText('wiki-204', String(wikiContentForScan('wiki-204', LOYAL_NICKNAME_ROW)), hits);
    scanText('wiki-204', String(wikiContentForScan('wiki-204', LOYAL_NICKNAME_ROW_204 + '\n' + LOYAL_NICKNAME_ROW_204)), hits);
    scanText('wiki-204', String(wikiContentForScan('wiki-204', LOYAL_NICKNAME_ROW_204 + ' 雜魚')), hits);
    expect(hits.map((h) => h.where)).toEqual(['wiki-204 title:1', 'wiki-165:1', 'wiki-204:1', 'wiki-204:2', 'wiki-204:1']);
  });

  it('the guard catches the slang and lets file paths through', () => {
    const hits: Hit[] = [];
    scanText('sample', '梅林只想裝雜魚', hits);
    scanText('sample', '見 `docs/avalon-wiki/角色/忠臣_雜魚_平民.md`', hits);
    expect(hits.map((h) => h.text)).toEqual(['梅林只想裝雜魚']);
  });
});
