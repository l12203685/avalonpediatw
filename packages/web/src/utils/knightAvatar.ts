/**
 * AI騎士 頭貼（站長 2026-12-09）：網頁端的純函式——檔案檢查、座位名 → 玩家 ID、圖片網址、正方形裁切。
 * 圖片實際縮成 128×128 JPEG 是 `services/knightAvatars.ts`（要用瀏覽器 canvas）；伺服器再自己驗一次尺寸、去掉 EXIF。
 */

import { tx } from '../i18n/tx';

export const AVATAR_SIZE = 128;
export const AVATAR_SOURCE_MAX_BYTES = 1024 * 1024;
export const AVATAR_ACCEPT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** 選的原圖：只收 png／jpg／webp、≤ 1 MB。回 null = 可以；否則是給玩家看的原因。 */
export function checkAvatarSource(file: { type: string; size: number }): string | null {
  if (!(AVATAR_ACCEPT_TYPES as readonly string[]).includes(file.type)) return tx('只能上傳 png、jpg 或 webp 圖片');
  if (file.size > AVATAR_SOURCE_MAX_BYTES) return tx`圖片太大（${(file.size / 1024 / 1024).toFixed(1)} MB），請選 1 MB 以下的`;
  if (file.size <= 0) return tx('這個檔案是空的');
  return null;
}

/**
 * 房間座位名（`AI騎士_ED`、`AI騎士_ED_02`、或已省掉前綴的 `ED_02`）→ 玩家 ID（`ED`）。
 * 百科、不是 AI騎士 的名字 → null（真人的名字不會拿去對頭貼）。
 */
export function knightPlayerIdFromName(name: string, opts: { prefixOptional?: boolean } = {}): string | null {
  const trimmed = name.trim();
  const hasPrefix = /^AI騎士_/.test(trimmed);
  if (!hasPrefix && !opts.prefixOptional) return null;
  const id = trimmed.replace(/^AI騎士_/, '').replace(/_\d{2,3}$/, '').trim();
  if (!id || id === '百科') return null;
  return id;
}

/** 和伺服器 `normalizePlayerIdKey` 一樣的正規化（NFKC、去空白、小寫）。 */
export function avatarKey(playerId: string): string {
  return playerId.normalize('NFKC').trim().toLowerCase();
}

export function avatarImageUrl(serverUrl: string, playerId: string, version: string): string {
  return `${serverUrl}/api/knights/avatar/${encodeURIComponent(playerId)}?v=${encodeURIComponent(version)}`;
}

/** 置中裁成正方形：回要從原圖取的區塊。 */
export function squareCrop(width: number, height: number): { sx: number; sy: number; side: number } {
  const side = Math.min(width, height);
  return { sx: Math.floor((width - side) / 2), sy: Math.floor((height - side) / 2), side };
}
