/**
 * 角色夜間情報文字契約：梅林可見奧伯倫，但看不見莫德雷德。
 * 使用靜態字串檢查，避免網站角色介紹與伺服器的合法視野規則相互矛盾。
 */
import { describe, expect, it } from 'vitest';
import { ROLE_INFO } from '../../../web/src/utils/roleKnowledge';

describe('梅林夜間情報文字與合法視野 (#352)', () => {
  it('正確指明不可見的是莫德雷德，不是奧伯倫', () => {
    const info = ROLE_INFO.merlin;
    expect(info.team).toBe('good');
    expect(info.description).toContain('除了莫德雷德');
    expect(info.knowledge).toContain('除了莫德雷德');
    expect(info.knowledge).toContain('包括奧伯倫');
    expect(info.knowledge).not.toContain('除了奧伯倫');
  });

  it('只透露對方的陣營，不宣稱梅林可以辨認紅方具體角色', () => {
    expect(ROLE_INFO.merlin.knowledge).toContain('只知道陣營');
    expect(ROLE_INFO.merlin.knowledge).toMatch(/不知道.*角色/u);
  });
});
