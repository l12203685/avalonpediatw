/**
 * SelfPlayEngine — Runs Avalon games with AI agents
 *
 * This engine:
 * 1. Directly drives GameEngine without any Socket.IO overhead
 * 2. Builds PlayerObservation for each agent at each decision point
 * 3. Saves the complete game event log to Supabase for AI training
 *
 * Architecture for future RL:
 * - Replace RandomAgent with NeuralAgent (calls Python inference server)
 * - Add reward signals from game outcome + discovery probability
 * - Accumulate replay buffer in Supabase game_events table
 */

import { v4 as uuidv4 } from 'uuid';
import { Room, AVALON_CONFIG, Role, type RoleOptions } from '@avalon/shared';
import { GameEngine } from '../game/GameEngine';
import { RoomManager } from '../game/RoomManager';
import { assassinatorRole, isAssassinator } from '../game/assassinator';
import type { SelfPlayGameRecordV2 } from './types';
import { saveGameEvents } from '../services/supabase';
import { isFirebaseAdminReady } from '../services/firebase';
import { GameHistoryRepositoryV2 } from '../services/GameHistoryRepositoryV2';
import { buildV2RecordFromRoom } from '../services/liveGameToV2';
import { buildCorpusFromSelfPlay, recordLearningCorpus } from '../services/aiLearningCorpus';

export interface SelfPlayRunOptions {
  /** 自對弈模式標籤（例如 'knights' | 'hard' | 'mixed' | 'normal' | 'baseline'）。 */
  mode?: string;
  /** 按座號 1..N 對應的 AI 騎士 ID（未提供時以 agentId 填補）。 */
  knightIds?: string[];
  /** AI 騎士版本標記。 */
  knightVersion?: string;
  /** 測試或呼叫端覆寫 V2 紀錄寫入器。 */
  persistV2?: (record: SelfPlayGameRecordV2) => Promise<boolean>;
  /** 測試或呼叫端覆寫事件寫入器。 */
  persistEvents?: typeof saveGameEvents;
  /**
   * 一局裡每隔多久讓出一次事件迴圈（毫秒；預設 SELF_PLAY_SLICE_MS）。0 = 不讓（離線批次、擂台這種沒有連線要顧的）。
   * 2026-12-09：正式機一局 10 人局同步跑 20–40 秒，/health 和 socket 都沒回應，Render 回 503（hibernate-wake-error）、
   * 把整台重開；#507 之後自對弈不再卡 write_backoff，一批接一批，幾乎一直卡著。
   */
  sliceMs?: number;
}

/** 正式機上一局自對弈每跑這麼久就讓出一次事件迴圈（其他連線、/health 最多等這麼久）。 */
export const SELF_PLAY_SLICE_MS = 20;

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
import {
  AvalonAgent,
  PlayerObservation,
  VoteRecord,
  QuestRecord,
  SelfPlayResult,
} from './types';
import { declarerPostActionConsistencyPrior } from './priors/EvActionPriors';
import { pickLakeTargetForTeam, decideLakeClaimForTeam, hasLakeApi } from './LakePolicy';
import { getDefaultAgentTuning, type AgentTuning } from './AgentTuning';
import { privateLakeResults, publicLakeHistory } from './lakeRecords';
import { gameIdOf } from './gameId';

export class SelfPlayEngine {
  private roomManager = new RoomManager();

  /**
   * Run a single self-play game with the provided agents.
   * @param agents  Array of agents (length must be 5–10)
   * @param persist Whether to save events to Supabase
   */
  /**
   * `roleToggles` (2026-10-26, harness coverage of the lobby role switches):
   * switch Percival off the way a host does (he becomes a loyal;
   * `GameEngine.assignRoles`). Morgana / Oberon / Mordred off would deal a
   * 'minion', which the engine's canonical 7-role lock refuses; the
   * size-changing options (swapR1R2, the 9-player variants) are not offered
   * either: the bots plan with the standard team sizes.
   */
  async runGame(
    agents: AvalonAgent[],
    persist = true,
    roleToggles?: Partial<Pick<RoleOptions, 'percival'>>,
    runOpts?: SelfPlayRunOptions,
  ): Promise<SelfPlayResult> {
    const playerCount = agents.length;
    if (playerCount < 5 || playerCount > 10) {
      throw new Error(`Invalid player count: ${playerCount}`);
    }

    const roomId  = `AI-${uuidv4().slice(0, 8).toUpperCase()}`;
    const hostId  = agents[0].agentId;

    const startedAtMs = Date.now();
    const room = this.roomManager.createRoom(roomId, `AI-${agents[0].agentId}`, hostId);
    if (room.players[hostId]) room.players[hostId].isBot = true;

    // Add remaining agents as players
    for (const agent of agents.slice(1)) {
      room.players[agent.agentId] = {
        id:        agent.agentId,
        name:      agent.agentId,
        role:      null,
        team:      null,
        status:    'active',
        isBot:     true,
        createdAt: startedAtMs,
      };
    }

    if (roleToggles) room.roleOptions = { ...room.roleOptions, ...roleToggles };
    const engine = new GameEngine(room);
    engine.startGame();

    // Build role knowledge map from game state
    const roleMap   = new Map<string, Role>();
    const teamMap   = new Map<string, 'good' | 'evil'>();
    for (const [pid, player] of Object.entries(room.players)) {
      if (player.role) roleMap.set(pid, player.role);
      if (player.team) teamMap.set(pid, player.team as 'good' | 'evil');
    }

    // Notify agents of their assignments
    for (const agent of agents) {
      const obs = this.buildObservation(agent.agentId, room, roleMap, teamMap, [], []);
      agent.onGameStart(obs);
    }

    const voteHistory:  VoteRecord[]  = [];
    const questHistory: QuestRecord[] = [];
    let   voteAttempt = 0;

    // 每個決定之前：從上次讓出到現在超過 sliceMs 就讓出一次事件迴圈（一局不會整段同步卡住整台伺服器）。
    const sliceMs = runOpts?.sliceMs ?? SELF_PLAY_SLICE_MS;
    let sliceStart = Date.now();
    const breathe = async (): Promise<void> => {
      if (sliceMs <= 0 || Date.now() - sliceStart < sliceMs) return;
      await yieldToEventLoop();
      sliceStart = Date.now();
    };

    // ── Game loop ──────────────────────────────────────────────
    while (room.state !== 'ended') {
      const currentLeaderId = engine.getCurrentLeaderId();

      // ── Team selection phase ───────────────────────────────
      if (room.state === 'voting' && room.questTeam.length === 0) {
        await breathe();
        const leader = agents.find(a => a.agentId === currentLeaderId)!;
        const obs    = this.buildObservation(leader.agentId, room, roleMap, teamMap, voteHistory, questHistory);
        const action = leader.act({ ...obs, gamePhase: 'team_select' });

        if (action.type !== 'team_select') throw new Error('Expected team_select action');
        engine.selectQuestTeam(action.teamIds);

        // Edward 2026-04-24 batch 8 — forced mission skip-vote support.
        // When failCount>=4 engine synthesises a unanimous-approve
        // record and jumps straight to 'quest'; pull the synthesised
        // vote record into the local voteHistory so subsequent
        // observations see the full record.
        if ((room.state as string) === 'quest') {
          const latestVoteRecord = room.voteHistory[room.voteHistory.length - 1];
          if (latestVoteRecord) voteHistory.push(latestVoteRecord);
          voteAttempt = 0;
        }
      }

      // ── Team vote phase ────────────────────────────────────
      if (room.state === 'voting' && room.questTeam.length > 0) {
        voteAttempt++;
        const votes: Record<string, boolean> = {};

        for (const agent of agents) {
          await breathe();
          const obs    = this.buildObservation(agent.agentId, room, roleMap, teamMap, voteHistory, questHistory);
          const action = agent.act({ ...obs, gamePhase: 'team_vote' });
          if (action.type !== 'team_vote') throw new Error('Expected team_vote action');
          votes[agent.agentId] = action.vote;
        }

        // Submit votes to engine
        for (const [pid, vote] of Object.entries(votes)) {
          engine.submitVote(pid, vote);
          if ((room.state as string) !== 'voting') break; // state changed, stop
        }

        // Use the engine-resolved vote record (already pushed to room.voteHistory)
        const latestVoteRecord = room.voteHistory[room.voteHistory.length - 1];
        if (latestVoteRecord) {
          voteHistory.push(latestVoteRecord);
        } else {
          // Fallback: compute locally
          const approved = Object.values(votes).filter(Boolean).length > agents.length / 2;
          voteHistory.push({
            round:    room.currentRound,
            attempt:  voteAttempt,
            leader:   currentLeaderId,
            team:     [...room.questTeam],
            approved,
            votes,
          });
        }

        const approved = latestVoteRecord?.approved ?? (Object.values(votes).filter(Boolean).length > agents.length / 2);
        if (approved) voteAttempt = 0;
        if ((room.state as string) === 'ended') break;
      }

      // ── Quest vote phase ────────────────────────────────────
      if (room.state === 'quest') {
        const teamAgents = agents.filter(a => room.questTeam.includes(a.agentId));
        const preRound   = room.currentRound;
        const preTeam    = [...room.questTeam];

        let failCount = 0;
        for (const agent of teamAgents) {
          await breathe();
          const obs    = this.buildObservation(agent.agentId, room, roleMap, teamMap, voteHistory, questHistory);
          const action = agent.act({ ...obs, gamePhase: 'quest_vote' });
          if (action.type !== 'quest_vote') throw new Error('Expected quest_vote action');
          if (action.vote === 'fail') failCount++;
          engine.submitQuestVote(agent.agentId, action.vote);
          if ((room.state as string) !== 'quest') break;
        }

        // Use the engine-resolved result (respects 2-fail rule for round 4 in 7+ player games)
        const result = room.questResults[preRound - 1] ?? (failCount > 0 ? 'fail' : 'success');
        questHistory.push({ round: preRound, team: preTeam, result: result as 'success' | 'fail', failCount });

        if ((room.state as string) === 'ended') break;
      }

      // ── Lady of the Lake phase ─────────────────────────────
      if (room.state === 'lady_of_the_lake') {
        const holderId  = room.ladyOfTheLakeHolder!;
        const used      = new Set(room.ladyOfTheLakeUsed ?? []);
        const holder    = agents.find(a => a.agentId === holderId);
        const validTargets = Object.keys(room.players).filter(id => id !== holderId && !used.has(id));
        if (holder && validTargets.length > 0) {
          await breathe();
          const obs = this.buildObservation(holderId, room, roleMap, teamMap, voteHistory, questHistory);
          const holderTeam = teamMap.get(holderId);
          // Agents that expose the agent-level lake API (HeuristicAgent)
          // decide for themselves so per-agent tuning applies; the
          // policy functions are the same ones, so behaviour and the
          // Math.random call order are unchanged for untuned agents.
          const targetId = hasLakeApi(holder)
            ? holder.pickLakeTarget(obs, validTargets)
            : this.pickLadyTarget(holderTeam, obs, validTargets);
          engine.submitLadyOfTheLakeTarget(holderId, targetId);
          // Optional public declaration (Edward 2026-04-22 12:39 +08 — evil may
          // announce "good" for a just-laked ally to wash pressure).
          const actualTargetTeam = teamMap.get(targetId);
          const claim = hasLakeApi(holder)
            ? holder.declareLake(obs, targetId, actualTargetTeam)
            : this.decideLakeAnnouncement(holderTeam, targetId, obs, actualTargetTeam);
          if (claim !== null) {
            try {
              engine.declareLakeResult(holderId, claim);
            } catch {
              // Declaration is best-effort in self-play; never block the phase
              // transition if the engine guard rejects the call.
            }
          }
          // Skip the 3-second display delay used in real-time games
          engine.completeLadyPhase();
        } else {
          // No valid targets — force-advance to avoid hang
          engine.completeLadyPhase();
        }
        if ((room.state as string) === 'ended') break;
        continue;
      }

      // ── Assassination phase ─────────────────────────────────
      if (room.state === 'discussion') {
        // The assassinator: the assassin, or Mordred / Morgana when no
        // assassin is dealt (the 7-player setup: Mordred; `game/assassinator.ts`,
        // 2026-10-26 fix — 7-player self-play used to skip the assassination).
        const killer = assassinatorRole(roleMap.values());
        const assassin = killer ? agents.find(a => roleMap.get(a.agentId) === killer) : undefined;
        if (!assassin) {
          // No assassinator dealt (no assassin, Mordred or Morgana) — resolve to good win
          break;
        }
        await breathe();
        const obs    = this.buildObservation(assassin.agentId, room, roleMap, teamMap, voteHistory, questHistory);
        const action = assassin.act({ ...obs, gamePhase: 'assassination' });
        if (action.type !== 'assassinate') throw new Error('Expected assassinate action');
        engine.submitAssassination(assassin.agentId, action.targetId);
        break;
      }
    }

    // ── Notify agents of outcome ───────────────────────────────
    const evilWins = room.evilWins === true;
    const finalQuestResults = room.questResults.filter((r): r is 'success' | 'fail' => r !== 'pending');
    const threeBlue = finalQuestResults.filter((r) => r === 'success').length >= 3;
    // Merlin dies only when the game reached three blue and evil still won.
    const merlinKilled = threeBlue ? evilWins : null;
    for (const agent of agents) {
      const won = evilWins ? teamMap.get(agent.agentId) === 'evil' : teamMap.get(agent.agentId) === 'good';
      const obs = this.buildObservation(agent.agentId, room, roleMap, teamMap, voteHistory, questHistory);
      agent.onGameEnd(obs, won);
    }

    // ── Build full V2 record (roles, proposals, votes, quests, lake, assassination, knights) ──
    const endedAtMs = Date.now();
    const seatIds = Object.keys(room.players);
    const knightByAgent = new Map<string, string>();
    agents.forEach((a, idx) => {
      knightByAgent.set(a.agentId, runOpts?.knightIds?.[idx] ?? a.agentId);
    });
    const knightIdsBySeat = seatIds.map((id) => knightByAgent.get(id) ?? id);
    const mode = runOpts?.mode ?? 'self_play';
    const knightVersion = runOpts?.knightVersion ?? 'v1';

    const v2Record: SelfPlayGameRecordV2 = buildV2RecordFromRoom(room, engine, {
      startedAtMs,
      endedAtMs,
    });
    v2Record.hasAI = true;
    v2Record.source = 'self_play';
    v2Record.selfPlayMeta = {
      mode,
      knightIds: knightIdsBySeat,
      knightVersion,
    };

    // ── Persist event log + full V2 record + unified learning corpus ────────
    const events = engine.getEventLog();
    let persisted = false;
    if (persist) {
      const eventWriter = runOpts?.persistEvents ?? saveGameEvents;
      const mappedEvents = events.map(e => ({
        room_id:    roomId,
        seq:        e.seq,
        event_type: e.event_type,
        actor_id:   e.actor_id,
        event_data: e.event_data,
      }));
      // Append complete structured V2 record as final event row so Supabase always retains the full match.
      mappedEvents.push({
        room_id:    roomId,
        seq:        mappedEvents.length + 1,
        event_type: 'self_play_record_v2',
        actor_id:   'self_play',
        event_data: v2Record as unknown as Record<string, unknown>,
      });

      const eventsOk = await eventWriter(mappedEvents);

      let v2Ok = false;
      if (runOpts?.persistV2) {
        v2Ok = await runOpts.persistV2(v2Record);
      } else if (isFirebaseAdminReady()) {
        const v2Repo = new GameHistoryRepositoryV2();
        await v2Repo.saveV2(v2Record);
        v2Ok = true;
      }

      // 學習語料庫（Supabase／GitHub 後備）也算有效落地：只設 GitHub 後備、
      // 沒有 Supabase／Firebase 時，過去因此永遠判成「寫入失敗」而卡在 write_backoff。
      // 語料庫寫入內部已捕獲所有錯誤、不會丟例外；memory／skipped 不算落地。
      const corpusRes = await recordLearningCorpus(buildCorpusFromSelfPlay({
        record: v2Record,
        mode,
        knightIds: knightIdsBySeat,
        knightVersion,
      }));
      const corpusOk = corpusRes.ok && (corpusRes.backend === 'supabase' || corpusRes.backend === 'github');

      persisted = eventsOk || v2Ok || corpusOk;
    }

    this.roomManager.deleteRoom(roomId);

    return {
      roomId,
      winner:      evilWins ? 'evil' : 'good',
      rounds:      room.currentRound,
      playerCount,
      eventCount:  events.length,
      questResults: finalQuestResults,
      threeBlue,
      merlinKilled,
      v2Record,
      persisted,
    };
  }

  /**
   * Run N games in sequence and return per-game results plus aggregate stats
   */
  async runBatch(agents: AvalonAgent[], n: number, persist = true): Promise<{
    results: SelfPlayResult[];
    total: number;
    goodWins: number;
    evilWins: number;
    avgRounds: number;
  }> {
    const results: SelfPlayResult[] = [];
    let goodWins = 0, evilWins = 0, totalRounds = 0;

    for (let i = 0; i < n; i++) {
      const result = await this.runGame(agents, persist);
      results.push(result);
      if (result.winner === 'good') goodWins++;
      else evilWins++;
      totalRounds += result.rounds;
    }

    return {
      results,
      total: n,
      goodWins,
      evilWins,
      avgRounds: Math.round(totalRounds / n * 10) / 10,
    };
  }

  // ── Helpers ─────────────────────────────────────────────────

  /**
   * Pick a lady-of-the-lake target for the holder.
   *
   * Thin delegate to `LakePolicy.pickLakeTargetForTeam` (extracted
   * 2026-10-10 so the decision is usable outside self-play — see
   * `HeuristicAgent.pickLakeTarget` for the agent-level API). Behaviour,
   * feature flags (`AVALON_USE_SMART_LAKE`, `AVALON_EVIL_LAKE_BRING_FRIEND`)
   * and `Math.random` call order are unchanged.
   *
   * @internal Exposed as `public` for unit testing only; not part of the stable API.
   */
  public pickLadyTarget(
    holderTeam: 'good' | 'evil' | undefined,
    obs:        PlayerObservation,
    validTargets: string[],
    tuning: AgentTuning = getDefaultAgentTuning(),
  ): string {
    return pickLakeTargetForTeam(holderTeam, obs, validTargets, tuning);
  }

  /**
   * Decide what (if anything) the holder will publicly claim about the
   * target right after the lake. Thin delegate to
   * `LakePolicy.decideLakeClaimForTeam` (see there for the Edward
   * 2026-04-22 rules and the EV-prior lie nudge).
   *
   * Returns `null` when no declaration should be made. Actual
   * `GameEngine.declareLakeResult` call sits at the orchestrator layer.
   */
  public decideLakeAnnouncement(
    holderTeam: 'good' | 'evil' | undefined,
    targetId:   string,
    obs:        PlayerObservation,
    actualTargetTeam: 'good' | 'evil' | undefined,
    tuning: AgentTuning = getDefaultAgentTuning(),
  ): 'good' | 'evil' | null {
    return decideLakeClaimForTeam(holderTeam, targetId, obs, actualTargetTeam, tuning);
  }

  /**
   * v8 Hook 8 helper · declarer post-action consistency prior.
   * Public so future follow-up move planner can ask "should the lake
   * declarer back up their lie?" Returns 紅|宣藍|consistent +21.71pp bump.
   */
  public declarerPostActionConsistencyBump(
    declarerTeam: 'good' | 'evil' | undefined,
    declaredCamp: 'good' | 'evil' | undefined,
    targetActualTeam: 'good' | 'evil' | undefined,
  ): number {
    return declarerPostActionConsistencyPrior(declarerTeam, declaredCamp, targetActualTeam);
  }

  /**
   * 一個座位此刻看得到的東西（`practice/myKnightSelfPlay.ts` 也用：「我的 AI 打 10 局」逐步讓出事件迴圈、
   * 記下每一席每一個決定的完整動作紀錄，所以要從外面呼叫）。
   */
  public buildObservation(
    playerId:     string,
    room:         Room,
    roleMap:      Map<string, Role>,
    teamMap:      Map<string, 'good' | 'evil'>,
    voteHistory:  VoteRecord[],
    questHistory: QuestRecord[],
  ): PlayerObservation {
    const myRole  = roleMap.get(playerId) ?? 'loyal';
    const myTeam  = teamMap.get(playerId) ?? 'good';

    // Determine which other players this role can identify as evil
    const knownEvils = this.getKnownEvils(playerId, myRole, roleMap, teamMap);

    // Edward 2026-04-24 batch 2 fix #7: wire knownWizards for Percival so
    // the Percival-specific lake avoid and thumb-picking heuristics have
    // the two wizard candidates in observation scope. Non-Percival roles
    // stay `undefined` (schema-compatible).
    const knownWizards = myRole === 'percival'
      ? Array.from(roleMap.entries())
          .filter(([id, r]) => (r === 'merlin' || r === 'morgana') && id !== playerId)
          .map(([id]) => id)
      : undefined;

    // Edward 2026-04-24 batch 3 fix — assassin hard-filter: at
    // assassination phase only, inject the full evil roster so the
    // assassin cannot pick Oberon/Mordred (hidden from `knownEvils`
    // mid-game). Narrow-scope field — `undefined` in all other phases
    // and roles.
    const allEvilIds = isAssassinator(myRole, roleMap.values()) && this.getPhase(room) === 'assassination'
      ? Array.from(teamMap.entries())
          .filter(([, t]) => t === 'evil')
          .map(([id]) => id)
      : undefined;
    // 刺殺階段紅方開牌相認 (Edward 2026-10-26): each red's role too.
    const allEvilRoles = allEvilIds
      ? Object.fromEntries(allEvilIds.map((id) => [id, roleMap.get(id) as Role]))
      : undefined;

    // Public-only Lake history (`publicLakeHistory`): declared records, plus
    // finished undeclared ones as 'none' (S1-9c); the pending lake (used,
    // declaration still open) is filtered out to avoid leaking the holder's
    // intermediate state. The private `result` reaches the holder only, via
    // `myLakeResults` (S1-9b).
    const lakeHistory = publicLakeHistory(room);
    const myLakeResults = privateLakeResults(room, playerId);

    return {
      myPlayerId:    playerId,
      myRole,
      myTeam,
      playerCount:   Object.keys(room.players).length,
      allPlayerIds:  Object.keys(room.players),
      knownEvils,
      knownWizards,
      allEvilIds,
      allEvilRoles,
      currentRound:  room.currentRound,
      currentLeader: this.getCurrentLeader(room),
      failCount:     room.failCount,
      questResults:  room.questResults.filter((r): r is 'success' | 'fail' => r !== 'pending'),
      gamePhase:     this.getPhase(room),
      voteHistory:   [...voteHistory],
      questHistory:  [...questHistory],
      proposedTeam:  [...room.questTeam],
      lakeHistory,
      myLakeResults,
      evilCount:     Array.from(teamMap.values()).filter((t) => t === 'evil').length,
      lobbyRoles:    Array.from(roleMap.values()),
      // #435：跟著一局累積的快取以這個字串分局（一次 `runGame` 一個房間物件）。
      gameId:        gameIdOf(room),
    };
  }

  private getKnownEvils(
    playerId: string,
    role:     Role,
    roleMap:  Map<string, Role>,
    teamMap:  Map<string, 'good' | 'evil'>,
  ): string[] {
    switch (role) {
      case 'merlin': {
        // Edward 2026-04-26 00:22 spec: Merlin sees ALL evil EXCEPT
        // Mordred. Oberon IS visible (canonical Avalon — 梅林知 3 紅:
        // 刺 + 娜 + 奧). The "exclude Oberon" rule applies only to
        // evil-evil recognition. Mirrors GameServer.getVisiblePlayerIds
        // and buildBotObservation. See GameServer.visibility.test.ts.
        return Array.from(teamMap.entries())
          .filter(([id, team]) => team === 'evil' && id !== playerId
            && roleMap.get(id) !== 'mordred')
          .map(([id]) => id);
      }
      case 'percival': {
        // Percival sees Merlin and Morgana but cannot tell which — that
        // pair goes to `knownWizards` (buildObservation), never to
        // `knownEvils`. Mirrors GameServer.buildBotObservation (2026-10-12
        // fix: the harness used to put both wizards here, so self-play
        // Percival treated Merlin as a known evil).
        return [];
      }
      case 'assassin':
      case 'morgana':
      case 'mordred': {
        // Evil sees other evil (except Oberon)
        return Array.from(teamMap.entries())
          .filter(([id, team]) => team === 'evil' && roleMap.get(id) !== 'oberon' && id !== playerId)
          .map(([id]) => id);
      }
      default:
        return [];
    }
  }

  private getCurrentLeader(room: Room): string {
    const playerIds = Object.keys(room.players);
    return playerIds[room.leaderIndex % playerIds.length];
  }

  private getPhase(room: Room): PlayerObservation['gamePhase'] {
    if (room.state === 'discussion') return 'assassination';
    if (room.state === 'quest')     return 'quest_vote';
    if (room.questTeam.length > 0) return 'team_vote';
    return 'team_select';
  }
}
