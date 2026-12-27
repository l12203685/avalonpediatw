import { defineConfig } from 'vitest/config';
import path from 'path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { slowFirst, splitTestFiles } from './src/__tests__/fixtures/slowTestFiles';

const relative = (f: TestSpecification): string => path.relative(__dirname, f.moduleId).split(path.sep).join('/');
const pick = (files: TestSpecification[], names: string[]): TestSpecification[] => {
  const byName = new Map(files.map((f) => [relative(f), f]));
  return names.map((n) => byName.get(n)!);
};

/** 最久的先跑；`--shard=1/2`、`--shard=2/2` 照大約要跑多久分，不是照檔案個數。 */
class SlowFirstSequencer extends BaseSequencer {
  async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    return pick(files, splitTestFiles(files.map(relative), count)[index - 1]);
  }

  async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(files);
    return pick(sorted, slowFirst(sorted.map(relative)));
  }
}

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    // 很多測試是純計算（自對局、整份題庫），跑多久看機器當下多忙：同一份程式，GitHub 的機器慢的時候會慢三倍以上，
    // 預設的 5 秒就會把對的程式判成失敗。上限只用來抓真的卡住的測試，抓平常最久的 8 倍以上；要更久的測試自己寫。
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // GitHub 上，通過的測試不印它們的 console 輸出（一次 15 MB）；沒過的照印。
    ...(process.env.CI ? { silent: 'passed-only' as const } : {}),
    sequence: { sequencer: SlowFirstSequencer },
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
