/**
 * 共識層的派隊（`consensusLayerRB`，預設 0 = 關；關著時回傳同一個動作物件、不抽亂數、不改狀態）。共識怎麼算在 `ConsensusLayer.ts`。
 *
 * 四個角色各自怎麼用（都只在引擎原本的關卡裡換：鐵邏輯、表壞認定規則、湖禁區、拇指計畫；都有照派守門——引擎原本不是完全照派，就不換成完全照派；
 * 都只在第 1–4 次提議、10 人局）：
 *   位元 1 忠臣：自己的看法 × 共識的調整（避開像能力者的人、尊重前面的區間、扣掉瀑布）下最乾淨的隊；比引擎原本的隊好超過 μ 才換。
 *   位元 2 派西：同上，共識裡雙拇指的狀態照自己的看法切換——未定：兩根都不派（每帶一根扣 1 nat，「避開一好一壞的區間」），資訊各打五折；
 *       確認梅林（那根是好人的機率 ≥ θ）：延伸梅林的區間（權重 2）、可以派他；另一根：他派進隊的人反而可疑。
 *   位元 4 梅林（梅林學忠臣）：先算忠臣在這個位置照共識（公開視角 × 共識的調整）最想派的隊；只在「比它少不到 B nats」的隊（忠臣也派得出來）裡，
 *       挑自己看起來最乾淨的（不放看得見的紅）；引擎原本的隊超出這個範圍就換回範圍裡。範圍裡沒有乾淨的隊 → 不動。
 *   位元 8 紅方隊長（奧伯倫除外）：讀藍方的共識（公開視角 × 共識的調整），在帶得到需要的紅（自己＋相認的隊友）的隊裡挑共識看起來最乾淨的（混進去）；
 *       引擎原本選擇不出手（隊上紅不夠）時不動。
 */
import type { AgentTuning } from '../AgentTuning';
import type { AgentAction, PlayerObservation } from '../types';
import { bayesOptionsOf, bayesWorlds } from '../belief/BayesBelief';
import { camp, failsRequired, isExactCopy93, key, knownReds, prevProposal93, publicView93, redAllowed93 } from '../Round93';
import { ironOk97 } from '../Round97';
import { teamsWithMe97 } from '../info/core97';
import { hash01 } from '../Realism91';
import { ABILITY_HIGH, consensusOf, dirtyIn, type Post } from './ConsensusLayer';

/** 派西每帶一根還沒確定的拇指扣幾 nats。 */
export const PENDING_PENALTY = 1;

type Allowed = (team: readonly string[]) => boolean;
type Kind = 'loyal' | 'percival' | 'merlin' | 'red';

/** 診斷計數（自我對打拆解、誤避率用；不影響決策）。`avoidLog`：換隊時被拿掉、像能力者（a ≥ 0.5）的人，量測腳本在局末對真實陣營。 */
export const consensusStats = {
  seen: { loyal: 0, percival: 0, merlin: 0, red: 0 },
  swap: { loyal: 0, percival: 0, merlin: 0, red: 0 },
  merlinOutside: 0,
  avoidLog: [] as { seat: string; a: number; kind: Kind }[],
};

export function consensusMode(t: Readonly<Partial<AgentTuning>>): number {
  return Math.max(0, Math.floor(t.consensusLayerRB ?? 0));
}

const logClean = (post: Post, team: readonly string[], need: number): number => Math.log(Math.max(1 - dirtyIn(post, team, need), 1e-6));

function kindOf(mode: number, obs: PlayerObservation): Kind | null {
  if (camp(obs) === 'evil') return (mode & 8) !== 0 && obs.myRole !== 'oberon' ? 'red' : null;
  if (obs.myRole === 'loyal') return (mode & 1) !== 0 ? 'loyal' : null;
  if (obs.myRole === 'percival') return (mode & 2) !== 0 ? 'percival' : null;
  if (obs.myRole === 'merlin') return (mode & 4) !== 0 ? 'merlin' : null;
  return null;
}

/** 照派守門：引擎原本不是完全照派，候選裡就不放完全照派的隊。 */
function copyOk(obs: PlayerObservation, engineTeam: readonly string[]): Allowed {
  const prev = prevProposal93(obs);
  if (!prev || isExactCopy93(engineTeam, obs.myPlayerId, prev)) return () => true;
  return (team) => !isExactCopy93(team, obs.myPlayerId, prev);
}

function pickBest(obs: PlayerObservation, scored: readonly { team: string[]; s: number }[], tag: string): { team: string[]; s: number } | null {
  let best: { team: string[]; s: number } | null = null;
  let bh = 2;
  for (const c of scored) {
    const h = hash01(`${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${key(c.team)}|${tag}`);
    if (!best || c.s > best.s + 1e-12 || (Math.abs(c.s - best.s) <= 1e-12 && h < bh)) { best = c; bh = h; }
  }
  return best;
}

/** 共識層的派隊：見檔頭。不適用、沒有更好的隊時回傳原本的動作（同一個物件）。 */
export function consensusTeamRB(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const mode = consensusMode(tuning);
  if (mode === 0 || action.type !== 'team_select') return action;
  if (obs.publicLoyalView === true || obs.redLoyalView === true) return action;
  if ((obs.failCount ?? 0) >= 4 || obs.allPlayerIds.length !== 10) return action;
  const kind = kindOf(mode, obs);
  if (!kind) return action;
  const size = action.teamIds.length;
  if (!action.teamIds.includes(obs.myPlayerId)) return action;
  const round = obs.currentRound ?? 1;
  const need = failsRequired(obs, round);
  const opts = bayesOptionsOf(tuning);
  const mu = tuning.consensusMarginRB;
  const k0 = key(action.teamIds);
  const copy = copyOk(obs, action.teamIds);
  const all = teamsWithMe97(obs, size);
  consensusStats.seen[kind]++;

  let chosen: string[] | null = null;
  let ability: ReadonlyMap<string, { a: number }> | null = null;
  if (kind === 'loyal' || kind === 'percival') {
    const thumbs = kind === 'percival' ? (obs.knownWizards ?? []) : [];
    const c = consensusOf(obs, opts, tuning, thumbs);
    if (!c) return action;
    ability = c.terms.ability;
    const pending = new Set([...c.terms.sources.values()].filter((s) => s.state === 'pending').map((s) => s.id));
    const iron = ironOk97(tuning, obs);
    const score = (t: readonly string[]): number => logClean(c.post, t, need) - PENDING_PENALTY * t.filter((id) => pending.has(id)).length;
    const engine = score(action.teamIds);
    const best = pickBest(obs, all.filter((t) => key(t) !== k0 && allowed(t) && iron(t) && copy(t)).map((t) => ({ team: t, s: score(t) })), 'cl');
    if (best && best.s > engine + mu) chosen = best.team;
  } else if (kind === 'merlin') {
    const cl = consensusOf(publicView93(obs), opts, tuning, []);
    if (!cl) return action;
    ability = cl.terms.ability;
    const ownW = bayesWorlds(obs, opts);
    if (ownW.worlds.length === 0) return action;
    const own: Post = { worlds: ownW.worlds, wts: ownW.wts, bitOf: ownW.bitOf };
    const sL = new Map(all.map((t) => [key(t), logClean(cl.post, t, need)] as const));
    const bestL = Math.max(...sL.values());
    const slack = tuning.consensusMerlinSlackRB;
    const iron = ironOk97(tuning, obs);
    const inRange = (t: readonly string[]): boolean => (sL.get(key(t)) ?? -Infinity) >= bestL - slack;
    const feasible = all.filter((t) => inRange(t) && (key(t) === k0 || (allowed(t) && iron(t) && copy(t))));
    const ownScore = (t: readonly string[]): number => logClean(own, t, need) + 1e-3 * (sL.get(key(t)) ?? 0);
    const best = pickBest(obs, feasible.map((t) => ({ team: t, s: ownScore(t) })), 'clm');
    // 範圍裡沒有乾淨的隊（看得見的紅擋掉了）→ 不動
    if (best && 1 - dirtyIn(own, best.team, need) > 0.05 && key(best.team) !== k0) {
      const outside = !inRange(action.teamIds);
      if (outside) consensusStats.merlinOutside++;
      if (outside || best.s > ownScore(action.teamIds) + mu) chosen = best.team;
    }
  } else {
    // 紅方：引擎原本選擇不出手 → 不動
    if (knownReds(obs, action.teamIds) < need) return action;
    const cl = consensusOf(publicView93(obs), opts, tuning, []);
    if (!cl) return action;
    const carry = (t: readonly string[]): boolean => knownReds(obs, t) >= need;
    const engine = logClean(cl.post, action.teamIds, need);
    const best = pickBest(obs, all.filter((t) => key(t) !== k0 && carry(t) && redAllowed93(obs, t) && copy(t)).map((t) => ({ team: t, s: logClean(cl.post, t, need) })), 'clr');
    if (best && best.s > engine + mu) chosen = best.team;
  }
  if (!chosen) return action;
  consensusStats.swap[kind]++;
  if (ability && kind !== 'red') {
    for (const id of action.teamIds) {
      if (chosen.includes(id) || id === obs.myPlayerId) continue;
      const a = ability.get(id)?.a ?? 0;
      if (a >= ABILITY_HIGH && consensusStats.avoidLog.length < 100000) consensusStats.avoidLog.push({ seat: id, a, kind });
    }
  }
  return { type: 'team_select', teamIds: chosen };
}
