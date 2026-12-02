# 撲克 flop 代表性子集：抽樣、權重、誤差與阿瓦隆 RWS 的可移植方法

> [Issue #296](https://github.com/l12203685/avalonpediatw/issues/296) · 研究日 2026-12-02 · 基準 main `54bf02f4224d324fabb02d340a7efdcfaf6c7de9`。本文件**只做方法與工程研究**，未跑新的 ACD／RSI 大規模回測，並未修改既有樣本、評估器或門檻。以下嚴格分開「來源有寫的事實」與「本專案推導的測試假說」。

## 0. 決策摘要

1. **不要拿撲克 25／49 個 flop 直接換算成阿瓦隆 25／49 個配置。** 撲克 `22,100 → 1,755` 是花色同構的無損縮減；阿瓦隆 `10! / 4! = 151,200` 已合併四張不可區分忠臣牌的重排，其餘配置有座位、隊長與湖中起點差別，不是同一類無損對稱。
2. PioSolver 的早期方法是**用全體 EV 與 equity 當目標函數，透過隨機變異、擇優保留的局部搜尋挑子集**；GTO Wizard 明言子集來自 PioSolver，並非為教學板面比例最佳化。詳見官方來源 [P1][G1]。
3. 在公開資料中，**PulseGTO** 提供了比單純 flop 清單更完整的可重現實務例子：按策略頻率、EV 與 texture 建構距離，用機率加權的 **k-medoids** 分群；選中心 flop，該中心權重是其群的整體出現質量，並以**未參與選樣的行動線**測誤差 [U1]。這是可移植的工程想法，但不代表 PioSolver 用了同一算法。
4. 本 repo 的 [`docs/ai/acd_subset.md`](../acd_subset.md) 已經做「配置特徵排序 → 分層系統抽樣 → ACD 對照結果校準」。在 **K=1000／3000** 的 12 條獨立開局線上已有具體 RMSE；不能把它當作零基準重做。最合理的增量是 (E1)「對策略／paired-difference 做群集抽樣」與 (E2)「對變體−母體殘差變異做分層配置」，先在原 12 條線上比較，不直接代替現行 RWS。
5. **目標函數要對齊 RSI**：不是讓抽中的配置更像，而是讓「三紅、三藍刺中、三藍活」和「變體−母體 paired 差」的 out-of-sample RMSE 更小，並且不增加 `gates.json` 門檻附近的誤判；報告有效樣本數、95% 區間與所有失敗案例。

## 1. 撲克方法的來源追溯：哪些是真的、哪些未證實

### 1.1 無損的花色同構（對稱）vs 有損的代表子集

Texas Hold'em 公開牌的 flop 組合數是 \(\binom{52}{3}=22,100\)；若策略、手牌範圍與底層模型對花色重命名保持不變，可將在四種花色之置換下等價的牌面視為同一類，得到 **1,755** 個策略上不同的 flop class。**各 class 的實際出現次數不一**；無損聚合的期望必須加權。這是官方 PioSolver [P1]、GTO Wizard [G1] 的數字與做法。

令原始 flop 的機率 \(p(f)\)，class \(\mathcal C_j\) 的權重 \(P_j=\sum_{f\in\mathcal C_j}p(f)\)，有關聯的策略觀測量 \(g(f)\) 若對花色同構不變：

\[
\mu=\sum_{f=1}^{22,100}p(f)g(f)=\sum_{j=1}^{1,755}P_j g(\mathcal C_j).
\]

這個等號是**恆等式**，不是抽樣估計；但如果特定玩家範圍不符合對稱，等號的前提失效，不能硬併。[P2] 也提醒非對稱 range 會讓 solver 某些最佳化失效。

再選代表子集 \(S\subset\{1,\ldots,1755\}\)，以非負權重 \(w_j\) 作 \(\hat\mu=\sum_{j\in S}w_jg_j,\;\sum_{j\in S}w_j=1\) 則是**有損近似**。無論挑 25、49 或 184，誤差必須在未被用來挑子集的場景測，不能把「subset 類別質量和為 1」誤解為 EV 一定無偏。

### 1.2 五種值得區分的方法

| 方法 | 選代表點的準則 | 權重如何定 | 原始證據與可驗證性 | RWS 對應 |
|---|---|---|---|---|
| **Tipton 頻率約束** | 先列出需滿足的牌面分布限制，如每張牌出現率、top-pair 等；再求符合限制的最小集合 | 必須符合真正 flop 出現頻率；官方文章未公開完整求解器細節 | PioSolver 2015 文章對 Tipton 舊法的轉述 [P1]，非其算法完整公開 | 先使早期隊長紅方數量、0 家湖中角色等特徵矩符合全體 |
| **PioSolver 2015 EV／equity 最佳化** | 用全 1,755 flop 的 EV、對不同 range 的 equity 當訓練訊號；隨機集合起步，反覆 mutation，改善就接受；用每個起手組合 EV 誤差平方和評分 | Pio 支援各 flop 獨立 weight，但**該篇未揭露每個子集最終權重的完整數學求法**，不能杜撰「一律 k-medoids」 | 官方 Pio 原文 [P1]；原文對 EV 訓練與測試做切分，當時比 25、49、75、95、184；後續另有 3–362 的更新子集 | 直接以 `Y_variant−Y_parent` 的多結局向量誤差作 objective，保留真正未用的開局線驗證 |
| **GTO Wizard（採 Pio 子集）** | 不是獨立發明一套有證據的抽樣器：官方承認使用 Pio 子集 | 每個 flop 配權重，用加權 EV 近似 preflop 行為 | 官方 [G1] 說明 25／49／85／184 四個產品報表子集；**85 不是 83**，與 Pio 2015 版本並非完全相同 | 多種 K 不同版本需逐一驗證，不能直接照數字取 K |
| **PulseGTO 策略距離加權 k-medoids** | 用三組訓練行動線之策略頻率、EV、texture 配群，以真實 deal 出現率加權，選群中 medoid | 每群總 deal mass 併到其 medoid；全部權重相加 = 22,100 次原始 flop | 官方方法與下載資料 [U1][U2]；四條未參與訓練的行動線對全 1,755 類測量，有外部對照 | 用配置的「行為／結果向量」距離聚類，選 medoid，權重 = 其代表群配置數；再評估 paired RMSE |
| **Poker Scientist（簡化策略與 runout clustering）** | 官方說明對不同 runout 比較「行動頻率差」與相對重要的分支加權；採 2D clustering 選中心策略 | 官方網頁未公開「198 flop」完整配置與權重數學式 | 官方 [S1] 可證實「49 個 turn runouts 的聚類」方法；創辦人訪談 [S2] 談「198 flops、>99.9%」，但**未提供可重算的 flop EV 全母體、誤差定義及測試線**，不得當成經獨立驗證的精度 | 借鑑「以策略行為相似度分群」，但不借用 99.9% 作為 RWS 承諾 |

**版本提醒**：PioSOLVER 2015 文章舉 25、49、75、95、184；GTO Wizard 自述 25、49、85、184；目前 PioCloud API 範例有 26、50、96、184；PulseGTO 有 25、49、95、184。這些數字是**不同產品／版本／用途**，不能互相視為完全同一組代表樣本。[P1][G1][P3][U1]

**Pio 的 objective 細節**：設 \(c\) 為起手組合（combo）、\(m\) 為訓練場景，\(V_{m,c}^{full}\) 是全 1,755 flop 的基準，候選子集估 \(\hat V_{m,c}(S,w)\)。Pio 原文描述的平方損失可以表成：

\[
L(S,w)=\sum_{m\in train}\sum_c \alpha_{m,c}\left[\hat V_{m,c}(S,w)-V_{m,c}^{full}\right]^2.
\]

這是本文**對原文的數學重述**，不是 Pio 公開的逐行原始程式；\(\alpha\)、搜尋鄰域及約束詳式未公開。**最重要的思想是用最終 EV 而非僅用外觀分布評量子集**。

### 1.3 可引用的「已量測誤差」與誤差定義

PulseGTO 官方 [U1] 比較 subset 與「全 1,755 flop」的同一套 solver blueprint，所報是**四條未用於挑選的行動線**、平均八個決策的行動頻率最大誤差與 range EV 誤差：

| PulseGTO subset | 行動頻率最大誤差（pp） | Range EV 誤差（底池 %） | 隨機同 K 的行動頻率誤差（pp） |
|---:|---:|---:|---:|
| 25 | 1.11 | 0.30 | 2.35 |
| 49 | 0.46 | 0.25 | 1.74 |
| 95 | 0.25 | 0.24 | 1.24 |
| 184 | 0.13 | 0.19 | 0.91 |

這些是**PulseGTO 自己的 6-max、100bb 現金桌 blueprint 上的 out-of-training-lines 評估**，不是 PioSolver、Poker Scientist 或阿瓦隆的數字；也不是每個 flop 的策略都只差 0.13pp。PulseGTO 明言其 blueprint 本身仍是近似策略（不是每一牌面完整精確解）。不要說「撲克 solver 的每個 flop EV 只要解一次就完全無雜訊」：數值求解本身仍有近似／收斂誤差，只是和阿瓦隆「每配置只打一局」的**二元對局結果噪音**不同。

## 2. 阿瓦隆哪些對稱可以無損、哪些不行？

根據本 repo 的 [`docs/ai/acd_subset.md`](../acd_subset.md) 與配置定義：

- **能無損合併**：10 個座位中的四名普通忠臣（同角色、同政策、對等觀察）交換牌身並不改變配置；因此 \(10!/4! = 151,200\) 種，而不是 10!。這個壓縮在現有 ACD 配置枚舉時**已完成**。
- **不能直接當無損對稱**：循環旋轉、座位鏡像、梅林／派西／紅方特殊角色互換、0 家換到其他座位。1家 是第一位隊長，0家 是第一個湖的起點，R1 領隊順序、資訊累積與角色能力不對稱，旋轉通常會改變觀察路徑；只有額外數學證明且在固定 seed／所有策略下效用不變，才可繼續 quotient。
- **只能加權近似**：早期隊長紅方數量、梅林座位、湖中起點、角色分布、模擬前瞻的行為 embedding、先前任務結果下的表壞傾向。它們是相似性**特徵**，並非恆等。
- **不能偷換目標分布**：若 151,200 配置在原評估中均勻抽，cluster weight 應代表**配置個數或既定抽樣機率**；若未來要改成真人牌譜角色／座位分布，這是另一個 estimand，必須另立指標，不可直接拿來通過同一 `gates.json`。

**可反駁的觀察**：既有研究中，相同配置在不同開局線上的三紅／三藍活結果相關約 0.27／0.19；同一引擎換 seed 相關約 0.5（參見 [`acd_subset.md`](../acd_subset.md)「為什麼省不了」）。不代表恆定相關，卻足以說明：即使找到幾乎理想的配置分群，也不能用 25 個「代表配置」替換成千上萬次隨機對戰。

## 3. 阿瓦隆 RWS 的現有基線：不要重做

本 repo 在 2026-12-02 已具有：

1. 全體 ACD 對照：10 位 AI騎士_百科、151,200 種配置各一局；12 條開局線對其中 25,200 個同 seed 配置做逐配置配對。
2. 1,592 欄配置特徵的 ridge 預測模型；以**不參與 12 條線驗證的配置範圍**訓練；按照預測三紅與三藍活蛇形分層排序。
3. 校準權重：讓樣本對照的三種結局比例與全 ACD 對照一致（對照已知 36.6% 三紅／27.3% 三藍刺中／36.1% 三藍活）；權重有受控區間，不是讓少數樣本無限放大。
4. 各 K 對 12 條 held-out 開局線有**跨線 RMSE**，並以 200 次重抽等量隨機對照。

既有報告數字（不同結局的百分點 RMSE，**不是 95% CI**）：

| K | 隨機 三紅／三藍刺中／三藍活 | 現行特徵排序＋校準 | 誤差變異縮減倍數（依三結局） |
|---:|---|---|---|
| 100 | 4.85／4.47／4.63 | 4.35／4.25／4.46 | 1.24／1.11／1.08 |
| 300 | 2.87／2.58／2.74 | 2.50／2.36／2.60 | 1.32／1.20／1.11 |
| 1000 | 1.52／1.40／1.49 | 1.37／1.27／1.34 | 1.23／1.21／1.23 |
| 3000 | 0.82／0.75／0.81 | 0.66／0.66／0.76 | 1.53／1.31／1.11 |

現行有 [`packages/server/scripts/acdSubset.py`](../../../packages/server/scripts/acdSubset.py) 的研究重算入口與 [`packages/server/scripts/arena/acd-subset.json`](../../../packages/server/scripts/arena/acd-subset.json) 的正式樣本，還有 [`docs/ai/gap/acd-subset-study.json`](../gap/acd-subset-study.json) 等彙總；應使用**這些現有資料**先做小型消融，不能擅自重跑全部 151,200×12。

### 3.1 估計量與權重：三種做法不能混為一談

設配置 \(x_i\in\mathcal X\)、全體大小 \(N=151,200\)，三類結局 \(\mathbf Y(x_i,s)\in\{(1,0,0),(0,1,0),(0,0,1)\}\)。模型／開關 \(a\in\{0,1\}\)；同 seed \(s_i\) 用以配對母體與變體：

**A. 分層／設計抽樣（可分析抽樣變異）**。若每個配置被選中的一階 inclusion probability 是 \(\pi_i>0\)，Horvitz–Thompson（HT）估計：

\[
\widehat{\mu}_a^{HT}=\frac{1}{N}\sum_{i\in S}\frac{\mathbf Y_a(x_i,s_i)}{\pi_i}.
\]

若精確分層 \(h\) 之大小為 \(N_h\)、層內等機率抽 \(n_h\) 個，等價於 \(\sum_h(N_h/N)\,\overline{\mathbf Y}_{a,h}\)。沒有已知 \(\pi_i\) 的**決定性選樣**，不可硬貼「HT 無偏」的標籤。

**B. k-medoids／代表點積分（模型近似）**。以距離 \(d(\mathbf z_i,\mathbf z_j)\) 劃分 cluster \(C_j\)，選最中心的真實配置 \(m_j\)，權重 \(w_j=\sum_{i\in C_j}p_i\)，估 \(\hat\mu_a=\sum_jw_j\mathbf Y_a(m_j,s_j)\)。這和 PulseGTO [U1] 的權重思想一致，但**只有 cluster 內的結果相近**才可靠；阿瓦隆同一配置也有 seed/行為噪音，應每群抽複數獨立配置與配對種子，並回報 cluster 內變異與模型偏差。不可說 medoid weight 自然給無偏估計。

**C. 已知母體全體對照的差額控制變數／校準（優先試）**。如果已有同評估版本、同目標全配置平均 \(\boldsymbol\mu_0^{full}\)，以同配置同 seed 取得 \(\mathbf D_i=\mathbf Y_1(x_i,s_i)-\mathbf Y_0(x_i,s_i)\)：

\[
\widehat{\boldsymbol\mu}_1=\boldsymbol\mu_0^{full}+
\sum_{i\in S}\widetilde w_i\mathbf D_i,\qquad
\sum_i\widetilde w_i=1.
\]

這個 **差額 estimand** 不是只估變體的絕對勝率。若對照與變體高度相關，\(\operatorname{Var}(D)=\operatorname{Var}(Y_1)+\operatorname{Var}(Y_0)-2\operatorname{Cov}(Y_1,Y_0)\)，成對的好處可比單純選代表配置更大。若 \(\boldsymbol\mu_0^{full}\) 來自不同引擎／seed／規則，則需重新估同版對照、或另列偏差風險，不能拿歷史 `36.6/27.3/36.1` 當永遠正確的錨。用資料依據決定的 \(\widetilde w\) 通常不是 design-unbiased；必須以 held-out 檢查偏差。

**權重 QA**：非負、總和 1、有效樣本數 \(K_\mathrm{eff}=(\sum w_i)^2/\sum w_i^2\)、分組覆盖率、最大權重及 clip 比例；若 \(K_\mathrm{eff}\ll K\)，代表樣本數看起來多，實際估計仍受少數配置主導。

### 3.2 真正值得降低的誤差是什麼？

- 完整三結局向量的誤差，對每條 hold-out 變體線 \(t\)、結局 \(c\)：
  \(RMSE_c(K)=\sqrt{\frac1{T}\sum_t(\widehat{\mu}_{t,c,K}-\mu^{full}_{t,c})^2}\)；
  **不要**因只改善三藍活，就忽略三紅或刺殺分支。
- 變體相對母體的 **paired-difference**：
  \(RMSE_{\Delta,c}(K)=\sqrt{\frac1T\sum_t[(\widehat\mu_{1,t,c}-\widehat\mu_{0,t,c})-(\mu^{full}_{1,t,c}-\mu^{full}_{0,t,c})]^2}\)。
- **決策是否正確**：三種結局排序、哪個變體較好、對 `gates.json` 已固定的 2pp 劣化門檻是否誤判，以及 false accept/false reject；分母必須包含全部測試變體與種子。
- 短期小樣本如果只有 12 條線，估出的是這 12 條線的誤差，**無法保證所有未來模型改法都有效**；應保留一組從未參與調整的近期變體／新種子作 final validation。

## 4. 三個直接能在 RWS 上做的實驗

### E1：配置特徵 vs 策略特徵的加權 medoids（P1，先離線）

**假說**：現行 1,592 欄座位／角色特徵只能解釋部分結果；把經合法模擬得到的「早期投票／派隊、任務結果分布、湖中動作」等**彙總**加進距離，可能讓代表配置在相同 \(K\) 下更像完整 ACD。

- **來源**：PulseGTO 的策略＋EV 距離加權 k-medoids [U1]，Pio 用 full EV 懲罰大誤差 [P1]。
- **資料與改動**：只在可另提 Issue 的研究腳本加功能，先用已有 `docs/ai/gap/acd-outcomes.json`、`acdSubset.py` 衍生非私人彙總；不要改正式 `arena-acd.yml` 或 RSI 評估器。
- **變體**：A 現行特徵排序＋校準；B 僅配置特徵的 medoids；C 配置＋策略分布的 medoids；C 若策略特徵只在**12 條測試線**上可觀測，不能用它選樣，必須另切訓練資料。K=1000、3000；每組同樣總對局數，medoid 若需重複 seed 仍計入 K。
- **權重**：群質量 \(w_j=|C_j|/151,200\)，必要時再以已知對照分布做最小修改的非負校準；記錄 \(K_\mathrm{eff}\)。
- **驗收**：12 條 held-out 線三結局和 paired delta 的 RMSE／95% CI、順位一致度、最大權重與實際耗時。C 必須較 A 有**可重現且樣本外**改善才考慮升級。失敗不替換當前正式 subset。

### E2：依配對「變體－母體」變異的分層配置（P1）

**假說**：原來依結局均值分層，未必能減少**同 seed** 的變體差；若有少量獨立 pilot，可依配對差的異質度加配高變異區的樣本。

- **方法**：先按不含真實測試標籤的配置特徵固定分層 \(h\)。分別在未用的 pilot seed／候選集合估三結局 paired-difference 變異 \(\sigma^2_{h,c}\)。單目標 Neyman allocation \(n_h\propto N_h\sigma_h\)；三目標改最小化加權 \(\sum_c\lambda_c\,\operatorname{Var}(\hat\Delta_c)\)（\(\lambda_c\) 預先固定），設每層最低數，防止小層被抽成 0。
- **資料防漏**：pilot 只用舊版／訓練分支，真正 hold-out 變體線不可提前取得 target outcome；同 seed、同配置、同版本的母體必須一起存比較值。
- **驗收**：與現行 K=1000／3000 等局數相比，列三結局 paired RMSE、各層 n、95% CI、權重極值、2pp gate 邊界的誤判數。若差的變異仍主要由局內亂數支配，預期收益**可能很小**，不能假定會得到 Pio 級縮減。

### E3：校準權重對照：絕對結局 vs paired-difference + 外部 seed（P2）

**假說**：現行校準已讓對照三結局與全體一致，但若對照引擎或 seed 換了，校準可能漂移。**驗證**控制變數是否比單用 medoid 更穩健。

- **三組**：A 原始 RWS 校準；B 預先固定分層、樣本等機率；C 用基線對照＋\(\hat\Delta\) 的配對 control variate。所有方法採完全相同 K 與候選配置預算，超參數只在訓練 seed 調。
- **外部驗證**：沿用原報告的另一個 seed、較新引擎 2,000 配置作**小型穩健性檢查**；其完整母體只限該 2,000 池子，不能說驗證了全 151,200 配置。
- **驗收**：相同 12 條線、外部 seed、不同開關的三結局 RMSE、配對差、權重 ESS、false reject／false accept；若 CI 和既有方法重疊就判為「未證實更好」，不要只選看起來較低的單次誤差。

### 共通 stop／handoff gate

- 固定 `docs/ai/rsi/gates.json`（目前 3,000 局 10 人 paired arena／400 局真人重播／bootstrap 1,000、hard/fidelity/split/showBad）。改進樣本選擇的方法**不能自行修改評估門檻**；RSI 關卡相關統計還是以原 gate 正式程式計算。
- 必須記錄 `main SHA`、對照引擎 SHA、變體 SHA、seed、抽樣集合雜湊、選樣前固定特徵、各層 n、正規化權重及版本。若選樣／加權用的是對照局結果，不得同時把這些結果宣稱為全新 hold-out。
- 任何「結果需要真實隱藏角色當即時特徵」或「用未來結局選當前行動」都是違反合法視野。RWS **離線裁判**可以知道完整配牌來計算輸出；**上場 AI 的決策**不能讀這些只供評估的資訊。
- 一個 Issue 一個實作 owner，分支隔離；先給 Claude 檢查選樣器／估計量是否與現行 ACD 輸入相容。未通過 held-out 之前僅保存研究，不合併或部署。

## 5. 來源表（官方／原作者與證據分級）

- **[P1] PioSOLVER（作者官方，2015/11/05）**，*Flop Subsets*。明列頻率約束的 Tipton 前例、EV 與 equity 指標、隨機變異的擇優搜尋、train/test、EV 平方誤差、25／49／75／95／184 及後續 3–362 更新：<https://piosolver.com/blog/2015-11-05-flop-subsets/>。
- **[P2] PioSOLVER 官方 FAQ**，*What are flop weights used for in aggregation report?*。明言按真實 flop 頻率做加權平均，不能平均 1,755 類當成等機率：<https://piosolver.com/docs/faq/common_error_messages/>。
- **[P3] PioCloud 官方 API**，*flopSubset* 目前文件範例 26／50／96／184，允許傳 flop weight：<https://cloud.piosolver.com/docs/api>。
- **[G1] GTO Wizard 官方**，*Poker subsets and abstractions*。22,100／1,755、加權預期 EV、承襲 Pio 子集、25／49／85／184、報表／學習用途的警語：<https://blog.gtowizard.com/poker-subsets-and-abstractions/>。
- **[U1] PulseGTO 官方研究頁**，*Flop subsets, measured against all 1,755 distinct flops*。25／49／95／184 的真實 deal 權重、加權 k-medoids、訓練／未見測試線、報表誤差以及同 K 隨機組對照：<https://pulsegto.com/flop-subsets>。
- **[U2] PulseGTO 官方原始資料與方法**：<https://github.com/pulsegto/flop-subsets>。可重現 1,755 class／22,100 flop 權重與 subset；使用時依其授權條款。
- **[S1] Poker Scientist 官方**，*Features of Gameplan Mode — Runout clustering*。說明按行動策略差聚群、動作類型權重、49 turn runouts 可簡化為各種群，不提供 198 flop 全體誤差重現數據：<https://www.poker-scientist.com/features/study>。
- **[S2] PokerStrategy.com 對 Poker Scientist 創辦人的直接訪談（2026/02/21）**。創辦人提 198 flops 與「>99.9%」；屬**當事人說法，非同標準外部驗證**：<https://www.pokerstrategy.com/news/content/What-Poker-Scientist-can-teach-you_115246/>。
- **[R1] 阿瓦隆百科主倉庫既有 RWS 實測**：本 repo [`docs/ai/acd_subset.md`](../acd_subset.md) 與 [`docs/ai/gap/acd-subset-study.json`](../gap/acd-subset-study.json)。引用的 12 條測試線、K、RMSE、開局／seed 關聯及 151,200 配置，**不是外部撲克研究數字**。

## 6. 給 Claude 的下一個最小實作任務

先選 **E1 的「配置特徵 medoids」與現行 RWS 的對照**，不能在沒資料的情況下直接上策略特徵。建議獨立開一張新的 P1 Research／QA Issue，僅新增離線研究腳本和結果文檔，允許讀現有已公開的 `docs/ai/gap/acd-outcomes.json`，**不覆寫** `packages/server/scripts/arena/acd-subset.json`，不修改 `arena-acd.yml`、策略程式或 `gates.json`。最後交付至少 K=1000／3000、12 條獨立開局線下三種結局及 paired delta 的 RMSE／95% CI、權重 ESS、主要種子、是否有樣本外改善的明確 pass/fail。若無改善，就保留現行 RWS，不以「套了撲克算法」當成功。
