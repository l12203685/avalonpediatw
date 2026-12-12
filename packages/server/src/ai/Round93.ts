/**
 * 第 93 回合（練習局回饋 12/2：座位順序／反應、鐵咬、基本錯誤、照派；引擎層）。
 *
 * 回饋的整體印象（站長＋一位強的玩家，和機器人打了很多場練習局）：機器人好像不管自己坐在哪、不看同一局前面的人派了什麼投了什麼；
 * 第 2 局起每一家派的隊都差不多；站長覺得紅方的問題更大——大家想的都一樣，藍方等於多了紅方的視野。
 * 鐵咬（上一局 1 張失敗的隊留下 |T|−1 人、只咬一個）機器人當成很正常，真人只有被逼或刻意傳資訊時才做；站長：隊上和隊外的視角不能一樣。
 *
 * 量測（`scripts/feedback93.py`，表在 `docs/ai/gap/r93/`）：鐵咬 機器人 33.9%、兩邊都強的真人 14.6%（前半 17.1／後半 12.4%）；
 * 分隊長在不在 T 裡：忠臣／派西在 T 裡 49.6% 對 29.3%、不在 T 裡 27.5% 對 13.5%；紅方在 T 裡 57.3% 對 10.3%、不在 T 裡 29.6% 對 9.4%。
 * 紅方隊長（第 2 局起）和同一局前面某一隊完全一樣 17.4% 對 11.1%、和上一隊 Jaccard 0.53 對 0.40、幾乎不讀上一隊的票（隊外贊成 − 隊外反對
 * −0.03 對 −0.15）；藍方隊長讀票的幅度和真人差不多或更大，不缺。
 *
 * 開關（全部預設 0＝關；關著時對局逐一相同）：
 * - `ironBite93`（位元）：1 = 忠臣／派西隊長、2 = 紅方隊長。第 2 局起、非強制、上一局的任務剛好 1 張失敗（隊 T）、正式流程的隊留下 T 裡
 *   剛好 |T|−1 人（鐵咬）→ 照「真人比例 ÷ 機器人比例」保留（座位＋局面雜湊，固定、不用亂數；隊長在 T 裡／不在 T 裡分開：`BITE_KEEP_93`），
 *   其他時候改派不是鐵咬的隊：藍方用自己的後驗挑最乾淨的（乾淨機率 ≥ `BITE_BAND_93` × 原本那一隊才換），
 *   紅方用公開視角（坐在自己位置的忠臣）挑最乾淨、而且隊上自己認得的紅人數和原本一樣的隊。硬規則照舊（`allowed`）。
 * - `redSpread93` = δ（0 關）：紅方隊長第 2 局起非強制，正式流程的隊和同一局前面某一隊幾乎一樣（Jaccard ≥ `SPREAD_HI_93`）→ 在
 *   公開視角乾淨機率 ≥ δ × 原本那一隊、隊上自己認得的紅人數一樣、沒有被派過的隊裡，挑和前面的提議重疊最少的（紅方分散，不跟著收斂；
 *   公開視角的後驗本身讀前面的提議與票，所以也順便讀票）。同分比乾淨機率，再比固定雜湊。
 * - `exactCopy93` = δ（0 關；站長 2026-12-02 的裁定，這裡是轉述）：「完全照派」= 上一隊扣掉上一個隊長、換成自己，其他人完全一樣
 *   （例：1 家派 1AB、2 家派 2AB、3 家派 3AB）；自己本來就在上一隊上、整隊照派不算。走分支不影響勝率時，回應上一隊以尊重為主、延伸／修正為輔，
 *   避免完全照派（特別是第 2、3 家）：場上可選的合理組合越多，梅林越能用自己的資訊在公開的派票裡找到交集。
 *   藍方隊長非強制、正式流程的隊是完全照派 → 在乾淨機率 ≥ δ × 原本那一隊、不是完全照派、這一局沒派過的隊裡，先挑「尊重」
 *   （上一隊的人（含上一個隊長）剛好留一個），再挑「延伸／修正」（留兩個以上／一個都不留；wiki-24）；同一類比乾淨機率，再比固定雜湊。
 *   `exactCopyRoles93`（位元）：1 = 忠臣、2 = 派西、4 = 梅林；0 = 三個都算。梅林用公開視角的後驗算乾淨機率、候選不放他看得到的紅；
 *   派西第 1 局的候選不放拇指（站長 10/14，D5 拇指疊拇指的例外照舊）。硬規則照舊（`allowed`）。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { hash01 } from './Realism91';
import { percivalR1IncludedThumb } from './PercivalThumbs';
import { observerTeamBreach } from './ObserverRules';

/** `ironBite93`：保留鐵咬的比例 = 兩邊都強的真人 ÷ 機器人（`scripts/feedback93.py`，現行預設 583001 第 0–2,999 局）。 */
export const BITE_KEEP_93 = {
  blueIn: 0.59, // 忠臣／派西在 T 裡：真人 29.3%（43／147），機器人 49.6%
  blueOut: 0.49, // 不在 T 裡：真人 13.5%（46／340），機器人 27.5%
  redIn: 0.18, // 紅方在 T 裡：真人 10.3%（22／214），機器人 57.3%
  redOut: 0.32, // 紅方不在 T 裡：真人 9.4%（54／576），機器人 29.6%
} as const;
/** `ironBite93`（藍方）：改派的隊乾淨機率至少要是原本那一隊的這個比例。 */
export const BITE_BAND_93 = 0.5;
/** `redSpread93`：和同一局前面某一隊的 Jaccard 到這裡以上算「幾乎一樣」（4 人隊同 3 人 = 0.6、5 人隊同 4 人 = 0.67）。 */
export const SPREAD_HI_93 = 0.6;

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const round93Stats = { biteSeen: 0, biteKept: 0, biteBlue: 0, biteRed: 0, biteNoAlt: 0, spreadSeen: 0, spread: 0, copySeen: 0, copyRespect: 0, copyOther: 0, copyNoAlt: 0 };

type Allowed = (team: readonly string[]) => boolean;

export function combos<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]): void => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i <= items.length - (k - acc.length); i++) { acc.push(items[i]); pick(i + 1, acc); acc.pop(); }
  };
  pick(0, []);
  return out;
}

export const key = (team: readonly string[]): string => [...team].sort().join(',');
const jaccard = (a: readonly string[], b: readonly string[]): number => {
  const sb = new Set(b);
  const inter = a.filter((x) => sb.has(x)).length;
  return inter / (a.length + b.length - inter);
};
const popcount = (x: number): number => { let c = 0; while (x) { x &= x - 1; c++; } return c; };

export function failsRequired(obs: PlayerObservation, round: number): number {
  return AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
}

/** 公開視角：坐在自己位置的忠臣只看公開紀錄（沒有自己的先驗、沒有私人資訊）。 */
export function publicView93(obs: PlayerObservation): PlayerObservation {
  return { ...obs, myRole: 'loyal', myTeam: 'good', seatTeam: 'good', knownEvils: [], knownWizards: undefined, allEvilIds: undefined, myLakeResults: [], publicLoyalView: true, gamePhase: 'team_vote' } as PlayerObservation;
}

/** 乾淨機率的計算器（一個後驗、很多支隊）。沒有世界 = null。 */
export function cleanOf(view: PlayerObservation, tuning: Readonly<AgentTuning>, need: number): ((team: readonly string[]) => number) | null {
  const post = bayesWorlds(view, bayesOptionsOf(tuning));
  if (post.worlds.length === 0) return null;
  return (team) => {
    const m = team.reduce((acc, id) => acc | post.bitOf(id), 0);
    let s = 0;
    for (let j = 0; j < post.worlds.length; j++) if (popcount(post.worlds[j] & m) < need) s += post.wts[j];
    return s;
  };
}

/** 上一局的任務剛好 1 張失敗（而且失敗了）→ 那一隊；其他 = null。 */
export function lastOneFailTeam93(obs: PlayerObservation): string[] | null {
  const round = obs.currentRound ?? 1;
  const last = (obs.questHistory ?? []).find((q) => q.round === round - 1);
  if (!last || last.result !== 'fail' || last.failCount !== 1) return null;
  return [...last.team];
}

/** 這一隊是不是鐵咬：留下 T 裡剛好 |T|−1 人。 */
export function isIronBite93(team: readonly string[], failed: readonly string[]): boolean {
  return team.filter((id) => failed.includes(id)).length === failed.length - 1;
}

export function camp(obs: PlayerObservation): 'good' | 'evil' {
  return (obs.seatTeam ?? obs.myTeam) === 'evil' ? 'evil' : 'good';
}

/** 隊上自己認得的紅人數（自己＋看得到的隊友）。 */
export function knownReds(obs: PlayerObservation, team: readonly string[]): number {
  const known = new Set([obs.myPlayerId, ...obs.knownEvils]);
  return team.filter((id) => known.has(id)).length;
}

/**
 * 紅方隊長換隊時的關卡：隊長自己的閘門（`allowed` 裡的必定失敗／被支配）讀的是隊長自己的確定層——紅方知道自己是紅，含自己的隊在那一層
 * 都「一定失敗」，所以紅方改用只看公開資訊的表壞認定規則（`ObserverRules.observerTeamBreach`：公開確定一定失敗、公開確定被支配、
 * 帶公開確定的紅）。`allowed` 其他的部分（忠臣的湖禁區、派西的拇指計畫）只屬於藍方座位。
 */
export function redAllowed93(obs: PlayerObservation, team: readonly string[]): boolean {
  return observerTeamBreach(obs, team) === null;
}

/**
 * `ironBite93`：見檔頭。不適用、抽到保留、或沒有更好的隊時回傳原本的動作（同一個物件）。
 */
export function ironBiteTeam93(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const bits = tuning.ironBite93 ?? 0;
  if (!(bits > 0) || action.type !== 'team_select' || obs.publicLoyalView === true) return action;
  const side = camp(obs);
  if (side === 'good' && ((bits & 1) === 0 || (obs.myRole !== 'loyal' && obs.myRole !== 'percival'))) return action;
  if (side === 'evil' && (bits & 2) === 0) return action;
  const round = obs.currentRound ?? 1;
  if (round < 2 || (obs.failCount ?? 0) >= 4) return action;
  const failed = lastOneFailTeam93(obs);
  if (!failed || !isIronBite93(action.teamIds, failed)) return action;
  round93Stats.biteSeen++;
  const me = obs.myPlayerId;
  const inT = failed.includes(me);
  const keep = side === 'good' ? (inT ? BITE_KEEP_93.blueIn : BITE_KEEP_93.blueOut) : (inT ? BITE_KEEP_93.redIn : BITE_KEEP_93.redOut);
  if (hash01(`${me}|${round}|${obs.failCount ?? 0}|bite93`) < keep) { round93Stats.biteKept++; return action; }
  const need = failsRequired(obs, round);
  const clean = cleanOf(side === 'good' ? obs : publicView93(obs), tuning, need);
  if (!clean) return action;
  const size = action.teamIds.length;
  const p0 = clean(action.teamIds);
  const reds0 = knownReds(obs, action.teamIds);
  let best: { team: string[]; p: number; h: number } | null = null;
  for (const fill of combos(obs.allPlayerIds.filter((id) => id !== me), size - 1)) {
    const team = [me, ...fill];
    if (isIronBite93(team, failed)) continue;
    if (side === 'evil' && knownReds(obs, team) !== reds0) continue;
    const p = clean(team);
    if (side === 'good' && !(p >= BITE_BAND_93 * p0)) continue;
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${key(team)}`);
    if (best && (p < best.p - 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h >= best.h))) continue;
    if (side === 'good' ? !allowed(team) : !redAllowed93(obs, team)) continue;
    best = { team, p, h };
  }
  if (!best) { round93Stats.biteNoAlt++; return action; }
  if (side === 'good') round93Stats.biteBlue++; else round93Stats.biteRed++;
  return { type: 'team_select', teamIds: best.team };
}

/**
 * `redSpread93`：見檔頭。不適用或沒有更好的隊時回傳原本的動作（同一個物件）。關卡用公開的表壞認定規則（`redAllowed93`；`_allowed` 只為了和其他換隊函式同一個簽名）。
 */
export function redSpreadTeam93(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, _allowed?: Allowed): AgentAction {
  const delta = tuning.redSpread93 ?? 0;
  if (!(delta > 0) || action.type !== 'team_select' || camp(obs) !== 'evil' || obs.publicLoyalView === true) return action;
  const round = obs.currentRound ?? 1;
  if (round < 2 || (obs.failCount ?? 0) >= 4) return action;
  const earlier = (obs.voteHistory ?? []).filter((v) => v.round === round && v.team.length > 0);
  if (earlier.length === 0) return action;
  const overlap = (team: readonly string[]): number => Math.max(...earlier.map((v) => jaccard(team, v.team)));
  const ov0 = overlap(action.teamIds);
  if (ov0 < SPREAD_HI_93) return action;
  round93Stats.spreadSeen++;
  const clean = cleanOf(publicView93(obs), tuning, failsRequired(obs, round));
  if (!clean) return action;
  const me = obs.myPlayerId;
  const size = action.teamIds.length;
  const p0 = clean(action.teamIds);
  const reds0 = knownReds(obs, action.teamIds);
  const used = new Set(earlier.map((v) => key(v.team)));
  let best: { team: string[]; ov: number; p: number; h: number } | null = null;
  for (const fill of combos(obs.allPlayerIds.filter((id) => id !== me), size - 1)) {
    const team = [me, ...fill];
    const k = key(team);
    if (used.has(k) || knownReds(obs, team) !== reds0) continue;
    const ov = overlap(team);
    if (!(ov < ov0 - 1e-9)) continue;
    const p = clean(team);
    if (!(p >= delta * p0)) continue;
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${k}|spread93`);
    if (best && (ov > best.ov + 1e-9 || (Math.abs(ov - best.ov) <= 1e-9 && (p < best.p - 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h >= best.h))))) continue;
    if (!redAllowed93(obs, team)) continue;
    best = { team, ov, p, h };
  }
  if (!best) return action;
  round93Stats.spread++;
  return { type: 'team_select', teamIds: best.team };
}

/** 這一局上一個（別人的）提議；沒有 = null。 */
export function prevProposal93(obs: PlayerObservation): { leader: string; team: string[] } | null {
  const round = obs.currentRound ?? 1;
  const earlier = (obs.voteHistory ?? []).filter((v) => v.round === round && v.team.length > 0);
  const prev = earlier[earlier.length - 1];
  return prev && prev.leader !== obs.myPlayerId ? { leader: prev.leader, team: [...prev.team] } : null;
}

/** 完全照派：自己不在上一隊上、上一個隊長在，這一隊 = 上一隊 − 上一個隊長 ＋ 自己。 */
export function isExactCopy93(team: readonly string[], me: string, prev: { leader: string; team: readonly string[] }): boolean {
  if (prev.team.includes(me) || !prev.team.includes(prev.leader) || !team.includes(me) || team.length !== prev.team.length) return false;
  const rest = prev.team.filter((id) => id !== prev.leader);
  return team.every((id) => id === me || rest.includes(id));
}

/** wiki-24 對上一隊的回應：上一隊的人（含上一個隊長、不算自己）留幾個 → 1 = 尊重、0 = 修正、≥ 2 = 延伸。 */
export function respondClass93(team: readonly string[], me: string, prev: { leader: string; team: readonly string[] }): 'respect' | 'correct' | 'extend' {
  const kept = team.filter((id) => id !== me && prev.team.includes(id)).length;
  return kept === 1 ? 'respect' : kept === 0 ? 'correct' : 'extend';
}

/**
 * `exactCopy93`：見檔頭。不適用或沒有可換的隊時回傳原本的動作（同一個物件）。
 */
export function exactCopyTeam93(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const delta = tuning.exactCopy93 ?? 0;
  if (!(delta > 0) || action.type !== 'team_select' || camp(obs) !== 'good' || obs.publicLoyalView === true) return action;
  const rb = (tuning.exactCopyRoles93 ?? 0) || 7;
  const role = obs.myRole;
  const bit = role === 'loyal' ? 1 : role === 'percival' ? 2 : role === 'merlin' ? 4 : 0;
  if ((rb & bit) === 0) return action;
  if ((obs.failCount ?? 0) >= 4) return action;
  const prev = prevProposal93(obs);
  const me = obs.myPlayerId;
  if (!prev || !isExactCopy93(action.teamIds, me, prev)) return action;
  round93Stats.copySeen++;
  const round = obs.currentRound ?? 1;
  const merlin = role === 'merlin';
  const banned = new Set<string>(merlin ? obs.knownEvils : []);
  if (role === 'percival' && round === 1 && (obs.knownWizards ?? []).length === 2) {
    // 姆指派姆指的例外只在 `percivalR1ThumbOnThumb` 開著時（關著：兩根都不帶，和 ForwardAgent 的候選池一致）。
    const keep = tuning.percivalR1ThumbOnThumb ? percivalR1IncludedThumb(obs) : null;
    for (const id of obs.knownWizards ?? []) if (id !== keep) banned.add(id);
  }
  const clean = cleanOf(merlin ? publicView93(obs) : obs, tuning, failsRequired(obs, round));
  if (!clean) return action;
  const size = action.teamIds.length;
  const p0 = clean(action.teamIds);
  const used = new Set((obs.voteHistory ?? []).filter((v) => v.round === round).map((v) => key(v.team)));
  let best: { team: string[]; cls: number; p: number; h: number } | null = null;
  for (const fill of combos(obs.allPlayerIds.filter((id) => id !== me && !banned.has(id)), size - 1)) {
    const team = [me, ...fill];
    const k = key(team);
    if (used.has(k) || isExactCopy93(team, me, prev)) continue;
    const p = clean(team);
    if (!(p >= delta * p0)) continue;
    const cls = respondClass93(team, me, prev) === 'respect' ? 1 : 0;
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${k}|copy93`);
    if (best && (cls < best.cls || (cls === best.cls && (p < best.p - 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h >= best.h))))) continue;
    if (!allowed(team)) continue;
    best = { team, cls, p, h };
  }
  if (!best) { round93Stats.copyNoAlt++; return action; }
  if (best.cls === 1) round93Stats.copyRespect++; else round93Stats.copyOther++;
  return { type: 'team_select', teamIds: best.team };
}
