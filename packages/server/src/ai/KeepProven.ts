/**
 * 紅方兩勝：派錯一次就輸，自己證明一定會過的隊不能在後面的步驟弄丟（`AgentTuning.keepProvenTeam`；百科〈聽牌與決勝局〉wiki-207）。
 *
 * 證明 = `IronGate.surelyPasses`（唯一的定義）：自己的確定層（任務失敗張數、湖、自己角色看到的、兩敗後不拖延）都說會過，推的時候沒有放掉慣例，
 * 公開紀錄沒有說這隊不能派（強制局、已被公開讀成紅的隊長不看這一項），隊上也沒有已經證明的紅；不是「機率很高」。它靠這一桌守慣例，真人不守時會錯。
 * 第 3、5 局 = 一個紅都沒有；第 4 局要兩張失敗才輸，所以是最多一個紅。
 *
 * 做法：挑隊的所有步驟之後再看一次（`HeuristicAgent.act0` 最外面）。送出的隊沒有證明、手上卻有證明的隊 → 換成證明的隊。
 *   梅林有好幾支時：坐在他位置的忠臣會派的那支先；沒有的話，手上這支有證明就留著，不然挑只看公開紀錄最乾淨的（＝最不像多知道什麼）。
 *   wiki-207：紅方聽牌時梅林「任務 > 隱藏」；2:2 兩件事同時決定勝負，所以在一定會過的隊裡挑最普通的。一個紅不會輸的局面不管，梅林照舊跟忠臣。
 *   第 4 局照派成功的隊（站長 11/03）、派西要不要兩根都帶（#602 第 7 點）照舊，和 `teamFloor` 同一個界線。
 * 梅林的強制局（派了就一定出，沒有人能擋；「任務比隱藏重要」）也一樣：位元 2 = 藍方 2:0；位元 4 = 第 3 局起每一個強制局（量到變差，預設關）。手上那支有證明就不動，照派成功的隊
 *   （站長 11/03）照舊；有好幾支證明的隊時，挑和忠臣會派的那支最像的。一般提議不管：還會投票，藍方聽牌時梅林先跟共識（wiki-207 二）。
 *   AI騎士 模仿那一層也不能把引擎證明的隊換掉（`dropsProven`）。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf } from './belief/BayesBelief';
import { isGoodReuseExact } from './GoodReuseExact';
import { hardTeamRules, ironAnyCompliantTeam, ironFixTeam, ironGateStats, ironTeamBreach, surelyPasses } from './IronGate';
import { failsRequiredOf } from './IronRead';
import { teamsWithMe97 } from './info/core97';
import { publicLoyalView } from './PercivalFlowLead';
import { safeChance } from './R4MatchPoint';
import { merlinTeamKeepsM1 } from './Round83';

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));
const blueLeader = (obs: PlayerObservation): boolean => obs.gamePhase === 'team_select' && (obs.seatTeam ?? obs.myTeam) === 'good'
  && obs.publicLoyalView !== true && obs.redLoyalView !== true && obs.playerCount === 10 && (obs.allPlayerIds ?? []).length === 10;
const wins = (obs: PlayerObservation, r: 'success' | 'fail'): number => (obs.questResults ?? []).filter((x) => x === r).length;
const lastStand = (obs: PlayerObservation): boolean => wins(obs, 'fail') >= 2;
/** 第 3 局起的強制局，梅林當隊長。 */
const merlinForced = (obs: PlayerObservation): boolean => obs.myRole === 'merlin' && (obs.currentRound ?? 1) >= 3 && (obs.failCount ?? 0) >= 4;
const winNow = (obs: PlayerObservation): boolean => merlinForced(obs) && wins(obs, 'success') === 2 && wins(obs, 'fail') === 0;
/** 給人看的理由：紅方兩勝以外，這一步是因為什麼才只看能不能過；不是強制局 = null。 */
export const forcedStake = (obs: PlayerObservation): 'winNow' | 'forced' | null => (lastStand(obs) || !merlinForced(obs) ? null : winNow(obs) ? 'winNow' : 'forced');
/** 這一次派隊歸這一步管嗎（位元 1 = 紅方兩勝、2 = 梅林 2:0 的強制局、4 = 梅林第 3 局起每一個強制局）。 */
export function keepProvenNow(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  const bits = tuning.keepProvenTeam ?? 0;
  return blueLeader(obs) && (((bits & 1) !== 0 && lastStand(obs)) || ((bits & 2) !== 0 && winNow(obs)) || ((bits & 4) !== 0 && merlinForced(obs)));
}

/** 座位相對自己的位置的雜湊：不看名字、不偏向哪個座位號碼。 */
function placeHash(obs: PlayerObservation, team: readonly string[]): number {
  const ids = obs.allPlayerIds;
  const at = team.map((id) => (ids.indexOf(id) - ids.indexOf(obs.myPlayerId) + ids.length) % ids.length).sort((a, b) => a - b).join('.');
  let h = 0x811c9dc5;
  for (const ch of `${obs.currentRound}|${obs.failCount ?? 0}|${at}|proven`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h;
}

/**
 * 這一隊過完鐵邏輯閘門以後守不守 INV-IR-T：不違反、閘門修得好，或根本沒有合規則的隊（登記的例外）。
 * 只有梅林會修不好：合規則的證明隊都帶著他看得到的紅，閘門不替他加上去，不變量卻算「有隊可以換」。
 */
function gateSettles(obs: PlayerObservation, t: readonly string[], stillProven = false): boolean {
  if (ironTeamBreach(obs, t).length === 0) return true;
  const stats = { ...ironGateStats }; // 只是問，不算閘門換過
  const fixed = ironFixTeam(obs, t);
  Object.assign(ironGateStats, stats);
  if (stillProven && !surelyPasses(obs, fixed)) return false; // 紅方還沒兩勝：閘門自己不管換完還有沒有證明
  return ironTeamBreach(obs, fixed).length === 0 || !ironAnyCompliantTeam(obs, fixed.length, fixed.includes(obs.myPlayerId), undefined, fixed);
}

/** 要換成哪一隊；不換 = null。`loyalTeam` = 坐在梅林位置的忠臣會派的隊（要的時候才算）。 */
export function keepProvenSwap(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, sent: readonly string[], loyalTeam?: () => readonly string[] | null): string[] | null {
  if (!keepProvenNow(tuning, obs)) return null;
  const merlin = obs.myRole === 'merlin';
  const oneRed = failsRequiredOf(obs, obs.currentRound ?? 1) === 1;
  const kept = surelyPasses(obs, sent);
  const last = lastStand(obs);
  if (kept && !(merlin && oneRed && last)) return null;
  if ((last ? !oneRed && !merlin : true) && isGoodReuseExact(tuning as Readonly<AgentTuning>, obs, sent)) return null;
  const thumbs = obs.myRole === 'percival' ? obs.knownWizards ?? [] : [];
  // 第 4 局派西兩根都帶：照 #602 第 7 點由 `percivalStance` 決定（別的隊都明顯比較不穩才帶），這一步不自己換過去。
  const both = (t: readonly string[]): boolean => !oneRed && thumbs.length === 2 && thumbs.every((x) => t.includes(x));
  // 換過去的隊要守每一條硬規則（和閘門的候選同一個檢查：第 4 局證明最多一個紅的隊，仍可能被湖鏈支配，INV-K1）；
  // 梅林第 4 局可能帶著他看得到的紅，另外守 INV-M1（同一套例外）。一支都不剩就不換。
  const hard = hardTeamRules(obs);
  const usable = (t: readonly string[]): boolean => surelyPasses(obs, t) && hard(t) && !both(t) && (!merlin || merlinTeamKeepsM1(tuning as Readonly<AgentTuning>, obs, t));
  const proven = teamsWithMe97(obs, sent.length).filter(usable);
  if (proven.length === 0) return null;
  let loyal: readonly string[] = [];
  if (merlin && (!kept || proven.length > 1)) {
    const l = loyalTeam?.() ?? null;
    if (l && l.length === sent.length && usable(l) && gateSettles(obs, l, !last)) return same(l, sent) ? null : [...l];
    loyal = last ? [] : l ?? [];
  }
  if (kept) return null;
  const opts = bayesOptionsOf(tuning);
  const view = merlin ? publicLoyalView(tuning, obs, 1) : null;
  // 先不違反鐵邏輯的；梅林的強制局先像忠臣會派的；派西先少帶拇指；梅林比公開紀錄，其他人比一個紅都沒有的機會（第 4 局才有差）；再留最多原本的人。
  const rank = (t: readonly string[]): number[] => [
    ironTeamBreach(obs, t).length > 0 ? 1 : 0,
    -t.filter((id) => loyal.includes(id)).length,
    thumbs.filter((x) => t.includes(x)).length,
    -Math.round((merlin ? view?.clean(t) ?? 0 : safeChance(obs, t, 1, opts) ?? 0) * 1e6),
    -t.filter((id) => sent.includes(id)).length,
    placeHash(obs, t),
  ];
  const best = proven.map((t) => ({ t, r: rank(t) })).sort((a, b) => { const i = a.r.findIndex((x, k) => x !== b.r[k]); return i < 0 ? 0 : a.r[i] - b.r[i]; }).find(({ t }) => gateSettles(obs, t, !last));
  return best ? [...best.t] : null;
}

/** act0 最外面那一步。 */
export function keepProvenTeam(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction, loyalTeam?: () => readonly string[] | null): AgentAction {
  const to = action.type === 'team_select' ? keepProvenSwap(tuning, obs, action.teamIds, loyalTeam) : null;
  return to ? { type: 'team_select', teamIds: to } : action;
}

/** 引擎派的是證明的隊、`team` 不是（AI騎士 模仿那一層的護欄）。 */
export function dropsProven(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, engineTeam: readonly string[], team: readonly string[]): boolean {
  return keepProvenNow(tuning, obs) && surelyPasses(obs, engineTeam) && !surelyPasses(obs, team);
}
