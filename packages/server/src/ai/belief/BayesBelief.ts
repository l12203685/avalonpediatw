/**
 * 貝氏信念（優化迴圈第 1 回合・第三階段信念引擎，2026-10-28）。
 *
 * 從確定性層的世界（L1*：規則、約定、自己的視野與湖結果）出發，每個世界乘上「在這個身分分配下，大家先前的動作會
 * 這樣發生」的機率，正規化後得到每個人是紅的後驗機率。機率表（`likelihoods.json`）是真人牌譜的彙總統計
 * （`scripts/fitBeliefLikelihoods.ts`）：
 *   - 黑白球：P(贊成 | 投票者陣營, 在不在隊上, 隊上有沒有紅, 回合段)；強制提議不算（沒有投票）；
 *   - 派隊：P(隊上有 k 個紅 | 隊長陣營, 回合段) ÷ 那個世界裡「隊長加 k 紅」的隊伍數（隊長在自己隊上的提議）；
 *   - 任務：P(失敗牌張數 | 回合, 隊上紅數)——紅方會出成功牌藏身，成功的任務也有資訊；
 *   - 湖：紅方持湖者的宣告 P(宣告 | 目標陣營)；好人持湖者說實話已經在 L1 的世界裡。
 * 自己的動作不算（自己知道自己為什麼這樣做）。每個動作用的是那個世界裡當時的身分，事件依時間逐一累加（資訊流）。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import { NEIHEI_DIFF_98, neiHeiDiffs98 } from './neiHeiRepeat98';
import { readTuning97 } from '../info/read97';
import type { PlayerObservation } from '../types';
import { ownViewChain, ownViewParents } from './ownViewLink';
import type { AgentTuning } from '../AgentTuning';
import { buildCertainty, conventionCounter } from './Certainty';
import { zoneTeamLogProb, type PriorProposal } from './ZoneModel';
import TABLE from './likelihoods.json';
import TABLE_GAMEDB from './likelihoods_gamedb.json';
import { AI_STRONG_TABLE_SOURCE, AI_TABLE_SOURCE } from '../aiTableSource';
import BOT_TABLE from './likelihoods_bot.json';
import BOT_TABLE_NEXT from './likelihoods_bot_next.json';
import STRONG_TABLE from './likelihoods_strong.json';
import STRONG_TABLE_GAMEDB from './likelihoods_strong_gamedb.json';
import STRONG_TABLE_GAMEDB_PR80 from './likelihoods_strong_gamedb_pr80.json';
// Round 26 `beliefPolicyVotes`: the INFL vote reader. A circular import (its vote features call this module's posterior inside methods only).
import { policyVoteLog } from '../infl/policyRead';
// Round 33 `beliefRecursive`: the level-1 recursive reader (its level-0 seat views call this module's posterior: `useMix` restores its state).
import { recursiveLogs, recursiveRoleShares, type RoleShare } from '../infl/recursiveRead';
import { popcount as sizeOf } from '../infl/flow';
// Round 92 `recursiveRead92`: the level-k proposal reader (its own module; it does not import this one).
import { levelKDelta92, levelKWorldIndex92 } from './levelK92';
import { percivalRead39 } from '../BlueRound39Percival';
import { blendThumbSplit74, round74Stats } from '../Round74';
// Round 50 (`loyalRationality50`, `lakePickSuspicion50`): a circular import (its public loyal views call this module's posterior inside functions only).
import { rationalityActs50, rationalityAdj50, lakePickTerms50, W50_ALL, W50_STRONG } from '../Round50';
import { viewpointLog53, viewpointTerms53 } from '../Viewpoint53';
import { missionProbScore68, missionScoreApplies68 } from '../Round68';
import { missionFailed } from '../missionFacts';
import { merlinCoverMix77 } from '../Round77';
// Round 89 `worldDM89` (Phase B): the joint (W, D, M) layer (a circular import: Round89 reads nothing from this module at load time).
import { dm89Applies, dm89Cfg, dm89Log, dm89Pre, dm89RedLakeEvil, type DM89Cfg } from '../Round89';
import { ml90Applies, ml90Cfg, ml90Weights, type Ml90Cfg } from '../Round90';
import { bite96, biteLog96 } from './bite96';
import { exposedActs, ironActs, ironReadLogs, IRON_READ_BITS, lakeAct } from './ironReads';
import { contraOnce, EVIDENCE, sourceWeights, voteReadLogs, voteReads, voteWeight, type VoteRead } from './voteReads';
// 2026-12-10 派西校正（`flowRead1210`、`percivalMerlinInfo`）：純計算，不讀這個檔案。
import { flowLogs1210, flowReadApplies, flowReadParts, pickingTeam, merlinInfoApplies1210, percivalMerlinInfo1210, percivalWorldActLogs, percivalWorldApplies, percivalWorldWeights, MERLIN_INFO_1210, PERCIVAL_THUMB_WHITE, type FlowReadCfg, type PercivalWorldCfg } from './flowRead1210';
// 2026-12-11 忠臣視角的資訊流（`loyalFlowView`）：純計算；隊長合理度用 `Round50.proposalReads50` 的 d。
import { LEADER_READS_CALIBRATE, leaderReadAdjust, leaderReadItems } from './leaderReads';
import { loyalFlowItems, loyalFlowLogs, loyalFlowOwnViewApplies, percivalConsistencyItems, percivalLeaderVision, loyalFlowViewApplies, percivalReadsOnlyApplies, PERCIVAL_SELF_TERMS, LOYAL_FLOW_READS_1215, LOYAL_FLOW_ACT_DEDUPE, LOYAL_FLOW_RED_OPPOSE, loyalFlowStrengthsOf, LOYAL_FLOW_TERMS, LOYAL_FLOW_VIEW_ONCE, type LoyalFlowItem, type LoyalFlowStrengths, type LoyalFlowViewCfg } from './loyalFlowView';
import { proposalReads50 } from '../Round50';
import { obsContentOf, publicRecordOf, type ObsContent, type PublicRecord } from '../sharedObs';

interface Table {
  vote: Record<string, [number, number]>;
  proposal: Record<string, number>;
  voteRole: Record<string, [number, number]>;
  proposalRole: Record<string, number>;
  mission: Record<string, number[]>;
  redLake: Record<string, [number, number]>;
  /** Key-round votes (R3+, red has two wins; `camp|on|red`), bot tables fitted from round 17 on (`BayesOptions.keyVoteCells`). */
  voteKey?: Record<string, [number, number]>;
  /** Round 24: a red's R3+ on-team votes split by another red on the team (`evil|alone|r3`, `evil|ally|r3`, `…|key`; `BayesOptions.redAloneCells`). */
  voteAlone?: Record<string, [number, number]>;
  /** Round 24: the 鐵咬 vote — the one member of the last failed mission a team drops (`good` / `evil`; `BayesOptions.biteCell`). */
  voteBite?: Record<string, [number, number]>;
}
/** The human table: the frozen snapshot, or the game-database refit with `AVALON_AI_TABLES=gamedb` (`aiTableSource.ts`; default snapshot). */
const T = (AI_TABLE_SOURCE === 'gamedb' ? TABLE_GAMEDB : TABLE) as unknown as Table;
/** The same tables fitted on bot self-play (`scripts/fitBeliefLikelihoods.ts --bots`; `BayesOptions.botTables`). */
const TB_CURRENT = BOT_TABLE as unknown as Table;
/** The refit candidate (`BayesOptions.botTablesNext`): fitted on the latest defaults, measured against the current table. */
const TB_NEXT = BOT_TABLE_NEXT as unknown as Table;
let TB = TB_CURRENT;
/**
 * Round 26 `beliefStrongTables` (Edward 2026-11-04「一套讀人模型」): the tables fitted on the strong-facet players' actions, backed off to
 * all humans (`scripts/fitBeliefLikelihoods.ts --strong`). When on it replaces the human table and the bot-table weight is not used.
 */
const TS = (AI_STRONG_TABLE_SOURCE === 'gamedb-pr80' ? STRONG_TABLE_GAMEDB_PR80
  : AI_STRONG_TABLE_SOURCE === 'gamedb' ? STRONG_TABLE_GAMEDB : STRONG_TABLE) as unknown as Table;
/**
 * The human-side table the posterior being computed reads per component (`T`, or `TS` with `BayesOptions.strongTables`): votes,
 * proposals, missions, red lake; and the bot-table weight of each (0 where the strong table is read). `BayesOptions.strongParts`
 * narrows the strong table to some components (a diagnostic of which bot-table reads carry self-play).
 */
let TH = T;
let THP = T;
let THM = T;
let THL = T;
let mixV = 0;
let mixP = 0;
let mixM = 0;
let mixL = 0;
let partsKey = 0;
/** The bot table the mission cells are read from (`TB`, or the refit one alone: `BayesOptions.botMissionNext`). */
let TBM = TB_CURRENT;
/**
 * The bot-table weight of the posterior being computed (`BayesOptions.botTables`; 0 = the human tables alone). Set by
 * `posterior()` for the duration of one synchronous computation, so the helpers below read it without threading it.
 */
let mix = 0;
const blend = (human: number, bot: number): number => (mix > 0 ? (1 - mix) * human + mix * bot : human);
const blendW = (m: number, human: number, bot: number): number => (m > 0 ? (1 - m) * human + m * bot : human);

/**
 * Memo of the blended table lookups for the current `mix` (the posterior asks the same few hundred cells millions of
 * times per game; building the string keys was ~40% of a game's CPU). Pure cache: same numbers as the uncached path.
 */
interface ProbMemo { vote: Float64Array; voteLog: Float64Array; proposal: Float64Array; mission: Float64Array; alone: Float64Array }
// One store keyed by every input of the cached cells (blend weight, which bot table for votes/proposals and for missions, strong parts):
// the old per-store numeric key `m * 100 + parts` collided (e.g. m 0.1 + parts 5 and m 0 + parts 15 both 15) and the strong store ignored
// `next`/`missionNext`, so a posterior could read cells cached by an earlier call made with other options.
const memos = new Map<string, ProbMemo>();
const newMemo = (): ProbMemo => ({ vote: new Float64Array(64).fill(NaN), voteLog: new Float64Array(128).fill(NaN), proposal: new Float64Array(48).fill(NaN), mission: new Float64Array(216).fill(NaN), alone: new Float64Array(8).fill(NaN) });
let memo: ProbMemo = newMemo();
memos.set('0|0|0|0', memo);
/** The arguments of the last `useMix` (round 33: a posterior computed inside another — the recursive reader's level-0 seat views — restores them). */
type MixArgs = [number, boolean, boolean, boolean, number];
let mixArgs: MixArgs = [0, false, false, false, 15];
function useMix(m: number, next = false, missionNext = false, strong = false, parts = 15): void {
  mixArgs = [m, next, missionNext, strong, parts];
  const sp = strong ? (parts > 0 ? parts & 15 : 15) : 0;
  partsKey = sp;
  mix = sp === 15 ? 0 : m;
  TH = sp & 1 ? TS : T; mixV = sp & 1 ? 0 : m;
  THP = sp & 2 ? TS : T; mixP = sp & 2 ? 0 : m;
  THM = sp & 4 ? TS : T; mixM = sp & 4 ? 0 : m;
  THL = sp & 8 ? TS : T; mixL = sp & 8 ? 0 : m;
  TB = next ? TB_NEXT : TB_CURRENT;
  TBM = next || missionNext ? TB_NEXT : TB_CURRENT;
  const mk = `${m}|${next ? 1 : 0}|${next || missionNext ? 1 : 0}|${sp}`;
  let x = memos.get(mk);
  if (!x) { x = newMemo(); memos.set(mk, x); }
  memo = x;
}
const CAMP_INDEX: Record<string, number> = { good: 0, evil: 1, merlin: 2, morgana: 3 };

const bucket = (round: number): string => (round <= 2 ? 'r12' : 'r3');
const smooth = (hit: number, n: number): number => (hit + 1) / (n + 2);

/**
 * `camp` = 'good' | 'evil', or a role key 'merlin' | 'morgana' (the role tables, Percival's thumbs). `keyRound`: a key-round vote
 * (R3+, red has two wins) read from the table's `voteKey` cells when it has them (`BayesOptions.keyVoteCells`; camps only).
 */
function voteProbIn(t: Table, camp: string, on: boolean, hasRed: boolean, round: number, keyRound = false): number {
  if (keyRound && camp !== 'merlin' && camp !== 'morgana') {
    const kc = t.voteKey?.[`${camp}|${on ? 'on' : 'off'}|${hasRed ? 'red' : 'clean'}`];
    if (kc) return smooth(kc[0], kc[1]);
  }
  const key = `${camp}|${on ? 'on' : 'off'}|${hasRed ? 'red' : 'clean'}|${bucket(round)}`;
  const c = (camp === 'merlin' || camp === 'morgana' ? t.voteRole[key] : t.vote[key]) ?? [1, 2];
  return smooth(c[0], c[1]);
}

const CAMP_NAMES = ['good', 'evil', 'merlin', 'morgana'] as const;
/** log P(vote) by camp index (good 0, evil 1, merlin 2, morgana 3) — the memoized form of `Math.log(voteProb(…))`. */
function voteLogIx(ci: number, on: boolean, hasRed: boolean, r3: boolean, approve: boolean, keyRound = false): number {
  const idx = (keyRound ? 64 : 0) | (ci << 4) | (on ? 8 : 0) | (hasRed ? 4 : 0) | (r3 ? 2 : 0) | (approve ? 1 : 0);
  let lp = memo.voteLog[idx];
  if (Number.isNaN(lp)) {
    lp = Math.log(voteProb(CAMP_NAMES[ci], on, hasRed, r3 ? 3 : 1, approve, keyRound));
    memo.voteLog[idx] = lp;
  }
  return lp;
}

function proposalProbIx(ci: number, r3: boolean, k: number): number {
  return proposalProb(CAMP_NAMES[ci], r3 ? 3 : 1, k);
}

function voteProb(camp: string, on: boolean, hasRed: boolean, round: number, approve: boolean, keyRound = false): number {
  const ci = CAMP_INDEX[camp];
  const idx = ci === undefined ? -1 : (keyRound ? 32 : 0) | (ci << 3) | (on ? 4 : 0) | (hasRed ? 2 : 0) | (round <= 2 ? 0 : 1);
  let p = idx >= 0 ? memo.vote[idx] : NaN;
  if (Number.isNaN(p)) {
    p = blendW(mixV, voteProbIn(TH, camp, on, hasRed, round, keyRound), voteProbIn(TB, camp, on, hasRed, round, keyRound));
    if (idx >= 0) memo.vote[idx] = p;
  }
  return approve ? p : 1 - p;
}

/** log P(vote) of the bitten seat (`biteCell`): 1 = bot table (human if missing), 2 = human table; null when no cell. */
const biteMemo = new Map<string, number | null>();
function biteVoteLog(mode: number, red: boolean, approve: boolean): number | null {
  const k = `${TH === TS ? 'S' : ''}${TB === TB_NEXT ? 'n' : 'c'}|${mode}|${red ? 1 : 0}|${approve ? 1 : 0}`;
  if (biteMemo.has(k)) return biteMemo.get(k)!;
  const cell = red ? 'evil' : 'good';
  const c = (mode === 1 && TH !== TS ? TB.voteBite?.[cell] : undefined) ?? TH.voteBite?.[cell];
  const v = c ? Math.log(approve ? smooth(c[0], c[1]) : 1 - smooth(c[0], c[1])) : null;
  biteMemo.set(k, v);
  return v;
}

/** log P(vote) of a red on the team, R3+, from the `voteAlone` cells (bot table only); Infinity when the cell is missing (`redAloneCells`). */
function redAloneVoteLog(alone: boolean, keyRound: boolean, approve: boolean): number {
  const at = (alone ? 4 : 0) | (keyRound ? 2 : 0) | (approve ? 1 : 0);
  const had = memo.alone[at];
  if (!Number.isNaN(had)) return had;
  // The strong table carries its own `voteAlone` cells (round 26); otherwise only the bot table has them.
  const src = TH === TS ? TS : mixV > 0 ? TB : undefined;
  const c = src ? src.voteAlone?.[`evil|${alone ? 'alone' : 'ally'}|${keyRound ? 'key' : 'r3'}`] ?? (keyRound ? src.voteAlone?.[`evil|${alone ? 'alone' : 'ally'}|r3`] : undefined) : undefined;
  let v = Infinity;
  if (c) {
    const pBot = smooth(c[0], c[1]);
    const p = TH === TS ? pBot : blendW(mixV, voteProbIn(T, 'evil', true, true, 3, keyRound), pBot);
    v = Math.log(approve ? p : 1 - p);
  }
  memo.alone[at] = v;
  return v;
}

function proposalProbIn(t: Table, camp: string, round: number, k: number): number {
  const tab = camp === 'merlin' || camp === 'morgana' ? t.proposalRole : t.proposal;
  let total = 0;
  for (let j = 0; j <= 5; j++) total += (tab[`${camp}|${bucket(round)}|${j}`] ?? 0) + 1;
  return ((tab[`${camp}|${bucket(round)}|${k}`] ?? 0) + 1) / total;
}

function proposalProb(camp: string, round: number, k: number): number {
  const ci = CAMP_INDEX[camp];
  const idx = ci === undefined || k < 0 || k > 5 ? -1 : ci * 12 + (round <= 2 ? 0 : 6) + k;
  let p = idx >= 0 ? memo.proposal[idx] : NaN;
  if (Number.isNaN(p)) {
    p = blendW(mixP, proposalProbIn(THP, camp, round, k), proposalProbIn(TB, camp, round, k));
    if (idx >= 0) memo.proposal[idx] = p;
  }
  return p;
}

function missionProbIn(t: Table, round: number, reds: number, fails: number): number {
  const d = t.mission[`${round}|${reds}`];
  if (!d) return fails === reds ? 0.9 : 0.1;
  const n = d.slice(0, reds + 1).reduce((a, b) => a + b + 1, 0);
  return ((d[fails] ?? 0) + 1) / n;
}

/** Round 92: the mission likelihood the posterior uses (P(fail cards | round, reds on the team)), for the information value of a team. */
export function missionProbPublic(round: number, reds: number, fails: number): number {
  return missionProb(round, reds, fails);
}

function missionProb(round: number, reds: number, fails: number): number {
  if (fails > reds) return 0;
  const idx = round >= 1 && round <= 6 && reds >= 0 && reds <= 5 && fails >= 0 && fails <= 5 ? ((round - 1) * 6 + reds) * 6 + fails : -1;
  let p = idx >= 0 ? memo.mission[idx] : NaN;
  if (Number.isNaN(p)) {
    p = blendW(mixM, missionProbIn(THM, round, reds, fails), missionProbIn(TBM, round, reds, fails));
    if (idx >= 0) memo.mission[idx] = p;
  }
  return p;
}

/**
 * Round 56 `missionRole56`: human 10-player missions (`games_cache.json`, 2,241 games; `scripts/fitRound56.ts`), fail-card counts by
 * `round|reds on the team|Oberon on the team (0/1)` (index = fail cards). Two reds with Oberon fail double far more often; Oberon alone hides more.
 */
export const MISSION_OBERON_56: Readonly<Record<string, readonly number[]>> = {
  '1|1|0': [180, 714],
  '1|1|1': [114, 126],
  '1|2|0': [82, 142, 14],
  '1|2|1': [32, 155, 108],
  '1|3|0': [8, 17, 1, 0],
  '1|3|1': [7, 23, 12, 0],
  '2|1|0': [44, 766],
  '2|1|1': [71, 164],
  '2|2|0': [45, 204, 39],
  '2|2|1': [9, 127, 173],
  '2|3|0': [10, 32, 5, 0],
  '2|3|1': [2, 41, 39, 7],
  '2|4|1': [1, 1, 9, 1, 0],
  '3|1|0': [22, 568],
  '3|1|1': [27, 142],
  '3|2|0': [28, 114, 52],
  '3|2|1': [2, 56, 111],
  '3|3|0': [6, 10, 3, 20],
  '3|3|1': [3, 13, 7, 25],
  '3|4|1': [0, 3, 1, 0, 94],
  '4|1|0': [247, 157],
  '4|1|1': [65, 75],
  '4|2|0': [2, 4, 87],
  '4|2|1': [34, 15, 27],
  '4|3|0': [0, 0, 8, 19],
  '4|3|1': [0, 1, 14, 18],
  '4|4|1': [0, 0, 0, 7, 32],
  '5|1|0': [4, 138],
  '5|1|1': [3, 25],
  '5|2|0': [0, 1, 6],
  '5|2|1': [0, 5, 17],
  '5|3|0': [0, 1, 0, 1],
  '5|3|1': [0, 0, 0, 2],
  '5|4|1': [0, 0, 0, 0, 13]
};

/**
 * Round 56: P(fails | round, reds, Oberon on the team?) = the mixed table's P(fails | round, reds) × the human ratio
 * P_h(fails | round, reds, oberon) / P_h(fails | round, reds) (both +1 smoothed), renormalized over 0..reds.
 */
function missionProbRole56(round: number, reds: number, fails: number, oberon: boolean): number {
  if (fails > reds) return 0;
  const a = MISSION_OBERON_56[`${round}|${reds}|${oberon ? 1 : 0}`];
  const b = MISSION_OBERON_56[`${round}|${reds}|${oberon ? 0 : 1}`];
  if (!a) return missionProb(round, reds, fails);
  const k = reds + 1;
  const na = a.reduce((x, y) => x + y, 0);
  const nb = b ? b.reduce((x, y) => x + y, 0) : 0;
  let tot = 0;
  let mine = 0;
  for (let f = 0; f <= reds; f++) {
    const pa = ((a[f] ?? 0) + 1) / (na + k);
    const pm = ((a[f] ?? 0) + (b ? b[f] ?? 0 : 0) + 1) / (na + nb + k);
    const x = missionProb(round, reds, f) * (pa / pm);
    tot += x;
    if (f === fails) mine = x;
  }
  return tot > 0 ? mine / tot : 0;
}

function redLakeProb(targetRed: boolean): number {
  const at = (t: Table): number => { const c = t.redLake[targetRed ? 'evil' : 'good'] ?? [1, 2]; return smooth(c[0], c[1]); };
  return blendW(mixL, at(THL), at(TB));
}

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

interface Posterior {
  worlds: readonly number[];
  /** Normalized weight of each world (sums to 1); empty when there is no world. */
  wts: number[];
  bitOf: (id: string) => number;
  maskOf: (ids: readonly string[]) => number;
}

/**
 * 座位 → 位元（`Certainty` 的順序：在 `allPlayerIds` 的位置；沒有的 id = 0），同一個座位陣列只做一份。
 * 後驗會留得比一個決定久（照內容共用）：兩個函式寫在外面，才不會連著 `posteriorWith` 裡那一整包（紀錄、觀察、每一票）。
 */
const seatBits = new WeakMap<readonly string[], { n: number; bitOf: Posterior['bitOf']; maskOf: Posterior['maskOf'] }>();
function seatBitsOf(ids: readonly string[]): { bitOf: Posterior['bitOf']; maskOf: Posterior['maskOf'] } {
  let s = seatBits.get(ids);
  if (!s || s.n !== ids.length) {
    const bits = new Map(ids.map((id, i) => [id, 1 << i] as const));
    const bitOf = (id: string): number => bits.get(id) ?? 0;
    s = { n: ids.length, bitOf, maskOf: (t) => t.reduce((m, id) => m | bitOf(id), 0) };
    seatBits.set(ids, s);
  }
  return s;
}

const caches = new Map<string, WeakMap<PlayerObservation, Posterior>>();
/** 選項的識別字串：內容一樣就一樣（照選項物件記住；其他模組照選項分快取用）。 */
export const bayesOptionsId = (o: Readonly<BayesOptions>): string => level0Signature(o);

/** Round 39 review: a stable signature of the recursive reader's level-0 options (memoized per options object). */
const level0Sigs = new WeakMap<BayesOptions, string>();
const level0SigIds = new Map<string, string>();
const LEVEL0_SIGS_MAX = 4096;
let nextSigId = 0;
function level0Signature(o: BayesOptions | undefined): string {
  if (!o) return '-';
  let sig = level0Sigs.get(o);
  if (sig === undefined) {
    const json = JSON.stringify(o, (_k, v: unknown) => (v instanceof Map ? [...v.entries()] : v instanceof Set ? [...v] : v));
    let id = level0SigIds.get(json);
    if (id === undefined) {
      if (level0SigIds.size >= LEVEL0_SIGS_MAX) level0SigIds.clear(); // 編號不重用：清掉只會多算，不會拿到別組選項的
      id = String(nextSigId++);
      level0SigIds.set(json, id);
    }
    sig = id;
    level0Sigs.set(o, sig);
  }
  return sig;
}

export interface BayesOptions {
  /**
   * `beliefBotTables` (Edward 2026-10-30): weight of the likelihood tables fitted on bot self-play (`likelihoods_bot.json`)
   * against the human ones — the blues read what their current opponents actually do (bot reds vote off-team for a team
   * with a teammate 95% and almost never otherwise, which the human tables read as nearly nothing). 0 = human only.
   */
  botTables?: number;
  /** Read with the refit bot table (`likelihoods_bot_next.json`) instead of the current one (`beliefBotTablesNext`). */
  botTablesNext?: boolean;
  /**
   * Read only the mission cells (fail cards | round, reds on the team) from the refit bot table, the votes / proposals / lake
   * from the current one (`beliefBotMissionNext`, round 15: the reds hide on R1 since round 14, which the current table — fitted
   * before that — reads as all but impossible).
   */
  botMissionNext?: boolean;
  /**
   * `bayesThumbRoles` (optimization loop round 3): for Percival, in every world the good thumb is Merlin and
   * the red one Morgana — their actions are read with the role tables (`voteRole`, `proposalRole`), so the
   * posterior tells the thumbs apart.
   */
  thumbRoles?: boolean;
  /**
   * `percivalThumbLogic` (round 3, Edward 2026-10-29): Percival's two thumbs are exactly one Merlin and one Morgana,
   * and Merlin's information is right while Morgana's need not be. In a world where a thumb is Merlin, its proposals
   * (R3+ or the forced fifth; the doomed R1–R2 ones are skipped: 派拇指躲刺) come from the players Merlin sees as
   * clean (the blues and the unseen Mordred) — two or more reds on them is all but impossible, exactly one red must
   * be Mordred — and from R3 on it does not approve a team holding a red it sees. In a world where the thumb is
   * Morgana, the usual red tables.
   */
  strictMerlin?: boolean;
  /**
   * `loyalMerlinRead` (round 5, loyals): in every world one of the blues is Merlin (who, averaged over; and which
   * red is the Mordred he cannot see, averaged over). From R3 that blue's votes follow a Merlin model on "the team
   * holds a red Merlin sees": 1 = the human Merlin table (approves such a team 25.7%), 2 = strict (all but never;
   * its proposals from the seen-clean pool too). 0 = off. Loyal viewers only (Percival: `strictMerlin`).
   */
  merlinMixture?: number;
  /**
   * `merlinZoneSignal` (round 5, Edward 2026-10-29): Merlin cuts zones with its R1–R2 non-forced proposals (no seen red
   * on the team, the thumbs in the gaps; `ZoneModel.ts`) instead of 派拇指躲刺. With it on, the strict Percival model and
   * the loyal Merlin mixture read those proposals with the zone model (averaged over which red is the unseen Mordred).
   */
  zoneMerlin?: boolean;
  /**
   * `merlinLoyalStyle` (round 5, Edward 2026-10-29): Merlin proposes like a loyal but never with a red it sees, in every
   * round — so the R1–R2 non-forced proposals of the Merlin candidate read with the strict model too (no seen red;
   * uniform over the clean picks), instead of being skipped as 派拇指躲刺.
   */
  merlinEarlyStrict?: boolean;
  /**
   * `merlinDoomedPublicHalf` (round 22, with `merlinEarlyStrict`): the share of the Merlin candidate's R1–R2 non-forced proposals that come
   * from the seen-clean pool (the rest follow the public loyal view, read as a generic blue's): those proposals read with the mixture
   * q · strict + (1 − q) · generic. Absent / 1 = all strict.
   */
  merlinEarlyMix?: number;
  /** With `merlinEarlyMix`: only this round's doomed proposals are mixed (the other round's stay strict); 0 / absent = both (round 22 `merlinDoomedPublic` 3 / 4). */
  merlinEarlyMixRound?: number;
  /**
   * Round 77 `merlinCover77` (with `merlinEarlyMix`): the generic share of the Merlin candidate's R1–R2 non-forced proposals reads with the
   * good-leader row of the proposal table — there Merlin sends the team a loyal of his seat sends — instead of the Merlin row (which says a
   * Merlin all but never holds a red, and would turn the covered proposals into evidence against the true Merlin). Absent = the Merlin row.
   */
  merlinEarlyGood?: boolean;
  /**
   * `beliefKeyVoteCells` (round 17): key-round votes (R3+, red has two wins) read from the bot table's `voteKey` cells — since
   * round 16 the reds white a key team off the team only when it can pass, so key-round votes differ from the other R3+ votes.
   */
  keyVoteCells?: boolean;
  /**
   * `percivalMorganaR1` (round 17, Percival): since round 16 only the assassin (and Mordred) hide on R1 — a lone Morgana fails. In
   * Percival's worlds the red thumb is Morgana: an R1 mission whose only red is that thumb all but never succeeds.
   */
  morganaR1?: boolean;
  /**
   * Round 24 `beliefRedAloneCells`: a red's R3+ on-team vote reads from the bot table's `voteAlone` cells — split by whether another red
   * is on the team (in this world) — instead of the pooled `evil|on|red` cell (Mordred alone on a team mostly rejects; the others never do).
   */
  redAloneCells?: boolean;
  /**
   * Round 24 `beliefBiteCell`: 鐵咬 — on a non-forced proposal that keeps every member of the last failed mission but one (X, off the
   * team, not the leader), X's vote reads from the `voteBite` cells by camp (an innocent X knows the fail came from the others;
   * white = 認壞) instead of the generic off-team cell. 1 = the bot table's cells, 2 = the human table's.
   */
  biteCell?: number;
  /**
   * Round 26 `beliefStrongTables`: read every action with the strong-player tables (`likelihoods_strong.json`: strong-facet top-5 seats,
   * backed off to all humans) instead of the human / bot tables — the one reading model for everyone (Edward 2026-11-04). The bot-table
   * weight is ignored; the key-round, red-alone and bite cells come from the strong table.
   */
  strongTables?: boolean;
  /** With `strongTables`: which components read the strong table (1 votes, 2 proposals, 4 missions, 8 red lake; the rest the usual tables). Absent = all. */
  strongParts?: number;
  /**
   * Round 26 `beliefPolicyVotes` (Edward 2026-11-04: read each vote as the voter's own function of the INFL he had then): every vote reads
   * from the strong-fitted INFL policy model (`infl/policyRead.ts`, `policy_strong.json`) — roles decided jointly per world, its own Merlin
   * layer — instead of the vote cells; the loyal Merlin layer keeps only Merlin's proposals.
   */
  policyVotes?: boolean;
  /** Round 26 `beliefTemper`: the power (0, 1] on the vote terms (incl. the loyal Merlin layer); absent / 1 = none. */
  voteTemper?: number;
  /** Round 26 `beliefTemper`: the power (0, 1] on the proposal terms; absent / 1 = none. */
  proposalTemper?: number;
  /** Round 28 `beliefLeadTemper`: the vote / proposal powers while the viewer picks a team (`gamePhase` team_select); absent = the ones above. */
  leadVoteTemper?: number;
  leadProposalTemper?: number;
  /** Round 28 `beliefLeadStrong`: while the viewer picks a team, read with the strong tables (`strongTables`) — votes and proposals keep their powers. */
  leadStrongTables?: boolean;
  /**
   * Round 33 `beliefRecursive` (Edward 2026-11-09「資訊流遞迴調整與修正」): the level-1 recursive reader (`infl/recursiveRead.ts`) — each vote
   * and proposal of j reads as the output of j's own decision function on j's level-0 posterior at that moment (public prefix + j's private
   * information in the world). 1 = votes and proposals, 2 = votes only, 3 = proposals only; 4 = the round-34 role mixture (every player's whole
   * record read under one role — loyal, Percival, Merlin, the reds — decided jointly per world; the loyal Merlin layer is not used). Replaces the
   * vote / proposal cells it covers.
   */
  recursive?: number;
  /** With `recursive`: the level-0 options j's own posterior is computed with (the same options without `recursive`). */
  recursiveLevel0?: BayesOptions;
  /** Round 33 `beliefLeadRecursive`: the recursive mode while the viewer picks a team (`gamePhase` team_select) only. */
  leadRecursive?: number;
  /** Round 34 `beliefRecursiveNoLead`: with `recursive`, a team pick (`gamePhase` team_select) still reads with the level-0 posterior. */
  recursiveNoLead?: boolean;
  /** Round 35 `beliefRecursiveLeadScope`: where a team pick reads the recursive posterior (0 all, 1 none, 2 R2 after an R1 fail, 3 R1–R2, 4 R2, 5 R3+, 6 = 2 for Percival only). */
  recursiveLeadScope?: number;
  /** Round 36 `beliefLeadBlend`: with `leadRecursive`, the weight of the recursive posterior in a team pick (0 = off: the recursive posterior alone). */
  leadBlend?: number;
  /**
   * Round 38 `ownView` (Edward 2026-11-10: a loyal picks among the few teams consistent with his own earlier thinking and the information flow):
   * while the viewer picks a non-forced team, his posterior starts from his own prior — a per-seat log-odds offset on each other player
   * (`sigma`; fixed from the game's first proposal on, and a separate random draw on that first proposal itself, see `ownViewOffsets`),
   * lower for the players he proposed earlier (`keep`) — instead of the same flat prior every loyal shares. The record then
   * updates it as usual, so the offsets decide only where the record says little. `scope`: 1 loyal, 2 + Percival, 3 + Merlin's public-view pick.
   */
  ownView?: { sigma: number; keep: number; scope: number; maxRound?: number; loyalMaxRound?: number };
  /**
   * Round 38 `beliefPendingProposal` (checklist BL-01): while the viewer votes, the proposal on the table is read as a proposal too (it enters
   * `voteHistory` only after the vote, so the vote rules scored the team on a posterior that had not read it).
   */
  pendingProposal?: boolean;
  /** Round 42 follow-up `beliefPendingSkip43`: situations where the pending proposal is not read (bit 1: on the team, R3, red under two wins; bit 2: on the team, R3; bit 4: loyal seats only). */
  pendingSkip?: number;
  /** Round 40 `beliefLakeCal40`: power on another holder's lake declaration term (blue seats only; 1 = as before). */
  lakeCal?: number;
  /** Round 41 `beliefLakeIso41` (BL-cal): per-lake isotonic recalibration of P(another holder is red) (loyal / Percival seats only). */
  lakeIso?: boolean;
  /**
   * Round 46 `beliefLakePick45`: another holder's lake also carries who he chose to inspect. In a world where the holder is red, the
   * target is red with probability `lakePick` spread over the red seats he could inspect, blue with 1 − `lakePick` over the blue ones
   * (no red / no blue to inspect: uniform over the other kind); a blue holder is uniform (a constant). Blue seats only (red frozen).
   */
  lakePick?: number;
  /**
   * Round 38 `beliefThumbNoStain`: for Percival, a failed R1–R3 mission with exactly one thumb on it says nothing about which thumb is Merlin
   * (human records: that thumb is Merlin 43–52%; self-play 44–52%) — the mission term is averaged over the two thumb assignments.
   */
  thumbNoStain?: boolean;
  /**
   * Round 40 `percivalRead39=1`: Percival's posterior takes its thumb split from the round-39 fitted read (`percivalRead39`). The split is set
   * before the round-38 `ownView` offsets; at his own team picks where `ownView` applies, those offsets act on top of it, so there the thumb
   * split is the read's only before Percival's own prior (at votes it is the read's exactly).
   */
  thumbRead39?: boolean;
  /**
   * Round 74 `thumbBlend74` (Round74.ts): Percival's thumb split is the log-odds mix of the posterior's and the round-39 fitted read's
   * (weight on the read; 1 = `thumbRead39`). Within each thumb assignment the worlds keep their weights. 0 / undefined = off.
   */
  thumbBlend74?: number;
  /**
   * Round 48 `beliefRecalib=1` (methods_backlog.md 第 2 節, Platt at the world level): blue seats only, the posterior's log world weights
   * times b_r for the viewer's current round r (index r − 1; rounds past the end use the last entry) — wts ∝ wts^b_r. b < 1 pulls the
   * posterior toward its prior (the human records: the default is overconfident from round 3 on, Platt slope 0.72 / 0.53 / 0.45 in R3–R5).
   */
  recalibPower?: readonly number[];
  /** Round 48 `beliefRecalib=2`: blue seats only, the vote / proposal powers (`voteTemper` / `proposalTemper`) times m_r for the current round. */
  recalibTemper?: readonly number[];
  /** Round 48 `beliefRecalib=3`: the recalibration is not used while the viewer votes (`gamePhase` team_vote: the vote thresholds were set on the old posterior). */
  recalibNoVote?: boolean;
  /**
   * Round 48 `beliefConventionTremble=ε` (methods_backlog.md 第 3 節, DeepRole's tremble): blue seats only, the posterior starts from the L0
   * worlds and a world that breaks a table convention (A0 / A1 / A2, `Certainty.conventionCounter`) is weighted by ε per broken convention
   * (a truthful good holder's declaration by 1 − ε) instead of being removed. The certainty layer stays hard.
   */
  conventionTremble?: number;
  /**
   * Round 56b `trembleConventions56b`: which conventions `conventionTremble` softens (bit 1 = A0, 2 = A1, 4 = A2); the others stay hard in
   * the belief (a world breaking one is dropped, as at L1). Absent / 0 / 7 = all three (round 48). Fallbacks mirror `enumerateL1Staged`: no
   * world keeps the hard ones → A0 alone (when hard), then L0 — both without convention weights.
   */
  conventionTrembleMask?: number;
  /**
   * Round 50 `loyalRationality50`: blue seats only, every other seat's red log-odds plus the fitted residual weights × how hard its public
   * actions are to justify for a loyal with the public record of that moment (`Round50.rationalityAdj50`). `noVote`: not at the viewer's own votes.
   */
  rationality50?: { scale: number; noVote: boolean; weights?: 'all' };
  /** Round 53 `viewpoint53`: blue seats only, every other seat's proposal read from its leader's public-loyal viewpoint (`Viewpoint53.ts`). */
  viewpoint53?: { scale: number; skipForced: boolean; power?: number; cover?: { share: number; rounds: number } };
  /** `evidenceOnce`（位元；voteReads.ts）：只給藍方座位。1 = 同一個核心的第 k 次提議（和它的票）照 `sourceWeights` 打折。沒有 = 關。 */
  evidenceOnce?: number;
  /** 內部用：`evidenceOnce` 的上層讀法已經拿掉的那一份後驗。 */
  evidenceBase?: boolean;
  /** `ironReadBelief`（位元；ironReads.ts）：好人座位、10 人局，在所有讀法之上。沒有 = 關。 */
  ironReads?: number;
  /**
   * Round 57 `blueVoteTemper57` (site owner 2026-11-20「對上 AI/弱真人/一般真人/強真人 你都可能會需要做調整 但不會過度」): blue seats only. The vote
   * power (`voteTemper`, from `beliefTemper`) is replaced by this value; proposals keep theirs. Human-table profiles only (`humanProfile.ts`):
   * human votes carry less information than the baseline reads (per-tier human-replay Brier, `scripts/humanProfileStudy.ts`). Red seats, the
   * views a red seat projects and the recursive reader's level 0 keep `voteTemper` (red frozen).
   */
  blueVoteTemper?: number;
  /**
   * Round 56 `missionRole56`: blue seats only, 10-player games. The mission term of each world is averaged over which of its reds is Oberon
   * (Merlin: one of the reds he sees), each mission's fail cards read from the table scaled by the human Oberon-on-the-team ratio (`MISSION_OBERON_56`).
   */
  missionRole56?: boolean;
  /**
   * Round 68 `missionScore68` (bits: 1 = R4, 2 = R3; `Round68.ts`): blue seats only. The mission term scaled by the human
   * ratio P_h(fails | round, red already has two wins, reds) / P_h(fails | round, reds) (`MISSION_SCORE_68`).
   */
  missionScore68?: number;
  /**
   * Round 91 `retroWhite91` (Realism91.ts; site owner 11/30「要從任務結果去返回去檢視那個行為的好壞」): blue seats only. Off-team votes on a proposal
   * that went and succeeded (R3+, non-forced): an approver in a world where it is red × e^(−s·RETRO_A), a rejecter × e^(+s·RETRO_R). Absent = off.
   */
  retroWhite91?: number;
  /**
   * Round 95 `neiHeiRead95` (Round95.ts; practice feedback 12/2「不吃我資訊就別派我」): blue seats only. An in-team reject (內黑) by another seat
   * (not the leader) on a non-forced proposal counts λ more times, with the same temper as the other votes: + λ·log P(reject | voter's camp,
   * on the team, team has red). (A first version added it untempered: blue −11.4 pp in self-play — far too strong; round 95.)
   * Absent = off.
   */
  neiHeiRead95?: number;
  /** Round 95 `neiHeiRounds95`: 3 = `neiHeiRead95` reads R3+ in-team rejects only. */
  neiHeiRounds95?: number;
  /**
   * Round 96 `biteRead96` (Round96.ts, belief/bite96.ts; site owner 12/03「極化的動作……鐵咬 照派」): blue seats only. Another seat's non-forced
   * proposal that keeps exactly |T| − f of the last round's failed team T (鐵咬; incl. the 3+1 continuation of an earlier successful team) adds
   * b·log P(bite on exactly E | leader's camp, E holds a red, leader on T, 3+1) to every world — the human table of `bite96.ts` — untempered (the
   * default reader tempers proposals to ~0, so this is the only proposal read there).
   * Absent = off.
   */
  biteRead96?: number;
  /**
   * Round 98 `neiHeiRepeat98` = μ (`neiHeiRepeat98.ts`; owner 12/03): blue seats only. Each in-team reject by another seat, read against the team that
   * seat approved earlier overlapping it most: the difference D is whom it suspects; each world × (human cell ratio [that seat red?][D holds a red?],
   * by |D|)^μ (untempered: a calibrated marginal ratio; all worlds, the framing red voter included).
   * Absent = off.
   */
  neiHeiRepeat98?: number;
  /**
   * Round 91 `winWhiten91` (Realism91.ts): blue seats only. A successful mission whose team the viewer's own certainty proves holds a red: that mission's
   * term counts (1 − w). Absent = off.
   */
  winWhiten91?: number;
  /** Round 92 `recursiveRead92` (Round92.ts; `levelK92.ts`): blue seats only. R1–R2 non-forced proposals read through the level-d model (d = 1 / 2): + (level d − level 0) log factor per world. Absent = off. */
  recursiveRead92?: number;
  /** Round 92 `r1HideBelief92`: blue seats only. Floor on P(0 fails | R1, 1 red) when R1 succeeds (0 fails), scaling 2+ reds proportionally up to the same cap. Absent / 0 = off. */
  r1HideBelief92?: number;
  /**
   * Round 89 `worldDM89` (Round89.ts; roadmap Phase B): blue seats replace the strict Merlin mixture (loyal) and, with its Percival bit, the strict
   * thumb reads (Percival) by the joint (W, D, M) layer — soft Merlin proposal model, optional soft votes and lake terms. Absent = off.
   */
  worldDM89?: DM89Cfg;
  /** Round 50 `lakePickSuspicion50=w`: blue seats only, the mixture lake-pick term (`Round50.lakePickTerms50`). */
  lakeSusp50?: number;
  /**
   * Round 90 `mlBelief90` (`Round90.ts`, roadmap Phase C): loyal (and, by scope, Percival) seats tilt the final world weights toward the
   * trained world-posterior model's P(red) per seat (iterative proportional fitting on the same worlds). Blue seats only (red frozen).
   */
  ml90?: Ml90Cfg;
  /**
   * 2026-12-10 `flowRead1210`／`percivalMerlinInfo`（flowRead1210.ts；Edward 派西校正 Spot 2、Spot 3）：藍方忠臣／派西、10 人局，最外層——整個後驗
   * 算完之後，每個世界乘上資訊流各項的 exp(Σ)，派西再疊梅林資訊（姆指自己上隊的提議當梅林讀＋姆指分法的一致性）。不經過 temper／viewpoint53。Absent = off.
   */
  flowRead?: FlowReadCfg;
  /**
   * 2026-12-11 `loyalFlowView`（loyalFlowView.ts；Edward 忠臣 Spot 2、Spot 3、第 53 回合 Q1）：藍方忠臣（位元 4 加派西）、10 人局，`flowRead` 之下、其他讀法之上——
   * 每個世界乘上 exp(Σ 強度 × 特徵)，每一次提議當成對前面提議的回應來讀。Absent = off.
   */
  loyalFlow?: LoyalFlowViewCfg;
  /** `percivalLeaderReads`／`percivalWorldRead` 位元 2：派西在每個拇指世界裡讀其他人（`flowRead1210.ts` `percivalWorldWeights`）。Absent = off. */
  percivalWorld?: PercivalWorldCfg;
  /** `percivalWorldRead` 位元 4：隊長視角（`viewpoint53`）對「誰是梅林」的份量只算一半（和沒有它時的份量取中間，`thumbSplitWeights`）；沒有它的那一份照提議表讀，所以要記住它蓋掉的次方。只有挑隊時讀。Absent = off. */
  thumbOnce?: { proposalTemper?: number; leadProposalTemper?: number };
}

/** Near-impossible event under the strict-Merlin model. */
const STRICT_EPS = 0.03;

/** Round 38 `ownView`: does the viewer's own prior apply to this team pick, and how strongly (0 = not at all). */
export function ownViewStrength(obs: PlayerObservation, scope: number, maxRound = 0): number {
  if (maxRound > 0 && (obs.currentRound ?? 1) > maxRound) return 0;
  if (obs.gamePhase !== 'team_select' || obs.myTeam !== 'good' || obs.publicLoyalView === true) return 0;
  if (!(obs.myRole === 'loyal' || (scope >= 2 && obs.myRole === 'percival'))) return 0;
  // Round 56 `goLike56` bit 16: a pick made as the forced one keeps the own prior at its real proposal's weight.
  const fc = obs.goLikeOwnViewFc ?? obs.failCount ?? 0;
  if (fc >= 4) return 0;
  // The likelier this proposal goes on a mission (human records, `PROPOSAL_GO_RATE`), the less the own prior counts: weight 1 − go/0.3, so
  // about 0.7–1 on the R1–R2 proposals (0.5–8%), part weight on the R3–R5 proposals below 30% (R3 second 0.80, third 0.63; R3 first 25% → 0.17),
  // none from 30% up (R3 fourth 36%, R4 first 55%) and none on the forced fifth.
  const go = OWN_VIEW_GO_RATE[obs.currentRound ?? 1]?.[fc] ?? 0.3;
  return Math.max(0, 1 - go / 0.3);
}

/**
 * 這一次挑隊用得到的自己的先驗（`ownView`）；用不到 = null，後驗和沒開一樣（所以可以照內容共用）。
 * 2026-12-11：`loyalMaxRound`（`loyalFlowView` 開著）只用在開關範圍裡的座位（`loyalFlowSeatApplies`：10 人局藍方忠臣，位元 4 再加派西）；其他座位照 `maxRound`。
 * 這個階段的位元關著時（例如只開投票的 2 在挑隊）也照 `maxRound`（`loyalFlowOwnViewApplies`）。
 */
function ownPriorNow(obs: PlayerObservation, opts: Readonly<BayesOptions>): { sigma: number; keep: number; scope: number; maxRound: number } | null {
  const ov = opts.ownView;
  if (!ov) return null;
  const maxRound = (ov.loyalMaxRound !== undefined && loyalFlowOwnViewApplies(opts.loyalFlow, obs) ? ov.loyalMaxRound : ov.maxRound) ?? 0;
  return ownViewStrength(obs, ov.scope, maxRound) > 0 ? { sigma: ov.sigma, keep: ov.keep, scope: ov.scope, maxRound } : null;
}

/** Share of proposals that went on a mission (human records; the same table as `BlueRound37.PROPOSAL_GO_RATE`). */
const OWN_VIEW_GO_RATE: Readonly<Record<number, readonly number[]>> = {
  1: [0.005, 0.005, 0.005, 0.005], 2: [0.015, 0.018, 0.036, 0.082], 3: [0.25, 0.06, 0.11, 0.36], 4: [0.55, 0.21, 0.31, 0.53], 5: [0.43, 0.29, 0.32, 0.53],
};

function hash01(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) h = Math.imul(h ^ input.charCodeAt(i), 0x01000193) >>> 0;
  // one more avalanche round: FNV alone leaves the low bits of near-identical strings correlated
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
  return ((h >>> 0) + 0.5) / 4294967296;
}

/**
 * Round 38 `ownView`: the viewer's own log-odds offsets (positive = more suspicious) on the other players for this pick, or null when it does
 * not apply. From the game's first proposal on they are a hash of that (public) proposal and the seat, so every later pick of the seat starts
 * from the same view. The very first proposal of the game (no record yet) draws them from the decision's random numbers instead: a separate
 * draw, unrelated to the later offsets and not reproducible without a seeded random source (one draw per observation object). The players the viewer proposed
 * earlier in the game count `keep` less suspicious: his later picks stay with his earlier ones until the record speaks against them.
 */
export function ownViewOffsets(obs: PlayerObservation, cfg: { sigma: number; keep: number; scope: number; maxRound?: number }): Map<string, number> | null {
  const f = ownViewStrength(obs, cfg.scope, cfg.maxRound ?? 0);
  if (!(f > 0) || !(cfg.sigma > 0 || cfg.keep > 0)) return null;
  const ck = `${cfg.sigma}|${cfg.keep}|${cfg.scope}|${cfg.maxRound ?? 0}`;
  let memo = ownViewOffsetCache.get(obs);
  if (!memo) { memo = new Map(); ownViewOffsetCache.set(obs, memo); }
  const had = memo.get(ck);
  if (had) return had;
  // One draw per observation (the first proposal of a game draws from the decision's random numbers); the explanation side can hand an
  // observation another one's draws (`shareOwnViewOffsets`), the `keep` part below is always this observation's own record.
  let draws = ownViewDrawCache.get(obs) ?? inheritedDraws(obs);
  if (!draws) draws = new Map();
  ownViewDrawCache.set(obs, draws);
  let z = draws.get(ck);
  if (!z) { z = ownViewDraws(obs); draws.set(ck, z); }
  const made = ownViewOffsetsOf(obs, cfg, f, z);
  memo.set(ck, made);
  return made;
}

const ownViewOffsetCache = new WeakMap<PlayerObservation, Map<string, Map<string, number>>>();
const ownViewDrawCache = new WeakMap<PlayerObservation, Map<string, Map<string, number>>>();
/** 解釋端借過抽樣的觀察（`shareOwnViewOffsets` 的 `to`）。決策路徑從不寫進來。 */
const ownViewSharedTo = new WeakSet<PlayerObservation>();

/**
 * 解釋端重算（例如 replayRule 對複本呼叫 ForwardAgent.decide）時，AI 會從複本再做一份帶座位陣營的觀察（`linkOwnViewView`）：
 * 那份要沿用複本借到的抽樣，不然第一次派隊會重新抽、重算出另一隊。只認借過抽樣的上層（`ownViewSharedTo`），
 * 正常對局裡沒有這種上層，所以決策用的隨機數一個都不動。
 */
function inheritedDraws(obs: PlayerObservation): Map<string, Map<string, number>> | undefined {
  for (const p of ownViewParents(obs)) {
    if (ownViewSharedTo.has(p)) return ownViewDrawCache.get(p);
  }
  return undefined;
}

/**
 * 解釋端用（決策路徑不呼叫）：讓 `to` 用 `from` 那一手讀的 Round 38 `ownView` 隨機抽樣（第一次派隊前沒有紀錄當種子，是隨機抽的；之後是
 * 第一次派隊的雜湊）。`from` 交給 AI 之後，AI 會另外做一份帶座位陣營的觀察（`linkOwnViewView`）在那份上抽：有的話用那份的。
 * 只共用抽樣，`keep`（自己派過的人）照 `to` 自己的紀錄算，所以拿掉自己的一次派隊，這部分的影響還量得到。
 * `ov` 給了就先在 `to` 上算好（`from` 那邊已經抽過就不再抽，所以不動決策用掉的隨機數）。
 * 用途：「拿掉一件事重算」的觀察、出手當下複製的觀察（structuredClone 帶不走 WeakMap）要跟原本那一手讀同一組抽樣，
 * 不然第一次派隊會重新抽、拿掉第一次派隊也會換種子，解釋量到的就有一部分是雜訊。
 */
export function shareOwnViewOffsets(from: PlayerObservation, to: PlayerObservation, ov?: { sigma: number; keep: number; scope: number; maxRound?: number }): void {
  if (from === to) return;
  let draws: Map<string, Map<string, number>> | undefined;
  // AI 讀的是最後做出來的那一份觀察：從最裡面那份往回找，第一份抽過的就是它用的。
  for (const o of ownViewChain(from).reverse()) {
    const d = ownViewDrawCache.get(o);
    if (d && d.size > 0) { draws = d; break; }
  }
  if (!draws) {
    draws = ownViewDrawCache.get(from);
    if (!draws) { draws = new Map(); ownViewDrawCache.set(from, draws); }
  }
  ownViewDrawCache.set(to, draws);
  ownViewSharedTo.add(to);
  ownViewOffsetCache.delete(to);
  if (ov) ownViewOffsets(to, ov);
}

/** The per-player standard normal draws behind the offsets (same order and the same random numbers as before the split). */
function ownViewDraws(obs: PlayerObservation): Map<string, number> {
  const me = obs.myPlayerId;
  const first = obs.voteHistory[0];
  const seedStr = first ? `${first.leader}:${first.team.join(',')}` : null;
  const out = new Map<string, number>();
  for (const id of obs.allPlayerIds) {
    if (id === me) continue;
    const u1 = seedStr ? hash01(`ov1|${seedStr}|${me}|${id}`) : Math.max(1e-9, Math.random());
    const u2 = seedStr ? hash01(`ov2|${seedStr}|${me}|${id}`) : Math.random();
    out.set(id, Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2));
  }
  return out;
}

function ownViewOffsetsOf(obs: PlayerObservation, cfg: { sigma: number; keep: number; scope: number; maxRound?: number }, f: number, z: ReadonlyMap<string, number>): Map<string, number> {
  const me = obs.myPlayerId;
  const mine = new Set(obs.voteHistory.filter((v) => v.leader === me).flatMap((v) => v.team));
  const out = new Map<string, number>();
  for (const id of obs.allPlayerIds) {
    if (id === me) continue;
    out.set(id, f * (cfg.sigma * (z.get(id) ?? 0) - (mine.has(id) ? cfg.keep : 0)));
  }
  return out;
}

/** 問過的後驗：選項的簽名 → 後驗。 */
type Asked = Map<string, Posterior>;
/** 內容一樣的觀察共用的那一份（`sharedObs.ts`：複製出來的視角、別的座位推想同一個人、下一次再問）。 */
const askedByContent = new WeakMap<ObsContent, Asked>();
/** 每一份觀察問過的（`mine`）、照內容認到的（`content`：看現場的、不看現場的各一份，用到才認），和第一次問時紀錄有多長。 */
interface Asking { mine: Asked; content: (ObsContent | undefined)[]; nv: number; nq: number; nl: number }
const askedOf = new WeakMap<PlayerObservation, Asking>();

/** 後驗看不看現場（輪到誰派、派了誰、第幾次）：只有還沒表決的提議（`beliefPendingProposal`）和模型的特徵（`mlBelief90`）看。 */
const readsTable = (opts: Readonly<BayesOptions>): boolean => opts.pendingProposal === true || opts.ml90 !== undefined;

function posterior(obs: PlayerObservation, opts: Readonly<BayesOptions>): Posterior {
  let a = askedOf.get(obs);
  if (!a) {
    a = { mine: new Map(), content: [], nv: obs.voteHistory.length, nq: obs.questHistory.length, nl: obs.lakeHistory?.length ?? 0 };
    askedOf.set(obs, a);
  }
  const sig = level0Signature(opts);
  let out = a.mine.get(sig);
  if (out) return out;
  const grown = a.nv !== obs.voteHistory.length || a.nq !== obs.questHistory.length || a.nl !== (obs.lakeHistory?.length ?? 0);
  if (grown || ownPriorNow(obs, opts)) {
    // 只給這一份觀察、不共用的：挑隊時自己的先驗（`ownView`：第一次派隊的雜訊是照觀察物件抽的亂數，解釋端也會讓複本借別份的抽樣），
    // 還有第一次問過之後紀錄又長了的觀察（正式機給的是房間裡會變長的陣列；底下照觀察物件記的快取還是舊的）。
    out = layeredPosterior(obs, opts);
  } else if (opts.ownView !== undefined) {
    out = posterior(obs, under(opts, 'ownView', { ownView: undefined })); // 這裡用不到自己的先驗：和沒開一樣
  } else {
    const c = (a.content[readsTable(opts) ? 1 : 0] ??= obsContentOf(obs, readsTable(opts)));
    let asked = askedByContent.get(c);
    if (!asked) { asked = new Map(); askedByContent.set(c, asked); }
    out = asked.get(sig);
    if (!out) { out = layeredPosterior(c.obs, opts); asked.set(sig, out); }
  }
  a.mine.set(sig, out);
  return out;
}

/** `opts` 拿掉（換掉）一層的選項。同一份選項、同一層只做一次，簽名也就只算一次（`layer` 要能決定 `patch`）。 */
const layerOpts = new WeakMap<Readonly<BayesOptions>, Map<string, Readonly<BayesOptions>>>();
function under(opts: Readonly<BayesOptions>, layer: string, patch: Partial<BayesOptions>): Readonly<BayesOptions> {
  let m = layerOpts.get(opts);
  if (!m) { m = new Map(); layerOpts.set(opts, m); }
  let o = m.get(layer);
  if (!o) { o = { ...opts, ...patch }; m.set(layer, o); }
  return o;
}

/**
 * 兩根拇指誰是梅林的份量取 `base` 和 `split` 的中間（幾何平均）、每個世界裡面用 `base` 的。隊長視角（`viewpoint53`）單獨用會把份量乘成幾乎確定，
 * 拇指坐了兩次失敗的任務還翻不過來；拇指自己的派隊派西的梅林資訊（`percivalMerlinInfo1210`）也讀過，同一個動作兩邊各算一半，不算兩次。
 * 派隊是任務之前的事：拇指每坐一次失敗的任務，中間點再往 `split` 移四分之一，坐了兩次就全用 `split`。
 * 真人牌譜的比較見 `docs/ai/PERCIVAL_CALIBRATION.md`。
 */
function thumbSplitWeights(obs: PlayerObservation, base: Posterior, split: Posterior): Posterior {
  const [a, b] = (obs.knownWizards ?? []).map(base.bitOf);
  const side = (w: number): 0 | 1 | 2 => ((w & a) === 0 && (w & b) !== 0 ? 0 : (w & b) === 0 && (w & a) !== 0 ? 1 : 2);
  const [now, want] = [[0, 0, 0], [0, 0, 0]];
  base.worlds.forEach((w, i) => { now[side(w)] += base.wts[i]; });
  split.worlds.forEach((w, i) => { want[side(w)] += split.wts[i]; });
  if (!(now[0] > 0 && now[1] > 0 && want[0] > 0 && want[1] > 0)) return base;
  const both = now[0] + now[1];
  const failed = (id: string): number => (obs.questHistory ?? []).filter((q) => (q.failCount ?? 0) > 0 && q.team.includes(id)).length;
  const m = Math.min(1, 0.5 + 0.25 * Math.max(...(obs.knownWizards ?? []).map(failed)));
  const mid = [0, 1].map((k) => (want[k] / (want[0] + want[1])) ** m * (now[k] / both) ** (1 - m));
  const f = [0, 1].map((k) => ((mid[k] / (mid[0] + mid[1])) * both) / now[k]);
  return { ...base, wts: base.wts.map((x, i) => { const k = side(base.worlds[i]); return k === 2 ? x : x * f[k]; }) };
}

/** 這一局要兩張失敗才算輸。 */
const twoFailsIn = (obs: PlayerObservation) => (round: number): boolean => (AVALON_CONFIG[obs.allPlayerIds.length]?.questFailsRequired[round - 1] ?? 1) >= 2;

function layeredPosterior(obs: PlayerObservation, opts: Readonly<BayesOptions>): Posterior {
  // `ironReadBelief`（ironReads.ts）：鐵讀法補到真人的命中率，最外面一層（要先看下面每一層已經照同一個動作讀了多少）。
  // 派西也在最外面：它只在兩個拇指世界裡面各自補，誰是梅林的份量照 `thumbOnce` 定好的，和放在裡面是同一個分法。
  if (opts.ironReads !== undefined && evidenceSeat(obs) && obs.allPlayerIds.length === 10) {
    return ironReadPosterior(obs, posterior(obs, under(opts, 'ironReads', { ironReads: undefined })), opts);
  }
  if (opts.thumbOnce) {
    const base = posterior(obs, under(opts, 'thumbOnce', { thumbOnce: undefined }));
    // 只有自己當隊長挑隊時讀，投票、湖不讀（和位元 1 一樣）：投票也讀時，派西第 3 局會放行有紅的隊（#710 的後續）。
    if (!pickingTeam(obs) || base.worlds.length === 0 || obs.myRole !== 'percival' || obs.publicLoyalView === true || new Set(obs.knownWizards ?? []).size !== 2) return base;
    return thumbSplitWeights(obs, base, posterior(obs, under(opts, 'thumbSplit', { thumbOnce: undefined, percivalWorld: undefined, viewpoint53: undefined, ...opts.thumbOnce })));
  }
  // 派西：其他讀法（含 `evidenceOnce`）都算完之後，在兩個拇指世界裡各自讀其他人（兩個世界各佔多少不變；關著：這一段不跑）。
  if (opts.percivalWorld) {
    const inner = under(opts, 'percivalWorld', { percivalWorld: undefined });
    const base = posterior(obs, inner);
    if (base.worlds.length === 0 || !percivalWorldApplies(obs)) return base;
    const wts = percivalWorldWeights(obs, base, opts.percivalWorld, LOYAL_FLOW_VIEW_ONCE, twoFailsIn(obs), (want) => baseActLogs(obs, base, inner, want), opts.evidenceOnce);
    return wts === null ? base : { ...base, wts };
  }
  // `evidenceOnce` 位元 2、4、32（voteReads.ts）：黑白球、鐵咬的讀法，在所有讀法之上（底下的層只剩位元 1、8、16 的打折）。
  if (((opts.evidenceOnce ?? 0) & EVIDENCE_LAYER) !== 0 && !opts.evidenceBase && evidenceSeat(obs)) {
    return evidencePosterior(obs, posterior(obs, under(opts, 'evidence', { evidenceBase: true })), opts);
  }
  // 2026-12-10 `flowRead1210`／`percivalMerlinInfo`：在所有讀法（含 ml90、thumbBlend74）之上再乘資訊流各項與派西的梅林資訊（關著：這一段不跑）。
  if (opts.flowRead && flowReadApplies(opts.flowRead, obs)) {
    return flowReadPosterior(obs, posterior(obs, under(opts, 'flowRead', { flowRead: undefined })), opts.flowRead);
  }
  // 2026-12-11 `loyalFlowView`：其他讀法（含 ml90）算完之後再乘忠臣視角的資訊流（關著：這一段不跑）。
  // 2026-12-15：位元 16 開、位元 4 關的派西只讀拇指世界的一致性和「別人怎麼對待我」的幾項（`percivalReadsOnlyApplies`、`PERCIVAL_SELF_TERMS`；ownView 照舊）。
  const lfFull = opts.loyalFlow !== undefined && loyalFlowViewApplies(opts.loyalFlow, obs);
  if (opts.loyalFlow && (lfFull || percivalReadsOnlyApplies(opts.loyalFlow, obs))) {
    // 拿掉 loyalFlow 之前先把 ownView 的 loyalMaxRound 落實（這個座位在範圍裡），下面的 ownView 才不會因為看不到 loyalFlow 而用回 maxRound。
    const ov = opts.ownView;
    const ownView = lfFull && ov && ov.loyalMaxRound !== undefined ? { sigma: ov.sigma, keep: ov.keep, scope: ov.scope, maxRound: ov.loyalMaxRound } : ov;
    const base = posterior(obs, under(opts, lfFull ? 'loyalFlow' : 'loyalFlow-reads', { loyalFlow: undefined, ownView }));
    return loyalFlowPosterior(obs, base, opts.loyalFlow, opts);
  }
  // Round 90 `mlBelief90`: the whole posterior below, then the worlds tilted toward the model's marginals (off: this branch never runs).
  if (opts.ml90 && ml90Applies(opts.ml90, obs)) {
    const base = posterior(obs, under(opts, 'ml90', { ml90: undefined }));
    return base.worlds.length > 0 ? { ...base, wts: ml90Weights(obs, base, opts.ml90) } : base;
  }
  // Round 38 `ownView`: the pick's posterior from the viewer's own prior — the world weights times exp(Σ offsets of the reds in the world).
  const ov = ownPriorNow(obs, opts);
  if (ov) {
    // `base` 是照內容共用的：加上自己先驗的結果只記在這一份觀察（`posterior` 的 `mine`），不掛在 `base` 上。
    const base = posterior(obs, under(opts, 'ownView', { ownView: undefined }));
    const off = ownViewOffsets(obs, ov);
    let out = base;
    if (off && base.worlds.length > 0) {
      const bits = [...off].map(([id, d]) => ({ b: base.bitOf(id), d }));
      const raw = base.worlds.map((w, i) => { let s = 0; for (const x of bits) if ((w & x.b) !== 0) s += x.d; return base.wts[i] * Math.exp(s); });
      const tot = raw.reduce((a, b) => a + b, 0);
      if (tot > 0) out = { ...base, wts: raw.map((x) => x / tot) };
    }
    return out;
  }
  // Round 38 `beliefThumbNoStain` (Percival): see `thumbNoStainPosterior`.
  if (opts.thumbNoStain === true && obs.myRole === 'percival' && (obs.knownWizards ?? []).length === 2) {
    return thumbNoStainPosterior(obs, opts);
  }
  // Round 40 `percivalRead39=1` (Percival): the share of "thumb A is the red one" is set to the fitted read's 1 − P(A is Merlin); within each thumb
  // assignment the worlds keep their weights, so every Percival decision that reads the posterior (the cleanest team, his votes) uses the read.
  // This runs below the `ownView` branch: at team picks where `ownView` applies, its offsets multiply on top of the tilted weights.
  if (opts.thumbRead39 === true && obs.myRole === 'percival' && (obs.knownWizards ?? []).length === 2 && (obs.seatTeam ?? obs.myTeam) === 'good'
    && obs.publicLoyalView !== true) {
    return thumbRead39Posterior(obs, posterior(obs, under(opts, 'thumbRead39', { thumbRead39: false })));
  }
  // Round 74 `thumbBlend74` (Round74.ts): the same tilt with the split mixed (log-odds) between the posterior's and the fitted read's.
  if ((opts.thumbBlend74 ?? 0) > 0 && obs.myRole === 'percival' && (obs.knownWizards ?? []).length === 2 && (obs.seatTeam ?? obs.myTeam) === 'good'
    && obs.publicLoyalView !== true) {
    return thumbRead39Posterior(obs, posterior(obs, under(opts, 'thumbBlend74', { thumbBlend74: 0 })), opts.thumbBlend74);
  }
  // Round 36 `beliefLeadBlend`: where the lead-only recursive reader applies, mix its world weights with the level-0 posterior's
  // (λ·recursive + (1 − λ)·level 0; same L1* worlds) — the pick stays near the current one and only leans toward the recursive read.
  const blend = opts.leadBlend ?? 0;
  if (blend > 0 && blend < 1 && (opts.leadRecursive ?? 0) > 0 && obs.gamePhase === 'team_select' && recursiveLeadInScope(obs, opts.recursiveLeadScope ?? 0)) {
    const p1 = posterior(obs, under(opts, 'blend-recursive', { leadBlend: 0 }));
    const p0 = posterior(obs, under(opts, 'blend-tables', { leadBlend: 0, leadRecursive: 0 }));
    return p0.wts.length === p1.wts.length ? { ...p1, wts: p1.wts.map((w, i) => blend * w + (1 - blend) * p0.wts[i]) } : p1;
  }
  const strong = opts.strongTables === true || (opts.leadStrongTables === true && obs.gamePhase === 'team_select');
  const prev = mixArgs;
  useMix(Math.min(Math.max(opts.botTables ?? 0, 0), 1), opts.botTablesNext === true, opts.botMissionNext === true, strong, opts.strongParts ?? 15);
  try {
    return posteriorWith(obs, opts);
  } finally {
    useMix(...prev);
  }
}

/**
 * Round 38 `beliefThumbNoStain`: Percival's posterior with the fail of an R1–R3 mission that held exactly one of his thumbs made silent about
 * which thumb is Merlin. The share of "thumb A is the red one" is taken from the same record without those missions (as if their result were
 * unknown); within each thumb assignment the worlds keep their weights, so every other read still uses the missions.
 */
function thumbNoStainPosterior(obs: PlayerObservation, opts: Readonly<BayesOptions>): Posterior {
  const base = posterior(obs, { ...opts, thumbNoStain: false });
  const thumbs = obs.knownWizards ?? [];
  if (base.worlds.length === 0 || thumbs.length !== 2) return base;
  const results = obs.questResults ?? [];
  const stained = (q: PlayerObservation['questHistory'][number]): boolean => q.round <= 3 && results[q.round - 1] === 'fail' && (q.team.includes(thumbs[0]) !== q.team.includes(thumbs[1]));
  if (!obs.questHistory.some(stained)) return base;
  const without = posterior({ ...obs, questHistory: obs.questHistory.filter((q) => !stained(q)) }, { ...opts, thumbNoStain: false });
  if (without.worlds.length === 0) return base;
  const ta = base.bitOf(thumbs[0]);
  const share = (p: Posterior, bit: number): number => p.worlds.reduce((acc, w, i) => acc + ((w & bit) !== 0 ? p.wts[i] : 0), 0);
  const pa = share(base, ta);
  const qa = share(without, without.bitOf(thumbs[0]));
  if (!(pa > 0 && pa < 1)) return base;
  const fa = qa / pa;
  const fb = (1 - qa) / (1 - pa);
  const raw = base.worlds.map((w, i) => base.wts[i] * ((w & ta) !== 0 ? fa : fb));
  const tot = raw.reduce((x, y) => x + y, 0);
  return tot > 0 ? { ...base, wts: raw.map((x) => x / tot) } : base;
}

/** Round 40: `base` tilted so that P(thumb A is red) = 1 − the fitted read's P(A is Merlin) (`percivalRead39`), before any `ownView` offsets. */
function thumbRead39Posterior(obs: PlayerObservation, base: Posterior, blend74?: number): Posterior {
  const read = percivalRead39(obs);
  if (!read || base.worlds.length === 0) return base;
  const ta = base.bitOf(read.thumbs[0]);
  const pa = base.worlds.reduce((acc, w, i) => acc + ((w & ta) !== 0 ? base.wts[i] : 0), 0);
  if (!(pa > 0 && pa < 1)) return base;
  const qRead = Math.min(Math.max(1 - read.pFirst, 0), 1);
  // Round 74 `thumbBlend74`: the split is the log-odds mix of the posterior's and the read's (undefined = the read's, round 40).
  const qa = blend74 === undefined ? qRead : blendThumbSplit74(pa, qRead, blend74);
  if (blend74 !== undefined) round74Stats.blend += 1;
  const fa = qa / pa;
  const fb = (1 - qa) / (1 - pa);
  const raw = base.worlds.map((w, i) => base.wts[i] * ((w & ta) !== 0 ? fa : fb));
  const tot = raw.reduce((x, y) => x + y, 0);
  return tot > 0 ? { ...base, wts: raw.map((x) => x / tot) } : base;
}

/** 2026-12-11（審查 #5）：權重真的動到才算「改到」（正規化後逐一比，容許誤差）。 */
export const FLOW_READ_CHANGE_TOL = 1e-9;

/** 2026-12-10：`base` 乘上資訊流各項（`terms`），派西再疊梅林資訊（`merlinInfo`）；兩部分各自看階段。權重沒有真的動到就回傳 `base` 本身（`flowReadFired` 靠這個）。 */
function flowReadPosterior(obs: PlayerObservation, base: Posterior, cfg: FlowReadCfg): Posterior {
  if (base.worlds.length === 0) return base;
  const parts = flowReadParts(cfg, obs);
  const percival = obs.myRole === 'percival' && (obs.knownWizards ?? []).length === 2;
  let wts: number[] = base.wts;
  if (parts.terms) {
    const lp = flowLogs1210(obs, base.worlds, base.bitOf, percival ? obs.knownWizards ?? [] : []);
    if (lp) {
      // 對數權重減掉最大值再取 exp（不會溢位）。
      const mx = Math.max(...lp.filter(Number.isFinite));
      const raw = base.wts.map((x, i) => (Number.isFinite(lp[i]) ? x * Math.exp(lp[i] - mx) : 0));
      const tot = raw.reduce((a, b) => a + b, 0);
      if (tot > 0 && Number.isFinite(tot)) wts = raw.map((x) => x / tot);
    }
  }
  if (parts.merlinInfo && percival && merlinInfoApplies1210(obs)) {
    const mi = percivalMerlinInfo1210(obs, base.worlds, wts, base.bitOf, cfg.acts ? { ...MERLIN_INFO_1210, oneMordred: true, white: PERCIVAL_THUMB_WHITE } : MERLIN_INFO_1210);
    if (mi) {
      const tot = mi.wts.reduce((a, b) => a + b, 0);
      if (tot > 0 && Number.isFinite(tot)) wts = mi.wts.map((x) => x / tot);
    }
  }
  if (wts === base.wts) return base;
  const btot = base.wts.reduce((a, b) => a + b, 0);
  const changed = wts.some((x, i) => Math.abs(x - (btot > 0 ? base.wts[i] / btot : base.wts[i])) > FLOW_READ_CHANGE_TOL);
  return changed ? { ...base, wts } : base;
}

/**
 * 這個決定的忠臣視角資訊流讀的每一項：`loyalFlowPosterior` 乘進後驗的就是這一份清單。白話理由（`explainFlow.ts`，#596）也讀同一份，
 * 所以理由引用的讀法和決策讀的是同一批（從 `loyalFlowPosterior` 原封不動搬出來，決策不變）。
 */
export function loyalFlowReadItems(obs: PlayerObservation, cfg: LoyalFlowViewCfg, evidenceOnce = 0): LoyalFlowItem[] {
  const st = cfg.strengths ?? loyalFlowStrengthsOf(cfg.phases);
  // 位元 32（一個動作只算一次，2026-12-17）：`rat` 不讀——它和第 50 回合 `loyalRationality50` 是同一個「隊長合理度」d，那邊的權重是真人牌譜擬合的：
  // 非強制提議 0（`W50_ALL.prop`：擬合不出這個訊號）、強制局 0.191（`W50_ALL.tail`）。原本的後驗已經照那個權重讀過，這一層不再讀一次
  // （和 `flowRead1210.ts` 牌譜校正的結論同一個理由：疊在原本的後驗上沒有多的訊號）；強制局那一份算進跨層只算一次（`baseActLogs`）。
  // 其他讀法跨層只算一次：`baseActLogs`。
  const once = (cfg.phases & LOYAL_FLOW_ACT_DEDUPE) !== 0;
  const d = st.rat !== 0 && !once ? proposalReads50(obs).map((r) => (r ? r.d : null)) : undefined;
  // 派西：碰到姆指的訊號不讀（姆指的分法交給派西自己的讀法；這一層只讀其他人）；隊長「被反對」的訊號只在他帶了那個世界的莫甘娜時讀
  // （`percivalLeaderVision`，#591：「137 可能代表 1 看得到 2 和 6、8 或 7」——隊長跳過誰、疊誰，是他看得到的）。
  const thumbs = obs.myRole === 'percival';
  // 2026-12-15 位元 16（Edward Spot 3）：忠臣視角多讀三項外白；派西再加拇指世界的一致性讀法（`percivalConsistencyItems`）。
  const reads1215 = (cfg.phases & LOYAL_FLOW_READS_1215) !== 0;
  // 派西沒有位元 4：不讀整個忠臣視角，只讀「別人怎麼對待我」的那幾項（`PERCIVAL_SELF_TERMS`：派西和忠臣一樣知道自己是藍）＋拇指世界的一致性。
  const all = thumbs && (cfg.phases & 4) === 0
    ? loyalFlowItems(obs, cfg.maxRound, d, st, { reads1215 }).filter((x) => PERCIVAL_SELF_TERMS.includes(x.term))
    // 2026-12-23 `loyalFlowLate`（#589）：忠臣再讀第 3–5 局（`late`）；派西不讀（他第 3 局以後是 `percivalFlowLate`）。
    : loyalFlowItems(obs, cfg.maxRound, d, st, { reads1215, late: thumbs ? 0 : cfg.late ?? 0, offTailOnly: !thumbs && ((cfg.leader ?? 0) & LEADER_READS_CALIBRATE) !== 0 });
  // 2026-12-24 `leaderReads`（#678）：每一次派隊是對前面的回應；只有忠臣。
  if (!thumbs && cfg.leader) return contraOnce([...leaderReadAdjust(all, cfg.leader, st), ...leaderReadItems(obs, cfg.leader, proposalReads50(obs), all, evidenceOnce)], evidenceOnce, st);
  // 2026-12-16 區間判斷法：位元 64 = 派西多讀 redOppose（S6／S7）。
  const items = thumbs ? [...percivalLeaderVision(obs, all), ...(reads1215 ? percivalConsistencyItems(obs, cfg.maxRound, { redOppose: (cfg.phases & LOYAL_FLOW_RED_OPPOSE) !== 0 }) : [])] : all;
  return contraOnce(items, evidenceOnce, st);
}

/** `evidenceOnce` 在最上層讀的位元。 */
const EVIDENCE_LAYER = EVIDENCE.bites | EVIDENCE.pushes | EVIDENCE.lone;
const evidenceSeat = (obs: PlayerObservation): boolean => (obs.seatTeam ?? obs.myTeam) === 'good' && !obs.redLoyalView;

/** 這個決定讀到的黑白球、鐵咬（`voteReads`）；`certain` 照底下那一份後驗。 */
export function evidenceReadsOf(obs: PlayerObservation, opts: Readonly<BayesOptions>, base: Posterior = posterior(obs, under(opts, 'evidence', { evidenceBase: true }))): VoteRead[] {
  if (!evidenceSeat(obs) || base.worlds.length === 0) return [];
  const every = base.worlds.reduce((m, w, i) => (base.wts[i] > 0 ? m & w : m), -1);
  const certain = new Set(obs.allPlayerIds.filter((id) => (every & base.bitOf(id)) !== 0));
  const thumbs = obs.myRole === 'percival' ? obs.knownWizards ?? [] : undefined;
  // `biteRead96` 開著時鐵咬已經在那裡讀過，不讀第二次。
  const bits = (opts.evidenceOnce ?? 0) & ~((opts.biteRead96 ?? 0) > 0 ? EVIDENCE.bites : 0);
  return voteReads(obs, { bits, certain, thumbs });
}

function evidencePosterior(obs: PlayerObservation, base: Posterior, opts: Readonly<BayesOptions>): Posterior {
  const lp = voteReadLogs(evidenceReadsOf(obs, opts, base), base.worlds, base.wts, base.bitOf);
  if (!lp) return base;
  const raw = base.wts.map((x, i) => x * Math.exp(lp[i]));
  const tot = raw.reduce((a, b) => a + b, 0);
  return tot > 0 && Number.isFinite(tot) ? { ...base, wts: raw.map((x) => x / tot) } : base;
}

/**
 * `ironReadBelief`：`base` 補上鐵讀法還差的份量（`ironReadLogs`）；已經付過的 = 原本的後驗（`baseActLogs`）＋忠臣視角的資訊流＋派西的兩個拇指世界（`percivalWorld`）
 * 對同一個動作的那一份。
 * 派西：拇指自己的動作不補——「忠臣不會這樣做」分不出梅林和莫甘娜（兩根都不是忠臣，梅林本來就看得比較多），拇指的動作派西的梅林資訊已經讀過；
 * 其他人的動作在兩個拇指世界裡各自補，誰是梅林的份量不變（和 `percivalWorldWeights` 同一條）。
 */
function ironReadPosterior(obs: PlayerObservation, base: Posterior, opts: Readonly<BayesOptions>): Posterior {
  const bits = opts.ironReads ?? 0;
  if (base.worlds.length === 0 || bits === 0) return base;
  const pair = obs.knownWizards ?? [];
  const thumbs = obs.myRole === 'percival' && obs.publicLoyalView !== true && new Set(pair).size === 2 ? pair : [];
  const acts = (bits & IRON_READ_BITS.direct) !== 0 ? ironActs(obs).filter((x) => base.bitOf(x.seat) !== 0 && !thumbs.includes(x.seat)) : [];
  const every = base.worlds.reduce((m, w, i) => (base.wts[i] > 0 ? m & w : m), -1);
  const exposed = (bits & IRON_READ_BITS.exposed) !== 0 ? exposedActs(obs, obs.allPlayerIds.filter((id) => id !== obs.myPlayerId && (every & base.bitOf(id)) !== 0)) : [];
  if (acts.length === 0 && exposed.length === 0) return base;
  const below = under(opts, 'ironReads', { ironReads: undefined });
  const cfg = opts.loyalFlow;
  const flows = cfg && (loyalFlowViewApplies(cfg, obs) || percivalReadsOnlyApplies(cfg, obs)) ? loyalFlowReadItems(obs, cfg, opts.evidenceOnce) : [];
  const table = baseActLogs(obs, base, below, new Set([...acts, ...exposed].map((x) => x.act)));
  const world = opts.percivalWorld && percivalWorldApplies(obs) ? percivalWorldActLogs(obs, base, opts.percivalWorld, LOYAL_FLOW_VIEW_ONCE, twoFailsIn(obs), table, opts.evidenceOnce) : null;
  const paid = (act: string): readonly number[] | null => {
    const under0 = table(act);
    const read = flows.filter((x) => x.act === act);
    const mine = read.filter((x) => (x.offIfRed ?? []).length === 0);
    // 只在一個拇指世界裡讀的那幾項（`loyalFlowReweight` 的 `gated`）：不在的世界是 0，在的世界一項一項加。
    const gated = cfg && thumbs.length === 2 ? read.filter((x) => (x.offIfRed ?? []).length > 0).map((x) => loyalFlowLogs([x], base.worlds, base.bitOf, cfg.strengths ?? loyalFlowStrengthsOf(cfg.phases))) : [];
    const flow = cfg && mine.length > 0
      ? loyalFlowLogs(mine, base.worlds, base.bitOf, cfg.strengths ?? loyalFlowStrengthsOf(cfg.phases), { dedupe: (cfg.phases & LOYAL_FLOW_ACT_DEDUPE) !== 0, baseOf: table, wts: base.wts })
      : null;
    const parts = [under0, flow, world?.(act) ?? null, ...gated].filter((x): x is number[] => x !== null);
    return parts.length === 0 ? null : base.worlds.map((_, i) => parts.reduce((n, p) => n + p[i], 0));
  };
  let raw = base.wts;
  // 派西：莫甘娜是哪一根，各算各的；其他人：全部一起。
  for (const side of thumbs.length === 2 ? thumbs.map(base.bitOf) : [0]) {
    const part = base.wts.map((x, i) => ((base.worlds[i] & side) === side ? x : 0));
    const lp = ironReadLogs(acts, exposed, { ...base, wts: part }, paid);
    if (!lp) continue;
    const next = part.map((x, i) => (x > 0 ? x * Math.exp(lp[i]) : 0));
    const [before, after] = [part, next].map((xs) => xs.reduce((a, b) => a + b, 0));
    if (!(after > 0) || !Number.isFinite(after)) continue;
    raw = raw.map((x, i) => ((base.worlds[i] & side) === side ? (next[i] * before) / after : x));
  }
  if (raw === base.wts) return base;
  const tot = raw.reduce((a, b) => a + b, 0);
  return tot > 0 && Number.isFinite(tot) ? { ...base, wts: raw.map((x) => x / tot) } : base;
}

/** 2026-12-11 `loyalFlowView`：`base` 乘上忠臣視角資訊流的對數權重；沒有任何一項觸發時回傳 `base` 本身。 */
function loyalFlowPosterior(obs: PlayerObservation, base: Posterior, cfg: LoyalFlowViewCfg, opts: Readonly<BayesOptions>): Posterior {
  if (base.worlds.length === 0) return base;
  const st = cfg.strengths ?? loyalFlowStrengthsOf(cfg.phases);
  const once = (cfg.phases & LOYAL_FLOW_ACT_DEDUPE) !== 0;
  const items = loyalFlowReadItems(obs, cfg, opts.evidenceOnce);
  // 跨層只算一次只要這一層讀到的動作（原本的後驗那一份照動作各自獨立，只算這些不改結果）。
  const want = once ? new Set(items.map((x) => x.act).filter((a): a is string => typeof a === 'string')) : undefined;
  const wts = loyalFlowReweight(base, items, st, { dedupe: once, baseOf: once ? baseActLogs(obs, base, opts, want) : undefined });
  return wts === null ? base : { ...base, wts };
}

/**
 * 位元 32 跨層只算一次（2026-12-18 第二審查：Edward「同時修正」——一個公開動作在整個後驗裡只算一次，不只在忠臣視角這一層）：
 * 原本的後驗對同一個動作的讀法，每個世界的對數權重：照 `posteriorWith` 真的乘進去的那一份記下來（`actCollect`），不是另外估。
 *   - 每一筆紀錄裡隊長那一份（提議表、抄隊的讀法、咬人的格子等，照提議的次方）和每一票那一份（投票表、第 91 回合的回頭讀白球等，照投票的次方），
 *     再照那筆紀錄的 copyW、整條式子的 rPow。
 *   - 隊長視角（`viewpoint53`，機器人桌預設：它取代提議表）每一次提議一項。
 *   - 梅林混合（`merlinMixture=2`，每種桌都開）照動作拆不開：一個動作的那一份 = 整個混合減掉拿掉這個動作的混合。
 *   - 第 50 回合的隊長合理度（`loyalRationality50`）每一次提議一項：現在的權重只有強制局不是 0（`W50_ALL`）。
 *   - 內黑和之前贊成過的隊的差別（`neiHeiRepeat98`，練習房開）：一次內黑一項。
 *   - 湖（鍵 `L第幾局:座位`，只給 `ironReadBelief`）：宣告和挑誰湖各一項。
 * 挑隊時的遞迴讀法（`beliefLeadRecursive`，和表的讀法照 `leadBlend` 混）分不出每一個動作，這裡用表的那一半（`leadRecursive` 0）代表；
 * `ml90`（真人桌）是整個後驗往模型的邊際拉，不是讀某一個動作，不算。
 */
/** 診斷計數（測試用；不影響決策）：跨層只算一次時，原本的後驗讀得到的動作（`hits`）和讀不到、只在這一層算的動作（`misses`）。 */
export const baseActStats = { hits: 0, misses: 0 };

/** want：只要這些動作（這一層讀到的）；null = 全部。 */
interface ActCollect { worlds: readonly number[] | null; acts: Map<string, Float64Array>; want: ReadonlySet<string> | null }
/** 一個動作在每個世界的那一份；第一次有東西才開陣列（沒讀到的動作不會出現在 `ActCollect.acts`）。 */
interface ActSlot { act: string; sum: Float64Array | null }
let actCollect: ActCollect | null = null;

/** 原本的後驗每一個動作（「第幾局-第幾次:座位」）讀進去的那一份，每個世界一個值（`posteriorWith` 的世界順序）。 */
function baseActReads(obs: PlayerObservation, opts: Readonly<BayesOptions>, want?: ReadonlySet<string>): ActCollect {
  const strong = opts.strongTables === true || (opts.leadStrongTables === true && obs.gamePhase === 'team_select');
  const prev = mixArgs;
  const ac: ActCollect = { worlds: null, acts: new Map(), want: want ?? null };
  useMix(Math.min(Math.max(opts.botTables ?? 0, 0), 1), opts.botTablesNext === true, opts.botMissionNext === true, strong, opts.strongParts ?? 15);
  try {
    actCollect = ac;
    posteriorWith(obs, under(opts, 'blend-tables', { leadBlend: 0, leadRecursive: 0 }));
  } finally {
    actCollect = null;
    useMix(...prev);
  }
  return ac;
}

/** 測試用：原本的後驗每一個動作那一份的份量（最紅的世界減最白的世界）。 */
export function baseActSpans(obs: PlayerObservation, opts: Readonly<BayesOptions>): Map<string, number> {
  const ac = baseActReads(obs, opts);
  const out = new Map<string, number>();
  for (const [k, a] of ac.acts) {
    let hi = -Infinity;
    let lo = Infinity;
    for (const x of a) { const y = Math.max(-BASE_ACT_CLAMP, Math.min(BASE_ACT_CLAMP, x)); if (y > hi) hi = y; if (y < lo) lo = y; }
    out.set(k, a.length > 0 ? hi - lo : 0);
  }
  return out;
}

/**
 * 一個動作在每個世界那一份，給跨層只算一次用：權重已經是 0 的世界（不可能的世界）當 0（`loyalFlowLogs` 算份量時本來就跳過那些世界，
 * Gemini 審查第 7 輪）；NaN（−∞ − −∞）當 0；其他夾到 ±`BASE_ACT_CLAMP`。
 */
export function baseActLive(values: readonly number[], wts: readonly number[]): number[] {
  return values.map((x, j) => (!(wts[j] > 0) || Number.isNaN(x) ? 0 : Math.max(-BASE_ACT_CLAMP, Math.min(BASE_ACT_CLAMP, x))));
}

/** 測試用：原本的後驗每一個動作在每個世界那一份（沒有夾）。 */
export function baseActValues(obs: PlayerObservation, opts: Readonly<BayesOptions>): Map<string, number[]> {
  const ac = baseActReads(obs, opts);
  return new Map([...ac.acts].map(([k, a]) => [k, [...a]] as const));
}

/** 一個動作那一份每個世界最多 ±這麼多 nats（排除不可能的世界時的 log 0）。 */
const BASE_ACT_CLAMP = 30;

function baseActLogs(obs: PlayerObservation, base: Posterior, opts: Readonly<BayesOptions>, want?: ReadonlySet<string>): (act: string) => number[] | null {
  const me = obs.myPlayerId;
  let ac: ActCollect | null = null;
  let idx: Map<number, number> | null = null;
  const cache = new Map<string, number[] | null>();
  const compute = (act: string): number[] | null => {
    const m = /^(?:\d+-\d+|L\d+):(\S+)$/.exec(act);
    if (!m || m[1] === me || !base.bitOf(m[1])) return null;
    if (!ac) {
      ac = baseActReads(obs, opts, want);
      idx = new Map((ac.worlds ?? []).map((w, i) => [w, i] as const));
    }
    const a = ac.acts.get(act);
    if (!a) return null;
    return baseActLive(base.worlds.map((w) => { const i = idx!.get(w); return i === undefined ? 0 : a[i]; }), base.wts);
  };
  return (act) => {
    if (!cache.has(act)) {
      const r = compute(act);
      if (r) baseActStats.hits++;
      else baseActStats.misses++;
      cache.set(act, r);
    }
    return cache.get(act)!;
  };
}

/**
 * 忠臣視角各項讀法乘到世界的權重上（`loyalFlowPosterior`）；沒有任何一項改到權重時 null。
 * 只在部分世界讀的項（`offIfRed`，#591）只在讀它的那些世界之間重新分配權重，那些世界加起來的份量不變：
 * 不然「哪個世界不讀」本身會變成證據——讀的那半邊多乘了 e^k，派西會被推去相信 A 帶的那根姆指是莫甘娜（審查 #603）。
 */
export function loyalFlowReweight(
  base: { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number },
  items: readonly LoyalFlowItem[],
  st: LoyalFlowStrengths,
  opts: { dedupe?: boolean; baseOf?: (act: string) => readonly number[] | null } = {},
): number[] | null {
  const plain = items.filter((x) => (x.offIfRed ?? []).length === 0);
  const gated = items.filter((x) => (x.offIfRed ?? []).length > 0);
  let wts: readonly number[] = base.wts;
  // 位元 32（`LOYAL_FLOW_ACT_DEDUPE`）：同一個動作在每個世界只取最強的讀法（不重複算）。只在部分世界讀的項照舊一項一項重新分配。
  const lp = loyalFlowLogs(plain, base.worlds, base.bitOf, st, { dedupe: opts.dedupe === true, baseOf: opts.baseOf, wts: base.wts });
  if (lp) {
    const mx = Math.max(...lp);
    const raw = wts.map((x, i) => x * Math.exp(lp[i] - mx));
    const tot = raw.reduce((a, b) => a + b, 0);
    if (tot > 0 && Number.isFinite(tot)) wts = raw.map((x) => x / tot);
  }
  for (const x of gated) {
    const c = loyalFlowLogs([x], base.worlds, base.bitOf, st);
    if (!c) continue;
    const off = (x.offIfRed ?? []).reduce((m, id) => m | base.bitOf(id), 0);
    const on = base.worlds.map((w) => (w & off) === 0);
    const mx = Math.max(...c.filter((_, i) => on[i]));
    let before = 0;
    let after = 0;
    wts.forEach((v, i) => { if (on[i]) { before += v; after += v * Math.exp(c[i] - mx); } });
    if (!(after > 0) || !Number.isFinite(after)) continue;
    const scale = before / after;
    wts = wts.map((v, i) => (on[i] ? v * Math.exp(c[i] - mx) * scale : v));
  }
  return wts === base.wts ? null : [...wts];
}

/** 2026-12-10：這個決定的後驗有沒有被 `flowRead1210`／`percivalMerlinInfo` 真的改到（`PercivalFlowLead.ts` 只在有改到時換隊）。 */
export function flowReadFired(obs: PlayerObservation, opts: Readonly<BayesOptions>): boolean {
  if (!opts.flowRead || !flowReadApplies(opts.flowRead, obs)) return false;
  // 蓋在上面的幾層（`ironReadBelief`、`thumbOnce`、`percivalWorld`、`evidenceOnce`）只要有作用就回傳新的後驗，留著比會永遠算「改到」；`flowReadPosterior` 沒改到時回傳底下那一份本身。
  const layer = under(opts, 'flowReadTop', { ironReads: undefined, thumbOnce: undefined, percivalWorld: undefined, evidenceBase: true });
  return posterior(obs, layer) !== posterior(obs, under(layer, 'flowRead', { flowRead: undefined }));
}

/**
 * Round 46 `beliefLakePick45`: for every declared lake another seat held, the holder / target bits and the mask of the seats it could
 * inspect (every seat but the holders up to it and the earlier targets — the engine's `ladyOfTheLakeUsed`), with their count.
 */
function lakePickTerms(obs: PlayerObservation, me: string, bit: (id: string) => number, all: number): { hb: number; tb: number; valid: number; n: number }[] {
  const out: { hb: number; tb: number; valid: number; n: number }[] = [];
  const hist = obs.lakeHistory ?? [];
  let used = 0;
  hist.forEach((l) => {
    used |= bit(l.holderId);
    const valid = all & ~used;
    if (l.declaredClaim !== 'none' && l.holderId !== me && (valid & bit(l.targetId)) !== 0) {
      let n = 0; for (let x = valid; x; x &= x - 1) n++;
      out.push({ hb: bit(l.holderId), tb: bit(l.targetId), valid, n });
    }
    used |= bit(l.targetId);
  });
  return out;
}

/** 這個決定讀派票紀錄的次方（投票 `temperV`、提議 `temperP`；`posteriorWith` 用，跨層只算一次的那一份也照它換算）。 */
function recordTempers(obs: PlayerObservation, opts: Readonly<BayesOptions>): { temperV: number; temperP: number } {
  const lead = obs.gamePhase === 'team_select' && (opts.leadVoteTemper !== undefined || opts.leadProposalTemper !== undefined);
  const pT = lead ? opts.leadProposalTemper : opts.proposalTemper;
  const blueSeat = (obs.seatTeam ?? obs.myTeam) === 'good' && obs.redLoyalView !== true;
  const blueVT = blueSeat && opts.blueVoteTemper !== undefined && opts.blueVoteTemper > 0 && opts.blueVoteTemper < 1 ? opts.blueVoteTemper : 0;
  const vT = lead ? opts.leadVoteTemper : blueVT > 0 ? blueVT : opts.voteTemper;
  const roundIx = Math.max(1, obs.currentRound ?? 1) - 1;
  const xs = opts.recalibTemper;
  const rTem = !blueSeat || !xs || xs.length === 0 || (opts.recalibNoVote === true && obs.gamePhase === 'team_vote') ? 1 : (xs[Math.min(roundIx, xs.length - 1)] > 0 ? xs[Math.min(roundIx, xs.length - 1)] : 1);
  return {
    temperV: vT !== undefined && vT > 0 ? Math.min(vT * rTem, 1) : Math.min(rTem, 1),
    temperP: pT !== undefined && pT > 0 ? Math.min(pT * rTem, 1) : Math.min(rTem, 1),
  };
}

/** 一張票的兩項往每個世界加：看投票的人（位元 `b`）是不是紅（+6）、隊上幾個紅（`redsOn`）。 */
function addVote(sum: Float64Array, worlds: readonly number[], b: number, redsOn: Uint8Array, cell: Float64Array, at: number, cw: number): void {
  for (let i = 0; i < sum.length; i++) {
    const c = at + ((worlds[i] & b) !== 0 ? 6 : 0) + redsOn[i];
    sum[i] = cw === 1 ? sum[i] + cell[c] + cell[c + 1] : sum[i] + cw * (cell[c] + cell[c + 1]);
  }
}

function posteriorWith(obs: PlayerObservation, opts: Readonly<BayesOptions>): Posterior {
  // 跨層只算一次（`baseActLogs`）：這一次呼叫順便記下每一個動作在每個世界讀進去的那一份（巢狀的後驗不記）。
  const ac = actCollect;
  actCollect = null;
  const percival = obs.myRole === 'percival' && (obs.knownWizards ?? []).length === 2;
  const thumbs = opts.thumbRoles && percival ? obs.knownWizards ?? [] : [];
  const strict = opts.strictMerlin && percival ? obs.knownWizards ?? [] : [];
  const mixMode = obs.myRole === 'loyal' && obs.myTeam === 'good' ? opts.merlinMixture ?? 0 : 0;
  const dm89Mode = dm89Applies(opts.worldDM89, obs);
  const zone = opts.zoneMerlin === true;
  const early = opts.merlinEarlyStrict === true;
  const earlyMix = early ? Math.min(Math.max(opts.merlinEarlyMix ?? 1, 0), 1) : 1;
  const mixRound = earlyMix < 1 ? opts.merlinEarlyMixRound ?? 0 : 0;
  const earlyGood = opts.merlinEarlyGood === true;
  const keyCells = opts.keyVoteCells === true;
  const morganaR1 = opts.morganaR1 === true && percival;
  const aloneCells = opts.redAloneCells === true;
  const biteMode = opts.biteCell ?? 0;
  // Round 28 `beliefLeadTemper`: a team pick may read the record with other powers than the votes do.
  const lead = obs.gamePhase === 'team_select' && (opts.leadVoteTemper !== undefined || opts.leadProposalTemper !== undefined);
  const pT = lead ? opts.leadProposalTemper : opts.proposalTemper;
  // Round 48 (`beliefRecalib`, `beliefConventionTremble`): blue seats only (red frozen), like `lakeCal` below.
  const blueSeat = (obs.seatTeam ?? obs.myTeam) === 'good' && obs.redLoyalView !== true;
  // Round 57 `blueVoteTemper57`: blue seats read votes with their own power (human-table profiles); the lead temper, when set, still wins at picks.
  const blueVT = blueSeat && opts.blueVoteTemper !== undefined && opts.blueVoteTemper > 0 && opts.blueVoteTemper < 1 ? opts.blueVoteTemper : 0;
  const vT = lead ? opts.leadVoteTemper : blueVT > 0 ? blueVT : opts.voteTemper;
  const roundIx = Math.max(1, obs.currentRound ?? 1) - 1;
  const perRound = (xs: readonly number[] | undefined): number => {
    if (!blueSeat || !xs || xs.length === 0 || (opts.recalibNoVote === true && obs.gamePhase === 'team_vote')) return 1;
    const x = xs[Math.min(roundIx, xs.length - 1)];
    return x > 0 ? x : 1;
  };
  const rPow = perRound(opts.recalibPower);
  const tremble = blueSeat && opts.conventionTremble !== undefined && opts.conventionTremble > 0 && opts.conventionTremble < 1 ? opts.conventionTremble : 0;
  const trembleMask = tremble > 0 && opts.conventionTrembleMask !== undefined && opts.conventionTrembleMask > 0 && opts.conventionTrembleMask < 7 ? opts.conventionTrembleMask : 7;
  const { temperV, temperP } = recordTempers(obs, opts);
  const policy = opts.policyVotes === true;
  const picking = obs.gamePhase === 'team_select';
  const leadOff = picking && (opts.recursiveNoLead === true || !recursiveLeadInScope(obs, opts.recursiveLeadScope ?? 0));
  const rec = opts.recursive !== undefined ? (leadOff ? 0 : opts.recursive)
    : ((opts.leadRecursive ?? 0) > 0 && picking && recursiveLeadInScope(obs, opts.recursiveLeadScope ?? 0) ? opts.leadRecursive! : 0);
  const recVotes = rec === 1 || rec === 2 || rec >= 4;
  const recProps = rec === 1 || rec === 3;
  // Round 34 `beliefRecursive=4`: the role mixture reads votes and proposals together (and its own Merlin / Percival roles).
  const recMix = rec >= 4;
  // Without tempering every term goes straight into lp in record order (the same floating-point sums as before round 26).
  const tempered = temperV < 1 || temperP < 1;
  const key = `${rec > 0 ? `R${rec}` : ''}${policy ? 'Pv' : ''}${temperV < 1 ? `V${temperV}` : ''}${temperP < 1 ? `P${temperP}` : ''}${biteMode > 0 ? `B${biteMode}` : ''}${aloneCells ? 'A' : ''}${morganaR1 ? 'g' : ''}${thumbs.length > 0 ? 't' : ''}${strict.length > 0 ? 's' : ''}${mixMode > 0 ? `m${mixMode}` : ''}${zone ? 'z' : ''}${early ? 'e' : ''}${earlyMix < 1 ? `q${earlyMix}r${mixRound}${earlyGood ? 'G' : ''}` : ''}${keyCells ? 'k' : ''}${mix > 0 ? `b${mix}${TB === TB_NEXT ? 'n' : TBM === TB_NEXT ? 'M' : ''}` : ''}${partsKey > 0 ? `S${partsKey}` : ''}${mixV !== mix || mixP !== mix ? `v${mixV}p${mixP}m${mixM}l${mixL}` : ''}`;
  // Round 38 `beliefPendingProposal`: the proposal being voted on, as one more proposal record without votes.
  // Round 39: blue seats only — a red seat's own reading, its loyal-view vote (`redLoyalView`) and the views it projects for other
  // seats (`seatTeam` stays the deciding seat's camp) stay as they were: red frozen. (An observation without `seatTeam` falls back to its
  // own camp; every decision enters through `HeuristicAgent.act` / `ForwardAgent.decide`, which set it.)
  const pending = opts.pendingProposal === true && obs.gamePhase === 'team_vote' && (obs.proposedTeam ?? []).length > 0
    && obs.currentLeader !== obs.myPlayerId && (obs.failCount ?? 0) < 4 && (obs.seatTeam ?? obs.myTeam) === 'good' && obs.redLoyalView !== true
    && !pendingSkipped(obs, opts.pendingSkip ?? 0);
  // Round 40 `beliefLakeCal40` (BL-cal): blue seats only, like the pending proposal (red frozen).
  const lakeCal = opts.lakeCal !== undefined && opts.lakeCal > 0 && opts.lakeCal !== 1 && (obs.seatTeam ?? obs.myTeam) === 'good' && obs.redLoyalView !== true ? opts.lakeCal : 1;
  // The level-0 options of the recursive reader are part of the key too (two settings that differ only there must not share an entry).
  // Round 41 `beliefLakeIso41` (BL-cal): loyal / Percival seats only (the fitted population), blue seats only (red frozen).
  const lakeIso = opts.lakeIso === true && (obs.seatTeam ?? obs.myTeam) === 'good' && obs.redLoyalView !== true && (obs.myRole === 'loyal' || obs.myRole === 'percival');
  // Round 46 `beliefLakePick45`: blue seats only, like the lake calibration (red frozen).
  const lakePick = opts.lakePick !== undefined && opts.lakePick > 0 && opts.lakePick < 1 && (obs.seatTeam ?? obs.myTeam) === 'good' && obs.redLoyalView !== true ? opts.lakePick : 0;
  // Round 50 (`loyalRationality50`, `lakePickSuspicion50`): blue seats only (red frozen), like the round-48 options.
  const rat50 = blueSeat && opts.rationality50 !== undefined && opts.rationality50.scale > 0 && !(opts.rationality50.noVote && obs.gamePhase === 'team_vote') ? opts.rationality50.scale : 0;
  const rat50W = opts.rationality50?.weights === 'all' ? 'A' : '';
  const susp50 = blueSeat && opts.lakeSusp50 !== undefined && opts.lakeSusp50 > 0 && opts.lakeSusp50 < 1 ? opts.lakeSusp50 : 0;
  const vp53 = blueSeat && opts.viewpoint53 !== undefined && opts.viewpoint53.scale > 0 ? opts.viewpoint53 : null;
  // `evidenceOnce`（voteReads.ts）：位元 1 = 同一個核心的第 k 次提議照份數打折；位元 8 = 一張票照這個人平常怎麼投算幾份
  // （真人桌已經有自己擬合的讀票次方 `blueVoteTemper57`，不再打一次折）。
  const once = blueSeat ? (opts.evidenceOnce ?? 0) & ((opts.blueVoteTemper ?? 0) > 0 || obs.allPlayerIds.length !== 10 ? EVIDENCE.copies : EVIDENCE.copies | EVIDENCE.habits) : 0;
  // Round 56 `missionRole56`: blue seats, 10 players (the 10-player box always holds Oberon).
  const mr56 = blueSeat && opts.missionRole56 === true && obs.allPlayerIds.length === 10;
  // Round 68 `missionScore68`: blue seats, 10 players (the human table is 10-player).
  const ms68 = blueSeat && obs.allPlayerIds.length === 10 ? opts.missionScore68 ?? 0 : 0;
  // Round 91 `retroWhite91` / `winWhiten91` (Realism91.ts): blue seats only.
  const rw91 = blueSeat ? opts.retroWhite91 ?? 0 : 0;
  // Round 95 `neiHeiRead95` (Round95.ts): blue seats only.
  const nh95 = blueSeat ? Math.max(0, opts.neiHeiRead95 ?? 0) : 0;
  const nh95r3 = nh95 > 0 && opts.neiHeiRounds95 === 3;
  // Round 96 `biteRead96` (belief/bite96.ts): blue seats only.
  const bt96 = blueSeat ? Math.max(0, opts.biteRead96 ?? 0) : 0;
  // Round 98 `neiHeiRepeat98` (neiHeiRepeat98.ts): blue seats only.
  const nr98 = blueSeat ? Math.max(0, opts.neiHeiRepeat98 ?? 0) : 0;
  const ww91 = blueSeat ? Math.min(1, opts.winWhiten91 ?? 0) : 0;
  // Round 92 `recursiveRead92` (Round92.ts): blue seats only.
  // Loyal seats only: Percival's thumb reading and Merlin keep their own (the PG1129 Percival-lake ruling fixture moved with it on).
  const rr92 = blueSeat && obs.myRole === 'loyal' ? opts.recursiveRead92 ?? 0 : 0;
  // Round 92 `r1HideBelief92`: blue seats only (red frozen). Minimum likelihood P(0 fails | R1, 1 red) when R1 succeeds.
  const r1Hide92 = blueSeat ? Math.min(1, Math.max(0, opts.r1HideBelief92 ?? 0)) : 0;
  const r1HideBase92 = r1Hide92 > 0 ? Math.max(missionProb(1, 1, 0), 1e-6) : 1;
  const adjustR1Hide92 = (round: number, reds: number, fails: number, p: number): number => {
    if (r1Hide92 <= 0 || round !== 1 || fails !== 0 || reds < 1) return p;
    if (reds === 1) return Math.max(p, r1Hide92);
    return Math.min(r1Hide92, p * Math.max(1, r1Hide92 / r1HideBase92));
  };
  // Round 89: the joint layer replaces the loyal mixture (when the mixture would run) and Percival's strict thumbs (level-0 proposals only).
  const dm89Loyal = dm89Mode === 'loyal' && !recMix;
  const dm89Perc = dm89Mode === 'percival' && !recMix && !recProps;
  const dm89 = dm89Loyal || dm89Perc ? opts.worldDM89! : null;
  const fullKey = `${dm89 ? `|dm${dm89Loyal ? 'L' : 'P'}${dm89.lambda},${dm89.percival ? 1 : 0}${dm89.lake ? 1 : 0}${dm89.lakeFirst ? 1 : 0}${dm89.softVotes ? 1 : 0}${dm89.untempered ? 1 : 0}${dm89.noVotes ? 1 : 0}${dm89.publicViews ? 1 : 0}` : ''}${blueVT > 0 ? `|bvt${blueVT}` : ''}${mr56 ? '|mr' : ''}${ms68 > 0 ? `|ms${ms68}` : ''}${rw91 > 0 ? `|rw${rw91}` : ''}${nh95 > 0 ? `|nh${nh95}${nh95r3 ? 'r3' : ''}` : ''}${bt96 > 0 ? `|bt${bt96}` : ''}${nr98 > 0 ? `|nr${nr98}` : ''}${ww91 > 0 ? `|ww${ww91}` : ''}${rr92 > 0 ? `|rr${rr92}` : ''}${r1Hide92 > 0 ? `|r1h${r1Hide92}` : ''}${once > 0 ? `|eo${once}` : ''}${vp53 ? `|vp${vp53.scale},${vp53.skipForced ? 1 : 0},${vp53.power ?? 1}${vp53.cover ? `,c${vp53.cover.share}r${vp53.cover.rounds}` : ''}` : ''}${key}${rec > 0 ? `|L0${level0Signature(opts.recursiveLevel0)}` : ''}${pending ? '|pend' : ''}${lakeCal !== 1 ? `|lc${lakeCal}` : ''}${lakeIso ? '|iso' : ''}${lakePick > 0 ? `|lp${lakePick}` : ''}${rPow !== 1 ? `|rp${rPow}` : ''}${tremble > 0 ? `|tr${tremble}${trembleMask !== 7 ? `m${trembleMask}` : ''}` : ''}${rat50 > 0 ? `|ra${rat50}${rat50W}` : ''}${susp50 > 0 ? `|ls${susp50}` : ''}`;
  let store = caches.get(fullKey);
  if (!store) { store = new WeakMap(); caches.set(fullKey, store); }
  const hit = ac ? undefined : store.get(obs);
  if (hit) return hit;
  const view = buildCertainty(obs);
  // Round 48 `beliefConventionTremble`: the L0 worlds, the conventions as weights (`trembleLog` below).
  // Round 56b `trembleConventions56b`: only the masked conventions are soft; a world breaking a hard one is dropped (fallbacks: see the option).
  const trembleSel = tremble > 0 ? trembleWorlds56b(obs, view, trembleMask) : null;
  const worlds = trembleSel ? trembleSel.worlds : view.worlds('L1*');
  const conventions = trembleSel ? trembleSel.counter : null;
  const logEps = Math.log(tremble);
  const log1mEps = Math.log1p(-tremble);
  const ids = obs.allPlayerIds;
  const { bitOf: bit, maskOf } = seatBitsOf(ids);
  const me = obs.myPlayerId;
  const all = view.maskOf(ids);
  const thumbMask = view.maskOf(thumbs);
  const strictMask = dm89Perc ? 0 : view.maskOf(strict);
  const wizardMask = morganaR1 ? view.maskOf(obs.knownWizards ?? []) : 0;
  // Everything that does not depend on the world, computed once (the world loop below runs it for every world).
  const results = obs.questResults ?? [];
  const records: PlayerObservation['voteHistory'] = pending
    ? [...obs.voteHistory, { round: obs.currentRound ?? 1, attempt: (obs.failCount ?? 0) + 1, leader: obs.currentLeader, team: [...(obs.proposedTeam ?? [])], approved: false, votes: {} } as PlayerObservation['voteHistory'][number]]
    : obs.voteHistory;
  const srcW = (once & 1) !== 0 ? sourceWeights(records, obs) : null;
  // 跨層只算一次（`actCollect`）：動作 = 「第幾局-第幾次:座位」（隊長 = 那一次提議、其他人 = 他那一票）；沒有要的動作是 null。
  const slots = new Map<string, ActSlot>();
  const slotFor = (act: string): ActSlot | null => {
    if (!ac || (ac.want !== null && !ac.want.has(act))) return null;
    let s = slots.get(act);
    if (!s) { s = { act, sum: null }; slots.set(act, s); }
    return s;
  };
  const slotOf = (v: PlayerObservation['voteHistory'][number], id: string): ActSlot | null => slotFor(ac ? `${v.round}-${v.attempt}:${id}` : '');
  let cells = records.length;
  const pre = records.map((v, ix) => {
    const teamMask = view.maskOf(v.team);
    return {
      copyW: srcW ? srcW[ix] : 1,
      v,
      teamMask,
      leaderBit: bit(v.leader),
      leaderOn: v.team.includes(v.leader),
      at: 12 * ix,
      doomed: v.round <= 2 && v.attempt < 5 && !early,
      earlyMixed: earlyMix < 1 && v.round <= 2 && v.attempt < 5 && (mixRound === 0 || v.round === mixRound),
      r3: v.round > 2,
      keyRound: keyCells && v.round > 2 && results.slice(0, v.round - 1).filter((r) => r === 'fail').length >= 2,
      biteBit: biteMode > 0 && v.attempt < 5 ? biteSeatBit(obs, v, bit) : 0,
      retro91: rw91 > 0 && v.approved && v.attempt < 5 && v.round >= 3 && results[v.round - 1] === 'success',
      bite96: bt96 > 0 && v.leader !== me ? biteMask96(obs.questHistory, v, (t) => view.maskOf(t)) : null,
      voters: v.attempt >= 5 || policy || recVotes ? [] : ids.filter((id) => id !== me && v.votes[id] !== undefined)
        .map((id) => ({ b: bit(id), on: v.team.includes(id), yes: v.votes[id] === true, raw: v.votes[id], act: slotOf(v, id), at: 12 * cells++, cw: once > 0 ? voteWeight(records, ix, id, srcW ? srcW[ix] : 1, once) : 1 })),
      act: slotOf(v, v.leader),
    };
  });
  /**
   * 每個世界要加的項，每一種情況算一次，下面照原本的順序加。每個世界紅的人數都一樣，所以：
   *   - 一次提議（`p.at` 起 12 格，NaN = 還沒算）只看隊長是不是紅（+6）和隊上其他紅幾個；
   *   - 一張票（`x.at` 起 12 格）只看投票的人是不是紅（+6）和隊上 0／1／2+ 個紅，各兩項：票的格子；回頭讀的白球或內黑（沒有就是 0）。
   */
  const cell = new Float64Array(12 * cells).fill(NaN, 0, 12 * records.length);
  const fillVote = (p: (typeof pre)[number], x: (typeof pre)[number]['voters'][number], red: boolean, reds: number, at: number): void => {
    // Percival's thumbs: the good one is Merlin, the red one Morgana (in this world). Camp index: good 0, evil 1, merlin 2, morgana 3.
    const ci = (thumbMask & x.b) !== 0 ? (red ? 3 : 2) : red ? 1 : 0;
    let lp: number | null = null;
    let extra = 0;
    if ((strictMask & x.b) !== 0 && !red && p.r3) {
      // Strict Merlin: approves a team with a red it sees all but never (one red: Mordred with 1/reds).
      const pClean = voteProb('good', x.on, false, 3, true);
      const pYes = reds === 0 ? pClean : reds === 1 ? pClean / sizeOf(worlds[0] & all) + STRICT_EPS : STRICT_EPS;
      lp = Math.log(x.raw ? Math.min(pYes, 1 - STRICT_EPS) : 1 - Math.min(pYes, 1 - STRICT_EPS));
    }
    if (lp === null && p.biteBit !== 0 && x.b === p.biteBit) lp = biteVoteLog(biteMode, red, x.yes);
    if (lp === null && aloneCells && x.on && p.r3 && ci === 1) { const la = redAloneVoteLog(reds === 1, p.keyRound, x.yes); if (la !== Infinity) lp = la; }
    if (lp === null) {
      lp = voteLogIx(ci, x.on, reds > 0, p.r3, x.yes, p.keyRound);
      if (p.retro91 && !x.on && red) extra = rw91 * (x.yes ? -RETRO_A : RETRO_R);
      if (nh95 > 0 && x.on && !x.yes && x.b !== p.leaderBit && (!nh95r3 || p.r3)) extra = nh95 * voteLogIx(ci, true, reds > 0, p.r3, false, p.keyRound);
    }
    cell[at] = lp;
    cell[at + 1] = extra;
  };
  const nr98Terms = nr98 > 0 ? neiHeiDiffs98(obs.voteHistory, me).map((r) => ({ act: slotOf(r.record, r.voter), xb: bit(r.voter), dm: view.maskOf(r.suspects), cell: NEIHEI_DIFF_98[r.cell] })) : [];
  const nr98Log = (t: (typeof nr98Terms)[number], w: number): number => nr98 * Math.log(t.cell[(w & t.xb) !== 0 ? 1 : 0][(w & t.dm) !== 0 ? 1 : 0]);
  const quests = obs.questHistory.map((q, i) => ({
    round: q.round, mask: view.maskOf(q.team), fails: q.failCount ?? 0,
    // Round 91 `winWhiten91`: a successful mission the viewer's own certainty proves held a red → its term × (1 − w).
    pow91: ww91 > 0 && results[q.round - 1] === 'success' && view.minReds(q.team, 'L1*') >= 1 ? 1 - ww91 : 1,
    // Round 68: red already has two wins before this mission (and the score cell is in `MISSION_SCORE_68`'s scope).
    s68: ms68 > 0 && missionScoreApplies68(ms68, q.round) ? (obs.questHistory.slice(0, i).filter((x) => missionFailed(x)).length >= 2 ? 1 : 0) : -1,
  }));
  // Round 56: who can be Oberon — any red; for Merlin only a red he sees (Mordred is the one he cannot see).
  const oberonPool = mr56 ? (obs.myRole === 'merlin' && obs.knownEvils.length > 0 ? view.maskOf(obs.knownEvils) : all) : 0;
  const lakes = (obs.lakeHistory ?? []).map((l, i) => ({ l, first: i === 0 })).filter(({ l }) => l.declaredClaim !== 'none' && l.holderId !== me)
    .map(({ l, first }) => ({ hb: bit(l.holderId), tb: bit(l.targetId), evil: l.declaredClaim === 'evil', first, slot: ac ? slotFor(lakeAct(l.round, l.holderId)) : null }));
  /** 湖的動作（宣告、挑誰湖）讀進去的那一份：一個人只拿一次湖，照持湖的人找。 */
  const lakeSlot = (hb: number): ActSlot | null => (ac ? lakes.find((l) => l.hb === hb)?.slot ?? null : null);
  // Round 89 `worldDM89` bit 4: the red holder's claim split by first / later lake (human fit).
  const lakeFirst89 = dm89 !== null && dm89.lakeFirst;
  // Round 46 `beliefLakePick45`: the seats each declared lake could inspect (not a holder up to it, not an earlier target).
  const lakePicks = lakePick > 0 ? lakePickTerms(obs, me, bit, all) : [];
  // Round 50: the public-loyal rationality offsets (the viewer's own seat is never red in a blue viewer's worlds) and the mixture lake-pick terms.
  const rat50Weights = opts.rationality50?.weights === 'all' ? W50_ALL : W50_STRONG;
  const srcOf = (ix: number | undefined): number => (srcW && ix !== undefined ? srcW[ix] : 1);
  const rat50Terms = rat50 > 0 && !ac ? [...rationalityAdj50(obs, rat50, rat50Weights)].map(([id, a]) => ({ b: bit(id), a })) : [];
  if (srcW && rat50Terms.length > 0) for (const x of rationalityActs50(obs, rat50, rat50Weights)) if (srcOf(x.ix) !== 1) rat50Terms.push({ b: bit(x.leader), a: (srcOf(x.ix) - 1) * x.a });
  const susp50Terms = susp50 > 0 ? lakePickTerms50(obs, bit) : [];
  const vp53Terms = vp53 ? viewpointTerms53(obs, vp53.skipForced) : [];
  // 照份數打折：同樣份數的提議一起算。
  const vp53Groups = [...new Set(vp53Terms.map((t) => srcOf(t.ix)))].map((k) => ({ k, terms: vp53Terms.filter((t) => srcOf(t.ix) === k) }));
  // Percival (his own view): the good thumb is Merlin in each world.
  const vp53Thumbs = vp53 && obs.myRole === 'percival' && obs.publicLoyalView !== true && (obs.knownWizards ?? []).length === 2 ? view.maskOf(obs.knownWizards ?? []) : 0;
  const dmPre = dm89 ? dm89Pre(obs, dm89Perc ? 'percival' : 'loyal', dm89, bit, (t) => view.maskOf(t), (round, k) => proposalProb('good', round, k), (on, hasRed, round) => voteProb('good', on, hasRed, round, true)) : null;
  const mixOn = mixMode > 0 && !recMix && !dm89Loyal;
  const mixTerms = mixOn ? sharedMixture(obs, view, mixMode, zone, early, earlyMix, mixRound, policy || recVotes, once) : null;
  // Round 33: the recursive reader (Percival's strict-Merlin thumbs keep their own proposal model).
  const recLogs = rec > 0 ? recursiveLogs(obs, opts.recursiveLevel0 ?? {}, rec, (leader) => strict.includes(leader)) : null;
  const policyLog = recVotes ? recLogs?.votes ?? null : policy ? policyVoteLog(obs) : null;
  const recPropLog = recProps ? recLogs?.proposals ?? null : null;
  // Round 92 `recursiveRead92`: the public level-d − level-0 log factor (indexed by the world over `allPlayerIds` order).
  const rr92Delta = rr92 > 0 ? levelKDelta92(obs, rr92) : null;
  const rr92Index = rr92Delta ? levelKWorldIndex92() : null;
  const rr92Bits = rr92Delta ? ids.map((id) => bit(id)) : [];
  // 跨層只算一次（`actCollect`）：整條式子最後乘 rPow，這裡也乘。
  const addAct = (s: ActSlot | null, wi: number, x: number): void => {
    // 不可能的世界（log 0）：−∞ − (−∞) 是 NaN，不記（那個世界的權重本來就是 0；`baseActLogs` 也不讀它）。
    if (!s || x === 0 || Number.isNaN(x)) return;
    if (!s.sum) { s.sum = new Float64Array(worlds.length); ac!.acts.set(s.act, s.sum); }
    s.sum[wi] += rPow !== 1 ? rPow * x : x;
  };
  const addRec = (s: ActSlot, wi: number, d1: number, d2: number, d3: number, cw: number): void => addAct(s, wi, cw * (d1 + (tempered ? temperP * d2 + temperV * d3 : 0)));
  // 不在提議表、投票表裡，但屬於某一個動作的項：隊長合理度（每一次提議）；內黑的差別（每一次內黑）在 `nr98Terms`。
  const rat50Acts = ac && rat50 > 0 ? rationalityActs50(obs, rat50, rat50Weights).map((x) => ({ slot: slotOf(obs.voteHistory[x.ix], x.leader), b: bit(x.leader), a: srcOf(x.ix) * x.a })) : [];
  // 梅林混合（`merlinMixture`）不能照動作拆開：每一個動作的那一份 = 整個混合減掉拿掉這個動作的混合。每一次提議的隊長和每一票都算；這一層沒讀到的（`slotOf` 是 null）不算。
  // 自己第 1、2 局派的隊不會是別人（梅林候選）派的，那幾筆的票也不拆。
  const mixActs = ac && mixTerms ? mixTerms.acts.map((a, q) => ({ q, slot: a.id === me || (a.v.round < 3 && a.v.leader === me) ? null : slotOf(a.v, a.id) })).filter((a) => a.slot !== null) : [];
  const mixQ = Int32Array.from(mixActs, (a) => a.q);
  const mixWithout = new Float64Array(mixQ.length);
  // 隊長視角（`viewpoint53`）每一次提議一項，可以照動作拆開（機器人桌：它取代提議表，提議表的次方是 1e-9）。
  const vpActs = ac && vp53 ? vp53Terms.flatMap((t) => { const v = t.ix !== undefined ? obs.voteHistory[t.ix] : undefined; const slot = v ? slotOf(v, v.leader) : null; return slot ? [{ slot, terms: [t], k: srcOf(t.ix) }] : []; }) : [];
  // 跨層只算一次：這一層沒讀到的紀錄（隊長、每一票都不要）整筆跳過（那一份照動作各自獨立）。
  const read = ac ? pre.filter((p) => p.act !== null || p.voters.some((x) => x.act !== null)) : pre;
  // 每個世界三個加總。一筆紀錄、一張票地往每個世界加：每個世界自己加的順序跟一個世界一個世界算一樣，數字就一樣。
  const lps = new Float64Array(worlds.length);
  // Round 26 `beliefTemper`: the proposal and vote terms are summed apart and tempered (α ≤ 1) — votes and proposals react to the same
  // public record, so treating them as independent given the world counts that record many times over (infl_research.md §1.2).
  const lpps = new Float64Array(worlds.length);
  const lvs = new Float64Array(worlds.length);
  const redsOn = new Uint8Array(worlds.length); // 2 × 隊上幾個紅（最多算 2 個）
  for (const p of read) {
    const { v, teamMask } = p;
    for (let wi = 0; wi < worlds.length; wi++) {
      const w = worlds[wi];
      // Percival's thumbs: the good one is Merlin, the red one Morgana (in this world). Camp index: good 0, evil 1, merlin 2, morgana 3.
      const campIx = (b: number): number => ((thumbMask & b) !== 0 ? ((w & b) !== 0 ? 3 : 2) : (w & b) !== 0 ? 1 : 0);
      let lp = lps[wi];
      let lpp = lpps[wi];
      // Strict Merlin (Percival's good thumb in this world): proposals from its seen-clean pool.
      if ((strictMask & p.leaderBit) !== 0 && (w & p.leaderBit) === 0 && p.leaderOn) {
        if (p.doomed && zone) {
          // Zone-cutting Merlin (R1–R2 non-forced): averaged over which red is the unseen Mordred.
          const reds = ids.filter((id) => (w & bit(id)) !== 0);
          let zs = 0;
          const prior = priorOf(obs, v);
          for (const d of reds) zs += Math.exp(zoneLog(ids, v.leader, v.team, new Set(reds.filter((r) => r !== d)), prior));
          if (tempered) lpp += Math.log(zs / Math.max(1, reds.length)); else lp += Math.log(zs / Math.max(1, reds.length));
        } else if (!p.doomed) {
          const k = sizeOf(w & teamMask);
          const reds = sizeOf(w & all);
          const pool = ids.length - 1 - (reds - 1); // the blues + the unseen Mordred
          const n = choose(pool, v.team.length - 1);
          // Probabilities of this exact team: ε spread over every possible team when Merlin could not pick it.
          const any = choose(ids.length - 1, v.team.length - 1);
          const strictP = k >= 2 || n === 0 ? STRICT_EPS / any : (k === 1 ? 1 / reds : 1) / n;
          if (p.earlyMixed) {
            // `merlinEarlyMix`: a share 1 − q of the doomed proposals follow the public view (the generic proposal table).
            const others = all & ~p.leaderBit;
            const redsAvail = sizeOf(w & others);
            const kk = sizeOf(w & teamMask & ~p.leaderBit);
            const ng = choose(redsAvail, kk) * choose(sizeOf(others) - redsAvail, v.team.length - 1 - kk);
            const genericP = ng > 0 ? proposalProbIx(earlyGood ? 0 : campIx(p.leaderBit), p.r3, kk) / ng : 0;
            if (tempered) lpp += Math.log(earlyMix * strictP + (1 - earlyMix) * genericP); else lp += Math.log(earlyMix * strictP + (1 - earlyMix) * genericP);
          } else if (tempered) {
            lpp += Math.log(strictP);
          } else lp += Math.log(strictP);
        }
      } else if (v.leader !== me && p.leaderOn && (!(recProps || recMix) || (strictMask & p.leaderBit) !== 0)) {
        // Proposal (the leader on its own team; not the viewer's own).
        const k = sizeOf(w & teamMask & ~p.leaderBit);
        const at = p.at + ((w & p.leaderBit) !== 0 ? 6 : 0) + k;
        let x = cell[at];
        if (Number.isNaN(x)) {
          const others = all & ~p.leaderBit;
          const redsAvail = sizeOf(w & others);
          const goodsAvail = sizeOf(others) - redsAvail;
          const n = choose(redsAvail, k) * choose(goodsAvail, v.team.length - 1 - k);
          const ci = campIx(p.leaderBit);
          x = n > 0 ? Math.log(proposalProbIx(ci, p.r3, k) / n) : 0;
          cell[at] = x;
        }
        if (tempered) lpp += x; else lp += x;
      }
      // Round 96 `biteRead96`: the bite's own cell (leader camp × a red among the bitten × leader on the failed team — his own card is private info × 3+1),
      // on top of the generic proposal term. Not under the proposals' temper: the default reader tempers proposals to ~0 (`beliefTemper`), so this
      // cell is the only proposal read there (no double count with the generic cell); b itself is the weight.
      if (p.bite96) lp += bt96 * biteLog96((w & p.leaderBit) !== 0, (w & p.bite96.mask) !== 0, p.bite96.leaderOn, p.bite96.plus31);
      // Votes (no vote on the forced fifth proposal: `voters` is empty there).
      // 這一次提議（隊長那一份）讀進去多少；下面每一票各記一份。最後照這一筆紀錄的 copyW、提議／投票的次方換算。
      // copyW 是這一筆紀錄的常數：每一份在 copyW 縮之前的量 × copyW。
      // 自己減自己不是多餘：平常是 0，總和是 −∞ 時是 NaN（不記），跟下面投票那段一樣。
      if (p.act) addRec(p.act, wi, lp - lps[wi], lpp - lpps[wi], lvs[wi] - lvs[wi], p.copyW);
      lps[wi] = p.copyW === 1 ? lp : lps[wi] + p.copyW * (lp - lps[wi]);
      lpps[wi] = p.copyW === 1 ? lpp : lpps[wi] + p.copyW * (lpp - lpps[wi]);
      redsOn[wi] = 2 * Math.min(2, sizeOf(w & teamMask));
    }
    const sum = tempered ? lvs : lps;
    for (const x of p.voters) {
      for (let c = 0; c < 6; c++) fillVote(p, x, c >= 3, c % 3, x.at + 2 * c);
      const s = x.act ? sum.slice() : null;
      if (x.cw === 0) continue;
      addVote(sum, worlds, x.b, redsOn, cell, x.at, x.cw);
      if (!s) continue;
      // 每一票那一份已經乘了自己的份數（`cw`）。沒動到的加總相減是 0，−∞ 相減是 NaN（不記）。
      for (let wi = 0; wi < worlds.length; wi++) {
        const d = sum[wi] - s[wi];
        addRec(x.act!, wi, tempered ? lps[wi] - lps[wi] : d, lpps[wi] - lpps[wi], d, 1);
      }
    }
  }
  const logW = worlds.map((w, wi) => {
    let lp = lps[wi];
    let lpp = lpps[wi];
    let lv = lvs[wi];
    if (ac) {
      // 跨層只算一次只要每一個動作那一份：梅林混合（拿掉一個動作）、隊長視角和隊長合理度每一次提議一項、內黑的差別一次內黑一項；任務、湖這些不屬於某一個動作的項不用算。
      if (mixTerms && mixQ.length > 0) {
        const mx = sharedMixtureLog(mixTerms, me, w, mixQ, mixWithout);
        for (let k = 0; k < mixQ.length; k++) addAct(mixActs[k].slot, wi, (tempered ? temperV : 1) * (mx - mixWithout[k]));
      }
      for (const { slot, terms, k } of vpActs) addAct(slot, wi, k * (vp53!.power ?? 1) * viewpointLog53(terms, w, vp53!.scale, vp53Thumbs, vp53!.cover));
      for (const x of rat50Acts) if ((w & x.b) !== 0) addAct(x.slot, wi, x.a);
      for (const t of nr98Terms) addAct(t.act, wi, nr98Log(t, w));
      return 0;
    }
    for (const t of nr98Terms) lp += nr98Log(t, w);
    const obCand = mr56 && quests.length > 0 ? w & oberonPool : 0;
    if (obCand !== 0) {
      // Round 56 `missionRole56`: the missions' joint likelihood averaged over which red is Oberon (each equally likely).
      let tot = 0;
      let nOb = 0;
      for (let x = obCand; x; x &= x - 1) {
        const ob = x & -x;
        let pr = 1;
        for (const q of quests) {
          const reds = sizeOf(w & q.mask);
          if (morganaR1 && q.round === 1 && reds === 1 && (w & q.mask & wizardMask) !== 0) { pr *= q.fails === 0 ? STRICT_EPS : 1 - STRICT_EPS; continue; }
          const isOb = (q.mask & ob) !== 0;
          const pq0 = q.s68 >= 0 ? missionProbScore68(q.round, q.s68 === 1, reds, q.fails, (f) => missionProbRole56(q.round, reds, f, isOb)) : missionProbRole56(q.round, reds, q.fails, isOb);
          const pq = adjustR1Hide92(q.round, reds, q.fails, pq0);
          pr *= q.pow91 !== 1 ? Math.pow(pq, q.pow91) : pq;
        }
        tot += pr;
        nOb++;
      }
      lp += tot > 0 ? Math.log(tot / nOb) : -1e9;
    } else for (const q of quests) {
      const reds = sizeOf(w & q.mask);
      if (morganaR1 && q.round === 1 && reds === 1 && (w & q.mask & wizardMask) !== 0) {
        // The only red on the R1 team is the Morgana thumb (this world): she fails (the human rule; round 16).
        lp += Math.log(q.fails === 0 ? STRICT_EPS : 1 - STRICT_EPS);
        continue;
      }
      const p0 = q.s68 >= 0 ? missionProbScore68(q.round, q.s68 === 1, reds, q.fails, (f) => missionProb(q.round, reds, f)) : missionProb(q.round, reds, q.fails);
      const p = adjustR1Hide92(q.round, reds, q.fails, p0);
      lp += p > 0 ? q.pow91 * Math.log(p) : -1e9;
    }
    if (mixTerms) {
      const mx = sharedMixtureLog(mixTerms, me, w);
      if (tempered) lv += mx; else lp += mx;
    }
    if (dmPre) { const x = dm89Log(dmPre, w); if (tempered && !dmPre.cfg.untempered) lv += x; else lp += x; }
    if (policyLog) { if (tempered) lv += policyLog(w); else lp += policyLog(w); }
    if (recPropLog) { if (tempered) lpp += recPropLog(w); else lp += recPropLog(w); }
    if (tempered) lp += temperP * lpp + temperV * lv;
    for (const l of lakes) {
      if ((w & l.hb) === 0) continue;
      const p = lakeFirst89 ? dm89RedLakeEvil(l.first, (w & l.tb) !== 0) : redLakeProb((w & l.tb) !== 0);
      const said = lakeCal * Math.log(l.evil ? p : 1 - p);
      lp += said;
      if (l.slot) addAct(l.slot, wi, said);
    }
    for (const l of lakePicks) {
      if ((w & l.hb) === 0) continue;
      const kRed = sizeOf(w & l.valid);
      const kBlue = l.n - kRed;
      const targetRed = (w & l.tb) !== 0;
      // P(pick this target | red holder) relative to the blue holder's uniform 1 / n (the constant cancels).
      const pick = targetRed ? (kBlue > 0 ? lakePick / kRed : 1 / kRed) : (kRed > 0 ? (1 - lakePick) / kBlue : 1 / kBlue);
      const chose = Math.log(pick * l.n);
      lp += chose;
      if (ac) addAct(lakeSlot(l.hb), wi, chose);
    }
    for (const t of rat50Terms) if ((w & t.b) !== 0) lp += t.a;
    if (vp53) for (const g of vp53Groups) lp += g.k * (vp53.power ?? 1) * viewpointLog53(g.terms, w, vp53.scale, vp53Thumbs, vp53.cover);
    for (const l of susp50Terms) {
      if ((w & l.hb) === 0) continue;
      const kRed = sizeOf(w & l.valid);
      const ws = kRed > 0 ? susp50 : 0;
      const chose = Math.log(ws * ((w & l.tb) !== 0 ? 1 / kRed : 0) / l.pL + (1 - ws));
      lp += chose;
      if (ac) addAct(lakeSlot(l.hb), wi, chose);
    }
    if (conventions) {
      const c = conventions(w);
      lp += c.broken * logEps + c.kept * log1mEps;
    }
    if (rr92Delta && rr92Index) {
      let m = 0;
      for (let i = 0; i < rr92Bits.length; i++) if ((w & rr92Bits[i]) !== 0) m |= 1 << i;
      const j = rr92Index.get(m);
      if (j !== undefined) lp += rr92Delta[j];
    }
    return rPow !== 1 ? rPow * lp : lp;
  });
  if (ac) {
    ac.worlds = worlds;
    return { worlds, wts: [], bitOf: bit, maskOf };
  }
  let wts: number[] = [];
  if (worlds.length > 0) {
    const max = Math.max(...logW);
    const raw = logW.map((x) => Math.exp(x - max));
    const tot = raw.reduce((a, b) => a + b, 0);
    wts = raw.map((x) => x / tot);
    if (lakeIso) wts = lakeIsoReweight(obs, worlds, wts, bit);
  }
  const out: Posterior = { worlds, wts, bitOf: bit, maskOf };
  store.set(obs, out);
  return out;
}

/**
 * Round 41 `beliefLakeIso41` (lp39 BL-cal): the posterior's P(another holder is red) recalibrated per lake by an isotonic map fitted on the
 * human records (loyal / Percival viewers at every team vote after that lake, 69,452 points; lakes 1–2 out of sample: four-band mean gap
 * 1.6–2.5pp, every band within 4pp; lake 3 mean gap about 7pp — few games). The map moves the holder's marginal; the worlds where the holder is red are scaled by one odds factor, so
 * every other seat's share moves with it through the joint. Lakes in record order; a certain holder (0 or 1) stays certain.
 */
export const LAKE_ISO_41: Readonly<Record<number, ReadonlyArray<readonly [number, number]>>> = {
  1: [[0.000, 0.000], [0.010, 0.071], [0.065, 0.166], [0.125, 0.211], [0.181, 0.244], [0.232, 0.295], [0.282, 0.332], [0.331, 0.376], [0.378, 0.401], [0.425, 0.442], [0.468, 0.474], [0.512, 0.480], [0.556, 0.511], [0.603, 0.537], [0.654, 0.566], [0.706, 0.622], [0.759, 0.668], [0.813, 0.724], [0.889, 0.777], [0.978, 0.850], [1.000, 1.000]],
  2: [[0.000, 0.000], [0.001, 0.034], [0.005, 0.072], [0.011, 0.084], [0.030, 0.160], [0.061, 0.232], [0.085, 0.267], [0.117, 0.298], [0.166, 0.366], [0.229, 0.432], [0.312, 0.508], [0.416, 0.559], [0.544, 0.620], [0.672, 0.660], [0.783, 0.707], [0.877, 0.752], [0.948, 0.852], [0.992, 0.935], [1.000, 1.000]],
  3: [[0.000, 0.000], [0.001, 0.028], [0.013, 0.091], [0.063, 0.174], [0.217, 0.310], [0.519, 0.659], [0.803, 0.749], [0.956, 0.829], [0.996, 0.930], [1.000, 1.000]],
};

export function lakeIso41Map(lake: number, p: number): number {
  const K = LAKE_ISO_41[Math.min(Math.max(lake, 1), 3)];
  if (p <= K[0][0]) return K[0][1];
  for (let i = 1; i < K.length; i++) {
    const [x0, y0] = K[i - 1];
    const [x1, y1] = K[i];
    if (p <= x1) return y0 + ((y1 - y0) * (p - x0)) / Math.max(1e-9, x1 - x0);
  }
  return K[K.length - 1][1];
}

function lakeIsoReweight(obs: PlayerObservation, worlds: readonly number[], wts: number[], bit: (id: string) => number): number[] {
  let out = wts;
  (obs.lakeHistory ?? []).forEach((l, li) => {
    if (l.declaredClaim === 'none' || l.holderId === obs.myPlayerId) return;
    const hb = bit(l.holderId);
    if (hb === 0) return;
    let p = 0;
    for (let i = 0; i < worlds.length; i++) if ((worlds[i] & hb) !== 0) p += out[i];
    if (p <= 1e-9 || p >= 1 - 1e-9) return;
    const q = Math.min(Math.max(lakeIso41Map(li + 1, p), 1e-6), 1 - 1e-6);
    const m = (q / (1 - q)) / (p / (1 - p));
    let tot = 0;
    const nw = out.map((w, i) => { const x = (worlds[i] & hb) !== 0 ? w * m : w; tot += x; return x; });
    out = nw.map((x) => x / tot);
  });
  return out;
}

/** Round 35 `beliefRecursiveLeadScope`: does this team pick read the recursive posterior. */
function recursiveLeadInScope(obs: PlayerObservation, scope: number): boolean {
  if (scope <= 0) return true;
  const round = obs.currentRound ?? 1;
  if (scope === 1) return false;
  if (scope === 2) return round === 2 && (obs.questResults ?? [])[0] === 'fail';
  if (scope === 3) return round <= 2;
  if (scope === 5) return round >= 3;
  // 6 = 2，只有派西（第 35 回合量尺：第 1 局失敗之後的第 2 局，派西用遞迴後驗挑隊 +0.06、忠臣 −0.25）。
  if (scope === 6) return obs.myRole === 'percival' && round === 2 && (obs.questResults ?? [])[0] === 'fail';
  return round === 2;
}

/** 鐵咬: the bit of the one member of the last failed mission before `v`'s round that `v`'s team drops (off the team, not the leader); 0 = none. */
/** Round 96 `biteRead96`: the bitten seats of a bite proposal as a mask (+ 3+1); not a bite → null. */
function biteMask96(quests: PlayerObservation['questHistory'], v: PlayerObservation['voteHistory'][number], maskOf: (ids: readonly string[]) => number): { mask: number; plus31: boolean; leaderOn: boolean } | null {
  const b = bite96(quests ?? [], v);
  return b ? { mask: maskOf(b.bitten), plus31: b.plus31, leaderOn: b.leaderOn } : null;
}

function biteSeatBit(obs: PlayerObservation, v: PlayerObservation['voteHistory'][number], bit: (id: string) => number): number {
  const failed = obs.questHistory.filter((q) => q.round < v.round && obs.questResults[q.round - 1] === 'fail');
  const last = failed[failed.length - 1];
  if (!last) return 0;
  const out = last.team.filter((id) => !v.team.includes(id));
  if (out.length !== 1 || out[0] === v.leader || out[0] === obs.myPlayerId) return 0;
  return bit(out[0]);
}

const shareCache = new WeakMap<Posterior, Map<string, number>>();

/**
 * How the blues read the Merlin candidate's doomed R1–R2 proposals: strictly (`merlinLoyalStyle`: from the seen-clean pool), or —
 * round 22 `merlinDoomedPublic` ≥ 2, where Merlin follows the public view there — as a generic blue's (2), half and half
 * (2 + `merlinDoomedPublicHalf`), or generic in R1 only (3) / R2 only (4).
 */
function merlinEarlyOptions(t: Readonly<Partial<AgentTuning>>): Pick<BayesOptions, 'merlinEarlyStrict' | 'merlinEarlyMix' | 'merlinEarlyMixRound' | 'merlinEarlyGood'> {
  const strict = t.merlinLoyalStyle === true;
  // Round 77 `merlinCover77` (Round77.ts): Merlin sends the loyal pipeline's team on a share q of his R1–R2 non-forced proposals — those read
  // 1 − q strict, q generic (the round bits of `merlinCoverScope77` pick the round). Off = null, nothing changes.
  const cover77 = strict ? merlinCoverMix77(t) : null;
  if (cover77) return { merlinEarlyStrict: true, merlinEarlyMix: cover77.mix, merlinEarlyMixRound: cover77.round, merlinEarlyGood: true };
  const m = t.merlinDoomedPublic ?? 0;
  // Round 24 `merlinDoomedAvoidMix`: a share q strict, 1 − q generic (Merlin's `merlinDoomedAvoid` teams sometimes hold a seen red).
  const q = t.merlinDoomedAvoidMix ?? 0;
  if (strict && m === 0 && q > 0 && q < 1) return { merlinEarlyStrict: true, merlinEarlyMix: q };
  if (!strict || m < 2) return { merlinEarlyStrict: strict, merlinEarlyMix: 1 };
  if (m >= 3) return { merlinEarlyStrict: true, merlinEarlyMix: t.merlinDoomedPublicHalf === true ? 0.5 : 0, merlinEarlyMixRound: m === 3 ? 1 : 2 };
  if (t.merlinDoomedPublicHalf === true) return { merlinEarlyStrict: true, merlinEarlyMix: 0.5 };
  return { merlinEarlyStrict: false, merlinEarlyMix: 1 };
}

/**
 * Round 26 `beliefTemper`: α in (0, 1] tempers the vote terms; a value ≥ 10 is two digits — tens = vote α × 10, ones = proposal α × 10
 * (57 = votes 0.5, proposals 0.7; a 0 digit = 1). 0 = off.
 */
function temperOf(x: number): Pick<BayesOptions, 'voteTemper' | 'proposalTemper'> {
  if (!(x > 0)) return {};
  if (x <= 1) return { voteTemper: x };
  const v = Math.floor(x / 10) / 10;
  const pp = (Math.round(x) % 10) / 10;
  return { voteTemper: v > 0 ? v : 1, proposalTemper: pp > 0 ? pp : 1 };
}

/**
 * Round 48 `beliefRecalib`: the per-round factors (rounds 1–5), fitted on the even-indexed human games of `games_cache.json`
 * (`scripts/beliefRecalibFit.ts`, blue viewers at every non-forced vote; the odd-indexed games are the held-out check).
 * 1 = world power b_r (`recalibPower`); 2 = vote / proposal temper factor m_r (`recalibTemper`); 3 = 1 except at the viewer's own votes.
 */
export const RECALIB_48: Readonly<Record<number, { power?: readonly number[]; temper?: readonly number[]; noVote?: boolean }>> = {
  // Train-split log-loss minima (R1 is flat across the grid, kept at 1): R2 0.9, R3 0.75, R4 0.5, R5 0.4.
  1: { power: [1, 0.9, 0.75, 0.5, 0.4] },
  // The same for the temper factor (R1 flat → 1): R2 0.75, R3 0.45–0.6, R4 0.25–0.3, R5 0.25 (votes 0.7 → 0.175, proposals 0.3 → 0.075).
  2: { temper: [1, 0.75, 0.5, 0.25, 0.25] },
  // 1 everywhere but the viewer's own votes (which keep the posterior their thresholds were set on).
  3: { power: [1, 0.9, 0.75, 0.5, 0.4], noVote: true },
};

/**
 * Round 56b (`trembleConventions56b`; the site owner 2026-11-18 / 11-20: A0 and A1 stay hard, A2 「還湖」 soft at ε): the world set and the
 * per-world convention count of a tremble posterior. mask 7 = round 48 (L0 worlds, every convention soft). Otherwise the L0 worlds that break
 * no hard convention, with `broken` / `kept` restricted to the soft ones (`kept` only while A0 is soft); when none is left, the L1 fallbacks:
 * A0 alone (if A0 is hard) and then L0, without convention weights.
 */
export function trembleWorlds56b(
  obs: PlayerObservation,
  view: ReturnType<typeof buildCertainty>,
  mask: number,
): { worlds: readonly number[]; counter: ((w: number) => { broken: number; kept: number }) | null } {
  const count = conventionCounter(obs, view.params);
  const l0 = view.worlds('L0');
  if (mask === 7) return { worlds: l0, counter: count };
  const soft0 = (mask & 1) !== 0;
  const soft1 = (mask & 2) !== 0;
  const soft2 = (mask & 4) !== 0;
  const memo = new Map<number, { broken: number; kept: number }>();
  const kept: number[] = [];
  for (const w of l0) {
    const c = count(w);
    if ((!soft0 && c.a0 > 0) || (!soft1 && c.a1 > 0) || (!soft2 && c.a2 > 0)) continue;
    kept.push(w);
    memo.set(w, { broken: (soft0 ? c.a0 : 0) + (soft1 ? c.a1 : 0) + (soft2 ? c.a2 : 0), kept: soft0 ? c.kept : 0 });
  }
  if (kept.length > 0) return { worlds: kept, counter: (w) => memo.get(w) ?? { broken: 0, kept: 0 } };
  if (!soft0) {
    const a0 = l0.filter((w) => count(w).a0 === 0);
    if (a0.length > 0) return { worlds: a0, counter: null };
  }
  return { worlds: l0, counter: null };
}

function recalibOf(t: Readonly<Partial<AgentTuning>>): Pick<BayesOptions, 'recalibPower' | 'recalibTemper' | 'recalibNoVote' | 'conventionTremble' | 'conventionTrembleMask'> {
  const r = RECALIB_48[t.beliefRecalib ?? 0];
  const eps = t.beliefConventionTremble ?? 0;
  const mask = t.trembleConventions56b ?? 0;
  return {
    ...(r?.power ? { recalibPower: r.power } : {}),
    ...(r?.temper ? { recalibTemper: r.temper } : {}),
    ...(r?.noVote ? { recalibNoVote: true } : {}),
    ...(eps > 0 ? { conventionTremble: eps } : {}),
    ...(eps > 0 && mask > 0 && mask < 7 ? { conventionTrembleMask: mask } : {}),
  };
}

/** The posterior options a seat's tuning asks for (one place for every caller). */
/**
 * Round 53 `viewpoint53` (`Viewpoint53.ts`): bit 1 = read the proposals from the leader's viewpoint (q, r fitted on the human records);
 * bit 2 = it replaces the proposal tables (proposal powers → 0); bit 4 = the forced fifth proposals are not read by it; bit 8 = q, r × 0.5.
 * Round 53b `viewpointPow53`: a power (0, 1] on the whole viewpoint term (the proposals are not independent statements; same idea as `beliefTemper`); 0 / 1 = none.
 */
function withViewpoint53(o: BayesOptions, x: number, pow = 0, cover: { mix: number; round: number } | null = null, thumbOnce = false): BayesOptions {
  if ((x & 1) === 0) return o;
  // Round 77 `merlinCover77`: the R1–R2 non-forced proposals Merlin sends as a loyal are read with the loyal's q (`Viewpoint53.viewpointLog53`).
  const cover77 = cover && cover.mix < 1 ? { cover: { share: 1 - cover.mix, rounds: cover.round === 0 ? 3 : cover.round } } : {};
  const out: BayesOptions = { ...o, viewpoint53: { scale: (x & 8) !== 0 ? 0.5 : 1, skipForced: (x & 4) !== 0, ...(pow > 0 && pow !== 1 ? { power: pow } : {}), ...cover77 } };
  if ((x & 2) !== 0) {
    out.proposalTemper = 1e-9;
    if (out.leadProposalTemper !== undefined) out.leadProposalTemper = 1e-9;
  }
  if (thumbOnce) out.thumbOnce = { proposalTemper: o.proposalTemper, leadProposalTemper: o.leadProposalTemper };
  return out;
}

/** Round 91 `retroWhite91` (Realism91.ts): log factors for off-team approvers / rejecters of a successful mission in the worlds where they are red
 * (human games, the date-sorted first 2/3: approvers 59% red vs 67% read, rejecters 73% vs 68%; `scripts/realismBelief91.ts`). */
export const RETRO_A = 0.36;
export const RETRO_R = 0.23;

/**
 * 2026-12-11：ownView（自己的先驗雜訊）只在第 1 局當平手時的打破器——開 `loyalFlowView`（沒有位元 8）而 `ownViewRounds` 沒設（0 = 每局）時改成只讀第 1 局：
 * 第 2 局起已經有真的證據（任務、四次以上提議），雜訊（sigma 0.3、R2 權重約 0.95）會蓋過資訊流（Spot 3 把 4、9 拉乾淨）。
 * 這是**開關範圍裡的座位**用的上限（`BayesOptions.ownView.loyalMaxRound`；後驗裡用 `loyalFlowOwnViewApplies` 判斷）；範圍外（派西沒有位元 4、梅林、紅方、非 10 人局）照 `ownViewRounds`。
 */
export function ownViewMaxRound(t: Readonly<Partial<AgentTuning>>): number {
  const r = t.ownViewRounds ?? 0;
  const lfv = Math.round(t.loyalFlowView ?? 0);
  return r === 0 && (lfv & 3) !== 0 && (lfv & 8) === 0 ? 1 : r;
}

/** `leaderReads` 的位元；`neiHeiRepeat98` 開著的桌（練習房）原本的後驗已經讀了內黑的差別，不再讀位元 128。 */
const leaderReadBits = (t: Readonly<Partial<AgentTuning>>): number => Math.round(t.leaderReads ?? 0) & ((t.neiHeiRepeat98 ?? 0) > 0 ? 127 : 255);

const optionsByTuning = new WeakMap<Readonly<Partial<AgentTuning>>, BayesOptions>();

/** 一份調參物件只做一次選項（調參做好之後不會再改；選項大家共用，只能讀）。 */
export function bayesOptionsOf(tuning: Readonly<Partial<AgentTuning>>): Readonly<BayesOptions> {
  let o = optionsByTuning.get(tuning);
  if (!o) { o = makeBayesOptions(tuning); optionsByTuning.set(tuning, o); }
  return o;
}

function makeBayesOptions(t0: Readonly<Partial<AgentTuning>>): BayesOptions {
  // Round 97 `entropyCore97` bit 1 (info/read97.ts): the calibrated reading on top of this tuning (off: the same object).
  const t = readTuning97(t0);
  const worldRead = Math.round(t.percivalWorldRead ?? 0);
  return withViewpoint53({
    thumbRoles: t.bayesThumbRoles === true,
    strictMerlin: t.percivalThumbLogic === true,
    merlinMixture: t.loyalMerlinRead ?? 0,
    ...(dm89Cfg(t) ? { worldDM89: dm89Cfg(t)! } : {}),
    zoneMerlin: t.merlinZoneSignal === true,
    ...merlinEarlyOptions(t),
    botTables: t.beliefBotTables ?? 0,
    botTablesNext: t.beliefBotTablesNext === true,
    botMissionNext: t.beliefBotMissionNext === true,
    keyVoteCells: t.beliefKeyVoteCells === true,
    morganaR1: t.percivalMorganaR1 === true,
    redAloneCells: t.beliefRedAloneCells === true,
    biteCell: t.beliefBiteCell ?? 0,
    strongTables: t.beliefStrongTables === true,
    ...(t.beliefLeadStrong === true ? { leadStrongTables: true } : {}),
    ...((t.beliefStrongParts ?? 0) > 0 ? { strongParts: t.beliefStrongParts } : {}),
    policyVotes: t.beliefPolicyVotes === true,
    // Level 0 of the recursive reader never reads the pending proposal (round 39 review): its voter views (`infl/flow.ts`
    // `seatViewObs`) carry no `seatTeam`, so the blue-only gate would pass for every voter, red seats' readings included, and the
    // recursive vote model was fitted on level-0 features without it.
    ...((t.beliefRecursive ?? 0) > 0 ? { recursive: t.beliefRecursive, recursiveLevel0: bayesOptionsOf({ ...t, beliefRecursive: 0, beliefLeadRecursive: 0, ownView: 0, ownViewKeep: 0, beliefPendingProposal: false, percivalWorldRead: 0, percivalLeaderReads: 0, beliefLakeCal40: 0, beliefLakeIso41: 0, beliefLakePick45: 0, beliefRecalib: 0, beliefConventionTremble: 0, loyalRationality50: 0, lakePickSuspicion50: 0, viewpoint53: 0, blueVoteTemper57: 0, worldDM89: 0, mlBelief90: 0, r1HideBelief92: 0, flowRead1210: 0, percivalMerlinInfo: 0, loyalFlowView: 0, ironReadBelief: 0 }), ...(t.beliefRecursiveNoLead === true ? { recursiveNoLead: true } : {}), ...((t.beliefRecursiveLeadScope ?? 0) > 0 ? { recursiveLeadScope: t.beliefRecursiveLeadScope } : {}) } : {}),
    ...((t.beliefRecursive ?? 0) <= 0 && (t.beliefLeadRecursive ?? 0) > 0
      ? { leadRecursive: t.beliefLeadRecursive, recursiveLevel0: bayesOptionsOf({ ...t, beliefRecursive: 0, beliefLeadRecursive: 0, ownView: 0, ownViewKeep: 0, beliefPendingProposal: false, percivalWorldRead: 0, percivalLeaderReads: 0, beliefLakeCal40: 0, beliefLakeIso41: 0, beliefLakePick45: 0, beliefRecalib: 0, beliefConventionTremble: 0, loyalRationality50: 0, lakePickSuspicion50: 0, viewpoint53: 0, blueVoteTemper57: 0, worldDM89: 0, mlBelief90: 0, r1HideBelief92: 0, flowRead1210: 0, percivalMerlinInfo: 0, loyalFlowView: 0, ironReadBelief: 0 }), ...((t.beliefRecursiveLeadScope ?? 0) > 0 ? { recursiveLeadScope: t.beliefRecursiveLeadScope } : {}), ...((t.beliefLeadBlend ?? 0) > 0 ? { leadBlend: t.beliefLeadBlend } : {}) } : {}),
    ...temperOf(t.beliefTemper ?? 0),
    ...leadTemperOf(t.beliefLeadTemper ?? 0),
    ...((t.ownView ?? 0) > 0 || (t.ownViewKeep ?? 0) > 0 ? { ownView: { sigma: t.ownView ?? 0, keep: t.ownViewKeep ?? 0, scope: Math.max(1, t.ownViewScope ?? 0), maxRound: t.ownViewRounds ?? 0, ...(ownViewMaxRound(t) !== (t.ownViewRounds ?? 0) ? { loyalMaxRound: ownViewMaxRound(t) } : {}) } } : {}),
    // Retired in round 39: not combined with `percivalRead39` (the round-39 read keeps the two-fail-card evidence it erased).
    ...(t.beliefThumbNoStain === true && !((t.percivalRead39 ?? 0) > 0) ? { thumbNoStain: true } : {}),
    ...(t.percivalRead39 === 1 ? { thumbRead39: true } : {}),
    ...(t.percivalRead39 !== 1 && (t.thumbBlend74 ?? 0) > 0 ? { thumbBlend74: Math.min(t.thumbBlend74 as number, 1) } : {}),
    ...(t.beliefPendingProposal === true ? { pendingProposal: true } : {}),
    ...(t.beliefPendingProposal === true && (t.beliefPendingSkip43 ?? 0) > 0 ? { pendingSkip: t.beliefPendingSkip43 } : {}),
    ...((t.beliefLakeCal40 ?? 0) > 0 && t.beliefLakeCal40 !== 1 ? { lakeCal: t.beliefLakeCal40 } : {}),
    ...((t.beliefLakeIso41 ?? 0) > 0 ? { lakeIso: true } : {}),
    ...((t.beliefLakePick45 ?? 0) > 0 ? { lakePick: t.beliefLakePick45 } : {}),
    ...recalibOf(t),
    ...((t.loyalRationality50 ?? 0) > 0 ? { rationality50: { scale: 1, noVote: t.loyalRationality50 === 2 || t.loyalRationality50 === 4, ...((t.loyalRationality50 ?? 0) >= 3 ? { weights: 'all' as const } : {}) } } : {}),
    ...((t.lakePickSuspicion50 ?? 0) > 0 ? { lakeSusp50: t.lakePickSuspicion50 } : {}),
    ...((t.blueVoteTemper57 ?? 0) > 0 && (t.blueVoteTemper57 ?? 0) < 1 ? { blueVoteTemper: t.blueVoteTemper57 } : {}),
    ...((t.evidenceOnce ?? 0) > 0 ? { evidenceOnce: t.evidenceOnce } : {}),
    ...((t.ironReadBelief ?? 0) > 0 ? { ironReads: t.ironReadBelief } : {}),
    ...((t.missionRole56 ?? 0) > 0 ? { missionRole56: true } : {}),
    ...((t.missionScore68 ?? 0) > 0 ? { missionScore68: t.missionScore68 } : {}),
    ...((t.retroWhite91 ?? 0) > 0 ? { retroWhite91: t.retroWhite91 } : {}),
    ...((t.neiHeiRead95 ?? 0) > 0 ? { neiHeiRead95: t.neiHeiRead95, ...(t.neiHeiRounds95 === 3 ? { neiHeiRounds95: 3 } : {}) } : {}),
    ...((t.biteRead96 ?? 0) > 0 ? { biteRead96: t.biteRead96 } : {}),
    ...((t.neiHeiRepeat98 ?? 0) > 0 ? { neiHeiRepeat98: t.neiHeiRepeat98 } : {}),
    ...((t.winWhiten91 ?? 0) > 0 ? { winWhiten91: t.winWhiten91 } : {}),
    ...((t.recursiveRead92 ?? 0) > 0 ? { recursiveRead92: t.recursiveRead92 } : {}),
    ...((t.r1HideBelief92 ?? 0) > 0 ? { r1HideBelief92: t.r1HideBelief92 } : {}),
    ...(ml90Cfg(t) ? { ml90: ml90Cfg(t) } : {}),
    // 2026-12-10 `flowRead1210`（位元 = 資訊流各項的階段：1 挑隊、2 投票）／`percivalMerlinInfo`（自己的階段：只有挑隊；2026-12-11 審查 #1 拆開）。
    // `percivalWorldRead` 位元 1（`acts`）只改讀法、不加階段：投票也讀時，派西第 3 局改投贊成的隊 74% 有紅（#710）。
    ...((t.flowRead1210 ?? 0) > 0 || (t.percivalMerlinInfo ?? 0) > 0
      ? { flowRead: { termPhases: Math.max(0, Math.round(t.flowRead1210 ?? 0)), merlinPhases: (t.percivalMerlinInfo ?? 0) > 0 ? 1 : 0, ...(worldRead & 1 ? { acts: true } : {}) } } : {}),
    // 2026-12-24 派西的兩個拇指世界（#678）：`percivalWorldRead`（位元 1 拇指自己的動作、2 忠臣做不到的派隊、4 隊長視角不重複讀拇指）、`percivalLeaderReads`（其他人的派隊、外白讀幾成）。
    ...((worldRead & 2) !== 0 || (t.percivalLeaderReads ?? 0) > 0 ? { percivalWorld: { leader: Math.max(0, t.percivalLeaderReads ?? 0), impossible: (worldRead & 2) !== 0 } } : {}),
    // 2026-12-11 `loyalFlowView`（位元：1 挑隊、2 投票、4 派西也讀；8 = ownView 照舊每局都讀；16 = 2026-12-15 Edward Spot 3 的讀法；32 = 同一個動作只算最強的讀法（2026-12-16）；讀第 1–2 局，忠臣的第 3–5 局看 `loyalFlowLate`）。
    // 派西的區間判斷法（`percivalFlowLead` 位元 32）開著時加階段位元 64（`LOYAL_FLOW_RED_OPPOSE`：多讀 redOppose）。
    ...(Math.round(t.loyalFlowView ?? 0) & 3 ? { loyalFlow: { phases: (Math.round(t.loyalFlowView ?? 0) & 55) | ((Math.round(t.percivalFlowLead ?? 0) & 32) !== 0 ? LOYAL_FLOW_RED_OPPOSE : 0), maxRound: 2, ...(Math.round(t.loyalFlowLate ?? 0) & 7 ? { late: Math.round(t.loyalFlowLate ?? 0) & 7 } : {}), ...(leaderReadBits(t) ? { leader: leaderReadBits(t) } : {}) } } : {}),
  }, t.viewpoint53 ?? 0, t.viewpointPow53 ?? 0, t.merlinLoyalStyle === true ? merlinCoverMix77(t) : null, (worldRead & 4) !== 0 && (t.percivalMerlinInfo ?? 0) > 0);
}

/**
 * Round 42 follow-up `beliefPendingSkip43` (PR #46 section 9): the human PR yardstick fell most where an on-team voter read the pending
 * proposal in round 3 (red leaders putting the blue voter on the team read as blue-leaning). Bit 1: on the team, round 3, red under two
 * wins; bit 2: on the team, round 3, any score; bit 4: real loyal seats only (not Merlin's or a red seat's public-loyal view).
 */
function pendingSkipped(obs: PlayerObservation, skip: number): boolean {
  if (!(skip > 0) || (obs.currentRound ?? 1) !== 3 || !(obs.proposedTeam ?? []).includes(obs.myPlayerId)) return false;
  if ((skip & 4) !== 0 && (obs.myRole !== 'loyal' || obs.publicLoyalView === true)) return false;
  if ((skip & 2) !== 0) return true;
  const redWins = (obs.questResults ?? []).filter((r) => r === 'fail').length;
  return (skip & 1) !== 0 && redWins < 2;
}

/** Round 28 `beliefLeadTemper`: the same encoding as `beliefTemper` (1 = untempered) for team picks; 0 = off (the team pick reads as the votes do). */
function leadTemperOf(x: number): Pick<BayesOptions, 'leadVoteTemper' | 'leadProposalTemper'> {
  if (!(x > 0)) return {};
  const t = temperOf(x);
  return { leadVoteTemper: t.voteTemper ?? 1, leadProposalTemper: t.proposalTemper ?? 1 };
}

/**
 * The posterior's worlds (red-set bitmasks over the viewer's seats) and their weights, plus the
 * probability a RED holder declares "evil" about a target (the red-lake cell the posterior reads; a good holder is truthful).
 */
export function bayesWorlds(obs: PlayerObservation, opts: Readonly<BayesOptions> = {}): { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number; redLakeEvil: (targetRed: boolean) => number } {
  const post = posterior(obs, opts);
  const strong = opts.strongTables === true;
  const redLakeEvil = (targetRed: boolean): number => {
    const prev = mixArgs;
    useMix(Math.min(Math.max(opts.botTables ?? 0, 0), 1), opts.botTablesNext === true, opts.botMissionNext === true, strong, opts.strongParts ?? 15);
    try { return redLakeProb(targetRed); } finally { useMix(...prev); }
  };
  return { worlds: post.worlds, wts: post.wts, bitOf: post.bitOf, redLakeEvil };
}

/**
 * Round 35: every seat's role posterior under the role-mixture reader (`recursive` ≥ 4): P(Merlin), P(Percival), P(red), P(Oberon) — the
 * posterior's world weights times the role assignments inside each world. null when the options do not use the role mixture.
 */
export function bayesRoleShares(obs: PlayerObservation, opts: Readonly<BayesOptions>): Map<string, RoleShare> | null {
  const rec = opts.recursive ?? 0;
  if (rec < 4) return null;
  const post = posterior(obs, opts);
  const percival = obs.myRole === 'percival' && (obs.knownWizards ?? []).length === 2;
  const strict = opts.strictMerlin && percival ? obs.knownWizards ?? [] : [];
  return recursiveRoleShares(obs, opts.recursiveLevel0 ?? {}, rec, post.worlds, post.wts, (leader) => strict.includes(leader));
}

/** Posterior P(red) of every seat (the viewer included: 0 or 1). Uniform over L1* when nothing else is known. */
export function bayesRedShare(obs: PlayerObservation, opts: Readonly<BayesOptions> = {}): Map<string, number> {
  const post = posterior(obs, opts);
  const hit = shareCache.get(post);
  if (hit) return hit;
  const out = new Map<string, number>();
  const me = obs.myPlayerId;
  for (const id of obs.allPlayerIds) {
    if (post.worlds.length === 0) { out.set(id, id === me ? (obs.myTeam === 'evil' ? 1 : 0) : 0.5); continue; }
    const b = post.bitOf(id);
    let s = 0;
    post.worlds.forEach((w, i) => { if (w & b) s += post.wts[i]; });
    out.set(id, s);
  }
  shareCache.set(post, out);
  return out;
}

/**
 * Posterior P(no red on `team`) (optimization loop round 3, `goodCleanVote`): the summed weight of the worlds
 * with no red seat on the team. null when there is no world.
 */
export function bayesTeamClean(obs: PlayerObservation, team: readonly string[], opts: Readonly<BayesOptions> = {}): number | null {
  const post = posterior(obs, opts);
  if (post.worlds.length === 0) return null;
  const mask = post.maskOf(team);
  let s = 0;
  post.worlds.forEach((w, i) => { if ((w & mask) === 0) s += post.wts[i]; });
  return s;
}

/** Posterior P(the team holds fewer than `k` reds) — round 24 `goodR4TwoFail` (R4 at 7+ players needs two fail cards). */
export function bayesTeamRedsBelow(obs: PlayerObservation, team: readonly string[], k: number, opts: Readonly<BayesOptions> = {}): number | null {
  const post = posterior(obs, opts);
  if (post.worlds.length === 0) return null;
  const mask = post.maskOf(team);
  let s = 0;
  post.worlds.forEach((w, i) => {
    let x = w & mask;
    let c = 0;
    while (x) { x &= x - 1; c++; }
    if (c < k) s += post.wts[i];
  });
  return s;
}

/**
 * log Σ_{Merlin m, Mordred d} P(m) P(d) Π (Merlin model / generic blue model) over m's R3+ votes (and, strict, its
 * R3+ proposals) — the factor by which "one of the blues is Merlin" re-weighs world `w` (`merlinMixture`).
 *
 * 每一組（梅林候選 m, 莫德雷德 d）的那一項跟誰在看無關：同一份公開紀錄、同一組表，十個座位只算一次（`sharedMixture`）；
 * 每個座位自己的混合 = 照同樣的順序加總、跳過自己（自己不會是自己猜的梅林）。
 */
interface MixSeat { id: string; b: number; k: number }
interface MixTerms {
  ids: readonly string[];
  all: number;
  mode: number;
  /** 紀錄裡的 `k` = 那一次提議算幾份（`sourceWeights`）、`cw` = 每一票算幾份（`voteWeight`）；沒開 `evidenceOnce` = 1。 */
  bits: MixSeat[];
  late: { v: PlayerObservation['voteHistory'][number]; teamMask: number; voted: boolean; votes: Record<string, boolean>; k: number; cw: ReadonlyMap<string, number> }[];
  early: { v: PlayerObservation['voteHistory'][number]; teamMask: number; prior: PriorProposal[]; k: number }[];
  anyByLen: Map<number, number>;
  earlyMix: number;
  mixRound: number;
  /**
   * The vote terms (2026-12-02), filled as they are met: index (on ? 8 : 0) | (hasRed ? 4 : 0) | (approve ? 2 : 0) |
   * (seen red ? 1 : 0). Only R3+ votes are read and `voteProb` depends on the round only through R1–R2 vs R3+, so within one posterior
   * (one table choice) a term is fixed by those four flags.
   */
  voteTerms: Float64Array;
  /** 可以拿掉的動作（跨層只算一次）：每一筆 R3+（或嚴格讀的）紀錄的隊長和每一票（隊內、隊外）、切區的提議。`i`、`e` = 在 `late`、`early` 的第幾筆（−1 = 不在）。 */
  acts: { v: PlayerObservation['voteHistory'][number]; id: string; m: MixSeat; i: number; e: number }[];
  /** 算過的世界 → 第幾列；一列 = 每一組 (m, d) 的 log（`logs`）與 exp（`exps`），m 照藍的座位、d 照紅的座位（每個世界紅的人數 `reds` 都一樣）。 */
  rows: Map<number, number>;
  reds: number;
  logs: Float64Array;
  exps: Float64Array;
  /** 拿掉第 q 個動作時，那個候選每一列的 Σ_d exp（NaN = 還沒算）。 */
  without: Map<number, Float64Array>;
}

const mixByRecord = new WeakMap<PublicRecord, Map<string, MixTerms>>();
function sharedMixture(obs: PlayerObservation, view: ReturnType<typeof buildCertainty>, mode: number, zone: boolean, earlyStrict: boolean, earlyMix: number, mixRound: number, skipVotes: boolean, once: number): MixTerms {
  const rec = publicRecordOf(obs);
  let byKey = mixByRecord.get(rec);
  if (!byKey) { byKey = new Map(); mixByRecord.set(rec, byKey); }
  const key = `${mode}|${zone ? 1 : 0}${earlyStrict ? 1 : 0}${skipVotes ? 1 : 0}|${earlyMix}|${mixRound}|${mixArgs.join(',')}|${once}`;
  let t = byKey.get(key);
  if (!t) {
    const ids = obs.allPlayerIds;
    const bits = ids.map((id, k) => ({ id, b: view.bitOf(id), k }));
    const src = (once & 1) !== 0 ? sourceWeights(obs.voteHistory, obs) : null;
    const kOf = new Map(obs.voteHistory.map((v, i) => [v, src ? src[i] : 1] as const));
    const cwOf = (v: PlayerObservation['voteHistory'][number], id: string): number => (once > 0 ? voteWeight(obs.voteHistory, obs.voteHistory.indexOf(v), id, kOf.get(v)!, once) : 1);
    // With `merlinEarlyStrict` the R1–R2 proposals of the Merlin candidate read with the strict model as well.
    const late = obs.voteHistory.filter((v) => v.round >= 3 || (earlyStrict && mode >= 2 && v.attempt < 5))
      .map((v) => ({ v, teamMask: view.maskOf(v.team), voted: !skipVotes && v.round >= 3 && v.attempt < 5, votes: v.votes, k: kOf.get(v)!, cw: new Map(ids.map((id) => [id, cwOf(v, id)])) }));
    const early = zone ? obs.voteHistory.filter((v) => v.round <= 2 && v.attempt < 5).map((v) => ({ v, teamMask: view.maskOf(v.team), prior: priorOf(obs, v), k: kOf.get(v)! })) : [];
    const anyByLen = new Map<number, number>();
    for (const v of obs.voteHistory) anyByLen.set(v.team.length, choose(ids.length - 1, v.team.length - 1));
    const act = (v: PlayerObservation['voteHistory'][number], id: string): MixTerms['acts'][number] =>
      ({ v, id, m: bits.find((x) => x.id === id)!, i: late.findIndex((x) => x.v === v), e: early.findIndex((x) => x.v === v) });
    const acts = [
      ...late.flatMap(({ v, votes }) => [act(v, v.leader), ...Object.keys(votes).filter((id) => id !== v.leader).map((id) => act(v, id))]),
      ...early.filter((e) => !late.some((x) => x.v === e.v)).map(({ v }) => act(v, v.leader)),
    ].filter((x) => x.m !== undefined);
    t = { ids, all: view.maskOf(ids), mode, bits, late, early, anyByLen, earlyMix, mixRound, voteTerms: new Float64Array(16).fill(NaN), acts, rows: new Map(), reds: 0, logs: new Float64Array(0), exps: new Float64Array(0), without: new Map() };
    byKey.set(key, t);
  }
  return t;
}

/**
 * 候選 m 在 `late` 第 i 筆紀錄的項，寫在 `out[at…at+3]`：[票, 票, 提議, 提議]，各是「m 看得到隊上有紅」否／是（只看這一件事隨莫德雷德變，
 * 所以一筆算一次就好）。回傳有哪幾項：1 = 票、2 = 提議。
 */
function mixRecord(t: MixTerms, w: number, m: MixSeat, i: number, out: Float64Array, at: number): number {
  const { v, teamMask, voted, votes, k: src, cw } = t.late[i];
  const { mode, voteTerms: vt } = t;
  const hasRed = (w & teamMask) !== 0;
  const on = (teamMask & m.b) !== 0;
  const vote = votes[m.id];
  let f = 0;
  if (voted && vote !== undefined) {
    const k = (on ? 8 : 0) | (hasRed ? 4 : 0) | (vote ? 2 : 0);
    if (Number.isNaN(vt[k])) {
      const pg = voteProb('good', on, hasRed, v.round, true);
      for (let s = 0; s < 2; s++) {
        const seenRed = s === 1;
        let pm: number;
        if (mode >= 2) {
          pm = seenRed ? STRICT_EPS : voteProb('good', on, false, v.round, true);
        } else {
          pm = voteProb('merlin', on, seenRed, v.round, true);
        }
        pm = Math.min(Math.max(pm, STRICT_EPS), 1 - STRICT_EPS);
        vt[k | s] = Math.log(vote ? pm / pg : (1 - pm) / (1 - pg));
      }
    }
    const c = cw.get(m.id) ?? 1;
    out[at] = c * vt[k];
    out[at + 1] = c * vt[k | 1];
    f |= 1;
  }
  if (mode >= 2 && v.leader === m.id && on) {
    // Generic blue proposal vs the strict Merlin pick from the seen-clean pool (the blues + Mordred d).
    const { goods, n, generic } = mixPick(t, w, m, v, teamMask);
    if (n > 0) {
      const pool = goods + 1;
      // `merlinEarlyMix`: the doomed R1–R2 proposals mix the strict pick with the generic one.
      const mixed = t.earlyMix < 1 && v.round <= 2 && v.attempt < 5 && (t.mixRound === 0 || v.round === t.mixRound);
      for (let s = 0; s < 2; s++) {
        const seenRed = s === 1;
        const strict = seenRed ? STRICT_EPS / (t.anyByLen.get(v.team.length) ?? choose(t.ids.length - 1, v.team.length - 1)) : 1 / choose(pool, v.team.length - 1);
        out[at + 2 + s] = src * Math.log(mixed ? t.earlyMix * strict / generic + (1 - t.earlyMix) : strict / generic);
      }
      f |= 2;
    }
  }
  return f;
}
/** 藍的 m 派出這支隊：別人裡幾個好人、同樣紅數的隊有幾支、每一支的機率（一般的藍）。 */
function mixPick(t: MixTerms, w: number, m: MixSeat, v: PlayerObservation['voteHistory'][number], teamMask: number): { goods: number; n: number; generic: number } {
  const others = t.all & ~m.b;
  const reds = sizeOf(w & others);
  const goods = sizeOf(others) - reds;
  const k = sizeOf(w & teamMask & ~m.b);
  const n = choose(reds, k) * choose(goods, v.team.length - 1 - k);
  return { goods, n, generic: n > 0 ? proposalProb('good', v.round, k) / n : 0 };
}
/** Zone-cutting Merlin's R1–R2 non-forced proposal vs the generic blue proposal (`zoneMerlin`; 0 = not his, or impossible). */
function mixZone(t: MixTerms, w: number, m: MixSeat, d: MixSeat, e: number): number {
  const { v, teamMask, prior, k } = t.early[e];
  if (v.leader !== m.id || (teamMask & m.b) === 0) return 0;
  const { n, generic } = mixPick(t, w, m, v, teamMask);
  if (n <= 0) return 0;
  return k * (zoneLog(t.ids, m.id, v.team, new Set(t.bits.filter((r) => (w & r.b) !== 0 && r.id !== d.id).map((r) => r.id)), prior) - Math.log(generic));
}
/** 莫德雷德是 d 時，第 i 筆紀錄加進去的項（`mixRecord` 的結果）。 */
const seenRed = (t: MixTerms, w: number, i: number, d: MixSeat): number => ((w & t.late[i].teamMask & ~d.b) !== 0 ? 1 : 0);

let mixScratch = new Float64Array(0);
let mixFlags = new Uint8Array(0);
/** 世界 w 在第幾列（沒算過就算）。 */
function mixRow(t: MixTerms, w: number): number {
  let row = t.rows.get(w);
  if (row !== undefined) return row;
  if (t.rows.size === 0) {
    t.reds = t.bits.filter((x) => (w & x.b) !== 0).length;
    const size = choose(t.bits.length, t.reds) * (t.bits.length - t.reds) * t.reds;
    t.logs = new Float64Array(size);
    t.exps = new Float64Array(size);
  }
  row = t.rows.size;
  const nl = t.late.length;
  if (mixScratch.length < 4 * nl) { mixScratch = new Float64Array(4 * nl); mixFlags = new Uint8Array(nl); }
  const terms = mixScratch;
  const flags = mixFlags;
  let at = row * (t.bits.length - t.reds) * t.reds;
  for (const m of t.bits) {
    if ((w & m.b) !== 0) continue;
    for (let i = 0; i < nl; i++) flags[i] = mixRecord(t, w, m, i, terms, 4 * i);
    for (const d of t.bits) {
      if ((w & d.b) === 0) continue;
      let lr = 0;
      for (let e = 0; e < t.early.length; e++) lr += mixZone(t, w, m, d, e);
      for (let i = 0; i < nl; i++) {
        const f = flags[i];
        if (f === 0) continue;
        const s = seenRed(t, w, i, d);
        if ((f & 1) !== 0) lr += terms[4 * i + s];
        if ((f & 2) !== 0) lr += terms[4 * i + 2 + s];
      }
      t.logs[at] = lr;
      t.exps[at++] = Math.exp(lr);
    }
  }
  t.rows.set(w, row);
  return row;
}

const mixOne = new Float64Array(4);
/** 拿掉第 q 個動作（座位 m 的那一票或那一次提議）之後，m 當梅林候選的 Σ_d exp(…)；m 在世界 w 是藍的，他的 (m, d) 從 `at` 開始。 */
function mixWithoutAct(t: MixTerms, w: number, row: number, q: number, at: number): number {
  let sums = t.without.get(q);
  if (!sums) { sums = new Float64Array(choose(t.bits.length, t.reds)).fill(NaN); t.without.set(q, sums); }
  if (!Number.isNaN(sums[row])) return sums[row];
  const { m, i, e } = t.acts[q];
  const f = i >= 0 ? mixRecord(t, w, m, i, mixOne, 0) : 0;
  let sum = 0;
  for (const d of t.bits) {
    if ((w & d.b) === 0) continue;
    let dl = e >= 0 ? mixZone(t, w, m, d, e) : 0;
    if (f !== 0) {
      const s = seenRed(t, w, i, d);
      if ((f & 1) !== 0) dl += mixOne[s];
      if ((f & 2) !== 0) dl += mixOne[2 + s];
    }
    const y = dl === 0 ? t.exps[at] : Math.exp(t.logs[at] - dl);
    if (!Number.isNaN(y)) sum += y;
    at++;
  }
  sums[row] = sum;
  return sum;
}

const mixOnes = new Float64Array(16);
const mixOthers = new Float64Array(16);
const mixFrom = new Int32Array(16);
/**
 * `me` 看的混合（log）。跨層只算一次（`actCollect`）：`without[j]` = 拿掉第 `qs[j]` 個動作的混合。那個動作只在「它的座位是梅林候選」的
 * (m, d) 有項：拿掉之後 = 其他候選的總和（照舊）＋ Σ_d exp(lr − 那個動作的項)（第 1、2 局切區的提議也一樣扣）。
 */
function sharedMixtureLog(t: MixTerms, me: string, w: number, qs?: Int32Array, without?: Float64Array): number {
  const row = mixRow(t, w);
  const { bits, reds, exps } = t;
  const from = row * (bits.length - reds) * reds;
  let sum = 0;
  let blues = 0;
  let at = from;
  for (const m of bits) {
    if ((w & m.b) !== 0) continue;
    if (m.id === me) { at += reds; continue; }
    blues++;
    for (let d = 0; d < reds; d++) sum += exps[at++];
  }
  const nn = blues * reds;
  if (qs && without) {
    // 每個候選自己的 Σ_d（紅的、自己是 0）；其他候選的總和照座位順序加，同一個候選的動作都一樣，一個世界只加一次。
    at = from;
    for (const m of bits) {
      let one = 0;
      if ((w & m.b) === 0) {
        if (m.id !== me) for (let d = 0; d < reds; d++) one += exps[at + d];
        mixFrom[m.k] = at;
        at += reds;
      }
      mixOnes[m.k] = one;
    }
    for (const m of bits) {
      let other = 0;
      for (const x of bits) if (x !== m) other += mixOnes[x.k];
      mixOthers[m.k] = other;
    }
    for (let j = 0; j < qs.length; j++) {
      const { m } = t.acts[qs[j]];
      const rep = (w & m.b) === 0 ? mixWithoutAct(t, w, row, qs[j], mixFrom[m.k]) : 0;
      without[j] = nn === 0 ? 0 : Math.log((mixOthers[m.k] + rep) / nn);
    }
  }
  return nn === 0 ? 0 : Math.log(sum / nn);
}

/**
 * Round 33 `loyalR1Spread=3`: P(approve | camp, on the team, the team holds a red, round) from the vote cells the posterior `opts` reads
 * (strong tables when on) — the information-value pick of an R1 talk proposal asks how the table's votes would split in each world.
 */
export function bayesVoteCell(opts: Readonly<BayesOptions>, camp: 'good' | 'evil', on: boolean, hasRed: boolean, round: number): number {
  const prev = mixArgs;
  useMix(Math.min(Math.max(opts.botTables ?? 0, 0), 1), opts.botTablesNext === true, opts.botMissionNext === true, opts.strongTables === true, opts.strongParts ?? 15);
  try { return voteProb(camp, on, hasRed, round, true); } finally { useMix(...prev); }
}

/** P(fail cards | round, reds on the team) from the mission cells the posterior `opts` reads (for tests of the per-option mission cache). */
export function bayesMissionCell(opts: Readonly<BayesOptions>, round: number, reds: number, fails: number): number {
  const prev = mixArgs;
  useMix(Math.min(Math.max(opts.botTables ?? 0, 0), 1), opts.botTablesNext === true, opts.botMissionNext === true, opts.strongTables === true, opts.strongParts ?? 15);
  try { return missionProb(round, reds, fails); } finally { useMix(...prev); }
}

/** P(vote) of a generic blue voter (the human vote table), for callers outside the posterior (the assassin). */
export function genericGoodVoteProb(on: boolean, hasRed: boolean, round: number, approve: boolean): number {
  return voteProb('good', on, hasRed, round, approve);
}

/** The proposals on the table before `v` by other leaders (R1–R2, for 延伸／修正). */
function priorOf(obs: PlayerObservation, v: PlayerObservation['voteHistory'][number]): PriorProposal[] {
  const at = obs.voteHistory.indexOf(v);
  return obs.voteHistory.slice(0, Math.max(0, at)).filter((p) => p.round <= 2 && p.leader !== v.leader).map((p) => ({ leader: p.leader, team: p.team }));
}

/** Memoized `zoneTeamLogProb` (the same leader / team / seen set / prior recurs across worlds and Merlin candidates). */
const zoneMemo = new Map<string, number>();
function zoneLog(order: readonly string[], leader: string, team: readonly string[], seen: ReadonlySet<string>, prior: readonly PriorProposal[] = []): number {
  const priorKey = prior.map((p) => `${p.leader}:${[...p.team].sort().join('.')}`).join(';');
  const key = `${order.length}|${leader}|${[...team].sort().join(',')}|${[...seen].sort().join(',')}|${priorKey}`;
  let v = zoneMemo.get(key);
  if (v === undefined) {
    v = zoneTeamLogProb(order, leader, team, seen, prior);
    if (zoneMemo.size > 200000) zoneMemo.clear();
    zoneMemo.set(key, v);
  }
  return v;
}
