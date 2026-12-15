/**
 * 紅方兩勝的第 4 局（`r4MatchPoint` 位元 2）好人的票，照百科〈聽牌與決勝局〉（wiki-207）一、紅方聽牌・藍方・投票重新校準（#600 第 1、8 點）。
 *
 * 百科原文（wiki-207 一、投票）：
 * - 「內黑防守」：隊上有嫌疑、或「在兩紅前提下尾派為鐵好 => 內黑防守」。
 * - 「外白洗尾」：尾家被認為是紅。
 * - 【邏輯】第 4 局五人隊只要 1 顆外白。派票：1:2 的第 4 局可以容許一人不確定，不讓兩個紅方同車。
 *
 * 位元 2 原本的在隊上那一格只在 P(隊上 ≥ 2 紅) ≥ 0.7（關鍵局內黑門檻）才內黑，自對局裡投過去的第 4 局 1:2 隊有 26% 帶兩個以上的紅
 * （只開位元 1 時 8%）。這裡在隊上先看尾家（誰當第 5 次強制提議的隊長）再決定：
 * 1. 隊上有嫌疑：P(隊上 ≥ 2 紅) ≥ `MP207.innerBlack` → 內黑；只有尾家很可能是紅（≥ 0.5）、而且這隊不比尾家會派的隊危險時不內黑
 *    （否決只會把局面推給一個會派兩紅的尾家）。
 * 2. 尾家可信：尾家（自己，或紅的機率 ≤ `MP207.tailTrust` 的人）會派的隊，P(隊上不到兩個紅) 比這隊高 `MP207.tailMargin` 以上 → 內黑防守
 *    （否決的代價只是多一次提議，尾家一定派得出比這隊乾淨的隊）。
 * 3. 其他 → 贊成（一個紅方讓不了任務失敗）。
 * 不在隊上：P(隊上不到兩個紅) ≥ `MP207.outerWhite` 就外白（五人隊只要一顆外白；原本用關鍵局 0.9 的門檻）。
 */
import type { PlayerObservation } from './types';
import { bayesRedShare, bayesTeamRedsBelow, type BayesOptions } from './belief/BayesBelief';
import { tailLeaderOf } from './GoodVoteAlt';
import { forecastTeam84 } from './Round84';

/** 校準的值（第三輪自對局；見 PR 說明的對照表）。 */
export const MP207 = { innerBlack: 0.4, tailTrust: 0.2, tailMargin: 0.1, outerWhite: 0.8 } as const;

export interface MpOnTeamVote {
  vote: boolean;
  /** 'suspect' = 隊上有嫌疑內黑；'tail' = 尾家可信內黑防守；'tailRed' = 尾家很可能是紅，不內黑；'clear' = 看不出兩個紅同車。 */
  why: 'suspect' | 'tail' | 'tailRed' | 'clear';
}

/** 尾家（第 5 次強制提議的隊長）、他是紅的機率（自己 = 0）、他會派的隊 P(隊上不到兩個紅)（觀察者的後驗）。強制局 null。 */
export function mpTailRead207(obs: PlayerObservation, k: number, opts: Readonly<BayesOptions>): { tail: string; tailRed: number; tailSafe: number } | null {
  const tail = tailLeaderOf(obs);
  if (tail === null) return null;
  const me = obs.myPlayerId;
  const share = bayesRedShare(obs, opts);
  // 尾家會派的隊：自己當尾家就是自己眼裡最乾淨的 k 個人（含自己）；別人就照他公開的視角（`forecastTeam84`）。
  const tailTeam = tail === me
    ? [me, ...obs.allPlayerIds.filter((id) => id !== me).sort((a, b) => (share.get(a) ?? 0.5) - (share.get(b) ?? 0.5) || a.localeCompare(b, undefined, { numeric: true })).slice(0, k - 1)]
    : forecastTeam84(obs, tail, k, opts);
  return { tail, tailRed: tail === me ? 0 : (share.get(tail) ?? 0.5), tailSafe: bayesTeamRedsBelow(obs, tailTeam, 2, opts) ?? 0 };
}

/**
 * 在隊上（不是隊長、不是強制局）的票。`pTwo` = P(隊上 ≥ 2 紅)（呼叫端已經讀好的量）。強制局（沒有尾家）null。
 */
export function mpOnTeamVote207(obs: PlayerObservation, team: readonly string[], pTwo: number, opts: Readonly<BayesOptions>): MpOnTeamVote | null {
  const t = mpTailRead207(obs, team.length, opts);
  if (t === null) return null;
  const safe = 1 - pTwo;
  if (pTwo >= MP207.innerBlack) {
    if (t.tailRed >= 0.5 && safe >= t.tailSafe) return { vote: true, why: 'tailRed' };
    return { vote: false, why: 'suspect' };
  }
  if (t.tailRed <= MP207.tailTrust && t.tailSafe >= safe + MP207.tailMargin) return { vote: false, why: 'tail' };
  return { vote: true, why: 'clear' };
}
