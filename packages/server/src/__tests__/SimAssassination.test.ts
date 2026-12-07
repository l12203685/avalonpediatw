/**
 * 模擬瓦刺殺題的紅方資訊（站長 2026-12-05：「模擬的刺殺應該給所有紅方的位置和角色 不是只給夜間資訊」）：
 * 刺殺時紅方全部開牌討論，所以題目列出其他紅方全部的座位和角色（奧伯倫也列），刺任何一個紅方都擋下來並說是什麼角色。
 * 配置跟百科模擬題「753921」一樣：1梅 2派 3德 4忠 5娜 6忠 7刺 8忠 9奧 0忠。
 */
import { describe, expect, it } from 'vitest';
import type { Role } from '@avalon/shared';
import { assassinationRedLine, formatAssassinStart, killTeammateText } from '../bots/simulation/replies';
import { assassinationReds, sightFor, type SimGame } from '../bots/simulation/scenario';
import { assassinationMates } from '../bots/threads/draft';

const ROLES: Role[] = ['merlin', 'percival', 'mordred', 'loyal', 'morgana', 'loyal', 'assassin', 'loyal', 'oberon', 'loyal'];
const GAME = { playerCount: 10, seatRoles: ROLES } as unknown as SimGame;

describe('刺殺題：紅方全部開牌', () => {
  it('lists every other red with its role, Oberon included, in the Threads order (Morgana, Mordred, Oberon)', () => {
    expect(assassinationReds(GAME, 7)).toEqual([
      { seat: 5, role: 'morgana' },
      { seat: 3, role: 'mordred' },
      { seat: 9, role: 'oberon' },
    ]);
    // 夜裡的視角只有 3 5（看不到奧伯倫、也不知道誰是誰）；刺殺題不再用它。
    expect(sightFor(GAME, 7)).toEqual({ kind: 'evil', mates: [3, 5] });
    expect(assassinationRedLine(GAME, 7)).toBe('紅方全部開牌：5家 莫甘娜、3家 莫德雷德、9家 奧伯倫');
  });

  it('works the same for any red viewer (Morgana, Oberon): the assassin is listed last, the viewer never', () => {
    expect(assassinationRedLine(GAME, 5)).toBe('紅方全部開牌：3家 莫德雷德、9家 奧伯倫、7家 刺客');
    expect(assassinationRedLine(GAME, 9)).toBe('紅方全部開牌：5家 莫甘娜、3家 莫德雷德、7家 刺客');
    expect(assassinationReds(GAME, 9).map((m) => m.seat)).not.toContain(9);
  });

  it('seat 10 is written 0家', () => {
    const g = { playerCount: 10, seatRoles: ['merlin', 'percival', 'loyal', 'loyal', 'morgana', 'loyal', 'assassin', 'loyal', 'mordred', 'oberon'] } as unknown as SimGame;
    expect(assassinationRedLine(g, 7)).toBe('紅方全部開牌：5家 莫甘娜、9家 莫德雷德、0家 奧伯倫');
  });

  it('the Threads 刺殺題 line and the 模擬瓦 line come from the same roster', () => {
    expect(assassinationMates(GAME, 7)).toBe('隊友 5家莫甘娜 & 3家莫德雷德 & 9家奧伯倫');
  });

  it('the start text shows the full red roster on the second line, not the night teammates', () => {
    const text = formatAssassinStart({ exerciseId: 'T0000-A', game: GAME, seat: 7, sight: sightFor(GAME, 7), shown: [], platform: 'line' });
    expect(text.split('\n').slice(0, 2)).toEqual(['【模擬瓦 T0000-A】你是 7家・刺客', '紅方全部開牌：5家 莫甘娜、3家 莫德雷德、9家 奧伯倫']);
    expect(text).toContain('三藍，輪到你刺');
    expect(text).not.toContain('隊友 3 5');
  });

  it('a kill on a red is refused with that red’s role', () => {
    expect(killTeammateText(9, false, 'oberon')).toBe('9家 是紅方的奧伯倫（刺殺時紅方全部開牌），換一個座位。');
    expect(killTeammateText(10, false, 'mordred')).toBe('0家 是紅方的莫德雷德（刺殺時紅方全部開牌），換一個座位。');
    expect(killTeammateText(7, true, 'assassin')).toBe('你自己是刺客，換一個座位。');
    expect(killTeammateText(5, true, 'morgana')).toBe('你自己是莫甘娜，換一個座位。');
  });
});
