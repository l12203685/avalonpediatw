/**
 * 忠臣視角的資訊流（`AgentTuning.loyalFlowView`；Edward 2026-12-11 忠臣 Spot 2、Spot 3、第 53 回合 Q1；`docs/ai/LOYAL_VIEW.md`）：
 * 「想法思維邏輯要先對」——每一次提議都當成對前面提議的回應來讀，在每個世界（紅方集合）加對數權重 Σ 強度 × 特徵。
 * 讀法照百科（docs/avalon-wiki，以下〈頁〉§節）：
 *   - 〈入門行動方針〉§根本性原則：任務結果 > 湖中 > 派票＋黑白球。這一層只讀派票與黑白球，疊在已經讀過任務、湖中的後驗上（不覆蓋它們），
 *     第 1–`maxRound` 局整套讀；之後的局由 `late`（`loyalFlowLate`，#589）接著讀，照著任務、湖的結果走的選擇不算派票資訊（`lateClasses`）。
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
 *        第八輪（Edward 2026-12-12，大原則）：和 A 的隊唯一的重疊只有 B 的下一任隊長 = 不算延伸（計分和「這一桌多常延伸」都是）；
 *        459 有多強來自資訊流（之前有沒有人真的延伸過 149），不是寫死的。
 *      - extendReject：延伸的 B 的隊上一個隊員都沒有的同一局別人的提議 = B 不信那一隊 → B 藍的世界裡那一隊的隊員偏紅（每一隊總量 1，平分；強度 = extendLeader 的 0.3）。
 *        「不信 3 跟 3 給的資訊，也同樣不信 2 → 670 多壞」（〈視角與區間派票法〉§視角：一個人的視角就是他認定的區間）。
 *      - contra／contraPick：A 的隊單獨空下一個座位 X（X 左右兩家都在 A 的隊上：少見的選法 = A 刻意說 X 偏壞——〈視角與區間派票法〉§區間派票法
 *        切蛋糕）；之後 B 的隊和 A 的隊完全不重疊、卻帶了 X → A、B 一紅一藍；B 紅的世界裡 X 也紅（B 說 X 偏好）。
 *        「1 派 149 = 0 偏壞，2 馬上派 0 = 直接跟 1 打對立」（〈能力者〉§能力者：被察覺是能力者時高機率是壞人）。B 的隊帶了 A 本人時不算（帶 A = 信 A 這個人）。
 *      recip 的「抄過來的人」不含在 O 之前自己當過隊長的人（帶他是在回應他自己的提議，不是信 O；百科〈覆盤 - 第一局模擬題〉三、第二場 4 的 148）。
 * 讀第 1–`maxRound` 局的非強制提議（`late` 再讀第 3–5 局和它們的強制局）；兩次提議之間的讀法（recip、stack、snub、oppose、hostileOther、whiteRecip、quick、extend、contra）都只配同一局——
 * 中間出過任務，之後的提議是在讀任務結果（〈入門行動方針〉§根本性原則：任務結果 > 派票）。
 * 觀察者自己的提議只當作被回應的對象（我知道我是藍）：我的提議不算任何人的「反對者」、不當 contra／snub／oppose 的 A；
 * 別人對我的提議開的外白不是任何白球讀法的對象（不算 hostile、hostileOther、whiteRecip、pushedFail，也不讓人變成 hostileOther 的 Y）。
 * 第五輪審查（Codex，2026-12-11）之後的三條共通規則：
 *   - 每一個訊號都照「這一桌別人同樣的機會多常這樣做」打折（`loyalTableWeight`）：每一次機會都這樣做 = 0（習慣沒有資訊；Edward「1 家派 4 很常見、派 9 很少見」）。
 *     外白（hostile、hostileOther、whiteRecip、pushedFail）、leaderOff、quick、extend（含 extendLeader、extendReject）、contra 的空格也照這樣量。
 *     第七輪：比例只用這一次提議之前的機會（後面的提議不改前面提議的意思）；機會和「也這樣做」照做選擇的人的位置定義（他不知道誰是觀察者：
 *     我只是普通的座位、我的提議只是普通的提議）——「我知道自己是藍」只用在計分；延伸一次提議一個機會（`docs/ai/LOYAL_VIEW.md` §10）。
 *   - 出過任務的局：那一局的讀法在之後的決定乘 `LOYAL_FLOW_DONE_ROUND_DECAY`（每多一局任務結果再乘一次；〈鐵邏輯_正邏輯_反邏輯〉§最重要的資訊參考依據）。
 *   - 一個選擇只算一次：同一次提議對同一對 (A, B) 的 snub／oppose／contra、keep／extend 只留最強的一個；contra 取代那一對的 oppose（空格只是加強反對）。
 * 沒做的（`docs/ai/LOYAL_VIEW.md` §沒做到的）：Q1 裡 3 的分支推理（「兩種讀法下 346 都不是延伸」→ 推到拇指位置）；「選法有多少見」只用單獨空下一格近似。
 * 這個檔案只做純計算（不 import BayesBelief）；隊長合理度由呼叫端給（`Round50.proposalReads50` 的 d）。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { PlayerObservation, VoteRecord } from '../types';
import { failCards, missionFailed } from '../missionFacts';

export const LOYAL_FLOW_TERMS = [
  'rat', 'recip', 'recipVictim', 'copy', 'stack', 'snub', 'keep', 'oppose', 'hostile', 'hostileOther', 'whiteRecip', 'pushedFail', 'leaderOff', 'quick',
  'extend', 'extendLeader', 'extendReject', 'contra', 'contraPick',
  // 2026-12-15（Edward Spot 3 裁定，`docs/ai/PERCIVAL_CALIBRATION.md` §Spot 3）：位元 16 才讀（`LOYAL_FLOW_READS_1215`）。
  'whiteRegion', 'suddenWhite', 'tailGrab', 'merlinReturn', 'morganaReturn',
  // 2026-12-16（Edward 區間判斷法 S6，`docs/ai/LOYAL_VIEW.md` §15）：派西的拇指世界讀法——X 是紅的世界，X 回去帶 A、不帶外白同意 A 的 Z → X 和 Z 打對立 → Z 偏好。
  'redOppose',
  // 2026-12-23（#589，`late`：忠臣讀第 3–5 局；`docs/ai/LOYAL_VIEW.md` §18）：對照自己開過的外白、洗尾、保尾。
  'selfContra', 'washTail', 'keepTail',
  // 2026-12-24（#678，`leaderReads.ts`）：把每一次派隊當成回應來讀。
  'correct', 'correctMate', 'extendSeat', 'putIn', 'leftOut', 'relay', 'twoMates', 'smallFix', 'solo', 'keepCore', 'voteDiff',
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
  whiteRegion: 0.3, suddenWhite: 0.5, tailGrab: 0.3, merlinReturn: 1.5, morganaReturn: 1.5,
  // 「打對立」和第 53 回合 Q1 的 contra 同一個說法（「2 是直接跟 1 打對立」）→ 同一個強度。
  redOppose: 1.5,
  // 2026-12-23 第 3–5 局的新讀法（邏輯值，沒有為了過題調）：selfContra = whiteRecip（自己前後不一致）、washTail = snub（一紅一藍）、keepTail = keep（同一邊）。
  selfContra: 1.1, washTail: 0.5, keepTail: 0.3,
  // 2026-12-24 `leaderReads`：真人牌譜校準（`docs/ai/LOYAL_VIEW.md` §21）。twoMates 的份量就是要扣掉的那一份、voteDiff 的份量在項目裡（真人比例的對數），不另外乘。
  correct: 0.4, correctMate: 0.4, extendSeat: 0.2, putIn: 0.2, leftOut: 0.3, relay: 0.15, twoMates: 1, smallFix: 0.5, solo: 0.2, keepCore: 0.3, voteDiff: 1,
};

/**
 * `loyalFlowView` 的位元 16：2026-12-15 Edward Spot 3 的讀法（「要從目前為止所有線索跟證據來做貝式推論……白話就是盡可能用資訊做參考」）。
 * 忠臣視角三項（`whiteRegion`、`suddenWhite`、`tailGrab`，見 `whiteReads1215`）；派西（位元 4 也開）再加兩項拇指世界的一致性讀法
 * （`merlinReturn`、`morganaReturn`，見 `percivalConsistencyItems`；沒有位元 4 時派西只讀這兩項和「別人怎麼對待我」的幾項 `PERCIVAL_SELF_TERMS`，`percivalReadsOnlyApplies`）。關著時這五項都不讀（和 2026-12-15 之前一樣）。
 */
export const LOYAL_FLOW_READS_1215 = 16;

/**
 * `loyalFlowView` 的位元 32（2026-12-16 診斷、2026-12-17 起預設開：Edward「忠臣的區間判斷法 打開 並且同時修正」）：一個動作（某一次提議的隊長，或某一張外白）
 * 只算一次——讀到它的幾種讀法照形狀加起來，整個動作的份量縮到最強那一種讀法的份量（份量 = 最紅的世界減最白的世界，整個形狀一起縮；`loyalFlowLogsDedupe`）；
 * `pushedFail` 算那張外白的一種讀法；`rat` 不讀（第 50 回合的隊長合理度在非強制提議上的權重是 0：真人牌譜擬合不出這個訊號，`W50_ALL.prop`）；
 * `hostile` 和 `whiteRegion` 是同一張外白的兩種讀法。強度照 `LOYAL_FLOW_VIEW_ONCE`（`loyalFlowStrengthsOf`）。
 * 跨層（2026-12-18 第二審查）：原本的後驗也讀同一張外白、同一次提議（投票表、提議表、隊長視角、梅林混合），它真的乘進去的那一份也算同一個動作的一種讀法——
 * 這一層的讀法先縮成一份，再和原本那份照形狀加起來、縮到比較強的那一份，這一層只補差（`BayesBelief.baseActLogs`）。
 * 例：Spot 3 的 1-4 4 家派 378 外灑——rat、recip、copy、leaderOff、quick、contraPick 原本（位元 32 關）加起來兩個多 nats，這一層現在不到 1（跨層扣之前；`LOYAL_VIEW.md` §16 的表）。
 * 〈思考原理〉§一致性：同一個選擇不會因為被兩條規則讀到就變成兩倍的證據。
 */
export const LOYAL_FLOW_ACT_DEDUPE = 32;

/**
 * 階段位元 64（2026-12-16 區間判斷法 S6／S7，派西 `percivalFlowLead` 位元 32 開著時 `bayesOptionsOf` 自動加上；不是 `loyalFlowView` 的開關值）：
 * 派西多讀 `redOppose`（X 是紅的世界：X 回去帶 A、不帶外白同意 A 的 Z → X 和 Z 打對立 → Z 偏好）。方法關著時不讀（和 main 一樣）。
 * 派西挑隊時這一項只拿來給區間份量（S7，`intervalView` 的 `within`；每條路裡面照沒有它的後驗）；派西的一般後驗（投票、說明）也帶著它。
 * Edward「如果 149 至少二壞 => … 0偏好 (比較可能是這樣 因為 3 派 135 8+, 代表3先跟0打對立)」「如果 149 最多一壞 => … 0偏壞」——「3 跟 0 打對立」讓 149 至少二壞那條路比較可能，但 149 最多一壞那條路裡 0 照樣偏壞。
 */
export const LOYAL_FLOW_RED_OPPOSE = 64;

/**
 * `LoyalFlowViewCfg.late`（`AgentTuning.loyalFlowLate`，2026-12-23，#589）：忠臣把同一套讀法讀到第 `maxRound` 局之後（第 3–5 局）。第 1–`maxRound` 局的讀法不變。
 * 百科：〈入門行動方針〉任務結果 > 湖中 > 派票＋黑白球（wiki-106）；〈尾家〉尾家強制局的本質、外置位怎麼讀尾家強制局、外置位怎麼讀洗尾、保尾（wiki-206）；
 * 〈聽牌與決勝局〉（wiki-207）；〈黑白球投票〉（wiki-148）；〈解讀前人派票〉照派與重用成功隊（wiki-24）。
 * - `LOYAL_FLOW_LATE_ROUNDS`（1）：第 3–5 局第 1–4 次提議的隊長與隊外白球照既有的讀法讀（六種除外，見 `LATE_SKIP`）；照著任務、湖的結果走的選擇不算派票資訊（`lateClasses`）。其他兩個位元要有這一個才有作用。
 *   隊長同一局更早開過的外白也拿來對照他自己派的隊（`selfContra`）。
 * - `LOYAL_FLOW_LATE_FORCED`（2）：強制局（第 5 次）的隊長也是被讀的一方（沒有票：白球讀法跳過它），`selfContra` 也對照他。
 * - `LOYAL_FLOW_LATE_TAIL`（4）：看尾家的動作——`washTail`（洗尾：外灑、外白）、`keepTail`（兩紅之後的內黑）。
 *   紅方聽牌時的外白不另外讀成「衝刺隊友」：〈黑白球投票〉4.3 防衝「沒有根據就把所有外白都當成衝刺」是不該做的，壞人有時故意外白全好的隊（真人牌譜約三、四成）。
 * 白一支結果支持的隊 = 放行：那一張外白整張不讀，也不算「這一桌多常外白」。沒帶的人被結果點名時，不讀成對他的敵意。
 * 出過任務的隊由任務結果讀：那一次提議的黑白球、外灑都不讀。
 */
export const LOYAL_FLOW_LATE_ROUNDS = 1;
export const LOYAL_FLOW_LATE_FORCED = 2;
export const LOYAL_FLOW_LATE_TAIL = 4;

/**
 * 位元 16 開、位元 4 關時派西也讀的忠臣視角讀法：只讀「別人怎麼對待我」——派西和忠臣一樣只知道自己是藍，這幾項只靠這一點，
 * 不靠「誰反對誰」（那類讀法碰到拇指要分世界，位元 4 量起來讓派西的派隊變差）。
 * hostile、leaderOff（外灑洗我）、quick（很快就反對我）＋ 2026-12-15 的三項外白（whiteRegion、suddenWhite、tailGrab）。Edward Spot 3 的派西視角也照忠臣視角這幾條讀
 * （「4 家外灑洗 5（我）……19 突然也跟著開外白」「249 特別是 4 本來就不會派」）。
 */
export const PERCIVAL_SELF_TERMS: readonly LoyalFlowTerm[] = ['hostile', 'leaderOff', 'quick', 'whiteRegion', 'suddenWhite', 'tailGrab'];

/** 每個動作讀好幾次時（位元 32 關）用的強度：= `LOYAL_FLOW_LOGIC`（Edward 的邏輯值；`docs/ai/LOYAL_VIEW.md` §11、§12）。 */
export const LOYAL_FLOW_VIEW: LoyalFlowStrengths = { ...LOYAL_FLOW_LOGIC };

/**
 * 一個動作只算一次（位元 32，2026-12-17 Edward「忠臣的區間判斷法 打開 並且同時修正」）時的強度：從 `LOYAL_FLOW_LOGIC` 重校，
 * 讓 Edward 的排序題在「每個動作只算一次」下照樣成立（`docs/ai/LOYAL_VIEW.md` §16）。只改六項（值是現在的；12-17 第一版的值在括號裡）：
 * - copy、recipVictim 0.6、0.5 → 1.1（= recip）：「3 不認派過自己的 1、抄 2 的 9」是同一次提議；只算一次之後這一次提議最多就是 recip 那麼重，
 *   連坐（9）、被不認的人偏藍（1）只決定這份量怎麼分到各個世界。和 recip 一樣重 = 這一次提議的份量不變，只是形狀照 Edward 的讀法（Spot 2 的 9 被連坐、1 偏好）。
 * - whiteRecip 1.1 → 2.6（2.0）：坐過 A 的隊、之後外白一支不帶 A 卻帶了 A 的反對者的隊——自己前後不一致的外白（〈能力者〉§資訊與邏輯一致性），
 *   比隊長派一隊自己不上（leaderOff）重：〈外灑相關討論〉牌局範例一「1 是先派出 236 的人……9 的白球比較沒有邏輯，缺乏足夠證據支持」——
 *   同一群送出失敗任務的人裡，隊長自己的提議最說得通，沒有根據的外白最說不通。Edward Spot 3 的光譜 1 ＞ 4 ＞ 9 就是這一條。
 * - suddenWhite 0.5 → 1.0：之前有機會都沒開、隊長外灑洗我時突然跟著外白（Edward「19 突然也跟著開外白」）；只算一次之後它是 1 的那張外白最強的讀法。
 * - extend 0.6 → 1.5（1.1 = recip）：隊長帶回上一支隊的人（第 53 回合 Q1 的 4 派 459 帶回 1 的 149）是那一次提議主要的讀法；只算一次之後
 *   整次提議的份量就是它，和 copy 同一個理由（2026-12-18 改成整個形狀一起縮之後，Q1 的 1 要靠這一條才比 6、7、0 乾淨）。
 * - leaderOff 1.5 → 2.0（12-18 起）：隊長派一隊自己不上；見下面。
 */
// 2026-12-18 第二審查第 2 輪：跨層只算一次把原本的後驗讀提議的那一份（機器人桌的隊長視角 `viewpoint53`、梅林混合）也扣掉之後，
// 三項 Edward 排序題靠的讀法（4 派 378 自己不上 `leaderOff`、9 外白自己前後不一致的隊 `whiteRecip`、Q1 的 1 帶回上一支隊 `extend`）
// 一起約 ×4/3（2.0／1.5、2.6／2.0、1.5／1.1），三者之間的比例照舊（`whiteRecip` 比 `leaderOff` 重：〈外灑相關討論〉範例一）。
export const LOYAL_FLOW_VIEW_ONCE: LoyalFlowStrengths = { ...LOYAL_FLOW_LOGIC, copy: 1.1, recipVictim: 1.1, whiteRecip: 2.6, suddenWhite: 1.0, extend: 1.5, leaderOff: 2.0 };

/** 開關值對應的強度：位元 32（一個動作只算一次）= `LOYAL_FLOW_VIEW_ONCE`，否則 `LOYAL_FLOW_VIEW`。 */
export function loyalFlowStrengthsOf(phases: number): LoyalFlowStrengths {
  return (phases & LOYAL_FLOW_ACT_DEDUPE) !== 0 ? LOYAL_FLOW_VIEW_ONCE : LOYAL_FLOW_VIEW;
}

/**
 * 「這一桌多常這樣做」：先驗比例 r0（桌上還沒有別的同樣機會時，這個選擇有多常見）、先驗份量 a（機會少時的收縮）。
 * 每一個訊號都照這一桌的比例打折（Edward 2026-12-11：「1 家派 4 很常見、派 9 很少見」；常態 = 沒資訊）——見 `loyalTableWeight`。
 * r0 是起點（邏輯值，沒有為了過題調）：外白、外灑在真人桌少見；單獨空下一格、延伸比較常見。
 */
export const LOYAL_FLOW_TABLE_PRIOR = {
  recip: { r0: 0.25, a: 2 }, stack: { r0: 0.25, a: 2 }, snub: { r0: 0.5, a: 2 }, oppose: { r0: 0.5, a: 2 },
  white: { r0: 0.2, a: 2 }, leaderOff: { r0: 0.15, a: 2 }, quick: { r0: 0.3, a: 2 }, extend: { r0: 0.4, a: 2 }, gap: { r0: 0.4, a: 2 },
  // 2026-12-23 第 3–5 局：外白過一隊、自己派卻整隊不帶（少見，和外灑同一級）；兩紅之後的內黑（〈黑白球投票〉：兩紅之後內黑變多）。
  selfContra: { r0: 0.15, a: 2 }, innerBlack: { r0: 0.3, a: 2 },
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
  /** 階段位元：1 = 挑隊、2 = 投票；4 = 派西也讀（沒有 4 只有忠臣）；16 = 2026-12-15 的讀法（`LOYAL_FLOW_READS_1215`）；32 = 同一個動作只算最強的讀法（`LOYAL_FLOW_ACT_DEDUPE`）。 */
  phases: number;
  /** 讀第 1–maxRound 局的提議。 */
  maxRound: number;
  /** 忠臣再讀第 maxRound 局之後的提議與票（`LOYAL_FLOW_LATE_*` 位元；沒有 = 0 = 不讀）。 */
  late?: number;
  /** 把每一次派隊當成回應來讀（`leaderReads.ts` 的位元；沒有 = 不讀）。只有忠臣；派西的接點在派西那邊（#678）。 */
  leader?: number;
  /** 強度（沒給 = `LOYAL_FLOW_VIEW`）。 */
  strengths?: LoyalFlowStrengths;
}

/**
 * 這個座位在不在開關的範圍裡（藍方忠臣，位元 4 再加派西；10 人局；公開忠臣視角、紅方看忠臣視角都不動；
 * 梅林、派西投票時模仿的忠臣 `loyalVoteView` 跟真忠臣一樣讀），不看階段。
 * `BayesBelief` 的 ownView 只讀第 1 局也用這一條（範圍外的座位：派西〔沒有位元 4〕、梅林、紅方、非 10 人局照舊）。
 */
export function loyalFlowSeatApplies(cfg: LoyalFlowViewCfg | undefined, obs: PlayerObservation): boolean {
  if (!cfg || !((cfg.phases & 3) > 0)) return false;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good' || obs.myTeam !== 'good' || obs.redLoyalView === true) return false;
  if (obs.publicLoyalView === true && obs.loyalVoteView !== true) return false;
  if (!(obs.myRole === 'loyal' || ((cfg.phases & 4) !== 0 && obs.myRole === 'percival'))) return false;
  return (obs.allPlayerIds ?? []).length === 10;
}

/**
 * ownView 只讀第 1 局（`BayesOptions.ownView.loyalMaxRound`）用不用在這個決定：只在資訊流本身會讀的決定（= `loyalFlowViewApplies`；
 * 位元 2 只開投票時，挑隊照舊每局都讀 ownView；挑隊、投票以外的階段也照舊）。
 */
export function loyalFlowOwnViewApplies(cfg: LoyalFlowViewCfg | undefined, obs: PlayerObservation): boolean {
  // 第七輪（Gemini Low）：和資訊流本身同一個條件——資訊流不跑的決定（挑隊、投票以外的階段，或這個階段的位元關著），ownView 也照舊每局都讀。
  return loyalFlowViewApplies(cfg, obs);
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

/**
 * 2026-12-15：位元 16 開、位元 4 關時，派西不讀整個忠臣視角（真人重播：位元 4 讓派西的派隊變差，見 `PERCIVAL_CALIBRATION.md`〈2026-12-15 第四輪〉），
 * 只讀自己兩個拇指世界的一致性（`percivalConsistencyItems`）和「別人怎麼對待我」的那幾項（`PERCIVAL_SELF_TERMS`，第五輪）。條件和 `loyalFlowViewApplies` 相同（10 人局藍方、挑隊／投票照位元 1／2），只是角色是派西。
 * ownView 不受影響（派西不在 `loyalFlowSeatApplies` 的範圍裡）。
 */
export function percivalReadsOnlyApplies(cfg: LoyalFlowViewCfg | undefined, obs: PlayerObservation): boolean {
  if (!cfg || (cfg.phases & LOYAL_FLOW_READS_1215) === 0 || (cfg.phases & 4) !== 0 || obs.myRole !== 'percival') return false;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good' || obs.myTeam !== 'good' || obs.redLoyalView === true || obs.publicLoyalView === true) return false;
  if ((obs.allPlayerIds ?? []).length !== 10) return false;
  const bit = obs.gamePhase === 'team_select' ? 1 : obs.gamePhase === 'team_vote' ? 2 : 0;
  return (cfg.phases & bit) !== 0;
}

/** 一個訊號：a（紅 = aRed）且（有 b 時）b（紅 = bRed）的世界加 強度[term] × w。xor：a、b 一紅一藍。 */
export interface LoyalFlowItem {
  term: LoyalFlowTerm;
  a: string;
  b?: string;
  /**
   * 'red'：a 紅（有 b 時 b 也紅）；'redBlue'：a 紅、b 藍；'xor'：一紅一藍；
   * 'atLeast'：`group` 裡至少 `atLeast` 個紅（a = group 的第一個，只當標籤；2026-12-15 拇指世界的一致性讀法用）。
   */
  mode: 'red' | 'redBlue' | 'xor' | 'atLeast';
  /** 'atLeast' 的那一群人。 */
  group?: readonly string[];
  /** 'atLeast' 的門檻。 */
  atLeast?: number;
  /**
   * 'atLeast' 的另一種讀法（2026-12-15 Edward 補充、通用規則 R2）：同一個動作的兩種解釋——`group` 至少 `atLeast` 個紅，或 `orGroup` 至少 `orAtLeast` 個紅——
   * 任一個成立就加。兩種讀法在紅方人數上互斥時是兩個子假設（各自的紅、各自最好的隊），不平均成一個讀法（`PercivalFlowLead` 的 `cells`）。
   */
  orGroup?: readonly string[];
  orAtLeast?: number;
  /** 'atLeast' 另外要求這些座位是藍（例如「A 派錯的只可能是 Y」= Y 紅、A 是派錯的好人）。 */
  blue?: readonly string[];
  w: number;
  /** 說明（座位、哪一次提議）。 */
  why: string;
  /** 這個讀法屬於第幾局的提議（出過任務的局照 `LOYAL_FLOW_DONE_ROUND_DECAY` 衰減，已經乘進 w）。 */
  round?: number;
  /**
   * 反對類的讀法（snub、oppose、contra、recipVictim）：被反對的那一隊（較早的隊長 A 的隊）。派西的「隊長看得到的」（`percivalLeaderVision`）用它判斷
   * A 的隊有沒有跳過那個世界的莫甘娜。
   */
  opposed?: readonly string[];
  /** 給人看的白話（覆盤的寫法，只有拇指世界的一致性讀法有；`percivalFlowPlain` 用）。 */
  plain?: string;
  /** 理由可以接在哪幾次提議後面（「第幾局-第幾次」）；沒有 = `act` 那一次。份量一律算在 `act`。 */
  tells?: readonly string[];
  /** 這些座位任何一個是紅的世界不讀這一項（派西的「隊長看得到的」；沒有 = 每個世界都讀）。 */
  offIfRed?: readonly string[];
  /**
   * 這一項讀的是哪一個動作（「第幾局-第幾次:座位」——隊長的提議或某一張外白；`LOYAL_FLOW_ACT_DEDUPE` 用：同一個動作在每個世界只取最強的讀法）。
   * 沒有 = 自己一個動作。
   */
  act?: string;
  /** 同一個動作裡要先加起來才算「一種讀法」的那幾項（`whiteRegion`：一張外白平分給隊外每個人；`hostileOther`：平分給被排除的人）。 */
  reading?: string;
  /**
   * `twoMates` 用：不可能同時成立的兩邊「帶隊友」讀法（同一份清單裡的項）。只留比較重的一邊，扣掉比較輕的那一邊。一個動作只算一次時（位元 32），
   * 扣的是縮完之後真的還留在那個世界的份量，不是 `w`（縮之前的）。
   */
  rivals?: readonly [readonly LoyalFlowItem[], readonly LoyalFlowItem[]];
}

// 強制局（第 5 次）沒有票（紀錄上是全體贊成）：沒有外白。
const outsideWhites = (v: VoteRecord): string[] =>
  v.attempt >= 5 ? [] : Object.entries(v.votes ?? {}).filter(([id, yes]) => yes && id !== v.leader && !v.team.includes(id)).map(([id]) => id);
const tag = (v: VoteRecord): string => `${v.round}-${v.attempt}`;
const popc = (x: number): number => { let c = 0; for (let y = x; y; y &= y - 1) c++; return c; };

/**
 * 第 maxRound 局之後（`late`，#589）不讀的六種讀法——在第 1、2 局是 Edward 的讀法，後面的局百科不這樣講，真人牌譜也不成立：
 * - `copy`、`stack`：出過任務之後大家照同一份公開資訊選人，抄、疊是跟風，不是新的證據（〈跟風與資訊瀑布〉「你的照派不是新證據，別人的照派也不是」）。
 * - `leaderOff`：外灑本身好人、壞人都有理由（〈外灑〉動機：改變尾派、給資訊、送隊友），只讀成洗尾（`washTail`）。
 * - `pushedFail`：第 3 局起外白提前出發的隊約一半會失敗（〈外白〉好效益與分級使用），不能因為失敗就說外白的人是紅；失敗本身由原本的後驗讀。
 * - `hostileOther`、`contra`（含 `contraPick`）：Spot 3、第 53 回合 Q1 都是第 1 局的題。真人牌譜第 3 局以後 16 次裡 1 次、19 次裡 6 次成立，比隨便挑還少。
 *   `contra` 在掃描時就跳過，那一對照樣是單純的 `oppose`。
 */
const LATE_SKIP: ReadonlySet<LoyalFlowTerm> = new Set<LoyalFlowTerm>(['copy', 'stack', 'leaderOff', 'pushedFail', 'hostileOther']);

/** 讀進來的提議：第 1–maxRound 局、非強制。 */
export function loyalFlowRecords(obs: PlayerObservation, maxRound: number): VoteRecord[] {
  return (obs.voteHistory ?? []).filter((v) => v.round <= maxRound && v.attempt < 5 && Array.isArray(v.team) && v.team.length > 0);
}

/** `late`（`LOYAL_FLOW_LATE_ROUNDS`）：第 1–maxRound 局照舊（非強制）；之後的局讀第 1–4 次，位元 `LOYAL_FLOW_LATE_FORCED` 再加強制局。 */
function lateFlowRecords(obs: PlayerObservation, maxRound: number, late: number): VoteRecord[] {
  const forced = (late & LOYAL_FLOW_LATE_FORCED) !== 0;
  return (obs.voteHistory ?? []).filter((v) => Array.isArray(v.team) && v.team.length > 0 && (v.attempt < 5 || (forced && v.round > maxRound)));
}

/**
 * 第 `round` 局開始之前，任務與湖的結果已經講過的人（`late`，#589；〈入門行動方針〉任務結果 > 湖中 > 派票＋黑白球）：
 * - `backed`（有結果撐腰）：坐過零失敗的任務，或被湖宣好。帶這些人（帶回、延伸）是在讀結果，不是在回應前面的提議（〈解讀前人派票〉§照派：重用成功隊是另一回事）。
 * - `tainted`（被結果點名）：坐過出現失敗牌的任務（第 4 局一張失敗仍開藍也算：公開「組合內至少一壞」），或湖宣壞的兩個人（持湖的人與被湖的人至少一壞，
 *   〈入門行動方針〉湖中女神線）。不帶這些人（不認、反對）是在讀結果，不是在修正前面的隊長（〈解讀前人派票〉§區間要追到源頭：源頭是任務結果）。
 * - `noChoice`：沒被點名的人一隊就坐得下（0:2 常常只剩三、四個）。這時帶他們也是照著結果走，沒有別人可以挑
 *   （`docs/ai/LOYAL_VIEW.md` §5：出過任務之後大家都選那幾個人是在讀任務結果，不是疊）；還有得挑的時候（1:1 有六個），挑誰就是他的看法。
 * 兩邊都有的人（坐過零失敗的任務、後來又坐到有失敗牌的任務）帶或不帶都是在讀結果。兩邊都沒有的人（結果沒講到）照派票讀。
 */
export function lateClasses(obs: PlayerObservation, round: number): { backed: ReadonlySet<string>; tainted: ReadonlySet<string>; noChoice: boolean } {
  const qs = (obs.questHistory ?? []).filter((q) => q.round < round);
  const tainted = new Set<string>(qs.filter((q) => failCards(q) > 0).flatMap((q) => q.team));
  const backed = new Set<string>(qs.filter((q) => failCards(q) === 0).flatMap((q) => q.team));
  for (const l of obs.lakeHistory ?? []) {
    if (l.round >= round) continue;
    if (l.declaredClaim === 'evil') { tainted.add(l.holderId); tainted.add(l.targetId); } else if (l.declaredClaim === 'good') backed.add(l.targetId);
  }
  const seats = obs.allPlayerIds ?? [];
  return { backed, tainted, noChoice: seats.filter((id) => !tainted.has(id)).length <= (AVALON_CONFIG[seats.length]?.questTeams?.[round - 1] ?? 0) };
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
  opts: { reads1215?: boolean; late?: number; offTailOnly?: boolean } = {},
): LoyalFlowItem[] {
  const me = obs.myPlayerId;
  const all = obs.voteHistory ?? [];
  // 2026-12-23 `late`（#589）：第 maxRound 局之後的提議也讀；關著（0）時和以前逐位元相同。
  const late = opts.late ?? 0;
  const lateOn = (late & LOYAL_FLOW_LATE_ROUNDS) !== 0;
  const vh = lateOn ? lateFlowRecords(obs, maxRound, late) : loyalFlowRecords(obs, maxRound);
  const out: LoyalFlowItem[] = [];
  if (vh.length === 0) return out;
  // 第 maxRound 局之後：照著任務、湖的結果走的選擇不算派票資訊（`lateClasses`）。agreeOK = 帶這個人算不算派票資訊；dropOK = 不帶這個人算不算。
  // 第 1–maxRound 局一律算（和以前一樣）。
  const isLate = (round: number): boolean => lateOn && round > maxRound;
  const classMemo = new Map<number, ReturnType<typeof lateClasses>>();
  const classesOf = (round: number): ReturnType<typeof lateClasses> => {
    let c = classMemo.get(round);
    if (!c) { c = lateClasses(obs, round); classMemo.set(round, c); }
    return c;
  };
  const agreeOK = (id: string, round: number): boolean => {
    if (!isLate(round)) return true;
    const { backed, tainted, noChoice } = classesOf(round);
    return !backed.has(id) && (!noChoice || tainted.has(id));
  };
  const dropOK = (id: string, round: number): boolean => !isLate(round) || !classesOf(round).tainted.has(id);
  /** 那一局要幾張失敗牌任務才失敗（第 4 局保護局 2 張）。 */
  const failsNeeded = (round: number): number => AVALON_CONFIG[(obs.allPlayerIds ?? []).length]?.questFailsRequired?.[round - 1] ?? 1;
  /** 這一隊有幾個人沒有結果撐腰（結果沒講到的人，或被結果點名的人）。0 = 整隊都是結果支持的人。 */
  const offResults = (v: VoteRecord): number => { const { backed, tainted } = classesOf(v.round); return v.team.filter((id) => !backed.has(id) || tainted.has(id)).length; };
  /**
   * 這一隊已經出過任務（第 maxRound 局之後）：任務結果 > 派票＋黑白球（〈入門行動方針〉），這一次提議的黑白球和外灑都不再讀——票和結果合起來怎麼讀，原本的後驗已經讀了。
   * 真人牌譜（2,273 局，第 3–5 局）：失敗的隊，開外白的人是紅 51%、沒開的 33%，尾家是紅兩邊一樣（48%、47%）；外白說的是開白球的人自己，不是尾家。
   * 做選擇的當下還不知道結果，所以照樣算一次機會（「這一桌多常這樣做」）。
   */
  const gone = (v: VoteRecord): boolean => isLate(v.round) && v.approved === true && (obs.questHistory ?? []).some((q) => q.round === v.round);
  /** 讀進來的提議（`quick` 掃的是整個 `voteHistory`）。 */
  const lateSet = new Set<VoteRecord>(vh);
  /** 這一次提議那一局的尾家（第 5 次＝強制局的隊長；隊長每提議一次往下一家）。 */
  const tailOf = (v: VoteRecord): string | undefined => {
    const seats = obs.allPlayerIds ?? [];
    const il = seats.indexOf(v.leader);
    return il >= 0 && v.attempt >= 1 && v.attempt <= 5 ? seats[(il + 5 - v.attempt) % seats.length] : undefined;
  };
  const failedRound = new Set((obs.questHistory ?? []).filter(missionFailed).map((q) => q.round));
  const disjoint = (a: readonly string[], b: readonly string[]): boolean => !a.some((id) => b.includes(id));
  const P = LOYAL_FLOW_TABLE_PRIOR;
  /**
   * 「這一桌多常這樣做」：opps 是別人（不是我）的同樣的機會，at = 做這個選擇的那一次提議的索引（照時間順序）。
   * - 第七輪（Codex High）：只用**這一次提議之前**的機會（at < 這一次）——後面才出現的提議不回頭改前面那一次提議的意思
   *   （〈換位思考〉§二、讀別人 1：列出他當時看得到的公開資訊；派票要連續讀）。同一次提議上別人的票也不算（同時投的，不在「之前」）。
   * - 第七輪（Gemini High）：機會和「也這樣做」照**做選擇的人的位置**定義——他看不到誰是觀察者：我只是普通的一個座位、我的提議只是普通的一次提議
   *   （掃描時已知是藍的座位 = `NOBODY`）。我知道自己是藍只用在「這個選擇對我代表什麼」（計分），不用在「這一桌多常這樣做」
   *   （〈換位思考〉§七、常見錯誤：只用自己的身分看別人）。所有比例（recip、stack、snub、keep、oppose、外白、leaderOff、quick、extend、空格）一律如此。
   * same(x) = 不算進比例的機會（同一位隊長自己的其他選擇）。
   */
  const tableW = <T extends { at: number; hit: boolean }>(opps: readonly T[], at: number, same: (x: T) => boolean, prior: { r0: number; a: number }): number => {
    const others = opps.filter((x) => x.at < at && !same(x));
    return loyalTableWeight(others.filter((x) => x.hit).length, others.length, prior);
  };
  /** 掃描「這一桌多常這樣做」時用的「已知是藍的座位」：沒有（做選擇的人不知道誰是觀察者）。 */
  const NOBODY = '';
  const none = (): boolean => false;

  // 1. 隊長合理度。
  if (ratD) {
    all.forEach((v, i) => {
      if (v.leader === me || v.round > maxRound || v.attempt >= 5) return;
      const d = ratD[i];
      if (d !== null && d !== undefined && d > 0) out.push({ term: 'rat', a: v.leader, mode: 'red', w: d, why: `${tag(v)} ${v.leader} d=${d.toFixed(2)}`, round: v.round });
    });
  }

  // 2a. recip：機會與違反（給「這一桌多常這樣做」用）。
  // g = 已知是藍的座位：計分用 me，「這一桌多常這樣做」用 NOBODY（做選擇的人的位置）。
  type Recip = { j: number; B: string; A: string; aTeam: readonly string[]; copied: string[] };
  const recipScan = (g: string): { j: number; at: number; B: string; round: number; hit: boolean; viol: Recip | null }[] => {
    const res: { j: number; at: number; B: string; round: number; hit: boolean; viol: Recip | null }[] = [];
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
          // 計分時我（已知是好人）派的隊不算「A 的反對者」：讀我自己的提議永遠不是敵意（〈視角與區間派票法〉§視角：帶入自己的好人身分）。
          if (vo.leader === A || vo.leader === B || vo.leader === g || vo.round !== vb.round || !disjoint(vo.team, va.team)) continue;
          // 抄過來的人不含「在 O 之前自己當過隊長的人」：帶一個更早的隊長是在回應他自己的那一次提議（〈換位思考〉§二、讀別人：派票要連續讀），
          // 不是在信 O 的資訊（百科〈覆盤 - 第一局模擬題〉三、第二場：4 的 148 帶 1 是「1 是好人、但 1 派得全錯」，不是抄 3 的 169）。
          const earlierLeaders = new Set(vh.slice(0, o).filter((q) => q.round === vb.round).map((q) => q.leader));
          const copyable = vo.team.filter((id) => id !== B && id !== g && !earlierLeaders.has(id) && agreeOK(id, vb.round));
          // 第 maxRound 局之後：A 被結果點名（不帶他是在讀結果），或對面的隊沒有他自己挑的人可以抄 → 讀不出東西，不算一次機會。
          if (isLate(vb.round) && (!dropOK(A, vb.round) || copyable.length === 0)) continue;
          opp = true;
          if (vb.team.includes(A)) continue;
          const copied = copyable.filter((id) => vb.team.includes(id));
          if (copied.length > 0) viol = { j, B, A, aTeam: va.team, copied };
        }
      }
      if (opp) res.push({ j, at: j, B, round: vb.round, hit: viol !== null, viol });
    });
    return res;
  };
  const recipOpp = recipScan(me);
  const recipRate = recipScan(NOBODY);
  const recipW = new Map<number, number>();
  for (const r of recipOpp) {
    if (!r.viol) continue;
    const f = tableW(recipRate, r.j, (x) => x.B === r.B, P.recip);
    recipW.set(r.j, f);
    const v = vh[r.j];
    out.push({ term: 'recip', a: r.B, mode: 'red', w: f, why: `${tag(v)} ${r.B} 不認 ${r.viol.A}、抄 ${r.viol.copied.join(',')}（權重 ${f.toFixed(2)}）`, round: r.round });
    if (r.viol.A !== me) out.push({ term: 'recipVictim', a: r.B, b: r.viol.A, mode: 'redBlue', w: f, why: `${tag(v)} ${r.B} 紅 → ${r.viol.A} 偏藍`, round: r.round, opposed: r.viol.aTeam });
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
  type Stack = { j: number; at: number; L: string; round: number; hit: boolean; xs: string[]; pickers: Map<string, string[]> };
  const stackScan = (g: string): Stack[] => {
    const res: Stack[] = [];
    vh.forEach((v, j) => {
      const L = v.leader;
      if (L === me) return;
      const earlier = vh.slice(0, j).filter((q) => q.round === v.round);
      const pickers = new Map<string, string[]>();
      for (const X of new Set(earlier.flatMap((q) => q.team))) {
        if (X === L || X === g) continue;
        const ps = new Set(earlier.filter((q) => q.leader !== L && q.leader !== X && q.leader !== g && q.team.includes(X)).map((q) => q.leader));
        if (ps.size >= 2) pickers.set(X, [...ps]);
      }
      if (pickers.size === 0) return;
      const xs = v.team.filter((X) => pickers.has(X));
      res.push({ j, at: j, L, round: v.round, hit: xs.length > 0, xs, pickers });
    });
    return res;
  };
  const stackOpp = stackScan(me);
  const stackRate = stackScan(NOBODY);
  for (const s of stackOpp) {
    if (!s.hit) continue;
    const f = tableW(stackRate, s.j, (x) => x.L === s.L, P.stack);
    if (f === 0) continue;
    const v = vh[s.j];
    out.push({ term: 'stack', a: s.L, mode: 'red', w: f, why: `${tag(v)} ${s.L} 疊 ${s.xs.map((X) => `${X}（${s.pickers.get(X)!.join(',')} 都選過）`).join('、')}（權重 ${f.toFixed(2)}）`, round: s.round });
    for (const X of s.xs) addCopy(s.j, s.L, X, f, `${tag(v)} ${s.L} 疊 ${X}`);
  }
  out.push(...copyOf.values());

  // 2c. snub：B 坐過 A 的隊，B 的隊上一個 A 的隊員都沒有（照這一桌多常這樣打折）。只配同一局的提議（中間出過任務就照任務結果讀，〈入門行動方針〉§根本性原則）；
  // 「這一桌的比例」只用 B 這一次提議之前的配對（一次提議算一次，不讓同一次提議自己稀釋自己；後面的提議不回頭改它的意思）。
  type Snub = { j: number; at: number; i: number; A: string; B: string; round: number; hit: boolean };
  const snubScan = (g: string): Snub[] => {
    const res: Snub[] = [];
    vh.forEach((vb, j) => {
      const B = vb.leader;
      if (B === me) return;
      const seen = new Set<string>();
      for (let i = 0; i < j; i++) {
        const va = vh[i];
        const A = va.leader;
        if (A === B || A === g || va.round !== vb.round || seen.has(A) || !va.team.includes(B)) continue;
        seen.add(A);
        const kept = va.team.filter((id) => id !== B && id !== g && vb.team.includes(id));
        // 第 maxRound 局之後：帶回的全是有結果撐腰的人，或沒帶的全是被結果點名的人 = 照著結果走，不是帶回也不是整隊不認（不算一次機會）。
        if (isLate(vb.round) && (kept.length > 0 ? !kept.some((id) => agreeOK(id, vb.round)) : !va.team.some((id) => id !== B && id !== g && dropOK(id, vb.round)))) continue;
        res.push({ j, at: j, i, A, B, round: vb.round, hit: kept.length === 0 });
      }
    });
    return res;
  };
  const snubOpp = snubScan(me);
  const snubRate = snubScan(NOBODY);
  const keepRate = snubRate.map((x) => ({ ...x, hit: !x.hit }));
  const keepPrior = { r0: 1 - P.snub.r0, a: P.snub.a };
  snubOpp.forEach((s) => {
    // 整隊不認：一紅一藍（這一桌越少這樣做越有資訊）；有帶回 A 的人：同一邊（這一桌越少帶回越有資訊；大家都帶回 = 沒資訊）。
    if (s.hit) {
      const f = tableW(snubRate, s.j, none, P.snub);
      if (f > 0) out.push({ term: 'snub', a: s.A, b: s.B, mode: 'xor', w: f, why: `${tag(vh[s.j])} ${s.B} 整隊不認 ${s.A}（權重 ${f.toFixed(2)}）`, round: s.round, opposed: vh[s.i].team });
    } else {
      const f = tableW(keepRate, s.j, none, keepPrior);
      if (f > 0) out.push({ term: 'keep', a: s.A, b: s.B, mode: 'xor', w: -f, why: `${tag(vh[s.j])} ${s.B} 帶回 ${s.A} 的人（權重 ${f.toFixed(2)}）`, round: s.round });
    }
  });

  // 2d. oppose：D 的隊和同一局更早 A 的隊完全不重疊（D 反對 A）→ D、A 一紅一藍（我是藍，前面的隊長至少有一個不是忠臣：反對是在放資訊；照這一桌多常完全不重疊打折，
  // 比例拿掉 D 這一次提議出現在裡面的所有配對——後面回應的、前面被回應的都算）。同一對 (A, D) 被 contra 讀到時只算一次（取 oppose、contra 裡比較強的那一個；見 6b）。
  type Opp = { j: number; at: number; i: number; D: string; A: string; round: number; hit: boolean };
  const oppScan = (g: string): Opp[] => {
    const res: Opp[] = [];
    vh.forEach((v, j) => {
      const D = v.leader;
      if (D === me) return;
      const seen = new Set<string>();
      for (let i = 0; i < j; i++) {
        const q = vh[i];
        if (q.leader === D || q.leader === g || q.round !== v.round || seen.has(q.leader)) continue;
        seen.add(q.leader);
        // 第 maxRound 局之後：A 的隊全是被結果點名的人時，一個都不帶是在讀結果，不是反對 A（不算一次機會）。我也算：完全不重疊本來就要看我在不在。
        if (isLate(v.round) && !q.team.some((id) => id !== D && dropOK(id, v.round))) continue;
        res.push({ j, at: j, i, D, A: q.leader, round: v.round, hit: disjoint(q.team, v.team) });
      }
    });
    return res;
  };
  const oppOpp = oppScan(me);
  const oppRate = oppScan(NOBODY);
  const opposeW = (j: number, A: string): number => {
    const o = oppOpp.find((x) => x.j === j && x.A === A);
    return o && o.hit ? tableW(oppRate, o.j, none, P.oppose) : 0;
  };
  const opposeItems = new Map<string, LoyalFlowItem>();
  for (const o of oppOpp) {
    if (!o.hit) continue;
    const f = opposeW(o.j, o.A);
    if (f > 0) opposeItems.set(`${o.j}|${o.A}`, { term: 'oppose', a: o.D, b: o.A, mode: 'xor', w: f, why: `${tag(vh[o.j])} ${o.D} 反對 ${o.A}（權重 ${f.toFixed(2)}）`, round: o.round, opposed: vh[o.i].team });
  }

  // 3. 白球。外白的機會 = 每一次（非強制、第 1–maxRound 局；`late` 開著時再加之後的局）提議上、不在隊上的非隊長（不是我）的一票；照這一桌多常外白打折（一直外白 = 沒資訊，
  // 〈為什麼不該亂開場外白球〉§所謂「亂開」）。只用這一次提議之前的提議上的票（同一次提議上的票是同時投的）；我的提議、有我的隊也照樣是機會（投票的人的位置）。
  const whiteOpp: { at: number; X: string; hit: boolean }[] = [];
  // 第 maxRound 局之後，白一支結果支持的隊 = 照著結果放行（〈入門行動方針〉任務結果 > 湖中 > 派票＋黑白球），這一張外白不讀，也不算一次機會。
  // 結果支持 = 隊上沒有結果撐腰的人不夠讓任務失敗（〈解讀前人派票〉重用成功隊是另一回事；第 4 局要兩張失敗，〈尾家〉4-5 保護局、〈聽牌與決勝局〉
  // 「可以容許一個不確定的人」，所以要兩個人才算）。只是沒被點名、從來沒出過任務的人不算撐腰；但沒被點名的人一隊就坐得下（`noChoice`）、
  // 隊上又全是他們時，也是照著結果走。第 1–maxRound 局一律讀（和以前一樣）。
  const cleanTeam = (v: VoteRecord): boolean => { const { tainted, noChoice } = classesOf(v.round); return noChoice && v.team.every((id) => !tainted.has(id)); };
  const resultsTeam = (v: VoteRecord): boolean => isLate(v.round) && (offResults(v) < failsNeeded(v.round) || cleanTeam(v));
  const readWhites = (v: VoteRecord): string[] => (resultsTeam(v) || gone(v) ? [] : outsideWhites(v));
  vh.forEach((v, j) => {
    // 強制局沒有票（`late` 才會讀到強制局）。
    if (v.attempt >= 5 || resultsTeam(v)) return;
    for (const [id, yes] of Object.entries(v.votes ?? {})) if (id !== me && id !== v.leader && !v.team.includes(id)) whiteOpp.push({ at: j, X: id, hit: yes === true });
  });
  const whiteW = (j: number): number => tableW(whiteOpp, j, none, P.white);
  vh.forEach((v, j) => {
    // 我的提議永遠不當白球讀法的對象（〈視角與區間派票法〉§視角：我知道自己是藍；〈阿瓦隆名詞介紹 - 黑白球投票〉§三、外白〈藍方〉：外白 = 贊成我這一整組）：
    // 不算 hostile、不讓人變成 hostileOther、不當 whiteRecip 被白的那一支、也不當 pushedFail 被衝的那一支。
    if (v.leader === me) return;
    const whites = readWhites(v).filter((id) => id !== me);
    if (whites.length === 0) return;
    const withMe = v.team.includes(me);
    if (!withMe) {
      // 第 maxRound 局之後：我被結果點名時，不帶我是讀結果，不是對我的敵意（〈黑白球投票〉：尾家先前上過失敗任務時，外白比例也明顯較高）。
      if (dropOK(me, v.round)) for (const X of whites) {
        const f = whiteW(j);
        if (f > 0) out.push({ term: 'hostile', a: X, mode: 'red', w: f, why: `${tag(v)} ${X} 外白沒有我的隊（權重 ${f.toFixed(2)}）`, round: v.round });
      }
    } else {
      // 只看同一局更早的提議（中間出過任務就照任務結果讀）；X 對這一次提議的敵意總量 = 1，平分給被排除的 Y（Y 多不會讓 X 變得更紅）。
      // 〈阿瓦隆名詞介紹 - 黑白球投票〉§三、外白〈藍方〉：外白 = 贊成整個組合、不信任目前的尾派。
      const ys = new Set<string>();
      for (const q of vh.slice(0, j)) if (q.round === v.round && q.leader !== me && !q.team.includes(me)) for (const y of outsideWhites(q)) if (y !== me && !v.team.includes(y)) ys.add(y);
      for (const X of whites) {
        const targets = [...ys].filter((Y) => Y !== X);
        const f = whiteW(j);
        if (f > 0) for (const Y of targets) out.push({ term: 'hostileOther', a: X, b: Y, mode: 'redBlue', w: f / targets.length, why: `${tag(v)} ${X} 的白對 ${Y} 有敵意${targets.length > 1 ? `（1/${targets.length}）` : ''}`, round: v.round });
      }
    }
    // whiteRecip：X 坐過 A 的隊，白一支不帶 A、帶了 A 的反對者的人的隊。
    for (const X of whites) {
      let hit: string | null = null;
      let hitTeam: readonly string[] = [];
      for (let i = 0; i < j && !hit; i++) {
        const va = vh[i];
        const A = va.leader;
        if (A === X || va.round !== v.round || !va.team.includes(X) || v.team.includes(A) || v.leader === A || !dropOK(A, v.round)) continue;
        for (let o = i + 1; o < j && !hit; o++) {
          const vo = vh[o];
          if (vo.leader === A || vo.leader === me || vo.round !== v.round || !disjoint(vo.team, va.team)) continue;
          if (vo.team.some((id) => id !== X && id !== me && v.team.includes(id) && agreeOK(id, v.round))) { hit = A; hitTeam = va.team; }
        }
      }
      const f = hit ? whiteW(j) : 0;
      if (hit && f > 0) {
        out.push({ term: 'whiteRecip', a: X, mode: 'red', w: f, why: `${tag(v)} ${X} 坐過 ${hit} 的隊、卻白反對 ${hit} 的那一邊（權重 ${f.toFixed(2)}）`, round: v.round });
        if (hit !== me) out.push({ term: 'recipVictim', a: X, b: hit, mode: 'redBlue', w: f, why: `${tag(v)} ${X} 紅 → ${hit} 偏藍`, round: v.round, opposed: hitTeam });
      }
    }
  });
  vh.forEach((v, j) => {
    if (v.leader === me || !(v.approved && failedRound.has(v.round))) return;
    for (const X of outsideWhites(v)) {
      if (X === me) continue;
      const f = whiteW(j);
      if (f > 0) out.push({ term: 'pushedFail', a: X, mode: 'red', w: f, why: `${tag(v)} ${X} 衝失敗的隊（權重 ${f.toFixed(2)}）`, round: v.round });
    }
  });

  // 4. leaderOff：隊長自己不上、隊上也沒有我。第 1 局第 1 次不算（沒有可評估的合理性）；這一局後面還輪得到我派（洗掉我的尾派）= 1，否則 0.5；
  // 照這一桌多常外灑打折（機會 = 這一次之前每一次別人當隊長的提議，「也這樣做」= 隊長自己不上——隊長的位置：帶不帶我、是不是第 1 局第 1 次都一樣是外灑；
  // 〈外灑相關討論〉§外灑的動機或原因：大家都外灑時外灑不是在洗我）。
  const ring = obs.allPlayerIds ?? [];
  // 第 maxRound 局之後（只給 8b 的 `washTail` 用）：派結果支持的隊、強制局（後面沒有人可洗）不算一次機會。
  const offOpp = vh.flatMap((v, j) => (v.leader === me || v.attempt >= 5 || resultsTeam(v) ? [] : [{ at: j, hit: !v.team.includes(v.leader) }]));
  vh.forEach((v, j) => {
    if (v.leader === me || v.team.includes(v.leader) || v.team.includes(me) || (v.round === 1 && v.attempt === 1)) return;
    const n = ring.length;
    const im = ring.indexOf(me);
    const il = ring.indexOf(v.leader);
    const k = n > 0 && im >= 0 && il >= 0 ? (((im - il) % n) + n) % n : 0;
    // 這一局後面還輪得到我派（第 attempt 次之後還有 5 − attempt 次；1-4 外灑時 5 家 = 尾派）：外灑想改的是我這一局的派票。
    const washesMine = k >= 1 && k <= 5 - v.attempt;
    // `leaderReads` 位元 64（#678）：只有洗掉我的尾派才算足份。真人牌譜：我這一局後面還輪得到、但不是尾家時，外灑的隊長是紅 32%（第 1 局）、43%（第 2 局），
    // 足份會信到 63%。
    const full = opts.offTailOnly ? washesMine && k === 5 - v.attempt : washesMine;
    const f = tableW(offOpp, j, none, P.leaderOff);
    if (f > 0) out.push({ term: 'leaderOff', a: v.leader, mode: 'red', w: f * (full ? 1 : 0.5), why: `${tag(v)} ${v.leader} 外灑、不帶我${washesMine ? `（這一局後面還輪得到我派：${k === 5 - v.attempt ? '洗掉我的尾派' : '改我的派票'}）` : ''}（權重 ${f.toFixed(2)}）`, round: v.round });
  });

  // 5. quick：隊長選了上一次提議（同一局、非強制、沒有通過）剛隊外白的人。通過的提議出了任務，之後選誰是在讀任務結果（〈入門行動方針〉§根本性原則）。
  // 機會 = 上一次提議有外白（不是這位隊長；計分時也不是我）的每一次提議；照這一桌（這一次之前）多常「馬上選剛外白的人」打折。at 用 `all` 的索引。
  type Quick = { j: number; at: number; round: number; hit: boolean; leader: string; xs: string[] };
  const quickScan = (g: string): Quick[] => {
    const res: Quick[] = [];
    all.forEach((v, j) => {
      if (j === 0 || v.leader === me || (v.round <= maxRound ? v.attempt >= 5 : !lateSet.has(v))) return;
      const prev = all[j - 1];
      if (prev.attempt >= 5 || prev.round !== v.round || prev.approved) return;
      // 第 maxRound 局之後：剛外白的人有結果撐腰時，選他是在讀結果。
      const cand = readWhites(prev).filter((id) => id !== g && id !== v.leader && agreeOK(id, v.round));
      if (cand.length === 0) return;
      const xs = cand.filter((id) => v.team.includes(id));
      res.push({ j, at: j, round: v.round, hit: xs.length > 0, leader: v.leader, xs });
    });
    return res;
  };
  const quickRate = quickScan(NOBODY);
  for (const q of quickScan(me)) {
    if (!q.hit) continue;
    const f = tableW(quickRate, q.j, none, P.quick);
    if (f > 0) out.push({ term: 'quick', a: q.leader, mode: 'red', w: f, why: `${tag(all[q.j])} ${q.leader} 馬上選 ${q.xs.join(',')}（權重 ${f.toFixed(2)}）`, round: q.round });
  }

  // 6. extend：B 帶了我、帶回 A 的人、沒有任何反對 A 那一邊的人（B 也不在反對 A 的隊上：那是 recip）。
  // A、O、B 在同一局（中間出過任務就照任務結果讀）；extend 每一對 (A, B) 一次，extendLeader 每一次提議一次。
  // 「這一桌多常延伸」（第七輪，Gemini High）：一次提議一個機會（和 recip、stack 一樣）——這一次之前、別人當隊長、前面至少有一隊可以延伸（被不含 B 的隊完全不重疊地反對過）；
  // 「也這樣做」= 延伸了其中至少一隊（隊長的位置：帶不帶我都算——他不知道我是藍）。以前一對 (A, B) 一個機會：兩隊互相反對時同一次提議不可能兩隊都延伸，
  // 比例永遠到不了「每一次都延伸 = 0」。extendLeader、extendReject 是同一個選擇（延伸）的另外兩面，用同一個權重。
  type Ext = { j: number; at: number; eligible: string[]; extended: string[]; hit: boolean };
  /** B 之後的下一任隊長（座位順序的下一家；第 4 次提議時 = 強制局的隊長）。 */
  const nextLeaderOf = (B: string): string | undefined => {
    const k = ring.indexOf(B);
    return k >= 0 && ring.length > 0 ? ring[(k + 1) % ring.length] : undefined;
  };
  const extScan = (g: string, needG: boolean): Ext[] => {
    const res: Ext[] = [];
    vh.forEach((vb, j) => {
      const B = vb.leader;
      if (B === me) return;
      const seen = new Set<string>();
      const eligible: string[] = [];
      const extended: string[] = [];
      for (let i = 0; i < j; i++) {
        const va = vh[i];
        const A = va.leader;
        if (A === B || A === g || va.round !== vb.round || seen.has(A)) continue;
        const opp = vh.slice(0, j).filter((vo) => vo !== va && vo.round === vb.round && vo.leader !== A && vo.leader !== B && vo.leader !== g && disjoint(vo.team, va.team));
        if (opp.length === 0 || opp.some((vo) => vo.team.includes(B))) continue;
        // 第 maxRound 局之後：A 的隊沒有他自己挑的人（全是照著結果走）→ 帶回誰都讀不出延伸，不算一次機會。
        if (isLate(vb.round) && !va.team.some((id) => id !== B && id !== g && agreeOK(id, vb.round))) continue;
        seen.add(A);
        eligible.push(A);
        // 第八輪（Edward 2026-12-12，大原則、不是鐵邏輯）：和 A 的隊唯一的重疊只有 B 的下一任隊長 = 不算延伸 A
        // （帶下一任隊長是常見、資訊少的選擇——「4 是下一個隊長……4 是次佳選擇」；Edward「AI 改成『只把下一個隊長帶回來，不算延伸』……你可以先這樣理解」）。
        // 計分和「這一桌多常延伸」都用這一條（做選擇的人的位置：下一任隊長是誰，B 看得到）；這一次提議仍是一次延伸的機會，只是沒有「也這樣做」。
        // 「重疊」看兩隊真的交集（〈延伸與修正〉§延伸：延伸＝認同 A 的隊伍資訊）——延伸本身和「只有下一任隊長」的例外用同一個交集（Codex／Gemini 複查第八輪）：
        // 帶 A 本人只有在 A 在自己的隊上時才算帶回 A 的隊伍資訊（A 不在自己隊上時，B 帶 A 不是延伸）。
        // 交集非空 ⇒ 兩隊不是完全不重疊 ⇒ 同一對 (A, B) 不會同時是 extend 和 oppose。
        // 第 maxRound 局之後：有結果撐腰的人不算帶回 A 的人，也不算帶了反對 A 那一邊的人（帶他們是在讀結果）。
        const teamOverlap = va.team.filter((id) => id !== B && id !== g && vb.team.includes(id) && agreeOK(id, vb.round));
        const onlyNext = teamOverlap.length === 1 && teamOverlap[0] === nextLeaderOf(B);
        if ((!needG || vb.team.includes(g)) && teamOverlap.length > 0 && !onlyNext && !opp.some((vo) => vo.team.some((id) => id !== g && vb.team.includes(id) && agreeOK(id, vb.round)))) extended.push(A);
      }
      if (eligible.length > 0) res.push({ j, at: j, eligible, extended, hit: extended.length > 0 });
    });
    return res;
  };
  const extRate = extScan(NOBODY, false);
  for (const e of extScan(me, true)) {
    if (!e.hit) continue;
    const vb = vh[e.j];
    const j = e.j;
    const B = vb.leader;
    const extended = e.extended;
    const f = tableW(extRate, j, none, P.extend);
    if (f === 0) continue;
    for (const A of extended) {
      out.push({ term: 'extend', a: A, b: B, mode: 'xor', w: -f, why: `${tag(vb)} ${B} 延伸 ${A} 的資訊（權重 ${f.toFixed(2)}）`, round: vb.round });
    }
    // 第 maxRound 局之後：我有結果撐腰時，帶我是在讀結果，不是 B 自己的看法。
    if (agreeOK(me, vb.round)) out.push({ term: 'extendLeader', a: B, mode: 'red', w: -f, why: `${tag(vb)} ${B} 帶我、延伸 ${extended.join(',')}`, round: vb.round });
    // extendReject：延伸的隊長 B 的隊 = B 的視角（〈視角與區間派票法〉§視角：一個人的視角就是他認定的區間）。同一局別人的提議，B 的隊上一個他的隊員都沒有、
    // 也沒有帶那一隊的隊長（B 自己、我、B 延伸的隊長提的那一隊不讀；隊員裡的 B、我不看，B 延伸的隊長要看——帶回他也是沒有不信那一隊）= B 不信那一隊；
    // B 藍的世界裡那一隊的隊員偏紅（B 延伸的隊長不放進偏紅的名單；每一次被不信的提議總量 1，平分給隊員；隊長本人交給 oppose／snub）。
    // 「4 的 459 完全延伸 1 的資訊，不信 3 跟 3 給的資訊，也同樣不信 2 → 23 至少一壞且 670 多壞」（Edward 2026-12-11 第 53 回合 Q1）。
    for (const vo of vh.slice(0, j)) {
      if (vo.round !== vb.round || vo.leader === B || vo.leader === me || extended.includes(vo.leader) || vb.team.includes(vo.leader)) continue;
      // 先看 B 有沒有帶回那一隊的人（含 B 延伸的隊長本人——帶回他也是沒有不信那一隊；Codex 複查第八輪二），再把延伸的隊長從「偏紅」的名單拿掉。
      if (vo.team.some((id) => id !== vo.leader && id !== B && id !== me && vb.team.includes(id))) continue;
      const members = vo.team.filter((id) => id !== vo.leader && id !== B && id !== me && !extended.includes(id) && dropOK(id, vb.round));
      if (members.length === 0) continue;
      for (const X of members) out.push({ term: 'extendReject', a: X, b: B, mode: 'redBlue', w: f / members.length, why: `${tag(vb)} ${B} 延伸 ${extended.join(',')}、不信 ${vo.leader} 的隊 → ${X} 偏紅（B 藍時）`, round: vb.round });
    }
  }

  // 6b. contra：A 單獨空下 X（左右兩家都在 A 的隊上），之後同一局 B 的隊和 A 的完全不重疊卻帶 X（每個 X 只算第一個這樣做的 B）。
  // A 是我時不讀（我的提議只當被回應的對象；和 snub／oppose／extend 一樣）；計分不讀空下我的那一格（我知道自己是藍）。
  // contra 是「反對 A」再加上「帶 A 刻意空下的人」：同一對 (A, B) 的一紅一藍只算一次（取代那一對的 oppose，不是另外再加一筆）。
  // 強度 × 權重 = oppose 的強度 × fOpp ＋（contra − oppose 的強度）× fOpp × fGap：反對本身照這一桌（B 之前）多常完全不重疊打折（fOpp），
  // 「空下的人是 A 刻意的」再照這一桌多常單獨空下一格打折（fGap；大家都這樣空 = 不是刻意的，退回單純的 oppose）。
  // fGap 是 A 那一次提議的意思，只用 **A 之前**別人的提議量（第七輪，Codex High：後面的提議不回頭改 A 的意思）；
  // 空格照隊長的位置算（第七輪，Gemini High：空下的是不是我，隊長不知道——空下我也是這一桌的一次單獨空格）。
  if (ring.length >= 3) {
    const n = ring.length;
    // g = 不算的座位（計分：我；比例：NOBODY）。
    const gapsOf = (team: readonly string[], g: string): string[] =>
      ring.filter((X, k) => X !== g && !team.includes(X) && team.includes(ring[(k + n - 1) % n]) && team.includes(ring[(k + 1) % n]));
    const gapRate = vh.map((v, i) => ({ at: i, hit: gapsOf(v.team, NOBODY).length > 0, mine: v.leader === me })).filter((x) => !x.mine);
    vh.forEach((va, i) => {
      const A = va.leader;
      if (A === me || isLate(va.round)) return;
      for (const X of gapsOf(va.team, me)) {
        // B 的隊帶了 A 本人就不是在跟 A 打對立（帶 A = 信 A 這個人；百科〈覆盤 - 第一局模擬題〉三、第二場 4 的 148）。
        const jb = vh.findIndex((q, k) => k > i && q.leader !== A && q.leader !== me && q.leader !== X && q.round === va.round && q.team.includes(X) && !q.team.includes(A) && disjoint(q.team, va.team));
        if (jb < 0) continue;
        const vb = vh[jb];
        const fOpp = opposeW(jb, A);
        const fGap = tableW(gapRate, i, none, P.gap);
        if (fOpp <= 0) continue;
        const sc = strengths.contra;
        const so = strengths.oppose;
        const fContra = sc !== 0 ? (fOpp * (so + Math.max(0, sc - so) * fGap)) / sc : 0;
        const key = `${jb}|${A}`;
        const had = opposeItems.get(key);
        // 同一對只留一筆（同一個 A 空下兩格、同一個 B 都帶到時也只算一次）。
        if (fContra > 0 && (!had || had.term !== 'contra')) opposeItems.set(key, { term: 'contra', a: A, b: vb.leader, mode: 'xor', w: fContra, why: `${tag(vb)} ${vb.leader} 帶 ${A} 單獨空下的 ${X}（打對立；權重 ${fContra.toFixed(2)}）`, round: vb.round, opposed: va.team });
        const fPick = fOpp * fGap;
        if (fPick > 0) out.push({ term: 'contraPick', a: vb.leader, b: X, mode: 'red', w: fPick, why: `${tag(vb)} ${vb.leader} 紅 → ${X} 也紅`, round: vb.round });
      }
    });
  }
  out.push(...opposeItems.values());

  // 7. 2026-12-15（位元 16，Edward Spot 3 裁定）：外白的區間、突然跟著外白、搶下一局的尾派（`whiteReads1215`）。
  if (opts.reads1215) out.push(...whiteReads1215(obs, vh, whiteOpp, whiteW, { whites: readWhites, drop: (id, v) => dropOK(id, v.round) }));

  // 8. 2026-12-23 `late`（#589）：第 maxRound 局之後才有的讀法。
  if (lateOn) {
    // 8a. selfContra（〈尾家〉外置位怎麼讀尾家強制局：「把尾家強制局組合和他前面的派票、黑白球對照，檢查邏輯是否一致」；〈思考原理〉一致性：每一次派票都一樣，
    // 不只強制局——真人牌譜第 3–5 局，外白過、自己派卻整隊不帶的隊長：非強制 5 次、強制局 1 次，全是紅。強制局有沒有讀看 `LOYAL_FLOW_LATE_FORCED`）：
    // 隊長 L 在同一局更早對某一隊開過外白（外白 = 贊成整個組合），輪到自己派卻一個那一隊的人都不帶 → 前後不一致，L 偏紅。
    // 白一支結果支持的隊是放行，不算贊成那一組人（和其他白球讀法一樣）。機會 = 之前外白過同一局別人的隊的隊長；照這一桌（這一次之前）多常整隊不帶打折。
    {
      type Self = { at: number; L: string; hit: boolean; i: number };
      const selfScan = (g: string): Self[] => {
        const res: Self[] = [];
        vh.forEach((v, j) => {
          const L = v.leader;
          if (L === me || !isLate(v.round)) return;
          let any = false;
          let first = -1;
          for (let i = 0; i < j; i++) {
            const q = vh[i];
            // 計分時別人對我的提議開的外白不讀（外白 = 贊成我這一整組；和其他白球讀法一樣）。
            if (q.round !== v.round || q.attempt >= 5 || q.leader === L || q.leader === g || q.team.includes(L) || (q.votes ?? {})[L] !== true || resultsTeam(q)) continue;
            any = true;
            if (first < 0 && disjoint(q.team, v.team)) first = i;
          }
          if (any) res.push({ at: j, L, hit: first >= 0, i: first });
        });
        return res;
      };
      const selfRate = selfScan(NOBODY);
      for (const s of selfScan(me)) {
        if (!s.hit) continue;
        const f = tableW(selfRate, s.at, (x) => x.L === s.L, P.selfContra);
        const v = vh[s.at];
        if (f > 0) out.push({ term: 'selfContra', a: s.L, mode: 'red', w: f, why: `${tag(v)} ${s.L} 外白過 ${tag(vh[s.i])} 的隊，自己派卻一個都不帶（權重 ${f.toFixed(2)}）`, round: v.round });
      }
    }
    // 8b. 看尾家的動作（`LOYAL_FLOW_LATE_TAIL`）。T = 這一局的尾家；T 是我時（我知道自己是藍），「和 T 一紅一藍」就是他偏紅、「和 T 同一邊」就是他偏藍。
    if ((late & LOYAL_FLOW_LATE_TAIL) !== 0) {
      const vsTail = (T: string): Pick<LoyalFlowItem, 'b' | 'mode'> => (T === me ? { mode: 'red' } : { b: T, mode: 'xor' });
      const failsBefore = (round: number): number => (obs.questHistory ?? []).filter((q) => q.round < round && missionFailed(q)).length;
      // 兩紅之後內黑的機會：隊上不是隊長、不是我的每一票（這一桌多常內黑；每一次機會都內黑 = 習慣，沒有資訊）。
      const blackOpp: { at: number; hit: boolean }[] = [];
      vh.forEach((v, j) => {
        const T = tailOf(v);
        if (!isLate(v.round) || v.attempt >= 5 || T === undefined) return;
        // washTail（洗尾；〈尾家〉三個動作怎麼做「洗尾：外白、外灑」；外置位怎麼讀洗尾、保尾：「假設 5 是好人 ⇒ 開外白的三人裡大多是兩壞；假設 5 是壞人 ⇒ 大多是兩好，
        // 因為壞人不太會兩壞去洗兩壞」）：隊上沒有尾家 → 外灑的隊長、外白的人是不讓他派 → 和他一紅一藍。尾家被結果點名時不讀（和 `hostile`、`keepTail` 同一條）：
        // 不讓坐過失敗任務、湖宣壞的人派是照著結果走，本來就會比較多（〈黑白球投票〉）。真人牌譜（2,273 局）：這時外白的人和尾家不同邊 64%，原本的後驗已經信到 63%。
        // 結果支持的隊、出過任務的隊（`gone`）不讀；我的提議不當白球讀法的對象。尾家是我時，外白由 `hostile` 讀，這裡只讀外灑。
        if (v.leader !== me && !v.team.includes(T) && dropOK(T, v.round) && !resultsTeam(v) && !gone(v)) {
          const washers: [string, string, number][] = T === me ? [] : outsideWhites(v).filter((id) => id !== me && id !== T).map((id) => [id, '外白', whiteW(j)]);
          if (!v.team.includes(v.leader)) washers.push([v.leader, '外灑', tableW(offOpp, j, none, P.leaderOff)]);
          for (const [X, how, f] of washers) {
            if (f > 0) out.push({ term: 'washTail', a: X, ...vsTail(T), w: f, why: `${tag(v)} ${X} ${how} = 不讓尾家 ${T} 派 → 不同邊（權重 ${f.toFixed(2)}）`, round: v.round });
          }
        }
        // keepTail（保尾；〈尾家〉外置位怎麼讀洗尾、保尾：「兩紅之後，場內的人一直打黑球 ⇒ 常是在反給後面的人或尾家」「反給公認的好人是防守」）：
        // 兩紅之後的內黑不是「這隊有壞」，是把任務留給尾家 → 和他同一邊。尾家是別人、又被結果點名時不讀：真人牌譜裡這時內黑的人八成是藍、尾家卻過半是紅——他是不要這一隊，不是信任尾家。
        // 尾家自己就在這一隊上時也不讀（和 `washTail` 同一個條件）：他不要的是有尾家的隊，不是把任務留給尾家。出過任務的隊（`gone`）不讀。
        if (failsBefore(v.round) < 2) return;
        const f = !v.team.includes(T) && !gone(v) && (T === me || dropOK(T, v.round)) ? tableW(blackOpp, j, none, P.innerBlack) : 0;
        for (const X of v.team) {
          const vote = (v.votes ?? {})[X];
          if (X === me || X === v.leader || vote === undefined) continue;
          blackOpp.push({ at: j, hit: !vote });
          if (f > 0 && !vote && X !== T) out.push({ term: 'keepTail', a: X, ...vsTail(T), w: -f, why: `${tag(v)} ${X} 內黑，把任務留給尾家 ${T} → 同一邊（權重 ${f.toFixed(2)}）`, round: v.round });
        }
      });
    }
  }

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
    .filter((x) => x.w !== 0 && !(isLate(x.round ?? 0) && LATE_SKIP.has(x.term)))
    .map(withAct);
}

/**
 * 每一項的動作（`LoyalFlowItem.act`）：說明的開頭一律是「第幾局-第幾次 座位」——隊長類的讀法是那一次提議的隊長，白球類的讀法是開外白的人。
 * 隊長不會對自己的提議開外白，所以「第幾局-第幾次:座位」就分得出是哪一個動作。`whiteRegion`、`hostileOther` 平分給好幾個人的那幾項是同一種讀法（`reading`）。
 */
function withAct(x: LoyalFlowItem): LoyalFlowItem {
  if (x.act !== undefined) return x;
  const m = /^(\d+-\d+) (\S+)/.exec(x.why);
  if (!m) return x;
  const act = `${m[1]}:${m[2]}`;
  return x.term === 'whiteRegion' || x.term === 'hostileOther' ? { ...x, act, reading: x.term } : { ...x, act };
}

/** 每個世界的對數權重（強度 × 特徵）；沒有任何一項觸發（或全部強度 0）時回傳 null。 */
export function loyalFlowLogs(
  items: readonly LoyalFlowItem[],
  worlds: readonly number[],
  bitOf: (id: string) => number,
  strengths: LoyalFlowStrengths = LOYAL_FLOW_VIEW,
  opts: { dedupe?: boolean; baseOf?: (act: string) => readonly number[] | null; wts?: readonly number[] } = {},
): number[] | null {
  if (opts.dedupe) return loyalFlowLogsDedupe(items, worlds, bitOf, strengths, opts.baseOf, opts.wts);
  const live = items
    .map((x) => ({
      k: strengths[x.term] * x.w, a: bitOf(x.a), b: x.b !== undefined ? bitOf(x.b) : 0, mode: x.mode, off: (x.offIfRed ?? []).reduce((m, id) => m | bitOf(id), 0),
      g: (x.group ?? []).reduce((m, id) => m | bitOf(id), 0), n: x.atLeast ?? 0,
      og: (x.orGroup ?? []).reduce((m, id) => m | bitOf(id), 0), on: x.orAtLeast ?? 0, blue: (x.blue ?? []).reduce((m, id) => m | bitOf(id), 0),
    }))
    .filter((x) => x.k !== 0 && Number.isFinite(x.k) && (x.mode === 'atLeast' ? x.g !== 0 && x.n > 0 : x.a !== 0));
  if (live.length === 0) return null;
  let any = false;
  const out = worlds.map((w) => {
    let lp = 0;
    for (const x of live) {
      if ((w & x.off) !== 0) continue;
      if (x.mode === 'atLeast') {
        if ((w & x.blue) !== 0) continue;
        if (popc(w & x.g) >= x.n || (x.og !== 0 && x.on > 0 && popc(w & x.og) >= x.on)) lp += x.k;
        continue;
      }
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

/** 一項讀法在一個世界加多少（強度 × 權重；不成立 = 0）。和 `loyalFlowLogs` 同一套判斷。 */
function itemLogIn(x: LoyalFlowItem, w: number, bitOf: (id: string) => number, strengths: LoyalFlowStrengths): number {
  const k = strengths[x.term] * x.w;
  if (k === 0 || !Number.isFinite(k)) return 0;
  const off = (x.offIfRed ?? []).reduce((m, id) => m | bitOf(id), 0);
  if ((w & off) !== 0) return 0;
  if (x.mode === 'atLeast') {
    const g = (x.group ?? []).reduce((m, id) => m | bitOf(id), 0);
    const n = x.atLeast ?? 0;
    if (g === 0 || n <= 0) return 0;
    const blue = (x.blue ?? []).reduce((m, id) => m | bitOf(id), 0);
    if ((w & blue) !== 0) return 0;
    const og = (x.orGroup ?? []).reduce((m, id) => m | bitOf(id), 0);
    const on = x.orAtLeast ?? 0;
    return popc(w & g) >= n || (og !== 0 && on > 0 && popc(w & og) >= on) ? k : 0;
  }
  const a = bitOf(x.a);
  if (a === 0) return 0;
  const b = x.b !== undefined ? bitOf(x.b) : 0;
  const ra = (w & a) !== 0;
  if (x.mode === 'xor') return b !== 0 && ra !== ((w & b) !== 0) ? k : 0;
  if (!ra) return 0;
  if (b === 0) return k;
  const rb = (w & b) !== 0;
  return (x.mode === 'red' ? rb : !rb) ? k : 0;
}

/**
 * `LOYAL_FLOW_ACT_DEDUPE`（位元 32）：一個公開動作只算一次（2026-12-17 Edward「忠臣的區間判斷法 打開 並且同時修正」）。
 * 同一個動作（`act`：某一次提議的隊長，或某一張外白）的幾種讀法先照原本的樣子加起來，得到這個動作在每個世界的讀法形狀
 * （例：「3 不認 1、抄 2 的 9」= 3 紅的世界加、3 和 9 都紅的世界加更多——連坐是同一個動作的形狀，不是另一個證據）；
 * 再把這個形狀整個縮到「最強的那一種讀法」的份量（份量 = 最紅的世界減最白的世界；整個形狀一起縮）：一個動作最多就是它最強那種讀法那麼重，
 * 好幾條讀法讀到同一個動作只決定份量怎麼分到各個世界，不會疊成好幾倍。
 * 同一種讀法（`reading`）的幾項先加起來；沒有 `act` 的項各自是一個動作。
 * `pushedFail`（外白的那一支後來出任務失敗）是同一張外白的一種讀法（事後多了任務結果），和那張外白的其他讀法一起縮：
 * 那張外白已經被讀成敵意（`hostile`，比較強）時不再加；沒有別的讀法時（例：外白的隊有我，不算敵意）就照 `pushedFail` 讀一次。
 * （2026-12-17 第一版完全不讀它，理由是「外白 × 任務結果已經在原本的後驗裡」；實際上原本的後驗沒有讀：第 85 回合那一題，外白失敗隊 125 的 3、4、6
 *   反而比沒表態的人乾淨，忠臣派了 2346。）
 * 〈思考原理〉§一致性：同一個選擇不會因為被兩條規則讀到就變成兩倍的證據。
 * #618 的第一版是每個世界只取最強的一種讀法：會把「連坐」這類同一個動作的形狀丟掉（Spot 2 的 9 只剩 3 自己紅），所以改成整個縮放。
 */
function loyalFlowLogsDedupe(
  items: readonly LoyalFlowItem[],
  worlds: readonly number[],
  bitOf: (id: string) => number,
  strengths: LoyalFlowStrengths,
  baseOf?: (act: string) => readonly number[] | null,
  wts?: readonly number[],
): number[] | null {
  const groups = new Map<string, Map<string, LoyalFlowItem[]>>();
  items.forEach((x, i) => {
    const k = strengths[x.term] * x.w;
    if (k === 0 || !Number.isFinite(k) || x.rivals) return;
    const act = x.act ?? `#${i}`;
    const reading = x.reading ?? `#${i}`;
    let g = groups.get(act);
    if (!g) { g = new Map(); groups.set(act, g); }
    const r = g.get(reading);
    if (r) r.push(x); else g.set(reading, [x]);
  });
  if (groups.size === 0) return null;
  const out = worlds.map(() => 0);
  // 份量只看還可能的世界（`wts` > 0）：權重 0 的世界（被別的紀錄排除）在哪個值都不影響後驗，算進來會把份量撐大或縮小（Gemini 審查第 7 輪）。
  const live = worlds.map((_, i) => !wts || wts[i] > 0);
  const spanOf = (v: readonly number[]): number => {
    let hi = -Infinity;
    let lo = Infinity;
    v.forEach((x, i) => { if (!live[i]) return; if (x > hi) hi = x; if (x < lo) lo = x; });
    return Number.isFinite(hi) && Number.isFinite(lo) ? hi - lo : 0;
  };
  /** 一個動作這一層加到每個世界的份量；`skip` = 沒有這幾項的話。 */
  const actLogs = (act: string, skip?: ReadonlySet<LoyalFlowItem>): number[] => {
    const g = groups.get(act);
    const res = worlds.map(() => 0);
    if (!g) return res;
    // 每一種讀法在各個世界的對數權重；這一層對這個動作的讀法 = 各讀法加起來（形狀），份量（最紅的世界減最白的世界）縮到最強那一種讀法的份量。
    // 只看份量（差），不看正負：後驗只在乎世界之間的差（Gemini 審查 2026-12-18：正負分開縮會讓一個動作到兩倍）。
    const sum = worlds.map(() => 0);
    let cap = 0;
    for (const r of g.values()) {
      const one = worlds.map((w) => { let s = 0; for (const x of r) if (!skip?.has(x)) s += itemLogIn(x, w, bitOf, strengths); return s; });
      one.forEach((s, i) => { sum[i] += s; });
      cap = Math.max(cap, spanOf(one));
    }
    const span = spanOf(sum);
    const f = span > cap && span > 0 ? cap / span : 1;
    const mine = sum.map((v) => v * f);
    // 跨層（2026-12-18 第二審查：Edward「同時修正」）：原本的後驗對同一個動作的讀法（`baseOf`，已經乘在 base 裡）和這一層的讀法是同一個動作的兩種讀法——
    // 一樣照形狀加起來、整個縮到兩種裡比較強的那一種；這一層補的是縮完之後和原本那份的差（兩層讀到同一件事時，多出來的那份扣回來，可以是負的）。
    const b = baseOf ? baseOf(act) : null;
    if (b && b.length === worlds.length) {
      const tot = b.map((v, i) => v + mine[i]);
      const cap2 = Math.max(spanOf(b), spanOf(mine));
      const s2 = spanOf(tot);
      const f2 = s2 > cap2 && s2 > 0 ? cap2 / s2 : 1;
      for (let i = 0; i < worlds.length; i++) if (live[i]) res[i] = tot[i] * f2 - b[i];
    } else {
      for (let i = 0; i < worlds.length; i++) if (live[i]) res[i] = mine[i];
    }
    return res;
  };
  const full = new Map([...groups.keys()].map((act) => [act, actLogs(act)] as const));
  for (const v of full.values()) v.forEach((x, i) => { out[i] += x; });
  // 不可能同時成立的兩邊（`rivals`）：一邊在這個世界的份量 = 有它和沒有它差多少（動作之間互相獨立，差的就是縮完之後的那一份）。
  for (const x of items) {
    if (!x.rivals) continue;
    const hit = worlds.map((w, i) => live[i] && itemLogIn(x, w, bitOf, strengths) !== 0);
    if (!hit.some(Boolean)) continue;
    const [p, q] = x.rivals.map((side) => {
      const skip = new Set(side);
      const sum = worlds.map(() => 0);
      for (const act of new Set(side.map((y) => y.act ?? `#${items.indexOf(y)}`))) {
        const without = actLogs(act, skip);
        full.get(act)?.forEach((v, i) => { sum[i] += v - without[i]; });
      }
      return sum;
    });
    hit.forEach((h, i) => { if (h) out[i] -= Math.max(0, Math.min(p[i], q[i])); });
  }
  return out.some((x) => x !== 0) ? out : null;
}

/** 每個動作的份量（診斷、測試用）：這個動作在各個世界加的對數權重最大減最小（位元 32 開著 = 只算一次之後）。 */
export function loyalFlowActPeaks(
  items: readonly LoyalFlowItem[],
  worlds: readonly number[],
  bitOf: (id: string) => number,
  strengths: LoyalFlowStrengths,
  opts: { dedupe: boolean },
): Map<string, number> {
  const acts = new Map<string, LoyalFlowItem[]>();
  for (const [i, x] of items.entries()) {
    // 沒有 `act` 的項各自是一個動作（和 `loyalFlowLogsDedupe` 一樣）。
    const k = x.act ?? `#${i}`;
    const a = acts.get(k) ?? [];
    a.push(x);
    acts.set(k, a);
  }
  const out = new Map<string, number>();
  for (const [k, xs] of acts) {
    const lp = loyalFlowLogs(xs, worlds, bitOf, strengths, { dedupe: opts.dedupe });
    // 份量 = 最紅的世界減最白的世界（後驗只在乎世界之間的差）。
    let hi = -Infinity;
    let lo = Infinity;
    for (const v of lp ?? []) { if (v > hi) hi = v; if (v < lo) lo = v; }
    out.set(k, lp ? hi - lo : 0);
  }
  return out;
}

/** 反對類的讀法（帶 `LoyalFlowItem.opposed`：被反對的較早隊長 A 的那一隊）。 */
export const LOYAL_FLOW_OPPOSE_TERMS: readonly LoyalFlowTerm[] = ['snub', 'oppose', 'contra', 'recipVictim'];

/**
 * 派西讀忠臣視角時（`loyalFlowView` 位元 4）的兩條調整（#591；Edward 派西 Spot 2，`docs/ai/PERCIVAL_CALIBRATION.md` §Spot 2 第二步）：
 *
 * 1. 碰到姆指的讀法不讀（原本就有：姆指的分法交給派西自己的讀法，這一層只讀其他人）。
 * 2. 「隊長看得到的」：派西知道兩根姆指裡有一根是莫甘娜（紅方）。紅方隊長看得到莫甘娜（除了奧伯倫），他派的隊對莫甘娜不是跳過（閃隊友）就是去疊；
 *    Edward：「派 37 的 1 也可能偏差：137 可能代表 1 看得到 2 和 6、8 或 7（跳過 2、6、8，或去疊 7）」。
 *    所以在「A 的隊跳過了這個世界的莫甘娜」的世界裡，別人後來反對 A 的隊（整隊不認、完全不重疊、打對立，或 B 不認派過自己的 A）
 *    不能再讀成「A 是被紅方反對的藍」：A 跳過莫甘娜正是一個看得到隊友的紅方隊長會做的事，A、B 都紅（紅方之間打對立）也說得通。
 *    這幾項讀法（`LOYAL_FLOW_OPPOSE_TERMS`）在那些世界不讀（`offIfRed` = A 的隊沒帶的姆指）；A 的隊帶了那根姆指的世界照舊讀
 *    （A 帶了莫甘娜、B 整隊不認 = B 沒有跟著帶莫甘娜，原本的讀法仍成立）。
 *    依據：〈延伸與修正〉§一（反對 = 修正，修正通常代表認為 A 或 A 派的人有壞——這個前提在 A 自己可能就是看得到隊友的紅方時，不能只往「A 藍」讀）；
 *    〈視角與區間派票法〉§視角（一個人的隊 = 他認定的區間：紅方隊長的區間是他看得到的）。
 * 其他讀法（不認派自己的人的 B 本身偏紅、疊人、白球……）照舊：Edward 同一段仍是「3、4 還是至少一壞」。
 */
export function percivalLeaderVision(obs: PlayerObservation, items: readonly LoyalFlowItem[]): LoyalFlowItem[] {
  const thumbs = obs.knownWizards ?? [];
  const T = new Set(thumbs);
  const out: LoyalFlowItem[] = [];
  for (const x of items) {
    if (T.has(x.a) || (x.b !== undefined && T.has(x.b))) continue;
    if (thumbs.length === 2 && x.opposed && LOYAL_FLOW_OPPOSE_TERMS.includes(x.term)) {
      const skipped = thumbs.filter((t) => !x.opposed!.includes(t));
      out.push(skipped.length > 0 ? { ...x, offIfRed: skipped } : x);
    } else out.push(x);
  }
  return out;
}

/**
 * 2026-12-15 忠臣視角的三項外白讀法（`loyalFlowView` 位元 16；Edward Spot 3 裁定，`docs/ai/PERCIVAL_CALIBRATION.md` §Spot 3）。
 * 每一張外白都照這一桌多常外白打折（和 hostile 同一個權重 `whiteW`）；出過任務的局照 `LOYAL_FLOW_DONE_ROUND_DECAY` 衰減（呼叫端統一乘）。
 *
 * - whiteRegion（外白 = 同意那一隊的區間）：X 外白 L 的隊 → 隊外（不是 L、不是 X、沒有一起外白、不是我）的每個人 Z，X、Z 一紅一藍
 *   （X 藍：他認的區間是「壞人在隊外」→ Z 偏紅；X 紅：他白一支沒有 Z 的隊是在洗 Z → Z 偏藍）。一張外白的總量 1，平分給 Z。
 *   hostile（Z = 我，我知道自己是藍）是這一條的特例，所以 Z 不含我。
 *   〈阿瓦隆名詞介紹 - 黑白球投票〉§三〈外白〉〈藍方〉「贊成這個組合整體」；〈視角與區間派票法〉§視角「一個人的視角，就代表他認定的區間」。
 *   Edward：「8 外白代表同意區間（24／679／0）」「149 洗的 0：149 最多一壞 → 0 偏壞；149 至少兩壞 → 0 偏好」——兩個分支同一條讀法，
 *   哪個分支比較可信交給整個後驗（不是挑一條）。
 * - suddenWhite（突然跟著外白）：L 外灑（自己不上）而且隊上沒有我（洗我），X 在這之前有機會外白卻從來沒開過，這次跟著外白 → X 偏紅。
 *   Edward：「4 家外灑洗 5（我）……19 突然也跟著開外白（會說突然是因為前面他們都沒有開外白跡象）」；
 *   〈能力者〉§資訊與邏輯一致性（壞人能力者前後不一：8 外灑時 7 馬上跟著外白沒有 0 的組合）；〈為什麼不該亂開場外白球〉解讀一
 *   「平常不會洗尾派，突然開始洗，會讓忠臣產生敵意」。
 * - tailGrab（搶下一局的尾派）：這一隊通過的話，X 就是下一局第 5 個隊長（尾派）→ X 偏紅（輕）。
 *   Edward：「9 的外白可能是想搶第二局尾派」；〈阿瓦隆名詞介紹 - 任務牌指派〉「控尾派／搶尾派」；〈為什麼不該亂開場外白球〉外白動機表
 *   （刺客：幫隊友搶尾派）。同篇〈尾家魔術師？〉：好人幫自己搶尾的理由也成立，所以只當輕的大原則。
 */
function whiteReads1215(
  obs: PlayerObservation,
  vh: readonly VoteRecord[],
  whiteOpp: readonly { at: number; X: string; hit: boolean }[],
  whiteW: (j: number) => number,
  /**
   * `late`（第 maxRound 局之後）：`whites(v)` = 讀得到的外白（白一支結果支持的隊是放行，不讀）；`drop(id, v)` = 不帶 id 算不算他自己的看法
   *（被結果點名的人不算）。沒有 = 一律算（第 1–maxRound 局）。
   */
  late: { whites: (v: VoteRecord) => string[]; drop: (id: string, v: VoteRecord) => boolean } = { whites: outsideWhites, drop: () => true },
): LoyalFlowItem[] {
  const me = obs.myPlayerId;
  const ring = obs.allPlayerIds ?? [];
  const n = ring.length;
  const out: LoyalFlowItem[] = [];
  vh.forEach((v, j) => {
    // 我的提議不當白球讀法的對象（和 hostile 一樣：〈視角與區間派票法〉§視角，我知道自己是藍）。
    if (v.leader === me) return;
    const whites = late.whites(v).filter((id) => id !== me);
    if (whites.length === 0) return;
    const f = whiteW(j);
    if (!(f > 0)) return;
    const zs = ring.filter((Z) => Z !== me && Z !== v.leader && !v.team.includes(Z) && !whites.includes(Z));
    const washesMe = !v.team.includes(v.leader) && !v.team.includes(me) && late.drop(me, v) && late.drop(v.leader, v);
    const il = ring.indexOf(v.leader);
    const nextTail = il >= 0 && n >= 5 && v.round < 5 ? ring[(il + 5) % n] : undefined;
    for (const X of whites) {
      // 一張外白的總量照舊平分給隊外每個人；被結果點名的 Z（不帶他是讀結果）那一份不讀。
      for (const Z of zs) if (late.drop(Z, v)) out.push({ term: 'whiteRegion', a: X, b: Z, mode: 'xor', w: f / zs.length, why: `${tag(v)} ${X} 外白 = 同意 ${v.leader} 的區間 → ${Z} 和 ${X} 一紅一藍（1/${zs.length}）`, round: v.round });
      if (washesMe) {
        const before = whiteOpp.filter((o) => o.at < j && o.X === X);
        if (before.length > 0 && !before.some((o) => o.hit)) out.push({ term: 'suddenWhite', a: X, mode: 'red', w: f, why: `${tag(v)} ${X} 之前沒開過外白，${v.leader} 外灑洗我時突然跟著外白（權重 ${f.toFixed(2)}）`, round: v.round });
      }
      if (nextTail === X) out.push({ term: 'tailGrab', a: X, mode: 'red', w: f, why: `${tag(v)} ${X} 外白，這隊過了他就是下一局的尾派（權重 ${f.toFixed(2)}）`, round: v.round });
    }
  });
  return out;
}

/**
 * 2026-12-15 派西的拇指世界一致性讀法（`loyalFlowView` 位元 16；有位元 4 時疊在忠臣視角上、沒有時只讀這兩項和 `PERCIVAL_SELF_TERMS`；Edward Spot 3 裁定）。只在某一個拇指世界讀（`offIfRed`），
 * 照 `loyalFlowReweight` 只在讀它的那些世界之間重新分配權重：不改變「哪根拇指是梅林」的份量（那是 `percivalMerlinInfo` 讀的），只改那個世界裡誰紅。
 *
 * - merlinReturn（X 是梅林的世界：另一根拇指 M 是紅、X 看得到）：X 當隊長，回去帶 A 本人（A 的隊帶了 M = A 派錯了一個 X 看得到的紅），
 *   卻一個都不帶同一局另一隊 B（沒有 M）的人 → B 的隊多壞（至少兩個紅；B 的隊扣掉 X、我只剩兩個人時至少一個）。
 *   只看隊長 A 本人（A 外灑、自己不在隊上也算）：只是坐在 A 的隊上的人沒有「派錯」（審查 #606）。B 要在 A 之後、X 之前（#607）。
 *   Edward：「因為梅林是 126 0+、249，之後派 135，所以幾乎代表 249 有壞而且是多壞，不然 3 不會寧願選派錯 6 的 1 而不選 249 裡面的人（邏輯一致性）」。
 *   〈派西維爾〉§派西維爾的玩法「讀懂梅林派票的意涵：梅林會鞏固派對的區間」；〈思考原理〉§一致性。
 *   另一種讀法（Edward 同一天補充：「派 135 到底資訊是 249 多壞跟 0 壞，只有其中一個能成立」；通用規則 R2）：X 回到 A 的區間（A 的隊＋外白同意 A 的人）只帶 A 本人，
 *   區間裡 X 沒帶的人（`orGroup`，扣掉 M、我、B 隊的人）有紅，也解釋得了「寧願帶 A」。任一個成立就加（`orGroup`），不平均成一個讀法；
 *   紅方人數只容得下一種時，挑隊的說明把兩種分成兩個子假設（`PercivalFlowLead` 的 `cells`）。
 * - morganaReturn（X 是莫甘娜的世界：M 是梅林、藍）：X 當隊長，帶回 A 本人（A 的隊帶了 M），卻不帶 A 的隊上其他人 Y——
 *   「回去派 A 而不派 Y，通常是因為 A 派錯了」；M 是梅林（藍），A 派錯的只可能是 Y → Y 裡至少一個紅（X 閃隊友 = 相認）。
 *   A 的隊也帶了 X 時不讀（那個世界 A 已經派錯了 X 自己，不能推到 Y；審查 #606）。要真的是「回去」：同一局、A 之後 X 之前另有一隊被 X 整隊跳過（#607），
 *   而且 X 只帶回 A 本人、沒有沿用 A 隊上其他人（緊接著的延伸、抄隊不讀；審查 #606 第 2 輪）。
 *   「A 派錯」= A 是派錯了 Y 的好人：Y 有紅「而且」A 藍才加（`blue`；Edward 補充：「2 應該跟 3 相認，這時 1 應該偏好」）。
 *   Edward：「3 會願意回去派 1 而不派 2，通常是因為 1 派錯 26，但 6 已知是梅林，所以 1 派錯的只有可能是 2 = 23 相認」。
 *   〈視角與區間派票法〉§邏輯互斥的區間（相認壞的視角是「沒帶隊友」＝「閃隊友」）。
 * 只讀第 1–maxRound 局、非強制的提議，A、B 和 X 同一局、在 X 之前（中間出過任務就照任務結果讀）；X 的隊帶了 M 的提議不讀（X 是梅林的世界不會這樣派）。
 */
export function percivalConsistencyItems(obs: PlayerObservation, maxRound: number, opts: { redOppose?: boolean } = {}): LoyalFlowItem[] {
  const thumbs = obs.knownWizards ?? [];
  if (obs.myRole !== 'percival' || thumbs.length !== 2 || thumbs[0] === thumbs[1]) return [];
  const me = obs.myPlayerId;
  if (thumbs.includes(me)) return [];
  const vh = loyalFlowRecords(obs, maxRound);
  const ring = obs.allPlayerIds ?? [];
  // 白話的座位（「2、4、9家」，10 號位「0家」，照座位序）。
  const S = (ids: readonly string[]): string => `${ids.map((id) => ring.indexOf(id) + 1).sort((x, y) => x - y).map((n) => (n === 10 ? 0 : n)).join('、')}家`;
  const out: LoyalFlowItem[] = [];
  for (const [X, M] of [[thumbs[0], thumbs[1]], [thumbs[1], thumbs[0]]] as const) {
    vh.forEach((vx, jx) => {
      if (vx.leader !== X || vx.team.includes(M)) return;
      const earlier = vh.slice(0, jx).filter((q) => q.round === vx.round && q.leader !== X && q.leader !== me);
      const withM = earlier.filter((q) => q.leader !== M && q.team.includes(M));
      // merlinReturn：一次提議 B 只讀一次（不同的 A 都是同一件事）。
      const seenB = new Set<VoteRecord>();
      for (const va of withM) {
        // 帶回的是派錯了 M 的隊長本人（Edward「寧願選派錯 6 的 1」）。
        if (!vx.team.includes(va.leader)) continue;
        // 「回去」：被跳過的另一隊 B 要在 A 之後、X 之前（緊接著的延伸不算回去；#607，#606 第 3 輪審查）。
        for (const vb of earlier.slice(earlier.indexOf(va) + 1)) {
          if (seenB.has(vb) || vb.leader === M || vb.team.includes(M)) continue;
          const group = vb.team.filter((id) => id !== X && id !== me);
          if (group.length < 2 || group.some((id) => vx.team.includes(id))) continue;
          seenB.add(vb);
          const k = Math.min(2, group.length - 1);
          // 另一種讀法（2026-12-15 Edward 補充：「派 135 到底資訊是 249 多壞跟 0 壞，只有其中一個能成立」）：X 回到 A 的區間只帶 A 本人，
          // A 的區間裡 X 沒帶的人（A 隊上的、外白同意 A 的；扣掉 M、我、B 隊的人）有紅。兩種讀法都解釋「寧願帶 A」，任一個成立就加；
          // 紅方人數只容得下一種時是兩個子假設（`PercivalFlowLead` 的 `cells`）。〈視角與區間派票法〉§視角「外白 = 同意那一隊的區間」。
          const region = [...new Set([...va.team, ...outsideWhites(va)])];
          const alt = region.filter((id) => id !== X && id !== M && id !== me && id !== va.leader && !vx.team.includes(id) && !group.includes(id));
          const onA = alt.filter((id) => va.team.includes(id));
          const whA = alt.filter((id) => !va.team.includes(id));
          const altTxt = [onA.length > 0 ? `${S([va.leader])}隊上的${S(onA)}` : '', whA.length > 0 ? `外白同意${S([va.leader])}的${S(whA)}` : ''].filter((x) => x).join('、');
          out.push({
            term: 'merlinReturn', a: group[0], mode: 'atLeast', group, atLeast: k, w: 1, offIfRed: [X], round: vx.round,
            ...(alt.length > 0 ? { orGroup: alt, orAtLeast: 1 } : {}),
            why: `${tag(vx)} ${X} 是梅林的世界：${X} 回去帶派錯了 ${M} 的 ${va.leader}，卻不帶 ${vb.leader} 的隊 → ${group.join(',')} 至少 ${k} 個紅${alt.length > 0 ? `，或 ${alt.join(',')} 有紅` : ''}`,
            plain: alt.length > 0
              ? `如果${S([X])}是梅林：${S([X])}寧願回去帶派到${S([M])}的${S([va.leader])}，也不帶${S([vb.leader])}那隊的${S(group)}和${altTxt}，代表${S(group)}${k >= 2 ? '多壞（至少兩壞）' : '至少一壞'}，或${S(alt)}${alt.length > 1 ? '裡有壞人' : '是壞人'}`
              : `如果${S([X])}是梅林：${S([X])}寧願回去帶派到${S([M])}的${S([va.leader])}，也不帶${S([vb.leader])}那隊的${S(group)}，代表${S(group)}${k >= 2 ? '多壞（至少兩壞）' : '至少一壞'}`,
          });
        }
      }
      // morganaReturn：每一個被帶回的 A 一次。「回去」帶 A（審查 #606 第 2 輪）：同一局還有另一隊 B（不是 A 的）被 X 整隊跳過，
      // 而且 X 只帶回 A 本人、沒有沿用 A 隊上的其他人（不然是延伸／抄隊，不是「回去派 A」）。
      for (const va of withM) {
        if (!vx.team.includes(va.leader) || va.team.includes(X)) continue;
        // 被跳過的另一隊 B 要在 A 之後、X 之前（#607）。
        if (!earlier.slice(earlier.indexOf(va) + 1).some((vb) => vb.team.filter((id) => id !== X && id !== me).length > 0 && !vb.team.some((id) => id !== X && id !== me && vx.team.includes(id)))) continue;
        if (va.team.some((id) => id !== va.leader && id !== X && id !== me && vx.team.includes(id))) continue;
        const group = va.team.filter((id) => id !== va.leader && id !== X && id !== M && id !== me && !vx.team.includes(id));
        if (group.length === 0) continue;
        // 「A 派錯」：A 是派錯了 Y 的好人（Edward 2026-12-15 補充：「2 應該跟 3 相認，這時 1 應該偏好」）→ Y 有紅而且 A 藍。
        out.push({
          term: 'morganaReturn', a: group[0], mode: 'atLeast', group, atLeast: 1, blue: [va.leader], w: 1, offIfRed: [M], round: vx.round,
          why: `${tag(vx)} ${X} 是莫甘娜的世界：${X} 帶回 ${va.leader}、不帶 ${group.join(',')}（${M} 是梅林）→ ${group.join(',')} 有紅（相認），${va.leader} 是派錯的好人`,
          plain: group.length === 1
            ? `如果${S([X])}是莫甘娜（${S([M])}是梅林）：${S([X])}回去帶${S([va.leader])}卻不帶${S(group)}，${S([va.leader])}派錯的只可能是${S(group)}，所以${S([X])}和${S(group)}相認、${S([va.leader])}偏好`
            : `如果${S([X])}是莫甘娜（${S([M])}是梅林）：${S([X])}回去帶${S([va.leader])}卻不帶${S(group)}，${S([va.leader])}派錯的只可能在${S(group)}裡，那裡有和${S([X])}相認的紅方、${S([va.leader])}偏好`,
        });
      }
      // redOppose（2026-12-16 Edward 區間判斷法 S6：「3 派 135 8+，代表 3 先跟 0 打對立」）：X 是莫甘娜的世界，X「回去」帶 A 本人
      // （同一局 A 之後、X 之前另有一隊被 X 整隊跳過），卻不帶外白同意 A 那一隊的 Z → 紅方 X 和 Z 打對立 → Z 偏好（只在 X 是紅的世界讀，`offIfRed` = M）。
      // 和 morganaReturn 不衝突：A 隊上的人是 A 派的（A 派錯 = 那裡有紅），外白是 Z 自己表態的區間（X 不認 = 跟 Z 對立）。
      // 〈延伸與修正〉§一〈修正〉（反對 = 修正）；〈視角與區間派票法〉§視角（外白 = 同意那一隊的區間）。強度和 contra（「打對立」）一樣。
      const opposedZ = new Set<string>();
      for (const va of opts.redOppose ? earlier : []) {
        const A = va.leader;
        if (A === M || !vx.team.includes(A) || va.team.includes(X)) continue;
        if (!earlier.slice(earlier.indexOf(va) + 1).some((vb) => vb.team.filter((id) => id !== X && id !== me).length > 0 && !vb.team.some((id) => id !== X && id !== me && vx.team.includes(id)))) continue;
        for (const Z of outsideWhites(va)) {
          if (Z === me || Z === M || Z === X || vx.team.includes(Z) || opposedZ.has(Z)) continue;
          opposedZ.add(Z);
          out.push({
            term: 'redOppose', a: Z, mode: 'red', w: -1, offIfRed: [M], round: vx.round,
            why: `${tag(vx)} ${X} 是莫甘娜的世界：${X} 回去帶 ${A}、不帶外白同意 ${A} 的 ${Z} → ${X}、${Z} 打對立 → ${Z} 偏好`,
            plain: `如果${S([X])}是莫甘娜（${S([M])}是梅林）：${S([X])}回去帶${S([A])}，卻不帶外白同意${S([A])}的${S([Z])}，是紅方先跟${S([Z])}打對立，所以${S([Z])}偏好`,
          });
        }
      }
    });
  }
  // 不照出過任務的局衰減：這兩項是讀拇指自己的派法（梅林資訊的一部分），和 `percivalMerlinInfo` 一樣不因為之後出過任務就讓位——
  // 任務結果已經在後驗裡；Edward 在 2-1（第 1 局任務出完）仍照「幾乎代表」「通常是因為」的份量讀 3 的 135。
  return out;
}
