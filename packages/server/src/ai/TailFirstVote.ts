/**
 * 投票先看尾家（`tailFirstVote`；#678）：第 3 局起（在隊上預設第 4 局起）、非強制的提議，忠臣和派西（梅林照坐在他位置、只看公開紀錄的忠臣投）比較兩件事——
 *   放行＝這隊現在出任務不會失敗；
 *   等下去＝否決之後，後面的隊長一路到尾家強制局派的隊不會失敗（前面的提議不一定過得了，所以大半看尾家）。
 * 不是拿「這隊乾不乾淨」去跟一個固定門檻比。
 *
 * 百科（〈尾家與強制局〉wiki-206「決策順序」）：1. 尾家是誰、可不可信；2. 眼前的組合比尾家可能會派的組合好還是差；3. 洗掉之後的代價。四種情況：
 *   - 尾家可信、這隊可疑 → 保尾：外黑照投，隊內內黑，把任務留給尾家。紅方兩勝時，就算照現在的紀錄他派的隊也不見得好，這隊明顯可疑就內黑：
 *     放行輸了當場結束，否決之後他看得到這些黑球、還能換人（wiki-90「兩紅、尾派是鐵好 ⇒ 內黑防守」、wiki-207 決勝局）；
 *   - 尾家可疑、這隊夠好 → 洗尾：開外白讓組合先過。否決就只剩可疑的尾家時，「夠好」也是比出來的：接近自己叫得出來最乾淨的隊、比尾家的隊可靠很多
 *     就洗（〈線上實戰賽 S1〉決賽 3-4：場外的忠臣沒開這顆外白是關鍵失誤）；
 *   - 都可信 → 正常票；都可疑 → 正常外黑（紅方兩勝、後面都可疑時，眼前最乾淨的隊就是最後的機會）。
 * 「正常票是預設，洗尾、保尾都是少數」：在隊上預設贊成，反對要靠上面的比較掙來；不在隊上預設反對。
 *
 * 其他原則：
 *   - 第 4 局（7 人以上）要兩張失敗：問的是「有沒有兩個紅同車」，不是「有沒有紅」；看不出會失敗的隊就放行（〈聽牌與決勝局〉wiki-207）。
 *   - 先算票（〈內黑〉wiki-148「內黑改變不了結果就只剩傳遞訊息，同時也只剩代價」）：這隊還差兩顆以上的場外白球、過不了時，要差得更明顯才內黑。
 *     第 4、5 局每一種人數的隊都只差一顆以內，光算票說不出「改變不了」，所以這條只有位元 4 開著（10 人局第 3 局）才會用到。確定的紅在場外也不能當成一定來的白：
 *     真人牌譜裡場外有一個確定的紅時，不算自己也過得了的只有 22%，沒有時 26%。
 *   - 騎士風格（`goodBayes*` 四個開關）：調「要差多少才投異常票」（`tailFirstStyle`）。等下去沒有比較好就不內黑、確定會失敗就不放行、保尾、
 *     照忠臣投這幾條不受風格影響；沒有調的（預設）一票都不變。
 *   - 下一個就是自己當尾家、或紅方兩勝時後面還輪得到自己 → 不開外白，留給自己派（wiki-206「自己有派票回合時開外白＝很像在逃避給組合」）；
 *     其他時候照比較（wiki-38：第 1～3 次提議裡，本局還有沒有派票回合外白比例相近，差別集中在尾家）。
 *   - 派西：尾家是還分不出來的拇指 → 不急著洗（wiki-206）；紅方兩勝時沒有下一局可以再看，照比較投。
 *
 * 三個角色同一個函式，能力只加在上面：紅方還沒兩勝時，派西、梅林的異常票要坐在同一個位置、只看公開紀錄的忠臣也會投才投（站長 11/04「忠臣做得到
 * 梅林跟派西維爾才能做」）；紅方兩勝時任務比隱藏重要，照自己看到的投。派西用自己的後驗（含拇指）；梅林的票在 ForwardAgent 的 `merlinNormalVote`：
 * 紅方還沒兩勝時，他在隊上不會單獨內黑：忠臣贊成他就贊成（第 4 局隊上有兩個他看得到的紅也一樣，輸了還有第 5 局）；忠臣要內黑、他自己看得出湊不到兩個紅時，
 * 照正常票贊成（`tailFirstMerlinKeeps`）。不在隊上只多一條：有他看得到的紅的隊不開外白。
 * 第 3 局在隊上（位元 4）預設關：自我對打裡好人的內黑少了，尾家強制局就讀不出誰是藍，三藍明顯變少（量測在 #686）。只有【邏輯】後面的隊長確定都是紅、等下去就是輸的時候照樣管。
 * 1:2 第 4 局在隊上（位元 8）也預設關：自我對打裡好人第 1 次提議就放行比較多，藍方勝明顯變少（量測在 #686）；同一條【邏輯】照樣管。
 * 只用這個座位看得到的資訊。比較用的是同一份後驗的兩個值，後驗整體偏悲觀時兩邊一起偏。
 */
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { bayesOptionsOf, bayesRedShare, bayesWorlds } from './belief/BayesBelief';
import { BAYES_VOTE_DEFAULTS } from './BlueRound33';
import { failsNeeded, fullReuseOfLastSuccess } from './BlueRound38';
import { goodVouchTeamConstraint } from './GoodLakeFollowUp';
import { leaderAhead } from './GoodVoteAlt';
import { certaintyFor } from './LogicGates';
import { merlinNormalVoteNow } from './MerlinLoyalStyle';
import { percivalStance, type PercivalStance } from './PercivalStance';
import { saveTimeWithheld91 } from './Realism91';
import { loyalVoteViewOf } from './RedR1Teammate';
import { forecastTeam84 } from './Round84';
import { evilCountFor, popcount } from './worlds';

/** 差多少才投異常票、這隊本身要多好（整的大原則，不是照某一版後驗調的）。 */
export const TAIL_FIRST = {
  /** 放行和等下去要差這麼多才投異常票：差不多的時候照正常票，不多給線索。 */
  edge: 0.15,
  /** 內黑改變不了結果時只剩傳遞訊息，要差得更多（wiki-148）。 */
  edgeIdle: 0.2,
  /** 在隊上、紅方兩勝時輸這一局就結束：差一點就算。 */
  edgeKey: 0.05,
  /** 看不出這隊會失敗。 */
  clear: 0.9,
  /** 外白放行的隊自己要夠好＝多半不會失敗（只是不信任尾家還不夠，wiki-207）。 */
  good: 0.5,
  /** 最後機會、只剩可疑的尾家：這隊要接近我叫得出來最乾淨的隊。 */
  near: 0.75,
  /** 可靠很多＝至少兩倍（後驗整體偏悲觀時兩邊一起縮小，差距也縮小，倍數不變）：洗尾時這隊比尾家的隊；保尾時我叫得出來最乾淨的隊比這隊。 */
  times: 2,
  /** 尾家可信＝紅的機會不到場上平均的一半；可疑＝不低於平均。 */
  trust: 0.5,
  /** 要兩張失敗的局：尾家以外的紅方隊長，派出來的隊有一半湊不到兩個紅（真人牌譜 1:2 約五成、2:1 約七成；尾家強制局一定放得進去）。 */
  lonePair: 0.5,
} as const;

/** 位元 1 = 在隊上（內黑／內白），第 4 局起；2 = 不在隊上（外白／外黑），第 3 局起；4 = 在隊上連第 3 局也管；8 = 在隊上連 1:2 第 4 局也管（4、8 預設關）。 */
export function tailFirstMode(tuning: Readonly<Partial<AgentTuning>>): number {
  return tuning.tailFirstVote ?? 0;
}

function redHasTwo(obs: PlayerObservation): boolean {
  return (obs.questResults ?? []).filter((r) => r === 'fail').length >= 2;
}

/** 【邏輯】紅方兩勝、後面的隊長確定都是紅：等下去就是輸。 */
function waitingLoses(obs: PlayerObservation): boolean {
  if (!redHasTwo(obs)) return false;
  const cert = certaintyFor(obs);
  for (let o = 1; o <= 4 - (obs.failCount ?? 0); o++) {
    const id = leaderAhead(obs, o);
    if (id === null || id === obs.myPlayerId || !cert.isCertRed(id)) return false;
  }
  return true;
}

/** 這一票歸這個比較管嗎（第 3 局起、非強制、好人、自己不是隊長；紅方照忠臣投票的視角不管）。五格規則、區間投票看這個決定要不要讓開。 */
export function tailFirstApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (obs.gamePhase !== 'team_vote' || obs.myTeam !== 'good' || obs.redLoyalView === true) return false;
  if ((obs.currentRound ?? 1) < 3 || (obs.failCount ?? 0) >= 4 || obs.currentLeader === obs.myPlayerId) return false;
  const team = obs.proposedTeam ?? [];
  const mode = tailFirstMode(tuning);
  if (team.length === 0) return false;
  // 有的騎士讓梅林照自己看到的投（`merlinNormalVote` < 1）：沒有輪到「照忠臣投」的那幾票整張照舊規則，不能舊的停用、新的又沒投。
  if (obs.myRole === 'merlin' && mode !== 0 && !merlinNormalVoteNow(tuning as Readonly<AgentTuning>, obs) && !saveTimeWithheld91(tuning, obs)) return false;
  if (!team.includes(obs.myPlayerId)) return (mode & 2) !== 0;
  // 量到明顯變差的兩格各有自己的位元；關著時只剩【邏輯】等下去就是輸的時候管。
  const cell = obs.currentRound === 3 ? 4 : obs.currentRound === 4 && redHasTwo(obs) ? 8 : 0;
  if (cell !== 0 && (mode & cell) === 0) return (mode & 1) !== 0 && waitingLoses(obs);
  return (mode & (cell || 1)) !== 0;
}

export interface LaterLeader {
  id: string;
  /** 他是紅的機會（自己 0）。 */
  red: number;
  /** 他派的隊不會失敗。 */
  safe: number;
}

export interface TailFirstRead {
  /** 派西站哪一邊（`percivalStance`；沒開、不是派西 = 沒有）：分不出來才算「還分不出來的拇指」；有這一項時 2:2 尾家可信的保尾照「組合有疑慮」（`onTeam`）。 */
  stance?: PercivalStance['stance'];
  /** 這一局幾張失敗才會失敗。 */
  need: number;
  /** 放行：這隊現在出任務不會失敗。 */
  go: number;
  /** 等下去：後面的隊長一路到尾家派的隊不會失敗。 */
  wait: number;
  /** 贊成比反對好多少＝go − wait（給之後的騎士風格層用：接近 0 = 兩種票差不多）。 */
  value: number;
  /** 後面的隊長，照輪到的順序；最後一個是尾家。 */
  later: LaterLeader[];
  /** 我叫得出來最乾淨的隊（不在隊上時不含自己）。 */
  best: number;
  /** 紅方兩勝。 */
  key: boolean;
  /** 【邏輯】紅方兩勝、後面的隊長確定都是紅：等下去就是輸，只剩眼前這隊有機會。 */
  only: boolean;
  /** 差一顆以內就過得了（這票可能決定過不過）；還差兩顆以上時 false。 */
  decides: boolean;
  /** 場上別人是紅的平均機會。 */
  base: number;
}

function bestOf(bits: readonly number[], k: number, start: number, safe: (mask: number) => number): number {
  let best = 0;
  const pick = (from: number, left: number, mask: number): void => {
    if (left === 0) { best = Math.max(best, safe(mask)); return; }
    for (let i = from; i <= bits.length - left; i++) pick(i + 1, left - 1, mask | bits[i]);
  };
  pick(0, k, start);
  return best;
}

/** 比較的兩邊（觀察者自己的後驗）。強制局、沒有隊、後驗沒有世界時 null。 */
export function tailFirstRead(tuning: Readonly<AgentTuning>, obs: PlayerObservation): TailFirstRead | null {
  const fc = obs.failCount ?? 0;
  const team = obs.proposedTeam ?? [];
  if (fc >= 4 || team.length === 0) return null;
  const opts = bayesOptionsOf(tuning);
  const post = bayesWorlds(obs, opts);
  if (post.worlds.length === 0) return null;
  const me = obs.myPlayerId;
  const ids = obs.allPlayerIds;
  const k = team.length;
  const need = failsNeeded(obs);
  const key = redHasTwo(obs);
  const safe = (mask: number, leaderBit = 0): number => {
    let s = 0;
    for (let i = 0; i < post.worlds.length; i++) {
      const w = post.worlds[i];
      if ((w & leaderBit) === 0 && popcount(w & mask) < need) s += post.wts[i];
    }
    return s;
  };
  const maskOf = (t: readonly string[]): number => t.reduce((m, id) => m | post.bitOf(id), 0);
  const others = ids.filter((id) => id !== me).map((id) => post.bitOf(id));
  const share = bayesRedShare(obs, opts);
  const go = safe(maskOf(team));
  const mine = bestOf(others, k - 1, post.bitOf(me), safe);
  const later: LaterLeader[] = [];
  for (let o = 1; o <= 4 - fc; o++) {
    const id = leaderAhead(obs, o);
    if (id === null) continue;
    if (id === me) { later.push({ id, red: 0, safe: mine }); continue; }
    const red = share.get(id) ?? 0.5;
    // 他是藍：照他的位置、只看公開紀錄派的隊；他是紅：只要放進足夠的紅就贏（wiki-207【邏輯】），要兩張又要過得了投票時才常湊不到。
    const asRed = need >= 2 && o < 4 - fc ? red * TAIL_FIRST.lonePair : 0;
    later.push({ id, red, safe: safe(maskOf(forecastTeam84(obs, id, k, opts)), post.bitOf(id)) + asRed });
  }
  if (later.length === 0) return null;
  // 【邏輯】紅方兩勝、後面的隊長確定都是紅：前面的紅方湊不到兩個紅也沒關係，尾家強制局一定放得進去，等下去就是輸。
  const lost = key && later.every((l) => l.red > 1 - 1e-9);
  // 前面的提議要場外開白才過（wiki-206：3／4／5 人隊要 3／2／1 顆外白），每多一顆機會減半；尾家強制局一定出任務。
  const majority = Math.floor(ids.length / 2) + 1;
  const pass = 0.5 ** Math.max(1, majority - k);
  let left = 1;
  let wait = 0;
  if (!lost) {
    later.forEach((l, i) => {
      const p = i === later.length - 1 ? left : left * pass;
      wait += p * l.safe;
      left -= p;
    });
  }
  // 先算票：隊上全白，加上場外可能會來的白（已經確定的紅；紅方兩勝時衝刺的紅；第 4 次提議洗尾的人；整隊照派成功隊），離過半差不差兩顆以上。
  const cert = certaintyFor(obs);
  const sure = ids.some((id) => id !== me && !team.includes(id) && cert.isCertRed(id));
  const extra = (sure ? 1 : 0) + (key ? 1 : 0) + (fc === 3 ? 1 : 0) + (fc === 0 && fullReuseOfLastSuccess(obs, team) ? 1 : 0);
  return {
    need, go, wait, value: go - wait, later, key,
    only: lost && go > 1e-9,
    best: team.includes(me) ? Math.max(go, mine) : Math.max(go, bestOf(others, k, 0, safe)),
    decides: k + extra >= majority - 1,
    base: (obs.evilCount ?? evilCountFor(ids.length)) / Math.max(1, ids.length - 1),
  };
}

/** 哪一條原則決定的（推理紀錄、白話和測試用）。 */
export type TailFirstWhy =
  | 'provFail' | 'asLoyal' | 'normalOn' | 'idleOn' | 'calmOn' | 'styleOn' | 'keepOwn' | 'keepTail' | 'trustTail' | 'lostNow' | 'suspect'
  | 'vouch' | 'clear' | 'wash' | 'washBest' | 'better' | 'lastChance' | 'ownTurn' | 'thumbTail' | 'ownTail' | 'keepOut' | 'notGood' | 'normalOut';

export interface TailFirstVerdict {
  vote: boolean;
  why: TailFirstWhy;
  /** 公開邏輯直接決定（`provFail`）時沒有。 */
  read: TailFirstRead | null;
}

/** 忠臣、派西的票（梅林請傳坐在他位置、只看公開紀錄的忠臣視角）。不歸這裡管時 null。 */
export function tailFirstVote(tuning: Readonly<AgentTuning>, obs: PlayerObservation): TailFirstVerdict | null {
  if (!tailFirstApplies(tuning, obs) || (obs.myRole !== 'loyal' && obs.myRole !== 'percival')) return null;
  const team = obs.proposedTeam ?? [];
  // 【邏輯】這隊一定有足夠的紅讓任務失敗。
  if (certaintyFor(obs).minReds(team) >= failsNeeded(obs)) return { vote: false, why: 'provFail', read: null };
  const on = team.includes(obs.myPlayerId);
  const read = tailFirstRead(tuning, obs);
  if (read === null) return null;
  if (!on && !read.only && tuning.goodVouchFollowUp) {
    const c = goodVouchTeamConstraint(obs);
    if (c && (c.banned.some((id) => team.includes(id)) || c.required.some((id) => !team.includes(id)))) return { vote: false, why: 'vouch', read };
  }
  const own = tailFirstDecide(obs, { ...read, stance: percivalStance(obs, tuning)?.stance }, tailFirstStyle(tuning, read.key));
  // 派西的內黑等於說「我分得出拇指」，非必要不要（wiki-148 4.5）：只有他看得出來時，紅方還沒兩勝就照正常票。
  if (obs.myRole === 'percival' && !read.key && own.vote !== on && tailFirstVote(tuning, loyalVoteViewOf(obs))?.vote === on) return { vote: on, why: 'asLoyal', read };
  return { ...own, read };
}

/**
 * 梅林在隊上、公開視角照比較要內黑時：他自己看，放行不比等下去差（看得到尾家是紅、或看得出這隊湊不到足夠的紅）→ 可以照正常票贊成。
 * 公開邏輯證明會失敗的照樣反對。
 */
export function tailFirstMerlinKeeps(tuning: Readonly<AgentTuning>, obs: PlayerObservation, publicView: PlayerObservation): boolean {
  const v = tailFirstVote(tuning, publicView);
  if (v === null || v.vote || v.why === 'provFail') return false;
  const r = tailFirstRead(tuning, obs);
  return r !== null && r.go > 1e-9 && r.value >= 0;
}

type Verdict = Pick<TailFirstVerdict, 'vote' | 'why'>;

/** 騎士風格：四個 `goodBayes*` 開關和預設差多少，要差多少才投異常票就跟著加減多少。 */
export interface TailFirstStyle {
  /** 在隊上：正 = 等下去要好更多才內黑。 */
  on: number;
  /** 不在隊上：正 = 放行要好更多才外白。 */
  off: number;
  /** 在隊上：估這隊失敗到這個程度，少內黑的風格也不再多給（`goodBayesBad*` 說明寫的門檻）。 */
  fail: number;
}

const NO_STYLE: TailFirstStyle = { on: 0, off: 0, fail: 1 };

export function tailFirstStyle(tuning: Readonly<Partial<AgentTuning>>, key: boolean): TailFirstStyle {
  const d = BAYES_VOTE_DEFAULTS;
  const [bad, bad0, good, good0] = key
    ? [tuning.goodBayesBadKey || d.badKey, d.badKey, tuning.goodBayesGoodKey || d.goodKey, d.goodKey]
    : [tuning.goodBayesBad || d.bad, d.bad, tuning.goodBayesGood || d.good, d.good];
  return { on: bad - bad0, off: good - good0, fail: bad };
}

/** 兩邊都讀好之後怎麼投（只有規則，不再看紀錄）。 */
export function tailFirstDecide(obs: PlayerObservation, r: TailFirstRead, style: TailFirstStyle = NO_STYLE): Verdict {
  return (obs.proposedTeam ?? []).includes(obs.myPlayerId) ? onTeam(obs, r, style) : offTeam(obs, r, style);
}

const trusted = (r: TailFirstRead, l: LaterLeader): boolean => l.red <= TAIL_FIRST.trust * r.base;
/** 尾家可信，而且他派的隊會比這隊可靠。 */
const tailTrusted = (r: TailFirstRead, tail: LaterLeader): boolean => trusted(r, tail) && tail.safe > r.go;

/** 在隊上：預設贊成；等下去明顯比較可靠，或紅方兩勝、尾家可信而這隊明顯可疑，才內黑。 */
function onTeam(obs: PlayerObservation, r: TailFirstRead, style: TailFirstStyle): Verdict {
  const gain = r.wait - r.go - 1e-9;
  const edge = r.key ? TAIL_FIRST.edgeKey : TAIL_FIRST.edge;
  // 風格：少內黑的人要等下去好更多，但估得出這隊多半會失敗時不再多給；常內黑的人差一點就投，但等下去至少要比較好。
  const bar = Math.max(0, edge + (style.on > 0 && 1 - r.go >= style.fail ? 0 : style.on));
  const tail = r.later[r.later.length - 1];
  if (r.go >= TAIL_FIRST.clear) return { vote: true, why: 'normalOn' };
  if (gain < Math.min(bar, TAIL_FIRST.edgeKey) || (r.key && gain < bar)) {
    // 「等下去」只算尾家照現在的紀錄會派的那一隊；他看到這一輪的黑球還能換人，所以信得過他、信不過這隊時不拿那一隊當理由放行。
    // 派西站了邊（`percivalStance`，#678）：這隊多半會失敗、又不接近他叫得出來最乾淨的隊，就是「組合有疑慮」（wiki-207 2:2「組合有疑慮、5-5 隊長可信：用內黑把任務留給他」），
    // 不用差到一倍——他自己的讀法讓兩邊一起變好，倍數會縮小。忠臣的票照舊。
    const unsure = r.stance !== undefined && trusted(r, tail) && r.go < TAIL_FIRST.good && r.go < TAIL_FIRST.near * r.best;
    const doubtful = unsure || r.go * TAIL_FIRST.times <= r.best;
    if (r.key && tail.id !== obs.myPlayerId && doubtful) {
      if (trusted(r, tail)) return { vote: false, why: 'trustTail' };
      // 這隊幾乎一定失敗、失敗就結束：尾家只要不比平均可疑，也留給他，不照正常票送掉。
      if (r.go <= 1 - TAIL_FIRST.clear && tail.red < r.base) return { vote: false, why: 'lostNow' };
    }
    return { vote: true, why: gain < TAIL_FIRST.edgeKey ? 'normalOn' : 'styleOn' };
  }
  if (gain < bar) return { vote: true, why: gain < edge ? 'calmOn' : 'styleOn' };
  if (!r.decides && gain < TAIL_FIRST.edgeIdle) return { vote: true, why: 'idleOn' };
  if (r.later.some((l) => l.id === obs.myPlayerId && l.safe > r.go)) return { vote: false, why: 'keepOwn' };
  return { vote: false, why: tailTrusted(r, tail) ? 'keepTail' : 'suspect' };
}

/** 不在隊上：預設反對；看不出會失敗、夠好又明顯比等下去可靠、比可疑的尾家可靠很多、最後機會才外白（wiki-38 的三種好效益）。 */
function offTeam(obs: PlayerObservation, r: TailFirstRead, style: TailFirstStyle): Verdict {
  // 風格只調放行要比等下去好多少；最少要一樣好，這隊自己要夠好的標準不變。
  const [edge, edgeKey] = [TAIL_FIRST.edge, TAIL_FIRST.edgeKey].map((x) => Math.max(0, x + style.off));
  const tail = r.later[r.later.length - 1];
  const doubt = (l: LaterLeader): boolean => l.red >= r.base;
  if (r.only) return { vote: true, why: 'lastChance' };
  // 不會失敗的隊讓它過：自己後面有派票回合也派不出更好的。
  if (r.go >= TAIL_FIRST.clear && r.value >= 0) return { vote: true, why: 'clear' };
  // 尾家可信、派得出更可靠的隊：先保尾，不因為中間的隊長可疑就搶著放行（wiki-206「決策順序」1：先看尾家）。
  const keep = tail.id !== obs.myPlayerId && tailTrusted(r, tail);
  const good = !keep && r.go >= TAIL_FIRST.good && r.value >= edge;
  // 紅方兩勝、後面的隊長都可疑：只剩尾家時比過他就夠，前面還有別的隊長時這隊要接近最乾淨。
  const last = r.key && r.value >= edgeKey && r.later.every(doubt) && (r.later.length === 1 || r.go >= TAIL_FIRST.near * r.best);
  // 紅方還沒兩勝、否決就只剩可疑的尾家：接近我叫得出來最乾淨的隊、比他的隊可靠很多，就先讓它過。
  const washBest = !r.key && r.later.length === 1 && doubt(tail) && r.go >= TAIL_FIRST.near * r.best && r.go >= TAIL_FIRST.times * r.wait && r.value >= edgeKey;
  if (good || last || washBest) {
    // 自己是下一個、也就是尾家；或紅方兩勝、後面還輪得到自己：留給自己派。其他時候看比較就好（自己派得出的隊已經算在「等下去」裡）。
    if (r.later.some((l) => l.id === obs.myPlayerId) && (r.key || r.later.length === 1)) return { vote: false, why: 'ownTurn' };
    if (!r.key && obs.myRole === 'percival' && (obs.knownWizards ?? []).includes(tail.id) && (r.stance ? r.stance === 'none' : tail.red > 0.2 && tail.red < 0.8)) return { vote: false, why: 'thumbTail' };
    return { vote: true, why: !good ? (last ? 'lastChance' : 'washBest') : doubt(tail) ? 'wash' : 'better' };
  }
  if (tail.id === obs.myPlayerId) return { vote: false, why: 'ownTail' };
  if (keep) return { vote: false, why: 'keepOut' };
  return { vote: false, why: doubt(tail) ? 'notGood' : 'normalOut' };
}
