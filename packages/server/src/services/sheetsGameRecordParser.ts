/**
 * Sheets 牌譜純文字 → GameRecordV2 parser.
 *
 * 對應 Edward 2026-04-24 12:27 給的格式範例（第 2139 場）：
 *
 *   138              round 1 prop 1 — 隊員 [1,3,8]，無異常票 → 按正常票通過，任務直出
 *   267              （正常情況：一列 = 一次提議）
 *   370
 *   248
 *   258
 *   ooo              round 1 任務結果：3 成功
 *   2458 6+          round 2 prop 1 — 隊 [2,4,5,8]，座 6 場外白（未被選但 approve）
 *   2580 0- 7+       round 2 prop 2 — 隊 [2,5,8,10]，座 10(0) 場內黑、座 7 場外白
 *   ...
 *   ooxx             round 2 任務結果
 *   0>1 o            湖：座 10 查座 1 宣告好人
 *   ...
 *   oooox            round 5 任務結果
 *
 *   末端 metadata:
 *     roleCode "701498"  = 刺/娜/德/奧/派/梅 6 個座號
 *     locationCode "面瓦"|"線瓦"
 *     playedAtStr "2026/02/27"
 *     gameNumInDay 16
 *     playerNames 10 個玩家名字（對應座位 1..10）
 *
 * 規則細節：
 *   - 數字序列 `138` / `2458` / `12568` 每個字元 = 一個座號，0 = 座 10
 *   - `X+` = 座 X 場外白（未在隊伍但 approve）
 *   - `X-` = 座 X 場內黑（在隊伍但 reject）
 *   - 沒標 `+/-` 的座 = 正常票：在隊伍 approve，不在隊伍 reject
 *   - 每回合結尾以任務結果行 (`o` 和 `x` 的字串) 標示
 *   - 湖行 `X>Y o` 或 `X>Y x` 可插入在任務結果之後
 *
 * Output: GameRecordV2（playerSeats 為 UUID，缺 UUID 時 fallback `sheets:<原名字>`）
 */

import type {
  FixedTenStrings,
  GameRecordV2,
  LadyLinkV2,
  MissionV2,
  RolesV2,
  CampV2,
  WinReasonV2,
} from '@avalon/shared';

export interface SheetsParseInput {
  /** 牌譜原文（含所有回合 + 任務結果 + 湖行）。 */
  gameText: string;
  /** 6 碼刺娜德奧派梅（assassin/morgana/mordred/oberon/percival/merlin 的座號字元）。 */
  roleCode: string;
  /** `面瓦` | `線瓦`（暫未入主 schema，metadata 用）。 */
  locationCode: string;
  /** 日期字串 `YYYY/MM/DD`。 */
  playedAtStr: string;
  /** 當天第幾場（metadata 用）。 */
  gameNumInDay: number;
  /** 10 個玩家名字依座位 1..10；不足 10 以空字串補。 */
  playerNames: string[];
  /**
   * 名字 → 註冊用戶 UUID 對照。查不到回 `null`，parser 會 fallback 到 `sheets:<名字>`。
   * 未提供整個 callback 時全部 fallback。
   */
  playerNameToUid?: (name: string) => string | null;
  /** 選用的 gameId；未提供則用 date + gameNum 組出。 */
  gameId?: string;
  /**
   * 刺殺目標座號（從 Sheets 「刺殺」欄）。
   *
   * - 數字 1..9 = 對應座號；'0' = 座 10。
   * - 空字串 / `undefined` = 沒進到刺殺階段（多為三紅或舊資料未填）。
   *
   * 三藍時 parser 會用此值決定 `winReason`：
   *   - target === merlin → `threeBlue_merlinKilled` (winnerCamp 翻為 evil)
   *   - 其他 → `threeBlue_merlinAlive`（含未提供）
   */
  assassinTargetRaw?: string;
}

// ---------------------------------------------------------------------------
// Lower-level parsing helpers
// ---------------------------------------------------------------------------

/**
 * 把座位字元 `'1'..'9'`/`'0'` 轉座號數字 1..10。
 */
function charToSeat(ch: string): number {
  if (ch === '0') return 10;
  const n = Number.parseInt(ch, 10);
  if (!Number.isFinite(n) || n < 1 || n > 9) {
    throw new Error(`Invalid seat char: ${ch}`);
  }
  return n;
}

/**
 * 數字 token → 座位陣列。例如 `"2458"` → `[2, 4, 5, 8]`；`"0"` → `[10]`。
 */
function parseSeatToken(token: string): number[] {
  const seats: number[] = [];
  for (const ch of token) {
    seats.push(charToSeat(ch));
  }
  return seats;
}

/**
 * 異常票 token：
 *   `"6+"` → `{ seat: 6, kind: 'plus' }`
 *   `"0-"` → `{ seat: 10, kind: 'minus' }`
 *   `"70+"` → `[{seat:7,plus},{seat:10,plus}]`（多座號共用同一個 +/-）
 *   `"17-"` → `[{seat:1,minus},{seat:7,minus}]`
 */
interface Anomaly {
  seat: number;
  kind: 'plus' | 'minus';
}

function parseAnomalyToken(token: string): Anomaly[] {
  const lastCh = token[token.length - 1];
  if (lastCh !== '+' && lastCh !== '-') {
    throw new Error(`Anomaly token must end with + or -: ${token}`);
  }
  // Split the token into one or more seat-group + kind runs so that mixed
  // tokens like "249+3-", "1+8-", "2+58-", "5-0+" are all supported.
  // Each run = a run of seat digits followed by a single +/- marker.
  // Example "249+3-" → [{seats:"249",kind:"+"}, {seats:"3",kind:"-"}].
  const runs: Array<{ seats: string; kind: 'plus' | 'minus' }> = [];
  let buf = '';
  for (const ch of token) {
    if (ch === '+' || ch === '-') {
      const kind: 'plus' | 'minus' = ch === '+' ? 'plus' : 'minus';
      if (buf.length === 0) {
        // A stray +/- with no preceding digits is not valid.
        throw new Error(`Anomaly token missing seats before ${ch}: ${token}`);
      }
      runs.push({ seats: buf, kind });
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.length > 0) {
    // trailing seats without a marker – treat the overall last marker as its kind
    // (mirrors the simple case). Fallback: throw.
    throw new Error(`Anomaly token has trailing seats without marker: ${token}`);
  }
  const anomalies: Anomaly[] = [];
  for (const run of runs) {
    for (const seat of parseSeatToken(run.seats)) {
      anomalies.push({ seat, kind: run.kind });
    }
  }
  return anomalies;
}

/**
 * 判斷一行是不是任務結果行（只含 `o` 和 `x`，至少 2 字元；大小寫皆可）。
 */
function isQuestLine(line: string): boolean {
  return /^[oxOX]{2,5}$/.test(line);
}

/**
 * 判斷一行是不是湖行（`X>Y o` / `X>Y x` 或 `X>Yo` / `X>Yx` 或 `X>Y`）。
 * 允許 tab/space/無分隔，宣告字母可省略（有些舊列只寫 `"0>7"`）。
 */
function isLadyLine(line: string): boolean {
  // Accept optional declaration [oxOX?]; ? = illegible (舊列 `9>8 ?`)。
  return /^[0-9]>[0-9](?:[\s\t]*[oxOX?])?$/.test(line);
}

/**
 * 提議行解析：
 *   "138"               → team=[1,3,8], anomalies=[]
 *   "2458 6+"           → team=[2,4,5,8], anomalies=[{6,plus}]
 *   "2580 0- 7+"        → team=[2,5,8,10], anomalies=[{10,minus},{7,plus}]
 *   "14678 17- 0+"      → team=[1,4,6,7,8], anomalies=[{1,minus},{7,minus},{10,plus}]
 *   "12568 390+"        → team=[1,2,5,6,8], anomalies=[{3,plus},{9,plus},{10,plus}]
 */
interface ProposalLine {
  teamSeats: number[];
  anomalies: Anomaly[];
}

function parseProposalLine(line: string): ProposalLine {
  const tokens = line.trim().split(/\s+/);
  if (tokens.length === 0) throw new Error(`Empty proposal line`);

  const teamSeats = parseSeatToken(tokens[0]);
  const anomalies: Anomaly[] = [];
  for (let i = 1; i < tokens.length; i += 1) {
    anomalies.push(...parseAnomalyToken(tokens[i]));
  }
  return { teamSeats, anomalies };
}

/**
 * 湖行解析：`"0>1 o"` → `{holder:10,target:1,declaration:'good'}`
 */
function parseLadyLine(
  line: string,
  round: number,
): Omit<LadyLinkV2, 'actual' | 'truthful'> {
  // 支援 "0>1 o" / "0>1o" / "0>1\to" / "0>1"（無宣告的舊列，預設 'good'）；
  // 以及 "9>8 ?"（宣告不明，舊列用問號標示），預設 'good'。
  const m = /^([0-9])>([0-9])(?:[\s\t]*([oxOX?]))?$/.exec(line.trim());
  if (!m) throw new Error(`Invalid lady line: ${line}`);
  const holderSeat = charToSeat(m[1]);
  const targetSeat = charToSeat(m[2]);
  const rawDecl = (m[3] ?? 'o').toLowerCase();
  const declaration: CampV2 = rawDecl === 'x' ? 'evil' : 'good';
  return { round, holderSeat, targetSeat, declaration };
}

// ---------------------------------------------------------------------------
// Leader rotation
// ---------------------------------------------------------------------------

/**
 * 隊長座號（1..playerCount）。Sheets 牌譜沒有隊長欄，但本地慣例是每場由
 * 座 1 開始，**每一次提議**（含被否決的提議與第 5 次強制局）隊長順時針
 * 往下一座，跨回合不重置：第 1 回合 5 次提議 = 座 1..5，第 2 回合從座 6 開始。
 * （全 2146 場驗證：依此輪轉的隊長有 90.6% 把自己放進隊伍。）
 *
 * @param globalProposalIndex 本場第幾次提議（0 起算，跨回合累計）
 */
export function leaderSeatForProposal(
  globalProposalIndex: number,
  playerCount: number,
  firstLeaderSeat = 1,
): number {
  const offset = (firstLeaderSeat - 1 + globalProposalIndex) % playerCount;
  return offset + 1;
}

// ---------------------------------------------------------------------------
// Votes + mission building
// ---------------------------------------------------------------------------

/**
 * 依 teamSeats + anomalies 計算 approve/reject 票數，並回一張
 * （選用）`votes[10]` 明細。playerCount < 10 時後段座位的票值為 `'reject'`
 * 但不代表「真的投 reject」，下游請透過 `playerCount` 判斷是否納入統計。
 *
 * 規則：
 *   - 在 teamSeats 的座：預設 approve；若 `{seat, minus}` 覆寫 reject（場內黑）
 *   - 不在 teamSeats 的座：預設 reject；若 `{seat, plus}` 覆寫 approve（場外白）
 */
function buildVotes(
  teamSeats: number[],
  anomalies: Anomaly[],
  playerCount: number,
): {
  votes: Array<'approve' | 'reject'>;
  approveCount: number;
  rejectCount: number;
} {
  const inTeam = new Set(teamSeats);
  const minusSeats = new Set(
    anomalies.filter((a) => a.kind === 'minus').map((a) => a.seat),
  );
  const plusSeats = new Set(
    anomalies.filter((a) => a.kind === 'plus').map((a) => a.seat),
  );

  const votes: Array<'approve' | 'reject'> = new Array(playerCount);
  let approveCount = 0;
  let rejectCount = 0;

  for (let i = 0; i < playerCount; i += 1) {
    const seat = i + 1;
    const baseApprove = inTeam.has(seat);
    const overrideMinus = minusSeats.has(seat); // 場內黑 → reject
    const overridePlus = plusSeats.has(seat);   // 場外白 → approve

    let vote: 'approve' | 'reject';
    if (overrideMinus) vote = 'reject';
    else if (overridePlus) vote = 'approve';
    else vote = baseApprove ? 'approve' : 'reject';

    votes[i] = vote;
    if (vote === 'approve') approveCount += 1;
    else rejectCount += 1;
  }

  return { votes, approveCount, rejectCount };
}

/**
 * 任務結果行解析：`"ooxx"` → `{successCount:2, failCount:2, success:false}`
 * success 規則：7 人以上的第 4 回合需要 ≥2 fail 才失敗；其他回合 ≥1 fail 即失敗。
 * 不過：Sheets 牌譜只寫了結果 o/x 字元，此處直接以 fail=0 → 成功 判斷，
 * 避免跟 AVALON_CONFIG 耦合。
 */
function parseQuestLine(
  line: string,
  round: number,
  playerCount: number,
): {
  successCount: number;
  failCount: number;
  success: boolean;
} {
  let successCount = 0;
  let failCount = 0;
  for (const ch of line.trim().toLowerCase()) {
    if (ch === 'o') successCount += 1;
    else if (ch === 'x') failCount += 1;
  }
  // 7 人以上第 4 回合需要 2 fail 才算失敗。
  const needsTwoFails = playerCount >= 7 && round === 4;
  const success = needsTwoFails ? failCount < 2 : failCount === 0;
  return { successCount, failCount, success };
}

// ---------------------------------------------------------------------------
// Win condition
// ---------------------------------------------------------------------------

/**
 * 解析刺殺欄原始字串為座號（1..10）。空字串 / 非數字 → `undefined`。
 *
 * Sheets 「刺殺」欄格式：
 *   - 1..9 = 對應座號
 *   - '0'  = 座 10
 *   - 空 / undefined = 沒到刺殺階段
 */
function parseAssassinTargetRaw(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  // 只取第一個 digit char（Sheets 偶有 "2 (梅)" 之類附註）
  const ch = trimmed[0];
  if (!/^[0-9]$/.test(ch)) return undefined;
  try {
    return charToSeat(ch);
  } catch {
    return undefined;
  }
}

/**
 * 由任務結果 + 刺殺欄 + 角色座號推 `winnerCamp` + `winReason` + 刺殺欄位。
 *
 * 規則：
 *   1. red ≥ 3 → 紅勝 (`threeRed`)，刺殺欄不適用（即便填了也忽略）。
 *   2. blue ≥ 3 + 刺殺命中梅林 → 紅勝 (`threeBlue_merlinKilled`, winnerCamp = `evil`)。
 *   3. blue ≥ 3 + 刺殺未中梅林（含未提供） → 藍勝 (`threeBlue_merlinAlive`)。
 *   4. fallback (理論不會到) → `threeRed` 保險。
 */
function deriveWinner(
  questOutcomes: Array<'blue' | 'red'>,
  assassinTargetSeat: number | undefined,
  roles: RolesV2,
): {
  winnerCamp: CampV2;
  winReason: WinReasonV2;
  assassinTargetSeat?: number;
  assassinCorrect?: boolean;
} {
  let blue = 0;
  let red = 0;
  for (const o of questOutcomes) {
    if (o === 'blue') blue += 1;
    else red += 1;
  }
  if (red >= 3) {
    return { winnerCamp: 'evil', winReason: 'threeRed' };
  }
  if (blue >= 3) {
    if (assassinTargetSeat !== undefined && roles.merlin !== undefined) {
      const correct = assassinTargetSeat === roles.merlin;
      if (correct) {
        return {
          winnerCamp: 'evil',
          winReason: 'threeBlue_merlinKilled',
          assassinTargetSeat,
          assassinCorrect: true,
        };
      }
      return {
        winnerCamp: 'good',
        winReason: 'threeBlue_merlinAlive',
        assassinTargetSeat,
        assassinCorrect: false,
      };
    }
    // 沒提供刺殺欄（舊資料 / 沒到刺殺階段紀錄遺漏） → 預設藍活
    return { winnerCamp: 'good', winReason: 'threeBlue_merlinAlive' };
  }
  // fallback：不足 3 勝任何一方（理論上 5 回合一定有一方 ≥3），保險用 evil。
  return { winnerCamp: 'evil', winReason: 'threeRed' };
}

// ---------------------------------------------------------------------------
// Role code
// ---------------------------------------------------------------------------

/**
 * 6 碼 roleCode `"701498"` 拆出能力角色座號。
 * 順序：刺 / 娜 / 德 / 奧 / 派 / 梅 = assassin / morgana / mordred / oberon / percival / merlin
 */
function parseRoleCode(code: string): RolesV2 {
  const trimmed = code.trim();
  if (trimmed.length !== 6) {
    throw new Error(`roleCode must be 6 chars (刺娜德奧派梅): ${code}`);
  }
  return {
    assassin: charToSeat(trimmed[0]),
    morgana: charToSeat(trimmed[1]),
    mordred: charToSeat(trimmed[2]),
    oberon: charToSeat(trimmed[3]),
    percival: charToSeat(trimmed[4]),
    merlin: charToSeat(trimmed[5]),
  };
}

// ---------------------------------------------------------------------------
// Player seats
// ---------------------------------------------------------------------------

/**
 * 「未知玩家」偽 UUID：當 Sheets 牌譜有座位但沒提供玩家名字時使用。
 * 同一個 ID 全局共用 — 代表「大部分玩家的總平均」aggregate 玩家
 * （Edward 2026-04-24 15:27 決策）。排行榜前端 filter 掉，但該局仍納入
 * 其他已知玩家的戰績統計。
 */
export const SHEETS_UNKNOWN_PLAYER_ID = 'sheets:unknown';

function buildPlayerSeats(
  playerNames: string[],
  activePlayerCount: number,
  playerNameToUid?: (name: string) => string | null,
): FixedTenStrings {
  const out: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    // 超過 activePlayerCount 的座位 → 空字串（不參與）
    if (i >= activePlayerCount) {
      out.push('');
      continue;
    }
    const name = (playerNames[i] ?? '').trim();
    if (!name) {
      // 位內空名字：Edward 2026-04-24 15:27 決策 — 用全局單一 unknown 偽 UUID。
      out.push(SHEETS_UNKNOWN_PLAYER_ID);
      continue;
    }
    const uid = playerNameToUid ? playerNameToUid(name) : null;
    out.push(uid && uid.trim() ? uid.trim() : `sheets:${name}`);
  }
  return out.slice(0, 10) as unknown as FixedTenStrings;
}

/**
 * 從牌譜 gameText 推導實際參與座位數：掃所有提議行的座位 token，
 * 取最大座號 = playerCount。這樣即使玩家名字欄全空，遊戲記錄仍可被解析。
 * 例：`"2458 6+"` → seats [2,4,5,6,8]，max=8。
 * 與 roleCode 的座位也取 max 以涵蓋未出現在提議中的能力角色。
 */
function derivePlayerCountFromGame(
  lines: string[],
  roles: RolesV2,
): number {
  let maxSeat = 0;
  for (const line of lines) {
    if (isQuestLine(line)) continue;
    if (isLadyLine(line)) {
      const m = /^([0-9])>([0-9])/.exec(line.trim());
      if (m) {
        try {
          maxSeat = Math.max(maxSeat, charToSeat(m[1]), charToSeat(m[2]));
        } catch {
          /* ignore */
        }
      }
      continue;
    }
    // 提議行：tokens[0] 是 teamSeats，其後是 anomalies
    const tokens = line.trim().split(/\s+/);
    if (tokens.length === 0) continue;
    try {
      for (const s of parseSeatToken(tokens[0])) {
        maxSeat = Math.max(maxSeat, s);
      }
      for (let i = 1; i < tokens.length; i += 1) {
        const anomalies = parseAnomalyToken(tokens[i]);
        for (const a of anomalies) {
          maxSeat = Math.max(maxSeat, a.seat);
        }
      }
    } catch {
      /* ignore malformed line */
    }
  }
  // roleCode 6 座位也納入 max（刺娜德奧派梅）
  for (const s of [
    roles.assassin,
    roles.morgana,
    roles.mordred,
    roles.oberon,
    roles.percival,
    roles.merlin,
  ]) {
    if (typeof s === 'number') maxSeat = Math.max(maxSeat, s);
  }
  return maxSeat;
}

// ---------------------------------------------------------------------------
// gameId fallback
// ---------------------------------------------------------------------------

function buildGameId(playedAtStr: string, gameNumInDay: number): string {
  // 2026/02/27 #16 → sheets-2026-02-27-16
  const dateSlug = playedAtStr.replace(/\//g, '-');
  return `sheets-${dateSlug}-${gameNumInDay}`;
}

function parsePlayedAt(playedAtStr: string): number {
  // 2026/02/27 → Unix ms at 00:00 +08 (Taipei)
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(playedAtStr.trim());
  if (!m) throw new Error(`Invalid playedAtStr: ${playedAtStr}`);
  const y = Number.parseInt(m[1], 10);
  const mo = Number.parseInt(m[2], 10);
  const d = Number.parseInt(m[3], 10);
  // +08 時區 → UTC 前一天 16:00。用 Date.UTC 直接算。
  return Date.UTC(y, mo - 1, d, -8, 0, 0);
}

// ---------------------------------------------------------------------------
// Lady actual/truthful derivation
// ---------------------------------------------------------------------------

/**
 * 依 targetSeat 查 roles + AVALON_CONFIG 推該座實際陣營。
 * Phase 2a 簡化：假設 merlin/percival 為好人；assassin/morgana/mordred/oberon 為壞人；
 * 其餘座位在 7-10 人局一律算好人（8 人局只有 3 個壞人角色 + oberon，其他為好人）。
 * Phase 2b 會接 `expandRolesForAllSeats`（GameStatsV2.ts 的 stub）做精確版。
 */
function deriveActualCamp(seat: number, roles: RolesV2): CampV2 {
  if (roles.assassin === seat) return 'evil';
  if (roles.morgana === seat) return 'evil';
  if (roles.mordred === seat) return 'evil';
  if (roles.oberon === seat) return 'evil';
  // merlin / percival / loyal
  return 'good';
}

// ---------------------------------------------------------------------------
// Line normalization
// ---------------------------------------------------------------------------

/**
 * 牌譜原文 → 正規化後的非空行。
 *
 * 1) Strip curly quotes (e.g. `136”` typo from Sheets auto-format).
 * 2) Replace period-as-separator with space (e.g. `"190.4+"` → `"190 4+"`)
 *    when the period sits between a seat digit and a +/- anomaly digit.
 * 3) Collapse lingering tabs/double-spaces.
 * 4) Truncate at assassination footer (lines starting with `刺客刺殺` / `刺殺對象` / `遊戲結果`,
 *    `1.` / `2.` / …  numbered player listings, or isolated 6-digit cfg
 *    that matches the roleCode value). These are metadata, not gameplay.
 * (Upper-case O/X are accepted by the quest/lady line matchers directly.)
 */
export function normalizeGameTextLines(gameText: string, roleCode: string): string[] {
  const rawLines = gameText.split(/\r?\n/);
  const lines: string[] = [];
  // 練習局的複製文字結尾是「刺殺對象: N」「遊戲結果: 三藍活」（站長 2026-12-02）；「刺殺」開頭已涵蓋前者。
  const footerStart = /^(?:刺客刺殺|刺殺|(?:遊戲)?結果\s*[:：])/;
  const numberedPlayerLine = /^[0-9]\s*[.．、]\s*\S/;
  const assassinCfgMatch = roleCode.trim();
  for (const raw of rawLines) {
    let line = raw.trim();
    if (line.length === 0) continue;
    if (footerStart.test(line)) break;
    if (numberedPlayerLine.test(line)) break;
    if (assassinCfgMatch.length === 6 && line === assassinCfgMatch) break;
    // strip curly quotes
    line = line.replace(/[“”‘’”“’‘]/g, '');
    // replace period separator between digit and digit-with-sign
    line = line.replace(/([0-9])\.([0-9])/g, '$1 $2');
    // collapse whitespace
    line = line.replace(/\s+/g, ' ').trim();
    if (line.length === 0) continue;
    lines.push(line);
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Main parser
// ---------------------------------------------------------------------------

export function parseSheetsGameCell(input: SheetsParseInput): GameRecordV2 {
  const {
    gameText,
    roleCode,
    playedAtStr,
    gameNumInDay,
    playerNames,
    playerNameToUid,
    gameId,
    assassinTargetRaw,
  } = input;

  const lines = normalizeGameTextLines(gameText, roleCode);

  const roles = parseRoleCode(roleCode);

  // Edward 2026-04-24 15:27：playerNames 可能部分/全部空；playerCount 改從牌譜
  // 資料（提議座位 + roleCode 座位）推導，而非從名字欄個數。名字空 → 走
  // `sheets:unknown` fallback aggregate 玩家（參與統計但不進排行榜）。
  const namedCount = playerNames.filter((n) => (n ?? '').trim().length > 0).length;
  const derivedCount = derivePlayerCountFromGame(lines, roles);
  const playerCount = Math.max(namedCount, derivedCount);
  if (playerCount < 5 || playerCount > 10) {
    throw new Error(`Invalid playerCount: ${playerCount} (must be 5..10; named=${namedCount}, derived=${derivedCount})`);
  }

  const missions: MissionV2[] = [];
  const ladyChain: LadyLinkV2[] = [];
  const questOutcomes: Array<'blue' | 'red'> = [];

  let currentRound: 1 | 2 | 3 | 4 | 5 = 1;
  let proposalInRound = 0;
  // 隊長依本場累計提議序號輪轉（見 leaderSeatForProposal）。2026-10-10 修正：
  // 舊版以 teamSeats[0] 當隊長是錯的（隊伍字串依座號排序，與隊長無關）。
  let globalProposalIndex = 0;

  for (const line of lines) {
    if (isQuestLine(line)) {
      // 任務結果 → 覆寫最後一次提議的 questResult + 記錄 round outcome + 進入下一回合
      const last = missions[missions.length - 1];
      if (!last || last.round !== currentRound) {
        // 舊資料偶見重複 quest 行或收尾多餘字元，安全做法是忽略，不炸整場。
        // 這發生在 5 局已結束後的尾端裝飾行（例：row 419 的多餘 "ooooo"）。
        continue;
      }
      const q = parseQuestLine(line, currentRound, playerCount);
      last.questResult = q;
      last.passed = true; // 任務有開牌 → 隊伍必通過
      questOutcomes.push(q.success ? 'blue' : 'red');

      // 前進下一回合
      currentRound = Math.min(5, currentRound + 1) as 1 | 2 | 3 | 4 | 5;
      proposalInRound = 0;
      continue;
    }

    if (isLadyLine(line)) {
      // 湖行通常出現在回合任務結果之後；round = 剛結束的回合 = currentRound - 1
      const ladyRound = Math.max(1, currentRound - 1);
      try {
        const core = parseLadyLine(line, ladyRound);
        const actual = deriveActualCamp(core.targetSeat, roles);
        ladyChain.push({
          ...core,
          actual,
          truthful: core.declaration === actual,
        });
      } catch {
        // 舊列偶有錯字；湖不可解析時跳過不炸整場。
      }
      continue;
    }

    // 不是任務結果也不是湖 → 提議行；舊列偶有錯字（多餘 token / 缺 +/-），
    // 不應整場 abort，改跳過該行。
    let parsed: ProposalLine | null = null;
    try {
      parsed = parseProposalLine(line);
    } catch {
      continue;
    }
    const { teamSeats, anomalies } = parsed;
    if (teamSeats.length === 0) continue;
    const { votes, approveCount, rejectCount } = buildVotes(
      teamSeats,
      anomalies,
      playerCount,
    );

    proposalInRound += 1;

    // 最後一個提議才 passed；之前的都是 rejected — 下方 quest line 處理時會覆寫 last.passed = true
    const passed = approveCount > rejectCount;

    const leaderSeat = leaderSeatForProposal(globalProposalIndex, playerCount);
    globalProposalIndex += 1;

    missions.push({
      round: currentRound,
      proposalIndex: Math.min(5, proposalInRound) as 1 | 2 | 3 | 4 | 5,
      leaderSeat,
      teamSeats,
      votes,
      passed,
      approveCount,
      rejectCount,
    });
  }

  // 修正 passed：每回合最後一個 mission = passed（任務已開牌），之前的 = 未通過
  // 但若某回合只有一個 mission，它就是直接通過的那個（也有可能是強制局 = proposalIndex 5）。
  const byRound = new Map<number, MissionV2[]>();
  for (const m of missions) {
    const arr = byRound.get(m.round) ?? [];
    arr.push(m);
    byRound.set(m.round, arr);
  }
  for (const arr of byRound.values()) {
    for (let i = 0; i < arr.length; i += 1) {
      if (i < arr.length - 1) {
        arr[i].passed = false; // 非最後一個 = 被否決
      } else {
        arr[i].passed = true;  // 最後一個 = 通過（因為有對應的任務結果）
      }
    }
  }

  const assassinTargetSeat = parseAssassinTargetRaw(assassinTargetRaw);
  const winnerInfo = deriveWinner(questOutcomes, assassinTargetSeat, roles);

  const playerSeats = buildPlayerSeats(playerNames, playerCount, playerNameToUid);

  const record: GameRecordV2 = {
    schemaVersion: 2,
    gameId: gameId ?? buildGameId(playedAtStr, gameNumInDay),
    playedAt: parsePlayedAt(playedAtStr),
    playerSeats,
    finalResult: {
      winnerCamp: winnerInfo.winnerCamp,
      winReason: winnerInfo.winReason,
      roles,
      ...(winnerInfo.assassinTargetSeat !== undefined && {
        assassinTargetSeat: winnerInfo.assassinTargetSeat,
      }),
      ...(winnerInfo.assassinCorrect !== undefined && {
        assassinCorrect: winnerInfo.assassinCorrect,
      }),
    },
    missions,
    ladyChain: ladyChain.length > 0 ? ladyChain : undefined,
  };

  return record;
}

// ---------------------------------------------------------------------------
// Named internal exports for focused unit tests
// ---------------------------------------------------------------------------

export const __internal = {
  charToSeat,
  parseSeatToken,
  parseAnomalyToken,
  parseProposalLine,
  parseLadyLine,
  parseQuestLine,
  parseRoleCode,
  buildVotes,
  deriveWinner,
  deriveActualCamp,
  buildPlayerSeats,
  derivePlayerCountFromGame,
  parsePlayedAt,
  isQuestLine,
  isLadyLine,
  parseAssassinTargetRaw,
  leaderSeatForProposal,
};
