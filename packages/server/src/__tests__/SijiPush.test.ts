import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  __resetSijiForTests,
  parseSijiTime,
  sijiStatus,
  sijiText,
  SijiPush,
  startSijiPush,
  SIJI_TAB,
  S_BAD_TIME,
  S_CAPPED,
  S_EXPIRED,
  S_SENT,
  type SijiSheets,
} from '../bots/siji';

const OWNER = `U${'a'.repeat(32)}`;
const NOON = Date.parse('2026-12-22T12:14:00+08:00');

class FakeSheets implements SijiSheets {
  data = new Map<string, unknown[][]>([['語音設定', [['owner_line_user_id', OWNER]]]]);
  log: string[] = [];
  private parse(range: string) {
    const m = range.match(/^'(.+)'!([A-Z])(\d+)/)!;
    return { tab: m[1], col: m[2].charCodeAt(0) - 65, row: Number(m[3]) - 1 };
  }
  async listTabs() {
    return [...this.data.keys()].map((title) => ({ title }));
  }
  async addTab(title: string) {
    this.data.set(title, []);
    return 1;
  }
  async readValues(range: string) {
    const { tab, row } = this.parse(range);
    return (this.data.get(tab) ?? []).slice(row).map((r) => [...r]);
  }
  async updateValues(range: string, values: unknown[][]) {
    const { tab, col, row } = this.parse(range);
    const rows = this.data.get(tab)!;
    values.forEach((v, i) => {
      const r = (rows[row + i] ??= []);
      v.forEach((c, j) => (r[col + j] = c));
    });
    if (tab === SIJI_TAB && col === 2) this.log.push(`mark ${String(values[0][0])}`);
  }
}

function setup(o: { pushStatus?: Array<number | 'network'>; profile?: number; info?: number; userId?: string } = {}) {
  const sheets = new FakeSheets();
  let now = NOON;
  const pushes: Array<{ to: string; text: string; key: string }> = [];
  const statuses = [...(o.pushStatus ?? [])];
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace('https://api.line.me', '');
    calls.push(path);
    const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
    if (path === '/v2/bot/info') return json(o.info ?? 200);
    if (path.startsWith('/v2/bot/profile/')) return json(o.profile ?? 200);
    if (path === '/v2/bot/message/quota') return json(200, { type: 'limited', value: 200 });
    if (path === '/v2/bot/message/quota/consumption') return json(200, { totalUsage: 7 });
    const body = JSON.parse(String(init!.body));
    sheets.log.push('push');
    pushes.push({ to: body.to, text: body.messages[0].text, key: (init!.headers as Record<string, string>)['X-Line-Retry-Key'] });
    const st = statuses.shift() ?? 200;
    if (st === 'network') throw new Error('x');
    return json(st);
  }) as unknown as typeof fetch;
  const push = new SijiPush({ sheets, token: 't', userId: o.userId, fetchImpl, now: () => now, sleep: async () => undefined });
  const add = (time: string, text: string, status = '') => {
    if (!sheets.data.has(SIJI_TAB)) sheets.data.set(SIJI_TAB, [['h']]);
    sheets.data.get(SIJI_TAB)!.push([time, text, status]);
  };
  const statusOf = (i: number) => sheets.data.get(SIJI_TAB)![i + 1][2];
  return { sheets, push, pushes, calls, add, statusOf, advance: (ms: number) => (now += ms) };
}

afterEach(() => __resetSijiForTests());

describe('parseSijiTime / sijiText', () => {
  it('reads the formats as Taipei time and rejects the rest', () => {
    const want = Date.parse('2026-12-22T12:13:00+08:00');
    for (const t of ['20261222T1213', '2026-12-22 12:13', '2026/12/22 12:13:05', ' 20261222T1213 ']) expect(parseSijiTime(t)).toBe(want);
    for (const t of ['', '12:13', '20261399T1213', '20260230T1213', 'soon']) expect(parseSijiTime(t)).toBeNull();
  });
  it('drops the leading tag only and caps the length', () => {
    expect(sijiText('[四季] 早')).toBe('早');
    expect(sijiText('【四季】早 [四季]')).toBe('早 [四季]');
    expect(sijiText('字'.repeat(1500))).toHaveLength(1000);
  });
});

describe('SijiPush', () => {
  it('creates the tab, then pushes a new row once to the owner from the config tab', async () => {
    const t = setup();
    await t.push.tick();
    expect(t.sheets.data.get(SIJI_TAB)![0][1]).toBe('內容');
    t.add('20261222T1213', '[四季] 午餐吃了沒');
    await t.push.tick();
    await t.push.tick();
    expect(t.pushes.map((p) => [p.to, p.text])).toEqual([[OWNER, '午餐吃了沒']]);
    expect(t.statusOf(0)).toBe(S_SENT);
    expect(t.push.stats).toMatchObject({ sent: 1, friend: true, token: 'ok', quota: { limit: 200, used: 7 } });
  });

  it('marks the row before pushing', async () => {
    const t = setup();
    t.add('20261222T1213', 'a');
    await t.push.tick();
    expect(t.sheets.log).toEqual([`mark ${S_SENT}`, 'push']);
  });

  it('does not send stale, future or unreadable rows, nor empty ones', async () => {
    const t = setup();
    t.add('20261222T0900', 'old');
    t.add('20261222T1800', 'future');
    t.add('noon', 'bad');
    t.add('20261222T1213', '');
    await t.push.tick();
    expect(t.pushes).toHaveLength(0);
    expect([0, 1, 2, 3].map(t.statusOf)).toEqual([S_EXPIRED, S_BAD_TIME, S_BAD_TIME, '']);
  });

  it('stops at the daily cap, counting rows already sent today', async () => {
    const t = setup();
    for (let i = 0; i < 4; i++) t.add('20261222T1000', 'x', S_SENT);
    t.add('20261221T2213', 'x', S_SENT);
    t.add('20261222T1213', 'a');
    t.add('20261222T1213', 'b');
    await t.push.tick();
    expect(t.pushes.map((p) => p.text)).toEqual(['a']);
    expect(t.statusOf(6)).toBe(S_CAPPED);
  });

  it('retries a lost connection with the same key; 409 then means delivered', async () => {
    const t = setup({ pushStatus: ['network', 409] });
    t.add('20261222T1213', 'a');
    await t.push.tick();
    expect(t.pushes).toHaveLength(2);
    expect(t.pushes[0].key).toBe(t.pushes[1].key);
    expect(t.statusOf(0)).toBe(S_SENT);
  });

  it('records a refused push and does not try it again', async () => {
    const t = setup({ pushStatus: [429] });
    t.add('20261222T1213', 'a');
    await t.push.tick();
    await t.push.tick();
    expect(t.pushes).toHaveLength(1);
    expect(t.statusOf(0)).toBe('失敗 429');
    expect(t.push.stats).toMatchObject({ failed: 1, sent: 0, lastError: 'push 429' });
  });

  it('waits while the owner is not a friend, rechecking every 5 minutes', async () => {
    const o = { profile: 404 };
    const t = setup(o);
    t.add('20261222T1213', 'a');
    await t.push.tick();
    expect(t.push.stats.friend).toBe(false);
    o.profile = 200;
    t.advance(60_000);
    await t.push.tick();
    expect(t.pushes).toHaveLength(0);
    t.advance(5 * 60_000);
    await t.push.tick();
    expect(t.pushes).toHaveLength(1);
  });

  it('sends nothing with a bad token', async () => {
    const t = setup({ info: 401 });
    t.add('20261222T1213', 'a');
    await t.push.tick();
    expect(t.push.stats.token).toBe('401');
    expect(t.calls).toEqual(['/v2/bot/info']);
    expect(t.statusOf(0)).toBe('');
  });

  it('prefers SIJI_LINE_USER_ID over the config tab', async () => {
    const id = `U${'b'.repeat(32)}`;
    const t = setup({ userId: id });
    t.add('20261222T1213', 'a');
    await t.push.tick();
    expect(t.pushes[0].to).toBe(id);
  });
});

describe('startSijiPush', () => {
  it('does nothing without a token', () => {
    const fetchImpl = vi.fn();
    expect(startSijiPush({ PEARL_LOG_SHEET_ID: 'x' }, { fetchImpl: fetchImpl as unknown as typeof fetch })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(sijiStatus().enabled).toBe(false);
  });
  it('reports why the sheet is not available', () => {
    expect(startSijiPush({ SIJI_LINE_CHANNEL_ACCESS_TOKEN: 't', PEARL_LOG_SHEET_ID: 'x' }, { schedule: false })).toBeNull();
    expect(sijiStatus()).toMatchObject({ enabled: false, sheet: 'no-credentials' });
  });
});
