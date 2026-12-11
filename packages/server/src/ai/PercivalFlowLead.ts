/**
 * 派西照資訊流挑隊（`AgentTuning.percivalFlowLead`；Edward 派西校正 Spot 2、Spot 3，`docs/ai/PERCIVAL_CALIBRATION.md`）。
 *
 * 2026-12-11 改成 Edward 的「兩個世界、交集、極化 vs 平滑」（原話見文件末段；取代「帶姆指 ×0.8＋三個例外」）：
 *
 * 第一層：資訊解讀（還沒到挑隊）
 *   - 五種候選其實只來自兩個世界：A 梅 B 娜（世界 A）、A 娜 B 梅（世界 B）。
 *   - 每個世界各自的後驗 = 派西的後驗限制在那個世界（忠臣視角的讀法＋公開資訊＋那根姆指的派法當梅林資訊，`percivalMerlinInfo`）。
 *   - 世界的權重 = 兩個世界在派西後驗裡的質量（忠臣視角的概似 × 姆指／梅林資訊的概似；不另外加係數）。
 *     另外算一份純忠臣視角（把自己當忠臣、不看姆指）的兩個世界比例，只用來說明「忠臣視角偏信哪個世界」。
 *   - 共同資訊（交集）：兩個世界都認為偏好（P(紅) ≤ `PERCIVAL_FLOW_COMMON_GOOD`）或都認為偏壞（≥ `PERCIVAL_FLOW_COMMON_BAD`）的座位——可信度最高。
 *
 * 第二層：挑隊——極化 vs 平滑
 *   偏信的世界 L = 權重大的那個（兩個世界不相交時就是「忠臣視角決定偏信哪個世界」）。每一隊（大小正確、有自己、可以派）的分數 =
 *     [W_L × 乾淨_L × 梅林位置_L ＋ τ × W_O × 乾淨_O × 梅林位置_O] ÷ (W_L ＋ τ W_O)
 *   （O = 另一個世界；τ = `PERCIVAL_FLOW_TOLERANCE`：「偏信 A 的資訊多一點」，另一個世界留作認錯的容錯），
 *   再乘「被別的偏藍隊長派過的人」×vouch、「持湖者」×lake（Spot 2）。
 *   - 派姆指 X ＝ 極化：只在「X 是梅林」的世界可能乾淨（另一個世界 X 是紅，乾淨 = 0，沒有容錯）；
 *     而且在 X 是梅林的世界，X 的位置價值 θ（`PERCIVAL_FLOW_MERLIN_SLOT`）：「派梅林＝多一個忠臣被丟在選擇外」＋梅林上隊幫刺客認人。
 *     公開確定層已經認定 X 鐵藍時（梅林早就被公開認出來）θ = 1。
 *   - 兩根都不派 ＝ 平滑：兩個世界都可能乾淨（有容錯）。共同資訊夠湊出一隊時，平滑隊通常最好（「AB 都不派，最平化、容錯率最高」）。
 *   - 兩個世界幾乎不相交時（交集湊不出一隊）：先挑偏信世界裡的好人、而不是那根姆指本人，偏信世界裡的好人不夠好才派姆指，
 *     另一個世界的好人最後（Edward 的例子：0 ＋ 2、3 ＋ 4 ＞ A ＞ 8）。平滑隊在偏信世界都不夠乾淨時（Spot 3：只剩 2、5 是共同偏好）才極化。
 *     這些不是例外，是同一個分數的結果。
 *   - 強制局（第 5 次提議）不投票，只看開不開藍：分數 = 整個後驗的乾淨機率（θ = 1、不打折）。
 *   - 不同時帶兩根姆指；不帶確定紅（`provenRedBar`）；不違反鐵邏輯（`ironTeamBreach`）；第 1 局照 10/14 裁定不帶姆指
 *     （`percivalNoThumbsR1`，只有姆指派姆指的例外 `percivalR1ThumbOnThumb`）。
 *   - 兩個世界一樣重時不偏信（τ 不用，兩個世界都全算），不讓姆指順序（＝座位序）決定偏信哪邊。
 *   - 同分：先不帶姆指（平滑），再照隊伍＋局面的雜湊（不照座位序、不用亂數，解釋重播一定同一隊）。
 *
 * 觸發：派西當隊長（10 人局、第 1 局第 2 次提議起或第 2 局；1-1 歸 `percivalR1Seats`），而且資訊流（`flowRead1210`）或梅林資訊真的改到後驗。
 * 其他時候回傳原本的動作。最後一步仍是 `enforceIronRules`。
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

/**
 * 梅林位置的價值 θ（只在「這根姆指是梅林」的世界乘）：「派梅林＝多一個忠臣被丟在選擇外」＋梅林上隊幫刺客認人。
 * 照 Edward 的答案定（不是牌譜擬合）：Spot 3 要派 3（3 的世界裡平滑隊只有派 3 的隊的四成乾淨）、他的例子要 4 ＞ A
 * （A 的世界裡 0234 是 023A 的七成左右）——θ 要在兩者之間；0.6。
 */
export const PERCIVAL_FLOW_MERLIN_SLOT = 0.6;
/** 容錯 τ：沒有偏信的那個世界打幾折（「偏信 A 的資訊多一點」；另一個世界留作「認錯 A」的容錯空間）。 */
export const PERCIVAL_FLOW_TOLERANCE = 0.5;
/** 共同資訊：兩個世界的 P(紅) 都不超過這個 → 兩個世界都認為偏好。 */
export const PERCIVAL_FLOW_COMMON_GOOD = 0.3;
/** 共同資訊：兩個世界的 P(紅) 都至少這個 → 兩個世界都認為偏壞。 */
export const PERCIVAL_FLOW_COMMON_BAD = 0.55;
/** 被別的偏藍隊長派過的人（每人）。 */
export const PERCIVAL_FLOW_VOUCH = 1.05;
/** 持湖者在隊上。 */
export const PERCIVAL_FLOW_LAKE = 0.98;

/** 診斷計數（不影響決策；解釋重播不算）。 */
export const percivalFlowLeadStats = { decisions: 0, replaced: 0, thumbSent: 0, smooth: 0 };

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

/** 隊伍的型：平滑（兩根都不派）、極化在 A（派 A）、極化在 B（派 B）。 */
export type PercivalTeamKind = 'smooth' | 'polarA' | 'polarB';

/** 兩個世界的讀法。 */
export interface PercivalTwoWorlds {
  /** [A, B]：世界 A = A 是梅林（B 是莫甘娜）。 */
  thumbs: [string, string];
  /** 兩個世界的權重（派西後驗；加起來 1）。 */
  weight: [number, number];
  /** 純忠臣視角（自己當忠臣、不看姆指）的兩個世界比例 [A, B]；算不出來 = null。只給說明用。 */
  loyalWeight: [number, number] | null;
  /** 每個世界裡每個座位的 P(紅)。 */
  red: [Map<string, number>, Map<string, number>];
  /** 共同資訊：兩個世界都偏好／都偏壞的座位（不含自己、姆指）。 */
  commonGood: string[];
  commonBad: string[];
  /** 交集有沒有空間：自己＋共同偏好的人湊得滿一隊。 */
  room: boolean;
  /** 偏信的世界（權重大的）。 */
  lean: 0 | 1;
  /** 兩個世界一樣重（差距在 `PERCIVAL_FLOW_EVEN` 內）：不偏信、兩個世界都全算（不讓座位序／姆指順序決定偏信哪邊）。 */
  even: boolean;
  forced: boolean;
}

export interface PercivalScored {
  team: string[];
  kind: PercivalTeamKind;
  /** 兩個世界各自的乾淨機率（不含梅林位置價值、vouch、lake）。 */
  clean: [number, number];
  score: number;
}

export interface PercivalFlowPick {
  team: string[];
  score: number;
  kind: PercivalTeamKind;
  /** P(thumbs[0] 是梅林)（= weight[0]）。 */
  pFirstMerlin: number;
  worlds: PercivalTwoWorlds;
  /** 每一型最好的隊（說明用：平滑的最好是哪隊、派 A／派 B 的最好是哪隊）。 */
  best: Partial<Record<PercivalTeamKind, PercivalScored>>;
  /** 任意一隊的分數（不能派的隊 = null）；測試、說明用。 */
  scoreOf: (team: readonly string[]) => PercivalScored | null;
}

/** 同分的順序：隊伍＋局面的雜湊（FNV-1a；不照座位序，也不用亂數——解釋重播和實際決定一定一樣）。 */
function tieKey(obs: PlayerObservation, team: readonly string[]): number {
  const s = `pfl|${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${(obs.voteHistory ?? []).length}|${[...team].sort().join(',')}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

const SCORE_TOL = 1e-12;
/** 兩個世界的權重差在這以內 = 一樣重（不偏信）。 */
const PERCIVAL_FLOW_EVEN = 1e-9;

/** 純忠臣視角的兩個世界比例（自己當忠臣、不看姆指）；只給說明用。 */
function loyalSplit(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, A: string, B: string): [number, number] | null {
  try {
    const lo: PlayerObservation = { ...obs, myRole: 'loyal', knownWizards: [] };
    const p = bayesWorlds(lo, bayesOptionsOf({ ...tuning, percivalMerlinInfo: 0 }));
    const ba = p.bitOf(A);
    const bb = p.bitOf(B);
    let a = 0;
    let b = 0;
    p.worlds.forEach((w, i) => { if ((w & ba) === 0 && (w & bb) !== 0) a += p.wts[i]; else if ((w & bb) === 0 && (w & ba) !== 0) b += p.wts[i]; });
    return a + b > 0 ? [a / (a + b), b / (a + b)] : null;
  } catch {
    return null;
  }
}

/** 兩個世界的讀法與每一隊的分數（不檢查閘門以外的條件）；沒有可以派的隊、或兩個世界有一個沒有質量時 null。 */
export function percivalFlowPick(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, opts: { loyalView?: boolean } = {}): PercivalFlowPick | null {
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
  // 世界類別：0 = A 是梅林（A 藍 B 紅）、1 = B 是梅林；其他（兩根同色）= −1。
  const cls: number[] = post.worlds.map((w): number => ((w & ba) === 0 && (w & bb) !== 0 ? 0 : (w & bb) === 0 && (w & ba) !== 0 ? 1 : -1));
  const mass: [number, number] = [0, 0];
  let total = 0;
  post.worlds.forEach((_, i) => { total += post.wts[i]; const k = cls[i]; if (k === 0 || k === 1) mass[k] += post.wts[i]; });
  if (!(mass[0] > 0 && mass[1] > 0) || !(total > 0)) return null;
  const weight: [number, number] = [mass[0] / (mass[0] + mass[1]), mass[1] / (mass[0] + mass[1])];
  const redIn = (k: 0 | 1): Map<string, number> => new Map(ids.map((id) => {
    const b = post.bitOf(id);
    let r = 0;
    post.worlds.forEach((w, i) => { if (cls[i] === k && (w & b) !== 0) r += post.wts[i]; });
    return [id, r / mass[k]] as const;
  }));
  const red: [Map<string, number>, Map<string, number>] = [redIn(0), redIn(1)];
  const plain = ids.filter((id) => id !== me && id !== A && id !== B);
  const commonGood = plain.filter((id) => Math.max(red[0].get(id)!, red[1].get(id)!) <= PERCIVAL_FLOW_COMMON_GOOD);
  const commonBad = plain.filter((id) => Math.min(red[0].get(id)!, red[1].get(id)!) >= PERCIVAL_FLOW_COMMON_BAD);
  const forced = (obs.failCount ?? 0) >= 4;
  const worlds: PercivalTwoWorlds = {
    thumbs: [A, B],
    weight,
    loyalWeight: opts.loyalView ? loyalSplit(tuning, obs, A, B) : null,
    red,
    commonGood,
    commonBad,
    room: commonGood.length >= size - 1,
    lean: weight[1] > weight[0] ? 1 : 0,
    even: Math.abs(weight[0] - weight[1]) <= PERCIVAL_FLOW_EVEN,
    forced,
  };
  // 梅林位置價值：公開確定層已經認定這根鐵藍（梅林早就被認出來）→ 1。
  let pub: ReturnType<typeof buildCertainty> | null = null;
  if (!forced) { try { pub = buildCertainty(publicView93(obs)); } catch { pub = null; } }
  const slot = (t: string): number => (forced || (pub && pub.isCertGood(t)) ? 1 : PERCIVAL_FLOW_MERLIN_SLOT);
  const slotA = slot(A);
  const slotB = slot(B);
  // 第 1 局不帶姆指的裁定（例外：另一根姆指當隊長時放進隊的那一根）。
  const r1NoThumbs = percivalNoThumbsR1Active(tuning as AgentTuning, obs);
  const r1Allowed = r1NoThumbs ? percivalR1ThumbException(tuning as AgentTuning, obs) : null;
  const thumbOk = (t: string): boolean => !r1NoThumbs || t === r1Allowed;
  const barred = new Set(provenRedBar(tuning, obs));
  const lake = currentLakeHolder(obs);
  const pRed = new Map(ids.map((id) => { const b = post.bitOf(id); return [id, post.worlds.reduce((a, w, i) => a + ((w & b) !== 0 ? post.wts[i] : 0), 0) / total] as const; }));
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
  const legal = (team: readonly string[]): boolean => {
    if (team.length !== size || !team.includes(me) || new Set(team).size !== size || team.some((id) => !ids.includes(id))) return false;
    if (team.includes(A) && team.includes(B)) return false;
    if ((team.includes(A) && !thumbOk(A)) || (team.includes(B) && !thumbOk(B))) return false;
    if (team.some((id) => barred.has(id))) return false;
    return ironTeamBreach(obs, [...team], view).length === 0;
  };
  const evaluate = (team: readonly string[]): PercivalScored => {
    let mask = 0;
    for (const id of team) mask |= post.bitOf(id);
    const sendA = team.includes(A);
    const sendB = team.includes(B);
    const c: [number, number] = [0, 0];
    let all = 0;
    post.worlds.forEach((w, i) => {
      let x = w & mask;
      let n = 0;
      while (x) { x &= x - 1; n++; }
      if (n >= need) return;
      all += post.wts[i];
      const k = cls[i]; if (k === 0 || k === 1) c[k] += post.wts[i];
    });
    const clean: [number, number] = [c[0] / mass[0], c[1] / mass[1]];
    let score: number;
    if (forced) {
      // 強制局只看開不開藍：整個後驗的乾淨機率（兩根同色的世界也算）。
      score = (all / total) * bonus(team);
    } else {
      // 偏信的世界全算、另一個世界打 τ 折（容錯）；派姆指 X 在「X 是梅林」的世界乘 θ（另一個世界 X 是紅，隊本來就不乾淨）。
      const valued: [number, number] = [clean[0] * (sendA ? slotA : 1), clean[1] * (sendB ? slotB : 1)];
      const L = worlds.lean;
      const wl = weight[L];
      // 一樣重時不偏信：兩個世界都全算（否則 knownWizards 的順序＝座位序會決定偏信哪邊）。
      const wo = (worlds.even ? 1 : PERCIVAL_FLOW_TOLERANCE) * weight[1 - L];
      score = ((wl * valued[L] + wo * valued[1 - L]) / (wl + wo)) * bonus(team);
    }
    return { team: [...team], kind: sendA ? 'polarA' : sendB ? 'polarB' : 'smooth', clean, score };
  };
  // 所有大小正確、有自己（審查 #4）、可以派的隊。
  const others = ids.filter((id) => id !== me);
  const scored: PercivalScored[] = [];
  const walk = (start: number, cur: string[]): void => {
    if (cur.length === size) { if (legal(cur)) scored.push(evaluate(cur)); return; }
    for (let k = start; k <= others.length - (size - cur.length); k++) walk(k + 1, [...cur, others[k]]);
  };
  walk(0, [me]);
  const finite = scored.filter((s) => Number.isFinite(s.score));
  if (finite.length === 0) return null;
  // a 比 b 好：分數高；同分先平滑，再照雜湊。
  const better = (a: PercivalScored, b: PercivalScored): boolean => {
    if (a.score > b.score + SCORE_TOL) return true;
    if (a.score < b.score - SCORE_TOL) return false;
    if ((a.kind === 'smooth') !== (b.kind === 'smooth')) return a.kind === 'smooth';
    return tieKey(obs, a.team) < tieKey(obs, b.team);
  };
  const best: Partial<Record<PercivalTeamKind, PercivalScored>> = {};
  let chosen = finite[0];
  for (const s of finite) {
    if (better(s, chosen)) chosen = s;
    const cur = best[s.kind];
    if (!cur || better(s, cur)) best[s.kind] = s;
  }
  return {
    team: chosen.team,
    score: chosen.score,
    kind: chosen.kind,
    pFirstMerlin: weight[0],
    worlds,
    best,
    scoreOf: (team) => (legal(team) ? evaluate(team) : null),
  };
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
  if (record) { if (p.kind === 'smooth') percivalFlowLeadStats.smooth += 1; else percivalFlowLeadStats.thumbSent += 1; }
  const same = p.team.length === action.teamIds.length && p.team.every((id) => action.teamIds.includes(id));
  if (same) return action;
  if (record) percivalFlowLeadStats.replaced += 1;
  return { ...action, teamIds: p.team };
}

/** 座位的白話（「4家」，10 號位「0家」）。 */
function seatText(obs: PlayerObservation, id: string): string {
  const n = obs.allPlayerIds.indexOf(id) + 1;
  return `${n === 10 ? 0 : n}家`;
}
function seatsText(obs: PlayerObservation, list: readonly string[]): string {
  if (list.length === 0) return '沒有人';
  const ds = list.map((id) => { const n = obs.allPlayerIds.indexOf(id) + 1; return n === 10 ? 0 : n; });
  return `${ds.join('、')}家`;
}

/**
 * 給人看的理由（純邏輯，不寫機率；`explain.ts` 用）：兩個世界、共同資訊、偏信哪個世界、這隊是極化還是平滑。
 */
export function percivalFlowPlain(obs: PlayerObservation, p: PercivalFlowPick): { rule: string; plain: string } {
  const [A, B] = p.worlds.thumbs;
  const w = p.worlds;
  const leanT = w.thumbs[w.lean];
  const otherT = w.thumbs[1 - w.lean];
  const loyalLean = w.loyalWeight && Math.abs(w.loyalWeight[0] - w.loyalWeight[1]) > PERCIVAL_FLOW_EVEN ? (w.loyalWeight[0] > w.loyalWeight[1] ? A : B) : null;
  const worldsTxt = `兩個世界：${seatText(obs, A)}梅林${seatText(obs, B)}莫甘娜，或反過來`;
  const common = `兩個世界都認為偏好的是${seatsText(obs, w.commonGood)}，都認為偏壞的是${seatsText(obs, w.commonBad)}`;
  const joined = w.even ? '合起來兩個世界一樣可信，不偏信哪一邊' : `合起來偏信${seatText(obs, leanT)}是梅林的世界`;
  const leanTxt = loyalLean ? `忠臣視角比較支持${seatText(obs, loyalLean)}是梅林，${joined}` : joined;
  let pick: string;
  if (w.forced) {
    pick = p.kind === 'smooth'
      ? '強制局只看開不開藍，兩根姆指都不派的這隊最有機會全是好人'
      : `強制局只看開不開藍：信${seatText(obs, p.kind === 'polarA' ? A : B)}是梅林、派他上去（極化），這隊最有機會全是好人`;
  } else if (p.kind === 'smooth') {
    pick = w.room
      ? '交集夠湊滿一隊，兩根姆指都不派（平滑，兩個世界都站得住，容錯最高）'
      : w.even
        ? '交集湊不滿一隊；兩個世界一樣可信，兩根姆指都不派（平滑，兩邊都留容錯空間）'
        : `交集湊不滿一隊；照偏信的世界挑那個世界的好人，但不派${seatText(obs, leanT)}本人（平滑，留下認錯${seatText(obs, leanT)}的容錯空間），${seatText(obs, otherT)}也不派`;
  } else {
    const sent = p.kind === 'polarA' ? A : B;
    pick = w.room
      ? `交集雖然湊得滿一隊，但兩根都不派的隊還是不如信${seatText(obs, sent)}是梅林、派他上去（極化）`
      : `兩根都不派的隊在兩個世界都不夠乾淨，交集沒有留出空間：信${seatText(obs, sent)}是梅林、派他上去（極化）`;
  }
  const rule = `派西照兩個世界挑隊：${worldsTxt}；共同資訊（交集）可信度最高；${leanTxt}；派姆指＝極化（只在他是梅林的世界成立）、兩根都不派＝平滑（容錯）；${pick}`;
  const plainTxt = `派西維爾把兩根姆指分成兩個世界來讀（${seatText(obs, A)}是梅林，或${seatText(obs, B)}是梅林）。${common}。${leanTxt}。${pick}。`;
  return { rule, plain: plainTxt };
}
