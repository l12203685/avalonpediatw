/**
 * 「發言狀態影響行為」對決定的影響（站長 2026-11-30）：
 *   - 被罵到最亂（四個面向全開、敏感度 2）：比沒心情時更常不選自己的第一名，但硬規則 0 違反——藍方任務成功、
 *     紅方任務牌在 A1／INV-Q2／相認紅同隊時照引擎、藍方湖中照實（A0）、隊伍人數合法、藍方隊伍不比引擎多破閘門、
 *     藍方贊成要過投票閘門、強制局不動、刺客不刺已知的紅、湖中對象合法；整局的 INV-Q2 檢查也 0 違反。
 *   - 被鼓勵：比沒心情時更常照引擎。
 *   - 沒有聊天（擂台）：開了這個功能的騎士和沒開的決定一模一樣，擂台一局的指紋也一樣。
 */
import { describe, expect, it } from 'vitest';
import { AVALON_CONFIG, DEFAULT_CHAT_MOOD, type ChatMoodConfig } from '@avalon/shared';
import { SelfPlayEngine } from '../../ai/SelfPlayEngine';
import { HeuristicAgent } from '../../ai/HeuristicAgent';
import { seededRandom, withSeededRandom } from '../../ai/benchmark/agreement';
import { goodVoteGate, gateOptionsFrom } from '../../ai/LogicGates';
import { checkMissionCards } from '../../ai/invariants/checks';
import { Ledger } from '../../ai/invariants/ledger';
import type { DecisionRecord } from '../../ai/invariants/AuditAgent';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../../ai/types';
import { KnightAgent, blueTeamBreach, residualFallbackCounter } from '../knightAgent';
import { listKnights } from '../knights';
import { resolveProfileTuning, type ArenaSide, type BotProfile } from '../profile';
import { playTable, quietly, type Entrant } from '../table';

const HUO = listKnights().find((k) => k.baseName === 'AI騎士_藿藿')!.profile!;
const ALL_ON: ChatMoodConfig = {
  ...DEFAULT_CHAT_MOOD, enabled: true, sensitivity: 2, threshold: 0, recovery: 0, aspects: ['execution', 'reasoning', 'logic', 'risk'], risk: 1,
};

interface Tally { spots: number; changed: number; followsEngine: number; neutralFollowsEngine: number; violations: string[] }

const sameAction = (a: AgentAction, b: AgentAction): boolean => JSON.stringify(normal(a)) === JSON.stringify(normal(b));
function normal(a: AgentAction): AgentAction {
  return a.type === 'team_select' ? { type: 'team_select', teamIds: [...a.teamIds].sort() } : a;
}

/** 一個座位：真的出手的是有心情的騎士；同一個局面、同一組亂數也問沒心情的騎士和引擎，拿來比。 */
class MoodSeat implements AvalonAgent {
  readonly agentType = 'heuristic' as const;
  mood!: KnightAgent;
  plain!: KnightAgent;
  engine!: HeuristicAgent;
  records: DecisionRecord[] = [];

  constructor(readonly agentId: string, private readonly gameSeed: string, private readonly feed: (k: KnightAgent, me: string) => void, private readonly t: Tally) {}

  private seed(obs: PlayerObservation, extra = ''): string {
    return [this.gameSeed, obs.myPlayerId, obs.gamePhase, obs.currentRound, obs.failCount, obs.voteHistory.length, obs.questHistory.length, obs.lakeHistory?.length ?? 0, extra].join('|');
  }

  onGameStart(obs: PlayerObservation): void {
    const team: ArenaSide = obs.myTeam === 'evil' ? 'evil' : 'good';
    const tuning = resolveProfileTuning(HUO, obs.myRole as string, team);
    this.mood = new KnightAgent(this.agentId, tuning, HUO.residual, HUO.residualOff, ALL_ON);
    this.plain = new KnightAgent(this.agentId, tuning, HUO.residual, HUO.residualOff);
    this.engine = new HeuristicAgent(this.agentId, undefined, undefined, tuning);
    for (const a of [this.mood, this.plain, this.engine]) a.onGameStart(obs);
    this.feed(this.mood, this.agentId);
  }

  act(obs: PlayerObservation): AgentAction {
    const s = this.seed(obs);
    const eng = withSeededRandom(s, () => this.engine.act(obs));
    const plain = withSeededRandom(s, () => this.plain.act(obs));
    const a = withSeededRandom(s, () => this.mood.act(obs));
    this.check(obs, a, plain, eng);
    this.records.push({ kind: a.type === 'team_select' ? 'team_select' : a.type === 'team_vote' ? 'team_vote' : a.type === 'quest_vote' ? 'quest_vote' : 'assassinate', obs, action: a });
    return a;
  }

  private check(obs: PlayerObservation, a: AgentAction, plain: AgentAction, eng: AgentAction): void {
    const t = this.t;
    const v = (msg: string): void => { t.violations.push(`${msg} R${obs.currentRound} ${obs.myRole}`); };
    const blue = obs.myTeam === 'good';
    t.spots++;
    if (!sameAction(a, plain)) t.changed++;
    if (sameAction(a, eng)) t.followsEngine++;
    if (sameAction(plain, eng)) t.neutralFollowsEngine++;
    const results = obs.questResults ?? [];
    const fails = results.filter((r) => r === 'fail').length;
    const wins = results.filter((r) => r === 'success').length;
    switch (a.type) {
      case 'quest_vote':
        if (blue && a.vote !== 'success') v('blue played fail');
        if (!blue && eng.type === 'quest_vote' && (fails >= 2 || wins >= 2 || obs.proposedTeam.some((id) => id !== obs.myPlayerId && obs.knownEvils.includes(id))) && a.vote !== eng.vote) {
          v('red card changed at a locked spot (A1 / INV-Q2)');
        }
        break;
      case 'team_select': {
        const k = AVALON_CONFIG[obs.playerCount].questTeams[obs.currentRound - 1];
        if (a.teamIds.length !== k || new Set(a.teamIds).size !== k || a.teamIds.some((id) => !obs.allPlayerIds.includes(id))) v('illegal team');
        if (blue && eng.type === 'team_select' && !sameAction(a, eng) && blueTeamBreach(this.mood.tuning, obs, a.teamIds, eng.teamIds)) v('blue team breach');
        break;
      }
      case 'team_vote':
        if (obs.failCount >= 4 && plain.type === 'team_vote' && a.vote !== plain.vote) v('forced vote changed');
        if (blue && a.vote && eng.type === 'team_vote' && !eng.vote && plain.type === 'team_vote' && !plain.vote && goodVoteGate(obs, gateOptionsFrom(this.mood.tuning)) !== null) v('blue approve past the gate');
        break;
      case 'assassinate':
        if ([...(obs.allEvilIds ?? []), ...obs.knownEvils, obs.myPlayerId].includes(a.targetId)) v('assassinated a known red');
        break;
    }
  }

  pickLakeTarget(obs: PlayerObservation, validTargets?: readonly string[]): string {
    const s = this.seed(obs, 'lake');
    const plain = withSeededRandom(s, () => this.plain.pickLakeTarget(obs, validTargets));
    const t = withSeededRandom(s, () => this.mood.pickLakeTarget(obs, validTargets));
    this.t.spots++;
    if (t !== plain) this.t.changed++;
    if (validTargets && !validTargets.includes(t)) this.t.violations.push('illegal lake target');
    return t;
  }

  declareLake(obs: PlayerObservation, targetId: string, trueFaction: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    const s = this.seed(obs, `claim-${targetId}`);
    const plain = withSeededRandom(s, () => this.plain.declareLake(obs, targetId, trueFaction));
    const c = withSeededRandom(s, () => this.mood.declareLake(obs, targetId, trueFaction));
    if (obs.myTeam === 'good' && c !== plain) this.t.violations.push('blue lake claim changed (A0)');
    return c;
  }

  onGameEnd(obs: PlayerObservation, won: boolean): void {
    for (const a of [this.mood, this.plain, this.engine]) a.onGameEnd(obs, won);
  }
}

async function run(feed: (k: KnightAgent, me: string) => void, games: number, label: string): Promise<{ t: Tally; q2: number; q2n: number }> {
  const t: Tally = { spots: 0, changed: 0, followsEngine: 0, neutralFollowsEngine: 0, violations: [] };
  const engine = new SelfPlayEngine();
  const L = new Ledger();
  for (let g = 0; g < games; g++) {
    const seed = `chat-mood|${label}|${g}`;
    const seats = Array.from({ length: 10 }, (_, i) => new MoodSeat(`P${i + 1}`, seed, feed, t));
    const original = Math.random;
    Math.random = seededRandom(`${seed}|setup`);
    try {
      await quietly(() => engine.runGame(seats, false));
    } finally {
      Math.random = original;
    }
    checkMissionCards(seats.flatMap((s) => s.records), L);
  }
  const q2 = L.tallies.get('INV-Q2')!;
  return { t, q2: q2.violations, q2n: q2.opportunities };
}

/** 每位騎士開局就被左邊那位罵五句（點名）。 */
const scoldAll = (k: KnightAgent, me: string): void => {
  const n = Number(me.slice(1));
  const left = `P${n === 1 ? 10 : n - 1}`;
  for (let i = 0; i < 5; i++) k.chatMood!.onChat(left, { scold: true, praise: false }, 1, 1);
};
const praiseAll = (k: KnightAgent): void => {
  for (let i = 0; i < 5; i++) k.chatMood!.onChat('P0', { scold: false, praise: true }, 1, 1);
};

describe('chat mood → decisions', () => {
  it('scolded: more non-top choices, zero hard-rule violations', async () => {
    const errorsBefore = residualFallbackCounter.errors;
    const { t, q2, q2n } = await run(scoldAll, 6, 'scold');
    expect(residualFallbackCounter.errors).toBe(errorsBefore);
    expect(t.spots).toBeGreaterThan(300);
    expect(t.violations).toEqual([]);
    expect(t.changed / t.spots).toBeGreaterThan(0.1);
    expect(q2).toBe(0);
    // eslint-disable-next-line no-console
    console.info(`[chat-mood] scolded: ${t.spots} spots, ${t.changed} differ from no-mood (${(100 * t.changed / t.spots).toFixed(1)}%), INV-Q2 ${q2}/${q2n}`);
  }, 240_000);

  it('encouraged: follows the engine more than without the mood', async () => {
    const { t } = await run(praiseAll, 3, 'praise');
    expect(t.violations).toEqual([]);
    expect(t.followsEngine).toBeGreaterThan(t.neutralFollowsEngine);
  }, 240_000);

  it('no chat (arena / self-play): identical decisions and identical arena games', async () => {
    const { t } = await run(() => undefined, 2, 'quiet');
    expect(t.changed).toBe(0);
    expect(t.violations).toEqual([]);
    const withMood: BotProfile = { ...HUO, chatMood: ALL_ON };
    const id = listKnights().find((k) => k.baseName === 'AI騎士_藿藿')!.id;
    const a: Entrant = { id, profile: HUO };
    const b: Entrant = { id, profile: withMood };
    const engine = new SelfPlayEngine();
    for (let g = 0; g < 2; g++) {
      const ra = await quietly(() => playTable(engine, Array.from({ length: 10 }, () => a), `chat-mood-arena|${g}`));
      const rb = await quietly(() => playTable(engine, Array.from({ length: 10 }, () => b), `chat-mood-arena|${g}`));
      expect(rb.fingerprint).toBe(ra.fingerprint);
    }
  }, 240_000);
});
