/**
 * 表壞認定規則（站長 2026-11-30；原本叫「旁觀規則」）：只用公開資訊就判得出來、「不論怎麼樣只要做了就會被當成紅方」的動作，所有角色都不做。
 *
 * 站長原話：
 *   「現在不管藍紅方 是不是沒有"絕對不能派出必失敗組合" 的機制 比如 1-5 589 oox 那之後整場遊戲都不能派 589 + x 的組合
 *    (先撇除尾家紅方故意表壞 比如 0奧伯 派5890 這種)」
 *   「當然 碰到這種組合 也應該一律開黑球」
 *   「我覺得有些藍方規則應該是屬於 "忠臣" or "旁觀" 規則 也就是 不論怎麼樣只要做了就會被當成紅方的 => 這種行動應該是所有角色都不會做」
 *
 *   「湖中應該也有類似規則 比如 去湖一個全場已知的鐵好/鐵壞 除了還湖(把湖中還給鐵好, 由鐵好去湖最後一好) 以外 都不應該把湖中湖向鐵好 更沒有理由去湖向鐵壞」
 *   「已經表壞的紅方 就可以繼續表壞了 不用遵守上述規則 … 一但自己變成旁觀視角鐵壞 => 就可以開始做出規則限制不能做的表壞動作了」
 *
 * 豁免：自己已經被公開證明是紅（公開確定層 L1*，每一次決定重算）→ 這些規則都不管（照紅方自己的策略）；強制局（第 5 次）照舊不管。
 * 例外（站長 2026-11-30「可以加這個例外」）：紅方已經兩敗、這一隊公開確定一定失敗（通過就是紅方第三敗、直接贏）→ 還沒被公開證明是紅的紅方
 * 投票不受 OBS-V 限制（`redWinVoteExempt`），照紅方原本的票（第 71、81 回合的規則會贊成）。只管投票；提議、任務牌不變。
 * 公開的確定層 = `buildPublicCertainty`（任務失敗張數＋公開的湖＋桌上慣例 A0／A1／A2，L1*；不含任何人的視野與私下湖的結果）。
 * 只管非強制的提議與它的投票（第 5 次＝強制局照舊：A0 的規則、站長說的尾家紅方故意表壞）。
 *
 * 提議（隊長，任何角色）：
 *   OBS-T  公開確定一定失敗（minReds ≥ 這一局需要的失敗張數；例：1-5 589 oox 之後一張失敗的局不派 589＋任何人；第 4 局要兩張，589＋兩人不算）；
 *   OBS-K  公開確定被支配（A 宣 B 藍、A 在 B 不在、別人可以是唯一的紅：把 B 換進來在每個世界都不會更差）；
 *   OBS-PR 帶了公開確定是紅的人（湖＋任務證明；站長 11/16「任何已經被湖中女神+任務證明的壞人 都不該」）。
 * 湖（持湖者，任何角色）：
 *   OBS-LR 湖公開確定的紅（沒有例外）；
 *   OBS-LG 湖公開確定的好——只有「還湖」可以：上一湖說持湖者壞（A2：不還就等於認壞），把湖交給公開確定的好人。
 * 投票（任何角色，只管「贊成」）：
 *   OBS-V  公開確定一定失敗的隊 → 反對（藍方在第 1、2 局的正常票、梅林在隊上的正常票內白，碰到公開必敗的隊也一樣反對）；
 *   （第 3 局起公開確定被支配的隊——藍方原本的 INV-K1V——真人忠臣 36% 會贊成、贊成的人只有 44% 是紅，不算「做了就被當成紅方」，
 *    先不放進來，交站長；`observerVoteBreach(..., { withKV: true })` 只給量測用。）
 *   OBS-P3 一張失敗就夠的局，隊上有湖說我壞的人 → 反對（如果我是好人，說我壞的人一定是紅；贊成 = 承認自己是紅）；
 *   OBS-L1 一張失敗就夠的局，隊上有我自己湖說壞的人 → 反對（如果我是好人，我說壞的人一定是紅）。
 * 依自己的視野或身分才判得出來的（派西的拇指、梅林看到的紅、自己私下的湖）不在這裡，照原本藍方的規則（`LogicGates`、INV-T1／V1／M1／Pe1 等）。
 */
import type { AgentAction, PlayerObservation } from './types';
import { buildCertainty, buildPublicCertainty, type CertaintyView } from './belief/Certainty';
import { provenReds } from './ProvenRed';

export type ObserverTeamRule = 'OBS-T' | 'OBS-K' | 'OBS-PR';
export type ObserverVoteRule = 'OBS-V' | 'OBS-KV' | 'OBS-P3' | 'OBS-L1';
export type ObserverLakeRule = 'OBS-LR' | 'OBS-LG';

/** 診斷計數（不影響決策）。 */
export const observerStats = { teamFixed: 0, teamNoFix: 0, voteFixed: 0, lakeFixed: 0 };

/** 已經被公開證明是紅（公開確定層 L1*）：表壞認定規則都不管。 */
export function exposedRed(obs: PlayerObservation, pub: CertaintyView = buildPublicCertainty(obs)): boolean {
  return pub.worlds('L1*').length > 0 && pub.isCertRed(obs.myPlayerId);
}

function round(obs: PlayerObservation): number { return obs.currentRound ?? 1; }
/** 非強制：這一局第 1–4 次提議。 */
export function nonForced(obs: PlayerObservation): boolean { return (obs.failCount ?? 0) < 4; }

/** 這一支提議破了哪一條旁觀規則（沒有 = null）。 */
export function observerTeamBreach(obs: PlayerObservation, team: readonly string[], pub: CertaintyView = buildPublicCertainty(obs)): ObserverTeamRule | null {
  if (pub.worlds('L1*').length === 0) return null;
  if (pub.provablyFailable(team, round(obs))) return 'OBS-T';
  if (pub.strictlyDominated(team) !== null) return 'OBS-K';
  const red = pub.certRed('L1*');
  if (red.length > 0 && team.some((id) => red.includes(id))) return 'OBS-PR';
  return null;
}

/** `voter` 對這一隊投贊成會破哪一條旁觀規則（沒有 = null）。 */
export function observerVoteBreach(obs: PlayerObservation, voter: string, team: readonly string[], pub: CertaintyView = buildPublicCertainty(obs), opts: { withKV?: boolean } = {}): ObserverVoteRule | null {
  if (pub.worlds('L1*').length === 0) return null;
  if (pub.provablyFailable(team, round(obs))) return 'OBS-V';
  if (opts.withKV && round(obs) >= 3 && pub.strictlyDominated(team) !== null) return 'OBS-KV';
  if (pub.failsRequired(round(obs)) === 1) {
    const lakes = (obs.lakeHistory ?? []).filter((l) => l.declaredClaim === 'evil');
    if (lakes.some((l) => l.targetId === voter && l.holderId !== voter && team.includes(l.holderId))) return 'OBS-P3';
    if (lakes.some((l) => l.holderId === voter && l.targetId !== voter && team.includes(l.targetId))) return 'OBS-L1';
  }
  return null;
}

/** 還湖（A2）：上一湖說持湖者壞。 */
export function returnLakeSpot(obs: PlayerObservation, holder: string = obs.myPlayerId): boolean {
  const lakes = obs.lakeHistory ?? [];
  const last = lakes[lakes.length - 1];
  return !!last && last.declaredClaim === 'evil' && last.targetId === holder;
}

/** 持湖者湖 `target` 破了哪一條（沒有 = null）。 */
export function observerLakeBreach(obs: PlayerObservation, holder: string, target: string, pub: CertaintyView = buildPublicCertainty(obs)): ObserverLakeRule | null {
  if (pub.worlds('L1*').length === 0) return null;
  if (pub.isCertRed(target)) return 'OBS-LR';
  if (pub.isCertGood(target) && !returnLakeSpot(obs, holder)) return 'OBS-LG';
  return null;
}

/**
 * 湖的人選套表壞認定規則（拿完沒人時不拿）。已經被公開證明是紅的持湖者不受規則限制，但照紅方的策略也不把湖交給公開確定的好人
 * （練習局回饋：「已表壞的壞人把湖還給鐵好人」等於幫藍方；有別人可以湖的時候）。
 */
export function observerLakeTargets(obs: PlayerObservation, validTargets: readonly string[]): string[] {
  const pub = buildPublicCertainty(obs);
  if (pub.worlds('L1*').length === 0) return [...validTargets];
  const me = obs.myPlayerId;
  const kept = exposedRed(obs, pub)
    ? validTargets.filter((id) => !pub.isCertGood(id))
    : validTargets.filter((id) => observerLakeBreach(obs, me, id, pub) === null);
  if (kept.length === 0 || kept.length === validTargets.length) return [...validTargets];
  observerStats.lakeFixed++;
  return kept;
}

function combos<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]): void => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i <= items.length - (k - acc.length); i++) { acc.push(items[i]); pick(i + 1, acc); acc.pop(); }
  };
  pick(0, []);
  return out;
}

function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h / 4294967296;
}

/** 藍方座位自己的規則也要守住（修的隊不能因此破 INV-T1／PR1／K1／M1）。 */
function goodOwnOk(obs: PlayerObservation, own: CertaintyView, team: readonly string[], keepSeen: boolean): boolean {
  if (own.worlds('L1*').length > 0 && own.provablyFailable(team, round(obs))) return false;
  if (own.strictlyDominated(team) !== null) return false;
  const proven = provenReds(obs);
  if (team.some((id) => proven.includes(id))) return false;
  if (obs.myRole === 'merlin' && !keepSeen && team.some((id) => obs.knownEvils.includes(id))) return false;
  return true;
}

/**
 * 隊長的提議破了旁觀規則 → 換成同樣人數、不破旁觀規則的隊：原本有放自己就放自己，和原本的隊重疊最多，同分照座位＋局面雜湊（固定、不用亂數）。
 * 藍方座位另外守住自己的規則。找不到就照原本的（計數）。
 */
export function observerFixTeam(obs: PlayerObservation, team: readonly string[]): string[] {
  if (!nonForced(obs)) return [...team];
  const pub = buildPublicCertainty(obs);
  if (exposedRed(obs, pub) || observerTeamBreach(obs, team, pub) === null) return [...team];
  const me = obs.myPlayerId;
  const good = (obs.seatTeam ?? obs.myTeam) === 'good';
  const own = good ? buildCertainty(obs) : null;
  const keepSeen = team.some((id) => obs.knownEvils.includes(id));
  const withMe = team.includes(me);
  const orig = new Set(team);
  let best: { t: string[]; s: number; h: number } | null = null;
  for (const t of combos(obs.allPlayerIds, team.length)) {
    if (withMe && !t.includes(me)) continue;
    if (observerTeamBreach(obs, t, pub) !== null) continue;
    if (own && !goodOwnOk(obs, own, t, keepSeen)) continue;
    const s = t.filter((id) => orig.has(id)).length;
    const h = hash01(`${me}|${round(obs)}|${obs.failCount ?? 0}|${[...t].sort().join(',')}|obs`);
    if (!best || s > best.s || (s === best.s && h < best.h)) best = { t, s, h };
  }
  if (!best) { observerStats.teamNoFix++; return [...team]; }
  observerStats.teamFixed++;
  return best.t;
}

/**
 * 站長 2026-11-30 的例外：紅方座位、紅方已經兩敗（之前的任務失敗了兩次）、這一隊公開確定一定失敗（L1* 的失敗張數保證夠）
 * → 通過就是紅方第三敗、遊戲結束，這一票贊成不算表壞。只對 OBS-V。
 */
export function redWinVoteExempt(obs: PlayerObservation, team: readonly string[], pub: CertaintyView = buildPublicCertainty(obs)): boolean {
  if ((obs.seatTeam ?? obs.myTeam) !== 'evil') return false;
  const fails = (obs.questResults ?? []).filter((r) => r === 'fail').length;
  return fails >= 2 && pub.worlds('L1*').length > 0 && pub.provablyFailable(team, round(obs));
}

/**
 * 「真人嚴重失誤」（站長 2026-11-30「但理論上這種失誤好人應該也不會犯 白球數量也應該要不夠 所以如果真的發生失誤 這種屬於真人嚴重失誤局」）：
 * 非強制的提議、紅方已經兩敗、這一隊公開確定一定失敗、隊長還沒被公開證明是紅——通過就是紅方第三敗。
 * 機器人不會派這種隊（INV-SB-T）；出現時是真人的嚴重失誤（說明欄標出來、分析可以排除）。
 */
export function seriousHumanError(obs: PlayerObservation, team: readonly string[], leader: string = obs.currentLeader, pub: CertaintyView = buildPublicCertainty(obs)): boolean {
  if (!nonForced(obs) || team.length === 0) return false;
  const fails = (obs.questResults ?? []).filter((r) => r === 'fail').length;
  if (fails < 2 || pub.worlds('L1*').length === 0) return false;
  return pub.provablyFailable(team, round(obs)) && !pub.isCertRed(leader);
}

/** 說明欄的一句話（不是這種局面時 null）。 */
export const SERIOUS_HUMAN_ERROR_TEXT = '真人嚴重失誤：紅方已經兩敗，這一隊公開確定一定失敗（通過就是紅方第三敗）';

/** 投票：贊成會破旁觀規則 → 反對（紅方兩敗、通過就贏的例外照 `redWinVoteExempt`）。 */
export function observerFixVote(obs: PlayerObservation, vote: boolean): boolean {
  if (!vote || !nonForced(obs)) return vote;
  const team = obs.proposedTeam ?? [];
  if (team.length === 0) return vote;
  const pub = buildPublicCertainty(obs);
  if (exposedRed(obs, pub)) return vote;
  const rule = observerVoteBreach(obs, obs.myPlayerId, team, pub);
  if (rule === null || (rule === 'OBS-V' && redWinVoteExempt(obs, team, pub))) return vote;
  observerStats.voteFixed++;
  return false;
}

/** 任何一個動作套旁觀規則（引擎的最後一步、AI騎士 殘差層之後再套一次）。其他種類的動作照舊。 */
export function enforceObserverRules(obs: PlayerObservation, action: AgentAction): AgentAction {
  if (action.type === 'team_select' && obs.gamePhase === 'team_select') {
    const t = observerFixTeam(obs, action.teamIds);
    return [...t].sort().join(',') === [...action.teamIds].sort().join(',') ? action : { type: 'team_select', teamIds: t };
  }
  if (action.type === 'team_vote' && obs.gamePhase === 'team_vote') {
    const v = observerFixVote(obs, action.vote);
    return v === action.vote ? action : { type: 'team_vote', vote: v };
  }
  return action;
}
