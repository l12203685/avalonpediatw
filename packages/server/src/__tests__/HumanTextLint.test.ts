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
import { describe, expect, it } from 'vitest';
import { explainTeamProposal, explainTeamVote, type DecisionExplanation } from '../ai/explain';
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
