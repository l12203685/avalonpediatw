/**
 * 紅藍互相剝削第 3 輪（`docs/ai/rsi/redblue/ibr.md`「第 3 輪」）：從真人十人局學的「情境 → 動作」分布（只有計數；表在 `HumanMimicTables.ts`，
 * 由 `scripts/knights/rsi/humanMimicFit.ts` 用**前一半**的局（照紀錄順序＝時間順序）擬合，後一半做樣本外驗證）。
 *
 * 用途（全部預設關）：
 *   1. 真人模仿開關（`RsiRedBlueR3.ts`）：紅方投票、藍方投票、單獨在任務上的紅方出牌，照比例改成照真人的分布抽；
 *   2. KL 正則化最佳回應（piKL，Jacob et al. 2022）：候選的動作分布和這份表的 KL（`scripts/knights/rsi/ibrMetrics.ts`）；
 *   3. 紅方的公開信念跳動（ReBeL 式，Brown et al. 2020）：一個動作讓「公開視角認為我是紅」的對數概似比 = log P(動作 | 紅, 公開情境) − log P(動作 | 藍, 公開情境)；
 *   4. 梅林的關鍵票機率（Farrell & Gibbons 1989）：其他人各自投贊成的機率。
 *
 * 情境（投票；非強制、不是隊長自己的票）：組別 g（R 紅、L 忠臣、P 派西、M 梅林；公開表另外有 B = 全部藍方）、在不在隊上、第幾局、第幾次提議、
 * 比分（紅方幾敗／藍方幾勝）、k（紅：隊上相認的紅幾個，含自己，0／1／2+；梅林：隊上看得到的紅 0／1+；派西：隊上的拇指 0／1／2；忠臣 0）。
 * 估計：分層退回（細 → 粗），每一層向上一層收縮：p = (贊成 + m·p_上一層) / (n + m)，m = 8。純函數、不抽亂數。
 */
import { HUMAN_MIMIC_TABLES } from './HumanMimicTables';
import { HUMAN_MIMIC_TIERS } from './HumanMimicTiers';
import type { PlayerObservation } from './types';

export type MimicGroup = 'R' | 'L' | 'P' | 'M';
export interface VoteCtx { g: MimicGroup; on: boolean; round: number; attempt: number; fails: number; succ: number; k: number }
export interface CardCtx { round: number; fails: number; succ: number; sus: boolean; lead: boolean }
export interface MimicTables {
  meta: Record<string, unknown>;
  /** 層級鍵 → [贊成數, 票數]。 */
  vote: Record<string, [number, number]>;
  /** 層級鍵 → [出失敗數, 次數]（隊上只有一個紅、兩方都沒聽牌）。 */
  card: Record<string, [number, number]>;
}

export const SHRINK = 8;
const bucket = (x: number, hi: number): number => Math.max(0, Math.min(hi, x));

/** 投票情境的分層鍵（細 → 粗）。 */
export function voteKeys(c: VoteCtx): string[] {
  const on = c.on ? 1 : 0;
  const k = bucket(c.k, c.g === 'M' ? 1 : 2);
  const a = bucket(c.attempt, 4);
  const r = bucket(c.round, 5);
  const f = bucket(c.fails, 2);
  const s = bucket(c.succ, 2);
  return [
    `v0|${c.g}|${on}|${r}|${a}|${f}${s}|${k}`,
    `v1|${c.g}|${on}|${r}|${f}${s}|${k}`,
    `v2|${c.g}|${on}|${r}|${k}`,
    `v3|${c.g}|${on}|${k}`,
    `v4|${c.g}|${on}`,
    `v5|${c.g}`,
  ];
}

/** 公開情境（旁人看不到 k、也分不出藍方的角色）：g = R 或 B。 */
export function publicVoteKeys(g: 'R' | 'B', c: Omit<VoteCtx, 'g' | 'k'>): string[] {
  const on = c.on ? 1 : 0;
  const a = bucket(c.attempt, 4);
  const r = bucket(c.round, 5);
  const f = bucket(c.fails, 2);
  const s = bucket(c.succ, 2);
  return [`q0|${g}|${on}|${r}|${a}|${f}${s}`, `q1|${g}|${on}|${r}|${f}${s}`, `q2|${g}|${on}|${r}`, `q3|${g}|${on}`, `q4|${g}`];
}

export function cardKeys(c: CardCtx): string[] {
  const r = bucket(c.round, 5);
  return [`c0|${r}|${bucket(c.fails, 2)}${bucket(c.succ, 2)}|${c.sus ? 1 : 0}|${c.lead ? 1 : 0}`, `c1|${r}|${c.sus ? 1 : 0}`, `c2|${r}`, 'c3'];
}

/** 分層收縮的機率（粗 → 細）。 */
export function shrunk(table: Record<string, [number, number]>, keys: readonly string[], m = SHRINK): number {
  let p = 0.5;
  for (let i = keys.length - 1; i >= 0; i--) {
    const c = table[keys[i]];
    if (i === keys.length - 1) p = c ? (c[0] + 1) / (c[1] + 2) : 0.5;
    else if (c) p = (c[0] + m * p) / (c[1] + m);
  }
  return Math.min(0.995, Math.max(0.005, p));
}

export function tables(): MimicTables { return HUMAN_MIMIC_TABLES as MimicTables; }
/** 真人前 20%（網站 Elo，前一半）的表（`scripts/knights/rsi/humanTiers.ts`；只有 v2–v5、c1–c3 層）＋「值得學／要避免」的格子。 */
export function topTables(): MimicTables { return HUMAN_MIMIC_TIERS as unknown as MimicTables; }
export function tierCells(): { good: readonly string[]; bad: readonly (readonly [string, number])[] } { return HUMAN_MIMIC_TIERS; }

export function pApprove(c: VoteCtx, t: MimicTables = tables()): number { return shrunk(t.vote, voteKeys(c)); }
export function pApprovePublic(g: 'R' | 'B', c: Omit<VoteCtx, 'g' | 'k'>, t: MimicTables = tables()): number { return shrunk(t.vote, publicVoteKeys(g, c)); }
export function pFail(c: CardCtx, t: MimicTables = tables()): number { return shrunk(t.card, cardKeys(c)); }

// ───────────── 從引擎的觀察算情境 ─────────────

const SEEN_BY_MERLIN = new Set<string>(['assassin', 'morgana', 'oberon', 'minion']);

export function groupOf(obs: Pick<PlayerObservation, 'myTeam' | 'myRole'>): MimicGroup {
  if (obs.myTeam === 'evil') return 'R';
  return obs.myRole === 'merlin' ? 'M' : obs.myRole === 'percival' ? 'P' : 'L';
}

export function scoreOf(obs: Pick<PlayerObservation, 'questResults'>): { fails: number; succ: number } {
  const res = obs.questResults ?? [];
  return { fails: res.filter((r) => r === 'fail').length, succ: res.filter((r) => r === 'success').length };
}

/** 這個座位在這次投票的情境（`team` 預設 = 現在的提議）。 */
export function voteCtxOf(obs: PlayerObservation, team: readonly string[] = obs.proposedTeam ?? [], g: MimicGroup = groupOf(obs)): VoteCtx {
  const me = obs.myPlayerId;
  const on = team.includes(me);
  let k = 0;
  if (g === 'R') k = team.filter((id) => id === me || (obs.knownEvils ?? []).includes(id)).length;
  else if (g === 'M') k = team.filter((id) => (obs.knownEvils ?? []).includes(id)).length;
  else if (g === 'P') k = team.filter((id) => (obs.knownWizards ?? []).includes(id)).length;
  const { fails, succ } = scoreOf(obs);
  return { g, on, round: obs.currentRound ?? 1, attempt: (obs.failCount ?? 0) + 1, fails, succ, k };
}

/** 公開汙點：上過有失敗牌的任務，或被湖宣告成紅。 */
export function publiclySuspected(obs: PlayerObservation, id: string = obs.myPlayerId): boolean {
  if ((obs.questHistory ?? []).some((q) => q.failCount > 0 && q.team.includes(id))) return true;
  return (obs.lakeHistory ?? []).some((l) => l.targetId === id && l.declaredClaim === 'evil');
}

export function cardCtxOf(obs: PlayerObservation): CardCtx {
  const { fails, succ } = scoreOf(obs);
  return { round: obs.currentRound ?? 1, fails, succ, sus: publiclySuspected(obs), lead: obs.currentLeader === obs.myPlayerId };
}

/** 給 Merlin 的關鍵票模型：某個座位（照梅林的視角分成紅／藍）投贊成的機率。 */
export function seatApproveProb(obs: PlayerObservation, seat: string, team: readonly string[]): number {
  const red = (obs.knownEvils ?? []).includes(seat);
  const on = team.includes(seat);
  const { fails, succ } = scoreOf(obs);
  const base = { on, round: obs.currentRound ?? 1, attempt: (obs.failCount ?? 0) + 1, fails, succ };
  if (red) {
    const k = team.filter((id) => (obs.knownEvils ?? []).includes(id)).length;
    return pApprove({ g: 'R', ...base, k });
  }
  return pApprove({ g: 'L', ...base, k: 0 });
}

/** P(其他人的贊成數 = x)（獨立伯努利的卷積）。 */
export function poissonBinomial(ps: readonly number[]): number[] {
  let dist = [1];
  for (const p of ps) {
    const next = new Array(dist.length + 1).fill(0);
    dist.forEach((q, i) => { next[i] += q * (1 - p); next[i + 1] += q * p; });
    dist = next;
  }
  return dist;
}

/**
 * 我這一票改變提議結果的機率：過半才通過（贊成 > n/2），隊長算贊成；其他人照 `seatApproveProb`。
 * 我的票關鍵 ⇔ 其他人的贊成數剛好 = floor(n/2)（我贊成就過、反對就不過）。
 */
export function pivotalProb(obs: PlayerObservation, team: readonly string[] = obs.proposedTeam ?? []): number {
  const n = obs.allPlayerIds.length;
  const need = Math.floor(n / 2) + 1;
  const others = obs.allPlayerIds.filter((id) => id !== obs.myPlayerId);
  const leaderIn = others.includes(obs.currentLeader);
  const ps = others.filter((id) => id !== obs.currentLeader).map((id) => seatApproveProb(obs, id, team));
  const dist = poissonBinomial(ps);
  const at = need - 1 - (leaderIn ? 1 : 0);
  return at >= 0 && at < dist.length ? dist[at] : 0;
}

export { SEEN_BY_MERLIN };
