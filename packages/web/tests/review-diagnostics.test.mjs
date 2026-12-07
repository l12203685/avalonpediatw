import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SEVERITY_ORDER,
  buildPracticeDrillCommand,
  buildWikiDeepLink,
  countDiagnosticsBySeverity,
  filterDiagnostics,
  formatSeatLabel,
  formatWinRateDelta,
  getSeverityMeta,
  sortDiagnostics,
} from '../src/utils/reviewDiagnosticsView.ts';

const SAMPLE_ITEMS = [
  {
    id: 'diag-inacc-1',
    round: 1,
    voteTurn: 2,
    seat: 4,
    role: '忠臣',
    team: 'good',
    severity: 'inaccuracy',
    winRateDelta: -2.4,
    title: 'R1 票型未保留資訊空間',
    summary: '首輪過早全白放行，壓縮後續驗人空間。',
    wikiRefs: [{ id: 'wiki-012', title: '首輪票型基礎' }],
  },
  {
    id: 'diag-blunder-2',
    round: 3,
    voteTurn: 1,
    seat: 10,
    role: '忠臣',
    team: 'good',
    severity: 'blunder',
    winRateDelta: -18.6,
    title: 'R3 關鍵輪漏帶鐵好',
    summary: '0家在兩藍一紅局面誤帶壞人上車，直接丟失賽點。',
    recommendedMove: '改提 1、3、6、0家',
    wikiRefs: [{ id: 'wiki-104', title: 'R3 賽點派隊檢核', section: 'team-check' }],
  },
  {
    id: 'diag-mistake-1',
    round: 2,
    voteTurn: 3,
    seat: 7,
    role: '梅林',
    team: 'good',
    severity: 'mistake',
    winRateDelta: -9.5,
    title: 'R2 過度精準反票暴露視角',
    summary: '在尚未建立邏輯鏈前單獨反票，提高終局被刺風險。',
    wikiRefs: [{ id: 'wiki-055', title: '梅林藏身與票型節奏' }],
  },
  {
    id: 'diag-blunder-1',
    round: 4,
    voteTurn: 4,
    seat: 2,
    role: '派西維爾',
    team: 'good',
    severity: 'blunder',
    winRateDelta: -14.2,
    title: 'R4 強制輪未保住梅林視角',
    summary: '未在四提搶回主導權，導致五提陷入被動。',
  },
];

test('嚴重度規格維持固定順序、台灣繁中標籤與暗色高對比樣式', () => {
  assert.deepEqual(SEVERITY_ORDER, ['blunder', 'mistake', 'inaccuracy']);

  const blunder = getSeverityMeta('blunder');
  const mistake = getSeverityMeta('mistake');
  const inaccuracy = getSeverityMeta('inaccuracy');

  assert.equal(blunder.label, '重大失誤');
  assert.equal(blunder.symbol, '??');
  assert.match(blunder.badgeClass, /bg-rose-950/);
  assert.match(blunder.badgeClass, /text-rose-100/);

  assert.equal(mistake.label, '失誤');
  assert.equal(mistake.symbol, '?');
  assert.match(mistake.badgeClass, /bg-amber-950/);
  assert.match(mistake.badgeClass, /text-amber-100/);

  assert.equal(inaccuracy.label, '微瑕疵');
  assert.equal(inaccuracy.symbol, '?!');
  assert.match(inaccuracy.badgeClass, /bg-sky-950/);
  assert.match(inaccuracy.badgeClass, /text-sky-100/);
});

test('座位稱呼遵循 1家–9家 與 0家 慣例，不出現 10家', () => {
  for (let seat = 1; seat <= 9; seat += 1) {
    assert.equal(formatSeatLabel(seat), `${seat}家`);
  }
  assert.equal(formatSeatLabel(10), '0家');
  assert.equal(formatSeatLabel(0), '0家');
  assert.equal(formatSeatLabel(Number.NaN), '0家');
});

test('勝率落差格式化正確處理負值、正值、零值與非有限數值', () => {
  assert.equal(formatWinRateDelta(-14.2), '-14.2%');
  assert.equal(formatWinRateDelta(-14.24), '-14.2%');
  assert.equal(formatWinRateDelta(-14.26), '-14.3%');
  assert.equal(formatWinRateDelta(3.5), '+3.5%');
  assert.equal(formatWinRateDelta(0), '0.0%');
  assert.equal(formatWinRateDelta(-0.04), '0.0%');
  assert.equal(formatWinRateDelta(Number.NaN), '0.0%');
  assert.equal(formatWinRateDelta(Number.POSITIVE_INFINITY), '0.0%');
});

test('嚴重度排序依 blunder > mistake > inaccuracy 與落差幅度排列且不更動原陣列', () => {
  const originalIds = SAMPLE_ITEMS.map((item) => item.id);
  const sorted = sortDiagnostics(SAMPLE_ITEMS);

  assert.deepEqual(
    sorted.map((item) => item.id),
    ['diag-blunder-2', 'diag-blunder-1', 'diag-mistake-1', 'diag-inacc-1'],
  );
  assert.deepEqual(
    SAMPLE_ITEMS.map((item) => item.id),
    originalIds,
  );
});

test('嚴重度篩選與計數結果正確', () => {
  assert.deepEqual(countDiagnosticsBySeverity(SAMPLE_ITEMS), {
    blunder: 2,
    mistake: 1,
    inaccuracy: 1,
  });

  assert.equal(filterDiagnostics(SAMPLE_ITEMS, 'all').length, 4);
  assert.deepEqual(
    filterDiagnostics(SAMPLE_ITEMS, 'blunder').map((item) => item.id),
    ['diag-blunder-2', 'diag-blunder-1'],
  );
  assert.deepEqual(
    filterDiagnostics(SAMPLE_ITEMS, 'mistake').map((item) => item.id),
    ['diag-mistake-1'],
  );
  assert.deepEqual(
    filterDiagnostics(SAMPLE_ITEMS, 'inaccuracy').map((item) => item.id),
    ['diag-inacc-1'],
  );
});

test('百科深連結正確組裝 #wiki=wiki-NNN 與章節錨點', () => {
  assert.equal(buildWikiDeepLink({ id: 'wiki-104' }), '#wiki=wiki-104');
  assert.equal(
    buildWikiDeepLink({ id: 'wiki-104', section: 'team-check' }),
    '#wiki=wiki-104&sec=team-check',
  );
  assert.equal(buildWikiDeepLink({ id: '   ' }), '#wiki');
});

test('組裝 LINE 與 Discord 模擬瓦 /模擬 指令，保留 0家 與忠臣用語', () => {
  const seatTenItem = SAMPLE_ITEMS[1];
  const lineCmd = buildPracticeDrillCommand(seatTenItem, {
    platform: 'line',
    gameId: 'AV-2026-88',
  });
  assert.equal(lineCmd, '/模擬 R3-1 0家 忠臣 局號:AV-2026-88 重練:改提 1、3、6、0家');
  assert.ok(!lineCmd.includes('10家'));

  const discordCmd = buildPracticeDrillCommand(seatTenItem, {
    platform: 'discord',
    gameId: 'AV-2026-88',
  });
  assert.equal(
    discordCmd,
    '/模擬 回合:R3-1 座位:0家 角色:忠臣 局號:AV-2026-88 重練:改提 1、3、6、0家',
  );

  const customCmd = buildPracticeDrillCommand({
    ...seatTenItem,
    drillCommand: '  /模擬 殘局:R3-CUSTOM-01  ',
  });
  assert.equal(customCmd, '/模擬 殘局:R3-CUSTOM-01');
});

test('空陣列邊界情況安全回傳零值與空清單', () => {
  assert.deepEqual(sortDiagnostics([]), []);
  assert.deepEqual(filterDiagnostics([], 'all'), []);
  assert.deepEqual(filterDiagnostics([], 'blunder'), []);
  assert.deepEqual(countDiagnosticsBySeverity([]), {
    blunder: 0,
    mistake: 0,
    inaccuracy: 0,
  });
});
