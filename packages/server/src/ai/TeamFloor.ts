/**
 * 最後送出的隊，不能比自己算得最穩的隊差太多（`AgentTuning.teamFloor`，預設 15；#678）。
 *
 * 挑隊有十幾道步驟，前面算出穩的隊，後面某一道把它換掉、之後沒有人再檢查。這裡是 `HeuristicAgent.act0` 的最後一步（之後只剩鐵邏輯關卡）：
 *  1. 先問這一局怕什麼（`roundStake`）：一個紅就輸、兩個紅同車、派了就出的強制局、好人聽牌、一般。百科〈聽牌與決勝局〉（wiki-207）「兩種聽牌不對稱」、
 *     〈尾家〉（wiki-206）「三種比分的目標不同」。
 *  2. 每一隊只看一個數：這一隊會過任務的機會（`safeChance`＝隊上的紅不到要輸的張數；第 4 局容許一個不確定的人）。派西帶拇指照兩個世界挑隊的同一個代價
 *     θ 打折；紅方聽牌的關鍵局、2:2、好人還沒兩勝而且確定那根是梅林時不打折（〈梅林的反制〉「完成任務是第一要務，躲刺是第二要務」）。
 *  3. 送出的隊不到最穩那隊的幾成（`FLOOR`）→ 換成最穩的。在這個範圍裡面，前面的步驟（五格、湖、區間、共識）挑哪一隊都照舊：
 *     真人局量過，小幅換隊沒有代價，掉到八成以下的才是問題（33% 對 51%）。所以是下限，不是「永遠派最乾淨的」。
 *  4. 自己確定全好（一個紅都沒有）的隊贏過任何其他隊，就算是這一局被否決過的（#656 的照抄規則管的是「比較乾淨」的隊，不是證明的）。
 *     第 4 局「確定最多一個紅」不是全好：一般照第 3 點比。只有紅方兩勝（兩紅同車就輸）、原本的隊又沒有差不多穩時，才直接換成確定會過的隊。
 *     兩張失敗才輸的局裡一樣穩的隊，先挑比較可能全好的（和 `R4_MATCH_POINT_EPS` 同一條）。
 *  5. 強制局差不多穩時，忠臣先照帶過我、沒被推翻的那支隊（wiki-156 第 4 集，5 家派 159：帶我的隊長至少和我看法一致）。
 *     好幾位隊長每一隊都留著的人，忠臣要差得更多才丟（同一篇）。
 *  6. 照派成功的隊（站長 11/03；包括「成功的隊＋自己」）在一般提議照舊，排在上面每一條前面；強制局、一紅就輸時，和「把自己放進去的最穩隊」比，派比較穩的。
 *
 * 不管：第 1、2 局的一般提議（回應上家）、紅方、10 人以外的局。梅林不走這一步，但他照「坐在他位置的忠臣會派的隊」派，忠臣的隊因此改變時他跟著改；
 * 跟過去的隊照他自己看到的明顯比較不穩時不跟（`MerlinLoyalBase.ts` 的 `merlinFollowFloor`）。不抽亂數；同分先留最多原本的人，再照座位相對位置的雜湊（不看名字）。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf } from './belief/BayesBelief';
import { buildCertainty } from './belief/Certainty';
import { consensusTierGuard } from './consensus/ConsensusTeam';
import { isGoodReuseExact } from './GoodReuseExact';
import { certaintyFor, gateOptionsFrom, anyGate, teamGateBreach } from './LogicGates';
import { teamsWithMe } from './LoyalInterval';
import { lakePlanNow } from './LakeValue';
import { percivalFlowPick } from './PercivalFlowLead';
import { r4KeepGuard, safeChance } from './R4MatchPoint';
import { r1Split85Applies, r1SplitCore85 } from './Round85';

/** 忠臣：第 5 局、強制局、一紅就輸。 */
export const FLOOR_LOYAL_KEY = 1;
/** 忠臣：第 3、4 局其他的提議。 */
export const FLOOR_LOYAL_REST = 2;
export const FLOOR_PERCIVAL = 4;
/** 證明全好的隊、強制局跟帶過我的隊、照派成功的隊在關鍵時比一次（上面 4–6）。 */
export const FLOOR_PROVEN = 8;

/** 送出的隊至少要有最穩那隊的幾成。 */
export const FLOOR = { loyalKey: 0.85, percivalKey: 0.9, rest: 0.8, kept: 0.7 } as const;
/** 差不到一個百分點 = 一樣穩。 */
const SAME = 0.01;
const SURE = 1 - 1e-9;

export interface RoundStake {
  /** 這一局怕什麼：一個紅就輸／兩個紅同車就輸／派了就出／好人聽牌（開藍就進刺殺）／一般。 */
  fear: 'oneRed' | 'twoReds' | 'forced' | 'blueAhead' | 'ordinary';
  /** 幾張失敗這一局才開紅。 */
  need: number;
  forced: boolean;
  /** 派錯沒有下一次：第 5 局、強制局、一紅就輸。 */
  key: boolean;
}

/** 這一局怕什麼（只看公開的局數、比分、第幾次提議）。 */
export function roundStake(obs: PlayerObservation): RoundStake {
  const round = obs.currentRound ?? 1;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  const red = (obs.questResults ?? []).filter((r) => r === 'fail').length;
  const blue = (obs.questResults ?? []).length - red;
  const forced = (obs.failCount ?? 0) >= 4;
  const fear = red >= 2 ? (need >= 2 ? 'twoReds' : 'oneRed') : forced ? 'forced' : blue >= 2 ? 'blueAhead' : 'ordinary';
  return { fear, need, forced, key: forced || round >= 5 || fear === 'oneRed' };
}

export interface TeamFloorSwap {
  from: string[];
  to: string[];
  /** proven = 自己確定全好；passes = 紅方兩勝的第 4 局，自己確定最多一個紅；follow = 強制局照帶過我、沒被推翻的隊；floor = 原本的隊比最穩的差太多。 */
  why: 'proven' | 'passes' | 'follow' | 'floor';
  stake: RoundStake;
  /** follow：那支隊的隊長。 */
  leader?: string;
  /** 派西：只看會不會過，原本的隊沒有低到下限；差的是帶拇指的代價。unsure = 少帶的拇指有還分不清的；known = 自己已經確定是好人。 */
  thumbCost?: 'unsure' | 'known';
  /** 照派成功的隊、自己不在上面：兩隊沒有差到平常的下限，換是因為把自己放進去不會比較不穩（只管說明）。 */
  selfIn?: true;
}

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));
const holds = (team: readonly string[], part: readonly string[]): boolean => part.every((id) => team.includes(id));

/** 座位相對自己的位置的雜湊：不看名字、不偏向哪個座位號碼。 */
export function placeHash(obs: PlayerObservation, team: readonly string[]): number {
  const ids = obs.allPlayerIds;
  const me = ids.indexOf(obs.myPlayerId);
  const at = team.map((id) => (ids.indexOf(id) - me + ids.length) % ids.length).sort((a, b) => a - b).join('.');
  let h = 0x811c9dc5;
  for (const ch of `${obs.currentRound}|${obs.failCount ?? 0}|${at}|floor`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h;
}

/** 這一局裡帶過我、沒被推翻的隊（新的在前）：上面的人後來當隊長時還留著裡面至少一個同伴、出去表決時隊上沒有人反對。 */
function teamsThatHeldMe(obs: PlayerObservation): { team: string[]; leader: string }[] {
  const me = obs.myPlayerId;
  const now = (obs.voteHistory ?? []).filter((v) => v.round === (obs.currentRound ?? 1));
  return now.filter((v, k) => v.team.includes(me) && v.leader !== me && !v.team.some((id) => v.votes[id] === false)
    && !now.slice(k + 1).some((w) => v.team.includes(w.leader) && !w.team.some((id) => id !== w.leader && v.team.includes(id))))
    .map((v) => ({ team: [...v.team], leader: v.leader })).reverse();
}

/** 這一局至少三位別的隊長派過，而且每一隊都留著的人（〈第 8 集〉156：幾位隊長都留的人不要隨便丟）。 */
function keptByLeaders(obs: PlayerObservation): string[] {
  const others = (obs.voteHistory ?? []).filter((v) => v.round === (obs.currentRound ?? 1) && v.leader !== obs.myPlayerId);
  if (new Set(others.map((v) => v.leader)).size < 3) return [];
  return others[0].team.filter((id) => id !== obs.myPlayerId && others.every((v) => v.team.includes(id)));
}

/** 自己確定這一隊一個紅都沒有（後驗或確定性層）。 */
export function provenBlue(obs: PlayerObservation, team: readonly string[], opts: ReturnType<typeof bayesOptionsOf>): boolean {
  const own = buildCertainty(obs);
  const worlds = own.worlds('L1*');
  return (safeChance(obs, team, 1, opts) ?? 0) >= SURE || (worlds.length > 0 && worlds.every((w) => (w & own.maskOf(team)) === 0));
}

/** 這個座位、這次提議歸這一步管嗎。 */
function floorApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, stake: RoundStake): boolean {
  if ((tuning.teamFloor ?? 0) === 0 || obs.gamePhase !== 'team_select' || obs.currentLeader !== obs.myPlayerId) return false;
  if ((obs.myRole !== 'loyal' && obs.myRole !== 'percival') || (obs.seatTeam ?? obs.myTeam) !== 'good') return false;
  if (obs.publicLoyalView === true || obs.redLoyalView === true || obs.playerCount !== 10 || (obs.allPlayerIds ?? []).length !== 10) return false;
  return stake.key || (obs.currentRound ?? 1) >= 3;
}

/** 這一手會不會走到這一步（說明用：不會就不必重算前面的步驟）。 */
export const teamFloorNow = (tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean => floorApplies(tuning, obs, roundStake(obs));

/** 要換成哪一隊、為什麼；不換 = null。`sent` = 前面所有步驟挑好的隊。 */
export function teamFloorSwap(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, sent: readonly string[]): TeamFloorSwap | null {
  const stake = roundStake(obs);
  if (!floorApplies(tuning, obs, stake)) return null;
  const full = tuning as Readonly<AgentTuning>;
  const bits = Math.round(tuning.teamFloor ?? 0);
  const loyal = obs.myRole === 'loyal';
  const floorOn = (bits & (!loyal ? FLOOR_PERCIVAL : stake.key ? FLOOR_LOYAL_KEY : FLOOR_LOYAL_REST)) !== 0;
  const provenOn = (bits & FLOOR_PROVEN) !== 0;
  if (!floorOn && !provenOn) return null;
  const me = obs.myPlayerId;
  const opts = bayesOptionsOf(tuning);
  const safe = (t: readonly string[], need = stake.need): number => safeChance(obs, t, need, opts) ?? 0;
  const mine = safe(sent);
  const own = buildCertainty(obs);
  const worlds = own.worlds('L1*');
  /** 自己確定隊上的紅不到 `need` 個（後驗或確定性層）。 */
  const sureBelow = (t: readonly string[], need: number): boolean => safe(t, need) >= SURE || (worlds.length > 0 && worlds.every((w) => own.idsOf(w & own.maskOf(t)).length < need));
  // 照派成功的隊（站長 11/03）：一般提議不動，證明的隊也不蓋過它。
  const resent = isGoodReuseExact(full, obs, sent);
  if (resent && !stake.key) return null;
  if (provenOn && sureBelow(sent, 1)) return null;

  const flow = loyal ? null : percivalFlowPick(tuning, obs);
  if (!loyal && !flow) return null;
  const thumbs = loyal ? [] : obs.knownWizards ?? [];
  const deciding = stake.fear === 'oneRed';
  // 派西：拇指只有確定是藍、或這一局一個紅就輸時才可以多帶；兩根同車本來就不在兩個世界挑隊的候選裡。
  const known = thumbs.filter((x) => safe([x], 1) >= SURE);
  const mayCarry = (t: readonly string[]): boolean => thumbs.every((x) => !t.includes(x) || sent.includes(x) || deciding || known.includes(x));
  // 帶拇指打折的是「還不知道他是不是梅林」；確定是梅林就先比任務（wiki-12），好人已經兩勝才照舊先藏（wiki-207 二）。
  const blueWins = (obs.questResults ?? []).filter((r) => r === 'success').length;
  const free = (t: readonly string[]): boolean => deciding || !flow || (blueWins < 2 && thumbs.every((x) => !t.includes(x) || known.includes(x)));
  const worth = (t: readonly string[], p: number): number => (free(t) ? p : p * flow!.thetaOf(t));
  const gates = gateOptionsFrom(full);
  const cert = certaintyFor(obs);
  const rejected = stake.forced ? [] : (obs.voteHistory ?? []).filter((v) => v.round === obs.currentRound).map((v) => v.team);
  const tierOk = stake.key ? null : consensusTierGuard(full, obs, sent);
  const keep = r4KeepGuard(full, obs, sent, opts, 0);
  const last = (obs.questHistory ?? []).find((q) => q.round === (obs.currentRound ?? 1) - 1)?.team ?? [];
  const reuse = !last.includes(me) && last.length === sent.length && isGoodReuseExact(full, obs, last) ? [[...last]] : [];
  const cands = [...teamsWithMe(tuning, obs, sent.length), ...reuse]
    .filter((t) => (!flow || flow.scoreOf(t) !== null || !t.includes(me)) && mayCarry(t) && !(anyGate(gates) && teamGateBreach(obs, cert, t, obs.currentRound ?? 1, gates) !== null))
    .map((team) => { const p = safe(team); return { team, p, worth: worth(team, p), clean: stake.need >= 2 ? safe(team, 1) : p }; });
  const kept = (t: readonly string[]): number => t.filter((id) => sent.includes(id)).length;
  type Cand = (typeof cands)[number];
  /** 一樣穩的隊裡挑一隊；要兩張失敗才輸的局，「會不會過」分不出一個紅和全好，所以先看比較可能全好的。 */
  const choose = (list: readonly Cand[], first: (c: Cand) => number): Cand => [...list].sort((a, b) => first(b) - first(a)
    || (stake.need >= 2 ? Math.round(b.clean / SAME) - Math.round(a.clean / SAME) : 0) || kept(b.team) - kept(a.team)
    || Math.round(b.worth * 1e9) - Math.round(a.worth * 1e9) || placeHash(obs, a.team) - placeHash(obs, b.team))[0];
  const swap = (c: Cand, why: TeamFloorSwap['why'], leader?: string): TeamFloorSwap | null => (same(c.team, sent) ? null : { from: [...sent], to: [...c.team], why, stake, ...(leader ? { leader } : {}) });

  // 自己確定全好的隊贏過其他隊；有不用帶拇指的先挑不帶的。
  const fewThumbs = (c: Cand): number => -thumbs.filter((x) => c.team.includes(x)).length;
  const proven = provenOn ? cands.filter((c) => sureBelow(c.team, 1)) : [];
  if (proven.length > 0) return swap(choose(proven, fewThumbs), 'proven');
  // 原本的隊確定會過（第 4 局最多一個紅）：沒有更穩的隊。
  if (sureBelow(sent, stake.need)) return null;
  // 紅方兩勝的第 4 局，兩紅同車就輸：原本的隊沒有差不多穩時，派確定最多一個紅的隊。
  const passes = provenOn && stake.fear === 'twoReds' && mine < 1 - SAME ? cands.filter((c) => sureBelow(c.team, stake.need)) : [];
  if (passes.length > 0) return swap(choose(passes, fewThumbs), 'passes');

  // 派西照站邊的規則不照抄拇指的隊（`percivalStance`）：下限也不換成那種隊；自己確定全好的隊在上面已經先挑了。
  const pool = cands.filter((c) => !rejected.some((r) => same(r, c.team)) && (!flow || flow.copyOf(c.team) === null) && (tierOk === null || tierOk(c.team)) && (keep === null || keep(c.team)));
  if (pool.length === 0) return null;
  const best = Math.max(...pool.map((c) => c.p));
  // 忠臣的強制局：差不多穩時，先照帶過我、沒被推翻的隊。派完自己拿湖的尾家已經在差不多穩的隊裡為了湖挑過（`lakePlanTeam`），不改。
  if (provenOn && loyal && stake.forced && !lakePlanNow(tuning, obs)) {
    const near = teamsThatHeldMe(obs).filter((h) => pool.some((c) => same(c.team, h.team) && c.p >= Math.max(best, mine) - SAME));
    if (near.some((h) => same(h.team, sent))) return null;
    if (near.length > 0) return swap(pool.find((c) => same(c.team, near[0].team))!, 'follow', near[0].leader);
  }
  // 照派成功的隊、自己不在上面，而這一局派錯就沒有下一次：把自己放進去一定不會比較差，直接比哪一隊穩。
  const usual = !stake.key ? FLOOR.rest : loyal ? FLOOR.loyalKey : FLOOR.percivalKey;
  const base = resent && provenOn && !sent.includes(me) ? 1 : floorOn ? usual : 0;
  // 練習房的拆車故意接受比較不穩的隊（`r1Split85`）：一般提議和整隊照派第 1 局的隊比時，用它自己的比例；第 5 局、強制局、一紅就輸照平常的下限。
  const core = r1Split85Applies(full, obs) ? r1SplitCore85(obs, tuning.r1Split85Scope ?? 0) : null;
  const split = core !== null && !stake.key && !holds(sent, core);
  // 忠臣送出的隊留著好幾位隊長都留的人：要丟掉他們，得差得更多。
  const group = loyal && sent.includes(me) ? keptByLeaders(obs) : [];
  const keeps = group.length >= 2 && holds(sent, group);
  const ratio = (t: readonly string[]): number => Math.min(base, split && holds(t, core) ? tuning.r1Split85 ?? 0 : 1, keeps && !holds(t, group) ? FLOOR.kept : 1);
  const from = worth(sent, mine);
  const short = pool.filter((c) => c.p >= mine && from < ratio(c.team) * c.worth - 1e-9);
  if (short.length === 0) return null;
  const top = Math.max(...short.map((c) => c.worth));
  const bins = consensusTierGuard(full, obs, sent);
  const to = choose(short.filter((c) => c.worth >= top - SAME), (c) => (bins === null || bins(c.team) ? 1 : 0));
  const s = swap(to, 'floor');
  // 理由說不說「差不多穩」照平常的下限比：拆車、好幾位隊長都留的人、照派成功的隊改的是換不換隊，兩隊差多少還是差多少。
  if (!s || mine < usual * to.p - 1e-9) return s;
  // 照派成功的隊、自己不在上面（`base` = 1）：連拇指的代價算進去也沒差到平常的下限，換隊就不是因為拇指。
  if (base > usual && from >= usual * to.worth - 1e-9) return { ...s, selfIn: true };
  return { ...s, thumbCost: thumbs.some((x) => sent.includes(x) && !to.team.includes(x) && !known.includes(x)) ? 'unsure' : 'known' };
}

/** act0 的最後一步。 */
export function teamFloor(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  const s = action.type === 'team_select' ? teamFloorSwap(tuning, obs, action.teamIds) : null;
  return s ? { type: 'team_select', teamIds: s.to } : action;
}
