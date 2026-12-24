import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RECORD_INPUT_EXAMPLE,
  RECORD_INPUT_SAMPLE,
  drawHash,
  hasNames,
  hasRoles,
  inputResultText,
  parseDrawHash,
  parseRecordInput,
} from '../src/utils/recordInput.ts';
import { recordSheetSvg, wrapName } from '../src/utils/recordSheetSvg.ts';
import { deriveLeaders, proposalVotes, recordsText } from '../src/utils/records.ts';

// 牌譜轉圖（#draw）：觀眾自己打的文字牌譜 → RecordGame、哪一行看不懂、存成圖片的 SVG、分享連結。資料都是編的。
const parse = (lines, opts) => parseRecordInput(Array.isArray(lines) ? lines.join('\n') : lines, opts);
const errors = (r) => r.issues.filter((i) => i.level === 'error').map((i) => [i.line, i.message]);
const only = (r) => {
  assert.equal(r.issues.length, 1, JSON.stringify(r.issues));
  return r.issues[0];
};
const SHOW = { roles: true, names: true };

test('輸入框的灰字例子照著打也沒有任何問題', () => {
  const r = parse(RECORD_INPUT_SAMPLE);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.game.rounds.map((x) => [x.proposals.length, x.mission]), [[2, 'oox']]);
});

test('範例沒有任何問題：10 人、四輪、兩個湖、角色、名字、刺殺、隊長都讀得到', () => {
  const r = parse(RECORD_INPUT_EXAMPLE);
  assert.deepEqual(r.issues, []);
  assert.equal(r.seats, 10);
  assert.deepEqual(r.game.rounds.map((x) => [x.proposals.length, x.mission]), [[5, 'ooo'], [3, 'ooox'], [2, 'oooo'], [2, 'ooooo']]);
  assert.deepEqual(r.game.lakes, [{ after: 2, holder: '0', target: '7', claim: 'x' }, { after: 3, holder: '7', target: '4', claim: 'x' }]);
  assert.equal(r.game.config, '379528');
  assert.equal(r.game.outcome, '三藍活');
  assert.equal(r.game.names[9], '癸');
  assert.deepEqual([hasRoles(r.game), hasNames(r.game)], [true, true]);
  assert.equal(deriveLeaders(r.game).flat().join(''), '123456789012');
  // 牌譜紀錄頁複製出來的文字再貼回來，是同一局
  assert.deepEqual(parse(recordsText(r.game)).game, r.game);
});

test('各種寫法讀成一樣：全形、符號在前、湖的箭頭、數字 0 當 o、程式碼框、小標題、行尾註記', () => {
  const plain = parse(['257 7- 1+', 'oox', '1469 28+', 'oooo', '0>3 x']);
  for (const lines of [
    ['２５７　７－　１＋', 'ＯＯＸ', '1469 +28', '○○○○', '0＞3 Ｘ'],
    ['```', '第一輪：', '257 -7 +1（好奇怪的票）', '00x（你出失敗）', '第 2 局', '1469 28+', 'O O O O', '湖：0->3 紅', '```'],
    ['257 7-1+ oox', '1469+28 oooo', '03x'],
    ['2 5 7 7- 1+', 'oox', '1，4，6，9 28+', 'oooo', '0>3 x'],
  ]) {
    const r = parse(lines);
    assert.deepEqual(errors(r), [], lines.join('|'));
    assert.deepEqual(r.game.rounds.map((x) => [x.mission, proposalVotes(x.proposals[0], 0)]), plain.game.rounds.map((x) => [x.mission, proposalVotes(x.proposals[0], 0)]));
    assert.deepEqual(r.game.lakes, plain.game.lakes);
  }
});

test('寫錯時說第幾行、哪裡不對，其他讀得懂的照畫', () => {
  const cases = [
    [['25 7', 'oox'], 1, /看不懂「7」.*要連著寫/],
    [['257', 'ooz'], 2, /看不懂任務結果/],
    [['257 1*', 'oox'], 1, /看不懂/],
    [['2577', 'oox'], 1, /重複的座位/],
    [['2579', 'oox'], 1, /第 1 輪要派 3 個人，這行寫了 4 個/],
    [['257', 'ooox'], 2, /剛好 3 個/],
    [['257 1+1-', 'oox'], 1, /1 家同時寫了贊成和反對/],
    [['oox'], 1, /前面沒有派隊/],
    [['0>3 x', '257 1346+', 'oox'], 1, /湖要寫在任務結果後面/],
    [['257 1346+', 'oox', '335791'], 3, /六碼裡有重複/],
    [['257 1346+', 'oox', '刺客刺殺:梅林'], 3, /看不懂刺殺/],
  ];
  for (const [lines, line, message] of cases) {
    const found = errors(parse(lines));
    assert.deepEqual(found.map(([n]) => n), [line], lines.join('|'));
    const hit = found[0];
    assert.match(hit[1], message);
  }
  // 中間一行看不懂：前後都還在
  const r = parse(['257 1346+', 'oox', '這隊好怪', '1469 28+', 'oooo']);
  assert.deepEqual(errors(r).map(([n]) => n), [3]);
  assert.deepEqual(r.game.rounds.map((x) => x.mission), ['oox', 'oooo']);
});

test('一次只畫一局：分出勝負之後、六碼名字之後又派隊，從那行起不畫', () => {
  const won = parse(['257 1346+', 'oox', '1469 28+', 'ooox', '1469 28+', 'ooxx', '12345 6+', 'ooooo']);
  assert.match(only(won).message, /紅方已經拿下三次任務/);
  assert.equal(won.game.rounds.length, 3);
  assert.equal(won.game.outcome, '三紅');
  const two = parse(['257 1346+', 'oox', '379528', '146 2357+', 'ooo', '305791']);
  assert.equal(only(two).line, 4);
  assert.equal(two.game.config, '379528');
  assert.equal(two.game.rounds.length, 1);
});

test('牌譜前後的標題和心得不算錯；夾在中間才提醒', () => {
  const r = parse(['1224 一般場第 2 局', '257 1346+', 'oox', '379528', '刺客很猛', '3 家超神', '大家打得很好']);
  assert.deepEqual(r.issues, []);
  assert.equal(r.game.assassination, '');
});

test('可能記漏的票只提醒，圖照畫；強制局、票沒記全、還沒打完的不提醒', () => {
  assert.match(only(parse(['257 1+', 'oox'])).message, /只有 4 票贊成，要 6 票/);
  assert.match(only(parse(['257 1346+', '146', '389', '257', '146', 'ooo'])).message, /已經過了/);
  assert.equal(only(parse(['257 1346+', '146', '389', '257', '146', 'ooo'])).level, 'hint');
  assert.match(only(parse(['257 7+1346+', 'oox'])).message, /7 家本來就在隊上/);
  assert.deepEqual(parse(['257', '146', '389', '257', '146', 'ooo']).issues, []);
  assert.deepEqual(parse(['257（票沒記全）', 'oox']).issues, []);
  assert.deepEqual(parse(['257 1346+', 'oox', '1469']).issues, []);
});

test('人數：從任務、名字、座位看出來；自己選的優先，座位超過就說', () => {
  assert.equal(parse(['12 3456+', 'oo', '234 1+', 'oox', '235 1+', 'ooo', '1456', 'ooxx']).seats, 7);
  assert.equal(parse(['12 34+', 'oo', '234', 'oox', '45 1+', 'oo']).seats, 5);
  assert.equal(parse('257').seats, 10);
  assert.equal(parse(['257 1346+', 'oox', ...'12345678'.split('').map((s) => `${s}.玩家${s}`)]).seats, 8);
  // 有一行寫錯人數，還是 10 人局，只指出那一行
  assert.deepEqual(errors(parse(['257 1346+', 'oox', '1469 28+', 'ooox', '14690 28+', 'oooo'])).map(([n]) => n), [5]);
  const forced = parse(['257 1346+', 'oox', '1489 26+', 'oooo'], { seats: 8 });
  assert.match(errors(forced)[0][1], /8 人局沒有 9 家/);
});

test('刺殺、結果：寫在同一行、下一行、只寫結果都可以；算出來跟寫的不一樣就提醒', () => {
  const blue = ['257 1346+', 'ooo', '1469 28+', 'oooo', '1469 28+', 'oooo'];
  const out = (...tail) => parse([...blue, ...tail]);
  assert.equal(out('379528', '刺客刺殺:8').game.outcome, '三藍死');
  assert.equal(out('379528', '刺殺對象: 10').game.assassination, '0');
  assert.equal(out('379528', '刺客刺殺:', '5').game.outcome, '三藍活');
  assert.equal(out('遊戲結果: 三藍活').game.outcome, '三藍活');
  assert.equal(out().game.outcome, '');
  assert.equal(inputResultText(out('刺客刺殺:5').game, SHOW), '藍方拿下三次任務；刺殺 5 家');
  assert.match(only(out('379528', '刺客刺殺:8', '遊戲結果: 三藍活')).message, /算起來是三藍死/);
  assert.equal(inputResultText(parse(['257 1346+', 'oox']).game, SHOW), '打完 1 輪任務，還沒分出勝負');
});

test('空的、完全不是牌譜 → 沒有圖', () => {
  assert.equal(parse('').game, null);
  assert.deepEqual(parse('你好').issues, []);
  assert.equal(parse('379528').game, null);
});

test('存成圖片的 SVG：票、盾牌、任務、湖跟牌譜圖一致；關掉角色名字就不寫；名字裡的符號不會弄壞圖', () => {
  const { game } = parse(RECORD_INPUT_EXAMPLE);
  const { svg, height } = recordSheetSvg(game, { ...SHOW, result: inputResultText(game, SHOW) });
  const count = (re) => (svg.match(re) ?? []).length;
  const seats = '1234567890'.split('');
  const votes = game.rounds.flatMap((r) => r.proposals.map((p, a) => proposalVotes(p, a)));
  const cells = (kind) => votes.reduce((n, v) => n + (v ? seats.filter((s) => v[s] === kind).length : 0), 0);
  assert.equal(count(/fill="#ffffff" stroke="#3f3f46"/g), cells('approve'));
  assert.equal(count(/fill="#000000" stroke="#3f3f46"/g), cells('reject'));
  assert.equal(count(/<path /g), game.rounds.flatMap((r) => r.proposals).reduce((n, p) => n + p.team.length, 0));
  assert.equal(count(/輪任務 /g), 4);
  assert.equal(count(/宣告紅/g), 2);
  assert.ok(height > 600);
  const bare = recordSheetSvg(game, { roles: false, names: false, result: inputResultText(game, { roles: false, names: false }) }).svg;
  assert.equal(/癸|莫甘娜|梅林|忠臣/.test(bare), false);
  const odd = recordSheetSvg({ ...game, names: ['<b>&"\u0001', ...game.names.slice(1)] }, { ...SHOW, result: '' }).svg;
  assert.ok(odd.includes('&#60;b&#62;&#38;&#34;'));
  assert.equal(odd.includes('\u0001'), false);
  assert.deepEqual(wrapName('很長很長很長的名字', 60), ['很長很', '長很…']);
});

test('分享連結：牌譜在 # 後面，解得回來；壞的連結打開空白頁', () => {
  const hash = drawHash(RECORD_INPUT_EXAMPLE);
  assert.match(hash, /^#draw=[A-Za-z0-9_-]+$/);
  assert.equal(parseDrawHash(hash).text, RECORD_INPUT_EXAMPLE);
  assert.equal(drawHash(), '#draw');
  assert.deepEqual(parseDrawHash('#draw'), { text: null });
  assert.deepEqual(parseDrawHash('#draw=_w'), { text: null });
  assert.equal(parseDrawHash('#records'), null);
  assert.equal(parseDrawHash('#drawing'), null);
});
