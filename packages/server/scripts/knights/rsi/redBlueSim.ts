/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 紅藍互相剝削（RSI 第 2 層，`docs/ai/rsi/RED_BLUE.md`）的對打腳本：一份「族群」設定裡每一組（紅方打法 × 藍方打法）
 * 都用**同一批種子**各打一次（成對比較），記每一局的結局、刺殺、和每個座位的動作分類（鎖定帳、讀鎖的刺客用）。
 *
 *   cd packages/server && USE_FORWARD_REASONING=true npx tsx scripts/knights/rsi/redBlueSim.ts \
 *     --config CFG.json --shard 0 --of 12 --out DIR/shard_0.json [--games N]
 *
 * CFG = { seed, games, red: [{id, flags}], blue: [{id, flags}], cells?: [[紅 id, 藍 id], ...]（沒給 = 全部）, mode?: 'engine' | 'knights' }。
 *   - engine（預設）：百科AI 引擎全桌（同 sp.ts：紅方座位用紅方的開關、藍方座位用藍方的開關，其他照 DEFAULT_AGENT_TUNING；
 *     每個決定在 withSeededRandom 下，種子 = `${seed}|${局號}` → 同一局在任何一台機器都一樣）。
 *   - knights：AI騎士 全桌（練習房那一類；同 arenaEval 的抽法；flags 不用）——只給鎖定帳。
 * 第 g 局只在 g % of == shard 的那一份跑。輸出（沒有名字，只有座位與角色）：
 *   { meta, cells: { "紅|藍": [[g, 結局 0 三紅／1 三藍刺中／2 三藍活, 雜湊, 一局的 ReplayGame 精簡版]...] } }
 */
import * as fs from 'fs';
import { createHash } from 'crypto';
import type { Role } from '@avalon/shared';
import type { AgentAction, PlayerObservation } from '../../../src/ai/types';
import type { AgentTuning } from '../../../src/ai/AgentTuning';
import type { ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';

const argv = process.argv.slice(2);
const arg = (name: string, d?: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : d; };

export interface Strategy { id: string; flags: Record<string, number | string> }
export interface SimConfig {
  seed: string;
  games: number;
  red: Strategy[];
  blue: Strategy[];
  cells?: [string, string][];
  mode?: 'engine' | 'knights';
}

/** 精簡的一局：角色字串（每座一個字母）＋提議＋任務＋湖＋刺殺目標。 */
export interface CompactGame {
  r: string;
  /** [第幾局, 第幾次, 隊長座位, 隊（座位）, 贊成的座位（強制局 = null）, 出任務了沒] */
  p: [number, number, number, number[], number[] | null, 0 | 1][];
  /** [第幾局, 隊, 失敗張數] */
  q: [number, number[], number][];
  /** [第幾局, 持湖者, 目標, 宣告 g／e／''] */
  l: [number, number, number, string][];
  a: number;
}

const ROLE_CODE: Record<string, string> = { merlin: 'M', percival: 'P', loyal: 'L', assassin: 'A', morgana: 'G', mordred: 'D', oberon: 'O', minion: 'N' };
const CODE_ROLE: Record<string, Role> = Object.fromEntries(Object.entries(ROLE_CODE).map(([k, v]) => [v, k as Role]));

export function compactOf(g: ReplayGame): CompactGame {
  return {
    r: g.seatRoles.map((x) => ROLE_CODE[x] ?? 'L').join(''),
    p: g.proposals.map((p) => [p.round, p.attempt, p.leaderSeat, p.teamSeats,
      p.forced ? null : p.votes.map((v, k) => (v ? k + 1 : 0)).filter(Boolean), p.wentOnMission ? 1 : 0]),
    q: g.quests.map((q) => [q.round, q.teamSeats, q.failCount]),
    l: g.lakes.map((l) => [l.round, l.holderSeat, l.targetSeat, l.claim === 'good' ? 'g' : l.claim === 'evil' ? 'e' : '']),
    a: g.assassinTargetSeat ?? 0,
  };
}

/** 精簡版 → ReplayGame（鎖定帳、讀鎖的刺客只用到這些欄位）。 */
export function gameOfCompact(id: string, c: CompactGame): ReplayGame {
  const n = c.r.length;
  const seatRoles = c.r.split('').map((x) => CODE_ROLE[x] ?? 'loyal');
  const proposals = c.p.map(([round, attempt, leaderSeat, teamSeats, yes, went], gi) => {
    const forced = yes === null;
    const team = new Set(teamSeats);
    const votes = Array.from({ length: n }, (_, k) => (forced ? team.has(k + 1) : yes!.includes(k + 1)));
    return {
      round, attempt, globalIndex: gi, leaderSeat, teamSeats,
      plusSeats: forced ? [] : votes.map((v, k) => (v && !team.has(k + 1) ? k + 1 : 0)).filter(Boolean),
      minusSeats: forced ? [] : teamSeats.filter((s) => !votes[s - 1]),
      votes, approveCount: forced ? teamSeats.length : votes.filter(Boolean).length, forced, wentOnMission: went === 1, votesReliable: !forced,
    };
  });
  const quests = c.q.map(([round, teamSeats, failCount]) => ({
    round, teamSeats, failCount, successCount: teamSeats.length - failCount, failed: failCount >= (round === 4 && n >= 7 ? 2 : 1),
  }));
  const lakes = c.l.map(([round, holderSeat, targetSeat, cl]) => ({ round, holderSeat, targetSeat, claim: cl === 'g' ? 'good' as const : cl === 'e' ? 'evil' as const : null }));
  const fails = quests.filter((q) => q.failed).length;
  const merlin = seatRoles.indexOf('merlin') + 1;
  return {
    id, playerCount: n, seatRoles, names: new Array<string>(n).fill(''), proposals, quests, lakes, lakeChainValid: true,
    assassinTargetSeat: c.a || undefined, winner: fails >= 3 || (c.a && c.a === merlin) ? 'evil' : 'good',
  };
}

async function main(): Promise<void> {
  const cfgPath = arg('--config');
  const out = arg('--out');
  if (!cfgPath || !out) throw new Error('--config CFG.json --out FILE');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as SimConfig;
  const shard = Number(arg('--shard', '0'));
  const of = Number(arg('--of', '1'));
  const games = Number(arg('--games', String(cfg.games)));
  const { HeuristicAgent } = await import('../../../src/ai/HeuristicAgent');
  const { SelfPlayEngine } = await import('../../../src/ai/SelfPlayEngine');
  const { DEFAULT_AGENT_TUNING, parseTuningFlag } = await import('../../../src/ai/AgentTuning');
  const { seededRandom, withSeededRandom } = await import('../../../src/ai/benchmark/agreement');
  const { replayGameFromSelfPlay } = await import('../../../src/ai/infl/strongData');
  const tuningOf = (s: Strategy): AgentTuning => {
    const t = { ...DEFAULT_AGENT_TUNING } as AgentTuning;
    for (const [k, v] of Object.entries(s.flags)) Object.assign(t, parseTuningFlag(`${k}=${v}`));
    return t;
  };
  const byId = <T extends { id: string }>(xs: T[], id: string): T => { const x = xs.find((y) => y.id === id); if (!x) throw new Error(`no strategy ${id}`); return x; };
  const cells: [string, string][] = cfg.cells ?? cfg.red.flatMap((r) => cfg.blue.map((b) => [r.id, b.id] as [string, string]));
  const mode = cfg.mode ?? 'engine';

  class Seat {
    readonly agentType = 'heuristic' as const;
    private readonly blue: InstanceType<typeof HeuristicAgent>;
    private readonly red: InstanceType<typeof HeuristicAgent>;
    private inner: InstanceType<typeof HeuristicAgent>;
    gameSeed = '';
    role: Role = 'loyal';
    final: PlayerObservation | null = null;
    killed: string | undefined;
    constructor(readonly agentId: string, blueT: AgentTuning, redT: AgentTuning) {
      this.blue = new HeuristicAgent(agentId, undefined, undefined, { ...blueT });
      this.red = new HeuristicAgent(agentId, undefined, undefined, { ...redT });
      this.inner = this.red;
    }
    private seedFor(obs: PlayerObservation, extra = ''): string {
      return [this.gameSeed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`,
        `V${obs.voteHistory.length}`, `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`, obs.proposedTeam.join(','), extra].join('|');
    }
    onGameStart(obs: PlayerObservation): void {
      this.role = obs.myRole; this.final = null; this.killed = undefined;
      this.inner = obs.myTeam === 'good' ? this.blue : this.red; this.inner.onGameStart(obs);
    }
    act(obs: PlayerObservation): AgentAction {
      const a = withSeededRandom(this.seedFor(obs), () => this.inner.act(obs));
      if (a.type === 'assassinate') this.killed = a.targetId;
      return a;
    }
    pickLakeTarget(obs: PlayerObservation, valid?: readonly string[]): string {
      return withSeededRandom(this.seedFor(obs, 'lake'), () => this.inner.pickLakeTarget(obs, valid));
    }
    declareLake(obs: PlayerObservation, target: string, truth: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
      return withSeededRandom(this.seedFor(obs, `claim-${target}`), () => this.inner.declareLake(obs, target, truth));
    }
    onGameEnd(obs: PlayerObservation, won: boolean): void { this.final = obs; this.inner.onGameEnd(obs, won); }
  }

  const engine = new SelfPlayEngine();
  const result: Record<string, [number, number, string, CompactGame | null][]> = {};
  const started = Date.now();
  const originalLog = console.log;
  const originalRandom = Math.random;
  const mine = Array.from({ length: games }, (_, g) => g).filter((g) => g % of === shard);
  console.log = (): void => undefined;
  let done = 0;
  try {
    if (mode === 'knights') {
      const { listKnights } = await import('../../../src/arena/knights');
      const { playTable } = await import('../../../src/arena/table');
      const knights = listKnights().filter((k) => k.profile?.imitation4 && k.profile?.imitation).map((k) => ({ id: k.id, profile: k.profile ?? null }));
      const rows: [number, number, string, CompactGame | null][] = [];
      for (const g of mine) {
        const gameSeed = `${cfg.seed}|${g}`;
        const pr = seededRandom(`${gameSeed}|pick`);
        const pool = [...knights];
        const seats = Array.from({ length: 10 }, () => pool.splice(Math.floor(pr() * pool.length), 1)[0]);
        let last: PlayerObservation | null = null;
        const fails = new Map<number, number>();
        let killed: string | undefined;
        const res = await playTable(engine, seats, gameSeed, undefined, (obs, action) => {
          last = obs;
          if (action.type === 'quest_vote' && action.vote === 'fail') fails.set(obs.currentRound, (fails.get(obs.currentRound) ?? 0) + 1);
          if (action.type === 'assassinate') killed = action.targetId;
        });
        const fin = last as PlayerObservation | null;
        if (!fin) continue;
        // 三紅結束時最後一個決定是任務牌，那一局的任務還不在紀錄裡：照最後出任務的隊與失敗張數補上。
        const qh = [...fin.questHistory];
        const lastRound = fin.currentRound;
        if (!qh.some((q) => q.round === lastRound)) {
          const v = [...fin.voteHistory].reverse().find((x) => x.round === lastRound && x.approved);
          if (v) qh.push({ round: lastRound, team: v.team, failCount: fails.get(lastRound) ?? 0 } as typeof qh[number]);
        }
        const roleOf = (id: string): Role => res.seats[Number(id.slice(1)) - 1].role as Role;
        const rg = replayGameFromSelfPlay(`K${g}`, { ...fin, questHistory: qh }, roleOf, killed);
        rows.push([g, res.outcome === 'threeRed' ? 0 : res.outcome === 'merlinKilled' ? 1 : 2, res.fingerprint, rg ? compactOf(rg) : null]);
        if (++done % 50 === 0) process.stderr.write(`[redblue knights ${shard}/${of}] ${done}/${mine.length} ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
      }
      result['knights|knights'] = rows;
    } else {
      for (const [rid, bid] of cells) result[`${rid}|${bid}`] = [];
      for (const g of mine) {
        for (const [rid, bid] of cells) {
          const redT = tuningOf(byId(cfg.red, rid));
          const blueT = tuningOf(byId(cfg.blue, bid));
          const agents = Array.from({ length: 10 }, (_, s) => new Seat(`P${s + 1}`, blueT, redT));
          const gameSeed = `${cfg.seed}|${g}`;
          for (const a of agents) a.gameSeed = gameSeed;
          Math.random = seededRandom(`${gameSeed}|setup`);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          let res: any;
          try { res = await engine.runGame(agents, false); } finally { Math.random = originalRandom; }
          const final = agents[0].final;
          if (!final) throw new Error('game did not end');
          const roles = new Map(agents.map((a) => [a.agentId, a.role]));
          const killer = agents.find((a) => a.killed !== undefined);
          const rg = replayGameFromSelfPlay(`S${g}`, final, (id) => roles.get(id)!, killer?.killed);
          const outcome = !res.threeBlue ? 0 : res.merlinKilled ? 1 : 2;
          const h = rg ? createHash('sha1').update(JSON.stringify(compactOf(rg))).digest('hex').slice(0, 12) : 'bad';
          result[`${rid}|${bid}`].push([g, outcome, h, rg ? compactOf(rg) : null]);
        }
        if (++done % 25 === 0) process.stderr.write(`[redblue ${shard}/${of}] ${done}/${mine.length} games × ${cells.length} cells ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
      }
    }
  } finally { console.log = originalLog; }
  const meta = { seed: cfg.seed, mode, shard, of, games: mine.length, cells: Object.keys(result), seconds: Math.round((Date.now() - started) / 1000) };
  fs.writeFileSync(out, JSON.stringify({ meta, cells: result }));
  process.stderr.write(`[redblue ${shard}/${of}] done ${mine.length} games in ${meta.seconds}s\n`);
  process.exit(0);
}

if (require.main === module) void main().catch((e) => { console.error(e); process.exit(1); });
