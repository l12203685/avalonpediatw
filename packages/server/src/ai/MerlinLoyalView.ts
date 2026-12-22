/**
 * 2026-12-16 梅林忠臣視角（`AgentTuning.merlinLoyalView`；原話與量測見 `docs/ai/PERCIVAL_CALIBRATION.md`〈2026-12-16 梅林忠臣視角〉）。
 *
 * Edward 的裁定（座位照記，原話）：
 *   M0（2026-11-25）「梅林學忠臣的意思是 在忠臣資訊視角內 可以派出的全沒拇指組合 但如果只用忠臣資訊一定會派到拇指 那當然還是用能力避開」
 *   M1（2026-12-15，講 #606 派西派 5678）「梅林有打開忠臣視角嗎 還是梅林只是自顧自地派 / 6忠臣怎麼可能鐵咬3 那6派5678當然不被其他忠臣信啊」
 *   M2（派西第六輪 C6，#609）每一隊都要是坐在這個位置、只看公開資訊的忠臣派得出來的隊，別的忠臣才會投。
 *   M3（2026-12-15）「極化的決策 又是正確的 要馬剛好賭對 要馬你就是能力者 你知道正確的決策是什麼 / 所以才會說 盡可能平滑 容錯率高
 *       (假設錯誤或過程錯誤但結果可能還是對的)」——梅林派出極化又正確的隊，等於把自己交給刺客。
 *
 * 梅林當隊長時（位元 1）：
 *   1. 列出所有不帶他看得到的紅的隊（莫德雷德他看不到，照常）。
 *   2. 用派西的 C6（`loyalViewGate`）擋掉坐在他位置、只看公開資訊的忠臣派不出來的隊：鐵咬（帶了失敗任務隊上的人、留下的剛好放得下失敗，
 *      公開資訊不支持）、公開視角太髒。
 *   3. 派得出來的隊裡挑公開視角最乾淨的（不是只有靠能力才說得通的隊）。白話只有在這隊的公開容錯真的最高時才說「每一種讀法下都還可能乾淨」。
 *   2026-12-16 起梅林的預設改成 `MerlinLoyalBase.ts`（忠臣視角當地基）；這一步只在 `merlinLoyalBase=0` 時還會跑。
 *      位元 2：分數差 15% 以內時選公開紀錄支持最多的隊（派西的 C4，`percivalExplainBreak`）。
 *   4. 派得出來的隊全都帶看得到的紅 → 用能力避開（M0 後半）：不帶看得到的紅、公開視角最乾淨的那支（最不暴露）。
 *   現行那一支本來就不帶看得到的紅、又派得出來 → 照舊（不換）。
 *   照派成功的隊、順著全場帶同一根拇指（站長 2026-11-09、11-10 允許，`reuseOrFlow80`）照舊；強制局（不用投票）、紅方兩勝的關鍵局
 *   （只看開不開藍，wiki-207 一）不走。門檻內的派拇指（第 83 回合，站長 11/26）接在後面照舊。
 *   照舊留下的隊帶看得到的紅、交給第 80 回合（`merlinLoyalFree80`）換掉時，換上的隊也照上面 2、4 的次序擋（`merlinLoyalViewAllowed80`，#612）。
 * 依據：〈梅林〉（wiki-175）「資訊要能用一般玩家的視角解釋：每一張派票都要有『沒看到拇指的人也說得通』的理由；越解釋不了，越容易被刺」、
 *   〈梅林如何讓內建資訊和忠臣視角同步〉「先透過忠臣視角找出合理的故事線……配合內建視角，選出最能符合忠臣視角的故事線」；
 *   〈每個角色怎麼用私有資訊〉（wiki-226）五「派的隊要在公開資訊裡說得通（忠臣做得出來）」。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import {
  loyalViewGate, percivalExplainBreak, percivalPublicSupport, percivalPublicSupportScore, publicLoyalView,
  type LoyalPublicView, type PercivalPublicBlock, type PercivalPublicSupport, type PercivalScored,
} from './PercivalFlowLead';
import { reuseOrFlow80 } from './Round80';
import { merlinBaseCells, merlinBaseRobust, merlinBaseRobustClaim } from './MerlinLoyalBase';

/** 位元 1：梅林派隊照忠臣視角（M0／M2／M3）。 */
export const MERLIN_LV_TEAM = 1;
/** 位元 2：分數差 `PERCIVAL_FLOW_EXPLAIN_TOL` 以內時選公開紀錄支持最多的隊（派西的 C4）。 */
export const MERLIN_LV_EXPLAIN = 2;
/**
 * 位元 4：現行的隊帶了看得到的紅（第 58 回合 P7「逼不得已照公開視角派拇指」、照派、順著派）時照舊，只處理現行的隊不帶看得到的紅、
 * 卻只看公開資訊派不出來的時候（C6）。百科〈梅林〉（wiki-175）〈不得已的派拇指〉「用忠臣視角派票時不能不派的拇指」。
 */
export const MERLIN_LV_KEEP_THUMB = 4;
/**
 * 位元 8：只擋鐵咬（M1：「6忠臣怎麼可能鐵咬3」）。現行的隊不帶看得到的紅、只是公開視角偏髒（C6 的下限）時照舊。
 */
export const MERLIN_LV_BITE_ONLY = 8;
/**
 * 位元 16：嚴格 C7（M3）。現行的隊就算派得出來、不帶看得到的紅，也重挑派得出來的隊裡公開最乾淨的那支（同分現行的先）；
 * 能力避開時也一樣，在不鐵咬的乾淨隊裡重挑公開最乾淨的。沒開 = 現行的隊過關就照舊（現行的預設 `merlinLoyalStyle` 本來就挑公開最乾淨的）。
 */
export const MERLIN_LV_STRICT_C7 = 16;
/**
 * 位元 32：第 80 回合（`merlinLoyalFree80`）接手換掉這一步照舊留下的隊時，換上的隊照舊不過 C6（#612 之前的行為，可能換成鐵咬隊；量測對照用）。
 * 沒開 = 也要過（`merlinLoyalViewAllowed80`）。
 */
export const MERLIN_LV_UNGATED_80 = 32;
/** `reasoningTrace.summary` 的標籤（`explainPlain` 的 TEAM_STEPS 照它翻白話）。 */
export const MERLIN_LV_TRACE = 'merlin: a team the loyal of his seat could justify (2026-12-16 loyal view)';

/** 診斷計數（不影響決策）。 */
export const merlinLoyalViewStats = { applies: 0, kept: 0, toLoyal: 0, fromGated: 0, fromBite: 0, fromThumb: 0, ability: 0, explain: 0 };

/** 這一次梅林的提議要不要走（位元 1 開、梅林當隊長、不是強制局、紅方還沒兩勝）。 */
export function merlinLoyalViewApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if ((Math.round(tuning.merlinLoyalView ?? 0) & MERLIN_LV_TEAM) === 0) return false;
  if (obs.myRole !== 'merlin' || obs.gamePhase !== 'team_select' || obs.publicLoyalView === true) return false;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good') return false;
  // 強制局不用投票（可派性沒有意義）；紅方兩勝的關鍵局只看開不開藍（wiki-207 一「這一局開紅，遊戲就結束了，梅林藏得再好也沒有用」）。
  if ((obs.failCount ?? 0) >= 4) return false;
  return (obs.questResults ?? []).filter((r) => r === 'fail').length < 2;
}

export interface MerlinLoyalViewPick {
  /** 要派的隊。 */
  team: string[];
  /** 這一步之前（現行預設）的隊。 */
  from: string[];
  /** kept = 現行的隊就派得出來又乾淨；loyal = 換成派得出來、不帶看得到的紅的隊；ability = 派得出來的隊全都帶看得到的紅，用能力避開。 */
  mode: 'kept' | 'loyal' | 'ability';
  /** 現行的隊帶了看得到的紅（換隊的原因之一；說明裡不寫）。 */
  fromThumb: boolean;
  /** 現行的隊只看公開資訊派不出來（C6）。 */
  fromBlock: PercivalPublicBlock | null;
  /** 不帶看得到的紅、公開分數最高、卻被 C6 擋掉的隊（像 5678 這種只有知道隱藏身分才說得通的隊）。 */
  gatedOut: PercivalPublicBlock | null;
  /** 位元 2 換隊前的隊（沒換 = null）。 */
  explainedFor: string[] | null;
  /** 能力避開時，公開最乾淨的那隊帶到的、他看得到的紅（診斷用；白話從不寫）。 */
  avoided: string[];
  /** 派的隊只看公開紀錄等於鐵咬某人（C6 的鐵咬；白話不說「沒有鐵咬」）。 */
  teamBites: boolean;
  /**
   * 派的隊的公開容錯（每一種「失敗是誰出的」的公開讀法下乾淨的機率取最小，`MerlinLoyalBase.merlinBaseRobust`）是派得出來的乾淨隊裡最高的，
   * 而且有出過失敗的任務（讀法不只一種）。白話只有這時才說「在最多種公開讀法下都乾淨」（#611 審查：說了就要是真的）。
   */
  mostRobust: boolean;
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

/** C6 的參考集合與判斷：這一次能派的隊（含自己、過公開閘門）。只用公開資訊：所有隊都算，不先拿掉梅林私下排除的人（barred 只套在梅林自己挑的隊上）。沒有隊可派 = null。 */
function publicCandidates(
  view: LoyalPublicView,
  obs: PlayerObservation,
  need: number,
  size: number,
  publicAllowed: (team: readonly string[]) => boolean,
): { cands: string[][]; gate: (team: readonly string[]) => PercivalPublicBlock | null } | null {
  const me = obs.myPlayerId;
  const pool = (obs.allPlayerIds ?? []).filter((id) => id !== me);
  if (pool.length < size - 1) return null;
  const cands = combinations(pool, size - 1).map((fill) => [me, ...fill]).filter((team) => publicAllowed(team));
  if (cands.length === 0) return null;
  return { cands, gate: loyalViewGate(view, obs, need, cands) };
}

/**
 * 第 80 回合（`Round80.loyalFree80Team`）換掉這一步照舊留下的隊時用的關卡（#612）：`allowed` 再加上和 `merlinLoyalViewPick` 同一個次序——
 * 有過得了 C6 的乾淨隊就只留那些；沒有 → 用能力避開（M0 後半），先不鐵咬；全都鐵咬才不管。只決定換上哪一支乾淨隊；要不要換，照第 80 回合自己的規則。
 * 位元 32、這一次提議不走忠臣視角、算不出來 = `allowed` 本身。
 */
export function merlinLoyalViewAllowed80(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  size: number,
  allowed: (team: readonly string[]) => boolean,
  publicAllowed: (team: readonly string[]) => boolean,
  barred: readonly string[],
): (team: readonly string[]) => boolean {
  const bits = Math.round(tuning.merlinLoyalView ?? 0);
  if ((bits & MERLIN_LV_UNGATED_80) !== 0 || !merlinLoyalViewApplies(tuning, obs)) return allowed;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[(obs.currentRound ?? 1) - 1] ?? 1;
  const view = publicLoyalView(tuning, obs, need);
  const ref = view ? publicCandidates(view, obs, need, size, publicAllowed) : null;
  if (!ref) return allowed;
  const off = new Set([...(obs.knownEvils ?? []), ...barred]);
  const clean = ref.cands.filter((t) => !t.some((id) => off.has(id)) && allowed(t)).map((t) => ref.gate(t));
  const justified = (b: PercivalPublicBlock | null): boolean => b === null;
  const noBite = (b: PercivalPublicBlock | null): boolean => b === null || b.bites.length === 0;
  const pass = ((bits & MERLIN_LV_BITE_ONLY) !== 0 ? [noBite] : [justified, noBite]).find((f) => clean.some(f));
  return pass ? (team) => allowed(team) && pass(ref.gate(team)) : allowed;
}

/**
 * 梅林照忠臣視角挑隊。`cur` = 現行預設這一次會派的隊；`allowed` = 梅林自己的關卡（邏輯閘門、湖、證明的紅）；`publicAllowed` = 坐在他位置、
 * 只看公開紀錄的忠臣的邏輯閘門；`barred` = 梅林不放的人（出過失敗任務的看得到的紅、他確定但看不到的紅、湖擋下的人）。不適用或算不出來 = null。
 */
export function merlinLoyalViewPick(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  cur: readonly string[],
  allowed: (team: readonly string[]) => boolean,
  publicAllowed: (team: readonly string[]) => boolean,
  barred: readonly string[],
): MerlinLoyalViewPick | null {
  if (!merlinLoyalViewApplies(tuning, obs) || cur.length === 0) return null;
  const size = cur.length;
  const round = obs.currentRound ?? 1;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  const view = publicLoyalView(tuning, obs, need);
  if (!view) return null;
  const seen = new Set(obs.knownEvils ?? []);
  const curThumb = cur.some((id) => seen.has(id));
  const base = { from: [...cur], fromThumb: curThumb, gatedOut: null, explainedFor: null, avoided: [] as string[], teamBites: false, mostRobust: false };
  // 站長允許的兩種帶拇指（照派成功的隊、順著全場帶同一根拇指）照舊。
  const keepThumb = (Math.round(tuning.merlinLoyalView ?? 0) & MERLIN_LV_KEEP_THUMB) !== 0;
  if (curThumb && (keepThumb || reuseOrFlow80(tuning as AgentTuning, obs, cur, publicAllowed))) return { ...base, team: [...cur], mode: 'kept', fromBlock: null };
  const ref = publicCandidates(view, obs, need, size, publicAllowed);
  if (!ref) return null;
  const { cands, gate } = ref;
  const bar = new Set(barred);
  type Cand = { team: string[]; p: number; thumbs: number; block: PercivalPublicBlock | null; ok: boolean };
  const scored: Cand[] = cands.map((team) => ({ team, p: view.clean(team), thumbs: team.filter((id) => seen.has(id)).length, block: gate(team), ok: allowed(team) && !team.some((id) => bar.has(id)) }));
  const curKey = keyOf(cur);
  // 同分：現行的隊先（少換），再照隊伍字串（不用亂數，解釋重播一定同一隊）。
  const better = (a: { team: readonly string[]; p: number }, b: { team: readonly string[]; p: number }): boolean => {
    if (a.p > b.p + EPS) return true;
    if (a.p < b.p - EPS) return false;
    const ka = keyOf(a.team);
    const kb = keyOf(b.team);
    if ((ka === curKey) !== (kb === curKey)) return ka === curKey;
    return ka < kb;
  };
  const argmax = (xs: readonly Cand[]): Cand | null => xs.reduce<Cand | null>((m, x) => (m === null || better(x, m) ? x : m), null);
  const fromBlock = gate(cur);
  merlinLoyalViewStats.applies++;
  const cleanAll = scored.filter((c) => c.thumbs === 0 && c.ok);
  const topClean = argmax(cleanAll);
  // 現行那一支不帶看得到的紅、只看公開資訊也派得出來 → 照舊。
  const biteOnly = (Math.round(tuning.merlinLoyalView ?? 0) & MERLIN_LV_BITE_ONLY) !== 0;
  const strict = (Math.round(tuning.merlinLoyalView ?? 0) & MERLIN_LV_STRICT_C7) !== 0;
  if (!strict && !curThumb && (fromBlock === null || (biteOnly && fromBlock.bites.length === 0)) && publicAllowed(cur) && allowed(cur)) {
    merlinLoyalViewStats.kept++;
    return { ...base, team: [...cur], mode: 'kept', fromBlock: null };
  }
  const loyal = cleanAll.filter((c) => c.block === null);
  const gatedOut = topClean && topClean.block && topClean.block.bites.length > 0 ? topClean.block : null;
  if (loyal.length > 0) {
    let pick = argmax(loyal)!;
    let explainedFor: string[] | null = null;
    if ((Math.round(tuning.merlinLoyalView ?? 0) & MERLIN_LV_EXPLAIN) !== 0) {
      const asScored = (c: Cand): PercivalScored => ({ team: c.team, kind: 'smooth', clean: [c.p, c.p], whole: c.p, bonus: 1, score: c.p, fromCommon: false });
      const pool2 = loyal.map(asScored);
      const chosen = pool2[loyal.indexOf(pick)];
      const b = percivalExplainBreak(chosen, pool2, (t) => percivalPublicSupportScore(obs, t), [], (x, y) => better({ team: x.team, p: x.score }, { team: y.team, p: y.score }));
      if (b !== chosen) {
        explainedFor = [...pick.team];
        pick = loyal[pool2.indexOf(b)];
        merlinLoyalViewStats.explain++;
      }
    }
    merlinLoyalViewStats.toLoyal++;
    if (curThumb) merlinLoyalViewStats.fromThumb++;
    if (fromBlock) merlinLoyalViewStats.fromGated++;
    if (fromBlock && fromBlock.bites.length > 0) merlinLoyalViewStats.fromBite++;
    const cells = merlinBaseCells(obs, view);
    const rob = (t: readonly string[]): number => merlinBaseRobust(view, cells, t);
    const maxR = loyal.reduce((m, c) => Math.max(m, rob(c.team)), -Infinity);
    const mostRobust = merlinBaseRobustClaim(cells.length, rob(pick.team), maxR, loyal.length);
    return { ...base, team: [...pick.team], mode: 'loyal', fromBlock, gatedOut: gatedOut && keyOf(gatedOut.team) !== keyOf(pick.team) ? gatedOut : null, explainedFor, mostRobust };
  }
  // 派得出來的隊全都帶看得到的紅：用能力避開（M0 後半）。現行的隊已經不帶看得到的紅、過他的關卡 → 照舊（現行的排序本來就是公開最乾淨）；
  // 不然換成不帶看得到的紅、公開最乾淨的那支（最不暴露）。
  // 鐵咬的隊最暴露（只有知道誰是紅才咬得下去）：先在不鐵咬的乾淨隊裡挑，全都鐵咬才不管。
  const pubTop = argmax(scored.filter((c) => c.block === null)) ?? argmax(scored);
  const avoided = pubTop ? pubTop.team.filter((id) => seen.has(id)) : [];
  const bites = (b: PercivalPublicBlock | null): boolean => b !== null && b.bites.length > 0;
  if (!strict && !curThumb && allowed(cur) && !bites(fromBlock)) { merlinLoyalViewStats.ability++; return { ...base, team: [...cur], mode: 'ability', fromBlock, avoided }; }
  const least = argmax(cleanAll.filter((c) => !bites(c.block))) ?? topClean;
  if (!least) return { ...base, team: [...cur], mode: 'kept', fromBlock, teamBites: bites(fromBlock) };
  merlinLoyalViewStats.ability++;
  return { ...base, team: [...least.team], mode: 'ability', fromBlock, avoided, teamBites: bites(least.block) };
}

/** 現行的隊換成 `merlinLoyalViewPick` 的隊（沒換 = `cur` 本身）。 */
export function merlinLoyalViewTeam(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  cur: readonly string[],
  allowed: (team: readonly string[]) => boolean,
  publicAllowed: (team: readonly string[]) => boolean,
  barred: readonly string[],
): readonly string[] {
  const p = merlinLoyalViewPick(tuning, obs, cur, allowed, publicAllowed, barred);
  if (!p || keyOf(p.team) === keyOf(cur)) return cur;
  return p.team;
}

// ── 白話（覆盤的寫法：只寫公開紀錄的邏輯，不寫機率、不寫只有梅林知道的事） ──

function seatNo(obs: PlayerObservation, id: string): number {
  const n = obs.allPlayerIds.indexOf(id) + 1;
  return n === 10 ? 0 : n;
}
function seatsText(obs: PlayerObservation, list: readonly string[]): string {
  if (list.length === 0) return '沒有人';
  const ds = list.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((x, y) => x - y).map((n) => (n === 10 ? 0 : n));
  return `${ds.join('、')}家`;
}
function teamDigits(obs: PlayerObservation, team: readonly string[]): string {
  return team.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((x, y) => x - y).map((n) => (n === 10 ? 0 : n)).join('');
}

/** 公開紀錄裡隊上的人支持過彼此的動作（派過、外白過、一起過了沒有失敗的任務），最多三條。 */
function supportText(obs: PlayerObservation, team: readonly string[]): string {
  const acts = percivalPublicSupport(obs, team).map((s: PercivalPublicSupport) => (s.passed
    ? `${seatNo(obs, s.seat)}家和${seatsText(obs, s.with)}一起過了第${s.round}局的${teamDigits(obs, s.team)}`
    : `${seatNo(obs, s.seat)}家${s.led ? '派過' : '外白過'}${s.round}-${s.attempt}的${teamDigits(obs, s.team)}`));
  return [...new Set(acts)].slice(0, 3).join('、');
}

/** C6 擋掉的隊為什麼派不出來（公開邏輯）。 */
function blockText(obs: PlayerObservation, g: PercivalPublicBlock): string {
  if (g.bites.length > 0) {
    const b = g.bites[0];
    return `${teamDigits(obs, b.mission)}出過失敗，隊上至少有一個紅方；只看公開紀錄分不出${seatsText(obs, b.took)}和${seatsText(obs, b.left)}誰是紅方，帶${seatsText(obs, b.took)}、不帶${seatsText(obs, b.left)}等於鐵咬${seatsText(obs, b.left)}，別的忠臣不會信，所以不派${teamDigits(obs, g.team)}這種隊`;
  }
  return `${teamDigits(obs, g.team)}只看公開紀錄太髒，別的忠臣不會投，所以不派`;
}

/** 梅林這一手的白話（給人看的理由）：只寫公開紀錄推得出來的事，從不寫他看得到誰。 */
export function merlinLoyalViewPlain(obs: PlayerObservation, p: MerlinLoyalViewPick): string {
  const parts: string[] = [];
  const team = `派${seatsText(obs, p.team)}`;
  const block = p.fromBlock ?? p.gatedOut;
  if (block && block.bites.length > 0) parts.push(blockText(obs, block));
  else if (p.fromBlock && p.mode === 'loyal') parts.push(blockText(obs, p.fromBlock));
  const sup = supportText(obs, p.team);
  // 能力避開、照舊：不說「只看公開紀錄也派得出來」（不一定成立），也不寫為什麼不帶誰（那是他看得到的）。只寫公開紀錄支持這隊的地方、不鐵咬。
  if (p.mode !== 'loyal') {
    parts.push(`${team}${sup ? `：${sup}` : ''}${p.teamBites || p.mode === 'kept' ? '' : '；這隊沒有鐵咬任何人'}`);
    return parts.join('；');
  }
  const explained = p.explainedFor ? `（${teamDigits(obs, p.explainedFor)}也差不多乾淨，但公開紀錄比較支持這隊）` : '';
  const robust = p.mostRobust ? '，而且前面出過失敗的任務有好幾種讀法，它在每一種讀法下都還可能是乾淨的（一個假設錯了也還可能是對的）' : '';
  parts.push(`${team}${sup ? `：${sup}` : ''}；坐在這個位置、只看公開紀錄的忠臣也派得出這隊${robust}${explained}`);
  return parts.join('；');
}
