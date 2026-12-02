/**
 * 不變量 INV-LOCK、INV-KN-T、INV-KN-V（2026-12-02，站長「0>5 o 這種都是很基本的 鐵邏輯規則 不能犯的」，模擬瓦 FPPNS-4-1：
 * AI騎士_HAO 帶了湖主 0家、沒帶 0家 驗過是好人的 5家）。
 *
 *   INV-LOCK  正式的每一份參數（預設＋任何環境變數、每一種真人桌、每一位 AI騎士 每個角色／陣營的開關、網站上即時調的第 2 層、
 *             `createKnightAgent` 疊出來的）鐵邏輯閘門都開著（`IronLogic.ts`）。
 *   INV-KN-T  AI騎士 藍方隊長的提議（殘差層／模仿層、心情層之後）過引擎的每一道邏輯閘門（`arena/knightAgent.blueGateBreach`）：
 *             擂台（`playTable`，練習局、房間同一個 `KnightAgent`）、練習局那條路（`createKnightAgent`）、模擬瓦「AI騎士 會派」（`aiPicks`）。
 *   INV-KN-V  AI騎士 藍方的票（R3 起、非強制）不贊成引擎投票閘門要反對的隊（`goodVoteGate`，閘門一律開）。
 *
 * 只記計數（沒有局號、沒有名字）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { getDefaultAgentTuning, AGENT_TUNING_ENV, type AgentTuning } from '../AgentTuning';
import { seededRandom, withSeededRandom } from '../benchmark/agreement';
import { seatId } from '../benchmark/replayObservation';
import { ironLogicOff, IRON_LOGIC_GATE_KEYS, isIronLogicKey } from '../IronLogic';
import { goodVoteGate } from '../LogicGates';
import { doomedProposal } from '../MerlinCover';
import { merlinReuseProposal } from '../MerlinLoyalStyle';
import { gatedThumb83Exempt } from '../Round83';
import { PROFILE_OVERRIDES, tuningForOpponent, type OpponentType } from '../humanProfile';
import { SelfPlayEngine } from '../SelfPlayEngine';
import type { AgentAction, PlayerObservation } from '../types';
import { HeuristicAgent } from '../HeuristicAgent';
import { BLUE_LOGIC_GATES, blueGateBreach } from '../../arena/knightAgent';
import { createKnightAgent, knightTuningOverrides, listKnights, setLiveKnightAdjustProvider, type Knight, type LiveKnightAdjustOverlay } from '../../arena/knights';
import { ARENA_ROLES, resolveProfileTuning, type ArenaSide } from '../../arena/profile';
import { playTable, quietly, type Entrant } from '../../arena/table';
import { buildSimBank, type SimBank } from '../../bots/simulation/bank';
import { aiPicks, decisionObservation } from '../../bots/simulation/aiRead';
import { isRed } from '../../bots/simulation/scenario';
import type { Ledger } from './ledger';

const isBlue = (obs: PlayerObservation): boolean => (obs.seatTeam ?? obs.myTeam) === 'good';

/** 有殘差層／模仿層的 AI騎士（正式名冊）。 */
export function layeredKnights(): Knight[] {
  return listKnights().filter((k) => k.profile?.residual || k.profile?.imitation || k.profile?.imitation4);
}

/** 梅林照站長裁定可以帶自己看到的紅的提議（同 INV-T1／INV-M1 登記的例外）：第 1–2 局一定被否決的提議、照派成功的隊、第 83 回合的拇指。 */
const MERLIN_COVER = 'Merlin owner-ruled cover (the INV-T1 / INV-M1 exemptions)';
/** 梅林在隊上照忠臣贊成（同 INV-V1，站長 2026-10-30）。 */
const MERLIN_ON_TEAM = 'Merlin on-team normal vote (owner 10/30)';

export type KnightVerdict = { breach: string | null; exempt?: string };

/** 藍方隊長派 `team`：破了哪一道閘門、是不是登記的例外（紅方 → 都沒有）。 */
export function knightTeamVerdict(obs: PlayerObservation, team: readonly string[]): KnightVerdict {
  const breach = blueGateBreach(obs, team);
  if (!breach) return { breach: null };
  if (obs.myRole === 'merlin' && (breach === 'mustFail' || breach === 'merlinRed')
    && (doomedProposal(obs) || merlinReuseProposal(obs, team) || gatedThumb83Exempt(getDefaultAgentTuning(), obs, team))) {
    return { breach, exempt: MERLIN_COVER };
  }
  return { breach };
}

/** 藍方投票：贊成而投票閘門要反對 → breach（強制局、第 1–2 局、梅林在隊上的「正常票內白」是登記的例外）。 */
export function knightVoteVerdict(obs: PlayerObservation, vote: boolean): KnightVerdict {
  if ((obs.failCount ?? 0) >= 4) return { breach: null, exempt: 'forced fifth proposal (no vote is held)' };
  if ((obs.currentRound ?? 1) <= 2) return { breach: null, exempt: 'R1-R2 normal vote (D3)' };
  const gate = vote ? goodVoteGate(obs, BLUE_LOGIC_GATES) : null;
  if (!gate) return { breach: null };
  if (gate === 'mustFail' && obs.myRole === 'merlin' && (obs.proposedTeam ?? []).includes(obs.myPlayerId)) return { breach: gate, exempt: MERLIN_ON_TEAM };
  return { breach: gate };
}

/** 一個決定記進 INV-KN-T／INV-KN-V（紅方、不是派隊／投票的決定不記）。 */
export function recordKnightDecision(L: Ledger, obs: PlayerObservation, a: AgentAction, path: string): void {
  if (!isBlue(obs)) return;
  let id: string;
  let v: KnightVerdict;
  if (a.type === 'team_select') {
    id = 'INV-KN-T';
    v = knightTeamVerdict(obs, a.teamIds);
  } else if (a.type === 'team_vote' && obs.gamePhase === 'team_vote') {
    id = 'INV-KN-V';
    v = knightVoteVerdict(obs, a.vote);
  } else return;
  if (v.exempt) {
    L.record(id, { exempt: v.exempt });
    if (v.breach) L.inc(`${id}.${path}.exempt.${v.breach}`);
    return;
  }
  L.record(id, { violated: v.breach !== null });
  if (v.breach) L.inc(`${id}.${path}.${v.breach}.${obs.myRole}`);
}

export interface KnightSelfPlayOptions {
  seed: string;
  games: number;
}

/** 擂台：每一局 10 個座位各抽一位 AI騎士（照種子），每一個藍方提議／投票都檢查。 */
export async function auditKnightSelfPlay(opts: KnightSelfPlayOptions, L: Ledger): Promise<void> {
  const knights = layeredKnights();
  const engine = new SelfPlayEngine();
  for (let g = 0; g < opts.games; g++) {
    const r = seededRandom(`${opts.seed}|${g}|pick`);
    const seats: Entrant[] = Array.from({ length: 10 }, () => {
      const k = knights[Math.floor(r() * knights.length)];
      return { id: k.id, profile: k.profile ?? null };
    });
    await quietly(() => playTable(engine, seats, `${opts.seed}|${g}`, undefined, (obs, a) => recordKnightDecision(L, obs, a, 'arena')));
    L.inc('games.knights');
  }
}

let bankCache: SimBank | null = null;
/** 模擬瓦題庫（`sim_bank.json`）。 */
export function loadSimBank(): SimBank {
  if (!bankCache) bankCache = buildSimBank(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../sim_bank.json'), 'utf8')));
  return bankCache;
}

export interface BankSpot { game: number; seat: number; proposal: number }

/** 題庫裡藍方當隊長、第 3 局起的派隊點（照種子抽 `n` 個；站長回報的 FPPNS-4-1 一定在第一個）。 */
export function blueLeaderSpots(bank: SimBank, n: number, seed: string): BankSpot[] {
  const all: BankSpot[] = [];
  bank.games.forEach((g, gi) => {
    for (const p of g.proposals) if (p.round >= 3 && !isRed(g.seatRoles[p.leaderSeat - 1])) all.push({ game: gi, seat: p.leaderSeat, proposal: p.globalIndex });
  });
  const out = shuffle(all, seed).slice(0, n);
  const fp = bank.byId.get('FPPNS');
  const p = fp === undefined ? undefined : bank.games[fp].proposals.find((x) => x.round === 4 && x.attempt === 1);
  if (fp !== undefined && p) {
    const i = out.findIndex((s) => s.game === fp && s.proposal === p.globalIndex);
    if (i >= 0) out.splice(i, 1);
    out.unshift({ game: fp, seat: p.leaderSeat, proposal: p.globalIndex });
  }
  return out;
}

/** 題庫裡藍方投票、第 3 局起非強制的點（每個提議輪一位藍方座位；照種子抽 `n` 個）。 */
export function blueVoterSpots(bank: SimBank, n: number, seed: string): BankSpot[] {
  const all: BankSpot[] = [];
  bank.games.forEach((g, gi) => {
    const blue = g.seatRoles.map((r, i) => (isRed(r) ? 0 : i + 1)).filter((s) => s > 0);
    for (const p of g.proposals) if (p.round >= 3 && !p.forced) all.push({ game: gi, seat: blue[p.globalIndex % blue.length], proposal: p.globalIndex });
  });
  return shuffle(all, seed).slice(0, n);
}

function shuffle<T>(xs: readonly T[], seed: string): T[] {
  const r = seededRandom(seed);
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export interface KnightBankOptions {
  seed: string;
  /** 每一位騎士派隊的題目數。 */
  leads: number;
  /** 每一位騎士投票的題目數。 */
  votes: number;
  /** 也跑模擬瓦「AI騎士 會派」（比較慢）。 */
  reveal: boolean;
}

/** 題庫的局面：每一位 AI騎士 走練習局那條路（`createKnightAgent`）派隊、投票，和模擬瓦「AI騎士 會派」。 */
export async function auditKnightBank(opts: KnightBankOptions, L: Ledger): Promise<void> {
  const bank = loadSimBank();
  const leads = blueLeaderSpots(bank, opts.leads, `${opts.seed}|leads`);
  const voters = blueVoterSpots(bank, opts.votes, `${opts.seed}|votes`);
  for (const k of layeredKnights()) {
    for (const s of leads) {
      const g = bank.games[s.game];
      const obs = decisionObservation(g, s.seat, { kind: 'team_select', proposal: s.proposal });
      const agent = createKnightAgent(seatId(s.seat), k.id, g.seatRoles[s.seat - 1], 'good', undefined, { residual: true });
      recordKnightDecision(L, obs, withSeededRandom(`${opts.seed}|${g.id}|${s.proposal}|${k.id}|lead`, () => agent.act(obs)), 'practice');
      if (!opts.reveal) continue;
      const picks = await aiPicks(g, s.seat, { kind: 'team_select', proposal: s.proposal }, { knightId: k.id, samples: 1, probe: 1, yieldFn: async () => undefined });
      const team = picks?.picks[0]?.seats;
      if (team) recordKnightDecision(L, obs, { type: 'team_select', teamIds: team.map(seatId) }, 'reveal');
    }
    for (const s of voters) {
      const g = bank.games[s.game];
      const obs = decisionObservation(g, s.seat, { kind: 'team_vote', proposal: s.proposal });
      const agent = createKnightAgent(seatId(s.seat), k.id, g.seatRoles[s.seat - 1], 'good', undefined, { residual: true });
      recordKnightDecision(L, obs, withSeededRandom(`${opts.seed}|${g.id}|${s.proposal}|${k.id}|vote`, () => agent.act(obs)), 'practice');
    }
  }
}

const OPPONENTS = Object.keys(PROFILE_OVERRIDES) as OpponentType[];
const SIDES: readonly ArenaSide[] = ['good', 'evil'];

function lockRecord(L: Ledger, where: string, t: Readonly<Partial<AgentTuning>>): void {
  const off = ironLogicOff(t);
  L.record('INV-LOCK', { violated: off.length > 0 });
  if (off.length > 0) L.inc(`LOCK.${where}.${off.join('+')}`);
}

/** INV-LOCK：正式的每一份參數鐵邏輯閘門都開著（含想用環境變數、網站第 2 層關掉的情況）。 */
export function checkIronLogicLock(L: Ledger): void {
  const offEnv: NodeJS.ProcessEnv = {};
  for (const k of IRON_LOGIC_GATE_KEYS) offEnv[AGENT_TUNING_ENV[k]] = '0';
  lockRecord(L, 'default+env', getDefaultAgentTuning(offEnv));
  lockRecord(L, 'default', getDefaultAgentTuning());
  for (const o of OPPONENTS) {
    const leaked = Object.keys(PROFILE_OVERRIDES[o]).filter(isIronLogicKey);
    L.record('INV-LOCK', { violated: leaked.length > 0 });
    if (leaked.length > 0) L.inc(`LOCK.humanTable.${o}.overrides`);
    lockRecord(L, `humanTable.${o}`, tuningForOpponent(o));
    lockRecord(L, `humanTable.${o}.agent`, new HeuristicAgent('P1', undefined, undefined, PROFILE_OVERRIDES[o]).tuning);
  }
  // 網站上即時調的第 2 層想把閘門關掉。
  const off = Object.fromEntries(IRON_LOGIC_GATE_KEYS.map((k) => [k, false]));
  for (const live of [false, true]) {
    setLiveKnightAdjustProvider(live ? (): LiveKnightAdjustOverlay => ({ overrides: off, sides: { good: off, evil: off } }) : null);
    try {
      for (const k of listKnights()) {
        for (const side of SIDES) {
          for (const role of ARENA_ROLES) {
            const ov = knightTuningOverrides(k.id, role, side);
            const leaked = Object.keys(ov).filter(isIronLogicKey);
            L.record('INV-LOCK', { violated: leaked.length > 0 });
            if (leaked.length > 0) L.inc(`LOCK.knight${live ? '.live' : ''}.overrides`);
            if (!live) lockRecord(L, 'knight.profile', resolveProfileTuning(k.profile ?? null, role, side));
            for (const o of OPPONENTS) {
              lockRecord(L, `knight${live ? '.live' : ''}.agent.${o}`, createKnightAgent('P1', k.id, role, side, { ...PROFILE_OVERRIDES[o], ...off }, { residual: false }).tuning);
            }
          }
        }
      }
    } finally {
      setLiveKnightAdjustProvider(null);
    }
  }
}
