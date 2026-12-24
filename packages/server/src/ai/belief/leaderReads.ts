/**
 * 把每一次派隊當成回應來讀（`AgentTuning.leaderReads`，#678；`docs/ai/LOYAL_VIEW.md` §21）：他留誰、換誰、哪個角色會這樣派。
 *
 * 每一項都是 `LoyalFlowItem`，動作（`act`）和 `loyalFlowView`、原本後驗的同一次提議同一個名字，所以同一次提議不管被幾條讀法讀到都只算一次
 * （`loyalFlowLogs` 的 dedupe：形狀加起來，份量縮到最強的那一種讀法）。沒有亂數、不看座位順序：座位改名，數字跟著改名。
 *
 * 共通規則：
 *   - 猜他在想什麼，只用他派的那一刻看得到的東西（同一局更早的提議、之前幾局的任務與湖）；不帶被結果點名的人是照著結果走，不讀成懷疑（`lateClasses`）。
 *     唯一看後來結果的是 `keepCore`：替照派的人說話，要那一組到現在都沒有整組失敗過。
 *   - 一個動作只有一份：同一次換人對得上好幾位前面的隊長時，幾種說法平分一份；一模一樣的隊只算一支、照派不算延伸。
 *   - 和 `evidenceOnce` 同一把尺（`sourceWeights`）：同一個核心第 k 次提議算 1／√k 份，照派剛開過全藍的隊再乘 0.25；接力和票不打折。任務失敗後第一次派隊，那邊已經讀成對失敗的回應（鐵咬、信任、先放掉誰）的，這裡不再讀。
 *   - 觀察者自己的提議不當「被修正的隊」：我知道自己是藍，不把別人不照我的隊讀成敵意。我也不放進任何「裡面有紅」的名單。
 *   - 那一局出過任務之後，讀法減半，之後每多一局任務再減半（任務結果 > 派票，`LOYAL_FLOW_DONE_ROUND_DECAY`）。
 * 強度照真人牌譜定（2,273 局）；有幾條牌譜看不出方向、是照百科放的，寫在 `docs/ai/LOYAL_VIEW.md` §21。
 */
import { missionFailed, failCards } from '../missionFacts';
import { NEIHEI_DIFF_98, neiHeiDiffs98 } from './neiHeiRepeat98';
import { BETA_TEAM_50, type ProposalRead50 } from '../Round50';
import type { PlayerObservation, VoteRecord } from '../types';
import { lateClasses, loyalTableWeight, LOYAL_FLOW_DONE_ROUND_DECAY, LOYAL_FLOW_TABLE_PRIOR, type LoyalFlowItem, type LoyalFlowStrengths, type LoyalFlowTerm } from './loyalFlowView';
import { relayGroups } from './relayGroups';
import { EVIDENCE, sourceWeights, voteReads } from './voteReads';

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
/** 同一個人贊成過的隊和他在隊上投反對的隊差在誰 → 他懷疑的是那幾個人（站長 12/03「讀內黑在說什麼」；〈差的那幾個人，就是他想說的話〉）。 */
export const LEADER_READS_VOTE_DIFF = 128;
/** 位元 128 讀到第幾局的票。 */
const LEADER_READS_VOTE_DIFF_ROUNDS = 2;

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
export function leaderReadItems(obs: PlayerObservation, bits: number, reads?: readonly (ProposalRead50 | null)[], base: readonly LoyalFlowItem[] = [], evidenceOnce = 0): LoyalFlowItem[] {
  const me = obs.myPlayerId;
  const all = obs.voteHistory ?? [];
  const quests = obs.questHistory ?? [];
  const out: LoyalFlowItem[] = [];
  const recip = new Set(base.filter((x) => x.term === 'recip').map((x) => x.act));
  const copied = new Set(base.filter((x) => x.term === 'copy').map((x) => `${x.act}|${x.b}`));
  // `evidenceOnce`（voteReads.ts）：同一個核心第 k 次提議只算 1／√k 份；任務失敗後第一次派隊已經讀成鐵咬、信任、先放掉誰的，不再讀第二次。
  const share = (evidenceOnce & EVIDENCE.copies) !== 0 ? sourceWeights(all, obs) : null;
  const answered = new Set(voteReads(obs, { bits: evidenceOnce & EVIDENCE.bites }).map((x) => `${x.tag}:${x.actor}`));
  const names = (ids: readonly string[]): string => ids.join('、');
  const add = (v: VoteRecord, term: LoyalFlowTerm, x: Omit<LoyalFlowItem, 'term' | 'act' | 'round' | 'why' | 'reading'>, text: string, who = v.leader): void => {
    // 一群人（好幾次提議合起來看）和票不是那一次提議自己的讀法。
    const own = term !== 'relay' && term !== 'voteDiff';
    if (own && answered.has(`${tagOf(v)}:${who}`)) return;
    const w = (own && share ? share[all.indexOf(v)] : 1) * x.w * LOYAL_FLOW_DONE_ROUND_DECAY ** quests.filter((q) => q.round >= v.round).length;
    // 平分給好幾個人（好幾位前面的隊長）的，合起來是同一種讀法（`reading`），合起來一份。
    if (w !== 0) out.push({ ...x, w, term, reading: `${term}:${tagOf(v)}:${who}`, round: v.round, act: `${tagOf(v)}:${who}`, why: `${tagOf(v)} ${who} ${text}` });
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
    const fixes: { A: string; doubt: string[]; mine: boolean }[] = [];
    const kepts: { A: string; shared: string[] }[] = [];
    const teams = new Set<string>();
    const keyOf = (t: readonly string[]): string => [...t].sort().join(',');
    const relay = same.some((q) => keyOf(q.team) === keyOf(v.team));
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
        fixes.push({ A, doubt, mine: dropped.length > doubt.length });
      }
      // 結果講過的人不算他自己的看法。
      const shared = kept.filter((x) => x !== A && x !== me && !backed.has(x) && !copied.has(`${tagOf(v)}:${L}|${x}`));
      if (A !== me && !relay && shared.length > 0 && !teams.has(keyOf(q.team))) { teams.add(keyOf(q.team)); kepts.push({ A, shared }); }
    }
    for (const { A, doubt, mine } of fixes) {
      // 觀察者也被換掉：他懷疑的可能是觀察者（他不知道觀察者是好人），剩下的人只分到自己那幾份。
      const part = (n: number): number => (rarity / fixes.length) * (mine ? n / (n + 1) : 1);
      const also = mine ? [me] : [];
      const rest = mine ? `（${me} 也被換掉，他懷疑的也可能是 ${me}）` : '';
      add(v, 'correct', { a: A, mode: 'atLeast', group: [A, ...doubt], atLeast: 1, blue: [L], w: part(1 + doubt.length) }, `坐過 ${A} 的隊，自己派卻換掉 ${names([A, ...also, ...doubt])}：他是好人的話，${mine ? `${names([A, ...doubt])} 裡面多半有壞人${rest}` : '這裡面多半至少有一個壞人'}`);
      add(v, 'correctMate', { a: doubt[0], mode: 'atLeast', group: doubt, atLeast: 1, blue: [L], w: part(doubt.length) }, `坐過 ${A} 的隊，自己派卻換掉 ${names([...also, ...doubt])}：他是好人的話，多半是在說 ${A} 派錯了人${rest}`);
    }
    for (const { A, shared } of kepts) for (const x of shared) add(v, 'extendSeat', { a: x, b: L, mode: 'redBlue', w: -1 / shared.length / kepts.length }, `留下 ${A} 隊上的 ${x}：認同的是 ${x}，不一定是 ${A}`);
    if (!readable) return;

    // 2. 超出他本來就會派的範圍的那幾個人。
    const s = on(LEADER_READS_SURPRISE) && reads?.[j] ? surpriseOf(reads[j]!, obs.allPlayerIds) : null;
    // 第 1、2 局的一般提議，多帶誰原本的後驗已經讀到了（真人牌譜再加一份沒有多的資訊），只讀強制局和第 3 局以後。
    if (forced || v.round >= 3) for (const [x, w] of s?.put ?? []) if (x !== me && x !== L) add(v, 'putIn', { a: x, b: L, mode: 'redBlue', w: -w }, `特地帶了 ${x}：他是好人的話，他相信 ${x}`);
    // 沒帶被任務、湖點名的人是照著結果走，不是他自己的懷疑。
    for (const [x, w] of s?.left ?? []) if (x !== me && x !== L && !tainted.has(x)) add(v, 'leftOut', { a: x, b: L, mode: 'redBlue', w }, `照場上的資訊本來會帶 ${x}，卻沒有帶：他是好人的話，他懷疑 ${x}`);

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
      for (const x of solo) add(v, 'solo', { a: x, b: L, mode: 'xor', w: -1 / solo.length }, `獨自帶上 ${x}（這一局前面沒有人帶過）`);
      // 第 3 局以後由 `loyalFlowLate` 讀。
      const white = forced && v.round <= 2 ? same.find((q) => q.leader !== L && q.leader !== me && !q.team.includes(L) && q.votes?.[L] === true && !q.team.some((x) => v.team.includes(x))) : undefined;
      if (white) add(v, 'selfContra', { a: L, mode: 'red', w: 1 - LOYAL_FLOW_TABLE_PRIOR.selfContra.r0 }, `外白過 ${tagOf(white)} 的隊，自己派卻一個都不帶`);
    }
  });

  // 8. 同一個人前後的票：他贊成過的隊和他在隊上投反對的隊差在誰（配對和比例 = `neiHeiRepeat98.ts`，真人 2,234 局）。只加「差的那幾個人」的部分：
  // 他自己因為內黑看起來比較藍，原本的後驗已經讀過，所以同一種讀法裡把那一份抵掉。只讀第 1、2 局的票：第 3 局起內黑常常是在比「這隊現在出，還是留給後面的隊長」（〈尾家與強制局〉），不是在說隊上多了誰；真人牌譜也一樣，後面的局加了不會變準。
  if (on(LEADER_READS_VOTE_DIFF)) for (const d of neiHeiDiffs98(all, me)) {
    const v = d.record;
    if (v.round > LEADER_READS_VOTE_DIFF_ROUNDS) continue;
    const { tainted } = lateClasses(obs, v.round);
    const who = d.suspects.filter((x) => x !== me);
    if (who.length === 0 || who.some((x) => tainted.has(x))) continue;
    const [clean, red] = NEIHEI_DIFF_98[d.cell][0];
    const part = who.length / d.suspects.length;
    const mine = part < 1 ? `（${me} 也是差的人，他懷疑的也可能是 ${me}）` : '';
    const text = `贊成過別的隊，坐在這一隊上卻投反對，差在 ${names(d.suspects)}：他是好人的話，${who.length > 1 ? `${names(who)} 裡面至少有一個他懷疑的人` : `他懷疑${mine ? '的可能' : '的'}是 ${names(who)}`}${mine}`;
    add(v, 'voteDiff', { a: who[0], mode: 'atLeast', group: who, atLeast: 1, blue: [d.voter], w: Math.log(red / clean) * part }, text, d.voter);
    add(v, 'voteDiff', { a: d.voter, mode: 'red', w: -Math.log(clean) * part }, text, d.voter);
  }

  // 3. 接力的一群人。
  if (on(LEADER_READS_RELAY)) {
    // 一群人是一件事，份量整群掛在看出來的那一次提議上（只算一份）。那位隊長不一定每個人都帶：理由掛在真的帶了這個人的那幾次提議（`tells`），講「誰被好幾位隊長帶過」。
    const seatZh = (id: string): string => `${(obs.allPlayerIds.indexOf(id) + 1) % 10}家`;
    for (const g of relayGroups(obs, (v, x) => copied.has(`${tagOf(v)}:${v.leader}|${x}`))) {
      const text = (seat: (id: string) => string): string => `${g.members.map(seat).join('、')} 都有兩位以上的隊長各自帶過：不是一個人的看法，壞人比較少`;
      for (const x of g.members) add(g.last, 'relay', { a: x, mode: 'red', w: -1 / g.members.length, plain: text(seatZh), tells: g.by.get(x)!.map(tagOf) }, text((id) => id));
    }
  }
  return out;
}

/**
 * 照角色調整原本的讀法（`loyalFlowItems` 的清單；位元 8）：
 *   - 需要認識隊友的讀法乘 1 − 奧伯倫的機率；同一局兩邊都被讀成「帶隊友」（A 帶 B、C 帶 D）時，四個人都紅的世界只留比較重的那一邊
 *     （相認的紅只有三個：1AB、2CD 不可能兩邊都在帶相認的隊友）。扣多少在 `loyalFlowLogs` 裡照縮完的份量算（`rivals`）。
 */
export function leaderReadAdjust(items: readonly LoyalFlowItem[], bits: number, st: LoyalFlowStrengths): LoyalFlowItem[] {
  if ((bits & LEADER_READS_ROLES) === 0) return items.slice();
  const out = items.map((x) => (KNOWING_TERMS.has(x.term) ? { ...x, w: x.w * (1 - OBERON_SHARE) } : x));
  const mates = out.filter((x) => (x.term === 'copy' || x.term === 'contraPick') && x.b !== undefined && x.w > 0);
  // 同一局、同四個人、同一種兩兩配對只有一項：A 帶 B、B 也帶 A 是同一邊的兩份。
  const pairs = new Map<string, LoyalFlowItem[]>();
  for (const x of mates) {
    const k = `${x.round}|${[x.a, x.b!].sort().join('+')}`;
    pairs.set(k, [...(pairs.get(k) ?? []), x]);
  }
  const sides = [...pairs.values()];
  sides.forEach((p, i) => {
    for (const q of sides.slice(i + 1)) {
      const [x, y] = [p[0], q[0]];
      const four = [x.a, x.b!, y.a, y.b!];
      if (x.round !== y.round || new Set(four).size < 4) continue;
      const k = Math.min(...[p, q].map((side) => side.reduce((s, z) => s + st[z.term] * z.w, 0)));
      out.push({ term: 'twoMates', a: x.a, mode: 'atLeast', group: four, atLeast: 4, w: -k, rivals: [p, q], round: y.round, why: `${y.why.split(' ')[0]} ${y.a} 和 ${x.a} 不可能都在帶相認的隊友` });
    }
  });
  return out;
}
