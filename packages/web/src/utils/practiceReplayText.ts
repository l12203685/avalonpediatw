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
  sortedTeam,
  type RecordGame,
  type RecordLake,
  type RecordRound,
} from './records';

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

export interface PracticeOutcomeSummary {
  /** 三藍活 / 三藍死 / 三紅 / 已中止 / 未結束 */
  shortLabel: string;
  /** 完整結果文字，例：「三藍活（正義方勝・刺殺失敗）」 */
  detailLabel: string;
  winner: Team | null;
}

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

const TEAM_LABELS: Record<Team, string> = {
  good: '藍方',
  evil: '紅方',
};

const LAKE_ALIGNMENT_LABELS: Record<Team, string> = {
  good: '藍方（正義）',
  evil: '紅方（邪惡）',
};

/** 1-based 座位號 → 「1家」～「9家」、「0家」。 */
export function formatPracticeSeat(seat: number): string {
  return `${displaySeatNumber(seat)}家`;
}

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

function roleLabel(role: Role | null | undefined): string {
  if (!role) return '未知角色';
  return ROLE_LABELS[role] ?? String(role);
}

function teamLabel(team: Team | null | undefined, role?: Role | null): string {
  if (team) return TEAM_LABELS[team];
  if (role === 'merlin' || role === 'percival' || role === 'loyal') return TEAM_LABELS.good;
  if (role) return TEAM_LABELS.evil;
  return '未知陣營';
}

/** 計算練習局勝負摘要（三藍活／三藍死／三紅）。 */
export function getPracticeOutcomeSummary(room: Room): PracticeOutcomeSummary {
  switch (room.endReason) {
    case 'merlin_assassinated':
      return {
        shortLabel: '三藍死',
        detailLabel: '三藍死（邪惡方勝・刺中梅林）',
        winner: 'evil',
      };
    case 'assassination_failed':
      return {
        shortLabel: '三藍活',
        detailLabel: '三藍活（正義方勝・刺殺失敗）',
        winner: 'good',
      };
    case 'assassination_timeout':
      return {
        shortLabel: '三藍活',
        detailLabel: '三藍活（正義方勝・刺殺逾時）',
        winner: 'good',
      };
    case 'failed_quests':
      return {
        shortLabel: '三紅',
        detailLabel: '三紅（邪惡方勝・三次任務失敗）',
        winner: 'evil',
      };
    case 'vote_rejections':
      return {
        shortLabel: '三紅',
        detailLabel: '三紅（邪惡方勝・連續五次否決）',
        winner: 'evil',
      };
    case 'host_cancelled':
      return {
        shortLabel: '已中止',
        detailLabel: '已中止',
        winner: null,
      };
    default:
      break;
  }

  if (room.evilWins === false) {
    return {
      shortLabel: '三藍活',
      detailLabel: '三藍活（正義方勝）',
      winner: 'good',
    };
  }
  if (room.evilWins === true) {
    const goodQuests = room.questResults.filter((r) => r === 'success').length;
    if (goodQuests >= 3) {
      return {
        shortLabel: '三藍死',
        detailLabel: '三藍死（邪惡方勝）',
        winner: 'evil',
      };
    }
    return {
      shortLabel: '三紅',
      detailLabel: '三紅（邪惡方勝）',
      winner: 'evil',
    };
  }
  return {
    shortLabel: '未結束',
    detailLabel: '未結束',
    winner: null,
  };
}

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

function formatQuestLine(quest: QuestRecord, players: Record<string, Player>): string {
  const teamText = formatPlayerIdsAsSeats(quest.team, players);
  const failCount = Math.max(0, quest.failCount);
  const successCount = Math.max(0, quest.team.length - failCount);
  const resultText = quest.result === 'success' ? '成功' : '失敗';
  return `任務結果：${resultText}（出隊：${teamText}；成功 ${successCount}／失敗 ${failCount}）`;
}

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

function formatAssassinationSection(room: Room, outcome: PracticeOutcomeSummary): string[] {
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
      lines.push(`無刺殺目標（${outcome.shortLabel}）`);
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

function seatChars(playerIds: readonly string[], players: Record<string, Player>): string {
  return sortedTeam(
    playerIds
      .map((id) => seatOf(id, players))
      .filter((seat) => seat > 0)
      .map(seatChar)
      .join(''),
  );
}

/**
 * 練習局 → 牌譜紀錄的 RecordGame（records.ts），好直接用 recordsText 印出同一套簡寫。
 * 投票異常照實際的票標（內黑 -、外白 +）；第 5 次提議是強制局（伺服器補的全員贊成），不標。
 * 沒有的角色（少於 10 人）在六碼裡寫 ?。
 */
export function practiceRecordGame(room: Room): RecordGame {
  const players = room.players;
  const votes = room.voteHistory ?? [];
  const quests = room.questHistory ?? [];
  const lastRound = Math.max(0, ...votes.map((v) => v.round), ...quests.map((q) => q.round));
  const rounds: RecordRound[] = [];
  for (let r = 1; r <= lastRound; r++) {
    const proposals = votes
      .filter((v) => v.round === r)
      .sort((a, b) => a.attempt - b.attempt)
      .map((v) => {
        const team = seatChars(v.team, players);
        if (v.attempt >= 5) return { team, votes: [] };
        const onTeam = new Set(v.team);
        const black: string[] = [];
        const white: string[] = [];
        for (const [pid, approved] of Object.entries(v.votes ?? {})) {
          if (onTeam.has(pid) && !approved) black.push(pid);
          if (!onTeam.has(pid) && approved) white.push(pid);
        }
        const marks = [
          black.length ? `${seatChars(black, players)}-` : '',
          white.length ? `${seatChars(white, players)}+` : '',
        ].filter(Boolean);
        return { team, votes: marks };
      });
    const quest = quests.find((q) => q.round === r);
    const fails = quest ? Math.max(0, quest.failCount) : 0;
    const mission = quest ? 'o'.repeat(Math.max(0, quest.team.length - fails)) + 'x'.repeat(fails) : '';
    rounds.push({ proposals, mission });
  }

  const lakes: RecordLake[] = (room.ladyOfTheLakeHistory ?? []).map((l) => ({
    after: l.round,
    holder: seatChar(seatOf(l.holderId, players)),
    target: seatChar(seatOf(l.targetId, players)),
    claim: l.declaredClaim === 'good' ? 'o' : l.declaredClaim === 'evil' ? 'x' : '?',
  }));

  const ids = Object.keys(players);
  const config = CONFIG_ROLES.map((r) => {
    const idx = ids.findIndex((id) => players[id]?.role === CONFIG_ROLE_KEYS[r.name]);
    return idx === -1 ? '?' : seatChar(idx + 1);
  }).join('');

  const short = getPracticeOutcomeSummary(room).shortLabel;
  const outcome = short === '三紅' || short === '三藍死' || short === '三藍活' ? short : '';
  const targetSeat = room.assassinTargetId ? seatOf(room.assassinTargetId, players) : 0;

  return {
    config,
    names: ids.map((id) => players[id]?.name ?? ''),
    rounds,
    lakes,
    assassination: targetSeat > 0 ? seatChar(targetSeat) : '',
    outcome,
    category: '',
  };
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
    `遊戲結果: ${getPracticeOutcomeSummary(room).shortLabel}`,
    ...names,
  ].join('\n');
}

/**
 * 詳細版：將結束的練習局 `room` 狀態格式化為逐派列出贊成／反對座位的繁體中文純文字牌譜與角色答案。
 */
export function formatPracticeReplayDetailText(
  room: Room,
  options: PracticeReplayTextOptions = {},
): string {
  const playerIds = Object.keys(room.players);
  const playerCount = playerIds.length;
  const outcome = getPracticeOutcomeSummary(room);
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
