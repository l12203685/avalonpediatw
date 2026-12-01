import { afterEach, describe, expect, it } from 'vitest';
import { POOLED_MODEL4, activePooledModel, layerKey, ImitationPolicy4, type Imitation4Bundle, type Imitation4Layer, type Model4 } from '../imitation4';
import { POOLED_MODEL5, knightModel5Enabled } from '../knightModel5';
import { imitation4Enabled, knightLayerOf } from '../knightAgent';

describe('AI騎士 v5 開關（自我改進第 1 層）', () => {
  const saved = process.env.KNIGHT_MODEL;
  afterEach(() => {
    if (saved === undefined) delete process.env.KNIGHT_MODEL;
    else process.env.KNIGHT_MODEL = saved;
  });

  it('預設、v4 → v4 的全體模型；只有 KNIGHT_MODEL=v5 才換成 v5', () => {
    expect(activePooledModel({})).toBe(POOLED_MODEL4);
    expect(activePooledModel({ KNIGHT_MODEL: 'v4' })).toBe(POOLED_MODEL4);
    expect(activePooledModel({ KNIGHT_MODEL: 'v3' })).toBe(POOLED_MODEL4);
    expect(activePooledModel({ KNIGHT_MODEL: ' V5 ' })).toBe(POOLED_MODEL5);
    expect(knightModel5Enabled({ KNIGHT_MODEL: 'v5' })).toBe(true);
    expect(knightModel5Enabled({})).toBe(false);
  });

  it('KNIGHT_MODEL=v5 照樣走 v4 那一條路（每人那一層照舊），只換全體那一份', () => {
    expect(imitation4Enabled({ KNIGHT_MODEL: 'v5' })).toBe(true);
    const profile = { imitation: { version: 3 }, imitation4: { version: 4 } } as unknown as Parameters<typeof knightLayerOf>[0];
    expect(knightLayerOf(profile, { KNIGHT_MODEL: 'v5' })?.version).toBe(4);
    const bundle = { version: 4, layer: { version: 4 }, v3: { version: 3 } } as unknown as Imitation4Bundle;
    process.env.KNIGHT_MODEL = 'v5';
    expect((new ImitationPolicy4(bundle, {}) as unknown as { model: Model4 }).model).toBe(POOLED_MODEL5);
    delete process.env.KNIGHT_MODEL;
    expect((new ImitationPolicy4(bundle, {}) as unknown as { model: Model4 }).model).toBe(POOLED_MODEL4);
  });

  it('v5 的檔案和 v4 同一種格式（上場程式讀得懂）', () => {
    expect(POOLED_MODEL5.version).toBe(5);
    for (const k of ['vote', 'team', 'lake', 'pair'] as const) expect(typeof POOLED_MODEL5.adopt[k]).toBe('boolean');
    expect(POOLED_MODEL5.vote.trees.length).toBeGreaterThan(0);
    expect(POOLED_MODEL5.team.trees.length).toBeGreaterThan(0);
    expect(POOLED_MODEL5.lake.trees.length).toBeGreaterThan(0);
    expect(POOLED_MODEL5.lake.phi).toEqual(POOLED_MODEL4.lake.phi);
    expect(POOLED_MODEL5.pair.w.length).toBe(2);
    for (const tr of [...POOLED_MODEL5.vote.trees, ...POOLED_MODEL5.team.trees, ...POOLED_MODEL5.lake.trees]) {
      expect(tr.f.length).toBe(tr.t.length);
      expect(tr.l.length).toBe(tr.f.length);
      expect(tr.r.length).toBe(tr.f.length);
    }
  });

  it('全體模型自己的每人那一層（layers）：照 profile 那一層的指紋對到；沒有對到照 profile 的', () => {
    const own: Imitation4Layer = { version: 4, lake: [1, 0, 0, 0, 0, 0] };
    const other: Imitation4Layer = { version: 4, lake: [2, 0, 0, 0, 0, 0] };
    const refit: Imitation4Layer = { version: 4, lake: [0.5, 0.1, 0, 0, 0, 0] };
    expect(layerKey(own)).toBe(layerKey({ ...own }));
    expect(layerKey(own)).not.toBe(layerKey(other));
    const model = { ...POOLED_MODEL4, layers: { [layerKey(own)]: refit } } as Model4;
    const layerOf = (l: Imitation4Layer): Imitation4Layer => {
      const p = new ImitationPolicy4({ version: 4, layer: l, v3: { version: 3 } } as unknown as Imitation4Bundle, {}, model);
      return (p as unknown as { layer: () => Imitation4Layer }).layer();
    };
    expect(layerOf(own)).toBe(refit);
    expect(layerOf(other)).toBe(other);
    const plain = new ImitationPolicy4({ version: 4, layer: own, v3: { version: 3 } } as unknown as Imitation4Bundle, {}, POOLED_MODEL4);
    expect((plain as unknown as { layer: () => Imitation4Layer }).layer()).toBe(own);
  });
});
