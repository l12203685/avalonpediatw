/**
 * 共識層（站長 12/05：百科AI 目前最缺的東西；差距分析在 `docs/ai/consensus_layer.md`）。
 *
 * 站長的說法（轉述）：場上的共同資訊就是共識——每個人用「從前面的派票讀好壞區間、避開明顯是能力者的人、把能力者的區間拿來參考，
 * 和場上的共同資訊交叉比對，用尊重、延伸、修正的方式拓展」交叉堆疊出來的東西。派西維爾多了雙拇指：未定時不採用、確認梅林後延伸梅林、
 * 確認某個非雙拇指能力者錯了就修正、走出不同的分支。「發言」就是四種行動：派隊、投票、湖中、出任務牌。
 *
 * 架構照百科讀資訊 SOP 的兩個軸（wiki-50／wiki-125〈能力者與超前資訊的條件關係〉、〈身分光譜〉；站長 12/05 補充，轉述）：
 *   軸 1 身分光譜：每一家 P(紅)（觀察者的 Bayes 後驗）分五格——鐵紅／偏紅／中立／偏藍／鐵藍（`spectrumBin`）。
 *   軸 2 資訊合理性：每一家的動作在「只有公開資訊的忠臣」模型（E-loyal 的動作分布；`optimization_loop.md` 實驗 E-loyal 第 5 小節）下
 *     有多不可能＝超前程度（`abilityReads`，位元）。合理＝公開資訊推得出來；超前＝推不出來（內建視角、場外資訊、賭博選擇都算在這裡，
 *     從公開紀錄分不開三種）。
 *   兩軸交叉決定怎麼用他的資訊（`sourceStates`；這就是派西五特性）：
 *     超前、方向對（他派的隊後來被任務結果驗成乾淨）→ 好人能力者，尊重；同時落在鐵藍 → 視為確認梅林，延伸。
 *     超前、方向錯（他派的隊後來被驗成有紅，或湖的宣告和後驗矛盾）→ 壞人能力者，修正、他自己往紅移（換分支）。
 *     超前、還沒驗證 → 未定：資訊打五折，派隊避開（他像「雙拇指以外的能力者」）。
 *     合理 → 一般忠臣的資訊，照共識的權重。
 *     派西的雙拇指另外走拇指的狀態（未定／確認梅林／確認莫甘娜）。
 *   堆疊：每一次呼叫都從整份公開紀錄重算兩個軸，再回頭重新評估之前每一個來源——某家後來被確認（例如落到鐵藍、又有驗證過的超前隊），
 *     他之前所有的派隊都一起升級成可延伸；沒有跨呼叫的狀態，所以不會漏掉回頭重評。
 *
 * 這個檔只有公開資訊的純函式（加上派西自己的拇指、梅林自己的視野，由呼叫端給），三塊：
 *
 * (a) 超前程度 `abilityReads`：每一家的動作有多少是「坐在那個位置、只有當時公開資訊的忠臣」做不到的（位元）。
 *     派隊：忠臣派隊模型 P_L(T) ∝ exp(β·log P(T 乾淨))（`Round50.proposalReads50`，β = 真人忠臣隊長擬合 2.19），這一隊比忠臣最想派的少幾位元；
 *     投票：只看異常票（內黑、外白），忠臣照公開乾淨機率投這一票的機率比投另一邊少幾位元（×0.5，真人的票資訊少）；
 *     湖：忠臣持湖者的湖中分數 softmax（`Round50.lakeReads50`，β 3.83），實際的目標比最想湖的少幾位元。
 *     加總 b 位元 → a = 1 − exp(−b ／ 6)（6 位元 ≈ 一次強的真人忠臣 95 百分位的偏離，`docs/ai/gap/r97/fit.md`）。
 *     任務牌：出失敗的人不是「超前」而是公開的鐵邏輯，已經在後驗（軸 1）裡，這裡不重複算。
 * (b) 每一個資訊來源的信任狀態 `sourceStates`（兩軸交叉，見上）。權重：合理 0.4 ＋ 0.6·a；超前未定 0.5；超前方向對 0.4 ＋ 0.6·a；
 *     延伸（確認梅林）2；確認莫甘娜 −1；方向錯 −0.5，他自己是紅的對數勝算 +1。
 * (c) 交叉堆疊 `consensusTerms`／`tiltPost`：每一家 x 的「被派進隊」加總 G_x = Σ 來源權重 × δ^(x 之前已經被派過幾次)（資訊瀑布：同一個人第二、三次被派只算一部分）；
 *     每一家的紅方對數勝算加 t_x = α·a_x（合理、超前未定、方向錯的人；尊重、延伸、未定拇指不加）＋ 換分支的 +1 − κ·G_x，
 *     乘到觀察者自己的世界分布上（每一個世界剛好四個紅，所以「某些人比較不像紅」會自動讓其他人比較像紅）。輸出 = 共識的世界分布。
 *
 * 決策（`ConsensusTeam.ts`）只在共識層開著時用到這裡。這個檔不 import 決策模組。
 */
import type { PlayerObservation, VoteRecord } from '../types';
import { bayesOptionsId, bayesVoteCell, bayesWorlds, type BayesOptions } from '../belief/BayesBelief';
import { BETA_LAKE_50, BETA_TEAM_50, lakeReads50, proposalReads50 } from '../Round50';
import { publicRecordOf, type PublicRecord } from '../sharedObs';
import type { ConsensusTuningRB } from './consensusTuning';

/** 一位元的偏離 → a 的尺度（位元）。 */
export const ABILITY_SCALE_BITS = 6;
/** 異常票的位元打幾折（真人的票幾乎沒有資訊：第 97 回合一張票 5 毫位元）。 */
export const VOTE_BITS_WEIGHT = 0.5;
/** 「超前」的門檻（a ≥ 0.5 ⇔ 累計約 4.2 位元；誤避率也用這個）。 */
export const ABILITY_HIGH = 0.5;
/** 單一次派隊算「超前」的位元。 */
export const AHEAD_ACT_BITS = 1;
/** 方向錯：他派過的隊照觀察者的後驗有紅的機率。 */
export const WRONG_DIRTY = 0.9;
/** 方向對：他超前的那一隊照觀察者的後驗乾淨的機率。 */
export const RIGHT_CLEAN = 0.8;
/** 湖的宣告和後驗矛盾：宣藍但 P(紅) ≥ 這個值，或宣紅但 P(紅) ≤ 1 − 這個值。 */
export const LAKE_CONTRA = 0.9;

/** 軸 1 身分光譜的五格。 */
export type SpectrumBin = 'ironRed' | 'leanRed' | 'neutral' | 'leanBlue' | 'ironBlue';
export const SPECTRUM_LABEL: Readonly<Record<SpectrumBin, string>> = { ironRed: '鐵紅', leanRed: '偏紅', neutral: '中立', leanBlue: '偏藍', ironBlue: '鐵藍' };
/** P(紅) 的切點：≥ 0.95 鐵紅、≥ 0.6 偏紅、> 0.3 中立、> 0.05 偏藍、其他鐵藍（開局 4／9 ≈ 0.44 在中立）。 */
export const SPECTRUM_CUTS = { ironRed: 0.95, leanRed: 0.6, leanBlue: 0.3, ironBlue: 0.05 } as const;
export function spectrumBin(pRed: number): SpectrumBin {
  if (pRed >= SPECTRUM_CUTS.ironRed) return 'ironRed';
  if (pRed >= SPECTRUM_CUTS.leanRed) return 'leanRed';
  if (pRed > SPECTRUM_CUTS.leanBlue) return 'neutral';
  if (pRed > SPECTRUM_CUTS.ironBlue) return 'leanBlue';
  return 'ironBlue';
}
/** 尊重的權重：0.4 ＋ 0.6·a。 */
const RESPECT_BASE = 0.4;
const PENDING_W = 0.5;
const MERLIN_W = 2;
const FAKE_W = -1;
const WRONG_W = -0.5;
const WRONG_TILT = 1;

const popcount = (x: number): number => { let c = 0; while (x) { x &= x - 1; c++; } return c; };

export interface AbilityRead {
  id: string;
  /** 派隊、投票、湖各幾位元（投票已打折）。 */
  prop: number;
  vote: number;
  lake: number;
  bits: number;
  /** 0–1。 */
  a: number;
  /** 他當隊長的每一次提議（`voteHistory` 的索引）各幾位元（方向驗證用）。 */
  props: { i: number; bits: number }[];
}

const abilityByRecord = new WeakMap<PublicRecord, Map<string, ReadonlyMap<string, AbilityRead>>>();

/** 每一家「像能力者的程度」（觀察者自己除外；只用公開紀錄，所以每一家只算一次，十個觀察者共用——只能讀）。 */
export function abilityReads(obs: PlayerObservation, opts: Readonly<BayesOptions>): Map<string, AbilityRead> {
  const rec = publicRecordOf(obs);
  let m = abilityByRecord.get(rec);
  if (!m) { m = new Map(); abilityByRecord.set(rec, m); }
  const key = bayesOptionsId(opts);
  let all = m.get(key);
  if (!all) { all = everyAbility(obs, opts); m.set(key, all); }
  const out = new Map(all);
  out.delete(obs.myPlayerId);
  return out;
}

function everyAbility(obs: PlayerObservation, opts: Readonly<BayesOptions>): Map<string, AbilityRead> {
  const out = new Map<string, AbilityRead>();
  for (const id of obs.allPlayerIds) out.set(id, { id, prop: 0, vote: 0, lake: 0, bits: 0, a: 0, props: [] });
  const reads = proposalReads50(obs);
  const ids = obs.allPlayerIds;
  obs.voteHistory.forEach((v: VoteRecord, i) => {
    const r = reads[i];
    if (!r) return;
    const forced = v.attempt >= 5;
    const lead = out.get(v.leader);
    // 強制局的隊長選擇空間小（一定出發），算一半
    if (lead) {
      const b = ((forced ? 0.5 : 1) * BETA_TEAM_50 * r.d) / Math.LN2;
      lead.prop += b;
      lead.props.push({ i, bits: b });
    }
    if (forced) return;
    const pc = Math.min(1, Math.max(0, Math.exp(r.actual)));
    for (const id of ids) {
      if (id === v.leader) continue;
      const f = out.get(id);
      if (!f) continue;
      const vote = v.votes[id];
      if (vote === undefined) continue;
      const on = v.team.includes(id);
      const abnormal = on ? vote === false : vote === true;
      if (!abnormal) continue;
      const pa = pc * bayesVoteCell(opts, 'good', on, false, v.round) + (1 - pc) * bayesVoteCell(opts, 'good', on, true, v.round);
      const pAct = vote ? pa : 1 - pa;
      const bits = Math.log2(Math.max(pa, 1 - pa) / Math.max(pAct, 1e-6));
      if (bits > 0) f.vote += VOTE_BITS_WEIGHT * bits;
    }
  });
  lakeReads50(obs).forEach((r, li) => {
    const l = (obs.lakeHistory ?? [])[li];
    if (!r || !l) return;
    const f = out.get(l.holderId);
    if (f) f.lake += (BETA_LAKE_50 * r.d) / Math.LN2;
  });
  for (const f of out.values()) {
    f.bits = f.prop + f.vote + f.lake;
    f.a = 1 - Math.exp(-f.bits / ABILITY_SCALE_BITS);
  }
  return out;
}

/**
 * 來源的狀態（兩軸交叉）：`loyal` 合理；`ahead` 超前、還沒驗證；`respect` 超前、方向對；`extend` 超前、方向對、又落在鐵藍（確認梅林）；
 * `wrong` 超前、方向錯（修正、換分支）；派西的雙拇指：`pending` 未定、`merlin` 確認梅林、`fake` 確認莫甘娜。
 */
export type SourceState = 'loyal' | 'ahead' | 'respect' | 'extend' | 'wrong' | 'pending' | 'merlin' | 'fake';
/** 不加「像能力者」那一項的狀態。 */
export const TRUSTED_STATES: ReadonlySet<SourceState> = new Set<SourceState>(['respect', 'extend', 'pending', 'merlin']);

export interface Post { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number }

/** 一個後驗裡某一家是紅的機率。 */
export function redShare(post: Post, id: string): number {
  const b = post.bitOf(id);
  if (!b) return 0;
  let s = 0;
  let t = 0;
  for (let j = 0; j < post.worlds.length; j++) { t += post.wts[j]; if (post.worlds[j] & b) s += post.wts[j]; }
  return t > 0 ? s / t : 0;
}

/** 一隊（遮罩）在一個後驗裡紅的人數 ≥ need 的機率。 */
export function dirtyIn(post: Post, team: readonly string[], need: number): number {
  const m = team.reduce((acc, id) => acc | post.bitOf(id), 0);
  let s = 0;
  let t = 0;
  for (let j = 0; j < post.worlds.length; j++) { t += post.wts[j]; if (popcount(post.worlds[j] & m) >= need) s += post.wts[j]; }
  return t > 0 ? s / t : 0;
}

export interface SourceInfo { id: string; state: SourceState; weight: number; a: number }

/**
 * 每一個來源（觀察者以外、派過隊的人）的信任狀態與權重。`thumbs` = 派西的雙拇指（其他角色 = []），`own` = 觀察者自己的後驗（確認梅林、確認錯誤用）。
 */
export function sourceStates(obs: PlayerObservation, ability: ReadonlyMap<string, AbilityRead>, own: Post, thumbs: readonly string[], thumbSure: number): Map<string, SourceInfo> {
  const out = new Map<string, SourceInfo>();
  let merlinThumb: string | null = null;
  if (thumbs.length === 2) {
    for (const t of thumbs) if (1 - redShare(own, t) >= thumbSure) merlinThumb = t;
  }
  const me = obs.myPlayerId;
  for (const id of obs.allPlayerIds) {
    if (id === me) continue;
    const a = ability.get(id)?.a ?? 0;
    if (thumbs.includes(id)) {
      if (merlinThumb === null) out.set(id, { id, state: 'pending', weight: PENDING_W, a });
      else if (merlinThumb === id) out.set(id, { id, state: 'merlin', weight: MERLIN_W, a });
      else out.set(id, { id, state: 'fake', weight: FAKE_W, a });
      continue;
    }
    let wrong = false;
    if (a >= ABILITY_HIGH) {
      for (const v of obs.voteHistory) {
        if (v.leader !== id || v.attempt >= 5) continue;
        const members = v.team.filter((x) => x !== id && x !== me);
        if (members.length > 0 && dirtyIn(own, members, 1) >= WRONG_DIRTY) { wrong = true; break; }
      }
    }
    out.set(id, wrong ? { id, state: 'wrong', weight: WRONG_W, a } : { id, state: 'respect', weight: RESPECT_BASE + (1 - RESPECT_BASE) * a, a });
  }
  return out;
}

export interface ConsensusTerms {
  ability: Map<string, AbilityRead>;
  sources: Map<string, SourceInfo>;
  /** 每一家被派進隊的加總（打折、扣瀑布之後）。 */
  endorse: Map<string, number>;
  /** 每一家紅方對數勝算的調整。 */
  tilt: Map<string, number>;
}

/**
 * (c) 交叉堆疊：每一家的調整。`trusted` = 不加「像能力者」那一項的人（派西：確認梅林的拇指與還沒確定的雙拇指）。
 */
export function consensusTerms(obs: PlayerObservation, opts: Readonly<BayesOptions>, own: Post, thumbs: readonly string[], t: Readonly<ConsensusTuningRB>): ConsensusTerms {
  const ability = abilityReads(obs, opts);
  const sources = sourceStates(obs, ability, own, thumbs, t.consensusThumbRB);
  const me = obs.myPlayerId;
  const endorse = new Map<string, number>(obs.allPlayerIds.filter((id) => id !== me).map((id) => [id, 0]));
  const seen = new Map<string, number>();
  const delta = Math.min(1, Math.max(0, t.consensusCascadeRB));
  for (const v of obs.voteHistory) {
    if (v.attempt >= 5 || v.leader === me) continue;
    const src = sources.get(v.leader);
    if (!src) continue;
    for (const x of v.team) {
      if (x === v.leader || x === me) continue;
      const n = seen.get(x) ?? 0;
      endorse.set(x, (endorse.get(x) ?? 0) + src.weight * Math.pow(delta, n));
      if (src.weight > 0) seen.set(x, n + 1);
    }
  }
  const tilt = new Map<string, number>();
  for (const id of obs.allPlayerIds) {
    if (id === me) continue;
    const src = sources.get(id);
    const trusted = src !== undefined && (src.state === 'merlin' || src.state === 'pending');
    const a = ability.get(id)?.a ?? 0;
    let x = (trusted ? 0 : t.consensusAbilityRB * a) - t.consensusRespectRB * (endorse.get(id) ?? 0);
    if (src?.state === 'wrong') x += WRONG_TILT;
    if (x !== 0) tilt.set(id, x);
  }
  return { ability, sources, endorse, tilt };
}

/** 把調整乘到一個後驗上（正規化）。 */
export function tiltPost(post: Post, tilt: ReadonlyMap<string, number>): Post {
  const bits: [number, number][] = [];
  for (const [id, x] of tilt) { const b = post.bitOf(id); if (b) bits.push([b, x]); }
  if (bits.length === 0) return post;
  const ws = new Array<number>(post.worlds.length);
  let tot = 0;
  for (let j = 0; j < post.worlds.length; j++) {
    const w = post.worlds[j];
    let e = 0;
    for (const [b, x] of bits) if (w & b) e += x;
    ws[j] = post.wts[j] * Math.exp(e);
    tot += ws[j];
  }
  if (!(tot > 0)) return post;
  return { worlds: post.worlds, wts: ws.map((x) => x / tot), bitOf: post.bitOf };
}

export interface Consensus { base: Post; post: Post; terms: ConsensusTerms }

/**
 * 某一個視角的共識：`view` 的後驗（觀察者自己的看法；忠臣、梅林、紅方用公開視角時傳 `publicView93(obs)`）乘上共識的調整。
 * `thumbs` = 派西的雙拇指（其他 []）。沒有世界 → null。
 */
export function consensusOf(view: PlayerObservation, opts: Readonly<BayesOptions>, t: Readonly<ConsensusTuningRB>, thumbs: readonly string[] = []): Consensus | null {
  const b = bayesWorlds(view, opts);
  if (b.worlds.length === 0) return null;
  const base: Post = { worlds: b.worlds, wts: b.wts, bitOf: b.bitOf };
  const terms = consensusTerms(view, opts, base, thumbs, t);
  return { base, post: tiltPost(base, terms.tilt), terms };
}

/** 最像好人的 k 家（紅機率最低；觀察者自己除外）。 */
export function topGood(post: Post, ids: readonly string[], me: string, k = 3): string[] {
  return ids.filter((id) => id !== me).map((id) => [id, redShare(post, id)] as const).sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1)).slice(0, k).map(([id]) => id);
}
