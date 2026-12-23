// Export all shared types
export * from './types/game';
export * from './types/game_v2';
export * from './types/auth';
export * from './types/database';

// Shared runtime helpers (pure, zero-dep — safe for both web and server).
export * from './tokenUtils';
export * from './game_v2_adapter';
export * from './playPlatform';
export * from './playerNameMatch';
// AI騎士的名字（站長 2026-11-26：百科AI 改名 AI騎士_{風格}_{##}）
export * from './knights';
// AI騎士 附加功能「發言狀態影響行為」的設定（站長 2026-11-30）
export * from './knightChatMood';
// AI騎士 對局紀錄裡的決定：種類、名字、第幾局第幾次（#663）
export * from './aiDecision';

// V2 派生指標 + i18n（Phase 2b）
export * from './derived/gameMetrics';
export * from './derived/roleProbability';
// 三塊結果 (任務結果 / 刺殺結果 / 遊戲結果) — docs/stats/two_stage_outcome.md
export * from './derived/outcomeBlocks';
export * from './derived/playerVoting';
export * from './i18n/winReason.zh';
export * from './i18n/tierGroup.zh';

// V2 Phase 2c — V1→V2 converter
export * from './derived/v1ToV2Converter';
