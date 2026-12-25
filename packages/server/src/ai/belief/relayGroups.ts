/**
 * 接力的一群人（百科忠臣那一篇的牌局範例：270／230／234 → 2370 多好；#678）：同一局好幾位隊長各自派出不同的隊，卻都帶到同一群人。
 * 每一位都要有自己的理由：和前面一模一樣的隊是照派，不算；自己帶自己不算；兩個人互相帶只算半次；觀察者自己的提議不是別人的看法，不算；
 * 觀察者自己也不列進去（他知道自己是誰）。
 * 後面的隊長坐過有他的隊、自己派卻不帶他：他拿掉的人就是他懷疑的人（〈差的那幾個人，就是他想說的話〉），抵掉一次。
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
  /** 每一位是哪幾次提議帶的（算進去的那幾次）。 */
  by: ReadonlyMap<string, readonly VoteRecord[]>;
  /** 看出這群人的那一次提議：最後一位帶到其中任何一個人的隊長（他不一定每個人都帶；理由照 `by` 掛）。 */
  last: VoteRecord;
}

/** 至少要幾位隊長各自派過隊，才看得出「一群人」。 */
export const RELAY_MIN_LEADERS = 3;

/** 同一隊（不看順序）。 */
export const sameTeam = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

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
    const vs = all.filter((v) => v.round === round);
    // 照派要和前面每一支隊比（包括觀察者自己的）。
    vs.forEach((v, i) => {
      if (v.leader !== me && !vs.slice(0, i).some((q) => sameTeam(q.team, v.team))) own.push(v);
    });
    if (own.length < RELAY_MIN_LEADERS) continue;
    const { backed, tainted } = lateClasses(obs, round);
    const led = new Set(own.map((v) => v.leader));
    // 坐過有 x 的隊（誰派的都算，他就在上面），自己派卻不帶 x 的隊長。
    const dropped = (x: string): number => new Set(vs.filter((v, i) => v.leader !== me && v.leader !== x && !v.team.includes(x)
      && vs.slice(0, i).some((q) => q.team.includes(x) && q.team.includes(v.leader))).map((v) => v.leader)).size;
    const brought = new Map<string, readonly VoteRecord[]>();
    const members = obs.allPlayerIds.filter((x) => {
      if (x === me || backed.has(x) || tainted.has(x)) return false;
      const by = own.filter((v) => v.leader !== x && v.team.includes(x) && (led.has(x) || !copied(v, x)));
      brought.set(x, by);
      const mutual = by.filter((v) => own.some((q) => q.leader === x && q.team.includes(v.leader))).length;
      return by.length - mutual / 2 - dropped(x) >= 2;
    });
    // 一個人不成一群。
    if (members.length < 2) continue;
    const last = own.filter((v) => members.some((x) => x !== v.leader && v.team.includes(x))).pop()!;
    out.push({ round, members, leaders: own.map((v) => v.leader), by: brought, last });
  }
  return out;
}
