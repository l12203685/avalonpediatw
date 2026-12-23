/**
 * 「我的 AI 打 10 局」的一局（站長 2026-12-09 規格；方案文件 `docs/ai/my_knight_self_games_plan.md`）。
 *
 * 桌型：10 席裡 1 席是玩家自己的 AI騎士（`createKnightAgent`，跟正式對局一樣：騎士的開關 → 練習層 → 網站第 2 層 → 殘差層），
 * 其他 9 席都是百科AI。有 `scenario`（一批 10 個 spot，`practice/myKnightFocus.ts`）：玩家騎士坐 spot 的座位、角色固定，
 * 所有人照自己的 AI 自然打（不改任何票、隊伍、任務牌）；打到一半對不上 spot 就換一個種子重打（`findMyKnightScenarioGame`），
 * 唯一的備案是壞人自己的任務牌照 spot 要的結果選（記在紀錄上）。沒有 `scenario`（舊的局）= 座位與角色隨機。
 * 其他座位、角色用 `${seed}|setup` 的亂數洗，每個決定用 (seed, 座位, 局面) 的亂數（同擂台 `arena/table.ts`）：同一個種子、同樣的騎士開關 → 同一局。
 *
 * 跟 `SelfPlayEngine.runGame` 同一套流程，差別：
 *   - 每一個決定之前呼叫 `pause()`（伺服器上讓出事件迴圈；有真人在打時慢一點），正在打的局不會卡。
 *   - 全域的 `Math.random` 只在同步的開局那一段換掉（中途讓出時不能讓別人的局用到這一局的亂數），之後每個決定各自包 `withSeededRandom`。
 *   - 沒有計時器（`timerConfig.multiplier = null`）、不印每個事件、不存任何對局紀錄（不進戰績、學習語料、自我對打紀錄）。
 *   - 只記玩家騎士那一席的每一步與理由（同練習局的理由產生器 `ai/explain.ts`）；百科AI 的動作只在派票紀錄裡。
 *
 * 完整動作紀錄（`myKnight.actionLog`）：每一個座位的每一個決定（派隊、投票、任務牌、湖中、刺殺）依序記下來。
 *
 * 樹狀 if 世界線（`script`）：玩家把騎士的某一步改成自己的動作，用同一個種子（同一副牌、同樣座位與角色）重開，
 * 分歧點之前每一個決定照父線的完整動作紀錄走（每一席還是照常問 AI，讓 AI 的內部狀態跟原本一樣，只是動作換成紀錄裡的；
 * 就算玩家之後調了騎士的開關也一步不差），分歧那一步換成玩家的動作，之後同樣的 AI 接著打完。
 * 分歧點之前騎士的步驟與理由直接沿用父線；對不上紀錄（座位或種類不同）就丟 `MyKnightReplayError`。
 */
import type { Role, Room } from '@avalon/shared';
import type { AvalonAgent, PlayerObservation, QuestRecord, VoteRecord } from '../ai/types';
import { SelfPlayEngine } from '../ai/SelfPlayEngine';
import { gameIdOf } from '../ai/gameId';
import { releaseSpectrumGame } from '../ai/consensus/SpectrumMachine';
import { clearSharedRecords } from '../ai/sharedObs';
import { seededRandom, withSeededRandom } from '../ai/benchmark/agreement';
import {
  explainAssassination,
  explainLakeClaim,
  explainLakeTarget,
  explainQuestCard,
  explainSnapshot,
  explainTeamProposal,
  explainTeamVote,
  tuningOf,
  type DecisionExplanation,
} from '../ai/explain';
import { assassinatorRole } from '../game/assassinator';
import { GameEngine } from '../game/GameEngine';
import { RoomManager } from '../game/RoomManager';
import { hasLakeApi } from '../ai/LakePolicy';
import { createKnightAgent, DEFAULT_KNIGHT_ID, DEFAULT_KNIGHT_NAME } from '../arena/knights';
import {
  myKnightScenario,
  myKnightScenarioCheck,
  myKnightScenarioSeat,
  type MyKnightScenario,
  type MyKnightScenarioPick,
  type MyKnightScenarioResult,
  type MyKnightScenarioRole,
} from './myKnightFocus';
import {
  buildPracticeGameRecord,
  MY_KNIGHT_SELF_SOURCE,
  type MyKnightActionLogItem,
  type PracticeGameRecord,
} from './PracticeHistoryStore';
import { seatLabelZh, type PracticeDecisionKind, type PracticeSeatInfo, type PracticeTraceEntry } from './types';

export const MY_KNIGHT_AGENT_ID = 'P1';
const PLAYERS = 10;
/**
 * 一局最多跑幾輪主迴圈（派隊／投票／任務／湖中／刺殺各算一輪）。10 人局正常不到 50 輪（最多 5 個任務 × 5 次派隊＋湖中＋刺殺）；
 * 超過就當這局卡住、丟錯（這一批停在這裡，已經打完的局照樣留著），不讓引擎卡在某個狀態時佔住整台的那一批、或同步空轉卡住事件迴圈。
 */
export const MY_KNIGHT_MAX_LOOPS = 300;

/**
 * 找 spot（`findMyKnightScenarioGame`）：自然打最多試幾局；都對不上才用備案（壞人自己的任務牌照 spot 選），最多再試幾局。
 * 對不上的局打到看得出來就停（多半在第一、二輪），數字跟量到的時間見 `docs/ai/my_knight_self_games_plan.md`。
 */
export const MY_KNIGHT_SCENARIO_NATURAL_TRIES = 60;
export const MY_KNIGHT_SCENARIO_FALLBACK_TRIES = 40;

/** 玩家改的動作（跟完整動作紀錄同一種寫法，座位用 1–10）。 */
export type MyKnightPlayerAction = Omit<MyKnightActionLogItem, 'd' | 'seat' | 'e'>;

/** 樹狀 if 世界線：從父線的第 `fork.d` 個決定分出去。 */
export interface MyKnightScript {
  /** 父線的完整動作紀錄（分歧點之前照它走）。 */
  log: readonly MyKnightActionLogItem[];
  /** 父線騎士的步驟（分歧點之前沿用）。 */
  parentEntries: readonly PracticeTraceEntry[];
  fork: { d: number; action: MyKnightPlayerAction; note: string };
}

/** 重播對不上父線的紀錄（或玩家的動作在那個局面不合法）。 */
export class MyKnightReplayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MyKnightReplayError';
  }
}

/** 找 spot 時 `beforeTry` 回 false（例如記憶體一直太高）→ 不找了。 */
export class MyKnightScenarioStopped extends Error {
  constructor() {
    super('my-knight scenario search stopped');
    this.name = 'MyKnightScenarioStopped';
  }
}

/** 自然打＋備案都試完了還是打不出這個 spot。 */
export class MyKnightScenarioNotFound extends Error {
  constructor(id: string, tries: number) {
    super(`my-knight scenario ${id} not found in ${tries} games`);
    this.name = 'MyKnightScenarioNotFound';
  }
}

export interface MyKnightSelfGameArgs {
  gameId: string;
  seed: string;
  knightId: string;
  /** 不帶序號的名字（`AI騎士_ED`）。 */
  knightName: string;
  batch: { batchId: string; batchStartedAt: number; index: number; batchSize: number };
  /** 每一個決定之前呼叫一次。 */
  pause?: () => Promise<void>;
  now?: () => number;
  /** 樹狀 if 世界線的分支（沒給 = 根局）。 */
  script?: MyKnightScript;
  /**
   * 這一局的 spot 與騎士角色（沒給 = 座位、角色隨機）。根局 → 找自然打出這個 spot 的局（`findMyKnightScenarioGame`）；
   * 分支 → 照父線的種子與座位（`knightSeat`）重播。
   */
  scenario?: MyKnightScenarioPick | MyKnightScenarioResult;
  /** 分支重播 spot 的局：父線騎士坐哪一家（`MyKnightSelfInfo.knightSeat`；第四局派票每局不一定同一家）。 */
  knightSeat?: number;
  /** 找 spot：每打一局之前呼叫（記憶體檢查）；回 false → 丟 `MyKnightScenarioStopped`。 */
  beforeTry?: () => Promise<boolean>;
}

type NewEntry = Omit<PracticeTraceEntry, 'id' | 'at'>;
type Agent = AvalonAgent & {
  pickLakeTarget?: (obs: PlayerObservation, valid?: readonly string[]) => string;
  declareLake?: (obs: PlayerObservation, targetId: string, actual: 'good' | 'evil' | undefined) => 'good' | 'evil' | null;
};

function seedFor(seed: string, obs: PlayerObservation, extra = ''): string {
  return [
    seed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`,
    `V${obs.voteHistory.length}`, `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`,
    obs.proposedTeam.join(','), extra,
  ].join('|');
}

const seatOf = (obs: PlayerObservation, id: string): number => obs.allPlayerIds.indexOf(id) + 1;
const idOfSeat = (obs: PlayerObservation, seat: number): string => {
  const id = obs.allPlayerIds[seat - 1];
  if (!id) throw new MyKnightReplayError(`沒有 ${seat} 號座位`);
  return id;
};
const seatsZh = (obs: PlayerObservation, ids: readonly string[]): string =>
  ids.map((id) => seatOf(obs, id)).sort((a, b) => a - b).map((n) => (n === 10 ? '0' : String(n))).join('、') + '家';

type Input =
  | { kind: 'team_propose'; teamIds: string[] }
  | { kind: 'team_vote'; vote: boolean }
  | { kind: 'quest_card'; card: 'success' | 'fail' }
  | { kind: 'lake_target'; targetId: string; eligible: readonly string[] }
  | { kind: 'lake_declare'; targetId: string; claim: 'good' | 'evil' | null; actual?: 'good' | 'evil' }
  | { kind: 'assassinate'; targetId: string };

/** 一步的動作、細節、理由（跟練習局 `GameServer.preparePracticeTrace` 同一套文字）。 */
export function describeDecision(live: PlayerObservation, input: Input, agent: AvalonAgent | undefined, role: Role, team: 'good' | 'evil'): NewEntry {
  const obs = explainSnapshot(live, agent) ?? live;
  const proposalsSoFar = obs.voteHistory.filter((v) => v.round === obs.currentRound).length;
  let attempt = proposalsSoFar;
  let action = '';
  let detail: PracticeTraceEntry['detail'] = {};
  let explain: () => DecisionExplanation;
  switch (input.kind) {
    case 'team_propose':
      attempt = proposalsSoFar + 1;
      action = `派隊 ${seatsZh(obs, input.teamIds)}`;
      detail = { team: input.teamIds.map((id) => seatOf(obs, id)).sort((a, b) => a - b) };
      explain = (): DecisionExplanation => explainTeamProposal(obs, input.teamIds, agent);
      break;
    case 'team_vote':
      attempt = proposalsSoFar + 1;
      action = input.vote ? '贊成' : '反對';
      detail = { vote: input.vote, team: obs.proposedTeam.map((id) => seatOf(obs, id)).sort((a, b) => a - b) };
      explain = (): DecisionExplanation => explainTeamVote(obs, input.vote, agent);
      break;
    case 'quest_card':
      action = input.card === 'fail' ? '出失敗' : '出成功';
      detail = { card: input.card };
      explain = (): DecisionExplanation => explainQuestCard(obs, input.card, agent);
      break;
    case 'lake_target':
      action = `湖 ${seatLabelZh(seatOf(obs, input.targetId))}`;
      detail = { target: seatOf(obs, input.targetId) };
      explain = (): DecisionExplanation => explainLakeTarget(obs, input.targetId, input.eligible, tuningOf(agent));
      break;
    case 'lake_declare':
      action = input.claim === null
        ? `不公開 ${seatLabelZh(seatOf(obs, input.targetId))} 的湖中結果`
        : `宣告 ${seatLabelZh(seatOf(obs, input.targetId))} 是${input.claim === 'good' ? '好人' : '壞人'}`;
      detail = { target: seatOf(obs, input.targetId), claim: input.claim, actual: input.actual };
      explain = (): DecisionExplanation => explainLakeClaim(obs, input.targetId, input.actual, input.claim, tuningOf(agent));
      break;
    case 'assassinate':
      action = `刺殺 ${seatLabelZh(seatOf(obs, input.targetId))}`;
      detail = { target: seatOf(obs, input.targetId) };
      explain = (): DecisionExplanation => explainAssassination(obs, input.targetId, agent);
      break;
  }
  let ex: DecisionExplanation;
  try {
    ex = explain();
  } catch {
    ex = { reason: '（理由產生失敗）', suspects: [] };
  }
  return {
    round: obs.currentRound,
    attempt,
    kind: input.kind as PracticeDecisionKind,
    botSeat: seatOf(obs, obs.myPlayerId),
    botRole: role,
    botTeam: team,
    action,
    detail,
    reason: ex.reason,
    ...(ex.rule ? { rule: ex.rule } : {}),
    ...(ex.suspectsLabel ? { suspectsLabel: ex.suspectsLabel } : {}),
    ...(ex.suspects.length > 0 ? { suspects: ex.suspects } : {}),
    ...(ex.suspectsNote ? { suspectsNote: ex.suspectsNote } : {}),
    ...(ex.knowledge ? { knowledge: ex.knowledge } : {}),
    ...(ex.plain ? { plain: ex.plain } : {}),
    source: 'agent',
  };
}

/**
 * 打一局，回傳存進「我的練習局」的紀錄（`source: 'myKnightSelf'`；玩家欄、讀取碼由呼叫端加）。
 * 有 `scenario` 的根局 → `findMyKnightScenarioGame`；分支（`script`）照父線的種子、座位與角色重播。
 */
export async function playMyKnightSelfGame(args: MyKnightSelfGameArgs): Promise<PracticeGameRecord> {
  if (args.scenario && !args.script) return findMyKnightScenarioGame(args, args.scenario);
  const sc = args.scenario ? myKnightScenario(args.scenario.id) : null;
  // 座位：父線的座位（`knightSeat`）；沒給就照找到那一局是第幾次試推回來。
  const tries = args.scenario && 'tries' in args.scenario ? args.scenario.tries : undefined;
  const setup = sc && args.scenario ? { seat: args.knightSeat ?? myKnightScenarioSeat(sc, tries ?? 1), role: args.scenario.role } : undefined;
  const out = await playMyKnightGameOnce(args, { setup });
  if (!out) throw new Error('my-knight self game did not finish');
  return out.rec;
}

/**
 * 找一局自然打出 spot 的局：第 k 局用種子 `${seed}#k`、騎士坐 spot 的座位（`myKnightScenarioSeat`），所有人照自己的 AI 打；
 * 每次派隊之前看公開紀錄（`myKnightScenarioCheck`），對不上就停、換下一個種子；打到 spot 之後照常打完。
 * 自然打 `budget.natural` 局都對不上 → 備案：壞人自己的任務牌照 spot 要的結果選（不改票、不改隊伍），最多再試 `budget.fallback` 局，
 * 用到的決定記在 `scenario.fallbackCards`。紀錄上的種子、座位是找到的那一局的（分支照它重播）。
 */
export async function findMyKnightScenarioGame(
  args: MyKnightSelfGameArgs,
  pick: MyKnightScenarioPick,
  budget: { natural: number; fallback: number } = { natural: MY_KNIGHT_SCENARIO_NATURAL_TRIES, fallback: MY_KNIGHT_SCENARIO_FALLBACK_TRIES },
): Promise<PracticeGameRecord> {
  const sc = myKnightScenario(pick.id);
  const total = budget.natural + budget.fallback;
  for (let k = 1; k <= total; k++) {
    if (args.beforeTry && !(await args.beforeTry())) throw new MyKnightScenarioStopped();
    const out = await playMyKnightGameOnce(
      { ...args, seed: `${args.seed}#${k}`, scenario: { id: pick.id, role: pick.role } },
      { setup: { seat: myKnightScenarioSeat(sc, k), role: pick.role }, scenario: sc, chooseCards: k > budget.natural },
    );
    if (!out) continue;
    const result: MyKnightScenarioResult = { id: pick.id, role: pick.role, tries: k, ...(out.chosen.length > 0 ? { fallbackCards: out.chosen } : {}) };
    out.rec.myKnight!.scenario = result;
    return out.rec;
  }
  throw new MyKnightScenarioNotFound(pick.id, total);
}

/**
 * 組觀察用的引擎（只用 `buildObservation`，不存每一局的狀態）：整個程序共用一個。每局各開一個的話，它的 `RoomManager` 會留下一個
 * 5 分鐘一次、永遠不停的清理計時器（找 spot 一批要開好幾十局）。
 */
let obsBuilderShared: SelfPlayEngine | null = null;
const sharedObsBuilder = (): SelfPlayEngine => (obsBuilderShared ??= new SelfPlayEngine());

/** 一局怎麼打（`playMyKnightGameOnce`）。 */
export interface MyKnightPlayOptions {
  /** 玩家騎士坐哪一家、什麼角色（沒給 = 隨機）。 */
  setup?: { seat: number; role: MyKnightScenarioRole };
  /** 找 spot：每次派隊之前看公開紀錄；'no'、或整局打完都沒打到 spot → 這一局不要（回 null）。 */
  scenario?: MyKnightScenario;
  /** 備案：spot 之前要的任務結果，用壞人自己的任務牌選（只動壞人自己的牌；要紅但隊上沒壞人 → 這一局不要）。 */
  chooseCards?: boolean;
}

/**
 * 打一局（根局、分支，或找 spot 的其中一局）；找 spot 對不上 = null。`chosen` = 備案選的任務牌（完整動作紀錄的 `d`）。
 * 沒給 `scenario` 的局就是同一個種子、座位、角色下所有人照自己 AI 打出來的那一局（測試拿來對照找到的局有沒有被改過）。
 */
export async function playMyKnightGameOnce(args: MyKnightSelfGameArgs, opts: MyKnightPlayOptions): Promise<{ rec: PracticeGameRecord; chosen: number[] } | null> {
  // 房間管理員一建立就有一個清理計時器（`deleteRoom` 只刪房間，計時器會一直留著）：這一局不管怎麼結束都收掉——
  // 打完、找 spot 不要，或是還沒開打就丟錯（開局、座位／角色檢查）。
  const roomManager = new RoomManager();
  try {
    return await playOnce(roomManager, args, opts);
  } finally {
    roomManager.destroy();
  }
}

async function playOnce(roomManager: RoomManager, args: MyKnightSelfGameArgs, opts: MyKnightPlayOptions): Promise<{ rec: PracticeGameRecord; chosen: number[] } | null> {
  const now = args.now ?? Date.now;
  const pause = args.pause ?? (async (): Promise<void> => undefined);
  const startedAt = now();
  const ids = Array.from({ length: PLAYERS }, (_, i) => `P${i + 1}`);
  const room: Room = roomManager.createRoom(args.gameId, 'myknight', ids[0], { multiplier: null }, true);
  room.players[ids[0]].isBot = true;
  for (const id of ids.slice(1)) {
    room.players[id] = { id, name: id, role: null, team: null, status: 'active', isBot: true, createdAt: startedAt };
  }
  const engine = new GameEngine(room);
  const setup = opts.setup;
  // 不印每個事件；spot 的局玩家騎士坐指定的座位、角色固定（其他座位、角色照常隨機）。
  engine.configurePractice({
    playerId: ids[0],
    quietEventLog: true,
    ...(setup ? { seatIndex: setup.seat - 1, role: setup.role } : {}),
  });
  const original = Math.random;
  Math.random = seededRandom(`${args.seed}|setup`);
  try {
    engine.startGame();
  } finally {
    Math.random = original;
  }

  const obsBuilder = sharedObsBuilder();
  const roleMap = new Map<string, Role>();
  const teamMap = new Map<string, 'good' | 'evil'>();
  for (const [pid, p] of Object.entries(room.players)) {
    if (p.role) roleMap.set(pid, p.role);
    if (p.team === 'good' || p.team === 'evil') teamMap.set(pid, p.team);
  }
  const knightId = MY_KNIGHT_AGENT_ID;
  const knightRole = roleMap.get(knightId) as Role;
  const knightTeam = teamMap.get(knightId) ?? 'good';
  const knightSeatNow = Object.keys(room.players).indexOf(knightId) + 1;
  if (setup && (knightRole !== setup.role || knightSeatNow !== setup.seat)) {
    throw new Error('my-knight scenario setup failed');
  }
  // 找 spot（只有根局）：每次派隊之前看公開紀錄；打到 spot 之後不再看。分支照父線紀錄走，不看也不選牌。
  const watch = args.script ? null : opts.scenario ?? null;
  let reached = false;
  const chosen: number[] = [];
  const isEvil = (pid: string): boolean => teamMap.get(pid) === 'evil';
  /** 這一輪第幾次派隊（還沒記進派票紀錄的這一次）。 */
  const attemptNow = (): number => room.voteHistory.filter((v) => v.round === room.currentRound).length + 1;
  const voteHistory: VoteRecord[] = [];
  const questHistory: QuestRecord[] = [];
  const observe = (pid: string, phase?: PlayerObservation['gamePhase']): PlayerObservation => {
    const o = obsBuilder.buildObservation(pid, room, roleMap, teamMap, voteHistory, questHistory);
    return phase ? { ...o, gamePhase: phase } : o;
  };

  const agents = new Map<string, Agent>();
  for (const pid of ids) {
    const team = teamMap.get(pid) ?? null;
    agents.set(pid, createKnightAgent(pid, pid === knightId ? args.knightId : DEFAULT_KNIGHT_ID, roleMap.get(pid) ?? null, team) as Agent);
  }
  for (const pid of ids) {
    const o = observe(pid);
    withSeededRandom(`${args.seed}|start|${pid}`, () => agents.get(pid)!.onGameStart(o));
  }

  const entries: PracticeTraceEntry[] = [];
  const record = (e: NewEntry): PracticeTraceEntry => {
    const full: PracticeTraceEntry = { ...e, id: entries.length + 1, at: now() };
    entries.push(full);
    return full;
  };

  // 完整動作紀錄（每個座位每一步；d = 第幾個決定，從 1 起）。
  const actionLog: MyKnightActionLogItem[] = [];
  let decisions = 0;
  // 隊伍照隊長選的順序記（不排序）：之後每個決定的亂數種子含隊伍順序，重播要一模一樣才會打出同一局。
  const seatList = (obs: PlayerObservation, teamIds: readonly string[]): number[] => teamIds.map((id) => seatOf(obs, id));

  const decide = async <T>(pid: string, obs: PlayerObservation, extra: string, fn: () => T): Promise<T> => {
    await pause();
    decisions++;
    return withSeededRandom(seedFor(args.seed, obs, extra), fn);
  };

  const script = args.script;
  /** 第 `d` 個決定要不要換成父線紀錄或玩家的動作（null = 照 AI 的）。 */
  const forced = (d: number, kind: PracticeDecisionKind, seat: number): MyKnightPlayerAction | null => {
    if (!script || d > script.fork.d) return null;
    const it = script.log[d - 1];
    if (!it || it.d !== d || it.kind !== kind || it.seat !== seat) {
      throw new MyKnightReplayError(`第 ${d} 個決定對不上紀錄（${kind}／${seat}家）`);
    }
    if (d < script.fork.d) return it;
    if (script.fork.action.kind !== kind || it.e === undefined) throw new MyKnightReplayError('改的那一步不是玩家騎士的這一步');
    return script.fork.action;
  };
  /**
   * 玩家騎士這一步的紀錄：分歧點之前沿用父線的文字；分歧那一步寫玩家的理由；之後照常產生。
   * 父線紀錄裡沒有 `e` 的步不記（2026-12-14 之前照 spot 帶局面的舊局，被帶掉的騎士步沒記）。
   * 不記的步、分歧點之前的步理由還是照算一次（產生理由會用到 AI 的推理快取，跳過的話之後的決定會跟父線不一樣）；
   * 不記的步用 AI 自己選的動作算（`build(true)`），跟舊局當時算的一樣。理由要重播引擎，算得久：先讓出一次再算。
   */
  const knightEntry = async (d: number, build: (ai: boolean) => NewEntry): Promise<PracticeTraceEntry | null> => {
    await pause();
    const replaying = !!script && d < script.fork.d;
    const eid = replaying ? script!.log[d - 1]?.e : undefined;
    const kept = !replaying || eid !== undefined;
    const built = build(!kept);
    if (!kept) return null;
    const e = record(built);
    if (replaying) {
      const src = script!.parentEntries.find((x) => x.id === eid);
      if (src) {
        const keep = { id: e.id, at: e.at };
        for (const k of Object.keys(e) as Array<keyof PracticeTraceEntry>) delete e[k];
        Object.assign(e, src, keep);
      }
      return e;
    }
    if (script && d === script.fork.d) {
      e.reason = `你改的：${script.fork.note}`;
      e.rule = '玩家改的動作；之後從這一步重打';
      delete e.suspects;
      delete e.suspectsLabel;
      delete e.suspectsNote;
    }
    return e;
  };

  try {
    let loops = 0;
    while (room.state !== 'ended') {
      if (++loops > MY_KNIGHT_MAX_LOOPS) throw new Error('my-knight self game did not finish');
      // ── 派隊 ──
      if (room.state === 'voting' && room.questTeam.length === 0) {
        const leaderId = engine.getCurrentLeaderId();
        // 找 spot：這一次派隊之前看公開紀錄（第幾輪第幾次、誰當隊長、前面的任務結果）；對不上就不打了。
        if (watch && !reached) {
          const at = { round: room.currentRound, attempt: attemptNow(), leaderSeat: Object.keys(room.players).indexOf(leaderId) + 1, quests: questHistory.map((q) => q.result) };
          const verdict = myKnightScenarioCheck(watch, knightSeatNow, at);
          if (verdict === 'no') return null;
          reached = verdict === 'spot';
        }
        const leader = agents.get(leaderId)!;
        const obs = observe(leaderId, 'team_select');
        const action = await decide(leaderId, obs, '', () => leader.act(obs));
        if (action.type !== 'team_select') throw new Error('Expected team_select action');
        const d = decisions;
        const f = forced(d, 'team_propose', seatOf(obs, leaderId));
        const teamIds = f ? (f.team ?? []).map((seat) => idOfSeat(obs, seat)) : action.teamIds;
        const e = leaderId === knightId
          ? await knightEntry(d, (ai) => describeDecision(obs, { kind: 'team_propose', teamIds: ai ? action.teamIds : teamIds }, leader, knightRole, knightTeam))
          : null;
        actionLog.push({ d, seat: seatOf(obs, leaderId), kind: 'team_propose', team: seatList(obs, teamIds), ...(e ? { e: e.id } : {}) });
        try {
          engine.selectQuestTeam(teamIds);
        } catch (err) {
          if (f) throw new MyKnightReplayError(`這個隊伍在那個局面派不出去（${err instanceof Error ? err.message : 'invalid'}）`);
          throw err;
        }
        if ((room.state as string) === 'quest') {
          const latest = room.voteHistory[room.voteHistory.length - 1];
          if (latest) voteHistory.push(latest);
        }
      }

      // ── 投票 ──
      if (room.state === 'voting' && room.questTeam.length > 0) {
        const votes: Record<string, boolean> = {};
        const cast: Array<{ pid: string; obs: PlayerObservation; agent: Agent; d: number; aiVote: boolean; vote: boolean }> = [];
        for (const pid of ids) {
          const agent = agents.get(pid)!;
          const obs = observe(pid, 'team_vote');
          const action = await decide(pid, obs, '', () => agent.act(obs));
          if (action.type !== 'team_vote') throw new Error('Expected team_vote action');
          const d = decisions;
          const f = forced(d, 'team_vote', seatOf(obs, pid));
          cast.push({ pid, obs, agent, d, aiVote: action.vote, vote: f ? f.vote === true : action.vote });
        }
        for (const c of cast) {
          votes[c.pid] = c.vote;
          const e = c.pid === knightId
            ? await knightEntry(c.d, (ai) => describeDecision(c.obs, { kind: 'team_vote', vote: ai ? c.aiVote : c.vote }, c.agent, knightRole, knightTeam))
            : null;
          actionLog.push({ d: c.d, seat: seatOf(c.obs, c.pid), kind: 'team_vote', vote: c.vote, ...(e ? { e: e.id } : {}) });
        }
        for (const [pid, vote] of Object.entries(votes)) {
          engine.submitVote(pid, vote);
          if ((room.state as string) !== 'voting') break;
        }
        const latest = room.voteHistory[room.voteHistory.length - 1];
        if (latest) voteHistory.push(latest);
        if ((room.state as string) === 'ended') break;
      }

      // ── 任務 ──
      if (room.state === 'quest') {
        const team = ids.filter((pid) => room.questTeam.includes(pid));
        const preRound = room.currentRound;
        const preTeam = [...room.questTeam];
        let fails = 0;
        // 備案（找 spot 自然打一直對不上）：spot 之前要的任務結果用壞人自己的任務牌選——要藍 → 壞人出成功；
        // 要紅 → 前面沒人出失敗的話，隊上最後一個壞人出失敗。隊上沒有壞人就紅不了（不換人）→ 這一局不要。
        const need = watch && !reached && opts.chooseCards ? (watch.quests[preRound - 1] ?? null) : null;
        const lastEvil = need === 'fail' ? [...team].reverse().find(isEvil) : undefined;
        if (need === 'fail' && !lastEvil) return null;
        for (const pid of team) {
          const agent = agents.get(pid)!;
          const obs = observe(pid, 'quest_vote');
          const action = await decide(pid, obs, '', () => agent.act(obs));
          if (action.type !== 'quest_vote') throw new Error('Expected quest_vote action');
          const d = decisions;
          const f = forced(d, 'quest_card', seatOf(obs, pid));
          let card: 'success' | 'fail' = f ? (f.card === 'fail' ? 'fail' : 'success') : action.vote;
          if (f && card === 'fail' && teamMap.get(pid) !== 'evil') throw new MyKnightReplayError('好人只能出成功');
          if (need && isEvil(pid)) {
            const pick = need === 'success' ? 'success' : pid === lastEvil && fails === 0 ? 'fail' : card;
            if (pick !== card) {
              card = pick;
              chosen.push(d);
            }
          }
          const e = pid === knightId ? await knightEntry(d, (ai) => describeDecision(obs, { kind: 'quest_card', card: ai ? action.vote : card }, agent, knightRole, knightTeam)) : null;
          actionLog.push({ d, seat: seatOf(obs, pid), kind: 'quest_card', card, ...(e ? { e: e.id } : {}) });
          if (card === 'fail') fails++;
          engine.submitQuestVote(pid, card);
          if ((room.state as string) !== 'quest') break;
        }
        const result = room.questResults[preRound - 1] ?? (fails > 0 ? 'fail' : 'success');
        questHistory.push({ round: preRound, team: preTeam, result: result as 'success' | 'fail', failCount: fails });
        if ((room.state as string) === 'ended') break;
      }

      // ── 湖中女神 ──
      if (room.state === 'lady_of_the_lake') {
        const holderId = room.ladyOfTheLakeHolder!;
        const used = new Set(room.ladyOfTheLakeUsed ?? []);
        const holder = agents.get(holderId);
        const valid = Object.keys(room.players).filter((id) => id !== holderId && !used.has(id));
        if (holder && valid.length > 0 && hasLakeApi(holder)) {
          const obs = observe(holderId);
          const holderSeat = seatOf(obs, holderId);
          const aiTarget = await decide(holderId, obs, 'lake', () => holder.pickLakeTarget!(obs, valid));
          const dTarget = decisions;
          const fTarget = forced(dTarget, 'lake_target', holderSeat);
          const targetId = fTarget ? idOfSeat(obs, fTarget.target ?? 0) : aiTarget;
          if (fTarget && !valid.includes(targetId)) throw new MyKnightReplayError('那一家在那個局面不能湖');
          engine.submitLadyOfTheLakeTarget(holderId, targetId);
          const actual = teamMap.get(targetId);
          const aiClaim = await decide(holderId, obs, `claim-${targetId}`, () => holder.declareLake!(obs, targetId, actual));
          const dClaim = decisions;
          const fClaim = forced(dClaim, 'lake_declare', holderSeat);
          const claim = fClaim ? (fClaim.claim === 'good' || fClaim.claim === 'evil' ? fClaim.claim : null) : aiClaim;
          const mine = holderId === knightId;
          const eTarget = mine ? await knightEntry(dTarget, () => describeDecision(obs, { kind: 'lake_target', targetId, eligible: valid }, holder, knightRole, knightTeam)) : null;
          const eClaim = mine ? await knightEntry(dClaim, () => describeDecision(obs, { kind: 'lake_declare', targetId, claim, actual }, holder, knightRole, knightTeam)) : null;
          actionLog.push({ d: dTarget, seat: holderSeat, kind: 'lake_target', target: seatOf(obs, targetId), ...(eTarget ? { e: eTarget.id } : {}) });
          actionLog.push({ d: dClaim, seat: holderSeat, kind: 'lake_declare', target: seatOf(obs, targetId), claim, ...(eClaim ? { e: eClaim.id } : {}) });
          if (claim !== null) {
            try { engine.declareLakeResult(holderId, claim); } catch { /* 宣告失敗不擋流程 */ }
          }
        }
        engine.completeLadyPhase();
        if ((room.state as string) === 'ended') break;
        continue;
      }

      // ── 刺殺 ──
      if (room.state === 'discussion') {
        const killer = assassinatorRole(roleMap.values());
        const assassinId = killer ? ids.find((pid) => roleMap.get(pid) === killer) : undefined;
        if (!assassinId) break;
        const agent = agents.get(assassinId)!;
        const obs = observe(assassinId, 'assassination');
        const action = await decide(assassinId, obs, '', () => agent.act(obs));
        if (action.type !== 'assassinate') throw new Error('Expected assassinate action');
        const d = decisions;
        const f = forced(d, 'assassinate', seatOf(obs, assassinId));
        const targetId = f ? idOfSeat(obs, f.target ?? 0) : action.targetId;
        if (f && (targetId === assassinId)) throw new MyKnightReplayError('不能刺殺自己');
        const e = assassinId === knightId ? await knightEntry(d, () => describeDecision(obs, { kind: 'assassinate', targetId }, agent, knightRole, knightTeam)) : null;
        actionLog.push({ d, seat: seatOf(obs, assassinId), kind: 'assassinate', target: seatOf(obs, targetId), ...(e ? { e: e.id } : {}) });
        try {
          engine.submitAssassination(assassinId, targetId);
        } catch (err) {
          if (f) throw new MyKnightReplayError(`那一家在那個局面不能刺（${err instanceof Error ? err.message : 'invalid'}）`);
          throw err;
        }
        break;
      }
    }

    // 找 spot：整局打完都沒打到 spot（例如任務先三紅三藍結束）→ 這一局不要。
    if (watch && !reached) return null;
    const endedAt = now();
    const seatIds = Object.keys(room.players);
    const knightSeat = seatIds.indexOf(knightId) + 1;
    let baike = 0;
    const seats: PracticeSeatInfo[] = seatIds.map((pid, i) => {
      const p = room.players[pid];
      const mine = pid === knightId;
      const name = mine ? `${args.knightName}_01` : `${DEFAULT_KNIGHT_NAME}_${String(++baike).padStart(2, '0')}`;
      return {
        seat: i + 1,
        playerId: pid,
        name,
        role: p.role ?? null,
        team: p.team === 'good' || p.team === 'evil' ? p.team : null,
        isBot: true,
        knightId: mine ? args.knightId : DEFAULT_KNIGHT_ID,
        knightName: mine ? args.knightName : DEFAULT_KNIGHT_NAME,
      };
    });
    const rec = buildPracticeGameRecord({
      room,
      session: {
        roomId: args.gameId,
        ownerId: knightId,
        createdAt: startedAt,
        endedAt,
        entries,
        flaggedEntryIds: new Set<number>(),
        exploit: null,
        exploitDecisionsWritten: false,
      },
      seats,
    });
    // 牌譜裡座位名都留著（都是機器人；buildPracticeGameRecord 只清真人座位的名字）。
    rec.humanSeat = knightSeat;
    rec.source = MY_KNIGHT_SELF_SOURCE;
    rec.myKnight = {
      ...args.batch,
      seed: args.seed,
      knightId: args.knightId,
      knightName: args.knightName,
      knightSeat,
      ...(args.scenario ? { scenario: { id: args.scenario.id, role: args.scenario.role } } : {}),
      reviews: {},
      actionLog,
      branches: [],
    };
    return { rec, chosen };
  } finally {
    engine.cleanup();
    // 這一局的推理快取（一局一份，#435）用不到了：馬上放掉，不留到被別的局擠掉（找 spot 一批會打好幾十局）。
    releaseSpectrumGame(gameIdOf(room));
    clearSharedRecords();
  }
}
