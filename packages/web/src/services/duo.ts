/**
 * 雙人瓦（站長 2026-12-03）— client side of the `duo:*` socket API.
 *
 * Server: packages/server/src/socket/GameServer.ts（`duo:*`）與 packages/server/src/practice/duo.ts。
 * 房主開邀請 → 把連結（#duo=邀請碼）傳給對方 → 對方加入 → 兩邊各挑自己的 AI騎士 → 房主按開始；
 * 對局本身是一間 `PRACTICE-DUO-…` 練習房（遊戲畫面、局後回顧、「這步怪怪的」、我的練習局都跟練習一樣）。
 */
import { tx } from '../i18n/tx';
import { getSocket } from './socket';
import { useDuoStore, type DuoRecordView, type DuoStateView } from '../store/duoStore';

export type { DuoRecordView, DuoStateView } from '../store/duoStore';

export const DUO_ROOM_PREFIX = 'PRACTICE-DUO-';

export function isDuoRoomId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(DUO_ROOM_PREFIX);
}

/** 一局的雙人瓦結果（看的人的角度；伺服器 practice/duo.ts `DuoGameSummary` 的結構複本）。 */
export interface DuoSideSummary {
  humanSeat: number;
  knightId: string;
  knightName: string;
  botSeats: number[];
  humanTeam: 'good' | 'evil' | null;
  humanWon: boolean;
  good: number;
  evil: number;
  seatsWon: number;
  replaced: boolean;
}

export interface DuoGameSummary {
  winner: 'good' | 'evil' | null;
  me: DuoSideSummary;
  them: DuoSideSummary;
  headToHead: 'me' | 'them' | 'both-won' | 'both-lost' | 'none';
  counted: boolean;
}

const ACK_TIMEOUT_MS = 10000;

interface DuoAck { ok: boolean; error?: string; state?: DuoStateView; roomId?: string }

function emitDuo(event: string, payload: Record<string, unknown>): Promise<DuoAck> {
  const socket = getSocket();
  return new Promise<DuoAck>((resolve, reject) => {
    socket.timeout(ACK_TIMEOUT_MS).emit(event, payload, (err: Error | null, res: DuoAck) => {
      if (err) reject(new Error(tx('伺服器沒有回應，請稍後再試')));
      else resolve(res ?? { ok: false, error: tx('伺服器沒有回應') });
    });
  });
}

async function withState(event: string, payload: Record<string, unknown>, fallback: string): Promise<DuoStateView> {
  const res = await emitDuo(event, payload);
  if (!res.ok || !res.state) throw new Error(res.error || fallback);
  useDuoStore.getState().setState(res.state);
  return res.state;
}

/** 開一個雙人瓦（拿到邀請碼）。`knight`：沒給 = 伺服器用你在我的騎士認領到的那一位，沒有就百科。 */
export function createDuo(knight?: string): Promise<DuoStateView> {
  return withState('duo:create', knight ? { knight } : {}, tx('無法建立雙人瓦'));
}

/** 用邀請碼加入（自己開的、或已經加入的 = 重新接上）。 */
export function joinDuo(code: string, knight?: string): Promise<DuoStateView> {
  return withState('duo:join', { code, ...(knight ? { knight } : {}) }, tx('無法加入'));
}

/** 換自己這一邊的騎士。 */
export function pickDuoKnight(code: string, knight: string): Promise<DuoStateView> {
  return withState('duo:pick', { code, knight }, tx('換騎士失敗'));
}

/** 開始／再來一局（只有房主）。 */
export async function startDuo(code: string): Promise<string> {
  const res = await emitDuo('duo:start', { code });
  if (!res.ok || !res.roomId) throw new Error(res.error || tx('無法開始'));
  return res.roomId;
}

export async function leaveDuo(code: string): Promise<void> {
  try {
    await emitDuo('duo:leave', { code });
  } finally {
    useDuoStore.getState().setState(null);
  }
}

/** 對方不見了：讓 AI騎士_百科 代打。 */
export async function takeoverDuo(roomId: string): Promise<void> {
  const res = await emitDuo('duo:takeover', { roomId });
  if (!res.ok) throw new Error(res.error || tx('代打失敗'));
}

/** 對方不見了：結束這一局（不算進對戰紀錄）。 */
export async function abandonDuo(roomId: string): Promise<void> {
  const res = await emitDuo('duo:abandon', { roomId });
  if (!res.ok) throw new Error(res.error || tx('結束失敗'));
}

/** 邀請連結（同一個網址加 #duo=邀請碼）。 */
export function duoInviteLink(code: string): string {
  try {
    return `${window.location.origin}${window.location.pathname}#duo=${code}`;
  } catch {
    return `#duo=${code}`;
  }
}

/** 對戰紀錄的一行字（你的角度）。 */
export function recordLine(r: DuoRecordView | null): string {
  if (!r || r.games === 0) return tx('還沒有打完的局');
  const same = r.bothWon + r.bothLost;
  return same
    ? tx`${r.games} 局：你贏 ${r.meWins}、對方贏 ${r.themWins}、同一個陣營 ${same}（一起贏 ${r.bothWon}、一起輸 ${r.bothLost}）`
    : tx`${r.games} 局：你贏 ${r.meWins}、對方贏 ${r.themWins}`;
}
