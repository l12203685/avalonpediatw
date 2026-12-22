/**
 * 珍珠生活整合 — 讀寫共用 Google 日曆（2026-12-18）。
 *
 * 用伺服器既有的服務帳號（GOOGLE_SERVICE_ACCOUNT_JSON）。日曆要由擁有者在 Google 日曆
 * 「設定和共用 → 與特定使用者共用」加入服務帳號的 email，權限選「變更活動」。
 * 沒分享時每個呼叫都會丟 CalendarError（403/404），上層照樣記待辦、只是不進日曆。
 * 紀錄只印步驟和 HTTP 狀態，絕不印行程內容。
 */
import crypto from 'crypto';
import { base64url, GOOGLE_TOKEN_URL, type ServiceAccountCredentials } from '../digest/sheets';

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
export const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';

/** 網路層錯誤的代碼（例如 ENOTFOUND、ECONNRESET、UND_ERR_CONNECT_TIMEOUT），不含任何內容。 */
function netCode(err: unknown): string {
  const e = err as { code?: unknown; cause?: { code?: unknown; name?: unknown }; name?: unknown } | null;
  const code = e?.cause?.code ?? e?.code ?? e?.cause?.name ?? e?.name;
  return typeof code === 'string' ? code.replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) : '';
}

export class CalendarError extends Error {
  constructor(
    readonly step: string,
    readonly status: number | null,
    /** Google 的錯誤代碼（例如 accessNotConfigured = 專案沒開 Calendar API；notFound = 日曆沒分享）。 */
    readonly reason: string = '',
  ) {
    super(`Google Calendar ${step} failed${status !== null ? ` (HTTP ${status}${reason ? ` ${reason}` : ''})` : ''}`);
    this.name = 'CalendarError';
  }
}

export interface CalendarEvent {
  id: string;
  summary: string;
  /** 全天活動：YYYY-MM-DD；有時間：ISO 字串。 */
  start: string;
  end: string;
  allDay: boolean;
}

/** 新增活動：date = YYYY-MM-DD；time = HH:MM（沒有就是全天）。 */
export interface NewCalendarEvent {
  summary: string;
  description?: string;
  date: string;
  time?: string;
  durationMin?: number;
}

/** 上層用到的日曆呼叫（測試用假的實作）。 */
export interface PearlCalendarApi {
  listEvents(timeMinIso: string, timeMaxIso: string): Promise<CalendarEvent[]>;
  insertEvent(ev: NewCalendarEvent): Promise<string>;
  patchSummary(eventId: string, summary: string): Promise<void>;
  deleteEvent(eventId: string): Promise<void>;
}

function buildJwt(creds: ServiceAccountCredentials, nowSec: number): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({ iss: creds.client_email, scope: CALENDAR_SCOPE, aud: GOOGLE_TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }),
  );
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  signer.end();
  return `${header}.${claims}.${base64url(signer.sign(creds.private_key))}`;
}

/** YYYY-MM-DD 加 n 天。 */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** 台北時間的 ISO（+08:00）。 */
export function taipeiIso(date: string, time: string): string {
  return `${date}T${time}:00+08:00`;
}

export class GoogleCalendarClient implements PearlCalendarApi {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    /** calendarId 用函式：開機後才從試算表讀到（settings.ts）。 */
    private readonly opts: { calendarId: string | (() => string); credentials: ServiceAccountCredentials; fetchImpl?: typeof fetch; now?: () => number },
  ) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > this.now() + 60_000) return this.token.value;
    let assertion: string;
    try {
      assertion = buildJwt(this.opts.credentials, Math.floor(this.now() / 1000));
    } catch (err) {
      throw new CalendarError('sign', null, netCode(err));
    }
    let resp: Response;
    try {
      resp = await this.fetchImpl(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      });
    } catch (err) {
      throw new CalendarError('token', null, netCode(err));
    }
    if (!resp.ok) throw new CalendarError('token', resp.status);
    const json = (await resp.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
    if (!json.access_token) throw new CalendarError('token', resp.status);
    this.token = { value: json.access_token, expiresAt: this.now() + (json.expires_in ?? 3600) * 1000 };
    return json.access_token;
  }

  private async call(step: string, path: string, init: { method: string; body?: unknown }): Promise<unknown> {
    const calendarId = typeof this.opts.calendarId === 'function' ? this.opts.calendarId() : this.opts.calendarId;
    if (!calendarId) throw new CalendarError('no-id', null, '');
    const token = await this.accessToken();
    let resp: Response;
    try {
      resp = await this.fetchImpl(`${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}${path}`, {
        method: init.method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
    } catch (err) {
      throw new CalendarError(step, null, netCode(err));
    }
    if (!resp.ok) {
      const body = (await resp.json().catch(() => ({}))) as { error?: { errors?: Array<{ reason?: unknown }>; status?: unknown } };
      const reason = body.error?.errors?.[0]?.reason ?? body.error?.status ?? '';
      throw new CalendarError(step, resp.status, typeof reason === 'string' ? reason.slice(0, 40) : '');
    }
    return resp.json().catch(() => ({}));
  }

  async listEvents(timeMinIso: string, timeMaxIso: string): Promise<CalendarEvent[]> {
    const out: CalendarEvent[] = [];
    let pageToken = '';
    for (let page = 0; page < 10; page++) {
      const q = new URLSearchParams({
        timeMin: timeMinIso,
        timeMax: timeMaxIso,
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '250',
        timeZone: 'Asia/Taipei',
      });
      if (pageToken) q.set('pageToken', pageToken);
      const body = (await this.call('list', `/events?${q.toString()}`, { method: 'GET' })) as {
        items?: Array<{ id?: string; summary?: string; status?: string; start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string } }>;
        nextPageToken?: string;
      };
      for (const it of body.items ?? []) {
        if (it.status === 'cancelled') continue;
        const allDay = !!it.start?.date;
        out.push({
          id: it.id ?? '',
          summary: it.summary ?? '(沒有標題)',
          start: (allDay ? it.start?.date : it.start?.dateTime) ?? '',
          end: (allDay ? it.end?.date : it.end?.dateTime) ?? '',
          allDay,
        });
      }
      if (!body.nextPageToken) break;
      pageToken = body.nextPageToken;
    }
    return out;
  }

  async insertEvent(ev: NewCalendarEvent): Promise<string> {
    let start: Record<string, string>;
    let end: Record<string, string>;
    if (ev.time) {
      const startMs = Date.parse(taipeiIso(ev.date, ev.time));
      const endMs = startMs + (ev.durationMin ?? 60) * 60_000;
      start = { dateTime: taipeiIso(ev.date, ev.time), timeZone: 'Asia/Taipei' };
      end = { dateTime: new Date(endMs).toISOString(), timeZone: 'Asia/Taipei' };
    } else {
      start = { date: ev.date };
      end = { date: addDays(ev.date, 1) };
    }
    const body = (await this.call('insert', '/events', {
      method: 'POST',
      body: { summary: ev.summary, description: ev.description ?? '', start, end },
    })) as { id?: string };
    return body.id ?? '';
  }

  async patchSummary(eventId: string, summary: string): Promise<void> {
    await this.call('patch', `/events/${encodeURIComponent(eventId)}`, { method: 'PATCH', body: { summary } });
  }

  async deleteEvent(eventId: string): Promise<void> {
    await this.call('delete', `/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' });
  }
}
