/**
 * 缺口 7：定尾派的湖（`wcTailLakeWC`）。
 *
 * 百科來源 W147-6〈湖中女神〉十四、最後一湖；W147-27 十二、兩紅時湖誰：
 * > 定尾派（湖 5-5 隊長）：適合 5-5 隊長的身分是全場最大分歧時。怎麼選：先問「5-5 隊長可不可信」；可信或已經確認 → 定組合；
 * > 不可信、而且還能被湖 → 定尾派。
 * > 0:2：第 3 局的尾家強制局隊長（3-5）身分有爭議時，湖他（定尾派）。
 *
 * 忠臣、派西持湖（梅林的湖要能用公開資訊解釋，不在這裡），紅方已兩勝（0:2、1:2）或最後一湖（2:2）→ 下一局的尾家
 * （這一局出任務那一任隊長往後數 5 家）還能被湖、不是自己、自己的後驗裡他是紅的比例 ≥ θ、又還沒確定是紅 → 湖他。
 * 其他情況照原本的湖法。θ = 開關的值；0 = 關。
 */
import type { AgentTuning } from '../AgentTuning';
import { bayesOptionsOf, bayesRedShare } from '../belief/BayesBelief';
import { certaintyFor } from '../LogicGates';
import type { PlayerObservation } from '../types';

/** 這一局出任務的提議之後，下一局的尾家；算不出來 = null。 */
export function nextTailAfterMissionWC(obs: PlayerObservation): string | null {
  const ids = obs.allPlayerIds;
  const went = [...obs.voteHistory].reverse().find((v) => v.approved);
  const lead = went ? ids.indexOf(went.leader) : -1;
  if (lead < 0 || ids.length < 6) return null;
  return ids[(lead + 5) % ids.length];
}

export function tailLakeTargetWC(tuning: Readonly<AgentTuning>, obs: PlayerObservation, validTargets: readonly string[]): string | null {
  const theta = tuning.wcTailLakeWC ?? 0;
  if (!(theta > 0) || (obs.seatTeam ?? obs.myTeam) !== 'good') return null;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return null;
  const res = obs.questResults ?? [];
  const fails = res.filter((r) => r === 'fail').length;
  const wins = res.filter((r) => r === 'success').length;
  if (fails !== 2 || wins > 2) return null; // 0:2、1:2、2:2
  const tail = nextTailAfterMissionWC(obs);
  if (!tail || tail === obs.myPlayerId || !validTargets.includes(tail)) return null;
  if (certaintyFor(obs).certRed('L1*').includes(tail)) return null;
  const share = bayesRedShare(obs, bayesOptionsOf(tuning)).get(tail) ?? 0;
  return share >= theta ? tail : null;
}
