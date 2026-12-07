/**
 * 刺殺時紅方全部開牌（站長 2026-12-05：「模擬的刺殺應該給所有紅方的位置和角色 不是只給夜間資訊」）：
 * 自我對打的 harness 在刺殺階段給刺客全部紅方的座位和角色（`allEvilIds`＋`allEvilRoles`，奧伯倫也給），
 * 夜裡的資訊（`knownEvils`）照舊只有看得到的隊友；刺客的「梅林看得到的紅」用確定的角色（莫德雷德除外），不再猜兩位隊友中的哪一位。
 */
import { describe, expect, it, vi } from 'vitest';
import type { Role } from '@avalon/shared';
import { SelfPlayEngine } from './SelfPlayEngine';
import { HeuristicAgent } from './HeuristicAgent';
import { LEGACY_AGENT_TUNING } from './AgentTuning';
import { seededRandom, withSeededRandom } from './benchmark/agreement';
import { merlinSightFromAssassin } from './assassin/VisibleRedProposals';
import type { AgentAction, AvalonAgent, PlayerObservation } from './types';

const RED = new Set<string>(['assassin', 'morgana', 'mordred', 'oberon', 'minion']);

/** 舊的（快的）引擎，任務一律出成功：一定走到刺殺。 */
class BlueWinsAgent implements AvalonAgent {
  readonly agentType = 'heuristic' as const;
  private readonly inner: HeuristicAgent;
  constructor(readonly agentId: string, private readonly seen: { roles: Map<string, Role>; assassination: PlayerObservation[] }) {
    this.inner = new HeuristicAgent(agentId, undefined, undefined, { ...LEGACY_AGENT_TUNING });
  }
  onGameStart(obs: PlayerObservation): void { this.seen.roles.set(obs.myPlayerId, obs.myRole as Role); this.inner.onGameStart(obs); }
  act(obs: PlayerObservation): AgentAction {
    if (obs.gamePhase === 'quest_vote') return { type: 'quest_vote', vote: 'success' };
    if (obs.gamePhase === 'assassination') this.seen.assassination.push(obs);
    return withSeededRandom(`${this.agentId}|${obs.gamePhase}|${obs.voteHistory.length}`, () => this.inner.act(obs));
  }
  onGameEnd(obs: PlayerObservation, won: boolean): void { this.inner.onGameEnd(obs, won); }
}

describe('刺殺時紅方全部開牌（自我對打 harness）', () => {
  it('the assassinator gets every red seat and role, Oberon included; the night info stays as it was', async () => {
    const seen = { roles: new Map<string, Role>(), assassination: [] as PlayerObservation[] };
    const agents = Array.from({ length: 10 }, (_, k) => new BlueWinsAgent(`P${k + 1}`, seen));
    const random = Math.random;
    const quiet = vi.spyOn(console, 'log').mockImplementation(() => undefined); // GameEngine prints every event
    Math.random = seededRandom('assassin-full-red|setup');
    try {
      await new SelfPlayEngine().runGame(agents, false);
    } finally {
      Math.random = random;
      quiet.mockRestore();
    }
    expect(seen.assassination.length).toBeGreaterThan(0);
    const obs = seen.assassination[0];
    const reds = [...seen.roles].filter(([, r]) => RED.has(r));
    expect(Object.keys(obs.allEvilRoles ?? {}).sort()).toEqual(reds.map(([id]) => id).sort());
    for (const [id, role] of reds) expect(obs.allEvilRoles?.[id]).toBe(role);
    expect([...(obs.allEvilIds ?? [])].sort()).toEqual(reds.map(([id]) => id).sort());
    const oberon = reds.find(([, r]) => r === 'oberon')?.[0];
    // 夜裡看不到奧伯倫；開牌之後看得到。
    if (oberon) {
      expect(obs.knownEvils).not.toContain(oberon);
      expect(obs.allEvilRoles?.[oberon]).toBe('oberon');
    }
    // 梅林看得到的紅：確定的（刺客、莫甘娜、奧伯倫），莫德雷德不在裡面，沒有「兩位隊友中的一位」的猜測。
    const sight = merlinSightFromAssassin(obs);
    expect(sight.ambiguous).toEqual([]);
    expect([...sight.certain].sort()).toEqual(reds.filter(([, r]) => r !== 'mordred').map(([id]) => id).sort());
    // 拿掉角色（只有座位）就退回猜測：兩位相認隊友（莫甘娜、莫德雷德）分不出來。
    const blind = merlinSightFromAssassin({ ...obs, allEvilRoles: undefined });
    if (obs.myRole === 'assassin') expect([...blind.ambiguous].sort()).toEqual(obs.knownEvils.filter((id) => id !== obs.myPlayerId).sort());
  }, 60_000);
});
