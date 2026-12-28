/**
 * 單機練習局純文字牌譜與角色答案格式化工具（Issue #238）。
 *
 * 預設複製的是「牌譜紀錄」同一套簡寫（站長 2026-12-02：「我只要簡單的數字就好 你要像牌譜記錄那邊呈現的格式一樣
 * 這樣大家才能針對牌譜有問題的地方做回應」），直接用 records.ts 的 recordsText 印：每次提議一行隊伍座位
 * （0 = 0家；內黑「7-」、外白「0+」；第 5 次強制局不標）、任務牌一行 o／x、湖「0>9 o」（o／x = 持湖者宣告的
 * 好／壞，沒宣告寫 ?）、六碼配置（刺娜德奧派梅的座位）。結尾照站長指定（同日）：「刺殺對象: 1」「遊戲結果: 三藍活」，
 * 下面跟牌譜一樣每個座位一行「1.暱稱」（機器人是 AI騎士 的座位名，自己寫「你」）。
 * 舊的逐派列出贊成／反對座位的寫法留在「詳細版」（formatPracticeReplayDetailText）。
 *
 * 慣例：
 * - 第十個座位一律寫「0家」／「0」，絕不寫「10家」「10號」（共用 seatDisplay）。
 * - 隊伍與投票座位一律照 1 < 2 < ... < 9 < 0 順序排列。
 * - 純函式，不依賴 DOM / browser API，可直接於 Node / Vitest 測試。
 */
import type {
  LadyOfTheLakeRecord,
  Player,
  QuestRecord,
  Role,
  Room,
  Team,
  VoteRecord,
} from '@avalon/shared';
import {
  displaySeatNumber,
  seatOf,
  sortSeatsForDisplay,
} from './seatDisplay';
import {
  CONFIG_ROLES,
  recordsText,
  type RecordGame,
} from './records';
import { buildRecordGame } from './recordAdapters';
import { tx } from '../i18n/tx';

export interface PracticeReplaySeatMeta {
  seat: number;
  knightName?: string;
}

export interface PracticeReplayTextOptions {
  /** 若提供，會在完整角色答案表標註「〔你〕」。 */
  currentPlayerId?: string;
  /** 選填：從 PracticeTracePayload 帶入 AI 騎士名稱。 */
  seats?: ReadonlyArray<PracticeReplaySeatMeta>;
}

type PracticeOutcomeLabel = '三藍活' | '三藍死' | '三紅' | '已中止' | '未結束';

export interface PracticeOutcomeSummary {
  /** 畫面上的字（照網站語言）：三藍活 / 三藍死 / 三紅 / 已中止 / 未結束 */
  readonly shortLabel: string;
  /** 同上，寫進牌譜和匯出文字的中文。 */
  recordLabel: PracticeOutcomeLabel;
  /** 匯出文字用的完整結果，例：「三藍活（正義方勝・刺殺失敗）」 */
  detailLabel: string;
  winner: Team | null;
}

// 不翻：匯出的文字牌譜，大家看同一份中文
const ROLE_LABELS: Record<Role, string> = {
  merlin: '梅林',
  percival: '派西維爾',
  loyal: '忠臣',
  assassin: '刺客',
  morgana: '莫甘娜',
  mordred: '莫德雷德',
  oberon: '奧伯倫',
  minion: '爪牙',
};

// 不翻：匯出的文字牌譜，大家看同一份中文
const TEAM_LABELS: Record<Team, string> = {
  good: '藍方',
  evil: '紅方',
};

// 不翻：匯出的文字牌譜，大家看同一份中文
const LAKE_ALIGNMENT_LABELS: Record<Team, string> = {
  good: '藍方（正義）',
  evil: '紅方（邪惡）',
};

/** 1-based 座位號 → 「1家」～「9家」、「0家」。 */
// 不翻：匯出的文字牌譜，大家看同一份中文
export function formatPracticeSeat(seat: number): string {
  return `${displaySeatNumber(seat)}家`;
}

// 不翻：匯出的文字牌譜，大家看同一份中文
function formatSeatList(seats: readonly number[]): string {
  if (seats.length === 0) return '無';
  return sortSeatsForDisplay(seats).map(formatPracticeSeat).join('、');
}

function formatPlayerIdsAsSeats(
  playerIds: readonly string[],
  players: Record<string, Player>,
): string {
  const seats = playerIds
    .map((id) => seatOf(id, players))
    .filter((seat) => seat > 0);
  return formatSeatList(seats);
}

// 不翻：匯出的文字牌譜，大家看同一份中文
function roleLabel(role: Role | null | undefined): string {
  if (!role) return '未知角色';
  return ROLE_LABELS[role] ?? String(role);
}

// 不翻：匯出的文字牌譜，大家看同一份中文
function teamLabel(team: Team | null | undefined, role?: Role | null): string {
  if (team) return TEAM_LABELS[team];
  if (role === 'merlin' || role === 'percival' || role === 'loyal') return TEAM_LABELS.good;
  if (role) return TEAM_LABELS.evil;
  return '未知陣營';
}

const OUTCOME_TEXT: Readonly<Record<PracticeOutcomeLabel, string>> = {
  get 三藍活() { return tx('三藍活'); },
  get 三藍死() { return tx('三藍死'); },
  get 三紅() { return tx('三紅'); },
  get 已中止() { return tx('已中止'); },
  get 未結束() { return tx('未結束'); },
};

/** 計算練習局勝負摘要（三藍活／三藍死／三紅）。 */
export function getPracticeOutcomeSummary(room: Room): PracticeOutcomeSummary {
  const outcome = practiceOutcome(room);
  return { ...outcome, get shortLabel() { return OUTCOME_TEXT[outcome.recordLabel]; } };
}

// 不翻：寫進牌譜和匯出文字的結果，畫面上的字由 OUTCOME_TEXT 翻
function practiceOutcome(room: Room): Omit<PracticeOutcomeSummary, 'shortLabel'> {
  switch (room.endReason) {
    case 'merlin_assassinated':
      return {
        recordLabel: '三藍死',
        detailLabel: '三藍死（邪惡方勝・刺中梅林）',
        winner: 'evil',
      };
    case 'assassination_failed':
      return {
        recordLabel: '三藍活',
        detailLabel: '三藍活（正義方勝・刺殺失敗）',
        winner: 'good',
      };
    case 'assassination_timeout':
      return {
        recordLabel: '三藍活',
        detailLabel: '三藍活（正義方勝・刺殺逾時）',
        winner: 'good',
      };
    case 'failed_quests':
      return {
        recordLabel: '三紅',
        detailLabel: '三紅（邪惡方勝・三次任務失敗）',
        winner: 'evil',
      };
    case 'vote_rejections':
      return {
        recordLabel: '三紅',
        detailLabel: '三紅（邪惡方勝・連續五次否決）',
        winner: 'evil',
      };
    case 'host_cancelled':
      return {
        recordLabel: '已中止',
        detailLabel: '已中止',
        winner: null,
      };
    default:
      break;
  }

  if (room.evilWins === false) {
    return {
      recordLabel: '三藍活',
      detailLabel: '三藍活（正義方勝）',
      winner: 'good',
    };
  }
  if (room.evilWins === true) {
    const goodQuests = room.questResults.filter((r) => r === 'success').length;
    if (goodQuests >= 3) {
      return {
        recordLabel: '三藍死',
        detailLabel: '三藍死（邪惡方勝）',
        winner: 'evil',
      };
    }
    return {
      recordLabel: '三紅',
      detailLabel: '三紅（邪惡方勝）',
      winner: 'evil',
    };
  }
  return {
    recordLabel: '未結束',
    detailLabel: '未結束',
    winner: null,
  };
}

// 不翻：匯出的文字牌譜，大家看同一份中文
function formatVoteBlock(record: VoteRecord, players: Record<string, Player>): string[] {
  const leaderSeat = seatOf(record.leader, players);
  const leaderText = leaderSeat > 0 ? formatPracticeSeat(leaderSeat) : '未知';
  const teamText = formatPlayerIdsAsSeats(record.team, players);

  const approveSeats: number[] = [];
  const rejectSeats: number[] = [];
  for (const [pid, approved] of Object.entries(record.votes ?? {})) {
    const seat = seatOf(pid, players);
    if (seat <= 0) continue;
    if (approved) approveSeats.push(seat);
    else rejectSeats.push(seat);
  }

  const outcome = record.approved ? '通過' : '否決';
  const lines = [
    `第 ${record.attempt} 派（隊長 ${leaderText}）：${teamText} → ${outcome}（${approveSeats.length}贊成 / ${rejectSeats.length}反對）`,
    `  贊成：${formatSeatList(approveSeats)}`,
    `  反對：${formatSeatList(rejectSeats)}`,
  ];
  return lines;
}

// 不翻：匯出的文字牌譜，大家看同一份中文
function formatQuestLine(quest: QuestRecord, players: Record<string, Player>): string {
  const teamText = formatPlayerIdsAsSeats(quest.team, players);
  const failCount = Math.max(0, quest.failCount);
  const successCount = Math.max(0, quest.team.length - failCount);
  const resultText = quest.result === 'success' ? '成功' : '失敗';
  return `任務結果：${resultText}（出隊：${teamText}；成功 ${successCount}／失敗 ${failCount}）`;
}

// 不翻：匯出的文字牌譜，大家看同一份中文
function formatLakeLine(record: LadyOfTheLakeRecord, players: Record<string, Player>): string {
  const holderSeat = seatOf(record.holderId, players);
  const targetSeat = seatOf(record.targetId, players);
  const holderText = holderSeat > 0 ? formatPracticeSeat(holderSeat) : '未知';
  const targetText = targetSeat > 0 ? formatPracticeSeat(targetSeat) : '未知';
  const actualText = LAKE_ALIGNMENT_LABELS[record.result];
  const claimText = record.declaredClaim
    ? LAKE_ALIGNMENT_LABELS[record.declaredClaim]
    : '未宣告';
  return `湖中女神：${holderText} 查驗 ${targetText} → 實際：${actualText}；宣告：${claimText}`;
}

function findAssassinSeat(players: Record<string, Player>): { seat: number; role: Role } | null {
  const entries = Object.entries(players);
  const assassinIdx = entries.findIndex(([, p]) => p.role === 'assassin');
  if (assassinIdx !== -1) return { seat: assassinIdx + 1, role: 'assassin' };
  const mordredIdx = entries.findIndex(([, p]) => p.role === 'mordred');
  if (mordredIdx !== -1) return { seat: mordredIdx + 1, role: 'mordred' };
  return null;
}

// 不翻：匯出的文字牌譜，大家看同一份中文
function formatAssassinationSection(room: Room, outcome: ReturnType<typeof practiceOutcome>): string[] {
  const hasAssassination = Boolean(room.assassinTargetId)
    || room.endReason === 'merlin_assassinated'
    || room.endReason === 'assassination_failed'
    || room.endReason === 'assassination_timeout';

  if (!hasAssassination) return [];

  const lines: string[] = ['【刺殺結果】'];
  if (!room.assassinTargetId) {
    if (room.endReason === 'assassination_timeout') {
      lines.push('刺殺逾時（三藍活）');
    } else {
      lines.push(`無刺殺目標（${outcome.recordLabel}）`);
    }
    return lines;
  }

  const assassin = findAssassinSeat(room.players);
  const assassinPrefix = assassin
    ? `${roleLabel(assassin.role)}（${formatPracticeSeat(assassin.seat)}）`
    : '刺客';

  const targetSeat = seatOf(room.assassinTargetId, room.players);
  const targetPlayer = room.players[room.assassinTargetId];
  const targetSeatText = targetSeat > 0 ? formatPracticeSeat(targetSeat) : '未知';
  const targetRoleText = roleLabel(targetPlayer?.role);
  const hit = room.endReason === 'merlin_assassinated' || targetPlayer?.role === 'merlin';
  const verdict = hit ? '刺中梅林（三藍死）' : '刺殺失敗（三藍活）';

  lines.push(`${assassinPrefix} 刺殺 ${targetSeatText}（${targetRoleText}）→ ${verdict}`);
  return lines;
}

/** 配置六碼（CONFIG_ROLES 的順序：刺、娜、德、奧、派、梅）對應的角色。 */
const CONFIG_ROLE_KEYS: Record<(typeof CONFIG_ROLES)[number]['name'], Role> = {
  刺客: 'assassin',
  莫甘娜: 'morgana',
  莫德雷德: 'mordred',
  奧伯倫: 'oberon',
  派西維爾: 'percival',
  梅林: 'merlin',
};

/** 1-based 座位號 → 牌譜的座位字元（1～9、0）。 */
const seatChar = (seat: number): string => displaySeatNumber(seat);

/**
 * 練習局／對局中的房間 → 牌譜紀錄的 RecordGame（records.ts），好用同一套牌譜圖（RecordSheet）與文字牌譜（recordsText）。
 * 投票異常照實際的票標（內黑 -、外白 +）；第 5 次提議是強制局（伺服器補的全員贊成），不標。
 * 沒有的角色（少於 10 人）在六碼裡寫 ?。viewerId：對局中持湖人自己看得到驗出來的結果（其他人只看到宣告）。
 */
export function practiceRecordGame(room: Room, opts: { viewerId?: string } = {}): RecordGame {
  const players = room.players;
  const ids = Object.keys(players);
  const seat = (id: string): number => seatOf(id, players);
  const config = CONFIG_ROLES.map((r) => {
    const idx = ids.findIndex((id) => players[id]?.role === CONFIG_ROLE_KEYS[r.name]);
    return idx === -1 ? '?' : seatChar(idx + 1);
  }).join('');
  const short = practiceOutcome(room).recordLabel;
  const outcome = short === '三紅' || short === '三藍死' || short === '三藍活' ? short : '';
  return buildRecordGame({
    seats: ids.length,
    proposals: (room.voteHistory ?? []).map((v) => ({
      round: v.round,
      attempt: v.attempt,
      leader: seat(v.leader),
      team: v.team.map(seat),
      approve: v.attempt >= 5 ? null : Object.entries(v.votes ?? {}).filter(([, yes]) => yes).map(([pid]) => seat(pid)),
    })),
    missions: (room.questHistory ?? []).map((q) => ({ round: q.round, teamSize: q.team.length, fails: q.failCount })),
    lakes: (room.ladyOfTheLakeHistory ?? []).map((l) => {
      const own = opts.viewerId !== undefined && l.holderId === opts.viewerId && (l.result === 'good' || l.result === 'evil');
      const claim = own ? l.result : l.declaredClaim;
      return { round: l.round, holder: seat(l.holderId), target: seat(l.targetId), claim: claim === 'good' || claim === 'evil' ? claim : null };
    }),
    config,
    minions: ids.flatMap((id, i) => (players[id]?.role === 'minion' ? [i + 1] : [])),
    names: ids.map((id) => players[id]?.name ?? ''),
    assassination: room.assassinTargetId ? seat(room.assassinTargetId) : null,
    outcome,
  });
}

/**
 * 練習局複製用的文字牌譜（預設，見檔頭）。例：
 *
 *   168
 *   …
 *   158
 *   ooo
 *   …
 *   0>9 o
 *   …
 *   792035
 *   刺殺對象: 1
 *   遊戲結果: 三藍活
 *   1.AI騎士_ED_01
 *   …
 *   0.你
 */
// 不翻：匯出的文字牌譜，大家看同一份中文
export function formatPracticeReplayText(
  room: Room,
  options: Pick<PracticeReplayTextOptions, 'currentPlayerId'> = {},
): string {
  const game = practiceRecordGame(room);
  const ids = Object.keys(room.players);
  if (options.currentPlayerId) {
    const me = ids.indexOf(options.currentPlayerId);
    if (me !== -1) game.names[me] = '你';
  }
  // recordsText 的結尾固定是「六碼、刺客刺殺:X、10 行座位.暱稱」：刺客刺殺那行換成站長指定的兩行，
  // 不到 10 人時沒人的座位（「8.」這種空行）拿掉。
  const lines = recordsText(game).split('\n');
  const names = lines.slice(-10).filter((line) => !/^[0-9]\.$/.test(line));
  const body = lines.slice(0, -11);
  return [
    ...body,
    `刺殺對象: ${game.assassination || '無'}`,
    `遊戲結果: ${practiceOutcome(room).recordLabel}`,
    ...names,
  ].join('\n');
}

/**
 * 詳細版：將結束的練習局 `room` 狀態格式化為逐派列出贊成／反對座位的繁體中文純文字牌譜與角色答案。
 */
// 不翻：匯出的文字牌譜，大家看同一份中文
export function formatPracticeReplayDetailText(
  room: Room,
  options: PracticeReplayTextOptions = {},
): string {
  const playerIds = Object.keys(room.players);
  const playerCount = playerIds.length;
  const outcome = practiceOutcome(room);
  const knightBySeat = new Map<number, string>();
  for (const s of options.seats ?? []) {
    if (s.knightName) knightBySeat.set(s.seat, s.knightName);
  }

  const lines: string[] = [
    '【阿瓦隆練習局牌譜】',
    `房號：${room.id}`,
    `人數：${playerCount}人局`,
    `結果：${outcome.detailLabel}`,
  ];

  // 收集所有出現過的局數
  const roundSet = new Set<number>();
  for (const v of room.voteHistory ?? []) roundSet.add(v.round);
  for (const q of room.questHistory ?? []) roundSet.add(q.round);
  for (const l of room.ladyOfTheLakeHistory ?? []) roundSet.add(l.round);
  const rounds = [...roundSet].sort((a, b) => a - b);

  if (rounds.length > 0) {
    lines.push('', '【各局紀錄】');
    for (const round of rounds) {
      lines.push(`— 第 ${round} 局 —`);
      const votes = (room.voteHistory ?? [])
        .filter((v) => v.round === round)
        .sort((a, b) => a.attempt - b.attempt);
      for (const vote of votes) {
        lines.push(...formatVoteBlock(vote, room.players));
      }

      const quest = (room.questHistory ?? []).find((q) => q.round === round);
      if (quest) {
        lines.push(formatQuestLine(quest, room.players));
      }

      const lakes = (room.ladyOfTheLakeHistory ?? []).filter((l) => l.round === round);
      for (const lake of lakes) {
        lines.push(formatLakeLine(lake, room.players));
      }
    }
  }

  const assassinationLines = formatAssassinationSection(room, outcome);
  if (assassinationLines.length > 0) {
    lines.push('', ...assassinationLines);
  }

  lines.push('', '【完整角色答案】');
  playerIds.forEach((pid, index) => {
    const seat = index + 1;
    const player = room.players[pid];
    const isMe = Boolean(options.currentPlayerId && pid === options.currentPlayerId);
    const knightName = knightBySeat.get(seat);
    const suffixParts: string[] = [];
    if (isMe) suffixParts.push('你');
    if (knightName && !isMe) suffixParts.push(knightName);
    const suffix = suffixParts.length > 0 ? `〔${suffixParts.join('・')}〕` : '';
    lines.push(`${formatPracticeSeat(seat)}：${roleLabel(player?.role)}（${teamLabel(player?.team, player?.role)}）${suffix}`);
  });

  return lines.join('\n');
}

/** 產生適合下載留存的 `.txt` 檔名。 */
export function buildPracticeReplayFilename(room: Room, now: Date = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const safeId = room.id.replace(/[^a-zA-Z0-9_-]/g, '');
  return `avalon-practice-${yyyy}${mm}${dd}-${safeId || 'replay'}.txt`;
}
