/**
 * 第 96 回合（站長 12/03：「極化」的動作是強訊號；藍方派隊要「犯錯（派到紅）的機率最小」、而且讓大家知道自己認定的好人在哪裡）。
 *
 * 站長的意思（轉述）：真人有很多「極化」的動作（鐵咬、照派……），做的人等於強烈地說出自己的資訊；鐵咬不只看任務結果，
 * 例如 159 成功、1590 一張失敗、湖 0→4 好，之後 1 繼續派 159＋另一個人（3＋1），就是在鐵咬 0家。多數好人應該用平滑的派法
 * （派到紅的機率最小），不是賭全好、也不是只看「全好機率最高」；如果全桌都認定 A 最好、其實 A 是紅（只有梅林看得到），大家都只照公開資訊派就抓不到 A；
 * 所以要挑「選到紅的機率最低、又能讓大家知道自己認定的好人在哪裡」的組合。
 * 站長同日補充（轉述）：大家都知道的是公開資訊（common knowledge：提議、票、任務結果與失敗張數、湖的「宣告」，以及任何人只看這些會有的讀法）；
 * 自己的視角是私有資訊（角色視野、自己出的任務牌、自己湖到的真實結果）。每個人用「公開資訊＋自己的私有資訊」形成看法，再用動作（提議、票、
 * 湖的宣告）把看法傳出去。
 *
 * 注意：同樣人數的隊，「含紅的機率最小」和「全好的機率最大」是同一個數字。所以站長的區分要分三件事量：
 *   (a) 誰的機率——自己的看法（公開資訊＋私有資訊）vs 只看公開資訊（跟風／資訊瀑布）；(b) 穩健——不要讓一隊乾不乾淨只靠一個不確定的人或一個世界
 *   （期望紅人數、對證據打折之後還乾淨）；(c) 傳達——這一隊要讓隊友知道隊長認為好人在哪裡。
 *
 * 開關（全部預設 0＝關；關著時對局逐一相同）：
 * - `biteRead96` = b（信念，`belief/BayesBelief.ts`＋`belief/bite96.ts`）：藍方信念讀別人的鐵咬（含 3＋1 續派），真人表當概似，每一個世界都算。
 * - `ownViewRisk96` = κ＋`ownViewRiskMode96`：忠臣／派西隊長（第 2 局起、非強制）在乾淨機率 ≥ (1 − κ) × 原本那一隊的隊裡重挑：
 *   1 = 期望紅人數最少；2 = 穩健（自己視角、軟證據打對折之後的乾淨機率，取小的最大）；3 = 只看公開資訊最乾淨（同一個座位、丟掉私有資訊：
 *   派西的拇指、自己湖到的結果；對照組：跟風）。
 * - `signal96` = λ：忠臣／派西隊長（第 2 局起、非強制）挑「下一個隊長（和我有同樣的公開資訊、沒有我的私有資訊）看到這一隊之後，
 *   對每一家是紅的看法最接近我（公開＋私有）」的隊
 *   （聽者模型＝同一套信念；分數 = 自己視角的乾淨機率 − λ × 平方差總和）；候選限在乾淨機率 ≥ 0.7 × 原本那一隊的前 10 隊。
 * 梅林、紅方都不動。三個隊伍開關都只在引擎原本的關卡（`allowed`：鐵邏輯、表壞認定規則、湖禁區、拇指計畫）裡面換。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesRedShare, bayesWorlds, type BayesOptions } from './belief/BayesBelief';
import { camp, combos, failsRequired, key, publicView93 } from './Round93';
import { hash01 } from './Realism91';

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const round96Stats = { riskSeen: 0, riskSwap: 0, signalSeen: 0, signalSwap: 0 };

type Allowed = (team: readonly string[]) => boolean;

function leadApplies(obs: PlayerObservation, action: AgentAction): boolean {
  if (action.type !== 'team_select' || camp(obs) !== 'good' || obs.publicLoyalView === true) return false;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return false;
  return (obs.currentRound ?? 1) >= 2 && (obs.failCount ?? 0) < 4;
}

interface Post { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number }

function popcount(x: number): number { let c = 0; while (x) { x &= x - 1; c++; } return c; }

function cleanP(post: Post, team: readonly string[], need: number): number {
  const m = team.reduce((acc, id) => acc | post.bitOf(id), 0);
  let s = 0;
  for (let j = 0; j < post.worlds.length; j++) if (popcount(post.worlds[j] & m) < need) s += post.wts[j];
  return s;
}

/** 同樣人數、有自己的隊（自己 ＋ 其他人的組合）。 */
function teamsWithMe(obs: PlayerObservation, size: number): string[][] {
  const me = obs.myPlayerId;
  return combos(obs.allPlayerIds.filter((id) => id !== me), size - 1).map((fill) => [me, ...fill]);
}

/** 軟證據（投票、提議）打對折的信念選項（`ownViewRiskMode96=2`）。 */
export function softenedOptions96(opts: Readonly<BayesOptions>): BayesOptions {
  const half = (x: number | undefined): number => (x !== undefined && x > 0 ? x : 1) * 0.5;
  return { ...opts, voteTemper: half(opts.voteTemper), proposalTemper: half(opts.proposalTemper), leadVoteTemper: half(opts.leadVoteTemper), leadProposalTemper: half(opts.leadProposalTemper), blueVoteTemper: undefined };
}

/** 只看公開資訊（common knowledge）：同一個座位的公開忠臣視角（假設自己是好人，丟掉角色視野與自己湖到的結果）。 */
export function publicClean96(obs: PlayerObservation, opts: Readonly<BayesOptions>, need: number): ((team: readonly string[]) => number) | null {
  const p = bayesWorlds(publicView93(obs), opts);
  return p.worlds.length > 0 ? (team: readonly string[]): number => cleanP(p, team, need) : null;
}

/** `ownViewRisk96`：見檔頭。不適用、沒有更好的隊時回傳原本的動作（同一個物件）。 */
export function ownViewRiskTeam96(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const kappa = tuning.ownViewRisk96 ?? 0;
  const mode = tuning.ownViewRiskMode96 ?? 0;
  if (!(kappa > 0) || mode < 1 || mode > 3 || !leadApplies(obs, action) || action.type !== 'team_select') return action;
  const opts = bayesOptionsOf(tuning);
  const own = bayesWorlds(obs, opts);
  if (own.worlds.length === 0) return action;
  round96Stats.riskSeen++;
  const round = obs.currentRound ?? 1;
  const need = failsRequired(obs, round);
  const share = mode === 1 ? bayesRedShare(obs, opts) : null;
  const soft = mode === 2 ? bayesWorlds(obs, softenedOptions96(opts)) : null;
  const cons = mode === 3 ? publicClean96(obs, opts, need) : null;
  if ((mode === 2 && (!soft || soft.worlds.length === 0)) || (mode === 3 && !cons)) return action;
  const score = (team: readonly string[], p: number): number => {
    if (mode === 1) return -team.reduce((a, id) => a + (share!.get(id) ?? 0), 0);
    if (mode === 2) return Math.min(p, cleanP(soft!, team, need));
    return cons!(team);
  };
  const p0 = cleanP(own, action.teamIds, need);
  const s0 = score(action.teamIds, p0);
  const me = obs.myPlayerId;
  let best: { team: string[]; s: number; p: number; h: number } | null = null;
  for (const team of teamsWithMe(obs, action.teamIds.length)) {
    const p = cleanP(own, team, need);
    if (!(p >= (1 - kappa) * p0 - 1e-12)) continue;
    const s = score(team, p);
    if (!(s > s0 + 1e-9)) continue;
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${key(team)}|ovr96`);
    if (best && (s < best.s - 1e-12 || (Math.abs(s - best.s) <= 1e-12 && (p < best.p - 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h >= best.h))))) continue;
    if (!allowed(team)) continue;
    best = { team, s, p, h };
  }
  if (!best) return action;
  round96Stats.riskSwap++;
  return { type: 'team_select', teamIds: best.team };
}

/** 下一個隊長（座位順序的下一家）。 */
function nextLeader(obs: PlayerObservation): string {
  const ids = obs.allPlayerIds;
  const i = ids.indexOf(obs.myPlayerId);
  return ids[(i + 1) % ids.length];
}

/**
 * 聽者模型：下一個隊長只看公開資訊（公開忠臣視角、假設自己是好人），看到「我派 `team`」之後每一家是紅的機率。
 */
export function listenerShare96(obs: PlayerObservation, opts: Readonly<BayesOptions>, team: readonly string[]): Map<string, number> {
  const round = obs.currentRound ?? 1;
  const rec = { round, attempt: (obs.failCount ?? 0) + 1, leader: obs.myPlayerId, team: [...team], approved: false, votes: {} } as PlayerObservation['voteHistory'][number];
  const view = publicView93({ ...obs, myPlayerId: nextLeader(obs), voteHistory: [...(obs.voteHistory ?? []), rec] } as PlayerObservation);
  return bayesRedShare(view, opts);
}

/** 聽者看完之後和自己的看法差多少（平方差總和；自己 = 0，聽者自己那一家不算）。 */
export function signalGap96(obs: PlayerObservation, ownShare: ReadonlyMap<string, number>, listener: ReadonlyMap<string, number>): number {
  const next = nextLeader(obs);
  let g = 0;
  for (const id of obs.allPlayerIds) {
    if (id === next) continue;
    const mine = id === obs.myPlayerId ? 0 : ownShare.get(id) ?? 0.5;
    const d = (listener.get(id) ?? 0.5) - mine;
    g += d * d;
  }
  return g;
}

/** `signal96`：見檔頭。不適用、沒有更好的隊時回傳原本的動作（同一個物件）。 */
export function signalTeam96(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const lambda = tuning.signal96 ?? 0;
  if (!(lambda > 0) || !leadApplies(obs, action) || action.type !== 'team_select') return action;
  const opts = bayesOptionsOf(tuning);
  const own = bayesWorlds(obs, opts);
  if (own.worlds.length === 0) return action;
  round96Stats.signalSeen++;
  const round = obs.currentRound ?? 1;
  const need = failsRequired(obs, round);
  const ownShare = bayesRedShare(obs, opts);
  const p0 = cleanP(own, action.teamIds, need);
  const me = obs.myPlayerId;
  const k0 = key(action.teamIds);
  const cands = teamsWithMe(obs, action.teamIds.length)
    .map((team) => ({ team, p: cleanP(own, team, need), h: hash01(`${me}|${round}|${obs.failCount ?? 0}|${key(team)}|sig96`) }))
    .filter((c) => c.p >= 0.7 * p0 - 1e-12 && key(c.team) !== k0)
    .sort((a, b) => b.p - a.p || a.h - b.h)
    .filter((c) => allowed(c.team))
    .slice(0, 10);
  if (cands.length === 0) return action;
  const s0 = p0 - lambda * signalGap96(obs, ownShare, listenerShare96(obs, opts, action.teamIds));
  let best: { team: string[]; s: number } | null = null;
  for (const c of cands) {
    const s = c.p - lambda * signalGap96(obs, ownShare, listenerShare96(obs, opts, c.team));
    if (s > s0 + 1e-9 && (!best || s > best.s + 1e-12)) best = { team: c.team, s };
  }
  if (!best) return action;
  round96Stats.signalSwap++;
  return { type: 'team_select', teamIds: best.team };
}
