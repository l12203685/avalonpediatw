import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { autoPrior, latestById, parentId, type ArchiveRow } from './autoPrior';

const row = (id: string, status: string): ArchiveRow => ({ id, status, kind: 'model', knobs: { KNIGHT_MODEL: 'v5' } });

describe('自我改進 prior=auto：每個 id 以最後一列為準', () => {
  it('最後一列是 passed → v5', () => {
    expect(autoPrior([row('rsi-0000-v4', 'baseline'), row('rsi-l1-a', 'passed')], 'a')).toBe('v5');
    expect(autoPrior([row('rsi-l1-a', 'failed'), row('rsi-l1-a', 'adopted')], 'a')).toBe('v5');
  });

  it('同一個 id 後面加了一列 failed（例如依新門檻重評）→ 不選，退回 v4', () => {
    const rows = [row('rsi-0000-v4', 'baseline'), row('rsi-l1-a', 'passed'), row('rsi-l1-b', 'failed'), row('rsi-l1-a', 'failed')];
    expect(latestById(rows).get('rsi-l1-a')?.status).toBe('failed');
    expect(autoPrior(rows, 'a')).toBe('v4');
    expect(parentId(rows, 'v5', 'a')).toBe('rsi-0000-v4');
  });

  it('沒有任何 passed、找不到那一代、模型不是擬合出來的 → v4', () => {
    expect(autoPrior([row('rsi-l1-a', 'failed')], 'a')).toBe('v4');
    expect(autoPrior([row('rsi-l1-a', 'passed')], 'zzz')).toBe('v4');
    expect(autoPrior([row('rsi-l1-a', 'passed')], undefined)).toBe('v4');
    expect(autoPrior([], 'a')).toBe('v4');
  });

  it('母體 id：v4 → 起點；v5 且那一代最後一列過了 → 那一代', () => {
    expect(parentId([row('rsi-l1-a', 'passed')], 'v4', 'a')).toBe('rsi-0000-v4');
    expect(parentId([row('rsi-l1-a', 'passed')], 'v5', 'a')).toBe('rsi-l1-a');
  });

  it('repo 現在的 archive 與 knightModel5.json：第 2 代只用派隊那一版已依新門檻重評為 failed → v4', () => {
    const repo = path.resolve(__dirname, '..', '..', '..', '..', '..');
    const rows = (JSON.parse(fs.readFileSync(path.join(repo, 'docs/ai/rsi/archive.json'), 'utf8')) as { variants: ArchiveRow[] }).variants;
    const label = (JSON.parse(fs.readFileSync(path.join(repo, 'packages/server/src/arena/knightModel5.json'), 'utf8')) as { rsi?: { label?: string } }).rsi?.label;
    expect(autoPrior(rows, label)).toBe('v4');
  });
});
