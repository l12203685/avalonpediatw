/**
 * 派西照資訊流挑隊（`AgentTuning.percivalFlowLead`；Edward 派西校正 Spot 2、Spot 3，`docs/ai/PERCIVAL_CALIBRATION.md`）。
 *
 * 2026-12-11 改成 Edward 的「兩個世界、交集、極化 vs 平滑」（原話見文件末段；取代「帶姆指 ×0.8＋三個例外」）：
 *
 * 第一層：資訊解讀（還沒到挑隊）
 *   - 五種候選其實只來自兩個世界：A 梅 B 娜（世界 A）、A 娜 B 梅（世界 B）。
 *   - 每個世界各自的後驗 = 派西的後驗限制在那個世界（忠臣視角的讀法＋公開資訊＋那根姆指的派法當梅林資訊，`percivalMerlinInfo`）。
 *   - 世界的權重 = 兩個世界在派西後驗裡的質量（忠臣視角的概似 × 姆指／梅林資訊的概似）。
 *     Edward 2026-12-11 裁定：「忠臣視角就是完全公開、旁觀者可以看到的所有資訊＋假設自己是忠臣時會如何思考」——包含每根姆指自己的派法
 *     （誰派得像梅林）。所以「兩個世界不相交時忠臣視角決定偏信哪個世界」用的就是這份權重，不是不把姆指派法當梅林資訊的比例
 *     （那份只在說明裡當對照，`loyalView`）。
 *   - 共同資訊（交集）：兩個世界都認為偏好（P(紅) ≤ `PERCIVAL_FLOW_COMMON_GOOD`）或都認為偏壞（≥ `PERCIVAL_FLOW_COMMON_BAD`）的座位——可信度最高。
 *
 * 第二層：挑隊——極化 vs 平滑（2026-12-11 第 2 輪審查後）
 *   每一隊（大小正確、有自己、可以派）的分數 = W'_A × 乾淨_A × 梅林位置_A ＋ W'_B × 乾淨_B × 梅林位置_B，再乘 vouch、lake（Spot 2）。
 *   - W' = 兩個世界的權重各取 β 次方再正規化（「偏信 A 的資訊多一點」；連續的，50/50 還是 50/50）。
 *     β 跟交集走：交集湊得滿一隊 → β = 1（照實際權重，交集決定）；交集一個人都沒有 → β = `PERCIVAL_FLOW_LEAN`（兩個世界不相交時偏信多一點）；
 *     中間照「共同偏好人數 ÷ (隊伍人數 − 1)」線性內插。
 *   - 派姆指 X ＝ 極化：押「X 是梅林」的世界（另一個世界 X 是紅：一張失敗就失敗的局乾淨 = 0，沒有容錯；
 *     要兩張失敗才失敗的局，只剩隊上沒有別的紅才會成功）；
 *     而且在 X 是梅林的世界，X 的位置價值 θ（`PERCIVAL_FLOW_MERLIN_SLOT`）：「派梅林＝多一個忠臣被丟在選擇外」＋梅林上隊幫刺客認人。
 *     公開確定層已經認定 X 鐵藍時（梅林早就被公開認出來）θ = 1。
 *   - 兩根都不派 ＝ 平滑：兩個世界都可能乾淨（有容錯）。
 *   - 交集湊得滿一隊（自己＋共同偏好 ≥ 隊伍人數；兩個世界都還在）：先從交集挑（「AB 都不派，最平化、容錯率最高」「前提是共同資訊有空間」）；
 *     極化的隊要分數（已經乘 θ）贏過交集最好的隊才離開交集，離開時照分數挑最好的隊（交集外的平滑隊比極化好就派平滑）。
 *   - 交集湊不滿一隊：照分數。偏信世界裡的好人先、姆指本人其次、另一個世界的好人最後（Edward 的例子：0 ＋ 2、3 ＋ 4 ＞ A ＞ 8）；
 *     平滑隊在偏信世界都不夠乾淨時（Spot 3：沒有共同偏好）才極化。這些不是例外，是同一個分數的結果。
 *   - 只剩一個世界（公開資訊、自己的湖、任務結果排除了另一個）：就是已知的世界——梅林已知，挑那個世界最乾淨的隊（梅林照 θ；公開鐵藍時 θ = 1）。
 *   - 強制局（第 5 次提議）不投票，只看開不開藍：分數 = 整個後驗的乾淨機率 × vouch／lake（θ = 1、不打折、不偏信）。
 *   - 不同時帶兩根姆指；不帶確定紅（`provenRedBar`）；不違反鐵邏輯（`ironTeamBreach`）；第 1 局照 10/14 裁定不帶姆指
 *     （`percivalNoThumbsR1`，只有姆指派姆指的例外 `percivalR1ThumbOnThumb`）。
 *   - 同分（分數量化到 1e-12 的格子，全序、跟列舉順序無關）：先不帶姆指（平滑），再照隊伍＋局面的雜湊，最後照隊伍字串（不照座位序、不用亂數，解釋重播一定同一隊）。
 *
 * 觸發：派西當隊長（10 人局、第 1 局第 2 次提議起或第 2 局；1-1 歸 `percivalR1Seats`），而且資訊流（`flowRead1210`）或梅林資訊真的改到後驗。
 * 第 3 局以後照 `percivalFlowLate` 的位元（1 = 第 3 局、2 = 第 4 局、4 = 第 5 局、8 = 第 3 局起不看後驗有沒有被改到、16 = 派梅林照 θ 代價；#590）：
 * 百科〈派西維爾〉（wiki-176）〈思考 SOP〉的兩個世界不分第幾局、也不分有沒有拇指派過隊。
 *   - 紅方兩勝、這局開紅就輸（第 3 局 0:2、第 4 局 1:2）：只看開不開藍（〈聽牌與決勝局〉wiki-207 一「這一局開紅，遊戲就結束了，梅林藏得再好也沒有用」）——
 *     分數 = 派西整個後驗裡這隊會成功的機率（不分世界、不偏信、派梅林不打折、不乘 vouch／湖）。第 4 局要兩張失敗，「會成功」= 隊上最多一個紅
 *     （同篇派票「最多一個不確定的人」「不讓兩個壞人同車」；忠臣隊長的 `r4MatchPoint` 位元 1 同一個目標）。一樣穩（差不到 `R4_MATCH_POINT_EPS`）的隊裡
 *     挑隊上沒有紅的機率最高的（`matchPointTeam` 同一條）：容許一個不確定的人，不是多帶一個也沒差；一樣穩的隊裡帶拇指要乘 θ（不讓梅林更好認）；
 *     強制局不算 θ，有證明會成功的隊就只看那些。
 *   - 好人已經兩勝（第 3 局 2:0、第 4 局 2:1）不走（同篇二：藏梅林優先；忠臣隊長在這一格也不改）。第 5 局 2:2 照兩個世界（同篇三），不走區間判斷法（有一方兩勝時忠臣也不走）；
 *     先求開藍：證明全好的隊優先，不然只在差不多乾淨的隊裡（`PERCIVAL_DECIDING_NEAR`、`PERCIVAL_DECIDING_SAME`）比 θ、C6、C4；第 5 次提議的強制局只看開不開藍（θ = 1）：
 *     證明全好的隊優先，不然挑最乾淨的；vouch／湖只在差不到 `PERCIVAL_DECIDING_SAME` 的隊之間決定。
 *   - 位元 8 開著時，兩個世界差不多重（`PERCIVAL_LATE_UNSURE`）就不選世界、兩根拇指都不帶（wiki-176「分不出來時不要賭」）。
 *   - 位元 16（派梅林的 θ 代價；`PercivalThumbs.percivalThetaLate`）：第 3 局起原本流程不再因為「帶比較像梅林的那根」加分；沒走兩個世界挑隊的提議
 *     （好人兩勝的兩格、位元沒開的局）最後過 `percivalThumbSeatCheck`：公開資訊的隊當地基，只檢查拇指那一格（同篇二「選公開資訊推得出來的組合」
 *     「公開資訊會派錯時……用最小幅度修正」；Edward「一般能不派梅林就盡量不派」）。照派梅林上過、沒有失敗牌的隊時 θ = 1。
 *   - 紅藍紅的第 4 局（`wcRbrR4WC` 開）：不整隊照派第 2 局的隊（同篇【經驗】；忠臣隊長的 `r4KeepGuard` 同一條）。
 * 其他時候回傳原本的動作。最後一步仍是 `enforceIronRules`。
 */
import { respondOutText, respondPool, respondPools, type RespondOut } from './RespondLead';
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { intervalOverallClean, keepsSucceeded, loyalIntervalKeeps, succeededCore } from './LoyalInterval';
import { bayesOptionsOf, bayesWorlds, flowReadFired } from './belief/BayesBelief';
import { buildCertainty } from './belief/Certainty';
import { provenRedBar } from './ProvenRed';
import { ironTeamBreach } from './IronGate';
import { ironViewNow } from './IronRead';
import { currentLakeHolder } from './BlueRound47';
import { STANCE_CARRY, STANCE_EARLY, STANCE_LAST, STANCE_KEY, STANCE_NEAR, STANCE_NONE, STANCE_TAU, STANCE_WORLD, percivalThumbActs, stanceOf, thumbListOf, type PercivalStance } from './PercivalStance';
import { percivalNoThumbsR1Active, percivalR1ThumbException, percivalThetaLate } from './PercivalThumbs';
import { R4_MATCH_POINT_EPS } from './GoodRound5';
import { LOYAL_FLOW_ACT_DEDUPE, LOYAL_FLOW_RED_OPPOSE, LOYAL_FLOW_READS_1215, loyalFlowViewApplies, percivalConsistencyItems, percivalReadsOnlyApplies, type LoyalFlowItem } from './belief/loyalFlowView';
import { publicView93 } from './Round93';
import { sameTeam } from './belief/relayGroups';
import { intervalPick, intervalPlain, intervalView, type IntervalCandidate, type IntervalPickResult, type IntervalView } from './belief/intervalView';
import { missionFailed } from './missionFacts';

/**
 * 梅林位置的價值 θ（只在「這根姆指是梅林」的世界乘）：「派梅林＝多一個忠臣被丟在選擇外」＋梅林上隊幫刺客認人。
 * 照 Edward 的答案定（不是牌譜擬合）：β = 3 時 Spot 3 要派 3 → θ ＞ 0.56；他的例子要 4 ＞ A → θ ＜ 0.69（預設、練習房四種情況取最緊的）；0.6。
 */
export const PERCIVAL_FLOW_MERLIN_SLOT = 0.6;
/**
 * 偏信的次方 β（交集一個人都沒有時；交集越多越接近 1，湊得滿一隊時 = 1）：兩個世界的權重各取 β 次方再正規化。
 * 「兩個世界不相交時忠臣視角決定偏信哪個世界」「偏信 A 的資訊多一點」——連續的（50/50 還是 50/50，沒有斷點），取代 2026-12-11 第一版的 τ = 0.5 斷點。
 */
export const PERCIVAL_FLOW_LEAN = 3;
/** 共同資訊：兩個世界的 P(紅) 都不超過這個 → 兩個世界都認為偏好。 */
export const PERCIVAL_FLOW_COMMON_GOOD = 0.3;
/** 共同資訊：兩個世界的 P(紅) 都至少這個 → 兩個世界都認為偏壞。 */
export const PERCIVAL_FLOW_COMMON_BAD = 0.55;
/**
 * 2026-12-15 Edward 通用規則 R3（「兩種推理對一個座位意見相反，而有一樣安全的隊避開他時，就避開」）：分數差在這個比例以內的隊算「一樣安全」，
 * 這些隊裡選有爭議的座位（`PERCIVAL_FLOW_DISPUTE_*`）最少的那隊。
 */
export const PERCIVAL_FLOW_DISPUTE_TOL = 0.02;
/** 有爭議的座位：有份量的格子（份量 ≥ `PERCIVAL_FLOW_CELL_MIN`）裡，至少一格 P(紅) ≥ HI、另一格 ≤ LO。 */
export const PERCIVAL_FLOW_DISPUTE_HI = 0.5;
export const PERCIVAL_FLOW_DISPUTE_LO = 0.2;
/** 格子（世界 × 子假設）份量的下限：比這小的格子不拿來判斷爭議、不寫進白話。 */
export const PERCIVAL_FLOW_CELL_MIN = 0.1;
/** 一個世界裡兩種讀法同時成立的份量在這以下 = 紅方人數只容得下一種（說明用）。 */
export const PERCIVAL_FLOW_EXCLUSIVE = 0.05;
/** 被別的偏藍隊長派過的人（每人）。 */
export const PERCIVAL_FLOW_VOUCH = 1.05;
/** 持湖者在隊上。 */
export const PERCIVAL_FLOW_LAKE = 0.98;

/**
 * `percivalFlowLead` 的位元（2026-12-15 第六輪，Edward「只會有兩種世界 3梅 or 6梅」；`docs/ai/PERCIVAL_CALIBRATION.md` §Spot 3）：
 * 1 = 開；2 = 先選一個世界再挑那個世界裡最好的隊（C1、C2）；4 = 忠臣視角的可派性（C6）；8 = 公開資訊說得通的同分處理（C4）；
 * 16 = 平滑、容錯高（C7）。
 */
export const PERCIVAL_FLOW_COMMIT = 2;
export const PERCIVAL_FLOW_GATE = 4;
export const PERCIVAL_FLOW_EXPLAIN = 8;
export const PERCIVAL_FLOW_ROBUST = 16;
/**
 * 32 = 區間判斷法（Edward 2026-12-16 S1–S8，`belief/intervalView.ts`）：選定的世界裡，照公開動作綁在錨點上的那群人切兩條路（「149 最多一壞／至少二壞」），
 * 一律照比較重的那條路挑隊（走的那條份量不到 `INTERVAL_PATH` 時才看容錯換隊），再照光譜、公開紀錄（C4；不算支持那個世界的紅的隊）。取代 C7、R3 那兩步；
 * 那個世界沒有可以分的群組時照舊。
 */
export const PERCIVAL_FLOW_INTERVAL = 32;
/** 64 = 區間判斷法的新分岔點和「兩條路差不多時只挑兩條路自己的隊」（#678；和忠臣 `loyalInterval` 位元 4、16、64 同一套，`docs/ai/LOYAL_VIEW.md` §23）。要 32 開著。 */
export const PERCIVAL_FLOW_BRANCHES = 64;
/**
 * 128 = 新分岔點（位元 64）換隊的門檻：選定的世界裡，換上的隊整體（兩條路合起來）沒有比原本的乾淨就不換，一樣乾淨也不換（#678；和忠臣 `loyalIntervalKeeps` 的 k = 0 同一條）。只有換上的隊留著剛成功的隊時不比（站長 11/03）。
 * 新分岔點把「某幾家全好」當成一條路，走進去之後那幾家都不用再擔心，剩下的差別只有派梅林的代價——於是常常把拇指換成只在那條路上才安全的人，
 * 整體反而比較髒（極化）。`docs/ai/LOYAL_VIEW.md` §25。
 */
export const PERCIVAL_FLOW_STEADY = 128;
/**
 * C7（Edward 2026-12-15：「極化的決策又是正確的，要嘛剛好賭對，要嘛你就是能力者……所以才會說盡可能平滑、容錯率高
 * （假設錯誤或過程錯誤但結果可能還是對的）」）：選定的世界裡分數差在這個比例以內的隊，選「最壞的那個子假設裡也最乾淨」的隊
 * （一個假設錯了還可能對），而不是只在一個子假設裡全對的隊。
 */
export const PERCIVAL_FLOW_ROBUST_TOL = 0.15;
/** C7 的說明：一隊在一格的乾淨至少這樣 = 「這種讀法下還可能乾淨」；低於 `PERCIVAL_FLOW_ROBUST_NONE` = 「這種讀法下一定失敗」（白話不寫數字）。 */
export const PERCIVAL_FLOW_ROBUST_SOME = 0.2;
export const PERCIVAL_FLOW_ROBUST_NONE = 0.05;
/** C7：容錯（最壞的子假設裡的乾淨）至少要多這麼多才換隊——用分數換一點點容錯不划算（Antigravity 審查）。 */
export const PERCIVAL_FLOW_ROBUST_GAIN = 0.05;

/**
 * C7：分數在 chosen 的 `PERCIVAL_FLOW_ROBUST_TOL` 以內、挑隊路線相同、不多派姆指（同一種隊，或換成兩根都不派）的隊裡，
 * 選 `robust`（選定的世界裡每個有份量的子假設各自的乾淨，取最小的那個）最大的那隊；沒有比 chosen 多 `PERCIVAL_FLOW_ROBUST_GAIN` 以上的就回傳 chosen。一樣大照 `better`。
 */
export function percivalRobustBreak<T extends Pick<PercivalScored, 'team' | 'kind' | 'score' | 'fromCommon'>>(
  chosen: T,
  pool: readonly T[],
  robust: (team: readonly string[]) => number,
  better: (a: T, b: T) => boolean,
): T {
  if (!(chosen.score > 0)) return chosen;
  const r0 = robust(chosen.team);
  let pick = chosen;
  let pr = r0;
  for (const s of pool) {
    if (s === chosen || s.fromCommon !== chosen.fromCommon || !(s.kind === chosen.kind || s.kind === 'smooth')) continue;
    if (!(s.score >= chosen.score * (1 - PERCIVAL_FLOW_ROBUST_TOL))) continue;
    const r = robust(s.team);
    if (r < r0 + PERCIVAL_FLOW_ROBUST_GAIN - 1e-9) continue;
    if (r > pr + 1e-9 || (Math.abs(r - pr) <= 1e-9 && pick !== chosen && better(s, pick))) { pick = s; pr = r; }
  }
  return pick;
}
/**
 * C6（可派性）：一隊帶了出過失敗的任務隊上的人，而這隊沒帶的那幾個人剛好只夠放下所有失敗（= 鐵咬那幾個人）時，
 * 坐在我這個位置的忠臣只看公開資訊，「帶的那幾個人都是好人」至少要這麼可信（公開資訊比較支持這個咬法）。
 * Edward：「6 忠臣怎麼可能鐵咬 3，那 6 派 5678 當然不被其他忠臣信啊」。
 */
export const PERCIVAL_FLOW_BITE_MIN = 0.5;
/** C6：公開忠臣視角裡這隊乾淨的機率，至少要是能派的隊裡最高的這個比例；更低 = 只看公開資訊的忠臣派不出這隊。 */
export const PERCIVAL_FLOW_PUBLIC_FLOOR = 0.25;
/** C4：選定的路線裡分數差在這個比例以內 = 只看隱藏資訊差不多，改照公開紀錄支持哪一隊。 */
export const PERCIVAL_FLOW_EXPLAIN_TOL = 0.15;

/** C4：公開紀錄裡 seat 支持過隊上其他人的一次動作（他派過、或隊外白過有那些人的隊；出了任務而失敗的那隊、強制局的白球不算）。 */
export interface PercivalPublicSupport {
  seat: string;
  round: number;
  attempt: number;
  team: string[];
  /** true = 他當隊長派的；false = 隊外白球、或一起出過乾淨的任務（`passed`）。 */
  led: boolean;
  /** true = 他和那些人一起出過一個沒有失敗牌的任務（公開紀錄裡最直接的支持）。 */
  passed?: boolean;
  /** 那一隊裡、也在這隊上的人（不含他自己）。 */
  with: string[];
}

/**
 * C4（Edward 2026-12-15：「8 還白過 135，為什麼是 150 ＋ 7 而不是 ＋ 8，這個在忠臣視角跟解讀上很難解釋」）：
 * 隊上每個人（我以外）在公開紀錄裡支持過隊上其他人的動作。外白 = 同意那一隊的區間（〈視角與區間派票法〉§視角），派過 = 他認定的區間。
 * 出了任務、出過失敗牌的那一隊不算支持（那隊有紅，白它不是「說得通」的理由）；強制局不用投票，白球不算。
 * 一起出過沒有失敗牌的任務也算（Antigravity 審查：不然 C4 會為了「派過被否決的隊」的人換掉一起過了任務的人）。
 */
export function percivalPublicSupport(obs: PlayerObservation, team: readonly string[], exclude: readonly string[] = []): PercivalPublicSupport[] {
  const me = obs.myPlayerId;
  // 2026-12-16（區間判斷法 S8）：選定的世界裡已知是紅的人（那個世界的莫甘娜）的隊不算支持——白一支帶著紅的隊，在這個世界不是說得通的理由。
  const tainted = (t: readonly string[]): boolean => exclude.some((id) => t.includes(id));
  // 出過失敗牌的任務（失敗，或要兩張才失敗的局出了一張）：那隊有紅，白它不算支持。
  const failed = new Set((obs.questHistory ?? []).filter((q) => missionFailed(q) || (q.failCount ?? 0) > 0).map((q) => q.round));
  const out: PercivalPublicSupport[] = [];
  for (const x of team) {
    if (x === me) continue;
    for (const v of obs.voteHistory ?? []) {
      if (v.approved && failed.has(v.round)) continue;
      const vt = v.team ?? [];
      if (tainted(vt) || exclude.includes(v.leader)) continue;
      const w = vt.filter((id) => id !== x && team.includes(id));
      if (w.length === 0) continue;
      const led = v.leader === x;
      const outsideWhite = !led && !vt.includes(x) && v.attempt < 5 && v.votes?.[x] === true;
      if (led || outsideWhite) out.push({ seat: x, round: v.round, attempt: v.attempt, team: [...vt], led, with: w });
    }
    for (const q of obs.questHistory ?? []) {
      if (failed.has(q.round) || !q.team.includes(x) || tainted(q.team)) continue;
      const w = q.team.filter((id) => id !== x && team.includes(id));
      if (w.length === 0) continue;
      const v = [...(obs.voteHistory ?? [])].reverse().find((h) => h.round === q.round && h.approved);
      out.push({ seat: x, round: q.round, attempt: v?.attempt ?? 1, team: [...q.team], led: false, passed: true, with: w });
    }
  }
  return out;
}

/** C4 的分數：每一次支持算它連到的隊上人數。 */
export function percivalPublicSupportScore(obs: PlayerObservation, team: readonly string[], exclude: readonly string[] = []): number {
  return percivalPublicSupport(obs, team, exclude).reduce((a, s) => a + s.with.length, 0);
}

/**
 * C4：分數在 chosen 的 `PERCIVAL_FLOW_EXPLAIN_TOL` 以內、挑隊路線相同、不多派姆指、有爭議的座位不比 chosen 多、`keep` 過（C7：容錯不比 chosen 低）的隊裡，
 * 選公開紀錄支持最多的那隊（`support`）；沒有比 chosen 多的就回傳 chosen。一樣多照 `better` 的順序。
 */
export function percivalExplainBreak<T extends Pick<PercivalScored, 'team' | 'kind' | 'score' | 'fromCommon'>>(
  chosen: T,
  pool: readonly T[],
  support: (team: readonly string[]) => number,
  disputed: readonly string[],
  better: (a: T, b: T) => boolean,
  keep: (s: T) => boolean = () => true,
): T {
  if (!(chosen.score > 0)) return chosen;
  const nDis = (s: T): number => s.team.filter((id) => disputed.includes(id)).length;
  const e0 = support(chosen.team);
  let pick = chosen;
  let pe = e0;
  for (const s of pool) {
    if (s === chosen || s.fromCommon !== chosen.fromCommon || !(s.kind === chosen.kind || s.kind === 'smooth')) continue;
    if (!(s.score >= chosen.score * (1 - PERCIVAL_FLOW_EXPLAIN_TOL)) || nDis(s) > nDis(chosen) || !keep(s)) continue;
    const e = support(s.team);
    if (e > pe || (e === pe && e > e0 && better(s, pick))) { pick = s; pe = e; }
  }
  return pick;
}

/** C6：一隊為什麼只看公開資訊派不出來（說明、測試用）。 */
export interface PercivalPublicBlock {
  team: string[];
  /** 鐵咬：出過失敗的任務隊（mission），這隊帶了 took、留下 left（left 剛好只夠放下所有失敗），公開資訊不支持。 */
  bites: { mission: string[]; took: string[]; left: string[] }[];
  /** 只看公開資訊這隊太髒（低於 `PERCIVAL_FLOW_PUBLIC_FLOOR` × 最乾淨的隊）。 */
  floor: boolean;
}

/** 公開忠臣視角（`publicLoyalView`）：一隊「沒有足以讓任務失敗的紅」的機率、一群人「全是好人」的機率。 */
export interface LoyalPublicView {
  clean: (team: readonly string[]) => number;
  allGood: (ids: readonly string[]) => number;
  /** 一個人是紅的機率（公開視角）。 */
  red: (id: string) => number;
  /** 假設 `redId` 是紅（一種公開讀法）時這隊乾淨的機率；這種讀法的權重是 0 時回傳無條件的 `clean`。梅林地基的 C7（`MerlinLoyalBase.ts`）用。 */
  cleanIf: (team: readonly string[], redId: string) => number;
}

/**
 * 坐在我這個位置的忠臣（只知道自己是好人、自己出的牌和自己湖到的；不知道姆指、看不到紅）的公開視角：`myRole` 換成忠臣、拿掉姆指與看得到的紅、
 * 不把姆指的派法當梅林資訊。Edward 的忠臣視角定義：「完全公開、旁觀者可以看到的所有資訊＋假設自己是忠臣時會如何思考」。算不出來 = null。
 * 派西（C6）和梅林（2026-12-16 梅林忠臣視角，`MerlinLoyalView.ts`）共用。
 */
export function publicLoyalView(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, need: number): LoyalPublicView | null {
  try {
    const lo: PlayerObservation = { ...obs, myRole: 'loyal', knownWizards: [], knownEvils: [] };
    // 派西挑隊還不讀 `leaderReads`（要疊在兩個拇指世界裡，還沒接：`flowRead1210.ts` `PERCIVAL_LEADER_TERMS`）；梅林的地基是忠臣流程，跟著忠臣讀。
    const p = bayesWorlds(lo, bayesOptionsOf({ ...tuning, percivalMerlinInfo: 0, ...(obs.myRole === 'percival' ? { leaderReads: 0 } : {}) }));
    const tot = p.wts.reduce((a, b) => a + b, 0);
    if (!(tot > 0) || p.worlds.length !== p.wts.length) return null;
    const maskOf = (ids: readonly string[]): number => ids.reduce((m, id) => m | p.bitOf(id), 0);
    const allGood = (ids: readonly string[]): number => {
      const m = maskOf(ids);
      let c = 0;
      p.worlds.forEach((w, i) => { if ((w & m) === 0) c += p.wts[i]; });
      return c / tot;
    };
    const clean = (team: readonly string[]): number => {
      const m = maskOf(team);
      let c = 0;
      p.worlds.forEach((w, i) => { let x = w & m; let n = 0; while (x) { x &= x - 1; n++; } if (n < need) c += p.wts[i]; });
      return c / tot;
    };
    const red = (id: string): number => 1 - allGood([id]);
    const cleanIf = (team: readonly string[], redId: string): number => {
      const cond = p.bitOf(redId);
      if (cond === 0) return clean(team);
      const m = maskOf(team);
      let c = 0;
      let z = 0;
      p.worlds.forEach((w, i) => {
        if ((w & cond) === 0) return;
        z += p.wts[i];
        let x = w & m; let n = 0; while (x) { x &= x - 1; n++; } if (n < need) c += p.wts[i];
      });
      return z > 0 ? c / z : clean(team);
    };
    return { clean, allGood, red, cleanIf };
  } catch {
    return null;
  }
}

/**
 * C6（可派性）的判斷，派西和梅林共用：`view` = 坐在我這個位置、只看公開資訊的忠臣（`publicLoyalView`）；`pool` = 這一次能派的隊（算「最乾淨的隊」用）。
 * 回傳一隊為什麼只看公開資訊派不出來（派得出來 = null）：
 *   - 鐵咬：這隊帶了出過失敗牌的任務隊上的人，沒帶的人（不算我）剛好只夠放下所有失敗，而公開視角裡「帶的那幾個都是好人」不到 `PERCIVAL_FLOW_BITE_MIN`。
 *   - 太髒：公開視角裡這隊乾淨的機率不到 `pool` 裡最乾淨的隊的 `PERCIVAL_FLOW_PUBLIC_FLOOR`。
 */
export function loyalViewGate(view: LoyalPublicView, obs: PlayerObservation, need: number, pool: readonly (readonly string[])[]): (team: readonly string[]) => PercivalPublicBlock | null {
  const me = obs.myPlayerId;
  const pubMax = pool.reduce((m, t) => Math.max(m, view.clean(t)), 0);
  // 出過失敗牌的任務（失敗，或要兩張才失敗的局出了一張）：隊上至少有失敗牌數那麼多個紅。
  const failedMissions = (obs.questHistory ?? []).filter((q) => missionFailed(q) || (q.failCount ?? 0) > 0);
  return (team) => {
    const bites: PercivalPublicBlock['bites'] = [];
    for (const q of failedMissions) {
      const f = Math.max(1, q.failCount ?? 1);
      const took = q.team.filter((id) => team.includes(id) && id !== me);
      // 我自己知道自己是好人（自己的私有資訊）：留下的人不算我。
      const left = q.team.filter((id) => !team.includes(id) && id !== me);
      // 鐵咬 = 留下的人剛好放得下所有失敗（left = f）。留下的更少 = 這隊一定帶到紅，不是咬人（一張失敗就失敗的局交給下面的 floor）；
      // 要兩張失敗才失敗的局（need ≥ 2）帶一個可能的紅也還過得了，不算鐵咬（也交給 floor：只看公開資訊這隊乾不乾淨）。
      if (need === 1 && took.length > 0 && left.length > 0 && left.length === f && view.allGood(took) < PERCIVAL_FLOW_BITE_MIN) bites.push({ mission: [...q.team], took, left });
    }
    const floor = pubMax > 0 && view.clean(team) < PERCIVAL_FLOW_PUBLIC_FLOOR * pubMax;
    return bites.length > 0 || floor ? { team: [...team], bites, floor } : null;
  };
}

/** 診斷計數（不影響決策；解釋重播不算）。`seatSwaps` = 拇指那一格的檢查換掉拇指的次數。 */
export const percivalFlowLeadStats = { decisions: 0, replaced: 0, thumbSent: 0, smooth: 0, seatSwaps: 0 };

/** `percivalFlowLate` 的位元 8：第 3 局起不看「後驗有沒有被資訊流改到」——〈思考 SOP〉不分有沒有拇指派過隊。第 1、2 局照舊要看。 */
export const PERCIVAL_LATE_ALWAYS = 8;

/**
 * 第 3 局起（位元 8）：兩個世界的份量差在這以內 = 分不出誰是梅林，不選世界，挑兩根拇指都不帶的最好的隊。
 * 百科〈派西維爾〉（wiki-176）「分不出來時不要賭：可以兩根拇指都不派，用忠臣的視角自己組一隊」（#669 第 1 輪審查）。
 */
export const PERCIVAL_LATE_UNSURE = 0.02;
/**
 * 決勝局（第 5 局 2:2；位元 4）：先求開藍。整體（兩個世界合起來）乾淨不到最乾淨的隊的這個比例就不考慮；選世界、C6、藏梅林（θ）、C4 都只在剩下的隊裡比。
 * 選了世界之後，在那個世界裡再用同一個比例篩一次（那個世界裡有確定全好的隊時改用 `PERCIVAL_DECIDING_SAME`）。整體有證明全好的隊時只看那些隊。
 * 百科〈聽牌與決勝局〉（wiki-207）三【邏輯】「任務開紅是『確定輸』，暴露身分是『可能輸』」（#669 第 1 輪審查）。
 */
export const PERCIVAL_DECIDING_NEAR = 0.85;
/**
 * 選了世界之後，那個世界裡有確定全好的隊：和它差在這以內的隊算一樣穩，帶不帶梅林由 θ 決定；差更多的不考慮。
 * 「他是梅林」的世界裡，帶他的隊少一個要猜的人，特別容易剛好全好；只留全好的隊等於跳過 θ（「一般能不派梅林就盡量不派」；#669 第 3 輪審查）。
 */
export const PERCIVAL_DECIDING_SAME = 0.005;

/**
 * 隊裡留著一整支 `thumb` 上過、沒有失敗牌的任務隊（照派已經成功的隊）：帶他有公開理由，不算 θ 代價。`extra` = 除了那支隊最多再加幾個人
 * （兩個世界挑隊是整隊重挑，只有原樣照派、或照派再加一個人才算；拇指那一格的檢查其他人都不動，不限）。
 */
function cleanRunWith(obs: PlayerObservation, team: readonly string[], thumb: string, extra = Infinity): boolean {
  return (obs.questHistory ?? []).some((h) => !missionFailed(h) && !((h.failCount ?? 0) > 0) && h.team.includes(thumb) && team.length - h.team.length <= extra && h.team.every((id) => team.includes(id)));
}

/** 這一個決定要不要走（不含「後驗有沒有被改到」）。 */
export function percivalFlowLeadApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (!((tuning.percivalFlowLead ?? 0) > 0)) return false;
  if (obs.myRole !== 'percival' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return false;
  if (obs.gamePhase !== 'team_select' || obs.currentLeader !== obs.myPlayerId || obs.playerCount !== 10 || (obs.allPlayerIds ?? []).length !== 10) return false;
  if (!thumbsOf(obs)) return false;
  const round = obs.currentRound ?? 1;
  if (round === 1) return (obs.voteHistory ?? []).some((v) => v.round === 1);
  if (round === 2) return true;
  // 好人已經兩勝（第 3 局 2:0、第 4 局 2:1）不走：百科〈聽牌與決勝局〉（wiki-207）二把藏梅林放第一，忠臣隊長在這一格也照舊（#588「2:1 不動」）。
  // 量過才關的（#590 PR）：第 4 局 2:1 自對局帶紅的隊 53% → 74%；真人重播（派西，改到的決定）2:0、2:1 跟真人一樣的比例 69% → 12%、36% → 2%，價值都變差。
  // 第 5 局 2:2 是兩邊都聽牌（同篇三），照兩個世界。
  if (blueOnMatchPoint(obs)) return false;
  // 第 3 局以後（`percivalFlowLate`，位元 1 = 第 3 局、2 = 第 4 局、4 = 第 5 局；wiki-176〈思考 SOP〉不分第幾局）。
  return lateRoundOn(tuning, round);
}

/**
 * 紅藍紅的第 4 局（`wcRbrR4WC` 開）：不整隊照派的第 2 局的隊（百科〈聽牌與決勝局〉wiki-207【經驗】：第 2 局的隊如果全好，第 3 局照派就會開藍，
 * 走到紅藍紅時第 2 局的隊幾乎一定藏著紅方）。不適用 = null。忠臣隊長的 `r4KeepGuard`／`rbrR4TeamWC` 同一條。
 */
export function percivalRbrR2Team(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): string[] | null {
  if (!((tuning.wcRbrR4WC ?? 0) > 0) || (obs.currentRound ?? 1) !== 4) return null;
  const q = obs.questResults ?? [];
  if (q.length !== 3 || q[0] !== 'fail' || q[1] !== 'success' || q[2] !== 'fail') return null;
  const r2 = (obs.questHistory ?? []).find((h) => h.round === 2)?.team ?? [];
  return r2.length > 0 ? [...r2] : null;
}

/** 兩根不同、都在桌上、都不是自己的姆指；不是的話 null。 */
function thumbsOf(obs: PlayerObservation): [string, string] | null {
  const t = obs.knownWizards ?? [];
  const ids = obs.allPlayerIds ?? [];
  if (t.length !== 2 || t[0] === t[1] || !ids.includes(t[0]) || !ids.includes(t[1]) || t.includes(obs.myPlayerId)) return null;
  return [t[0], t[1]];
}

/** 隊伍的型：平滑（兩根都不派）、極化在 A（派 A）、極化在 B（派 B）。 */
export type PercivalTeamKind = 'smooth' | 'polarA' | 'polarB';

/** 兩個世界的讀法。 */
export interface PercivalTwoWorlds {
  /** [A, B]：世界 A = A 是梅林（B 是莫甘娜）。 */
  thumbs: [string, string];
  /** 兩個世界的權重（派西後驗；加起來 1）。 */
  weight: [number, number];
  /**
   * 挑隊用的權重：weight 取 β 次方再正規化（β 見 `PERCIVAL_FLOW_LEAN`；交集湊得滿一隊時 = weight）。
   * weight 就是 Edward 定義的忠臣視角（公開資訊＋姆指的派法），所以兩個世界不相交時也是它決定偏信（2026-12-11 裁定）。
   */
  leanWeight: [number, number];
  /** 交集佔一隊（扣掉自己）的比例：0 = 兩個世界不相交，1 = 交集湊得滿一隊（決定 β）。 */
  overlap: number;
  /** 兩個世界各自有沒有質量（只剩一個 = 已知的世界）。 */
  alive: [boolean, boolean];
  /** 不把姆指的派法當梅林資訊（自己當忠臣；投票、任務、湖等公開資訊照算）的兩個世界比例 [A, B]；只在說明裡當對照，不決定偏信（不是 Edward 定義的忠臣視角）。沒要求、算不出來、只剩一個世界、強制局 = null。 */
  loyalWeight: [number, number] | null;
  /** 每個世界裡每個座位的 P(紅)（沒有質量的世界照另一個世界）。 */
  red: [Map<string, number>, Map<string, number>];
  /** 共同資訊：兩個世界都偏好／都偏壞的座位（不含自己、姆指）。 */
  commonGood: string[];
  commonBad: string[];
  /** 交集有沒有空間：自己＋共同偏好的人湊得滿一隊。 */
  room: boolean;
  /** 偏信的世界（leanWeight 大的；說明用）。 */
  lean: 0 | 1;
  /** 兩個世界一樣重（差距在 `PERCIVAL_FLOW_EVEN` 內）：說明寫「不偏信」（分數本來就對稱，不讓座位序／姆指順序決定偏信哪邊）。 */
  even: boolean;
  forced: boolean;
  /**
   * 紅方兩勝、這局開紅就輸的關鍵局（第 3 局 0:2、第 4 局 1:2，`percivalFlowLate` 開著那一局）：只照後驗挑最穩的隊、不乘 vouch／湖——
   * 強制局也一樣（Gemini 審查 #601：關鍵局的強制局不能為了湖、vouch 派比較髒的隊）。
   */
  keyRound: boolean;
  /**
   * 這隊只看開不開藍（分數 = 整個後驗會成功的機率，強制局再 × vouch／湖，2:2 只在差不多乾淨的隊之間；不分世界、不偏信、派梅林不打折）：強制局，或紅方兩勝、這局開紅就輸的關鍵局
   * （第 3 局 0:2、第 4 局 1:2；只在第 3 局以後的延伸裡，`percivalFlowLate`）。百科〈聽牌與決勝局〉（wiki-207）一：「這一局一定要開藍」
   * 「這一局開紅，遊戲就結束了，梅林藏得再好也沒有用」「這時派票求的是最穩，不是資訊」；梅林的優先序表：紅方聽牌 任務 ＞ 隱藏。
   */
  onlyWin: boolean;
  /**
   * 比分（說明用）：'redKey3' = 第 3 局 0:2、'redKey4' = 第 4 局 1:2（紅方兩勝，wiki-207 一）、'blueMatch4' = 第 4 局 2:1（好人兩勝、保護局，wiki-207 二；
   * `percivalFlowLeadApplies` 不走這一格，只有直接呼叫 `percivalFlowPick` 時會看到）；其他 = null。
   */
  cell: 'redKey3' | 'redKey4' | 'blueMatch4' | null;
}

export interface PercivalScored {
  team: string[];
  kind: PercivalTeamKind;
  /** 兩個世界各自的乾淨機率（不含梅林位置價值、vouch、lake）。 */
  clean: [number, number];
  /** 整個後驗的乾淨機率（兩根同色的世界也算；不含 θ、vouch、lake）。 */
  whole: number;
  /** vouch × lake 的乘數（說明用：這隊贏是不是靠被偏藍的隊長派過／沒帶持湖的人）。 */
  bonus: number;
  score: number;
  /** 平滑、而且自己以外的人全是共同偏好（從交集挑出來的隊）。 */
  fromCommon: boolean;
}

export interface PercivalFlowPick {
  /** 門檻（`percivalFlowLead` 位元 128）比過、沒有選的那一隊；後面的步驟不換回去。沒有比 = 沒有這一格。 */
  passedOver?: string[];
  team: string[];
  score: number;
  kind: PercivalTeamKind;
  /** 這隊是從交集挑出來的（平滑、自己以外全是共同偏好）。 */
  fromCommon: boolean;
  /** P(thumbs[0] 是梅林)（= weight[0]）。 */
  pFirstMerlin: number;
  worlds: PercivalTwoWorlds;
  /** 每一型最好的隊（說明用：平滑的最好是哪隊、派 A／派 B 的最好是哪隊）。 */
  best: Partial<Record<PercivalTeamKind, PercivalScored>>;
  /** 從交集挑出來的最好的隊（沒有 = null）。 */
  bestCommon: PercivalScored | null;
  /**
   * 每一型「照讀法」最好的隊：拿掉 vouch × lake 的乘數（score ÷ bonus）再用同一個全序比（說明用：
   * 選到的平滑隊是不是靠被偏藍的隊長派過／沒帶持湖的人才贏，見 `percivalFlowPlain`）。
   */
  bestRaw: Partial<Record<PercivalTeamKind, PercivalScored>>;
  /**
   * 從交集挑出來、「照讀法」最好的隊（拿掉乘數再比；沒有 = null）。可能和 `bestCommon` 不是同一隊（Codex 第 6 輪）：
   * 說明「離開交集是不是靠乘數」要拿極化的隊和這隊比，不是和乘過乘數才最好的那隊比。
   */
  bestCommonRaw: PercivalScored | null;
  /** 所有可以派的隊裡，整個後驗乾淨機率最高的隊（說明用：強制局的隊是不是「最有機會全是好人」）。 */
  bestWhole: PercivalScored;
  /** 被別的偏藍隊長（不含自己、姆指）派過的人。 */
  vouched: string[];
  /** 持湖的人（自己持湖 = null；帶他的隊乘 `PERCIVAL_FLOW_LAKE`）。 */
  lakeHolder: string | null;
  /**
   * 紅藍紅的第 4 局不整隊照派的第 2 局的隊（`percivalRbrR2Team`），而且有一隊被這條擋掉、分數又比選到的隊高（說明用：「不整隊照派」真的改了決定）；
   * 其他 = null。
   */
  rbrBlocked: string[] | null;
  /** 任意一隊的分數（不能派的隊 = null）；測試、說明用。 */
  scoreOf: (team: readonly string[]) => PercivalScored | null;
  /** 帶拇指要付的代價（θ；兩根都不帶、已經公開是藍、照派他上過的乾淨隊、只看開不開藍的局 = 1）。 */
  thetaOf: (team: readonly string[]) => number;
  /** 站邊的規則不派的隊：照抄拇指派過、還沒成功的那一整隊（有別的隊可以派時）；回傳派過它的拇指，不是 = null。後面換隊的步驟（`teamFloor`）也不換成這種隊。 */
  copyOf: (team: readonly string[]) => string | null;
  /** 照讀法會派、但因為是照抄拇指而拿掉的那一隊和派過它的拇指；這一條沒有改到答案 = null。 */
  copied: { team: string[]; thumb: string } | null;
  /** 第 1 局的強制局還分不出來：選到的隊是照抄拇指 `thumb` 的，但不照抄時要派的 `instead` 差太多（`percivalForcedCopy`），所以照派；其他 = null。 */
  copyKept: { instead: string[]; thumb: string } | null;
  /**
   * 2026-12-15 拇指世界的一致性讀法（`loyalFlowView` 位元 16 開著、這個決定在範圍裡時；`percivalConsistencyItems`）：
   * 已經乘進後驗，這裡只給說明用（「如果 3 是梅林……如果 3 是莫甘娜……」）。沒有 = 空。
   */
  reads: LoyalFlowItem[];
  /** 只看一個世界時最乾淨的隊（[A 是梅林的世界, B 是梅林的世界]；不乘 θ、不偏信；說明用：Edward「3 梅林 → 1350」「3 莫甘娜 → ……」）。 */
  bestIn: [PercivalScored | null, PercivalScored | null];
  /**
   * 2026-12-15 Edward 通用規則 R1、R2：每個世界 × 那個世界裡的子假設（同一個動作的兩種讀法，紅方人數只容得下一種時分開放，不平均成一個讀法）。
   * 每一格有自己的紅（`red`）、自己最乾淨的隊（`best`）、子假設裡另一群人由好到壞的順序（`ranking`）。只有兩個世界都還在、不是只看開不開藍時才有。
   */
  cells: PercivalCell[];
  /** R3：有爭議的座位（不同格子對他意見相反；不含自己、姆指）。 */
  disputed: string[];
  /** R3：分數差在 `PERCIVAL_FLOW_DISPUTE_TOL` 內、因為避開有爭議的座位才選的隊（沒有 = null）：原本分數最高的那隊。 */
  avoidedFor: PercivalScored | null;
  /**
   * C1（2026-12-15 第六輪）：選定的世界（0 = thumbs[0] 是梅林）；沒有先選世界（位元 2 關、只剩一個世界、只看開不開藍）= null。
   * 選定時 `score`、`avoidedFor`、`explainedFor` 的分數都是那個世界裡的分數（乾淨 × 派梅林的代價 × vouch／湖），不是兩個世界加起來。
   */
  committed: 0 | 1 | null;
  /**
   * 為什麼選這個世界（說明用）：weight = 份量比較重；even = 一樣重、這個世界裡最好的隊比較穩；tie = 一樣重、兩邊最好的隊也一樣穩；
   * empty = 比較重的世界裡沒有一隊派得出去；forced = 測試指定。沒有先選世界 = null。
   */
  commitReason?: 'weight' | 'even' | 'tie' | 'empty' | 'forced' | null;
  /** 兩個世界差不多重、分不出誰是梅林，所以不選世界；兩根都不帶的隊派得出來就兩根都不帶（`PERCIVAL_LATE_UNSURE`）。 */
  unsure: boolean;
  /** 決勝局（2:2）：只在整體差不多乾淨的隊裡挑（`PERCIVAL_DECIDING_NEAR`）。 */
  deciding: boolean;
  /** 2:2 的強制局：只看最乾淨的隊，vouch／湖只在差不多乾淨的隊之間決定。 */
  lastStand: boolean;
  /** 決勝局帶了梅林、要付 θ，而且算進 θ 比這隊好的不帶他的隊是因為不夠乾淨才不考慮：理由是開藍，不是「算進代價還是最好」（說明用）。 */
  paidForClean: boolean;
  /** 選到的隊帶了拇指、而且是照派他上過、沒有失敗牌的隊（θ = 1；第 3 局起、位元 16）。 */
  repeats: boolean;
  /** C4：只看隱藏資訊差不多、改派公開紀錄支持的隊之前的那隊（沒有改 = null）。 */
  explainedFor: PercivalScored | null;
  /** C6：沒有這道關卡時會選的隊，因為只看公開資訊派不出來而不派（沒有 = null）。 */
  gatedOut: PercivalPublicBlock | null;
  /** `respondLead`：照同一條路線本來會選的隊，因為回應上家的規則（`why`）沒有留在候選裡（沒有 = null）。 */
  respondOut: RespondOut | null;
  /** C6：任意一隊只看公開資訊派不出來的原因（派得出來、C6 沒開、這隊只看開不開藍 = null）；`percivalThumbSeatCheck` 用。 */
  publicBlock: (team: readonly string[]) => PercivalPublicBlock | null;
  /** 派梅林的代價 θ（[thumbs[0], thumbs[1]]；公開確定層認定那根鐵藍、或這個決定只看開不開藍 = 1）。 */
  slot: [number, number];
  /**
   * 紅方兩勝的第 4 局（要兩張失敗）：一樣穩（P(不到兩個紅) 差不到 `R4_MATCH_POINT_EPS`）的隊裡改挑別隊之前、最穩的那隊（沒有改 = null；說明用）。
   * 改挑的理由：隊上沒有紅的機率比較高（`hideThumb` = null），或最穩的那隊帶了拇指 `hideThumb`、一樣穩時不派他（帶拇指乘 θ）；
   * `world` = 站了邊（`percivalStance`），差不多穩的隊裡照那個世界挑最穩的（那根拇指是梅林）；一樣穩、又不是前兩個理由時也是它。
   */
  steadiest: (PercivalScored & { hideThumb: string | null; world: string | null }) | null;
  /** C7：分數差不多、換成容錯比較高的隊之前的那隊（沒有換 = null）。 */
  robustFor: PercivalScored | null;
  /** C7 比的格子（`cells` 的索引：選定的世界裡有份量的子假設；少於兩格 = C7 不比）。 */
  robustCells: number[];
  /** 一隊在每一格的乾淨（和 `cells` 對齊；說明、測試用）。 */
  cellClean: (team: readonly string[]) => number[];
  /** 站邊（`percivalStance`；PercivalStance.ts）；沒開 = null。 */
  stance: PercivalStance | null;
  /** 分不出來、照兩個世界裡比較差的那個挑的（`STANCE_NONE`）：帶了拇指時 `over` = 不帶拇指最好的隊（沒有 = 空；沒帶 = null）。其他 = null。 */
  noneBy: { over: string[] | null } | null;
  /** 這一局要兩張失敗、沒有別的隊差不多穩，所以兩根拇指都帶（`STANCE_LAST`）：換掉的那一隊。沒有 = null。 */
  bothFor: string[] | null;
  /** 紅方兩勝的第 4 局照哪一根是梅林的世界挑（站了邊、不是強制局；有沒有因此換隊都算）；不分世界 = null。 */
  keyWorld: string | null;
  /**
   * 區間判斷法（位元 32，2026-12-16）：兩個世界各自的區間讀法（[thumbs[0] 是梅林, thumbs[1] 是梅林]；沒有可以分的群組 = 那個世界的 primary 是 null），
   * 和選定的世界裡 S8 的結果（沒走 = null）。位元關著、沒有選世界時 null。
   */
  interval: {
    views: [IntervalView | null, IntervalView | null];
    result: IntervalPickResult<IntervalCandidate> | null;
    /**
     * 選定的世界裡，「多壞」那條路（primary 群組至少 k+1 壞）在「每個動作只算一次」（`loyalFlowView` 位元 32）的後驗裡的份量（S7 照實說用，不影響挑隊）。
     * 位元 32 已經開著、沒有忠臣視角的資訊流、或沒有 primary 時 null。#618 第二位審查：份量有一部分來自同一個動作被讀好幾次時，白話不能只說「比較可能」。
     */
    once: number | null;
    /** [low, high] 每條路上比提的隊更乾淨的隊（照所有能派的隊；沒有 = null，那時才說「最好的是」）。 */
    left: [string[] | null, string[] | null];
  } | null;
}

/** 世界 × 子假設的一格（`PercivalFlowPick.cells`）。 */
export interface PercivalCell {
  /** 0 = thumbs[0] 是梅林的世界。 */
  world: 0 | 1;
  /**
   * 'main'：讀法的第一種解釋成立（`group` 至少 `atLeast` 紅）；'alt'：只有第二種成立（`orGroup` 有紅）；'rest'：兩種都不成立的紅方組合；'all'：這個世界不分子假設；
   * 'low'／'high'：區間判斷法的兩條路（位元 32：那群人最多 k 壞／至少 k+1 壞）。
   */
  kind: 'main' | 'alt' | 'rest' | 'all' | 'low' | 'high';
  /** 分子假設的那條讀法（'all' = null）。 */
  read: LoyalFlowItem | null;
  /** 這一格在兩個世界合起來的份量（世界的權重 × 世界內的比例；'rest' 也是一格，一個世界的格子加起來 = 那個世界的權重）。 */
  share: number;
  /** 這一格裡每個座位的 P(紅)。 */
  red: Map<string, number>;
  /** 只看這一格最乾淨的隊（不乘 θ、不偏信）。 */
  best: PercivalScored | null;
  /** 'alt' 格：第一種讀法的那群人（例如 2、4、9）照這一格的 P(紅) 由好到壞；其他 = 空。 */
  ranking: string[];
  /** 這個世界兩種讀法在紅方人數上互斥（同時成立的份量 ≤ `PERCIVAL_FLOW_EXCLUSIVE`）。 */
  exclusive: boolean;
}

/**
 * R3（Edward 2026-12-15 通用規則）：「兩種推理對一個座位意見相反，而有一樣安全的隊避開他時，就避開」。
 * 分數在 chosen 的 `PERCIVAL_FLOW_DISPUTE_TOL` 以內、挑隊路線相同（從交集挑的只和交集比）、不多派姆指（同一種隊，或極化 → 平滑；
 * 有爭議的座位不算姆指，換成派姆指等於拿一個押在一個世界的人換掉有爭議的人——第 4 輪審查）的隊裡，選有爭議的座位最少的那隊；
 * 沒有更少的就回傳 chosen 本身。同樣少照 `better` 的順序。
 */
export function percivalAvoidDisputed<T extends Pick<PercivalScored, 'team' | 'kind' | 'score' | 'fromCommon'>>(
  chosen: T,
  pool: readonly T[],
  disputed: readonly string[],
  better: (a: T, b: T) => boolean,
  keep: (s: T) => boolean = () => true,
): T {
  if (disputed.length === 0 || !(chosen.score > 0)) return chosen;
  const nDis = (s: T): number => s.team.filter((id) => disputed.includes(id)).length;
  const near = pool.filter((s) => s.fromCommon === chosen.fromCommon && (s.kind === chosen.kind || s.kind === 'smooth')
    && s.score >= chosen.score * (1 - PERCIVAL_FLOW_DISPUTE_TOL) && (s === chosen || keep(s)));
  const alt = near.reduce((m, s) => (nDis(s) < nDis(m) || (nDis(s) === nDis(m) && nDis(s) < nDis(chosen) && better(s, m)) ? s : m), chosen);
  return nDis(alt) < nDis(chosen) ? alt : chosen;
}

/** 同分的順序：隊伍＋局面的雜湊（FNV-1a；不照座位序，也不用亂數——解釋重播和實際決定一定一樣）。 */
function tieKey(obs: PlayerObservation, team: readonly string[]): number {
  const s = `pfl|${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${(obs.voteHistory ?? []).length}|${[...team].sort().join(',')}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

const SCORE_TOL = 1e-12;
/** 分數量化到 SCORE_TOL 的格子（`percivalFlowBetter` 和說明文字的「照讀法誰比較好」用同一個格子）。 */
const scoreBucket = (x: number): number => Math.round(x / SCORE_TOL);
/** 「照讀法」的分數：拿掉 vouch × lake 的乘數（score ÷ bonus）。 */
const rawScoreOf = (x: Pick<PercivalScored, 'score' | 'bonus'>): number => (x.bonus > 0 ? x.score / x.bonus : x.score);

/**
 * 「a 比 b 好」：分數（量化到 SCORE_TOL 的格子）高；同一格先平滑，再照雜湊，最後照隊伍字串。
 * 這是全序（Codex 審查 Low：原本「差在 1e-12 內算同分」不可遞移，0、0.75e-12、1.5e-12 三隊的結果會跟列舉順序有關）。
 */
export function percivalFlowBetter(obs: PlayerObservation): (a: Pick<PercivalScored, 'team' | 'kind' | 'score'>, b: Pick<PercivalScored, 'team' | 'kind' | 'score'>) => boolean {
  const bucket = scoreBucket;
  const teamKey = (t: readonly string[]): string => [...t].sort().join(',');
  return (a, b) => {
    const qa = bucket(a.score);
    const qb = bucket(b.score);
    if (qa !== qb) return qa > qb;
    if ((a.kind === 'smooth') !== (b.kind === 'smooth')) return a.kind === 'smooth';
    const ha = tieKey(obs, a.team);
    const hb = tieKey(obs, b.team);
    if (ha !== hb) return ha < hb;
    return teamKey(a.team) < teamKey(b.team);
  };
}
/** 兩個世界的權重差在這以內 = 一樣重（不偏信）。 */
const PERCIVAL_FLOW_EVEN = 1e-9;

/** 不把姆指派法當梅林資訊的兩個世界比例（自己當忠臣、`percivalMerlinInfo` = 0、不讀姆指專屬的梅林資訊；投票、任務、湖、提議的一般讀法照算）；只在說明裡當對照。 */
function loyalSplit(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, A: string, B: string): [number, number] | null {
  try {
    const lo: PlayerObservation = { ...obs, myRole: 'loyal', knownWizards: [] };
    const p = bayesWorlds(lo, bayesOptionsOf({ ...tuning, percivalMerlinInfo: 0, leaderReads: 0 }));
    const ba = p.bitOf(A);
    const bb = p.bitOf(B);
    let a = 0;
    let b = 0;
    p.worlds.forEach((w, i) => { if ((w & ba) === 0 && (w & bb) !== 0) a += p.wts[i]; else if ((w & bb) === 0 && (w & ba) !== 0) b += p.wts[i]; });
    return a + b > 0 ? [a / (a + b), b / (a + b)] : null;
  } catch {
    return null;
  }
}

/** 第 3 局以後的延伸在這一局開著（`percivalFlowLate` 的位元）。 */
function lateRoundOn(tuning: Readonly<Partial<AgentTuning>>, round: number): boolean {
  return round >= 3 && round <= 5 && ((tuning.percivalFlowLate ?? 0) & (1 << (round - 3))) !== 0;
}

/** 兩邊各贏了幾局（只看公開的任務結果）。 */
function winsOf(obs: PlayerObservation): { blue: number; red: number } {
  const q = obs.questResults ?? [];
  return { blue: q.filter((r) => r === 'success').length, red: q.filter((r) => r === 'fail').length };
}

/** 有一方已經兩勝。 */
function someoneOnTwoWins(obs: PlayerObservation): boolean {
  const { blue, red } = winsOf(obs);
  return blue >= 2 || red >= 2;
}

/** 好人已經兩勝、紅方還沒（第 3 局 2:0、第 4 局 2:1；wiki-207 二：藏梅林優先）。 */
function blueOnMatchPoint(obs: PlayerObservation): boolean {
  const { blue, red } = winsOf(obs);
  return blue === 2 && red < 2;
}

/** 比分（只看公開的任務結果）：第 3 局 0:2、第 4 局 1:2（紅方兩勝）、第 4 局 2:1（好人兩勝）。 */
function matchCell(obs: PlayerObservation, round: number): PercivalTwoWorlds['cell'] {
  const q = obs.questResults ?? [];
  const fails = q.filter((r) => r === 'fail').length;
  const wins = q.filter((r) => r === 'success').length;
  if (round === 3 && fails === 2 && wins === 0) return 'redKey3';
  if (round === 4 && fails === 2 && wins === 1) return 'redKey4';
  if (round === 4 && fails === 1 && wins === 2) return 'blueMatch4';
  return null;
}

/** 測試、校正用：覆寫 θ（梅林位置）與偏信的次方 β（不給、或不是有效的數就用常數）。 */
export interface PercivalFlowParams {
  slot?: number;
  lean?: number;
  /** 測試用：C1 強制選這個世界（0 = thumbs[0] 是梅林）；只在位元 2 開、兩個世界都還在、不是只看開不開藍時有用。 */
  commit?: 0 | 1;
}

/**
 * 偏信的次方：兩個世界的權重各取 β 次方再正規化（W'_k ∝ W_k^β）。
 * 交集湊得滿一隊（共同偏好 ≥ 隊伍人數 − 1）→ β = 1（照實際權重，不另外偏信：交集決定）；交集一個人都沒有 → β = `PERCIVAL_FLOW_LEAN`；
 * 中間照交集佔一隊的比例線性內插。50/50 時任何 β 都還是 50/50（沒有斷點）。
 */
function leanPower(commonGood: number, size: number, lean: number): number {
  return 1 + (lean - 1) * (1 - overlapOf(commonGood, size));
}

/** 交集佔一隊（扣掉自己）的比例：0 = 兩個世界不相交，1 = 交集湊得滿一隊。 */
function overlapOf(commonGood: number, size: number): number {
  return size > 1 ? Math.min(1, commonGood / (size - 1)) : 1;
}

function validSlot(x: number | undefined): boolean { return typeof x === 'number' && Number.isFinite(x) && x >= 0; }
function validLean(x: number | undefined): boolean { return typeof x === 'number' && Number.isFinite(x) && x >= 1; }

/**
 * 兩個世界的讀法與每一隊的分數（不檢查閘門以外的條件）；沒有可以派的隊、或兩個世界都沒有質量時 null。
 * 新分岔點（位元 64）不拆剛成功的隊（或加上自己；站長 11/03，和忠臣同一條）：沒有它時會整隊留著的，照沒有它的那一次挑。
 * 反過來，只有換上的隊留著剛成功的隊時就換，不比乾淨。其他的：換上的隊在選定的世界裡沒有比較乾淨（一樣乾淨也算），照沒有它的那一次挑（位元 128；和忠臣同一條）。
 */
export function percivalFlowPick(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  /** `copies` = 不套「不照抄拇指派過的隊」（比對用）。`respond` = false：不看回應上家（`respondLead`）。 */
  opts: { loyalView?: boolean; params?: PercivalFlowParams; copies?: boolean; respond?: boolean } = {},
): PercivalFlowPick | null {
  const p = flowPickAnswered(tuning, obs, opts);
  const bits = Math.round(tuning.percivalFlowLead ?? 0);
  if (!p || (bits & PERCIVAL_FLOW_BRANCHES) === 0) return p;
  const steady = (bits & PERCIVAL_FLOW_STEADY) !== 0;
  const keeps = keepsSucceeded(tuning, obs, p.team);
  if (!steady && (keeps || succeededCore(tuning, obs) === null)) return p;
  const before = flowPickAnswered({ ...tuning, percivalFlowLead: bits & ~PERCIVAL_FLOW_BRANCHES }, obs, opts);
  if (!before || sameTeam(before.team, p.team)) return p;
  if (keeps !== keepsSucceeded(tuning, obs, before.team)) return keeps ? p : before;
  if (!steady) return p;
  // 選定的世界裡整體的乾淨（不算派梅林的代價：不帶他不能當成比較髒的理由）。沒有挑出區間隊的時候也比；兩次選的世界不一樣才看兩個世界合起來。
  const world = p.committed !== null && p.committed === before.committed ? p.committed : null;
  const clean = (team: readonly string[]): number => { const s = p.scoreOf(team); return s ? (world === null ? s.whole : s.clean[world]) : 0; };
  return clean(p.team) > clean(before.team) + 1e-9 ? { ...p, passedOver: before.team } : { ...before, passedOver: p.team };
}

/** 照讀法挑，再看回應得了上家沒有（`respondLead`）。 */
function flowPickAnswered(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  opts: { loyalView?: boolean; params?: PercivalFlowParams; copies?: boolean; respond?: boolean },
): PercivalFlowPick | null {
  const p = flowPickFresh(tuning, obs, opts);
  if (!p || opts.respond === false || !respondPools(tuning, obs)) return p;
  // 第 1、2 局：照讀法挑的隊回應不了上家時，才在回應得了的隊裡再挑一次（讀法不變，RespondLead.ts）。
  const r = flowPickOnce(tuning, obs, opts, opts.copies !== true, p.team);
  return r?.respondOut ? { ...r, copied: p.copied } : p;
}

/** 不看回應上家：照讀法挑，挑到照抄拇指的隊時拿掉再挑一次。 */
function flowPickFresh(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  opts: { loyalView?: boolean; params?: PercivalFlowParams; copies?: boolean },
): PercivalFlowPick | null {
  const free = flowPickOnce(tuning, obs, opts, false);
  const thumb = free && opts.copies !== true ? free.copyOf(free.team) : null;
  if (!free || thumb === null) return free;
  const p = flowPickOnce(tuning, obs, opts, true);
  // 第 1 局的強制局派了就出、又還沒有相信哪一根：換的隊整體乾淨不到照抄那一隊的 `percivalForcedCopy` 倍，就照派那一隊。
  const keep = (obs.currentRound ?? 1) === 1 && (obs.failCount ?? 0) >= 4 && free.noneBy !== null ? tuning.percivalForcedCopy ?? 0 : 0;
  if (p && keep > 0 && (free.scoreOf(p.team)?.whole ?? 0) < keep * (free.scoreOf(free.team)?.whole ?? 0)) {
    const sent = [...free.team].sort().join(',');
    return { ...free, copyOf: (t) => ([...t].sort().join(',') === sent ? null : free.copyOf(t)), copyKept: { instead: [...p.team], thumb } };
  }
  return p && { ...p, copied: { team: [...free.team], thumb } };
}

/**
 * 挑一次。讀法（選哪個世界、區間分哪一群人、忠臣視角的可派性）一律照所有能派的隊；`noCopies` = 從讀法挑隊時，拿掉照抄拇指的隊。
 * 只有照讀法會派的就是照抄的隊時才拿掉再挑一次（`percivalFlowPick`），所以這一條不會改到怎麼讀別人。
 */
function flowPickOnce(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  opts: { loyalView?: boolean; params?: PercivalFlowParams },
  noCopies: boolean,
  /** 照讀法挑的隊：給了就看它回應得了上家沒有，回應不了就只在回應得了的隊裡挑。 */
  asked: readonly string[] | null = null,
): PercivalFlowPick | null {
  const thumbs = thumbsOf(obs);
  if (!thumbs) return null;
  const [A, B] = thumbs;
  const ids = obs.allPlayerIds;
  const me = obs.myPlayerId;
  if (!ids.includes(me)) return null;
  const round = obs.currentRound ?? 1;
  const size = AVALON_CONFIG[obs.playerCount]?.questTeams[round - 1] ?? 0;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  if (!(size > 0) || size > ids.length) return null;
  // 覆寫值要是有限的數（θ ≥ 0、β ≥ 1），不然用預設（Codex 審查 Low：NaN 會讓每一隊的分數都不是數字、默默退回原本的隊）。
  const THETA = validSlot(opts.params?.slot) ? opts.params!.slot! : PERCIVAL_FLOW_MERLIN_SLOT;
  const LEAN = validLean(opts.params?.lean) ? opts.params!.lean! : PERCIVAL_FLOW_LEAN;
  const post = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0 || post.wts.length !== post.worlds.length) return null;
  const ba = post.bitOf(A);
  const bb = post.bitOf(B);
  // 世界類別：0 = A 是梅林（A 藍 B 紅）、1 = B 是梅林；其他（兩根同色）= −1。
  const cls: number[] = post.worlds.map((w): number => ((w & ba) === 0 && (w & bb) !== 0 ? 0 : (w & bb) === 0 && (w & ba) !== 0 ? 1 : -1));
  const mass: [number, number] = [0, 0];
  let total = 0;
  post.worlds.forEach((_, i) => { total += post.wts[i]; const k = cls[i]; if (k === 0 || k === 1) mass[k] += post.wts[i]; });
  // 審查 #1（第 2 輪）：只剩一個世界（公開資訊、自己的湖、任務結果排除了另一個）也要能挑——那就是「已知的世界」。
  if (!(mass[0] + mass[1] > 0) || !(total > 0)) return null;
  const alive: [boolean, boolean] = [mass[0] > 0, mass[1] > 0];
  const weight: [number, number] = [mass[0] / (mass[0] + mass[1]), mass[1] / (mass[0] + mass[1])];
  const redIn = (k: 0 | 1): Map<string, number> => new Map(ids.map((id) => {
    const b = post.bitOf(id);
    let r = 0;
    post.worlds.forEach((w, i) => { if (cls[i] === k && (w & b) !== 0) r += post.wts[i]; });
    return [id, r / mass[k]] as const;
  }));
  // 沒有質量的世界：讀法照另一個（只有一個已知世界；共同資訊 = 那個世界的讀法）。
  const live = alive[0] ? 0 : 1;
  const redLive = redIn(live);
  const red: [Map<string, number>, Map<string, number>] = [alive[0] ? (live === 0 ? redLive : redIn(0)) : redLive, alive[1] ? (live === 1 ? redLive : redIn(1)) : redLive];
  const plain = ids.filter((id) => id !== me && id !== A && id !== B);
  const commonGood = plain.filter((id) => Math.max(red[0].get(id)!, red[1].get(id)!) <= PERCIVAL_FLOW_COMMON_GOOD);
  const commonBad = plain.filter((id) => Math.min(red[0].get(id)!, red[1].get(id)!) >= PERCIVAL_FLOW_COMMON_BAD);
  const forced = (obs.failCount ?? 0) >= 4;
  // 紅方兩勝、這局開紅就輸（第 3 局 0:2、第 4 局 1:2）：只看開不開藍（wiki-207 一）。只在第 3 局以後的延伸（`percivalFlowLate`）；第 1、2 局不會有兩紅。
  const cell = matchCell(obs, round);
  const keyRound = (cell === 'redKey3' || cell === 'redKey4') && lateRoundOn(tuning, round);
  // 強制局只看開不開藍；好人已經兩勝（第 3 局 2:0、第 4 局 2:1）的強制局不算：開藍就直接進刺殺、開紅還有容錯，照樣藏梅林優先（同篇二）——
  // 派梅林付 θ、C6 也要過。那兩格不走兩個世界挑隊，只有拇指那一格的檢查（`percivalThumbSeatCheck`）會算到這裡。
  const onlyWin = (forced && !blueOnMatchPoint(obs)) || keyRound;
  const room = commonGood.length >= size - 1;
  // 站邊（`percivalStance`；PercivalStance.ts）：先決定 A 是梅林、B 是梅林，還是分不出來。測試指定世界時照指定。
  const redTwo = winsOf(obs).red === 2;
  const stBits = Math.round(tuning.percivalStance ?? 0);
  const stHere = stBits > 0 && (round >= 3 || forced || (stBits & STANCE_EARLY) !== 0);
  const stance = stHere ? stanceOf(weight[0], alive, percivalThumbActs(obs), tuning.percivalStanceTau || STANCE_TAU) : null;
  const stWorld = stance !== null && (stBits & STANCE_WORLD) !== 0;
  const stLast = stHere && (stBits & STANCE_LAST) !== 0;
  // 紅方兩勝時多一個紅就輸：照整體的乾淨挑，不因為分不出來就不帶拇指。
  const byWorse = stance !== null && (stBits & STANCE_NONE) !== 0 && stance.stance === 'none' && !redTwo && opts.params?.commit === undefined;
  const overlap = overlapOf(commonGood.length, size);
  const both = alive[0] && alive[1];
  // 偏信的來源 = 派西的後驗（投票、任務等公開資訊 × 姆指的派法當梅林資訊）。Edward 2026-12-11 裁定忠臣視角就是「旁觀者看得到的所有資訊＋
  // 假設自己是忠臣時怎麼想」，包含誰派得像梅林；兩個世界不相交時決定偏信的就是它（Spot 3：3 的派法像梅林 → 偏 3；2026-12-15 之前的預設因此派 1235，Edward 2026-12-15 收回，現在的預設見 `PercivalSpot3Bayes.test.ts`）。
  // 不把姆指派法當梅林資訊的比例（`loyalSplit`）不是忠臣視角，只在說明裡當對照。
  const loyalWeight = both && !onlyWin && opts.loyalView ? loyalSplit(tuning, obs, A, B) : null;
  const leanBase = weight;
  const beta = leanPower(commonGood.length, size, LEAN);
  const pw: [number, number] = [leanBase[0] > 0 ? leanBase[0] ** beta : 0, leanBase[1] > 0 ? leanBase[1] ** beta : 0];
  const pz = pw[0] + pw[1];
  // 只剩一個世界時 leanBase = weight（沒有質量的世界是 0）；算不出來（不是有限的數）→ 照派西的後驗。
  const leanWeight: [number, number] = pz > 0 && Number.isFinite(pz) ? [pw[0] / pz, pw[1] / pz] : [weight[0], weight[1]];
  const worlds: PercivalTwoWorlds = {
    thumbs: [A, B],
    weight,
    leanWeight,
    overlap,
    alive,
    loyalWeight,
    red,
    commonGood,
    commonBad,
    room,
    lean: leanWeight[1] > leanWeight[0] ? 1 : 0,
    even: Math.abs(leanWeight[0] - leanWeight[1]) <= PERCIVAL_FLOW_EVEN,
    forced,
    onlyWin,
    keyRound,
    cell,
  };
  // 梅林位置價值：公開確定層已經認定這根鐵藍（梅林早就被認出來）→ 1。
  let pub: ReturnType<typeof buildCertainty> | null = null;
  if (!onlyWin) { try { pub = buildCertainty(publicView93(obs)); } catch { pub = null; } }
  // 2:2 開紅就輸，藏不藏梅林不影響挑隊。
  const slot = (t: string): number => (onlyWin || (stWorld && redTwo && round === 5) || (pub && pub.isCertGood(t)) ? 1 : THETA);
  const slotA = slot(A);
  const slotB = slot(B);
  // 第 3 局起（位元 16）：照派他上過、沒有失敗牌的隊（原樣，或再加一個人）時 θ = 1。
  const thetaLate = percivalThetaLate(tuning, obs);
  const slotOn = (team: readonly string[], k: 0 | 1): number => {
    const t = k === 0 ? A : B;
    if (!team.includes(t)) return 1;
    return thetaLate && cleanRunWith(obs, team, t, 1) ? 1 : k === 0 ? slotA : slotB;
  };
  // 第 1 局不帶姆指的裁定（例外：另一根姆指當隊長時放進隊的那一根）。
  const r1NoThumbs = percivalNoThumbsR1Active(tuning as AgentTuning, obs);
  const r1Allowed = r1NoThumbs ? percivalR1ThumbException(tuning as AgentTuning, obs) : null;
  const thumbOk = (t: string): boolean => !r1NoThumbs || t === r1Allowed;
  const barred = new Set(provenRedBar(tuning, obs));
  // 紅藍紅的第 4 局：不整隊照派第 2 局的隊（wiki-207【經驗】）。
  // 第 2 局的隊照後驗已經確定沒有紅（例如鐵邏輯算出來全是好人）時不擋（Gemini 審查 #601：【經驗】不蓋過【邏輯】）。
  const rbrRaw = percivalRbrR2Team(tuning, obs);
  const r2Mask = rbrRaw ? rbrRaw.reduce((m, id) => m | post.bitOf(id), 0) : 0;
  const r2Red = rbrRaw ? post.worlds.reduce((a, w, i) => a + ((w & r2Mask) !== 0 ? post.wts[i] : 0), 0) / total : 0;
  const rbrR2 = rbrRaw && r2Red > 1e-9 ? rbrRaw : null;
  const rbrHit = (team: readonly string[]): boolean => !!rbrR2 && rbrR2.every((id) => team.includes(id));
  const lake = currentLakeHolder(obs);
  const pRed = new Map(ids.map((id) => { const b = post.bitOf(id); return [id, post.worlds.reduce((a, w, i) => a + ((w & b) !== 0 ? post.wts[i] : 0), 0) / total] as const; }));
  // 被別的偏藍隊長派過的人。姆指自己的提議不算（審查 #5，第 2 輪）：姆指的派法已經在每個世界裡當梅林資訊讀過，再 vouch 一次是重複算。
  const vouched = new Set<string>();
  for (const v of obs.voteHistory ?? []) {
    if (v.attempt >= 5 || v.leader === me || v.leader === A || v.leader === B || (pRed.get(v.leader) ?? 1) >= 0.5) continue;
    for (const id of v.team ?? []) if (id !== v.leader && id !== me) vouched.add(id);
  }
  const view = ironViewNow(obs);
  // 紅方兩勝的關鍵局（含這一局的強制局）：只照後驗挑最穩的隊，不乘 vouch／湖（wiki-207 一「這時派票求的是最穩」「優先選鐵邏輯和湖中線最支持的人」；
  // 派過誰的票已經在後驗裡讀過）。其他強制局照 Edward Spot 2 保留（「7 ＞ 6／8 ＞ 0」靠 vouch）。
  const bonus = (team: readonly string[]): number => {
    if (keyRound || (stLast && forced && redTwo)) return 1;
    let x = 1;
    for (const id of team) if (vouched.has(id)) x *= PERCIVAL_FLOW_VOUCH;
    // 持湖者是自己時不扣（審查 #4）。
    if (lake && lake !== me && team.includes(lake)) x *= PERCIVAL_FLOW_LAKE;
    return x;
  };
  const legal0 = (team: readonly string[], both = false): boolean => {
    if (team.length !== size || !team.includes(me) || new Set(team).size !== size || team.some((id) => !ids.includes(id))) return false;
    if (!both && team.includes(A) && team.includes(B)) return false;
    if ((team.includes(A) && !thumbOk(A)) || (team.includes(B) && !thumbOk(B))) return false;
    if (team.some((id) => barred.has(id))) return false;
    return ironTeamBreach(obs, [...team], view).length === 0;
  };
  // 擋掉的隊裡有照讀法一定成功的、能派的隊裡卻沒有：不擋（Gemini 審查 #601 第 2 輪：【經驗】不蓋過【邏輯】）。在列舉完才決定。
  let rbrLifted = false;
  const legal = (team: readonly string[]): boolean => legal0(team) && (rbrLifted || !rbrHit(team));
  const commonSet = new Set(commonGood);
  const evaluate = (team: readonly string[]): PercivalScored => {
    let mask = 0;
    for (const id of team) mask |= post.bitOf(id);
    const sendA = team.includes(A);
    const sendB = team.includes(B);
    const c: [number, number] = [0, 0];
    let all = 0;
    post.worlds.forEach((w, i) => {
      let x = w & mask;
      let n = 0;
      while (x) { x &= x - 1; n++; }
      // 隊上紅的人數到 `need` 就失敗。派姆指 X 時，X 是紅的世界：一張失敗就失敗的局一定失敗（乾淨 = 0）；
      // 要兩張失敗才失敗的局，那個世界的乾淨機率「可以」不是 0（隊上沒有別的紅仍會成功），
      // 但如果那個世界裡每個還有權重的分配都把第二個紅放在隊上，也還是 0（Codex 第 6 輪）。
      if (n >= need) return;
      all += post.wts[i];
      const k = cls[i]; if (k === 0 || k === 1) c[k] += post.wts[i];
    });
    const clean: [number, number] = [alive[0] ? c[0] / mass[0] : 0, alive[1] ? c[1] / mass[1] : 0];
    const whole = all / total;
    const fromCommon = !sendA && !sendB && team.every((id) => id === me || commonSet.has(id));
    let score: number;
    if (onlyWin) {
      // 強制局、紅方兩勝的關鍵局（wiki-207 一）只看開不開藍：整個後驗的乾淨機率（兩根同色的世界也算）× vouch／lake（關鍵局 bonus = 1）。
      // Codex 審查 Medium（vouch 會讓後驗比較髒的隊贏）：拿掉 vouch 的話 Spot 2 預設設定變成 6、8、0 同分（後驗對稱）、7 少 0.0012 → 派 589，
      // Edward 的「7 ＞ 6／8 ＞ 0」（1 派過 137）正是 vouch 這個後驗沒算到的資訊，所以保留；說明文字照實寫（`whole`，見 `percivalFlowPlain`）。
      score = whole * bonus(team);
    } else {
      // 兩個世界照偏信後的權重加起來；派姆指 X 在「X 是梅林」的世界乘 θ（另一個世界 X 是紅：一張失敗就失敗的局乾淨 = 0；
      // 要兩張失敗才失敗的局只剩隊上沒有別的紅的分配會成功，可能大於 0，也可能還是 0）。
      const valued: [number, number] = [clean[0] * slotOn(team, 0), clean[1] * slotOn(team, 1)];
      score = (leanWeight[0] * valued[0] + leanWeight[1] * valued[1]) * bonus(team);
    }
    return { team: [...team], kind: sendA ? 'polarA' : sendB ? 'polarB' : 'smooth', clean, whole, bonus: bonus(team), score, fromCommon };
  };
  // 所有大小正確、有自己（審查 #4）、可以派的隊。
  const others = ids.filter((id) => id !== me);
  const scored: PercivalScored[] = [];
  const rbrScored: PercivalScored[] = [];
  const walk = (start: number, cur: string[]): void => {
    if (cur.length === size) { if (legal(cur)) scored.push(evaluate(cur)); else if (rbrR2 && legal0(cur)) rbrScored.push(evaluate(cur)); return; }
    for (let k = start; k <= others.length - (size - cur.length); k++) walk(k + 1, [...cur, others[k]]);
  };
  walk(0, [me]);
  const SURE = 1 - 1e-9;
  if (rbrScored.some((s) => s.whole >= SURE) && !scored.some((s) => s.whole >= SURE)) {
    rbrLifted = true;
    scored.push(...rbrScored);
    rbrScored.length = 0;
  }
  // 照抄拇指派過、還沒成功的那一整隊（分不出來時，把他換成我的那一隊也算）：有別的隊就不派，只在最後挑隊時拿掉（`noCopies`）。紅方兩勝時只看穩不穩。
  // 分不出來、或強制局時，隊上已經帶了那根拇指就不算照抄：帶了就看得出這隊信他，要派他那個世界裡最好的一整隊——為了不一樣而換一個人，
  // 換上來的常常是另一個世界的好人，變成兩個世界各拿一半（wiki-176 範例 1：信 7 梅可以派 7 自己的 5670，3670 不在任何一個世界的名單上）。
  const finiteAll = scored.filter((s) => Number.isFinite(s.score));
  const listed = (s: PercivalScored): string | null => {
    if (!(byWorse || stWorld) || redTwo || (s.kind !== 'smooth' && (byWorse || forced))) return null;
    return thumbListOf(obs, s.team, byWorse);
  };
  if (finiteAll.length === 0) return null;
  const canRefuse = finiteAll.some((s) => listed(s) === null);
  const copyOf = (team: readonly string[]): string | null => (canRefuse && legal(team) ? listed(evaluate(team)) : null);
  // 2026-12-15 第六輪的位元（`percivalFlowLead`；Edward「只會有兩種世界 3梅 or 6梅」「6 忠臣怎麼可能鐵咬 3」）。
  const flowBits = Math.round(tuning.percivalFlowLead ?? 0);
  // C6（位元 4）：忠臣視角的可派性——每一隊要是坐在我這個位置的忠臣只看公開資訊也派得出來的隊。
  // 百科 wiki-226 五「派的隊要在公開資訊裡說得通（忠臣做得出來），別人才讀得懂、也才會把你認成藍方」；wiki-176「誰做出忠臣用公開資訊……做不到的事，
  // 誰就是在用紅方的能力」。擋掉全部時不擋（照原本的隊）。
  // 強制局（不用投票）、紅方兩勝的關鍵局（只看開不開藍，不分世界：wiki-207 一）不擋。
  const pubView = (flowBits & PERCIVAL_FLOW_GATE) !== 0 && !onlyWin ? publicLoyalView(tuning, obs, need) : null;
  const blockOf: (team: readonly string[]) => PercivalPublicBlock | null = pubView ? loyalViewGate(pubView, obs, need, finiteAll.map((s) => s.team)) : () => null;
  const better = percivalFlowBetter(obs);
  // 一個世界裡的分數：那個世界的乾淨 × 派梅林的代價 θ × vouch／湖；帶到那個世界的莫甘娜 = 0。
  const inWorld = (s: PercivalScored, k: 0 | 1): number => (s.team.includes(k === 0 ? B : A) ? 0 : s.clean[k] * slotOn(s.team, k) * s.bonus);
  // 站了邊的強制局（紅方還沒兩勝）也照那個世界挑。
  const canCommit = (flowBits & PERCIVAL_FLOW_COMMIT) !== 0 && alive[0] && alive[1] && (!onlyWin || (stWorld && forced && !redTwo && !byWorse));
  const topIn = (list: readonly PercivalScored[], k: 0 | 1): number => list.reduce((m, s) => Math.max(m, inWorld(s, k)), 0);
  const prefWorld = (list: readonly PercivalScored[]): { k: 0 | 1; why: NonNullable<PercivalFlowPick['commitReason']> } => {
    if (opts.params?.commit === 0 || opts.params?.commit === 1) return { k: opts.params.commit, why: 'forced' };
    const evenW = Math.abs(weight[0] - weight[1]) <= PERCIVAL_FLOW_EVEN;
    const k: 0 | 1 = weight[0] > weight[1] + PERCIVAL_FLOW_EVEN ? 0 : weight[1] > weight[0] + PERCIVAL_FLOW_EVEN ? 1 : topIn(list, 1) > topIn(list, 0) ? 1 : 0;
    const o: 0 | 1 = k === 0 ? 1 : 0;
    // 比較重的世界裡沒有一隊派得出去（C6 擋光了、或每隊都帶到那個世界的莫甘娜）而另一個世界有：照另一個世界挑。
    if (!(topIn(list, k) > 0) && topIn(list, o) > 0) return { k: o, why: 'empty' };
    return { k, why: !evenW ? 'weight' : Math.abs(topIn(list, 0) - topIn(list, 1)) <= 1e-9 ? 'tie' : 'even' };
  };
  const gate = (list: PercivalScored[]): PercivalScored[] => {
    const ok = pubView ? list.filter((s) => blockOf(s.team) === null) : list;
    return ok.length > 0 ? ok : list;
  };
  // 決勝局（2:2）：開紅就輸，先求開藍——證明全好的隊優先，不然只留整體差不多乾淨的隊；選世界、C6、θ、C4 都只在這些隊裡挑，不會為了押一個世界把隊換成明顯會輸的。
  const deciding = round === 5 && !onlyWin && lateRoundOn(tuning, round) && winsOf(obs).blue === 2 && winsOf(obs).red === 2;
  // 第 3 局起，兩個世界差不多重：分不出誰是梅林就不選世界。兩根都不帶的隊派得出來就只看那些；派不出來（C6 擋光、決勝局不夠乾淨）才在剩下的隊裡挑兩個世界合起來最好的。
  const unsure = byWorse || canCommit && !(stWorld && stance!.stance !== 'none') && opts.params?.commit === undefined && round >= 3
    && (Math.round(tuning.percivalFlowLate ?? 0) & PERCIVAL_LATE_ALWAYS) !== 0 && Math.abs(weight[0] - weight[1]) <= PERCIVAL_LATE_UNSURE;
  const nearCleanest = (list: PercivalScored[], clean: (s: PercivalScored) => number, sure = SURE): PercivalScored[] => {
    const max = list.reduce((m, s) => Math.max(m, clean(s)), 0);
    return list.filter((s) => clean(s) >= (max >= SURE ? sure : max * PERCIVAL_DECIDING_NEAR));
  };
  // 2:2 的強制局：派了就出，開紅就輸。只留證明全好的隊；沒有就只留和最乾淨的差不到 `PERCIVAL_DECIDING_SAME` 的，vouch／湖只在這些隊裡決定（wiki-207 三）。
  // 第 3 局 0:2、第 4 局 1:2 的強制局是關鍵局，本來就不乘 vouch／湖。紅方還沒兩勝的強制局（Spot 2）照舊。
  const lastStand = round === 5 && forced && lateRoundOn(tuning, round) && winsOf(obs).red === 2;
  const maxWhole = finiteAll.reduce((m, s) => Math.max(m, s.whole), 0);
  let base = deciding ? nearCleanest(finiteAll, (s) => s.whole)
    : lastStand ? finiteAll.filter((s) => s.whole >= (maxWhole >= SURE ? SURE : maxWhole - PERCIVAL_DECIDING_SAME)) : finiteAll;
  const world0 = deciding && canCommit && !unsure ? prefWorld(base) : null;
  if (deciding && !unsure && (world0 || !(alive[0] && alive[1]))) base = nearCleanest(base, (s) => s.clean[world0 ? world0.k : live], SURE - PERCIVAL_DECIDING_SAME);
  const finite = gate(base);
  // 可以派的隊：`finite` 是讀法看的，`open` 是挑的。過得了關卡的只剩照抄的隊時，在其他的隊裡挑。
  const own = (list: PercivalScored[]): PercivalScored[] => (noCopies && canRefuse ? list.filter((s) => listed(s) === null) : list);
  const openBase = own(base);
  const openOk = own(finite);
  const { items: open, out: respondOut } = respondPool(tuning, obs, openOk.length > 0 ? openOk : openBase, (s) => s.team, asked, false, asked !== null);
  // 分不出誰是梅林時挑隊的範圍：兩根都不帶的隊，沒有才是全部。
  const noThumb = (list: PercivalScored[]): PercivalScored[] => { const sm = list.filter((s) => s.kind === 'smooth'); return sm.length > 0 ? sm : list; };
  const best: Partial<Record<PercivalTeamKind, PercivalScored>> = {};
  const bestRaw: Partial<Record<PercivalTeamKind, PercivalScored>> = {};
  const rawBetter = (a: PercivalScored, b: PercivalScored): boolean => better({ ...a, score: rawScoreOf(a) }, { ...b, score: rawScoreOf(b) });
  let bestCommon: PercivalScored | null = null;
  let bestCommonRaw: PercivalScored | null = null;
  let top = open[0];
  for (const s of open) {
    if (better(s, top)) top = s;
    const cur = best[s.kind];
    if (!cur || better(s, cur)) best[s.kind] = s;
    const curRaw = bestRaw[s.kind];
    if (!curRaw || rawBetter(s, curRaw)) bestRaw[s.kind] = s;
    if (s.fromCommon && (!bestCommon || better(s, bestCommon))) bestCommon = s;
    if (s.fromCommon && (!bestCommonRaw || rawBetter(s, bestCommonRaw))) bestCommonRaw = s;
  }
  // 交集湊得滿一隊（兩個世界都還在、不是強制局）：先從交集挑（交集的資訊可信度最高）。
  // 只有極化的隊（已經乘 θ）贏過交集最好的隊時才離開交集——既然要離開，就照分數挑最好的隊（審查第 3 輪 #1a：
  // 交集外兩根都不派的隊比極化的隊好時，不能為了「平滑只從交集挑」反而去極化）。
  // 只剩一個世界時沒有「兩個世界的交集」可言，照分數挑那個世界最好的隊（審查第 3 輪 #1b）。
  let chosen = unsure ? best.smooth ?? top : top;
  if (unsure && room && bestCommon) chosen = bestCommon;
  else if (!unsure && alive[0] && alive[1] && room && !onlyWin && bestCommon) {
    const common = bestCommon;
    chosen = open.some((s) => s.kind !== 'smooth' && better(s, common)) ? top : common;
  }
  // C1（位元 2；Edward 2026-12-15 第六輪「只會有兩種世界 3梅 or 6梅」）：先選一個世界（R4 的權重：誰的派法和公開資訊一致、誰還沒動作），
  // 再挑那個世界裡最好的隊——分數 = 那個世界的乾淨 × 派梅林的代價 θ × vouch／湖；不把兩個世界加權成一隊，也不因為「派姆指在另一個世界一定失敗」扣分。
  // 那個世界的莫甘娜不派。兩根都不派的隊只在它本身就是那個世界最好的隊時才會被選到。百科〈派西維爾〉（wiki-176）〈思考 SOP〉：
  // 「派 A 拇指＝『信 A 梅 B 娜』的最佳組合……不派 A、B：『信 A 梅 B 娜』的最佳組合；『信 B 梅 A 娜』的最佳組合」。
  // 〈思考原理與大局觀〉（wiki-26）〈一致性〉的錯誤範例就是把兩個假設各自推出的人湊成一隊（「B、E 是好人的結論，來自兩個不同的假設」），
  // 「多重假設如果導出正確結果，通常看起來會很像能力者」——第五輪的 1570 正是這樣。
  // 選了世界就不再有「交集」這條路線（交集是兩個世界一起看時才有的東西）：交集的隊和其他隊一樣照那個世界的分數比（Antigravity 審查）。
  let committed: 0 | 1 | null = null;
  let commitReason: PercivalFlowPick['commitReason'] = null;
  let pool: PercivalScored[] = unsure ? noThumb(open) : open;
  if (canCommit && !unsure) {
    const read = world0 ?? prefWorld(finite);
    // 那個世界裡派得出去的只有照抄的隊：照另一個世界挑。
    const pref = open !== finite && opts.params?.commit === undefined && !(topIn(open, read.k) > 0) && topIn(open, read.k === 0 ? 1 : 0) > 0
      ? { k: read.k === 0 ? 1 as const : 0 as const, why: 'empty' as const } : read;
    committed = pref.k;
    commitReason = pref.why;
    const k = committed;
    const mor = k === 0 ? B : A;
    const noMor = open.filter((s) => !s.team.includes(mor));
    pool = (noMor.length > 0 ? noMor : open).map((s) => ({ ...s, score: inWorld(s, k), fromCommon: false }));
    let topC = pool[0];
    for (const s of pool) if (better(s, topC)) topC = s;
    chosen = topC;
  }
  // 分不出來（`STANCE_NONE`）：不帶拇指的隊照兩個世界裡比較差的那個排（不是各拿一半），差不多的裡面挑整體比較穩的；兩個世界都不紅的人先。
  // 帶一根拇指的隊要明顯比較穩（算進派梅林的代價，不帶的到不了它的 `STANCE_CARRY`）才輪得到。
  let noneBy: PercivalFlowPick['noneBy'] = null;
  if (byWorse) {
    const worse = (s: PercivalScored): number => Math.min(s.clean[0], s.clean[1]);
    const val = (s: PercivalScored): number => (s.kind === 'smooth' ? s.whole : s.whole * slotOn(s.team, s.kind === 'polarA' ? 0 : 1)) * s.bonus;
    const doubt = (s: PercivalScored): number => s.team.filter((id) => Math.max(red[0].get(id)!, red[1].get(id)!) >= PERCIVAL_FLOW_DISPUTE_HI).length;
    const pickNone = (list: readonly PercivalScored[]): { near: PercivalScored[]; best: PercivalScored; over: PercivalScored | null } => {
      const by = (xs: readonly PercivalScored[]): PercivalScored => xs.reduce((m, s) => (better(s, m) ? s : m));
      const v = list.map((s) => ({ ...s, score: val(s), fromCommon: false }));
      const sm = v.filter((s) => s.kind === 'smooth');
      const th = v.filter((s) => s.kind !== 'smooth');
      const top = sm.reduce((m, s) => Math.max(m, worse(s)), 0);
      const near0 = sm.filter((s) => worse(s) >= top * STANCE_NEAR);
      const least = Math.min(...near0.map(doubt));
      const near = near0.filter((s) => doubt(s) === least);
      const s0 = near.length > 0 ? by(near) : null;
      const t0 = th.length > 0 ? by(th) : null;
      return t0 && (!s0 || s0.score < t0.score * STANCE_CARRY) ? { near: [t0], best: t0, over: s0 } : { near, best: s0!, over: null };
    };
    const r = pickNone(open);
    chosen = r.best;
    pool = r.near;
    noneBy = { over: r.best.kind === 'smooth' ? null : r.over ? [...r.over.team] : [] };
  }
  // 紅方兩勝的第 4 局（要兩張失敗；wiki-207 一「可以容許一人不確定」）：先求不讓兩個紅同車（`whole` 最高），一樣穩（差不到 `R4_MATCH_POINT_EPS`）的隊裡
  // 挑隊上沒有紅的機率最高的——容許「一個」不確定的人，不是多帶一個也沒差（忠臣隊長的 `matchPointTeam` 同一條）。
  // 派西多一條：一樣穩的隊裡帶拇指要付 θ（公開確定層認定鐵藍的那根不用）——這一局的勝算一樣時，沒有理由讓梅林更好認。
  let steadiest: PercivalFlowPick['steadiest'] = null;
  let keyWorld: string | null = null;
  // 紅藍紅有沒有改到這一格的決定（不擋第 2 局的隊時會不會挑到它；這一格不只照分數挑，不能只比分數）；不是這一格 = null。
  let rbrTaken: boolean | null = null;
  if (keyRound && need >= 2) {
    const noRed = (team: readonly string[]): number => {
      const m = team.reduce((x, id) => x | post.bitOf(id), 0);
      return post.worlds.reduce((a, w, i) => a + ((w & m) === 0 ? post.wts[i] : 0), 0) / total;
    };
    let hidePub: ReturnType<typeof buildCertainty> | null | undefined;
    const hide = (team: readonly string[]): number => {
      const t = team.includes(A) ? A : team.includes(B) ? B : null;
      // 強制局派了就出、開紅就輸：不算藏梅林。
      if (t === null || forced) return 1;
      if (hidePub === undefined) { try { hidePub = buildCertainty(publicView93(obs)); } catch { hidePub = null; } }
      return hidePub && hidePub.isCertGood(t) ? 1 : THETA;
    };
    // 量化成同一種格子再比（和 `better` 一樣），結果和列舉的順序無關。
    // 站了邊：整體差不多穩（`STANCE_KEY`）的隊裡照那個世界挑最穩的，換邊就整隊換（強制局派了就出，只看整體）。
    const side = stWorld && !forced && stance!.stance !== 'none' ? (stance!.stance === 'A' ? 0 : 1) : null;
    keyWorld = side === null ? null : [A, B][side];
    const steadyPick = (all: readonly PercivalScored[]): PercivalScored => {
      const topAll = all.reduce((m, x) => Math.max(m, x.whole), 0);
      const list = side === null ? all : all.filter((x) => x.whole >= topAll * STANCE_KEY);
      const steady = (x: PercivalScored): number => (side === null ? x.whole : x.clean[side]);
      const max = list.reduce((m, x) => Math.max(m, steady(x)), 0);
      const floor = forced && max >= SURE ? SURE : max - R4_MATCH_POINT_EPS; // 強制局：有證明會成功的隊就只看那些
      return list.filter((x) => steady(x) >= floor).map((x) => ({ x, v: scoreBucket(noRed(x.team) * hide(x.team)) }))
        .reduce((m, c) => (c.v > m.v || (c.v === m.v && better(c.x, m.x)) ? c : m)).x;
    };
    const pick = steadyPick(finite);
    if (pick !== chosen) {
      // 改挑的隊照讀法沒有比較乾淨 = 是為了不帶最穩那隊上的拇指才改的（說明要照實寫）。
      const thumb = chosen.team.includes(A) ? A : chosen.team.includes(B) ? B : null;
      const cleaner = scoreBucket(noRed(pick.team)) > scoreBucket(noRed(chosen.team));
      const hideThumb = !cleaner && hide(chosen.team) < 1 && hide(pick.team) >= 1 ? thumb : null;
      steadiest = { ...chosen, hideThumb, world: pick.whole < chosen.whole - R4_MATCH_POINT_EPS || (!cleaner && hideThumb === null) ? keyWorld : null };
      chosen = pick;
    }
    const blocked = rbrScored.filter((x) => Number.isFinite(x.score));
    rbrTaken = blocked.length > 0 && rbrHit(steadyPick([...finite, ...blocked]).team);
  }
  // 紅方兩勝、要兩張失敗才失敗：兩根拇指裡只有莫甘娜一個紅，其他人都穩的話，兩根都帶也過得了（wiki-207 一「不讓兩個壞人同車」；#602）。沒有別的隊差不多穩時才用。
  let bothFor: string[] | null = null;
  if (stLast && redTwo && need >= 2 && size >= 3) {
    const rest = others.filter((id) => id !== A && id !== B);
    let top: PercivalScored | null = null;
    const pairWalk = (start: number, cur: string[]): void => {
      if (cur.length === size) { if (legal0(cur, true)) { const s = evaluate(cur); if (Number.isFinite(s.score) && (!top || better({ ...s, score: s.whole }, { ...top, score: top.whole }))) top = s; } return; }
      for (let k = start; k < rest.length; k++) pairWalk(k + 1, [...cur, rest[k]]);
    };
    pairWalk(0, [me, A, B]);
    const t = top as PercivalScored | null;
    if (t && chosen.whole < t.whole * STANCE_NEAR) { bothFor = [...chosen.team]; chosen = t; }
  }
  // 2026-12-15 拇指世界的一致性讀法（位元 16）：說明用，也決定子假設的格子。
  const lf = bayesOptionsOf(tuning).loyalFlow;
  const on1215 = !!lf && (lf.phases & LOYAL_FLOW_READS_1215) !== 0 && (loyalFlowViewApplies(lf, obs) || percivalReadsOnlyApplies(lf, obs));
  const reads = on1215 ? percivalConsistencyItems(obs, lf!.maxRound) : [];
  // R1、R2（Edward 2026-12-15 補充）：每個世界 × 子假設各一格，各自的紅、各自最乾淨的隊；不平均成一個讀法。
  // 和 2026-12-15 的讀法一起放在位元 16 裡（關著時沒有格子、也不避開有爭議的座位：和之前一樣）。
  const cells: PercivalCell[] = [];
  const cellIdx: number[][] = [];
  const cellMass: number[] = [];
  const both2 = alive[0] && alive[1];
  if (on1215 && both2 && !onlyWin) {
    const maskOf = (ids: readonly string[]): number => ids.reduce((m, id) => m | post.bitOf(id), 0);
    const popc = (x: number): number => { let c = 0; for (let y = x; y; y &= y - 1) c++; return c; };
    const teamMasks = open.map((s) => maskOf(s.team));
    for (const k of [0, 1] as const) {
      const X = k === 0 ? A : B;
      const split = reads.find((x) => x.term === 'merlinReturn' && (x.offIfRed ?? []).includes(X) && (x.orGroup ?? []).length > 0) ?? null;
      const g = split ? maskOf(split.group ?? []) : 0;
      const og = split ? maskOf(split.orGroup ?? []) : 0;
      const isMain = (w: number): boolean => popc(w & g) >= (split?.atLeast ?? 0);
      const isAlt = (w: number): boolean => popc(w & og) >= (split?.orAtLeast ?? 1);
      let both = 0;
      if (split) post.worlds.forEach((w, i) => { if (cls[i] === k && isMain(w) && isAlt(w)) both += post.wts[i]; });
      const exclusive = !!split && both / mass[k] <= PERCIVAL_FLOW_EXCLUSIVE;
      // 只有紅方人數真的容不下兩種讀法（R1）才分格；分格時兩種讀法都不成立的那些紅方組合另成一格（'rest'），世界的份量不會漏掉（第 4 輪審查）。
      const defs: [PercivalCell['kind'], (w: number) => boolean][] = split && exclusive
        ? [['main', isMain], ['alt', (w) => isAlt(w) && !isMain(w)], ['rest', (w) => !isMain(w) && !isAlt(w)]]
        : [['all', () => true]];
      for (const [kind, f] of defs) {
        const idx: number[] = [];
        let m = 0;
        post.worlds.forEach((w, i) => { if (cls[i] === k && f(w)) { idx.push(i); m += post.wts[i]; } });
        if (!(m > 0)) continue;
        const red = new Map(ids.map((id) => { const b = post.bitOf(id); let r = 0; for (const i of idx) if ((post.worlds[i] & b) !== 0) r += post.wts[i]; return [id, r / m] as const; }));
        let best: PercivalScored | null = null;
        let bestC = -1;
        open.forEach((s, t) => {
          let c = 0;
          for (const i of idx) { if (popc(post.worlds[i] & teamMasks[t]) < need) c += post.wts[i]; }
          c /= m;
          if (!best || c > bestC || (c === bestC && better({ ...s, score: c }, { ...best, score: bestC }))) { best = s; bestC = c; }
        });
        // 「由好到壞」只在那群人最多一壞（atLeast ≥ 2 的另一種讀法）而且紅的機率真的有差時才排（atLeast = 1 時那群人都是好人，沒有順序）。
        const grp = split?.group ?? [];
        const rs = grp.map((id) => red.get(id)!);
        const ranking = kind === 'alt' && split && (split.atLeast ?? 1) >= 2 && Math.max(...rs) - Math.min(...rs) > 1e-6
          ? [...grp].sort((x, y) => red.get(x)! - red.get(y)! || ids.indexOf(x) - ids.indexOf(y))
          : [];
        cells.push({ world: k, kind, read: split && exclusive ? split : null, share: weight[k] * (m / mass[k]), red, best, ranking, exclusive });
        cellIdx.push(idx);
        cellMass.push(m);
      }
    }
  }
  // 區間判斷法（位元 32；Edward 2026-12-16 S1–S8）：選定的世界裡把後驗讀成區間（`intervalView`），格子換成「世界 × 兩條路」，
  // 一律照比較重的那條路挑隊（`intervalPick`：走的那條份量不到 `INTERVAL_PATH` 時才看容錯換隊；之後光譜、公開紀錄）。取代下面的 C7、R3；C6（上面已經擋過）、C1 照舊。
  const ivViews: [IntervalView | null, IntervalView | null] = [null, null];
  let ivRes: IntervalPickResult<IntervalCandidate & { s: PercivalScored }> | null = null;
  let ivScore: ((s: PercivalScored) => number) | null = null;
  let ivOnce: number | null = null;
  let ivLeft: [string[] | null, string[] | null] = [null, null];
  // 有一方兩勝的局不走（和忠臣的 `loyalIntervalState` 一樣；wiki-207）：第 5 局 2:2 開紅就輸，照那個世界整體的讀法挑最乾淨的隊，不只照比較重的那條路。
  const ivOn = (flowBits & PERCIVAL_FLOW_INTERVAL) !== 0 && committed !== null && both2 && !onlyWin && !someoneOnTwoWins(obs);
  if (ivOn) {
    const popc = (x: number): number => { let c = 0; for (let y = x; y; y &= y - 1) c++; return c; };
    const inWorldK = (w: number, k: 0 | 1): boolean => (k === 0 ? (w & ba) === 0 && (w & bb) !== 0 : (w & bb) === 0 && (w & ba) !== 0);
    // S7：「X 跟 Z 打對立」（redOppose）只給兩條路份量（Z 的偏向本來就跟著區間翻）；每條路裡面照沒有這一項的後驗（23 相認這類讀法照樣是路裡面的權重）。
    const bo = bayesOptionsOf(tuning);
    const hard = bo.loyalFlow && (bo.loyalFlow.phases & LOYAL_FLOW_RED_OPPOSE) !== 0
      ? bayesWorlds(obs, { ...bo, loyalFlow: { ...bo.loyalFlow, phases: bo.loyalFlow.phases & ~LOYAL_FLOW_RED_OPPOSE } }) : null;
    const within = hard && hard.worlds.length === post.worlds.length && hard.worlds.every((w, i) => w === post.worlds[i]) ? hard.wts : undefined;
    const newer = (flowBits & PERCIVAL_FLOW_BRANCHES) !== 0;
    for (const k of [0, 1] as const) {
      const mor = k === 0 ? B : A;
      ivViews[k] = intervalView(post, obs, { teams: finite.filter((s) => !s.team.includes(mor)).map((s) => s.team), need, filter: (w) => inWorldK(w, k), within, ...(newer ? { branches: { anchors: true, sources: true } } : {}) });
    }
    const v = ivViews[committed!];
    // S7 照實說：同一份讀法、但每個動作只算一次（位元 32）時，多壞那條路的份量（只給白話用；挑隊照 `post`）。
    if (v && v.primary && bo.loyalFlow && (bo.loyalFlow.phases & LOYAL_FLOW_ACT_DEDUPE) === 0) {
      const once = bayesWorlds(obs, { ...bo, loyalFlow: { ...bo.loyalFlow, phases: bo.loyalFlow.phases | LOYAL_FLOW_ACT_DEDUPE } });
      const gm1 = v.primary.group.members.reduce((m, id) => m | once.bitOf(id), 0);
      const a1 = once.bitOf(A);
      const b1 = once.bitOf(B);
      const inK = (w: number): boolean => (committed === 0 ? (w & a1) === 0 && (w & b1) !== 0 : (w & b1) === 0 && (w & a1) !== 0);
      let t = 0;
      let h = 0;
      once.worlds.forEach((w, i) => { if (!inK(w)) return; t += once.wts[i]; if (popc(w & gm1) > v.primary!.group.k) h += once.wts[i]; });
      ivOnce = t > 0 ? h / t : null;
    }
    if (v && v.primary) {
      const morC = committed === 0 ? B : A;
      const cands = pool.filter((s) => !s.team.includes(morC)).map((s) => {
        const c = v.cleanIn(s.team);
        const f = slotOn(s.team, committed!) * s.bonus;
        return { team: s.team, byPath: [c[0] * f, c[1] * f] as [number, number], s };
      });
      const support = (flowBits & PERCIVAL_FLOW_EXPLAIN) !== 0 ? (team: readonly string[]): number => percivalPublicSupportScore(obs, team, [morC]) : undefined;
      ivRes = intervalPick(v, cands, (a, b) => better(a.s, b.s), { support, safe: v.safe, ownTeams: (flowBits & PERCIVAL_FLOW_BRANCHES) !== 0 });
      if (ivRes) {
        const pathIdx = ivRes.side === 'low' ? 0 : 1;
        // 挑隊的分數 = 走的那條路上的分數（乾淨 × 派梅林的代價 × vouch／湖）。
        ivScore = (s: PercivalScored): number => {
          const c = v.cleanIn(s.team);
          return c[pathIdx] * slotOn(s.team, committed!) * s.bonus;
        };
        chosen = { ...ivRes.pick.s, score: ivScore(ivRes.pick.s) };
        // 說明用：每條路上比提的隊更乾淨的隊裡最乾淨的（照所有能派的隊）；沒有 = 提的隊就是那條路最乾淨的。
        ivLeft = ivRes.proposals.map((c, j) => (c ? finiteAll.reduce<PercivalScored | null>((m, s) => {
          const x = v.cleanIn(s.team)[j];
          const y = v.cleanIn((m ?? c).team)[j];
          return x > y + 1e-9 || (m !== null && x >= y - 1e-9 && better(s, m)) ? s : m;
        }, null)?.team ?? null : null)) as [string[] | null, string[] | null];
        // 區間格子（說明、R3／C7 用）只在區間判斷法真的挑出隊時才換上（#619 第 1 點：候選隊全被濾掉時，後面照原本的格子）。
        cells.length = 0;
        cellIdx.length = 0;
        cellMass.length = 0;
        for (const k of [0, 1] as const) {
          const vk = ivViews[k];
          if (!vk || !vk.primary) continue;
          const gm = vk.primary.group.members.reduce((m, id) => m | post.bitOf(id), 0);
          for (const side of ['low', 'high'] as const) {
            const idx: number[] = [];
            let m = 0;
            post.worlds.forEach((w, i) => { if (cls[i] === k && (popc(w & gm) <= vk.primary!.group.k) === (side === 'low')) { idx.push(i); m += post.wts[i]; } });
            if (!(m > 0)) continue;
            const iv = vk.primary[side];
            const best = iv.best ? open.find((s) => sameTeam(s.team, iv.best!)) ?? null : null;
            cells.push({ world: k, kind: side, read: null, share: weight[k] * (m / mass[k]), red: iv.red, best, ranking: vk.spectrum ?? [], exclusive: false });
            cellIdx.push(idx);
            cellMass.push(m);
          }
        }
      }
    }
  }
  // R3（Edward 2026-12-15 通用規則）：不同格子對一個座位意見相反（一格偏紅、另一格偏好）= 有爭議；分數差在 `PERCIVAL_FLOW_DISPUTE_TOL` 內的隊算一樣安全，
  // 選有爭議的座位最少的那隊（同樣多就照原本的順序）。挑隊的路線不變（從交集挑的只和交集比）。
  // C2（第六輪）：選定世界時，有爭議的座位只看那個世界裡的格子（世界內的份量 ≥ `PERCIVAL_FLOW_CELL_MIN`）；跨世界的比較只用來選世界。
  const heavy = committed !== null
    ? cells.filter((c) => c.world === committed && weight[committed] > 0 && c.share / weight[committed] >= PERCIVAL_FLOW_CELL_MIN)
    : cells.filter((c) => c.share >= PERCIVAL_FLOW_CELL_MIN);
  const disputed = heavy.length >= 2
    ? ids.filter((id) => id !== me && id !== A && id !== B && Math.max(...heavy.map((c) => c.red.get(id)!)) >= PERCIVAL_FLOW_DISPUTE_HI && Math.min(...heavy.map((c) => c.red.get(id)!)) <= PERCIVAL_FLOW_DISPUTE_LO)
    : [];
  // 一隊在每一格的乾淨（每一格自己的紅方組合裡，隊上紅的人數不到 need 的比例）；和 `cells` 對齊。
  const cellClean = (team: readonly string[]): number[] => {
    const tm = team.reduce((m, id) => m | post.bitOf(id), 0);
    return cells.map((_, j) => {
      let c = 0;
      for (const i of cellIdx[j]) { let x = post.worlds[i] & tm; let n = 0; while (x) { x &= x - 1; n++; } if (n < need) c += post.wts[i]; }
      return cellMass[j] > 0 ? c / cellMass[j] : 0;
    });
  };
  // C7（位元 16；Edward「盡可能平滑、容錯率高（假設錯誤或過程錯誤但結果可能還是對的）」；wiki-26〈平滑與極化〉「平滑：假設下得輕，
  // 在很多條世界線裡都成立，容錯高」「不要和遊戲分支混在一起」——平滑講的是同一個世界裡假設的輕重，不是把拇指世界混在一起）：選定的世界裡有兩個以上有份量的子假設時，
  // 分數差不多的隊裡選「最壞的那個子假設裡也最乾淨」的隊——一個假設錯了還可能對；只在一個子假設裡全對的隊是極化的決定（賭對或像能力者）。
  // 只在選定的世界裡比（不是跨世界的平滑：那是 1570 被 Edward 退回的原因）。
  const robustCells = committed !== null && ((flowBits & PERCIVAL_FLOW_ROBUST) !== 0 || ivRes) ? heavy.map((c) => cells.indexOf(c)) : [];
  const robustOf = (team: readonly string[]): number => {
    if (robustCells.length < 2) return 0;
    const cc = cellClean(team);
    return Math.min(...robustCells.map((j) => cc[j]));
  };
  // C7、R3、C4 都只在 C1 挑的隊分數的 `PERCIVAL_FLOW_ROBUST_TOL` 以內換（三步加起來也不會離最好的隊太遠；Antigravity 審查）。
  const s0Score = chosen.score;
  pool = pool.filter((s) => s === chosen || s.score >= s0Score * (1 - PERCIVAL_FLOW_ROBUST_TOL));
  let robustFor: PercivalScored | null = null;
  // 區間判斷法已經照路線、容錯、光譜、公開紀錄挑好（`intervalPick`）：C7、R3、C4 不再換。
  if (robustCells.length >= 2 && !ivRes) {
    const rb = percivalRobustBreak(chosen, pool, robustOf, better);
    if (rb !== chosen) { robustFor = chosen; chosen = rb; }
  }
  let avoidedFor: PercivalScored | null = null;
  // R3 不能把 C7 換來的容錯換回去（Antigravity 審查）。
  const rKeep = robustCells.length >= 2 ? robustOf(chosen.team) : 0;
  const avoid = ivRes ? chosen : percivalAvoidDisputed(chosen, pool, disputed, better, (s) => robustCells.length < 2 || robustOf(s.team) >= rKeep - 1e-9);
  if (avoid !== chosen) { avoidedFor = chosen; chosen = avoid; }
  // C4（位元 8）：只看隱藏資訊差不多的隊裡，選公開紀錄支持的那隊（只有姆指說得通的選擇會讓派西看起來像紅方能力者；wiki-176〈開能力，還是維持忠臣視角〉）。
  let explainedFor: PercivalScored | null = null;
  if ((flowBits & PERCIVAL_FLOW_EXPLAIN) !== 0 && !onlyWin && !ivRes) {
    const sup = new Map<string, number>();
    const support = (team: readonly string[]): number => {
      const key = [...team].sort().join(',');
      let v = sup.get(key);
      if (v === undefined) { v = percivalPublicSupportScore(obs, team); sup.set(key, v); }
      return v;
    };
    const r0 = robustCells.length >= 2 ? robustOf(chosen.team) : 0;
    const ex = percivalExplainBreak(chosen, pool, support, disputed, better, (s) => robustCells.length < 2 || robustOf(s.team) >= r0 - 1e-9);
    if (ex !== chosen) { explainedFor = chosen; chosen = ex; }
  }
  // C6 說明用：沒有這道關卡時（同一條路線、同一個世界）會選的隊，被擋掉了才記。
  let gatedOut: PercivalPublicBlock | null = null;
  if (pubView && finite !== base && !byWorse) {
    // 區間判斷法：和挑隊同一個分數（照走的那條路，或最差那條路）比。
    const allPool = committed !== null
      ? openBase.filter((s) => !ivScore || !s.team.includes(committed === 0 ? B : A)).map((s) => ({ ...s, score: ivScore ? ivScore(s) : inWorld(s, committed!) }))
      : unsure ? noThumb(openBase) : openBase;
    const topAll = allPool.reduce((m, s) => (better(s, m) ? s : m));
    const blk = blockOf(topAll.team);
    if (blk && better(topAll, robustFor ?? avoidedFor ?? explainedFor ?? chosen)) gatedOut = blk;
  }
  const rbrTop = rbrScored.filter((s) => Number.isFinite(s.score))
    .map((s) => (committed !== null ? { ...s, score: inWorld(s, committed) } : s))
    .reduce<PercivalScored | null>((m, s) => (!m || better(s, m) ? s : m), null);
  // 只看一個世界時最乾淨的隊（說明用）：乾淨的實際值（不量化），同值照 better 的順序。
  const bestInWorld = (k: 0 | 1): PercivalScored | null => (alive[k]
    ? open.reduce<PercivalScored | null>((m, x) => (!m || x.clean[k] > m.clean[k] || (x.clean[k] === m.clean[k] && better({ ...x, score: x.clean[k] }, { ...m, score: m.clean[k] })) ? x : m), null)
    : null);
  // 說明用：付了 θ 還帶梅林時，有沒有不帶他、算進 θ 比較好、但先求開藍時就因為不夠乾淨被拿掉的隊。
  const sentK: 0 | 1 | null = chosen.team.includes(A) ? 0 : chosen.team.includes(B) ? 1 : null;
  const paidForClean = deciding && !unsure && sentK !== null && slotOn(chosen.team, sentK) < 1
    && finiteAll.some((s) => s.kind === 'smooth' && !base.includes(s) && scoreBucket(inWorld(s, sentK)) > scoreBucket(inWorld(chosen, sentK)));
  return {
    team: chosen.team,
    score: chosen.score,
    kind: chosen.kind,
    fromCommon: chosen.fromCommon,
    pFirstMerlin: weight[0],
    worlds,
    best,
    bestCommon,
    bestRaw,
    bestCommonRaw,
    // 照 whole 的實際值比（不量化；Codex 第 2 輪：說明裡「最乾淨」要是嚴格的最大值），同值再照 better 的順序。
    bestWhole: open.reduce((m, x) => (x.whole > m.whole || (x.whole === m.whole && better({ ...x, score: x.whole }, { ...m, score: m.whole })) ? x : m)),
    vouched: [...vouched],
    lakeHolder: lake && lake !== me ? lake : null,
    // 紅藍紅有沒有改到決定：和避開有爭議的座位之前的隊比（避開後的隊分數比較低，第 4 輪審查）；第 4 局 1:2 照那一格自己的順序比（`rbrTaken`）。
    rbrBlocked: rbrR2 && (rbrTaken ?? (!!rbrTop && better(rbrTop, avoidedFor ?? chosen))) ? rbrR2 : null,
    scoreOf: (team) => (legal(team) ? evaluate(team) : null),
    thetaOf: (team) => slotOn(team, 0) * slotOn(team, 1),
    copyOf,
    copied: null,
    copyKept: null,
    reads,
    bestIn: [bestInWorld(0), bestInWorld(1)],
    cells,
    disputed,
    avoidedFor,
    committed,
    commitReason,
    unsure,
    deciding,
    lastStand,
    paidForClean,
    repeats: thetaLate && !onlyWin && [A, B].some((t) => chosen.team.includes(t) && cleanRunWith(obs, chosen.team, t, 1)),
    explainedFor,
    gatedOut,
    respondOut,
    publicBlock: blockOf,
    slot: [slotA, slotB],
    steadiest,
    robustFor,
    robustCells,
    cellClean,
    stance,
    noneBy,
    bothFor,
    keyWorld,
    interval: ivOn ? { views: ivViews, result: ivRes, once: ivOnce, left: ivLeft } : null,
  };
}

/**
 * 這個決定走哪一條（`explain.ts` 也用它判斷要寫哪一種理由）：'worlds' = 兩個世界挑隊（`percivalFlowPick`）；
 * 'seat' = 第 3 局起沒走兩個世界挑隊的提議，只檢查拇指那一格（`percivalThumbSeatCheck`，位元 16）；null = 不動。
 * 兩個世界挑隊：適用，而且後驗被資訊流改到——第 3 局起（位元 8）不看有沒有被改到，第 1、2 局照舊要看。
 */
export function percivalFlowLeadRoute(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): 'worlds' | 'seat' | null {
  const st = Math.round(tuning.percivalStance ?? 0);
  // 站邊開著時第 1、2 局也不看後驗有沒有被改到：沒有東西改到就是分不出來，照分不出來派。
  const always = (obs.currentRound ?? 1) >= 3 ? (Math.round(tuning.percivalFlowLate ?? 0) & PERCIVAL_LATE_ALWAYS) !== 0
    : (st & (STANCE_NONE | STANCE_WORLD)) !== 0 && ((st & STANCE_EARLY) !== 0 || (obs.failCount ?? 0) >= 4);
  if (percivalFlowLeadApplies(tuning, obs) && (always || flowReadFired(obs, bayesOptionsOf(tuning)))) return 'worlds';
  return percivalThumbSeatApplies(tuning, obs) ? 'seat' : null;
}

/**
 * `HeuristicAgent.act0` 的掛點：照 `percivalFlowLeadRoute` 換成 `percivalFlowPick` 的隊、或檢查拇指那一格，其他時候原樣回傳。
 * `record: false`（解釋重播）不動診斷計數。
 */
export function percivalFlowLeadTeam(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  action: AgentAction,
  opts: { record?: boolean } = {},
): AgentAction {
  if (action.type !== 'team_select') return action;
  const record = opts.record !== false;
  const route = percivalFlowLeadRoute(tuning, obs);
  if (route === null) return action;
  if (route === 'seat') {
    const seat = percivalThumbSeatCheck(tuning, obs, action.teamIds);
    if (!seat || seat.swapIn === null) return action;
    if (record) percivalFlowLeadStats.seatSwaps += 1;
    return { ...action, teamIds: seat.team };
  }
  if (record) percivalFlowLeadStats.decisions += 1;
  const p = percivalFlowPick(tuning, obs);
  if (!p) return action;
  if (record) { if (p.kind === 'smooth') percivalFlowLeadStats.smooth += 1; else percivalFlowLeadStats.thumbSent += 1; }
  const same = p.team.length === action.teamIds.length && p.team.every((id) => action.teamIds.includes(id));
  if (same) return action;
  if (record) percivalFlowLeadStats.replaced += 1;
  return { ...action, teamIds: p.team };
}

/**
 * 後面的步驟（`selfCheck`）想把區間判斷法挑的隊（位元 64）再換一次時，哪些隊換了不算推翻它：選定的世界裡照同一套方法也說得通
 * （`loyalIntervalKeeps`，和忠臣同一份），兩條路合起來也不比它不穩；門檻（位元 128）比過、沒有選的那一隊不能換回去。
 * 這個決定沒有走兩個世界挑隊：都可以。沒有用上區間判斷法：門檻比過的只換成選定的世界裡不比較髒的，其他都可以。
 */
export function percivalIntervalLeaves(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, sent: readonly string[]): (team: readonly string[]) => boolean {
  const on = (Math.round(tuning.percivalFlowLead ?? 0) & PERCIVAL_FLOW_BRANCHES) !== 0 && percivalFlowLeadRoute(tuning, obs) === 'worlds';
  const p = on ? percivalFlowPick(tuning, obs) : null;
  const result = p?.interval?.result;
  const view = p && p.committed !== null ? p.interval?.views[p.committed] : null;
  if (!p) return () => true;
  const back = (t: readonly string[]): boolean => !!p.passedOver && sameTeam(t, p.passedOver);
  if (!result || !view) {
    const world = p.committed;
    if (!p.passedOver || world === null) return (t) => !back(t);
    const clean = (t: readonly string[]): number => p.scoreOf(t)?.clean[world] ?? 0;
    return (t) => !back(t) && clean(t) >= clean(sent) - 1e-9;
  }
  const mine = { team: p.team, view, result, late: false, even: false, barred: () => false, shy: () => false };
  const floor = intervalOverallClean(view, sent) - 1e-9;
  return (t) => !back(t) && loyalIntervalKeeps(mine, t) && intervalOverallClean(view, t) >= floor;
}

/** 拇指那一格的檢查（`percivalThumbSeatCheck`）的結果。 */
export interface PercivalThumbSeat {
  /** 原本的隊（公開資訊流程的隊）。 */
  base: string[];
  /** 檢查後的隊（沒換 = 原本的隊）。 */
  team: string[];
  /** 原本的隊上的那根拇指。 */
  thumb: string;
  /** 換上來的人（沒換 = null）。 */
  swapIn: string | null;
  /**
   * morgana = 比較相信他是莫甘娜；merlin = 比較相信他是梅林；even = 兩個世界一樣重、分不出來（merlin、even 留著他都要付 θ 代價）；
   * win = 這隊只看開不開藍（強制局、紅方兩勝；好人兩勝的強制局不算）。換不換看 `swapIn`。
   */
  why: 'morgana' | 'merlin' | 'even' | 'win';
  /** 他在這隊上有公開理由（隊裡留著一整支他上過、沒出失敗牌的任務隊），或公開確定層認定他鐵藍：帶他不打折。 */
  explained: boolean;
  /** 換掉比較像梅林（或分不出來）的拇指時：他是梅林的世界裡，換完的隊一樣穩；false = 比較沒把握，靠 θ 才換（說明照實寫）。沒換、其他理由 = false。 */
  asClean: boolean;
  /** 好人已經兩勝（第 3 局 2:0、第 4 局 2:1）。 */
  blueMatch: boolean;
}

/** `percivalThumbSeatCheck` 適用的決定：位元 16、第 3 局起、派西當隊長（和兩個世界挑隊同一個範圍）。 */
export function percivalThumbSeatApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (!percivalThetaLate(tuning, obs)) return false;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return false;
  if (obs.gamePhase !== 'team_select' || obs.currentLeader !== obs.myPlayerId || (obs.allPlayerIds ?? []).length !== 10) return false;
  return thumbsOf(obs) !== null;
}

/**
 * 拇指那一格的檢查（`percivalFlowLate` 位元 16；#590）：第 3 局起沒走兩個世界挑隊的提議（好人兩勝的第 3 局 2:0、第 4 局 2:1，或那一局的位元沒開），
 * 原本流程的隊（公開資訊的隊）當地基，只看隊上的拇指 X 要不要換成一個不是拇指的人——取代「帶比較像梅林的那根就加分」。
 * 百科〈聽牌與決勝局〉（wiki-207）二【經驗】「選公開資訊（任務結果、湖中、鐵邏輯）推得出來的組合。組合有理由，也是在保護梅林」
 * 「公開資訊會派錯時，先利用藍方的容錯，用最小幅度修正」、〈投票〉「比較顯眼的動作（內黑、外白、咬人），交給派西維爾和忠臣」（咬莫甘娜是派西的事）；
 * `docs/ai/PERCIVAL_CALIBRATION.md`「一般能不派梅林就盡量不派」。
 *   - 原本的隊沒帶拇指、兩根都帶、沒有自己、或本來就不能派（確定紅、鐵邏輯）：不管（絕不自己加梅林；其他交給鐵邏輯那一步）。
 *   - 先選世界（C1，不把兩個世界加在一起）：比較相信 X 是莫甘娜 → 那個世界裡把 X 換成非拇指的人只會更乾淨，換。
 *   - 比較相信 X 是梅林、或兩個世界一樣重 → 在 X 是梅林的世界裡比：原本的隊 × θ 對上換人後的隊。θ = `PERCIVAL_FLOW_MERLIN_SLOT`；
 *     X 在這隊上有公開理由（隊裡留著一整支他上過、沒出失敗牌的任務隊——照派成功的隊）或公開確定層認定他鐵藍時 θ = 1（留著）。
 *   - 強制局、紅方兩勝（這隊只看開不開藍）：照整個後驗會成功的機率比，不打折。好人兩勝的強制局不算（三藍就進刺殺，照上面兩條）。
 *   - 換上來的人要能派（不帶確定紅、過鐵邏輯）、過 C6（只看公開資訊的忠臣派得出來；原本的隊自己也過不了、又沒有過得了的人選時不擋，換了不會更說不通）；
 *     一樣好照原本的隊；差不多好的人選裡照 C4 挑公開紀錄支持的。
 * 不適用、算不出來 = null。
 */
export function percivalThumbSeatCheck(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, base: readonly string[]): PercivalThumbSeat | null {
  if (!percivalThumbSeatApplies(tuning, obs)) return null;
  const thumbs = thumbsOf(obs)!;
  const on = thumbs.filter((t) => base.includes(t));
  if (on.length !== 1) return null;
  const X = on[0];
  if (!base.includes(obs.myPlayerId)) return null;
  // 只看開不開藍的格子（強制局、紅方兩勝；好人兩勝的強制局不算）照 `percivalFlowPick` 的算法：把每一局的位元當成開著。
  const p = percivalFlowPick({ ...tuning, percivalFlowLate: Math.round(tuning.percivalFlowLate ?? 0) | 7 }, obs);
  if (!p) return null;
  const w = p.worlds;
  const kX: 0 | 1 = X === w.thumbs[0] ? 0 : 1;
  const kO: 0 | 1 = kX === 0 ? 1 : 0;
  const blueMatch = blueOnMatchPoint(obs);
  const winOnly = w.onlyWin;
  let explained = false;
  let theta = 1;
  if (!winOnly) {
    explained = cleanRunWith(obs, base, X) || p.slot[kX] >= 1;
    theta = explained ? 1 : p.slot[kX];
  }
  // 站邊說分不出來 = 兩個世界一樣重那樣處理。
  const undecided = p.stance?.stance === 'none';
  const morgana = !w.alive[kX] || (w.alive[kO] && !undecided && w.weight[kX] < w.weight[kO] - PERCIVAL_FLOW_EVEN);
  const even = w.alive[kX] && w.alive[kO] && (undecided || Math.abs(w.weight[kX] - w.weight[kO]) <= PERCIVAL_FLOW_EVEN);
  const why: PercivalThumbSeat['why'] = winOnly ? 'win' : morgana ? 'morgana' : even ? 'even' : 'merlin';
  // 選定的世界：比較相信 X 是莫甘娜 → 另一根是梅林的世界；否則 X 是梅林的世界（留著 X 乘 θ）。
  const k: 0 | 1 = morgana ? kO : kX;
  const value = (s: PercivalScored): number => (winOnly ? s.whole : s.clean[k] * (!morgana && s.team.includes(X) ? theta : 1));
  const s0 = p.scoreOf(base);
  if (!s0) return null;
  const v0 = value(s0);
  const keep: PercivalThumbSeat = { base: [...base], team: [...base], thumb: X, swapIn: null, why, explained, asClean: false, blueMatch };
  const better = percivalFlowBetter(obs);
  type Cand = Pick<PercivalScored, 'team' | 'kind' | 'score' | 'fromCommon'>;
  const cleaner: Cand[] = [];
  for (const y of obs.allPlayerIds) {
    if (base.includes(y) || thumbs.includes(y)) continue;
    const team = base.map((id) => (id === X ? y : id));
    const s = p.scoreOf(team);
    if (!s) continue;
    const v = value(s);
    if (scoreBucket(v) > scoreBucket(v0)) cleaner.push({ team, kind: 'smooth', score: v, fromCommon: false });
  }
  const open = cleaner.filter((c) => p.publicBlock(c.team) === null);
  const cands = open.length === 0 && p.publicBlock(base) !== null ? cleaner : open;
  if (cands.length === 0) return keep;
  let best = cands.reduce((m, c) => (better(c, m) ? c : m));
  // C4：差不多好的人選裡，挑公開紀錄支持的（選定的世界裡的莫甘娜派過、白過的隊不算支持）。只看開不開藍時不看。
  if (!winOnly && (Math.round(tuning.percivalFlowLead ?? 0) & PERCIVAL_FLOW_EXPLAIN) !== 0) {
    const mor = w.thumbs[k === 0 ? 1 : 0];
    best = percivalExplainBreak(best, cands, (t) => percivalPublicSupportScore(obs, t, [mor]), [], better);
  }
  const swapIn = best.team.find((id) => !base.includes(id)) ?? null;
  if (swapIn === null) return keep;
  const asClean = !winOnly && !morgana && scoreBucket(p.scoreOf(best.team)!.clean[k]) >= scoreBucket(s0.clean[k]);
  return { ...keep, team: best.team, swapIn, asClean };
}

/** 給人看的理由（純邏輯，不寫機率；`explain.ts` 用）：拇指那一格為什麼換。沒換 = null。 */
export function percivalThumbSeatPlain(obs: PlayerObservation, c: PercivalThumbSeat): { rule: string; plain: string } | null {
  if (c.swapIn === null) return null;
  const x = seatText(obs, c.thumb);
  const y = seatText(obs, c.swapIn);
  const from = seatsText(obs, c.base);
  const where = c.blueMatch
    ? '好人已經兩勝，這一局藏梅林優先、組合照公開資訊（〈聽牌與決勝局〉）'
    : '組合照公開資訊';
  const why = c.why === 'win'
    ? `這隊只看開不開藍：把${x}換成${y}，照拇指分出來的讀法這隊比較穩`
    : c.why === 'morgana'
      ? `兩根拇指裡${x}比較像莫甘娜，帶著他這隊就多一個紅方；只換這一格，換成${y}，其他人不動（公開資訊會派錯時用最小幅度修正）`
      : `${c.why === 'even' ? `兩根拇指還分不出來，${x}可能是梅林、也可能是莫甘娜；就算他是梅林，` : `兩根拇指裡${x}比較像梅林，但`}能不派梅林就不派（少一個忠臣的位置，也容易讓刺客看出資訊從哪裡來），這隊又不是照派他上過、沒有失敗牌的隊，帶他沒有現成的理由；換成${y}${c.asClean ? '這隊一樣穩' : '比較沒把握，但比讓刺客看出梅林划算'}，所以只換這一格`;
  return {
    rule: `派西檢查拇指那一格（percivalFlowLate 位元 16）：${where}；原本的隊 ${from}；${why}`,
    plain: `派西維爾先照公開資訊組隊（${from}）。${c.blueMatch ? '好人已經兩勝，這一局藏梅林優先。' : ''}${why}。`,
  };
}

/** 座位的白話（「4家」，10 號位「0家」）。 */
function seatText(obs: PlayerObservation, id: string): string {
  const n = obs.allPlayerIds.indexOf(id) + 1;
  return `${n === 10 ? 0 : n}家`;
}
function seatsText(obs: PlayerObservation, list: readonly string[]): string {
  if (list.length === 0) return '沒有人';
  // 照座位序（0 家排最後），不照傳進來的順序（隊伍的第一個是隊長自己）。
  const ds = list.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((x, y) => x - y).map((n) => (n === 10 ? 0 : n));
  return `${ds.join('、')}家`;
}

/** R1、R2：一個世界裡同一個動作的兩種讀法，各自寫最乾淨的隊（不平均成一個讀法）；沒有分格 = 空字串。 */
function subHypText(obs: PlayerObservation, p: PercivalFlowPick, k: 0 | 1, cleanest: string): string {
  // 選了世界時和挑隊一樣看世界內的份量。
  const wk = p.committed === k ? p.worlds.weight[k] : 1;
  const cs = p.cells.filter((c) => c.world === k && (c.kind === 'main' || c.kind === 'alt') && c.best && wk > 0 && c.share / wk >= PERCIVAL_FLOW_CELL_MIN);
  if (cs.length < 2) return '';
  const r = cs[0].read!;
  const g = r.group ?? [];
  const og = r.orGroup ?? [];
  const k2 = r.atLeast ?? 1;
  const one = (c: PercivalCell): string => {
    if (c.kind === 'main') return `${seatsText(obs, g)}${k2 >= 2 ? '多壞' : '有壞人'}時，${cleanest}是${seatsText(obs, c.best!.team)}`;
    // C5（第六輪）：Edward 兩次寫的順序（2 ＞ 9 ＞ 4、2 ＞ 4 ＞ 9）只有第一個一樣，所以只寫最好的那個。
    const rank = c.ranking.length >= 2 ? `（${seatsText(obs, g)}裡${seatText(obs, c.ranking[0])}最好）` : '';
    return `${seatsText(obs, og)}${og.length > 1 ? '裡有壞人' : '是壞人'}（${seatsText(obs, g)}${k2 >= 2 ? '最多一壞' : '都是好人'}）時，${cleanest}是${seatsText(obs, c.best!.team)}${rank}`;
  };
  return `${cs[0].exclusive ? '紅方人數只容得下其中一種讀法——' : ''}${cs.map(one).join('；')}`;
}

/** 一隊的座位數字（「135」，0 家寫 0、排最後），記法和 spot 一樣。 */
function teamDigits(obs: PlayerObservation, team: readonly string[]): string {
  return team.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((x, y) => x - y).map((n) => (n === 10 ? 0 : n)).join('');
}

const REPEAT_TXT = '（照派他上過、沒有失敗牌的隊，帶他有公開理由，不算代價）';
/** 帶了梅林的理由：照派成功的隊、為了開藍，或算進代價還是最好。 */
function sentText(p: PercivalFlowPick, repeats: boolean): string {
  return repeats ? REPEAT_TXT : p.paidForClean ? '（派梅林有代價，但不帶他的隊沒有這隊穩；這局開紅就輸，先求開藍）' : '（算進派梅林的代價，這隊還是最好）';
}
/** 決勝局的說明（2:2）：先求開藍，只寫這一次真的走的那一種（有沒有證明全好的隊）。 */
function decidingText(p: PercivalFlowPick): string {
  return `比分 2:2，開紅就輸，所以先求開藍（〈聽牌與決勝局〉）：${p.bestWhole.whole >= 1 - 1e-9 ? '有證明全好的隊，只看那些隊' : '沒有證明全好的隊，先留下差不多乾淨的，再比要不要藏梅林、公開資訊說不說得通'}`;
}

/** 不帶梅林 `t`、而帶他的隊在他是梅林的世界 `k` 裡比較乾淨時，照實補一句；沒有 = 空字串。 */
function lessCertainText(obs: PlayerObservation, p: PercivalFlowPick, k: 0 | 1, t: string, team: readonly string[]): string {
  const b = p.bestIn[k];
  const mine = p.scoreOf(team);
  return b && mine && !team.includes(t) && b.team.includes(t) && scoreBucket(b.clean[k]) > scoreBucket(mine.clean[k])
    ? `；這隊比帶${seatText(obs, t)}的${seatsText(obs, b.team)}沒把握，但比讓刺客看出梅林划算` : '';
}

/** C6 的說明：只看隱藏資訊最好的隊為什麼不派（忠臣只看公開資訊派不出來）。 */
function gateText(obs: PlayerObservation, g: PercivalPublicBlock | null, where: string): string {
  if (!g) return '';
  // 走一條路時（區間判斷法）比的還算進派梅林的代價，不一定是那條路最乾淨的隊：只說「會挑」。
  const head = `只看隱藏資訊，${where}${where === '這條路' ? '會挑' : '最好的是'}${seatsText(obs, g.team)}`;
  if (g.bites.length > 0) {
    const b = g.bites[0];
    // 留下的人自己湖過、已經確定是紅：咬他沒有問題，說不通的是「帶的人都是好人」（#669 第 1 輪審查）。
    const mine = buildCertainty({ ...obs, myRole: 'loyal', knownWizards: [], knownEvils: [] });
    if (b.left.every((id) => mine.isCertRed(id))) {
      const doubt = b.took.filter((id) => !mine.isCertGood(id));
      return `${head}；但這隊帶了出過失敗的${teamDigits(obs, b.mission)}裡的${seatsText(obs, doubt)}——就算知道${seatsText(obs, b.left)}是紅，坐在它這個位置的忠臣只看公開資訊也不能確定${seatsText(obs, doubt)}沒問題，別的忠臣不會信這隊，所以不派`;
    }
    return `${head}；但這隊帶了出過失敗的${teamDigits(obs, b.mission)}裡的${seatsText(obs, b.took)}，等於鐵咬${seatsText(obs, b.left)}——坐在它這個位置的忠臣只看公開資訊咬不到${seatsText(obs, b.left)}，別的忠臣不會信這隊，所以不派`;
  }
  return `${head}；但只看公開資訊的忠臣派不出這隊，別的忠臣不會信，所以不派`;
}

/**
 * 公開紀錄裡隊上的人支持過彼此的動作（派過、外白過、一起過了沒有失敗的任務）；派西、梅林的說明共用。
 * 同一局任務只寫一次：好幾個人一起過的合成一句（「3、4家一起過了第2局的1348」，#610）。
 */
export function publicSupportTexts(obs: PlayerObservation, list: readonly PercivalPublicSupport[]): string[] {
  const passedBy = new Map<string, string[]>();
  const acts: string[] = [];
  for (const s of list) {
    if (!s.passed) { acts.push(`${seatText(obs, s.seat)}${s.led ? '派過' : '外白過'}${s.round}-${s.attempt}的${teamDigits(obs, s.team)}`); continue; }
    const mission = `一起過了第${s.round}局的${teamDigits(obs, s.team)}`;
    // 一起過的人裡也有它自己（`s.seat` 只列別人）：從 `s.with` 補上，才不會寫成「3家一起過了…」。
    if (!passedBy.has(mission)) acts.push(mission);
    passedBy.set(mission, [...new Set([...(passedBy.get(mission) ?? []), s.seat, ...s.with])]);
  }
  return [...new Set(acts)].map((a) => (passedBy.has(a) ? `${seatsText(obs, passedBy.get(a)!)}${a}` : a));
}

/** C4 的說明：只看隱藏資訊差不多，改派公開紀錄支持的那隊。 */
function explainText(obs: PlayerObservation, from: PercivalScored | null, to: readonly string[]): string {
  if (!from) return '';
  const inn = to.filter((id) => !from.team.includes(id));
  const out = from.team.filter((id) => !to.includes(id));
  if (inn.length === 0) return '';
  const uniq = publicSupportTexts(obs, percivalPublicSupport(obs, to).filter((x) => inn.includes(x.seat) || x.with.some((id) => inn.includes(id))));
  if (uniq.length === 0) return `${seatsText(obs, out)}和${seatsText(obs, inn)}只看隱藏資訊差不多；公開紀錄比較支持${seatsText(obs, to)}，所以改派${seatsText(obs, to)}`;
  return `${seatsText(obs, out)}和${seatsText(obs, inn)}只看隱藏資訊差不多；${uniq.join('，')}，派${inn.length > 1 ? '他們' : '他'}在公開資訊上說得通（只有拇指說得通的選擇，會讓派西看起來像紅方的能力者），所以改派${seatsText(obs, to)}`;
}

/** 一格的條件（白話）：「2、4、9家多壞」「0家是壞人」。 */
function cellCond(obs: PlayerObservation, c: PercivalCell): string {
  const r = c.read;
  if (!r || c.kind === 'all') return '';
  const g = r.group ?? [];
  const og = r.orGroup ?? [];
  if (c.kind === 'main') return `${seatsText(obs, g)}${(r.atLeast ?? 1) >= 2 ? '多壞' : '有壞人'}`;
  if (c.kind === 'alt') return `${seatsText(obs, og)}${og.length > 1 ? '裡有壞人' : '是壞人'}`;
  return '兩種讀法都不成立';
}

/**
 * C7 的說明（Edward「盡可能平滑、容錯率高（假設錯誤或過程錯誤但結果可能還是對的）」）：
 * from（換之前的隊；沒有換 = null，改拿選定的世界裡各子假設最乾淨的隊來比）只在某幾種讀法下乾淨、另一種一定失敗；to 每一種讀法下都還可能乾淨。不寫數字。
 */
function robustText(obs: PlayerObservation, p: PercivalFlowPick, from: readonly string[] | null, to: readonly string[]): string {
  const R = p.robustCells;
  if (R.length < 2) return '';
  const ct = p.cellClean(to);
  const conds = (js: number[]): string => js.map((j) => cellCond(obs, p.cells[j])).filter((x) => x.length > 0).join('、或');
  // C7 真的換了隊、但不是「一邊一定失敗、一邊每種讀法都還可能乾淨」那麼分明時，照實寫：換之前的隊最怕哪種讀法，換之後的隊最壞時也比較乾淨。
  const fallback = (): string => {
    if (!from) return '';
    const cx = p.cellClean(from);
    const worst = R.reduce((m, j) => (cx[j] < cx[m] ? j : m), R[0]);
    const cond = conds([worst]);
    // 換之後的隊最壞的那一格是「兩種讀法都不成立」時，那不是一種讀法：說「最壞的情況下」（#610）。
    const worstTo = R.reduce((m, j) => (ct[j] < ct[m] ? j : m), R[0]);
    const atWorst = p.cells[worstTo].kind === 'rest' ? '最壞的情況下' : '最壞的那種讀法下';
    return `不過${seatsText(obs, from)}${cond ? `在${cond}時容易失敗` : '要靠一種讀法剛好對'}；${seatsText(obs, to)}${atWorst}也比較乾淨（一個假設錯了還可能對），整體也差不多安全，所以改派${seatsText(obs, to)}`;
  };
  if (!R.every((j) => ct[j] >= PERCIVAL_FLOW_ROBUST_SOME)) return fallback();
  const rivals = from ? [from] : R.map((j) => p.cells[j].best?.team ?? null).filter((t): t is string[] => !!t && !sameTeam(t, to));
  for (const X of rivals) {
    const cx = p.cellClean(X);
    const good = R.filter((j) => cx[j] >= PERCIVAL_FLOW_ROBUST_SOME);
    const dead = R.filter((j) => cx[j] < PERCIVAL_FLOW_ROBUST_NONE);
    if (good.length === 0 || dead.length === 0) continue;
    // 只有「兩種讀法」都有份量時才這樣叫；有「兩種讀法都不成立」那一格時改說「這幾種情況下都」。
    const two = R.length === 2 && R.every((j) => p.cells[j].kind === 'main' || p.cells[j].kind === 'alt');
    const all = two ? '兩種讀法下都' : '這幾種情況下都';
    const head = `${seatsText(obs, X)}只在${conds(good)}時乾淨，${conds(dead)}時一定失敗；${seatsText(obs, to)}${all}還可能乾淨（一個假設錯了還可能對）`;
    return from ? `不過${head}，整體也差不多安全，所以改派${seatsText(obs, to)}` : `${head}`;
  }
  return fallback();
}

/** 照讀法會派的是拇指自己的名單：先說拿掉了那一隊，後面的「最好的隊」「帶他的隊沒有這隊好」都是跟剩下的比。沒有拿掉 = 空字串。 */
function copiedText(obs: PlayerObservation, p: PercivalFlowPick): string {
  return p.copied ? `${seatsText(obs, p.copied.team)}是拇指${seatText(obs, p.copied.thumb)}自己派過、還沒成功的隊，照抄等於替他背書，所以先拿掉那一隊` : '';
}

/** 分不出來的理由：拇指有沒有動作、照兩個世界挑了哪一隊、為什麼不照抄拇指的名單。 */
function nonePlain(obs: PlayerObservation, p: PercivalFlowPick, tail: string): { rule: string; plain: string } {
  const [A, B] = p.worlds.thumbs;
  const n = p.noneBy!;
  const led = [A, B].filter((t) => (obs.voteHistory ?? []).some((v) => v.leader === t));
  const why = led.length === 0 ? '兩根拇指都還沒當過隊長' : `${seatsText(obs, led)}派的隊${(obs.questHistory ?? []).length > 0 ? '和任務結果' : ''}在兩個世界都說得通`;
  const head = `派西維爾還分不出${seatText(obs, A)}和${seatText(obs, B)}誰是梅林：${why}。`;
  const c = p.copied;
  const k = p.copyKept;
  /** 拇指自己派過的隊，或那一隊把他換成自己。 */
  const whose = (team: readonly string[], thumb: string): string => `拇指${seatText(obs, thumb)}自己派過的${(obs.voteHistory ?? []).some((v) => v.leader === thumb && v.team.length === team.length && team.every((id) => v.team.includes(id))) ? '隊' : '隊把他換成自己'}`;
  const copied = c ? `；不派${seatsText(obs, c.team)}，那是${whose(c.team, c.thumb)}，照抄等於相信他`
    : k ? `；這隊是${whose(p.team, k.thumb)}，本來不照抄，不過強制局派了就出，換成${seatsText(obs, k.instead)}比較不穩，所以照派，不代表相信他` : '';
  const sent = [A, B].find((t) => p.team.includes(t));
  const clean = p.scoreOf(p.team)?.clean;
  // 「都站得住」= 兩個世界裡過得了的都比過不了的多。
  const firm = !!clean && Math.min(...clean) >= 0.5;
  const pick = sent === undefined
    ? firm
      ? `兩根都不帶，不管誰是梅林，${seatsText(obs, p.team)}都站得住`
      : `兩根都不帶；${seatsText(obs, p.team)}也不算穩，只是在不帶拇指的隊裡，兩個世界都看，它算比較不差的`
    : n.over && n.over.length > 0
      ? `不帶拇指最好的隊${seatsText(obs, n.over)}明顯沒有${seatsText(obs, p.team)}穩，所以才帶${seatText(obs, sent)}，不代表認定他是梅林`
      : `沒有一隊可以兩根都不帶，所以派${seatsText(obs, p.team)}，不代表認定${seatText(obs, sent)}是梅林`;
  const t = tail ? `；${tail}` : '';
  return { rule: `派西分不出來就兩根都不帶（percivalStance）：${why}；${pick}${copied}${t}`, plain: `${head}${pick}${copied}${t}。` };
}

/** 兩根拇指都帶的理由（紅方兩勝、要兩張失敗）。 */
function bothPlain(obs: PlayerObservation, p: PercivalFlowPick): { rule: string; plain: string } {
  const [A, B] = p.worlds.thumbs;
  const rest = p.team.filter((id) => id !== A && id !== B && id !== obs.myPlayerId);
  const txt = `這一局開紅就輸，不過要兩張失敗才失敗；兩根拇指裡只有莫甘娜是紅，${seatsText(obs, rest)}又都站得住，所以${seatsText(obs, p.team)}兩根都帶也過得了；別的隊（${seatsText(obs, p.bothFor!)}）都比較不穩`;
  return { rule: `派西兩根拇指都帶（percivalStance 位元 8）：${txt}`, plain: `${txt}。` };
}

/** 站了邊的強制局：照那個世界挑，只看乾不乾淨。 */
function forcedCommitPlain(obs: PlayerObservation, p: PercivalFlowPick, commitTxt: string): { rule: string; plain: string } {
  const K = p.worlds.thumbs[p.committed!];
  const txt = `${commitTxt}。這是強制局，派了就出，只看乾不乾淨：派${seatsText(obs, p.team)}${p.team.includes(K) ? `，${seatText(obs, K)}也上` : ''}`;
  return { rule: `派西照站的那個世界派強制局（percivalStance）：${txt}`, plain: `派西維爾把兩根拇指分成兩個世界來讀。${txt}。` };
}

/**
 * C1（第六輪）先選一個世界時的理由：選哪個世界、為什麼（R4：誰的派法和公開資訊對得上、誰還沒動作），那個世界裡的子假設，最後挑的隊。不寫機率。
 */
function percivalCommitPlain(obs: PlayerObservation, p: PercivalFlowPick): { rule: string; plain: string } {
  const k = p.committed!;
  const w = p.worlds;
  const [A, B] = w.thumbs;
  const K = w.thumbs[k];
  const O = w.thumbs[1 - k];
  const ledBy = (t: string): boolean => (obs.voteHistory ?? []).some((v) => v.leader === t);
  const reason = p.commitReason ?? (Math.abs(w.weight[0] - w.weight[1]) <= PERCIVAL_FLOW_EVEN ? 'even' : 'weight');
  const why = reason === 'forced'
    ? `這裡假設${seatText(obs, K)}是梅林`
    : reason === 'empty'
    ? `${seatText(obs, O)}是梅林的世界比較可信，但那個世界裡${p.copied ? '，除了拇指自己派過的隊，' : ''}沒有一隊${p.deciding ? '夠乾淨、又' : ''}是只看公開資訊的忠臣派得出來的`
    : reason === 'tie'
    // 「穩」：比的不只是乾淨，還算進派梅林的代價、被派過的人和湖（#610）。
    ? `兩個世界一樣可信，兩邊最好的隊也一樣穩，先照其中一個`
    : reason === 'even'
    ? `兩個世界一樣可信，${seatText(obs, K)}是梅林的世界裡最好的隊比較穩`
    : ledBy(K) && !ledBy(O)
      ? `${seatText(obs, K)}當過隊長、派法和公開資訊對得上，${seatText(obs, O)}還沒當過隊長`
      : !ledBy(K) && ledBy(O)
        ? `${seatText(obs, O)}當過隊長、派法和公開資訊對不太上，${seatText(obs, K)}還沒當過隊長`
        : ledBy(K) && ledBy(O)
          ? `拿兩根拇指的派法和公開資訊比，${seatText(obs, K)}的比較對得上`
          : `兩根拇指都還沒當過隊長，照目前的公開資訊（投票和任務），${seatText(obs, K)}是梅林比較說得通`;
  const copied = copiedText(obs, p);
  const commitTxt = `只會有兩個世界，先選一個、再挑那個世界裡最好的隊（不把兩個世界混成一隊）：${why}，所以照${seatText(obs, K)}是梅林的世界挑${copied ? `；${copied}` : ''}`;
  if (w.onlyWin) return forcedCommitPlain(obs, p, commitTxt);
  const needTwo = (AVALON_CONFIG[obs.playerCount]?.questFailsRequired[(obs.currentRound ?? 1) - 1] ?? 1) >= 2;
  const cleanest = needTwo ? '最穩的' : '最乾淨的';
  const sub = subHypText(obs, p, k, cleanest);
  const subTxt = sub ? `${seatText(obs, K)}是梅林的世界裡，${sub}` : '';
  // 只寫選定的世界裡的一致性讀法（另一個世界的讀法只用來選世界，不寫進挑隊的理由：Edward「只會有兩種世界」，選了就在那個世界裡想）。
  const readsTxt = p.reads.filter((x) => (x.offIfRed ?? []).includes(K)).map((x) => x.plain ?? '').filter((x) => x.length > 0).join('；');
  // 每一步換隊前後的隊：C1 的隊 → C7（容錯）→ R3（避開有爭議的座位）→ C4（公開資訊說得通）。
  const last = { team: p.team, kind: p.kind, fromCommon: p.fromCommon };
  const s3 = p.explainedFor ?? last;
  const s2 = p.avoidedFor ?? s3;
  const s1 = p.robustFor ?? s2;
  // 帶他的隊是因為回應上家的規則不在候選裡時，只能說剩下的隊。
  const noK = p.respondOut?.team.includes(K) ? '剩下的隊裡，帶他的沒有這隊好' : '帶他的隊沒有這隊好';
  const sendsK = s1.team.includes(K);
  const rep = p.repeats && p.team.includes(K);
  const pick = sendsK
      ? `這個世界裡最好的隊是${seatsText(obs, s1.team)}，${seatText(obs, K)}也上${sentText(p, rep)}`
      : `這個世界裡最好的隊是${seatsText(obs, s1.team)}，不派${seatText(obs, K)}本人（派梅林等於多丟一個忠臣在外面，也幫刺客認人；算進這個代價，${noK}${lessCertainText(obs, p, k, K, s1.team)}）`;
  const robTxt = robustText(obs, p, p.robustFor ? s1.team : null, s2.team);
  const avoidTxt = p.avoidedFor
    ? `不過${seatsText(obs, s2.team.filter((id) => p.disputed.includes(id) && !s3.team.includes(id)))}在這個世界的不同讀法裡一下偏好、一下偏壞；${seatsText(obs, s3.team)}差不多安全、又避開他，所以改派${seatsText(obs, s3.team)}`
    : '';
  const exTxt = p.explainedFor ? explainText(obs, p.explainedFor, p.team) : '';
  const gTxt = [gateText(obs, p.gatedOut, p.interval?.result ? '這條路' : '這個世界'), respondOutText(obs, p.respondOut)].filter((x) => x.length > 0).join('；');
  const tail = [robTxt, avoidTxt, exTxt].filter((x) => x.length > 0).join('；');
  const head = `派西維爾把兩根拇指分成兩個世界來讀（${seatText(obs, A)}是梅林，或${seatText(obs, B)}是梅林）。`;
  // 區間判斷法（位元 32）：選定的世界裡照錨點、區間、光譜、不變量讀，照比較可能的那條路挑隊（覆盤的寫法，不寫機率）。
  const iv = p.interval;
  const ivView = iv ? iv.views[k] : null;
  if (iv && iv.result && ivView && ivView.primary) {
    const ivTxt = intervalPlain(obs, ivView, iv.result, p.team, { once: iv.once, cleanest: iv.left.map((x) => x === null) });
    const thumbTxt = p.team.includes(K)
      ? `${seatText(obs, K)}也上${sentText(p, rep)}`
      : `不派${seatText(obs, K)}本人（派梅林等於多丟一個忠臣在外面，也幫刺客認人；算進這個代價，${noK}）`;
    const plainIv = `${head}${commitTxt}。${readsTxt ? `${readsTxt}。` : ''}${seatText(obs, K)}是梅林的世界裡，${ivTxt}。${gTxt ? `${gTxt}。` : ''}${thumbTxt}。`;
    const ruleIv = `派西照兩個世界挑隊（區間判斷法）：${[`兩個世界：${seatText(obs, A)}梅林${seatText(obs, B)}莫甘娜，或反過來`, commitTxt, readsTxt, ivTxt, gTxt, thumbTxt].filter((x) => x.length > 0).join('；')}`;
    return { rule: ruleIv, plain: plainIv };
  }
  const plain = `${head}${p.deciding ? `${decidingText(p)}。` : ''}${commitTxt}。${readsTxt ? `${readsTxt}。` : ''}${subTxt ? `${subTxt}。` : ''}${gTxt ? `${gTxt}。` : ''}${pick}${tail ? `；${tail}` : ''}。`;
  const rule = `派西照兩個世界挑隊：${[`兩個世界：${seatText(obs, A)}梅林${seatText(obs, B)}莫甘娜，或反過來`, p.deciding ? decidingText(p) : '', commitTxt, readsTxt, subTxt, gTxt, pick, tail].filter((x) => x.length > 0).join('；')}`;
  return { rule, plain };
}

/**
 * 給人看的理由（純邏輯，不寫機率；`explain.ts` 用）：兩個世界、共同資訊、偏信哪個世界、這隊是極化還是平滑。
 * 先選了一個世界（C1，第六輪）時照 `percivalCommitPlain`。
 */
export function percivalFlowPlain(obs: PlayerObservation, pIn: PercivalFlowPick): { rule: string; plain: string } {
  if (pIn.bothFor) return bothPlain(obs, pIn);
  if (pIn.noneBy) return nonePlain(obs, pIn, explainText(obs, pIn.explainedFor, pIn.team));
  if (pIn.committed !== null && pIn.committed !== undefined) return percivalCommitPlain(obs, pIn);
  // R3 避開有爭議的座位、C4 改派公開資訊說得通的隊時：挑隊的理由照換之前的隊寫（分數的比較是那一隊的），最後再說為什麼換成這隊（第 4 輪審查：
  // 不能拿分數比較低的這隊去和別的隊比、把差距說成 vouch／湖補上的）。
  const pre = pIn.avoidedFor ?? pIn.explainedFor ?? null;
  const p: PercivalFlowPick = pre
    ? { ...pIn, team: pre.team, kind: pre.kind, score: pre.score, fromCommon: pre.fromCommon }
    : pIn;
  const [A, B] = p.worlds.thumbs;
  const w = p.worlds;
  const leanT = w.thumbs[w.lean];
  const otherT = w.thumbs[1 - w.lean];
  const single = !(w.alive[0] && w.alive[1]);
  const knownT = w.alive[0] ? A : B;
  const loyalLean = w.loyalWeight && Math.abs(w.loyalWeight[0] - w.loyalWeight[1]) > PERCIVAL_FLOW_EVEN ? (w.loyalWeight[0] > w.loyalWeight[1] ? A : B) : null;
  const worldsTxt = single
    ? `兩根拇指已經分出來：${seatText(obs, knownT)}是梅林（另一個世界被排除了），只剩一個世界`
    : `兩個世界：${seatText(obs, A)}梅林${seatText(obs, B)}莫甘娜，或反過來`;
  // 沒有人的那一邊不寫（「都認為偏壞的是沒有人」不是資訊）。
  const sides = [w.commonGood.length > 0 ? `偏好的是${seatsText(obs, w.commonGood)}` : '', w.commonBad.length > 0 ? `偏壞的是${seatsText(obs, w.commonBad)}` : ''].filter((x) => x.length > 0);
  const common = sides.length === 0
    ? single ? '' : '兩個世界沒有都偏好、也沒有都偏壞的人'
    : single ? `這個世界裡${sides.join('，')}` : `兩個世界都認為${sides.join('，都認為')}`;
  const joined = single ? '' : pIn.unsure ? `合起來兩個世界差不多一樣可信${p.fromCommon ? '，分不出誰是梅林' : ''}` : w.even ? '合起來兩個世界一樣可信，不偏信哪一邊' : `合起來偏信${seatText(obs, leanT)}是梅林的世界`;
  // 強制局的分數不偏信（整個後驗的乾淨機率），不寫偏信哪個世界（Codex 第 2 輪；後面「強制局只看開不開藍」已經說了）。
  // 「合起來」＝Edward 定義的忠臣視角（公開資訊＋姆指的派法，2026-12-11 裁定）；不把姆指派法當梅林資訊的讀法不叫忠臣視角，只當對照。
  const leanTxt = single || w.onlyWin
    ? ''
    : loyalLean ? `不把拇指的派法當梅林資訊，比較支持${seatText(obs, loyalLean)}是梅林；把拇指的派法當梅林資訊算進來，${joined}` : joined;
  // 這局要兩張失敗才失敗：「乾淨」是任務會成功（隊上最多一個紅），不是全是好人（Codex 第 4 輪）。
  const needTwo = (AVALON_CONFIG[obs.playerCount]?.questFailsRequired[(obs.currentRound ?? 1) - 1] ?? 1) >= 2;
  // 兩隊的差別裡，讀法以外的資訊（vouch、湖）：a 有、b 沒有的被派過的人；b 帶了、a 沒帶的持湖者。
  const extraInfo = (a: PercivalScored, b: PercivalScored): string[] => {
    const out: string[] = [];
    const v = a.team.filter((id) => p.vouched.includes(id) && !b.team.includes(id));
    const vb = b.team.filter((id) => p.vouched.includes(id) && !a.team.includes(id));
    // 兩隊各有一樣多的被派過的人時互相抵掉，不寫。
    if (v.length > vb.length) out.push(`${seatsText(obs, v)}被偏藍的隊長派過（讀法沒算到的資訊）`);
    if (p.lakeHolder && b.team.includes(p.lakeHolder) && !a.team.includes(p.lakeHolder)) out.push(`那隊帶了持湖的${seatText(obs, p.lakeHolder)}`);
    return out;
  };
  let pick: string;
  // 強制局、或紅方兩勝的關鍵局：只看開不開藍（不分世界、不偏信）。
  const winOnly = w.forced ? '強制局只看開不開藍' : '這局開紅就輸，只看開不開藍';
  // 關鍵局：拇指一梅一娜（wiki-176〈思考 SOP〉【邏輯】），不寫「兩根同色」（Gemini 審查 #601）；強制局照舊。
  // 強制局也不寫「兩根同色」（#602：拇指一梅一娜是邏輯，沒有兩根同色的情況）。
  // 第 4 局 1:2 照站的那個世界挑時（`keyWorld`）不說「不分世界」。
  const winOnlyWorlds = pIn.keyWorld !== null ? '' : `（${w.keyRound ? '只看開不開藍時' : '強制局'}不分世界、不偏信）`;
  if (w.onlyWin) {
    // 這隊的後驗乾淨機率是不是最高：不是的話（vouch／湖讓它贏）照實說是哪個讀法以外的資訊補上的（Codex 審查 Medium、第 2 輪）。
    // 不是最乾淨的時候，絕不說「這隊最乾淨」。
    const mine = p.scoreOf(p.team);
    // 嚴格比較（不留容差）：有任何一隊更乾淨就不說「這隊最乾淨」。
    // 關鍵局的分數不乘被派過的人、湖，挑的就是照讀法最好的隊（同分只差在浮點誤差）：不寫「沒有比最乾淨的隊乾淨，但……」（#602）。
    const top = w.keyRound || !mine || mine.whole >= p.bestWhole.whole;
    const extra = mine && !top ? extraInfo(mine, p.bestWhole) : [];
    const why = pIn.steadiest?.world
      ? `照讀法梅林是${seatText(obs, pIn.steadiest.world)}，那樣看這隊最不會讓兩個紅方同車（這局要兩張失敗才失敗），不分哪一根看也和最穩的隊（${seatsText(obs, pIn.steadiest.team)}）差不多穩`
      : pIn.steadiest
      // 第 4 局一樣穩的隊裡改挑別隊（`steadiest`）：照實說和哪一隊比、為什麼改（比較乾淨，或那隊帶了拇指）。
      ? `照讀法這隊和最穩的隊（${seatsText(obs, pIn.steadiest.team)}）幾乎一樣穩、不讓兩個紅方同車（這局要兩張失敗才失敗），${pIn.steadiest.hideThumb
        ? `而且不用帶拇指${seatText(obs, pIn.steadiest.hideThumb)}（這一局的勝算一樣時，能不派梅林就不派）`
        : '而且隊上的人比較乾淨'}`
      : top
      // 白話只講邏輯（站長「AI 理由要像覆盤」；#596）：不說「最有機會」。
      ? needTwo ? '照讀法這隊最穩，最不會讓兩個紅方同車（這局要兩張失敗才失敗）' : '照讀法這隊最乾淨'
      : pIn.lastStand
        ? `這隊照讀法和最乾淨的隊（${seatsText(obs, p.bestWhole.team)}）幾乎一樣乾淨，${extra.length > 0 ? `而且${extra.join('，')}` : '再算進被偏藍的隊長派過的人和湖的資訊'}，所以選這隊`
      : extra.length > 0
        ? `這隊照讀法沒有比最乾淨的隊（${seatsText(obs, p.bestWhole.team)}）乾淨，但${extra.join('，')}，所以選這隊`
        : `這隊照讀法沒有比最乾淨的隊（${seatsText(obs, p.bestWhole.team)}）乾淨，算進被偏藍的隊長派過的人和湖的資訊後還是選這隊`;
    // 強制局的分數是整個後驗（兩根同色的情況也算），帶姆指不代表信他是梅林（Codex 第 2 輪）。
    // 只剩一個世界時，帶的那根可能是已經分出來的莫甘娜（要兩張失敗的局、同分時）：不說成「梅林也上」（#602）。
    const sentT = p.kind === 'polarA' ? A : B;
    pick = p.kind === 'smooth'
      ? `${winOnly}，兩根拇指都不派：${why}`
      : single
        ? sentT === knownT ? `${winOnly}：梅林${seatText(obs, sentT)}也上，${why}` : `${winOnly}：這隊帶了已經分出來是莫甘娜的${seatText(obs, sentT)}，${why}`
        : `${winOnly}：這隊帶了拇指${seatText(obs, sentT)}${winOnlyWorlds}，${why}`;
  } else if (single) {
    // 公開確定層已經認定梅林鐵藍（θ = 1）：他就是一個乾淨的位置，不說「幫刺客認人」。
    // 這隊沒帶他 = 帶他的隊沒有比較好（Codex 審查 Low：不說「帶不帶一樣」——拿他換掉一個有風險的人可能更乾淨，那時就會帶他）。
    let pubKnown = false;
    try { pubKnown = buildCertainty(publicView93(obs)).isCertGood(knownT); } catch { pubKnown = false; }
    pick = p.kind === 'smooth'
      ? pubKnown
        ? `照這個世界挑隊：梅林${seatText(obs, knownT)}大家都已經知道是好人，算一個乾淨的位置，但帶他的隊沒有這隊好`
        : `照這個世界挑隊，不派梅林${seatText(obs, knownT)}（派梅林等於多丟一個忠臣在外面，也幫刺客認人；帶他的隊算進這個代價就沒有這隊好${lessCertainText(obs, p, w.alive[0] ? 0 : 1, knownT, p.team)}）`
      : pubKnown
        ? `照這個世界挑隊，梅林${seatText(obs, knownT)}也上（大家都已經知道他是好人，算一個乾淨的位置）`
        : `照這個世界挑隊，梅林${seatText(obs, knownT)}也上${sentText(pIn, pIn.repeats)}`;
  } else if (p.kind === 'smooth') {
    // 只有這隊真的是從交集挑出來的，才說「交集夠湊滿一隊」（審查 #2c，第 2 輪）。
    // 交集的人數夠、但湊不出可以派的一隊（有人不能派）時，不說「交集湊不滿一隊」。
    // 交集湊得出一隊、但信某根姆指極化的隊更好，所以離開交集；交集外兩根都不派的這隊又比極化好（審查第 3 輪 #1a）。
    // 讀法以外的資訊（vouch、湖）有沒有決定勝負：拿掉乘數（score ÷ bonus）後，有沒有別的隊照讀法比這隊好（同一個全序，
    // 同分照 `percivalFlowBetter` 的順序）；有的話這隊是靠乘數贏的，照實說（和極化那邊同分的寫法一樣），不說「照偏信的比重加起來挑最好的隊」。
    const better = percivalFlowBetter(obs);
    const rawBetter = (a: PercivalScored, b: PercivalScored): boolean => better({ ...a, score: rawScoreOf(a) }, { ...b, score: rawScoreOf(b) });
    const mine = p.fromCommon ? null : p.scoreOf(p.team);
    const pool = [p.bestRaw.smooth, p.bestRaw.polarA, p.bestRaw.polarB, p.best.smooth, p.best.polarA, p.best.polarB, p.bestCommon ?? undefined, p.bestCommonRaw ?? undefined]
      .filter((x): x is PercivalScored => !!x && !!mine && !sameTeam(x.team, mine.team));
    const rival = pool.reduce<PercivalScored | null>((m, x) => (!m || rawBetter(x, m) ? x : m), null);
    const decisive = !!mine && !!rival && rawBetter(rival, mine) && mine.bonus > rival.bonus + 1e-12;
    // 離開交集（有極化的隊分數贏過交集最好的隊）是不是也靠乘數：照讀法沒有任何極化的隊比交集「照讀法最好」的隊好。
    // 要比的是交集照讀法最好的隊（`bestCommonRaw`），不是乘過乘數才最好的 `bestCommon`（Codex 第 6 輪：交集 .50×1.05、.53×.98，
    // 極化 .51×1.05——極化照讀法贏 .50 那隊，但輸 .53 那隊，所以離開交集其實靠乘數）。兩隊取照讀法較好的那隊。
    const common = [p.bestCommonRaw, p.bestCommon].reduce<PercivalScored | null>((m, x) => (x && (!m || rawBetter(x, m)) ? x : m), null);
    const leftByBonus = !!common && ![p.bestRaw.polarA, p.bestRaw.polarB, p.best.polarA, p.best.polarB].some((x) => !!x && rawBetter(x, common));
    const leave = leftByBonus
      ? '交集湊得出一隊；照讀法交集的隊不比極化的隊差，但算進被偏藍的隊長派過的人和湖的資訊後，信一根拇指去極化的隊比交集的隊好，所以不從交集挑'
      : '交集湊得出一隊，但信一根拇指去極化都比交集的隊好，所以不從交集挑';
    const noCommon = w.room ? '交集的人雖然夠，但湊不出一隊可以派的' : '交集湊不滿一隊';
    const noRoom = p.bestCommon ? `${leave}；不過交集外兩根都不派的這隊又更好` : noCommon;
    let bonusTxt = '';
    if (decisive && mine && rival) {
      const ex = extraInfo(mine, rival);
      const txt = ex.length > 0 ? ex.join('，') : '被偏藍的隊長派過的人和湖的資訊補上了差距';
      const tie = scoreBucket(rawScoreOf(rival)) === scoreBucket(rawScoreOf(mine));
      const rivalTxt = rival.fromCommon
        ? `從交集挑的隊（${seatsText(obs, rival.team)}）`
        : rival.kind === 'smooth'
          ? `兩根都不派的另一隊（${seatsText(obs, rival.team)}）`
          : `派${seatText(obs, rival.kind === 'polarA' ? A : B)}的隊（${seatsText(obs, rival.team)}）`;
      const prefix = p.bestCommon ? leave : noCommon;
      bonusTxt = `${prefix}；${rivalTxt}照讀法（兩個世界照偏信的比重${rival.kind === 'smooth' ? '' : '、扣掉派梅林的代價'}）${tie ? '和這隊一樣好' : '比這隊好一點'}，但${txt}，所以選這隊、兩根拇指都不派（平滑）`;
    }
    pick = p.fromCommon
      ? '交集夠湊滿一隊，就從交集挑、兩根拇指都不派（平滑，兩個世界都站得住，容錯最高）'
      : pIn.unsure
        ? '分不出誰是梅林就不賭：兩根拇指都不派，在兩根都不帶的隊裡挑兩個世界合起來最好的（盲採一旦採到莫甘娜，風向會整個歪掉）'
        : bonusTxt
        ? bonusTxt
        : w.even
          ? `${noRoom}；兩個世界一樣可信，兩根拇指都不派（平滑，兩邊都留容錯空間）`
          // 分數是兩個世界照偏信的比重加起來（Codex 第 2 輪：不說「挑偏信的世界的好人」——可能為了另一個世界的容錯或 vouch／湖選了在偏信的世界比較髒的人）。
          : `${noRoom}；把兩個世界照偏信的比重加起來挑最好的隊，不派${seatText(obs, leanT)}本人（平滑，留下認錯${seatText(obs, leanT)}的容錯空間），${seatText(obs, otherT)}也不派`;
  } else {
    const sent = p.kind === 'polarA' ? A : B;
    const k = p.kind === 'polarA' ? 0 : 1;
    const sm = p.best.smooth;
    const mine = p.scoreOf(p.team);
    // 交集湊得出可以派的一隊（bestCommon）才說「從交集挑的隊不如」。
    // 其他情況照實際的比較寫（Codex 審查 Medium：不說「平滑隊在兩個世界都不夠乾淨」——平滑隊在另一個世界可能很乾淨，是偏信後加起來輸）。
    // 讀法以外的資訊（vouch、湖）有沒有決定勝負：拿掉兩隊各自的乘數（score ÷ bonus）再比（Codex 第 2 輪）。
    // 決定勝負 → 照實說「照讀法那隊比較好，但……」；只是幫了一點 → 補「（也算進：……）」；這隊反而吃虧 → 不提。
    const rawOf = rawScoreOf;
    // 照讀法（拿掉乘數）同一格 = 同分：同分時平滑先（`percivalFlowBetter`），所以這隊是靠乘數贏的——也算決定勝負（Codex 第 4 輪：
    // 原本嚴格的 < 會把同分當成「只幫了一點」，說成照讀法就贏了）。
    const vsInfo = (other: PercivalScored): { decisive: boolean; tie: boolean; helped: boolean; txt: string } => {
      if (!mine) return { decisive: false, tie: false, helped: false, txt: '' };
      const helped = mine.bonus > other.bonus + 1e-12;
      const ex = helped ? extraInfo(mine, other) : [];
      const rm = scoreBucket(rawOf(mine));
      const ro = scoreBucket(rawOf(other));
      return { decisive: helped && rm <= ro, tie: rm === ro, helped, txt: ex.length > 0 ? ex.join('，') : '被偏藍的隊長派過的人和湖的資訊補上了差距' };
    };
    // 照讀法最好的隊可能和乘過乘數才最好的隊不是同一隊（Codex、Gemini 第 6 輪：.50×1.05、.53×.98 對極化 .51×1.05）：
    // 「vouch／湖有沒有決定勝負」要先拿這隊和照讀法最好的那隊比；沒有決定勝負，才照原本和分數最好的那隊比。
    const better = percivalFlowBetter(obs);
    const rawBetter = (a: PercivalScored, b: PercivalScored): boolean => better({ ...a, score: rawScoreOf(a) }, { ...b, score: rawScoreOf(b) });
    const rawTop = (xs: (PercivalScored | null | undefined)[]): PercivalScored | null =>
      xs.reduce<PercivalScored | null>((m, x) => (x && (!m || rawBetter(x, m)) ? x : m), null);
    let why: string;
    const smRaw = rawTop([p.bestRaw.smooth, sm]);
    const vRaw = smRaw && mine ? vsInfo(smRaw) : null;
    if (!sm || !mine) {
      why = '沒有兩根都不派、又可以派的隊';
    } else if (smRaw && vRaw && vRaw.decisive && smRaw !== sm) {
      why = `兩根都不派、照讀法最好的隊（${seatsText(obs, smRaw.team)}）照讀法（兩個世界照偏信的比重、扣掉派梅林的代價）${vRaw.tie ? '和這隊一樣好' : '比這隊好一點'}，但${vRaw.txt}，所以這隊比較好`;
    } else {
      const v = vsInfo(sm);
      const smTxt = `兩根都不派最好的隊（${seatsText(obs, sm.team)}）`;
      if (v.decisive) {
        why = `${smTxt}照讀法（兩個世界照偏信的比重、扣掉派梅林的代價）${v.tie ? '和這隊一樣好' : '比這隊好一點'}，但${v.txt}，所以這隊比較好`;
      } else if (sm.clean[k] < mine.clean[k]) {
        why = `${smTxt}在${seatText(obs, sent)}是梅林的世界沒有這隊乾淨；把另一個世界的容錯算進去、也扣掉派梅林的代價，照偏信的比重加起來還是這隊比較好${v.helped ? `（也算進：${v.txt}）` : ''}`;
      } else {
        why = `${smTxt}把兩個世界照偏信的比重加起來，還是比不上這隊（已經扣掉派梅林的代價）`;
      }
    }
    let commonTxt = `交集雖然湊得滿一隊，但從交集挑的隊還是不如信${seatText(obs, sent)}是梅林、派他上去（極化）`;
    if (p.bestCommon && mine) {
      // 先和交集照讀法最好的隊比（`bestCommonRaw`），vouch／湖決定勝負就照實說；不然照原本和 `bestCommon` 比（有沒有幫一點）。
      const cRaw = rawTop([p.bestCommonRaw, p.bestCommon]);
      const vr = cRaw ? vsInfo(cRaw) : null;
      const v = vr && vr.decisive ? vr : vsInfo(p.bestCommon);
      if (v.decisive) commonTxt = `交集雖然湊得滿一隊，從交集挑的隊照讀法也${v.tie ? '一樣好' : '比較好一點'}，但${v.txt}，所以信${seatText(obs, sent)}是梅林、派他上去（極化）`;
      else if (v.helped) commonTxt = `交集雖然湊得滿一隊，但從交集挑的隊還是不如信${seatText(obs, sent)}是梅林、派他上去（極化；也算進：${v.txt}）`;
    }
    // 分不出誰是梅林、兩根都不帶的隊又派不出來：帶姆指不是信他（不寫「極化」）。
    pick = pIn.unsure
      ? `分不出誰是梅林，本來兩根拇指都不派；但兩根都不帶的隊${pIn.deciding ? '，不是不夠乾淨，就是只看公開資訊的忠臣派不出來' : '，沒有一隊是只看公開資訊的忠臣派得出來的'}，所以在剩下的隊裡挑兩個世界合起來最好的。${seatText(obs, sent)}也上，不代表認定他是梅林`
      : p.bestCommon ? commonTxt : `${why}：信${seatText(obs, sent)}是梅林、派他上去（極化）`;
  }
  // 比分（wiki-207）：紅方兩勝 = 這局開紅就輸、梅林藏得再好也沒有用（只看開不開藍）；1:2 另外是不讓兩個紅方同車、可以容許一個不確定的人。
  // 紅藍紅不整隊照派第 2 局的隊（真的改了決定才說）。
  const keyTxt = '紅方已經兩勝，這局開紅就輸、梅林藏得再好也沒有用，所以只求這局開藍（〈聽牌與決勝局〉）';
  const cellTxt = w.cell === 'redKey4' && w.keyRound
    ? `${keyTxt}；第 4 局要兩張失敗才失敗，重點是不讓兩個紅方同車，可以容許一個不確定的人`
    : w.cell === 'redKey3' && w.keyRound
      ? `${keyTxt}；第 3 局一張失敗就失敗，組合裡一個壞人都不能有`
      : pIn.deciding ? decidingText(pIn)
        : pIn.lastStand ? '比分 2:2，這隊派了就出，開紅就輸，所以先挑最乾淨的隊（〈聽牌與決勝局〉）' : '';
  const rbrTxt = p.rbrBlocked
    ? `紅藍紅：第 2 局的隊（${seatsText(obs, p.rbrBlocked)}）如果全是好人，第 3 局照派就會成功，走到紅藍紅代表那隊幾乎一定藏著紅方，所以不整隊照派（〈聽牌與決勝局〉）`
    : '';
  const copied = copiedText(obs, pIn);
  const parts = (xs: string[]): string => xs.filter((x) => x.length > 0).join('；');
  const rule = single
    ? `派西照兩個世界挑隊：${parts([worldsTxt, cellTxt, rbrTxt, copied, pick])}`
    : `派西照兩個世界挑隊：${parts([worldsTxt, cellTxt, rbrTxt, single || w.onlyWin ? '' : p.reads.map((x) => x.plain ?? '').filter((x) => x.length > 0).join('；'), w.keyRound ? '' : '共同資訊（交集）可信度最高', leanTxt, w.onlyWin ? (!w.keyRound ? `強制局只看整隊${needTwo ? '會不會讓任務成功' : '乾不乾淨'}（不分世界、不偏信），${pIn.lastStand ? '差不多乾淨的才看' : '再算進'}被偏藍的隊長派過的人和湖` : `這局只看整隊${needTwo ? '會不會讓任務成功' : '乾不乾淨'}（${pIn.keyWorld !== null ? `差不多穩的隊裡，照${seatText(obs, pIn.keyWorld)}是梅林的世界挑` : '不分世界、不偏信'}）`) : needTwo ? '派拇指＝極化（押他是梅林；這局要兩張失敗才失敗，他是紅的世界只剩隊上沒有別的紅才會成功）、兩根都不派＝平滑（容錯）' : '派拇指＝極化（只在他是梅林的世界成立）、兩根都不派＝平滑（容錯）', copied, pick])}`;
  const head = single ? `派西維爾的兩根拇指已經分出來：${seatText(obs, knownT)}是梅林。` : `派西維爾把兩根拇指分成兩個世界來讀（${seatText(obs, A)}是梅林，或${seatText(obs, B)}是梅林）。`;
  // 2026-12-15（Edward Spot 3「要從目前為止所有線索跟證據來做貝式推論」）：每個世界各自怎麼讀（拇指的派法放回那個世界檢查一致性），
  // 只看一個世界時最乾淨的隊；最後才是兩個世界合起來挑的隊。不寫機率（覆盤的寫法）。
  const readsTxt = single || w.onlyWin ? '' : p.reads.map((x) => x.plain ?? '').filter((x) => x.length > 0).join('；');
  const cleanest = needTwo ? '最穩的' : '最乾淨的';
  // R1、R2（Edward 2026-12-15 補充）：一個世界裡同一個動作有兩種讀法時，兩種各自寫最乾淨的隊（不平均成一個讀法），再寫合起來最乾淨的隊。
  const cellTxt2 = (k: 0 | 1): string => subHypText(obs, p, k, cleanest);
  const perWorld = single || w.onlyWin || p.reads.length === 0
    ? ''
    : [0, 1].map((k) => {
      const b = p.bestIn[k as 0 | 1];
      if (!b) return '';
      const sub = cellTxt2(k as 0 | 1);
      return sub
        ? `只看${seatText(obs, w.thumbs[k as 0 | 1])}是梅林的世界：${sub}；兩種合起來${cleanest}是${seatsText(obs, b.team)}`
        : `只看${seatText(obs, w.thumbs[k as 0 | 1])}是梅林的世界，${cleanest}是${seatsText(obs, b.team)}`;
    }).filter((x) => x.length > 0).join('；');
  // R3：一樣安全的隊裡，避開不同情況對他意見相反的座位。
  const avoidTo = pIn.avoidedFor && pIn.explainedFor ? pIn.explainedFor : pIn;
  const avoidTxt0 = pIn.avoidedFor
    ? `不過${seatsText(obs, pIn.avoidedFor.team.filter((id) => pIn.disputed.includes(id) && !avoidTo.team.includes(id)))}在不同的情況裡一下偏好、一下偏壞；${seatsText(obs, avoidTo.team)}差不多安全、又避開他，所以改派${seatsText(obs, avoidTo.team)}${avoidTo.kind === 'smooth' && pIn.avoidedFor.kind !== 'smooth' ? '（兩根拇指都不派）' : ''}`
    : '';
  // C4（第六輪）：只看隱藏資訊差不多，改派公開紀錄支持的隊。C6：只看隱藏資訊最好的隊忠臣派不出來。
  const exTxt0 = explainText(obs, pIn.avoidedFor ? (pIn.explainedFor ? pIn.explainedFor : null) : pIn.explainedFor, pIn.team);
  const gTxt0 = gateText(obs, pIn.gatedOut, '照上面的挑法');
  const avoidTxt = [gTxt0, respondOutText(obs, pIn.respondOut), avoidTxt0, exTxt0].filter((x) => x.length > 0).join('；');
  const plainTxt = `${head}${cellTxt ? `${cellTxt}。` : ''}${readsTxt ? `${readsTxt}。` : ''}${common ? `${common}。` : ''}${perWorld ? `${perWorld}。` : ''}${leanTxt ? `${leanTxt}。` : ''}${rbrTxt ? `${rbrTxt}。` : ''}${copied ? `${copied}。` : ''}${pick}${avoidTxt ? `；${avoidTxt}` : ''}。`;
  return { rule: avoidTxt ? `${rule}；${avoidTxt}` : rule, plain: plainTxt };
}
