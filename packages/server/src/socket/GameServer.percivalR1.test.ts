/**
 * GameServer bot path — Percival's R1 thumbs (`AgentTuning.percivalNoThumbsR1`,
 * D5 fixes 2026-10-14, docs/ai/logic_first.md).
 *
 * The live bot builds its observation with `GameServer.buildBotObservation`
 * and decides through `HeuristicAgent.act` → ForwardAgent. These tests take
 * the observation from the server wiring (role knowledge from the room, the
 * vote history the engine keeps) and run the production decision on it, so
 * the knownWizards wiring is covered too:
 *   - Morgana on: Percival sees two thumbs and puts neither on his R1 team;
 *   - Morgana off in the lobby (she becomes a minion): Percival sees one
 *     wizard, the certain Merlin, and the rule does not apply;
 *   - a thumb that put the other thumb on its own R1 team: the included thumb
 *     may go on Percival's team (`percivalR1ThumbOnThumb`), the other never.
 */
import { describe, expect, it } from 'vitest';
import { Server as SocketIOServer } from 'socket.io';
import { createServer } from 'http';
import type { Player, Room, Role, VoteRecord } from '@avalon/shared';

import { GameServer } from './GameServer';
import { HeuristicAgent } from '../ai/HeuristicAgent';
import { ForwardAgent } from '../ai/forward/ForwardAgent';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../ai/AgentTuning';
import { percivalNoThumbsR1Active } from '../ai/PercivalThumbs';
import type { PlayerObservation } from '../ai/types';
import type { GameEngine } from '../game/GameEngine';
import { GameEngine as GameEngineImpl } from '../game/GameEngine';
import { percivalR1TeamLegal } from '../ai/PercivalR1Lead';
import { seededRandom } from '../ai/benchmark/agreement';

const EVIL: Role[] = ['assassin', 'morgana', 'mordred', 'oberon', 'minion'];

function player(id: string, role: Role): Player {
  return { id, name: id, role, team: EVIL.includes(role) ? 'evil' : 'good', status: 'active', isBot: true } as Player;
}

/** p1 assassin, p2 morgana (or minion), p3 mordred, p4 oberon, p5 merlin, p6 percival, p7–p10 loyal. */
function makeRoom(morgana: boolean, voteHistory: VoteRecord[] = []): Room {
  const roles: Role[] = ['assassin', morgana ? 'morgana' : 'minion', 'mordred', 'oberon', 'merlin', 'percival', 'loyal', 'loyal', 'loyal', 'loyal'];
  const players: Record<string, Player> = {};
  roles.forEach((role, i) => { players[`p${i + 1}`] = player(`p${i + 1}`, role); });
  return {
    id: 'room-percival-r1',
    state: 'voting',
    players,
    host: 'p1',
    leaderIndex: 5,
    currentRound: 1,
    questTeam: [],
    questResults: [],
    questHistory: [],
    voteHistory,
    votes: {},
    failCount: voteHistory.length,
    maxPlayers: 10,
    createdAt: Date.now(),
    isPrivate: false,
    ladyOfTheLakeEnabled: true,
    ladyOfTheLakeHolder: 'p10',
    ladyOfTheLakeUsed: ['p10'],
    ladyOfTheLakeHistory: [],
  } as unknown as Room;
}

interface ServerInternals {
  buildBotObservation(r: Room, botId: string, engine: GameEngine, phase: PlayerObservation['gamePhase']): PlayerObservation;
}

const ENGINE = { getCurrentLeaderId: () => 'p6' } as unknown as GameEngine;

function serverObs(room: Room): PlayerObservation {
  const server = new GameServer(new SocketIOServer(createServer())) as unknown as ServerInternals;
  return server.buildBotObservation(room, 'p6', ENGINE, 'team_select');
}

/** The production decision (HeuristicAgent.act routes to ForwardAgent with USE_FORWARD_REASONING). */
function botTeam(obs: PlayerObservation, tuning: AgentTuning): string[] {
  const base = new HeuristicAgent('p6', undefined, undefined, tuning);
  const fwd = new ForwardAgent('p6', base);
  fwd.onGameStart(obs);
  base._ingestForTesting(obs);
  const d = fwd.decide(obs);
  expect(d.reasoningTrace.usedFallback).toBe(false);
  if (d.action.type !== 'team_select') throw new Error('expected a team');
  return d.action.teamIds;
}

const normal = (attempt: number, leader: string, team: string[]): VoteRecord => {
  const votes: Record<string, boolean> = {};
  for (let i = 1; i <= 10; i++) votes[`p${i}`] = team.includes(`p${i}`);
  return { round: 1, attempt, leader, team, approved: false, votes };
};

const PROD: AgentTuning = { ...DEFAULT_AGENT_TUNING };
const OFF: AgentTuning = { ...DEFAULT_AGENT_TUNING, percivalNoThumbsR1: false, percivalR1ThumbOnThumb: false };

describe('GameServer bot path — Percival R1 thumbs', () => {
  it('Morgana on: two thumbs from the server wiring, neither on the R1 team (every attempt)', () => {
    const history = [
      normal(1, 'p1', ['p1', 'p3', 'p7']),
      normal(2, 'p2', ['p2', 'p8', 'p9']),
      normal(3, 'p3', ['p3', 'p7', 'p10']),
      normal(4, 'p4', ['p4', 'p8', 'p10']),
    ];
    for (let k = 0; k <= 4; k++) {
      const obs = serverObs(makeRoom(true, history.slice(0, k)));
      expect([...(obs.knownWizards ?? [])].sort()).toEqual(['p2', 'p5']);
      expect(percivalNoThumbsR1Active(PROD, obs)).toBe(true);
      const team = botTeam(obs, PROD);
      expect(team).toHaveLength(3);
      expect(team).toContain('p6');
      expect(team.filter((id) => id === 'p2' || id === 'p5')).toEqual([]);
    }
  });

  it('the observation says where the lake starts, or that this room has none', () => {
    expect(serverObs(makeRoom(true)).lakeStart).toBe('p10');
    expect(serverObs({ ...makeRoom(true), ladyOfTheLakeEnabled: false, ladyOfTheLakeHolder: undefined }).lakeStart).toBeNull();
  });

  it('Morgana off in the lobby: one wizard (the certain Merlin) — the rule does not apply', () => {
    const obs = serverObs(makeRoom(false, [normal(1, 'p1', ['p1', 'p3', 'p7'])]));
    expect(obs.knownWizards).toEqual(['p5']);
    expect(percivalNoThumbsR1Active(PROD, obs)).toBe(false);
    // Same decision as with the switch off: the rule leaves this game alone.
    expect(botTeam(obs, PROD)).toEqual(botTeam(obs, OFF));
  });

  it('thumb-on-thumb: Morgana (p2) put Merlin (p5) on her R1 team → p5 may go on Percival\'s team, p2 never', () => {
    const history = [normal(1, 'p1', ['p1', 'p3', 'p7']), normal(2, 'p2', ['p2', 'p5', 'p8'])];
    const obs = serverObs(makeRoom(true, history));
    const team = botTeam(obs, PROD);
    expect(team).toContain('p5');
    expect(team).not.toContain('p2');
    // Exception off → no thumb at all.
    const noException = botTeam(obs, { ...PROD, percivalR1ThumbOnThumb: false });
    expect(noException.filter((id) => id === 'p2' || id === 'p5')).toEqual([]);
  });
});

describe('GameServer bot path — swapR1R2 room, Percival leads 1-1 (4-seat R1)', () => {
  it('the observation carries the engine sizes and the Percival 1-1 pick fills all 4 seats by its own rules', () => {
    const swapEngine = { getCurrentLeaderId: () => 'p6', getEffectiveQuestSizes: () => [4, 3, 4, 5, 5] } as unknown as GameEngine;
    const server = new GameServer(new SocketIOServer(createServer())) as unknown as ServerInternals;
    const obs = server.buildBotObservation(makeRoom(true), 'p6', swapEngine, 'team_select');
    expect(obs.questTeamSizes).toEqual([4, 3, 4, 5, 5]);
    expect(serverObs(makeRoom(true)).questTeamSizes).toBeUndefined();
    for (let i = 0; i < 40; i++) {
      const a = new HeuristicAgent('p6', undefined, undefined, PROD).act(obs);
      if (a.type !== 'team_select') throw new Error('expected a team');
      // Exactly the engine's size: the socket fallback never pads it (padding knows no thumb / 外灑 rules).
      expect(a.teamIds).toHaveLength(4);
      expect(new Set(a.teamIds).size).toBe(4);
      expect(a.teamIds.filter((id) => id === 'p2' || id === 'p5')).toEqual([]);
    }
  });
});

/**
 * #545 (c): a full swapped room — real `GameEngine` (swapR1R2 → 4-seat R1), real `GameServer.scheduleBotActions`
 * team-selection path, real `HeuristicAgent` leader. Percival leads 1-1; the engine's `selectQuestTeam` is
 * recorded so the test sees whether the agent's pick went in as is or had to be padded by the fallback.
 */
function swappedRoom(seed: number): { room: Room; engine: GameEngineImpl; percival: string; thumbs: string[] } {
  const ids = Array.from({ length: 10 }, (_, i) => `b${seed}-${i + 1}`);
  const players: Record<string, Player> = Object.fromEntries(ids.map((id) => [id, {
    id, name: id, role: null, team: null, status: 'active', createdAt: Date.now(), isBot: true,
  } as unknown as Player]));
  const room = {
    id: `swap-${seed}`, name: 'swapR1R2 Percival 1-1', host: ids[0], state: 'lobby', players, maxPlayers: 10, currentRound: 0, maxRounds: 5,
    votes: {}, questTeam: [], questResults: [], failCount: 0, evilWins: null, leaderIndex: 0, voteHistory: [], questHistory: [], questVotedCount: 0,
    roleOptions: { percival: true, morgana: true, oberon: true, mordred: true, ladyOfTheLake: true, swapR1R2: true },
    readyPlayerIds: [], createdAt: Date.now(), updatedAt: Date.now(),
  } as unknown as Room;
  const engine = new GameEngineImpl(room);
  engine.startGame();
  const seats = Object.keys(room.players);
  const percival = seats.find((id) => room.players[id].role === 'percival')!;
  const thumbs = seats.filter((id) => room.players[id].role === 'merlin' || room.players[id].role === 'morgana');
  // Percival leads the first proposal.
  (engine as unknown as { currentLeaderIndex: number }).currentLeaderIndex = seats.indexOf(percival);
  room.leaderIndex = seats.indexOf(percival);
  return { room, engine, percival, thumbs };
}

/** Runs the server's bot team selection once; returns every team the server offered the engine. */
async function botLeads(tuning: AgentTuning, seed: number): Promise<{ room: Room; percival: string; thumbs: string[]; offered: string[][]; obs: PlayerObservation }> {
  // Seeded: seats, roles and the agent's pick are reproducible (the old seat-order padding fails on fixed seeds).
  const random = Math.random;
  Math.random = seededRandom(`swap-${seed}`);
  try {
    return await botLeadsSeeded(tuning, seed);
  } finally {
    Math.random = random;
  }
}

async function botLeadsSeeded(tuning: AgentTuning, seed: number): Promise<{ room: Room; percival: string; thumbs: string[]; offered: string[][]; obs: PlayerObservation }> {
  const { room, engine, percival, thumbs } = swappedRoom(seed);
  expect(engine.getEffectiveQuestSizes()[0]).toBe(4);
  expect(engine.getCurrentLeaderId()).toBe(percival);
  const offered: string[][] = [];
  const select = engine.selectQuestTeam.bind(engine);
  engine.selectQuestTeam = (team: string[]) => { offered.push([...team]); select(team); };
  const agent = new HeuristicAgent(percival, undefined, undefined, tuning);
  const server = Object.create(GameServer.prototype) as GameServer;
  Object.assign(server, {
    frozen: false,
    roomManager: { getRoom: () => room },
    gameEngines: new Map([[room.id, engine]]),
    botAgents: new Map([[percival, agent]]),
    botDelayScale: 0,
    botVoteRecovery: new Map(),
    practice: new Map(),
    isPracticeRoom: () => false,
    broadcastRoomState: () => undefined,
    commitPracticeTrace: () => undefined,
  });
  const internals = server as unknown as ServerInternals & { scheduleBotActions(id: string): void };
  const obs = internals.buildBotObservation(room, percival, engine, 'team_select');
  agent.onGameStart(obs);
  const schedule = internals.scheduleBotActions;
  // Only the team-selection step: the voting step it schedules next is not part of this test.
  internals.scheduleBotActions = () => undefined;
  const err = console.error;
  console.error = () => undefined; // the 3-seat pick's rejection is logged on purpose
  try {
    schedule.call(server, room.id);
    for (let i = 0; i < 50 && room.questTeam.length === 0; i++) await new Promise((r) => setTimeout(r, 2));
  } finally {
    console.error = err;
    engine.cleanup();
  }
  return { room, percival, thumbs, offered, obs };
}

describe('GameServer bot path — full swapR1R2 room, Percival leads 1-1 (#545 (c))', () => {
  it('percivalR1Seats on: the agent\'s own 4-seat pick goes in without padding and keeps every thumb rule', async () => {
    for (let seed = 0; seed < 12; seed++) {
      const { room, thumbs, offered, obs } = await botLeads(PROD, seed);
      expect(thumbs).toHaveLength(2);
      expect(offered).toHaveLength(1); // accepted on the first try: no fallback, no padding
      expect(room.questTeam).toEqual(offered[0]);
      expect(room.questTeam).toHaveLength(4);
      expect(room.questTeam.filter((id) => thumbs.includes(id))).toEqual([]);
      expect(obs.questTeamSizes?.[0]).toBe(4);
      expect(percivalR1TeamLegal(obs, room.questTeam)).toBe(true);
    }
  });

  it('percivalR1Seats off: the 3-seat upstream pick is padded to 4 without a thumb, keeping the upstream seats', async () => {
    let padded = 0;
    for (let seed = 0; seed < 12; seed++) {
      const { room, percival, thumbs, offered } = await botLeads({ ...PROD, percivalR1Seats: 0 }, 100 + seed);
      expect(room.questTeam).toHaveLength(4);
      expect(room.questTeam.filter((id) => thumbs.includes(id))).toEqual([]);
      expect(room.questTeam).toContain(percival);
      if (offered[0].length !== 4) {
        // The upstream pick was sized from the table: the fallback padded it.
        padded++;
        expect(offered).toHaveLength(2);
        for (const id of offered[0]) expect(room.questTeam).toContain(id);
      }
    }
    // The table-sized upstream pick is what #545 (a) is about: the padding path must actually run.
    expect(padded).toBeGreaterThan(0);
  });
});
