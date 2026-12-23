import { useState } from 'react';
import { arrivingLoginToken } from '../services/auth';
import { getStoredToken } from '../services/socket';
import { myKnightTokenLikely } from '../utils/myKnightEntry';

/**
 * 剛進站、還不知道是誰時用它猜：手上的 token 像不像正式帳號（掛上時看一次）。
 * 剛登入帶回來的那一顆先看（這時本機存的還是登入前的），沒有才看本機存的（#663）。
 */
export function useMemberTokenLikely(): boolean {
  const [likely] = useState(() => myKnightTokenLikely(arrivingLoginToken() ?? getStoredToken(), Date.now()));
  return likely;
}
