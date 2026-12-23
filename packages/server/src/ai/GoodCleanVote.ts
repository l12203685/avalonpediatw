/**
 * 好人看貝氏後驗投票（優化迴圈第 3 回合・藍方，2026-10-28；`AgentTuning.goodCleanVote`）。
 *
 * 任務階段診斷（scripts/missionDiagnosis.ts）：第 3 局起出任務的隊有三成是紅隊長派的、隊上必有紅，機器人好人
 * 幾乎都放行（第 3 局走到第 5 次強制提議的比例：真人 40%、機器人 2%）。這條規則：第 3 局起、非強制提議，
 * 忠臣與派西估「這隊沒有紅」的機率（L1* 世界 × 真人動作概似的後驗，`bayesTeamClean`）低於門檻就投黑。
 * 梅林看得到紅，不用這條；只會把贊成改成反對，不會反過來。
 */
import type { AgentTuning } from './AgentTuning';
import { redTailVoteTau } from './RedRound29';
import type { PlayerObservation } from './types';
import { bayesOptionsOf, bayesRedShare, bayesTeamClean, bayesTeamRedsBelow } from './belief/BayesBelief';
import { goodVoteAltKeeps } from './GoodVoteAlt';
import { onTeamSuspectKeeps } from './BlueRound32';
import { matchPointSafe, r4MatchPointNow } from './R4MatchPoint';
import { LOYAL_FLOW_ACT_DEDUPE, loyalFlowViewApplies } from './belief/loyalFlowView';
import { r1SplitBar85 } from './Round85';

/** R4 at 7+ players: a mission needs two fail cards (round 24 `goodR4TwoFail`). */
function twoFailRound(obs: PlayerObservation): boolean {
  return (obs.currentRound ?? 1) === 4 && (obs.playerCount ?? obs.allPlayerIds.length) >= 7;
}

/**
 * The "safe enough" probability a good vote rule compares with its threshold: P(no red on the team), or — round 24
 * `goodR4TwoFail` at or above `mode`, on R4 at 7+ players — P(fewer than two reds), since one red cannot fail that mission.
 */
function teamSafe(tuning: Readonly<AgentTuning>, obs: PlayerObservation, team: readonly string[], mode: number): number | null {
  const opts = bayesOptionsOf(tuning);
  if (teamSafeMinReds(tuning, obs, mode) === 2) return bayesTeamRedsBelow(obs, team, 2, opts);
  return bayesTeamClean(obs, team, opts);
}

/**
 * `teamSafe` 讀的是「隊上沒有紅」（1）還是「隊上不到兩個紅」（2）。`mode` 1 = 關鍵局票（`goodKeyVoteReject`），2 = 乾淨票
 * （`goodCleanVoteReject`）。白話（explain.ts）引用推動這一票的那件事時用同一個量。
 */
export function teamSafeMinReds(tuning: Readonly<AgentTuning>, obs: PlayerObservation, mode: number): 1 | 2 {
  // `r4MatchPoint` bit 2 (R4MatchPoint.ts; wiki-207 一、派票【邏輯】): at 1:2 on R4 one red cannot fail the mission — both modes read P(fewer than two reds).
  if (r4MatchPointNow(tuning, obs, 2)) return 2;
  const m = tuning.goodR4TwoFail ?? 0;
  // 3 = mode 1 on half the votes (第 1C 節; hashed per seat, round, attempt and team).
  const on = m === 3 ? mode === 1 && r4TwoFailHalfNow(obs) : m >= mode;
  return on && twoFailRound(obs) ? 2 : 1;
}

function r4TwoFailHalfNow(obs: PlayerObservation): boolean {
  let h = 0x811c9dc5;
  const key = `${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${(obs.proposedTeam ?? []).join(',')}|r4TwoFailHalf`;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h % 2 === 0;
}

/**
 * `goodCleanVote` 這一票用的門檻：忠臣這一票讀了「每個動作只算一次」的忠臣視角（`loyalFlowView` 位元 32）而且 `goodCleanVoteOnce` 開著 → 用它
 * （同一個尺度上校準過的門檻）；其他照 `goodCleanVote`。關著（`goodCleanVote` = 0）照舊關著。
 * 只有投票階段才換門檻：`loyalFlowViewApplies` 照當下的階段看位元（派隊是另一個位元），在派隊階段呼叫不該拿到投票的門檻（#623）。
 */
export function goodCleanVoteTau(tuning: Readonly<AgentTuning>, obs: PlayerObservation): number {
  const tau = tuning.goodCleanVote ?? 0;
  const once = tuning.goodCleanVoteOnce ?? 0;
  if (!(tau > 0) || !(once > 0)) return tau;
  const cfg = bayesOptionsOf(tuning).loyalFlow;
  return obs.gamePhase === 'team_vote' && cfg && (cfg.phases & LOYAL_FLOW_ACT_DEDUPE) !== 0 && loyalFlowViewApplies(cfg, obs) ? once : tau;
}

/** true = 這一票改投黑。 */
export function goodCleanVoteReject(tuning: Readonly<AgentTuning>, obs: PlayerObservation): boolean {
  const tau = goodCleanVoteTau(tuning, obs);
  if (tau <= 0 || obs.gamePhase !== 'team_vote' || obs.myTeam !== 'good') return false;
  const loyal = obs.myRole === 'loyal' && !tuning.goodCleanVotePercivalOnly;
  const percival = obs.myRole === 'percival' && !tuning.goodCleanVoteLoyalOnly;
  if (!loyal && !percival) return false;
  if ((obs.currentRound ?? 1) < 3) return false;
  if ((obs.failCount ?? 0) + 1 > (tuning.goodCleanVoteMaxAttempt ?? 4)) return false;
  const team = obs.proposedTeam ?? [];
  if (team.length === 0) return false;
  const p = teamSafe(tuning, obs, team, 2);
  // 第 26 回合 `goodVoteAlt`：否決換來的隊（下一任隊長派的）不比這隊乾淨 → 不投黑。
  // 第 32 回合 `goodOnTeamSuspect`：在隊上的內黑要指得出是誰。
  // `r1Split85Scope` 位元 8：隊長拆開第 1 局的隊時，拿原本那一隊當尺（不在範圍內是 Infinity，照絕對門檻）。
  return p !== null && p < tau && p < r1SplitBar85(tuning, obs, team, tau) && !goodVoteAltKeeps(tuning, obs, p) && !onTeamSuspectKeeps(tuning, obs);
}

/**
 * 好人不在隊上的票：預設一般票，外白只為「洗尾／第六好」（強桌差距 B3，2026-10-30；`AgentTuning.goodTailVote` = 門檻 τ）。
 *
 * `docs/ai/strong_table_gap.md`：機器人忠臣／派西第 3 局起不在隊上，乾淨的隊外白 64–80%、有紅的隊 26–32%；忠臣勝率前 1/4
 * 的玩家 33%／11%。百科〈外白〉「請賦予你的每個外白意義」「洗掉尾派的動機：認為尾派是壞人」「場外的第六好往往才是決定能不能
 * 三藍的關鍵」，〈為什麼不該亂開場外白球〉「一場的外白一般 3 次以下」。
 * 規則（第 3 局起、非強制、忠臣或派西、不在隊上）：這隊乾淨的機率 p ≥ τ 而且（本局強制局的隊長紅的機率 ≥ 0.4＝洗尾，
 * 或藍方已兩藍＝這隊過了就三藍）→ 白；否則 → 黑。回傳要投的票；不適用時 null。
 */
export function goodTailVote(tuning: Readonly<AgentTuning>, obs: PlayerObservation): boolean | null {
  // 第 15 回合（第 1B 節拆角色）：派西可以不用這條（`goodTailVoteLoyalOnly`），或用自己的門檻（`goodTailVotePercival`）。
  const percival = obs.myRole === 'percival';
  if (percival && tuning.goodTailVoteLoyalOnly) return null;
  // 第 29 回合 `redTailVote`：紅方照忠臣投票時用自己的外白門檻。
  const tau = redTailVoteTau(tuning, obs)
    ?? (percival && (tuning.goodTailVotePercival ?? 0) > 0 && (tuning.goodTailVote ?? 0) > 0 ? tuning.goodTailVotePercival : tuning.goodTailVote ?? 0);
  if (tau <= 0 || obs.gamePhase !== 'team_vote' || obs.myTeam !== 'good') return null;
  if (obs.myRole !== 'loyal' && !percival) return null;
  if ((obs.currentRound ?? 1) < 3 || (obs.failCount ?? 0) >= 4) return null;
  const team = obs.proposedTeam ?? [];
  if (team.length === 0 || team.includes(obs.myPlayerId)) return null;
  const opts = bayesOptionsOf(tuning);
  // `matchPointSafe`: at R4 1:2 (`r4MatchPoint` bit 2) one outer white on a five-person team that holds at most one uncertain seat is enough
  // (wiki-207 一、投票【邏輯】); everywhere else P(clean) as before (not `teamSafe`, so `goodR4TwoFail` keeps its own scope).
  const p = matchPointSafe(tuning, obs, team, opts);
  if (p === null) return null;
  if (goodTailCleanR3Now(tuning, obs, team, p)) return true;
  if (p < tau) return false;
  if (obs.questResults.filter((r) => r === 'success').length >= 2) return true;
  const ids = obs.allPlayerIds;
  const lead = ids.indexOf(obs.currentLeader ?? '');
  if (lead < 0) return null;
  const tail = ids[(lead + (4 - (obs.failCount ?? 0))) % ids.length];
  if (tail === obs.myPlayerId) return false;
  const tailRed = bayesRedShare(obs, opts).get(tail) ?? 0;
  return tailRed >= 0.4;
}

/**
 * `goodTailCleanR3`（第 24 回合・忠臣／派西；第 1D 節真人資料探勘第 5 名）：第 3 局、任務順序紅藍、非強制、不在隊上、隊上沒有出過失敗任務的人，
 * 這隊乾淨的機率不低於門檻 → 外白（`goodTailVote` 的例外；呼叫端仍然過好人投票關卡）。
 */
export function goodTailCleanR3Now(tuning: Readonly<AgentTuning>, obs: PlayerObservation, team: readonly string[], p: number): boolean {
  const tau = tuning.goodTailCleanR3 ?? 0;
  if (tau <= 0 || (obs.currentRound ?? 1) !== 3 || (obs.failCount ?? 0) >= 4) return false;
  const res = obs.questResults ?? [];
  if (res[0] !== 'fail' || res[1] !== 'success') return false;
  const failed = new Set(obs.questHistory.filter((q) => res[q.round - 1] === 'fail').flatMap((q) => q.team));
  if (team.some((id) => failed.has(id))) return false;
  return p >= tau;
}

/**
 * `goodKeyVoteHalf`（第 20 回合・忠臣／派西）：這一票用另一個門檻嗎（50%，照座位、局、提議次數與隊伍雜湊）。
 */
export function goodKeyVoteHalfNow(tuning: Readonly<AgentTuning>, obs: PlayerObservation): boolean {
  if (!((tuning.goodKeyVoteHalf ?? 0) > 0)) return false;
  let h = 0x811c9dc5;
  const key = `${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${(obs.proposedTeam ?? []).join(',')}|${obs.voteHistory.length}|keyHalf`;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h % 2 === 0;
}

/**
 * 關鍵局的好人票（優化迴圈第 13 回合・藍方，2026-10-31；`AgentTuning.goodKeyVote` = 門檻）。
 *
 * 第 12 回合刺客（`assassinVoteModel=2`）在「紅方已兩紅、梅林在隊上、隊上有他看得到的紅」這一格讀票：梅林 0% 贊成、其他藍方
 * 52%（自我對打）。這一票本來就是整場的勝負——隊上一個紅就三紅——所以忠臣與派西在關鍵局用比平常（`goodCleanVote`）高的門檻：
 * 第 3 局起、非強制、紅方已兩紅，估「這隊沒有紅」的機率低於門檻就投黑（在不在隊上都一樣）。只會把贊成改成反對。
 */
export function goodKeyVoteReject(tuning: Readonly<AgentTuning>, obs: PlayerObservation): boolean {
  const tau = goodKeyVoteHalfNow(tuning, obs) ? tuning.goodKeyVoteHalf : tuning.goodKeyVote ?? 0;
  if (tau <= 0 || obs.gamePhase !== 'team_vote' || obs.myTeam !== 'good') return false;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return false;
  if ((obs.currentRound ?? 1) < 3 || (obs.failCount ?? 0) >= 4) return false;
  if ((obs.questResults ?? []).filter((r) => r === 'fail').length < 2) return false;
  const team = obs.proposedTeam ?? [];
  if (team.length === 0) return false;
  const p = teamSafe(tuning, obs, team, 1);
  return p !== null && p < tau && !goodVoteAltKeeps(tuning, obs, p) && !onTeamSuspectKeeps(tuning, obs, true);
}
