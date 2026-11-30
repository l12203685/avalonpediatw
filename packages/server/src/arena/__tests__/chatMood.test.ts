/**
 * AI騎士 附加功能「發言狀態影響行為」（站長 2026-11-30）：字典、對象、心情（門檻／敏感度／恢復／方向／推理情緒）、
 * 設定檢查（adjust.json、網站第 2 層）、預設每一位都關、沒有聊天的局（擂台）決定完全不變。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CHAT_MOOD, describeChatMood, validateChatMood, type ChatMoodConfig } from '@avalon/shared';
import { TABLE_WEIGHT, ChatMoodState, chatMoodTarget, classifyChatMood, mentionedSeats } from '../chatMood';
import { listKnights, listKnightSummaries, knightChatMoodConfig, createKnightAgent } from '../knights';
import { KnightAgent } from '../knightAgent';
import { mergeProfileWithAdjust, validateAdjust, validateProfile } from '../profile';
import { validatePlayerKnightAdjust, summarizeAdjustDiff } from '../../services/playerKnightsStore';

const on = (over: Partial<ChatMoodConfig> = {}): ChatMoodConfig => ({ ...DEFAULT_CHAT_MOOD, aspects: [...DEFAULT_CHAT_MOOD.aspects], enabled: true, ...over });
const SCOLD = { scold: true, praise: false };
const PRAISE = { scold: false, praise: true };

describe('lexicon', () => {
  it.each([
    ['3家好爛', true, false],
    ['你這個白痴', true, false],
    ['機器人好雷', true, false],
    ['幹 又派錯', true, false],
    ['加油！', false, true],
    ['相信你', false, true],
    ['好棒棒', false, true],
    ['nice', false, true],
    ['幹得好', false, true],
    ['別罵它了啦', false, true],
    ['加油啦笨蛋', true, true],
  ])('%s → scold %s / praise %s', (text, scold, praise) => {
    expect(classifyChatMood(text)).toEqual({ scold, praise });
  });

  it.each(['幹嘛派他', '不爛啦', '沒有很雷', '強制局了', '3家出失敗', '地雷隊', '這隊gjk', '1987年'])('%s → nothing', (text) => {
    expect(classifyChatMood(text)).toBeNull();
  });
});

describe('targeting', () => {
  const info = { seat: 3, names: ['藿藿', 'AI騎士_藿藿'], onlyBot: false };
  it('seat, name, AI when it is the only bot → full; table-wide → reduced; someone else → 0', () => {
    expect(chatMoodTarget('3家好爛', info)).toBe(1);
    expect(chatMoodTarget('藿藿加油', info)).toBe(1);
    expect(chatMoodTarget('AI騎士_藿藿好棒', info)).toBe(1);
    expect(chatMoodTarget('5家好爛', info)).toBe(0);
    expect(chatMoodTarget('好爛喔', info)).toBe(TABLE_WEIGHT);
    expect(chatMoodTarget('AI好笨', info)).toBe(TABLE_WEIGHT);
    expect(chatMoodTarget('AI好笨', { ...info, onlyBot: true })).toBe(1);
    expect(chatMoodTarget('0家加油', { ...info, seat: 10 })).toBe(1);
    expect(chatMoodTarget('10家加油', { ...info, seat: 10 })).toBe(1);
    expect(chatMoodTarget('10家加油', { ...info, seat: 1 })).toBe(0);
  });
  it('mentionedSeats reads 「N家」「N號」, 0家 = 10', () => {
    expect(mentionedSeats('3家跟0家 還有 7號')).toEqual([3, 7, 10]);
    expect(mentionedSeats('第3局')).toEqual([]);
  });
});

describe('ChatMoodState', () => {
  it('off / sensitivity 0 → always neutral', () => {
    const off = new ChatMoodState({ ...on(), enabled: false });
    off.onChat('P2', SCOLD, 1, 1);
    expect(off.isNeutral(1)).toBe(true);
    const deaf = new ChatMoodState(on({ sensitivity: 0 }));
    for (let i = 0; i < 5; i++) deaf.onChat('P2', SCOLD, 1, 1);
    expect(deaf.isNeutral(1)).toBe(true);
  });

  it('threshold, sensitivity and recovery', () => {
    const m = new ChatMoodState(on({ threshold: 2, recovery: 0.5 }));
    m.onChat('P2', SCOLD, 1, 1);
    expect(m.view(1).level).toBe('neutral');
    m.onChat('P2', SCOLD, 1, 1);
    const v = m.view(1);
    expect(v.level).toBe('tilt');
    expect(v.cause).toBe('scolded');
    expect(v.intensity).toBeCloseTo(1 / 3);
    // 下一個任務退回一半 → 1 句，低於門檻。
    expect(m.view(2).level).toBe('neutral');
    // 整桌的話打折。
    const t = new ChatMoodState(on({ threshold: 1 }));
    t.onChat('P2', SCOLD, TABLE_WEIGHT, 1);
    expect(t.view(1).level).toBe('neutral');
  });

  it('direction: hurt / motivate / complacent', () => {
    const feed = (cfg: ChatMoodConfig, s: typeof SCOLD): ChatMoodState => {
      const m = new ChatMoodState(cfg);
      m.onChat('P2', s, 1, 1);
      return m;
    };
    expect(feed(on(), SCOLD).view(1).level).toBe('tilt');
    expect(feed(on(), PRAISE).view(1).level).toBe('focus');
    expect(feed(on({ direction: 'motivate' }), SCOLD).view(1).level).toBe('focus');
    expect(feed(on({ direction: 'motivate' }), PRAISE).view(1).level).toBe('neutral');
    expect(feed(on({ direction: 'complacent' }), PRAISE).view(1).level).toBe('tilt');
    expect(feed(on({ direction: 'complacent' }), SCOLD).view(1).level).toBe('neutral');
  });

  it('reasoning: grudge against the seat that scolded it, trust whoever praised it (named lines only)', () => {
    const m = new ChatMoodState(on({ aspects: ['reasoning'] }));
    m.onChat('P2', SCOLD, 1, 1);
    m.onChat('P5', PRAISE, 1, 1);
    m.onChat('P7', SCOLD, TABLE_WEIGHT, 1);
    const v = m.view(1);
    expect([...v.grudge.keys()]).toEqual(['P2']);
    expect([...v.trust.keys()]).toEqual(['P5']);
    expect(m.note(1, (id) => `${id.slice(1)}家`)).toBe('（記仇 2家；信任 5家）');
  });

  it('reasons and the optional chat reaction (once per round, off by default)', () => {
    const quiet = new ChatMoodState(on());
    quiet.onChat('P2', SCOLD, 1, 1);
    expect(quiet.takeReaction(1)).toBeNull();
    expect(quiet.note(1, (id) => id)).toBe('（心情：被罵了，打得比較隨便）');
    const loud = new ChatMoodState(on({ chatReaction: true }));
    loud.onChat('P2', SCOLD, 1, 1);
    expect(loud.takeReaction(1)).toBe('嗚…');
    loud.onChat('P2', SCOLD, 1, 1);
    expect(loud.takeReaction(1)).toBeNull();
    const happy = new ChatMoodState(on({ chatReaction: true }));
    happy.onChat('P2', PRAISE, 1, 1);
    expect(happy.takeReaction(1)).toBe('好！');
    expect(happy.note(1, (id) => id)).toBe('（心情：被鼓勵，認真打）');
  });
});

describe('config and schema', () => {
  it('validateChatMood: defaults, ranges, unknown keys', () => {
    const errors: string[] = [];
    expect(validateChatMood({ enabled: true }, errors)).toEqual(on());
    expect(errors).toEqual([]);
    const bad: string[] = [];
    expect(validateChatMood({ sensitivity: 3, direction: 'angry', aspects: ['iq'], foo: 1 }, bad)).toBeUndefined();
    expect(bad).toHaveLength(4);
  });

  it('adjust.json accepts chatMood and the merged profile carries it; community profiles cannot use it', () => {
    const v = validateAdjust({ schema: 1, chatMood: { enabled: true, direction: 'complacent', aspects: ['logic', 'risk'], risk: -0.5 } });
    expect(v.ok).toBe(true);
    expect(v.adjust?.chatMood?.direction).toBe('complacent');
    const knight = listKnights().find((k) => k.profile)!.profile!;
    const merged = mergeProfileWithAdjust(knight, v.adjust);
    expect(merged.chatMood?.aspects).toEqual(['logic', 'risk']);
    expect(validateProfile({ ...merged }, undefined, { house: true }).ok).toBe(true);
    const community = validateProfile({ schema: 1, name: 'x', author: 'octocat', style: 's', overrides: { goodCleanVote: 0.4 }, chatMood: { enabled: true } });
    expect(community.ok).toBe(false);
    expect(validateAdjust({ schema: 1, chatMood: { enabled: true, sensitivity: 0 } }).warnings.length).toBeGreaterThan(0);
  });

  it('the site layer 2 accepts it too and the history line says it was switched on', () => {
    const v = validatePlayerKnightAdjust({ schema: 1, chatMood: { enabled: true } });
    expect(v.ok).toBe(true);
    expect(summarizeAdjustDiff({ schema: 1 }, v.adjust!)).toContain('開啟發言狀態影響行為');
    expect(validatePlayerKnightAdjust({ schema: 1, chatMood: { recovery: 2 } }).ok).toBe(false);
  });

  it('off for every knight by default (藿藿 included): no summary line, no mood on the agent', () => {
    for (const k of listKnights()) expect(knightChatMoodConfig(k.id)?.enabled ?? false).toBe(false);
    expect(listKnightSummaries().some((s) => s.chatMood)).toBe(false);
    const huo = listKnights().find((k) => k.baseName === 'AI騎士_藿藿');
    expect(huo).toBeDefined();
    const agent = createKnightAgent('BOT-1', huo!.id, 'loyal', 'good');
    expect(agent instanceof KnightAgent ? agent.chatMood : null).toBeNull();
  });

  it('describeChatMood: one plain line only when it does something', () => {
    expect(describeChatMood(undefined)).toBe('');
    expect(describeChatMood({ ...on(), enabled: false })).toBe('');
    expect(describeChatMood(on({ sensitivity: 0 }))).toBe('');
    expect(describeChatMood(on())).toBe('發言狀態影響行為：被罵會打得比較差、被鼓勵會更認真；影響出手準度；敏感度 1、抗壓門檻 1 句、每局恢復 50%');
  });
});
