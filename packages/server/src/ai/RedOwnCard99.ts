/**
 * 練習房紅方「多出失敗」的病根（`docs/ai/optimization_loop.md`〈練習房紅方多出失敗：逐層拆解〉）。
 *
 * 引擎自己的紅方任務牌已經照各角色、各局的比例在藏（落單的紅第 1、2 局照自己的固定雜湊抽，聽牌必出、位階法、第 3 局起一定出都在裡面）。
 * AI騎士 的殘差層（模仿玩家那一層）在「隊上沒有自己認得的紅」時重新打一次分、再取最大值：模型算出來出失敗的機率大多在 0.6–0.9，
 * 取最大值就變成每一次都出，引擎本來要藏的那幾成全部被蓋回出失敗。落單的紅幾乎不藏之後，奧伯倫＋另一個紅（互相看不到）就幾乎每次兩張。
 *
 * `redOwnCard99`（位元，預設 0＝關；關著時不改任何決定）：
 *   1 = 殘差層不改紅方的任務牌，照引擎自己那一張。每一個紅還是各自判斷：只用自己的角色、局數、自己看得到的隊友、公開紀錄和自己的固定雜湊，
 *       不看座位順序、不假設隊友會怎麼做、沒有共用的亂數。
 *   2 = 奧伯倫第 2 局、紅方 0:1 領先、第 1 局自己不在隊上（那一張失敗是別的紅出的）、引擎要出失敗 → 用自己的固定雜湊以 `OBERON_R2_EXTRA_HIDE`
 *       的機率改出成功。真人奧伯倫在這一格、隊上只有他一個紅時出失敗 62.8%（71／113）；引擎那一格藏 11%，補到真人的 37%。
 *       只看公開紀錄和自己：不猜隊友在不在隊上、不假設誰會出。第 3 局起不適用（硬規則：隊上有紅就至少一張失敗）。
 *
 * 呼叫端之後照舊過 `overFail98c`、`redKeepCard99`、表壞認定規則、鐵邏輯。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import { cardDraw98 } from './Round98';
import type { AgentAction, PlayerObservation } from './types';

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const redOwnCard99Stats = { seen: 0, backToHide: 0, backToFail: 0, oberonSeen: 0, oberonHide: 0 };

/** 位元 2：引擎在那一格藏 11%（`HUMAN_HIDE_RATE.oberon[2]`），真人 37.2%（42／113）→ 引擎要出的那 89% 裡再藏 (0.372 − 0.11) / 0.89。 */
export const OBERON_R2_EXTRA_HIDE = 0.29;

/**
 * `engine` = 引擎原本要出的牌；`moved` = 殘差層／心情換過之後的牌。開關開著、自己是紅方、這一步是任務牌 → 回傳 `engine`；
 * 其他情況回傳 `moved`（同一個物件）。
 */
export function engineRedCard99(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, engine: AgentAction, moved: AgentAction): AgentAction {
  if (!(((tuning.redOwnCard99 ?? 0) & 1) > 0)) return moved;
  if (engine.type !== 'quest_vote' || moved.type !== 'quest_vote' || obs.myTeam !== 'evil') return moved;
  redOwnCard99Stats.seen++;
  if (engine.vote === moved.vote) return moved;
  if (engine.vote === 'success') redOwnCard99Stats.backToHide++;
  else redOwnCard99Stats.backToFail++;
  return engine;
}

/**
 * 位元 2（見檔頭）：奧伯倫第 2 局 0:1、第 1 局自己不在隊上、這一張要出失敗 → 照自己的固定雜湊改出成功；不適用 → 同一個物件。
 */
export function oberonLateHide99(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  if (!(((tuning.redOwnCard99 ?? 0) & 2) > 0)) return action;
  if (action.type !== 'quest_vote' || action.vote !== 'fail' || obs.gamePhase !== 'quest_vote') return action;
  if (obs.myTeam !== 'evil' || (obs.myRole as string) !== 'oberon' || (obs.currentRound ?? 1) !== 2) return action;
  const me = obs.myPlayerId;
  if (!(obs.proposedTeam ?? []).includes(me)) return action;
  const results = obs.questResults ?? [];
  if (results.length !== 1 || results[0] !== 'fail') return action;
  if ((AVALON_CONFIG[obs.playerCount]?.questFailsRequired[1] ?? 1) !== 1) return action;
  const first = (obs.questHistory ?? []).find((q) => q.round === 1);
  if (!first || first.team.includes(me)) return action;
  redOwnCard99Stats.oberonSeen++;
  if (cardDraw98(obs, 'own99o') >= OBERON_R2_EXTRA_HIDE) return action;
  redOwnCard99Stats.oberonHide++;
  return { type: 'quest_vote', vote: 'success' };
}
