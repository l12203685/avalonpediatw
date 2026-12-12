/**
 * 機器人隊長的隊補到引擎人數（`GameServer` 的保底路徑；#545 (a)）。
 *
 * `fitTeamToSize`（game/teamSize.ts）照座位順序補人，不懂任何角色的私有資訊：`swapR1R2` 房 10 人第 1 局是 4 人車，
 * 上游照表派 3 人，補第 4 個人時可能補到派西的姆指——上游明明把兩根姆指都排除了。
 *
 * 這裡守派西的姆指規則（docs/avalon-wiki/角色/派西維爾.md〈派西維爾要點〉：前半區還沒分出梅林時盡量不踩拇指；兩根拇指一定有一壞），
 * 補人那一段（不是上游自己挑的人），優先序（和 `IronGate.ironFixTeam` 一樣：鐵邏輯 > 不加姆指 > 不夾姆指／不派 1-1 禁組）：
 *   1. 鐵邏輯（IronGate.ts，`ironTeamBreach`；docs/avalon-wiki/入門基礎/鐵邏輯_正邏輯_反邏輯.md：依附規則、絕對正確的推論）最優先：
 *      只在不違反鐵邏輯的補法裡挑（補人不能把上游已經過閘門的隊補成違反）；
 *   2. 其中先找不補姆指的（補人是沒有資訊的填空，補姆指沒有好處）；
 *   3. 再找第 1 局不補出夾住姆指的隊（同一根姆指兩側鄰座都在隊上，`PercivalR1Lead.sandwichesThumb`）、避開 1-1 固定無腦組合（`r1p1ComboOk`），
 *      找不到依序放寬；不補姆指找不到鐵邏輯合法的，才補姆指（補得越少越先）；
 *   4. 留住上游所有人的補法都違反鐵邏輯 → 換掉上游的人（隊長在上游隊裡就一定留，換得越少越先），在鐵邏輯合法的隊裡照 2、3 的順序挑；
 *   5. 連換人都沒有鐵邏輯合法的隊 → 照原本的退路：不補姆指，依序放寬夾姆指／1-1 禁組（真的湊不滿才退回座位順序）。
 * 上游自己挑進來的人照留（例如 `percivalR1ThumbOnThumb` 的例外姆指；只有第 4 步才換）。其他角色照原本的座位順序補。
 */
import { fitTeamToSize } from '../game/teamSize';
import { r1p1ComboOk } from './forward/ForwardAgent';
import { ironTeamBreach } from './IronGate';
import { ironViewNow } from './IronRead';
import { sandwichesThumb, thumbOffsets } from './PercivalR1Lead';
import type { PlayerObservation } from './types';

/**
 * 這位隊長補人時要守姆指規則：藍方派西自己當隊長、看得到一或兩根不同的姆指、座位都在桌上。
 * 只有一根（莫甘娜沒開）＝一定是梅林：一樣不補（補人不出賣梅林；夾姆指只看兩根的情形）。
 */
export function padKeepsThumbRules(obs: PlayerObservation | null | undefined, leaderId: string): obs is PlayerObservation {
  if (!obs) return false;
  const thumbs = obs.knownWizards ?? [];
  return obs.myRole === 'percival'
    && obs.myPlayerId === leaderId
    && (obs.seatTeam ?? obs.myTeam) === 'good'
    && obs.allPlayerIds.includes(leaderId)
    && (thumbs.length === 1 || (thumbs.length === 2 && thumbs[0] !== thumbs[1]))
    && thumbs.every((id) => id !== leaderId && obs.allPlayerIds.includes(id));
}

function combos<T>(xs: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  const out: T[][] = [];
  xs.forEach((x, i) => { for (const rest of combos(xs.slice(i + 1), k - 1)) out.push([x, ...rest]); });
  return out;
}

/**
 * 和 `fitTeamToSize` 一樣先留隊長與上游挑的人（去重、去掉不在桌上的、截到 `size`），再補人；
 * 隊長是守姆指規則的派西時（`padKeepsThumbRules`），補的人照上面的規則挑，其他照座位順序。
 */
export function padBotTeam(
  obs: PlayerObservation | null | undefined,
  preferred: readonly string[],
  size: number,
  leaderId: string,
  seatOrder: readonly string[],
): string[] {
  const plain = fitTeamToSize(preferred, size, leaderId, seatOrder);
  if (!padKeepsThumbRules(obs, leaderId)) return plain;
  const known = new Set(seatOrder);
  const kept: string[] = [];
  const keep = (id: string): void => {
    if (kept.length < size && known.has(id) && !kept.includes(id)) kept.push(id);
  };
  if (preferred.length === 0 || preferred.includes(leaderId)) keep(leaderId);
  for (const id of preferred) keep(id);
  const need = size - kept.length;
  if (need <= 0) return kept;
  const thumbs = obs.knownWizards ?? [];
  // 候選照原本補人的順序（隊長先，再照座位）；k＝這組補了幾根姆指。
  const cands = [...new Set([leaderId, ...seatOrder])].filter((id) => known.has(id) && !kept.includes(id));
  const addedThumbs = (add: readonly string[]): number => add.filter((id) => thumbs.includes(id)).length;
  const tries = combos(cands, need).map((add) => ({ t: [...kept, ...add], k: addedThumbs(add) }));
  if (tries.length === 0) return plain;
  const withThumbs = (k: number): string[][] => tries.filter((x) => x.k === k).map((x) => x.t);
  let ironOk: (t: string[]) => boolean = () => true;
  let ironRead = false;
  try {
    const view = ironViewNow(obs);
    ironOk = (t: string[]): boolean => ironTeamBreach(obs, t, view).length === 0;
    ironRead = true;
  } catch {
    // 鐵邏輯讀不出來 → 不用這一層排序，也不為它補姆指（補人不能因此失敗）。
  }
  const r1 = (obs.currentRound ?? 1) === 1;
  const n = obs.allPlayerIds.length;
  const me = obs.allPlayerIds.indexOf(obs.myPlayerId);
  const offs = thumbOffsets(obs);
  const noSandwich = (t: string[]): boolean => !r1 || thumbs.length !== 2 || !sandwichesThumb(t.map((id) => (obs.allPlayerIds.indexOf(id) - me + n) % n), offs, n);
  const comboOk = (t: string[]): boolean => !r1 || r1p1ComboOk(obs, t);
  const ironTiers: ((t: string[]) => boolean)[] = [
    (t: string[]): boolean => ironOk(t) && noSandwich(t) && comboOk(t),
    (t: string[]): boolean => ironOk(t) && noSandwich(t),
    ironOk,
  ];
  const plainTiers: ((t: string[]) => boolean)[] = [
    (t: string[]): boolean => noSandwich(t) && comboOk(t),
    noSandwich,
    (): boolean => true,
  ];
  const pick = (pool: string[][], tiers: ((t: string[]) => boolean)[]): string[] | undefined => {
    for (const ok of tiers) {
      const hit = pool.find((t) => { try { return ok(t); } catch { return false; } });
      if (hit) return hit;
    }
    return undefined;
  };
  const pickIron = (pool: { t: string[]; k: number }[]): string[] | undefined => {
    for (let k = 0; k <= thumbs.length; k++) {
      const hit = pick(pool.filter((x) => x.k === k).map((x) => x.t), ironTiers);
      if (hit) return hit;
    }
    return undefined;
  };
  if (ironRead) {
    // 鐵邏輯合法：補的姆指越少越先（0、1、2 根），同數再看夾姆指／1-1 禁組。
    const hit = pickIron(tries);
    if (hit) return hit;
    // 留住上游所有人的補法都違反鐵邏輯 → 換掉上游的人（隊長在上游隊裡就一定留；上游沒挑人時預設補的隊長也能換），換得越少越先；
    // 同樣只在鐵邏輯合法的隊裡挑，補的姆指越少越先，再看夾姆指／1-1 禁組（Codex review of #546）。
    const lockLeader = preferred.includes(leaderId);
    const movable = kept.filter((id) => !(lockLeader && id === leaderId));
    for (let drop = 1; drop <= movable.length; drop++) {
      const pool: { t: string[]; k: number }[] = [];
      for (const gone of combos(movable, drop)) {
        const stay = kept.filter((id) => !gone.includes(id));
        for (const add of combos(cands, size - stay.length)) pool.push({ t: [...stay, ...add], k: addedThumbs(add) });
      }
      const swapped = pickIron(pool);
      if (swapped) return swapped;
    }
  }
  // 連換人都沒有鐵邏輯合法的隊 → 原本的退路（不補姆指；湊不滿就座位順序）。
  return pick(withThumbs(0), plainTiers) ?? plain;
}
