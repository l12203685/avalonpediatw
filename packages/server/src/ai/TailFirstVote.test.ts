/**
 * 投票先看尾家（TailFirstVote.ts；#678）。「S1」兩局是百科 wiki-156 的對局紀錄，其他局面是編的；全部走網站的正式路徑（HeuristicAgent.act）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { explainTeamVote } from './explain';
import { HeuristicAgent } from './HeuristicAgent';
import { AVALON_CONFIG } from '@avalon/shared';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { overridesForTable } from './humanProfile';
import { loyalVoteViewOf } from './RedR1Teammate';
import { forecastTeam84 } from './Round84';
import { TAIL_FIRST, tailFirstApplies, tailFirstDecide, tailFirstRead, tailFirstStyle, tailFirstVote, type TailFirstRead, type TailFirstWhy } from './TailFirstVote';
import type { PlayerObservation } from './types';
import { PERCIVAL_STANCE_OFF } from './PercivalStance';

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

/** 第 3 局、1:2 第 4 局在隊上也照比較投（位元 4、8，預設關）。 */
const R3_ON: Partial<AgentTuning> = { tailFirstVote: 15 };
const FULL: AgentTuning = { ...DEFAULT_AGENT_TUNING, ...R3_ON };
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

/** 1:2，第 1 局 145、第 2 局 6789 都兩張失敗，0 家湖 1 家是好人 → 4、5 家一定是紅；4-3 是 3 家派，後面只剩 4 家和尾家 5 家。 */
const ONLY_REDS_LEFT: Row[] = [[1, 5, '451', '', '', 2], [2, 1, '6123'], [2, 2, '6789', '', '', 2], [3, 1, '8123'], [3, 2, '9123'], [3, 3, '1230', '', '', 0], [4, 1, '12367'], [4, 2, '21389'], [4, 3, '31267']];

/** 2:2，第 5 局第 4 次提議（隊長 4 家），尾家 5 家在湖鏈上（0 湖 5、5 湖 1、1 湖 2 都是好人）；8 家兩次都在失敗的隊上。 */
const TRUST_TAIL = (team: string): Row[] => [[1, 1, '123'], [1, 2, '234'], [1, 3, '345'], [1, 4, '456'], [1, 5, '512', '', '', 0], [2, 1, '6712'], [2, 2, '7123'], [2, 3, '8123'], [2, 4, '9123'], [2, 5, '0678', '', '', 1],
  [3, 1, '1235'], [3, 2, '2135'], [3, 3, '3125'], [3, 4, '4125'], [3, 5, '5123', '', '', 0], [4, 1, '61235'], [4, 2, '71235'], [4, 3, '81235'], [4, 4, '91235'], [4, 5, '01689', '', '', 2],
  [5, 1, '12390'], [5, 2, '21370'], [5, 3, '31250'], [5, 4, team]];
const CHAIN: Seat['lakes'] = [[2, '0', '5', 'good'], [3, '5', '1', 'good'], [4, '1', '2', 'good']];

/** `r3on`：第 3 局在隊上，要開位元 4 才歸這裡管。 */
/** `over`：這一題的前提剛好在門檻邊上，照哪個讀法沒開的時候考。 */
interface Spot { name: string; rows: readonly Row[]; seat: Seat; vote: boolean; why: TailFirstWhy; r3on?: true; over?: Partial<AgentTuning> }
const tun = (s: Spot): Partial<AgentTuning> => ({ ...(s.r3on ? R3_ON : {}), ...s.over });
const SPOTS: Spot[] = [
  { name: '保尾：尾家湖過是好人，這隊可疑 → 內黑留給尾家', rows: KEEP('4890'), seat: { me: '0', lakes: [[2, '0', '5', 'good']] }, vote: false, why: 'keepTail', r3on: true },
  { name: '同一隊，尾家湖過是壞人 → 在隊上照正常票贊成', rows: KEEP('4890'), seat: { me: '0', lakes: [[2, '0', '5', 'evil']] }, vote: true, why: 'normalOn' },
  { name: '最後機會：否決就輪到確定是紅的尾家 → 外白', rows: KEEP('4231'), seat: { me: '0', lakes: [[2, '0', '5', 'evil']] }, vote: true, why: 'lastChance' },
  { name: '後面的隊長確定都是紅：等下去就是輸，這隊再可疑也讓它過', rows: NO_ONE_LEFT('3896'), seat: { me: '0', lakes: [[2, '0', '1', 'good']] }, vote: true, why: 'lastChance' },
  { name: '第 3 局在隊上，後面的隊長確定都是紅：不用開位元 4 也贊成', rows: NO_ONE_LEFT('3810'), seat: { me: '0', lakes: [[2, '0', '1', 'good']] }, vote: true, why: 'normalOn' },
  { name: '第 4 局問兩個紅：看不出兩個紅同車 → 外白放行', rows: [...R4, [4, 3, '41236'], [4, 4, '61234']], seat: { me: '0' }, vote: true, why: 'clear', over: { missionRole56: 0 } },
  { name: '第 4 局：三個都可疑的人同車 → 外黑', rows: [...R4, [4, 3, '41236'], [4, 4, '56712']], seat: { me: '0' }, vote: false, why: 'notGood' },
  { name: '第 4 局：隊上湊不到兩個紅 → 有一個可疑的人也不內黑', rows: PASSED_TWICE, seat: { me: '2', lakes: [[2, '0', '6', 'good'], [3, '6', '3', 'good']] }, vote: true, why: 'normalOn' },
  { name: '整隊照派成功隊，尾家可疑 → 洗尾，自己這一局後面還會派隊也一樣', rows: REUSE, seat: { me: '6', lakes: [[2, '0', '3', 'good']] }, vote: true, why: 'wash' },
  { name: '第 4 局：後面只剩確定是紅的兩家 → 一個紅湊不到兩張失敗也等不到更好的，外白', rows: ONLY_REDS_LEFT, seat: { me: '0', lakes: [[2, '0', '1', 'good']] }, vote: true, why: 'lastChance' },
  { name: '紅方還沒兩勝，只有派西看得出這隊可疑（拇指 2、4 都在隊上） → 照正常票，不表態', rows: [...R4, [4, 3, '41267']], seat: { me: '1', role: 'percival', thumbs: '24' }, vote: true, why: 'asLoyal' },
  { name: 'S1 決賽 3-4：忠臣 6 家在隊上贊成', rows: FINAL, seat: { me: '6', lakes: [[2, '0', '9', 'good']] }, vote: true, why: 'normalOn', r3on: true },
  { name: 'S1 決賽 3-4：派西 9 家在隊上贊成', rows: FINAL, seat: { me: '9', role: 'percival', thumbs: '28', lakes: [[2, '0', '9', 'good']] }, vote: true, why: 'normalOn', r3on: true },
  { name: 'S1 第 6 集 3-3：忠臣 1 家在場外也要幫忙開白', rows: EP6, seat: { me: '1' }, vote: true, why: 'lastChance' },
  { name: 'S1 第 6 集 3-3：派西 2 家在隊上贊成', rows: EP6, seat: { me: '2', role: 'percival', thumbs: '70' }, vote: true, why: 'normalOn', r3on: true },
];

describe('投票先看尾家：百科的四種情況', () => {
  it.each(SPOTS)('$name', (s) => {
    const { vote: want, why } = s;
    const o = game(s.rows, s.seat);
    expect(vote(o, tun(s))).toBe(want);
    expect(tailFirstApplies(DEFAULT_AGENT_TUNING, o)).toBe(!s.r3on);
    expect(tailFirstVote({ ...DEFAULT_AGENT_TUNING, ...tun(s) }, o)).toMatchObject({ vote: want, why });
  });

  it.each([['弱', 'weakHuman', false], ['中', 'avgHuman', false], ['強', 'strongHuman', false], ['練習房', 'avgHuman', true]] as const)(
    'S1 決賽 3-4（%s桌）：場外的忠臣 1 家開關鍵外白，洗掉可疑的尾家 5 家', (_n, type, practice) => {
      const table = overridesForTable(type, { practice });
      const o = game(FINAL, { me: '1', lakes: [[2, '0', '9', 'good']] });
      expect(tailFirstVote({ ...DEFAULT_AGENT_TUNING, ...table }, o)).toMatchObject({ vote: true, why: 'washBest' });
      expect(vote(o, table)).toBe(true);
      const { choice } = explainTeamVote(o, true, agent(o, table)).plain!;
      expect(choice).toContain('洗尾');
      expect(choice).not.toMatch(/%|機率|偏壞|門檻|估計/);
    });

  it.each([['弱', 'weakHuman', false], ['中', 'avgHuman', false], ['強', 'strongHuman', false], ['練習房', 'avgHuman', true]] as const)(
    '2:2、尾家可信（%s桌）：派西信不過這隊就內黑留給尾家，不因為預測尾家也會派錯而放行；同隊的忠臣、梅林也內黑', (_n, type, practice) => {
      const table = overridesForTable(type, { practice });
      const seat: Seat = { me: '1', role: 'percival', thumbs: '36', lakes: CHAIN };
      for (const team of ['41238', '41235', '41256', '41279']) expect(vote(game(TRUST_TAIL(team), seat), table), team).toBe(false);
      const o = game(TRUST_TAIL('41238'), seat);
      expect(tailFirstVote({ ...DEFAULT_AGENT_TUNING, ...table }, o)).toMatchObject({ vote: false, why: 'trustTail' });
      const { choice } = explainTeamVote(o, false, agent(o, table)).plain!;
      expect(choice).toContain('保尾');
      expect(choice).not.toMatch(/%|機率|機會|偏壞|門檻|估計/);
      expect(vote(game(TRUST_TAIL('41238'), { me: '2', lakes: CHAIN }), table)).toBe(false);
      expect(vote(game(TRUST_TAIL('41238'), { me: '3', role: 'merlin', sees: '678', lakes: CHAIN }), table)).toBe(false);
    });

  // 2026-12-24 照派只算一份（`evidenceOnce`）之後，機器人桌的派西也信得過尾家，和真人桌一樣保尾；三樣都照原本的讀法時走「幾乎一定失敗」那一條。票一樣。
  it.each([['預設', {}, 'trustTail'], ['站邊、照派打折、leaderReads、鐵讀法進後驗關著', { ...PERCIVAL_STANCE_OFF, evidenceOnce: 0, leaderReads: 0, ironReadBelief: 0, missionRole56: 0 }, 'lostNow']] as const)('2:2、尾家可信（機器人桌，%s）：這隊幾乎一定失敗時內黑留給尾家', (_n, ov, why) => {
    const seat: Seat = { me: '1', role: 'percival', thumbs: '36', lakes: CHAIN };
    const o = game(TRUST_TAIL('41238'), seat);
    // `leaderReads: 0`：要「尾家也派不出乾淨的隊」才走到這條理由；`leaderReads` 之後預測尾家（忠臣）派得出乾淨很多的隊，照樣內黑，理由換成等尾家比較好。
    expect(tailFirstVote({ ...DEFAULT_AGENT_TUNING, ...ov }, o)).toMatchObject({ vote: false, why });
    expect(vote(o, ov)).toBe(false);
    const { choice } = explainTeamVote(o, false, agent(o, ov)).plain!;
    expect(choice).toContain('留給尾家');
    expect(choice).not.toMatch(/%|機率|機會|偏壞|門檻|估計/);
  });

  it('換座位號碼，票不變', () => {
    for (const s of SPOTS) for (const turn of [3, 7]) expect(vote(game(s.rows, s.seat, turn), tun(s)), `${s.name} 轉 ${turn}`).toBe(s.vote);
  });

  it('給人看的理由跟票一致，沒有機率', () => {
    for (const s of SPOTS) {
      const o = game(s.rows, s.seat);
      const { choice } = explainTeamVote(o, s.vote, agent(o, tun(s))).plain!;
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
  /** 讀好的兩邊：放行、等下去、後面的隊長（座位：紅的機會／他派的隊不會失敗）。 */
  const read = (go: number, wait: number, later: readonly (readonly [string, number, number])[], over: Partial<TailFirstRead> = {}): TailFirstRead =>
    ({ need: 1, go, wait, value: go - wait, later: later.map(([id, red, safe]) => ({ id, red, safe })), best: go, key: false, only: false, decides: true, base: 4 / 9, ...over });
  const why = (seat: Partial<PlayerObservation>, r: TailFirstRead): TailFirstWhy => tailFirstDecide({ myPlayerId: 's1', myRole: 'loyal', proposedTeam: ['s6', 's7', 's8', 's9'], ...seat } as PlayerObservation, r).why;
  const ON = { proposedTeam: ['s1', 's7', 's8', 's9'] };

  it('下一個就是自己當尾家、或紅方兩勝時後面還輪得到自己 → 不開外白；其他時候照比較', () => {
    const last = read(0.7, 0.4, [['s1', 0, 0.4]]);
    const mid = read(0.7, 0.4, [['s2', 0.5, 0.3], ['s1', 0, 0.8], ['s3', 0.5, 0.3]]);
    expect([why({}, last), why({}, { ...mid, key: true }), why({}, mid)]).toEqual(['ownTurn', 'ownTurn', 'wash']);
  });

  it('尾家可信、派得出更可靠的隊 → 保尾，不因為中間的隊長可疑就外白；尾家可疑才洗', () => {
    const at = (red: number, safe: number): TailFirstRead => read(0.56, 0.31, [['s2', 1, 0], ['s3', 0.4, 0.5], ['s4', 0.4, 0.5], ['s5', red, safe]]);
    expect([why({}, at(0, 0.95)), why({}, at(0.6, 0.2))]).toEqual(['keepOut', 'wash']);
  });

  it('紅方還沒兩勝、否決就只剩尾家：這隊不必過半，接近最乾淨、比可疑的尾家可靠很多就洗；少一樣都不洗', () => {
    const at = (go: number, wait: number, red: number, best = go): TailFirstRead => read(go, wait, [['s5', red, wait]], { best });
    expect([at(0.2, 0.05, 0.8), at(0.2, 0.05, 0.3), at(0.2, 0.15, 0.8), at(0.2, 0.05, 0.8, 0.4)].map((r) => why({}, r))).toEqual(['washBest', 'normalOut', 'notGood', 'notGood']);
    expect(why({}, read(0.2, 0.05, [['s4', 0.8, 0.05], ['s5', 0.8, 0.05]]))).toBe('notGood'); // 前面還有別的隊長
  });

  it('派西：尾家是還分不出來的拇指時不急著洗；紅方兩勝就照比較投', () => {
    const r = read(0.85, 0.35, [['s5', 0.65, 0.35]]);
    const seat = { myRole: 'percival', knownWizards: ['s5', 's8'] } as const;
    expect([why(seat, r), why(seat, { ...r, key: true })]).toEqual(['thumbTail', 'wash']);
    // 站邊開著時問 `percivalStance`：分不出來才算，分得出來就照比較投（不再看尾家多紅）。
    expect((['none', 'A', 'B'] as const).map((stance) => why(seat, { ...r, stance }))).toEqual(['thumbTail', 'wash', 'wash']);
  });

  it('2:2、尾家可信、派西自己也在隊上：這隊多半會失敗、不接近最乾淨的隊就保尾；尾家信不過、隊夠好、差不多最乾淨時照正常票', () => {
    const r = read(0.3, 0.05, [['s5', 0, 0.05]], { key: true, best: 0.53, stance: 'A' });
    const seat = { ...ON, myRole: 'percival' } as const;
    expect([why(seat, r), why(seat, { ...r, best: 0.38 }), why(seat, { ...r, go: 0.55, best: 0.8 }), why(seat, { ...r, later: [{ id: 's5', red: 0.4, safe: 0.05 }] })])
      .toEqual(['trustTail', 'normalOn', 'normalOn', 'normalOn']);
  });

  it('紅方兩勝、尾家可信、這隊比我叫得出來最乾淨的隊差很多 → 內黑；少一樣都照正常票', () => {
    const at = (go: number, red: number, best: number, over: Partial<TailFirstRead> = {}, tail = 's5'): TailFirstRead => read(go, 0, [['s4', 0.5, 0], [tail, red, 0]], { best, key: true, ...over });
    expect(why(ON, at(0.05, 0.01, 0.45))).toBe('trustTail');
    const others = [at(0.05, 0.4, 0.45), at(0.4, 0.01, 0.45), at(0.95, 0.01, 0.95), at(0.05, 0.01, 0.45, { key: false }), at(0.05, 0, 0.09, {}, 's1')];
    expect(others.map((r) => why(ON, r))).toEqual(['lostNow', ...others.slice(1).map(() => 'normalOn')]);
  });

  it('紅方兩勝、這隊幾乎一定失敗：尾家不比平均可疑就內黑留給他；尾家可疑、或這隊還有一點把握，照正常票', () => {
    const at = (go: number, red: number): TailFirstRead => read(go, 0.01, [['s5', red, 0.01]], { best: 0.47, key: true });
    expect([at(0.001, 0.27), at(0.001, 0.6), at(0.2, 0.27)].map((r) => why(ON, r))).toEqual(['lostNow', 'normalOn', 'normalOn']);
  });

  it('先算票：這票改變不了結果時，要差得更明顯才內黑', () => {
    const at = (gain: number, decides: boolean): TailFirstRead => read(0.2, 0.2 + gain, [['s2', 0.5, 0.2], ['s3', 0.4, 0.4]], { decides });
    expect([at(0.17, true), at(0.17, false), at(0.25, false)].map((r) => why(ON, r))).toEqual(['suspect', 'idleOn', 'suspect']);
  });

  it('後面只剩確定是紅的隊長：等下去算輸', () => {
    const r = tailFirstRead(DEFAULT_AGENT_TUNING, game(ONLY_REDS_LEFT, { me: '0', lakes: [[2, '0', '1', 'good']] }))!;
    expect(r.later).toHaveLength(2);
    for (const l of r.later) expect(l.red).toBeCloseTo(1, 12);
    expect([r.wait, r.only]).toEqual([0, true]);
  });

  it('別的隊長會派的隊有快取：改到拿回去的隊、同一個陣列換了紀錄，都不影響下一次', () => {
    const o = game(KEEP('4890'), { me: '0' });
    const ask = (x: PlayerObservation): string[] => forecastTeam84(x, 's5', 4, bayesOptionsOf(DEFAULT_AGENT_TUNING));
    const want = [...ask(o)];
    ask(o).reverse();
    expect(ask(o)).toEqual(want);
    (o.voteHistory as unknown[]).splice(0, o.voteHistory.length - 1);
    expect(ask(o)).toEqual(ask(structuredClone(o)));
  });

  it('梅林跟同一個位置的忠臣投一樣；隊上有他看得到的紅就不開外白', () => {
    const rows: Row[] = [...R4, [4, 3, '41236'], [4, 4, '61234']];
    expect(vote(game(rows, { me: '9' }))).toBe(true);
    expect(vote(game(rows, { me: '9', role: 'merlin', sees: '580' }))).toBe(true);
    expect(vote(game(rows, { me: '9', role: 'merlin', sees: '680' }))).toBe(false);
  });

  it('紅方還沒兩勝，梅林在隊上：隊裡有兩個他看得到的紅，也跟同一個位置的忠臣投一樣（不單獨內黑）', () => {
    const teams = ['41267', '41268', '41256', '41289', '41250', '41270', '56712'];
    for (const team of teams) {
      const rows: Row[] = [...R4, [4, 3, team]];
      const loyal = vote(game(rows, { me: '1' }));
      const pairs = [...team].filter((c) => c !== '1').flatMap((a, i, t) => t.slice(i + 1).map((b) => a + b));
      for (const two of pairs) {
        const third = [...'34567890'].find((c) => !two.includes(c) && !team.includes(c))!;
        expect(vote(game(rows, { me: '1', role: 'merlin', sees: two + third })), `${team} 梅林看得到 ${two}`).toBe(loyal);
      }
    }
    expect(vote(game([...R4, [4, 3, '41267']], { me: '1' }))).toBe(true);
  });

  it('紅方還沒兩勝，忠臣要內黑：梅林自己看得出這隊湊不到兩個紅就照正常票贊成，看得到兩個紅就一起內黑', () => {
    const rows: Row[] = [...R4, [4, 3, '41568']];
    expect(vote(game(rows, { me: '1' }))).toBe(false);
    expect(vote(game(rows, { me: '1', role: 'merlin', sees: '790' }))).toBe(true);
    expect(vote(game(rows, { me: '1', role: 'merlin', sees: '568' }))).toBe(false);
  });

  it('紅方兩勝，後面的隊長梅林都看得到是紅 → 任務比隱藏重要，隊上沒有他看得到的紅就贊成', () => {
    const rows = NO_ONE_LEFT('3126');
    expect(vote(game(rows, { me: '9' }))).toBe(false); // 同一個位置的忠臣看不出來
    expect(vote(game(rows, { me: '9', role: 'merlin', sees: '458' }))).toBe(true);
    expect(vote(game(rows, { me: '9', role: 'merlin', sees: '578' }))).toBe(false); // 4 家還派得出好隊
    expect(vote(game(rows, { me: '9', role: 'merlin', sees: '456' }))).toBe(false); // 6 家在隊上
  });

  it('紅方兩勝時在隊上：同一個隊長、同一個可信的尾家，這隊差他派的隊一截才內黑，差不多照正常票', () => {
    const rest = [...'12356789'];
    const votes = rest.flatMap((a, i) => rest.slice(i + 1).map((b) => tailFirstVote(FULL, game(KEEP(`4${a}${b}0`), { me: '0', lakes: [[2, '0', '5', 'good']] }))!))
      .filter((v) => v.read !== null && v.read.go < TAIL_FIRST.clear);
    expect(new Set(votes.map((v) => v.vote)).size).toBe(2);
    for (const v of votes) expect(v.vote, v.why).toBe(v.read!.wait - v.read!.go < TAIL_FIRST.edgeKey);
  });

  it('第 4 局 7 人以上要兩個紅，6 人以下一個就會失敗', () => {
    const six: Row[] = [[1, 1, '12', '', '', 0], [2, 1, '234', '', '', 1], [3, 1, '1356', '', '', 0], [4, 1, '412']];
    const need = (n: number): number | undefined => tailFirstRead(DEFAULT_AGENT_TUNING, game(six, { me: '1' }, 0, n))?.need;
    expect([need(6), need(7)]).toEqual([1, 2]);
  });

  it('只管第 3 局起、非強制、自己不是隊長的好人票', () => {
    const o = game(KEEP('4238'), { me: '0' });
    expect(tailFirstApplies(DEFAULT_AGENT_TUNING, o)).toBe(true);
    for (const over of [{ currentRound: 2 }, { failCount: 4 }, { currentLeader: o.myPlayerId }, { myTeam: 'evil' }, { redLoyalView: true }] as Partial<PlayerObservation>[]) {
      expect(tailFirstApplies(DEFAULT_AGENT_TUNING, { ...o, ...over })).toBe(false);
    }
  });

  it('開關：位元 1 第 4 局起在隊上、2 不在隊上、4 第 3 局在隊上、8 紅方兩勝的第 4 局在隊上；預設 3', () => {
    const on = game([...R4, [4, 3, '41230']], { me: '0' });
    const off = game(KEEP('4238'), { me: '0' });
    const on3 = game(KEEP('4890'), { me: '0' });
    const applies = (mode: number): boolean[] => [on, off, on3].map((o) => tailFirstApplies({ tailFirstVote: mode }, o));
    expect([0, 1, 2, 3, 7].map(applies)).toEqual([[false, false, false], [true, false, false], [false, true, false], [true, true, false], [true, true, true]]);
    const on4 = { ...on, questResults: ['success', 'fail', 'fail'] } as PlayerObservation; // 1:2
    expect([0, 1, 3, 7, 11, 15].map((mode) => tailFirstApplies({ tailFirstVote: mode }, on4))).toEqual([false, false, false, false, true, true]);
    expect(vote(on4)).toBe(vote(on4, { tailFirstVote: 2 }));
    expect(DEFAULT_AGENT_TUNING.tailFirstVote).toBe(3);
    expect(parseTuningFlag('tailFirstVote')).toEqual({ tailFirstVote: 3 });
    expect(() => parseTuningFlag('tailFirstVote=16')).toThrow();
  });
});

describe('投票先看尾家：梅林、派西模仿的忠臣，讀紀錄的方法和真忠臣一樣', () => {
  const real = (o: PlayerObservation): PlayerObservation => ({ ...loyalVoteViewOf(o), publicLoyalView: false, loyalVoteView: undefined }) as PlayerObservation;

  it.each([['機器人桌', {}], ['真人桌', overridesForTable('avgHuman')], ['練習房', overridesForTable('avgHuman', { practice: true })]] as const)('%s：後驗每個世界都一樣', (_n, table) => {
    const opts = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...table });
    for (const s of SPOTS) {
      const o = game(s.rows, { me: s.seat.me, role: 'merlin', sees: '58', lakes: s.seat.lakes });
      const [a, b] = [bayesWorlds(real(o), opts), bayesWorlds(loyalVoteViewOf(o), opts)];
      expect(b.worlds, s.name).toEqual(a.worlds);
      a.wts.forEach((w, i) => expect(b.wts[i], s.name).toBeCloseTo(w, 12));
    }
  });

  it('只用公開紀錄：梅林看得到誰、派西的拇指是誰，都不影響他模仿的忠臣', () => {
    for (const s of SPOTS) {
      const views = [{ role: 'merlin', sees: '58' }, { role: 'merlin', sees: '467' }, { role: 'percival', thumbs: '24' }, { role: 'loyal' }] as const;
      const seen = views.map((v) => loyalVoteViewOf(game(s.rows, { me: s.seat.me, lakes: s.seat.lakes, ...v })));
      for (const v of seen) expect(JSON.stringify(v), s.name).toBe(JSON.stringify(seen[0]));
    }
  });

  it('紅方還沒兩勝：真忠臣照正常票贊成的隊，梅林不會因為模仿到舊讀法的忠臣而單獨內黑（真人桌、練習房）', () => {
    const rows: Row[] = [[1, 1, '123', '78'], [1, 2, '239', '4'], [1, 3, '348', '70'], [1, 4, '480', '9'], [1, 5, '567', '', '', 0], [2, 1, '6712', '5'], [2, 2, '7234', '68'],
      [2, 3, '8567', '4'], [2, 4, '9567', '38'], [2, 5, '0567', '', '', 1], [3, 1, '1567', '40'], [3, 2, '2567', '83'], [3, 3, '3567', '92', '', 0], [4, 1, '41567', '9'], [4, 2, '51267', '3'], [4, 3, '68274']];
    for (const practice of [false, true]) {
      const table = overridesForTable('avgHuman', { practice });
      expect(vote(game(rows, { me: '8' }), table)).toBe(true);
      expect(vote(game(rows, { me: '8', role: 'merlin', sees: '479' }), table)).toBe(true);
    }
  });
});

describe('投票先看尾家：騎士風格', () => {
  const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
  const read = (go: number, wait: number, over: Partial<TailFirstRead> = {}): TailFirstRead =>
    ({ need: 1, go, wait, value: go - wait, later: [{ id: 's4', red: 0.5, safe: wait }, { id: 's5', red: 0.6, safe: wait }], best: Math.max(go, wait), key: false, only: false, decides: true, base: 4 / 9, ...over });
  const decide = (on: boolean, r: TailFirstRead, over: Partial<AgentTuning>): string => {
    const v = tailFirstDecide({ myPlayerId: 's1', myRole: 'loyal', proposedTeam: [on ? 's1' : 's6', 's7', 's8', 's9'] } as PlayerObservation, r, tailFirstStyle(T(over), r.key));
    return `${v.vote ? '贊成' : '反對'} ${v.why}`;
  };

  it('沒有調（或寫成預設值）＝完全不變', () => {
    for (const key of [false, true]) {
      expect(tailFirstStyle(DEFAULT_AGENT_TUNING, key)).toMatchObject({ on: 0, off: 0 });
      expect(tailFirstStyle({}, key)).toMatchObject({ on: 0, off: 0 });
    }
  });

  it('在隊上：少內黑的風格要等下去好更多，常內黑的差一點就投；等下去沒有比較好就不內黑', () => {
    expect([{}, { goodBayesBad: 0.99 }].map((x) => decide(true, read(0.4, 0.6), x))).toEqual(['反對 suspect', '贊成 styleOn']);
    expect(decide(true, read(0.4, 0.8), { goodBayesBad: 0.99 })).toBe('反對 suspect');
    expect([{}, { goodBayesBad: 0.5 }].map((x) => decide(true, read(0.4, 0.5), x))).toEqual(['贊成 calmOn', '反對 suspect']);
    expect(decide(true, read(0.4, 0.4), { goodBayesBad: 0.5 })).toBe('贊成 normalOn');
    expect([{}, { goodBayesBadKey: 0.95 }].map((x) => decide(true, read(0.3, 0.5, { key: true }), x))).toEqual(['反對 suspect', '贊成 styleOn']);
  });

  it('在隊上：這隊幾乎一定失敗、或信得過尾家時，少內黑的風格也照樣內黑', () => {
    expect(decide(true, read(0.02, 0.2, { key: true }), { goodBayesBadKey: 0.95 })).toBe('反對 suspect');
    const tail = { key: true, best: 0.6, later: [{ id: 's5', red: 0.01, safe: 0.1 }] };
    expect(decide(true, read(0.1, 0.2, tail), { goodBayesBadKey: 0.95 })).toBe('反對 trustTail');
  });

  it('不在隊上：常放行的風格只要不比等下去差就外白，嚴格的要好更多；這隊自己不夠好都不外白', () => {
    expect([{}, { goodBayesGood: 0.5 }].map((x) => decide(false, read(0.6, 0.55), x))).toEqual(['反對 notGood', '贊成 wash']);
    expect(decide(false, read(0.6, 0.65), { goodBayesGood: 0.4 })).toBe('反對 notGood');
    expect(decide(false, read(0.45, 0.4), { goodBayesGood: 0.4 })).toBe('反對 notGood');
    expect([{}, { goodBayesGood: 0.95 }].map((x) => decide(false, read(0.7, 0.4), x))).toEqual(['贊成 wash', '反對 notGood']);
    expect([{}, { goodBayesGoodKey: 0.6 }].map((x) => decide(false, read(0.4, 0.38, { key: true }), x))).toEqual(['反對 notGood', '贊成 lastChance']);
  });

  it('公開邏輯證明會失敗的隊，什麼風格都反對', () => {
    const loose = { goodBayesGood: 0.4, goodBayesGoodKey: 0.5, goodBayesBad: 0.99, goodBayesBadKey: 0.99 };
    // 2 局 0451 兩張失敗、0 家湖 1 家是好人 → 4、5 家一定是紅；第 3 局派 4 家一張就失敗。
    const o = game(NO_ONE_LEFT('3416'), { me: '0', lakes: [[2, '0', '1', 'good']] });
    expect(tailFirstVote(T(loose), o)).toMatchObject({ vote: false, why: 'provFail' });
    expect(vote(o, loose)).toBe(false);
  });

  it('風格擋下內黑時，理由照實說是風格', () => {
    const rows: Row[] = [...R4, [4, 3, '41568']];
    const o = game(rows, { me: '1' });
    const r = tailFirstRead(DEFAULT_AGENT_TUNING, o)!;
    expect(tailFirstVote(DEFAULT_AGENT_TUNING, o)?.vote).toBe(false);
    expect(r.wait - r.go).toBeLessThan(0.34);
    const loose = { goodBayesBad: 0.99 };
    expect(tailFirstVote(T(loose), o)).toMatchObject({ vote: true, why: 'styleOn' });
    const { choice } = explainTeamVote(o, true, agent(o, loose)).plain!;
    expect(choice).toContain('風格');
    expect(choice).not.toMatch(/機率|機會|幾成|我|姆指/);
  });
});

describe('投票先看尾家：算票、梅林照自己看到的投', () => {
  it('第 4、5 局的隊都只差一顆以內：「改變不了結果」只有 10 人局第 3 局（位元 4）用得到', () => {
    const far: string[] = [];
    for (const [n, c] of Object.entries(AVALON_CONFIG)) c.questTeams.forEach((k, i) => { if (i >= 2 && k < Math.floor(Number(n) / 2)) far.push(`${n} 人第 ${i + 1} 局`); });
    expect(far).toEqual(['10 人第 3 局']);
  });

  it('騎士讓梅林有時照自己看到的投（merlinNormalVote < 1）：那幾票整張照舊規則', () => {
    let own = 0;
    for (const s of SPOTS.filter((x) => !x.r3on)) {
      const o = game(s.rows, { me: s.seat.me, role: 'merlin', sees: '580'.replace(s.seat.me, '4'), lakes: s.seat.lakes });
      if (!tailFirstApplies(DEFAULT_AGENT_TUNING, o)) continue;
      const t = { merlinNormalVote: 0 };
      if (!tailFirstApplies({ ...DEFAULT_AGENT_TUNING, ...t }, o)) own++;
      expect(vote(o, t), s.name).toBe(vote(o, { ...t, tailFirstVote: 0 }));
    }
    expect(own).toBeGreaterThan(5);
  });
});
