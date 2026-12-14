/**
 * 網站導覽列與首頁（站長 2026-12-02：「我們最終目標是要引導他們 1 加入群組來玩阿瓦隆 2 用AI協助這個系統發展」）。
 * 純函式在 packages/web/src/utils/siteNav.ts、utils/startPage.ts（web 沒有測試執行器，在這裡測）。
 * GitHub 的 Issue／PR 內容是編的。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GameState } from '../../../web/src/store/gameStore';
import {
  RECORDS_TABS, SITE_PAGE_KEY, START_BLOCK_ID, TOP_TABS, TOP_TAB_STATE, hasSiteNav, lastSitePage, recordsTabOf, rememberSitePage,
  siteTabOf, startFocusOf,
} from '../../../web/src/utils/siteNav';
import {
  BEGINNER_READS, CACHE_TTL_MS, isOpenAiTask, monthStats, openTasks, prAttribution, readCached, recentMerged, taipeiMonth,
  taskSummary, taskTitle, writeCached, type GhPull, type GhTaskIssue,
} from '../../../web/src/utils/startPage';
import { parseStatsHash } from '../../../web/src/utils/statsLinks';
import { conceptCardIssue } from '../../../web/src/utils/siteConsole';
import { accountChip } from '../../../web/src/utils/accountChip';
import { NO_OAUTH_PROVIDERS } from '../../../web/src/utils/loginProviders';
import { resolveWikiRedirect } from '../../../web/src/data/wikiRedirects';

const WEB = join(__dirname, '..', '..', '..', 'web', 'src');

function memStore(init: Record<string, string> = {}): { getItem(k: string): string | null; setItem(k: string, v: string): void; data: Record<string, string> } {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}

describe('導覽列：六格、沒有下拉選單（站長 2026-12-02 第三輪）', () => {
  it('順序是 首頁 → 戰績統計 → 數據分析 → 牌譜紀錄 → 百科攻略 → 問題回報', () => {
    expect(TOP_TABS).toEqual(['start', 'stats', 'analysis', 'records', 'wiki', 'reports']);
    expect(TOP_TAB_STATE).toEqual({ start: 'start', stats: 'analytics', analysis: 'analysis', records: 'records', wiki: 'wiki', reports: 'reports' });
  });

  it('每一頁在導覽列上算哪一格', () => {
    for (const s of ['start', 'play', 'contribute', 'streams', 'practice', 'aiGames', 'aiHistory', 'arena', 'myKnight', 'collab'] as GameState[]) {
      expect(siteTabOf(s)).toBe('start');
    }
    expect(siteTabOf('analytics')).toBe('stats');
    expect(siteTabOf('leaderboard')).toBe('stats');
    expect(siteTabOf('analysis')).toBe('analysis');
    expect(siteTabOf('records')).toBe('records');
    expect(siteTabOf('idClaim')).toBe('records');
    expect(siteTabOf('wiki')).toBe('wiki');
    expect(siteTabOf('reports')).toBe('reports');
    for (const s of ['siteConsole', 'home', 'lobby', 'playing', 'settings', 'adminClaims', 'replayQuiz', 'resetPassword'] as GameState[]) {
      expect(siteTabOf(s)).toBeNull();
    }
  });

  it('掛導覽列的頁面：六格裡的頁面＋#console 的搬家說明', () => {
    for (const s of ['start', 'analytics', 'analysis', 'records', 'idClaim', 'wiki', 'reports', 'streams', 'arena', 'siteConsole'] as GameState[]) {
      expect(hasSiteNav(s)).toBe(true);
    }
    for (const s of ['home', 'lobby', 'playing', 'settings', 'adminClaims'] as GameState[]) expect(hasSiteNav(s)).toBe(false);
  });

  it('沒有「更多內容」下拉選單；導覽列不透明', () => {
    const nav = readFileSync(join(WEB, 'components', 'SiteNav.tsx'), 'utf8');
    expect(nav).not.toMatch(/site-tab-more|site-more-menu|aria-haspopup/);
    expect(nav).not.toMatch(/bg-black\/\d+|backdrop-blur/);
  });

  it('浮在頁面上的選單、提示框底色不透明（站長截圖：半透明的選單透出後面的字）', () => {
    const files = [
      ['components', 'wikiMap', 'WikiMindMapCanvas.tsx'], ['components', 'PlayerCard.tsx'], ['components', 'analysis', 'radar', 'EloPanel.tsx'],
      ['components', 'analysis', 'radar', 'TheoryTrendPanel.tsx'], ['components', 'analysis', 'strength', 'StrengthOutcome.tsx'],
      ['components', 'analysis', 'strength', 'StrengthTrend.tsx'], ['pages', 'AiHistoryPage.tsx'],
    ];
    for (const f of files) expect(readFileSync(join(WEB, ...f), 'utf8')).not.toMatch(/bg-(zinc|slate)-9\d0\/9\d/);
  });

  it('牌譜紀錄的分頁：全部牌譜｜有問題的局｜ID 認領', () => {
    expect(RECORDS_TABS).toEqual(['all', 'problems', 'claim']);
    expect(recordsTabOf('records', false)).toBe('all');
    expect(recordsTabOf('records', true)).toBe('problems');
    expect(recordsTabOf('idClaim', false)).toBe('claim');
    expect(recordsTabOf('wiki', false)).toBeNull();
    expect(parseStatsHash('#id-claim')).toEqual({ kind: 'claim' });
    expect(parseStatsHash('#claim')).toEqual({ kind: 'claim' });
    expect(readFileSync(join(WEB, 'pages', 'RecordsPage.tsx'), 'utf8')).toMatch(/<RecordsTabs active=\{problems \? 'problems' : 'all'\} \/>/);
    expect(readFileSync(join(WEB, 'pages', 'IdClaimPage.tsx'), 'utf8')).toMatch(/<RecordsTabs active="claim" \/>/);
  });

  it('百科主控台搬到 GitHub：#console 只剩說明和 GitHub 連結（站長決定、索引 #307、觀念卡意見、網站意見、牌譜修正）', () => {
    expect(parseStatsHash('#console')).toEqual({ kind: 'siteConsole' });
    expect(existsSync(join(WEB, 'pages', 'SiteConsolePage.tsx'))).toBe(false);
    const app = readFileSync(join(WEB, 'App.tsx'), 'utf8');
    expect(app).toMatch(/shownState === 'siteConsole' && <ConsoleMovedPage \/>/);
    const moved = readFileSync(join(WEB, 'pages', 'ConsoleMovedPage.tsx'), 'utf8');
    expect(moved).toMatch(/q\(DECISION_LABEL\)/);
    expect(moved).toMatch(/issueUrl\(307\)/);
    expect(moved).toMatch(/template=concept-card\.yml/);
    expect(moved).toMatch(/q\('觀念卡'\)/);
    expect(moved).toMatch(/q\('網站意見'\)/);
    expect(moved).toMatch(/q\('牌譜修正'\)/);
    // 標籤都是 .github/ISSUE_TEMPLATE 裡真的有的
    const tpl = (f: string): string => readFileSync(join(__dirname, '..', '..', '..', '..', '.github', 'ISSUE_TEMPLATE', f), 'utf8');
    expect(tpl('feedback.yml')).toMatch(/labels: \["網站意見"\]/);
    expect(tpl('game-fix.yml')).toMatch(/labels: \["牌譜修正"\]/);
  });

  it('#play／#join 打開首頁並捲到那一塊', () => {
    expect(startFocusOf('play')).toBe('play');
    expect(startFocusOf('contribute')).toBe('contribute');
    expect(startFocusOf('start')).toBeNull();
    expect(START_BLOCK_ID).toEqual({ play: 'play-block', contribute: 'contribute-block' });
    for (const [f, id] of [['PlayBlock.tsx', 'play-block'], ['ContributeBlock.tsx', 'contribute-block']]) {
      expect(readFileSync(join(WEB, 'components', 'start', f), 'utf8')).toContain(`id="${id}"`);
    }
    expect(readFileSync(join(WEB, 'pages', 'PlayPage.tsx'), 'utf8')).toMatch(/<StartPage focus="play" \/>/);
    expect(readFileSync(join(WEB, 'pages', 'ContributePage.tsx'), 'utf8')).toMatch(/<StartPage focus="contribute" \/>/);
  });

  it('進站：沒記過就是首頁；改版前記住的頁籤不沿用；之後記自己選的', () => {
    expect(lastSitePage(memStore())).toBe('start');
    expect(lastSitePage(memStore({ 'avalon.site.tab': 'analytics' }))).toBe('start');
    const store = memStore();
    rememberSitePage('records', store);
    expect(store.data[SITE_PAGE_KEY]).toBe('records');
    expect(lastSitePage(store)).toBe('records');
    rememberSitePage('idClaim', store); // 不記
    rememberSitePage('play', store); // 首頁的一塊，不另外記
    expect(lastSitePage(store)).toBe('records');
    expect(lastSitePage(memStore({ [SITE_PAGE_KEY]: 'adminClaims' }))).toBe('start');
    expect(lastSitePage(memStore({ [SITE_PAGE_KEY]: 'contribute' }))).toBe('start');
    const broken = { getItem: (): string | null => { throw new Error('blocked'); }, setItem: (): void => { throw new Error('blocked'); } };
    expect(lastSitePage(broken)).toBe('start');
    expect(() => rememberSitePage('wiki', broken)).not.toThrow();
    expect(lastSitePage(null)).toBe('start');
  });

  it('導覽列右邊只留語言與更新（開局、LINE、DC 在首頁）；右下角沒有浮動的「問題回報」', () => {
    const nav = readFileSync(join(WEB, 'components', 'SiteNav.tsx'), 'utf8');
    expect(nav).not.toMatch(/PLAY_PLATFORM_URL|data-testid="site-play"|site-link-/);
    expect(nav).toMatch(/<LanguageSwitcher/);
    expect(nav).toMatch(/<ForceUpdateButton/);
    expect(readFileSync(join(WEB, 'App.tsx'), 'utf8')).not.toMatch(/<FeedbackButton/);
    const play = readFileSync(join(WEB, 'components', 'start', 'PlayBlock.tsx'), 'utf8');
    expect(play).toMatch(/PLAY_PLATFORM_URL/);
    expect(play).toMatch(/LINE_GROUP_URL/);
    expect(play).toMatch(/DISCORD_URL/);
  });

  it('社群連結（IG、YT、Threads）和直播回放在首頁「一起玩阿瓦隆」', () => {
    const play = readFileSync(join(WEB, 'components', 'start', 'PlayBlock.tsx'), 'utf8');
    expect(play).toMatch(/l\.key === 'instagram' \|\| l\.key === 'youtube' \|\| l\.key === 'threads'/);
    expect(play).toMatch(/goSitePage\('streams'\)/);
    const go = readFileSync(join(WEB, 'components', 'start', 'siteGo.ts'), 'utf8');
    expect(go).toContain("{ key: 'threads', label: 'Threads', short: 'Threads', href: 'https://www.threads.com/@avalonpediatw'");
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

describe('首頁兩塊：一起玩阿瓦隆、一起做AI研究（站長 2026-12-02 第二、三輪）', () => {
  const src = (...p: string[]): string => readFileSync(join(WEB, ...p), 'utf8');

  it('「跟AI練習」只有一個入口（在一起做AI研究裡，站長 2026-12-14），說明是「你對上AI，隨時開局，不用登入」', () => {
    const all = [src('pages', 'StartPage.tsx'), src('components', 'start', 'PlayBlock.tsx'), src('components', 'start', 'ContributeBlock.tsx')].join('\n');
    expect(all.split("goSitePage('practice')").length - 1).toBe(1);
    const play = src('components', 'start', 'PlayBlock.tsx');
    expect(play).not.toContain('start-practice');
    expect(play).not.toContain("t('practiceTitle')");
    // 我的騎士在最上面；跟AI練習排在 AI騎士團、AI 擂台那一排的最前面（站長 2026-12-14：三張並排、一樣大）
    const c = src('components', 'start', 'ContributeBlock.tsx');
    const at = (needle: string): number => {
      const i = c.indexOf(needle);
      expect(i).toBeGreaterThan(-1);
      return i;
    };
    const order = ['<MyKnightEntry />', 'id="join-prompt"', 'data-testid="start-help"', 'data-testid="start-knight-links"', "goSitePage('practice')", 'data-testid="start-practice"', 'KNIGHT_LINKS.map('].map(at);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(c).not.toContain('col-span-2');
    expect(c).toContain('<div className={ROW3} data-testid="start-knight-links">');
    // 跟AI練習留天藍色（主要入口）
    expect(c.slice(at('data-testid="start-practice"'), at('KNIGHT_LINKS.map('))).toContain('!border-sky-500/60');
    const i18n = src('i18n', 'start.ts');
    expect(i18n).toContain("practiceTitle: '跟AI練習'");
    expect(i18n).toContain("practiceBody: '你對上AI，隨時開局，不用登入'");
    expect(i18n).toContain("practiceTitle: 'Play with AI'");
  });

  it('一起玩阿瓦隆：群組 → 開局（打開遊玩網站 → AI騎士補位 → 新手先讀，都在開局那張裡）→ 每日一題（站長 2026-12-14）', () => {
    const play = src('components', 'start', 'PlayBlock.tsx');
    const at = (needle: string): number => {
      const i = play.indexOf(needle);
      expect(i).toBeGreaterThan(-1);
      return i;
    };
    const order = ['start-play-groups', 'start-play-how', 'start-play-site', 'start-seat-fill', 'start-reads', 'start-beginner-reads', "goSitePage('wiki')", '<DailyQuizLive />'].map(at);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // AI騎士補位、新手先讀都在「開局」那一張裡面，不是另外的卡
    expect(play).toContain('<div className="mt-2.5 border-t border-zinc-800 pt-2.5" data-testid="start-reads">');
    expect(play).toMatch(/<h4 className="[^"]*">\s*<BookOpen [^>]*\/>\{t\('readsTitle'\)\}\s*<\/h4>/);
    expect(play).toContain("t('seatFill')");
    expect(play).not.toContain("t('seatTitle')");
    // 桌機：群組｜開局 並排（不指定格子，照順序排、沒有空格），每日一題橫跨兩欄
    expect(play).toContain('<div className={cardCls} data-testid="start-play-groups">');
    expect(play).toContain('<div className={cardCls} data-testid="start-play-how">');
    expect(play).not.toMatch(/\$\{cardCls\}|row-start|col-start/);
    expect(play.match(/className=\{cardCls\}/g)).toHaveLength(2);
    expect(src('components', 'start', 'DailyQuizLive.tsx')).toContain('sm:col-span-2');
  });

  it('每日一題：只放 Threads／IG 那一題、可以直接作答；不再有「到群組作答」和聊天室的每日思考題', () => {
    const play = src('components', 'start', 'PlayBlock.tsx');
    const live = src('components', 'start', 'DailyQuizLive.tsx');
    for (const gone of ['dailyCta', 'dailyBody', 'HelpCircle']) expect(play).not.toContain(gone);
    for (const gone of ['LINE_GROUP_URL', 'DISCORD_URL', 'OpenCard', 'RevealedCard', 'liveChatHead', 'board.open', 'board.revealed']) expect(live).not.toContain(gone);
    expect(live).toContain('submitDailyAnswer(');
    expect(live).toContain('<RecordSheet ');
    const i18n = src('i18n', 'start.ts');
    for (const gone of ['dailyCta', 'liveWebNote', 'liveWhere', 'tqAnswer']) expect(i18n).not.toContain(gone);
  });

  it('一起做AI研究的排法（站長 2026-12-14：「三個步驟 右邊放 可以幫什麼忙 / 剩下的 跟AI練習 AI騎士團 AI擂台 並排」）', () => {
    const c = src('components', 'start', 'ContributeBlock.tsx');
    const at = (needle: string): number => {
      const i = c.indexOf(needle);
      expect(i).toBeGreaterThan(-1);
      return i;
    };
    // 我的騎士 →［三個步驟｜可以幫什麼忙］→［跟AI練習｜AI騎士團｜AI 擂台］→［等人領的任務｜最近大家做了什麼］→ 其他參與方式
    const order = ['<MyKnightEntry />', 'data-testid="start-steps-row"', 'id="join-prompt"', 'data-testid="start-help"', 'data-testid="start-knight-links"',
      'data-testid="start-activity-row"', '<TasksCard />', '<RecentCard />', "t('moreWays')"].map(at);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // 可以幫什麼忙跟三個步驟在同一排（三個步驟那張結束後、下一排開始前）
    expect(c.slice(at('data-testid="start-steps-row"'), at('data-testid="start-knight-links"'))).toContain("t('helpTitle')");
    expect(c).toContain('<div className={ROW2} data-testid="start-steps-row">');
    // 只在夠寬時並排：手機、lg（這塊只佔首頁一半）上下排
    expect(c).toContain("const ROW2 = 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2';");
    expect(c).toContain("const ROW3 = 'grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3';");
    // 任務｜近況：只剩一張就整排寬、兩張都沒有就整排藏起來
    expect(c).toContain('<div className={`${ROW2} empty:hidden [&>*:only-child]:col-span-full`} data-testid="start-activity-row">');
    // 手機好按：任務、近況每一條（標題連同摘要／誰什麼時候）是至少 44px 高的整條連結；github.com/signup、看全部任務、其他參與方式的兩個連結也是 44px
    expect(c).toContain('className="group flex min-h-[44px] flex-col justify-center py-1 sm:block sm:min-h-0 sm:py-0"');
    expect(c).toContain('className="group flex min-h-[44px] items-center py-1 sm:block sm:min-h-0 sm:py-0"');
    expect(c.split('inline-flex min-h-[44px] items-center').length - 1).toBe(4);
    expect(c).toContain('className="inline-flex min-h-[44px] items-center text-indigo-300 underline sm:inline sm:min-h-0">github.com/signup</a>');
  });

  it('一起做AI研究：三步驟＋那段話之外，有 AI騎士團、AI 擂台的入口', () => {
    const c = src('components', 'start', 'ContributeBlock.tsx');
    expect(c).toMatch(/<JoinPromptBox/);
    expect(c).toMatch(/t\('step1'\)[\s\S]*t\('step2'\)[\s\S]*t\('step3'\)/);
    expect(c).toMatch(/id: 'ai-knights', state: 'aiGames'/);
    expect(c).toMatch(/id: 'arena', state: 'arena'/);
    expect(c).toMatch(/<TasksCard \/>/);
    expect(c).toMatch(/<RecentCard \/>/);
  });

  it('標題的繁中與英文', () => {
    const i18n = src('i18n', 'start.ts');
    for (const s of ["playTitle: '一起玩阿瓦隆'", "contributeTitle: '一起做AI研究'", "playTitle: 'Play Avalon together'", "contributeTitle: 'Research AI with us'",
      "stats: '戰績統計'", "analysis: '數據分析'", "records: '牌譜紀錄'", "wiki: '百科攻略'", "reports: '問題回報'",
      "start: 'Home'", "stats: 'Stats'", "analysis: 'Analysis'", "records: 'Records'", "wiki: 'Strategy Wiki'", "reports: 'Report'"]) {
      expect(i18n).toContain(s);
    }
  });
});

describe('首頁「一起玩阿瓦隆」：新手先讀', () => {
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

describe('首頁「一起做AI研究」：等人領的任務', () => {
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

describe('首頁「一起做AI研究」：最近大家做了什麼、這個月參與的人數', () => {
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

describe('1-1 派法交叉表搬到數據分析（2026-12-02：它是分析，不是主控台）', () => {
  it('#crosstab／#1-1／#派法交叉表 打開 數據分析 › 派隊與投票 › 1-1 派法交叉表', () => {
    for (const h of ['#crosstab', '#1-1', '#派法交叉表', '#%E6%B4%BE%E6%B3%95%E4%BA%A4%E5%8F%89%E8%A1%A8']) expect(parseStatsHash(h)).toEqual({ kind: 'crosstab' });
    const views = readFileSync(join(WEB, 'components', 'analysis', 'core', 'CoreTabViews.tsx'), 'utf8');
    expect(views).toMatch(/\{ id: 'crosstab', label: t\(`\$\{K\}\.sub\.crosstab`\) \}/);
    expect(views).toMatch(/v === 'crosstab'\) return <OpeningCrosstab \/>/);
    const link = readFileSync(join(WEB, 'components', 'analysis', 'crosstab', 'crosstabLink.ts'), 'utf8');
    expect(link).toMatch(/requestCoreTarget\(\{ tab: 'teamsVotes', sub: CROSSTAB_SUB \}\)/);
    expect(readFileSync(join(WEB, 'App.tsx'), 'utf8')).toMatch(/link\.kind === 'crosstab'\) openCrosstabAnalysis\(\)/);
  });

  it('三種資料來源、四張表都在 opening11Crosstab.json；表格滑過看三藍活 95% 區間', () => {
    const ct = JSON.parse(readFileSync(join(WEB, 'data', 'opening11Crosstab.json'), 'utf8')) as Record<string, Record<string, unknown>>;
    expect(Object.keys(ct.sources).sort()).toEqual(['real', 'realLoyal1', 'selfplay']);
    for (const src of ['selfplay', 'real', 'realLoyal1']) {
      for (const cell of ['5藍0藍', '5藍0紅', '5紅0藍', '5紅0紅']) expect(Array.isArray(ct[src][cell])).toBe(true);
    }
    const view = readFileSync(join(WEB, 'components', 'analysis', 'crosstab', 'OpeningCrosstab.tsx'), 'utf8');
    expect(view).toMatch(/opening11Crosstab\.json/);
    expect(view).toMatch(/三藍活 95%/);
    expect(view).toMatch(/id=\{CROSSTAB_ANCHOR_ID\}/);
    for (const loc of ['zh-TW', 'en']) {
      const common = JSON.parse(readFileSync(join(WEB, 'i18n', 'locales', loc, 'common.json'), 'utf8'));
      expect(common.analytics.analysis.core.sub.crosstab).toBeTruthy();
    }
  });
});

describe('觀念卡修改意見（標籤 觀念卡、表單 concept-card.yml）', () => {
  const tpl = readFileSync(join(__dirname, '..', '..', '..', '..', '.github', 'ISSUE_TEMPLATE', 'concept-card.yml'), 'utf8');

  it('表單自動套用 觀念卡＋網站意見，欄位是 卡片名稱或 id／原文／建議改法／理由', () => {
    expect(tpl).toMatch(/^labels: \["觀念卡", "網站意見"\]$/m);
    expect(tpl).toMatch(/^title: "\[觀念卡\] "$/m);
    const ids = [...tpl.matchAll(/^\s+id: (\S+)$/gm)].map((m) => m[1]);
    expect(ids).toEqual(['card', 'original', 'suggestion', 'reason', 'data_rules']);
  });

  it('「提修改意見」帶入卡號和原本的三句', () => {
    const { url, dropped } = conceptCardIssue({ id: 'c-012', 情境: '甲', 觀念: '乙', 應用: '丙' });
    const q = new URL(url).searchParams;
    expect(url.startsWith('https://github.com/l12203685/avalonpediatw/issues/new?')).toBe(true);
    expect(q.get('template')).toBe('concept-card.yml');
    expect(q.get('title')).toBe('[觀念卡] c-012');
    expect(q.get('card')).toBe('c-012');
    expect(q.get('original')).toBe('情境：甲\n觀念：乙\n應用：丙');
    expect(dropped).toEqual([]);
  });

  it('觀念卡檢視和文章的「本篇觀念卡」每張卡都有「提修改意見」', () => {
    for (const f of ['ConceptCards.tsx', 'WikiConceptCards.tsx']) {
      expect(readFileSync(join(WEB, 'components', f), 'utf8')).toMatch(/<ConceptFeedbackLink card=\{c(ard)?\}/);
    }
  });
});

describe('導覽列的帳號鈕（站長 2026-12-02「網站哪邊有用 github 登入?」）', () => {
  const gh = { ...NO_OAUTH_PROVIDERS, github: true };

  it('訪客或還沒有身分 →「登入」；server 設定好 GitHub 才有「用 GitHub 登入」', () => {
    expect(accountChip({ provider: 'guest', name: 'Guest_123456', githubLogin: null }, gh)).toEqual({ kind: 'guest', showGitHub: true });
    expect(accountChip({ provider: undefined, name: null, githubLogin: null }, gh)).toEqual({ kind: 'guest', showGitHub: true });
    expect(accountChip({ provider: 'guest', name: 'x', githubLogin: null }, NO_OAUTH_PROVIDERS)).toEqual({ kind: 'guest', showGitHub: false });
    expect(accountChip({ provider: 'guest', name: 'x', githubLogin: null }, null)).toEqual({ kind: 'guest', showGitHub: false });
  });

  it('已登入 → GitHub @login（綁了 GitHub）或暱稱', () => {
    expect(accountChip({ provider: 'github', name: '暱稱', githubLogin: 'octo' }, gh)).toEqual({ kind: 'user', label: '@octo', github: true });
    expect(accountChip({ provider: 'email', name: ' 暱稱 ', githubLogin: null }, gh)).toEqual({ kind: 'user', label: '暱稱', github: false });
    expect(accountChip({ provider: 'google', name: '暱稱', githubLogin: 'octo' }, NO_OAUTH_PROVIDERS)).toEqual({ kind: 'user', label: '@octo', github: true });
  });

  it('導覽列有帳號鈕；訪客選單：用 GitHub 登入（showGitHub 才有）＋其他登入方式；已登入選單：個人頁、設定；選單不透明', () => {
    expect(readFileSync(join(WEB, 'components', 'SiteNav.tsx'), 'utf8')).toMatch(/<LanguageSwitcher[\s\S]*<ForceUpdateButton[\s\S]*<AccountMenu \/>/);
    const menu = readFileSync(join(WEB, 'components', 'AccountMenu.tsx'), 'utf8');
    expect(menu).toMatch(/\{chip\.showGitHub && \(\s*<GitHubLoginButton mode="login" testId="account-github-login"/);
    expect(menu).toMatch(/data-testid="account-other-login"/);
    expect(menu).toMatch(/<AuthGateModal /);
    expect(menu).toMatch(/go\('profile'\)/);
    expect(menu).toMatch(/go\('settings'\)/);
    expect(menu).toMatch(/data-testid="account-popover"\s*className="[^"]*bg-zinc-900 /);
    expect(menu).not.toMatch(/bg-zinc-9\d0\/\d+|backdrop-blur/);
  });

  it('給訪客的「用 GitHub 登入」：首頁一起做AI研究、ID 認領、問題回報（已登入或 server 沒設定 → 不出現）', () => {
    const gl = readFileSync(join(WEB, 'components', 'GitHubLogin.tsx'), 'utf8');
    expect(gl).toMatch(/if \(\(provider && provider !== 'guest'\) \|\| !gitHubLoginVisible\(providers\)\) return null;/);
    for (const f of [['components', 'start', 'ContributeBlock.tsx'], ['pages', 'IdClaimPage.tsx'], ['components', 'FeedbackForm.tsx']]) {
      expect(readFileSync(join(WEB, ...f), 'utf8')).toMatch(/<GuestGitHubLogin testId="/);
    }
    expect(readFileSync(join(WEB, 'components', 'start', 'ContributeBlock.tsx'), 'utf8')).toMatch(/<GitHubSignedInNote testId="start-github-signed-in" \/>/);
  });
});
