/**
 * 在家狀態檔（2026-12-22）— 把「在家狀態」分頁的狀態覆寫進站長自己 Drive 裡的一個小 JSON 檔，
 * 讓家裡的桌機用雲端硬碟同步直接讀，不需要任何憑證。
 *
 * 檔案是站長自己建的、只分享給這個服務帳號當編輯者（服務帳號沒有 Drive 空間，不能自己建檔，只能改）。
 * 檔案 id 放同步試算表「語音設定」的 home_status_file_id，不放程式碼（這個 repo 是公開的）。
 * 沒設 → 什麼也不做。
 *
 * 內容：{"小明":{"狀態":"在家","更新時間":"2026-01-01 09:00:00"},"小華":{...}}（名字見 settings.ts）
 * 狀態只有「在家」「外出」「不明」。紀錄和狀態頁只有次數和錯誤代碼，絕不印內容或檔案 id。
 */
import crypto from 'crypto';
import { a1Range, base64url, GOOGLE_TOKEN_URL, type ServiceAccountCredentials } from '../digest/sheets';
import { pearlMembers } from './settings';

/** 只拿得到「分享給這個服務帳號」的檔案（它自己沒有別的 Drive 檔）。 */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
export const HOME_FILE_CONFIG_TAB = '語音設定';
export const HOME_FILE_KEY = 'home_status_file_id';
const CONFIG_TTL_MS = 5 * 60_000;
const UNKNOWN = '不明';

export interface HomeFileSheets {
  readValues(range: string): Promise<unknown[][]>;
}

export interface HomeFileStats {
  probe: string | null;
  writes: number;
  lastError: string | null;
}

const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** 「在家狀態」分頁的列（人、狀態、更新時間）→ 檔案內容。缺的人寫「不明」。 */
export function buildHomeJson(rows: unknown[][], fallbackTime: string): string {
  const m = pearlMembers();
  const people = m ? [m.owner.name, m.partner.name] : [];
  const out: Record<string, { 狀態: string; 更新時間: string }> = {};
  for (const p of people) out[p] = { 狀態: UNKNOWN, 更新時間: fallbackTime };
  for (const r of rows) {
    const who = s(r[0]);
    if (!people.includes(who)) continue;
    out[who] = { 狀態: s(r[1]) || UNKNOWN, 更新時間: s(r[2]) || fallbackTime };
  }
  return `${JSON.stringify(out)}\n`;
}

export class HomeStatusFile {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private token: { value: string; expiresAt: number } | null = null;
  private cfg: { id: string; at: number } | null = null;
  private last = '';
  readonly stats: HomeFileStats = { probe: null, writes: 0, lastError: null };

  constructor(
    private readonly opts: { sheets: HomeFileSheets; credentials: ServiceAccountCredentials; fetchImpl?: typeof fetch; now?: () => number },
  ) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  private async fileId(): Promise<string> {
    if (this.cfg && this.now() - this.cfg.at < CONFIG_TTL_MS) return this.cfg.id;
    try {
      const rows = await this.opts.sheets.readValues(a1Range(HOME_FILE_CONFIG_TAB, 'A1:B50'));
      const v = s(rows.find((r) => s(r[0]).trim() === HOME_FILE_KEY)?.[1]).trim();
      const id = /^[\w-]{20,80}$/.test(v) ? v : '';
      this.cfg = { id, at: this.now() };
      return id;
    } catch {
      return this.cfg?.id ?? '';
    }
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > this.now() + 60_000) return this.token.value;
    const nowSec = Math.floor(this.now() / 1000);
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64url(JSON.stringify({ iss: this.opts.credentials.client_email, scope: DRIVE_SCOPE, aud: GOOGLE_TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }));
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${header}.${claims}`);
    signer.end();
    const assertion = `${header}.${claims}.${base64url(signer.sign(this.opts.credentials.private_key))}`;
    const resp = await this.fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    });
    if (!resp.ok) throw new Error(`token-${resp.status}`);
    const body = (await resp.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof body.access_token !== 'string') throw new Error('token-bad');
    this.token = { value: body.access_token, expiresAt: this.now() + (Number(body.expires_in) || 3600) * 1000 };
    return this.token.value;
  }

  /** 覆寫檔案；內容跟上次一樣就不寫。結果：ok / skipped（沒設 id 或成員還沒讀到）/ 錯誤代碼。不丟錯。 */
  async write(rows: unknown[][], fallbackTime: string, force = false): Promise<string> {
    try {
      const id = await this.fileId();
      if (!id || !pearlMembers()) return 'skipped';
      const content = buildHomeJson(rows, fallbackTime);
      if (!force && content === this.last) return 'ok';
      const token = await this.accessToken();
      const resp = await this.fetchImpl(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(id)}?uploadType=media`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
        body: content,
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => null)) as { error?: { errors?: Array<{ reason?: unknown }> } } | null;
        const reason = s(err?.error?.errors?.[0]?.reason).replace(/[^A-Za-z]/g, '').slice(0, 30);
        throw new Error(`patch-${resp.status}${reason ? `-${reason}` : ''}`);
      }
      this.last = content;
      this.stats.writes++;
      this.stats.lastError = null;
      return 'ok';
    } catch (err) {
      const code = err instanceof Error && /^(token|patch)-/.test(err.message) ? err.message : 'error';
      this.stats.lastError = code;
      console.error(`[pearl home-file] failed (${code})`);
      return code;
    }
  }

  snapshot(): HomeFileStats {
    return { ...this.stats };
  }
}
