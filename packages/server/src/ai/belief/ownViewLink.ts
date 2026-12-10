import type { PlayerObservation } from '../types';

/**
 * 解釋端用的記號（不影響決策）：AI 拿到一份觀察後，會另外做一份帶座位陣營的觀察（`{ ...obs, seatTeam }`）在那份上讀 Round 38 `ownView`。
 * 記下「這份是從哪一份做出來的」，練習覆盤拍照時（`shareOwnViewOffsets`）才找得到 AI 真正讀的那一組隨機抽樣。只記，不改任何快取。
 */
const derived = new WeakMap<PlayerObservation, PlayerObservation>();

/** `view` 是從 `src` 做出來、AI 接下來用來決策的那一份。 */
export function linkOwnViewView(src: PlayerObservation, view: PlayerObservation): void {
  if (src !== view) derived.set(src, view);
}

/** `obs` 和從它一路做出來的觀察（最外面在前，最多 8 層）。 */
export function ownViewChain(obs: PlayerObservation): PlayerObservation[] {
  const out = [obs];
  let o = derived.get(obs);
  while (o && out.length < 8 && !out.includes(o)) { out.push(o); o = derived.get(o); }
  return out;
}
