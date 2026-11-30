/**
 * AI騎士 不取風格稱號（站長 2026-11-30：「…那三小」「他又亂搞一些我不知道的東西」）：
 * 名冊、排行榜、網站顯示都只有 `AI騎士_{玩家ID}`＋學習樣本數＋量出來的白話說明。
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { knightBlurb, knightOptionLabel, stripStyleTitle } from '../../../web/src/utils/knightText';
import { listKnightSummaries } from '../arena/knights';

const REPO = path.resolve(__dirname, '../../../..');
// 以前編過的稱號（只在這個測試裡出現，確定哪裡都沒有了）。
const OLD_TITLES = ['藏鋒', '鐵壁', '寬容', '明燈', '潛伏', '激進', '穩健'];

describe('knight display text', () => {
  it('drops a leftover style title from old text', () => {
    expect(stripStyleTitle('依一位玩家自己的真人牌局擬合的打法。風格「某某」：梅林比其他 AI騎士藏得深。'))
      .toBe('依一位玩家自己的真人牌局擬合的打法。梅林比其他 AI騎士藏得深。');
  });

  it('takes the measured sentence as the one-line blurb', () => {
    expect(knightBlurb('依一位玩家自己的真人牌局擬合的打法。藍方投票比其他 AI騎士鬆。和百科AI 不同的地方：紅方第 1 局當隊長不帶隊友。'))
      .toBe('藍方投票比其他 AI騎士鬆');
    expect(knightBlurb('依一位玩家自己的真人牌局擬合的打法。風格「某某」：梅林比其他 AI騎士藏得深。和百科AI 不同的地方：…'))
      .toBe('梅林比其他 AI騎士藏得深');
    // 玩家自己寫的說明（社群騎士）、百科：第一句照原樣。
    expect(knightBlurb('紅方大膽一點，第一局就出失敗。其他照預設。')).toBe('紅方大膽一點，第一局就出失敗');
    expect(knightBlurb('目前訓練出來的百科AI 本身，沒有另外調任何開關。')).toBe('目前訓練出來的百科AI 本身，沒有另外調任何開關');
  });

  it('labels a knight with its name and learning-sample count only', () => {
    expect(knightOptionLabel({ name: 'AI騎士_ED', samples: { games: 299, seats: 288 } })).toBe('AI騎士_ED（學習樣本 299 場）');
    expect(knightOptionLabel({ name: 'AI騎士_百科' })).toBe('AI騎士_百科');
  });
});

describe('no invented style titles anywhere', () => {
  it('roster summaries carry no tag and no title', () => {
    const list = listKnightSummaries();
    expect(list[0].name).toBe('AI騎士_百科');
    for (const k of list) {
      expect(k).not.toHaveProperty('tag');
      expect(k.name).toMatch(/^AI騎士_/);
      expect(k.style).not.toMatch(/風格「/);
    }
  });

  it('knight files, the generated roster and the leaderboard have no titles', () => {
    const files = [
      path.join(REPO, 'packages/server/src/arena/knights.generated.json'),
      ...fs.readdirSync(path.join(REPO, 'community-bots/_knights')).map((d) => path.join(REPO, 'community-bots/_knights', d, 'profile.json')),
    ].filter((f) => fs.existsSync(f));
    const texts: Array<[string, string]> = files.map((f) => [path.relative(REPO, f), fs.readFileSync(f, 'utf-8')]);
    // 排行榜：只看官方 AI騎士 那幾列（示範對手的名字不是稱號）。
    const board = JSON.parse(fs.readFileSync(path.join(REPO, 'arena/leaderboard.json'), 'utf-8')) as { bots: Array<{ source: string; id: string }> };
    for (const b of board.bots.filter((x) => x.source === 'house')) texts.push([`leaderboard ${b.id}`, JSON.stringify(b)]);
    expect(texts.length).toBeGreaterThan(10);
    for (const [where, text] of texts) {
      expect(text, where).not.toMatch(/"tag"\s*:/);
      expect(text, where).not.toMatch(/風格「/);
      for (const w of OLD_TITLES) expect(text.includes(w), `${where} contains ${w}`).toBe(false);
    }
  });
});
