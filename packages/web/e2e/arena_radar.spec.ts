import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const load = (name: string) => JSON.parse(readFileSync(new URL(`../../../arena/${name}.json`, import.meta.url), 'utf8'));
const snapshot = load('leaderboard');
const duo = load('duo-matches');
const fmtCount = (n: number) => n.toLocaleString('en-US');
const fmtPct = (r: number) => `${(100 * r).toFixed(1)}%`;
const fmtDiff = (r: number) => r === 0 ? '0.0' : `${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(1)}`;
const row = (page: Page, i: number) => page.getByTestId('arena-row').nth(i);
const radar = (page: Page, i: number) => row(page, i).getByTestId('knight-radar');
const metric = (page: Page, i: number, key: string) => radar(page, i).locator(`[data-radar-axis="${key}"] dd`);

async function openArena(page: Page, board: unknown) {
  const fixture = (json: unknown) => ({ json, headers: { 'access-control-allow-origin': '*' } });
  await page.route('**/arena/leaderboard.json', (route) => route.fulfill(fixture(board)));
  await page.route('**/arena/duo-matches.json', (route) => route.fulfill(fixture(duo)));
  await page.goto('/#arena', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('arena-board')).toBeVisible();
}

for (const { width, locale, title, units } of [
  { width: 390, locale: 'zh-TW', title: '模擬戰績雷達', units: { seats: '席', tries: '次出刀', pairs: '組' } },
  { width: 1280, locale: 'en-US', title: 'Simulated performance radar', units: { seats: 'seats', tries: 'attempts', pairs: 'pairs' } },
]) {
  test.describe(`arena radar ${locale} / ${width}px`, () => {
    test.use({ locale, viewport: { width, height: 850 } });

    test('真實快照以鍵盤展開、數字與座位／出刀／配對分母一致，關閉還原', async ({ page }) => {
      const bot = snapshot.bots.find((b) => b.blue.seats > 0 && b.red.seats > 0 && b.assassin.tries > 0 && b.paired?.all?.n > 1);
      expect(bot).toBeTruthy();
      await openArena(page, { ...snapshot, bots: [bot] });
      const summary = row(page, 0).getByTestId('knight-radar-details').locator(':scope > summary');
      await expect(summary).toHaveText(title);
      await expect(radar(page, 0)).toBeHidden();
      await summary.focus();
      await summary.press('Enter');
      await expect(radar(page, 0)).toBeVisible();
      await expect(radar(page, 0).locator('svg[aria-hidden="true"] circle')).toHaveCount(3);
      for (const key of ['blue', 'red']) {
        const value = metric(page, 0, key);
        await expect(value).toContainText(fmtPct(bot[key].winRate));
        await expect(value).toContainText(`${fmtCount(bot[key].seats)} ${units.seats}`);
      }
      await expect(metric(page, 0, 'assassin')).toContainText(fmtPct(bot.assassin.hits / bot.assassin.tries));
      await expect(metric(page, 0, 'assassin')).toContainText(`${fmtCount(bot.assassin.tries)} ${units.tries}`);

      const pair = radar(page, 0).getByTestId('knight-radar-paired');
      const { n, diff, low, high } = bot.paired.all;
      const pairSummary = pair.locator('summary');
      await pairSummary.click();
      for (const value of [`${fmtCount(n)} ${units.pairs}`, fmtDiff(diff), fmtDiff(low), fmtDiff(high)]) {
        await expect(pair.locator('p').first()).toContainText(value);
      }
      const box = await radar(page, 0).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
      await summary.press('Enter');
      await expect(radar(page, 0)).toBeHidden();
    });

    test('缺欄位不讓排行榜消失；有效零值與缺值不同；錯誤數據不畫圖', async ({ page }) => {
      const [a, b, c] = snapshot.bots;
      await openArena(page, { ...snapshot, bots: [
        { ...a, blue: { seats: 8, winRate: 0 }, red: { seats: 8, winRate: 0.625 }, assassin: { tries: 3, hits: 0 },
          paired: { all: { n: 10, diff: 0, low: 0, high: 0 }, complete: false } },
        { ...b, blue: undefined, red: { seats: 6, winRate: 0 }, assassin: { tries: 0, hits: 0 },
          paired: { all: { n: 5, diff: 0 }, complete: true } },
        { ...c, blue: { seats: 5, winRate: 1.5 }, red: { seats: '6', winRate: 0 }, assassin: { tries: 2, hits: 3 }, paired: undefined },
      ] });
      await expect(page.getByTestId('arena-row')).toHaveCount(3);
      for (let i = 0; i < 3; i++) {
        await row(page, i).getByTestId('knight-radar-details').locator(':scope > summary').click();
        await expect(radar(page, i)).toBeVisible();
        await expect(radar(page, i).locator('svg')).toHaveCount(i === 0 ? 1 : 0);
      }
      await expect(metric(page, 0, 'blue')).toContainText('0.0%');
      await expect(metric(page, 0, 'red')).toContainText('62.5%');
      await expect(metric(page, 0, 'assassin')).toContainText('0.0%');
      const pair = radar(page, 0).getByTestId('knight-radar-paired');
      await pair.locator('summary').click();
      await expect(pair.getByText(/完整性尚未確認|not confirmed complete/)).toBeVisible();
      await expect(metric(page, 1, 'blue')).toHaveText(/資料不足|Data unavailable/);
      await expect(metric(page, 1, 'red')).toContainText('0.0%');
      await expect(metric(page, 1, 'assassin')).toContainText(`0 ${units.tries}`);
      await expect(metric(page, 1, 'assassin')).not.toContainText('0.0%');
      await expect(radar(page, 1).getByTestId('knight-radar-paired')).toHaveCount(0);
      await expect(metric(page, 2, 'blue')).toContainText(`5 ${units.seats}`);
      await expect(metric(page, 2, 'red')).not.toContainText(`6 ${units.seats}`);
      await expect(metric(page, 2, 'assassin')).toContainText(`2 ${units.tries}`);
      await expect(radar(page, 2).locator('dd').filter({ hasText: '%' })).toHaveCount(0);
    });
  });
}
