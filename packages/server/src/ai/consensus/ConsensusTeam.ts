/**
 * 共識層的決策（`consensusLayerRB`，預設 0 = 關；關著時回傳同一個動作物件、不抽亂數、不改狀態）。五格怎麼來在 `SpectrumMachine.ts`。
 *
 * 站長 12/05 的五格用法（轉述；鐵規則，不是可調參數——開關只控制整個共識層開或關，開著時規則不會被分數蓋過）：
 *   鐵紅：不可能選；偏紅：排除；中立：容錯用，能不選就不選；偏藍：在選擇範圍內；鐵藍：必選。
 *
 * 派隊（`consensusTeamRB`）：自己以外的座位照「格子」排：鐵藍 → 偏藍 → 中立 → 偏紅 → 鐵紅；同一格裡，超前未定的人與還沒確定的拇指排後面
 *   （派西 P1、P2、忠臣 L2；`ironRuler` 位元 2：超前未定的人只在兩隊一樣穩時才排後面，見 `SAME_CLEAN`）。照這個順序補滿 = 規則要的組成（每一格各幾個人）。引擎原本的隊組成一樣就不動；不一樣就換成組成一樣、
 *   和引擎原本的隊重疊最多的隊（再比自己看這隊乾淨的機率）。
 *   人數不夠（鐵藍＋偏藍＋中立不到隊伍人數 − 1）：照同一個順序從偏紅補（後驗最不像紅的先），偏紅也用完才放鐵紅——規則要的組成本身就是這樣。
 *   強制局（第 5 次提議，不能被否決）：一樣照規則派（藍方隊長的強制局更要照規則）。
 *   守門不變：鐵邏輯 `ironOk97`（梅林不放看得見的紅、派西第 1 局不放拇指）優先；組成一樣的隊裡優先挑引擎允許的（湖禁區、拇指計畫）；
 *   都不行就不動並記下來（`ruleBlocked`）。
 * 投票（`consensusVoteRB`）：隊上有鐵紅或偏紅 → 反對；有鐵藍沒被放、隊上卻有可以換掉的非鐵藍隊員（隊長除外）→ 反對。
 *   例外（見 `consensusActRB`）：尾家外白成立（站長 2026-12-10「尾家外白優先」）；自己派、自己也在上面的隊（`rules488` 位元 4，自派自黑）；
 *   第 1、2 局派西維爾在隊上、同座位忠臣的格子不反對（`rules488` 位元 8）；第 1、2 局好人在隊上時只有鐵紅算數（`leanVoteR12`，預設關，`earlyOnTeamViolates`）。
 *   其他情況照引擎原本的票（規則只會強迫反對，不會強迫贊成）。強制局沒有投票。第 4 次提議一樣照規則（否決之後是下一家的強制局）。
 * 湖（`consensusLakeRB`）：站長 12/05 裁定（轉述）：「鐵藍必選」只用在派票，湖中照好人資訊最大化。五格的必選、排除都不套；
 *   引擎原本的湖（`goodLakeInfoMax`，預設開）就是資訊最大化，照它。只有它挑到五格裡的鐵藍或鐵紅（湖了沒有資訊）時才換：
 *   合法目標裡不在鐵格、不違反 `observerLakeBreach` 的人，挑結果最不確定的（二元熵最大＝結果最能改變好人判斷）。派西用忠臣的格子（INV-PL2）。
 *   還湖（上一湖宣告自己紅）照引擎、不換。
 * 派隊另外守住硬不變量 INV-PR1、INV-K1（`hardOk`）。
 * 刺殺（`consensusKillRB`，紅方位元 8）：候選＝不是已知隊友的人，照（公開視角的）鐵藍 → 偏藍 → 中立 → 偏紅 → 鐵紅；
 *   同一格裡超前方向對／延伸的人先、超前未定其次。引擎原本的目標在最前面那一格就不動。
 *
 * 四個角色各自用哪個視角：
 *   位元 1 忠臣：自己的視角（就是公開視角）。位元 2 派西：自己的視角＋雙拇指。
 *   位元 4 梅林（梅林學忠臣）：公開視角的格子（忠臣在這個位置會看到的）；看得見的紅另外由 `ironOk97` 擋掉；
 *       組成一樣的隊裡挑自己看最乾淨的。規則和看得見的紅衝突（例如公開鐵藍其實是他看得見的紅）→ 不動。
 *   位元 8 紅方隊長（奧伯倫除外）：在帶得到需要的紅的隊裡，挑公開視角的格子組成最好的（混進共識）；刺客刺殺照上面的規則。
 *       紅方的投票、湖不受規則限制。
 */
import { describeAgentTuning, type AgentTuning } from '../AgentTuning';
import type { AgentAction, PlayerObservation } from '../types';
import { bayesOptionsOf, bayesWorlds } from '../belief/BayesBelief';
import { camp, failsRequired, isExactCopy93, key, knownReds, prevProposal93, publicView93, redAllowed93 } from '../Round93';
import { ironOk97 } from '../Round97';
import { buildCertainty } from '../belief/Certainty';
import { observerLakeBreach } from '../ObserverRules';
import { provenReds } from '../ProvenRed';
import { teamsWithMe97 } from '../info/core97';
import { hash01 } from '../Realism91';
import { tailFirstApplies } from '../TailFirstVote';
import { loyalTailWhiteFires, mpTailWhiteFires } from '../TailWhiteFires';
import { dirtyIn, type Post } from './ConsensusLayer';
import { avoids, RULER_EXPOSED, spectrumMachine, type MachineState, type SeatState } from './SpectrumMachine';
import { r4KeepGuard } from '../R4MatchPoint';
import { R4_MATCH_POINT_EPS } from '../GoodRound5';
import { keepOwnTeamApprove488 } from '../GoodLeadConsistent';
import { isGoodReuseExact } from '../GoodReuseExact';
import { roundStake } from '../TeamFloor';
import { merlinBaseDoomed } from '../MerlinLoyalBase';

type Allowed = (team: readonly string[]) => boolean;
type Kind = 'loyal' | 'percival' | 'merlin' | 'red';

/** 診斷計數（自我對打拆解、誤避率用；不影響決策）。`avoidLog`：換隊時被拿掉、超前未定或拇指未定的人，量測腳本在局末對真實陣營。 */
export const consensusStats = {
  seen: { loyal: 0, percival: 0, merlin: 0, red: 0 },
  swap: { loyal: 0, percival: 0, merlin: 0, red: 0 },
  ruleBlocked: 0,
  vote: { seen: 0, forcedReject: 0, tailWhiteKept: 0 },
  lake: { seen: 0, swap: 0 },
  kill: { seen: 0, swap: 0 },
  avoidLog: [] as { seat: string; a: number; kind: Kind }[],
};

export function consensusMode(t: Readonly<Partial<AgentTuning>>): number {
  return Math.max(0, Math.floor(t.consensusLayerRB ?? 0));
}

function kindOf(mode: number, obs: PlayerObservation): Kind | null {
  if (camp(obs) === 'evil') return (mode & 8) !== 0 && obs.myRole !== 'oberon' ? 'red' : null;
  if (obs.myRole === 'loyal') return (mode & 1) !== 0 ? 'loyal' : null;
  if (obs.myRole === 'percival') return (mode & 2) !== 0 ? 'percival' : null;
  if (obs.myRole === 'merlin') return (mode & 4) !== 0 ? 'merlin' : null;
  return null;
}

const optsKeys = new WeakMap<Readonly<AgentTuning>, string>();
/** 調參的識別字串：四百多個鍵走一遍，一份調參只做一次。 */
function optsKeyOf(tuning: Readonly<AgentTuning>): string {
  let k = optsKeys.get(tuning);
  if (k === undefined) { k = describeAgentTuning(tuning); optsKeys.set(tuning, k); }
  return k;
}

/** 這個角色做決策用的五格（忠臣、派西：自己的視角；梅林、紅方：公開視角）。 */
export function machineOf(tuning: Readonly<AgentTuning>, obs: PlayerObservation, kind: Kind): MachineState {
  const opts = bayesOptionsOf(tuning);
  const optsKey = optsKeyOf(tuning);
  // 位元 4 = `ironReadBelief` 位元 4：鐵紅的人做的事不能替別人撐藍（`supportsOf`）。
  const ruler = (tuning.ironRuler ?? 0) | ((tuning.ironReadBelief ?? 0) & RULER_EXPOSED);
  if (kind === 'loyal') return spectrumMachine(obs, opts, optsKey, [], ruler);
  if (kind === 'percival') return spectrumMachine(obs, opts, optsKey, obs.knownWizards ?? [], ruler);
  return spectrumMachine(publicView93(obs), opts, optsKey, [], ruler);
}

const TIER: Readonly<Record<SeatState['bin'], number>> = { ironBlue: 0, leanBlue: 1, neutral: 2, leanRed: 3, ironRed: 4 };
/** 要避開（超前未定、拇指未定），但結論層或一致的湖說他好時不避開（站長 12/05：任務、湖高於行為，轉述）。 */
const avoidFlag = (s: SeatState | undefined): number => (avoids(s) ? 1 : 0);
/** 「超前未定」只在兩隊一樣穩時排後面（`ironRuler` 位元 2，`softAvoids`）；還沒定的拇指照舊排後面。 */
const softAhead = (m: MachineState): boolean => (m.ruler & 2) !== 0;
/** 座位的類別：格子 × 2 ＋ 是否要避開（小 = 先放）。`soft` = 超前未定不進類別（`softAhead`）。 */
export const classOf = (s: SeatState | undefined, soft = false): number => (s ? TIER[s.bin] : 2) * 2 + (soft && s?.source === 'unverified' ? 0 : avoidFlag(s));

/** 隊上（自己以外）「超前未定、要避開」的有幾個人：兩隊一樣穩時少的先，給人看的理由也照這個數（`ironRuler` 位元 2；關著時已經在格子的先後裡排過，都是 0）。 */
export const unverifiedOn = (m: MachineState, team: readonly string[], me: string): number =>
  (softAhead(m) ? team.filter((id) => id !== me && m.seats.get(id)?.source === 'unverified' && avoids(m.seats.get(id))).length : 0);

const vecOf = (m: MachineState, team: readonly string[], me: string): number[] => team.filter((id) => id !== me).map((id) => classOf(m.seats.get(id), softAhead(m))).sort((a, b) => a - b);
const vecCmp = (a: readonly number[], b: readonly number[]): number => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; };

/** 規則要的組成：照類別補滿 size − 1 個（自己以外）。 */
export function ruleVector(m: MachineState, ids: readonly string[], me: string, size: number): number[] {
  return ids.filter((id) => id !== me).map((id) => classOf(m.seats.get(id), softAhead(m))).sort((a, b) => a - b).slice(0, size - 1);
}

/** 一隊的格子組成（自己以外，由好到壞；不分同一格裡「超前未定」的先後）。 */
const tiersOf = (m: MachineState, team: readonly string[], me: string): number[] => vecOf(m, team, me).map((c) => Math.floor(c / 2));

/**
 * 共識層後面再挑隊的步驟（忠臣精確挑隊 `exactPick53=3`，Round53.ts）用：換上的隊，格子的組成（鐵藍 → 偏藍 → 中立 → 偏紅 → 鐵紅各幾個人）不能比
 * `from` 差；`from` 沒有自己（或是壞掉的隊）時和規則要的組成比。五格規則（鐵藍必選、偏紅排除、中立能不選就不選）照守：兩隊由好到壞排好，
 * 每一個位置都不能比較差＝鐵藍不變少、鐵藍＋偏藍不變少、偏紅＋鐵紅不變多、鐵紅不變多（多一個偏藍不能拿來抵多一個偏紅）。同一格裡的先後
 * （超前未定的人排後面）不在這裡管：那是排序，不是格子。共識層對這個角色沒開、或不是它會看的局面 → null（不限制）。
 */
export function consensusTierGuard(tuning: Readonly<AgentTuning>, obs: PlayerObservation, from: readonly string[]): Allowed | null {
  const mode = consensusMode(tuning);
  if (mode === 0 || obs.publicLoyalView === true || obs.redLoyalView === true || obs.allPlayerIds.length !== 10) return null;
  const kind = kindOf(mode, obs);
  if (!kind || kind === 'red') return null;
  const me = obs.myPlayerId;
  const m = machineOf(tuning, obs, kind);
  const ownTeam = from.includes(me) && new Set(from).size === from.length && from.every((id) => obs.allPlayerIds.includes(id));
  const base = ownTeam ? tiersOf(m, from, me) : ruleVector(m, obs.allPlayerIds, me, from.length).map((c) => Math.floor(c / 2));
  return (team) => { const t = tiersOf(m, team, me); return t.length === base.length && t.every((v, i) => v <= base[i]); };
}

/** 兩隊「一樣穩」：自己看會全好的機率差不到這麼多（`ironRuler` 位元 2；和 `TeamFloor.ts` 同一個寬度）。 */
export const SAME_CLEAN = 0.01;

/** 這一局任務失敗，藍方就輸了（紅方已經兩勝），或領先沒了（現在剛好領先一局）。 */
function failureCosts(obs: PlayerObservation): boolean {
  const red = (obs.questResults ?? []).filter((r) => r === 'fail').length;
  const blue = (obs.questResults ?? []).length - red;
  return red >= 2 || blue - red === 1;
}

const logClean = (post: Post | null, team: readonly string[], need: number): number => (post ? Math.log(Math.max(1 - dirtyIn(post, team, need), 1e-6)) : 0);

function pickBy(obs: PlayerObservation, cands: readonly string[][], score: (t: readonly string[]) => number, tag: string): string[] | null {
  let best: string[] | null = null;
  let bs = -Infinity;
  let bh = 2;
  for (const t of cands) {
    const s = score(t);
    const h = hash01(`${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${key(t)}|${tag}`);
    if (best === null || s > bs + 1e-12 || (Math.abs(s - bs) <= 1e-12 && h < bh)) { best = t; bs = s; bh = h; }
  }
  return best;
}

/**
 * 硬不變量（換隊時不能弄壞）：INV-PR1（不放湖＋任務證明的紅）、INV-K1（不派嚴格被支配的隊：派了 a、沒派 a 湖說好的 b）、
 * 不派一定有紅的隊。
 * 引擎原本的守門 `allowed` 不一定含這兩條，這裡自己再擋一次。
 */
function hardOk(obs: PlayerObservation): Allowed {
  const proven = new Set(provenReds(obs));
  const view = buildCertainty(obs);
  // 另外不派「一定有紅」的隊（L1 下每個世界都至少一紅；鐵邏輯模組的 R-CERT）
  return (team) => !team.some((id) => proven.has(id)) && view.strictlyDominated(team) === null && (view.l1Empty || view.minReds(team, 'L1') === 0);
}

/**
 * 共識層的派隊：見檔頭。不適用、已經照規則時回傳原本的動作（同一個物件）。
 * `loyalTeam`：梅林照派的那一隊（坐在他位置的忠臣整條流程派的隊；忠臣那邊已經過了共識層與精確挑隊）。原本的隊就是它、格子的組成也照規則時留著，
 * 不再照同一格裡的先後換掉——忠臣那邊明顯比較乾淨才會放超前未定的人，梅林換掉就和忠臣派的不一樣（Edward 2026-12-17「跟忠臣派的一樣」）。
 */
export function consensusTeamRB(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed, loyalTeam: readonly string[] | null = null): AgentAction {
  const mode = consensusMode(tuning);
  if (mode === 0 || action.type !== 'team_select') return action;
  if (obs.publicLoyalView === true || obs.redLoyalView === true || obs.allPlayerIds.length !== 10) return action;
  const kind = kindOf(mode, obs);
  if (!kind) return action;
  const me = obs.myPlayerId;
  if (!action.teamIds.includes(me)) return action;
  const size = action.teamIds.length;
  const round = obs.currentRound ?? 1;
  // 派西第 1 局照引擎：站長的第 1 局拇指規則（不派拇指；拇指派了另一根拇指時，被派的那根要上派西的隊）是正向的要求，
  // 五格在第 1 局幾乎全是中立，換隊只會把未定的拇指排掉、弄壞例外
  if (kind === 'percival' && round === 1) return action;
  const need = failsRequired(obs, round);
  const k0 = key(action.teamIds);
  const all = teamsWithMe97(obs, size);
  consensusStats.seen[kind]++;
  const m = machineOf(tuning, obs, kind);
  const overlap = (t: readonly string[]): number => t.filter((id) => action.teamIds.includes(id)).length;
  const prev = prevProposal93(obs);
  const notCopy = (t: readonly string[]): number => (prev && !isExactCopy93(action.teamIds, me, prev) && isExactCopy93(t, me, prev) ? 0 : 1);

  let chosen: string[] | null = null;
  if (kind === 'red') {
    if (knownReds(obs, action.teamIds) < need) return action;
    const carry = all.filter((t) => knownReds(obs, t) >= need && redAllowed93(obs, t));
    if (carry.length === 0) return action;
    const bestVec = carry.map((t) => vecOf(m, t, me)).sort(vecCmp)[0];
    if (vecCmp(vecOf(m, action.teamIds, me), bestVec) <= 0) return action;
    const opt = carry.filter((t) => vecCmp(vecOf(m, t, me), bestVec) === 0);
    chosen = pickBy(obs, opt, (t) => overlap(t) + 0.5 * notCopy(t), 'clr');
  } else {
    const rv = ruleVector(m, obs.allPlayerIds, me, size);
    const fits = vecCmp(vecOf(m, action.teamIds, me), rv) === 0;
    // 超前未定的人（`ironRuler` 位元 2）：照規則的隊裡一個都沒有就不用再比。
    const ahead = (t: readonly string[]): number => unverifiedOn(m, t, me);
    // 梅林不照這個先後換：一樣穩的時候換了什麼都沒多，只會和坐在他位置的忠臣派的不一樣（Edward 2026-12-17「跟忠臣派的一樣」）。
    if (fits && (kind === 'merlin' || ahead(action.teamIds) === 0)) return action;
    if (kind === 'merlin' && loyalTeam && key(loyalTeam) === k0 && vecCmp(tiersOf(m, action.teamIds, me), rv.map((c) => Math.floor(c / 2))) === 0) return action;
    // 第 3 局起，忠臣照派上一局成功的隊（含「成功的隊＋自己」；站長 11/03），每一格的人數也照規則：同一格裡「超前未定的人排後面」只是先後，不拿來拆它（`teamFloor` 位元 8）。
    if (kind === 'loyal' && round >= 3 && ((tuning.teamFloor ?? 0) & 8) !== 0 && isGoodReuseExact(tuning, obs, action.teamIds)
      && vecCmp(tiersOf(m, action.teamIds, me), rv.map((c) => Math.floor(c / 2))) === 0) return action;
    const iron = ironOk97(tuning, obs);
    const hard = hardOk(obs);
    // 紅方兩勝的第 4 局、紅藍紅：不把前面「最多一個不確定」「不整隊照派第 2 局」的隊換回去（R4MatchPoint.ts）
    const r4 = r4KeepGuard(tuning, obs, action.teamIds, bayesOptionsOf(tuning), R4_MATCH_POINT_EPS);
    const opt = all.filter((t) => vecCmp(vecOf(m, t, me), rv) === 0 && iron(t) && hard(t) && (!r4 || r4(t)));
    if (opt.length === 0) { if (!fits) consensusStats.ruleBlocked++; return action; }
    const pref = opt.filter((t) => allowed(t));
    let pool = pref.length > 0 ? pref : opt;
    const sure = (t: readonly string[]): number => (m.post ? 1 - dirtyIn(m.post, t, need) : 0);
    // 派錯沒有下一次的局（`ironRuler` 位元 8）：原本的隊沒有紅格子的人、鐵藍也帶滿了，剩下只差偏藍和中立時，不換成明顯比較不乾淨的隊。
    // 偏藍是「有來源說他好」，中立可能只是還沒有人說；最後一局要的是最穩的隊（wiki-207）。
    if (!fits && ((tuning.ironRuler ?? 0) & 8) !== 0 && roundStake(obs).key) {
      const mine = tiersOf(m, action.teamIds, me);
      if (mine.every((c) => c <= TIER.neutral) && mine.filter((c) => c === 0).length === rv.filter((c) => c < 2).length) {
        pool = pool.filter((t) => sure(t) >= sure(action.teamIds) - SAME_CLEAN);
        if (pool.length === 0) return action;
      }
    }
    // 梅林：組成一樣的隊裡挑自己看最乾淨的；其他：和引擎原本的隊重疊最多的
    if (kind === 'merlin') {
      const ow = bayesWorlds(obs, bayesOptionsOf(tuning));
      const own: Post | null = ow.worlds.length > 0 ? { worlds: ow.worlds, wts: ow.wts, bitOf: ow.bitOf } : null;
      const seen = new Set(obs.knownEvils ?? []);
      const clean = (t: readonly string[]): number => (t.some((id) => seen.has(id)) || !own ? 0 : 1 - dirtyIn(own, t, need));
      // 五格是公開的讀法，梅林知道的比較多（`ironRuler` 位元 2）：失敗就輸掉或丟掉領先的局，不換成他自己看明顯比較不會過的隊；原本的隊確定會過時，
      // 換上的也要確定會過。注定被否決的提議不出任務，照舊。
      if (!fits && own && ((tuning.ironRuler ?? 0) & 2) !== 0 && failureCosts(obs) && !merlinBaseDoomed(obs)) {
        const pass = (t: readonly string[]): number => 1 - dirtyIn(own, t, need);
        const mine = pass(action.teamIds);
        const floor = mine >= 1 - 1e-9 ? 1 - 1e-9 : mine - SAME_CLEAN;
        pool = pool.filter((t) => pass(t) >= floor);
        if (pool.length === 0) return action;
      }
      chosen = fits ? action.teamIds : pickBy(obs, pool, (t) => 10 * clean(t) + overlap(t) * 0.01 + notCopy(t) * 0.001, 'clm');
    } else {
      chosen = fits ? action.teamIds : pickBy(obs, pool, (t) => overlap(t) + 0.5 * notCopy(t) + 0.01 * logClean(m.post, t, need), 'cl');
    }
    // 一樣穩的隊裡，超前未定的人少的先（位元 2 關著時已經在格子的先後裡排過，`ahead` 都是 0）；梅林不照。
    if (chosen && kind !== 'merlin' && ahead(chosen) > 0) {
      const from = chosen;
      const same = pool.filter((t) => ahead(t) < ahead(from) && sure(t) >= sure(from) - SAME_CLEAN);
      chosen = pickBy(obs, same, (t) => -10 * ahead(t) + overlap(t) + 0.5 * notCopy(t), 'cls') ?? from;
    }
  }
  if (!chosen || key(chosen) === k0) return action;
  consensusStats.swap[kind]++;
  if (kind !== 'red') {
    for (const id of action.teamIds) {
      if (chosen.includes(id) || id === me) continue;
      const s = m.seats.get(id);
      if (s && avoidFlag(s) && consensusStats.avoidLog.length < 100000) consensusStats.avoidLog.push({ seat: id, a: 1 - Math.exp(-s.bits / 6), kind });
    }
  }
  return { type: 'team_select', teamIds: chosen };
}

/**
 * `consensusTeamRB` 剛把 `before` 換成 `after`：在軌跡裡叫什麼。原本的隊每一格的人數本來就照規則時，換的理由是「一樣穩，少帶還沒驗證的人」（`ironRuler` 位元 2），
 * 不是格子不對；換完一個都沒帶、還是只是比較少，照換上的隊說。
 */
export function consensusSwapLabel(tuning: Readonly<AgentTuning>, obs: PlayerObservation, before: AgentAction, after: AgentAction): string {
  const kind = kindOf(consensusMode(tuning), obs);
  const m = kind && kind !== 'red' ? machineOf(tuning, obs, kind) : null;
  const tie = m !== null && before.type === 'team_select' && after.type === 'team_select'
    && vecCmp(vecOf(m, before.teamIds, obs.myPlayerId), ruleVector(m, obs.allPlayerIds, obs.myPlayerId, before.teamIds.length)) === 0;
  if (!tie) return 'consensus layer (consensusLayerRB)';
  return `consensus layer: equally safe, ${unverifiedOn(m, after.teamIds, obs.myPlayerId) === 0 ? 'none' : 'fewer'} unverified (ironRuler)`;
}

/**
 * 第 1、2 局好人在隊上的票（`leanVoteR12`，預設關；站長 12/08「第 1、2 局不能有異常票」）：在隊上投反對是異常票，只有自己這個視角推得一定是紅的人（鐵紅）在隊上才投，
 * 偏紅、「鐵藍沒帶滿」都不是理由。不在隊上本來就是投反對，第 3 局起照 `teamViolates`。
 */
export function earlyOnTeamViolates(m: MachineState, team: readonly string[], me: string): boolean {
  return team.some((id) => id !== me && m.seats.get(id)?.bin === 'ironRed');
}

/** 這一張票是不是照 `earlyOnTeamViolates`（`leanVoteR12` 開著、第 1、2 局、自己在隊上）；白話理由（explain.ts）問的是同一句。 */
export function earlyOnTeamVote(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  return (tuning.leanVoteR12 ?? 0) > 0 && (obs.currentRound ?? 1) <= 2 && (obs.proposedTeam ?? []).includes(obs.myPlayerId);
}

/** 這一隊照五格規則有沒有問題（有鐵紅／偏紅；或有鐵藍沒放、隊上卻有可以換掉的人）。 */
export function teamViolates(m: MachineState, team: readonly string[], leader: string, me: string): boolean {
  for (const id of team) {
    if (id === me) continue;
    const b = m.seats.get(id)?.bin;
    if (b === 'ironRed' || b === 'leanRed') return true;
  }
  const missing = [...m.seats.values()].some((s) => s.bin === 'ironBlue' && !team.includes(s.id));
  if (!missing) return false;
  return team.some((id) => id !== leader && id !== me && m.seats.get(id)?.bin !== 'ironBlue');
}

/**
 * 五格規則不准隊長派的隊（有偏紅、鐵紅的人，或鐵藍還沒帶滿就帶別人）：給挑完就送出、不經過 `consensusTeamRB` 的步驟用（第 1 局的隊拆開派，Round85.ts）。
 * 用投票時的局面看，和隊長自己那一票是同一個答案。這個角色沒開共識層 → false。
 */
export function consensusExcludesRB(tuning: Readonly<AgentTuning>, obs: PlayerObservation, team: readonly string[]): boolean {
  const mode = consensusMode(tuning);
  if (mode === 0 || obs.allPlayerIds.length !== 10 || obs.publicLoyalView === true || obs.redLoyalView === true) return false;
  const kind = kindOf(mode, obs);
  if (!kind || kind === 'red') return false;
  return teamViolates(machineOf(tuning, { ...obs, gamePhase: 'team_vote', proposedTeam: [...team] }, kind), team, obs.myPlayerId, obs.myPlayerId);
}

/** 共識層的投票、刺殺（派隊在 `consensusTeamRB`）。 */
export function consensusActRB(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction): AgentAction {
  const mode = consensusMode(tuning);
  if (mode === 0 || obs.allPlayerIds.length !== 10) return action;
  if (obs.publicLoyalView === true || obs.redLoyalView === true) return action;
  const kind = kindOf(mode, obs);
  if (!kind) return action;
  if (action.type === 'team_vote' && kind !== 'red') {
    const team = obs.proposedTeam ?? [];
    if (team.length === 0 || !action.vote) return action;
    // 第 3 局起的票先看尾家（`tailFirstVote`，#678；站長 12/10「尾家外白優先」的延伸）：五格規則只看隊上有誰，不看否決之後換誰派、第 4 局要兩個紅，不再把贊成改掉。
    if (tailFirstApplies(tuning, obs)) return action;
    const last = obs.voteHistory[obs.voteHistory.length - 1];
    const attempt = (obs.failCount ?? 0) + 1;
    if (attempt >= 5) return action;
    consensusStats.vote.seen++;
    const m = machineOf(tuning, obs, kind);
    const leader = obs.currentLeader ?? last?.leader ?? '';
    const me = obs.myPlayerId;
    const early = earlyOnTeamVote(tuning, obs);
    const against = (seen: MachineState): boolean => (early ? earlyOnTeamViolates(seen, team, me) : teamViolates(seen, team, leader, me));
    if (against(m)) {
      // 尾家外白優先（站長 2026-12-10 裁定：問「尾家外白成立時，共識層還要不要強制反對」，答「尾家外白優先」）：第 1–4 次提議，
      // 忠臣的 `loyalTailWhite`（梅林／派西的 `mpTailWhite`，用同一座位只看公開紀錄的忠臣判斷）在引擎裡真的會投出贊成時，照引擎的贊成、不強制反對。
      // 「真的會投出」= 規則成立且沒被引擎的投票閘門擋下（`goodVoteGate`、第 1–2 局 `teamGateBreach`、梅林 `merlinVoteFatal`；和引擎共用
      // `TailWhiteFires.ts`）。被閘門擋下時照舊強制反對。依角色分流：忠臣看 `loyalTailWhite`，梅林／派西看 `mpTailWhite`。
      // 兩套「只看公開紀錄的忠臣」說法原本互相打架：尾家外白說忠臣會贊成，共識層的公開格子說要反對（遊戲 B 梅林 7 家對 01579 的內黑）。
      const tailWhite = kind === 'loyal' ? loyalTailWhiteFires(tuning, obs) : mpTailWhiteFires(tuning, obs);
      if (tailWhite) { consensusStats.vote.tailWhiteKept++; return action; }
      // `rules488` 位元 4（Issue #488 C）：自己派、自己也在上面的隊不改成反對（自派自黑）。
      if (keepOwnTeamApprove488(tuning, obs)) return action;
      // 位元 8：第 1、2 局派西維爾的內黑，要坐在同一個位置、不看拇指的忠臣的格子也反對才投（站長 2026-11-04 D3 第二階段
      // 「忠臣做得到 梅林跟派西維爾才能做」；wiki-148 4.5：派西內黑會被讀成有能力，也間接告訴紅方另一根拇指是梅林）。
      if (((tuning.rules488 ?? 0) & 8) !== 0 && kind === 'percival' && team.includes(me) && (obs.currentRound ?? 1) <= 2
        && !against(machineOf(tuning, { ...obs, myRole: 'loyal', knownWizards: undefined }, 'loyal'))) return action;
      consensusStats.vote.forcedReject++;
      return { type: 'team_vote', vote: false };
    }
    return action;
  }
  if (action.type === 'assassinate' && kind === 'red') {
    consensusStats.kill.seen++;
    const m = machineOf(tuning, obs, 'red');
    // 刺殺階段紅方開牌相認：`allEvilIds` 含奧伯倫（平常 `knownEvils` 看不到他，引擎不准刺隊友）。
    const mates = new Set([obs.myPlayerId, ...(obs.knownEvils ?? []), ...(obs.allEvilIds ?? [])]);
    const subRank = (s: SeatState | undefined): number => (s?.source === 'right' || s?.source === 'extend' ? 0 : s?.source === 'unverified' ? 1 : 2);
    const rank = (id: string): number => { const s = m.seats.get(id); return (s ? TIER[s.bin] : 2) * 3 + subRank(s); };
    const cands = obs.allPlayerIds.filter((id) => !mates.has(id));
    if (cands.length === 0) return action;
    const best = Math.min(...cands.map(rank));
    if (rank(action.targetId) === best) return action;
    const group = cands.filter((id) => rank(id) === best);
    const pick = group.map((id) => [id, hash01(`${obs.myPlayerId}|kill|${id}`)] as const).sort((a, b) => a[1] - b[1])[0][0];
    consensusStats.kill.swap++;
    return { type: 'assassinate', targetId: pick };
  }
  return action;
}

/** 藍方持湖者的五格（湖用的）；共識層不管這一湖時 = null。 */
function lakeMachine(tuning: Readonly<AgentTuning>, obs: PlayerObservation): MachineState | null {
  const mode = consensusMode(tuning);
  if (mode === 0 || obs.allPlayerIds.length !== 10) return null;
  if (obs.publicLoyalView === true || obs.redLoyalView === true) return null;
  const kind = kindOf(mode, obs);
  if (!kind || kind === 'red') return null;
  // 還沒有任何提議（真實的局不會發生）：沒有公開格子可讀，照引擎
  if (obs.voteHistory.length === 0) return null;
  // 派西的湖用忠臣的格子（INV-PL2：派西湖的人＝帶著「兩根拇指剛好一紅」的忠臣會湖的人）
  // （同一份觀察、角色換成忠臣，拇指照留——和不變量檢查用的觀察一樣；位元 1、2 都開時兩邊才會一致）
  return kind === 'percival' ? machineOf(tuning, { ...obs, myRole: 'loyal' }, 'loyal') : machineOf(tuning, obs, kind);
}
const ironBin = (m: MachineState, id: string): boolean => { const b = m.seats.get(id)?.bin; return b === 'ironBlue' || b === 'ironRed'; };

/** `ids` 拿掉五格裡的鐵藍、鐵紅（湖了沒有資訊，站長 12/05）；拿完沒人時照原本的名單。 */
export function lakeOffIron(tuning: Readonly<AgentTuning>, obs: PlayerObservation, ids: readonly string[]): string[] {
  const m = lakeMachine(tuning, obs);
  const kept = m ? ids.filter((id) => !ironBin(m, id)) : [];
  return kept.length > 0 ? kept : [...ids];
}

/** 共識層的湖（藍方持湖者）：見檔頭。 */
export function consensusLakeRB(tuning: Readonly<AgentTuning>, obs: PlayerObservation, target: string, valid: readonly string[]): string {
  const m = valid.length > 0 ? lakeMachine(tuning, obs) : null;
  if (!m) return target;
  consensusStats.lake.seen++;
  // 資訊最大化：鐵藍、鐵紅湖了沒有資訊。引擎的目標不在鐵格就照引擎（它本身就是資訊最大化）
  const iron = (id: string): boolean => ironBin(m, id);
  if (!iron(target)) return target;
  // 還湖（上一湖宣告自己紅 → 把湖交給確定是好人的人；站長「還湖照舊 100% 硬」）：照引擎，不換（和 IronRead 的 L-BLUE 例外同一條）
  const lakes = obs.lakeHistory ?? [];
  const prevLake = lakes[lakes.length - 1];
  if (prevLake && prevLake.declaredClaim === 'evil' && prevLake.targetId === obs.myPlayerId) return target;
  const ok = valid.filter((id) => !iron(id) && observerLakeBreach(obs, obs.myPlayerId, id) === null);
  if (ok.length === 0) return target;
  const info = (id: string): number => { const p = Math.min(Math.max(m.seats.get(id)?.pRed ?? 0.5, 1e-9), 1 - 1e-9); return -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p)); };
  const best = Math.max(...ok.map(info));
  const group = ok.filter((id) => info(id) >= best - 1e-9);
  consensusStats.lake.swap++;
  return group.map((id) => [id, hash01(`${obs.myPlayerId}|lake|${id}`)] as const).sort((a, b) => a[1] - b[1])[0][0];
}
