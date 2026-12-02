/**
 * AI 擂台的一桌：每個座位各自是一隻機器人（profile）或百科AI 本身（profile = null），
 * 同一套自我對打引擎（`SelfPlayEngine`、正式路徑 ForwardAgent）。
 *
 * 可重現：座位洗牌與發角色用 (gameSeed|setup) 的亂數，每個決策用 (gameSeed, 座位, 局面) 的亂數
 * ——和 `scripts/selfPlayStrength.ts` 同一套「共同亂數」。同一個 gameSeed、同樣的座位安排，
 * 換掉一個座位的機器人，其他座位面對同樣的局面會做一樣的決定。
 */
import type { HeuristicAgent } from '../ai/HeuristicAgent';
import type { SelfPlayEngine } from '../ai/SelfPlayEngine';
import { seededRandom, withSeededRandom } from '../ai/benchmark/agreement';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../ai/types';
import { resolveProfileTuning, type ArenaSide, type BotProfile } from './profile';
import { buildKnightAgent, knightLayerOf } from './knightAgent';
import { setupDraws } from './fullCoverage';

export interface Entrant {
  /** 名冊裡的 id（資料夾名稱；百科AI = `baike`）。 */
  id: string;
  profile: BotProfile | null;
}

export type Outcome = 'threeRed' | 'merlinKilled' | 'threeBlue';

export interface SeatResult {
  entrant: string;
  role: string;
  team: ArenaSide;
  won: boolean;
  /** 這個座位出手刺殺（三藍時）：有沒有刺中梅林。 */
  assassinHit?: boolean;
}

export interface TableResult {
  gameSeed: string;
  playerCount: number;
  winner: ArenaSide;
  outcome: Outcome;
  seats: SeatResult[];
  /** 整局公開紀錄（派隊、投票、任務、湖）的雜湊：兩局打法有沒有不同（`arena:knobs` 用）。 */
  fingerprint: string;
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** 每一個座位的每一個決定（引擎＋開關＋殘差層／心情之後）出手後呼叫：不變量檢查用（`ai/invariants/knightSources.ts`）。 */
export type TableDecisionHook = (obs: PlayerObservation, action: AgentAction, entrantId: string) => void;

class ArenaSeat implements AvalonAgent {
  readonly agentType = 'heuristic' as const;
  /** 引擎＋開關；官方 AI騎士 帶殘差層（schema 2 的 `residual`）或 v3 模仿層（`imitation`）時是 KnightAgent（`knightAgent.ts`，正式對局同一個類別）。 */
  private inner: HeuristicAgent | null = null;
  role = '';
  team: ArenaSide = 'good';
  assassinated: string | undefined;
  finalObs: PlayerObservation | null = null;
  /** 開局時的座位順序（`allPlayerIds`）：指定發牌時核對用。 */
  seatOrder: string[] = [];

  constructor(
    readonly agentId: string,
    readonly entrant: Entrant,
    private readonly gameSeed: string,
    private readonly onDecision?: TableDecisionHook,
  ) {}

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
    const tuning = resolveProfileTuning(this.entrant.profile, this.role, this.team);
    this.inner = buildKnightAgent(this.agentId, tuning, knightLayerOf(this.entrant.profile), this.entrant.profile?.residualOff);
    this.inner.onGameStart(obs);
  }

  act(obs: PlayerObservation): AgentAction {
    const a = withSeededRandom(this.seedFor(obs), () => this.inner!.act(obs));
    if (a.type === 'assassinate') this.assassinated = a.targetId;
    this.onDecision?.(obs, a, this.entrant.id);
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

/**
 * 打一局。`seats[i]` 是第 i 位加入房間的機器人；實際座位（幾家）由引擎用 setup 亂數洗牌。
 * GameEngine 會把每個事件印到 stdout，呼叫端自己決定要不要靜音（`quietly`）。
 *
 * `forcedRoles`（全配置大賽，fullCoverage.ts）：第 i 位就坐 i+1 家、拿 `forcedRoles[i]`。開局的兩次洗牌改用
 * `setupDraws` 算好的亂數，之後的亂數照常由 seed 決定；開局後核對每個座位，對不上就丟錯。
 */
export async function playTable(
  engine: SelfPlayEngine,
  seats: readonly Entrant[],
  gameSeed: string,
  forcedRoles?: readonly string[],
  onDecision?: TableDecisionHook,
): Promise<TableResult> {
  const agents = seats.map((e, i) => new ArenaSeat(`P${i + 1}`, e, gameSeed, onDecision));
  const originalRandom = Math.random;
  const rest = seededRandom(`${gameSeed}|setup`);
  if (forcedRoles) {
    if (forcedRoles.length !== seats.length) throw new Error('指定的角色數和座位數不一樣');
    const draws = setupDraws(forcedRoles);
    let k = 0;
    Math.random = (): number => (k < draws.length ? draws[k++] : rest());
  } else {
    Math.random = rest;
  }
  let result;
  try {
    result = await engine.runGame(agents, false);
  } finally {
    Math.random = originalRandom;
  }
  if (forcedRoles) {
    agents.forEach((a, i) => {
      if (a.seatOrder[i] !== a.agentId || a.role !== forcedRoles[i]) {
        throw new Error(`${gameSeed}：指定發牌沒有生效（第 ${i + 1} 位坐 ${a.seatOrder.indexOf(a.agentId) + 1} 家、拿 ${a.role}，應該是 ${i + 1} 家、${forcedRoles[i]}）`);
      }
    });
  }
  const final = agents[0].finalObs;
  const fingerprint = fnv1a(JSON.stringify([final?.voteHistory ?? [], final?.questHistory ?? [], final?.lakeHistory ?? [],
    agents.map((a) => a.assassinated ?? '')]));
  const outcome: Outcome = !result.threeBlue ? 'threeRed' : result.merlinKilled ? 'merlinKilled' : 'threeBlue';
  return {
    gameSeed,
    playerCount: seats.length,
    winner: result.winner,
    outcome,
    fingerprint,
    seats: agents.map((a) => {
      const s: SeatResult = { entrant: a.entrant.id, role: a.role, team: a.team, won: a.team === result.winner };
      if (a.assassinated !== undefined) s.assassinHit = outcome === 'merlinKilled';
      return s;
    }),
  };
}

/** GameEngine 每個事件都印 JSON；跑大量對局時先靜音。 */
/* eslint-disable no-console -- 暫時換掉 console.log 再換回來 */
export async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const originalLog = console.log;
  console.log = (): void => undefined;
  try {
    return await fn();
  } finally {
    console.log = originalLog;
  }
}
/* eslint-enable no-console */
