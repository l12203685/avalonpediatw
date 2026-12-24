/**
 * 鐵邏輯的讀法（站長 2026-12-05，轉述：「鐵規則是從任意第三方去讀每個人的主觀視角，也必須成立」）。
 *
 * 完整的規則清單、每條的來源與例外在 `docs/ai/iron_logic_full.md`；這個檔是那份清單的程式版。
 *
 * **主觀視角**：座位 S 的主觀視角 W_S = 公開確定層（任務失敗張數、公開的湖＋A0「好人持湖者照實宣告」、桌上慣例 A1／A2、
 * 紅方人數）裡「S 是好人」的世界，再加上目前讀出來的鐵紅（見下）。第三方看不到 S 的私有資訊（梅林的視野、派西的拇指），
 * 但任何人都知道「如果 S 是好人，S 至少知道這些」——S 坐過的失敗任務（自己出成功）、S 自己的湖。所以 W_S 是公開資訊就算得出來的。
 *
 * **讀法**：S 的動作違反了 W_S 推得出的結論 → S 不可能是好人 → S 鐵紅。照時間順序一路讀：讀出來的鐵紅變成公開的事實，
 * 之後任何人的主觀視角都要算進去（連坐：同意或派了鐵紅的人也變鐵紅）。讀出來的鐵紅和其他事實矛盾（紅的人數超過紅方人數、
 * 和湖或任務對不起來）→ 回溯：找出拿掉哪一條讀法就不矛盾，把那些讀法和這一條都標成「有爭議」、不當成事實，從頭再讀一次。
 *
 * 規則（`IronRule`；每條都寫成「從 S 的主觀視角出發，S 的動作違反了哪個推論」）：
 *   派隊（隊長 S、隊伍 T；強制局一樣算——尾家紅方故意表壞就是在這裡被讀出來）：
 *     R-RED   T 裡有 W_S 的鐵紅（例：自己在兩人隊失敗，另一個人對自己是鐵紅）；
 *     R-CERT  T 在 W_S 一定有紅（每個世界 T 都至少一紅），但說不出是誰（例：a 湖 b 說壞，a、b 都派；158 oxx 之後 5、8 都派）；
 *     R-CHAIN T 有 a、沒有 b，a 湖 b 說好（沿著湖中線逐對檢查，所以 a→b→c 會自動閉合）；b 是隊長自己時不算（外灑合法）；
 *     R-BLUE  W_S 的鐵藍（隊長自己除外）沒進隊，隊上卻有不是鐵藍的人（鐵藍必選）；
 *     R-TRUST 隊上有 m（不是隊長），「m 是好人」時的鐵藍沒進隊，隊上卻有不是那些鐵藍的人（百科 wiki-90：認 0 好、派 0 時，就必派 0 視角中的鐵好）。
 *   投票（贊成票、非強制局）：
 *     V-RED   贊成的隊裡有 W_S 的鐵紅；
 *     V-CERT  贊成的隊在 W_S 一定有紅（含「好人不會同意鐵咬自己的組合」、說我壞的人在隊上）。
 *   湖：
 *     L-RED   湖 W_S 的鐵紅（沒有任何好處）；
 *     L-BLUE  湖 W_S 的鐵藍，還湖（上一湖說持湖者壞）除外；
 *     L-DECL  宣告的結果和 W_S 矛盾（說 W_S 的鐵紅是好人、說 W_S 的鐵藍是壞人）。
 * 主規則（每個動作只算一次讀法）照上面的順序取第一條；`rules` 列出全部。
 *
 * 只用公開資訊（`IronHistory`）；純函式、固定結果、不用亂數。
 */

import { AVALON_CONFIG } from '@avalon/shared';
import type { LakePublicRecord, PlayerObservation, QuestRecord, VoteRecord } from './types';
import { enumerateL1Staged, enumerateWorlds, certaintyParamsFor } from './belief/Certainty';
import { beliefViewOf, seatRedsTogether } from './belief/referencePosterior';
import { evilCountFor, popcount } from './worlds';
import { publicFactsOf, publicRecordOf, type PublicFacts, type PublicRecord } from './sharedObs';

export type IronTeamRule = 'R-RED' | 'R-CERT' | 'R-CHAIN' | 'R-BLUE' | 'R-TRUST' | 'R-OVER';
export type IronVoteRule = 'V-RED' | 'V-CERT' | 'V-OVER';
export type IronLakeRule = 'L-RED' | 'L-BLUE' | 'L-DECL';
export type IronRule = IronTeamRule | IronVoteRule | IronLakeRule;

export const IRON_TEAM_RULES: readonly IronTeamRule[] = ['R-RED', 'R-CERT', 'R-CHAIN', 'R-BLUE', 'R-TRUST', 'R-OVER'];
export const IRON_VOTE_RULES: readonly IronVoteRule[] = ['V-RED', 'V-CERT', 'V-OVER'];
/**
 * 只當動作閘門、不當讀法的規則（百科 wiki-38／206「派票加外白認定的好人超過 6 個，一定白到壞人」）：結論是「他認定的人裡一定有紅」，
 * 不是「他是紅」——同一篇的〈例外：無限白球〉（洗尾）就是好人會做的事。百科AI 自己不做（鎖死），讀別人時不判鐵紅，只記錄。
 */
export const IRON_GATE_ONLY: ReadonlySet<IronRule> = new Set<IronRule>(['R-OVER', 'V-OVER']);
/**
 * 保護局（要兩張失敗）：派隊、投票的規則在隊上確定的紅不到需要的失敗張數時只當閘門（見 `ironRead`）。一個紅不會讓任務失敗，
 * 「全好」的支配論證（換掉一個人不會更差）在「最多一紅」的標準下不成立。
 */
export const PROTECT_SOFT: ReadonlySet<IronRule> = new Set<IronRule>(['R-RED', 'R-CERT', 'R-CHAIN', 'R-BLUE', 'R-TRUST', 'R-OVER', 'V-RED', 'V-CERT', 'V-OVER']);
export const IRON_LAKE_RULES: readonly IronLakeRule[] = ['L-RED', 'L-BLUE', 'L-DECL'];
export const IRON_RULES: readonly IronRule[] = [...IRON_TEAM_RULES, ...IRON_VOTE_RULES, ...IRON_LAKE_RULES];

/** 白話的規則名（網站、文件用）。 */
export const IRON_RULE_TEXT: Readonly<Record<IronRule, string>> = {
  'R-RED': '派了自己視角裡的鐵紅',
  'R-CERT': '派的隊在自己視角裡一定有紅',
  'R-CHAIN': '派了持湖者，沒派他湖說好的人',
  'R-BLUE': '沒派自己視角裡的鐵藍',
  'R-TRUST': '派了某人，卻沒派「他是好人」時的鐵藍',
  'R-OVER': '這一局派過的隊加外白過的隊，不可能全是好人',
  'V-RED': '贊成有自己視角鐵紅的隊',
  'V-CERT': '贊成在自己視角裡一定有紅的隊',
  'V-OVER': '這一局派過的隊加外白過的隊，不可能全是好人（外白太多）',
  'L-RED': '湖自己視角裡的鐵紅',
  'L-BLUE': '湖自己視角裡的鐵藍（不是還湖）',
  'L-DECL': '湖中宣告和自己的視角矛盾',
};

/** 讀法要的公開紀錄（`PlayerObservation` 的公開部分）。 */
export type IronHistory = Pick<PlayerObservation, 'allPlayerIds' | 'playerCount' | 'voteHistory' | 'questHistory'>
  & Partial<Pick<PlayerObservation, 'evilCount' | 'lakeHistory'>>;

export type IronEventKind = 'propose' | 'vote' | 'lake';

export interface IronReadOptions {
  /**
   * 公開確定層要不要用桌上慣例 A1（兩敗後不拖延）、A2（還湖）。預設不用：這兩條是慣例不是鐵邏輯，真人局用了讀法命中率較低
   * （2255 局：用 84.1%、不用 87.6%；公開推得的鐵紅：用 97.4%、不用 100%；`docs/ai/iron_logic_full.md` 第 5 節）。
   */
  conventions?: boolean;
  /**
   * 讀的人自己的內建資訊：這些座位一定是好人（例：忠臣讀的時候的自己）。站長 12/05 裁定（轉述）：內建資訊最優先，
   * 自己的資訊 ≥ 任務 ≥ 湖 ≥ 派隊＋黑白球。給了之後，確定層只留這些座位都是好人的世界；讀到他們的讀法和確定層矛盾 → 照回溯作廢。
   * 預設空（第三方的公開讀法，和原本一樣）。
   */
  knownGood?: readonly string[];
  /** 同 `knownGood`，反過來：讀的人自己知道一定是紅的座位（自己湖到的紅）。 */
  knownRed?: readonly string[];
  /** 派西的兩根拇指：剛好一個是紅。 */
  oneRed?: readonly string[];
  /**
   * 站長 12/05 裁定（轉述）：命中率 60～70% 的讀法一律算偏紅——連坐讀（`cascade`）與 R-CHAIN；說不出誰是紅的隊內白是照同一條規則加的（#678）。
   * 開著時這幾種讀法記成 `lean`：
   * 不當成事實（不進 `required`、不推連坐、不參與回溯），由使用的人放偏紅。預設關（照鐵紅讀，量測對照用）；
   * 共識層與動作閘門（`ironViewNow`）都開著：同一把尺。
   */
  lean?: boolean;
  /**
   * 讀的人的後驗：這些座位**全部**是紅的機率（算不出來 = null）。讀法是看行為推的，不是任務、湖、自己的牌那種證明，所以不能和後驗完全搭不上：
   * 一組讀法合起來的機率不到 `READS_OVERLAP_MIN` → 那一組一起讓位（`yield`，偏紅，不當事實）。沒給 = 不檢查（第三方的公開讀法、量測對照）。
   */
  belief?: { readonly key: string; readonly together: (reds: readonly string[]) => number | null };
}

/**
 * 讀法和後驗「還搭得上」的下限。這個數字同時是動作的保證：讀法說「這一隊一定有紅」，等於說隊上全好的世界都不算；留下來的讀法合起來至少有這麼多機率，
 * 所以後驗認為全好的機率超過 1 − READS_OVERLAP_MIN 的隊，不會被讀法擋掉。
 *
 * 0.1% = 共識層本來就當成鐵的那條線（`SpectrumMachine.IRON_LOGIC` 0.999）。不放寬到 1%：後驗還沒算進「他派了一定有紅的隊」這件事，而直接讀約九成對
 * （紅方四成 → 近九成，賠率約 12 倍）。後驗 1% 的人算進去之後是 11%，還說不上矛盾；0.1% 的人算進去還是 99% 好。
 */
export const READS_OVERLAP_MIN = 0.001;

/** 一次違反。 */
export interface IronViolation {
  /** 違反的人。 */
  seat: string;
  /** 主規則。 */
  rule: IronRule;
  /** 這個動作違反的全部規則（主規則在第一個）。 */
  rules: IronRule[];
  kind: IronEventKind;
  round: number;
  /** 第幾次提議（派隊、投票）。 */
  attempt?: number;
  /** 第幾次湖（0 起算）。 */
  lake?: number;
  /** 相關的座位（隊上的鐵紅、沒進隊的鐵藍、湖的人……）。 */
  witness: string[];
  /**
   * 讀法的狀態：applied = 當成事實；exposed = 做的時候已經是鐵紅（不算新讀法）；disputed = 回溯時被拿掉；gate = 只當閘門的規則（不讀成鐵紅）；
   * lean = 開了 `lean` 時的連坐讀、R-CHAIN、說不出誰是紅的隊內白（偏紅，不當成事實）；yield = 和讀的人的後驗搭不上，讓位成偏紅（`belief`）。
   */
  status: 'applied' | 'exposed' | 'disputed' | 'gate' | 'lean' | 'yield';
  /** 時間順序的序號（同一個動作的序號一樣）。 */
  at: number;
  /** 只靠之前讀出來的鐵紅才違反（連坐）；只看公開的任務／湖不違反。公開就違反的不算，就算主規則的名字因為之前的讀法而不同。 */
  cascade: boolean;
}

export interface IronConflict {
  /** 引起矛盾的讀法（`seat|kind|at`）；null = 新的任務／湖結果和既有的讀法矛盾。 */
  trigger: string | null;
  /** 拿掉其中任何一條就不矛盾的讀法（`seat|kind|at`）。 */
  culprits: string[];
  /** 拿掉 A0（好人持湖者照實宣告）的哪一湖就不矛盾（0 起算）；沒有 = 空。 */
  lakeCulprits: number[];
  at: number;
}

export interface IronReason {
  /** read = 自己的動作被讀成鐵紅；public = 公開的任務／湖／人數就推得出；cascade = 別人的讀法連鎖推得。 */
  kind: 'read' | 'public' | 'cascade';
  rule?: IronRule;
  round?: number;
  attempt?: number;
}

export interface IronSeatState {
  status: 'red' | 'blue' | 'open';
  reasons: IronReason[];
}

export interface IronReadResult {
  seats: Record<string, IronSeatState>;
  /** 每一次違反（照時間順序）。 */
  violations: IronViolation[];
  conflicts: IronConflict[];
  /** 讀出來、當成事實的鐵紅。 */
  readRed: string[];
  /** 最後的世界數（公開確定層 ∩ 讀出來的鐵紅）。 */
  worlds: number;
  /** 公開的 A0 沒有世界、退回 L0。 */
  l1Empty: boolean;
}

// ── 事件 ────────────────────────────────────────────────────────

interface Ev {
  kind: IronEventKind;
  round: number;
  attempt?: number;
  forced?: boolean;
  actor: string;
  team?: readonly string[];
  votes?: Readonly<Record<string, boolean>>;
  lake?: number;
  target?: string;
  claim?: 'good' | 'evil' | 'none';
  /** 這個動作看得到的任務數（round < r 的任務）與湖數。 */
  quests: number;
  lakes: number;
  at: number;
}

function sortedQuests(h: IronHistory): QuestRecord[] {
  return [...h.questHistory].sort((a, b) => a.round - b.round);
}

/** 桌上這一隊（還沒有人投票）。 */
export type Pending = Readonly<{ leader: string; team: readonly string[]; round: number; attempt: number }>;

function events(h: IronHistory, pending?: Pending): Ev[] {
  const quests = sortedQuests(h);
  const lakes = h.lakeHistory ?? [];
  const votes = [...h.voteHistory].sort((a, b) => a.round - b.round || a.attempt - b.attempt);
  const maxRound = Math.max(0, ...votes.map((v) => v.round), ...quests.map((q) => q.round), ...lakes.map((l) => l.round));
  const out: Ev[] = [];
  let at = 0;
  for (let r = 1; r <= maxRound; r++) {
    const qBefore = quests.filter((q) => q.round < r).length;
    const lBefore = lakes.filter((l) => l.round < r).length;
    for (const v of votes.filter((x) => x.round === r)) {
      const forced = v.attempt >= 5;
      out.push({ kind: 'propose', round: r, attempt: v.attempt, forced, actor: v.leader, team: v.team, quests: qBefore, lakes: lBefore, at });
      if (!forced) out.push({ kind: 'vote', round: r, attempt: v.attempt, actor: v.leader, team: v.team, votes: v.votes, quests: qBefore, lakes: lBefore, at });
      at++;
    }
    const qThrough = quests.filter((q) => q.round <= r).length;
    lakes.forEach((l, k) => {
      if (l.round !== r) return;
      out.push({ kind: 'lake', round: r, actor: l.holderId, lake: k, target: l.targetId, claim: l.declaredClaim, quests: qThrough, lakes: k, at });
      at++;
    });
  }
  // 桌上這一隊接在最後，用現在看得到的全部任務和湖來讀
  if (pending) out.push({ kind: 'propose', round: pending.round, attempt: pending.attempt, forced: pending.attempt >= 5, actor: pending.leader, team: pending.team, quests: quests.length, lakes: lakes.length, at });
  return out;
}

// ── 世界 ────────────────────────────────────────────────────────

interface Base { worlds: number[]; l1Empty: boolean }

/** 讀的人自己的內建資訊（遮罩，照 `allPlayerIds`）：一定是好人、一定是紅、剛好一個是紅。 */
interface OwnFacts { readonly good: number; readonly red: number; readonly one: number }
const NO_FACTS: OwnFacts = { good: 0, red: 0, one: 0 };
const noFacts = (f: OwnFacts): boolean => (f.good | f.red | f.one) === 0;
const factsKey = (f: OwnFacts): string => `${f.good}.${f.red}.${f.one}`;
const fitsFacts = (w: number, f: OwnFacts): boolean => (w & f.good) === 0 && (w & f.red) === f.red && (f.one === 0 || popcount(w & f.one) === 1);

function publicObs(h: IronHistory, quests: readonly QuestRecord[], lakes: readonly LakePublicRecord[]): PlayerObservation {
  return {
    myPlayerId: '\u0000',
    myRole: 'loyal',
    myTeam: 'good',
    playerCount: h.playerCount,
    allPlayerIds: h.allPlayerIds,
    knownEvils: [],
    currentRound: 1,
    currentLeader: '',
    failCount: 0,
    questResults: [],
    gamePhase: 'team_select',
    voteHistory: [],
    questHistory: [...quests],
    proposedTeam: [],
    lakeHistory: [...lakes],
    myLakeResults: [],
    evilCount: h.evilCount ?? evilCountFor(h.playerCount),
  } as PlayerObservation;
}

/** 公開確定層的世界（L1：任務＋A0＋A1／A2；A0 沒有世界時退回 L0）。 */
function baseWorlds(h: IronHistory, quests: readonly QuestRecord[], lakes: readonly LakePublicRecord[], dropLake?: number, conventions = true, own: OwnFacts = NO_FACTS): Base {
  const kept = dropLake === undefined ? lakes : lakes.map((l, i) => (i === dropLake ? { ...l, declaredClaim: 'none' as const } : l));
  const obs = publicObs(h, quests, kept);
  const params = certaintyParamsFor(obs);
  const l1 = conventions
    ? enumerateL1Staged(obs, { self: 'free', sight: false, ownLakeResults: false }, params).worlds
    : enumerateWorlds(obs, { self: 'free', sight: false, ownLakeResults: false, lakes: true, conventions: false }, params);
  // 內建資訊最優先：只留和它一致的世界；湖和它矛盾 → 湖讓位（退回只有任務的 L0）
  const keep = (ws: readonly number[]): number[] => (noFacts(own) ? [...ws] : ws.filter((w) => fitsFacts(w, own)));
  const k1 = keep(l1);
  if (k1.length > 0) return { worlds: k1, l1Empty: false };
  return { worlds: keep(enumerateWorlds(obs, { self: 'free', sight: false, ownLakeResults: false, lakes: false }, params)), l1Empty: true };
}

interface Masks { and: number; or: number; n: number }

function masksOf(ws: readonly number[], full: number): Masks {
  let and = full;
  let or = 0;
  for (const w of ws) { and &= w; or |= w; }
  return ws.length === 0 ? { and: 0, or: 0, n: 0 } : { and, or, n: ws.length };
}

function minReds(ws: readonly number[], team: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (const w of ws) {
    const r = popcount(w & team);
    if (r < best) { best = r; if (best === 0) break; }
  }
  return ws.length === 0 ? -1 : best;
}

// ── 規則 ────────────────────────────────────────────────────────

const REMEMBERED_MAX = 1000;
function remembered<T>(table: Map<string, T>, key: string, make: () => T): T {
  let x = table.get(key);
  if (x === undefined) {
    x = make();
    if (table.size >= REMEMBERED_MAX) table.clear();
    table.set(key, x);
  }
  return x;
}

type TeamRead = Readonly<{ rules: readonly IronTeamRule[]; witness: readonly string[] }>;
type VoteRead = Readonly<{ rules: readonly IronVoteRule[]; witness: readonly string[] }>;

/** 一個座位、一個時間點的主觀視角（公開資訊＋讀出來的鐵紅＋「我是好人」）。同一個視角會被每一個座位、之後每一次重讀共用：只能讀。 */
export class IronView {
  readonly ids: readonly string[];
  readonly full: number;
  /** 公開世界（含讀出來的鐵紅），不含「我是好人」。 */
  readonly worlds: readonly number[];
  /** 這個時間點以前公開宣告「好」的湖（持湖者、被湖者）。 */
  readonly declaredGood: ReadonlyArray<{ holder: string; target: string }>;
  private readonly index: Map<string, number>;

  constructor(ids: readonly string[], worlds: readonly number[], declaredGood: ReadonlyArray<{ holder: string; target: string }>) {
    this.ids = ids;
    this.full = ids.length >= 31 ? -1 : (1 << ids.length) - 1;
    this.worlds = worlds;
    this.declaredGood = declaredGood;
    this.index = new Map(ids.map((id, i) => [id, i]));
  }

  bit(id: string): number {
    const i = this.index.get(id);
    return i === undefined ? 0 : 1 << i;
  }

  mask(ids: readonly string[]): number {
    return ids.reduce((m, id) => m | this.bit(id), 0);
  }

  idsOf(mask: number): string[] {
    return this.ids.filter((_, i) => (mask & (1 << i)) !== 0);
  }

  private readonly bySeat = new Map<string, readonly number[]>();
  private readonly teamReads = new Map<string, TeamRead>();
  private readonly voteReads = new Map<string, VoteRead>();

  /** S 的主觀世界（S 是好人）；空 = S 已經是鐵紅。 */
  subjective(seat: string): readonly number[] {
    let ws = this.bySeat.get(seat);
    if (!ws) { const b = this.bit(seat); ws = this.worlds.filter((w) => (w & b) === 0); this.bySeat.set(seat, ws); }
    return ws;
  }

  /** S 是不是已經是鐵紅（公開＋讀法）。 */
  exposed(seat: string): boolean {
    return this.worlds.length > 0 && this.subjective(seat).length === 0;
  }

  /**
   * 隊長 S 派 T 違反的規則（主規則在前；空 = 沒有違反）。S 已經是鐵紅時空。`endorsed` = S 這一局已經認定是好人的人
   * （派過的隊＋外白過的隊；R-OVER 用）。
   */
  teamRules(seat: string, team: readonly string[], endorsed = 0): TeamRead {
    return remembered(this.teamReads, `${seat}|${team.join(',')}|${endorsed}`, () => this.readTeam(seat, team, endorsed));
  }

  private readTeam(seat: string, team: readonly string[], endorsed: number): TeamRead {
    const ws = this.subjective(seat);
    if (ws.length === 0) return { rules: [], witness: [] };
    const self = this.bit(seat);
    const t = this.mask(team);
    const m = masksOf(ws, this.full);
    const blue = this.full & ~m.or;
    const rules: IronTeamRule[] = [];
    const witness = new Set<string>();
    const red = t & m.and;
    if (red !== 0) { rules.push('R-RED'); this.idsOf(red).forEach((id) => witness.add(id)); }
    else if (minReds(ws, t) >= 1) rules.push('R-CERT');
    for (const p of this.declaredGood) {
      const h = this.bit(p.holder);
      const b = this.bit(p.target);
      if (h === 0 || b === 0 || b === self) continue;
      if ((t & h) !== 0 && (t & b) === 0) {
        if (!rules.includes('R-CHAIN')) rules.push('R-CHAIN');
        witness.add(p.holder);
        witness.add(p.target);
      }
    }
    const missingBlue = blue & ~t & ~self;
    if (missingBlue !== 0 && (t & ~blue) !== 0) {
      rules.push('R-BLUE');
      this.idsOf(missingBlue).forEach((id) => witness.add(id));
    }
    for (const { id, missing } of this.trustMisses(seat, team)) {
      if (!rules.includes('R-TRUST')) rules.push('R-TRUST');
      witness.add(id);
      this.idsOf(missing).forEach((x) => witness.add(x));
    }
    if (endorsed !== 0 && rules.length === 0 && minReds(ws, endorsed | t) >= 1) rules.push('R-OVER');
    return { rules, witness: [...witness] };
  }

  /** R-TRUST：隊上的 m（不是 S）是好人時一定是好人、卻沒進隊的人（隊上另外有不是那些鐵藍的人）。已經是 S 的鐵藍的算 R-BLUE。 */
  private trustMisses(seat: string, team: readonly string[]): { id: string; missing: number }[] {
    const ws = this.subjective(seat);
    const self = this.bit(seat);
    const t = this.mask(team);
    const blue = this.full & ~masksOf(ws, this.full).or;
    const out: { id: string; missing: number }[] = [];
    for (const id of team) {
      const mb = this.bit(id);
      if (mb === 0 || mb === self) continue;
      const wm = ws.filter((w) => (w & mb) === 0);
      if (wm.length === 0) continue; // m 對 S 是鐵紅：R-RED
      const blueM = this.full & ~masksOf(wm, this.full).or;
      const missing = blueM & ~t & ~self & ~blue;
      if (missing !== 0 && (t & ~blueM) !== 0) out.push({ id, missing });
    }
    return out;
  }

  /**
   * R-TRUST 不是只靠湖中線說好的那一句：m 說好的人（沿著湖中線）沒進隊，就是 R-CHAIN 同一件事（持湖者是好人 → 他說好的人是好人），
   * 不能換個名字算成另一條證據。
   */
  trustBeyondChain(seat: string, team: readonly string[]): boolean {
    const reach = (from: number): number => {
      for (let m = from; ;) {
        const next = this.declaredGood.reduce((a, p) => ((a & this.bit(p.holder)) !== 0 ? a | this.bit(p.target) : a), m);
        if (next === m) return m;
        m = next;
      }
    };
    return this.trustMisses(seat, team).some(({ id, missing }) => (missing & reach(this.bit(id))) === 0);
  }

  /** 在 S 的主觀視角，T 一定有至少 `need` 個紅。 */
  certainReds(seat: string, team: readonly string[], need: number): boolean {
    const ws = this.subjective(seat);
    return ws.length > 0 && minReds(ws, this.mask(team)) >= need;
  }

  /** S 贊成 T 違反的規則（`endorsed` 同 `teamRules`；V-OVER 只看外白：S 不在隊上）。 */
  voteRules(seat: string, team: readonly string[], endorsed = 0): VoteRead {
    return remembered(this.voteReads, `${seat}|${team.join(',')}|${endorsed}`, () => this.readVote(seat, team, endorsed));
  }

  private readVote(seat: string, team: readonly string[], endorsed: number): VoteRead {
    const ws = this.subjective(seat);
    if (ws.length === 0) return { rules: [], witness: [] };
    const t = this.mask(team);
    const m = masksOf(ws, this.full);
    const red = t & m.and;
    if (red !== 0) return { rules: ['V-RED'], witness: this.idsOf(red) };
    if (minReds(ws, t) >= 1) return { rules: ['V-CERT'], witness: [] };
    if (endorsed !== 0 && (t & this.bit(seat)) === 0 && minReds(ws, endorsed | t) >= 1) return { rules: ['V-OVER'], witness: this.idsOf(endorsed & ~t) };
    return { rules: [], witness: [] };
  }

  /** 持湖者 S 湖 target（`returnSpot` = 上一湖說 S 壞：還湖）違反的規則。 */
  lakeTargetRules(seat: string, target: string, returnSpot: boolean): IronLakeRule[] {
    const ws = this.subjective(seat);
    if (ws.length === 0) return [];
    const m = masksOf(ws, this.full);
    const b = this.bit(target);
    if (b === 0) return [];
    if ((m.and & b) !== 0) return ['L-RED'];
    if ((m.or & b) === 0 && !returnSpot) return ['L-BLUE'];
    return [];
  }

  /** 持湖者 S 宣告 target 是 claim 違反的規則。 */
  declareRules(seat: string, target: string, claim: 'good' | 'evil' | 'none' | undefined): IronLakeRule[] {
    if (claim !== 'good' && claim !== 'evil') return [];
    const ws = this.subjective(seat);
    if (ws.length === 0) return [];
    const m = masksOf(ws, this.full);
    const b = this.bit(target);
    if (b === 0) return [];
    if (claim === 'good' && (m.and & b) !== 0) return ['L-DECL'];
    if (claim === 'evil' && (m.or & b) === 0) return ['L-DECL'];
    return [];
  }
}

/** 保護局的例外：隊上確定的紅（`seat` 的視角）不到需要的失敗張數 → 派隊、投票的規則只當閘門。 */
function protectSoft(view: IronView, seat: string, team: readonly string[] | undefined, fails: number, rules: readonly IronRule[]): boolean {
  return team !== undefined && fails >= 2 && rules.every((r) => PROTECT_SOFT.has(r)) && !view.certainReds(seat, team, fails);
}

/** 還湖：上一湖說 holder 壞。 */
function returnSpot(lakes: readonly LakePublicRecord[], k: number, holder: string): boolean {
  const prev = k > 0 ? lakes[k - 1] : undefined;
  return !!prev && prev.declaredClaim === 'evil' && prev.targetId === holder;
}

// ── 讀 ──────────────────────────────────────────────────────────

/** 一個動作一把鑰匙（不放規則名字：前面的讀法作廢之後重讀，同一個動作的主規則會換名字，作廢要跟著動作走）。 */
const key = (v: Pick<IronViolation, 'seat' | 'kind' | 'at'>): string => `${v.seat}|${v.kind}|${v.at}`;

interface Scan {
  violations: IronViolation[];
  required: number;
  conflict: IronConflict | null;
  view: IronView;
  base: Base;
  /** 每一個可以當事實的讀法：誰（遮罩）、做了什麼（`actOf`）。 */
  acts: [number, string][];
}

/** 讓位的讀法：座位（遮罩），和他們做過的動作（別人做一模一樣的動作也讓位）。 */
interface Soft { seats: number; acts: ReadonlySet<string> }

/** 做了什麼，不管是誰做的：同一局派同一支隊、在隊上（或隊外）贊成同一支隊。湖每次都不一樣，不比。 */
const actOf = (v: Pick<IronViolation, 'seat' | 'kind' | 'round' | 'lake'>, team: readonly string[] = []): string =>
  (v.kind === 'lake' ? `lake|${v.lake}` : `${v.kind}|${v.round}|${v.kind === 'vote' && team.includes(v.seat) ? 'on' : ''}|${[...team].sort().join(',')}`);

/**
 * 同一段任務與湖：確定層的世界、每一組「讀出來的鐵紅」的視角只做一次。每多一次提議、每一個觀察者都會把整段紀錄從頭讀一遍，
 * 讀到的都是同一批視角（`IronView` 記得自己答過的規則）。
 */
interface FactsRead { bases: Map<string, Base>; views: Map<string, IronView> }
const readByFacts = new WeakMap<PublicFacts, FactsRead>();
function factsReadOf(h: IronHistory): FactsRead {
  const facts = publicFactsOf(h);
  let r = readByFacts.get(facts);
  if (!r) { r = { bases: new Map(), views: new Map() }; readByFacts.set(facts, r); }
  return r;
}

class Reader {
  readonly h: IronHistory;
  readonly ids: readonly string[];
  readonly evs: Ev[];
  readonly quests: QuestRecord[];
  readonly lakes: LakePublicRecord[];
  private readonly shared: FactsRead;

  readonly conventions: boolean;
  readonly facts: OwnFacts;
  readonly lean: boolean;
  private readonly belief: IronReadOptions['belief'];

  constructor(h: IronHistory, opts: Readonly<IronReadOptions> = {}, pending?: Pending) {
    this.h = h;
    this.conventions = opts.conventions === true;
    this.lean = opts.lean === true;
    this.belief = opts.belief;
    const mask = (ids: readonly string[] | undefined): number => (ids ?? []).reduce((m, id) => { const i = h.allPlayerIds.indexOf(id); return i < 0 ? m : m | (1 << i); }, 0);
    this.facts = { good: mask(opts.knownGood), red: mask(opts.knownRed), one: mask(opts.oneRed) };
    this.ids = h.allPlayerIds;
    this.evs = events(h, pending);
    this.quests = sortedQuests(h);
    this.lakes = h.lakeHistory ?? [];
    this.shared = factsReadOf(h);
  }

  /**
   * 確定層的世界。`own` = 再加上讀的人自己的內建資訊（`knownGood` 等）：只用來判斷讀法能不能當成事實（和確定層一致嗎）、回溯、最後的狀態；
   * 讀別人的主觀視角（有沒有違反）一律用公開的（別人不知道讀的人的內建資訊——否則沒派自己的隊長全都會被讀成 R-BLUE）。
   */
  base(quests: number, lakes: number, dropLake?: number, own = false): Base {
    const facts = own ? this.facts : NO_FACTS;
    return remembered(this.shared.bases, `${quests}|${lakes}|${dropLake ?? ''}|${factsKey(facts)}|${this.conventions ? 1 : 0}`,
      () => baseWorlds(this.h, this.quests.slice(0, quests), this.lakes.slice(0, lakes), dropLake, this.conventions, facts));
  }

  viewAt(quests: number, lakes: number, required: number): IronView {
    return remembered(this.shared.views, `${quests}|${lakes}|${required}|${this.conventions ? 1 : 0}`, () => {
      const ws = this.base(quests, lakes).worlds.filter((w) => (w & required) === required);
      const good = this.lakes.slice(0, lakes).filter((l) => l.declaredClaim === 'good').map((l) => ({ holder: l.holderId, target: l.targetId }));
      return new IronView(this.ids, ws, good);
    });
  }

  /** 這些人都是紅，和確定層（含讀的人自己的內建資訊）對得起來嗎。 */
  private fits(quests: number, lakes: number, reds: number): boolean {
    return this.base(quests, lakes, undefined, true).worlds.some((w) => (w & reds) === reds);
  }

  /**
   * 不靠別人的讀法（`plain` = 只看公開的任務和湖）就違反的規則，取第一條；沒有 → undefined（連坐）。比的是「有沒有違反」，不是主規則的名字：
   * 隊上先有人被讀成鐵紅之後，主規則會從 R-CERT 變成 R-RED，但那一隊本來就一定有紅，還是直接讀。
   * R-CHAIN 排最後：同一個動作有別條規則成立時，用那一條。
   */
  private directRule(seat: string, plain: IronView, rules: readonly IronRule[], fails: number, team?: readonly string[]): IronRule | undefined {
    if (protectSoft(plain, seat, team, fails, rules)) return undefined;
    const iron = rules.filter((x) => !IRON_GATE_ONLY.has(x));
    return iron.find((x) => x !== 'R-CHAIN' && (x !== 'R-TRUST' || !iron.includes('R-CHAIN') || plain.trustBeyondChain(seat, team ?? []))) ?? iron[0];
  }

  /**
   * 一次違反算什麼：exposed = 早就是鐵紅；gate = 只當閘門；lean = 偏紅（`lean` 開著時的連坐讀、R-CHAIN、
   * 說不出誰是紅的隊內白）；read = 可以當事實。`act.rules` = 含已經讀出來的鐵紅時的違反；`again` = 換一個視角再看一次。`rule` = 這個讀法的主規則。
   */
  private classify(
    act: Readonly<Pick<IronViolation, 'seat' | 'kind' | 'round'> & { rules: readonly IronRule[]; team?: readonly string[] }>,
    q: number, l: number, required: number, again: (v: IronView) => readonly IronRule[],
  ): { kind: 'exposed' | 'gate' | 'lean' | 'read'; cascade: boolean; rule: IronRule } {
    const { seat, team, rules } = act;
    const view = this.viewAt(q, l, required);
    const fails = AVALON_CONFIG[this.h.playerCount]?.questFailsRequired[act.round - 1] ?? 1;
    const plain = this.viewAt(q, l, 0);
    const direct = this.directRule(seat, plain, again(plain), fails, team);
    const cascade = required !== 0 && direct === undefined;
    // R-CHAIN 旁邊另有公開成立的規則 → 記那一條；公開只有 R-CHAIN 成立 → 記 R-CHAIN（偏紅）。其他照原本的主規則。
    const rule = direct !== undefined && (direct === 'R-CHAIN' || rules[0] === 'R-CHAIN') ? direct : rules[0];
    if (view.exposed(seat)) return { kind: 'exposed', cascade, rule };
    if (rules.every((x) => IRON_GATE_ONLY.has(x)) || protectSoft(view, seat, team, fails, rules)) return { kind: 'gate', cascade, rule };
    // 隊內白是預設票，不等於同意這一隊（wiki-148）：隊上一定有紅、但說不出是誰（V-CERT）時，真人命中率約五成（比修正四的 60～70% 還低），算偏紅。
    // 指得出是誰（V-RED，例：自己坐過的兩張失敗）、在隊外贊成照舊是鐵的。自己要不要投白不看這裡，照舊由閘門管。
    const defaultInner = direct === 'V-CERT' && (team ?? []).includes(seat);
    return { kind: this.lean && (cascade || rule === 'R-CHAIN' || defaultInner) ? 'lean' : 'read', cascade, rule };
  }

  private bit(id: string): number {
    const i = this.ids.indexOf(id);
    return i < 0 ? 0 : 1 << i;
  }

  /** 拿掉哪一條讀法（或哪一湖的 A0）就有世界。 */
  private culprits(applied: readonly IronViolation[], extra: number, quests: number, lakes: number): { reads: string[]; lakes: number[] } {
    const ok = (req: number, ws: readonly number[]): boolean => ws.some((w) => (w & req) === req);
    const all = applied.reduce((m, v) => m | this.bit(v.seat), 0) | extra;
    const base = this.base(quests, lakes, undefined, true).worlds;
    const reads = applied.filter((v) => {
      const without = applied.filter((u) => u !== v).reduce((m, u) => m | this.bit(u.seat), 0) | extra;
      return without !== all && ok(without, base);
    }).map(key);
    const lakeC: number[] = [];
    for (let k = 0; k < lakes; k++) {
      const l = this.lakes[k];
      if (l.declaredClaim !== 'good' && l.declaredClaim !== 'evil') continue;
      if (ok(all, this.base(quests, lakes, k, true).worlds)) lakeC.push(k);
    }
    return { reads, lakes: lakeC };
  }

  /** `soft` 的讀法照樣記錄，不當成事實。 */
  private scan(banned: ReadonlySet<string>, soft: Soft): Scan {
    const violations: IronViolation[] = [];
    const acts: [number, string][] = [];
    let required = 0;
    const applied: IronViolation[] = [];
    const add = (
      v0: Omit<IronViolation, 'status' | 'cascade'>,
      q: number,
      l: number,
      recheck: (view: IronView) => readonly IronRule[],
      team?: readonly string[],
    ): IronConflict | null => {
      const b = this.bit(v0.seat);
      const c0 = this.classify({ ...v0, team }, q, l, required, recheck);
      const v: Omit<IronViolation, 'status'> = { ...v0, rule: c0.rule, rules: [c0.rule, ...v0.rules.filter((x) => x !== c0.rule)], cascade: c0.cascade };
      if (c0.kind === 'exposed' || c0.kind === 'gate') { violations.push({ ...v, status: c0.kind }); return null; }
      if (banned.has(key(v))) { violations.push({ ...v, status: 'disputed' }); return null; }
      // 連坐讀、R-CHAIN、說不出誰是紅的隊內白：偏紅，不當成事實（和確定層矛盾的照樣作廢）
      if (c0.kind === 'lean') {
        violations.push({ ...v, status: this.fits(q, l, required | b) ? 'lean' : 'disputed' });
        return null;
      }
      const act = actOf(v, team);
      acts.push([b, act]);
      if ((soft.seats & b) !== 0 || soft.acts.has(act)) { violations.push({ ...v, status: 'yield' }); return null; }
      const next = required | b;
      if (this.fits(q, l, next)) {
        required = next;
        const full: IronViolation = { ...v, status: 'applied' };
        violations.push(full);
        applied.push(full);
        return null;
      }
      const c = this.culprits(applied, b, q, l);
      return { trigger: key(v), culprits: c.reads, lakeCulprits: c.lakes, at: v.at };
    };
    const endorsed = new Map<string, number>();
    let endorsedRound = 0;
    const endorse = (id: string, team: readonly string[]): void => {
      endorsed.set(id, (endorsed.get(id) ?? this.bit(id)) | team.reduce((m, x) => m | this.bit(x), 0));
    };
    for (const ev of this.evs) {
      const q = ev.quests;
      const l = ev.lakes;
      if (ev.round !== endorsedRound) { endorsed.clear(); endorsedRound = ev.round; }
      // 新的任務／湖結果和既有的讀法矛盾
      if (required !== 0 && !this.fits(q, l, required)) {
        const c = this.culprits(applied, 0, q, l);
        return { violations, required, conflict: { trigger: null, culprits: c.reads.length > 0 ? c.reads : applied.map(key), lakeCulprits: c.lakes, at: ev.at }, view: this.viewAt(q, l, 0), base: this.base(q, l), acts };
      }
      const view = this.viewAt(q, l, required);
      if (view.worlds.length === 0) continue;
      if (ev.kind === 'propose') {
        const r = view.teamRules(ev.actor, ev.team ?? [], endorsed.get(ev.actor) ?? 0);
        endorse(ev.actor, ev.team ?? []);
        if (r.rules.length > 0) {
          const team = ev.team ?? [];
          const c = add({ seat: ev.actor, rule: r.rules[0], rules: [...r.rules], kind: 'propose', round: ev.round, attempt: ev.attempt, witness: [...r.witness], at: ev.at }, q, l,
            (v0) => v0.teamRules(ev.actor, team).rules, team);
          if (c) return { violations, required, conflict: c, view, base: this.base(q, l), acts };
        }
      } else if (ev.kind === 'vote') {
        // 隊長這一次提議的讀法已經先算（投票的人看得到）；同一次投票大家同時投，用同一個視角。
        const approvers = this.ids.filter((id) => ev.votes?.[id] === true);
        const offTeam = approvers.filter((id) => !(ev.team ?? []).includes(id));
        const before = new Map(approvers.map((id) => [id, endorsed.get(id) ?? 0] as const));
        for (const id of offTeam) endorse(id, ev.team ?? []);
        for (const id of approvers) {
          const r = view.voteRules(id, ev.team ?? [], before.get(id) ?? 0);
          if (r.rules.length === 0) continue;
          const team = ev.team ?? [];
          const c = add({ seat: id, rule: r.rules[0], rules: [...r.rules], kind: 'vote', round: ev.round, attempt: ev.attempt, witness: [...r.witness], at: ev.at }, q, l,
            (v0) => v0.voteRules(id, team).rules, team);
          if (c) return { violations, required, conflict: c, view, base: this.base(q, l), acts };
        }
      } else if (ev.kind === 'lake' && ev.target !== undefined && ev.lake !== undefined) {
        const back = returnSpot(this.lakes, ev.lake, ev.actor);
        const target = ev.target;
        const lakeRules = (v0: IronView): IronLakeRule[] => [...v0.lakeTargetRules(ev.actor, target, back), ...v0.declareRules(ev.actor, target, ev.claim)];
        const rules = lakeRules(view);
        if (rules.length > 0) {
          const c = add({ seat: ev.actor, rule: rules[0], rules, kind: 'lake', round: ev.round, lake: ev.lake, witness: [ev.target], at: ev.at }, q, l, lakeRules);
          if (c) return { violations, required, conflict: c, view, base: this.base(q, l), acts };
        }
      }
    }
    const end = this.base(this.quests.length, this.lakes.length);
    return { violations, required, conflict: null, view: this.viewAt(this.quests.length, this.lakes.length, required), base: end, acts };
  }

  /** 讀完整段紀錄，讀法互相矛盾就回溯。 */
  private settle(soft: Soft): { s: Scan; conflicts: IronConflict[] } {
    const banned = new Set<string>();
    const conflicts: IronConflict[] = [];
    let s = this.scan(banned, soft);
    for (let guard = 0; s.conflict && guard < 64; guard++) {
      conflicts.push(s.conflict);
      const before = banned.size;
      if (s.conflict.trigger) banned.add(s.conflict.trigger);
      for (const c of s.conflict.culprits) banned.add(c);
      if (banned.size === before) break;
      s = this.scan(banned, soft);
    }
    return { s, conflicts };
  }

  /**
   * 讀出來的鐵紅裡，和讀的人的後驗搭不上的座位（遮罩）：找最小的幾組「合起來幾乎不可能都是紅」，每一組整組讓位；不在任何一組裡的照舊是鐵的。
   * 只看是哪些座位，不看座位順序和誰先做。
   */
  private clash(required: number): number {
    if (!this.belief || required === 0) return 0;
    const small = (m: number): boolean => { const p = this.belief!.together(this.ids.filter((_, i) => (m & (1 << i)) !== 0)); return p !== null && p < READS_OVERLAP_MIN; };
    if (!small(required)) return 0; // 整組搭得上，每一部分也搭得上
    const subsets: number[] = [];
    for (let m = required; m !== 0; m = (m - 1) & required) subsets.push(m);
    const minimal: number[] = [];
    for (const m of subsets.sort((a, b) => popcount(a) - popcount(b))) if (!minimal.some((x) => (m & x) === x) && small(m)) minimal.push(m);
    return minimal.reduce((a, m) => a | m, 0);
  }

  /**
   * 讀法 → 讓位 → 從頭再讀（有人讓位之後，別人的動作可能不再是「早就是鐵紅」），到沒有人要讓位為止。
   * 讓位的人做過的動作，別人一模一樣做了也一起讓位：同一個動作，不能在這一家是「好人也會做」、在那一家是鐵證。
   */
  read(): { s: Scan; conflicts: IronConflict[] } {
    let soft: Soft = { seats: 0, acts: new Set() };
    for (;;) {
      const r = this.settle(soft);
      const seats = soft.seats | this.clash(r.s.required);
      const acts = new Set([...soft.acts, ...r.s.acts.filter(([b]) => (seats & b) !== 0).map(([, a]) => a)]);
      if (seats === soft.seats && acts.size === soft.acts.size) return r;
      soft = { seats, acts };
    }
  }
}

/**
 * 讀整段公開紀錄：每一家的鐵紅／鐵藍狀態、原因、每一次違反、回溯的矛盾。
 * 給共識層（PR #410）與網站用；百科AI 的動作閘門（`IronGate.ts`）用同一套規則。
 */
export function ironRead(h: IronHistory, opts: Readonly<IronReadOptions> = {}, pending?: Pending): IronReadResult {
  const reader = new Reader(h, opts, pending);
  const { s, conflicts } = reader.read();
  const ids = h.allPlayerIds;
  // 最後的狀態：確定層（含讀的人自己的內建資訊）∩ 讀出來的鐵紅；沒有內建資訊時和公開的一樣
  const own = noFacts(reader.facts) ? s.base : reader.base(reader.quests.length, reader.lakes.length, undefined, true);
  const view = noFacts(reader.facts) ? s.view : new IronView(ids, own.worlds.filter((w) => (w & s.required) === s.required), []);
  const m = masksOf(view.worlds, view.full);
  const pub = masksOf(own.worlds, view.full);
  const seats: Record<string, IronSeatState> = {};
  for (const id of ids) {
    const b = view.bit(id);
    const reads = s.violations.filter((v) => v.seat === id && v.status === 'applied');
    let status: IronSeatState['status'] = 'open';
    if (view.worlds.length > 0 && (m.and & b) !== 0) status = 'red';
    else if (view.worlds.length > 0 && (m.or & b) === 0) status = 'blue';
    const reasons: IronReason[] = reads.map((v) => ({ kind: 'read', rule: v.rule, round: v.round, attempt: v.attempt }));
    if (status !== 'open' && reads.length === 0) {
      const publicSame = status === 'red' ? (pub.and & b) !== 0 : (pub.or & b) === 0;
      reasons.push({ kind: publicSame && own.worlds.length > 0 ? 'public' : 'cascade' });
    }
    seats[id] = { status, reasons };
  }
  return {
    seats,
    violations: s.violations,
    conflicts,
    readRed: view.idsOf(s.required),
    worlds: view.worlds.length,
    l1Empty: own.l1Empty,
  };
}

// ── 給決策用：現在這個時間點的視角 ────────────────────────────────

const stateCache = new Map<string, number>();
const STATE_CACHE_MAX = 4000;

function historyKey(h: IronHistory): string {
  const v = h.voteHistory.map((x) => `${x.round}.${x.attempt}.${x.leader}.${x.team.join(',')}.${h.allPlayerIds.map((id) => (x.votes[id] === undefined ? '-' : x.votes[id] ? 1 : 0)).join('')}`).join(';');
  const q = h.questHistory.map((x) => `${x.round}.${x.team.join(',')}.${x.failCount ?? 0}`).join(';');
  const l = (h.lakeHistory ?? []).map((x) => `${x.round}.${x.holderId}.${x.targetId}.${x.declaredClaim}`).join(';');
  return `${h.allPlayerIds.join(',')}#${h.playerCount}#${h.evilCount ?? ''}#${v}#${q}#${l}`;
}

/** 讀出來、當成事實的鐵紅（遮罩，照 `allPlayerIds`），快取。`opts` 是讀的人的那一把尺（`viewerOptions`）。 */
function readRequired(h: IronHistory, opts: Readonly<IronReadOptions>, pending?: Pending): number {
  const k = `${historyKey(h)}#${optionsKey(opts)}#${pending ? `${pending.round}.${pending.attempt}.${pending.leader}.${pending.team.join(',')}` : ''}`;
  const hit = stateCache.get(k);
  if (hit !== undefined) return hit;
  const r = ironRead(h, opts, pending);
  const ids = h.allPlayerIds;
  const required = r.readRed.reduce((m, id) => m | (1 << ids.indexOf(id)), 0);
  if (stateCache.size >= STATE_CACHE_MAX) stateCache.clear();
  stateCache.set(k, required);
  return required;
}

const optionsKey = (o: Readonly<IronReadOptions>): string => `${[o.knownGood, o.knownRed, o.oneRed].map((x) => (x ?? []).join(',')).join('/')}/${o.belief?.key ?? ''}`;

/** 紅方已經兩敗：再開一紅就輸，能力者不用再藏。 */
const lastStand = (obs: PlayerObservation): boolean => (obs.questResults ?? []).filter((r) => r === 'fail').length >= 2;

/**
 * 梅林看得到的紅（別的角色沒有；自我對打給派西的 `knownEvils` 是兩根拇指，不能當成紅）。紅方兩敗以前不用：不然同一個座位的忠臣不能派、不能贊成的隊，
 * 梅林的閘門會放行，等於把視野露出來。
 */
const seenReds = (obs: PlayerObservation): string[] => (obs.myRole === 'merlin' && lastStand(obs) ? [...obs.knownEvils] : []);

/**
 * 讀的人的那一把尺：連坐讀、R-CHAIN 只算偏紅（站長 12/05 修正四），說不出誰是紅的隊內白也是，內建資訊最優先——好人陣營的觀察者，自己一定是好人，再加上自己的確定層
 * （任務＋湖＋自己湖到的結果＋派西的拇指、梅林的視野，不用 A1／A2 慣例）證明的好人和紅。內建資訊只決定哪些讀法算數（對不起來的作廢），不當成自己的違反；
 * 梅林要不要藏由前面的層決定（`rules488`、忠臣視角挑隊），共識層給的也是忠臣視角的複本。紅方看的是第三方的公開讀法。
 * 共識層（`ironInterface.ts`）和動作閘門（`ironViewNow`）用同一份。
 */
export function viewerOptions(obs: PlayerObservation): IronReadOptions {
  // 後驗也照同一個界線：兩敗以前，梅林、派西用同一個座位的忠臣看得到的；紅方用第三方的
  const eyes = beliefViewOf(obs, lastStand(obs));
  const belief = {
    key: JSON.stringify([eyes.myPlayerId, eyes.myRole, eyes.knownEvils, eyes.knownWizards, eyes.myLakeResults, eyes.lobbyRoles]),
    together: (reds: readonly string[]): number | null => seatRedsTogether(eyes, reds),
  };
  if (obs.myTeam !== 'good') return { lean: true, belief };
  const thumbs = obs.myRole === 'percival' ? [...new Set(obs.knownWizards ?? [])] : [];
  const src = { ...obs, knownEvils: seenReds(obs), knownWizards: thumbs };
  const at = { self: 'own', sight: true, ownLakeResults: true, conventions: false } as const;
  let ws = enumerateWorlds(src, { ...at, lakes: true });
  if (ws.length === 0) ws = enumerateWorlds(src, { ...at, lakes: false });
  const ids = obs.allPlayerIds;
  const m = masksOf(ws, (1 << ids.length) - 1);
  return {
    lean: true,
    knownGood: ids.filter((id, i) => id === obs.myPlayerId || (m.n > 0 && (m.or & (1 << i)) === 0)),
    knownRed: ids.filter((_, i) => (m.and & (1 << i)) !== 0),
    oneRed: thumbs.length === 2 ? thumbs : [],
    belief,
  };
}

/**
 * 現在（`obs` 的公開紀錄之後）的視角：公開確定層＋到目前為止讀出來、可以當事實的鐵紅（`viewerOptions`）。投票時（`obs.proposedTeam` 有值、
 * `gamePhase === 'team_vote'`）也先算這一次提議的隊長讀法——投票的人看得到。
 */
export function ironViewNow(obs: PlayerObservation): IronView {
  // 只看公開紀錄（和正在投票的那一次提議）＋讀的人的內建資訊：同一個時刻、同一個座位，決策的每一層問到的是同一個視角，只算一次。
  const rec = publicRecordOf(obs);
  let views = nowViews.get(rec);
  if (!views) { views = new Map(); nowViews.set(rec, views); }
  const voting = obs.gamePhase === 'team_vote' && obs.currentLeader ? obs.proposedTeam ?? [] : [];
  const who = obs.myTeam !== 'good' ? '' : JSON.stringify([obs.myPlayerId, seenReds(obs), obs.myRole === 'percival' ? obs.knownWizards ?? [] : [], obs.myLakeResults ?? []]);
  const k = `${who}#${voting.length > 0 ? `${obs.currentLeader}|${obs.currentRound ?? 1}|${voting.join(',')}` : ''}`;
  let view = views.get(k);
  if (!view) { view = viewNow(obs); views.set(k, view); }
  return view;
}

const nowViews = new WeakMap<PublicRecord, Map<string, IronView>>();

function viewNow(obs: PlayerObservation): IronView {
  // 正在投票的這一隊接在紀錄後面：隊長的讀法和讀歷史走同一條路，矛盾時也是一起作廢，不是只丟掉現在這一個。
  const team = obs.proposedTeam ?? [];
  const pending: Pending | undefined = obs.gamePhase === 'team_vote' && team.length > 0 && obs.currentLeader
    ? { leader: obs.currentLeader, team, round: obs.currentRound ?? 1, attempt: (obs.failCount ?? 0) + 1 } : undefined;
  // 後驗也要看到這一隊。這一局的任務已經出結果（自我對打挑湖的時候，桌上還留著剛出完的那一隊）→ 它早就在紀錄裡，不重複算。
  const fresh = pending && !obs.questHistory.some((q) => q.round === pending.round);
  const opts = viewerOptions(fresh
    ? { ...obs, voteHistory: [...obs.voteHistory, { round: pending.round, attempt: pending.attempt, leader: pending.leader, team: [...team], approved: false, votes: {} }] }
    : obs);
  const reader = new Reader(obs, opts);
  const quests = reader.quests.length;
  const lakes = reader.lakes.length;
  const view = reader.viewAt(quests, lakes, readRequired(obs, opts, pending));
  return view.worlds.length > 0 ? view : reader.viewAt(quests, lakes, 0);
}

/** 這一局（`round`）需要的失敗張數。 */
export function failsRequiredOf(obs: Pick<PlayerObservation, 'playerCount'>, round: number): number {
  return AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
}

export type { VoteRecord };

/**
 * `seat` 這一局到目前為止認定是好人的人（遮罩，照 `allPlayerIds`）：自己＋這一局派過的隊＋外白（不在隊上卻贊成）過的隊。
 * 強制局（第 5 次）不投票，不算。R-OVER／V-OVER 用。
 */
export function endorsedThisRound(obs: Pick<PlayerObservation, 'allPlayerIds' | 'voteHistory' | 'currentRound'>, seat: string): number {
  const ids = obs.allPlayerIds;
  const bit = (id: string): number => { const i = ids.indexOf(id); return i < 0 ? 0 : 1 << i; };
  let m = bit(seat);
  for (const v of obs.voteHistory) {
    if (v.round !== (obs.currentRound ?? 1)) continue;
    const off = !v.team.includes(seat);
    if (v.leader === seat || (v.attempt < 5 && off && v.votes[seat] === true)) m |= v.team.reduce((a, id) => a | bit(id), 0);
  }
  return m;
}
