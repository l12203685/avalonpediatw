/**
 * 各頁的牌局資料 → 牌譜紀錄的 RecordGame（utils/records.ts），全站用同一個牌譜圖（components/records/RecordSheet.tsx）
 * 與同一套文字牌譜（隊伍座位＋內黑 -／外白 +、任務 ooox、湖 0>9 o）。
 *
 * - buildRecordGame：座位是 1..10 的數字資料（10 = 0 家）。
 * - replayQuizRecordGame：出題（AI騎士 出題學思考、牌譜重玩測驗）的匿名局面。
 * - aiGameRecordGame：AI騎士 對局的 trace。
 * 練習局／對局中的房間用 utils/practiceReplayText.ts 的 practiceRecordGame。
 *
 * 純函式、只 import 型別（packages/web/tests 直接測）。
 */
import type { RecordGame, RecordLake, RecordOutcome, RecordRound } from './records';
import type { ReplayQuizQuestion } from '../services/replayQuiz';
import type { AiGameTrace } from './aiGames';

const ORDER = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

/** 1..10 → 牌譜的座位字元（10 = 0）。 */
export const seatChar = (seat: number): string => (seat === 10 ? '0' : String(seat));

/** 座位清單 → 依 1..9、0 排好的數字字串。 */
export function seatDigits(seats: readonly number[]): string {
  return [...new Set(seats)]
    .filter((s) => s >= 1 && s <= 10)
    .map(seatChar)
    .sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
    .join('');
}

export interface SeatProposal {
  round: number;
  attempt: number;
  leader: number;
  team: readonly number[];
  /** 投贊成的座位；強制局（第 5 次，不投票）是 null。 */
  approve: readonly number[] | null;
}

export interface SeatMission {
  round: number;
  teamSize: number;
  fails: number;
}

export interface SeatLake {
  round: number;
  holder: number;
  target: number;
  claim: 'good' | 'evil' | null;
}

/** 一次派票的異常票記號：內黑（隊內反對）-、外白（隊外贊成）+。 */
export function voteMarks(team: readonly number[], approve: readonly number[], seats: number): string[] {
  const on = new Set(team);
  const yes = new Set(approve);
  const all = Array.from({ length: seats }, (_, i) => i + 1);
  const black = seatDigits(all.filter((s) => on.has(s) && !yes.has(s)));
  const white = seatDigits(all.filter((s) => !on.has(s) && yes.has(s)));
  return [black && `${black}-`, white && `${white}+`].filter(Boolean);
}

export function buildRecordGame(input: {
  seats: number;
  proposals: readonly SeatProposal[];
  missions: readonly SeatMission[];
  lakes: readonly SeatLake[];
  config?: string;
  names?: string[];
  assassination?: number | null;
  outcome?: RecordOutcome | '';
  minions?: readonly number[];
}): RecordGame {
  const lastRound = Math.max(0, ...input.proposals.map((p) => p.round), ...input.missions.map((m) => m.round));
  const rounds: RecordRound[] = [];
  const leaders: string[][] = [];
  for (let r = 1; r <= lastRound; r++) {
    const ps = input.proposals.filter((p) => p.round === r).sort((a, b) => a.attempt - b.attempt);
    rounds.push({
      // 沒有票（強制局）：第 5 次照牌譜寫法不標；前面缺了提議（不在第 5 個位置）就標成票不明，不畫成全員照隊伍投
      proposals: ps.map((p, i) =>
        p.approve !== null
          ? { team: seatDigits(p.team), votes: voteMarks(p.team, p.approve, input.seats) }
          : i === 4 ? { team: seatDigits(p.team), votes: [] } : { team: seatDigits(p.team), votes: [], votesUnknown: true },
      ),
      mission: ((): string => {
        const m = input.missions.find((x) => x.round === r);
        if (!m) return '';
        const fails = Math.max(0, Math.min(m.fails, m.teamSize));
        return 'o'.repeat(m.teamSize - fails) + 'x'.repeat(fails);
      })(),
    });
    leaders.push(ps.map((p) => (p.leader >= 1 ? seatChar(p.leader) : '')));
  }
  const lakes: RecordLake[] = input.lakes.map((l) => ({
    after: l.round,
    holder: seatChar(l.holder),
    target: seatChar(l.target),
    claim: l.claim === 'good' ? 'o' : l.claim === 'evil' ? 'x' : '?',
  }));
  const knownLeaders = leaders.every((r) => r.every(Boolean));
  return {
    config: input.config ?? '',
    names: input.names ?? [],
    rounds,
    lakes,
    assassination: input.assassination ? seatChar(input.assassination) : '',
    outcome: input.outcome ?? '',
    category: '',
    seats: input.seats,
    ...(knownLeaders ? { leaders } : {}),
    ...(input.minions?.length ? { minions: seatDigits(input.minions) } : {}),
  };
}

/**
 * 重播到第 n 輪為止（逐步重播）：之後的派票、任務、湖不給；還沒到最後一輪就不給刺殺、結果，也不給角色（六碼、爪牙）——
 * 中間幾步的文字牌譜看不到誰是誰。
 */
export function recordUpToRound(game: RecordGame, n: number): RecordGame {
  if (n >= game.rounds.length) return game;
  const cut: RecordGame = {
    ...game,
    config: '',
    rounds: game.rounds.slice(0, n),
    lakes: game.lakes.filter((l) => l.after <= n),
    assassination: '',
    outcome: '',
    ...(game.leaders ? { leaders: game.leaders.slice(0, n) } : {}),
  };
  delete cut.minions;
  return cut;
}

/** 出題的匿名局面（決定當下之前的公開紀錄）。 */
export function replayQuizRecordGame(q: Pick<ReplayQuizQuestion, 'playerCount' | 'voteHistory' | 'questHistory' | 'lakeHistory'>): RecordGame {
  return buildRecordGame({
    seats: q.playerCount,
    proposals: q.voteHistory.map((v) => ({
      round: v.round, attempt: v.attempt, leader: v.leaderSeat, team: v.teamSeats, approve: v.forced ? null : v.approveSeats,
    })),
    missions: q.questHistory.map((m) => ({ round: m.round, teamSize: m.teamSeats.length, fails: m.failCount })),
    lakes: q.lakeHistory.map((l) => ({
      round: l.round, holder: l.holderSeat, target: l.targetSeat, claim: l.declaredClaim === 'none' ? null : l.declaredClaim,
    })),
  });
}

/** 不翻：跟資料裡的角色名比對。 */
const CONFIG_ROLE_KEYS: ReadonlyArray<readonly string[]> = [
  ['assassin', '刺客'], ['morgana', '莫甘娜'], ['mordred', '莫德雷德'], ['oberon', '奧伯倫'], ['percival', '派西維爾'], ['merlin', '梅林'],
];

/** 角色（英文 key 或中文名）→ 配置六碼（刺娜德奧派梅的座位；沒有的角色寫 ?）。 */
export function configOf(roles: ReadonlyArray<{ seat: number; role: string }>): string {
  return CONFIG_ROLE_KEYS.map((keys) => {
    const s = roles.find((r) => keys.includes(r.role));
    return s ? seatChar(s.seat) : '?';
  }).join('');
}

/** 爪牙的座位（英文 key 或中文名）。 */
export const minionsOf = (roles: ReadonlyArray<{ seat: number; role: string }>): number[] =>
  roles.filter((r) => r.role === 'minion' || r.role === '爪牙').map((r) => r.seat);

/** AI騎士 對局的 trace（結束的局：角色全開）。 */
export function aiGameRecordGame(t: AiGameTrace): RecordGame {
  const red = t.missions.filter((m) => m.result === 'fail').length;
  const blue = t.missions.length - red;
  // 不翻：牌譜的結果值
  const outcome: RecordOutcome | '' = red >= 3 ? '三紅' : t.winner === 'good' ? '三藍活' : t.winner === 'evil' && blue >= 3 ? '三藍死' : '';
  const seats = Math.max(t.seats.length, ...t.seats.map((s) => s.seat), 5);
  const names = Array.from({ length: seats }, (_, i) => t.seats.find((s) => s.seat === i + 1)?.name ?? '');
  return buildRecordGame({
    seats,
    proposals: t.proposals.map((p) => ({ round: p.round, attempt: p.attempt, leader: p.leader, team: p.team, approve: p.forced ? null : p.approve })),
    missions: t.missions.map((m) => ({ round: m.round, teamSize: m.team.length, fails: m.fails })),
    lakes: t.lakes.map((l) => ({ round: l.round, holder: l.holder, target: l.target, claim: l.claim })),
    config: configOf(t.seats),
    minions: minionsOf(t.seats),
    names,
    assassination: t.assassination?.target ?? null,
    outcome,
  });
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isRound = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5;
const nums = (v: unknown): number[] | null => (Array.isArray(v) && v.every(isNum) ? v : null);

/**
 * 網站對局的事件（GET /api/replay/:roomId）→ RecordGame：伺服器在局結束時記的 `game_record`（GameEngine.gameRecord）。
 * 2026-12-13 以前的局沒有這筆（舊事件只有票數，沒有誰投什麼）→ null，頁面照舊顯示。
 */
export function replayRecordGame(events: ReadonlyArray<{ event_type: string; event_data: Record<string, unknown> }>): RecordGame | null {
  const ev = [...events].reverse().find((e) => e.event_type === 'game_record');
  const d = ev?.event_data;
  if (!d || !isNum(d.seats) || d.seats < 5 || d.seats > 10 || !Array.isArray(d.proposals) || !Array.isArray(d.missions)) return null;
  const proposals: SeatProposal[] = [];
  for (const raw of d.proposals as Record<string, unknown>[]) {
    const team = nums(raw?.team);
    const approve = raw?.approve === null ? null : nums(raw?.approve);
    if (!raw || !isRound(raw.round) || !isNum(raw.attempt) || !isNum(raw.leader) || !team || approve === undefined) return null;
    if (raw.approve !== null && !approve) return null;
    proposals.push({ round: raw.round, attempt: raw.attempt, leader: raw.leader, team, approve });
  }
  const missions: SeatMission[] = [];
  for (const raw of d.missions as Record<string, unknown>[]) {
    if (!raw || !isRound(raw.round) || !isNum(raw.teamSize) || !isNum(raw.fails) || raw.teamSize < 1 || raw.teamSize > 5) return null;
    missions.push({ round: raw.round, teamSize: raw.teamSize, fails: raw.fails });
  }
  const lakes: SeatLake[] = [];
  for (const raw of (Array.isArray(d.lakes) ? d.lakes : []) as Record<string, unknown>[]) {
    if (!raw || !isRound(raw.round) || !isNum(raw.holder) || !isNum(raw.target)) return null;
    lakes.push({ round: raw.round, holder: raw.holder, target: raw.target, claim: raw.claim === 'good' || raw.claim === 'evil' ? raw.claim : null });
  }
  const roles = (Array.isArray(d.roles) ? d.roles : [])
    .filter((r): r is { seat: number; role: string } => !!r && isNum((r as { seat?: unknown }).seat) && typeof (r as { role?: unknown }).role === 'string');
  const red = missions.filter((m) => m.fails >= (m.round === 4 && (d.seats as number) >= 7 ? 2 : 1)).length;
  const blue = missions.length - red;
  // 不翻：牌譜的結果值
  const outcome: RecordOutcome | '' = red >= 3 ? '三紅' : d.winner === 'good' ? '三藍活' : d.winner === 'evil' && blue >= 3 ? '三藍死' : '';
  return buildRecordGame({
    seats: d.seats,
    proposals,
    missions,
    lakes,
    config: roles.length ? configOf(roles) : '',
    minions: minionsOf(roles),
    assassination: isNum(d.assassination) ? d.assassination : null,
    outcome,
  });
}
