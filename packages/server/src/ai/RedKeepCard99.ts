/**
 * 「出者恆出、藏者恆藏」：相認的紅同隊時誰負責出失敗（站長 2026-12-08 說明的本意，轉述，不是原話）。
 *
 * 這是兩個互相認得的紅同隊時的分工，不需要事先約定：
 *   - 這一局已經出過任務的那一位（舊的）照慣性：上次藏的繼續藏、上次出失敗的繼續出。
 *   - 這一局第一次進任務的那一位（新進的）認得隊友、看得到隊友上次那個任務的結果，推得出隊友上次藏還是出：
 *       隊友上次藏 → 這一張由我負責決定（照引擎／各自判斷；不是一定出）。
 *       隊友上次出 → 隊友會繼續出，我藏。
 *   - 兩個人都出過任務：一個出過、一個藏過 → 出過的繼續出、藏過的繼續藏；兩個都藏過／都出過（衝突）→ 各自判斷（照引擎）。
 *   - 兩個人都還沒出過任務 → 各自判斷（照引擎）。
 * 不看座位順序、沒有共用的亂數；每個人只用自己記得的牌、自己認得的隊友和公開紀錄。
 *
 * 適用範圍（`redKeepCard99`，位元，預設 0＝關；關著時這個檔案不改任何決定、也不記東西）：
 *   1 = 位階法定不了的那一格：莫甘娜和剛好一個認得的隊友同隊（她只認得隊友是誰，不知道他是刺客——位階比她低、他出——
 *       還是莫德雷德——位階比她高、她出）。刺客、莫德雷德和一個隊友同隊時位階法定得了（刺客出、莫德雷德藏），照位階法。
 *   2 = 推廣到刺客、莫德雷德（和剛好一個認得的隊友同隊時也照上面的分工，位階法只在「各自判斷」時用）。
 *       不在站長說明的範圍裡，只為了量「兩個人都照這個分工」是什麼樣子；不要開。
 *       要和位元 1 一起開（=3、=7）才算「兩個人都在這個機制裡」；只開位元 2 時第 3 局起不靠隊友（見 `mateInScope`）。
 *   4 = 推斷隊友上次的牌放寬：隊友上次那個任務有失敗、隊上自己認得的紅只有他 → 當成他出的（不是確定：也可能是奧伯倫出的）。
 *       沒有這個位元時只用確定的推斷。只量測用。
 *       注意：這是新的位元 4，和第一版的位元 4（「藏者恆藏」到第 3 局也照藏）不是同一件事；那一個照站長 12/08 的裁定
 *       （藏者恆藏碰到第 3 局起的硬規則時硬規則優先）整個拿掉了，現在沒有任何位元會讓紅方第 3 局起為了「恆藏」而不出。
 *
 * 推斷隊友上次的牌（`mateCard99`）：他上次那個任務 0 張失敗 → 藏（確定）；失敗張數扣掉自己出的之後，比隊上其他可能出失敗的人
 * （自己認得的其他紅、有不認得的人時加一個可能的奧伯倫）還多 → 出（確定）；其他 → 推不出來（當成未知，照引擎）。
 *
 * 不適用（照引擎）：落單的紅——隊上沒有自己認得的紅——和奧伯倫（看不到隊友，不在這個機制裡）；三個相認紅同隊
 * （三個人同隊時每個人都知道三個角色都在，位階法定得了：刺客出、另外兩個藏，剛好一張；所以推廣方式是「不需要這個機制」）。
 *
 * 鐵邏輯優先：任一方已兩勝（聽牌）→ 照引擎（聽牌必出）；要兩張以上失敗的任務（第 4 局）→ 照引擎；
 * 第 3 局起「隊上有紅就至少一張失敗」（站長 2026-04-30 的硬規則）優先——
 *   新進的、隊友上次藏 → 第 3 局起一定出（不是「決定要不要出」）；
 *   舊的、自己上次藏 → 第 3 局起只有在「隊友看得出我藏過（那個任務 0 張失敗）而且隊友也在這個機制裡（位元 2）」時才繼續藏，否則照引擎；
 *   「隊友上次出、我藏」第 3 局起只在推斷是確定的、而且隊友也在這個機制裡時才藏，否則照引擎。
 * 表壞認定規則、鐵邏輯閘門在呼叫端照舊最後過一次。
 *
 * 「自己出過什麼」怎麼知道：公開紀錄只有每個任務幾張失敗，沒有誰出的。所以每一次出牌時把自己的牌記下來
 * （鍵＝自己的座位、角色、那一局的隊、到那一刻為止的公開紀錄；另一局不會對到），之後照同一個鍵查。
 * 查不到（伺服器重開、重播別人的局）時退回公開紀錄推得出來的部分：那個任務 0 張失敗 → 一定藏了；
 * 失敗張數比隊上其他可能是紅的人還多 → 一定出了；其他推不出來 → 當成沒有紀錄（照引擎）。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';

export type OwnCard99 = 'F' | 'H' | 'N';

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const keepCard99Stats = { seen: 0, oldFail: 0, oldHide: 0, newHide: 0, newMustFail: 0, newDecides: 0, changed: 0, fromMemory: 0, fromRecord: 0 };

const EVIL_ROLES: ReadonlySet<string> = new Set(['assassin', 'morgana', 'mordred', 'oberon', 'minion']);
const MEMORY_MAX = 20000;
const memory = new Map<string, 'fail' | 'success'>();

const sorted = (team: readonly string[]): string => [...team].sort().join(',');
const failsNeeded = (obs: PlayerObservation, round: number): number => AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
const redWins = (obs: PlayerObservation): number => (obs.questResults ?? []).filter((r) => r === 'fail').length;
const blueWins = (obs: PlayerObservation): number => (obs.questResults ?? []).filter((r) => r === 'success').length;

/** 「第 round 局、這一隊出任務的那一刻」的鍵：只用那一刻之前的公開紀錄，所以出牌當下和之後回頭查算出來一樣。 */
function momentKey(obs: PlayerObservation, round: number, team: readonly string[]): string {
  const ids = obs.allPlayerIds;
  const votes = (obs.voteHistory ?? [])
    .filter((v) => v.round <= round)
    .map((v) => `${v.round}.${v.leader}.${sorted(v.team)}.${ids.map((id) => (v.votes[id] === true ? 1 : v.votes[id] === false ? 0 : '-')).join('')}`)
    .join(';');
  const quests = (obs.questHistory ?? [])
    .filter((q) => q.round < round)
    .map((q) => `${q.round}.${sorted(q.team)}.${q.failCount ?? (q.result === 'fail' ? 1 : 0)}`)
    .join(';');
  return `${obs.myPlayerId}|${obs.myRole}|${ids.join(',')}|R${round}|${sorted(team)}|${votes}|${quests}`;
}

/** 記下這一張牌（開關開著、自己是在隊上的紅才記）。呼叫端在牌真的定案之後叫。 */
export function rememberCard99(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): void {
  if (!((tuning.redKeepCard99 ?? 0) > 0) || action.type !== 'quest_vote') return;
  if (obs.gamePhase !== 'quest_vote' || obs.myTeam !== 'evil') return;
  const team = obs.proposedTeam ?? [];
  if (!team.includes(obs.myPlayerId)) return;
  if (memory.size >= MEMORY_MAX) memory.clear();
  memory.set(momentKey(obs, obs.currentRound ?? 1, team), action.vote);
}

/** 測試用：清掉記下來的牌。 */
export function resetKeepCard99(): void {
  memory.clear();
}

/** 公開紀錄推得出來的部分（查不到自己記的牌時用）。 */
function fromRecord(obs: PlayerObservation, team: readonly string[], cards: number): OwnCard99 {
  if (cards === 0) return 'H';
  const me = obs.myPlayerId;
  const others = team.filter((id) => id !== me);
  let maxOther: number;
  if (obs.myRole === 'oberon') {
    const reds = (AVALON_CONFIG[obs.playerCount]?.roles ?? []).filter((r) => EVIL_ROLES.has(r)).length;
    maxOther = Math.min(others.length, Math.max(0, reds - 1));
  } else {
    const mates = others.filter((id) => obs.knownEvils.includes(id)).length;
    const hasOberon = (AVALON_CONFIG[obs.playerCount]?.roles ?? []).includes('oberon');
    maxOther = mates + (hasOberon && others.length > mates ? 1 : 0);
  }
  return cards > maxOther ? 'F' : 'N';
}

/** 自己這一局最近一次出任務時出了什麼：F = 出過失敗、H = 藏過、N = 還沒出過任務或推不出來。 */
export function ownCard99(obs: PlayerObservation): OwnCard99 {
  const me = obs.myPlayerId;
  const round = obs.currentRound ?? 1;
  const last = (obs.questHistory ?? []).filter((q) => q.round < round && q.team.includes(me)).sort((a, b) => b.round - a.round)[0];
  if (!last) return 'N';
  const mine = memory.get(momentKey(obs, last.round, last.team));
  if (mine) { keepCard99Stats.fromMemory++; return mine === 'fail' ? 'F' : 'H'; }
  keepCard99Stats.fromRecord++;
  return fromRecord(obs, last.team, last.failCount ?? (last.result === 'fail' ? 1 : 0));
}

/** 隊友上次出任務時出了什麼（從公開紀錄＋自己認得的隊友＋自己記得的牌推）。`seen` = 他這一局出過任務；`sure` = 推斷是確定的。 */
export function mateCard99(obs: PlayerObservation, mate: string, loose = false): { card: OwnCard99; seen: boolean; sure: boolean } {
  const me = obs.myPlayerId;
  const round = obs.currentRound ?? 1;
  const last = (obs.questHistory ?? []).filter((q) => q.round < round && q.team.includes(mate)).sort((a, b) => b.round - a.round)[0];
  if (!last) return { card: 'N', seen: false, sure: false };
  const cards = last.failCount ?? (last.result === 'fail' ? 1 : 0);
  if (cards === 0) return { card: 'H', seen: true, sure: true };
  const mine = last.team.includes(me) ? memory.get(momentKey(obs, last.round, last.team)) ?? null : undefined;
  const others = last.team.filter((id) => id !== me && id !== mate);
  const knownOthers = others.filter((id) => obs.knownEvils.includes(id)).length;
  const hasOberon = (AVALON_CONFIG[obs.playerCount]?.roles ?? []).includes('oberon');
  const maxOther = knownOthers + (hasOberon && others.length > knownOthers ? 1 : 0) + (mine === null ? 1 : 0);
  const left = cards - (mine === 'fail' ? 1 : 0);
  if (left <= 0) return { card: 'H', seen: true, sure: true };
  if (left > maxOther) return { card: 'F', seen: true, sure: true };
  if (loose && knownOthers === 0 && mine !== null) return { card: 'F', seen: true, sure: false };
  return { card: 'N', seen: true, sure: false };
}

/**
 * `redKeepCard99`：見檔頭。`action` 不是相認紅和剛好一個認得的隊友同隊時的任務牌、或不適用 → 回傳同一個物件。
 */
export function keepCard99(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  const mode = tuning.redKeepCard99 ?? 0;
  if (!(mode > 0) || action.type !== 'quest_vote') return action;
  if (obs.gamePhase !== 'quest_vote' || obs.myTeam !== 'evil') return action;
  const me = obs.myPlayerId;
  const team = obs.proposedTeam ?? [];
  if (!team.includes(me)) return action;
  // 鐵邏輯優先：任一方聽牌、要兩張以上失敗的任務 → 照引擎。
  if (redWins(obs) >= 2 || blueWins(obs) >= 2) return action;
  const round = obs.currentRound ?? 1;
  if (failsNeeded(obs, round) !== 1) return action;
  const role = obs.myRole as string;
  // 位階法定不了的只有莫甘娜（位元 1）；刺客、莫德雷德要位元 2。落單的紅、奧伯倫、三個相認紅同隊 → 照引擎。
  const inScope = role === 'morgana' ? (mode & 1) !== 0 : (role === 'assassin' || role === 'mordred') && (mode & 2) !== 0;
  if (!inScope) return action;
  const mates = team.filter((id) => id !== me && obs.knownEvils.includes(id));
  if (mates.length !== 1) return action;
  // 隊友也在這個機制裡：我不知道隊友是哪個角色（莫甘娜只認得人；刺客、莫德雷德也不知道隊友是誰），所以只有三個角色都在範圍裡
  // （位元 1＋2，=3／=7）時才算得準；只開位元 2 時隊友可能是不在範圍裡的莫甘娜 → 當成不在（第 3 局起不靠隊友）。
  const mateInScope = (mode & 3) === 3;
  const hard = round >= 3; // 第 3 局起隊上有紅就至少一張失敗
  const myLast = (obs.questHistory ?? []).filter((q) => q.round < round && q.team.includes(me)).sort((a, b) => b.round - a.round)[0];
  const own: OwnCard99 = myLast ? ownCard99(obs) : 'N';
  const mate = mateCard99(obs, mates[0], (mode & 4) !== 0);
  if (!myLast && !mate.seen) return action; // 兩個人都還沒出過任務 → 各自判斷
  keepCard99Stats.seen++;
  let vote: 'fail' | 'success' | null = null;
  const myHidePublic = myLast !== undefined && (myLast.failCount ?? (myLast.result === 'fail' ? 1 : 0)) === 0;
  const canLeanOnMate = !hard || (mate.sure && mateInScope);
  if (myLast && !mate.seen) {
    // 我是舊的、隊友新進：照慣性。
    if (own === 'F') { vote = 'fail'; keepCard99Stats.oldFail++; }
    else if (own === 'H' && (!hard || (myHidePublic && mateInScope))) { vote = 'success'; keepCard99Stats.oldHide++; }
  } else if (!myLast && mate.seen) {
    // 我是新進的、隊友舊的：看隊友上次的牌。
    if (mate.card === 'H') {
      if (hard) { vote = 'fail'; keepCard99Stats.newMustFail++; } else keepCard99Stats.newDecides++;
    } else if (mate.card === 'F' && canLeanOnMate) { vote = 'success'; keepCard99Stats.newHide++; }
  } else if (own === 'F' && mate.card === 'H') {
    // 兩個人都出過任務、不衝突：出過的繼續出、藏過的繼續藏。
    vote = 'fail'; keepCard99Stats.oldFail++;
  } else if (own === 'H' && mate.card === 'F' && canLeanOnMate) {
    vote = 'success'; keepCard99Stats.oldHide++;
  }
  if (vote === null || vote === action.vote) return action;
  keepCard99Stats.changed++;
  return { type: 'quest_vote', vote };
}
