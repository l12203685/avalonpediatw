/**
 * 一份證據只算一次（`AgentTuning.evidenceOnce`，百科 221、222、148、38、50、177）。純計算：只看公開紀錄，不 import 決策模組。
 */
import type { PlayerObservation } from '../types';
import { failCards, missionFailed } from '../missionFacts';
import { bite96, biteLog96 } from './bite96';
import { loyalTableWeight, type LoyalFlowItem, type LoyalFlowStrengths } from './loyalFlowView';

type Obs = Pick<PlayerObservation, 'questHistory' | 'lakeHistory'>;
type VoteRecord = PlayerObservation['voteHistory'][number];

/** `evidenceOnce` 的位元。 */
export const EVIDENCE = { copies: 1, bites: 2, pushes: 4, habits: 8, contra: 16, lone: 32 } as const;

/** 照派打折的常數（真人牌譜分兩半驗證；`docs/ai/LOYAL_VIEW.md` §19）。 */
export const SOURCE_RULE = { defaultMove: 0.25 } as const;

const same = (a: readonly string[], b: readonly string[]): number => a.filter((id) => b.includes(id)).length;

/** `a` 是不是和更早的 `b` 同一個核心：同一支隊，或同樣那幾個人只換（多）一個；核心至少三個人（5、6 人局兩個人的隊重複派不算，份數不打折）。 */
export function sameCore(a: readonly string[], b: readonly string[]): boolean {
  return same(a, b) >= Math.max(3, a.length - 1);
}

/** 這一隊的隊長派的時候有沒有自己的來源：坐過失敗的任務（知道自己出了什麼牌）、持過湖。 */
function ownSource(obs: Obs, v: VoteRecord): boolean {
  return (obs.questHistory ?? []).some((q) => q.round < v.round && failCards(q) > 0 && q.team.includes(v.leader))
    || (obs.lakeHistory ?? []).some((l) => l.round < v.round && l.holderId === v.leader);
}

/** 照派剛開過全藍的那一支隊（最近一次）：大家都會做的動作。 */
function cleanCopy(obs: Obs, v: VoteRecord): boolean {
  const clean = (obs.questHistory ?? []).filter((q) => q.round < v.round && failCards(q) === 0);
  const last = clean[clean.length - 1];
  return last !== undefined && last.team.every((id) => v.team.includes(id));
}

/**
 * 每一次提議（和它的票）算幾份證據：同一個核心第 k 次 = 1／√k；隊長有自己的來源（坐過失敗的任務、持過湖）時，
 * 他第一次派這個核心算滿一份（拿到來源之前派過也算派過：從那時重新算一份，真人牌譜讀得比較不準）。
 * 照派剛開過全藍的那一支隊是大家都會做的動作，再乘 `defaultMove`。
 */
export function sourceWeights(records: readonly VoteRecord[], obs: Obs): Float64Array {
  return Float64Array.from(records, (v, ix) => {
    let k = 1;
    let mine = false;
    for (let j = 0; j < ix; j++) {
      const u = records[j];
      if (!sameCore(v.team, u.team)) continue;
      k++;
      if (u.leader === v.leader) mine = true;
    }
    const copy = cleanCopy(obs, v);
    if ((k === 1 && !copy) || (!mine && ownSource(obs, v))) return 1;
    return (copy ? SOURCE_RULE.defaultMove : 1) / Math.sqrt(k);
  });
}

/** 正常票：在隊上（或自己派的隊）贊成、不在隊上反對；隊長自己不上又反對也算（〈黑白球投票〉）。 */
export function normalVote(v: VoteRecord, id: string): boolean {
  return v.votes[id] === true ? v.team.includes(id) || v.leader === id : !v.team.includes(id);
}

/**
 * 同一個位置（在隊上／不在隊上，不是隊長）的機會裡，這個人之前也投過幾次一樣的反常票：第一次突然這樣投最重，每次都這樣投 = 習慣，不算。
 * 和忠臣流程同一個函數（`loyalTableWeight`），只是和自己比。
 */
export function ownWeight(records: readonly VoteRecord[], ix: number, id: string): number {
  const v = records[ix];
  const on = v.team.includes(id);
  const same = records.slice(0, ix).filter((u) => u.attempt < 5 && u.leader !== id && u.votes[id] !== undefined && u.team.includes(id) === on);
  return loyalTableWeight(same.filter((u) => u.votes[id] === v.votes[id]).length, same.length, { r0: 0.3, a: 2 });
}

/**
 * 底下的票表裡一張票算幾份。位元 1：正常票跟著那一次提議的份數；位元 8（預設關，自我對打明顯變差）：第 3 局起正常票 0 份、反常票照 `ownWeight`。
 * 第 1–2 局不歸零：那時正常票的差別本來就很小，歸零會讓 Edward 的 Spot 2 次序和 579 變掉（`docs/ai/LOYAL_VIEW.md` §19）。
 * 出過任務的隊也不動：那些票和任務結果一起讀，歸零後坐過兩張失敗的人會比沒上過任務的人乾淨。
 */
export function voteWeight(records: readonly VoteRecord[], ix: number, id: string, source: number, bits: number): number {
  const v = records[ix];
  const late = (bits & EVIDENCE.habits) !== 0 && v.round >= 3 && !v.approved;
  if (normalVote(v, id)) return late ? 0 : (bits & EVIDENCE.copies) !== 0 ? source : 1;
  return late && v.leader !== id ? ownWeight(records, ix, id) : 1;
}

/**
 * 各讀法的強度（自然對數；真人 10 人局 2,273 局，扣掉其他層已經讀到的以後還缺多少，奇偶兩半各擬合一次、互相驗證後取保守值；
 * `docs/ai/LOYAL_VIEW.md` §19）。`bite` 是倍數，乘在 `bite96.ts` 的表上。
 */
export const VOTE_READS = { bite: 0.5, trustOne: 0.3, insideDrop: 0.1, whiteTail: 0.2, whiteLater: 0.2, lone: 0.3, exposed: 0.1 } as const;

export type VoteReadKind = keyof typeof VOTE_READS;

/** 一個動作的一種讀法：`actor` 是 `side` 的世界裡，`ids` 裡有紅的（`not` = 全藍的）世界多 `k`。`keep` = 不拿這個動作判斷 `actor` 自己。 */
export interface VoteRead { kind: VoteReadKind; tag: string; actor: string; side: 'blue' | 'red' | 'any'; ids: string[]; not?: boolean; k: number; keep: boolean }

type ReadObs = Pick<PlayerObservation, 'questHistory' | 'lakeHistory' | 'voteHistory' | 'myPlayerId' | 'allPlayerIds' | 'playerCount'>;
export interface VoteReadContext {
  bits: number;
  /** 紀錄上一定是紅的人（這個座位自己推得出來的）。 */
  certain?: ReadonlySet<string>;
  /** 派西：看到的拇指。 */
  thumbs?: readonly string[];
}

/**
 * 一次任務之後，某個座位第一次派隊、怎麼處理那支失敗的隊。同一次失敗、指著同樣的人，第 k 個人說只算 1／√k 份（〈跟風〉）；
 * 有自己的來源（坐過失敗的任務、持過湖）的人不是跟著說，算滿一份。只數失敗之後的：咬是反對那支隊，不是照派失敗之前的核心。
 */
function biteReads(obs: ReadObs): VoteRead[] {
  const out: VoteRead[] = [];
  const seen = new Set<string>();
  const said = new Map<string, number>();
  const push = (v: VoteRecord, r: VoteRead): void => {
    const key = `${v.round}|${r.not ? 'trust' : 'doubt'}|${[...r.ids].sort().join(',')}`;
    const k = (said.get(key) ?? 0) + 1;
    said.set(key, k);
    if (v.leader === obs.myPlayerId) return; // 自己說的不是新的證據，可是後面的人照樣可能是跟著說。
    const w = ownSource(obs, v) ? 1 : (cleanCopy(obs, v) ? SOURCE_RULE.defaultMove : 1) / Math.sqrt(k);
    out.push({ ...r, k: r.k * w });
  };
  obs.voteHistory.forEach((v) => {
    const last = obs.questHistory.find((q) => q.round === v.round - 1);
    if (v.attempt >= 5 || !last || !missionFailed(last)) return;
    const key = `${last.round}|${v.leader}`;
    if (seen.has(key)) return; // 同一個人對同一次失敗只算第一次。
    seen.add(key);
    const base = { tag: `${v.round}-${v.attempt}`, actor: v.leader, side: 'blue' as const, keep: true };
    const on = last.team.includes(v.leader);
    const others = last.team.filter((id) => id !== v.leader);
    const kept = others.filter((id) => v.team.includes(id));
    const bite = failCards(last) === 1 ? bite96(obs.questHistory, v) : null;
    if (bite) {
      push(v, { ...base, kind: 'bite', ids: bite.bitten, k: VOTE_READS.bite * (biteLog96(false, true, bite.leaderOn, bite.plus31) - biteLog96(false, false, bite.leaderOn, bite.plus31)) });
    } else if (failCards(last) >= 2) {
      // 兩張失敗：那張表不適用；只帶其中一個 = 普通的信任票。
      if (kept.length === 1) push(v, { ...base, kind: 'trustOne', ids: kept, not: true, k: VOTE_READS.trustOne });
    } else if (on) {
      const dropped = others.filter((id) => !v.team.includes(id));
      if (dropped.length > 0 && kept.length > 0) push(v, { ...base, kind: 'insideDrop', ids: dropped, k: VOTE_READS.insideDrop });
    }
  });
  return out;
}

const outsideWhites = (v: VoteRecord): string[] => Object.keys(v.votes ?? {}).filter((id) => v.votes[id] === true && !v.team.includes(id) && id !== v.leader);

/** 這一次之後還輪得到派隊的人，照順序；最後一個是尾家。 */
function leadersAfter(obs: ReadObs, v: VoteRecord): string[] {
  const ring = obs.allPlayerIds;
  const at = ring.indexOf(v.leader);
  return at < 0 ? [] : Array.from({ length: Math.max(0, 5 - v.attempt) }, (_, i) => ring[(at + 1 + i) % ring.length]);
}

function whiteReads(obs: ReadObs, ctx: VoteReadContext, weights: Float64Array): VoteRead[] {
  const out: VoteRead[] = [];
  const me = obs.myPlayerId;
  const pushed: string[][] = [];
  obs.voteHistory.forEach((v, ix) => {
    if (v.attempt >= 5 || v.leader === me) return;
    const whites = outsideWhites(v).filter((id) => id !== me);
    const after = leadersAfter(obs, v);
    // 被任務、湖的結果點名的人：不讓他派是照著結果走，不是新的懷疑。
    const named = new Set([...obs.questHistory.filter((q) => q.round < v.round && failCards(q) > 0).flatMap((q) => q.team), ...(obs.lakeHistory ?? []).filter((l) => l.round < v.round && l.declaredClaim === 'evil').map((l) => l.targetId)]);
    const tag = `${v.round}-${v.attempt}`;
    for (const id of whites) {
      const w = weights[ix] * ownWeight(obs.voteHistory, ix, id);
      if (w <= 0) continue;
      if ((ctx.bits & EVIDENCE.pushes) !== 0) {
        const kind = v.round >= 3 ? 'whiteLater' : 'whiteTail';
        const doubted = (v.round >= 3 ? after : after.slice(-1)).filter((x) => x !== me && x !== id && !v.team.includes(x) && !named.has(x));
        if (doubted.length > 0) out.push({ kind, tag, actor: id, side: 'blue', ids: doubted, k: w * VOTE_READS[kind], keep: true });
      }
    }
    // 一定是紅的人外白：隊上比較可能有他的隊友；同一支隊有幾個紅都只算一次，一樣的核心也只算一次。
    const known = whites.filter((id) => ctx.certain?.has(id));
    if ((ctx.bits & EVIDENCE.lone) !== 0 && known.length > 0 && !v.team.some((id) => ctx.certain?.has(id))) {
      const seats = v.team.filter((id) => id !== me);
      const own = (id: string): boolean => obs.questHistory.some((q) => q.round < v.round && q.team.includes(id));
      const plain = seats.filter((id) => !own(id));
      if (!pushed.some((t) => sameCore(v.team, t)) && seats.length > 0) out.push({ kind: 'exposed', tag, actor: known[0], side: 'red', ids: plain.length > 0 ? plain : seats, k: weights[ix] * VOTE_READS.exposed, keep: false });
      pushed.push(v.team);
    }
  });
  return out;
}

/** 全隊只有一個人不同意，而隊上有一個大家都帶的人：反對的人可能看得到他是紅的（梅林看到奧伯倫）。 */
function loneReads(obs: ReadObs, ctx: VoteReadContext, weights: Float64Array): VoteRead[] {
  const out = new Map<string, VoteRead>();
  const me = obs.myPlayerId;
  obs.voteHistory.forEach((v, ix) => {
    const fails = obs.questHistory.filter((q) => q.round < v.round && missionFailed(q));
    if (v.attempt >= 5 || (v.round < 3 && fails.length < 2)) return;
    const against = v.team.filter((id) => v.votes[id] === false);
    const id = against[0];
    if (against.length !== 1 || id === me || id === v.leader) return;
    if (ctx.thumbs && !ctx.thumbs.includes(id)) return;
    const accused = new Set((obs.lakeHistory ?? []).filter((l) => l.round < v.round && l.declaredClaim === 'evil').map((l) => l.targetId));
    const before = obs.voteHistory.slice(0, ix);
    const share = (x: string): number => {
      const chances = before.filter((u) => u.leader !== x);
      return chances.length < 3 ? 0 : chances.filter((u) => u.team.includes(x)).length / chances.length;
    };
    const liked = v.team
      .filter((x) => x !== me && x !== id && !ctx.thumbs?.includes(x) && !accused.has(x) && !fails.some((q) => q.team.includes(x)))
      .map((x) => ({ x, s: share(x) }))
      .sort((a, b) => b.s - a.s);
    // 沒有人特別被大家帶、或有兩個人一樣多：分不出他在反對誰。
    if (liked.length === 0 || liked[0].s < 0.5 || (liked[1] && liked[1].s >= liked[0].s)) return;
    const target = liked[0].x;
    const key = `${id}|${target}`;
    if (!out.has(key)) out.set(key, { kind: 'lone', tag: `${v.round}-${v.attempt}`, actor: id, side: 'blue', ids: [target], k: weights[ix] * VOTE_READS.lone, keep: false });
  });
  return [...out.values()];
}

/** 這個座位這一刻讀到的每一項（黑白球、鐵咬）；`explainEvidence.ts` 也讀同一份。 */
export function voteReads(obs: ReadObs, ctx: VoteReadContext): VoteRead[] {
  if (obs.playerCount !== 10) return [];
  const w = (ctx.bits & EVIDENCE.copies) !== 0 ? sourceWeights(obs.voteHistory, obs) : new Float64Array(obs.voteHistory.length).fill(1);
  return [
    ...((ctx.bits & EVIDENCE.bites) !== 0 ? biteReads(obs) : []),
    ...((ctx.bits & (EVIDENCE.pushes | EVIDENCE.lone)) !== 0 ? whiteReads(obs, ctx, w) : []),
    ...((ctx.bits & EVIDENCE.lone) !== 0 ? loneReads(obs, ctx, w) : []),
  ].filter((r) => r.k > 0);
}

/**
 * 每個世界加多少。每一項都對照原本的權重算（和先後順序無關）；`keep` 的項只在 `actor` 是那一邊的世界之間重新分配，
 * 他自己是紅是藍不因此改變（鐵咬不洗白咬人的人）。
 */
export function voteReadLogs(reads: readonly VoteRead[], worlds: readonly number[], wts: readonly number[], bitOf: (id: string) => number): number[] | null {
  if (reads.length === 0) return null;
  const out = new Array<number>(worlds.length).fill(0);
  let any = false;
  for (const r of reads) {
    const a = bitOf(r.actor);
    const m = r.ids.reduce((x, id) => x | bitOf(id), 0);
    const side = (w: number): boolean => r.side === 'any' || (r.side === 'red') === ((w & a) !== 0);
    const hit = (w: number): boolean => ((w & m) !== 0) !== (r.not === true);
    let all = 0;
    let hits = 0;
    worlds.forEach((w, i) => { if (side(w)) { all += wts[i]; if (hit(w)) hits += wts[i]; } });
    if (!(hits > 0) || !(all > hits)) continue;
    const back = r.keep ? Math.log((all - hits + hits * Math.exp(r.k)) / all) : 0;
    worlds.forEach((w, i) => { if (side(w)) out[i] += (hit(w) ? r.k : 0) - back; });
    any = true;
  }
  return any ? out : null;
}

/**
 * 忠臣流程的讀法裡同一件事只留一份：
 * - `pushes`：同一支失敗的隊有兩個以上的人外白推出去 = 一個團體事實（推的人裡至少一個紅），不是每個人各一份；那張外白已經有別的讀法的人照舊；
 * - `contra`：同一個人前後矛盾（自己坐過卻反過來推、自己派的隊和外白對不起來）只留最重的一次。
 */
export function groupFacts(items: readonly LoyalFlowItem[], bits: number, strengths: LoyalFlowStrengths): LoyalFlowItem[] {
  let out = [...items];
  if ((bits & EVIDENCE.pushes) !== 0) {
    const readElsewhere = new Set(out.filter((x) => x.term !== 'pushedFail').map((x) => x.act));
    const teams = new Map<string, LoyalFlowItem[]>();
    for (const x of out) if (x.term === 'pushedFail' && x.act && !readElsewhere.has(x.act)) { const t = x.act.split(':')[0]; teams.set(t, [...(teams.get(t) ?? []), x]); }
    for (const [t, xs] of teams) {
      if (xs.length < 2) continue;
      out = out.filter((x) => !xs.includes(x));
      out.push({ ...xs[0], mode: 'atLeast', group: xs.map((x) => x.a), atLeast: 1, w: Math.max(...xs.map((x) => x.w)), act: `${t}:push` });
    }
  }
  if ((bits & EVIDENCE.contra) !== 0) {
    const best = new Map<string, LoyalFlowItem>();
    const weight = (x: LoyalFlowItem): number => Math.abs(strengths[x.term] * x.w);
    const isContra = (x: LoyalFlowItem): boolean => x.term === 'whiteRecip' || x.term === 'selfContra';
    for (const x of out) if (isContra(x)) { const had = best.get(x.a); if (!had || weight(x) > weight(had)) best.set(x.a, x); }
    out = out.filter((x) => !isContra(x) || best.get(x.a) === x);
  }
  return out;
}
