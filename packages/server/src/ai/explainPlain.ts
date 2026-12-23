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
 */
import type { AgentAction, PlayerObservation } from './types';
import type { AgentTuning } from './AgentTuning';
import { isForcedVoteRecord } from './belief/BeliefOptions';
import { failCards, missionFailed } from './missionFacts';
import { r4MatchPointCell, r4MatchPointNow } from './R4MatchPoint';
import { leaderAhead, tailLeaderOf } from './GoodVoteAlt';
import { failsNeeded, leadsLaterThisRound } from './BlueRound38';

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

const CN_DIGIT = ['零', '一', '兩', '三', '四', '五', '六', '七', '八', '九', '十'];

/** 0..1 → 「三成」「不到一成」「九成以上」。 */
export function chengTxt(p: number): string {
  if (!Number.isFinite(p)) return '不明';
  if (p < 0.05) return '不到一成';
  if (p > 0.95) return '九成以上';
  return `${CN_DIGIT[Math.min(10, Math.max(1, Math.round(p * 10)))]}成`;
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

/** 公開紀錄：比分、任務結果、湖的宣告。 */
function boardTxt(obs: PlayerObservation): string[] {
  const out: string[] = [];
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

/** 公開紀錄裡跟「這一家可不可疑」有關的事（好人的讀法；只用這個座位看得到的）。 */
export function plainSeatFacts(obs: PlayerObservation, id: string): string[] {
  const out: string[] = [];
  if (obs.myRole === 'merlin' && obs.knownEvils.includes(id)) out.push('是它親眼看到的紅方');
  if (seesAllies(obs) && obs.knownEvils.includes(id)) out.push('是它的紅方隊友');
  if ((obs.knownWizards ?? []).includes(id)) out.push('是它看到的拇指之一');
  for (const l of obs.myLakeResults ?? []) {
    if (l.targetId === id) out.push(`它自己湖過，看到是${l.result === 'evil' ? '壞人' : '好人'}`);
  }
  const failedOn = obs.questHistory.filter((q) => missionFailed(q) && q.team.includes(id)).map((q) => q.round);
  if (failedOn.length > 0) out.push(`出過第 ${failedOn.join('、')} 局失敗的任務`);
  for (const q of obs.questHistory) {
    if (!missionFailed(q)) continue;
    const sent = [...obs.voteHistory].reverse().find((v) => v.round === q.round && v.approved);
    if (!sent || isForcedVoteRecord(sent)) continue;
    if (sent.leader === id) out.push(`第 ${q.round} 局派出了後來失敗的隊`);
    else if (!q.team.includes(id) && sent.votes[id] === true) out.push(`第 ${q.round} 局不在隊上卻贊成（外白）了後來失敗的隊`);
  }
  const onPassed = obs.questHistory.filter((q) => !missionFailed(q) && q.team.includes(id));
  const cleanOn = onPassed.filter((q) => failCards(q) === 0).map((q) => q.round);
  const dirtyOn = onPassed.filter((q) => failCards(q) > 0).map((q) => q.round);
  if (dirtyOn.length > 0) out.push(`出過第 ${dirtyOn.join('、')} 局成功、但有失敗牌的任務`);
  if (cleanOn.length > 0) out.push(`出過第 ${cleanOn.join('、')} 局成功的任務`);
  for (const l of obs.lakeHistory ?? []) {
    if (l.targetId === id && l.declaredClaim !== 'none' && l.holderId !== obs.myPlayerId) {
      out.push(`第 ${l.round} 局被 ${plainSeat(obs, l.holderId)} 湖、宣告是${l.declaredClaim === 'evil' ? '壞人' : '好人'}`);
    }
  }
  return out;
}

function factsTxt(obs: PlayerObservation, ids: readonly string[], fallback: string): string {
  const rows = ids.map((id) => {
    const f = plainSeatFacts(obs, id);
    return f.length > 0 ? `${plainSeat(obs, id)} ${f.join('、')}` : null;
  }).filter((x): x is string => x !== null);
  return rows.length > 0 ? `相關紀錄：${rows.join('；')}` : fallback;
}

/**
 * 一家的理由：推動這個判斷的那件事（白話，主詞是那一家），`up` = true 找讓它更可疑的事、false 找讓它放心的事；
 * 找不到（沒有哪一件事推得動）回 null。由 explain.ts 用 `explainEvidence` 的「拿掉一件事重算」算出來。
 */
export type SeatWhy = (id: string, up: boolean) => string | null;

/** 「4家 他出過…；7家 先保留（沒有哪一件紀錄特別指向他）」。照座位順序（0家最後），跟前面 `plainSeats` 列的順序一樣。 */
function whyTxt(obs: PlayerObservation, ids: readonly string[], up: boolean, why: SeatWhy): string {
  const ordered = [...ids].sort((a, b) => seatNo(obs, a) - seatNo(obs, b));
  return ordered.map((id) => {
    const w = why(id, up);
    if (!w) return `${plainSeat(obs, id)} 先保留（沒有哪一件紀錄特別指向他）`;
    return `${plainSeat(obs, id)}${w.startsWith('的') ? '' : ' '}${w}`;
  }).join('；');
}

/**
 * 好人（含奧伯倫看公開紀錄）的讀法：`ranked` 是紅方嫌疑的排名（高的在前，不含自己），只拿來決定先講誰。
 * 有 `why`（這一手的決定讀的那個後驗）時，每一家講推動那個判斷的那件事；沒有時只列公開紀錄。
 * 不貼「偏壞／偏好」之類的標籤：標籤只是分數的換句話說，不是理由（站長 2026-12-10）。
 */
export function plainReadRed(obs: PlayerObservation, ranked0: readonly PlainRanked[], scope = '', why?: SeatWhy): string {
  // 派西的兩根拇指不放進排名，另外照兩個世界說（#596）。
  const thumbs = percivalThumbs(obs, ranked0);
  const ranked = thumbs.length > 0 ? ranked0.filter((r) => !thumbs.includes(r.id)) : ranked0;
  const lead = `${isOberon(obs) ? '它不知道誰是隊友，只能跟好人一樣看公開紀錄。' : ''}${thumbs.length > 0 ? `${plainThumbWorlds(obs, thumbs)}。` : ''}${scope}`;
  if (ranked.length === 0) return `${lead}沒有可以比較的人。`;
  if (allTied(ranked)) return `${lead}照${readBasis(obs)}還分不出誰比較可疑，先保留。`;
  const top = topGroup(ranked);
  const low = topGroup([...ranked].reverse(), 2);
  const topIds = top.map((r) => r.id);
  const lowIds = low.map((r) => r.id).filter((id) => !topIds.includes(id));
  if (why) {
    const parts = [`它最懷疑 ${plainSeats(obs, topIds)}：${whyTxt(obs, topIds, true, why)}`];
    if (lowIds.length > 0) parts.push(`相對最放心 ${plainSeats(obs, lowIds)}：${whyTxt(obs, lowIds, false, why)}`);
    return `${lead}${parts.join('。')}。`;
  }
  const parts = [`它最懷疑 ${plainSeats(obs, topIds)}`];
  if (lowIds.length > 0) parts.push(`相對最放心 ${plainSeats(obs, lowIds)}`);
  const facts = factsTxt(obs, topIds, '這幾家沒有任務或湖的紀錄，先保留');
  return `${lead}${parts.join('，')}。${facts}。`;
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
  return `${plainSeats(obs, t)} 是它看到的兩根拇指（一位梅林、一位莫甘娜）：它分成兩個世界來讀（${plainSeat(obs, t[0])}是梅林，或${plainSeat(obs, t[1])}是梅林），不放進最懷疑、最放心的排名`;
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
  if (failed > 0) out.push(`出過 ${failed} 次失敗的任務（比較不像梅林）`);
  return out;
}

/**
 * 紅方（奧伯倫以外）的讀法：它在找梅林。`ranked` 是像梅林的排名（高的在前，不含隊友與自己）。
 * 像梅林的依據就是公式裡的三件事：反對有紅方隊友的隊（加分）、贊成那種隊（減分）、出過失敗的任務（減分）。
 */
export function plainReadMerlin(obs: PlayerObservation, ranked: readonly PlainRanked[], scope = ''): string {
  const head = `紅方要在最後刺中梅林，所以它一直在看誰像梅林：反對有紅方隊友的隊越多次越像，贊成那種隊或出過失敗的任務就比較不像。${scope}`;
  if (ranked.length === 0) return `${head}`;
  if (allTied(ranked)) return `${head}目前還看不出誰像梅林（沒有人表現出這些特徵）。`;
  const top = topGroup(ranked);
  const rest = ranked.filter((r) => !top.some((t) => t.id === r.id));
  const second = rest.length > 0 && !allTied(rest) ? topGroup(rest, 2) : [];
  const rows = top.map((r) => {
    const f = plainMerlinFacts(obs, r.id);
    return f.length > 0 ? `${plainSeat(obs, r.id)}（${f.join('、')}）` : plainSeat(obs, r.id);
  });
  return `${head}目前最像梅林的是 ${rows.join('、')}${second.length > 0 ? `，其次 ${plainSeats(obs, second.map((r) => r.id))}` : ''}。`;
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

/** 「讓好人拿下任務（五成）、藏住梅林（五成）」；沒有權重時空字串。 */
export function plainPurposes(purposes: Readonly<Record<string, number>> | undefined): string {
  if (!purposes) return '';
  return Object.entries(purposes)
    .filter(([, w]) => w > 0.001)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([k, w]) => `${PURPOSE_PLAIN[k] ?? k}（${chengTxt(w)}）`)
    .join('、');
}

type RuleFn = (m: RegExpMatchArray, obs: PlayerObservation, action: AgentAction, tuning?: Readonly<AgentTuning>) => string;

/** 這一票是不是照紅方兩勝的第 4 局讀（`r4MatchPoint` 位元 2；沒給設定時只看局面）。 */
const mpVote = (obs: PlayerObservation, tuning?: Readonly<AgentTuning>): boolean => (tuning ? r4MatchPointNow(tuning, obs, 2) : r4MatchPointCell(obs));
const offTeam = (obs: PlayerObservation): boolean => !(obs.proposedTeam ?? []).includes(obs.myPlayerId);

/**
 * 它實際讀的東西（#600 第 9 點）：忠臣只有公開紀錄；派西的讀法（後驗與確定性層）還用到它看到的拇指（兩根裡一位梅林、一位莫甘娜），
 * 所以覆盤不能寫「照公開紀錄」——寫「公開紀錄和它看到的拇指」。「只看公開紀錄的忠臣」那種說法講的是別人的視角，不經過這裡。
 */
export function readBasis(obs: PlayerObservation): string {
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
  onDefault: '它在隊上；公開紀錄看不出這隊有足夠的紅方讓任務失敗，照正常票贊成（內白）',
  onState: '它在隊上；這隊有點可疑，但照目前的局面（比分、之後自己還會不會派隊、有沒有被宣告是壞人的人），它還是贊成',
  bad: '它在隊上，但公開紀錄指向這隊有足夠的紅方讓任務失敗，所以投反對（內黑）',
  provFail: '照公開紀錄可以推出這隊一定有足夠的紅方讓任務失敗，所以反對',
  provRed: '照公開紀錄可以推出這隊一定有紅方，它又不在隊上，所以反對',
  lakeRed: '隊上有被湖宣告是壞人的人（宣告的人它覺得可信），所以反對',
  good: '它不在隊上，但照公開紀錄這隊看起來全是好人，所以外白贊成',
  alt: '它不在隊上；後面的隊長一直到尾家強制局都派不出更乾淨的隊，所以外白贊成這隊',
  reuse: '隊長原封不動派了最近一次成功任務的隊，它外白贊成',
  fourth: '第 3 局第 4 次提議、比分 1：1，尾家強制局的隊長不在這隊、又出過失敗的任務，所以它外白贊成這隊',
  merlinLead: '它讀得出是梅林的那根拇指當隊長、另一根拇指不在隊上，所以外白贊成',
  r4: '第 4 局要兩張失敗才會失敗，一個紅方讓不了任務失敗；這隊看不出有兩個紅方同車，所以外白贊成',
  offDefault: '它不在隊上，這隊沒有乾淨到值得外白，所以照正常票反對（外黑）',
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
  ? `${MATCH_POINT_HEAD}；尾家強制局的隊長就是它自己，它派得出比這隊更不可能有兩個紅方同車的隊：否決只是多一次提議，所以在隊上內黑防守`
  : `${MATCH_POINT_HEAD}；尾家強制局的隊長照${readBasis(obs)}是可以信任的好人，他派的隊比這隊更不可能有兩個紅方同車：否決只是多一次提議，所以在隊上內黑防守`);
/** `mpTailRed`：只說檢查過的——尾家前面會輪到自己時，自己也派不出明顯更乾淨的隊（中間的別人不比）。 */
const MP_TAIL_RED = (obs: PlayerObservation): string => {
  const fc = obs.failCount ?? 0;
  const selfAhead = Array.from({ length: Math.max(0, 3 - fc) }, (_, i) => leaderAhead(obs, i + 1)).includes(obs.myPlayerId);
  return `${MATCH_POINT_HEAD}；這隊有嫌疑，但尾家強制局的隊長可疑，他派的隊不會比這隊更不可能有兩個紅方同車${selfAhead ? '，它自己在尾家之前當隊長也派不出明顯更乾淨的隊' : ''}：否決只會把局面推給尾家，所以贊成`;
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
    case 'keepOwn': return `${on}；這一局後面會輪到它自己當隊長，它派得出比這隊更可靠的隊：否決只是多一次提議，所以內黑，留給自己派`;
    case 'keepTail': return `${on}；${tail}可以信任，他派的隊會比這隊可靠：否決只是多一次提議，所以內黑，把任務留給尾家（保尾）`;
    case 'trustTail': return `${on}；紅方已經兩勝，這隊輸了就結束，而它自己叫得出來的隊比這隊可靠很多；${tail}可以信任，否決之後他看得到這些黑球、還能換人，所以內黑，把任務留給尾家（保尾）`;
    case 'suspect': return `這隊${two ? '可能有兩個紅方同車' : '有它懷疑的人'}，讓後面的隊長重派會比較可靠，所以內黑`;
    case 'clear': return `${two ? '第 4 局要兩張失敗，一個紅方讓不了任務失敗；這隊看不出有兩個紅方同車' : '這隊看不出有紅方'}，後面的隊長也派不出明顯更可靠的隊，所以外白贊成`;
    case 'wash': return `${tail}可疑，而這隊夠好：讓它現在就出任務，不把這一局留給尾家，所以外白贊成（洗尾）`;
    case 'washBest': return `${tail}可疑，否決就輪到他強制局；這隊雖然不敢說全好，但已經接近它在場外叫得出來最乾淨的隊，比${tail}會派的隊可靠很多，所以外白贊成（洗尾）`;
    case 'better': return leadsLaterThisRound(obs)
      ? '這隊夠好；後面雖然還會輪到它自己，但要先等前面的隊長，自己派的也不一定過得了，等下去不會比較可靠，所以外白贊成'
      : `這隊夠好，後面的隊長一路到${tail}都派不出這麼可靠的隊，所以外白贊成`;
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

/** 投票準則本來會贊成、被投票關卡換成反對：只說實際的反對，不說「所以贊成」（站長 2026-12-10：投的票和說的理由要一致）。 */
const GATE_BLOCKED_VOTE = '照它的投票準則本來會贊成，但這隊被邏輯檢查擋下（公開邏輯看得出它一定會失敗，或有人選明顯比較好的替代隊），所以反對';

/**
 * 決策路徑的原文（`ForwardAgent` 的 `chosen.description`）→ 白話。順序有意義：前面的先比。
 * 每一句都照那條規則本身的定義寫（見各規則檔的註解），不加規則沒用到的原因。
 */
const RULES: ReadonlyArray<[RegExp, string | RuleFn]> = [
  // ── 投票：硬規則與早期規則 ──
  [/^baseline R1-R2 force normal/, '第 1、2 局資訊還太少，AI 一律投正常票：在隊上就贊成、不在隊上就反對。所以這一票只反映它在不在隊上，不代表它對這隊的看法'],
  [/^leader approves its own team \(not on it\)/, '這是它自己派的隊（它外灑、沒派自己），隊長照樣贊成自己的隊'],
  [/^leader approves its own team/, '這是它自己當隊長派的隊，隊長一定贊成自己的隊（不會自派自黑）'],
  [/^approves its own earlier team of the round/, '這支隊跟它這一局自己派過的隊一模一樣，所以贊成'],
  [/^forced fifth proposal approve/, '這是尾家強制局，反對也改變不了，直接贊成'],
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
  [/^R1–R2: I lead later this round/, '這一局後面還輪得到它當隊長，照真人常見的比例內黑，把機會留給自己派'],
  [/^R1–R2: I do not lead again this round/, '這一局不會再輪到它當隊長，照真人常見的比例外白贊成'],
  [/^R2: on the team, my reading puts a red on it/, '第 2 局它在隊上，但照它的判斷這隊有紅方，所以內黑'],
  [/^this team cannot fail/, '照它的判斷這隊一定不會失敗，反對只會浪費提議次數，所以贊成'],
  [/^double-blue R3: approve reused R2 team/, '前兩局都成功，這隊是原封不動的第 2 局隊伍，所以贊成'],
  [/^two-red R3 outer white/, '第 3 局紅方已經 2：0 領先，它照這種局面的規則外白贊成這隊'],
  [/^red match point: no later captain sends a cleaner team \(round 84, (on the team|outer white)\)/, (m): string => `紅方已經聽牌（再失敗一次就輸），後面的隊長一直到尾家強制局都派不出更乾淨的隊，這隊已經接近最乾淨，所以${m[1] === 'on the team' ? '在隊上也不內黑' : '外白'}贊成`],
  [/^red match point: I am not sure this team is clean/, '紅方已經聽牌，它在隊上但不確定這隊乾淨，所以內黑（梅林這時也會內黑，混在一起比較不會被認出）'],
  [/^a seat I suspect most is on this team/, '隊上有它最懷疑的人，它照一定比例投反對（像梅林那樣表態）'],
  [/^lookahead91: approve EV/, '它往後推演一步：贊成之後的預期結果比反對好，所以贊成'],
  [/^lookahead91: reject EV/, '它往後推演一步：反對之後的預期結果比贊成好，所以反對'],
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
  [/^baseline morgana on-team approve/, '莫甘娜在隊上一律贊成'],
  [/^baseline percival on-team approve/, '派西維爾在隊上一律贊成（舊版規則）'],
  [/^red match point: my white may decide/, '紅方已經拿兩局，隊上它認得的紅方自己就能讓任務失敗，而它這一票可能決定這隊過不過，所以贊成'],
  [/^red match point: on the team with enough known reds/, '紅方已經拿兩局，它在隊上，它認得的紅方自己就能讓任務失敗：這隊通過紅方就贏，所以贊成'],
  [/^red match point: every known red fails/, '紅方已經拿兩局，隊上它認得的紅方夠讓任務失敗：這局失敗紅方就贏，所以每個紅方都出失敗'],
  [/^red human vote \(strong-red rate: (approve|reject)\)/, '照強者紅方在這種局面的投票比例來投（這一票改變不了結果）'],
  [/^red: I lead later this round/, '這一局後面還輪得到它當隊長，照真人的比例內黑'],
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
  [/^red normal vote \(clean-team outer white\)/, '隊上沒有它看得到的紅方，它還是照一定比例外白，看起來比較像相信這隊的好人'],
  [/^red normal vote \(as a loyal\)/, '它不在隊上，就照「如果自己是忠臣、只看公開紀錄會怎麼投」來投，讓自己的票看起來跟好人一樣'],
  [/^red R1–R2 on the team: the public loyal view reads a red/, '第 1、2 局它在隊上，只看公開紀錄的忠臣會覺得這隊有紅方，它就照那樣內黑，裝成好人'],
  [/^red clean approve/, '隊上沒有它和它的隊友，它照一定比例贊成，看起來像相信這隊的好人'],
  [/^red division vote/, '它是紅方裡最被好人信任的幾位之一，不替隊友的隊投票，保持乾淨的形象，所以反對'],
  [/^red votes as a loyal would/, '照忠臣在這種局面常見的投法來投，維持好人的人設'],
  [/^red: this vote moves the public belief/, '原本那一票會讓大家更懷疑它是紅方，所以改投另一邊'],
  [/^no outer white: I lead later this round/, '這一局後面還輪得到它當隊長，不開外白'],
  [/^\w+ within the loyal set/, '真正的忠臣很少這樣投，它改投另一邊，讓自己的票落在忠臣常見的範圍裡'],
  [/^top-20% human vote/, '照強者真人在這種局面的投票習慣來投'],
  [/^avoid the bottom-20% pattern/, '避開真人裡表現最差的那種投法'],
  [/^human red vote/, '照真人紅方在這種局面的投票比例來投'],
  [/^human (\w+) vote/, (m): string => `照真人${ROLE_ZH[m[1]] ?? m[1]}在這種局面的投票比例來投`],
  // ── 任務牌 ──
  [/^red fails on a two-fail mission at red match point/, '紅方已經拿兩局，這局要兩張失敗；就算看得到的紅方不夠，它還是出失敗'],
  [/^lone red hides to ride the R1 team/, '它是隊上唯一的紅方，出成功藏身分，之後比較容易被帶進「第 1 局的隊加一人」的組合'],
  [/^recognised reds all hide/, '隊上有兩位以上互相認得的紅方，照真人常見的比例大家都出成功藏身分'],
  [/^red hides on a two-fail mission/, '這局要兩張失敗，它是隊上唯一看得到的紅方，一張失敗也沒用，所以出成功藏身分'],
  [/^oberon fails on R1/, '奧伯倫在第 1 局的任務一律出失敗'],
  [/^red R2 card after an R1 success at the real-game rate/, (_m, _o, a): string => `第 1 局成功後的第 2 局，它是隊上唯一的紅方，照真實牌局的比例決定出什麼（這次${cardWord(a)}）`],
  [/^red R1–R2 card at the strong human rate/, (_m, obs, a): string => `第 1、2 局它是隊上唯一的紅方，照強者真人${ROLE_ZH[obs.myRole as string] ?? ''}的出牌比例決定（這次${cardWord(a)}）`],
  [/^red hide early/, '第 1、2 局隊上沒有其他認得的紅方，它照一定比例出成功藏身分'],
  [/^mordred hides on R1/, '莫德雷德第 1 局是隊上唯一看得到的紅方，出成功藏身分（梅林看不到他，之後比較容易被帶進隊伍）'],
  [/^lone red hides on R1/, '第 1 局它是隊上唯一看得到的紅方，出成功藏身分'],
  [/^assassin hides again on a re-proposed team/, '它上次在這支隊藏身分出了成功，同一支隊被重派，它繼續藏'],
  [/^recognised reds on the team agree by seat order/, (_m, _o, a): string => `隊上互相認得的紅方比需要的失敗張數多，照座位順序由前面的人出失敗（這次它${cardWord(a)}）`],
  [/^two recognised reds on a one-fail mission/, (_m, _o, a): string => `隊上有兩位互相認得的紅方，這局一張失敗就夠，照約定只由一位出（這次它${cardWord(a)}）`],
  [/^red rank order/, (_m, _o, a): string => `紅方位階法：隊上認得的紅方分配誰出失敗——第 1～3 局刺客先出、莫甘娜其次、莫德雷德藏；第 4 局要兩張時一起出；第 5 局都出（這次它${cardWord(a)}）`],
  [/^human quest-card rule/, '照真人的出牌習慣：第 1 局莫甘娜是隊上唯一的紅方時出失敗'],
  [/^oberon: a sure recognised red on the mission fails it/, '奧伯倫確定隊上有互相認得的紅方會出失敗，所以自己出成功藏起來'],
  [/^red: hide on this mission/, '紅方還沒聽牌，它是這局隊上唯一的紅方，照一定比例出成功藏身分'],
  [/^red: a fail here leaves me publicly red/, '這局出失敗，公開紀錄就會把它認成紅方，所以出成功藏身分'],
  [/^top-20% human card/, (_m, _o, a): string => `照強者真人在這種局面的出牌習慣（這次${cardWord(a)}）`],
  [/^avoid the bottom-20% card pattern/, '避開真人裡表現最差的那種出牌'],
  [/^human red card/, (_m, _o, a): string => `照真人紅方在這種局面的出牌比例（這次${cardWord(a)}）`],
  // ── 派隊 ──
  [/^red loyal lead \(doomed R1–R2 proposal\)/, '第 1、2 局這個提議注定會被否決，它就派一支只看公開紀錄的忠臣會派的隊，不把隊友疊在一起露餡'],
  [/^red lead off/, '照強者紅方隊長的比例，派一支忠臣會派、但不含自己的隊（外灑）'],
  [/^baseline fallback/, '推演引擎這次沒給出答案，改用基本策略'],
];

/** 派隊時、評分之後的調整步驟（`reasoningTrace.summary` 裡「→」後面的標籤）→ 白話。 */
type StepFn = (m: RegExpMatchArray, obs?: PlayerObservation) => string;

/** 紅藍紅（wiki-207 一、派票【經驗】）：第 2 局的隊不整隊照派；有座位資訊時說換掉誰。 */
function rbrStepTxt(m: RegExpMatchArray, obs?: PlayerObservation): string {
  const out = (m[1] ?? '').split(',').filter((id) => id.length > 0);
  const who = obs && out.length > 0 ? `，換掉 ${plainSeats(obs, out)}` : '';
  return `紅藍紅：第 2 局的隊如果全好，第 3 局照派就會開藍；走到紅藍紅，第 2 局的隊幾乎一定藏著紅方，所以不整隊照派${who}（〈聽牌與決勝局〉）`;
}

const TEAM_STEPS: ReadonlyArray<[RegExp, string | StepFn]> = [
  [/^R4 match point: at most one uncertain/, '紅方已經兩勝、第 4 局要兩張失敗：挑最不會讓兩個紅方同車的隊，可以容許一個不確定的人（〈聽牌與決勝局〉）'],
  [/^one of the reasonable teams of my own view/, '從它覺得接近最乾淨的幾支隊伍裡挑一支（越可能真的出任務，挑得越嚴）'],
  [/^a team without me/, '改派一支不含自己的隊（外灑），真人偶爾也會這樣'],
  [/^red-blue-red: not the R2 team whole(?: \(wiki gap 2; out ([^)]*)\))?/, rbrStepTxt],
  [/^with a teammate: not next round's tail leader/, '帶隊友時，不帶下一局的尾家'],
  [/^blue clean-lead team/, '換成照它的估計最乾淨的隊'],
  [/^red clean-look team/, '換成好人眼中看起來最乾淨的隊，比較不會被懷疑'],
  [/^own view: first proposal of the game/, '全場第一次派隊還沒有紀錄可讀，照它自己的開局偏好挑'],
  [/^percival: no thumb he cannot tell apart/, '分不出是梅林還是莫甘娜的拇指不放進隊'],
  [/^percival: only the thumb he reads as Merlin/, '只放它讀得出是梅林的那根拇指'],
  [/^own vote would reject it: cleanest team/, '原本那隊連它自己投票時都會反對，改派它眼中最乾淨的隊'],
  // `loyalR1Spread` 1、2 是不疊人，3、4 是挑被投票之後最能讀出新東西的隊（可能還是帶前面派過的人）：只說共同的部分（#544）。
  [/^R1: do not stack on the players already proposed/, '第 1 局照這一局前面的提議調整人選'],
  [/^answer the earlier proposals/, '回應前面的提議：前一位隊長看起來像紅方就修正他的隊，像好人就尊重他的隊（解讀前人派票）'],
  [/^R2 after an R1 fail/, '第 1 局失敗後的第 2 局，照自己的看法回應前一個提議，不重派差不多的隊'],
  [/^R2: cleanest team without the whole R1 team/, '第 2 局不整隊照派第 1 局成功的隊，改派不含整隊的最乾淨隊伍'],
  [/^merlin R2: as the public loyal/, '第 2 局照只看公開紀錄的忠臣會派的隊（不整隊照派第 1 局的隊）'],
  [/^re-propose the successful team/, '原封不動重派上一個成功的任務隊（或加上自己）'],
  [/^red re-proposes the successful team/, '紅方隊長也重派上一個成功的任務隊，看起來像好人'],
  [/^merlin: loyal-view foundation/, '先列出坐在這個位置、只看公開紀錄的忠臣說得通的隊，再從裡面挑'],
  [/^merlin: a team the loyal of his seat could justify/, '派一支坐在這個位置、只看公開紀錄的忠臣也派得出來的隊，挑公開紀錄最乾淨的那一支'],
  [/^merlin loyal-style team/, '派一支只看公開紀錄的忠臣也會派的隊，不讓刺客從派隊認出梅林'],
  [/^merlin/, '照只看公開紀錄的忠臣的樣子調整人選，不讓刺客從派隊認出梅林'],
  [/^percival loyal-style team/, '照只看公開紀錄的忠臣的樣子派隊，藏住派西維爾'],
  [/^percival thumb plan/, '照它的拇指計畫決定放哪根拇指'],
  [/^a team chosen for what its result will tell/, '挑一支任務結果最能說明問題的隊（出完任務最能看出誰是紅方）'],
  [/^a team that completes the table's search/, '挑一支能補上這一局還沒試過的組合的隊'],
  [/^a team that shows the table where I think the good players are/, '挑一支能讓大家看出它認為誰是好人的隊'],
  [/^a red leader spreads from the round's earlier teams/, '紅方隊長從這一局前面的隊伍裡換人，不跟著疊同樣的人'],
  [/^a 1-2 choice drawn at the human rate/, '照真人在這個位置的習慣比例，抽籤決定換一兩個人'],
  [/^keeps one of the earlier R1 teams/, '保留第 1 局前面某個提議的隊（尊重前人）'],
  [/^a red breaks away from the clean core with a partner/, '紅方帶著一位夥伴離開大家公認的乾淨核心'],
  [/^consensus layer/, '照全桌公開紀錄的共識再修正人選'],
  [/^information core/, '在風險、能得到的資訊量和訊號清楚度之間取捨'],
  [/^own-view risk-averse pick/, '照自己的看法挑風險最低的隊'],
  [/^not a repeat of an earlier team this round/, '不重派這一局已經提議過的隊'],
  [/^not the whole R1 team every time/, '不每次都整隊照派第 1 局的隊'],
  [/^not the R1 team \+ 1 again after it failed/, '第 1 局的隊失敗後，不再派「第 1 局的隊加一人」'],
  [/^not biting just one of the team that failed/, '不只換掉失敗隊伍裡的其中一人'],
  [/^not a pure copy of the last team/, '不完全照抄上一支隊，先尊重再調整'],
  [/^the successful team that failed whole is not re-proposed whole/, '整隊出過失敗任務的隊不再整隊重派'],
  [/^a player no earlier proposal held/, '放一位前面的提議都沒選過的人'],
  [/^consistent with an in-team reject/, '跟它之前在隊上投反對（內黑）的立場一致'],
  [/^depth-limited lookahead team/, '往後推演幾步，挑最有利的隊'],
  [/^double-blue R3 reuse R2 team/, '前兩局都成功，第 3 局重派第 2 局的隊'],
  [/^multi-seat split to clarify intent/, '把人分開派，讓意圖更清楚'],
  [/^split crowded\/failed R1 3\+1 anchor/, '拆開第 1 局擁擠或失敗的固定班底'],
  [/^missions read together/, '把幾局任務的結果放在一起讀'],
  [/^picked as if it goes/, '當作這隊真的會出任務來挑'],
  [/^re-read on the real proposal/, '照實際的提議重新讀一次'],
  [/^a team that cannot fail/, '挑一支一定不會失敗的隊（省提議次數）'],
  // `ForwardAgent.decide` 最後幾道關卡換掉動作時記在摘要裡的字樣。
  [/^R1 first proposal: not a banned seat combo/, '第 1 局第 1 次派隊不能派站長明文禁止的固定座位組合，所以隊長留在隊上、換掉一個隊員'],
  [/^表壞認定規則/, '最後過「表壞認定」這一關：任何人看了都會把它當成紅方的派法不做'],
  [/^鐵邏輯/, '最後過「鐵邏輯」這一關：別人從它的視角讀得出破綻的派法要換掉'],
];

/** 一條決策路徑的白話；認不得的回傳 null。 */
export function plainRuleText(desc: string, obs: PlayerObservation, action: AgentAction, tuning?: Readonly<AgentTuning>): string | null {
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
 * 派隊評分之後的調整步驟（白話；認不得的步驟數另外回報）。\`obs\` 給的時候，要說座位的步驟（紅藍紅換掉誰）會寫出座位。
 * \`logic\`：有一步是純邏輯的派法（紅方兩勝的第 4 局、紅藍紅），白話就不講評分與目標權重。
 */
export function plainTeamSteps(summary: string, obs?: PlayerObservation): { steps: string[]; unknown: number; logic: boolean } {
  // `team_select → team [P1,P2,P3] (score=…) → 調整步驟…`：前兩段是決策類型和評分最高的隊，後面才是調整步驟。
  const labels = teamStepLabels(summary);
  const steps: string[] = [];
  let unknown = 0;
  let logic = false;
  for (const l of labels) {
    const hit = TEAM_STEPS.find(([re]) => re.test(l));
    if (hit) {
      const m = l.match(hit[0]) as RegExpMatchArray;
      const txt = typeof hit[1] === 'string' ? hit[1] : hit[1](m, obs);
      if (!steps.includes(txt)) steps.push(txt);
      if (LOGIC_STEPS.test(l)) logic = true;
    } else unknown += 1;
  }
  return { steps, unknown, logic };
}

/**
 * 前向推理一般路徑（沒有特定規則、照評分取最高）的白話：派隊是「替每一種可能的隊打分數」，投票／任務牌是「比較兩個選項」，
 * 加上這一局的目標配重和評分之後的調整步驟。
 */
export function plainScored(
  obs: PlayerObservation,
  action: AgentAction,
  trace: { candidatesEvaluated: number; purposes?: Readonly<Record<string, number>>; summary?: string },
): string {
  const purposes = plainPurposes(trace.purposes);
  const aim = purposes ? `這一局它最看重的是${purposes}` : '';
  if (action.type === 'team_select') {
    const { steps, unknown, logic } = plainTeamSteps(trace.summary ?? '', obs);
    if (logic) {
      // 紅方兩勝的第 4 局、紅藍紅：隊伍照局面的邏輯定，不講評分與權重（站長 2026-12-10：純邏輯）。
      const parts = [`它先列出可能的隊伍，${steps.join('；再')}`];
      if (unknown > 0) parts.push(`另外還有 ${unknown} 條調整規則改過人選（規則原文在細節裡）`);
      return parts.join('。');
    }
    const parts = [`它替 ${trace.candidatesEvaluated} 種可能的隊伍逐一打分數（隊上的人越可疑、越不符合目標，分數越低），挑分數最高的一隊${aim ? `；${aim}` : ''}`];
    if (steps.length > 0) parts.push(`接著${steps.join('；再')}`);
    if (unknown > 0) parts.push(`另外還有 ${unknown} 條調整規則改過人選（規則原文在細節裡）`);
    return parts.join('。');
  }
  if (action.type === 'team_vote') {
    return `它比較贊成和反對兩個選項，${aim ? `${aim}，` : ''}照這些目標評分，${voteWord(action)}的分數比較高`;
  }
  if (action.type === 'quest_vote') {
    return `它比較出成功和出失敗兩個選項，${aim ? `${aim}，` : ''}照這些目標評分，${action.vote === 'fail' ? '出失敗' : '出成功'}的分數比較高`;
  }
  return aim ? `照評分取最高的選項；${aim}` : '照評分取最高的選項';
}

// ── 選擇 ─────────────────────────────────────────────────────────

/** 正常票／異常票的名字。 */
export function voteKindTxt(onTeam: boolean, approve: boolean): string {
  if (onTeam) return approve ? '內白，正常票' : '內黑，異常票';
  return approve ? '外白，異常票' : '外黑，正常票';
}

/**
 * 派隊時跟沒選的人比（好人與奧伯倫；`ranked` 是這一手派隊讀的紅方嫌疑排名）。只陳述比較的結果，不另外編原因；
 * 有 `why` 時附上推動那個判斷的那件事（見 `plainReadRed`）。
 */
export function plainTeamCompare(obs: PlayerObservation, team: readonly string[], ranked0: readonly PlainRanked[], why?: SeatWhy): string {
  // 派西的兩根拇指不算「最沒把握／最懷疑」（帶了拇指另外說；#596）。
  const thumbs = percivalThumbs(obs, ranked0);
  const ranked = thumbs.length > 0 ? ranked0.filter((r) => !thumbs.includes(r.id)) : ranked0;
  const on = ranked.filter((r) => team.includes(r.id));
  const off = ranked.filter((r) => !team.includes(r.id));
  if (ranked.length === 0 || allTied(ranked)) return '照紀錄還分不出誰比較可疑，人選主要由上面的規則決定';
  const parts: string[] = [];
  if (on.length > 0) {
    const topOn = topGroup(on, 2);
    const ids = topOn.map((r) => r.id);
    parts.push(`隊上它最沒把握的是 ${plainSeats(obs, ids)}${why ? `：${whyTxt(obs, ids, true, why)}` : ''}`);
  }
  if (off.length > 0) {
    const topOff = topGroup(off, 3);
    const maxOn = on.length > 0 ? on[0].score : -1;
    if (topOff[0].score > maxOn && !same(topOff[0].score, maxOn)) {
      const ids = topOff.map((r) => r.id);
      parts.push(`它最懷疑的 ${plainSeats(obs, ids)} 都沒有派${why ? `：${whyTxt(obs, ids, true, why)}` : ''}`);
    } else {
      const cleaner = off.filter((r) => r.score < maxOn && !same(r.score, maxOn));
      if (cleaner.length > 0) {
        const pick = [...cleaner].sort((a, b) => a.score - b.score).slice(0, 2);
        parts.push(`沒選的 ${plainSeats(obs, pick.map((r) => r.id))} 其實比隊上的人更不可疑——這隊不是單純挑最不可疑的人，而是照上面的規則挑的`);
      }
    }
  }
  return parts.join(why ? '。' : '；');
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

/** 紅方派隊／投票：隊上有沒有它認得的隊友。 */
export function plainAlliesOn(obs: PlayerObservation, team: readonly string[]): string {
  const allies = team.filter((id) => id !== obs.myPlayerId && obs.knownEvils.includes(id));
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
 * 重算出來的引擎決定和實際的動作不同時，「所以」這一段的開頭。只說實際做了什麼、引擎本來會怎麼做；引擎的理由不拿來解釋實際的動作
 * （站長 2026-12-10：玩家看到「它投反對…所以它贊成」）。
 * - 殘差層（AI騎士 模仿那位真人的習慣）換掉的：「這手是模仿那位真人玩家的習慣【經驗】：它投反對（內黑，異常票）；引擎本來會投贊成。」
 * - 其他（抽籤之類的隨機成分）：「這步有抽籤的成分：它投反對…；重算時引擎抽到的是投贊成。」
 * `engine` 不知道（重算有兩種抽法）時只說換過。
 */
export function plainMismatch(residual: boolean, actual: string, engine: string | null): string {
  if (residual) {
    return `這手是模仿那位真人玩家的習慣【經驗】：${actual}${engine ? `；引擎本來會${engine}` : '；引擎本來的決定不一樣'}。引擎的理由不適用於這一手，所以不列（規則原文在細節裡）`;
  }
  return `這步有抽籤的成分：${actual}${engine ? `；重算時引擎抽到的是${engine}` : '；重算時引擎的決定不一樣'}。重算那一次的理由不適用於這一手，所以不列（規則原文在細節裡）`;
}

export function plainFallback(): string {
  return '這步不是 AI 自己的判斷：它沒有給出可用的決定，系統改用備援規則代打。';
}
