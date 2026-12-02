# 隱藏身分遊戲 AI 文獻 → AI騎士可驗證研究規格

> Issue [#279](https://github.com/l12203685/avalonpediatw/issues/279)；研究基準：2026-12-02 `main` `f8eacee7aaa5aaa986cdfee5741be9df15f9ecc4`。本文只提出研究／工程假說，**沒有實作 AI 核心、沒有跑新一輪自我對打，也不宣稱模型已提升**。論文的勝率僅能描述其原研究環境，不是 10 人阿瓦隆的可轉移預測。

## 0. 先說結論與投資順序

**最值得先做：E1「條件化世界權重」與 E2「湖中資訊價值」的隔離實驗；其次 E3「角色分層的 ToM／策略訊號」；LLM 與完整 CFR 不應先重寫上線。** 這是基於目前程式的落地成本與三代 RSI 未過門檻而提出的研究優先順序，**不是已觀察到改善的排名**。

- 這是 **10 人、合作與對抗混合、角色資訊不對稱** 的遊戲；ReBeL 等演算法在「兩人零和」的理論保證不可直接宣稱適用本專案。
- 對自己的決策，世界採樣只允許符合當時角色可見資訊的配牌。不能把真實世界身分、將來的任務結果、其他人的私牌、未公開湖結果餵給決策者。
- 強度、真人相似度、硬規則、情報洩漏風險應**同時**看，不以「模擬勝率提高」代替所有驗收。
- 推論與發布的最小增量是 **可關閉的開關 + 同種子配對評估 + Claude 複核**；未符合固定 gates 時維持 v4。

## 1. Repo 現況：對應的模組與研究失敗模式

以下路徑依本次 `main` 核對，當次僅唯讀，不修改這些程式。

| 現有能力 | 主要路徑 | 現有用途／研究接點 |
|---|---|---|
| 觀察／機率世界 | [`src/ai/belief/BayesBelief.ts`](../../../packages/server/src/ai/belief/BayesBelief.ts)、[`src/ai/belief/Certainty.ts`](../../../packages/server/src/ai/belief/Certainty.ts) | 以公開票／任務／湖中資訊及合法視野維護信念；可新增後驗加權，而非推倒重做 |
| 前瞻、角色解讀 | [`src/ai/forward/ForwardAgent.ts`](../../../packages/server/src/ai/forward/ForwardAgent.ts)、[`src/ai/forward/ToMReverseEngine.ts`](../../../packages/server/src/ai/forward/ToMReverseEngine.ts) | 決策候選評分及對他人信念的反推；可加角色有別的 ToM 分數 |
| 規則與可見性 | [`src/ai/ObserverRules.ts`](../../../packages/server/src/ai/ObserverRules.ts)、[`src/ai/LakePolicy.ts`](../../../packages/server/src/ai/LakePolicy.ts) | 角色視野、表壞認定、湖中合法目標與規則護欄；新候選不得繞過 |
| AI騎士 模仿層 | [`src/arena/knightAgent.ts`](../../../packages/server/src/arena/knightAgent.ts)、[`src/arena/imitation4.ts`](../../../packages/server/src/arena/imitation4.ts) | 全體 v4/v5 與每人殘差層；候選只能經守門後替換動作 |
| RSI 搜尋／反事實世界 | [`scripts/knights/rsi/expertIter.ts`](../../../packages/server/scripts/knights/rsi/expertIter.ts)、[`hooks.ts`](../../../packages/server/scripts/knights/rsi/hooks.ts) | 第 2 代起為決策取 4 個角色相容世界；**目前近似均勻抽樣而非依其行為加權後驗** |
| 門檻與重播 | [`scripts/knights/rsi/evaluate.ts`](../../../packages/server/scripts/knights/rsi/evaluate.ts)、[`fidelityCompare.ts`](../../../packages/server/scripts/knights/rsi/fidelityCompare.ts)、[`docs/ai/rsi/gates.json`](../rsi/gates.json) | 使用原有固定門檻；研究者不得為讓實驗過關而修改 |
| 研究史 | [`docs/ai/rsi/README.md`](../rsi/README.md)、[`docs/ai/optimization_loop.md`](../optimization_loop.md) | 已知搜尋目標稀疏、策略融合（strategy fusion）與真人分布差異；三代未通過，不等於所有自適應方法無效 |

**根本問題（依現行程式核對）**：`expertIter.ts` **已經對每個候選動作累加所有抽樣世界的勝場**（`wins[ci] += ...`），再以 `wins / worlds.length` 比較候選，亦即先算 `argmax_a mean_s Q(s,a)`，**並沒有**先選出「每個世界各自最好的動作」再聚合。文獻中 `E_s[max_a Q(s,a)] != max_a E_s[Q(s,a)]` 是需要防範的 **strategy fusion** 概念差異，不能把左式誤認成目前程式的實作。

真正的 **hindsight／資訊洩漏風險** 在於抽樣：`--worlds 1` 為預設值，**只使用真實發牌世界**；`--worlds K>1` 的 `sampleWorlds` 也**固定將真實世界放在第 0 個樣本**，其餘 `K−1` 個世界從符合硬約束的配置近似均勻抽出。當 `K=4` **且成功抽滿四個世界**時，真實世界占 **1/4 的經驗權重**；若合法替代世界不足、未抽滿四個，真實世界占比甚至更高，這都不是由該角色當下觀察推算出來，仍構成答案後見偏差；另外，這些替代世界尚未依當時可觀察的派隊、投票等行為加權。E1 必須分別消除此真實世界強制納入、驗證合法視野，再測試行為條件化世界權重，而非修正一個並不存在的「先逐世界取最佳動作」聚合錯誤。

## 2. 文獻比較與 10 人局可轉移性

**計算成本標示是工程規劃級別，不是論文實測在本 repo 的耗時**：低＝現有 CPU 管線與小量離線抽樣可試；中＝需更多配對模擬、資料或小模型訓練；高＝大型自我對打／GPU／LLM 推論成本；極高＝完整模型重訓及多玩家賽局求解。每一項均需在本 repo 量測才可估正式預算。

| 方法與原始出處 | 核心機制 | 10 人局適用性與限制 | 資源 | 可接模組／最小 A/B |
|---|---|---|---|---|
| **DeepRole**：Serrino et al., NeurIPS 2019 [原文](https://proceedings.neurips.cc/paper/2019/hash/912d2b1c7b2826caf99687388d2e8f7c-Abstract.html) | CFR＋深度價值網路，對共同角色世界做演繹推理與自我對打 | **直接研究 Avalon，但論文實驗是 5 人局**；不等於其計算量與行為可直接擴到 10 人複雜角色／湖規則 | 高 | `BayesBelief.ts` 加結構化世界權重；`expertIter.ts` 做小局面近似比較，而非立刻重做 DeepRole |
| **MCCFR**：Lanctot et al., NeurIPS 2009 [原文](https://proceedings.neurips.cc/paper_files/paper/2009/hash/00411460f7c92d2124a67ea0f4cb5f85-Abstract.html)；**Deep CFR**：Brown et al., ICML 2019 [原文](https://proceedings.mlr.press/v97/brown19b.html) | 用反事實遺憾最小化近似資訊集合策略；Deep CFR 用網路近似全樹 regrets | 可用於縮小後的派隊／投票子賽局；十人混合合作局不是可直接照搬的兩人對抗賽局，需自定團隊效用與資訊抽象 | 高～極高 | `expertIter.ts` 用「資訊集合上的平均策略」作小規模對照，不直接替換生產決策 |
| **ReBeL**：Brown et al., NeurIPS 2020 [原文](https://ai.meta.com/research/publications/combining-deep-reinforcement-learning-and-search-for-imperfect-information-games/) | 公共信念狀態（public belief state）＋局部搜尋＋強化學習，避免對每個隱藏世界各自作決策 | **理論收斂保證限定兩人零和**；10 人局可借鑑「以資訊集合評值」，不能聲稱 Nash 收斂 | 極高（全模型）；中（局部借鑑） | `BayesBelief.ts` → `expertIter.ts` 的共享公共信念評值；比較資訊集合選擇 vs 逐世界最大 |
| **NFSP**：Heinrich & Silver 2016 [原文](https://discovery.ucl.ac.uk/id/eprint/1523603/) | Best-response RL 和平均策略（行為複製）雙網路，以混合近似穩定博弈策略 | 可借鑑「強化效用」不吞掉「真人似真」的雙目標與平均策略，但多人團隊不保證兩人零和結論 | 高 | `imitation4.ts` 保留真人錨；在 `fit_v5.py` 的搜尋樣本份額 0.05／0.1 等做消融 |
| **CICERO**：Meta FAIR, Science 2022 [原文](https://pubmed.ncbi.nlm.nih.gov/36413172/)／[研究專頁](https://ai.meta.com/research/cicero/) | 將對話模型、他人意圖預測與策略規劃耦合，使對話服從行動計畫 | 多人合作對抗的思想可用，但 Diplomacy 非 Avalon；須考慮玩家發言資料授權、隱私與上線延遲 | 極高（原架構）；低～中（結構化訊號） | `ToMReverseEngine.ts` 接收**經授權且去識別的**公開訊號；無授權時保持純公開行為特徵 |
| **Werewolf RL Language Agents**：Xu et al., ICML 2024 [原文](https://proceedings.mlr.press/v235/xu24ad.html) | LLM 產生多種合法語言／動作候選，RL 策略選擇，減少只靠 LLM 的偏好 | 10 人局候選產生可借鑑；但不能直接拿「語言喜好」當合法角色世界之真相 | 中～高 | `ForwardAgent.ts` 在原候選集加入多樣性，再由固定規則＋分數選擇；離線無語言測試先行 |
| **Werewolf Thinker**：Wu et al., arXiv 2024 [原文](https://arxiv.org/abs/2402.02330) | 語言模型外掛獨立的演繹 Thinker；LLM 不獨攬狀態邏輯 | 可借鑑「演繹與語句分層」，不應先增加昂貴 LLM 主控 | 中 | `InterpretationModule.ts`＋`Certainty.ts` 做邏輯特徵，先比較解讀正確率 |
| **AvalonBench**：Light et al., 2023 [原文](https://arxiv.org/abs/2310.05036)／[官方測試環境](https://avalonbench.github.io/) | Avalon 多代理測試環境＋角色提示／ReAct agent 與規則 bot 比較 | 可用作獨立壓力案例；外部測試規則、發言設定與本專案 10 人規則不一定相同，不可直接比較勝率 | 中 | 做同一資訊點的角色一致性測試；先記錄規則差異與 seed，再評估能否移植 |
| **STRATEGIST**：Light et al., ICLR 2025 [原文](https://proceedings.iclr.cc/paper_files/paper/2025/hash/439dbffb7a044ee4b636babff57d4994-Abstract-Conference.html)／[作者網站](https://llm-strategist.github.io/) | LLM 以反思改寫上層策略文字，低層 MCTS 執行，再以自我對打回饋選擇 | 正好對應 RSI 的「提出少量明確假說→有限反事實檢驗」；若未鎖驗收器很容易針對評估過擬合 | 中～高 | `docs/ai/rsi/META_AGENT.md` 與 `expertIter.ts`；**每一代只改一個開關**，固定 gates 不可改 |
| **GRAIL**：Rahimirad et al., **ACL 2026** [原文](https://aclanthology.org/2026.acl-long.1497/)／[官方程式](https://github.com/shahabrrad/Bayesian-Avalon) | 結構化機率圖處理隱藏身分信念，LLM 專做互動與語意；在其研究環境可節省大型推論負擔 | 與本 repo 的 Bayes＋規則引擎高度相容，**不能把原文報告的受控真人局勝率視為本專案的預測** | 中 | `BayesBelief.ts` 加相容世界的可解釋權重；對照均勻世界與現有機率推理 |
| **Avalon Long-Horizon NLU**：Stepputtis et al., EMNLP 2023 [原文](https://aclanthology.org/2023.findings-emnlp.748/) | 將長段多人發言與遊戲歷史結合做身分推論，研究真人欺瞞與說服 | 論文只有 20 個六人真人局，資料量／規則和本 repo 不同；可作**授權後**解析訊號的標註設計參考 | 中 | 離線語句標註資料字典；不要把原始對話存進公開 repo，也不要無授權做大規模訓練 |
| **Avalon-ToM-Bench**：Chen et al., arXiv 2026 [原文](https://arxiv.org/abs/2608.09638)／[官方程式](https://github.com/yenshan0530/Avalon-ToM-Bench) | 依「認知／動機 × 推論／行動」的 ToM 四類查核視角與意圖，而不只看最後勝率 | 很適合產出 10 人局的**視野投影單元測試**；不能用抽象題庫準確率代替真實派隊表現 | 低～中 | `ToMReverseEngine.ts`＋`ObserverRules.ts`；四種視角測試與角色隔離測試 |
| **AVCORP**：Saad et al., 2026 年 11 月 arXiv [原文](https://arxiv.org/abs/2611.10176) | 用溝通理論／ToM 標註 Avalon 的欺瞞語句並測試偵測器 | **近期預印本，證據尚須獨立再驗證**；若要用對話，必須授權與匿名，先做解析器離線 QA | 中～高 | 建立可選的匿名特徵介面；先做公開／私人資料邊界與誤判測試 |

### 文獻外推的三項重要限制

1. **人數**：DeepRole 的強結果是五人；相關 Avalon/NLU 論文也常是五人或六人版本，不能把單篇論文描述成已驗證 10 人完整規則。
2. **行動與對話**：本 repo 的主要能力是結構化派隊、投票、任務與湖中；CICERO 或 LLM Werewolf 的「會說話」不是等同「會做正確決策」。
3. **對抗均衡**：同陣營合作但有私有資訊、隊內效用／策略不同；MCCFR、ReBeL 在其假設下有理論收斂，搬進多人 Avalon 後應改用**經驗對手集強健度**與實際可重播測試，不宣稱已解出 Nash。

## 3. 統一實驗規範（不准先調 gates）

**輸入觀察** `obs_i(t)`：當時公開提議／投票／任務結果／湖的合法宣告 ＋ `i` 自己當時可見的角色訊號。世界集合 `W_i(t)` 必須同時滿足當前已知硬約束（配牌、失敗張數、已公開證實的訊號等）；當下對手的私牌與未來行為只供**離線裁判**量結果，絕不可做政策特徵。角色不一致的世界一律剔除。

**對照**：`parent = main` 的現行 v4／被審變體的母體，在相同 10 人組合、合法局面和 paired seed 下評價。每一變體最多改一種主機制；與其他變體的交互作用後測，不把多個變數一起掃當成功。對手含原本的 34 騎士／角色分組（以實際 main 名冊為準）與至少一組未參與調參的對抗風格。資料分割需按**局＋日期**，不許同一局不同決策點跨訓練／測試。

**硬性檢核先於效果**：
- **A0**：藍方湖中照實；**A1**：紅方符合既定關鍵任務必出失敗；**藍方任務一定成功**。任一違反次數大於 0 → 不過。
- 藍方不得派入其**合法當時視野**已能證明的紅方；梅林／派西／忠臣等不得共用彼此未公開的身分特權；現行 `ObserverRules` 的表壞認定規範保持。
- 論文引用不是上線開關授權；研究只能加最小單獨開關，預設關閉，沒有私密資料出 repo。

**定量評估對齊 [`gates.json`](../rsi/gates.json)**：

| 項目 | 目前固定門檻／定義 | 研究另附觀測（不能代替 gate） |
|---|---|---|
| 10 人配對擂台 | 3,000 局、`seed=rsi-eval` | 分藍／紅／每角色、刺殺率、任務三藍率；每格 `n` 與 95% CI |
| 真人重播 | 固定 400 局；`fidelityMinPoints=100` | 派隊／投票／湖中各種行動，同局 cluster bootstrap |
| 真人相似度 | 有 ≥100 點之格，變體−母體 95% CI 上限 < 0 → 不過；只換模型還看時間切分樣本外 | 角色分層 `Fidelity`、湖中候選 top-k、資訊增益分布 |
| 強者真人三種結局參考 | 三紅 0.471、三藍刺中 0.212、三藍存活 0.317；三藍到達 0.529、刺中 0.400 | 以母體作配對差，不從單一比例武斷判強弱 |
| 分布距離 | 距離劣化的配對差 95% CI 下限 > 0 → 不過；`distSplit`、`dist3Blue` 點估計劣化 >0.02 亦不過 | 報三分布 TV distance、三藍率距離、刺中率距離 |
| 表壞認定 | 變體−母體違反率差 95% CI 下限 > 0 → 不過 | 分非強制局提議、贊成票、湖，列事件例數 |
| 固定評估器 | 不改 `docs/ai/rsi/gates.json`、`protected.txt`、main 版本評估器 | 暫存分支評分只供診斷，不得私改 gate |

**統計防錯**：對多個候選或份額做多重比較時應記錄測試總數、保留 hold-out，使用 Holm 或 BH 註明對應目的；主 gate 仍照固定 `gates.json`，不能「測十次挑最好的一個再報原本的 95% CI」。抽樣單位以一局為 cluster，避免同一局數十決策被誤當獨立樣本。分策略條件的少樣本用 Wilson／bootstrap CI，沒有資料明確標記 `n=0`。

## 4. 建議的五個可執行實驗（只提規格，尚未跑）

### E1 — 從「均勻世界」改成「依可觀測行為的加權世界」（P1）

- **動機／來源**：DeepRole、ReBeL、GRAIL；現行 `expertIter.ts` 的候選動作已在多世界勝場加總後取最佳，但 `--worlds 1` 預設只取真實世界；`--worlds K>1` 仍固定把真實世界納入第 0 個樣本（K=4 且抽滿時占 1/4，未抽滿時更高），其餘世界近似均勻抽樣，且未依可觀測派隊／投票／湖中行為條件化權重。E1 首先要移除真實世界強制納入造成的 hindsight 偏差，再測試加權後驗能否改善決策。
- **改動邊界**：只在未來獨立 PR 改 `src/ai/belief/BayesBelief.ts` 的觀察條件化權重讀取接口、`scripts/knights/rsi/expertIter.ts` 的 `sampleWorlds`／候選聚合；保留原母體世界抽法作 A/B。可先在研究腳本實作，不碰上場。
- **演算法**：先只依玩家當時合法資訊抽樣（**不固定塞入真實發牌**）；對相容世界採 `w(s|o_i) ∝ prior(s|role_i) × exp(sum_t log P(observed action_t|s, public prefix_t))`，以溫度／clip 防對手模型過度自信，對未見過的行為退回平滑。保留現行「每個候選跨世界聚合後選最佳」的決策形式，進一步比較 **`argmax_a sum_s w(s|o_i) Q(o_i,a;s)`** 與其均勻權重版本；不可退化為先在各世界挑最大動作。
- **預期**：湖中或派隊對手行為資訊更敏感；可能改善或惡化，尤其模型錯配時會過度推理。
- **測量**：1) 合法世界覆蓋、真實世界的 holdout log loss／校準（只由裁判在離線計算）；2) 真人重播湖／派隊 Fidelity；3) 同種子 3,000 局三結局與所有 gates；4) 推論時間 p50/p95、有效樣本數 `1/sum(w^2)`。**對照至少四組**：現行 `--worlds 1`（只含真實世界，作為有洩漏的歷史基準）、現行 `--worlds 4`（真實世界強制納入）、**`--worlds 4` 無真實世界強制納入的均勻相容抽樣**、同樣不強制真實世界的行為加權／溫度加權；前三組先隔離抽樣偏差，後兩組才比較後驗效益。禁止用同一批 holdout 既選溫度又驗收。
- **風險／回退**：真實人類習慣不同、把「投反對」誤判身份；任何校準變差或 gate 失敗，保持母體。禁止用裁判實際身份給即時權重。

### E2 — 湖中以「資訊增益＋後續決策效用」評分，不只即局勝負（P1）

- **動機／來源**：ReBeL 公共信念狀態、DeepRole 的條件化世界推理；RSI 現行湖中搜尋目標往往與真人不一致，原本結果訊號很稀疏。
- **改動邊界**：`src/ai/LakePolicy.ts`、`src/ai/forward/ForwardAgent.ts` 的**候選評分開關**；可先用 `expertIter.ts` 做離線 shadow score，不能修改 A0、合法目標與硬規則。
- **設計**：對合法目標 `j`，以自己的當時信念計 `IG(j)=H(W|o)-E_{z`P(z|o,j)}H(W|o,z)`，再加「資訊會改變下一次派隊/投票選擇」的有限步行動價值及公開揭露成本。真實湖結果在決策時未知，**必須對所有可能 z 加權**；藍方結果宣告照實。
- **對照**：`baseline` vs `IG only` vs `IG + decision value`。先用固定 4／8／16 個合法世界的敏感度比較計算量，不把更大世界數等同勝率提升。
- **測量**：湖中 top-1／top-k 真人 Fidelity、後續派隊選擇變化、湖中無效測試數、A0、ObserverRules、paired arena。若只讓 entropy 下降卻降低實戰表現，不應採用。
- **風險／回退**：追求熵過度、選擇真人很少去湖的目標而暴露身分。對梅林／派西／忠臣分開研究，不共享看不到的角色訊號。

### E3 — 層級 ToM：區分「我知道」、「對手以為」與「公開上合理」（P2）

- **動機／來源**：CICERO、Avalon-ToM-Bench、GRAIL；要降低梅林外露、派西異常跳人、紅方過度可預測的照派行為。
- **改動邊界**：`src/ai/forward/ToMReverseEngine.ts`，與 `InterpretationModule.ts`／`ForwardAgent.ts`；優先只在**合法派隊候選**上加一個可關的分數，不改角色真相與引擎硬規則。
- **設計**：由公開前綴推 `P_public(others believe X)`；再由自己合法視野形成 `P_private(X)`；比較候選行動在這兩個視角下的合理度（例如梅林選到乾淨隊但不能讓外界太容易根據其跳人推斷知道誰是紅）。僅模擬 **Level-0／Level-1**，不要直接遞迴到深層。
- **角色組**：忠臣、派西、梅林、紅方分別設獨立開關和對照；同場角色觀察邊界要有反例測試。
- **測量**：四類 ToM 視角題（採 Avalon-ToM-Bench 思路、使用本專案虛構狀態自行產生）、梅林被刺中率／三藍到達率、角色分 Fidelity、paired arena、硬規則與 `showBad`。若偵測指標升高但刺殺或母體分布惡化，照 gates 否決。
- **風險／回退**：自己知道的真相洩露到公開模型，或錯誤壓低合法優選。分離公開／私有投影的單元測試先於任何強度測試。

### E4 — 有授權才做的「對話 → 結構化訊號」，不讓 LLM 直接控制派隊（P2）

- **動機／來源**：CICERO、Werewolf RL Language Agents、EMNLP Avalon NLU、AVCORP、GRAIL。
- **改動邊界**：新增**離線**讀取已授權去識別資料的 parsing／特徵層，再用 `src/ai/forward/InterpretationModule.ts` 的**可選**公開訊號接口；未授權、解析失敗、低信心時 100% 回原始公開行為策略。
- **輸出規格**：每則語句最多輸出 `{speakerSeat, timestamp, claimedTeam, claimedRole?, accusedSeat?, voteIntent?, evidenceQuoteType, confidence}`，只傳**事前可讀到的公開語句解讀**；不能憑 LLM 生出「真實角色」欄；研究公開 repo 僅彙總，**不提交逐句原文、玩家名與對局私牌**。
- **測量**：離線人工審定的 F1／ECE、錯誤資訊穿越檢查、每局時間與 token 成本；有授權且夠多樣本後才比較是否對 400 局真人 Fidelity 有增量；最後仍需 3,000 局 gates。
- **風險／回退**：隱私、提示注入、模型把玩家話術當成事實、延遲。所有語句皆是**不可信輸入**；任何私密資訊洩漏直接中止，不能單靠 LLM 的敘述當證據。

### E5 — 對手多樣性與混合策略穩健度（P2）

- **動機／來源**：NFSP、Deep CFR、STRATEGIST；既有自我對打太容易對固定對手過擬合，或只對某種騎士風格有效。
- **改動邊界**：研究用 `scripts/knights/rsi/arenaEval.ts`／`evaluate.ts` 的**額外診斷報告**，生產 `imitation4` 不改；若新評估指標擬成正式門檻需另交人工 PR，**本研究不得修改 gates**。
- **設計**：每個候選對比 ① 現行母體對手、② 不同模仿程度的騎士／規則風格、③ 採用簡單且符合角色視野的剋制對手。對同一世界種子交換位置與陣營，對 `0% / 50% / 100%` 開關混合策略測試，固定其中 50% 由情境雜湊決定（同狀態可重現）。
- **測量**：每組樣本 `n`、兩陣營勝率差、最低分組表現、置信區間、對最弱對手以外風格的穩健度；同時檢查 `showBad` 與原本分布門檻。不能把最差分組一時的正向點估計當「已證明不受剋制」。
- **風險／回退**：多組多重檢定、擂台組成選擇偏差與過度擬合。研究版報告可增加，但**決策 gate 仍固定**。

## 5. 建議執行順序、資源閘門與驗收輸出

| 階段 | 要交付的東西 | 開始下一階段的條件 |
|---|---|---|
| S0：不跑新大回測 | E1 的合法世界／角色視野契約、E2 的湖中資訊效用公式、5 組實驗規格；本份文件即為研究規格 | Claude 核對來源、原模型介面與本次研究沒有越界 |
| S1：小規模隔離驗證 | E1 先做 10–50 個虛構資訊集合、各 4／8／16 世界的 deterministic fixture；E2 先做幾十個合法湖情境；附 fail-before/pass-after | **0** 角色資訊洩漏、0 A0/A1/藍方任務違反、決定性重跑一致 |
| S2：離線校準與重播 | 先固定超參數，再按日期切分／真人重播 400 局；固定母體、輸出分決策類型 95% CI | 不得出現 gate 的顯著 Fidelity 退步，且研究假說確實有可觀察的改善訊號 |
| S3：固定擂台驗收 | 依 `gates.json` 3,000 局、seed `rsi-eval`、配對 bootstrap 1,000 次；額外多對手表僅供診斷 | **全部 hard／fidelity／split／showBad gate 通過**；沒有為了過關而修改評估器 |
| S4：交叉審查 | 每個候選獨立 Draft PR，附變體 SHA、母體 SHA、資料版本、命令、seed、n、CI、前後差與回退方式 | Claude 技術複核、按專案 §5 交叉合併；涉及正式機重啟依部署規範另行處理 |

**停止條件**：任一硬規則違反、資料來源未授權、結果需要未來資訊才可重現、或必要測試無法建立可重現基線。若測出無效，保存實驗失敗記錄比強行讓搜尋繼續更符合 RSI 的可驗證性。

## 6. 優先注意的四個工程陷阱

1. **法律上的真人資料使用與公開 repo 隔離**：不能將授權以外的群組對話、原始牌譜、人名、私牌或服務憑證放到文件或 CI log；例如 E4 只可用去識別彙總。
2. **「觀察當下」與「離線裁判」不同**：策略算 `P(a|obs)` 時沒有真實隱藏世界；只可在回測後為計算分數與校準讀真實角色。透過「從真實世界先種下搜尋」也可能造成偏差，應有對照組。
3. **模擬假設被自己學壞**：在同一騎士池內自我對打看到的優勢不代表對高強度真人有效；需時間樣本外、跨不同風格對手、與真人重播三方驗證。
4. **模型成功定義不能互相偷換**：同資訊點重播 Fidelity、條件化世界校準、三藍率、刺殺率、總勝率本來就是不同量尺；不能只因 entropy 降低宣稱「十人局勝率已提高」。

## 7. 原始出處索引（逐篇可追溯）

以下是作者／出版方的原始論文摘要頁、原始預印本或官方程式碼入口，不用二手文章充當證據。本文有兩種層次：**論文宣稱**僅用於了解研究方法；**本專案推論**是工程假說，未經本 repo 實驗驗證。

1. Serrino, Kleiman-Weiner, Parkes & Tenenbaum (2019), *Finding Friend and Foe in Multi-Agent Games*（DeepRole, NeurIPS）: https://proceedings.neurips.cc/paper/2019/hash/912d2b1c7b2826caf99687388d2e8f7c-Abstract.html
2. Lanctot et al. (2009), *Monte Carlo Sampling for Regret Minimization in Extensive Games*（MCCFR, NeurIPS）: https://proceedings.neurips.cc/paper_files/paper/2009/hash/00411460f7c92d2124a67ea0f4cb5f85-Abstract.html
3. Brown, Lerer, Gross & Sandholm (2019), *Deep Counterfactual Regret Minimization*（ICML）: https://proceedings.mlr.press/v97/brown19b.html
4. Brown et al. (2020), *Combining Deep Reinforcement Learning and Search for Imperfect-Information Games*（ReBeL, NeurIPS）: https://ai.meta.com/research/publications/combining-deep-reinforcement-learning-and-search-for-imperfect-information-games/
5. Heinrich & Silver (2016), *Deep Reinforcement Learning from Self-Play in Imperfect-Information Games*（NFSP）: https://discovery.ucl.ac.uk/id/eprint/1523603/
6. FAIR Diplomacy Team (2022), *Human-level play in the game of Diplomacy by combining language models with strategic reasoning*（CICERO, Science）: https://pubmed.ncbi.nlm.nih.gov/36413172/
7. Xu et al. (2024), *Language Agents with Reinforcement Learning for Strategic Play in the Werewolf Game*（ICML）: https://proceedings.mlr.press/v235/xu24ad.html
8. Wu et al. (2024), *Enhance Reasoning for Large Language Models in the Game Werewolf*（arXiv preprint）: https://arxiv.org/abs/2402.02330
9. Light et al. (2023), *AvalonBench: Evaluating LLMs Playing the Game of Avalon*（arXiv）: https://arxiv.org/abs/2310.05036
10. Light et al. (2025), *Strategist: Self-improvement of LLM Decision Making via Bi-Level Tree Search*（ICLR）: https://proceedings.iclr.cc/paper_files/paper/2025/hash/439dbffb7a044ee4b636babff57d4994-Abstract-Conference.html
11. Rahimirad et al. (2026), *Bayesian Social Deduction with Graph-Informed Language Models*（ACL 2026, GRAIL）: https://aclanthology.org/2026.acl-long.1497/
12. Stepputtis et al. (2023), *Long-Horizon Dialogue Understanding for Role Identification in the Game of Avalon with Large Language Models*（EMNLP Findings）: https://aclanthology.org/2023.findings-emnlp.748/
13. Chen et al. (2026), *Avalon-ToM-Bench: Evaluating Fine-Grained Theory of Mind via Asymmetric Game Mechanics*（arXiv）: https://arxiv.org/abs/2608.09638
14. Saad et al. (2026-11), *AVCORP: Identifying and Resisting Deception via Communication Theory and Theory of Mind*（arXiv preprint）: https://arxiv.org/abs/2611.10176

> **審查請求**：Claude 先確認 E1 的資訊集合平均效用與 E2 的湖中合法觀測接口；兩者若無法在不看真相下算出候選效用，就先不要啟動大規模 RSI。此研究只增一個指定 Markdown，不碰任何 AI 策略程式或固定 `gates.json`。
