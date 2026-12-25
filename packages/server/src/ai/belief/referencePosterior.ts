/**
 * 不吃個別 AI 調參的「這個座位怎麼看」：正式預設的後驗設定，拿掉每一家自己抽的隨機看法（`ownView`，會用到亂數）。
 * 這一份永遠照正式預設，所以把某一個後驗開關（例：`ironReadBelief`）單獨關掉時，鐵邏輯閘門換隊的挑選不會跟著關：那只影響「關開關」的對照，
 * 要和以前的版本比，用那一版的程式比。
 * 給不能讀開關的鐵邏輯閘門（`IronGate.ironFixTeam`）在幾支都不違反的隊裡挑用；不決定能不能派。
 */
import { DEFAULT_AGENT_TUNING } from '../AgentTuning';
import type { PlayerObservation } from '../types';
import { loyalViewOf } from '../RedR1Teammate';
import { bayesOptionsOf, bayesTeamRedsBelow, bayesWorlds, type BayesOptions } from './BayesBelief';

let options: Readonly<BayesOptions> | null = null;
const reference = (): Readonly<BayesOptions> => (options ??= bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ownView: 0, ownViewKeep: 0 }));

/** 同一份，但不讀鐵讀法（`ironReadBelief`）：檢查鐵讀法搭不搭得上時，後驗還不能先照它算過。 */
let unreadOptions: Readonly<BayesOptions> | null = null;
const unread = (): Readonly<BayesOptions> => (unreadOptions ??= bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ownView: 0, ownViewKeep: 0, ironReadBelief: 0 }));

/**
 * 藍方座位看 `team` 的紅少於 `fails` 個（任務會成功）的機率。梅林用忠臣視角：看得到的紅不能從他換出來的隊讀出來。
 * 算不出來 → null。
 */
export function seatTeamSafe(obs: PlayerObservation, team: readonly string[], fails: number): number | null {
  return bayesTeamRedsBelow(obs.myRole === 'merlin' ? loyalViewOf(obs) : obs, team, fails, reference());
}

/**
 * 檢查讀法時的觀察者（`IronRead.READS_OVERLAP_MIN`）：只留公開紀錄和這個座位可以用的資訊，不看現在是派票還是投票、輪到誰——閘門和共識層問到的是同一個後驗。
 * 好人：`own` = 用自己角色看得到的（梅林的視野、派西的拇指），否則用忠臣視角；自己的湖一直算。紅方：第三方（不說自己是誰）。
 */
export function beliefViewOf(obs: PlayerObservation, own: boolean): PlayerObservation {
  const good = obs.myTeam === 'good';
  const ability = good && own && (obs.myRole === 'merlin' || obs.myRole === 'percival');
  const { publicLoyalView: _p, loyalVoteView: _v, redLoyalView: _r, goLikeOwnViewFc: _g, ...rest } = ability ? obs : loyalViewOf(obs);
  return {
    ...rest,
    ...(ability ? {} : { publicLoyalView: true }),
    ...(good ? {} : { myPlayerId: '\u0000', myLakeResults: [] }),
    seatTeam: 'good',
    gamePhase: 'team_select',
    currentRound: obs.questHistory.length + 1,
    currentLeader: '',
    failCount: 0,
    proposedTeam: [],
  };
}

/** 照這個觀察者（`beliefViewOf`）的後驗，`reds` 全部是紅的機率；沒有世界 → null。 */
export function seatRedsTogether(eyes: PlayerObservation, reds: readonly string[]): number | null {
  const post = bayesWorlds(eyes, unread());
  if (post.worlds.length === 0) return null;
  const mask = reds.reduce((m, id) => m | post.bitOf(id), 0);
  return post.worlds.reduce((sum, w, i) => sum + ((w & mask) === mask ? post.wts[i] : 0), 0);
}
