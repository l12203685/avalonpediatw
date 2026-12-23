/**
 * 投票先看尾家（TailFirstVote.ts；#678）。「S1」兩局是百科 wiki-156 的對局紀錄，其他局面是編的；全部走網站的正式路徑（HeuristicAgent.act）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { explainTeamVote } from './explain';
import { HeuristicAgent } from './HeuristicAgent';
import { TAIL_FIRST, tailFirstApplies, tailFirstEdge, tailFirstRead, tailFirstVote, type TailFirstVerdict, type TailFirstWhy } from './TailFirstVote';
import type { PlayerObservation } from './types';

/** 一次提議：局、第幾次、隊伍（座位號，10 號位寫 0）、場外開白、場內開黑、任務失敗張數（沒寫＝沒出任務）。最後一筆是現在要投的。 */
type Row = readonly [round: number, attempt: number, team: string, outer?: string, inner?: string, fails?: number];
interface Seat {
  me: string;
  role?: 'loyal' | 'percival' | 'merlin';
  thumbs?: string;
  sees?: string;
  /** 湖：第幾局、誰、湖誰、宣告（自己湖的就是自己看到的）。 */
  lakes?: ReadonlyArray<readonly [number, string, string, 'good' | 'evil']>;
}

/** 每一局從上一個出任務的隊長的下一家開始派；`turn` 把整桌的座位轉幾格。 */
function game(rows: readonly Row[], seat: Seat, turn = 0, n = 10): PlayerObservation {
  const ids = Array.from({ length: n }, (_, i) => `s${i + 1}`);
  const id = (c: string): string => ids[((c === '0' ? 10 : Number(c)) - 1 + turn) % n];
  const seats = (t = ''): string[] => [...t].map(id);
  const now = rows[rows.length - 1];
  const voteHistory: PlayerObservation['voteHistory'] = [];
  const questHistory: PlayerObservation['questHistory'] = [];
  let first = turn;
  for (const [round, attempt, t, outer, inner, fails] of rows.slice(0, -1)) {
    const lead = (first + attempt - 1) % n;
    const team = seats(t);
    const white = (x: string): boolean => x === ids[lead] || (team.includes(x) && !seats(inner).includes(x)) || seats(outer).includes(x);
    voteHistory.push({ round, attempt, leader: ids[lead], team, approved: fails !== undefined, votes: attempt === 5 ? {} : Object.fromEntries(ids.map((x) => [x, white(x)])) });
    if (fails === undefined) continue;
    questHistory.push({ round, team, result: fails >= (round === 4 && n >= 7 ? 2 : 1) ? 'fail' : 'success', failCount: fails });
    first = lead + 1;
  }
  const me = id(seat.me);
  const lakeHistory = (seat.lakes ?? []).map(([round, h, t, declaredClaim]) => ({ round, holderId: id(h), targetId: id(t), declaredClaim }));
  return {
    myPlayerId: me, myRole: seat.role ?? 'loyal', myTeam: 'good', playerCount: n, allPlayerIds: ids, knownEvils: seats(seat.sees),
    ...(seat.thumbs ? { knownWizards: seats(seat.thumbs) } : {}),
    currentRound: now[0], currentLeader: ids[(first + now[1] - 1) % n], failCount: now[1] - 1, questResults: questHistory.map((q) => q.result),
    gamePhase: 'team_vote', voteHistory, questHistory, proposedTeam: seats(now[2]), lakeHistory,
    myLakeResults: lakeHistory.filter((l) => l.holderId === me).map((l) => ({ round: l.round, targetId: l.targetId, result: l.declaredClaim })),
  } as unknown as PlayerObservation;
}

const agent = (o: PlayerObservation, over: Partial<AgentTuning> = {}): HeuristicAgent => new HeuristicAgent(o.myPlayerId, undefined, undefined, { ...DEFAULT_AGENT_TUNING, ...over });
function vote(o: PlayerObservation, over: Partial<AgentTuning> = {}): boolean {
  const a = agent(o, over).act(o);
  if (a.type !== 'team_vote') throw new Error(`expected a vote, got ${a.type}`);
  return a.vote;
}

/** 第 1 局 567 一張失敗。 */
const R1: Row[] = [[1, 1, '123'], [1, 2, '239'], [1, 3, '348'], [1, 4, '480'], [1, 5, '567', '', '', 1]];
const R2: Row[] = [...R1, [2, 1, '6234'], [2, 2, '7234'], [2, 3, '8234'], [2, 4, '9234']];
/** 0:2，第 3 局第 4 次提議（隊長 4 家），尾家 5 家；0 家當過 2-5 的隊長，湖了 5 家。 */
const KEEP = (team: string): Row[] => [...R2, [2, 5, '0891', '', '', 1], [3, 1, '1234'], [3, 2, '2349'], [3, 3, '3241'], [3, 4, team]];
/** 2:1，第 4 局（要兩張失敗），尾家 6 家。 */
const R4: Row[] = [...R2, [2, 5, '1234', '', '', 0], [3, 1, '1234', '50', '', 0], [4, 1, '23489'], [4, 2, '31245']];
/** 0:2，第 2 局 0451 兩張失敗：0 家湖 1 家是好人 → 4、5 家一定是紅，而第 3 局第 3 次提議（隊長 3 家）之後只剩他們兩個派。 */
const NO_ONE_LEFT = (team: string): Row[] => [...R2, [2, 5, '0451', '', '', 2], [3, 1, '1239'], [3, 2, '2319'], [3, 3, team]];
/** 1:1，第 3 局第 2 次提議。 */
const EVEN: Row[] = [...R2, [2, 5, '1234', '', '', 0], [3, 1, '1239']];
/** S1 決賽：紅方 3、8、0、5，派西 9、梅林 2。1:1，第 3 局第 4 次提議 2469（全好），尾家 5 家是紅。 */
const FINAL: Row[] = [[1, 1, '169'], [1, 2, '267'], [1, 3, '378'], [1, 4, '246'], [1, 5, '156', '', '', 0], [2, 1, '1256'], [2, 2, '1567'], [2, 3, '1568'],
  [2, 4, '2690', '3', '6'], [2, 5, '0156', '', '', 2], [3, 1, '1479'], [3, 2, '2469'], [3, 3, '2369'], [3, 4, '2469']];
/** S1 第 6 集：紅方 4、0、9、5。0:2，第 3 局第 3 次提議 2678（全好），後面只剩 4 家和尾家 5 家（都是紅）。（2-4、3-1 的紀錄不全，沒寫。） */
const EP6: Row[] = [[1, 1, '169', '7'], [1, 2, '289'], [1, 3, '378'], [1, 4, '458'], [1, 5, '458', '', '', 1], [2, 1, '1267'], [2, 2, '1678'], [2, 3, '2789'],
  [2, 5, '1350', '', '', 2], [3, 2, '2789'], [3, 3, '2678']];

/** 第 1 局 158 一張失敗、第 2 局 1238 成功，0 家湖 3 家宣告好人；3 家在 3-1 整隊照派 1238，7 家是這一局的尾家。 */
const REUSE: Row[] = [[1, 1, '158', '234', '', 1], [2, 1, '1238', '45', '', 0], [3, 1, '1238']];
/** 第 2、3 局 2367 都成功，0 家湖 6 家、6 家湖 3 家都宣告好人；4-1 是 7 家派 12367。 */
const PASSED_TWICE: Row[] = [[1, 1, '158', '234', '', 2], [2, 1, '2367', '145', '', 0], [3, 1, '3490'], [3, 2, '4590'], [3, 3, '5490'], [3, 4, '2367', '145', '', 0], [4, 1, '12367']];

interface Spot { name: string; rows: readonly Row[]; seat: Seat; vote: boolean; why: TailFirstWhy }
const SPOTS: Spot[] = [
  { name: '保尾：尾家湖過是好人，這隊可疑 → 內黑留給尾家', rows: KEEP('4890'), seat: { me: '0', lakes: [[2, '0', '5', 'good']] }, vote: false, why: 'keepTail' },
  { name: '同一隊，尾家湖過是壞人 → 在隊上照正常票贊成', rows: KEEP('4890'), seat: { me: '0', lakes: [[2, '0', '5', 'evil']] }, vote: true, why: 'normalOn' },
  { name: '最後機會：否決就輪到確定是紅的尾家 → 外白', rows: KEEP('4231'), seat: { me: '0', lakes: [[2, '0', '5', 'evil']] }, vote: true, why: 'lastChance' },
  { name: '後面的隊長確定都是紅：等下去就是輸，這隊再可疑也讓它過', rows: NO_ONE_LEFT('3896'), seat: { me: '0', lakes: [[2, '0', '1', 'good']] }, vote: true, why: 'lastChance' },
  { name: '第 4 局問兩個紅：看不出兩個紅同車 → 外白放行', rows: [...R4, [4, 3, '41236'], [4, 4, '61234']], seat: { me: '0' }, vote: true, why: 'clear' },
  { name: '第 4 局：三個都可疑的人同車 → 外黑', rows: [...R4, [4, 3, '41236'], [4, 4, '56712']], seat: { me: '0' }, vote: false, why: 'notGood' },
  { name: '第 4 局：隊上湊不到兩個紅 → 有一個可疑的人也不內黑', rows: PASSED_TWICE, seat: { me: '2', lakes: [[2, '0', '6', 'good'], [3, '6', '3', 'good']] }, vote: true, why: 'normalOn' },
  { name: '整隊照派成功隊，但自己是這一局的尾家 → 不開外白，留給自己派', rows: REUSE, seat: { me: '7', lakes: [[2, '0', '3', 'good']] }, vote: false, why: 'ownTurn' },
  { name: '先算票：紅方還沒兩勝，場外沒有會來的白球 → 不內黑', rows: [...EVEN, [3, 2, '2368']], seat: { me: '3', lakes: [[2, '0', '5', 'good']] }, vote: true, why: 'idleOn' },
  { name: '紅方還沒兩勝，只有派西看得出這隊可疑（拇指 2、4 都在隊上） → 照正常票，不表態', rows: [...R4, [4, 3, '41267']], seat: { me: '1', role: 'percival', thumbs: '24' }, vote: true, why: 'asLoyal' },
  { name: 'S1 決賽 3-4：忠臣 6 家在隊上贊成', rows: FINAL, seat: { me: '6', lakes: [[2, '0', '9', 'good']] }, vote: true, why: 'normalOn' },
  { name: 'S1 決賽 3-4：派西 9 家在隊上贊成', rows: FINAL, seat: { me: '9', role: 'percival', thumbs: '28', lakes: [[2, '0', '9', 'good']] }, vote: true, why: 'calmOn' },
  { name: 'S1 第 6 集 3-3：忠臣 1 家在場外也要幫忙開白', rows: EP6, seat: { me: '1' }, vote: true, why: 'lastChance' },
  { name: 'S1 第 6 集 3-3：派西 2 家在隊上贊成', rows: EP6, seat: { me: '2', role: 'percival', thumbs: '70' }, vote: true, why: 'normalOn' },
];

describe('投票先看尾家：百科的四種情況', () => {
  it.each(SPOTS)('$name', ({ rows, seat, vote: want, why }) => {
    const o = game(rows, seat);
    expect(vote(o)).toBe(want);
    expect(tailFirstVote(DEFAULT_AGENT_TUNING, o)).toMatchObject({ vote: want, why });
  });

  it('換座位號碼，票不變', () => {
    for (const s of SPOTS) for (const turn of [3, 7]) expect(vote(game(s.rows, s.seat, turn)), `${s.name} 轉 ${turn}`).toBe(s.vote);
  });

  it('給人看的理由跟票一致，沒有機率', () => {
    for (const s of SPOTS) {
      const o = game(s.rows, s.seat);
      const { choice } = explainTeamVote(o, s.vote, agent(o)).plain!;
      expect(choice, s.name).toContain(`它投${s.vote ? '贊成' : '反對'}`);
      expect(choice, s.name).not.toMatch(s.vote ? /所以[^。，]*(反對|內黑|外黑)/ : /所以[^。，]*(贊成|內白|外白)/);
      expect(choice, s.name).not.toMatch(/%|機率|偏壞|門檻|估計/);
    }
  });

  it('鐵邏輯擋下的贊成：理由說是鐵邏輯，不說要贊成', () => {
    // 1:2，第 4 局第 4 次提議 31205：0 家湖 1 家是好人 → 5 家一定是紅。只有他一個紅湊不到兩張失敗，但藍方不贊成有鐵紅的隊（站長 12/05）。
    const o = game([[1, 1, '123', '', '', 0], [2, 1, '2341'], [2, 2, '3412'], [2, 3, '4051', '', '', 2], [3, 1, '5678'], [3, 2, '6789'], [3, 3, '7896'], [3, 4, '8967'],
      [3, 5, '9238', '', '', 1], [4, 1, '01236'], [4, 2, '12367'], [4, 3, '23671'], [4, 4, '31205']], { me: '0', lakes: [[2, '0', '1', 'good']] });
    expect(tailFirstVote(DEFAULT_AGENT_TUNING, o)?.vote).toBe(true);
    expect(vote(o)).toBe(false);
    const { choice } = explainTeamVote(o, false, agent(o)).plain!;
    expect(choice).toContain('鐵邏輯檢查');
    expect(choice).not.toMatch(/所以[^。，]*贊成/);
  });
});

describe('投票先看尾家：自己的派票、梅林、範圍', () => {
  it('自己這一局後面還會派隊 → 不開外白洗尾；沒有派票的同伴可以', () => {
    const lakes = [[2, '0', '3', 'good']] as const;
    expect(vote(game(REUSE, { me: '7', lakes }))).toBe(false); // 7 家是這一局的尾家
    expect(vote(game(REUSE, { me: '6', lakes }))).toBe(false); // 6 家是第 4 個派
    expect(vote(game(REUSE, { me: '9', lakes }))).toBe(true);
  });

  it('梅林跟同一個位置的忠臣投一樣；隊上有他看得到的紅就不開外白', () => {
    const rows: Row[] = [...R4, [4, 3, '41236'], [4, 4, '61234']];
    expect(vote(game(rows, { me: '9' }))).toBe(true);
    expect(vote(game(rows, { me: '9', role: 'merlin', sees: '580' }))).toBe(true);
    expect(vote(game(rows, { me: '9', role: 'merlin', sees: '680' }))).toBe(false);
  });

  it('紅方兩勝，後面的隊長梅林都看得到是紅 → 任務比隱藏重要，隊上沒有他看得到的紅就贊成', () => {
    const rows = NO_ONE_LEFT('3126');
    expect(vote(game(rows, { me: '9' }))).toBe(false); // 同一個位置的忠臣看不出來
    expect(vote(game(rows, { me: '9', role: 'merlin', sees: '458' }))).toBe(true);
    expect(vote(game(rows, { me: '9', role: 'merlin', sees: '578' }))).toBe(false); // 4 家還派得出好隊
    expect(vote(game(rows, { me: '9', role: 'merlin', sees: '456' }))).toBe(false); // 6 家在隊上
  });

  it('0:2 第 3 局在隊上：前面的提議要兩顆外白才過、常夾著紅方的票，不比等下去可靠就內黑；只剩尾家時差一點照正常票', () => {
    const all = (leader: string, rows: (team: string) => Row[]): TailFirstVerdict[] => {
      const rest = [...'123456789'].filter((x) => x !== leader);
      return rest.flatMap((a, i) => rest.slice(i + 1).map((b) => tailFirstVote(DEFAULT_AGENT_TUNING, game(rows(`${leader}${a}${b}0`), { me: '0', lakes: [[2, '0', '5', 'good']] }))!)).filter((v) => v.read !== null && v.read.go < 0.9);
    };
    const rush = (t: string): Row[] => [...KEEP(t).slice(0, -3), [3, 2, t]];
    for (const [leader, rows, edge] of [['2', rush, 0], ['4', KEEP, TAIL_FIRST.edgeKey]] as const) {
      const votes = all(leader, rows);
      expect(votes.length).toBeGreaterThan(10);
      for (const v of votes) expect([tailFirstEdge(v.read!), v.vote], v.why).toEqual([edge, v.read!.wait - v.read!.go < edge + 1e-9]);
    }
    // 8 人局的 4 人隊只要一顆外白；紅方還沒兩勝時差得多才內黑。
    const eight: Row[] = [[1, 1, '123', '', '', 1], [2, 1, '2345', '', '', 1], [3, 1, '3456'], [3, 2, '4567']];
    expect(tailFirstEdge(tailFirstRead(DEFAULT_AGENT_TUNING, game(eight, { me: '5' }, 0, 8))!)).toBe(TAIL_FIRST.edgeKey);
    expect(tailFirstEdge(tailFirstRead(DEFAULT_AGENT_TUNING, game([...EVEN, [3, 2, '2368']], { me: '3' }))!)).toBe(TAIL_FIRST.edge);
  });

  it('第 4 局 7 人以上要兩個紅，6 人以下一個就會失敗', () => {
    const six: Row[] = [[1, 1, '12', '', '', 0], [2, 1, '234', '', '', 1], [3, 1, '1356', '', '', 0], [4, 1, '412']];
    const need = (n: number): number | undefined => tailFirstRead(DEFAULT_AGENT_TUNING, game(six, { me: '1' }, 0, n))?.need;
    expect([need(6), need(7)]).toEqual([1, 2]);
  });

  it('只管第 3 局起、非強制、自己不是隊長的好人票', () => {
    const o = game(KEEP('4890'), { me: '0' });
    expect(tailFirstApplies(DEFAULT_AGENT_TUNING, o)).toBe(true);
    for (const over of [{ currentRound: 2 }, { failCount: 4 }, { currentLeader: o.myPlayerId }, { myTeam: 'evil' }, { redLoyalView: true }] as Partial<PlayerObservation>[]) {
      expect(tailFirstApplies(DEFAULT_AGENT_TUNING, { ...o, ...over })).toBe(false);
    }
  });

  it('開關：位元 1 在隊上、2 不在隊上，預設兩個都開', () => {
    const on = game(KEEP('4890'), { me: '0' });
    const off = game(KEEP('4238'), { me: '0' });
    const applies = (mode: number): boolean[] => [on, off].map((o) => tailFirstApplies({ tailFirstVote: mode }, o));
    expect([0, 1, 2, 3].map(applies)).toEqual([[false, false], [true, false], [false, true], [true, true]]);
    expect(DEFAULT_AGENT_TUNING.tailFirstVote).toBe(3);
    expect(parseTuningFlag('tailFirstVote')).toEqual({ tailFirstVote: 3 });
    expect(() => parseTuningFlag('tailFirstVote=4')).toThrow();
  });
});
