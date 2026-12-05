/**
 * scripts/avalonGameAdapter.ts（avalon-game.com ⇄ 百科 AI）與 scripts/externalSiteRules.ts（外站共用規矩）。
 * 夾具 fixtures/avalonGameCom_end9.json 是照網站資料格式手寫的假局（使用者 id 是 uid-test-NN，沒有任何真人暱稱或聊天）。
 */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/avalonGameCom_end9.json';
import {
  actDelayMs, buildObservationAgc, compactRecord, configDigits, evilRolesAtAssassinationAgc, finishedGame, gameFile, gameSetupReason,
  joinCandidate, lakeTargetsAgc, lobbyRolesOfGame, missionCardAgc, myLakeResults, nextSelectStep, pendingDecisionAgc, publicHistory,
  readKnowledgeAgc, roomSetupReason, rolesFromOptions, spectateCandidate, teamSizeOf,
  type AgcGame, type AgcPlayer, type AgcRoomState,
} from '../../scripts/avalonGameAdapter';
import {
  baseGameSetupReason, credentialsFor, credentialsLogLine, hasBotMark, humansOutnumberBots, isObjection, DISCLOSURE_LINE, BOT_DISPLAY_NAME, BOT_DISPLAY_NAME_ASCII,
} from '../../scripts/externalSiteRules';

const room = fixture as unknown as AgcRoomState;
const END = room.game as AgcGame;
const id = (seat: number): string => `uid-test-${String(seat).padStart(2, '0')}`;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** 開局時（還沒有歷史）、從 `seat` 這一家看的畫面：自己的角色看得到，其他照 `view`。 */
function startView(seat: number, view: Record<number, string> = {}, stage = 'selectTeam', feats: Record<number, AgcPlayer['features']> = {}): AgcGame {
  const g = clone(END);
  g.stage = stage; g.result = undefined; g.history = []; g.mission = 0; g.vote = 0;
  g.players = g.players.map((p, i) => ({ ...p, role: i + 1 === seat ? END.players[i].role : view[i + 1] ?? 'unknown', features: feats[i + 1] ?? {} }));
  return g;
}

describe('原始基本局檢查（外站共用）', () => {
  const classic = { roles: { merlin: 1, percival: 1, morgana: 1, mordred: 1 }, addons: { ladyOfLake: true }, features: { displayIndex: true } };
  it('梅派娜德＋湖可以；忠臣、爪牙照標準人數補滿', () => {
    expect(rolesFromOptions(classic, 10).filter((r) => r === 'minion')).toHaveLength(2);
    expect(rolesFromOptions(classic, 10).filter((r) => r === 'servant')).toHaveLength(4);
    expect(roomSetupReason(classic, 10)).toBeNull();
    expect(roomSetupReason({ roles: { merlin: 1, percival: 1, morgana: 1, mordred: 1, oberon: 1 } }, 8)).toBeNull();
  });
  it('王者之劍、劇情卡、蘭斯洛特、女巫、匿名投票都不收', () => {
    expect(roomSetupReason({ ...classic, addons: { excalibur: true } }, 10)).toMatch(/excalibur/);
    expect(roomSetupReason({ ...classic, addons: { plotCards: true } }, 10)).toMatch(/plotCards/);
    expect(roomSetupReason({ ...classic, roles: { ...classic.roles, goodLancelot: 1, evilLancelot: 1 } }, 10)).toMatch(/Lancelot/);
    expect(roomSetupReason({ roles: { merlin: 1, percival: 1, morgana: 1, witch: 1 } }, 7)).toMatch(/witch/);
    expect(roomSetupReason({ ...classic, features: { anonymousVoting: true } }, 10)).toMatch(/anonymousVoting/);
    expect(roomSetupReason({ roles: { tristan: 1, isolde: 1, merlin: 1 } }, 7)).toMatch(/tristan|isolde/);
  });
  it('人數、梅林、紅方人數', () => {
    expect(baseGameSetupReason({ players: 4, roles: [] })).toMatch(/人數/);
    expect(baseGameSetupReason({ players: 5, roles: ['loyal', 'loyal', 'loyal', 'assassin', 'minion'] })).toBe('沒有梅林');
    expect(baseGameSetupReason({ players: 5, roles: ['merlin', 'loyal', 'assassin', 'minion', 'morgana'] })).toMatch(/紅方/);
    expect(baseGameSetupReason({ players: 5, roles: ['merlin', 'loyal', 'percival', 'assassin', 'morgana'], extras: ['ladyOfLake'] })).toBeNull();
  });
  it('開局後用實際發的牌再檢查一次', () => {
    expect(gameSetupReason(END, room.options)).toBeNull();
    const g = clone(END); g.settings.roles.good[2] = 'cleric';
    expect(gameSetupReason(g, room.options)).toMatch(/cleric/);
  });
  it('大廳：旁觀進行中的基本局、加入等待中的基本局（網站自己的 AI 房不算）', () => {
    const base = { uuid: 'r', players: 9, options: classic };
    expect(spectateCandidate({ ...base, state: 'started' })).toBe(true);
    expect(spectateCandidate({ ...base, state: 'started', result: { winner: 'good', reason: 'missMerlin' } })).toBe(false);
    expect(spectateCandidate({ ...base, state: 'started', ai: true })).toBe(false);
    const now = Date.parse('2026-12-02T12:00:00Z');
    expect(spectateCandidate({ ...base, state: 'started', startAt: '2026-12-02T11:30:00Z' }, now)).toBe(true);
    expect(spectateCandidate({ ...base, state: 'started', startAt: '2026-12-02T09:00:00Z' }, now)).toBe(false);
    expect(spectateCandidate({ ...base, state: 'started', options: { ...classic, addons: { excalibur: true } } })).toBe(false);
    expect(joinCandidate({ ...base, state: 'created' })).toBe(true);
    expect(joinCandidate({ ...base, state: 'created', players: 3 })).toBe(false);
    expect(joinCandidate({ ...base, state: 'created', players: 10 })).toBe(false);
  });
});

describe('公開紀錄', () => {
  const h = publicHistory(END);
  it('投票：每次提議記第幾局、第幾次、隊長、隊伍、每個人的票', () => {
    expect(h.votes).toHaveLength(4);
    expect(h.votes[0]).toMatchObject({ round: 1, attempt: 1, leader: 'S9', team: ['S5', 'S8', 'S9'], approved: true });
    expect(h.votes[0].votes.S1).toBe(false);
    expect(h.votes[0].votes.S2).toBe(true);
    expect(h.votes[3].round).toBe(4);
  });
  it('任務：成敗與失敗張數（第 4 局 9 人要 2 張失敗，1 張失敗仍成功）', () => {
    expect(h.quests.map((q) => `${q.result}:${q.failCount}`)).toEqual(['success:0', 'success:0', 'fail:1', 'success:1']);
  });
  it('湖：第 2、3 局任務之後，照宣告', () => {
    expect(h.lakes).toEqual([
      { round: 2, holderId: 'S8', targetId: 'S6', declaredClaim: 'good' },
      { round: 3, holderId: 'S6', targetId: 'S1', declaredClaim: 'evil' },
    ]);
  });
  it('自己湖到的結果只給持湖者', () => {
    expect(myLakeResults(END, id(8))).toEqual([{ round: 2, targetId: 'S6', result: 'good' }]);
    expect(myLakeResults(END, id(2))).toEqual([]);
  });
});

describe('夜晚資訊與現在要做什麼', () => {
  it('梅林看到紅方（莫德雷德除外）', () => {
    const k = readKnowledgeAgc(startView(9, { 1: 'evil', 3: 'evil' }), id(9));
    expect(k).toMatchObject({ role: 'merlin', team: 'good', knownEvils: ['S1', 'S3'], seat: 9 });
  });
  it('派西看到大拇指', () => {
    const k = readKnowledgeAgc(startView(6, { 1: 'mysteryWizard', 9: 'mysteryWizard' }), id(6));
    expect(k.knownWizards).toEqual(['S1', 'S9']);
    expect(k.knownEvils).toEqual([]);
  });
  it('紅方看到隊友；忠臣什麼都沒有', () => {
    expect(readKnowledgeAgc(startView(3, { 1: 'evil', 4: 'evil' }), id(3))).toMatchObject({ role: 'minion', team: 'evil', knownEvils: ['S1', 'S4'] });
    expect(readKnowledgeAgc(startView(2), id(2))).toMatchObject({ role: 'loyal', knownEvils: [] });
  });
  it('依 stage 與自己的標記', () => {
    expect(pendingDecisionAgc(startView(3, {}, 'selectTeam', { 3: { isLeader: true } }), id(3))).toBe('team');
    expect(pendingDecisionAgc(startView(3, {}, 'selectTeam', { 4: { isLeader: true } }), id(3))).toBeNull();
    expect(pendingDecisionAgc(startView(3, {}, 'votingForTeam', { 3: { waitForAction: true } }), id(3))).toBe('vote');
    expect(pendingDecisionAgc(startView(3, {}, 'onMission', { 3: { waitForAction: true, isSent: true } }), id(3))).toBe('mission');
    expect(pendingDecisionAgc(startView(3, {}, 'checkLoyalty', { 3: { ladyOfLake: 'active' } }), id(3))).toBe('lakeTarget');
    expect(pendingDecisionAgc(startView(3, {}, 'announceLoyalty', { 3: { ladyOfLake: 'active', waitForAction: true } }), id(3))).toBe('lakeDeclare');
    expect(pendingDecisionAgc(startView(3, {}, 'assassinate', { 3: { isAssassin: true, waitForAction: true } }), id(3))).toBe('assassinate');
    expect(pendingDecisionAgc(END, id(3))).toBeNull();
  });
  it('選人一次點一個：先取消多的，再補缺的', () => {
    const g = startView(3, {}, 'selectTeam', { 3: { isLeader: true }, 5: { isSelected: true } });
    expect(teamSizeOf(g)).toBe(3);
    expect(nextSelectStep(g, [1, 3, 4])).toBe(id(5));
    g.players[4].features = {};
    expect(nextSelectStep(g, [1, 3, 4])).toBe(id(1));
    for (const s of [1, 3, 4]) g.players[s - 1].features.isSelected = true;
    expect(nextSelectStep(g, [1, 3, 4])).toBe('done');
  });
  it('湖的對象：不是自己、沒拿過湖', () => {
    const g = startView(1, {}, 'checkLoyalty', { 1: { ladyOfLake: 'active' }, 8: { ladyOfLake: 'used' } });
    expect(lakeTargetsAgc(g, id(1))).toEqual(['S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S9']);
  });
  it('刺殺階段紅方公開；藍方任務一律成功', () => {
    const g = startView(3, { 1: 'morgana', 4: 'mordred' }, 'assassinate');
    const k = readKnowledgeAgc(g, id(3));
    expect(evilRolesAtAssassinationAgc(g, k)).toEqual({ S1: 'morgana', S3: 'minion', S4: 'mordred' });
    expect(missionCardAgc('good', 'fail')).toBe('success');
    expect(missionCardAgc('evil', 'fail')).toBe('fail');
  });
  it('觀察：座位 S1–S9、隊長、湖、lobbyRoles', () => {
    const g = clone(END); g.stage = 'selectTeam'; g.result = undefined; g.history = END.history.slice(0, 6);
    const k = readKnowledgeAgc(startView(8), id(8));
    const o = buildObservationAgc(k, g, publicHistory(g), myLakeResults(g, id(8)), 'team_select', lobbyRolesOfGame(g));
    expect(o).toMatchObject({ playerCount: 9, currentRound: 3, currentLeader: 'S3', evilCount: 3, questResults: ['success', 'success'] });
    expect(o.myLakeResults).toEqual([{ round: 2, targetId: 'S6', result: 'good' }]);
    expect(o.allPlayerIds[8]).toBe('S9');
  });
  it('動作一定在時限內', () => {
    expect(actDelayMs('vote', null, 0.5)).toBe(3000);
    expect(actDelayMs('team', 10_000, 1)).toBe(4000);
    expect(actDelayMs('mission', 4000, 0)).toBe(0);
    expect(actDelayMs('assassinate', 300_000, 0)).toBe(10_000);
  });
});

describe('局末 → 牌譜與存檔', () => {
  const f = finishedGame(END)!;
  it('牌譜（同百科寫法，不寫暱稱）', () => {
    expect(compactRecord(f)).toBe([
      '589 26+', 'ooo',
      '1589 26+', 'oooo', '8>6 o',
      '1589 2467+', 'ooox', '6>1 x',
      '15689 1- 237+', 'oooox',
      '刺客刺殺:2', '314?69',
    ].join('\n'));
    expect(configDigits(f)).toBe('314?69');
  });
  it('沒打完回傳 null', () => {
    const g = clone(END); g.stage = 'onMission';
    expect(finishedGame(g)).toBeNull();
  });
  it('存檔沒有使用者 id、房號原文、暱稱', () => {
    const file = gameFile(f, { mode: 'record', roomID: room.roomID, startedAt: '2026-12-02T10:00:00.000Z', endedAt: '2026-12-02T10:40:00.000Z', joinedAt: { round: 2, attempt: 1 } });
    const text = JSON.stringify(file);
    expect(text).not.toMatch(/uid-test/);
    expect(text).not.toMatch(/room-test-0001/);
    expect(file.trace.seats.every((s) => s.name === '')).toBe(true);
    expect(file.trace.seats[2].role).toBe('爪牙（刺客）');
    expect(file).toMatchObject({ players: 9, winner: 'good', reason: 'missMerlin', roles: ['莫甘娜', '忠臣', '爪牙', '莫德雷德', '忠臣', '派西維爾', '忠臣', '忠臣', '梅林'] });
    expect(file.trace.assassination).toEqual({ target: 2, hit: false });
  });
});

describe('AI騎士 的行為規矩', () => {
  it('暱稱與揭露', () => {
    expect(hasBotMark(BOT_DISPLAY_NAME)).toBe(true);
    // 站長 #306（2026-12-04 更正）：收中文用「阿瓦隆百科」，只收英文用「avalonpediatw」，不是合在一起
    expect(BOT_DISPLAY_NAME).toBe('阿瓦隆百科');
    expect(BOT_DISPLAY_NAME_ASCII).toBe('avalonpediatw');
    expect(/^[\x20-\x7e]+$/.test(BOT_DISPLAY_NAME_ASCII)).toBe(true);
    expect(hasBotMark(BOT_DISPLAY_NAME_ASCII)).toBe(true);
    expect(hasBotMark('阿瓦隆百科')).toBe(true);
    expect(hasBotMark('AIKnight_01')).toBe(true);
    expect(hasBotMark('someone')).toBe(false);
    expect(DISCLOSURE_LINE).toMatch(/AI騎士（機器人）/);
  });
  it('反對：中文、英文、俄文；對局中要提到 AI／bot', () => {
    expect(isObjection('不要AI')).toBe(true);
    expect(isObjection('no bots please')).toBe(true);
    expect(isObjection('бот, уходи')).toBe(true);
    expect(isObjection('no', 'lobby')).toBe(true);
    expect(isObjection('no', 'game')).toBe(false);
    expect(isObjection('dont send 3, he is evil', 'game')).toBe(false);
    expect(isObjection('kick the bot', 'game')).toBe(true);
    expect(isObjection('不要走', 'lobby')).toBe(false);
  });
  it('每間房一隻、真人多於機器人', () => {
    expect(humansOutnumberBots(4, 1)).toBe(true);
    expect(humansOutnumberBots(1, 1)).toBe(false);
    expect(humansOutnumberBots(8, 2)).toBe(false);
  });
  it('帳密：avalon-game.com 讀 AVALONGAME_*；ProAvalon 先讀 PROAVALON_* 再退回 AVALONGAME_*', () => {
    const env = { AVALONGAME_USERNAME: 'a', AVALONGAME_PASSWORD: 'b' };
    expect(credentialsFor('avalon-game.com', env)).toEqual({ username: 'a', password: 'b' });
    expect(credentialsFor('proavalon', env)).toEqual({ username: 'a', password: 'b' });
    expect(credentialsFor('proavalon', { ...env, PROAVALON_USERNAME: 'c', PROAVALON_PASSWORD: 'd' })).toEqual({ username: 'c', password: 'd' });
    expect(credentialsFor('avalon-game.com', { AVALONGAME_USERNAME: 'a' })).toBeNull();
    expect(credentialsLogLine(null)).toBe('credentials present: no');
    expect(credentialsLogLine({ username: 'x', password: 'y' })).toBe('credentials present: yes');
  });
});
