/**
 * 2026-12-16 梅林以忠臣視角為地基（`AgentTuning.merlinLoyalBase`；原話、診斷與量測見 `docs/ai/PERCIVAL_CALIBRATION.md`〈2026-12-16 梅林以忠臣視角為地基〉）。
 *
 * Edward（2026-12-16，原話）：「不對啊 為什麼多了忠臣視角就會改變派票」「你是建立在忠臣視角之上 + 自己的資訊」
 *   「把梅林預設打開啊 梅林本來就該"適時"開能力」。
 * 忠臣視角是梅林的地基，不是加上去的開關：先列出坐在他這個位置、只看公開紀錄的忠臣說得通的隊（L），再用自己的資訊在 L 裡挑。
 * 舊的預設（`merlinLoyalStyle`）順序反過來：先用自己的眼睛拿掉看得到的紅，公開視角只拿來排名剩下的隊；#611 的 `merlinLoyalView` 保留了這個順序，
 * 再加一道很鬆的公開檢查（最乾淨的隊的四分之一），於是把第 58 回合 P7 在注定被否決的提議上「照忠臣視角派出的拇指」拿掉了——
 * 換成的隊照定義在公開排名上比 0.7 那條線還低（比較不像忠臣），刺客「注定被否決的提議派過看得到的紅」的過濾就留住了梅林（診斷：被刺 +1.10pp 來自這一類）。
 *
 * 站長之前的裁定（座位照記，原話）：
 *   11/20（第 58 回合）「算順應局勢 但應該說 要從公開資訊中找到符合自己內建資訊 盡可能避開三個可見紅方拇指的隊伍資訊。我補充一點 除非逼不得已
 *     沒辦法不用超前資訊就派不出全沒姆指的組合 => 這時只能依據忠臣資訊去派拇指了」——講的是注定被否決的提議。
 *   11/25（M0）「梅林學忠臣的意思是 在忠臣資訊視角內 可以派出的全沒拇指組合 但如果只用忠臣資訊一定會派到拇指 那當然還是用能力避開」。
 *   兩條的調和（診斷支持）：注定被否決的提議照忠臣視角派、拇指在上面也派（不出任務，免費的掩護）；會出任務的提議用能力避開。
 *   12/15 C6 可派性、C7 平滑容錯不極化（極化又正確的隊等於告訴刺客自己是誰）。
 *
 * 梅林當隊長時（十人局；強制局走 3b、紅方兩勝走 3c）：
 *   0. 照派成功的隊、順著全場帶同一根拇指（站長 11/09、11/10「順應局勢」）照舊——全桌都在派的隊，本來就在 L 裡。
 *   1. L = 公開視角（`publicLoyalView`，和派西 C6 同一個）裡「這隊沒有足以讓任務失敗的紅」≥ r × 所有隊裡最高的（含帶拇指的隊）、又不鐵咬的隊；
 *      位元 4：坐在他位置的忠臣流程實際會派的那隊（機器人忠臣的整條流程，固定種子）也在 L 裡。這一步完全不用梅林自己的資訊。
 *   2. L 裡不帶看得到的紅、不帶他擋下的人、過他自己關卡的隊（自己的資訊只用來在 L 裡挑），依序：
 *      第 1、2 局非強制（`respondLead`，#678）：L 再拿掉忠臣回應不出來的隊；忠臣回應得出來的隊全都帶看得到的紅時才離開（3b），離開也不照派。
 *      a. 莫德雷德：L 裡有不帶他自己的嫌疑人（自己後驗 P(紅) ≥ `MERLIN_BASE_SUSPECT` 的看不到的人）的隊，就只看那些（一層，不是分數）。
 *      b. C7：公開的容錯（每一個出過失敗的任務、每一種「是誰出的失敗」的公開讀法下這隊乾淨的機率，取最小）在最高的 15% 以內。
 *      c. 忠臣流程實際派的那隊在裡面 → 派它（梅林的隊和忠臣的隊同分布）。
 *      d. C4：公開紀錄支持最多（`percivalPublicSupportScore`），再來和忠臣流程的隊差最少人，最後照固定雜湊。
 *   3. L 裡沒有這樣的隊：
 *      a. 注定被否決的提議（第 1、2 局非強制、出任務的機率低於一成；位元 2）：派 L 裡剛好帶一根拇指的隊（忠臣的隊優先，再公開最乾淨）——11/20。
 *      b. 會出任務的提議（含強制局）：用能力、改最少：L 裡最好的那隊，只換掉看得到的紅、擋下的人，補公開最乾淨又不鐵咬的人（〈放多少資訊〉「放得少：拆掉一個人」）。
 *      c. 紅方兩勝：只看開不開藍（wiki-207 一）：自己的資訊最乾淨、不帶看得到的紅的隊；忠臣流程的隊一樣會過時照派它（位元 64）。
 *   位元 16（機器人桌預設開，2026-12-18 起）：注定被否決的提議，一開始就照派忠臣流程在他位置實際會派的那隊——一模一樣，帶幾根拇指都照派，
 *      不走第 0 步、不進第 2 步、第 83／88 回合也不改（Edward 2026-12-17「不是"跟忠臣一樣帶一個姆指" 而是 跟忠臣派的一樣」；
 *      12-17 第一版「最多一根」的上限在第二審查拿掉：忠臣帶兩根以上 11.5%、梅林 1.0%，刺客分得出來）。
 *      這一隊不出任務；換成乾淨的隊會讓梅林注定被否決的提議比忠臣乾淨（診斷：刺客的第 2 道過濾就是靠這個把梅林留在池子裡）。
 *   第 83 回合門檻內的派拇指（站長 11/26）接在後面照舊（位元 8 時不走）。
 *   位元 8（真人桌）：完全不帶看得到的紅——第 0 步、3a、第 83 回合都不走（第 80 回合 `merlinLoyalFree80` 在真人局量過：對真人刺客帶拇指是扣分）。
 *   位元 32（2026-12-17，預設開）：忠臣流程的隊本身乾淨（沒有看得到的紅、擋下的人、自己的莫德雷德嫌疑人）→ 每一次提議都照派它，不再用 C7、C4 換成別的乾淨隊。
 *      Edward「不是"跟忠臣一樣帶一個姆指" 而是 跟忠臣派的一樣」：梅林派的隊＝坐在這個位置的忠臣會派的隊；能力只在忠臣的隊帶到看得到的紅、而且提議會出任務時用（11/25）。
 *      機器人桌 55 = 1 ＋ 2 ＋ 4 ＋ 16 ＋ 32；真人桌 45 = 1 ＋ 4 ＋ 8 ＋ 32（真人桌第 1、2 局照會出任務挑，位元 8 不帶看得到的紅）。
 *   C7 那句白話（「每一種讀法下都還可能是乾淨的」）只在公開讀法至少兩種、這隊在每一種讀法下乾淨的機率都大於 0、而且是 L 裡最高時才說。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { bayesOptionsOf, bayesRedShare, bayesTeamClean } from './belief/BayesBelief';
import { PROPOSAL_GO_RATE } from './BlueRound37';
import { forcedStake } from './KeepProven';
import { missionFailed } from './missionFacts';
import {
  loyalViewGate, percivalPublicSupport, percivalPublicSupportScore, publicLoyalView, publicSupportTexts,
  PERCIVAL_FLOW_CELL_MIN, PERCIVAL_FLOW_ROBUST_TOL,
  type LoyalPublicView, type PercivalPublicBlock,
} from './PercivalFlowLead';
import { reuseOrFlowKind80 } from './Round80';
import { safeChance } from './R4MatchPoint';
import { FLOOR, roundStake } from './TeamFloor';

/** 位元 1：梅林派隊以忠臣視角為地基。 */
export const MERLIN_BASE_TEAM = 1;
/** 位元 2：注定被否決的提議、L 裡全都帶看得到的紅 → 派 L 裡剛好一根拇指的隊（11/20；第 58 回合 P7 的掩護）。沒開 = 也用能力避開。 */
export const MERLIN_BASE_DOOMED_THUMB = 2;
/** 位元 4：忠臣流程實際會派的那隊也算進 L，而且它過得了梅林自己的資訊時就派它。 */
export const MERLIN_BASE_LOYAL_PICK = 4;
/** 位元 8：完全不帶看得到的紅——照派成功的隊、順著全場帶的拇指也換掉（第 80 回合真人桌 `merlinLoyalFree80` 的做法；真人桌用）。 */
export const MERLIN_BASE_NO_THUMB = 8;
/**
 * 位元 16：注定被否決的提議（第 1、2 局非強制、出任務的機率低於一成）上，照派忠臣流程在他位置實際會派的那隊——一模一樣，帶幾根拇指都照派
 * （Edward 2026-12-17「跟忠臣派的一樣」；「適時」開能力：這一隊不出任務，換掉它只會讓梅林的隊和忠臣的隊不一樣）。要位元 2、4；位元 8 不走。
 */
export const MERLIN_BASE_DOOMED_LOYAL = 16;
/**
 * 位元 32（2026-12-17 Edward「不是"跟忠臣一樣帶一個姆指" 而是 跟忠臣派的一樣 但是忠臣不派到姆指的機會跟思維要更高 這樣自然就會被刺率下降 但三藍局不會變少了」）：
 * 每一次提議，忠臣流程在梅林位置實際會派的那隊在 L 裡、不帶看得到的紅、不帶他擋下的人、過他自己的關卡、也不帶他自己的莫德雷德嫌疑人 → 照派它，
 * 不再用公開容錯（C7）、公開支持（C4）換成別的乾淨隊：坐在這個位置的忠臣不會那樣換。忠臣的隊帶看得到的紅時，會出任務的提議照舊用能力（11/25，第 2、3b 步），
 * 注定被否決的提議照位元 16；紅方兩勝照 3c。
 */
export const MERLIN_BASE_FOLLOW_LOYAL = 32;
/**
 * 位元 64（#678）：紅方兩勝（3c）時，忠臣流程的隊在梅林眼裡一樣會過任務（差不到一個百分點）→ 照派它。換成別的隊沒有比較容易過，只會和坐在這個位置的忠臣派的不一樣。
 * 他手上有證明一定會過的隊時，最後由 `keepProvenTeam` 換回去，這裡不另外管。
 */
export const MERLIN_BASE_CRITICAL_LOYAL = 64;
/** 莫德雷德一層：自己後驗 P(紅) 至少這樣的看不到的人 = 嫌疑人。 */
export const MERLIN_BASE_SUSPECT = 0.3;
/** `reasoningTrace.summary` 的標籤（`explainPlain` 的 TEAM_STEPS 照它翻白話；`explain.ts` 照它接白話）。 */
export const MERLIN_BASE_TRACE = 'merlin: loyal-view foundation, own info chooses inside it (2026-12-16)';

/** 診斷計數（不影響決策）。 */
export const merlinLoyalBaseStats = { applies: 0, flow: 0, loyal: 0, clean: 0, doomedThumb: 0, ability: 0, critical: 0, none: 0, suspectTier: 0, lSize: 0, doomedLoyal: 0, followLoyal: 0 };

export type MerlinBaseMode = 'flow' | 'loyal' | 'clean' | 'doomedThumb' | 'ability' | 'critical';

export interface MerlinBasePick {
  team: string[];
  /** 這一步之前（現行預設）的隊。 */
  from: string[];
  mode: MerlinBaseMode;
  /** 這一次是注定被否決的提議（第 1、2 局非強制、出任務的機率低於一成）。 */
  doomed: boolean;
  /** 派的隊的公開容錯是 L 裡最高的（白話才可以說「在最多種公開讀法下都乾淨」）。 */
  mostRobust: boolean;
  /** 有出過失敗的任務（公開的讀法不只一種）。 */
  hasCells: boolean;
  /** 派的隊只看公開紀錄等於鐵咬某人。 */
  teamBites: boolean;
  /** 派的隊在 L 裡（坐在這個位置只看公開紀錄的忠臣說得通）。 */
  inL: boolean;
  /** 派的隊就是忠臣流程實際會派的那隊。 */
  isLoyalPick: boolean;
  /** 忠臣走到最後一步（`teamFloor`）之前會派這一隊，最後一步改了、梅林還是派這一隊（`merlinFollowFloor`）。 */
  loyalBefore?: boolean;
  /** 位元 16：注定被否決的提議照派忠臣流程的隊，一模一樣（第 83／88 回合也不改）。 */
  exact?: boolean;
  /** `mode: 'flow'` 是哪一種：照派成功的隊（`reuse`）、順著全場帶的那根拇指（`flow`）。白話用。 */
  flowKind?: 'flow' | 'reuse';
}

export interface MerlinBaseCtx {
  /** 現行預設這一次會派的隊。 */
  cur: readonly string[];
  /** 梅林自己的關卡（邏輯閘門、湖、證明的紅）。 */
  allowed: (team: readonly string[]) => boolean;
  /** 坐在他位置、只看公開紀錄的忠臣的邏輯閘門。 */
  publicAllowed: (team: readonly string[]) => boolean;
  /** 梅林不放的人（第 54 回合擋的看得到的紅、他確定但看不到的紅、湖擋下的人）。 */
  barred: readonly string[];
  /** 坐在他位置的忠臣流程實際會派的那隊（位元 4；沒給 = 不算）。 */
  loyalPick?: () => readonly string[] | null;
  /** 第 1、2 局：坐在他位置的忠臣在這些隊裡為什麼不派這一隊（`respondLead`，RespondLead.ts；null = 派得出來；沒給或整個回 null = 不篩）。 */
  respond?: (teams: readonly (readonly string[])[]) => ((team: readonly string[]) => string | null) | null;
}

/** 這一次梅林的提議要不要走地基（位元 1 開、梅林當隊長）。強制局、紅方兩勝也走（3b、3c）。 */
export function merlinLoyalBaseApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if ((Math.round(tuning.merlinLoyalBase ?? 0) & MERLIN_BASE_TEAM) === 0) return false;
  if (obs.myRole !== 'merlin' || obs.gamePhase !== 'team_select' || obs.publicLoyalView === true) return false;
  // 十人局（和派西的 C6／`percivalFlowLeadApplies` 同一個範圍：公開忠臣視角、提議出任務的比例都是十人局量的）
  if (obs.playerCount !== 10 || (obs.allPlayerIds ?? []).length !== 10) return false;
  return (obs.seatTeam ?? obs.myTeam) === 'good';
}

/** 這一次提議注定被否決（第 1、2 局非強制、真人局出任務的比例低於一成；同 `merlinFlowFollow`、第 58 回合 P7 的範圍）。 */
export function merlinBaseDoomed(obs: PlayerObservation): boolean {
  const round = obs.currentRound ?? 1;
  const fc = obs.failCount ?? 0;
  return fc < 4 && round <= 2 && (PROPOSAL_GO_RATE[round]?.[fc] ?? 1) < 0.1;
}

/** 坐在梅林這個位置的忠臣看到的局面（同一份紀錄；沒有看得到的紅、姆指；自己湖到的照留，持湖的忠臣也知道）。 */
export function merlinSeatLoyalObs(obs: PlayerObservation): PlayerObservation {
  return { ...obs, myRole: 'loyal', myTeam: 'good', seatTeam: 'good', knownEvils: [], knownWizards: undefined, allEvilIds: undefined, publicLoyalView: false } as PlayerObservation;
}

/**
 * 忠臣最後那一步（`teamFloor`，TeamFloor.ts；#678）改了忠臣的隊時，梅林跟不跟：照舊跟（梅林派的隊＝坐在這個位置的忠臣會派的隊），
 * 只有照他自己看到的，跟過去的隊會過任務的機會不到原本那隊的八成五（忠臣關鍵局的同一個比例）時不跟、照沒有那一步時的隊。
 * 忠臣不知道的事他知道，忠臣眼中比較穩的隊可能正好帶了莫德雷德。`pick(t)` = 照開關 `t` 的忠臣流程挑出來的隊。
 */
export function merlinFollowFloor(tuning: Readonly<AgentTuning>, obs: PlayerObservation, pick: (t: Readonly<AgentTuning>) => MerlinBasePick | null): MerlinBasePick | null {
  const on = pick(tuning);
  const stake = roundStake(obs);
  if (!on || (tuning.teamFloor ?? 0) === 0 || !(stake.key || (obs.currentRound ?? 1) >= 3)) return on;
  const saved = { ...merlinLoyalBaseStats };
  const off = pick({ ...tuning, teamFloor: 0 });
  Object.assign(merlinLoyalBaseStats, saved);
  if (!off) return on;
  // 兩邊同一隊：沒有跟不跟的問題，理由照現在的流程說；忠臣之前會派這一隊的話，後面五格的那一步照樣留著。
  if (keyOf(off.team) === keyOf(on.team)) return off.isLoyalPick && !on.isLoyalPick ? { ...on, loyalBefore: true } : on;
  const own = (t: readonly string[]): number => safeChance(obs, t, stake.need, bayesOptionsOf(tuning)) ?? 0;
  if (own(on.team) >= FLOOR.loyalKey * own(off.team)) return on;
  // 不跟：忠臣現在會派別隊，所以理由不說「忠臣也會派這隊」；後面五格的那一步照樣當成忠臣的隊留著（`loyalBefore`）。
  return { ...off, mode: off.mode === 'loyal' ? 'clean' : off.mode, isLoyalPick: false, loyalBefore: off.isLoyalPick };
}

function combinations<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]): void => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i <= items.length - (k - acc.length); i++) { acc.push(items[i]); pick(i + 1, acc); acc.pop(); }
  };
  pick(0, []);
  return out;
}

const keyOf = (team: readonly string[]): string => [...team].sort().join(',');
const EPS = 1e-9;

function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

/**
 * C7 的公開讀法：每一個出過失敗牌的任務，隊上（不算我）每一個公開上有份量（P(紅) ≥ `PERCIVAL_FLOW_CELL_MIN`）的人，「失敗是他出的」算一種讀法。
 * 容錯 = 每一種讀法下這隊乾淨的機率取最小（一個假設錯了還可能對）；沒有出過失敗的任務 = 只有一種讀法，用公開的乾淨機率。
 */
export function merlinBaseCells(obs: PlayerObservation, view: LoyalPublicView): string[] {
  const me = obs.myPlayerId;
  const out = new Set<string>();
  for (const q of obs.questHistory ?? []) {
    if (!(missionFailed(q) || (q.failCount ?? 0) > 0)) continue;
    for (const id of q.team) if (id !== me && view.red(id) >= PERCIVAL_FLOW_CELL_MIN) out.add(id);
  }
  return [...out];
}

/**
 * C7 那句白話（「前面出過失敗的任務有好幾種讀法，這隊在每一種讀法下都還可能是乾淨的」）能不能說：公開讀法至少兩種、這隊的容錯（每一種讀法下乾淨的機率取最小）大於 0、
 * 而且是說得通的隊（至少兩支）裡最高的。容錯是 0 = 有一種讀法下這隊一定有紅，說了就是假的（Antigravity 審查 #615）。
 */
export function merlinBaseRobustClaim(nCells: number, robust: number, maxRobust: number, nTeams: number): boolean {
  return nCells > 1 && nTeams > 1 && robust > EPS && robust >= maxRobust - EPS;
}

export function merlinBaseRobust(view: LoyalPublicView, cells: readonly string[], team: readonly string[]): number {
  if (cells.length === 0) return view.clean(team);
  let m = Infinity;
  for (const x of cells) m = Math.min(m, view.cleanIf(team, x));
  return m;
}

interface Cand { team: string[]; key: string; p: number; thumbs: number; ok: boolean; block: PercivalPublicBlock | null; robust: number; h: number }

/**
 * 梅林以忠臣視角為地基挑隊（說明在檔頭）。不適用或算不出來 = null（照現行）。
 */
export function merlinLoyalBasePick(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, ctx: MerlinBaseCtx): MerlinBasePick | null {
  if (!merlinLoyalBaseApplies(tuning, obs) || ctx.cur.length === 0) return null;
  const bits = Math.round(tuning.merlinLoyalBase ?? 0);
  const me = obs.myPlayerId;
  const ids = obs.allPlayerIds ?? [];
  const size = ctx.cur.length;
  const round = obs.currentRound ?? 1;
  const fc = obs.failCount ?? 0;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  const seen = new Set(obs.knownEvils ?? []);
  const bar = new Set(ctx.barred);
  const doomed = merlinBaseDoomed(obs);
  const redWins = (obs.questResults ?? []).filter((r) => r === 'fail').length;
  const base = { from: [...ctx.cur], doomed, mostRobust: false, hasCells: false, teamBites: false, inL: true, isLoyalPick: false };
  merlinLoyalBaseStats.applies++;
  const noThumb = (bits & MERLIN_BASE_NO_THUMB) !== 0;
  // 忠臣流程在他位置實際會派的那隊（跑整條忠臣流程，只算一次）。
  let lpMemo: readonly string[] | null | undefined;
  const loyalPick = (): readonly string[] | null => {
    if (lpMemo === undefined) lpMemo = ctx.loyalPick ? ctx.loyalPick() : null;
    return lpMemo;
  };
  const pool = ids.filter((id) => id !== me);
  const legal = pool.length < size - 1 ? [] : combinations(pool, size - 1).map((fill) => [me, ...fill]).filter((team) => ctx.publicAllowed(team));
  // 忠臣第 1、2 局先回應上家：他派不出來的隊，梅林也不派（只有梅林派得出來 = 認得出梅林）。
  const against = (legal.length > 0 ? ctx.respond?.(legal) : null) ?? null;
  const answers = against ? (team: readonly string[]): boolean => against(team) === null : null;
  // 1b. 位元 16：注定被否決的提議照派忠臣流程的隊，一模一樣（帶幾根拇指都照派；Edward「跟忠臣派的一樣」）。
  if (doomed && !noThumb && redWins < 2 && (bits & MERLIN_BASE_DOOMED_LOYAL) !== 0 && (bits & MERLIN_BASE_DOOMED_THUMB) !== 0 && (bits & MERLIN_BASE_LOYAL_PICK) !== 0) {
    const t = loyalPick();
    if (t && t.length === size && ctx.publicAllowed(t)) {
      merlinLoyalBaseStats.doomedLoyal++;
      const thumbs = t.filter((id) => seen.has(id)).length;
      const mode: MerlinBaseMode = thumbs > 0 ? 'doomedThumb' : 'loyal';
      merlinLoyalBaseStats[mode]++;
      return { ...base, team: [...t], mode, isLoyalPick: true, exact: true };
    }
  }
  // 0. 順應局勢：照派成功的隊、順著全場帶同一根拇指（全桌都在派的隊）。
  const flowKind = !noThumb && (!answers || answers(ctx.cur)) && redWins < 2 && ctx.cur.some((id) => seen.has(id)) ? reuseOrFlowKind80(tuning as AgentTuning, obs, ctx.cur, ctx.publicAllowed) : null;
  if (flowKind !== null) {
    merlinLoyalBaseStats.flow++;
    return { ...base, team: [...ctx.cur], mode: 'flow', flowKind };
  }
  const view = publicLoyalView(tuning, obs, need);
  if (!view) { merlinLoyalBaseStats.none++; return null; }
  const salt = `${me}|${round}|${fc}|${obs.voteHistory?.length ?? 0}|mbase`;
  const mk = (team: string[]): Omit<Cand, 'block' | 'robust'> => ({
    team, key: keyOf(team), p: view.clean(team), thumbs: team.filter((id) => seen.has(id)).length,
    ok: ctx.allowed(team) && !team.some((id) => bar.has(id)), h: hash32(`${salt}|${keyOf(team)}`),
  });
  const raw = legal.map(mk);
  if (raw.length === 0) { merlinLoyalBaseStats.none++; return null; }
  // 忠臣流程實際派的那隊（可能不含梅林自己：第 3 局起照派人數已滿的成功隊）。
  let lp: Omit<Cand, 'block' | 'robust'> | null = null;
  if ((bits & MERLIN_BASE_LOYAL_PICK) !== 0 && ctx.loyalPick) {
    const t = loyalPick();
    if (t && t.length === size && ctx.publicAllowed(t)) lp = raw.find((c) => c.key === keyOf(t)) ?? mk([...t]);
  }
  const all = lp && !raw.some((c) => c.key === lp!.key) ? [...raw, lp] : raw;
  const gate = loyalViewGate(view, obs, need, all.map((c) => c.team));
  const cells = merlinBaseCells(obs, view);
  const cands: Cand[] = all.map((c) => ({ ...c, block: gate(c.team), robust: merlinBaseRobust(view, cells, c.team) }));
  const lpCand = lp ? cands.find((c) => c.key === lp!.key) ?? null : null;
  const bites = (c: Cand): boolean => c.block !== null && c.block.bites.length > 0;
  const byP = (a: Cand, b: Cand): number => (Math.abs(b.p - a.p) > EPS ? b.p - a.p : a.h - b.h);
  const done = (c: Cand, mode: MerlinBaseMode, inL: boolean, Lset: readonly Cand[]): MerlinBasePick => {
    merlinLoyalBaseStats[mode]++;
    const maxR = Lset.reduce((m, x) => Math.max(m, x.robust), -Infinity);
    return {
      ...base, team: [...c.team], mode, inL, isLoyalPick: lpCand !== null && c.key === lpCand.key, hasCells: cells.length > 1,
      mostRobust: inL && merlinBaseRobustClaim(cells.length, c.robust, maxR, Lset.length), teamBites: bites(c),
    };
  };
  // 3c. 紅方兩勝：這一局失敗就輸了，只看開不開藍（wiki-207 一）——自己的資訊最乾淨、不帶看得到的紅的隊。
  if (redWins >= 2) {
    const ownOpts = bayesOptionsOf(tuning);
    const clean = cands.filter((c) => c.thumbs === 0 && c.ok);
    if (clean.length === 0) { merlinLoyalBaseStats.none++; return null; }
    if ((bits & MERLIN_BASE_CRITICAL_LOYAL) !== 0 && lpCand && clean.some((c) => c.key === lpCand.key)) {
      const pass = (c: Cand): number => safeChance(obs, c.team, need, ownOpts) ?? 0;
      const best = Math.max(...clean.map(pass));
      if (pass(lpCand) >= best - 0.01) return done(lpCand, 'loyal', false, []);
    }
    const own = new Map(clean.map((c) => [c.key, bayesTeamClean(obs, c.team, ownOpts) ?? 0] as const));
    // 同分（例：第 4 局要兩張失敗、每一支不帶看得到的紅的隊都一定過）時先不鐵咬，再照公開排名。
    clean.sort((a, b) => (Math.abs(own.get(b.key)! - own.get(a.key)!) > EPS ? own.get(b.key)! - own.get(a.key)! : (Number(bites(a)) - Number(bites(b))) || byP(a, b)));
    return done(clean[0], 'critical', false, []);
  }
  // 1. L：只看公開紀錄的忠臣說得通的隊（不用梅林自己的資訊）。
  const r = Math.min(Math.max(tuning.merlinLoyalBaseR || 0.7, 0), 1); // 0 = 0.7
  const answered = answers ? cands.filter((c) => answers(c.team)) : cands;
  const pubMax = answered.reduce((m, c) => Math.max(m, c.p), 0);
  const L = answered.filter((c) => !bites(c) && (c.p >= r * pubMax - 1e-12 || (lpCand !== null && c.key === lpCand.key)));
  merlinLoyalBaseStats.lSize += L.length;
  // 2. 自己的資訊只在 L 裡挑。
  const Lclean = L.filter((c) => c.thumbs === 0 && c.ok);
  if (Lclean.length > 0) {
    // a. 莫德雷德一層：不帶自己的嫌疑人的隊優先。
    const share = bayesRedShare(obs, bayesOptionsOf(tuning));
    const suspects = new Set(ids.filter((id) => id !== me && !seen.has(id) && (share.get(id) ?? 0) >= MERLIN_BASE_SUSPECT));
    const free = suspects.size > 0 ? Lclean.filter((c) => !c.team.some((id) => suspects.has(id))) : Lclean;
    const tier = free.length > 0 ? free : Lclean;
    // 位元 32：忠臣的隊本身就乾淨（沒有看得到的紅、擋下的人；有不帶自己嫌疑人的乾淨隊時也不帶嫌疑人）→ 照派，不再照 C7／C4 換成別的乾淨隊
    // （梅林派的隊＝坐在這個位置的忠臣會派的隊）。每一支乾淨的隊都帶嫌疑人時，忠臣的隊照樣可以派（Gemini 審查 2026-12-18）。
    if ((bits & MERLIN_BASE_FOLLOW_LOYAL) !== 0 && lpCand && tier.some((c) => c.key === lpCand.key)) {
      merlinLoyalBaseStats.followLoyal++;
      return done(lpCand, 'loyal', true, L);
    }
    if (tier !== Lclean && tier.length < Lclean.length) merlinLoyalBaseStats.suspectTier++;
    // b. C7：容錯在最高的 15% 以內。
    const maxR = tier.reduce((m, c) => Math.max(m, c.robust), -Infinity);
    const band = tier.filter((c) => c.robust >= maxR * (1 - PERCIVAL_FLOW_ROBUST_TOL) - EPS);
    // c. 忠臣流程實際派的那隊在裡面 → 派它。
    if (lpCand && band.some((c) => c.key === lpCand.key)) return done(lpCand, 'loyal', true, L);
    // d. C4：公開紀錄支持最多；再和忠臣的隊（沒有就現行的隊）差最少人；最後固定雜湊。
    const anchor = new Set(lpCand ? lpCand.team : ctx.cur);
    const sup = new Map(band.map((c) => [c.key, percivalPublicSupportScore(obs, c.team)] as const));
    const near = (c: Cand): number => c.team.filter((id) => anchor.has(id)).length;
    band.sort((a, b) => (sup.get(b.key)! - sup.get(a.key)!) || (near(b) - near(a)) || (Math.abs(b.robust - a.robust) > EPS ? b.robust - a.robust : 0) || byP(a, b));
    return done(band[0], 'clean', true, L);
  }
  // 3a. 注定被否決的提議：照忠臣視角派，L 裡剛好帶一根拇指的隊（不出任務，免費的掩護；11/20）。從不帶兩根以上。
  if (doomed && !noThumb && (bits & MERLIN_BASE_DOOMED_THUMB) !== 0) {
    const one = L.filter((c) => c.thumbs === 1 && !c.team.some((id) => bar.has(id)));
    if (one.length > 0) {
      const pick = lpCand && one.some((c) => c.key === lpCand.key) ? lpCand : [...one].sort(byP)[0];
      return done(pick, 'doomedThumb', true, L);
    }
  }
  // 3b. 會出任務的提議（含強制局）：用能力、改最少——L 裡最好的那隊，只換掉看得到的紅和擋下的人。
  const top = lpCand && L.some((c) => c.key === lpCand.key) ? lpCand : [...L].sort(byP)[0];
  if (top) {
    const keep = top.team.filter((id) => !seen.has(id) && !bar.has(id));
    const k = top.team.length - keep.length;
    const repl = ids.filter((id) => !top.team.includes(id) && !seen.has(id) && !bar.has(id));
    const swapped: Cand[] = [];
    if (k > 0 && repl.length >= k) {
      for (const fill of combinations(repl, k)) {
        const team = [...keep, ...fill];
        if (!ctx.publicAllowed(team)) continue;
        const c0 = mk(team);
        if (!c0.ok) continue;
        const c: Cand = { ...c0, block: gate(team), robust: merlinBaseRobust(view, cells, team) };
        if (!bites(c)) swapped.push(c);
      }
    }
    // 隊長自己在隊上的優先（L 最好的那隊可能是照派人數已滿、沒有他的成功隊）。
    const hasMe = (c: Cand): number => (c.team.includes(me) ? 1 : 0);
    if (against) {
      // 換完還要是忠臣回應得出來的隊，和 L 最好的那隊差最少人。忠臣派得出來的隊全都帶看得到的紅時（11/25：用能力避開），至少不照派。
      const near = (c: Cand): number => c.team.filter((id) => top.team.includes(id)).length;
      const free = cands.filter((c) => c.thumbs === 0 && c.ok && !bites(c));
      const groups = [swapped, free].map((g) => g.filter((c) => against(c.team) === null))
        .concat([swapped, free].map((g) => g.filter((c) => against(c.team) !== 'copy')));
      const g = groups.find((x) => x.length > 0);
      if (g) return done([...g].sort((a, b) => (hasMe(b) - hasMe(a)) || (near(b) - near(a)) || byP(a, b))[0], 'ability', false, L);
    }
    if (swapped.length > 0) return done([...swapped].sort((a, b) => (hasMe(b) - hasMe(a)) || byP(a, b))[0], 'ability', false, L);
  }
  // 最後才是全部不帶看得到的紅的隊裡公開最乾淨的（先不鐵咬）。
  const clean = cands.filter((c) => c.thumbs === 0 && c.ok);
  const last = clean.filter((c) => !bites(c)).sort(byP)[0] ?? clean.sort(byP)[0];
  if (!last) { merlinLoyalBaseStats.none++; return null; }
  return done(last, 'ability', false, L);
}

// ── 白話（覆盤的寫法：只寫公開紀錄的邏輯，不寫機率、不寫只有梅林知道的事） ──

function seatsText(obs: PlayerObservation, list: readonly string[]): string {
  if (list.length === 0) return '沒有人';
  const ds = list.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((x, y) => x - y).map((n) => (n === 10 ? 0 : n));
  return `${ds.join('、')}家`;
}
function teamDigits(obs: PlayerObservation, team: readonly string[]): string {
  return team.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((x, y) => x - y).map((n) => (n === 10 ? 0 : n)).join('');
}

/** 公開紀錄裡隊上的人支持過彼此的動作，最多三條。 */
const supportText = (obs: PlayerObservation, team: readonly string[]): string => publicSupportTexts(obs, percivalPublicSupport(obs, team)).slice(0, 3).join('，');

/** 梅林這一手的白話（給人看的理由）：只寫公開紀錄推得出來的事，從不寫他看得到誰、不寫機率。 */
export function merlinLoyalBasePlain(obs: PlayerObservation, p: MerlinBasePick): string {
  const team = `派${teamDigits(obs, p.team)}`;
  const sup = supportText(obs, p.team);
  const supPart = sup ? `：公開紀錄支持這隊：${sup}` : '';
  const robust = p.mostRobust && p.hasCells ? '；前面出過失敗的任務有好幾種讀法，這隊在每一種讀法下都還可能是乾淨的（一個假設錯了也還可能對）' : '';
  // 整局的第一次提議還沒有紀錄可以讀，忠臣自己也是在幾隊裡隨手挑一隊：只能說他派得出這隊，不能說他就會派這隊。
  const first = (obs.voteHistory ?? []).length === 0;
  switch (p.mode) {
    case 'flow': {
      const results = obs.questResults ?? [];
      // 照派：隊裡有一整支已經成功的任務隊。人數變多的局是那一隊再補人（3+1／4+1），不是整隊相同（#616 第 5 點）；最近的成功隊先比。
      // 順著全場帶的拇指派的隊也可能剛好包住一整支成功的隊：那不是照派，看決策走的是哪一種（`flowKind`）。
      const reused = p.flowKind !== 'reuse' ? undefined : [...(obs.questHistory ?? [])].reverse().find((q) => results[q.round - 1] === 'success' && q.team.every((id) => p.team.includes(id)));
      if (!reused) return `${team}${supPart}；順著這一局前面的提議派，坐在這個位置的忠臣這樣派也說得通`;
      const added = p.team.filter((id) => !reused.team.includes(id));
      return `${team}；照派第${reused.round}局成功的${teamDigits(obs, reused.team)}${added.length > 0 ? `、再補${seatsText(obs, added)}` : ''}，坐在這個位置的忠臣這樣派也說得通`;
    }
    case 'loyal':
      return `${team}${supPart}；坐在這個位置、只看公開紀錄的忠臣${first ? '也派得出' : '也會派'}這隊${robust}`;
    case 'clean':
      return `${team}${supPart}；只看公開紀錄這隊說得通${p.teamBites ? '' : '，沒有鐵咬任何人'}${robust}`;
    case 'doomedThumb':
      return `${team}${supPart}；這一次提議多半不會出任務，就照坐在這個位置、只看公開紀錄的忠臣${first ? '派得出' : '會派'}的隊派`;
    case 'critical':
      return `${team}${supPart}；${{ winNow: '好人已經兩勝，這是強制局，過了就拿下任務', forced: '這是強制局，派了就一定出任務', lost: '紅方已經兩勝，這一局任務失敗就輸了' }[forcedStake(obs) ?? 'lost']}，只看這隊能不能過`;
    case 'ability':
    default:
      // 一定給理由（#616 第 4 點：沒有公開支持、隊又鐵咬時原本只剩「派XXXX」）。不照派是用了它自己的資訊：照實說原因不在公開紀錄裡，不寫它換掉誰、看到誰。
      return `${team}${supPart}；坐在這個位置、只看公開紀錄的忠臣說得通的隊這次都不照派（原因不在公開紀錄裡），改派的人選照公開紀錄挑${p.teamBites ? '' : '，這隊沒有鐵咬任何人'}`;
  }
}
