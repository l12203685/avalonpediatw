/**
 * 單機練習局純文字牌譜與角色答案單元測試（Issue #238）。
 *
 * 預設複製的是牌譜紀錄同一套簡寫（站長 2026-12-02），用一場真的練習局（9 位 AI騎士＋站長，沒有暱稱）當固定題：
 * 輸出要跟站長給的樣子一行一行對得上（結尾「刺殺對象」「遊戲結果」、座位.暱稱），並且能被牌譜解析器
 * （sheetsGameRecordParser）讀回同一局。
 *
 * 詳細版（formatPracticeReplayDetailText）驗證：
 * - 第十個座位一律寫「0家」，絕不出現「10家」「10號」
 * - 三藍活／三藍死／三紅 勝負結果
 * - 各局派隊、贊成／反對投票、任務成功／失敗數
 * - 湖中女神查驗與宣告（含說謊與未宣告）
 * - 刺殺目標與結果（含刺殺逾時）
 * - 完整角色答案表（1家～9家、0家＋陣營＋玩家與 AI 騎士標註）
 */
import { describe, expect, it } from 'vitest';
import type { Player, Role, Room } from '@avalon/shared';
import {
  buildPracticeReplayFilename,
  formatPracticeReplayDetailText,
  formatPracticeReplayText,
  formatPracticeSeat,
  getPracticeOutcomeSummary,
  practiceRecordGame,
} from '../../../web/src/utils/practiceReplayText';
import { recordsText } from '../../../web/src/utils/records';
import { parseSheetsGameCell } from '../services/sheetsGameRecordParser';

const TEN_ROLES: Role[] = [
  'merlin',
  'percival',
  'loyal',
  'loyal',
  'loyal',
  'loyal',
  'assassin',
  'morgana',
  'mordred',
  'oberon',
];

function makeTenPlayerPracticeRoom(overrides: Partial<Room> = {}): Room {
  const players: Record<string, Player> = {};
  for (let i = 0; i < 10; i++) {
    const pid = i === 0 ? 'human-1' : `bot-${i + 1}`;
    const role = TEN_ROLES[i];
    const team = role === 'merlin' || role === 'percival' || role === 'loyal' ? 'good' : 'evil';
    players[pid] = {
      id: pid,
      name: i === 0 ? 'Edward' : `AI騎士_百科_0${i}`,
      role,
      team,
      status: 'active',
      isBot: i !== 0,
      createdAt: 1_700_000_000_000,
    };
  }
  const ids = Object.keys(players);

  return {
    id: 'PRACTICE-A1B2',
    name: '練習房',
    host: ids[0],
    state: 'ended',
    players,
    maxPlayers: 10,
    currentRound: 4,
    maxRounds: 5,
    votes: {},
    questTeam: [],
    questResults: ['success', 'fail', 'success', 'success', 'pending'],
    failCount: 0,
    evilWins: false,
    leaderIndex: 3,
    voteHistory: [
      {
        round: 1,
        attempt: 1,
        leader: ids[0],
        // 故意亂序傳入含第 10 座（ids[9]），驗證排序為 1家、3家、0家
        team: [ids[9], ids[2], ids[0]],
        approved: false,
        votes: {
          [ids[0]]: true,
          [ids[1]]: false,
          [ids[2]]: true,
          [ids[3]]: false,
          [ids[4]]: false,
          [ids[5]]: false,
          [ids[6]]: false,
          [ids[7]]: false,
          [ids[8]]: false,
          [ids[9]]: true,
        },
      },
      {
        round: 1,
        attempt: 2,
        leader: ids[1],
        team: [ids[1], ids[0], ids[3]],
        approved: true,
        votes: {
          [ids[0]]: true,
          [ids[1]]: true,
          [ids[2]]: true,
          [ids[3]]: true,
          [ids[4]]: true,
          [ids[5]]: true,
          [ids[6]]: false,
          [ids[7]]: false,
          [ids[8]]: false,
          [ids[9]]: false,
        },
      },
      {
        round: 2,
        attempt: 1,
        leader: ids[9],
        team: [ids[9], ids[6], ids[0], ids[1]],
        approved: true,
        votes: {
          [ids[0]]: true,
          [ids[1]]: true,
          [ids[2]]: false,
          [ids[3]]: false,
          [ids[4]]: false,
          [ids[5]]: false,
          [ids[6]]: true,
          [ids[7]]: true,
          [ids[8]]: true,
          [ids[9]]: true,
        },
      },
    ],
    questHistory: [
      { round: 1, team: [ids[1], ids[0], ids[3]], result: 'success', failCount: 0 },
      { round: 2, team: [ids[9], ids[6], ids[0], ids[1]], result: 'fail', failCount: 2 },
    ],
    questVotedCount: 0,
    endReason: 'assassination_failed',
    assassinTargetId: ids[2],
    roleOptions: {
      percival: true,
      morgana: true,
      mordred: true,
      oberon: true,
      ladyOfTheLake: true,
    },
    readyPlayerIds: [],
    ladyOfTheLakeEnabled: true,
    ladyOfTheLakeHistory: [
      {
        round: 2,
        holderId: ids[9], // 0家
        targetId: ids[6], // 7家（刺客）
        result: 'evil',
        declared: true,
        declaredClaim: 'good', // 故意說謊
      },
      {
        round: 3,
        holderId: ids[6],
        targetId: ids[0],
        result: 'good',
        declared: false,
      },
    ],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_120_000,
    ...overrides,
  };
}

describe('practiceReplayText detail version (Issue #238)', () => {
  it('formats seat 10 strictly as 0家 and never emits 10家 or 10號', () => {
    expect(formatPracticeSeat(1)).toBe('1家');
    expect(formatPracticeSeat(9)).toBe('9家');
    expect(formatPracticeSeat(10)).toBe('0家');

    const room = makeTenPlayerPracticeRoom();
    const text = formatPracticeReplayDetailText(room, { currentPlayerId: 'human-1' });
    expect(text).not.toMatch(/10\s*(家|號)/);
    expect(text).toContain('0家：奧伯倫（紅方）');
  });

  it('outputs full replay sections: outcome, proposals, votes, quests, lady, assassination, and all 10 roles', () => {
    const room = makeTenPlayerPracticeRoom();
    const text = formatPracticeReplayDetailText(room, {
      currentPlayerId: 'human-1',
      seats: [
        { seat: 1 },
        { seat: 2, knightName: 'AI騎士_百科' },
        { seat: 10, knightName: 'AI騎士_ED' },
      ],
    });

    // 勝負結果
    expect(text).toContain('【阿瓦隆練習局牌譜】');
    expect(text).toContain('房號：PRACTICE-A1B2');
    expect(text).toContain('人數：10人局');
    expect(text).toContain('結果：三藍活（正義方勝・刺殺失敗）');

    // 各局派隊與投票（座位排序 1..9, 0）
    expect(text).toContain('— 第 1 局 —');
    expect(text).toContain('第 1 派（隊長 1家）：1家、3家、0家 → 否決（3贊成 / 7反對）');
    expect(text).toContain('  贊成：1家、3家、0家');
    expect(text).toContain('  反對：2家、4家、5家、6家、7家、8家、9家');
    expect(text).toContain('第 2 派（隊長 2家）：1家、2家、4家 → 通過（6贊成 / 4反對）');
    expect(text).toContain('任務結果：成功（出隊：1家、2家、4家；成功 3／失敗 0）');

    // 第 2 局隊長 0家、任務失敗數、湖中女神查驗與說謊宣告
    expect(text).toContain('第 1 派（隊長 0家）：1家、2家、7家、0家 → 通過（6贊成 / 4反對）');
    expect(text).toContain('任務結果：失敗（出隊：1家、2家、7家、0家；成功 2／失敗 2）');
    expect(text).toContain('湖中女神：0家 查驗 7家 → 實際：紅方（邪惡）；宣告：藍方（正義）');

    // 第 3 局僅有湖中女神（未宣告）
    expect(text).toContain('— 第 3 局 —');
    expect(text).toContain('湖中女神：7家 查驗 1家 → 實際：藍方（正義）；宣告：未宣告');

    // 刺殺結果
    expect(text).toContain('【刺殺結果】');
    expect(text).toContain('刺客（7家） 刺殺 3家（忠臣）→ 刺殺失敗（三藍活）');

    // 完整角色答案表
    expect(text).toContain('【完整角色答案】');
    expect(text).toContain('1家：梅林（藍方）〔你〕');
    expect(text).toContain('2家：派西維爾（藍方）〔AI騎士_百科〕');
    expect(text).toContain('7家：刺客（紅方）');
    expect(text).toContain('8家：莫甘娜（紅方）');
    expect(text).toContain('9家：莫德雷德（紅方）');
    expect(text).toContain('0家：奧伯倫（紅方）〔AI騎士_ED〕');
  });

  it('handles 三藍死 (merlin_assassinated), 三紅 (failed_quests / vote_rejections), and assassination_timeout', () => {
    const deadBlue = makeTenPlayerPracticeRoom({
      evilWins: true,
      endReason: 'merlin_assassinated',
      assassinTargetId: 'human-1',
    });
    expect(getPracticeOutcomeSummary(deadBlue).shortLabel).toBe('三藍死');
    const deadText = formatPracticeReplayDetailText(deadBlue);
    expect(deadText).toContain('結果：三藍死（邪惡方勝・刺中梅林）');
    expect(deadText).toContain('刺客（7家） 刺殺 1家（梅林）→ 刺中梅林（三藍死）');

    const threeRed = makeTenPlayerPracticeRoom({
      evilWins: true,
      endReason: 'failed_quests',
      assassinTargetId: undefined,
    });
    expect(getPracticeOutcomeSummary(threeRed).shortLabel).toBe('三紅');
    const redText = formatPracticeReplayDetailText(threeRed);
    expect(redText).toContain('結果：三紅（邪惡方勝・三次任務失敗）');
    expect(redText).not.toContain('【刺殺結果】');

    const fiveReject = makeTenPlayerPracticeRoom({
      evilWins: true,
      endReason: 'vote_rejections',
      assassinTargetId: undefined,
    });
    expect(getPracticeOutcomeSummary(fiveReject).detailLabel).toBe('三紅（邪惡方勝・連續五次否決）');

    const timeout = makeTenPlayerPracticeRoom({
      evilWins: false,
      endReason: 'assassination_timeout',
      assassinTargetId: undefined,
    });
    const timeoutText = formatPracticeReplayDetailText(timeout);
    expect(timeoutText).toContain('結果：三藍活（正義方勝・刺殺逾時）');
    expect(timeoutText).toContain('刺殺逾時（三藍活）');
  });

  it('builds a clean .txt filename with date and sanitized room id', () => {
    const room = makeTenPlayerPracticeRoom({ id: 'PRACTICE-9Z8Y' });
    const filename = buildPracticeReplayFilename(room, new Date(2026, 10, 30));
    expect(filename).toBe('avalon-practice-20261130-PRACTICE-9Z8Y.txt');
  });
});

// ---------------------------------------------------------------------------
// 簡寫版（預設複製）：真的練習局 PRACTICE-0566EBB7E4
// ---------------------------------------------------------------------------

/** 座位 1..9、0 → 0-based index。 */
const seatIdx = (c: string): number => (c === '0' ? 9 : Number(c) - 1);

/**
 * 從牌局摘要組出 Room：每派 [隊長, 隊伍, 額外的外白座位]；沒寫的人照常（隊內贊成、隊外反對）。
 * 第 5 派是伺服器補的強制局（全員贊成）。
 */
function makeRoomFromSummary(): Room {
  // 1忠 2德 3派 4忠 5梅 6忠 7刺 8忠 9娜 0奧
  const roles: Role[] = ['loyal', 'mordred', 'percival', 'loyal', 'merlin', 'loyal', 'assassin', 'loyal', 'morgana', 'oberon'];
  const players: Record<string, Player> = {};
  roles.forEach((role, i) => {
    const pid = `p${i + 1}`;
    players[pid] = {
      id: pid,
      name: i === 9 ? '真人' : `AI騎士_ED_0${i + 1}`,
      role,
      team: role === 'merlin' || role === 'percival' || role === 'loyal' ? 'good' : 'evil',
      status: 'active',
      isBot: i !== 9,
      createdAt: 1_700_000_000_000,
    };
  });
  const ids = Object.keys(players);
  const id = (c: string): string => ids[seatIdx(c)];

  const rounds: Array<{ props: Array<[string, string, string?]>; fails: number }> = [
    { props: [['1', '168'], ['2', '279'], ['3', '340'], ['4', '460'], ['5', '158']], fails: 0 },
    { props: [['6', '1568'], ['7', '1578'], ['8', '1568'], ['9', '1589'], ['0', '1580']], fails: 1 },
    { props: [['1', '1568'], ['2', '2568'], ['3', '1358', '0'], ['4', '1458', '0'], ['5', '1568']], fails: 0 },
    // 第 4 局的票數摘要沒記；假設隊伍 5 人＋0家贊成（6/4 通過）。
    { props: [['6', '14568', '0']], fails: 0 },
  ];

  const voteHistory: Room['voteHistory'] = [];
  const questHistory: Room['questHistory'] = [];
  rounds.forEach((r, ri) => {
    r.props.forEach(([leader, team, white], ai) => {
      const forced = ai === 4;
      const votes: Record<string, boolean> = {};
      for (const pid of ids) votes[pid] = forced;
      if (!forced) {
        for (const c of team) votes[id(c)] = true;
        for (const c of white ?? '') votes[id(c)] = true;
      }
      const approved = ai === r.props.length - 1;
      voteHistory.push({ round: ri + 1, attempt: ai + 1, leader: id(leader), team: [...team].map(id), approved, votes });
    });
    const passing = r.props[r.props.length - 1][1];
    questHistory.push({ round: ri + 1, team: [...passing].map(id), result: r.fails > 0 ? 'fail' : 'success', failCount: r.fails });
  });

  return {
    id: 'PRACTICE-0566EBB7E4',
    name: '練習房',
    host: ids[9],
    state: 'ended',
    players,
    maxPlayers: 10,
    currentRound: 4,
    maxRounds: 5,
    votes: {},
    questTeam: [],
    questResults: ['success', 'fail', 'success', 'success', 'pending'],
    failCount: 0,
    evilWins: false,
    leaderIndex: 5,
    voteHistory,
    questHistory,
    questVotedCount: 0,
    endReason: 'assassination_failed',
    assassinTargetId: id('1'),
    roleOptions: { percival: true, morgana: true, mordred: true, oberon: true, ladyOfTheLake: true },
    readyPlayerIds: [],
    ladyOfTheLakeEnabled: true,
    ladyOfTheLakeHistory: [
      // 0家（奧伯倫）湖 9家（莫甘娜）：實際紅、宣告藍 → 牌譜寫宣告「o」
      { round: 2, holderId: id('0'), targetId: id('9'), result: 'evil', declared: true, declaredClaim: 'good' },
      { round: 3, holderId: id('9'), targetId: id('8'), result: 'good', declared: true, declaredClaim: 'good' },
    ],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_120_000,
  };
}

const EXPECTED_NAMES = ['1.AI騎士_ED_01', '2.AI騎士_ED_02', '3.AI騎士_ED_03', '4.AI騎士_ED_04', '5.AI騎士_ED_05',
  '6.AI騎士_ED_06', '7.AI騎士_ED_07', '8.AI騎士_ED_08', '9.AI騎士_ED_09'];

const EXPECTED_COMPACT = [
  '168',
  '279',
  '340',
  '460',
  '158',
  'ooo',
  '1568',
  '1578',
  '1568',
  '1589',
  '1580',
  'ooox',
  '0>9 o',
  '1568',
  '2568',
  '1358 0+',
  '1458 0+',
  '1568',
  'oooo',
  '9>8 o',
  '14568 0+',
  'ooooo',
  '792035',
  '刺殺對象: 1',
  '遊戲結果: 三藍活',
  ...EXPECTED_NAMES,
  '0.你',
];

describe('practiceReplayText compact version (owner 2026-12-02)', () => {
  it('prints the real practice game exactly in the 牌譜紀錄 notation, the viewer as 你', () => {
    const text = formatPracticeReplayText(makeRoomFromSummary(), { currentPlayerId: 'p10' });
    expect(text.split('\n')).toEqual(EXPECTED_COMPACT);
    expect(text).not.toContain('真人');
    expect(text).not.toMatch(/10\s*(家|號)/);
    // 沒給自己是誰：照座位名
    expect(formatPracticeReplayText(makeRoomFromSummary()).split('\n').slice(-1)).toEqual(['0.真人']);
  });

  it('is the same text the records page builds (recordsText), only the 刺客刺殺 line becomes 刺殺對象＋遊戲結果', () => {
    const room = makeRoomFromSummary();
    const records = recordsText(practiceRecordGame(room)).split('\n');
    const end = EXPECTED_COMPACT.indexOf('792035') + 1;
    expect(records.slice(0, end)).toEqual(EXPECTED_COMPACT.slice(0, end));
    expect(records[end]).toBe('刺客刺殺:1');
    expect(records.slice(end + 1)).toEqual([...EXPECTED_NAMES, '0.真人']);
  });

  it('round-trips through the 牌譜 parser: same teams, votes, missions, lake claims, roles and assassination', () => {
    const room = makeRoomFromSummary();
    const text = formatPracticeReplayText(room, { currentPlayerId: 'p10' });
    const lines = text.split('\n');
    const at = lines.findIndex((line) => line.startsWith('刺殺對象: '));
    const config = lines[at - 1];
    const target = lines[at].slice('刺殺對象: '.length);
    expect(lines[at + 1]).toBe('遊戲結果: 三藍活');
    const v2 = parseSheetsGameCell({
      gameText: text,
      roleCode: config,
      locationCode: '線瓦',
      playedAtStr: '2026/12/02',
      gameNumInDay: 1,
      playerNames: Array(10).fill(''),
      assassinTargetRaw: target,
    });

    const ids = Object.keys(room.players);
    const seatOfId = (pid: string): number => ids.indexOf(pid) + 1;
    expect(v2.missions).toHaveLength(room.voteHistory.length);
    v2.missions.forEach((m, i) => {
      const v = room.voteHistory[i];
      expect(m.round).toBe(v.round);
      expect(m.proposalIndex).toBe(v.attempt);
      expect(m.leaderSeat).toBe(seatOfId(v.leader));
      expect(m.teamSeats).toEqual(v.team.map(seatOfId).sort((a, b) => a - b));
      expect(m.passed).toBe(v.approved);
      if (v.attempt < 5) {
        expect(m.votes).toEqual(ids.map((pid) => (v.votes[pid] ? 'approve' : 'reject')));
      }
      const quest = room.questHistory.find((q) => q.round === v.round);
      if (v.approved && quest) expect(m.questResult?.failCount).toBe(quest.failCount);
    });
    expect(v2.ladyChain?.map((l) => [l.round, l.holderSeat, l.targetSeat, l.declaration, l.actual])).toEqual([
      [2, 10, 9, 'good', 'evil'],
      [3, 9, 8, 'good', 'good'],
    ]);
    expect(v2.finalResult.roles).toEqual({ assassin: 7, morgana: 9, mordred: 2, oberon: 10, percival: 3, merlin: 5 });
    expect(v2.finalResult.winReason).toBe('threeBlue_merlinAlive');
    expect(v2.finalResult.assassinTargetSeat).toBe(1);
  });

  it('marks in-team rejects with - and writes ? for an undeclared lake and for roles not in the game', () => {
    const room = makeTenPlayerPracticeRoom();
    const lines = formatPracticeReplayText(room, { currentPlayerId: 'human-1' }).split('\n');
    // 第 1 局第 1 派：隊伍 1、3、0 全贊成，沒有異常
    expect(lines[0]).toBe('130');
    // 第 1 局第 2 派：隊伍 1、2、4，外白 3、5、6
    expect(lines[1]).toBe('124 356+');
    expect(lines.slice(2, 10)).toEqual(['ooo', '1270 89+', 'ooxx', '0>7 o', '789021', '刺殺對象: 3', '遊戲結果: 三藍活', '1.你']);
    expect(lines[lines.length - 1]).toBe('0.AI騎士_百科_09');

    const inBlack = makeTenPlayerPracticeRoom({
      voteHistory: [{ round: 1, attempt: 1, leader: 'human-1', team: ['human-1', 'bot-2', 'bot-4'], approved: false,
        votes: { 'human-1': true, 'bot-2': false, 'bot-3': true, 'bot-4': false } }],
      questHistory: [],
      ladyOfTheLakeHistory: [],
    });
    expect(formatPracticeReplayText(inBlack).split('\n')[0]).toBe('124 24- 3+');

    const undeclared = makeTenPlayerPracticeRoom({
      ladyOfTheLakeHistory: [{ round: 2, holderId: 'bot-10', targetId: 'bot-7', result: 'evil', declared: false }],
    });
    expect(formatPracticeReplayText(undeclared).split('\n')).toContain('0>7 ?');

    const sevenPlayers = makeTenPlayerPracticeRoom();
    const kept = Object.keys(sevenPlayers.players).slice(0, 7);
    sevenPlayers.players = Object.fromEntries(kept.map((pid) => [pid, sevenPlayers.players[pid]]));
    sevenPlayers.voteHistory = [];
    sevenPlayers.questHistory = [];
    sevenPlayers.ladyOfTheLakeHistory = [];
    sevenPlayers.assassinTargetId = undefined;
    sevenPlayers.endReason = 'assassination_timeout';
    expect(formatPracticeReplayText(sevenPlayers, { currentPlayerId: 'human-1' }).split('\n')).toEqual(['7???21', '刺殺對象: 無', '遊戲結果: 三藍活', '1.你',
      '2.AI騎士_百科_01', '3.AI騎士_百科_02', '4.AI騎士_百科_03', '5.AI騎士_百科_04', '6.AI騎士_百科_05', '7.AI騎士_百科_06']);

    const threeRed = makeTenPlayerPracticeRoom({ evilWins: true, endReason: 'failed_quests', assassinTargetId: undefined });
    expect(formatPracticeReplayText(threeRed).split('\n')).toContain('遊戲結果: 三紅');
    expect(formatPracticeReplayText(threeRed).split('\n')).toContain('刺殺對象: 無');
  });
});
