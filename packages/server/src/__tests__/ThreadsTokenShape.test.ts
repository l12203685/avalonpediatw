import { describe, expect, it } from 'vitest';
import { REQUIRED_SCOPES, ThreadsApi, cleanToken, describeTokenShape, type FetchLike } from '../bots/threads/publish/threadsApi';
import { InstagramApi } from '../bots/threads/publish/instagramApi';
import { safeApiError, safeErrorText, safeLocalText, verifyTokens, type ThreadsTokenApi } from '../bots/threads/publish/verifyTokens';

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

  it('prints only a known constant prefix: an unrecognised value (e.g. an app secret pasted by mistake) leaks no characters', () => {
    const appSecret = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const line = describeTokenShape('Instagram', appSecret);
    expect(line).toContain('不是認得的權杖開頭');
    expect(line).not.toContain(appSecret.slice(0, 3));
    const app = describeTokenShape('Threads', 'TH|9876543210|abcdef');
    expect(app).toContain('TH|');
    expect(app).not.toContain('TH|9');
  });

  it('quotes inside the value are reported as not removable; an empty value says so', () => {
    expect(describeTokenShape('Threads', `{"access_token":"${TOK}"}`)).toContain('中間有引號');
    expect(describeTokenShape('Threads', `"${TOK}"`)).toContain('前後有引號（已自動去掉）');
    expect(describeTokenShape('Threads', ' "" \n')).toContain('整理後是空的');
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
      tokenInfoError: 'GET /v1.0/debug_token → HTTP 400: {"error":{"message":"Invalid OAuth access token","type":"OAuthException","code":190}}',
      tokenInfo: async () => null,
      me: async () => {
        if (!meOk) throw new Error('GET /v1.0/me → HTTP 400: {"error":{"message":"Cannot parse access token","type":"OAuthException","code":190}}');
        return { id: '1' };
      },
    });
    const ok = await verifyTokens({ threads: mk(true), ig: null, igSet: false });
    expect(ok.ok).toBe(false);
    const text = ok.lines.join('\n');
    expect(text).toContain('GET /v1.0/debug_token → HTTP 400（code 190、OAuthException）：權杖無效（Invalid OAuth access token）');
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

  it('a provider error that echoes only a fragment of the token: the fragment is gone, endpoint/status/code stay', () => {
    const fragment = TOK.slice(0, 20) + 'QRSTUVWX';
    const raw = `GET /v1.0/debug_token → HTTP 400: {"error":{"message":"Malformed access token ${fragment}","type":"OAuthException","code":190,"error_subcode":463,"fbtrace_id":"AjIUAzPBdSl5Bi44qBx46nZ"}}`;
    const out = safeApiError(raw);
    expect(out).toContain('GET /v1.0/debug_token → HTTP 400');
    expect(out).toContain('code 190');
    expect(out).toContain('subcode 463');
    expect(out).not.toContain(fragment);
    expect(out).not.toContain(TOK.slice(0, 20));
    expect(out).not.toContain('fbtrace');
  });

  it('verify output masks any long alphanumeric run that slipped through, even from IG errors', async () => {
    const fragment = 'IGAAzzzzYYYYxxxxWWWW1234';
    const r = await verifyTokens({ threads: null, ig: null, igSet: true, igError: `IG GET /v21.0/me → HTTP 400: echoed ${fragment}` });
    expect(r.lines.join('\n')).not.toContain(fragment);
  });

  it('short and underscore-separated fragments in a provider message are not copied (fixed descriptions only)', () => {
    const short = 'THAAab12cd34';
    const under = 'THAAab_12cd_34ef_56';
    for (const frag of [short, under]) {
      const out = safeApiError(`IG GET /v21.0/me → HTTP 400: {"error":{"message":"weird token ${frag} rejected","type":"OAuthException","code":190}}`);
      expect(out).toBe('IG GET /v21.0/me → HTTP 400（code 190、OAuthException）：其他錯誤（說明不印）');
      expect(out).not.toContain(frag);
    }
    expect(safeApiError('GET /v1.0/me: getaddrinfo ENOTFOUND THAAab12cd34')).toBe('GET /v1.0/me：連線失敗或沒有回應（說明不印）');
    expect(safeApiError('something THAAab12cd34')).toBe('（說明不印）');
  });

  it('every verify error path goes through the fixed format (igError, IG problem, thrown errors)', async () => {
    const frag = 'THAAab12cd34';
    const api = `IG GET /v21.0/me → HTTP 400: {"error":{"message":"Invalid OAuth access token - Cannot parse access token ${frag}","code":190}}`;
    expect(safeErrorText(`查不到 IG 帳號（權杖失效或權限不夠）：${api}`)).toBe(
      '查不到 IG 帳號（權杖失效或權限不夠）：IG GET /v21.0/me → HTTP 400（code 190）：權杖格式解析不了（Cannot parse access token）',
    );
    const r1 = await verifyTokens({ threads: null, ig: null, igSet: true, igError: api });
    const r2 = await verifyTokens({ threads: null, ig: { publishingProblem: async () => `確認不了：${api}` }, igSet: true });
    const r3 = await verifyTokens({ threads: null, ig: { publishingProblem: async () => { throw new Error(api); } }, igSet: true });
    const r4 = await verifyTokens({ threads: { tokenInfo: async () => { throw new Error(api); }, me: async () => ({ id: '1' }) }, ig: null, igSet: false });
    for (const r of [r1, r2, r3, r4]) {
      const text = r.lines.join('\n');
      expect(text).not.toContain(frag);
      expect(text).toContain('Cannot parse access token');
    }
  });

  it('unknown local text, unknown exception types and unknown endpoints are never copied', async () => {
    expect(safeErrorText('lookup failed THAAab_12cd')).toBe('（說明不印）');
    expect(safeErrorText('oops THAAab_12cd: GET /v1.0/me → HTTP 400: {"error":{"code":190}}')).toBe('（說明不印）：GET /v1.0/me → HTTP 400（code 190）');
    expect(safeLocalText('IG 今天的發文額度用完了')).toBe('IG 今天的發文額度用完了');
    expect(safeLocalText('查不到 IG 帳號：權杖要有 instagram_business_basic、帳號要是專業帳號')).toContain('instagram_business_basic');
    const t = safeApiError('GET /v1.0/me → HTTP 400: {"error":{"message":"x","type":"SecretPartException","code":190}}');
    expect(t).not.toContain('SecretPart');
    expect(safeApiError('GET /v1.0/THAAab12/x → HTTP 400: {}')).toBe('GET API → HTTP 400');
    expect(safeApiError('GET /v1.0/me@example → HTTP 400: {}')).toBe('（說明不印）');
    expect(safeErrorText('GET /v1.0/me@example → HTTP 400: {}')).toBe('（說明不印）');
    expect(safeApiError('IG GET /v21.0/17841400000000000/content_publishing_limit → HTTP 400: {}')).toBe('IG GET /v21.0/{id}/content_publishing_limit → HTTP 400');
    const r = await verifyTokens({ threads: { tokenInfo: async () => { throw new Error('something THAAab_12cd_34ef_56'); }, me: async () => ({ id: '1' }) }, ig: null, igSet: false });
    expect(r.lines.join('\n')).not.toContain('THAAab');
    expect(r.lines.join('\n')).toContain('（說明不印）');
  });

  it('local text without Chinese, with | or with line breaks is not copied', () => {
    expect(safeLocalText('|IG|')).toBe('（說明不印）');
    expect(safeLocalText('IG')).toBe('（說明不印）');
    expect(safeLocalText('查不到 |IG| 帳號')).toBe('（說明不印）');
    expect(safeLocalText('查不到\nIG 帳號')).toBe('（說明不印）');
    expect(safeErrorText('|IG|: GET /v1.0/me → HTTP 400: {"error":{"code":190}}')).toBe('（說明不印）：GET /v1.0/me → HTTP 400（code 190）');
  });

  it('code / subcode come only from an HTTP response body and must be real numbers', () => {
    expect(safeApiError('GET /v1.0/me: socket closed {"code": 123, "error_subcode": 4}')).toBe('GET /v1.0/me：連線失敗或沒有回應（說明不印）');
    expect(safeApiError('GET /v1.0/me → HTTP 400: {"error":{"code": 123abc,"error_subcode":45x}}')).toBe('GET /v1.0/me → HTTP 400');
    expect(safeApiError('GET /v1.0/me → HTTP 400: {"error":{"code": 190 ,"error_subcode":463}}')).toBe('GET /v1.0/me → HTTP 400（code 190、subcode 463）');
  });

  it('Bearer is reported only when it is really a prefix that gets removed', () => {
    expect(describeTokenShape('Threads', `Bearer ${TOK}`)).toContain('Bearer');
    expect(describeTokenShape('Threads', ` " 'Bearer ${TOK}' " `)).toContain('Bearer');
    expect(describeTokenShape('Threads', 'Bearer \n')).not.toContain('Bearer 前綴');
  });
});
