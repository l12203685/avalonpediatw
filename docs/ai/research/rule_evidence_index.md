# 正式規則與研究證據來源索引（#418）

基準 main：`ad50c012491f924b1f20f0ee36251a99e561abfc`，2026-12-05。沿用 [#51 全系統整合](https://github.com/l12203685/avalonpediatw/issues/51)、[#358](https://github.com/l12203685/avalonpediatw/issues/358) 與待合併 #411，不新造百科規則正本。本文是導航索引，不搬檔、不刪檔、不改裁定。

## 權威範圍與更新責任

| 資料 | 權威範圍 | 版本／狀態 | 建議維護責任 |
|---|---|---|---|
| [系統整合計畫](../../architecture/INTEGRATION.md)、[sources.json](../../architecture/sources.json) | 資料血緣及五個正本的目標 | 2026-11-17 盤點，部分備註後續更新；不能當即時狀態 | 核心資料作者 |
| [站長決策索引 #307](https://github.com/l12203685/avalonpediatw/issues/307) 與逐張正式裁定 | 政策、例外、採用決策 | 依各條原始裁定及日期 | 站長；AI 轉錄不冒充裁定 |
| [optimization_loop.md](../optimization_loop.md) | 歷史研究、實驗與裁定索引 | main，累積歷史 | 研究作者；不當作即時預設 |
| [AgentTuning.ts](../../../packages/server/src/ai/AgentTuning.ts) | 程式預設、解析及環境覆寫 | main；真人/AI桌仍須查呼叫者 | 核心作者 |
| [wiki_sop_map.md](../wiki_sop_map.md) | 180列 SOP 與實作對照 | 標示 2026-11-16 重查；有未重查列 | 規則映射維護者 |
| [wiki_data.json](../../../packages/server/wiki_data.json) | 站上百科內容（實際產生管線待查） | main；#51 Markdown 遷移目標不能當已完成 | 百科編輯與資料作者 |
| [wiki_gaps.md](wiki_gaps.md) | 觀念卡與百科/規則缺口 | #358 已完成；當時 40篇、109卡 | 研究維護者 |
| [#411 rules.tsv](https://github.com/l12203685/avalonpediatw/blob/ff6e35df9e9d6e75257c1cb6bbf1aa3473e14045/docs/ai/wiki_coverage/rules.tsv) | 476條規則的機器可讀覆蓋 | 未合併；由 build.py 產生 wiki_full_coverage.md | #411 原作者 |
| [#413 iron_logic_full.md](https://github.com/l12203685/avalonpediatw/blob/35da9eed96f64e498ecc5510715741bca3f8feb7/docs/ai/iron_logic_full.md) | 鐵邏輯規則、例外與測試 | 未合併 | #413 原作者 |
| [#410 consensus_layer.md](https://github.com/l12203685/avalonpediatw/blob/bdfd4abac81973de428b07dd2de62836c4032fcf/docs/ai/consensus_layer.md) | 五格共識及其實驗 | 草稿；預設關 | #410 原作者 |
| [#409 ibr.md](https://github.com/l12203685/avalonpediatw/blob/a7de67251c0b0ad82b6804d6980ffd717079ddb8/docs/ai/rsi/redblue/ibr.md) | 紅藍對抗實驗 | 未合併；不代表正式策略 | #409 原作者 |

## 五個正本與全系統下一步

#51 的目標是牌譜總庫、玩家表、百科文章庫、策略總表、站上對局紀錄；各自生成衍生資料，採穩定 ID 串接。sources.json 的 sim-bank 備註已有 2026-11-20 從 game_db 重建的紀錄；INTEGRATION.md 仍描述舊 sheets_cache，因此應重新核對實際生成腳本/工作流程，而非把兩份文字直接合併。其餘消費端遷移狀態未知。

| 重複維護候選 | 建議 |
|---|---|
| SOP map、覆蓋表、鐵邏輯表 | 保留各自權責；以規則穩定 ID 對照，不複製正文；映射不可假定一對一 |
| 觀念卡與百科文章 | 卡片引用 article ID、section、hash；沿用 #358 驗證，不再建立一套卡片全文 |
| 歷史研究與正式設定 | 每筆研究記錄保留 base SHA、樣本、候選、結果、是否採用；正式行為以實際程式及桌別覆寫確認 |
| 靜態數據與即時數據 | 凍結快照顯示日期與來源版本；動態統計引用同一來源，不能將歷史快照改稱即時 |
| 統計、題庫、AI訓練 | 使用同一穩定局號及資料版本，但分真人、模擬、訓練與測試集；明確排除不適合訓練的資料 |

## 驗收與資料規則

新策略記錄至少具備 rule_id、article_id/section、decision_ref、code_ref、tuning_key、evidence_ref、dataset_version、scope、status。衝突列保留兩方來源與正式裁定，不自動改規則；策略 ID 不重編，舊 ID 保留別名。建立連結檢查、版本固定、輸出一致性測試；本索引所有主來源已由 GitHub 讀取，未全面掃描舊檔消費者或執行完整建置。公開內容只使用座位及彙總數據，不含玩家名字、暱稱、聊天、私人牌譜或密鑰。清理需確認無讀取者及站長另行批准，現階段不刪除任何來源。

## 下一批工作（建議，非新增任務）

1. 由 #51 核心作者核對五正本的現況與來源圖（產生器→快照→讀取者），補目前版本。
2. #413/#410/#409/#411 先整合，將 #411 覆蓋表用引用連結到研究與正式裁定。
3. 驗證網站、Discord/LINE、模擬瓦及 AI 使用相同規則／資料版本；不同桌規明示 scope。
4. 只有平行資料一致、引用無斷鏈、回歸測試通過後，提出封存與刪除清單。