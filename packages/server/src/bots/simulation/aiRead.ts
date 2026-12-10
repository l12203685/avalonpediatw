/**
 * 模擬瓦 /區間（不帶內容）：百科AI 怎麼讀這個局面（Edward 2026-11-17：「反而比較像是想看到從目前派票 百科AI可以讀出來的
 * 區間 或是 百科AI會選擇哪些組合」）。
 *
 * 用的是正式機器人（ForwardAgent + 目前的預設參數），站在題目那一家、題目那一刻（buildReplayObservation 只放那一家當下
 * 看得到的資訊）：
 *   - 紅機率：bayesRedShare（機器人的信念，含派票、投票、任務、湖的讀法）。
 *   - 最可能的紅方：bayesWorlds 權重最高的幾個 4 紅組合。
 *   - 百科AI 會派：機器人這一刻真的會派的隊；藍方另列「全好機率」最高的其他隊（第 4 局看「不會出 2 張失敗」）。
 * 純函式（RNG 用固定種子），同一題每次結果一樣。
 */
import type { PlayerObservation } from '../../ai/types';
import { combinations } from '../../ai/worlds';
import { withSeededRandom } from '../../ai/benchmark/agreement';
import { buildReplayObservation, seatId, seatOfId, type DecisionPoint } from '../../ai/benchmark/replayObservation';
import type { ReplayGame } from '../../ai/benchmark/sheetsReplay';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../../ai/AgentTuning';
import { HeuristicAgent } from '../../ai/HeuristicAgent';
import { tuningForOpponent, type OpponentType } from '../../ai/humanProfile';
import { ForwardAgent } from '../../ai/forward/ForwardAgent';
import { bayesOptionsOf, bayesRedShare, bayesTeamClean, bayesTeamRedsBelow, bayesWorlds } from '../../ai/belief/BayesBelief';
import { DEFAULT_KNIGHT_ID, getKnight, knightTuningOverrides } from '../../arena/knights';
import { guardedKnightLake, guardedKnightTeam, knightLayerOf, knightPolicyOf, type KnightPolicy } from '../../arena/knightAgent';
import { deriveValidLakeTargets } from '../../ai/LakePolicy';
import { isRed, type SimGame } from './scenario';

/** 模擬瓦、Threads 百科AI 作答讀真人局時用的策略層（第 56b 回合 C）。 */
export const SIM_OPPONENT: OpponentType = 'avgHuman';

export interface AiTeamOption {
  seats: number[];
  /** 全好（第 4 局：不會出 2 張失敗）的機率；紅方視角為 null。 */
  safe: number | null;
  /** 這是機器人真的會派的隊。 */
  chosen: boolean;
}

export interface AiReading {
  /** 每一家的紅機率（座位 1–10，自己也列）。 */
  redShare: { seat: number; p: number }[];
  /** 權重最高的紅方組合（座位遞增）。 */
  topWorlds: { seats: number[]; p: number }[];
  /** 機器人真的會派的隊在第一個；藍方再列兩個全好機率最高的其他隊。 */
  teams: AiTeamOption[];
  /** 第 4 局（10 人要 2 張失敗）：safe 是「不會出 2 張失敗」。 */
  twoFails: boolean;
  /** 題目那一家是不是藍方。 */
  good: boolean;
}

export function asReplay(game: SimGame): ReplayGame {
  return { ...game, names: Array.from({ length: game.playerCount }, () => '') };
}

/** 大廳的角色只給「有哪些角色」（照固定順序）：buildReplayObservation 照座位順序給，等於洩漏誰是什麼角色。 */
export function hideLobbyOrder(o: PlayerObservation): PlayerObservation {
  return { ...o, lobbyRoles: o.lobbyRoles ? [...o.lobbyRoles].sort() : o.lobbyRoles };
}

/** 題目那一家在 `point` 當下的觀察（只有那一家當下看得到的資訊；大廳角色不照座位）。 */
export function decisionObservation(game: SimGame, seat: number, point: DecisionPoint): PlayerObservation {
  return hideLobbyOrder(buildReplayObservation(asReplay(game), seat, point));
}

/**
 * 正式機器人（ForwardAgent 包 HeuristicAgent，參數＝目前的預設 DEFAULT_AGENT_TUNING，整份傳進去所以環境變數蓋不掉），
 * 已經用這一局第一次派票的觀察開局（onGameStart）。
 * 第 56b 回合 C（站長 2026-11-20「跟真人打的百科AI 用真人牌局當標準」）：題目都是真人局，所以用真人桌的策略層（`humanProfile.ts`）；
 * 題庫沒有桌上強度 S，一律一般真人桌（`avgHuman` = 預設＋真人桌的讀法）。
 */
export function defaultBot(
  game: SimGame,
  seat: number,
  overrides: Readonly<Partial<AgentTuning>> = {},
): { agent: ForwardAgent; base: HeuristicAgent; tuning: AgentTuning } {
  const id = seatId(seat);
  const tuning: AgentTuning = { ...tuningForOpponent(SIM_OPPONENT, DEFAULT_AGENT_TUNING), ...overrides };
  const base = new HeuristicAgent(id, undefined, undefined, tuning);
  const agent = new ForwardAgent(id, base);
  agent.onGameStart(decisionObservation(game, seat, { kind: 'team_select', proposal: 0 }));
  return { agent, base, tuning };
}

function sortedSeats(ids: readonly string[]): number[] {
  return ids.map(seatOfId).sort((a, b) => a - b);
}

/**
 * 題目那一家（`seat`）在第 `proposalIndex` 次提議當隊長時，百科AI 的讀法與派法。
 * 沒有世界（紀錄矛盾）時紅機率照機器人回傳（未知座位 50%），topWorlds 為空。
 */
/**
 * 模擬瓦「百科AI 會派」（/區間 的派隊、/公布 的「百科AI 會派的組合」）額外疊的開關——只在模擬瓦的題目上派隊用，真的對局（網站房間、練習台、
 * 機器人互打）、Threads 百科AI 作答、刺殺題都不經過這裡。
 * 第 85 回合，站長 2026-11-26（原話）「模擬瓦的非尾派忠臣/派西維爾也應該要找前一局開紅的」：前一局任務失敗之後，第 1–4 次提議的忠臣／派西
 * 一定帶失敗那一隊的一部分人（`failTest85`，λ = 0.01 = 有過得了隊長自己的票的就換）。真人局量尺在真的對局上是負的（第 85 回合：基準線 −0.18、
 * 真人桌 −0.31 pp／座位局），所以只放在模擬瓦的公布，不進預設、不進真人桌。
 */
export const SIM_REVEAL_OVERRIDES: Readonly<Partial<AgentTuning>> = { failTest85: 0.01 };

export function aiReading(game: SimGame, seat: number, proposalIndex: number): AiReading {
  return withSeededRandom(`${game.id}|${seat}|read-${proposalIndex}`, () => readNow(game, seat, proposalIndex));
}

function readNow(game: SimGame, seat: number, proposalIndex: number): AiReading {
  const obs: PlayerObservation = decisionObservation(game, seat, { kind: 'team_select', proposal: proposalIndex });
  const id = seatId(seat);
  const { agent, tuning } = defaultBot(game, seat, SIM_REVEAL_OVERRIDES);
  const action = withSeededRandom(`${game.id}|${seat}|team-${proposalIndex}`, () => agent.act(obs));
  const chosenIds = action.type === 'team_select' ? action.teamIds : [];

  const opts = bayesOptionsOf(tuning);
  const share = bayesRedShare(obs, opts);
  const redShare = obs.allPlayerIds.map((pid) => ({ seat: seatOfId(pid), p: share.get(pid) ?? 0 })).sort((a, b) => a.seat - b.seat);

  const post = bayesWorlds(obs, opts);
  const total = post.wts.reduce((a, b) => a + b, 0);
  const bitSeat = obs.allPlayerIds.map((pid) => ({ seat: seatOfId(pid), bit: post.bitOf(pid) }));
  const topWorlds = total > 0
    ? post.worlds
      .map((w, i) => ({ seats: bitSeat.filter((b) => (w & b.bit) !== 0).map((b) => b.seat).sort((a, b) => a - b), p: post.wts[i] / total }))
      .sort((a, b) => b.p - a.p || a.seats.join('').localeCompare(b.seats.join('')))
      .slice(0, 3)
    : [];

  const good = obs.myTeam === 'good';
  const size = chosenIds.length || 0;
  const twoFails = obs.playerCount >= 7 && obs.currentRound === 4;
  const safeOf = (ids: readonly string[]): number | null => {
    if (!good) return null;
    return twoFails ? bayesTeamRedsBelow(obs, ids, 2, opts) : bayesTeamClean(obs, ids, opts);
  };
  const teams: AiTeamOption[] = [];
  if (chosenIds.length) teams.push({ seats: sortedSeats(chosenIds), safe: safeOf(chosenIds), chosen: true });
  if (good && size > 0) {
    const others = obs.allPlayerIds.filter((pid) => pid !== id);
    const chosenKey = sortedSeats(chosenIds).join(',');
    const ranked = combinations(others.map((_, k) => k), size - 1)
      .map((mask) => {
        const picked = others.filter((_, k) => (mask & (1 << k)) !== 0);
        const ids = [id, ...picked];
        return { ids, key: sortedSeats(ids).join(','), safe: safeOf(ids) ?? 0 };
      })
      .filter((t) => t.key !== chosenKey)
      .sort((a, b) => b.safe - a.safe || a.key.localeCompare(b.key))
      .slice(0, 2);
    for (const t of ranked) teams.push({ seats: sortedSeats(t.ids), safe: t.safe, chosen: false });
  }
  return { redShare, topWorlds, teams, twoFails, good };
}

// ─── /公布：百科AI 會派的前三種組合（站長 2026-11-26） ─────────────────────────

/**
 * 站長 2026-11-26：「模擬瓦公布時加入「現行百科AI會派的組合前三種可能（若只有一種可能不用硬給到三種）」」。
 *
 * 正式機器人（defaultBot：ForwardAgent ＋ 目前的 DEFAULT_AGENT_TUNING，網站真人桌用的同一個）的決定裡有亂數，
 * 所以「會派哪一隊」是一個分布：換不同的種子讓它在題目那一刻、題目那一家重派很多次，數每一隊出現幾次。
 *   - 第 0 次的種子跟 /區間 一樣（`<局>|<座位>|read-<次>` 開局、`team-<次>` 派），所以 /區間 的「百科AI 會派」一定在樣本裡；
 *     刺殺題第 0 次跟 Threads 百科AI 作答一樣（`<局>|<座位>|assassinate`）。
 *   - 先派 AI_PICK_PROBE 次；每次都一樣 → 這一刻沒有亂數（大部分的題目），只列那一隊。不然派滿 AI_PICK_SAMPLES 次。
 *   - 出現不到 AI_PICK_MIN_SHARE（5%）的不列；最多列 3 種；只剩一種就只列一種（不硬湊三種）。
 *   - 每派一次讓出一次事件迴圈（不卡住其他聊天室和網站）；超過 budgetMs 而且已經派滿 AI_PICK_PROBE 次就照手上的算。
 * 同一題、同樣的次數，結果每次一樣（種子固定）。
 */
export const AI_PICK_SAMPLES = 24;
export const AI_PICK_PROBE = 8;
export const AI_PICK_MIN_SHARE = 0.05;
export const AI_PICK_MAX = 3;
/** 正式機一次 /公布 最多花多久重派（毫秒）。一般 0.1–2 秒。 */
export const AI_PICK_BUDGET_MS = 3_000;

export type AiPickPoint = { kind: 'team_select'; proposal: number } | { kind: 'assassination' } | { kind: 'lake'; lake: number };

export interface AiPick {
  /** 隊伍（座位遞增）；刺殺題是一個座位。 */
  seats: number[];
  /** 這一隊在樣本裡的比例。 */
  p: number;
}

export interface AiPicks {
  kind: 'team' | 'assassinate' | 'lake';
  /** 哪一位 AI騎士 的派法（名冊裡不帶序號的名字，例：AI騎士_藿藿）；沒有 = 預設的 AI騎士_百科。 */
  knight?: string;
  /** 最多 AI_PICK_MAX 種，比例高的在前（同比例照座位）。 */
  picks: AiPick[];
  /** 沒列出來的其他組合加起來的比例（0 = 全部列了）。 */
  others: number;
  /** 實際派了幾次。 */
  samples: number;
}

export interface AiPickOptions {
  samples?: number;
  probe?: number;
  budgetMs?: number;
  now?: () => number;
  /** 每派一次之後呼叫（預設讓出事件迴圈）。 */
  yieldFn?: () => Promise<void>;
  /**
   * 哪一位 AI騎士（名冊 id，站長 2026-11-27「模擬局好像還不能選自建的AI騎士？」）：引擎＋那位騎士照題目那一家的角色、陣營蓋上的開關，
   * 再用那位玩家的殘差層重新打分（有的話）。沒給、百科、不認得 → 預設的 AI騎士_百科（跟以前一樣）。
   */
  knightId?: string | null;
}

/** 一位騎士在題目那一家的開關、殘差層和護欄用的參數；百科／不認得 → null。 */
interface SimKnight { name: string; overrides: Partial<AgentTuning>; tuning: AgentTuning; residual: KnightPolicy | null }

function simKnight(game: SimGame, seat: number, knightId: string | null | undefined): SimKnight | null {
  const k = knightId && knightId !== DEFAULT_KNIGHT_ID ? getKnight(knightId) : undefined;
  if (!k?.profile) return null;
  const role = game.seatRoles[seat - 1];
  const overrides = knightTuningOverrides(k.id, role, isRed(role) ? 'evil' : 'good');
  // 有 v4 → v4、v3 模仿層 → v3（`KNIGHT_MODEL=v3`／`v2` 退回）；同擂台、正式對局。
  const layer = knightLayerOf(k.profile);
  const tuning = { ...tuningForOpponent(SIM_OPPONENT, DEFAULT_AGENT_TUNING), ...overrides };
  const residual = layer ? knightPolicyOf(layer, tuning) : null;
  return { name: k.baseName, overrides, tuning, residual };
}

const yieldLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** 第 k 次的種子尾巴（第 0 次跟 /區間、Threads 一樣，沒有尾巴）。 */
const tail = (k: number): string => (k === 0 ? '' : `|s${k}`);

/** 第 k 次：正式機器人（或 `knight` 那位騎士）在 `point` 會派的隊（座位遞增）／會刺的座位；派不出來 → null。 */
export function aiPickOnce(game: SimGame, seat: number, point: AiPickPoint, k: number, knight: SimKnight | null = null): number[] | null {
  if (point.kind === 'assassination') {
    return withSeededRandom(`${game.id}|${seat}|assassinate${tail(k)}`, () => {
      const obs = decisionObservation(game, seat, { kind: 'assassination' });
      const { agent } = defaultBot(game, seat, knight?.overrides);
      const a = agent.act(obs);
      if (a.type !== 'assassinate') return null;
      return [seatOfId(knight?.residual ? knight.residual.assassinate(obs, a.targetId) : a.targetId)];
    });
  }
  if (point.kind === 'lake') {
    // 湖中題（站長 2026-11-27）：拿湖的人會湖誰（引擎＋騎士的開關，再用殘差層重新打分）。
    return withSeededRandom(`${game.id}|${seat}|lake-${point.lake}${tail(k)}`, () => {
      const obs = decisionObservation(game, seat, { kind: 'lake', lake: point.lake });
      const { base } = defaultBot(game, seat, knight?.overrides);
      const valid = deriveValidLakeTargets(obs);
      if (valid.length === 0) return null;
      const t = base.pickLakeTarget(obs, valid);
      // 殘差層換掉的湖過湖護欄（同擂台、正式對局的 `KnightAgent.pickLakeTarget`）。
      return [seatOfId(knight?.residual ? guardedKnightLake(knight.residual, knight.tuning, obs, valid, t) : t)];
    });
  }
  const p = point.proposal;
  return withSeededRandom(`${game.id}|${seat}|read-${p}${tail(k)}`, () => {
    const obs = decisionObservation(game, seat, { kind: 'team_select', proposal: p });
    const { agent } = defaultBot(game, seat, { ...SIM_REVEAL_OVERRIDES, ...knight?.overrides });
    const a = withSeededRandom(`${game.id}|${seat}|team-${p}${tail(k)}`, () => agent.act(obs));
    if (a.type !== 'team_select' || a.teamIds.length === 0) return null;
    // 殘差層換掉的隊過同一組護欄（照抄＋藍方邏輯閘門＋表壞認定規則，同擂台、正式對局的 `KnightAgent`；2026-12-02 FPPNS-4-1）。
    return sortedSeats(knight?.residual ? guardedKnightTeam(knight.residual, knight.tuning, obs, a.teamIds) : a.teamIds);
  });
}

/** 一串樣本 → 前幾種（比例 ≥ AI_PICK_MIN_SHARE，最多 AI_PICK_MAX 種）。沒有樣本 → null。 */
export function summarizePicks(kind: AiPicks['kind'], samples: readonly (readonly number[])[]): AiPicks | null {
  if (samples.length === 0) return null;
  const counts = new Map<string, { seats: number[]; n: number }>();
  for (const s of samples) {
    const key = s.join(',');
    const hit = counts.get(key);
    if (hit) hit.n += 1;
    else counts.set(key, { seats: [...s], n: 1 });
  }
  const ranked = [...counts.values()]
    .sort((a, b) => b.n - a.n || a.seats.join(',').localeCompare(b.seats.join(',')))
    .map((c) => ({ seats: c.seats, p: c.n / samples.length }));
  // 第一名一定列（就算每一種都很少，例如第 1 局隨便派）；其他要 ≥ 5%。
  const picks = ranked.filter((c, i) => i === 0 || c.p >= AI_PICK_MIN_SHARE).slice(0, AI_PICK_MAX);
  const shown = picks.reduce((a, c) => a + c.p, 0);
  return { kind, picks, others: Math.max(0, 1 - shown), samples: samples.length };
}

/** 題目那一家（`seat`）在 `point` 那一刻，正式機器人會派（刺）的前幾種，和各自的比例。派不出來 → null。 */
export async function aiPicks(game: SimGame, seat: number, point: AiPickPoint, opts: AiPickOptions = {}): Promise<AiPicks | null> {
  const total = Math.max(1, opts.samples ?? AI_PICK_SAMPLES);
  const probe = Math.min(total, Math.max(1, opts.probe ?? AI_PICK_PROBE));
  const budget = opts.budgetMs ?? AI_PICK_BUDGET_MS;
  const now = opts.now ?? Date.now;
  const pause = opts.yieldFn ?? yieldLoop;
  const t0 = now();
  const knight = simKnight(game, seat, opts.knightId);
  const samples: number[][] = [];
  for (let k = 0; k < total; k++) {
    const s = aiPickOnce(game, seat, point, k, knight);
    if (s) samples.push(s);
    if (k + 1 === probe && samples.length > 0 && samples.every((x) => x.join(',') === samples[0].join(','))) break;
    if (k + 1 >= probe && now() - t0 > budget) break;
    await pause();
  }
  const out = summarizePicks(point.kind === 'assassination' ? 'assassinate' : point.kind === 'lake' ? 'lake' : 'team', samples);
  return out && knight ? { ...out, knight: knight.name } : out;
}

/**
 * 2-5＋湖（lakeBranches.ts，2026-12-09）每個分支「AI騎士 為什麼湖這一家」：引擎的湖法（pickLakeTarget）沒有文字理由，
 * 這裡附上同一個觀察下機器人的信念（bayesRedShare，/區間 的紅機率同一套）裡那一家是紅的機率。
 * 拿湖的人是紅方時湖誰是為了之後的宣告，不是查陣營：回 good=false（呼叫端照這樣寫）。算不出來 → null。
 */
export function aiLakeReason(game: SimGame, seat: number, lake: number, target: number): { good: boolean; redShare: number | null } | null {
  try {
    return withSeededRandom(`${game.id}|${seat}|lake-why-${lake}`, () => {
      const obs = decisionObservation(game, seat, { kind: 'lake', lake });
      if (obs.myTeam !== 'good') return { good: false, redShare: null };
      const tuning = tuningForOpponent(SIM_OPPONENT, DEFAULT_AGENT_TUNING);
      const share = bayesRedShare(obs, bayesOptionsOf(tuning));
      const p = share.get(seatId(target));
      return { good: true, redShare: typeof p === 'number' && Number.isFinite(p) ? p : null };
    });
  } catch {
    return null;
  }
}
