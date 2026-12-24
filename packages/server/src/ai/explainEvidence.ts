/**
 * explainEvidence — 白話理由要引用的「哪一件紀錄推動了這個判斷」（站長 2026-12-10：「我們講思維的時候不會討論到所謂的機率…都是純邏輯
 * 思維 想法」）。
 *
 * 只給白話（`plain`）用，決策路徑不呼叫。做法是「拿掉一件事重算」：
 *   - 投票、派隊、它怎麼看：好人的決定讀的是貝氏後驗（`bayesWorlds`，跟 `bayesTeamClean`／`bayesRedShare` 同一個後驗、同一組選項
 *     `bayesOptionsOf(tuning)`）。一件事＝一個任務、一個湖、一次派隊（連同那一輪的票）、某一家在某一輪的一票。拿掉那件事重算，
 *     某一家的紅方嫌疑（或「這隊有紅」）降下來最多的那件，就是推高它的那件事；升上去最多的，就是讓它放心的那件事。
 *   - 公開邏輯（`buildCertainty().minReds`）：拿掉一件事就推不出「這隊一定有紅」，那件事就是推得出來的原因。
 * 找不到夠大的變化就回 null，呼叫端寫「先保留」，不硬湊理由。
 *
 * 成本：每件事重算一次後驗（約 20～40ms）。件數有上限（`MAX_EVENTS`，任務和湖全收、派隊從最近的往前收），所以結果固定、不看時間。
 */
import type { PlayerObservation, VoteRecord } from './types';
import { bayesOptionsOf, bayesWorlds, shareOwnViewOffsets, type BayesOptions } from './belief/BayesBelief';
import { buildCertainty } from './belief/Certainty';
import { isForcedVoteRecord } from './belief/BeliefOptions';
import { failCards, missionFailed } from './missionFacts';
import type { AgentTuning } from './AgentTuning';

/** 一件可以拿掉的事。 */
export type EvidenceEvent =
  | { kind: 'quest'; round: number }
  | { kind: 'lake'; index: number }
  /** 一次派隊（隊長派的隊和那一輪所有的票）。 */
  | { kind: 'proposal'; index: number }
  /** 某一家在某一輪的那一票。 */
  | { kind: 'ballot'; index: number; voter: string };

/** 一件事拿掉之後的後驗（只留算得出來的）。 */
interface Ablated {
  ev: EvidenceEvent;
  share: Map<string, number>;
  worlds: readonly number[];
  wts: readonly number[];
  bitOf: (id: string) => number;
}

/** 變化小於這個就不算「推動」（後驗的比例，0..1）。 */
export const MIN_EFFECT = 0.02;
/** 單一票要佔整輪變化的這個比例以上，才說是「那一票」推動的。 */
const BALLOT_SHARE = 0.4;
/** 最多拿掉幾件事重算。 */
export const MAX_EVENTS = 14;

/** `BayesEvidence.steps` 分段算好的（觀察物件 → 後驗選項 → 那一份）。 */
const WARMED = new WeakMap<PlayerObservation, Map<string, BayesEvidence | null>>();

export function stripEvent(obs: PlayerObservation, ev: EvidenceEvent): PlayerObservation {
  switch (ev.kind) {
    case 'quest': {
      const keep = obs.questHistory.filter((q) => q.round !== ev.round);
      // questResults 照局數排（第 n 局在 n−1）：拿掉中間的一局不能讓後面的往前移（不然後面那幾局的結果會讀錯局），留一個空位；最後一局直接拿掉。
      const all = obs.questResults ?? [];
      const results = ev.round === all.length
        ? all.slice(0, -1)
        : all.map((r, i) => (i === ev.round - 1 ? undefined : r)) as PlayerObservation['questResults'];
      return { ...obs, questHistory: keep, questResults: results };
    }
    case 'lake': {
      const lakes = obs.lakeHistory ?? [];
      const gone = lakes[ev.index];
      const mine = gone && gone.holderId === obs.myPlayerId
        ? (obs.myLakeResults ?? []).filter((l) => !(l.round === gone.round && l.targetId === gone.targetId))
        : obs.myLakeResults;
      return { ...obs, lakeHistory: lakes.filter((_, i) => i !== ev.index), ...(obs.myLakeResults ? { myLakeResults: mine } : {}) };
    }
    case 'proposal':
      return { ...obs, voteHistory: obs.voteHistory.filter((_, i) => i !== ev.index) };
    case 'ballot':
      return {
        ...obs,
        voteHistory: obs.voteHistory.map((v, i) => {
          if (i !== ev.index) return v;
          const votes = { ...v.votes };
          delete votes[ev.voter];
          return { ...v, votes };
        }),
      };
  }
}

/** 可以拿掉的事：任務、湖全收；派隊從最近的往前收，總數到 `MAX_EVENTS` 為止（強制局沒有投票，不收）。 */
export function listEvents(obs: PlayerObservation): EvidenceEvent[] {
  const out: EvidenceEvent[] = [];
  for (const q of obs.questHistory) out.push({ kind: 'quest', round: q.round });
  (obs.lakeHistory ?? []).forEach((l, i) => { if (l.declaredClaim !== 'none' || l.holderId === obs.myPlayerId) out.push({ kind: 'lake', index: i }); });
  for (let i = obs.voteHistory.length - 1; i >= 0 && out.length < MAX_EVENTS; i--) {
    if (!isForcedVoteRecord(obs.voteHistory[i])) out.push({ kind: 'proposal', index: i });
  }
  return out.slice(0, MAX_EVENTS);
}

function shareOf(worlds: readonly number[], wts: readonly number[], bitOf: (id: string) => number, ids: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const id of ids) {
    const b = bitOf(id);
    let s = 0;
    worlds.forEach((w, i) => { if (w & b) s += wts[i]; });
    out.set(id, s);
  }
  return out;
}

function popcount(x: number): number {
  let c = 0;
  while (x) { x &= x - 1; c++; }
  return c;
}

/**
 * 後驗裡「這隊至少 `minReds` 個紅」的份量。`minReds` 照那一票實際讀的量：一般是 1（`bayesTeamClean`＝沒有紅），第 4 局要兩張失敗、
 * 讀「隊上的紅 ≥ 2」（`bayesTeamRedsBelow(…, 2)`）的時候是 2。
 */
function dirtyOf(a: Pick<Ablated, 'worlds' | 'wts' | 'bitOf'>, team: readonly string[], minReds = 1): number {
  let mask = 0;
  for (const id of team) mask |= a.bitOf(id);
  let s = 0;
  let tot = 0;
  a.worlds.forEach((w, i) => { tot += a.wts[i]; if (popcount(w & mask) >= minReds) s += a.wts[i]; });
  return tot > 0 ? s / tot : 0;
}

/**
 * 這件事有沒有牽涉到 `id` 這一家（白話能寫成「他…」的事）：他在那次任務的隊上、或那次任務失敗而他不在隊上、他湖人或被湖、
 * 他當隊長或在那一隊上、他投的那一票。別人湖別人、別人的票不算。
 */
export function involves(obs: PlayerObservation, ev: EvidenceEvent, id: string): boolean {
  switch (ev.kind) {
    case 'quest': {
      const q = obs.questHistory.find((x) => x.round === ev.round);
      return !!q && (q.team.includes(id) || missionFailed(q));
    }
    case 'lake': {
      const l = (obs.lakeHistory ?? [])[ev.index];
      return !!l && (l.holderId === id || l.targetId === id);
    }
    case 'proposal': {
      const v = obs.voteHistory[ev.index];
      return !!v && (v.leader === id || v.team.includes(id) || v.votes[id] !== undefined);
    }
    case 'ballot': return ev.voter === id;
  }
}

/** 某一件事推了多少：正的＝這件事讓那個量變大（拿掉它就變小）。 */
export interface Driver {
  ev: EvidenceEvent;
  effect: number;
}

/**
 * 一個座位在一個時點、用它做決定的那一組貝氏選項讀出來的東西，加上「拿掉一件事」的重算。
 * 只算好人的視角（紅方的決定不讀這個後驗）。
 */
export class BayesEvidence {
  readonly obs: PlayerObservation;
  readonly opts: BayesOptions;
  readonly full: Ablated;
  /** 已經算好的「拿掉一件事」（照 `events` 的順序，算不出來的不列）。 */
  private readonly ablated: Ablated[] = [];
  private events: EvidenceEvent[] | null = null;
  private nextEvent = 0;
  private readonly extra = new Map<string, Ablated | null>();

  private constructor(obs: PlayerObservation, opts: BayesOptions, full: Ablated) {
    this.obs = obs;
    this.opts = opts;
    this.full = full;
  }

  /** 後驗沒有世界（紀錄矛盾）或算不出來時 null。 */
  static of(obs: PlayerObservation, tuning: Readonly<Partial<AgentTuning>>): BayesEvidence | null {
    try {
      return BayesEvidence.withOpts(obs, bayesOptionsOf(tuning));
    } catch {
      return null;
    }
  }

  /**
   * 指定後驗選項（某一票讀的不是 `bayesOptionsOf(tuning)` 的時候，例如第 4 局的角色混合讀法）。
   * 這個觀察先用 `evidenceSteps` 分段算過的話，直接拿那一份（含已經算好的「拿掉一件事」）。
   */
  static withOpts(obs: PlayerObservation, opts: BayesOptions): BayesEvidence | null {
    const key = JSON.stringify(opts);
    const warm = WARMED.get(obs);
    if (warm?.has(key)) return warm.get(key) ?? null;
    try {
      const full = BayesEvidence.run(obs, opts, { kind: 'proposal', index: -1 });
      return full ? new BayesEvidence(obs, opts, full) : null;
    } catch {
      return null;
    }
  }

  /**
   * 分段算：先算整個後驗，再一次拿掉一件事（每一步一次後驗），步與步之間呼叫端可以讓出 CPU。
   * 算好的存在這個觀察物件上（WeakMap，觀察物件不在了就跟著不在），之後同一個觀察物件的 `of`／`withOpts` 直接用。
   * 只給不會再被改的觀察（練習局出手當下複製的那一份；GameServer.preparePracticeTrace）。
   */
  static *steps(obs: PlayerObservation, tuning: Readonly<Partial<AgentTuning>>): Generator<void, void, void> {
    let opts: BayesOptions;
    try { opts = bayesOptionsOf(tuning); } catch { return; }
    yield* BayesEvidence.stepsWithOpts(obs, opts);
  }

  /**
   * 同 `steps`，指定後驗選項（某一票讀的不是 `bayesOptionsOf(tuning)` 的時候，例如第 4 局的角色混合讀法；#544：
   * 不先分段算好，`withOpts` 就得在一步裡把每一件事都重算完，關機前分段算的期限也管不到）。
   */
  static *stepsWithOpts(obs: PlayerObservation, opts: BayesOptions): Generator<void, void, void> {
    const key = JSON.stringify(opts);
    let warm = WARMED.get(obs);
    if (!warm) { warm = new Map(); WARMED.set(obs, warm); }
    if (!warm.has(key)) {
      warm.set(key, BayesEvidence.withOpts(obs, opts));
      yield;
    }
    const ev = warm.get(key);
    if (!ev) return;
    while (ev.step()) yield;
  }

  /** 再拿掉下一件事重算；全部算完回 false。 */
  private step(): boolean {
    this.events ??= listEvents(this.obs);
    if (this.nextEvent >= this.events.length) return false;
    const ev = this.events[this.nextEvent++];
    try {
      const a = BayesEvidence.run(this.stripped(ev), this.opts, ev);
      if (a) this.ablated.push(a);
    } catch {
      // 這件事拿掉後算不出來（例如紀錄變得矛盾）：不列入。
    }
    return true;
  }

  /**
   * 拿掉一件事的觀察，用整個觀察那一組 Round 38 `ownView` 隨機抽樣（`shareOwnViewOffsets`）：抽樣的種子是第一次派隊，第一次派隊之前是隨機抽的，
   * 不釘住的話拿掉第一次派隊（或重新複製觀察）就換一組，量到的變化有一部分是雜訊、每次算都不一樣。
   * 只釘抽樣：`keep`（自己派過的人比較放心）照拿掉後的紀錄重算，拿掉自己的一次派隊，這部分的影響照樣量得到。
   */
  private stripped(ev: EvidenceEvent): PlayerObservation {
    const s = stripEvent(this.obs, ev);
    shareOwnViewOffsets(this.obs, s, this.opts.ownView);
    return s;
  }

  private static run(obs: PlayerObservation, opts: BayesOptions, ev: EvidenceEvent): Ablated | null {
    const post = bayesWorlds(obs, opts);
    if (post.worlds.length === 0) return null;
    return { ev, worlds: post.worlds, wts: post.wts, bitOf: post.bitOf, share: shareOf(post.worlds, post.wts, post.bitOf, obs.allPlayerIds) };
  }

  private certView: ReturnType<typeof buildCertainty> | null | undefined;

  /** 公開邏輯（確定性層）在這個觀察上的結論；算不出來 null。 */
  private cert(): ReturnType<typeof buildCertainty> | null {
    if (this.certView === undefined) {
      try { this.certView = buildCertainty(this.obs); } catch { this.certView = null; }
    }
    return this.certView;
  }

  /**
   * 公開邏輯推得出這隊「一定至少 `minReds` 個紅」（'red'）或「一定不到 `minReds` 個紅」（'clean'）；推不出 null。
   * 後驗說「幾乎一定」不等於推得出來（概似也會把世界壓到幾乎沒有），只有這裡成立才標【邏輯】。
   */
  provenTeam(team: readonly string[], minReds = 1): 'red' | 'clean' | null {
    const c = this.cert();
    if (!c) return null;
    const ws = c.worlds();
    if (ws.length === 0) return null;
    const mask = c.maskOf(team);
    let lo = Number.POSITIVE_INFINITY;
    let hi = 0;
    for (const w of ws) {
      const r = popcount(w & mask);
      if (r < lo) lo = r;
      if (r > hi) hi = r;
    }
    if (lo >= minReds) return 'red';
    if (hi < minReds) return 'clean';
    return null;
  }

  /** 公開邏輯推得出 `id` 一定是紅方（'red'）或一定是好人（'good'）；推不出 null。 */
  provenSeat(id: string): 'red' | 'good' | null {
    const c = this.cert();
    if (!c) return null;
    try {
      if (c.isCertRed(id)) return 'red';
      if (c.isCertGood(id)) return 'good';
    } catch {
      return null;
    }
    return null;
  }

  /** 每一家的紅方嫌疑（自己不算）。 */
  share(id: string): number {
    return this.full.share.get(id) ?? 0;
  }

  /** 其他人照紅方嫌疑排（高的在前；同分照座位）。 */
  ranked(among?: readonly string[]): { id: string; score: number }[] {
    const ids = (among ?? this.obs.allPlayerIds).filter((id) => id !== this.obs.myPlayerId);
    const seat = (id: string): number => this.obs.allPlayerIds.indexOf(id);
    return ids.map((id) => ({ id, score: this.share(id) })).sort((a, b) => b.score - a.score || seat(a.id) - seat(b.id));
  }

  private all(): Ablated[] {
    while (this.step()) { /* 還沒分段算完的，這裡一次算完 */ }
    return this.ablated;
  }

  private one(ev: EvidenceEvent): Ablated | null {
    const k = JSON.stringify(ev);
    if (this.extra.has(k)) return this.extra.get(k) ?? null;
    let a: Ablated | null = null;
    try { a = BayesEvidence.run(this.stripped(ev), this.opts, ev); } catch { a = null; }
    this.extra.set(k, a);
    return a;
  }

  /**
   * 推動「`id` 是紅方」最多的一件事。`up` = true：推高嫌疑的；false：讓它放心的（拿掉就更可疑）。
   * 沒給 `tells` 時，讓它放心的只找牽涉到他本人的事（`involves`）：「7家 放心是因為 2家 湖了 5家」讀起來沒有道理，找不到就讓呼叫端寫「先保留」。
   * 給了 `tells`：只找說得出道理的事（推得最多的先比；「在被否決的隊上投正常票」這種拿掉會變、可是講不出為什麼的不引用）。
   * 那件事是一次派隊時，再看是不是 `id` 自己那一票就佔了大部分（是的話回傳那一票）。
   */
  seatDriver(id: string, up: boolean, tells?: (ev: EvidenceEvent) => boolean): Driver | null {
    const base = this.share(id);
    const f = (a: Ablated): number => base - (a.share.get(id) ?? 0);
    return this.best(f, up, id, tells ?? (up ? () => true : (ev) => involves(this.obs, ev, id)));
  }

  /** 推動「這隊至少 `minReds` 個紅」最多的一件事（`up`、`tells` 同上；`focus` = 一次派隊要不要換成這一家的那一票）。 */
  teamDriver(team: readonly string[], up: boolean, focus?: string, minReds = 1, tells: (ev: EvidenceEvent) => boolean = () => true): Driver | null {
    const base = dirtyOf(this.full, team, minReds);
    const f = (a: Ablated): number => base - dirtyOf(a, team, minReds);
    return this.best(f, up, focus, tells);
  }

  /** 後驗裡「這隊至少 `minReds` 個紅」的份量（0..1）。 */
  teamRedsAtLeast(team: readonly string[], minReds = 1): number {
    return dirtyOf(this.full, team, minReds);
  }

  /**
   * 這隊要有 `minReds` 個紅的話，最可能是哪幾家（隊上、自己以外；照座位）。
   * `minReds` = 1：紅方嫌疑最高的那一家；≥ 2：至少那麼多紅的世界裡，隊上紅方組合份量最大的那一組。
   */
  teamTop(team: readonly string[], minReds = 1): string[] {
    const on = this.ranked(team);
    if (on.length === 0) return [];
    if (minReds <= 1) return [on[0].id];
    const ids = on.map((r) => r.id);
    let mask = 0;
    for (const id of ids) mask |= this.full.bitOf(id);
    const wt = new Map<number, number>();
    this.full.worlds.forEach((w, i) => {
      const k = w & mask;
      if (popcount(k) >= minReds) wt.set(k, (wt.get(k) ?? 0) + this.full.wts[i]);
    });
    let best = 0;
    let bw = -1;
    for (const [k, v] of wt) if (v > bw) { best = k; bw = v; }
    if (bw <= 0) return [];
    const seat = (id: string): number => this.obs.allPlayerIds.indexOf(id);
    return ids.filter((id) => (best & this.full.bitOf(id)) !== 0).sort((a, b) => seat(a) - seat(b));
  }

  /** 推得最多、而且 `allow` 的那一件；一次派隊主要靠 `voter` 那一票時換成那一票（那一票也要 `allow`）。 */
  private best(effect: (a: Ablated) => number, up: boolean, voter: string | undefined, allow: (ev: EvidenceEvent) => boolean): Driver | null {
    const hits = this.all().map((a) => ({ ev: a.ev, effect: effect(a) })).filter((d) => (up ? d.effect : -d.effect) >= MIN_EFFECT)
      .sort((p, q) => Math.abs(q.effect) - Math.abs(p.effect));
    for (const d of hits) {
      const whole = allow(d.ev);
      // 整次派隊、那一票都不引用的，就不用再多算一次後驗。
      const vote = voter !== undefined && d.ev.kind === 'proposal' && allow({ kind: 'ballot', index: d.ev.index, voter }) ? this.refine(d, voter, effect) : null;
      if (vote) return vote;
      if (whole) return d;
    }
    return null;
  }

  /** 一次派隊的變化，如果大部分來自 `voter` 那一票，就換成那一票。 */
  private refine(d: Driver, voter: string, effect: (a: Ablated) => number): Driver | null {
    if (d.ev.kind !== 'proposal') return null;
    const v = this.obs.voteHistory[d.ev.index];
    if (!v || v.votes[voter] === undefined) return null;
    const a = this.one({ kind: 'ballot', index: d.ev.index, voter });
    if (!a) return null;
    const e = effect(a);
    return Math.sign(e) === Math.sign(d.effect) && Math.abs(e) >= BALLOT_SHARE * Math.abs(d.effect) && Math.abs(e) >= MIN_EFFECT
      ? { ev: { kind: 'ballot', index: d.ev.index, voter }, effect: e }
      : null;
  }
}

/**
 * 公開邏輯（確定性層）推得出「這隊至少 `need` 個紅」靠的是哪幾件事：拿掉那件事就推不出來。
 * 推不出來（本來就不到 `need`）回 null；沒有哪一件是少不了的回空陣列（不只一件紀錄都推得出）。
 */
export function certaintyDrivers(obs: PlayerObservation, team: readonly string[], need: number): EvidenceEvent[] | null {
  try {
    if (buildCertainty(obs).minReds(team) < need) return null;
    const out: EvidenceEvent[] = [];
    const events: EvidenceEvent[] = [
      ...obs.questHistory.map((q): EvidenceEvent => ({ kind: 'quest', round: q.round })),
      ...(obs.lakeHistory ?? []).map((_, i): EvidenceEvent => ({ kind: 'lake', index: i })),
      ...obs.voteHistory.map((_, i): EvidenceEvent => ({ kind: 'proposal', index: i })),
    ];
    for (const ev of events) {
      if (buildCertainty(stripEvent(obs, ev)).minReds(team) < need) out.push(ev);
    }
    return out;
  } catch {
    return null;
  }
}

/** 只靠 `certaintyDrivers` 列的那幾件事（其他紀錄全部拿掉）就推得出來嗎；是 = 列出來就是完整的推理，否 = 還靠別的（例：兩件事任一件都行）。 */
export function driversSuffice(obs: PlayerObservation, team: readonly string[], need: number, by: readonly EvidenceEvent[]): boolean {
  if (by.length === 0) return false;
  try {
    const has = (e: EvidenceEvent): boolean => by.some((x) => JSON.stringify(x) === JSON.stringify(e));
    const rest: EvidenceEvent[] = [
      ...obs.questHistory.map((q): EvidenceEvent => ({ kind: 'quest', round: q.round })).reverse(),
      ...(obs.lakeHistory ?? []).map((_, i): EvidenceEvent => ({ kind: 'lake', index: i })).reverse(),
      ...obs.voteHistory.map((_, i): EvidenceEvent => ({ kind: 'proposal', index: i })).reverse(),
    ].filter((e) => !has(e));
    // 從後面往前拿，前面的編號不會跟著變。
    return buildCertainty(rest.reduce((o, e) => stripEvent(o, e), obs)).minReds(team) >= need;
  } catch {
    return false;
  }
}

// ── 白話 ─────────────────────────────────────────────────────────

function digitOf(obs: PlayerObservation, id: string): string {
  const s = obs.allPlayerIds.indexOf(id) + 1;
  return s === 10 ? '0' : String(s);
}

function seatZh(obs: PlayerObservation, id: string): string {
  return `${digitOf(obs, id)}家`;
}

/** 隊伍寫成連在一起的座位（「147」，0家排最後）。 */
export function teamZh(obs: PlayerObservation, ids: readonly string[]): string {
  return ids.map((id) => obs.allPlayerIds.indexOf(id) + 1).filter((s) => s > 0).sort((a, b) => a - b).map((s) => (s === 10 ? '0' : String(s))).join('');
}

/**
 * 一次提議的牌譜寫法（站內慣例，和 `bots/simulation/replies.ts` 的 `proposalLine` 同一套記號）：「2-1 3家 1347 47- 20+」＝第 2 局第 1 次、
 * 隊長 3家、隊伍 1347、隊內反對（內黑）4、7、隊外贊成（外白）2、0。強制局沒有票，只寫隊伍。
 */
export function spotLineZh(obs: PlayerObservation, v: VoteRecord): string {
  const head = `${v.round}-${v.attempt} ${seatZh(obs, v.leader)} ${teamZh(obs, v.team)}`;
  if (isForcedVoteRecord(v)) return `${head}（強制局）`;
  const black = v.team.filter((id) => v.votes[id] === false);
  const white = obs.allPlayerIds.filter((id) => !v.team.includes(id) && v.votes[id] === true);
  return `${head}${black.length > 0 ? ` ${teamZh(obs, black)}-` : ''}${white.length > 0 ? ` ${teamZh(obs, white)}+` : ''}`;
}

/** 這一輪派的隊後來有沒有出任務、結果如何（「後來第 2 局任務失敗」）；沒出任務空字串。 */
function outcomeZh(obs: PlayerObservation, v: VoteRecord): string {
  if (!v.approved) return '';
  const q = obs.questHistory.find((x) => x.round === v.round && x.team.length === v.team.length && x.team.every((id) => v.team.includes(id)));
  if (!q) return '';
  if (missionFailed(q)) return `，這隊後來第 ${q.round} 局任務失敗`;
  return failCards(q) > 0 ? `，這隊後來第 ${q.round} 局任務成功、但有 ${failCards(q)} 張失敗` : `，這隊後來第 ${q.round} 局任務成功`;
}

function questZh(obs: PlayerObservation, round: number): string {
  const q = obs.questHistory.find((x) => x.round === round);
  if (!q) return `第 ${round} 局任務`;
  const res = missionFailed(q) ? `失敗（${failCards(q)} 張失敗）` : failCards(q) > 0 ? `成功、但有 ${failCards(q)} 張失敗` : '成功';
  return `第 ${round} 局任務 ${teamZh(obs, q.team)} ${res}`;
}

/** 派那一隊的人（「3家」；它自己派的寫「它自己」）。 */
function leaderZh(obs: PlayerObservation, v: VoteRecord): string {
  return v.leader === obs.myPlayerId ? '它自己' : seatZh(obs, v.leader);
}

function ballotKind(onTeam: boolean, approve: boolean): string {
  if (onTeam) return approve ? '內白' : '內黑';
  return approve ? '外白' : '外黑';
}

/**
 * 一件事的白話。
 * - 有 `about`（在講哪一家）：寫成接在「N家」後面的述語，例「在 2-2 派了 147（通過，這隊後來第 2 局任務失敗）」
 *   「不在第 2 局任務 147 的隊上（失敗，1 張失敗）」「在 3-1 對 5家派的 2358 投反對（外黑）」；不是他自己的事時照 `up` 寫
 *   「的嫌疑主要來自「…」」／「讓它放心主要是因為「…」」；
 * - 沒有：寫成一句完整的事，例「第 2 局任務 147 失敗（1 張失敗）」「6家 在 3-1 對 5家派的 2358 投反對（外黑）」。
 */
export function eventZh(obs: PlayerObservation, ev: EvidenceEvent, about?: string, up?: boolean): string {
  // 那件事不是那一家自己的事：說它的嫌疑（或讓它放心）來自那件事。
  const via = (fact: string): string => (up === undefined ? `跟「${fact}」有關` : up ? `的嫌疑主要來自「${fact}」` : `讓它放心主要是因為「${fact}」`);
  switch (ev.kind) {
    case 'quest': {
      const q = obs.questHistory.find((x) => x.round === ev.round);
      if (!about || !q) return questZh(obs, ev.round);
      const on = q.team.includes(about);
      const res = missionFailed(q) ? `失敗，${failCards(q)} 張失敗` : failCards(q) > 0 ? `成功、但有 ${failCards(q)} 張失敗` : `成功${up && !on ? '，紅方多半在隊外' : ''}`;
      return `${on ? '在' : '不在'}第 ${q.round} 局任務 ${teamZh(obs, q.team)} 的隊上（${res}）`;
    }
    case 'lake': {
      const l = (obs.lakeHistory ?? [])[ev.index];
      if (!l) return about ? '牽涉到一次湖' : '一次湖';
      const own = l.holderId === obs.myPlayerId ? (obs.myLakeResults ?? []).find((r) => r.round === l.round && r.targetId === l.targetId) : undefined;
      if (own) {
        const saw = own.result === 'evil' ? '壞人' : '好人';
        if (about === l.targetId) return `被它自己第 ${l.round} 局湖過，看到是${saw}`;
        const fact = `它自己第 ${l.round} 局湖 ${seatZh(obs, l.targetId)}，看到是${saw}`;
        return about ? via(fact) : fact;
      }
      const claim = l.declaredClaim === 'evil' ? '壞人' : l.declaredClaim === 'good' ? '好人' : '（沒有宣告）';
      // 湖的是它自己（好人）：它知道自己是好人，宣告壞人就是持湖者說謊（只有紅方會這樣說）。
      if (l.targetId === obs.myPlayerId && obs.myTeam === 'good' && l.declaredClaim !== 'none') {
        const lied = l.declaredClaim === 'evil';
        const tail = lied ? '它知道自己是好人，所以' : '跟它知道的一樣（它是好人）';
        if (about === l.holderId) return `第 ${l.round} 局湖了它、宣告它是${claim}；${lied ? `${tail}他說謊【邏輯】` : tail}`;
        const fact = `第 ${l.round} 局 ${seatZh(obs, l.holderId)} 湖了它、宣告它是${claim}；${lied ? `${tail} ${seatZh(obs, l.holderId)} 說謊【邏輯】` : tail}`;
        return about ? via(fact) : fact;
      }
      if (about === l.targetId) return `第 ${l.round} 局被 ${seatZh(obs, l.holderId)} 湖、宣告是${claim}`;
      if (about === l.holderId) return `第 ${l.round} 局湖了 ${seatZh(obs, l.targetId)}、宣告是${claim}`;
      const fact = `第 ${l.round} 局 ${seatZh(obs, l.holderId)} 湖 ${seatZh(obs, l.targetId)}、宣告是${claim}`;
      return about ? via(fact) : fact;
    }
    case 'proposal': {
      const v = obs.voteHistory[ev.index];
      if (!v) return about ? '牽涉到一次派隊' : '一次派隊';
      const tag = `${v.round}-${v.attempt}`;
      const res = `${v.approved ? '通過' : '被否決'}${outcomeZh(obs, v)}`;
      if (about === v.leader) return `在 ${tag} 派了 ${teamZh(obs, v.team)}（${res}）`;
      if (about) {
        const on = v.team.includes(about);
        const vote = v.votes[about];
        // 正常票（在隊上贊成、不在隊上反對）只反映在不在隊上，不寫；異常票才寫。
        const his = vote === undefined || vote === on ? `（${res}）` : `，他投${vote ? '贊成' : '反對'}（${ballotKind(on, vote)}，${res}）`;
        return `${on ? '在' : '不在'} ${tag} ${leaderZh(obs, v)}派的 ${teamZh(obs, v.team)} 裡${his}`;
      }
      return `${v.leader === obs.myPlayerId ? `它自己在 ${tag}` : `${tag} ${seatZh(obs, v.leader)}`} 派了 ${teamZh(obs, v.team)}（${res}）`;
    }
    case 'ballot': {
      const v = obs.voteHistory[ev.index];
      if (!v) return about ? '牽涉到一票' : '一票';
      const approve = v.votes[ev.voter] === true;
      const act = `在 ${v.round}-${v.attempt} 對 ${leaderZh(obs, v)}派的 ${teamZh(obs, v.team)} 投${approve ? '贊成' : '反對'}（${ballotKind(v.team.includes(ev.voter), approve)}${outcomeZh(obs, v)}）`;
      if (about === ev.voter) return act;
      return about ? via(`${seatZh(obs, ev.voter)} ${act}`) : `${seatZh(obs, ev.voter)} ${act}`;
    }
  }
}
