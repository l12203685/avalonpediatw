import { RECORD_SVG_LOGO } from './recordSheetSvg';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = (): void => resolve(img);
    img.onerror = (): void => reject(new Error('image load failed'));
    img.src = src;
  });
}

/** 牌譜圖的 SVG → PNG，右上角加百科標誌（標誌讀不到就不放，圖照樣給）。在瀏覽器裡畫，牌譜不會送到伺服器。 */
export async function recordSvgToPng({ svg, width, height }: { svg: string; width: number; height: number }): Promise<Blob> {
  const [sheet, logo] = await Promise.all([
    loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`),
    loadImage('/icon-192.png').catch(() => null),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  ctx.drawImage(sheet, 0, 0, width, height);
  if (logo) {
    const { x, y, size, radius } = RECORD_SVG_LOGO;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + size, y, x + size, y + size, radius);
    ctx.arcTo(x + size, y + size, x, y + size, radius);
    ctx.arcTo(x, y + size, x, y, radius);
    ctx.arcTo(x, y, x + size, y, radius);
    ctx.clip();
    ctx.drawImage(logo, x, y, size, size);
    ctx.restore();
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))), 'image/png');
  });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (): void => resolve(String(reader.result));
    reader.onerror = (): void => reject(new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}
