/**
 * GameServer — bot Lady-of-the-Lake path (2026-10-13 live parity).
 *
 * The live bot used to pick a uniformly random eligible target and run its
 * own claim rule (good = truth, red = invert), so the lake `AgentTuning`
 * switches only affected self-play. It now asks the bot's own agent
 * (`pickLakeTarget` / `declareLake`, i.e. `LakePolicy` with the bot's
 * tuning) and falls back to the old behaviour when the agent is missing,
 * lacks the lake API, throws, or returns an ineligible target — and for
 * every bot when `AVALON_BOT_LAKE_VIA_AGENT=0`.
 *
 * Every HeuristicAgent here gets a complete tuning object so exported
 * `AVALON_TUNING_*` variables cannot change the expectations, and the
 * routing switch is pinned per test with `vi.stubEnv`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Server as SocketIOServer } from 'socket.io';
import { createServer } from 'http';
import type { Player, Room, Role } from '@avalon/shared';

import { GameServer, isBotLakeViaAgentEnabled } from './GameServer';
import { HeuristicAgent } from '../ai/HeuristicAgent';
import { KnightAgent } from '../arena/knightAgent';
import { returnLakeOptions } from '../ai/belief/Certainty';
import { RandomAgent } from '../ai/RandomAgent';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING } from '../ai/AgentTuning';
import type { AvalonAgent, PlayerObservation } from '../ai/types';
import type { GameEngine } from '../game/GameEngine';
import { bayesOptionsOf, bayesWorlds } from '../ai/belief/BayesBelief';
import { pickingTeam } from '../ai/belief/flowRead1210';
import { withSeededRandom } from '../ai/benchmark/agreement';
import { buildScenario, observationOf } from '../ai/scenarios/scenarioSuite';

const EVIL: Role[] = ['assassin', 'morgana', 'mordred', 'oberon'];

function player(id: string, role: Role): Player {
  return {
    id,
    name: id,
    role,
    team: EVIL.includes(role) ? 'evil' : 'good',
    status: 'active',
    isBot: true,
  } as Player;
}

/** 10 seats: p1 assassin, p2 morgana, p3 mordred, p4 oberon, p5 merlin, p6 percival, p7–p10 loyal. */
function makeRoom(over: Partial<Room> = {}): Room {
  const roles: Role[] = ['assassin', 'morgana', 'mordred', 'oberon', 'merlin', 'percival', 'loyal', 'loyal', 'loyal', 'loyal'];
  const players: Record<string, Player> = {};
  roles.forEach((role, i) => { players[`p${i + 1}`] = player(`p${i + 1}`, role); });
  return {
    id: 'room-bot-lake',
    state: 'lady_of_the_lake',
    players,
    host: 'p1',
    leaderIndex: 0,
    currentRound: 2,
    questTeam: [],
    questResults: ['fail', 'success'],
    questHistory: [
      { round: 1, team: ['p2', 'p5', 'p6'], result: 'fail', failCount: 1 },
      { round: 2, team: ['p3', 'p7', 'p8', 'p9'], result: 'success', failCount: 0 },
    ],
    voteHistory: [],
    votes: {},
    failCount: 0,
    maxPlayers: 10,
    createdAt: Date.now(),
    isPrivate: false,
    ladyOfTheLakeEnabled: true,
    ladyOfTheLakeHolder: 'p1',
    ladyOfTheLakeUsed: ['p10', 'p1'],
    ladyOfTheLakeHistory: [],
    ...over,
  } as unknown as Room;
}

interface BotLakeInternals {
  botAgents: Map<string, AvalonAgent>;
  pickBotLakeTarget(r: Room, holderId: string, eligible: readonly string[], engine: GameEngine): string | undefined;
  decideBotLakeClaim(room: Room, holderId: string, targetId: string, engine?: GameEngine): 'good' | 'evil' | null;
}

function makeServer(): BotLakeInternals {
  const io = new SocketIOServer(createServer());
  return new GameServer(io) as unknown as BotLakeInternals;
}

const ENGINE = { getCurrentLeaderId: () => 'p3' } as unknown as GameEngine;
const ELIGIBLE = ['p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9'];
const PRODUCTION = { ...DEFAULT_AGENT_TUNING };
const HUMAN_STRATEGY = { ...LEGACY_AGENT_TUNING, evilLakeHumanStrategy: true };

beforeEach(() => { vi.stubEnv('AVALON_BOT_LAKE_VIA_AGENT', ''); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('GameServer bot lake — agent decides target and claim', () => {
  it('red bot with evilLakeHumanStrategy lakes its most suspected visible teammate and washes them', () => {
    const server = makeServer();
    server.botAgents.set('p1', new HeuristicAgent('p1', undefined, undefined, HUMAN_STRATEGY));
    const room = makeRoom();
    const target = server.pickBotLakeTarget(room, 'p1', ELIGIBLE, ENGINE);
    expect(target).toBe('p2'); // on the failed R1 mission → most pressured teammate
    const claim = server.decideBotLakeClaim({ ...room, ladyOfTheLakeResult: 'evil' } as Room, 'p1', 'p2', ENGINE);
    expect(claim).toBe('good');
  });

  it('the agent claim replaces the old inversion (red bot, human strategy, truthful "good" on a blue)', () => {
    const server = makeServer();
    server.botAgents.set('p1', new HeuristicAgent('p1', undefined, undefined, HUMAN_STRATEGY));
    const room = { ...makeRoom(), ladyOfTheLakeResult: 'good' } as Room;
    expect(server.decideBotLakeClaim(room, 'p1', 'p7', ENGINE)).toBe('good');
  });

  it('good bot (production tuning) extends the trust chain at 1-1 and tells the truth', () => {
    const server = makeServer();
    const room = makeRoom({ ladyOfTheLakeHolder: 'p7', ladyOfTheLakeUsed: ['p10', 'p7'] } as Partial<Room>);
    server.botAgents.set('p7', new HeuristicAgent('p7', undefined, undefined, PRODUCTION));
    const eligible = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p8', 'p9'];
    const target = server.pickBotLakeTarget(room, 'p7', eligible, ENGINE);
    // 1-1 and the holder went on the passed R2 mission: `lakeValue` (LakeValue.ts, production default since
    // 2026-12-23) lakes a fellow R2 member — most likely good, so a trusted next holder (Edward:
    // 「信任鏈的湖中選擇對於一紅一藍時幾乎成立」).
    expect(target).toBe('p3');
    // This room has no proposals on record, so p3 / p8 / p9 are exactly alike: the last tie follows the leader order of the next
    // round (its fifth leader, then the earliest), never the seat number — turning the table changes nothing, moving the lead does.
    const seatsFrom = (k: number): Room => ({ ...room, players: Object.fromEntries([...Object.entries(room.players).slice(k), ...Object.entries(room.players).slice(0, k)]) } as Room);
    for (let k = 1; k < 10; k++) expect(server.pickBotLakeTarget(seatsFrom(k), 'p7', eligible, ENGINE)).toBe('p3');
    const ledBy = (id: string): string | undefined => server.pickBotLakeTarget(room, 'p7', eligible, { getCurrentLeaderId: () => id } as unknown as GameEngine);
    expect([ledBy('p8'), ledBy('p4'), ledBy('p5')]).toEqual(['p8', 'p8', 'p9']);
    // The old production rule (`goodLakeTargetMostSuspicious`) inspects the failed R1 mission.
    const mostSuspicious = { ...PRODUCTION, lakeValue: 0, goodLakeTargetMostSuspicious: true, goodLakeInfoMax: false };
    server.botAgents.set('p7', new HeuristicAgent('p7', undefined, undefined, mostSuspicious));
    expect(['p2', 'p5', 'p6']).toContain(server.pickBotLakeTarget(room, 'p7', eligible, ENGINE));
    const claimRoom = { ...room, ladyOfTheLakeResult: 'evil' } as Room;
    expect(server.decideBotLakeClaim(claimRoom, 'p7', 'p2', ENGINE)).toBe('evil');
  });

  it('practice reasons read the lake the agent really made: an AI騎士 whose layer replaced the target and the claim says so', () => {
    const server = makeServer() as unknown as {
      botAgents: Map<string, AvalonAgent>;
      isPracticeRoom(id: string): boolean;
      pickBotLakeTargetDetailed(r: Room, holderId: string, eligible: readonly string[], engine: GameEngine): { target: string; source: string; agent?: AvalonAgent; obs?: PlayerObservation };
      decideBotLakeClaimDetailed(r: Room, holderId: string, targetId: string, engine: GameEngine): { claim: 'good' | 'evil' | null; actual?: 'good' | 'evil'; source: string; agent?: AvalonAgent; obs?: PlayerObservation };
      preparePracticeTrace(r: Room, botId: string, obs: PlayerObservation, input: unknown): object;
      practiceExplainPending: WeakMap<object, { fill: () => { plain?: { choice: string } } }>;
    };
    server.isPracticeRoom = () => true;
    const knight = new KnightAgent('p1', HUMAN_STRATEGY, null);
    Object.assign(knight.residualPolicy, { lakeTarget: () => 'p7', lakeClaim: () => 'evil' });
    server.botAgents.set('p1', knight);
    const room = makeRoom();
    const pick = server.pickBotLakeTargetDetailed(room, 'p1', ELIGIBLE, ENGINE);
    expect(pick).toMatchObject({ target: 'p7', source: 'agent' });
    const lake = server.preparePracticeTrace(room, 'p1', pick.obs!, { kind: 'lake_target', targetId: pick.target, eligible: ELIGIBLE, source: pick.source, agent: pick.agent });
    const seen = { ...room, ladyOfTheLakeResult: 'good' } as Room;
    const said = server.decideBotLakeClaimDetailed(seen, 'p1', 'p7', ENGINE);
    expect(said.claim).toBe('evil');
    const claim = server.preparePracticeTrace(seen, 'p1', said.obs!, { kind: 'lake_declare', targetId: 'p7', claim: said.claim, actual: said.actual, source: said.source, agent: said.agent });
    // 理由是空檔才算的：AI 已經做了別的決定，說的還是那一次。
    expect(server.practiceExplainPending.get(lake)!.fill().plain!.choice).toMatch(/^這手是模仿.*它湖 7家（不是它認得的隊友）；引擎本來會湖 2家/);
    expect(server.practiceExplainPending.get(claim)!.fill().plain!.choice).toMatch(/^這手是模仿.*宣告 7家 是壞人（說謊）；引擎本來會宣告他是好人/);
  });

  it('random fallback target: no agent rule in the stored reason, even when the seat happens to be a return-lake seat', () => {
    const server = makeServer() as unknown as {
      botAgents: Map<string, AvalonAgent>;
      isPracticeRoom(id: string): boolean;
      buildBotObservation(r: Room, id: string, e: GameEngine, phase: string): PlayerObservation;
      preparePracticeTrace(r: Room, botId: string, obs: PlayerObservation, input: unknown): object;
      practiceExplainPending: WeakMap<object, { fill: () => { reason: string; rule?: string; plain?: { choice: string } } }>;
    };
    server.isPracticeRoom = () => true;
    server.botAgents.set('p1', new HeuristicAgent('p1', undefined, undefined, PRODUCTION));
    const room = makeRoom();
    // 第 1 局 p2、p3、p4 三張失敗（都是紅）、上一湖 p5 說 p1 是壞人：其他人照公開紀錄確定是好人的可以還湖。
    const obs = {
      ...server.buildBotObservation(room, 'p1', ENGINE, 'team_select'),
      questResults: ['fail'], questHistory: [{ round: 1, team: ['p2', 'p3', 'p4'], result: 'fail', failCount: 3 }],
      lakeHistory: [{ round: 2, holderId: 'p5', targetId: 'p1', declaredClaim: 'evil' }],
    } as unknown as PlayerObservation;
    const back = returnLakeOptions(obs, 'p1', ['p6', 'p7', 'p8', 'p9', 'p10']);
    expect(back.length).toBeGreaterThan(0);
    const e = server.preparePracticeTrace(room, 'p1', obs, { kind: 'lake_target', targetId: back[0], eligible: ['p6', 'p7', 'p8', 'p9', 'p10'], source: 'fallback' });
    const r = server.practiceExplainPending.get(e)!.fill();
    expect(JSON.stringify([r.reason, r.rule, r.plain?.choice])).not.toContain('還湖');
    expect(r.rule).toBeUndefined();
  });

  it('only ever returns an eligible id', () => {
    const server = makeServer();
    server.botAgents.set('p1', new HeuristicAgent('p1', undefined, undefined, PRODUCTION));
    const room = makeRoom();
    for (const eligible of [['p5'], ['p4', 'p9'], ELIGIBLE]) {
      expect(eligible).toContain(server.pickBotLakeTarget(room, 'p1', eligible, ENGINE));
    }
    expect(server.pickBotLakeTarget(room, 'p1', [], ENGINE)).toBeUndefined();
  });
});

describe('GameServer bot lake — fallback to the pre-2026-10-13 behaviour', () => {
  it('AVALON_BOT_LAKE_VIA_AGENT=0 → every bot uses the old random target and good = truth / red = invert', () => {
    vi.stubEnv('AVALON_BOT_LAKE_VIA_AGENT', '0');
    const server = makeServer();
    server.botAgents.set('p1', new HeuristicAgent('p1', undefined, undefined, HUMAN_STRATEGY));
    server.botAgents.set('p7', new HeuristicAgent('p7', undefined, undefined, PRODUCTION));
    const room = makeRoom();
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    try {
      expect(server.pickBotLakeTarget(room, 'p1', ELIGIBLE, ENGINE)).toBe('p9');
    } finally {
      spy.mockRestore();
    }
    // The agent would say "good" on this blue (truthful goodwill); the old rule inverts.
    expect(server.decideBotLakeClaim({ ...room, ladyOfTheLakeResult: 'good' } as Room, 'p1', 'p7', ENGINE)).toBe('evil');
    expect(server.decideBotLakeClaim({ ...room, ladyOfTheLakeResult: 'evil' } as Room, 'p1', 'p2', ENGINE)).toBe('good');
    const goodRoom = makeRoom({ ladyOfTheLakeHolder: 'p7', ladyOfTheLakeUsed: ['p10', 'p7'] } as Partial<Room>);
    expect(server.decideBotLakeClaim({ ...goodRoom, ladyOfTheLakeResult: 'good' } as Room, 'p7', 'p5', ENGINE)).toBe('good');
  });

  it('isBotLakeViaAgentEnabled: on unless explicitly 0 / false / off / no', () => {
    expect(isBotLakeViaAgentEnabled({})).toBe(true);
    expect(isBotLakeViaAgentEnabled({ AVALON_BOT_LAKE_VIA_AGENT: '1' })).toBe(true);
    expect(isBotLakeViaAgentEnabled({ AVALON_BOT_LAKE_VIA_AGENT: 'junk' })).toBe(true);
    for (const off of ['0', 'false', 'OFF', ' no ']) {
      expect(isBotLakeViaAgentEnabled({ AVALON_BOT_LAKE_VIA_AGENT: off })).toBe(false);
    }
  });

  it('agent without the lake API (RandomAgent) → random eligible target and the inversion claim', () => {
    const server = makeServer();
    server.botAgents.set('p1', new RandomAgent('p1'));
    const room = makeRoom();
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    try {
      expect(server.pickBotLakeTarget(room, 'p1', ELIGIBLE, ENGINE)).toBe('p9');
    } finally {
      spy.mockRestore();
    }
    expect(server.decideBotLakeClaim({ ...room, ladyOfTheLakeResult: 'good' } as Room, 'p1', 'p7', ENGINE)).toBe('evil');
    expect(server.decideBotLakeClaim({ ...room, ladyOfTheLakeResult: 'evil' } as Room, 'p1', 'p2', ENGINE)).toBe('good');
  });

  it('agent that throws → fallback, never throws out of the timer path', () => {
    const server = makeServer();
    const broken = {
      agentId: 'p1',
      agentType: 'heuristic',
      onGameStart: () => undefined,
      act: () => { throw new Error('boom'); },
      onGameEnd: () => undefined,
      pickLakeTarget: () => { throw new Error('boom'); },
      declareLake: () => { throw new Error('boom'); },
    } as unknown as AvalonAgent;
    server.botAgents.set('p1', broken);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const room = makeRoom();
      expect(ELIGIBLE).toContain(server.pickBotLakeTarget(room, 'p1', ELIGIBLE, ENGINE));
      expect(server.decideBotLakeClaim({ ...room, ladyOfTheLakeResult: 'good' } as Room, 'p1', 'p7', ENGINE)).toBe('evil');
    } finally {
      err.mockRestore();
    }
  });

  it('agent returning an ineligible id → random eligible target', () => {
    const server = makeServer();
    const liar = {
      agentId: 'p1',
      agentType: 'heuristic',
      onGameStart: () => undefined,
      act: () => ({ type: 'team_vote', vote: true }),
      onGameEnd: () => undefined,
      pickLakeTarget: () => 'p10',
      declareLake: () => 'good',
    } as unknown as AvalonAgent;
    server.botAgents.set('p1', liar);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(ELIGIBLE).toContain(server.pickBotLakeTarget(makeRoom(), 'p1', ELIGIBLE, ENGINE));
    } finally {
      warn.mockRestore();
    }
  });

  it('no engine handed in → old rule (kept for callers outside the bot timer)', () => {
    const server = makeServer();
    server.botAgents.set('p1', new HeuristicAgent('p1', undefined, undefined, HUMAN_STRATEGY));
    const room = { ...makeRoom(), ladyOfTheLakeResult: 'good' } as Room;
    expect(server.decideBotLakeClaim(room, 'p1', 'p7')).toBe('evil');
  });

  it('unknown holder camp or unknown target camp → null (caller skips the declaration)', () => {
    const server = makeServer();
    const room = makeRoom();
    room.players.p1 = { ...room.players.p1, team: null } as unknown as Player;
    expect(server.decideBotLakeClaim(room, 'p1', 'p7', ENGINE)).toBeNull();
    const room2 = makeRoom();
    room2.players.p7 = { ...room2.players.p7, team: null } as unknown as Player;
    expect(server.decideBotLakeClaim(room2, 'p1', 'p7', ENGINE)).toBeNull();
  });
});

/** 輪到派西湖：[角色（刺娜德奧派梅）, 牌譜]。前四個：湖也讀隊長視角減半（位元 4）時會換一家湖。 */
const PERCIVAL_LAKES = [
  ['135609', '138, 257, 369, 460, 350, ooo, 3560, 3570, 3580, 3590, 3560, ooox'],
  ['456102', '170, 259, 359, 470, 350, oox, 1468, 1790, 7890, 1890, 5780, ooox'],
  ['261405', '158, 268, 369, 478, 158, oox, 4679, 4678, 4678, 3679, 6790, ooox'],
  ['478605', '137, 237, 358, 345, 358, oox, 3467, 3467, 3678 3-, 3679, 3470, ooox'],
  // 第 3 局之後，被 0 家湖過的派西拿湖：拇指派過兩次隊，位元 1 在挑隊時會動到份量。
  ['527643', '149, 278, 367, 478, 350, ooo, 3560, 3570, 3580, 3590, 3560, ooxx, 0>4 o, 1478 6+ 4-, 2348 6+ 4-, 3479 6+ 49-, 4789 6+, 4579, ooox'],
  ['104952', '125, 279, 349, 467, 567, ooo, 2567, 2567, 5678, 5679, 5670, ooox, 0>5 x, 1567 5-, 2467, 3567 5-, 4567 5-, 2567, oooo'],
] as const;

describe('派西的湖：拇指自己的動作、隊長視角減半（percivalWorldRead 位元 1、4）不讀，挑隊照讀', () => {
  /** 正式對局的房間：任務剛開完、輪到派西湖（`next` = 進到下一局、換派西當隊長）。 */
  const live = (roles: string, record: string, next = false): PlayerObservation => {
    const b = buildScenario({ id: 't', cls: 'percival', title: '', source: '', roles, record: record.split(', '), ask: { kind: 'lakeTarget' }, expect: [] } as never);
    const o = observationOf(b);
    const round = o.questHistory.length;
    const players = Object.fromEntries(o.allPlayerIds.map((id, i) => [id, player(id, b.game.seatRoles[i] as Role)]));
    const room = makeRoom({ players, currentRound: next ? round + 1 : round, state: next ? 'voting' : 'lady_of_the_lake', questResults: o.questResults, questHistory: o.questHistory, voteHistory: o.voteHistory, ladyOfTheLakeHolder: o.myPlayerId, ladyOfTheLakeUsed: [o.myPlayerId],
      ladyOfTheLakeHistory: (o.lakeHistory ?? []).map((l) => ({ round: l.round, holderId: l.holderId, targetId: l.targetId, result: 'good', declared: true, declaredClaim: l.declaredClaim })) } as Partial<Room>);
    const server = makeServer() as unknown as { buildBotObservation(r: Room, id: string, e: GameEngine, phase: string): PlayerObservation };
    const engine = { getCurrentLeaderId: () => o.myPlayerId } as unknown as GameEngine;
    return { ...server.buildBotObservation(room, o.myPlayerId, engine, 'team_select'), gameId: `lake-${roles}` };
  };
  const tuningOf = (bits: number) => ({ ...DEFAULT_AGENT_TUNING, percivalWorldRead: bits });
  const wts = (o: PlayerObservation, bits: number): number[] => [...bayesWorlds(o, bayesOptionsOf(tuningOf(bits))).wts];

  it.each(PERCIVAL_LAKES)('%s %s', (roles, record) => {
    const lake = live(roles, record);
    const lead = live(roles, record, true);
    expect([lake.myRole, lake.lakeHistory?.length]).toEqual(['percival', record.includes('>') ? 1 : 0]);
    expect([lake.gamePhase, pickingTeam(lake), pickingTeam(lead)]).toEqual(['team_select', false, true]);
    // 真人重播給湖的觀察也分得開。
    const replay = observationOf(buildScenario({ id: 't', cls: 'percival', title: '', source: '', roles, record: record.split(', '), ask: { kind: 'lakeTarget' }, expect: [] } as never));
    expect([replay.gamePhase, pickingTeam(replay)]).toEqual(['team_select', false]);
    const pick = (bits: number): string => withSeededRandom('s', () => new HeuristicAgent(lake.myPlayerId, undefined, undefined, tuningOf(bits)).pickLakeTarget(lake, lake.allPlayerIds.filter((id) => id !== lake.myPlayerId)));
    // 先問挑隊、再問湖：共用的後驗要分得開。
    const leadRead = wts(lead, 7);
    for (const bits of [3, 6, 2]) {
      expect(wts(lake, 7), `湖 7 對 ${bits}`).toEqual(wts(lake, bits));
      expect(pick(7), `湖誰 7 對 ${bits}`).toBe(pick(bits));
    }
    expect(leadRead).not.toEqual(wts(lead, 2));
  });

  it('挑隊時各自有作用：位元 4（第 2 局之後）、位元 1（第 3 局之後）', () => {
    for (const [roles, record] of PERCIVAL_LAKES.slice(0, 4)) { const lead = live(roles, record, true); expect(wts(lead, 7), roles).not.toEqual(wts(lead, 3)); }
    for (const [roles, record] of PERCIVAL_LAKES.slice(4)) { const lead = live(roles, record, true); expect(wts(lead, 7), roles).not.toEqual(wts(lead, 6)); }
  });
});
