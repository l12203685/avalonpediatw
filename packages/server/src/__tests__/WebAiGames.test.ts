/**
 * 網站「百科AI 對局」頁的純函式（packages/web/src/utils/aiGames.ts；web 沒有測試執行器，在這裡測）與 #ai-games 深連結。
 * 虛構的一局（測試玩家N、百科AI_21）。網站的型別要跟伺服器的 trace 對得上：這裡直接拿伺服器格式的 trace 餵網站函式。
 */
import { AI_DECISION_KINDS, AI_DECISION_KIND_LABEL, decisionWhere } from '@avalon/shared';
import { describe, expect, it } from 'vitest';
import {
  aiGamesHash, decisionKindText, decisionWhereText, parseAiGameName, parseAiGamesHash, resultText, reviewSections, type AiGameTrace as WebTrace,
} from '../../../web/src/utils/aiGames';
import { aiGameRecordGame } from '../../../web/src/utils/recordAdapters';
import { recordsText } from '../../../web/src/utils/records';
import { PUBLIC_STATS_STATES, parseStatsHash } from '../../../web/src/utils/statsLinks';
import { AI_GAME_FORMAT, AI_GAME_VERSION, aiGameThreadName, type AiGameTrace } from '../services/aiGameTrace';

const TRACE: AiGameTrace = {
  format: AI_GAME_FORMAT, version: AI_GAME_VERSION, source: 'signage-cloud',
  room: 'Room-1460', title: '週四練習團', startedAt: '2026-11-05T13:05:00.000Z', endedAt: '2026-11-05T13:40:00.000Z', winner: 'good',
  seats: [{ seat: 3, name: '百科AI_21', role: '派西維爾', team: 'good', ai: true }, { seat: 10, name: '', role: '刺客', team: 'evil', ai: false }],
  proposals: [
    { round: 1, attempt: 1, leader: 1, team: [1, 3, 10], approve: [1, 3, 10, 6, 8, 9], reject: [2, 4, 5, 7], approved: true, forced: false },
    { round: 2, attempt: 1, leader: 2, team: [2, 3, 5, 6], approve: [2], reject: [1, 3, 4, 5, 6, 7, 8, 9, 10], approved: false, forced: false },
  ],
  missions: [{ round: 1, team: [1, 3, 10], fails: 0, result: 'success' }],
  lakes: [{ round: 2, holder: 10, target: 3, claim: null }],
  assassination: { target: 5, hit: false },
  decisions: [
    { id: 1, at: 1, round: 1, attempt: 1, kind: 'vote', seat: 3, nick: '百科AI_21', role: 'percival', team: 'good', action: '贊成', detail: { vote: true }, reason: '贊成：…', source: 'agent' },
    { id: 2, at: 2, round: 1, attempt: 1, kind: 'mission', seat: 3, nick: '百科AI_21', role: 'percival', team: 'good', action: '出成功', detail: { card: 'success' }, reason: '好人只能出成功', source: 'agent' },
    { id: 3, at: 3, round: 2, attempt: 1, kind: 'vote', seat: 3, nick: '百科AI_21', role: 'percival', team: 'good', action: '反對', detail: { vote: false }, reason: '反對：…', source: 'fallback' },
    { id: 4, at: 4, round: 2, attempt: 0, kind: 'declare', seat: 3, nick: '百科AI_21', role: 'percival', team: 'good', action: '宣告 4家 是好人', detail: {}, reason: '…', source: 'agent' },
  ],
  notes: [],
};
// 伺服器格式的 trace 直接當網站格式用（結構要相容）
const WEB: WebTrace = TRACE;

describe('#ai-games 深連結', () => {
  it('清單與打開一局；免登入頁', () => {
    expect(parseAiGamesHash('#ai-games')).toEqual({ id: null });
    expect(parseAiGamesHash('#aigames')).toEqual({ id: null });
    expect(parseAiGamesHash('#ai-games=1570000000000000001')).toEqual({ id: '1570000000000000001' });
    expect(parseAiGamesHash('#ai-games=abc')).toBeNull();
    expect(parseAiGamesHash('#records')).toBeNull();
    expect(aiGamesHash('1570000000000000001')).toBe('#ai-games=1570000000000000001');
    expect(aiGamesHash()).toBe('#ai-games');
    expect(parseStatsHash('#ai-games')).toEqual({ kind: 'aiGames', id: null });
    expect(parseStatsHash('#ai-games=1570000000000000001')).toEqual({ kind: 'aiGames', id: '1570000000000000001' });
    expect(PUBLIC_STATS_STATES.has('aiGames')).toBe(true);
  });
});

describe('清單與回顧', () => {
  it('討論串標題 → 時間與房間（伺服器組的標題讀得回來）', () => {
    expect(parseAiGameName(aiGameThreadName(TRACE))).toEqual({ when: '2026-11-05 21:05', where: '週四練習團／Room-1460' });
    expect(parseAiGameName('百科AI對局 奇怪的標題')).toEqual({ when: '', where: '奇怪的標題' });
  });

  it('依局分段：提議的公開紀錄＋百科AI 的決定；任務、湖、刺殺', () => {
    const s = reviewSections(WEB);
    expect(s.map((x) => x.title)).toEqual(['第 1 局', '第 2 局', '刺殺']);
    expect(s[0].blocks.map((b) => [b.title, b.decisions.map((d) => d.id)])).toEqual([['第 1 次提議', [1]], ['任務', [2]]]);
    // 文字牌譜（牌譜紀錄同一套）：隊伍＋內黑／外白記號、任務 ooo、湖 0>3 ?
    expect(s[0].blocks[0].facts[0]).toEqual({ lead: '隊長 1 過', line: '130 689+' });
    expect(s[0].blocks[1].facts[0]).toEqual({ lead: '130', line: 'ooo', roundIndex: 0 });
    expect(s[1].blocks.map((b) => b.title)).toEqual(['第 1 次提議', '湖']);
    expect(s[1].blocks[1].facts[0]).toEqual({ lead: '', line: '0>3 ?' });
    expect(s[2].blocks[0].facts[0]).toEqual({ lead: '刺客刺 5家，沒中', line: '' });
  });

  it('整局牌譜圖：trace → RecordGame（隊長照記的、配置六碼、刺殺、結果）', () => {
    const g = aiGameRecordGame(WEB);
    expect(g.seats).toBe(10);
    expect(g.leaders).toEqual([['1'], ['2']]);
    expect(g.config).toBe('0???3?');
    expect(g.assassination).toBe('5');
    expect(g.outcome).toBe('三藍活');
    expect(recordsText(g).split('\n').slice(0, 6)).toEqual(['130 689+', 'ooo', '2356 356-', '0>3 ?', '0???3?', '刺客刺殺:5']);
  });

  it('篩選：只留符合的決定，沒有決定的段落不顯示', () => {
    const s = reviewSections(WEB, (d) => d.kind === 'vote', true);
    expect(s.map((x) => x.title)).toEqual(['第 1 局', '第 2 局']);
    expect(s.flatMap((x) => x.blocks.flatMap((b) => b.decisions.map((d) => d.id)))).toEqual([1, 3]);
  });

  it('結果、位置、座位文字', () => {
    expect(resultText(WEB)).toBe('藍方勝（任務 藍 1：紅 0，刺客刺 5家 沒中）');
    expect(decisionWhere(WEB.decisions[3])).toBe('第 2 局任務後');
    expect(decisionWhere(WEB.decisions[1])).toBe('第 1 局第 1 次任務');
  });

  it('決策卡標頭的位置不重複種類（#560：刺殺那一步以前是「刺殺 … 刺殺」）', () => {
    for (const kind of AI_DECISION_KINDS) {
      expect(decisionWhere({ kind, round: 2, attempt: 1 }), kind).not.toBe(AI_DECISION_KIND_LABEL[kind]);
    }
    expect(decisionWhere({ kind: 'assassinate', round: 0, attempt: 0 })).toBe('');
  });

  it('網站照語言顯示的種類與位置，中文和伺服器共用的那一份一樣', () => {
    for (const kind of AI_DECISION_KINDS) {
      expect(decisionKindText(kind)).toBe(AI_DECISION_KIND_LABEL[kind]);
      for (const attempt of [0, 3]) expect(decisionWhereText({ kind, round: 2, attempt })).toBe(decisionWhere({ kind, round: 2, attempt }));
    }
  });
});
