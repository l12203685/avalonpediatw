import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 帳號庫健康檢查（站長 2026-12-02「我點登入後畫面沒有顯示我登入的狀態」）：
 * 登入失敗只會回「自動建立帳號失敗」，/api/health/deep 要能看出是 repo 不在、repo 是空的，還是寫入被拒。
 */

type Mod = typeof import('../services/githubAuthAccounts');

function res(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function load(env: Record<string, string>): Promise<Mod> {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return import('../services/githubAuthAccounts');
}

const CONFIGURED = { GITHUB_ACCOUNTS_TOKEN: 'test-token', GITHUB_ACCOUNTS_REPO: 'owner/accounts' };

describe('probeGitHubAccountsStore', () => {
  beforeEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('沒設定 → not configured', async () => {
    const mod = await load({ GITHUB_ACCOUNTS_TOKEN: '', GITHUB_ACCOUNTS_REPO: '' });
    await expect(mod.probeGitHubAccountsStore(vi.fn())).rejects.toThrow('not configured');
  });

  it('repo 讀不到（404）→ repo missing or token has no access', async () => {
    const mod = await load(CONFIGURED);
    const f = vi.fn().mockResolvedValueOnce(res(404));
    await expect(mod.probeGitHubAccountsStore(f as unknown as typeof fetch)).rejects.toThrow(/repo not reachable \(HTTP 404\)/);
  });

  it('空 repo（commits 409）→ 要先放一個 commit', async () => {
    const mod = await load(CONFIGURED);
    const f = vi.fn().mockResolvedValueOnce(res(200)).mockResolvedValueOnce(res(409));
    await expect(mod.probeGitHubAccountsStore(f as unknown as typeof fetch)).rejects.toThrow(/repo is empty/);
  });

  it('repo 正常、沒失敗過 → 通過；錯誤訊息不含權杖', async () => {
    const mod = await load(CONFIGURED);
    const f = vi.fn().mockResolvedValueOnce(res(200)).mockResolvedValueOnce(res(200, []));
    await expect(mod.probeGitHubAccountsStore(f as unknown as typeof fetch)).resolves.toBeUndefined();
  });

  it('寫入被拒（403）會被記下來，健康檢查指出權杖缺 Contents 寫入；之後寫入成功就清掉', async () => {
    const mod = await load(CONFIGURED);
    // 第一次 GitHub 登入：查索引 404（沒有）→ 查帳號檔 404 → 建帳號檔 PUT 403
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(res(404))
      .mockResolvedValueOnce(res(404))
      .mockResolvedValue(res(403));
    vi.stubGlobal('fetch', fetchMock);
    const out = await mod.loginOrRegisterWithGitHub({ id: 123, login: 'someone', verifiedEmail: 'a@example.com', displayName: 'someone' });
    expect(out.ok).toBe(false);
    const failure = mod.lastAccountsStoreFailure();
    expect(failure?.op).toBe('write');
    expect(failure?.status).toBe(403);

    const probeFetch = vi.fn().mockResolvedValueOnce(res(200)).mockResolvedValueOnce(res(200, []));
    const err = await mod.probeGitHubAccountsStore(probeFetch as unknown as typeof fetch).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/last write failed HTTP 403/);
    expect((err as Error).message).toMatch(/Contents: Read and write/);
    expect((err as Error).message).not.toContain('test-token');
    mod.resetAccountsStoreFailureForTests();
  });
});
