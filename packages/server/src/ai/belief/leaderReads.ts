/**
 * 把每一次派隊當成回應來讀（`AgentTuning.leaderReads`，#678；`docs/ai/LOYAL_VIEW.md` §19）：他留誰、換誰、哪個角色會這樣派。
 *
 * 每一項都是 `LoyalFlowItem`，動作（`act`）和 `loyalFlowView`、原本後驗的同一次提議同一個名字，所以同一次提議不管被幾條讀法讀到都只算一次
 * （`loyalFlowLogs` 的 dedupe：形狀加起來，份量縮到最強的那一種讀法）。沒有亂數、不看座位順序：座位改名，數字跟著改名。
 *
 * 共通規則：
 *   - 只用他派的那一刻看得到的東西（同一局更早的提議、之前幾局的任務與湖）；不帶被結果點名的人是照著結果走，不讀成修正（`lateClasses`）。
 *   - 觀察者自己的提議不當「被修正的隊」：我知道自己是藍，不把別人不照我的隊讀成敵意。我也不放進任何「裡面有紅」的名單。
 *   - 那一局出過任務之後，讀法減半（任務結果 > 派票，`LOYAL_FLOW_DONE_ROUND_DECAY`）。
 * 強度由真人牌譜校準（2,273 局，分兩半都同號才放）；百科有講、牌譜看不出來的寫在 `docs/ai/LOYAL_VIEW.md` §19。
 */
import { missionFailed, failCards } from '../missionFacts';
import { BETA_TEAM_50, type ProposalRead50 } from '../Round50';
import type { PlayerObservation, VoteRecord } from '../types';
import { lateClasses, loyalTableWeight, LOYAL_FLOW_DONE_ROUND_DECAY, LOYAL_FLOW_TABLE_PRIOR, type LoyalFlowItem, type LoyalFlowStrengths, type LoyalFlowTerm } from './loyalFlowView';
import { relayGroups } from './relayGroups';

/** 修正與延伸：修正 = 他是好人的話「被換掉的人（和上一位隊長）至少一個紅」，多半是被換掉的隊員；延伸 = 認同留下來的人，不一定認同那位隊長。 */
export const LEADER_READS_CORRECT = 1;
/** 只有超出他本來就會派的範圍才算訊號：多帶進來的人他信、少帶的人他懷疑。 */
export const LEADER_READS_SURPRISE = 2;
/** 好幾位隊長各自帶到同一群人 → 這群人紅的少（`relayGroups.ts`）。 */
export const LEADER_READS_RELAY = 4;
/** 照角色：奧伯倫不認識隊友；相認的紅只有三個，兩支不重疊的隊不可能都在帶隊友。 */
export const LEADER_READS_ROLES = 8;
/** 大家照派時，只拿掉核心一個人 → 那個人偏紅（梅林的小幅修正）。 */
export const LEADER_READS_SMALL_FIX = 16;
/** 強制局也讀內容，並和他自己之前的票對照；獨自帶上來的人和他同命。 */
export const LEADER_READS_FORCED = 32;
/** 外灑的隊長照牌譜重新校準；整組沿用成功的隊是忠臣也會做的事，不加疑。 */
export const LEADER_READS_CALIBRATE = 64;

/** 隊長是紅的話，他是奧伯倫的機率（十人局四紅裡一個）：需要「認識隊友」才成立的讀法乘 1 − 這個數。 */
const OBERON_SHARE = 1 / 4;
/**
 * 需要認識隊友的讀法：疊、帶對面空下的隊友。連坐（`copy`）和「不認的那位偏藍」（`recipVictim`）不打折：站長 Spot 2 的排序
 * （3、4、9 最壞，6、8、0 高過 1、7）靠這兩條，打折之後 9 掉到 2 後面、1 高過 6、8、0。
 */
const KNOWING_TERMS: ReadonlySet<LoyalFlowTerm> = new Set<LoyalFlowTerm>(['stack', 'contra', 'contraPick']);

const tagOf = (v: VoteRecord): string => `${v.round}-${v.attempt}`;
const popc = (x: number): number => { let c = 0; for (let y = x; y; y &= y - 1) c++; return c; };

/**
 * 他本來就會派的範圍 = 公開忠臣視角派這一隊的機率到最大值的一半以上。這一隊不在範圍裡時，和範圍裡最接近的隊差在誰
 * （一樣接近的幾隊平均，不看座位順序）：`put` = 多帶進來的、`left` = 少帶的，各自加起來 1。這一隊就在範圍裡 = null（沒有多說什麼）。
 */
export function surpriseOf(r: ProposalRead50, seats: readonly string[]): { put: Map<string, number>; left: Map<string, number> } | null {
  const inside = (logp: number): boolean => BETA_TEAM_50 * (Math.max(...r.logp) - logp) <= Math.LN2;
  if (inside(r.actual)) return null;
  let best = -1;
  let near: number[] = [];
  r.masks.forEach((m, k) => {
    if (!inside(r.logp[k])) return;
    const o = popc(m & r.actualMask);
    if (o > best) { best = o; near = [m]; } else if (o === best) near.push(m);
  });
  const put = new Map<string, number>();
  const left = new Map<string, number>();
  for (const t of near) {
    const more = r.actualMask & ~t;
    const less = t & ~r.actualMask;
    for (const id of seats) {
      const b = r.bitOf(id);
      if (more & b) put.set(id, (put.get(id) ?? 0) + 1 / popc(more) / near.length);
      if (less & b) left.set(id, (left.get(id) ?? 0) + 1 / popc(less) / near.length);
    }
  }
  return { put, left };
}

/**
 * 讀別人的每一次派隊。`reads` = `Round50.proposalReads50(obs)`（和 `obs.voteHistory` 同一個索引；位元 2 用）。
 * `base` = 同一個決定 `loyalFlowItems` 的清單：同一次提議已經讀成「不認派過自己的人、抄對面」（`recip`）的，不再讀成修正；
 * 讀成抄、疊的那個人，不算接力的獨立理由，也不算延伸。
 * 忠臣、派西都可以用（只用公開紀錄和「我是藍」）；派西要在每個拇指世界裡疊，由派西那邊的接點決定，這裡不看拇指。
 */
export function leaderReadItems(obs: PlayerObservation, bits: number, reads?: readonly (ProposalRead50 | null)[], base: readonly LoyalFlowItem[] = []): LoyalFlowItem[] {
  const me = obs.myPlayerId;
  const all = obs.voteHistory ?? [];
  const quests = obs.questHistory ?? [];
  const out: LoyalFlowItem[] = [];
  const recip = new Set(base.filter((x) => x.term === 'recip').map((x) => x.act));
  const copied = new Set(base.filter((x) => x.term === 'copy').map((x) => `${x.act}|${x.b}`));
  const names = (ids: readonly string[]): string => ids.join('、');
  const add = (v: VoteRecord, term: LoyalFlowTerm, x: Omit<LoyalFlowItem, 'term' | 'act' | 'round' | 'why' | 'reading'>, text: string): void => {
    const w = x.w * LOYAL_FLOW_DONE_ROUND_DECAY ** quests.filter((q) => q.round >= v.round).length;
    // 平分給好幾個人的，合起來是同一種讀法（`reading`）：份量照合起來的算。
    if (w !== 0) out.push({ ...x, w, term, reading: `${term}:${tagOf(v)}:${v.leader}`, round: v.round, act: `${tagOf(v)}:${v.leader}`, why: `${tagOf(v)} ${v.leader} ${text}` });
  };
  const on = (bit: number): boolean => (bits & bit) !== 0;
  /** 「這一桌多常整隊換掉」：每一次有人坐過別人的隊、輪到自己派，都是一次機會。 */
  const swaps: { at: number; hit: boolean }[] = [];

  all.forEach((v, j) => {
    const L = v.leader;
    const forced = v.attempt >= 5;
    const before = all.slice(0, j);
    const same = before.filter((q) => q.round === v.round);
    const { backed, tainted } = lateClasses(obs, v.round);
    const readable = L !== me && (!forced || on(LEADER_READS_FORCED));

    // 1. 修正與延伸：他坐過 A 的隊，自己派的隊留誰、換誰。同一位 A 只看最近的那一隊。
    const past = swaps.filter((s) => s.at < j);
    const rarity = loyalTableWeight(past.filter((s) => s.hit).length, past.length, LOYAL_FLOW_TABLE_PRIOR.snub);
    const seen = new Set<string>();
    for (const q of [...same].reverse()) {
      const A = q.leader;
      if (A === L || seen.has(A) || !q.team.includes(L)) continue;
      seen.add(A);
      const mates = q.team.filter((x) => x !== L);
      const kept = mates.filter((x) => v.team.includes(x));
      swaps.push({ at: j, hit: kept.length === 0 });
      if (!readable || !on(LEADER_READS_CORRECT)) continue;
      const dropped = mates.filter((x) => x !== A && !v.team.includes(x));
      const named = [A, ...dropped].some((x) => tainted.has(x));
      const doubt = dropped.filter((x) => x !== me);
      if (A !== me && !v.team.includes(A) && doubt.length > 0 && !named && !recip.has(`${tagOf(v)}:${L}`)) {
        add(v, 'correct', { a: A, mode: 'atLeast', group: [A, ...doubt], atLeast: 1, blue: [L], w: rarity }, `坐過 ${A} 的隊，自己派卻換掉 ${names([A, ...doubt])}：他是好人的話，這裡面至少有一個壞人`);
        add(v, 'correctMate', { a: doubt[0], mode: 'atLeast', group: doubt, atLeast: 1, blue: [L], w: rarity }, `坐過 ${A} 的隊，自己派卻換掉 ${names(doubt)}：他是好人的話，多半是在說 ${A} 派錯了人`);
      }
      // 結果講過的人不算他自己的看法。
      const shared = kept.filter((x) => x !== A && x !== me && !backed.has(x) && !copied.has(`${tagOf(v)}:${L}|${x}`));
      if (A !== me) for (const x of shared) add(v, 'extendSeat', { a: x, b: L, mode: 'redBlue', w: -1 / shared.length }, `留下 ${A} 隊上的 ${x}：認同的是 ${x}，不一定是 ${A}`);
    }
    if (!readable) return;

    // 2. 超出他本來就會派的範圍的那幾個人。
    const s = on(LEADER_READS_SURPRISE) && reads?.[j] ? surpriseOf(reads[j]!, obs.allPlayerIds) : null;
    // 第 1、2 局的一般提議，多帶誰原本的後驗已經讀到了（真人牌譜再加一份沒有多的資訊），只讀強制局和第 3 局以後。
    if (forced || v.round >= 3) for (const [x, w] of s?.put ?? []) if (x !== me && x !== L) add(v, 'putIn', { a: x, b: L, mode: 'redBlue', w: -w }, `特地帶了 ${x}：他是好人的話，他相信 ${x}`);
    for (const [x, w] of s?.left ?? []) if (x !== me && x !== L) add(v, 'leftOut', { a: x, b: L, mode: 'redBlue', w }, `照場上的資訊本來會帶 ${x}，卻沒有帶：他是好人的話，他懷疑 ${x}`);

    // 5、7. 核心 = 最近一支沒有失敗牌的成功隊，或這一局已經有兩位隊長照派的隊。
    const won = quests.filter((q) => q.round < v.round && !missionFailed(q) && failCards(q) === 0).pop();
    const relayed = same.filter((q) => new Set(same.filter((p) => p.leader !== L && p.team.length === q.team.length && p.team.every((x) => q.team.includes(x))).map((p) => p.leader)).size >= 2);
    const cores = [...(won ? [won.team] : []), ...relayed.map((q) => q.team)];
    const fixed = on(LEADER_READS_SMALL_FIX) ? cores.map((c) => c.filter((x) => !v.team.includes(x))).find((m) => m.length === 1 && m[0] !== L && m[0] !== me && !tainted.has(m[0])) : undefined;
    if (fixed) add(v, 'smallFix', { a: fixed[0], b: L, mode: 'redBlue', w: 1 }, `大家信的那一隊只拿掉 ${fixed[0]}：他是好人的話，他懷疑 ${fixed[0]}`);
    // 那一組後來整組坐上失敗的任務：藏在裡面的壞人靠的就是大家照派，不再幫照派的人說話（#RNJ9B5DRC）。
    const sunk = won && quests.some((q) => q.round >= v.round && missionFailed(q) && won.team.every((x) => q.team.includes(x)));
    if (on(LEADER_READS_CALIBRATE) && won && !sunk && won.team.every((x) => v.team.includes(x) && !tainted.has(x))) add(v, 'keepCore', { a: L, mode: 'red', w: -1 }, '整組沿用成功過的隊：好人也會這樣派，不因此可疑');

    // 6. 他獨自帶上來的人（這一局前面沒有人帶過、也還沒當過隊長）和他同命；強制局再對照他自己開過的外白。
    if (on(LEADER_READS_FORCED) && v.attempt >= 3) {
      const solo = v.team.filter((x) => x !== L && x !== me && !backed.has(x) && !same.some((q) => q.leader === x || q.team.includes(x)));
      for (const x of solo) add(v, 'solo', { a: x, b: L, mode: 'xor', w: -1 / solo.length }, `獨自帶上 ${x}（前面沒有人帶過）`);
      // 第 3 局以後由 `loyalFlowLate` 讀。
      const white = forced && v.round <= 2 ? same.find((q) => q.leader !== L && q.leader !== me && !q.team.includes(L) && q.votes?.[L] === true && !q.team.some((x) => v.team.includes(x))) : undefined;
      if (white) add(v, 'selfContra', { a: L, mode: 'red', w: 1 - LOYAL_FLOW_TABLE_PRIOR.selfContra.r0 }, `外白過 ${tagOf(white)} 的隊，自己派卻一個都不帶`);
    }
  });

  // 3. 接力的一群人。
  if (on(LEADER_READS_RELAY)) {
    for (const g of relayGroups(obs, (v, x) => copied.has(`${tagOf(v)}:${v.leader}|${x}`))) for (const x of g.members) add(g.last, 'relay', { a: x, mode: 'red', w: -1 / g.members.length }, `也帶到大家各自都帶過的 ${names(g.members)}：這群人壞人比較少`);
  }
  return out;
}

/**
 * 照角色調整原本的讀法（`loyalFlowItems` 的清單；位元 8）：
 *   - 需要認識隊友的讀法乘 1 − 奧伯倫的機率；兩位隊長的隊完全不重疊、兩邊都被讀成「帶隊友」時，四個人都紅的世界只留一份
 *     （相認的紅只有三個：1AB、2CD 不可能兩邊都在帶相認的隊友）。
 */
export function leaderReadAdjust(items: readonly LoyalFlowItem[], bits: number, st: LoyalFlowStrengths): LoyalFlowItem[] {
  if ((bits & LEADER_READS_ROLES) === 0) return items.slice();
  const out = items.map((x) => (KNOWING_TERMS.has(x.term) ? { ...x, w: x.w * (1 - OBERON_SHARE) } : x));
  const mates = out.filter((x) => (x.term === 'copy' || x.term === 'contraPick') && x.b !== undefined && x.w > 0);
  mates.forEach((x, i) => {
    for (const y of mates.slice(i + 1)) {
      const four = [x.a, x.b!, y.a, y.b!];
      if (x.round !== y.round || new Set(four).size < 4) continue;
      const k = Math.min(st[x.term] * x.w, st[y.term] * y.w);
      out.push({ term: 'twoMates', a: x.a, mode: 'atLeast', group: four, atLeast: 4, w: -k, round: y.round, why: `${y.why.split(' ')[0]} ${y.a} 和 ${x.a} 不可能都在帶相認的隊友` });
    }
  });
  return out;
}
