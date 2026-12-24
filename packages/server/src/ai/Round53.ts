/**
 * 第 53 回合（站長 2026-11-19，原話）：
 *
 * > 除了派西 大家都用忠臣資訊 不太可能跟全員忠臣一樣 因為藍方資訊是變強的 (光是確認兩個人一好一壞 就多了很多資訊) 而且 所有人都用忠臣資訊 =
 * > 任務上應該會趨向更容易三藍 如果沒有做到代表忠臣的能力還不夠從完全無資訊局找到全好
 *
 * 「精確挑隊」：隊長（忠臣、派西；E-loyal 裡照忠臣的座位也是忠臣視角）列出所有含自己、人數對的隊，對每一隊算
 * P(這隊沒有紅)，挑最高的。世界集合 = 確定性層的 L1*（遊戲規則、自己的視野——派西的兩根拇指恰好一紅一藍——自己的湖、
 * 好人持湖說實話 A0、兩敗後不拖 A1、還湖 A2；`buildCertainty`）。
 *   - 權重 1（`posterior`）：機器人自己的後驗（世界 × 投票／派隊概似，`bayesTeamClean`，和 `goodCleanLead` 同一個函式）。
 *   - 權重 2（`uniform`）：L1* 的世界一樣重（只用硬規則，不讀任何人的動作）。
 *
 * `exactPick53`（舊的表 0）：1 = 用後驗、2 = 用均勻權重，在隊長最後的隊上換成 P(沒有紅) 最高的隊（機器人原本的隊已經是最高
 * ——差 1e-9 以內——就不換；同分的隊之間照種子亂數挑）。只換挑隊、不換投票；梅林、紅方座位不用。
 * 3（2026-12-23 起預設；站長 12/17「忠臣不派到姆指的機會跟思維要更高」；docs/ai/LOYAL_VIEW.md §17）：只給忠臣、10 人局、第 3 局起（第 2 局只有
 * 強制局），用自己的後驗，候選和區間判斷法同一份；明顯比較乾淨才換，前面照站長的話故意不派最乾淨那隊的步驟照留（`exactPickLoyal`）。
 */
import type { AgentAction, PlayerObservation } from './types';
import type { AgentTuning } from './AgentTuning';
import { consensusTierGuard } from './consensus/ConsensusTeam';
import { bayesOptionsOf, bayesTeamClean, bayesWorlds } from './belief/BayesBelief';
import { buildCertainty } from './belief/Certainty';
import { goodVouchTeamConstraint } from './GoodLakeFollowUp';
import { ownVoteRejects } from './GoodLeadConsistent';
import { isGoodReuseExact } from './GoodReuseExact';
import { anyGate, certaintyFor, gateOptionsFrom, teamGateBreach } from './LogicGates';
import { LOYAL_INTERVAL_VOTE_NEAR, teamsWithMe } from './LoyalInterval';
import { provenRedBar } from './ProvenRed';
import { r4KeepGuard, safeChance } from './R4MatchPoint';
import { r1Split85Applies, r1SplitCore85 } from './Round85';
import { exactCopyTeam93, round93Stats } from './Round93';
import { engineCopyGuardTeam98, round98Stats } from './Round98';

export type CleanWeighting = 'posterior' | 'uniform';

function combinations<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]): void => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i <= items.length - (k - acc.length); i++) { acc.push(items[i]); pick(i + 1, acc); acc.pop(); }
  };
  pick(0, []);
  return out;
}

/** P(no red) of a team under the weighting; null when there is no world. */
export function teamClean53(obs: PlayerObservation, team: readonly string[], weighting: CleanWeighting, tuning: Readonly<Partial<AgentTuning>>): number | null {
  if (weighting === 'posterior') return bayesTeamClean(obs, team, bayesOptionsOf(tuning));
  const view = buildCertainty(obs);
  const worlds = view.worlds('L1*');
  if (worlds.length === 0) return null;
  const mask = view.maskOf(team);
  let n = 0;
  for (const w of worlds) if ((w & mask) === 0) n++;
  return n / worlds.length;
}

/** Every team of `size` holding the viewer, with its P(no red); null when there is no world. Enumeration order = seat order. */
export function cleanScores53(obs: PlayerObservation, size: number, weighting: CleanWeighting, tuning: Readonly<Partial<AgentTuning>>): { team: string[]; p: number }[] | null {
  const me = obs.myPlayerId;
  const others = obs.allPlayerIds.filter((id) => id !== me);
  if (size < 1 || size - 1 > others.length) return null;
  const out: { team: string[]; p: number }[] = [];
  if (weighting === 'uniform') {
    const view = buildCertainty(obs);
    const worlds = view.worlds('L1*');
    if (worlds.length === 0) return null;
    for (const fill of combinations(others, size - 1)) {
      const team = [me, ...fill];
      const mask = view.maskOf(team);
      let n = 0;
      for (const w of worlds) if ((w & mask) === 0) n++;
      out.push({ team, p: n / worlds.length });
    }
    return out;
  }
  const opts = bayesOptionsOf(tuning);
  for (const fill of combinations(others, size - 1)) {
    const team = [me, ...fill];
    const p = bayesTeamClean(obs, team, opts);
    if (p === null) return null;
    out.push({ team, p });
  }
  return out;
}

const TIE = 1e-9;

/** Whether `exactPick53` applies to this decision (a good loyal / Percival leader's team pick). */
export function exactPick53Applies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): boolean {
  const mode = tuning.exactPick53 ?? 0;
  if (mode !== 1 && mode !== 2 && mode !== 3) return false;
  if (action.type !== 'team_select' || obs.myTeam !== 'good') return false;
  // 3 只給忠臣（2026-12-23，站長 12/17「忠臣不派到姆指的機會跟思維要更高」）；派西照自己的流程（拇指的兩個世界）。
  // 10 人局（區間判斷法、梅林派忠臣的隊量的範圍）。會出任務的提議：第 3 局起，和第 2 局的強制局。第 1 局沒有任務結果可以讀；第 2 局第 1–4 次提議
  // 很少出任務，前面的步驟在那裡挑的是資訊，不是最乾淨的隊（`infoValue92`，站長 12/01「開紅有時候是換取資訊」；`loyalFresh43`）。
  if (mode === 3) {
    const round = obs.currentRound ?? 1;
    return obs.myRole === 'loyal' && (obs.seatTeam ?? obs.myTeam) === 'good' && obs.publicLoyalView !== true && obs.redLoyalView !== true
      && obs.playerCount === 10 && (obs.allPlayerIds ?? []).length === 10 && (round >= 3 || (round === 2 && (obs.failCount ?? 0) >= 4));
  }
  return obs.myRole === 'loyal' || obs.myRole === 'percival';
}

/** `exactPick53`: the team with the highest P(no red) (the leader's own team when it already is). */
export function exactPick53Team(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  if (!exactPick53Applies(tuning, obs, action) || action.type !== 'team_select') return action;
  if (tuning.exactPick53 === 3) return exactPickLoyal(tuning, obs, action);
  const weighting: CleanWeighting = tuning.exactPick53 === 1 ? 'posterior' : 'uniform';
  const scores = cleanScores53(obs, action.teamIds.length, weighting, tuning);
  if (!scores || scores.length === 0) return action;
  const best = Math.max(...scores.map((s) => s.p));
  const mine = action.teamIds.includes(obs.myPlayerId) ? teamClean53(obs, action.teamIds, weighting, tuning) : null;
  if (mine !== null && mine >= best - TIE) return action;
  const top = scores.filter((s) => s.p >= best - TIE);
  const pick = top[Math.min(top.length - 1, Math.floor(Math.random() * top.length))];
  return { type: 'team_select', teamIds: pick.team };
}

/**
 * 模式 3 的「差不多乾淨」：原本的隊 P(沒有紅) ≥ (1 − 這個比例) × 最乾淨的隊 → 不換。和區間判斷法「和我會派的差不多就留著」同一個數。
 * 大小照量測（docs/ai/LOYAL_VIEW.md §17）：差在這裡面的隊，照自己的後驗換了也只多 4pp，加起來是全部好處的 5%；好處都在差得更多的那些。
 */
export const EXACT_PICK_NEAR = LOYAL_INTERVAL_VOTE_NEAR;
/** 第 4 局要兩張失敗：換上的隊「不會兩紅同車」的機會最多比原本低這麼多（`teamFloor` 位元 2；#656）。 */
const EXACT_PICK_R4_DROP = 0.05;

const key = (team: readonly string[]): string => [...team].sort().join(',');

/**
 * 照派的兩條規則（完全照派上一隊 `exactCopy93`，站長 #303；練習房再派一次這一局派過的隊 `engineCopyGuard98`，站長 #406）會不會把這一隊換掉：
 * 會 → 精確挑隊不拿它來換。直接問那兩條規則（範圍、門檻是它們自己的，`ok` 是它們在流程裡用的關卡），所以這一步不會比它們寬、也不會比它們嚴；
 * 只是問，診斷計數放回去。
 */
function copyRulesKeep(tuning: Readonly<AgentTuning>, obs: PlayerObservation, team: readonly string[], ok: (team: readonly string[]) => boolean): boolean {
  const saved = [{ ...round93Stats }, { ...round98Stats }] as const;
  const a: AgentAction = { type: 'team_select', teamIds: [...team] };
  try {
    return exactCopyTeam93(tuning, obs, a, ok) === a && engineCopyGuardTeam98(tuning, obs, a, ok) === a;
  } finally {
    Object.assign(round93Stats, saved[0]);
    Object.assign(round98Stats, saved[1]);
  }
}

/**
 * 模式 3（只給忠臣）：含自己、人數對的隊裡，自己的後驗（和 `bayesTeamClean` 同一份）P(沒有紅) 最高的一隊；原本的隊差不多乾淨
 * （`EXACT_PICK_NEAR`）就不換。候選和區間判斷法同一份（`teamsWithMe`：不帶確定的紅、不違反鐵邏輯）。
 *
 * 前面的流程本來就先挑自己最乾淨的隊（`goodCleanLead`），後面有幾步照站長的話故意離開它；那幾步這裡照留：
 * - 照派上一局成功的隊（`goodReuseExact`；站長 11/03「為什麼沒有照派 2890？這不是第二局已經過的組合嗎？」）：不換。自己對自己一定是藍的，
 *   「換掉一個、放自己」永遠比較乾淨，照乾淨挑的話每一家忠臣都會把自己換進去，只剩梅林還在照派。
 * - 紅方兩勝的第 4 局（`r4MatchPoint` 位元 1；wiki-207「不讓兩個壞人同車」：目標是隊上不到兩個紅，不是全好）、紅藍紅（`wcRbrR4WC`）：
 *   這一步不換（`r4KeepGuard`，共識層換隊時同一條）。
 * - 第 4 局 2:1（一樣要兩張失敗）：這一步比的是「一個紅都沒有」，換上的隊「不會兩紅同車」的機會不能明顯變低（wiki-207 二；#656）；換回
 *   剛成功的隊（加自己）不在此限（站長 11/03）。
 * - 五格規則（`consensusLayerRB`，站長 12/05：鐵藍必選、偏紅排除、中立能不選就不選）：換上的隊格子組成不能比原本的差（`consensusTierGuard`）。
 *   共識層在同一格裡再把「超前未定」的人（派隊、投票比公開資訊超前、還沒驗證）排到最後；這個先後只是排序，自己讀到的公開紀錄明顯比較乾淨時不照它。
 * - 少照派（`exactCopy93`，站長 #303 選 C；練習房 `engineCopyGuard98`，#406）：那兩條規則會換掉的隊不拿來換（`copyRulesKeep`），往下找。
 * - 練習房的拆車（`r1Split85`）：前面的流程已經把第 1 局的隊拆開時，不把整個第 1 局的隊找回來（區間判斷法同一條）。
 * - 自己湖過宣告的人（`goodVouchFollowUp`）：宣藍的要上、宣紅的不上（`r1Split85Team` 同一條）。
 * - 派隊閘門（`teamGateBreach`，前向推理換隊時同一道關）。
 * - 自己的票本來會贊成原本的隊時，換上的隊也要自己的票會贊成（`ownVoteRejects`）；原本的隊自己就會反對時不看這一條（換的是更乾淨的隊）。
 * 從最乾淨的一層往下找第一層有過得了關的隊；同一層照局面雜湊挑（不用亂數：網站的「為什麼」重播會挑到同一隊）。
 */
function exactPickLoyal(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: Extract<AgentAction, { type: 'team_select' }>): AgentAction {
  const me = obs.myPlayerId;
  const size = action.teamIds.length;
  if (size < 1 || size > obs.allPlayerIds.length || !obs.allPlayerIds.includes(me)) return action;
  const opts = bayesOptionsOf(tuning);
  const guard = leadSwapGuard(tuning, obs, action.teamIds);
  if (!guard) return action;
  const post = bayesWorlds(obs, opts);
  if (post.worlds.length === 0 || post.wts.length !== post.worlds.length) return action;
  const clean = (team: readonly string[]): number => {
    const mask = team.reduce((m, id) => m | post.bitOf(id), 0);
    let p = 0;
    post.worlds.forEach((w, i) => { if ((w & mask) === 0) p += post.wts[i]; });
    return p;
  };
  // 最乾淨的在前；同分照候選的順序（座位順序）。
  const r4 = obs.currentRound === 4 && ((tuning.teamFloor ?? 0) & 2) !== 0 && validTeam(obs, action.teamIds) ? (safeChance(obs, action.teamIds, 2, opts) ?? 0) - EXACT_PICK_R4_DROP : null;
  // 照派成功的隊（含「成功的隊＋自己」；站長 11/03）不受這一條擋：前面的步驟換掉成功隊上的人時，這一步還是可以換回來。
  const holdsR4 = (t: readonly string[]): boolean => r4 === null || isGoodReuseExact(tuning as Readonly<AgentTuning>, obs, t) || (safeChance(obs, t, 2, opts) ?? 0) >= r4;
  const scored = teamsWithMe(tuning, obs, size).filter((t) => guard.allowed(t) && holdsR4(t)).map((team) => ({ team, p: clean(team) }))
    .sort((x, y) => y.p - x.p);
  // 原本的隊：在候選裡用候選的分數，差不多乾淨就留；不在（沒有自己、帶確定的紅、過不了上面的關）照它自己的 P(沒有紅) 算、有更乾淨的就換；
  // 壞掉的隊（重複或不在場的人）一定換。
  const valid = validTeam(obs, action.teamIds);
  const mine = valid ? scored.find((x) => key(x.team) === key(action.teamIds)) : undefined;
  const mineP = mine ? mine.p : valid ? clean(action.teamIds) : -1;
  const cleaner = (p: number): boolean => p > 0 && p > mineP + TIE && !(mine && mineP >= p * (1 - EXACT_PICK_NEAR) - 1e-12);
  let h = 0x811c9dc5;
  for (const ch of `${me}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${(obs.voteHistory ?? []).length}|exact53`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  for (let i = 0; i < scored.length;) {
    const top = scored[i].p;
    if (!cleaner(top)) break;
    let j = i;
    while (j < scored.length && scored[j].p >= top - TIE && scored[j].p > 0) j++;
    const ok = scored.slice(i, j).filter((x) => guard.fits(x.team));
    if (ok.length > 0) return { type: 'team_select', teamIds: ok[h % ok.length].team };
    i = j;
  }
  return action;
}

const validTeam = (obs: PlayerObservation, team: readonly string[]): boolean => new Set(team).size === team.length && team.every((id) => obs.allPlayerIds.includes(id));

/**
 * 好人隊長把 `base` 換成別隊時要守的事（上面 `exactPickLoyal` 的那幾條；為了湖換隊的 `lakePlanSwap` 用同一份）。原本的隊照留、不能換 = null。
 * `allowed`：五格、拆車、自己湖過說過的話、派隊閘門。`fits`：自己的票、少照派（比較貴，最後才問）。鐵邏輯、確定的紅由挑候選的那一邊擋。
 */
export function leadSwapGuard(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, base: readonly string[]): { allowed: (t: readonly string[]) => boolean; fits: (t: readonly string[]) => boolean } | null {
  const full = tuning as Readonly<AgentTuning>;
  if (r4KeepGuard(full, obs, base, bayesOptionsOf(tuning), 0) || isGoodReuseExact(full, obs, base)) return null;
  const core = r1Split85Applies(full, obs) ? r1SplitCore85(obs, tuning.r1Split85Scope ?? 0) : null;
  const split = core !== null && !core.every((id) => base.includes(id));
  const vouch = tuning.goodVouchFollowUp ? goodVouchTeamConstraint(obs) : null;
  const gates = gateOptionsFrom(full);
  const tierOk = consensusTierGuard(full, obs, base);
  const gateOk = (t: readonly string[]): boolean => !(anyGate(gates) && teamGateBreach(obs, certaintyFor(obs), t, obs.currentRound ?? 1, gates) !== null);
  const allowed = (t: readonly string[]): boolean => (tierOk === null || tierOk(t)) && !(split && core!.every((id) => t.includes(id)))
    && !(vouch && (vouch.banned.some((id) => t.includes(id)) || vouch.required.some((id) => !t.includes(id)))) && gateOk(t);
  let baseOk: boolean | null = null;
  const bar = provenRedBar(full, obs);
  const fits = (t: readonly string[]): boolean => {
    baseOk ??= validTeam(obs, base) && !ownVoteRejects(full, obs, base);
    let own: boolean | null = null;
    const votesFor = (): boolean => (own ??= !ownVoteRejects(full, obs, t));
    if (baseOk && !votesFor()) return false;
    // 換上的隊自己的票也會反對時，別的隊一樣不看自己的票：不然整桌都偏髒的時候每一隊都會被自己反對，照派的隊就變成「沒有別的隊可以換」。
    return copyRulesKeep(full, obs, t, (x) => gateOk(x) && !x.some((id) => bar.includes(id)) && (!votesFor() || !ownVoteRejects(full, obs, x)));
  };
  return { allowed, fits };
}
