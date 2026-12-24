/**
 * 派西的站邊（2026-12-24，#678）：每一次都先決定「A 是梅林／B 是梅林／還分不出來」，再照那個決定挑隊；投票、湖問同一個函式
 * （份量不一定一樣：拇指自己的派隊、隊長視角減半只有挑隊時算進份量，`percivalWorldRead` 位元 1、4）。
 *
 * 百科〈派西維爾〉（wiki-176）〈思考 SOP〉：派 A＝「信 A 梅 B 娜」的最佳隊、派 B 同理、不派 AB＝兩邊都站得住的最佳隊——三選一。
 * 站長 10/14「分不出就都不帶」；2026-12-15「只會有兩種世界」，分得出一點就選比較重的那邊，差距再小也選。
 *
 * 分得出來（照順序）：
 *   1. 確定的事實（任務、湖）只剩一個世界。從派票、投票讀出來的鐵紅（`IronRead.ts`）不算：派隊時不派他，這裡還沒接。
 *   2. 拇指自己做的事裡有一項可以比較的讀法指向比較重的那邊（`percivalThumbActs`）。
 *   3. 比較重的那邊到了 `percivalStanceTau`。
 * 任務、湖推翻原本的讀法時後驗跟著換邊，下一次問就是另一個世界；這裡不記得上一次站哪一邊。
 */
import type { AgentTuning } from './AgentTuning';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { percivalThumbWhites } from './belief/flowRead1210';
import { percivalConsistencyItems } from './belief/loyalFlowView';
import type { PlayerObservation } from './types';

/** `percivalStance` 的位元：分不出來時照比較差的那個世界挑、兩根都不帶。 */
export const STANCE_NONE = 1;
/** 分得出來時整隊照那個世界挑；不照抄拇指派過、還沒成功的那一整隊（強制局派了就出，只看乾淨，帶著他時不限）。 */
export const STANCE_WORLD = 2;
/** 第 1、2 局的非強制提議也照站邊（沒有這一位時只有第 1、2 局的強制局、第 3 局以後）。預設關：自我對打有變差的跡象（見 `docs/ai/PERCIVAL_CALIBRATION.md`），等站長裁。 */
export const STANCE_EARLY = 4;
/** 紅方兩勝：要兩張失敗的局可以兩根都帶（沒有別的隊差不多穩時）；2:2 的強制局只比乾不乾淨。 */
export const STANCE_LAST = 8;
/** 第 4 局 1:2 的規則（`r4MatchPoint`）不套到梅林、派西模仿忠臣的公開視角（#599）。 */
export const STANCE_R4_OWN = 16;

/** 沒有動作可以比時，比較重的那邊要到這裡才算分出來（`percivalStanceTau` 沒給時）。 */
export const STANCE_TAU = 0.65;
/** 兩個世界裡比較差的那個，差不到最好的這個比例 = 一樣好。 */
export const STANCE_NEAR = 0.85;
/** 紅方兩勝的第 4 局：整體穩到最穩的隊這個比例的，才照站的那一邊挑。 */
export const STANCE_KEY = 0.95;
/** 不帶拇指最好的隊不到帶一根的這個比例時才帶。 */
export const STANCE_CARRY = 0.8;

/** 整組關掉（之前的派西）：量測的基準、驗前幾層的測試用。 */
export const PERCIVAL_STANCE_OFF = { percivalStance: 0, percivalStanceTau: 0, percivalLeaderReads: 0, percivalWorldRead: 0, percivalForcedCopy: 0 } as const;

export interface PercivalStance {
  stance: 'A' | 'B' | 'none';
  /** 怎麼分出來的；分不出來 = null。 */
  why: 'certain' | 'acts' | 'share' | null;
  /** A（`knownWizards[0]`）是梅林的份量。 */
  q: number;
}

/** 拇指自己做的事指向誰是梅林：[A, B]。只算可以比較的讀法——回去帶派錯的隊長（`merlinReturn`）、第 1、2 局比另一根多的外白。預設只看到第 2 局的動作（`maxRound`），第 3 局起的還沒接。 */
export function percivalThumbActs(obs: PlayerObservation, maxRound = 2): [boolean, boolean] {
  const [A, B] = obs.knownWizards ?? [];
  const back = percivalConsistencyItems(obs, maxRound).filter((x) => x.term === 'merlinReturn');
  const whites = percivalThumbWhites(obs);
  return [whites > 0 || back.some((x) => x.offIfRed?.includes(A)), whites < 0 || back.some((x) => x.offIfRed?.includes(B))];
}

/** 站邊的規則本身；`alive` = 那個世界還沒被確定的事實排除。 */
export function stanceOf(q: number, alive: readonly [boolean, boolean], acts: readonly [boolean, boolean], tau: number): PercivalStance {
  if (!alive[0] || !alive[1]) return { stance: alive[0] ? 'A' : 'B', why: 'certain', q };
  if (Math.abs(q - 0.5) <= 1e-9) return { stance: 'none', why: null, q };
  const k = q > 0.5 ? 0 : 1;
  const why = acts[k] ? 'acts' : Math.max(q, 1 - q) >= tau ? 'share' : null;
  return { stance: why === null ? 'none' : k === 0 ? 'A' : 'B', why, q };
}

/** 這個派西現在站哪一邊；不是派西、沒有兩根拇指、沒有開（`percivalStance` = 0）、算不出來 = null。 */
export function percivalStance(obs: PlayerObservation, tuning: Readonly<Partial<AgentTuning>>): PercivalStance | null {
  const t = obs.knownWizards ?? [];
  if (!((tuning.percivalStance ?? 0) > 0) || obs.myRole !== 'percival' || obs.publicLoyalView === true || t.length !== 2 || t[0] === t[1]) return null;
  const p = bayesWorlds(obs, bayesOptionsOf(tuning));
  const [a, b] = [p.bitOf(t[0]), p.bitOf(t[1])];
  const m: [number, number] = [0, 0];
  p.worlds.forEach((w, i) => { if ((w & a) === 0 && (w & b) !== 0) m[0] += p.wts[i]; else if ((w & b) === 0 && (w & a) !== 0) m[1] += p.wts[i]; });
  if (!(m[0] + m[1] > 0)) return null;
  return stanceOf(m[0] / (m[0] + m[1]), [m[0] > 0, m[1] > 0], percivalThumbActs(obs), tuning.percivalStanceTau || STANCE_TAU);
}

const sameTeam = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));

/**
 * 拇指派過、還沒出任務成功的那一整隊（照抄等於替他背書，也讓別人看出派西信誰）。`swap`：把那根拇指換成我的那一隊也算（分不出來時）。
 * 回傳派過的那根拇指；不是 = null。
 */
export function thumbListOf(obs: PlayerObservation, team: readonly string[], swap: boolean): string | null {
  // 隊裡留著一整支出過任務成功的隊：是照派成功的隊，不是照抄拇指。
  if ((obs.questHistory ?? []).some((q) => (q.failCount ?? 0) === 0 && q.team.every((id) => team.includes(id)))) return null;
  for (const v of obs.voteHistory ?? []) {
    if (!(obs.knownWizards ?? []).includes(v.leader) || !Array.isArray(v.team)) continue;
    if (sameTeam(v.team, team)) return v.leader;
    if (swap && v.team.includes(v.leader) && !v.team.includes(obs.myPlayerId) && sameTeam(v.team.map((id) => (id === v.leader ? obs.myPlayerId : id)), team)) return v.leader;
  }
  return null;
}
