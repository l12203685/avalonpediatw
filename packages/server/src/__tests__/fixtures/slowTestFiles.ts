/**
 * 測試檔怎麼排、怎麼分給兩台機器（vitest.config.ts 用）。
 *
 * 數字是在 GitHub 上大約跑幾秒（2026-12-28 量的），只拿來排先後和分得平均：漏列、數字過時只會慢一點，不影響結果。
 * 沒有上次的時間紀錄時 vitest 照檔案大小排，檔案小但跑很久的會排到最後，其他都跑完了還要等它。
 */
export const SLOW_TEST_FILES: Record<string, number> = {
  'src/ai/invariants/invariants.ci.test.ts': 130,
  'src/__tests__/MyKnightScenarios.test.ts': 130,
  'src/arena/__tests__/knightKeepProven.test.ts': 113,
  'src/__tests__/SimBankHiddenRoles.test.ts': 106,
  'src/__tests__/SimBankReplies.test.ts': 104,
  'src/__tests__/integration/PracticeMode.test.ts': 91,
  'src/ai/BlueRound42.test.ts': 79,
  'src/ai/HeuristicAgent.r1r2_zero.test.ts': 56,
  'src/ai/SelfCheck.test.ts': 55,
  'src/ai/RespondLead.test.ts': 47,
  'src/ai/IntervalBranches.test.ts': 43,
  'src/ai/invariants/invariants.selfplay.ci.test.ts': 43,
  'src/ai/LakeValue.test.ts': 36,
  'src/ai/TeamFloor.test.ts': 32,
  'src/ai/league/__tests__/exploiterProfiles.test.ts': 32,
  'src/arena/__tests__/chatMoodEffect.test.ts': 29,
  'src/ai/consensus/OneRuler.test.ts': 29,
  'src/__tests__/ThreadsPublish.test.ts': 26,
  'src/__tests__/ThreadsDraft.test.ts': 25,
  'src/ai/KeepProven.test.ts': 24,
};

/** 其他的檔平均（含載入）。 */
const OTHER_SECONDS = 1.6;

/** 要讀 AVALON_STATS_PARITY_DIR 的檔（沒有那個資料夾就略過對照）：參考答案只在第 1 台產生，一定要分在第 1 台。 */
export const FIRST_GROUP_ONLY = [
  'src/__tests__/StatsEngineParity.test.ts',
  'src/__tests__/StatsLakeParity.test.ts',
  'src/__tests__/stats/StatsMissions.test.ts',
];

/** 第 1 台還要跑型別檢查、lint、Python 檢查、建置，先算它已經有這麼多秒的測試。 */
const FIRST_GROUP_RESERVE = 700;

const seconds = (file: string): number => SLOW_TEST_FILES[file] ?? OTHER_SECONDS;

/** 跑最久的先開始；一樣久的維持原本的順序。 */
export function slowFirst(files: readonly string[]): string[] {
  return [...files].sort((a, b) => seconds(b) - seconds(a));
}

/** 分成 count 組：每一個檔剛好在一組，每次分的都一樣（跟傳進來的順序無關）。 */
export function splitTestFiles(files: readonly string[], count: number): string[][] {
  const groups = Array.from({ length: count }, (_, i) => ({ files: [] as string[], load: i === 0 && count > 1 ? FIRST_GROUP_RESERVE : 0 }));
  for (const file of slowFirst([...files].sort())) {
    const target = FIRST_GROUP_ONLY.includes(file) ? groups[0] : groups.reduce((a, b) => (b.load < a.load ? b : a));
    target.files.push(file);
    target.load += seconds(file);
  }
  return groups.map((g) => g.files);
}
