import { tx } from '../i18n/tx';

/**
 * 玩家口語的角色叫法（站長 2026-12-02 原話：「然後不要出現"雜魚" 一律 都稱"忠臣" (但其他人口語習慣你要聽的懂 雜魚 = 忠臣)」）。
 *
 *  - 讀玩家打的字（百科搜尋、觀念卡搜尋）：先把口語換成本站寫法再比對，搜「雜魚視角」找得到「忠臣視角」。
 *  - 顯示練習台傳來的角色名（「雜魚1」「雜魚2」…）：一律寫「忠臣」。
 * 這張表只拿來「聽懂」，畫面上不出現左邊的字（packages/server/src/__tests__/NoZayu.test.ts 守門）。
 */
// 不翻：拿來聽懂玩家打的字
export const ROLE_SLANG: ReadonlyArray<readonly [string, string]> = [
  ['雜魚', '忠臣'],
  ['杂鱼', '忠臣'],
];

/** 把字串裡的口語角色叫法換成本站寫法（「雜魚視角」→「忠臣視角」）。 */
export function canonicalRoleWords(text: string): string {
  let out = text;
  for (const [slang, canonical] of ROLE_SLANG) out = out.split(slang).join(canonical);
  return out;
}

const ROLE_NAMES: Readonly<Record<string, string>> = {
  get 梅林() { return tx('梅林'); },
  get 派西維爾() { return tx('派西維爾'); },
  get 刺客() { return tx('刺客'); },
  get 莫甘娜() { return tx('莫甘娜'); },
  get 莫德雷德() { return tx('莫德雷德'); },
  get 奧伯倫() { return tx('奧伯倫'); },
};

/** 練習台的角色名 → 顯示用（「雜魚3」→「忠臣」；其他照舊）。 */
export function displayRoleName(name: string): string {
  const t = (name ?? '').trim();
  return /^(?:雜魚|杂鱼|忠臣)\d*$/u.test(t) ? tx('忠臣') : ROLE_NAMES[t] ?? name;
}
