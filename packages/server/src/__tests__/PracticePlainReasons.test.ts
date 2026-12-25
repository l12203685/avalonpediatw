/**
 * 練習局局後回顧的白話理由（`explainPlain`，站長 2026-12-09：玩家說 AI 的選擇理由看不太懂）。
 *
 * - 每種決策（派隊、投票、任務牌、湖人、宣告、刺殺）都有三段白話：它知道什麼／它怎麼看各家／所以它選什麼；
 * - 白話裡沒有內部代號、英文規則名、小數分數（那些留在原本的 reason／rule，網站收在「細節」）；
 * - 不洩漏：只用那個座位當下看得到的；好人的白話跟有沒有 `allEvilIds` 無關，刺客不把奧伯倫當成它認得的隊友。
 * 觀察都是編的（s1…s10）。
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  consensusRedWhy,
  seatWhyOf,
  explainAssassination,
  explainLakeClaim,
  explainLakeTarget,
  explainQuestCard,
  explainSnapshot,
  explainTeamProposal,
  explainTeamVote,
  replayRule,
  type DecisionExplanation,
} from '../ai/explain';
import { plainMerlinFacts, plainRuleText, plainSeat, plainSeats, plainTeamSteps, leanTxt, plainDoubtOn, plainFallback, plainKnow, plainPurposes, plainReadMerlin, plainReadRed, plainScored, plainSecondProposal, plainTeamCompare, unknownTeamSteps } from '../ai/explainPlain';
import { analyzeGoodLake } from '../ai/GoodLakeInfo';
import { goodLakeAvoidSet, pickLakeTargetForTeam } from '../ai/LakePolicy';
import { ironGateStats } from '../ai/IronGate';
import { observerStats } from '../ai/ObserverRules';
import { round92Stats } from '../ai/Round92';
import { lakeTwoFailFilter } from '../ai/LakeTwoFail';
import { HeuristicAgent } from '../ai/HeuristicAgent';
import { KnightAgent } from '../arena/knightAgent';
import { describeDecision } from '../practice/myKnightSelfPlay';
import { ForwardAgent } from '../ai/forward/ForwardAgent';
import { DEFAULT_AGENT_TUNING } from '../ai/AgentTuning';
import { withSeededRandom } from '../ai/benchmark/agreement';
import { setIronProviderRB } from '../ai/consensus/ironInterface';
import type { PlayerObservation } from '../ai/types';

const IDS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'];

function obs(over: Partial<PlayerObservation>): PlayerObservation {
  return {
    myPlayerId: 's1', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS,
    knownEvils: [], currentRound: 2, currentLeader: 's3', failCount: 0, questResults: ['fail'],
    gamePhase: 'team_vote',
    voteHistory: [{
      round: 1, attempt: 1, leader: 's2', team: ['s2', 's5', 's6'], approved: true,
      votes: Object.fromEntries(IDS.map((id) => [id, ['s2', 's5', 's6', 's8'].includes(id)])),
    }],
    questHistory: [{ round: 1, team: ['s2', 's5', 's6'], result: 'fail', failCount: 1 }],
    proposedTeam: ['s3', 's5', 's7', 's9'],
    lakeHistory: [],
    ...over,
  } as PlayerObservation;
}

const agentFor = (id: string, over: Partial<typeof DEFAULT_AGENT_TUNING> = {}): HeuristicAgent => new HeuristicAgent(id, undefined, undefined, { ...DEFAULT_AGENT_TUNING, ...over });

/** 白話裡不該出現的東西：小數分數、內部名詞、英文規則原文。 */
const JARGON = /\d\.\d\d|前向推理|bits|ToM|金字塔|信任鏈|模型總分|R1–R2|R1-R2|baseline|forward|Bayes|score|onDefault/;

function expectPlain(ex: DecisionExplanation): void {
  expect(ex.plain, ex.reason).toBeDefined();
  const p = ex.plain!;
  for (const part of [p.know, p.read, p.choice]) {
    expect(part.trim().length).toBeGreaterThan(4);
    expect(part).not.toMatch(JARGON);
    expect(part).not.toMatch(/[A-Za-z]{3,}/);
    expect(part).not.toMatch(/(^|[^0-9])10家/); // 10 號位寫「0家」
  }
  expect(p.choice).not.toMatch(/^所以/); // 網站的標籤已經是「所以」
}

function allPlain(o: PlayerObservation, ex: DecisionExplanation): string {
  void o;
  return `${ex.plain?.know}\n${ex.plain?.read}\n${ex.plain?.choice}`;
}

// 一局裡各種決策（好人與紅方都有）。
function decisions(extra: Partial<PlayerObservation> = {}): Record<string, { o: PlayerObservation; ex: DecisionExplanation }> {
  const out: Record<string, { o: PlayerObservation; ex: DecisionExplanation }> = {};
  const add = (k: string, o: PlayerObservation, f: (o: PlayerObservation) => DecisionExplanation): void => {
    out[k] = { o, ex: f(o) };
  };
  const lead = obs({ myPlayerId: 's3', gamePhase: 'team_select', proposedTeam: [], ...extra });
  add('propose (loyal)', lead, (o) => explainTeamProposal(o, ['s3', 's4', 's7', 's9'], agentFor('s3')));
  add('vote (loyal)', obs({ ...extra }), (o) => explainTeamVote(o, false, agentFor('s1')));
  add('vote (merlin)', obs({ myRole: 'merlin', knownEvils: ['s2', 's5'], ...extra }), (o) => explainTeamVote(o, false, agentFor('s1')));
  add('vote (percival)', obs({ myRole: 'percival', knownWizards: ['s4', 's9'], ...extra }), (o) => explainTeamVote(o, true, agentFor('s1')));
  add('quest (loyal)', obs({ myPlayerId: 's3', gamePhase: 'quest_vote', ...extra }), (o) => explainQuestCard(o, 'success', agentFor('s3')));
  add('lake (loyal)', obs({ myPlayerId: 's10', ...extra }), (o) => explainLakeTarget(o, 's7', ['s1', 's2', 's7', 's8']));
  add('declare (loyal)', obs({ myPlayerId: 's10', ...extra }), (o) => explainLakeClaim(o, 's7', 'good', 'good'));
  const red = { myPlayerId: 's5', myRole: 'morgana', myTeam: 'evil', knownEvils: ['s2', 's6'] } as Partial<PlayerObservation>;
  add('vote (morgana)', obs({ ...red, ...extra }), (o) => explainTeamVote(o, true, agentFor('s5')));
  add('quest (morgana)', obs({ ...red, gamePhase: 'quest_vote', proposedTeam: ['s2', 's5', 's7', 's9'], ...extra }), (o) => explainQuestCard(o, 'fail', agentFor('s5')));
  add('propose (morgana)', obs({ ...red, myPlayerId: 's5', currentLeader: 's5', gamePhase: 'team_select', proposedTeam: [], ...extra }), (o) => explainTeamProposal(o, ['s5', 's1', 's3', 's4'], agentFor('s5')));
  add('lake (morgana)', obs({ ...red, ...extra }), (o) => explainLakeTarget(o, 's4', ['s1', 's3', 's4', 's7']));
  add('declare (morgana)', obs({ ...red, ...extra }), (o) => explainLakeClaim(o, 's6', 'evil', 'good'));
  return out;
}

describe('白話理由：每種決策都有', () => {
  it('派隊、投票、任務牌、湖人、宣告（好人與紅方）都有三段白話，沒有內部代號', () => {
    for (const [k, { ex }] of Object.entries(decisions())) {
      try {
        expectPlain(ex);
      } catch (e) {
        throw new Error(`${k}: ${String(e)}\n${JSON.stringify(ex.plain)}`);
      }
    }
  });

  it('刺殺有白話：先說誰被排除、最後怎麼挑', () => {
    const o = obs({ myPlayerId: 's2', myRole: 'assassin', myTeam: 'evil', knownEvils: ['s5', 's6'], allEvilIds: ['s2', 's5', 's6', 's8'], gamePhase: 'assassination', questResults: ['fail', 'success', 'success', 'success'] });
    const ex = explainAssassination(o, 's4', agentFor('s2'));
    expectPlain(ex);
    expect(ex.plain!.know).toContain('刺中梅林');
    expect(ex.plain!.choice).toContain('它刺 4家');
    // 原本的 reason 沒變（細節裡還看得到）
    expect(ex.reason).toMatch(/^刺 4家：候選 6 人（排除紅方）/);
  });

  it('第 2 局的投票：說出它是照「正常票」投，也說它知道什麼', () => {
    const ex = explainTeamVote(obs({}), false, agentFor('s1'));
    expect(ex.rule).toBe('R1–R2 只投正常票（在隊上贊成、不在隊上反對）'); // 細節照舊
    expect(ex.plain!.choice).toContain('正常票');
    expect(ex.plain!.choice).toContain('反對');
    expect(ex.plain!.know).toContain('它是忠臣');
    expect(ex.plain!.know).toContain('第 2 局');
    expect(ex.plain!.know).toContain('失敗過的任務：第 1 局（2、5、6家，1 張失敗）');
    expect(ex.plain!.know).toContain('它不在隊上');
  });

  it('好人看各家：說最懷疑誰、為什麼（推動那個判斷的那件事），不貼「偏壞／偏好」的標籤', () => {
    const ex = explainTeamVote(obs({}), false, agentFor('s1'));
    expect(ex.plain!.read).toMatch(/它最懷疑 [0-9、]+家：/);
    // 最懷疑誰是讀法決定的：忠臣視角（`loyalFlowView`，預設開，docs/ai/LOYAL_VIEW.md）把 8 在 1-1 外白、那一隊後來任務失敗讀成紅（pushedFail），
    // 8 變成最懷疑的人；推動判斷的那件事照實說出來。關掉忠臣視角時照舊是任務 256 的隊員（2家）。
    expect(ex.plain!.read).toMatch(/它最懷疑 8家：在 1-1 對 2家派的 256 投贊成（外白，這隊後來第 1 局任務失敗）/);
    const off = explainTeamVote(obs({}), false, new HeuristicAgent('s1', undefined, undefined, { ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 }));
    expect(off.plain!.read).toContain('它最懷疑 2家：在第 1 局任務 256 的隊上（失敗，1 張失敗）');
    for (const r of [ex.plain!.read, off.plain!.read]) expect(r).not.toMatch(/鐵好|偏好|中立|偏壞|鐵壞/);
  });

  it('紅方任務牌：說隊上看得到幾個隊友、這局要幾張失敗', () => {
    const { ex } = decisions()['quest (morgana)'];
    expect(ex.plain!.know).toContain('它是莫甘娜（紅方），認得紅方隊友 2、6家');
    expect(ex.plain!.choice).toMatch(/出失敗/);
  });

  it('紅方看各家是在找梅林，不是找紅方', () => {
    const { ex } = decisions()['vote (morgana)'];
    expect(ex.plain!.read).toMatch(/^它在找最後要刺的梅林：/);
    expect(ex.plain!.read).not.toMatch(/懷疑|放心/);
  });
});

describe('白話理由：不洩漏', () => {
  it('好人的白話不會說「親眼看到」或「紅方隊友」', () => {
    for (const k of ['propose (loyal)', 'vote (loyal)', 'quest (loyal)', 'lake (loyal)', 'declare (loyal)', 'vote (percival)']) {
      const { o, ex } = decisions()[k];
      expect(allPlain(o, ex), k).not.toMatch(/親眼看到|紅方隊友|認得/);
    }
  });

  it('多給一份不該看到的 allEvilIds，非刺殺決策的白話一字不差', () => {
    const plainOf = (r: ReturnType<typeof decisions>): Record<string, unknown> =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.ex.plain]));
    const without = plainOf(decisions());
    const leaked = plainOf(decisions({ allEvilIds: ['s2', 's5', 's6', 's8'] }));
    expect(leaked).toEqual(without);
  });

  it('刺殺說得出為什麼他像梅林：他派過的隊、投過的票，不是只有「最像梅林」（#596）', () => {
    const vote = (round: number, attempt: number, leader: string, team: string[], yes: string[]) => ({
      round, attempt, leader, team, approved: yes.length > 5, votes: Object.fromEntries(IDS.map((id) => [id, yes.includes(id)])),
    });
    const o = obs({
      myPlayerId: 's2', myRole: 'assassin', myTeam: 'evil', knownEvils: ['s5', 's6'], allEvilIds: ['s2', 's5', 's6', 's8'],
      allEvilRoles: { s2: 'assassin', s5: 'morgana', s6: 'mordred', s8: 'oberon' }, gamePhase: 'assassination', currentRound: 5,
      questResults: ['fail', 'success', 'success', 'success'],
      voteHistory: [
        vote(1, 1, 's2', ['s2', 's5', 's6'], ['s2', 's5', 's6', 's8', 's1', 's3']),
        vote(2, 1, 's4', ['s1', 's3', 's4', 's7'], ['s1', 's3', 's4', 's7', 's9', 's10']),
        vote(3, 1, 's5', ['s1', 's3', 's5', 's8'], ['s1', 's3', 's5', 's8', 's2']),
        vote(3, 2, 's7', ['s1', 's3', 's4', 's7'], ['s1', 's3', 's4', 's7', 's9', 's10']),
        vote(4, 1, 's9', ['s1', 's3', 's4', 's7', 's9'], ['s1', 's3', 's4', 's7', 's9', 's10']),
      ],
      questHistory: [
        { round: 1, team: ['s2', 's5', 's6'], result: 'fail', failCount: 1 },
        { round: 2, team: ['s1', 's3', 's4', 's7'], result: 'success', failCount: 0 },
        { round: 3, team: ['s1', 's3', 's4', 's7'], result: 'success', failCount: 0 },
        { round: 4, team: ['s1', 's3', 's4', 's7', 's9'], result: 'success', failCount: 0 },
      ],
    } as Partial<PlayerObservation>);
    const kill = explainAssassination(o, 's4', agentFor('s2'));
    expectPlain(kill);
    expect(kill.plain!.choice).toContain('4家 當隊長派的 1 隊都沒有梅林看得到的紅');
    expect(kill.plain!.choice).toContain('第 3 局 4家 在隊外反對了有兩個紅的隊');
  });

  it('梅林的白話不提莫德雷德是誰；刺客不把奧伯倫說成認得的隊友', () => {
    const merlin = decisions()['vote (merlin)'].ex.plain!;
    expect(merlin.know).toContain('看得到紅方 2、5家（莫德雷德它看不到）');
    const o = obs({ myPlayerId: 's2', myRole: 'assassin', myTeam: 'evil', knownEvils: ['s5', 's6'], allEvilIds: ['s2', 's5', 's6', 's8'], gamePhase: 'assassination', questResults: ['fail', 'success', 'success', 'success'] });
    const kill = explainAssassination(o, 's4', agentFor('s2')).plain!;
    expect(kill.know).toContain('認得紅方隊友 5、6家（奧伯倫它看不到）');
    expect(kill.know).not.toMatch(/(^|[^0-9])8家/);
  });

  it('奧伯倫：說它不認識隊友，只看公開紀錄', () => {
    const o = obs({ myRole: 'oberon', myTeam: 'evil', knownEvils: [] });
    const ex = explainTeamVote(o, true, agentFor('s1'));
    expectPlain(ex);
    expect(ex.plain!.know).toContain('不知道其他紅方是誰');
    expect(ex.plain!.read).toContain('只能跟好人一樣看公開紀錄');
  });
});

describe('白話的小工具', () => {
  it('座位寫法：10 號位是「0家」，排在最後', () => {
    const o = obs({});
    expect(plainSeat(o, 's10')).toBe('0家');
    expect(plainSeats(o, ['s10', 's4', 's1'])).toBe('1、4、0家');
    expect(plainSeats(o, [])).toBe('沒有人');
  });

  it('嫌疑用 wiki 的光譜；這一局的目標只講先後，不講「幾成」（#596）', () => {
    expect([0, 0.2, 0.45, 0.7, 1].map(leanTxt)).toEqual(['鐵好', '偏好', '中立', '偏壞', '鐵壞']);
    expect(plainPurposes({ threeBlueWins: 0.5, hideMerlin: 0.3, findGoodTeam: 0.02 })).toBe('讓好人拿下任務，其次是藏住梅林');
    expect(plainPurposes({ threeBlueWins: 1 })).toBe('讓好人拿下任務');
    expect(plainPurposes({ threeBlueWins: 0.5, hideMerlin: 0.5 })).toBe('讓好人拿下任務和藏住梅林'); // 一樣重的不分先後
    expect(plainPurposes(undefined)).toBe('');
  });

  it('ForwardAgent 原始碼裡的每一條規則描述、派隊調整步驟都有白話（加了新規則要跟著補）', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'ai', 'forward', 'ForwardAgent.ts'), 'utf8');
    /** `${…}`：裡面有寫死的字就各試一次，沒有就放一個 x。 */
    const expand = (t: string): string[] => {
      const m = /\$\{([^{}]*)\}/.exec(t);
      if (!m) return [t];
      const words = [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
      return (words.length > 0 ? words : ['x']).flatMap((w) => expand(`${t.slice(0, m.index)}${w}${t.slice(m.index + m[0].length)}`));
    };
    const rules = [...src.matchAll(/ruleDecision\(obs, (?:\{[^}]*\}|[\w.]+), (?:'([^']+)'|`([^`]+)`)\)/g)].flatMap((m) => expand(m[1] ?? m[2]));
    expect(rules.length).toBeGreaterThan(60);
    const vote = { type: 'team_vote', vote: true } as const;
    // 變數的那兩格：角色名（梅林／派西的尾家外白）、貝氏投票準則的理由。
    const missing = rules.map((d) => d.replace(/^x tail white/, 'merlin tail white').replace('criteria (x', 'criteria (offDefault'))
      .filter((d) => !plainRuleText(d, obs({}), vote, DEFAULT_AGENT_TUNING));
    expect(missing).toEqual([]);
    const steps = [...src.matchAll(/summary\} → ([^`]+)`/g)].flatMap((m) => expand(m[1])).filter((s) => s !== 'x');
    expect(steps.length).toBeGreaterThan(50);
    expect(steps.flatMap((s) => unknownTeamSteps(`team_select → team [s1] (score=0) → ${s}`))).toEqual([]);
  });

  it('常見的規則路徑都翻得出來', () => {
    const o = obs({});
    const vote = { type: 'team_vote', vote: true } as const;
    for (const desc of [
      'baseline R1-R2 force normal',
      'leader approves its own team',
      'good Bayesian vote criteria (onDefault)',
      'red normal vote (as a loyal)',
    ]) {
      const t = plainRuleText(desc, o, vote, DEFAULT_AGENT_TUNING);
      expect(t, desc).not.toBeNull();
      expect(t!, desc).not.toMatch(/[A-Za-z]{3,}/);
    }
    expect(plainRuleText('some unknown rule', o, vote, DEFAULT_AGENT_TUNING)).toBeNull();
  });

  it('派隊摘要：評分最高的隊那一段不算調整步驟', () => {
    expect(plainTeamSteps('team_select → team [s6,s2,s9] (score=0.378)').unknown).toBe(0);
    expect(plainTeamSteps('team_select → team [s6,s2,s9] (score=0.378)').steps).toEqual([]);
  });

  it('每一家的理由照座位順序寫，跟前面列的「4、7家」一樣（排名同分時名單和理由不會錯開）', () => {
    const o = obs({});
    // 排名裡 7家 在 4家 前面（同分），10 號位也同分：寫出來要是 4、7、0家，理由也照 4、7、0 的順序。
    const ranked = [{ id: 's10', score: 0.9 }, { id: 's7', score: 0.9 }, { id: 's4', score: 0.9 }, { id: 's2', score: 0.1 }, { id: 's3', score: 0.05 }];
    const t = plainReadRed(o, ranked, '', (id, up) => (up ? `理由${id}` : null));
    expect(t).toContain('它最懷疑 4、7、0家：');
    expect(t.indexOf('4家 理由s4')).toBeLessThan(t.indexOf('7家 理由s7'));
    expect(t.indexOf('7家 理由s7')).toBeLessThan(t.indexOf('0家 理由s10'));
  });

  it('說不出是哪一件事時照實說一次，不寫「它最懷疑 9家：9家 先保留」；理由相同的合成一句（#596）', () => {
    const o = obs({});
    const ranked = [{ id: 's9', score: 0.6 }, { id: 's4', score: 0.6 }, { id: 's7', score: 0.1 }];
    // 兩邊都說不出：合成一句。
    const none = plainReadRed(o, ranked.slice(1), '', () => null);
    expect(none).toBe('它稍微懷疑 4家、稍微放心 7家，不過沒有哪一件紀錄特別指得出誰好誰壞，先保留。');
    // 只有放心的那一邊說得出。
    expect(plainReadRed(o, ranked.slice(1), '', (_id, up) => (up ? null : '出過第 1 局成功的任務')))
      .toBe('它最懷疑 4家，不過沒有哪一件紀錄特別指向他，先保留。相對最放心 7家：出過第 1 局成功的任務。');
    // 有人說得出、有人說不出。
    const half = plainReadRed(o, ranked, '', (id, up) => (up && id === 's4' ? '在第 1 局任務 256 的隊上（失敗，1 張失敗）' : null));
    expect(half).toContain('它最懷疑 4、9家：4家 在第 1 局任務 256 的隊上（失敗，1 張失敗）；沒有哪一件紀錄特別指向 9家。');
    // 每一家都是同一個理由：不逐家重複。
    expect(plainReadRed(o, ranked, '', (_id, up) => (up ? '是它親眼看到的紅方' : null))).toContain('它最懷疑 4、9家：都是它親眼看到的紅方。');
    expect(plainReadRed(o, ranked.slice(1), '', (_id, up) => (up ? '的嫌疑主要來自「第 1 局任務 256 失敗（1 張失敗）」' : null)))
      .toContain('它最懷疑 4家：嫌疑主要來自「第 1 局任務 256 失敗（1 張失敗）」。');
  });

  it('沒有後驗可以用時（湖、宣告、任務牌）：理由是公開紀錄裡朝那個方向的事，不把讓人放心的事拿來解釋懷疑', () => {
    // 第 1 局 256 失敗、第 2 局 1347 成功：最懷疑的 2家 只說失敗那件，最放心的 7家 只說成功那件。
    const o = obs({
      currentRound: 3, questResults: ['fail', 'success'],
      questHistory: [{ round: 1, team: ['s2', 's5', 's6'], result: 'fail', failCount: 1 }, { round: 2, team: ['s1', 's3', 's4', 's7'], result: 'success', failCount: 0 }],
    });
    const t = plainReadRed(o, [{ id: 's2', score: 0.8 }, { id: 's5', score: 0.6 }, { id: 's7', score: 0.1 }]);
    expect(t).toBe('它最懷疑 2家：出過第 1 局失敗的任務、第 1 局派出了後來失敗的隊。相對最放心 7家：出過第 2 局成功的任務。');
  });

  it('派隊的比較：「它怎麼看」說過的理由不再說一次；只有一家時不寫「都」', () => {
    const o = obs({});
    const ranked = [{ id: 's9', score: 0.8 }, { id: 's4', score: 0.5 }, { id: 's7', score: 0.1 }, { id: 's3', score: 0.05 }];
    const why = (id: string, up: boolean): string | null => (up ? `理由${id}` : null);
    const t = plainTeamCompare(o, ['s1', 's4', 's7'], ranked, why);
    expect(t).toBe('隊上它最沒把握的是 4家：理由s4。它最懷疑的 9家 沒有派');
    expect(plainReadRed(o, ranked, '', why)).toContain('它最懷疑 9家：理由s9');
    // 兩家一樣可疑，一家在隊上：隊上那家的理由前面說過了。
    const tied = [{ id: 's9', score: 0.8 }, { id: 's4', score: 0.8 }, { id: 's7', score: 0.1 }];
    expect(plainTeamCompare(o, ['s1', 's4', 's7'], tied, why)).toBe('隊上有它最懷疑的 4家');
  });

  it('派隊的比較沒有東西可說時不硬湊一句：說不出是哪一件事、每個人都一樣、全場第一次派隊', () => {
    const o = obs({});
    const ranked = [{ id: 's9', score: 0.8 }, { id: 's4', score: 0.5 }, { id: 's7', score: 0.1 }, { id: 's3', score: 0.05 }];
    // 說不出隊上最可疑的那位是哪一件事：只說沒派誰，不寫「最沒把握的是 4家，不過沒有哪一件紀錄特別指向他」。
    expect(plainTeamCompare(o, ['s1', 's4', 's7'], ranked, () => null)).toBe('它稍微懷疑的 9家 沒有派');
    expect(plainTeamCompare(o, ['s1', 's4', 's7'], ranked.map((r) => ({ ...r, score: 0.4 })), () => null)).toBe('');
    // 還沒有任何紀錄：排名只來自它自己的開局偏好，不說它懷疑誰。
    const first = obs({ currentRound: 1, questResults: [], questHistory: [], voteHistory: [], proposedTeam: [], gamePhase: 'team_select' });
    expect(plainTeamCompare(first, ['s1', 's4', 's7'], ranked, () => null)).toBe('');
    expect(plainReadRed(first, ranked, '', () => null)).toBe('還沒有任何紀錄，先保留。');
    // 沒選的人單獨看比較乾淨，要差得夠多才說。
    expect(plainTeamCompare(o, ['s1', 's9', 's4'], ranked, () => null))
      .toBe('隊上有它稍微懷疑的 9家。單獨看，沒選的 3、7家 比隊上的 9家 更不可疑；這隊是照上面說的整隊一起挑，不是一個一個挑');
    expect(plainTeamCompare(o, ['s1', 's7'], [{ id: 's7', score: 0.12 }, { id: 's3', score: 0.05 }], () => null)).toBe('隊上有它稍微懷疑的 7家');
  });

  it('梅林親眼看到的紅方不算「最沒把握」；帶了他看到的紅方時不再說「最懷疑的沒有派」', () => {
    const o = obs({ myRole: 'merlin', knownEvils: ['s4', 's9'] });
    const ranked = [{ id: 's9', score: 1 }, { id: 's4', score: 1 }, { id: 's7', score: 0.2 }, { id: 's3', score: 0.05 }];
    expect(plainTeamCompare(o, ['s1', 's4', 's7'], ranked, (id) => `理由${id}`)).toBe('隊上它最沒把握的是 7家：理由s7');
    expect(plainTeamCompare(o, ['s1', 's3', 's7'], ranked, (id) => (id === 's7' ? null : `理由${id}`))).toBe('它最懷疑的 4、9家 都沒有派');
  });

  it('找梅林：紀錄一樣的人合在一起說', () => {
    const red = obs({ myPlayerId: 's2', myRole: 'assassin', myTeam: 'evil', knownEvils: ['s5', 's6'] });
    // 1-1 的 256 隊外都投反對：3、4、7家 的紀錄一樣；8家 投了贊成。
    const t = plainReadMerlin(red, [{ id: 's3', score: 0.9 }, { id: 's4', score: 0.9 }, { id: 's7', score: 0.9 }, { id: 's8', score: 0.1 }]);
    const facts = plainMerlinFacts(red, 's3');
    expect(facts.length).toBeGreaterThan(0);
    expect(t).toContain(`目前最像的是 3、4、7家（都${facts.join('、')}）`);
    // 出過失敗的任務比較不像：開頭那句說過了，後面不再放一層括號。
    const failed = { ...red, questHistory: [{ round: 1, team: ['s2', 's3', 's6'], result: 'fail', failCount: 1 }] } as PlayerObservation;
    expect(plainReadMerlin(failed, [{ id: 's3', score: 0.9 }, { id: 's8', score: 0.1 }])).toContain('目前最像的是 3家（反對過 1 次有紅方隊友的隊、出過 1 次失敗的任務）');
  });

  it('派西的拇指：還沒分出來才照兩個世界說；自己湖過一根、或讀法已經確定一根，就照一般座位排（Gemini 審查 #601）', () => {
    const ranked = [{ id: 's2', score: 0.5 }, { id: 's7', score: 0.5 }, { id: 's4', score: 0.4 }, { id: 's5', score: 0.1 }];
    const two = plainReadRed(obs({ myRole: 'percival', knownWizards: ['s2', 's7'] } as Partial<PlayerObservation>), ranked);
    expect(two).toContain('2、7家 是它看到的兩根拇指');
    expect(two).toContain('它稍微懷疑 4家'); // 拇指以外的照一般座位排（這份紀錄沒有哪一件事指向 4家）
    const known = plainReadRed(obs({ myRole: 'percival', knownWizards: ['s2', 's7'] } as Partial<PlayerObservation>), [{ id: 's7', score: 1 }, ...ranked.slice(2), { id: 's2', score: 0 }]);
    expect(known).not.toContain('兩根拇指');
    expect(known).toContain('它稍微懷疑 7家');
    // 拇指湖了它、說它是壞人：說那件事，不說「是它看到的拇指之一」；另一根是靠這一根分出來的。
    const lied = obs({
      myRole: 'percival', knownWizards: ['s5', 's7'], currentRound: 3, questResults: ['fail', 'success'],
      questHistory: [...obs({}).questHistory, { round: 2, team: ['s1', 's3', 's4', 's9'], result: 'success', failCount: 0 }],
      lakeHistory: [{ round: 2, holderId: 's5', targetId: 's1', declaredClaim: 'evil' }],
    } as Partial<PlayerObservation>);
    const told = explainTeamVote(lied, false, agentFor('s1')).plain!.read;
    expect(told).toMatch(/5家[^；。]*湖了它、宣告它是壞人；它知道自己是好人，所以他說謊【邏輯】/);
    expect(told).toContain('另一根拇指 5家 一定是莫甘娜，剩下這根就是梅林【邏輯】');
    expect(told).not.toContain('拇指之一');
    const laked = plainReadRed(obs({ myRole: 'percival', knownWizards: ['s2', 's7'], myLakeResults: [{ round: 2, targetId: 's7', result: 'evil' }] } as Partial<PlayerObservation>), ranked);
    expect(laked).not.toContain('兩根拇指');
  });

  it('兩根拇指都分出來了、都說不出是哪一件事時，不互相當理由：莫甘娜那根照紀錄說，梅林那根才說「剩下這根」', () => {
    const o = obs({ myRole: 'percival', knownWizards: ['s5', 's7'] } as Partial<PlayerObservation>);
    const why = (proven: boolean): ReturnType<typeof seatWhyOf> => seatWhyOf(o, {
      share: (id: string) => (id === 's7' ? 1 : id === 's5' ? 0 : 0.4), seatDriver: () => null, provenSeat: (id: string) => (!proven ? null : id === 's7' ? 'red' : 'good'),
    } as unknown as Parameters<typeof seatWhyOf>[1]);
    expect(why(true)('s7', true)).toBe('照公開紀錄和它看到的拇指推得出他一定是莫甘娜【邏輯】');
    expect(why(true)('s5', false)).toBe('另一根拇指 7家 一定是莫甘娜，剩下這根就是梅林【邏輯】');
    expect(why(false)('s7', true)).toBe('照它讀的紀錄幾乎一定是莫甘娜【經驗】');
    expect(why(false)('s5', false)).toBe('另一根拇指 7家 幾乎確定是莫甘娜，剩下這根就是梅林【經驗】');
  });

  it('預設動作有自己的說法', () => {
    expect(plainFallback()).not.toMatch(/[A-Za-z]{3,}/);
  });
});

// ── 忠臣與派西：湖、紅方兩勝的第 4 局的票與派隊——白話只講邏輯，不講機率（站長 2026-12-10；百科〈聽牌與決勝局〉〈湖中女神〉）──
const PROB_WORDS = /[0-9]+%|成[）)，；]|機會|機率|估計|分數最高|排第/;
const sv = (r: number, a: number, leader: string, team: string[], approved = false) => ({
  round: r, attempt: a, leader, team, approved, votes: Object.fromEntries(IDS.map((id) => [id, team.includes(id)])),
});

/** 紅藍紅進第 4 局（1:2）：R1 5 6 7 失敗、R2 0 8 9 2 成功、R3 3 1 4 6 失敗（各一張失敗）。 */
function r4mp(over: Partial<PlayerObservation>): PlayerObservation {
  return {
    myPlayerId: 's3', myRole: 'loyal', myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 4, currentLeader: 's3', gamePhase: 'team_select', failCount: 0, questResults: ['fail', 'success', 'fail'],
    questHistory: [
      { round: 1, team: ['s5', 's6', 's7'], result: 'fail', failCount: 1 },
      { round: 2, team: ['s10', 's8', 's9', 's2'], result: 'success', failCount: 0 },
      { round: 3, team: ['s3', 's1', 's4', 's6'], result: 'fail', failCount: 1 },
    ],
    voteHistory: [
      sv(1, 1, 's1', ['s1', 's2', 's3']), sv(1, 2, 's2', ['s2', 's3', 's9']), sv(1, 3, 's3', ['s3', 's4', 's2']), sv(1, 4, 's4', ['s4', 's8', 's10']),
      { ...sv(1, 5, 's5', ['s5', 's6', 's7'], true), votes: {} },
      sv(2, 1, 's6', ['s6', 's5', 's7', 's2']), sv(2, 2, 's7', ['s7', 's6', 's5', 's2']), sv(2, 3, 's8', ['s8', 's9', 's10', 's4']), sv(2, 4, 's9', ['s9', 's2', 's5', 's6']),
      { ...sv(2, 5, 's10', ['s10', 's8', 's9', 's2'], true), votes: {} },
      { ...sv(3, 5, 's5', ['s3', 's1', 's4', 's6'], true), votes: {} },
    ],
    lakeHistory: [], myLakeResults: [], proposedTeam: [],
    ...over,
  } as unknown as PlayerObservation;
}

/**
 * 2-5：0家派 0 1 2 3、開出兩張失敗（第 1 局也失敗：0:2），0家是首湖。6、7 不再各派一次「5 6 7 全在」的隊：那兩支都一定有紅，6、7 都是鐵紅，
 * 加上 1 2 3 裡的兩個就滿四紅，4 5 8 9 全是鐵藍，沒有「湖誰找好人」可以說了。
 */
function lake25(over: Partial<PlayerObservation>): PlayerObservation {
  return {
    myPlayerId: 's10', myRole: 'loyal', myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 2, currentLeader: 's10', gamePhase: 'lady_of_the_lake', failCount: 0, questResults: ['fail', 'fail'],
    questHistory: [
      { round: 1, team: ['s5', 's6', 's7'], result: 'fail', failCount: 1 },
      { round: 2, team: ['s10', 's1', 's2', 's3'], result: 'fail', failCount: 2 },
    ],
    voteHistory: [
      sv(1, 1, 's1', ['s1', 's2', 's3']), sv(1, 2, 's2', ['s2', 's3', 's9']), sv(1, 3, 's3', ['s3', 's4', 's2']), sv(1, 4, 's4', ['s4', 's8', 's10']),
      { ...sv(1, 5, 's5', ['s5', 's6', 's7'], true), votes: {} },
      sv(2, 1, 's6', ['s6', 's5', 's8', 's2']), sv(2, 2, 's7', ['s7', 's6', 's9', 's2']), sv(2, 3, 's8', ['s8', 's9', 's1', 's4']), sv(2, 4, 's9', ['s9', 's2', 's5', 's6']),
      { ...sv(2, 5, 's10', ['s10', 's1', 's2', 's3'], true), votes: {} },
    ],
    lakeHistory: [], myLakeResults: [], proposedTeam: [],
    ...over,
  } as unknown as PlayerObservation;
}

const PERCIVAL = { myRole: 'percival', knownWizards: ['s5', 's7'] } as Partial<PlayerObservation>;

describe('白話理由：忠臣與派西的湖、紅方兩勝的第 4 局（純邏輯）', () => {
  for (const [role, extra] of [['忠臣', {}], ['派西', PERCIVAL]] as const) {
    it(`${role}：2-5 兩張失敗之後的湖——說湖是找好人、不往自己的兩張失敗隊湖，不講機率`, () => {
      const o = lake25(extra);
      const target = agentFor('s10').pickLakeTarget(o, IDS.filter((id) => id !== 's10'));
      expect(['s1', 's2', 's3']).not.toContain(target);
      const ex = explainLakeTarget(o, target, IDS.filter((id) => id !== 's10'));
      expectPlain(ex);
      const txt = allPlain(o, ex);
      expect(txt).not.toMatch(PROB_WORDS);
      // 派西還照原本的湖法（`lakeValue` 位元 4 關）。
      expect(ex.plain!.choice).toContain(role === '忠臣' ? '湖答案會改變下一隊的人' : '湖中是用來找好人');
      if (role === '忠臣') expect(ex.plain!.choice).toContain('1、2、3家 和它一起出過兩張失敗的任務');
    });

    it(`${role}：紅方兩勝的第 4 局在隊上的票——「不讓兩個紅方同車」，不講機率`, () => {
      const o = r4mp({ ...extra, myPlayerId: 's2', currentLeader: 's4', gamePhase: 'team_vote', proposedTeam: ['s3', 's2', 's4', 's8', 's10'] });
      // 照引擎自己的票說（在隊上先看尾家：可能贊成，也可能內黑防守；R4MatchPointVote.ts）。
      const agent = agentFor('s2');
      const act = agent.act(o);
      if (act.type !== 'team_vote') throw new Error('vote');
      const ex = explainTeamVote(o, act.vote, agent);
      expectPlain(ex);
      expect(allPlain(o, ex)).not.toMatch(PROB_WORDS);
      expect(ex.plain!.choice).toContain('兩個紅方同車');
    });
  }

  it('忠臣：紅方兩勝的第 4 局派隊——說「最多一個不確定的人」，不講評分與權重', () => {
    const o = r4mp({});
    // 引擎自己這一步的理由：後面的區間判斷法不換隊（位元 1、2 在有一方兩勝時不走）。
    const agent = new HeuristicAgent('s3', undefined, undefined, { ...DEFAULT_AGENT_TUNING, loyalInterval: 3 });
    const d = new ForwardAgent('s3', agent).decide(o);
    if (d.action.type !== 'team_select') throw new Error('team');
    const ex = explainTeamProposal(o, d.action.teamIds, agent);
    expectPlain(ex);
    expect(allPlain(o, ex)).not.toMatch(PROB_WORDS);
    expect(ex.plain!.choice).toContain('兩個紅方同車');
    expect(ex.plain!.choice).not.toContain('打分數');
    // 真的送出的隊（2026-12-24 起區間判斷法在這一局也走）：理由一樣說不讓兩個紅方同車。
    const now = agentFor('s3');
    const sent = now.act(o);
    if (sent.type !== 'team_select') throw new Error('team');
    const real = explainTeamProposal(o, sent.teamIds, now);
    expectPlain(real);
    expect(allPlain(o, real)).not.toMatch(PROB_WORDS);
    expect(real.plain!.choice).toContain('兩個紅方同車');
  });

  it('派西：紅方兩勝的第 4 局派隊——兩個世界、只看開不開藍、「不讓兩個紅方同車」，不講機率（#590）', () => {
    // 2、7家兩根拇指（這一格舊的派法和兩個世界挑的隊不一樣：舊的 1、3、4、8、9家）。
    const o = r4mp({ myRole: 'percival', knownWizards: ['s2', 's7'] } as Partial<PlayerObservation>);
    // 固定在只開局數的位元（`percivalFlowLate` 7），看第 4 局的說法。
    const agent = new HeuristicAgent('s3', undefined, undefined, { ...DEFAULT_AGENT_TUNING, percivalFlowLate: 7 });
    const a = agent.act(o);
    if (a.type !== 'team_select') throw new Error('team');
    expect(a.teamIds.includes('s2') && a.teamIds.includes('s7')).toBe(false);
    const ex = explainTeamProposal(o, a.teamIds, agent);
    expectPlain(ex);
    const txt = allPlain(o, ex);
    expect(txt).not.toMatch(PROB_WORDS);
    expect(ex.plain!.choice).toContain('兩個世界');
    expect(ex.plain!.choice).toContain('這局開紅就輸');
    expect(ex.plain!.choice).toContain('兩個紅方同車');
    expect(ex.plain!.choice).not.toContain('。。');
    // 拇指放在兩個世界的框架裡說，不列在「（最／稍微）懷疑」「（最／稍微）放心」「最沒把握」底下（#596）。
    expect(ex.plain!.read).toContain('2、7家 是它看到的兩根拇指');
    expect(ex.plain!.read).toContain('分成兩個世界來讀');
    const listed = (txt: string, label: RegExp): string[] => [...txt.matchAll(label)].flatMap((m) => m[1].split('、'));
    for (const label of [/它(?:最|稍微)懷疑 ([0-9、]+)家/g, /(?:相對最|稍微)放心 ([0-9、]+)家/g, /它最懷疑的 ([0-9、]+)家/g, /它最沒把握的是 ([0-9、]+)家/g]) {
      const seats = listed(txt, label);
      expect(seats, String(label)).not.toContain('2');
      expect(seats, String(label)).not.toContain('7');
    }
  });

  it('紅藍紅：不整隊照派第 2 局的隊，說換掉誰', () => {
    const s = plainTeamSteps('team_select → team [s1,s2,s3,s4,s5] (score=0.447) → blue clean-lead team → red-blue-red: not the R2 team whole (wiki gap 2; out s4)', obs({}));
    expect(s.steps.join('；')).toContain('第 2 局');
    expect(s.steps.join('；')).toContain('換掉 4家');
    expect(s.logic).toBe(true);
    expect(s.unknown).toBe(0);
    // 純邏輯的派法一定說得到，後面還有別的步驟也一樣；不講這一局的目標。
    const t = plainScored(obs({}), { type: 'team_select', teamIds: ['s1', 's2', 's3', 's5', 's7'] }, { candidatesEvaluated: 126, purposes: { threeBlueWins: 1 },
      summary: 'team_select → team [s1,s2,s3,s4,s5] (score=0.447) → consensus layer → red-blue-red: not the R2 team whole (wiki gap 2; out s4) → not a repeat of an earlier team this round' });
    expect(t).toMatch(/^它先把可能的隊伍逐一比過，挑最符合這一局目標的一隊，接著不整隊照派第 2 局的隊，換掉 4家：.*，最後避開這一局已經提議過的隊$/);
    expect(t).not.toContain('共識');
  });
});

// ── #600 第 9 點：派西的讀法用到拇指，白話不能說「照公開紀錄」（覆盤只講它實際讀了什麼）──
describe('白話理由：派西讀的是公開紀錄和它看到的拇指（#600 第 9 點）', () => {
  const vote = (o: PlayerObservation, desc: string, yes: boolean): string => plainRuleText(desc, o, { type: 'team_vote', vote: yes }, DEFAULT_AGENT_TUNING) ?? '';
  const mpOn = (over: Partial<PlayerObservation>) => r4mp({ myPlayerId: 's2', currentLeader: 's4', gamePhase: 'team_vote', proposedTeam: ['s3', 's2', 's4', 's8', 's10'], ...over });
  const mpOff = (over: Partial<PlayerObservation>) => r4mp({ myPlayerId: 's6', currentLeader: 's4', gamePhase: 'team_vote', proposedTeam: ['s3', 's2', 's4', 's8', 's10'], ...over });
  const cases: Array<[string, (o: Partial<PlayerObservation>) => PlayerObservation, string, boolean]> = [
    ['紅方兩勝的第 4 局在隊上反對（mp）', mpOn, 'good Bayesian vote criteria (mp)', false],
    ['紅方兩勝的第 4 局隊外一定有兩紅（provRed）', mpOff, 'good Bayesian vote criteria (provRed)', false],
    ['在隊上內黑（bad）', (o) => obs(o), 'good Bayesian vote criteria (bad)', false],
    ['照公開邏輯一定失敗（provFail）', (o) => obs(o), 'good Bayesian vote criteria (provFail)', false],
    ['在隊上照正常票贊成（onDefault）', (o) => obs(o), 'good Bayesian vote criteria (onDefault)', true],
    ['隊外看起來全是好人（good）', (o) => obs(o), 'good Bayesian vote criteria (good)', true],
    ['關鍵局反對（key-round）', mpOn, 'good key-round vote (posterior)', false],
  ];
  for (const [name, mk, desc, yes] of cases) {
    it(`${name}：忠臣說公開紀錄，派西說公開紀錄和它看到的拇指`, () => {
      const loyal = vote(mk({}), desc, yes);
      const perc = vote(mk({ myRole: 'percival', knownWizards: ['s5', 's7'] }), desc, yes);
      expect(loyal).toContain('公開紀錄');
      expect(perc).not.toMatch(/公開紀錄(?!和它看到的拇指)/);
      expect(perc).toContain('公開紀錄和它看到的拇指');
      expect(perc).not.toMatch(PROB_WORDS);
    });
  }

  it('紅方兩勝的第 4 局在隊上先看尾家：尾家可信 → 內黑防守；尾家很可能是紅 → 不內黑（wiki-207 一、投票）', () => {
    const tail = vote(mpOn({}), 'good Bayesian vote criteria (mpTail)', false);
    expect(tail).toContain('尾家強制局的隊長照公開紀錄是可以信任的好人');
    expect(tail).toContain('內黑防守');
    expect(tail).toContain('公開紀錄');
    expect(tail).not.toMatch(PROB_WORDS);
    expect(vote(mpOn({ myRole: 'percival', knownWizards: ['s5', 's7'] }), 'good Bayesian vote criteria (mpTail)', false)).toContain('公開紀錄和它看到的拇指');
    const red = vote(mpOn({}), 'good Bayesian vote criteria (mpTailRed)', true);
    expect(red).toContain('尾家強制局的隊長可疑');
    expect(red).toContain('所以贊成');
    expect(red).not.toMatch(PROB_WORDS);
  });

  it('自己就是尾家：說「尾家就是它自己」，不說成在講別人（審查 #603）', () => {
    // 隊長 8家：往後數 4 位是 2家（自己）。
    const self = vote(mpOn({ currentLeader: 's8' }), 'good Bayesian vote criteria (mpTail)', false);
    expect(self).toContain('尾家強制局的隊長就是它自己');
    expect(self).not.toContain('可以信任的好人');
    expect(self).not.toMatch(PROB_WORDS);
  });

  it('派西分不出誰比較可疑時也說它讀了拇指', () => {
    const ranked = [{ id: 's1', score: 0.5 }, { id: 's3', score: 0.5 }, { id: 's4', score: 0.5 }];
    expect(plainReadRed(obs({}), ranked)).toContain('照公開紀錄還分不出');
    const perc = plainReadRed(obs({ myRole: 'percival', knownWizards: ['s2', 's7'] } as Partial<PlayerObservation>), ranked);
    expect(perc).toContain('照公開紀錄和它看到的拇指還分不出');
  });

  // 這裡驗的是「共同資訊最大化」（`goodLakeInfoMax`，現在派西在用）的寫法；忠臣預設改用 `lakeValue`，所以關掉它來看。
  it('湖：每一位可以湖的人的理由都對得上模型的那一條，三種寫法各自固定（#604：不包在 if 裡、不寫「公開紀錄裡最分不出好壞」）', () => {
    const eligible = IDS.filter((id) => id !== 's10');
    const same = (a: number, b: number): boolean => Math.round(a * 100) === Math.round(b * 100);
    const seen = { info: 0, good: 0, both: 0, other: 0 };
    for (const [extra, basis] of [[{}, '公開紀錄裡'], [PERCIVAL, '它把公開紀錄和它看到的拇指放在一起讀時']] as const) {
      const o = lake25(extra);
      const avoid = goodLakeAvoidSet(o, DEFAULT_AGENT_TUNING);
      const kept = lakeTwoFailFilter(DEFAULT_AGENT_TUNING, o, eligible.filter((id) => !avoid.has(id))).kept;
      const model = analyzeGoodLake(o, kept)!;
      const best = Math.max(...model.candidates.map((c) => c.infoGain));
      const least = Math.min(...model.candidates.map((c) => c.pEvil));
      const first = [...model.candidates].sort((a, b) => b.score - a.score)[0].id;
      for (const c of model.candidates) {
        const txt = explainLakeTarget(o, c.id, eligible, { ...DEFAULT_AGENT_TUNING, lakeValue: 0 }).plain!.choice;
        const x = plainSeat(o, c.id);
        // 模型挑的是「宣告之後全場預期最分得清楚」：兩種結果的份量用它自己的讀法，所以不寫成「公開紀錄裡對他的看法最分不出好壞」。
        expect(txt).not.toContain('最分不出好壞');
        const kind = same(c.infoGain, best) ? 'info' : same(c.pEvil, least) ? 'good' : model.trustWeight > 0 && c.id === first ? 'both' : 'other';
        seen[kind]++;
        expect(txt).toContain({
          info: `${x} 還沒被任務或湖確認；照它自己的讀法推演湖到好人、湖到壞人兩種結果，湖他再宣告出來，最能幫全場分清楚誰好誰壞`,
          good: `${x} 是${basis}最像好人、又還沒確認的人`,
          both: `${x} 還沒被任務或湖確認；湖他既能讓全場分清楚一些，他又夠像好人、下一湖接得下去：兩件事一起看他最合適`,
          other: `${x} 還沒被任務或湖確認，湖完它自己知道他的好壞，全場聽到它的宣告`,
        }[kind]);
        if (basis === '公開紀錄裡') expect(txt).not.toContain('拇指');
      }
    }
    expect(seen.info).toBeGreaterThan(0);
    expect(seen.info + seen.good + seen.both + seen.other).toBeGreaterThanOrEqual(10);
  });
});

// ── 第二批（#596、#600）：牌譜寫法、不講幾成／分數／比例、三張失敗照實寫 ──
/** #596 列的字眼，加上同一類的寫法（幾成的各種數字、分數、比例）。 */
const SECOND_BATCH = /[%％]|機會|機率|估計|幾成|[一二兩三四五六七八九十]成(?![功立為員])|分數|評分|打分|排第|比例/;

describe('白話理由第二批（#596、#600）', () => {
  it('「它知道什麼」照牌譜寫法列出先前的提議與票（隊長、隊伍、內黑 -、外白 +；強制局沒有票）', () => {
    expect(plainKnow(obs({}), 'team_vote')).toContain('先前的提議與票（- 內黑、+ 外白）：1-1 2家 256 8+');
    const black = obs({ voteHistory: [{ round: 1, attempt: 1, leader: 's2', team: ['s2', 's5', 's6'], approved: false, votes: Object.fromEntries(IDS.map((id) => [id, ['s2', 's5', 's10'].includes(id)])) }] });
    expect(plainKnow(black, 'team_vote')).toContain('先前的提議與票（- 內黑、+ 外白）：1-1 2家 256 6- 0+');
    const know = plainKnow(lake25({}), 'lake_target');
    expect(know).toContain('1-1 1家 123、1-2 2家 239、');
    expect(know).toContain('1-5 5家 567（強制局）');
    expect(know).toContain('2-5 0家 1230（強制局）');
    expect(know).not.toMatch(/(^|[^0-9])10家/);
    expect(plainKnow(obs({ voteHistory: [] }), 'team_vote')).not.toContain('先前的提議與票');
  });

  it('沒有特定規則的那條（一般比較）：不講幾成、分數；這一局的目標只講先後', () => {
    const o = obs({ myPlayerId: 's3', gamePhase: 'team_select', proposedTeam: [] });
    const trace = { candidatesEvaluated: 126, purposes: { threeBlueWins: 0.7, hideMerlin: 0.3 }, summary: '' };
    const team = plainScored(o, { type: 'team_select', teamIds: ['s3', 's4', 's7', 's9'] }, trace);
    expect(team).toBe('它把可能的隊伍逐一比過，這是最符合這一局目標的一隊（最看重讓好人拿下任務，其次是藏住梅林）');
    // 評分之後整隊換成最乾淨的隊：只說最後這一隊是什麼隊，不說「逐一比過」（那是沒派的那一隊）。
    const clean = 'team_select → team [s3,s4,s7,s9] (score=0.1) → blue clean-lead team';
    expect(plainScored(o, { type: 'team_select', teamIds: ['s3', 's4', 's7', 's9'] }, { ...trace, summary: clean })).toBe('這是照它的讀法最乾淨的隊');
    expect(plainScored(o, { type: 'team_select', teamIds: ['s3', 's4', 's7', 's9'] }, { ...trace, summary: `${clean} → answer the earlier proposals (wiki-24)` }))
      .toBe('它先挑照它的讀法最乾淨的隊，最後回應前面的提議：前一位隊長看起來像紅方就修正他的隊，像好人就尊重他的隊（解讀前人派票）');
    // 好幾步時只說最後決定人選的那一步（前面的步驟換過的人選又被換掉了）；同一步做兩次只算後面那一次。
    expect(plainScored(o, { type: 'team_select', teamIds: ['s3', 's4', 's7', 's9'] }, { ...trace, summary: `${clean} → answer the earlier proposals (wiki-24) → not a repeat of an earlier team this round` }))
      .toBe('它先挑照它的讀法最乾淨的隊，最後避開這一局已經提議過的隊');
    expect(plainTeamSteps(`${clean} → not a repeat of an earlier team this round → consensus layer → not a repeat of an earlier team this round`).steps)
      .toEqual(['換成照它的讀法最乾淨的隊', '照全桌公開紀錄的共識修正人選', '避開這一局已經提議過的隊']);
    const vote = plainScored(o, { type: 'team_vote', vote: false }, trace);
    expect(vote).toBe('它比較贊成和反對，照這一局的目標（最看重讓好人拿下任務，其次是藏住梅林），反對比較有利');
    const card = plainScored(o, { type: 'quest_vote', vote: 'success' }, { candidatesEvaluated: 2 });
    expect(card).toBe('它比較出成功和出失敗，照這一局的目標，出成功比較有利');
    for (const t of [team, vote, card]) expect(t).not.toMatch(SECOND_BATCH);
  });

  it('照真人習慣的規則（混合策略）：照實說「有時這樣、有時那樣，這次…」，不講比例、機會、幾成', () => {
    const o = obs({});
    const vote = { type: 'team_vote', vote: false } as const;
    const card = { type: 'quest_vote', vote: 'success' } as const;
    const rules: [string, typeof vote | typeof card][] = [
      ['R1–R2: I lead later this round', vote], ['R1–R2: I do not lead again this round', vote], ['a seat I suspect most is on this team', vote],
      ['lookahead91: approve EV 0.61 vs 0.40', vote], ['lookahead91: reject EV 0.30 vs 0.52', vote], ['red human vote (strong-red rate: approve)', vote],
      ['red: I lead later this round', vote], ['red normal vote (clean-team outer white)', vote], ['red clean approve', vote], ['human red vote', vote], ['human merlin vote', vote],
      ['recognised reds all hide', card], ['red R2 card after an R1 success at the real-game rate', card], ['red R1–R2 card at the strong human rate', card],
      ['red hide early', card], ['red: hide on this mission', card], ['human red card', card], ['red lead off', vote],
    ];
    for (const [desc, action] of rules) {
      const t = plainRuleText(desc, o, action, DEFAULT_AGENT_TUNING);
      expect(t, desc).not.toBeNull();
      expect(t!, desc).not.toMatch(SECOND_BATCH);
      expect(t!, desc).not.toMatch(/[A-Za-z]{3,}/);
      // 奧伯倫看不到、也沒人看得到他：只能說「它認得的紅方只有它自己」，不能說它是隊上唯一的紅方。
      expect(t!, desc).not.toMatch(/唯一(?:的|看得到的)紅方/);
    }
    const steps = plainTeamSteps('team_select → team [s6,s2,s9] (score=0.378) → blue clean-lead team → a 1-2 choice drawn at the human rate');
    expect(steps.unknown).toBe(0);
    expect(steps.steps.join('；')).not.toMatch(SECOND_BATCH);
  });

  it('第 1 局第 2 次提議：隊長本來就在第 1 次那隊上、只留自己時，不說「整隊換掉」', () => {
    const o = obs({ myPlayerId: 's2', myRole: 'assassin', myTeam: 'evil', knownEvils: ['s5', 's6'] });
    expect(plainSecondProposal(o, ['s1', 's2', 's3'], ['s2', 's5', 's6'])).toContain('它這次只留自己、其他人都換掉，挑');
    expect(plainSecondProposal(o, ['s1', 's3', 's4'], ['s2', 's5', 's6'])).toContain('它這次整隊換掉，挑');
    expect(plainSecondProposal(o, ['s1', 's2', 's3'], ['s2', 's3', 's6'])).toContain('它這次留下 3家，其餘挑');
  });

  it('任務牌：「認得的紅方只有它自己」只說一次', () => {
    const o = obs({
      myPlayerId: 's5', myRole: 'morgana', myTeam: 'evil', knownEvils: ['s2', 's6'], currentRound: 1, currentLeader: 's3', questResults: [], questHistory: [],
      voteHistory: [], proposedTeam: ['s3', 's5', 's7'], gamePhase: 'quest_vote',
    });
    let rule = 0;
    for (const seed of ['a', 'b', 'c', 'd']) {
      const agent = agentFor('s5');
      const a = withSeededRandom(seed, () => agent.act(o));
      if (a.type !== 'quest_vote') throw new Error('card');
      const c = explainQuestCard(explainSnapshot(o, agent)!, a.vote, agent).plain!.choice;
      expect(c.match(/認得的紅方只有它自己/g), c).toHaveLength(1);
      if (!c.includes('才會失敗；隊上')) rule++;
    }
    expect(rule).toBeGreaterThan(0); // 有規則自己說到的
  });

  it('奧伯倫派隊：不拿「誰更不可疑」來比（他也是紅方，不是在挑最乾淨的人）', () => {
    const o = obs({ myPlayerId: 's8', myRole: 'oberon', myTeam: 'evil', knownEvils: [], currentLeader: 's8', gamePhase: 'team_select', proposedTeam: [] });
    const agent = agentFor('s8');
    const a = agent.act(o);
    if (a.type !== 'team_select') throw new Error('team');
    const p = explainTeamProposal(explainSnapshot(o, agent)!, a.teamIds, agent).plain!;
    expect(p.choice).not.toMatch(/不可疑|懷疑的|所以不列/);
    expect(p.read).toContain('它不知道誰是隊友');
  });

  it('紅方湖人走舊規則時：像不像梅林用到它認得的隊友，不說「照公開紀錄」', () => {
    const o = obs({ myPlayerId: 's5', myRole: 'morgana', myTeam: 'evil', knownEvils: ['s2', 's6'] });
    const old = { ...DEFAULT_AGENT_TUNING, redLakeDisguise50: 0, redPlan92: 0, evilLakeHumanStrategy: false };
    const c = explainLakeTarget(o, 's4', ['s1', 's3', 's4', 's7'], old).plain!.choice;
    expect(c).toContain('不是它認得的隊友');
    expect(c).toMatch(/像梅林/);
    expect(c).not.toContain('公開紀錄');
  });

  it('刺殺被模仿層換掉：說清楚刺了誰、引擎本來會刺誰', () => {
    const o = obs({ myPlayerId: 's2', myRole: 'assassin', myTeam: 'evil', knownEvils: ['s5', 's6'], allEvilIds: ['s2', 's5', 's6', 's8'], gamePhase: 'assassination', questResults: ['fail', 'success', 'success', 'success'] });
    const knight = Object.assign(agentFor('s2'), { residualPolicy: {} });
    const engine = knight.act(o);
    if (engine.type !== 'assassinate') throw new Error('kill');
    const other = ['s1', 's3', 's4', 's7'].find((id) => id !== engine.targetId)!;
    expect(explainAssassination(explainSnapshot(o, knight)!, other, knight).plain!.choice)
      .toMatch(new RegExp(`^這手是模仿那位真人玩家的習慣【經驗】：它刺 ${plainSeat(o, other)}；引擎本來會刺 ${plainSeat(o, engine.targetId)}。`));
  });

  it('共識層把贊成改成反對的票：說是哪幾位像紅方、或漏了哪位好人，不說「理由不適用」', () => {
    const red = '隊上比較像紅方的是 9家（假設是好人，派的隊或投的票就說不通），所以反對';
    const cases = [
      ['loyal', {}, 'ironRed', 's9', ['s3', 's1', 's4', 's9'], `最後再照公開紀錄檢查一次：${red}`],
      ['merlin', { myRole: 'merlin', knownEvils: ['s2', 's5', 's6'] }, 'ironRed', 's9', ['s3', 's1', 's4', 's9'], `最後再只看公開紀錄檢查一次：${red}`],
      ['loyal', {}, 'ironBlue', 's4', ['s3', 's1', 's7', 's9'], '最後再照公開紀錄檢查一次：4家 幾乎一定是好人卻沒有派，隊上的 7、9家 可以換掉，所以反對'],
    ] as const;
    for (const [role, over, state, id, team, said] of cases) {
      setIronProviderRB(() => [{ id, state, reason: '測試' }]);
      try {
        const o = obs({ ...(over as Partial<PlayerObservation>), proposedTeam: [...team] });
        const agent = agentFor('s1');
        expect(agent.act(o), `${role} ${state}`).toEqual({ type: 'team_vote', vote: false });
        const ex = explainTeamVote(explainSnapshot(o, agent)!, false, agent);
        expectPlain(ex);
        expect(ex.plain!.choice).toContain(said);
        expect(ex.plain!.choice).not.toMatch(/所以不列|照正常票|少了這件事/);
        expect(ex.rule).toContain('共識層投票');
        // 模仿真人的騎士最後投了贊成、又沒留下當時的決定：認得出是換掉的，不拿共識層之前的贊成理由來說。
        const swapped = explainTeamVote(o, true, Object.assign(agentFor('s1'), { residualPolicy: {} })).plain!.choice;
        expect(swapped).toMatch(/^這(?:手是模仿那位真人玩家的習慣【經驗】|步有抽籤的成分)：它投贊成.*所以不列/);
      } finally {
        setIronProviderRB(undefined);
      }
    }
  });

  it('第 2 局在隊上（`leanVoteR12` 打開時，#678）：只有確定是紅方的人在隊上才反對，理由說的就是他；偏紅、漏了好人都不反對', () => {
    const said = '第 1、2 局在隊上，只有隊上有確定是紅方的人才反對，這一隊有 9家（假設是好人，派的隊或投的票就說不通）';
    for (const [over, state, id, team, vote] of [
      [{}, 'ironRed', 's9', ['s3', 's1', 's4', 's9'], false],
      [{ myRole: 'merlin', knownEvils: ['s2', 's5', 's6'] }, 'ironRed', 's9', ['s3', 's1', 's4', 's9'], false],
      [{}, 'leanRed', 's9', ['s3', 's1', 's4', 's9'], true],
      [{}, 'ironBlue', 's4', ['s3', 's1', 's7', 's9'], true],
    ] as const) {
      setIronProviderRB(() => [{ id, state, reason: '測試' }]);
      try {
        const o = obs({ ...(over as Partial<PlayerObservation>), proposedTeam: [...team] });
        const agent = agentFor('s1', { leanVoteR12: 1 });
        expect(agent.act(o), state).toEqual({ type: 'team_vote', vote });
        if (vote) continue;
        const ex = explainTeamVote(explainSnapshot(o, agent)!, false, agent);
        expectPlain(ex);
        expect(ex.plain!.choice).toContain(said);
        expect(ex.rule).toContain('leanVoteR12');
      } finally {
        setIronProviderRB(undefined);
      }
    }
  });

  it('共識層說一家像紅方：照五格自己記的來源說（任務、湖、推得出來的、讀法），不是後驗的那件事', () => {
    const why = (s: object, trigger = '', others: Record<string, string> = {}): string => consensusRedWhy(obs({}), {
      seats: new Map([...Object.entries(others).map(([id, source]) => [id, { id, source }]), ['s9', { id: 's9', bin: 'leanRed', red: [], blue: [], source: 'rational', ...s }]] as [string, object][]),
      history: trigger ? [{ seat: 's9', trigger }] : [],
    } as unknown as Parameters<typeof consensusRedWhy>[1], 's9');
    expect(why({ red: ['Q:1', 'Q:2', 'V:s4'] })).toBe('出過第 1、2 局有失敗牌的任務');
    expect(why({ red: ['L:s4', 'Q:1'] })).toBe('出過第 1 局有失敗牌的任務、被 4家 湖、宣告是壞人');
    expect(why({ fact: 'red', red: ['Q:1'] })).toBe('照任務和湖推得出一定是紅方');
    expect(why({ moduleBin: true }, '鐵邏輯模組：公開推得')).toBe('照任務和湖推得出一定是紅方');
    expect(why({ moduleBin: true }, '鐵邏輯模組：直接讀 V-CERT 第2局')).toBe('假設是好人，派的隊或投的票就說不通');
    expect(why({ moduleBin: true }, '鐵邏輯模組：R-CHAIN R-CHAIN 第2局')).toBe('派了湖人的那位、卻沒帶他宣告是好人的人');
    expect(why({ source: 'thumbFake', red: ['S:s9'] })).toContain('莫甘娜');
    // 任務和湖都沒有時才說派隊和票。
    expect(why({ red: ['S:s9', 'T:s4'] })).toBe('自己派的隊或宣告跟紀錄對不上');
    expect(why({ red: ['A:s9'] })).toBe('派隊和票像是多知道了什麼，還沒有驗證');
    expect(why({ red: ['T:s4', 'V:s4', 'V:s7'] })).toBe('被 4、7家 帶過、外白挺過，而 4、7家 自己派的隊或宣告跟紀錄對不上');
    expect(why({ red: ['T:s4', 'V:s7'] }, '', { s4: 'thumbFake' })).toBe('被 4家 帶過，而 4家 幾乎確定是莫甘娜；被 7家 外白挺過，而 7家 自己派的隊或宣告跟紀錄對不上');
    expect(why({})).toBe('');
  });

  it('紅方第 1 局第 2 次提議（派法照真人比例抽）：照當時真的走的那一步說，不再抽一次；沒留下決定時照實際那一隊說', () => {
    const first = ['s1', 's3', 's4'];
    const lead = (over: Partial<PlayerObservation>): PlayerObservation => obs({
      myPlayerId: 's2', currentLeader: 's2', currentRound: 1, failCount: 1, questResults: [], questHistory: [], gamePhase: 'team_select', proposedTeam: [],
      voteHistory: [{ round: 1, attempt: 1, leader: 's1', team: first, approved: false, votes: Object.fromEntries(IDS.map((id) => [id, first.includes(id)])) }],
      ...over,
    });
    const reds: Partial<PlayerObservation>[] = [
      { myRole: 'assassin', myTeam: 'evil', knownEvils: ['s5', 's7'] }, { myRole: 'oberon', myTeam: 'evil', knownEvils: [] },
    ];
    const teams = new Set<string>();
    let drawnTexts = 0;
    for (const red of reds) {
      const o = lead(red);
      for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
        const agent = agentFor('s2');
        const a = withSeededRandom(seed, () => agent.act(o));
        if (a.type !== 'team_select') throw new Error('team');
        teams.add([...a.teamIds].sort().join(','));
        // 線上的做法：出手當下的複本，接著當時的決定（`explainSnapshot`）。
        const snap = explainSnapshot(o, agent)!;
        const replay = replayRule(snap, agent, a);
        expect(replay?.mismatch, seed).toBe(false);
        expect(replay?.drawn, seed).toBe(false);
        expect(replay?.engine, seed).toEqual(a);
        const live = explainTeamProposal(snap, a.teamIds, agent);
        expectPlain(live);
        expect(live.plain!.choice).not.toContain('所以不列');
        // 沒有留下當時的決定（別的 AI 物件）：重算會抽到別種，照實際的隊說。
        const ex = withSeededRandom(`explain|${seed}`, () => explainTeamProposal(o, a.teamIds, agentFor('s2')));
        expectPlain(ex);
        expect(ex.plain!.choice).not.toContain('所以不列');
        // 說抽到哪一種時，照實際派的那一隊說（抽到的剛好就是引擎本來那一隊時，照一般的說法）。
        const kept = a.teamIds.filter((id) => first.includes(id));
        for (const t of [live.plain!.choice, ex.plain!.choice]) {
          if (!t.includes('第 1 局第 2 次提議')) continue;
          drawnTexts++;
          expect(t).toContain(kept.length > 0 ? `它這次留下 ${plainSeats(o, kept)}` : '它這次整隊換掉');
        }
        // 有模仿層的 AI騎士 換了隊：說是模仿；引擎當時抽到哪一隊留著就說得出來，沒留著的重算只是另一次抽籤，不說。
        const other = IDS.filter((id) => id === 's2' || !a.teamIds.includes(id)).slice(0, 3);
        const knight = Object.assign(agentFor('s2'), { residualPolicy: {} });
        const engine = withSeededRandom(seed, () => knight.act(o));
        expect(engine).toEqual(a);
        const c = explainTeamProposal(explainSnapshot(o, knight)!, other, knight).plain!.choice;
        expect(c).toMatch(/^這手是模仿那位真人玩家的習慣/);
        expect(c).toContain(`引擎本來會派 ${plainSeats(o, a.teamIds)}`);
        const lost = withSeededRandom(`explain|${seed}`, () => explainTeamProposal(o, other, Object.assign(agentFor('s2'), { residualPolicy: {} }))).plain!.choice;
        if (lost.includes('這手是模仿')) expect(lost).not.toContain('引擎本來會派');
      }
    }
    expect(teams.size).toBeGreaterThan(2);
    expect(drawnTexts).toBeGreaterThan(0);
  });

  it('第 1 局第 2 次提議：留下的人就是全隊時不說「其餘挑…」；抽派法抽不出來的隊（外灑）不說是照比例抽的', () => {
    const red = obs({ myPlayerId: 's2', myRole: 'assassin', myTeam: 'evil', knownEvils: ['s5', 's7'], currentLeader: 's2', currentRound: 1, failCount: 1, questResults: [], questHistory: [], gamePhase: 'team_select', proposedTeam: [],
      voteHistory: [{ round: 1, attempt: 1, leader: 's1', team: ['s1', 's3', 's4'], approved: false, votes: Object.fromEntries(IDS.map((id) => [id, ['s1', 's3', 's4'].includes(id)])) }] });
    expect(plainSecondProposal(red, ['s1', 's3', 's4'], ['s2', 's1'])).toMatch(/它這次留下 1家$/);
    expect(plainSecondProposal(red, ['s1', 's3', 's4'], ['s2', 's1', 's8'])).toMatch(/它這次留下 1家，其餘挑公開紀錄看起來最乾淨的人$/);
    const off = withSeededRandom('off', () => explainTeamProposal(red, ['s8', 's9', 's10'], agentFor('s2'))).plain!.choice;
    expect(off).not.toContain('真人有時留前一隊的人');
    expect(off).toMatch(/^這步有抽籤的成分/);
  });

  it('引擎自己後面的規則換掉的，不說成模仿（有模仿層的 AI騎士也一樣）；沒有完整紅方名單時不說世界線', () => {
    const o = obs({});
    const knight = Object.assign(agentFor('s1'), { residualPolicy: {} });
    const a = knight.act(o);
    expect(a).toEqual({ type: 'team_vote', vote: false });
    // 前向推理本來投贊成、後面的規則換成反對：送出的就是引擎最後的決定。
    const kept = knight.lastForward!.forward;
    kept.last = { ...kept.last!, action: { type: 'team_vote', vote: true } };
    const snap = explainSnapshot(o, knight)!;
    expect(replayRule(snap, knight, a)).toMatchObject({ mismatch: true, why: 'replaced', engine: { type: 'team_vote', vote: true } });
    const c = explainTeamVote(snap, false, knight).plain!.choice;
    expect(c).not.toContain('這手是模仿');
    expect(c).toContain('被另一條規則換掉（原本要投贊成）');
    const kill = obs({ myPlayerId: 's2', myRole: 'assassin', myTeam: 'evil', knownEvils: ['s5', 's6'], gamePhase: 'assassination', questResults: ['fail', 'success', 'success', 'success'] });
    expect(explainAssassination(kill, 's4').plain!.choice).not.toContain('一起推');
  });

  it('第 1、2 局的票：公開必敗的隊、強制局照那一條說，不說成「在隊上贊成、不在隊上反對」', () => {
    const normal = '在隊上贊成、不在隊上反對';
    // 第 1 局整隊失敗、第 2 局照派再加它：公開紀錄就知道一定會失敗，在隊上也反對。
    const doomed = obs({ proposedTeam: ['s1', 's2', 's5', 's6'], currentLeader: 's2' });
    const agent = agentFor('s1');
    expect(agent.act(doomed)).toEqual({ type: 'team_vote', vote: false });
    const reject = explainTeamVote(explainSnapshot(doomed, agent)!, false, agent);
    expect(reject.plain!.choice).toContain('這隊一定會失敗');
    expect(reject.plain!.choice).not.toContain(normal);
    expect(reject.rule).toContain('表壞認定規則');
    // 尾家強制局：不在隊上也贊成。
    const forced = obs({ failCount: 4 });
    const other = agentFor('s1');
    expect(other.act(forced)).toEqual({ type: 'team_vote', vote: true });
    const approve = explainTeamVote(explainSnapshot(forced, other)!, true, other).plain!.choice;
    expect(approve).toContain('尾家強制局');
    expect(approve).not.toContain(normal);
    expect(explainTeamVote(explainSnapshot(obs({}), agentFor('s1'))!, false, agentFor('s1')).plain!.choice).toContain(normal);
  });

  it('理由只認這一手的決定：同一位 AI 又做了別的決定之後，照複本說的還是這一手', () => {
    const agent = agentFor('s1');
    const o = obs({});
    const a = agent.act(o);
    const snap = explainSnapshot(o, agent)!;
    const before = replayRule(snap, agent, a);
    expect(before).toMatchObject({ mismatch: false, drawn: false });
    const next = obs({ proposedTeam: ['s1', 's2', 's5', 's9'] });
    const b = agent.act(next);
    expect(replayRule(snap, agent, a)).toEqual(before);
    expect(replayRule(explainSnapshot(next, agent)!, agent, b)).not.toEqual(before);
    // 別位 AI、別的觀察：不認，照舊重算。
    expect(replayRule(explainSnapshot(o, agentFor('s1'))!, agentFor('s1'), a)?.mismatch).toBe(false);
  });

  it('前兩局的票被模仿層換掉也認得出來（那條路寫死成沒有換過）：說是模仿、引擎本來投什麼', () => {
    const o = obs({});
    const knight = Object.assign(agentFor('s1'), { residualPolicy: {} });
    expect(knight.act(o)).toEqual({ type: 'team_vote', vote: false });
    const c = explainTeamVote(explainSnapshot(o, knight)!, true, knight).plain!.choice;
    expect(c).toMatch(/^這手是模仿那位真人玩家的習慣【經驗】：它投贊成/);
    expect(c).toContain('引擎本來會投反對');
    expect(explainTeamVote(explainSnapshot(o, knight)!, false, knight).plain!.choice).not.toContain('這手是模仿');
  });

  it('湖：三張失敗的隊照實際張數說，不寫成「兩張」（#600 第 2 點）', () => {
    const eligible = IDS.filter((id) => id !== 's10');
    const r1 = { round: 1, team: ['s5', 's6', 's7'], result: 'fail', failCount: 1 };
    const three = lake25({ questHistory: [r1, { round: 2, team: ['s10', 's1', 's2', 's3'], result: 'fail', failCount: 3 }] } as Partial<PlayerObservation>);
    expect(explainLakeTarget(three, 's4', eligible).plain!.choice).toContain('1、2、3家 和它一起出過三張失敗的任務：它自己是好人，那三張失敗代表他們全是紅，不往那隊湖');
    // 自己不在隊上的（位元 2）：四人隊三張失敗，最多一個好人。
    const off = lake25({
      questHistory: [r1, { round: 2, team: ['s1', 's2', 's3', 's4'], result: 'fail', failCount: 3 }],
      voteHistory: [...lake25({}).voteHistory.slice(0, -1), { ...sv(2, 5, 's10', ['s1', 's2', 's3', 's4'], true), votes: {} }],
    } as Partial<PlayerObservation>);
    const txt = explainLakeTarget(off, 's8', eligible, { ...DEFAULT_AGENT_TUNING, lakeNoTwoFailTeam: 3 }).plain!.choice;
    expect(txt).toContain('1、2、3、4家 出過三張失敗、人數又少的任務：那隊最多一個好人，不往那隊湖');
    // 兩張失敗的寫法不變。
    expect(explainLakeTarget(lake25({}), 's4', eligible).plain!.choice).toContain('1、2、3家 和它一起出過兩張失敗的任務：它自己是好人，那兩張失敗代表他們裡至少兩個紅，不往那隊湖');
  });

  it('紅方湖人：說的是真正走的那一步，不再附「不一定就是這個原因」；看過的計數放回去', () => {
    const red = { myPlayerId: 's5', myRole: 'morgana', myTeam: 'evil', knownEvils: ['s2', 's6'] } as Partial<PlayerObservation>;
    const none = Object.fromEntries(IDS.map((id) => [id, false]));
    // 第 1 局失敗那隊，4、7家 也投贊成；5家 自己在 2-1 派過 1345（漏掉 7家）。
    const voteHistory = [
      { ...obs({}).voteHistory[0], votes: { ...none, s2: true, s4: true, s5: true, s6: true, s7: true } },
      { round: 2, attempt: 1, leader: 's5', team: ['s1', 's3', 's4', 's5'], approved: false, votes: none },
    ];
    const open = { ...DEFAULT_AGENT_TUNING, redLakeDisguise50: 0, redPlan92: 0 };
    const say = (over: Partial<PlayerObservation>, eligible: string[], tuning = open): string => {
      const o = obs({ ...red, voteHistory, ...over });
      const target = pickLakeTargetForTeam('evil', o, eligible, tuning);
      const before = JSON.stringify([ironGateStats, observerStats, round92Stats]);
      const ex = explainLakeTarget(o, target, eligible, tuning);
      expect(JSON.stringify([ironGateStats, observerStats, round92Stats])).toBe(before);
      expectPlain(ex);
      expect(ex.plain!.choice).not.toContain('不一定就是這個原因');
      return ex.plain!.choice;
    };
    const blue = ['s1', 's3', 's4', 's7'];
    expect(say({}, blue)).toBe('它湖 4家（不是它認得的隊友）：沒有隊友可以湖，就湖一個之後說他好、說他壞都說得通的人：4家 是它自己派隊時最少漏掉、公開紀錄上嫌疑最重的。');
    expect(say({ voteHistory: [], questHistory: [] }, blue)).toContain('就湖一個之後說他好、說他壞都說得通的人：其他人看不出差別，照座位順序');
    // 最後一湖、隊友身上沒有嫌疑：不用洗白。
    expect(say({ currentRound: 4, voteHistory: [], questHistory: [] }, ['s2', 's4'])).toContain('（不是它認得的隊友）：隊友現在不需要洗白，就湖一個');
    // 不在這條規則的人選裡：不說成是它挑的。
    expect(explainLakeTarget(obs({ ...red, voteHistory }), 's4', ['s1', 's3', 's7'], open).plain!.choice).not.toContain('都說得通的人');
    expect(say({ myRole: 'oberon', knownEvils: [] }, blue)).toBe('它湖 4家：它不認得隊友，就湖一個之後說他好、說他壞都說得通的人：4家 是它自己派隊時最少漏掉、公開紀錄上嫌疑最重的。');
    expect(say({}, ['s1', 's2', 's4'])).toBe('它湖 2家（它的紅方隊友）：湖隊友可以宣告他是好人、幫他洗白，下一湖也留在紅方手上。');
    expect(say({ currentRound: 4 }, ['s1', 's2', 's4'])).toBe('它湖 2家（它的紅方隊友）：湖隊友可以宣告他是好人、幫他洗白。');
    expect(say({}, blue, { ...open, redLakeDisguise50: 1 })).toMatch(/^它湖 \d家（不是它認得的隊友）：它這次裝成好人來湖，挑的是忠臣坐它的位子會湖的人。$/);
  });

  /** 真的 AI騎士（KnightAgent），模仿層固定湖 `lake`、宣告 `claim`（沒給 = 不換）。引擎有些宣告是抽的：每次都用同一個種子，引擎本來的決定才會一樣。 */
  const layered = (id: string, tuning: typeof DEFAULT_AGENT_TUNING, over: { lake?: string; claim?: 'good' | 'evil' | null }): KnightAgent => {
    const k = new KnightAgent(id, tuning, null);
    Object.assign(k.residualPolicy, {
      lakeTarget: (_o: unknown, _v: unknown, engine: string) => over.lake ?? engine,
      lakeClaim: (_o: unknown, _t: unknown, _a: unknown, engine: 'good' | 'evil' | null) => (over.claim === undefined ? engine : over.claim),
    });
    const pick = k.pickLakeTarget.bind(k);
    const declare = k.declareLake.bind(k);
    k.pickLakeTarget = (...a): string => withSeededRandom('lake', () => pick(...a));
    k.declareLake = (...a): 'good' | 'evil' | null => withSeededRandom('claim', () => declare(...a));
    return k;
  };

  it('湖的對象被模仿層換掉：說是模仿、引擎本來會湖誰，不拿引擎的規則（裝成好人、洗白、找好人）解釋', () => {
    const valid = ['s2', 's3', 's4', 's7', 's8'];
    const red = { myPlayerId: 's5', myRole: 'morgana', myTeam: 'evil', knownEvils: ['s2', 's6'] } as Partial<PlayerObservation>;
    const disguise = { ...DEFAULT_AGENT_TUNING, redLakeDisguise50: 1 };
    const seats: Array<[Partial<PlayerObservation>, typeof DEFAULT_AGENT_TUNING, RegExp]> = [
      [red, disguise, /裝成好人來湖/],
      [red, { ...DEFAULT_AGENT_TUNING, redLakeDisguise50: 0, redPlan92: 0 }, /洗白|都說得通的人/],
      [{ myPlayerId: 's10' }, DEFAULT_AGENT_TUNING, /湖中是用來找好人|湖答案會改變下一隊的人/],
    ];
    for (const [over, tuning, engineWhy] of seats) {
      const o = obs({ ...over, gamePhase: 'team_select' });
      const same = layered(o.myPlayerId, tuning, {});
      const engine = same.pickLakeTarget(o, valid);
      const kept = explainLakeTarget(explainSnapshot(o, same)!, engine, valid, tuning).plain!.choice;
      expect(kept).toMatch(engineWhy);
      expect(kept).not.toContain('這手是模仿');
      let swapped = 0;
      for (const want of valid.filter((id) => id !== engine)) {
        const k = layered(o.myPlayerId, tuning, { lake: want });
        const target = k.pickLakeTarget(o, valid);
        if (target !== want) continue; // 護欄擋下來的
        swapped++;
        const ex = explainLakeTarget(explainSnapshot(o, k)!, target, valid, tuning);
        expectPlain(ex);
        const c = ex.plain!.choice;
        expect(c).toMatch(new RegExp(`^這手是模仿那位真人玩家的習慣【經驗】：它湖 ${plainSeat(o, target)}`));
        expect(c).toContain(`引擎本來會湖 ${plainSeat(o, engine)}。`);
        expect(c).not.toMatch(engineWhy);
        expect(ex.rule).toContain('殘差層');
        // 「我的騎士」自我對打走同一條路。
        expect(describeDecision(o, { kind: 'lake_target', targetId: target, eligible: valid }, k, o.myRole, o.myTeam).plain!.choice).toBe(c);
      }
      expect(swapped).toBeGreaterThan(0);
    }
  });

  it('模仿層挑的人又被鐵邏輯閘門換掉：不說成模仿', () => {
    const o = obs({ myPlayerId: 's10', gamePhase: 'team_select' });
    const k = layered('s10', DEFAULT_AGENT_TUNING, { lake: 's4' });
    k.pickLakeTarget(o, ['s3', 's4', 's7']);
    // 模仿層挑的 4家 不是引擎本來要湖的人（這裡固定成引擎湖 3家）。
    Object.assign(k.lastLake!.target!, { engine: 's3', gated: 's3' });
    const { engine } = k.lastLake!.target!;
    const other = ['s3', 's7'].find((id) => id !== engine)!;
    k.lastLake!.target!.layer = 's4';
    const ex = explainLakeTarget(explainSnapshot(o, k)!, other, ['s3', 's4', 's7']);
    const c = ex.plain!.choice;
    expect(c).not.toContain('這手是模仿');
    expect(ex.rule).toContain('最後的檢查（鐵邏輯）');
    expect(ex.rule).not.toContain('重算');
    expect(c).toContain('被另一條規則換掉（原本要湖 4家）');
  });

  it('紅方聽牌、湖一起出過失敗任務的人：說的是那一條（之後好把失敗推給他），不說成「說他好說他壞都說得通」', () => {
    const o = obs({
      myPlayerId: 's5', myRole: 'morgana', myTeam: 'evil', knownEvils: ['s2', 's6'], gamePhase: 'team_select', currentRound: 3, questResults: ['fail', 'fail'],
      questHistory: [{ round: 1, team: ['s4', 's5', 's6'], result: 'fail', failCount: 1 }, { round: 2, team: ['s1', 's2', 's3', 's7'], result: 'fail', failCount: 1 }],
    } as Partial<PlayerObservation>);
    const valid = ['s1', 's3', 's4', 's7'];
    const tuning = { ...DEFAULT_AGENT_TUNING, redLakeDisguise50: 0, redPlan92: 0, showBadRules: 0, evilLakeFrameHumanRate: false };
    const a = new HeuristicAgent('s5', undefined, undefined, tuning);
    expect(a.pickLakeTarget(o, valid)).toBe('s4');
    for (const seen of [explainSnapshot(o, a)!, o]) {
      const c = explainLakeTarget(seen, 's4', valid, tuning).plain!.choice;
      expect(c).toContain('就湖一個跟它一起出過失敗任務的人：之後可以把那次失敗推給他');
      expect(c).not.toContain('都說得通的人');
    }
  });

  it('湖的理由讀的是當時記下的那一條規則，不是看現在條件成不成立', () => {
    const o = obs({ myPlayerId: 's5', myRole: 'morgana', myTeam: 'evil', knownEvils: ['s2', 's6'], gamePhase: 'team_select' });
    const valid = ['s1', 's2', 's3', 's4', 's7'];
    // 第 92 回合那條現在會說「裝成好人」；當時走的是湖隊友。
    const tuning = { ...DEFAULT_AGENT_TUNING, redLakeDisguise50: 1 };
    const a = new HeuristicAgent('s5', undefined, undefined, tuning);
    a.pickLakeTarget(o, valid);
    expect(a.lastLake!.target!.rule).toBe('disguise');
    a.lastLake!.target = { engine: 's2', rule: 'ally', gated: 's2', layer: 's2' };
    const c = explainLakeTarget(explainSnapshot(o, a)!, 's2', valid, tuning).plain!.choice;
    expect(c).toContain('幫他洗白');
    expect(c).not.toContain('裝成好人');
  });

  it('沒有留下當時的決定、湖的不是同分裡座位最前面的人：不說「照座位順序」', () => {
    const o = obs({ myPlayerId: 's5', myRole: 'oberon', myTeam: 'evil', knownEvils: [], voteHistory: [], questHistory: [], questResults: [] });
    const tuning = { ...DEFAULT_AGENT_TUNING, redLakeDisguise50: 0, redPlan92: 0 };
    const valid = ['s1', 's3', 's4', 's7'];
    expect(explainLakeTarget(o, 's1', valid, tuning).plain!.choice).toContain('照座位順序');
    expect(explainLakeTarget(o, 's7', valid, tuning).plain!.choice).not.toContain('照座位順序');
  });

  it('推得出一定是好人的座位：說邏輯，不拿「不在失敗的隊上」當理由', () => {
    const o = obs({ myRole: 'merlin', knownEvils: ['s8', 's9', 's10'] });
    const ev = (proven: 'good' | null): Parameters<typeof seatWhyOf>[1] => ({
      share: () => 0, provenSeat: () => proven, seatDriver: () => ({ ev: { kind: 'quest', round: 1 }, effect: -0.2 }), ranked: () => [],
    } as unknown as Parameters<typeof seatWhyOf>[1]);
    expect(seatWhyOf(o, ev('good'))('s4', false)).toBe('照公開紀錄和它看到的紅方推得出他一定是好人【邏輯】');
    expect(seatWhyOf(o, ev(null))('s4', false)).toContain('不在第 1 局任務');
  });

  it('整隊一起推的理由、隊上又有它最懷疑的人：補一句說明，沒有就不寫', () => {
    const o = obs({});
    const ranked = IDS.slice(1).map((id) => ({ id, score: id === 's5' ? 0.8 : id === 's2' ? 0.1 : 0.4 })).sort((a, b) => b.score - a.score);
    const why = (): string => '在第 1 局任務 256 的隊上';
    expect(plainDoubtOn(o, ['s1', 's4', 's5'], ranked, why)).toBe('隊上有它最懷疑的 5家：這隊是照上面說的整隊一起挑，不是一個一個挑');
    expect(plainDoubtOn(o, ['s1', 's4', 's7'], ranked, why)).toBe('');
  });

  it('刺殺：前面沒有說誰往後排時，不寫「也往後排」', () => {
    const lead = { round: 1, attempt: 1, leader: 's3', team: ['s3', 's5', 's6'], approved: false, votes: Object.fromEntries(IDS.map((id) => [id, false])) };
    const o = obs({
      myPlayerId: 's2', myRole: 'assassin', myTeam: 'evil', knownEvils: ['s5', 's6'], allEvilIds: ['s2', 's5', 's6', 's8'], gamePhase: 'assassination',
      questResults: ['fail', 'success', 'success', 'success'], voteHistory: [lead, ...obs({}).voteHistory.map((v) => ({ ...v, attempt: 2 }))],
    } as Partial<PlayerObservation>);
    const c = allPlain(o, explainAssassination(o, 's4', agentFor('s2')));
    expect(c).toContain('3家 在第 1、2 局注定被否決的提議裡放了梅林看得到的紅方，所以排到後面');
    expect(c).not.toContain('也往後排');
  });

  it('沒有留下當時的決定（備援規則代打）：湖的不是忠臣會湖的人，就不說「裝成好人來湖」', () => {
    const o = obs({ myPlayerId: 's5', myRole: 'morgana', myTeam: 'evil', knownEvils: ['s2', 's6'] });
    const tuning = { ...DEFAULT_AGENT_TUNING, redLakeDisguise50: 1 };
    const valid = ['s1', 's2', 's3', 's4', 's7'];
    const picked = pickLakeTargetForTeam('evil', o, valid, tuning);
    for (const id of valid) {
      const c = explainLakeTarget(o, id, valid, tuning).plain!.choice;
      if (id === picked) expect(c).toContain('裝成好人來湖');
      else expect(c).not.toContain('裝成好人來湖');
    }
  });

  it('紅方的宣告被模仿層換掉：說是模仿、引擎本來會怎麼宣告；好人不可能說另一種時照那個理由', () => {
    const red = { myPlayerId: 's5', myRole: 'morgana', myTeam: 'evil', knownEvils: ['s2', 's6'], gamePhase: 'team_select' } as Partial<PlayerObservation>;
    const o = obs({ ...red });
    const engine = layered('s5', DEFAULT_AGENT_TUNING, {}).declareLake(o, 's4', 'good');
    if (engine === null) throw new Error('claim');
    const flip = engine === 'good' ? 'evil' : 'good';
    const say = (claim: 'good' | 'evil' | null): string => {
      const k = layered('s5', DEFAULT_AGENT_TUNING, { claim });
      const made = k.declareLake(o, 's4', 'good');
      expect(made).toBe(claim);
      const ex = explainLakeClaim(explainSnapshot(o, k)!, 's4', 'good', made);
      expectPlain(ex);
      return ex.plain!.choice;
    };
    const zh = (c: 'good' | 'evil'): string => (c === 'good' ? '好人' : '壞人');
    for (const c of [say(flip), say(null)]) {
      expect(c).toMatch(/^這手是模仿那位真人玩家的習慣【經驗】：它湖了 4家，看到是好人/);
      expect(c).toContain(`引擎本來會宣告他是${zh(engine)}。`);
      expect(c).not.toMatch(/換好感|攪亂資訊|推給他/);
    }
    expect(say(engine)).toMatch(/換好感|攪亂資訊|推給他/);
    // 那一隊三張失敗：說他是好人不可能是真的，換不換都只能說壞人。
    const allRed = obs({ ...red, questHistory: [{ round: 1, team: ['s1', 's2', 's6'], result: 'fail', failCount: 3 }] as PlayerObservation['questHistory'] });
    const k = layered('s5', DEFAULT_AGENT_TUNING, { claim: 'good' });
    const made = k.declareLake(allRed, 's6', 'evil');
    expect(made).toBe('evil');
    expect(explainLakeClaim(explainSnapshot(allRed, k)!, 's6', 'evil', made).plain!.choice).toContain('：好人持湖不可能看到他是好人，那樣說等於承認自己是紅方。');
  });

  it('紅方宣告：說出為什麼這樣說（洗白、遮掩、換好感、栽贓、另一種說法好人不可能說）', () => {
    const red = { myPlayerId: 's5', myRole: 'morgana', myTeam: 'evil', knownEvils: ['s2', 's6'] } as Partial<PlayerObservation>;
    const say = (over: Partial<PlayerObservation>, target: string, actual: 'good' | 'evil', claim: 'good' | 'evil'): string => {
      const ex = explainLakeClaim(obs({ ...red, ...over }), target, actual, claim);
      expectPlain(ex);
      return ex.plain!.choice;
    };
    expect(say({}, 's6', 'evil', 'good')).toBe('它湖了 6家，看到是壞人（它的紅方隊友），卻宣告 6家 是好人（說謊）：替隊友洗白。');
    expect(say({}, 's8', 'evil', 'good')).toBe('它湖了 8家，看到是壞人（它不認得的紅方：奧伯倫），卻宣告 8家 是好人（說謊）：替自己人遮掩。');
    expect(say({ myRole: 'oberon', knownEvils: [] }, 's2', 'evil', 'good')).toBe('它湖了 2家，看到是壞人（奧伯倫不認識隊友，湖了才知道是自己人），卻宣告 2家 是好人（說謊）：替自己人遮掩。');
    expect(say({ myRole: 'oberon', knownEvils: [] }, 's4', 'good', 'good')).toBe('它湖了 4家，看到是好人，照實宣告 4家 是好人：說實話換好感，之後比較好上任務。');
    expect(say({}, 's4', 'good', 'evil')).toBe('它湖了 4家，看到是好人，卻宣告 4家 是壞人（說謊）：攪亂資訊，讓大家懷疑一個好人。');
    const together = [{ round: 1, team: ['s4', 's5', 's6'], result: 'fail', failCount: 1 }] as PlayerObservation['questHistory'];
    expect(say({ questHistory: together }, 's4', 'good', 'evil')).toContain('（說謊）：把一起出過的那次失敗推給他。');
    // 那一隊三張失敗：好人持湖不可能看到裡面有好人。
    const allRed = [{ round: 1, team: ['s1', 's2', 's6'], result: 'fail', failCount: 3 }] as PlayerObservation['questHistory'];
    expect(say({ questHistory: allRed }, 's6', 'evil', 'evil')).toContain('：好人持湖不可能看到他是好人，那樣說等於承認自己是紅方。');
    // 它自己已經推得出是紅方：哪一種說法好人都不可能說，不是「只能這樣說」。
    const outed = [{ round: 1, team: ['s2', 's5', 's6'], result: 'fail', failCount: 3 }] as PlayerObservation['questHistory'];
    expect(say({ questHistory: outed }, 's6', 'evil', 'good')).toContain('（說謊）：替隊友洗白。');
  });

  it('紅方湖人、刺殺：不寫第幾高、幾人同分、比例', () => {
    const red = { myPlayerId: 's5', myRole: 'morgana', myTeam: 'evil', knownEvils: ['s2', 's6'] } as Partial<PlayerObservation>;
    const lake = explainLakeTarget(obs({ ...red }), 's4', ['s1', 's3', 's4', 's7']);
    expectPlain(lake);
    expect(allPlain(obs({}), lake)).not.toMatch(SECOND_BATCH);
    expect(lake.plain!.choice).not.toMatch(/第 \d+ 高|同分/);
    const o = obs({ myPlayerId: 's2', myRole: 'assassin', myTeam: 'evil', knownEvils: ['s5', 's6'], allEvilIds: ['s2', 's5', 's6', 's8'], gamePhase: 'assassination', questResults: ['fail', 'success', 'success', 'success'] });
    const kill = explainAssassination(o, 's4', agentFor('s2'));
    expect(allPlain(o, kill)).not.toMatch(SECOND_BATCH);
    expect(allPlain(o, kill)).not.toMatch(/約一成|約四成|第一名/);
  });
});
