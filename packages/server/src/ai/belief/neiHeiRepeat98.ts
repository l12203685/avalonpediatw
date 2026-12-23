/**
 * 第 98 回合 C `neiHeiRepeat98`（站長 12/03：AI騎士 派隊沒有用前面的內黑——不是「別派內黑的人」，而是讀內黑在說什麼；
 * 同日更正：要把同一個人前後的票合起來讀——他贊成過的隊（含外白）和他內黑的隊的差別，就是他懷疑的人）。
 *
 * 每一次內黑（X 在隊上、不是隊長、非強制、投反對）：找 X 在這之前贊成過的隊（非強制、在不在隊上都算）裡和這一隊重疊最多的那一隊 A*（同樣多取最近的），
 * D = 這一隊 − X − A*（X 懷疑的人）。之前沒有贊成過任何隊、或 D 是空的 → 不算。
 * 每一個世界乘上真人牌譜量到的比例 [X 是紅？][D 裡有紅？]（分 |D| = 1、2、3 以上）；兩邊的世界都算，含 X 是紅、故意內黑陷害的世界。
 * 比例是「同一個 X 陣營裡」的條件比例：X 自己因為內黑看起來比較藍，信念的投票格子已經算過，這裡只加 D 的部分，不重算。
 * 一次內黑一項，同一個人重複內黑會累積（局 1203：1 外白 678 之後內黑 1679 → D = {9}；再內黑 1379、1389 → D = {3, 9}）。
 *
 * 真人牌譜（十人局 2,234 局，`scripts/neihei98.py`，表 `docs/ai/gap/r98/neihei_diff.md`）：比例 = 同一個 X 陣營裡，D 有紅／沒紅在內黑裡的比例 ÷ 在對照
 * （同一個做法、換成 X 在隊上投贊成）裡的比例。|D| = 1：X 是藍時 D 裡有紅 49.0%（對照 37.2%）→ 1.316／0.812；X 是紅時 35.4%（31.8%）。
 * 偶數局、奇數局兩半各算一次，|D| = 1、2 每一格差不到 0.08（|D| = 3 以上的紅方格例外，樣本少）。
 */
import type { PlayerObservation } from '../types';

/** [|D| = 1, 2, 3+][X 是紅？][D 裡有紅？]：同一個 X 陣營裡，真人內黑 ÷ 在隊上投贊成的對照（全部真人局）。 */
export const NEIHEI_DIFF_98: readonly (readonly (readonly [number, number])[])[] = [
  [[0.812, 1.316], [0.947, 1.113]],
  [[0.864, 1.086], [0.999, 1.001]],
  [[0.798, 1.078], [0.693, 1.157]],
];

/** 一次內黑的差別：X、D、|D| 的格（0 = 1 人、1 = 2 人、2 = 3 人以上）、哪一次提議。 */
export interface NeiHeiDiff98 { voter: string; suspects: string[]; cell: number; record: PlayerObservation['voteHistory'][number] }

/** 紀錄裡每一次（不是 `me` 的）內黑的差別（見檔頭）。 */
export function neiHeiDiffs98(records: PlayerObservation['voteHistory'], me: string): NeiHeiDiff98[] {
  const approved = new Map<string, Set<string>[]>();
  const out: NeiHeiDiff98[] = [];
  for (const v of records) {
    if ((v.attempt ?? 1) >= 5 || !v.votes) continue;
    const team = new Set(v.team);
    for (const id of v.team) {
      if (id === v.leader || id === me || v.votes[id] !== false) continue;
      const prev = approved.get(id);
      if (!prev || prev.length === 0) continue;
      let best = 0;
      for (let i = 1; i < prev.length; i++) {
        const a = [...prev[i]].filter((x) => team.has(x)).length;
        const b = [...prev[best]].filter((x) => team.has(x)).length;
        if (a >= b) best = i;
      }
      const suspects = v.team.filter((x) => x !== id && !prev[best].has(x));
      if (suspects.length > 0) out.push({ voter: id, suspects, cell: Math.min(suspects.length, 3) - 1, record: v });
    }
    for (const id of Object.keys(v.votes)) if (v.votes[id] === true) {
      const list = approved.get(id) ?? [];
      list.push(team);
      approved.set(id, list);
    }
  }
  return out;
}
