/**
 * 接力的一群人（〈忠臣_雜魚_平民〉牌局範例：270／230／234 → 2370 多好；#678）：同一局好幾位隊長各自派出不同的隊，卻都帶到同一群人。
 * 每一位都要有自己的理由：和前面一模一樣的隊是照派，不算；自己帶自己不算；兩個人互相帶只算半次；觀察者自己的提議不是別人的看法，不算；
 * 觀察者自己也不列進去（他知道自己是誰）。
 * 任務、湖的結果已經講過的人不列：大家帶他是照著結果走，不是新的看法（〈跟風與資訊瀑布〉）。純計算，區間判斷法也可以用。
 */
import type { PlayerObservation, VoteRecord } from '../types';
import { lateClasses } from './loyalFlowView';

export interface RelayGroup {
  round: number;
  /** 被兩位以上隊長各自帶過的人（座位順序；裡面沒有先後之分）。 */
  members: string[];
  /** 各自派隊的隊長（照時間）。 */
  leaders: string[];
  /** 最後一位帶到這群人的隊長的那一次提議。 */
  last: VoteRecord;
}

/** 至少要幾位隊長各自派過隊，才看得出「一群人」。 */
export const RELAY_MIN_LEADERS = 3;

const sameTeam = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

/**
 * `copied(v, x)`：這一次提議帶 x 是抄別人、疊別人的（不是自己的理由），不算一份（站長 Spot 2 的 9：3、4 都去疊他，讀成偏紅，不是接力）。
 * x 自己這一局已經派過隊的話照算：他的隊攤在桌上，帶他是接他的隊。
 */
export function relayGroups(obs: PlayerObservation, copied: (v: VoteRecord, x: string) => boolean = () => false): RelayGroup[] {
  const me = obs.myPlayerId;
  const out: RelayGroup[] = [];
  const all = obs.voteHistory ?? [];
  for (const round of new Set(all.map((v) => v.round))) {
    const own: VoteRecord[] = [];
    // 照派要和前面每一支隊比（包括觀察者自己的）。
    all.filter((v) => v.round === round).forEach((v, i, vs) => {
      if (v.leader !== me && !vs.slice(0, i).some((q) => sameTeam(q.team, v.team))) own.push(v);
    });
    if (own.length < RELAY_MIN_LEADERS) continue;
    const { backed, tainted } = lateClasses(obs, round);
    const led = new Set(own.map((v) => v.leader));
    const members = obs.allPlayerIds.filter((x) => {
      if (x === me || backed.has(x) || tainted.has(x)) return false;
      const by = own.filter((v) => v.leader !== x && v.team.includes(x) && (led.has(x) || !copied(v, x)));
      const mutual = by.filter((v) => own.some((q) => q.leader === x && q.team.includes(v.leader))).length;
      return by.length - mutual / 2 >= 2;
    });
    // 一個人不成一群。
    if (members.length < 2) continue;
    const last = own.filter((v) => members.some((x) => x !== v.leader && v.team.includes(x))).pop()!;
    out.push({ round, members, leaders: own.map((v) => v.leader), last });
  }
  return out;
}
