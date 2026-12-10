/**
 * 用玩家自己的練習局訓練他的 AI騎士（站長 2026-12-03：「玩家要怎麼讓自己的 AI騎士 更像自己——跟網站的 AI騎士 打練習局？」）。
 *
 * 只用：這位玩家自己的練習局（同一個登入帳號存下來的「我的練習局」）裡、他自己那個座位的決策。
 * 其他座位都是機器人，不算；別的玩家的資料一筆都碰不到。
 *
 * 做法和每週的真人局擬合（`scripts/styleKnights.ts`）同一套：
 *   1. 重播：每個決策點只給那個座位當時知道的東西（`styleReplay.ts`），每一組開關值（`buildProbes`）各算一次機器人的選擇。
 *   2. 練習局依局號雜湊分兩半：擬合的一半、留出的一半。
 *   3. 每個「決策族」（`buildFamilies`：紅方藏牌、紅方疊隊友、紅方投票、忠臣派西投票、梅林投票、梅林派隊、刺殺…）在擬合的一半挑一個開關值。
 *      練習局是額外的資料，權重比真人局低：
 *        分數(候選) = (w × 練習局的期望一致數 + A × 接近度(候選, 目前的值)) / (w × 練習局的決策數 + A)
 *      - w = `PRACTICE_WEIGHT`（0.5）：對手都是機器人，一個練習局的決策只算半個真人局的決策。
 *      - 「目前的值」= 這隻騎士現在用的開關（真人局擬合的第 1 層，加上以前採用過的練習層）。伺服器上沒有真人局的逐點資料，
 *        所以真人局的證據用「A 個和目前的值一致的決策」代替：A = `PRACTICE_ANCHOR_BASE`（20，同真人局擬合的收縮強度 κ）
 *        ＋ 那一族角色的真人局座位數 ÷ `PRACTICE_ANCHOR_SEATS_PER`（最多再加 `PRACTICE_ANCHOR_REAL_MAX`）。真人局越多，越難被練習局拉走。
 *      - 接近度：候選和目前的值一樣 = 1；數字開關照差距線性遞減（差一整個格點範圍 = 0）；是非開關不一樣 = 0。
 *        所以「往旁邊挪一點」便宜，「整個翻過來」要很多練習局一致才會發生。
 *   4. 留出檢查：留出的一半，新的值和目前的值各自的期望一致數；新的值**嚴格比較高**（而且那一族留出的決策至少 `PRACTICE_MIN_HELD` 個）才採用，
 *      否則那一族維持原樣。
 *   5. 玩家自己在第 2 層調過的開關不動（第 2 層永遠蓋在練習層上面）。
 *
 * 結果只是開關值（sides／roles），存在玩家騎士的私人紀錄裡（`playerKnightsStore.ts` 的 `practice`），
 * 正式對局即時套用；綁了 GitHub 的騎士再由 `knights-practice-sync.yml` 同步進 `community-bots/_knights/<id>/profile.json`。
 */
import type { Role } from '@avalon/shared';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../ai/AgentTuning';
import type { ReplayGame } from '../ai/benchmark/sheetsReplay';
import { replayGameFromSelfPlay } from '../ai/infl/strongData';
import { isUnfinishedRecord, type PracticeGameRecord } from '../practice/PracticeHistoryStore';
import { ARENA_ROLES, type ArenaRole, type BotProfile, type KnobValues, type PracticeLayer } from './profile';
import type { KnightSamples } from './samples';
import {
  buildFamilies,
  buildProbes,
  describeKnob,
  EVIL_ROLES,
  familyAgreement,
  familyOf,
  scoreFamily,
  type Family,
  type KnobKey,
  type ScoredSpot,
} from './styleKnights';
import { replayWith, seatSpots } from './styleReplay';

/** 一個練習局的決策 = 幾個真人局的決策（對手都是機器人）。 */
export const PRACTICE_WEIGHT = 0.5;
/** 目前的值（真人局的證據）至少算幾個一致的決策（同真人局擬合的 κ = 20）。 */
export const PRACTICE_ANCHOR_BASE = 20;
/** 每幾個真人局座位（那一族的角色）再多算一個。 */
export const PRACTICE_ANCHOR_SEATS_PER = 5;
/** 真人局最多再多算幾個。 */
export const PRACTICE_ANCHOR_REAL_MAX = 20;
/** 至少幾局打完的練習局才擬合。 */
export const PRACTICE_MIN_GAMES = 6;
/** 一族在留出的一半至少幾個決策點，才可能採用新的值。 */
export const PRACTICE_MIN_HELD = 5;

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 練習局 → 擬合（0）或留出（1）。 */
export function practiceHalfOf(gameId: string): 0 | 1 {
  return (fnv1a(`practice-knight|${gameId}`) & 1) as 0 | 1;
}

/** 存下來的一局練習局 → 重播用的牌譜（座位 id 是 `s1`…`s10`）。不完整、沒打完、角色缺 → null。 */
export function replayGameFromPracticeRecord(rec: PracticeGameRecord): ReplayGame | null {
  if (isUnfinishedRecord(rec) || rec.winner === null) return null;
  const seats = [...rec.seats].sort((a, b) => a.seat - b.seat);
  if (seats.length !== 10 || seats.some((s, i) => s.seat !== i + 1 || !s.role)) return null;
  if (rec.humanSeat < 1 || rec.humanSeat > 10 || seats[rec.humanSeat - 1].isBot) return null;
  const roleOf = new Map(seats.map((s) => [s.playerId, s.role as Role]));
  // 自動代刺（真人刺客超過 5 分鐘未選擇，伺服器照 AI 建議刺；trace 的 source: 'auto'）不是玩家的決定：刺殺那一點不拿來擬合
  const autoStab = (rec.entries ?? []).some((e) => e.kind === 'assassinate' && e.source === 'auto');
  try {
    const game = replayGameFromSelfPlay(
      rec.gameId,
      {
        allPlayerIds: seats.map((s) => s.playerId),
        voteHistory: rec.voteHistory,
        questHistory: rec.questHistory,
        // 湖中只放公開的宣告（看到的真相 `result` 不放：真人局的牌譜也沒有）。
        lakeHistory: (rec.ladyOfTheLakeHistory ?? []).map((l) => ({ round: l.round, holderId: l.holderId, targetId: l.targetId, declaredClaim: l.declaredClaim ?? 'none' })),
      },
      (id) => roleOf.get(id) as Role,
      rec.assassinTargetSeat ? `s${rec.assassinTargetSeat}` : undefined,
    );
    return game && autoStab ? { ...game, assassinTargetSeat: undefined } : game;
  } catch {
    return null;
  }
}

/** 一個決策點（練習局、玩家自己的座位）＋各次重播的機器人選擇。 */
export type PracticeSpot = ScoredSpot & { half: 0 | 1 };

/**
 * 重播玩家自己座位的決策點（每一組開關值各一次）。`pause` 在每一局、每一組開關之間呼叫一次
 * （伺服器上用 setImmediate 讓出事件迴圈，正在打的局不會卡）。
 */
export async function collectPracticeSpots(
  games: ReadonlyArray<{ game: ReplayGame; seat: number }>,
  pause: () => Promise<void> = async () => undefined,
): Promise<PracticeSpot[]> {
  const probes = buildProbes();
  const families = buildFamilies();
  const out: PracticeSpot[] = [];
  for (const { game, seat } of games) {
    const spots = seatSpots(game, seat).filter((s) => familyOf(families, s.lite) !== undefined);
    if (spots.length === 0) continue;
    const decisions: Array<Record<string, string>> = spots.map(() => ({}));
    for (const probe of probes) {
      const tuning: AgentTuning = { ...DEFAULT_AGENT_TUNING, ...(probe.knobs as Partial<AgentTuning>) };
      for (const [i, v] of replayWith(game, seat, spots, tuning, probe.wants)) decisions[i][probe.id] = v;
      await pause();
    }
    const half = practiceHalfOf(game.id);
    spots.forEach((s, i) => {
      if (Object.keys(decisions[i]).length === 0) return;
      out.push({ ...s.lite, human: s.human, agent: decisions[i], half });
    });
  }
  return out;
}

type Layers = Pick<BotProfile, 'overrides' | 'sides' | 'roles'>;
type Value = number | boolean;

const sideOf = (role: ArenaRole): 'good' | 'evil' => ((EVIL_ROLES as readonly string[]).includes(role) ? 'evil' : 'good');

/** 這幾層疊起來，某個角色某個開關的值（沒寫 → 百科AI 的預設）。 */
export function valueAt(stack: ReadonlyArray<Partial<Layers> | undefined>, role: ArenaRole, key: KnobKey): Value {
  let v: Value = DEFAULT_AGENT_TUNING[key] as Value;
  for (const l of stack) {
    if (!l) continue;
    const x = l.overrides?.[key] ?? undefined;
    if (x !== undefined) v = x as Value;
    const s = l.sides?.[sideOf(role)]?.[key];
    if (s !== undefined) v = s as Value;
    const r = l.roles?.[role]?.[key];
    if (r !== undefined) v = r as Value;
  }
  return v;
}

const same = (a: Value, b: Value): boolean => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-9 : a === b);

export interface Choice { key: KnobKey; value: Value }

/**
 * 一族目前的選擇（擬合時的「一個開關取一個值」形式）。族裡的角色值不一樣、同時改了兩條軸、或值不在格點上 → null（這一族不動）。
 */
export function currentChoice(f: Family, stack: ReadonlyArray<Partial<Layers> | undefined>): Choice | null {
  const nonDefault: Choice[] = [];
  for (const axis of f.axes) {
    const vals = f.roles.map((r) => valueAt(stack, r, axis.key));
    if (!vals.every((v) => same(v, vals[0]))) return null;
    if (!same(vals[0], DEFAULT_AGENT_TUNING[axis.key] as Value)) nonDefault.push({ key: axis.key, value: vals[0] });
  }
  if (nonDefault.length > 1) return null;
  const c = nonDefault[0] ?? { key: f.axes[0].key, value: DEFAULT_AGENT_TUNING[f.axes[0].key] as Value };
  const axis = f.axes.find((a) => a.key === c.key)!;
  const kind = axis.candidate(c.value).kind;
  if (kind === 'pick' && !axis.values.some((v) => same(v, c.value))) return null;
  if (kind === 'mix' && (typeof c.value !== 'number' || c.value < 0 || c.value > 1)) return null;
  return c;
}

/** 一族的開關向量（選中的那條軸 = 那個值，其他軸 = 預設）。 */
function vectorOf(f: Family, c: Choice): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const axis of f.axes) out[axis.key] = axis.key === c.key ? c.value : (DEFAULT_AGENT_TUNING[axis.key] as Value);
  return out;
}

/** 接近度（0..1）：一樣 = 1；數字照差距 ÷ 格點範圍遞減；是非不一樣 = 0。 */
export function closeness(f: Family, a: Choice, b: Choice): number {
  const va = vectorOf(f, a);
  const vb = vectorOf(f, b);
  let dist = 0;
  for (const axis of f.axes) {
    const x = va[axis.key];
    const y = vb[axis.key];
    if (typeof x === 'number' && typeof y === 'number') {
      const nums = axis.values.filter((v): v is number => typeof v === 'number');
      const range = Math.max(1e-9, Math.max(...nums) - Math.min(...nums));
      dist = Math.max(dist, Math.abs(x - y) / range);
    } else if (x !== y) dist = 1;
  }
  return Math.max(0, 1 - Math.min(1, dist));
}

/** 目前的值算幾個一致的決策（真人局的證據）。 */
export function anchorStrength(f: Family, samples: KnightSamples | undefined): number {
  const seats = f.roles.reduce((n, r) => n + ((samples?.byRole as Record<string, number> | undefined)?.[r] ?? 0), 0);
  return PRACTICE_ANCHOR_BASE + Math.min(PRACTICE_ANCHOR_REAL_MAX, Math.floor(seats / PRACTICE_ANCHOR_SEATS_PER));
}

/** 擬合的一半挑一個值（練習局權重 w、往目前的值收縮）。同分照目前的值。 */
export function choosePractice(f: Family, fitSpots: readonly PracticeSpot[], current: Choice, anchor: number, weight = PRACTICE_WEIGHT): Choice {
  let best: { c: Choice; score: number; isCurrent: boolean } | null = null;
  for (const s of scoreFamily(f, fitSpots)) {
    const c: Choice = { key: s.key, value: s.value };
    const r = closeness(f, c, current);
    const score = (weight * s.sum + anchor * r) / (weight * s.n + anchor);
    const isCurrent = r === 1;
    if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && isCurrent && !best.isCurrent)) best = { c, score, isCurrent };
  }
  return best && !best.isCurrent ? best.c : current;
}

export interface PracticeFamilyResult {
  family: string;
  zh: string;
  fitN: number;
  heldN: number;
  /** 留出的一半，目前的值／新的值的期望一致數。 */
  heldCurrent: number;
  heldNew: number;
  from: Choice | null;
  to: Choice | null;
  adopted: boolean;
  /** 沒採用的原因：skipManual = 玩家自己調過；skipShape = 目前的值不是擬合的形式；noData；noChange；fewHeld；notBetter。 */
  why: 'adopted' | 'skipManual' | 'skipShape' | 'noData' | 'noChange' | 'fewHeld' | 'notBetter';
}

export interface PracticeFitResult {
  /** 新的練習層（沒有任何練習層開關 → undefined）。 */
  layer: Pick<PracticeLayer, 'sides' | 'roles'> | undefined;
  /** 這次有沒有改到任何開關。 */
  changed: boolean;
  families: PracticeFamilyResult[];
  /** 採用的改動，白話（describeKnob）。 */
  changes: string[];
  stats: { decisions: number; fitN: number; heldN: number; heldCurrent: number; heldNew: number };
}

export interface PracticeFitInput {
  spots: readonly PracticeSpot[];
  /** 第 1 層（真人局擬合的 profile；百科 → 空）。 */
  layer1: Partial<Layers> | undefined;
  /** 以前採用過的練習層。 */
  practice: Pick<PracticeLayer, 'sides' | 'roles'> | undefined;
  /** 玩家在第 2 層自己調過的開關（這些族不動）。 */
  manualKeys: ReadonlySet<string>;
  samples?: KnightSamples;
  weight?: number;
}

const ROLE_WHO: Readonly<Record<ArenaRole, string>> = {
  merlin: '梅林', percival: '派西', loyal: '忠臣', assassin: '刺客', morgana: '莫甘娜', mordred: '莫德雷德', oberon: '奧伯倫',
};

function whoOfFamily(f: Family): string {
  if (f.roles.length === EVIL_ROLES.length && EVIL_ROLES.every((r) => f.roles.includes(r))) return '紅方';
  if (f.roles.length === 3 && ['assassin', 'morgana', 'mordred'].every((r) => (f.roles as readonly string[]).includes(r))) return '紅方（奧伯倫除外）';
  if (f.roles.length === 2 && f.roles.includes('loyal') && f.roles.includes('percival')) return '忠臣和派西';
  return f.roles.map((r) => ROLE_WHO[r]).join('、');
}

/** 擬合＋留出檢查 → 新的練習層（只有通過檢查的族會改）。 */
export function fitPracticeLayer(input: PracticeFitInput): PracticeFitResult {
  const families = buildFamilies();
  const stack: Array<Partial<Layers> | undefined> = [input.layer1, input.practice];
  const byFamily = new Map<string, PracticeSpot[]>();
  for (const s of input.spots) {
    const f = familyOf(families, s);
    if (!f) continue;
    byFamily.set(f.id, [...(byFamily.get(f.id) ?? []), s]);
  }
  const results: PracticeFamilyResult[] = [];
  const next: { sides: NonNullable<PracticeLayer['sides']>; roles: NonNullable<PracticeLayer['roles']> } = {
    sides: JSON.parse(JSON.stringify(input.practice?.sides ?? {})) as NonNullable<PracticeLayer['sides']>,
    roles: JSON.parse(JSON.stringify(input.practice?.roles ?? {})) as NonNullable<PracticeLayer['roles']>,
  };
  const changes: string[] = [];
  const stats = { decisions: 0, fitN: 0, heldN: 0, heldCurrent: 0, heldNew: 0 };
  for (const f of families) {
    const spots = byFamily.get(f.id) ?? [];
    const fit = spots.filter((s) => s.half === 0);
    const held = spots.filter((s) => s.half === 1);
    stats.decisions += spots.length;
    const base: PracticeFamilyResult = { family: f.id, zh: f.zh, fitN: fit.length, heldN: held.length, heldCurrent: 0, heldNew: 0, from: null, to: null, adopted: false, why: 'noData' };
    if (f.axes.some((a) => input.manualKeys.has(a.key))) { results.push({ ...base, why: 'skipManual' }); continue; }
    const current = currentChoice(f, stack);
    if (!current) { results.push({ ...base, why: 'skipShape' }); continue; }
    const hc = familyAgreement(f, held, current);
    base.from = current;
    base.heldCurrent = hc.sum;
    if (fit.length === 0) {
      stats.heldN += hc.n; stats.heldCurrent += hc.sum; stats.heldNew += hc.sum;
      results.push({ ...base, heldNew: hc.sum, why: 'noData' });
      continue;
    }
    const choice = choosePractice(f, fit, current, anchorStrength(f, input.samples), input.weight ?? PRACTICE_WEIGHT);
    const hn = familyAgreement(f, held, choice);
    const fitC = familyAgreement(f, fit, current);
    stats.fitN += fitC.n;
    const isSame = closeness(f, choice, current) === 1;
    const why: PracticeFamilyResult['why'] = isSame ? 'noChange' : hn.n < PRACTICE_MIN_HELD ? 'fewHeld' : hn.sum > hc.sum + 1e-9 ? 'adopted' : 'notBetter';
    const adopted = why === 'adopted';
    stats.heldN += hc.n;
    stats.heldCurrent += hc.sum;
    stats.heldNew += adopted ? hn.sum : hc.sum;
    results.push({ ...base, heldNew: hn.sum, to: choice, adopted, why });
    if (!adopted) continue;
    // 寫進練習層：這一族的每一條軸、每一個角色（和第 1 層一樣 → 從練習層拿掉）。
    const vec = vectorOf(f, choice);
    for (const role of f.roles) {
      for (const [key, value] of Object.entries(vec)) {
        const layer1Value = valueAt([input.layer1], role, key as KnobKey);
        const bucket = (next.roles[role] ??= {}) as Record<string, Value>;
        if (same(layer1Value, value)) delete bucket[key];
        else bucket[key] = value;
        // 舊練習層放在 sides 的同一個開關：拿掉（roles 已經寫好了）。
        const sideBucket = next.sides[sideOf(role)] as Record<string, Value> | undefined;
        if (sideBucket && key in sideBucket) delete sideBucket[key];
      }
    }
    const text = describeKnob(choice.key, choice.value, whoOfFamily(f));
    changes.push(text ?? `${f.zh}：改回和百科AI 一樣`);
  }
  const clean = <T extends Record<string, KnobValues | undefined>>(o: T): T | undefined => {
    const out: Record<string, KnobValues> = {};
    for (const [k, v] of Object.entries(o)) if (v && Object.keys(v).length) out[k] = v;
    return Object.keys(out).length ? (out as T) : undefined;
  };
  const sides = clean(next.sides);
  const rolesRaw = clean(next.roles);
  let roles: PracticeLayer['roles'];
  if (rolesRaw) {
    roles = {};
    for (const r of ARENA_ROLES) if (rolesRaw[r]) roles[r] = rolesRaw[r];
  }
  const layer = sides || roles ? { ...(sides ? { sides } : {}), ...(roles ? { roles } : {}) } : undefined;
  return { layer, changed: results.some((r) => r.adopted), families: results, changes, stats };
}
