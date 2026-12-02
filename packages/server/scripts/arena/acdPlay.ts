/**
 * 全覆蓋配置（ACD）一局：10 位都是 AI騎士_百科（預設引擎，profile = null），指定發牌（第 c 種配置），
 * 可選一條開局線（acdLines.ts：1-1～1-3 的派隊組合照指定的類別派，其他全部照引擎）。
 *
 * 和擂台的 `playTable`（src/arena/table.ts）同一套共同亂數：開局兩次洗牌用 `setupDraws`，每個決策用 (gameSeed, 座位, 局面) 的亂數。
 * 這裡另外寫一個座位類別、不改 src/arena/**（改那裡會換擂台的引擎版本、全部重跑）；`acd.test.ts` 核對沒有指定組合時和 `playTable` 逐局相同。
 *
 * 資訊量（只讀、不影響對局；算的時候用自己的亂數，不動遊戲的 Math.random）：
 *   每位藍方「只看公開資訊的忠臣視角」（`loyalViewOf`，坐在自己位置、只知道自己是好人）用預設引擎的貝氏信念算 126 個世界
 *   （其他 9 人裡哪 4 個是紅）的後驗，量三個時間點的熵（位元；什麼都不知道 = log2 126 ≈ 6.98）：1-3 投完、第一局任務後、第二局任務＋湖後。
 *   第二局結束時每位藍方挑「含自己、全好機率最高的 4 人隊」（第 3 局的人數），算那一隊真的全好的比例（找到全好）。
 */
import type { HeuristicAgent } from '../../src/ai/HeuristicAgent';
import type { SelfPlayEngine } from '../../src/ai/SelfPlayEngine';
import { seededRandom, withSeededRandom } from '../../src/ai/benchmark/agreement';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../../src/ai/types';
import { bayesOptionsOf, bayesWorlds, type BayesOptions } from '../../src/ai/belief/BayesBelief';
import { loyalViewOf } from '../../src/ai/RedR1Teammate';
import { resolveProfileTuning } from '../../src/arena/profile';
import { parseTuningFlag, type AgentTuning } from '../../src/ai/AgentTuning';
import { buildKnightAgent } from '../../src/arena/knightAgent';
import { decodeConfig, setupDraws } from '../../src/arena/fullCoverage';
import { CLASSES_11, CLASSES_12, CLASSES_13, classify11, classify12, classify13, pickTeam, type AcdLine, type LeaderView } from './acdLines';

export type OutcomeCode = 'R' | 'K' | 'B';

/** 一局的精簡結果（分塊檔裡一個配置一筆）。 */
export interface AcdGame {
  /** R = 三紅、K = 三藍刺中、B = 三藍活。 */
  o: OutcomeCode;
  /** 熵：1-3 投完／第一局後／第二局後（藍方平均，位元，小數 3 位）；沒走到 = -1。 */
  h: [number, number, number];
  /** 第二局結束時找到全好的藍方比例（0..1）與那一隊的全好機率平均。 */
  id: [number, number];
  /** 實際走出來的 1-1、1-2、1-3 類別（CLASSES_* 的索引；沒走到 = -1；1-1 外灑 = 3）。 */
  cls: [number, number, number];
  /** 1-2、1-3 隊長有沒有派自己（1/0；沒走到 = -1）。 */
  self: [number, number];
  /** 指定組合退回給引擎自己派的次數（同一類都違反硬規則）、因硬規則換隊的次數。 */
  fb: number;
  sw: number;
  /** 整局公開紀錄的雜湊（核對兩邊打法是否相同）。 */
  fp: string;
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const seatOf = (id: string): number => Number.parseInt(id.slice(1), 10);
const idOf = (seat: number): string => `P${seat}`;

/** 一局共用的狀態：前綴進度、資訊量。 */
class GameState {
  fallbacks = 0;
  switched = 0;
  readonly h: [number, number, number] = [-1, -1, -1];
  id: [number, number] = [-1, -1];
  roles: string[] = [];
  constructor(readonly line: AcdLine | null, readonly c: number, readonly measure: boolean, readonly opts: BayesOptions) {}
}

export function r1Proposals(obs: PlayerObservation): number {
  return obs.voteHistory.filter((v) => v.round === 1).length;
}

/**
 * 變體的開關（第 93 回合起；優化回合用 ACD 代表性樣本評估引擎變體）：環境變數 `ACD_FLAGS`（`arena:acd play --flags "k=v red.k=v"` 會設定它，
 * 分片的子行程繼承）。`k=v` 加在藍方座位、`red.k=v` 加在紅方座位；沒有設定 = 現行預設（和原本逐局相同）。
 */
export function acdVariantTuning(env: NodeJS.ProcessEnv = process.env): { good: Partial<AgentTuning>; evil: Partial<AgentTuning> } {
  const out = { good: {} as Partial<AgentTuning>, evil: {} as Partial<AgentTuning> };
  for (const f of (env.ACD_FLAGS ?? '').split(/\s+/).filter(Boolean)) {
    if (f.startsWith('red.')) Object.assign(out.evil, parseTuningFlag(f.slice(4)));
    else Object.assign(out.good, parseTuningFlag(f));
  }
  return out;
}
let variant: ReturnType<typeof acdVariantTuning> | null = null;

class AcdSeat implements AvalonAgent {
  readonly agentType = 'heuristic' as const;
  private inner: HeuristicAgent | null = null;
  role = '';
  team: 'good' | 'evil' = 'good';
  seatOrder: string[] = [];
  finalObs: PlayerObservation | null = null;
  assassinated: string | undefined;

  constructor(readonly agentId: string, private readonly gameSeed: string, private readonly g: GameState) {}

  private seedFor(obs: PlayerObservation, extra = ''): string {
    return [
      this.gameSeed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`,
      `V${obs.voteHistory.length}`, `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`,
      obs.proposedTeam.join(','), extra,
    ].join('|');
  }

  onGameStart(obs: PlayerObservation): void {
    this.role = obs.myRole as string;
    this.team = obs.myTeam === 'evil' ? 'evil' : 'good';
    this.seatOrder = [...obs.allPlayerIds];
    variant ??= acdVariantTuning();
    this.inner = buildKnightAgent(this.agentId, { ...resolveProfileTuning(null, this.role, this.team), ...variant[this.team] }, undefined, undefined);
    this.inner.onGameStart(obs);
  }

  private forcedTeam(obs: PlayerObservation): string[] | null {
    const line = this.g.line;
    if (!line || obs.gamePhase !== 'team_select' || obs.currentRound !== 1 || obs.questHistory.length > 0) return null;
    const k = r1Proposals(obs) + 1;
    if (k > 3) return null;
    const cls = k === 1 ? line.c11 : k === 2 ? line.c12 : line.c13;
    if (cls === null) return null;
    const view: LeaderView = {
      role: this.role,
      merlinSees: this.role === 'merlin' ? obs.knownEvils.map(seatOf) : [],
      thumbs: this.role === 'percival' ? (obs.knownWizards ?? []).map(seatOf) : [],
    };
    const prev = obs.voteHistory.filter((v) => v.round === 1).map((v) => v.team.map(seatOf));
    const pick = pickTeam(k as 1 | 2 | 3, cls, prev, line.id, this.g.c, view);
    if (pick.team === null) { this.g.fallbacks++; return null; }
    if (pick.tries > 1) this.g.switched++;
    return pick.team.map(idOf);
  }

  act(obs: PlayerObservation): AgentAction {
    if (this.g.measure) measureAt(obs, this.g);
    const forced = this.forcedTeam(obs);
    if (forced) return { type: 'team_select', teamIds: forced };
    const a = withSeededRandom(this.seedFor(obs), () => this.inner!.act(obs));
    if (a.type === 'assassinate') this.assassinated = a.targetId;
    return a;
  }

  pickLakeTarget(obs: PlayerObservation, validTargets?: readonly string[]): string {
    return withSeededRandom(this.seedFor(obs, 'lake'), () => this.inner!.pickLakeTarget(obs, validTargets));
  }

  declareLake(obs: PlayerObservation, targetId: string, trueFaction: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    return withSeededRandom(this.seedFor(obs, `claim-${targetId}`), () => this.inner!.declareLake(obs, targetId, trueFaction));
  }

  onGameEnd(obs: PlayerObservation, won: boolean): void {
    this.finalObs = obs;
    this.inner?.onGameEnd(obs, won);
  }
}

const RED = new Set(['assassin', 'morgana', 'mordred', 'oberon']);

/** 這個藍方座位只看公開資訊時的視角（私人欄位全部拿掉）。 */
export function publicViewFor(obs: PlayerObservation, seatId: string): PlayerObservation {
  return {
    ...loyalViewOf(obs),
    myPlayerId: seatId,
    allEvilRoles: undefined,
    myLakeResults: undefined,
    seatTeam: 'good',
    gamePhase: 'team_select',
    proposedTeam: [],
    voteHistory: [...obs.voteHistory],
    questHistory: [...obs.questHistory],
    lakeHistory: obs.lakeHistory ? [...obs.lakeHistory] : obs.lakeHistory,
  };
}

function entropyBits(wts: readonly number[]): number {
  const tot = wts.reduce((a, b) => a + b, 0);
  if (!(tot > 0)) return 0;
  let h = 0;
  for (const w of wts) { const p = w / tot; if (p > 0) h -= p * Math.log2(p); }
  return h;
}

/** 檢查點：0 = 1-3 投完（或第一局已出任務）、1 = 第一局任務後、2 = 第二局任務＋湖後（第 3 局第一次派隊）。 */
export function checkpointsReached(obs: PlayerObservation): boolean[] {
  const q = obs.questHistory.length;
  return [
    r1Proposals(obs) >= 3 || q >= 1,
    q >= 1 && obs.gamePhase === 'team_select',
    q >= 2 && obs.gamePhase === 'team_select',
  ];
}

function measureAt(obs: PlayerObservation, g: GameState): void {
  const reached = checkpointsReached(obs);
  for (let k = 0; k < 3; k++) {
    if (!reached[k] || g.h[k] >= 0) continue;
    // 自己的亂數：不動遊戲的 Math.random（信念本身應該是確定的，這只是保險）。
    withSeededRandom(`acd-measure|${k}`, () => {
      const blues = g.roles.map((r, i) => ({ r, id: idOf(i + 1) })).filter((x) => !RED.has(x.r));
      const redSeats = new Set(g.roles.map((r, i) => (RED.has(r) ? idOf(i + 1) : '')).filter(Boolean));
      let hSum = 0;
      let found = 0;
      let pSum = 0;
      for (const b of blues) {
        const view = publicViewFor(obs, b.id);
        const post = bayesWorlds(view, g.opts);
        hSum += entropyBits(post.wts);
        if (k === 2) {
          const best = bestTeam(view, post, 4);
          pSum += best.p;
          if (!best.team.some((id) => redSeats.has(id))) found++;
        }
      }
      g.h[k] = r3(hSum / blues.length);
      if (k === 2) g.id = [r3(found / blues.length), r3(pSum / blues.length)];
    });
  }
}

/** 含自己、全好機率最高的 size 人隊（平手取座位順序先的）。 */
export function bestTeam(view: PlayerObservation, post: { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number }, size: number): { team: string[]; p: number } {
  const others = view.allPlayerIds.filter((id) => id !== view.myPlayerId);
  const tot = post.wts.reduce((a, b) => a + b, 0) || 1;
  let best: { team: string[]; p: number } = { team: [], p: -1 };
  const rec = (start: number, acc: string[]): void => {
    if (acc.length === size - 1) {
      let mask = 0;
      for (const id of acc) mask |= post.bitOf(id);
      let s = 0;
      post.worlds.forEach((w, i) => { if ((w & mask) === 0) s += post.wts[i]; });
      const p = s / tot;
      if (p > best.p + 1e-12) best = { team: [view.myPlayerId, ...acc], p };
      return;
    }
    for (let i = start; i < others.length; i++) { acc.push(others[i]); rec(i + 1, acc); acc.pop(); }
  };
  rec(0, []);
  return best;
}

export interface PlayOptions {
  /** 量資訊量（慢一些）。 */
  measure?: boolean;
}

let loyalOpts: BayesOptions | null = null;
function measureOptions(): BayesOptions {
  if (!loyalOpts) loyalOpts = bayesOptionsOf(resolveProfileTuning(null, 'loyal', 'good'));
  return loyalOpts;
}

/** 第 c 種配置打一局（`seed` 對所有線都一樣：成對比較）。 */
export async function playAcdGame(engine: SelfPlayEngine, seed: string, c: number, line: AcdLine | null, opts: PlayOptions = {}): Promise<AcdGame> {
  const roles = decodeConfig(c);
  const gameSeed = `${seed}|c${c}`;
  const g = new GameState(line, c, opts.measure === true, opts.measure ? measureOptions() : {});
  g.roles = [...roles];
  const agents = roles.map((_, i) => new AcdSeat(idOf(i + 1), gameSeed, g));
  const originalRandom = Math.random;
  const rest = seededRandom(`${gameSeed}|setup`);
  const draws = setupDraws(roles);
  let k = 0;
  Math.random = (): number => (k < draws.length ? draws[k++] : rest());
  let result;
  try {
    result = await engine.runGame(agents, false);
  } finally {
    Math.random = originalRandom;
  }
  agents.forEach((a, i) => {
    if (a.seatOrder[i] !== a.agentId || a.role !== roles[i]) throw new Error(`${gameSeed}：指定發牌沒有生效`);
  });
  const final = agents[0].finalObs!;
  const r1 = final.voteHistory.filter((v) => v.round === 1).map((v) => v.team.map(seatOf));
  const cls: [number, number, number] = [
    r1.length >= 1 ? CLASSES_11.indexOf(classify11(r1[0])) : -1,
    r1.length >= 2 ? CLASSES_12.indexOf(classify12(r1[0], r1[1])) : -1,
    r1.length >= 3 ? CLASSES_13.indexOf(classify13(r1[0], r1[1], r1[2])) : -1,
  ];
  const self: [number, number] = [r1.length >= 2 ? (r1[1].includes(2) ? 1 : 0) : -1, r1.length >= 3 ? (r1[2].includes(3) ? 1 : 0) : -1];
  const fp = fnv1a(JSON.stringify([final.voteHistory, final.questHistory, final.lakeHistory ?? [], agents.map((a) => a.assassinated ?? '')]));
  const o: OutcomeCode = !result.threeBlue ? 'R' : result.merlinKilled ? 'K' : 'B';
  return { o, h: [...g.h] as [number, number, number], id: g.id, cls, self, fb: g.fallbacks, sw: g.switched, fp };
}
