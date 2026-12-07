# Gemini 12/06 清冊重對現行程式（自動產生，請勿手改）

> 程式 `2451f8d16c74543e5a94087b5ae3684c84016b8d`；清冊 `08786632b25267de9679ee23597d130574c2738a`。由 `scripts/wave0_gemini_check.py` 產生。只比對，不刪檔；不用清冊的舊行號。

| 項目 | 結果 |
|---|---|
| 清冊解析 | 退役鍵 258（不重複 258）、核心／混合檔 74、保留 38、整檔 19 |
| 258 鍵：已不存在 | 0  |
| 258 鍵：現在預設開 | 0  |
| 258 鍵：本批要保留（有任何引用） | 49（真人桌 0、個人騎士／擂台 1、RSI 38、研究腳本 10；一個鍵可能算在多組） |
| 258 鍵：沒有任何引用（後續候選） | 209 |
| 258 與保留 38 重疊 | 0 |
| 74 檔：已不存在 | 0  |
| 保留 38：鍵不存在 | 0 |
| 保留 38 不在重建 33 | `lakeChain68Scope`、`neiHeiConsistency95`、`overFail98b`、`overFail98c`、`r2InnerBlack66Roles` |
| 重建 33 不在保留 38 | 無 |
| 整檔 19：交集 | 15：BlueRound32、BlueRound39、BlueRound40、BlueRound41、BlueRound47、RedRound46、Round62、Round63、Round73、Round74、Round87、Round88、Round91、Round96、Round98 |
| 整檔 19：只在清冊 | BlueRound30、Round53、Round89、RsiRedBlue |
| 整檔 19：只在重建 | Round70、Round72、Round76、Round81 |
| 預設關、清冊沒列（新鍵或漏列，一律保留） | 21 |

## 258 鍵裡本批要保留的

| 鍵 | 原因 | 引用（最多 4 處） |
|---|---|---|
| `assassinFailReuse86` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r2.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `assassinSight71` | 研究腳本引用 | 研究腳本：`assassinFullRedStudy.ts`, `assassinSightStudy71.ts` |
| `beliefRecursive` | 研究腳本引用 | 研究腳本：`fitRecursiveReader.ts` |
| `earlyGoOn84` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r2.json`, `ibr_state_r3.json` |
| `exactPick53` | 研究腳本引用 | 研究腳本：`diagRound53Game.ts` |
| `failTest85` | 個人騎士／擂台引用 | 個人騎士／擂台：`aiRead.ts` |
| `goodLakeTieSpread` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r2.json`, `ibr_state_r3.json` |
| `innerBlackBar84` | RSI引用 | RSI：`ibr_catalog.json` |
| `lakePickSuspicion50` | RSI引用 | RSI：`gen1.json`, `gen1_meta.json`, `gen2.json`, `gen2_meta.json` |
| `lakeUntainted51` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json` |
| `loyalMimicMerlinRB` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r2.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `loyalR2Reuse` | RSI引用 | RSI：`gen1.json`, `gen1_meta.json` |
| `loyalSetPick` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r2.json`, `ibr_state_r3.json` |
| `merlinCK97` | RSI引用 | RSI：`ibr_catalog.json` |
| `merlinInnerBlackShield87` | RSI引用 | RSI：`gen1.json`, `gen1_meta.json` |
| `merlinLakeLoyal` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r2.json`, `ibr_state_r3.json` |
| `merlinLakeMix82` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_final.json`, `ibr_state.json`, `ibr_state_r2.json` |
| `merlinReuseSkip` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r2.json`, `ibr_state_r3.json` |
| `merlinVoteCover` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r3.json` |
| `missionJoint56` | 研究腳本引用 | 研究腳本：`acceptRound56.ts` |
| `mlAssassin90` | 研究腳本引用 | 研究腳本：`speed90.ts` |
| `mlBelief90Scope` | 研究腳本引用 | 研究腳本：`speed90.ts` |
| `neiHeiRead95` | RSI引用 | RSI：`gen1.json`, `gen1_meta.json`, `ibr_catalog.json` |
| `oberonLakeSeeksTeammates` | 研究腳本引用 | 研究腳本：`evilLakeStudy.ts` |
| `ownViewKeep` | 研究腳本引用 | 研究腳本：`diagRound53Game.ts`, `pickStudy56.ts` |
| `percivalLoyalStyle` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `poolNeiHeiMixRB` | RSI引用 | RSI：`gen2.json`, `gen2_meta.json`, `ibr_catalog.json`, `ibr_state.json` |
| `poolNeiHeiRB` | RSI引用 | RSI：`gen1.json`, `gen1_meta.json`, `gen2.json`, `gen2_meta.json` |
| `poolNeiHeiScopeRB` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `r1ReuseRate49` | RSI引用 | RSI：`gen2.json`, `gen2_meta.json`, `ibr_catalog.json`, `ibr_state.json` |
| `r2InnerBlack66Mix` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_final.json`, `ibr_state.json`, `ibr_state_r2.json` |
| `redBreak94` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json` |
| `redCrowdWhite65` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `redHideEarly` | RSI引用 | RSI：`gen1.json`, `gen1_meta.json` |
| `redHideMidRB` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r2.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `redHumanVote` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `redLakeCoverRB` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r2.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `redLakeFrameRB` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r3.json`, `ibr_state_r3b.json`, `RsiRedBlue.ts` |
| `redLakeShowBadRB` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r3.json`, `ibr_state_r3b.json`, `RsiRedBlue.ts` |
| `redLeadOff45` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `redLoyalLeadEarly` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r2.json`, `ibr_state_r3.json` |
| `redPairOne78Who` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `redSelfOnTeamHalf` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r2.json`, `ibr_state_r3.json` |
| `redStackHide` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `roleCK97` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `spreadLeadRB` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r2.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `spreadLeadRolesRB` | RSI引用 | RSI：`ibr_catalog.json`, `ibr_state_r2.json`, `ibr_state_r3.json`, `ibr_state_r3b.json` |
| `worldDM89` | 研究腳本引用 | 研究腳本：`acceptRound89.ts` |
| `worldDM89Scope` | 研究腳本引用 | 研究腳本：`acceptRound89.ts` |

## 258 鍵裡沒有任何引用的（後續候選；本批不動）

`assassinDerivability50`、`assassinLeadReadBot`、`assassinNeedTwo73`、`assassinTailRead45`、`assassinVisibleRedLikelihood`、`assassinWorldLineOwn75`、`bayesThumbRoles`、`beliefBiteCell`、`beliefBotMissionNext`、`beliefBotTablesNext`、`beliefConventionTremble`、`beliefLakeCal40`、`beliefLakeIso41`、`beliefLakePick45`、`beliefLeadTemper`、`beliefPendingProposal`、`beliefPendingSkip43`、`beliefRecalib`、`beliefRecursiveNoLead`、`beliefStrongParts`、`beliefThumbNoStain`、`biteRead96`、`branch91`、`branch92`、`branch92Rule`、`earlyGoNear84`、`earlyGoScope84`、`earlyWhite49Mix`、`engineCopyGuard98`、`engineCopyKeep98`、`entropyCascade97`、`entropyCore97`、`entropyGamma97`、`evilLakeClaimAlwaysGood`、`exactCopyRoles93`、`failTest85Scope`、`failedReuse54`、`goodBayesFsReuse`、`goodBayesR4Mix`、`goodCleanLeadR4Fix47`、`goodCleanLeadR4Fix49`、`goodCleanVoteLoyalOnly`、`goodCleanVotePercivalOnly`、`goodEarlyVote`、`goodFourthWhite`、`goodKeyVoteHalf`、`goodLake39`、`goodLake41`、`goodLakeChain`、`goodLakeChainFuture`、`goodLakeEntropy`、`goodLakeHuman`、`goodLeadConsistent`、`goodLeaderWorldPick`、`goodOnTeamState`、`goodOnTeamSuspect`、`goodOnTeamSuspectKey`、`goodR4TwoFail`、`goodR4White`、`goodR5NoWhite`、`goodTailCleanR3`、`goodTailVoteLoyalOnly`、`goodTailVotePercival`、`goodVoteAlt`、`goodVoteAltLast`、`infoCont92`、`infoScope92`、`innerBlackEvGate63`、`innerBlackEvGate63Mode`、`ironBite91`、`ironBite93`、`issue238Ai01`、`issue238Ai02`、`issue238Ai03`、`issue238Ai04`、`lakeChain68Good`、`lakeChain68Mix`、`lakeChain68Roles`、`lakePlanLead47`、`leaderOppVote51DeltaOut`、`leaderOppVoteRed51`、`lookahead91`、`lookahead91Scope`、`loyalCopyCap63`、`loyalFresh43Tau`、`loyalLakeHolderP42`、`loyalLakePair`、`loyalR1Spread`、`loyalR2ViewKeep`、`loyalReuse91`、`loyalTailWhiteLambda`、`merlinCoverScope77`、`merlinDoomedAvoid`、`merlinDoomedAvoidMix`、`merlinDoomedPublic`、`merlinDoomedPublicHalf`、`merlinEvAssassin88`、`merlinEvScope88`、`merlinEvTemp88`、`merlinForcedThumbGate64`、`merlinForecast64`、`merlinGatedThumbA83`、`merlinGatedThumbB83`、`merlinGatedThumbLake83`、`merlinGatedThumbScope83`、`merlinInnerBlackShieldRate87`、`merlinInnerBlackShieldScope87`、`merlinInnerBlackShieldTemp87`、`merlinKeyApprove41`、`merlinKeyApprove42`、`merlinLoyalCover`、`merlinLoyalFreeScope80`、`merlinOwnWhite`、`merlinPublicPipeline`、`merlinPublicThumbScope58`、`merlinPublicTieBreak`、`merlinR2Public`、`merlinReuseNoEarly`、`merlinReusePublic`、`merlinTierCoverScope82`、`merlinZoneSignal`、`missedOpp47`、`missionScore68`、`mpOwnRead81`、`mpOwnRead81Scope`、`neiHeiRepeat98`、`neiHeiRounds95`、`oberonBiteReject`、`oberonNormalRate81`、`onTeamR4Key76`、`onTeamR4Open76`、`onTeamR4Prov76`、`onTeamR4Soft76`、`onTeamVote59R3`、`overFail98a`、`ownViewRisk96`、`ownViewRiskMode96`、`ownViewRounds`、`ownViewScope`、`percivalCleanNoThumbs`、`percivalCleanNoThumbsEarly`、`percivalLakeGuard39`、`percivalLakeNoMorgana`、`percivalMerlinWhite`、`percivalMorganaR1`、`percivalNoInfo74`、`percivalThumbRead`、`percivalThumbSure`、`percivalThumbVote40`、`r12Respect94`、`r12RespectRoles94`、`r12RespectScope94`、`r1HideBelief92`、`r1Split85Scope`、`r1SuccessTrust47`、`r2Lead72`、`r2Lead72Temper`、`r4KeyFail78`、`r4KeyFail78Roles`、`r5Lead70`、`r5Lead70Temper`、`recursiveRead92`、`redBreakScope94`、`redCleanLookBot`、`redDivisionVote`、`redEarlyBlack67Scope`、`redFavoriteMate`、`redHideReuse`、`redKeyCrowd69Tau`、`redLakeHuman`、`redLakeLoyal`、`redLeadConsistent`、`redMatchPointApprove`、`redPairAlways78`、`redR5Red71Scope`、`redReuseExact`、`redSelfOnTeam`、`redTailVote`、`redTwoLines`、`respectRead47`、`reuseByVotes`、`signal96`、`standing47`、`tablePlan92`、`tailRead62`、`teamPassRank`、`trembleConventions56b`、`vote40KeyOffL`、`vote40KeyOffM`、`vote40KeyOffP`、`vote40KeyOnL`、`vote40KeyOnM`、`vote40KeyOnP`、`vote40OffL`、`vote40OffM`、`vote40OffP`、`vote40OnL`、`vote40OnM`、`vote40OnP`、`vote40R5OffL`、`vote40R5OffM`、`vote40R5OffP`、`vote40R5OnL`、`vote40R5OnM`、`vote40R5OnP`、`vote40TailL`、`vote40TailM`、`vote40TailP`、`winWhiten91`


## 預設關、清冊沒列的鍵

`bottomTierGuardRB`、`humanBlueVoteRB`、`humanBlueVoteRolesRB`、`humanRedCardRB`、`humanRedVoteRB`、`merlinPivotalRB`、`merlinSecondOrderRB`、`merlinWithinLoyalRB`、`noWhiteBeforeLeadRB`、`percivalWithinLoyalRB`、`redBlueHabitRB`、`redPublicCardRB`、`redPublicVoteRB`、`topTierCellRB`、`wcDoubleTailWC`、`wcExposedWhiteWC`、`wcNoNextTailWC`、`wcOberonHideWC`、`wcRbrR4WC`、`wcSourceReadWC`、`wcTailLakeWC`

