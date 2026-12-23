import { describe, expect, it } from 'vitest';
import { addGame, armDigest, gameDigest, meanCi, pairHuman, pairSelfPlay, rangeGaps, summarizeGame, type GameStat, type HumanRow, type SelfPlayGame } from './pair';
import { renderMarkdown, runProblems, type MeasureSummary, type RunFact } from './summary';

// 10 人局：紅方＝刺客 1、莫甘娜 2、莫德雷德 3、奧伯倫 4；派西 5、梅林 6；忠臣 7–10。
const ROLES = { assassin: 1, morgana: 2, mordred: 3, oberon: 4, percival: 5, merlin: 6 };
type Proposal = [round: number, proposalIndex: number, leaderSeat: number, teamSeats: number[]];

function game(i: number, outcome: 'alive' | 'killed' | 'red', proposals: Proposal[] = [], volatile: Record<string, unknown> = {}): SelfPlayGame {
  return {
    i,
    winner: outcome === 'alive' ? 'good' : 'evil',
    threeBlue: outcome !== 'red',
    merlinKilled: outcome === 'killed',
    rec: {
      gameId: 'AI-00000000', playedAt: 1, totalDurationMs: 2, ...volatile,
      finalResult: { roles: ROLES },
      missions: proposals.map(([round, proposalIndex, leaderSeat, teamSeats]) => ({ round, proposalIndex, leaderSeat, teamSeats })),
    },
  };
}

function arm(games: SelfPlayGame[]): Map<number, GameStat> {
  const m = new Map<number, GameStat>();
  for (const g of games) addGame(m, g);
  return m;
}

describe('自我對打的成對彙總', () => {
  it('只配兩邊都有的局號；勝率、三藍、三藍死與成對差的區間照公式', () => {
    const base = arm([game(0, 'red'), game(1, 'alive'), game(2, 'killed'), game(3, 'alive')]);
    const cand = arm([game(0, 'alive'), game(1, 'alive'), game(2, 'killed'), game(3, 'red'), game(4, 'alive')]);
    const p = pairSelfPlay(base, cand);
    expect(p.n).toBe(4);
    // 藍方勝的成對差 = [+1, 0, 0, −1]：平均 0，樣本變異數 2/3，半寬 1.959964·√((2/3)/4)
    expect(p.blueWin.base).toBe(0.5);
    expect(p.blueWin.cand).toBe(0.5);
    expect(p.blueWin.delta).toBe(0);
    expect(p.blueWin.high).toBeCloseTo(1.959964 * Math.sqrt(2 / 3 / 4), 12);
    expect(p.blueWin.low).toBeCloseTo(-p.blueWin.high!, 12);
    expect(p.blueWin).toMatchObject(meanCiOf([1, 0, 0, -1]));
    expect(p.threeBlue).toMatchObject({ base: 0.75, cand: 0.75, delta: 0 });
    expect(p.threeBlueKilled).toEqual({ base: 0.25, cand: 0.25, delta: 0, low: 0, high: 0 });
    expect(p.killedGivenThreeBlue).toMatchObject({ base: 1 / 3, cand: 1 / 3, baseN: 3, candN: 3, delta: 0 });
    expect(p.outcomeDiffers).toBe(2);
    expect(p.gamesChanged).toBe(2);
  });

  it('候選每一局都比基準好時，差與區間都是 +1', () => {
    const p = pairSelfPlay(arm([0, 1, 2].map((i) => game(i, 'red'))), arm([0, 1, 2].map((i) => game(i, 'alive'))));
    expect(p.blueWin).toEqual({ base: 0, cand: 1, delta: 1, low: 1, high: 1 });
    // 基準沒有任何一局三藍：刺中率的分母是 0，不給數字
    expect(p.killedGivenThreeBlue).toMatchObject({ base: null, cand: 0, baseN: 0, candN: 3, delta: null, low: null, high: null });
  });

  it('只有一局、或分母只來自一局時給差但不給區間', () => {
    const one = pairSelfPlay(arm([game(0, 'red')]), arm([game(0, 'alive')]));
    expect(one.blueWin).toEqual({ base: 0, cand: 1, delta: 1, low: null, high: null });
    // 六局裡只有第 3 局的派西派過隊：重抽幾次都是同一個差，不能寫成 [−100, −100]
    const games = (red: boolean): SelfPlayGame[] => [0, 1, 2, 3, 4, 5].map((i) => game(i, 'alive', [[3, 1, 7, [7, 8, 9, 10]], ...(i === 3 ? [[4, 1, 5, [5, red ? 1 : 6, 7, 8, 9]] as Proposal] : [])]));
    const p = pairSelfPlay(arm(games(true)), arm(games(false)));
    expect(p.proposals!.find((r) => r.key === 'percival:real')!.anyRed).toEqual({ base: 1, cand: 0, baseN: 1, candN: 1, delta: -1, low: null, high: null });
    expect(p.proposals!.find((r) => r.key === 'loyal:real')!.anyRed).toMatchObject({ baseN: 6, delta: 0, low: 0, high: 0 });
  });

  it('派隊帶紅／帶拇指：照隊長角色與階段分組，莫德雷德是紅但不是拇指，紅方隊長不算', () => {
    const proposals = (clean: boolean): Proposal[] => [
      [1, 1, 7, clean ? [7, 8, 9] : [7, 1, 8]],          // 忠臣、第 1 局第 1 次（doomed）：刺客在隊上
      [1, 5, 8, clean ? [8, 9, 10] : [8, 3, 9]],         // 忠臣、第 1 局第 5 次（real，R1F）：莫德雷德在隊上
      [3, 1, 6, [6, 7, 8, 9]],                           // 梅林：乾淨
      [3, 2, 1, [1, 2, 3, 4]],                           // 刺客當隊長：不算
      [4, 1, 5, [5, 1, 2, 9, 10]],                       // 派西：兩個拇指
    ];
    const ids = [0, 1, 2, 3, 4, 5];
    const p = pairSelfPlay(arm(ids.map((i) => game(i, 'alive', proposals(false)))), arm(ids.map((i) => game(i, 'alive', proposals(true)))));
    const row = (key: string) => p.proposals!.find((r) => r.key === key)!;
    expect(p.proposals!.map((r) => r.key)).toEqual(['loyal:real', 'loyal:doomed', 'merlin:real', 'percival:real', 'loyal:R1', 'loyal:R1F']);
    expect(row('loyal:doomed').anyRed).toEqual({ base: 1, cand: 0, baseN: 6, candN: 6, delta: -1, low: -1, high: -1 });
    expect(row('loyal:doomed').thumb).toMatchObject({ base: 1, cand: 0 });
    expect(row('loyal:real').anyRed).toMatchObject({ base: 1, cand: 0, delta: -1 });
    expect(row('loyal:real').thumb).toMatchObject({ base: 0, cand: 0, delta: 0 });
    expect(row('loyal:R1F').anyRed).toMatchObject({ base: 1, cand: 0 });
    expect(row('merlin:real').anyRed).toMatchObject({ base: 0, cand: 0, baseN: 6 });
    expect(row('percival:real').twoThumbs).toMatchObject({ base: 1, cand: 1, delta: 0, low: 0, high: 0 });
    expect(p.gamesChanged).toBe(6);
    expect(p.outcomeDiffers).toBe(0);
  });

  it('牌譜沒帶派隊紀錄時不出派隊表', () => {
    const bare = (i: number): SelfPlayGame => ({ i, winner: 'good', threeBlue: true, merlinKilled: false });
    expect(pairSelfPlay(arm([bare(0)]), arm([bare(0)])).proposals).toBeNull();
  });
});

describe('對局雜湊與分片', () => {
  it('房號、時間、局號以外的內容相同就同一個雜湊；任何一步不同就不同', () => {
    const a = game(7, 'alive', [[1, 1, 7, [7, 8, 9]]]);
    const b = game(7, 'alive', [[1, 1, 7, [7, 8, 9]]], { gameId: 'AI-FFFFFFFF', playedAt: 999, totalDurationMs: 5 });
    expect(gameDigest(a)).toBe(gameDigest(b));
    expect(gameDigest(game(8, 'alive', [[1, 1, 7, [7, 8, 9]]]))).toBe(gameDigest(a));
    expect(gameDigest(game(7, 'alive', [[1, 1, 7, [7, 8, 10]]]))).not.toBe(gameDigest(a));
    expect(gameDigest(game(7, 'killed', [[1, 1, 7, [7, 8, 9]]]))).not.toBe(gameDigest(a));
    expect(summarizeGame(a).digest).toBe(gameDigest(a));
  });

  it('同一批局不管怎麼分片、哪一片先到，整邊的雜湊都相同；少一局就不同', () => {
    const games = [0, 1, 2, 3, 4].map((i) => game(i, i % 2 ? 'alive' : 'red', [[1, 1, 7, [7, 8, (i % 3) + 1]]]));
    const whole = arm(games);
    const shards = arm([...games.slice(3), ...games.slice(0, 3)]);
    expect(armDigest(shards)).toBe(armDigest(whole));
    expect(armDigest(arm(games.slice(0, 4)))).not.toBe(armDigest(whole));
    expect(rangeGaps(whole, 5)).toEqual({ missing: 0, outside: 0 });
    expect(rangeGaps(whole, 7)).toEqual({ missing: 2, outside: 0 });
    expect(rangeGaps(whole, 3)).toEqual({ missing: 0, outside: 2 });
  });

  it('同一個局號重複：內容相同略過，內容不同丟錯', () => {
    const m = arm([game(0, 'alive'), game(1, 'red')]);
    expect(() => addGame(m, game(1, 'red', [], { playedAt: 123 }))).not.toThrow();
    expect(m.size).toBe(2);
    expect(() => addGame(m, game(1, 'alive'))).toThrow(/第 1 局出現兩次而且內容不同/);
  });
});

describe('真人重播的成對彙總', () => {
  const row = (gi: number, seat: number, role: string, type: string, idx: number, botAction: string, bot: number, agree: boolean): HumanRow => ({ gi, seat, role, type, idx, botAction, bot, agree });
  const base: HumanRow[] = [
    row(0, 1, 'loyal', 'team', 0, '1,2,3', 0.01, false),
    row(0, 1, 'loyal', 'team', 4, '1,2,5', 0.00, false),
    row(0, 1, 'loyal', 'vote', 0, 'approve', 0, true),
    row(1, 2, 'loyal', 'team', 3, '2,5,6', -0.02, false),
    row(1, 2, 'loyal', 'team', 4, '2,5,7', 0, true),
    row(2, 6, 'merlin', 'team', 1, '6,7,8', 0.02, true),
  ];
  const cand: HumanRow[] = [
    row(0, 1, 'loyal', 'team', 0, '1,2,4', 0.05, true),      // 改到：+0.04
    row(0, 1, 'loyal', 'team', 4, '1,2,6', 0.04, false),     // 改到：+0.04（同一局第二個）
    row(0, 1, 'loyal', 'vote', 0, 'approve', 0, true),
    row(1, 2, 'loyal', 'team', 3, '2,5,9', -0.04, false),    // 改到：−0.02
    row(1, 2, 'loyal', 'team', 4, '2,5,7', 0, true),
    row(2, 6, 'merlin', 'team', 1, '6,7,8', 0.02, true),
    row(3, 6, 'merlin', 'team', 1, '6,7,8', 0.02, true),     // 基準沒有這一個決策：不配
  ];

  it('用（局、座位、種類、索引）配對；改到的決策取「每個決策」的平均差，區間以局為單位重抽', () => {
    const p = pairHuman(base, cand);
    expect(p.rows).toEqual({ base: 6, cand: 7, paired: 6 });
    expect(p.cells.map((c) => `${c.role}:${c.type}`)).toEqual(['loyal:team', 'loyal:vote', 'merlin:team']);
    const team = p.cells[0];
    expect(team).toMatchObject({ n: 4, changed: 3, changedGames: 2, agreeBase: 0.25, agreeCand: 0.5 });
    // (0.04 + 0.04 − 0.02) / 3，不是兩局各自平均再平均（那會是 0.01）
    expect(team.deltaOnChanged).toBeCloseTo(0.02, 12);
    // 兩局重抽只有三種結果：兩次都抽到第 0 局（+0.04）、都抽到第 1 局（−0.02）、各一次（+0.02）
    expect(team.low).toBeCloseTo(-0.02, 12);
    expect(team.high).toBeCloseTo(0.04, 12);
    expect(p.cells[1]).toMatchObject({ n: 1, changed: 0, deltaOnChanged: null, low: null, high: null, agreeBase: 1, agreeCand: 1 });
    expect(p.cells[2]).toMatchObject({ n: 1, changed: 0, deltaOnChanged: null });
  });

  it('決策雜湊只看機器人選了什麼：同一份選擇、順序不同也相同', () => {
    const p = pairHuman(base, [...base].reverse());
    expect(p.digest.base).toBe(p.digest.cand);
    expect(pairHuman(base, cand).digest.cand).not.toBe(p.digest.base);
  });

  it('區間和決策在檔案裡的順序無關；改到的決策只在一局裡時不給區間', () => {
    const deltas = [0.05, -0.03, 0.01, 0.08, -0.02, 0.04, -0.06, 0.02];
    const a = deltas.map((_, gi) => row(gi, 1, 'loyal', 'team', 0, '1,2,3', 0, false));
    const b = deltas.map((d, gi) => row(gi, 1, 'loyal', 'team', 0, '1,2,4', d, false));
    const [cell] = pairHuman(a, b).cells;
    expect(cell.low).toBeLessThan(cell.high!);
    expect(pairHuman(a, [...b].reverse()).cells).toEqual([cell]);
    expect(pairHuman(a.slice(0, 1), b.slice(0, 1)).cells[0]).toMatchObject({ changed: 1, changedGames: 1, deltaOnChanged: 0.05, low: null, high: null });
  });

  it('同一個決策出現兩次（哪一邊都一樣）或沒有機器人的選擇就丟錯，不硬配', () => {
    // 候選少了一個決策、另一個重複：兩邊的決策數相同，光看數量看不出來
    const twice = [...base.slice(0, 5), base[4]];
    expect(() => pairHuman(base, twice)).toThrow(/同一個決策出現兩次/);
    expect(() => pairHuman(twice, base)).toThrow(/同一個決策出現兩次/);
    const old = base.map((x) => ({ ...x, botAction: undefined }) as unknown as HumanRow);
    expect(() => pairHuman(old, base)).toThrow(/沒有 botAction 欄位/);
    // 刺殺沒有索引：一局一個，照樣配得上
    const kill: HumanRow = { gi: 5, seat: 1, role: 'assassin', type: 'assassinate', botAction: '6', bot: 0.1, agree: true };
    expect(pairHuman([kill], [kill]).rows).toEqual({ base: 1, cand: 1, paired: 1 });
  });
});

describe('Markdown 摘要', () => {
  const selfplay = pairSelfPlay(
    arm([game(0, 'red', [[3, 1, 7, [7, 1, 8]]]), game(1, 'alive', [[3, 1, 7, [7, 8, 9]]]), game(2, 'killed'), game(3, 'alive')]),
    arm([game(0, 'alive', [[3, 1, 7, [7, 8, 9]]]), game(1, 'alive', [[3, 1, 7, [7, 8, 9]]]), game(2, 'killed'), game(3, 'red')]),
  );
  const teams = (botAction: string, bots: number[], agree: boolean): HumanRow[] => bots.map((bot, gi) => ({ gi, seat: 1, role: 'loyal', type: 'team', idx: 0, botAction, bot, agree }));
  const human = pairHuman(teams('1,2,3', [0.01, 0.01], false), teams('1,2,4', [0.03, 0.05], true));
  const summary: MeasureSummary = {
    schema: 1,
    meta: { label: 'demo', baseRef: 'main', baseSha: '0123456789abcdef', candRef: 'claude/x', candSha: 'fedcba9876543210', candFlags: 'loyalInterval=0', seed: '20261223', players: 10 },
    runsChecked: null,
    selfplay,
    human: { bot: { ...human, datasetSame: true }, tier: { ...human, datasetSame: false } },
  };

  it('列出兩邊的版本、開關與每個指標的差', () => {
    const md = renderMarkdown(summary);
    expect(md).toContain('## 騎士 AI 量測：demo');
    expect(md).toContain('| 基準 | `main` @ `01234567` | （無） |');
    expect(md).toContain('| 候選 | `claude/x` @ `fedcba98` | `loyalInterval=0` |');
    expect(md).toContain('| 藍方勝（三藍活） | 50.00% | 50.00% | +0.00 [-80.02, +80.02] | 含 0 |');
    expect(md).toContain('| loyal:real | 2 → 2 | 50.0% → 0.0% |');
    expect(md).toContain('| loyal | team | 2 | 2（100.0%） | +3.00 [+2.00, +4.00] | 升 | 0.0% → 100.0% |');
    expect(md).not.toMatch(/undefined|NaN/);
  });

  it('兩邊的真人資料集不同時明講不能用', () => {
    const md = renderMarkdown(summary);
    expect(md.split('#### tier 表')[1]).toContain('兩邊讀到的真人資料集不同');
    expect(md.split('#### tier 表')[0]).not.toContain('兩邊讀到的真人資料集不同');
  });

  it('只量一種時只出那一段', () => {
    const md = renderMarkdown({ ...summary, human: null });
    expect(md).toContain('### 自我對打');
    expect(md).not.toContain('### 真人重播');
  });

  it('對過各片實際跑的版本與開關才寫那一行', () => {
    expect(renderMarkdown(summary)).not.toContain('各片回報');
    expect(renderMarkdown({ ...summary, runsChecked: 20 })).toContain('各片回報實際跑的版本與開關都和上表相同（20 片）。');
  });
});

describe('各片實際跑的版本與開關', () => {
  const meta = { baseSha: 'a'.repeat(40), baseFlags: '', candSha: 'b'.repeat(40), candFlags: 'loyalInterval=0' };
  const run = (kind: RunFact['kind'], arm: RunFact['arm'], sha: string, flags: string): RunFact => ({ kind, arm, sha, flags });
  const good = [
    run('selfplay', 'base', meta.baseSha, ''), run('selfplay', 'base', meta.baseSha, ''), run('selfplay', 'cand', meta.candSha, 'loyalInterval=0'),
    run('human', 'base', meta.baseSha, ''), run('human', 'cand', meta.candSha, 'loyalInterval=0'),
  ];

  it('每一片都和宣告的一樣就沒有問題', () => {
    expect(runProblems(meta, good, 'both')).toEqual([]);
    expect(runProblems(meta, good.filter((r) => r.kind === 'selfplay'), 'selfplay')).toEqual([]);
  });

  it('基準那一邊跑成候選的開關（兩邊其實同一組）會被抓到', () => {
    const bad = good.map((r) => (r.arm === 'base' ? { ...r, flags: 'loyalInterval=0' } : r));
    const problems = runProblems(meta, bad, 'both');
    expect(problems).toHaveLength(2); // 自我對打與真人重播各一條（同一條訊息不重複）
    expect(problems[0]).toContain('selfplay base：實際跑的是 aaaaaaaa [loyalInterval=0]，宣告的是 aaaaaaaa []');
  });

  it('版本不對、或要量的那一種有一邊沒有回報，都算問題', () => {
    expect(runProblems(meta, good.map((r) => (r.kind === 'human' && r.arm === 'cand' ? { ...r, sha: meta.baseSha } : r)), 'both')).toEqual([
      'human cand：實際跑的是 aaaaaaaa [loyalInterval=0]，宣告的是 bbbbbbbb [loyalInterval=0]',
    ]);
    expect(runProblems(meta, good.filter((r) => r.kind === 'selfplay'), 'both')).toEqual([
      'human base：沒有任何一片回報實際跑的版本與開關', 'human cand：沒有任何一片回報實際跑的版本與開關',
    ]);
    expect(runProblems(meta, [], 'human')).toHaveLength(2);
  });
});

/** 測試用：成對差 → PairedRate 的 delta／low／high。 */
function meanCiOf(d: number[]): { delta: number; low: number; high: number } {
  const c = meanCi(d);
  return { delta: c.mean, low: c.low, high: c.high };
}
