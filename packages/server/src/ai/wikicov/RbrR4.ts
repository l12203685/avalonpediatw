/**
 * 缺口 2：紅藍紅進第 4 局，不照派第 2 局開藍的隊（`wcRbrR4WC`）。
 *
 * 百科來源 W207-4〈聽牌與決勝局〉一、紅方聽牌・派票：
 * > 紅藍紅（第 1 局失敗、第 2 局成功、第 3 局失敗）進入第 4 局時，不要直接沿用第 2 局開藍的隊：若第 2 局原本全好，第 3 局通常會照派
 * > 直接開藍而不會變成紅藍紅；走到紅藍紅的條件下，第 2 局的隊多半藏著紅。
 *
 * 忠臣、派西當隊長（梅林照他看得到的紅，不在這裡）；第 4 局、任務順序正好是 失敗／成功／失敗；隊長挑的隊包含整支第 2 局的隊 →
 * 把第 2 局隊上自己後驗最可疑的 k 個人換成隊外最乾淨的人（k = 開關的值），換完的隊要過 `allowed`（好人的閘門、自己的票）。
 * 換不出來就照原本的隊。只讀公開紀錄與自己的後驗。
 */
import type { AgentTuning } from '../AgentTuning';
import { bayesOptionsOf, bayesRedShare } from '../belief/BayesBelief';
import type { PlayerObservation } from '../types';

export function rbrR4TeamWC(
  tuning: Readonly<AgentTuning>,
  obs: PlayerObservation,
  team: readonly string[],
  allowed: (team: readonly string[]) => boolean,
): string[] | null {
  const k = tuning.wcRbrR4WC ?? 0;
  if (k <= 0 || obs.gamePhase !== 'team_select' || (obs.seatTeam ?? obs.myTeam) !== 'good') return null;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return null;
  if ((obs.currentRound ?? 1) !== 4) return null;
  const q = obs.questResults;
  if (q.length !== 3 || q[0] !== 'fail' || q[1] !== 'success' || q[2] !== 'fail') return null;
  const r2 = obs.questHistory.find((h) => h.round === 2);
  if (!r2 || !r2.team.every((id) => team.includes(id))) return null;
  const share = bayesRedShare(obs, bayesOptionsOf(tuning));
  const red = (id: string): number => share.get(id) ?? 0.5;
  // 同分不照座位序（站長 11/10）：照座位與局面雜湊
  const tie = (id: string): number => {
    let h = 0x811c9dc5;
    for (const ch of `${id}|${obs.myPlayerId}|${obs.failCount ?? 0}|wcrbr`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    return h;
  };
  const me = obs.myPlayerId;
  const drop = r2.team.filter((id) => id !== me).sort((a, b) => red(b) - red(a) || tie(a) - tie(b));
  const pool = obs.allPlayerIds.filter((id) => !team.includes(id)).sort((a, b) => red(a) - red(b) || tie(a) - tie(b));
  for (let n = 1; n <= Math.min(k, drop.length); n++) {
    const out = drop.slice(0, n);
    const kept = team.filter((id) => !out.includes(id));
    // 由乾淨到可疑試補進來的組合（n ≤ 2，最多 C(池, 2) 種）
    const fills: string[][] = n === 1 ? pool.map((x) => [x]) : pool.flatMap((x, i) => pool.slice(i + 1).map((y) => [x, y]));
    fills.sort((a, b) => a.reduce((s, x) => s + red(x), 0) - b.reduce((s, x) => s + red(x), 0));
    for (const f of fills) {
      const t = [...kept, ...f];
      if (allowed(t)) return t;
    }
  }
  return null;
}
