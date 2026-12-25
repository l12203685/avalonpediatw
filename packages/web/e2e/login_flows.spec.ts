/**
 * Issue #285 — current login contract (owner decision 2026-12-03).
 *
 * The public root stays readable without login. The account menu opens
 * AuthGateModal for email/password; no standalone LoginPage on the public
 * root. Guest resume/mint is attempted in the background. Legacy LINE /
 * Discord login and manual guest entry are no longer the public entry.
 *
 * All API responses are synthetic and intercepted. No live user account,
 * private record, OAuth provider or external server is contacted.
 */
import { test, expect, type Page, type Route } from '@playwright/test';

const TOKEN = 'e2e-synthetic-signed-token-not-for-production';
const API_ORIGIN = new URL(process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5173').origin;
const VITE_GUEST_API = process.env.E2E_GUEST_API_ORIGIN || `http://${new URL(API_ORIGIN).hostname}:3001`;
const SYNTHETIC_COOKIE = 'siji-e2e-guest-session';

// These assertions use Traditional Chinese UI labels.
test.use({ locale: 'zh-TW' });
const CORS = {
  'access-control-allow-origin': API_ORIGIN,
  'access-control-allow-credentials': 'true',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

async function jsonReply(route: Route, status: number, body: unknown): Promise<void> {
  if (route.request().method() === 'OPTIONS') {
    await route.fulfill({ status: 204, headers: CORS });
    return;
  }
  await route.fulfill({
    status,
    headers: CORS,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

/** Firebase is optional in Vite; when configured, prevent real SDK calls. */
async function isolateFirebase(page: Page): Promise<void> {
  await page.route(/firebase[_\/]auth/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: [
        'export const browserLocalPersistence = {};',
        'export function getAuth() { return {}; }',
        'export async function setPersistence() {}',
        'export function onAuthStateChanged(_auth, callback) {',
        '  setTimeout(() => callback(null), 0);',
        '  return () => {};',
        '}',
      ].join('\n'),
    });
  });
  await page.route(/firebase[_\/]app/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: 'export function initializeApp() { return {}; }',
    });
  });
}

type GuestOptions = { resume?: 'ok' | 'fail' | 'by-cookie'; mint?: 'ok' | 'fail' };
type Calls = { resume: number; mint: number; displayName: string | null; resumedWithCookie: boolean[] };

/** Deterministic guest endpoints; false defaults force the real login fallback. */
async function mockGuest(page: Page, options: GuestOptions = {}): Promise<Calls> {
  const calls: Calls = { resume: 0, mint: 0, displayName: null, resumedWithCookie: [] };
  await isolateFirebase(page);
  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route(/\/auth\/providers(?:\?|$)/, (route) =>
    jsonReply(route, 200, { github: false, google: false, line: false, discord: false }));
  await page.route(/\/auth\/guest\/resume(?:\?|$)/, async (route) => {
    if (route.request().method() === 'OPTIONS') return jsonReply(route, 204, null);
    const cookieHeader = (await route.request().allHeaders()).cookie || '';
    const matches = cookieHeader.split(';').some((value) => value.trim() === `guest_session=${SYNTHETIC_COOKIE}`);
    if (route.request().method() === 'GET') {
      calls.resume++;
      calls.resumedWithCookie.push(matches);
    }
    if (options.resume === 'ok' || (options.resume === 'by-cookie' && matches)) {
      await jsonReply(route, 200, {
        token: TOKEN,
        user: { uid: 'guest-e2e', displayName: 'Guest_E2E', provider: 'guest' },
      });
    } else {
      await jsonReply(route, 401, { error: 'no guest_session cookie' });
    }
  });
  await page.route(/\/auth\/guest(?:\?|$)/, async (route) => {
    if (route.request().method() === 'POST') {
      calls.mint++;
      const payload = route.request().postDataJSON() as { displayName?: string };
      calls.displayName = payload.displayName ?? null;
    }
    if (options.mint === 'ok') {
      await jsonReply(route, 200, {
        token: TOKEN,
        user: { uid: 'guest-e2e', displayName: 'Guest_E2E', provider: 'guest' },
      });
    } else {
      await jsonReply(route, 503, { error: 'mock guest service unavailable' });
    }
  });
  return calls;
}

async function openGate(page: Page): Promise<void> {
  await mockGuest(page);
  await page.goto('/');
  // The public homepage stays available on a guest outage; the current
  // email/password entry is AccountMenu -> AuthGateModal, NOT LoginPage.
  await expect(page.getByTestId('site-nav')).toBeVisible();
  await page.getByTestId('account-chip-guest').click();
  await page.getByTestId('account-other-login').click();
  await expect(page.getByRole('dialog', { name: '登入以繼續' })).toBeVisible();
  await page.getByTestId('gate-btn-email').click();
  await expect(page.getByTestId('gate-email-panel')).toBeVisible();
}

async function storedToken(page: Page): Promise<string | null> {
  return page.evaluate(() => localStorage.getItem('avalon_session_token'));
}

function mockAccount(uid: string): object {
  return {
    token: TOKEN,
    user: {
      uid,
      accountName: 'e2e@example.test',
      displayName: 'E2E Tester',
      provider: 'password',
      primaryEmail: 'e2e@example.test',
    },
  };
}

test('cold visitor automatically mints a server-signed guest token', async ({ page }) => {
  const calls = await mockGuest(page, { mint: 'ok' });
  await page.goto('/');
  await expect.poll(() => calls.mint).toBe(1);
  expect(calls.resume).toBe(1);
  expect(calls.displayName).toMatch(/^Guest_\d{6}$/);
  await expect.poll(() => storedToken(page)).toBe(TOKEN);
});

// Run only against a local, same-host Web and API origin. No real cookie or account is used.
for (const hasCookie of [true, false]) {
  test(`local guest resume ${hasCookie ? 'sends a seeded cookie and skips mint' : 'without cookie falls back to mint'}`, async ({ page }) => {
    const web = new URL(API_ORIGIN);
    const api = new URL(VITE_GUEST_API);
    if (web.hostname !== api.hostname || !['localhost', '127.0.0.1'].includes(web.hostname)
      || !['http:', 'https:'].includes(api.protocol)) {
      throw new Error('Set PLAYWRIGHT_BASE_URL and E2E_GUEST_API_ORIGIN to the same local host as VITE_SERVER_URL; never run this test on production.');
    }
    if (hasCookie) {
      await page.context().addCookies([{ name: 'guest_session', value: SYNTHETIC_COOKIE, url: api.origin, httpOnly: true, sameSite: 'Lax' }]);
    }
    const calls = await mockGuest(page, { resume: 'by-cookie', mint: 'ok' });
    await page.goto('/');
    await expect.poll(() => storedToken(page)).toBe(TOKEN);
    expect(calls.resume).toBe(1);
    expect(calls.resumedWithCookie).toEqual([hasCookie]);
    expect(calls.mint).toBe(hasCookie ? 0 : 1);
  });
}

test('guest outage leaves the public homepage and account login available', async ({ page }) => {
  const calls = await mockGuest(page);
  await page.goto('/');
  await expect(page.getByTestId('site-nav')).toBeVisible();
  await expect.poll(() => calls.mint).toBe(1);
  expect(calls.resume).toBe(1);
  // Home is explicitly PUBLIC_STATS_STATES; it must NOT be replaced with
  // the old standalone LoginPage even if guest auth is offline.
  await expect(page.getByTestId('login-btn-submit')).toHaveCount(0);
  await page.getByTestId('account-chip-guest').click();
  await page.getByTestId('account-other-login').click();
  await expect(page.getByRole('dialog', { name: '登入以繼續' })).toBeVisible();
  await expect(page.getByTestId('gate-btn-line')).toHaveCount(0);
  await expect(page.getByTestId('gate-btn-discord')).toHaveCount(0);
});

test('account gate rejects missing email/password before any auth request', async ({ page }) => {
  await openGate(page);
  let requests = 0;
  await page.route(/\/auth\/login(?:\?|$)/, async (route) => {
    if (route.request().method() === 'POST') requests++;
    await jsonReply(route, 500, { error: 'unexpected call' });
  });
  await page.getByTestId('gate-btn-email-submit').click();
  await expect(page.getByText('信箱與密碼必填')).toBeVisible();
  expect(requests).toBe(0);
  await page.getByTestId('gate-input-email').fill('e2e@example.test');
  await page.getByTestId('gate-btn-email-submit').click();
  expect(requests).toBe(0);
});

test('account gate submits trimmed credentials to /auth/login for existing users', async ({ page }) => {
  await openGate(page);
  let submitted: unknown;
  await page.route(/\/auth\/login(?:\?|$)/, async (route) => {
    if (route.request().method() === 'POST') submitted = route.request().postDataJSON();
    await jsonReply(route, 200, mockAccount('existing-e2e'));
  });
  await page.getByTestId('gate-input-email').fill('  e2e@example.test  ');
  await page.getByTestId('gate-input-password').fill('pass123456');
  await Promise.all([
    page.waitForEvent('load'),
    page.getByTestId('gate-btn-email-submit').click(),
  ]);
  await expect.poll(() => submitted).toEqual({ email: 'e2e@example.test', password: 'pass123456' });
  // AuthGateModal stashes the token and reloads; App consumes the stash on
  // mount. Our fake transport prevents a real game socket from connecting.
  await expect.poll(() => storedToken(page)).toBe(TOKEN);
});

test('account gate accepts 201 registration through the same email API', async ({ page }) => {
  await openGate(page);
  let requests = 0;
  await page.route(/\/auth\/login(?:\?|$)/, async (route) => {
    if (route.request().method() === 'POST') requests++;
    await jsonReply(route, 201, mockAccount('new-e2e'));
  });
  await page.getByTestId('gate-input-email').fill('new@example.test');
  await page.getByTestId('gate-input-password').fill('pass123456');
  await Promise.all([
    page.waitForEvent('load'),
    page.getByTestId('gate-btn-email-submit').click(),
  ]);
  await expect.poll(() => requests).toBe(1);
  await expect.poll(() => storedToken(page)).toBe(TOKEN);
});

test('account gate surfaces 401 error without navigating away', async ({ page }) => {
  await openGate(page);
  await page.route(/\/auth\/login(?:\?|$)/, (route) =>
    jsonReply(route, 401, { error: '帳號或密碼錯誤', code: 'INVALID_CREDENTIALS' }));
  await page.getByTestId('gate-input-email').fill('wrong@example.test');
  await page.getByTestId('gate-input-password').fill('badpass123');
  await page.getByTestId('gate-btn-email-submit').click();
  await expect(page.getByText('帳號或密碼錯誤')).toBeVisible();
  await expect(page.getByTestId('gate-email-panel')).toBeVisible();
  expect(await storedToken(page)).toBeNull();
});

test('account gate password visibility toggle changes input type', async ({ page }) => {
  await openGate(page);
  const input = page.getByTestId('gate-input-password');
  await expect(input).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: '顯示密碼' }).click();
  await expect(input).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: '隱藏密碼' }).click();
  await expect(input).toHaveAttribute('type', 'password');
});

test('account gate allows opening public stats without signing in', async ({ page }) => {
  await openGate(page);
  await expect(page.getByTestId('gate-stats-no-login-go')).toBeVisible();
  await page.getByTestId('gate-stats-no-login-go').click();
  await expect(page.getByRole('dialog', { name: '登入以繼續' })).toHaveCount(0);
  await expect(page.getByTestId('site-nav')).toBeVisible();
  await expect(page.getByTestId('login-btn-submit')).toHaveCount(0);
});

test('public stats deep link stays accessible when guest auth is unavailable', async ({ page }) => {
  await mockGuest(page);
  await page.goto('/#stats');
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByTestId('login-btn-submit')).toHaveCount(0);
});
