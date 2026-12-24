/**
 * explainFlow — 忠臣視角資訊流（`belief/loyalFlowView.ts`）讀的那幾項，寫成給人看的白話（#596 第 3 點）。
 *
 * 好人的讀法裡，「某一次提議／某一張外白」不只是一件紀錄：資訊流把它讀成一個邏輯（不認派過自己的人、外灑洗尾派、疊人、突然外白……，
 * 百科〈換位思考〉〈外灑相關討論〉〈黑白球投票〉）。`explainEvidence` 找到推動判斷的那個動作之後，這裡把資訊流對那個動作的讀法接在後面，
 * 理由才是「那件事＋它代表什麼」，不是只有那件事。
 *
 * 只給白話（`plain`）用，決策路徑不呼叫；清單是決策讀的同一份（`BayesBelief.loyalFlowReadItems`）。
 * 讀法的說明（`LoyalFlowItem.why`）是診斷用的寫法（座位代號、權重）：這裡換成座位「N家」、自己寫成「它」、拿掉權重，不講機率。
 * 換不乾淨的（之後有人改了說明的格式）就不寫，不把代號露給玩家。
 */
import type { PlayerObservation, VoteRecord } from './types';
import { evidenceReadsOf, loyalFlowReadItems, type BayesOptions } from './belief/BayesBelief';
import type { VoteRead } from './belief/voteReads';
import { loyalFlowStrengthsOf, loyalFlowViewApplies, percivalReadsOnlyApplies, type LoyalFlowItem } from './belief/loyalFlowView';

/** 一項讀法的白話：誰的動作（`actor`「4家」）、讀成什麼（`text`，不含主詞）；`whole` = 本來就是整句的（拇指世界的一致性讀法）。 */
export interface FlowRead {
  actor: string;
  text: string;
  whole?: string;
}

const seatDigit = (obs: PlayerObservation, id: string): string => {
  const n = obs.allPlayerIds.indexOf(id) + 1;
  return n === 10 ? '0' : String(n);
};

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 說明裡的座位代號換成「N家」（一次換完，長的代號先比，P10 不會被 P1 吃掉）。 */
function seatsIn(obs: PlayerObservation, s: string): string {
  const ids = [...obs.allPlayerIds].filter((id) => id.length > 0).sort((a, b) => b.length - a.length);
  if (ids.length === 0) return s;
  return s.replace(new RegExp(ids.map(escapeRe).join('|'), 'g'), (id) => `${seatDigit(obs, id)}家`);
}

/** 權重、平分的份數、診斷用的附註。 */
const DIAGNOSTIC = /（權重 [0-9.]+）|；權重 [0-9.]+|（1\/\d+）|（B 藍時）/g;
/** 換完還留著這些就不給人看（代號、小數、權重）。 */
const NOT_PLAIN = /[A-Za-z]|\d\.\d|權重|%/;

/**
 * 一項讀法 → 白話；`rat`（隊長合理度的數字）、`pushedFail`（「衝失敗的隊」，那件事本身已經寫了）和換不乾淨的 = null。
 * `k` = 強度 × 權重（正負號決定「一紅一藍」還是「同一邊」）。
 * 例：「2-1 P3 不認 P1、抄 P5,P6（權重 0.83）」→「不認 1家、抄 5、6家」；「1-4 P4 外灑、不帶我（…洗掉我的尾派）（權重 0.40）」→「外灑、不帶它（…洗掉它的尾派）」。
 * `mate`：只講兩個人關係的讀法（不認、反對、帶回、延伸）裡，另一位是誰、它怎麼看他（「兩人打對立，而它比較相信 1家」）——少了這句，
 * 看不出為什麼這件事讓這一家更可疑（更放心）。
 */
export function flowItemZh(obs: PlayerObservation, x: LoyalFlowItem, k = 1, mate?: { id: string; lean: number }): FlowRead | null {
  if (x.term === 'rat' || x.term === 'pushedFail') return null;
  const m = /^(\d+-\d+) (\S+) ?(.*)$/.exec(x.why);
  if (!m || !obs.allPlayerIds.includes(m[2])) return null;
  const actor = `${seatDigit(obs, m[2])}家`;
  if (x.plain) return NOT_PLAIN.test(x.plain) || obs.allPlayerIds.some((id) => id.length > 0 && x.plain!.includes(id)) ? null : { actor, text: x.plain, whole: x.plain };
  let text = seatsIn(obs, m[3].replace(DIAGNOSTIC, ''))
    .replace(/(\d)家,(?=\d家)/g, '$1、')
    .replace(/^紅 → /, '如果是紅方，')
    .replace(/ → /g, '，所以 ')
    .replace(/外白 = 同意/g, '外白，等於同意')
    .replace(/偏藍|偏好/g, '比較像好人')
    .replace(/偏紅/g, '比較可疑')
    .replace(/也紅/g, '也是紅方')
    .replace(/我/g, '它')
    .trim();
  if (text.length === 0 || NOT_PLAIN.test(text)) return null;
  // 附註一樣的合在一起：「疊 3家（6、7家 都選過）、4家（6、7家 都選過）」→「疊 3、4家（6、7家 都選過）」。
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(/(\d)家（([^（）]*)）、(\d家)（\2）/, '$1、$3（$2）');
  }
  if (x.mode === 'xor' && mate) {
    const stand = `它${mate.lean > 0 ? '懷疑' : '比較相信'} ${seatDigit(obs, mate.id)}家`;
    if (/（打對立）$/.test(text)) text = text.replace(/）$/, `，而${stand}）`);
    else text += /一紅一藍/.test(text) ? `（${stand}）` : `（${k < 0 ? '兩人比較像同一邊' : '兩人打對立'}，而${stand}）`;
  }
  // 抄隊、疊人的連坐：被抄的人跟著可疑。
  if (x.term === 'copy') text += '（連坐：被抄的人跟著可疑）';
  return { actor, text };
}

/** 它在同一個後驗裡怎麼看一家：1 = 懷疑、-1 = 比較相信、0 = 還看不出來。 */
export type SeatLean = (id: string) => number;

/**
 * 這一項說得出「為什麼 `id` 更可疑（`up`）／更放心」嗎。牽涉到兩個人的讀法要看另一位的立場：打對立的那一位它相信，這一位才更可疑；
 * 「1家 如果是紅方，2家 比較像好人」要它懷疑 1家才算數。（export 給測試用。）
 */
export function explainsSeat(x: LoyalFlowItem, id: string, up: boolean, k: number, lean: SeatLean): boolean {
  if (pushOf(x, id, k) === (up ? -1 : 1)) return false;
  const mate = x.a === id ? x.b : x.a;
  const l = mate === undefined ? 0 : Math.sign(lean(mate));
  if (x.mode === 'xor') return l === (up === k > 0 ? -1 : 1);
  switch (x.term) {
    case 'recipVictim': return x.b === id && l > 0;
    case 'extendReject': return x.a === id && l < 0;
    case 'contraPick': return x.b === id && l > 0;
    case 'copy': case 'hostileOther': return x.a === id || l > 0;
    // `leaderReads`：「他是好人的話，他懷疑（相信）這個人」要它比較相信那位隊長才算數。
    case 'voteDiff': if (x.mode === 'red') return false; // 抵掉的那一份，不是理由
    // falls through
    case 'correct': case 'correctMate': return (x.group ?? []).includes(id) && lean(x.blue?.[0] ?? '') < 0;
    case 'extendSeat': case 'putIn': case 'leftOut': case 'smallFix': return x.a === id && l < 0;
    default: return true;
  }
}

/** 這一項把 `id` 往哪邊推：1 = 更可疑、-1 = 更放心、0 = 只說兩人的關係（一紅一藍／同一邊）。 */
function pushOf(x: LoyalFlowItem, id: string, k: number): number {
  const s = Math.sign(k);
  if (x.mode === 'xor') return 0;
  if (x.mode === 'atLeast') return (x.blue ?? []).includes(id) ? -s : s;
  if (x.a === id) return s;
  return x.mode === 'red' ? s : -s;
}

function touches(x: LoyalFlowItem, id: string): boolean {
  return x.a === id || x.b === id || (x.group ?? []).includes(id) || (x.orGroup ?? []).includes(id) || (x.blue ?? []).includes(id);
}

const ITEMS = new WeakMap<PlayerObservation, Map<string, LoyalFlowItem[]>>();

/** 這個後驗選項在這個決定讀的資訊流（不讀 = []）；同一個觀察物件只算一次。 */
function itemsFor(obs: PlayerObservation, opts: Readonly<BayesOptions>): LoyalFlowItem[] {
  const cfg = opts.loyalFlow;
  if (!cfg || !(loyalFlowViewApplies(cfg, obs) || percivalReadsOnlyApplies(cfg, obs))) return [];
  const key = `${opts.evidenceOnce ?? 0}|${cfg.phases}|${cfg.maxRound}|${cfg.late ?? 0}|${cfg.leader ?? 0}|${cfg.strengths ? JSON.stringify(cfg.strengths) : ''}`;
  let store = ITEMS.get(obs);
  if (!store) { store = new Map(); ITEMS.set(obs, store); }
  let items = store.get(key);
  if (!items) {
    try { items = loyalFlowReadItems(obs, cfg, opts.evidenceOnce); } catch { items = []; }
    store.set(key, items);
  }
  return items;
}

/**
 * 資訊流對一個動作的讀法裡，跟 `id` 有關、而且說得出為什麼的（`explainsSeat`；`up` = 找讓他更可疑的）最重的那一條；沒有 = null。
 * `voter` 有給 = 只看那一張票的讀法；沒給 = 那一次提議整個（隊長的派法和那一輪的外白，跟 `explainEvidence` 的「一次派隊」同一個範圍）。
 * 隊長自己那一張票沒有讀法：資訊流只讀別人的外白，掛在隊長名下的都是他的派法。
 */
export function flowReadFor(
  obs: PlayerObservation,
  opts: Readonly<BayesOptions>,
  v: Pick<VoteRecord, 'round' | 'attempt' | 'leader'>,
  voter: string | undefined,
  id: string,
  up: boolean,
  lean: SeatLean,
): FlowRead | null {
  return flowHit(obs, opts, v, voter, id, up, lean) ?? evidenceHit(obs, opts, v, voter, id, up);
}

function flowHit(
  obs: PlayerObservation,
  opts: Readonly<BayesOptions>,
  v: Pick<VoteRecord, 'round' | 'attempt' | 'leader'>,
  voter: string | undefined,
  id: string,
  up: boolean,
  lean: SeatLean,
): FlowRead | null {
  const cfg = opts.loyalFlow;
  const items = itemsFor(obs, opts);
  if (!cfg || items.length === 0 || voter === v.leader) return null;
  const st = cfg.strengths ?? loyalFlowStrengthsOf(cfg.phases);
  const tag = `${v.round}-${v.attempt}:`;
  const hits = items
    .filter((x) => typeof x.act === 'string' && (voter !== undefined ? x.act === `${tag}${voter}` : x.tells ? x.tells.includes(`${v.round}-${v.attempt}`) : x.act.startsWith(tag)) && touches(x, id))
    .map((x) => ({ x, k: (st[x.term] ?? 0) * x.w }))
    .filter(({ x, k }) => k !== 0 && Number.isFinite(k) && explainsSeat(x, id, up, k, lean))
    .sort((p, q) => Math.abs(q.k) - Math.abs(p.k));
  for (const { x, k } of hits) {
    // 抄隊、疊人的隊長自己（連坐那一項講的是被抄的人）：用那一次提議「不認誰、抄誰」「疊誰」的寫法，一次講完。
    const own = x.term === 'copy' && x.a === id ? items.find((y) => y.act === x.act && y.a === id && (y.term === 'recip' || y.term === 'stack')) : x;
    if (!own) continue;
    const mate = x.a === id ? x.b : x.a;
    const r = flowItemZh(obs, own, k, mate === undefined ? undefined : { id: mate, lean: lean(mate) });
    if (r) return because(obs, items, x, r);
  }
  return null;
}

const VOTE_READ_ITEMS = new WeakMap<PlayerObservation, Map<number, VoteRead[]>>();

/** 黑白球、鐵咬的讀法（`belief/voteReads.ts`）裡，那個動作真的讓 `id` 更可疑（更放心）的那一項。 */
function evidenceHit(
  obs: PlayerObservation,
  opts: Readonly<BayesOptions>,
  v: Pick<VoteRecord, 'round' | 'attempt' | 'leader'>,
  voter: string | undefined,
  id: string,
  up: boolean,
): FlowRead | null {
  const bits = opts.evidenceOnce ?? 0;
  if (bits === 0) return null;
  let store = VOTE_READ_ITEMS.get(obs);
  if (!store) { store = new Map(); VOTE_READ_ITEMS.set(obs, store); }
  let reads = store.get(bits);
  if (!reads) {
    try { reads = evidenceReadsOf(obs, opts); } catch { reads = []; }
    store.set(bits, reads);
  }
  const tag = `${v.round}-${v.attempt}`;
  const x = reads
    .filter((r) => r.tag === tag && (voter === undefined || r.actor === voter) && r.ids.includes(id) && (r.not !== true) === up)
    .sort((a, b) => b.k / b.ids.length - a.k / a.ids.length)[0];
  const seats = x?.ids.map((y) => seatDigit(obs, y)).join('、');
  const text = x && voteReadZh(x.kind, `${seats}家`);
  return text ? { actor: `${seatDigit(obs, x.actor)}家`, text } : null;
}

function voteReadZh(kind: VoteRead['kind'], seats: string): string | null {
  switch (kind) {
    case 'bite': return `任務失敗後只換掉 ${seats}，等於指他是紅方`;
    case 'trustOne': return `兩張失敗之後只留下 ${seats}，等於信他`;
    case 'insideDrop': return `自己也在失敗的那一隊，回頭先放掉 ${seats}`;
    case 'whiteTail': case 'whiteLater': return `外白，等於不放心後面派隊的 ${seats}`;
    case 'exposed': return '已經確定是紅方還外白，這一隊比較可能有他的隊友';
    case 'lone': return `全隊只有這一票反對，可能看得到 ${seats} 是紅方`;
    default: return null;
  }
}

/**
 * 「3家 如果是紅方，1家 比較像好人（也是紅方）」：前面補上 3家 做了什麼（同一個動作的「不認 1家」「坐過 1家 的隊、卻白反對…」
 * 「帶 4家 單獨空下的 1家」），不然看不出兩個人的關係。會用到這一項時它一定懷疑 3家（`explainsSeat`）。同一個人在一個動作裡最多不認一位；
 * 一隊帶了好幾個空下的人時，清單只寫其中一位：對不上這一位就照原本的說。
 */
function because(obs: PlayerObservation, items: readonly LoyalFlowItem[], x: LoyalFlowItem, r: FlowRead): FlowRead {
  const from = x.term === 'recipVictim' ? items.find((y) => y.act === x.act && y.a === x.a && (y.term === 'recip' || y.term === 'whiteRecip'))
    : x.term === 'contraPick' ? items.find((y) => y.act === x.act && y.term === 'contra' && y.why.includes(` 單獨空下的 ${x.b}（`)) : undefined;
  const did = from ? flowItemZh(obs, from)?.text.replace(/（打對立）$|、抄 .*$/, '') : undefined;
  return did ? { actor: r.actor, text: `${did}；它懷疑 ${r.actor}，所以 ${seatDigit(obs, x.b!)}家 ${x.term === 'contraPick' ? '也比較可疑' : '比較像好人'}` } : r;
}

/** 接在那件事後面的句子（「——外灑、不帶它…」）；`subject`（「4家」）自己的動作不重複主詞（前面已經講到別人就要寫）。沒有讀法 = ''。 */
export function flowTailZh(r: FlowRead | null, subject?: string): string {
  if (!r) return '';
  // 「的白對 0家 有敵意」這種接著主詞寫的，主詞不能省。
  return `——${r.whole ?? (r.text.startsWith('的') ? `${r.actor}${r.text}` : r.actor === subject ? r.text : `${r.actor} ${r.text}`)}`;
}
