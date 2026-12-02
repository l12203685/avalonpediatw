import { describe, expect, it } from 'vitest';
import { parseHumanGames, studyHumans, type HumanGame } from './acdHumans';
import {
  ANY,
  LINES,
  adjacent,
  breaksHardRule,
  combos,
  hashOrder,
  lineById,
  oppositeSide,
  pickTeam,
  seatName,
  shapeOf,
  smooth12,
  smooth13,
  teamText,
} from './acdLines';
import { parseVariants } from './acdVariants';

describe('acdVariants 解析規則與邊界錯誤', () => {
  it('parseVariants 收到空字串或純空白時回傳空的對應表', () => {
    expect(parseVariants('').size).toBe(0);
    expect(parseVariants('   ').size).toBe(0);
  });

  it('parseVariants 允許開關前後空白、多餘逗號、含底線連字號代號，並同時解析 seed 與開關', () => {
    const map = parseVariants(' , V_1-a: infoValue92=0.25 + seed=rws.2_a-b + , V0: ');
    expect(map.size).toBe(2);
    const v1 = map.get('V_1-a')!;
    expect(v1.tuning).toEqual({ infoValue92: 0.25 });
    expect(v1.seed).toBe('rws.2_a-b');
    expect(v1.spec).toBe('V_1-a: infoValue92=0.25 + seed=rws.2_a-b +');

    const v0 = map.get('V0')!;
    expect(v0.tuning).toEqual({});
    expect(v0.seed).toBeNull();
  });

  it('parseVariants 遇到非法代號字元、空代號或非法 seed 時會丟錯', () => {
    expect(() => parseVariants(':infoValue92=0.3')).toThrow('代號:開關=值');
    expect(() => parseVariants('A.B:infoValue92=0.3')).toThrow('變體代號不對');
    expect(() => parseVariants('A B:infoValue92=0.3')).toThrow('變體代號不對');
    expect(() => parseVariants('S1:seed=')).toThrow('seed 不對');
    expect(() => parseVariants('S1:seed=bad/seed')).toThrow('seed 不對');
    expect(() => parseVariants('S1:seed=has space')).toThrow('seed 不對');
  });
});

describe('acdHumans 虛構資料過濾與分類統計', () => {
  function makeCache(games: unknown[][]) {
    return {
      fields: ['cat', 'outcome', 'config', 'votes', 'lineup'],
      vocab: {
        category: ['線瓦', '面瓦', '娛樂'],
        outcome: ['三紅', '三藍死', '三藍活', '中離'],
      },
      games,
    };
  }

  it('parseHumanGames 接受線瓦與面瓦並正確轉換三種結局與零家座位', () => {
    const cache = makeCache([
      [0, 0, '123056', [[1, 1, '140', ''], [1, 2, '248', ''], [1, 3, '317', ''], [2, 1, '1234', '']], null],
      [1, 1, '234567', [[1, 1, '147', ''], [1, 2, '248', ''], [1, 3, '328', '']], null],
      [1, 2, '234567', [[1, 1, '147', ''], [1, 2, '247', ''], [1, 3, '327', '']], null],
    ]);
    const parsed = parseHumanGames(cache);
    expect(parsed).toHaveLength(3);
    expect(parsed[0].t[0]).toEqual([1, 4, 10]);
    expect(parsed.map((g) => g.outcome)).toEqual(['R', 'K', 'B']);
    expect(parsed.every((g) => g.strong === false)).toBe(true);
  });

  it('parseHumanGames 濾掉未知結局、錯誤配置長度、缺漏派隊或重複座位的壞局', () => {
    const validVotes = [[1, 1, '147', ''], [1, 2, '248', ''], [1, 3, '317', '']];
    const cache = makeCache([
      [0, 3, '234567', validVotes, null], // 未知結局
      [0, 0, '23456', validVotes, null], // config 長度非 6
      [0, 0, null, validVotes, null], // config 為 null
      [0, 0, '234567', null, null], // votes 為 null
      [0, 0, '234567', [[1, 1, '147', ''], [1, 2, '248', ''], [1, 4, '317', '']], null], // 缺少 1-3
      [0, 0, '234567', [[1, 1, '14', ''], [1, 2, '248', ''], [1, 3, '317', '']], null], // 隊伍不滿 3 人
      [0, 0, '234567', [[1, 1, '144', ''], [1, 2, '248', ''], [1, 3, '317', '']], null], // 隊伍有重複座位
      [0, 0, '234567', [[1, 1, '14a', ''], [1, 2, '248', ''], [1, 3, '317', '']], null], // 非數字座位
    ]);
    expect(parseHumanGames(cache)).toEqual([]);
  });

  it('parseHumanGames 依紅藍雙方平均 PR 門檻五十五判定強者局並正確處理零家在紅方', () => {
    const votes = [[1, 1, '147', ''], [1, 2, '248', ''], [1, 3, '317', '']];
    // config 前 4 碼為紅方：1、2、3、0(10)
    const exact55 = [55, 55, 55, 55, 55, 55, 55, 55, 55, 55];
    // 紅方 (1,2,3,10) 平均 = (60+60+60+30)/4 = 52.5 < 55，藍方平均 = 70
    const redWeak = [60, 60, 60, 70, 70, 70, 70, 70, 70, 30];
    // 藍方 (4..9) 平均 = 54 < 55，紅方平均 = 70
    const blueWeak = [70, 70, 70, 54, 54, 54, 54, 54, 54, 70];
    const cache = makeCache([
      [0, 2, '123045', votes, [0, 0, exact55]],
      [0, 2, '123045', votes, [0, 0, redWeak]],
      [0, 2, '123045', votes, [0, 0, blueWeak]],
      [0, 2, '123045', votes, [0, 0, [60, 60]]], // PR 長度不為 10
    ]);
    const parsed = parseHumanGames(cache);
    expect(parsed.map((g) => g.strong)).toEqual([true, false, false, false]);
  });

  it('studyHumans 在空資料時回傳全零統計，多局時正確彙總自派率、形狀與排序後的組合表', () => {
    const empty = studyHumans([]);
    expect(empty.games).toBe(0);
    expect(empty.strongGames).toBe(0);
    expect(empty.self12).toBe(0);
    expect(empty.self13).toBe(0);
    expect(empty.combos).toEqual([]);

    const games: HumanGame[] = [
      // 自分散 -> 延伸 -> 跟1-2（平滑線），2家自派、3家自派
      { t: [[1, 4, 7], [2, 4, 7], [2, 3, 7]], outcome: 'B', strong: true },
      // 同上組合第二局（強者局非真）
      { t: [[1, 4, 7], [2, 4, 7], [2, 3, 7]], outcome: 'R', strong: false },
      // 自分散 -> 修正 -> 綜合（極化線），2家不自派、3家不自派
      { t: [[1, 4, 7], [4, 8, 9], [1, 7, 9]], outcome: 'K', strong: true },
    ];
    const s = studyHumans(games);
    expect(s.games).toBe(3);
    expect(s.strongGames).toBe(2);
    expect(s.self12).toBeCloseTo(2 / 3, 10);
    expect(s.self13).toBeCloseTo(2 / 3, 10);
    expect(s.shape['平滑線'].all).toEqual({ n: 2, R: 1, K: 0, B: 1 });
    expect(s.shape['平滑線'].strong).toEqual({ n: 1, R: 0, K: 0, B: 1 });
    expect(s.shape['極化線'].all).toEqual({ n: 1, R: 0, K: 1, B: 0 });
    expect(s.combos[0].key).toBe('自分散→延伸→跟1-2');
    expect(s.combos[0].all.n).toBe(2);
    expect(s.combos[1].key).toBe('自分散→修正→綜合');
    expect(s.combos[1].all.n).toBe(1);
  });
});

describe('acdLines 輔助函式、環狀相鄰、反邊配對與硬規則邊界', () => {
  it('seatName 與 teamText 正確格式化一般座位與十號零家座位', () => {
    expect(seatName(1)).toBe('1家');
    expect(seatName(9)).toBe('9家');
    expect(seatName(10)).toBe('0家');
    expect(teamText([10, 4, 1])).toBe('140');
    expect(teamText([8, 2, 10, 5])).toBe('2580');
  });

  it('adjacent 正確判斷一般相鄰與一號和十號的環狀相鄰', () => {
    expect(adjacent(1, 10)).toBe(true);
    expect(adjacent(10, 1)).toBe(true);
    expect(adjacent(4, 5)).toBe(true);
    expect(adjacent(1, 1)).toBe(false);
    expect(adjacent(1, 3)).toBe(false);
    expect(adjacent(1, 9)).toBe(false);
  });

  it('oppositeSide 處理空挑選、人數過多、環狀相鄰與需要回溯的二分圖配對', () => {
    expect(oppositeSide([4, 7], [])).toBe(false);
    expect(oppositeSide([4], [3, 5])).toBe(false);
    // 環狀相鄰：1 挨著 10、5 挨著 4
    expect(oppositeSide([10, 4], [1, 5])).toBe(true);
    // 需要回溯：5 同時挨著 4 與 6，7 只挨著 6，必須把 5 配給 4、7 配給 6
    expect(oppositeSide([6, 4], [5, 7])).toBe(true);
    // 3 與 5 都只挨著 4，無法各自配到不同隊員
    expect(oppositeSide([4, 8], [3, 5])).toBe(false);
  });

  it('smooth12、smooth13 與 shapeOf 完整對應平滑線、極化線與混合', () => {
    expect(smooth12('延伸')).toBe(true);
    expect(smooth12('修正')).toBe(false);
    expect(smooth12('反邊')).toBe(false);
    expect(smooth12('新分支')).toBe(false);

    expect(smooth13('跟1-2')).toBe(true);
    expect(smooth13('交集')).toBe(true);
    expect(smooth13('綜合')).toBe(false);
    expect(smooth13('跟1-1')).toBe(false);
    expect(smooth13('第三分支')).toBe(false);

    expect(shapeOf('延伸', '交集')).toBe('平滑線');
    expect(shapeOf('延伸', '綜合')).toBe('混合');
    expect(shapeOf('反邊', '第三分支')).toBe('極化線');
  });

  it('combos 正確處理取零個、超過池大小與一般組合列舉', () => {
    expect(combos([1, 2, 3], 0)).toEqual([[]]);
    expect(combos([1, 2], 3)).toEqual([]);
    expect(combos([1, 2, 3, 4], 2)).toEqual([
      [1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4],
    ]);
  });

  it('breaksHardRule 只對梅林與雙拇指在場的派西生效，單拇指或其他角色不觸發', () => {
    expect(breaksHardRule([1, 4, 7], { role: 'merlin', merlinSees: [2, 5, 8], thumbs: [] })).toBe(false);
    expect(breaksHardRule([1, 4, 7], { role: 'percival', merlinSees: [], thumbs: [4] })).toBe(false);
    expect(breaksHardRule([1, 4, 7], { role: 'percival', merlinSees: [], thumbs: [2, 5] })).toBe(false);
    expect(breaksHardRule([1, 4, 7], { role: 'loyal', merlinSees: [1], thumbs: [4, 7] })).toBe(false);
  });

  it('LINES 包含唯一代號、對照線與任意線，hashOrder 與 pickTeam 在空池與相同輸入下行為確定', () => {
    expect(new Set(LINES.map((l) => l.id)).size).toBe(LINES.length);
    expect(lineById('base')).toEqual({ id: 'base', name: '引擎自己派（對照）', c11: null, c12: null, c13: null });
    expect(lineById('R-R-R')).toEqual({ id: 'R-R-R', name: '任意→任意→任意', c11: ANY, c12: ANY, c13: ANY });

    expect(hashOrder(0, 'S-F-1', 0, 1)).toEqual([]);
    expect(hashOrder(1, 'S-F-1', 0, 1)).toEqual([0]);
    expect(hashOrder(10, 'S-F-1', 42, 2)).toEqual(hashOrder(10, 'S-F-1', 42, 2));

    const emptyPick = pickTeam(1, '不存在的類別', [], 'S-F-1', 0, { role: 'loyal', merlinSees: [], thumbs: [] });
    expect(emptyPick).toEqual({ team: null, tries: 0 });
  });
});
