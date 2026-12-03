// 2026-12-03：補上 GITHUB_ACCOUNTS_TOKEN（GitHub 登入的帳號庫）之後，模擬瓦存檔不能跟著換到帳號庫 repo。
import { describe, expect, it } from 'vitest';
import { pickSimBackend } from '../bots/simulation';
import { simStateRepoConfig } from '../bots/simulation/persist';

const sheet = { read: async () => null, write: async () => ({ ok: true as const, version: 'v1' }) };
const repo = simStateRepoConfig({ GITHUB_ACCOUNTS_TOKEN: 't', GITHUB_ACCOUNTS_REPO: 'o/r' });

describe('pickSimBackend', () => {
  it('prefers the private sheet even when the accounts repo token is set', () => {
    expect(repo).not.toBeNull();
    expect(pickSimBackend(sheet as never, repo)?.name).toBe('sheets');
  });
  it('falls back to the repo only when no sheet is configured', () => {
    expect(pickSimBackend(null, repo)?.name).toBe('github');
  });
  it('keeps exercises in memory only when neither exists', () => {
    expect(pickSimBackend(null, null)).toBeNull();
  });
});
