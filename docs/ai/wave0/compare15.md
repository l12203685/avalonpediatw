# Wave 0 交集 15 支比對（自動產生，請勿手改）

> 產生自 `421f097b6fa4283b85519b069c643219cec3a967`，由 `scripts/wave0_compare.py` 產生。只做比對，不刪檔。

- 交集 15 支：BlueRound32、BlueRound39、BlueRound40、BlueRound41、BlueRound47、RedRound46、Round62、Round63、Round73、Round74、Round87、Round88、Round91、Round96、Round98
- 只在 Gemini 清冊（先保留）：BlueRound30、Round53、Round89、RsiRedBlue
- 只在本分支重建清單（先保留）：Round70、Round72、Round76、Round81
- 保留 38 = 重建的 33 + `lakeChain68Scope`、`neiHeiConsistency95`、`overFail98b`、`overFail98c`、`r2InnerBlack66Roles`

## 總表

| 回合檔 | 本回合的鍵 | 檔外讀取（處） | 外部用到的符號 | 匯入它的檔 | 設定檔 | RSI／資料 | 研究腳本 | 動態 | 還需要證據 |
|---|---|---|---|---|---|---|---|---|---|
| `BlueRound32` | 4 | 0 | 2 | 2 | 0 | 0 | 0 | — | 無（只剩拆呼叫點） |
| `BlueRound39` | 1 | 0 | 8 | 3 | 0 | 0 | 0 | — | 無（只剩拆呼叫點） |
| `BlueRound40` | 22 | 2 | 3 | 2 | 0 | 0 | 0 | 是 | 動態組名 |
| `BlueRound41` | 2 | 1 | 3 | 3 | 0 | 0 | 0 | — | 無（只剩拆呼叫點） |
| `BlueRound47` | 4 | 0 | 8 | 1 | 0 | 0 | 2 | — | 研究腳本用到 |
| `RedRound46` | 1 | 0 | 3 | 2 | 0 | 16 | 0 | — | RSI／資料檔用到鍵 |
| `Round62` | 1 | 0 | 5 | 1 | 0 | 0 | 8 | — | 研究腳本用到 |
| `Round63` | 2 | 1 | 1 | 1 | 0 | 0 | 0 | — | 無（只剩拆呼叫點） |
| `Round73` | 1 | 5 | 5 | 4 | 0 | 0 | 0 | — | 無（只剩拆呼叫點） |
| `Round74` | 1 | 0 | 3 | 2 | 0 | 0 | 0 | — | 無（只剩拆呼叫點） |
| `Round87` | 4 | 1 | 1 | 1 | 0 | 2 | 0 | — | RSI／資料檔用到鍵 |
| `Round88` | 3 | 0 | 3 | 2 | 0 | 0 | 2 | — | 研究腳本用到 |
| `Round91` | 2 | 0 | 3 | 2 | 0 | 0 | 0 | — | 無（只剩拆呼叫點） |
| `Round96` | 3 | 0 | 2 | 1 | 0 | 0 | 0 | — | 無（只剩拆呼叫點） |
| `Round98` | 5 | 0 | 4 | 5 | 0 | 0 | 0 | — | 鍵在保留 38 |

## BlueRound32

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `goodLakeChain` | — | — | — | — | 2 | — | — |
| `goodLakeChainFuture` | — | — | — | — | 2 | — | — |
| `goodOnTeamSuspect` | — | — | — | — | 2 | — | — |
| `goodOnTeamSuspectKey` | — | — | — | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `onTeamSuspectKeeps` | `src/ai/GoodCleanVote.ts:14`<br>`src/ai/GoodCleanVote.ts:55`<br>`src/ai/GoodCleanVote.ts:135` | — |
| `pickGoodLakeTargetChain` | `src/ai/LakePolicy.ts:37`<br>`src/ai/LakePolicy.ts:299` | — |

## BlueRound39

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `goodLake39` | — | — | — | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `Lake39Candidate` | `src/ai/BlueRound41.ts:30`<br>`src/ai/BlueRound41.ts:125` | — |
| `LakeClass` | `src/ai/BlueRound41.ts:30`<br>`src/ai/BlueRound41.ts:66` | — |
| `certainReds` | `src/ai/BlueRound41.ts:30`<br>`src/ai/BlueRound41.ts:130`<br>`src/ai/IronGate.ts:60`<br>`src/ai/IronRead.ts:363`<br>`src/ai/IronRead.ts:512` | — |
| `goodLake39Pick` | `src/ai/LakePolicy.ts:38`<br>`src/ai/LakePolicy.ts:307` | — |
| `lake39Candidates` | `src/ai/BlueRound41.ts:30`<br>`src/ai/BlueRound41.ts:145` | — |
| `lake39State` | `src/ai/BlueRound41.ts:30`<br>`src/ai/BlueRound41.ts:55`<br>`src/ai/BlueRound41.ts:67`<br>`src/ai/BlueRound41.ts:119` | — |
| `lakeHolderBarred40` | `src/ai/forward/ForwardAgent.ts:88`<br>`src/ai/forward/ForwardAgent.ts:870`<br>`src/ai/forward/ForwardAgent.ts:1743` | — |
| `lakePairBarred` | `src/ai/forward/ForwardAgent.ts:88`<br>`src/ai/forward/ForwardAgent.ts:870`<br>`src/ai/forward/ForwardAgent.ts:1743` | — |

## BlueRound40

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `percivalThumbVote40` | `src/ai/BlueRound33.ts:24`<br>`src/ai/BlueRound33.ts:92` | — | — | — | 2 | — | — |
| `vote40KeyOffL` | — | — | — | — | 1 | 是 | — |
| `vote40KeyOffM` | — | — | — | — | 1 | 是 | — |
| `vote40KeyOffP` | — | — | — | — | 1 | 是 | — |
| `vote40KeyOnL` | — | — | — | — | 2 | 是 | — |
| `vote40KeyOnM` | — | — | — | — | 2 | 是 | — |
| `vote40KeyOnP` | — | — | — | — | 2 | 是 | — |
| `vote40OffL` | — | — | — | — | 1 | 是 | — |
| `vote40OffM` | — | — | — | — | 1 | 是 | — |
| `vote40OffP` | — | — | — | — | 1 | 是 | — |
| `vote40OnL` | — | — | — | — | 2 | 是 | — |
| `vote40OnM` | — | — | — | — | 1 | 是 | — |
| `vote40OnP` | — | — | — | — | 2 | 是 | — |
| `vote40R5OffL` | — | — | — | — | 2 | 是 | — |
| `vote40R5OffM` | — | — | — | — | 2 | 是 | — |
| `vote40R5OffP` | — | — | — | — | 2 | 是 | — |
| `vote40R5OnL` | — | — | — | — | 2 | 是 | — |
| `vote40R5OnM` | — | — | — | — | 1 | 是 | — |
| `vote40R5OnP` | — | — | — | — | 2 | 是 | — |
| `vote40TailL` | — | — | — | — | 1 | 是 | — |
| `vote40TailM` | — | — | — | — | 2 | 是 | — |
| `vote40TailP` | — | — | — | — | 1 | 是 | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `percivalThumbVote40` | `src/ai/AgentTuning.ts:1931`<br>`src/ai/AgentTuning.ts:2493`<br>`src/ai/AgentTuning.ts:2951`<br>`src/ai/AgentTuning.ts:3558`<br>`src/ai/AgentTuning.ts:4014`<br>…共 11 | — |
| `vote40Bar` | `src/ai/BlueRound33.ts:24`<br>`src/ai/BlueRound33.ts:105`<br>`src/ai/BlueRound33.ts:155` | — |
| `vote40TailBar` | `src/ai/GoodVoteAlt.ts:19`<br>`src/ai/GoodVoteAlt.ts:95`<br>`src/ai/GoodVoteAlt.ts:170` | — |

## BlueRound41

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `goodLake41` | `src/ai/invariants/checks.ts:698` | — | — | — | 3 | — | — |
| `merlinKeyApprove41` | — | — | — | — | 3 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `goodLake41On` | `src/ai/invariants/AuditAgent.ts:26`<br>`src/ai/invariants/AuditAgent.ts:168` | — |
| `goodLake41Pick` | `src/ai/LakePolicy.ts:39`<br>`src/ai/LakePolicy.ts:304`<br>`src/ai/invariants/AuditAgent.ts:26`<br>`src/ai/invariants/AuditAgent.ts:174` | — |
| `merlinKeyApprove41Now` | `src/ai/forward/ForwardAgent.ts:112`<br>`src/ai/forward/ForwardAgent.ts:1595` | — |

## BlueRound47

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `missedOpp47` | — | — | — | — | 2 | — | — |
| `r1SuccessTrust47` | — | — | — | — | 2 | — | — |
| `respectRead47` | — | — | — | — | 2 | — | — |
| `standing47` | — | — | — | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `currentLakeHolder` | `src/ai/GoodRound5.ts:14`<br>`src/ai/GoodRound5.ts:59` | — |
| `failsRequired47` | `src/ai/GoodRound5.ts:14`<br>`src/ai/GoodRound5.ts:56`<br>`src/ai/GoodRound5.ts:58`<br>`src/ai/GoodRound5.ts:69` | — |
| `lakeAfterThisRound` | `src/ai/GoodRound5.ts:14`<br>`src/ai/GoodRound5.ts:59` | — |
| `lakePlanValue47` | `src/ai/GoodRound5.ts:14`<br>`src/ai/GoodRound5.ts:81`<br>`src/ai/GoodRound5.ts:85` | — |
| `overlay47` | `src/ai/GoodRound5.ts:14`<br>`src/ai/GoodRound5.ts:53` | — |
| `publicFeatures47` | — | `scripts/fitRound47.ts:15`<br>`scripts/fitRound47.ts:40` |
| `teamRedsBelow47` | `src/ai/GoodRound5.ts:14`<br>`src/ai/GoodRound5.ts:63`<br>`src/ai/GoodRound5.ts:70` | — |
| `weightedWorlds47` | `src/ai/GoodRound5.ts:14`<br>`src/ai/GoodRound5.ts:60` | — |

## RedRound46

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `redLeadOff45` | — | — | `docs/ai/rsi/redblue/ibr_catalog.json:32`<br>`docs/ai/rsi/redblue/ibr_catalog.json:40`<br>`docs/ai/rsi/redblue/ibr_catalog.json:44`<br>`docs/ai/rsi/redblue/ibr_state.json:4735`<br>`docs/ai/rsi/redblue/ibr_state.json:4758`<br>…共 16 | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `redLeadOffNow` | `src/ai/forward/ForwardAgent.ts:139`<br>`src/ai/forward/ForwardAgent.ts:1417` | — |
| `tailCleanLogRatio` | `src/ai/HeuristicAgent.ts:44`<br>`src/ai/HeuristicAgent.ts:2771` | — |
| `teamWithoutSelf` | `src/ai/forward/ForwardAgent.ts:139`<br>`src/ai/forward/ForwardAgent.ts:1422` | — |

## Round62

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `tailRead62` | — | — | — | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `FEATURES_62` | — | `scripts/tailSpot62.ts:33`<br>`scripts/tailSpot62.ts:124` |
| `SeatFeatures62` | — | `scripts/tailSpot62.ts:33`<br>`scripts/tailSpot62.ts:85` |
| `overlay62` | `src/ai/GoodRound5.ts:15`<br>`src/ai/GoodRound5.ts:55` | — |
| `setTailRead62Weights` | — | `scripts/tailSpot62.ts:33`<br>`scripts/tailSpot62.ts:97` |
| `tailRead62Features` | — | `scripts/tailSpot62.ts:33`<br>`scripts/tailSpot62.ts:124` |

## Round63

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `innerBlackEvGate63` | — | — | — | — | 2 | — | — |
| `innerBlackEvGate63Mode` | `src/ai/BlueRound33.ts:110` | — | — | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `evGate63` | `src/ai/BlueRound33.ts:29`<br>`src/ai/BlueRound33.ts:108` | — |

## Round73

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `assassinNeedTwo73` | `src/ai/explain.ts:808`<br>`src/ai/invariants/AuditAgent.ts:43`<br>`src/ai/invariants/AuditAgent.ts:139`<br>`src/ai/invariants/checks.ts:74`<br>`src/ai/invariants/checks.ts:622` | — | — | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `NEED_TWO_LEAD_LR` | `src/ai/HeuristicAgent.ts:39`<br>`src/ai/HeuristicAgent.ts:2755` | — |
| `needTwoParts73` | `src/ai/HeuristicAgent.ts:39`<br>`src/ai/HeuristicAgent.ts:2740`<br>`src/ai/HeuristicAgent.ts:2755`<br>`src/ai/HeuristicAgent.ts:2849`<br>`src/ai/HeuristicAgent.ts:2896` | — |
| `needTwoSingleSeen73` | `src/ai/assassin/VisibleRedProposals.ts:63`<br>`src/ai/assassin/VisibleRedProposals.ts:226` | — |
| `needsTwoFails73` | `src/ai/assassin/MerlinLeadRead.ts:17`<br>`src/ai/assassin/MerlinLeadRead.ts:75`<br>`src/ai/assassin/MerlinVoteRead.ts:12`<br>`src/ai/assassin/MerlinVoteRead.ts:85` | — |
| `round73Stats` | `src/ai/assassin/MerlinLeadRead.ts:17`<br>`src/ai/assassin/MerlinLeadRead.ts:77`<br>`src/ai/assassin/MerlinVoteRead.ts:12`<br>`src/ai/assassin/MerlinVoteRead.ts:85`<br>`src/ai/assassin/VisibleRedProposals.ts:63`<br>…共 6 | — |

## Round74

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `percivalNoInfo74` | — | — | — | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `blendThumbSplit74` | `src/ai/belief/BayesBelief.ts:30`<br>`src/ai/belief/BayesBelief.ts:851` | — |
| `noInfoPlan74` | `src/ai/forward/ForwardAgent.ts:93`<br>`src/ai/forward/ForwardAgent.ts:867` | — |
| `round74Stats` | `src/ai/belief/BayesBelief.ts:30`<br>`src/ai/belief/BayesBelief.ts:852` | — |

## Round87

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `merlinInnerBlackShield87` | `src/ai/forward/ForwardAgent.ts:1237` | — | `docs/ai/rsi/redblue/gen1.json:17`<br>`docs/ai/rsi/redblue/gen1_meta.json:66` | — | 2 | — | — |
| `merlinInnerBlackShieldRate87` | — | — | — | — | 2 | — | — |
| `merlinInnerBlackShieldScope87` | — | — | — | — | 2 | — | — |
| `merlinInnerBlackShieldTemp87` | — | — | — | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `shield87Decide` | `src/ai/forward/ForwardAgent.ts:119`<br>`src/ai/forward/ForwardAgent.ts:1238` | — |

## Round88

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `merlinEvAssassin88` | — | — | — | — | 2 | — | — |
| `merlinEvScope88` | — | — | — | — | 2 | — | — |
| `merlinEvTemp88` | — | — | — | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `ev88Applies` | `src/ai/forward/ForwardAgent.ts:122`<br>`src/ai/forward/ForwardAgent.ts:1774` | — |
| `ev88Team` | `src/ai/forward/ForwardAgent.ts:122`<br>`src/ai/forward/ForwardAgent.ts:1778` | — |
| `merlinExposure88` | `src/ai/info/core97.ts:41`<br>`src/ai/info/core97.ts:388` | `scripts/merlinEvStudy88.ts:22`<br>`scripts/merlinEvStudy88.ts:62` |

## Round91

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `lookahead91` | — | — | — | — | 2 | — | — |
| `lookahead91Scope` | — | — | — | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `lookahead91LakeTarget` | `src/ai/LakePolicy.ts:35`<br>`src/ai/LakePolicy.ts:297` | — |
| `lookahead91Team` | `src/ai/forward/ForwardAgent.ts:123`<br>`src/ai/forward/ForwardAgent.ts:1014` | — |
| `lookahead91Vote` | `src/ai/forward/ForwardAgent.ts:123`<br>`src/ai/forward/ForwardAgent.ts:1496` | — |

## Round96

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `ownViewRisk96` | — | — | — | — | 2 | — | — |
| `ownViewRiskMode96` | — | — | — | — | 2 | — | — |
| `signal96` | — | — | — | — | 2 | — | — |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `ownViewRiskTeam96` | `src/ai/forward/ForwardAgent.ts:76`<br>`src/ai/forward/ForwardAgent.ts:903`<br>`src/ai/forward/ForwardAgent.ts:1086` | — |
| `signalTeam96` | `src/ai/forward/ForwardAgent.ts:76`<br>`src/ai/forward/ForwardAgent.ts:905`<br>`src/ai/forward/ForwardAgent.ts:1088` | — |

## Round98

| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |
|---|---|---|---|---|---|---|---|
| `engineCopyGuard98` | — | — | — | — | 2 | — | — |
| `engineCopyKeep98` | — | — | — | — | 2 | — | — |
| `overFail98a` | — | — | — | — | 2 | — | — |
| `overFail98b` | — | — | — | — | 2 | — | 是 |
| `overFail98c` | — | — | — | — | 2 | — | 是 |

外部用到的符號（刪檔前每一處都要處理）：

| 符號 | 正式程式 | 研究腳本 |
|---|---|---|
| `engineCopyGuardTeam98` | `src/ai/forward/ForwardAgent.ts:77`<br>`src/ai/forward/ForwardAgent.ts:922`<br>`src/ai/forward/ForwardAgent.ts:1099` | — |
| `loneRedCard98` | `src/ai/HeuristicAgent.ts:12`<br>`src/ai/HeuristicAgent.ts:924`<br>`src/ai/HeuristicAgent.ts:930`<br>`src/arena/knightAgent.ts:17`<br>`src/arena/knightAgent.ts:462` | — |
| `overFailPairCard98` | `src/ai/forward/ForwardAgent.ts:77`<br>`src/ai/forward/ForwardAgent.ts:1395` | — |
| `sampledQuestCard98` | `src/arena/imitation.ts:16`<br>`src/arena/imitation.ts:430`<br>`src/arena/residual.ts:22`<br>`src/arena/residual.ts:576` | — |

