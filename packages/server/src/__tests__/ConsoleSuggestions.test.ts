/**
 * 網站「百科主控台」的意見（services/consoleSuggestions.ts、routes/consoleSuggestions.ts）。
 * 確認：任何人都能送、送的是意見（`站長裁定：` 拿掉、貼到 GitHub 的第一行固定是「網站意見」）；長度、連結、HTML 擋掉；
 * 座位寫錯只收局號與座位；觀念卡別處改過就 409；存在伺服器暫存（加密）、重啟讀回來；有權杖才留言到 Issue。
 * 不連網路：試算表、GitHub 都是假的；內容是編的。
 */
import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { deriveLiveStateKey, LiveStateStore, type LiveStateSheets } from '../services/liveStateStore';
import type { CellValue, SheetTab } from '../bots/digest/sheets';
import { SuggestionStore, githubCommentBody, type ConceptText } from '../services/consoleSuggestions';
import { createConsoleRouter } from '../routes/consoleSuggestions';

class FakeSheets implements LiveStateSheets {
  tabs: SheetTab[] = [];
  rows = new Map<number, CellValue[]>();
  async listTabs(): Promise<SheetTab[]> { return this.tabs; }
  async addTab(title: string): Promise<number> { this.tabs.push({ sheetId: 1, title, index: 0 }); return 1; }
  async readValues(range: string): Promise<unknown[][]> {
    const row = this.rows.get(Number(/!A(\d+)/.exec(range)?.[1]));
    return row ? [[...row]] : [];
  }
  async updateValues(range: string, values: CellValue[][]): Promise<void> { this.rows.set(Number(/!A(\d+)/.exec(range)?.[1]), [...values[0]]); }
}

const CARD: ConceptText = { 情境: '情境一', 觀念: '觀念一', 應用: '應用一' };
const concept = (id: string): ConceptText | null => (id === 'w1-test' ? CARD : null);
const NOW = Date.UTC(2026, 11, 2, 4, 0);

function app(store: SuggestionStore): express.Express {
  const a = express();
  a.use(express.json());
  a.use('/api/console', createConsoleRouter({ store: () => store, disableRateLimit: true }));
  return a;
}

describe('意見', () => {
  it('任何人都能送；開頭的「站長裁定：」拿掉；公開清單不帶去重鍵', async () => {
    const store = new SuggestionStore({ currentConcept: concept, now: () => NOW, env: {} });
    const res = await request(app(store)).post('/api/console/suggestions')
      .send({ target: { kind: 'issue', issue: 304 }, text: '站長裁定：選 A\n理由', clientId: 'c1' });
    expect(res.status).toBe(201);
    expect(res.body.suggestion).toMatchObject({ target: { kind: 'issue', issue: 304 }, text: '選 A\n理由', status: 'queued' });
    expect(res.body.suggestion.clientId).toBeUndefined();
    // 同一個 clientId 再送一次只留一則
    await request(app(store)).post('/api/console/suggestions').send({ target: { kind: 'issue', issue: 304 }, text: '選 A\n理由', clientId: 'c1' });
    const list = await request(app(store)).get('/api/console/suggestions');
    expect(list.body).toMatchObject({ store: 'memory', issuePosting: false });
    expect(list.body.suggestions).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain('c1');
  });

  it.each([
    [{ kind: 'issue', issue: 1 }, 'x'.repeat(2001), 'too_long'],
    [{ kind: 'issue', issue: 1 }, '看 https://spam.example', 'link'],
    [{ kind: 'issue', issue: 1 }, '<script>alert(1)</script>', 'html'],
    [{ kind: 'issue', issue: 1 }, '   ', 'empty'],
    [{ kind: 'issue', issue: 0 }, '好', 'bad_target'],
    [{ kind: 'game', gameId: '../S1', action: 'retype' }, '好', 'bad_target'],
    [{ kind: 'game', gameId: 'S100', action: 'same' }, '好', 'bad_target'],
    [{ kind: 'game', gameId: 'S100', action: 'nuke' }, '好', 'bad_target'],
    [{ kind: 'nope' }, '好', 'bad_target'],
  ])('擋掉不合格的 %j', async (target, text, code) => {
    const store = new SuggestionStore({ currentConcept: concept, env: {} });
    const res = await request(app(store)).post('/api/console/suggestions').send({ target, text });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe(code);
    expect(store.list()).toHaveLength(0);
  });

  it('座位寫錯只收局號與座位，打的字不收', async () => {
    const store = new SuggestionStore({ currentConcept: concept, env: {} });
    const res = await request(app(store)).post('/api/console/suggestions').send({
      target: { kind: 'game', gameId: 'S100', action: 'seat', seat: 10, otherId: 'S200', otherSeat: 3 }, text: '某某某才對',
    });
    expect(res.status).toBe(201);
    expect(res.body.suggestion.text).toBe('動作：座位寫錯（S100）；座位：0家；其實是 S200 的 3家那位');
    const bad = await request(app(store)).post('/api/console/suggestions').send({ target: { kind: 'game', gameId: 'S100', action: 'seat' }, text: '' });
    expect(bad.status).toBe(400);
  });

  it('觀念卡：別處改過就 409（帶被改的欄位）；沒改不收', async () => {
    const store = new SuggestionStore({ currentConcept: concept, env: {} });
    const next = { ...CARD, 應用: '應用二' };
    const ok = await request(app(store)).post('/api/console/suggestions').send({ target: { kind: 'concept', conceptId: 'w1-test', base: CARD, next }, text: '改：應用' });
    expect(ok.status).toBe(201);
    const stale = await request(app(store)).post('/api/console/suggestions').send({ target: { kind: 'concept', conceptId: 'w1-test', base: { ...CARD, 觀念: '舊的' }, next }, text: '改' });
    expect(stale.status).toBe(409);
    expect(stale.body.fields).toEqual(['觀念']);
    const same = await request(app(store)).post('/api/console/suggestions').send({ target: { kind: 'concept', conceptId: 'w1-test', base: CARD, next: CARD }, text: '改' });
    expect(same.body.code).toBe('unchanged');
    const missing = await request(app(store)).post('/api/console/suggestions').send({ target: { kind: 'concept', conceptId: 'w9-none', base: CARD, next }, text: '改' });
    expect(missing.status).toBe(400);
  });

  it('存在伺服器暫存（加密），換一台伺服器讀得回來', async () => {
    const sheets = new FakeSheets();
    const key = deriveLiveStateKey('test-secret');
    const a = new SuggestionStore({ live: new LiveStateStore(sheets, key), currentConcept: concept, env: {} });
    await a.add({ target: { kind: 'general' }, text: '網站很好用' });
    expect([...sheets.rows.values()].flat().join('|')).not.toContain('網站很好用');
    expect(sheets.rows.get(4)?.[0]).toBe('suggest');
    const b = new SuggestionStore({ live: new LiveStateStore(sheets, key), currentConcept: concept, env: {} });
    await b.ready();
    expect(b.store).toBe('sheet');
    expect(b.list().map((s) => s.text)).toEqual(['網站很好用']);
  });

  it('有權杖時對 Issue 的意見留言到 GitHub；第一行是「網站意見」、內文引用、@ 不通知人', async () => {
    const calls: { url: string; body: string }[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: String(init?.body) });
      return new Response(JSON.stringify({ html_url: 'https://github.com/o/r/issues/304#issuecomment-1' }), { status: 201 });
    }) as unknown as typeof fetch;
    const store = new SuggestionStore({ currentConcept: concept, now: () => NOW, env: { CONSOLE_FEEDBACK_GITHUB_TOKEN: 't' }, fetchImpl });
    const s = await store.add({ target: { kind: 'issue', issue: 304 }, text: '站長裁定：選 A @someone' });
    expect(s).toMatchObject({ status: 'posted', commentUrl: 'https://github.com/o/r/issues/304#issuecomment-1' });
    expect(calls[0].url).toBe('https://api.github.com/repos/l12203685/avalonpediatw/issues/304/comments');
    const body = JSON.parse(calls[0].body).body as string;
    expect(body.split('\n')[0]).toBe('網站意見（任何人都能從百科網站送出，不是站長裁定）：');
    expect(body).toContain('> 選 A ＠someone');
    expect(body).not.toMatch(/^站長裁定/m);
    // 牌譜、一般意見不留言（排進待處理）
    await store.add({ target: { kind: 'general' }, text: '好' });
    expect(calls).toHaveLength(1);
  });

  it('GitHub 留言失敗就排進待處理', async () => {
    const fetchImpl = (async () => new Response('{}', { status: 403 })) as unknown as typeof fetch;
    const store = new SuggestionStore({ currentConcept: concept, env: { CONSOLE_FEEDBACK_GITHUB_TOKEN: 't' }, fetchImpl, logger: { warn: () => undefined } });
    const s = await store.add({ target: { kind: 'issue', issue: 5 }, text: '好' });
    expect(s.status).toBe('queued');
    expect(store.counts.postFailed).toBe(1);
  });

  it('留言內文多行都引用', () => {
    const body = githubCommentBody({ id: 's_1', target: { kind: 'general' }, text: 'a\nb', createdAt: '', status: 'queued' }, new Date(NOW));
    expect(body).toContain('> a\n> b');
  });
});
