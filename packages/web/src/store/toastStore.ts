import { create } from 'zustand';
import { v4 as uuidv4 } from 'uuid';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: string;
  type: ToastType;
  message: string;
}

interface ToastStore {
  toasts: Toast[];
  addToast: (type: ToastType, message: string) => void;
  removeToast: (id: string) => void;
}

export const useToastStore = create<ToastStore>((set) => ({
  toasts: [],

  addToast: (type, message): void => {
    const id = uuidv4();
    set((state) => ({ toasts: [...state.toasts, { id, type, message }] }));
    // Auto-dismiss after 4s
    setTimeout(() => {
      set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
    }, 4000);
  },

  removeToast: (id): void => {
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
  },
}));

/** Convenience helpers — call outside React components */
export const toast = {
  success: (msg: string): void => useToastStore.getState().addToast('success', msg),
  error: (msg: string): void => useToastStore.getState().addToast('error', msg),
  info: (msg: string): void => useToastStore.getState().addToast('info', msg),
  warning: (msg: string): void => useToastStore.getState().addToast('warning', msg),
};
