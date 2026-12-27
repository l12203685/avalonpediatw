/**
 * 百科觀念卡的公開頁（2026-11-18，站長：「百科觀念卡 我希望能公開出去」）。
 *
 *   #concepts            → 百科攻略的「觀念卡」檢視
 *   #concepts=<卡片 id>   → 同上，捲到那一張並標出來（每日小觀念的「觀念卡:」連結）
 *
 * 卡庫是伺服器的 packages/server/src/bots/threads/concepts.json（vite.config.ts 的 '@concepts-bundle'，打包成獨立的 chunk）。
 * 每張卡三句（情境／觀念／應用）、證據標籤（文章在那句命題上標的，卡片不比文章更肯定）、文章那一節的連結。
 * 純函式放這裡，packages/server/src/__tests__/WebConcepts.test.ts 測（web 沒有測試執行器）。
 */

import { tx } from '../i18n/tx';
import { canonicalRoleWords } from './roleSlang';

export type ConceptDecision = '派隊' | '投票' | '湖中' | '刺殺' | '出任務';
// 不翻：卡庫裡的值
export const CONCEPT_DECISIONS: readonly ConceptDecision[] = ['派隊', '投票', '湖中', '刺殺', '出任務'];

/**
 * 階段（2026-11-18 站長：「派票總共80張 好像有點太多了 … 或是直接區分成 [第一局派隊] [第二局派隊] [第三~五局派隊] 這樣呢?」）。
 * 同伺服器 concepts.ts 的 CONCEPT_PHASES；站長的三個派隊分組排最前面。
 */
export type ConceptPhase = '第一局派隊' | '第二局派隊' | '第三～五局派隊' | '刺殺' | '投票・湖中・出任務' | '角色玩法' | '通用';
// 不翻：卡庫裡的值，顯示用 conceptPhaseLabel
export const CONCEPT_PHASES: readonly ConceptPhase[] = ['第一局派隊', '第二局派隊', '第三～五局派隊', '刺殺', '投票・湖中・出任務', '角色玩法', '通用'];
const PHASE_LABEL: Record<ConceptPhase, string> = {
  get 第一局派隊() { return tx('第一局派隊'); },
  get 第二局派隊() { return tx('第二局派隊'); },
  get '第三～五局派隊'() { return tx('第三～五局派隊'); },
  get 刺殺() { return tx('刺殺'); },
  get '投票・湖中・出任務'() { return tx('投票・湖中・出任務'); },
  get 角色玩法() { return tx('角色玩法'); },
  get 通用() { return tx('通用'); },
};
/** 階段在畫面上的字。 */
export const conceptPhaseLabel = (phase: ConceptPhase): string => PHASE_LABEL[phase];

/** 角色標籤（站長：「能力者的文章跟觀念好像完全沒看到?」），同伺服器的 CONCEPT_ROLE_TAGS。 */
export type ConceptRoleTag = '梅林' | '派西維爾' | '忠臣' | '藍方' | '刺客' | '莫甘娜' | '莫德雷德' | '奧伯倫' | '紅方';
// 不翻：卡庫裡的值，顯示用 conceptRoleLabel
export const CONCEPT_ROLE_TAGS: readonly ConceptRoleTag[] = ['梅林', '派西維爾', '忠臣', '藍方', '刺客', '莫甘娜', '莫德雷德', '奧伯倫', '紅方'];
const ROLE_LABEL: Record<ConceptRoleTag, string> = {
  get 梅林() { return tx('梅林'); },
  get 派西維爾() { return tx('派西維爾'); },
  get 忠臣() { return tx('忠臣'); },
  get 藍方() { return tx('藍方'); },
  get 刺客() { return tx('刺客'); },
  get 莫甘娜() { return tx('莫甘娜'); },
  get 莫德雷德() { return tx('莫德雷德'); },
  get 奧伯倫() { return tx('奧伯倫'); },
  get 紅方() { return tx('紅方'); },
};
/** 角色標籤在畫面上的字（認不得的照原樣）。 */
export const conceptRoleLabel = (role: string): string => ROLE_LABEL[role as ConceptRoleTag] ?? role;

/** 卡片三句的小標。 */
export const CONCEPT_PART_LABEL: Record<'情境' | '觀念' | '應用', string> = {
  get 情境() { return tx('情境'); },
  get 觀念() { return tx('觀念'); },
  get 應用() { return tx('應用'); },
};

export interface ConceptCard {
  id: string;
  article: { slug: string; title: string; section?: string; url: string; shareUrl: string };
  情境: string;
  觀念: string;
  應用: string;
  tags: {
    decision: string[];
    round: string[];
    /** 階段（網站分組用）；舊的卡庫沒有這一欄時當成「通用」。 */
    phase?: string;
    /** 這張卡在講哪個角色／哪一方。 */
    role?: string[];
    roles?: string[];
    seats?: number[];
    score?: string[];
  };
  evidence: '邏輯' | '經驗' | '判斷／待驗證' | null;
}

export interface ConceptBankFile {
  version: number;
  site: string;
  concepts: ConceptCard[];
  retired?: string[];
}

/** 章節錨點 → 畫面上的字：「1-1-派法」→「1-1 派法」。數字之間的 - 是派法、比分，留著；最前面的「4-1-5…」是第 4 項的 1-5。 */
export function sectionLabel(section: string): string {
  return section.replace(/^(\d)-(?=\d-\d)/, '($1) ').replace(/-/g, (dash: string, at: number, all: string) =>
    (/\d/.test(all[at - 1] ?? '') && /\d/.test(all[at + 1] ?? '') ? dash : ' '));
}

const CARD_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** #concepts → { id: null }；#concepts=<id> → { id }（id 不像卡片 id 時當成 #concepts）；其他 hash → null。 */
export function parseConceptsHash(hash: string | null | undefined): { id: string | null } | null {
  const raw = (hash ?? '').replace(/^#/, '').trim();
  if (/^concepts\/?$/i.test(raw)) return { id: null };
  const m = /^concepts[=/](.*)$/i.exec(raw);
  if (!m) return null;
  let id = m[1];
  try {
    id = decodeURIComponent(id);
  } catch {
    return { id: null };
  }
  id = id.trim().toLowerCase();
  return { id: CARD_ID_RE.test(id) ? id : null };
}

export function conceptsHash(id?: string | null): string {
  return id ? `#concepts=${encodeURIComponent(id)}` : '#concepts';
}

/** 卡片在頁面上的錨點 id。 */
export function conceptAnchorId(id: string): string {
  return `concept-${id}`;
}

/** 局的篩選：第 1～5 局、刺殺（A）、通用（any）。 */
export type ConceptRoundFilter = '' | '1' | '2' | '3' | '4' | '5' | 'A' | 'any';

export const CONCEPT_ROUND_FILTERS: readonly { id: ConceptRoundFilter; label: string }[] = [
  { id: '', get label() { return tx('全部'); } },
  { id: '1', get label() { return tx('第 1 局'); } },
  { id: '2', get label() { return tx('第 2 局'); } },
  { id: '3', get label() { return tx('第 3 局'); } },
  { id: '4', get label() { return tx('第 4 局'); } },
  { id: '5', get label() { return tx('第 5 局'); } },
  { id: 'A', get label() { return tx('刺殺'); } },
  { id: 'any', get label() { return tx('通用'); } },
];

export interface ConceptFilter {
  query: string;
  decision: ConceptDecision | '';
  round: ConceptRoundFilter;
  phase: ConceptPhase | '';
  role: ConceptRoleTag | '';
}

export const EMPTY_CONCEPT_FILTER: ConceptFilter = { query: '', decision: '', round: '', phase: '', role: '' };

/** 卡片的階段（沒有就是「通用」）。 */
export function conceptPhase(c: ConceptCard): ConceptPhase {
  const p = c.tags.phase as ConceptPhase | undefined;
  return p && CONCEPT_PHASES.includes(p) ? p : /* 不翻：階段的值 */ '通用';
}

/** 一張卡的局標籤看起來（「1-5」→「1-5」、「2-*」→「第 2 局」、A → 刺殺、any → 通用）。 */
export function roundLabel(tag: string): string {
  if (tag === 'any') return tx('通用');
  if (tag === 'A') return tx('刺殺');
  const m = /^([1-5])-\*$/.exec(tag);
  return m ? tx`第 ${m[1]} 局` : tag;
}

/** 搜尋用：NFKC、小寫、去空白，玩家口語的角色叫法換成本站寫法（utils/roleSlang.ts）。 */
function normalize(s: string): string {
  return canonicalRoleWords(s.normalize('NFKC').toLowerCase().replace(/\s+/g, ''));
}

/** 搜尋（三句、文章標題、章節、卡片 id）＋決策＋局＋階段＋角色。display＝畫面的語言轉換（簡體頁打簡體字也找得到）。 */
export function filterConcepts(
  cards: readonly ConceptCard[],
  f: ConceptFilter,
  display: (text: string) => string = (text) => text,
): ConceptCard[] {
  const q = display(normalize(f.query));
  return cards.filter((c) => {
    if (f.phase && conceptPhase(c) !== f.phase) return false;
    if (f.role && !(c.tags.role ?? []).includes(f.role)) return false;
    if (f.decision && !c.tags.decision.includes(f.decision)) return false;
    if (f.round) {
      const ok = f.round === 'any' || f.round === 'A'
        ? c.tags.round.includes(f.round)
        : c.tags.round.some((r) => r.startsWith(`${f.round}-`));
      if (!ok) return false;
    }
    if (!q) return true;
    return display(normalize([c.情境, c.觀念, c.應用, c.article.title, c.article.section ?? '', c.id].join('\n'))).includes(q);
  });
}

/** 照階段分組（CONCEPT_PHASES 的順序，組內照卡庫順序），沒有卡的階段不列。 */
export function groupConceptsByPhase(cards: readonly ConceptCard[]): { phase: ConceptPhase; cards: ConceptCard[] }[] {
  return CONCEPT_PHASES.map((phase) => ({ phase, cards: cards.filter((c) => conceptPhase(c) === phase) })).filter((g) => g.cards.length > 0);
}

/** 角色玩法的小標：卡片 tags.role 寫的第一個角色（一張卡只列一次）；小標照 CONCEPT_ROLE_TAGS 的順序，組內照卡庫順序。 */
export function groupConceptsByRole(cards: readonly ConceptCard[]): { role: ConceptRoleTag; cards: ConceptCard[] }[] {
  const firstRole = (c: ConceptCard): ConceptRoleTag | undefined => (c.tags.role ?? []).find((r): r is ConceptRoleTag => CONCEPT_ROLE_TAGS.includes(r as ConceptRoleTag));
  return CONCEPT_ROLE_TAGS.map((role) => ({ role, cards: cards.filter((c) => firstRole(c) === role) })).filter((g) => g.cards.length > 0);
}

/** 證據標籤的說明（docs/ai/WIKI_EVIDENCE_STANDARD.md）。 */
export function evidenceLabel(e: ConceptCard['evidence']): { label: string; hint: string } {
  switch (e) {
    case '邏輯':
      return { label: tx('邏輯'), hint: tx('從規則與資訊推得出來') };
    case '經驗':
      return { label: tx('經驗'), hint: tx('實戰經驗，多數時候成立') };
    case '判斷／待驗證':
      return { label: tx('判斷／待驗證'), hint: tx('作者的判斷，還沒有資料驗證') };
    default:
      return { label: tx('未標'), hint: tx('文章在這句沒有標證據類型') };
  }
}
