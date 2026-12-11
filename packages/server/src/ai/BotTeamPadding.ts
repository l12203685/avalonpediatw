/**
 * 機器人隊長的隊補到引擎人數（`GameServer` 的保底路徑；#545 (a)）。
 *
 * `fitTeamToSize`（game/teamSize.ts）照座位順序補人，不懂任何角色的私有資訊：`swapR1R2` 房 10 人第 1 局是 4 人車，
 * 上游照表派 3 人，補第 4 個人時可能補到派西的姆指——上游明明把兩根姆指都排除了。
 *
 * 這裡守派西的姆指規則（docs/avalon-wiki/角色/派西維爾.md〈派西維爾要點〉：前半區還沒分出梅林時盡量不踩拇指；兩根拇指一定有一壞），
 * 補人那一段（不是上游自己挑的人）：
 *   - 絕不補姆指（任何一局；補人是沒有資訊的填空，補姆指沒有好處）；
 *   - 第 1 局不補出夾住姆指的隊（同一根姆指兩側鄰座都在隊上，`PercivalR1Lead.sandwichesThumb`），也避開 1-1 固定無腦組合（`r1p1ComboOk`）；
 *     這兩條找不到時依序放寬，姆指那一條不放寬（真的湊不滿才退回原本的補法）。
 * 上游自己挑進來的人照留（例如 `percivalR1ThumbOnThumb` 的例外姆指）。其他角色照原本的座位順序補。
 */
import { fitTeamToSize } from '../game/teamSize';
import { r1p1ComboOk } from './forward/ForwardAgent';
import { sandwichesThumb, thumbOffsets } from './PercivalR1Lead';
import type { PlayerObservation } from './types';

/** 這位隊長補人時要守姆指規則：藍方派西自己當隊長、看得到兩根不同的姆指、座位都在桌上。 */
export function padKeepsThumbRules(obs: PlayerObservation | null | undefined, leaderId: string): obs is PlayerObservation {
  if (!obs) return false;
  const thumbs = obs.knownWizards ?? [];
  return obs.myRole === 'percival'
    && obs.myPlayerId === leaderId
    && (obs.seatTeam ?? obs.myTeam) === 'good'
    && obs.allPlayerIds.includes(leaderId)
    && thumbs.length === 2
    && thumbs[0] !== thumbs[1]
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
  // 候選照原本補人的順序（隊長先，再照座位），姆指一律不補。
  const cands = [...new Set([leaderId, ...seatOrder])].filter((id) => known.has(id) && !kept.includes(id) && !thumbs.includes(id));
  if (cands.length < need) return plain;
  const tries = combos(cands, need).map((add) => [...kept, ...add]);
  if ((obs.currentRound ?? 1) !== 1) return tries[0];
  const n = obs.allPlayerIds.length;
  const me = obs.allPlayerIds.indexOf(obs.myPlayerId);
  const offs = thumbOffsets(obs);
  const noSandwich = (t: string[]): boolean => !sandwichesThumb(t.map((id) => (obs.allPlayerIds.indexOf(id) - me + n) % n), offs, n);
  return tries.find((t) => noSandwich(t) && r1p1ComboOk(obs, t))
    ?? tries.find(noSandwich)
    ?? tries[0];
}
