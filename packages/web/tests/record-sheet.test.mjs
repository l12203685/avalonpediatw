import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRecordGames, parseRecordText, recordTextGame, seatsFromRecord } from '../src/utils/recordParse.ts';
import { gameLeaders, isMissionTextLine, proposalLine, proposalVotes, recordLineParts, recordsText, seatRole } from '../src/utils/records.ts';
import {
  buildRecordGame,
  configOf,
  replayQuizRecordGame,
  recordUpToRound,
  replayRecordGame,
  seatDigits,
  voteMarks,
} from '../src/utils/recordAdapters.ts';

// 全站的牌譜圖都吃 RecordGame：文字牌譜、出題局面、網站對局事件都轉成同一個形狀。資料都是編的。

test('精簡牌譜 → RecordGame：派票、任務、湖分輪；六碼之後不讀', () => {
  const text = ['158 8- 0+', '234 8+', '369', 'oox', '0>5 x', '1468', 'ooox', '305791', '刺殺 5'].join('\n');
  const p = parseRecordText(text);
  assert.ok(p);
  assert.equal(p.missions, 2);
  assert.equal(p.game.config, '305791');
  assert.deepEqual(p.game.rounds.map((r) => r.mission), ['oox', 'ooox']);
  assert.deepEqual(p.game.rounds[0].proposals[0], { team: '158', votes: ['8-', '0+'] });
  assert.deepEqual(p.game.lakes, [{ after: 1, holder: '0', target: '5', claim: 'x' }]);
  assert.equal(p.game.leaders, undefined);
});

test('還沒出任務的那一輪留著；行尾註記拿掉放進 notes；隊長照給的', () => {
  const p = parseRecordText(['257 1+', '159（票沒記全）', 'ooo（你出失敗）', '340'].join('\n'), { leaders: [1, 2, 10] });
  assert.ok(p);
  assert.deepEqual(p.notes, ['159（票沒記全）', 'ooo（你出失敗）']);
  assert.equal(p.game.rounds[0].proposals[1].votesUnknown, true);
  assert.equal(proposalVotes(p.game.rounds[0].proposals[1], 1), null);
  assert.deepEqual(p.game.rounds.map((r) => [r.proposals.map((x) => x.team), r.mission]), [[['257', '159'], 'ooo'], [['340'], '']]);
  assert.deepEqual(p.game.leaders, [['1', '2'], ['0']]);
  // 隊長數不夠 → 不用
  assert.equal(parseRecordText('257\n159', { leaders: [1] }).game.leaders, undefined);
});

test('不是牌譜：第一行就讀不懂 → null；沒有任務 → 不畫牌譜圖', () => {
  assert.equal(parseRecordText('{隊伍組合} {異常票}\n({任務結果})'), null);
  assert.equal(parseRecordText(''), null);
  assert.equal(parseRecordText('1123'), null); // 重複的座位不是隊伍
  assert.equal(recordTextGame('460 1+'), null);
  assert.ok(parseRecordText('460 1+'));
  assert.ok(recordTextGame('460 1+\n279\noox'));
});

test('座位數字：10 = 0、照 1..9、0 排；內黑 -、外白 +', () => {
  assert.equal(seatDigits([10, 3, 1, 3]), '130');
  assert.deepEqual(voteMarks([1, 3, 10], [1, 3, 6, 8], 10), ['0-', '68+']);
  assert.deepEqual(voteMarks([1, 2], [1, 2], 5), []);
  assert.equal(configOf([{ seat: 10, role: 'assassin' }, { seat: 3, role: '派西維爾' }]), '0???3?');
});

test('buildRecordGame：強制局不標票、隊長照記的、不到 10 人', () => {
  const g = buildRecordGame({
    seats: 6,
    proposals: [
      { round: 1, attempt: 1, leader: 1, team: [1, 2], approve: [1, 2, 3, 4] },
      { round: 1, attempt: 2, leader: 2, team: [2, 3], approve: [2, 3, 4, 5] },
    ],
    missions: [{ round: 1, teamSize: 2, fails: 1 }],
    lakes: [],
  });
  assert.equal(g.seats, 6);
  assert.deepEqual(g.leaders, [['1', '2']]);
  assert.deepEqual(g.rounds[0].proposals, [{ team: '12', votes: ['34+'] }, { team: '23', votes: ['45+'] }]);
  assert.equal(g.rounds[0].mission, 'ox');
  const forced = buildRecordGame({ seats: 10, proposals: [{ round: 1, attempt: 5, leader: 5, team: [1, 2, 3], approve: null }], missions: [], lakes: [] });
  // 前面的提議沒記到：不畫成全員照隊伍投
  assert.deepEqual(forced.rounds[0].proposals[0], { team: '123', votes: [], votesUnknown: true });
  assert.equal(proposalVotes(forced.rounds[0].proposals[0], 0), null);
});

test('出題局面 → RecordGame', () => {
  const g = replayQuizRecordGame({
    playerCount: 10,
    voteHistory: [
      { round: 1, attempt: 1, leaderSeat: 4, leaderLabel: '4家', teamSeats: [4, 6, 10], approved: true, forced: false, approveSeats: [4, 6, 10, 1], rejectSeats: [2, 3, 5, 7, 8, 9] },
    ],
    questHistory: [{ round: 1, teamSeats: [4, 6, 10], result: 'success', failCount: 0 }],
    lakeHistory: [],
  });
  assert.deepEqual(g.rounds, [{ proposals: [{ team: '460', votes: ['1+'] }], mission: 'ooo' }]);
  assert.deepEqual(g.leaders, [['4']]);
});

test('網站對局事件：有 game_record 才有牌譜圖，壞資料 → null', () => {
  const record = {
    seats: 5,
    proposals: [{ round: 1, attempt: 1, leader: 1, team: [1, 2], approve: [1, 2, 3] }],
    missions: [{ round: 1, teamSize: 2, fails: 0 }],
    lakes: [],
    roles: [{ seat: 1, role: 'merlin' }, { seat: 4, role: 'assassin' }, { seat: 5, role: 'minion' }],
    assassination: 1,
    winner: 'evil',
  };
  const g = replayRecordGame([{ event_type: 'game_started', event_data: {} }, { event_type: 'game_record', event_data: record }]);
  assert.ok(g);
  assert.equal(g.config, '4????1');
  assert.equal(g.assassination, '1');
  assert.equal(g.outcome, ''); // 只出了一個任務：不是三藍死
  assert.equal(seatRole(g, '5').name, '爪牙');
  assert.equal(seatRole(g, '2').name, '忠臣');
  assert.deepEqual(g.rounds[0].proposals[0], { team: '12', votes: ['3+'] });
  assert.equal(replayRecordGame([{ event_type: 'voting_resolved', event_data: { approvals: 3 } }]), null);
  assert.equal(replayRecordGame([{ event_type: 'game_record', event_data: { ...record, proposals: [{ round: 1 }] } }]), null);
  assert.equal(replayRecordGame([{ event_type: 'game_record', event_data: { ...record, seats: 12 } }]), null);
});

test('逐步重播：只給到第 n 輪，之前不給刺殺與結果', () => {
  const g = parseRecordText(['146', 'ooo', '0>3 o', '257', 'oox', '305791'].join('\n')).game;
  const full = { ...g, assassination: '5', outcome: '三藍死', leaders: [['1'], ['2']] };
  const one = recordUpToRound(full, 1);
  assert.equal(one.rounds.length, 1);
  assert.equal(one.lakes.length, 1);
  assert.deepEqual(one.leaders, [['1']]);
  assert.equal(one.assassination, '');
  assert.equal(one.outcome, '');
  assert.equal(recordUpToRound(full, 2), full);
});

test('逐步重播：中間幾步不帶角色（六碼、爪牙），文字牌譜、顯示角色都看不到；最後一步才給', () => {
  const record = {
    seats: 5,
    proposals: [
      { round: 1, attempt: 1, leader: 1, team: [1, 2], approve: [1, 2, 3] },
      { round: 2, attempt: 1, leader: 2, team: [2, 3, 4], approve: [2, 3, 4] },
    ],
    missions: [{ round: 1, teamSize: 2, fails: 0 }, { round: 2, teamSize: 3, fails: 1 }],
    lakes: [],
    roles: [{ seat: 1, role: 'merlin' }, { seat: 4, role: 'assassin' }, { seat: 5, role: 'minion' }],
    assassination: 1,
    winner: 'evil',
  };
  const full = replayRecordGame([{ event_type: 'game_record', event_data: record }]);
  assert.equal(full.config, '4????1');
  assert.equal(full.minions, '5');
  const one = recordUpToRound(full, 1);
  assert.equal(one.config, '');
  assert.equal('minions' in one, false);
  for (const seat of ['1', '2', '3', '4', '5']) assert.equal(seatRole(one, seat).name, '忠臣');
  assert.equal(recordsText(one).includes(full.config), false);
  // 最後一步是整局；原本那一份沒被改到
  assert.equal(recordUpToRound(full, 2), full);
  assert.equal(seatRole(full, '5').name, '爪牙');
  assert.equal(seatRole(full, '4').name, '刺客');
});

test('一個區塊兩局：六碼後面接下一局，兩局都讀得到，各帶自己的文字', () => {
  const first = ['158 8- 0+', '234', 'oox', '3690', 'ooox', '0>5 x', '1468', 'oooo', '12467', 'ooooo', '305791', '1234'];
  const second = ['146', 'ooo', '2579', 'ooox', '0>3 o', '1357', 'oxoo', '12468 79+', 'ooxoo', '12469', 'ooooo', '240135', '刺殺 5'];
  const games = parseRecordGames([...first, '', ...second].join('\n'));
  assert.equal(games.length, 2);
  assert.deepEqual(games.map((g) => [g.game.config, g.missions, g.complete]), [['305791', 4, true], ['240135', 5, true]]);
  // 六碼後面的四碼（各自指認的梅林）不是下一局的隊伍
  assert.deepEqual(games[1].game.rounds[0].proposals.map((p) => p.team), ['146']);
  assert.deepEqual(games[1].game.lakes, [{ after: 2, holder: '0', target: '3', claim: 'o' }]);
  assert.deepEqual(games.map((g) => g.text), [first.join('\n'), second.join('\n')]);
  assert.deepEqual(games.map((g) => seatsFromRecord(g.game)), [10, 10]);
  // 六碼直接接下一局（中間沒有別的行）
  const tight = parseRecordGames('146\nooo\n305791\n257\noox\n240135');
  assert.deepEqual(tight.map((g) => [g.game.config, g.game.rounds[0].proposals[0].team, g.text]), [
    ['305791', '146', '146\nooo\n305791'],
    ['240135', '257', '257\noox\n240135'],
  ]);
  // parseRecordText 照舊只讀第一局
  assert.equal(parseRecordText([...first, '', ...second].join('\n')).game.config, '305791');
  // 六碼後面接的不是第 1 輪（任務不是 2、3 人）：不算下一局，留在這一局的文字裡
  const tail = '146\nooo\n305791\n1468\noooo';
  assert.deepEqual(parseRecordGames(tail).map((g) => g.text), [tail]);
  // 四碼不是緊接在六碼後面（中間隔了刺殺行）：一樣不是下一局的隊伍，下一局從第 1 輪的派票開始
  const apart = parseRecordGames('146\nooo\n305791\n刺殺 5\n1234\n257\noox\n240135');
  assert.deepEqual(apart.map((g) => [g.text, g.game.rounds[0].proposals.map((p) => p.team)]), [
    ['146\nooo\n305791\n刺殺 5\n1234', ['146']],
    ['257\noox\n240135', ['257']],
  ]);
});

test('一個區塊一局：跟 parseRecordText 讀的一樣，六碼後面的行都算這一局', () => {
  for (const text of ['158 8- 0+\n234 8+\noox\n305791\n1112\n刺殺 5', '146\nooo\n305791\n2468', '146\nooo\n--- 說明 ---\n257\noox', '460 1+']) {
    const games = parseRecordGames(text);
    assert.equal(games.length, 1);
    const { text: own, ...rest } = games[0];
    assert.equal(own, text);
    assert.deepEqual(rest, parseRecordText(text));
  }
  assert.equal(parseRecordGames('{隊伍組合} {異常票}'), null);
  assert.equal(parseRecordGames(''), null);
});

test('8、9 人局：任務人數跟 10 人一樣，看首湖在誰手上', () => {
  const eight = ['145', '257', 'oox', '1567', '1278', 'ooox', '8>7 o', '1456', 'oooo'];
  assert.equal(seatsFromRecord(parseRecordText(eight.join('\n')).game), 8);
  const nine = ['149 3+', 'oox', '2368', 'oooo', '9>2 x', '1357', 'ooxo'];
  assert.equal(seatsFromRecord(parseRecordText(nine.join('\n')).game), 9);
  assert.equal(seatsFromRecord(parseRecordText(['146', 'ooo', '2579', 'ooox', '0>3 o'].join('\n')).game), 10);
  // 還沒到首湖、或 10 人局的片段剛好沒寫到 9、0 家：照舊當 10 人
  assert.equal(seatsFromRecord(parseRecordText('147\noox\n1356\noooo').game), 10);
  // 首湖寫 8 家，牌譜裡卻有 9、0 家（對不上）→ 10
  assert.equal(seatsFromRecord(parseRecordText('149\noox\n1356\noooo\n8>7 o').game), 10);
  assert.equal(seatsFromRecord(parseRecordText('145\noox\n1356 0+\noooo\n8>7 o').game), 10);
});

test('標題寫了幾人局就照標題；跟任務人數、座位對不上就不理它（#674）', () => {
  // 百科〈紅方基礎原則〉「派票範例二：8 人局」：只有一輪、沒有首湖，單看牌譜會當成 10 人（多畫兩個空位）
  const one = parseRecordText('147\n267\n135\n146\n156\noox').game;
  assert.equal(seatsFromRecord(one), 10);
  assert.equal(seatsFromRecord(one, 8), 8);
  assert.equal(seatsFromRecord(one, 7), 10); // 7 人局第 1 輪派 2 個人
  assert.equal(seatsFromRecord(parseRecordText('149\noox').game, 8), 10); // 有 9 家
  assert.equal(seatsFromRecord(parseRecordText('12\noo\n345\nooo').game, 6), 6); // 5～7 人都可能
  // 8 人局也推得出隊長（#696）
  assert.deepEqual(gameLeaders({ ...one, seats: 8 }), [['1', '2', '3', '4', '5']]);
  const twoRounds = parseRecordText(['145', '257', '368', '456', '358', 'oox', '1567', '1278', '1278', '1456', '1267', 'ooox', '8>7 o'].join('\n')).game;
  assert.equal(seatsFromRecord(twoRounds), 8);
  assert.deepEqual(gameLeaders({ ...twoRounds, seats: 8 }), [['1', '2', '3', '4', '5'], ['6', '7', '8', '1', '2']]);
});

test('看任務人數判斷幾人局；中途有說明行就不算讀完', () => {
  assert.equal(seatsFromRecord(parseRecordText('146\nooo\n2579\noooo').game), 10);
  assert.equal(seatsFromRecord(parseRecordText('12\noo\n345\nooo\n1234\noooo').game), 6);
  assert.equal(seatsFromRecord(parseRecordText('12\noo\n345\nooo').game), null); // 5～7 人都可能
  assert.equal(seatsFromRecord(parseRecordText('12345 6+\noooox').game), null); // 只截第 4 輪
  assert.equal(parseRecordText('146\nooo\n305791').complete, true);
  assert.equal(parseRecordText('146\nooo\n--- 第 2 局 ---\n257\noox').complete, false);
  assert.equal(parseRecordText('1\nooo'), null); // 一個人不是隊伍
});

test('文字牌譜上色：行尾註記不影響第幾輪、湖沒宣告寫 ?', () => {
  assert.equal(isMissionTextLine('ooox（你出失敗）'), true);
  assert.deepEqual(recordLineParts('ooox（你出失敗）', 1), [{ text: 'ooox', kind: 'missionRed' }, { text: '（你出失敗）', kind: 'plain' }]);
  assert.deepEqual(recordLineParts('0>3 ?'), [{ text: '0>3', kind: 'lake' }, { text: ' ?', kind: 'plain' }]);
});

test('第二輪審查：連寫的標記、括號前有空白、票沒記全複製出去還在、局數要 1～5', () => {
  assert.deepEqual(parseRecordText('257 57-6+\nooo').game.rounds[0].proposals[0].votes, ['57-', '6+']);
  assert.equal(isMissionTextLine('ooo （藍1）'), true);
  assert.equal(isMissionTextLine('ooo (藍1)'), true);
  const unknown = parseRecordText('159（票沒記全）\nooo').game.rounds[0].proposals[0];
  assert.equal(proposalLine(unknown, 0), '159（票沒記全）');
  assert.equal(parseRecordText(proposalLine(unknown, 0)).game.rounds[0].proposals[0].votesUnknown, true);
  const bad = { seats: 5, proposals: [{ round: 1e9, attempt: 1, leader: 1, team: [1, 2], approve: null }], missions: [], lakes: [] };
  assert.equal(replayRecordGame([{ event_type: 'game_record', event_data: bad }]), null);
});
