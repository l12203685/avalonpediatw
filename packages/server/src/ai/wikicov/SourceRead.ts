/**
 * 缺口 9：刺客讀資訊的源頭與跟隨（`wcSourceReadWC`）。
 *
 * 百科來源 W12-21〈刺客 - 如何找出梅林〉源頭與跟隨（時間優先）、W12-15：
 * > 同一份正確資訊先出現的是梅林，跟隨鞏固的是派西。
 * > 正確資訊能追溯到別人派票（只是吃別人的資訊）的人往外放。
 *
 * 刺客看自己知道的紅（刺殺時有整份紅方名單就連奧伯倫一起算；紅方不能被刺）：一次非強制的提議沒有看得到的紅 = 一份「正確資訊」。隊長以外的隊員全都在前面
 * 別的隊長的一份正確資訊裡出現過 = 跟隨；否則 = 源頭。原本的刺殺目標只當過跟隨、從來不是源頭 → 改刺當過最多次源頭的人
 * （不是看得到的紅、不是自己；同分照雜湊）。其他情況照原本的目標。1 = 開；0 = 關。
 */
import type { AgentTuning } from '../AgentTuning';
import type { PlayerObservation } from '../types';

/** 刺客知道的紅：自己、看得到的隊友，以及刺殺時才公開的整份紅方名單（含奧伯倫；不能刺紅方）。 */
function redsOf(obs: PlayerObservation): Set<string> {
  return new Set([...(obs.knownEvils ?? []), ...(obs.allEvilIds ?? []), obs.myPlayerId]);
}

export interface SourceCountWC { source: number; follow: number }

export function sourceCountsWC(obs: PlayerObservation): Map<string, SourceCountWC> {
  const reds = redsOf(obs);
  const out = new Map<string, SourceCountWC>();
  const earlier: Array<{ leader: string; team: Set<string> }> = [];
  for (const v of obs.voteHistory) {
    if (v.attempt >= 5 || v.team.some((id) => reds.has(id))) continue;
    if (!reds.has(v.leader)) {
      const others = v.team.filter((id) => id !== v.leader);
      const followed = others.length > 0 && earlier.some((e) => e.leader !== v.leader && others.every((id) => e.team.has(id)));
      const c = out.get(v.leader) ?? { source: 0, follow: 0 };
      if (followed) c.follow++; else c.source++;
      out.set(v.leader, c);
    }
    earlier.push({ leader: v.leader, team: new Set(v.team) });
  }
  return out;
}

/** 新的刺殺目標；照原本 = null。 */
export function sourceReadTargetWC(tuning: Readonly<AgentTuning>, obs: PlayerObservation, target: string): string | null {
  if (!((tuning.wcSourceReadWC ?? 0) > 0) || obs.myRole !== 'assassin') return null;
  const counts = sourceCountsWC(obs);
  const t = counts.get(target);
  if (!t || t.source > 0 || t.follow === 0) return null;
  const reds = redsOf(obs);
  const tie = (id: string): number => {
    let h = 0x811c9dc5;
    for (const ch of `${id}|${obs.myPlayerId}|${obs.voteHistory.length}|wcsrc`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    return h;
  };
  const best = [...counts.entries()]
    .filter(([id, c]) => !reds.has(id) && c.source > 0)
    .sort((a, b) => b[1].source - a[1].source || tie(a[0]) - tie(b[0]));
  return best.length > 0 ? best[0][0] : null;
}
