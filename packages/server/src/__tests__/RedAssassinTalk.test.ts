/**
 * 刺殺階段紅方討論（站長 2026-11-25，`src/ai/redAssassinTalk.ts`）：「/刺殺 N」的解析、只聽紅方隊友、最新一則算數、
 * 時間到刺自己的第一人選、訊息寫 N家／0家；自己網站（GameServer）上紅方全是機器人時照舊、有真人紅方時說看法並等指令。
 * 不連任何外部服務。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Player, Role, Room, VoteRecord } from '@avalon/shared';
import {
  ASSASSIN_ASK_TEXT, ASSASSIN_AUTO_STAB_MS, AssassinCommandWait, RED_TALK_NO_TIMER_WAIT_MS, RED_TALK_SAFETY_MARGIN_MS,
  DISCONNECT_STAB_NOTE, RED_TALK_SUBMIT_DELAY_MS, assassinAutoNotice, assassinAutoStabEnabled, assassinWaitDeadline, autoStabRuleText,
  autoStabText, disconnectStabText, humanAssassinAutoDeadline, parseAssassinCommand, pickShownSuggestion, redAssassinView, redTalkEnabled, redViewMessage, seatLabel,
  waitText,
} from '../ai/redAssassinTalk';
import { HeuristicAgent } from '../ai/HeuristicAgent';
import type { PlayerObservation } from '../ai/types';
import { GameServer } from '../socket/GameServer';
import { AiLearningCorpusService, setAiLearningCorpusForTest } from '../services/aiLearningCorpus';
import { assassinationPhase, humanRedSeats } from '../../scripts/signagePlayer';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setAiLearningCorpusForTest(null);
});

describe('parseAssassinCommand', () => {
  it.each([
    ['/刺殺 3', 3], ['/刺殺3', 3], ['／刺殺 3', 3], ['/刺殺 ３', 3], ['／刺殺３家', 3], [' /刺殺 7家 ', 7],
    ['/刺殺 0', 10], ['/刺殺 10', 10], ['/刺殺 １０', 10], ['/刺殺 0家', 10], ['/ 刺殺 9', 9], ['/刺殺　5', 5],
  ])('%s → %d', (text, seat) => {
    expect(parseAssassinCommand(text)).toBe(seat);
  });
  it.each(['刺殺 3', '/刺殺', '/刺殺 11', '/刺殺 3 7', '我覺得 /刺殺 3', '/刺殺 三', '/刺殺 -1', '/刺 3', ''])('不是指令：%s', (text) => {
    expect(parseAssassinCommand(text)).toBeNull();
  });
});

describe('seatLabel / redTalkEnabled', () => {
  it('第 10 位寫 0家', () => {
    expect(seatLabel(3)).toBe('3家');
    expect(seatLabel(10)).toBe('0家');
  });
  it('RED_ASSASSIN_TALK=off 關掉，預設開', () => {
    expect(redTalkEnabled({})).toBe(true);
    expect(redTalkEnabled({ RED_ASSASSIN_TALK: 'on' })).toBe(true);
    for (const v of ['off', 'OFF', 'false', '0', 'no']) expect(redTalkEnabled({ RED_ASSASSIN_TALK: v })).toBe(false);
  });
});

describe('AssassinCommandWait', () => {
  // 紅方 7、8、9、0家；刺客機器人坐 7家；第一人選 1家
  const make = (deadlineAt = 100_000): AssassinCommandWait => new AssassinCommandWait({
    mySeat: 7, redSeats: new Set([7, 8, 9, 10]), tableSeats: new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), fallbackSeat: 1, deadlineAt,
  });

  it('只聽紅方隊友：藍方、自己、格式不對的都不理', () => {
    const w = make();
    expect(w.onChat(2, '/刺殺 3', 0)).toBeNull();
    expect(w.onChat(7, '/刺殺 3', 0)).toBeNull();
    expect(w.onChat(8, '刺 3 吧', 0)).toBeNull();
    expect(w.pendingSeat).toBeNull();
    expect(w.poll(10_000)).toBeNull();
    expect(w.onChat(8, '/刺殺 3', 10_000)).toBeNull();
    expect(w.pendingSeat).toBe(3);
  });

  it('最新一則有效的指令算數，收到後等幾秒才刺', () => {
    const w = make();
    w.onChat(8, '/刺殺 3', 1000);
    w.onChat(10, '/刺殺 5家', 3000); // 0家的隊友改口
    expect(w.poll(3000 + RED_TALK_SUBMIT_DELAY_MS - 1)).toBeNull();
    const step = w.poll(3000 + RED_TALK_SUBMIT_DELAY_MS);
    expect(step).toEqual({ seat: 5, source: 'command', reply: '收到，刺殺 5家' });
    expect(w.done).toBe(true);
    expect(w.poll(999_999)).toBeNull();
    expect(w.onChat(8, '/刺殺 2', 999_999)).toBeNull();
  });

  it('不能刺紅方、桌上沒有的座位：回一句，不改目前的指令', () => {
    const w = make();
    w.onChat(8, '/刺殺 2', 0);
    expect(w.onChat(9, '/刺殺 0', 1000)).toBe('0家 是紅方，不能刺，請改選別人（/刺殺 座位號碼）。');
    expect(w.pendingSeat).toBe(2);
    const small = new AssassinCommandWait({ mySeat: 5, redSeats: new Set([4, 5]), tableSeats: new Set([1, 2, 3, 4, 5, 6, 7]), fallbackSeat: 1, deadlineAt: 1e9 });
    expect(small.onChat(4, '/刺殺 9', 0)).toBe('桌上沒有 9家，請重新輸入 /刺殺 座位號碼。');
    expect(small.pendingSeat).toBeNull();
  });

  it('時間到還沒收到指令：刺自己的第一人選並說一句', () => {
    const w = make(60_000);
    w.onChat(3, '/刺殺 4', 100); // 藍方的不算
    expect(w.poll(59_999)).toBeNull();
    expect(w.poll(60_000)).toEqual({
      seat: 1, source: 'timeout', reply: '沒有收到紅方隊友的 /刺殺 指令，時間到了，我照 AI 的建議刺 1家',
    });
  });

  it('時間到時有剛收到的指令：直接照指令刺', () => {
    const w = make(60_000);
    w.onChat(8, '/刺殺 6', 58_000);
    expect(w.poll(60_000)?.seat).toBe(6);
  });

  it('等多久：沒有倒數 5 分鐘；有倒數取較短的、不超過倒數', () => {
    expect(RED_TALK_NO_TIMER_WAIT_MS).toBe(300_000);
    expect(assassinWaitDeadline(1000, null)).toBe(1000 + 300_000);
    expect(assassinWaitDeadline(0, 180_000)).toBe(180_000 - RED_TALK_SAFETY_MARGIN_MS);
    expect(assassinWaitDeadline(0, 30_000)).toBe(15_000);
    expect(assassinWaitDeadline(0, 3_600_000)).toBe(300_000);
    expect(assassinWaitDeadline(0, 310_000)).toBe(290_000);
  });
});

describe('5 分鐘代刺的小工具', () => {
  it('waitText / assassinAutoNotice：N家、0家、分秒', () => {
    expect(waitText(300_000)).toBe('5 分鐘');
    expect(waitText(160_000)).toBe('2 分 40 秒');
    expect(waitText(15_000)).toBe('15 秒');
    expect(assassinAutoNotice(3, 300_000)).toBe('5 分鐘內沒有收到 /刺殺 指令，我就照 AI 的建議刺 3家。');
    expect(assassinAutoNotice(10, 160_000)).toBe('2 分 40 秒內沒有收到 /刺殺 指令，我就照 AI 的建議刺 0家。');
    expect(autoStabText(10)).toBe('系統: 刺客超過 5 分鐘未選擇，照 AI 建議刺殺 0家');
    expect(autoStabRuleText(null)).toBe('系統: 刺客 5 分鐘內沒有選擇刺殺對象，就照 AI 建議代刺。');
    expect(autoStabRuleText(2)).toBe('系統: 刺客 5 分鐘內沒有選擇刺殺對象，就照 AI 建議代刺（目前 AI 建議 2家）。');
  });

  it('humanAssassinAutoDeadline：平台倒數不長於 5 分鐘就照倒數（null），否則開始後 5 分鐘', () => {
    expect(humanAssassinAutoDeadline(1000, null)).toBe(1000 + ASSASSIN_AUTO_STAB_MS);
    expect(humanAssassinAutoDeadline(0, 600_000)).toBe(300_000);
    expect(humanAssassinAutoDeadline(0, 300_000)).toBeNull();
    expect(humanAssassinAutoDeadline(0, 180_000)).toBeNull();
  });

  it('pickShownSuggestion：票數最多；同票取最先說出的；不能刺的不算', () => {
    const ok = new Set(['p1', 'p2', 'p3', 'p4']);
    expect(pickShownSuggestion(['p2', 'p1', 'p1'], ok)).toBe('p1');
    expect(pickShownSuggestion(['p3', 'p2'], ok)).toBe('p3');
    expect(pickShownSuggestion(['p3', 'p2', 'p2', 'p3'], ok)).toBe('p3');
    expect(pickShownSuggestion(['p9', 'p9', 'p4'], ok)).toBe('p4');
    expect(pickShownSuggestion([], ok)).toBeNull();
    expect(pickShownSuggestion(['p9'], ok)).toBeNull();
  });

  it('ASSASSIN_AUTO_STAB=off 關掉，預設開', () => {
    expect(assassinAutoStabEnabled({})).toBe(true);
    expect(assassinAutoStabEnabled({ ASSASSIN_AUTO_STAB: 'off' })).toBe(false);
  });
});

// ── 一局 10 人：紅方 7 刺客、8 莫甘娜、9 莫德雷德、10 奧伯倫；梅林 1、派西 2 ──────────────────
const IDS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10'];
const ROLES: Role[] = ['merlin', 'percival', 'loyal', 'loyal', 'loyal', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'];
const REDS = ['p7', 'p8', 'p9', 'p10'];
const allYes = (except: string[] = []): Record<string, boolean> => Object.fromEntries(IDS.map((id) => [id, !except.includes(id)]));
const VOTES: VoteRecord[] = [
  { round: 1, attempt: 1, leader: 'p1', team: ['p1', 'p3', 'p4'], approved: true, votes: allYes(['p8']) },
  { round: 2, attempt: 1, leader: 'p2', team: ['p2', 'p7', 'p5', 'p6'], approved: false, votes: allYes(['p1', 'p3', 'p4', 'p5', 'p6', 'p9']) },
  { round: 2, attempt: 2, leader: 'p3', team: ['p3', 'p1', 'p4', 'p5'], approved: true, votes: allYes() },
  { round: 3, attempt: 1, leader: 'p4', team: ['p4', 'p8', 'p10', 'p3'], approved: false, votes: allYes(['p1', 'p3', 'p5', 'p6']) },
  { round: 3, attempt: 2, leader: 'p5', team: ['p5', 'p1', 'p3', 'p6'], approved: true, votes: allYes() },
];
const QUESTS = [
  { round: 1, team: ['p1', 'p3', 'p4'], result: 'success' as const, failCount: 0 },
  { round: 2, team: ['p3', 'p1', 'p4', 'p5'], result: 'success' as const, failCount: 0 },
  { round: 3, team: ['p5', 'p1', 'p3', 'p6'], result: 'success' as const, failCount: 0 },
];

function obsFor(me: string): PlayerObservation {
  return {
    myPlayerId: me, myRole: ROLES[IDS.indexOf(me)], myTeam: 'evil', playerCount: 10, allPlayerIds: IDS,
    knownEvils: REDS.filter((id) => id !== me), allEvilIds: REDS,
    allEvilRoles: Object.fromEntries(REDS.map((id) => [id, ROLES[IDS.indexOf(id)]])),
    currentRound: 4, currentLeader: 'p6', failCount: 0, questResults: ['success', 'success', 'success'], gamePhase: 'assassination',
    voteHistory: VOTES, questHistory: QUESTS, proposedTeam: [], lakeHistory: [], myLakeResults: [], evilCount: 4, lobbyRoles: ROLES,
  };
}
const seatOf = (id: string): number => IDS.indexOf(id) + 1;

describe('redAssassinView / redViewMessage', () => {
  it('任何紅方角色都說：第一人選＝刺客會刺的人、第二人選、1–3 個理由，座位寫 N家', () => {
    for (const me of REDS) {
      const agent = new HeuristicAgent(me);
      const view = redAssassinView(agent, obsFor(me), seatOf)!;
      expect(view).not.toBeNull();
      expect(REDS).not.toContain(view.pick);
      expect(view.second).not.toBeNull();
      expect(view.second).not.toBe(view.pick);
      expect(view.reasons.length).toBeGreaterThanOrEqual(1);
      expect(view.reasons.length).toBeLessThanOrEqual(3);
      const msg = redViewMessage(view, seatOf);
      expect(msg).toMatch(/^我覺得梅林是 [0-9]家（第二人選 [0-9]家）：.+。$/);
      expect(msg).not.toMatch(/10家|S\d/);
    }
    // 刺客自己的第一人選和它真的會刺的人一樣
    const assassinObs = obsFor('p7');
    const act = new HeuristicAgent('p7').act(assassinObs);
    expect(redAssassinView(new HeuristicAgent('p7'), assassinObs, seatOf)!.pick).toBe(act.type === 'assassinate' ? act.targetId : '');
  });

  it('第 10 位寫 0家', () => {
    expect(redViewMessage({ pick: 'p10', second: 'p3', reasons: ['0家 當隊長派的 1 隊都沒有梅林看得到的紅'] }, seatOf))
      .toBe('我覺得梅林是 0家（第二人選 3家）：0家 當隊長派的 1 隊都沒有梅林看得到的紅。');
  });
});

describe('練習台補位：刺殺階段與真人紅方', () => {
  it('三個任務成功、還沒結束 = 刺殺階段', () => {
    expect(assassinationPhase({ gaming: true, status: '刺殺', missions: [true, false, true, true] })).toBe(true);
    expect(assassinationPhase({ gaming: true, status: '派票', missions: [true, true] })).toBe(false);
    expect(assassinationPhase({ gaming: true, status: '遊戲結束', missions: [true, true, true] })).toBe(false);
  });
  it('真人紅方：練習台內建機器人、百科AI、自己都不算', () => {
    const u = (set: number, name: string, is_robot = false) => ({ set, name, is_robot }) as never;
    const s = { myself: { set: 7 }, users: [u(7, '百科AI_0'), u(8, '甲'), u(9, '百科AI_21'), u(10, '機器人', true), u(1, '乙')] } as never;
    expect(humanRedSeats(s, [7, 8, 9, 10])).toEqual([8]);
    expect(humanRedSeats(s, [7, 9, 10])).toEqual([]);
  });
});

// ── 自己網站：GameServer 的刺殺階段 ─────────────────────────────────────────────────────
function serverWith(humans: string[], timerMs: number | null = 180_000, opts: { practice?: boolean; timerLeftMs?: number } = {}) {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const players: Record<string, Player> = Object.fromEntries(IDS.map((id, i) => [id, {
    id, name: `名${i + 1}`, role: ROLES[i], team: REDS.includes(id) ? 'evil' : 'good', status: 'active', createdAt: 0, isBot: !humans.includes(id),
  } as Player]));
  const room = {
    id: 'r1', state: 'discussion', players, currentRound: 4, questTeam: [], questResults: ['success', 'success', 'success'],
    failCount: 0, voteHistory: VOTES, questHistory: QUESTS, votes: {},
  } as unknown as Room;
  const makeEngine = () => ({
    getCurrentLeaderId: () => 'p6',
    getAssassinationTimeoutMs: () => timerMs,
    // 部署還原後：平台倒數只剩存檔時剩下的時間（沒給就跟沒有這個方法一樣，用整段倒數）
    ...(opts.timerLeftMs !== undefined ? { getTimerRemainingMs: () => opts.timerLeftMs } : {}),
    submitAssassination: vi.fn((_a: string, t: string) => {
      if (room.state !== 'discussion') throw new Error('not discussion');
      if (players[t].team === 'evil') throw new Error('red');
      room.state = 'ended';
      room.assassinTargetId = t;
    }),
  });
  const engine = makeEngine();
  const gameEngines = new Map<string, unknown>([['r1', engine]]);
  const chat: { playerId: string; message: string }[] = [];
  const io = { to: () => ({ emit: (_e: string, m: { playerId: string; message: string }) => chat.push({ playerId: m.playerId, message: m.message }) }) };
  const server = Object.create(GameServer.prototype) as GameServer;
  const onGameEnded = vi.fn();
  Object.assign(server, {
    io,
    roomManager: { getRoom: () => room },
    gameEngines,
    botAgents: new Map(IDS.filter((id) => !humans.includes(id)).map((id) => [id, new HeuristicAgent(id)])),
    botDelayScale: 0,
    redTalkWaitScale: 1,
    redTalk: new Map(),
    isPracticeRoom: () => opts.practice === true,
    broadcastRoomState: vi.fn(),
    commitPracticeTrace: vi.fn(),
    // 準備好、還沒記下的決策 → 算理由的函式（GameServer 的欄位；Object.create 不跑欄位初始化，這裡補上）
    practiceExplainPending: new WeakMap(),
    botKnights: new Map(),
    onGameEnded,
  });
  const s = server as unknown as { scheduleBotActions(id: string): void; handleChatMessage(sock: unknown, roomId: string, msg: string): void };
  const say = (playerId: string, msg: string): void => s.handleChatMessage({ id: `sock-${playerId}-${Math.random()}`, data: { playerId }, emit: vi.fn() }, 'r1', msg);
  /** 換掉 engine（斷線重連、engine 重建）但房間還在刺殺階段；不重新排機器人。 */
  const swapEngine = () => { const e = makeEngine(); gameEngines.set('r1', e); return e; };
  return { server, room, engine, chat, onGameEnded, schedule: () => s.scheduleBotActions('r1'), say, swapEngine };
}
const seatIn = (msg: string, re: RegExp): string => { const n = Number(re.exec(msg)![1]); return IDS[(n || 10) - 1]; };
const botLines = (chat: { playerId: string; message: string }[]) => chat.filter((c) => c.playerId !== 'system' && IDS.includes(c.playerId) && !c.message.startsWith('/'));

describe('GameServer 刺殺階段紅方討論', () => {
  it('紅方全是機器人：照舊直接刺，不說話、不等', async () => {
    const t = serverWith(['p1', 'p3']); // 真人都是藍方
    t.schedule();
    await vi.advanceTimersByTimeAsync(10);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.engine.submitAssassination.mock.calls[0][0]).toBe('p7');
    expect(botLines(t.chat)).toEqual([]);
  });

  it('紅方有真人、刺客是機器人：每個紅方機器人說看法、刺客請隊友下指令，照紅方隊友最新的 /刺殺 刺', async () => {
    const t = serverWith(['p8', 'p2']); // 莫甘娜與派西是真人
    t.schedule();
    await vi.advanceTimersByTimeAsync(10);
    const lines = botLines(t.chat);
    expect(lines.filter((c) => c.message.startsWith('我覺得梅林是')).map((c) => c.playerId)).toEqual(['p7', 'p9', 'p10']);
    expect(lines.at(-2)).toEqual({ playerId: 'p7', message: ASSASSIN_ASK_TEXT });
    expect(lines.at(-1)?.message).toMatch(/^2 分 40 秒內沒有收到 \/刺殺 指令，我就照 AI 的建議刺 [0-9]家。$/);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    // 再排一次（畫面更新時常會這樣）也不會重說或自己刺
    t.schedule();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(botLines(t.chat)).toHaveLength(lines.length);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    t.say('p2', '/刺殺 4'); // 藍方：不理
    t.say('p8', '/刺殺 9'); // 紅方：回一句
    expect(botLines(t.chat).at(-1)?.message).toBe('9家 是紅方，不能刺，請改選別人（/刺殺 座位號碼）。');
    await vi.advanceTimersByTimeAsync(1100);
    t.say('p8', '／刺殺 ３');
    await vi.advanceTimersByTimeAsync(2000);
    t.say('p8', '/刺殺 5家'); // 改口
    await vi.advanceTimersByTimeAsync(RED_TALK_SUBMIT_DELAY_MS + 1000);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.engine.submitAssassination).toHaveBeenCalledWith('p7', 'p5');
    expect(t.chat.some((c) => c.playerId === 'p7' && c.message === '收到，刺殺 5家')).toBe(true);
    expect(t.chat.some((c) => c.playerId === 'system' && c.message === '系統: 7 刺殺 5')).toBe(true);
    expect(t.onGameEnded).toHaveBeenCalledTimes(1);
  });

  it('有更短的刺殺倒數：照倒數（倒數結束前留安全時間）刺聊天裡講過的那一家', async () => {
    const t = serverWith(['p9'], 180_000);
    t.schedule();
    await vi.advanceTimersByTimeAsync(10);
    const view = botLines(t.chat).find((c) => c.playerId === 'p7' && c.message.startsWith('我覺得梅林是'))!;
    const pick = seatIn(view.message, /^我覺得梅林是 (\d)家/);
    // 請隊友下指令後緊接一句：多久內沒指令就照 AI 建議刺哪一家（倒數 3 分鐘 → 2 分 40 秒）
    const notice = botLines(t.chat).at(-1)!;
    expect(notice).toEqual({ playerId: 'p7', message: assassinAutoNotice(IDS.indexOf(pick) + 1, 180_000 - RED_TALK_SAFETY_MARGIN_MS) });
    expect(notice.message).toMatch(/^2 分 40 秒內沒有收到 \/刺殺 指令，我就照 AI 的建議刺 [0-9]家。$/);
    await vi.advanceTimersByTimeAsync(180_000 - RED_TALK_SAFETY_MARGIN_MS - 2000);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.engine.submitAssassination).toHaveBeenCalledWith('p7', pick);
    expect(t.chat.some((c) => c.playerId === 'p7' && c.message.startsWith('沒有收到紅方隊友的 /刺殺 指令'))).toBe(true);
  });

  it('沒有倒數的房間：等滿 5 分鐘，刺聊天裡顯示過的建議', async () => {
    const t = serverWith(['p9'], null);
    t.schedule();
    await vi.advanceTimersByTimeAsync(10);
    const lines = botLines(t.chat);
    expect(lines.at(-2)).toEqual({ playerId: 'p7', message: ASSASSIN_ASK_TEXT });
    const notice = lines.at(-1)!;
    expect(notice.playerId).toBe('p7');
    expect(notice.message).toMatch(/^5 分鐘內沒有收到 \/刺殺 指令，我就照 AI 的建議刺 [0-9]家。$/);
    const shown = seatIn(notice.message, /刺 (\d)家。$/);
    // 機器人自己的看法和緊接那句講的是同一家
    expect(lines.find((c) => c.playerId === 'p7' && c.message.startsWith('我覺得梅林是'))!.message).toContain(`我覺得梅林是 ${seatLabel(IDS.indexOf(shown) + 1)}`);
    await vi.advanceTimersByTimeAsync(300_000 - 2000);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.engine.submitAssassination).toHaveBeenCalledWith('p7', shown);
    expect(t.chat.some((c) => c.playerId === 'p7' && c.message === `沒有收到紅方隊友的 /刺殺 指令，時間到了，我照 AI 的建議刺 ${seatLabel(IDS.indexOf(shown) + 1)}`)).toBe(true);
  });

  it('engine 被換掉（等指令的計時器停了）：期限一到，看門狗用新的 engine 刺聊天裡顯示過的建議', async () => {
    const t = serverWith(['p9'], null);
    t.schedule();
    await vi.advanceTimersByTimeAsync(10);
    const shown = seatIn(botLines(t.chat).at(-1)!.message, /刺 (\d)家。$/);
    const fresh = t.swapEngine();
    await vi.advanceTimersByTimeAsync(5000); // pollRedTalk 看到 engine 不同就停了
    await vi.advanceTimersByTimeAsync(300_000);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    expect(fresh.submitAssassination).toHaveBeenCalledTimes(1);
    expect(fresh.submitAssassination).toHaveBeenCalledWith('p7', shown);
    expect(t.room.state).toBe('ended');
    expect(t.chat.some((c) => c.playerId === 'system' && c.message === `系統: 7 刺殺 ${IDS.indexOf(shown) + 1 === 10 ? 0 : IDS.indexOf(shown) + 1}`)).toBe(true);
    expect(t.onGameEnded).toHaveBeenCalledTimes(1);
  });

  it('平台倒數只剩一點（部署還原後）：等的時間照剩下的倒數算，不會超過', async () => {
    const t = serverWith(['p8'], 360_000, { timerLeftMs: 60_000 });
    t.schedule();
    await vi.advanceTimersByTimeAsync(10);
    const notice = botLines(t.chat).at(-1)!.message;
    expect(notice).toMatch(/^40 秒內沒有收到 \/刺殺 指令，我就照 AI 的建議刺 [0-9]家。$/);
    await vi.advanceTimersByTimeAsync(39_000);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.engine.submitAssassination).toHaveBeenCalledWith('p7', seatIn(notice, /刺 (\d)家。$/));
  });

  it('真人是刺客、有 3 分鐘倒數（不長於 5 分鐘）：照原本倒數處理，紅方機器人只說看法，不另外代刺', async () => {
    const t = serverWith(['p7']);
    t.schedule();
    await vi.advanceTimersByTimeAsync(RED_TALK_NO_TIMER_WAIT_MS + 5000);
    expect(botLines(t.chat).map((c) => c.playerId)).toEqual(['p8', 'p9', 'p10']);
    expect(botLines(t.chat).every((c) => c.message.startsWith('我覺得梅林是'))).toBe(true);
    expect(t.chat.some((c) => c.playerId === 'system')).toBe(false);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
  });

  it('RED_ASSASSIN_TALK=off：有真人紅方也照舊直接刺', async () => {
    vi.stubEnv('RED_ASSASSIN_TALK', 'off');
    try {
      const t = serverWith(['p8']);
      t.schedule();
      await vi.advanceTimersByTimeAsync(10);
      expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
      expect(botLines(t.chat)).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('GameServer 真人刺客 5 分鐘沒選：照 AI 建議代刺', () => {
  const lineSeat = (m: string): string => seatIn(m, /^我覺得梅林是 (\d)家/);

  it('沒有倒數：5 分鐘到，照紅方機器人在聊天說過的人選代刺，聊天有說明', async () => {
    const t = serverWith(['p7'], null);
    t.schedule();
    await vi.advanceTimersByTimeAsync(10);
    const views = botLines(t.chat).filter((c) => c.message.startsWith('我覺得梅林是'));
    expect(views.map((c) => c.playerId)).toEqual(['p8', 'p9', 'p10']);
    const expected = pickShownSuggestion(views.map((c) => lineSeat(c.message)), new Set(IDS.filter((id) => !REDS.includes(id))))!;
    const seat = IDS.indexOf(expected) + 1;
    expect(t.chat.filter((c) => c.playerId === 'system').map((c) => c.message)).toEqual([autoStabRuleText(seat)]);
    await vi.advanceTimersByTimeAsync(ASSASSIN_AUTO_STAB_MS - 1000);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.engine.submitAssassination).toHaveBeenCalledWith('p7', expected);
    const sys = t.chat.filter((c) => c.playerId === 'system').map((c) => c.message);
    expect(sys.slice(1)).toEqual([autoStabText(seat), `系統: 7 刺殺 ${seat === 10 ? 0 : seat}`]);
    expect(sys[1]).toMatch(/^系統: 刺客超過 5 分鐘未選擇，照 AI 建議刺殺 [0-9]家$/);
    expect(t.onGameEnded).toHaveBeenCalledTimes(1);
  });

  it('真人在 5 分鐘內自己刺了：不代刺', async () => {
    const t = serverWith(['p7'], null);
    t.schedule();
    await vi.advanceTimersByTimeAsync(60_000);
    t.engine.submitAssassination('p7', 'p3'); // 真人自己選（按鈕；這裡直接呼叫 engine）
    await vi.advanceTimersByTimeAsync(ASSASSIN_AUTO_STAB_MS);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.chat.some((c) => c.message.startsWith('系統: 刺客超過'))).toBe(false);
  });

  it('紅方沒有機器人說過看法：用刺客座位的視角算，先在聊天顯示建議和理由再代刺', async () => {
    const t = serverWith(['p7', 'p8', 'p9', 'p10'], null);
    t.schedule();
    await vi.advanceTimersByTimeAsync(10);
    expect(botLines(t.chat)).toEqual([]);
    expect(t.chat.filter((c) => c.playerId === 'system').map((c) => c.message)).toEqual([autoStabRuleText(null)]);
    await vi.advanceTimersByTimeAsync(ASSASSIN_AUTO_STAB_MS + 10);
    const sys = t.chat.filter((c) => c.playerId === 'system').map((c) => c.message);
    expect(sys[1]).toMatch(/^系統: AI 建議刺殺 [0-9]家（第二人選 [0-9]家）：.+。$/);
    const suggested = seatIn(sys[1], /^系統: AI 建議刺殺 (\d)家/);
    expect(REDS).not.toContain(suggested);
    expect(sys[2]).toBe(autoStabText(IDS.indexOf(suggested) + 1));
    expect(t.engine.submitAssassination).toHaveBeenCalledWith('p7', suggested);
  });

  it('平台倒數比 5 分鐘長：5 分鐘就代刺', async () => {
    const t = serverWith(['p7'], 600_000);
    t.schedule();
    await vi.advanceTimersByTimeAsync(ASSASSIN_AUTO_STAB_MS + 10);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
  });

  it('部署還原後平台倒數只剩不到 5 分鐘：照剩下的倒數處理，不排代刺、不講 5 分鐘的規則', async () => {
    const t = serverWith(['p7'], 360_000, { timerLeftMs: 120_000 });
    t.schedule();
    await vi.advanceTimersByTimeAsync(ASSASSIN_AUTO_STAB_MS + 10_000);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    expect(t.chat.some((c) => c.playerId === 'system')).toBe(false);
  });

  it('engine 被換掉：同一間房還在刺殺階段，期限一到用新的 engine 代刺（不會因為再排一次就重算期限）', async () => {
    const t = serverWith(['p7'], null);
    t.schedule();
    await vi.advanceTimersByTimeAsync(120_000);
    const fresh = t.swapEngine();
    t.schedule(); // 換 engine 後再排一次：紅方機器人重講看法，但期限照第一次算
    await vi.advanceTimersByTimeAsync(ASSASSIN_AUTO_STAB_MS - 120_000 + 10);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    expect(fresh.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.room.state).toBe('ended');
    expect(t.chat.filter((c) => c.message.startsWith('系統: 刺客超過'))).toHaveLength(1);
  });

  it('練習房：照 practice trace 記一筆，來源是自動代刺（source: auto），不是玩家的決定', async () => {
    const t = serverWith(['p7'], null, { practice: true });
    const commit = (t.server as unknown as { commitPracticeTrace: ReturnType<typeof vi.fn> }).commitPracticeTrace;
    t.schedule();
    await vi.advanceTimersByTimeAsync(ASSASSIN_AUTO_STAB_MS + 10);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    const entry = commit.mock.calls.map((c) => c[1]).find((e) => e && e.kind === 'assassinate');
    expect(entry).toMatchObject({ kind: 'assassinate', botSeat: 7, botRole: 'assassin', source: 'auto' });
    // 理由改在空檔算（practiceExplains）：記下時理由還是空的，這裡照佇列的做法補上（commitPracticeTrace 是 mock，不會排進佇列）。
    const pending = (t.server as unknown as { practiceExplainPending: WeakMap<object, { fill: () => object }> }).practiceExplainPending.get(entry);
    expect(pending).toBeDefined();
    Object.assign(entry, pending!.fill());
    expect(entry.reason).toContain('自動代刺');
    // 白話理由（局後回顧預設顯示這個）也要標明是自動代刺
    expect(entry.plain?.choice).toContain('自動代刺');
    expect(entry.detail.target).toBe(IDS.indexOf(t.engine.submitAssassination.mock.calls[0][1]) + 1);
  });

  it('ASSASSIN_AUTO_STAB=off：真人刺客不代刺', async () => {
    vi.stubEnv('ASSASSIN_AUTO_STAB', 'off');
    try {
      const t = serverWith(['p7'], null);
      t.schedule();
      await vi.advanceTimersByTimeAsync(ASSASSIN_AUTO_STAB_MS + 10_000);
      expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('GameServer 真人刺客斷線 3 秒：伺服器隨機刺一個藍方（行為不變），標記成不是玩家的決定', () => {
  type Disc = { autoStabForDisconnected(roomId: string, r: Room, engine: unknown, playerId: string): void; autoStabbedRooms?: Set<string> };

  it('disconnectStabText：N家／0家，帶「斷線自動刺殺，不是玩家自己的決定」', () => {
    expect(DISCONNECT_STAB_NOTE).toBe('斷線自動刺殺，不是玩家自己的決定');
    expect(disconnectStabText(3)).toBe('系統: 刺客斷線，伺服器隨機刺殺 3家（斷線自動刺殺，不是玩家自己的決定）');
    expect(disconnectStabText(10)).toBe('系統: 刺客斷線，伺服器隨機刺殺 0家（斷線自動刺殺，不是玩家自己的決定）');
  });

  it('隨機刺一個藍方；局結束前標記這間房（學習語料不記成真人的刺殺決定）；聊天先講明是斷線自動刺殺，再照舊「系統: A 刺殺 T」', () => {
    const t = serverWith(['p7'], null);
    const s = t.server as unknown as Disc;
    let markedAtEnd: boolean | undefined;
    t.onGameEnded.mockImplementation(() => { markedAtEnd = s.autoStabbedRooms?.has('r1'); });
    vi.spyOn(Math, 'random').mockReturnValue(0.4); // 藍方 p1..p6 第 3 個 = p3
    s.autoStabForDisconnected('r1', t.room, t.engine, 'p7');
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.engine.submitAssassination).toHaveBeenCalledWith('p7', 'p3');
    expect(t.onGameEnded).toHaveBeenCalledTimes(1);
    expect(markedAtEnd).toBe(true);
    expect(t.chat.filter((c) => c.playerId === 'system').map((c) => c.message)).toEqual([
      disconnectStabText(3),
      '系統: 7 刺殺 3',
    ]);
  });

  it('斷線的不是刺客：不刺、不標記', () => {
    const t = serverWith(['p7', 'p8'], null);
    const s = t.server as unknown as Disc;
    s.autoStabForDisconnected('r1', t.room, t.engine, 'p8');
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    expect(s.autoStabbedRooms?.has('r1') ?? false).toBe(false);
    expect(t.chat).toEqual([]);
  });

  it('刺不成（狀態已變）：丟錯給呼叫端（照舊吞掉），不標記、不講斷線自動刺殺', () => {
    const t = serverWith(['p7'], null);
    const s = t.server as unknown as Disc;
    t.room.state = 'ended' as Room['state'];
    expect(() => s.autoStabForDisconnected('r1', t.room, t.engine, 'p7')).toThrow();
    expect(s.autoStabbedRooms?.has('r1') ?? false).toBe(false);
    expect(t.chat).toEqual([]);
    expect(t.onGameEnded).not.toHaveBeenCalled();
  });

  it('第 10 位被刺：兩句系統訊息講的是同一家（0家／0）', () => {
    const t = serverWith(['p7'], null);
    t.room.players.p10.team = 'good'; // 只為了讓第 10 位可以被選到
    vi.spyOn(Math, 'random').mockReturnValue(0.99); // 藍方 p1..p6、p10 的最後一個 = p10
    (t.server as unknown as Disc).autoStabForDisconnected('r1', t.room, t.engine, 'p7');
    expect(t.engine.submitAssassination).toHaveBeenCalledWith('p7', 'p10');
    expect(t.chat.filter((c) => c.playerId === 'system').map((c) => c.message)).toEqual([disconnectStabText(10), '系統: 7 刺殺 0']);
  });

  it('標記只在 onGameEnded 那一下有：結束後就清掉；onGameEnded 丟錯也清掉', () => {
    const t = serverWith(['p7'], null);
    const s = t.server as unknown as Disc;
    let markedAtEnd: boolean | undefined;
    t.onGameEnded.mockImplementation(() => { markedAtEnd = s.autoStabbedRooms?.has('r1'); throw new Error('end failed'); });
    expect(() => s.autoStabForDisconnected('r1', t.room, t.engine, 'p7')).toThrow('end failed');
    expect(markedAtEnd).toBe(true);
    expect(s.autoStabbedRooms?.has('r1') ?? false).toBe(false);
  });

  // ── 整條路：斷線 → 3 秒計時器 → 代刺 → 真的 onGameEnded → 學習語料 ──
  type Sock = { id: string; data: { roomId: string; playerId: string } };
  type Full = Disc & { handleDisconnect(sock: Sock): void; onGameEnded(roomId: string, room: Room): void };
  /** `serverWith` 加上 handleDisconnect／真的 onGameEnded 用得到的欄位（不連任何外部服務；語料只留在記憶體）。 */
  const discServer = (humans: string[], opts: { practice?: boolean; realEnd?: boolean } = {}) => {
    const t = serverWith(humans, null, { practice: opts.practice });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    Object.assign(t.server, {
      spectators: new Map(), playerToSocket: new Map(), roomStartTimes: new Map(), chatMoodSignals: new Map(),
      practice: { has: () => opts.practice === true, touch: vi.fn() },
      onDuoSocketGone: vi.fn(), onDuoHumanAway: vi.fn(), knightLineTalk: { forget: vi.fn() },
      persistGameResult: vi.fn(async () => undefined), persistGameToFirestore: vi.fn(async () => undefined),
    });
    // 真的 onGameEnded（GameServer.prototype 上的），不是 serverWith 的替身
    if (opts.realEnd) delete (t.server as unknown as { onGameEnded?: unknown }).onGameEnded;
    const corpus = new AiLearningCorpusService({ supabaseReady: () => false, githubFile: null });
    setAiLearningCorpusForTest(corpus);
    const record = vi.spyOn(corpus, 'record'); // 同一間房的兩局 recordId 一樣（緩衝區會蓋掉），所以看每一次寫入
    const s = t.server as unknown as Full;
    const disconnect = (playerId: string): void => s.handleDisconnect({ id: `sock-${playerId}`, data: { roomId: 'r1', playerId } });
    /** 每一局語料裡刺殺決定的刺客座位（沒有刺殺決定 = []）。 */
    const stabSeats = (): number[][] => record.mock.calls.map(([rec]) => rec.decisions.filter((d) => d.phase === 'assassinate').map((d) => d.actorSeat));
    /** 同一間房再開一局，打到刺殺階段，這次真人刺客自己刺。 */
    const humanStabsNextGame = (): void => {
      Object.assign(t.room, { state: 'discussion', assassinTargetId: undefined });
      t.room.players.p7.status = 'active';
      t.engine.submitAssassination('p7', 'p1');
      s.onGameEnded('r1', t.room);
    };
    const sys = (): string[] => t.chat.filter((c) => c.playerId === 'system').map((c) => c.message);
    return { ...t, s, disconnect, stabSeats, humanStabsNextGame, sys };
  };

  it('斷線 3 秒到才刺：之前不刺；刺完講明是斷線自動刺殺，標記用完就清掉', async () => {
    const t = discServer(['p7']);
    let markedAtEnd: boolean | undefined;
    t.onGameEnded.mockImplementation(() => { markedAtEnd = t.s.autoStabbedRooms?.has('r1'); });
    vi.spyOn(Math, 'random').mockReturnValue(0.4);
    t.disconnect('p7');
    expect(t.room.players.p7.status).toBe('disconnected');
    await vi.advanceTimersByTimeAsync(2999);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.engine.submitAssassination).toHaveBeenCalledWith('p7', 'p3');
    expect(t.sys()).toEqual([disconnectStabText(3), '系統: 7 刺殺 3']);
    expect(t.onGameEnded).toHaveBeenCalledTimes(1);
    expect(markedAtEnd).toBe(true);
    expect(t.s.autoStabbedRooms?.has('r1') ?? false).toBe(false);
  });

  it('3 秒內重連：不刺、不標記、聊天沒有系統訊息', async () => {
    const t = discServer(['p7']);
    t.disconnect('p7');
    await vi.advanceTimersByTimeAsync(2000);
    t.room.players.p7.status = 'active'; // 重連
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    expect(t.onGameEnded).not.toHaveBeenCalled();
    expect(t.s.autoStabbedRooms?.has('r1') ?? false).toBe(false);
    expect(t.sys()).toEqual([]);
  });

  it('斷線的是別的真人（不是刺客）：3 秒到也不刺', async () => {
    const t = discServer(['p7', 'p8']);
    t.disconnect('p8');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    expect(t.sys()).toEqual([]);
  });

  it('練習房：斷線不排自動處理，不刺', async () => {
    const t = discServer(['p7'], { practice: true });
    t.disconnect('p7');
    expect(t.room.players.p7.status).toBe('disconnected');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.engine.submitAssassination).not.toHaveBeenCalled();
    expect(t.onGameEnded).not.toHaveBeenCalled();
    expect(t.sys()).toEqual([]);
  });

  it('真的 onGameEnded：斷線自動刺殺那一局的語料沒有刺殺決定，標記清掉；同一間房下一局真人自己刺的照常記', async () => {
    const t = discServer(['p7'], { realEnd: true });
    t.disconnect('p7');
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.sys()[0]).toContain(DISCONNECT_STAB_NOTE);
    expect(t.sys().at(-1)).toBe('系統: 正義方獲勝');
    expect(t.stabSeats()).toEqual([[]]);
    expect(t.s.autoStabbedRooms?.has('r1') ?? false).toBe(false);
    t.humanStabsNextGame();
    expect(t.stabSeats()).toEqual([[], [7]]);
  });

  it('代刺成功後廣播丟錯（呼叫端吞掉）：不留標記，同一間房下一局真人自己刺的還是照常記進語料', async () => {
    const t = discServer(['p7'], { realEnd: true });
    const broadcast = (t.server as unknown as { broadcastRoomState: ReturnType<typeof vi.fn> }).broadcastRoomState;
    t.disconnect('p7'); // 斷線當下的那次廣播照常
    broadcast.mockImplementationOnce(() => { throw new Error('emit failed'); });
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.engine.submitAssassination).toHaveBeenCalledTimes(1);
    expect(t.stabSeats()).toEqual([]); // 這一局沒走到 onGameEnded
    expect(t.s.autoStabbedRooms?.has('r1') ?? false).toBe(false);
    t.humanStabsNextGame();
    expect(t.stabSeats()).toEqual([[7]]);
  });
});
