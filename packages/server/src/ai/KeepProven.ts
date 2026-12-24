/**
 * 紅方兩勝：派錯一次就輸，自己證明一定會過的隊不能在後面的步驟弄丟（`AgentTuning.keepProvenTeam`；百科〈聽牌與決勝局〉wiki-207）。
 *
 * 證明 = 自己的確定層（任務失敗張數、湖、自己角色看到的、兩敗後不拖延），不是「機率很高」。第 3、5 局 = 一個紅都沒有；第 4 局要兩張失敗才輸，所以是最多一個紅。
 *
 * 位元 1：挑隊的所有步驟之後再看一次（`HeuristicAgent.act0` 最外面）。送出的隊沒有證明、手上卻有證明的隊 → 換成證明的隊。
 *   梅林有好幾支時：坐在他位置的忠臣會派的那支先；沒有的話，手上這支有證明就留著，不然挑只看公開紀錄最乾淨的（＝最不像多知道什麼）。
 *   wiki-207：紅方聽牌時梅林「任務 > 隱藏」；2:2 兩件事同時決定勝負，所以在一定會過的隊裡挑最普通的。一個紅不會輸的局面不管，梅林照舊跟忠臣。
 *   第 4 局照派成功的隊（站長 11/03）照舊，和 `teamFloor` 同一個界線。
 *   AI騎士 模仿那一層也不能把引擎證明的隊換掉（`dropsProven`）。之後的鐵邏輯閘門自己守同一條（`IronGate.ts` `teamChecker`，沒有開關）。
 * 位元 2：梅林原本的隊帶著看得到的紅、又過不了鐵邏輯 → 換隊時先找一個都不帶的，找不到才照閘門原本的找法。第 1、2 局非強制的提議不管（那是跟忠臣派一樣的掩護）；
 *   `merlinGatedThumb83`（站長 11/26）挑隊時照舊帶，這裡只管閘門要換人的時候。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf } from './belief/BayesBelief';
import { isGoodReuseExact } from './GoodReuseExact';
import { ironFixTeam, ironTeamBreach, surelyPasses } from './IronGate';
import { failsRequiredOf } from './IronRead';
import { teamsWithMe97 } from './info/core97';
import { publicLoyalView } from './PercivalFlowLead';
import { safeChance } from './R4MatchPoint';

export const KEEP_PROVEN = 1;
export const MERLIN_CLEAN_SWAP = 2;

const has = (tuning: Readonly<Partial<AgentTuning>>, bit: number): boolean => (Math.round(tuning.keepProvenTeam ?? 0) & bit) !== 0;
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));
const blueLeader = (obs: PlayerObservation): boolean => obs.gamePhase === 'team_select' && (obs.seatTeam ?? obs.myTeam) === 'good'
  && obs.publicLoyalView !== true && obs.redLoyalView !== true && obs.playerCount === 10 && (obs.allPlayerIds ?? []).length === 10;
const lastStand = (obs: PlayerObservation): boolean => (obs.questResults ?? []).filter((r) => r === 'fail').length >= 2;

/** 座位相對自己的位置的雜湊：不看名字、不偏向哪個座位號碼。 */
function placeHash(obs: PlayerObservation, team: readonly string[]): number {
  const ids = obs.allPlayerIds;
  const at = team.map((id) => (ids.indexOf(id) - ids.indexOf(obs.myPlayerId) + ids.length) % ids.length).sort((a, b) => a - b).join('.');
  let h = 0x811c9dc5;
  for (const ch of `${obs.currentRound}|${obs.failCount ?? 0}|${at}|proven`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h;
}

/** 位元 1：要換成哪一隊；不換 = null。`loyalTeam` = 坐在梅林位置的忠臣會派的隊（要的時候才算）。 */
export function keepProvenSwap(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, sent: readonly string[], loyalTeam?: () => readonly string[] | null): string[] | null {
  if (!has(tuning, KEEP_PROVEN) || !blueLeader(obs) || !lastStand(obs)) return null;
  const merlin = obs.myRole === 'merlin';
  const oneRed = failsRequiredOf(obs, obs.currentRound ?? 1) === 1;
  const kept = surelyPasses(obs, sent);
  if (kept && !(merlin && oneRed)) return null;
  if (!oneRed && !merlin && isGoodReuseExact(tuning as Readonly<AgentTuning>, obs, sent)) return null;
  const proven = teamsWithMe97(obs, sent.length).filter((t) => surelyPasses(obs, t));
  if (proven.length === 0) return null;
  if (merlin && (!kept || proven.length > 1)) {
    const l = loyalTeam?.() ?? null;
    if (l && l.length === sent.length && surelyPasses(obs, l)) return same(l, sent) ? null : [...l];
  }
  if (kept) return null;
  const opts = bayesOptionsOf(tuning);
  const view = merlin ? publicLoyalView(tuning, obs, 1) : null;
  const thumbs = obs.myRole === 'percival' ? obs.knownWizards ?? [] : [];
  // 先不違反鐵邏輯的；派西先少帶拇指；梅林比公開紀錄，其他人比一個紅都沒有的機會（第 4 局才有差）；再留最多原本的人。
  const rank = (t: readonly string[]): number[] => [
    ironTeamBreach(obs, t).length > 0 ? 1 : 0,
    thumbs.filter((x) => t.includes(x)).length,
    -Math.round((merlin ? view?.clean(t) ?? 0 : safeChance(obs, t, 1, opts) ?? 0) * 1e6),
    -t.filter((id) => sent.includes(id)).length,
    placeHash(obs, t),
  ];
  const best = proven.map((t) => ({ t, r: rank(t) })).sort((a, b) => { const i = a.r.findIndex((x, k) => x !== b.r[k]); return i < 0 ? 0 : a.r[i] - b.r[i]; })[0].t;
  return [...best];
}

/** act0 最外面那一步。 */
export function keepProvenTeam(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction, loyalTeam?: () => readonly string[] | null): AgentAction {
  const to = action.type === 'team_select' ? keepProvenSwap(tuning, obs, action.teamIds, loyalTeam) : null;
  return to ? { type: 'team_select', teamIds: to } : action;
}

/** 引擎派的是證明的隊、`team` 不是（AI騎士 模仿那一層的護欄）。 */
export function dropsProven(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, engineTeam: readonly string[], team: readonly string[]): boolean {
  return has(tuning, KEEP_PROVEN) && blueLeader(obs) && lastStand(obs) && surelyPasses(obs, engineTeam) && !surelyPasses(obs, team);
}

/** 位元 2：鐵邏輯閘門前一步。 */
export function merlinCleanSwap(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  if (action.type !== 'team_select' || obs.myRole !== 'merlin' || !has(tuning, MERLIN_CLEAN_SWAP) || !blueLeader(obs)) return action;
  if ((obs.currentRound ?? 1) <= 2 && (obs.failCount ?? 0) < 4) return action;
  const seen = (t: readonly string[]): boolean => t.some((id) => obs.knownEvils.includes(id));
  if (!seen(action.teamIds)) return action;
  const t = ironFixTeam(obs, action.teamIds, (x) => !seen(x));
  return seen(t) ? action : { type: 'team_select', teamIds: t };
}
