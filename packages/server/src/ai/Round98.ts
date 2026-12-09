/**
 * 第 98 回合（12/03 練習房的兩個缺口，`docs/ai/gap/pg1203/README.md`）：紅方多出失敗、引擎自己照派。
 *
 * A. 紅方多出失敗：沒有人聽牌、隊上的紅比需要的多時，多出失敗 真人 29.6%、擂台 31.7%、練習房 58.0%；隊上 3 紅每一個都出失敗（全部曝光）
 *    真人 3.7%、練習房 27.2%。三個來源：(1) 真人桌第 2 局的 `redRankOrderR2Fix45`（莫甘娜和認得的隊友同隊就出失敗，隊友是刺客時兩張）；
 *    (2) 奧伯倫和隊友互相看不到，各自當隊上唯一的紅；(3) AI騎士 殘差層的任務牌取最大值（`arena/residual.ts`／`imitation.ts`），
 *    大約七成出失敗的局面變成每次都出——練習房第 1 局隊上唯一的紅只有 7.6% 出成功（沒有殘差層 23.3%、真人 25.9%）。
 * B. 引擎照派：AI騎士 殘差層的照抄護欄（#392）擋不到引擎自己的決定；藍方隊長還會再派這一局前面某一次提議的同一隊。
 *
 * 開關（基準線預設 0＝關；關著時對局逐一相同）。站長決定 #406（11/25、12/08「沒回的照建議做」）套用之後：
 * 只有練習房 `engineCopyGuard98=0.9`（`humanProfile.ts` `PRACTICE_ROOM_READING`，同一處還有 C `neiHeiRepeat98=1`）；`engineCopyKeep98` 不開；
 * A 的三個 `overFail98a`／`b`／`c` 所有層都不開（站長 12/08 裁定（轉述）：紅方出失敗的大原則是位階法＋「出者恆出、藏者恆藏」，大原則定不出來時各自判斷、不靠事先約定；
 * `overFail98a` 是座位約定，`overFail98b` 照機率抽會讓出過失敗的人下一次改藏）。基準線（機器人桌、擂台）全部照舊是 0。
 * - `overFail98a` = 位元（1 = 第 1 局、2 = 第 2 局、4 = 第 3 局、8 = 第 4 局；不帶值 = 6）：兩個以上相認的紅同隊、兩邊都沒聽牌、
 *   隊上相認的紅比這一局需要的失敗張數多 → 照座位約定：相認的紅照 `allPlayerIds` 的順序，前面「需要的張數」個出失敗、其他出成功
 *   （兩邊都算得出同一個答案；`redPairOne78` 的延伸，到第 4 局與三個相認紅）。需要的張數夠多時不管（照原本）。奧伯倫看不到隊友，不在約定裡。
 * - `overFail98b`（0／1）：AI騎士 殘差層的紅方任務牌照模型的機率抽（固定雜湊：座位、角色、這一局的隊、到目前的公開紀錄），不取最大值。
 *   硬規則照舊（A1、任一方聽牌、隊上有認得的紅 → 照引擎）。
 * - `overFail98c` = λ（0–1）：隊上沒有自己看得到的紅（「唯一的紅」）、一張失敗就夠的第 1–3 局、兩邊都沒聽牌、本來要出失敗時，
 *   以 λ × q 的機會改出成功；q = 照人數算的「隊上還有一個我看不到的紅」的機率（相認紅：看不到的只有奧伯倫；奧伯倫：其他三個紅都看不到）。
 *   規則不變：奧伯倫照樣看不到隊友，只是把「可能有」算進去。
 * - `engineCopyGuard98` = δ（0–1）：藍方隊長（忠臣／派西／梅林）非強制、正式流程的隊和這一局前面某一次提議完全一樣 → 在乾淨機率 ≥ δ × 原本那一隊、
 *   這一局沒派過的隊裡挑最乾淨的（紅方 `redSpread93` 的藍方版；梅林用公開視角、不放看得到的紅）。替代的隊都明顯比較危險（< δ）時照原本。
 *   `engineCopyKeep98` = ρ：照固定雜湊保留 ρ 的照派（像真人的比例；0 = 都換）。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { camp, cleanOf, combos, failsRequired, key, publicView93 } from './Round93';
import { hash01 } from './Realism91';
import { percivalR1IncludedThumb } from './PercivalThumbs';

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const round98Stats = { pairSeen: 0, pairHide: 0, sampleSeen: 0, sampleFlip: 0, loneSeen: 0, loneHide: 0, copySeen: 0, copyKept: 0, copySwap: 0, copyNoAlt: 0 };

type Allowed = (team: readonly string[]) => boolean;

const RECOGNISED: ReadonlySet<string> = new Set(['assassin', 'morgana', 'mordred', 'minion']);
const EVIL_ROLES: ReadonlySet<string> = new Set(['assassin', 'morgana', 'mordred', 'oberon', 'minion']);

const failsOf = (obs: PlayerObservation): number => (obs.questResults ?? []).filter((r) => r === 'fail').length;
const winsOf = (obs: PlayerObservation): number => (obs.questResults ?? []).filter((r) => r === 'success').length;

/** 紅方任務牌、自己在隊上、兩邊都沒聽牌。 */
function openRedCard(obs: PlayerObservation): boolean {
  if (obs.gamePhase !== 'quest_vote' || obs.myTeam !== 'evil') return false;
  if (!(obs.proposedTeam ?? []).includes(obs.myPlayerId)) return false;
  return failsOf(obs) < 2 && winsOf(obs) < 2;
}

// ── A. 相認紅的座位約定 ─────────────────────────────────────────────

/**
 * `overFail98a`：見檔頭。不適用 → null（照原本）。
 */
export function overFailPairCard98(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): 'fail' | 'success' | null {
  const mask = tuning.overFail98a ?? 0;
  if (!(mask > 0) || !openRedCard(obs) || !RECOGNISED.has(obs.myRole as string)) return null;
  const round = obs.currentRound ?? 1;
  if (round > 4 || (mask & (1 << (round - 1))) === 0) return null;
  const me = obs.myPlayerId;
  const known = new Set([me, ...obs.knownEvils]);
  const onTeam = (obs.proposedTeam ?? []).filter((id) => known.has(id));
  const need = failsRequired(obs, round);
  if (onTeam.length < 2 || onTeam.length <= need) return null;
  round98Stats.pairSeen++;
  const order = [...onTeam].sort((a, b) => obs.allPlayerIds.indexOf(a) - obs.allPlayerIds.indexOf(b));
  const card = order.slice(0, need).includes(me) ? 'fail' : 'success';
  if (card === 'success') round98Stats.pairHide++;
  return card;
}

// ── B. 殘差層的任務牌照機率抽 ──────────────────────────────────────

/** 這一張牌的固定亂數（座位、角色、這一局的隊、到目前的公開紀錄；同一個局面每次一樣）。 */
export function cardDraw98(obs: PlayerObservation, salt: string): number {
  const ids = obs.allPlayerIds;
  const votes = (obs.voteHistory ?? []).map((v) => `${v.round}.${v.attempt ?? 0}.${v.leader}.${key(v.team)}.${ids.map((id) => (v.votes[id] === true ? 1 : v.votes[id] === false ? 0 : '-')).join('')}`).join(';');
  const quests = (obs.questHistory ?? []).map((q) => `${q.round}.${q.failCount ?? (q.result === 'fail' ? 1 : 0)}`).join(';');
  return hash01(`${obs.myPlayerId}|${obs.myRole}|R${obs.currentRound ?? 1}|${key(obs.proposedTeam ?? [])}|${votes}|${quests}|${salt}`);
}

/**
 * `overFail98b`：殘差層算出的出失敗機率 `p` → 照固定雜湊抽一張牌；開關關著 → null（呼叫端照原本取最大值）。
 */
export function sampledQuestCard98(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, p: number): 'fail' | 'success' | null {
  if (!((tuning.overFail98b ?? 0) > 0)) return null;
  round98Stats.sampleSeen++;
  const card = cardDraw98(obs, 'of98b') < p ? 'fail' : 'success';
  if ((card === 'fail') !== (p >= 0.5)) round98Stats.sampleFlip++;
  return card;
}

// ── C. 唯一的紅把「隊上可能還有一個看不到的紅」算進去 ────────────────

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

/**
 * 隊上還有一個自己看不到的紅的機率（照人數：看不到的紅平均落在自己不認得的座位上）。相認紅看不到的只有奧伯倫；奧伯倫看不到其他每一個紅。
 * 隊上有看得到的紅、不在隊上 → 0。
 */
export function hiddenRedOnTeam98(obs: PlayerObservation): number {
  const me = obs.myPlayerId;
  const team = obs.proposedTeam ?? [];
  if (!team.includes(me) || team.some((id) => id !== me && obs.knownEvils.includes(id))) return 0;
  const roles = AVALON_CONFIG[obs.playerCount]?.roles ?? [];
  const reds = roles.filter((r) => EVIL_ROLES.has(r)).length;
  const hidden = obs.myRole === 'oberon' ? reds - 1 : roles.filter((r) => r === 'oberon').length;
  if (hidden <= 0) return 0;
  const pool = obs.allPlayerIds.filter((id) => id !== me && !obs.knownEvils.includes(id)).length;
  const t = team.length - 1;
  const none = choose(pool, hidden) > 0 ? choose(pool - t, hidden) / choose(pool, hidden) : 1;
  return Math.max(0, Math.min(1, 1 - none));
}

/**
 * `overFail98c`：見檔頭。`action` 不是要出失敗的紅方任務牌、或不適用 → 回傳同一個物件。
 */
export function loneRedCard98(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  const lambda = tuning.overFail98c ?? 0;
  if (!(lambda > 0) || action.type !== 'quest_vote' || action.vote !== 'fail' || !openRedCard(obs)) return action;
  const round = obs.currentRound ?? 1;
  if (round > 3 || failsRequired(obs, round) !== 1) return action;
  const q = hiddenRedOnTeam98(obs);
  if (!(q > 0)) return action;
  round98Stats.loneSeen++;
  if (cardDraw98(obs, 'of98c') >= lambda * q) return action;
  round98Stats.loneHide++;
  return { type: 'quest_vote', vote: 'success' };
}

// ── 引擎照派護欄 ───────────────────────────────────────────────────

/** 這一局前面每一次非強制提議的隊（key）。 */
function earlierKeys(obs: PlayerObservation): Set<string> {
  const round = obs.currentRound ?? 1;
  return new Set((obs.voteHistory ?? []).filter((v) => v.round === round && (v.attempt ?? 1) < 5 && v.team.length > 0).map((v) => key(v.team)));
}

/**
 * `engineCopyGuard98`：見檔頭。不適用、保留、或沒有夠乾淨的替代隊時回傳原本的動作（同一個物件）。
 */
export function engineCopyGuardTeam98(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const delta = tuning.engineCopyGuard98 ?? 0;
  if (!(delta > 0) || action.type !== 'team_select' || camp(obs) !== 'good' || obs.publicLoyalView === true) return action;
  const role = obs.myRole;
  if (role !== 'loyal' && role !== 'percival' && role !== 'merlin') return action;
  if ((obs.failCount ?? 0) >= 4) return action;
  const used = earlierKeys(obs);
  const k0 = key(action.teamIds);
  if (!used.has(k0)) return action;
  round98Stats.copySeen++;
  const me = obs.myPlayerId;
  const round = obs.currentRound ?? 1;
  const keep = tuning.engineCopyKeep98 ?? 0;
  if (keep > 0 && hash01(`${me}|${round}|${obs.failCount ?? 0}|${k0}|keep98`) < keep) { round98Stats.copyKept++; return action; }
  const merlin = role === 'merlin';
  const banned = new Set<string>(merlin ? obs.knownEvils : []);
  // 站長 10/14 第 1 局派西不帶拇指（INV-R1NT；D5 拇指疊拇指的例外照舊）：換隊時也不放。
  const thumbs = obs.knownWizards ?? [];
  if (role === 'percival' && round === 1 && thumbs.length === 2 && obs.playerCount >= 6 && obs.playerCount <= 10) {
    const keepThumb = percivalR1IncludedThumb(obs);
    for (const t of thumbs) if (t !== keepThumb) banned.add(t);
  }
  const clean = cleanOf(merlin ? publicView93(obs) : obs, tuning, failsRequired(obs, round));
  if (!clean) return action;
  const size = action.teamIds.length;
  const withMe = action.teamIds.includes(me);
  const p0 = clean(action.teamIds);
  const pool = obs.allPlayerIds.filter((id) => !banned.has(id) && (!withMe || id !== me));
  let best: { team: string[]; p: number; h: number } | null = null;
  for (const fill of combos(pool, withMe ? size - 1 : size)) {
    const team = withMe ? [me, ...fill] : fill;
    const k = key(team);
    if (used.has(k)) continue;
    const p = clean(team);
    if (!(p >= delta * p0)) continue;
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${k}|copy98`);
    if (best && (p < best.p - 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h >= best.h))) continue;
    if (!allowed(team)) continue;
    best = { team, p, h };
  }
  if (!best) { round98Stats.copyNoAlt++; return action; }
  round98Stats.copySwap++;
  return { type: 'team_select', teamIds: best.team };
}
