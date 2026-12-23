/**
 * 第 91 回合（像真人、不被摸出規律；站長 2026-11-30「我發現其實AI問題比想像中多」）。
 * （`Round91.ts` 是同一個編號早先的路線圖 Phase D 前瞻搜尋，PR #237；這一回合的開關放在這個檔案，兩邊互不相干。）
 *
 * 練習局的回饋（多位玩家、多局，整體印象）：百科AI 太常鐵咬、太常照派、浪費時間（第三車藍之後第四局還內黑、湖已經確定的人）、
 * 成功之後每次只拆一個人、第 2 局起每一家算出來的「最佳隊」幾乎一樣（沒有座位視角、不試另一邊）、把正確的外白讀成可疑。
 * 站長原話：「可以鐵咬 但要考慮鐵咬派錯 跟 不鐵咬派錯 哪個可能性高」「要從任務結果去返回去檢視那個行為的好壞」
 * 「他們目前還沒有 省時間 的概念」「考慮到分支 + 讓梅林有空間 忠臣不會想重複一直疊才對」「輪到下家後 當下的最佳策略 應該是會選擇嘗試另一邊」。
 *
 * 開關（全部預設關；關著時對局逐一相同）：
 * - (a) `ironBite91` = δ（0 關）：忠臣／派西當隊長（第 2 局起、非強制、不是照派成功的隊）：正式流程挑的隊排除了一個「一直被排除」的人
 *   （這一局到現在沒有任何提議放過他、自己第 2 局起的提議也都沒放過他；自己的信念不是幾乎確定紅：P(紅) < `IRON_BITE_HI`；確定層也沒定案），
 *   而且有一支放他的隊乾淨機率 ≥ δ × 正式流程那一隊 → 改派那一支（「鐵咬派錯」和「不鐵咬派錯」差不多時，不鐵咬，順便驗他）。
 * - (b) `branch91` = δ（0 關）：同一群隊長、同樣的條件，在乾淨機率 ≥ δ × 正式流程那一隊的隊裡，挑和這一局前面的提議重疊最少的
 *   （「試另一邊」）；同分先比乾淨機率，再用座位＋局面的雜湊（固定、不用亂數）。只在重疊真的比較少時才換。
 * - (c) `saveTime91`（位元）：1 = 藍方投票：自己的確定層（L1*，含 A1：紅方兩勝之後成功的隊是乾淨的）證明這一隊不可能失敗
 *   （不確定的人數 < 這一局需要的失敗張數）→ 贊成（梅林隊上有他看得到的紅時不改：INV-M1；第 1、2 局不啟動：Issue #488，見 `earlyRound91`；
 *   藍方聽牌時，梅林／派西維爾在隊外還要同座位的忠臣也證得出來：`rules488` 位元 1，見 `saveTimeProof91`）；
 *   2 = 紅方隊長：公開的確定層有「不可能失敗、又含自己」的隊（例如第 3 局 A1 乾淨隊＋自己）→ 派它（真人紅方 93%、機器人 22%）；
 *   4 = 紅方投票：公開的確定層證明這一隊不可能失敗 → 贊成（反對只是拖時間，也洩漏自己）。
 * - (c') `retroWhite91` = s（0 關）：信念（藍方座位）讀「出任務而且成功」的提議（第 3 局起、非強制）上隊外的票：贊成的人在紅的世界 × e^(−s·`RETRO_A`)、
 *   反對的人在紅的世界 × e^(+s·`RETRO_R`)（從任務結果回頭檢視外白；真人局：隊外贊成的人實際 59% 紅、信念說 67%，反對的人實際 73%、信念說 68%）。
 * - (d) 湖：併進「表壞認定規則」（`ObserverRules.ts`，另一個 PR；站長 11/30：湖公開確定的紅沒有例外、公開確定的好只有還湖可以、
 *   已經被公開證明是紅的持湖者照紅方策略不交給公開確定的好人）——這裡不再有開關。
 * - (e) `winWhiten91` = w（0 關）：藍方座位的信念：自己的確定層證明「成功的任務隊上至少一個紅」時，那一次任務的機率項只算 (1 − w)（減弱「成功洗白同隊」）。
 * - (f) `loyalReuse91` = ρ（0 關；只給真人桌）：忠臣照派成功的隊（`goodReuseExact`）時，有 ρ 的機會（座位＋局面雜湊，固定）不照派、交回正式流程。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesRedShare, bayesTeamRedsBelow } from './belief/BayesBelief';
import { buildCertainty, buildPublicCertainty, type CertaintyView } from './belief/Certainty';
import { loyalViewOf } from './RedR1Teammate';

/** (a) 自己的信念到這裡以上算「幾乎確定紅」，可以一直排除。 */
export const IRON_BITE_HI = 0.6;
/** (c') 隊外贊成／反對的人在紅的世界的對數係數（真人局擬合：時間切分前 2/3，`scripts/realismBelief91.ts`）；定義在 `BayesBelief.ts`。 */
export { RETRO_A, RETRO_R } from './belief/BayesBelief';

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const realism91Stats = { bite: 0, branch: 0, saveVote: 0, saveLead: 0, saveRedVote: 0, reuseSkip: 0 };

type Allowed = (team: readonly string[]) => boolean;

function combos<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]): void => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i <= items.length - (k - acc.length); i++) { acc.push(items[i]); pick(i + 1, acc); acc.pop(); }
  };
  pick(0, []);
  return out;
}

/** 固定的雜湊（FNV-1a）→ [0, 1)。不用亂數，所以關著的開關不會動到任何一局的亂數序列。 */
export function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h / 4294967296;
}

const key = (team: readonly string[]): string => [...team].sort().join(',');
const jaccard = (a: readonly string[], b: readonly string[]): number => {
  const sb = new Set(b);
  const inter = a.filter((x) => sb.has(x)).length;
  return inter / (a.length + b.length - inter);
};

function failsRequired(obs: PlayerObservation, view: CertaintyView): number {
  return view.failsRequired(obs.currentRound ?? 1);
}

/** 這一隊在 `view` 裡不可能失敗：不確定（不是確定好人）的人數 < 這一局需要的失敗張數。 */
export function certainlyPasses(obs: PlayerObservation, view: CertaintyView, team: readonly string[]): boolean {
  if (view.worlds('L1*').length === 0) return false;
  const good = new Set(view.certGood('L1*'));
  return team.filter((id) => !good.has(id)).length < failsRequired(obs, view);
}

/** 成功（沒有失敗、或失敗張數不夠）的上一局的隊被照派（整隊包含在內）。 */
function isReuseOfLastSuccess(obs: PlayerObservation, team: readonly string[]): boolean {
  const round = obs.currentRound ?? 1;
  const last = obs.questHistory.find((q) => q.round === round - 1);
  if (!last || obs.questResults[round - 2] !== 'success') return false;
  return last.team.every((id) => team.includes(id));
}

/**
 * (a)／(b)：見檔頭。不適用、沒有更好的隊時回傳原本的動作（同一個物件）。`allowed` = 隊長的閘門（必定失敗／被支配、自己的投票規則、湖的禁區、派西的拇指計畫）。
 */
export function nearTieTeam91(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const dBite = tuning.ironBite91 ?? 0;
  const dBranch = tuning.branch91 ?? 0;
  if (!(dBite > 0) && !(dBranch > 0)) return action;
  if (action.type !== 'team_select' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return action;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return action;
  const round = obs.currentRound ?? 1;
  if (round < 2 || (obs.failCount ?? 0) >= 4) return action;
  if (isReuseOfLastSuccess(obs, action.teamIds)) return action;
  const me = obs.myPlayerId;
  const opts = bayesOptionsOf(tuning);
  const view = buildCertainty(obs);
  const need = failsRequired(obs, view);
  const clean = (team: readonly string[]): number => bayesTeamRedsBelow(obs, team, need, opts) ?? 0;
  const p0 = clean(action.teamIds);
  if (!(p0 > 0)) return action;
  const size = action.teamIds.length;
  const earlier = obs.voteHistory.filter((v) => v.round === round && v.team.length > 0);
  // (a) 一直被排除的人：這一局到現在沒有提議放過、自己第 2 局起的提議也沒放過；信念不是幾乎確定紅；確定層沒定案。
  let bitten: string[] = [];
  if (dBite > 0) {
    const share = bayesRedShare(obs, opts);
    const mine = obs.voteHistory.filter((v) => v.round >= 2 && v.leader === me);
    const onAny = new Set([...earlier.flatMap((v) => v.team), ...mine.flatMap((v) => v.team)]);
    bitten = obs.allPlayerIds.filter((id) => id !== me && !onAny.has(id) && !action.teamIds.includes(id)
      && (share.get(id) ?? 0.5) < IRON_BITE_HI && !view.isCertRed(id) && !view.isCertGood(id));
    if (mine.length === 0 && earlier.length === 0) bitten = [];
  }
  const overlap = (team: readonly string[]): number => (earlier.length ? Math.max(...earlier.map((v) => jaccard(team, v.team))) : 0);
  const ov0 = overlap(action.teamIds);
  const curKey = key(action.teamIds);
  let best: { team: string[]; s: number; p: number; h: number; why: 'bite' | 'branch' } | null = null;
  for (const fill of combos(obs.allPlayerIds.filter((id) => id !== me), size - 1)) {
    const team = [me, ...fill];
    if (key(team) === curKey) continue;
    const bites = bitten.length ? team.filter((id) => bitten.includes(id)).length : 0;
    const ov = overlap(team);
    const biteOk = dBite > 0 && bites > 0;
    const branchOk = dBranch > 0 && earlier.length > 0 && ov < ov0 - 1e-9;
    if (!biteOk && !branchOk) continue;
    const p = clean(team);
    const okBite = biteOk && p >= dBite * p0;
    const okBranch = branchOk && p >= dBranch * p0;
    if (!okBite && !okBranch) continue;
    if (earlier.some((v) => key(v.team) === key(team))) continue;
    // 先 (a)：多驗一個一直被排除的人；再 (b)：重疊越少越好；同分比乾淨機率，再比雜湊。
    const s = (okBite ? 10 * bites : 0) + (okBranch ? ov0 - ov : 0);
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${key(team)}`);
    if (!best || s > best.s + 1e-9 || (Math.abs(s - best.s) <= 1e-9 && (p > best.p + 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h < best.h)))) {
      if (!allowed(team)) continue;
      best = { team, s, p, h, why: okBite ? 'bite' : 'branch' };
    }
  }
  if (!best) return action;
  if (best.why === 'bite') realism91Stats.bite++; else realism91Stats.branch++;
  return { type: 'team_select', teamIds: best.team };
}

/**
 * (c) 的投票（位元 1／4）在第 1、2 局不啟動（Issue #488）。這裡的「不可能失敗」是用自己的確定層證的，梅林的確定層含他看得到的紅：
 * 5、6 人局梅林看得到全部紅方，第 1 局任何一支沒有紅的隊都「不可能失敗」，他就在隊外贊成——整桌只有梅林會這樣投，一票就把自己指出來
 * （5 人 600 局 256 張第 1 局外白全部是梅林；6 人 200 局 226 張）。站長的規則：2026-04-24「R1~R2 是不能有異常票的」；2026-11-04 改成分階段解除
 * （`docs/ai/logic_first.md` D3）也只放寬到「忠臣用公開資訊有把握時開；梅林／派西維爾只在同樣公開資訊下的忠臣也會開的範圍內開」——
 * 用私人資訊開的第 1、2 局異常票不在範圍內。第 3 局起照舊。
 */
function earlyRound91(obs: PlayerObservation): boolean {
  return (obs.currentRound ?? 1) <= 2;
}

/**
 * 位元 1 的證明：自己的確定層證明這一隊不可能失敗。
 * `rules488`（Issue #488 B 的規則面）：梅林／派西維爾在隊外時，還要坐在同一個位置、只看公開紀錄的忠臣（`loyalViewOf`：沒有看得到的紅、
 * 沒有拇指；自己湖到的照留，持湖的忠臣也知道）也證得出來——站長 2026-11-04「忠臣做得到 梅林跟派西維爾才能做」「否則一開異常票馬上就被紅方知道你是梅林」。
 * 5、6 人局梅林看得到全部紅方：只看自己的確定層，第 3 局起每一支乾淨的隊他都會在隊外贊成。什麼時候要，照百科 wiki-207〈三種局勢下，梅林的優先序〉：
 * - 藍方聽牌（兩藍、紅方不到兩勝）：位元 1——「隱藏優先，公開資訊夠用時不出手」，這一隊成功就直接進刺殺。
 * - 1:1，還沒有人聽牌：位元 16（預設關）——wiki-38 把「放行確定全好的組合」列為好效益；一律要忠臣也證得出來會讓藍方變弱（量測見 PR #671）。
 * - 紅方聽牌、2:2：一律照自己的確定層——「任務 > 隱藏」，再輸一局就結束。
 * 在隊上的贊成是正常票，也照自己的確定層。
 */
function saveTimeProof91(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[]): boolean {
  return certainlyPasses(obs, buildCertainty(obs), team) && seatLoyalAllows91(tuning, obs, team);
}

/** 上面說的「同座位的忠臣也證得出來」那一半：這一格不需要、或忠臣也證得出來 → true。 */
function seatLoyalAllows91(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[]): boolean {
  const rules = tuning.rules488 ?? 0;
  if ((rules & 17) === 0 || team.includes(obs.myPlayerId) || (obs.myRole !== 'merlin' && obs.myRole !== 'percival')) return true;
  const blueWins = obs.questResults.filter((r) => r === 'success').length;
  const redWins = obs.questResults.length - blueWins;
  if (redWins >= 2 || (rules & (blueWins >= 2 ? 1 : 16)) === 0) return true;
  return certainlyPasses(obs, buildCertainty(loyalViewOf(obs)), team);
}

/**
 * (c) 位元 1／4：投票。`vote` = 正式流程的票；回傳要投的票（不改就回傳原本的）。`gateOk(approve)` = 好人的投票閘門沒有擋。
 */
export function saveTimeVote91(tuning: Readonly<AgentTuning>, obs: PlayerObservation, vote: boolean, gateOk: () => boolean): boolean {
  const bits = tuning.saveTime91 ?? 0;
  if (!bits || vote || obs.gamePhase !== 'team_vote' || (obs.failCount ?? 0) >= 4) return vote;
  if (earlyRound91(obs)) return vote;
  const team = obs.proposedTeam ?? [];
  if (team.length === 0) return vote;
  const good = (obs.seatTeam ?? obs.myTeam) === 'good';
  if (good && (bits & 1) !== 0 && obs.publicLoyalView !== true) {
    if (obs.myRole === 'merlin' && team.some((id) => obs.knownEvils.includes(id))) return vote;
    if (!saveTimeProof91(tuning, obs, team) || !gateOk()) return vote;
    realism91Stats.saveVote++;
    return true;
  }
  if (!good && (bits & 4) !== 0) {
    if (!certainlyPasses(obs, buildPublicCertainty(obs), team)) return vote;
    realism91Stats.saveRedVote++;
    return true;
  }
  return vote;
}

/**
 * (c) 位元 1 在 AI騎士 的殘差層上：引擎贊成一支「自己的確定層證明不可能失敗」的隊時，殘差層不能把它改成反對（`arena/knightAgent.residualBlueVote`）——
 * 不然開關在騎士身上等於沒開（殘差層學的是玩家的票，可能剛好是反對）。
 */
export function saveTimeKeepsApprove91(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  return saveTimeVoteApplies91(tuning, obs) && saveTimeProof91(tuning, obs, obs.proposedTeam ?? []);
}

/**
 * 反過來的一邊（`rules488` 位元 1、16）：自己的確定層證得出這一隊不可能失敗、同座位的忠臣證不出來，引擎因此不投「省時間」的贊成——
 * AI騎士 的殘差層／心情也不能把那張反對改回贊成（`arena/knightAgent.blueApproveBlocked`），不然梅林騎士照樣一票把自己指出來。
 */
export function saveTimeWithheld91(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  const team = obs.proposedTeam ?? [];
  return saveTimeVoteApplies91(tuning, obs) && !seatLoyalAllows91(tuning, obs, team) && certainlyPasses(obs, buildCertainty(obs), team);
}

/** 位元 1 管得到的票：藍方座位、第 3 局起、非強制，隊上沒有梅林看得到的紅。 */
function saveTimeVoteApplies91(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (((tuning.saveTime91 ?? 0) & 1) === 0 || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.gamePhase !== 'team_vote' || (obs.failCount ?? 0) >= 4) return false;
  if (earlyRound91(obs)) return false;
  const team = obs.proposedTeam ?? [];
  return team.length > 0 && !(obs.myRole === 'merlin' && team.some((id) => obs.knownEvils.includes(id)));
}

/** (c) 位元 2：紅方隊長派「公開確定不可能失敗、又含自己」的隊（有好幾支時挑和最近一次成功任務重疊最多的；同分照雜湊）。 */
export function saveTimeRedLead91(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction): AgentAction {
  if (((tuning.saveTime91 ?? 0) & 2) === 0 || action.type !== 'team_select' || (obs.seatTeam ?? obs.myTeam) !== 'evil') return action;
  if ((obs.failCount ?? 0) >= 4) return action;
  const view = buildPublicCertainty(obs);
  if (view.worlds('L1*').length === 0) return action;
  const me = obs.myPlayerId;
  const size = action.teamIds.length;
  // 不確定的人（含自己）最多 need − 1 個：只有需要兩張失敗的局（10 人第 4 局）做得到。
  if (failsRequired(obs, view) < 2) return action;
  if (certainlyPasses(obs, view, action.teamIds) && action.teamIds.includes(me)) return action;
  const lastOk = [...obs.questHistory].reverse().find((q) => obs.questResults[q.round - 1] === 'success');
  const others = obs.allPlayerIds.filter((id) => id !== me);
  let best: { team: string[]; s: number; h: number } | null = null;
  for (const fill of combos(others, size - 1)) {
    const team = [me, ...fill];
    if (!certainlyPasses(obs, view, team)) continue;
    const s = lastOk ? team.filter((id) => lastOk.team.includes(id)).length : 0;
    const h = hash01(`${me}|${obs.currentRound}|${obs.failCount ?? 0}|${key(team)}|r`);
    if (!best || s > best.s || (s === best.s && h < best.h)) best = { team, s, h };
  }
  if (!best) return action;
  realism91Stats.saveLead++;
  return { type: 'team_select', teamIds: best.team };
}

/** (f)：忠臣照派成功的隊時，有 ρ 的機會不照派（座位＋局面雜湊）。true = 這一次不照派。 */
export function loyalReuseSkip91(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  const rho = tuning.loyalReuse91 ?? 0;
  if (!(rho > 0) || obs.myRole !== 'loyal' || obs.publicLoyalView === true) return false;
  const skip = hash01(`${obs.myPlayerId}|${obs.currentRound}|${obs.failCount ?? 0}|${obs.voteHistory.length}|reuse91`) < rho;
  if (skip) realism91Stats.reuseSkip++;
  return skip;
}
