/**
 * AI騎士 v4 的評估：抽出來的決策點（`fidelityV3.ts` 的格式 ＋ v4 欄）→ v4 會做什麼。打分函式和上場（`imitation4.ts`）是同一組。
 * 沒換成 v4 的動作（湖中宣告、刺殺）照 v3 的向量。
 */
import { prepTeam } from './imitation';
import {
  lakeRows4, lakeScores4, pairCard, seatRows4, teamRank4, teamWeights4, voteRow4, voteScore4,
  type Imitation4Layer, type Model4,
} from './imitation4';
import type { TeamSpot4 } from './imitation4Features';
import { teamGroupOf, type VoteGroup } from './residual';
import {
  SIDE_OF, predictWith, spotOfRec, type KnightVectors, type LakeRec3, type PairRec4, type PredValue, type QuestRec3, type Rec3, type TeamRec3, type VoteRec3,
} from './fidelityV3';

export type Action4 = 'vote' | 'team' | 'lake' | 'pair';

export interface V4Spec {
  model: Model4;
  layer: Imitation4Layer | null;
  /** false = 只有全體那一層。 */
  withPlayer: boolean;
  /** 哪些動作用 v4（其他照 v3）。 */
  use: ReadonlySet<Action4>;
  v3: KnightVectors;
  /** 同一局同一個任務的「相認紅同隊」紀錄（`${j}|${r}`）。 */
  pairOf: ReadonlyMap<string, PairRec4>;
}

const rankIdx = (z: ArrayLike<number>): number[] => Array.from(z, (v, i) => [v, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, i]) => i);

export function spot4OfRec(r: TeamRec3): TeamSpot4 {
  const ix = (s: readonly number[]): number[] => s.map((x) => x - 1);
  return { S4: r.S4 ?? [], lm: ix(r.lm), lmSucc: r.lms ?? 0, pp: ix(r.pp), rej: r.rej ?? [], ru: r.ru ?? [], ls: r.ls ?? [] };
}

function team4(s: V4Spec, r: TeamRec3, role: string): number[][] | undefined {
  if (!r.S4) return undefined;
  const group = teamGroupOf(role, SIDE_OF(role));
  const w = teamWeights4(s.model, s.layer, group, s.withPlayer);
  if (!w) return undefined;
  const ctx = { round: r.r, attempt: r.a, rf: r.rf, bw: r.bw, group };
  const rows = seatRows4(r.S, r.S4, { k: r.sz, ...ctx });
  const prep = prepTeam(spotOfRec(r));
  const { order } = teamRank4(s.model, w, { rows, S: r.S, S4: r.S4, E3: prep.E, combos: prep.combos, spot4: spot4OfRec(r), k: r.sz, ctx });
  const blocked = new Set(r.bm ?? []);
  const seats = (c: number): number[] => prep.combos[c].map((i) => i + 1);
  const top1 = order.slice(0, 5).find((c) => !blocked.has(c));
  const first = top1 === undefined ? r.k : seats(top1);
  const rest = order.filter((c) => !blocked.has(c)).map(seats).filter((t) => t.join(',') !== first.join(','));
  return [first, ...rest.slice(0, 2)];
}

function vote4(s: V4Spec, r: VoteRec3, role: string): 0 | 1 | undefined {
  if (!r.x4) return undefined;
  const side = SIDE_OF(role);
  const group = `${teamGroupOf(role, side)}_${r.on ? 'on' : 'off'}` as VoteGroup;
  const z = voteScore4(s.model, s.layer, voteRow4(r.x, r.x4, group), group, r.x[1], s.withPlayer);
  const v: 0 | 1 = z >= 0 ? 1 : 0;
  if (side === 'good' && v === 1 && r.k === 0 && r.vb === 1) return 0;
  return v;
}

function lake4(s: V4Spec, r: LakeRec3, role: string): number[] | undefined {
  if (!r.X4 || r.c.length === 0) return undefined;
  const rows = lakeRows4(r.X, r.X4, { round: r.r, rf: r.rf, bw: r.bw, group: teamGroupOf(role, SIDE_OF(role)) });
  return rankIdx(lakeScores4(s.model, s.layer, rows, s.withPlayer)).slice(0, 3).map((i) => r.c[i]);
}

/** 相認紅同隊、沒人聽牌的紅方任務牌（`qf` 是因為隊上有認得的紅）。 */
export function isPairQuest(r: QuestRec3): boolean {
  return r.qf === 1 && r.rf < 2 && r.bw < 2;
}

function quest4(s: V4Spec, r: QuestRec3): 0 | 1 | undefined {
  if (!isPairQuest(r)) return undefined;
  const p = s.pairOf.get(`${r.j}|${r.r}`);
  if (!p) return undefined;
  return pairCard(s.model, p.x, r.k === 1 ? 'fail' : 'success') === 'fail' ? 1 : 0;
}

export function predictWith4(s: V4Spec, r: Rec3, role: string): PredValue {
  let v: PredValue | undefined;
  if (r.t === 'T' && s.use.has('team')) v = team4(s, r, role);
  else if (r.t === 'V' && s.use.has('vote')) v = vote4(s, r, role);
  else if (r.t === 'L' && s.use.has('lake')) v = lake4(s, r, role);
  else if (r.t === 'Q' && s.use.has('pair')) v = quest4(s, r);
  return v ?? predictWith(s.v3, r, role);
}
