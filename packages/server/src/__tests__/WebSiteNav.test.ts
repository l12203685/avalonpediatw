/**
 * 網站導覽列與首頁（站長 2026-12-02：「我們最終目標是要引導他們 1 加入群組來玩阿瓦隆 2 用AI協助這個系統發展」）。
 * 純函式在 packages/web/src/utils/siteNav.ts、utils/startPage.ts（web 沒有測試執行器，在這裡測）。
 * GitHub 的 Issue／PR 內容是編的。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GameState } from '../../../web/src/store/gameStore';
import {
  MORE_ITEMS, SITE_PAGE_KEY, TOP_TABS, activeMoreItem, lastSitePage, rememberSitePage, showsFeedbackButton, siteTabOf,
} from '../../../web/src/utils/siteNav';
import {
  BEGINNER_READS, CACHE_TTL_MS, isOpenAiTask, monthStats, openTasks, prAttribution, readCached, recentMerged, taipeiMonth,
  taskSummary, taskTitle, writeCached, type GhPull, type GhTaskIssue,
} from '../../../web/src/utils/startPage';
import { parseStatsHash } from '../../../web/src/utils/statsLinks';
import { resolveWikiRedirect } from '../../../web/src/data/wikiRedirects';

const WEB = join(__dirname, '..', '..', '..', 'web', 'src');

function memStore(init: Record<string, string> = {}): { getItem(k: string): string | null; setItem(k: string, v: string): void; data: Record<string, string> } {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}

describe('導覽列：上層五格、其他收進「更多」', () => {
  it('上層只有 首頁／來玩／一起做／百科／更多', () => {
    expect(TOP_TABS).toEqual(['start', 'play', 'contribute', 'wiki', 'more']);
  });

  it('原本的頁籤與按鈕都在「更多」裡，頁面（gameState）不變', () => {
    const states = new Set(MORE_ITEMS.map((m) => m.state));
    for (const s of ['analytics', 'analysis', 'records', 'streams', 'aiGames', 'arena', 'siteConsole', 'reports', 'idClaim'] as GameState[]) {
      expect(states.has(s)).toBe(true);
    }
    expect(MORE_ITEMS.find((m) => m.id === 'problems')).toMatchObject({ state: 'records', problems: true });
    expect(new Set(MORE_ITEMS.map((m) => m.id)).size).toBe(MORE_ITEMS.length);
  });

  it('每一頁在導覽列上算哪一格', () => {
    expect(siteTabOf('start')).toBe('start');
    expect(siteTabOf('play')).toBe('play');
    expect(siteTabOf('practice')).toBe('play');
    expect(siteTabOf('contribute')).toBe('contribute');
    expect(siteTabOf('wiki')).toBe('wiki');
    for (const s of ['analytics', 'analysis', 'leaderboard', 'streams', 'records', 'aiGames', 'aiHistory', 'arena', 'myKnight', 'collab', 'siteConsole', 'reports', 'idClaim'] as GameState[]) {
      expect(siteTabOf(s)).toBe('more');
    }
    for (const s of ['home', 'lobby', 'playing', 'settings', 'adminClaims', 'replayQuiz', 'resetPassword'] as GameState[]) {
      expect(siteTabOf(s)).toBeNull();
    }
  });

  it('「更多」選單亮哪一項', () => {
    expect(activeMoreItem('leaderboard', false)).toBe('analytics');
    expect(activeMoreItem('records', false)).toBe('records');
    expect(activeMoreItem('records', true)).toBe('problems');
    expect(activeMoreItem('aiHistory', false)).toBe('ai-knights');
    expect(activeMoreItem('arena', false)).toBe('arena');
    expect(activeMoreItem('siteConsole', false)).toBe('console');
    expect(activeMoreItem('start', false)).toBeNull();
  });

  it('進站：沒記過就是首頁；改版前記住的頁籤不沿用；之後記自己選的', () => {
    expect(lastSitePage(memStore())).toBe('start');
    expect(lastSitePage(memStore({ 'avalon.site.tab': 'analytics' }))).toBe('start');
    const store = memStore();
    rememberSitePage('records', store);
    expect(store.data[SITE_PAGE_KEY]).toBe('records');
    expect(lastSitePage(store)).toBe('records');
    rememberSitePage('idClaim', store); // 不記
    expect(lastSitePage(store)).toBe('records');
    expect(lastSitePage(memStore({ [SITE_PAGE_KEY]: 'adminClaims' }))).toBe('start');
    const broken = { getItem: (): string | null => { throw new Error('blocked'); }, setItem: (): void => { throw new Error('blocked'); } };
    expect(lastSitePage(broken)).toBe('start');
    expect(() => rememberSitePage('wiki', broken)).not.toThrow();
    expect(lastSitePage(null)).toBe('start');
  });

  it('右下角「問題回報」只在內容頁', () => {
    expect(showsFeedbackButton('start')).toBe(true);
    expect(showsFeedbackButton('records')).toBe(true);
    expect(showsFeedbackButton('siteConsole')).toBe(false);
    expect(showsFeedbackButton('lobby')).toBe(false);
  });

  it('新網址 #home／#play／#join，舊網址照舊', () => {
    expect(parseStatsHash('#home')).toEqual({ kind: 'start' });
    expect(parseStatsHash('#首頁')).toEqual({ kind: 'start' });
    expect(parseStatsHash('#play')).toEqual({ kind: 'play' });
    expect(parseStatsHash('#join')).toEqual({ kind: 'contribute' });
    expect(parseStatsHash('#contribute')).toEqual({ kind: 'contribute' });
    expect(parseStatsHash('#%E4%B8%80%E8%B5%B7%E5%81%9A')).toEqual({ kind: 'contribute' });
    expect(parseStatsHash('#stats')).toEqual({ kind: 'stats' });
    expect(parseStatsHash('#records')).toEqual({ kind: 'records', id: null });
    expect(parseStatsHash('#console')).toEqual({ kind: 'siteConsole' });
    expect(parseStatsHash('#ai-knights')).toEqual({ kind: 'aiGames', id: null });
    expect(parseStatsHash('#practice')).toEqual({ kind: 'practice' });
    expect(parseStatsHash('#wiki=wiki-203')).toEqual({ kind: 'wiki', id: 'wiki-203' });
  });
});

describe('首頁「來玩」：新手先讀', () => {
  it('五篇都是百科裡現有、沒有被併到別篇的文章', () => {
    const articles = JSON.parse(readFileSync(join(__dirname, '..', '..', 'wiki_data.json'), 'utf8')) as { id: string }[];
    const ids = new Set(articles.map((a) => a.id));
    expect(BEGINNER_READS).toHaveLength(5);
    for (const id of BEGINNER_READS) {
      expect(ids.has(id)).toBe(true);
      expect(resolveWikiRedirect(id)).toBeNull();
    }
  });

  it('每一篇都有繁中與英文的短標題', () => {
    const src = readFileSync(join(WEB, 'i18n', 'start.ts'), 'utf8');
    for (const id of BEGINNER_READS) expect(src.split(`'${id}':`).length - 1).toBe(2);
  });
});

const issue = (n: number, title: string, labels: string[] = [], body = ''): GhTaskIssue => ({
  number: n, title, body, html_url: `https://github.com/x/y/issues/${n}`, created_at: '2026-12-01T00:00:00Z', labels: labels.map((name) => ({ name })),
});

describe('首頁「一起做」：等人領的任務', () => {
  it('只算開著、沒人領的 [外部AI] 任務', () => {
    expect(isOpenAiTask(issue(1, '[外部AI][Web][P2] 修一個東西'))).toBe(true);
    expect(isOpenAiTask(issue(2, '[外部AI][Web][P2] 修一個東西', ['已認領']))).toBe(false);
    expect(isOpenAiTask(issue(3, '[外部AI][入口] 外部 AI 領任務說明'))).toBe(false);
    expect(isOpenAiTask(issue(4, '[站長決定] 別的'))).toBe(false);
    expect(isOpenAiTask({ ...issue(5, '[外部AI][Web] PR'), pull_request: {} })).toBe(false);
    expect(isOpenAiTask({ ...issue(6, '[外部AI][QA][P3] 字串標籤'), labels: ['ai:external'] })).toBe(true);
  });

  it('總數＋最優先的三張（P1 在前，同優先的新的在前），標題去掉標籤、一行說明讀 objective', () => {
    const body = '```yaml\nissue:\n  priority: P2\n  objective: 手機寬 390px 時不出現橫向捲動\n```';
    const r = openTasks([
      issue(10, '[外部AI][Docs][P3] 寫文件'),
      issue(11, '[外部AI][Web][P2] 修導覽列', [], body),
      issue(12, '[外部AI][Research][P1] 研究', ['已認領']),
      issue(13, '[外部AI][QA][P2] 補測試'),
      issue(14, '[外部AI][Research][P1] 另一個研究', [], '說明第一行\n第二行'),
    ]);
    expect(r.total).toBe(4);
    expect(r.top.map((t) => t.number)).toEqual([14, 13, 11]);
    expect(r.top[0]).toMatchObject({ title: '另一個研究', summary: '說明第一行' });
    expect(r.top[2].summary).toBe('手機寬 390px 時不出現橫向捲動');
    expect(openTasks([]).total).toBe(0);
  });

  it('標題與說明的邊界', () => {
    expect(taskTitle('[外部AI][Web][P2]  修導覽列')).toBe('修導覽列');
    expect(taskTitle('[外部AI]')).toBe('[外部AI]');
    expect(taskSummary(null)).toBe('');
    expect(taskSummary(`## ${'長'.repeat(100)}`)).toHaveLength(80);
  });
});

const pull = (n: number, mergedAt: string | null, body: string, login = 'someone', type = 'User'): GhPull => ({
  number: n, title: `PR ${n}`, body, html_url: `https://github.com/x/y/pull/${n}`, merged_at: mergedAt, user: { login, type },
});

describe('首頁「一起做」：最近大家做了什麼、這個月參與的人數', () => {
  it('第一行的 AI／掛名；Claude Code 的署名；機器人帳號不算人', () => {
    expect(prAttribution(pull(1, null, 'AI: ChatGPT / sponsor: @alice\n\n內文'))).toEqual({ ai: 'ChatGPT', sponsor: 'alice' });
    expect(prAttribution(pull(2, null, '\nAI：Gemini / sponsor：bob-2'))).toEqual({ ai: 'Gemini', sponsor: 'bob-2' });
    expect(prAttribution(pull(3, null, '## 描述\n…\n🤖 Generated with [Claude Code](https://claude.com/claude-code)', 'carol'))).toEqual({ ai: 'Claude', sponsor: 'carol' });
    expect(prAttribution(pull(4, null, '內文提到 AI: X / sponsor: @y 不在第一行', 'dave'))).toEqual({ ai: null, sponsor: 'dave' });
    expect(prAttribution(pull(5, null, '', 'github-actions[bot]', 'Bot'))).toEqual({ ai: null, sponsor: null });
  });

  it('最近合併的五個，新的在前，沒合併的與機器人的不算', () => {
    const prs = [
      pull(1, '2026-12-01T01:00:00Z', ''),
      pull(2, null, ''),
      pull(3, '2026-12-02T01:00:00Z', ''),
      pull(4, '2026-12-02T03:00:00Z', '', 'renovate[bot]', 'Bot'),
      ...[5, 6, 7, 8].map((n) => pull(n, `2026-11-2${n}T00:00:00Z`, '')),
    ];
    expect(recentMerged(prs).map((w) => w.number)).toEqual([3, 1, 8, 7, 6]);
  });

  it('這個月（台北時間）合併幾個、幾位參與者；清單滿了而且都是這個月時寫「至少」', () => {
    expect(taipeiMonth('2026-11-30T17:00:00Z')).toBe('2026-12');
    const now = new Date('2026-12-02T08:00:00Z');
    const prs = [
      pull(1, '2026-12-01T00:00:00Z', 'AI: ChatGPT / sponsor: @alice'),
      pull(2, '2026-12-02T00:00:00Z', 'AI: chatgpt / sponsor: @Alice'),
      pull(3, '2026-11-30T17:30:00Z', '🤖 Generated with [Claude Code](x)', 'bob'),
      pull(4, '2026-11-20T00:00:00Z', 'AI: Gemini / sponsor: @carol'),
      pull(5, null, 'AI: Gemini / sponsor: @dave'),
    ];
    expect(monthStats(prs, now, false)).toEqual({ merged: 3, people: 4, atLeast: false });
    expect(monthStats(prs, now, true).atLeast).toBe(false);
    expect(monthStats(prs.slice(0, 3), now, true).atLeast).toBe(true);
    expect(monthStats([], now, true)).toEqual({ merged: 0, people: 0, atLeast: false });
  });
});

describe('瀏覽器快取（GitHub 每小時 60 次）', () => {
  it('10 分鐘內是新的，過了還留著當備援；壞掉、封鎖都不出錯', () => {
    const store = memStore();
    writeCached(store, 'k', { a: 1 }, 1000);
    expect(readCached(store, 'k', 1000 + CACHE_TTL_MS - 1)).toEqual({ data: { a: 1 }, fresh: true });
    expect(readCached(store, 'k', 1000 + CACHE_TTL_MS)).toEqual({ data: { a: 1 }, fresh: false });
    expect(readCached(store, 'missing', 0)).toBeNull();
    expect(readCached(memStore({ k: '{bad' }), 'k', 0)).toBeNull();
    expect(readCached(memStore({ k: '{"data":1}' }), 'k', 0)).toBeNull();
    const broken = { getItem: (): string | null => { throw new Error('x'); }, setItem: (): void => { throw new Error('x'); } };
    expect(readCached(broken, 'k', 0)).toBeNull();
    expect(() => writeCached(broken, 'k', 1, 0)).not.toThrow();
    expect(readCached(null, 'k', 0)).toBeNull();
  });
});

describe('決定性票／關鍵外白內黑 搬到數據分析（站長 2026-12-02「應該放到數據分析區才對 不是勝率統計」）', () => {
  it('戰績排行不再放它；數據分析 › 派隊與投票 有它；舊的記憶與跳轉都轉到新位置', () => {
    const boards = readFileSync(join(WEB, 'components', 'analysis', 'tabs', 'BoardsTab.tsx'), 'utf8');
    expect(boards).not.toMatch(/<DecisiveBoard/);
    expect(boards).toMatch(/openDecisiveAnalysis\(\)/);
    const core = readFileSync(join(WEB, 'components', 'analysis', 'core', 'CoreTabViews.tsx'), 'utf8');
    expect(core).toMatch(/v === 'decisive'\) return <DecisiveBoard \/>/);
    for (const f of [['decisive', 'DecisivePlayerLine.tsx'], ['discovery', 'openDiscoveryLink.ts']]) {
      const src = readFileSync(join(WEB, 'components', 'analysis', ...f), 'utf8');
      expect(src).toMatch(/openDecisiveAnalysis\(/);
      expect(src).not.toMatch(/gameState: 'analytics'/);
    }
  });
});
