/**
 * 忠臣的區間判斷法（2026-12-16，Edward「149外白 如果多好(最多一壞) => 0偏壞 / 149外白 如果多壞(至少二壞) => 0偏好」
 * 「因此 最後 26 這個區間 不管走哪條路 都是最多一壞 => 必可以選至少一個」；方法 S1–S8 見 docs/ai/LOYAL_VIEW.md §15）。
 *
 * 忠臣（10 人局）當隊長時：後驗（忠臣視角的資訊流，`loyalFlowView`）讀成區間（`belief/intervalView.ts`）——錨點（出過失敗的隊）、
 * 綁在錨點上的那群人有幾壞切兩條路、每條路誰偏好偏壞、那群人的光譜、兩條路都成立的不變量；每條路守住不變量各提一隊，派比較重的那條路的隊
 * （不把兩條路的人湊成一隊），分數差不多時照容錯、光譜。和派西共用同一套（派西 = 這一套 ＋ 姆指的兩個世界，`PercivalFlowLead.ts` 位元 32）。
 *
 * 投票（位元 2，spec S8「Same pick for loyal votes」）：同一套讀法——提的隊守住不變量、而且在比較重的那條路上和我自己會派的隊差不多乾淨 → 同意；
 * 提的隊破了不變量（帶「至少 n 壞」那群人、兩條路都偏壞的人，或只在一條路上乾淨）而且在那條路上明顯比較髒 → 反對；其他照原本的票（平滑：只在讀法說得很清楚時才改票）。
 *
 * 不走：沒有可以分的群組（沒有錨點、或每一種切法都有一邊份量太輕）、強制局、紅方兩勝或好人兩勝的局（wiki-207，和派西一樣）、第 1 局；投票第 1、2 局也不走（沒有異常票）。
 */
import { isRespondTeam, respondOutText, respondPool, respondPools, respondStands, type RespondOut } from './RespondLead';
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { INTERVAL_PATH, INTERVAL_SAFE_CLEAN, intervalBoundText, intervalPick, intervalPlain, intervalSeats, intervalSideText, intervalView, type IntervalCandidate, type IntervalPickResult, type IntervalView } from './belief/intervalView';
import { keepOwnTeamApprove488 } from './GoodLeadConsistent';
import { isGoodReuseExact } from './GoodReuseExact';
import { ironTeamBreach } from './IronGate';
import { ironViewNow } from './IronRead';
import { provenRedBar } from './ProvenRed';
import { r1Split85Applies, r1SplitCore85 } from './Round85';
import { tailFirstApplies } from './TailFirstVote';

/** 位元 1 = 派隊。 */
export const LOYAL_INTERVAL_TEAM = 1;
/** 位元 2 = 投票（同一套讀法）。 */
export const LOYAL_INTERVAL_VOTE = 2;
/** 投票：提的隊在比較重的那條路上的乾淨 ≥ (1 − 這個比例) × 那條路最好的隊 → 算「和我會派的差不多」。 */
export const LOYAL_INTERVAL_VOTE_NEAR = 0.15;
/** 投票：提的隊破了不變量，而且在那條路上的乾淨 < 這個比例 × 最好的隊 → 反對。 */
export const LOYAL_INTERVAL_VOTE_FAR = 0.5;

/**
 * 容錯的例外：一隊只在一條路上沒守住——那條路上乾淨不到 `INTERVAL_SAFE_CLEAN`（一定或幾乎一定有壞人）、另一條路上還可能乾淨、不帶要避開的人
 * （`intervalBoldSide`）——而且兩條路照份量一起看，乾淨的程度到「守得住兩條路的隊裡最可靠的那一隊」（`bestSafeOverall`，不只方法挑的那一隊）的這麼多倍
 * → 派這隊。投票用同一個基準（`loyalIntervalVoteRead`）。
 * 例：第 1 局 578 全成功、第 2 局隊長 6 家，1 家派過 1-1 的 157。照「157 有幾壞」分兩條路時，5678 在「157 至少二壞」那條路上一定有壞人；
 * 守得住兩條路的隊都得拆掉成功的隊（最可靠的兩隊把 5 換成 9 或 0，兩條路一起看都比 5 可疑得多），裡面最可靠的那一隊兩條路一起看乾淨的程度
 * 也不到 5678 的一半（`IntervalView.test.ts` 釘著）。這時守住兩條路不是容錯，是把成功的隊拆掉
 * （Edward〈平滑〉：好人決策要平滑容錯、忠臣視角說得通；拆掉成功的隊、帶更可疑的人反而說不通）。
 * 2026-12-17 自對戰：只照「守住兩條路」挑，忠臣在第 2 局第 1 局成功之後只有 7 成留著成功的三個人、帶紅的比例 65%（關掉方法時 56%）。
 */
export const LOYAL_INTERVAL_BOLD = 1.5;

export interface LoyalIntervalPick {
  team: string[];
  view: IntervalView;
  result: IntervalPickResult<IntervalCandidate>;
  /** 容錯的例外（`LOYAL_INTERVAL_BOLD`）：派的隊只在 `bold.side` 那條路上不乾淨（`certain` = 那條路上一定有壞人）。 */
  bold?: { side: 'low' | 'high'; certain: boolean };
  /** 第 1、2 局：照這個方法本來會挑、因為回應前面的隊長換掉的隊（說明用）。 */
  respondOut?: RespondOut;
  /** 有 `respondOut` 時：不回應的話這個方法挑的，和哪些隊是照派。 */
  unanswered?: { free: LoyalIntervalPick; dup: (team: readonly string[]) => boolean };
}

/**
 * 容錯的例外夠不夠格：不帶要避開的人、只在一條路上沒守住（乾淨不到 `INTERVAL_SAFE_CLEAN`）、另一條路上還可能乾淨（至少 `INTERVAL_SAFE_CLEAN`）。
 * 回傳沒守住的那條路，和那條路上是不是一定有壞人（乾淨 = 0；不是 = 幾乎一定）；不夠格 = null。
 * （Gemini 審查 2026-12-18 第二輪：只收乾淨 = 0 的隊時，[0.04, 0.90] 比 [0, 0.80] 兩條路都好卻不夠格。）
 */
export function intervalBoldSide(view: IntervalView, team: readonly string[]): { side: 'low' | 'high'; certain: boolean } | null {
  if (!view.primary || view.safe(team) || !view.clear(team)) return null;
  const c = view.cleanIn(team);
  if (c[0] < INTERVAL_SAFE_CLEAN && c[1] >= INTERVAL_SAFE_CLEAN) return { side: 'low', certain: c[0] <= 1e-9 };
  if (c[1] < INTERVAL_SAFE_CLEAN && c[0] >= INTERVAL_SAFE_CLEAN) return { side: 'high', certain: c[1] <= 1e-9 };
  return null;
}

/** 守得住兩條路的隊裡，兩條路一起看最可靠的程度（沒有 = 0）。 */
function bestSafeOverall(view: IntervalView, teams: readonly (readonly string[])[]): number {
  return Math.max(0, ...teams.filter((t) => view.safe(t)).map((t) => intervalOverallClean(view, t)));
}

/** 兩條路照份量一起看的乾淨程度。 */
export function intervalOverallClean(view: IntervalView, team: readonly string[]): number {
  if (!view.primary) return 0;
  const c = view.cleanIn(team);
  return view.primary.low.weight * c[0] + view.primary.high.weight * c[1];
}

/** 診斷計數（不影響決策；解釋重播不算）。 */
export const loyalIntervalStats = { decisions: 0, kept: 0, replaced: 0, votes: 0, toApprove: 0, toReject: 0 };

/** 這一個決定要不要走。 */
export function loyalIntervalApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (((tuning.loyalInterval ?? 0) & LOYAL_INTERVAL_TEAM) === 0) return false;
  if (obs.gamePhase !== 'team_select' || obs.currentLeader !== obs.myPlayerId) return false;
  return loyalIntervalState(obs);
}

/** 投票這一個決定要不要走（位元 2；隊長投自己的隊照舊）。 */
export function loyalIntervalVoteApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (((tuning.loyalInterval ?? 0) & LOYAL_INTERVAL_VOTE) === 0) return false;
  if (obs.gamePhase !== 'team_vote' || obs.currentLeader === obs.myPlayerId || (obs.proposedTeam ?? []).length === 0) return false;
  // 第 1、2 局沒有異常票（Edward 2026-04-24「R1~R2 是不能有異常票的」）：在隊上一定同意、隊外一定反對，讀法沒有票可以改。
  if ((obs.currentRound ?? 1) <= 2) return false;
  // 這一步只比眼前這隊和自己會派的隊、不看尾家：`tailFirstVote` 管的票讓給它（#678）。
  if (tailFirstApplies(tuning, obs)) return false;
  return loyalIntervalState(obs);
}

/** 共用的局面條件：10 人局的忠臣、第 2 局起、不是強制局、沒有一方兩勝。 */
function loyalIntervalState(obs: PlayerObservation): boolean {
  if (obs.myRole !== 'loyal' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return false;
  if (obs.playerCount !== 10 || (obs.allPlayerIds ?? []).length !== 10) return false;
  const round = obs.currentRound ?? 1;
  if (round < 2 || (obs.failCount ?? 0) >= 4) return false;
  const done = obs.questResults ?? [];
  const wins = done.filter((r) => r === 'success').length;
  const fails = done.filter((r) => r === 'fail').length;
  // 好人兩勝（藏梅林放第一）、紅方兩勝（只看開不開藍）照舊：wiki-207，派西也一樣不走。
  return wins < 2 && fails < 2;
}

/** 所有帶自己的隊（不帶確定紅、不違反鐵邏輯）；`withMe` = false：所有隊（投票時比「我會派的隊」用，隊長的隊不一定有我）。 */
export function teamsWithMe(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, size: number, withMe = true): string[][] {
  const me = withMe ? obs.myPlayerId : null;
  const others = obs.allPlayerIds.filter((id) => id !== me);
  const view = ironViewNow(obs);
  const bar = new Set(provenRedBar(tuning, obs));
  const out: string[][] = [];
  const pick = (start: number, acc: string[]): void => {
    if (acc.length === size - (me ? 1 : 0)) {
      const team = me ? [me, ...acc] : [...acc];
      if (team.some((id) => bar.has(id))) return;
      if (ironTeamBreach(obs, team, view).length > 0) return;
      out.push(team);
      return;
    }
    for (let i = start; i < others.length; i++) { acc.push(others[i]); pick(i + 1, acc); acc.pop(); }
  };
  pick(0, []);
  return out;
}

/** 區間判斷法挑的隊（沒有可以分的群組 = null）。`current` = 前面的流程挑的隊。 */
export function loyalIntervalPick(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, current: readonly string[] | null = null): LoyalIntervalPick | null {
  const round = obs.currentRound ?? 1;
  const size = AVALON_CONFIG[obs.playerCount]?.questTeams[round - 1] ?? 0;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  if (!(size > 0) || size > obs.allPlayerIds.length) return null;
  const post = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0 || post.wts.length !== post.worlds.length) return null;
  const teams = teamsWithMe(tuning, obs, size);
  if (teams.length === 0) return null;
  const view = intervalView(post, obs, { teams, need });
  if (!view.primary) return null;
  const order = (t: readonly string[]): string => t.map((id) => obs.allPlayerIds.indexOf(id)).sort((a, b) => a - b).map((n) => String.fromCharCode(65 + n)).join('');
  // 第 1、2 局：只在回應上家說得通的隊裡挑（`respondLead`，RespondLead.ts）——區間判斷法不把照派找回來。
  const free = respondPools(tuning, obs) ? pickAmong(view, teams, order) : null;
  const pool = respondPool(tuning, obs, teams, (t) => t, free?.team ?? null, current !== null && isRespondTeam(current));
  const p = pickAmong(view, pool.items, order);
  return p && free && pool.out ? { ...p, respondOut: pool.out, unanswered: { free, dup: pool.dup } } : p;
}

/** 從這些隊裡照方法挑（含容錯的例外）。 */
function pickAmong(view: IntervalView, teams: readonly string[][], order: (t: readonly string[]) => string): LoyalIntervalPick | null {
  const cands: IntervalCandidate[] = teams.map((team) => ({ team, byPath: view.cleanIn(team) }));
  // 同分時照座位序（確定，不用亂數）。
  const result = intervalPick(view, cands, (a, b) => order(a.team) < order(b.team), { safe: view.safe });
  if (!result) return null;
  // 容錯的例外（`LOYAL_INTERVAL_BOLD`）：方法挑的隊守住兩條路時，找只在一條路上沒守住（一定或幾乎一定有壞人）、兩條路一起看可靠得多的隊。
  // 方法挑的隊自己沒守住（沒有守得住的隊）時不用例外：那時沒有「守住兩條路的隊」可以比。
  if (!view.safe(result.pick.team)) return { team: [...result.pick.team], view, result };
  // 和投票同一個基準：守得住兩條路的隊裡兩條路一起看最可靠的那一隊（不只方法挑的那一隊）。
  const floor = bestSafeOverall(view, cands.map((c) => c.team)) * LOYAL_INTERVAL_BOLD - 1e-12;
  let bold: { c: IntervalCandidate; e: number; b: { side: 'low' | 'high'; certain: boolean } } | null = null;
  for (const c of cands) {
    const b = intervalBoldSide(view, c.team);
    if (!b) continue;
    const e = intervalOverallClean(view, c.team);
    if (e < floor) continue;
    if (!bold || e > bold.e + 1e-12 || (Math.abs(e - bold.e) <= 1e-12 && order(c.team) < order(bold.c.team))) bold = { c, e, b };
  }
  if (bold) return { team: [...bold.c.team], view, result, bold: bold.b };
  return { team: [...result.pick.team], view, result };
}

/** act0 的掛勾：走的時候換成區間判斷法挑的隊。 */
export function loyalIntervalTeam(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  action: AgentAction,
  opts: { record?: boolean } = {},
): AgentAction {
  if (action.type !== 'team_select' || !loyalIntervalApplies(tuning, obs)) return action;
  const record = opts.record !== false;
  const p = loyalIntervalPick(tuning, obs, action.teamIds);
  if (!p) return action;
  if (record) loyalIntervalStats.decisions += 1;
  const same = p.team.length === action.teamIds.length && p.team.every((id) => action.teamIds.includes(id));
  if (same) return action;
  // 回應上家換掉的是這個方法挑的隊：不換的話本來就會留著原本的隊時照留；忠臣的「成功的隊＋自己」也留。
  if (p.unanswered && (respondStands(obs, action.teamIds) || loyalIntervalKeeps(p.unanswered.free, action.teamIds))) return action;
  // 練習房的拆車（`r1Split85`，Round85.ts；百科回報 #RNJ9B5DRC）：前面的流程已經因為第 1 局的隊整隊坐在開紅的任務上而拆開時，
  // 區間判斷法不把整個第 1 局的隊找回來（關著或不在範圍內：照舊）。
  if (r1Split85Applies(tuning as Readonly<AgentTuning>, obs)) {
    const core = r1SplitCore85(obs, tuning.r1Split85Scope ?? 0);
    if (core && core.every((id) => p.team.includes(id)) && !core.every((id) => action.teamIds.includes(id))) {
      if (record) loyalIntervalStats.kept += 1;
      return action;
    }
  }
  // 原本的隊照同一套方法也說得通（守住不變量、在走的那條路上和方法挑的隊差不多乾淨）→ 留著（和投票同一條：自己會投同意的隊就不換；
  // 平滑：方法只在原本的隊說不通時才改。2026-12-16 真人重播：一律換成方法的隊，忠臣派隊顯著變差）。
  // 第 3 局 1:1，方法挑的就是剛成功的那一隊：照派（站長 11/03），不因為原本的隊也說得通就留著一支更動過的隊（`teamFloor` 位元 8；#656）。
  const resend = ((tuning.teamFloor ?? 0) & 8) !== 0 && obs.currentRound === 3 && isGoodReuseExact(tuning as Readonly<AgentTuning>, obs, p.team);
  if (!resend && loyalIntervalKeeps(p, action.teamIds) && !p.unanswered?.dup(action.teamIds)) {
    if (record) loyalIntervalStats.kept += 1;
    return action;
  }
  if (record) loyalIntervalStats.replaced += 1;
  return { ...action, teamIds: p.team };
}

/** 原本的隊照區間判斷法說得通：守住不變量，而且在走的那條路上的乾淨 ≥ (1 − `LOYAL_INTERVAL_VOTE_NEAR`) × 方法挑的隊。 */
export function loyalIntervalKeeps(p: LoyalIntervalPick, team: readonly string[]): boolean {
  if (team.length !== p.team.length) return false;
  // 容錯的例外：原本的隊不帶要避開的人、兩條路一起看和方法挑的隊差不多乾淨 → 留著。
  if (p.bold) return (p.view.safe(team) || intervalBoldSide(p.view, team) !== null) && intervalOverallClean(p.view, team) >= intervalOverallClean(p.view, p.team) * (1 - LOYAL_INTERVAL_VOTE_NEAR) - 1e-12;
  if (!p.view.safe(team)) return false;
  const j = p.result.side === 'low' ? 0 : 1;
  const best = p.view.cleanIn(p.team)[j];
  return p.view.cleanIn(team)[j] >= best * (1 - LOYAL_INTERVAL_VOTE_NEAR) - 1e-12;
}

/** 白話（覆盤的寫法：錨點、區間、光譜、不變量；不寫機率）。 */
export function loyalIntervalPlain(obs: PlayerObservation, p: LoyalIntervalPick): string {
  if (p.respondOut) return `${loyalIntervalPlain(obs, { ...p, respondOut: undefined, unanswered: undefined })}；${respondOutText(obs, p.respondOut)}`;
  if (p.bold && p.view.primary) {
    // 容錯的例外：先寫錨點、區間、光譜、不變量，再寫為什麼不派守住兩條路的隊。
    const g = p.view.primary.group;
    const extra = p.result.pick.team.filter((id) => !p.team.includes(id));
    const why = extra.length > 0 ? `要帶${intervalSeats(obs, extra)}` : '';
    return `忠臣照區間判斷：${intervalPlain(obs, p.view, null, null)}。守住兩條路的隊是${intervalSeats(obs, p.result.pick.team)}${why ? `，${why}` : ''}；`
      + `${intervalSeats(obs, p.team)}只有在${intervalSideText(obs, g, p.bold.side)}時${p.bold.certain ? '一定' : '幾乎一定'}有壞人，兩條路一起看比守得住兩條路的隊可靠得多，派${intervalSeats(obs, p.team)}`;
  }
  return `忠臣照區間判斷：${intervalPlain(obs, p.view, p.result, p.team)}`;
}

/** 投票的讀法（白話、測試用）。 */
export interface LoyalIntervalVoteRead {
  /** 照哪一條路（比較重的那條）。 */
  side: 'low' | 'high';
  /** 那條路的份量（白話：到 `INTERVAL_PATH` 才說「比較可能」）。 */
  weight: number;
  /** 提的隊在那條路上的乾淨、那條路上最好的隊的乾淨。 */
  clean: number;
  best: number;
  /** 提的隊守不守得住不變量。 */
  safe: boolean;
  /** 提的隊夠格當容錯的例外（`LOYAL_INTERVAL_BOLD`）：沒守住的那條路；不夠格 = null。 */
  bold: { side: 'low' | 'high'; certain: boolean } | null;
  /** 讀法會同意的隊（在隊上時）：守得住、和最好的差不多；或夠格的例外、和最好的例外差不多。 */
  approvable: boolean;
  /** 提的隊帶到確定的紅、或違反鐵邏輯。 */
  breach: boolean;
  /** 提的隊裡確定的紅（白話用）。 */
  proven: string[];
  /** 我在不在提的隊上。 */
  onTeam: boolean;
  /** 讀法給的票（null = 讀法說得不夠清楚，照原本的票）。 */
  vote: boolean | null;
  view: IntervalView;
}

/** 投票的讀法（沒有可以分的群組 = null）。 */
export function loyalIntervalVoteRead(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): LoyalIntervalVoteRead | null {
  const team = obs.proposedTeam ?? [];
  const round = obs.currentRound ?? 1;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  if (team.length === 0) return null;
  const post = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0 || post.wts.length !== post.worlds.length) return null;
  const teams = teamsWithMe(tuning, obs, team.length, false);
  if (teams.length === 0) return null;
  const view = intervalView(post, obs, { teams, need });
  if (!view.primary) return null;
  const side: 'low' | 'high' = view.primary.high.weight > view.primary.low.weight ? 'high' : 'low';
  const j = side === 'low' ? 0 : 1;
  // `teams` 本來就不含帶到確定的紅、違反鐵邏輯的隊（`teamsWithMe`）：守得住的隊、沒有守得住的隊時退回的基準都不會是它們（#623）。
  const safeTeams = teams.filter((t) => view.safe(t));
  const best = Math.max(0, ...(safeTeams.length > 0 ? safeTeams : teams).map((t) => view.cleanIn(t)[j]));
  const clean = view.cleanIn(team)[j];
  // 提的隊帶到確定的紅、或違反鐵邏輯（和 `teamsWithMe` 同一個門）：不是「守住不變量」的隊（#619 第 4 點）。
  const bar = provenRedBar(tuning, obs);
  const proven = team.filter((id) => bar.includes(id));
  const breach = proven.length > 0 || ironTeamBreach(obs, [...team], ironViewNow(obs)).length > 0;
  const safe = !breach && view.safe(team);
  // 容錯的例外（和當隊長同一條，Gemini 審查 2026-12-18）：只在一條路上沒守住、兩條路一起看比守得住的隊可靠 1.5 倍以上 → 不反對；
  // 在隊上、而且和最好的例外差不多（`LOYAL_INTERVAL_VOTE_NEAR`）就同意。
  const floor = bestSafeOverall(view, safeTeams) * LOYAL_INTERVAL_BOLD - 1e-12;
  const boldOf = (t: readonly string[]): boolean => safeTeams.length > 0 && intervalBoldSide(view, t) !== null && intervalOverallClean(view, t) >= floor;
  const bold = !breach && boldOf(team) ? intervalBoldSide(view, team) : null;
  const bestBold = Math.max(0, ...teams.filter(boldOf).map((t) => intervalOverallClean(view, t)));
  const approvable = (bold !== null && intervalOverallClean(view, team) >= bestBold * (1 - LOYAL_INTERVAL_VOTE_NEAR) - 1e-12)
    || (safe && clean >= best * (1 - LOYAL_INTERVAL_VOTE_NEAR) - 1e-12);
  // 沒帶我的隊：讀法只會把同意改成反對、不會主動外白（#619 第 4 點：第 1、2 次提議在 15% 內就同意 = 主動外白，那是另一個決定）。
  const onTeam = team.includes(obs.myPlayerId);
  const vote = onTeam && approvable
    ? true
    : !safe && bold === null && clean < best * LOYAL_INTERVAL_VOTE_FAR - 1e-12 ? false : null;
  return { side, weight: j === 0 ? view.primary.low.weight : view.primary.high.weight, clean, best, safe, bold, approvable, breach, proven, onTeam, vote, view };
}

/** act0 的掛勾（投票）：讀法說得清楚而且和原本的票不同時換票。 */
export function loyalIntervalVote(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  action: AgentAction,
  opts: { record?: boolean } = {},
): AgentAction {
  if (action.type !== 'team_vote' || !loyalIntervalVoteApplies(tuning, obs)) return action;
  const record = opts.record !== false;
  const r = loyalIntervalVoteRead(tuning, obs);
  if (!r) return action;
  if (record) loyalIntervalStats.votes += 1;
  if (r.vote === null || r.vote === action.vote) return action;
  // 自己這一局派過的隊被別人再派一次：不改成反對（`rules488` 位元 4）。
  if (!r.vote && keepOwnTeamApprove488(tuning, obs)) return action;
  if (record) { if (r.vote) loyalIntervalStats.toApprove += 1; else loyalIntervalStats.toReject += 1; }
  return { ...action, vote: r.vote };
}

/** 投票的白話（覆盤的寫法，不寫機率）。 */
export function loyalIntervalVotePlain(obs: PlayerObservation, r: LoyalIntervalVoteRead): string {
  const P = r.view.primary;
  if (!P) return '';
  const path = intervalSideText(obs, P.group, r.side);
  const team = intervalSeats(obs, obs.proposedTeam ?? []);
  // 份量到 `INTERVAL_PATH` 才說「比較可能」（每個動作只算一次的份量，`loyalFlowView` 位元 32）；不到就照實說兩條路差不多。
  const which = r.weight >= INTERVAL_PATH ? `${path}這條路比較可能` : `兩條路差不多可能，${path}這條路稍微重一點`;
  if (r.vote === null) {
    // 不在隊上、隊也說得通：讀法不讓我主動外白（Gemini 審查 2026-12-18：和「說不上好壞」分開寫）。
    if (!r.onTeam && r.approvable) return `忠臣照區間判斷投票：${which}；${team}說得通，但它不在隊上，不主動開外白，照原本的想法投`;
    // 夠格當例外、但比最好的例外差一截，而且沒守住的正是比較重的那條路（#623 第 3 點）：這條路上不是「說不上好壞」，是一定／幾乎一定有壞人。
    if (r.bold !== null && r.bold.side === r.side) {
      return `忠臣照區間判斷投票：${which}；${team}在這條路上${r.bold.certain ? '一定' : '幾乎一定'}有壞人，另一條路成立時才乾淨；兩條路一起看它比守住兩條路的隊可靠，所以讀法不反對，但還有明顯更好的隊，也不主動同意，照原本的想法投`;
    }
    return `忠臣照區間判斷投票：${which}；${team}在這條路上說不上明顯好或明顯壞，照原本的想法投`;
  }
  if (r.vote) {
    return r.bold !== null
      ? `忠臣照區間判斷投票：${which}；${team}只有在${intervalSideText(obs, P.group, r.bold.side)}時${r.bold.certain ? '一定' : '幾乎一定'}有壞人，兩條路一起看比守住兩條路的隊可靠得多，所以同意`
      : `忠臣照區間判斷投票：${which}；${team}不管走哪條路都還可能乾淨，在這條路上和它自己會派的隊差不多，所以同意`;
  }
  return `忠臣照區間判斷投票：${which}；${rejectWhy(obs, r, team)}，所以反對`;
}

/** 讀法為什麼反對這一隊：帶了誰（確定是壞人的、不管走哪條路都要避開的），或哪一條路上會失敗。 */
function rejectWhy(obs: PlayerObservation, r: LoyalIntervalVoteRead, team: string): string {
  const ids = obs.proposedTeam ?? [];
  const dirty = '，這隊在比較重的那條路上也明顯比較髒';
  if (r.proven.length > 0) return `${team}帶了已經確定是壞人的${intervalSeats(obs, r.proven)}${dirty}`;
  if (r.breach) return `${team}照鐵邏輯是好人不會派的隊${dirty}`;
  const avoid = ids.filter((id) => !r.view.clear([id]));
  if (avoid.length > 0) {
    const groups = r.view.invariants.filter((b) => b.dir === 'atLeast' && avoid.some((id) => b.seats.includes(id)));
    return `隊上的${intervalSeats(obs, avoid)}不管走哪條路都比較可疑${groups.length > 0 ? `（${groups.map((b) => intervalBoundText(obs, b)).join('、')}）` : ''}${dirty}`;
  }
  // 沒守住的是哪一條路（`IntervalView.safe`：那條路上的乾淨不到 `INTERVAL_SAFE_CLEAN`）。
  const clean = r.view.cleanIn(ids);
  const lost = (['low', 'high'] as const).filter((_, j) => clean[j] < INTERVAL_SAFE_CLEAN);
  const sure = clean.every((c) => c >= INTERVAL_SAFE_CLEAN || c <= 1e-9) ? '一定' : '幾乎一定';
  if (lost.includes(r.side)) return `${team}在${lost.length > 1 ? '兩條路' : '這條路'}上${sure}有壞人`;
  return `${team}在${intervalSideText(obs, r.view.primary!.group, lost[0])}時${sure}有壞人${dirty}`;
}
