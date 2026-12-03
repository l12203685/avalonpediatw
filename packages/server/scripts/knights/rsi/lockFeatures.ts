/**
 * 紅藍互相剝削（RSI 第 2 層，`docs/ai/rsi/RED_BLUE.md`）的「動作 × 局面」分類：一局（真人或機器人，同一個 `ReplayGame` 形狀）
 * → 每個座位做過的每一個動作各一個分類字串。同一個函數給兩種用途：
 *
 *   - 鎖定帳（`lockLedger.ts`）：P(角色 | 動作, 局面)。局面可以用真相（隊上真的有沒有紅、公開讀法對不對），因為是事後統計；
 *   - 讀鎖的刺客（`lockAssassin.ts`）：只能用刺客看得到的東西 = 公開紀錄 ＋ 刺客認得的隊友（刺客、莫甘娜、莫德雷德；看不到奧伯倫）。
 *     `view: 'red'` 時隊上「髒不髒」改用刺客的視角：有梅林看得到的紅（刺客、莫甘娜）＝ v、只有莫德雷德 ＝ m、都沒有 ＝ c。
 *
 * 只用座位與角色，沒有名字。純函數、不抽亂數。
 */
import type { Role } from '@avalon/shared';
import type { ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';

export type View = 'truth' | 'red';

export interface SeatEvent { seat: number; cls: string }

const RED: ReadonlySet<string> = new Set(['assassin', 'morgana', 'mordred', 'oberon', 'minion']);
/** 刺客認得的紅（不含奧伯倫）。 */
const RED_KNOWN: ReadonlySet<string> = new Set(['assassin', 'morgana', 'mordred', 'minion']);
/** 梅林看得到的紅。 */
const MERLIN_SEES: ReadonlySet<string> = new Set(['assassin', 'morgana', 'oberon', 'minion']);

export const isRed = (r: Role | string): boolean => RED.has(r);

/** 角色分組：梅林／派西／忠臣／紅。 */
export function roleGroup(r: Role | string): 'merlin' | 'percival' | 'loyal' | 'red' {
  if (r === 'merlin' || r === 'percival') return r;
  return RED.has(r) ? 'red' : 'loyal';
}

/** 第 r 局開始之前的成功／失敗數。 */
function scoreBefore(g: ReplayGame, round: number): { s: number; f: number } {
  let s = 0; let f = 0;
  for (const q of g.quests) if (q.round < round) { if (q.failed) f++; else s++; }
  return { s, f };
}

const roundTag = (r: number): string => (r <= 1 ? 'R1' : r === 2 ? 'R2' : 'R3+');
const mpTag = (sc: { s: number; f: number }): string => (sc.f >= 2 && sc.s >= 2 ? 'mpBoth' : sc.f >= 2 ? 'mpRed' : sc.s >= 2 ? 'mpBlue' : 'mp0');

/** 隊的「髒不髒」：truth = 隊上有沒有紅（含奧伯倫）；red = 刺客的視角（v 有梅林看得到的紅、m 只有莫德雷德、c 都沒有）。 */
function dirt(g: ReplayGame, team: readonly number[], view: View): string {
  const roles = team.map((s) => g.seatRoles[s - 1] as string);
  if (view === 'truth') return roles.some((r) => RED.has(r)) ? 'red' : 'clean';
  if (roles.some((r) => RED_KNOWN.has(r) && MERLIN_SEES.has(r))) return 'v';
  if (roles.some((r) => r === 'mordred')) return 'm';
  return 'c';
}

/**
 * 一局 → 每個座位的動作分類。
 * 票（非強制、不是隊長自己）：`V|局|聽牌|在隊上 in／隊外 out|贊成 a／反對 r|髒不髒`（truth 另加 `|CK對 ok／錯 wrong`：
 *   公開讀法 = 這隊過了（多數贊成）就是「大家覺得乾淨」；對 = 過了而且真的乾淨、或沒過而且真的有紅）。
 *   在隊上反對 = 內黑；隊外贊成 = 外白。
 * 派隊（隊長）：`P|局|聽牌|髒不髒`；第 2 局、第 1 局成功之後：`P2after1ok|3+1`（含整個第 1 局的隊）或 `|not3+1`；
 *   上一局 1 張失敗的隊留下 |T|−1 人（鐵咬）：`Pbite|keep`／`|no`（只算上一局剛好 1 張失敗的時候）。
 * 湖（持湖者）：`L|目標出過失敗任務 failed／沒有 clean|目標髒不髒|宣告 good／evil`。
 */
export function seatEvents(g: ReplayGame, view: View): SeatEvent[] {
  const out: SeatEvent[] = [];
  const firstQuest = g.quests.find((q) => q.round === 1);
  for (let k = 0; k < g.proposals.length; k++) {
    const p = g.proposals[k];
    const sc = scoreBefore(g, p.round);
    const R = roundTag(p.round);
    const mp = mpTag(sc);
    const d = dirt(g, p.teamSeats, view);
    const team = new Set(p.teamSeats);
    // 派隊
    out.push({ seat: p.leaderSeat, cls: `P|${R}|${mp}|${d}` });
    if (p.round === 2 && firstQuest && !firstQuest.failed && !p.forced) {
      const reuse = firstQuest.teamSeats.every((s) => team.has(s));
      out.push({ seat: p.leaderSeat, cls: `P2after1ok|${reuse ? '3+1' : 'not3+1'}|${d}` });
    }
    const prevQ = g.quests.find((q) => q.round === p.round - 1);
    if (prevQ && prevQ.failCount === 1 && !p.forced) {
      const kept = prevQ.teamSeats.filter((s) => team.has(s)).length;
      out.push({ seat: p.leaderSeat, cls: `Pbite|${kept === prevQ.teamSeats.length - 1 ? 'keep' : 'no'}` });
    }
    // 票
    if (p.forced || !p.votesReliable) continue;
    const passed = p.votes.filter(Boolean).length * 2 > g.playerCount;
    const ck = view === 'truth' ? (passed === (d === 'clean') ? '|ok' : '|wrong') : '';
    for (let s = 1; s <= g.playerCount; s++) {
      if (s === p.leaderSeat) continue;
      const on = team.has(s) ? 'in' : 'out';
      const a = p.votes[s - 1] ? 'a' : 'r';
      out.push({ seat: s, cls: `V|${R}|${mp}|${on}|${a}|${d}${ck}` });
    }
  }
  for (const l of g.lakes) {
    if (!l.holderSeat || !l.targetSeat) continue;
    const failedBefore = g.quests.some((q) => q.round <= l.round && q.failed && q.teamSeats.includes(l.targetSeat));
    const tr = g.seatRoles[l.targetSeat - 1] as string;
    const td = view === 'truth' ? (RED.has(tr) ? 'red' : 'clean') : (RED_KNOWN.has(tr) ? (MERLIN_SEES.has(tr) ? 'v' : 'm') : 'c');
    out.push({ seat: l.holderSeat, cls: `L|${failedBefore ? 'failed' : 'clean'}|${td}|${l.claim ?? 'none'}` });
  }
  return out;
}

/** 刺客的候選：不是刺客認得的紅（含奧伯倫，因為刺客看不到他）。 */
export function assassinCandidates(g: ReplayGame): number[] {
  const out: number[] = [];
  for (let s = 1; s <= g.playerCount; s++) if (!RED_KNOWN.has(g.seatRoles[s - 1] as string)) out.push(s);
  return out;
}

/** 這一局有沒有走到刺殺（三藍）。 */
export const reachedAssassination = (g: ReplayGame): boolean => g.quests.filter((q) => !q.failed).length >= 3;
