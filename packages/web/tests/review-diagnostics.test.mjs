import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SEVERITY_ORDER,
  collectMomentWikiRefs,
  countDiagnosticsBySeverity,
  filterDiagnostics,
  formatDeltaWinRate,
  formatSeatLabel,
  formatWinRateDropPct,
  getMomentKey,
  getSeverityMeta,
  resolveWikiHref,
  roleToTeam,
  selectDrillCommand,
  selectGenericDrillCommand,
  sortDiagnostics,
} from '../src/utils/reviewDiagnosticsView.ts';

/**
 * 測試資料 1-to-1 對齊 packages/server/src/ai/reviewDiagnostics.ts 的 DiagnosedReviewMoment，
 * 所有 wiki ID 皆為 wiki_data.json 真實條目，模擬瓦指令皆為真實 LINE／Discord 語法。
 */
const SAMPLE_MOMENTS = [
  {
    rank: 4,
    eventId: 'evt-inacc-1',
    round: 1,
    attempt: 2,
    stageLabel: '1-2 派票',
    phase: 'team_select',
    seat: 4,
    seatLabel: '4家',
    role: 'loyal',
    roleLabel: '忠臣',
    mistakeTag: 'unjustified_copy_propose',
    mistakeLabel: '無故照派',
    severity: 'inaccuracy',
    severityLabel: '瑕疵',
    deltaWinRate: -0.064,
    winRateDropPct: 6.4,
    diagnosis:
      '1-2 派票，4家（忠臣）對 1、4、6家 在缺乏新資訊驗證的情況下原封不動照派，勝率落差 -6.4%，無法提供有效區間反而像盲目跟風或能力者。',
    actionableTip:
      '面對尚未經任務驗證的前人提議，忠臣應展現自己的區間判讀而非原封不動照派，避免壓縮外置位資訊空間。',
    wiki: {
      id: 'wiki-222',
      title: '跟風與資訊瀑布 - 照派不是新的證據',
      hash: '#wiki=wiki-222',
    },
    relatedWikis: [
      {
        id: 'wiki-24',
        title: '解讀前人派票 - 延伸、修正、尊重、分類與有意識的派票',
        hash: '#wiki=wiki-24',
      },
      {
        id: 'wiki-25',
        title: '角色玩法 - 亞瑟的忠臣',
        hash: '#wiki=wiki-25',
      },
    ],
    drill: {
      line: '/模擬 K7Q2M 1-2',
      discord: '/模擬 題號:K7Q2M 1-2',
      label: '重練原局 K7Q2M 1-2',
      genericLine: '/模擬 忠臣',
      genericDiscord: '/模擬 角色:忠臣',
    },
  },
  {
    rank: 1,
    eventId: 'evt-blunder-2',
    round: 3,
    attempt: 5,
    stageLabel: '3-5 尾派',
    phase: 'team_select',
    seat: 10,
    seatLabel: '0家',
    role: 'merlin',
    roleLabel: '梅林',
    mistakeTag: 'general_blunder',
    mistakeLabel: '關鍵勝率驟降',
    severity: 'blunder',
    severityLabel: '嚴重失誤',
    deltaWinRate: -0.246,
    winRateDropPct: 24.6,
    diagnosis:
      '3-5 尾派，0家（梅林）對 1、3、6、0家 成為本局關鍵轉折點，勝率落差 -24.6%，決策偏離當下公開資訊的最佳勝率路線。',
    actionableTip:
      '回頭檢查當下公開區間與剩餘隊伍組合，確認這一步是否與既有資訊矛盾或過度暴露陣營視角。',
    wiki: {
      id: 'wiki-206',
      title: '尾家 - 強制局的派法與控尾、洗尾、保尾',
      hash: '#wiki=wiki-206',
    },
    relatedWikis: [
      {
        id: 'wiki-175',
        title: '角色玩法 - 梅林',
        hash: '#wiki=wiki-175',
      },
      {
        id: 'wiki-90',
        title: '常見錯誤 - 派票、黑白球、湖中、觀念與品格',
        hash: '#wiki=wiki-90',
      },
    ],
    drill: {
      line: '/模擬 K7Q2M 3-5',
      discord: '/模擬 題號:K7Q2M 3-5',
      label: '重練原局 K7Q2M 3-5',
      genericLine: '/模擬 3-5 梅林',
      genericDiscord: '/模擬 局面:3-5 角色:梅林',
    },
  },
  {
    rank: 3,
    eventId: 'evt-mistake-1',
    round: 2,
    stageLabel: '第 2 局・第 1 次湖中',
    phase: 'lake',
    seat: 7,
    seatLabel: '7家',
    role: 'loyal',
    roleLabel: '忠臣',
    mistakeTag: 'lake_mischeck_or_expose',
    mistakeLabel: '湖中誤驗／自曝',
    severity: 'mistake',
    severityLabel: '明顯失誤',
    deltaWinRate: -0.115,
    winRateDropPct: 11.5,
    diagnosis:
      '第 2 局・第 1 次湖中，7家（忠臣）持湖指向 2家 造成資訊浪費或視角自曝，勝率落差 -11.5%，讓對手更容易鎖定身分區間。',
    actionableTip:
      '持湖優先檢驗能切開區間的關鍵未知人選；除了「還湖」外，不要浪費湖權去驗公開確定的鐵好或鐵壞。',
    wiki: {
      id: 'wiki-147',
      title: '湖中女神 - 規則、湖誰、怎麼讀與各比分的湖法',
      hash: '#wiki=wiki-147',
    },
    relatedWikis: [
      {
        id: 'wiki-90',
        title: '常見錯誤 - 派票、黑白球、湖中、觀念與品格',
        hash: '#wiki=wiki-90',
      },
      {
        id: 'wiki-66',
        title: '邏輯與經驗 - 本站標記、鐵邏輯、正邏輯與反邏輯',
        hash: '#wiki=wiki-66',
      },
    ],
    drill: {
      line: '/模擬 湖1',
      discord: '/模擬 局面:湖1',
      label: '重練湖中題（前局 1 敗）',
    },
  },
  {
    rank: 2,
    eventId: 'evt-blunder-1',
    round: 1,
    attempt: 5,
    stageLabel: '1-5 尾派',
    phase: 'team_select',
    seat: 2,
    seatLabel: '2家',
    role: 'merlin',
    roleLabel: '梅林',
    mistakeTag: 'r1_5_merlin_leak',
    mistakeLabel: '1-5 梅林洩露',
    severity: 'blunder',
    severityLabel: '嚴重失誤',
    deltaWinRate: -0.182,
    winRateDropPct: 18.2,
    diagnosis:
      '1-5 尾派，2家（梅林）對 2、5、8家 過度釋放超前資訊，勝率落差 -18.2%，與忠臣公開視角脫節，大幅提高賽後遭刺客鎖定的風險。',
    actionableTip:
      '梅林在 1-5 尾派應先對齊忠臣公開視角再微調，避免毫無鋪陳地精準繞開所有紅方而讓刺客直接鎖定。',
    wiki: {
      id: 'wiki-175',
      title: '角色玩法 - 梅林',
      hash: '#wiki=wiki-175',
    },
    relatedWikis: [
      {
        id: 'wiki-205',
        title: '開局與派票位置 - 從 1-1 到 2-5（含開藍後三加一還是拆車）',
        hash: '#wiki=wiki-205',
      },
      {
        id: 'wiki-223',
        title: '派隊就是說話 - 合作溝通、讓隊友讀懂、刺客也在聽',
        hash: '#wiki=wiki-223',
      },
    ],
    drill: {
      line: '/模擬 1-5 梅林',
      discord: '/模擬 局面:1-5 角色:梅林',
      label: '重練 1-5 梅林尾派',
    },
  },
];

test('嚴重度規格與後端 severityLabel（嚴重失誤／明顯失誤／瑕疵）1-to-1 對齊', () => {
  assert.deepEqual(SEVERITY_ORDER, ['blunder', 'mistake', 'inaccuracy']);

  const blunder = getSeverityMeta('blunder');
  const mistake = getSeverityMeta('mistake');
  const inaccuracy = getSeverityMeta('inaccuracy');

  assert.equal(blunder.label, '嚴重失誤');
  assert.equal(blunder.symbol, '??');
  assert.match(blunder.badgeClass, /bg-rose-950/);
  assert.match(blunder.badgeClass, /text-rose-100/);

  assert.equal(mistake.label, '明顯失誤');
  assert.equal(mistake.symbol, '?');
  assert.match(mistake.badgeClass, /bg-amber-950/);
  assert.match(mistake.badgeClass, /text-amber-100/);

  assert.equal(inaccuracy.label, '瑕疵');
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

test('角色推導陣營正確區分好人與壞人', () => {
  assert.equal(roleToTeam('merlin'), 'good');
  assert.equal(roleToTeam('percival'), 'good');
  assert.equal(roleToTeam('loyal'), 'good');
  assert.equal(roleToTeam('assassin'), 'evil');
  assert.equal(roleToTeam('morgana'), 'evil');
  assert.equal(roleToTeam('mordred'), 'evil');
  assert.equal(roleToTeam('oberon'), 'evil');
  assert.equal(roleToTeam('minion'), 'evil');
  assert.equal(roleToTeam(undefined), null);
});

test('deltaWinRate（0–1 小數）與 winRateDropPct 格式化正確處理負值、正值、零值與異常值', () => {
  assert.equal(formatDeltaWinRate(-0.246), '-24.6%');
  assert.equal(formatDeltaWinRate(-0.1424), '-14.2%');
  assert.equal(formatDeltaWinRate(-0.1426), '-14.3%');
  assert.equal(formatDeltaWinRate(0.035), '+3.5%');
  assert.equal(formatDeltaWinRate(0), '0.0%');
  assert.equal(formatDeltaWinRate(-0.0004), '0.0%');
  assert.equal(formatDeltaWinRate(Number.NaN), '0.0%');
  assert.equal(formatDeltaWinRate(Number.POSITIVE_INFINITY), '0.0%');

  assert.equal(formatWinRateDropPct(24.6), '-24.6%');
  assert.equal(formatWinRateDropPct(0), '0.0%');
  assert.equal(formatWinRateDropPct(-5), '0.0%');
  assert.equal(formatWinRateDropPct(Number.NaN), '0.0%');
});

test('嚴重度排序依 blunder > mistake > inaccuracy 與落差幅度排列且不更動原陣列', () => {
  const originalIds = SAMPLE_MOMENTS.map((m) => m.eventId);
  const sorted = sortDiagnostics(SAMPLE_MOMENTS);

  assert.deepEqual(
    sorted.map((m) => m.eventId),
    ['evt-blunder-2', 'evt-blunder-1', 'evt-mistake-1', 'evt-inacc-1'],
  );
  assert.deepEqual(
    SAMPLE_MOMENTS.map((m) => m.eventId),
    originalIds,
  );
});

test('嚴重度篩選與計數結果正確', () => {
  assert.deepEqual(countDiagnosticsBySeverity(SAMPLE_MOMENTS), {
    blunder: 2,
    mistake: 1,
    inaccuracy: 1,
  });

  assert.equal(filterDiagnostics(SAMPLE_MOMENTS, 'all').length, 4);
  assert.deepEqual(
    filterDiagnostics(SAMPLE_MOMENTS, 'blunder').map((m) => m.eventId),
    ['evt-blunder-2', 'evt-blunder-1'],
  );
  assert.deepEqual(
    filterDiagnostics(SAMPLE_MOMENTS, 'mistake').map((m) => m.eventId),
    ['evt-mistake-1'],
  );
  assert.deepEqual(
    filterDiagnostics(SAMPLE_MOMENTS, 'inaccuracy').map((m) => m.eventId),
    ['evt-inacc-1'],
  );
});

test('百科連結直接使用後端真實 hash（wiki-175 / wiki-147 / wiki-206）並去重合併相關條目', () => {
  const seatTenMoment = SAMPLE_MOMENTS[1];
  assert.equal(resolveWikiHref(seatTenMoment.wiki), '#wiki=wiki-206');

  const merged = collectMomentWikiRefs({
    wiki: seatTenMoment.wiki,
    relatedWikis: [seatTenMoment.wiki, ...seatTenMoment.relatedWikis],
  });
  assert.deepEqual(
    merged.map((ref) => ref.id),
    ['wiki-206', 'wiki-175', 'wiki-90'],
  );

  assert.equal(
    resolveWikiHref({ id: 'wiki-147', hash: '#wiki=wiki-147' }),
    '#wiki=wiki-147',
  );
});

test('直接選取後端產出的 LINE／Discord 模擬瓦指令與通用同題型備援指令', () => {
  const gameSpecificMoment = SAMPLE_MOMENTS[1];
  assert.equal(selectDrillCommand(gameSpecificMoment.drill, 'line'), '/模擬 K7Q2M 3-5');
  assert.equal(selectDrillCommand(gameSpecificMoment.drill, 'discord'), '/模擬 題號:K7Q2M 3-5');
  assert.equal(selectGenericDrillCommand(gameSpecificMoment.drill, 'line'), '/模擬 3-5 梅林');
  assert.equal(
    selectGenericDrillCommand(gameSpecificMoment.drill, 'discord'),
    '/模擬 局面:3-5 角色:梅林',
  );

  const genericOnlyMoment = SAMPLE_MOMENTS[2];
  assert.equal(selectDrillCommand(genericOnlyMoment.drill, 'line'), '/模擬 湖1');
  assert.equal(selectDrillCommand(genericOnlyMoment.drill, 'discord'), '/模擬 局面:湖1');
  assert.equal(selectGenericDrillCommand(genericOnlyMoment.drill, 'line'), null);
  assert.equal(selectGenericDrillCommand(genericOnlyMoment.drill, 'discord'), null);
});

test('getMomentKey 優先使用 eventId，缺漏時退回穩定組合鍵', () => {
  assert.equal(getMomentKey(SAMPLE_MOMENTS[0]), 'evt-inacc-1');
  const { eventId: _omitted, ...withoutEventId } = SAMPLE_MOMENTS[1];
  assert.equal(getMomentKey(withoutEventId), '1-3-5-team_select-10');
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
