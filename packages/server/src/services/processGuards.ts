/**
 * 程序層的保護（2026-12-09）。
 *
 * 那天 03:46Z 正式機回了兩次 503、接著是一台剛開機的程序（restoredRooms=0），房間全丟。Node 20 碰到「沒有人接的 promise 錯誤」
 * （unhandledRejection）預設直接結束程序，Render 再把它重開——一個漏接的 await 就讓所有房間跟著不見。這裡改成：記一行
 * （錯誤名稱、訊息、堆疊前幾行；從不印 promise 帶的其他內容），程序照常跑。同步丟出的錯（uncaughtException）不動：
 * 那時狀態可能已經壞一半，照 Node 預設結束比較安全。
 * 例外：網頁送來的事件由 socket/guardedSocketOn.ts 接住，只回那個人一則錯誤。
 *
 * /health 帶 `process`：這台什麼時候開機、開機後漏接了幾次、最近一次的時間和錯誤名稱（只有名稱），不用看 log 也看得出重開過沒有。
 */

export interface ProcessGuardStatus {
  /** 這台程序開機的時間（epoch ms）。 */
  bootedAt: number;
  unhandledRejections: number;
  lastUnhandledAt: number | null;
  /** 錯誤的名稱（例如 TypeError）；不是 Error 就是型別。 */
  lastUnhandledName: string | null;
}

/** 一次漏接之後最多印幾行堆疊。 */
const STACK_LINES = 8;
/** 前這麼多次每次都印；之後每 100 次印一次（不讓 log 被洗掉）。 */
const LOG_FIRST = 20;

const status: ProcessGuardStatus = {
  bootedAt: Date.now(),
  unhandledRejections: 0,
  lastUnhandledAt: null,
  lastUnhandledName: null,
};

export function getProcessGuardStatus(): ProcessGuardStatus {
  return { ...status };
}

/** 漏接的 promise 錯誤 → 記一行、算一次。給測試直接呼叫。 */
export function noteUnhandledRejection(
  reason: unknown,
  log: (line: string) => void = (line): void => { console.error(line); },
  now: number = Date.now(),
): void {
  status.unhandledRejections += 1;
  status.lastUnhandledAt = now;
  const err = reason instanceof Error ? reason : null;
  status.lastUnhandledName = err ? err.name : reason === null ? 'null' : typeof reason;
  const n = status.unhandledRejections;
  if (n > LOG_FIRST && n % 100 !== 0) return;
  const head = err ? `${err.name}: ${err.message}` : status.lastUnhandledName;
  log(`[process] unhandledRejection #${n} (kept running): ${head}`);
  const frames = err?.stack?.split('\n').slice(1, 1 + STACK_LINES).join('\n');
  if (frames) log(frames);
}

let installed = false;

/** index.ts 開機時呼叫一次（重複呼叫不會掛兩次）。 */
export function installProcessGuards(proc: Pick<NodeJS.Process, 'on'> = process): void {
  if (installed) return;
  installed = true;
  proc.on('unhandledRejection', (reason: unknown) => noteUnhandledRejection(reason));
}

/** 測試用：歸零。 */
export function resetProcessGuardsForTest(): void {
  status.bootedAt = Date.now();
  status.unhandledRejections = 0;
  status.lastUnhandledAt = null;
  status.lastUnhandledName = null;
  installed = false;
}
