/**
 * 第 94 回合（練習局回饋 12/2：站長坐 0家 當奧伯倫、其他 9 家都是同一位 AI騎士；紅方協調、1-2 的讀法、梅林坐 5家）。
 *
 * 回饋的整體印象（轉述）：第 2 局 1580 一張失敗、湖 0→9 宣告藍（9 其實是紅）之後，相認的紅（2 莫德雷德、7 刺客、9 莫甘娜）應該推得出
 * 0 是奧伯倫（一個不認得的紅替紅方說話）→ 1、5、8 都是藍；但 7、9 還是一直派、一直跟「158＋自己」，沒有人替隊友 2 開路——
 * 至少要有一個紅「拆」出去，不要大家都騎著第 1 局的 3＋1。另外第 1 局 1:168 對 2:279 完全相反，派西（3）被逼走第三條路（340）；
 * 「不照派不代表要完全打對立」：1-2 不應該和 1-1 完全相反。
 *
 * 量測（`scripts/feedback94.py`、`scripts/practice94.ts`，表在 `docs/ai/gap/r94/`）：見 optimization_loop.md 第 94 回合。
 *
 * 開關（全部預設 0＝關；關著時對局逐一相同）：
 * - `redBreak94` = δ：相認的紅（不是奧伯倫）當隊長，第 2 局起非強制；「核心」= 最近一個 0 張失敗的成功任務隊、隊上沒有自己認得的紅；
 *   正式流程的隊包含整個核心（騎著核心），而且這一局前面已經有一個隊友當隊長騎過核心 → 這一個紅「拆」出去：
 *   在「自己＋剛好一個夥伴（`redBreakScope94`）＋其他人、不包含整個核心、這一局沒派過」的隊裡，挑公開視角乾淨機率最高、
 *   而且 ≥ δ × 原本那一隊的（同分比固定雜湊）；關卡用公開的表壞認定規則（`Round93.redAllowed93`）。
 *   `redBreakScope94`（位元）：1 = 相認的隊友、2 = 自己的後驗確定（P(紅) ≥ 0.99）的奧伯倫也算夥伴；0 = 兩個都算。
 * - `knightRideGuard94`（0／1；練習房的 AI騎士 那一層）：紅方座位的殘差層／模仿層不能把引擎「沒有騎著核心」的隊換成騎著核心的隊
 *   （練習房兩個以上相認的紅當隊長的局，全部騎著核心 84–85%、真人 16–20%、引擎 17.5%；`arena/knightAgent.ts` 的 `residualTeam` 用）。
 * - `r12Respect94` = δ：藍方隊長第 1 局非強制；1-2 的隊和 1-1 的隊沒有共同的人（完全相反；`r12RespectScope94` 位元 1），
 *   或 1-3 的隊和 1-1、1-2 都沒有共同的人（第三條路；位元 2）→ 在「剛好留一個前面隊上的人（尊重）、這一局沒派過」的隊裡，
 *   挑乾淨機率最高、而且 ≥ δ × 原本那一隊的（1-1 的隊在自己的後驗裡看起來不紅時才換得到；百科 wiki-24 的尊重／延伸）。
 *   梅林用公開視角、候選不放他看得到的紅；派西第 1 局的候選不放拇指（同 `exactCopy93`）。
 *   `r12RespectRoles94`（位元）：1 = 忠臣、2 = 派西、4 = 梅林；0 = 三個都算。`r12RespectScope94`：0 = 只有 1-2。
 * - `r12Mix94` = δ（站長 12/2：「從真人牌譜裡 1-1 => 1-2 這段的選法去分類分組，還有根據 1家跟 2家的角色＆內建資訊去思考為什麼這樣派」的轉述）：
 *   1-2 的隊長（2家）先照「真人同一種角色、同一種私人資訊」的分類比例抽一類（`R12_MIX_94`，`scripts/r12classes94.py`，全部真人 2,223 局），
 *   引擎的隊已經是這一類就不換；不是 → 這一類裡最好的隊（藍方：自己的後驗乾淨機率最高、≥ δ × 原本那一隊；梅林用公開視角、不放看得到的紅；
 *   派西不放兩根拇指；紅方：公開視角乾淨機率最高、隊上有沒有一個隊友照真人的比例另外抽（`R12_RED_MATE_94`））。分類（`r12Class94`）：
 *   a1 留 1家、a2 留 1-1 的一個人選（紅方 a2m = 留的是隊友）、a+ 留兩個以上、b 一個都不留而且挑的人在同一「塊」
 *   （1-1 的人選把其他座位切成幾段；5家、0家 另成一塊；緊鄰人選兩側的座位另成一塊；例：178 → 34／50／69）、c 挑的人相鄰、d 其他。
 *   私人資訊：梅林 = 1-1 隊上看得到的紅 0／1／2+；派西 = 1-1 隊上的拇指 0／1+；相認的紅 = 1-1 的人選有隊友／1家是隊友／都沒有；忠臣、奧伯倫 = 沒有。
 *   抽類用決策當下的亂數（自我對打、ACD 都是每個決策固定種子）。`r12MixSide94`（位元）：1 = 藍方、2 = 紅方；0 = 兩邊。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { hash01 } from './Realism91';
import { percivalR1IncludedThumb } from './PercivalThumbs';
import { camp, cleanOf, combos, failsRequired, key, publicView93, redAllowed93 } from './Round93';

/** `redBreakScope94` 位元 2：自己的後驗裡 P(紅) 到這裡以上的不認得的人＝確定的奧伯倫。 */
export const OBERON_SURE_94 = 0.99;

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const round94Stats = { breakSeen: 0, breakMate: 0, breakOberon: 0, breakNoAlt: 0, respectSeen: 0, respect: 0, respectNoAlt: 0, mixSeen: 0, mixSame: 0, mix: 0, mixNoAlt: 0 };

type Allowed = (team: readonly string[]) => boolean;

/** 1-2 的分類（座位圈；同 `scripts/r12classes94.py`）。 */
export type R12Class94 = 'a1' | 'a2' | 'a2m' | 'a+' | 'b' | 'c' | 'd';
const MIX_CLASSES_94 = ['a1', 'a2', 'a+', 'b', 'c', 'd'] as const;
/**
 * 真人 1-2 的分類比例（a1、a2、a+、b、c、d），照 2家的角色與私人資訊分格；全部真人 2,223 局（`scripts/r12classes94.py`，
 * 兩邊都強的 191 局每一格都太少，只當對照）。紅方「人選有隊友」的 a2 裡留隊友的比例 = `R12_MATE_KEEP_94`。
 */
export const R12_MIX_94: Readonly<Record<string, readonly number[]>> = {
  merlin0: [0.015, 0.723, 0.138, 0.046, 0.046, 0.031], // n = 65
  merlin1: [0.028, 0.575, 0.057, 0.104, 0.038, 0.198], // n = 106
  merlin2: [0.000, 0.188, 0.021, 0.146, 0.208, 0.438], // n = 48
  percival0: [0.117, 0.468, 0.043, 0.085, 0.096, 0.191], // n = 94
  percival1: [0.031, 0.454, 0.038, 0.100, 0.085, 0.292], // n = 130（拇指 1、2 合併；2 只有 11 局）
  loyal: [0.047, 0.451, 0.046, 0.112, 0.080, 0.265], // n = 876
  redMatePick: [0.022, 0.530, 0.035, 0.083, 0.070, 0.259], // n = 313
  redMateLead: [0.012, 0.518, 0.024, 0.072, 0.145, 0.229], // n = 83
  redNone: [0.024, 0.520, 0.043, 0.102, 0.106, 0.205], // n = 254
  oberon: [0.028, 0.465, 0.067, 0.110, 0.071, 0.260], // n = 254
};
/** 紅方「1-1 的人選有隊友」、a2 時留的是隊友的比例（真人 79／166）。 */
export const R12_MATE_KEEP_94 = 0.476;
/**
 * 紅方 1-2 的隊上（不算自己）有隊友的比例：真人 49%（320／650），每一類都差不多（47–57%）；引擎 48%。
 * 第一版沒有這一條，隊友只能是這一類要留的 1-1 的人 → 紅方 1-2 帶隊友掉到 19%（自我對打 MXR）；補上之後每一類都照這個比例抽。
 */
export const R12_RED_MATE_94 = 0.49;

/**
 * 1-2 的隊 `t2`（隊長 `me`）對 1-1 的隊 `t1`（隊長 `l1`）的分類。座位照 `allPlayerIds` 的順序排成一圈；
 * 「特殊座位」= 1-1 隊長往後數第 4 個（5家：第 1 局最後一個隊長）與往前一個（0家：第一個湖）。`mates`：a2 留的是其中的人 → a2m。
 */
export function r12Class94(ids: readonly string[], l1: string, t1: readonly string[], me: string, t2: readonly string[], mates: readonly string[] = []): R12Class94 {
  const picks = t2.filter((id) => id !== me);
  const kept = picks.filter((id) => t1.includes(id));
  if (kept.length >= 2) return 'a+';
  if (kept.length === 1) return kept[0] === l1 ? 'a1' : mates.includes(kept[0]) ? 'a2m' : 'a2';
  const n = ids.length;
  const at = (id: string): number => ids.indexOf(id);
  const i1 = at(l1);
  const nb = (id: string): string[] => [ids[(at(id) + n - 1) % n], ids[(at(id) + 1) % n]];
  const special = new Set([ids[(i1 + 4) % n], ids[(i1 + n - 1) % n]]);
  const t1picks = t1.filter((id) => id !== l1);
  const others = ids.filter((id) => !t1.includes(id) && id !== me);
  const blockOf = new Map<string, string>();
  for (const id of others) {
    if (special.has(id)) blockOf.set(id, 'S');
    else if (nb(id).some((x) => t1picks.includes(x))) blockOf.set(id, 'F');
  }
  let seg = 0;
  for (const id of others) {
    if (blockOf.has(id)) continue;
    const stack = [id];
    blockOf.set(id, `G${seg}`);
    while (stack.length) {
      const x = stack.pop()!;
      for (const y of nb(x)) if (others.includes(y) && !blockOf.has(y)) { blockOf.set(y, `G${seg}`); stack.push(y); }
    }
    seg++;
  }
  const b0 = blockOf.get(picks[0]);
  if (b0 !== undefined && picks.every((id) => blockOf.get(id) === b0)) return 'b';
  if (picks.every((x) => picks.some((y) => y !== x && nb(x).includes(y)))) return 'c';
  return 'd';
}

/** 2家這一格（角色＋私人資訊）；不適用 = null。 */
export function r12Cell94(obs: PlayerObservation, t1: readonly string[], l1: string): string | null {
  const role = obs.myRole;
  if (role === 'merlin') {
    const k = t1.filter((id) => obs.knownEvils.includes(id)).length;
    return `merlin${Math.min(k, 2)}`;
  }
  if (role === 'percival') return `percival${t1.some((id) => (obs.knownWizards ?? []).includes(id)) ? 1 : 0}`;
  if (role === 'loyal') return 'loyal';
  if (role === 'oberon') return 'oberon';
  if (camp(obs) === 'evil') {
    if (t1.some((id) => id !== l1 && obs.knownEvils.includes(id))) return 'redMatePick';
    return obs.knownEvils.includes(l1) ? 'redMateLead' : 'redNone';
  }
  return null;
}

/** 照比例抽一類（決策當下的亂數）。 */
function drawClass94(cell: string): R12Class94 {
  const w = R12_MIX_94[cell];
  const u = Math.random();
  let acc = 0;
  let c: R12Class94 = 'd';
  for (let i = 0; i < MIX_CLASSES_94.length; i++) { acc += w[i]; if (u < acc) { c = MIX_CLASSES_94[i]; break; } }
  if (c === 'a2' && cell === 'redMatePick' && Math.random() < R12_MATE_KEEP_94) c = 'a2m';
  return c;
}

/** `r12Mix94` 這一手照比例抽派法（第 1 局第 2 次提議、非強制）時的 1-1 提議；不適用 = null。白話理由也用它（`plainSecondProposal`）。 */
export function r12MixFirst94(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): PlayerObservation['voteHistory'][number] | null {
  if (!((tuning.r12Mix94 ?? 0) > 0) || obs.publicLoyalView === true) return null;
  if ((obs.currentRound ?? 1) !== 1 || (obs.failCount ?? 0) >= 4) return null;
  const sb = (tuning.r12MixSide94 ?? 0) || 3;
  if ((sb & (camp(obs) === 'good' ? 1 : 2)) === 0) return null;
  const prev = (obs.voteHistory ?? []).filter((v) => v.round === 1 && v.team.length > 0);
  return prev.length === 1 ? prev[0] : null;
}

/**
 * `r12Mix94`：見檔頭。不適用、抽到的類就是引擎那一類、或這一類沒有可換的隊時回傳原本的動作（同一個物件）。
 */
export function r12MixTeam94(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const first = r12MixFirst94(tuning, obs);
  if (!first || action.type !== 'team_select') return action;
  const delta = tuning.r12Mix94 ?? 0;
  const side = camp(obs);
  const t1 = [...first.team];
  const l1 = first.leader;
  const cell = r12Cell94(obs, t1, l1);
  if (!cell) return action;
  const me = obs.myPlayerId;
  const mates = side === 'evil' ? obs.knownEvils : [];
  const want = drawClass94(cell);
  // 紅方：隊上（不算自己）有沒有隊友，照真人的比例另外抽（a2m 一定有）
  const mateWant = side === 'evil' && (obs.knownEvils.length > 0) ? (want === 'a2m' || Math.random() < R12_RED_MATE_94 ? 1 : 0) : -1;
  round94Stats.mixSeen++;
  const cls0 = r12Class94(obs.allPlayerIds, l1, t1, me, action.teamIds, mates);
  const mateCount = (team: readonly string[]): number => team.filter((id) => id !== me && obs.knownEvils.includes(id)).length;
  const mateOk = (team: readonly string[]): boolean => mateWant < 0 || Math.min(mateCount(team), 1) === mateWant;
  if (action.teamIds.includes(me) && cls0 === want && mateOk(action.teamIds)) { round94Stats.mixSame++; return action; }
  const role = obs.myRole;
  const merlin = role === 'merlin';
  const banned = new Set<string>(merlin ? obs.knownEvils : []);
  if (role === 'percival' && (obs.knownWizards ?? []).length === 2) {
    const keep = percivalR1IncludedThumb(obs);
    for (const id of obs.knownWizards ?? []) if (id !== keep) banned.add(id);
  }
  const clean = cleanOf(side === 'evil' || merlin ? publicView93(obs) : obs, tuning, failsRequired(obs, 1));
  if (!clean) return action;
  const size = action.teamIds.length;
  const p0 = clean(action.teamIds);
  const used = new Set([key(t1)]);
  let best: { team: string[]; p: number; h: number } | null = null;
  for (const fill of combos(obs.allPlayerIds.filter((id) => id !== me && !banned.has(id)), size - 1)) {
    const team = [me, ...fill];
    if (r12Class94(obs.allPlayerIds, l1, t1, me, team, mates) !== want) continue;
    // 紅方：隊上最多一個隊友，有沒有隊友照上面抽的
    if (side === 'evil' && (mateCount(team) > 1 || !mateOk(team))) continue;
    const k = key(team);
    if (used.has(k)) continue;
    const p = clean(team);
    if (side === 'good' && !(p >= delta * p0)) continue;
    const h = hash01(`${me}|1|${k}|mix94`);
    if (best && (p < best.p - 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h >= best.h))) continue;
    if (side === 'good' ? !allowed(team) : !redAllowed93(obs, team)) continue;
    best = { team, p, h };
  }
  if (!best) { round94Stats.mixNoAlt++; return action; }
  round94Stats.mix++;
  return { type: 'team_select', teamIds: best.team };
}

/** 核心：最近一個 0 張失敗的成功任務隊，而且隊上沒有自己或自己認得的紅；沒有 = null。 */
export function cleanCore94(obs: PlayerObservation): string[] | null {
  const qs = (obs.questHistory ?? []).filter((q) => q.result === 'success' && (q.failCount ?? 0) === 0);
  const last = qs[qs.length - 1];
  if (!last) return null;
  const mine = new Set([obs.myPlayerId, ...obs.knownEvils]);
  return last.team.some((id) => mine.has(id)) ? null : [...last.team];
}

const holdsAll = (team: readonly string[], core: readonly string[]): boolean => core.every((id) => team.includes(id));

/** `knightRideGuard94`：紅方座位的殘差層換出來的隊騎著核心、引擎原本的隊沒有 → true（這一隊不能用）。 */
export function knightRideBreach94(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[], engineTeam: readonly string[]): boolean {
  if (!((tuning.knightRideGuard94 ?? 0) > 0) || camp(obs) !== 'evil' || obs.myRole === 'oberon') return false;
  if ((obs.currentRound ?? 1) < 2 || (obs.failCount ?? 0) >= 4) return false;
  const core = cleanCore94(obs);
  return core !== null && holdsAll(team, core) && !holdsAll(engineTeam, core);
}

/** 紅方的夥伴：相認的隊友（位元 1）、自己的後驗確定的奧伯倫（位元 2）。 */
export function breakPartners94(tuning: Readonly<AgentTuning>, obs: PlayerObservation): { mates: string[]; oberon: string[] } {
  const scope = (tuning.redBreakScope94 ?? 0) || 3;
  const mates = (scope & 1) !== 0 ? [...obs.knownEvils] : [];
  let oberon: string[] = [];
  if ((scope & 2) !== 0) {
    const share = bayesRedShare(obs, bayesOptionsOf(tuning));
    oberon = obs.allPlayerIds.filter((id) => id !== obs.myPlayerId && !obs.knownEvils.includes(id) && (share.get(id) ?? 0) >= OBERON_SURE_94);
  }
  return { mates, oberon };
}

/**
 * `redBreak94`：見檔頭。不適用或沒有可換的隊時回傳原本的動作（同一個物件）。
 */
export function redBreakTeam94(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction): AgentAction {
  const delta = tuning.redBreak94 ?? 0;
  if (!(delta > 0) || action.type !== 'team_select' || camp(obs) !== 'evil' || obs.publicLoyalView === true) return action;
  if (obs.myRole === 'oberon' || obs.knownEvils.length === 0) return action;
  const round = obs.currentRound ?? 1;
  if (round < 2 || (obs.failCount ?? 0) >= 4) return action;
  const core = cleanCore94(obs);
  if (!core || !holdsAll(action.teamIds, core)) return action;
  const earlier = (obs.voteHistory ?? []).filter((v) => v.round === round && v.team.length > 0);
  if (!earlier.some((v) => obs.knownEvils.includes(v.leader) && holdsAll(v.team, core))) return action;
  round94Stats.breakSeen++;
  const { mates, oberon } = breakPartners94(tuning, obs);
  const partners = new Set([...mates, ...oberon]);
  if (partners.size === 0) { round94Stats.breakNoAlt++; return action; }
  const clean = cleanOf(publicView93(obs), tuning, failsRequired(obs, round));
  if (!clean) return action;
  const me = obs.myPlayerId;
  const size = action.teamIds.length;
  const p0 = clean(action.teamIds);
  const used = new Set(earlier.map((v) => key(v.team)));
  const known = new Set(obs.knownEvils);
  let best: { team: string[]; p: number; h: number } | null = null;
  for (const fill of combos(obs.allPlayerIds.filter((id) => id !== me), size - 1)) {
    const team = [me, ...fill];
    const k = key(team);
    // 剛好一個夥伴（不多帶隊友：隊上相認的紅最多兩個）
    if (fill.filter((id) => partners.has(id)).length !== 1 || fill.filter((id) => known.has(id)).length > 1) continue;
    if (holdsAll(team, core) || used.has(k)) continue;
    const p = clean(team);
    if (!(p >= delta * p0)) continue;
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${k}|break94`);
    if (best && (p < best.p - 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h >= best.h))) continue;
    if (!redAllowed93(obs, team)) continue;
    best = { team, p, h };
  }
  if (!best) { round94Stats.breakNoAlt++; return action; }
  if (best.team.some((id) => known.has(id))) round94Stats.breakMate++; else round94Stats.breakOberon++;
  return { type: 'team_select', teamIds: best.team };
}

/** 第 1 局前面的提議（照順序）。 */
function r1Earlier(obs: PlayerObservation): string[][] {
  return (obs.voteHistory ?? []).filter((v) => v.round === 1 && v.team.length > 0).map((v) => [...v.team]);
}

/** `r12Respect94` 的參考隊：1-2 → 1-1 的隊；1-3 → 1-1 與 1-2 的隊合起來；不適用 = null。 */
export function respectRef94(tuning: Readonly<AgentTuning>, obs: PlayerObservation): string[] | null {
  if ((obs.currentRound ?? 1) !== 1 || (obs.failCount ?? 0) >= 4) return null;
  const scope = (tuning.r12RespectScope94 ?? 0) || 1;
  const prev = r1Earlier(obs);
  if (prev.length === 1 && (scope & 1) !== 0) return prev[0];
  if (prev.length === 2 && (scope & 2) !== 0) return [...new Set([...prev[0], ...prev[1]])];
  return null;
}

/**
 * `r12Respect94`：見檔頭。不適用或沒有可換的隊時回傳原本的動作（同一個物件）。
 */
export function r12RespectTeam94(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const delta = tuning.r12Respect94 ?? 0;
  if (!(delta > 0) || action.type !== 'team_select' || camp(obs) !== 'good' || obs.publicLoyalView === true) return action;
  const rb = (tuning.r12RespectRoles94 ?? 0) || 7;
  const role = obs.myRole;
  const bit = role === 'loyal' ? 1 : role === 'percival' ? 2 : role === 'merlin' ? 4 : 0;
  if ((rb & bit) === 0) return action;
  const ref = respectRef94(tuning, obs);
  if (!ref || action.teamIds.some((id) => ref.includes(id))) return action;
  round94Stats.respectSeen++;
  const me = obs.myPlayerId;
  const merlin = role === 'merlin';
  const banned = new Set<string>(merlin ? obs.knownEvils : []);
  if (role === 'percival' && (obs.knownWizards ?? []).length === 2) {
    const keep = percivalR1IncludedThumb(obs);
    for (const id of obs.knownWizards ?? []) if (id !== keep) banned.add(id);
  }
  const clean = cleanOf(merlin ? publicView93(obs) : obs, tuning, failsRequired(obs, 1));
  if (!clean) return action;
  const size = action.teamIds.length;
  const p0 = clean(action.teamIds);
  const used = new Set(r1Earlier(obs).map(key));
  let best: { team: string[]; p: number; h: number } | null = null;
  for (const fill of combos(obs.allPlayerIds.filter((id) => id !== me && !banned.has(id)), size - 1)) {
    const team = [me, ...fill];
    if (fill.filter((id) => ref.includes(id)).length !== 1) continue;
    const k = key(team);
    if (used.has(k)) continue;
    const p = clean(team);
    if (!(p >= delta * p0)) continue;
    const h = hash01(`${me}|1|${obs.failCount ?? 0}|${k}|respect94`);
    if (best && (p < best.p - 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h >= best.h))) continue;
    if (!allowed(team)) continue;
    best = { team, p, h };
  }
  if (!best) { round94Stats.respectNoAlt++; return action; }
  round94Stats.respect++;
  return { type: 'team_select', teamIds: best.team };
}
