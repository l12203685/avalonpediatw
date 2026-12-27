import type { Socket } from 'socket.io';

/**
 * 網頁送來的事件，內容可能跟說好的格式不一樣（舊版網頁、壞掉的外掛、手動送的）。
 * 處理函式出錯只跟送的那個人有關：這裡統一接住、記一行（事件名稱、錯誤名稱，不印玩家送來的內容）、
 * 回那個人一則錯誤，其他人照常玩。
 * async 的處理函式不歸這裡，漏接的 promise 由 services/processGuards.ts 處理。
 */
export type SocketHandler = (...args: never[]) => void;

/** 一次出錯最多印幾行堆疊（只有程式位置，不含送來的內容）。 */
const STACK_LINES = 8;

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
        // 錯誤訊息可能帶著送來的內容，不印；只留「at …」那幾行。
        const frames = error instanceof Error ? error.stack?.split('\n').filter((l) => /^\s+at /.test(l)).slice(0, STACK_LINES).join('\n') : '';
        if (frames) log(frames);
        // 送的那邊在等回應：直接回失敗，不讓它等到逾時。
        const ack = args[args.length - 1];
        if (typeof ack === 'function') {
          try { (ack as (res: unknown) => void)({ ok: false, error: '操作失敗，請再試一次' }); return; } catch { /* 回不了就用下面那則 */ }
        }
        socket.emit('error', '操作失敗，請再試一次');
      }
    });
  };
}
