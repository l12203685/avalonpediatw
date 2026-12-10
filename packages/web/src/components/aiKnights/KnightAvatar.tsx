import { useKnightAvatarUrl } from '../../services/knightAvatars';

/**
 * AI騎士 的頭貼（站長 2026-12-09）。`name` 是座位名／騎士名（`AI騎士_ED_02`）；這位騎士沒設頭貼 → 畫 `fallback`（預設什麼都不畫），
 * 畫面照舊。圖片載入失敗也退回 `fallback`。
 */
export default function KnightAvatar({
  name,
  size = 24,
  className = '',
  fallback = null,
  prefixOptional = false,
}: {
  name: string | null | undefined;
  size?: number;
  className?: string;
  fallback?: JSX.Element | null;
  prefixOptional?: boolean;
}): JSX.Element | null {
  const url = useKnightAvatarUrl(name, { prefixOptional });
  if (!url) return fallback;
  return (
    <img
      src={url}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      draggable={false}
      className={`flex-shrink-0 rounded-full border border-zinc-600 bg-zinc-800 object-cover ${className}`}
      style={{ width: size, height: size }}
      data-testid="knight-avatar"
      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
    />
  );
}
