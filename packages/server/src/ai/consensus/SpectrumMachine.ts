/**
 * 共識層的五格狀態機（站長 12/05 修正，轉述：不用連續值；扣掉自己場上 9 家，每家放進五格之一；換格要有明確的觸發事件；
 * 總數要守住；一家的格子由多個獨立來源交叉驗證——只有一個來源支持最多到「偏」，兩個以上獨立來源一致才進「鐵」；照派、跟票不算獨立來源）。
 *
 * 兩個軸（百科讀資訊 SOP：wiki-50／wiki-125〈能力者與超前資訊的條件關係〉、〈身分光譜〉）：
 *   軸 1 身分光譜：鐵紅／偏紅／中立／偏藍／鐵藍（`SpectrumBin`）。Bayes 後驗只當「往哪邊換、換到哪一格為止」的依據，對外輸出與決策都用格子。
 *   軸 2 資訊合理性：合理／待定／超前（`AheadClass`），由「只有公開資訊的忠臣」模型下的位元（`abilityReads`）離散化。
 *
 * 事件照時間順序：每一次提議（派隊＋投票）、每一局的任務結果、每一個湖。每一個事件之後：
 *   1. 後驗 = 觀察者（自己的視角；忠臣＝公開視角）看到這個事件為止的 Bayes 後驗；超前程度 = 公開視角的 `abilityReads`。
 *   2. 每一個來源的狀態（兩軸交叉，`SourceState`）：超前（或待定）且他派過的隊被驗成有紅、或湖的宣告和後驗矛盾 → 方向錯（壞人能力者）；
 *      超前且他超前的隊被驗成乾淨 → 方向對（好人能力者），他又在鐵藍 → 延伸（確認梅林）；超前還沒驗證 → 未定；其他 → 合理。
 *      派西的雙拇指：未定，直到一根進鐵藍（確認梅林，另一根＝確認莫甘娜）。
 *   3. 從頭重算每一家的獨立來源（所以某個來源後來被證實／證偽，他之前所有的動作一起重新評估）：
 *      任務結果（每一局一個來源：成功 → 隊上的人偏藍、有失敗 → 隊上的人偏紅）；湖（持湖者不在紅的格子：宣告的方向）；
 *      方向對／延伸／確認梅林的來源：他超前的派隊（不是照派）、隊外贊成 → 隊上的人偏藍，他自己偏藍；
 *      方向錯／確認莫甘娜：他派隊、隊外贊成的人偏紅，他自己偏紅；超前未定：他自己偏紅（雙拇指以外的能力者是紅的）。
 *      合理的派隊、照派、正常票（跟票）都是公開資訊的瀑布，不算來源。同一個來源對同一家只算一次。
 *   4. 只有來源集合有變（或某條鐵邏輯成立：後驗 ≥ 0.999／≤ 0.001）的人才重新定格：格子 = 後驗的格子，但紅（藍）那邊
 *      「一致的來源數 − 相反的來源數」≥ 2 才能到鐵、≥ 1 才能到偏，否則中立。沒有新來源的人不換格（機率飄不會換格）。
 *      例外（站長 2026-12-10 裁定：問「只靠任務撐住的偏格，之後的任務或湖可不可以退回中立」，答「改」）：任務結果或湖之後，偏紅（偏藍）那一邊的
 *      來源全部是任務來源（Q:k）的人，用同一條規則重判，只准退回中立、不准升級；鐵格、結論層、鐵邏輯模組的格子不動（`machineStats.questOnlyNeutral`）。
 *   5. 連鎖推論（站長 12/05：鐵規則，轉述）：某家是鐵紅 → 回頭掃描整份紀錄，派過他、贊成過含他的隊的人各多一個紅的來源「C:他」；
 *      某家是鐵藍 → 他進鐵藍之後派隊沒放他的隊長各多一個紅的來源「N:他」（只算進鐵藍之後：否則第 1 局每一個隊長都會中，見文件）。
 *      連鎖來源是鐵規則：不看後驗——一個來源到偏紅、加上另一個獨立的紅來源（一致的 − 相反的 ≥ 2）到鐵紅。在同一個事件裡反覆做到不再變。
 *   6. 總數：鐵紅＋偏紅 ≤ 4、鐵藍＋偏藍 ≤ 5（超過的從後驗最弱的降回中立；`ironRuler` 位元 1：鐵邏輯模組定的偏格也算在內，一樣像的一起退）；鐵紅滿 4 → 其他人鐵藍；鐵藍滿 5 → 其他人鐵紅。
 *      鐵紅超過 4 家 = 前面某一格判錯 → 回溯：從不是鐵邏輯、後驗最弱的鐵紅開始，把讓他進鐵紅的來源（優先連鎖來源）記成這一家「已證偽」，
 *      之後不再算，重新定格，直到不超過（`machineStats.backtrack`）。
 * 每一次換格都記下觸發的來源（`history`）。
 *
 * 證據的優先序（站長 12/05 第二次裁定，轉述）：自己的內建資訊 ≥ 任務結果 ≥ 湖 ≥ 派隊＋黑白球。
 *   - 結論層（`factOf`）：觀察者自己的確定層（`buildCertainty`：自己的陣營、能力者看到的、自己的湖）——L0（任務計數＋內建資訊）確定的紅／好
 *     直接定鐵紅／鐵藍；L0 不確定時，L1（再加上湖，A0 好人持湖者照實宣告）確定的也定鐵。結論層蓋過任何行為讀法（鐵邏輯模組的讀法、
 *     自己的來源），和結論相反的讀法作廢、記在那一家的 `voided`、計數（`machineStats.overruled`），觸發字串寫出作廢了哪些。
 *     例：abc 出 oxx、defg 出 ooxx → 4 紅都在這 7 人 → 另外 3 人不管行為怎樣都是鐵藍。
 *   - 來源層：湖高於行為——一家的湖來源一致（全部說好或全部說紅）時，相反方向的行為來源（派隊、隊外贊成、本身、連鎖）作廢。
 *     任務結果不是個人的結論（同隊幾個人共用一個結果），只透過結論層蓋過讀法。
 *   - 「要避開」（超前未定、拇指未定）也照這個優先序：結論層定好、或湖一致說好的人不避開（`avoids`）。
 *
 * 快取（同一個觀察者、同一段公開紀錄只算一次；快取鍵只有座位與紀錄的雜湊；有 `obs.gameId` 時一局一份，見 `gameCaches`，#435）。
 */
import type { PlayerObservation, VoteRecord } from '../types';
import { bayesWorlds, type BayesOptions } from '../belief/BayesBelief';
import { publicView93 } from '../Round93';
import { buildCertainty } from '../belief/Certainty';
import { ironProviderGenRB, ironProviderRB, type IronVerdict } from './ironInterface';
import { abilityReads, dirtyIn, redShare, SPECTRUM_LABEL, spectrumBin, type AbilityRead, type Post, type SpectrumBin } from './ConsensusLayer';

/** 軸 2：合理／待定／超前。 */
export type AheadClass = 'rational' | 'pending' | 'ahead';
export const AHEAD_LABEL: Readonly<Record<AheadClass, string>> = { rational: '合理', pending: '待定', ahead: '超前' };
/** 累計幾位元算超前（a ≥ 0.5）、幾位元算待定。 */
export const AHEAD_BITS = 6 * Math.LN2;
export const PENDING_BITS = 2;
/** 單一次派隊算超前的位元（方向驗證、派隊來源用）。 */
export const ACT_BITS = 1;
/** 方向錯／方向對的門檻（觀察者的後驗）。 */
export const WRONG_DIRTY_M = 0.9;
export const RIGHT_CLEAN_M = 0.8;
/** 鐵邏輯：後驗到這裡就直接進鐵（不用數來源）。 */
export const IRON_LOGIC = 0.999;
const RED_MAX = 4;
const BLUE_MAX = 5;

export function aheadClass(bits: number): AheadClass {
  if (bits >= AHEAD_BITS) return 'ahead';
  if (bits >= PENDING_BITS) return 'pending';
  return 'rational';
}

/** 來源狀態（兩軸交叉）。 */
export type MachineSource = 'rational' | 'unverified' | 'right' | 'extend' | 'wrong' | 'thumbPending' | 'thumbMerlin' | 'thumbFake';
export const SOURCE_LABEL: Readonly<Record<MachineSource, string>> = {
  rational: '合理', unverified: '超前未定', right: '超前方向對', extend: '延伸（確認梅林）', wrong: '超前方向錯',
  thumbPending: '拇指未定', thumbMerlin: '拇指確認梅林', thumbFake: '拇指確認莫甘娜',
};

export interface SeatState {
  id: string;
  bin: SpectrumBin;
  ahead: AheadClass;
  source: MachineSource;
  /** 支持紅、支持藍的獨立來源（鍵）。 */
  red: string[];
  blue: string[];
  pRed: number;
  bits: number;
  /** 進鐵藍的事件（連鎖推論「沒放他」從這之後算）。 */
  ironBlueSince?: number;
  /** 回溯時證偽、之後不再算的來源鍵。 */
  rejected: string[];
  /** 鐵邏輯模組記下、不換格的事實（例：V-OVER「認定的好人裡有紅」）。 */
  facts?: string[];
  /** 這一格是鐵邏輯模組定的（模組不再這樣判就重新定格）。 */
  moduleBin?: boolean;
  /** 結論層（任務計數＋內建資訊、湖＋任務）定的方向；有值時格子就是鐵紅／鐵藍。 */
  fact?: 'red' | 'blue';
  /** 因為和高層的結論（或一致的湖）相反而作廢的讀法（來源鍵；`M:` = 鐵邏輯模組的判定）。 */
  voided?: string[];
}

/** 診斷計數：回溯幾次、連鎖推論推出幾個鐵紅、高層結論作廢幾條低層讀法（量測用，不影響決策）。 */
export const machineStats = { steps: 0, backtrack: 0, chainIron: 0, overruled: 0, questOnlyNeutral: 0 };

export interface BinChange { event: number; round: number; eventLabel: string; seat: string; from: SpectrumBin; to: SpectrumBin; trigger: string }

export interface MachineState {
  /** 事件數（0 = 開局）。 */
  events: number;
  seats: Map<string, SeatState>;
  history: BinChange[];
  /** 最後一個事件的後驗與超前讀法（決策同分時用）。 */
  post: Post | null;
  ability: Map<string, AbilityRead>;
  /** 用哪一把尺算的（`spectrumMachine` 的 `ruler`；0 = 照舊）。 */
  ruler: number;
}

type Ev = { kind: 'prop'; i: number; nv: number; qThrough: number; nl: number; round: number }
  | { kind: 'quest'; r: number; nv: number; qThrough: number; nl: number; round: number }
  | { kind: 'lake'; li: number; nv: number; qThrough: number; nl: number; round: number };

const seatNo = (id: string): string => { const n = Number(id.replace(/\D/g, '')); return `${n === 10 ? 0 : n}家`; };

/** 公開紀錄 → 時間順序的事件（任務 r 在那一局通過的提議之後，湖 r 在任務 r 之後）。 */
function eventsOf(obs: PlayerObservation): Ev[] {
  const quests = [...obs.questHistory].sort((a, b) => a.round - b.round);
  const lakes = obs.lakeHistory ?? [];
  const out: Ev[] = [];
  let qi = 0;
  let li = 0;
  let qThrough = 0;
  let nv = 0;
  const flush = (round: number): void => {
    for (;;) {
      const q = quests[qi];
      const l = lakes[li];
      const qr = q ? q.round : Infinity;
      const lr = l ? l.round : Infinity;
      if (Math.min(qr, lr) >= round) return;
      if (qr <= lr) { qThrough = q.round; qi++; out.push({ kind: 'quest', r: q.round, nv, qThrough, nl: li, round: q.round }); } else { li++; out.push({ kind: 'lake', li: li - 1, nv, qThrough, nl: li, round: l.round }); }
    }
  };
  obs.voteHistory.forEach((v, i) => {
    flush(v.round);
    nv = i + 1;
    out.push({ kind: 'prop', i, nv, qThrough, nl: li, round: v.round });
  });
  flush(Infinity);
  return out;
}

function prefixOf(obs: PlayerObservation, e: Ev): PlayerObservation {
  const lakes = (obs.lakeHistory ?? []).slice(0, e.nl);
  return {
    ...obs,
    voteHistory: obs.voteHistory.slice(0, e.nv),
    questHistory: obs.questHistory.filter((q) => q.round <= e.qThrough),
    questResults: (obs.questResults ?? []).slice(0, e.qThrough),
    lakeHistory: lakes,
    myLakeResults: (obs.myLakeResults ?? []).filter((r) => lakes.some((l) => l.round === r.round && l.holderId === obs.myPlayerId)),
    currentRound: Math.max(1, e.round),
    proposedTeam: [],
  } as PlayerObservation;
}

function eventLabel(obs: PlayerObservation, e: Ev): string {
  if (e.kind === 'prop') { const v = obs.voteHistory[e.i]; return `第 ${v.round}-${v.attempt} 次提議（${seatNo(v.leader)}派）`; }
  if (e.kind === 'quest') { const q = obs.questHistory.find((x) => x.round === e.r); return `任務 ${e.r}（${(q?.failCount ?? 0) > 0 ? `${q?.failCount} 張失敗` : '成功'}）`; }
  const l = (obs.lakeHistory ?? [])[e.li];
  return `湖 ${e.li + 1}（${seatNo(l.holderId)}驗${seatNo(l.targetId)}，${l.declaredClaim === 'good' ? '宣藍' : l.declaredClaim === 'evil' ? '宣紅' : '沒宣告'}）`;
}

/** 來源鍵 → 給人看的字。 */
export function sourceKeyLabel(k: string): string {
  const [t, x] = k.split(':');
  if (t === 'Q') return `任務 ${x}`;
  if (t === 'L') return `湖（${seatNo(x)}的宣告）`;
  if (t === 'T') return `${seatNo(x)}的派隊`;
  if (t === 'V') return `${seatNo(x)}的隊外贊成`;
  if (t === 'S') return `${seatNo(x)}本身（方向已驗證）`;
  if (t === 'A') return `${seatNo(x)}本身（超前未定）`;
  if (t === 'C') return `連鎖：派過／贊成過鐵紅${seatNo(x)}`;
  if (t === 'N') return `連鎖：沒放鐵藍${seatNo(x)}`;
  return k;
}

const isRedBin = (b: SpectrumBin): boolean => b === 'ironRed' || b === 'leanRed';
const isBlueBin = (b: SpectrumBin): boolean => b === 'ironBlue' || b === 'leanBlue';

function sameTeam(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/** `ruler` 的第三個位元（`AgentTuning.ironReadBelief` 位元 4）。 */
export const RULER_EXPOSED = 4;

/** 自己的後驗到這裡以下，「超前未定」和鐵邏輯模組的偏紅都不再算，就是普通的好人候選（`ironRuler` 位元 2；一開始每個人是 4／9）。 */
export const AHEAD_TRUST_RED = 0.25;
/** 一開始每個人是紅的份量（九個人裡四個紅）。 */
const START_RED = 4 / 9;

/**
 * 「洗清」（`ironRuler` 位元 2；wiki-125「能力者的資訊要被驗證」）：坐過零失敗任務，或湖過他、信得過的人都說他是好人；而且自己現在看，他不比一開始更像紅的。
 * 任務成功只代表沒有人出失敗（wiki-24），湖說好只代表他的身分不比持湖的人低（wiki-66）：
 * 所以持湖的人要是自己，或自己看他像好人（後驗 `AHEAD_TRUST_RED` 以下），只是還沒有紅的理由不夠。
 */
function clearedBy(obs: PlayerObservation, me: string, post: Post, prev: ReadonlyMap<string, SeatState>, id: string): boolean {
  if (redShare(post, id) > START_RED) return false;
  const trusted = (h: string): boolean => h === me || (!isRedBin(prev.get(h)?.bin ?? 'neutral') && redShare(post, h) <= AHEAD_TRUST_RED);
  if (obs.questHistory.some((q) => (q.failCount ?? 0) === 0 && q.team.includes(id))) return true;
  const said = (obs.lakeHistory ?? []).filter((l) => l.targetId === id && l.declaredClaim !== 'none' && trusted(l.holderId));
  return said.length > 0 && said.every((l) => l.declaredClaim === 'good');
}

/** 一個事件之後的來源狀態（用事件前的格子判斷拇指與湖的可信度）。 */
function sourceStatesM(obs: PlayerObservation, me: string, post: Post, ability: Map<string, AbilityRead>, prev: Map<string, SeatState>, thumbs: readonly string[], ruler: number): Map<string, MachineSource> {
  const out = new Map<string, MachineSource>();
  let merlinThumb: string | null = null;
  if (thumbs.length === 2) for (const t of thumbs) if (prev.get(t)?.bin === 'ironBlue') merlinThumb = t;
  for (const id of obs.allPlayerIds) {
    if (id === me) continue;
    if (thumbs.includes(id)) { out.set(id, merlinThumb === null ? 'thumbPending' : merlinThumb === id ? 'thumbMerlin' : 'thumbFake'); continue; }
    const ab = ability.get(id);
    const cls = aheadClass(ab?.bits ?? 0);
    if (cls === 'rational') { out.set(id, 'rational'); continue; }
    let wrong = false;
    let right = false;
    for (const p of ab?.props ?? []) {
      const v = obs.voteHistory[p.i];
      if (!v || v.attempt >= 5) continue;
      const members = v.team.filter((x) => x !== id && x !== me);
      if (members.length === 0) continue;
      const d = dirtyIn(post, members, 1);
      if (d >= WRONG_DIRTY_M) wrong = true;
      else if (1 - d >= RIGHT_CLEAN_M && p.bits >= ACT_BITS) right = true;
    }
    for (const l of obs.lakeHistory ?? []) {
      if (l.holderId !== id || l.declaredClaim === 'none') continue;
      const pr = redShare(post, l.targetId);
      if ((l.declaredClaim === 'good' && pr >= WRONG_DIRTY_M) || (l.declaredClaim === 'evil' && pr <= 1 - WRONG_DIRTY_M)) wrong = true;
    }
    const cleared = (ruler & 2) !== 0 && clearedBy(obs, me, post, prev, id);
    // 給過錯的方向、後來被洗清：就是普通的好人候選。不再壓著他，也不拿他別次給對的方向替別人撐藍。
    if (wrong) out.set(id, cleared ? 'rational' : 'wrong');
    else if (right) out.set(id, prev.get(id)?.bin === 'ironBlue' ? 'extend' : 'right');
    else out.set(id, cls !== 'ahead' || cleared || ((ruler & 2) !== 0 && redShare(post, id) <= AHEAD_TRUST_RED) ? 'rational' : 'unverified');
  }
  return out;
}

/** 從頭重算每一家的獨立來源。 */
function supportsOf(obs: PlayerObservation, me: string, post: Post, src: Map<string, MachineSource>, ability: Map<string, AbilityRead>, prev: Map<string, SeatState>, ruler: number): Map<string, { red: Set<string>; blue: Set<string> }> {
  const out = new Map<string, { red: Set<string>; blue: Set<string> }>();
  for (const id of obs.allPlayerIds) if (id !== me) out.set(id, { red: new Set(), blue: new Set() });
  const add = (id: string, side: 'red' | 'blue', key: string): void => { const s = out.get(id); if (s) s[side].add(key); };
  for (const q of obs.questHistory) {
    const side = (q.failCount ?? 0) > 0 ? 'red' : 'blue';
    for (const id of q.team) add(id, side, `Q:${q.round}`);
  }
  for (const l of obs.lakeHistory ?? []) {
    if (l.declaredClaim === 'none' || l.holderId === me) continue;
    const hb = prev.get(l.holderId)?.bin;
    if (hb && isRedBin(hb)) continue;
    // 持湖的人自己看比一開始更像紅的（還沒到偏紅的格子也算）：他說的好不能替別人撐藍（位元 2）。
    // 退回中立、沒有更像紅的人說的話照舊算（站長 12/10 裁定 1 的連帶效應），所以這裡不用「洗清」那條比較嚴的線。
    if ((ruler & 2) !== 0 && l.declaredClaim === 'good' && redShare(post, l.holderId) > START_RED) continue;
    add(l.targetId, l.declaredClaim === 'good' ? 'blue' : 'red', `L:${l.holderId}`);
  }
  // 鐵紅的人帶誰、挺誰，不能替那個人撐藍（湖上面已經擋了）。
  const mute = (id: string): boolean => (ruler & RULER_EXPOSED) !== 0 && prev.get(id)?.bin === 'ironRed';
  const bitsAt = new Map<string, Map<number, number>>();
  for (const [id, ab] of ability) bitsAt.set(id, new Map(ab.props.map((p) => [p.i, p.bits])));
  obs.voteHistory.forEach((v: VoteRecord, i) => {
    if (v.leader === me) return;
    const s = src.get(v.leader);
    const prevV = i > 0 ? obs.voteHistory[i - 1] : undefined;
    const copy = prevV !== undefined && prevV.round === v.round && sameTeam(prevV.team, v.team);
    const members = v.team.filter((x) => x !== v.leader && x !== me);
    if (!copy && v.attempt < 5) {
      const b = bitsAt.get(v.leader)?.get(i) ?? 0;
      if (!mute(v.leader) && (s === 'thumbMerlin' || ((s === 'right' || s === 'extend') && b >= ACT_BITS))) for (const x of members) add(x, 'blue', `T:${v.leader}`);
      if (s === 'wrong' || s === 'thumbFake') for (const x of members) add(x, 'red', `T:${v.leader}`);
    }
    if (v.attempt >= 5) return;
    for (const voter of obs.allPlayerIds) {
      if (voter === me || v.team.includes(voter) || v.votes[voter] !== true) continue;
      const sv = src.get(voter);
      const side = sv === 'right' || sv === 'extend' || sv === 'thumbMerlin' ? 'blue' : sv === 'wrong' || sv === 'thumbFake' ? 'red' : null;
      if (side && !(side === 'blue' && mute(voter))) for (const x of v.team) if (x !== me) add(x, side, `V:${voter}`);
    }
  });
  for (const [id, s] of src) {
    if (s === 'right' || s === 'extend' || s === 'thumbMerlin') add(id, 'blue', `S:${id}`);
    if (s === 'wrong' || s === 'thumbFake') add(id, 'red', `S:${id}`);
    if (s === 'unverified') add(id, 'red', `A:${id}`);
  }
  return out;
}

const isLakeKey = (k: string): boolean => k.startsWith('L:');
const isBehaviourKey = (k: string): boolean => !k.startsWith('Q:') && !isLakeKey(k);

/** 結論層：觀察者自己的確定層（L0 任務計數＋內建資訊優先，再來 L1 湖＋任務）。 */
function factOf(cert: ReturnType<typeof buildCertainty>, id: string): { side: 'red' | 'blue'; by: string } | null {
  if (cert.isCertRed(id, 'L0')) return { side: 'red', by: '任務計數＋內建資訊' };
  if (cert.isCertGood(id, 'L0')) return { side: 'blue', by: '任務計數＋內建資訊' };
  if (cert.isCertRed(id, 'L1*')) return { side: 'red', by: '湖＋任務' };
  if (cert.isCertGood(id, 'L1*')) return { side: 'blue', by: '湖＋任務' };
  return null;
}

/** 要不要避開這一家（超前未定、拇指未定）；結論層定好、或湖一致說好的人不避開（湖、任務高於行為）。 */
export function avoids(s: SeatState | undefined): boolean {
  if (!s || (s.source !== 'unverified' && s.source !== 'thumbPending')) return false;
  if (s.fact) return false;
  return !(s.blue.some(isLakeKey) && !s.red.some(isLakeKey));
}

const isChainKey = (k: string): boolean => k.startsWith('C:') || k.startsWith('N:');

/** 後驗的格子，照來源數封頂；有連鎖來源時是鐵規則（不看後驗）。 */
function cappedBin(p: number, red: readonly string[], blue: readonly string[]): SpectrumBin {
  const nRed = red.length;
  const nBlue = blue.length;
  const b0 = spectrumBin(p);
  if (red.some(isChainKey) && p < IRON_LOGIC && p > 1 - IRON_LOGIC) {
    const net = nRed - nBlue;
    if (net >= 2) return 'ironRed';
    if (net >= 1) return 'leanRed';
  }
  if (p >= IRON_LOGIC) return 'ironRed';
  if (p <= 1 - IRON_LOGIC) return 'ironBlue';
  if (isRedBin(b0)) {
    const net = nRed - nBlue;
    if (net >= 2) return b0;
    return net >= 1 ? 'leanRed' : 'neutral';
  }
  if (isBlueBin(b0)) {
    const net = nBlue - nRed;
    if (net >= 2) return b0;
    return net >= 1 ? 'leanBlue' : 'neutral';
  }
  return 'neutral';
}

const fnv = (h: number, s: string): number => { let x = h >>> 0; for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 0x01000193) >>> 0; return x; };
function evSig(obs: PlayerObservation, e: Ev): string {
  if (e.kind === 'prop') { const v = obs.voteHistory[e.i]; return `P${v.round}.${v.attempt}.${v.leader}.${v.team.join(',')}.${obs.allPlayerIds.filter((id) => v.votes[id] === true).join(',')}.${v.approved ? 1 : 0}`; }
  if (e.kind === 'quest') { const q = obs.questHistory.find((x) => x.round === e.r); return `Q${e.r}.${q?.team.join(',')}.${q?.failCount ?? 0}`; }
  const l = (obs.lakeHistory ?? [])[e.li];
  return `L${l.round}.${l.holderId}.${l.targetId}.${l.declaredClaim}`;
}

/** 沒有 `obs.gameId` 的呼叫（重播、量測、測試）共用的快取：照舊，滿了整個清空。 */
const cache = new Map<string, MachineState>();
/** 每一個狀態都帶後驗（世界與權重），很佔記憶體：真人全量跑 3 萬筆會到 3.5 GB。2000 筆夠一局所有視角的前綴重用。 */
export const CACHE_MAX = 2000;
/**
 * 有 `obs.gameId` 的呼叫：一局一份快取（#435）。`step()` 的結果不只看前綴（後驗會看 `gamePhase`、`currentLeader`、`failCount`），
 * 所以同一把鍵存的狀態取決於誰先算；所有局共用一份時，別的局先填、或快取在這一局中途被別的局擠到清空，都會改變這一局的決定。
 * 分局之後，一局裡每一把鍵都是這一局自己第一次算到的狀態，和全新程序只跑這一局相同。
 * 各局加起來仍以 `CACHE_MAX` 筆為限：超過時整份丟掉最久沒用的「別的局」（最近用過的排在後面）；自己這一局滿了才清自己。
 */
const gameCaches = new Map<string, Map<string, MachineState>>();
let gameEntries = 0;

/**
 * 一局打完（或不打了）：丟掉那一局的快取。只影響記憶體——之後不會再有那一局的呼叫，別的局本來就各用各的。
 * 不丟的話要等別的局把總數擠到 `CACHE_MAX` 才會放掉（每個狀態都帶後驗，2000 筆約 200MB，Render 免費機 heap 只有約 260MB）。
 */
export function releaseSpectrumGame(gameId: string): void {
  const c = gameCaches.get(gameId);
  if (!c) return;
  gameEntries -= c.size;
  gameCaches.delete(gameId);
}

function cacheOf(gameId: string | undefined): Map<string, MachineState> {
  if (gameId === undefined) return cache;
  let c = gameCaches.get(gameId);
  if (c) gameCaches.delete(gameId);
  else c = new Map();
  gameCaches.set(gameId, c);
  return c;
}

function store(gameId: string | undefined, c: Map<string, MachineState>, key: string, state: MachineState): void {
  if (gameId === undefined) {
    if (c.size >= CACHE_MAX) c.clear();
    c.set(key, state);
    return;
  }
  if (c.size >= CACHE_MAX) { gameEntries -= c.size; c.clear(); }
  for (const [id, old] of gameCaches) {
    if (gameEntries < CACHE_MAX) break;
    if (id === gameId) continue;
    gameEntries -= old.size;
    gameCaches.delete(id);
  }
  c.set(key, state);
  gameEntries++;
}

function initialState(obs: PlayerObservation, ruler: number): MachineState {
  const seats = new Map<string, SeatState>();
  for (const id of obs.allPlayerIds) if (id !== obs.myPlayerId) seats.set(id, { id, bin: 'neutral', ahead: 'rational', source: 'rational', red: [], blue: [], pRed: START_RED, bits: 0, rejected: [] });
  return { events: 0, seats, history: [], post: null, ability: new Map(), ruler };
}

/** 連鎖來源：鐵紅 x → 派過他、贊成過含他的隊的人；鐵藍 z → 他進鐵藍之後派隊沒放他的隊長。 */
function chainSources(obs: PlayerObservation, me: string, seats: Map<string, SeatState>, propEvent: readonly number[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (id: string, key: string): void => { if (id === me || !seats.has(id)) return; const s = out.get(id) ?? new Set<string>(); s.add(key); out.set(id, s); };
  // 錨：自己不是靠連鎖進鐵紅的（鐵邏輯，或不算連鎖也有兩個以上一致的來源）——暫代版只往外推一層，避免連鎖推連鎖來回震盪
  const ironRed = [...seats.values()].filter((s) => s.bin === 'ironRed' && (s.pRed >= IRON_LOGIC || s.red.filter((x) => !isChainKey(x)).length - s.blue.length >= 2)).map((s) => s.id);
  const ironBlue = [...seats.values()].filter((s) => s.bin === 'ironBlue');
  obs.voteHistory.forEach((v, i) => {
    for (const x of ironRed) {
      if (!v.team.includes(x)) continue;
      if (v.leader !== x) add(v.leader, `C:${x}`);
      if (v.attempt < 5) for (const id of obs.allPlayerIds) if (id !== x && v.votes[id] === true) add(id, `C:${x}`);
    }
    for (const z of ironBlue) {
      if (z.ironBlueSince === undefined || (propEvent[i] ?? 0) <= z.ironBlueSince) continue;
      if (!v.team.includes(z.id) && v.leader !== z.id) add(v.leader, `N:${z.id}`);
    }
  });
  return out;
}

function step(obs: PlayerObservation, e: Ev, k: number, prevState: MachineState, opts: Readonly<BayesOptions>, thumbs: readonly string[], propEvent: readonly number[], ruler: number): MachineState {
  const me = obs.myPlayerId;
  const view = prefixOf(obs, e);
  const b = bayesWorlds(view, opts);
  const label = eventLabel(obs, e);
  machineStats.steps++;
  if (b.worlds.length === 0) return { ...prevState, events: k };
  const post: Post = { worlds: b.worlds, wts: b.wts, bitOf: b.bitOf };
  const ability = abilityReads(publicView93(view), opts);
  const prev = prevState.seats;
  const src = sourceStatesM(view, me, post, ability, prev, thumbs, ruler);
  const base = supportsOf(view, me, post, src, ability, prev, ruler);
  const cert = buildCertainty(view);
  // 鐵紅／鐵藍：接上鐵邏輯模組時用它的輸出（暫代版的鐵邏輯、連鎖、回溯都停用），自己只定偏紅／中立／偏藍。
  // 傳觀察者自己的視角（模組只用公開紀錄與「自己是不是好人」：內建資訊最優先）
  const ext = ironProviderRB();
  const all = ext ? ext(view) : [];
  const verdicts = new Map<string, IronVerdict>(all.filter((v) => v.state !== 'fact').map((v) => [v.id, v] as const));
  const facts = new Map<string, string[]>();
  for (const v of all) if (v.state === 'fact') facts.set(v.id, [...(facts.get(v.id) ?? []), v.reason]);
  const seats = new Map<string, SeatState>();
  for (const [id, old] of prev) {
    seats.set(id, { ...old, rejected: [...old.rejected], pRed: redShare(post, id), source: src.get(id) ?? 'rational', ahead: aheadClass(ability.get(id)?.bits ?? 0), bits: ability.get(id)?.bits ?? 0 });
    if (ext) seats.get(id)!.facts = facts.get(id) ?? [];
  }
  // 一個事件裡可能反覆調整；歷史只記這個事件前後的淨變化與最後的觸發來源
  const lastTrig = new Map<string, string>();
  const setBin: SetBin = (s, to, trigger) => { if (s.bin === to) return; s.bin = to; lastTrig.set(s.id, trigger); };
  for (let iter = 0; iter < 4; iter++) {
    const chain = ext ? new Map<string, Set<string>>() : chainSources(view, me, seats, propEvent);
    let moved = false;
    for (const s of seats.values()) {
      const old = prev.get(s.id)!;
      const bs = base.get(s.id)!;
      let red = [...new Set([...bs.red, ...(chain.get(s.id) ?? [])])].filter((x) => !s.rejected.includes(x)).sort();
      let blue = [...bs.blue].filter((x) => !s.rejected.includes(x)).sort();
      // 優先序：結論層（任務計數＋內建資訊 > 湖＋任務）> 一致的湖 > 行為。和高層相反的低層讀法作廢、記下來
      const fact = factOf(cert, s.id);
      const verdict0 = verdicts.get(s.id);
      const voided: string[] = [];
      if (fact) {
        const opp = fact.side === 'blue' ? red : blue;
        voided.push(...opp.filter((x) => !x.startsWith('Q:')));
        if (verdict0 && (fact.side === 'blue' ? isRedBin(verdict0.state as SpectrumBin) : isBlueBin(verdict0.state as SpectrumBin))) voided.push(`M:${verdict0.reason}`);
      } else {
        const lr = red.filter(isLakeKey).length;
        const lb = blue.filter(isLakeKey).length;
        if (lb > 0 && lr === 0) voided.push(...red.filter(isBehaviourKey));
        if (lr > 0 && lb === 0) voided.push(...blue.filter(isBehaviourKey));
      }
      if (voided.length > 0) {
        red = red.filter((x) => !voided.includes(x));
        blue = blue.filter((x) => !voided.includes(x));
      }
      const oldVoid = old.voided ?? [];
      machineStats.overruled += voided.filter((x) => !oldVoid.includes(x) && !(s.voided ?? []).includes(x)).length;
      s.voided = voided;
      const p = s.pRed;
      const changedVsPrev = red.join('|') !== old.red.join('|') || blue.join('|') !== old.blue.join('|');
      const changedNow = red.join('|') !== s.red.join('|') || blue.join('|') !== s.blue.join('|');
      const ironNow = !ext && (p >= IRON_LOGIC || p <= 1 - IRON_LOGIC);
      const diff = (from: readonly string[], to: readonly string[], side: string): string[] => [...to.filter((x) => !from.includes(x)).map((x) => `+${side}：${sourceKeyLabel(x)}`), ...from.filter((x) => !to.includes(x)).map((x) => `−${side}：${sourceKeyLabel(x)}`)];
      const trig = ironNow ? '鐵邏輯' : [...diff(old.red, red, '紅'), ...diff(old.blue, blue, '藍')].join('；');
      s.red = red;
      s.blue = blue;
      let lostIron = false;
      if (fact) {
        const to: SpectrumBin = fact.side === 'red' ? 'ironRed' : 'ironBlue';
        s.fact = fact.side;
        s.moduleBin = false;
        if (s.bin !== to) {
          const vtxt = voided.length > 0 ? `；作廢 ${voided.map((x) => (x.startsWith('M:') ? `鐵邏輯模組的「${x.slice(2)}」` : sourceKeyLabel(x))).join('、')}` : '';
          setBin(s, to, `${fact.by}${vtxt}`);
          moved = true;
        }
        continue;
      }
      if (s.fact) { s.fact = undefined; lostIron = s.bin === 'ironRed' || s.bin === 'ironBlue'; if (lostIron) { setBin(s, 'neutral', '結論層：不再成立'); moved = true; } }
      if (ext) {
        const found = verdicts.get(s.id);
        // `ruler` 位元 2：連坐、說不出是誰的隊內白只是偏紅（真人局差不多一半是紅的）；後來的任務、湖讓自己的後驗回到 `AHEAD_TRUST_RED` 以下，就不再壓著他。
        const verdict = (ruler & 2) !== 0 && found?.state === 'leanRed' && p <= AHEAD_TRUST_RED ? undefined : found;
        // 模組的鐵紅／鐵藍直接定格；模組的偏紅／偏藍（連坐讀，做法 B）也直接定在那一格（是鐵邏輯推得的，不看後驗）
        if (verdict && verdict.state !== 'fact') { s.moduleBin = true; if (s.bin !== verdict.state) { setBin(s, verdict.state, `鐵邏輯模組：${verdict.reason}`); moved = true; } continue; }
        if (s.moduleBin || s.bin === 'ironRed' || s.bin === 'ironBlue') { s.moduleBin = false; setBin(s, 'neutral', '鐵邏輯模組：不再成立'); moved = true; lostIron = true; }
      }
      // 只靠任務撐住的偏格重新判定（站長 2026-12-10 裁定：問「只靠任務來源的偏紅／偏藍，之後的任務或湖可不可以讓它退回中立」，答「改」；
      // 只對這個情況蓋過 12/05 的「機率飄不換格」）：事件是任務結果或湖、來源集合沒變，這一家在偏紅（偏藍）而那一邊的來源全部是任務來源（Q:k）
      // → 用 `cappedBin` 重判，只准退回中立、不准升級。鐵格、結論層（上面已 continue）、鐵邏輯模組的格子（上面已 continue）不動。
      // 例：遊戲 B（12/09 回報）第 2 局失敗把 0 放進偏紅（來源只有任務 2），第 3 局 ooxx 之後 6、7 家的後驗已把 0 降到 0.45／0.43，原本格子不會動。
      if (!changedVsPrev && !changedNow && !lostIron && (e.kind === 'quest' || e.kind === 'lake') && (s.bin === 'leanRed' || s.bin === 'leanBlue')) {
        const sideSrc = s.bin === 'leanRed' ? red : blue;
        if (sideSrc.length > 0 && sideSrc.every((x) => x.startsWith('Q:')) && cappedBin(p, red, blue) === 'neutral') {
          setBin(s, 'neutral', `${label}：只靠任務撐住的${SPECTRUM_LABEL[s.bin]}，重新判定退回中立（後驗 ${p.toFixed(2)}）`);
          machineStats.questOnlyNeutral++;
          moved = true;
        }
      }
      if (changedVsPrev || changedNow || lostIron || (ironNow && s.bin !== (p >= IRON_LOGIC ? 'ironRed' : 'ironBlue'))) {
        let to = cappedBin(p, red, blue);
        if (ext && to === 'ironRed') to = 'leanRed';
        if (ext && to === 'ironBlue') to = 'leanBlue';
        if (to !== s.bin) { setBin(s, to, trig || lastTrig.get(s.id) || '來源重新評估'); moved = true; }
      }
    }
    if (!ext) {
      // 回溯：鐵紅超過 4 家 → 前面某一格判錯，證偽讓他進鐵紅的來源（連鎖來源優先、後驗最弱的先）
      for (let guard = 0; guard < 9; guard++) {
        const irons = [...seats.values()].filter((s) => s.bin === 'ironRed');
        if (irons.length <= RED_MAX) break;
        const cand = irons.filter((s) => s.pRed < IRON_LOGIC && !s.fact).sort((x, y) => (x.red.some(isChainKey) ? 0 : 1) - (y.red.some(isChainKey) ? 0 : 1) || x.pRed - y.pRed)[0];
        if (!cand) break;
        const bad = cand.red.some(isChainKey) ? cand.red.filter(isChainKey) : cand.red.slice(-1);
        cand.rejected.push(...bad);
        cand.red = cand.red.filter((x) => !bad.includes(x));
        machineStats.backtrack++;
        setBin(cand, cappedBin(cand.pRed, cand.red, cand.blue), `回溯：鐵紅超過 4 家，證偽 ${bad.map(sourceKeyLabel).join('、')}`);
        moved = true;
      }
    }
    if (enforceTotals(seats, setBin, !ext, (ruler & 1) !== 0)) moved = true;
    if (!moved) break;
  }
  const history = [...prevState.history];
  for (const s of seats.values()) {
    const from = prev.get(s.id)!.bin;
    if (s.bin === from) continue;
    const trigger = lastTrig.get(s.id) ?? '';
    history.push({ event: k, round: e.round, eventLabel: label, seat: s.id, from, to: s.bin, trigger });
    if (s.bin === 'ironBlue') s.ironBlueSince = k;
    else s.ironBlueSince = undefined;
    if (s.bin === 'ironRed' && trigger.includes('連鎖')) machineStats.chainIron++;
  }
  return { events: k, seats, history, post, ability, ruler };
}

type SetBin = (s: SeatState, to: SpectrumBin, trigger: string) => void;

/**
 * 總數：紅的格子 ≤ 4、藍的格子 ≤ 5；鐵紅滿 4 → 其他鐵藍；鐵藍滿 5 → 其他鐵紅（`closure`）。回傳有沒有改。
 * `strict`（`ironRuler` 位元 1；#678）：鐵邏輯模組定的偏格也算在名額裡，留後驗最像的；剛好卡在名額邊上、一樣像的一起回中立，不照座位挑一個。
 */
function enforceTotals(seats: Map<string, SeatState>, set: SetBin, closure: boolean, strict: boolean): boolean {
  let moved = false;
  const put = (s: SeatState, to: SpectrumBin, trigger: string): void => { if (s.bin !== to) { set(s, to, trigger); moved = true; } };
  const all = [...seats.values()];
  if (strict) {
    /** 偏格照像的程度留到名額滿；`like` 大 = 比較像這一邊。 */
    const fit = (iron: SpectrumBin, lean: SpectrumBin, max: number, like: (s: SeatState) => number, txt: string): void => {
      const leans = all.filter((s) => s.bin === lean).sort((a, b) => like(b) - like(a));
      const room = Math.max(0, max - all.filter((s) => s.bin === iron).length);
      if (leans.length <= room) return;
      const cut = like(leans[room]);
      for (const s of leans) if (like(s) <= cut + 1e-9) put(s, 'neutral', txt);
    };
    fit('ironRed', 'leanRed', RED_MAX, (s) => s.pRed, '總數：紅的格子至多 4 家');
    fit('ironBlue', 'leanBlue', BLUE_MAX, (s) => -s.pRed, '總數：藍的格子至多 5 家');
  }
  // 先留鐵的，再留鐵邏輯模組定的偏格（連坐讀），最後才是自己的來源定的偏格（後驗強的先）
  const keep = (s: SeatState): number => (s.fact ? -1 : s.bin === 'ironRed' || s.bin === 'ironBlue' ? 0 : s.moduleBin ? 1 : 2);
  const reds = all.filter((s) => isRedBin(s.bin)).sort((a, b) => keep(a) - keep(b) || b.pRed - a.pRed);
  for (const s of reds.slice(RED_MAX)) if (s.bin === 'leanRed' && !s.moduleBin) put(s, 'neutral', '總數：紅的格子至多 4 家');
  const blues = all.filter((s) => isBlueBin(s.bin)).sort((a, b) => keep(a) - keep(b) || a.pRed - b.pRed);
  for (const s of blues.slice(BLUE_MAX)) if (s.bin === 'leanBlue' && !s.moduleBin) put(s, 'neutral', '總數：藍的格子至多 5 家');
  if (!closure) return moved;
  if (all.filter((s) => s.bin === 'ironRed').length === RED_MAX) for (const s of all) if (s.bin !== 'ironRed') put(s, 'ironBlue', '總數：4 紅已定');
  if (all.filter((s) => s.bin === 'ironBlue').length === BLUE_MAX) for (const s of all) if (s.bin !== 'ironBlue') put(s, 'ironRed', '總數：5 藍已定');
  return moved;
}

/**
 * 這個觀察者到目前為止的五格狀態。`thumbs` = 派西的雙拇指（其他 []）。`optsKey` = 後驗設定的識別字串（快取用）。
 * 觀察者是 `obs.myPlayerId`（忠臣、梅林、紅方要公開視角時，呼叫端先 `publicView93`）。`ruler` = `AgentTuning.ironRuler`（位元 1、2），再加 `RULER_EXPOSED`。
 */
export function spectrumMachine(obs: PlayerObservation, opts: Readonly<BayesOptions>, optsKey: string, thumbs: readonly string[] = [], ruler = 0): MachineState {
  const evs = eventsOf(obs);
  const propEvent: number[] = [];
  evs.forEach((e, k) => { if (e.kind === 'prop') propEvent[e.i] = k + 1; });
  const viewKey = `${ironProviderRB() ? 'ext' : 'int'}${ironProviderGenRB()}|${ruler}|${optsKey}|${obs.myPlayerId}|${obs.myRole}|${(obs.knownEvils ?? []).join(',')}|${thumbs.join(',')}|${obs.publicLoyalView ? 1 : 0}|${(obs.myLakeResults ?? []).map((r) => `${r.round}.${r.targetId}.${r.result}`).join(',')}|${obs.allPlayerIds.join(',')}`;
  let h = fnv(0x811c9dc5, viewKey);
  let state = initialState(obs, ruler);
  const scoped = cacheOf(obs.gameId);
  for (let k = 0; k < evs.length; k++) {
    h = fnv(h, evSig(obs, evs[k]));
    const key = `${viewKey.length}|${h.toString(36)}|${k}`;
    const hit = scoped.get(key);
    if (hit) { state = hit; continue; }
    state = step(obs, evs[k], k + 1, state, opts, thumbs, propEvent, ruler);
    store(obs.gameId, scoped, key, state);
  }
  return state;
}

/** 決策用的格子分數（每一個隊員，自己除外）。 */
export const BIN_SCORE: Readonly<Record<SpectrumBin, number>> = { ironRed: -10, leanRed: -3, neutral: 0, leanBlue: 1, ironBlue: 2 };
/** 超前未定、拇指未定的人各扣 1（P1、P2、L2：避開還沒定的拇指與像能力者的人）；結論層或一致的湖說他好時不扣（`avoids`）。 */
export const AVOID_SCORE = -1;

export function seatScore(s: SeatState | undefined): number {
  if (!s) return 0;
  return BIN_SCORE[s.bin] + (avoids(s) ? AVOID_SCORE : 0);
}

export function binLabel(b: SpectrumBin): string { return SPECTRUM_LABEL[b]; }
