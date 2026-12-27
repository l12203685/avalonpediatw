/**
 * 網站「百科主控台」（#console）的純函式（packages/web/src/utils/siteConsole.ts；web 沒有測試執行器，在這裡測）與深連結。
 * Issue 內容是編的。意見改用 GitHub（站長 2026-12-02）：網址、預先寫好的留言、局號對到哪張 Issue、表單選項和網站一致。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GAME_FIX_OPTION, NEW_ISSUE_URL_MAX, OWNER_LOGIN, changedConceptFields, checklistProgress, cleanSuggestion, conceptConflict,
  conceptFeedbackIssue, decisionKind, extractJoinPrompt, feedbackIssue, gameFixComment, gameFixNewIssue, gameFixSummary, isOwnerRuling, isRuling,
  isSiteFeedbackIssue, issueComment, issueForGame, loadDrafts, mentionsId, newIssueUrl, saveDrafts, shortTitle, sortDecisionCards,
  splitProblemGames, yamlField, type GhIssue,
} from '../../../web/src/utils/siteConsole';
import { setTxLocale } from '../../../web/src/i18n/tx';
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

const TEMPLATE_DIR = join(__dirname, '../../../../.github/ISSUE_TEMPLATE');
/** 讀 repo 裡的文字檔；Windows 的工作樹可能是 CRLF（autocrlf），一律當 LF 讀（#561）。 */
const readText = (file: string): string => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
/** 表單裡某個 dropdown 的選項（不靠 yaml 套件：照我們自己寫的縮排讀）。 */
function dropdownOptions(file: string, id: string): string[] {
  const src = readText(join(TEMPLATE_DIR, file));
  const block = src.split(/\n {2}- type: /).find((b) => new RegExp(`\\n\\s+id: ${id}\\n`).test(b)) ?? '';
  const opts = block.split('options:')[1]?.split('validations:')[0] ?? '';
  return [...opts.matchAll(/^\s+- (.+)$/gm)].map((m) => m[1].trim());
}
const fieldIds = (file: string): string[] => [...readText(join(TEMPLATE_DIR, file)).matchAll(/^\s+id: (\S+)$/gm)].map((m) => m[1]);
const params = (url: string): Record<string, string> => Object.fromEntries(new URL(url).searchParams.entries());

describe('意見改用 GitHub', () => {
  it('預先寫好的字拿掉開頭的「站長裁定：」', () => {
    expect(cleanSuggestion('站長裁定：選 A\r\n理由')).toBe('選 A\n理由');
    expect(issueComment('站長裁定：選 A')).toBe('意見：選 A');
    expect(isRuling(issueComment('站長裁定：選 A'))).toBe(false);
    expect(issueComment('  ')).toBe('');
  });

  it('只有站長本人帳號的「站長裁定：」才算裁定', () => {
    expect(isOwnerRuling({ body: '站長裁定：A\n轉錄：ChatGPT', user: { login: OWNER_LOGIN } })).toBe(true);
    expect(isOwnerRuling({ body: '站長裁定：A', user: { login: 'someone-else' } })).toBe(false);
    expect(isOwnerRuling({ body: '站長裁定：A', user: null })).toBe(false);
    expect(isOwnerRuling({ body: '我同意 A', user: { login: OWNER_LOGIN } })).toBe(false);
  });

  it('牌譜修正的一句話：只有局號與座位', () => {
    expect(gameFixSummary({ gameId: 'S515', action: 'sheet' })).toBe('建議：S515 以試算表為準');
    expect(gameFixSummary({ gameId: 'S20', action: 'exclude' })).toBe('建議：S20 這局不要記');
    expect(gameFixSummary({ gameId: 'S1623', action: 'same', otherId: '1296135863243247616' })).toBe('建議：S1623 和 1296135863243247616 是同一局');
    expect(gameFixSummary({ gameId: 'S659', action: 'seat', seat: 10, otherId: 'S968', otherSeat: 3 })).toBe('建議：S659 的 0家 其實是 S968 的 3家那位');
    expect(gameFixSummary({ gameId: 'S659', action: 'seat', seat: 4 })).toBe('建議：S659 的 4家 寫錯');
    expect(gameFixSummary({ gameId: 'S58', action: 'other' })).toBe('建議（其他）：S58');
  });

  it('介面換成英文，送到 GitHub 的字還是中文', () => {
    setTxLocale('en');
    try {
      const fix = { gameId: 'S659', action: 'seat', seat: 10, otherId: 'S968', otherSeat: 3 } as const;
      expect(gameFixSummary(fix)).toBe('建議：S659 的 0家 其實是 S968 的 3家那位');
      expect(params(gameFixNewIssue(fix).url)).toMatchObject({ fix: '座位寫錯', seat: '0家 → S968 的 3家' });
    } finally {
      setTxLocale('zh-TW');
    }
  });

  it('貼到既有 Issue 的留言：補充接在後面，重打的紀錄放程式碼區塊', () => {
    expect(gameFixComment({ gameId: 'S515', action: 'sheet' }, '')).toBe('建議：S515 以試算表為準');
    expect(gameFixComment({ gameId: 'S515', action: 'sheet' }, '試算表有照片')).toBe('建議：S515 以試算表為準\n補充：試算表有照片');
    expect(gameFixComment({ gameId: 'S20', action: 'retype' }, '1 158 ooo')).toBe('建議：S20 重打紀錄\n\n```\n1 158 ooo\n```');
  });

  it('還沒有 Issue：開 game-fix.yml，帶入局號、動作、座位', () => {
    const { url, dropped } = gameFixNewIssue({ gameId: 'S659', action: 'seat', seat: 3, otherId: 'S968', otherSeat: 5 });
    expect(url.startsWith('https://github.com/l12203685/avalonpediatw/issues/new?')).toBe(true);
    expect(params(url)).toEqual({
      template: 'game-fix.yml', title: '[牌譜修正] S659 的 3家 其實是 S968 的 5家那位', game_id: 'S659', fix: '座位寫錯', seat: '3家 → S968 的 5家',
    });
    expect(dropped).toEqual([]);
    expect(params(gameFixNewIssue({ gameId: 'S515', action: 'sheet' }).url).title).toBe('[牌譜修正] S515 以試算表為準');
  });

  it('網址太長就不帶最後的長欄位（畫面上改成複製）', () => {
    const long = '1 158 ooo xxo\n'.repeat(800);
    const r = gameFixNewIssue({ gameId: 'S20', action: 'retype' }, long);
    expect(r.url.length).toBeLessThanOrEqual(NEW_ISSUE_URL_MAX);
    expect(r.dropped).toEqual(['note']);
    expect(params(r.url).game_id).toBe('S20');
  });

  it('表單欄位 id 與下拉選項和網站一致', () => {
    expect(dropdownOptions('game-fix.yml', 'fix')).toEqual(Object.values(GAME_FIX_OPTION));
    expect(fieldIds('game-fix.yml')).toEqual(expect.arrayContaining(['game_id', 'fix', 'seat', 'note']));
    expect(fieldIds('feedback.yml')).toEqual(expect.arrayContaining(['area', 'target', 'details']));
    const areas = dropdownOptions('feedback.yml', 'area');
    expect(areas).toEqual(expect.arrayContaining(['網站', 'AI騎士', '觀念卡']));
    expect(params(feedbackIssue('好用').url).area).toBe('網站');
    expect(areas).toContain(params(conceptFeedbackIssue('c1', { 情境: 'a', 觀念: 'b', 應用: 'c' }, { 情境: 'a', 觀念: 'B', 應用: 'c' }).url).area);
    expect(readText(join(TEMPLATE_DIR, 'config.yml'))).toMatch(/^blank_issues_enabled: true$/m);
  });

  it('觀念卡與一般意見的新 Issue', () => {
    const c = params(conceptFeedbackIssue('c1', { 情境: 'a', 觀念: 'b', 應用: 'c' }, { 情境: 'a', 觀念: 'B', 應用: 'c' }, '比較清楚').url);
    expect(c.template).toBe('feedback.yml');
    expect(c.title).toBe('[意見] 觀念卡 c1：改觀念');
    expect(c.details).toBe('觀念\n- 原本：b\n- 改成：B\n\n為什麼：比較清楚');
    const g = params(feedbackIssue('站長裁定：首頁字太小\n手機上看不清楚').url);
    expect(g.title).toBe('[意見] 首頁字太小');
    expect(g.details).toBe('首頁字太小\n手機上看不清楚');
    expect(params(newIssueUrl('feedback.yml', 'x', { area: '網站', target: '  ' }).url)).not.toHaveProperty('target');
  });

  it('局號對到哪一張「站長決定」Issue（S20 不會配到 S2005；索引不算）', () => {
    expect(mentionsId('- [ ] S2005（2025-02-02）', 'S20')).toBe(false);
    expect(mentionsId('- [ ] S20：第 1 局', 'S20')).toBe(true);
    expect(mentionsId('試算表 S864，', 'S864')).toBe(true);
    const issues = [
      issue(307, '[站長決定][索引] 清單', 'S20 S2005', '2026-12-02T05:00:00Z'),
      issue(304, '[站長決定] 20 局問題牌譜', '- [ ] S20：…\n- [ ] S2005', '2026-12-02T01:00:00Z'),
      issue(305, '[站長決定] 座位寫錯', '(S659、S968)', '2026-12-02T01:00:00Z'),
    ];
    expect(issueForGame('S20', issues)).toBe(304);
    expect(issueForGame('S968', issues)).toBe(305);
    expect(issueForGame('S1', issues)).toBeNull();
  });

  it('網站開的 Issue 用標題分辨', () => {
    expect(isSiteFeedbackIssue({ title: '[意見] 首頁' })).toBe(true);
    expect(isSiteFeedbackIssue({ title: '[牌譜修正] S20 這局不要記' })).toBe(true);
    expect(isSiteFeedbackIssue({ title: '[站長決定] x' })).toBe(false);
    expect(isSiteFeedbackIssue({ title: '[意見] PR', pull_request: {} })).toBe(false);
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
});

describe('三步驟加入：網站即時讀 docs/JOIN_PROMPT.md 的那段話', () => {
  it('拿「貼給 AI」標題底下的第一段程式碼區塊', () => {
    const md = '# x\n\n```\n不是這段\n```\n\n## 貼給 AI 的整段文字\n\n```\n第一行\n第二行 `code`\n```\n\n```\n也不是\n```\n';
    expect(extractJoinPrompt(md)).toBe('第一行\n第二行 `code`');
    expect(extractJoinPrompt('沒有區塊')).toBeNull();
  });
  it('repo 裡的 JOIN_PROMPT.md 拿得到，內容提到 repo 與站長裁定', () => {
    const p = extractJoinPrompt(readText(join(__dirname, '../../../../docs/JOIN_PROMPT.md')));
    expect(p).toContain('github.com/l12203685/avalonpediatw');
    expect(p).toContain('站長裁定');
    expect(p).not.toContain('```');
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

describe('有問題的局：站長裁定過的不留在待處理', () => {
  const g = (id: string, group: string): { id: string; group: string } => ({ id, group });
  const h = (id: string, kind: string): { id: string; kind: string } => ({ id, kind });
  const ids = (xs: readonly { id: string }[]): string[] => xs.map((x) => x.id);

  it('裁定不記錄的局在已處理，帶著那一局的紀錄；規則自動排除、沒裁定的留在待處理', () => {
    const { open, settled } = splitProblemGames([g('X1', 'excluded'), g('X2', 'excluded')], [h('X1', 'exclude'), h('X3', 'set')]);
    expect(ids(open)).toEqual(['X2']);
    expect(settled).toEqual([{ ruling: h('X1', 'exclude'), game: g('X1', 'excluded') }, { ruling: h('X3', 'set'), game: null }]);
  });
  it('更正過卻還檢查出問題的局只在待處理', () => {
    const { open, settled } = splitProblemGames([g('X1', 'error'), g('X2', 'dup')], [h('X1', 'set'), h('X2', 'dup')]);
    expect(ids(open)).toEqual(['X1', 'X2']);
    expect(settled).toEqual([]);
  });
  it('裁定之後補上 Discord 貼文、公開局號換了，還是對得到', () => {
    const merged = { id: '900', group: 'excluded', sourceLabel: 'X1、900' };
    const broken = { id: '901', group: 'error', sourceLabel: '試算表 X2、Discord 901' };
    const { open, settled } = splitProblemGames([merged, broken], [h('X1', 'exclude'), h('X2', 'set')]);
    expect(ids(open)).toEqual(['901']);
    expect(settled).toEqual([{ ruling: h('X1', 'exclude'), game: merged }]);
  });
  it('repo 現在的清單：每一局只在一邊、沒有少，待處理沒有裁定不記錄的局', () => {
    const data = JSON.parse(readText(join(__dirname, '../../../../docs/data/problem_games.json'))) as {
      games: { id: string; group: string }[]; handled: { id: string; kind: string }[];
    };
    const { open, settled } = splitProblemGames(data.games, data.handled);
    const shown = new Set([...open, ...settled.map((s) => s.game)]);
    expect(data.games.filter((x) => !shown.has(x))).toEqual([]);
    const settledIds = new Set(settled.map((s) => s.ruling.id));
    expect(ids(open).filter((id) => settledIds.has(id))).toEqual([]);
    const excluded = new Set(ids(data.handled.filter((x) => x.kind === 'exclude')));
    expect(open.filter((x) => x.group === 'excluded' && excluded.has(x.id))).toEqual([]);
  });
});
