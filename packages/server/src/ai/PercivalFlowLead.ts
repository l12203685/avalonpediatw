/**
 * 派西照資訊流挑隊（`AgentTuning.percivalFlowLead`，2026-12-10；Edward 派西校正 Spot 2、Spot 3，`docs/ai/PERCIVAL_CALIBRATION.md`）。
 *
 * 派西當隊長（10 人局、第 1 局第 2 次提議起或第 2 局；1-1 歸 `percivalR1Seats`），而且資訊流反推（`flowRead1210`）或梅林資訊
 * （`percivalMerlinInfo`）真的改到他的後驗時，候選隊只從 Edward 的五條世界線產生（「派西的三條世界線」＋「信 A 也可以分成派 A or 不派 A」）：
 *   1. 信 A＋派 A 2. 信 A＋不派 A 3. 信 B＋派 B 4. 信 B＋不派 B 5. 雙姆指交集、A、B 都不派。
 * 「信 A」= 只看 A 是梅林（B 是紅）的世界挑最乾淨的隊；「交集」= 整個後驗、兩根都不帶。每條線各出一隊（同分時決策亂數抽），
 * 再用整個後驗比「紅人數少於這一局失敗張數」的機率（「看怎樣的資訊最能讓任務拿下三藍」）：
 *   - 帶姆指的隊 ×`PERCIVAL_FLOW_THUMB_KEEP`（「一般能不派梅林就盡量不派」：派梅林＝多一個忠臣被丟在選擇外），
 *     以下三種情況不扣（Edward「例外：什麼時候要帶梅林」）：
 *       (1) 強制局（第 5 次提議）：「一定是開藍最優先」；
 *       (2) 公開共識一根鐵紅、另一根鐵藍（公開視角的確定層）；
 *       (3) 另一根姆指還沒動作過（沒派過隊、沒投過隊外白），這一根動作過，而且合起來明顯比較像梅林（P(梅林) ≥ `PERCIVAL_FLOW_LIKELY_MERLIN`）。
 *   - 不同時帶兩根姆指；不帶確定紅（`provenRedBar`）；不違反鐵邏輯（`ironTeamBreach`）。
 *   - 第 1 局照 10/14 裁定不帶姆指（`percivalNoThumbsR1`），只有姆指派姆指的例外（`percivalR1ThumbOnThumb`：被放進隊的那根可以帶）。
 *   - 被別的、讀起來偏藍（P(紅) < 0.5）的隊長派過的人 ×`PERCIVAL_FLOW_VOUCH`（Spot 2「5、9 ＋ 7」：7 是 1 給的好人資訊，1 偏好）。
 *   - 持湖者在隊上 ×`PERCIVAL_FLOW_LAKE`（Spot 2「0 有湖中，可能還是放最後選擇」）。
 * 其他時候（沒觸發、不是派西當隊長……）回傳原本的動作。最後一步仍是 `enforceIronRules`。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesWorlds, flowReadFired } from './belief/BayesBelief';
import { buildCertainty } from './belief/Certainty';
import { provenRedBar } from './ProvenRed';
import { ironTeamBreach } from './IronGate';
import { ironViewNow } from './IronRead';
import { currentLakeHolder } from './BlueRound47';
import { percivalNoThumbsR1Active, percivalR1ThumbException } from './PercivalThumbs';
import { publicView93 } from './Round93';

/** 帶姆指的隊（沒有例外時）乘的係數：「一般能不派梅林就盡量不派」。 */
export const PERCIVAL_FLOW_THUMB_KEEP = 0.8;
/** 例外 (3)：動作過的那根姆指 P(梅林) 到這裡算「明顯比較像梅林」。 */
export const PERCIVAL_FLOW_LIKELY_MERLIN = 0.6;
/** 被別的偏藍隊長派過的人（每人）。 */
export const PERCIVAL_FLOW_VOUCH = 1.05;
/** 持湖者在隊上。 */
export const PERCIVAL_FLOW_LAKE = 0.98;

/** 診斷計數（不影響決策）。 */
export const percivalFlowLeadStats = { decisions: 0, replaced: 0, thumbSent: 0 };

/** 這一個決定要不要走（不含「後驗有沒有被改到」）。 */
export function percivalFlowLeadApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (!((tuning.percivalFlowLead ?? 0) > 0)) return false;
  if (obs.myRole !== 'percival' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return false;
  if (obs.gamePhase !== 'team_select' || obs.currentLeader !== obs.myPlayerId || obs.playerCount !== 10 || obs.allPlayerIds.length !== 10) return false;
  const thumbs = obs.knownWizards ?? [];
  if (thumbs.length !== 2 || thumbs[0] === thumbs[1]) return false;
  const round = obs.currentRound ?? 1;
  if (round === 1) return (obs.voteHistory ?? []).some((v) => v.round === 1);
  return round === 2;
}

/** 五條世界線。 */
export type PercivalWorldline = 'trustA_sendA' | 'trustA_keepA' | 'trustB_sendB' | 'trustB_keepB' | 'neither';
export const PERCIVAL_WORLDLINES: readonly PercivalWorldline[] = ['trustA_sendA', 'trustA_keepA', 'trustB_sendB', 'trustB_keepB', 'neither'];

export interface PercivalLineCandidate {
  line: PercivalWorldline;
  team: string[];
  /** 這條線自己的世界裡的乾淨機率（含 ×vouch／×lake）。 */
  lineScore: number;
  /** 整個後驗下的乾淨機率（含 ×vouch／×lake）。 */
  clean: number;
  /** 最後比較用的分數（clean × 姆指扣分）。 */
  score: number;
}

export interface PercivalFlowPick {
  team: string[];
  score: number;
  line: PercivalWorldline;
  /** P(thumbs[0] 是梅林)。 */
  pFirstMerlin: number;
  /** 帶姆指不扣分的原因（沒有 = null）。 */
  exception: 'forced' | 'publicIron' | 'otherSilent' | null;
  candidates: PercivalLineCandidate[];
}

/** 姆指有沒有「動作過」：第 1–2 局非強制提議裡派過隊，或投過隊外白。 */
function acted(obs: PlayerObservation, t: string): boolean {
  return (obs.voteHistory ?? []).some((v) => v.attempt < 5 && (v.leader === t || (v.votes?.[t] === true && !v.team.includes(t))));
}

/** 新後驗下五條世界線的候選與最後的隊（不檢查閘門以外的條件）；沒有候選人時 null。 */
export function percivalFlowPick(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): PercivalFlowPick | null {
  const post = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0) return null;
  const ids = obs.allPlayerIds;
  const me = obs.myPlayerId;
  const round = obs.currentRound ?? 1;
  const size = AVALON_CONFIG[obs.playerCount]?.questTeams[round - 1] ?? 0;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  if (size <= 0) return null;
  const [A, B] = obs.knownWizards as [string, string];
  const ba = post.bitOf(A);
  const bb = post.bitOf(B);
  const pRed = new Map(ids.map((id) => { const b = post.bitOf(id); return [id, post.worlds.reduce((a, w, i) => a + ((w & b) !== 0 ? post.wts[i] : 0), 0)] as const; }));
  // 世界類別：A 是梅林（A 藍 B 紅）、B 是梅林。
  const isA = post.worlds.map((w) => (w & ba) === 0 && (w & bb) !== 0);
  const isB = post.worlds.map((w) => (w & bb) === 0 && (w & ba) !== 0);
  let pa = 0;
  let pb = 0;
  post.worlds.forEach((_, i) => { if (isA[i]) pa += post.wts[i]; else if (isB[i]) pb += post.wts[i]; });
  const pFirst = pa + pb > 0 ? pa / (pa + pb) : 0.5;
  // 第 1 局不帶姆指的裁定（例外：另一根姆指當隊長時放進隊的那一根）。
  const r1NoThumbs = percivalNoThumbsR1Active(tuning as AgentTuning, obs);
  const r1Allowed = r1NoThumbs ? percivalR1ThumbException(tuning as AgentTuning, obs) : null;
  const thumbOk = (t: string): boolean => !r1NoThumbs || t === r1Allowed;
  // 帶姆指不扣分的例外。
  let exception: PercivalFlowPick['exception'] = null;
  if ((obs.failCount ?? 0) >= 4) exception = 'forced';
  else {
    const pub = buildCertainty(publicView93(obs));
    if ((pub.isCertRed(A) && pub.isCertGood(B)) || (pub.isCertRed(B) && pub.isCertGood(A))) exception = 'publicIron';
  }
  const silentOk = (t: string): boolean => {
    const other = t === A ? B : A;
    const pt = t === A ? pFirst : 1 - pFirst;
    return acted(obs, t) && !acted(obs, other) && pt >= PERCIVAL_FLOW_LIKELY_MERLIN;
  };
  const barred = new Set(provenRedBar(tuning, obs));
  const lake = currentLakeHolder(obs);
  const vouched = new Set<string>();
  for (const v of obs.voteHistory ?? []) {
    if (v.attempt >= 5 || v.leader === me || (pRed.get(v.leader) ?? 1) >= 0.5) continue;
    for (const id of v.team) if (id !== v.leader && id !== me) vouched.add(id);
  }
  const view = ironViewNow(obs);
  const bonus = (team: readonly string[]): number => {
    let x = 1;
    for (const id of team) if (vouched.has(id)) x *= PERCIVAL_FLOW_VOUCH;
    if (lake && team.includes(lake)) x *= PERCIVAL_FLOW_LAKE;
    return x;
  };
  const cleanIn = (team: readonly string[], sel: ((i: number) => boolean) | null): number => {
    let mask = 0;
    for (const id of team) mask |= post.bitOf(id);
    let c = 0;
    let tot = 0;
    post.worlds.forEach((w, i) => {
      if (sel && !sel(i)) return;
      tot += post.wts[i];
      let x = w & mask;
      let n = 0;
      while (x) { x &= x - 1; n++; }
      if (n < need) c += post.wts[i];
    });
    return tot > 0 ? c / tot : 0;
  };
  // 所有大小正確、可以派的隊（鐵邏輯、確定紅、不同時帶兩根姆指、第 1 局的姆指裁定）。
  const teams: string[][] = [];
  const pick = (start: number, cur: string[]): void => {
    if (cur.length === size) {
      if (cur.includes(A) && cur.includes(B)) return;
      if ((cur.includes(A) && !thumbOk(A)) || (cur.includes(B) && !thumbOk(B))) return;
      if (cur.some((id) => barred.has(id))) return;
      if (ironTeamBreach(obs, cur, view).length > 0) return;
      teams.push([...cur]);
      return;
    }
    for (let k = start; k <= ids.length - (size - cur.length); k++) pick(k + 1, [...cur, ids[k]]);
  };
  pick(0, []);
  if (teams.length === 0) return null;
  const lines: { line: PercivalWorldline; sel: ((i: number) => boolean) | null; allow: (t: string[]) => boolean }[] = [
    { line: 'trustA_sendA', sel: (i) => isA[i], allow: (t) => t.includes(A) && !t.includes(B) },
    { line: 'trustA_keepA', sel: (i) => isA[i], allow: (t) => !t.includes(A) && !t.includes(B) },
    { line: 'trustB_sendB', sel: (i) => isB[i], allow: (t) => t.includes(B) && !t.includes(A) },
    { line: 'trustB_keepB', sel: (i) => isB[i], allow: (t) => !t.includes(A) && !t.includes(B) },
    { line: 'neither', sel: null, allow: (t) => !t.includes(A) && !t.includes(B) },
  ];
  const candidates: PercivalLineCandidate[] = [];
  for (const L of lines) {
    if (L.sel && !post.worlds.some((_, i) => L.sel!(i) && post.wts[i] > 0)) continue;
    let best: string[][] = [];
    let top = -1;
    for (const t of teams) {
      if (!L.allow(t)) continue;
      const s = cleanIn(t, L.sel) * bonus(t);
      if (s > top + 1e-12) { top = s; best = [t]; } else if (s > top - 1e-12) best.push(t);
    }
    if (best.length === 0) continue;
    // 同分不照座位序（11/10 裁定）：決策亂數抽一個。
    const team = best.length === 1 ? best[0] : best[Math.min(best.length - 1, Math.floor(Math.random() * best.length))];
    const clean = cleanIn(team, null) * bonus(team);
    const sent = team.includes(A) ? A : team.includes(B) ? B : null;
    const free = sent === null || exception !== null || silentOk(sent);
    candidates.push({ line: L.line, team, lineScore: top, clean, score: clean * (free ? 1 : PERCIVAL_FLOW_THUMB_KEEP) });
  }
  if (candidates.length === 0) return null;
  // 最高分；同分照線的順序裡先出現、且不帶姆指的（不帶姆指優先）。
  let chosen = candidates[0];
  for (const c of candidates.slice(1)) {
    const cThumb = c.team.includes(A) || c.team.includes(B);
    const bThumb = chosen.team.includes(A) || chosen.team.includes(B);
    if (c.score > chosen.score + 1e-12 || (Math.abs(c.score - chosen.score) <= 1e-12 && bThumb && !cThumb)) chosen = c;
  }
  const sent = chosen.team.includes(A) ? A : chosen.team.includes(B) ? B : null;
  const why = sent === null ? null : exception ?? (silentOk(sent) ? 'otherSilent' : null);
  return { team: chosen.team, score: chosen.score, line: chosen.line, pFirstMerlin: pFirst, exception: why, candidates };
}

/** `HeuristicAgent.act0` 的掛點：適用而且後驗被改到時換成 `percivalFlowPick` 的隊，其他時候原樣回傳。 */
export function percivalFlowLeadTeam(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  if (action.type !== 'team_select' || !percivalFlowLeadApplies(tuning, obs)) return action;
  if (!flowReadFired(obs, bayesOptionsOf(tuning))) return action;
  percivalFlowLeadStats.decisions += 1;
  const p = percivalFlowPick(tuning, obs);
  if (!p) return action;
  if ((obs.knownWizards ?? []).some((t) => p.team.includes(t))) percivalFlowLeadStats.thumbSent += 1;
  const same = p.team.length === action.teamIds.length && p.team.every((id) => action.teamIds.includes(id));
  if (same) return action;
  percivalFlowLeadStats.replaced += 1;
  return { ...action, teamIds: p.team };
}
