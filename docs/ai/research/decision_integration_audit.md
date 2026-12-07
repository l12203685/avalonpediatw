# 決策模組與鐵邏輯整合相依盤點（#416）

基準 main：`ad50c012491f924b1f20f0ee36251a99e561abfc`；2026-12-05。本文為原始碼靜態審查與研究建議，不是站長新裁定，不代表已整合或已跑自我對打。只新增本文。

## 版本與相依

| PR | head | 範圍 | 順序／風險 |
|---|---|---|---|
| [#413](https://github.com/l12203685/avalonpediatw/pull/413) | 35da9eed96f64e498ecc5510715741bca3f8feb7 | IronRead、IronGate、一般與個人騎士及湖、INV-IR | 基礎硬規則；先驗證再由核心作者整合 |
| [#410](https://github.com/l12203685/avalonpediatw/pull/410) | bdfd4abac81973de428b07dd2de62836c4032fcf | 已納入 #413，五格共識；預設關 | #413 合入後只保留共識增量，避免重套鐵邏輯 |
| [#409](https://github.com/l12203685/avalonpediatw/pull/409) | a7de67251c0b0ad82b6804d6980ffd717079ddb8 | 紅藍輪流最佳回應、策略池、行為混合 | ForwardAgent、AgentTuning 與 #410/#411 重疊；新開關預設關 |
| [#411](https://github.com/l12203685/avalonpediatw/pull/411) | ff6e35df9e9d6e75257c1cb6bbf1aa3473e14045 | 百科規則覆蓋與經驗開關 | ForwardAgent、LakePolicy、AgentTuning、wiki_sop_map 重疊；不得因覆蓋率直接啟用 |

相依順序建議：先確認 #413 的硬規則及 #410 的基底，後由核心作者以共同基準整合 #409/#411；不指定尚未驗證的強制合併順序。每次整合後重新跑驗收，不使用舊 head 綠燈代替。

## 決策路徑與重複判定

依 #410 head 原始碼（以下行號對應該 head）：

| 入口 | 實際位置 | 判定 |
|---|---|---|
| ForwardAgent | forward/ForwardAgent.ts:787 共識票與刺殺、813 鐵規則、890/1066 共識派隊 | 統一最後合法性檢查，決策前置與後置不同責任 |
| HeuristicAgent | HeuristicAgent.ts:887、984 | fallback 及湖亦需守硬規則；不可只保護 ForwardAgent |
| KnightAgent | arena/knightAgent.ts:292、464、500 | 殘差／風格改動後再次檢查屬必要，不是可刪重複 |
| LakePolicy | LakePolicy.ts:211 共識、227 合法目標、490 宣告 | 目標集合先約束、宣告再驗證；不能混成單一投票規則 |
| IronRead / IronGate | ai/IronRead.ts、ai/IronGate.ts | 推論與動作限制應分離；由共用純函式維持規則 |
| ConsensusLayer | ai/consensus/ConsensusLayer.ts、ConsensusTeam.ts | 五格及來源信心，不得把低命中率經驗升格成必然 |

來源：[ForwardAgent](https://github.com/l12203685/avalonpediatw/blob/bdfd4abac81973de428b07dd2de62836c4032fcf/packages/server/src/ai/forward/ForwardAgent.ts)、[LakePolicy](https://github.com/l12203685/avalonpediatw/blob/bdfd4abac81973de428b07dd2de62836c4032fcf/packages/server/src/ai/LakePolicy.ts)、[KnightAgent](https://github.com/l12203685/avalonpediatw/blob/bdfd4abac81973de428b07dd2de62836c4032fcf/packages/server/src/arena/knightAgent.ts)、[HeuristicAgent](https://github.com/l12203685/avalonpediatw/blob/bdfd4abac81973de428b07dd2de62836c4032fcf/packages/server/src/ai/HeuristicAgent.ts)。

### 約束契約

公開硬證據（任務張數、湖宣告的條件推論、紅方人數）與角色私有證據分開；第三方僅能以公開資訊假設被讀者為好人。#413 的紅方例外為已曝光或可直接取得值得的勝利機會（具體依規則表）；保護局需要兩張失敗，不可把「有一紅」等同必敗。#410 的行為線索只到偏紅／偏藍、獨立證據需去重；共識結論不能蓋過任務及湖推論。正式裁定與研究門檻衝突時交站長，不能自行改裁定。

## A1/A2 研究與整併驗收

[ibrMetrics.ts:197–225](https://github.com/l12203685/avalonpediatw/blob/a7de67251c0b0ad82b6804d6980ffd717079ddb8/packages/server/scripts/knights/rsi/ibrMetrics.ts#L197-L225) 的 redAfterFail 以「曾在有失敗牌的任務隊上的紅方」去重，計算整局行動後平均 P(紅)，不是實際出牌者辨識正確率。sabotage 是有紅隊中 failCount>0 的比例，保護局有一張失敗仍可能成功。後續建議固定資料集、分角色／比分／任務張數／公開確定性，分開量測：前後時點 P(紅)、Top-k 辨識、後續被派率、實際任務失敗率、最終勝率。避免以事後身份或任務牌個別來源作為決策輸入。

第 88 回合原刺客 +1.73pp、重新擬合刺客 -1.74pp（兩組各自比較基準；[r88 文件](../gap/r88-merlin-ev.md)）。梅林候選以 P(三藍且存活 | 合法資訊, 行動) 為主；對手重新擬合必須分離訓練/驗證。不得為降低暴露而放棄必勝機會。先與原研究組協調，不重做已有候選。

## 回歸清單（待執行）

1. 同一虛構局，走 ForwardAgent、HeuristicAgent、KnightAgent，核對派隊、投票、湖、宣告的最終不變量及例外。
2. 保護局一張失敗、強制局、紅方曝光、紅方立即獲勝、還湖、空合法候選集；全部以合法角色視角測試。
3. 關閉共識與新研究開關時，以固定 seed 比較 #413 整合基準的逐局雜湊；不可宣稱與尚未包含 #413 的 main 相同。
4. 殘差層刻意提出不合法動作，驗證後置守門；合法動作不被無故替換。
5. 對相交開關做單項與成對交互驗證；自我對戰配對種子、新種子確認、真人時間切分、對手反制；確認 A0/A1/INV-IR 等不變量零違反。
6. 確認資料來源、權限、平均與 P95 決策延遲；以實測決定是否整併。

目前只完成上述原始碼審查及規格，未執行完整遊戲、CI 或部署。無受保護程式修改。