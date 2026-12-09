# S1 `sheets_cache.json` 下架前殘留程式消費者盤點

- 盤點日期：2026-12-07
- 盤點指令：`git grep -n "sheets_cache\.json" -- ':!docs/'`
- 總計非 `docs/` 引用檔案：**40 支**（線上伺服器執行期 `packages/server/src/` **0 個活檔案讀取**）

---

## 一、硬阻擋／活消費者（下架 `sheets_cache.json` 前須先遷移或解耦）

### 1. 自動化測試（會直接讀檔；缺檔即失敗）
| 檔案 | 行號 | 用途與狀態 | 下架前處置 |
|---|---|---|---|
| `packages/server/src/ai/GoodLakeInfo.identical.test.ts` | L39 | 直接 `fs.readFileSync('../../sheets_cache.json')` 並驗證 `牌譜` 重播雜湊（`6f11738c...`），**缺檔無 skip 會直接失敗** | 改讀 `games_cache.json` 重建基準雜湊，或抽成精簡測試 fixture |

### 2. 資料匯出與工具鏈（Python）
| 檔案 | 行號 | 用途與狀態 | 下架前處置 |
|---|---|---|---|
| `packages/server/console_export.py` | L75, L341 | 預設載入 `sheets_cache.json` 的 `牌譜` 分頁（`test_console_export.py` L128 使用獨立 fixture 驗證） | 改以 `games_cache.json` / `records_cache.json` 為單一來源，或停用舊快照分支 |
| `packages/server/game_db.py` | L71, L1423, L1505 | `--snapshot` 預設指向 `sheets_cache.json`，用於覆蓋率報告 | 改為選填參數（預設 `None`），無快照時跳過快照覆蓋率段 |
| `packages/server/scripts/build_stats_parity_fixtures.py` | L10, L130 | `--source snapshot` 模式直接讀取 `sheets_cache.json` | 確認 S1 切換後若不再需要 snapshot parity，移除 `--source snapshot` 分支 |
| `scripts/old_exports_coverage.py` | L120 | 直接載入 `packages/server/sheets_cache.json["牌譜"]` 檢查歷史匯出覆蓋率 | 改讀 `games_cache.json`（或於歷史匯出全數清完後一併退場） |

### 3. 離線 AI 基準／模型訓練／研究腳本（`packages/server/scripts/*.ts`，共 17 支）
均以 `../sheets_cache.json` 作為直接讀檔路徑或 `--cache` 預設值，不影響線上服務但會影響離線重跑：
- **核心基準／訓練（6 支，優先遷移預設值至 `games_cache.json` 或統一改由 `--cache` 必填）**：
  - `packages/server/scripts/agreementBenchmark.ts` (L19, L89)
  - `packages/server/scripts/assassinModel.ts` (L60)
  - `packages/server/scripts/fitBeliefLikelihoods.ts` (L95, L254)
  - `packages/server/scripts/inflBeliefAccuracy.ts` (L9, L373)
  - `packages/server/scripts/inflBotPolicy.ts` (L60)
  - `packages/server/scripts/inflLoopMetrics.ts` (L9, L154)
- **專題研究／診斷（11 支，可視需要隨後續批次歸檔或改參數）**：
  - `packages/server/scripts/assassinVisibleRedStudy.ts` (L10, L53)
  - `packages/server/scripts/evilLakeStudy.ts` (L8, L60)
  - `packages/server/scripts/goodLakeFollowUpStudy.ts` (L13, L99)
  - `packages/server/scripts/goodLakeStudy.ts` (L8, L143)
  - `packages/server/scripts/merlinDiagnosis.ts` (L31)
  - `packages/server/scripts/missionDiagnosis.ts` (L50)
  - `packages/server/scripts/percivalThumbsStudy.ts` (L10, L78)
  - `packages/server/scripts/redR1TeammateStudy.ts` (L10, L68)
  - `packages/server/scripts/selectionByCamp.ts` (L12)
  - `packages/server/scripts/strongTableGap.ts` (L33)
  - `packages/server/scripts/teamReuseStudy.ts` (L9, L59)

---

## 二、軟相依（缺檔自動 Skip 或使用獨立 Fixture，不阻擋下架，建議一併清理）

| 檔案 | 行號 | 狀態 | 處置建議 |
|---|---|---|---|
| `packages/server/test_discord_records_import.py` | L5, L37, L640, L643 | 驗證 2,146 局歷史快照，缺檔自動 `SkipTest` | 下架 `sheets_cache.json` 後可移除該快照驗證類別 |
| `packages/server/test_generate_cache.py` | L13, L1389, L1418–1436, L2761–2764, L3847–3858, L4374–4379 | 驗證 2,146 局歷史快照，缺檔自動 `SkipTest` | 同上，確認已無快照比對需求後移除相關 `SnapshotShapeTest` / `RebuildReplayTest` |
| `packages/server/test_console_export.py` | L128 | 讀取測試 fixture 目錄下的 `sheets_cache.json`，不依賴主檔 | 隨 `console_export.py` 遷移時一併更名或移除 |

---

## 三、已解耦／僅為字串預設值、註解或忽略規則（0 執行期依賴，可於收尾清理）

- **預設字串／測試標籤（3 支）**：
  - `packages/server/src/bots/simulation/bankCodec.ts` (L168)：`builtFrom = 'sheets_cache.json'` 參數預設值（實際建庫已改用 `games_cache.json`）
  - `packages/server/src/__tests__/SimBankSource.test.ts` (L123, L126)：僅以 `'sheets_cache.json'` 作為測試用來源標籤字串
  - `packages/server/src/__tests__/stats/StatsBotGames.test.ts` (L111)：僅為 `it(...)` 測試案例標題文字
- **純註解／靜態 Metadata（10 支）**：
  - `packages/server/src/ai/GoodLakeInfo.ts` (L85)
  - `packages/server/src/ai/assassin/AssassinModel.ts` (L13)
  - `packages/server/src/ai/belief/likelihoods.json` (L2 `"source"` 欄位)
  - `packages/server/src/ai/benchmark/benchmark.test.ts` (L4)
  - `packages/server/src/ai/benchmark/sheetsReplay.ts` (L4)
  - `packages/server/src/ai/invariants/sources.ts` (L5)
  - `packages/server/src/bots/simulation/bank.ts` (L7)
  - `packages/server/src/bots/simulation/bankSource.ts` (L5)
  - `packages/server/scripts/buildSimBank.ts` (L7, L11)
  - `packages/server/scripts/strongTableOutcomes.ts` (L9)
- **容器忽略清單（2 支）**：
  - `.dockerignore` (L60)
  - `avalon-game-platform/.dockerignore` (L60)（待 ChatGPT 草稿 PR `#426–#431` 合併後再同步清理）

---

## 四、`scripts/old_exports_coverage.py` 實測驗證摘要

執行 `python3 scripts/old_exports_coverage.py`（退出碼 `0`，共檢核 **54 支** 歷史匯出檔：`content/_data/*.yaml` 31 支 + `data/sheets_export/*.csv` 23 支）：

- **自動判定可刪（`刪 = 是`）：0 支**（全數輸出 `否`）。
- **已由現行 `games_cache.json` / `records_cache.json` 覆蓋流水號（4 支）**：
  - `content/_data/牌譜.yaml`：2146/2146 局流水號在現行資料裡（2144 局完全相同），但仍有 4 支程式／prior 檔提到（`top10_behavior_priors_*.json`、`compute_top10_behavior_threetier_v4_anomaly_rounds.py`）。
  - `content/_data/模擬瓦.yaml`：718/718 局流水號在現行資料裡，仍有 `packages/server/discord_records_export.py` 提到。
  - `content/_data/牌譜_backup.yaml` 與 `data/sheets_export/阿瓦隆百科_牌譜_backup.csv`：703/703 局流水號在現行資料裡，另含 297 列無流水號牌譜；無程式引用。
- **其餘 50 支**：含 `content/_data/video_manifest.yaml`（避雷清單，3 支程式引用）、`rules.yaml` / `_parse_summary.yaml` / `1-1.yaml` / `生涯報表.yaml`（測試或解析器引用），以及無對應現行來源或與 YAML 未逐列一致的 CSV 雙胞胎檔。

---

## 五、下一批 S1 正式下架執行順序建議

1. 先處理唯一單元測試硬阻擋：`packages/server/src/ai/GoodLakeInfo.identical.test.ts`。
2. 遷移或解耦 4 支 Python 工具鏈（`console_export.py`、`game_db.py`、`build_stats_parity_fixtures.py`、`scripts/old_exports_coverage.py`）。
3. 將 6 支核心離線 AI 基準／訓練腳本之預設輸入切換至 `games_cache.json`（11 支舊專題研究腳本視需要歸檔或改 `--cache` 必填）。
4. 移除 `packages/server/sheets_cache.json` 並清理第二、三節之殘留 `SkipTest` 與 `.dockerignore` 條目。
