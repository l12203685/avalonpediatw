/**
 * 網站「用 GitHub 登入」（站長 2026-12-02）的純函式：
 *   - packages/web/src/utils/loginProviders.ts：按鈕只在 server 回 github:true 時出現（還在問、舊 server、設定不全 → 不出現）
 *   - packages/web/src/utils/githubAccount.ts：首頁那一行字、個人頁「GitHub @login ↔ 玩家 ID」、綁定錯誤訊息、
 *     用自己的 GitHub 帳號開 Issue 的預填網址（repo 的 feedback.yml 表單，自動帶「網站意見」標籤）
 */
import { describe, expect, it } from 'vitest';
import { gitHubLoginVisible, guestGitHubLoginSlot, parseLoginProviders, NO_OAUTH_PROVIDERS } from '../../../web/src/utils/loginProviders';
import {
  claimedPlayerId,
  describeGitHubLinkError,
  feedbackIssueUrl,
  gitHubPlayerMappingText,
  gitHubSignedInText,
} from '../../../web/src/utils/githubAccount';

describe('web: GitHub login button visibility', () => {
  it('shows the button only when the server says GitHub OAuth is ready', () => {
    expect(gitHubLoginVisible(parseLoginProviders({ github: true }, false))).toBe(true);
    expect(gitHubLoginVisible(parseLoginProviders({ discord: true, line: true, google: true, github: false }, true))).toBe(false);
  });

  it('hides it while still asking, on an old server without the field, and on odd bodies', () => {
    expect(gitHubLoginVisible(null)).toBe(false);
    expect(gitHubLoginVisible(NO_OAUTH_PROVIDERS)).toBe(false);
    for (const body of [null, {}, { discord: true, line: false, google: false }, { github: 'true' }, { github: 1 }]) {
      expect(gitHubLoginVisible(parseLoginProviders(body, true))).toBe(false);
    }
  });

  it('guest slot reserves space while /auth/providers is loading, and stays hidden for members (#696)', () => {
    const ghOn = { ...NO_OAUTH_PROVIDERS, github: true };
    const ghOff = { ...NO_OAUTH_PROVIDERS, github: false };
    // 已登入的正式帳號：不論 providers 狀態都隱藏
    for (const p of ['github', 'discord', 'email', 'google']) {
      for (const prov of [null, ghOn, ghOff]) expect(guestGitHubLoginSlot(p, prov, false)).toBe('hidden');
    }
    // 正式帳號還在連線：保留 #663 不閃按鈕的行為
    expect(guestGitHubLoginSlot(undefined, null, true)).toBe('hidden');
    expect(guestGitHubLoginSlot(undefined, ghOn, true)).toBe('hidden');
    // 訪客／第一次來的訪客：問 /auth/providers 時先佔位，回來有開才畫按鈕，沒開或問不到收起
    expect(guestGitHubLoginSlot(undefined, null, false)).toBe('loading');
    expect(guestGitHubLoginSlot('guest', null, false)).toBe('loading');
    expect(guestGitHubLoginSlot(undefined, ghOn, false)).toBe('button');
    expect(guestGitHubLoginSlot('guest', ghOn, false)).toBe('button');
    expect(guestGitHubLoginSlot(undefined, ghOff, false)).toBe('hidden');
    expect(guestGitHubLoginSlot('guest', NO_OAUTH_PROVIDERS, false)).toBe('hidden');
  });
});

describe('web: GitHub account texts', () => {
  it('home block line', () => {
    expect(gitHubSignedInText('octo-player')).toBe('已用 GitHub 帳號 @octo-player 登入');
  });

  it('profile mapping GitHub @login ↔ 玩家 ID', () => {
    expect(gitHubPlayerMappingText('octo', '測試玩家甲')).toBe('GitHub @octo ↔ 測試玩家甲');
    expect(gitHubPlayerMappingText('octo', '測試玩家甲', true)).toBe('GitHub @octo ↔ 測試玩家甲（等站長核准）');
    expect(gitHubPlayerMappingText('octo', null)).toBe('GitHub @octo ↔ 玩家 ID（還沒認領）');
  });

  it('approved knight wins over pending claims; otherwise the newest pending claim', () => {
    const claims = [
      { playerId: '舊的', status: 'pending', createdAt: '2026-11-01T00:00:00Z' },
      { playerId: '新的', status: 'pending', createdAt: '2026-12-01T00:00:00Z' },
      { playerId: '退回的', status: 'rejected', createdAt: '2026-12-02T00:00:00Z' },
    ];
    expect(claimedPlayerId({ playerId: '核准的' }, claims)).toEqual({ playerId: '核准的', pending: false });
    expect(claimedPlayerId(null, claims)).toEqual({ playerId: '新的', pending: true });
    expect(claimedPlayerId(null, [{ playerId: 'x', status: 'rejected', createdAt: '' }])).toBeNull();
    expect(claimedPlayerId(undefined, undefined)).toBeNull();
  });

  it('link errors read as sentences', () => {
    expect(describeGitHubLinkError('github_already_linked')).toContain('一個 GitHub 只能對應一個帳號');
    expect(describeGitHubLinkError('account_has_other_github')).toContain('另一個 GitHub');
    expect(describeGitHubLinkError('something_else')).toBe('something_else');
  });

  it('feedback issue URL prefills the repo feedback form in the user\'s own browser session', () => {
    const url = new URL(feedbackIssueUrl('首頁按鈕在手機上被切掉\n第二行', '錯誤'));
    expect(`${url.origin}${url.pathname}`).toBe('https://github.com/l12203685/avalonpediatw/issues/new');
    expect(url.searchParams.get('template')).toBe('feedback.yml');
    expect(url.searchParams.get('title')).toBe('[意見] 錯誤：首頁按鈕在手機上被切掉');
    expect(url.searchParams.get('details')).toBe('首頁按鈕在手機上被切掉\n第二行');
    expect(url.searchParams.get('area')).toBe('網站');
  });
});
