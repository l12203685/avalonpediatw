/**
 * AI騎士 頭貼（站長 2026-12-09）：公開清單（誰有頭貼）快取、座位名 → 圖片網址、上傳前在瀏覽器縮成 128×128 JPEG。
 * 沒有頭貼、伺服器是舊版、讀不到 → 一律回 null，畫面照舊。
 */
import { useEffect, useState } from 'react';
import { AVATAR_SIZE, avatarImageUrl, avatarKey, checkAvatarSource, knightPlayerIdFromName, squareCrop } from '../utils/knightAvatar';
import { tx } from '../i18n/tx';
import { SERVER_URL } from './serverUrl';

const TTL_MS = 5 * 60 * 1000;

let cache: { at: number; map: Map<string, { playerId: string; v: string }> } | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((fn) => fn());
}

/** 讀公開的頭貼清單（5 分鐘內不重讀；失敗就當沒有）。 */
export function loadKnightAvatars(force = false): Promise<void> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return Promise.resolve();
  if (inflight) return inflight;
  inflight = (async (): Promise<void> => {
    try {
      const res = await fetch(`${SERVER_URL}/api/knights/avatars`);
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { avatars?: Array<{ playerId?: unknown; v?: unknown }> };
      const map = new Map<string, { playerId: string; v: string }>();
      for (const a of body.avatars ?? []) {
        if (typeof a.playerId === 'string' && typeof a.v === 'string') map.set(avatarKey(a.playerId), { playerId: a.playerId, v: a.v });
      }
      cache = { at: Date.now(), map };
    } catch {
      cache = { at: Date.now(), map: cache?.map ?? new Map() };
    } finally {
      inflight = null;
      notify();
    }
  })();
  return inflight;
}

/** 玩家 ID → 頭貼網址（沒有 → null）。 */
export function knightAvatarUrlFor(playerId: string | null | undefined): string | null {
  if (!playerId || !cache) return null;
  const hit = cache.map.get(avatarKey(playerId));
  return hit ? avatarImageUrl(SERVER_URL, hit.playerId, hit.v) : null;
}

/** 座位名／騎士名 → 頭貼網址的 React hook。 */
export function useKnightAvatarUrl(name: string | null | undefined, opts: { prefixOptional?: boolean } = {}): string | null {
  const [, bump] = useState(0);
  const playerId = name ? knightPlayerIdFromName(name, opts) : null;
  useEffect(() => {
    if (!playerId) return undefined;
    const fn = (): void => bump((n) => n + 1);
    listeners.add(fn);
    void loadKnightAvatars();
    return (): void => { listeners.delete(fn); };
  }, [playerId]);
  return knightAvatarUrlFor(playerId);
}

/** 自己上傳或移除後，馬上重讀清單。 */
export function refreshKnightAvatars(): Promise<void> {
  return loadKnightAvatars(true);
}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file);
    return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 選的圖 → 置中裁成正方形 → 縮成 128×128 → 白底 JPEG（base64，不含前綴）。
 * canvas 重畫天然去掉 EXIF；伺服器收到後還會自己驗一次。
 */
export async function fileToAvatarJpegBase64(file: File): Promise<string> {
  const bad = checkAvatarSource(file);
  if (bad) throw new Error(bad);
  let img;
  try {
    img = await decode(file);
  } catch {
    throw new Error(tx('這張圖打不開，請換一張'));
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(tx('這個瀏覽器不能處理圖片'));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    const { sx, sy, side } = squareCrop(img.width, img.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img.source, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    for (const q of [0.85, 0.7, 0.55, 0.4]) {
      const url = canvas.toDataURL('image/jpeg', q);
      const b64 = url.slice(url.indexOf(',') + 1);
      // 伺服器上限 30 KB（原始位元組）。
      if (b64.length * 0.75 <= 29 * 1024) return b64;
    }
    throw new Error(tx('這張圖壓不到夠小，請換一張單純一點的'));
  } finally {
    img.close();
  }
}
