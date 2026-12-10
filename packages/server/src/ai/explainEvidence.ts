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
import { bayesOptionsOf, bayesWorlds, type BayesOptions } from './belief/BayesBelief';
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

export function stripEvent(obs: PlayerObservation, ev: EvidenceEvent): PlayerObservation {
  switch (ev.kind) {
    case 'quest': {
      const keep = obs.questHistory.filter((q) => q.round !== ev.round);
      const results = (obs.questResults ?? []).filter((_, i) => i !== ev.round - 1);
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

function dirtyOf(a: Pick<Ablated, 'worlds' | 'wts' | 'bitOf'>, team: readonly string[]): number {
  let mask = 0;
  for (const id of team) mask |= a.bitOf(id);
  let s = 0;
  let tot = 0;
  a.worlds.forEach((w, i) => { tot += a.wts[i]; if (w & mask) s += a.wts[i]; });
  return tot > 0 ? s / tot : 0;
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
  private ablated: Ablated[] | null = null;
  private readonly extra = new Map<string, Ablated | null>();

  private constructor(obs: PlayerObservation, opts: BayesOptions, full: Ablated) {
    this.obs = obs;
    this.opts = opts;
    this.full = full;
  }

  /** 後驗沒有世界（紀錄矛盾）或算不出來時 null。 */
  static of(obs: PlayerObservation, tuning: Readonly<Partial<AgentTuning>>): BayesEvidence | null {
    try {
      const opts = bayesOptionsOf(tuning);
      const full = BayesEvidence.run(obs, opts, { kind: 'proposal', index: -1 });
      return full ? new BayesEvidence(obs, opts, full) : null;
    } catch {
      return null;
    }
  }

  private static run(obs: PlayerObservation, opts: BayesOptions, ev: EvidenceEvent): Ablated | null {
    const post = bayesWorlds(obs, opts);
    if (post.worlds.length === 0) return null;
    return { ev, worlds: post.worlds, wts: post.wts, bitOf: post.bitOf, share: shareOf(post.worlds, post.wts, post.bitOf, obs.allPlayerIds) };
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
    if (this.ablated) return this.ablated;
    const out: Ablated[] = [];
    for (const ev of listEvents(this.obs)) {
      try {
        const a = BayesEvidence.run(stripEvent(this.obs, ev), this.opts, ev);
        if (a) out.push(a);
      } catch {
        // 這件事拿掉後算不出來（例如紀錄變得矛盾）：不列入。
      }
    }
    this.ablated = out;
    return out;
  }

  private one(ev: EvidenceEvent): Ablated | null {
    const k = JSON.stringify(ev);
    if (this.extra.has(k)) return this.extra.get(k) ?? null;
    let a: Ablated | null = null;
    try { a = BayesEvidence.run(stripEvent(this.obs, ev), this.opts, ev); } catch { a = null; }
    this.extra.set(k, a);
    return a;
  }

  /**
   * 推動「`id` 是紅方」最多的一件事。`up` = true：推高嫌疑的；false：讓它放心的（拿掉就更可疑）。
   * 那件事是一次派隊時，再看是不是 `id` 自己那一票就佔了大部分（是的話回傳那一票）。
   */
  seatDriver(id: string, up: boolean): Driver | null {
    const base = this.share(id);
    return this.best((a) => base - (a.share.get(id) ?? 0), up, (ev) => this.refine(ev, id, (a) => base - (a.share.get(id) ?? 0)));
  }

  /** 推動「這隊有紅」最多的一件事（`up` 同上）。 */
  teamDriver(team: readonly string[], up: boolean, focus?: string): Driver | null {
    const base = dirtyOf(this.full, team);
    const f = (a: Ablated): number => base - dirtyOf(a, team);
    return this.best(f, up, (ev) => (focus ? this.refine(ev, focus, f) : null));
  }

  /** 這隊有紅的世界裡，誰是紅的份量最大（隊上、自己以外）。 */
  teamTop(team: readonly string[]): string | null {
    const on = this.ranked(team);
    return on.length > 0 ? on[0].id : null;
  }

  private best(effect: (a: Ablated) => number, up: boolean, refine: (ev: Driver) => Driver | null): Driver | null {
    let top: Driver | null = null;
    for (const a of this.all()) {
      const e = effect(a);
      const signed = up ? e : -e;
      if (signed >= MIN_EFFECT && (!top || signed > (up ? top.effect : -top.effect))) top = { ev: a.ev, effect: e };
    }
    if (!top) return null;
    return refine(top) ?? top;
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
      const res = missionFailed(q) ? `失敗，${failCards(q)} 張失敗` : failCards(q) > 0 ? `成功、但有 ${failCards(q)} 張失敗` : '成功';
      return `${q.team.includes(about) ? '在' : '不在'}第 ${q.round} 局任務 ${teamZh(obs, q.team)} 的隊上（${res}）`;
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
        const his = vote === undefined ? '' : `，他投${vote ? '贊成' : '反對'}（${ballotKind(on, vote)}）`;
        return `${on ? '在' : '不在'} ${tag} ${seatZh(obs, v.leader)}派的 ${teamZh(obs, v.team)} 裡${his}（${res}）`;
      }
      return `${tag} ${seatZh(obs, v.leader)} 派了 ${teamZh(obs, v.team)}（${res}）`;
    }
    case 'ballot': {
      const v = obs.voteHistory[ev.index];
      if (!v) return about ? '牽涉到一票' : '一票';
      const approve = v.votes[ev.voter] === true;
      const act = `在 ${v.round}-${v.attempt} 對 ${seatZh(obs, v.leader)}派的 ${teamZh(obs, v.team)} 投${approve ? '贊成' : '反對'}（${ballotKind(v.team.includes(ev.voter), approve)}${outcomeZh(obs, v)}）`;
      if (about === ev.voter) return act;
      return about ? via(`${seatZh(obs, ev.voter)} ${act}`) : `${seatZh(obs, ev.voter)} ${act}`;
    }
  }
}
