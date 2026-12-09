# Wave 0 冷啟動比對（GitHub Actions 版）

把「基準版 vs 候選版」的冷啟動確定性比對（12 種設定 x N 局，要求逐格完全一致）搬到 GitHub 上平行跑。
工作流程在 `.github/workflows/wave0-compare.yml`，只能手動觸發（`workflow_dispatch`），不需要 secrets，只讀程式碼。

## 怎麼按

Actions 分頁 -> `Wave 0 cold compare` -> Run workflow。欄位：

| 欄位 | 預設 | 意思 |
|---|---|---|
| base_ref | `eacaf0732...`（#473 的第一個父提交） | 基準版。這個提交本身就是「main + claude/tuning-audit」合併後的樣子 |
| cand_ref | `db98ec601...`（#473 的 head） | 候選版 |
| games | 1000 | 每種設定的局數，總格數 = 12 x 局數 |
| seed | 20261207 | 種子 |
| tool_ref | `claude/tuning-audit` | 提供 wave0 工具的 ref；兩邊都用這一份覆蓋，確保工具相同（工具進 main 後可改成 `main`） |
| segments | 2 | 每種設定的局數切成幾段平行 |

## 它做什麼

1. `plan`：驗輸入，算出矩陣（邊 x 12 種設定 x segments 段）。預設 2 x 12 x 2 = 48 個 job。
2. `cells`：每個 job 檢出一邊的提交、覆蓋 wave0 工具、`pnpm install`、打包 harness，然後一局一個全新程序（`env -i`，只留 TZ=UTC、LANG、W0_*）跑完自己那一段，把格檔上傳成 artifact。做法和 `packages/server/scripts/wave0_cold.sh` 相同。
3. `compare`：下載全部格檔，用 harness 驗每一格的來源（提交、原始碼雜湊、工具雜湊、打包檔雜湊、Node 版本）都和 manifest 相符，缺格就失敗，接成兩份 `cold.json`（附完成回條），跑
   `--compare base/cold.json cand/cold.json --strict --expect-start 0 --expect-games <games>`，
   把兩邊 sha256、格數、是否一致寫進 job summary，並把 compare 輸出上傳成 `wave0-compare-result` artifact。
   不一致時 job 失敗，summary 與日誌列出第一個不同的設定與局號。

## 多久

每個 job = 一次 install（有快取）＋打包＋ 局數/segments 局 x 一種設定。本容器 4 核在高負載下每格約 3 秒（單核）；GitHub 公開 repo 的 runner 是 4 核，預期一個 job（250～500 格）約 5～15 分鐘。公開 repo 同時最多約 20 個 job，所以預設 48 個 job 大約 40～60 分鐘跑完。每個 job 上限 350 分鐘。這些是估計，尚未在 Actions 上實測。

## 本機重現

`ops/wave0-compare/run_cells.sh`（跑一個設定的一段局號）和 `merge_compare.sh`（接格＋strict compare）可以直接在本機用，參數見檔頭註解。
