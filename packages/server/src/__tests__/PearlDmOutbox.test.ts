import { describe, it, expect } from 'vitest';
import { PearlDmOutbox, aiOf, branchOf, composeReply, isPrivate, maskSecrets, plainReply, DM_ANSWERED, DM_TIMED_OUT } from '../bots/pearl/outbox';

const WEBAPP = 'https://script.google.com/macros/s/AKfy-test_1/exec';
const NONCE = 'a'.repeat(48);
const NOW = Date.parse('2026-12-22T14:00:00+08:00');

class FakeSheets {
  log: unknown[][] = [
    ['2026-12-22 13:00:00', '20261222_130000.dm', '1300', NONCE, '已存', 'hash', '', '', '20261222T1300_dc_私訊指令.md'],
    ['2026-12-22 13:05:00', '20261222_130500.txt', 't1', 'b'.repeat(48), '已存', 'x', '', '', 'other.md'],
  ];
  updates: Array<{ range: string; values: unknown[][] }> = [];
  async readValues(range: string) {
    if (range.includes('語音設定')) return [['webapp_url', WEBAPP], ['ledger_hidden_types', 'Secret']];
    if (range.includes('語音紀錄')) return this.log;
    return [];
  }
  async updateValues(range: string, values: unknown[][]) {
    this.updates.push({ range, values });
  }
}

function fetchWith(reports: unknown[]) {
  const calls: unknown[] = [];
  const impl = (async (url: string, init?: { body?: string }) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify({ ok: true, reports }), { status: 200 });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe('dm outbox helpers', () => {
  it('names the AI from the report file and reads the branch', () => {
    expect(aiOf('20261222T1300_dc_私訊指令_四季_回報_Codex.md').name).toBe('Codex');
    expect(aiOf('x_四季_回報_antigravity.md').name).toBe('Antigravity');
    expect(aiOf('x_四季_回報_claude_code.md').name).toBe('Claude Code');
    expect(branchOf('分支: 阿瓦隆\n內容')).toBe('阿瓦隆');
    expect(branchOf('沒寫')).toBe('四季');
  });

  it('masks secrets and hides private topics', () => {
    expect(maskSecrets('金鑰: sk-abcdefghijklmnopqrstuv')).not.toContain('sk-abc');
    expect(maskSecrets('密碼：hunter2')).toBe('密碼：[已遮蔽]');
    expect(isPrivate('Secret 這個月 1200', ['Secret'])).toBe(true);
    expect(isPrivate('在家狀態更新', [])).toBe(true);
    expect(isPrivate('週報做好了', [])).toBe(false);
  });

  it('merges two reports into one message with a plain header and capped length', () => {
    const long = 'x'.repeat(5000);
    const m = composeReply([{ name: 'a_四季_回報_Codex.md', text: long }, { name: 'a_四季_回報_AG.md', text: '分支: 阿瓦隆\n好了' }], [], 'https://srv.test');
    expect(m.content).toBe('[Codex][四季] [Antigravity][阿瓦隆]');
    expect(m.embeds).toHaveLength(2);
    expect(m.embeds[0].author.icon_url).toBe('https://srv.test/pearl-icons/codex.png');
    const total = m.content.length + m.embeds.reduce((n, e) => n + e.description.length, 0);
    expect(total).toBeLessThanOrEqual(2000);
    expect(m.embeds[0].description).toContain('全文在收件匣');
    expect(plainReply(m).startsWith('[Codex][四季]')).toBe(true);
  });
});

describe('PearlDmOutbox', () => {
  it('does no network when nothing is pending', async () => {
    const sheets = new FakeSheets();
    sheets.log = [];
    const { impl, calls } = fetchWith([]);
    const o = new PearlDmOutbox({ sheets, send: async () => true, iconBase: '', fetchImpl: impl, now: () => NOW });
    await o.tick();
    expect(calls).toEqual([]);
  });

  it('skips direct messages the filter marked as not a command', async () => {
    const sheets = new FakeSheets();
    sheets.log = [
      ['2026-12-22 13:00:00', '20261222_130000.dm', '1300', NONCE, '已存', 'hash', '', '', '20261222T1300_dc_私訊指令_非指令.md'],
      ['2026-12-22 13:01:00', '20261222_130100.dm', '1301', 'c'.repeat(48), '已存', 'hash', '', '', '20261222T1301_dc_私訊指令_他人待辦-2.md'],
    ];
    const { impl, calls } = fetchWith([]);
    const o = new PearlDmOutbox({ sheets, send: async () => true, iconBase: '', fetchImpl: impl, now: () => NOW });
    await o.tick();
    expect(calls).toEqual([]);
    expect(o.snapshot()).toMatchObject({ pending: 0 });
  });

  it('reads Codex and Antigravity report names', () => {
    expect(aiOf('20261222T1530_dc_私訊指令_四季_回報_codex.md').name).toBe('Codex');
    expect(aiOf('20261222T1530_dc_私訊指令-2_四季_回報_antigravity.md').name).toBe('Antigravity');
  });

  it('replies once when a report arrives and marks the row', async () => {
    const sheets = new FakeSheets();
    const sent: unknown[] = [];
    const { impl, calls } = fetchWith([{ name: '20261222T1300_dc_私訊指令_四季_回報_Codex.md', text: '做好了' }]);
    const o = new PearlDmOutbox({ sheets, send: async (m) => (sent.push(m), true), iconBase: '', fetchImpl: impl, now: () => NOW });
    await o.tick();
    await o.tick();
    expect(calls).toHaveLength(1);
    expect((calls[0] as { body: { kind: string; nonce: string } }).body).toMatchObject({ kind: 'outbox', nonce: NONCE });
    expect(sent).toHaveLength(1);
    expect(sheets.updates).toEqual([{ range: "'語音紀錄'!E2", values: [[DM_ANSWERED]] }]);
    expect(o.snapshot()).toMatchObject({ replied: 1, pending: 0 });
  });

  it('gives up after 24 hours with one short note', async () => {
    const sheets = new FakeSheets();
    const sent: Array<{ content: string }> = [];
    const { impl } = fetchWith([]);
    const o = new PearlDmOutbox({ sheets, send: async (m) => (sent.push(m), true), iconBase: '', fetchImpl: impl, now: () => NOW + 25 * 3600_000 });
    await o.tick();
    expect(sent).toHaveLength(1);
    expect(sent[0].content).toContain('還沒做完');
    expect(sheets.updates[0].values).toEqual([[DM_TIMED_OUT]]);
  });
});
