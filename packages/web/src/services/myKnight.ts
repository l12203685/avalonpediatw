/**
 * 統一 AI騎士（B2）前端 API 服務與外部 AI 提示詞產生器。
 */

import { CHAT_MOOD_RANGES, DEFAULT_CHAT_MOOD, type ChatMoodConfig } from '@avalon/shared';
import type { PracticeGameSummary, PracticeTraceEntry, PracticeTracePayload } from './practice';
import { tx } from '../i18n/tx';
import { authHeaders } from './apiRequest';
import { SERVER_URL } from './serverUrl';

export type ClaimStatus = 'pending' | 'approved' | 'rejected';

export interface MyKnightClaim {
  id: string;
  playerId: string;
  knightId: string | null;
  note?: string;
  status: ClaimStatus;
  createdAt: string;
  reviewedAt?: string;
  reviewReason?: string;
}

export interface AdminKnightClaim extends MyKnightClaim {
  uid: string;
  displayName: string;
  reviewedBy?: string;
}

export interface KnobMeta {
  key: string;
  kind: 'number' | 'boolean';
  side: 'good' | 'evil' | 'assassin';
  min?: number;
  max?: number;
  defaultValue: number | boolean;
  zh: string;
  en: string;
  zhUp: string;
  zhDown: string;
}

export interface OfficialKnightOption {
  id: string;
  name: string;
  playerId: string;
  style: string;
}

export type ResidualActionKey = 'team' | 'vote' | 'quest' | 'lakeTarget' | 'lakeClaim' | 'assassinate';

export interface KnightAdjustPayload {
  schema: 1;
  note?: string;
  source?: string;
  overrides?: Record<string, number | boolean>;
  sides?: {
    good?: Record<string, number | boolean>;
    evil?: Record<string, number | boolean>;
  };
  roles?: Record<string, Record<string, number | boolean>>;
  residualOff?: ResidualActionKey[];
  /** 附加功能「發言狀態影響行為」（預設關；站長 2026-11-30）。 */
  chatMood?: ChatMoodConfig;
}

export interface MyKnightHistoryItem {
  id: string;
  at: string;
  source: string;
  note?: string;
  feedback?: string;
  summary: string;
  adjust: KnightAdjustPayload;
}

export interface Layer1ProfileSummary {
  id: string;
  name: string;
  style: string;
  fit: 'fitted' | 'none';
  hasResidual: boolean;
  overrides?: Record<string, number | boolean>;
  sides?: Record<string, Record<string, number | boolean>>;
  roles?: Record<string, Record<string, number | boolean>>;
}

/** 上一次「用我的練習局更新」的結果（只有數字和白話的改動）。 */
export interface MyKnightPracticeRun {
  ranAt: string;
  games: number;
  decisions: number;
  heldN: number;
  heldCurrent: number;
  heldNew: number;
  changed: boolean;
  changes: string[];
  note?: 'tooFewGames' | 'unavailable' | 'error';
}

/** 「用我的練習局訓練我的 AI騎士」的狀態（預設關）。 */
export interface MyKnightPracticeStatus {
  enabled: boolean;
  running: boolean;
  /** 下一次可以按「用我的練習局更新」的時間（ms）；null = 現在就可以。 */
  availableAt: number | null;
  minGames: number;
  layer: { sides?: Record<string, Record<string, number | boolean>>; roles?: Record<string, Record<string, number | boolean>> } | null;
  fittedAt: string | null;
  games: number | null;
  last: MyKnightPracticeRun | null;
}

export interface MyKnightData {
  playerId: string;
  knightId: string | null;
  displayName: string;
  layer1: Layer1ProfileSummary | null;
  adjust: KnightAdjustPayload;
  updatedAt: string;
  history: MyKnightHistoryItem[];
  /** 舊伺服器沒有這個欄位。 */
  practice?: MyKnightPracticeStatus;
  /** 個性化發言（站長 2026-12-09）；舊伺服器沒有這個欄位。 */
  lines?: KnightLinesPayload;
  /** 頭貼（沒設或舊伺服器 = null／沒有欄位）；`v` 是版本（更新時間），拿來組圖片網址。 */
  avatar?: { v: string } | null;
}

export type KnightLineSlot = 'greet' | 'questSuccess' | 'questFail' | 'win' | 'lose';
export type KnightLinesPayload = Partial<Record<KnightLineSlot, string[]>>;

/** 發言設定的規則（伺服器給，舊伺服器沒有 → 用預設）。 */
export interface KnightLineRules {
  slots: Array<{ id: KnightLineSlot; label: string }>;
  perSlotMax: number;
  maxChars: number;
  avatarSize: number;
}

export interface FidelityMetricCell {
  n?: number;
  D: number | null;
  K: number | null;
  V2: number | null;
}

export interface FidelitySplitMetrics {
  overall?: FidelityMetricCell;
  quest?: FidelityMetricCell;
  teamTop1?: FidelityMetricCell;
  vote?: FidelityMetricCell;
  lakeTarget?: FidelityMetricCell;
  lakeClaimRed?: FidelityMetricCell;
  abnormalF1?: {
    red?: FidelityMetricCell;
    blue?: FidelityMetricCell;
  };
  percivalTrustRound?: FidelityMetricCell;
  merlinRateGap?: FidelityMetricCell;
}

export interface FidelitySummary {
  knight: string;
  generatedAt: string | null;
  method: string | null;
  time: FidelitySplitMetrics | null;
  half: FidelitySplitMetrics | null;
}

export interface MyKnightResponse {
  user: {
    uid: string;
    displayName: string;
    isAdmin: boolean;
  };
  claims: MyKnightClaim[];
  knight: MyKnightData | null;
  lineRules?: KnightLineRules;
  fidelity: FidelitySummary | null;
  knobs: KnobMeta[];
  residualActions: ResidualActionKey[];
  officialKnights: OfficialKnightOption[];
}

export interface ValidateAdjustResponse {
  ok: boolean;
  errors: string[];
  warnings: string[];
  adjust: KnightAdjustPayload | null;
  diffSummary: string | null;
}

export class KnightApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'KnightApiError';
  }
}

async function knightFetch<T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${SERVER_URL}${path}`, {
    ...init,
    headers: {
      ...authHeaders(token),
      ...(init.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string } & T;
  if (!res.ok) {
    throw new KnightApiError(body.error || `API ${res.status}`, res.status, body.code);
  }
  return body;
}

export function fetchMyKnight(token: string): Promise<MyKnightResponse> {
  return knightFetch<MyKnightResponse>('/api/knights/me', token);
}

export function submitKnightClaim(
  token: string,
  playerId: string,
  note?: string,
): Promise<{ claim: MyKnightClaim }> {
  return knightFetch<{ claim: MyKnightClaim }>('/api/knights/claim', token, {
    method: 'POST',
    body: JSON.stringify({ playerId, ...(note?.trim() ? { note: note.trim() } : {}) }),
  });
}

export function validateKnightAdjust(
  token: string,
  adjust: unknown,
): Promise<ValidateAdjustResponse> {
  return knightFetch<ValidateAdjustResponse>('/api/knights/me/adjust/validate', token, {
    method: 'POST',
    body: JSON.stringify({ adjust }),
  });
}

export function saveKnightAdjust(
  token: string,
  adjust: KnightAdjustPayload,
  feedback?: string,
  source = 'web',
): Promise<{ ok: true; warnings: string[]; adjust: KnightAdjustPayload; updatedAt: string; history: MyKnightHistoryItem[] }> {
  return knightFetch('/api/knights/me/adjust', token, {
    method: 'PUT',
    body: JSON.stringify({
      adjust,
      ...(feedback?.trim() ? { feedback: feedback.trim() } : {}),
      source,
    }),
  });
}

/** 打開／關掉「用我的練習局訓練我的 AI騎士」（關掉＝清掉已經學到的練習層）。 */
export function setKnightPractice(token: string, enabled: boolean): Promise<{ ok: true; practice: MyKnightPracticeStatus }> {
  return knightFetch('/api/knights/me/practice', token, { method: 'PUT', body: JSON.stringify({ enabled }) });
}

/** 「用我的練習局更新」（伺服器背景跑；之後重新讀 /me 看結果）。 */
export function startKnightPracticeRefit(token: string): Promise<{ ok: true; practice: MyKnightPracticeStatus }> {
  return knightFetch('/api/knights/me/practice/refit', token, { method: 'POST', body: '{}' });
}

/** 存自己騎士的個性化發言（整份取代；全空 = 清掉）。 */
export function saveKnightLines(token: string, lines: KnightLinesPayload): Promise<{ ok: true; lines: KnightLinesPayload; updatedAt: string }> {
  return knightFetch('/api/knights/me/lines', token, { method: 'PUT', body: JSON.stringify({ lines }) });
}

/** 上傳自己騎士的頭貼（128×128 JPEG 的 base64）。 */
export function uploadKnightAvatar(token: string, imageBase64: string): Promise<{ ok: true; avatar: { v: string } }> {
  return knightFetch('/api/knights/me/avatar', token, { method: 'PUT', body: JSON.stringify({ image: imageBase64 }) });
}

export function removeKnightAvatar(token: string): Promise<{ ok: true; avatar: null }> {
  return knightFetch('/api/knights/me/avatar', token, { method: 'DELETE' });
}

export function fetchAdminKnightClaims(token: string): Promise<{ claims: AdminKnightClaim[] }> {
  return knightFetch<{ claims: AdminKnightClaim[] }>('/api/knights/admin/claims', token);
}

/** 站長撤銷一筆已核准的認領（騎士解除綁定、調整清掉；站長 2026-12-12 直接核准以後有人反應時用）。 */
export function revokeAdminKnightClaim(
  token: string,
  claimId: string,
  reason?: string,
): Promise<{ claim: AdminKnightClaim }> {
  return knightFetch<{ claim: AdminKnightClaim }>(
    `/api/knights/admin/claims/${encodeURIComponent(claimId)}/revoke`,
    token,
    { method: 'POST', body: JSON.stringify(reason?.trim() ? { reason: reason.trim() } : {}) },
  );
}

export function reviewAdminKnightClaim(
  token: string,
  claimId: string,
  decision: 'approved' | 'rejected',
  reason?: string,
): Promise<{ claim: AdminKnightClaim }> {
  return knightFetch<{ claim: AdminKnightClaim }>(
    `/api/knights/admin/claims/${encodeURIComponent(claimId)}/review`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({ decision, ...(reason?.trim() ? { reason: reason.trim() } : {}) }),
    },
  );
}

/** 從外部 AI 回覆中抽出 JSON 區塊（支援 ```json ... ``` 或純 JSON）。 */
export function extractJsonFromAiReply(raw: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: tx('請先貼上 AI 產生的 JSON') };
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fence ? fence[1].trim() : trimmed;
  try {
    return { ok: true, value: JSON.parse(candidate) };
  } catch (err) {
    return {
      ok: false,
      error: tx`JSON 格式無法解析：${err instanceof Error ? err.message : tx('語法錯誤')}`,
    };
  }
}

export const RESIDUAL_ACTION_LABELS: Record<ResidualActionKey, string> = {
  get team() { return tx('派隊'); },
  get vote() { return tx('投票'); },
  get quest() { return tx('任務牌'); },
  get lakeTarget() { return tx('查驗對象'); },
  get lakeClaim() { return tx('報湖宣告'); },
  get assassinate() { return tx('刺殺'); },
};

/** 產生「用你自己的 AI 調整」可複製提示詞。 */
/* 不翻：整份是貼給 AI 看的提示詞，開關說明也是伺服器給的中文 */
export function buildExternalAiPrompt(params: {
  knight: MyKnightData;
  fidelity: FidelitySummary | null;
  knobs: KnobMeta[];
  userGoal: string;
  gameLink: string;
}): string {
  const { knight, fidelity, knobs, userGoal, gameLink } = params;
  const knobLines = knobs.map((k) => {
    const range = k.kind === 'number' ? `數字 ${k.min}~${k.max}` : '布林 true/false';
    return `- ${k.key}（${k.side}，${range}，預設 ${String(k.defaultValue)}）：${k.zh} 調高/開：${k.zhUp} 調低/關：${k.zhDown}`;
  });

  const fidelityLines: string[] = [];
  const t = fidelity?.time;
  if (t) {
    const fmt = (label: string, cell?: FidelityMetricCell): void => {
      if (!cell || cell.V2 === null) return;
      const d = cell.D !== null ? `${(cell.D * 100).toFixed(1)}%` : '—';
      const v2 = `${(cell.V2 * 100).toFixed(1)}%`;
      fidelityLines.push(`- ${label}（n=${cell.n ?? 0}）：百科AI ${d} → 我的騎士 v2 ${v2}`);
    };
    fmt('整體', t.overall);
    fmt('投票', t.vote);
    fmt('任務牌', t.quest);
    fmt('派隊 Top1', t.teamTop1);
    fmt('查驗對象', t.lakeTarget);
    fmt('紅方報湖', t.lakeClaimRed);
    fmt('紅方非常規票 F1', t.abnormalF1?.red);
    fmt('藍方非常規票 F1', t.abnormalF1?.blue);
    fmt('派西信任回合', t.percivalTrustRound);
    fmt('梅林差距（越低越像）', t.merlinRateGap);
  }

  const sections = [
    `請幫我調整阿瓦隆百科「統一 AI騎士」的第 2 層設定（adjust JSON），讓它更像我的打法。`,
    ``,
    `## 我的資訊`,
    `- 玩家 ID：${knight.playerId}`,
    `- 騎士名稱：${knight.displayName}`,
    `- 我想要的調整方向：${userGoal.trim() || '（請根據下面的資料與開關表提出保守、具體的調整建議）'}`,
    ...(gameLink.trim() ? [`- 參考公開牌局連結：${gameLink.trim()}`] : []),
    ``,
    `## 目前第 1 層（牌譜擬合 profile）`,
    '```json',
    JSON.stringify(knight.layer1 ?? { fit: 'none', note: '尚無牌譜，使用預設百科AI 引擎' }, null, 2),
    '```',
    ``,
    `## 目前第 2 層（adjust）`,
    '```json',
    JSON.stringify(knight.adjust, null, 2),
    '```',
    ...(fidelityLines.length > 0 ? ['', '## 逐動作精準度（時間切分測試）', ...fidelityLines] : []),
    ``,
    `## 允許使用的白名單開關（只能用這些 key）`,
    ...knobLines,
    ``,
    `## 可選 residualOff 動作（停用殘差層、改純照第 1+2 層開關）`,
    `- 可填陣列元素：team, vote, quest, lakeTarget, lakeClaim, assassinate`,
    ``,
    `## 附加功能：發言狀態影響行為（chatMood，選填，預設關）`,
    `有些人被罵、被誇會影響打法，有些人完全不會。只有我說我會受影響時才開；不確定就不要寫 chatMood。`,
    `- enabled：true／false（開關）`,
    `- sensitivity：${CHAT_MOOD_RANGES.sensitivity.min}~${CHAT_MOOD_RANGES.sensitivity.max}，0 = 完全不受影響（預設 ${DEFAULT_CHAT_MOOD.sensitivity}）`,
    `- direction：hurt（被罵打得差、被鼓勵打得好）、motivate（被罵反而認真）、complacent（被誇會飄、打得隨便）`,
    `- threshold：${CHAT_MOOD_RANGES.threshold.min}~${CHAT_MOOD_RANGES.threshold.max}，抗壓門檻：累積幾句針對它的話才開始受影響（預設 ${DEFAULT_CHAT_MOOD.threshold}）`,
    `- recovery：${CHAT_MOOD_RANGES.recovery.min}~${CHAT_MOOD_RANGES.recovery.max}，每進到下一個任務心情退回平常的比例（預設 ${DEFAULT_CHAT_MOOD.recovery}）`,
    `- aspects：陣列，可多選 execution（出手準度）、reasoning（記仇罵它的人、信任誇它的人）、logic（壓力大時改用簡單判斷）、risk（冒險程度）`,
    `- risk：${CHAT_MOOD_RANGES.risk.min}~${CHAT_MOOD_RANGES.risk.max}，aspects 有 risk 時才用；正 = 心情亂時比較敢，負 = 比較縮`,
    `- chatReaction：true／false，心情變了在聊天室回一句短的（預設 false）`,
    `（不管怎麼設，藍方任務一定出成功、湖中照實說等硬規則都不會變；沒有聊天的局完全不受影響。）`,
    ``,
    `## 嚴格規則`,
    `1. 只能輸出白名單內的開關與允許範圍內的數值／布林值，不可新增其他欄位（chatMood 只能用上面列的欄位）。`,
    `2. 不要寫任何程式碼，不要在 note 裡放網址或 @ 標記，也不要放入任何其他玩家的資料。`,
    `3. 請先用 2~4 句白話說明你調整了什麼、為什麼這樣調，再給我一個可直接貼回網站的 JSON 區塊：`,
    '```json',
    JSON.stringify({
      schema: 1,
      note: '簡短白話說明這次調整（最多 300 字）',
      overrides: {},
      sides: { good: {}, evil: {} },
      roles: {},
      residualOff: [],
    }, null, 2),
    '```',
  ];

  return sections.join('\n');
}

// ── 讓我的 AI 打 10 局（伺服器 services/myKnightSelfGames.ts） ─────────────

/**
 * 玩家對騎士一步的回饋：`unlike` = 按「改」寫的「我不會這樣」；`like` = 像我（撤回改動時存；按「這局看完了」時沒回饋的步補存 `implicit`）。
 * 沒有這筆的步一樣當「像我」。
 */
export type SelfReviewMark =
  | { verdict: 'unlike'; note: string; at: number }
  | { verdict: 'like'; at: number; implicit?: true };

/** 先看這局的哪一列（伺服器 practice/myKnightFocus.ts）：派隊 = 第 round 輪第 attempt 次；湖 = 第 round 輪任務後的湖。 */
export type MyKnightFocusSpot = { kind: 'proposal'; round: number; attempt: number } | { kind: 'lake'; round: number };

/** 這局的 spot（一批 10 局 = 忠臣、派西 × 2-5＋湖、1-5、兩紅後 3-5、藍紅紅／紅藍紅 第四局）與「先看這裡」的列。 */
export interface MyKnightFocus {
  scenario: string;
  role: 'loyal' | 'percival';
  label: string;
  spots: MyKnightFocusSpot[];
}

/** 玩家改的動作（座位 1–10；跟伺服器的完整動作紀錄同一種寫法）。 */
export interface MyKnightPlayerAction {
  kind: PracticeTraceEntry['kind'];
  team?: number[];
  vote?: boolean;
  card?: 'success' | 'fail';
  target?: number;
  claim?: 'good' | 'evil' | null;
}

type Scoresheet = NonNullable<PracticeTracePayload['scoresheet']>;

/** 一條世界線（根局或分支）的牌譜與騎士步驟。 */
export interface MyKnightLineView {
  winner: 'good' | 'evil' | null;
  endReason?: string;
  voteHistory: Scoresheet['voteHistory'];
  questHistory: Scoresheet['questHistory'];
  ladyOfTheLakeHistory: Scoresheet['ladyOfTheLakeHistory'];
  assassinTargetSeat?: number;
  entries: PracticeTraceEntry[];
}

/**
 * 樹狀 if 世界線的一個分支：從 `parent`（0 = 根局）那條線上騎士的 `fromEntryId` 那一步改成 `playerAction`，同一副牌、同樣的 AI 接著打完。
 * 分支要打完、按過「看完了」才算看完；分歧點之後騎士的步驟可以改（`reviews` 的鍵是 `e{entry id}`）。
 */
export interface MyKnightBranchView {
  id: number;
  parent: number;
  depth: number;
  fromEntryId: number;
  fromDecision: number;
  playerAction: MyKnightPlayerAction;
  note?: string;
  createdAt: number;
  line: MyKnightLineView;
  reviews: Record<string, SelfReviewMark>;
  viewedAt?: number;
  /** 這條分支先看哪幾列（照分支自己的牌譜對過；沒再打到 spot 就沒有）。 */
  focus?: MyKnightFocus;
}

/** 「改」順便給動作時，分支的結果（見伺服器 `MyKnightBranchOutcome`）。 */
export type MyKnightBranchOutcome = 'queued' | 'same' | 'limit' | 'depth' | 'duplicate' | 'queue_full';

/** 列表上的一局（「我的 AI 打的局」）。 */
export interface MyKnightSelfGameSummary extends PracticeGameSummary {
  source?: 'myKnightSelf';
  myKnight?: {
    batchId: string;
    batchStartedAt: number;
    index: number;
    batchSize: number;
    knightName: string;
    /** 要按「看完了」的世界線數（根局＋分支）、還沒按的、改過的步數。 */
    lines: number;
    unviewed: number;
    changed: number;
    focus?: MyKnightFocus;
  };
}

export interface MyKnightGateGame {
  gameId: string;
  index: number;
  unviewed: number;
}

export interface MyKnightSelfStatus {
  eligible: boolean;
  code?: 'not_approved' | 'no_knight' | 'unavailable';
  reason?: string;
  trained: boolean;
  knightName: string | null;
  batchSize: number;
  keep: number;
  state: 'idle' | 'queued' | 'running';
  queuePosition?: number;
  progress?: { done: number; total: number; waitingMemory: boolean };
  /** 最新一批還沒看完的：幾條世界線（根局＋分支）、哪幾局；這一批存下來幾局（`played`）、一批應該幾局（`batchSize`）。 */
  gate: { batchId: string | null; pending: number; games: MyKnightGateGame[]; played?: number; batchSize?: number };
  /** 排隊中或正在打的 if 世界線分支數。 */
  branchesRunning?: number;
  canStart: boolean;
  lastNote?: 'memory' | 'error' | 'unavailable' | 'skipped';
  games: MyKnightSelfGameSummary[];
}

export interface MyKnightSelfGameView {
  trace: PracticeTracePayload;
  myKnight: {
    batchId: string;
    index: number;
    batchSize: number;
    knightName: string;
    knightSeat: number;
    /** 樹狀 if 世界線的分支。 */
    branches: MyKnightBranchView[];
    /** 每局最多幾個分支、最多幾層。 */
    limits: { maxBranches: number; maxDepth: number };
    /** 還在排隊或打的分支。 */
    branchJobs: Array<{ parent: number; fromEntryId: number; state: 'queued' | 'running' }>;
    /** 上一個分支沒打成的原因。 */
    branchNote?: 'invalid' | 'memory' | 'error' | 'limit';
    /** 回饋（沒有的步 = 預設「像我」）。 */
    reviews: Record<string, SelfReviewMark>;
    /** 根局先看哪幾列。 */
    focus?: MyKnightFocus;
    /** 「這局看完了」的時間。 */
    viewedAt?: number;
    /** 這局還沒看完的世界線數（根局＋分支）。 */
    unviewed: number;
  };
}

export interface MyKnightReviewResponse {
  ok: true;
  key: string;
  /** 撤回 = `{ verdict: 'like' }`（舊伺服器回 null）。 */
  mark: SelfReviewMark | null;
  changed: number;
  /** null = 撤回不寫回報；false = 練習回報目前寫不了（改動照樣存了）。 */
  reportSaved: boolean | null;
  /** 有給動作時：分支排進去了沒（沒排進去照樣記了「我不會這樣」）。 */
  branch?: MyKnightBranchOutcome;
}

export interface MyKnightViewedResponse {
  ok: true;
  line: string;
  viewedAt: number;
  unviewed: number;
  /** 這條世界線存好的回饋（沒回饋的步都補成「像我」）。 */
  reviews?: Record<string, SelfReviewMark>;
  implicitLikes?: number;
}

export function fetchMyKnightSelfStatus(token: string): Promise<MyKnightSelfStatus> {
  return knightFetch<MyKnightSelfStatus>('/api/knights/me/self-games', token);
}

export function startMyKnightSelfGames(token: string): Promise<{ ok: true; status: MyKnightSelfStatus }> {
  return knightFetch('/api/knights/me/self-games', token, { method: 'POST', body: '{}' });
}

export function fetchMyKnightSelfGame(token: string, gameId: string): Promise<MyKnightSelfGameView> {
  return knightFetch<MyKnightSelfGameView>(`/api/knights/me/self-games/${encodeURIComponent(gameId)}`, token);
}

export function reviewMyKnightSelfItem(
  token: string,
  gameId: string,
  body: { branch?: number; id: number; verdict: 'like' | 'unlike'; note?: string; action?: MyKnightPlayerAction },
): Promise<MyKnightReviewResponse> {
  return knightFetch<MyKnightReviewResponse>(`/api/knights/me/self-games/${encodeURIComponent(gameId)}/review`, token, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** 「這局看完了」（`branch` 沒給 = 根局）。 */
export function markMyKnightSelfViewed(token: string, gameId: string, branch?: number): Promise<MyKnightViewedResponse> {
  return knightFetch<MyKnightViewedResponse>(`/api/knights/me/self-games/${encodeURIComponent(gameId)}/viewed`, token, {
    method: 'POST',
    body: JSON.stringify(branch ? { branch } : {}),
  });
}

// ── 本人練習局對照（伺服器 services/myKnightOwnPractice.ts） ─────────────────

/** 一個決策點：我實際的動作、我的 AI騎士 在同一個局面會怎麼做與理由。 */
export interface OwnCompareItem {
  id: number;
  kind: PracticeTraceEntry['kind'];
  round: number;
  attempt: number;
  human: string;
  ai: string;
  same: boolean;
  reason: string;
  rule?: string;
  knowledge?: string;
  suspectsLabel?: string;
  suspects?: PracticeTraceEntry['suspects'];
}

/** 我對一個不一樣的決策點的判斷。 */
export interface OwnCompareMark {
  verdict: 'ai_right' | 'me_right';
  note?: string;
  at: number;
}

export interface OwnCompareInfo {
  knightId: string;
  knightName: string;
  at: number;
  items: OwnCompareItem[];
  marks: Record<string, OwnCompareMark>;
}

export type OwnCompareJob = { state: 'queued' | 'running'; queuePosition?: number };
export type OwnCompareNote = 'invalid' | 'memory' | 'error';

export interface OwnPracticeListItem {
  gameId: string;
  endedAt: number;
  winner: 'good' | 'evil' | null;
  humanSeat: number;
  humanRole: string | null;
  decisionCount: number;
  duo?: boolean;
  ownCompare?: { knightName: string; at: number; total: number; different: number; marked: number };
  job?: OwnCompareJob;
  note?: OwnCompareNote;
}

export interface OwnPracticeList {
  eligible: boolean;
  code?: 'not_approved' | 'no_knight' | 'unavailable';
  reason?: string;
  knightName: string | null;
  games: OwnPracticeListItem[];
}

/** 這局的座位與派票紀錄（舊版伺服器沒有）。 */
export type OwnPracticeSheet = { seats: PracticeTracePayload['seats'] } & NonNullable<PracticeTracePayload['scoresheet']>;

export interface OwnCompareView {
  gameId: string;
  endedAt: number;
  winner: 'good' | 'evil' | null;
  humanSeat: number;
  humanRole: string | null;
  ownCompare: OwnCompareInfo | null;
  job?: OwnCompareJob;
  note?: OwnCompareNote;
  sheet?: OwnPracticeSheet;
}

export interface OwnCompareMarkResponse {
  ok: true;
  id: number;
  /** null = 撤回。 */
  mark: OwnCompareMark | null;
  marked: number;
  /** null = 撤回不寫回報；false = 練習回報目前寫不了（標記照樣存了）。 */
  reportSaved: boolean | null;
}

export function fetchOwnPractice(token: string): Promise<OwnPracticeList> {
  return knightFetch<OwnPracticeList>('/api/knights/me/own-practice', token);
}

export function startOwnCompare(token: string, gameId: string): Promise<{ ok: true; state: 'queued' | 'running' }> {
  return knightFetch(`/api/knights/me/own-practice/${encodeURIComponent(gameId)}/compare`, token, { method: 'POST', body: '{}' });
}

export function fetchOwnCompare(token: string, gameId: string): Promise<OwnCompareView> {
  return knightFetch<OwnCompareView>(`/api/knights/me/own-practice/${encodeURIComponent(gameId)}`, token);
}

export function markOwnCompare(
  token: string,
  gameId: string,
  /** `rev` = 畫面上那一份對照的時間（`ownCompare.at`）：伺服器那邊重新對照過就不標。 */
  body: { id: number; verdict: 'ai_right' | 'me_right' | 'clear'; note?: string; rev?: number },
): Promise<OwnCompareMarkResponse> {
  return knightFetch<OwnCompareMarkResponse>(`/api/knights/me/own-practice/${encodeURIComponent(gameId)}/mark`, token, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
