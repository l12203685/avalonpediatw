# 文獻 → 發現 → 開關／候選 → 量到的結果（紅藍互相剝削第 3 輪）

站長 2026-12-04 要求：跟阿瓦隆結構（不完全資訊、資訊不對稱的隊伍賽局）有關的文獻，各自推出能放進引擎的打法，全部當候選（預設關）
放進紅藍互相剝削（`docs/ai/rsi/redblue/ibr.md`「第 3 輪」），結果寫在這裡。

每一族怎麼量：族裡的開關進 PSRO 每一步的候選（`docs/ai/rsi/redblue/ibr_catalog.json` 標 `fam`），跟其他候選一起對**對手的元賽局 Nash 混合**
打成對比較（粗篩 2,000 局 → 新種子確認 3,000 局 → 必要時 20,000 局）。「最好的剝削」= 這一族在每一步粗篩裡最好的候選比自己的元賽局混合多贏幾個百分點；
「採用」= 顯著勝過（成對 95% 區間不含 0）而加進族群。全部開關預設 0（關），引擎預設值不動。

<!-- PAPERS-RESULT -->

| 優先 | 文獻 | 發現（跟阿瓦隆的對應） | 我們的開關／候選 | 量到的結果 |
|---|---|---|---|---|
| 高 | Jacob et al. 2022「Modeling Strong and Human-Like Gameplay with KL-Regularized Search」（piKL）；Bakhtin et al. 2022 Cicero | 最佳回應同時要強、又要像人：最大化 勝率 − λ·KL(策略 ‖ 從真人學的策略)。純最佳回應容易找到「很怪、可以被反剝削」的偏離。 | 不是一個開關，是**選最佳回應的分數**：PSRO 每一步排序與採用用 剝削 − λ×ΔKL（`ibr.ts` `scoreKl`；KL = 這一方每個情境的投票／出牌頻率對真人表，`ibrMetrics.ts` `klToHuman`）。真人表 = 第 1 項的真人模仿表（`src/ai/HumanMimic.ts`，前一半局擬合）。λ 掃描 0／0.5／1／2／4（每一步報告裡「λ 掃描」表），實跑 λ = 1 勝率／nat。 | 見 `ibr.md` 第 3 輪結果「λ 掃描」 |
| 高 | Farrell & Gibbons 1989「Cheap Talk with Two Audiences」；Crawford & Sobel 1982 分割均衡 | 梅林的訊號同時被忠臣（要幫的人）和刺客（要躲的人）聽到。有兩個聽眾時，訊號要粗、只在真的會改變結果的決定上放，其他時候安靜。 | `merlinPivotalRB = θ`（`RsiRedBlueR3.ts`）：梅林的異常票（內黑、外白）只在「這一票關鍵」（其他人的贊成數剛好卡在過半邊上；其他人的贊成機率 = 真人表＋梅林看得到的紅）的機率 ≥ θ 時投；不關鍵就投正常票；任一方聽牌時不動。量：梅林洩漏位元（刺客學到梅林是誰）vs 梅林票的訊號位元（I(梅林的票; 隊上有紅)）。 | 見下方「結果」 |
| 高 | Kamenica & Gentzkow 2011「Bayesian Persuasion」（刺客是竊聽者） | 忠臣的「模仿梅林」是刻意加的雜訊：選一個雜訊率，讓刺客對梅林的後驗壓在目標以下、忠臣付的勝率代價最小。不是固定 0.2。 | `loyalMimicMerlinRB` 掃描 0.05／0.1／0.15／0.2／0.3／0.45／0.6（清單標 `sweep`，同一步全部當候選；連續範圍 [0, 0.7] 也給演化搜尋）。 | 見下方「結果」 |
| 高 | Brown et al. 2020 ReBeL（公開信念狀態）；站長的「公開 vs 私有」 | 紅方要看自己的動作讓**公開**信念（大家認為我是紅的機率）跳多少；不關鍵的時候挑跳得少的動作。目標：紅方出失敗後被認出 93% → 真人 82%；紅方外白 4% → 7.6%。 | `redPublicVoteRB = κ` 位元：這一票的公開對數概似比（真人表：log2 P(票 \| 紅, 公開情境) − log2 P(票 \| 藍, 公開情境)）> κ、另一個選擇比較少、沒人聽牌 → 換。`redPublicCardRB = τ`：單獨上任務、沒人聽牌、出失敗後公開視角給我的 P(紅) ≥ τ → 藏。 | 見下方「結果」 |
| 中 | von Stengel & Koller 1997 隊伍 maxmin；Celli & Gatti 2018 TMECor（對抗隊伍賽局） | 藍方不能私下講話，公開的慣例（3＋1、照派、湖說好就跟著派…）就是事前的相關裝置。每一個慣例的價值 = 藍方單獨關掉它少贏多少；紅方可以剝削慣例。 | 藍方「關掉慣例」候選（`fam: conv`）：`teamReuse=false`（照派成功的隊）、`goodVouchFollowUp=false`（湖說好就跟著派）、`goodReuseExact=0`（整隊照派）、`goodTailVote=0`（尾派投白）、`exactCopy93=0`（完全照派）。只改藍方座位。剝削量為負 = 這個慣例對藍方的價值。 | 見下方「結果」 |
| 之後（只記） | Serrino et al. 2019 DeepRole；Carminati et al. 2023「Hidden-Role Games: Equilibrium Concepts and Computation」 | 在小的抽象（例如五人局、只有派隊與投票）上用 CFR 算精確均衡，拿來檢查啟發式。 | 還沒做。建議：五人局抽象 + CFR，對照 `ibrAnchors.ts` 的三個退化錨點。 | — |
| 之後（只記） | Bikhchandani, Hirshleifer & Welch 1992 資訊瀑布 | 照派／跟票的瀑布。 | 第 96、97 回合已經做（`copyDiscount55`、`entropyCascade97`）。 | — |

## 另外兩族（不是文獻，同一輪一起量）

| 族 | 來源 | 開關 |
|---|---|---|
| 真人模仿 | 真人十人局 2,271 局（照日期切半，前一半擬合、後一半樣本外驗證：`docs/ai/rsi/redblue/human_mimic.md`） | `humanRedVoteRB`、`humanBlueVoteRB`（＋`humanBlueVoteRolesRB`）、`humanRedCardRB` |
| 百科 | `docs/avalon-wiki`：〈紅方基礎原則〉外白與人設、出者恆出藏者恆藏＋位階法、公開視角越正確紅方越糟；〈外白 - 為什麼不該亂開〉自己有派票回合時開外白是常見錯誤；〈梅林〉梅林放多少資訊看好人的共同知識 | `redBlueHabitRB`（新）、`noWhiteBeforeLeadRB`（新，兩方）、`redPairOne78=7`＋`redPairOne78Who=2`、`roleCK97=2`（紅）、`merlinCK97`、`roleCK97=1`（派西） |

## 結果

（跑完後填；每一族在每一步的最好剝削見 `ibr.md` 第 3 輪結果的「各候選族粗篩最好的剝削」表。）
