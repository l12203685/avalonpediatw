import { describe, it, expect } from 'vitest';
import { v4 as uuidv4 } from 'uuid';
import type { Role, VoteRecord } from '@avalon/shared';
import { GameEngine } from '../game/GameEngine';
import { RoomManager } from '../game/RoomManager';
import { HeuristicAgent } from './HeuristicAgent';
import { SelfPlayEngine } from './SelfPlayEngine';
import type { AvalonAgent, PlayerObservation } from './types';
import { ForwardAgent } from './forward/ForwardAgent';
import { IRON_TRACE } from './IronGate';
import { isForwardRoutingActive } from './explain';
import { consensusActRB, machineOf, teamViolates } from './consensus/ConsensusTeam';
import type { AgentTuning } from './AgentTuning';
import { isPercivalR1SpillLeaderVote } from './PercivalR1Lead';
import { certainlyPasses } from './Realism91';
import { buildCertainty } from './belief/Certainty';
import { loyalViewOf } from './RedR1Teammate';
import { leaderSelfApproveReason } from './GoodLeadConsistent';
import { merlinSeatLoyalObs } from './MerlinLoyalBase';

/**
 * Edward 2026-04-24 batch 8 — R1-R2 zero-anomaly invariant.
 *
 * Verbatim:「R1~R2 是不能有異常票的」(22:38).
 *
 * Batch 2 installed the good-faction R1-R2 guard; batch 4 promoted it
 * cross-faction (evil also suppressed). Batch 7 wired Oberon's strategy.
 * Batch 8 asserts the invariant holds over a 100-game self-play sample:
 *   - Every R1-R2 vote record must be zero-anomaly:
 *       * On-team players approve (no inner-black rejects)
 *       * Off-team players reject (no outer-white approves)
 *
 * Rationale: this is the single "uncommon distraction" signal Edward
 * pointed to — a single outer-white or inner-black in R1-R2 poisons
 * suspicion-model training data. By asserting 0/0 across 100 games
 * × 10 players × up-to-5 attempts/round × 2 rounds, we catch any
 * residual branch that leaks anomalies.
 */

interface AnomalyReport {
  gameIdx: number;
  roomId:  string;
  round:   number;
  attempt: number;
  leader:  string;
  team:    string[];
  innerBlacks: string[];
  outerWhites: string[];
}

/**
 * Run a single 10-player heuristic self-play game and return the full
 * voteHistory + roomId. Uses GameEngine + RoomManager directly so we
 * get access to the raw voteHistory after the game ends.
 */
async function runOneR1R2Game(gameIdx: number): Promise<{ roomId: string; voteHistory: VoteRecord[] }> {
  // Issue #475: this 2026-04-24 batch-8 invariant tests the baseline HeuristicAgent path
  // directly via actDirect() (production ForwardAgent routing is covered by ForwardRoutingParity.test.ts).
  const agents: AvalonAgent[] = Array.from(
    { length: 10 },
    (_, i) => {
      const inner = new HeuristicAgent(`H-${String(i + 1).padStart(2, '0')}`, 'hard');
      return {
        agentId: inner.agentId,
        name: inner.name,
        onGameStart: (obs: PlayerObservation) => inner.onGameStart(obs),
        onGameEnd: (obs: PlayerObservation, won: boolean) => inner.onGameEnd(obs, won),
        act: (obs: PlayerObservation) => inner.actDirect(obs),
      };
    },
  );

  const roomManager = new RoomManager();
  const roomId = `AI-${uuidv4().slice(0, 8).toUpperCase()}`;
  const hostId = agents[0].agentId;
  const room = roomManager.createRoom(roomId, `AI-${hostId}`, hostId);
  for (const a of agents.slice(1)) {
    room.players[a.agentId] = {
      id: a.agentId,
      name: a.agentId,
      role: null,
      team: null,
      status: 'active',
      createdAt: Date.now(),
    };
  }
  room.roleOptions = {
    ...(room.roleOptions ?? { percival: true, morgana: true, oberon: true, mordred: true }),
    ladyOfTheLake: true,
    ladyStart: 'seat0',
  };

  const engine = new GameEngine(room);
  engine.startGame();

  const lakePicker = new SelfPlayEngine();

  const roleMap = new Map<string, Role>();
  const teamMap = new Map<string, 'good' | 'evil'>();
  for (const [pid, p] of Object.entries(room.players)) {
    if (p.role) roleMap.set(pid, p.role);
    if (p.team) teamMap.set(pid, p.team as 'good' | 'evil');
  }

  const voteHistory: VoteRecord[] = [];
  const questHistory = room.questHistory;

  for (const a of agents) a.onGameStart(buildObs(a.agentId, room, roleMap, teamMap, voteHistory, questHistory));

  let safety = 0;
  while (room.state !== 'ended' && safety < 500) {
    safety++;
    if (room.state === 'voting' && room.questTeam.length === 0) {
      const leaderId = engine.getCurrentLeaderId();
      const leader = agents.find(a => a.agentId === leaderId)!;
      const obs = buildObs(leader.agentId, room, roleMap, teamMap, voteHistory, questHistory);
      const action = leader.act({ ...obs, gamePhase: 'team_select' });
      if (action.type !== 'team_select') throw new Error('Expected team_select');
      engine.selectQuestTeam(action.teamIds);

      // Forced-mission jump support (batch 8).
      if ((room.state as string) === 'quest') {
        const latest = room.voteHistory[room.voteHistory.length - 1];
        if (latest) voteHistory.push(latest);
      }
      continue;
    }
    if (room.state === 'voting' && room.questTeam.length > 0) {
      const votes: Record<string, boolean> = {};
      for (const a of agents) {
        const obs = buildObs(a.agentId, room, roleMap, teamMap, voteHistory, questHistory);
        const action = a.act({ ...obs, gamePhase: 'team_vote' });
        if (action.type !== 'team_vote') throw new Error('Expected team_vote');
        votes[a.agentId] = action.vote;
      }
      for (const [pid, v] of Object.entries(votes)) {
        engine.submitVote(pid, v);
        if ((room.state as string) !== 'voting') break;
      }
      const latest = room.voteHistory[room.voteHistory.length - 1];
      if (latest) voteHistory.push(latest);
      continue;
    }
    if (room.state === 'quest') {
      const teamAgents = agents.filter(a => room.questTeam.includes(a.agentId));
      for (const a of teamAgents) {
        const obs = buildObs(a.agentId, room, roleMap, teamMap, voteHistory, questHistory);
        const action = a.act({ ...obs, gamePhase: 'quest_vote' });
        if (action.type !== 'quest_vote') throw new Error('Expected quest_vote');
        engine.submitQuestVote(a.agentId, action.vote);
        if ((room.state as string) !== 'quest') break;
      }
      continue;
    }
    if (room.state === 'lady_of_the_lake') {
      const holderId = room.ladyOfTheLakeHolder!;
      const used = new Set(room.ladyOfTheLakeUsed ?? []);
      const validTargets = Object.keys(room.players).filter(id => id !== holderId && !used.has(id));
      if (validTargets.length > 0) {
        const obs = buildObs(holderId, room, roleMap, teamMap, voteHistory, questHistory);
        const holderTeam = teamMap.get(holderId);
        const targetId = lakePicker.pickLadyTarget(holderTeam, obs, validTargets);
        engine.submitLadyOfTheLakeTarget(holderId, targetId);
        const actualTeam = teamMap.get(targetId);
        const claim = lakePicker.decideLakeAnnouncement(holderTeam, targetId, obs, actualTeam);
        if (claim !== null) {
          try { engine.declareLakeResult(holderId, claim); } catch { /* best-effort */ }
        }
        engine.completeLadyPhase();
      } else {
        engine.completeLadyPhase();
      }
      continue;
    }
    if (room.state === 'discussion') {
      const assassin = agents.find(a => roleMap.get(a.agentId) === 'assassin');
      if (!assassin) break;
      const obs = buildObs(assassin.agentId, room, roleMap, teamMap, voteHistory, questHistory);
      const action = assassin.act({ ...obs, gamePhase: 'assassination' });
      if (action.type !== 'assassinate') throw new Error('Expected assassinate');
      engine.submitAssassination(assassin.agentId, action.targetId);
      break;
    }
  }

  void gameIdx;
  const fullVoteHistory = [...room.voteHistory];
  roomManager.deleteRoom(roomId);
  roomManager.destroy();
  return { roomId, voteHistory: fullVoteHistory };
}

function buildObs(
  playerId: string,
  room: ReturnType<RoomManager['createRoom']>,
  roleMap: Map<string, Role>,
  teamMap: Map<string, 'good' | 'evil'>,
  voteHistory: VoteRecord[],
  questHistory: typeof room.questHistory,
): PlayerObservation {
  const myRole = roleMap.get(playerId) ?? 'loyal';
  const myTeam = teamMap.get(playerId) ?? 'good';
  const playerIds = Object.keys(room.players);
  const currentLeader = playerIds[room.leaderIndex % playerIds.length];
  const knownEvils = getKnownEvils(playerId, myRole, roleMap, teamMap);
  const knownWizards = myRole === 'percival'
    ? Array.from(roleMap.entries())
        .filter(([id, r]) => (r === 'merlin' || r === 'morgana') && id !== playerId)
        .map(([id]) => id)
    : undefined;

  let gamePhase: PlayerObservation['gamePhase'] = 'team_select';
  if (room.state === 'discussion') gamePhase = 'assassination';
  else if (room.state === 'quest') gamePhase = 'quest_vote';
  else if (room.questTeam.length > 0) gamePhase = 'team_vote';

  const allEvilIds = myRole === 'assassin' && gamePhase === 'assassination'
    ? Array.from(teamMap.entries()).filter(([, t]) => t === 'evil').map(([id]) => id)
    : undefined;

  return {
    myPlayerId: playerId,
    myRole,
    myTeam,
    playerCount: playerIds.length,
    allPlayerIds: playerIds,
    knownEvils,
    knownWizards,
    allEvilIds,
    currentRound: room.currentRound,
    currentLeader,
    failCount: room.failCount,
    questResults: room.questResults.filter((r): r is 'success' | 'fail' => r !== 'pending'),
    gamePhase,
    voteHistory: [...voteHistory],
    questHistory: [...questHistory],
    proposedTeam: [...room.questTeam],
  };
}

function getKnownEvils(
  pid: string,
  role: Role,
  roleMap: Map<string, Role>,
  teamMap: Map<string, 'good' | 'evil'>,
): string[] {
  switch (role) {
    case 'merlin':
      // Edward 2026-04-26 spec: Merlin sees ALL evil except Mordred.
      // Oberon IS visible to Merlin (canonical Avalon thumbs-up).
      return Array.from(teamMap.entries())
        .filter(([id, t]) => t === 'evil' && id !== pid && roleMap.get(id) !== 'mordred')
        .map(([id]) => id);
    case 'percival':
      return Array.from(roleMap.entries())
        .filter(([id, r]) => (r === 'merlin' || r === 'morgana') && id !== pid)
        .map(([id]) => id);
    case 'assassin':
    case 'morgana':
    case 'mordred':
      return Array.from(teamMap.entries())
        .filter(([id, t]) => t === 'evil' && roleMap.get(id) !== 'oberon' && id !== pid)
        .map(([id]) => id);
    default:
      return [];
  }
}

describe('HeuristicAgent · batch 8 R1-R2 zero-anomaly assertion (100 games)', () => {
  it('0 role-leak anomalies across 100 heuristic self-play games in R1 and R2', async () => {
    const GAMES = 100;
    const anomalies: AnomalyReport[] = [];

    for (let g = 0; g < GAMES; g++) {
      const { roomId, voteHistory } = await runOneR1R2Game(g);

      // Issue #488 C：這裡原本有一條「第 2 局的隊含第 1 局任務隊員就不算」的豁免（batch 4 的 `hasFailedMemberEarly`）。它有兩個問題：
      // (1) 寫成連第 1 局成功也算，等於第 2 局幾乎都不檢查；(2) 它對應的程式早就不在了——Edward 2026-04-30「R1R2 都先只能投正常票吧」
      // 把基準路徑的第 1、2 局鎖成絕對正常票，明文取代那條例外（`HeuristicAgent.voteOnTeam` 的註解）。所以基準路徑這裡不留任何豁免。
      for (const v of voteHistory) {
        if (v.round > 2) continue;
        // Skip forced missions (5th proposal). Edward batch 8:
        // 「強制局也不用投票」— the engine synthesises a unanimous-approve
        // record for these; off-team approves there are FORCED, not
        // agent-driven anomalies.
        if (v.attempt >= 5) continue;

        const teamSet = new Set(v.team);
        const innerBlacks: string[] = [];
        const outerWhites: string[] = [];
        for (const [pid, approved] of Object.entries(v.votes)) {
          if (teamSet.has(pid) && approved === false) innerBlacks.push(pid);
          if (!teamSet.has(pid) && approved === true) outerWhites.push(pid);
        }
        if (innerBlacks.length > 0 || outerWhites.length > 0) {
          anomalies.push({
            gameIdx: g,
            roomId,
            round: v.round,
            attempt: v.attempt,
            leader: v.leader,
            team: [...v.team],
            innerBlacks,
            outerWhites,
          });
        }
      }
    }

    if (anomalies.length > 0) {
      const preview = anomalies.slice(0, 5).map(a =>
        `game#${a.gameIdx} room=${a.roomId} R${a.round}-P${a.attempt} ` +
        `leader=${a.leader} team=[${a.team.join(',')}] ` +
        `inner-black=[${a.innerBlacks.join(',')}] ` +
        `outer-white=[${a.outerWhites.join(',')}]`
      ).join('\n');
      throw new Error(
        `R1-R2 role-leak anomaly invariant violated: ${anomalies.length} anomaly vote(s) across ${GAMES} games.\n` +
        `First 5:\n${preview}`,
      );
    }

    expect(anomalies.length).toBe(0);
  }, 180_000);
});

// ── Issue #488 B／C — 正式路徑（ForwardAgent）的第 1、2 局異常票 ─────────────────────────────
//
// 上面那個測試走的是基準路徑（`actDirect()`）。正式站走的是 `act()` → ForwardAgent，它在基準的正常票之後還有好幾層會改票，
// 這個測試直接在正式路徑上跑 5～10 人局，逐張檢查第 1、2 局（非強制）的異常票是哪一條規則投的。
//
// 站長的規則與文件明載的例外（`docs/ai/logic_first.md` D3、`docs/ai/iron_logic_full.md`）：
//   - 2026-04-24「R1~R2 是不能有異常票的」；2026-04-30 鎖成絕對正常票；2026-10-14 維持。
//   - 2026-11-04 改成**分階段解除**：① 忠臣用公開資訊、有把握時可以開（尾家外白 `loyalTailWhite`，軌跡字樣 D3 stage 1）；
//     ② 梅林／派西維爾只在「同樣公開資訊下的忠臣也會開」的範圍內開（`mpTailWhite`，軌跡字樣 D3 stage 2）。
//   - 表壞認定規則（2026-11-30）與鐵邏輯（2026-12-05）：公開確定的事實任何人都讀得到，第 1、2 局也成立（例如隊上有公開證明是紅的人就不贊成）。
//   - 共識層的五格鐵規則（2026-12-05，`consensus/ConsensusTeam.ts`，只有 10 人局）：隊上有鐵紅／偏紅就反對，藍方在隊上也一樣（內黑）。
//   - 強制局（第 5 次提議）不投票。
//   - 派西 1-1 外灑（2026-12-10，`percivalR1Seats`，PercivalR1Lead.ts，docs/ai/PERCIVAL_CALIBRATION.md）：Edward「先決定要不要外灑」
//     「派法本身就是資訊傳遞的過程」「當然是全套用」——派西隊長 1-1 不派自己時，對自己派的隊投贊成（外白）。只限這一張：
//     派西、隊長是自己、第 1 局第 1 次提議、自己不在隊上。
// 除此之外的第 1、2 局異常票都算違反：尤其是用私人資訊開的（梅林靠看得到的紅「省時間」外白：5 人 600 局 256 張、全部是梅林），
// 以及紅方做了忠臣不會做的事（第 67 回合的第 2 局內黑：機器人桌第 1、2 局的內黑 100% 是紅方）。
describe('production path (ForwardAgent) · R1–R2 anomaly votes only where the owner\'s rulings allow them (Issue #488)', () => {
  /** Seeded random stream whose position can be read (`state`), so a decision can be replayed from the same point. */
  function mulberry32(seed: number): (() => number) & { state: () => number } {
    let a = seed >>> 0;
    const next = (): number => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return Object.assign(next, { state: () => a });
  }
  const CONSENSUS = 'consensus layer (consensusLayerRB): a lean-red / iron-red seat on the team';
  interface Anomaly {
    players: number; game: number; role: string; round: number; attempt: number; kind: 'inner black' | 'outer white'; rule: string; spillLeader: boolean;
    /** 自己派的隊（`leaderSelfApproveReason`：這一次的隊長，或這一局自己派過、又被別人照派）。 */
    ownTeam: boolean;
    /** 坐在同一個位置、不看拇指／看得到的紅的忠臣，共識層的格子也說這一隊要反對（只在共識層的內黑上算）。 */
    seatLoyalRejects: boolean | null;
  }
  /**
   * `rules488` 位元 4、8 開著（預設）時共識層內黑的範圍（Issue #488 C 的規則面）：不對自己派的隊投反對（百科 wiki-148〈自派自黑？〉）；
   * 派西維爾的內黑要同座位的忠臣的格子也反對（站長 2026-11-04「忠臣做得到 梅林跟派西維爾才能做」）。
   */
  function allowedStrict(a: Anomaly): boolean {
    if (!allowed(a)) return false;
    if (a.rule !== CONSENSUS) return true;
    return !a.ownTeam && (a.role !== 'percival' || a.seatLoyalRejects === true);
  }
  /** The documented exceptions, by the rule the vote came from (the decision trace of a shadow replay). */
  function allowed(a: Anomaly): boolean {
    // 派西 1-1 外灑：隊長對自己的隊投贊成（Edward 2026-12-10「當然是全套用」）。
    if (a.spillLeader) {
      return a.players === 10 && a.role === 'percival' && a.kind === 'outer white' && a.round === 1 && a.attempt === 1
        && a.rule.includes('leader approves its own team');
    }
    if (a.rule.includes('D3 stage 1')) return a.role === 'loyal' && a.kind === 'outer white';
    if (a.rule.includes('D3 stage 2')) return (a.role === 'merlin' || a.role === 'percival') && a.kind === 'outer white';
    if (a.rule === CONSENSUS) return a.players === 10 && a.kind === 'inner black' && ['loyal', 'percival', 'merlin'].includes(a.role);
    return a.rule.includes(IRON_TRACE) || a.rule.includes('表壞認定規則');
  }
  /** 第 3 局起（非強制）的每一張票：`rule()` = 投出這一張的規則（影子重播）。 */
  type LateVote = (v: { obs: PlayerObservation; vote: boolean; rule: () => string }) => void;
  async function scan(players: number, games: number, tuning?: Partial<AgentTuning>, first = 0, late?: LateVote): Promise<{ votes: number; anomalies: Anomaly[] }> {
    const original = Math.random;
    const anomalies: Anomaly[] = [];
    let votes = 0;
    try {
      for (let g = first; g < first + games; g++) {
        const stream = mulberry32(4880000 + players * 1000 + g);
        Math.random = stream;
        const agents: AvalonAgent[] = Array.from({ length: players }, (_, i) => {
          const inner = new HeuristicAgent(`P${i + 1}`, undefined, undefined, tuning);
          return {
            agentId: inner.agentId,
            name: inner.name,
            onGameStart: (obs: PlayerObservation) => inner.onGameStart(obs),
            onGameEnd: (obs: PlayerObservation, won: boolean) => inner.onGameEnd(obs, won),
            act: (obs: PlayerObservation) => {
              const before = stream.state();
              const action = inner.act(obs);
              if (obs.gamePhase !== 'team_vote' || action.type !== 'team_vote' || (obs.failCount ?? 0) >= 4) return action;
              // Which rule cast it: the same decision replayed on a shadow agent from the same point of the random stream
              // (on a copy: the game's own stream is untouched).
              const ruleOf = (): string => {
                try {
                  Math.random = mulberry32(before);
                  const d = new ForwardAgent(obs.myPlayerId, new HeuristicAgent(obs.myPlayerId, undefined, undefined, { ...inner.tuning })).decide(obs);
                  // `ForwardAgent.act` = `decide` + the consensus layer's vote step (it can only turn an approve into a reject).
                  const after = consensusActRB(inner.tuning, { ...obs, seatTeam: obs.seatTeam ?? obs.myTeam }, d.action);
                  const same = (x: typeof action): boolean => x.type === 'team_vote' && x.vote === action.vote;
                  return same(d.action) ? d.reasoningTrace.summary : same(after) ? CONSENSUS : `replay differs: ${d.reasoningTrace.summary}`;
                } finally {
                  Math.random = stream;
                }
              };
              // 第 3 局起的票只交給 `late`（`rules488` 位元 1 的測試）；第 1、2 局照下面逐張檢查。
              if ((obs.currentRound ?? 1) > 2) { late?.({ obs, vote: action.vote, rule: ruleOf }); return action; }
              votes += 1;
              const on = (obs.proposedTeam ?? []).includes(obs.myPlayerId);
              if (on === action.vote) return action;
              const rule = ruleOf();
              const seatLoyalRejects = rule === CONSENSUS
                ? teamViolates(machineOf(inner.tuning, merlinSeatLoyalObs(obs), 'loyal'), obs.proposedTeam ?? [], obs.currentLeader ?? '', obs.myPlayerId)
                : null;
              anomalies.push({
                players, game: g, role: obs.myRole, round: obs.currentRound ?? 1, attempt: (obs.failCount ?? 0) + 1, kind: on ? 'inner black' : 'outer white', rule,
                spillLeader: isPercivalR1SpillLeaderVote(obs), ownTeam: leaderSelfApproveReason(inner.tuning, obs) !== null, seatLoyalRejects,
              });
              return action;
            },
          };
        });
        await new SelfPlayEngine().runGame(agents, false);
      }
    } finally {
      Math.random = original;
    }
    return { votes, anomalies };
  }

  // 5、6 人局梅林看得到全部紅方，是「省時間」外白出事的地方，所以局數放多一點；7 人以上主要看第 2 局。
  it.each([[5, 40], [6, 25], [7, 10], [8, 10], [9, 10], [10, 16]])('%i players × %i games', async (players, games) => {
    expect(isForwardRoutingActive()).toBe(true);
    const { votes, anomalies } = await scan(players, games);
    expect(votes).toBeGreaterThan(games * players * 2);
    const bad = anomalies.filter((a) => !allowedStrict(a));
    const show = bad.slice(0, 8).map((a) => `game ${a.game} R${a.round}-P${a.attempt} ${a.role} ${a.kind}${a.ownTeam ? ' (own team)' : ''}: ${a.rule}`).join('\n');
    expect(bad.length, `${bad.length} R1–R2 anomaly vote(s) outside the documented exceptions (${players} players):\n${show}`).toBe(0);
    // 第 1 局沒有任何公開資訊可以支持異常票：這批固定種子裡一張都不該有（梅林的 R1 外白就是 Issue #488 B）。
    // 唯一例外：派西隊長對自己 1-1 外灑的隊投贊成（Edward 2026-12-10「先決定要不要外灑」「當然是全套用」）。
    expect(anomalies.filter((a) => a.round === 1 && (a.role === 'merlin' || a.role === 'percival') && !(a.players === 10 && a.spillLeader))).toEqual([]);
  }, 600_000);

  // `rules488` 位元 4、8（只有 10 人局有共識層）：開著時，第 1、2 局沒有人對自己派的隊投反對，派西維爾的內黑都在同座位忠臣也會投的範圍內。
  // 位元關著時，種子 0–63 裡有這兩種票的就是這三局：第 1、61 局忠臣對自己派的隊投反對，第 56 局派西維爾只憑拇指投內黑。逐格的局面固定在 consensus/ConsensusLayer.test.ts。
  it('10 players, rules488 bits 4 + 8: nobody rejects a team of his own, Percival\'s inner black only where the loyal of his seat would', async () => {
    const bad: Anomaly[] = [];
    for (const g of [1, 56, 61]) bad.push(...(await scan(10, 1, { rules488: 15 }, g)).anomalies.filter((a) => !allowedStrict(a)));
    const show = bad.slice(0, 8).map((a) => `game ${a.game} R${a.round}-P${a.attempt} ${a.role} ${a.kind}${a.ownTeam ? ' (own team)' : ''}: ${a.rule}`).join('\n');
    expect(bad.length, `${bad.length} R1–R2 anomaly vote(s) outside the documented exceptions:\n${show}`).toBe(0);
  }, 600_000);

  // `rules488` 位元 1、16（Issue #488 B 的規則面，第 3 局起）：梅林／派西維爾在隊外、靠只有自己看得到的資訊證明「這隊不可能失敗」而投的贊成
  // （`saveTime91` 位元 1）。位元 1 = 藍方聽牌時一張都沒有；加上位元 16 = 1:1 也沒有。紅方已經兩勝時不算（任務比隱藏重要，照舊）。
  // 位元關著時會投、開著時不投的局面，逐格固定在 Realism91.test.ts（同樣走 `act()`）；這裡掃整局。
  it('5 and 6 players, rules488 bits 1 / 16: from R3 on, no off-team save-time approve by Merlin / Percival on a proof only their own sight gives (bit 1: blue match point, bit 16: 1:1)', async () => {
    /** `seen` = 只有自己證得出來的隊外票有幾張；`cast` = 其中因為「省時間」投了贊成的。 */
    const cells = async (rules488: number): Promise<Record<'blueMatchPoint' | 'even', { seen: number; cast: number }>> => {
      const n = { blueMatchPoint: { seen: 0, cast: 0 }, even: { seen: 0, cast: 0 } };
      // 主線在這批種子裡有這種票：5 人局 2:0（第 26、32 局）、1:1（第 8、9、11…局），6 人局 2:1（第 0、8 局）。
      for (const [players, games, first] of [[5, 27, 8], [6, 9, 0]]) {
        await scan(players, games, { rules488 }, first, ({ obs, vote, rule }) => {
          const team = obs.proposedTeam ?? [];
          if (team.includes(obs.myPlayerId) || (obs.myRole !== 'merlin' && obs.myRole !== 'percival')) return;
          const redWins = obs.questResults.filter((r) => r === 'fail').length;
          if (redWins >= 2) return;
          if (!certainlyPasses(obs, buildCertainty(obs), team) || certainlyPasses(obs, buildCertainty(loyalViewOf(obs)), team)) return;
          const cell = n[obs.questResults.length - redWins >= 2 ? 'blueMatchPoint' : 'even'];
          cell.seen += 1;
          if (vote && rule().includes('save time')) cell.cast += 1;
        });
      }
      return n;
    };
    const one = await cells(1);
    expect(one.blueMatchPoint.seen + one.even.seen).toBeGreaterThan(0);
    expect(one.blueMatchPoint.cast).toBe(0);
    const both = await cells(17);
    expect(both.blueMatchPoint.seen + both.even.seen).toBeGreaterThan(0);
    expect([both.blueMatchPoint.cast, both.even.cast]).toEqual([0, 0]);
  }, 600_000);
});

