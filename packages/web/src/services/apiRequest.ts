import { SERVER_URL } from './serverUrl';

/** 伺服器回錯時丟出來的；status 是 HTTP 狀態碼。 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function authHeaders(token: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${SERVER_URL}${path}`, init);
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    // 伺服器沒給原因時不編中文：畫面用 utils/loadError.ts 的共用說法
    throw new ApiError(data.error || `API ${res.status}`, res.status, data.code);
  }
  return data as T;
}
