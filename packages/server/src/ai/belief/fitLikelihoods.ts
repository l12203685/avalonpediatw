/**
 * 信念概似表的統計（從 `scripts/fitBeliefLikelihoods.ts` 原封不動搬出來，讓腳本、量測與測試共用同一份）。
 * 只數彙總次數：不含名字、不含單局紀錄。表的說明見那支腳本的開頭。
 */
import { createHash } from 'crypto';
import { campOf } from '../benchmark/sheetsReplay';
import type { Role } from '@avalon/shared';
import { inFacetTop, type StrongCohorts } from '../infl/strongCohort';

/** The fields the tables read (a `ReplayGame` has them; bot games are converted to it). */
export interface FitGame {
  seatRoles: Role[];
  proposals: { round: number; leaderSeat: number; teamSeats: number[]; forced: boolean; votesReliable: boolean; votes: boolean[] }[];
  quests: { round: number; teamSeats: number[]; failCount: number }[];
  lakes: { holderSeat: number; targetSeat: number; claim: 'good' | 'evil' | null }[];
}

export interface Selector { vote: (g: number, seat: number) => boolean; lead: (g: number, seat: number) => boolean; lake: (g: number, seat: number) => boolean }

type Cells = Record<string, [number, number]>;
export interface Tables {
  vote: Cells; proposal: Record<string, number>; mission: Record<string, number[]>; redLake: Cells;
  voteRole: Cells; proposalRole: Record<string, number>; voteKey: Cells; voteAlone: Cells; voteBite: Cells;
}
export const ALL: Selector = { vote: () => true, lead: () => true, lake: () => true };

export function fitTables(games: readonly FitGame[], sel: Selector = ALL): Tables {
const vote: Record<string, [number, number]> = {};
const proposal: Record<string, number> = {};
const mission: Record<string, number[]> = {};
const redLake: Record<string, [number, number]> = {};
const voteRole: Record<string, [number, number]> = {};
const voteKey: Record<string, [number, number]> = {};
const voteAlone: Record<string, [number, number]> = {};
const voteBite: Record<string, [number, number]> = {};
const proposalRole: Record<string, number> = {};
const bump = (t: Record<string, [number, number]>, k: string, hit: boolean): void => { const v = (t[k] ??= [0, 0]); if (hit) v[0]++; v[1]++; };
const bucket = (round: number): string => (round <= 2 ? 'r12' : 'r3');

games.forEach((g, gi) => {
  const red = (seat: number): boolean => campOf(g.seatRoles[seat - 1]) === 'evil';
  // 10 人局：第 4 局要兩張失敗才算失敗。
  const failsBefore = (round: number): number => g.quests.filter((q) => q.round < round && q.failCount >= (q.round === 4 ? 2 : 1)).length;
  for (const p of g.proposals) {
    const reds = p.teamSeats.filter(red).length;
    if (p.teamSeats.includes(p.leaderSeat) && sel.lead(gi, p.leaderSeat)) {
      const k = p.teamSeats.filter((s) => s !== p.leaderSeat && red(s)).length;
      const key = `${red(p.leaderSeat) ? 'evil' : 'good'}|${bucket(p.round)}|${k}`;
      proposal[key] = (proposal[key] ?? 0) + 1;
      const role = g.seatRoles[p.leaderSeat - 1];
      if (role === 'merlin' || role === 'morgana') {
        const rk = `${role}|${bucket(p.round)}|${k}`;
        proposalRole[rk] = (proposalRole[rk] ?? 0) + 1;
      }
    }
    if (p.forced || !p.votesReliable) continue;
    // 鐵咬: the most recent failed mission before this round keeps all but one member X (off the team, not the leader).
    const failedBefore = g.quests.filter((q) => q.round < p.round && q.failCount >= (q.round === 4 ? 2 : 1));
    const lastFail = failedBefore[failedBefore.length - 1];
    const bitten = lastFail ? lastFail.teamSeats.filter((s) => !p.teamSeats.includes(s)) : [];
    if (bitten.length === 1 && bitten[0] !== p.leaderSeat && sel.vote(gi, bitten[0])) bump(voteBite, red(bitten[0]) ? 'evil' : 'good', p.votes[bitten[0] - 1]);
    for (let seat = 1; seat <= 10; seat++) {
      if (!sel.vote(gi, seat)) continue;
      const key = `${red(seat) ? 'evil' : 'good'}|${p.teamSeats.includes(seat) ? 'on' : 'off'}|${reds > 0 ? 'red' : 'clean'}|${bucket(p.round)}`;
      bump(vote, key, p.votes[seat - 1]);
      if (p.round >= 3 && failsBefore(p.round) >= 2) bump(voteKey, key.split('|').slice(0, 3).join('|'), p.votes[seat - 1]);
      if (p.round >= 3 && red(seat) && p.teamSeats.includes(seat)) {
        const cell = `evil|${reds === 1 ? 'alone' : 'ally'}`;
        bump(voteAlone, `${cell}|r3`, p.votes[seat - 1]);
        if (failsBefore(p.round) >= 2) bump(voteAlone, `${cell}|key`, p.votes[seat - 1]);
      }
      const role = g.seatRoles[seat - 1];
      if (role === 'merlin' || role === 'morgana') bump(voteRole, `${role}|${key.split('|').slice(1).join('|')}`, p.votes[seat - 1]);
    }
  }
  for (const q of g.quests) {
    const key = `${q.round}|${q.teamSeats.filter(red).length}`;
    const dist = (mission[key] ??= [0, 0, 0, 0, 0, 0]);
    dist[Math.min(5, q.failCount)]++;
  }
  for (const l of g.lakes) {
    if (!red(l.holderSeat) || l.claim === null || !sel.lake(gi, l.holderSeat)) continue;
    bump(redLake, red(l.targetSeat) ? 'evil' : 'good', l.claim === 'evil');
  }
});
return { vote, proposal, mission, redLake, voteRole, proposalRole, voteKey, voteAlone, voteBite };
}

// ── 牌譜總庫版的真人表（2026-12-08，站長裁定「改用總庫重算」） ─────────────────

/**
 * 現行真人表 `likelihoods.json` 帶的欄位。`fitTables` 另外會算 `voteKey`、`voteAlone`（第 17、24 回合替機器人表加的），
 * 真人表沒有這兩欄——`BayesBelief.voteProbIn` 看到真人表有 `voteKey` 就會改讀它，行為會跟著變。
 * 這次只換資料來源，所以總庫版的真人表照現行表的欄位輸出；要不要補這兩欄另外決定。
 */
export const HUMAN_TABLE_SECTIONS = ['vote', 'proposal', 'mission', 'redLake', 'voteRole', 'proposalRole', 'voteBite'] as const;

export interface HumanTableMeta {
  /** 來源說明（`TableGames.label`）。 */
  source: string;
  games: number;
  /** 用到的局裡最晚的日期——不是執行當天，這樣同一批局重跑的輸出逐位元相同。 */
  fittedAt: string;
  /** 用到的局的 SHA-256（`TableGames.digest`）。 */
  inputDigest: string;
  /**
   * 強者表才有：哪些座位算強者的 SHA-256（`strongSelectionDigest`）。強者是從每局資料集（開打前 PR、名字）對出來的，
   * 這部分不在 `inputDigest` 裡——例如座位更正（#462、#582）讓之後每一局的開打前 PR 都跟著變，總庫的局卻一樣。
   */
  strongDigest?: string;
}

/** key 排序後的表：輸出只跟「哪一批局」有關，跟局的順序無關。 */
function sortKeys<V>(t: Record<string, V>): Record<string, V> {
  return Object.fromEntries(Object.keys(t).sort().map((k) => [k, t[k]]));
}

/** 總庫版真人表的 JSON 內容（`likelihoods_gamedb.json`）。 */
export function buildHumanTable(games: readonly FitGame[], meta: HumanTableMeta): Record<string, unknown> {
  const t = fitTables(games);
  const out: Record<string, unknown> = { ...meta };
  for (const name of HUMAN_TABLE_SECTIONS) out[name] = sortKeys(t[name] as Record<string, unknown>);
  return out;
}

export function renderHumanTable(table: Record<string, unknown>): string {
  return JSON.stringify(table, null, 1) + '\n';
}

/**
 * `GoodLakeInfo.MISSION_FAIL_COUNTS` 的形狀：[回合 − 1][隊上紅數 k] = 失敗牌 0…k 張的次數。
 * 和信念表的 `mission`（`回合|隊上紅數` → 分布）是同一份統計；沒出現過的格子是空陣列（和現行表一樣）。
 */
export function missionFailCounts(mission: Readonly<Record<string, readonly number[]>>): number[][][] {
  const out: number[][][] = [];
  for (let round = 1; round <= 5; round++) {
    const row: number[][] = [];
    for (let k = 0; k <= 4; k++) {
      const d = mission[`${round}|${k}`];
      row.push(d ? d.slice(0, k + 1) : []);
    }
    out.push(row);
  }
  return out;
}

/** 產生 `missionFailCounts.gamedb.ts`。 */
export function renderMissionFailCountsTs(counts: readonly (readonly (readonly number[])[])[], meta: HumanTableMeta): string {
  return [
    '/**',
    ' * 任務失敗牌次數表（牌譜總庫版）— 由 `scripts/fitBeliefLikelihoods.ts --source gamedb` 產生，請勿手改。',
    ` * ${meta.source}，${meta.games} 局，資料到 ${meta.fittedAt}`,
    ` * inputDigest ${meta.inputDigest}`,
    ' * 形狀同 `GoodLakeInfo.MISSION_FAIL_COUNTS`：[回合 − 1][隊上紅數 k] = 失敗牌 0…k 張的次數。',
    ' */',
    'export const MISSION_FAIL_COUNTS_GAMEDB: readonly (readonly (readonly number[])[])[] = [',
    ...counts.map((row, i) => `  /* R${i + 1} */ [${row.map((d) => `[${d.join(', ')}]`).join(', ')}],`),
    '];',
    '',
  ].join('\n');
}

// ── 強者表（`--strong`） ───────────────────────────────────────

/**
 * `--strong`: the strong counts backed off to the all-human cell — [hit + K·p, n + K] for the vote-like cells, K pseudo-proposals per
 * (camp, bucket) spread by the all-human distribution, K / 10 for the red lake; the mission cells are the all-human ones.
 */
export function backoff(strong: Tables, all: Tables, k: number): Tables {
  const cells = (s: Record<string, [number, number]>, a: Record<string, [number, number]>, kk: number): Record<string, [number, number]> => {
    const out: Record<string, [number, number]> = {};
    for (const key of new Set([...Object.keys(s), ...Object.keys(a)])) {
      const [sh, sn] = s[key] ?? [0, 0];
      const [ah, an] = a[key] ?? [0, 0];
      const pa = an > 0 ? ah / an : 0.5;
      out[key] = [Number((sh + kk * pa).toFixed(3)), sn + kk];
    }
    return out;
  };
  const dist = (s: Record<string, number>, a: Record<string, number>): Record<string, number> => {
    const tot = new Map<string, number>();
    for (const [key, c] of Object.entries(a)) { const pre = key.split('|').slice(0, -1).join('|'); tot.set(pre, (tot.get(pre) ?? 0) + c); }
    const out: Record<string, number> = {};
    for (const key of new Set([...Object.keys(s), ...Object.keys(a)])) {
      const pre = key.split('|').slice(0, -1).join('|');
      const t = tot.get(pre) ?? 0;
      out[key] = Number(((s[key] ?? 0) + (t > 0 ? k * (a[key] ?? 0) / t : 0)).toFixed(3));
    }
    return out;
  };
  return {
    vote: cells(strong.vote, all.vote, k), voteRole: cells(strong.voteRole, all.voteRole, k), voteKey: cells(strong.voteKey, all.voteKey, k),
    voteAlone: cells(strong.voteAlone, all.voteAlone, k), voteBite: cells(strong.voteBite, all.voteBite, k / 4), redLake: cells(strong.redLake, all.redLake, k / 10),
    proposal: dist(strong.proposal, all.proposal), proposalRole: dist(strong.proposalRole, all.proposalRole), mission: all.mission,
  };
}


/** 強者表的欄位（現行 `likelihoods_strong.json` 的順序）。 */
export const STRONG_TABLE_SECTIONS = ['vote', 'proposal', 'mission', 'redLake', 'voteRole', 'proposalRole', 'voteKey', 'voteAlone', 'voteBite'] as const;

/** 強者的定義：`facet` = 原定義（每個動作對到的強者分面前 5 名，`infl/strongCohort.ts`；名單怎麼排由呼叫端給的 `StrongCohorts` 決定）；`pr80` = 站長 12/5（生涯 ≥ 30 場且開打前 PR ≥ 80 的座位）。 */
export type StrongDef = 'facet' | 'pr80';
export const STRONG_PR_MIN = 80;
export const STRONG_FACET_TOP = 5;

interface SeatInfo { names: string[]; prs: number[] | null; prov: boolean[] | null }

/** 原定義：那個動作對到的分面（藍方派隊／票／湖 → 藍方任務王、梅林 → 梅林存活王、紅方 → 紅方任務王）前 5 名的座位。 */
export function facetSelector(games: readonly { id: string; seatRoles: Role[] }[], info: ReadonlyMap<string, SeatInfo>, cohorts: StrongCohorts): Selector {
  const top = (kind: 'vote' | 'team' | 'lakeClaim') => (g: number, seat: number): boolean =>
    inFacetTop(cohorts, games[g].seatRoles[seat - 1], kind, info.get(games[g].id)?.names[seat - 1] ?? '', STRONG_FACET_TOP);
  return { vote: top('vote'), lead: top('team'), lake: top('lakeClaim') };
}

/** 12/5 定義：開打前 PR ≥ 80、不是暫定（暫定 = 當時生涯未滿 30 場）的座位；沒有 PR 的局沒有強者座位。 */
export function pr80Selector(games: readonly { id: string }[], info: ReadonlyMap<string, SeatInfo>): Selector {
  const strong = (g: number, seat: number): boolean => {
    const d = info.get(games[g].id);
    return !!d?.prs && !d.prov?.[seat - 1] && d.prs[seat - 1] >= STRONG_PR_MIN;
  };
  return { vote: strong, lead: strong, lake: strong };
}

/**
 * 強者表除了局本身以外唯一的輸入：每一局哪些座位的票／派隊／湖算強者（照局的順序，只有局 id 與座位號，沒有名字）。
 * 兩次擬合的 `inputDigest` 與這個都一樣，輸出就逐位元相同。
 */
export function strongSelectionDigest(games: readonly { id: string; seatRoles: readonly unknown[] }[], sel: Selector): string {
  const hash = createHash('sha256');
  games.forEach((game, g) => {
    const seats = (pick: (g: number, seat: number) => boolean): string =>
      game.seatRoles.map((_, i) => i + 1).filter((seat) => pick(g, seat)).join(',');
    hash.update(`${game.id}\n${seats(sel.vote)}|${seats(sel.lead)}|${seats(sel.lake)}\n`);
  });
  return hash.digest('hex');
}

/** 強者表的內容：強者座位的次數向全體真人的同一格收縮（`backoff`，K），key 排序。 */
export function fitStrongTable(games: readonly FitGame[], sel: Selector, k: number, meta: HumanTableMeta): Record<string, unknown> {
  const t = backoff(fitTables(games, sel), fitTables(games), k);
  const out: Record<string, unknown> = { ...meta };
  for (const name of STRONG_TABLE_SECTIONS) out[name] = sortKeys(t[name] as Record<string, unknown>);
  return out;
}

export const renderStrongTable = renderHumanTable;
