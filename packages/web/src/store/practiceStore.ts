/**
 * 網站「與機器人練習」— client state: the post-game trace per practice room,
 * which decisions were flagged, and the last setup (for 「再練一局」).
 */
import { create } from 'zustand';
import type { PracticeOptions, PracticeTracePayload } from '../services/practice';
import { rememberPracticeLink } from '../utils/practiceLinks';

const LAST_OPTIONS_KEY = 'avalon_practice_options';
// Local copy (no value import from services/practice: socket.ts imports this store).
const ROLE_CHOICES: readonly string[] = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'];
const KNIGHT_ID_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;

function readLastOptions(): PracticeOptions {
  try {
    const raw = localStorage.getItem(LAST_OPTIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PracticeOptions>;
      const seat = typeof parsed.seat === 'number' && parsed.seat >= 1 && parsed.seat <= 10 ? parsed.seat : null;
      const role = typeof parsed.role === 'string' && ROLE_CHOICES.includes(parsed.role) ? parsed.role : null;
      const knight = typeof parsed.knight === 'string' && KNIGHT_ID_RE.test(parsed.knight) ? parsed.knight : undefined;
      const out = (knight ? { seat, role, knight } : { seat, role }) as PracticeOptions;
      // 一隻一隻召喚的陣容（9 個座位；壞掉的格子當成沒指定）。
      if (Array.isArray(parsed.lineup)) {
        out.lineup = Array.from({ length: 9 }, (_, i) => {
          const v = (parsed.lineup as unknown[])[i];
          return typeof v === 'string' && KNIGHT_ID_RE.test(v) ? v : null;
        });
      }
      if (parsed.fill === 'random' || parsed.fill === 'baike') out.fill = parsed.fill;
      return out;
    }
  } catch {
    // storage unavailable / bad JSON → defaults
  }
  return { seat: null, role: null };
}

interface PracticeStore {
  traces: Record<string, PracticeTracePayload>;
  /** `${roomId}:${entryId}` of decisions this player flagged. */
  flagged: Record<string, true>;
  /** Practice rooms whose post-game 「被針對」 question was answered or skipped. */
  exploitDone: Record<string, true>;
  lastOptions: PracticeOptions;
  setTrace: (payload: PracticeTracePayload) => void;
  /** 「我的練習局」打開的舊局：記住回報過哪幾步、讀取碼（不換掉房間裡那份局後回顧）。 */
  seedHistory: (payload: PracticeTracePayload) => void;
  markFlagged: (roomId: string, entryId: number, flagsLeft?: number) => void;
  setLastOptions: (options: PracticeOptions) => void;
  markExploitDone: (roomId: string) => void;
  /**
   * 「我的練習局」（練習頁的分頁）：開著嗎、打開哪一局（`key` = 連結裡的讀取碼）。
   * `#my-practice`、`#my-practice=<局號>.<碼>` 連結和局後回顧的按鈕都走這裡。
   */
  historyOpen: boolean;
  historyGame: { id: string; key?: string } | null;
  openHistory: (game?: { id: string; key?: string } | null) => void;
  closeHistoryGame: () => void;
  closeHistory: () => void;
}

export const usePracticeStore = create<PracticeStore>((set) => ({
  traces: {},
  flagged: {},
  exploitDone: {},
  lastOptions: readLastOptions(),
  setTrace: (payload): void =>
    set((s) => {
      const flagged = { ...s.flagged };
      for (const id of payload.flaggedEntryIds ?? []) flagged[`${payload.roomId}:${id}`] = true;
      // 「我的練習局」：瀏覽器記得這局的讀取碼（換了訪客身分也找得回來）。
      if (payload.history?.key) rememberPracticeLink(payload.roomId, payload.history.key, payload.endedAt);
      // Keep only the latest few games in memory.
      const keep = Object.entries(s.traces).slice(-4);
      return { traces: { ...Object.fromEntries(keep), [payload.roomId]: payload }, flagged };
    }),
  seedHistory: (payload): void =>
    set((s) => {
      const flagged = { ...s.flagged };
      for (const id of payload.flaggedEntryIds ?? []) flagged[`${payload.roomId}:${id}`] = true;
      if (payload.history?.key) rememberPracticeLink(payload.roomId, payload.history.key, payload.endedAt);
      return { flagged };
    }),
  markFlagged: (roomId, entryId, flagsLeft): void =>
    set((s) => {
      const trace = s.traces[roomId];
      return {
        flagged: { ...s.flagged, [`${roomId}:${entryId}`]: true },
        traces: trace && typeof flagsLeft === 'number'
          ? { ...s.traces, [roomId]: { ...trace, flagsLeft } }
          : s.traces,
      };
    }),
  setLastOptions: (options): void => {
    try {
      localStorage.setItem(LAST_OPTIONS_KEY, JSON.stringify(options));
    } catch {
      // storage unavailable — in-memory only
    }
    set({ lastOptions: options });
  },
  markExploitDone: (roomId): void => set((s) => ({ exploitDone: { ...s.exploitDone, [roomId]: true } })),
  historyOpen: false,
  historyGame: null,
  openHistory: (game): void => set({ historyOpen: true, historyGame: game ?? null }),
  closeHistoryGame: (): void => set({ historyGame: null }),
  closeHistory: (): void => set({ historyOpen: false, historyGame: null }),
}));
