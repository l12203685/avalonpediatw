/**
 * 網站「讀取失敗」與「讀取中」的共用做法：
 *   - utils/loadError.ts：畫面只印寫給人看的中文或 i18n load.*，不印「Failed to fetch」「API 502」這種原始例外
 *   - components/LoadState.tsx：LoadError（文字＋重試）、LoadingHint（讀太久補「伺服器剛喚醒」提示）
 *   - services/auth.ts：伺服器喚醒時的 502 不能被記成「沒有任何登入方式」
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConnectError, connectFailure, isTokenRejection } from '../../../web/src/utils/connectError';
import { errorStatus, humanText, loadErrorKey } from '../../../web/src/utils/loadError';

const WEB = resolve(__dirname, '../../../web/src');
const read = (path: string): string => readFileSync(join(WEB, path), 'utf8');
const strip = (text: string): string => text.replace(/^\s*(?:\/\*\*?[\s\S]*?\*\/|\/\/.*$)/gm, '');
const sources = ['components', 'pages', 'hooks'].flatMap((dir) => readdirSync(join(WEB, dir), { recursive: true })
  .map((f) => `${dir}/${String(f).replaceAll('\\', '/')}`)
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => ({ f, text: strip(read(f)) })));

const withStatus = (message: string, status: number): Error => Object.assign(new Error(message), { status });

describe('utils/loadError：哪些字可以給訪客看', () => {
  it('英文例外、狀態碼、空字串都不給看', () => {
    for (const raw of ['Failed to fetch', 'API 502: /api/analysis/overview', 'HTTP 503', 'NetworkError when attempting to fetch resource.', 'worker failed', '']) {
      expect(humanText(new Error(raw))).toBeNull();
    }
    for (const odd of [undefined, null, 42, {}]) expect(humanText(odd)).toBeNull();
  });

  it('伺服器特意回的中文照樣顯示', () => {
    expect(humanText(new Error('這一步已經回報過了'))).toBe('這一步已經回報過了');
    expect(humanText('認領太頻繁了，請過幾分鐘再試')).toBe('認領太頻繁了，請過幾分鐘再試');
    expect(humanText(new Error('找不到玩家：Player One'))).toBe('找不到玩家：Player One');
  });

  it('中文後面接的原始例外、狀態碼拿掉', () => {
    expect(humanText(new Error('無法連線伺服器：xhr poll error'))).toBe('無法連線伺服器');
    expect(humanText(new Error('讀不到問題牌譜（502）'))).toBe('讀不到問題牌譜');
  });

  it('照狀態挑一句共用說法', () => {
    expect(errorStatus(withStatus('x', 429))).toBe(429);
    expect(errorStatus(new Error('API 401: /api/profile/me'))).toBe(401);
    expect(errorStatus(new Error('Failed to fetch'))).toBe(0);
    expect(loadErrorKey(withStatus('Database not configured', 503))).toBe('load.unavailable');
    expect(loadErrorKey(new Error('Failed to fetch'))).toBe('load.failed');
    expect(loadErrorKey(withStatus('Analysis API 502: /overview', 502))).toBe('load.failed');
    expect(loadErrorKey(withStatus('Analysis API 503: /leaderboard (Leaderboard not yet generated)', 503))).toBe('load.notReady');
    expect(loadErrorKey(withStatus('Too many requests', 429))).toBe('load.busy');
    expect(loadErrorKey(new Error('API 401: /api/friends'))).toBe('load.login');
  });

  it('中英文都有這幾句；英文那份沒有中文', () => {
    const load = (lang: string): Record<string, string> => (JSON.parse(read(`i18n/locales/${lang}/common.json`)) as { load: Record<string, string> }).load;
    const zh = load('zh-TW');
    const en = load('en');
    expect(Object.keys(en)).toEqual(Object.keys(zh));
    for (const key of ['failed', 'notReady', 'busy', 'login', 'retry', 'wakeHint', 'actionFailed', 'chunkFailed']) expect(zh[key]).toBeTruthy();
    expect(zh.retry).toBe('重試');
    expect(zh.wakeHint).toContain('30–60 秒');
    expect(Object.values(en).join('')).not.toMatch(/[\u3400-\u9fff]/);
  });
});

describe('畫面不印原始例外', () => {
  it('components、pages 沒有把 err.message 直接拿去顯示', () => {
    expect(sources.length).toBeGreaterThan(150);
    // 只當比對用（=== '' 的備援）、只寫進主控台的不算
    const RAW = [
      /getErrorMessage/,
      /\b(?:e|err|error)\.message : (?!'')/,
      /\(e as Error\)\.message/,
      /String\((?:e|err|error)\)/,
      /set\w+\((?:e|err|error)\.message\)/,
      /\{(?:e|err|error)\.message\}/,
    ];
    const bad: string[] = [];
    for (const { f, text } of sources) {
      for (const line of text.split('\n')) {
        if (/console\.(?:warn|error)/.test(line)) continue;
        if (RAW.some((re) => re.test(line))) bad.push(`${f}: ${line.trim().slice(0, 120)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('每一個 LoadError 都接了重試', () => {
    let n = 0;
    for (const { f, text } of sources) {
      for (const [tag] of text.matchAll(/<LoadError\b[^]*?\/>/g)) {
        n += 1;
        expect(tag, f).toMatch(/onRetry=\{/);
      }
    }
    expect(n).toBeGreaterThan(40);
  });

  it('數據分析每一塊都用共用的失敗與讀取中，不自己畫', () => {
    const panels = [
      'OverviewPanel', 'PeriodWinRates', 'MissionAnalysis', 'LakeAnalysis', 'ChemistryMatrix', 'SeatOrderAnalysis', 'PlayerRadarChart',
      'SeatPositionChart', 'SeatRoleTable', 'SeatHeatmap', 'RoleFinalWinRates', 'VotingOverview', 'AssassinationCard', 'EloBoard', 'LeaderboardBoards',
      'teams/TeamsLoadState', 'overview/OutcomeGamesBlock', 'decisive/DecisiveBoard', 'cohort/TwoRedCohortView', 'cohort/AbnormalCohortView',
      'radar/EloPanel', 'radar/TheoryTrendPanel', 'radar/TwoRedPanel', 'tabs/StateTreeTab', 'tabs/StrengthTab',
      'discovery/DiscoveryList', 'discovery/DiscoveryBlock', 'core/CoreHeadlines', '../analytics/FeatureStudiesPanel',
    ];
    for (const panel of panels) {
      const text = strip(read(join('components', 'analysis', `${panel}.tsx`)));
      expect(text, panel).toMatch(/<LoadError\b/);
      expect(text, panel).toMatch(/<LoadingHint\b/);
      expect(text, panel).toMatch(/import \{[^}]*LoadError[^}]*\} from '[./]+LoadState'/);
      expect(text, panel).not.toMatch(/請稍後重新整理/);
    }
  });

  it('LoadState：重試鈕至少 36px；4 秒後才出現喚醒提示，卸載就清掉計時器', () => {
    const text = read('components/LoadState.tsx');
    expect(text).toContain('WAKE_HINT_MS = 4000');
    expect(text).toContain('min-h-[36px]');
    expect(text).toMatch(/return \(\): void => window\.clearTimeout\(id\);/);
  });

  it('分析副標掛在分頁外面，按重試也要跟著重讀', () => {
    expect(read('components/analysis/useAnalysisOverview.ts')).toContain('useStatsFilter(s => `${s.key}|${s.nonce}`)');
  });

  it('牌譜紀錄清單讀取中也有喚醒提示', () => {
    expect(read('pages/RecordsPage.tsx')).toMatch(/<LoadingHint label=\{tx\('載入牌譜紀錄中…'\)\}/);
  });

  it('擂台雷達：點開才載入的程式檔抓不到時，只壞那一塊', () => {
    const arena = read('pages/ArenaPage.tsx');
    expect(arena).toMatch(/<ErrorBoundary fallback=[^]*?<Suspense[^]*?<KnightRadar[^]*?<\/Suspense>\s*<\/ErrorBoundary>/);
    // 圖表程式留在點開才載入的檔案裡：擂台頁不能從特徵研究那頁拿錯誤邊界
    expect(arena).not.toContain('FeatureStudiesPanel');
  });

  it('AI騎士 對局：看完一局回來，清單還在', () => {
    const page = read('pages/AiGamesPage.tsx');
    expect(page).toContain('<div hidden={openId !== null}><ListView visible={openId === null} /></div>');
    expect(page).toContain("cur.state === 'ready' ? cur");
  });
});

describe('services/auth：登入方式', () => {
  it('伺服器喚醒時的 502 不記住，下一次再問；問到了才記住', async () => {
    const { NO_OAUTH_PROVIDERS } = await import('../../../web/src/utils/loginProviders');
    const replies = [
      { ok: false, status: 502, json: async (): Promise<unknown> => ({}) },
      { ok: true, status: 200, json: async (): Promise<unknown> => ({ discord: true, line: true, github: true }) },
    ];
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => { calls += 1; return replies[Math.min(calls, replies.length) - 1]; }) as unknown as typeof fetch;
    try {
      const { fetchLoginProviders } = await import('../../../web/src/services/auth');
      expect(await fetchLoginProviders()).toEqual(NO_OAUTH_PROVIDERS);
      expect(await fetchLoginProviders()).toMatchObject({ discord: true, line: true, github: true });
      await fetchLoginProviders();
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('Firebase 準備失敗要接住，照沒登入處理', () => {
    const auth = read('services/auth.ts');
    const body = auth.slice(auth.indexOf('export function onAuthStateChange('), auth.indexOf('export async function getIdToken('));
    expect(body).toMatch(/\}\)\.catch\(\(err: unknown\) => \{[^]*?callback\(null\)/);
  });
});

describe('舊分頁載不到新版的程式檔', () => {
  it('重新整理一次；一分鐘內不再重整，真的斷線時不會一直轉', async () => {
    const { RELOAD_GAP_MS, shouldReload } = await import('../../../web/src/utils/staleBundle');
    expect(shouldReload(null, 1_000_000)).toBe(true);
    expect(shouldReload('1000000', 1_000_000 + RELOAD_GAP_MS - 1)).toBe(false);
    expect(shouldReload('1000000', 1_000_000 + RELOAD_GAP_MS)).toBe(true);
    expect(shouldReload('壞掉', 1_000_000)).toBe(true);
  });
});

describe('留言板開著沒有', () => {
  it('伺服器剛喚醒問不到時當成開著、下次再問；伺服器明講關了才是關', async () => {
    const replies = [
      { ok: false, status: 502, json: async (): Promise<unknown> => ({}) },
      { ok: true, status: 200, json: async (): Promise<unknown> => ({ board: false }) },
    ];
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => { calls += 1; return replies[Math.min(calls, replies.length) - 1]; }) as unknown as typeof fetch;
    try {
      const { fetchBoardEnabled } = await import('../../../web/src/services/reports');
      expect(await fetchBoardEnabled()).toBe(true);
      expect(await fetchBoardEnabled()).toBe(false);
      await fetchBoardEnabled();
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('連線失敗：什麼時候才改當訪客', () => {
  it('伺服器說登入過期才算拒收；網路不通、伺服器還沒醒不算', () => {
    for (const denied of ['Token expired', 'Guest token expired — please re-enter as guest', 'No token provided']) expect(isTokenRejection(denied)).toBe(true);
    for (const later of ['xhr poll error', 'websocket error', 'timeout', 'Authentication failed']) expect(isTokenRejection(later)).toBe(false);
    expect(connectFailure(new ConnectError('timeout'))).toBe('timeout');
    expect(connectFailure(new Error('xhr poll error'))).toBeNull();
  });

  it('認得的字就是伺服器真的會回的字', () => {
    const auth = readFileSync(resolve(__dirname, '../middleware/auth.ts'), 'utf8');
    const socketAuth = auth.slice(auth.indexOf('export async function authenticateSocket'), auth.indexOf('export function requireAuth'));
    const said = [...socketAuth.matchAll(/next\(new Error\('([^']+)'\)\)/g)].map((m) => m[1]);
    expect(said.filter((m) => !isTokenRejection(m))).toEqual(['Authentication failed']);
  });

  it('App 只在登入被拒收時換成訪客；連不上就留著登入再試', () => {
    const app = read('App.tsx');
    const resume = app.slice(app.indexOf('const resumeStoredSession'), app.indexOf('const unsubscribe = onAuthStateChange'));
    expect(resume).toMatch(/if \(why !== 'timeout'\) \{ await ensureGuestSession\(\); return; \}/);
    expect(read('services/siteSession.ts')).toMatch(/!== 'rejected'\) \{ setFailed\(true\); return false; \}/);
  });
});
