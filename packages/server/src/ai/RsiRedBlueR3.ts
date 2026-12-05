/**
 * 紅藍互相剝削第 3 輪（`docs/ai/rsi/redblue/ibr.md`「第 3 輪」、文獻對照 `docs/ai/rsi/PAPERS.md`）的新候選開關。全部預設關；關的時候不呼叫、不抽亂數。
 * 混合比例都照座位、局、第幾次提議、隊的雜湊決定（同一局可以成對比較）。
 *
 * 真人模仿（`HumanMimic.ts` 的表，真人十人局前一半擬合、後一半樣本外驗證 `docs/ai/rsi/redblue/human_mimic.md`）：
 *   - `humanRedVoteRB` = p：紅方的票以比例 p 改成照真人紅方在同一情境的分布抽（贊成機率）；
 *   - `humanBlueVoteRB` = p：藍方（`humanBlueVoteRolesRB` 位元：1 忠臣、2 派西、4 梅林；0 = 3）的票以比例 p 照真人同一角色、同一情境抽；
 *   - `humanRedCardRB` = p：紅方單獨在任務上（隊上沒有其他相認的紅）、兩方都沒聽牌時，出牌以比例 p 照真人同一情境抽。
 * 百科（`docs/avalon-wiki`）：
 *   - `redBlueHabitRB` = p：〈紅方基礎原則〉「外白與人設」——紅方的票和自己玩好人時一致：以比例 p 照真人**忠臣**在同一個公開情境的分布抽；
 *   - `noWhiteBeforeLeadRB` = p：〈外白 - 為什麼不該亂開〉「實戰常見錯誤：自己有派票回合時開外白」——不在隊上、本來要外白、這一局之後還會輪到自己派 → 以比例 p 改投反對（兩方都可以用）。
 * 文獻：
 *   - `merlinPivotalRB` = θ（Farrell & Gibbons 1989 兩個聽眾的廉價訊息、Crawford & Sobel 1982 分割均衡）：梅林的異常票（內黑、外白＝有資訊的票）
 *     只在這一票關鍵（其他人的贊成數剛好卡在過半的邊上；其他人的贊成機率照真人表＋梅林的視角）的機率 ≥ θ 時才投；不關鍵 → 投正常票。任一方聽牌時不動。
 *   - `redPublicVoteRB` = κ 位元（Brown et al. 2020 ReBeL 的公開信念狀態）：紅方投票前算這一票讓「公開視角認為我是紅」跳多少
 *     （真人表：log2 P(這一票 | 紅, 公開情境) − log2 P(這一票 | 藍, 公開情境)）；超過 κ、另一個選擇跳得比較少、兩方都沒聽牌 → 換。
 *   - `redPublicCardRB` = τ：紅方單獨在任務上、兩方都沒聽牌、本來要出失敗：出失敗後公開視角給我的 P(紅) ≥ τ → 出成功（藏）。
 * 硬規則一律不碰：A0、A1、INV-Q2（聽牌時不動）、藍方不出失敗（出牌開關只給紅方）、旁觀規則（改成贊成時要過 `observerVoteBreach`）、
 * 藍方的投票閘門（改成贊成時要過 `goodVoteGate`＋自己的投票規則；梅林不贊成有看得到的紅的隊，除非他在隊上＝正常票內白）。
 */
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { bayesOptionsOf, bayesTeamClean } from './belief/BayesBelief';
import { leaderSelfApproveReason } from './GoodLeadConsistent';
import { leadsLaterThisRound } from './BlueRound38';
import { publicView93 } from './Round93';
import { cardCtxOf, cardKeys, groupOf, pApprove, pApprovePublic, pFail, pivotalProb, scoreOf, tierCells, topTables, voteCtxOf, voteKeys } from './HumanMimic';

/** 診斷計數（研究腳本用；不影響決策）。 */
export const rsiR3Stats = {
  humanRed: 0, humanBlue: 0, humanCard: 0, habit: 0, noWhite: 0, pivotalSilent: 0, publicVote: 0, publicCard: 0,
  topCell: 0, bottomGuard: 0, secondOrder: 0,
  /** 梅林／派西學忠臣：已經在忠臣可行集裡（不動）／換成可行的那個／可行的那個過不了閘門，只好偏離（站長 12/05：偏離要記）。 */
  withinKept: 0, withinFlip: 0, withinDeviate: 0,
};

export function hashR3(key: string): number {
  let h = 0x811c9dc5;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995) >>> 0; h = (h ^ (h >>> 15)) >>> 0; // `^` 會變回有號整數：一定要 >>> 0，不然一半是負的
  return (h % 100000) / 100000;
}

export const R3_VOTE_KEYS = ['humanRedVoteRB', 'humanBlueVoteRB', 'redBlueHabitRB', 'noWhiteBeforeLeadRB', 'merlinPivotalRB', 'redPublicVoteRB',
  'topTierCellRB', 'bottomTierGuardRB', 'merlinWithinLoyalRB', 'percivalWithinLoyalRB', 'merlinSecondOrderRB'] as const;
export const R3_CARD_KEYS = ['humanRedCardRB', 'redPublicCardRB', 'topTierCellRB', 'bottomTierGuardRB'] as const;

/**
 * 「忠臣可行集」的來源：坐在我的位置、只看公開紀錄的忠臣投贊成的機率。可以換（`setLoyalVoteModel`）：
 * 之後共識層（`claude/consensus-layer`：派西／忠臣派票特性交叉堆疊成的共識）算出的忠臣投票分布可以直接接上，`merlinWithinLoyalRB`／
 * `percivalWithinLoyalRB` 不用改。回傳 null = 這個模型沒有意見 → 用預設（真人前 20% 忠臣的表）。
 */
export type LoyalVoteModel = (obs: PlayerObservation) => number | null;
/** 預設：真人前 20% 忠臣的表（`HumanMimicTiers.ts`），同一個公開情境、k = 0。 */
export const topTierLoyalVoteModel: LoyalVoteModel = (obs) => pApprove({ ...voteCtxOf(obs), g: 'L', k: 0 }, topTables());
let loyalVoteModel: LoyalVoteModel = topTierLoyalVoteModel;
/** 換掉忠臣可行集的來源；null = 回到預設。 */
export function setLoyalVoteModel(m: LoyalVoteModel | null): void { loyalVoteModel = m ?? topTierLoyalVoteModel; }

/** 站長 12/05「梅林學忠臣」：坐在我的位置、只看公開紀錄的忠臣投這一票的機率（預設：真人前 20% 忠臣的表）。 */
export function loyalVoteProb(obs: PlayerObservation, vote: boolean): number {
  const p = loyalVoteModel(obs) ?? topTierLoyalVoteModel(obs) ?? 0.5;
  return vote ? p : 1 - p;
}

export function r3VoteOn(t: Readonly<Partial<AgentTuning>>): boolean { return R3_VOTE_KEYS.some((k) => ((t[k] as number | undefined) ?? 0) > 0); }
export function r3CardOn(t: Readonly<Partial<AgentTuning>>): boolean { return R3_CARD_KEYS.some((k) => ((t[k] as number | undefined) ?? 0) > 0); }

export interface R3VoteHooks {
  /** 紅方這一票被硬規則綁住（自己的提議、聽牌、莫德雷德單獨在隊上、奧伯倫、紅方湖宣告）→ 不改。 */
  redHard: boolean;
  /** 藍方改成贊成時要過的閘門（呼叫端：`goodVoteGate`＋自己的投票規則＋梅林／派西的規則）。 */
  blueApproveOk: () => boolean;
  /** 改成贊成時要過的旁觀規則（所有角色）。 */
  observerOk: () => boolean;
}

const teamKey = (obs: PlayerObservation): string => (obs.proposedTeam ?? []).join(',');
const keyOf = (tag: string, obs: PlayerObservation): string => `${tag}|${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${teamKey(obs)}`;
const matchPoint = (obs: PlayerObservation): boolean => { const s = scoreOf(obs); return s.fails >= 2 || s.succ >= 2; };

/** 公開情境下，這一票讓「公開視角認為我是紅」跳幾位元（真人表）。 */
export function publicJumpBits(obs: PlayerObservation, vote: boolean): number {
  const c = voteCtxOf(obs);
  const pub = { on: c.on, round: c.round, attempt: c.attempt, fails: c.fails, succ: c.succ };
  const pr = pApprovePublic('R', pub);
  const pb = pApprovePublic('B', pub);
  return vote ? Math.log2(pr / pb) : Math.log2((1 - pr) / (1 - pb));
}

/** 這一票要不要改（null = 不改）。只在投票、非強制、自己不是隊長時；`vote` = 引擎原本的票。 */
export function r3Vote(t: Readonly<AgentTuning>, obs: PlayerObservation, vote: boolean, h: R3VoteHooks): { vote: boolean; why: string } | null {
  if (obs.gamePhase !== 'team_vote' || (obs.failCount ?? 0) >= 4 || obs.currentLeader === obs.myPlayerId) return null;
  if (leaderSelfApproveReason(t, obs)) return null;
  const red = obs.myTeam === 'evil';
  if (red && h.redHard) return null;
  const team = obs.proposedTeam ?? [];
  const on = team.includes(obs.myPlayerId);
  const accept = (v: boolean, why: string, stat: keyof typeof rsiR3Stats): { vote: boolean; why: string } | null => {
    if (v === vote) return null;
    if (v && (!h.observerOk() || (!red && !h.blueApproveOk()))) return null;
    rsiR3Stats[stat]++;
    return { vote: v, why };
  };
  // 梅林：不關鍵的時候不放資訊（異常票 → 正常票）。
  const theta = t.merlinPivotalRB ?? 0;
  if (theta > 0 && obs.myRole === 'merlin' && !matchPoint(obs) && ((on && !vote) || (!on && vote))) {
    const pv = pivotalProb(obs);
    if (pv < theta) {
      const r = accept(on, `merlin: this vote is not pivotal (P=${pv.toFixed(2)} < ${theta}); normal vote (RSI r3, two-audience cheap talk)`, 'pivotalSilent');
      if (r) return r;
    }
  }
  // 梅林／派西學忠臣（站長 12/05）：只在「忠臣也投得出來」的票（真人前 20% 忠臣在同一個公開情境投這一票的機率 ≥ ε）裡選；
  // 引擎的票不在可行集、另一票在 → 換；另一票過不了閘門 → 照原本（偏離，記下來）。
  const eps = obs.myRole === 'merlin' ? (t.merlinWithinLoyalRB ?? 0) : obs.myRole === 'percival' ? (t.percivalWithinLoyalRB ?? 0) : 0;
  if (eps > 0 && !matchPoint(obs)) {
    if (loyalVoteProb(obs, vote) >= eps) rsiR3Stats.withinKept++;
    else if (loyalVoteProb(obs, !vote) >= eps) {
      const r = accept(!vote, `${obs.myRole} within the loyal set: a loyal casts this vote with P=${loyalVoteProb(obs, vote).toFixed(3)} < ${eps} (owner 12/05; RSI r3)`, 'withinFlip');
      if (r) return r;
      rsiR3Stats.withinDeviate++;
    } else rsiR3Stats.withinDeviate++;
  }
  // 梅林的二階檢查（ReCon，Wang et al. 2023「如果我這樣做，別人會怎麼想」）：刺客讀這一票，梅林比忠臣多幾位元
  // （真人表：log2 P(這一票 | 梅林, 情境) − log2 P(這一票 | 忠臣, 公開情境)）；> κ、另一票讀起來比較不像梅林、這一票不太關鍵（P < 0.25）→ 換。
  const k2 = t.merlinSecondOrderRB ?? 0;
  if (k2 > 0 && obs.myRole === 'merlin' && !matchPoint(obs)) {
    const c = voteCtxOf(obs);
    const pm = pApprove(c); const pl = pApprove({ ...c, g: 'L', k: 0 });
    const j = (v: boolean): number => (v ? Math.log2(pm / pl) : Math.log2((1 - pm) / (1 - pl)));
    if (j(vote) > k2 && j(!vote) < j(vote) && pivotalProb(obs) < 0.25) {
      const r = accept(!vote, `merlin second-order: the assassin reads this vote ${j(vote).toFixed(2)} bits toward Merlin (> ${k2}); the other ${j(!vote).toFixed(2)} (ReCon; RSI r3)`, 'secondOrder');
      if (r) return r;
    }
  }
  // 真人三層（站長 12/05）：前 20% 顯著比中間 60% 好的格 → 以比例照前 20% 抽；後 20% 顯著比中間 60% 差的格、引擎剛好做後 20% 多做的那個 → 以比例換。
  const vKey = voteKeys(voteCtxOf(obs))[2];
  const pTop = t.topTierCellRB ?? 0;
  if (pTop > 0 && !matchPoint(obs) && tierCells().good.includes(vKey) && hashR3(keyOf('tt', obs)) < pTop) {
    const q = pApprove(voteCtxOf(obs), topTables());
    const r = accept(hashR3(keyOf('tts', obs)) < q, `top-20% human vote in ${vKey} (P(approve)=${q.toFixed(2)}; RSI r3 tiers)`, 'topCell');
    if (r) return r;
  }
  const pBad = t.bottomTierGuardRB ?? 0;
  const bad = tierCells().bad.find(([k]) => k === vKey);
  if (pBad > 0 && bad && !matchPoint(obs)) {
    const abnormal = on ? !vote : vote;
    if ((bad[1] === 1) === abnormal && hashR3(keyOf('bg', obs)) < pBad) {
      const r = accept(!vote, `avoid the bottom-20% pattern in ${vKey} (RSI r3 tiers)`, 'bottomGuard');
      if (r) return r;
    }
  }
  if (!red) {
    const p = t.humanBlueVoteRB ?? 0;
    const roles = (t.humanBlueVoteRolesRB ?? 0) || 3;
    const bit = obs.myRole === 'loyal' ? 1 : obs.myRole === 'percival' ? 2 : obs.myRole === 'merlin' ? 4 : 0;
    if (p > 0 && (roles & bit) !== 0 && hashR3(keyOf('hb', obs)) < p) {
      const q = pApprove(voteCtxOf(obs));
      const r = accept(hashR3(keyOf('hbs', obs)) < q, `human ${obs.myRole} vote (P(approve)=${q.toFixed(2)}; RSI r3)`, 'humanBlue');
      if (r) return r;
    }
  } else {
    const p = t.humanRedVoteRB ?? 0;
    if (p > 0 && hashR3(keyOf('hr', obs)) < p) {
      const q = pApprove(voteCtxOf(obs));
      const r = accept(hashR3(keyOf('hrs', obs)) < q, `human red vote (P(approve)=${q.toFixed(2)}; RSI r3)`, 'humanRed');
      if (r) return r;
    }
    const ph = t.redBlueHabitRB ?? 0;
    if (ph > 0 && !matchPoint(obs) && hashR3(keyOf('rh', obs)) < ph) {
      const q = pApprove(voteCtxOf(obs, team, 'L'));
      const r = accept(hashR3(keyOf('rhs', obs)) < q, `red votes as a loyal would (P(approve)=${q.toFixed(2)}; wiki 外白與人設; RSI r3)`, 'habit');
      if (r) return r;
    }
    const kappa = t.redPublicVoteRB ?? 0;
    if (kappa > 0 && !matchPoint(obs)) {
      const cur = publicJumpBits(obs, vote);
      const alt = publicJumpBits(obs, !vote);
      if (cur > kappa && alt < cur) {
        const r = accept(!vote, `red: this vote moves the public belief ${cur.toFixed(2)} bits toward red (> ${kappa}); the other ${alt.toFixed(2)} (RSI r3, public belief state)`, 'publicVote');
        if (r) return r;
      }
    }
  }
  const pw = t.noWhiteBeforeLeadRB ?? 0;
  if (pw > 0 && !on && vote && leadsLaterThisRound(obs) && hashR3(keyOf('nw', obs)) < pw) {
    const r = accept(false, 'no outer white: I lead later this round (wiki 外白常見錯誤; RSI r3)', 'noWhite');
    if (r) return r;
  }
  return null;
}

/** 公開視角（一個不在隊上、不是我的座位當旁觀者）在這支隊出一張失敗之後給我的 P(紅)。算不出來 → null。 */
export function publicRedAfterFail(t: Readonly<AgentTuning>, obs: PlayerObservation): number | null {
  const team = obs.proposedTeam ?? [];
  const watcher = obs.allPlayerIds.find((id) => id !== obs.myPlayerId && !team.includes(id) && !(obs.knownEvils ?? []).includes(id))
    ?? obs.allPlayerIds.find((id) => id !== obs.myPlayerId && !team.includes(id));
  if (!watcher) return null;
  const view = { ...publicView93(obs), myPlayerId: watcher } as PlayerObservation;
  const opts = bayesOptionsOf(t);
  const cMe = bayesTeamClean(view, [obs.myPlayerId], opts);
  const cTeam = bayesTeamClean(view, team, opts);
  if (cMe === null || cTeam === null || cTeam >= 0.999) return null;
  return Math.min(1, (1 - cMe) / (1 - cTeam));
}

/** 紅方出牌要不要改（null = 不改）：只有單獨在任務上（隊上沒有其他相認的紅）、兩方都沒聽牌。 */
export function r3Card(t: Readonly<AgentTuning>, obs: PlayerObservation, card: 'success' | 'fail'): { card: 'success' | 'fail'; why: string } | null {
  if (obs.myTeam !== 'evil' || obs.gamePhase !== 'quest_vote' || matchPoint(obs)) return null;
  const team = obs.proposedTeam ?? [];
  if (!team.includes(obs.myPlayerId) || team.some((id) => id !== obs.myPlayerId && (obs.knownEvils ?? []).includes(id))) return null;
  const tau = t.redPublicCardRB ?? 0;
  if (tau > 0 && card === 'fail') {
    const post = publicRedAfterFail(t, obs);
    if (post !== null && post >= tau) { rsiR3Stats.publicCard++; return { card: 'success', why: `red: a fail here leaves me publicly red (P=${post.toFixed(2)} ≥ ${tau}); hide (RSI r3, public belief state)` }; }
  }
  const key = `${obs.myPlayerId}|${obs.currentRound ?? 1}|${team.join(',')}`;
  const cKey = cardKeys(cardCtxOf(obs))[1];
  const pTop = t.topTierCellRB ?? 0;
  if (pTop > 0 && tierCells().good.includes(cKey) && hashR3(`tc|${key}`) < pTop) {
    const q = pFail(cardCtxOf(obs), topTables());
    const c: 'success' | 'fail' = hashR3(`tcs|${key}`) < q ? 'fail' : 'success';
    if (c !== card) { rsiR3Stats.topCell++; return { card: c, why: `top-20% human card in ${cKey} (P(fail)=${q.toFixed(2)}; RSI r3 tiers)` }; }
  }
  const bad = tierCells().bad.find(([k]) => k === cKey);
  if ((t.bottomTierGuardRB ?? 0) > 0 && bad && (bad[1] === 1) === (card === 'fail') && hashR3(`bc|${key}`) < (t.bottomTierGuardRB ?? 0)) {
    rsiR3Stats.bottomGuard++;
    return { card: card === 'fail' ? 'success' : 'fail', why: `avoid the bottom-20% card pattern in ${cKey} (RSI r3 tiers)` };
  }
  const p = t.humanRedCardRB ?? 0;
  if (p > 0 && hashR3(`hc|${key}`) < p) {
    const q = pFail(cardCtxOf(obs));
    const c: 'success' | 'fail' = hashR3(`hcs|${key}`) < q ? 'fail' : 'success';
    if (c !== card) { rsiR3Stats.humanCard++; return { card: c, why: `human red card (P(fail)=${q.toFixed(2)}; RSI r3)` }; }
  }
  return null;
}

export { groupOf };
