/** Exercise /#my-practice in the real web app with a local stub for the existing socket API. */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { test, expect, type Page } from '@playwright/test';
import { practiceArchive } from '../tests/fixtures/observed-practice.mjs';

const { Server } = createRequire(new URL('../../server/package.json', import.meta.url))('socket.io');
const backend = new URL(process.env.VITE_SERVER_URL || 'http://localhost:3001');
const own = 'PRACTICE-TEST01';
const shared = 'PRACTICE-TEST02';
const legacy = 'PRACTICE-TEST03';
const unfinished = 'PRACTICE-TEST04';
const mismatch = 'PRACTICE-TEST05';
const goodKey = 'test-valid-read-code';
const badKey = 'test-wrong-read-code';
const heldKey = 'test-delay-read-code';

async function navigate(page: Page, id: string, key: string): Promise<void> {
  await page.evaluate((hash) => { window.location.hash = hash; }, `#my-practice=${id}.${key}`);
}

type HistoryInput = { gameId: string; key?: string };
type HistoryResponse = { ok: boolean; payload?: ReturnType<typeof practiceArchive>; error?: string };
type Ack = (result: HistoryResponse) => void;

test.describe.configure({ mode: 'serial' });
let closeServer: () => Promise<void>;
let requests: HistoryInput[];
let rejected: Ack[];
let late: Ack[];

test.beforeAll(async () => {
  if (backend.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(backend.hostname) || !backend.port) {
    throw new Error('Practice history smoke test requires a dedicated local backend port');
  }
  const http = createServer((_req, res) => { res.writeHead(404); res.end(); });
  const sockets = new Server(http, { cors: { origin: true, credentials: true } });
  closeServer = () => new Promise((resolve) => sockets.close(resolve));
  sockets.on('connection', (socket) => {
    const owner = socket.handshake.auth.token === 'local-test-owner';
    socket.emit('auth:success', {
      user: { uid: owner ? 'local-owner' : 'local-guest', displayName: 'Test Visitor', provider: 'guest', createdAt: 1 },
    });
    socket.on('practice:history-list', (_input: unknown, ack: (result: unknown) => void) => {
      const archive = practiceArchive(own);
      ack({ ok: true, days: 30, maxGames: 50, games: owner ? [{
        gameId: own, endedAt: archive.endedAt, winner: archive.winner, humanSeat: 2,
        humanTeam: 'good', humanRole: 'loyal', knights: [], decisionCount: 1, flaggedCount: 0,
      }] : [] });
    });
    socket.on('practice:history-get', (input: HistoryInput, ack: Ack) => {
      requests.push(input);
      if (input.key === badKey) { rejected.push(ack); return; }
      if (input.key === heldKey) { late.push(ack); return; }
      if (owner && input.gameId === own && !input.key) {
        ack({ ok: true, payload: practiceArchive(own) });
        return;
      }
      if (input.key !== goodKey) { ack({ ok: false, error: 'Access denied by test backend' }); return; }
      if (input.gameId === shared) {
        const payload = practiceArchive(shared);
        payload.entries[0].detail.card = 'success'; // Still a failed quest.
        ack({ ok: true, payload });
        return;
      }
      if (input.gameId === mismatch) { ack({ ok: true, payload: practiceArchive(own) }); return; }
      if (input.gameId === legacy) {
        const { scoresheet: _oldGameHasNoSheet, ...old } = practiceArchive(legacy);
        ack({ ok: true, payload: old as ReturnType<typeof practiceArchive> });
        return;
      }
      if (input.gameId === unfinished) {
        const payload = practiceArchive(unfinished);
        ack({ ok: true, payload: { ...payload, winner: null } as unknown as typeof payload });
        return;
      }
      ack({ ok: false, error: 'Access denied by test backend' });
    });
  });
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(Number(backend.port), backend.hostname, resolve);
  });
});

test.afterAll(async () => { await closeServer?.(); });

test.beforeEach(async ({ page, baseURL }) => {
  requests = [];
  rejected = [];
  late = [];
  const front = new URL(baseURL ?? 'http://localhost:5173').origin;
  await page.route('**/*', async (route) => {
    const { origin } = new URL(route.request().url());
    if (origin === front || origin === backend.origin) await route.continue();
    else await route.abort();
  });
});

test('owner can open the list; a changed code blanks the current game and a late response cannot restore it', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('avalon_session_token', 'local-test-owner');
    localStorage.setItem('avalonpediatw-locale', 'zh-TW');
  });
  await page.goto('/#my-practice');
  await page.getByTestId('practice-history-item').click();
  const card = page.getByTestId('practice-history-observed-card');
  const game = page.getByTestId('practice-history-game');
  await expect(card).toHaveText(/第 2 局・第 5 次派隊.*0 家（紅方・奧伯倫）打出失敗牌/);
  await expect(card).not.toContainText(/Synthetic name|Untrusted|TEST01|read-code/);
  expect(requests).toContainEqual({ gameId: own });

  await navigate(page, own, badKey);
  await expect.poll(() => rejected.length).toBeGreaterThan(0);
  await expect(game).toHaveCount(0);
  rejected.splice(0).forEach((ack) => ack({ ok: false, error: 'Access denied by test backend' }));
  await expect(page.getByRole('alert')).toContainText('Access denied by test backend');
  await expect(card).toHaveCount(0);

  await navigate(page, own, heldKey);
  await expect.poll(() => late.length).toBeGreaterThan(0);
  await navigate(page, mismatch, goodKey);
  await expect(page.getByRole('alert')).toContainText('讀取的練習局與所選場次不符');
  late.splice(0).forEach((ack) => ack({ ok: true, payload: {
    ...practiceArchive(own), history: { ...practiceArchive(own).history, key: heldKey },
  } }));
  await expect(page.getByRole('alert')).toContainText('讀取的練習局與所選場次不符');
  await expect(game).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('avalon_practice_links'))).toBeNull();
});

test('shared archive is scoped to its game; no observed claim when legacy or unfinished', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => {
    localStorage.setItem('avalon_session_token', 'local-test-guest');
    localStorage.setItem('avalonpediatw-locale', 'en');
  });
  await page.goto(`/#my-practice=${shared}.${goodKey}`);
  const card = page.getByTestId('practice-history-observed-card');
  await expect(card).toContainText('Seat 0 (Evil · Oberon) played a success card.');
  await expect(card).toContainText('Source: the decision log from this finished practice game.');
  await expect(page).not.toHaveURL(/test-valid-read-code/);
  expect(requests).toContainEqual({ gameId: shared, key: goodKey });
  expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);

  await navigate(page, legacy, goodKey);
  await expect(card).toContainText('No individual quest card could be verified for this game.');
  await expect(card).not.toContainText(/played a|Source:/);
  await navigate(page, unfinished, goodKey);
  await expect.poll(() => requests.some((request) => request.gameId === unfinished)).toBe(true);
  await expect(page.getByTestId('practice-history-game')).toBeVisible();
  await expect(card).toHaveCount(0);
});
