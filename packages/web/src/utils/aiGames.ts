import type { AiDecisionKind } from '@avalon/shared';
import { tx } from '../i18n/tx';
import { seatText } from './seatDisplay';
import { seatChar, seatDigits, voteMarks } from './recordAdapters';
/**
 * 網站「百科AI 對局」頁的型別與純函式（Edward 2026-11-05：「只要有百科AI參與的牌局就自動記錄在網站&DC上 我們可以直接針對AI的動作作反饋」）。
 *
 * 資料：伺服器 GET /api/ai-games（DC 論壇 #牌譜紀錄與覆盤 裡百科AI 對局的討論串）、GET /api/ai-games/:id（那篇附的 trace.json）。
 * 型別是 packages/server/src/services/aiGameTrace.ts 的結構複本（網站版的 seats 沒有真人暱稱）；決定的種類、名字、第幾局第幾次用 @avalon/shared 那一份。
 * 純函式放這裡，packages/server/src/__tests__/WebAiGames.test.ts 測（web 沒有測試執行器）。
 */

export type Camp = 'good' | 'evil';

export interface AiGameSeat { seat: number; name: string; role: string; team: Camp | null; ai: boolean }
export interface AiGameProposal {
  round: number; attempt: number; leader: number; team: number[]; approve: number[]; reject: number[]; approved: boolean; forced: boolean;
}
export interface AiGameMission { round: number; team: number[]; fails: number; result: 'success' | 'fail' }
export interface AiGameLake { round: number; holder: number; target: number; claim: Camp | null }
export interface AiDecision {
  id: number; at: number; round: number; attempt: number; kind: AiDecisionKind; seat: number; nick: string; role: string; team: Camp;
  action: string;
  detail: { team?: number[]; vote?: boolean; card?: 'success' | 'fail'; target?: number; claim?: Camp | null; actual?: Camp };
  reason: string; rule?: string; suspectsLabel?: string; suspects?: { seat: number; score: number }[]; suspectsNote?: string; knowledge?: string;
  source: 'agent' | 'fallback';
}
export interface AiGameTrace {
  format: string; version: number; source: string; room: string; title: string; startedAt: string; endedAt: string;
  winner: Camp | null; seats: AiGameSeat[]; proposals: AiGameProposal[]; missions: AiGameMission[]; lakes: AiGameLake[];
  assassination: { target: number | null; hit: boolean | null } | null; decisions: AiDecision[]; notes: string[];
}
export interface AiGameListItem { id: string; name: string; createdAt: string; archived: boolean }

const ROLE_ZH: Readonly<Record<string, string>> = {
  get merlin() { return tx('梅林'); },
  get percival() { return tx('派西維爾'); },
  get loyal() { return tx('忠臣'); },
  get assassin() { return tx('刺客'); },
  get morgana() { return tx('莫甘娜'); },
  get mordred() { return tx('莫德雷德'); },
  get oberon() { return tx('奧伯倫'); },
  get minion() { return tx('爪牙'); },
};
export const roleZh = (role: string): string => ROLE_ZH[role] ?? role;

const KIND_LABEL: Readonly<Record<AiDecisionKind, string>> = {
  get team() { return tx('派隊'); },
  get vote() { return tx('投票'); },
  get mission() { return tx('任務'); },
  get lake() { return tx('湖'); },
  get declare() { return tx('湖的宣告'); },
  get assassinate() { return tx('刺殺'); },
};
/** 決定的種類，照網站語言（中文同 @avalon/shared 的 AI_DECISION_KIND_LABEL；那一份伺服器也用，不翻）。 */
export const decisionKindText = (kind: AiDecisionKind): string => KIND_LABEL[kind];

/** 決定在哪一段，照網站語言（中文同 @avalon/shared 的 decisionWhere）。 */
export function decisionWhereText(d: { kind: AiDecisionKind; round: number; attempt: number }): string {
  if (d.kind === 'assassinate') return '';
  if (d.kind === 'lake' || d.kind === 'declare') return tx`第 ${d.round} 局任務後`;
  if (d.kind === 'mission') return d.attempt ? tx`第 ${d.round} 局第 ${d.attempt} 次任務` : tx`第 ${d.round} 局任務`;
  return tx`第 ${d.round} 局第 ${d.attempt} 次`;
}

// ── 網址 ──────────────────────────────────────────────────────────────────────────────

/** #ai-games → { id: null }；#ai-games=<討論串 id> → { id }；其他 hash → null。也接受 #aigames、#ai-game。 */
export function parseAiGamesHash(hash: string | null | undefined): { id: string | null } | null {
  const raw = (hash ?? '').replace(/^#/, '').trim();
  if (/^ai-?games?$/i.test(raw)) return { id: null };
  const m = /^ai-?games?[=/]([0-9]{15,22})$/i.exec(raw);
  return m ? { id: m[1] } : null;
}

export function aiGamesHash(id?: string | null): string {
  return id ? `#ai-games=${id}` : '#ai-games';
}

// ── 清單 ──────────────────────────────────────────────────────────────────────────────

/**
 * 討論串標題「AI騎士對局 yyyymmdd_HHMM 房間描述／房號」（2026-11-26 以前「百科AI對局 …」，新舊都認）→ 顯示用的時間與房間。
 * 讀不懂時 when 空字串、where＝標題（舊的「含百科機器人」記號顯示成「含AI騎士」）。
 */
export function parseAiGameName(name: string): { when: string; where: string } {
  const m = /^(?:AI騎士|百科AI)對局\s+(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})\s*(.*)$/.exec(name.trim());
  if (!m) return { when: '', where: /* 不翻：DC 討論串的標題，換掉舊記號而已 */ name.replace(/^(?:AI騎士|百科AI)對局\s*/, '').replace('含百科機器人', '含AI騎士') };
  return { when: `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`, where: m[6] || '' };
}

// ── 回顧 ──────────────────────────────────────────────────────────────────────────────

/**
 * 一段的公開紀錄，寫成文字牌譜（牌譜紀錄同一套，站長 2026-12-13「系統要一致」）：
 * lead 是前面的說明（「隊長 1」），line 是那一行文字牌譜（「130 2457-」「ooo」「0>3 ?」），roundIndex 給任務行上色用。
 */
export interface ReviewFact { lead: string; line: string; roundIndex?: number }

export interface ReviewBlock {
  key: string;
  title: string;
  facts: ReviewFact[];
  decisions: AiDecision[];
}
export interface ReviewSection { key: string; title: string; blocks: ReviewBlock[] }

function proposalFact(p: AiGameProposal, seats: number): ReviewFact {
  const leader = seatChar(p.leader);
  const lead = p.forced ? tx`隊長 ${leader} 強制` : p.approved ? tx`隊長 ${leader} 過` : tx`隊長 ${leader}`;
  const line = p.forced ? seatDigits(p.team) : [seatDigits(p.team), ...voteMarks(p.team, p.approve, seats)].join(' ');
  return { lead, line };
}

/**
 * 依局分段（同 DC 的後續訊息）：每一局＝每次提議（公開紀錄＋AI騎士 的派隊、投票）、任務、湖；最後是刺殺。
 * `filter` 只留符合的決定（座位、種類）；沒有決定的段落還是留著公開紀錄，除非有篩選。
 */
export function reviewSections(t: AiGameTrace, filter: (d: AiDecision) => boolean = () => true, filtering = false): ReviewSection[] {
  const ds = t.decisions.filter(filter);
  const seatCount = Math.max(5, t.seats.length, ...t.seats.map((s) => s.seat), ...t.proposals.flatMap((p) => [...p.approve, ...p.reject]));
  const rounds = new Set<number>([
    ...t.proposals.map((p) => p.round), ...t.missions.map((m) => m.round), ...t.lakes.map((l) => l.round),
    ...t.decisions.filter((d) => d.kind !== 'assassinate').map((d) => d.round),
  ]);
  const out: ReviewSection[] = [];
  const keep = (b: ReviewBlock): boolean => b.decisions.length > 0 || (!filtering && b.facts.length > 0);
  for (const r of [...rounds].sort((a, b) => a - b)) {
    const blocks: ReviewBlock[] = [];
    const attempts = new Set<number>([
      ...t.proposals.filter((p) => p.round === r).map((p) => p.attempt),
      ...t.decisions.filter((d) => d.round === r && (d.kind === 'team' || d.kind === 'vote')).map((d) => d.attempt),
    ]);
    for (const a of [...attempts].sort((x, y) => x - y)) {
      const p = t.proposals.find((x) => x.round === r && x.attempt === a);
      blocks.push({
        key: `r${r}a${a}`, title: tx`第 ${a} 次提議`, facts: p ? [proposalFact(p, seatCount)] : [],
        decisions: ds.filter((d) => d.round === r && d.attempt === a && (d.kind === 'team' || d.kind === 'vote')),
      });
    }
    const m = t.missions.find((x) => x.round === r);
    blocks.push({
      key: `r${r}m`, title: tx('任務'),
      facts: m ? [{ lead: seatDigits(m.team), line: 'o'.repeat(Math.max(0, m.team.length - m.fails)) + 'x'.repeat(m.fails), roundIndex: r - 1 }] : [],
      decisions: ds.filter((d) => d.round === r && d.kind === 'mission'),
    });
    const l = t.lakes.find((x) => x.round === r);
    blocks.push({
      key: `r${r}l`, title: tx('湖'),
      facts: l ? [{ lead: '', line: `${seatChar(l.holder)}>${seatChar(l.target)} ${l.claim === 'good' ? 'o' : l.claim === 'evil' ? 'x' : '?'}` }] : [],
      decisions: ds.filter((d) => d.round === r && (d.kind === 'lake' || d.kind === 'declare')),
    });
    const kept = blocks.filter(keep);
    if (kept.length) out.push({ key: `r${r}`, title: tx`第 ${r} 局`, blocks: kept });
  }
  const a = t.assassination;
  const target = a?.target ? seatText(a.target) : '';
  const kill: ReviewBlock = {
    key: 'kill', title: tx('刺殺'),
    facts: a?.target ? [{ lead: a.hit === true ? tx`刺客刺 ${target}，刺中梅林` : a.hit === false ? tx`刺客刺 ${target}，沒中` : tx`刺客刺 ${target}`, line: '' }] : [],
    decisions: ds.filter((d) => d.kind === 'assassinate'),
  };
  if (keep(kill)) out.push({ key: 'kill', title: tx('刺殺'), blocks: [kill] });
  return out;
}

/** 結果一句話（同 DC 摘要）。 */
export function resultText(t: Pick<AiGameTrace, 'winner' | 'missions' | 'assassination'>): string {
  const blue = t.missions.filter((m) => m.result === 'success').length;
  const red = t.missions.filter((m) => m.result === 'fail').length;
  const score = tx`任務 藍 ${blue}：紅 ${red}`;
  const a = t.assassination;
  const target = a?.target ? seatText(a.target) : '';
  const stab = !target ? '' : a?.hit === true ? tx`刺客刺 ${target} 刺中梅林` : a?.hit === false ? tx`刺客刺 ${target} 沒中` : tx`刺客刺 ${target}`;
  if (t.winner === 'good') return stab ? tx`藍方勝（${score}，${stab}）` : tx`藍方勝（${score}）`;
  if (t.winner === 'evil') {
    const how = red >= 3 ? tx('三紅') : stab;
    return how ? tx`紅方勝（${score}，${how}）` : tx`紅方勝（${score}）`;
  }
  return tx`勝負不明（${score}）`;
}

export { seatText };
