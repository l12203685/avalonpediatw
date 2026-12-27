import type { Socket } from 'socket.io';

/**
 * 網頁送來的事件，內容可能跟說好的格式不一樣（舊版網頁、壞掉的外掛、手動送的）。
 * 處理函式出錯只跟送的那個人有關：這裡統一接住、記一行（事件名稱、錯誤名稱，不印玩家送來的內容）、
 * 回那個人一則錯誤，其他人照常玩。
 * async 的處理函式不歸這裡，漏接的 promise 由 services/processGuards.ts 處理。
 */
export type SocketHandler = (...args: never[]) => void;

export function guardedSocketOn(
  socket: Pick<Socket, 'on' | 'emit'>,
  log: (line: string) => void = (line): void => { console.error(line); },
): (event: string, handler: SocketHandler) => void {
  return (event, handler) => {
    socket.on(event, (...args: unknown[]) => {
      try {
        (handler as (...a: unknown[]) => void)(...args);
      } catch (error) {
        log(`[socket] ${event} failed: ${error instanceof Error ? error.name : typeof error}`);
        socket.emit('error', '操作失敗，請再試一次');
      }
    });
  };
}
