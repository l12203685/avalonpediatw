/**
 * 「出者恆出、藏者恆藏」做成各自判斷（站長 2026-12-08 裁定，轉述：紅方出失敗的大原則是位階法＋「出者恆出、藏者恆藏」，
 * 大原則定不出來時各自判斷，不靠事先約定）。
 *
 * 每一個紅只看「自己這一局最近一次出任務時出了什麼」：出過失敗的之後照出、藏過（出成功）的之後照藏。
 * 不看座位順序、不看隊友會怎麼做、沒有共用的亂數；兩個紅剛好同隊時各做各的。
 *
 * `redKeepCard99`（位元，預設 0＝關；關著時這個檔案不改任何決定、也不記東西）：
 *   1 = 落單的紅（隊上沒有自己認得的紅；奧伯倫看不到隊友，永遠算落單）。
 *   2 = 莫甘娜和剛好一個認得的隊友同隊。位階法在這一格定不了：莫甘娜只認得隊友是誰、不知道他是刺客（位階比她低，他出）
 *       還是莫德雷德（位階比她高，她出）。刺客、莫德雷德照位階法（定得了），三個相認紅同隊也照位階法。
 *   4 = 第 3 局也可以照藏（沒有這個位元時，「藏過照藏」只到第 2 局；第 3 局起沿用「隊上有紅就至少一張失敗」，
 *       站長 2026-04-30 的硬規則）。「出過照出」每一局都算。
 *       站長 2026-12-08 再裁定（轉述）：「藏者恆藏」只到第 2 局，第 3 局起硬規則優先 → 這個位元不在建議值裡、不採用，只留著量測用。
 *
 * 不動的（鐵邏輯優先）：任一方已兩勝（聽牌）→ 照引擎（`redMatchPointFail`、聽牌必出）；要兩張以上失敗的任務（第 4 局）→ 照引擎；
 * 這一局還沒出過任務 → 照引擎（沒有東西可以延續）。表壞認定規則、鐵邏輯在呼叫端照舊最後過一次。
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
export const keepCard99Stats = { seen: 0, keepFail: 0, keepHide: 0, changed: 0, fromMemory: 0, fromRecord: 0 };

const RECOGNISED: ReadonlySet<string> = new Set(['assassin', 'morgana', 'mordred', 'minion']);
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

/**
 * `redKeepCard99`：見檔頭。`action` 不是紅方在隊上的任務牌、或不適用 → 回傳同一個物件。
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
  const mates = role === 'oberon' ? 0 : team.filter((id) => id !== me && obs.knownEvils.includes(id)).length;
  const lone = mates === 0;
  // 位階法定得了的格子照位階法：刺客、莫德雷德和隊友同隊；三個相認紅同隊。
  const applies = lone ? (mode & 1) !== 0 : (mode & 2) !== 0 && role === 'morgana' && mates === 1 && RECOGNISED.has(role);
  if (!applies) return action;
  const own = ownCard99(obs);
  if (own === 'N') return action;
  keepCard99Stats.seen++;
  let vote: 'fail' | 'success';
  if (own === 'F') { vote = 'fail'; keepCard99Stats.keepFail++; }
  else {
    // 藏過照藏：沒有位元 4 時只到第 2 局（第 3 局起隊上有紅就至少一張失敗）。
    if (round >= 3 && (mode & 4) === 0) return action;
    vote = 'success';
    keepCard99Stats.keepHide++;
  }
  if (vote === action.vote) return action;
  keepCard99Stats.changed++;
  return { type: 'quest_vote', vote };
}
