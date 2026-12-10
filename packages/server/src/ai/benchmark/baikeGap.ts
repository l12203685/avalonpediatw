/**
 * 真人歷史決策 × 現行 AI騎士_百科 的逐點比對（站長 2026-12-10：「你真的有從過去真人的歷史決策分支去找出與 百科AI騎士 不同的地方嗎」）。
 *
 * 11/25 的重播（`scripts/playerAgreement.ts`、`scripts/roleSpots.ts`）用的機器人是 `makeAgentFor`：
 * `new HeuristicAgent(id, _, _, PROFILE_OVERRIDES[桌層])`。這裡多一種「照正式機建構 AI騎士_百科」的機器人：
 *
 *   knight-baike       練習台（`PRACTICE-…` 房）的百科：`createKnightAgent(id, 'baike', 角色, 陣營, overridesForTable(桌層, { practice: true }))`
 *   knight-baike-room  一般房間的百科：同上，`practice: false`（= `PROFILE_OVERRIDES[桌層]`）
 *
 * 正式機（`GameServer.applyOpponentProfile`／`restoreLiveRoom`）對預設的百科是 `new HeuristicAgent(id, _, _, overridesForTable(…))`，
 * 其他騎士才走 `createKnightAgent`；百科在名冊裡沒有 profile（`knights.ts` 的 `BAIKE.profile = null`），`createKnightAgent` 對它回傳的就是
 * 同一個 HeuristicAgent（只多 `stripIronLogic`，桌層本來就沒有鐵邏輯的鍵）——沒有 `KnightAgent` 殘差層／心情層。鐵邏輯（`IronGate`）、
 * 觀察者規則（`ObserverRules`）、邏輯閘門（`LogicGates`）、各回合規則（Round91…99）都在 HeuristicAgent／ForwardAgent 裡面，
 * 兩種機器人都會經過；差別在桌層開關（練習台另加 `PRACTICE_ROOM_READING`）與跑的是不是現在的程式。
 *
 * 機器人有每局記憶：`agreement.replaySeat` 每個座位每局新建一個、照時間順序餵那個座位當時看得到的觀察（`buildReplayObservation`）。
 *
 * 本檔是純函式（不讀檔、不碰玩家名字）；跑全部真人局在 `scripts/roleSpots.ts gap`。
 */
import { createHash } from 'crypto';
import { DEFAULT_KNIGHT_ID, createKnightAgent } from '../../arena/knights';
import { HeuristicAgent } from '../HeuristicAgent';
import { ironGateStats } from '../IronGate';
import { PROFILE_OVERRIDES, overridesForTable, type OpponentType } from '../humanProfile';
import type { AgentAction, PlayerObservation } from '../types';
import {
  explainAssassination,
  explainLakeClaim,
  explainLakeTarget,
  explainQuestCard,
  explainTeamProposal,
  explainTeamVote,
  type DecisionExplanation,
} from '../explain';
import { replaySeat, withSeededRandom, type AgentFactory, type BenchmarkAgent, type DecisionContext, type DecisionOutcome, type SeatContext } from './agreement';
import { disagreementKind, spotFromOutcome, type Profile } from './playerAgreement';
import { seatId } from './replayObservation';
import type { ReplayGame } from './sheetsReplay';

// ── 機器人的種類 ─────────────────────────────────────────

/** `--agent`：heuristic = 11/25 那一套（預設，行為不變）；knight-baike = 練習台的百科；knight-baike-room = 一般房間的百科。 */
export const AGENT_KINDS = ['heuristic', 'knight-baike', 'knight-baike-room'] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

export function parseAgentKind(raw: string): AgentKind {
  if ((AGENT_KINDS as readonly string[]).includes(raw)) return raw as AgentKind;
  throw new Error(`unknown --agent ${raw} (use ${AGENT_KINDS.join(', ')})`);
}

export const AGENT_KIND_ZH: Readonly<Record<AgentKind, string>> = {
  heuristic: '11/25 那一套：HeuristicAgent(id, _, _, PROFILE_OVERRIDES[桌層])',
  'knight-baike': "練習台的 AI騎士_百科：createKnightAgent(id, 'baike', 角色, 陣營, overridesForTable(桌層, { practice: true }))",
  'knight-baike-room': "一般房間的 AI騎士_百科：createKnightAgent(id, 'baike', 角色, 陣營, overridesForTable(桌層, { practice: false }))",
};

/**
 * 一種機器人在一張桌（桌層 `opp`）的 factory。`profile` = 'ai' 一律是基準線 `new HeuristicAgent(id)`（自我對打那一套，和 `--agent` 無關）。
 * heuristic／human 和 11/25 的 `makeAgentFor('human', opp)` 完全一樣。
 */
export function agentFactoryFor(kind: AgentKind, profile: Profile, opp: OpponentType): (id: string, seat?: SeatContext) => HeuristicAgent {
  if (profile === 'ai') return (id) => new HeuristicAgent(id);
  if (kind === 'heuristic') return (id) => new HeuristicAgent(id, undefined, undefined, PROFILE_OVERRIDES[opp]);
  const base = overridesForTable(opp, { practice: kind === 'knight-baike' });
  // 同 GameServer.applyOpponentProfile：角色剛發好，照這一局的角色、陣營建；殘差層照正式機的預設（百科沒有殘差層）。
  return (id, seat) => createKnightAgent(id, DEFAULT_KNIGHT_ID, seat?.role ?? null, seat?.side ?? null, { ...base });
}

// ── 鐵邏輯有沒有換掉 ───────────────────────────────────────

function ironFixCount(): number {
  return ironGateStats.teamFixed + ironGateStats.voteFixed + ironGateStats.lakeFixed + ironGateStats.declareFixed;
}

/** 包一層：記下最近一次決策裡鐵邏輯閘門（`IronGate.ts`）換掉了幾次動作（只讀計數，不改決策）。 */
export class IronTrackedAgent implements BenchmarkAgent {
  lastIronFixes = 0;
  constructor(readonly inner: BenchmarkAgent) {}

  private track<T>(fn: () => T): T {
    const before = ironFixCount();
    try {
      return fn();
    } finally {
      this.lastIronFixes = ironFixCount() - before;
    }
  }

  onGameStart(obs: PlayerObservation): void { this.inner.onGameStart(obs); }
  act(obs: PlayerObservation): AgentAction { return this.track(() => this.inner.act(obs)); }
  pickLakeTarget(obs: PlayerObservation, validTargets?: readonly string[]): string { return this.track(() => this.inner.pickLakeTarget(obs, validTargets)); }
  declareLake(obs: PlayerObservation, targetId: string, trueFaction: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    return this.track(() => this.inner.declareLake(obs, targetId, trueFaction));
  }
}

// ── 匿名局號 ─────────────────────────────────────────────

/** 局號 → 匿名 id（sha256(salt|局號) 前 12 碼）。同一個 salt 每次一樣；salt 不公開就推不回局號。 */
export function anonGameId(gameId: string, salt: string): string {
  return createHash('sha256').update(`${salt}|${gameId}`).digest('hex').slice(0, 12);
}

// ── 理由 ─────────────────────────────────────────────────

/** 一句話：白話理由（explainPlain）的「所以它選了什麼」優先；沒有就用原始理由＋規則。 */
export function oneLineReason(e: DecisionExplanation): string {
  const rule = e.rule && !/^前向推理：評估/.test(e.rule) ? `（${e.rule}）` : '';
  const t = (e.plain?.choice ?? `${e.reason}${rule}`).replace(/\s+/g, ' ').trim();
  return t.length > 200 ? `${t.slice(0, 198)}…` : t;
}

/** 這個決策點機器人的理由（用做決定的那一個機器人；解釋本身用影子機器人重算，不動它的記憶）。 */
export function reasonOf(o: DecisionOutcome, ctx: DecisionContext): string | undefined {
  const agent = ctx.agent instanceof IronTrackedAgent ? ctx.agent.inner : ctx.agent;
  if (!(agent instanceof HeuristicAgent)) return undefined;
  const { obs } = ctx;
  try {
    return withSeededRandom(`${ctx.seed}|explain`, () => {
      switch (o.type) {
        case 'team': return oneLineReason(explainTeamProposal(obs, o.agent.split(',').filter(Boolean).map((x) => seatId(Number(x))), agent));
        case 'vote': return oneLineReason(explainTeamVote(obs, o.agent === 'approve', agent));
        case 'quest': case 'questOpen': return oneLineReason(explainQuestCard(obs, o.agent === 'fail' ? 'fail' : 'success', agent));
        case 'lakeTarget': return oneLineReason(explainLakeTarget(obs, seatId(Number(o.agent)), ctx.validTargets ?? [], agent.tuning));
        case 'lakeClaim': {
          const claim = o.agent === 'good' || o.agent === 'evil' ? o.agent : null;
          return oneLineReason(explainLakeClaim(obs, ctx.lakeTargetId ?? '', ctx.truth, claim, agent.tuning));
        }
        case 'assassinate': return o.agent ? oneLineReason(explainAssassination(obs, seatId(Number(o.agent)), agent)) : undefined;
        default: return undefined;
      }
    });
  } catch (err) {
    return `（解釋失敗：${(err as Error).message}）`;
  }
}

// ── 每個決策點的輸出 ───────────────────────────────────────

/** 一個決策點（沒有名字；局號是雜湊）。 */
export interface GapSpot {
  game: string;
  seat: number;
  role: string;
  side: 'good' | 'evil';
  type: DecisionOutcome['type'];
  round: number;
  attempt?: number;
  human: string;
  agent: string;
  match: boolean;
  jaccard?: number;
  /** questOpen：失敗張數 ÷ 隊上紅方人數。 */
  humanFailShare?: number;
  /** 不同的種類（`playerAgreement.disagreementKind`；相同 = null）。 */
  disagreementKind: string | null;
  /** 這一步鐵邏輯閘門換掉了機器人原本的動作。 */
  ironFixed: boolean;
  /** 機器人的一句理由（`reasons` 決定哪些點有）。 */
  reason?: string;
  tier: string;
  agentKind: AgentKind;
}

export type ReasonMode = 'none' | 'diff' | 'all';

export interface GapOptions {
  kind: AgentKind;
  /** 桌層（`playerAgreement.opponentOf`）。 */
  opp: OpponentType;
  salt: string;
  reasons?: ReasonMode;
  /** 只重播這些座位（預設全部）。 */
  seats?: readonly number[];
  /** 也記紅方看不出是誰出的任務牌（`openQuestCards`）。 */
  openQuestCards?: boolean;
}

/** 一局真人局 → 每個座位每個決策點（同 `roleSpots` 的座位重播），附百科的選擇、不同的種類、理由。 */
export function gapSpotsForGame(game: ReplayGame, opts: GapOptions): GapSpot[] {
  const reasons = opts.reasons ?? 'diff';
  const make = agentFactoryFor(opts.kind, 'human', opts.opp);
  const factory: AgentFactory = (id, seat) => new IronTrackedAgent(make(id, seat));
  const gid = anonGameId(game.id, opts.salt);
  const out: GapSpot[] = [];
  const seats = opts.seats ?? Array.from({ length: game.playerCount }, (_, i) => i + 1);
  for (const seat of seats) {
    replaySeat(game, seat, {
      makeAgent: factory,
      openQuestCards: opts.openQuestCards,
      onDecision: (o, ctx) => {
        const ironFixed = ctx.agent instanceof IronTrackedAgent && ctx.agent.lastIronFixes > 0;
        const want = o.type !== 'questOpen' && (reasons === 'all' || (reasons === 'diff' && !o.match));
        const reason = want ? reasonOf(o, ctx) : undefined;
        const kindOf = o.type === 'questOpen' ? null : disagreementKind(spotFromOutcome(o, '', 'human', opts.opp));
        out.push({
          game: gid, seat: o.seat, role: o.role, side: o.side, type: o.type, round: o.round,
          ...(o.attempt !== undefined ? { attempt: o.attempt } : {}),
          human: o.human, agent: o.agent, match: o.match,
          ...(o.jaccard !== undefined ? { jaccard: Math.round(o.jaccard * 1000) / 1000 } : {}),
          ...(o.humanFailShare !== undefined ? { humanFailShare: o.humanFailShare } : {}),
          disagreementKind: kindOf,
          ironFixed,
          ...(reason !== undefined ? { reason } : {}),
          tier: opts.opp, agentKind: opts.kind,
        });
      },
    });
  }
  return out;
}

// ── 匿名的分情境彙總 ───────────────────────────────────────

export interface GapCell {
  n: number;
  same: number;
  /** same / n（百分比，一位小數）。 */
  samePct: number;
  /** 鐵邏輯換掉的點數。 */
  ironFixed: number;
  /** 派隊：Jaccard 平均。 */
  jaccardMean?: number;
}

export interface GapSummary {
  /** 決策 → 格子（questOpen 不算相同率）。 */
  byType: Record<string, GapCell>;
  /** `決策|陣營|角色|輪次` → 格子。 */
  bySituation: Record<string, GapCell>;
  /** 不同的種類（全部決策），次數排序。 */
  topKinds: Array<{ kind: string; count: number; share: number; ironFixed: number }>;
  /** questOpen：紅方看不出誰出失敗的任務，百科出失敗的比例 vs 真人的期望比例。 */
  questOpen?: { n: number; agentFailPct: number; humanFailPct: number };
}

const roundBandOf = (round: number): string => (round <= 2 ? `R${round}` : 'R3+');

function cellOf(xs: readonly GapSpot[]): GapCell {
  const same = xs.filter((s) => s.match).length;
  const jac = xs.filter((s) => s.jaccard !== undefined);
  return {
    n: xs.length, same, samePct: xs.length ? Math.round((1000 * same) / xs.length) / 10 : 0,
    ironFixed: xs.filter((s) => s.ironFixed).length,
    ...(jac.length ? { jaccardMean: Math.round((1000 * jac.reduce((a, s) => a + (s.jaccard ?? 0), 0)) / jac.length) / 1000 } : {}),
  };
}

function groupBy(xs: readonly GapSpot[], key: (s: GapSpot) => string): Map<string, GapSpot[]> {
  const m = new Map<string, GapSpot[]>();
  for (const s of xs) { const k = key(s); const a = m.get(k); if (a) a.push(s); else m.set(k, [s]); }
  return m;
}

/** 決策點 → 匿名彙總（沒有局號、沒有理由原文）。 */
export function summarizeGap(spots: readonly GapSpot[], topKinds = 40): GapSummary {
  const scored = spots.filter((s) => s.type !== 'questOpen');
  const byType: Record<string, GapCell> = {};
  for (const [k, xs] of [...groupBy(scored, (s) => s.type)].sort()) byType[k] = cellOf(xs);
  const bySituation: Record<string, GapCell> = {};
  for (const [k, xs] of [...groupBy(scored, (s) => `${s.type}|${s.side}|${s.role}|${roundBandOf(s.round)}`)].sort((a, b) => a[0].localeCompare(b[0]))) bySituation[k] = cellOf(xs);
  const diffs = scored.filter((s) => !s.match && s.disagreementKind);
  const kinds = [...groupBy(diffs, (s) => s.disagreementKind!)]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, topKinds)
    .map(([kind, xs]) => ({ kind, count: xs.length, share: diffs.length ? Math.round((1000 * xs.length) / diffs.length) / 10 : 0, ironFixed: xs.filter((s) => s.ironFixed).length }));
  const open = spots.filter((s) => s.type === 'questOpen');
  return {
    byType, bySituation, topKinds: kinds,
    ...(open.length ? {
      questOpen: {
        n: open.length,
        agentFailPct: Math.round((1000 * open.filter((s) => s.agent === 'fail').length) / open.length) / 10,
        humanFailPct: Math.round((1000 * open.reduce((a, s) => a + (s.humanFailShare ?? 0), 0)) / open.length) / 10,
      },
    } : {}),
  };
}

const TYPE_ZH: Readonly<Record<string, string>> = { team: '派隊', vote: '投票', quest: '出任務', lakeTarget: '湖中目標', lakeClaim: '湖中宣告', assassinate: '刺殺' };
const SIDE_ZH: Readonly<Record<string, string>> = { good: '藍方', evil: '紅方' };
const ROLE_NAME: Readonly<Record<string, string>> = {
  merlin: '梅林', percival: '派西維爾', loyal: '忠臣', assassin: '刺客', morgana: '莫甘娜', mordred: '莫德雷德', oberon: '奧伯倫',
};

/** 彙總 → markdown（匿名：只有格子與種類的次數）。 */
export function gapSummaryMd(sum: GapSummary, meta: Readonly<Record<string, unknown>>): string {
  const L: string[] = [];
  L.push('# 真人歷史決策 × AI騎士_百科：同一個局面的決策相同比例（匿名彙總）', '');
  L.push(`產生：${String(meta.generatedAt ?? '')}｜程式 ${String(meta.gitSha ?? '').slice(0, 9)}｜${String(meta.games ?? '?')} 局、${String(meta.spots ?? '?')} 個決策點`, '');
  L.push(`**機器人**：${String(meta.agentDesc ?? meta.agent ?? '')}`, '');
  L.push('**做法**：網站真人局的每一個座位，用 `agreement.replaySeat` 重播：機器人只拿到那個座位當時看得到的資訊（公開紀錄＋自己角色的資訊；刺殺時紅方開牌），每個座位每局新建一個、照時間順序餵觀察，每個決策點獨立比（之後照真人的牌譜走）。投票每一張都算（不只異常票），出任務只算紅方而且牌可以確定的。', '');
  L.push('## 各決策', '');
  L.push('| 決策 | 樣本 | 相同 | 相同% | 鐵邏輯換掉 | 派隊 Jaccard |');
  L.push('|---|---|---|---|---|---|');
  for (const [t, c] of Object.entries(sum.byType)) L.push(`| ${TYPE_ZH[t] ?? t} | ${c.n} | ${c.same} | ${c.samePct.toFixed(1)}% | ${c.ironFixed} | ${c.jaccardMean?.toFixed(3) ?? '—'} |`);
  if (sum.questOpen) L.push('', `紅方看不出是誰出失敗的任務（${sum.questOpen.n} 個座位）：百科出失敗 ${sum.questOpen.agentFailPct}%，真人期望 ${sum.questOpen.humanFailPct}%（失敗張數 ÷ 隊上紅方人數）。`);
  L.push('', '## 最常見的不同', '');
  L.push('| # | 種類 | 次數 | 佔所有不同 | 其中鐵邏輯換掉 |');
  L.push('|---|---|---|---|---|');
  sum.topKinds.forEach((k, i) => L.push(`| ${i + 1} | ${k.kind} | ${k.count} | ${k.share}% | ${k.ironFixed} |`));
  L.push('', '## 分情境（決策 × 陣營 × 角色 × 輪次；樣本 ≥ 20）', '');
  L.push('| 決策 | 陣營 | 角色 | 輪次 | 樣本 | 相同% | 鐵邏輯換掉 |');
  L.push('|---|---|---|---|---|---|---|');
  for (const [k, c] of Object.entries(sum.bySituation)) {
    if (c.n < 20) continue;
    const [t, side, role, band] = k.split('|');
    L.push(`| ${TYPE_ZH[t] ?? t} | ${SIDE_ZH[side] ?? side} | ${ROLE_NAME[role] ?? role} | ${band} | ${c.n} | ${c.samePct.toFixed(1)}% | ${c.ironFixed} |`);
  }
  L.push('');
  return L.join('\n');
}
