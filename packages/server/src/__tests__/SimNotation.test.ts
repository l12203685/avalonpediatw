/**
 * 模擬瓦開題訊息最後一行：牌譜記號怎麼讀的文章連結（站長決定 #407「模擬瓦題目的記號提示」；站長 12/08 裁定：只給文章連結、只在 Discord）。
 * 題庫是編的（fixtures/simGames.ts），沒有真實玩家。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SIM_REPLY_MAX_CHARS } from '../bots/simulation/config';
import { NOTATION_ARTICLE, NOTATION_ARTICLE_URL, formatAssassinStart, formatLakeStart, formatStart, notationLinkLine } from '../bots/simulation/replies';
import { publicEvents, sightFor, type ProposalEvent, type PublicEvent } from '../bots/simulation/scenario';
import { SimEngine, type SimRequest } from '../bots/simulation/session';
import { STATS_SITE_URL } from '../bots/stats/statsReplies';
import { conceptArticleUrl } from '../bots/threads/conceptEdits';
import { fixtureBank, parsedGame, wikiRow } from './fixtures/simGames';

const GAME = parsedGame(wikiRow());
const EVENTS = publicEvents(GAME);
const upTo = (pred: (e: PublicEvent) => boolean): PublicEvent[] => {
  const i = EVENTS.findIndex(pred);
  return i < 0 ? [...EVENTS] : EVENTS.slice(0, i + 1);
};
const LINK = `記號怎麼讀：<${NOTATION_ARTICLE_URL}>`;

describe('the notation article link', () => {
  it('is the wiki deep link the site builds (#wiki=<id>&sec=<section>), to a heading that exists in the article', () => {
    expect(NOTATION_ARTICLE_URL).toBe(conceptArticleUrl(STATS_SITE_URL, NOTATION_ARTICLE.id, NOTATION_ARTICLE.section));
    expect(NOTATION_ARTICLE_URL).toBe('https://avalon-game-platform.web.app/#wiki=wiki-204&sec=%E4%BA%8C%E3%80%81%E7%89%8C%E8%AD%9C%E8%A8%98%E8%99%9F');
    const articles = JSON.parse(readFileSync(join(__dirname, '..', '..', 'wiki_data.json'), 'utf8')) as { id: string; title: string; content: string }[];
    const article = articles.find((a) => a.id === NOTATION_ARTICLE.id);
    expect(article?.title).toBe('牌譜記錄格式與常用術語');
    // The anchor is the heading text (web/src/utils/wikiSections.ts wikiSlugify keeps 、 and CJK): the heading must be there, once.
    expect(article?.content.split('\n').filter((l) => /^#{1,6}\s/u.test(l) && l.replace(/^#+\s*/u, '').trim() === NOTATION_ARTICLE.section)).toHaveLength(1);
  });

  it('Discord only, and only when a record is shown', () => {
    const shown = upTo((e) => e.kind === 'quest');
    expect(notationLinkLine(shown, 'discord')).toBe(LINK);
    expect(notationLinkLine(shown, 'line')).toBe('');
    expect(notationLinkLine([], 'discord')).toBe('');
    expect(LINK.split('\n')).toHaveLength(1);
  });
});

describe('the start messages', () => {
  const shown = upTo((e) => e.kind === 'quest');
  const decision = EVENTS.filter((e): e is ProposalEvent => e.kind === 'proposal')[0];
  const base = { exerciseId: 'T0000-4', game: GAME, seat: 4, sight: sightFor(GAME, 4), shown };
  const all = (platform: 'line' | 'discord'): string[] => [
    formatStart({ ...base, platform, decision }),
    formatAssassinStart({ ...base, platform, exerciseId: 'T0000-A' }),
    formatLakeStart({ ...base, platform, exerciseId: 'T0000-L1', fails: '1藍0紅，前一局 0 張失敗', targets: [1, 2, 3] }),
  ];

  it('Discord: /模擬 (propose), 刺殺, 湖中 end with the link, after the commands; within the reply limit', () => {
    for (const text of all('discord')) {
      const lines = text.split('\n');
      expect(lines[lines.length - 1]).toBe(LINK);
      expect(lines[lines.length - 2]).toBe('/公布 (結束這題)');
      expect(text.match(/記號怎麼讀/gu)).toHaveLength(1);
      expect(text.length).toBeLessThanOrEqual(SIM_REPLY_MAX_CHARS);
    }
  });

  it('LINE: unchanged — no link, no per-question notation line; the message ends with the commands', () => {
    for (const text of all('line')) {
      expect(text.split('\n').pop()).toBe('/公布 (結束這題)');
      expect(text).not.toContain('記號');
      expect(text).not.toContain('wiki-204');
      expect(text.length).toBeLessThanOrEqual(SIM_REPLY_MAX_CHARS);
    }
  });

  it('no record shown → no link on Discord either', () => {
    const text = formatStart({ ...base, platform: 'discord', shown: [], decision });
    expect(text.split('\n').pop()).toBe('/公布 (結束這題)');
    expect(text).not.toContain('記號');
  });

  it('through the engine: a Discord question carries the link once and /派 replies do not; a LINE question carries none', async () => {
    const e = new SimEngine({ bank: async () => fixtureBank(), random: () => () => 0, rateLimit: { windowMs: 1, max: 1_000_000 } });
    const discord: SimRequest = { platform: 'discord', chatId: 'D-chat', userId: 'U1' };
    const start = await e.handleText('/模擬 忠臣 4', discord);
    start?.commit();
    expect(start?.text.match(/記號怎麼讀/gu)).toHaveLength(1);
    expect(start?.text.split('\n').pop()).toBe(LINK);
    const answer = await e.handleText('/派 468', discord);
    answer?.commit();
    expect(answer?.text).not.toContain('記號怎麼讀');
    const line = await e.handleText('/模擬 忠臣 4', { platform: 'line', chatId: 'L-chat', userId: 'U2' });
    line?.commit();
    expect(line?.text).not.toContain('記號');
    expect(line?.text.split('\n').pop()).toBe('/公布 (結束這題)');
  });
});
