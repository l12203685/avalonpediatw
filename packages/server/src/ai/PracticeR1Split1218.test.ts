/**
 * 百科回報 #RNJ9B5DRC（2026-12-18，練習局）：「第一車藍車，所有AI依然不會根據場上狀況選擇合理拆車，導致第一車壞人只要選擇藏就能永生，
 * 0家即使為好人也會繼續被鐵咬，以及可以直接推測拆車者必為能力者」——11/26 同一則回報（第 85 回合，#209）的 `r1Split85` 只做了開關、沒進練習房。
 * 2026-12-18 起練習房開 `r1Split85=0.5`、`r1Split85Scope=2`（12-23 起 10；`humanProfile.ts` `PRACTICE_ROOM_READING`）：第 1 局的隊只要在之後任何一局整隊出任務又開紅，
 * 忠臣／派西當隊長就不再整隊照派，除非數學說它還是乾淨很多。梅林不在範圍內（位元 1 關）：梅林本來就會拆，開了反而讓「會拆的」和「不拆的」差更大。
 * 局面用情境題庫的寫法（`scenarioSuite.ts`）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from './AgentTuning';
import { overridesForTable, PROFILE_OVERRIDES } from './humanProfile';
import { answerScenario, buildScenario, observationOf, type ScenarioFixture } from './scenarios/scenarioSuite';
import { HeuristicAgent } from './HeuristicAgent';
import { ForwardAgent } from './forward/ForwardAgent';
import { ownVoteRejects } from './GoodLeadConsistent';
import { buildReplayObservation } from './benchmark/replayObservation';

// 紅：5 刺客、7 莫甘娜、8 莫德雷德、0 奧伯倫；9 派西、6 梅林；1–4 忠臣。
const fx = (roles: string, record: string[]): ScenarioFixture => ({ id: 'rnj9', cls: 'rnj9', title: '', source: '', roles, record, ask: { kind: 'team' }, expect: [] });
const practice = (): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) });
const plainTable = (): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...PROFILE_OVERRIDES.avgHuman });
const hasAll = (team: readonly number[] | undefined, core: readonly number[]): boolean => !!team && core.every((s) => team.includes(s));
const SEEDS = ['', 'a', 'b', 'c', 'd'];

describe('practice room: R1 team that rode along on a failed mission gets split (#RNJ9B5DRC)', () => {
  it('practice rooms carry r1Split85=0.5 with scope 10 (any earlier failed mission; no split passes the cutoff → measured against the whole R1 team; Merlin left out); plain human tables and the baseline stay 0', () => {
    for (const type of ['weakHuman', 'avgHuman', 'strongHuman'] as const) {
      const p = overridesForTable(type, { practice: true });
      expect(p.r1Split85).toBe(0.5);
      expect(p.r1Split85Scope).toBe(10);
      expect(overridesForTable(type).r1Split85 ?? 0).toBe(0);
    }
    expect(DEFAULT_AGENT_TUNING.r1Split85).toBe(0);
    expect(overridesForTable('ai', { practice: true })).toEqual({});
  });

  // 第 1 局、第 2 局都是前 4 次被否決、第 5 次強制出隊。第 1 局 x 隊成功；第 2 局 x 隊＋0 家一張失敗；第 3 局 1 家（忠臣）當隊長。
  const R1 = (t: string) => ['128', '234', '345', '456', t, 'ooo'];
  const R2 = (t: string) => [`${t}6`, `${t}7`, `${t}8`, `${t}9`, `${t}0`, 'ooox'];
  const record = (t: string) => [...R1(t), ...R2(t)];
  const core = (t: string) => [...t].map(Number);

  it('loyal leader after the R1 team + 1 failed: the plain table still sends the whole R1 team, the practice room splits it', () => {
    const built = buildScenario(fx('578096', record('345')));
    for (const s of SEEDS) {
      // 回報的現象：一般真人桌讀法照派整個第 1 局的隊（3、4、5 家）
      expect(hasAll(answerScenario(built, plainTable(), s).team, core('345'))).toBe(true);
      // 練習房：不再整隊照派
      expect(hasAll(answerScenario(built, practice(), s).team, core('345'))).toBe(false);
    }
  });

  it('a red who hid on R1 (5 家刺客 on 235) no longer rides along forever: the practice-room loyal leader does not keep the whole R1 team', () => {
    const built = buildScenario(fx('578096', record('235')));
    for (const s of SEEDS) {
      expect(hasAll(answerScenario(built, plainTable(), s).team, core('235'))).toBe(true);
      expect(hasAll(answerScenario(built, practice(), s).team, core('235'))).toBe(false);
    }
  });

  // 2026-12-19（#621 第三次審查）：每個動作只算一次（`loyalFlowView` 位元 32，預設 51）讓同一隊乾淨的機率整體低一點，拆開的隊剛好掉到隊長自己乾淨票的門檻
  // （`goodCleanVote` 0.3）下面，235、245 之後都照派整個第 1 局的隊。練習房改用在只算一次的尺度上校準過的門檻（`goodCleanVoteOnce` 0.29，
  // 真人 10 人局 11604 個忠臣票對齊投黑的票數），派隊的閘門和實際投票用同一個門檻。第 1 局的隊和第 2 局開紅那一隊多帶的人都換過，不是只有這一題。
  // [第 1 局的隊, 第 2 局強制出任務多帶的人, 練習房派的隊]（main 在 235／245＋0 派 1345；只算一次之下 1234 比 1345 乾淨一點，也拆掉了 5 家）
  const SPLITS: readonly [string, string, string][] = [
    ['235', '0', '1234'], ['245', '0', '1234'], ['345', '0', '1456'],
    ['235', '6', '1345'], ['235', '7', '1345'], ['235', '8', '1345'], ['235', '9', '1345'],
    ['245', '6', '1345'], ['245', '7', '1345'], ['245', '8', '1345'], ['245', '9', '1345'],
    ['345', '7', '1456'], ['345', '8', '1456'], ['345', '9', '1456'],
  ];
  // #623：只算一次之下，每一個拆開的隊都在 0.29 下面一點點（0.282–0.289），照絕對門檻會整隊照派；拿原本那一隊當尺（`r1Split85Scope` 位元 8）就拆開，
  // 派的隊和 #621 之前一樣。
  const RELATIVE: readonly [string, string, string][] = [['234', '7', '1345'], ['234', '8', '1345'], ['345', '6', '1234']];
  const R2x = (t: string, x: string): string[] => [...['6', '7', '8', '9', '0'].filter((y) => y !== x).map((y) => `${t}${y}`), `${t}${x}`, 'ooox'];
  const teamText = (team: readonly number[] | undefined): string => (team ?? []).map((n) => String(n % 10)).join('');
  /** 隊長（1 家）對自己派的隊投的票（同一個代理人、同一份局面，只換成投票階段）。 */
  const ownVote = (built: ReturnType<typeof buildScenario>, tuning: AgentTuning, team: string): boolean | undefined => {
    const obs = observationOf(built);
    const agent = new ForwardAgent(obs.myPlayerId, new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning));
    agent.onGameStart(buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 }));
    const a = agent.act({ ...obs, gamePhase: 'team_vote', proposedTeam: [...team].map((c) => obs.allPlayerIds[(Number(c) || 10) - 1]) });
    return a.type === 'team_vote' ? a.vote : undefined;
  };
  it('the split holds at the practice-room defaults (read once) across first-round teams and failed second-round teams; the leader votes for the team it sends; r1Split85 off keeps the whole R1 team', () => {
    for (const [t, x, want] of [...SPLITS, ...RELATIVE]) {
      const built = buildScenario(fx('578096', [...R1(t), ...R2x(t, x)]));
      expect({ t, x, team: teamText(answerScenario(built, practice(), '').team) }).toEqual({ t, x, team: want });
      // 隊長一定投自己派的隊：實際的票贊成，自己的投票規則也過（不是只靠「隊長照樣贊成」那條）
      const obs = observationOf(built);
      const rejects = ownVoteRejects(practice(), obs, [...want].map((c) => obs.allPlayerIds[(Number(c) || 10) - 1]));
      expect({ t, x, vote: ownVote(built, practice(), want), rejects }).toEqual({ t, x, vote: true, rejects: false });
      expect({ t, x, keeps: hasAll(answerScenario(built, { ...practice(), r1Split85: 0 }, '').team, core(t)) }).toEqual({ t, x, keeps: true });
    }
    for (const [t, x] of RELATIVE) {
      const built = buildScenario(fx('578096', [...R1(t), ...R2x(t, x)]));
      expect({ t, x, keeps: hasAll(answerScenario(built, { ...practice(), r1Split85Scope: 2 }, '').team, core(t)) }).toEqual({ t, x, keeps: true });
    }
  }, 180_000);

  // 練習房自我對打真的出現過的局面：0 家第 2 局後湖 1 家，說他是壞人。拆開的隊挑完就送出，沒照共識層的五格規則（偏紅不派）看過，隊長拆隊時會把 1 家帶上，
  // 輪到投票又反對自己的隊（第一局在這次之前就會這樣，後面三局是只有 `r1SplitBar85`、沒有五格規則時）。
  it('a split follows the five-bin rule: the seat the lake just called evil is not brought in, and the leader votes for his own team', () => {
    const SPOTS: readonly [string, string[]][] = [
      ['918657', ['128', '248', '312', '457', '582', 'ooo', '6258', '7258', '8251', '9258', '0258', 'ooox', '0>1 x', '1825', '2567 5-', '3578 5-']],
      ['861754', ['139', '257', '316', '459', '597', 'ooo', '6579', '7259', '8971', '9257', '0579', 'ooox', '0>1 x', '1579']],
      ['214856', ['159', '240', '349', '491', '549', 'ooo', '6459', '7459', '8459', '9145', '0459', 'ooox', '0>1 x', '1459', '2459']],
      ['216758', ['142', '260', '327', '423', '542', 'ooo', '6452', '7245', '8456', '9245', '0245', 'ooox', '0>1 x', '1245', '2145']],
    ];
    for (const [roles, rec] of SPOTS) {
      const built = buildScenario(fx(roles, rec));
      const team = teamText(answerScenario(built, practice(), '').team);
      expect({ roles, keeps: [...rec[4]].every((c) => team.includes(c)), laked: team.includes('1'), vote: ownVote(built, practice(), team) })
        .toEqual({ roles, keeps: false, laked: false, vote: true });
    }
  }, 60_000);

  // 固定題以外（規則要通用）：第 1 局的隊換成任何三個人（1 家在不在隊上都有）、第 2 局多帶任何一個人，共 756 種，每 47 種取一種。
  // 每一種都換兩組角色：紅是多帶的人、紅藏在第 1 局的隊上——隊長看不到，派的隊要一樣。完整的表：`scripts/r1SplitTable1223.ts --wide`。
  // 1 家沒坐過第 1 局那一隊 → 拆開；坐過 → 和只看絕對門檻時一樣。
  it('outside the fixture too: any R1 team, any added seat, a red hidden anywhere — a leader who did not sit on the R1 team splits it, one who did plays as before; same team whoever is red, accepted by the leader\'s own vote rule; spots the absolute cutoff already split keep their team', () => {
    const S = [...'1234567890'];
    const all = S.flatMap((a, i) => S.slice(i + 1).flatMap((b, j) => S.slice(i + j + 2).flatMap((c) => S.filter((x) => x !== '1' && ![a, b, c].includes(x)).map((x) => [`${a}${b}${c}`, x]))));
    expect(all).toHaveLength(756);
    const n = { sat: 0, fixed: 0 };
    for (const [t, x] of all.filter((_, i) => i % 47 === 0)) {
      const out = S.filter((s) => s !== '1' && s !== x && !t.includes(s));
      const r2 = [...'678902345'].filter((y) => !t.includes(y) && y !== x).slice(0, 4).map((y) => `${t}${y}`);
      const [built, hidden] = [x, [...t].find((s) => s !== '1')].map((red) => buildScenario(fx([red, ...out.slice(0, 5)].join(''), [...R1(t), ...r2, `${t}${x}`, 'ooox'])));
      const team = teamText(answerScenario(built, practice(), '').team);
      const absolute = teamText(answerScenario(built, { ...practice(), r1Split85Scope: 2 }, '').team);
      const sameWhoeverIsRed = teamText(answerScenario(hidden, practice(), '').team) === team;
      const vote = ownVote(built, practice(), team);
      if (t.includes('1')) {
        n.sat++;
        expect({ t, x, team, sameWhoeverIsRed, vote }).toEqual({ t, x, team: absolute, sameWhoeverIsRed: true, vote: true });
        continue;
      }
      const whole = (s: string): boolean => [...t].every((c) => s.includes(c));
      if (whole(absolute)) n.fixed++;
      const obs = observationOf(built);
      expect({
        t, x, size: team.length, keeps: whole(team), sameWhoeverIsRed, vote,
        rejects: ownVoteRejects(practice(), obs, [...team].map((c) => obs.allPlayerIds[(Number(c) || 10) - 1])),
        unchanged: whole(absolute) || absolute === team,
      }).toEqual({ t, x, size: 4, keeps: false, sameWhoeverIsRed: true, vote: true, rejects: false, unchanged: true });
    }
    // 不是空的檢查：兩種隊長都抽到；沒坐過的隊長，絕對門檻在這些局面大多整隊照派。
    expect(n.sat).toBeGreaterThan(3);
    expect(n.fixed).toBeGreaterThan(6);
  }, 180_000);
});
