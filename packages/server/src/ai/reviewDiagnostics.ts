/**
 * reviewDiagnostics — 關鍵一手勝率落差診斷 → 直連百科＋模擬瓦重練（純函式、唯讀）。
 *
 * 定位：阿瓦隆界 Chess.com 覆盤閉環引擎。
 * 不改任何 AI 決策行為、不讀檔、不連網，只將對局事件與勝率落差投影為：
 *   1. Top 關鍵失誤排序（依嚴重度 blunder > mistake > inaccuracy 與勝率落差）
 *   2. 繁體中文白話診斷與具體修正建議（座位一律 1家–9家／0家，角色一律用「忠臣」）
 *   3. 對應百科連結（#wiki=wiki-NNN，皆為 wiki_data.json 真實條目）
 *   4. 一鍵重練模擬瓦指令（對齊 LINE 與 Discord 真實指令語法）
 */
import type { Role } from '@avalon/shared';

export type ReviewPhase = 'team_select' | 'team_vote' | 'quest_card' | 'lake' | 'assassination';

export type DiagnosticSeverity = 'blunder' | 'mistake' | 'inaccuracy';

export type ReviewMistakeTag =
  | 'iron_logic_breach'
  | 'red_match_point_no_fail'
  | 'lake_mischeck_or_expose'
  | 'r1_5_merlin_leak'
  | 'unjustified_copy_propose'
  | 'blue_must_pass_no_approve'
  | 'reckless_outer_white'
  | 'percival_misread'
  | 'assassination_miss'
  | 'general_blunder';

/** 對齊 ObserverRules.ts 的表壞認定規則代碼（不直接 import AI 決策樹，保持零耦合）。 */
export type ObserverRuleCode =
  | 'OBS-T'
  | 'OBS-K'
  | 'OBS-PR'
  | 'OBS-V'
  | 'OBS-KV'
  | 'OBS-P3'
  | 'OBS-L1'
  | 'OBS-LR'
  | 'OBS-LG';

export interface ReviewEventInput {
  id?: string;
  /** 第幾局（1–5）。 */
  round: number;
  /** 該局第幾次提議（1–5；湖中與刺殺可省略）。 */
  attempt?: number;
  phase: ReviewPhase;
  /** 行動玩家座位（1–10；10 號格式化為 0家）。 */
  seat: number;
  role?: Role;
  team?: 'good' | 'evil';
  /** 提議或投票對應的隊伍座位（1–10）。 */
  proposedTeam?: readonly number[];
  /** 湖中檢驗或刺殺目標座位（1–10）。 */
  targetSeat?: number;
  /** 第幾次使用湖中女神（1–3）。 */
  lakeIndex?: number;
  /** 湖中前一局的失敗牌張數（0／1／2），用於對應 `/模擬 湖0`～`/模擬 湖2`。 */
  prevQuestFails?: number;
  /** 行動前該行動玩家所屬陣營的勝率（0–1）。 */
  winRateBefore?: number;
  /** 行動後該行動玩家所屬陣營的勝率（0–1）。 */
  winRateAfter?: number;
  /** 該行動造成的陣營勝率變化（負值代表勝率下滑，例如 -0.24 代表下滑 24%）。 */
  deltaWinRate?: number;
  /** 正式結算牌譜的出牌與任務狀態；估計勝率或玩家陣營不能替代。 */
  questEvidence?: Readonly<{
    card: 'success' | 'fail';
    failedQuestsBefore: number;
    failCardsRecorded: number;
    failCardsRequired: 1 | 2;
  }>;
  /** 顯式標記的關鍵失誤類型。 */
  mistakeTag?: ReviewMistakeTag;
  /** 若由 ObserverRules 偵測到表壞違規，可直接傳入規則代碼。 */
  observerRule?: ObserverRuleCode;
  /** 額外局面上下文補充（選填，將附在白話診斷後）。 */
  detail?: string;
}

export interface ReviewDiagnosticsInput {
  /** 對局代碼（Crockford base32，例如 K7Q2M）；提供時優先產生同局重練指令。 */
  gameId?: string;
  events: readonly ReviewEventInput[];
  /** 最多回傳幾筆關鍵手（預設 3）。 */
  maxMoments?: number;
  /** 未帶顯式失誤標記時，納入診斷的最低勝率落差（預設 0.05 = 5%）。 */
  minWinRateDrop?: number;
  /** 只診斷指定座位的行動（1–10；選填）。 */
  focusSeat?: number;
}

export interface DiagnosticWikiRef {
  id: string;
  title: string;
  hash: `#wiki=${string}`;
}

export interface SimulationDrillCommand {
  /** LINE 聊天室直接貼上的模擬瓦指令。 */
  line: string;
  /** Discord 斜線指令格式（對齊 docs/SIMULATION_QUICK.md）。 */
  discord: string;
  /** 前端按鈕或卡片的中文重練提示。 */
  label: string;
  /** 若主指令指向原局號，額外提供通用同題型練習指令。 */
  genericLine?: string;
  genericDiscord?: string;
}

export interface DiagnosedReviewMoment {
  rank: number;
  eventId?: string;
  round: number;
  attempt?: number;
  stageLabel: string;
  phase: ReviewPhase;
  seat: number;
  seatLabel: string;
  role?: Role;
  roleLabel?: string;
  mistakeTag: ReviewMistakeTag;
  mistakeLabel: string;
  severity: DiagnosticSeverity;
  severityLabel: string;
  deltaWinRate: number;
  winRateDropPct: number;
  diagnosis: string;
  actionableTip: string;
  wiki: DiagnosticWikiRef;
  relatedWikis: readonly DiagnosticWikiRef[];
  drill: SimulationDrillCommand;
}

export interface ReviewDiagnosticsResult {
  moments: readonly DiagnosedReviewMoment[];
  summary: string;
  counts: {
    blunder: number;
    mistake: number;
    inaccuracy: number;
  };
  evaluatedCount: number;
}

// ── 術語與常數對齊（與 explain.ts / commands.ts / wiki_data.json 同步） ──

const ROLE_ZH: Readonly<Record<Role, string>> = {
  merlin: '梅林',
  percival: '派西維爾',
  loyal: '忠臣',
  assassin: '刺客',
  morgana: '莫甘娜',
  mordred: '莫德雷德',
  oberon: '奧伯倫',
  minion: '爪牙',
};

const ROLE_SIM_LINE: Readonly<Record<Role, string>> = {
  merlin: '梅林',
  percival: '派西',
  loyal: '忠臣',
  assassin: '刺客',
  morgana: '莫甘娜',
  mordred: '莫德雷德',
  oberon: '奧伯倫',
  minion: '紅',
};

const ROLE_SIM_DISCORD: Readonly<Record<Role, string>> = {
  merlin: '梅林',
  percival: '派西維爾',
  loyal: '忠臣',
  assassin: '刺客',
  morgana: '莫甘娜',
  mordred: '莫德雷德',
  oberon: '奧伯倫',
  minion: '紅',
};

const SEVERITY_LABEL: Readonly<Record<DiagnosticSeverity, string>> = {
  blunder: '嚴重失誤',
  mistake: '明顯失誤',
  inaccuracy: '瑕疵',
};

const SEVERITY_RANK: Readonly<Record<DiagnosticSeverity, number>> = {
  blunder: 3,
  mistake: 2,
  inaccuracy: 1,
};

const WIKI_CATALOG = {
  'wiki-66': { id: 'wiki-66', title: '邏輯與經驗 - 本站標記、鐵邏輯、正邏輯與反邏輯', hash: '#wiki=wiki-66' },
  'wiki-90': { id: 'wiki-90', title: '常見錯誤 - 派票、黑白球、湖中、觀念與品格', hash: '#wiki=wiki-90' },
  'wiki-177': { id: 'wiki-177', title: '紅方基礎原則 - 出失敗、位階法、派隊友與常見破綻', hash: '#wiki=wiki-177' },
  'wiki-207': { id: 'wiki-207', title: '聽牌與決勝局', hash: '#wiki=wiki-207' },
  'wiki-147': { id: 'wiki-147', title: '湖中女神 - 規則、湖誰、怎麼讀與各比分的湖法', hash: '#wiki=wiki-147' },
  'wiki-175': { id: 'wiki-175', title: '角色玩法 - 梅林', hash: '#wiki=wiki-175' },
  'wiki-205': { id: 'wiki-205', title: '開局與派票位置 - 從 1-1 到 2-5（含開藍後三加一還是拆車）', hash: '#wiki=wiki-205' },
  'wiki-206': { id: 'wiki-206', title: '尾家 - 強制局的派法與控尾、洗尾、保尾', hash: '#wiki=wiki-206' },
  'wiki-24': { id: 'wiki-24', title: '解讀前人派票 - 延伸、修正、尊重、分類與有意識的派票', hash: '#wiki=wiki-24' },
  'wiki-222': { id: 'wiki-222', title: '跟風與資訊瀑布 - 照派不是新的證據', hash: '#wiki=wiki-222' },
  'wiki-148': { id: 'wiki-148', title: '黑白球投票 - 正常票、異常票與內黑', hash: '#wiki=wiki-148' },
  'wiki-38': { id: 'wiki-38', title: '外白 - 為什麼不該亂開、什麼時候值得開', hash: '#wiki=wiki-38' },
  'wiki-176': { id: 'wiki-176', title: '角色玩法 - 派西維爾', hash: '#wiki=wiki-176' },
  'wiki-12': { id: 'wiki-12', title: '刺客 - 如何找出梅林', hash: '#wiki=wiki-12' },
  'wiki-223': { id: 'wiki-223', title: '派隊就是說話 - 合作溝通、讓隊友讀懂、刺客也在聽', hash: '#wiki=wiki-223' },
  'wiki-25': { id: 'wiki-25', title: '角色玩法 - 亞瑟的忠臣', hash: '#wiki=wiki-25' },
} as const satisfies Record<string, DiagnosticWikiRef>;

type WikiKey = keyof typeof WIKI_CATALOG;

interface MistakeMeta {
  label: string;
  primaryWiki: WikiKey;
  relatedWikis: readonly WikiKey[];
  /** 沒有顯式勝率落差或落差偏小時的保底嚴重度。 */
  floorSeverity: DiagnosticSeverity;
  /** 達到此勝率落差即升級為 blunder（預設 0.20）。 */
  blunderThreshold: number;
  tip: string;
}

const MISTAKE_META: Readonly<Record<ReviewMistakeTag, MistakeMeta>> = {
  iron_logic_breach: {
    label: '鐵邏輯違規',
    primaryWiki: 'wiki-66',
    relatedWikis: ['wiki-90'],
    floorSeverity: 'mistake',
    blunderThreshold: 0.12,
    tip: '先從公開任務失敗張數與湖中結果推出必敗集合，切勿派出或贊成公開確定必敗的隊伍。',
  },
  red_match_point_no_fail: {
    label: '紅方聽牌未出失敗',
    primaryWiki: 'wiki-177',
    relatedWikis: ['wiki-207'],
    floorSeverity: 'blunder',
    blunderThreshold: 0.10,
    tip: '紅方已達兩敗聽牌時，只要上車能補齊所需失敗牌張數就應果斷收下三紅，不必為了演好人放過勝局。',
  },
  lake_mischeck_or_expose: {
    label: '湖中誤驗／自曝',
    primaryWiki: 'wiki-147',
    relatedWikis: ['wiki-90', 'wiki-66'],
    floorSeverity: 'mistake',
    blunderThreshold: 0.15,
    tip: '持湖優先檢驗能切開區間的關鍵未知人選；除了「還湖」外，不要浪費湖權去驗公開確定的鐵好或鐵壞。',
  },
  r1_5_merlin_leak: {
    label: '1-5 梅林洩露',
    primaryWiki: 'wiki-175',
    relatedWikis: ['wiki-205', 'wiki-223'],
    floorSeverity: 'mistake',
    blunderThreshold: 0.15,
    tip: '梅林在 1-5 尾派應先對齊忠臣公開視角再微調，避免毫無鋪陳地精準繞開所有紅方而讓刺客直接鎖定。',
  },
  unjustified_copy_propose: {
    label: '無故照派',
    primaryWiki: 'wiki-222',
    relatedWikis: ['wiki-24', 'wiki-25'],
    floorSeverity: 'inaccuracy',
    blunderThreshold: 0.18,
    tip: '面對尚未經任務驗證的前人提議，忠臣應展現自己的區間判讀而非原封不動照派，避免壓縮外置位資訊空間。',
  },
  blue_must_pass_no_approve: {
    label: '藍方必過隊未投白',
    primaryWiki: 'wiki-207',
    relatedWikis: ['wiki-148'],
    floorSeverity: 'mistake',
    blunderThreshold: 0.12,
    tip: '藍方聽牌或面對已驗證的必過組合時，務必果斷投白送隊出發，不要在關鍵決勝點誤開黑球或錯過外白。',
  },
  reckless_outer_white: {
    label: '亂開外白',
    primaryWiki: 'wiki-38',
    relatedWikis: ['wiki-148', 'wiki-90'],
    floorSeverity: 'inaccuracy',
    blunderThreshold: 0.18,
    tip: '非強制局在隊外投白會釋放強烈能力者訊號，除非能確定全好過關或洗尾必要，否則應維持正常黑球。',
  },
  percival_misread: {
    label: '派西維爾誤判雙拇指',
    primaryWiki: 'wiki-176',
    relatedWikis: ['wiki-24', 'wiki-223'],
    floorSeverity: 'mistake',
    blunderThreshold: 0.15,
    tip: '派西維爾應結合前人的派票合理性與區間一致性辨識真假梅林，並避免過早暴露身分導致梅林被反推。',
  },
  assassination_miss: {
    label: '刺殺失誤',
    primaryWiki: 'wiki-12',
    relatedWikis: ['wiki-175', 'wiki-207'],
    floorSeverity: 'mistake',
    blunderThreshold: 0.15,
    tip: '刺殺前回溯誰在前期就能持續避開莫甘娜與隊友、且在關鍵局精準表態，優先排除曾主動帶入紅方的忠臣。',
  },
  general_blunder: {
    label: '關鍵勝率驟降',
    primaryWiki: 'wiki-90',
    relatedWikis: ['wiki-24', 'wiki-206'],
    floorSeverity: 'inaccuracy',
    blunderThreshold: 0.20,
    tip: '回頭檢查當下公開區間與剩餘隊伍組合，確認這一步是否與既有資訊矛盾或過度暴露陣營視角。',
  },
};

// ── 座位與階段格式化（10 號一律顯示為 0家） ────────────────────────────

export function seatDigit(seat: number): string {
  return seat === 10 ? '0' : String(seat);
}

export function formatSeat(seat: number): string {
  return `${seatDigit(seat)}家`;
}

export function formatSeats(seats: readonly number[]): string {
  if (seats.length === 0) return '無';
  const sorted = [...seats].sort((a, b) => a - b);
  return `${sorted.map(seatDigit).join('、')}家`;
}

function formatStage(event: ReviewEventInput): string {
  if (event.phase === 'assassination') return '刺殺階段';
  if (event.phase === 'lake') {
    return event.lakeIndex ? `第 ${event.round} 局・第 ${event.lakeIndex} 次湖中` : `第 ${event.round} 局・湖中`;
  }
  if (event.phase === 'quest_card') return `第 ${event.round} 局・任務出牌`;
  const attempt = event.attempt;
  if (attempt && attempt >= 1 && attempt <= 5) {
    const suffix = event.phase === 'team_vote' ? '投票' : attempt === 5 ? '尾派' : '派票';
    return `${event.round}-${attempt} ${suffix}`;
  }
  return event.phase === 'team_vote' ? `第 ${event.round} 局・投票` : `第 ${event.round} 局・派票`;
}

// ── 勝率落差與失誤推導 ────────────────────────────────────────────────

function computeDeltaWinRate(event: ReviewEventInput): number | null {
  if (typeof event.deltaWinRate === 'number' && Number.isFinite(event.deltaWinRate)) {
    return event.deltaWinRate;
  }
  if (
    typeof event.winRateBefore === 'number' &&
    Number.isFinite(event.winRateBefore) &&
    typeof event.winRateAfter === 'number' &&
    Number.isFinite(event.winRateAfter)
  ) {
    return event.winRateAfter - event.winRateBefore;
  }
  return null;
}

function supportsRedMatchPointNoFail(event: ReviewEventInput): boolean {
  const q = event.questEvidence;
  return event.phase === 'quest_card' && (event.team === 'evil' || (event.team == null && !!event.role && isEvilRole(event.role))) &&
    event.round >= 3 && event.round <= 5 && Number.isInteger(event.round) && q?.card === 'success' &&
    q.failedQuestsBefore === 2 && (q.failCardsRequired === 1 || q.failCardsRequired === 2) &&
    q.failCardsRecorded === q.failCardsRequired - 1;
}

function inferMistakeTag(event: ReviewEventInput): ReviewMistakeTag | null {
  if (event.mistakeTag === 'red_match_point_no_fail' && !supportsRedMatchPointNoFail(event)) return null;
  if (event.mistakeTag) return event.mistakeTag;
  if (event.observerRule) {
    if (event.observerRule === 'OBS-LR' || event.observerRule === 'OBS-LG') {
      return 'lake_mischeck_or_expose';
    }
    return 'iron_logic_breach';
  }
  if (event.phase === 'assassination') return 'assassination_miss';
  if (event.phase === 'lake') return 'lake_mischeck_or_expose';
  if (event.phase === 'quest_card') {
    return supportsRedMatchPointNoFail(event) ? 'red_match_point_no_fail' : null;
  }
  if (event.role === 'merlin' && event.round === 1 && event.attempt === 5) {
    return 'r1_5_merlin_leak';
  }
  if (event.role === 'percival') return 'percival_misread';
  return 'general_blunder';
}

function isEvilRole(role: Role): boolean {
  return role === 'assassin' || role === 'morgana' || role === 'mordred' || role === 'oberon' || role === 'minion';
}

function classifySeverity(
  drop: number,
  tag: ReviewMistakeTag,
  hasExplicitMarker: boolean,
): DiagnosticSeverity | null {
  const meta = MISTAKE_META[tag];
  let byDrop: DiagnosticSeverity | null = null;
  if (drop >= meta.blunderThreshold) {
    byDrop = 'blunder';
  } else if (drop >= 0.10) {
    byDrop = 'mistake';
  } else if (drop >= 0.05) {
    byDrop = 'inaccuracy';
  }

  if (!hasExplicitMarker) return byDrop;
  if (!byDrop) return meta.floorSeverity;
  return SEVERITY_RANK[byDrop] >= SEVERITY_RANK[meta.floorSeverity] ? byDrop : meta.floorSeverity;
}

// ── 模擬瓦一鍵重練指令產生器（對齊 commands.ts 與 SIMULATION_QUICK.md） ──

function normalizeGameCode(raw?: string): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0');
  return /^[0-9A-HJKMNP-TV-Z]{5,8}$/.test(cleaned) ? cleaned : null;
}

function buildGenericDrill(event: ReviewEventInput, tag: ReviewMistakeTag): {
  line: string;
  discord: string;
  label: string;
} {
  if (tag === 'assassination_miss' || event.phase === 'assassination') {
    return {
      line: '/模擬 刺殺',
      discord: '/模擬 局面:刺殺',
      label: '重練刺殺抓梅林',
    };
  }

  if (tag === 'lake_mischeck_or_expose' || event.phase === 'lake') {
    const fails = event.prevQuestFails;
    if (fails === 0 || fails === 1 || fails === 2) {
      return {
        line: `/模擬 湖${fails}`,
        discord: `/模擬 局面:湖${fails}`,
        label: `重練湖中題（前局 ${fails} 敗）`,
      };
    }
    return {
      line: '/模擬 湖1',
      discord: '/模擬 局面:湖1',
      label: '重練湖中女神決策',
    };
  }

  if (tag === 'r1_5_merlin_leak') {
    return {
      line: '/模擬 1-5 梅林',
      discord: '/模擬 局面:1-5 角色:梅林',
      label: '重練 1-5 梅林尾派',
    };
  }

  if (tag === 'percival_misread') {
    const mid = event.round >= 1 && event.round <= 4 && event.attempt === 5 ? `${event.round}-5` : null;
    if (mid) {
      return {
        line: `/模擬 ${mid} 派西`,
        discord: `/模擬 局面:${mid} 角色:派西維爾`,
        label: `重練 ${mid} 派西維爾決策`,
      };
    }
    return {
      line: '/模擬 派西',
      discord: '/模擬 角色:派西維爾',
      label: '重練派西維爾辨識',
    };
  }

  if (tag === 'red_match_point_no_fail') {
    const stage = event.round >= 5 ? '5局' : event.round === 4 ? '4-5' : '3-5';
    return {
      line: `/模擬 ${stage} 紅`,
      discord: `/模擬 局面:${stage} 角色:紅`,
      label: `重練紅方聽牌（${stage}）`,
    };
  }

  // 尾派（1-5 ~ 4-5）或後局（4局 / 5局）
  const roleLine = event.role ? ROLE_SIM_LINE[event.role] : undefined;
  const roleDiscord = event.role ? ROLE_SIM_DISCORD[event.role] : undefined;

  if (event.round >= 1 && event.round <= 4 && event.attempt === 5) {
    const stage = `${event.round}-5`;
    return {
      line: roleLine ? `/模擬 ${stage} ${roleLine}` : `/模擬 ${stage}`,
      discord: roleDiscord ? `/模擬 局面:${stage} 角色:${roleDiscord}` : `/模擬 局面:${stage}`,
      label: `重練 ${stage} 尾派決策`,
    };
  }

  if (event.round >= 5) {
    return {
      line: roleLine ? `/模擬 5局 ${roleLine}` : '/模擬 5局',
      discord: roleDiscord ? `/模擬 局面:5局 角色:${roleDiscord}` : '/模擬 局面:5局',
      label: '重練第 5 局決勝派票',
    };
  }

  if (event.round === 4) {
    return {
      line: roleLine ? `/模擬 4局 ${roleLine}` : '/模擬 4局',
      discord: roleDiscord ? `/模擬 局面:4局 角色:${roleDiscord}` : '/模擬 局面:4局',
      label: '重練第 4 局關鍵派票',
    };
  }

  if (roleLine && roleDiscord) {
    return {
      line: `/模擬 ${roleLine}`,
      discord: `/模擬 角色:${roleDiscord}`,
      label: `重練${roleDiscord}視角派票`,
    };
  }

  return {
    line: '/模擬 3-5',
    discord: '/模擬 局面:3-5',
    label: '重練中後局關鍵尾派',
  };
}

export function buildSimulationDrill(
  event: ReviewEventInput,
  tag: ReviewMistakeTag,
  gameId?: string,
): SimulationDrillCommand {
  const generic = buildGenericDrill(event, tag);
  const code = normalizeGameCode(gameId);
  if (!code) return generic;

  if (event.phase === 'assassination') {
    return {
      line: `/模擬 ${code} 刺殺`,
      discord: `/模擬 題號:${code} 刺殺`,
      label: `重練原局 ${code} 刺殺`,
      genericLine: generic.line,
      genericDiscord: generic.discord,
    };
  }

  if (event.phase === 'lake') {
    const lakeIdx = event.lakeIndex && event.lakeIndex >= 1 && event.lakeIndex <= 3 ? event.lakeIndex : 1;
    return {
      line: `/模擬 ${code} 湖${lakeIdx}`,
      discord: `/模擬 題號:${code} 湖${lakeIdx}`,
      label: `重練原局 ${code} 第 ${lakeIdx} 次湖中`,
      genericLine: generic.line,
      genericDiscord: generic.discord,
    };
  }

  if (event.round >= 1 && event.round <= 5 && event.attempt && event.attempt >= 1 && event.attempt <= 5) {
    const spot = `${event.round}-${event.attempt}`;
    return {
      line: `/模擬 ${code} ${spot}`,
      discord: `/模擬 題號:${code} ${spot}`,
      label: `重練原局 ${code} ${spot}`,
      genericLine: generic.line,
      genericDiscord: generic.discord,
    };
  }

  return {
    line: `/模擬 ${code}`,
    discord: `/模擬 題號:${code}`,
    label: `重練原局 ${code} 關鍵手`,
    genericLine: generic.line,
    genericDiscord: generic.discord,
  };
}

// ── 白話診斷文案產生器 ────────────────────────────────────────────────

function buildDiagnosisText(
  event: ReviewEventInput,
  tag: ReviewMistakeTag,
  stageLabel: string,
  dropPct: number,
): string {
  const actor = formatSeat(event.seat);
  const rolePrefix = event.role ? `（${ROLE_ZH[event.role]}）` : '';
  const teamPart = event.proposedTeam && event.proposedTeam.length > 0
    ? `對 ${formatSeats(event.proposedTeam)} `
    : '';
  const targetPart = event.targetSeat ? `指向 ${formatSeat(event.targetSeat)} ` : '';
  const dropPart = dropPct > 0 ? `，勝率落差 -${dropPct.toFixed(1)}%` : '';
  const rulePart = event.observerRule ? `（觸犯公開規則 ${event.observerRule}）` : '';
  const extraPart = event.detail?.trim() ? `。${event.detail.trim()}` : '';

  switch (tag) {
    case 'iron_logic_breach':
      return `${stageLabel}，${actor}${rolePrefix}${teamPart}違反公開鐵邏輯${rulePart}${dropPart}，在全場公開資訊下已形同表壞或送出必敗組合${extraPart}。`;
    case 'red_match_point_no_fail':
      return `${stageLabel}，${actor}${rolePrefix}在紅方聽牌關鍵局未出失敗牌${dropPart}，直接錯失拿下三紅收尾的必勝機會${extraPart}。`;
    case 'lake_mischeck_or_expose':
      return `${stageLabel}，${actor}${rolePrefix}持湖${targetPart}造成資訊浪費或視角自曝${rulePart}${dropPart}，讓對手更容易鎖定身分區間${extraPart}。`;
    case 'r1_5_merlin_leak':
      return `${stageLabel}，${actor}${rolePrefix}${teamPart}過度釋放超前資訊${dropPart}，與忠臣公開視角脫節，大幅提高賽後遭刺客鎖定的風險${extraPart}。`;
    case 'unjustified_copy_propose':
      return `${stageLabel}，${actor}${rolePrefix}${teamPart}在缺乏新資訊驗證的情況下原封不動照派${dropPart}，無法提供有效區間反而像盲目跟風或能力者${extraPart}。`;
    case 'blue_must_pass_no_approve':
      return `${stageLabel}，${actor}${rolePrefix}${teamPart}面對藍方必過關鍵隊伍卻未投白${dropPart}，白白把主導權與出車節奏讓給紅方${extraPart}。`;
    case 'reckless_outer_white':
      return `${stageLabel}，${actor}${rolePrefix}${teamPart}在隊外無充分依據下貿然開外白${dropPart}，容易暴露能力者身分或替紅方抬轎${extraPart}。`;
    case 'percival_misread':
      return `${stageLabel}，${actor}${rolePrefix}${teamPart}在雙拇指判讀上出現偏差${dropPart}，誤保莫甘娜或讓真梅林被迫曝光${extraPart}。`;
    case 'assassination_miss':
      return `${stageLabel}，${actor}${rolePrefix}刺殺${targetPart}未能命中真梅林${dropPart}，忽略了前期關鍵派票與投票露出的能力痕跡${extraPart}。`;
    case 'general_blunder':
    default:
      return `${stageLabel}，${actor}${rolePrefix}${teamPart}${targetPart}成為本局關鍵轉折點${dropPart}，決策偏離當下公開資訊的最佳勝率路線${extraPart}。`;
  }
}

// ── 主函式：診斷對局關鍵手 ────────────────────────────────────────────

export function diagnoseReviewMoments(input: ReviewDiagnosticsInput): ReviewDiagnosticsResult {
  const maxMoments = Math.max(1, Math.floor(input.maxMoments ?? 3));
  const minDrop = Math.max(0, input.minWinRateDrop ?? 0.05);

  const filtered = input.focusSeat
    ? input.events.filter((e) => e.seat === input.focusSeat)
    : input.events;

  interface Candidate {
    event: ReviewEventInput;
    index: number;
    tag: ReviewMistakeTag;
    severity: DiagnosticSeverity;
    deltaWinRate: number;
    drop: number;
  }

  const candidates: Candidate[] = [];

  for (let i = 0; i < filtered.length; i++) {
    const event = filtered[i];
    const rawDelta = computeDeltaWinRate(event);
    const hasExplicitMarker = Boolean(event.mistakeTag || event.observerRule);
    const deltaWinRate = rawDelta ?? 0;
    const drop = deltaWinRate < 0 ? -deltaWinRate : 0;

    if (!hasExplicitMarker && drop < minDrop) continue;

    const tag = inferMistakeTag(event);
    if (!tag) continue;
    const severity = classifySeverity(drop, tag, hasExplicitMarker);
    if (!severity) continue;

    candidates.push({
      event,
      index: i,
      tag,
      severity,
      deltaWinRate: Math.round(deltaWinRate * 10000) / 10000,
      drop,
    });
  }

  // 排序：嚴重度高優先 → 勝率落差大優先 → 發生時間早優先
  candidates.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sevDiff !== 0) return sevDiff;
    const dropDiff = b.drop - a.drop;
    if (Math.abs(dropDiff) > 1e-6) return dropDiff;
    return a.index - b.index;
  });

  const counts = { blunder: 0, mistake: 0, inaccuracy: 0 };
  for (const c of candidates) {
    counts[c.severity]++;
  }

  const top = candidates.slice(0, maxMoments);
  const moments: DiagnosedReviewMoment[] = top.map((c, idx) => {
    const meta = MISTAKE_META[c.tag];
    const stageLabel = formatStage(c.event);
    const winRateDropPct = Math.round(c.drop * 1000) / 10;
    const diagnosis = buildDiagnosisText(c.event, c.tag, stageLabel, winRateDropPct);

    return {
      rank: idx + 1,
      ...(c.event.id ? { eventId: c.event.id } : {}),
      round: c.event.round,
      ...(c.event.attempt !== undefined ? { attempt: c.event.attempt } : {}),
      stageLabel,
      phase: c.event.phase,
      seat: c.event.seat,
      seatLabel: formatSeat(c.event.seat),
      ...(c.event.role ? { role: c.event.role, roleLabel: ROLE_ZH[c.event.role] } : {}),
      mistakeTag: c.tag,
      mistakeLabel: meta.label,
      severity: c.severity,
      severityLabel: SEVERITY_LABEL[c.severity],
      deltaWinRate: c.deltaWinRate,
      winRateDropPct,
      diagnosis,
      actionableTip: meta.tip,
      wiki: WIKI_CATALOG[meta.primaryWiki],
      relatedWikis: meta.relatedWikis.map((k) => WIKI_CATALOG[k]),
      drill: buildSimulationDrill(c.event, c.tag, input.gameId),
    };
  });

  const summary = moments.length === 0
    ? '目前沒有足夠證據列出關鍵失誤。'
    : `共偵測到 ${candidates.length} 處關鍵失誤（嚴重失誤 ${counts.blunder}、明顯失誤 ${counts.mistake}、瑕疵 ${counts.inaccuracy}），最關鍵轉折為 ${moments[0].stageLabel}（${moments[0].seatLabel}${moments[0].mistakeLabel}）。`;

  return {
    moments,
    summary,
    counts,
    evaluatedCount: filtered.length,
  };
}

/** 匯出百科目錄供測試驗證所有 wiki-NNN ID 與 wiki_data.json 一致。 */
export const DIAGNOSTIC_WIKI_REFS: Readonly<Record<string, DiagnosticWikiRef>> = WIKI_CATALOG;
