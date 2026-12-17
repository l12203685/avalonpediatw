# 統一效用函數（任務收益 − 暴露代價 ＋ 情報增益）整合 A1＋A2 架構藍圖與離線實驗規格

> **狀態**：純研究架構規格與離線實驗設計（基準 `main`：`b75aa63`；對應 `#451` 與 `#484` 補寫）。
> **站長 2026-12-08 設計裁定**：每個 AI 各自獨立思考，**不得有任何事先約定**（座位順序約定、共用亂數、假設隊友配合皆屬禁止）；紅方大原則為**位階法＋出者恆出、藏者恆藏**，大原則無法決定時由各紅方 AI 各自獨立判斷。本規格全面以此裁定為準。
> **邊界**：本文件不修改任何程式碼、不更動既有預設開關、不宣稱已完成自我對打或採用裁定。所有檔案路徑、函式名稱與實驗數據均核對自 `d97bae6` 真實程式碼與公開彙總報表（`docs/ai/research/merlin_seat5.md`、`docs/ai/research/tuning_retirement_audit.md`、`docs/ai/research/decision_integration_audit.md`）。

---

## 0. 動機與架構總覽

目前阿瓦隆百科 AI 引擎（`packages/server/src/ai/`）已具備強固的確定性推論與硬規則底座（`IronGate.ts`、`IronRead.ts`、`IronLogic.ts`、`LogicGates.ts`、`ObserverRules.ts`），以及第 97 回合初步成形的資訊理論計算核心（`info/core97.ts`、`Round97.ts`）。然而在實際對局與 151,200 局 ACD 全配置對照中，仍存在三大結構性缺口：

1. **決策目標碎片化與補丁疊加**：派隊、投票、選湖分別由數十個回合補丁（`Round87.ts`、`Round88.ts`、`Round92.ts`、`Round93.ts`、`Round97.ts`、`BlueRound39Percival.ts`、`GoodLakeInfo.ts`）以序列覆寫（post-hoc override）拼接，`AgentTuning.ts` 的直接開關數已膨脹至 450 個（另加 `CONSENSUS_ON_RB` 與 `WIKICOV_DEFAULTS_WC` 展開；對照 `tuning_retirement_audit.md` 之 436 鍵盤點基準），彼此交互難以驗證。
2. **A1 缺口（梅林 5家 暴露尖峰與派西維爾未主動分擔刺殺權重）**：ACD 151,200 局顯示梅林坐 `5家` 三紅僅 16.3%，但三藍後刺中率 `K/(K+B)` 高達 **69.3%**（對比真人 50%、`0家` 梅林 46.6%），把 1-5 強制開藍的任務紅利全數吐回刺殺階段；同時現行 `BlueRound39Percival.ts` 僅處理派西維爾「讀拇指與帶拇指」，尚未在確認梅林方向後主動模仿梅林投票與派隊以分攤刺客世界線權重。
3. **A2 缺口（邊際熵選湖與派隊零資訊探索）**：`GoodLakeInfo.ts` 以逐座二元熵總和 $\sum h_2(q_j)$ 近似不確定性，忽略壞人集合的聯合相關性；而派隊階段在 1-1～1-4 與 2-1～2-4 過度偏向單輪乾淨機率最大化或無故照派，導致前半區資訊流貧乏且缺乏藍方乾淨擋刀牌。

本規格提出**單一統一效用函數**（Unified Utility Function），在**鐵邏輯硬閘門前置約束**下，將任務期望收益、分級暴露代價（A1）與公開聯合情報增益（A2）收斂為同一數學介面，並對齊**本文提議**之 Wave 1–2 開關瘦身路線（436 → 60–90 核心鍵，以 `tuning_retirement_audit.md` 436 鍵盤點為基礎）與 RSI 離線驗證矩陣。

---

## §1 統一效用函數數學定義

### 1.1 硬閘門前置約束與可行動作集合

任何效用評分**絕不以軟懲罰近似硬規則**。令決策座位 $i$ 在觀測歷史 $\mathcal{H}_i$（僅含公開紀錄與合法私有視野）下之合法候選動作集為 $\mathcal{A}(\mathcal{H}_i)$，定義**鐵邏輯可行集合** $\mathcal{A}_{\text{iron}}(\mathcal{H}_i) \subseteq \mathcal{A}(\mathcal{H}_i)$：

$$
\mathcal{A}_{\text{iron}}(\mathcal{H}_i) = \left\{\, a \in \mathcal{A}(\mathcal{H}_i) \;\middle|\; \text{IronGatePass}(i, a, \mathcal{H}_i) \wedge \text{OwnGatePass}(i, a, \mathcal{H}_i) \,\right\}
$$

其中檢查條件直接複用 `d97bae6` 既有函式，依實際程式碼機制明確區分為兩層：
- **無開關真正鎖死**：`IronGate.ts`（`ironTeamBreach`、`ironVoteBreach`、`ironLakeTargets`、`ironFixDeclare`、`enforceIronRules`，受 `INV-IR-LOCK` 保護）與 `IronLogic.ts` 之 `IRON_LOGIC_GATE_KEYS`（`mustFailGate`、`teamDominanceGate`、`goodQuestSuccessGuard` 等，受 `INV-LOCK` 保護），不經由可調開關控制，不可被任何 `AgentTuning` 或 AI 騎士殘差層關閉。
- **有開關但列為永久保護鍵**：`ForwardAgent.ts:819` 之 `enforceObserverRules` 受 `showBadRules > 0`（現行預設 `1`）控管；`Round97.ts` 之 `ironOk97(tuning, obs)` 吃 `tuning`（依 `tuning` 判定派西 `R1` 拇指豁免等）。兩者雖經 `AgentTuning` 讀取，但在治理上列為永久保護鍵，實作統一效用時不得關閉或繞過。

| 決策階段 | 鐵邏輯與硬不變量前置檢查函式 | 鎖定層級 | 對應不變量 |
|---|---|---|---|
| 派隊 `team_select` | `ironTeamBreach(obs, team)`（`IronGate.ts`）、`teamGateBreach(obs, own, team, round, { teamDominance: true, mustFail: true })`（`LogicGates.ts`）、`provenReds(obs)`（`ProvenRed.ts`）；另搭配 `observerTeamBreach(obs, team, pub)`（`ObserverRules.ts`）與 `ironOk97(tuning, obs)`（`Round97.ts`，涵蓋梅林可見紅豁免與派西 `R1` 不帶拇指例外） | `IronGate`／`IRON_LOGIC_GATE_KEYS` **無開關鎖死**；`enforceObserverRules`（受 `showBadRules > 0` 控管）與 `ironOk97`（吃 `tuning`）為**有開關之永久保護鍵** | `INV-IR-T`、`INV-SB-T/K/PR`、`INV-T1`、`INV-K1`、`INV-PR1`、`INV-M1`、`INV-R1NT` |
| 投票 `team_vote` | `ironVoteBreach(obs)`（`IronGate.ts`）、`mustFailGate` / `teamDominanceGate`（`IronLogic.ts` 鎖死為 `true`）；另搭配 `ForwardAgent.ts:819` 之 `enforceObserverRules(obs, action)`（`ObserverRules.ts`） | `IronGate`／`IRON_LOGIC_GATE_KEYS` **無開關鎖死**；`enforceObserverRules` 受 `showBadRules > 0` 控管（**永久保護鍵**） | `INV-IR-V`、`INV-SB-V/P3/L1`、`INV-V1`、`INV-K1V`、`INV-Pe1`、`INV-P3`、`INV-L1` |
| 選湖 `lake_target` | `ironLakeTargets(obs, validTargets)`（`IronGate.ts`）、`percivalBlueLake`（`IRON_LOGIC_GATE_KEYS`／`HARD_RULE_PROTECTED_KEYS`，派西避開名單同忠臣） | **無開關鎖死**（`IronGate`）／**永久保護鍵**（`percivalBlueLake`） | `INV-IR-L`、`INV-SB-LR/LG`、`INV-PL`、`INV-PL2` |
| 湖宣告 `lake_declare` | 藍方強制實話（A0）；紅方過 `ironFixDeclare(obs, targetId, claim)`（`IronGate.ts`） | **無開關鎖死** | `INV-IR-D`、`INV-R1`、`INV-R2` |

對所有違反硬約束之動作，強制定義：

$$
U(a \mid \mathcal{H}_i) = -\infty, \qquad \forall a \notin \mathcal{A}_{\text{iron}}(\mathcal{H}_i)
$$

若 $\mathcal{A}_{\text{iron}}(\mathcal{H}_i) = \emptyset$（例如公開鐵邏輯與私有真相 A0 衝突），依 `IronGate.ts` `ironFixTeam` 既有契約，私有真相（A0）優先；且最終輸出仍須無條件通過 `ForwardAgent.decide` 第 843 行（`packages/server/src/ai/forward/ForwardAgent.ts:843`）之 `a = enforceIronRules(obs, a)` 後置守門，形成「前置過濾＋後置鎖死」雙重保險。

### 1.2 核心效用方程式

對所有 $a \in \mathcal{A}_{\text{iron}}(\mathcal{H}_i)$，定義統一效用函數：

$$
U(a \mid \mathcal{H}_i) = \text{EV}_{\text{mission}}(a \mid \mathcal{H}_i) - \lambda_{\text{exp}}(i, r, s) \cdot \text{Cost}_{\text{exposure}}(a \mid \mathcal{H}_i) + \lambda_{\text{info}}(i, r, s) \cdot \text{EIG}_{\text{public}}(a \mid \mathcal{H}_i)
$$

其中：
- $i$ 為**藍方**決策座位（角色 $\text{role}_i \in \{\text{merlin}, \text{percival}, \text{loyal}\}$ 與座位別 `1家`–`9家`、`0家`），$r \in \{1,2,3,4,5\}$ 為局數，$s = (w_B, w_R)$ 為目前藍紅比分（$w_B, w_R \in \{0,1,2\}$）。
- **紅方（`evil`）管轄邊界**：紅方**不歸本統一效用函數管轄**；依站長 2026-12-08 裁定，紅方維持以「**位階法＋出者恆出、藏者恆藏**」為核心大原則，大原則定不了時由各紅方 AI 各自獨立判斷，絕不套用藍方效用式，也不設任何跨座位事先約定。
- **尺度統一**：所有三項均正規化為**無量綱「單局任務勝率等價單位」**（$[0, 1]$ 量級）：
  - $\text{EV}_{\text{mission}}(a) \in [-1, 1]$：採納動作 $a$ 後，於自己後驗世界分布 $P_{\text{own}}(w \mid \mathcal{H}_i)$（來自 `core97.ts` `views97` 或 E1 分解 `factorView97`）下之任務推進期望值。
  - $\text{Cost}_{\text{exposure}}(a) \ge 0$：動作 $a$ 相對於「同座位忠臣基準動作 $a_{\text{loyal}}^*$」所造成的**額外刺殺風險增量**（或對派西維爾為**負代價＝主動掩護收益**，見 §2.3）。
  - $\text{EIG}_{\text{public}}(a) \ge 0$：動作 $a$ 預期為**公開聯合世界分布** $P_{\text{pub}}(w \mid \mathcal{H}_{\text{pub}})$ 帶來的資訊熵減（單位：位元，經 $\lambda_{\text{info}}$ 換算為勝率等價）。

### 1.3 三種決策型態的分項映射

#### (1) 派隊 `team_select`（$a = T$，$|T| = m_r$）

1. **任務收益 $\text{EV}_{\text{mission}}(T)$**：
   結合 `core97.ts` `teamTerms97` 與 `Round88.ts` `p3bParts88`：
   $$
   \text{EV}_{\text{mission}}(T) = \rho_r \cdot \left[\, (1 - p_{\text{dirty}}(T)) \cdot V_{\text{succ}}(s) + p_{\text{dirty}}(T) \cdot V_{\text{fail}}(s) \,\right] + (1 - \rho_r) \cdot V_{\text{none}}(s) - \eta_{\text{rob}} \cdot p_{\text{robust}}(T) - \eta_{\text{cas}} \cdot p_{\text{cascade}}(T)
   $$
   - $p_{\text{dirty}}(T) = \sum_{w} P_{\text{own}}(w) \cdot \mathbb{I}[|w \cap T| \ge f_r]$（直接對應 `TeamTerms97.pDirty`，$f_r$ 為 `Round93.ts` `failsRequired`）。**模型近似註記**：直接將 $p_{\text{dirty}}(T)$ 等同任務失敗機率屬於「假設隊上紅方必出失敗」的**保守上界近似**，與紅方「藏者恆藏」（例如 R1 藏牌或已暴露紅方與隱藏紅方分工）並不完全一致；實作上 PR-1 第一階段可先以 $p_{\text{dirty}}(T)$ 作為一階近似，後續（Stage 1 視需要）應替換為計入局數、聽牌狀態與紅方出牌機率的任務失敗模型 $p_{\text{fail}}(T \mid \mathcal{H}_i)$。
   - $p_{\text{robust}}(T)$ 與 $p_{\text{cascade}}(T)$ 直接對應 `TeamTerms97.robust`（共識最信賴者 $F$ 為紅時的失敗率）與 `TeamTerms97.cascade`（E8 瀑布核心最可疑者為紅時的失敗率）。
   - $V_{\text{succ}}, V_{\text{fail}}, V_{\text{none}}$ 與過關機率 $\rho_r$ 複用 `Round88.ts` `p3bParts88`；對於非強制局之 1-1～1-4、2-1～2-4（$\rho_r \approx 0$ 規則下），$\text{EV}_{\text{mission}}(T)$ 以「若此隊出任務之等效勝率」（設定等效權重 $\tilde{\rho}_r = 1$，對齊 `goLike56` 語意）與「向下傳遞好人共識之品質」計算，避免效用退化為常數。
2. **暴露代價 $\text{Cost}_{\text{exposure}}(T)$**：詳見 §2（梅林分級暴露模型、派西維爾主動掩護項；忠臣此項恆為 $0$）。
3. **公開情報增益 $\text{EIG}_{\text{public}}(T)$**：詳見 §3（任務結果公開聯合熵減＋投票公開熵減，搭配 IDS 權衡；梅林因已擁有完整可見紅視野，僅保留「幫助隊友建立公開共識」之公開熵減權重）。

#### (2) 投票 `team_vote`（$a \in \{\text{approve}, \text{reject}\}$）

令目前提議隊伍為 $T$，於 $r \ge 3$ 或非強制局（$r \le 2$ 強制遵守站長 D3 桌規：正常票內白外黑，僅受鐵邏輯 `INV-IR-V` 覆寫）：
- **任務收益**：
  $$
  \text{EV}_{\text{mission}}(\text{approve}) - \text{EV}_{\text{mission}}(\text{reject}) = \pi_{\text{pivotal}}(T) \cdot \left[\, (1 - p_{\text{dirty}}(T)) V_{\text{succ}}(s) + p_{\text{dirty}}(T) V_{\text{fail}}(s) - V_{\text{next}}(s) \,\right]
  $$
  其中 $\pi_{\text{pivotal}}(T) \in [0, 1]$ 為自己這一票成為關鍵票（改變過關與否）的估計機率；$p_{\text{dirty}}(T)$ 同 §1.3(1) 為「假設紅方必出失敗」之保守上界近似（與「藏者恆藏」有落差，後續應改由出牌失敗模型 $p_{\text{fail}}(T \mid \mathcal{H}_i)$ 取代）。
- **暴露代價**：對梅林為「投出與同位置忠臣公開投票傾向相反之票」所引發的刺客世界線對數概似比增量（見 §2.2）；對派西維爾為主動掩護梅林之反向獎勵（見 §2.3）。
- **公開情報增益**：投票本身對公開後驗的期望熵減（僅在 $r \ge 3$ 非強制局計入，避免扭曲前期正常票）。

#### (3) 選湖 `lake_target`（$a = c \in \mathcal{A}_{\text{iron}}^{\text{lake}}$）

直接由 §3.1 公開聯合熵減 $\Delta H_{\text{joint}}^{\text{pub}}(c)$ 與信任鏈延續價值 $T_{\text{chain}}(c)$ 統一表達，使 `GoodLakeInfo.ts` 成為統一效用在 `lake_target` 階段的特例（$\text{EV}_{\text{mission}} = T_{\text{chain}}(c)$，$\text{Cost}_{\text{exposure}}$ 為梅林選湖暴露校正，$\text{EIG}_{\text{public}} = \Delta H_{\text{joint}}^{\text{pub}}(c)$）。

### 1.4 與現有 `ForwardAgent` 管線的銜接點

現行 `packages/server/src/ai/forward/ForwardAgent.ts` 的執行順序為：
1. `decide0(obs)`：建立 `plan39`（`percivalThumbPlan39`）、`lakeBar`（含 `provenRedBar`）→ 執行 `goLike56` 分支（line 884）或一般決策路徑 → 依序經過 `infoTeam92`、`exactCopyTeam93`、`r12MixTeam94`、`neiHeiConsistencyTeam95`、`ownViewRiskTeam96`、`signalTeam96`、**`entropyCoreTeam97`（lines 916, 1092）**、`consensusTeamRB`。
2. `decide(obs)`：依序過 `enforceObserverRules`（line 819）→ `wikicov` 後處理（lines 823–840）→ **`enforceIronRules(obs, a)`（line 843）** → `entropyCard97` / `entropyVoteInfo97` / `entropyAssassinInfo97`（lines 848–857）。

**整合藍圖（新增純模組 `packages/server/src/ai/info/unifiedUtility.ts`）**：
- 在 `ForwardAgent.decide0` 中取代分散於 `entropyCoreTeam97`、`merlinEvAssassin88`（line 1772）、`shield87Decide` 與 `infoTeam92` 的多頭決策入口，於統一候選池 $\mathcal{A}_{\text{iron}}(\mathcal{H}_i)$ 上計算 $U(a \mid \mathcal{H}_i)$。
- **獨立思考與禁止事先約定契約（站長 2026-12-08 裁定）**：取代 `entropyCoreTeam97` 時，**不得沿用 `entropyCore97` 位元 4 的座位約定**（任何座位順序約定、共用亂數序列、或假設隊友默契配合均嚴格禁止）；所有決定性抽樣（包含 §2.2 防反制 Softmax 所用之 `hash01`）之雜湊種子**必須納入決策者自己的座位（`obs.myPlayerId` / 自身座位鍵）**，確保每位 AI 各自獨立運算。
- **零變動冷啟動契約**：當所有新核心權重（見 §4.2）皆為預設值 `0` 時，`unifiedUtility` 立即短迴路回傳原始 `action`（同物件參照），確保與 `d97bae6` 逐局雜湊 100% 相同。
- 決策拆解輸出直接沿用 `core97.ts` 之 `InfoBreakdown97` 與 `recordInfo97`，新增 `unified?: { evMission: number; costExposure: number; eigPublic: number; seatTier: string; percivalShield: number }` 供決定紀錄與離線稽核使用。

---

## §2 A1 整合設計：梅林分級藏身投票＋派西維爾主動掩護

### 2.1 問題診斷與歷史教訓（`merlin_seat5.md`、`Round87`、`Round88`）

1. **5家 梅林的結構性暴露（`docs/ai/research/merlin_seat5.md`）**：
   - 梅林坐 `5家`（`n = 15,120`）三藍後刺中率高達 **69.3% [68.5, 70.1]**，遠高於 `0家`（**46.6%**）與非尾家 `1家`–`4家`、`6家`–`9家`（**29.3%–43.2%**）。
   - 核心成因三連擊：(a) 1-1～1-3 全數精確內白外黑且缺乏其他藍方乾淨派隊（0 位藍方乾淨派隊時刺中率達 **81.9%**，3 隻可見紅全在 `1家`–`4家` 時達 **90.0%**）；(b) `5家` 梅林在 1-5 強制局「零可見紅且未對齊前人資訊流」；(c) `0家` 為莫德雷德時刺中率飆至 **83.4%**（雙尾家不對稱）。
2. **`Round87`（`merlinInnerBlackShield87`）未採用教訓**：
   單純在 R3+ 隊內把梅林反對票硬轉成贊成票，未區分座位暴露風險與刺客世界線邊際增量，僅覆蓋 18.7% 三藍局且未解決核心暴露源。
3. **`Round88`（`merlinEvAssassin88`）反制轉負教訓**：
   原刺客下三藍活 +1.73pp，但因採固定確定性代價表（`merlinEvTemp88 = 0`），紅方刺客重新擬合後反轉為 **-1.74pp**。因此 A1 的暴露代價函數**必須內建受控隨機混合（Softmax 溫度 $\tau_{\text{mix}}$）**，防止對手建立確定性反制規則。

### 2.2 梅林分級暴露代價函數（`5家` / `0家` / 非尾家）

定義座位暴露分級倍率 $\omega_{\text{seat}}(i, \mathcal{H}_i)$，僅依合法公開局勢特徵計算（絕不偷看他人秘密身分；下表倍率與加權因子皆為**初始假設值，待 Stage 1 校準**）：

| 梅林座位分級 | 座位集合 | 基礎風險倍率 $\omega_{\text{seat}}$（初始假設值，待 Stage 1 校準） | 公開動態加權因子 $\phi_{\text{pub}}(\mathcal{H}_i)$（初始假設值，待 Stage 1 校準） |
|---|---|---|---|
| **Tier-S（高危強制首尾）** | `5家` | $1.60$ | 若 1-1～1-4 `5家` 被派次數 $= 0$，加乘 $1.25$；若 1-1～1-3 提議重疊度低（缺乏公開脈絡），再加乘 $1.15$ |
| **Tier-M（次尾持湖位）** | `0家` | $1.15$ | 若第一湖宣告後場上仍無明顯第二嫌疑藍方（量化操作定義：公開視角下不含 `0家` 在內，尚無任一位其他藍方候選具備低於平均紅率之乾淨領隊／成功任務掩護，即擋刀牌數 $= 0$），加乘 $1.10$ |
| **Tier-L（非尾家位）** | `1家`–`4家`、`6家`–`9家` | $1.00$ | 若自己已被前任隊長帶進成功任務，降權為 $0.85$（已有公開白身分掩護） |

**單步暴露代價定義**：
複用 `core97.ts` `merlinLeak97`（底層呼叫 `Round88.ts` `merlinExposure88` 與 `packages/server/src/ai/assassin/WorldLines75.ts` `worldLines75LeaderProbe`）與 `Round97.ts` `loyalPolicy97`：

1. **派隊階段（`team_select`）**：
   令 $a_{\text{loyal}}^* = \arg\max_{T \in \mathcal{A}_{\text{iron}}^{\text{pub}}} U_{\text{loyal}}(T \mid \mathcal{H}_{\text{pub}})$ 為同座位忠臣在公開視角（`publicView93(obs)`）下的最優派隊。定義梅林派隊 $T$ 的**超額暴露代價**：
   $$
   \text{Cost}_{\text{exposure}}^{\text{team}}(T) = \omega_{\text{seat}}(i, \mathcal{H}_i) \cdot \phi_{\text{pub}}(\mathcal{H}_i) \cdot \frac{\text{leak}_{\text{extra}}(T)}{S_{\text{stake}}(s) \cdot \max(\text{ckErr}, 0.1)}
   $$
   其中：
   - $\text{leak}_{\text{extra}}(T) = \max\Big(0,\; \log_2 \frac{\hat{P}_{\text{ass}}(\text{me} \mid T)}{\hat{P}_{\text{ass}}(\text{me} \mid a_{\text{loyal}}^*)}\Big)$，由 `merlinLeak97` 計算（取相對於忠臣基準隊的**正向超額洩漏**，延續 `Round97.ts` `merlinCKTeam97` 的共同知識精神）。
   - $\text{ckErr} = p_{\text{dirty}}^{\text{own}}(a_{\text{loyal}}^*)$ 為公開共識的錯誤程度；當 $\text{ckErr} < 0.1$（`CK_OK97`）時，共識已足夠正確，梅林不應額外放出私有視野。
   - $S_{\text{stake}}(s) = 2$（任一方聽牌：$w_B = 2$ 或 $w_R = 2$）否則 $1$；確保聽牌局不會為了藏身而放掉必勝任務（對齊 `decision_integration_audit.md` 原則）。
   - **對 `5家` 1-5 強制局的特殊對齊**：在保持「零可見紅（`INV-M1`）」前提下，於所有乾淨候選隊中，$\text{leak}_{\text{extra}}(T)$ 自然偏好與 1-1～1-4 藍方提議有高交集（或延伸曾買 `5家` 票之好人組合）的乾淨隊伍，直接回應 `merlin_seat5.md` 假設 H1／H3。

2. **分級藏身投票（`team_vote`）**：
   整合並升級 `Round87.ts`（`shield87Applies`、`shield87PublicClean`、`shield87MatesApprove`）：
   - **硬前提（不觸發藏身）**：(a) $r \le 2$（守 D3 正常票）；(b) 強制局；(c) `merlinVoteFatal(obs, tuning)` 為真（例如紅方兩勝且隊上有可見紅，或 R4 有 2 個可見紅）；(d) 自己湖出之鐵紅在隊上；(e) 違反 `ironVoteBreach(obs)`。
   - **投票暴露代價**：令 $p_{\text{pub}}^{\text{app}}(T)$ 為同座位忠臣在公開視角下投贊成的機率（來自 `core97.ts` `entropyVoteInfo97` 之公開聽者計算，或 `shield87MatesApprove` 隊友贊成比例）。當梅林在隊上且隊上含可見紅（或梅林在隊外但公開視角強烈看好該隊）時，投出與公開共識相反之票 $v$ 的暴露代價為：
     $$
     \text{Cost}_{\text{exposure}}^{\text{vote}}(v) = \omega_{\text{seat}}(i, \mathcal{H}_i) \cdot \max\!\left(0,\; -\log_2 P_{\text{pub}}(v \mid T) - \left(-\log_2 P_{\text{pub}}(\neg v \mid T)\right)\right)
     $$
   - 效果：當梅林坐 `5家`（初始假設值 $\omega_{\text{seat}} = 1.60$，待 Stage 1 校準）且隊伍非致命、公開視角幾乎一致贊成（如 $p_{\text{pub}}^{\text{app}} \ge 0.75$，初始假設值，待 Stage 1 校準）時，獨自內黑的高暴露代價會促使梅林改投贊成（藏身）；但若進入關鍵局（$S_{\text{stake}} = 2$）或該票為致命防線（$\text{EV}_{\text{mission}}$ 差距大），任務收益仍壓倒暴露代價，梅林果斷投反對。

3. **防反制混合策略（Anti-Exploit Softmax）**：
   在梅林的派隊與藏身投票最終決策時，於所有滿足 $U(a) \ge U(a^*) - \delta_{\text{band}}$ 的前 $K$ 個近優合法動作中，以決定性局勢雜湊（`hash01`，**種子必須包含決策者自己的座位**，不可與其他座位共用亂數序列）按溫度 $\tau_{\text{mix}}$（對應統一權重鍵 `unifiedMerlinTemp`，預設 `0`＝確定性）抽樣，消除 `Round88` 確定性規則被刺客重學鎖死的弱點。

### 2.3 派西維爾主動掩護梅林設計（Active Shielding）

派西維爾在現行 `BlueRound39Percival.ts` 中已具備高準確度的拇指判讀器 `percivalRead39(obs)`（24 個純合法公開＋自湖特徵，回傳 `{ fav, unfav, conf, pFirst, thumbs }`）。A1 在統一效用框架下為派西維爾加入**主動掩護項（負暴露代價）**，目標是主動分擔刺客世界線對梅林的鎖定權重（特別針對梅林坐 `5家` 缺乏擋刀牌的局勢）。

#### 觸發條件（全數滿足才啟用；以下數值門檻皆為**初始假設值，待 Stage 1 校準**）
1. **角色與合法資訊門檻**：`obs.myRole === 'percival'` 且 `(obs.knownWizards ?? []).length === 2`。
2. **讀法信心門檻**：`read = percivalRead39(obs)` 非空、`read.fav` 存在，且 `read.conf >= 0.70`（初始假設值，待 Stage 1 校準；或已由 `myLakeResults` / `provenRedByMyMissions` 確定 `conf === 1.0`）。
3. **局勢安全門檻**：非 `R1`（嚴格遵守 `INV-R1NT`，第 1 局不帶拇指）；且該掩護動作屬於 $\mathcal{A}_{\text{iron}}(\mathcal{H}_i)$，且不導致 `pDirty` 超過安全上限（非紅方聽牌局，或任務收益損失 $\Delta \text{EV}_{\text{mission}} \le 0.05$，初始假設值，待 Stage 1 校準）。

#### 主動掩護的兩種機制（寫入 $-\lambda_{\text{exp}} \cdot \text{Cost}_{\text{exposure}}^{\text{Percival}}(a)$）

1. **派隊掩護（分擔「乾淨領隊」刺殺特徵）**：
   - 依 `merlin_seat5.md` H2，刺客排除法在 `1家`–`4家` 缺乏其他「從未派過可見紅」的藍方隊長時會直接鎖死 `5家` 梅林。
   - 當派西維爾在 `R2`–`R4` 擔任隊長且 `read.conf >= 0.70`（初始假設值，待 Stage 1 校準）時：
     - 候選隊伍 $T$ 若**排除 `read.unfav`**（高機率為莫甘娜）且在合法範圍內優先納入 `read.fav`（高機率為梅林）與低紅率藍方，定義其**掩護收益**（負暴露代價）：
       $$
       -\text{Cost}_{\text{exposure}}^{\text{Percival}}(T) = \text{conf} \cdot \mathbb{I}[\text{unfav} \notin T] \cdot \left(\, 0.5 \cdot \mathbb{I}[\text{fav} \in T] + 0.5 \cdot \mathbb{I}[\text{clean}_{\text{own}}(T) \ge 0.75] \,\right) \cdot \beta_{\text{shield}}(r, \text{seat}(\text{fav}))
       $$
     - 其中當 `read.fav` 位於 `5家` 時，$\beta_{\text{shield}}$ 提升為 $1.4$（與上式 $\text{clean}_{\text{own}}(T) \ge 0.75$ 皆為**初始假設值，待 Stage 1 校準**；主動在前半區／中局打出乾淨牌面與帶 `5家` 脈絡，幫 `5家` 梅林製造擋刀牌）；同時強制保留 `INV-Pe2`（絕不硬排除未確定紅之拇指，僅作效用加分）。
2. **投票掩護（模仿梅林票型分擔刺客世界線權重）**：
   - 當 `read.fav` 在前次或本輪呈現高暴露風險（例如 `fav` 位於 `5家`，或 `fav` 曾在 R3+ 投出顯著反共識票）時，派西維爾在自己不破壞關鍵任務的前提下，對**含 `read.unfav` 的隊伍投反對**、對**含 `read.fav` 且無 `read.unfav` 之高乾淨度隊伍投贊成**，給予掩護效用增量 $\gamma_{\text{vote\_shield}} \cdot \text{conf} \cdot \mathbb{I}[\text{unfav} \in T \wedge v = \text{reject}]$。
   - **紅線約束**：若派西維爾的投票在公開視角下違反 `ironVoteBreach` 或 `INV-Pe1`（雙拇指同隊於一張失敗局必須反對），直接被 $\mathcal{A}_{\text{iron}}$ 剔除。

#### 合法資訊視野檢查契約（Zero-Leakage Guarantee）
派西維爾主動掩護模組的輸入簽章嚴格限定為 `PlayerObservation` 中屬於派西維爾的合法欄位：
- **允許讀取**：`myPlayerId`、`myRole`（`'percival'`）、`knownWizards`（兩根無序拇指 ID）、`questHistory`、`voteHistory`、`lakeHistory`、`myLakeResults`、`currentRound`、`failCount`、`proposedTeam`、`allPlayerIds`。
- **嚴禁讀取**：`allEvilIds`、`allEvilRoles`、`knownEvils`（派西維爾為空）、任何其他座位的私有後驗或隱藏身分。
- **CI 驗證**：自動納入 `invariants/catalog.ts` 之 `INV-OBS`（變形測試：置換非公開欄位不改變輸出）與 `INV-Pe1`/`INV-Pe2`/`INV-R1NT`。

---

## §3 A2 整合設計：公開聯合熵 EIG 選湖＋IDS 資訊導向派隊

### 3.1 從邊際二元熵升級為公開聯合熵選湖（升級 `GoodLakeInfo.ts`）

現行 `packages/server/src/ai/GoodLakeInfo.ts`（lines 268–292）計算好人持湖目標 $c$ 的資訊增益時，採用**各座邊際二元熵的線性加總**：

$$
U_{\text{marginal}}(P_{\text{common}}) = \sum_{j \neq \text{holder}} h_2(q_j), \qquad q_j = P_{\text{common}}(j \in E)
$$

**結構性缺陷**：當兩位上過同一場失敗任務的座位（例如 `2家`、`3家` 同在一場 1 失敗的 3 人任務中）呈現強負相關時，單看邊際機率 $q_2 = q_3 = 0.5$ 會把兩者的總不確定性高估為 $2.0$ bits（實際聯合熵僅約 $1.0$ bit）；反之，能同時打斷多條任務耦合鏈的樞紐候選，其「真正排除壞人世界集合」的價值會被邊際加總低估。

**A2 升級公式（公開聯合世界熵減）**：
沿用 `GoodLakeInfo.ts` 的兩套世界分布——持湖者自身信念 $P_{\text{own}}(w)$（含私有視野）與公開共同視角 $P_{\text{pub}}(w)$（僅公開紀錄＋假設持湖者為好人，由 `buildWorlds(obs, false, true)` 或 `core97.ts` `views97` 產生，共至多 $\binom{9}{4} = 126$ 個世界）：

$$
H_{\text{joint}}(P_{\text{pub}}) = -\sum_{w \in \mathcal{W}} P_{\text{pub}}(w) \log_2 P_{\text{pub}}(w)
$$

對候選查驗對象 $c \in \mathcal{A}_{\text{iron}}^{\text{lake}}$，持湖者以自身信念預測查驗結果 $X_c \in \{\text{good}, \text{evil}\}$ 的機率 $p_{\text{own}}(c = x)$，計算宣告後公開聯合熵的期望下降量：

$$
\text{EIG}_{\text{lake}}^{\text{joint}}(c) = H_{\text{joint}}(P_{\text{pub}}) - \sum_{x \in \{\text{good}, \text{evil}\}} P_{\text{own}}(c = x) \cdot H_{\text{joint}}\!\left(P_{\text{pub}}(\cdot \mid c = x)\right)
$$

**湖中鏈鐵邏輯硬過濾（不可降格為加分項）**：依「藍方不說謊」鐵邏輯，湖中鏈約束（對應現行 `goodLakeChain*` 中「已知藍方湖出之結果必為真、持湖者宣告藍的鏈結成員不可矛盾」之確定性排除規則）必須在計算效用前即作為**硬過濾**（直接裁切非法世界與非法候選集合 $\mathcal{A}_{\text{iron}}^{\text{lake}}$），**而非僅作為下方 $\lambda_{\text{trust}}$ 軟加分項**。未來 Wave 2 退役舊選湖評分開關時，**嚴禁把湖中鏈鐵邏輯硬過濾一併退掉**。

在硬過濾通過的可行候選上，再保留 `GoodLakeInfo.ts` 既有的信任鏈延續價值 $T_{\text{chain}}(c)$（於還有後續湖且非兩紅局面時啟用）：

$$
U_{\text{lake}}(c) = \text{EIG}_{\text{lake}}^{\text{joint}}(c) + \lambda_{\text{trust}}(r, s) \cdot (1 - 2 P_{\text{own}}(c = \text{evil})) \cdot V_{\text{next\_lake}}
$$

其中 $V_{\text{next\_lake}} = \max\!\left(0, \max_{c'} \text{EIG}_{\text{lake}}^{\text{joint}}(c')\right)$。當 $P_{\text{own}} = P_{\text{pub}}$（忠臣持湖）時，由資料處理不等式保證 $\text{EIG}_{\text{lake}}^{\text{joint}}(c) = I(W; X_c) \ge 0$ 且精確等於排除紅方世界集合的位元數；計算複雜度僅 $O(|\mathcal{C}| \cdot |\mathcal{W}|) \le 9 \times 126 = 1,134$ 次浮點運算（< 0.1 ms）。

### 3.2 IDS（Information-Directed Sampling）資訊導向派隊

將 `GoodLakeInfo.ts` 的公開聯合熵減推廣至派隊候選 $T \in \mathcal{A}_{\text{iron}}^{\text{team}}$，並引入 **Information-Directed Sampling（IDS）** 機制，從根本解決兩大積弊：
1. **無故照派（Zero-Info Copying）**：直接沿用上一任隊長的隊伍（`isExactCopy93` 為真），在公開視角下對投票與任務世界的額外資訊增益趨近於 $0$，卻容易引發資訊瀑布。
2. **前半區零資訊派隊（1-1～1-4、2-1～2-4）**：只最大化單輪 $1 - p_{\text{dirty}}(T)$ 會讓前半區所有藍方擠向同一批預設好人，既無法測試場外未知座位、也不會主動買 `5家` 票提供擋刀脈絡。

#### 公開情報增益 $\text{EIG}_{\text{public}}(T)$ 定義

對候選隊伍 $T$，其公開聯合情報增益由兩部分組成（全部以公開後驗 $P_{\text{pub}}$ 計算，與 `Round92.ts` `missionInfo92` 及 `core97.ts` `voteEig` 對齊）：

$$
\text{EIG}_{\text{public}}(T) = \text{EIG}_{\text{mission}}^{\text{pub}}(T) + \kappa_v \cdot \text{EIG}_{\text{vote}}^{\text{pub}}(T) - \delta_{\text{copy}} \cdot \mathbb{I}[\text{isExactCopy93}(T)]
$$

- **任務結果公開聯合熵減** $\text{EIG}_{\text{mission}}^{\text{pub}}(T)$：
  $$
  \text{EIG}_{\text{mission}}^{\text{pub}}(T) = H_{\text{joint}}(P_{\text{pub}}) - \sum_{f=0}^{|T|} P_{\text{own}}(F_T = f) \cdot H_{\text{joint}}\!\left(P_{\text{pub}}(\cdot \mid F_T = f)\right)
  $$
  （計算上直接呼叫 `missionInfo92(round, pub.worlds, pub.wts, maskOf(pub, T))`，若需梅林／派西自身預期加權則以 `own` 算 $P_{\text{own}}(F_T = f)$）。
- **投票公開聯合熵減** $\text{EIG}_{\text{vote}}^{\text{pub}}(T)$：
  複用 `core97.ts` `voteEig(obs, pub, T, round, cells)`；注意在 $r \le 2$（D3 正常票）時，投票幾乎固定內白外黑、$\text{EIG}_{\text{vote}}^{\text{pub}}(T) \approx 0$，此時自動由 $\text{EIG}_{\text{mission}}^{\text{pub}}(T)$ 與跨提議覆蓋度主導；進入 $r \ge 3$ 時，投票資訊增益自然生效。
- **照派資訊歸零校正**：當 `isExactCopy93(T, me, prevTeam)` 為真且並非「照派已成功任務隊伍（`reuse`）」時，因該隊伍的成員與投票分佈高度重複，扣除 $\delta_{\text{copy}}$（預設令其 $\text{EIG}_{\text{public}}$ 有效下限壓至 $0$），自然抑制無故照派而不需額外硬規則補丁。

#### IDS 資訊比率與局數衰減排程

在每個派隊決策點，令單輪任務遺憾（One-Step Mission Regret）為：

$$
\Delta(T) = \max_{T' \in \mathcal{A}_{\text{iron}}^{\text{team}}} \text{EV}_{\text{mission}}(T') - \text{EV}_{\text{mission}}(T) \ge 0
$$

- **標準統一效用線性形式（預設實作）**：
  直接代入 §1.2 之 $U(T \mid \mathcal{H}_i)$，其中 $\lambda_{\text{info}}(i, r, s)$ 採**局數與比分門控衰減**（下表各區間衰減係數皆為**初始假設值，待 Stage 1 校準**）：

  | 局勢區間 | 有效探索係數 $\lambda_{\text{info}}(i, r, s)$（初始假設值，待 Stage 1 校準） | 策略目的 |
  |---|---|---|
  | `R1`（1-1～1-4 非強制） | $1.00 \cdot \lambda_{\text{info},0}$ | 高探索：避免零資訊派隊，鼓勵覆蓋未檢驗座位與適度帶尾家（`5家` / `0家`）建構資訊流 |
  | `R2`（2-1～2-4 非強制） | $0.75 \cdot \lambda_{\text{info},0}$ | 依 R1 結果極化驗證，排除 1 失敗隊中之壞人集合 |
  | `R1`/`R2` 第 5 次強制局 | $0.20 \cdot \lambda_{\text{info},0}$ | 以過關為主，僅在近乎同分乾淨隊間偏向高資訊隊 |
  | `R3`（未聽牌，1:1） | $0.40 \cdot \lambda_{\text{info},0}$ | 平衡過關與鎖定第 4–5 個好人 |
  | 聽牌局（$w_B = 2$ 或 $w_R = 2$）或 `R4`/`R5` | $0.00$ | **零探索**：全力收斂任務勝率，杜絕為換資訊送掉賽點 |

- **IDS 資訊比率模式（進階對照變體；依 PR `#510` 審查修正退化問題）**：
  於 `R1`–`R2` 非強制局與 `R3` 1:1 局面，可在可行集合內比較 IDS 資訊比率。注意若直接代入點估計遺憾 $\Delta(T) = \max_{T'} \text{EV}(T') - \text{EV}(T)$，當最高 EV 隊伍 $T^*$ 之 $\text{Cost}_{\text{exposure}}(T^*) = 0$（例如所有忠臣或零暴露梅林派隊）時，分子 $\Delta(T^*)^2 = 0$ 會使 $\Psi(T^*) = 0$ 永遠勝出，導致 `idsMode = 1` 退化為純 EV argmax 而完全不探索。
  為貼近標準 Russo & Van Roy IDS 的後驗期望遺憾語意（在尚不確定壞人集合時，連最佳點估計動作的後驗遺憾亦非零），定義**後驗遺憾下界** $\tilde{\Delta}(T) = \max(\Delta(T),\, \delta_{\text{floor}})$（或直接代入後驗期望遺憾 $\mathbb{E}_{w \sim P_{\text{own}}}[\max_{T'} \text{EV}(T' \mid w) - \text{EV}(T \mid w)]$），於可行集合內最小化：
  $$
  T_{\text{IDS}}^* = \arg\min_{T \in \mathcal{A}_{\text{iron}}^{\text{team}},\; \Delta(T) \le \Delta_{\max}} \frac{\tilde{\Delta}(T)^2 + \lambda_{\text{exp}} \cdot \text{Cost}_{\text{exposure}}(T)}{\text{EIG}_{\text{public}}(T) + \epsilon_{\text{ids}}}
  $$
  其中 $\Delta_{\max} = 0.08$（安全遺憾護欄，硬性防止為了高熵減而派出明顯高風險的髒隊）、$\delta_{\text{floor}} = 0.02$（後驗遺憾下界，確保忠臣在近乎同分隊伍間會被高 $\text{EIG}_{\text{public}}$ 有效拉開，且在 $\Psi$ 同分時優先取較高 $\text{EIG}_{\text{public}}$）與 $\epsilon_{\text{ids}} = 0.05$（避免分母趨近零）皆為**初始假設值，待 Stage 1 校準**。PR-2 接線時須以此修正版實作 `scoreProposalsUnified`，確保 Stage 1 之 V4 消融在忠臣與梅林上皆具真實辨別力。

---

## §4 與開關瘦身路線的對齊（本文提議 Wave 1–2：436 → 60–90 核心鍵）

### 4.1 盤點基準與收斂目標

- 依 `docs/ai/research/tuning_retirement_audit.md`（基準 `ad50c01`），`AgentTuning.ts` 原有 **436** 個開關（256 個 `0`、40 個 `false`、140 個啟用/非零）；至目前 `main`（`d97bae6`），直接鍵數增至 **450** 個（270 個 `0`、40 個 `false`），另展開 `CONSENSUS_ON_RB` 與 `WIKICOV_DEFAULTS_WC`。
- **本文提議**（以 `tuning_retirement_audit.md` 436 鍵盤點為基礎）分 Wave 1–2 將可調鍵收斂至 **60–90 個核心鍵**（保留 10 個永久硬規則保護鍵 `HARD_RULE_PROTECTED_KEYS`、`IRON_LOGIC_GATE_KEYS`、真人桌專用配置 `humanProfile.ts`、AI 騎士白名單 `packages/server/src/arena/knobs.ts` 與核心引擎參數）。

### 4.2 新參數預算上限（≤ 6 個正交核心權重，預設全關 `= 0`）

統一效用架構（含 A1＋A2）**嚴格遵守 ≤ 6 個新增正交鍵的預算上限**，全部預設為 `0`（確保冷啟動 100% 零變動，並於 `AgentTuning.ts` 註冊對應環境變數 `AVALON_TUNING_UNIFIED_*`）：

| # | 鍵名（`AgentTuning`） | 型別 | 預設 | 語意與對應公式項 | 正交性說明 |
|---|---|---|---|---|---|
| 1 | `unifiedUtilityMode` | `number` (bitmask `0–7`) | `0` | 總開關位元組：`1` = 派隊啟用統一效用、`2` = 投票啟用（含梅林分級藏身）、`4` = 選湖改用公開聯合熵 | 控制啟用階段，支援 A1/A2/選湖獨立消融 |
| 2 | `unifiedExpWeight` | `number` ($\ge 0$) | `0` | $\lambda_{\text{exp},0}$：梅林分級暴露代價權重（派隊＋投票共用，自動乘上 `5家`/`0家`/非尾家倍率 $\omega_{\text{seat}}$） | 單一權重控制「任務 vs 藏身」邊際替代率 |
| 3 | `unifiedMerlinTemp` | `number` ($\ge 0$) | `0` | $\tau_{\text{mix}}$：梅林近優動作混合溫度（`0` = 確定性 argmax；$> 0$ = 決定性雜湊 Softmax 防刺客反制） | 與暴露權重正交，專門控制策略熵抗重學 |
| 4 | `unifiedPercivalShield` | `number` ($\ge 0$) | `0` | 派西維爾主動掩護梅林權重（`percivalRead39().conf >= 0.70`［初始假設值，待 Stage 1 校準］時之派隊與投票掩護強度） | 僅作用於派西維爾，與梅林及忠臣完全正交 |
| 5 | `unifiedInfoWeight` | `number` ($\ge 0$) | `0` | $\lambda_{\text{info},0}$：A2 公開聯合情報增益基礎權重（依局數/比分表自動衰減至聽牌歸零） | 控制探索—利用權衡，與暴露項正交 |
| 6 | `unifiedIdsMode` | `number` (`0` / `1`) | `0` | `0` = 線性效用 $U = \text{EV} - \lambda_{\text{exp}}\text{Cost} + \lambda_{\text{info}}\text{EIG}$；`1` = R1–R3 非聽牌局改用 IDS 資訊比率 $\Psi(T)$ | 僅切換探索結合形式，不新增額外超參數 |

### 4.3 統一效用上線後可整批退役之舊補丁開關清單

在統一效用通過 §5 全部驗證門檻並轉為預設後，下列舊補丁開關（經逐鍵核對 `packages/server/src/ai/AgentTuning.ts` `DEFAULT_AGENT_TUNING`［`d97bae6`］與 `humanProfile.ts`）可依**本文提議**之分波路線（以 `tuning_retirement_audit.md` 436 鍵盤點為基礎）分批消融退役，推進收斂至 60–90 核心鍵：

| 退役批次 | 所屬機制群 | 精確鍵名（已逐鍵核對 `d97bae6` `DEFAULT_AGENT_TUNING`） | 替代歸宿 |
|---|---|---|---|
| **Wave 1（零風險死開關，經核對 `DEFAULT_AGENT_TUNING` 全為 `0`、非生效裁定、非外部 profile 啟用鍵、非待量測裁定機制）** | 梅林舊藏身／EV 補丁群 | `merlinInnerBlackShield87`、`merlinInnerBlackShieldTemp87`、`merlinInnerBlackShieldRate87`、`merlinInnerBlackShieldScope87`、`merlinEvAssassin88`、`merlinEvScope88`、`merlinEvTemp88`、`merlinLakeMix82`（以上 8 鍵預設全為 `0`） | `unifiedExpWeight`＋`unifiedMerlinTemp` |
| **Wave 1（零風險死開關，經核對 `DEFAULT_AGENT_TUNING` 全為 `0`、非生效裁定、非外部 profile 啟用鍵）** | 資訊探索舊補丁群（未啟用） | `branch92`、`branch92Rule`、`tablePlan92`、`ownViewRisk96`、`ownViewRiskMode96`、`signal96`、`engineCopyKeep98`（以上 7 鍵預設全為 `0`） | `unifiedInfoWeight`＋`unifiedIdsMode`（公開聯合 EIG＋照派資訊歸零） |
| **Wave 1（零風險死開關，經核對 `DEFAULT_AGENT_TUNING` 全為 `0`）** | 派西與角色釋放舊補丁群 | `percivalNoInfo74`（`0`）、`merlinPivotalRB`（`0`）、`percivalWithinLoyalRB`（`0`）、`merlinSecondOrderRB`（`0`）（`merlinWithinLoyalRB` 2026-12-16 起預設 `0.05`（#611），不是死開關，移出 Wave 1） | `unifiedPercivalShield`＋`unifiedExpWeight` |
| **但書移出 Wave 1（非零風險或屬待量測機制，不稱死開關）** | 外部 profile／練習房啟用與站長 12/03 待量測機制 | (1) **`merlinTierCover82`**（及 `merlinTierCoverScope82`）：於 `packages/server/src/ai/league/exploiterProfiles.ts` 被設為 `1`，**不算零風險**；<br>(2) **`engineCopyGuard98`**：在 PR `#470`（站長決定 `#406`）將於練習房開成 `0.9`，**`#470` 合併後本清單須同步改歸啟用鍵**；<br>(3) **`merlinCK97`、`roleCK97`**（及受 `roleCK97` 控管之參數值 `roleCKPrice97 = 0.25`）：依站長 2026-12-03 裁定實作之**待量測機制**，不應稱為「死開關」 | 須先完成對應環境（剝削者測試／`#470` 練習房）核對或站長 12/03 機制量測與確認，方可決定保留或替換 |
| **需成對消融＋站長確認（含站長生效裁定鍵、其附屬鍵與 `humanProfile.ts` 啟用鍵）** | 生效裁定之梅林／資訊／照派機制與真人桌啟用鍵 | **站長生效裁定及附屬鍵**：`merlinGatedThumb83`（預設 `1`，站長 2026-11-26 裁定）與附屬鍵 `merlinGatedThumbA83`、`merlinGatedThumbB83`、`merlinGatedThumbLake83`、`merlinGatedThumbScope83`；`infoValue92`（預設 `0.3`，站長 2026-12-02 #302 裁定）與附屬鍵 `infoCont92`、`infoScope92`；`exactCopy93`（預設 `0.6`，站長 2026-12-02 #303 裁定）與附屬鍵 `exactCopyRoles93`。<br>**`humanProfile.ts` 真人桌啟用／相關鍵**：`merlinLoyalFree80`（`DEFAULT` 為 `0`，`humanProfile.ts` 設 `0.5`，站長 2026-11-25 裁定）與 `merlinLoyalFreeScope80`；`copyDiscount55`（`humanProfile.ts` 設 `0.75`）、`copyRepeat55b`、`copyFreq55b`、`loyalCopyCap63`（`tuning_retirement_audit.md` 標為成對消融）；`thumbBlend74`（`humanProfile.ts` 設 `0.25`） | 須在統一效用通過驗證後，逐機制執行成對消融並取得**站長確認**方可替換或退役 |
| **Wave 2（需經成對消融後退役；湖中鏈硬過濾除外）** | R97 細碎權重與舊選湖評分補丁 | `entropyDirty97`、`entropyKappa97`、`entropyAlpha97`、`entropyAlphaVotes97`、`entropyBeta97`、`entropyRho97`、`entropyGamma97`、`entropyTau97`、`entropyCascade97`、`goodLakeEntropy`、`goodLakeChainFuture`、`goodLake39`、`goodLake41`（**注意**：`goodLakeChain*` 中對應「藍方不說謊」之**湖中鏈硬過濾**屬鐵邏輯，Wave 2 退役舊選湖評分項時**絕不可將該硬過濾一併退掉**） | 整合進 `unifiedUtilityMode`（核心內部固定由真人條件 logit 校準常數，並保留湖中鏈硬過濾） |
| **永久保護（嚴禁退役或關閉）** | 鐵邏輯與硬規則核心 | `HARD_RULE_PROTECTED_KEYS`（10 鍵：`goodQuestSuccessGuard`、`mustFailGate`、`teamDominanceGate`、`beliefCertainFacts`、`redPossibleClaimsOnly`、`redMatchPointFail`、`percivalLoyalVote`、`percivalCertainExclusion`、`percivalBlueLake`、`returnLake`）、`showBadRules`（預設 `1`，控管 `enforceObserverRules`）、`practiceFix1129`（預設 `3`）、`humanProfile.ts` 專屬鍵與 `packages/server/src/arena/knobs.ts` 白名單 | 無開關鎖死（`IronGate.ts`、`IRON_LOGIC_GATE_KEYS`）或永久保護鍵 |

---

## §5 RSI 離線驗證矩陣

本節提供分階段離線驗證協議（其中冷啟動腳本須待 #442 合併或於實作 PR 補齊後方可執行）。所有實驗均須固定 repo SHA、固定資料快照、使用同 seed 成對對照（paired-seed counterfactual），且嚴格分離訓練集與驗證集。

### 5.1 Stage 0：冷啟動零變動與硬不變量檢核（必過前置）

| 檢核項目 | 執行方式／腳本 | 驗證目標與通過門檻 |
|---|---|---|
| **12×1,000 冷啟動檢核** | 採用 #442 草稿之 `packages/server/scripts/wave0_cold.sh`（尚未合併，待合併或同等腳本到位後執行；12 組獨立種子 × 1,000 局標準 10 人局自我對打，全開關維持預設 `unified* = 0`） | 與 `d97bae6` 基準線逐局結局、決策序列與雜湊 **100.0% 完全相同（0 差異局）**；確認新程式碼載入零副作用且平均決策延遲增幅 $< 1\%$ |
| **CI 硬不變量全套** | `packages/server/src/ai/invariants/invariants.ci.test.ts` ＋ `IronGate.test.ts` | 全數 40+ 項不變量（含 `INV-IR-T/V/L/D/LOCK`、`INV-LOCK`、`INV-T1/V1/K1/K1V`、`INV-M1`、`INV-Pe1/Pe2/R1NT/PL/PL2`、`INV-PR1`、`INV-OBS`、`INV-Q1/Q2`、`INV-A1/A2`、`INV-R1/R2`）**違反數 = 0** |
| **情境題庫回歸** | `packages/server/src/ai/scenarios/scenarioSuite.test.ts` | A0／A1 硬規則題與站長裁定題 **100.0% 通過** |

### 5.2 Stage 1：2×2 因子消融與紅方反制壓力測試（`K = 2,000` → 確認 `K = 3,000` 配對局）

使用 `packages/server/scripts/knights/rsi/`（`ibrSim.ts`、`evaluate.ts`、`lockAssassin.ts`）跑成對自我對打，共設 **5 組實驗變體**對照 `base`：

1. **V1（A1 梅林分級暴露）**：`unifiedUtilityMode=3, unifiedExpWeight=w_e, unifiedMerlinTemp=tau`
2. **V2（A1 梅林＋派西主動掩護）**：V1 ＋ `unifiedPercivalShield=w_p`
3. **V3（A2 公開聯合熵選湖＋線性 EIG 派隊）**：`unifiedUtilityMode=5, unifiedInfoWeight=w_i, unifiedIdsMode=0`
4. **V4（A2 公開聯合熵選湖＋IDS 資訊比率派隊）**：`unifiedUtilityMode=5, unifiedInfoWeight=w_i, unifiedIdsMode=1`
5. **V5（A1＋A2 完整統一效用）**：`unifiedUtilityMode=7` ＋ V2 與最佳 A2 組合

**強制紅方重新擬合反制檢核（Anti-Overfit Gate，防重演 `Round88` 教訓）**：
- 對通過初篩的候選（V2、V5），必須在獨立訓練集（`3,000` 局新種子自我對打）重新擬合刺客模型（`WorldLines75` / `AssassinModel` 權重），再於**未見過的測試集（`3,000` 局新種子）**量測藍方三藍活淨變化。
- 若重新擬合刺客後三藍活反轉為負（`< 0.0 pp`），立即否決該組參數並調高 `unifiedMerlinTemp` 重新驗證。

### 5.3 Stage 2：ACD 151,200 局全配置配對對照與真人一致率

對通過 Stage 1 反制檢核的唯一勝出配置，執行完整全配置與真人基準驗證：
- **ACD 全配置配對對照**：151,200 局（seed `acd-2026-12-01`，10 位 AI 騎士，涵蓋所有 10 人局角色排列），與 `docs/ai/gap/acd-outcomes.json` 基準逐局配對比較；同時產出 10 個梅林座位分層表（重點監控 `5家`、`0家`、`0家=莫德雷德` 子集與前半區 3 可見紅子集）。
- **真人牌譜一致率檢核**：透過 `packages/server/src/ai/benchmark/agreement.ts`（按日期切分訓練／驗證、按局群集計算信賴區間），檢查派隊、投票、選湖與刺殺四項與真人強者組的行為一致率，確認沒有「為了贏機器人而出現反人類怪招」。

### 5.4 量化採用／否決門檻表

除「安全性與邏輯（0 違反）」與「冷啟動相容（100% 逐局相同）」屬硬性底線外，下表其餘量化採用門檻與否決紅線皆為**初始假設值，待 Stage 1 校準**。所有指標須**同時滿足**方得進入採用審查；任一「否決紅線」觸發即自動退回修改：

| 評估維度 | 核心指標 | 現行基準（`d97bae6` / ACD `base`） | 採用門檻（Pass；除前兩列外為初始假設值，待 Stage 1 校準） | 否決紅線（Reject；除前兩列外為初始假設值，待 Stage 1 校準） |
|---|---|---|---|---|
| **安全性與邏輯** | 全套硬不變量（`INV-IR-*`、`INV-OBS` 等） | 0 違反 | **0 違反**（硬性底線） | 任何 1 次違反 |
| **冷啟動相容** | #442 草稿之 `packages/server/scripts/wave0_cold.sh`（尚未合併；12×1,000 局，全權重 `= 0`） | 基準雜湊 | **100% 逐局相同**（硬性底線） | 任 1 局分歧 |
| **藍方總體強度** | ACD 151,200 局全體**三藍活**（藍勝率） | 36.1% [35.9, 36.3] | **$\ge +0.8\text{ pp}$**（$\ge 36.9\%$，配對 $p < 0.01$） | $< +0.3\text{ pp}$ 或退步 |
| **A1 核心痛點** | 梅林坐 **`5家` 三藍後刺中率 `K/(K+B)`** | 69.3% [68.5, 70.1] | **下降 $\ge 5.0\text{ pp}$**（降至 $\le 64.3\%$） | 下降 $< 2.0\text{ pp}$ 或 `5家` 三紅上升 $> +2.0\text{ pp}$ |
| **A1 淨收益保護** | 梅林坐 **`5家` 三藍活** | 25.7% [25.0, 26.4] | **$\ge +3.5\text{ pp}$**（$\ge 29.2\%$） | $< +1.5\text{ pp}$ |
| **無副作用護欄** | 梅林坐 **`0家` 三藍活**與**全體三紅率** | `0家` 43.4%／全體三紅 36.6% | `0家` 退步 $\le 0.5\text{ pp}$；全體三紅上升 $\le 0.5\text{ pp}$ | 任一項惡化 $> 1.0\text{ pp}$ |
| **抗反制韌性** | 刺客重新擬合後（獨立 3,000 局）全體三藍活 | 基準對照 | **淨增益仍 $\ge +0.4\text{ pp}$** | 轉負（$< 0.0\text{ pp}$） |
| **A2 探索健康度** | R1–R2 非強制完全照派率（`isExactCopy93`） | `exactCopy93: 0.6` 已是現行預設（`AgentTuning.ts` 註解約 `12.3% → 約 5%`）；待以 `d97bae6` 實測基準 | **待以 `d97bae6`（含 `exactCopy93: 0.6`）實測基準後再定降幅門檻**，且前半區未檢驗座位覆蓋率上升 | 照派率較 `d97bae6` 實測基準顯著上升，或 R1–R2 出現異常高髒隊率 |
| **真人一致率** | 強者組綜合一致率（派隊／投票／選湖） | `agreement.ts` 基準 | 不低於基準 **$-0.3\text{ pp}$**（且選湖與 R1–R2 派隊一致率持平或提升） | 任一核心維度下降 $> 1.0\text{ pp}$ |
| **效能預算** | 單步決策延遲（平均 / P95） | 基準延遲 | 平均 $\le +1.5\text{ ms}$、P95 $\le +5.0\text{ ms}$ | P95 超過 $+10.0\text{ ms}$ 或超時 |

---

## §6 實作交接檢查清單（給 Claude 開工順序）

1. **PR-1（骨架與冷啟動）**：新增 `packages/server/src/ai/info/unifiedUtility.ts` 與 §4.2 的 6 個預設為 `0` 之 `AgentTuning` 鍵；接入 `ForwardAgent.decide0`（位於 `enforceIronRules` 前置）；以 #442 草稿之 `packages/server/scripts/wave0_cold.sh`（尚未合併，待合併或於本 PR 補齊後執行；12×1,000）與 `invariants.ci.test.ts` 驗證 0 差異、0 違反。
2. **PR-2（A2 公開聯合熵選湖＋IDS 派隊）**：在 `GoodLakeInfo.ts` 實作 `jointEntropyBits` 路徑（受 `unifiedUtilityMode & 4` 控制），並在 `unifiedUtility.ts` 接上 `missionInfo92` 與 `voteEig`；跑 Stage 1 V3/V4 消融。
3. **PR-3（A1 梅林分級藏身＋派西主動掩護）**：在 `unifiedUtility.ts` 接入 `merlinLeak97`、`merlinExposure88`、`percivalRead39` 與分級倍率 $\omega_{\text{seat}}$；補齊 `INV-OBS` / `INV-Pe2` 單元測試；跑 Stage 1 V1/V2/V5 與刺客重擬合反制驗證。
4. **PR-4（ACD 151,200 局全配置定案與 Wave 1 開關退役）**：產出完整 ACD 報表並提交站長裁定；通過後依 §4.3 清單啟動 Wave 1 死開關退役。
