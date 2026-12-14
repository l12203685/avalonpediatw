import { describe, expect, it } from 'vitest';
import { REQUIRED_SCOPES, ThreadsApi, cleanToken, describeTokenShape, type FetchLike } from '../bots/threads/publish/threadsApi';
import { InstagramApi } from '../bots/threads/publish/instagramApi';
import { verifyTokens, type ThreadsTokenApi } from '../bots/threads/publish/verifyTokens';

const TOK = 'THAAabcDEF123456789xyz';
const IG = 'IGAAqwertyUIOP0987654';

/** 記下每個網址的 access_token／input_token，回 200 或指定的錯誤。 */
function recorder(respond: (url: URL) => { status: number; body: unknown } = () => ({ status: 200, body: { id: '1' } })) {
  const seen: URL[] = [];
  const fetch: FetchLike = async (u) => {
    const url = new URL(u);
    seen.push(url);
    const r = respond(url);
    return { ok: r.status < 400, status: r.status, text: async () => JSON.stringify(r.body) };
  };
  return { seen, fetch };
}

describe('cleanToken（secrets 貼上時多出來的空白、換行、引號、Bearer）', () => {
  it('strips surrounding whitespace, newlines, quotes and a Bearer prefix; leaves a clean token alone', () => {
    expect(cleanToken(TOK)).toBe(TOK);
    expect(cleanToken(`${TOK}\n`)).toBe(TOK);
    expect(cleanToken(`  ${TOK}\r\n`)).toBe(TOK);
    expect(cleanToken(`"${TOK}"`)).toBe(TOK);
    expect(cleanToken(`'${TOK}'\n`)).toBe(TOK);
    expect(cleanToken(`Bearer ${TOK}`)).toBe(TOK);
    expect(cleanToken(` "Bearer ${TOK}" `)).toBe(TOK);
    expect(cleanToken(`THAAabc\nDEF123456789xyz`)).toBe(TOK);
    expect(cleanToken('')).toBe('');
  });
});

describe('describeTokenShape（只講形狀，不印權杖）', () => {
  it('reports length, the 4-char type prefix and whitespace/quotes, never the token itself', () => {
    const line = describeTokenShape('Threads', `"${TOK}"\n`);
    expect(line).toContain(`長度 ${TOK.length + 3}`);
    expect(line).toContain(`整理後 ${TOK.length}`);
    expect(line).toContain('THAA');
    expect(line).toContain('Threads 使用者權杖');
    expect(line).toMatch(/有空白或換行/);
    expect(line).toMatch(/有引號/);
    expect(line).not.toContain(TOK);
    expect(line).not.toContain(TOK.slice(4, 10));
  });

  it('names the token type by its prefix (an EAA token is a Facebook-login token, not for graph.instagram.com)', () => {
    expect(describeTokenShape('Instagram', IG)).toContain('Instagram 登入權杖');
    expect(describeTokenShape('Instagram', 'EAAGabcdefghijklmnop')).toMatch(/Facebook/);
    expect(describeTokenShape('Instagram', IG)).toMatch(/沒有空白或換行/);
    expect(describeTokenShape('Instagram', IG)).toMatch(/沒有引號/);
    const odd = describeTokenShape('Threads', '!@#$secret-ish');
    expect(odd).not.toContain('!@#$');
    expect(odd).not.toContain('secret');
  });
});

describe('API clients send the cleaned token', () => {
  it('Threads: /me and debug_token use the trimmed token (access_token and input_token)', async () => {
    const { seen, fetch } = recorder((url) =>
      url.pathname.endsWith('/debug_token') ? { status: 200, body: { data: { is_valid: true, scopes: [...REQUIRED_SCOPES], expires_at: 2_000_000_000 } } } : { status: 200, body: { id: '1' } },
    );
    const api = new ThreadsApi({ token: `"${TOK}"\n`, userId: 'me', fetch, sleep: async () => {}, backoff: [] });
    await api.me();
    expect(await api.tokenInfo()).toMatchObject({ valid: true });
    for (const url of seen) expect(url.searchParams.get('access_token')).toBe(TOK);
    expect(seen.find((u) => u.pathname.endsWith('/debug_token'))?.searchParams.get('input_token')).toBe(TOK);
  });

  it('Instagram: /me uses the trimmed token', async () => {
    const { seen, fetch } = recorder();
    const api = new InstagramApi({ token: ` ${IG}\n`, userId: 'me', fetch, sleep: async () => {}, backoff: [] });
    await api.me();
    expect(seen[0].searchParams.get('access_token')).toBe(IG);
  });

  it('error messages hide the cleaned token too', async () => {
    const { fetch } = recorder((url) => ({ status: 400, body: { error: { message: `bad ${url.searchParams.get('access_token')}` } } }));
    const api = new InstagramApi({ token: `"${IG}"`, userId: 'me', fetch, sleep: async () => {}, backoff: [] });
    const err = await api.me().catch((e: Error) => e);
    expect(String(err)).not.toContain(IG);
  });
});

describe('debug_token failure is no longer silent', () => {
  it('keeps the (redacted) debug_token error instead of only returning null', async () => {
    const { fetch } = recorder((url) =>
      url.pathname.endsWith('/debug_token')
        ? { status: 400, body: { error: { message: `Invalid OAuth access token ${url.searchParams.get('input_token')}`, code: 190 } } }
        : { status: 200, body: { id: '1' } },
    );
    const api = new ThreadsApi({ token: TOK, userId: 'me', fetch, sleep: async () => {}, backoff: [] });
    expect(await api.tokenInfo()).toBeNull();
    expect(api.tokenInfoError).toMatch(/HTTP 400/);
    expect(api.tokenInfoError).toMatch(/190/);
    expect(api.tokenInfoError).not.toContain(TOK);
  });

  it('verify shows why debug_token failed and whether /me works with the same token (still fails closed)', async () => {
    const mk = (meOk: boolean): ThreadsTokenApi => ({
      tokenInfoError: 'GET /v1.0/debug_token → HTTP 400: code 190',
      tokenInfo: async () => null,
      me: async () => {
        if (!meOk) throw new Error('GET /v1.0/me → HTTP 400: Cannot parse access token');
        return { id: '1' };
      },
    });
    const ok = await verifyTokens({ threads: mk(true), ig: null, igSet: false });
    expect(ok.ok).toBe(false);
    const text = ok.lines.join('\n');
    expect(text).toContain('HTTP 400: code 190');
    expect(text).toMatch(/\/me 成功/);
    const bad = await verifyTokens({ threads: mk(false), ig: null, igSet: false });
    expect(bad.ok).toBe(false);
    expect(bad.lines.join('\n')).toMatch(/\/me 也失敗.*Cannot parse access token/);
  });

  it('verify prints the token-shape lines it is given, and still never the token', async () => {
    const r = await verifyTokens({
      threads: null,
      ig: null,
      igSet: false,
      shapes: [describeTokenShape('Threads', `${TOK}\n`)],
      secrets: [TOK],
    });
    const text = r.lines.join('\n');
    expect(text).toContain('THAA');
    expect(text).toContain('有空白或換行');
    expect(text).not.toContain(TOK);
  });
});
