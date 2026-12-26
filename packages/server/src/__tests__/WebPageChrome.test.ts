/**
 * 整站檢查（2026-12-26）找到的幾類問題，從原始碼擋住不再發生：
 *   - 頁面要顯示 App 給的那一頁，不自己讀 store（回訪開站時 store 還是 'home'，數據分析底下出現排行）；
 *   - 換掉網址的 # 時要留著歷史紀錄裡的頁面，不然「上一頁」會斷；
 *   - 有導覽列的頁面，黏在頂端的標題要停在導覽列下面、連線與新版提示不能蓋住導覽列；
 *   - 伺服器貼出去的連結要是真的打得開的網址。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SITE_URL } from '../services/siteUrl';
import { AI_GAMES_SITE_URL } from '../services/aiGameTrace';

const WEB = resolve(__dirname, '../../../web/src');
const SERVER = resolve(__dirname, '..');
const read = (path: string): string => readFileSync(join(WEB, path), 'utf8');
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const filesOf = (root: string): { f: string; text: string }[] => readdirSync(root, { recursive: true })
  .map((f) => String(f).replaceAll('\\', '/'))
  .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('__tests__/'))
  .map((f) => ({ f, text: code(readFileSync(join(root, f), 'utf8')) }));
const web = filesOf(WEB);

describe('換頁與網址', () => {
  it('戰績統計／數據分析照 App 給的頁面顯示', () => {
    expect(read('App.tsx')).toContain('<AnalyticsPage state={shownState} />');
    expect(code(read('pages/AnalyticsPage.tsx'))).not.toMatch(/useGameStore\(\(s\) => s\.gameState\)/);
  });

  it('沒有人把歷史紀錄的 state 清掉', () => {
    expect(web.filter(({ text }) => /history\.replaceState\(\s*(?:null|\{\s*\})/.test(text)).map(({ f }) => f)).toEqual([]);
  });

  it('換頁先換頁面再清 #：先清的話，上一頁就回不到剛剛那一局', () => {
    for (const [file, from] of [['components/start/siteGo.ts', 'export function goSitePage'], ['components/aiKnights/AiKnightsHub.tsx', 'export function openAiKnightsTab']]) {
      const body = read(file).slice(read(file).indexOf(from));
      expect(body.indexOf('setGameState(state)')).toBeLessThan(body.indexOf('clearAiGamesHash()'));
    }
  });
});

describe('導覽列不被蓋住', () => {
  it('頁面裡黏在頂端的標題用 top-nav', () => {
    // 這幾個在自己的捲動框裡（或就是導覽列），停在 0 是對的
    const inOwnBox = new Set([
      'components/SiteNav.tsx', 'components/WikiContent.tsx', 'components/analysis/ChemistryMatrix.tsx',
      'components/analysis/overview/OutcomeGamesBlock.tsx', 'components/analysis/ui/StatTable.tsx',
    ]);
    expect(web.filter(({ f, text }) => /["'`][^"'`]*sticky top-0/.test(text) && !inOwnBox.has(f)).map(({ f }) => f)).toEqual([]);
    expect(read('index.css')).toMatch(/\.top-nav \{\s*top: var\(--site-nav-h, 0px\);/);
  });

  it('有導覽列時，連線中斷和新版提示放在最下面', () => {
    expect(read('App.tsx')).toContain("withSiteNav ? 'bottom-0 border-t pb-safe' : 'top-0 border-b pt-safe'");
  });

  it('整站宣告深色，日期圖示和下拉選單才看得到', () => {
    expect(read('index.css')).toMatch(/html \{\s*color-scheme: dark;/);
  });
});

describe('貼出去的網址', () => {
  it('伺服器的連結都用 SITE_URL；avalonpediatw.com 還沒接上，只有讀舊訊息時認得', () => {
    expect(AI_GAMES_SITE_URL).toBe(`${SITE_URL}/#ai-games`);
    expect(filesOf(SERVER).filter(({ text }) => /https:\/\/avalonpediatw\.com/.test(text)).map(({ f }) => f)).toEqual([]);
  });
});
