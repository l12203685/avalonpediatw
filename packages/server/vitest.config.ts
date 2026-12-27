import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    // 很多測試是純計算（自對局、整份題庫），跑多久看機器當下多忙：同一份程式，GitHub 的機器慢的時候會慢三倍以上，
    // 預設的 5 秒就會把對的程式判成失敗。上限只用來抓真的卡住的測試，抓平常最久的 8 倍以上；要更久的測試自己寫。
    testTimeout: 60_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/game/**', 'src/services/GameStatePersistence.ts', 'src/services/GameHistoryRepository.ts', 'src/routes/api.ts'],
      exclude: ['src/bots/**', 'src/services/firebase.ts', 'src/__tests__/**'],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
      },
    },
  },
  resolve: {
    alias: {
      '@avalon/shared': path.resolve(__dirname, '../shared/src'),
    },
  },
});
