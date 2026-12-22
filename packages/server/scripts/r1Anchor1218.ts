/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 百科回報 #RNJ9B5DRC（2026-12-18）：「AI練習局依然存在第一車藍車，所有AI依然不會根據場上狀況選擇合理拆車，導致第一車壞人只要選擇藏就能永生，
 * 0家即使為好人也會繼續被鐵咬，以及可以直接推測拆車者必為能力者」。第 85 回合（#209，11/26 同一則回報）的開關沒有進練習房。
 *
 * 十個座位都用練習房的機器人（一般真人桌讀法＋`PRACTICE_ROOM_READING`，同 `GameServer.applyOpponentProfile`；`--flag` 再疊開關），自我對打，量：
 *   - B 格（第 1 局成功、之後一局包含整個第 1 局的隊而且失敗）的藍方非強制提議，各角色「整個第 1 局的隊都在」的比例；
 *   - 同一格、這種隊被提出來時，藍方隊外的人各角色反對的比例（「拆車的必為能力者」）；
 *   - 第 1 局成功而第 1 局的隊上有紅的局：第 3–5 局出任務的隊還帶著他的比例、紅方勝率；
 *   - 整體紅方勝率、三藍（同一個種子、同一個座位與角色，開關前後成對比較）；B 格裡 `r1Split85` 拆了幾次、為什麼沒拆（`round85Stats`）。
 *
 *   cd packages/server && npx tsx scripts/r1Anchor1218.ts [--games 200] [--seed S] [--flag k=v ...] [--base-flag k=v ...] [--profile avgHuman] [--b-only]
 *   2026-12-18 之後練習房已含 r1Split85，量「改之前」要 `--base-flag r1Split85=0`。
 *   --b-only：開關只動 B 格藍方隊長的提議時用（例：`r1Split85Scope`）——對照那一局沒有這種提議，兩邊一定一樣，不重打（省一半時間）。
 */
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';
import { seededRandom, withSeededRandom } from '../src/ai/benchmark/agreement';
import { overridesForTable, parseOpponentType } from '../src/ai/humanProfile';
import { round85Stats } from '../src/ai/Round85';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (n: string): string | undefined => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const GAMES = Number(arg('--games') ?? 200);
const SEED = arg('--seed') ?? '20261218';
const PROFILE = parseOpponentType(arg('--profile') ?? 'avg') ?? 'avgHuman';
const B_ONLY = argv.includes('--b-only');
const flags: Partial<AgentTuning> = {};
const baseFlags: Partial<AgentTuning> = {};
argv.forEach((a, i) => {
  if (a === '--flag') Object.assign(flags, parseTuningFlag(argv[i + 1]));
  if (a === '--base-flag') Object.assign(baseFlags, parseTuningFlag(argv[i + 1]));
});

const subset = (a: readonly string[], b: readonly string[]): boolean => a.every((x) => b.includes(x));

interface Tally { n: number; hit: number }
const bump = (m: Map<string, Tally>, k: string, hit: boolean): void => {
  const t = m.get(k) ?? { n: 0, hit: 0 };
  t.n++; if (hit) t.hit++;
  m.set(k, t);
};

/** B 格：第 1 局成功（沒有失敗牌）、之前某一局（第 2 局起）包含整個第 1 局的隊而且失敗 → 第 1 局的隊。 */
function anchorCore(obs: PlayerObservation): string[] | null {
  const round = obs.currentRound ?? 1;
  if (round < 3) return null;
  const q1 = obs.questHistory.find((q) => q.round === 1);
  if (!q1 || obs.questResults[0] !== 'success' || (q1.failCount ?? 0) > 0) return null;
  const tainted = obs.questHistory.some((q) => q.round >= 2 && q.round < round && (q.failCount ?? 0) > 0 && subset(q1.team, q.team));
  return tainted ? [...q1.team] : null;
}

class Probe implements AvalonAgent {
  readonly agentType = 'heuristic' as const;
  private inner: HeuristicAgent;
  gameSeed = '';
  constructor(readonly agentId: string, tuning: Partial<AgentTuning>, private stats: Stats) {
    this.inner = new HeuristicAgent(agentId, undefined, undefined, tuning);
  }
  get name(): string { return this.agentId; }
  private seedFor(obs: PlayerObservation, extra = ''): string {
    return [this.gameSeed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`,
      `V${obs.voteHistory.length}`, `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`, obs.proposedTeam.join(','), extra].join('|');
  }
  onGameStart(obs: PlayerObservation): void { this.inner.onGameStart(obs); }
  act(obs: PlayerObservation): AgentAction {
    const action = withSeededRandom(this.seedFor(obs), () => this.inner.act(obs));
    const core = anchorCore(obs);
    const forced = (obs.failCount ?? 0) >= 4;
    const q1 = obs.questHistory.find((q) => q.round === 1);
    if ((obs.currentRound ?? 1) === 2 && q1 && (q1.failCount ?? 0) === 0 && !forced && action.type === 'team_select') {
      bump(this.stats.leadR2, obs.myTeam === 'good' ? obs.myRole : 'red', subset(q1.team, action.teamIds));
    }
    if (core && !forced && obs.myTeam === 'good') {
      if (action.type === 'team_select') bump(this.stats.lead, obs.myRole, subset(core, action.teamIds));
      if (action.type === 'team_vote' && subset(core, obs.proposedTeam) && !obs.proposedTeam.includes(obs.myPlayerId)) {
        bump(this.stats.offReject, obs.myRole, action.vote === false);
      }
    }
    this.stats.last = obs;
    return action;
  }
  pickLakeTarget(obs: PlayerObservation, validTargets?: readonly string[]): string {
    return withSeededRandom(this.seedFor(obs, 'lake'), () => this.inner.pickLakeTarget(obs, validTargets));
  }
  declareLake(obs: PlayerObservation, targetId: string, trueFaction: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    return withSeededRandom(this.seedFor(obs, `claim-${targetId}`), () => this.inner.declareLake(obs, targetId, trueFaction));
  }
  onGameEnd(obs: PlayerObservation, won: boolean): void { this.inner.onGameEnd(obs, won); }
}

interface Stats {
  lead: Map<string, Tally>;
  /** 第 1 局成功之後第 2 局的非強制提議：整個第 1 局的隊都在（藍方分角色、紅方合併）。 */
  leadR2: Map<string, Tally>;
  offReject: Map<string, Tally>;
  /** 第 1 局成功、第 1 局隊上有紅：第 3–5 局出任務的隊還帶著那個紅。 */
  hiddenRedKept: Tally;
  hiddenRedGames: Tally;
  bGames: Tally;
  red: number;
  threeBlue: number;
  /** `round85Stats`：B 格輪到 `r1Split85` 的次數、拆開、數學上還是原本那一隊乾淨很多、沒有過得了關的隊。 */
  r85: { spots: number; split: number; keptMath: number; noAlt: number };
  last?: PlayerObservation;
}
const newStats = (): Stats => ({ lead: new Map(), leadR2: new Map(), offReject: new Map(), hiddenRedKept: { n: 0, hit: 0 }, hiddenRedGames: { n: 0, hit: 0 }, bGames: { n: 0, hit: 0 }, red: 0, threeBlue: 0, r85: { spots: 0, split: 0, keptMath: 0, noAlt: 0 } });
const R85 = ['spots', 'split', 'keptMath', 'noAlt'] as const;
function merge(into: Stats, g: Stats): void {
  for (const k of ['lead', 'leadR2', 'offReject'] as const) for (const [key, t] of g[k]) { const x = into[k].get(key) ?? { n: 0, hit: 0 }; x.n += t.n; x.hit += t.hit; into[k].set(key, x); }
  for (const k of ['hiddenRedKept', 'hiddenRedGames', 'bGames'] as const) { into[k].n += g[k].n; into[k].hit += g[k].hit; }
  into.red += g.red;
  into.threeBlue += g.threeBlue;
  for (const k of R85) into.r85[k] += g.r85[k];
}

async function main(): Promise<void> {
  const base = { ...overridesForTable(PROFILE, { practice: true }), ...baseFlags };
  const variant = { ...base, ...flags };
  const engine = new SelfPlayEngine();
  const S = { baseline: newStats(), variant: newStats() };
  const diffs: number[] = [];
  const diffs3: number[] = [];
  let replayed = 0;
  let missed = 0;
  const originalLog = console.log;
  const originalRandom = Math.random;
  console.log = (): void => undefined;
  const started = Date.now();
  try {
    for (let i = 0; i < GAMES; i++) {
      const game = { baseline: newStats(), variant: newStats() };
      for (const label of ['baseline', 'variant'] as const) {
        // --b-only：對照那一局沒有 B 格的藍方提議 → 兩邊一樣，直接用對照的結果。
        if (label === 'variant' && B_ONLY && game.baseline.lead.size === 0) { if (game.baseline.r85.spots > 0) missed++; game.variant = game.baseline; continue; }
        if (label === 'variant') replayed++;
        const st = game[label];
        const r85 = { ...round85Stats };
        const agents = Array.from({ length: 10 }, (_, k) => new Probe(`P${k + 1}`, label === 'baseline' ? base : variant, st));
        const gameSeed = `${SEED}|${i}`;
        for (const a of agents) a.gameSeed = gameSeed;
        const roles = new Map<string, string>();
        const origStart = agents.map((a) => a.onGameStart.bind(a));
        agents.forEach((a, k) => { a.onGameStart = (obs): void => { roles.set(a.agentId, obs.myTeam); origStart[k](obs); }; });
        Math.random = seededRandom(`${gameSeed}|setup`);
        let res;
        try { res = await engine.runGame(agents, false, undefined, { sliceMs: 0 }); } finally { Math.random = originalRandom; }
        st.red = res.winner === 'evil' ? 1 : 0;
        st.threeBlue = res.threeBlue ? 1 : 0;
        for (const k of R85) st.r85[k] = round85Stats[k] - r85[k];
        const qh = st.last?.questHistory ?? [];
        const q1 = qh.find((q) => q.round === 1);
        if (q1 && (q1.failCount ?? 0) === 0) {
          const hidden = q1.team.filter((id) => roles.get(id) === 'evil');
          if (hidden.length > 0) {
            st.hiddenRedGames.n++; if (st.red) st.hiddenRedGames.hit++;
            for (const q of qh.filter((x) => x.round >= 3)) { st.hiddenRedKept.n++; if (hidden.some((h) => q.team.includes(h))) st.hiddenRedKept.hit++; }
          }
          const b = qh.some((q) => q.round >= 2 && (q.failCount ?? 0) > 0 && subset(q1.team, q.team));
          st.bGames.n++; if (b) st.bGames.hit++;
        }
      }
      merge(S.baseline, game.baseline);
      merge(S.variant, game.variant);
      diffs.push(game.variant.red - game.baseline.red);
      diffs3.push(game.variant.threeBlue - game.baseline.threeBlue);
      if ((i + 1) % 5 === 0) process.stderr.write(`${i + 1}/${GAMES} ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
    }
  } finally { console.log = originalLog; }

  const pct = (t: Tally): string => (t.n ? `${((t.hit / t.n) * 100).toFixed(1)}% (${t.hit}/${t.n})` : '—');
  const n = diffs.length;
  const paired = (xs: readonly number[]): string => {
    const mean = xs.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(xs.reduce((a, d) => a + (d - mean) ** 2, 0) / Math.max(1, n - 1));
    return `${(mean * 100).toFixed(2)}pp ± ${((1.96 * sd) / Math.sqrt(n) * 100).toFixed(2)}`;
  };
  console.log(`profile ${PROFILE} + practice; base flags: ${JSON.stringify(baseFlags)}; variant flags: ${JSON.stringify(flags)}; games ${n}${B_ONLY ? `（變體重打 ${replayed} 局，其餘沒有 B 格的藍方提議；其中輪到 r1Split85 的 ${missed} 局，應為 0）` : ''}`);
  for (const label of ['baseline', 'variant'] as const) {
    const st = S[label];
    console.log(`\n[${label}] red win ${((st.red / n) * 100).toFixed(1)}% | three blue ${((st.threeBlue / n) * 100).toFixed(1)}%`);
    console.log(`  r1Split85：輪到 ${st.r85.spots} 次、拆開 ${st.r85.split}、原本那一隊乾淨很多 ${st.r85.keptMath}、沒有過得了關的隊 ${st.r85.noAlt}`);
    console.log(`  B 格出現（第 1 局成功的局裡）: ${pct(st.bGames)}`);
    for (const r of ['loyal', 'percival', 'merlin', 'red']) console.log(`  第 2 局（第 1 局成功）提議含整個第 1 局的隊 ${r}: ${pct(st.leadR2.get(r) ?? { n: 0, hit: 0 })}`);
    for (const r of ['loyal', 'percival', 'merlin']) console.log(`  B 格藍方提議仍含整個第 1 局的隊 ${r}: ${pct(st.lead.get(r) ?? { n: 0, hit: 0 })}`);
    for (const r of ['loyal', 'percival', 'merlin']) console.log(`  B 格這種隊、藍方隊外反對 ${r}: ${pct(st.offReject.get(r) ?? { n: 0, hit: 0 })}`);
    console.log(`  第 1 局藏著的紅：第 3–5 局任務隊仍帶他 ${pct(st.hiddenRedKept)}；那些局紅方勝 ${pct(st.hiddenRedGames)}`);
  }
  console.log(`\nred win diff (variant − baseline): ${paired(diffs)}`);
  console.log(`three blue diff (variant − baseline): ${paired(diffs3)}`);
}

void main().then(() => process.exit(0));
