/**
 * 派西照資訊流挑隊（`AgentTuning.percivalFlowLead`，2026-12-10；Edward 派西校正 Spot 2、Spot 3，`docs/ai/PERCIVAL_CALIBRATION.md`）。
 *
 * 派西當隊長（10 人局、第 1 局第 2 次提議起或第 2 局；1-1 歸 `percivalR1Seats`），而且資訊流反推（`flowRead1210`）或梅林資訊
 * （`percivalMerlinInfo`）真的改到他的後驗時，候選隊只從 Edward 的五條世界線產生（「派西的三條世界線」＋「信 A 也可以分成派 A or 不派 A」）：
 *   1. 信 A＋派 A 2. 信 A＋不派 A 3. 信 B＋派 B 4. 信 B＋不派 B 5. 雙姆指交集、A、B 都不派。
 * 「信 A」= 只看 A 是梅林（B 是紅）的世界挑最乾淨的隊；「交集」= 整個後驗、兩根都不帶。每條線各出一隊，
 * 再用整個後驗比「紅人數少於這一局失敗張數」的機率（「看怎樣的資訊最能讓任務拿下三藍」）：
 *   - 派西一定在自己的隊上（持湖者是自己時不扣 ×lake）。
 *   - 「信 A 不派 A」「信 B 不派 B」和「都不派」可以派的隊一樣、最後比的分數也一樣（整個後驗、不扣姆指），所以最後一定不會贏過「都不派」：
 *     這兩條線只留在候選清單裡給解釋用（Edward 的五條線），不參加最後的比較，不會影響同分。
 *   - 同分（線內挑隊、線之間比較）：先不帶姆指，再照隊伍與局面的雜湊（不照座位序，11/10 裁定；不用亂數，解釋重播一定是同一隊）。
 *   - 帶姆指的隊 ×`PERCIVAL_FLOW_THUMB_KEEP`（「一般能不派梅林就盡量不派」：派梅林＝多一個忠臣被丟在選擇外），
 *     以下三種情況不扣（Edward「例外：什麼時候要帶梅林」）：
 *       (1) 強制局（第 5 次提議）：「一定是開藍最優先」；
 *       (2) 公開共識這一根鐵藍、另一根鐵紅（公開視角的確定層；帶的是公認鐵紅的那根照樣扣）；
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

/** 診斷計數（不影響決策；解釋重播不算）。 */
export const percivalFlowLeadStats = { decisions: 0, replaced: 0, thumbSent: 0 };

/** 這一個決定要不要走（不含「後驗有沒有被改到」）。 */
export function percivalFlowLeadApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (!((tuning.percivalFlowLead ?? 0) > 0)) return false;
  if (obs.myRole !== 'percival' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return false;
  if (obs.gamePhase !== 'team_select' || obs.currentLeader !== obs.myPlayerId || obs.playerCount !== 10 || (obs.allPlayerIds ?? []).length !== 10) return false;
  if (!thumbsOf(obs)) return false;
  const round = obs.currentRound ?? 1;
  if (round === 1) return (obs.voteHistory ?? []).some((v) => v.round === 1);
  return round === 2;
}

/** 兩根不同、都在桌上、都不是自己的姆指；不是的話 null。 */
function thumbsOf(obs: PlayerObservation): [string, string] | null {
  const t = obs.knownWizards ?? [];
  const ids = obs.allPlayerIds ?? [];
  if (t.length !== 2 || t[0] === t[1] || !ids.includes(t[0]) || !ids.includes(t[1]) || t.includes(obs.myPlayerId)) return null;
  return [t[0], t[1]];
}

/** 五條世界線。 */
export type PercivalWorldline = 'trustA_sendA' | 'trustA_keepA' | 'trustB_sendB' | 'trustB_keepB' | 'neither';
export const PERCIVAL_WORLDLINES: readonly PercivalWorldline[] = ['trustA_sendA', 'trustA_keepA', 'trustB_sendB', 'trustB_keepB', 'neither'];
/** 參加最後比較的線（「信 X 不派 X」被「都不派」支配，只給解釋用）。 */
export const PERCIVAL_DECIDING_LINES: readonly PercivalWorldline[] = ['trustA_sendA', 'trustB_sendB', 'neither'];

export interface PercivalLineCandidate {
  line: PercivalWorldline;
  team: string[];
  /** 這條線自己的世界裡的乾淨機率（含 ×vouch／×lake）。 */
  lineScore: number;
  /** 整個後驗下的乾淨機率（含 ×vouch／×lake）。 */
  clean: number;
  /** 最後比較用的分數（clean × 姆指扣分）。 */
  score: number;
  /** 有沒有參加最後的比較（`PERCIVAL_DECIDING_LINES`）。 */
  deciding: boolean;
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

/** 姆指有沒有「動作過」：非強制提議裡派過隊，或投過隊外白。 */
function acted(obs: PlayerObservation, t: string): boolean {
  return (obs.voteHistory ?? []).some((v) => v.attempt < 5 && (v.leader === t || (v.votes?.[t] === true && !(v.team ?? []).includes(t))));
}

/** 同分的順序：隊伍＋局面的雜湊（FNV-1a；不照座位序，也不用亂數——解釋重播和實際決定一定一樣）。 */
function tieKey(obs: PlayerObservation, team: readonly string[]): number {
  const s = `pfl|${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${(obs.voteHistory ?? []).length}|${[...team].sort().join(',')}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

const SCORE_TOL = 1e-12;

/**
 * 帶姆指 `sent` 不扣分的原因（沒有 = null）：強制局；公開確定層 `sent` 鐵藍、另一根 `other` 鐵紅（審查 #6：帶的是公認鐵紅的那根不算）；
 * 另一根沒動作而這根明顯像梅林（`silentOk`）。
 */
export function thumbPenaltyException(
  sent: string,
  other: string,
  ctx: { forced: boolean; isCertGood: (id: string) => boolean; isCertRed: (id: string) => boolean; silentOk: (id: string) => boolean },
): PercivalFlowPick['exception'] {
  if (ctx.forced) return 'forced';
  if (ctx.isCertGood(sent) && ctx.isCertRed(other)) return 'publicIron';
  return ctx.silentOk(sent) ? 'otherSilent' : null;
}

/** 新後驗下五條世界線的候選與最後的隊（不檢查閘門以外的條件）；沒有候選人時 null。 */
export function percivalFlowPick(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): PercivalFlowPick | null {
  const thumbs = thumbsOf(obs);
  if (!thumbs) return null;
  const [A, B] = thumbs;
  const ids = obs.allPlayerIds;
  const me = obs.myPlayerId;
  if (!ids.includes(me)) return null;
  const round = obs.currentRound ?? 1;
  const size = AVALON_CONFIG[obs.playerCount]?.questTeams[round - 1] ?? 0;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  if (!(size > 0) || size > ids.length) return null;
  const post = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0 || post.wts.length !== post.worlds.length) return null;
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
  // 帶姆指不扣分的例外——看帶的是哪一根（審查 #6：公認鐵紅的那根不算）。
  const forced = (obs.failCount ?? 0) >= 4;
  let pub: ReturnType<typeof buildCertainty> | null = null;
  if (!forced) { try { pub = buildCertainty(publicView93(obs)); } catch { pub = null; } }
  const otherOf = (t: string): string => (t === A ? B : A);
  const silentOk = (t: string): boolean => {
    const pt = t === A ? pFirst : 1 - pFirst;
    return acted(obs, t) && !acted(obs, otherOf(t)) && pt >= PERCIVAL_FLOW_LIKELY_MERLIN;
  };
  const whyFree = (sent: string): PercivalFlowPick['exception'] => thumbPenaltyException(sent, otherOf(sent), { forced, isCertGood: (id) => !!pub && pub.isCertGood(id), isCertRed: (id) => !!pub && pub.isCertRed(id), silentOk });
  const barred = new Set(provenRedBar(tuning, obs));
  const lake = currentLakeHolder(obs);
  const vouched = new Set<string>();
  for (const v of obs.voteHistory ?? []) {
    if (v.attempt >= 5 || v.leader === me || (pRed.get(v.leader) ?? 1) >= 0.5) continue;
    for (const id of v.team ?? []) if (id !== v.leader && id !== me) vouched.add(id);
  }
  const view = ironViewNow(obs);
  const bonus = (team: readonly string[]): number => {
    let x = 1;
    for (const id of team) if (vouched.has(id)) x *= PERCIVAL_FLOW_VOUCH;
    // 持湖者是自己時不扣（審查 #4）。
    if (lake && lake !== me && team.includes(lake)) x *= PERCIVAL_FLOW_LAKE;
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
  // 所有大小正確、有自己（審查 #4）、可以派的隊（鐵邏輯、確定紅、不同時帶兩根姆指、第 1 局的姆指裁定）。
  const others = ids.filter((id) => id !== me);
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
    for (let k = start; k <= others.length - (size - cur.length); k++) pick(k + 1, [...cur, others[k]]);
  };
  pick(0, [me]);
  if (teams.length === 0) return null;
  const hasThumb = (t: readonly string[]): boolean => t.includes(A) || t.includes(B);
  // a 比 b 好：分數高；同分先不帶姆指，再照雜湊。
  const better = (a: { s: number; team: readonly string[]; key: number }, b: { s: number; team: readonly string[]; key: number }): boolean => {
    if (a.s > b.s + SCORE_TOL) return true;
    if (a.s < b.s - SCORE_TOL) return false;
    const at = hasThumb(a.team);
    const bt = hasThumb(b.team);
    if (at !== bt) return !at;
    return a.key < b.key;
  };
  const lines: { line: PercivalWorldline; sel: ((i: number) => boolean) | null; allow: (t: string[]) => boolean }[] = [
    { line: 'trustA_sendA', sel: (i) => isA[i], allow: (t) => t.includes(A) && !t.includes(B) },
    { line: 'trustA_keepA', sel: (i) => isA[i], allow: (t) => !hasThumb(t) },
    { line: 'trustB_sendB', sel: (i) => isB[i], allow: (t) => t.includes(B) && !t.includes(A) },
    { line: 'trustB_keepB', sel: (i) => isB[i], allow: (t) => !hasThumb(t) },
    { line: 'neither', sel: null, allow: (t) => !hasThumb(t) },
  ];
  const candidates: PercivalLineCandidate[] = [];
  for (const L of lines) {
    if (L.sel && !post.worlds.some((_, i) => L.sel!(i) && post.wts[i] > 0)) continue;
    let best: { s: number; team: string[]; key: number } | null = null;
    for (const t of teams) {
      if (!L.allow(t)) continue;
      const c = { s: cleanIn(t, L.sel) * bonus(t), team: t, key: tieKey(obs, t) };
      if (!Number.isFinite(c.s)) continue;
      if (!best || better(c, best)) best = c;
    }
    if (!best) continue;
    const team = best.team;
    const clean = cleanIn(team, null) * bonus(team);
    const sent = team.includes(A) ? A : team.includes(B) ? B : null;
    const free = sent === null || whyFree(sent) !== null;
    candidates.push({ line: L.line, team, lineScore: best.s, clean, score: clean * (free ? 1 : PERCIVAL_FLOW_THUMB_KEEP), deciding: PERCIVAL_DECIDING_LINES.includes(L.line) });
  }
  const deciding = candidates.filter((c) => c.deciding);
  if (deciding.length === 0) return null;
  let chosen = deciding[0];
  for (const c of deciding.slice(1)) {
    if (better({ s: c.score, team: c.team, key: tieKey(obs, c.team) }, { s: chosen.score, team: chosen.team, key: tieKey(obs, chosen.team) })) chosen = c;
  }
  const sent = chosen.team.includes(A) ? A : chosen.team.includes(B) ? B : null;
  return { team: chosen.team, score: chosen.score, line: chosen.line, pFirstMerlin: pFirst, exception: sent === null ? null : whyFree(sent), candidates };
}

/**
 * `HeuristicAgent.act0` 的掛點：適用而且後驗被改到時換成 `percivalFlowPick` 的隊，其他時候原樣回傳。
 * `record: false`（解釋重播）不動診斷計數。
 */
export function percivalFlowLeadTeam(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  action: AgentAction,
  opts: { record?: boolean } = {},
): AgentAction {
  if (action.type !== 'team_select' || !percivalFlowLeadApplies(tuning, obs)) return action;
  if (!flowReadFired(obs, bayesOptionsOf(tuning))) return action;
  const record = opts.record !== false;
  if (record) percivalFlowLeadStats.decisions += 1;
  const p = percivalFlowPick(tuning, obs);
  if (!p) return action;
  if (record && (obs.knownWizards ?? []).some((t) => p.team.includes(t))) percivalFlowLeadStats.thumbSent += 1;
  const same = p.team.length === action.teamIds.length && p.team.every((id) => action.teamIds.includes(id));
  if (same) return action;
  if (record) percivalFlowLeadStats.replaced += 1;
  return { ...action, teamIds: p.team };
}
