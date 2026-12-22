import { describe, it, expect } from 'vitest';
import { PearlExtras, detectStatus, homeState, homePerson, HOME_TAB } from '../bots/pearl/extras';
import { setPearlMembers } from '../bots/pearl/settings';
import { SAMPLE_MEMBERS } from './fixtures/pearlMembers';

setPearlMembers(SAMPLE_MEMBERS);


const T0 = Date.parse('2026-12-22T08:00:00+08:00');

class FakeSheets {
  data = new Map<string, unknown[][]>();
  updates = 0;
  private tab(range: string): string {
    return range.match(/^'((?:[^']|'')+)'!/)![1].replace(/''/g, "'");
  }
  private rowOf(range: string): number {
    const m = range.match(/![A-Z]+(\d+)/);
    return m ? Number(m[1]) : 1;
  }
  async listTabs() {
    return [...this.data.keys()].map((title) => ({ title }));
  }
  async addTab(title: string) {
    this.data.set(title, []);
    return this.data.size;
  }
  async readValues(range: string) {
    return (this.data.get(this.tab(range)) ?? []).slice(this.rowOf(range) - 1);
  }
  async updateValues(range: string, values: unknown[][]) {
    const rows = this.data.get(this.tab(range))!;
    const r = this.rowOf(range) - 1;
    values.forEach((v, i) => (rows[r + i] = [...v]));
    if (this.tab(range) === HOME_TAB && r > 0) this.updates++;
  }
  async appendValues(range: string, values: unknown[][]) {
    const rows = this.data.get(this.tab(range))!;
    rows.push(...values.map((v) => [...v]));
  }
}

describe('在家狀態', () => {
  it('maps statuses', () => {
    expect(detectStatus('上班了')).toBe('上班');
    expect(homeState('到家')).toBe('在家');
    expect(homeState('出門')).toBe('外出');
    expect(homeState('上班')).toBe('外出');
    expect(homeState('下班')).toBe('外出');
    expect(homeState('起床')).toBe('不明');
    expect(homePerson('明')).toBe('小明');
    expect(homePerson('華')).toBe('小華');
    expect(homePerson(null)).toBe('不明');
  });

  it('one row per person, updated only on change', async () => {
    const sheets = new FakeSheets();
    let now = T0;
    const x = new PearlExtras({ sheets, now: () => now });
    const say = (text: string, who: string | null) => x.handle({ platform: 'LINE', text, speaker: 'S', who, at: now });
    await say('出門了', '明');
    await say('到家了', '華');
    let home = sheets.data.get(HOME_TAB)!;
    expect(home[0]).toEqual(['人', '狀態', '更新時間(+08)']);
    expect(home.slice(1).map((r) => r.slice(0, 2))).toEqual([['小明', '外出'], ['小華', '在家']]);
    now += 3600_000;
    await say('下班了', '明'); // 還是外出 → 不改
    expect(sheets.updates).toBe(0);
    await say('到家囉', '明');
    home = sheets.data.get(HOME_TAB)!;
    expect(home).toHaveLength(3);
    expect(home[1].slice(0, 2)).toEqual(['小明', '在家']);
    expect(String(home[1][2])).toContain('09:00');
    expect(sheets.updates).toBe(1);
    await say('出門了', null);
    expect(sheets.data.get(HOME_TAB)!.at(-1)!.slice(0, 2)).toEqual(['不明', '外出']);
  });

  it('snapshot carries no presence', async () => {
    const sheets = new FakeSheets();
    const x = new PearlExtras({ sheets, now: () => T0 });
    await x.handle({ platform: 'LINE', text: '到家了', speaker: 'S', who: '明', at: T0 });
    expect(JSON.stringify(x.snapshot())).not.toMatch(/在家|外出|小明/);
  });
});

describe('在家狀態檔', () => {
  it('builds json with both people', async () => {
    const { buildHomeJson } = await import('../bots/pearl/homefile');
    const j = JSON.parse(buildHomeJson([['小明', '外出', '2026-12-22 09:00:00'], ['不明', '外出', 'x']], '2026-12-22 08:00:00'));
    expect(j).toEqual({ 小明: { 狀態: '外出', 更新時間: '2026-12-22 09:00:00' }, 小華: { 狀態: '不明', 更新時間: '2026-12-22 08:00:00' } });
  });

  it('patches the configured file only when content changes', async () => {
    const { HomeStatusFile } = await import('../bots/pearl/homefile');
    const { generateKeyPairSync } = await import('crypto');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
    const calls: Array<{ url: string; body?: unknown }> = [];
    const fetchImpl = (async (url: string, init?: { body?: unknown }) => {
      calls.push({ url, body: init?.body });
      if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { status: 200 });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const sheets = { readValues: async () => [['home_status_file_id', 'abcdefghijklmnopqrstuvwxyz']] };
    const f = new HomeStatusFile({ sheets, credentials: { client_email: 'x@y', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }, fetchImpl });
    expect(await f.write([['小明', '在家', 't1']], 't0')).toBe('ok');
    expect(await f.write([['小明', '在家', 't1']], 't0')).toBe('ok');
    const patches = calls.filter((c) => c.url.includes('/upload/drive/v3/files/abcdefghijklmnopqrstuvwxyz'));
    expect(patches).toHaveLength(1);
    expect(String(patches[0].body)).toContain('在家');
    expect(f.snapshot()).toEqual({ probe: null, writes: 1, lastError: null });
  });

  it('does nothing without a configured id', async () => {
    const { HomeStatusFile } = await import('../bots/pearl/homefile');
    const f = new HomeStatusFile({ sheets: { readValues: async () => [] }, credentials: { client_email: 'x', private_key: 'k' }, fetchImpl: (async () => { throw new Error('no'); }) as unknown as typeof fetch });
    expect(await f.write([], 't0')).toBe('skipped');
  });
});
