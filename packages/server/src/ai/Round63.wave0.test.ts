/**
 * Wave 0（#433）候選隔離測試：`innerBlackEvGate63`（Round63.ts 的期望值閘門）在所有現行設定底下都是關的，
 * 唯一的呼叫點（`BlueRound33.bayesVoteCriteria` 在隊上那一段）每一次都拿到 null，走原本的門檻那一行。
 * 這份測試不改任何行為；它是「把呼叫點換成原本那一行」之前要先成立的三個前提：
 *   1. 設定面：正式預設、舊表、四種真人桌、擂台名冊上每一位 AI騎士、聯賽每一個剝削者（每個角色、兩邊）都沒有打開它；
 *   2. 引用面：整個專案只有 AgentTuning、Round63、BlueRound33（和它們的測試）提到這兩個開關，沒有設定檔、研究腳本、RSI 狀態檔引用；
 *   3. 執行面：固定種子的整局對打裡，每一位機器人每一次投票時手上的設定都沒有打開它，拿同一份局面直接問閘門也都回 null
 *      （其中要有落在呼叫點那一段的票：忠臣／派西、第 3 局起、非強制、不是隊長、自己在隊上）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, getDefaultAgentTuning, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { evGate63 } from './Round63';
import { bayesOptionsOf } from './belief/BayesBelief';
import type { PlayerObservation } from './types';
import { SelfPlayEngine } from './SelfPlayEngine';
import { seededRandom } from './benchmark/agreement';
import { OPPONENT_TYPES, tuningForOpponent } from './humanProfile';
import { EXPLOITER_PROFILES, resolveExploiterTuning } from './league/exploiterProfiles';
import { createKnightAgent, listKnights } from '../arena/knights';

const KEYS = ['innerBlackEvGate63', 'innerBlackEvGate63Mode'] as const;
const ROLES: [string, 'good' | 'evil'][] = [
  ['merlin', 'good'], ['percival', 'good'], ['loyal', 'good'],
  ['assassin', 'evil'], ['morgana', 'evil'], ['mordred', 'evil'], ['oberon', 'evil'], ['minion', 'evil'],
];
const off = (t: Readonly<AgentTuning>): boolean => KEYS.every((k) => !((t[k] ?? 0) > 0));

describe('Wave 0 候選：innerBlackEvGate63 休眠', () => {
  it('設定面：所有現行設定都沒有打開', () => {
    const base = getDefaultAgentTuning();
    expect(off(DEFAULT_AGENT_TUNING)).toBe(true);
    expect(off(LEGACY_AGENT_TUNING)).toBe(true);
    expect(off(base)).toBe(true);
    for (const type of OPPONENT_TYPES) expect(off(tuningForOpponent(type, base)), `human:${type}`).toBe(true);
    for (const ex of EXPLOITER_PROFILES) {
      for (const [role, team] of ROLES) expect(off(resolveExploiterTuning(ex, role, team)), `exploiter:${ex.id}:${role}`).toBe(true);
    }
    const knights = listKnights();
    for (const k of knights) {
      for (const [role, team] of ROLES) {
        expect(off(createKnightAgent('P1', k.id, role, team, {}, { residual: true }).tuning), `knight:${k.id}:${role}`).toBe(true);
      }
    }
  });

  it('引用面：只有 AgentTuning、Round63、BlueRound33 和它們的測試提到', () => {
    const root = path.resolve(__dirname, '../../../..');
    const skip = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', 'docs']);
    const hits: string[] = [];
    const walk = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (skip.has(e.name)) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.(ts|tsx|js|mjs|cjs|json|jsonl|py|sh|ya?ml|env|toml)$/.test(e.name)) continue;
        if (fs.statSync(p).size > 8_000_000) continue;
        const s = fs.readFileSync(p, 'utf8');
        if (/innerBlackEvGate63|INNER_BLACK_EV_GATE_63|evGate63/.test(s)) hits.push(path.relative(root, p).split(path.sep).join('/'));
      }
    };
    walk(root);
    expect(hits.sort()).toEqual([
      'packages/server/src/ai/AgentTuning.test.ts',
      'packages/server/src/ai/AgentTuning.ts',
      'packages/server/src/ai/BlueRound33.ts',
      'packages/server/src/ai/Round63.test.ts',
      'packages/server/src/ai/Round63.ts',
      'packages/server/src/ai/Round63.wave0.test.ts',
    ]);
  });

  it('執行面：固定種子的整局對打，每一票手上的設定都是關的、閘門都回 null', async () => {
    const engine = new SelfPlayEngine();
    const base = getDefaultAgentTuning();
    const knights = listKnights();
    const seen = { votes: 0, atSite: 0, open: 0, nonNull: 0 };
    const check = (t: Readonly<AgentTuning>, obs: PlayerObservation): void => {
      if (obs.gamePhase !== 'team_vote') return;
      seen.votes++;
      if (!off(t)) seen.open++;
      const team = obs.proposedTeam ?? [];
      if (evGate63(t, obs, team, bayesOptionsOf(t)) !== null) seen.nonNull++;
      if ((obs.myRole === 'loyal' || obs.myRole === 'percival') && (obs.currentRound ?? 1) >= 3 && (obs.failCount ?? 0) < 4
        && obs.currentLeader !== obs.myPlayerId && team.includes(obs.myPlayerId)) seen.atSite++;
    };
    const original = Math.random;
    const log = console.log;
    console.log = () => {};
    try {
      for (let g = 0; g < 6; g++) {
        Math.random = seededRandom(`wave0-r63|${g}`);
        await engine.runGame(Array.from({ length: 10 }, (_, i) => new Watched(`P${i + 1}`, (id) => new HeuristicAgent(id, undefined, undefined, base), check)), false);
      }
      for (let g = 0; g < 2 && knights.length > 0; g++) {
        Math.random = seededRandom(`wave0-r63-k|${g}`);
        await engine.runGame(Array.from({ length: 10 }, (_, i) => new Watched(`P${i + 1}`,
          (id, role, team) => createKnightAgent(id, knights[(i + g) % knights.length].id, role, team, {}, { residual: true }), check)), false);
      }
    } finally {
      Math.random = original;
      console.log = log;
    }
    expect(seen.votes).toBeGreaterThan(0);
    expect(seen.atSite).toBeGreaterThan(0);
    expect(seen.open).toBe(0);
    expect(seen.nonNull).toBe(0);
  }, 120_000);
});

/** 角色開局才知道：開局時才建真正的機器人（同 `scripts/tuningDeterminism.ts` 的做法）；每一次被問先把設定和局面交給 `check`。 */
class Watched {
  readonly agentType = 'heuristic' as const;
  private inner: HeuristicAgent | null = null;
  constructor(
    readonly agentId: string,
    private readonly make: (id: string, role: string, team: 'good' | 'evil') => HeuristicAgent,
    private readonly check: (t: Readonly<AgentTuning>, obs: PlayerObservation) => void,
  ) {}
  onGameStart(obs: PlayerObservation): void {
    this.inner = this.make(this.agentId, obs.myRole, obs.myTeam === 'evil' ? 'evil' : 'good');
    this.inner.onGameStart(obs);
  }
  act(obs: PlayerObservation): ReturnType<HeuristicAgent['act']> { this.check(this.inner!.tuning, obs); return this.inner!.act(obs); }
  pickLakeTarget(...a: Parameters<HeuristicAgent['pickLakeTarget']>): string { return this.inner!.pickLakeTarget(...a); }
  declareLake(...a: Parameters<HeuristicAgent['declareLake']>): ReturnType<HeuristicAgent['declareLake']> { return this.inner!.declareLake(...a); }
  onGameEnd(obs: PlayerObservation, won: boolean): void { this.inner?.onGameEnd(obs, won); }
}
