/**
 * 雙人瓦（站長 2026-12-03）— client state：這一組的狀態（伺服器 `duo:state`）、對方在不在（`duo:partner`）、
 * 練習頁有沒有開著「雙人瓦」分頁、連結帶進來還沒用掉的邀請碼。
 *
 * 邀請碼記在 sessionStorage（同一個分頁重新整理後自動接回去；關掉分頁就忘了）。
 * 型別是 services/duo.ts 的結構複本（這裡不 import services：socket.ts 會 import 這個 store）。
 */
import { create } from 'zustand';

export const DUO_CODE_KEY = 'avalon_duo_code';

export interface DuoRecordView {
  games: number;
  meWins: number;
  themWins: number;
  bothWon: number;
  bothLost: number;
  meSeatWins: number;
  themSeatWins: number;
}

export interface DuoSideView {
  name: string;
  knightId: string;
  claimedKnightId: string | null;
  online: boolean;
}

export interface DuoStateView {
  code: string;
  you: 'host' | 'guest';
  host: DuoSideView;
  guest: DuoSideView | null;
  roomId: string | null;
  playing: boolean;
  record: DuoRecordView | null;
  canStart: boolean;
  blocker?: string;
}

export interface DuoPartnerNotice {
  roomId: string;
  state: 'away' | 'left' | 'back' | 'replaced';
  seat: number;
}

export function rememberDuoCode(code: string | null): void {
  try {
    if (code) sessionStorage.setItem(DUO_CODE_KEY, code);
    else sessionStorage.removeItem(DUO_CODE_KEY);
  } catch {
    // storage unavailable — this tab just won't auto-resume
  }
}

export function rememberedDuoCode(): string | null {
  try {
    return sessionStorage.getItem(DUO_CODE_KEY);
  } catch {
    return null;
  }
}

interface DuoStore {
  /** 練習頁的「雙人瓦」分頁開著嗎。 */
  open: boolean;
  /** 連結（#duo=XXXXXX）帶進來、還沒加入的邀請碼。 */
  pendingCode: string | null;
  state: DuoStateView | null;
  /** 對局中對方不見了（away／left）：顯示「讓百科代打／結束這局」。 */
  partner: DuoPartnerNotice | null;
  openDuo: (code?: string | null) => void;
  closeDuo: () => void;
  consumePendingCode: () => string | null;
  setState: (state: DuoStateView | null) => void;
  setPartner: (notice: DuoPartnerNotice | null) => void;
}

export const useDuoStore = create<DuoStore>((set, get) => ({
  open: false,
  pendingCode: null,
  state: null,
  partner: null,
  openDuo: (code): void => set({ open: true, ...(code ? { pendingCode: code } : {}) }),
  closeDuo: (): void => set({ open: false }),
  consumePendingCode: (): string | null => {
    const code = get().pendingCode;
    if (code) set({ pendingCode: null });
    return code;
  },
  setState: (state): void => {
    rememberDuoCode(state?.code ?? null);
    set((s) => ({
      state,
      // 對方回來了／房間換了：收掉代打的選項。
      partner: s.partner && state && s.partner.roomId === state.roomId && state.playing ? s.partner : null,
    }));
  },
  setPartner: (notice): void => set({ partner: notice }),
}));
