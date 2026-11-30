/**
 * 單機練習局純文字牌譜與角色答案單元測試（Issue #238）。
 * 驗證：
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
  formatPracticeReplayText,
  formatPracticeSeat,
  getPracticeOutcomeSummary,
} from '../../../web/src/utils/practiceReplayText';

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

describe('practiceReplayText (Issue #238)', () => {
  it('formats seat 10 strictly as 0家 and never emits 10家 or 10號', () => {
    expect(formatPracticeSeat(1)).toBe('1家');
    expect(formatPracticeSeat(9)).toBe('9家');
    expect(formatPracticeSeat(10)).toBe('0家');

    const room = makeTenPlayerPracticeRoom();
    const text = formatPracticeReplayText(room, { currentPlayerId: 'human-1' });
    expect(text).not.toMatch(/10\s*(家|號)/);
    expect(text).toContain('0家：奧伯倫（紅方）');
  });

  it('outputs full replay sections: outcome, proposals, votes, quests, lady, assassination, and all 10 roles', () => {
    const room = makeTenPlayerPracticeRoom();
    const text = formatPracticeReplayText(room, {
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
    const deadText = formatPracticeReplayText(deadBlue);
    expect(deadText).toContain('結果：三藍死（邪惡方勝・刺中梅林）');
    expect(deadText).toContain('刺客（7家） 刺殺 1家（梅林）→ 刺中梅林（三藍死）');

    const threeRed = makeTenPlayerPracticeRoom({
      evilWins: true,
      endReason: 'failed_quests',
      assassinTargetId: undefined,
    });
    expect(getPracticeOutcomeSummary(threeRed).shortLabel).toBe('三紅');
    const redText = formatPracticeReplayText(threeRed);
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
    const timeoutText = formatPracticeReplayText(timeout);
    expect(timeoutText).toContain('結果：三藍活（正義方勝・刺殺逾時）');
    expect(timeoutText).toContain('刺殺逾時（三藍活）');
  });

  it('builds a clean .txt filename with date and sanitized room id', () => {
    const room = makeTenPlayerPracticeRoom({ id: 'PRACTICE-9Z8Y' });
    const filename = buildPracticeReplayFilename(room, new Date(2026, 10, 30));
    expect(filename).toBe('avalon-practice-20261130-PRACTICE-9Z8Y.txt');
  });
});
