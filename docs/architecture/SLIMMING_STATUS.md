# 阿瓦隆百科系統瘦身：現況盤點與刪除清單（#51）

> 對照版本：main `3ff02294e`（2026-12-09）。當時 repo 追蹤 2,405 個檔、合計 103.9 MB（99 MiB）。
> 總計畫見 [`INTEGRATION.md`](INTEGRATION.md)（第 0 階段）與 [`sources.json`](sources.json)；本文件只記「現在做到哪、還有哪些重複、哪些東西沒人讀」，並列出要站長點頭的刪除清單。
> 站長的大原則（2026-12-05）：「避免不可逆 + 確認沒有使用 就可刪除」。刪檔仍要站長親口同意；本文件不刪任何東西。

## 結論

- #51 七項裡：**第 1 階段（牌譜總庫）有每晚產出，但方向是反的**（總庫從 `games_cache`／`records_cache` 合成，不是它們的來源）；**第 2 階段做了一半**（模擬瓦題庫已改讀總庫，AI 三張表有總庫版但預設仍用 4 月快照，強者定義站長已裁定但程式還沒換）；**第 3 階段的「寫死數字」已由測試守住**，Markdown 化被站長 12/05 改成「`wiki_data.json` 為唯一正本」；**第 4、5 階段還沒開始**（只有草稿 #429）；**清理**已刪 3 個舊資料夾（#430、#477），`content/_data/`、`data/sheets_export/` 還在。
- 能直接做的這輪做了一張：刪 PR 審查截圖與 Firebase 部署快取（#512，25 個檔、10.57 MB）。
- 要站長點頭的刪除合計約 **231 個檔、22.3 MB**：A 類（直接可刪）33 檔、0.9 MB；B 類（先改程式）74 檔、5.7 MB；C 類（要站長看內容）124 檔、15.7 MB。最大的單項是 `content/_data/data.yaml`＋`data_clean.yaml`（6.1 MB，C）、`content/_data/牌譜.yaml`（3.2 MB，B）、`docs/ai/gap/*.json`（2.5 MB，C）、`docs/ai/optimization_loop.md`（2.3 MB，C）。
- **隱私優先**：`content/_data/小測驗.yaml` 與 `data/sheets_export/阿瓦隆百科_小測驗.csv` 各有 3 個看起來是作答者信箱的字串（公開 repo）。建議第一個處理；只從 main 刪掉不會清掉 git 歷史，要不要改寫歷史由站長決定。

## 1. #51 各階段實況

| 階段 | 實況 | 證據（main 上的檔案／PR） |
|---|---|---|
| 0 盤點與計畫 | 完成，但內容已過時 | `INTEGRATION.md`（11/17 版）仍寫 `avalon-game-platform/` 在、`wiki.ts` 有 11 篇寫死文章、題庫讀 `sheets_cache`；三者都已改變（#430 刪平台；`packages/web/src/data/wiki.ts` 現在只剩型別與合併函式，5 KB；題庫見第 2 階段）。#447（草稿）在改架構索引 |
| 1 牌譜總庫 | 每晚產出 `game_db.json`（3,805 筆：實戰 3,088、模擬 717；合併 1,028 組重複；逐條規則統計）與 `docs/data/game_db_report.md`。**但總庫是下游**：`game_db.py` 讀的是同一次寫好的 `games_cache.json`＋`records_cache.json`（＋`proavalon_games.json`），不是反過來 | `.github/workflows/refresh-analysis-cache.yml` 第 251–260 行；`packages/server/game_db.py`。12/08 那次每晚更新在「dry run 比對」步驟失敗，12/07 之後快取沒更新（另案） |
| 2 各處改讀總庫 | **做了一半** | 已改：模擬瓦題庫 `sim_bank.json` 由 `scripts/buildSimBank.ts` 從 `game_db.json` 建（`builtFrom: game_db.json`，2,082 題）；機器人的牌譜查詢與 `/更正` 讀總庫的來源 id 與檢查結果（`services/recordLookup.ts`、`recordsList.ts`；牌譜清單本身仍是 `records_cache`）；`GoodLakeInfo` 加了總庫版雜湊回歸測試（#448）。部分：AI 三張真人表有總庫重算版（`aiTableSource.ts` 的 `gamedb`，#479），**預設仍是 `snapshot`**（4 月 `sheets_cache` 訓練的 `assassinModelWeights.ts` 等）；#486 草稿。沒做：`games_cache`／`records_cache` 仍由試算表與 Discord 直接解析；`sheets_cache.json` 還在（下架清單見 `docs/data/s1_retire_checklist.md`，#438）；強者定義站長 12/05 已裁定「生涯 ≥ 30 場且賽前 PR ≥ 80」，程式仍是 Elo 前 20%＋50 場（`src/ai/infl/strongCohort.ts`），#428 草稿；牌譜解析器仍多套，#450 開著 |
| 3 百科文章庫 | 方向改了、守門已做 | 站長 12/05 裁定「百科唯一正本 `packages/server/wiki_data.json`」（#51 留言），取代原本的「一篇一個 Markdown」。`wiki_data.json` 47 篇、14 個 `<!-- stat:KEY -->` 動態數字，每晚 `wiki_stats.py` 重算；`HardcodedStats.test.ts` 擋新的寫死數字（現在只剩附理由的 ALLOW）。還在：`docs/avalon-wiki/`（32 篇）是第二份副本，每晚被同一支腳本改寫、4 支測試會掃它 |
| 4 策略總表 | 沒開始 | `docs/ai/wiki_sop_map.md` 仍是人工 Markdown；#429（草稿）建策略索引。`packages/shared/src/stats/discoveryStrategy.ts` 只產生白話策略句，沒有穩定編號 |
| 5 以策略總表為鑰匙 | 沒開始 | 依賴第 4 階段 |
| 清理 | 部分完成 | 已刪：`avalon-game-platform/`（#430）、`analysis/`、`content/wiki_legacy/`、`content/hackmd_backup/`（#477）。還在：`content/_data/`（40 檔、11.9 MB）、`data/sheets_export/`（24 檔、2.6 MB）。本輪 #512 刪 PR 截圖 |

## 2. 重複來源：同一份資料有幾份、誰讀哪一份

### 2.1 牌譜

| 份 | 局數 | 怎麼產生 | 誰讀 |
|---|---|---|---|
| Google 試算表「牌譜」分頁 | 正本（人工） | — | 每晚 `generate_cache.py` |
| Discord 牌譜論壇 | 正本（貼文） | — | 每晚 `discord_records_export.py` |
| `packages/server/games_cache.json` | 2,382（試算表 2,146＋Discord 236） | `generate_cache.py` | 網站數據分析、`shared/src/stats/*`、AI 擬合腳本、擂台與騎士 workflow（`arena-acd`、`knight-*`） |
| `packages/server/records_cache.json` | 3,824 篇（讀得懂 3,050） | `discord_records_export.py`＋`records_merge.py` | 牌譜紀錄頁（`routes/analysis.ts`、`services/records*.ts`）、Threads 腳本 |
| `packages/server/game_db.json` | 3,805 筆 | `game_db.py`（讀上面兩份） | 題庫建置、局號對照、AI 總庫版表、`gameDbReplay.ts` |
| `packages/server/sim_bank.json` | 2,082 題 | `buildSimBank.ts`（讀總庫） | 模擬瓦、Threads、情境測試 |
| `packages/server/sheets_cache.json` | 牌譜分頁 3,118 列（2,146 局），2026-04 凍結 | 手動，已不更新 | **線上伺服器不讀**（`Dockerfile` 只複製 `[agr]*_cache.json`）；`GoodLakeInfo.identical.test.ts`、4 支 Python 工具、17 支離線腳本、`tableGames.ts` 的 `sheets` 選項 |
| `content/_data/牌譜.yaml` | 2,146（2,144 局與現行完全相同，其餘是試算表後來改正） | 2026-04 舊匯出 | `scripts/compute_top10_behavior_threetier_v4_anomaly_rounds.py`（產生 `src/ai/priors/*.json` 的腳本） |
| `content/_data/牌譜_backup.yaml`、`data/sheets_export/阿瓦隆百科_牌譜_backup.csv` | 703 局有流水號（都在現行資料）＋297 列沒流水號 | 舊匯出 | 沒有程式讀 |
| `content/_data/模擬瓦.yaml` | 718（全部在 `records_cache` 的 M 編號裡） | 舊匯出 | 沒有程式讀（`discord_records_export.py` 只在註解提到） |
| `avalon-game-records/games/` | 站上對局 | `GitHubGameArchive.ts` | `game-records-exports.yml`（站長裁定保留不動） |

### 2.2 玩家

`packages/server/player_aliases.json`（41 個檔讀，正本）、`game_db_corrections.json`（站長更正）、`analysis_cache.json` 的 `players`／`rating`（PR、Elo）。舊副本：`content/_data/Win.yaml`、`Loss.yaml`（玩家 × 局的勝負矩陣，1.2 MB）、`生涯報表`／`生涯排序`／`戰績報表`／`戰績排序`（YAML 與 CSV 各一份）——都沒有程式讀。

### 2.3 百科

`wiki_data.json`（正本，47 篇）→ 網站打包、心智圖、分享頁、`analysis` 路由、Threads、AI 復盤。副本：`docs/avalon-wiki/`（32 篇 Markdown，每晚同步數字；`llmsTxt.ts` 只放它的 GitHub 連結；4 支測試掃它）、`docs/avalon-wiki/_archived/`。`packages/web/src/data/wikiRedirects.ts` 是舊編號轉址，要留。

### 2.4 統計

`analysis_cache.json`（Python `generate_cache.py` 算，7.5 MB）與 `packages/shared/src/stats/*`（TypeScript 即時算，讀 `games_cache`）兩套，靠 `StatsEngineParity`／`StatsLakeParity` 等測試與 `fixtures/stats_parity/` 保持一致。站長 12/05 裁定「統計核心唯一採 TypeScript，Python 逐步退守 ETL」，還沒開始搬。

### 2.5 其他快取與副本

- `packages/server/assets/threads/logo.png` 與 `packages/web/public/logo.png` 位元相同（各 0.41 MB）。刻意的：伺服器映像檔不含 `packages/web`。保留。
- `src/ai/priors/top10_behavior_priors_*.json`（0.23 MB）：執行期由 `PriorLookup.ts` 以 `top10_behavior_priors_${tier}.json` 動態讀取，**仍在用**；但它是 2026-04 從 `content/_data/牌譜.yaml` 算的，屬第 2 階段要改讀總庫的對象。

## 3. 重複實作

| 項目 | 現在幾套 | 在哪 |
|---|---|---|
| 統計引擎 | 2 | Python `generate_cache.py`（6,934 行）＋`test_generate_cache.py`（5,272 行）；TS `packages/shared/src/stats/` |
| 牌譜解析 | 至少 5 | 試算表：`generate_cache.py` 的 `parse_game_log`；Discord：`discord_records_import.py`／`discord_records_export.py`；快照重播：`src/ai/benchmark/sheetsReplay.ts`（`parseReplayGame`）；總庫重播：`gameDbReplay.ts`；舊先驗：`compute_top10_behavior_threetier_v4_anomaly_rounds.py`。#450 提議抽單一 `paipu_parser.py` |
| 強者定義 | 至少 4 | 網站分組 PR 切點 `shared/src/stats/cohort.ts`；AI 強者池 Elo 前 20%＋50 場 `src/ai/infl/strongCohort.ts`；陣容強度 S ≥ 65／55 `shared/src/stats/strength.ts`；各角色前 10 名 `src/ai/benchmark/cohorts.ts`、`infl/roleKings.ts`。站長已裁定一種（見第 1 節），#428 草稿 |
| 紅方角色清單 `RED_ROLES`／`EVIL_ROLES` | 18 處定義 | 正本應是 `packages/shared/src/stats/constants.ts`；另 11 處在 `packages/server/src`、2 處在 web、5 處在離線腳本 |
| 座位寫法 `seatLabel` | 12 處定義 | 分散在 server、web、scripts |
| 舊試算表解析（Astro 用） | 1 套沒人用 | `scripts/parse_master.py`、`parse_roles.py`＋測試＋`parser.yml`，輸出到 `content/_data/`；Astro 從沒上線 |
| 分支清理 workflow | 2 | `delete-branches.yml`（指定名稱）與 `branch-cleanup.yml`（已合併清單），功能部分重疊 |

## 4. 沒人讀的東西

**怎麼確認**（每項都做）：
1. `git grep -lF <檔名>` 掃全部追蹤檔（排除檔案自己），分成「程式／設定」與「只有 `.md` 文件」兩種引用；
2. 另外掃 `.github/workflows/`、`.github/actions/`、`render.yaml`、`Dockerfile`、所有 `package.json` 的 scripts；
3. 檢查動態路徑：用樣板字串組檔名的讀法（例如 `top10_behavior_priors_${tier}.json`、`/avalon-assets/board-${n}.jpg`）一個檔名都 grep 不到，這類已排除，不列為零引用。

| 項目 | 檔數／大小 | 程式引用 | 只在文件出現 | 備註 |
|---|---|---|---|---|
| `packages/web/e2e/screenshots/pr-346/`、`issue-356/` | 24／10.57 MB | 0 | PR 說明文字 | **#512 已刪** |
| `.firebase/hosting.*.cache` | 1／806 B | 0 | — | **#512 已刪** |
| `data/sheets_export/*.csv` | 24／2.58 MB | 只有 `scripts/old_exports_coverage.py`（專門檢查舊匯出的工具） | `INTEGRATION.md`、`s1_retire_checklist.md` | 見第 6 節 A、C |
| `content/_data/*.yaml`（除 `video_manifest.yaml`） | 39／11.88 MB | 只有 `parser.yml`（檢查能不能讀）、`scripts/test_parse_master.py`（讀 3 個）、`compute_top10…py`（讀 `牌譜.yaml`） | 多處 | `video_manifest.yaml` 是 `roleVideos.ts` 與 `upload_videos_r2.py` 的來源，要留 |
| `content/config.ts`、`content/schemas/`、`content/_data/roles/` | 11／0.02 MB | 只有 `parser.yml` 路徑觸發、`parse_roles.py` 寫出 | `docs/parser.md` | 給沒上線的 Astro 用 |
| `staging/selfplay/*` | 10／0.06 MB | 0 | — | 2026-04 自我對弈輸出；`analysis_cache.json` 引用的 `staging/selfplay/features_study_*.md` 根本不在 repo |
| `packages/web/public/wiki-images/H1IhgAkmxg.png` | 1／0.12 MB | 0（`wiki_data.json` 也沒有） | — | 公開網址，外部可能有人連 |
| `assets/templates/4.png`、`5.png`、`7.png`、`9.png` | 4／0.19 MB | 0 | — | 同資料夾 `3`、`6`、`8` 有被 `wiki_data.json`／測試引用 |
| `assets/素材/*.html` | 2／0.10 MB | 0 | `assets/EXTERNAL_REFS.md` | 舊比賽規則頁 |
| `packages/server/scripts/*.ts` 零引用 | 28／0.25 MB | 0（含 `package.json`、workflow、import） | 多數在 `docs/ai/*.md` 當重跑方法 | 清單：`acceptRound56`、`acceptRound89`、`assassinFullRedStudy`、`assassinSightStudy71`、`beliefHumanCalibration`、`exportLearningCorpus`、`failedReuseBeliefStudy`、`goodLakeStudy`、`hideExposureDiagnosis`、`inflBeliefAccuracy`、`inflBotPolicy`、`ironLogicStudy`、`knightGateAudit`、`ml/speed90`、`ml/twoRedCheck90`、`practice1203c`、`practice95`、`practiceCopy1203`、`r3Diagnosis`、`redOffVoteDiagnosis`、`seatEV`、`selectionByCamp`、`selfPlayHomogeneous`、`statsBenchmark`、`strongTableGap`、`tierVoteStudy`、`voteProfile`、`worldDM89Study` |
| Python 零引用 | 23／0.17 MB | 0 | 多數在研究文件 | `scripts/research/*.py`（4）、`packages/server/scripts/` 的回合研究（`infoLedger97`、`merlinShieldStudy87`、`missionCards1203`、`adoptCheck79`、`merlinGatedThumbStudy83`、`polar96Table`、`merlinCoverArms77`、`infoFlow92Table`、`merlinTellArms82`、`pairedExploit86`、`pairedArms81`、`voteGate84`、`tailPickStudy53`、`audit_stats_compound_filters`、`knights/ml/consistency_v4`）、`scripts/upload_r2.py`、`fetch_youtube_streams.py`、`test_parse_roles.py`、`old_exports_coverage.py` |
| 根目錄 `scripts/` 零引用 | 10／0.10 MB | 0 | — | `migrate_primary_email.ts`、`recompute-stats.ts`、`reimport-winreason-from-sheets.ts`、`selfplay_10p_qualitative.ts`、`selfplay_5p_1game.ts`、`verify-sheets-unknown.ts`、`daily-recompute.sh`＋`.ts`（只互相引用）、`setup-dev.sh`、`setup-dev.bat` |
| `docs/ai/gap/` 的 JSON | 21／2.47 MB | 部分有腳本讀（`acd-outcomes.json`、`trajectory-0-12600.json`、`knight_fidelity*.json` 等），部分只被文件引用（`role-breakdown-cells.json`、`consensus_machine.json`）或零引用（`rws-fresh/variants-0-6000.json`、`r91-realism-base.json`、`pg1203/mission_cards.json`） | — | 研究結果，文件拿它當證據 |
| workflow | 33 個都有觸發條件 | — | — | 沒有完全沒用的；`game-records-exports.yml` 從沒跑過（路徑觸發，`avalon-game-records/` 站長裁定保留）；`rsi-evaluate.yml` 手動、沒跑過 |
| npm scripts | 全部指到存在的檔 | — | — | 沒有斷掉的 |

## 5. 依類別估算可減少的量

| 類別 | 檔數 | 大小 | 狀態 |
|---|---|---|---|
| PR 審查截圖＋部署快取 | 25 | 10.57 MB | **#512 已做** |
| 舊試算表匯出（`content/_data`＋`data/sheets_export`，留 `video_manifest.yaml`） | 63 | 14.46 MB | 要站長同意（A／B／C 混合） |
| 4 月牌譜快照 `sheets_cache.json` | 1 | 1.40 MB | B：先改 1 支測試、4 支工具、17 支腳本 |
| 百科 Markdown 副本 `docs/avalon-wiki/` | 32 | 0.49 MB | B：先改每晚 workflow、4 支測試、`llmsTxt.ts` |
| 舊解析器（`parse_master.py` 等 7 檔）與 Astro 殘留（`content/config.ts`、`schemas/`；`roles/` 已算在上一列） | 9 | 0.05 MB | B：跟 `content/_data` 一起 |
| 零引用研究腳本（TS 28＋Python 23＋根目錄 10） | 61 | 0.52 MB | C：多數在研究文件當重跑方法 |
| 研究輸出 `docs/ai/gap/*.json`、`optimization_loop.md` | 22 | 4.74 MB | C |
| 零引用素材與暫存（`staging/`、孤兒圖、模板、`assets/素材`） | 17 | 0.47 MB | A／C |
| 推論研究 `research/avalon_inference_v0_2/`＋workflow | 26 | 0.13 MB | C |
| AI 舊回合模組與開關（Wave 0） | — | — | 另有代理在做（#442、#473、#436），本文件不碰 |

合計（不含 Wave 0、不含已做的 #512）：約 **231 個檔、22.3 MB**，約佔現在 104 MB 的兩成；加上 #512 的 10.6 MB，約三成。程式行數方面，第 2 階段把 Python 統計與多套解析器收掉後還能再減，那是重寫不是刪檔，另估。

## 6. 要站長點頭的刪除清單

排序：同一類裡「最安全、最大」的在前。所有項目都還在 git 歷史裡，還原一律是 `git checkout 3ff02294e -- <路徑>`。**線上影響**欄指 Render 伺服器與網站：伺服器映像檔只含 `packages/shared`、`packages/server` 的編譯結果、`[agr]*_cache.json`、`game_db.json`、`assets`（`Dockerfile`），網站只打包 `packages/web`。

### A：可以直接刪（零引用、有別的副本或已過期，刪了不影響線上）

| # | 路徑 | 大小 | 零引用證據 | 其他副本 | 線上影響 |
|---|---|---|---|---|---|
| A1 | `data/sheets_export/` 裡 20 個「雙胞胎」CSV（除 `機器人_*`、`小測驗`、`牌譜_backup` 外的全部） | 0.41 MB／20 檔 | 只有 `old_exports_coverage.py` 讀 | 同分頁的 YAML 在 `content/_data/`（逐列不完全相同，是匯出格式差異） | 無 |
| A2 | `content/_data/模擬瓦.yaml` | 0.27 MB | 程式只在註解提到 | 718/718 局在 `records_cache.json`（及總庫） | 無 |
| A3 | `packages/web/public/wiki-images/H1IhgAkmxg.png` | 0.12 MB | 全 repo 零引用（含 `wiki_data.json`） | — | 網站少一張沒人連的圖；外部舊連結會 404 |
| A4 | `staging/selfplay/`（10 檔） | 0.06 MB | 零引用 | 產生它的 `scripts/selfplay_10p_1game.ts` 還在（AI 已改，重跑結果不會一樣） | 無 |
| A5 | `packages/server/scripts/strongTableGap.ts` | 0.01 MB | 零引用；讀 `sheets_cache` | — | 無；站長 12/05 裁定已說「移除 strongTableGap 舊超額勝率前1/4」 |

小計約 0.9 MB、33 檔。

### B：要先改程式才能刪

| # | 路徑 | 大小 | 現在誰讀 | 要先改什麼 | 其他副本 | 線上影響 |
|---|---|---|---|---|---|---|
| B1 | `content/_data/牌譜.yaml` | 3.16 MB | `compute_top10_behavior_threetier_v4_anomaly_rounds.py`（產生 AI 先驗） | 先驗腳本改讀總庫，或站長同意先驗不再重算 | 2,146/2,146 局在 `games_cache`（2,144 完全相同） | 無（先驗 JSON 已生成，執行期不讀 YAML） |
| B2 | `packages/server/sheets_cache.json` | 1.40 MB | `GoodLakeInfo.identical.test.ts`（缺檔會失敗）、`console_export.py`、`game_db.py --snapshot`、`build_stats_parity_fixtures.py --source snapshot`、`old_exports_coverage.py`、17 支離線腳本 | 照 `docs/data/s1_retire_checklist.md` 的順序：測試改用總庫基準（#448 已有）、工具改預設、AI 三張表預設改 `gamedb`（#486） | `games_cache`／總庫有全部 2,146 局＋之後的局 | 無（伺服器映像檔不含它）；但 AI 三張表若跟著重算，AI 行為會變，要另外驗收 |
| B3 | 舊 Astro 管線整組：`content/_data/` 其餘 22 個小報表（`戰績報表`、`生涯排序`、`同贏`、`_parse_summary`…）、`content/_data/roles/`、`content/config.ts`、`content/schemas/`、`scripts/parse_master.py`、`test_parse_master.py`、`parse_roles.py`、`test_parse_roles.py`、`requirements-parser.txt`、`.github/workflows/parser.yml`、`docs/parser.md` | 0.67 MB／40 檔 | `parser.yml`、`test_parse_master.py`、`test_parse_roles.py` | 整組一起退場（Astro 從沒上線） | 數字都能從 `games_cache`／`analysis_cache` 重算；`parse_roles.py` 可從試算表重建 `roles/` | 無 |
| B4 | `docs/avalon-wiki/`（32 篇） | 0.49 MB | 每晚 `refresh-analysis-cache.yml`（`WIKI_DOCS_DIR`）、`HardcodedStats`／`NoZayu`／`WebSeatZero`／`WebLlmsTxt` 測試、`llmsTxt.ts` 的連結 | workflow 拿掉第二個輸出、4 支測試只掃 `wiki_data.json`、`llms.txt` 改連網站 | `wiki_data.json`（站長 12/05 定的唯一正本） | `llms.txt` 內容會變；GitHub 上的舊 Markdown 連結會失效 |

小計約 5.7 MB、74 檔。

### C：要站長判斷內容

| # | 路徑 | 大小 | 零引用證據 | 要站長判斷什麼 | 線上影響 |
|---|---|---|---|---|---|
| C1 | `content/_data/小測驗.yaml`、`data/sheets_export/阿瓦隆百科_小測驗.csv` | 0.11 MB／2 檔 | 零引用 | **含 3 個看起來是作答者信箱的字串**。刪檔要不要連 git 歷史一起清（改寫歷史是不可逆、會影響所有分支） | 無 |
| C2 | `content/_data/data.yaml`、`data_clean.yaml` | 6.06 MB／2 檔 | 零引用 | 每座位一列的舊表（19,419 列、約 1,940 局），沒有現行來源可以逐列比對；要確認是不是全部能從牌譜重算 | 無 |
| C3 | `docs/ai/gap/*.json` | 2.47 MB／21 檔 | 部分零引用、部分只被研究文件引用、部分有腳本讀 | 研究證據要留在 repo，還是只留 git 歷史／Actions artifact；有腳本讀的（`acd-outcomes.json`、`trajectory-0-12600.json`、`knight_fidelity*.json`、`acd-openings.json`）不能刪 | 部分有網站讀（`knight_fidelity.json` 由 `services/knightFidelity.ts` 讀），這些不在候選裡 |
| C4 | `docs/ai/optimization_loop.md` | 2.27 MB | 人讀的回合紀錄 | 舊回合要不要搬到 `docs/history/`（不刪，只拆檔）或只留摘要 | 無 |
| C5 | `data/sheets_export/阿瓦隆百科機器人_出題用.csv`、`機器人_模擬瓦.csv` | 2.00 MB／2 檔 | 零引用 | 機器人試算表的舊快照，沒有現行來源可以逐列比對；要確認現行試算表都有 | 無 |
| C6 | `content/_data/Win.yaml`、`Loss.yaml` | 1.18 MB／2 檔 | 零引用 | 玩家 × 局勝負矩陣，應該能從牌譜重算 | 無 |
| C7 | `content/_data/牌譜_backup.yaml`、`data/sheets_export/阿瓦隆百科_牌譜_backup.csv` | 0.65 MB／2 檔 | 零引用 | 703 局在現行資料，但另有 297 列沒有流水號、沒辦法比對 | 無 |
| C8 | 零引用研究腳本（TS 27〔`strongTableGap.ts` 已列 A5〕、Python 23、根目錄 `scripts/` 10，清單見第 4 節） | 0.51 MB／60 檔 | 零引用（含 `package.json`、workflow、import） | 研究文件把它們當「怎麼重跑」；刪了文件裡的指令會失效 | 無 |
| C9 | `assets/templates/4.png`、`5.png`、`7.png`、`9.png`、`assets/素材/*.html` | 0.29 MB／6 檔 | 零引用 | 是否還要當素材原檔 | 無 |
| C10 | `research/avalon_inference_v0_2/`＋`avalon-research-v0-2.yml` | 0.13 MB／26 檔 | workflow 自己測自己 | 推論研究要不要留 | 無 |
| C11 | `.github/workflows/delete-branches.yml` | 小 | 手動 | 跟 `branch-cleanup.yml` 是否合併成一個 | 無 |

小計約 15.7 MB、124 檔（不含 C11）。

### 不建議刪（列出來避免重複討論）

- `packages/server/assets/fonts/NotoSansTC-Medium.ttf`（7.1 MB）：伺服器畫圖要用。可以改成子集字型來縮小，那是另一件事。
- `packages/server/analysis_cache.json`、`games_cache.json`、`records_cache.json`、`game_db.json`、`sim_bank.json`：每晚產生、線上在讀。
- `src/ai/priors/*.json`：執行期動態讀（見第 2.5 節）。
- `assets/threads/logo.png`：與網站 logo 重複但伺服器需要。
- 站長 12/05 裁定保留不動：`docs/ai/rsi/**`、`packages/server/scripts/knights/**`、`arena/`、`avalon-game-records/**`。

## 7. 這輪沒做的不刪檔整併（原因）

- **離線腳本改讀總庫、AI 三張表預設改 `gamedb`、強者定義換成站長裁定版、解析器只留一套**：都會改輸出或 AI 行為，要逐局比對與驗收；且分別和進行中的 #486、#428、#450、#443、#445 重疊，先讓那些 PR 收斂，避免兩邊各做一半。
- **`games_cache`／`records_cache` 改成從總庫產生**（把第 1 階段的方向轉正）：要改每晚 workflow 的順序與 Python 匯出，影響網站數據，需要先有逐局比對工具；建議排在 #450（單一解析器）之後。
- **`RED_ROLES`／`seatLabel` 收斂到 `packages/shared`**：碰到 `GameServer`、練習局、模擬瓦等很多人正在改的檔，等 Wave 0 合完再做。

## 8. 順手看到的（另案）

- 每晚 `refresh-analysis-cache.yml` 12/08 在「Preview the refresh (dry run, diff vs the committed cache)」步驟失敗，12/07 之後快取沒更新。
- `knights-weekly-refit.yml` 12/06 失敗；`rsi-guard.yml` 最近一次 `startup_failure`。
- `INTEGRATION.md` 第 1 節多處已過時（見第 1 節第 0 階段），#447 在改。
