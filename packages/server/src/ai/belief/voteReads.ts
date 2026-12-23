/**
 * 一份證據只算一次（`AgentTuning.evidenceOnce`，百科 221、222、148、38、50、177）。純計算：只看公開紀錄，不 import 決策模組。
 */
import type { PlayerObservation } from '../types';
import { failCards } from '../missionFacts';

type Obs = Pick<PlayerObservation, 'questHistory' | 'lakeHistory'>;
type VoteRecord = PlayerObservation['voteHistory'][number];

/** 照派打折的常數（真人牌譜分兩半驗證；`docs/ai/LOYAL_VIEW.md` §19）。 */
export const SOURCE_RULE = { defaultMove: 0.25, defaultAll: true };

const same = (a: readonly string[], b: readonly string[]): number => a.filter((id) => b.includes(id)).length;

/** `a` 是不是和更早的 `b` 同一個核心：同一支隊，或同樣那幾個人只換（多）一個；核心至少三個人。 */
export function sameCore(a: readonly string[], b: readonly string[]): boolean {
  return same(a, b) >= Math.max(3, a.length - 1);
}

/**
 * 每一次提議（和它的票）算幾份證據：同一個核心第 k 次 = 1／√k；隊長有自己的來源（坐過失敗的任務、持過湖、自己別的隊開過全藍）時，
 * 他第一次派這個核心算滿一份。照派剛開過全藍的那一支隊是大家都會做的動作，再乘 `defaultMove`。
 */
export function sourceWeights(records: readonly VoteRecord[], obs: Obs): Float64Array {
  const quests = obs.questHistory ?? [];
  const lakes = obs.lakeHistory ?? [];
  return Float64Array.from(records, (v, ix) => {
    let k = 1;
    let mine = false;
    for (let j = 0; j < ix; j++) {
      const u = records[j];
      if (!sameCore(v.team, u.team)) continue;
      k++;
      if (u.leader === v.leader) mine = true;
    }
    const before = quests.filter((q) => q.round < v.round);
    const clean = before.filter((q) => failCards(q) === 0);
    const last = clean[clean.length - 1];
    const copy = last !== undefined && last.team.every((id) => v.team.includes(id));
    if (k === 1 && !copy) return 1;
    const own = !mine && (before.some((q) => failCards(q) > 0 && q.team.includes(v.leader))
      || lakes.some((l) => l.round < v.round && l.holderId === v.leader));
    if (own) return 1;
    return (copy ? SOURCE_RULE.defaultMove : 1) / Math.sqrt(copy && !SOURCE_RULE.defaultAll ? 1 : k);
  });
}

/** 正常票：在隊上（或自己派的隊）贊成、不在隊上反對；隊長自己不上又反對也算（〈黑白球投票〉）。 */
export function normalVote(v: VoteRecord, id: string): boolean {
  return v.votes[id] === true ? v.team.includes(id) || v.leader === id : !v.team.includes(id);
}
