/**
 * 練習覆盤白話的「真人看得懂」檢查（站長 2026-12-10：「你現在的思考模式真人根本看不懂 什麼誰偏壞 機率幾%這種 沒任何依據…我們都是純邏輯
 * 思維 想法」）。
 *
 * 範圍是第一批改寫的地方（好人派隊、投票的「它怎麼看」和「所以」裡的比較、證據；`explainPlain.plainReadRed`／`plainTeamCompare`、
 * explain.ts 派隊和投票的附註）：
 *   - 不出現 %、機率、偏壞、偏好、鐵好、鐵壞、估計、門檻；
 *   - 規則句（`plainRuleText` 的翻譯）是第二批，`估計／門檻／偏好（開局偏好）` 那幾個字先只在上面的範圍檢查；整段白話只擋 %、機率和光譜標籤；
 *   - AI騎士 的模仿層換掉引擎的決定時，開頭先說「這手是模仿…，引擎本來會＿＿」，不拿引擎的理由解釋實際的動作；
 *   - 說的票和投的票一致：投反對的那段不會出現「所以…贊成」，投贊成的不會出現「所以…反對」。
 * 只檢查 `plain`，不檢查 reason／rule／suspects（`reason` 有受保護的測試鎖住）。觀察都是編的（s1…s10）。
 */
import { describe, expect, it, vi } from 'vitest';
import { explainEvidenceSteps, explainTeamProposal, explainTeamVote, r1SpreadTxt, voteEvidence, type DecisionExplanation } from '../ai/explain';
import { BayesEvidence, certaintyDrivers, driversSuffice, eventZh, involves, listEvents, stripEvent } from '../ai/explainEvidence';
import { onTeamRedsRead } from '../ai/BlueRound33';
import { bayesOptionsOf, bayesTeamRedsBelow } from '../ai/belief/BayesBelief';
import { buildCertainty } from '../ai/belief/Certainty';
import { plainReadRed, plainTeamCompare } from '../ai/explainPlain';
import { HeuristicAgent } from '../ai/HeuristicAgent';
import { DEFAULT_AGENT_TUNING } from '../ai/AgentTuning';
import type { AvalonAgent, PlayerObservation } from '../ai/types';

const IDS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'];
const votes = (yes: readonly string[]): Record<string, boolean> => Object.fromEntries(IDS.map((id) => [id, yes.includes(id)]));

/** 第 3 局：第 1 局 256 失敗、第 2 局 1347 成功、0家 湖 3家 宣告好人。 */
function obs(over: Partial<PlayerObservation>): PlayerObservation {
  return {
    myPlayerId: 's1', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS,
    knownEvils: [], currentRound: 3, currentLeader: 's8', failCount: 1, questResults: ['fail', 'success'],
    gamePhase: 'team_vote',
    voteHistory: [
      { round: 1, attempt: 1, leader: 's2', team: ['s2', 's5', 's6'], approved: true, votes: votes(['s2', 's5', 's6', 's8', 's9', 's1']) },
      { round: 2, attempt: 1, leader: 's3', team: ['s3', 's5', 's7', 's9'], approved: false, votes: votes(['s3', 's5', 's7']) },
      { round: 2, attempt: 2, leader: 's4', team: ['s1', 's3', 's4', 's7'], approved: true, votes: votes(['s1', 's3', 's4', 's7', 's10', 's2']) },
      { round: 3, attempt: 1, leader: 's7', team: ['s1', 's3', 's4', 's7'], approved: false, votes: votes(['s1', 's3', 's4', 's7']) },
    ],
    questHistory: [
      { round: 1, team: ['s2', 's5', 's6'], result: 'fail', failCount: 1 },
      { round: 2, team: ['s1', 's3', 's4', 's7'], result: 'success', failCount: 0 },
    ],
    proposedTeam: ['s2', 's5', 's8', 's9'],
    lakeHistory: [{ round: 2, holderId: 's10', targetId: 's3', declaredClaim: 'good' }],
    ...over,
  } as PlayerObservation;
}

const agentFor = (id: string): HeuristicAgent => new HeuristicAgent(id, undefined, undefined, { ...DEFAULT_AGENT_TUNING });
/** 有模仿層的 AI騎士（explain.ts 用 `residualPolicy` 認；這裡只要讓它認得）。 */
const knightFor = (id: string): AvalonAgent => Object.assign(agentFor(id), { residualPolicy: {} });

/** 第一批的範圍裡不准出現的字。 */
const PR1_FORBIDDEN = /%|機率|偏壞|偏好|鐵好|鐵壞|估計|門檻/;
/** 整段白話都不准出現的（規則句也沒有）。 */
const ANYWHERE_FORBIDDEN = /%|機率|偏壞|鐵好|鐵壞|（偏好）|（中立）/;

/** 引擎實際會怎麼投（重算一次，跟 explain.ts 的重算一樣）。 */
function engineVote(o: PlayerObservation): boolean {
  const a = agentFor(o.myPlayerId).act(o);
  return a.type === 'team_vote' ? a.vote : true;
}

const VOTE_SPOTS: Record<string, PlayerObservation> = {
  'loyal off the team': obs({}),
  'loyal on the team': obs({ proposedTeam: ['s1', 's2', 's5', 's9'] }),
  'loyal, clean-looking team': obs({ proposedTeam: ['s3', 's4', 's7', 's10'] }),
  'percival': obs({ myRole: 'percival', knownWizards: ['s4', 's9'] }),
  'merlin': obs({ myRole: 'merlin', knownEvils: ['s2', 's5', 's6'] }),
};

function allText(ex: DecisionExplanation): string {
  return `${ex.plain?.know}\n${ex.plain?.read}\n${ex.plain?.choice}`;
}

describe('白話：真人看得懂（第一批：派隊、投票）', () => {
  it('好人投票：「它怎麼看」沒有機率、標籤、估計、門檻，整段沒有 % 和光譜標籤', () => {
    for (const [k, o] of Object.entries(VOTE_SPOTS)) {
      const ex = explainTeamVote(o, engineVote(o), agentFor('s1'));
      expect(ex.plain!.read, k).not.toMatch(PR1_FORBIDDEN);
      expect(allText(ex), k).not.toMatch(ANYWHERE_FORBIDDEN);
      expect(ex.plain!.choice, k).not.toMatch(/它看隊上最可疑的是/);
    }
  });

  it('好人派隊：「它怎麼看」和派隊的比較沒有機率、標籤、估計、門檻', () => {
    const o = obs({ myPlayerId: 's8', gamePhase: 'team_select', proposedTeam: [] });
    const team = (() => { const a = agentFor('s8').act(o); return a.type === 'team_select' ? a.teamIds : ['s8', 's3', 's4', 's7']; })();
    const ex = explainTeamProposal(o, team, agentFor('s8'));
    expect(ex.plain!.read).not.toMatch(PR1_FORBIDDEN);
    expect(allText(ex)).not.toMatch(ANYWHERE_FORBIDDEN);
    const ranked = IDS.filter((id) => id !== 's8').map((id, i) => ({ id, score: i / 10 }));
    for (const why of [undefined, (): string | null => null, (): string => '在第 1 局任務 256 的隊上（失敗，1 張失敗）']) {
      expect(plainTeamCompare(o, team, ranked, why)).not.toMatch(PR1_FORBIDDEN);
      expect(plainReadRed(o, ranked, '', why)).not.toMatch(PR1_FORBIDDEN);
    }
    // 每個人都一樣的時候說「先保留」，不貼標籤。
    const tied = IDS.filter((id) => id !== 's8').map((id) => ({ id, score: 0.4 }));
    expect(plainReadRed(o, tied)).toContain('先保留');
    expect(plainReadRed(o, tied)).not.toMatch(PR1_FORBIDDEN);
  });

  it('說的票和投的票一致', () => {
    for (const [k, o] of Object.entries(VOTE_SPOTS)) {
      for (const vote of [true, false]) {
        for (const agent of [agentFor('s1'), knightFor('s1')]) {
          const c = explainTeamVote(o, vote, agent).plain!.choice;
          expect(c, `${k} ${vote}`).toContain(`它投${vote ? '贊成' : '反對'}`);
          expect(c, `${k} ${vote}`).not.toMatch(vote ? /所以[^。，]*反對/ : /所以[^。，]*贊成/);
        }
      }
    }
  });

  it('模仿層換掉引擎的決定：開頭先說是模仿，說出引擎本來會怎麼投，不列引擎的理由', () => {
    for (const [k, o] of Object.entries(VOTE_SPOTS)) {
      const engine = engineVote(o);
      const c = explainTeamVote(o, !engine, knightFor('s1')).plain!.choice;
      expect(c, k).toMatch(/^這手是模仿那位真人玩家的習慣【經驗】：它投/);
      expect(c, k).toContain(`引擎本來會投${engine ? '贊成' : '反對'}`);
      expect(c, k).not.toMatch(/上面是引擎原本的判斷|要這隊有紅/);
      // 跟引擎一樣的時候照常說理由。
      expect(explainTeamVote(o, engine, knightFor('s1')).plain!.choice, k).not.toContain('這手是模仿');
    }
  });
});

/** 第 4 局（10 人要兩張失敗）：第 1 局 256 失敗、第 2、3 局 1347 成功、0家 湖 3家 宣告好人、3家 湖 1家（它自己）宣告壞人。 */
function r4(over: Partial<PlayerObservation>): PlayerObservation {
  return obs({
    currentRound: 4, currentLeader: 's2', failCount: 0, questResults: ['fail', 'success', 'success'],
    voteHistory: [
      { round: 1, attempt: 1, leader: 's2', team: ['s2', 's5', 's6'], approved: true, votes: votes(['s2', 's5', 's6', 's8', 's9', 's1']) },
      { round: 2, attempt: 1, leader: 's3', team: ['s3', 's5', 's7', 's9'], approved: false, votes: votes(['s3', 's5', 's7']) },
      { round: 2, attempt: 2, leader: 's4', team: ['s1', 's3', 's4', 's7'], approved: true, votes: votes(['s1', 's3', 's4', 's7', 's10', 's2']) },
      { round: 3, attempt: 1, leader: 's7', team: ['s1', 's3', 's4', 's7'], approved: true, votes: votes(['s1', 's3', 's4', 's7', 's10', 's8']) },
    ],
    questHistory: [
      { round: 1, team: ['s2', 's5', 's6'], result: 'fail', failCount: 1 },
      { round: 2, team: ['s1', 's3', 's4', 's7'], result: 'success', failCount: 0 },
      { round: 3, team: ['s1', 's3', 's4', 's7'], result: 'success', failCount: 0 },
    ],
    lakeHistory: [{ round: 2, holderId: 's10', targetId: 's3', declaredClaim: 'good' }, { round: 3, holderId: 's3', targetId: 's1', declaredClaim: 'evil' }],
    ...over,
  });
}

/** 第 4 局在隊上照字面讀「隊上的紅 ≥ 2」的 AI（第 35 回合 `goodBayesR4Mix`；#678 之前的投票規則）。 */
const r4MixAgent = (id: string): HeuristicAgent => new HeuristicAgent(id, undefined, undefined, { ...DEFAULT_AGENT_TUNING, goodBayesR4Mix: true, tailFirstVote: 0 });

function vote(o: PlayerObservation, a: HeuristicAgent): boolean {
  const act = a.act(o);
  return act.type === 'team_vote' ? act.vote : true;
}

describe('白話：證據要對得上這一票實際讀的東西', () => {
  it.each([['#678 之前的規則', r4MixAgent], ['投票先看尾家', agentFor]] as const)('第 4 局要兩張失敗（%s）：在隊上照「至少兩個紅」決定的票，講的是兩個紅，引用的事真的讓「至少兩個紅」變了', (_name, make) => {
    const o = r4({ proposedTeam: ['s1', 's2', 's4', 's5', 's7'] });
    const a = make('s1');
    const v = vote(o, a);
    if (make === r4MixAgent) expect(onTeamRedsRead(a.tuning, o, o.proposedTeam!).minReds).toBe(2);
    const c = explainTeamVote(o, v, a).plain!.choice;
    expect(c).toContain('要這隊出兩張失敗，得有兩個紅');
    expect(c).not.toContain('要這隊有紅');
    // 引用的那一件事拿掉後，用決策自己的量（bayesTeamRedsBelow(…, 2)、同一組後驗選項）重算，方向對得上這一票。
    const read = make === r4MixAgent ? onTeamRedsRead(a.tuning, o, o.proposedTeam!) : { opts: bayesOptionsOf(a.tuning) };
    const quoted = listEvents(o).filter((e) => c.includes(eventZh(o, e, undefined, !v)));
    expect(quoted).toHaveLength(1);
    const before = bayesTeamRedsBelow(o, o.proposedTeam!, 2, read.opts)!;
    const after = bayesTeamRedsBelow(stripEvent(o, quoted[0]), o.proposedTeam!, 2, read.opts)!;
    // 贊成：這件事讓「不到兩個紅」變多（拿掉就變少）；反對反過來。
    expect(v ? before - after : after - before).toBeGreaterThanOrEqual(0.02);
  });

  it('這一票讀的量已經是定局、找不到單一件事時，直接說，不寫「先保留」；推不出來的不標【邏輯】', () => {
    const o = r4({ proposedTeam: ['s1', 's2', 's3', 's5', 's8'], lakeHistory: [{ round: 2, holderId: 's10', targetId: 's3', declaredClaim: 'good' }] });
    const a = new HeuristicAgent('s1', undefined, undefined, { ...DEFAULT_AGENT_TUNING, tailFirstVote: 0 }); // 讀「這隊有紅」的票（#678 之前的規則）
    const v = vote(o, a);
    const c = explainTeamVote(o, v, a).plain!.choice;
    expect(c).toMatch(/這隊(幾乎一定|一定)有紅/);
    expect(c).not.toContain('先保留');
    // 公開邏輯推不出這隊一定有紅（6家 可以是第 1 局唯一的紅），所以不能標【邏輯】。
    expect(buildCertainty(o).minReds(o.proposedTeam!)).toBe(0);
    expect(c).toContain('幾乎一定有紅（不是單靠哪一件事）【經驗】');
  });

  it('被湖的是它自己、宣告壞人：它知道自己是好人，所以持湖者說謊【邏輯】', () => {
    const o = r4({ proposedTeam: ['s1', 's2', 's5', 's8', 's9'] });
    const lake = { kind: 'lake', index: 1 } as const;
    expect(eventZh(o, lake)).toBe('第 3 局 3家 湖了它、宣告它是壞人；它知道自己是好人，所以 3家 說謊【邏輯】');
    expect(eventZh(o, lake, 's3', true)).toBe('第 3 局湖了它、宣告它是壞人；它知道自己是好人，所以他說謊【邏輯】');
    const read = explainTeamVote(o, vote(o, agentFor('s1')), agentFor('s1')).plain!.read;
    expect(read).toContain('3家 第 3 局湖了它、宣告它是壞人；它知道自己是好人，所以他說謊【邏輯】');
    // 整句已經標【邏輯】的地方不重複標。
    for (const team of [['s1', 's3', 's4', 's7', 's8'], ['s1', 's3', 's4', 's7', 's10']]) {
      const t = r4({ proposedTeam: team });
      expect(explainTeamVote(t, vote(t, agentFor('s1')), agentFor('s1')).plain!.choice).not.toMatch(/【邏輯】：/);
    }
  });

  it('單靠一件事就到定局的：引用那一件，不說「不只靠一件事」；定局的那句只配方向一致的票', () => {
    // 2568 含第 1 局失敗的 256：這隊一定有紅，而且單靠那次任務失敗就推得出來。
    const o = obs({ proposedTeam: ['s2', 's5', 's6', 's8'] });
    const team = o.proposedTeam!;
    const ev = BayesEvidence.of(o, DEFAULT_AGENT_TUNING)!;
    expect(ev.teamRedsAtLeast(team, 1)).toBeGreaterThanOrEqual(0.999);
    const path = 'good Bayesian vote criteria (alt)';
    const no = voteEvidence(o, team, false, path, ev, DEFAULT_AGENT_TUNING).join('\n');
    expect(no).toContain('第 1 局任務 256 失敗');
    expect(no).not.toMatch(/不只靠一件事|不是單靠哪一件事/);
    // 投贊成：不拿「這隊一定有紅」當贊成的證據。
    const yes = voteEvidence(o, team, true, path, ev, DEFAULT_AGENT_TUNING).join('\n');
    expect(yes).not.toMatch(/一定有紅|不只靠一件事|不是單靠哪一件事/);
  });

  it('推得出一定有紅、少了哪一件都不行：需要的事全部列出來才標【邏輯】；還要靠別的事時不列一半', () => {
    // 1家（忠臣）湖 4家 是好人，4家 湖 5家 說是好人：第 1 局 245 的那張失敗只能是 2家——任務和兩次湖都要。
    const at = (id: string, leader: string, team: string[], round: number): PlayerObservation['voteHistory'][number] => ({ round, attempt: 1, leader, team, approved: true, votes: votes([...team, id]) }) as PlayerObservation['voteHistory'][number];
    const lakes = [{ round: 2, holderId: 's1', targetId: 's4', declaredClaim: 'good' }, { round: 3, holderId: 's4', targetId: 's5', declaredClaim: 'good' }] as PlayerObservation['lakeHistory'];
    const base = {
      currentRound: 4, failCount: 1, lakeHistory: lakes, myLakeResults: [{ round: 2, targetId: 's4', camp: 'good', result: 'good' }] as unknown as PlayerObservation['myLakeResults'],
      proposedTeam: ['s2', 's4', 's5', 's7', 's8'],
    };
    const three = obs({
      ...base, questResults: ['fail', 'success', 'success'],
      voteHistory: [at('s8', 's2', ['s2', 's4', 's5'], 1), at('s9', 's3', ['s1', 's3', 's6', 's7'], 2), at('s9', 's7', ['s1', 's3', 's6', 's7'], 3)],
      questHistory: [{ round: 1, team: ['s2', 's4', 's5'], result: 'fail', failCount: 1 }, { round: 2, team: ['s1', 's3', 's6', 's7'], result: 'success', failCount: 0 }, { round: 3, team: ['s1', 's3', 's6', 's7'], result: 'success', failCount: 0 }],
    } as Partial<PlayerObservation>);
    const team = three.proposedTeam!;
    const by = certaintyDrivers({ ...three, proposedTeam: ['s2', 's7'] } as PlayerObservation, ['s2', 's7'], 1)!;
    expect(by.map((e) => e.kind)).toEqual(['quest', 'lake', 'lake']);
    expect(driversSuffice(three, ['s2', 's7'], 1, by)).toBe(true);
    expect(driversSuffice(three, ['s2', 's7'], 1, by.slice(0, 2))).toBe(false);
    const real = BayesEvidence.of(three, DEFAULT_AGENT_TUNING)!;
    const quiet = Object.assign(Object.create(real) as BayesEvidence, { teamDriver: () => null, teamRedsAtLeast: () => 1, provenTeam: () => 'red' });
    const path = 'good Bayesian vote criteria (alt)';
    const said = voteEvidence(three, ['s2', 's7'], false, path, quiet, DEFAULT_AGENT_TUNING).join('');
    for (const e of by) expect(said).toContain(eventZh(three, e).replace(/【邏輯】$/, ''));
    expect(said).toMatch(/^照.*推得出這隊一定有紅：.*【邏輯】$/);
    expect(team).toHaveLength(5);
    // 第 2 局 1245 也失敗一張：1家 的湖還是少不了，另外兩件事任一件都行 → 清單不完整，不列。
    const either = obs({ ...three, questResults: ['fail', 'fail', 'success'], lakeHistory: [lakes![0], lakes![1]],
      questHistory: [{ round: 1, team: ['s2', 's4', 's1'], result: 'fail', failCount: 1 }, { round: 2, team: ['s1', 's2', 's4', 's5'], result: 'fail', failCount: 1 }, three.questHistory[2]] } as Partial<PlayerObservation>);
    const some = certaintyDrivers(either, ['s2', 's7'], 1)!;
    expect(some.map((e) => e.kind)).toEqual(['lake']);
    expect(driversSuffice(either, ['s2', 's7'], 1, some)).toBe(false);
    const vague = voteEvidence(either, ['s2', 's7'], false, path, quiet, DEFAULT_AGENT_TUNING).join('');
    expect(vague).toContain('一定有紅（不只靠一件事）【邏輯】');
    expect(vague).not.toContain('湖');
  });

  it('第 4 局要兩個紅、後驗裡湊不到兩個紅（沒有「最可能是誰」）但找得到推動的那件事：照樣引用，不整段丟掉', () => {
    const o = r4({ proposedTeam: ['s1', 's2', 's4', 's5', 's7'] });
    const team = o.proposedTeam!;
    const real = BayesEvidence.of(o, DEFAULT_AGENT_TUNING)!;
    const driver = { ev: { kind: 'quest', round: 1 } as const, effect: -0.3 };
    const fake = (d: typeof driver | null): BayesEvidence => Object.assign(Object.create(real) as BayesEvidence, {
      teamTop: (): string[] => [],
      teamDriver: (): typeof driver | null => d,
      teamRedsAtLeast: (): number => 0,
      provenTeam: (): null => null,
    });
    const path = 'good Bayesian vote criteria (r4)';
    const yes = voteEvidence(o, team, true, path, fake(driver), DEFAULT_AGENT_TUNING);
    expect(yes).toHaveLength(1);
    expect(yes[0]).toContain(eventZh(o, driver.ev));
    expect(yes[0]).toContain('湊不到兩個紅');
    expect(yes[0]).toContain('少了這件事，它會比較不放心這隊');
    // 沒有推動的那件事、也沒有最可能的組合：沒有可說的證據（定局句另外處理）。
    expect(voteEvidence(o, team, false, path, fake(null), DEFAULT_AGENT_TUNING)).toEqual([]);
  });

  it('講一整隊時：自己出過那次任務、可是不在這隊上，就說「這隊一個都沒帶」；湖過的人在隊上要點出來', () => {
    const path = 'good Bayesian vote criteria (good)';
    const say = (o: PlayerObservation, ev: unknown): string => voteEvidence(o, o.proposedTeam!, true, path, Object.assign(Object.create(BayesEvidence.of(o, DEFAULT_AGENT_TUNING)!) as BayesEvidence, {
      teamTop: (): string[] => ['s9'],
      teamDriver: () => ({ ev, effect: -0.3 }),
    }), DEFAULT_AGENT_TUNING).join('\n');
    const quest = { kind: 'quest', round: 1 };
    // 它是 2家，出過第 1 局失敗的 256。
    const me = { myPlayerId: 's2' } as const;
    expect(say(obs({ ...me, proposedTeam: ['s1', 's3', 's8', 's9'] }), quest)).toContain('第 1 局任務 256 失敗（1 張失敗），這隊一個都沒帶');
    expect(say(obs({ ...me, proposedTeam: ['s2', 's3', 's8', 's9'] }), quest)).toContain('第 1 局任務 256 失敗（1 張失敗），那一隊的其他人這隊都沒帶');
    expect(say(obs({ proposedTeam: ['s3', 's8', 's9', 's10'] }), { kind: 'lake', index: 0 })).toContain('可是隊上的 3家 第 2 局被 0家 湖、宣告是好人');
  });

  it('講派隊時不寫正常票（只反映在不在隊上），異常票才寫', () => {
    const o = obs({});
    const p = { kind: 'proposal', index: 1 } as const; // 2-1 3家 派 3579（被否決）：3、5、7家 贊成
    expect(eventZh(o, p, 's5', true)).toBe('在 2-1 3家派的 3579 裡（被否決）');
    expect(eventZh(o, p, 's2', true)).toBe('不在 2-1 3家派的 3579 裡（被否決）');
    expect(eventZh(o, p, 's9', true)).toBe('在 2-1 3家派的 3579 裡，他投反對（內黑，被否決）');
  });

  it('「相對最放心」只引用牽涉到那一家的事', () => {
    for (const o of [obs({}), r4({ proposedTeam: ['s1', 's2', 's4', 's5', 's7'] })]) {
      const ev = BayesEvidence.of(o, DEFAULT_AGENT_TUNING)!;
      for (const id of IDS.filter((x) => x !== o.myPlayerId)) {
        const d = ev.seatDriver(id, false);
        if (d) expect(involves(o, d.ev, id), `${id} ${JSON.stringify(d.ev)}`).toBe(true);
      }
    }
  });

  it('練習局分段先算的「拿掉一件事重算」跟當場算的一字不差', () => {
    for (const [o, a] of [[r4({ proposedTeam: ['s1', 's2', 's4', 's5', 's7'] }), r4MixAgent('s1')], [obs({}), agentFor('s1')]] as const) {
      const v = vote(o, a);
      const direct = explainTeamVote(structuredClone(o), v, a).plain;
      const snap = structuredClone(o);
      let n = 0;
      for (const step of explainEvidenceSteps(snap, a)) { void step; n++; }
      expect(n).toBeGreaterThan(1);
      expect(explainTeamVote(snap, v, a).plain).toEqual(direct);
    }
  });
});

describe('#544：理由要說到真的決定這一手的東西、分段算要算到這一票讀的那一份', () => {
  it('第 4 局在隊上的角色混合讀法：練習局分段先算時連那一票的後驗也算好，最後產生理由不再重算每一件事', () => {
    const o = r4({ proposedTeam: ['s1', 's2', 's4', 's5', 's7'] });
    const a = r4MixAgent('s1');
    const v = vote(o, a);
    const read = onTeamRedsRead(a.tuning, o, o.proposedTeam!);
    const key = JSON.stringify(read.opts);
    expect(key).not.toBe(JSON.stringify(bayesOptionsOf(a.tuning)));
    const spy = vi.spyOn(BayesEvidence as unknown as { run: (...args: unknown[]) => unknown }, 'run');
    const runs = (): number => spy.mock.calls.filter((c) => JSON.stringify(c[1]) === key).length;
    try {
      // 沒有先算：產生理由時才把那一份的每一件事重算完。
      const direct = explainTeamVote(structuredClone(o), v, a).plain;
      expect(runs()).toBeGreaterThan(1);
      spy.mockClear();
      const snap = structuredClone(o);
      for (const step of explainEvidenceSteps(snap, a, 'team_vote')) void step;
      expect(runs()).toBeGreaterThan(1); // 分段那時候算的
      spy.mockClear();
      expect(explainTeamVote(snap, v, a).plain).toEqual(direct);
      expect(runs()).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('派隊不分段算那一票的後驗（只有投票讀它）', () => {
    const o = r4({ proposedTeam: ['s1', 's2', 's4', 's5', 's7'] });
    const a = r4MixAgent('s1');
    const key = JSON.stringify(onTeamRedsRead(a.tuning, o, o.proposedTeam!).opts);
    const spy = vi.spyOn(BayesEvidence as unknown as { run: (...args: unknown[]) => unknown }, 'run');
    try {
      for (const step of explainEvidenceSteps(structuredClone(o), a, 'team_propose')) void step;
      expect(spy.mock.calls.filter((c) => JSON.stringify(c[1]) === key)).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
  });

  /** 第 1 局第 3 次派隊：前面 1家 派 1、2、3家，2家 派 2、3、4家；3家 是忠臣隊長。 */
  const r1 = (): PlayerObservation => obs({
    myPlayerId: 's3', currentRound: 1, currentLeader: 's3', failCount: 2, questResults: [], gamePhase: 'team_select',
    voteHistory: [
      { round: 1, attempt: 1, leader: 's1', team: ['s1', 's2', 's3'], approved: false, votes: votes(['s1', 's2', 's3']) },
      { round: 1, attempt: 2, leader: 's2', team: ['s2', 's3', 's4'], approved: false, votes: votes(['s2', 's3', 's4']) },
    ],
    questHistory: [], proposedTeam: [], lakeHistory: [],
  });
  const spreadAgent = (mode: number): HeuristicAgent => new HeuristicAgent('s3', undefined, undefined, {
    ...DEFAULT_AGENT_TUNING, loyalR1Spread: mode, loyalFresh43: 0, infoValue92: 0, respondLead: 0, loyalInterval: 3, // 只看這一步；第 1 局的區間判斷法在後面換
  });

  it('第 1 局不疊人換掉的隊：引用前面的提議，不拿後驗的嫌疑比較來解釋', () => {
    for (const mode of [2, 3]) {
      const o = r1();
      const a = spreadAgent(mode);
      const act = a.act(o);
      if (act.type !== 'team_select') throw new Error(act.type);
      const c = explainTeamProposal(o, act.teamIds, a).plain!.choice;
      expect(c, String(mode)).toContain('這一局前面的提議：第 1 次 1家 派 1、2、3家、第 2 次 2家 派 2、3、4家');
      expect(c, String(mode)).toContain('不是照誰比較可疑挑');
      expect(c, String(mode)).not.toMatch(/它最沒把握的是|它最懷疑的|更不可疑/);
      expect(c, String(mode)).toContain(r1SpreadTxt(o, act.teamIds, a.tuning));
      // 調整步驟那一句不分模式；「不疊人」只在模式 1、2 的那一句裡。
      expect(c, String(mode)).toContain('照這一局前面的提議調整人選');
      if (mode >= 3) expect(c, String(mode)).not.toContain('疊');
    }
  });

  it('不疊人那條沒有換人（或之後又有別的規則換過）：照舊跟沒選的人比', () => {
    const o = r1();
    const a = new HeuristicAgent('s3', undefined, undefined, { ...DEFAULT_AGENT_TUNING });
    const act = a.act(o);
    if (act.type !== 'team_select') throw new Error(act.type);
    expect(explainTeamProposal(o, act.teamIds, a).plain!.choice).not.toContain('這一局前面的提議');
  });

  it('隊友裡哪些前面派過、哪些沒有', () => {
    const o = r1();
    const t = r1SpreadTxt(o, ['s3', 's2', 's7'], { ...DEFAULT_AGENT_TUNING, loyalR1Spread: 1 });
    expect(t).toContain('它這隊的隊友裡 7家 前面都沒被派過，2家 前面派過');
    expect(t).toContain('不一直疊前面派過的人');
  });
});
