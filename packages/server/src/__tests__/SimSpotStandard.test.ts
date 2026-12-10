/**
 * 出題標準（站長 2026-12-10，原意轉述）：模擬瓦每次出「n-x 派票」題（第 n 局第 x 次派隊），只出紅方已經拿下的任務局數
 * 至少 (n-1)/2 的局面；第 3 局只出藍紅／紅紅，隨機抽題只出 3-5（scenario.spotStandard）。
 *
 * 前半是編的局（配置 753921：刺7 娜5 德3 奧9 派2 梅1；隊伍都含紅 3、5 家，任務結果照每局指定的 o／x）；
 * 後半讀 commit 進 repo 的 sim_bank.json，統計每種指令在標準前後各有幾題可出（設 SIM_STANDARD_TABLE 寫出題數表）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import type { Role } from '@avalon/shared';
import { buildSimBank, type SimBank } from '../bots/simulation/bank';
import { bankEntryFor, type SimBankFile } from '../bots/simulation/bankCodec';
import { parseSimCommand } from '../bots/simulation/commands';
import { noMidText, SIM_HELP_TEXT, SIM_HELP_TEXT_DISCORD } from '../bots/simulation/replies';
import {
  DEFAULT_SEATS,
  PERCIVAL_LATE_KEY,
  SIM_ROLES,
  TODAY_THEMES,
  assassinSeat,
  midPoolKey,
  playerSpotCondition,
  poolKey,
  questHistoryBefore,
  selectExercise,
  spotAllowed,
  spotStandard,
  type DecisionRef,
  type SelectResult,
  type SimGame,
} from '../bots/simulation/scenario';
import { enumerateSpots, selectStart } from '../bots/simulation/spotValue';
import { selectLake } from '../bots/simulation/lakeQuiz';
import { parsedGame, simRow } from './fixtures/simGames';

// ─── 編的局 ───────────────────────────────────────────────────────────────

const TEAMS = ['135', '1357', '1357', '13579', '13579'];
const SIZES = [3, 4, 4, 5, 5];

/** 每一局 [派幾次才出發, 'o' 成功 | 'x' 失敗]；打到三藍或三紅為止。 */
function gameText(rounds: ReadonlyArray<readonly [number, 'o' | 'x']>): { text: string; reds: number } {
  const lines: string[] = [];
  const lakes = ['0>4 o', '4>6 o', '6>8 o'];
  let reds = 0;
  rounds.forEach(([tries, res], i) => {
    for (let k = 0; k < tries; k++) lines.push(TEAMS[i]);
    const fails = res === 'x' ? (i === 3 ? 2 : 1) : 0;
    lines.push('o'.repeat(SIZES[i] - fails) + 'x'.repeat(fails));
    if (res === 'x') reds++;
    if (i >= 1 && i <= 3 && i < rounds.length - 1) lines.push(lakes[i - 1]);
  });
  return { text: lines.join('\n'), reds };
}

function makeGame(id: string, rounds: ReadonlyArray<readonly [number, 'o' | 'x']>): ReturnType<typeof bankEntryFor> {
  const { text, reds } = gameText(rounds);
  const row = reds >= 3 ? simRow(id, text, '753921', '', '三紅') : simRow(id, text, '753921', '1', '三藍死');
  return { ...bankEntryFor(parsedGame(row), 'X'), id };
}

/** 一種局 `n` 份（代號 前綴＋流水號）。 */
function copies(prefix: string, n: number, rounds: ReadonlyArray<readonly [number, 'o' | 'x']>): ReturnType<typeof bankEntryFor>[] {
  return Array.from({ length: n }, (_, i) => makeGame(`${prefix}${String(i).padStart(4, '0')}`, rounds));
}

const bankOf = (games: ReturnType<typeof bankEntryFor>[]): SimBank => buildSimBank({ version: 1, builtFrom: 'test', games });

const stageOf = (r: SelectResult): string => {
  if (!r.ok || !r.stage) throw new Error(`expected a staged spot, got ${JSON.stringify(r)}`);
  return `${r.stage.round}-${r.stage.attempt}`;
};
const gameIdOf = (bank: SimBank, r: SelectResult): string => {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return bank.games[r.game].id;
};
const RNGS = [0, 0.13, 0.37, 0.5, 0.71, 0.86, 0.99];

// ─── 純函式 ───────────────────────────────────────────────────────────────

describe('spotStandard: 紅方進度（第 n 局前至少 (n-1)/2 局任務失敗）', () => {
  const R = true;
  const B = false;
  it.each([
    // 第 1 局：前面沒有任務，都出
    [1, 1, [], {}, true], [1, 5, [], {}, true],
    // 第 2 局：第 1 局要紅
    [2, 1, [B], {}, false], [2, 5, [B], {}, false], [2, 1, [R], {}, true], [2, 5, [R], {}, true],
    // 第 3 局：藍紅／紅紅的 3-5；紅藍、藍藍不出；隨機只出 3-5
    [3, 5, [B, R], {}, true], [3, 5, [R, R], {}, true], [3, 5, [R, B], {}, false], [3, 5, [B, B], {}, false],
    [3, 2, [B, R], {}, false], [3, 2, [R, R], {}, false],
    // 明確指定（/模擬 3-2）：只要藍紅／紅紅就出
    [3, 2, [B, R], { explicit: true }, true], [3, 2, [R, R], { explicit: true }, true],
    [3, 2, [R, B], { explicit: true }, false], [3, 5, [R, B], { explicit: true }, false],
    // 第 4 局：前三局至少兩紅
    [4, 1, [R, R, B], {}, true], [4, 3, [R, B, R], {}, true], [4, 5, [B, R, R], {}, true],
    [4, 1, [R, B, B], {}, false], [4, 2, [B, R, B], {}, false], [4, 5, [B, B, R], {}, false],
    // 第 5 局：一定兩藍兩紅，都出
    [5, 1, [R, R, B, B], {}, true], [5, 3, [B, B, R, R], {}, true], [5, 5, [R, B, R, B], {}, true],
  ] as const)('%i-%i after %j %j → %s', (round, attempt, history, opts, ok) => {
    expect(spotStandard(round, attempt, history, opts)).toBe(ok);
  });
});

// ─── 選題路徑 ─────────────────────────────────────────────────────────────

// 每一種 25 份（角色＋座位的題目要有 20 題以上才出）。
const BLUE1 = copies('B', 25, [[5, 'o'], [5, 'x'], [5, 'x'], [5, 'o'], [5, 'x']]); // 藍紅紅藍紅（三紅）
const RED1 = copies('R', 25, [[5, 'x'], [5, 'o'], [5, 'x'], [5, 'o'], [5, 'x']]); //  紅藍紅藍紅（三紅）
const BRB = copies('C', 25, [[5, 'o'], [5, 'x'], [5, 'o'], [5, 'x'], [5, 'o']]); //   藍紅藍紅藍（三藍）

describe('spotAllowed on made-up games', () => {
  const bank = bankOf([BLUE1[0], RED1[0], BRB[0]]);
  const [b, r, c] = bank.games;
  const at = (g: SimGame, round: number, attempt: number): number => g.proposals.find((p) => p.round === round && p.attempt === attempt)!.globalIndex;

  it('reads ReplayQuest.failed per round', () => {
    expect(questHistoryBefore(b, 5)).toEqual([false, true, true, false]);
    expect(questHistoryBefore(r, 4)).toEqual([true, false, true]);
  });

  it('1-1 always; 2-x only after a red first round', () => {
    for (const g of [b, r, c]) expect(spotAllowed(g, at(g, 1, 1))).toBe(true);
    for (let x = 1; x <= 5; x++) {
      expect(spotAllowed(b, at(b, 2, x))).toBe(false);
      expect(spotAllowed(r, at(r, 2, x))).toBe(true);
    }
  });

  it('3-5 藍紅 yes, 紅藍 no; 3-2 only when explicit', () => {
    expect(spotAllowed(b, at(b, 3, 5))).toBe(true); // 藍紅
    expect(spotAllowed(r, at(r, 3, 5))).toBe(false); // 紅藍
    expect(spotAllowed(b, at(b, 3, 2))).toBe(false);
    expect(spotAllowed(b, at(b, 3, 2), { explicit: true })).toBe(true);
    expect(spotAllowed(r, at(r, 3, 2), { explicit: true })).toBe(false);
  });

  it('4-x needs two reds (藍紅紅、紅藍紅 yes; 藍紅藍 no); 5-x always', () => {
    for (let x = 1; x <= 5; x++) {
      expect(spotAllowed(b, at(b, 4, x))).toBe(true);
      expect(spotAllowed(r, at(r, 4, x))).toBe(true);
      expect(spotAllowed(c, at(c, 4, x))).toBe(false);
      for (const g of [b, r, c]) expect(spotAllowed(g, at(g, 5, x))).toBe(true);
    }
  });

  it('playerSpotCondition is the same rule (random-draw flavour)', () => {
    expect(playerSpotCondition(b, at(b, 3, 5))).toBe(true);
    expect(playerSpotCondition(b, at(b, 3, 2))).toBe(false);
    expect(playerSpotCondition(c, at(c, 4, 1))).toBe(false);
  });
});

describe('selectExercise / selectStart apply the standard', () => {
  const bank = bankOf([...BLUE1, ...RED1, ...BRB]);
  const id = (r: SelectResult): string => gameIdOf(bank, r);

  it('/模擬 2-5 only from games whose first mission failed', () => {
    for (const rng of RNGS) expect(id(selectExercise(bank, { midRound: 2 }, () => rng))[0]).toBe('R');
  });

  it('/模擬 3-5 only 藍紅 (B 藍紅紅、C 藍紅藍) and never 紅藍 (R)', () => {
    for (const rng of RNGS) {
      const r = selectExercise(bank, { midRound: 3 }, () => rng);
      expect(stageOf(r)).toBe('3-5');
      expect(['B', 'C']).toContain(id(r)[0]);
    }
  });

  it('/模擬 3-2 explicit is allowed after 藍紅, never after 紅藍', () => {
    for (const rng of RNGS) {
      const r = selectExercise(bank, { midRound: 3, midAttempt: 2 }, () => rng);
      expect(stageOf(r)).toBe('3-2');
      expect(['B', 'C']).toContain(id(r)[0]);
    }
  });

  it('/模擬 4局 and 4-5 only with two reds before (B 藍紅紅, R 紅藍紅; not C 藍紅藍)', () => {
    for (const rng of RNGS) {
      expect(['B', 'R']).toContain(id(selectExercise(bank, { midRound: 4, anyAttempt: true, role: 'loyal' }, () => rng))[0]);
      expect(['B', 'R']).toContain(id(selectExercise(bank, { midRound: 4 }, () => rng))[0]);
      expect(['B', 'R']).toContain(id(selectExercise(bank, { midRound: 4, midAttempt: 2 }, () => rng))[0]);
    }
  });

  it('/模擬 5局 and 5-x: every game can serve', () => {
    const seen = new Set<string>();
    for (let k = 0; k < 60; k++) seen.add(id(selectExercise(bank, { midRound: 5 }, () => k / 60))[0]);
    expect([...seen].sort()).toEqual(['B', 'C', 'R']);
    expect(stageOf(selectExercise(bank, { midRound: 5, midAttempt: 3 }, () => 0))).toBe('5-3');
  });

  it('/模擬 座位: 1～5 家 (第 1 局) from every game, 6～0 家 (第 2 局) only after a red first round', () => {
    const seen = new Set<string>();
    for (let k = 0; k < 60; k++) seen.add(id(selectExercise(bank, { seat: 3 }, () => k / 60))[0]);
    expect([...seen].sort()).toEqual(['B', 'C', 'R']);
    for (const rng of RNGS) {
      const r = selectExercise(bank, { seat: 7 }, () => rng);
      expect(r).toMatchObject({ ok: true, seat: 7 });
      expect(id(r)[0]).toBe('R');
    }
  });

  it('a random draw never lands on 3-x other than 3-5, nor on 紅藍 第 3 局', () => {
    for (let k = 0; k < 60; k++) {
      for (const req of [{}, { role: 'loyal' as const }, { role: 'red' as const }, { special: 'today' as const, weekday: k % 7 }]) {
        const r = selectStart(bank, req, () => (k * 0.618) % 1);
        if (!r.ok || r.assassin || r.lake !== undefined) continue;
        const p = bank.games[r.game].proposals[r.decision];
        expect(spotAllowed(bank.games[r.game], r.decision), `${bank.games[r.game].id} ${p.round}-${p.attempt}`).toBe(true);
      }
    }
  });

  it('no qualifying spot → no-mid with the stage, and the reply text never echoes input', () => {
    const redBlue = bankOf(copies('R', 3, [[5, 'x'], [5, 'o'], [5, 'x'], [5, 'o'], [5, 'x']]));
    expect(selectExercise(redBlue, { midRound: 3, midAttempt: 2 }, () => 0)).toEqual({ ok: false, reason: 'no-mid', round: 3, attempt: 2 });
    expect(selectExercise(redBlue, { midRound: 3 }, () => 0)).toMatchObject({ ok: false, reason: 'no-mid', round: 3 });
    const blueFirst = bankOf(copies('C', 3, [[5, 'o'], [5, 'x'], [5, 'o'], [5, 'x'], [5, 'o']]));
    expect(selectExercise(blueFirst, { midRound: 2 }, () => 0)).toMatchObject({ ok: false, reason: 'no-mid', round: 2 });
    expect(selectExercise(blueFirst, { midRound: 4, anyAttempt: true }, () => 0)).toMatchObject({ ok: false, reason: 'no-mid', round: 4 });
    expect(noMidText(3, undefined, 2)).toBe('題庫裡沒有符合的3-2題目（第 3 局只出第 2 局任務失敗的局（藍紅或紅紅）），換個角色或座位試試。');
    expect(noMidText(4, true)).toContain('前三局至少兩局任務失敗');
    expect(noMidText(5)).toBe('題庫裡沒有符合的第 5 局題目，換個角色或座位試試。');
  });

  it('exercise ids, 刺殺 and 湖 are not filtered', () => {
    const c = bank.games.findIndex((g) => g.id.startsWith('C'));
    const r = bank.games.findIndex((g) => g.id.startsWith('R'));
    const cid = bank.games[c].id;
    // 題號照出：藍紅藍 的 4-1、紅藍 的 3-2
    expect(stageOf(selectStart(bank, { exerciseId: `${cid}-4-1` }, () => 0))).toBe('4-1');
    expect(stageOf(selectStart(bank, { exerciseId: `${bank.games[r].id}-3-2` }, () => 0))).toBe('3-2');
    // 6家的第一個決定在第 2 局；第 1 局藍也照出
    expect(selectStart(bank, { exerciseId: `${cid}-6` }, () => 0)).toMatchObject({ ok: true, seat: 6 });
    // 刺殺：三藍那幾局
    expect(assassinSeat(bank.games[c])).not.toBeNull();
    expect(selectStart(bank, { special: 'assassin' }, () => 0)).toMatchObject({ ok: true, assassin: true });
    // 湖中題：不經過出題標準（湖 0 張失敗 = 前一局全藍，含第 1 局藍的局）
    const lake = selectLake(bank, null, () => 0);
    expect(lake.ok).toBe(true);
  });
});

describe('/模擬 n-x parsing (2026-12-10)', () => {
  it('3-2 and 5-1 are explicit stages; 1-5～4-5 stay tail stages', () => {
    expect(parseSimCommand('/模擬 3-2')).toEqual({ kind: 'start', midRound: 3, midAttempt: 2 });
    expect(parseSimCommand('/模擬 3-2 梅林')).toEqual({ kind: 'start', role: 'merlin', midRound: 3, midAttempt: 2 });
    expect(parseSimCommand('/模擬 5-1')).toEqual({ kind: 'start', midRound: 5, midAttempt: 1 });
    expect(parseSimCommand('/模擬 1-1')).toEqual({ kind: 'start', midRound: 1, midAttempt: 1 });
    expect(parseSimCommand('/模擬 3-5')).toEqual({ kind: 'start', midRound: 3 });
    expect(parseSimCommand('/模擬 4-5')).toEqual({ kind: 'start', midRound: 4 });
    expect(parseSimCommand('/模擬 5局')).toEqual({ kind: 'start', midRound: 5 });
    expect(parseSimCommand('/模擬 6-1')).toMatchObject({ kind: 'usage', command: 'start' });
    expect(parseSimCommand('/模擬 派西 3-2')).toEqual({ kind: 'start', role: 'percival', midRound: 3, midAttempt: 2 });
  });

  it('help text states the standard on both platforms', () => {
    for (const t of [SIM_HELP_TEXT, SIM_HELP_TEXT_DISCORD]) expect(t).toContain('派隊題只出紅方沒落後的局面');
    expect(SIM_HELP_TEXT).toContain('/模擬 3-2');
  });
});

// ─── 真實題庫：每種指令可出的題數 ─────────────────────────────────────────

const BANK_PATH = path.resolve(__dirname, '..', '..', 'sim_bank.json');

describe('committed sim_bank.json: how many spots each command can serve (before → after)', () => {
  const file = JSON.parse(fs.readFileSync(BANK_PATH, 'utf8')) as SimBankFile;
  const bank = buildSimBank(file);
  const keep = (list: readonly DecisionRef[], explicit = false): DecisionRef[] =>
    list.filter((r) => spotAllowed(bank.games[r.game], r.proposal, { explicit }));
  const mid = (key: string): readonly DecisionRef[] => bank.midPool.get(key) ?? [];
  const midOf = (round: number, roles: readonly Role[], anyAttempt = false): DecisionRef[] =>
    roles.flatMap((role) => [...mid(midPoolKey(round, role, anyAttempt))]);
  const firstOf = (roles: readonly Role[], seats: readonly number[]): DecisionRef[] =>
    roles.flatMap((role) => seats.flatMap((s) => [...(bank.pool.get(poolKey(role, s)) ?? [])]));
  const rows: Array<{ command: string; before: number; after: number }> = [];
  const row = (command: string, before: readonly DecisionRef[], after: readonly DecisionRef[]): void => {
    rows.push({ command, before: before.length, after: after.length });
  };

  it('counts every 派隊 command and none of the standard-applied ones drops to 0', () => {
    // /模擬（什麼都沒指定）：有 spot 的局數
    let bareBefore = 0;
    let bareAfter = 0;
    let spotsBefore = 0;
    let spotsAfter = 0;
    bank.games.forEach((g) => {
      const spots = enumerateSpots(g);
      const kept = spots.filter((s) => s.proposal === null || spotAllowed(g, s.proposal));
      spotsBefore += spots.length;
      spotsAfter += kept.length;
      if (spots.length > 0) bareBefore++;
      if (kept.length > 0) bareAfter++;
    });
    rows.push({ command: '/模擬（隨機，能抽的局數）', before: bareBefore, after: bareAfter });
    rows.push({ command: '/模擬（隨機，全部 spot 數）', before: spotsBefore, after: spotsAfter });
    // /模擬 角色（沒有座位）：2～5 家第一個決定＋偶爾的 2-5、3-5
    for (const role of SIM_ROLES) {
      row(`/模擬 ${role}（2～5 家第一個決定）`, firstOf([role], DEFAULT_SEATS), keep(firstOf([role], DEFAULT_SEATS)));
      row(`/模擬 ${role}（偶爾的 2-5）`, midOf(2, [role]), keep(midOf(2, [role])));
    }
    // /模擬 座位
    for (let s = 1; s <= 10; s++) row(`/模擬 ${s === 10 ? 0 : s}（座位）`, firstOf(SIM_ROLES, [s]), keep(firstOf(SIM_ROLES, [s])));
    // /模擬 角色 座位：少於 20 題（thin）的組合數
    let thinBefore = 0;
    let thinAfter = 0;
    for (const role of SIM_ROLES) {
      for (let s = 1; s <= 10; s++) {
        const list = firstOf([role], [s]);
        if (list.length < 20) thinBefore++;
        if (keep(list).length < 20) thinAfter++;
      }
    }
    rows.push({ command: '/模擬 角色 座位（少於 20 題、回「題目少」的組合數／70）', before: thinBefore, after: thinAfter });
    // 局面
    for (const round of [1, 2, 3, 4]) row(`/模擬 ${round}-5`, midOf(round, SIM_ROLES), keep(midOf(round, SIM_ROLES)));
    row('/模擬 4局（忠臣）', midOf(4, ['loyal'], true), keep(midOf(4, ['loyal'], true)));
    row('/模擬 5局', midOf(5, SIM_ROLES), keep(midOf(5, SIM_ROLES)));
    // 明確指定的 n-x（新指令，「前」= 題庫裡那一次派票的總數）
    for (let round = 1; round <= 5; round++) {
      for (let attempt = 1; attempt <= 5; attempt++) {
        if (attempt === 5 && round <= 4) continue;
        const all: DecisionRef[] = [];
        bank.games.forEach((g, gi) => g.proposals.forEach((p) => {
          if (p.round === round && p.attempt === attempt) all.push({ game: gi, proposal: p.globalIndex });
        }));
        row(`/模擬 ${round}-${attempt}（新；前 = 題庫總數）`, all, keep(all, true));
      }
    }
    // 今天
    for (const t of TODAY_THEMES) {
      if (t.kind === 'assassin') continue;
      if (t.kind === 'percival') {
        const late = mid(PERCIVAL_LATE_KEY);
        row(`/模擬 今天 ${t.label}`, late, keep(late));
        continue;
      }
      const list = t.anyAttempt ? midOf(t.round, ['loyal'], true) : midOf(t.round, SIM_ROLES);
      row(`/模擬 今天 ${t.label}`, list, keep(list));
    }
    row('每日一題 2-5', midOf(2, SIM_ROLES), keep(midOf(2, SIM_ROLES)));
    // 玩家題：所有隊長的派隊（每位玩家各自篩，這裡看總數）
    const allProposals: DecisionRef[] = [];
    const oldPlayer: DecisionRef[] = [];
    bank.games.forEach((g, gi) => g.proposals.forEach((p) => {
      const ref = { game: gi, proposal: p.globalIndex };
      allProposals.push(ref);
      const fails = g.quests.filter((q) => q.round < p.round && q.failed).length;
      if (fails * 2 >= p.round - 1) oldPlayer.push(ref);
    }));
    row('/模擬 角色 玩家（全部玩家合計的局面）', oldPlayer, keep(allProposals));

    // 題數表：設 SIM_STANDARD_TABLE=檔案路徑 就寫出 markdown 表（PR 說明用；測試環境的 console 是靜音的）。
    const table = ['| 指令 | 前 | 後 |', '|---|---:|---:|', ...rows.map((r) => `| ${r.command} | ${r.before} | ${r.after} |`)].join('\n');
    if (process.env.SIM_STANDARD_TABLE) fs.writeFileSync(process.env.SIM_STANDARD_TABLE, `${table}\n`);

    // 套用標準之後每種派隊指令都還出得了題（角色座位的 thin 組合另外看）。
    for (const r of rows) {
      if (r.command.includes('少於 20 題')) continue;
      expect(r.after, r.command).toBeGreaterThan(0);
    }
  });
});
