/**
 * 一把尺（`ironRuler`、`ironReadBelief`、`merlinLoyalBase` 位元 64，#678）和梅林挑乾淨的隊（`merlinSwapNarrow` 2、`keepProvenTeam` 位元 2）：隨機的強制局、已被讀成紅、一般局面，
 * HeuristicAgent、KnightAgent 的派隊和票，開著不比關著多違反任何一條不變量。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../../ai/AgentTuning';
import { HeuristicAgent } from '../../ai/HeuristicAgent';
import { exposedRed } from '../../ai/ObserverRules';
import { setGatedThumb83InvariantTuning } from '../../ai/Round83';
import { seededRandom, withSeededRandom } from '../../ai/benchmark/agreement';
import { overridesForTable } from '../../ai/humanProfile';
import { checkDecision } from '../../ai/invariants/checks';
import { Ledger } from '../../ai/invariants/ledger';
import type { AgentAction, PlayerObservation } from '../../ai/types';
import { KnightAgent } from '../knightAgent';
import { getKnight } from '../knights';
import { randomState } from './randomStates';

vi.setConfig({ testTimeout: 180_000 });

/** 每一種局面的個數（ONE_RULER_STATES 可以加大）。 */
const N = Number(process.env.ONE_RULER_STATES ?? 24);
const TABLES: Record<string, AgentTuning> = {
  bot: DEFAULT_AGENT_TUNING,
  human: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman') },
  practice: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) },
};
const SIZE = [3, 4, 4, 5, 5];

const broken = (o: PlayerObservation, action: AgentAction, tuning: AgentTuning): string[] => {
  setGatedThumb83InvariantTuning(tuning);
  try {
    const L = new Ledger();
    checkDecision({ kind: o.gamePhase === 'team_vote' ? 'team_vote' : 'team_select', obs: o, action }, L);
    return [...L.tallies].filter(([, x]) => x.violations > 0).map(([id]) => id as string);
  } finally {
    setGatedThumb83InvariantTuning(null);
  }
};

function states(kind: string, n: number, merlin = false): PlayerObservation[] {
  const r = seededRandom(`or-${kind}`);
  const out: PlayerObservation[] = [];
  for (let i = 0; i < 2_000_000 && out.length < n; i++) {
    const o = randomState(r, (fails, wins) => fails <= 2 && wins <= 2, 1);
    if (!o || ((o.failCount ?? 0) >= 4 ? 'forced' : exposedRed(o) ? 'exposed' : 'normal') !== kind) continue;
    // 梅林的兩條只在藍方兩勝、輪到他派隊時會動。
    if (merlin && (o.myRole !== 'merlin' || o.gamePhase !== 'team_select' || o.questResults.filter((x) => x === 'success').length !== 2 || o.questResults.length > 3)) continue;
    if (kind === 'normal' && !merlin && out.length % 2 === 1) {
      const ids = [...o.allPlayerIds].sort(() => r() - 0.5);
      out.push({ ...o, gamePhase: 'team_vote', currentLeader: ids[0], proposedTeam: ids.slice(0, SIZE[(o.currentRound ?? 1) - 1]) } as PlayerObservation);
    } else out.push(o);
  }
  expect(out.length).toBe(n);
  return out;
}

const RULER = (on: AgentTuning): Partial<AgentTuning> => ({ ironRuler: 0, ironReadBelief: 0, merlinLoyalBase: on.merlinLoyalBase & ~64 });
const CLEAN = (): Partial<AgentTuning> => ({ merlinSwapNarrow: 1, keepProvenTeam: 1 });

describe('隨機局面：開著不多違反任何一條不變量', () => {
  it.each([['一把尺', 'forced', N, RULER], ['一把尺', 'exposed', Math.ceil(N / 4), RULER], ['一把尺', 'normal', N * 2, RULER], ['梅林', 'forced', N, CLEAN], ['梅林', 'normal', N * 2, CLEAN]] as const)('%s：%s', (what, kind, n, offOf) => {
    const tables = Object.entries(TABLES);
    const bad: string[] = [];
    let changed = 0;
    states(kind, n, what === '梅林').forEach((o, i) => {
      const [name, on] = tables[i % tables.length];
      const off = { ...on, ...offOf(on) };
      const make = {
        engine: (x: AgentTuning) => new HeuristicAgent(o.myPlayerId, undefined, undefined, x),
        knight: (x: AgentTuning) => new KnightAgent(o.myPlayerId, x, getKnight('knight-ed-01')!.profile!.residual!),
      };
      for (const [who, agent] of Object.entries(make)) {
        const run = (x: AgentTuning): AgentAction => withSeededRandom(`or${i}`, () => agent(x).act(structuredClone(o)));
        const a = run(on);
        const b = run(off);
        if (JSON.stringify(a) !== JSON.stringify(b)) changed++;
        const before = broken(o, b, off);
        const more = broken(o, a, on).filter((id) => !before.includes(id));
        if (more.length > 0) bad.push(`${name} ${who} ${more} ${JSON.stringify(a)} <- ${JSON.stringify(b)} ${JSON.stringify(o)}`);
      }
    });
    if (process.env.ONE_RULER_STATES) process.stderr.write(`${what} ${kind} states ${n} changed ${changed} new ${bad.length}\n`);
    expect(bad).toEqual([]);
    if (what === '一把尺' && kind === 'normal') expect(changed).toBeGreaterThan(0);
  });
});
