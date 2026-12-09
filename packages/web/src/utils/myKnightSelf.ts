/**
 * 「讓我的 AI 打 10 局」網站端的純函式（元件在 components/aiKnights/MyKnightSelfGames.tsx；
 * 測試在 packages/server/src/__tests__/WebMyKnightSelf.test.ts）。座位一律寫 N家，第 10 位寫 0家。
 */
import type { MyKnightSelfGameSummary, MyKnightSelfStatus } from '../services/myKnight';

export const MY_KNIGHT_SELF_BUTTON = '讓我的 AI 打 10 局';

/** 座位 → N家（10 → 0家）。 */
export function seatZh(seat: number): string {
  return `${seat === 10 ? '0' : String(seat)}家`;
}

/** 列表順序：新的一批在前，同一批照第幾局。 */
export function sortSelfGames(games: readonly MyKnightSelfGameSummary[]): MyKnightSelfGameSummary[] {
  return [...games].sort((a, b) => (b.myKnight?.batchStartedAt ?? 0) - (a.myKnight?.batchStartedAt ?? 0)
    || (a.myKnight?.index ?? 0) - (b.myKnight?.index ?? 0));
}

/** 按鈕下面那一行：為什麼不能按、或現在在做什麼。null = 可以按。 */
export function selfGamesHint(status: MyKnightSelfStatus): string | null {
  if (!status.eligible) return status.reason ?? '要先有自己的 AI騎士 並用練習局訓練。';
  if (status.state === 'running') {
    const p = status.progress;
    if (p?.waitingMemory) return `伺服器記憶體偏高，先暫停一下（已打完 ${p.done}／${p.total} 局）。`;
    return p ? `你的 AI 正在打：已打完 ${p.done}／${p.total} 局。` : '你的 AI 正在打。';
  }
  if (status.state === 'queued') {
    return status.queuePosition && status.queuePosition > 0
      ? `排隊中：前面還有 ${status.queuePosition} 位。整台伺服器一次只打一批。`
      : '排隊中，馬上開始。';
  }
  if (status.gate.pending > 0) {
    const list = status.gate.games.map((g) => (g.unviewed > 1 ? `第 ${g.index} 局（${g.unviewed} 條世界線）` : `第 ${g.index} 局`)).join('、');
    return `上一批還有 ${status.gate.games.length} 局沒按「這局看完了」，都看完才能再打 10 局。還沒看完的：${list}。`;
  }
  return null;
}

/** 上一批怎麼結束的（只在伺服器沒重開前看得到）。 */
export function lastNoteText(note: MyKnightSelfStatus['lastNote']): string | null {
  if (note === 'memory') return '上一批因為伺服器記憶體一直偏高，打到一半先停了；已經打完的局照樣要看完。';
  if (note === 'error') return '上一批打到一半出錯停了；已經打完的局照樣要看完。';
  if (note === 'unavailable') return '上一批打到一半，伺服器暫時存不了紀錄，先停了。';
  return null;
}

/**
 * 最新一批沒打滿（伺服器中途重新啟動、或打到一半停了）：說明只打了幾局、看完這幾局就能再打。
 * 正在打、排隊中、已經有 `lastNote` 說明時不顯示。
 */
export function partialBatchText(status: MyKnightSelfStatus): string | null {
  const { batchId, played, batchSize } = status.gate;
  if (!batchId || status.state !== 'idle' || status.lastNote || played === undefined || batchSize === undefined || played >= batchSize) return null;
  const stopped = `上一批只打完 ${played}／${batchSize} 局就停了（例如伺服器中途重新啟動）`;
  return status.gate.pending > 0 ? `${stopped}；這 ${played} 局都按過「這局看完了」就能再打 10 局。` : `${stopped}，可以再打 10 局。`;
}

/** 列表上一局的狀態文字（看完了沒、改了幾步）。 */
export function gameReviewText(g: MyKnightSelfGameSummary): string {
  const m = g.myKnight;
  if (!m) return '';
  const changed = m.changed > 0 ? `改了 ${m.changed} 步` : '';
  if (m.unviewed === 0) return changed ? `已看完（${changed}）` : '已看完';
  const lines = m.lines > 1 ? `還有 ${m.unviewed} 條世界線沒按「看完了」` : '還沒按「這局看完了」';
  return changed ? `${lines}（${changed}）` : lines;
}

export const ROLE_ZH: Readonly<Record<string, string>> = {
  merlin: '梅林',
  percival: '派西維爾',
  loyal: '忠臣',
  assassin: '刺客',
  morgana: '莫甘娜',
  mordred: '莫德雷德',
  oberon: '奧伯倫',
  minion: '爪牙',
};
