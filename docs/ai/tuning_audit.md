# 百科AI（AI騎士）參數盤點與整併

> 2026-12-05。回答站長的問題：「真的需要這麼多參數嗎？有沒有重新掃過，找出重複、互相矛盾、可以合併、或可以用更好的新參數取代的？」
> 老實說：之前沒有人整份掃過。這份是第一次。
>
> 座位寫法：1–9 號、0 = 「0家」（第 10 個座位）。例：「派 2350」= 派 2、3、5、0 家。

## 0. 結論（先看這裡）

- **現在有 464 個開關**：`AgentTuning.ts` 在 main 上 436 個（342 個數字、94 個開／關；296 個預設是 0 或關、140 個開著），加上今晚要合併的 PR 新增的 28 個（#409 紅藍第 3 輪 14 個、#410 共識層 7 個、#411 百科覆蓋 7 個；#413 鐵邏輯沒有新開關）。
- **真正需要給人調的旋鈕大約 26 個**（第 3 節），外加一組鎖死的鐵邏輯（沒有旋鈕）、AI騎士 的殘差層護欄、和不對外的研究開關。
- 464 個裡：**刪除 143、合併 241、由原則取代 57、矛盾 10、保留 13**（第 2 節）。
- **矛盾 8 組**（第 4 節）：最嚴重的是「紅方湖：盡量湖隊友（站長 10/13）」和「一半照忠臣挑（站長 12/02 裁定 0.5）」——兩個都是站長的裁定，現在由局面雜湊決定誰贏；還有好人湖有 5 種寫法排成一串，開了前面的後面就完全不跑；擂台開放給 AI騎士 作者調的三個藍方投票門檻，在現行引擎裡幾乎不被讀。
- **第一階段（這個 PR）**：刪掉 141 個「預設關、量過不採用、不是站長提出、正式預設／AI騎士 名冊／RSI／真人桌／腳本都沒用」的開關和它們的程式路徑。**預設行為逐一相同**：同一組種子、12 種設定（正式預設、四種真人桌讀法、擂台名冊上的 AI騎士、6 個剝削者），刪之前和刪之後每一局的完整紀錄雜湊都一樣（第 5 節）。
- **第二階段（另開 PR，會改行為）**：把合併／由原則取代的開關收成第 3 節的旋鈕。這裡只寫計畫和量測，不在這個 PR 改行為（第 6 節）。
- 站長提出的開關一個都沒有刪；站長說「我提的都打開，就算沒提高勝率」——第二階段會把這些行為改寫成通用的機制，行為保留。

## 1. 怎麼盤點的

1. 從 `AgentTuning.ts` 的介面讀出每一個鍵、型別、預設值（`DEFAULT_AGENT_TUNING`）和註解。
2. 每一個鍵在整個 repo 搜尋（排除 `AgentTuning.ts` 自己、`node_modules`），分成：正式程式（`packages/server/src`，排除註解行）、擂台（`src/arena/*`、`scripts/arena/*`、`community-bots/*` 的 AI騎士 profile、聯賽剝削者 `league/exploiterProfiles.ts`）、真人桌讀法（`humanProfile.ts`）、RSI（`scripts/knights/rsi/*`、`docs/ai/rsi/*`）、研究腳本、測試、文件。
3. 用字串動態組出來的鍵另外查：`vote40*` 21 個在 `BlueRound40.ts` 用 `` `vote40${格子}${角色}` `` 讀，**不是死碼**（但預設全 0、量過不採用）。其他 415 個都有直接讀取。
4. 開著的 PR（#409、#410、#411、#413、#412、#414）的 diff 也搜一遍：有讀到的鍵（例如 #409 的 ForwardAgent 呼叫 `redMatchPointApprove`、RSI 狀態檔用 `redPairOne78Who`；#411 的百科覆蓋表引用 `lakePlanLead47`、`overFail98a`、`merlinEvAssassin88` 等）都不刪。
5. 「站長提出」：註解寫 Edward／站長／專案負責人／GM 決定的算「是」；練習局、玩家回報（站長轉來的）另外標「玩家回報」；Gemini 的建議另外標。
6. 量測數字照註解和 `docs/ai/optimization_loop.md`、`strength_benchmark.md`、`logic_first.md`、PR 文件裡寫的抄，沒有寫的不估。

五個桶的定義（每個鍵只放一個桶）：

| 桶 | 意思 |
|---|---|
| 刪除 | 沒有人讀；或預設關、量過不採用、不是站長提出的舊實驗；或已經被後來的做法取代 |
| 合併 | 和別的鍵重複或幾乎重複（例如梅林／派西／忠臣三份同一個門檻、同一個想法的不同回合版本），可以收成一個旋鈕＋係數 |
| 由原則取代 | 站長的原則（鐵邏輯、證據金字塔、五格、好人湖資訊最大化、梅林像忠臣）已經涵蓋的特例 |
| 矛盾 | 和另一個鍵同時開著時方向相反，或一個默默蓋掉另一個 |
| 保留 | 做的事情獨一無二，直接變成目標結構的旋鈕 |

## 2. 分桶總表

| 桶 | main（436） | 開著的 PR（28） | 合計 | 第一階段已刪 |
|---|---|---|---|---|
| 刪除 | 143 | 0 | 143 | 141 |
| 合併 | 219 | 22 | 241 | 0 |
| 由原則取代 | 52 | 5 | 57 | 0 |
| 矛盾 | 10 | 0 | 10 | 0 |
| 保留 | 12 | 1 | 13 | 0 |
| 合計 | 436 | 28 | 464 | 141 |

「第一階段已刪」= 這個 PR 已經把鍵和程式路徑拿掉。刪除桶裡另外 2 個（`oberonLakeSeeksTeammates`、`assassinVisibleRedLikelihood`）還有研究腳本在用，先留著，等腳本改寫再刪。

## 3. 目標結構：約 26 個看得懂的旋鈕

原則：**鐵邏輯和證據規則不給調**（做了就會被任何第三方讀成鐵紅的事，任何角色都不做）；**能調的只有「風格」與「門檻」**，而且每一個旋鈕都對到站長的一條原則。

| 組 | 旋鈕數 | 內容 |
|---|---|---|
| 鐵邏輯（L0） | 0（鎖定） | a>b o、a>b x、任務鐵咬、贊成／派鐵紅＝鐵紅、不派鐵藍＝鐵紅（只看提議）、A0／A1、表壞、不可能的宣告、還湖 |
| 證據金字塔（B1–B3） | 3 | 讀人表（固定）、證據份量（任務 ≥ 湖 ≥ 派票＋黑白球）、讀人深度 |
| 五格共識（C1–C6） | 6 | 五格門檻、投票門檻（＋角色係數）、異常票時機、尊重前人、分散不照抄、資訊價值 |
| 好人湖（K1） | 1 | 資訊最大化＋信任鏈權重 |
| 梅林（M1–M2） | 2 | 刺殺後驗上限、像忠臣的程度 |
| 派西（P1–P2） | 2 | 拇指讀法、放資訊的條件 |
| 紅方（R1–R7） | 7 | 藏牌率、出牌分工、投票（偽裝／否決）、帶隊友、藏身派法、湖誰、湖宣告 |
| 刺客（A1–A2） | 2 | 模型、讀法權重 |
| 像真人（X1）、對手類型（H1） | 2 | 所有 Half／Mix 收成一個混合比例；真人桌讀法收成一個對手類型 |
| AI騎士 護欄（KN） | 擂台層 | 騎士殘差層不能騎公開乾淨核心、不能照抄 |
| 研究（Z） | 不對外 | RSI 手臂、剝削者手臂、還沒採用的 PR 開關 |

逐一對照（只列合併／由原則取代／矛盾／保留的鍵；刪除的同類實驗只列數量）：

| 旋鈕 | 名稱 | 取代哪些舊鍵（數量） | 站長原則 |
|---|---|---|---|
| L0 | 鐵邏輯（鎖定，沒有旋鈕） | `evilVouchFollowUp`、`goodVouchFollowUp`、`goodQuestSuccessGuard`、`beliefCertainFacts`、`rule3PostLakeOnly`、`beliefChainProjection`、`forcedVoteZeroBits`、`teamDominanceGate`、`mustFailGate`、`redPossibleClaimsOnly`、`returnLake`、`goodLeadConsistent`、`leaderSelfApprove`、`oberonMatchPoint`、`redVouchConsistent`、`leaderSelfApproveOffTeam`、`oberonBiteReject`、`redMatchPointFail`、`goodProvenRedBar`、`trembleConventions56b`、`merlinKnownRed54`、`practiceFix1129`、`showBadRules`、`saveTime91`、`neiHeiConsistency95`、`merlinFatalR4`（26） | 鐵邏輯：a>b o、a>b x、任務鐵咬、贊成／派鐵紅＝鐵紅、不派鐵藍＝鐵紅；A0 好人出成功、A1 兩敗後必出失敗、表壞、不可能的宣告、還湖 |
| B1 | 讀人表（固定設定） | `worldShareBelief`、`bayesBelief`、`beliefBotTables`、`beliefKeyVoteCells`、`beliefRedAloneCells`、`beliefStrongTables`、`beliefUnified`、`beliefLeadStrong`、`beliefRecalib`、`beliefConventionTremble`、`missionRole56`、`mlBelief90`、`mlBelief90Scope`（另有 5 個已刪的同類實驗）（13） | 證據金字塔：同一套讀人模型給所有藍方座位 |
| B2 | 證據份量：湖 w湖、派票＋黑白球 w行為 | `beliefBiteCell`、`beliefTemper`、`beliefLakeIso41`、`beliefLakePick45`、`lakePickSuspicion50`、`copyDiscount55`、`copyRepeat55b`、`copyFreq55b`、`missionJoint56`、`viewpointPow53`、`blueVoteTemper57`、`retroWhite91`、`neiHeiRead95`、`biteRead96`、`neiHeiRepeat98`、`loyalCopyCap63`（另有 6 個已刪的同類實驗）（16） | 證據金字塔：任務結果（1）≥ 湖中女神（w湖）≥ 派隊＋黑白球（w行為），自己的角色資訊蓋過一切 |
| B3 | 讀人深度（第三方主觀視角） | `loyalMerlinRead`、`beliefPolicyVotes`、`ownView`、`ownViewKeep`、`loyalRationality50`、`viewpoint53`、`tailRead62`、`r2Lead72`、`worldDM89`、`worldDM89Scope`、`beliefLeadBlend`、`beliefRecursiveLeadScope`、`beliefLeadRecursive`、`beliefRecursive`（另有 8 個已刪的同類實驗）（14） | 鐵邏輯／讀法：從任意第三方讀每個人的主觀視角 |
| C1 | 五格門檻（偏紅／偏藍兩條線） | `percivalCertainExclusion`、`teamPassRank`、`goodLeaderWorldPick`、`goodCleanLead`、`exactPick53`、`consensusLayerRB`、`consensusAbilityRB`、`consensusRespectRB`、`consensusCascadeRB`、`consensusMarginRB`（另有 6 個已刪的同類實驗）（10） | 五格：鐵紅不派、偏紅排除、中立盡量避、偏藍放、鐵藍必派 |
| C2 | 藍方投票門檻（內黑 θ在、外白 θ外、賽點加嚴 κ；角色係數） | `percivalLoyalVote`、`goodCleanVote`、`goodCleanVotePercivalOnly`、`goodCleanVoteMaxAttempt`、`goodTailVote`、`goodKeyVote`、`goodVoteAlt`、`goodBayesR4Kept`、`leaderOppVote51`、`leaderOppVote51Delta`、`onTeamVote59`、`onTeamVote59R3`、`r2InnerBlack66`、`r2InnerBlack66Roles`、`innerBlackBar84`、`innerBlackEvGate63`、`goodBayesR4Mix`、`goodBayesGoodKey`、`goodBayesGood`、`goodBayesBadKey`、`goodBayesBad`、`goodBayesVote`、`humanBlueVoteRB`、`humanBlueVoteRolesRB`、`noWhiteBeforeLeadRB`（另有 38 個已刪的同類實驗）（25） | 五格決定票：隊上有偏紅以上就反對、全偏藍以上就贊成 |
| C3 | 異常票時機（洗尾外白 τ尾、提前出任務） | `loyalTailWhite`、`loyalTailWhiteLast`、`loyalTailWhiteEarly`、`mpTailWhite`、`goodReuseWhite`、`loyalTailWhiteLastTau`、`tailRedNoVouch45`、`earlyWhite49`、`earlyGo84`、`earlyGoOn84`、`wcDoubleTailWC`（另有 7 個已刪的同類實驗）（11） | 五格＋局勢：尾家偏紅時外白洗尾 |
| C4 | 藍隊長：尊重前人（照派傾向 ρ） | `teamReuse`、`r1ReadPrior`、`reuseByVotes`、`goodReuseExact`、`loyalR2Reuse`、`goodReuseNoMatchPoint`、`missedOpp47`、`r1SuccessTrust47`、`r1ReuseRate49`、`ironBite91`、`ironBite93`、`r12Respect94`、`r12Mix94`、`r12MixSide94`、`r1Split85`、`failTest85`、`loyalFlowPick`、`wcRbrR4WC`（另有 8 個已刪的同類實驗）（18） | 五格＋派票資訊：照派只在隊上全是偏藍以上時 |
| C5 | 藍隊長：分散不照抄（δ） | `loyalR2View`、`loyalSetPick`、`loyalFresh43`、`exactCopy93`、`engineCopyGuard98`、`loyalR1Spread`（另有 7 個已刪的同類實驗）（6） | 五格＋派票資訊：不同隊長不要全派一樣的隊 |
| C6 | 藍隊長：任務資訊價值（λ） | `lakePlanLead47`、`goLike56`、`infoValue92`、`tablePlan92`、`entropyCore97`、`entropyDirty97`、`entropyKappa97`、`entropyAlpha97`、`entropyAlphaVotes97`、`entropyBeta97`、`entropyRho97`、`entropyGamma97`、`entropyTau97`、`entropyCascade97`（另有 7 個已刪的同類實驗）（14） | 好人＝極大化藍方資訊（派隊版） |
| K1 | 好人湖：資訊最大化＋信任鏈權重 w鏈 | `goodLakeTargetMostSuspicious`、`goodLakeInfoMax`、`percivalBlueLake`、`merlinLakeLoyal`、`goodLakeEntropy`、`goodLakeTieSpread`、`goodLakeHuman`、`lakeUntainted51`、`lakeChain68`、`lakeChain68Scope`、`merlinLakeMix82`、`goodLake41`、`percivalLakeGuard39`、`goodLake39`、`percivalLakeNoMorgana`、`goodLakeChain`、`wcTailLakeWC`（另有 3 個已刪的同類實驗）（17） | 好人湖＝極大化藍方資訊 |
| M1 | 梅林刺殺後驗上限（像忠臣，最差像派西） | `merlinCoverRate`、`merlinEvAssassin88`、`merlinEvScope88`、`merlinEvTemp88`、`merlinPivotalRB`、`merlinWithinLoyalRB`、`merlinSecondOrderRB`（另有 1 個已刪的同類實驗）（7） | 梅林要像忠臣，最差像派西（刺客後驗上限） |
| M2 | 梅林像忠臣的程度（只在忠臣做不到時用能力） | `merlinDoomedRed`、`merlinVoteCover`、`merlinNormalVote`、`merlinZoneSignal`、`merlinLoyalStyle`、`merlinReuseNorm`、`merlinReuseSkip`、`merlinDoomedAvoid`、`merlinReuseExact`、`merlinReuseNoEarly`、`merlinOnTeamOwn`、`merlinFlowFollow`、`merlinPublicPipeline`、`merlinPublicTieBreak`、`merlinKeyApprove42`、`merlinKeyApprove41`、`merlinPublicThumb58`、`merlinOwnRank58`、`merlinForecast64`、`merlinForcedThumbGate64`、`merlinCover77`、`merlinLoyalFree80`、`merlinLoyalFreeScope80`、`merlinTierCover82`、`merlinGatedThumb83`、`merlinCK97`、`roleCK97`、`roleCKPrice97`、`merlinInnerBlackShield87`、`consensusMerlinSlackRB`（另有 13 個已刪的同類實驗）（30） | 梅林要像忠臣，最差像派西 |
| P1 | 派西拇指讀法 | `percivalThumbLogic`、`thumbBlend74`、`percivalRead39`、`consensusThumbRB`（另有 4 個已刪的同類實驗）（4） | 派西＝忠臣＋「兩拇指恰好一紅」 |
| P2 | 派西放資訊（除非縮小梅林範圍） | `percivalNoThumbsR1`、`percivalR1ThumbOnThumb`、`percivalLoyalStyle`、`tailClean52`、`percivalNoInfo74`、`percivalCarry39`、`percivalWithinLoyalRB`（另有 5 個已刪的同類實驗）（7） | 派西自由放資訊，除非會縮小梅林範圍 |
| R1 | 紅方出失敗／藏牌率 | `redHideEarly`、`mordredHideR1`、`redHideR1`、`redHideR1Who`、`redHideR4Solo`、`redHideHuman`、`redStackHide`、`redR2Lead61`、`oberonR1AlwaysFail64`、`overFail98c`、`humanRedCardRB`、`redPublicCardRB`（另有 1 個已刪的同類實驗）（12） | 紅方要真的出手：出失敗 |
| R2 | 紅方失敗牌分工（位階法） | `humanQuestCardRules`、`redRankOrder`、`redRankOrderR2Fix45`、`redPairOne78`、`redPairOne78Who`、`overFail98a`、`wcOberonHideWC`（另有 3 個已刪的同類實驗）（7） | 紅方要真的出手：出失敗（不撞牌） |
| R3 | 紅方投票：偽裝成忠臣的比例 vs 出手否決 | `r3NormalVotePrior`、`r3NormalVotePriorEvilOnly`、`redCleanApprove`、`redDivisionVote`、`redNormalVote`、`redKeyWhite`、`redCleanWhite`、`oberonNormalVote`、`redMatchPointApprove`、`redHumanVote`、`oberonSelfOnTeam`、`mordredSoloApprove`、`redTailVote`、`redCrowdWhite65`、`redEarlyBlack67`、`redKeyCrowd69`、`redR5Red71`、`redTailWhite84`、`redSixWhite84`、`redWhiteScope84`、`humanRedVoteRB`、`redBlueHabitRB`、`redPublicVoteRB`、`wcExposedWhiteWC`（另有 8 個已刪的同類實驗）（24） | 紅方要真的出手：否決 |
| R4 | 紅隊長：帶隊友上任務的比例 | `redR1Teammate`、`redStackRatio`、`redFavoriteMate`、`redTwoLines`、`redStackRate65`、`wcNoNextTailWC`（6） | 紅方要真的出手：把紅送上任務 |
| R5 | 紅隊長：藏身派法 | `redCleanLook`、`redLoyalLeadEarly`、`redLeadOff45`、`redSpread93`、`redBreak94`（另有 4 個已刪的同類實驗）（5） | 紅方要真的出手（但不被讀成鐵紅） |
| R6 | 紅方湖：湖誰（湖隊友比例） | `evilLakeHumanStrategy`、`redLakeLoyal`、`redLakeHuman`、`redLakeDisguise50`、`redPlan92`（另有 1 個已刪的同類實驗）（5） | 紅方要真的出手：毒湖 |
| R7 | 紅方湖：宣告（嫁禍／掩護率） | `evilLakeFrameHumanRate`（另有 1 個已刪的同類實驗）（1） | 紅方要真的出手：毒湖 |
| A1 | 刺殺模型（模型／經驗規則） | `assassinModel`、`assassinHeuristicVisibility`、`mlAssassin90`（3） | — |
| A2 | 刺客讀法權重（票、派隊、湖、照派、尾家） | `assassinVisibleRedTier`、`assassinIgnoreDoomed`、`assassinMerlinVotes`、`assassinLeadRead`、`assassinVoteModel`、`assassinLakeRead`、`assassinVoteEps`、`assassinReuseRead`、`assassinDoomedRead`、`assassinTailRead45`、`assassinDerivability50`、`assassinPath61`、`assassinSight71`、`assassinWorldLine75`、`assassinWorldLineOwn75`、`assassinFailReuse86`、`wcSourceReadWC`（另有 3 個已刪的同類實驗）（17） | 梅林最差像派西（刺客讀法是對手） |
| X1 | 混合比例（像真人、不被摸出規律） | `goodKeyVoteHalf`、`redSelfOnTeamHalf`、`r2InnerBlack66Mix`、`splitMix86`、`engineCopyKeep98`（另有 4 個已刪的同類實驗）（5） | — |
| H1 | 對手類型（真人桌讀法：AI／弱／一般／強） | （0） | — |
| KN | AI騎士 殘差層護欄（擂台層，不在引擎） | `knightRideGuard94`、`knightCopyAny95`、`knightExactCopy95`、`overFail98b`（4） | 鐵邏輯（騎士層也守） |
| Z | 研究手臂（不對外：RSI／剝削者／未採用的 PR 開關） | `r1Ride86`、`assassinTierSoft86`、`poolNeiHeiRB`、`poolNeiHeiMixRB`、`poolNeiHeiScopeRB`、`spreadLeadRB`、`spreadLeadRolesRB`、`redHideMidRB`、`redLakeShowBadRB`、`redLakeFrameRB`、`redLakeCoverRB`、`loyalMimicMerlinRB`、`topTierCellRB`、`bottomTierGuardRB`（14） | — |

AI騎士 擂台白名單（`arena/knobs.ts`，現在 19 個）在第二階段改成對到上面的旋鈕：例如 `goodCleanVote`／`goodKeyVote`／`goodTailVote` 改成 C2 的 θ外／κ（見矛盾 #3），`redStackRate65` 和 `redStackRatio` 合成 R4。

## 4. 矛盾（同時開著會互相打架）

每一組都有測試示範：`packages/server/src/ai/TuningContradictions.test.ts`（測試只示範現況，不改行為）。

| # | 配對 | 具體情境 |
|---|---|---|
| #1 | redLakeDisguise50 ＋ redLakeLoyal ⟷ evilLakeHumanStrategy | 紅方持湖、可以湖隊友：evilLakeHumanStrategy（站長 10/13「盡量湖隊友並說謊」）要湖隊友；redLakeDisguise50（站長 12/02 裁定預設 0.5）在一半的局面、redLakeLoyal（開著時每一次）改成照公開忠臣挑——兩個都是站長裁定，現在預設是「一半湖隊友、一半裝忠臣」，誰贏取決於局面雜湊。 |
| #2 | merlinDoomedRed ＋ merlinCoverRate ⟷ merlinLoyalStyle | R1–R2 注定被否決的提議、梅林當隊長：merlinDoomedRed（預設開）要換一個看得到的紅進去躲刺；merlinLoyalStyle（預設開）讓梅林隊上不放看得到的紅。正式路徑先走 merlinLoyalStyle，merlinDoomedRed 永遠走不到（只在後備路徑），開關看起來開著其實沒作用。 |
| #3 | goodCleanVote／goodKeyVote／goodTailVote ⟷ goodBayesVote | R3 起、非強制、忠臣或派西不是隊長：goodBayesVote=3 用 goodBayes* 四個門檻決定，goodCleanVote／goodKeyVote／goodTailVote 不讀。擂台白名單照樣開放這三個給 AI騎士 調（knobs.ts 自己寫「只在少數局面有作用」），作者調了看不到效果。 |
| #4 | mordredHideR1／redHideR1／redHideR1Who ⟷ redHideHuman | R1、刺客或莫德雷德是隊上唯一看得到的紅：redHideHuman（預設開）照強者比例（刺客 33%、莫德雷德 11%）決定；mordredHideR1（預設開，莫德雷德一律藏）、redHideR1=1（刺客一律藏）在 redHideHuman 開著時不讀。三個舊開關看起來開著，實際被蓋過。 |
| #5 | teamReuse ⟷ exactCopy93（＋engineCopyGuard98） | R2 起、藍隊長、上一隊減上一個隊長加自己（完全照派）在候選裡：teamReuse 給照派加分；exactCopy93=0.6（站長 12/02 裁定）把完全照派換成乾淨機率 ≥ 0.6×原本的其他隊。一個推、一個拉，最後結果看兩層的先後，不是一個清楚的「照派傾向」。 |
| #6 | goodLakeChain／goodLakeEntropy／goodLake41／goodLake39 ⟷ goodLakeInfoMax | 好人持湖：pickLakeTargetForTeam 依序試 goodLakeChain → goodLakeEntropy → goodLake41 → goodLake39，任何一個開著就直接回傳，goodLakeInfoMax（預設開、站長 10/13）連同它的 humanPool／lakeChain68／lakeUntainted51 都不跑。同一個原則四種寫法，開兩個時只有排在前面的有作用。 |
| #7 | percivalCarry39（值 1、2） ⟷ percivalCertainExclusion | 派西當隊長、R2 起、讀法對拇指有信心：percivalCarry39=1／2 硬擋比較像莫甘娜的那根拇指；percivalCertainExclusion（INV-Pe2）只准硬排除確定紅。註解自己寫「和邏輯優先 1E／INV-Pe2 衝突」；預設 3 避開了，但值 1、2 還能設。 |
| #8 | evilLakeClaimAlwaysGood ⟷ evilLakeFrameHumanRate | 紅方持湖、湖到藍方、紅方聽牌、兩人同出過失敗任務：evilLakeFrameHumanRate 照真人比例宣紅（嫁禍）；evilLakeClaimAlwaysGood 開著時一律宣好，照註解「以一律宣好為準」把嫁禍蓋掉。第一階段已刪 evilLakeClaimAlwaysGood（預設關、不是站長提出、和「紅方要毒湖」相反）。 |

## 5. 第一階段（這個 PR）：只刪死的，行為逐一相同

（進行中：程式路徑刪除與逐局比對正在跑，完成後補上數字。）


## 6. 第二階段計畫（會改行為，另開 PR）

（進行中。）


## 7. 給開著的 PR 負責人的建議（不刪你們的鍵）

| PR | 建議 |
|---|---|
| #409 紅藍第 3 輪 | `humanRedVoteRB`／`redBlueHabitRB` 和 `redHumanVote`、`redNormalVote` 是同一件事（紅方照真人／忠臣投），建議收成 R3 一個比例；`humanRedCardRB` 和 `redHideHuman` 同一件事（R1）；`noWhiteBeforeLeadRB` 和 `leaderOppVote51` 位元 2 重複；`merlinWithinLoyalRB`、`merlinSecondOrderRB`、`merlinPivotalRB` 和朋友回饋分支的「梅林刺殺後驗上限」做同一件事，四個請選一個當 M1；`percivalWithinLoyalRB`（派西學忠臣）和站長「派西自由放資訊，除非縮小梅林範圍」方向相反，請確認。這個 PR 刪掉的鍵不在你們的候選清單裡（只在 `describeAgentTuning` 那一長行），合併時那一行會衝突，我會在合併 main 時處理。 |
| #410 共識層 | `consensusLayerRB` 就是 C1 本體；α、κ、δ 四個連續版權重五格決策不讀，建議移到研究（Z）或拿掉；`consensusMerlinSlackRB` 對到 M2、`consensusThumbRB` 對到 P1。你們量到藍方全開對藍方不利（紅方勝率 +1.95pp），和站長「我提的都打開」衝突，要站長決定（第 8 節）。 |
| #411 百科覆蓋 | `wcTailLakeWC` 和 `goodLake41` 低兩位（紅方兩勝／最後一湖）是同一個局面，建議收進 K1；`wcExposedWhiteWC` 收進 R3；百科覆蓋表引用的 `lakePlanLead47`、`overFail98a`、`merlinEvAssassin88`、`goodBayesR4Mix`、`engineCopyGuard98`、`goodLake39`、`percivalLakeNoMorgana`、`beliefLakeIso41`、`beliefLakePick45`、`assassinTailRead45`、`merlinPublicTieBreak` 這次都**沒有刪**。 |
| #413 鐵邏輯 | 沒有新開關。`teamDominanceGate`、`mustFailGate` 在 IronGate 之後只剩「示範舊行為」的用途，第二階段建議把這兩個鍵拿掉（IronLogic 已經鎖成開著）。 |
| 朋友回饋分支（未推） | 「梅林刺殺後驗上限」就是 M1；請和 #409 的三個梅林開關只留一個。把站長提出的開關打開時，矛盾 #1（紅方湖）和 #2（梅林注定否決的提議）要先決定方向，否則打開沒有效果或互相抵銷。 |

## 8. 要站長決定的事

1. **紅方湖：湖隊友還是裝忠臣？**（矛盾 #1）站長 10/13「盡量湖隊友並說謊」（`evilLakeHumanStrategy`）和 12/02 裁定 `redLakeDisguise50=0.5`（一半照公開忠臣挑）同時生效，現在由局面雜湊決定。建議收成 R6 一個「湖隊友比例」，請站長給一個數字（原則「紅方要毒湖」偏向湖隊友）。
2. **紅方投票：偽裝還是出手？** 站長原則「紅方要真的出手：否決」；但現行 `redNormalVote=1`（擂台白名單）讓紅方不在隊上時照公開忠臣投——等於不否決。建議 R3 改成「偽裝比例」，關鍵局（紅方聽牌、藍方聽牌）一律照紅方利益投，請站長確認。
3. **共識層要不要打開？** 站長說「我提的都打開，就算沒提高勝率」；#410 量到藍方全開對藍方**不利**（紅方勝率 +1.95pp [+0.04, +3.86]），不是只有沒提高。打開、只拿來讀牌（解釋）、還是只開忠臣（+1.70pp，也不利）？
4. **擂台白名單的三個藍方門檻**（矛盾 #3）：`goodCleanVote`／`goodKeyVote`／`goodTailVote` 在現行引擎幾乎不被讀，AI騎士 作者調了沒效果。建議第二階段改成 C2 的 θ外／θ在／κ（現有 profile 自動換算），請站長同意改白名單（會影響 `community-bots/_knights/*` 的 profile）。
5. **梅林只要一個機制**：朋友回饋分支的「刺殺後驗上限」、#409 的 `merlinWithinLoyalRB`／`merlinSecondOrderRB`／`merlinPivotalRB`、第 88 回合 `merlinEvAssassin88` 都是「梅林看起來像忠臣、最差像派西」的不同寫法。建議只留後驗上限（M1），其他退成研究。
6. **派西學忠臣？** #409 的 `percivalWithinLoyalRB` 讓派西學忠臣，和站長「派西自由放資訊，除非縮小梅林範圍」相反；`percivalLakeGuard39`（縮小 10/14 的「派西湖是藍方湖」）也還在等裁定。
7. **開著但沒作用的開關**：`merlinDoomedRed`、`mordredHideR1`、`redHideR1`、`redHideR1Who`、`goodLakeTargetMostSuspicious` 預設開，但被後來的開關蓋過（第 6 節量測：關掉之後同一組種子幾乎每一局都一樣）。不是站長提出的（`merlinDoomedRed` 例外：10/28 同意的是刺客那一側），第二階段建議刪。


## 附錄 A：逐鍵表（464 個）

欄位：來源（main 或 PR 編號）、預設（main 上的 `DEFAULT_AGENT_TUNING`）、桶、目標旋鈕（第 3 節的代號）、理由、證據（讀的檔案；用到的地方；註解裡的量測）、站長提出、第一階段已刪。

| 鍵 | 來源 | 預設 | 桶 | 目標 | 理由 | 證據 | 站長提出 | 第一階段已刪 |
|---|---|---|---|---|---|---|---|---|
| `r3NormalVotePrior` | main | 0.6 | 合併 | R3 | 紅方 R3 起「正常票」加分（EvilOnly 開著只給紅方）；和 redNormalVote 都是「紅方投得像忠臣」，同一件事兩個做法 | 讀：ForwardAgent；用到：腳本 | 否 |  |
| `r3NormalVotePriorEvilOnly` | main | true | 合併 | R3 | 只是 r3NormalVotePrior 的範圍（紅方）；併進 R3 後不需要 | 讀：ForwardAgent | 否 |  |
| `evilLakeClaimAlwaysGood` | main | false | 刪除 | R7 | 預設關；開著時蓋掉 evilLakeHumanStrategy／evilLakeFrameHumanRate 的嫁禍（紅方永遠宣好＝不毒湖，和站長「紅方要毒湖」相反）；第一階段刪除 | 讀：LakePolicy | 否 | 是 |
| `goodLakeTargetMostSuspicious` | main | true | 由原則取代 | K1 | 預設開但只在 goodLakeInfoMax 找不到一致的紅方組合時才走到（後備）；「好人湖＝資訊最大化」已涵蓋 | 讀：LakePolicy；用到：腳本 | 否 |  |
| `humanQuestCardRules` | main | true | 合併 | R2 | R1 莫甘娜單紅出失敗（R4 那條標準局不生效）；是出牌分工的一個特例 | 讀：ForwardAgent、HeuristicAgent | 否 |  |
| `assassinModel` | main | true | 保留 | A1 | 刺殺主模型（擂台白名單） | 讀：HeuristicAgent、Round90、explain 等 6 檔；用到：擂台、腳本 | 否 |  |
| `evilLakeHumanStrategy` | main | true | 保留 | R6 | 紅方湖的主規則（站長 10/13 裁定「盡量湖隊友並說謊」）；R6 的核心 | 讀：LakePolicy、RedLakeFollowUp；用到：腳本 | 是 |  |
| `evilVouchFollowUp` | main | true | 由原則取代 | L0 | 紅方持湖者言行一致：不守信＝第三方讀成鐵紅；鐵邏輯（任意第三方視角）已涵蓋 | 讀：RedLakeFollowUp；用到：腳本 | 否 |  |
| `evilLakeFrameHumanRate` | main | true | 合併 | R7 | 嫁禍頻率照真人比例；R7 的一個值 | 讀：LakePolicy | 否 |  |
| `oberonLakeSeeksTeammates` | main | false | 刪除 | R6 | 預設關、量過「比真人更常湖到紅方而且略弱」不採用；只剩研究腳本 evilLakeStudy 用（第一階段保留到腳本改寫） | 讀：LakePolicy；用到：腳本 | 否 |  |
| `goodLakeInfoMax` | main | true | 保留 | K1 | 好人湖＝共同資訊極大化（站長 10/13）；K1 本體 | 讀：LakePolicy、explain；用到：真人桌、腳本 | 是 |  |
| `goodVouchFollowUp` | main | true | 由原則取代 | L0 | 好人持湖者言行一致（宣藍必帶、宣紅不帶）＝鐵邏輯 a>b o／a>b x 對持湖者自己 | 讀：BlueRound30、BlueRound33、ForwardAgent 等 6 檔；用到：腳本 | 否 |  |
| `teamReuse` | main | true | 合併 | C4 | 照派加分；C4「尊重前人」的一種 | 讀：TeamReuse；用到：腳本；量測：採用 | 否 |  |
| `redR1Teammate` | main | true | 合併 | R4 | R1 紅隊長以 48% 帶隊友；R4 在 R1 的值（擂台白名單） | 讀：RedR1Teammate、exploiterProfiles、knobs 等 4 檔；用到：擂台、腳本 | 否 |  |
| `percivalNoThumbsR1` | main | true | 合併 | P2 | 站長 10/14「一開始沒任何資訊時先預設不派」；P2 在 R1 的規則（擂台白名單） | 讀：ForwardAgent、HeuristicAgent、PercivalThumbs 等 6 檔；用到：擂台、腳本；量測：採用 | 否 |  |
| `percivalR1ThumbOnThumb` | main | true | 合併 | P2 | GM 決定 D5(b) 的例外；P2 的一部分 | 讀：PercivalThumbs | 是 |  |
| `goodQuestSuccessGuard` | main | true | 由原則取代 | L0 | A0 好人一律出成功（防護，不改行為）；鐵邏輯 | 讀：ForwardAgent、exploiterProfiles；用到：擂台 | 否 |  |
| `assassinHeuristicVisibility` | main | true | 合併 | A1 | 只在 assassinModel 關掉時的後備刺殺修正視野；屬於 A1 的後備路徑，不必單獨開關 | 讀：HeuristicAgent | 否 |  |
| `beliefCertainFacts` | main | true | 由原則取代 | L0 | 確定事實釘在 1／0＝證據金字塔＋IronRead 確定層 | 讀：BeliefOptions、exploiterProfiles；用到：擂台 | 是 |  |
| `rule3PostLakeOnly` | main | true | 由原則取代 | L0 | 硬3 只看湖後、嚴格支配＝IronGate R-CHAIN（a>b o） | 讀：BeliefOptions | 是 |  |
| `beliefChainProjection` | main | true | 由原則取代 | L0 | 湖鏈 s(C)≤s(B)≤s(A)＝IronRead 的 a>b 鏈 | 讀：BeliefOptions、knightAgent；用到：擂台 | 否 |  |
| `forcedVoteZeroBits` | main | true | 由原則取代 | L0 | 強制局合成票不算資訊＝證據規則（被迫的動作 0 bit） | 讀：BeliefOptions | 否 |  |
| `teamDominanceGate` | main | true | 由原則取代 | L0 | IronGate R-CHAIN 已無條件涵蓋（#413）；IronLogic 已鎖定開著 | 讀：IronLogic、LogicGates、catalog 等 5 檔；用到：擂台、腳本 | 是 |  |
| `mustFailGate` | main | true | 由原則取代 | L0 | IronGate R-CERT／V-CERT 已涵蓋（#413）；IronLogic 已鎖定開著 | 讀：IronLogic、LogicGates、catalog 等 5 檔；用到：擂台、腳本 | 是 |  |
| `percivalLoyalVote` | main | true | 由原則取代 | C2 | 派西＝帶拇指資訊的忠臣，票走一般好人邏輯；五格投票規則本來就這樣 | 讀：ForwardAgent、HeuristicAgent、PercivalThumbs 等 4 檔；用到：擂台 | 否 |  |
| `percivalCertainExclusion` | main | true | 由原則取代 | C1 | 派西只硬排除確定紅、其餘照嫌疑＝五格「鐵紅不派、偏紅排除」 | 讀：ForwardAgent、HeuristicAgent、exploiterProfiles；用到：擂台 | 否 |  |
| `percivalBlueLake` | main | true | 由原則取代 | K1 | 派西的湖是藍方湖（站長 10/14）＝好人湖資訊最大化 | 讀：LakePolicy、exploiterProfiles；用到：擂台 | 是 |  |
| `redPossibleClaimsOnly` | main | true | 由原則取代 | L0 | 紅方不做「不可能為真」的宣告＝鐵邏輯（做了就是鐵紅） | 讀：LakePolicy、explain、exploiterProfiles；用到：擂台 | 否 |  |
| `assassinVisibleRedTier` | main | true | 合併 | A2 | 練習回報 (b)：派過梅林看得到的紅的人排後面；A2 的分層 | 讀：HeuristicAgent、explain、exploiterProfiles；用到：擂台、腳本 | 玩家回報 |  |
| `assassinVisibleRedLikelihood` | main | false | 刪除 | A2 | 預設關：和模型的隊長特徵重複計算、交叉驗證沒有增益；只剩研究腳本用 | 讀：HeuristicAgent、explain；用到：腳本 | 否 |  |
| `returnLake` | main | true | 由原則取代 | L0 | 還湖（站長 10/26，不還＝認壞，確定層 A2）；鐵邏輯慣例 | 讀：LakePolicy、explain、exploiterProfiles；用到：擂台 | 是 |  |
| `teamPassRank` | main | 0 | 由原則取代 | C1 | 用「隊上紅數少於所需失敗數」排名；五格（偏紅排除）＋R-CERT 已涵蓋「一個 0.95 的人就會失敗」；預設關、只剩腳本 | 讀：ForwardAgent；用到：腳本 | 玩家回報 |  |
| `merlinDoomedRed` | main | true | 矛盾 | M2 | 預設開，但 merlinLoyalStyle（預設開）讓梅林隊上不放看得到的紅，正式路徑走不到這條；兩條方向相反（見矛盾 #2） | 讀：MerlinCover | 否 |  |
| `goodLeaderWorldPick` | main | 0 | 由原則取代 | C1 | 藍隊長照世界集合挑最會過的隊；五格決策（最大乾淨）已涵蓋；預設關、只剩腳本 | 讀：ForwardAgent；用到：腳本 | 否 |  |
| `worldShareBelief` | main | false | 合併 | B1 | 藍方嫌疑＝世界比例；bayesBelief 開著時被蓋過；只剩騎士「淺邏輯」心情層用 | 讀：BeliefOptions、knightAgent；用到：擂台 | 否 |  |
| `bayesBelief` | main | true | 合併 | B1 | 藍方嫌疑＝貝氏後驗；B1 本體 | 讀：BeliefOptions、GoodLeadConsistent、knightAgent；用到：擂台 | 否 |  |
| `assassinIgnoreDoomed` | main | true | 合併 | A2 | 站長 10/28：刺客不算 R1–R2 注定被否決的提議；A2 的一條 | 讀：AuditAgent、HeuristicAgent、checks 等 4 檔 | 是 |  |
| `redHideEarly` | main | 0 | 合併 | R1 | R1–R2 落單藏牌機率；被 redHideHuman 取代，只剩 RSI 用 | 讀：RedRound2；用到：RSI | 否 |  |
| `redCleanApprove` | main | 0 | 合併 | R3 | 紅方 R3 起放行沒隊友的隊（擂台白名單）；R3 的一個值 | 讀：RedRound2、exploiterProfiles、knobs 等 4 檔；用到：擂台、RSI、腳本 | 否 |  |
| `bayesThumbRoles` | main | false | 刪除 | P1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief、BeliefOptions、MerlinLoyalStyle | 否 | 是 |
| `merlinCoverRate` | main | 1 | 由原則取代 | M1 | merlinDoomedRed 的比例；那條被 merlinLoyalStyle 蓋過，梅林像忠臣＋刺客後驗上限取代 | 讀：MerlinCover | 否 |  |
| `goodCleanVote` | main | 0.3 | 矛盾 | C2 | 擂台白名單開放調，但 goodBayesVote=3 開著時 R3 起非強制、忠臣／派西的票不讀它（knobs.ts 自己寫「只在少數局面有作用」）；調了幾乎沒反應（見矛盾 #3） | 讀：GoodCleanVote、MerlinLoyalStyle、RedRound27 等 6 檔；用到：擂台、腳本；量測：+1.1[+0.1,+2.0]pp、採用 | 否 |  |
| `goodCleanVoteLoyalOnly` | main | false | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（派西 −1.2pp） | 讀：GoodCleanVote；量測：−1.2pp | 否 | 是 |
| `goodCleanVotePercivalOnly` | main | false | 合併 | C2 | 站長 10/29「藍方分三個角色」；改用 C2 的角色係數 | 讀：GoodCleanVote | 是 |  |
| `goodCleanVoteMaxAttempt` | main | 4 | 合併 | C2 | goodCleanVote 用到第幾次提議（4＝全部）；併進 C2 | 讀：GoodCleanVote | 否 |  |
| `percivalThumbLogic` | main | true | 合併 | P1 | 站長 10/29 兩拇指一好一壞的嚴格模型；P1 本體 | 讀：BayesBelief、BeliefOptions、MerlinLoyalStyle；用到：腳本 | 是 |  |
| `redCleanLook` | main | true | 合併 | R5 | 紅隊長挑藍方眼中最乾淨、紅數剛好夠的隊；R5 的核心 | 讀：RedRound4 | 否 |  |
| `redStackRatio` | main | 0.8 | 合併 | R4 | 站長 10/29「適時疊隊友」的門檻；R4 | 讀：RedRound4 | 是 |  |
| `redDivisionVote` | main | 0 | 合併 | R3 | 站長 10/29「衝隊友要分工」（預設關）；R3 的分工選項 | 讀：RedRound4 | 是 |  |
| `redFavoriteMate` | main | 0 | 合併 | R4 | 站長 10/29「帶熱門隊友」（預設關）；R4 的選項 | 讀：RedRound4 | 是 |  |
| `redTwoLines` | main | false | 合併 | R4 | 站長 10/29「分拆成兩邊」（預設關）；R4 的選項 | 讀：RedRound4 | 是 |  |
| `goodCleanLead` | main | 1 | 由原則取代 | C1 | 藍隊長派 P(沒有紅) 最高的隊＝五格決策的字典序版（鐵藍必派、鐵紅不派…） | 讀：GoodRound5、Round52；用到：腳本 | 是 |  |
| `loyalMerlinRead` | main | 2 | 合併 | B3 | 忠臣把「藍方裡有梅林」讀進去（嚴格）；B3 的一層 | 讀：BayesBelief、BeliefOptions | 否 |  |
| `assassinMerlinVotes` | main | 0.5 | 合併 | A2 | 刺客讀票權重 | 讀：HeuristicAgent、exploiterProfiles；用到：擂台 | 是 |  |
| `assassinLeadRead` | main | 1 | 合併 | A2 | 刺客讀「資訊超前的派隊」權重 | 讀：HeuristicAgent | 否 |  |
| `merlinVoteCover` | main | 0 | 由原則取代 | M2 | 梅林照忠臣投白（比例，預設關，只剩 RSI）；merlinNormalVote 已涵蓋 | 讀：MerlinLoyalStyle；用到：RSI | 否 |  |
| `merlinLoyalCover` | main | 0 | 刪除 | M1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：MerlinLoyalStyle | 否 | 是 |
| `beliefBotTables` | main | 1 | 合併 | B1 | 機器人表的權重；beliefStrongTables 開著時大多被強者表取代 | 讀：BayesBelief、HeuristicAgent、MerlinLoyalStyle；用到：腳本；量測：+4.5pp、採用 | 是 |  |
| `beliefBotTablesNext` | main | false | 刪除 | B1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（已換進現行表） | 讀：BayesBelief、MerlinLoyalStyle；量測：+0.0pp、不採用 | 否 | 是 |
| `merlinNormalVote` | main | 1 | 保留 | M2 | 梅林照公開忠臣投票（擂台白名單）；M2 本體 | 讀：MerlinLoyalStyle、exploiterProfiles、knobs 等 4 檔；用到：擂台、腳本 | 否 |  |
| `redNormalVote` | main | 1 | 保留 | R3 | 紅方照公開忠臣投票的比例（擂台白名單）；R3 本體（和「紅方要否決」的張力見待決） | 讀：RedVoteCamouflage、exploiterProfiles、knobs 等 4 檔；用到：擂台、腳本 | 否 |  |
| `redLoyalLeadEarly` | main | false | 合併 | R5 | 紅隊長 R1–R2 照公開忠臣派隊；只剩 RSI | 讀：RedVoteCamouflage；用到：RSI | 否 |  |
| `goodTailVote` | main | 0.7 | 矛盾 | C2 | 和 goodCleanVote 同：擂台開放，但 goodBayesVote 開著時大多不讀（見矛盾 #3） | 讀：ForwardAgent、GoodCleanVote、exploiterProfiles 等 5 檔；用到：擂台、腳本；量測：+2.8pp、採用 | 否 |  |
| `assassinLeadReadBot` | main | false | 刪除 | A2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：HeuristicAgent | 否 | 是 |
| `merlinZoneSignal` | main | false | 合併 | M2 | 站長 10/29「切區間」給資訊（預設關）；被 merlinLoyalStyle 取代，併入 M2 的選項 | 讀：BayesBelief、BeliefOptions、ForwardAgent | 是 |  |
| `redRankOrder` | main | true | 合併 | R2 | 站長 04/24 位階法；R2 本體 | 讀：ForwardAgent | 是 |  |
| `merlinLoyalStyle` | main | true | 合併 | M2 | 梅林派票照公開忠臣（站長 10/29）；和 merlinNormalVote 合成 M2 | 讀：BayesBelief、BeliefOptions、ForwardAgent 等 4 檔 | 是 |  |
| `percivalLoyalStyle` | main | false | 合併 | P2 | 派西照忠臣方式派票再加拇指（站長 10/29，預設關，只剩 RSI）；P2 的選項 | 讀：ForwardAgent、MerlinLoyalStyle；用到：RSI | 是 |  |
| `r1ReadPrior` | main | true | 合併 | C4 | 站長 10/29 R1 讀前面的派票；C4 | 讀：ForwardAgent、GoodRound5 | 是 |  |
| `reuseByVotes` | main | false | 合併 | C4 | 站長 10/29 照派看那次投票（預設關）；C4 的選項 | 讀：ForwardAgent | 是 |  |
| `assassinVoteModel` | main | 2 | 合併 | A2 | 刺客讀票模型版本 | 讀：HeuristicAgent、exploiterProfiles；用到：擂台；量測：+3.3pp、不採用 | 否 |  |
| `assassinLakeRead` | main | 0 | 合併 | A2 | 刺客讀湖權重（預設 0；剝削者用） | 讀：HeuristicAgent、exploiterProfiles；用到：擂台 | 否 |  |
| `redCleanLookBot` | main | false | 刪除 | R5 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：RedRound4 | 否 | 是 |
| `mordredHideR1` | main | true | 矛盾 | R1 | 預設開，但 redHideHuman（預設開）說明「取代 mordredHideR1、redHideR1」；兩條都開時舊的被蓋過（見矛盾 #4） | 讀：RedRound2；用到：腳本；量測：+1.5pp、採用 | 否 |  |
| `goodKeyVote` | main | 0.3 | 矛盾 | C2 | 和 goodCleanVote 同：擂台開放，goodBayesVote 開著時大多不讀（見矛盾 #3） | 讀：GoodCleanVote、RedRound27、RedVoteCamouflage 等 8 檔；用到：擂台、腳本；量測：不採用 | 是 |  |
| `merlinLakeLoyal` | main | false | 由原則取代 | K1 | 梅林持湖照公開忠臣挑（只剩 RSI）；好人湖資訊最大化＋梅林像忠臣涵蓋 | 讀：LakePolicy；用到：RSI | 否 |  |
| `assassinVoteEps` | main | 0 | 合併 | A2 | 刺客讀票模型的 ε | 讀：HeuristicAgent、exploiterProfiles；用到：擂台 | 否 |  |
| `redHideR1` | main | 1 | 矛盾 | R1 | 和 mordredHideR1 同，被 redHideHuman 蓋過（見矛盾 #4） | 讀：RedRound2；用到：RSI、腳本；量測：+3.0pp、採用 | 否 |  |
| `beliefBotMissionNext` | main | false | 刪除 | B1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief、MerlinLoyalStyle；量測：+1.6pp、不採用 | 否 | 是 |
| `goodTailVoteLoyalOnly` | main | false | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（−0.2pp） | 讀：GoodCleanVote；量測：−0.2pp、不採用 | 否 | 是 |
| `goodTailVotePercival` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（+0.1pp） | 讀：GoodCleanVote；量測：+0.1pp、不採用 | 否 | 是 |
| `redHideR1Who` | main | 1 | 矛盾 | R1 | redHideR1 給誰用；同被 redHideHuman 蓋過（見矛盾 #4） | 讀：RedRound2；量測：+2.8pp、採用 | 否 |  |
| `redKeyWhite` | main | 1 | 合併 | R3 | 紅方偽裝投票時關鍵隊的外白（真人桌讀法用） | 讀：RedVoteCamouflage；用到：真人桌；量測：+2.4pp、採用 | 否 |  |
| `redCleanWhite` | main | 0 | 合併 | R3 | 紅方偽裝時放行乾淨隊的比例（擂台白名單） | 讀：RedVoteCamouflage、exploiterProfiles、knobs 等 4 檔；用到：擂台、腳本 | 否 |  |
| `oberonNormalVote` | main | false | 合併 | R3 | 奧伯倫也照 redNormalVote（真人桌讀法用） | 讀：Round81、humanProfile；用到：真人桌 | 否 |  |
| `beliefKeyVoteCells` | main | true | 合併 | B1 | 關鍵局的票讀另一格；讀人表的細節 | 讀：BayesBelief、MerlinLoyalStyle；用到：腳本；量測：+1.3[+0.3,+2.2]pp、採用 | 否 |  |
| `merlinReuseNorm` | main | 3 | 合併 | M2 | 站長「任務成功後照派是常態、梅林不能為了躲刺」；M2 | 讀：MerlinLoyalStyle；用到：真人桌；量測：+0.7pp、不採用 | 是 |  |
| `percivalMorganaR1` | main | false | 刪除 | P1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief | 否 | 是 |
| `assassinReuseRead` | main | 12 | 合併 | A2 | 刺客讀照派 | 讀：AuditAgent、HeuristicAgent、checks 等 4 檔；用到：腳本；量測：+1.0[+0.5,+1.5]pp、不採用 | 否 |  |
| `redHideReuse` | main | 0 | 刪除 | R1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（−0.2／+0.0） | 讀：RedRound2 | 否 | 是 |
| `merlinReuseSkip` | main | 0 | 由原則取代 | M2 | 梅林偶爾不照派（只剩 RSI）；梅林像忠臣＋後驗上限涵蓋 | 讀：MerlinLoyalStyle；用到：RSI；量測：+0.15[−0.18,+0.48]pp、不採用 | 否 |  |
| `merlinReusePublic` | main | false | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：MerlinLoyalStyle；量測：+0.1[−0.3,+0.5]pp、不採用 | 否 | 是 |
| `goodKeyVoteHalf` | main | 0 | 合併 | X1 | 站長 11/02「中性的改法改測 50%」；所有 Half／Mix 併成一個混合比例 | 讀：GoodCleanVote；量測：+0.2[−0.5,+0.9]pp、不採用、中性 | 是 |  |
| `merlinDoomedPublic` | main | 0 | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（被 merlinDoomedAvoid／第 58 回合取代） | 讀：BayesBelief、MerlinLoyalStyle；量測：+9pp、不採用 | 否 | 是 |
| `merlinDoomedPublicHalf` | main | false | 刪除 | X1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief、MerlinLoyalStyle；量測：不採用、中性 | 否 | 是 |
| `assassinDoomedRead` | main | 1 | 合併 | A2 | 刺客讀注定被否決的提議 | 讀：HeuristicAgent、explain；用到：腳本；量測：+4.3pp、採用 | 否 |  |
| `redSelfOnTeam` | main | false | 刪除 | R3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（被 oberonSelfOnTeam／beliefCertainFacts 取代） | 讀：ForwardAgent；量測：−2.17[−2.67,−1.66]pp、不採用 | 否 | 是 |
| `merlinDoomedAvoid` | main | 0 | 合併 | M2 | 站長 11/03「從公開資訊找符合內建資訊、盡量避開拇指的隊」（預設關）；第 58 回合 merlinPublicThumb58 是後來的做法 | 讀：MerlinLoyalStyle | 是 |  |
| `merlinDoomedAvoidMix` | main | 0 | 刪除 | B3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief | 否 | 是 |
| `goodR4TwoFail` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（第 4 局兩紅格；goodBayesR4Kept／onTeamVote59 是後來的做法） | 讀：GoodCleanVote；量測：−15.5pp | 否 | 是 |
| `goodTailCleanR3` | main | 0 | 刪除 | C3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：GoodCleanVote | 否 | 是 |
| `beliefRedAloneCells` | main | true | 合併 | B1 | 紅方在隊上的票分「有沒有其他紅」兩格；讀人表細節 | 讀：BayesBelief；用到：腳本；量測：+2.1[+0.7,+3.4]pp、採用 | 否 |  |
| `goodReuseExact` | main | 2 | 合併 | C4 | 站長 11/03「為什麼沒有照派」；C4 | 讀：GoodReuseExact；量測：+1.1[+0.2,+1.9]pp、採用 | 是 |  |
| `goodLeadConsistent` | main | 0 | 由原則取代 | L0 | 站長 11/03「先內黑過又照派」：自己的票和派隊要一致＝第三方鐵邏輯（預設關） | 讀：GoodLeadConsistent | 是 |  |
| `leaderSelfApprove` | main | true | 由原則取代 | L0 | 隊長贊成自己的隊（站長：自己的湖、派隊、投票要一致）＝鐵邏輯 | 讀：GoodLeadConsistent | 是 |  |
| `beliefBiteCell` | main | 0 | 合併 | B2 | 站長 11/03「鐵咬還開白＝認壞」的讀法；B2 的鐵咬份量 | 讀：BayesBelief；用到：腳本 | 是 |  |
| `oberonMatchPoint` | main | true | 由原則取代 | L0 | 站長 11/03 奧伯倫在藍方聽牌時不外白全藍隊（會直接輸）＝鐵邏輯 | 讀：RedRound25 | 是 |  |
| `redVouchConsistent` | main | true | 由原則取代 | L0 | 紅方持湖者照自己的宣告派隊＝鐵邏輯（不守信＝鐵紅） | 讀：RedRound25 | 否 |  |
| `leaderSelfApproveOffTeam` | main | true | 由原則取代 | L0 | leaderSelfApprove 延伸到自己不在隊上的提議＝鐵邏輯 | 讀：GoodLeadConsistent | 否 |  |
| `redMatchPointApprove` | main | 0 | 合併 | R3 | 紅方兩勝、自己＋隊友夠失敗→投白（預設關；#409 也讀）；R3 的一格 | 讀：ForwardAgent、RedRound25、RedRound27；量測：+0.1[−0.2,+0.3]pp、中性 | 否 |  |
| `oberonBiteReject` | main | 0 | 由原則取代 | L0 | 站長 11/03「鐵咬還開白＝認壞」：被鐵咬的奧伯倫投黑＝鐵邏輯 | 讀：RedRound25 | 是 |  |
| `redLeadConsistent` | main | 0 | 刪除 | R5 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：GoodLeadConsistent | 否 | 是 |
| `redReuseExact` | main | 0 | 刪除 | R5 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：RedRound25 | 否 | 是 |
| `redSelfOnTeamHalf` | main | false | 合併 | X1 | redSelfOnTeam 的 50%（只剩 RSI）；混合比例 | 讀：ForwardAgent；用到：RSI | 否 |  |
| `goodVoteAlt` | main | 0 | 合併 | C2 | 站長 11/04「沒有注定否決的提議」：否決的價值＝下一隊多乾淨（預設關）；C2 的選項 | 讀：GoodVoteAlt | 是 |  |
| `goodVoteAltLast` | main | false | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：GoodVoteAlt | 否 | 是 |
| `loyalTailWhite` | main | 0.7 | 合併 | C3 | 站長 11/04「忠臣要能開異常票」；C3 本體 | 讀：BlueRound49、GoodVoteAlt；用到：RSI；量測：+0.80[+0.42,+1.18]pp、採用 | 是 |  |
| `loyalTailWhiteLambda` | main | 0 | 刪除 | C3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：GoodVoteAlt | 否 | 是 |
| `loyalTailWhiteLast` | main | true | 合併 | C3 | loyalTailWhite 只在第 4 次提議；C3 範圍 | 讀：GoodVoteAlt | 否 |  |
| `loyalTailWhiteEarly` | main | true | 合併 | C3 | 第 1–3 次也開；C3 範圍 | 讀：GoodVoteAlt；量測：+0.5[−0.0,+1.1]pp、採用 | 否 |  |
| `mpTailWhite` | main | 1 | 合併 | C3 | 站長 11/04「忠臣做得到，梅林派西才能做」；C3 的角色係數 | 讀：GoodVoteAlt；量測：+0.4[−0.0,+0.9]pp、採用 | 是 |  |
| `beliefStrongTables` | main | true | 合併 | B1 | 站長 11/04「一套讀人模型」：強者表；B1 本體 | 讀：BayesBelief；用到：腳本 | 是 |  |
| `beliefStrongParts` | main | 0 | 刪除 | B1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（診斷用） | 讀：BayesBelief | 否 | 是 |
| `beliefUnified` | main | true | 合併 | B1 | 站長 11/04 推理畫面和決策同一個後驗；B1 | 讀：BeliefOptions、knightAgent；用到：擂台、腳本；量測：−0.4[−1.7,+0.8]pp、採用、中性 | 是 |  |
| `beliefTemper` | main | 73 | 合併 | B2 | 投票 0.7／派隊 0.3 次方＝B2 的 w行為 | 讀：BayesBelief；用到：真人桌；量測：+3.8[+1.5,+6.1]pp、採用 | 否 |  |
| `beliefLeadTemper` | main | 0 | 刪除 | B2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief；量測：−0.29pp | 否 | 是 |
| `beliefLeadStrong` | main | true | 合併 | B1 | 隊長挑隊用強者表（站長 11/05）；B1 | 讀：BayesBelief；用到：腳本；量測：+0.93pp、採用 | 是 |  |
| `merlinReuseExact` | main | true | 合併 | M2 | 梅林照原樣派成功隊（同樣公開資訊的忠臣也會）；M2 | 讀：GoodReuseExact | 否 |  |
| `merlinReuseNoEarly` | main | false | 合併 | M2 | 站長 11/04 裁定 5：梅林 R1–R2 不帶看得到的紅（預設關）；M2 的規則 | 讀：MerlinLoyalStyle；量測：−0.4pp、採用 | 是 |  |
| `beliefPolicyVotes` | main | false | 合併 | B3 | 站長 11/04 讀別人＝他的函數套他的 INFL（預設關，騎士淺邏輯層用）；B3 | 讀：BayesBelief、knightAgent；用到：擂台、腳本 | 是 |  |
| `redHideR4Solo` | main | 1 | 合併 | R1 | R4 落單紅出成功（一張失敗不夠）；R1 的一格 | 讀：RedRound27；用到：RSI；量測：+0.95[+0.69,+1.21]pp、採用 | 否 |  |
| `redHideHuman` | main | true | 保留 | R1 | R1–R2 照強者紅方比例藏牌（擂台白名單）；R1 本體 | 讀：RedRound27、exploiterProfiles、knobs 等 4 檔；用到：擂台、RSI、腳本；量測：+6.9[+5.1,+8.7]pp、採用 | 否 |  |
| `redHumanVote` | main | 0 | 合併 | R3 | 紅方票照強者比例翻（只剩 RSI）；R3 | 讀：ForwardAgent、RedRound27；用到：RSI | 否 |  |
| `redLakeLoyal` | main | false | 矛盾 | R6 | 紅方持湖照公開忠臣挑（預設關，「改的是站長 10/13 的裁定，只量」）；和 evilLakeHumanStrategy 方向相反（見矛盾 #1） | 讀：LakePolicy；量測：不採用 | 否（反向量測站長裁定） |  |
| `oberonSelfOnTeam` | main | true | 合併 | R3 | 奧伯倫把自己算進隊上的紅；R3 的細節 | 讀：ForwardAgent；量測：−0.2[−0.7,+0.2]pp、中性 | 否 |  |
| `redMatchPointFail` | main | true | 由原則取代 | L0 | A1 紅方兩勝時隊上的紅都出失敗＝鐵規則（剝削者鎖定） | 讀：RedRound29、exploiterProfiles；用到：擂台、腳本 | 否 |  |
| `redStackHide` | main | false | 合併 | R1 | 兩紅同隊照真人比例全藏（只剩 RSI）；R1 | 讀：RedRound29；用到：RSI | 否 |  |
| `mordredSoloApprove` | main | 1 | 合併 | R3 | 莫德雷德在沒隊友的隊上的票；R3 | 讀：RedRound29；量測：−0.1[−0.6,+0.4]pp、採用、中性 | 否 |  |
| `redTailVote` | main | 0 | 合併 | R3 | 紅方偽裝時的外白門檻（百科對照表引用）；R3 | 讀：RedRound29 | 否 |  |
| `redLakeHuman` | main | 0 | 合併 | R6 | 紅方挑湖的條件 logit（1、2 和裁定不符，3 照裁定）；R6 的選項 | 讀：RedRound29；量測：不採用 | 部分（值 3 照裁定） |  |
| `loyalR2Reuse` | main | 0 | 合併 | C4 | R2 是否照派 R1 成功隊（只剩 RSI）；C4 | 讀：BlueRound30；用到：RSI | 否 |  |
| `goodReuseNoMatchPoint` | main | true | 合併 | C4 | 紅方兩勝時不照派；C4 範圍 | 讀：GoodReuseExact | 否 |  |
| `merlinR2Public` | main | false | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound30 | 否 | 是 |
| `goodLakeEntropy` | main | 0 | 由原則取代 | K1 | 站長 11/05 好人湖挑共同資訊最多（預設關）；goodLakeInfoMax 已是同一原則，開著會整個蓋過 InfoMax（見矛盾 #6） | 讀：BlueRound30 | 是 |  |
| `percivalCleanNoThumbsEarly` | main | false | 刪除 | P2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：GoodRound5 | 否 | 是 |
| `percivalCleanNoThumbs` | main | false | 刪除 | P2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：GoodRound5 | 否 | 是 |
| `loyalR2View` | main | 6 | 合併 | C5 | 站長 11/10「忠臣釋放自己視角太弱」：R2 不接著上一支提議派；C5 | 讀：BlueRound37 | 是 |  |
| `goodLakeTieSpread` | main | false | 合併 | K1 | 站長 11/10「湖誰和上下家無關」：同分隨機（只剩 RSI）；K1 的同分規則 | 讀：LakePolicy；用到：RSI | 是 |  |
| `loyalSetPick` | main | 0 | 合併 | C5 | 站長 11/10「從少數幾支合理的隊裡挑」（只剩 RSI）；C5 | 讀：BlueRound37、ForwardAgent；用到：RSI | 是 |  |
| `loyalR2ViewKeep` | main | 0 | 刪除 | C5 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound37 | 否 | 是 |
| `percivalThumbSure` | main | 0 | 刪除 | P2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound37 | 否 | 是 |
| `ownView` | main | 0.3 | 合併 | B3 | 站長 11/10 忠臣從自己的先驗出發；B3 | 讀：BayesBelief、BlueRound33、BlueRound34 等 7 檔；用到：腳本 | 是 |  |
| `ownViewScope` | main | 0 | 刪除 | B3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（ownView 範圍，預設＝忠臣） | 讀：BayesBelief、BlueRound38、MerlinLoyalStyle | 否 | 是 |
| `ownViewKeep` | main | 0 | 合併 | B3 | ownView 的一致性（只剩腳本） | 讀：BayesBelief、BlueRound33、BlueRound34 等 6 檔；用到：腳本 | 否 |  |
| `ownViewRounds` | main | 0 | 刪除 | B3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（ownView 範圍，預設＝不限） | 讀：BayesBelief、BlueRound38、MerlinLoyalStyle | 否 | 是 |
| `beliefThumbNoStain` | main | false | 刪除 | P1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief | 否 | 是 |
| `percivalThumbRead` | main | 0 | 刪除 | P2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound38 | 否 | 是 |
| `goodOnTeamState` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound38 | 否 | 是 |
| `merlinOnTeamOwn` | main | 1 | 合併 | M2 | 梅林 R4 在隊上用自己的視角（預設 1）；M2 的例外條件 | 讀：ForwardAgent | 否 |  |
| `goodReuseWhite` | main | 1 | 合併 | C3 | 照派成功隊時外白（真人 59%）；C3 | 讀：BlueRound38 | 否 |  |
| `goodFourthWhite` | main | 0 | 刪除 | C3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound38 | 否 | 是 |
| `goodR5NoWhite` | main | false | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound33 | 否 | 是 |
| `merlinOwnWhite` | main | 0 | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound38 | 否 | 是 |
| `percivalMerlinWhite` | main | 0 | 刪除 | P2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound38 | 否 | 是 |
| `merlinFlowFollow` | main | 3 | 合併 | M2 | 站長 11/10「全場都派 7、梅林也只能派 7」：順勢才帶可見紅；M2 | 讀：MerlinLoyalStyle；用到：真人桌；量測：採用 | 是 |  |
| `loyalTailWhiteLastTau` | main | 0.5 | 合併 | C3 | 第 4 次提議尾家外白門檻；C3 的 τ尾 | 讀：GoodVoteAlt | 否 |  |
| `goodBayesR4Kept` | main | 1 | 合併 | C2 | 第 4 局留下第 3 局成功隊的票；C2 的一格 | 讀：BlueRound33 | 否 |  |
| `goodBayesFsReuse` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound33 | 否 | 是 |
| `merlinPublicPipeline` | main | 0 | 合併 | M2 | 梅林讀公開紀錄用和忠臣同一套（預設關；百科對照表引用）；M2 | 讀：ForwardAgent、MerlinLoyalStyle | 否 |  |
| `goodProvenRedBar` | main | true | 由原則取代 | L0 | 站長 11/16「被湖＋任務證明的壞人都不該派」＝IronGate R-RED（派鐵紅＝鐵紅） | 讀：ProvenRed | 是 |  |
| `merlinPublicTieBreak` | main | false | 合併 | M2 | 梅林不加切區間分數（預設關；#411 百科覆蓋引用）；M2 | 讀：MerlinLoyalStyle | 否 |  |
| `beliefPendingProposal` | main | false | 刪除 | B2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（第 39 回合審查後撤） | 讀：BayesBelief；量測：採用 | 否 | 是 |
| `goodEarlyVote` | main | 0 | 刪除 | C3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound38 | 否 | 是 |
| `goodR4White` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound33 | 否 | 是 |
| `goodLakeHuman` | main | 0 | 由原則取代 | K1 | 站長 11/10「湖誰和上下家無關」：只從上過成功任務的人裡挑（預設關）；資訊最大化原則下是候選範圍的特例 | 讀：BlueRound38、LakePolicy | 是 |  |
| `loyalFresh43Tau` | main | 0 | 刪除 | C5 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（loyalFresh43 的門檻，預設＝0.5） | 讀：BlueRound43 | 否 | 是 |
| `loyalFresh43` | main | 1285 | 合併 | C5 | 替梅林擋刀：隊上放一個沒被派過的人（預設開）；C5 | 讀：BlueRound43；量測：採用 | 是 |  |
| `merlinKeyApprove42` | main | 0 | 合併 | M2 | 專案負責人 11/12「場內可以偶爾投白、不能開外白」的條件（預設關）；M2 | 讀：BlueRound41、ForwardAgent | 是 |  |
| `merlinKeyApprove41` | main | 0 | 合併 | M2 | 同上（比例，預設關）；M2 | 讀：BlueRound41 | 是 |  |
| `beliefLakeIso41` | main | 0 | 合併 | B2 | 湖宣告的校準（預設關；#411 引用）；B2 的 w湖 | 讀：BayesBelief | 否 |  |
| `beliefRecalib` | main | 0 | 合併 | B1 | 分回合再校準（只剩腳本）；B1 | 讀：BayesBelief；用到：腳本 | 否 |  |
| `beliefConventionTremble` | main | 0 | 合併 | B1 | 慣例改軟（DeepRole 顫抖，只剩腳本）；B1 | 讀：BayesBelief；用到：腳本 | 否 |  |
| `trembleConventions56b` | main | 0 | 由原則取代 | L0 | 站長 11/18／11/20：A0、A1 維持 100% 硬，只有還湖可軟；鐵邏輯的範圍設定 | 讀：BayesBelief | 是 |  |
| `loyalLakeHolderP42` | main | 0 | 刪除 | C1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound39 | 否 | 是 |
| `beliefPendingSkip43` | main | 0 | 刪除 | B2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief | 否 | 是 |
| `beliefLakePick45` | main | 0 | 合併 | B2 | 持湖者挑誰來驗的概似（預設關；#411 引用）；B2 的 w湖 | 讀：BayesBelief | 否 |  |
| `tailRedNoVouch45` | main | 0.5 | 合併 | C3 | 站長 11/18 採用：不信紅持湖者對尾家的宣藍；C3 | 讀：GoodVoteAlt；量測：不採用 | 是（11/18 採用） |  |
| `assassinTailRead45` | main | 0 | 合併 | A2 | 刺客讀尾家全好的隊（預設關；#411 引用）；A2 | 讀：HeuristicAgent | 否 |  |
| `redLeadOff45` | main | 0 | 合併 | R5 | 紅隊長偶爾派不含自己的隊（只剩 RSI）；R5 | 讀：RedRound46；用到：RSI | 否 |  |
| `redRankOrderR2Fix45` | main | 0 | 合併 | R2 | 位階法第 2 局（真人桌讀法用）；R2 | 讀：HeuristicAgent、humanProfile；用到：真人桌 | 否 |  |
| `missedOpp47` | main | 0 | 合併 | C4 | 站長 11/19「AI 哪裡想錯」：殘差權重（預設關）；C4 的特徵 | 讀：BlueRound47 | 是 |  |
| `standing47` | main | 0 | 刪除 | C4 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound47 | 否 | 是 |
| `respectRead47` | main | 0 | 刪除 | C4 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound47 | 否 | 是 |
| `r1SuccessTrust47` | main | 0 | 合併 | C4 | 站長「不要過度相信第 1 局成功」（預設關）；C4 | 讀：BlueRound47 | 是 |  |
| `lakePlanLead47` | main | 0 | 合併 | C6 | 持湖者派隊時先想湖（預設關；#411 百科覆蓋 W205-14 等引用）；C6 | 讀：GoodRound5 | 否 |  |
| `goodCleanLeadR4Fix47` | main | 0 | 刪除 | C1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（被 goodCleanLeadR4Fix49 修正） | 讀：GoodRound5 | 否 | 是 |
| `loyalRationality50` | main | 3 | 合併 | B3 | 站長 11/18「哪些動作是忠臣做得到的」：每個公開動作照公開忠臣重算（預設 3）；B3 本體之一 | 讀：BayesBelief、Round50；用到：腳本 | 是 |  |
| `lakePickSuspicion50` | main | 0 | 合併 | B2 | 站長 11/18 湖的均衡：持湖者挑誰的概似（只剩 RSI）；B2 的 w湖 | 讀：BayesBelief、Round50；用到：RSI | 是 |  |
| `assassinDerivability50` | main | 0 | 合併 | A2 | 站長 11/18「超前資訊只有三種可能」（預設關）；A2 | 讀：HeuristicAgent；量測：採用 | 是 |  |
| `redLakeDisguise50` | main | 0.5 | 矛盾 | R6 | 站長 12/02 裁定預設 0.5：一半的紅方湖照公開忠臣挑；和 evilLakeHumanStrategy（站長 10/13「盡量湖隊友」）方向相反（見矛盾 #1） | 讀：Round50、exploiterProfiles；用到：擂台、RSI；量測：不採用 | 是（12/02 裁定預設） |  |
| `r1ReuseRate49` | main | 0 | 合併 | C4 | R2 整隊包含 R1 隊的比例（只剩 RSI）；C4 | 讀：BlueRound49、ForwardAgent；用到：RSI | 否 |  |
| `goodCleanLeadR4Fix49` | main | 0 | 刪除 | C1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：GoodRound5 | 否 | 是 |
| `earlyWhite49` | main | 0.5 | 合併 | C3 | 站長 11/19 採用：第 2 局尾家外白門檻 0.5；C3 | 讀：BlueRound49；量測：採用、中性 | 是（11/19 採用） |  |
| `earlyWhite49Mix` | main | 0 | 刪除 | X1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound49 | 否 | 是 |
| `leaderOppVote51` | main | 1 | 合併 | C2 | 站長 11/18「還會當隊長的人內黑傾向上升」；C2 的修正項 | 讀：Round51；用到：腳本；量測：採用 | 是 |  |
| `leaderOppVote51Delta` | main | 0.05 | 合併 | C2 | leaderOppVote51 的位移 | 讀：Round51；用到：腳本 | 否 |  |
| `leaderOppVote51DeltaOut` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round51 | 否 | 是 |
| `leaderOppVoteRed51` | main | 0 | 刪除 | R3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round51 | 否 | 是 |
| `lakeUntainted51` | main | 0 | 由原則取代 | K1 | 湖中分數扣出過失敗任務的人（只剩 RSI）；資訊最大化下的特例 | 讀：Round51；用到：RSI | 否 |  |
| `tailClean52` | main | 2 | 合併 | P2 | 站長 11/19 派西 1-5／2-5 用最乾淨的隊；P2 | 讀：Round52；量測：採用、中性 | 是 |  |
| `merlinKnownRed54` | main | 7 | 由原則取代 | L0 | 站長「這種 bug 蠻嚴重的」：梅林不把出過失敗的可見紅放上隊＝鐵邏輯（他自己視角的鐵紅） | 讀：Round54；量測：採用 | 是 |  |
| `failedReuse54` | main | 0 | 刪除 | C4 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：ForwardAgent、Round54 | 否 | 是 |
| `exactPick53` | main | 3（2026-12-23 起，#657；之前 0） | 由原則取代 | C1 | 站長 11/19 精確挑隊（模式 1、2 只剩腳本）；模式 3（站長 12/17「忠臣不派到姆指的機會跟思維要更高」）只給忠臣，守五格的組成、明顯比較乾淨才換（`LOYAL_VIEW.md` §17） | 讀：Round53；用到：正式預設、腳本 | 是 |  |
| `viewpoint53` | main | 3 | 合併 | B3 | 站長 11/19「1-1～1-4 都跟 1-5 一樣」：隊長視角讀法；B3 本體 | 讀：BayesBelief、Round50、Round70 等 5 檔；用到：真人桌、腳本 | 是 |  |
| `copyDiscount55` | main | 0 | 合併 | B2 | 站長 11/19 第一、二局任務結果合起來看：照派的提議打折；B2 | 讀：BayesBelief、humanProfile、read97；用到：真人桌、腳本 | 是 |  |
| `copyRepeat55b` | main | 0 | 合併 | B2 | 同一隊第二次照派打折；B2 | 讀：BayesBelief、humanProfile；用到：真人桌、腳本 | 否 |  |
| `copyFreq55b` | main | 0 | 合併 | B2 | 照派用真人頻率；B2 | 讀：BayesBelief、humanProfile；用到：真人桌、腳本 | 否 |  |
| `missionJoint56` | main | 0 | 由原則取代 | B2 | 只用任務＋湖＋自己視野的後驗挑隊（只剩腳本）＝證據金字塔（任務優先） | 讀：Round56；用到：腳本 | 否 |  |
| `goLike56` | main | 0 | 合併 | C6 | 站長 11/19「1-1～1-4 都跟 1-5 一樣」：當成會出任務派；C6 | 讀：ForwardAgent、Round56、humanProfile；用到：真人桌、腳本 | 是 |  |
| `missionRole56` | main | 0 | 合併 | B1 | 任務牌模型分奧伯倫；讀人表細節 | 讀：BayesBelief、humanProfile；用到：真人桌、腳本 | 否 |  |
| `viewpointPow53` | main | 0.5 | 合併 | B2 | viewpoint53 的次方＝B2 的 w行為（派票） | 讀：BayesBelief、Round50、Round70 等 5 檔；用到：真人桌、腳本 | 否 |  |
| `blueVoteTemper57` | main | 0 | 合併 | B2 | 站長 11/20 依對手調整、有基準線：讀票次方；B2 的 w行為（票） | 讀：BayesBelief、Round70、Round72 等 4 檔；用到：真人桌 | 是 |  |
| `merlinPublicThumb58` | main | 0.7 | 合併 | M2 | 站長 11/20「從公開資訊找符合內建資訊、盡量避開拇指」；M2 | 讀：Round58、humanProfile；用到：真人桌、腳本 | 是 |  |
| `merlinPublicThumbScope58` | main | 0 | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（merlinPublicThumb58 的範圍，預設＝R1–R2 非強制） | 讀：Round58 | 否 | 是 |
| `merlinOwnRank58` | main | 0 | 合併 | M2 | 站長 11/20：說得通的乾淨隊裡先比梅林自己的機率（真人桌讀法用）；M2 | 讀：Round58、humanProfile；用到：真人桌 | 是 |  |
| `assassinPath61` | main | 0 | 合併 | A2 | 刺殺分數在紅藍藍路徑乘較小倍數（真人桌讀法用） | 讀：RedRound61、humanProfile；用到：真人桌 | 否 |  |
| `redR2Lead61` | main | 0 | 合併 | R1 | 1:0 第 2 局紅方出失敗比例（真人桌讀法用）；R1 | 讀：RedRound61、humanProfile；用到：真人桌 | 否 |  |
| `onTeamVote59` | main | 0 | 合併 | C2 | 第 4 局在隊上照字面讀「≥2 紅」（真人桌讀法用）；C2 的保護局規則 | 讀：Round59、Round76、humanProfile；用到：真人桌、腳本 | 否 |  |
| `onTeamVote59R3` | main | 0 | 合併 | C2 | 第 3 局在隊上的門檻（只剩腳本）；C2 | 讀：Round59；用到：腳本 | 否 |  |
| `tailRead62` | main | 0 | 合併 | B3 | 站長 11/23 2-5 也要看其他人的資訊與 1-5 的合理性（只剩腳本）；B3 | 讀：Round62；用到：腳本 | 是 |  |
| `merlinForecast64` | main | 0 | 合併 | M2 | 站長 11/23「梅林先推測後面好人派不派得出沒有拇指的隊」（預設關）；M2 的條件 | 讀：Round58、Round64 | 是 |  |
| `merlinForcedThumbGate64` | main | 0 | 合併 | M2 | Gemini 問題四「逼不得已」的量化（預設關）；M2 的條件 | 讀：Round58、Round64 | Gemini 建議 |  |
| `oberonR1AlwaysFail64` | main | 0 | 合併 | R1 | 奧伯倫 R1 一律出失敗（擂台白名單）；R1 的奧伯倫格 | 讀：Round64、exploiterProfiles、knobs 等 4 檔；用到：擂台、腳本 | 是 |  |
| `redCrowdWhite65` | main | 0 | 合併 | R3 | 紅方估「不算自己也會過」就跟著外白（只剩 RSI）；R3 | 讀：ForwardAgent、Round65；用到：RSI | 否 |  |
| `redStackRate65` | main | 0.5 | 合併 | R4 | R3／R5 紅隊長多帶隊友的比例（擂台白名單）；和 redStackRatio 是同一件事的門檻＋比例 | 讀：Round65、exploiterProfiles、humanProfile 等 5 檔；用到：擂台、真人桌、腳本 | Gemini 建議 |  |
| `r2InnerBlack66` | main | 0 | 合併 | C2 | 第 2 局在隊上內黑（真人桌讀法用）；C2 | 讀：ForwardAgent、Round66、humanProfile；用到：真人桌、RSI | 否 |  |
| `r2InnerBlack66Roles` | main | 0 | 合併 | C2 | r2InnerBlack66 的角色位元（真人桌讀法用）＝角色係數 | 讀：Round66；用到：真人桌；量測：不採用 | 否 |  |
| `r2InnerBlack66Mix` | main | 0 | 合併 | X1 | r2InnerBlack66 的 50%（只剩 RSI） | 讀：Round66；用到：RSI；量測：中性 | 否 |  |
| `redEarlyBlack67` | main | 0.89 | 合併 | R3 | 紅方 R1–R2 在隊上內黑裝藍（預設 0.89）；R3 | 讀：ForwardAgent、Round67；用到：真人桌 | 否 |  |
| `redEarlyBlack67Scope` | main | 0 | 刪除 | R3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（redEarlyBlack67 的範圍，預設＝0） | 讀：Round67 | 否 | 是 |
| `lakeChain68` | main | 0 | 由原則取代 | K1 | 湖中分數扣出過失敗任務的人（真人桌讀法用）；資訊最大化下的特例，和 lakeUntainted51 同一件事（重複） | 讀：Round68、humanProfile；用到：真人桌、RSI、腳本 | 否 |  |
| `lakeChain68Good` | main | 0 | 刪除 | K1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round68 | 否 | 是 |
| `lakeChain68Scope` | main | 0 | 合併 | K1 | lakeChain68 的局面（真人桌讀法用） | 讀：Round68；用到：真人桌；量測：不採用 | 是 |  |
| `lakeChain68Roles` | main | 0 | 刪除 | K1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round68 | 否 | 是 |
| `lakeChain68Mix` | main | 0 | 刪除 | X1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round68；量測：中性 | 否 | 是 |
| `missionScore68` | main | 0 | 刪除 | B1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief | 否 | 是 |
| `redKeyCrowd69` | main | 0 | 合併 | R3 | 紅方兩勝第 3 局關鍵隊外白（真人桌讀法用）；R3 | 讀：ForwardAgent、Round69、humanProfile；用到：真人桌、RSI、腳本；量測：不採用 | 否 |  |
| `redKeyCrowd69Tau` | main | 0 | 刪除 | R3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（redKeyCrowd69 位元 4 的門檻，預設＝0.5） | 讀：Round69 | 否 | 是 |
| `r5Lead70` | main | 0 | 刪除 | B3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：HeuristicAgent、Round70 | 否 | 是 |
| `r5Lead70Temper` | main | 0 | 刪除 | B3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round70 | 否 | 是 |
| `r2Lead72` | main | 0 | 合併 | B3 | 第 2 局挑隊改用的讀法（只剩腳本）；B3 | 讀：HeuristicAgent、Round72；用到：腳本 | 否 |  |
| `r2Lead72Temper` | main | 0 | 刪除 | B3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（r2Lead72 位元 2 的次方，預設＝0.2） | 讀：Round72 | 否 | 是 |
| `assassinSight71` | main | 0 | 合併 | A2 | 刺殺模型的「看得到的紅」改成梅林看得到的紅（只剩腳本） | 讀：HeuristicAgent、Round71；用到：腳本 | 否 |  |
| `assassinWorldLine75` | main | 1 | 保留 | A2 | 站長 11/25 四個紅方視角綜合推世界線（預設開，真人桌分層）；A2 的主要讀法 | 讀：HeuristicAgent、Round75、exploiterProfiles 等 5 檔；用到：擂台、真人桌、腳本 | 是 |  |
| `assassinWorldLineOwn75` | main | 0 | 合併 | A2 | 世界線開著時舊分數的權重（只剩腳本） | 讀：Round75；用到：腳本 | 否 |  |
| `redR5Red71` | main | 0 | 合併 | R3 | 第 5 局紅方不在隊上照自己視角贊成（真人桌讀法用）；R3 | 讀：ForwardAgent、Round71、humanProfile；用到：真人桌、RSI、腳本 | 否 |  |
| `redR5Red71Scope` | main | 0 | 刪除 | R3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（redR5Red71 的範圍，預設＝相認紅＋奧伯倫） | 讀：Round71 | 否 | 是 |
| `mpOwnRead81` | main | 0 | 刪除 | R3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：ForwardAgent、Round81 | 否 | 是 |
| `mpOwnRead81Scope` | main | 0 | 刪除 | R3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round81 | 否 | 是 |
| `oberonNormalRate81` | main | 0 | 刪除 | R3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round81 | 否 | 是 |
| `assassinNeedTwo73` | main | 0 | 刪除 | A2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：AuditAgent、Round73、checks 等 4 檔 | 否 | 是 |
| `percivalNoInfo74` | main | 0 | 合併 | P2 | 站長 10/14：派西沒信心時兩根都不帶（只剩腳本）；P2 | 讀：Round74；用到：腳本；量測：採用 | 是 |  |
| `thumbBlend74` | main | 0 | 合併 | P1 | 派西後驗和擬合讀法的混合（真人桌讀法用）；P1 | 讀：BayesBelief、humanProfile；用到：真人桌 | 否 |  |
| `onTeamR4Key76` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round76 | 否 | 是 |
| `onTeamR4Open76` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round76 | 否 | 是 |
| `onTeamR4Soft76` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round76 | 否 | 是 |
| `onTeamR4Prov76` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round76 | 否 | 是 |
| `merlinCover77` | main | 0 | 合併 | M2 | 梅林 R1–R2 照公開忠臣整條流程派（擂台白名單）；M2 | 讀：Round77、exploiterProfiles、knobs 等 4 檔；用到：擂台、RSI、腳本 | 否 |  |
| `merlinCoverScope77` | main | 0 | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（merlinCover77 的範圍，預設＝R1＋R2） | 讀：Round77 | 否 | 是 |
| `r4KeyFail78` | main | 0 | 刪除 | R2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round78 | 否 | 是 |
| `r4KeyFail78Roles` | main | 0 | 刪除 | R2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round78 | 否 | 是 |
| `redPairOne78` | main | 4 | 合併 | R2 | 兩相認紅同隊只出一張（真人桌讀法用）；R2 | 讀：Round78、humanProfile；用到：真人桌 | 否 |  |
| `redPairOne78Who` | main | 0 | 合併 | R2 | redPairOne78 的約定（#409 RSI 用）；R2 | 讀：Round78 | 否 |  |
| `redPairAlways78` | main | 0 | 刪除 | R2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round78 | 否 | 是 |
| `merlinLoyalFree80` | main | 0 | 合併 | M2 | 站長 11/25「梅林學忠臣：忠臣視角派得出全沒拇指就用，否則才用能力」；M2 本體的定義 | 讀：Round80、humanProfile；用到：真人桌、RSI | 是 |  |
| `merlinLoyalFreeScope80` | main | 0 | 合併 | M2 | merlinLoyalFree80 的範圍（站長原話的範圍細節） | 讀：Round80 | 是 |  |
| `merlinTierCover82` | main | 0 | 合併 | M2 | 梅林 R3–R4 偶爾帶一個可見紅（擂台剝削者用）；M2／M1 | 讀：Round82、exploiterProfiles；用到：擂台、RSI | 否 |  |
| `merlinTierCoverScope82` | main | 0 | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round82 | 否 | 是 |
| `merlinLakeMix82` | main | 0 | 由原則取代 | K1 | 梅林持湖照公開忠臣的比例（只剩 RSI）；好人湖資訊最大化＋梅林像忠臣涵蓋 | 讀：Round82；用到：RSI | 否 |  |
| `merlinGatedThumb83` | main | 1 | 合併 | M2 | 站長 11/26「有機會靠任務＋湖找到五好並被認下就可以派拇指」；M2 的條件 | 讀：Round83、catalog、humanProfile；用到：真人桌；量測：採用 | 是 |  |
| `merlinGatedThumbA83` | main | 0 | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（門檻，預設＝內建值） | 讀：Round83 | 否 | 是 |
| `merlinGatedThumbB83` | main | 0 | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（門檻，預設＝內建值） | 讀：Round83 | 否 | 是 |
| `merlinGatedThumbLake83` | main | 0 | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（λ，預設＝0.5） | 讀：Round83 | 否 | 是 |
| `merlinGatedThumbScope83` | main | 0 | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（範圍，預設＝第 3、4 局非強制） | 讀：Round83 | 否 | 是 |
| `worldDM89` | main | 0 | 合併 | B3 | (W,D,M) 聯合層（只剩腳本）；B3 | 讀：BayesBelief、Round89；用到：腳本 | 否 |  |
| `worldDM89Scope` | main | 0 | 合併 | B3 | worldDM89 的範圍（只剩腳本） | 讀：Round89；用到：腳本 | 否 |  |
| `earlyGo84` | main | 0.3 | 合併 | C3 | 站長 11/26「後方都是紅方、這隊全好就外白」：提前出任務；C3 | 讀：ForwardAgent、Round84、humanProfile；用到：真人桌 | 是 |  |
| `earlyGoOn84` | main | 0 | 合併 | C3 | 同一條件在隊上不內黑（只剩 RSI）；C3 | 讀：Round84；用到：RSI | 否 |  |
| `earlyGoNear84` | main | 0 | 刪除 | C3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（ν，預設＝0.9） | 讀：Round84 | 否 | 是 |
| `earlyGoScope84` | main | 0 | 刪除 | C3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（範圍，預設＝0） | 讀：Round84 | 否 | 是 |
| `innerBlackBar84` | main | 0 | 合併 | C2 | 紅方聽牌在隊上的內黑門檻（只剩 RSI）；C2 的 κ | 讀：BlueRound33、Round84；用到：RSI | 否 |  |
| `redTailWhite84` | main | 0 | 合併 | R3 | 站長 11/26 紅方判斷尾派會派全好就外白（剝削者用）；R3 | 讀：Round84、exploiterProfiles；用到：擂台、RSI | 否 |  |
| `redSixWhite84` | main | 1 | 合併 | R3 | 站長 11/26「隊友進任務有可能六白衝出去」（預設 1）；R3 | 讀：Round84；用到：真人桌 | 否 |  |
| `redWhiteScope84` | main | 4 | 合併 | R3 | R1／R2 的範圍（預設 4）；R3 | 讀：Round84；用到：真人桌 | 否 |  |
| `r1Ride86` | main | 0 | 合併 | Z | 剝削手臂（「量藍方被剝削多少用，不是要採用的改法」）；研究 | 讀：Round86、exploiterProfiles；用到：擂台、RSI；量測：採用 | 否 |  |
| `assassinTierSoft86` | main | 0 | 合併 | Z | 反制手臂（碰到 INV-A2，只量）；研究 | 讀：HeuristicAgent、Round86、exploiterProfiles；用到：擂台、RSI；量測：不採用 | 否 |  |
| `assassinFailReuse86` | main | 0 | 合併 | A2 | 站長 11/26「持續三加一＝認 0 家鐵壞」：刺客分層算照派成功隊（只剩 RSI） | 讀：HeuristicAgent；用到：RSI | 是 |  |
| `splitMix86` | main | 0 | 合併 | X1 | r1Split85 的混合比例（剝削者用） | 讀：Round86、exploiterProfiles；用到：擂台、RSI | 否 |  |
| `mlBelief90` | main | 0 | 合併 | B1 | 第 1 號 ML 信念模型（真人桌讀法用）；B1 | 讀：BayesBelief、Round90、humanProfile；用到：真人桌、腳本 | 否 |  |
| `mlBelief90Scope` | main | 0 | 合併 | B1 | mlBelief90 的範圍（只剩腳本） | 讀：Round90；用到：腳本 | 否 |  |
| `mlAssassin90` | main | 0 | 合併 | A1 | 第 2 號 ML 刺殺模型（只剩腳本）；A1 的選項 | 讀：Round90；用到：腳本 | 否 |  |
| `lookahead91` | main | 0 | 刪除 | C6 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round91 | 否 | 是 |
| `lookahead91Scope` | main | 0 | 刪除 | C6 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round91 | 否 | 是 |
| `practiceFix1129` | main | 3 | 由原則取代 | L0 | 站長 11/29「都是基本錯誤」：照派前先檢查確定層＝鐵邏輯 | 讀：PracticeFix1129、checks | 是 |  |
| `showBadRules` | main | 1 | 由原則取代 | L0 | 站長 11/30 表壞認定規則（所有角色都不會做的動作）＝鐵邏輯 | 讀：ForwardAgent、LakePolicy、knightAgent；用到：擂台、RSI、腳本 | 是 |  |
| `ironBite91` | main | 0 | 合併 | C4 | 站長 11/30：鐵咬機器人太常見（預設關）；C4 | 讀：Realism91 | 是 |  |
| `branch91` | main | 0 | 刪除 | C5 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Realism91 | 否 | 是 |
| `saveTime91` | main | 1 | 由原則取代 | L0 | 藍方贊成自己確定層證明不可能失敗的隊＝五格（全鐵藍＝必贊成） | 讀：ForwardAgent、Realism91；用到：擂台；量測：不採用 | 否 |  |
| `retroWhite91` | main | 2.5 | 合併 | B2 | 站長 12/02 裁定預設 2.5：讀成功任務上隊外的票；B2 | 讀：BayesBelief | 是（12/02 裁定預設） |  |
| `winWhiten91` | main | 0 | 刪除 | B2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief | 否 | 是 |
| `loyalReuse91` | main | 0 | 刪除 | C5 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Realism91 | 否 | 是 |
| `issue238Ai01` | main | 0 | 刪除 | C3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（Issue #238 實驗） | 讀：Issue238Exp | 否 | 是 |
| `issue238Ai02` | main | 0 | 刪除 | C5 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（Issue #238 實驗） | 讀：Issue238Exp | 否 | 是 |
| `issue238Ai03` | main | 0 | 刪除 | C5 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（Issue #238 實驗） | 讀：Issue238Exp | 否 | 是 |
| `issue238Ai04` | main | 0 | 刪除 | C4 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（Issue #238 實驗） | 讀：ForwardAgent、Issue238Exp | 否 | 是 |
| `infoValue92` | main | 0.3 | 合併 | C6 | 站長 12/01「開紅有時候是換取資訊」：任務資訊價值 λ（預設 0.3）；C6 本體 | 讀：Round92；用到：擂台、腳本 | 是 |  |
| `infoCont92` | main | 0 | 刪除 | C6 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round92 | 否 | 是 |
| `infoScope92` | main | 0 | 刪除 | C6 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round92 | 否 | 是 |
| `branch92` | main | 0 | 刪除 | C6 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round92 | 否 | 是 |
| `branch92Rule` | main | 0 | 刪除 | C6 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round92 | 否 | 是 |
| `tablePlan92` | main | 0 | 合併 | C6 | 站長 12/01「沒有大局觀很像各玩各的」（預設關）；C6 | 讀：Round92 | 是 |  |
| `redPlan92` | main | 1 | 合併 | R6 | 站長 12/01「紅方湖中也要考慮下一湖交給誰」（預設 1）；R6 | 讀：Round92；用到：擂台 | 是 |  |
| `ironBite93` | main | 0 | 合併 | C4 | 練習局回饋 12/02「鐵咬機器人當成很正常」（預設關）；C4 | 讀：Round93 | 玩家回報 |  |
| `redSpread93` | main | 0.95 | 合併 | R5 | 練習局回饋「紅方大家想的都一樣」（站長裁定預設 0.95）；R5 | 讀：Round93；量測：−1.6pp、中性 | 是（裁定預設） |  |
| `exactCopy93` | main | 0.6 | 合併 | C5 | 站長 12/02 裁定（#303 選 C）預設 0.6：不完全照派；C5 | 讀：Round93 | 是 |  |
| `exactCopyRoles93` | main | 0 | 刪除 | C5 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round93 | 否 | 是 |
| `redBreak94` | main | 0 | 合併 | R5 | 練習局回饋「至少要有一個紅拆出去」（只剩 RSI）；R5 | 讀：Round94；用到：RSI | 玩家回報 |  |
| `redBreakScope94` | main | 0 | 刪除 | R5 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round94 | 否 | 是 |
| `knightRideGuard94` | main | 1 | 保留 | KN | 站長 12/03 裁定預設 1：騎士殘差層不騎公開乾淨核心 | 讀：Round94；用到：擂台 | 是 |  |
| `r12Respect94` | main | 0 | 合併 | C4 | 練習局回饋「不照派不代表要完全打對立」（預設關）；C4 | 讀：Round94 | 玩家回報 |  |
| `r12RespectRoles94` | main | 0 | 刪除 | C4 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round94 | 否 | 是 |
| `r12RespectScope94` | main | 0 | 刪除 | C4 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round94 | 否 | 是 |
| `r12Mix94` | main | 0.5 | 合併 | C4 | 站長 12/02 的 1-2 模型（裁定預設 0.5）；C4／R5 兩邊共用 | 讀：Round94；用到：RSI | 是 |  |
| `r12MixSide94` | main | 2 | 合併 | C4 | r12Mix94 給哪一邊（預設 2＝紅方） | 讀：Round94；用到：RSI | 否 |  |
| `neiHeiRead95` | main | 0 | 合併 | B2 | 練習局回饋「不吃我資訊就別派我」：內黑多算（只剩 RSI）；B2 | 讀：BayesBelief、read97；用到：RSI | 玩家回報 |  |
| `neiHeiRounds95` | main | 0 | 刪除 | B2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief | 否 | 是 |
| `neiHeiConsistency95` | main | 0 | 由原則取代 | L0 | 忠臣不派「放了內黑的人、又放他內黑過的那一隊」＝鐵邏輯（騎士層也守，擂台用） | 讀：Round95；用到：擂台 | 否 |  |
| `poolNeiHeiRB` | main | 0 | 合併 | Z | RSI 紅藍第 2 層的混同手臂 | 讀：ForwardAgent、RsiRedBlue；用到：RSI | 是 |  |
| `poolNeiHeiMixRB` | main | 0 | 合併 | Z | 同上的混合比例 | 讀：RsiRedBlue；用到：RSI | 否 |  |
| `poolNeiHeiScopeRB` | main | 0 | 合併 | Z | 同上的範圍 | 讀：RsiRedBlue；用到：RSI | 否 |  |
| `spreadLeadRB` | main | 0 | 合併 | Z | RSI 外灑手臂（站長 12/03 釐清） | 讀：ForwardAgent、RsiRedBlue；用到：RSI | 是 |  |
| `spreadLeadRolesRB` | main | 0 | 合併 | Z | 同上給誰 | 讀：RsiRedBlue；用到：RSI | 否 |  |
| `redHideMidRB` | main | 0 | 合併 | Z | RSI 混同分類：紅方 R3 起藏牌 | 讀：ForwardAgent、RsiRedBlue；用到：RSI | 否 |  |
| `redLakeShowBadRB` | main | 0 | 合併 | Z | RSI 混同分類：紅方湖要不要表壞 | 讀：LakePolicy、RsiRedBlue；用到：RSI | 否 |  |
| `redLakeFrameRB` | main | 0 | 合併 | Z | RSI 混同分類：湖到藍說紅（和 evilLakeFrameHumanRate 同一件事） | 讀：LakePolicy、RsiRedBlue；用到：RSI | 否 |  |
| `redLakeCoverRB` | main | 0 | 合併 | Z | RSI 混同分類：湖到紅說藍 | 讀：LakePolicy、RsiRedBlue；用到：RSI | 否 |  |
| `loyalMimicMerlinRB` | main | 0 | 合併 | Z | RSI 混同分類：忠臣模仿梅林的訊號 | 讀：ForwardAgent、RsiRedBlue；用到：RSI | 是 |  |
| `biteRead96` | main | 0 | 合併 | B2 | 站長 12/03「極化的動作……鐵咬照派」的讀法（只剩腳本）；B2 的鐵咬份量 | 讀：BayesBelief、read97；用到：腳本 | 是 |  |
| `ownViewRisk96` | main | 0 | 刪除 | C1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round96 | 否 | 是 |
| `ownViewRiskMode96` | main | 0 | 刪除 | C1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round96 | 否 | 是 |
| `signal96` | main | 0 | 刪除 | C6 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round96 | 否 | 是 |
| `entropyCore97` | main | 0 | 合併 | C6 | 資訊理論核心（預設關；權重是真人局反推的）；C6／B2 | 讀：ForwardAgent、Round97、read97 | 否 |  |
| `entropyDirty97` | main | -0.8 | 合併 | C6 | entropyCore97 的權重（核心關著時不用） | 讀：Round97 | 否 |  |
| `entropyKappa97` | main | 1.8 | 合併 | C6 | 同上 | 讀：Round97 | 否 |  |
| `entropyAlpha97` | main | 1.19 | 合併 | C6 | 同上 | 讀：Round97 | 否 |  |
| `entropyAlphaVotes97` | main | -5.69 | 合併 | C6 | 同上 | 讀：Round97 | 否 |  |
| `entropyBeta97` | main | -0.343 | 合併 | C6 | 同上 | 讀：Round97 | 否 |  |
| `entropyRho97` | main | 0.218 | 合併 | C6 | 同上 | 讀：Round97 | 否 |  |
| `entropyGamma97` | main | 0 | 合併 | C6 | 同上 | 讀：Round97 | 否 |  |
| `entropyTau97` | main | 0.0965 | 合併 | C6 | 同上 | 讀：Round97 | 否 |  |
| `entropyCascade97` | main | 0 | 合併 | C6 | 同上 | 讀：Round97 | 否 |  |
| `merlinCK97` | main | 0 | 合併 | M2 | 站長 12/03「共識對就照忠臣派、共識錯才多放」；M2 的條件（預設關） | 讀：Round97 | 是 |  |
| `roleCK97` | main | 0 | 合併 | M2 | 站長 12/03 擴充到每個角色（預設關）；M2／P2／R4 | 讀：Round97 | 是 |  |
| `roleCKPrice97` | main | 0.25 | 合併 | M2 | roleCK97 的代價 γ（roleCK97 關著時不用） | 讀：Round97 | 否 |  |
| `knightCopyAny95` | main | 1 | 保留 | KN | 騎士殘差層的照抄護欄（站長 12/02–03，預設 1） | 讀：Round95；用到：擂台、腳本 | 是 |  |
| `knightExactCopy95` | main | 1 | 保留 | KN | 騎士殘差層不能換成完全照派（預設 1） | 讀：Round95；用到：擂台、腳本 | 是 |  |
| `overFail98a` | main | 0 | 合併 | R2 | 兩紅以上同隊照座位約定只出需要的張數（預設關；#411 百科覆蓋引用）；R2 | 讀：Round98 | 否 |  |
| `overFail98b` | main | 0 | 保留 | KN | 騎士殘差層紅方任務牌照模型機率抽（擂台用） | 讀：Round98；用到：擂台 | 否 |  |
| `overFail98c` | main | 0 | 合併 | R1 | 落單紅以 λ×P(還有看不到的紅) 改出成功（擂台用）；R1 | 讀：Round98；用到：擂台 | 否 |  |
| `engineCopyGuard98` | main | 0 | 合併 | C5 | 藍隊長不和這一局前面某一隊完全一樣（預設關；#411 引用）；C5 | 讀：Round98 | 否 |  |
| `neiHeiRepeat98` | main | 0 | 合併 | B2 | 站長 12/03「讀內黑在說什麼」（只剩腳本）；B2 | 讀：BayesBelief；用到：腳本 | 是 |  |
| `engineCopyKeep98` | main | 0 | 合併 | X1 | engineCopyGuard98 的保留比例 | 讀：Round98 | 否 |  |
| `recursiveRead92` | main | 0 | 刪除 | B3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief | 否 | 是 |
| `r1HideBelief92` | main | 0 | 刪除 | B1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief | 否 | 是 |
| `r1Split85` | main | 0 | 合併 | C4 | 玩家回報 11/26「第一局開藍後只有能力者才會拆」（擂台用）；C4 | 讀：Round85、exploiterProfiles；用到：擂台 | 玩家回報 |  |
| `r1Split85Scope` | main | 0 | 刪除 | C4 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round85 | 否 | 是 |
| `failTest85` | main | 0 | 合併 | C4 | 站長 11/26「非尾派忠臣也要找前一局開紅的」（預設關）；C4 | 讀：Round85、aiRead | 是 |  |
| `failTest85Scope` | main | 0 | 刪除 | C4 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round85 | 否 | 是 |
| `merlinInnerBlackShield87` | main | 0 | 合併 | M2 | Gemini 交接 v2 第 1 項（只剩 RSI）；M2 | 讀：ForwardAgent、Round87；用到：RSI | Gemini 建議 |  |
| `merlinInnerBlackShieldTemp87` | main | 0 | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round87 | 否 | 是 |
| `merlinInnerBlackShieldRate87` | main | 0 | 刪除 | X1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round87 | 否 | 是 |
| `merlinInnerBlackShieldScope87` | main | 0 | 刪除 | M2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：Round87 | 否 | 是 |
| `merlinEvAssassin88` | main | 0 | 由原則取代 | M1 | 梅林派隊把被刺機率算進去（預設關；#411 百科覆蓋引用）；刺客後驗上限是同一個想法的硬版本 | 讀：Round88 | 否 |  |
| `merlinEvScope88` | main | 0 | 由原則取代 | M1 | 同上的範圍 | 讀：Round88 | 否 |  |
| `merlinEvTemp88` | main | 0 | 由原則取代 | M1 | 同上的溫度 | 讀：Round88 | 否 |  |
| `innerBlackEvGate63` | main | 0 | 合併 | C2 | Gemini 第二意見 G1：內黑看否決後的期望（預設關）；C2 | 讀：Round63；量測：不採用 | Gemini 建議 |  |
| `innerBlackEvGate63Mode` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound33、Round63 | 否 | 是 |
| `loyalCopyCap63` | main | 0 | 合併 | B2 | Gemini G2：照派的派隊概似乘 1/√k（預設關）；和 copyDiscount55 同一件事（重複） | 讀：BayesBelief；量測：不採用 | Gemini 建議 |  |
| `goodLake41` | main | 0 | 由原則取代 | K1 | 專案負責人更正的湖中分數（預設關）；資訊最大化＋信任鏈；開著時整個蓋過 goodLakeInfoMax（見矛盾 #6） | 讀：BlueRound41、checks；量測：不採用 | 是 |  |
| `beliefLakeCal40` | main | 0 | 刪除 | B2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief | 否 | 是 |
| `percivalThumbVote40` | main | 0 | 刪除 | P1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound33、BlueRound40 | 否 | 是 |
| `vote40TailM` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（第 3–5 局尾家外白、梅林）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40TailP` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（第 3–5 局尾家外白、派西）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40TailL` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（第 3–5 局尾家外白、忠臣）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40R5OffM` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（第 5 局不在隊上外白、梅林）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40R5OffP` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（第 5 局不在隊上外白、派西）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40R5OffL` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（第 5 局不在隊上外白、忠臣）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40R5OnM` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（第 5 局在隊上內黑、梅林）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40R5OnP` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（第 5 局在隊上內黑、派西）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40R5OnL` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（第 5 局在隊上內黑、忠臣）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40KeyOffM` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方兩勝不在隊上外白、梅林）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40KeyOffP` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方兩勝不在隊上外白、派西）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40KeyOffL` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方兩勝不在隊上外白、忠臣）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40KeyOnM` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方兩勝在隊上內黑、梅林）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40KeyOnP` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方兩勝在隊上內黑、派西）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40KeyOnL` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方兩勝在隊上內黑、忠臣）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40OffM` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方未兩勝不在隊上外白、梅林）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40OffP` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方未兩勝不在隊上外白、派西）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40OffL` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方未兩勝不在隊上外白、忠臣）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40OnM` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方未兩勝在隊上內黑、梅林）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40OnP` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方未兩勝在隊上內黑、派西）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `vote40OnL` | main | 0 | 刪除 | C2 | 第 40 回合 7 格 × 3 角色的分格門檻之一（紅方未兩勝在隊上內黑、忠臣）；預設 0、量過不採用（自我對打 −2.75～−4.10pp、刺中率 +4～+5pp）；名冊、RSI 都沒用。目標結構用 C2 的「一個門檻 × 角色係數」取代 21 格 | 讀：BlueRound40 | 否 | 是 |
| `percivalLakeGuard39` | main | 0 | 由原則取代 | K1 | 「站長待裁定的項目 4，只量」：縮小 10/14 裁定（派西湖藍方湖）；和 percivalBlueLake 方向相反，原則是資訊最大化 | 讀：LakePolicy；量測：不採用 | 否（待裁定，只量） |  |
| `loyalLakePair` | main | 0 | 刪除 | C1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound39；量測：不採用 | 否 | 是 |
| `percivalCarry39` | main | 3 | 矛盾 | P2 | 預設 3；值 1、2「硬擋拇指，和邏輯優先 1E／INV-Pe2 衝突」（註解自己寫的）；和 percivalCertainExclusion 互相打架（見矛盾 #7） | 讀：BlueRound39Percival；量測：採用 | 否 |  |
| `percivalRead39` | main | 2 | 合併 | P1 | 真人擬合的拇指讀法（預設 2）；P1 | 讀：AuditAgent、BayesBelief、BlueRound38 等 8 檔；用到：真人桌、腳本；量測：採用 | 否 |  |
| `goodLake39` | main | 0 | 由原則取代 | K1 | 湖的分類規則（預設關；百科對照表引用）；開著時整個蓋過 goodLakeInfoMax（見矛盾 #6） | 讀：BlueRound39；量測：不採用 | 否 |  |
| `percivalLakeNoMorgana` | main | false | 由原則取代 | K1 | 派西不湖比較像莫甘娜的拇指（預設關；#411 引用）；和 percivalBlueLake 相反方向，資訊最大化會自己決定 | 讀：BlueRound38 | 否 |  |
| `beliefLeadBlend` | main | 0.5 | 合併 | B3 | 遞迴後驗和第 0 層的混合；B3 | 讀：BayesBelief | 否 |  |
| `goodBayesR4Mix` | main | false | 合併 | C2 | 第 4 局兩紅格用角色混合讀人（預設關；#411 百科覆蓋 W206-10、W224-2 引用）；C2 的保護局 | 讀：BlueRound33 | 否 |  |
| `beliefRecursiveLeadScope` | main | 2 | 合併 | B3 | 遞迴後驗用在哪些挑隊（預設 2）；B3 | 讀：BayesBelief | 否 |  |
| `loyalFlowPick` | main | 2 | 合併 | C4 | 站長 11/09 照百科〈解讀前人派票〉回應前面的提議（預設 2）；C4 | 讀：BlueRound34、BlueRound35、ForwardAgent | 是 |  |
| `merlinFatalR4` | main | true | 由原則取代 | L0 | 梅林「會不會當場輸」第 4 局要兩個可見紅＝規則事實（基本一致性修正） | 讀：MerlinLoyalStyle | 否 |  |
| `beliefRecursiveNoLead` | main | false | 刪除 | B3 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BayesBelief | 否 | 是 |
| `beliefLeadRecursive` | main | 1 | 合併 | B3 | 只在挑隊時用遞迴讀人（預設 1）；B3 | 讀：BayesBelief、BlueRound34、Round72；用到：腳本 | 否 |  |
| `loyalR1Spread` | main | 0 | 合併 | C5 | 站長 11/09「強者忠臣刻意避開讓一個人疊太多票」（預設關）；C5 | 讀：BlueRound33 | 是 |  |
| `goodBayesGoodKey` | main | 0.9 | 合併 | C2 | goodBayesVote 的 θ（擂台白名單）；C2 的 θ外×κ | 讀：BlueRound33、Round84、exploiterProfiles 等 5 檔；用到：擂台、腳本 | 否 |  |
| `goodBayesGood` | main | 0.7 | 合併 | C2 | goodBayesVote 的 θ（擂台白名單）；C2 的 θ外 | 讀：BlueRound33、exploiterProfiles、knobs 等 4 檔；用到：擂台、腳本；量測：採用 | 否 |  |
| `goodBayesBadKey` | main | 0.7 | 合併 | C2 | goodBayesVote 的 θ（擂台白名單）；C2 的 θ在×κ | 讀：BlueRound33、exploiterProfiles、knobs 等 4 檔；用到：擂台、腳本；量測：採用 | 否 |  |
| `goodBayesBad` | main | 0.8 | 合併 | C2 | goodBayesVote 的 θ（擂台白名單）；C2 的 θ在 | 讀：BlueRound33、exploiterProfiles、knobs 等 4 檔；用到：擂台、腳本；量測：採用 | 否 |  |
| `goodBayesVote` | main | 3 | 保留 | C2 | 站長 11/09 裁定 2：R3 起照嚴格貝氏準則投；C2 本體 | 讀：BlueRound33；用到：擂台 | 是 |  |
| `beliefRecursive` | main | 0 | 合併 | B3 | 站長 11/09「資訊流遞迴調整」（預設關，只剩腳本）；B3 | 讀：BayesBelief、BlueRound33、BlueRound34 等 4 檔；用到：腳本 | 是 |  |
| `goodOnTeamSuspectKey` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出（−3.15pp） | 讀：BlueRound32；量測：−3.15pp | 否 | 是 |
| `goodLakeChainFuture` | main | 0 | 刪除 | K1 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound32 | 否 | 是 |
| `goodOnTeamSuspect` | main | 0 | 刪除 | C2 | 預設關、量過不採用；正式預設、AI騎士名冊、RSI、真人桌、腳本都沒用；不是站長提出 | 讀：BlueRound32 | 否 | 是 |
| `goodLakeChain` | main | 0 | 由原則取代 | K1 | 站長 11/05「好人湖中鏈很重要」（預設關）；就是 K1 的信任鏈權重 w鏈；開著時整個蓋過 goodLakeInfoMax（見矛盾 #6） | 讀：BlueRound32 | 是 |  |
| `humanRedVoteRB` | #409 | 0 | 合併 | R3 | 紅方的票以比例照真人紅方抽；和 redHumanVote（第 27 回合）同一件事 | 開著的 PR，未合併 | 見 PR |  |
| `humanBlueVoteRB` | #409 | 0 | 合併 | C2 | 藍方的票以比例照真人同角色抽；建議併成「真人混合比例」一個值（X1） | 開著的 PR，未合併 | 見 PR |  |
| `humanBlueVoteRolesRB` | #409 | 0 | 合併 | C2 | humanBlueVoteRB 的角色位元＝角色係數 | 開著的 PR，未合併 | 見 PR |  |
| `humanRedCardRB` | #409 | 0 | 合併 | R1 | 紅方單獨上任務的出牌照真人抽；和 redHideHuman 同一件事 | 開著的 PR，未合併 | 見 PR |  |
| `redBlueHabitRB` | #409 | 0 | 合併 | R3 | 紅方的票照真人忠臣抽（外白與人設）；和 redNormalVote 同一件事 | 開著的 PR，未合併 | 見 PR |  |
| `noWhiteBeforeLeadRB` | #409 | 0 | 合併 | C2 | 之後還會派、不在隊上的外白改反對；和 leaderOppVote51 位元 2 同一件事（重複） | 開著的 PR，未合併 | 見 PR |  |
| `merlinPivotalRB` | #409 | 0 | 由原則取代 | M1 | 梅林的異常票只在關鍵機率 ≥ θ 時投；梅林刺殺後驗上限是同一件事的通用版 | 開著的 PR，未合併 | 見 PR |  |
| `redPublicVoteRB` | #409 | 0 | 合併 | R3 | 紅方的票讓公開視角往紅跳超過 κ 就換；R3 的「不被讀成鐵紅」 | 開著的 PR，未合併 | 見 PR |  |
| `redPublicCardRB` | #409 | 0 | 合併 | R1 | 紅方出失敗後公開 P(紅) ≥ τ 就藏；R1 | 開著的 PR，未合併 | 見 PR |  |
| `topTierCellRB` | #409 | 0 | 合併 | Z | 照真人前 20% 的表抽；研究（RSI 錨點） | 開著的 PR，未合併 | 見 PR |  |
| `bottomTierGuardRB` | #409 | 0 | 合併 | Z | 後 20% 多做的動作就換；研究 | 開著的 PR，未合併 | 見 PR |  |
| `merlinWithinLoyalRB` | #409 | 0.05（2026-12-16 起，#611；之前 0） | 由原則取代 | M1 | 梅林只投真人前 20% 忠臣投得出來的票＝「梅林像忠臣」的硬版本；和刺客後驗上限做同一件事，兩個都開時要決定誰優先。#611 單獨配對 4004 局持平（藍勝 −0.02 [−0.07, +0.02]、梅林被刺 +0.02 [0.00, +0.06]），預設改 0.05（`PERCIVAL_CALIBRATION.md`〈2026-12-16 梅林忠臣視角〉） | 已合併（#611） | 見 PR |  |
| `percivalWithinLoyalRB` | #409 | 0 | 由原則取代 | P2 | 派西學忠臣；和「派西自由放資訊」原則相反（站長原則：派西放資訊，除非縮小梅林範圍）——建議負責人確認方向 | 開著的 PR，未合併 | 是 |  |
| `merlinSecondOrderRB` | #409 | 0 | 由原則取代 | M1 | ReCon 二階檢查：刺客讀梅林這一票比讀忠臣多 κ 位元就換＝刺客後驗上限的逐票版 | 開著的 PR，未合併 | 見 PR |  |
| `consensusLayerRB` | #410 | 見 PR | 保留 | C1 | 共識層（五格狀態機＋五格決策）總開關；就是 C1 本體。量測：藍方全開對藍方不利 +1.95pp（紅方勝率）、紅方 −5.85pp，建議維持關 | 開著的 PR，未合併 | 見 PR |  |
| `consensusAbilityRB` | #410 | 見 PR | 合併 | C1 | 連續版權重 α（五格決策不讀，只給比較用）；建議和其他連續版權重一起收成「研究」 | 開著的 PR，未合併 | 見 PR |  |
| `consensusRespectRB` | #410 | 見 PR | 合併 | C1 | 連續版權重 κ（五格決策不讀） | 開著的 PR，未合併 | 見 PR |  |
| `consensusCascadeRB` | #410 | 見 PR | 合併 | C1 | 連續版權重 δ（五格決策不讀） | 開著的 PR，未合併 | 見 PR |  |
| `consensusMarginRB` | #410 | 見 PR | 合併 | C1 | 換隊門檻 μ | 開著的 PR，未合併 | 見 PR |  |
| `consensusMerlinSlackRB` | #410 | 見 PR | 合併 | M2 | 梅林在忠臣共識下最多少多少乾淨機率＝M2 的「忠臣做不到才用能力」 | 開著的 PR，未合併 | 見 PR |  |
| `consensusThumbRB` | #410 | 見 PR | 合併 | P1 | 派西認定梅林拇指的門檻＝P1 | 開著的 PR，未合併 | 見 PR |  |
| `wcExposedWhiteWC` | #411 | 0 | 合併 | R3 | 已曝光的紅方無限開白（站長 11/05「表壞就一直表壞」）；R3 | 開著的 PR，未合併 | 是 |  |
| `wcRbrR4WC` | #411 | 0 | 合併 | C4 | 紅藍紅進第 4 局不照派第 2 局的隊；C4 的照派例外 | 開著的 PR，未合併 | 見 PR |  |
| `wcNoNextTailWC` | #411 | 0 | 合併 | R4 | 相認紅帶隊友時不帶下一局尾家；R4 | 開著的 PR，未合併 | 見 PR |  |
| `wcOberonHideWC` | #411 | 0 | 合併 | R2 | 奧伯倫確認有相認紅才藏；R2 的分工 | 開著的 PR，未合併 | 見 PR |  |
| `wcTailLakeWC` | #411 | 0 | 由原則取代 | K1 | 紅方兩勝或最後一湖湖下一局尾家；好人湖資訊最大化的局勢版（和 goodLake41 低兩位同一件事） | 開著的 PR，未合併 | 見 PR |  |
| `wcDoubleTailWC` | #411 | 0 | 合併 | C3 | 洗尾前先看雙尾派；C3 | 開著的 PR，未合併 | 見 PR |  |
| `wcSourceReadWC` | #411 | 0 | 合併 | A2 | 刺客讀資訊源頭；A2 | 開著的 PR，未合併 | 見 PR |  |

## 附錄 B：怎麼重產這份表

盤點腳本放在這個 PR 的說明裡（Python：讀 `AgentTuning.ts`、用 ripgrep 找每個鍵、套分類表）。分類表是人工判斷，改分類請直接改附錄 A 這一列並在 PR 說明理由。
