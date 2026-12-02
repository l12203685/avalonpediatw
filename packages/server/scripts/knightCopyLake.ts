/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * AI騎士（引擎＋殘差層，`KnightAgent`）的兩個練習局回饋（§5B〈練習被針對〉PR #263）在自我對打裡多常發生：
 *
 *   1. 照抄上一個隊長的隊：同一局第 2–4 次提議（非強制），最後派的隊和同一局上一次提議的隊完全一樣；
 *      分「引擎自己就是照抄」與「引擎不是、殘差層換成照抄」（`copyByResidual`）。
 *   2. 湖公開已確定的人：持湖者湖了公開確定層（`buildPublicCertainty`，L1*）已確定的好／紅；還湖（A2）不算。
 *      分「引擎自己就湖這個人」與「殘差層換的」。
 *
 *   cd packages/server && npx tsx scripts/knightCopyLake.ts [--games 300] [--seed kn-copy] [--no-guard]
 *
 * 每一局 10 個座位各抽一位有殘差層／模仿層的 AI騎士（照種子）。只印計數（不印玩家名稱）。
 * `--no-guard`：把 `knightAgent.ts` 的兩道護欄（`knightGuards.copy`、`knightGuards.lake`）關掉，量護欄之前的樣子。
 * `--sbr0`：AI騎士 的表壞認定規則關掉（`showBadRules=0`，#256 以前的樣子），看湖護欄單獨守不守得住。
 */
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { seededRandom } from '../src/ai/benchmark/agreement';
import { buildPublicCertainty } from '../src/ai/belief/Certainty';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import type { AgentAction, PlayerObservation } from '../src/ai/types';
import { listKnights } from '../src/arena/knights';
import { KnightAgent, knightGuards } from '../src/arena/knightAgent';
import { playTable, quietly, type Entrant } from '../src/arena/table';
import { exposedRed, returnLakeSpot } from '../src/ai/ObserverRules';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const C: Record<string, number> = {};
const inc = (k: string): void => { C[k] = (C[k] ?? 0) + 1; };
const key = (t: readonly string[]): string => [...t].sort().join(',');

if (argv.includes('--no-guard')) { knightGuards.copy = false; knightGuards.lake = false; }

/** 同一局上一次提議的隊（第 1 次提議 → null）。 */
function prevSameRound(obs: PlayerObservation): readonly string[] | null {
  if ((obs.failCount ?? 0) === 0) return null;
  const v = obs.voteHistory ?? [];
  const last = v[v.length - 1];
  return last && last.round === obs.currentRound ? last.team : null;
}

// 引擎原本的決定：KnightAgent.act 先呼叫 HeuristicAgent.prototype.act（super.act），這裡記下來。
const engineOf = new WeakMap<object, AgentAction>();
const baseAct = HeuristicAgent.prototype.act;
HeuristicAgent.prototype.act = function (this: HeuristicAgent, obs: PlayerObservation): AgentAction {
  const a = baseAct.call(this, obs);
  if (this instanceof KnightAgent) engineOf.set(this, a);
  return a;
};
const baseLake = HeuristicAgent.prototype.pickLakeTarget;
const engineLakeOf = new WeakMap<object, string>();
HeuristicAgent.prototype.pickLakeTarget = function (this: HeuristicAgent, obs: PlayerObservation, valid?: readonly string[]): string {
  const t = baseLake.call(this, obs, valid);
  if (this instanceof KnightAgent) engineLakeOf.set(this, t);
  return t;
};

const SBR0 = argv.includes('--sbr0');
const sbr0 = (k: KnightAgent): void => { if (SBR0) (k as unknown as { tuning: Record<string, unknown> }).tuning = { ...k.tuning, showBadRules: 0 }; };

const knightAct = KnightAgent.prototype.act;
KnightAgent.prototype.act = function (this: KnightAgent, obs: PlayerObservation): AgentAction {
  sbr0(this);
  const a = knightAct.call(this, obs);
  try {
    const e = engineOf.get(this);
    if (a.type === 'team_select' && e?.type === 'team_select') {
      const side = obs.myTeam;
      inc(`team.${side}`);
      if (key(a.teamIds) !== key(e.teamIds)) inc(`team.${side}.changed`);
      const prev = prevSameRound(obs);
      if (prev && (obs.failCount ?? 0) < 4) {
        inc(`spot.${side}`);
        const eCopy = key(e.teamIds) === key(prev);
        const fCopy = key(a.teamIds) === key(prev);
        if (eCopy) inc(`spot.${side}.engineCopy`);
        if (fCopy) inc(`spot.${side}.finalCopy`);
        if (fCopy && !eCopy) inc(`spot.${side}.copyByResidual`);
        if (!fCopy && eCopy) inc(`spot.${side}.copyUndoneByResidual`);
      }
    }
  } catch (err) { inc('checkError'); if ((C.checkError ?? 0) < 3) console.error(err); }
  return a;
};

const knightLake = KnightAgent.prototype.pickLakeTarget;
KnightAgent.prototype.pickLakeTarget = function (this: KnightAgent, obs: PlayerObservation, valid?: readonly string[]): string {
  sbr0(this);
  const t = knightLake.call(this, obs, valid);
  try {
    const side = obs.myTeam;
    const e = engineLakeOf.get(this);
    const pub = buildPublicCertainty(obs);
    const ok = pub.worlds('L1*').length > 0;
    const certain = (id: string | undefined): '' | 'good' | 'red' => (!ok || !id ? '' : pub.isCertGood(id) ? 'good' : pub.isCertRed(id) ? 'red' : '');
    const ret = returnLakeSpot(obs);
    const exp = exposedRed(obs, pub) ? '.exposed' : '';
    inc(`lake.${side}`);
    if (t !== e) inc(`lake.${side}.changed`);
    const ct = certain(t);
    const ce = certain(e);
    if (ct) inc(`lake.${side}.final.${ct}${ret ? '.return' : ''}${exp}`);
    if (ce) inc(`lake.${side}.engine.${ce}${ret ? '.return' : ''}${exp}`);
    if (ct && !ce && !ret) inc(`lake.${side}.certByResidual.${ct}${exp}`);
  } catch (err) { inc('checkError'); if ((C.checkError ?? 0) < 3) console.error(err); }
  return t;
};

function pct(a: number | undefined, b: number | undefined): string {
  return b ? `${(((a ?? 0) / b) * 100).toFixed(1)}%` : '—';
}

async function main(): Promise<void> {
  const games = Number(arg('--games') ?? 300);
  const seed = arg('--seed') ?? 'kn-copy';
  const knights = listKnights().filter((k) => k.profile?.residual || k.profile?.imitation || k.profile?.imitation4);
  const engine = new SelfPlayEngine();
  for (let g = 0; g < games; g++) {
    const r = seededRandom(`${seed}|${g}|pick`);
    const seats: Entrant[] = Array.from({ length: 10 }, () => { const k = knights[Math.floor(r() * knights.length)]; return { id: k.id, profile: k.profile ?? null }; });
    await quietly(() => playTable(engine, seats, `${seed}|${g}`));
  }
  const summary: Record<string, string> = {};
  for (const s of ['good', 'evil']) {
    summary[`${s}: exact copy of previous same-round proposal (final)`] = pct(C[`spot.${s}.finalCopy`], C[`spot.${s}`]);
    summary[`${s}: exact copy (engine alone)`] = pct(C[`spot.${s}.engineCopy`], C[`spot.${s}`]);
    summary[`${s}: copy introduced by residual layer`] = pct(C[`spot.${s}.copyByResidual`], C[`spot.${s}`]);
    const certFinal = Object.entries(C).filter(([k]) => k.startsWith(`lake.${s}.final.`) && !k.includes('.return') && !k.includes('.exposed')).reduce((n, [, v]) => n + v, 0);
    summary[`${s}: lake on publicly certain target (final, excl. return-lake/exposed)`] = pct(certFinal, C[`lake.${s}`]);
    const certRes = Object.entries(C).filter(([k]) => k.startsWith(`lake.${s}.certByResidual.`) && !k.includes('.exposed')).reduce((n, [, v]) => n + v, 0);
    summary[`${s}: of which introduced by residual layer`] = pct(certRes, C[`lake.${s}`]);
  }
  console.log(JSON.stringify({ games, seed, knights: knights.length, guards: { ...knightGuards }, showBadRules: SBR0 ? 0 : 'profile', counts: C, summary }, null, 1));
}

void main().then(() => process.exit(0));
