/**
 * 「我的 AI 打 10 局」的一局（站長 2026-12-09 規格；方案文件 `docs/ai/my_knight_self_games_plan.md`）。
 *
 * 桌型：10 席裡 1 席是玩家自己的 AI騎士（`createKnightAgent`，跟正式對局一樣：騎士的開關 → 練習層 → 網站第 2 層 → 殘差層），
 * 其他 9 席都是百科AI。玩家騎士的座位與角色每局隨機（開局的洗座位、發角色用 `${seed}|setup` 的亂數），
 * 每個決定用 (seed, 座位, 局面) 的亂數（同擂台 `arena/table.ts`）：同一個種子、同樣的騎士開關 → 同一局。
 *
 * 跟 `SelfPlayEngine.runGame` 同一套流程，差別：
 *   - 每一個決定之前呼叫 `pause()`（伺服器上讓出事件迴圈；有真人在打時慢一點），正在打的局不會卡。
 *   - 全域的 `Math.random` 只在同步的開局那一段換掉（中途讓出時不能讓別人的局用到這一局的亂數），之後每個決定各自包 `withSeededRandom`。
 *   - 沒有計時器（`timerConfig.multiplier = null`）、不印每個事件、不存任何對局紀錄（不進戰績、學習語料、自我對打紀錄）。
 *   - 只記玩家騎士那一席的每一步與理由（同練習局的理由產生器 `ai/explain.ts`）；百科AI 的動作只在派票紀錄裡。
 *
 * 完整動作紀錄（`myKnight.actionLog`）：每一個座位的每一個決定（派隊、投票、任務牌、湖中、刺殺）依序記下來。
 * 下一張 PR 的樹狀 if 世界線（玩家把騎士的某一步改成自己的動作、從那一步接著打完）要靠它把分歧點之前的局面一步不差地重播出來
 * ——就算玩家之後調了騎士的開關，分歧點之前也照紀錄走。
 */
import type { Role, Room } from '@avalon/shared';
import type { AvalonAgent, PlayerObservation, QuestRecord, VoteRecord } from '../ai/types';
import { SelfPlayEngine } from '../ai/SelfPlayEngine';
import { seededRandom, withSeededRandom } from '../ai/benchmark/agreement';
import {
  explainAssassination,
  explainLakeClaim,
  explainLakeTarget,
  explainQuestCard,
  explainTeamProposal,
  explainTeamVote,
  type DecisionExplanation,
} from '../ai/explain';
import { assassinatorRole } from '../game/assassinator';
import { GameEngine } from '../game/GameEngine';
import { RoomManager } from '../game/RoomManager';
import { hasLakeApi } from '../ai/LakePolicy';
import { createKnightAgent, DEFAULT_KNIGHT_ID, DEFAULT_KNIGHT_NAME } from '../arena/knights';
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
export function describeDecision(obs: PlayerObservation, input: Input, agent: AvalonAgent | undefined, role: Role, team: 'good' | 'evil'): NewEntry {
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
      explain = (): DecisionExplanation => explainLakeTarget(obs, input.targetId, input.eligible);
      break;
    case 'lake_declare':
      action = input.claim === null
        ? `不公開 ${seatLabelZh(seatOf(obs, input.targetId))} 的湖中結果`
        : `宣告 ${seatLabelZh(seatOf(obs, input.targetId))} 是${input.claim === 'good' ? '好人' : '壞人'}`;
      detail = { target: seatOf(obs, input.targetId), claim: input.claim, actual: input.actual };
      explain = (): DecisionExplanation => explainLakeClaim(obs, input.targetId, input.actual, input.claim);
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

/** 打一局，回傳存進「我的練習局」的紀錄（`source: 'myKnightSelf'`；玩家欄、讀取碼由呼叫端加）。 */
export async function playMyKnightSelfGame(args: MyKnightSelfGameArgs): Promise<PracticeGameRecord> {
  const now = args.now ?? Date.now;
  const pause = args.pause ?? (async (): Promise<void> => undefined);
  const startedAt = now();
  const ids = Array.from({ length: PLAYERS }, (_, i) => `P${i + 1}`);
  const roomManager = new RoomManager();
  const room: Room = roomManager.createRoom(args.gameId, 'myknight', ids[0], { multiplier: null }, true);
  room.players[ids[0]].isBot = true;
  for (const id of ids.slice(1)) {
    room.players[id] = { id, name: id, role: null, team: null, status: 'active', isBot: true, createdAt: startedAt };
  }
  const engine = new GameEngine(room);
  // 只為了不印每個事件（沒有指定座位、角色、順序 → 洗座位、發角色照常隨機）。
  engine.configurePractice({ playerId: ids[0], quietEventLog: true });
  const original = Math.random;
  Math.random = seededRandom(`${args.seed}|setup`);
  try {
    engine.startGame();
  } finally {
    Math.random = original;
  }

  const obsBuilder = new SelfPlayEngine();
  const roleMap = new Map<string, Role>();
  const teamMap = new Map<string, 'good' | 'evil'>();
  for (const [pid, p] of Object.entries(room.players)) {
    if (p.role) roleMap.set(pid, p.role);
    if (p.team === 'good' || p.team === 'evil') teamMap.set(pid, p.team);
  }
  const knightId = MY_KNIGHT_AGENT_ID;
  const knightRole = roleMap.get(knightId) as Role;
  const knightTeam = teamMap.get(knightId) ?? 'good';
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

  /** 理由要重播引擎，算得久：先讓出一次再算。 */
  const note = async (fn: () => NewEntry): Promise<PracticeTraceEntry> => {
    await pause();
    return record(fn());
  };
  const decide = async <T>(pid: string, obs: PlayerObservation, extra: string, fn: () => T): Promise<T> => {
    await pause();
    decisions++;
    return withSeededRandom(seedFor(args.seed, obs, extra), fn);
  };

  try {
    let loops = 0;
    while (room.state !== 'ended') {
      if (++loops > MY_KNIGHT_MAX_LOOPS) throw new Error('my-knight self game did not finish');
      // ── 派隊 ──
      if (room.state === 'voting' && room.questTeam.length === 0) {
        const leaderId = engine.getCurrentLeaderId();
        const leader = agents.get(leaderId)!;
        const obs = observe(leaderId, 'team_select');
        const action = await decide(leaderId, obs, '', () => leader.act(obs));
        if (action.type !== 'team_select') throw new Error('Expected team_select action');
        const d = decisions;
        const e = leaderId === knightId
          ? await note(() => describeDecision(obs, { kind: 'team_propose', teamIds: action.teamIds }, leader, knightRole, knightTeam))
          : null;
        actionLog.push({ d, seat: seatOf(obs, leaderId), kind: 'team_propose', team: seatList(obs, action.teamIds), ...(e ? { e: e.id } : {}) });
        engine.selectQuestTeam(action.teamIds);
        if ((room.state as string) === 'quest') {
          const latest = room.voteHistory[room.voteHistory.length - 1];
          if (latest) voteHistory.push(latest);
        }
      }

      // ── 投票 ──
      if (room.state === 'voting' && room.questTeam.length > 0) {
        const votes: Record<string, boolean> = {};
        for (const pid of ids) {
          const agent = agents.get(pid)!;
          const obs = observe(pid, 'team_vote');
          const action = await decide(pid, obs, '', () => agent.act(obs));
          if (action.type !== 'team_vote') throw new Error('Expected team_vote action');
          votes[pid] = action.vote;
          const d = decisions;
          const e = pid === knightId ? await note(() => describeDecision(obs, { kind: 'team_vote', vote: action.vote }, agent, knightRole, knightTeam)) : null;
          actionLog.push({ d, seat: seatOf(obs, pid), kind: 'team_vote', vote: action.vote, ...(e ? { e: e.id } : {}) });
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
        for (const pid of team) {
          const agent = agents.get(pid)!;
          const obs = observe(pid, 'quest_vote');
          const action = await decide(pid, obs, '', () => agent.act(obs));
          if (action.type !== 'quest_vote') throw new Error('Expected quest_vote action');
          const d = decisions;
          const e = pid === knightId ? await note(() => describeDecision(obs, { kind: 'quest_card', card: action.vote }, agent, knightRole, knightTeam)) : null;
          actionLog.push({ d, seat: seatOf(obs, pid), kind: 'quest_card', card: action.vote, ...(e ? { e: e.id } : {}) });
          if (action.vote === 'fail') fails++;
          engine.submitQuestVote(pid, action.vote);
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
          const targetId = await decide(holderId, obs, 'lake', () => holder.pickLakeTarget!(obs, valid));
          const dTarget = decisions;
          engine.submitLadyOfTheLakeTarget(holderId, targetId);
          const actual = teamMap.get(targetId);
          const claim = await decide(holderId, obs, `claim-${targetId}`, () => holder.declareLake!(obs, targetId, actual));
          const dClaim = decisions;
          const mine = holderId === knightId;
          const eTarget = mine ? await note(() => describeDecision(obs, { kind: 'lake_target', targetId, eligible: valid }, holder, knightRole, knightTeam)) : null;
          const eClaim = mine ? await note(() => describeDecision(obs, { kind: 'lake_declare', targetId, claim, actual }, holder, knightRole, knightTeam)) : null;
          const holderSeat = seatOf(obs, holderId);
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
        const e = assassinId === knightId ? await note(() => describeDecision(obs, { kind: 'assassinate', targetId: action.targetId }, agent, knightRole, knightTeam)) : null;
        actionLog.push({ d, seat: seatOf(obs, assassinId), kind: 'assassinate', target: seatOf(obs, action.targetId), ...(e ? { e: e.id } : {}) });
        engine.submitAssassination(assassinId, action.targetId);
        break;
      }
    }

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
      reviews: {},
      actionLog,
      branches: [],
    };
    return rec;
  } finally {
    engine.cleanup();
    roomManager.deleteRoom(args.gameId);
  }
}
