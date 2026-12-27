/**
 * Issue #475 regression tests — ForwardAgent routing parity across vitest, tsx,
 * and compiled CJS (`node dist/`).
 *
 * Background:
 *   Previously, `HeuristicAgent.ts` and `explain.ts` used a lazy
 *   `require('./forward/ForwardAgent')` wrapped in `try/catch`. Under vitest's
 *   ESM/Vite module runner that CommonJS `require()` threw and was silently
 *   swallowed, causing `HeuristicAgent.act()` in vitest to fall back to the
 *   legacy baseline path instead of production `ForwardAgent`.
 *
 * This suite verifies:
 *   1. `isForwardRoutingActive()` is `true` under vitest.
 *   2. `HeuristicAgent.act()` actually routes through `ForwardAgent` (telemetry
 *      increments, zero fallbacks).
 *   3. A fixed-seed 10-player self-play game produces the exact same move-by-move
 *      action sequence and SHA-256 hash in vitest as in `tsx`.
 */

import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { HeuristicAgent } from './HeuristicAgent';
import { SelfPlayEngine } from './SelfPlayEngine';
import { isForwardRoutingActive } from './explain';
import {
  getForwardTelemetry,
  resetForwardTelemetry,
} from './forward/ForwardAgent';
import type { AgentAction, AvalonAgent, PlayerObservation } from './types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ParityRunSummary {
  forwardRoutingActive: boolean;
  winner: 'good' | 'evil';
  forwardDecisions: number;
  fallbacks: number;
  actionCount: number;
  actionHash: string;
  actions: string[];
}

async function runSeededSelfPlay(seed: number): Promise<ParityRunSummary> {
  const origRandom = Math.random;
  Math.random = mulberry32(seed);
  resetForwardTelemetry();
  const actions: string[] = [];

  try {
    const agents: AvalonAgent[] = Array.from({ length: 10 }, (_, i) => {
      const inner = new HeuristicAgent(`P${i + 1}`);
      return {
        agentId: inner.agentId,
        name: inner.name,
        tuning: inner.tuning,
        onGameStart: (obs: PlayerObservation) => inner.onGameStart(obs),
        onGameEnd: (obs: PlayerObservation, won: boolean) => inner.onGameEnd(obs, won),
        act: (obs: PlayerObservation): AgentAction => {
          const action = inner.act(obs);
          actions.push(
            `R${obs.currentRound}:${obs.gamePhase}:${obs.myPlayerId}:${JSON.stringify(action)}`,
          );
          return action;
        },
        pickLakeTarget: (obs: PlayerObservation) => {
          const target = inner.pickLakeTarget(obs);
          actions.push(`R${obs.currentRound}:lake_pick:${obs.myPlayerId}:${target}`);
          return target;
        },
        declareLake: (
          obs: PlayerObservation,
          targetId: string,
          actualTeam: 'good' | 'evil',
        ) => {
          const claim = inner.declareLake(obs, targetId, actualTeam);
          actions.push(
            `R${obs.currentRound}:lake_declare:${obs.myPlayerId}:${targetId}:${claim}`,
          );
          return claim;
        },
      };
    });

    const engine = new SelfPlayEngine();
    const result = await engine.runGame(agents, false);
    const tel = getForwardTelemetry();
    const actionHash = createHash('sha256')
      .update(actions.join('\n'))
      .digest('hex');

    return {
      forwardRoutingActive: isForwardRoutingActive(),
      winner: result.winner,
      forwardDecisions: tel.totalDecisions,
      fallbacks: tel.fallbacks,
      actionCount: actions.length,
      actionHash,
      actions,
    };
  } finally {
    Math.random = origRandom;
  }
}

describe('ForwardRoutingParity (Issue #475)', () => {
  it('reports isForwardRoutingActive() === true under vitest', () => {
    expect(isForwardRoutingActive()).toBe(true);
  });

  it('routes HeuristicAgent.act() through ForwardAgent in vitest', () => {
    resetForwardTelemetry();
    const agent = new HeuristicAgent('P1');
    const obs: PlayerObservation = {
      myPlayerId: 'P1',
      myRole: 'loyal',
      myTeam: 'good',
      knownEvils: [],
      knownWizards: [],
      allPlayerIds: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'],
      playerCount: 10,
      currentRound: 1,
      currentLeader: 'P1',
      proposedTeam: [],
      questResults: [],
      questHistory: [],
      voteHistory: [],
      failCount: 0,
      gamePhase: 'team_select',
    };
    agent.onGameStart(obs);
    const action = agent.act(obs);
    expect(action.type).toBe('team_select');

    const tel = getForwardTelemetry();
    expect(tel.totalDecisions).toBeGreaterThan(0);
    expect(tel.fallbacks).toBe(0);
  });

  it('matches tsx move-by-move on a fixed-seed 10-player self-play game', async () => {
    const SEED = 475202612;
    const vitestSummary = await runSeededSelfPlay(SEED);

    expect(vitestSummary.forwardRoutingActive).toBe(true);
    expect(vitestSummary.forwardDecisions).toBeGreaterThan(0);
    expect(vitestSummary.fallbacks).toBe(0);
    expect(vitestSummary.actionCount).toBeGreaterThan(20);

    const serverRoot = path.resolve(__dirname, '../..');
    const tsxBin = path.resolve(serverRoot, 'node_modules/.bin/tsx');
    const tsxScript = `
      import { createHash } from 'crypto';
      import { HeuristicAgent } from './src/ai/HeuristicAgent';
      import { SelfPlayEngine } from './src/ai/SelfPlayEngine';
      import { isForwardRoutingActive } from './src/ai/explain';
      import { getForwardTelemetry, resetForwardTelemetry } from './src/ai/forward/ForwardAgent';

      function mulberry32(seed: number): () => number {
        let a = seed >>> 0;
        return () => {
          a = (a + 0x6d2b79f5) >>> 0;
          let t = Math.imul(a ^ (a >>> 15), 1 | a);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      }

      Math.random = mulberry32(${SEED});
      resetForwardTelemetry();
      const actions: string[] = [];
      const agents = Array.from({ length: 10 }, (_, i) => {
        const inner = new HeuristicAgent('P' + (i + 1));
        return {
          agentId: inner.agentId,
          name: inner.name,
          tuning: inner.tuning,
          onGameStart: (obs: any) => inner.onGameStart(obs),
          onGameEnd: (obs: any, won: boolean) => inner.onGameEnd(obs, won),
          act: (obs: any) => {
            const action = inner.act(obs);
            actions.push('R' + obs.currentRound + ':' + obs.gamePhase + ':' + obs.myPlayerId + ':' + JSON.stringify(action));
            return action;
          },
          pickLakeTarget: (obs: any) => {
            const target = inner.pickLakeTarget(obs);
            actions.push('R' + obs.currentRound + ':lake_pick:' + obs.myPlayerId + ':' + target);
            return target;
          },
          declareLake: (obs: any, targetId: string, actualTeam: 'good' | 'evil') => {
            const claim = inner.declareLake(obs, targetId, actualTeam);
            actions.push('R' + obs.currentRound + ':lake_declare:' + obs.myPlayerId + ':' + targetId + ':' + claim);
            return claim;
          },
        };
      });
      const engine = new SelfPlayEngine();
      engine.runGame(agents, false).then((res) => {
        const tel = getForwardTelemetry();
        const actionHash = createHash('sha256').update(actions.join('\\n')).digest('hex');
        process.stdout.write('__PARITY_JSON__' + JSON.stringify({
          forwardRoutingActive: isForwardRoutingActive(),
          winner: res.winner,
          forwardDecisions: tel.totalDecisions,
          fallbacks: tel.fallbacks,
          actionCount: actions.length,
          actionHash,
          actions,
        }) + '\\n');
        process.exit(0);
      });
    `;

    const rawOut = execFileSync(tsxBin, ['-e', tsxScript], {
      cwd: serverRoot,
      encoding: 'utf-8',
      timeout: 120_000,
    });
    const markerLine = rawOut
      .split('\n')
      .find((line) => line.startsWith('__PARITY_JSON__'));
    expect(markerLine).toBeDefined();

    const tsxSummary = JSON.parse(
      markerLine!.slice('__PARITY_JSON__'.length),
    ) as ParityRunSummary;

    expect(tsxSummary.forwardRoutingActive).toBe(true);
    expect(vitestSummary.winner).toBe(tsxSummary.winner);
    expect(vitestSummary.forwardDecisions).toBe(tsxSummary.forwardDecisions);
    expect(vitestSummary.actionCount).toBe(tsxSummary.actionCount);
    expect(vitestSummary.actionHash).toBe(tsxSummary.actionHash);
    expect(vitestSummary.actions).toEqual(tsxSummary.actions);
  }, 150_000);
});
