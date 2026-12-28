import { tx } from '../i18n/tx';

/**
 * 連線失敗的三種情況。只有 rejected（伺服器不收這個身分：過期了）才能改當訪客；
 * timeout（伺服器還沒醒、網路不通）要留著原本的登入，不然登入過的人一碰到伺服器喚醒就變成訪客。
 */
export type ConnectFailure = 'rejected' | 'timeout' | 'superseded';

const MESSAGE: Readonly<Record<ConnectFailure, string>> = {
  get rejected() { return tx('登入已經過期，請重新登入'); },
  get timeout() { return tx('連不上伺服器，請稍後再試'); },
  get superseded() { return tx('已改用另一個身分連線'); },
};

export class ConnectError extends Error {
  constructor(readonly reason: ConnectFailure) {
    super(MESSAGE[reason]);
    this.name = 'ConnectError';
  }
}

/** 伺服器（server middleware/auth.ts）不收這個 token 時回的字：Token expired、Guest token expired、No token provided。 */
export function isTokenRejection(message: string): boolean {
  return /token expired|no token/i.test(message);
}

export function connectFailure(error: unknown): ConnectFailure | null {
  return error instanceof ConnectError ? error.reason : null;
}
