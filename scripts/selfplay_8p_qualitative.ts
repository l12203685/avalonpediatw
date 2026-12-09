/**
 * selfplay_8p_qualitative.ts
 *
 * Qualitative validation of Wave A+B baseline (commit 5cbaa649) for 8-player
 * Avalon. Runs 2 self-play games and renders Edward's bookkeeping format with
 * per-decision reasoning traces (pyramid scorer top suspicions).
 *
 * Output format (Edward 2026-04-29 minimal spec):
 *
 *   126                  (R1 隊長 1家 派 1/2/6)
 *   234
 *   589 3+               (3家外白 — 異常票)
 *   ...
 *   oox                  (任務結果 row marks task end; 空行 = task 邊界)
 *   1679
 *   ...
 *   oooo
 *   0>1 o                (湖中 inline)
 *   ...
 *   刺殺: 8k4            (一行; 無刺殺則 `刺殺: ` 留空)
 *   配置: 80-516         (一行 6 字串, 順序: 刺娜德奧派梅; 8p 無奧 → '-')
 *
 * Per-decision reasoning is appended on the same line as `[N家(role)思考: ...]`.
 *
 * 8-player config (per AVALON_CONFIG[8]):
 *   - 5 good (Merlin / Percival / 3 Loyal) + 3 evil (Assassin / Morgana / Mordred)
 *   - team sizes: R1=3, R2=4, R3=4, R4=5, R5=5
 *   - R4 requires 2 fail votes
 *
 * NOTE: Edward's verbal spec listed Oberon for 8-player; AVALON_CONFIG canonical
 * 8-player has Mordred (no Oberon). This run uses the canonical config — final
 * report flags the spec/code discrepancy.
 *
 * Run:  pnpm --filter @avalon/server exec tsx ../../scripts/selfplay_8p_qualitative.ts
 */

import { v4 as uuidv4 } from 'uuid';
import * as fs from 'fs';
import * as path from 'path';
import {
  Role,
  Room,
  VoteRecord,
  QuestRecord,
  LadyOfTheLakeRecord,
} from '@avalon/shared';
import { GameEngine } from '../packages/server/src/game/GameEngine';
import { RoomManager } from '../packages/server/src/game/RoomManager';
import { HeuristicAgent } from '../packages/server/src/ai/HeuristicAgent';
import { SelfPlayEngine } from '../packages/server/src/ai/SelfPlayEngine';
import { AvalonAgent, PlayerObservation } from '../packages/server/src/ai/types';
import {
  computePyramidScores,
  rankBySuspicion,
} from '../packages/server/src/ai/baseline';

const PLAYER_COUNT = 8;
const DIFFICULTY: 'hard' = 'hard';

// ── Reasoning trace types ──────────────────────────────────────

type DecisionType =
  | 'team_select'
  | 'team_vote'
  | 'quest_vote'
  | 'lake_target'
  | 'lake_declare'
  | 'assassinate';

interface ReasoningEntry {
  decisionType:    DecisionType;
  round:           number;
  attempt:         number; // proposal number within round, 0 for non-proposal
  actor:           string; // playerId
  thought:         string; // human-readable single-line reasoning
}

interface CapturedGame {
  gameIndex:               number;
  roomId:                  string;
  seats:                   { seat: number; id: string; role: Role; team: 'good' | 'evil' }[];
  voteHistory:             VoteRecord[];
  questHistory:            QuestRecord[];
  ladyOfTheLakeHistory:    LadyOfTheLakeRecord[];
  assassinTargetId?:       string;
  assassinTargetRole?:     Role;
  winner:                  'good' | 'evil';
  endReason?:              string;
  rounds:                  number;
  totalVoteAttempts:       number;
  eventCount:              number;
  reasoning:               ReasoningEntry[];
}

// ── Seat sort helper (1-9,0 convention) ─────────────────────────
// 8-player has seats 1..8 only — no seat 10 to map to "0". We keep
// the helper for symmetry with 10p script.
function seatSortKey(seatDigit: number): number {
  return seatDigit === 0 ? 10 : seatDigit;
}

function seatDigit(seat: number): string {
  return seat === 10 ? '0' : String(seat);
}

function formatSeatsAsc(seats: number[]): string {
  return [...seats]
    .sort((a, b) => seatSortKey(a) - seatSortKey(b))
    .map(seatDigit)
    .join('');
}

// ── Reasoning helpers ──────────────────────────────────────────

function roleLabelZh(role: Role): string {
  switch (role) {
    case 'merlin':   return '梅林';
    case 'percival': return '派西';
    case 'loyal':    return '忠臣';
    case 'assassin': return '刺客';
    case 'morgana':  return '莫甘娜';
    case 'mordred':  return '莫德';
    case 'oberon':   return '奧伯倫';
    default:         return role;
  }
}

function seatBySid(sid: string, seats: CapturedGame['seats']): number {
  return seats.find(s => s.id === sid)?.seat ?? -1;
}

function roleBySid(sid: string, seats: CapturedGame['seats']): Role {
  return seats.find(s => s.id === sid)?.role ?? 'loyal';
}

/**
 * Build a one-line reasoning string from PlayerObservation + the action taken.
 * Pulls top suspicions from pyramid scorer for transparency.
 */
function buildThought(
  obs:           PlayerObservation,
  decisionType:  DecisionType,
  decisionDetail: string, // pre-rendered detail e.g. "派 1/6/9" or "贊成"
  seats:         CapturedGame['seats'],
): string {
  const myRole = obs.myRole;
  const seat   = seatBySid(obs.myPlayerId, seats);
  const role   = roleLabelZh(myRole);
  const round  = obs.currentRound;

  // Compute pyramid scores from this player's POV.
  const pyramid = computePyramidScores(obs);
  const ranking = rankBySuspicion(pyramid, obs, true); // ascending (least sus first)

  // Top 2 most suspicious + top 2 least suspicious (by seat for clarity)
  const topSus = [...ranking].reverse().slice(0, 2);
  const topClean = ranking.slice(0, 2);

  const susStr = topSus
    .map(id => {
      const s = seatBySid(id, seats);
      const score = pyramid.scores.get(id) ?? 0.5;
      return `${seatDigit(s)}=${score.toFixed(2)}`;
    })
    .join(' ');
  const cleanStr = topClean
    .map(id => {
      const s = seatBySid(id, seats);
      const score = pyramid.scores.get(id) ?? 0.5;
      return `${seatDigit(s)}=${score.toFixed(2)}`;
    })
    .join(' ');

  // Known evils digest (only if non-empty)
  const knownEvilSeats = obs.knownEvils
    .map(id => seatDigit(seatBySid(id, seats)))
    .sort()
    .join('');
  const knownTag = knownEvilSeats.length > 0
    ? `見紅 ${knownEvilSeats}`
    : myRole === 'percival' && obs.knownWizards
      ? `見梅+娜 ${obs.knownWizards.map(id => seatDigit(seatBySid(id, seats))).sort().join('')}`
      : '無內線';

  // Decision-type specific narrative
  let decisionPhrase = decisionDetail;
  if (decisionType === 'team_select') {
    decisionPhrase = `選 ${decisionDetail}`;
  } else if (decisionType === 'team_vote') {
    decisionPhrase = `投 ${decisionDetail}`;
  } else if (decisionType === 'quest_vote') {
    decisionPhrase = `任務 ${decisionDetail}`;
  } else if (decisionType === 'lake_target') {
    decisionPhrase = `湖 ${decisionDetail}`;
  } else if (decisionType === 'lake_declare') {
    decisionPhrase = `宣告 ${decisionDetail}`;
  } else if (decisionType === 'assassinate') {
    decisionPhrase = `刺 ${decisionDetail}`;
  }

  // Format: 「N家(role)思考: R# / 知識 / 嫌疑高=… 嫌疑低=… → decision」
  const parts: string[] = [
    `${seatDigit(seat)}家(${role})思考`,
    `R${round}`,
    knownTag,
  ];
  if (susStr) parts.push(`紅疑${susStr}`);
  if (cleanStr) parts.push(`藍疑${cleanStr}`);
  parts.push(`→ ${decisionPhrase}`);

  return parts.join(' · ');
}

// ── Run one game ──────────────────────────────────────────────

async function runOneGame(
  gameIndex: number,
  agents: AvalonAgent[],
): Promise<CapturedGame> {
  const roomManager = new RoomManager();
  const roomId = `AI8-${uuidv4().slice(0, 8).toUpperCase()}`;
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

  // 8-player canonical: percival/morgana/mordred always present; oberon = false (5 good, 3 evil).
  room.roleOptions = {
    ...(room.roleOptions ?? {
      percival: true,
      morgana:  true,
      oberon:   false,
      mordred:  true,
    }),
    ladyOfTheLake: true,
    ladyStart:     'seat0', // = playerCount-1 = seat 8 for 8p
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

  // Build seats array early so reasoning has stable seat resolution.
  const playerIds0 = Object.keys(room.players);
  const seatsEarly = playerIds0.map((id, i) => ({
    seat: i + 1,
    id,
    role: roleMap.get(id)!,
    team: teamMap.get(id)!,
  }));

  for (const a of agents) {
    const obs = buildObs(a.agentId, room, roleMap, teamMap, [], []);
    a.onGameStart(obs);
  }

  const voteHistory:  VoteRecord[]  = [];
  const questHistory: QuestRecord[] = [];
  const reasoning:    ReasoningEntry[] = [];
  let voteAttempt = 0;
  let proposalCounterByRound = new Map<number, number>();

  while (room.state !== 'ended') {
    const leaderId = engine.getCurrentLeaderId();

    if (room.state === 'voting' && room.questTeam.length === 0) {
      const leader = agents.find(a => a.agentId === leaderId)!;
      const obs = buildObs(leader.agentId, room, roleMap, teamMap, voteHistory, questHistory);
      const action = leader.act({ ...obs, gamePhase: 'team_select' });
      if (action.type !== 'team_select') throw new Error('Expected team_select');

      const teamSeats = action.teamIds.map(id => seatBySid(id, seatsEarly));
      const teamStr = formatSeatsAsc(teamSeats);
      const attemptNo = (proposalCounterByRound.get(obs.currentRound) ?? 0) + 1;
      proposalCounterByRound.set(obs.currentRound, attemptNo);

      reasoning.push({
        decisionType: 'team_select',
        round:        obs.currentRound,
        attempt:      attemptNo,
        actor:        leader.agentId,
        thought:      buildThought(obs, 'team_select', `${teamStr}`, seatsEarly),
      });

      engine.selectQuestTeam(action.teamIds);

      if ((room.state as string) === 'quest') {
        const latest = room.voteHistory[room.voteHistory.length - 1];
        if (latest) voteHistory.push(latest);
        voteAttempt = 0;
      }
    }

    if (room.state === 'voting' && room.questTeam.length > 0) {
      voteAttempt++;
      const votes: Record<string, boolean> = {};
      for (const a of agents) {
        const obs = buildObs(a.agentId, room, roleMap, teamMap, voteHistory, questHistory);
        const action = a.act({ ...obs, gamePhase: 'team_vote' });
        if (action.type !== 'team_vote') throw new Error('Expected team_vote');
        votes[a.agentId] = action.vote;

        // Reasoning: per-player vote
        reasoning.push({
          decisionType: 'team_vote',
          round:        obs.currentRound,
          attempt:      voteAttempt,
          actor:        a.agentId,
          thought:      buildThought(obs, 'team_vote', action.vote ? '贊成' : '反對', seatsEarly),
        });
      }
      for (const [pid, v] of Object.entries(votes)) {
        engine.submitVote(pid, v);
        if ((room.state as string) !== 'voting') break;
      }
      const latest = room.voteHistory[room.voteHistory.length - 1];
      if (latest) voteHistory.push(latest);
      const approved = latest?.approved ?? false;
      if (approved) voteAttempt = 0;
      if ((room.state as string) === 'ended') break;
    }

    if (room.state === 'quest') {
      const teamAgents = agents.filter(a => room.questTeam.includes(a.agentId));
      const preRound = room.currentRound;
      const preTeam = [...room.questTeam];
      let failCount = 0;
      for (const a of teamAgents) {
        const obs = buildObs(a.agentId, room, roleMap, teamMap, voteHistory, questHistory);
        const action = a.act({ ...obs, gamePhase: 'quest_vote' });
        if (action.type !== 'quest_vote') throw new Error('Expected quest_vote');
        if (action.vote === 'fail') failCount++;

        reasoning.push({
          decisionType: 'quest_vote',
          round:        obs.currentRound,
          attempt:      0,
          actor:        a.agentId,
          thought:      buildThought(obs, 'quest_vote', action.vote === 'success' ? '出白' : '出黑', seatsEarly),
        });

        engine.submitQuestVote(a.agentId, action.vote);
        if ((room.state as string) !== 'quest') break;
      }
      const result = room.questResults[preRound - 1] ?? (failCount > 0 ? 'fail' : 'success');
      questHistory.push({
        round:     preRound,
        team:      preTeam,
        result:    result as 'success' | 'fail',
        failCount,
      });
      if ((room.state as string) === 'ended') break;
    }

    if (room.state === 'lady_of_the_lake') {
      const holderId = room.ladyOfTheLakeHolder!;
      const used = new Set(room.ladyOfTheLakeUsed ?? []);
      const validTargets = Object.keys(room.players).filter(
        id => id !== holderId && !used.has(id),
      );
      if (validTargets.length > 0) {
        const holderTeam = teamMap.get(holderId);
        const holderObs = buildObs(holderId, room, roleMap, teamMap, voteHistory, questHistory);
        const targetId = lakePicker.pickLadyTarget(holderTeam, holderObs, validTargets);
        const targetSeat = seatBySid(targetId, seatsEarly);

        reasoning.push({
          decisionType: 'lake_target',
          round:        room.currentRound,
          attempt:      0,
          actor:        holderId,
          thought:      buildThought(holderObs, 'lake_target', `查 ${seatDigit(targetSeat)}家`, seatsEarly),
        });

        engine.submitLadyOfTheLakeTarget(holderId, targetId);
        const actualTeam = teamMap.get(targetId);
        const claim = lakePicker.decideLakeAnnouncement(holderTeam, targetId, holderObs, actualTeam);
        if (claim !== null) {
          reasoning.push({
            decisionType: 'lake_declare',
            round:        room.currentRound,
            attempt:      0,
            actor:        holderId,
            thought:      buildThought(holderObs, 'lake_declare', claim === 'good' ? '好人' : '壞人', seatsEarly),
          });
          try {
            engine.declareLakeResult(holderId, claim);
          } catch {
            /* best-effort */
          }
        }
        engine.completeLadyPhase();
      } else {
        engine.completeLadyPhase();
      }
      if ((room.state as string) === 'ended') break;
      continue;
    }

    if (room.state === 'discussion') {
      const assassin = agents.find(a => roleMap.get(a.agentId) === 'assassin');
      if (!assassin) break;
      const obs = buildObs(assassin.agentId, room, roleMap, teamMap, voteHistory, questHistory);
      const action = assassin.act({ ...obs, gamePhase: 'assassination' });
      if (action.type !== 'assassinate') throw new Error('Expected assassinate');

      const targetSeat = seatBySid(action.targetId, seatsEarly);
      reasoning.push({
        decisionType: 'assassinate',
        round:        obs.currentRound,
        attempt:      0,
        actor:        assassin.agentId,
        thought:      buildThought(obs, 'assassinate', `${seatDigit(targetSeat)}家`, seatsEarly),
      });

      engine.submitAssassination(assassin.agentId, action.targetId);
      break;
    }
  }

  const evilWins = room.evilWins === true;
  for (const a of agents) {
    const won = evilWins
      ? teamMap.get(a.agentId) === 'evil'
      : teamMap.get(a.agentId) === 'good';
    const obs = buildObs(a.agentId, room, roleMap, teamMap, voteHistory, questHistory);
    a.onGameEnd(obs, won);
  }

  const playerIds = Object.keys(room.players);
  const seats = playerIds.map((id, i) => ({
    seat: i + 1,
    id,
    role: roleMap.get(id)!,
    team: teamMap.get(id)!,
  }));

  const assassinTargetRole = room.assassinTargetId ? roleMap.get(room.assassinTargetId) : undefined;
  const events = engine.getEventLog();

  const captured: CapturedGame = {
    gameIndex,
    roomId,
    seats,
    voteHistory:          room.voteHistory,
    questHistory:         room.questHistory,
    ladyOfTheLakeHistory: room.ladyOfTheLakeHistory ?? [],
    assassinTargetId:     room.assassinTargetId,
    assassinTargetRole,
    winner:               evilWins ? 'evil' : 'good',
    endReason:            room.endReason,
    rounds:               room.currentRound,
    totalVoteAttempts:    room.voteHistory.length,
    eventCount:           events.length,
    reasoning,
  };

  roomManager.deleteRoom(roomId);
  roomManager.destroy();
  return captured;
}

function buildObs(
  playerId:     string,
  room:         Room,
  roleMap:      Map<string, Role>,
  teamMap:      Map<string, 'good' | 'evil'>,
  voteHistory:  VoteRecord[],
  questHistory: QuestRecord[],
): PlayerObservation {
  const myRole = roleMap.get(playerId) ?? 'loyal';
  const myTeam = teamMap.get(playerId) ?? 'good';
  const knownEvils = getKnownEvils(playerId, myRole, roleMap, teamMap);
  const knownWizards = myRole === 'percival'
    ? Array.from(roleMap.entries())
        .filter(([id, r]) => (r === 'merlin' || r === 'morgana') && id !== playerId)
        .map(([id]) => id)
    : undefined;
  const playerIds = Object.keys(room.players);
  const currentLeader = playerIds[room.leaderIndex % playerIds.length];

  let gamePhase: PlayerObservation['gamePhase'] = 'team_select';
  if (room.state === 'discussion') gamePhase = 'assassination';
  else if (room.state === 'quest') gamePhase = 'quest_vote';
  else if (room.questTeam.length > 0) gamePhase = 'team_vote';

  const allEvilIds = myRole === 'assassin' && gamePhase === 'assassination'
    ? Array.from(teamMap.entries())
        .filter(([, t]) => t === 'evil')
        .map(([id]) => id)
    : undefined;

  // Wave A: surface declared lake records (public-only) on observation.
  const lakeHistory = (room.ladyOfTheLakeHistory ?? [])
    .filter((rec) => rec.declared === true && rec.declaredClaim !== undefined)
    .map((rec) => ({
      round:         rec.round,
      holderId:      rec.holderId,
      targetId:      rec.targetId,
      declaredClaim: rec.declaredClaim as 'good' | 'evil',
    }));

  return {
    myPlayerId:    playerId,
    myRole,
    myTeam,
    playerCount:   playerIds.length,
    allPlayerIds:  playerIds,
    knownEvils,
    knownWizards,
    allEvilIds,
    currentRound:  room.currentRound,
    currentLeader,
    failCount:     room.failCount,
    questResults:  room.questResults.filter((r): r is 'success' | 'fail' => r !== 'pending'),
    gamePhase,
    voteHistory:   [...voteHistory],
    questHistory:  [...questHistory],
    proposedTeam:  [...room.questTeam],
    lakeHistory,
  };
}

function getKnownEvils(
  pid:     string,
  role:    Role,
  roleMap: Map<string, Role>,
  teamMap: Map<string, 'good' | 'evil'>,
): string[] {
  switch (role) {
    case 'merlin':
      return Array.from(teamMap.entries())
        .filter(([id, t]) =>
          t === 'evil' && id !== pid && roleMap.get(id) !== 'oberon' && roleMap.get(id) !== 'mordred',
        )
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

// ── Edward-format renderer (with thoughts inline) ───────────────

function questResultEmoji(result: 'success' | 'fail', failCount: number, teamSize: number): string {
  // Edward's spec example shows oox = 2 white 1 black for 3-team
  // (team size N with `failCount` blacks, rest whites — order arbitrary
  // since real game shuffles). We render `failCount` x's followed by
  // (teamSize - failCount) o's for stable readability.
  const o = 'o'.repeat(teamSize - failCount);
  const x = 'x'.repeat(failCount);
  return o + x;
}

function reasoningKey(d: ReasoningEntry, sid: string): string {
  return `${d.decisionType}|${d.round}|${d.attempt}|${sid}`;
}

function getReasoningForVoteRow(
  reasoning: ReasoningEntry[],
  round:     number,
  attempt:   number,
  seats:     CapturedGame['seats'],
): string[] {
  // Pull leader's team_select for this attempt + every player's team_vote
  const out: string[] = [];

  // team_select (one entry per attempt — leader's pick)
  const ts = reasoning.find(
    r => r.decisionType === 'team_select' && r.round === round && r.attempt === attempt,
  );
  if (ts) {
    out.push(`  [${ts.thought}]`);
  }

  // team_votes for this attempt — order by seat
  const votes = reasoning
    .filter(r => r.decisionType === 'team_vote' && r.round === round && r.attempt === attempt)
    .map(r => {
      const seat = seatBySid(r.actor, seats);
      return { seat, thought: r.thought };
    })
    .sort((a, b) => seatSortKey(a.seat) - seatSortKey(b.seat));

  for (const v of votes) {
    out.push(`  [${v.thought}]`);
  }

  return out;
}

function getReasoningForQuestRow(
  reasoning: ReasoningEntry[],
  round:     number,
  seats:     CapturedGame['seats'],
): string[] {
  const out: string[] = [];
  const quest = reasoning
    .filter(r => r.decisionType === 'quest_vote' && r.round === round)
    .map(r => ({ seat: seatBySid(r.actor, seats), thought: r.thought }))
    .sort((a, b) => seatSortKey(a.seat) - seatSortKey(b.seat));
  for (const q of quest) {
    out.push(`  [${q.thought}]`);
  }
  return out;
}

function getReasoningForLakeRow(
  reasoning: ReasoningEntry[],
  round:     number,
  seats:     CapturedGame['seats'],
): string[] {
  const out: string[] = [];
  const lakes = reasoning
    .filter(
      r => (r.decisionType === 'lake_target' || r.decisionType === 'lake_declare') && r.round === round,
    );
  for (const l of lakes) {
    out.push(`  [${l.thought}]`);
  }
  return out;
}

function getReasoningForAssassinate(reasoning: ReasoningEntry[]): string[] {
  return reasoning
    .filter(r => r.decisionType === 'assassinate')
    .map(r => `  [${r.thought}]`);
}

function renderEdwardFormat(game: CapturedGame, gameNum: number): string {
  const lines: string[] = [];
  const seats = game.seats;

  lines.push(`=== Game ${gameNum} === room=${game.roomId} winner=${game.winner === 'good' ? '藍方(好人)' : '紅方(壞人)'}`);
  lines.push('');

  // ── 5 missions ────────────────────────────────────────────
  // Edward 2026-04-29 spec: minimal format — drop `<task X>` headers.
  // Task boundaries are recoverable from blank lines + result rows
  // (oox/oooo/etc.). Rounds not reached emit nothing.
  for (let r = 1; r <= 5; r++) {
    const votes = game.voteHistory.filter(v => v.round === r);
    const quest = game.questHistory.find(q => q.round === r);
    if (votes.length === 0 && !quest) {
      // Round not reached
      continue;
    }

    for (const v of votes) {
      const teamSeats = v.team.map(id => seatBySid(id, seats));
      const teamStr = formatSeatsAsc(teamSeats);

      // Anomaly markers:
      const teamSet = new Set(teamSeats);
      const innerBlackSeats: number[] = [];
      const outerWhiteSeats: number[] = [];
      for (const [pid, approved] of Object.entries(v.votes)) {
        const s = seatBySid(pid, seats);
        if (!approved && teamSet.has(s)) innerBlackSeats.push(s);
        if (approved && !teamSet.has(s)) outerWhiteSeats.push(s);
      }
      const parts: string[] = [];
      if (v.attempt < 5) {
        if (outerWhiteSeats.length > 0) parts.push(`${formatSeatsAsc(outerWhiteSeats)}+`);
        if (innerBlackSeats.length > 0) parts.push(`${formatSeatsAsc(innerBlackSeats)}-`);
      }
      const anomaly = parts.length > 0 ? ` ${parts.join(' ')}` : '';
      const passTag = v.approved ? '' : ''; // approved already implicit (no anomaly tag, in-line below)

      // Edward format example: "169" or "589 3+" or "359" (final pass)
      lines.push(`${teamStr}${anomaly}${passTag}`);

      // Append per-player thoughts
      for (const t of getReasoningForVoteRow(game.reasoning, r, v.attempt, seats)) {
        lines.push(t);
      }
    }

    if (quest) {
      const teamSize = quest.team.length;
      const result = questResultEmoji(quest.result, quest.failCount, teamSize);
      lines.push(`${result}    (任務 R${r}: ${quest.result === 'success' ? '成功' : '失敗'} | ${teamSize - quest.failCount} 白 ${quest.failCount} 黑)`);
      for (const t of getReasoningForQuestRow(game.reasoning, r, seats)) {
        lines.push(t);
      }
    }

    // ── 湖中 inline (after this round's quest result) ──────
    // Edward 2026-04-29 spec: lake events render at the time-point they
    // occur (between round R quest result and round R+1 first proposal),
    // NOT lumped at the end in a separate <湖中> section.
    const lakesThisRound = game.ladyOfTheLakeHistory.filter(l => l.round === r);
    for (const l of lakesThisRound) {
      const holderSeat = seatBySid(l.holderId, seats);
      const targetSeat = seatBySid(l.targetId, seats);
      const claim = l.declaredClaim
        ? (l.declaredClaim === 'good' ? 'o' : 'x')
        : '?';
      lines.push(`${seatDigit(holderSeat)}>${seatDigit(targetSeat)} ${claim}`);
      for (const t of getReasoningForLakeRow(game.reasoning, l.round, seats)) {
        lines.push(t);
      }
    }

    lines.push('');
  }

  // ── 刺殺 (Edward 2026-04-29 spec: one-line `刺殺: <value-or-empty>`) ──
  // Always emit; empty value when assassin did not act (e.g. 三紅 game).
  // Reasoning lines preserved for 8p (inline reasoning is 8p convention).
  const findRoleSeat = (role: Role): string => {
    const seat = seats.find(s => s.role === role);
    return seat ? seatDigit(seat.seat) : '-';
  };
  if (game.assassinTargetId) {
    const assassinSeat = seatBySid(
      seats.find(s => s.role === 'assassin')?.id ?? '',
      seats,
    );
    const targetSeat = seatBySid(game.assassinTargetId, seats);
    lines.push(`刺殺: ${seatDigit(assassinSeat)}k${seatDigit(targetSeat)}`);
    for (const t of getReasoningForAssassinate(game.reasoning)) {
      lines.push(t);
    }
  } else {
    lines.push('刺殺: ');
  }

  // ── 配置 (Edward 2026-04-29 spec: one-line 6-char string, 刺娜德奧派梅) ──
  // Order: 刺(assassin) 娜(morgana) 德(mordred) 奧(oberon) 派(percival) 梅(merlin)
  // 8p has no Oberon → use '-' placeholder for that position.
  // 忠臣 omitted (loyals inferred from remaining seats).
  // 結局 dropped — recoverable from final task result row (oox/ooxxx/etc.) +
  // 刺殺 line (k means assassinated).
  const config =
    findRoleSeat('assassin') +
    findRoleSeat('morgana') +
    findRoleSeat('mordred') +
    findRoleSeat('oberon') +
    findRoleSeat('percival') +
    findRoleSeat('merlin');
  lines.push(`配置: ${config}`);

  return lines.join('\n');
}

// ── main ──────────────────────────────────────────────────────

async function main() {
  process.env.SELFPLAY_ENABLED = 'false';

  const outDir = path.resolve(__dirname, '../staging/selfplay');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  const games: CapturedGame[] = [];
  for (let i = 1; i <= 2; i++) {
    const agents: AvalonAgent[] = Array.from(
      { length: PLAYER_COUNT },
      (_, j) => new HeuristicAgent(`H-${String(j + 1).padStart(2, '0')}`, DIFFICULTY),
    );
    const t0 = Date.now();
    const g = await runOneGame(i, agents);
    const dt = Date.now() - t0;
    console.log(
      `[game ${i}] winner=${g.winner} rounds=${g.rounds} lakes=${g.ladyOfTheLakeHistory.length} ` +
      `assassin→${g.assassinTargetRole ?? '—'} endReason=${g.endReason ?? '—'} ` +
      `reasonings=${g.reasoning.length} (${dt}ms)`,
    );
    games.push(g);
  }

  const now = new Date();
  const ts =
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ` +
    `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} +08`;

  const date = ts.slice(0, 10);
  const mdPath   = path.join(outDir, `qualitative_2games_${date}.md`);
  const jsonPath = path.join(outDir, `qualitative_2games_${date}.json`);

  const header = [
    `# 8人版 Avalon Self-Play (Wave A+B 質化驗證)`,
    `# 完成於 ${ts}`,
    `# Commit: 5cbaa649 (Wave B Part 2-4 — pyramid baseline wired)`,
    `# 8-player config: 5 good (Merlin/Percival/3 Loyal) + 3 evil (Assassin/Morgana/Mordred)`,
    `#                  team sizes R1/R2/R3/R4/R5 = 3/4/4/5/5; R4 needs 2 fails`,
    `#                  NOTE: 任務 spec listed Oberon for 8p; AVALON_CONFIG canonical 8p has Mordred (no Oberon).`,
    `#                  Run uses canonical config.`,
    ``,
  ].join('\n');

  const body = games.map((g, i) => renderEdwardFormat(g, i + 1)).join('\n\n');

  fs.writeFileSync(mdPath, header + body, 'utf8');
  fs.writeFileSync(jsonPath, JSON.stringify(games, null, 2), 'utf8');

  console.log(`\n[wrote] ${mdPath}`);
  console.log(`[wrote] ${jsonPath}`);
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
