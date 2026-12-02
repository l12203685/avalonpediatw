/**
 * 網站「百科主控台」（#console）的純函式（packages/web/src/utils/siteConsole.ts；web 沒有測試執行器，在這裡測）與深連結。
 * Issue 內容是編的。
 */
import { describe, expect, it } from 'vitest';
import {
  changedConceptFields, checklistProgress, cleanSuggestion, conceptConflict, decisionKind, hasLink, isRuling, loadDrafts,
  saveDrafts, saveStateLabel, shortTitle, sortDecisionCards, yamlField, type GhIssue,
} from '../../../web/src/utils/siteConsole';
import { parseStatsHash } from '../../../web/src/utils/statsLinks';

const issue = (n: number, title: string, body: string, updated: string): GhIssue => ({
  number: n, title, body, html_url: `https://github.com/x/y/issues/${n}`, comments: 0, updated_at: updated, created_at: updated,
});

describe('站長決定 Issue', () => {
  it('分辨索引、待決定、站長指示', () => {
    expect(decisionKind('[站長決定][索引] 待站長決定清單')).toBe('index');
    expect(decisionKind('[站長決定] 20 局問題牌譜怎麼處理')).toBe('decision');
    expect(decisionKind('[站長指示] 先做 A')).toBe('instruction');
    expect(decisionKind('別的')).toBe('other');
    expect(shortTitle('[站長決定][索引] 待站長決定清單')).toBe('待站長決定清單');
  });

  it('讀最後一段 yaml 的 decision_id 與勾選進度', () => {
    const body = '說明\n- [x] 一\n- [ ] 二\n* [X] 三\n```yaml\ndecision_id: old\n```\n```yaml\ndecision_id: games/S270\nrecommended: "A"\n```';
    expect(yamlField(body, 'decision_id')).toBe('games/S270');
    expect(yamlField(body, 'recommended')).toBe('A');
    expect(yamlField('沒有 yaml', 'decision_id')).toBeNull();
    expect(checklistProgress(body)).toEqual({ checked: 2, total: 3 });
  });

  it('索引放最後、其餘新的在前，PR 不列', () => {
    const cards = sortDecisionCards([
      issue(307, '[站長決定][索引] 清單', '', '2026-12-02T05:00:00Z'),
      issue(301, '[站長決定] 舊的', '', '2026-12-01T00:00:00Z'),
      issue(305, '[站長決定] 新的', '', '2026-12-02T01:00:00Z'),
      { ...issue(299, 'PR', '', '2026-12-03T00:00:00Z'), pull_request: {} },
    ]);
    expect(cards.map((c) => c.number)).toEqual([305, 301, 307]);
  });

  it('只有第一行是「站長裁定：」的留言算裁定', () => {
    expect(isRuling('站長裁定：選 A\n轉錄：…')).toBe(true);
    expect(isRuling('  站長裁定:選 A')).toBe(true);
    expect(isRuling('我覺得\n站長裁定：選 A')).toBe(false);
    expect(isRuling(null)).toBe(false);
  });
});

describe('意見', () => {
  it('網站送出的意見拿掉開頭的「站長裁定：」（網站意見永遠不算裁定）', () => {
    expect(cleanSuggestion('站長裁定：選 A\r\n理由')).toBe('選 A\n理由');
    expect(isRuling(cleanSuggestion('站長裁定：選 A'))).toBe(false);
  });

  it('擋連結', () => {
    expect(hasLink('看 https://spam.example')).toBe(true);
    expect(hasLink('www.example')).toBe(true);
    expect(hasLink('buy-now.com')).toBe(true);
    expect(hasLink('第 1 局 158，3家記錯')).toBe(false);
  });

  it('草稿讀寫壞掉時當作沒有', () => {
    const mem = new Map<string, string>();
    const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    saveDrafts({ 'issue:1': '草稿', empty: '' }, st);
    expect(loadDrafts(st)).toEqual({ 'issue:1': '草稿' });
    mem.set('site-console-drafts-v1', '{壞掉');
    expect(loadDrafts(st)).toEqual({});
    expect(loadDrafts(null)).toEqual({});
    expect(() => saveDrafts({}, { setItem: () => { throw new Error('quota'); } })).not.toThrow();
  });

  it('存檔狀態的字', () => {
    expect(saveStateLabel({ kind: 'dirty' })).toBe('還沒送出');
    expect(saveStateLabel({ kind: 'failed', reason: '連不到' })).toBe('儲存失敗：連不到');
    expect(saveStateLabel({ kind: 'saved', at: '2026-12-02T04:05:00Z', detail: '排進待處理' })).toBe('已儲存 12/2 12:05（排進待處理）');
  });
});

describe('觀念卡修改：別處改過就不寫', () => {
  const base = { 情境: 'a', 觀念: 'b', 應用: 'c' };
  it('改了哪幾欄（空白不算）', () => {
    expect(changedConceptFields(base, { 情境: 'a ', 觀念: 'B', 應用: 'c' })).toEqual(['觀念']);
  });
  it('卡庫在開始改之後被改過', () => {
    expect(conceptConflict(base, base)).toEqual([]);
    expect(conceptConflict(base, { ...base, 應用: 'x' })).toEqual(['應用']);
  });
});

describe('#console 深連結', () => {
  it.each(['#console', '#site-console', '#主控台'])('%s → 百科主控台', (h) => {
    expect(parseStatsHash(h)).toEqual({ kind: 'siteConsole' });
  });
});
