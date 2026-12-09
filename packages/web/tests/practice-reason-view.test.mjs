import assert from 'node:assert/strict';
import test from 'node:test';
import { plainReasonOf, practiceReasonView } from '../src/utils/practiceReasonView.ts';

// 練習局局後回顧：新紀錄先給白話三段、原始資料收進「細節」；舊紀錄（沒有 plain）照舊。資料都是編的。
const seat = (n) => `${n === 10 ? 0 : n}家`;

const OLD = {
  reason: '反對：自己不在隊上；隊長 3家，本回合第 1 次派隊（已連續否決 0 次）；隊上最可疑 5家 0.47。',
  rule: 'R1–R2 只投正常票（在隊上贊成、不在隊上反對）',
  suspectsLabel: '紅方嫌疑',
  suspects: [{ seat: 5, score: 0.47 }, { seat: 10, score: 0.45 }],
};

const PLAIN = {
  know: '它是忠臣，沒有額外資訊，只能看場上的紀錄。現在是第 2 局，任務比分 好人 0：紅方 1。',
  read: '它最懷疑 2家（中立）。相關紀錄：2家 出過第 1 局失敗的任務。',
  choice: '它投反對（外黑，正常票）。第 1、2 局資訊還太少，AI 一律投正常票。',
};

test('舊紀錄沒有 plain：主文是原本的理由，規則與分數照舊列出', () => {
  const v = practiceReasonView(OLD, seat);
  assert.equal(v.plain, null);
  assert.equal(v.main, OLD.reason);
  assert.deepEqual(v.details.map((d) => d.key), ['rule', 'suspects']);
  assert.equal(v.details[1].label, '紅方嫌疑');
  assert.equal(v.details[1].text, '5家 0.47、0家 0.45');
});

test('新紀錄：白話三段是主文，原本的理由收進細節第一行', () => {
  const v = practiceReasonView({ ...OLD, knowledge: '忠臣：沒有額外資訊', plain: PLAIN }, seat);
  assert.deepEqual(v.plain, PLAIN);
  assert.equal(v.main, null);
  assert.deepEqual(v.details.map((d) => d.key), ['reason', 'rule', 'knowledge', 'suspects']);
  assert.equal(v.details[0].text, OLD.reason);
});

test('plain 缺欄位或型別不對：當作沒有，照舊顯示', () => {
  for (const bad of [null, 'text', { know: 'x', read: '', choice: 'y' }, { know: 'x', read: 'y' }, { know: 1, read: 'y', choice: 'z' }]) {
    assert.equal(plainReasonOf({ plain: bad }), null);
    const v = practiceReasonView({ ...OLD, plain: bad }, seat);
    assert.equal(v.main, OLD.reason);
    assert.equal(v.details.some((d) => d.key === 'reason'), false);
  }
});

test('只有嫌疑備註、沒有名單時也列出', () => {
  const v = practiceReasonView({ reason: 'r', suspectsLabel: '紅方嫌疑', suspects: [], suspectsNote: '尚無區分（全員 0.44）' }, seat);
  assert.deepEqual(v.details, [{ key: 'suspects', label: '紅方嫌疑', text: '尚無區分（全員 0.44）' }]);
});
