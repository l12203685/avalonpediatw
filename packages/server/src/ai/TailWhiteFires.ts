/**
 * 尾家外白「在引擎裡真的會投出贊成」的完整條件：第 26 回合 `loyalTailWhite`（忠臣）、第 28 回合 `mpTailWhite`（梅林／派西）本身成立，
 * 再加上引擎的投票閘門——`goodVoteGate`、第 1–2 局的 `teamGateBreach`，梅林另加 `merlinVoteFatal`。
 * `ForwardAgent` 的投票路徑和共識層（`consensusActRB` 的尾家外白優先，站長 2026-12-10）共用這一份，兩邊不會各說各話：
 * 尾家外白條件成立、但被閘門擋下（引擎實際沒投尾家外白）時，共識層照舊強制反對。
 */
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { loyalTailWhiteNow, mpTailWhiteNow } from './GoodVoteAlt';
import { anyGate, certaintyFor, gateOptionsFrom, goodVoteGate, teamGateBreach, type GateOptions } from './LogicGates';
import { merlinVoteFatal } from './MerlinLoyalStyle';

/** 好人投票閘門擋不擋這次贊成（`goodVoteGate`；第 1–2 局另看確定性閘門 `teamGateBreach`）。 */
function tailWhiteGated(obs: PlayerObservation, gates: Readonly<GateOptions>): boolean {
  const round = obs.currentRound ?? 1;
  const team = obs.proposedTeam ?? [];
  return goodVoteGate(obs, gates) !== null
    || (round <= 2 && anyGate(gates) && teamGateBreach(obs, certaintyFor(obs), team, round, gates) !== null);
}

/** 忠臣的尾家外白會不會真的投出贊成（`loyalTailWhiteNow` 且沒被閘門擋下）。 */
export function loyalTailWhiteFires(tuning: Readonly<AgentTuning>, obs: PlayerObservation, gates: Readonly<GateOptions> = gateOptionsFrom(tuning)): boolean {
  return loyalTailWhiteNow(tuning, obs) && !tailWhiteGated(obs, gates);
}

/** 梅林／派西的尾家外白會不會真的投出贊成（`mpTailWhiteNow` 且沒被閘門擋下；梅林另看 `merlinVoteFatal`）。 */
export function mpTailWhiteFires(tuning: Readonly<AgentTuning>, obs: PlayerObservation, gates: Readonly<GateOptions> = gateOptionsFrom(tuning)): boolean {
  return mpTailWhiteNow(tuning, obs) && !tailWhiteGated(obs, gates) && !(obs.myRole === 'merlin' && merlinVoteFatal(obs, tuning));
}
