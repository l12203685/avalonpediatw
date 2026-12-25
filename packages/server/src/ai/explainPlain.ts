/**
 * explainPlain — 練習局局後回顧的白話理由（站長 2026-12-09：玩家說 AI 的選擇理由看不太懂）。
 *
 * 每一步分三段（`PlainReason`）：
 *   know   這時候它知道什麼：它的角色看得到的（梅林看到的紅方、派西的拇指、紅方隊友、自己湖到的結果）＋場上的公開紀錄。
 *   read   它怎麼看各家：誰比較可疑（好人）／誰比較像梅林（紅方），以及公開紀錄裡跟這個判斷有關的事。
 *   choice 所以它選了什麼：真正觸發的那條規則（從 explain.ts 重算的決策路徑翻譯）＋跟其他選項比的取捨。
 *
 * 鐵律：只翻譯真實的決策依據，不加 AI 沒用到的原因；所有內容只取自那一個座位在那個時點的觀察（`PlayerObservation`），
 * 不碰 `allEvilIds` 以外的他人身分（`allEvilIds` 只有刺殺時、紅方本來就知道的範圍裡才有），也不碰局後才公開的角色。
 * 原始分數、內部規則名留在原本的欄位（reason／rule／suspects），網站收在「細節」裡。
 *
 * 用語照站內寫法：座位「N家」、10 號位「0家」；正常票／異常票、內白／外黑／內黑／外白、尾家強制局、外灑、拇指、
 * 鐵好／偏好／中立／偏壞／鐵壞（docs/avalon-wiki 入門基礎〈黑白球投票〉、進階思考〈思考原理〉）。
 * 站長 2026-12-10：真人講思路只講事情和邏輯，不講機率。好人的「它怎麼看」和派隊、投票的比較不再貼光譜標籤（標籤只是分數的換句話說），
 * 改寫推動那個判斷的那件事（explainEvidence.ts，拿掉一件事重算）；找不到就寫「先保留」。
 * 第二批（#596，2026-12-23）：「它知道什麼」列出先前的提議與票（牌譜寫法）；規則句、一般比較那條也不講分數、幾成、比例、機會、估計
 * （混合策略照實說「有時這樣、有時那樣，這次…」）。整段白話的檢查在 `__tests__/ExplainNoProbability.test.ts`。
 */
import type { AgentAction, PlayerObservation } from './types';
import type { AgentTuning } from './AgentTuning';
import { isForcedVoteRecord } from './belief/BeliefOptions';
import { spotLineZh } from './explainEvidence';
import { failCards, missionFailed } from './missionFacts';
import { r4MatchPointNow } from './R4MatchPoint';
import { leaderAhead, tailLeaderOf } from './GoodVoteAlt';
import { failsNeeded, leadsLaterThisRound } from './BlueRound38';
import type { TeamFloorSwap } from './TeamFloor';
import type { SeatReason, SelfCheckSwap } from './SelfCheck';

/** 一步決策的白話理由（三段都是完整的句子）。 */
export interface PlainReason {
  /** 這時候它知道什麼：角色視角＋場上的公開資訊。 */
  know: string;
  /** 它怎麼看各家：誰比較可疑、為什麼。 */
  read: string;
  /** 所以它選了什麼，以及跟其他選項比的取捨。 */
  choice: string;
}

export interface PlainRanked {
  id: string;
  score: number;
}

export const ROLE_ZH: Readonly<Record<string, string>> = Object.freeze({
  merlin: '梅林',
  percival: '派西維爾',
  loyal: '忠臣',
  assassin: '刺客',
  morgana: '莫甘娜',
  mordred: '莫德雷德',
  oberon: '奧伯倫',
  minion: '爪牙',
});

// ── 座位 ─────────────────────────────────────────────────────────

function seatNo(obs: PlayerObservation, id: string): number {
  return obs.allPlayerIds.indexOf(id) + 1;
}

function digit(seat: number): string {
  return seat === 10 ? '0' : String(seat);
}

/** 「4家」 */
export function plainSeat(obs: PlayerObservation, id: string): string {
  return `${digit(seatNo(obs, id))}家`;
}

/** 「1、4、0家」（照座位順序，0家最後）；空的時候「沒有人」。 */
export function plainSeats(obs: PlayerObservation, ids: readonly string[]): string {
  const seats = ids.map((id) => seatNo(obs, id)).filter((s) => s > 0).sort((a, b) => a - b);
  return seats.length === 0 ? '沒有人' : `${seats.map(digit).join('、')}家`;
}

function roleZh(obs: PlayerObservation): string {
  return ROLE_ZH[obs.myRole as string] ?? String(obs.myRole);
}

function isOberon(obs: PlayerObservation): boolean {
  return (obs.myRole as string) === 'oberon';
}

/** 紅方裡看得到隊友的（奧伯倫以外）。 */
export function seesAllies(obs: PlayerObservation): boolean {
  return obs.myTeam === 'evil' && !isOberon(obs);
}

/** 0..1 的紅方嫌疑 → wiki 的陣營光譜（鐵好 ⇔ 偏好 ⇔ 中立 ⇔ 偏壞 ⇔ 鐵壞）。 */
export function leanTxt(p: number): string {
  if (p >= 0.99) return '鐵壞';
  if (p >= 0.6) return '偏壞';
  if (p <= 0.01) return '鐵好';
  if (p <= 0.3) return '偏好';
  return '中立';
}

function same(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100);
}

function allTied(ranked: readonly PlainRanked[]): boolean {
  return ranked.length > 1 && ranked.every((r) => same(r.score, ranked[0].score));
}

/** 還沒有任何一次派隊、任務、湖。 */
function noRecordYet(obs: PlayerObservation): boolean {
  return (obs.voteHistory ?? []).length === 0 && (obs.questHistory ?? []).length === 0 && (obs.lakeHistory ?? []).length === 0;
}

/** 分數最高的一組（同分的一起），最多 `max` 位。 */
function topGroup(ranked: readonly PlainRanked[], max = 3): PlainRanked[] {
  if (ranked.length === 0) return [];
  const top = ranked.filter((r) => same(r.score, ranked[0].score));
  return top.slice(0, max);
}

// ── 這時候它知道什麼 ─────────────────────────────────────────────

/** 角色本身看得到的（不含公開紀錄）。 */
export function plainRoleView(obs: PlayerObservation): string {
  const role = obs.myRole as string;
  const parts: string[] = [];
  if (role === 'merlin') parts.push(`它是梅林，看得到紅方 ${plainSeats(obs, obs.knownEvils)}（莫德雷德它看不到）`);
  else if (role === 'percival') {
    const w = obs.knownWizards ?? [];
    parts.push(w.length > 0
      ? `它是派西維爾，看到 ${plainSeats(obs, w)} 兩根拇指（一位是梅林、一位是莫甘娜，分不出誰是誰）`
      : '它是派西維爾');
  } else if (role === 'loyal') parts.push('它是忠臣，沒有額外資訊，只能看場上的紀錄');
  else if (role === 'oberon') parts.push('它是奧伯倫（紅方），不知道其他紅方是誰，其他紅方也不知道它');
  else if (obs.myTeam === 'evil') {
    parts.push(obs.knownEvils.length > 0
      ? `它是${roleZh(obs)}（紅方），認得紅方隊友 ${plainSeats(obs, obs.knownEvils)}（奧伯倫它看不到）`
      : `它是${roleZh(obs)}（紅方），看不到其他隊友`);
  } else parts.push(`它是${roleZh(obs)}`);
  for (const l of obs.myLakeResults ?? []) {
    parts.push(`第 ${l.round} 局它湖了 ${plainSeat(obs, l.targetId)}，看到是${l.result === 'evil' ? '壞人' : '好人'}`);
  }
  return parts.join('；');
}

function scoreTxt(obs: PlayerObservation): string {
  const r = obs.questResults ?? [];
  const g = r.filter((x) => x === 'success').length;
  const e = r.filter((x) => x === 'fail').length;
  return `任務比分 好人 ${g}：紅方 ${e}`;
}

/** 這一局第幾次提議（還沒投的這一次）。 */
export function proposalNo(obs: PlayerObservation): number {
  return obs.voteHistory.filter((v) => v.round === obs.currentRound).length + 1;
}

/** 公開紀錄：先前的提議與票（牌譜寫法）、任務結果、湖的宣告。 */
function boardTxt(obs: PlayerObservation): string[] {
  const out: string[] = [];
  // #596：先前每一次提議和票照牌譜寫法列出來（隊長、隊伍、內黑 -、外白 +；強制局沒有票）。
  const votes = obs.voteHistory ?? [];
  if (votes.length > 0) out.push(`先前的提議與票（- 內黑、+ 外白）：${votes.map((v) => spotLineZh(obs, v)).join('、')}`);
  const quests = obs.questHistory ?? [];
  const failed = quests.filter((q) => missionFailed(q));
  const passed = quests.filter((q) => !missionFailed(q));
  if (failed.length > 0) {
    out.push(`失敗過的任務：${failed.map((q) => `第 ${q.round} 局（${plainSeats(obs, q.team)}，${failCards(q)} 張失敗）`).join('、')}`);
  }
  if (passed.length > 0) {
    out.push(`成功過的任務：${passed.map((q) => `第 ${q.round} 局（${plainSeats(obs, q.team)}${failCards(q) > 0 ? `，但有 ${failCards(q)} 張失敗` : ''}）`).join('、')}`);
  }
  const lakes = (obs.lakeHistory ?? []).filter((l) => l.declaredClaim !== 'none');
  if (lakes.length > 0) {
    out.push(`湖的宣告：${lakes.map((l) => `第 ${l.round} 局 ${plainSeat(obs, l.holderId)} 說 ${plainSeat(obs, l.targetId)} 是${l.declaredClaim === 'evil' ? '壞人' : '好人'}`).join('、')}`);
  }
  return out;
}

export type PlainKind = 'team_propose' | 'team_vote' | 'quest_card' | 'lake_target' | 'lake_declare' | 'assassinate';

/** (1) 這時候它知道什麼。 */
export function plainKnow(obs: PlayerObservation, kind: PlainKind): string {
  const parts: string[] = [plainRoleView(obs)];
  const head = `現在是第 ${obs.currentRound} 局，${scoreTxt(obs)}`;
  if (kind === 'team_propose' || kind === 'team_vote') {
    const n = proposalNo(obs);
    const forced = (obs.failCount ?? 0) >= 4;
    parts.push(`${head}，這是這一局第 ${n} 次派隊${n > 1 ? `（前面否決了 ${n - 1} 次）` : ''}${forced ? '，這次是尾家強制局（不投票直接出任務）' : ''}`);
  } else if (kind === 'assassinate') {
    parts.push(`好人拿下了三個任務，紅方只剩刺殺：刺中梅林紅方就翻盤`);
  } else {
    parts.push(head);
  }
  if (kind === 'team_vote' || kind === 'quest_card') {
    const team = obs.proposedTeam ?? [];
    if (team.length > 0) {
      parts.push(`這次的隊伍是 ${plainSeats(obs, team)}（隊長 ${plainSeat(obs, obs.currentLeader)}），它${team.includes(obs.myPlayerId) ? '在' : '不在'}隊上`);
    }
  }
  parts.push(...boardTxt(obs));
  return `${parts.join('。')}。`;
}

// ── 它怎麼看各家 ─────────────────────────────────────────────────

/** 公開紀錄裡跟「這一家可不可疑」有關的事（好人的讀法；只用這個座位看得到的）：「up」= true 只列讓他更可疑的，false 只列讓人放心的。 */
export function plainSeatFacts(obs: PlayerObservation, id: string, up: boolean): string[] {
  const out: string[] = [];
  const add = (bad: boolean, txt: string): void => { if (bad === up) out.push(txt); };
  if (obs.myRole === 'merlin' && obs.knownEvils.includes(id)) add(true, '是它親眼看到的紅方');
  for (const l of obs.myLakeResults ?? []) {
    if (l.targetId === id) add(l.result === 'evil', `被它自己湖過，看到是${l.result === 'evil' ? '壞人' : '好人'}`);
  }
  const failedOn = obs.questHistory.filter((q) => missionFailed(q) && q.team.includes(id)).map((q) => q.round);
  if (failedOn.length > 0) add(true, `出過第 ${failedOn.join('、')} 局失敗的任務`);
  for (const q of obs.questHistory) {
    if (!missionFailed(q)) continue;
    const sent = [...obs.voteHistory].reverse().find((v) => v.round === q.round && v.approved);
    if (!sent || isForcedVoteRecord(sent)) continue;
    if (sent.leader === id) add(true, `第 ${q.round} 局派出了後來失敗的隊`);
    else if (!q.team.includes(id) && sent.votes[id] === true) add(true, `第 ${q.round} 局不在隊上卻贊成（外白）了後來失敗的隊`);
  }
  const onPassed = obs.questHistory.filter((q) => !missionFailed(q) && q.team.includes(id));
  const cleanOn = onPassed.filter((q) => failCards(q) === 0).map((q) => q.round);
  const dirtyOn = onPassed.filter((q) => failCards(q) > 0).map((q) => q.round);
  if (dirtyOn.length > 0) add(true, `出過第 ${dirtyOn.join('、')} 局成功、但有失敗牌的任務`);
  if (cleanOn.length > 0) add(false, `出過第 ${cleanOn.join('、')} 局成功的任務`);
  for (const l of obs.lakeHistory ?? []) {
    if (l.targetId === id && l.declaredClaim !== 'none' && l.holderId !== obs.myPlayerId) {
      add(l.declaredClaim === 'evil', `第 ${l.round} 局被 ${plainSeat(obs, l.holderId)} 湖、宣告是${l.declaredClaim === 'evil' ? '壞人' : '好人'}`);
    }
  }
  return out;
}

/**
 * 一家的理由：推動這個判斷的那件事（白話，主詞是那一家），`up` = true 找讓它更可疑的事、false 找讓它放心的事；
 * 找不到（沒有哪一件事推得動）回 null。由 explain.ts 用 `explainEvidence` 的「拿掉一件事重算」算出來。
 */
export type SeatWhy = (id: string, up: boolean) => string | null;

/** 沒有後驗可以「拿掉一件事重算」時的理由：公開紀錄裡朝那個方向的事。 */
const factWhy = (obs: PlayerObservation): SeatWhy => (id, up) => plainSeatFacts(obs, id, up).join('、') || null;

/**
 * 接在「它最懷疑 4、7家」後面的理由：「：4家 在 2-2 派了…；沒有哪一件紀錄特別指向 7家」。說得出是哪一件事的一家一句（照座位順序，
 * 跟前面 `plainSeats` 列的一樣；理由相同的合成一句），說不出的合成一句照實說；都說不出時「，不過沒有哪一件紀錄特別指向他們」。
 * 前面列的每一家都是同一個理由時不再報一次座位（「它最懷疑 2、5家：都是它親眼看到的紅方」）。
 */
function whyTail(obs: PlayerObservation, ids: readonly string[], up: boolean, why: SeatWhy): string {
  const byReason = new Map<string | null, string[]>();
  for (const id of [...ids].sort((a, b) => seatNo(obs, a) - seatNo(obs, b))) {
    const w = why(id, up) || null;
    byReason.set(w, [...(byReason.get(w) ?? []), id]);
  }
  const bare = byReason.get(null) ?? [];
  byReason.delete(null);
  const none = (who: string): string => `沒有哪一件紀錄特別${up ? `指向${who}` : `替${who}擔保`}`;
  if (byReason.size === 0) return `，不過${none(ids.length > 1 ? '他們' : '他')}`;
  const said = (w: string, who: readonly string[]): string => (who.length > 1 ? `${/^(?:在|不在|是|出過|跟|被)/.test(w) ? '都' : ''}${w.replace(/(?<!其)他(?!們)/g, '他們')}` : w);
  if (byReason.size === 1 && bare.length === 0) {
    const [[w, who]] = [...byReason] as [string, string[]][];
    return `：${said(w, who).replace(/^的/, '')}`;
  }
  const rows = ([...byReason] as [string, string[]][]).map(([w, who]) => `${plainSeats(obs, who)}${w.startsWith('的') ? '' : ' '}${said(w, who)}`);
  if (bare.length > 0) rows.push(none(` ${plainSeats(obs, bare)}${up ? '' : ' '}`));
  return `：${rows.join('；')}`;
}

/** 最懷疑的、最放心的各是誰、為什麼；兩邊都說不出是哪一件事 = `vague`（只說「稍微懷疑」）。 */
function readSides(obs: PlayerObservation, ranked: readonly PlainRanked[], why: SeatWhy): { topIds: string[]; lowIds: string[]; up: string; down: string; vague: boolean } {
  const topIds = topGroup(ranked).map((r) => r.id);
  const lowIds = topGroup([...ranked].reverse(), 2).map((r) => r.id).filter((id) => !topIds.includes(id));
  const up = whyTail(obs, topIds, true, why);
  const down = lowIds.length > 0 ? whyTail(obs, lowIds, false, why) : '';
  return { topIds, lowIds, up, down, vague: !up.startsWith('：') && !down.startsWith('：') };
}

/**
 * 好人（含奧伯倫看公開紀錄）的讀法：`ranked` 是紅方嫌疑的排名（高的在前，不含自己），只拿來決定先講誰。
 * 每一家講推動那個判斷的那件事（`why`：這一手的決定讀的那個後驗；沒給時用公開紀錄裡的事實）；兩邊都說不出是哪一件事時合成一句。
 * 不貼「偏壞／偏好」之類的標籤：標籤只是分數的換句話說，不是理由（站長 2026-12-10）。
 */
export function plainReadRed(obs: PlayerObservation, ranked0: readonly PlainRanked[], scope = '', why: SeatWhy = factWhy(obs), who = '它'): string {
  // 派西的兩根拇指不放進排名，另外照兩個世界說（#596）。
  const thumbs = percivalThumbs(obs, ranked0);
  const ranked = thumbs.length > 0 ? ranked0.filter((r) => !thumbs.includes(r.id)) : ranked0;
  const lead = `${isOberon(obs) ? '它不知道誰是隊友，只能跟好人一樣看公開紀錄。' : ''}${thumbs.length > 0 ? `${plainThumbWorlds(obs, thumbs)}。` : ''}${scope}`;
  if (ranked.length === 0) return `${lead}沒有可以比較的人。`;
  // 全場第一次派隊：排名只來自它自己的開局偏好，不是哪一家做了什麼。
  if (noRecordYet(obs) && obs.knownEvils.length === 0) return `${lead}還沒有任何紀錄，先保留。`;
  if (allTied(ranked)) return `${lead}照${readBasis(obs)}還分不出誰比較可疑，先保留。`;
  const { topIds, lowIds, up, down, vague } = readSides(obs, ranked, why);
  if (vague) {
    return `${lead}${who}稍微懷疑 ${plainSeats(obs, topIds)}${lowIds.length > 0 ? `、稍微放心 ${plainSeats(obs, lowIds)}` : ''}，不過沒有哪一件紀錄特別指得出誰好誰壞，先保留。`;
  }
  const parts = [`${who}最懷疑 ${plainSeats(obs, topIds)}${up}${up.startsWith('：') ? '' : '，先保留'}`];
  if (lowIds.length > 0) parts.push(`相對最放心 ${plainSeats(obs, lowIds)}${down}`);
  return `${lead}${parts.join('。')}。`;
}

/** 「它怎麼看」裡「它最懷疑 …」列的那幾家（派西的拇指另外說；還分不出來 = []）。 */
export function plainMostSuspected(obs: PlayerObservation, ranked0: readonly PlainRanked[]): string[] {
  const thumbs = percivalThumbs(obs, ranked0);
  const ranked = ranked0.filter((r) => !thumbs.includes(r.id));
  return ranked.length === 0 || allTied(ranked) || noRecordYet(obs) ? [] : topGroup(ranked).map((r) => r.id);
}

/**
 * 派西看到的兩根拇指（兩根都在、不是自己）；其他角色 = []。百科〈派西維爾〉（wiki-176）〈思考 SOP〉：兩根拇指一梅一娜，派西分成
 * 「A 梅 B 娜」「B 梅 A 娜」兩個世界來讀——拇指不是「最懷疑／最放心」排名裡的一般座位（#596）。
 */
function percivalThumbs(obs: PlayerObservation, ranked?: readonly PlainRanked[]): string[] {
  const t = obs.knownWizards ?? [];
  if (obs.myRole !== 'percival' || t.length !== 2 || t[0] === t[1] || t.includes(obs.myPlayerId)) return [];
  // 已經分出誰是梅林（自己湖過其中一根，或讀法裡有一根確定好／確定紅）：不再是兩個世界，照一般座位排（Gemini 審查 #601）。
  if ((obs.myLakeResults ?? []).some((r) => t.includes(r.targetId))) return [];
  if (ranked && ranked.some((r) => t.includes(r.id) && (r.score <= 1e-9 || r.score >= 1 - 1e-9))) return [];
  return [t[0], t[1]];
}

/** 「2、7家 是它看到的兩根拇指……分成兩個世界來讀」（`t` = `percivalThumbs`）；沒有 = ''。 */
function plainThumbWorlds(obs: PlayerObservation, t: readonly string[]): string {
  if (t.length !== 2) return '';
  return `${plainSeats(obs, t)} 是它看到的兩根拇指，分成兩個世界來讀（${plainSeat(obs, t[0])}是梅林，或${plainSeat(obs, t[1])}是梅林）`;
}

/** 紅方找梅林時，一家的「像梅林」紀錄（explain.ts 用的 `estimateMerlinLikenessFromHistory` 的三個來源）。 */
export function plainMerlinFacts(obs: PlayerObservation, id: string): string[] {
  const allies = new Set(obs.knownEvils);
  let rejected = 0;
  let approved = 0;
  for (const v of obs.voteHistory) {
    if (isForcedVoteRecord(v) || !v.team.some((x) => allies.has(x))) continue;
    if (v.votes[id] === false) rejected += 1;
    else if (v.votes[id] === true) approved += 1;
  }
  const out: string[] = [];
  if (rejected > 0) out.push(`反對過 ${rejected} 次有紅方隊友的隊`);
  if (approved > 0) out.push(`贊成過 ${approved} 次有紅方隊友的隊`);
  const failed = obs.questHistory.filter((q) => missionFailed(q) && q.team.includes(id)).length;
  if (failed > 0) out.push(`出過 ${failed} 次失敗的任務`);
  return out;
}

/**
 * 紅方（奧伯倫以外）的讀法：它在找梅林。`ranked` 是像梅林的排名（高的在前，不含隊友與自己）。
 * 像梅林的依據就是公式裡的三件事：反對有紅方隊友的隊（加分）、贊成那種隊（減分）、出過失敗的任務（減分）。
 */
export function plainReadMerlin(obs: PlayerObservation, ranked: readonly PlainRanked[], scope = ''): string {
  const head = `它在找最後要刺的梅林：常反對有紅方隊友的隊的人比較像，贊成那種隊、出過失敗任務的人比較不像。${scope}`;
  if (ranked.length === 0) return `${head}`;
  if (allTied(ranked)) return `${head}目前還看不出誰像。`;
  const top = topGroup(ranked);
  const rest = ranked.filter((r) => !top.some((t) => t.id === r.id));
  const second = rest.length > 0 && !allTied(rest) ? topGroup(rest, 2) : [];
  // 紀錄一樣的合在一起說（「4、5、6家（都反對過 1 次有紅方隊友的隊）」）。
  const byFacts = new Map<string, string[]>();
  for (const r of top) {
    const f = plainMerlinFacts(obs, r.id).join('、');
    byFacts.set(f, [...(byFacts.get(f) ?? []), r.id]);
  }
  const rows = [...byFacts].map(([f, ids]) => `${plainSeats(obs, ids)}${f ? `（${ids.length > 1 ? '都' : ''}${f}）` : ''}`);
  return `${head}目前最像的是 ${rows.join('、')}${second.length > 0 ? `，其次 ${plainSeats(obs, second.map((r) => r.id))}` : ''}。`;
}

// ── 規則翻譯（前向推理的決策路徑） ──────────────────────────────

const PURPOSE_PLAIN: Readonly<Record<string, string>> = {
  threeBlueWins: '讓好人拿下任務',
  threeRedWins: '讓紅方拿下任務',
  hideMerlin: '藏住梅林',
  findMerlin: '找出梅林',
  mimicMerlin: '裝得像梅林',
  hidePercival: '藏住派西維爾',
  hideFromMerlin: '別被梅林看出來',
  avoidFriendlyFire: '別害到自己人',
  findGoodTeam: '派出全是好人的隊',
  dontOverPushRed: '別把紅方排得太明顯',
  forceMerlinKill: '逼梅林現形好刺殺',
};

/** 「讓好人拿下任務，其次是藏住梅林」：只講先後，不講幾成（#596）；沒有權重時空字串。`evil`：紅方挑好人的隊是為了裝得像忠臣。 */
export function plainPurposes(purposes: Readonly<Record<string, number>> | undefined, evil = false): string {
  if (!purposes) return '';
  const top = Object.entries(purposes)
    .filter(([, w]) => w > 0.001)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2);
  // 一樣重的不分先後。
  return top.map(([k]) => (evil && k === 'findGoodTeam' ? '派得像忠臣' : PURPOSE_PLAIN[k] ?? k)).join(top.length > 1 && same(top[0][1], top[1][1]) ? '和' : '，其次是');
}

type RuleFn = (m: RegExpMatchArray, obs: PlayerObservation, action: AgentAction, tuning: Readonly<AgentTuning>) => string;

/** 這一票是不是照紅方兩勝的第 4 局讀（`r4MatchPoint` 位元 2）。設定一定要給：只看局面會漏掉陣營和紅方的忠臣視角（#600 第 3 點）。 */
const mpVote = (obs: PlayerObservation, tuning: Readonly<AgentTuning>): boolean => r4MatchPointNow(tuning, obs, 2);
const offTeam = (obs: PlayerObservation): boolean => !(obs.proposedTeam ?? []).includes(obs.myPlayerId);

/**
 * 它實際讀的東西（#600 第 9 點）：忠臣只有公開紀錄；派西的讀法（後驗與確定性層）還用到它看到的拇指（兩根裡一位梅林、一位莫甘娜），
 * 所以覆盤不能寫「照公開紀錄」——寫「公開紀錄和它看到的拇指」；梅林的還用到他看到的紅方。「只看公開紀錄的忠臣」那種說法講的是別人的視角，不經過這裡。
 */
export function readBasis(obs: PlayerObservation): string {
  if (obs.myRole === 'merlin' && obs.knownEvils.length > 0) return '公開紀錄和它看到的紅方';
  return obs.myRole === 'percival' && (obs.knownWizards ?? []).length > 0 ? '公開紀錄和它看到的拇指' : '公開紀錄';
}
/** 把自己讀法的「公開紀錄」換成它實際讀的東西（`readBasis`）。 */
const ownRead = (obs: PlayerObservation, s: string): string => s.replace(/公開紀錄/g, readBasis(obs));

function voteWord(action: AgentAction): string {
  return action.type === 'team_vote' ? (action.vote ? '贊成' : '反對') : '';
}

function cardWord(action: AgentAction): string {
  return action.type === 'quest_vote' ? (action.vote === 'fail' ? '出失敗' : '出成功藏身分') : '';
}

// 白話只講邏輯，不講「估計／機會／機率／幾成」（站長 2026-12-10「我們都是純邏輯 思維 想法」）；推動這一票的那件事接在後面（voteEvidence）。
const BAYES_REASON: Readonly<Record<string, string>> = {
  onDefault: '它在隊上；公開紀錄看不出這隊有足夠的紅方讓任務失敗，所以照正常票贊成',
  onState: '它在隊上；這隊有點可疑，但照目前的局面（比分、之後自己還會不會派隊、有沒有被宣告是壞人的人），它還是贊成',
  bad: '它在隊上，但公開紀錄指向這隊有足夠的紅方讓任務失敗，所以反對',
  provFail: '照公開紀錄可以推出這隊一定有足夠的紅方讓任務失敗，所以反對',
  provRed: '照公開紀錄可以推出這隊一定有紅方，它又不在隊上，所以反對',
  lakeRed: '隊上有被湖宣告是壞人的人（宣告的人它覺得可信），所以反對',
  good: '它不在隊上，但照公開紀錄這隊看起來全是好人，所以外白贊成',
  alt: '它不在隊上；後面的隊長一直到尾家強制局都派不出更乾淨的隊，所以外白贊成這隊',
  reuse: '隊長原封不動派了最近一次成功任務的隊，它外白贊成',
  fourth: '第 3 局第 4 次提議、比分 1：1，尾家強制局的隊長不在這隊、又出過失敗的任務，所以它外白贊成這隊',
  merlinLead: '它讀得出是梅林的那根拇指當隊長、另一根拇指不在隊上，所以外白贊成',
  r4: '第 4 局要兩張失敗才會失敗，一個紅方讓不了任務失敗；這隊看不出有兩個紅方同車，所以外白贊成',
  offDefault: '它不在隊上，這隊沒有乾淨到值得外白，所以照正常票反對',
};

/** 紅方兩勝的第 4 局（〈聽牌與決勝局〉一、派票：1:2 的第 4 局可以容許一人不確定，重點是不讓兩個壞人同車）。 */
const MATCH_POINT_HEAD = '第 4 局要兩張失敗、紅方已經兩勝：這局的重點是不讓兩個紅方同車（〈聽牌與決勝局〉）';

/** 紅方兩勝的第 4 局的票：贊成＝看不出有兩個紅方同車；反對＝公開紀錄指向可能兩個紅方同車（照後驗，不是數不確定的人）。 */
function matchPointVoteTxt(obs: PlayerObservation, approve: boolean, outerWhite = false, tail = false): string {
  if (!approve) return `${MATCH_POINT_HEAD}；照${readBasis(obs)}，這隊可能有兩個紅方同車，所以反對`;
  return outerWhite
    ? `${MATCH_POINT_HEAD}；這隊看不出有兩個紅方同車，一個紅方讓不了任務失敗，隊上的人都贊成時再一顆外白就過半出任務，所以外白贊成${tail ? '，不讓局面拖到尾家' : ''}`
    : `${MATCH_POINT_HEAD}；這隊看不出有兩個紅方同車，一個紅方讓不了任務失敗，所以贊成`;
}

/**
 * 紅方兩勝的第 4 局在隊上先看尾家（R4MatchPointVote.ts；wiki-207 一、投票「在兩紅前提下尾派為鐵好 => 內黑防守」「外白洗尾」）。
 * `mpTail`：否決把任務留給可以信任的尾家（自己、或照讀法可以信任的好人）。
 */
const MP_TAIL = (obs: PlayerObservation): string => (tailLeaderOf(obs) === obs.myPlayerId
  ? `${MATCH_POINT_HEAD}；尾家強制局的隊長就是它自己，它派得出比這隊更能避開兩個紅方同車的隊：否決只是多一次提議，所以在隊上內黑防守`
  : `${MATCH_POINT_HEAD}；尾家強制局的隊長照${readBasis(obs)}是可以信任的好人，他派的隊比這隊更能避開兩個紅方同車：否決只是多一次提議，所以在隊上內黑防守`);
/** `mpTailRed`：只說檢查過的——尾家前面會輪到自己時，自己也派不出明顯更乾淨的隊（中間的別人不比）。 */
const MP_TAIL_RED = (obs: PlayerObservation): string => {
  const fc = obs.failCount ?? 0;
  const selfAhead = Array.from({ length: Math.max(0, 3 - fc) }, (_, i) => leaderAhead(obs, i + 1)).includes(obs.myPlayerId);
  return `${MATCH_POINT_HEAD}；這隊有嫌疑，但尾家強制局的隊長可疑，他派的隊不會比這隊更能避開兩個紅方同車${selfAhead ? '，它自己在尾家之前當隊長也派不出明顯更乾淨的隊' : ''}：否決只會把局面推給尾家，所以贊成`;
};

/** 紅方兩勝的第 4 局（`r4MatchPoint` 位元 2）：隊外要一定有兩個紅才直接反對（BlueRound33）。 */
const PROV_RED_MP = `${MATCH_POINT_HEAD}；照公開紀錄可以推出這隊一定有兩個紅方，它又不在隊上，所以反對`;

/**
 * 投票先看尾家（TailFirstVote.ts；〈尾家與強制局〉的四種情況、〈聽牌與決勝局〉、〈內黑〉）。每一句只寫那條原則真的比過的事。
 */
function tailFirstTxt(why: string, obs: PlayerObservation): string {
  const id = tailLeaderOf(obs);
  const tail = id === null ? '尾家' : id === obs.myPlayerId ? '尾家（它自己）' : `尾家 ${plainSeat(obs, id)}`;
  const two = failsNeeded(obs) >= 2;
  const on = `它在隊上${two ? '；第 4 局要兩張失敗，怕的是兩個紅方同車' : ''}`;
  switch (why) {
    case 'asLoyal': return (obs.proposedTeam ?? []).includes(obs.myPlayerId)
      ? '只有它自己看得出這隊可疑，坐在同一個位置的忠臣看不出來；紅方還沒兩勝，這時內黑等於告訴別人它分得出拇指，所以照正常票贊成'
      : '只有它自己看得出該讓這隊先過，坐在同一個位置的忠臣看不出來；紅方還沒兩勝，這時外白等於告訴別人它分得出拇指，所以照正常票反對（外黑）';
    case 'normalOn': return `${on}；後面的隊長一路到${tail}，整體看下來等下去不會明顯比較可靠（前面的隊長派的隊不一定過得了，大半要看尾家），所以照正常票贊成`;
    case 'idleOn': return `${on}；場外還沒有會來的白球，它反對也改變不了結果，後面派的隊又沒有可靠很多，內黑只是多給別人線索，所以照正常票贊成`;
    case 'calmOn': return `${on}；後面也許派得出更可靠的隊，但紅方還沒兩勝、差得也不多，這時候內黑只是多給別人線索，所以照正常票贊成`;
    case 'styleOn': return `${on}；後面應該派得出更可靠的隊，但它的風格是在隊上很少內黑，差得還不夠多，所以照正常票贊成`;
    case 'keepOwn': return `${on}；這一局後面會輪到它自己當隊長，它派得出比這隊更可靠的隊：否決只是多一次提議，所以內黑，留給自己派`;
    case 'keepTail': return `${on}；${tail}可以信任，他派的隊會比這隊可靠：否決只是多一次提議，所以內黑，把任務留給尾家（保尾）`;
    case 'trustTail': return `${on}；紅方已經兩勝，這隊輸了就結束，而它信不過這隊，自己叫得出更可靠的隊；${tail}可以信任，否決之後他看得到這些黑球、還能換人，所以內黑，把任務留給尾家（保尾）`;
    case 'lostNow': return `${on}；紅方已經兩勝，這隊輸了就結束，而這隊有它很信不過的人；${tail}沒有特別可疑，否決之後他還能換人，所以內黑，把任務留給尾家`;
    case 'suspect': return `這隊${two ? '可能有兩個紅方同車' : '有它懷疑的人'}，讓後面的隊長重派會比較可靠，所以內黑`;
    case 'clear': return `${two ? '第 4 局要兩張失敗，一個紅方讓不了任務失敗；這隊看不出有兩個紅方同車' : '這隊看不出有紅方'}，等下去整體看來也不會更可靠，所以外白贊成`;
    case 'wash': return `${tail}可疑，而這隊夠好：讓它現在就出任務，不把這一局留給尾家，所以外白贊成（洗尾）`;
    case 'washBest': return `${tail}可疑，否決就輪到他強制局；這隊雖然不敢說全好，但已經接近它在場外叫得出來最乾淨的隊，比${tail}會派的隊可靠很多，所以外白贊成（洗尾）`;
    case 'better': return leadsLaterThisRound(obs)
      ? '這隊夠好；後面雖然還會輪到它自己，但要先等前面的隊長，自己派的也不一定過得了，等下去不會比較可靠，所以外白贊成'
      : `這隊夠好；後面的隊長一路到${tail}，整體看下來沒有這隊可靠，所以外白贊成`;
    case 'lastChance': return (obs.failCount ?? 0) === 3
      ? `紅方已經兩勝，否決就輪到${tail}強制局，而他很可疑；這隊比他會派的隊可靠，所以外白贊成，讓它現在就出任務`
      : `紅方已經兩勝，後面的隊長一路到${tail}都可疑，等下去也等不到更可靠的隊，所以外白贊成，讓眼前這隊出任務`;
    case 'ownTurn': return '這隊可以放行，但這一局後面還輪得到它自己派隊：外白等於放棄自己的派票，所以照正常票反對（外黑）';
    case 'thumbTail': return `${tail}是它還分不出來的拇指，不急著洗尾，所以照正常票反對（外黑）`;
    case 'ownTail': return '它不在隊上；這一局的尾家是它自己，不必搶在前面放行，所以照正常票反對（外黑），留給自己派';
    case 'keepOut': return `${tail}可以信任，他派的隊會比這隊可靠，所以外黑，把任務留給尾家（保尾）`;
    case 'notGood': return `${tail}雖然可疑，但這隊也${two ? '可能有兩個紅方同車' : '看不出全是好人'}，洗尾沒有把握，所以照正常票反對（外黑）`;
    default: return `它不在隊上；${tail}沒有可疑到要搶在前面放行，所以照正常票反對（外黑）`;
  }
}

const GATE_BLOCK = '（本來會贊成，但這隊被邏輯檢查擋下：公開邏輯看得出它一定會失敗，或有人選明顯比較好的替代隊）';

/** 持湖者言行一致（`goodVouchFollowUp`）。 */
const VOUCH_REJECT = '它持湖時的宣告要言行一致：這隊漏掉它宣告是好人的人、或放了它宣告是壞人的人，所以反對';
/** 第 5 次提議（尾家強制局）。 */
const FORCED_APPROVE = '這是尾家強制局，反對也改變不了，直接贊成';

/** 投票準則本來會贊成、被投票關卡換成反對：只說實際的反對，不說「所以贊成」（站長 2026-12-10：投的票和說的理由要一致）。 */
const GATE_BLOCKED_VOTE = '照它的投票準則本來會贊成，但這隊被邏輯檢查擋下（公開邏輯看得出它一定會失敗，或有人選明顯比較好的替代隊），所以反對';

/**
 * 決策路徑的原文（`ForwardAgent` 的 `chosen.description`）→ 白話。順序有意義：前面的先比。
 * 每一句都照那條規則本身的定義寫（見各規則檔的註解），不加規則沒用到的原因。
 */
const RULES: ReadonlyArray<[RegExp, string | RuleFn]> = [
  // ── 投票：硬規則與早期規則 ──
  [/^baseline R1-R2 force normal/, (_m, obs): string => ((obs.failCount ?? 0) >= 4 ? FORCED_APPROVE
    : '第 1、2 局資訊還少，沒有特別的理由就投正常票（在隊上贊成、不在隊上反對），不代表它對這隊的看法')],
  [/^leader approves its own team \(not on it\)/, '這是它自己派的隊（它外灑、沒派自己），隊長照樣贊成自己的隊'],
  [/^leader approves its own team/, '這是它自己當隊長派的隊，隊長一定贊成自己的隊（不會自派自黑）'],
  [/^approves its own earlier team of the round/, '這支隊跟它這一局自己派過的隊一模一樣，所以贊成'],
  [/^forced fifth proposal approve/, FORCED_APPROVE],
  [/^good players play success/, '好人只能出成功，沒有別的選擇'],
  [/^good Bayesian vote criteria \((\w+)(; blocked by a vote gate)?\)/, (m, obs, action, tuning): string => (m[2] ? GATE_BLOCKED_VOTE : m[1] === 'mpTail' ? MP_TAIL(obs) : m[1] === 'mpTailRed' ? MP_TAIL_RED(obs) : m[1] === 'mp' ? matchPointVoteTxt(obs, action.type === 'team_vote' && action.vote, offTeam(obs)) : ownRead(obs, m[1] === 'provRed' && mpVote(obs, tuning) ? PROV_RED_MP : BAYES_REASON[m[1]] ?? '照它對這隊乾不乾淨的判斷投票'))],
  [/^tail first vote \((\w+)(; blocked by a vote gate)?\)/, (m, obs): string => (m[2] ? GATE_BLOCKED_VOTE : m[1] === 'provFail' ? ownRead(obs, BAYES_REASON.provFail) : tailFirstTxt(m[1], obs))],
  [/^good key-round vote/, (_m, obs, _a, tuning): string => (mpVote(obs, tuning) ? matchPointVoteTxt(obs, false) : '紅方已經聽牌，這局一定要開藍；這隊有它懷疑的人，所以反對（在不在隊上都一樣）')],
  [/^good clean vote/, (_m, obs, _a, tuning): string => (mpVote(obs, tuning) ? matchPointVoteTxt(obs, false) : '第 3 局起，這隊有它懷疑的人，它不放心讓這隊出任務，所以反對')],
  [/^good tail vote \(outer white: wash the tail\)/, (_m, obs, _a, tuning): string => (mpVote(obs, tuning) ? matchPointVoteTxt(obs, true, true, true) : '它不在隊上；這隊夠乾淨，而且尾家看起來可疑（或這隊通過好人就拿下三局），所以外白贊成，不讓局面拖到尾家')],
  [/^good tail vote \(outer white blocked/, (): string => `它不在隊上，本來想外白${GATE_BLOCK}，所以反對`],
  [/^good tail vote/, '第 3 局起它不在隊上就照正常票反對（外黑）；外白只留給「洗掉可疑的尾家」或「這隊通過就三藍」的時候'],
  [/^loyal tail white/, '尾家強制局的隊長很可能是紅方，而這隊至少跟他能派的任何隊一樣乾淨，所以贊成這隊，不讓局面拖到尾家'],
  [/^(merlin|percival) tail white/, '尾家強制局的隊長很可能是紅方，而這隊至少跟他能派的隊一樣乾淨；只看公開紀錄的忠臣在這裡也會贊成，所以它贊成（不會因此暴露自己）'],
  [/^R1–R2: the team keeps every player of my own proposal/, '這隊包含它這一局自己派過的所有人（就是它想派的隊），所以贊成'],
  [/^R1–R2: I lead later this round/, '這一局後面還輪得到它當隊長；真人在這種位置有時會內黑、把這一局留給自己派，它這次也內黑'],
  [/^R1–R2: I do not lead again this round/, '這一局不會再輪到它當隊長；真人在這種位置有時會外白讓隊伍通過，它這次也外白贊成'],
  [/^R2: on the team, my reading puts a red on it/, '第 2 局它在隊上，但照它的判斷這隊有紅方，所以內黑'],
  [/^this team cannot fail/, '照它的判斷這隊一定不會失敗，反對只會浪費提議次數，所以贊成'],
  [/^double-blue R3: approve reused R2 team/, '前兩局都成功，這隊是原封不動的第 2 局隊伍，所以贊成'],
  [/^two-red R3 outer white/, '第 3 局紅方已經 2：0 領先，它照這種局面的規則外白贊成這隊'],
  [/^red match point: no later captain sends a cleaner team \(round 84, (on the team|outer white)\)/, (m): string => `紅方已經聽牌（再失敗一次就輸），後面的隊長一直到尾家強制局都派不出更乾淨的隊，這隊已經接近最乾淨，所以${m[1] === 'on the team' ? '在隊上也不內黑' : '外白'}贊成`],
  [/^red match point: I am not sure this team is clean/, '紅方已經聽牌，它在隊上但不確定這隊乾淨，所以內黑（梅林這時也會內黑，混在一起比較不會被認出）'],
  [/^a seat I suspect most is on this team/, '隊上有它最懷疑的人，它這次投反對表態：好人有時也像梅林那樣反對，刺客就不能只靠這種反對票認出梅林'],
  [/^lookahead91: approve EV/, '它往後推演一步：這隊通過之後的局面比被否決有利，所以贊成'],
  [/^lookahead91: reject EV/, '它往後推演一步：這隊被否決之後的局面比通過有利，所以反對'],
  [/^logic gate reject \(mustFail\)/, '照任務失敗的張數、它自己的視野和湖的結果，這隊不管紅方怎麼分布都有足夠的紅方讓任務失敗，所以反對'],
  [/^logic gate reject \(dominated\)/, '隊上有某人，卻沒帶上他湖過、宣告是好人的人，而且隊上另有人可能是紅方：換成被宣告好人的人一定不會更差，所以反對'],
  [/^logic gate reject/, '它自己在隊上，隊上又有它湖到、宣告是壞人的人，這局一張失敗就夠，所以反對'],
  [/^percival both thumbs reject/, '兩根拇指（梅林和莫甘娜）都在隊上就一定有紅方，這局一張失敗就夠，所以反對'],
  [/^blue vouch follow-up reject/, VOUCH_REJECT],
  [/^red vouch follow-up reject/, '它持湖時的宣告要言行一致（裝得像好人持湖者）：這隊漏掉它宣告是好人的人、或放了它宣告是壞人的人，所以反對'],
  // ── 投票：梅林 ──
  [/^merlin on the team: the public view holds it clean enough/, '梅林在隊上；只看公開紀錄這隊夠乾淨，它看到的紅方也不會讓任務當場輸掉，所以照公開的角度贊成'],
  [/^merlin on the team: his own view/, '它在隊上；只看公開紀錄的忠臣會想內黑，但梅林自己看得出這隊沒有足以讓任務失敗的紅方，所以贊成'],
  [/^merlin: every later leader is a red he sees/, '紅方已經兩勝，後面的隊長一路到尾家梅林都看得到是紅方，等下去一定輸；這隊沒有它看得到的紅方，所以贊成，任務比隱藏重要'],
  [/^merlin: outer white on a team he holds clean/, '梅林知道這隊乾淨，而且只看公開紀錄的忠臣也可能外白這隊，所以外白贊成（不會因此暴露自己）'],
  [/^merlin normal vote \(as a loyal; gated team blocked\)/, (_m, obs): string => (obs.questResults.filter((r) => r === 'fail').length < 2 && !(obs.proposedTeam ?? []).includes(obs.myPlayerId)
    && (obs.proposedTeam ?? []).some((id) => obs.knownEvils.includes(id))
    ? '梅林照「只看公開紀錄的忠臣會怎麼投」來投；但它不在隊上，不替有它看得到的紅方的隊開外白，所以照正常票反對（外黑）'
    : '梅林照「只看公開紀錄的忠臣會怎麼投」來投；但這隊有它看到的紅方、通過可能直接輸，所以不跟著贊成')],
  [/^merlin normal vote/, '梅林照「只看公開紀錄的忠臣會怎麼投」來投，避免投票暴露自己看得到紅方'],
  [/^merlin vote cover/, '梅林偶爾贊成一支公開看起來乾淨的隊（即使它知道隊上有紅方），裝得像忠臣；這時一張失敗還不會讓好人輸'],
  [/^merlin: this vote is not pivotal/, '這一票改變不了結果，梅林就照正常票投，不多給刺客線索'],
  [/^merlin second-order/, '刺客會把原本那一票讀成「像梅林」，所以它改投另一邊，不暴露自己'],
  // ── 投票：紅方 ──
  // 紅方在車上內黑 = 放棄一次出失敗（docs/ai/basic_logic_inventory.md L7）。
  [/^baseline morgana on-team approve/, '莫甘娜自己在隊上就一律贊成：在車上還內黑，等於放棄一次出失敗'],
  [/^baseline percival on-team approve/, '派西維爾在隊上一律贊成（舊版規則）'],
  [/^red match point: my white may decide/, '紅方已經拿兩局，隊上它認得的紅方自己就能讓任務失敗，而它這一票可能決定這隊過不過，所以贊成'],
  [/^red match point: on the team with enough known reds/, '紅方已經拿兩局，它在隊上，它認得的紅方自己就能讓任務失敗：這隊通過紅方就贏，所以贊成'],
  [/^red match point: every known red fails/, '紅方已經拿兩局，隊上它認得的紅方夠讓任務失敗：這局失敗紅方就贏，所以每個紅方都出失敗'],
  [/^red human vote \(strong-red rate: (approve|reject)\)/, '這一票改變不了結果，它照強者紅方在這種局面常見的投法來投'],
  [/^red: I lead later this round/, '這一局後面還輪得到它當隊長；真人紅方在這種位置有時會內黑、留給自己派，它這次也內黑'],
  [/^oberon: no outer white at blue match point/, '好人已經拿兩局，奧伯倫不開外白（除非它自己判斷隊上紅方夠多）'],
  [/^oberon bitten/, '這隊是把它從失敗任務的隊伍裡拿掉後組成的（被「鐵咬」），它不用贊成來承認，所以反對'],
  [/^red lake holder: own declared-red seat on the team/, '它持湖時宣告是壞人的人在隊上，為了言行一致，反對'],
  [/^mordred on the team without a teammate/, '莫德雷德在隊上，自己就能出失敗，所以贊成'],
  [/^red R5 off the team/, '第 5 局它不在隊上、也沒有看得到的隊友在隊上，但照它的判斷隊上很可能有紅方（例如它看不到的奧伯倫），所以贊成'],
  [/^red match point off the team: its own view reads (enough|too few)/, (m): string => `紅方已經拿兩局，它不在隊上、看得到的隊友不夠讓任務失敗；照它的判斷，隊上的紅方${m[1] === 'enough' ? '夠多，所以贊成' : '不夠，所以反對'}`],
  [/^red match point: outer white for the teammate team/, '紅方已經拿兩局，隊上有它的隊友，它外白幫這隊通過'],
  [/^red key team at red match point: outer white/, '紅方已經拿兩局，隊上有它的隊友，它外白幫這隊通過'],
  [/^red normal vote \(crowd white/, '這隊就算它反對也會通過，所以它跟著大家贊成，不讓自己的票顯得突兀'],
  [/^red normal vote \(critical team: camp interest\)/, (_m, _o, a): string => `這隊的成敗直接關係到紅方輸贏，它照紅方的利益投：${a.type === 'team_vote' && a.vote ? '隊上有它的隊友、紅方已兩勝，所以贊成' : '隊上沒有它的隊友、好人已兩勝，所以反對'}`],
  [/^red normal vote \(clean-team outer white\)/, '隊上沒有它看得到的紅方；它這次外白，看起來像相信這隊的好人（不是每次都這樣投）'],
  [/^red normal vote \(as a loyal\)/, '它不在隊上，就照「如果自己是忠臣、只看公開紀錄會怎麼投」來投，讓自己的票看起來跟好人一樣'],
  [/^red R1–R2 on the team: the public loyal view reads a red/, '第 1、2 局它在隊上，只看公開紀錄的忠臣會覺得這隊有紅方，它就照那樣內黑，裝成好人'],
  [/^red clean approve/, '隊上沒有它和它的隊友；它這次贊成，看起來像相信這隊的好人（不是每次都這樣投）'],
  [/^red division vote/, '它是紅方裡最被好人信任的幾位之一，不替隊友的隊投票，保持乾淨的形象，所以反對'],
  [/^red votes as a loyal would/, '照忠臣在這種局面常見的投法來投，維持好人的人設'],
  [/^red: this vote moves the public belief/, '原本那一票會讓大家更懷疑它是紅方，所以改投另一邊'],
  [/^no outer white: I lead later this round/, '這一局後面還輪得到它當隊長，不開外白'],
  [/^\w+ within the loyal set/, '真正的忠臣很少這樣投，它改投另一邊，讓自己的票落在忠臣常見的範圍裡'],
  [/^top-20% human vote/, '照強者真人在這種局面的投票習慣來投'],
  [/^avoid the bottom-20% pattern/, '避開真人裡表現最差的那種投法'],
  [/^human red vote/, '照真人紅方在這種局面常見的投法來投'],
  [/^human (\w+) vote/, (m): string => `照真人${ROLE_ZH[m[1]] ?? m[1]}在這種局面常見的投法來投`],
  // ── 任務牌 ──
  [/^red fails on a two-fail mission at red match point/, '紅方已經拿兩局，這局要兩張失敗；就算看得到的紅方不夠，它還是出失敗'],
  [/^lone red hides to ride the R1 team/, '隊上它認得的紅方只有它自己；它出成功藏身分，之後比較容易被帶進「第 1 局的隊加一人」的組合'],
  [/^recognised reds all hide/, '隊上有兩位以上互相認得的紅方；真人紅方在這種局面有時會全部出成功藏身分，這次大家都藏'],
  [/^red hides on a two-fail mission/, '這局要兩張失敗，隊上它認得的紅方只有它自己，一張失敗也沒用，所以出成功藏身分'],
  [/^oberon fails on R1/, '奧伯倫在第 1 局的任務一律出失敗'],
  [/^red R2 card after an R1 success at the real-game rate/, (_m, _o, a): string => `第 1 局成功後的第 2 局，隊上它認得的紅方只有它自己；真實牌局裡這個位置有人出失敗、有人藏，這次它${cardWord(a)}`],
  [/^red R1–R2 card at the strong human rate/, (_m, obs, a): string => `第 1、2 局，隊上它認得的紅方只有它自己；強者真人${ROLE_ZH[obs.myRole as string] ?? ''}在這個位置有時出失敗、有時藏，這次它${cardWord(a)}`],
  [/^red hide early/, '第 1、2 局，隊上它認得的紅方只有它自己；它這次出成功藏身分（不是每次都藏）'],
  [/^mordred hides on R1/, '第 1 局，隊上它認得的紅方只有它自己；莫德雷德出成功藏身分（梅林看不到他，之後比較容易被帶進隊伍）'],
  [/^lone red hides on R1/, '第 1 局，隊上它認得的紅方只有它自己；它出成功藏身分'],
  [/^assassin hides again on a re-proposed team/, '它上次在這支隊藏身分出了成功，同一支隊被重派，它繼續藏'],
  [/^recognised reds on the team agree by seat order/, (_m, _o, a): string => `隊上互相認得的紅方比需要的失敗張數多，照座位順序由前面的人出失敗（這次它${cardWord(a)}）`],
  [/^two recognised reds on a one-fail mission/, (_m, _o, a): string => `隊上有兩位互相認得的紅方，這局一張失敗就夠，照約定只由一位出（這次它${cardWord(a)}）`],
  [/^red rank order/, (_m, _o, a): string => `紅方位階法：隊上認得的紅方分配誰出失敗——第 1～3 局刺客先出、莫甘娜其次、莫德雷德藏；第 4 局要兩張時一起出；第 5 局都出（這次它${cardWord(a)}）`],
  [/^human quest-card rule/, '照真人的出牌習慣：第 1 局，隊上它認得的紅方只有它自己時，莫甘娜出失敗'],
  [/^oberon: a sure recognised red on the mission fails it/, '奧伯倫確定隊上有互相認得的紅方會出失敗，所以自己出成功藏起來'],
  [/^red: hide on this mission/, '紅方還沒聽牌，隊上它認得的紅方只有它自己；它這次出成功藏身分（不是每次都藏）'],
  [/^red: a fail here leaves me publicly red/, '這局出失敗，公開紀錄就會把它認成紅方，所以出成功藏身分'],
  [/^top-20% human card/, (_m, _o, a): string => `照強者真人在這種局面的出牌習慣（這次${cardWord(a)}）`],
  [/^avoid the bottom-20% card pattern/, '避開真人裡表現最差的那種出牌'],
  [/^human red card/, (_m, _o, a): string => `照真人紅方在這種局面常見的出牌（這次${cardWord(a)}）`],
  // ── 派隊 ──
  [/^red loyal lead \(doomed R1–R2 proposal\)/, '第 1、2 局這個提議注定會被否決，它就派一支只看公開紀錄的忠臣會派的隊，不把隊友疊在一起露餡'],
  [/^red lead off/, '強者紅方隊長有時會外灑；它這次派一支忠臣會派、但不含自己的隊'],
  [/^baseline fallback/, '推演引擎這次沒給出答案，改用基本策略'],
];

/** 派隊時、評分之後的調整步驟（`reasoningTrace.summary` 裡「→」後面的標籤）→ 白話。 */
type StepFn = (m: RegExpMatchArray, obs?: PlayerObservation) => string;

/** 紅藍紅（wiki-207 一、派票【經驗】）：第 2 局的隊不整隊照派；有座位資訊時說換掉誰。 */
function rbrStepTxt(m: RegExpMatchArray, obs?: PlayerObservation): string {
  const out = (m[1] ?? '').split(',').filter((id) => id.length > 0);
  const who = obs && out.length > 0 ? `，換掉 ${plainSeats(obs, out)}` : '';
  return `不整隊照派第 2 局的隊${who}：那隊如果全好，第 3 局照派就會開藍；走到紅藍紅，那隊幾乎一定藏著紅方（〈聽牌與決勝局〉）`;
}

/** 第 1、2 局回應上家（`respondLead`，RespondLead.ts）換隊的原因；和下面的步驟一樣動詞開頭。 */
const RESPOND_TXT: Readonly<Record<string, string>> = {
  regions: '把其他座位切成差不多大的區間，後面的人比較好回應',
  copy: '避開這一局提過、還沒成功的隊，也不只是把隊長換成自己',
  oppose: '不帶上家（他看起來像紅方），他的人自己站得住才留',
  extend: '留上家的人，再帶一個新的人（他看起來是好人）',
  respect: '把上家的人留一個、不全留（還看不出他是誰）',
  span: '不從上家跳過的同一個區間拿兩個人（還看不出他是誰）',
  reversed: '留上家一個人，不整組反對（沒有理由認定他是紅方）',
  unnamed: '留一個前面有人派過的人，不全拿沒人提過的人湊（前面的隊長不是每個都像紅方）',
  carried: '換掉這一局已經被三個隊長帶過、不帶他也一樣說得通的人',
  core: '留著自己出過、成功的那一隊，只換加進來的人',
  support: '加人時先加支持過成功的隊的人',
  clean: '改派一樣回應得了上家、但是比較乾淨的隊',
  stance: '先對下一家和下一局的尾家表態（再沒過就是強制局）',
};

/** 每一句都接在「最後」「再」後面（`plainScored`），所以動詞開頭。 */
const TEAM_STEPS: ReadonlyArray<[RegExp, string | StepFn]> = [
  [/^R4 match point: at most one uncertain/, '挑最不會讓兩個紅方同車的隊：紅方已經兩勝、第 4 局要兩張失敗，可以容許一個不確定的人（〈聽牌與決勝局〉）'],
  [/^one of the reasonable teams of my own view/, '從它覺得接近最乾淨的幾支隊伍裡挑一支（越可能真的出任務，挑得越嚴）'],
  [/^a team without me/, '改派一支不含自己的隊（外灑），真人偶爾也會這樣'],
  [/^red-blue-red: not the R2 team whole(?: \(wiki gap 2; out ([^)]*)\))?/, rbrStepTxt],
  [/^with a teammate: not next round's tail leader/, '換掉下一局的尾家（隊上有隊友時不帶他）'],
  [/^blue clean-lead team/, '換成照它的讀法最乾淨的隊'],
  [/^red clean-look team/, '換成好人眼中看起來最乾淨的隊，比較不會被懷疑'],
  [/^own view: first proposal of the game/, '照它自己的開局偏好挑（全場第一次派隊，還沒有紀錄可讀）'],
  [/^percival: no thumb he cannot tell apart/, '拿掉分不出是梅林還是莫甘娜的拇指'],
  [/^percival: only the thumb he reads as Merlin/, '調整成只放它讀得出是梅林的那根拇指'],
  [/^own vote would reject it: cleanest team/, '改派它眼中最乾淨的隊（原本那隊連它自己投票時都會反對）'],
  // `loyalR1Spread` 1、2 是不疊人，3、4 是挑被投票之後最能讀出新東西的隊（可能還是帶前面派過的人）：只說共同的部分（#544）。
  [/^R1: do not stack on the players already proposed/, '照這一局前面的提議調整人選'],
  [/^answer the earlier proposals/, '回應前面的提議：前一位隊長看起來像紅方就修正他的隊，像好人就尊重他的隊（解讀前人派票）'],
  [/^R2 after an R1 fail/, '照自己的看法回應前一個提議，不重派差不多的隊（第 1 局失敗之後）'],
  [/^R2: cleanest team without the whole R1 team/, '改派最乾淨的隊，但不整隊照派第 1 局成功的隊'],
  [/^merlin R2: as the public loyal/, '改派只看公開紀錄的忠臣會派的隊（不整隊照派第 1 局的隊）'],
  [/^re-propose the successful team/, '重派上一個成功的任務隊（或加上自己）'],
  [/^red re-proposes the successful team/, '跟好人一樣重派上一個成功的任務隊'],
  [/^merlin: loyal-view foundation/, '從坐在這個位置、只看公開紀錄的忠臣說得通的隊裡挑'],
  // 用能力避開的那一手（`MERLIN_LV_ABILITY_TRACE`）不是「忠臣也派得出來的隊」，要排在下面那條前面（#613）。
  [/^merlin: his own sight keeps/, '換人：只看公開紀錄的忠臣說得通的隊這次都不照派（原因不在公開紀錄裡），改派的人選照公開紀錄挑'],
  [/^merlin: a team the loyal of his seat could justify/, '改派坐在這個位置、只看公開紀錄的忠臣也派得出來的隊裡，公開紀錄最乾淨的那一支'],
  [/^merlin loyal-style team/, '改派只看公開紀錄的忠臣也會派的隊，不讓刺客從派隊認出梅林'],
  [/^merlin/, '照只看公開紀錄的忠臣的樣子調整人選，不讓刺客從派隊認出梅林'],
  [/^percival loyal-style team/, '照只看公開紀錄的忠臣的樣子派隊，藏住派西維爾'],
  [/^percival thumb plan/, '照它的拇指計畫決定放哪根拇指'],
  [/^a team chosen for what its result will tell/, '挑一支任務結果最能說明問題的隊（出完任務最能看出誰是紅方）'],
  [/^a team that shows the table where I think the good players are/, '挑一支能讓大家看出它認為誰是好人的隊'],
  [/^a red leader spreads from the round's earlier teams/, '從這一局前面的隊伍裡換人，不跟著疊同樣的人'],
  [/^a 1-2 choice drawn at the human rate/, '照真人在這個位置的習慣，留下前一隊的人或整隊換掉'],
  [/^a red breaks away from the clean core with a partner/, '帶著一位夥伴離開大家公認的乾淨核心'],
  [/^consensus layer: equally safe, none/, '換成一樣穩、而且沒有帶「派隊和票像多知道了什麼、還沒驗證的人」的隊'],
  [/^consensus layer: equally safe/, '換成一樣穩、少帶「派隊和票像多知道了什麼、還沒驗證的人」的隊（隊上還有這種人）'],
  [/^consensus layer/, '照全桌公開紀錄的共識修正人選'],
  [/^information core/, '在風險、能得到的資訊量和訊號清楚度之間取捨'],
  [/^own-view risk-averse pick/, '照自己的看法挑風險最低的隊'],
  [/^tests part of the team that just failed/, '只帶上一局失敗的隊其中一部分的人，拆開來看紅方在哪一邊'],
  [/^a nearly-as-clean team that tests the other side/, '改試這一局前面的提議沒有試過的那一邊（跟原本那隊差不多乾淨）'],
  [/^not a repeat of an earlier team this round/, '避開這一局已經提議過的隊'],
  [/^not the whole R1 team every time/, '拆開第 1 局的隊（不每次都整隊照派）'],
  [/^not the R1 team \+ 1 again after it failed/, '改掉「第 1 局的隊加一人」（第 1 局的隊已經失敗）'],
  [/^not biting just one of the team that failed/, '從失敗的隊伍裡換掉不只一個人'],
  [/^not a pure copy of the last team/, '調整成不完全照抄上一支隊（先尊重再調整）'],
  [/^the successful team that failed whole is not re-proposed whole/, '拆開整隊出過失敗任務的隊'],
  [/^a player no earlier proposal held/, '放一位前面的提議都沒選過的人'],
  [/^consistent with an in-team reject/, '換成跟它之前在隊上投反對（內黑）的立場一致的隊'],
  [/^depth-limited lookahead team/, '往後推演幾步，挑最有利的隊'],
  [/^double-blue R3 reuse R2 team/, '重派第 2 局的隊（前兩局都成功）'],
  [/^multi-seat split to clarify intent/, '把人分開派，讓意圖更清楚'],
  [/^split crowded\/failed R1 3\+1 anchor/, '拆開第 1 局擁擠或失敗的固定班底'],
  [/^missions read together/, '把幾局任務的結果放在一起讀，調整人選'],
  [/^picked as if it goes/, '當作這隊真的會出任務來挑'],
  [/^re-read on the real proposal/, '照實際的提議重新讀一次，調整人選'],
  [/^a team that cannot fail/, '挑一支一定不會失敗的隊（省提議次數）'],
  [/^answers the leaders before him: (\w+) \(respondLead\)/, (m) => RESPOND_TXT[m[1]] ?? RESPOND_TXT.respect],
  // `ForwardAgent.decide` 最後幾道關卡換掉動作時記在摘要裡的字樣。
  [/^R1 first proposal: not a banned seat combo/, '換掉一個隊員（隊長留在隊上）：第 1 局第 1 次派隊不能派站長明文禁止的固定座位組合'],
  [/^表壞認定規則/, '過「表壞認定」這一關：換掉任何人看了都會把它當成紅方的派法'],
  [/^鐵邏輯/, '過「鐵邏輯」這一關：換掉別人從它的視角讀得出破綻的派法'],
];

/** 一條決策路徑的白話；認不得的回傳 null。 */
export function plainRuleText(desc: string, obs: PlayerObservation, action: AgentAction, tuning: Readonly<AgentTuning>): string | null {
  for (const [re, fn] of RULES) {
    const m = desc.match(re);
    if (m) return typeof fn === 'string' ? fn : fn(m, obs, action, tuning);
  }
  return null;
}

/** 純邏輯的派隊步驟（白話不講評分與權重）。 */
const LOGIC_STEPS = /^(R4 match point: at most one uncertain|red-blue-red: not the R2 team whole)/;

/** 派隊評分之後的調整步驟標籤（原文）。 */
export function teamStepLabels(summary: string): string[] {
  return summary.split('→').slice(1).map((s) => s.trim()).filter((l) => l.length > 0 && !/^team \[/.test(l));
}

/** 白話翻不出來的調整步驟（原文，給「細節」用）。 */
export function unknownTeamSteps(summary: string): string[] {
  return teamStepLabels(summary).filter((l) => !TEAM_STEPS.some(([re]) => re.test(l)));
}

/**
 * 派隊評分之後的調整步驟（白話；認不得的步驟數另外回報）。`obs` 給的時候，要說座位的步驟（紅藍紅換掉誰）會寫出座位。
 * `logic`：有一步是純邏輯的派法（紅方兩勝的第 4 局、紅藍紅），白話就不講這一局的目標。
 * `main`：理由要說的——最後決定人選的那一步；有純邏輯的派法時從那一步說到最後。
 */
export function plainTeamSteps(summary: string, obs?: PlayerObservation): { steps: string[]; main: string[]; unknown: number; logic: boolean } {
  // `team_select → team [P1,P2,P3] (score=…) → 調整步驟…`：前兩段是決策類型和評分最高的隊，後面才是調整步驟。
  const labels = teamStepLabels(summary);
  const steps: string[] = [];
  let unknown = 0;
  let logic: string | null = null;
  for (const l of labels) {
    const hit = TEAM_STEPS.find(([re]) => re.test(l));
    if (hit) {
      const m = l.match(hit[0]) as RegExpMatchArray;
      const txt = typeof hit[1] === 'string' ? hit[1] : hit[1](m, obs);
      // 同一句出現兩次時留後面那一次。
      if (steps.includes(txt)) steps.splice(steps.indexOf(txt), 1);
      steps.push(txt);
      if (logic === null && LOGIC_STEPS.test(l)) logic = txt;
    } else unknown += 1;
  }
  return { steps, main: steps.slice(logic === null ? -1 : steps.indexOf(logic)), unknown, logic: logic !== null };
}

/**
 * 第 1 局第 2 次提議照真人比例抽派法時（`r12Mix94`，預設只有紅方）的理由：照實際派的那一隊說這次是哪一種（`firstTeam` = 第 1 次提議的隊）。
 */
export function plainSecondProposal(obs: PlayerObservation, firstTeam: readonly string[], team: readonly string[]): string {
  const others = team.filter((id) => id !== obs.myPlayerId);
  const kept = others.filter((id) => firstTeam.includes(id));
  const clean = obs.myTeam === 'evil' || obs.myRole === 'merlin' ? '公開紀錄看起來最乾淨的人' : '它眼中最乾淨的人';
  const both = firstTeam.includes(obs.myPlayerId) && team.includes(obs.myPlayerId);
  return `第 1 局第 2 次提議，真人有時留前一隊的人、有時整隊換掉；它這次${kept.length === 0 ? `${both ? '只留自己、其他人都換掉' : '整隊換掉'}，挑${clean}` : `留下 ${plainSeats(obs, kept)}${kept.length < others.length ? `，其餘挑${clean}` : ''}`}`;
}

/** 評分之後第一步就整隊換掉的（評分挑的那一隊不算數了）：白話直接說這是什麼隊，不再說「逐一比過」。 */
const WHOLE_SWAPS: ReadonlyArray<[RegExp, string]> = [
  [/^own view: first proposal of the game/, '照它自己的開局偏好挑的隊（全場第一次派隊，還沒有紀錄可讀）'],
  [/^blue clean-lead team/, '照它的讀法最乾淨的隊'],
  [/^red clean-look team/, '好人眼中看起來最乾淨的隊，比較不會被懷疑'],
];

/**
 * 前向推理一般路徑（沒有特定規則、照評分取最高）的白話：派隊是「把可能的隊逐一比過」，投票／任務牌是「比較兩個選項」，
 * 加上這一局的目標（只講先後）。之後的調整步驟只說最後那一步（`plainTeamSteps` 的 `main`）：前面的步驟換過的人選常常又被後面的換掉，
 * 照著全部唸會跟實際派的隊對不上（全部的步驟依序收在細節）。不講分數、幾成（#596）：誰可疑、為什麼，在「它怎麼看」和後面的比較裡。
 */
export function plainScored(
  obs: PlayerObservation,
  action: AgentAction,
  trace: { candidatesEvaluated: number; purposes?: Readonly<Record<string, number>>; summary?: string },
): string {
  const purposes = plainPurposes(trace.purposes, obs.myTeam === 'evil');
  const aim = purposes ? `（最看重${purposes}）` : '';
  if (action.type === 'team_select') {
    const { steps, main, unknown, logic } = plainTeamSteps(trace.summary ?? '', obs);
    const swap = WHOLE_SWAPS.find(([re]) => re.test(teamStepLabels(trace.summary ?? '')[0] ?? ''));
    // 紅方兩勝的第 4 局、紅藍紅：隊伍照局面的邏輯定，不講目標（站長 2026-12-10：純邏輯）。
    const pick = swap ? swap[1] : `最符合這一局目標的一隊${logic ? '' : aim}`;
    const parts = [steps.length > (swap ? 1 : 0)
      ? `它先${swap ? '' : '把可能的隊伍逐一比過，'}挑${pick}，${main.length > 1 ? `接著${main.slice(0, -1).join('；再')}，` : ''}最後${main[main.length - 1]}`
      : swap ? `這是${pick}` : `它把可能的隊伍逐一比過，這是${pick}`];
    if (unknown > 0) parts.push(`另外還有 ${unknown} 條調整規則改過人選（規則原文在細節裡）`);
    return parts.join('。');
  }
  if (action.type === 'team_vote') {
    return `它比較贊成和反對，照這一局的目標${aim}，${voteWord(action)}比較有利`;
  }
  if (action.type === 'quest_vote') {
    return `它比較出成功和出失敗，照這一局的目標${aim}，${action.vote === 'fail' ? '出失敗' : '出成功'}比較有利`;
  }
  return `它挑最符合這一局目標的選項${aim}`;
}

// ── 選擇 ─────────────────────────────────────────────────────────

/** 正常票／異常票的名字。 */
export function voteKindTxt(onTeam: boolean, approve: boolean): string {
  if (onTeam) return approve ? '內白，正常票' : '內黑，異常票';
  return approve ? '外白，異常票' : '外黑，正常票';
}

/** 沒選的人比隊上的更不可疑，差到這麼多（0..1）才說。 */
const CLEANER_GAP = 0.1;

/**
 * 好人派隊時跟沒選的人比（`ranked` 是這一手派隊讀的紅方嫌疑排名）。只陳述比較的結果，不另外編原因；
 * 有 `why` 時附上推動那個判斷的那件事（見 `plainReadRed`）；「它怎麼看」已經說過的（最懷疑的那幾家，同一份排名）不再說一次。
 * 沒有東西可說（還沒有紀錄、每個人都一樣、隊上最可疑的那位也說不出是哪一件事）= ''，不硬湊一句。
 */
export function plainTeamCompare(obs: PlayerObservation, team: readonly string[], ranked0: readonly PlainRanked[], why?: SeatWhy): string {
  // 派西的兩根拇指不算「最沒把握／最懷疑」（帶了拇指另外說；#596）。
  const thumbs = percivalThumbs(obs, ranked0);
  const ranked = thumbs.length > 0 ? ranked0.filter((r) => !thumbs.includes(r.id)) : ranked0;
  if (ranked.length === 0 || allTied(ranked) || noRecordYet(obs)) return '';
  // 梅林親眼看到的紅方不算「最沒把握」：帶了幾位另外說（explain.ts 的「注意：隊上有它親眼看到的紅方」）。
  const seen = obs.myRole === 'merlin' ? obs.knownEvils : [];
  const on = ranked.filter((r) => team.includes(r.id) && !seen.includes(r.id));
  const off = ranked.filter((r) => !team.includes(r.id));
  const { topIds, vague } = readSides(obs, ranked, why ?? factWhy(obs));
  const told = new Set(topIds);
  const doubt = vague ? '稍微懷疑' : '最懷疑'; // 跟「它怎麼看」同一個說法
  const parts: string[] = [];
  const maxOn = on.length > 0 ? on[0].score : -1;
  const topOn = topGroup(on, 2).map((r) => r.id);
  const hot = topOn.filter((id) => told.has(id));
  if (hot.length > 0) parts.push(`隊上有它${doubt}的 ${plainSeats(obs, hot)}`);
  else if (topOn.length > 0 && why) {
    const tail = whyTail(obs, topOn, true, why);
    if (tail.startsWith('：')) parts.push(`隊上它最沒把握的是 ${plainSeats(obs, topOn)}${tail}`);
  }
  if (off.length > 0 && !team.some((id) => seen.includes(id))) {
    const topOff = topGroup(off, 3);
    if (topOff[0].score > maxOn && !same(topOff[0].score, maxOn)) {
      parts.push(`它${doubt}的 ${plainSeats(obs, topOff.map((r) => r.id))} ${topOff.length > 1 ? '都' : ''}沒有派`);
    } else {
      const cleaner = off.filter((r) => r.score < maxOn - CLEANER_GAP).sort((a, b) => a.score - b.score).slice(0, 2);
      if (cleaner.length > 0) parts.push(`單獨看，沒選的 ${plainSeats(obs, cleaner.map((r) => r.id))} 比隊上的 ${plainSeats(obs, topOn)} 更不可疑；這隊是照上面說的整隊一起挑，不是一個一個挑`);
    }
  }
  return parts.join('。');
}

/** 整隊從頭推到尾的理由（區間、兩個世界）不比每一家：隊上有「它怎麼看」說最懷疑的人時照實說一句，不然前後對不起來；沒有 = ''。 */
export function plainDoubtOn(obs: PlayerObservation, team: readonly string[], ranked0: readonly PlainRanked[], why: SeatWhy): string {
  const thumbs = percivalThumbs(obs, ranked0);
  const ranked = ranked0.filter((r) => !thumbs.includes(r.id));
  if (ranked.length === 0 || allTied(ranked) || noRecordYet(obs)) return '';
  const { topIds, vague } = readSides(obs, ranked, why);
  const on = topIds.filter((id) => team.includes(id));
  return on.length > 0 ? `隊上有它${vague ? '稍微懷疑' : '最懷疑'}的 ${plainSeats(obs, on)}：這隊是照上面說的整隊一起挑，不是一個一個挑` : '';
}

/** 一隊對照前面每一局的任務：失敗的隊帶了誰（一個都沒帶）、成功的隊是不是整隊都在；沒有可說的回空字串。 */
export function plainMissionsOn(obs: PlayerObservation, team: readonly string[]): string {
  const rows: string[] = [];
  for (const q of obs.questHistory) {
    const on = q.team.filter((id) => team.includes(id));
    const head = `第 ${q.round} 局${missionFailed(q) ? '失敗' : '成功'}的 ${plainSeats(obs, q.team)}`;
    if (!missionFailed(q)) { if (on.length === q.team.length) rows.push(`${head} 都在`); continue; }
    rows.push(on.length === 0 ? `${head} 一個都沒帶` : `${head} ${on.length === 1 ? '只帶' : '帶了'} ${plainSeats(obs, on)}`);
  }
  return rows.join('，');
}

/** 派西本來會派的是拇指自己的名單，先拿掉才換成 `now`（`percivalStance` 的不照抄）；後面又被別的一步換掉時，接在那一步的理由前面。 */
export function plainCopyBan(obs: PlayerObservation, copied: { team: readonly string[]; thumb: string }, now: readonly string[]): string {
  const { team, thumb } = copied;
  const exact = (obs.voteHistory ?? []).some((v) => v.leader === thumb && v.team.length === team.length && team.every((id) => v.team.includes(id)));
  return `照兩個世界挑，本來會派 ${plainSeats(obs, team)}，那是拇指 ${plainSeat(obs, thumb)}${exact ? '自己派過、還沒成功的隊' : '派過、還沒成功的隊，只是把他換成自己'}，照抄等於替他背書，所以先換成 ${plainSeats(obs, now)}`;
}

/** 最後一步把隊換成比較穩的那一隊（`teamFloor`，TeamFloor.ts）：這一局怕什麼 → 為什麼不派原本那一隊。 */
export function plainTeamFloor(obs: PlayerObservation, s: TeamFloorSwap): string {
  const to = plainSeats(obs, s.to);
  const from = plainSeats(obs, s.from);
  const fear = {
    oneRed: '紅方已經兩勝，這一局隊上有一個壞人就輸，只求整隊最穩',
    twoReds: '紅方已經兩勝，這一局兩個壞人同隊就輸，只求不讓兩個壞人同隊',
    forced: '強制局派了就出任務，只求這一局過',
    blueAhead: '好人已經兩勝，這一局過了就進刺殺',
    ordinary: '每一次派隊都要是真的可以出任務的隊',
  }[s.stake.fear];
  if (s.why === 'proven') return `照它自己確定的事（任務結果、湖、自己的角色看到的），${to} 全是好人，所以派這一隊，不派原本想的 ${from}`;
  if (s.why === 'passes') return `${fear}。照它自己確定的事（任務結果、湖、自己的角色看到的），${to} 最多只有一個壞人，一定會過，所以不派原本想的 ${from}`;
  if (s.why === 'follow') return `${fear}：${to} 和最穩的隊差不多穩，又是 ${plainSeat(obs, s.leader!)}帶著它派過、隊上的人後來也沒有推翻的隊，就照這一隊派`;
  const thumb = (obs.knownWizards ?? []).filter((id) => s.to.includes(id) && !s.from.includes(id));
  const missions = plainMissionsOn(obs, s.to);
  // 照派成功的隊、自己不在上面，兩隊差不多穩：不能說它明顯危險。
  if (s.selfIn) return `${fear}。原本想照派成功過的 ${from}，可是它自己不在上面；把任務結果、派隊、投票一起看，把自己放進去的 ${to} 差不多穩，也不會比較危險，所以改派 ${to}${missions ? `：${missions}` : ''}`;
  // 只看會不會過，兩隊沒有差到下限：換隊是因為原本那隊帶了還分不清的拇指，不能說它明顯危險。
  if (s.thumbCost) {
    const off = (obs.knownWizards ?? []).filter((id) => s.from.includes(id) && !s.to.includes(id));
    // 兩隊帶同一根拇指：差在新的那一隊整隊留著他上過、沒有失敗牌的任務隊，帶他有公開理由（PercivalFlowLead `cleanRunWith`）。
    const both = (obs.knownWizards ?? []).filter((id) => s.from.includes(id) && s.to.includes(id));
    const run = off.length > 0 ? undefined : (obs.questHistory ?? []).find((q) => !missionFailed(q) && !((q.failCount ?? 0) > 0)
      && q.team.some((id) => both.includes(id)) && q.team.every((id) => s.to.includes(id)) && !q.team.every((id) => s.from.includes(id)));
    if (run) return `把任務結果、派隊、投票一起看，${to} 和原本想的 ${from} 差不多穩。兩隊都帶拇指 ${plainSeats(obs, both.filter((id) => run.team.includes(id)))}，但 ${to} 整隊留著第 ${run.round} 局成功的 ${plainSeats(obs, run.team)}，看起來只是照派成功的隊，梅林比較藏得住，所以改派 ${to}${missions ? `：${missions}` : ''}`;
    return `把任務結果、派隊、投票一起看，${to} 和原本想的 ${from} 差不多穩，${off.length > 0 ? `不用帶${s.thumbCost === 'unsure' ? '還分不清的' : ''}拇指 ${plainSeats(obs, off)}` : '拇指的風險比較小'}，梅林比較藏得住，所以改派 ${to}${missions ? `：${missions}` : ''}`;
  }
  return `${fear}。把任務結果、派隊、投票一起看，原本想的 ${from} 比 ${to} 明顯危險，所以改派 ${to}${missions ? `：${missions}` : ''}${thumb.length > 0 ? `；拇指 ${plainSeats(obs, thumb)} ${s.stake.fear === 'oneRed' ? '也帶上，這一局先求過任務，再想怎麼藏梅林' : '已經確定是好人，可以帶'}` : ''}`;
}

/** 一個人為什麼可以在隊上：公開紀錄說得出來的那件事。 */
function plainSeatReason(obs: PlayerObservation, id: string, r: SeatReason): string {
  const who = plainSeat(obs, id);
  switch (r.kind) {
    case 'mission': return `${who} 上過第 ${r.round} 局全藍的任務`;
    case 'lake': return `${who} 被${r.by === obs.myPlayerId ? '它自己' : ` ${plainSeat(obs, r.by)}`}湖過說是好人`;
    case 'carried': return `${who} 被比較像好人的 ${plainSeat(obs, r.by)} 派過`;
    case 'agreed': return `${who} 被 ${plainSeats(obs, r.by)} 各自派過`;
    case 'supports': return `${who} 自己派過或在隊外贊成過 ${plainSeats(obs, r.with)}`;
  }
}

/** 送出前坐到外面再看一次，在差不多穩的隊裡換了一隊（`selfCheck`，SelfCheck.ts）：說分出先後的那一件事。 */
export function plainSelfCheck(obs: PlayerObservation, s: SelfCheckSwap): string {
  const [from, to] = [plainSeats(obs, s.from), plainSeats(obs, s.to)];
  const near = s.near ? `${to} 和原本想的 ${from} 差不多穩` : `${to} 比原本想的 ${from} 穩`;
  const who = plainSeats(obs, s.who);
  switch (s.key) {
    case 'ownNo': return `${from} 它自己在這一局坐在上面還投過反對，中間沒有新的任務或湖，再派一次說不通，所以改派 ${to}`;
    case 'ownList': return `${near}；派 ${from} 的話，加上它派過或在隊外贊成過、現在也不覺得偏壞的 ${who}，就放不下四個壞人，所以改派 ${to}`;
    case 'publicBlue': return `好人已經兩勝，派的隊要大家照公開紀錄也推得出來。${near}，只看公開紀錄更說得通，所以改派 ${to}`;
    case 'reason': return `${near}；旁邊的人看 ${from}，說不出為什麼有 ${who}。${s.reasons.length > 0 ? `換成${s.reasons.map(({ id, reason }) => plainSeatReason(obs, id, reason)).join('、')}，` : ''}所以改派 ${to}`;
    case 'relation': return `${near}；上一隊是 ${plainSeats(obs, s.prev)}，${{ extend: `${to} 是照著它往下派`, correct: `${to} 只換掉一部分、新放一個人`, oppose: `上一位隊長明顯偏壞，${to} 一個都不留` }[s.relation!]}，大家看得出它怎麼回應`;
    case 'outside': return `${near}；坐在下一位隊長的位置只看公開紀錄，${who ? `${who} 比較像壞人` : `${from} 比較像有壞人`}，所以改派 ${to}`;
    case 'reds': return `${near}；把隊上每個人分開看，${to} 可疑的人比較少。派過壞人的隊長，刺客不會當成梅林，所以好人派得乾淨也是在幫梅林擋`;
    case 'apart': return `${near}；現在最說得通的兩種看法，派 ${to} 萬一失敗，就知道是哪一種錯了`;
  }
}

/** 紅方派隊／投票：隊上有沒有它認得的隊友；規則那一句（`said`）已經說了有沒有的，只補是誰、不再說一次（'' = 不用補）。 */
export function plainAlliesOn(obs: PlayerObservation, team: readonly string[], said = ''): string {
  const allies = team.filter((id) => id !== obs.myPlayerId && obs.knownEvils.includes(id));
  if (allies.length === 0 && /隊上沒有它(?:的隊友|和它的隊友|看得到的紅方)/.test(said)) return '';
  if (allies.length > 0 && /隊上有它的隊友/.test(said)) return `隊友是 ${plainSeats(obs, allies)}`;
  return allies.length > 0 ? `隊上有它認得的紅方隊友 ${plainSeats(obs, allies)}` : '隊上沒有它認得的紅方隊友';
}

/** 一個動作的白話（「投贊成」「派 1、2、5家」「出失敗」「刺 4家」）。 */
export function plainActionTxt(obs: PlayerObservation, action: AgentAction): string {
  switch (action.type) {
    case 'team_vote': return `投${action.vote ? '贊成' : '反對'}`;
    case 'team_select': return `派 ${plainSeats(obs, action.teamIds)}`;
    case 'quest_vote': return action.vote === 'fail' ? '出失敗' : '出成功';
    case 'assassinate': return `刺 ${plainSeat(obs, action.targetId)}`;
    default: return '做別的決定';
  }
}

/**
 * 引擎的決定和實際的動作不同時，「所以」這一段的開頭。只說實際做了什麼、引擎本來會怎麼做；引擎的理由不拿來解釋實際的動作
 * （站長 2026-12-10：玩家看到「它投反對…所以它贊成」）。`why`：
 * - `imitated` = 殘差層（AI騎士 模仿那位真人的習慣）換掉的：「這手是模仿那位真人玩家的習慣【經驗】：它投反對（內黑，異常票）；引擎本來會投贊成。」
 * - `drawn` = 沒有留下當時的決定、重算又抽到別的（照紀錄補算時才有）：「這步有抽籤的成分：它投反對…」；
 * - `replaced` = 推理完之後被另一條規則換掉。
 * `engine` = 引擎本來的動作（不確定時 null，只說換過）。
 */
export function plainMismatch(why: 'imitated' | 'drawn' | 'replaced', actual: string, engine: string | null): string {
  switch (why) {
    case 'imitated': return `這手是模仿那位真人玩家的習慣【經驗】：${actual}${engine ? `；引擎本來會${engine}` : '；引擎本來的決定不一樣'}。引擎的理由不適用於這一手，所以不列（規則原文在細節裡）`;
    case 'drawn': return `這步有抽籤的成分：${actual}。重算不一定抽到同一手，那一次的理由不適用，所以不列（規則原文在細節裡）`;
    case 'replaced': return `${actual}：它推理完之後，這一手被另一條規則換掉${engine ? `（原本要${engine}）` : ''}。原本的理由不適用於這一手，所以不列（規則原文在細節裡）`;
  }
}

export function plainFallback(): string {
  return '這步不是 AI 自己的判斷：它沒有給出可用的決定，系統改用備援規則代打。';
}
