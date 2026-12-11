/**
 * 忠臣視角的資訊流（`AgentTuning.loyalFlowView`；Edward 2026-12-11 忠臣 Spot 2、Spot 3、第 53 回合 Q1；`docs/ai/LOYAL_VIEW.md`）：
 * 「想法思維邏輯要先對」——每一次提議都當成對前面提議的回應來讀，在每個世界（紅方集合）加對數權重 Σ 強度 × 特徵。
 * 讀法照百科（docs/avalon-wiki，以下〈頁〉§節）：
 *   - 〈入門行動方針〉§根本性原則：任務結果 > 湖中 > 派票＋黑白球。這一層只讀派票與黑白球，疊在已經讀過任務、湖中的後驗上（不覆蓋它們），
 *     而且只讀第 1–`maxRound` 局（之後任務、湖中的資訊夠多）。
 *   - 〈換位思考〉§二、讀別人：四個步驟（「派票要連續讀，不要把每次派票當成獨立事件」；逐一代入身分、刪掉說不通的）＋〈角色/忠臣_雜魚_平民.md〉
 *     §派一個人時，要不要參考他的派票（每一家都把前面所有人的派票納入）：每一次提議只用它之前的紀錄去讀。
 *   - 〈視角與區間派票法〉§視角、§區間派票法：觀察者自己的提議只當作被回應的對象；我知道自己是藍（帶入自己的好人身分去讀，Q1 原話）。
 *
 * 舊的讀法（派隊概似表、隊長視角 viewpoint53）把「很多人選過 = 被背書」當成乾淨，也把「這一步不像忠臣」約掉了。這裡補的看法：
 *   1. rat（隊長合理度）：同一個座位、同樣的公開紀錄，忠臣隊長會不會這樣派（`Round50` 的不合理度 d，nats）→ 隊長紅。
 *      〈延伸與修正〉§三、分類與反饋〈合理性 vs 能力〉＋〈能力者〉§能力派票（給出場上當下跟不上的資訊）＋〈能力者〉§能力者（十人局能力者六位、四位是壞人）。
 *   2. 提議是回應（〈延伸與修正〉§一、延伸、修正與尊重：反對＝修正、尊重、認同＝延伸）：
 *      - recip（不認派自己的人、轉去認對面的資訊；A、O、B 三次提議在同一局——中間出過任務就照任務結果讀，〈入門行動方針〉§根本性原則）：B 坐過 A 的隊；之後 O 派了和 A 的隊完全不重疊的隊（O 反對 A）；B 當隊長不帶 A，卻帶 O 的隊上的人
 *        → B 紅（照「這一桌別人有同樣機會時多常這樣做」打折：一直這樣 = 沒資訊）；recipVictim：B 紅的世界裡 A 偏藍（紅方不會這樣對隊友）。
 *        「3 不認派了自己的 1，卻抄 2 的 9」。〈延伸與修正〉§一〈修正〉（修正通常代表認為 A 或 A 派的人有壞）、〈思考原理〉§一致性。
 *      - copy（抄 = 連坐，不是背書）：recip 抄過來的人、疊上去的人 X → 隊長、X 一起紅的世界加重（抵掉「很多人選過 = 乾淨」）。
 *      - stack（疊）：L 帶的人在同一局已經被兩個以上別的隊長選過 → L 紅（一次提議算一次；照這一桌別人有同樣機會時多常疊打折）。「4 疊 9」。
 *        〈角色/忠臣_雜魚_平民.md〉§票多的人與不要無腦疊票（票多第一局效果很小、無腦疊票不好）＋〈視角與區間派票法〉§邏輯互斥的區間（被紅方疊票的是紅方隊友）。
 *      - snub（整隊不認）：B 坐過 A 的隊（同一局），B 的隊上一個 A 的隊員都沒有 → A、B 一紅一藍的世界加重（照這一桌多常整隊不認打折）。
 *      - keep（帶回 A 的人）：B 坐過 A 的隊、B 的隊上有 A 的隊員 → A、B 同一邊（照這一桌多常整隊不認：大家都整隊不認時帶回才有資訊）。
 *      - oppose（反對）：D 派的隊和同一局更早 A 的隊完全不重疊 → D、A 一紅一藍（我是藍：前面的隊長至少一個不是忠臣，反對是在放資訊；照這一桌多常完全不重疊打折）。
 *        〈延伸與修正〉§一〈3 家對「1AB、2CD」之後的解讀與反饋〉（1、2 的選擇完全不重複＝反對）、〈視角與區間派票法〉§邏輯互斥的區間
 *        （1、2 都相認壞不可能「都」帶隊友）；常態對立 = 沒資訊（Edward 2026-12-11：用這一桌的比例量）。
 *   3. 白球（〈為什麼不該亂開場外白球〉§場外白球的意義、§所謂「亂開」；〈黑白球投票〉§三、外白〈藍方〉：外白 = 贊成整個組合、反對目前的尾派）：
 *      - hostile：隊外白一支沒有我的隊 → 對我有敵意。
 *      - hostileOther（時序，同一局）：Y 先對沒有我的隊開白；之後 X 對有我、沒有 Y 的隊開白 → X 的白球是對 Y 有敵意（X 紅、Y 藍；一次白球的敵意總量 1，
 *        平分給被排除的 Y）。「3 派過 5，8 的白反而是對 0」
 *      - whiteRecip（同一局）：X 坐過 A 的隊，之後隊外白一支不帶 A、帶了 A 的反對者的人的隊 → X 紅。「9 突然外白」。
 *        〈能力者〉§資訊與邏輯一致性（壞人能力者前後不一：派了 0，下一家外灑時馬上外白沒有 0 的組合）。
 *      - pushedFail：隊外白一支後來出任務失敗的隊（〈入門行動方針〉§任務結果是遊戲目標，也是具體事實）。
 *   4. leaderOff（外灑洗人）：隊長自己不上、隊上也沒有我 → 隊長很可疑。「正常 5 家尾派被洗掉本來就不可能去認外灑洗人的 4」。
 *      〈外灑相關討論〉§外灑的動機或原因（嘗試改變尾派）：這一局後面還輪得到我派時權重 1（洗掉我的尾派），否則 0.5；
 *      第 1 局第 1 次不算（〈延伸與修正〉§三〈假設 1 家派常見的開局〉：1-1 沒有可評估的合理性；百科〈覆盤 - 第一局模擬題〉三、第二場
 *      5 家忠臣仍然可以認 1 的 679 1+ 區間正確）。
 *   5. quick：隊長選了上一次提議（同一局、沒有通過）剛隊外白的人 → 隊長可疑。「8 外白之後 4 馬上選 8」（〈為什麼不該亂開場外白球〉§範例：紅方場外白被抓出隊友）。
 *   6. 延伸與打對立（第 53 回合 Q1，2026-12-11；〈延伸與修正〉§一〈延伸〉〈修正〉）：
 *      - extend／extendLeader：A 的隊被別人（O，B 不在 O 的隊上）完全不重疊地反對過；B 的隊帶了我、帶回 A 的人、一個 O 那邊的人都沒有
 *        → A、B 同一邊；B 偏藍（延伸前面的資訊又帶已知是好人的我）。「4 的 459 完全延伸 1 的資訊，3、2 都不信 → 合理」
 *      - extendReject：延伸的 B 的隊上一個隊員都沒有的同一局別人的提議 = B 不信那一隊 → B 藍的世界裡那一隊的隊員偏紅（每一隊總量 1，平分；強度 = extendLeader 的 0.3）。
 *        「不信 3 跟 3 給的資訊，也同樣不信 2 → 670 多壞」（〈視角與區間派票法〉§視角：一個人的視角就是他認定的區間）。
 *      - contra／contraPick：A 的隊單獨空下一個座位 X（X 左右兩家都在 A 的隊上：少見的選法 = A 刻意說 X 偏壞——〈視角與區間派票法〉§區間派票法
 *        切蛋糕）；之後 B 的隊和 A 的隊完全不重疊、卻帶了 X → A、B 一紅一藍；B 紅的世界裡 X 也紅（B 說 X 偏好）。
 *        「1 派 149 = 0 偏壞，2 馬上派 0 = 直接跟 1 打對立」（〈能力者〉§能力者：被察覺是能力者時高機率是壞人）。B 的隊帶了 A 本人時不算（帶 A = 信 A 這個人）。
 *      recip 的「抄過來的人」不含在 O 之前自己當過隊長的人（帶他是在回應他自己的提議，不是信 O；百科〈覆盤 - 第一局模擬題〉三、第二場 4 的 148）。
 * 只讀第 1–`maxRound` 局的非強制提議；兩次提議之間的讀法（recip、stack、snub、oppose、hostileOther、whiteRecip、quick、extend、contra）都只配同一局——
 * 中間出過任務，之後的提議是在讀任務結果（〈入門行動方針〉§根本性原則：任務結果 > 派票）。
 * 觀察者自己的提議只當作被回應的對象（我知道我是藍）：我的提議不算任何人的「反對者」、不當 contra／snub／oppose 的 A；
 * 別人對我的提議開的外白不是任何白球讀法的對象（不算 hostile、hostileOther、whiteRecip、pushedFail，也不讓人變成 hostileOther 的 Y）。
 * 第五輪審查（Codex，2026-12-11）之後的三條共通規則：
 *   - 每一個訊號都照「這一桌別人同樣的機會多常這樣做」打折（`loyalTableWeight`）：每一次機會都這樣做 = 0（習慣沒有資訊；Edward「1 家派 4 很常見、派 9 很少見」）。
 *     外白（hostile、hostileOther、whiteRecip、pushedFail）、leaderOff、quick、extend（含 extendLeader、extendReject）、contra 的空格也照這樣量；比例只用這一局和更早的局；「也這樣做」和計分用同一個資格（延伸要帶我、空格不算空下我）。
 *   - 出過任務的局：那一局的讀法在之後的決定乘 `LOYAL_FLOW_DONE_ROUND_DECAY`（每多一局任務結果再乘一次；〈鐵邏輯_正邏輯_反邏輯〉§最重要的資訊參考依據）。
 *   - 一個選擇只算一次：同一次提議對同一對 (A, B) 的 snub／oppose／contra、keep／extend 只留最強的一個；contra 取代那一對的 oppose（空格只是加強反對）。
 * 沒做的（`docs/ai/LOYAL_VIEW.md` §沒做到的）：Q1 裡 3 的分支推理（「兩種讀法下 346 都不是延伸」→ 推到拇指位置）；「選法有多少見」只用單獨空下一格近似。
 * 這個檔案只做純計算（不 import BayesBelief）；隊長合理度由呼叫端給（`Round50.proposalReads50` 的 d）。
 */
import type { PlayerObservation, VoteRecord } from '../types';
import { missionFailed } from '../missionFacts';

export const LOYAL_FLOW_TERMS = [
  'rat', 'recip', 'recipVictim', 'copy', 'stack', 'snub', 'keep', 'oppose', 'hostile', 'hostileOther', 'whiteRecip', 'pushedFail', 'leaderOff', 'quick',
  'extend', 'extendLeader', 'extendReject', 'contra', 'contraPick',
] as const;
export type LoyalFlowTerm = (typeof LOYAL_FLOW_TERMS)[number];
export type LoyalFlowStrengths = Readonly<Record<LoyalFlowTerm, number>>;

/**
 * Edward 的邏輯值（起點；參考 `flowRead1210.EDWARD_FLOW_1210_LOGIC`：hostile 0.7、hostileOther 0.7、quick 0.9、ingratitude 1.1、opposed 0.3（這裡改成 oppose）、stack 0.6、
 * pushedFail 0.5；新項：rat 每 nat 0.5、recipVictim 0.5、copy 0.6、snub 0.5、keep 0.3、whiteRecip 1.1、leaderOff 1.5）。
 */
export const LOYAL_FLOW_LOGIC: LoyalFlowStrengths = {
  rat: 0.5, recip: 1.1, recipVictim: 0.5, copy: 0.6, stack: 0.6, snub: 0.5, keep: 0.3, oppose: 0.3,
  hostile: 0.7, hostileOther: 0.7, whiteRecip: 1.1, pushedFail: 0.5, leaderOff: 1.5, quick: 0.9,
  extend: 0.6, extendLeader: 0.3, extendReject: 0.3, contra: 0.7, contraPick: 0.5,
};

/** 現在用的強度：= `LOYAL_FLOW_LOGIC`（Edward 的邏輯值就過了三題 Edward 的排序，沒有再調；`docs/ai/LOYAL_VIEW.md`）。 */
export const LOYAL_FLOW_VIEW: LoyalFlowStrengths = { ...LOYAL_FLOW_LOGIC };

/**
 * 「這一桌多常這樣做」：先驗比例 r0（桌上還沒有別的同樣機會時，這個選擇有多常見）、先驗份量 a（機會少時的收縮）。
 * 每一個訊號都照這一桌的比例打折（Edward 2026-12-11：「1 家派 4 很常見、派 9 很少見」；常態 = 沒資訊）——見 `loyalTableWeight`。
 * r0 是起點（邏輯值，沒有為了過題調）：外白、外灑在真人桌少見；單獨空下一格、延伸比較常見。
 */
export const LOYAL_FLOW_TABLE_PRIOR = {
  recip: { r0: 0.25, a: 2 }, stack: { r0: 0.25, a: 2 }, snub: { r0: 0.5, a: 2 }, oppose: { r0: 0.5, a: 2 },
  white: { r0: 0.2, a: 2 }, leaderOff: { r0: 0.15, a: 2 }, quick: { r0: 0.3, a: 2 }, extend: { r0: 0.4, a: 2 }, gap: { r0: 0.4, a: 2 },
} as const;

/**
 * 已經出過任務的那一局，之後的決定裡它的派票讀法乘這個數（每多一局出過任務的結果再乘一次）。
 * 〈鐵邏輯_正邏輯_反邏輯〉§最重要的資訊參考依據：任務結果 > 湖中 > 派票＋黑白球——任務結果出來之後，那一局的派票讀法讓位給任務結果（不是馬上歸零：
 * Edward 的 Spot 3 在 2-1 仍讀 1-4 的外灑和外白）。pushedFail 本身就是任務結果的讀法，不乘。
 */
export const LOYAL_FLOW_DONE_ROUND_DECAY = 0.5;

/**
 * 「這一桌多常這樣做」的權重（這一個選擇的資訊量 ∈ [0, 1]）：別人同樣的機會 n 次、其中 hits 次也這樣做。
 * - 桌上還沒有別的機會（n = 0）→ 1 − r0（先驗：這個選擇本來有多少見）。
 * - 否則 = 沒這樣做的比例 (n − hits)／n，再乘收縮 (n + a(1 − r0))／(n + a)（機會少時不全信那幾次）。
 * 每一次機會都這樣做（hits = n ≥ 1）→ 0：常態、習慣性的打法沒有資訊（沒有平滑留下的正殘差）。
 */
export function loyalTableWeight(hits: number, n: number, prior: { r0: number; a: number }): number {
  if (n <= 0) return 1 - prior.r0;
  const miss = Math.max(0, n - hits);
  return (miss / n) * ((n + prior.a * (1 - prior.r0)) / (n + prior.a));
}

export interface LoyalFlowViewCfg {
  /** 階段位元：1 = 挑隊、2 = 投票；4 = 派西也讀（沒有 4 只有忠臣）。 */
  phases: number;
  /** 讀第 1–maxRound 局的提議。 */
  maxRound: number;
  /** 強度（沒給 = `LOYAL_FLOW_VIEW`）。 */
  strengths?: LoyalFlowStrengths;
}

/**
 * 這個座位在不在開關的範圍裡（藍方忠臣，位元 4 再加派西；10 人局；公開忠臣視角、紅方看忠臣視角都不動），不看階段。
 * `BayesBelief` 的 ownView 只讀第 1 局也用這一條（範圍外的座位：派西〔沒有位元 4〕、梅林、紅方、非 10 人局照舊）。
 */
export function loyalFlowSeatApplies(cfg: LoyalFlowViewCfg | undefined, obs: PlayerObservation): boolean {
  if (!cfg || !((cfg.phases & 3) > 0)) return false;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good' || obs.myTeam !== 'good' || obs.redLoyalView === true || obs.publicLoyalView === true) return false;
  if (!(obs.myRole === 'loyal' || ((cfg.phases & 4) !== 0 && obs.myRole === 'percival'))) return false;
  return (obs.allPlayerIds ?? []).length === 10;
}

/**
 * ownView 只讀第 1 局（`BayesOptions.ownView.loyalMaxRound`）用不用在這個決定：座位在範圍裡，而且這個階段的位元沒有關掉
 * （位元 2 只開投票時，挑隊照舊每局都讀 ownView；挑隊、投票以外的階段照座位）。
 */
export function loyalFlowOwnViewApplies(cfg: LoyalFlowViewCfg | undefined, obs: PlayerObservation): boolean {
  if (!cfg || !loyalFlowSeatApplies(cfg, obs)) return false;
  if (obs.gamePhase === 'team_select') return (cfg.phases & 1) !== 0;
  if (obs.gamePhase === 'team_vote') return (cfg.phases & 2) !== 0;
  return true;
}

/**
 * 這個決定要不要讀：座位在範圍裡、而且是開著的階段。投票（位元 2）時只讀已經投完的提議——待投的那一支由投票的讀法（`BlueRound`／tail 白球那幾層）處理，
 * 這一層讀的是「到目前為止的提議怎麼互相回應」（刻意的，不是漏掉）。
 */
export function loyalFlowViewApplies(cfg: LoyalFlowViewCfg | undefined, obs: PlayerObservation): boolean {
  if (!cfg || !loyalFlowSeatApplies(cfg, obs)) return false;
  const bit = obs.gamePhase === 'team_select' ? 1 : obs.gamePhase === 'team_vote' ? 2 : 0;
  return (cfg.phases & bit) !== 0;
}

/** 一個訊號：a（紅 = aRed）且（有 b 時）b（紅 = bRed）的世界加 強度[term] × w。xor：a、b 一紅一藍。 */
export interface LoyalFlowItem {
  term: LoyalFlowTerm;
  a: string;
  b?: string;
  /** 'red'：a 紅（有 b 時 b 也紅）；'redBlue'：a 紅、b 藍；'xor'：一紅一藍。 */
  mode: 'red' | 'redBlue' | 'xor';
  w: number;
  /** 說明（座位、哪一次提議）。 */
  why: string;
  /** 這個讀法屬於第幾局的提議（出過任務的局照 `LOYAL_FLOW_DONE_ROUND_DECAY` 衰減，已經乘進 w）。 */
  round?: number;
}

const outsideWhites = (v: VoteRecord): string[] =>
  Object.entries(v.votes ?? {}).filter(([id, yes]) => yes && id !== v.leader && !v.team.includes(id)).map(([id]) => id);
const tag = (v: VoteRecord): string => `${v.round}-${v.attempt}`;

/** 讀進來的提議：第 1–maxRound 局、非強制。 */
export function loyalFlowRecords(obs: PlayerObservation, maxRound: number): VoteRecord[] {
  return (obs.voteHistory ?? []).filter((v) => v.round <= maxRound && v.attempt < 5 && Array.isArray(v.team) && v.team.length > 0);
}

/**
 * 和世界無關的訊號清單。`ratD`：`voteHistory` 每一筆的隊長不合理度（nats；null = 沒有）——和 `obs.voteHistory` 同一個索引。
 * `strengths`：同一個選擇被兩條規則讀到時挑比較強的那一個（一個選擇只算一次），以及 contra 取代 oppose 時的組合（oppose ＋ 空格的加強）；其他權重不含強度。
 */
export function loyalFlowItems(
  obs: PlayerObservation,
  maxRound: number,
  ratD?: readonly (number | null)[],
  strengths: LoyalFlowStrengths = LOYAL_FLOW_VIEW,
): LoyalFlowItem[] {
  const me = obs.myPlayerId;
  const all = obs.voteHistory ?? [];
  const vh = loyalFlowRecords(obs, maxRound);
  const out: LoyalFlowItem[] = [];
  if (vh.length === 0) return out;
  const failedRound = new Set((obs.questHistory ?? []).filter(missionFailed).map((q) => q.round));
  const disjoint = (a: readonly string[], b: readonly string[]): boolean => !a.some((id) => b.includes(id));
  const P = LOYAL_FLOW_TABLE_PRIOR;
  /**
   * 「這一桌多常這樣做」：opps 是所有同樣的機會（含這一次），same(x) = 和這一次是同一個選擇（不算進比例）；只用這一局和更早的局的機會
   * （第 2 局的機會不回頭改第 1 局的讀法——讀第 1 局時還沒有第 2 局）。
   */
  const tableW = <T extends { round: number; hit: boolean }>(opps: readonly T[], round: number, same: (x: T) => boolean, prior: { r0: number; a: number }): number => {
    const others = opps.filter((x) => x.round <= round && !same(x));
    return loyalTableWeight(others.filter((x) => x.hit).length, others.length, prior);
  };

  // 1. 隊長合理度。
  if (ratD) {
    all.forEach((v, i) => {
      if (v.leader === me || v.round > maxRound || v.attempt >= 5) return;
      const d = ratD[i];
      if (d !== null && d !== undefined && d > 0) out.push({ term: 'rat', a: v.leader, mode: 'red', w: d, why: `${tag(v)} ${v.leader} d=${d.toFixed(2)}`, round: v.round });
    });
  }

  // 2a. recip：機會與違反（給「這一桌多常這樣做」用）。
  type Recip = { j: number; B: string; A: string; copied: string[] };
  const recipOpp: { j: number; B: string; round: number; hit: boolean; viol: Recip | null }[] = [];
  vh.forEach((vb, j) => {
    const B = vb.leader;
    if (B === me) return;
    let opp = false;
    let viol: Recip | null = null;
    for (let i = 0; i < j && !viol; i++) {
      const va = vh[i];
      const A = va.leader;
      if (A === B || !va.team.includes(B) || va.round !== vb.round) continue;
      for (let o = i + 1; o < j && !viol; o++) {
        const vo = vh[o];
        // 我（已知是好人）派的隊不算「A 的反對者」：讀我自己的提議永遠不是敵意（〈視角與區間派票法〉§視角：帶入自己的好人身分）。
        if (vo.leader === A || vo.leader === B || vo.leader === me || vo.round !== vb.round || !disjoint(vo.team, va.team)) continue;
        opp = true;
        if (vb.team.includes(A)) continue;
        // 抄過來的人不含「在 O 之前自己當過隊長的人」：帶一個更早的隊長是在回應他自己的那一次提議（〈換位思考〉§二、讀別人：派票要連續讀），
        // 不是在信 O 的資訊（百科〈覆盤 - 第一局模擬題〉三、第二場：4 的 148 帶 1 是「1 是好人、但 1 派得全錯」，不是抄 3 的 169）。
        const earlierLeaders = new Set(vh.slice(0, o).filter((q) => q.round === vb.round).map((q) => q.leader));
        const copied = vo.team.filter((id) => id !== B && id !== me && !earlierLeaders.has(id) && vb.team.includes(id));
        if (copied.length > 0) viol = { j, B, A, copied };
      }
    }
    if (opp) recipOpp.push({ j, B, round: vb.round, hit: viol !== null, viol });
  });
  const recipW = new Map<number, number>();
  for (const r of recipOpp) {
    if (!r.viol) continue;
    const f = tableW(recipOpp, r.round, (x) => x.B === r.B, P.recip);
    recipW.set(r.j, f);
    const v = vh[r.j];
    out.push({ term: 'recip', a: r.B, mode: 'red', w: f, why: `${tag(v)} ${r.B} 不認 ${r.viol.A}、抄 ${r.viol.copied.join(',')}（權重 ${f.toFixed(2)}）`, round: r.round });
    if (r.viol.A !== me) out.push({ term: 'recipVictim', a: r.B, b: r.viol.A, mode: 'redBlue', w: f, why: `${tag(v)} ${r.B} 紅 → ${r.viol.A} 偏藍`, round: r.round });
  }

  // 2b. copy / stack：抄對面的人（recip 抄過來的）、疊（同一局已經被兩個以上別的隊長選過的人）→ 隊長和那個人一起紅（抵掉「很多人選過 = 乾淨」）。
  // copy 用和 recip／stack 同樣照這一桌打折的權重；同一次提議、同一個人只算一次（recip 和 stack 都抓到時取大的）。
  const copyOf = new Map<string, LoyalFlowItem>();
  const addCopy = (j: number, L: string, X: string, w: number, why: string): void => {
    const k = `${j}|${X}`;
    const had = copyOf.get(k);
    if (!had || had.w < w) copyOf.set(k, { term: 'copy', a: L, b: X, mode: 'red', w, why, round: vh[j].round });
  };
  for (const r of recipOpp) {
    const f = recipW.get(r.j) ?? 0;
    if (r.viol && f > 0) for (const X of r.viol.copied) addCopy(r.j, r.B, X, f, `${tag(vh[r.j])} ${r.B} 抄對面的 ${X}`);
  }
  // 疊只看同一局更早的提議（〈入門行動方針〉§根本性原則 任務結果 > 派票：上一局出過任務之後大家都選那幾個人是在讀任務結果，不是疊），
  // 一次提議只算一次，照「這一桌別人有同樣機會時多常疊」打折（常態 = 沒資訊；〈角色/忠臣_雜魚_平民.md〉§票多的人與不要無腦疊票：票多的效果很小）。
  const stackOpp: { j: number; L: string; round: number; hit: boolean; xs: string[]; pickers: Map<string, string[]> }[] = [];
  vh.forEach((v, j) => {
    const L = v.leader;
    if (L === me) return;
    const earlier = vh.slice(0, j).filter((q) => q.round === v.round);
    const pickers = new Map<string, string[]>();
    for (const X of new Set(earlier.flatMap((q) => q.team))) {
      if (X === L || X === me) continue;
      const ps = new Set(earlier.filter((q) => q.leader !== L && q.leader !== X && q.leader !== me && q.team.includes(X)).map((q) => q.leader));
      if (ps.size >= 2) pickers.set(X, [...ps]);
    }
    if (pickers.size === 0) return;
    const xs = v.team.filter((X) => pickers.has(X));
    stackOpp.push({ j, L, round: v.round, hit: xs.length > 0, xs, pickers });
  });
  for (const s of stackOpp) {
    if (!s.hit) continue;
    const f = tableW(stackOpp, s.round, (x) => x.L === s.L, P.stack);
    if (f === 0) continue;
    const v = vh[s.j];
    out.push({ term: 'stack', a: s.L, mode: 'red', w: f, why: `${tag(v)} ${s.L} 疊 ${s.xs.map((X) => `${X}（${s.pickers.get(X)!.join(',')} 都選過）`).join('、')}（權重 ${f.toFixed(2)}）`, round: s.round });
    for (const X of s.xs) addCopy(s.j, s.L, X, f, `${tag(v)} ${s.L} 疊 ${X}`);
  }
  out.push(...copyOf.values());

  // 2c. snub：B 坐過 A 的隊，B 的隊上一個 A 的隊員都沒有（照這一桌多常這樣打折）。只配同一局的提議（中間出過任務就照任務結果讀，〈入門行動方針〉§根本性原則）；
  // 「這一桌的比例」拿掉 B 自己這一次提議出現在裡面的所有配對（不管它是後面回應的那一次、還是前面被回應的那一次：一次提議算一次，不讓同一次提議自己稀釋自己）。
  const snubOpp: { j: number; i: number; A: string; B: string; round: number; hit: boolean }[] = [];
  vh.forEach((vb, j) => {
    const B = vb.leader;
    if (B === me) return;
    const seen = new Set<string>();
    for (let i = 0; i < j; i++) {
      const va = vh[i];
      const A = va.leader;
      if (A === B || A === me || va.round !== vb.round || seen.has(A) || !va.team.includes(B)) continue;
      seen.add(A);
      const kept = va.team.filter((id) => id !== B && id !== me && vb.team.includes(id));
      snubOpp.push({ j, i, A, B, round: vb.round, hit: kept.length === 0 });
    }
  });
  const keepOpp = snubOpp.map((x) => ({ ...x, hit: !x.hit }));
  const keepPrior = { r0: 1 - P.snub.r0, a: P.snub.a };
  snubOpp.forEach((s, k) => {
    // 整隊不認：一紅一藍（這一桌越少這樣做越有資訊）；有帶回 A 的人：同一邊（這一桌越少帶回越有資訊；大家都帶回 = 沒資訊）。
    if (s.hit) {
      const f = tableW(snubOpp, s.round, (x) => x.j === s.j || x.i === s.j, P.snub);
      if (f > 0) out.push({ term: 'snub', a: s.A, b: s.B, mode: 'xor', w: f, why: `${tag(vh[s.j])} ${s.B} 整隊不認 ${s.A}（權重 ${f.toFixed(2)}）`, round: s.round });
    } else {
      const f = tableW(keepOpp, s.round, (x) => x.j === keepOpp[k].j || x.i === keepOpp[k].j, keepPrior);
      if (f > 0) out.push({ term: 'keep', a: s.A, b: s.B, mode: 'xor', w: -f, why: `${tag(vh[s.j])} ${s.B} 帶回 ${s.A} 的人（權重 ${f.toFixed(2)}）`, round: s.round });
    }
  });

  // 2d. oppose：D 的隊和同一局更早 A 的隊完全不重疊（D 反對 A）→ D、A 一紅一藍（我是藍，前面的隊長至少有一個不是忠臣：反對是在放資訊；照這一桌多常完全不重疊打折，
  // 比例拿掉 D 這一次提議出現在裡面的所有配對——後面回應的、前面被回應的都算）。同一對 (A, D) 被 contra 讀到時只算一次（取 oppose、contra 裡比較強的那一個；見 6b）。
  const oppOpp: { j: number; i: number; D: string; A: string; round: number; hit: boolean }[] = [];
  vh.forEach((v, j) => {
    const D = v.leader;
    if (D === me) return;
    const seen = new Set<string>();
    for (let i = 0; i < j; i++) {
      const q = vh[i];
      if (q.leader === D || q.leader === me || q.round !== v.round || seen.has(q.leader)) continue;
      seen.add(q.leader);
      oppOpp.push({ j, i, D, A: q.leader, round: v.round, hit: disjoint(q.team, v.team) });
    }
  });
  const opposeW = (j: number, A: string): number => {
    const o = oppOpp.find((x) => x.j === j && x.A === A);
    return o && o.hit ? tableW(oppOpp, o.round, (x) => x.j === o.j || x.i === o.j, P.oppose) : 0;
  };
  const opposeItems = new Map<string, LoyalFlowItem>();
  for (const o of oppOpp) {
    if (!o.hit) continue;
    const f = opposeW(o.j, o.A);
    if (f > 0) opposeItems.set(`${o.j}|${o.A}`, { term: 'oppose', a: o.D, b: o.A, mode: 'xor', w: f, why: `${tag(vh[o.j])} ${o.D} 反對 ${o.A}（權重 ${f.toFixed(2)}）`, round: o.round });
  }

  // 3. 白球。外白的機會 = 每一次（非強制、第 1–maxRound 局）提議上、不在隊上的非隊長（不是我）的一票；照這一桌多常外白打折（一直外白 = 沒資訊，
  // 〈為什麼不該亂開場外白球〉§所謂「亂開」）。拿掉的只有這一票本身。
  const whiteOpp: { j: number; X: string; round: number; hit: boolean }[] = [];
  vh.forEach((v, j) => {
    for (const [id, yes] of Object.entries(v.votes ?? {})) if (id !== me && id !== v.leader && !v.team.includes(id)) whiteOpp.push({ j, X: id, round: v.round, hit: yes === true });
  });
  const whiteW = (j: number, X: string): number => tableW(whiteOpp, vh[j].round, (x) => x.j === j && x.X === X, P.white);
  vh.forEach((v, j) => {
    // 我的提議永遠不當白球讀法的對象（〈視角與區間派票法〉§視角：我知道自己是藍；〈阿瓦隆名詞介紹 - 黑白球投票〉§三、外白〈藍方〉：外白 = 贊成我這一整組）：
    // 不算 hostile、不讓人變成 hostileOther、不當 whiteRecip 被白的那一支、也不當 pushedFail 被衝的那一支。
    if (v.leader === me) return;
    const whites = outsideWhites(v).filter((id) => id !== me);
    if (whites.length === 0) return;
    const withMe = v.team.includes(me);
    if (!withMe) {
      for (const X of whites) {
        const f = whiteW(j, X);
        if (f > 0) out.push({ term: 'hostile', a: X, mode: 'red', w: f, why: `${tag(v)} ${X} 外白沒有我的隊（權重 ${f.toFixed(2)}）`, round: v.round });
      }
    } else {
      // 只看同一局更早的提議（中間出過任務就照任務結果讀）；X 對這一次提議的敵意總量 = 1，平分給被排除的 Y（Y 多不會讓 X 變得更紅）。
      // 〈阿瓦隆名詞介紹 - 黑白球投票〉§三、外白〈藍方〉：外白 = 贊成整個組合、不信任目前的尾派。
      const ys = new Set<string>();
      for (const q of vh.slice(0, j)) if (q.round === v.round && q.leader !== me && !q.team.includes(me)) for (const y of outsideWhites(q)) if (y !== me && !v.team.includes(y)) ys.add(y);
      for (const X of whites) {
        const targets = [...ys].filter((Y) => Y !== X);
        const f = whiteW(j, X);
        if (f > 0) for (const Y of targets) out.push({ term: 'hostileOther', a: X, b: Y, mode: 'redBlue', w: f / targets.length, why: `${tag(v)} ${X} 的白對 ${Y} 有敵意${targets.length > 1 ? `（1/${targets.length}）` : ''}`, round: v.round });
      }
    }
    // whiteRecip：X 坐過 A 的隊，白一支不帶 A、帶了 A 的反對者的人的隊。
    for (const X of whites) {
      let hit: string | null = null;
      for (let i = 0; i < j && !hit; i++) {
        const va = vh[i];
        const A = va.leader;
        if (A === X || va.round !== v.round || !va.team.includes(X) || v.team.includes(A) || v.leader === A) continue;
        for (let o = i + 1; o < j && !hit; o++) {
          const vo = vh[o];
          if (vo.leader === A || vo.leader === me || vo.round !== v.round || !disjoint(vo.team, va.team)) continue;
          if (vo.team.some((id) => id !== X && id !== me && v.team.includes(id))) hit = A;
        }
      }
      const f = hit ? whiteW(j, X) : 0;
      if (hit && f > 0) {
        out.push({ term: 'whiteRecip', a: X, mode: 'red', w: f, why: `${tag(v)} ${X} 坐過 ${hit} 的隊、卻白反對 ${hit} 的那一邊（權重 ${f.toFixed(2)}）`, round: v.round });
        if (hit !== me) out.push({ term: 'recipVictim', a: X, b: hit, mode: 'redBlue', w: f, why: `${tag(v)} ${X} 紅 → ${hit} 偏藍`, round: v.round });
      }
    }
  });
  vh.forEach((v, j) => {
    if (v.leader === me || !(v.approved && failedRound.has(v.round))) return;
    for (const X of outsideWhites(v)) {
      if (X === me) continue;
      const f = whiteW(j, X);
      if (f > 0) out.push({ term: 'pushedFail', a: X, mode: 'red', w: f, why: `${tag(v)} ${X} 衝失敗的隊（權重 ${f.toFixed(2)}）`, round: v.round });
    }
  });

  // 4. leaderOff：隊長自己不上、隊上也沒有我。第 1 局第 1 次不算（沒有可評估的合理性）；這一局後面還輪得到我派（洗掉我的尾派）= 1，否則 0.5；
  // 照這一桌多常外灑打折（機會 = 每一次別人當隊長的提議；〈外灑相關討論〉§外灑的動機或原因：大家都外灑時外灑不是在洗我）。
  const ring = obs.allPlayerIds ?? [];
  const offOpp = vh.map((v, j) => ({ j, round: v.round, hit: !v.team.includes(v.leader), mine: v.leader === me })).filter((x) => !x.mine);
  vh.forEach((v, j) => {
    if (v.leader === me || v.team.includes(v.leader) || v.team.includes(me) || (v.round === 1 && v.attempt === 1)) return;
    const n = ring.length;
    const im = ring.indexOf(me);
    const il = ring.indexOf(v.leader);
    const k = n > 0 && im >= 0 && il >= 0 ? (((im - il) % n) + n) % n : 0;
    // 這一局後面還輪得到我派（第 attempt 次之後還有 5 − attempt 次；1-4 外灑時 5 家 = 尾派）：外灑想改的是我這一局的派票。
    const washesMine = k >= 1 && k <= 5 - v.attempt;
    const f = tableW(offOpp, v.round, (x) => x.j === j, P.leaderOff);
    if (f > 0) out.push({ term: 'leaderOff', a: v.leader, mode: 'red', w: f * (washesMine ? 1 : 0.5), why: `${tag(v)} ${v.leader} 外灑、不帶我${washesMine ? `（這一局後面還輪得到我派：${k === 5 - v.attempt ? '洗掉我的尾派' : '改我的派票'}）` : ''}（權重 ${f.toFixed(2)}）`, round: v.round });
  });

  // 5. quick：隊長選了上一次提議（同一局、非強制、沒有通過）剛隊外白的人。通過的提議出了任務，之後選誰是在讀任務結果（〈入門行動方針〉§根本性原則）。
  // 機會 = 上一次提議有外白（不是我、不是這位隊長）的每一次提議；照這一桌多常「馬上選剛外白的人」打折。
  const quickOpp: { j: number; round: number; hit: boolean; leader: string; xs: string[] }[] = [];
  all.forEach((v, j) => {
    if (j === 0 || v.leader === me || v.round > maxRound || v.attempt >= 5) return;
    const prev = all[j - 1];
    if (prev.attempt >= 5 || prev.round !== v.round || prev.approved) return;
    const cand = outsideWhites(prev).filter((id) => id !== me && id !== v.leader);
    if (cand.length === 0) return;
    const xs = cand.filter((id) => v.team.includes(id));
    quickOpp.push({ j, round: v.round, hit: xs.length > 0, leader: v.leader, xs });
  });
  for (const q of quickOpp) {
    if (!q.hit) continue;
    const f = tableW(quickOpp, q.round, (x) => x.j === q.j, P.quick);
    if (f > 0) out.push({ term: 'quick', a: q.leader, mode: 'red', w: f, why: `${tag(all[q.j])} ${q.leader} 馬上選 ${q.xs.join(',')}（權重 ${f.toFixed(2)}）`, round: q.round });
  }

  // 6. extend：B 帶了我、帶回 A 的人、沒有任何反對 A 那一邊的人（B 也不在反對 A 的隊上：那是 recip）。
  // A、O、B 在同一局（中間出過任務就照任務結果讀）；extend 每一對 (A, B) 一次，extendLeader 每一次提議一次。
  // 機會 = A 的隊被 O 完全不重疊地反對過、之後 B（不在 O 的隊上）當隊長的每一對 (A, B)（不管帶不帶我）、「也這樣做」= 帶了我又延伸（和計分同一個選擇）；照這一桌多常延伸打折，
  // extendLeader、extendReject 是同一個選擇（延伸）的另外兩面，用同一個權重（一個選擇只算一次的強度）。
  const extOpp: { j: number; i: number; A: string; round: number; hit: boolean }[] = [];
  vh.forEach((vb, j) => {
    const B = vb.leader;
    if (B === me) return;
    const seen = new Set<string>();
    for (let i = 0; i < j; i++) {
      const va = vh[i];
      const A = va.leader;
      if (A === B || A === me || va.round !== vb.round || seen.has(A)) continue;
      const opp = vh.slice(0, j).filter((vo) => vo !== va && vo.round === vb.round && vo.leader !== A && vo.leader !== B && vo.leader !== me && disjoint(vo.team, va.team));
      if (opp.length === 0 || opp.some((vo) => vo.team.includes(B))) continue;
      seen.add(A);
      const kept = va.team.filter((id) => id !== B && id !== me && id !== A && vb.team.includes(id));
      // 「這一次」算不算延伸，用和計分同一個定義：計分的延伸要 B 的隊帶了我（extendLeader 讀的是「延伸前面的資訊又帶已知是好人的我」），
      // 所以沒帶我的隊不算「也這樣做」（第六輪審查 Codex High：比例和計分的資格要一致；Q1 的 346 沒有 5，不再當成延伸過 1 一次）。
      const hit = vb.team.includes(me) && (kept.length > 0 || vb.team.includes(A)) && !opp.some((vo) => vo.team.some((id) => id !== me && vb.team.includes(id)));
      extOpp.push({ j, i, A, round: vb.round, hit });
    }
  });
  vh.forEach((vb, j) => {
    const B = vb.leader;
    if (B === me || !vb.team.includes(me)) return;
    const extended = extOpp.filter((x) => x.j === j && x.hit).map((x) => x.A);
    if (extended.length === 0) return;
    const f = tableW(extOpp, vb.round, (x) => x.j === j || x.i === j, P.extend);
    if (f === 0) return;
    for (const A of extended) {
      out.push({ term: 'extend', a: A, b: B, mode: 'xor', w: -f, why: `${tag(vb)} ${B} 延伸 ${A} 的資訊（權重 ${f.toFixed(2)}）`, round: vb.round });
    }
    out.push({ term: 'extendLeader', a: B, mode: 'red', w: -f, why: `${tag(vb)} ${B} 帶我、延伸 ${extended.join(',')}`, round: vb.round });
    // extendReject：延伸的隊長 B 的隊 = B 的視角（〈視角與區間派票法〉§視角：一個人的視角就是他認定的區間）。同一局別人的提議，B 的隊上一個他的隊員都沒有、
    // 也沒有帶那一隊的隊長（B 自己、我、B 延伸的隊長除外）= B 不信那一隊；B 藍的世界裡那一隊的隊員偏紅（每一次被不信的提議總量 1，平分給隊員；隊長本人交給 oppose／snub）。
    // 「4 的 459 完全延伸 1 的資訊，不信 3 跟 3 給的資訊，也同樣不信 2 → 23 至少一壞且 670 多壞」（Edward 2026-12-11 第 53 回合 Q1）。
    for (const vo of vh.slice(0, j)) {
      if (vo.round !== vb.round || vo.leader === B || vo.leader === me || extended.includes(vo.leader) || vb.team.includes(vo.leader)) continue;
      const members = vo.team.filter((id) => id !== vo.leader && id !== B && id !== me && !extended.includes(id));
      if (members.length === 0 || members.some((id) => vb.team.includes(id))) continue;
      for (const X of members) out.push({ term: 'extendReject', a: X, b: B, mode: 'redBlue', w: f / members.length, why: `${tag(vb)} ${B} 延伸 ${extended.join(',')}、不信 ${vo.leader} 的隊 → ${X} 偏紅（B 藍時）`, round: vb.round });
    }
  });

  // 6b. contra：A 單獨空下 X（左右兩家都在 A 的隊上），之後同一局 B 的隊和 A 的完全不重疊卻帶 X（每個 X 只算第一個這樣做的 B）。
  // A 是我時不讀（我的提議只當被回應的對象；和 snub／oppose／extend 一樣）。
  // contra 是「反對 A」再加上「帶 A 刻意空下的人」：同一對 (A, B) 的一紅一藍只算一次（取代那一對的 oppose，不是另外再加一筆）。
  // 強度 × 權重 = oppose 的強度 × fOpp ＋（contra − oppose 的強度）× fOpp × fGap：反對本身照這一桌多常完全不重疊打折（fOpp），
  // 「空下的人是 A 刻意的」再照這一桌多常單獨空下一格打折（fGap；大家都這樣空 = 不是刻意的，退回單純的 oppose）。
  // 「這一桌多常空下一格」只用 A、B 以外的提議（這一對本身的兩個選擇不拿來量自己）；空下的格子和計分用同一個資格：
  // 計分不讀空下我的那一格（我知道自己是藍），所以空下我也不算「這一桌也這樣空」（第六輪審查 Codex High：比例和計分的資格要一致）。
  if (ring.length >= 3) {
    const n = ring.length;
    const gapsOf = (team: readonly string[], skipMe: boolean): string[] =>
      ring.filter((X, k) => (!skipMe || X !== me) && !team.includes(X) && team.includes(ring[(k + n - 1) % n]) && team.includes(ring[(k + 1) % n]));
    const gapOpp = vh.map((v, i) => ({ i, round: v.round, hit: gapsOf(v.team, true).length > 0, mine: v.leader === me })).filter((x) => !x.mine);
    vh.forEach((va, i) => {
      const A = va.leader;
      if (A === me) return;
      for (const X of gapsOf(va.team, true)) {
        // B 的隊帶了 A 本人就不是在跟 A 打對立（帶 A = 信 A 這個人；百科〈覆盤 - 第一局模擬題〉三、第二場 4 的 148）。
        const jb = vh.findIndex((q, k) => k > i && q.leader !== A && q.leader !== me && q.leader !== X && q.round === va.round && q.team.includes(X) && !q.team.includes(A) && disjoint(q.team, va.team));
        if (jb < 0) continue;
        const vb = vh[jb];
        const fOpp = opposeW(jb, A);
        const fGap = tableW(gapOpp, va.round, (x) => x.i === i || x.i === jb, P.gap);
        if (fOpp <= 0) continue;
        const sc = strengths.contra;
        const so = strengths.oppose;
        const fContra = sc !== 0 ? (fOpp * (so + Math.max(0, sc - so) * fGap)) / sc : 0;
        const key = `${jb}|${A}`;
        const had = opposeItems.get(key);
        // 同一對只留一筆（同一個 A 空下兩格、同一個 B 都帶到時也只算一次）。
        if (fContra > 0 && (!had || had.term !== 'contra')) opposeItems.set(key, { term: 'contra', a: A, b: vb.leader, mode: 'xor', w: fContra, why: `${tag(vb)} ${vb.leader} 帶 ${A} 單獨空下的 ${X}（打對立；權重 ${fContra.toFixed(2)}）`, round: vb.round });
        const fPick = fOpp * fGap;
        if (fPick > 0) out.push({ term: 'contraPick', a: vb.leader, b: X, mode: 'red', w: fPick, why: `${tag(vb)} ${vb.leader} 紅 → ${X} 也紅`, round: vb.round });
      }
    });
  }
  out.push(...opposeItems.values());

  // 一個選擇只算一次：同一次提議對同一對 (A, B) 的一紅一藍／同一邊讀法（snub、oppose、contra；keep、extend）只留（強度 × 權重）最大的那一個
  // （〈思考原理〉§一致性：同一個選擇不會因為被兩條規則讀到就變成兩倍的證據；「4 的 459 延伸 1」= 帶回 1 的 9，不是兩件事）。
  const PAIR_TERMS: readonly LoyalFlowTerm[] = ['snub', 'oppose', 'contra', 'keep', 'extend'];
  const best = new Map<string, LoyalFlowItem>();
  const rest: LoyalFlowItem[] = [];
  for (const x of out) {
    if (!PAIR_TERMS.includes(x.term) || x.b === undefined) { rest.push(x); continue; }
    // 說明的第一段是回應的那一次提議（第幾局-第幾次）。
    const key = `${x.why.split(' ')[0]}|${[x.a, x.b].sort().join('/')}|${Math.sign(x.w)}`;
    const had = best.get(key);
    if (!had || Math.abs(strengths[x.term] * x.w) > Math.abs(strengths[had.term] * had.w)) best.set(key, x);
  }
  out.length = 0;
  out.push(...rest, ...best.values());

  // 出過任務的局：那一局的派票讀法乘 LOYAL_FLOW_DONE_ROUND_DECAY^（這一局和之後出過任務的局數）（任務結果 > 派票）；pushedFail 本身就是任務結果的讀法，不乘。
  const done = [...new Set((obs.questHistory ?? []).map((q) => q.round))];
  // 同一張外白被 hostile（白一支沒有我的隊：對我的敵意）和 pushedFail（白的那一支後來出任務失敗：任務結果的事實）都讀到時兩個都留——
  // 任務結果是外白之後才多出來的新資訊，不是同一個選擇被讀兩次；「任務結果 > 派票」已經由 hostile 衰減、pushedFail 不衰減表達（第六輪審查 §9）。
  return out
    .map((x) => {
      if (x.term === 'pushedFail' || x.round === undefined) return x;
      const k = done.filter((r) => r >= x.round!).length;
      return k > 0 ? { ...x, w: x.w * LOYAL_FLOW_DONE_ROUND_DECAY ** k } : x;
    })
    .filter((x) => x.w !== 0);
}

/** 每個世界的對數權重（強度 × 特徵）；沒有任何一項觸發（或全部強度 0）時回傳 null。 */
export function loyalFlowLogs(
  items: readonly LoyalFlowItem[],
  worlds: readonly number[],
  bitOf: (id: string) => number,
  strengths: LoyalFlowStrengths = LOYAL_FLOW_VIEW,
): number[] | null {
  const live = items.map((x) => ({ k: strengths[x.term] * x.w, a: bitOf(x.a), b: x.b !== undefined ? bitOf(x.b) : 0, mode: x.mode })).filter((x) => x.k !== 0 && Number.isFinite(x.k) && x.a !== 0);
  if (live.length === 0) return null;
  let any = false;
  const out = worlds.map((w) => {
    let lp = 0;
    for (const x of live) {
      const ra = (w & x.a) !== 0;
      if (x.mode === 'xor') { if (x.b !== 0 && ra !== ((w & x.b) !== 0)) lp += x.k; continue; }
      if (!ra) continue;
      if (x.b === 0) { lp += x.k; continue; }
      const rb = (w & x.b) !== 0;
      if (x.mode === 'red' ? rb : !rb) lp += x.k;
    }
    if (lp !== 0) any = true;
    return lp;
  });
  return any ? out : null;
}
