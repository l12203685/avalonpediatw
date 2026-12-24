/**
 * 紅方兩勝的第 4 局好人的票（`r4MatchPoint` 位元 2，R4MatchPointVote.ts；百科〈聽牌與決勝局〉wiki-207 一、投票；#600 第 1、8 點）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from './AgentTuning';
import { bayesOptionsOf, bayesTeamRedsBelow } from './belief/BayesBelief';
import { bayesVoteCriteria } from './BlueRound33';
import { MP207, mpOnTeamVote207, mpTailRedOk207, mpOuterWhite207, mpTailRead207, mpTrustedAheadSafe207 } from './R4MatchPointVote';
import type { PlayerObservation } from './types';
import { merlinOwnViewReject } from './forward/ForwardAgent';
import { tailLeaderOf } from './GoodVoteAlt';

const IDS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'];
const sv = (r: number, a: number, leader: string, team: string[], approved = false) => ({
  round: r, attempt: a, leader, team, approved, votes: Object.fromEntries(IDS.map((id) => [id, team.includes(id)])),
});

/** 紅藍紅進第 4 局（1:2）：R1 5 6 7 失敗、R2 10 8 9 2 成功、R3 3 1 4 6 失敗（各一張失敗）。3家是忠臣。 */
function r4mp(over: Partial<PlayerObservation>): PlayerObservation {
  return {
    myPlayerId: 's3', myRole: 'loyal', myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 4, currentLeader: 's4', gamePhase: 'team_vote', failCount: 0, questResults: ['fail', 'success', 'fail'],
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
    lakeHistory: [], myLakeResults: [], proposedTeam: ['s4', 's3', 's1', 's6', 's7'],
    ...over,
  } as unknown as PlayerObservation;
}

// 這些局面（「一個不確定的人」、「尾家可疑」的後驗剛好落在門檻兩邊）是照 2026-12-17 以前的忠臣視角讀法（loyalFlowView=19）搭出來的；
// 預設改成「一個動作只算一次」（51）之後同一份紀錄的後驗移了一點，門檻的前提就不成立。這裡驗的是投票規則本身，所以釘住舊的讀法。
const BASE = { ...DEFAULT_AGENT_TUNING, loyalFlowView: 19 };
const OPTS = bayesOptionsOf(BASE);

describe('紅方兩勝的第 4 局：在隊上先看尾家（wiki-207 一、投票）', () => {
  it('自己是尾家（鐵好）：自己派得出更不可能兩紅同車的隊 → 內黑防守；這隊已經夠乾淨 → 贊成', () => {
    // 尾家 = 第 5 次提議的隊長（failCount 0：隊長往後數 4 位）。3家是尾家：隊長 9家。
    const o = r4mp({ currentLeader: 's9' });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s3');
    expect(t.tailRed).toBe(0);
    // 隊上「不到兩個紅」比自己派的少 MP207.tailMargin 以上、又還沒到「有嫌疑」：內黑防守（尾派為鐵好）。
    expect(t.tailSafe).toBeGreaterThan(1 - MP207.innerBlack + MP207.tailMargin + 0.01);
    expect(mpOnTeamVote207(o, o.proposedTeam, 1 - (t.tailSafe - MP207.tailMargin - 0.01), OPTS)).toEqual({ vote: false, why: 'tail' });
    // 跟自己派的差不多乾淨：贊成。
    expect(mpOnTeamVote207(o, o.proposedTeam, Math.max(0, 1 - t.tailSafe), OPTS)).toEqual({ vote: true, why: 'clear' });
  });

  it('同一條規則用現在的正式設定：尾家是自己時，這隊比自己派的危險就內黑、一樣乾淨就贊成；一定兩紅同車一律內黑', () => {
    const opts = bayesOptionsOf(DEFAULT_AGENT_TUNING);
    expect(opts.loyalFlow?.leader).toBe(DEFAULT_AGENT_TUNING.leaderReads);
    const o = r4mp({ currentLeader: 's9' });
    const t = mpTailRead207(o, 5, opts)!;
    expect(t.tail).toBe('s3');
    expect(mpOnTeamVote207(o, o.proposedTeam, 1 - (t.tailSafe - MP207.tailMargin - 0.01), opts)?.vote).toBe(false);
    expect(mpOnTeamVote207(o, o.proposedTeam, Math.max(0, 1 - t.tailSafe), opts)).toEqual({ vote: true, why: 'clear' });
    const late = r4mp({ currentLeader: 's5', failCount: 3 });
    expect(mpOnTeamVote207(late, late.proposedTeam, 1, opts)).toEqual({ vote: false, why: 'suspect' });
  });

  it('隊上有嫌疑 → 內黑；尾家很可能是紅、前面又沒有可靠的隊長 → 不內黑（否決只會推給尾家）', () => {
    // 4-4（failCount 3）：下一個就是尾家 6家（兩次失敗都在隊上）。
    const o = r4mp({ currentLeader: 's5', failCount: 3 });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s6');
    expect(t.tailRed).toBeGreaterThanOrEqual(0.5);
    // 紅方尾家會放進兩個紅：他派的隊不到兩紅的機率最多是他是藍的機率（審查 #603）。
    expect(t.tailSafe).toBeLessThanOrEqual(1 - t.tailRed + 1e-9);
    expect(mpTrustedAheadSafe207(o, 5, OPTS)).toBe(0);
    expect(mpOnTeamVote207(o, o.proposedTeam, 0.45, OPTS)).toEqual({ vote: true, why: 'tailRed' });
    // 一定兩紅同車：照樣內黑。
    expect(mpOnTeamVote207(o, o.proposedTeam, 1, OPTS)).toEqual({ vote: false, why: 'suspect' });
    // 4-3（failCount 2）：否決之後還有一次提議，隊上已經很可能兩紅同車（≥ tailRedCap）就照樣內黑。
    const e = r4mp({ currentLeader: 's4', failCount: 2 });
    expect(mpTailRead207(e, 5, OPTS)!.tail).toBe('s6');
    expect(mpTrustedAheadSafe207(e, 5, OPTS)).toBe(0);
    expect(mpOnTeamVote207(e, e.proposedTeam, MP207.tailRedCap, OPTS)).toEqual({ vote: false, why: 'suspect' });
  });

  it('4-4（下一個就是尾家強制局）：tailRedCap 不適用——否決就是讓尾家的隊直接出任務，這隊比他派的乾淨就贊成（wiki-207【邏輯】紅方隊長只要放進足夠的紅方就贏了；#604 第 1 點）', () => {
    const o = r4mp({ currentLeader: 's5', failCount: 3 });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s6');
    // 審查的例子：P(隊上 ≥ 2 紅) 0.72，尾家派的隊不到兩紅的機率比 0.28 低 → 贊成（內黑的話成功率從 28% 變成更低）。
    expect(t.tailSafe).toBeLessThan(0.28);
    expect(mpOnTeamVote207(o, o.proposedTeam, 0.72, OPTS)).toEqual({ vote: true, why: 'tailRed' });
    expect(mpOnTeamVote207(o, o.proposedTeam, MP207.tailRedCap, OPTS)).toEqual({ vote: true, why: 'tailRed' });
    // 這隊比尾家派的還危險：內黑。
    expect(mpOnTeamVote207(o, o.proposedTeam, 1 - t.tailSafe + 0.05, OPTS)).toEqual({ vote: false, why: 'suspect' });
  });

  it('這隊和尾家派的隊一樣不會兩紅同車（平手、含浮點誤差）→ 贊成，不內黑（#604 第 3 點）', () => {
    // 4-1、7家當隊長：尾家 1家（可疑），前面沒有可以信任的隊長。
    const o = r4mp({ currentLeader: 's7' });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s1');
    expect(t.tailRed).toBeGreaterThan(MP207.tailTrust);
    expect(mpTrustedAheadSafe207(o, 5, OPTS)).toBe(0);
    const pTie = 1 - t.tailSafe;
    expect(pTie).toBeGreaterThanOrEqual(MP207.innerBlack);
    expect(pTie).toBeLessThan(MP207.tailRedCap);
    expect(mpOnTeamVote207(o, o.proposedTeam, pTie, OPTS)).toEqual({ vote: true, why: 'tailRed' });
    // 差 1e-12（浮點誤差的大小）也算平手。
    expect(mpOnTeamVote207(o, o.proposedTeam, pTie + 1e-12, OPTS)).toEqual({ vote: true, why: 'tailRed' });
    // 真的比較危險：內黑。
    expect(mpOnTeamVote207(o, o.proposedTeam, pTie + 0.01, OPTS)).toEqual({ vote: false, why: 'suspect' });
  });

  it('尾家很可能是紅，但自己就是下一任隊長、派得出明顯更乾淨的隊 → 照樣內黑（否決是交給自己，不是交給尾家）', () => {
    // 4-1：隊長 2家，下一任 3家（自己），尾家 6家。
    const o = r4mp({ currentLeader: 's2' });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s6');
    expect(t.tailRed).toBeGreaterThanOrEqual(0.5);
    expect(mpTrustedAheadSafe207(o, 5, OPTS)).toBeGreaterThanOrEqual(1 - 0.45 + MP207.tailMargin);
    expect(mpOnTeamVote207(o, o.proposedTeam, 0.45, OPTS)).toEqual({ vote: false, why: 'suspect' });
  });

  it('梅林在隊上：忠臣視角紅方兩勝第 4 局的內黑（mp、mpTail）也改用自己的視角重讀（看不到紅的兩張失敗任務不會失敗；審查 #603）', () => {
    expect(merlinOwnViewReject({ vote: false, reason: 'bad' })).toBe(true);
    expect(merlinOwnViewReject({ vote: false, reason: 'mp' })).toBe(true);
    expect(merlinOwnViewReject({ vote: false, reason: 'mpTail' })).toBe(true);
    // 'mp' 也是忠臣視角贊成的標籤：贊成被別的關卡擋下時不算內黑（審查 #603）。
    expect(merlinOwnViewReject({ vote: true, reason: 'mp' })).toBe(false);
    expect(merlinOwnViewReject({ vote: false, reason: 'provFail' })).toBe(false);
    expect(merlinOwnViewReject(null)).toBe(false);
  });

  it('梅林、隊上有他看得到的紅：自己就是尾家時不重讀任何內黑；尾家是別人時只在他看得到尾家是紅時重讀 mpTail（#604 第 2 點）', () => {
    // 9家當隊長（failCount 0）：尾家是 3家 = 梅林自己。梅林看得到 1、5、6（莫德雷德看不到）。
    const base = { myRole: 'merlin', knownEvils: ['s1', 's5', 's6'], currentLeader: 's9' } as const;
    const seen = r4mp({ ...base, proposedTeam: ['s4', 's3', 's1', 's10', 's9'] });
    // 自己的強制局會拿掉所有看得到的紅、最多剩莫德雷德一個：不管忠臣視角是哪一條內黑都不重讀（審查：'mp' 也一樣）。
    expect(merlinOwnViewReject({ vote: false, reason: 'mpTail' }, seen)).toBe(false);
    expect(merlinOwnViewReject({ vote: false, reason: 'mp' }, seen)).toBe(false);
    expect(merlinOwnViewReject({ vote: false, reason: 'bad' }, seen)).toBe(false);
    // 隊上沒有他看得到的紅：這隊最多一個紅，兩張失敗的任務不會失敗 → 照樣重讀。
    const clear = r4mp({ ...base, proposedTeam: ['s4', 's3', 's2', 's10', 's9'] });
    expect(merlinOwnViewReject({ vote: false, reason: 'mpTail' }, clear)).toBe(true);
    expect(merlinOwnViewReject({ vote: false, reason: 'mp' }, clear)).toBe(true);
    // 尾家是別人、他看得到尾家是紅（4-1、2家當隊長 → 尾家 6家）：忠臣視角信錯了尾家 → 重讀 mpTail。
    const redTail = r4mp({ ...base, currentLeader: 's2', proposedTeam: ['s4', 's3', 's1', 's10', 's2'] });
    expect(tailLeaderOf(redTail)).toBe('s6');
    expect(merlinOwnViewReject({ vote: false, reason: 'mpTail' }, redTail)).toBe(true);
    // 尾家是別人、他看不到尾家是紅（4-1、4家當隊長 → 尾家 8家；隊長不是梅林自己，#604）：他自己也找不到理由不信尾家 → 不重讀 mpTail；'mp' 照樣重讀。
    const blueTail = r4mp({ ...base, currentLeader: 's4', proposedTeam: ['s4', 's3', 's1', 's10', 's2'] });
    expect(blueTail.currentLeader).not.toBe(blueTail.myPlayerId);
    expect(tailLeaderOf(blueTail)).toBe('s8');
    expect(merlinOwnViewReject({ vote: false, reason: 'mpTail' }, blueTail)).toBe(false);
    expect(merlinOwnViewReject({ vote: false, reason: 'mp' }, blueTail)).toBe(true);
  });

  it('尾家可疑時的贊成要這隊還有機會（P(不到兩紅) > 0）：一定兩紅同車的隊，就算尾家派的隊也一定兩紅，照樣內黑（審查 #604）', () => {
    // 4-4、尾家紅的機率 0.9、他派的隊不到兩紅 0、前面沒有可信的隊長。
    expect(mpTailRedOk207(1, { tailRed: 0.9, tailSafe: 0 }, true, 0)).toBe(false);
    expect(mpTailRedOk207(1 - 1e-12, { tailRed: 0.9, tailSafe: 0 }, true, 0)).toBe(false);
    // 這隊還有一點機會、尾家的隊沒有：贊成。
    expect(mpTailRedOk207(0.95, { tailRed: 0.9, tailSafe: 0 }, true, 0)).toBe(true);
    // 4-3 以前照 tailRedCap。
    expect(mpTailRedOk207(0.95, { tailRed: 0.9, tailSafe: 0 }, false, 0)).toBe(false);
    // 尾家可信：不走這條。
    expect(mpTailRedOk207(0.5, { tailRed: MP207.tailTrust, tailSafe: 0 }, true, 0)).toBe(false);
    // 前面自己派得出明顯更乾淨的隊（高 tailMargin 以上）：不走這條。4-4 尾家之前沒有別的隊長（aheadSafe 一定是 0），所以用 4-1～4-3（lastVote = false；#604）。
    expect(mpTailRedOk207(0.5, { tailRed: 0.9, tailSafe: 0 }, false, () => 0.6)).toBe(false);
    expect(mpTailRedOk207(0.5, { tailRed: 0.9, tailSafe: 0 }, false, () => 0.59)).toBe(true);
  });

  it('aheadSafe 用到時才算：前面的條件有一個不成立就不呼叫（#604）', () => {
    let calls = 0;
    const ahead = (): number => { calls++; return 0; };
    // 尾家可信、一定兩紅同車、4-1～4-3 過了 tailRedCap、尾家派的隊比較乾淨：都在算 aheadSafe 之前就決定了。
    expect(mpTailRedOk207(0.5, { tailRed: MP207.tailTrust, tailSafe: 0 }, false, ahead)).toBe(false);
    expect(mpTailRedOk207(1, { tailRed: 0.9, tailSafe: 0 }, false, ahead)).toBe(false);
    expect(mpTailRedOk207(MP207.tailRedCap, { tailRed: 0.9, tailSafe: 0 }, false, ahead)).toBe(false);
    expect(mpTailRedOk207(0.5, { tailRed: 0.9, tailSafe: 0.6 }, false, ahead)).toBe(false);
    expect(calls).toBe(0);
    // 前面的條件都成立才算一次。
    expect(mpTailRedOk207(0.5, { tailRed: 0.9, tailSafe: 0 }, false, ahead)).toBe(true);
    expect(calls).toBe(1);
  });

  it('尾家可疑（紅的機率在 tailTrust 和 0.5 之間）、他派的隊不比這隊乾淨、前面沒有可信的隊長 → 不內黑（〈黑白球投票〉異常票 4）', () => {
    // 4-4、10家當隊長：下一個就是尾家 1家（坐過第 3 局失敗的隊）。
    const o = r4mp({ currentLeader: 's10', failCount: 3 });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s1');
    expect(t.tailRed).toBeGreaterThan(MP207.tailTrust);
    expect(t.tailRed).toBeLessThan(0.5);
    expect(t.tailSafe).toBeLessThan(1 - 0.42);
    expect(mpOnTeamVote207(o, o.proposedTeam, 0.42, OPTS)).toEqual({ vote: true, why: 'tailRed' });
  });

  it('百科固定局面（wiki-207 一、投票；#604 第 3 點）：「在兩紅前提下尾派為鐵好 => 內黑防守」——自己湖到尾家是好人', () => {
    // 第 2 局後 10家湖 3家（說好人），第 3 局後 3家（自己）湖 8家：好人。4-1、4家當隊長 → 尾家是 8家（對自己是鐵好）。
    const lake = {
      lakeHistory: [{ round: 2, holderId: 's10', targetId: 's3', declaredClaim: 'good' }, { round: 3, holderId: 's3', targetId: 's8', declaredClaim: 'good' }],
      myLakeResults: [{ round: 3, targetId: 's8', result: 'good' }],
    } as unknown as Partial<PlayerObservation>;
    const team = ['s4', 's3', 's1', 's10', 's9'];
    const o = r4mp({ ...lake, currentLeader: 's4', proposedTeam: team });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s8');
    expect(t.tailRed).toBe(0);
    // 這隊看起來不到兩紅（不是嫌疑內黑），但鐵好的尾家派得出明顯更乾淨的隊 → 內黑，把任務留給他。
    const pTwo = 1 - bayesTeamRedsBelow(o, team, 2, OPTS)!;
    expect(pTwo).toBeLessThan(MP207.innerBlack);
    expect(t.tailSafe).toBeGreaterThanOrEqual(1 - pTwo + MP207.tailMargin);
    expect(mpOnTeamVote207(o, team, pTwo, OPTS)).toEqual({ vote: false, why: 'tail' });
    expect(bayesVoteCriteria(BASE, o)).toEqual({ vote: false, reason: 'mpTail' });
    // 這隊已經和尾家派得出的差不多乾淨（4 3 10 9 8）：不用留給他 → 贊成。
    expect(bayesVoteCriteria(BASE, r4mp({ ...lake, currentLeader: 's4', proposedTeam: ['s4', 's3', 's10', 's9', 's8'] }))).toEqual({ vote: true, reason: 'mp' });
    // 沒有湖的結果時，同一個尾家只是「紅的機率低」，他派的隊沒有明顯更乾淨 → 不內黑（鐵好和「大概是好人」不一樣）。
    const noLake = r4mp({ currentLeader: 's4', proposedTeam: team });
    expect(mpTailRead207(noLake, 5, OPTS)!.tailRed).toBeGreaterThan(0);
    expect(bayesVoteCriteria(BASE, noLake)).toEqual({ vote: true, reason: 'mp' });
  });

  it('百科固定局面（wiki-207 一、投票；#604 第 3 點）：外白洗尾「只是不信任尾家還不夠，必須有把握組合全好才洗」——尾家被自己湖成紅，這隊的把握不到門檻 → 不外白', () => {
    // 第 3 局後 3家（自己）湖 6家：紅。4-1、2家當隊長 → 下一任是 3家（自己），尾家是 6家。
    const lake = {
      lakeHistory: [{ round: 2, holderId: 's10', targetId: 's3', declaredClaim: 'good' }, { round: 3, holderId: 's3', targetId: 's6', declaredClaim: 'evil' }],
      myLakeResults: [{ round: 3, targetId: 's6', result: 'evil' }],
    } as unknown as Partial<PlayerObservation>;
    const team = ['s2', 's8', 's9', 's10', 's7'];
    const o = r4mp({ ...lake, currentLeader: 's2', proposedTeam: team });
    const t = mpTailRead207(o, 5, OPTS)!;
    expect(t.tail).toBe('s6');
    expect(t.tailRed).toBeCloseTo(1, 9);
    expect(t.tailSafe).toBe(0);
    const below = bayesTeamRedsBelow(o, team, 2, OPTS)!;
    expect(below).toBeLessThan(MP207.outerWhite);
    expect(mpOuterWhite207(o, team, below, OPTS)).toBe(false);
    expect(bayesVoteCriteria(BASE, o)).toEqual({ vote: false, reason: 'offDefault' });
    // 有把握（過門檻）、自己派的也沒有明顯更乾淨時才洗：五人隊只要這一顆外白。差一點點不到門檻就不洗。
    expect(mpTrustedAheadSafe207(o, 5, OPTS)).toBeLessThan(MP207.outerWhite + MP207.tailMargin);
    expect(mpOuterWhite207(o, team, MP207.outerWhite, OPTS)).toBe(true);
    expect(mpOuterWhite207(o, team, MP207.outerWhite - 1e-6, OPTS)).toBe(false);
  });

  it('外白洗尾：過了門檻，但自己就是下一任、派得出明顯更不會兩紅同車的隊 → 不外白，把任務留給自己（wiki-207 一、投票；#604 第 3 點）', () => {
    // `leaderReads: 0`：只有這一題要兩隊差多少照寫題時的後驗（那份紀錄沒有派票的先後，考的是外白的門檻）。
    // 兩次失敗各出兩張：5、6、7家至少兩壞，1、4、6家（3家是自己）至少兩壞 → 這五家至少三壞，2、8、9、10家最多一壞：3家帶他們四個一定不會兩紅同車。
    // 這幾個門檻是照鐵讀法還沒進後驗（`ironReadBelief`，#678）搭的。
    const base = { ...BASE, leaderReads: 0, ironReadBelief: 0 };
    const opts = bayesOptionsOf(base);
    const twoEach = {
      questHistory: [
        { round: 1, team: ['s5', 's6', 's7'], result: 'fail', failCount: 2 },
        { round: 2, team: ['s10', 's8', 's9', 's2'], result: 'success', failCount: 0 },
        { round: 3, team: ['s3', 's1', 's4', 's6'], result: 'fail', failCount: 2 },
      ],
    } as unknown as Partial<PlayerObservation>;
    const team = ['s2', 's8', 's9', 's10', 's1'];
    // 4-1、2家當隊長 → 下一任是 3家（自己）。這隊過了門檻，只是還有可能兩紅同車。
    const next = r4mp({ ...twoEach, currentLeader: 's2', proposedTeam: team });
    const below = bayesTeamRedsBelow(next, team, 2, opts)!;
    expect(below).toBeGreaterThan(MP207.outerWhite);
    expect(mpTrustedAheadSafe207(next, 5, opts)).toBeCloseTo(1, 9);
    expect(mpOuterWhite207(next, team, below, opts)).toBe(false);
    expect(bayesVoteCriteria(base, next)).toEqual({ vote: false, reason: 'offDefault' });
    // 同一隊、7家當隊長 → 後面是 8、9、10、1家：輪不到自己，尾家 1家又可疑，沒有人可以留 → 外白。
    const far = r4mp({ ...twoEach, currentLeader: 's7', proposedTeam: team });
    expect(tailLeaderOf(far)).toBe('s1');
    expect(mpTrustedAheadSafe207(far, 5, opts)).toBe(0);
    expect(mpOuterWhite207(far, team, bayesTeamRedsBelow(far, team, 2, opts)!, opts)).toBe(true);
    expect(bayesVoteCriteria(base, far)).toEqual({ vote: true, reason: 'mp' });
  });

  it('強制局（沒有尾家）不適用', () => {
    expect(mpOnTeamVote207(r4mp({ failCount: 4 }), ['s4', 's3', 's1', 's6', 's7'], 0.5, OPTS)).toBeNull();
  });

  it('覆盤：派 4 3 1 10 9——1、4家都坐過第 3 局失敗的隊、還可疑，3家自己是尾家 → 內黑防守；尾家換成 6家（兩次失敗都在隊上）→ 贊成', () => {
    // 鐵讀法進後驗（`ironReadBelief`，#678）之後自己派的隊只比這隊穩一點，照樣內黑：尾家是自己＝鐵好，隊上又有兩個坐過失敗任務的人。正式預設也一樣。
    const team = ['s4', 's3', 's1', 's10', 's9'];
    for (const X of [BASE, DEFAULT_AGENT_TUNING, { ...BASE, ironReadBelief: 0 }]) {
      // 9家當隊長：往後數 4 位是 3家（自己）。舊的位元 2 只看 P(兩紅同車) ≥ 0.7，這裡會贊成。
      expect(bayesVoteCriteria(X, r4mp({ currentLeader: 's9', proposedTeam: team }))).toEqual({ vote: false, reason: 'mpTail' });
      // 4-4、5家當隊長：下一個就是尾家 6家（很可能是紅），前面沒有別人。否決只會把局面推給他 → 贊成。
      expect(bayesVoteCriteria(X, r4mp({ currentLeader: 's5', failCount: 3, proposedTeam: team }))).toEqual({ vote: true, reason: 'mp' });
      // 4-1、2家當隊長：尾家一樣是 6家；這隊看起來不到兩紅，贊成（只看尾家）。
      expect(bayesVoteCriteria(X, r4mp({ currentLeader: 's2', proposedTeam: team }))).toEqual({ vote: true, reason: 'mp' });
    }
    // 隊上只有一個坐過失敗任務的人（4家），自己派得出稍微穩一點的隊：沒有兩個可疑的人，差距不夠就贊成。
    const one = r4mp({ currentLeader: 's9', proposedTeam: ['s4', 's3', 's2', 's10', 's9'] });
    const t = mpTailRead207(one, 5, OPTS)!;
    expect(mpOnTeamVote207(one, one.proposedTeam, 1 - t.tailSafe + 0.02, OPTS)).toEqual({ vote: true, why: 'clear' });
    expect(mpOnTeamVote207(one, team, 1 - t.tailSafe + 0.02, OPTS)).toEqual({ vote: false, why: 'tail' });
  });

  it('預設（r4MatchPoint 3）的 bayesVoteCriteria 在隊上走這條：理由是 mp／mpTail／mpTailRed，票跟 mpOnTeamVote207 一致', () => {
    for (const [leader, team] of ['s9', 's2', 's4', 's5', 's6'].flatMap((l) => [['s4', 's3', 's1', 's6', 's7'], ['s4', 's3', 's1', 's10', 's9'], ['s4', 's3', 's2', 's8', 's1']].map((t) => [l, t] as const))) {
      const o = r4mp({ currentLeader: leader, proposedTeam: [...team] });
      const v = bayesVoteCriteria(BASE, o)!;
      expect(['mp', 'mpTail', 'mpTailRed', 'provFail']).toContain(v.reason);
      if (v.reason === 'provFail') continue;
      const below = bayesTeamRedsBelow(o, o.proposedTeam, 2, OPTS)!;
      const w = mpOnTeamVote207(o, o.proposedTeam, 1 - below, OPTS)!;
      expect(v.vote, `${leader} ${team}`).toBe(w.vote);
      expect(v.reason).toBe(w.why === 'tail' ? 'mpTail' : w.why === 'tailRed' ? 'mpTailRed' : 'mp');
    }
  });

  it('不在隊上、自己是尾家：自己派得出明顯更乾淨的隊 → 不外白；沒有 → 過門檻就外白（wiki-207：後面的隊長可信時把任務留給他）', () => {
    // 隊長 9家：3家是尾家。3家自己派得出的最好的隊 P(不到兩個紅) = ahead。
    const o = r4mp({ currentLeader: 's9', proposedTeam: ['s9', 's10', 's8', 's2', 's7'] });
    const ahead = mpTrustedAheadSafe207(o, 5, OPTS);
    expect(ahead).toBeGreaterThan(0.5);
    expect(mpOuterWhite207(o, o.proposedTeam, MP207.outerWhite - 0.01, OPTS)).toBe(false);
    // 自己派的比這隊高 tailMargin 以上：不外白。
    if (ahead - MP207.tailMargin - 0.01 >= MP207.outerWhite) expect(mpOuterWhite207(o, o.proposedTeam, ahead - MP207.tailMargin - 0.01, OPTS)).toBe(false);
    // 這隊不比自己派的差多少：外白。
    const near = Math.max(MP207.outerWhite, ahead - 0.01);
    expect(mpOuterWhite207(o, o.proposedTeam, near, OPTS)).toBe(true);
    // 4-4、下一個就是尾家 6家（很可能是紅），後面沒有可以信任的隊長：過門檻就外白。
    const r = r4mp({ currentLeader: 's5', failCount: 3, proposedTeam: o.proposedTeam });
    expect(mpTrustedAheadSafe207(r, 5, OPTS)).toBe(0);
    expect(mpOuterWhite207(r, r.proposedTeam, MP207.outerWhite, OPTS)).toBe(true);
  });

  it('不在隊上：P(隊上不到兩個紅) ≥ MP207.outerWhite 就外白（五人隊只要一顆外白），沒過不在這裡反對', () => {
    const o = r4mp({ myPlayerId: 's8', proposedTeam: ['s4', 's3', 's1', 's10', 's9'] });
    const p2 = bayesTeamRedsBelow(o, o.proposedTeam, 2, OPTS)!;
    const v = bayesVoteCriteria(BASE, o);
    if (p2 !== null && mpOuterWhite207(o, o.proposedTeam, p2, OPTS)) expect(v).toEqual({ vote: true, reason: 'mp' });
    else expect(v?.reason).not.toBe('mp');
  });
});
