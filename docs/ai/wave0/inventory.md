# Wave 0 候選清單（自動產生，請勿手改）

> 產生自 `421f097b6fa4283b85519b069c643219cec3a967`，由 `scripts/wave0_inventory.py` 產生。**這是候選，不是原始 19／85／33 清單**；不據此刪除任何程式。

## 定義

- **回合檔**：`packages/server/src/ai/**/*Round*.ts`（不含測試）。「讀的鍵」＝去掉註解後以 `.鍵名` 讀到的 AgentTuning 鍵，加上用樣板字串動態組名讀到的鍵（例如 `vote40${…}${role}`）。
- **全關**：讀的鍵在正式預設（`DEFAULT_AGENT_TUNING`）全部是 0／false。「有留用」＝其中至少一個鍵被真人桌、個人騎士、競技場或 RSI 的設定用到。
- **關閉分支**：一行程式裡，預設關的鍵出現在 `if (`、`?`、`&&`、`||`、比較運算旁邊（以行為單位、一行一鍵算一處）。
- **必留候選**：預設關、但真人桌（humanProfile／HumanMimicTiers／tableStrength）、個人騎士（arena knights／knobs／styleKnights／玩家騎士）、競技場（exploiterProfiles／arena）或 RSI 狀態檔用到的鍵。只有研究腳本用到的不算。

## 總數

| 項目 | 數量 |
|---|---|
| AgentTuning 鍵 | 464 |
| 預設關 | 317 |
| 回合檔 | 66 |
| 回合檔：全關、有留用 | 18 |
| 回合檔：全關、無留用 | 12 |
| 回合檔：有開著的鍵 | 36 |
| 關閉分支（位置） | 457（294 個鍵、85 個檔） |
| 必留候選 | 85（真人桌 19、個人騎士 6、競技場 12、RSI 64） |
| 預設關、沒有用 `.鍵名` 讀到 | 21（動態組名：vote40KeyOffL, vote40KeyOffM, vote40KeyOffP, vote40KeyOnL, vote40KeyOnM, vote40KeyOnP…） |

## 對照 Wave 0 的三個數字

- **必留開關**：預設關、而且真人桌／個人騎士／競技場至少一處用到（只有 RSI 狀態檔或研究腳本用到的不算）→ **33 個**。
- **全關回合檔**：回合檔「本回合的鍵」（鍵名帶這個回合編號；沒有帶編號的就算檔內讀的全部鍵）在正式預設全關，不在必留 33 裡，研究腳本也沒用到 → **19 支**。最後一個條件是本清單自己加的假設。
- **關閉分支**：沒有一個自然的定義剛好是 85。以預設關的鍵為條件的程式位置有 457 處，分在 85 個檔；包含 RSI 的必留候選有 85 個。兩個 85 都只是數量相同，對不上「分支」的意思。

### 候選 19 支全關回合檔

| 回合檔 | 本回合的鍵 | 被誰 import（刪檔前要先處理） |
|---|---|---|
| `BlueRound32.ts` | `goodLakeChain`, `goodLakeChainFuture`, `goodOnTeamSuspect`, `goodOnTeamSuspectKey` | `ai/GoodCleanVote.ts`, `ai/LakePolicy.ts` |
| `BlueRound39.ts` | `goodLake39` | `ai/BlueRound41.ts`, `ai/LakePolicy.ts`, `ai/forward/ForwardAgent.ts` |
| `BlueRound40.ts` | `percivalThumbVote40`, `vote40KeyOffL`（動態）, `vote40KeyOffM`（動態）, `vote40KeyOffP`（動態）, `vote40KeyOnL`（動態）, `vote40KeyOnM`（動態）, `vote40KeyOnP`（動態）, `vote40OffL`（動態）, `vote40OffM`（動態）, `vote40OffP`（動態）, `vote40OnL`（動態）, `vote40OnM`（動態）, `vote40OnP`（動態）, `vote40R5OffL`（動態）, `vote40R5OffM`（動態）, `vote40R5OffP`（動態）, `vote40R5OnL`（動態）, `vote40R5OnM`（動態）, `vote40R5OnP`（動態）, `vote40TailL`（動態）, `vote40TailM`（動態）, `vote40TailP`（動態） | `ai/BlueRound33.ts`, `ai/GoodVoteAlt.ts` |
| `BlueRound41.ts` | `goodLake41`, `merlinKeyApprove41` | `ai/LakePolicy.ts`, `ai/forward/ForwardAgent.ts`, `ai/invariants/AuditAgent.ts` |
| `BlueRound47.ts` | `missedOpp47`, `r1SuccessTrust47`, `respectRead47`, `standing47` | `ai/GoodRound5.ts` |
| `RedRound46.ts` | `redLeadOff45` | `ai/HeuristicAgent.ts`, `ai/forward/ForwardAgent.ts` |
| `Round62.ts` | `tailRead62` | `ai/GoodRound5.ts` |
| `Round63.ts` | `innerBlackEvGate63`, `innerBlackEvGate63Mode` | `ai/BlueRound33.ts` |
| `Round70.ts` | `r5Lead70`, `r5Lead70Temper` | `ai/HeuristicAgent.ts` |
| `Round72.ts` | `r2Lead72`, `r2Lead72Temper` | `ai/HeuristicAgent.ts` |
| `Round73.ts` | `assassinNeedTwo73` | `ai/HeuristicAgent.ts`, `ai/assassin/MerlinLeadRead.ts`, `ai/assassin/MerlinVoteRead.ts`, `ai/assassin/VisibleRedProposals.ts` |
| `Round74.ts` | `percivalNoInfo74` | `ai/belief/BayesBelief.ts`, `ai/forward/ForwardAgent.ts` |
| `Round76.ts` | `onTeamR4Key76`, `onTeamR4Open76`, `onTeamR4Prov76`, `onTeamR4Soft76` | `ai/BlueRound33.ts` |
| `Round81.ts` | `mpOwnRead81`, `mpOwnRead81Scope`, `oberonNormalRate81` | `ai/RedVoteCamouflage.ts`, `ai/forward/ForwardAgent.ts` |
| `Round87.ts` | `merlinInnerBlackShield87`, `merlinInnerBlackShieldRate87`, `merlinInnerBlackShieldScope87`, `merlinInnerBlackShieldTemp87` | `ai/forward/ForwardAgent.ts` |
| `Round88.ts` | `merlinEvAssassin88`, `merlinEvScope88`, `merlinEvTemp88` | `ai/forward/ForwardAgent.ts`, `ai/info/core97.ts` |
| `Round91.ts` | `lookahead91`, `lookahead91Scope` | `ai/LakePolicy.ts`, `ai/forward/ForwardAgent.ts` |
| `Round96.ts` | `ownViewRisk96`, `ownViewRiskMode96`, `signal96` | `ai/forward/ForwardAgent.ts` |
| `Round98.ts` | `engineCopyGuard98`, `engineCopyKeep98`, `overFail98a`, `overFail98b`, `overFail98c` | `ai/HeuristicAgent.ts`, `ai/forward/ForwardAgent.ts`, `arena/imitation.ts`, `arena/knightAgent.ts`, `arena/residual.ts` |

### 候選 33 個必留開關

| 鍵 | 用到的地方 | 來源 |
|---|---|---|
| `assassinLakeRead` | 競技場 | `packages/server/src/ai/league/exploiterProfiles.ts:161` |
| `assassinPath61` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `assassinTierSoft86` | RSI、競技場 | `docs/ai/rsi/redblue/gen1.json:11`<br>`docs/ai/rsi/redblue/gen1_meta.json:54`<br>`packages/server/src/ai/league/exploiterProfiles.ts:162` |
| `assassinVoteEps` | 競技場 | `packages/server/src/ai/league/exploiterProfiles.ts:160` |
| `beliefPolicyVotes` | 個人騎士 | `packages/server/src/arena/knightAgent.ts:208` |
| `blueVoteTemper57` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166`<br>`packages/server/src/ai/humanProfile.ts:186` |
| `copyDiscount55` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `copyFreq55b` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57` |
| `copyRepeat55b` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57` |
| `goLike56` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `lakeChain68` | RSI、真人桌 | `docs/ai/rsi/redblue/ibr_catalog.json:1138`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1144`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1148` |
| `merlinCover77` | RSI、個人騎士、競技場 | `docs/ai/rsi/redblue/ibr_catalog.json:761`<br>`docs/ai/rsi/redblue/ibr_catalog.json:766`<br>`docs/ai/rsi/redblue/ibr_final.json:21` |
| `merlinLoyalFree80` | RSI、真人桌 | `docs/ai/rsi/redblue/ibr_catalog.json:776`<br>`docs/ai/rsi/redblue/ibr_catalog.json:782`<br>`docs/ai/rsi/redblue/ibr_catalog.json:786` |
| `merlinOwnRank58` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `merlinTierCover82` | RSI、競技場 | `docs/ai/rsi/redblue/gen1.json:18`<br>`docs/ai/rsi/redblue/gen1_meta.json:69`<br>`docs/ai/rsi/redblue/gen2.json:20` |
| `missionRole56` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `mlBelief90` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `oberonNormalVote` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `oberonR1AlwaysFail64` | 個人騎士、競技場 | `packages/server/src/ai/league/exploiterProfiles.ts:184`<br>`packages/server/src/arena/knights.generated.json:31`<br>`packages/server/src/arena/knights.generated.json:3554` |
| `onTeamVote59` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `r1Ride86` | RSI、競技場 | `docs/ai/rsi/redblue/gen1.json:8`<br>`docs/ai/rsi/redblue/gen1_meta.json:45`<br>`docs/ai/rsi/redblue/gen2.json:9` |
| `r1Split85` | 競技場 | `packages/server/src/ai/league/exploiterProfiles.ts:215` |
| `r2InnerBlack66` | RSI、真人桌 | `docs/ai/rsi/redblue/ibr_catalog.json:928`<br>`docs/ai/rsi/redblue/ibr_catalog.json:938`<br>`docs/ai/rsi/redblue/ibr_catalog.json:943` |
| `redCleanApprove` | RSI、個人騎士、競技場 | `docs/ai/rsi/redblue/ibr_catalog.json:180`<br>`docs/ai/rsi/redblue/ibr_catalog.json:187`<br>`docs/ai/rsi/redblue/ibr_catalog.json:191` |
| `redCleanWhite` | 個人騎士、競技場 | `packages/server/src/ai/league/exploiterProfiles.ts:125`<br>`packages/server/src/ai/league/exploiterProfiles.ts:181`<br>`packages/server/src/arena/knights.generated.json:15838` |
| `redKeyCrowd69` | RSI、真人桌 | `docs/ai/rsi/redblue/ibr_catalog.json:257`<br>`docs/ai/rsi/redblue/ibr_catalog.json:262`<br>`packages/server/src/ai/humanProfile.ts:57` |
| `redR2Lead61` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `redR5Red71` | RSI、真人桌 | `docs/ai/rsi/redblue/ibr_catalog.json:242`<br>`docs/ai/rsi/redblue/ibr_catalog.json:248`<br>`docs/ai/rsi/redblue/ibr_state.json:3604` |
| `redRankOrderR2Fix45` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `redTailWhite84` | RSI、競技場 | `docs/ai/rsi/redblue/ibr_catalog.json:157`<br>`docs/ai/rsi/redblue/ibr_catalog.json:164`<br>`docs/ai/rsi/redblue/ibr_catalog.json:168` |
| `splitMix86` | RSI、競技場 | `docs/ai/rsi/redblue/ibr_catalog.json:447`<br>`docs/ai/rsi/redblue/ibr_catalog.json:453`<br>`packages/server/src/ai/league/exploiterProfiles.ts:216` |
| `thumbBlend74` | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `worldShareBelief` | 個人騎士 | `packages/server/src/arena/knightAgent.ts:206` |

## 表 A：回合檔

| 回合檔 | 分類 | Wave 0 判定 | 讀的鍵（預設） | 留用 | 被誰 import |
|---|---|---|---|---|---|
| `BlueRound32.ts` | 全關、無留用 | 候選 19 | `goodLakeChain`=0, `goodLakeChainFuture`=0, `goodOnTeamSuspect`=0, `goodOnTeamSuspectKey`=0 | — | GoodCleanVote.ts, LakePolicy.ts |
| `BlueRound39.ts` | 全關、無留用 | 候選 19 | `goodLake39`=0, `loyalLakeHolderP42`=0, `loyalLakePair`=0 | — | BlueRound41.ts, LakePolicy.ts, ForwardAgent.ts |
| `BlueRound41.ts` | 全關、無留用 | 候選 19 | `goodLake41`=0, `merlinKeyApprove41`=0, `merlinKeyApprove42`=0 | — | LakePolicy.ts, ForwardAgent.ts, AuditAgent.ts |
| `BlueRound47.ts` | 全關、無留用 | 候選 19 | `missedOpp47`=0, `r1SuccessTrust47`=0, `respectRead47`=0, `standing47`=0 | — | GoodRound5.ts |
| `Round62.ts` | 全關、無留用 | 候選 19 | `tailRead62`=0 | — | GoodRound5.ts |
| `Round63.ts` | 全關、無留用 | 候選 19 | `innerBlackEvGate63`=0, `innerBlackEvGate63Mode`=0 | — | BlueRound33.ts |
| `Round73.ts` | 全關、無留用 | 候選 19 | `assassinNeedTwo73`=0 | — | HeuristicAgent.ts, MerlinLeadRead.ts, MerlinVoteRead.ts, VisibleRedProposals.ts |
| `Round74.ts` | 全關、無留用 | 候選 19 | `percivalNoInfo74`=0 | — | BayesBelief.ts, ForwardAgent.ts |
| `Round88.ts` | 全關、無留用 | 候選 19 | `merlinEvAssassin88`=0, `merlinEvScope88`=0, `merlinEvTemp88`=0 | — | ForwardAgent.ts, core97.ts |
| `Round91.ts` | 全關、無留用 | 候選 19 | `lookahead91`=0, `lookahead91Scope`=0 | — | LakePolicy.ts, ForwardAgent.ts |
| `Round96.ts` | 全關、無留用 | 候選 19 | `ownViewRisk96`=0, `ownViewRiskMode96`=0, `signal96`=0 | — | ForwardAgent.ts |
| `Round98.ts` | 全關、無留用 | 候選 19 | `engineCopyGuard98`=0, `engineCopyKeep98`=0, `overFail98a`=0, `overFail98b`=0, `overFail98c`=0 | — | HeuristicAgent.ts, ForwardAgent.ts, imitation.ts, knightAgent.ts, residual.ts |
| `RedRound46.ts` | 全關、有留用 | 候選 19 | `redLeadOff45`=0 | `redLeadOff45`：RSI | HeuristicAgent.ts, ForwardAgent.ts |
| `RedRound61.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `assassinPath61`=0, `redR2Lead61`=0 | `assassinPath61`：真人桌；`redR2Lead61`：真人桌 | HeuristicAgent.ts, ForwardAgent.ts |
| `Round53.ts` | 全關、有留用 | 本回合的鍵有研究腳本用到 | `exactPick53`=0 | `exactPick53`：腳本 | HeuristicAgent.ts |
| `Round56.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `goLike56`=0, `missionJoint56`=0 | `goLike56`：真人桌、腳本；`missionJoint56`：腳本 | ForwardAgent.ts |
| `Round59.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `onTeamVote59`=0, `onTeamVote59R3`=0 | `onTeamVote59`：真人桌 | BlueRound33.ts |
| `Round64.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `merlinForcedThumbGate64`=0, `merlinForecast64`=0, `oberonR1AlwaysFail64`=0 | `oberonR1AlwaysFail64`：個人騎士、競技場 | Round58.ts, ForwardAgent.ts |
| `Round66.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `r2InnerBlack66`=0, `r2InnerBlack66Mix`=0, `r2InnerBlack66Roles`=0 | `r2InnerBlack66`：RSI、真人桌；`r2InnerBlack66Mix`：RSI | ForwardAgent.ts |
| `Round68.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `lakeChain68`=0, `lakeChain68Good`=0, `lakeChain68Mix`=0, `lakeChain68Roles`=0, `lakeChain68Scope`=0 | `lakeChain68`：RSI、真人桌 | LakePolicy.ts, BayesBelief.ts |
| `Round71.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `assassinSight71`=0, `redR5Red71`=0, `redR5Red71Scope`=0 | `assassinSight71`：腳本；`redR5Red71`：RSI、真人桌 | HeuristicAgent.ts, ForwardAgent.ts |
| `Round76.ts` | 全關、有留用 | 候選 19 | `onTeamR4Key76`=0, `onTeamR4Open76`=0, `onTeamR4Prov76`=0, `onTeamR4Soft76`=0, `onTeamVote59`=0 | `onTeamVote59`：真人桌 | BlueRound33.ts |
| `Round77.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `merlinCover77`=0, `merlinCoverScope77`=0 | `merlinCover77`：RSI、個人騎士、競技場 | BayesBelief.ts, ForwardAgent.ts |
| `Round80.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `merlinLoyalFree80`=0, `merlinLoyalFreeScope80`=0 | `merlinLoyalFree80`：RSI、真人桌 | Round82.ts, Round83.ts, Round88.ts, ForwardAgent.ts |
| `Round81.ts` | 全關、有留用 | 候選 19 | `mpOwnRead81`=0, `mpOwnRead81Scope`=0, `oberonNormalRate81`=0, `oberonNormalVote`=false | `oberonNormalVote`：真人桌 | RedVoteCamouflage.ts, ForwardAgent.ts |
| `Round82.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `merlinLakeMix82`=0, `merlinTierCover82`=0, `merlinTierCoverScope82`=0 | `merlinLakeMix82`：RSI；`merlinTierCover82`：RSI、競技場 | LakePolicy.ts, ForwardAgent.ts |
| `Round86.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `assassinTierSoft86`=0, `r1Ride86`=0, `splitMix86`=0 | `assassinTierSoft86`：RSI、競技場；`r1Ride86`：RSI、競技場；`splitMix86`：RSI、競技場 | HeuristicAgent.ts, Round85.ts, ForwardAgent.ts |
| `Round87.ts` | 全關、有留用 | 候選 19 | `merlinInnerBlackShield87`=0, `merlinInnerBlackShieldRate87`=0, `merlinInnerBlackShieldScope87`=0, `merlinInnerBlackShieldTemp87`=0 | `merlinInnerBlackShield87`：RSI | ForwardAgent.ts |
| `Round89.ts` | 全關、有留用 | 本回合的鍵有研究腳本用到 | `worldDM89`=0, `worldDM89Scope`=0 | `worldDM89`：腳本；`worldDM89Scope`：腳本 | BayesBelief.ts |
| `Round90.ts` | 全關、有留用 | 本回合的鍵在必留 33 | `mlAssassin90`=0, `mlBelief90`=0, `mlBelief90Scope`=0 | `mlAssassin90`：腳本；`mlBelief90`：真人桌、腳本；`mlBelief90Scope`：腳本 | HeuristicAgent.ts, BayesBelief.ts |
| `BlueRound30.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `goodLakeEntropy`=0, `goodVouchFollowUp`=true, `loyalR2Reuse`=0, `merlinR2Public`=false | `loyalR2Reuse`：RSI | LakePolicy.ts, ForwardAgent.ts |
| `BlueRound33.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `goodBayesBad`=0.8, `goodBayesBadKey`=0.7, `goodBayesFsReuse`=0, `goodBayesGood`=0.7, `goodBayesGoodKey`=0.9, `goodBayesR4Kept`=1, `goodBayesR4Mix`=false, `goodBayesVote`=3… | — | MerlinLoyalStyle.ts, Round80.ts, Round87.ts, ForwardAgent.ts |
| `BlueRound34.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `loyalFlowPick`=2 | — | BlueRound33.ts, ForwardAgent.ts |
| `BlueRound35.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `loyalFlowPick`=2 | — | ForwardAgent.ts |
| `BlueRound37.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `loyalR2View`=6, `loyalR2ViewKeep`=0, `loyalSetPick`=0, `percivalThumbSure`=0 | `loyalSetPick`：RSI | Round58.ts, Round77.ts, Round80.ts, Round88.ts, ForwardAgent.ts |
| `BlueRound38.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `goodEarlyVote`=0, `goodFourthWhite`=0, `goodLakeHuman`=0, `goodOnTeamState`=0, `goodReuseWhite`=1, `merlinOwnWhite`=0, `ownView`=0.3, `ownViewRounds`=0… | — | BlueRound33.ts, LakePolicy.ts, Round51.ts, RsiRedBlueR3.ts, ForwardAgent.ts |
| `BlueRound39Percival.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `percivalCarry39`=3, `percivalRead39`=2 | — | BlueRound40.ts, BlueRound41.ts, LakePolicy.ts, Round74.ts, BayesBelief.ts, ForwardAgent.ts… |
| `BlueRound40.ts` | 有開著的鍵 | 候選 19 | `percivalRead39`=2, `percivalThumbVote40`=0, `vote40KeyOffL`=0（動態）, `vote40KeyOffM`=0（動態）, `vote40KeyOffP`=0（動態）, `vote40KeyOnL`=0（動態）, `vote40KeyOnM`=0（動態）, `vote40KeyOnP`=0（動態）… | — | BlueRound33.ts, GoodVoteAlt.ts |
| `BlueRound43.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `loyalFresh43`=1285, `loyalFresh43Tau`=0 | — | ForwardAgent.ts |
| `BlueRound49.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `earlyWhite49`=0.5, `earlyWhite49Mix`=0, `r1ReuseRate49`=0 | `r1ReuseRate49`：RSI | GoodVoteAlt.ts, ForwardAgent.ts |
| `GoodRound5.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `goodCleanLead`=1, `goodCleanLeadR4Fix47`=0, `goodCleanLeadR4Fix49`=0, `lakePlanLead47`=0, `percivalCleanNoThumbs`=false, `percivalCleanNoThumbsEarly`=false, `r1ReadPrior`=true | — | ForwardAgent.ts |
| `RedRound2.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `mordredHideR1`=true, `redCleanApprove`=0, `redHideEarly`=0, `redHideR1`=1, `redHideR1Who`=1, `redHideReuse`=0 | `redCleanApprove`：RSI、個人騎士、競技場；`redHideEarly`：RSI | ForwardAgent.ts |
| `RedRound25.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `oberonBiteReject`=0, `oberonMatchPoint`=true, `redMatchPointApprove`=0, `redReuseExact`=0, `redVouchConsistent`=true | — | Issue238Exp.ts, ForwardAgent.ts |
| `RedRound27.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `goodCleanVote`=0.3, `goodKeyVote`=0.3, `redHideHuman`=true, `redHideR4Solo`=1, `redHumanVote`=0, `redMatchPointApprove`=0 | `redHumanVote`：RSI | ForwardAgent.ts |
| `RedRound29.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `mordredSoloApprove`=1, `redLakeHuman`=0, `redMatchPointFail`=true, `redStackHide`=false, `redTailVote`=0 | `redStackHide`：RSI | GoodCleanVote.ts, LakePolicy.ts, ForwardAgent.ts |
| `RedRound4.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `redCleanLook`=true, `redCleanLookBot`=false, `redDivisionVote`=0, `redFavoriteMate`=0, `redStackRatio`=0.8, `redTwoLines`=false | — | ForwardAgent.ts |
| `Round50.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `redLakeDisguise50`=0.5 | — | HeuristicAgent.ts, LakePolicy.ts, Viewpoint53.ts, BayesBelief.ts, ConsensusLayer.ts |
| `Round51.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `lakeUntainted51`=0, `leaderOppVote51`=1, `leaderOppVote51Delta`=0.05, `leaderOppVote51DeltaOut`=0, `leaderOppVoteRed51`=0 | `lakeUntainted51`：RSI | BlueRound33.ts, LakePolicy.ts, ForwardAgent.ts |
| `Round52.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `goodCleanLead`=1, `tailClean52`=2 | — | ForwardAgent.ts |
| `Round54.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `failedReuse54`=0, `merlinKnownRed54`=7 | — | MerlinLoyalStyle.ts, ForwardAgent.ts |
| `Round58.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `merlinForcedThumbGate64`=0, `merlinForecast64`=0, `merlinOwnRank58`=0, `merlinPublicThumb58`=0.7, `merlinPublicThumbScope58`=0 | `merlinOwnRank58`：真人桌 | MerlinLoyalStyle.ts |
| `Round65.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `redCrowdWhite65`=0, `redStackRate65`=0.5 | `redCrowdWhite65`：RSI | RedRound4.ts, Round67.ts, ForwardAgent.ts |
| `Round67.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `redEarlyBlack67`=0.89, `redEarlyBlack67Scope`=0 | — | ForwardAgent.ts |
| `Round69.ts` | 有開著的鍵 | 本回合的鍵在必留 33 | `goodKeyVote`=0.3, `redKeyCrowd69`=0, `redKeyCrowd69Tau`=0 | `redKeyCrowd69`：RSI、真人桌 | ForwardAgent.ts |
| `Round70.ts` | 有開著的鍵 | 候選 19 | `blueVoteTemper57`=0, `r5Lead70`=0, `r5Lead70Temper`=0, `viewpoint53`=3, `viewpointPow53`=0.5 | `blueVoteTemper57`：真人桌 | HeuristicAgent.ts |
| `Round72.ts` | 有開著的鍵 | 候選 19 | `beliefLeadRecursive`=1, `blueVoteTemper57`=0, `r2Lead72`=0, `r2Lead72Temper`=0, `viewpoint53`=3, `viewpointPow53`=0.5 | `blueVoteTemper57`：真人桌 | HeuristicAgent.ts |
| `Round75.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `assassinWorldLine75`=1, `assassinWorldLineOwn75`=0 | — | HeuristicAgent.ts, Round88.ts, ForwardAgent.ts |
| `Round78.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `r4KeyFail78`=0, `r4KeyFail78Roles`=0, `redPairAlways78`=0, `redPairOne78`=4, `redPairOne78Who`=0 | `redPairOne78Who`：RSI | ForwardAgent.ts |
| `Round83.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `merlinGatedThumb83`=1, `merlinGatedThumbA83`=0, `merlinGatedThumbB83`=0, `merlinGatedThumbLake83`=0, `merlinGatedThumbScope83`=0 | — | Round88.ts, ForwardAgent.ts, checks.ts, knightSources.ts, sources.ts |
| `Round84.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `earlyGo84`=0.3, `earlyGoNear84`=0, `earlyGoOn84`=0, `earlyGoScope84`=0, `goodBayesGoodKey`=0.9, `goodKeyVote`=0.3, `innerBlackBar84`=0, `redSixWhite84`=1… | `earlyGoOn84`：RSI；`innerBlackBar84`：RSI；`redTailWhite84`：RSI、競技場 | BlueRound33.ts, ForwardAgent.ts |
| `Round85.ts` | 有開著的鍵 | 本回合的鍵在必留 33 | `failTest85`=0, `failTest85Scope`=0, `goodVouchFollowUp`=true, `r1Split85`=0, `r1Split85Scope`=0 | `r1Split85`：競技場 | ForwardAgent.ts |
| `Round92.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `branch92`=0, `branch92Rule`=0, `infoCont92`=0, `infoScope92`=0, `infoValue92`=0.3, `redPlan92`=1, `tablePlan92`=0 | — | LakePolicy.ts, ForwardAgent.ts, core97.ts |
| `Round93.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `exactCopy93`=0.6, `exactCopyRoles93`=0, `ironBite93`=0, `redSpread93`=0.95 | — | Round94.ts, Round95.ts, Round96.ts, Round97.ts, Round98.ts, RsiRedBlue.ts… |
| `Round94.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `knightRideGuard94`=1, `merlinCK97`=0（動態）, `merlinCover77`=0（動態）, `merlinCoverRate`=1（動態）, `merlinCoverScope77`=0（動態）, `merlinDoomedAvoid`=0（動態）, `merlinDoomedAvoidMix`=0（動態）, `merlinDoomedPublic`=0（動態）… | `merlinCK97`：RSI；`merlinCover77`：RSI、個人騎士、競技場；`merlinInnerBlackShield87`：RSI；`merlinLakeLoyal`：RSI；`merlinLakeMix82`：RSI；`merlinLoyalFree80`：RSI、真人桌；`merlinOwnRank58`：真人桌；`merlinPivotalRB`：RSI；`merlinReuseSkip`：RSI；`merlinSecondOrderRB`：RSI；`merlinTierCover82`：RSI、競技場；`merlinVoteCover`：RSI；`merlinWithinLoyalRB`：RSI；`percivalLoyalStyle`：RSI；`percivalWithinLoyalRB`：RSI；`redBreak94`：RSI | ForwardAgent.ts, knightAgent.ts |
| `Round95.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `knightCopyAny95`=1, `knightExactCopy95`=1, `neiHeiConsistency95`=0 | — | ForwardAgent.ts, knightAgent.ts |
| `Round97.ts` | 有開著的鍵 | 本回合的鍵有開著的 | `entropyAlpha97`=1.19, `entropyAlphaVotes97`=-5.69, `entropyBeta97`=-0.343, `entropyCascade97`=0, `entropyCore97`=0, `entropyDirty97`=-0.8, `entropyGamma97`=0, `entropyKappa97`=1.8… | `merlinCK97`：RSI；`roleCK97`：RSI | ConsensusTeam.ts, ForwardAgent.ts |

## 表 B：關閉分支

| 位置 | 鍵 | 程式 |
|---|---|---|
| `packages/server/src/ai/HeuristicAgent.ts:2750` | `assassinDerivability50` | `const deriv50 = this.tuning.assassinDerivability50 ?? 0;` |
| `packages/server/src/ai/HeuristicAgent.ts:2851` | `assassinFailReuse86` | `failReuse: (this.tuning.assassinFailReuse86 ?? 0) > 0,` |
| `packages/server/src/ai/HeuristicAgent.ts:2898` | `assassinFailReuse86` | `failReuse: (this.tuning.assassinFailReuse86 ?? 0) > 0,` |
| `packages/server/src/ai/HeuristicAgent.ts:2718` | `assassinLakeRead` | `const lakeWeight = this.tuning.assassinLakeRead ?? 0;` |
| `packages/server/src/ai/HeuristicAgent.ts:2914` | `assassinLakeRead` | `const lakeWeight = this.tuning.assassinLakeRead ?? 0;` |
| `packages/server/src/ai/HeuristicAgent.ts:2753` | `assassinLeadReadBot` | `const leadOpts = this.tuning.assassinLeadReadBot ? { botTables: this.tuning.beliefBotTables ?? 0 } : {};` |
| `packages/server/src/ai/Round73.ts:41` | `assassinNeedTwo73` | `const bits = tuning.assassinNeedTwo73 ?? 0;` |
| `packages/server/src/ai/explain.ts:808` | `assassinNeedTwo73` | `const evidence = visibleRedEvidence(obs, candidates, tuning.assassinIgnoreDoomed, (tuning.assassinReuseRead ?? 0) >= 1, ((tuning.assassinNee` |
| `packages/server/src/ai/invariants/AuditAgent.ts:139` | `assassinNeedTwo73` | `rec.assassinNeedTwo73 = this.base.tuning.assassinNeedTwo73 ?? 0;` |
| `packages/server/src/ai/invariants/checks.ts:622` | `assassinNeedTwo73` | `const needTwoRead = ((rec.assassinNeedTwo73 ?? 0) & 1) !== 0 && obs.allEvilRoles !== undefined;` |
| `packages/server/src/ai/RedRound61.ts:96` | `assassinPath61` | `if ((tuning.assassinPath61 ?? 0) <= 0) return null;` |
| `packages/server/src/ai/Round71.ts:42` | `assassinSight71` | `const parts = tuning.assassinSight71 ?? 0;` |
| `packages/server/src/ai/HeuristicAgent.ts:2768` | `assassinTailRead45` | `const tailMode = this.tuning.assassinTailRead45 ?? 0;` |
| `packages/server/src/ai/HeuristicAgent.ts:2919` | `assassinTierSoft86` | `if ((this.tuning.assassinTierSoft86 ?? 0) > 0 && goodPlayers.length < allGood.length) {` |
| `packages/server/src/ai/Round86.ts:56` | `assassinTierSoft86` | `const lr = tuning.assassinTierSoft86 ?? 0;` |
| `packages/server/src/ai/HeuristicAgent.ts:2738` | `assassinVoteEps` | `const eps = this.tuning.assassinVoteEps ?? 0;` |
| `packages/server/src/ai/Round75.ts:65` | `assassinWorldLineOwn75` | `const own = tuning.assassinWorldLineOwn75 ?? 0;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:427` | `bayesThumbRoles` | `const opts = { strictMerlin: tuning.percivalThumbLogic === true, thumbRoles: tuning.bayesThumbRoles === true, botTables: tuning.beliefBotTab` |
| `packages/server/src/ai/belief/BayesBelief.ts:1442` | `bayesThumbRoles` | `thumbRoles: t.bayesThumbRoles === true,` |
| `packages/server/src/ai/belief/BayesBelief.ts:1454` | `beliefBiteCell` | `biteCell: t.beliefBiteCell ?? 0,` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:270` | `beliefBotMissionNext` | `: { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, botMissionNext: tuning.beliefBotMissionNext ` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:312` | `beliefBotMissionNext` | `: { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, botMissionNext: tuning.beliefBotMissionNext ` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:379` | `beliefBotMissionNext` | `const pubOpts = { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, botMissionNext: tuning.beliefB` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:427` | `beliefBotMissionNext` | `const opts = { strictMerlin: tuning.percivalThumbLogic === true, thumbRoles: tuning.bayesThumbRoles === true, botTables: tuning.beliefBotTab` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:433` | `beliefBotMissionNext` | `const pub = bayesTeamClean(publicView, team, { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, b` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:467` | `beliefBotMissionNext` | `const p = bayesTeamClean(publicView, team, { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, bot` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:60` | `beliefBotMissionNext` | `: { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, botMissionNext: tuning.beliefBotMissionNext ` |
| `packages/server/src/ai/belief/BayesBelief.ts:1450` | `beliefBotMissionNext` | `botMissionNext: t.beliefBotMissionNext === true,` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:270` | `beliefBotTablesNext` | `: { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, botMissionNext: tuning.beliefBotMissionNext ` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:312` | `beliefBotTablesNext` | `: { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, botMissionNext: tuning.beliefBotMissionNext ` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:379` | `beliefBotTablesNext` | `const pubOpts = { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, botMissionNext: tuning.beliefB` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:427` | `beliefBotTablesNext` | `const opts = { strictMerlin: tuning.percivalThumbLogic === true, thumbRoles: tuning.bayesThumbRoles === true, botTables: tuning.beliefBotTab` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:433` | `beliefBotTablesNext` | `const pub = bayesTeamClean(publicView, team, { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, b` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:467` | `beliefBotTablesNext` | `const p = bayesTeamClean(publicView, team, { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, bot` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:60` | `beliefBotTablesNext` | `: { botTables: tuning.beliefBotTables ?? 0, botTablesNext: tuning.beliefBotTablesNext === true, botMissionNext: tuning.beliefBotMissionNext ` |
| `packages/server/src/ai/belief/BayesBelief.ts:1449` | `beliefBotTablesNext` | `botTablesNext: t.beliefBotTablesNext === true,` |
| `packages/server/src/ai/belief/BayesBelief.ts:1404` | `beliefConventionTremble` | `const eps = t.beliefConventionTremble ?? 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1474` | `beliefLakeCal40` | `...((t.beliefLakeCal40 ?? 0) > 0 && t.beliefLakeCal40 !== 1 ? { lakeCal: t.beliefLakeCal40 } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:1475` | `beliefLakeIso41` | `...((t.beliefLakeIso41 ?? 0) > 0 ? { lakeIso: true } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:1476` | `beliefLakePick45` | `...((t.beliefLakePick45 ?? 0) > 0 ? { lakePick: t.beliefLakePick45 } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:1466` | `beliefLeadTemper` | `...leadTemperOf(t.beliefLeadTemper ?? 0),` |
| `packages/server/src/ai/belief/BayesBelief.ts:1472` | `beliefPendingProposal` | `...(t.beliefPendingProposal === true ? { pendingProposal: true } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:1473` | `beliefPendingProposal` | `...(t.beliefPendingProposal === true && (t.beliefPendingSkip43 ?? 0) > 0 ? { pendingSkip: t.beliefPendingSkip43 } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:1473` | `beliefPendingSkip43` | `...(t.beliefPendingProposal === true && (t.beliefPendingSkip43 ?? 0) > 0 ? { pendingSkip: t.beliefPendingSkip43 } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:1458` | `beliefPolicyVotes` | `policyVotes: t.beliefPolicyVotes === true,` |
| `packages/server/src/ai/belief/BayesBelief.ts:1403` | `beliefRecalib` | `const r = RECALIB_48[t.beliefRecalib ?? 0];` |
| `packages/server/src/ai/belief/BayesBelief.ts:1462` | `beliefRecursive` | `...((t.beliefRecursive ?? 0) > 0 ? { recursive: t.beliefRecursive, recursiveLevel0: bayesOptionsOf({ ...t, beliefRecursive: 0, beliefLeadRec` |
| `packages/server/src/ai/belief/BayesBelief.ts:1463` | `beliefRecursive` | `...((t.beliefRecursive ?? 0) <= 0 && (t.beliefLeadRecursive ?? 0) > 0` |
| `packages/server/src/ai/belief/BayesBelief.ts:1462` | `beliefRecursiveNoLead` | `...((t.beliefRecursive ?? 0) > 0 ? { recursive: t.beliefRecursive, recursiveLevel0: bayesOptionsOf({ ...t, beliefRecursive: 0, beliefLeadRec` |
| `packages/server/src/ai/belief/BayesBelief.ts:1457` | `beliefStrongParts` | `...((t.beliefStrongParts ?? 0) > 0 ? { strongParts: t.beliefStrongParts } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:1469` | `beliefThumbNoStain` | `...(t.beliefThumbNoStain === true && !((t.percivalRead39 ?? 0) > 0) ? { thumbNoStain: true } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:1489` | `biteRead96` | `...((t.biteRead96 ?? 0) > 0 ? { biteRead96: t.biteRead96 } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:795` | `biteRead96` | `const blendKey = `${(opts.blueVoteTemper ?? 0) > 0 ? `bvt${opts.blueVoteTemper}\|` : ''}${(opts.copyWeight55 ?? 1) !== 1 ? `cd${opts.copyWeig` |
| `packages/server/src/ai/belief/BayesBelief.ts:961` | `biteRead96` | `const bt96 = blueSeat ? Math.max(0, opts.biteRead96 ?? 0) : 0;` |
| `packages/server/src/ai/info/read97.ts:17` | `biteRead96` | `biteRead96: (t.biteRead96 ?? 0) > 0 ? t.biteRead96 : READ97.biteRead96,` |
| `packages/server/src/ai/Round70.ts:47` | `blueVoteTemper57` | `if ((mode & 2) !== 0) out.blueVoteTemper57 = (tuning.r5Lead70Temper ?? 0) > 0 ? tuning.r5Lead70Temper : 0.2;` |
| `packages/server/src/ai/Round72.ts:52` | `blueVoteTemper57` | `if ((mode & 2) !== 0) out.blueVoteTemper57 = (tuning.r2Lead72Temper ?? 0) > 0 ? tuning.r2Lead72Temper : 0.2;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1481` | `blueVoteTemper57` | `...((t.blueVoteTemper57 ?? 0) > 0 && (t.blueVoteTemper57 ?? 0) < 1 ? { blueVoteTemper: t.blueVoteTemper57 } : {}),` |
| `packages/server/src/ai/RsiRedBlueR3.ts:145` | `bottomTierGuardRB` | `const pBad = t.bottomTierGuardRB ?? 0;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:227` | `bottomTierGuardRB` | `if ((t.bottomTierGuardRB ?? 0) > 0 && bad && (bad[1] === 1) === (card === 'fail') && hashR3(`bc\|${key}`) < (t.bottomTierGuardRB ?? 0)) {` |
| `packages/server/src/ai/Realism91.ts:90` | `branch91` | `const dBranch = tuning.branch91 ?? 0;` |
| `packages/server/src/ai/Round92.ts:124` | `branch92` | `const tau = tuning.branch92 ?? 0;` |
| `packages/server/src/ai/Round92.ts:186` | `branch92Rule` | `const sign = tau !== 0 ? branchSign(tuning.branch92Rule ?? 0, obs) : 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1480` | `copyDiscount55` | `...((t.copyDiscount55 ?? 0) > 0 ? { copyWeight55: 1 - Math.min(1, t.copyDiscount55 ?? 0) } : {}),` |
| `packages/server/src/ai/info/read97.ts:18` | `copyDiscount55` | `copyDiscount55: (t.copyDiscount55 ?? 0) > 0 ? t.copyDiscount55 : READ97.copyDiscount55,` |
| `packages/server/src/ai/belief/BayesBelief.ts:1483` | `copyFreq55b` | `...((t.copyFreq55b ?? 0) > 0 ? { copyFreq55b: true } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:795` | `copyFreq55b` | `const blendKey = `${(opts.blueVoteTemper ?? 0) > 0 ? `bvt${opts.blueVoteTemper}\|` : ''}${(opts.copyWeight55 ?? 1) !== 1 ? `cd${opts.copyWeig` |
| `packages/server/src/ai/belief/BayesBelief.ts:948` | `copyFreq55b` | `const copyFreq = blueSeat && opts.copyFreq55b === true;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1482` | `copyRepeat55b` | `...((t.copyRepeat55b ?? 0) > 0 ? { copyRepeatWeight55b: 1 - Math.min(1, t.copyRepeat55b ?? 0) } : {}),` |
| `packages/server/src/ai/Round84.ts:161` | `earlyGoNear84` | `const nu = (tuning.earlyGoNear84 ?? 0) \|\| NEAR_DEFAULT;` |
| `packages/server/src/ai/Round84.ts:149` | `earlyGoOn84` | `const tau = on ? (tuning.earlyGoOn84 ?? 0) : (tuning.earlyGo84 ?? 0);` |
| `packages/server/src/ai/Round84.ts:151` | `earlyGoScope84` | `const scope = tuning.earlyGoScope84 ?? 0;` |
| `packages/server/src/ai/Round84.ts:177` | `earlyGoScope84` | `if (((tuning.earlyGoScope84 ?? 0) & 4) !== 0 && (obs.currentRound ?? 1) !== 3) return null;` |
| `packages/server/src/ai/Round84.ts:178` | `earlyGoScope84` | `if (obs.myRole === 'percival' && ((tuning.earlyGoScope84 ?? 0) & 2) !== 0) return null;` |
| `packages/server/src/ai/BlueRound49.ts:69` | `earlyWhite49Mix` | `if ((tuning.earlyWhite49Mix ?? 0) > 0` |
| `packages/server/src/ai/Round98.ts:146` | `engineCopyGuard98` | `const delta = tuning.engineCopyGuard98 ?? 0;` |
| `packages/server/src/ai/Round98.ts:157` | `engineCopyKeep98` | `const keep = tuning.engineCopyKeep98 ?? 0;` |
| `packages/server/src/ai/Round97.ts:68` | `entropyCascade97` | `cascade: (entropyMode97(t) & 16) !== 0 ? t.entropyCascade97 ?? 0 : 0,` |
| `packages/server/src/ai/Round97.ts:55` | `entropyCore97` | `return Math.max(0, Math.floor(t.entropyCore97 ?? 0));` |
| `packages/server/src/ai/forward/ForwardAgent.ts:848` | `entropyCore97` | `if ((this.baseline.tuning.entropyCore97 ?? 0) > 0) {` |
| `packages/server/src/ai/forward/ForwardAgent.ts:854` | `entropyCore97` | `} else if (a.type === 'assassinate' && ((this.baseline.tuning.entropyCore97 ?? 0) & 8) !== 0) {` |
| `packages/server/src/ai/info/read97.ts:14` | `entropyCore97` | `if ((Math.floor(t.entropyCore97 ?? 0) & 1) === 0) return t;` |
| `packages/server/src/ai/Round97.ts:66` | `entropyGamma97` | `gamma: t.entropyGamma97 ?? 0,` |
| `packages/server/src/ai/LakePolicy.ts:514` | `evilLakeClaimAlwaysGood` | `if (tuning.evilLakeClaimAlwaysGood) return 'good';` |
| `packages/server/src/ai/Round93.ts:233` | `exactCopyRoles93` | `const rb = (tuning.exactCopyRoles93 ?? 0) \|\| 7;` |
| `packages/server/src/ai/Round53.ts:78` | `exactPick53` | `const mode = tuning.exactPick53 ?? 0;` |
| `packages/server/src/ai/Round53.ts:87` | `exactPick53` | `const weighting: CleanWeighting = tuning.exactPick53 === 1 ? 'posterior' : 'uniform';` |
| `packages/server/src/ai/Round85.ts:136` | `failTest85` | `if (!((tuning.failTest85 ?? 0) > 0) \|\| obs.myTeam !== 'good' \|\| obs.publicLoyalView === true) return false;` |
| `packages/server/src/ai/Round85.ts:158` | `failTest85` | `const lambda = tuning.failTest85 ?? 0;` |
| `packages/server/src/ai/Round85.ts:138` | `failTest85Scope` | `const scope = tuning.failTest85Scope ?? 0;` |
| `packages/server/src/ai/Round54.ts:78` | `failedReuse54` | `const mode = tuning.failedReuse54 ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:998` | `failedReuse54` | `if ((this.baseline.tuning.failedReuse54 ?? 0) > 0) {` |
| `packages/server/src/ai/Round56.ts:110` | `goLike56` | `const bits = tuning.goLike56 ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:885` | `goLike56` | `const alt = this.decide(goLike56Obs(obs, ((this.baseline.tuning.goLike56 ?? 0) & 16) !== 0));` |
| `packages/server/src/ai/BlueRound33.ts:133` | `goodBayesFsReuse` | `const fsBar = tuning.goodBayesFsReuse ?? 0;` |
| `packages/server/src/ai/BlueRound33.ts:87` | `goodBayesR4Mix` | `const r4Mix = tuning.goodBayesR4Mix === true && mode >= 3 && failsRequiredNow(obs) >= 2;` |
| `packages/server/src/ai/GoodRound5.ts:56` | `goodCleanLeadR4Fix47` | `const need = (tuning.goodCleanLeadR4Fix47 ?? 0) > 0 ? failsRequired47(obs) : 1;` |
| `packages/server/src/ai/GoodRound5.ts:58` | `goodCleanLeadR4Fix49` | `const floorEps = (tuning.goodCleanLeadR4Fix49 ?? 0) > 0 && failsRequired47(obs) > 1 ? tuning.goodCleanLeadR4Fix49 : 0;` |
| `packages/server/src/ai/GoodCleanVote.ts:46` | `goodCleanVoteLoyalOnly` | `const percival = obs.myRole === 'percival' && !tuning.goodCleanVoteLoyalOnly;` |
| `packages/server/src/ai/GoodCleanVote.ts:45` | `goodCleanVotePercivalOnly` | `const loyal = obs.myRole === 'loyal' && !tuning.goodCleanVotePercivalOnly;` |
| `packages/server/src/ai/BlueRound38.ts:223` | `goodEarlyVote` | `if (!((tuning.goodEarlyVote ?? 0) > 0) \|\| obs.gamePhase !== 'team_vote' \|\| obs.myRole !== 'loyal' \|\| obs.myTeam !== 'good' \|\| obs.publicLoya` |
| `packages/server/src/ai/BlueRound38.ts:174` | `goodFourthWhite` | `if (!((tuning.goodFourthWhite ?? 0) > 0) \|\| (obs.failCount ?? 0) !== 3 \|\| (obs.currentRound ?? 1) !== 3) return false;` |
| `packages/server/src/ai/GoodCleanVote.ts:112` | `goodKeyVoteHalf` | `if (!((tuning.goodKeyVoteHalf ?? 0) > 0)) return false;` |
| `packages/server/src/ai/GoodCleanVote.ts:127` | `goodKeyVoteHalf` | `const tau = goodKeyVoteHalfNow(tuning, obs) ? tuning.goodKeyVoteHalf : tuning.goodKeyVote ?? 0;` |
| `packages/server/src/ai/BlueRound39.ts:118` | `goodLake39` | `return (tuning.goodLake39 ?? 0) > 0 && (obs.seatTeam ?? obs.myTeam) === 'good';` |
| `packages/server/src/ai/BlueRound39.ts:123` | `goodLake39` | `const bits = tuning.goodLake39 ?? 0;` |
| `packages/server/src/ai/BlueRound41.ts:118` | `goodLake41` | `const bits = tuning.goodLake41 ?? 0;` |
| `packages/server/src/ai/BlueRound41.ts:35` | `goodLake41` | `return ((tuning.goodLake41 ?? 0) & 3) !== 0 && (obs.seatTeam ?? obs.myTeam) === 'good';` |
| `packages/server/src/ai/BlueRound41.ts:43` | `goodLake41` | `const m = (tuning.goodLake41 ?? 0) & 3;` |
| `packages/server/src/ai/BlueRound32.ts:175` | `goodLakeChain` | `const spec = lakeChainSpec(tuning.goodLakeChain ?? 0, lakesLeft(obs));` |
| `packages/server/src/ai/BlueRound32.ts:185` | `goodLakeChain` | `if (!((tuning.goodLakeChain ?? 0) > 0) \|\| obs.myTeam !== 'good' \|\| candidates.length === 0) return null;` |
| `packages/server/src/ai/BlueRound32.ts:178` | `goodLakeChainFuture` | `const w = (tuning.goodLakeChainFuture ?? 0) > 0 ? tuning.goodLakeChainFuture : 1;` |
| `packages/server/src/ai/BlueRound30.ts:177` | `goodLakeEntropy` | `const mode = tuning.goodLakeEntropy ?? 0;` |
| `packages/server/src/ai/BlueRound38.ts:284` | `goodLakeHuman` | `if ((tuning.goodLakeHuman ?? 0) > 0) {` |
| `packages/server/src/ai/LakePolicy.ts:318` | `goodLakeHuman` | `const pick = pickGoodLakeTargetInfoMax(obs, humanPool, undefined, tuning.goodLakeTieSpread \|\| (tuning.goodLakeHuman ?? 0) > 0 ? Math.random ` |
| `packages/server/src/ai/LakePolicy.ts:318` | `goodLakeTieSpread` | `const pick = pickGoodLakeTargetInfoMax(obs, humanPool, undefined, tuning.goodLakeTieSpread \|\| (tuning.goodLakeHuman ?? 0) > 0 ? Math.random ` |
| `packages/server/src/ai/GoodLeadConsistent.ts:38` | `goodLeadConsistent` | `return (tuning.goodLeadConsistent ?? 0) >= 1 && obs.myTeam === 'good';` |
| `packages/server/src/ai/GoodLeadConsistent.ts:71` | `goodLeadConsistent` | `if ((tuning.goodLeadConsistent ?? 0) < 1 \|\| action.type !== 'team_select' \|\| !goodLeader(obs)) return action;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:2467` | `goodLeaderWorldPick` | `const worldPick = decisionType === 'team_select' && this.baseline.tuning.goodLeaderWorldPick > 0` |
| `packages/server/src/ai/forward/ForwardAgent.ts:3656` | `goodLeaderWorldPick` | `if (!(tuning.goodLeaderWorldPick > 0) \|\| obs.myTeam !== 'good' \|\| (obs.currentRound ?? 1) < 3) return null;` |
| `packages/server/src/ai/BlueRound38.ts:132` | `goodOnTeamState` | `const mode = tuning.goodOnTeamState ?? 0;` |
| `packages/server/src/ai/BlueRound32.ts:212` | `goodOnTeamSuspect` | `const t = key ? tuning.goodOnTeamSuspectKey ?? 0 : tuning.goodOnTeamSuspect ?? 0;` |
| `packages/server/src/ai/BlueRound32.ts:212` | `goodOnTeamSuspectKey` | `const t = key ? tuning.goodOnTeamSuspectKey ?? 0 : tuning.goodOnTeamSuspect ?? 0;` |
| `packages/server/src/ai/GoodCleanVote.ts:27` | `goodR4TwoFail` | `const m = tuning.goodR4TwoFail ?? 0;` |
| `packages/server/src/ai/BlueRound33.ts:146` | `goodR4White` | `if ((tuning.goodR4White ?? 0) > 0 && failsRequiredNow(obs) >= 2) {` |
| `packages/server/src/ai/BlueRound33.ts:148` | `goodR4White` | `if (below2 !== null && below2 >= (tuning.goodR4White ?? 0)) return { vote: true, reason: 'r4' };` |
| `packages/server/src/ai/BlueRound33.ts:151` | `goodR5NoWhite` | `if (tuning.goodR5NoWhite === true && (obs.currentRound ?? 1) === 5) return { vote: false, reason: 'offDefault' };` |
| `packages/server/src/ai/GoodCleanVote.ts:99` | `goodTailCleanR3` | `const tau = tuning.goodTailCleanR3 ?? 0;` |
| `packages/server/src/ai/GoodCleanVote.ts:70` | `goodTailVoteLoyalOnly` | `if (percival && tuning.goodTailVoteLoyalOnly) return null;` |
| `packages/server/src/ai/GoodCleanVote.ts:73` | `goodTailVotePercival` | `?? (percival && (tuning.goodTailVotePercival ?? 0) > 0 && (tuning.goodTailVote ?? 0) > 0 ? tuning.goodTailVotePercival : tuning.goodTailVote` |
| `packages/server/src/ai/GoodVoteAlt.ts:74` | `goodVoteAlt` | `const lambda = tuning.goodVoteAlt ?? 0;` |
| `packages/server/src/ai/GoodVoteAlt.ts:78` | `goodVoteAltLast` | `if (tuning.goodVoteAltLast === true && (obs.failCount ?? 0) !== 3) return false;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:155` | `humanBlueVoteRB` | `const p = t.humanBlueVoteRB ?? 0;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:156` | `humanBlueVoteRolesRB` | `const roles = (t.humanBlueVoteRolesRB ?? 0) \|\| 3;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:231` | `humanRedCardRB` | `const p = t.humanRedCardRB ?? 0;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:164` | `humanRedVoteRB` | `const p = t.humanRedVoteRB ?? 0;` |
| `packages/server/src/ai/Round92.ts:123` | `infoCont92` | `const mu = tuning.infoCont92 ?? 0;` |
| `packages/server/src/ai/Round92.ts:127` | `infoScope92` | `const scope = tuning.infoScope92 ?? 0;` |
| `packages/server/src/ai/Round84.ts:175` | `innerBlackBar84` | `const bar = tuning.innerBlackBar84 ?? 0;` |
| `packages/server/src/ai/Round63.ts:87` | `innerBlackEvGate63` | `const scale = tuning.innerBlackEvGate63 ?? 0;` |
| `packages/server/src/ai/BlueRound33.ts:110` | `innerBlackEvGate63Mode` | `if (!ev63.reject \|\| (((tuning.innerBlackEvGate63Mode ?? 0) & 1) !== 0 && !(1 - below >= bad))) return { vote: true, reason: 'onDefault' };` |
| `packages/server/src/ai/Round63.ts:94` | `innerBlackEvGate63Mode` | `const mode = tuning.innerBlackEvGate63Mode ?? 0;` |
| `packages/server/src/ai/Realism91.ts:89` | `ironBite91` | `const dBite = tuning.ironBite91 ?? 0;` |
| `packages/server/src/ai/Round93.ts:129` | `ironBite93` | `const bits = tuning.ironBite93 ?? 0;` |
| `packages/server/src/ai/Issue238Exp.ts:128` | `issue238Ai01` | `const tau = tuning.issue238Ai01 ?? 0;` |
| `packages/server/src/ai/Issue238Exp.ts:170` | `issue238Ai02` | `const lambda = tuning.issue238Ai02 ?? 0;` |
| `packages/server/src/ai/Issue238Exp.ts:234` | `issue238Ai03` | `const lambda = tuning.issue238Ai03 ?? 0;` |
| `packages/server/src/ai/Issue238Exp.ts:317` | `issue238Ai04` | `const bits = tuning.issue238Ai04 ?? 0;` |
| `packages/server/src/ai/Issue238Exp.ts:356` | `issue238Ai04` | `if (((tuning.issue238Ai04 ?? 0) & 1) === 0 \|\| vote \|\| obs.gamePhase !== 'team_vote') return vote;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1195` | `issue238Ai04` | `if (d.action.type === 'team_vote' && !d.action.vote && ((this.baseline.tuning.issue238Ai04 ?? 0) & 1) !== 0) {` |
| `packages/server/src/ai/Round68.ts:59` | `lakeChain68` | `const w = tuning.lakeChain68 ?? 0;` |
| `packages/server/src/ai/Round68.ts:60` | `lakeChain68Good` | `const g = tuning.lakeChain68Good ?? 0;` |
| `packages/server/src/ai/Round68.ts:70` | `lakeChain68Mix` | `const mix = tuning.lakeChain68Mix ?? 0;` |
| `packages/server/src/ai/Round68.ts:63` | `lakeChain68Roles` | `const roles = (tuning.lakeChain68Roles ?? 0) \|\| 3;` |
| `packages/server/src/ai/Round68.ts:66` | `lakeChain68Scope` | `const scope = (tuning.lakeChain68Scope ?? 0) \|\| 1;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1479` | `lakePickSuspicion50` | `...((t.lakePickSuspicion50 ?? 0) > 0 ? { lakeSusp50: t.lakePickSuspicion50 } : {}),` |
| `packages/server/src/ai/GoodRound5.ts:59` | `lakePlanLead47` | `const plan = (tuning.lakePlanLead47 ?? 0) > 0 && lakeAfterThisRound(obs) && currentLakeHolder(obs) === me;` |
| `packages/server/src/ai/Round51.ts:108` | `lakeUntainted51` | `const w = tuning.lakeUntainted51 ?? 0;` |
| `packages/server/src/ai/Round51.ts:65` | `leaderOppVote51DeltaOut` | `const deltaOut = (tuning.leaderOppVote51DeltaOut ?? 0) > 0 ? (tuning.leaderOppVote51DeltaOut as number) : delta;` |
| `packages/server/src/ai/Round51.ts:87` | `leaderOppVoteRed51` | `const q = tuning.leaderOppVoteRed51 ?? 0;` |
| `packages/server/src/ai/Round91.ts:51` | `lookahead91` | `const m = t.lookahead91 ?? 0;` |
| `packages/server/src/ai/Round91.ts:53` | `lookahead91Scope` | `const rawScope = t.lookahead91Scope ?? 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1484` | `loyalCopyCap63` | `...((t.loyalCopyCap63 ?? 0) > 0 ? { copyCap63: t.loyalCopyCap63 } : {}),` |
| `packages/server/src/ai/BlueRound43.ts:71` | `loyalFresh43Tau` | `const tau = (tuning.loyalFresh43Tau ?? 0) > 0 ? tuning.loyalFresh43Tau : 0.5;` |
| `packages/server/src/ai/BlueRound39.ts:232` | `loyalLakeHolderP42` | `const tau = tuning.loyalLakeHolderP42 ?? 0;` |
| `packages/server/src/ai/BlueRound39.ts:198` | `loyalLakePair` | `if (!((tuning.loyalLakePair ?? 0) & 1) \|\| (obs.seatTeam ?? obs.myTeam) !== 'good' \|\| obs.gamePhase !== 'team_select') return null;` |
| `packages/server/src/ai/BlueRound39.ts:209` | `loyalLakePair` | `if ((tuning.loyalLakePair ?? 0) & 4) return last.targetId;` |
| `packages/server/src/ai/BlueRound39.ts:221` | `loyalLakePair` | `const bits = tuning.loyalLakePair ?? 0;` |
| `packages/server/src/ai/RsiRedBlue.ts:103` | `loyalMimicMerlinRB` | `const q = tuning.loyalMimicMerlinRB ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1250` | `loyalMimicMerlinRB` | `if (d.action.type === 'team_vote' && d.action.vote && (this.baseline.tuning.loyalMimicMerlinRB ?? 0) > 0` |
| `packages/server/src/ai/BlueRound33.ts:279` | `loyalR1Spread` | `const mode = tuning.loyalR1Spread ?? 0;` |
| `packages/server/src/ai/BlueRound30.ts:103` | `loyalR2Reuse` | `if (tuning.merlinR2Public !== true \|\| !((tuning.loyalR2Reuse ?? 0) > 0)) return action;` |
| `packages/server/src/ai/BlueRound30.ts:63` | `loyalR2Reuse` | `const lambda = tuning.loyalR2Reuse ?? 0;` |
| `packages/server/src/ai/BlueRound37.ts:76` | `loyalR2ViewKeep` | `const gamma = tuning.loyalR2ViewKeep ?? 0;` |
| `packages/server/src/ai/Realism91.ts:208` | `loyalReuse91` | `const rho = tuning.loyalReuse91 ?? 0;` |
| `packages/server/src/ai/BlueRound37.ts:145` | `loyalSetPick` | `const lambda = tuning.loyalSetPick ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1207` | `loyalSetPick` | `if (d0.action.type !== 'team_select' \|\| !((this.baseline.tuning.loyalSetPick ?? 0) > 0)) return d0;` |
| `packages/server/src/ai/GoodVoteAlt.ts:152` | `loyalTailWhiteLambda` | `const lambda = (tuning.loyalTailWhiteLambda ?? 0) > 0 ? tuning.loyalTailWhiteLambda : 1;` |
| `packages/server/src/ai/Round97.ts:112` | `merlinCK97` | `const ck = (tuning.merlinCK97 ?? 0) > 0 && obs.myRole === 'merlin';` |
| `packages/server/src/ai/Round97.ts:215` | `merlinCK97` | `const g0 = tuning.merlinCK97 ?? 0;` |
| `packages/server/src/ai/Round77.ts:44` | `merlinCover77` | `const q = tuning.merlinCover77 ?? 0;` |
| `packages/server/src/ai/Round77.ts:74` | `merlinCover77` | `const q = tuning.merlinCover77 ?? 0;` |
| `packages/server/src/ai/Round77.ts:38` | `merlinCoverScope77` | `const bits = (tuning.merlinCoverScope77 ?? 0) & 3;` |
| `packages/server/src/ai/Round77.ts:52` | `merlinCoverScope77` | `if (((tuning.merlinCoverScope77 ?? 0) & 8) !== 0) {` |
| `packages/server/src/ai/Round77.ts:65` | `merlinCoverScope77` | `if (((tuning.merlinCoverScope77 ?? 0) & 4) !== 0 && team.filter((id) => obs.knownEvils.includes(id)).length >= 2) return false;` |
| `packages/server/src/ai/Round77.ts:76` | `merlinCoverScope77` | `const bits = ((tuning.merlinCoverScope77 ?? 0) & 3) \|\| 3;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:300` | `merlinDoomedAvoid` | `const r = tuning.merlinDoomedAvoid ?? 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1335` | `merlinDoomedAvoidMix` | `const q = t.merlinDoomedAvoidMix ?? 0;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:251` | `merlinDoomedPublic` | `if ((tuning.merlinDoomedPublic ?? 0) <= 0 \|\| obs.myRole !== 'merlin') return null;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:252` | `merlinDoomedPublic` | `const mode = tuning.merlinDoomedPublic ?? 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1333` | `merlinDoomedPublic` | `const m = t.merlinDoomedPublic ?? 0;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:259` | `merlinDoomedPublicHalf` | `if (tuning.merlinDoomedPublicHalf) {` |
| `packages/server/src/ai/belief/BayesBelief.ts:1338` | `merlinDoomedPublicHalf` | `if (m >= 3) return { merlinEarlyStrict: true, merlinEarlyMix: t.merlinDoomedPublicHalf === true ? 0.5 : 0, merlinEarlyMixRound: m === 3 ? 1 ` |
| `packages/server/src/ai/belief/BayesBelief.ts:1339` | `merlinDoomedPublicHalf` | `if (t.merlinDoomedPublicHalf === true) return { merlinEarlyStrict: true, merlinEarlyMix: 0.5 };` |
| `packages/server/src/ai/Round88.ts:202` | `merlinEvAssassin88` | `return (tuning.merlinEvAssassin88 ?? 0) > 0 && ev88InScope(tuning, obs);` |
| `packages/server/src/ai/Round88.ts:224` | `merlinEvAssassin88` | `const lambda = tuning.merlinEvAssassin88 ?? 0;` |
| `packages/server/src/ai/Round88.ts:188` | `merlinEvScope88` | `const raw = tuning.merlinEvScope88 ?? 0;` |
| `packages/server/src/ai/Round88.ts:225` | `merlinEvScope88` | `const raw = tuning.merlinEvScope88 ?? 0;` |
| `packages/server/src/ai/Round88.ts:289` | `merlinEvTemp88` | `const tau = tuning.merlinEvTemp88 ?? 0;` |
| `packages/server/src/ai/Round58.ts:122` | `merlinForcedThumbGate64` | `const theta = tuning.merlinForcedThumbGate64 ?? 0;` |
| `packages/server/src/ai/Round64.ts:162` | `merlinForcedThumbGate64` | `return (tuning.merlinForecast64 ?? 0) > 0 \|\| (tuning.merlinForcedThumbGate64 ?? 0) > 0;` |
| `packages/server/src/ai/Round58.ts:120` | `merlinForecast64` | `const forecastOn = (tuning.merlinForecast64 ?? 0) > 0 && ctx.forecast !== undefined;` |
| `packages/server/src/ai/Round58.ts:140` | `merlinForecast64` | `if (((tuning.merlinForecast64 ?? 0) & 4) !== 0) pick = temperedPick64(obs, pub, floor, allowed) ?? pick;` |
| `packages/server/src/ai/Round64.ts:125` | `merlinForecast64` | `const mode = tuning.merlinForecast64 ?? 0;` |
| `packages/server/src/ai/Round64.ts:162` | `merlinForecast64` | `return (tuning.merlinForecast64 ?? 0) > 0 \|\| (tuning.merlinForcedThumbGate64 ?? 0) > 0;` |
| `packages/server/src/ai/Round83.ts:67` | `merlinGatedThumbA83` | `const a = tuning.merlinGatedThumbA83 ?? 0;` |
| `packages/server/src/ai/Round83.ts:68` | `merlinGatedThumbB83` | `const b = tuning.merlinGatedThumbB83 ?? 0;` |
| `packages/server/src/ai/Round83.ts:69` | `merlinGatedThumbLake83` | `const lake = tuning.merlinGatedThumbLake83 ?? 0;` |
| `packages/server/src/ai/Round83.ts:190` | `merlinGatedThumbScope83` | `const bits = tuning.merlinGatedThumbScope83 ?? 0;` |
| `packages/server/src/ai/Round87.ts:42` | `merlinInnerBlackShield87` | `tau: tuning.merlinInnerBlackShield87 ?? 0,` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1237` | `merlinInnerBlackShield87` | `&& (this.baseline.tuning.merlinInnerBlackShield87 ?? 0) > 0) {` |
| `packages/server/src/ai/Round87.ts:40` | `merlinInnerBlackShieldRate87` | `const rate = tuning.merlinInnerBlackShieldRate87 ?? 0;` |
| `packages/server/src/ai/Round87.ts:45` | `merlinInnerBlackShieldScope87` | `scope: tuning.merlinInnerBlackShieldScope87 ?? 0,` |
| `packages/server/src/ai/Round87.ts:43` | `merlinInnerBlackShieldTemp87` | `temp: tuning.merlinInnerBlackShieldTemp87 ?? 0,` |
| `packages/server/src/ai/BlueRound41.ts:191` | `merlinKeyApprove41` | `const q = tuning.merlinKeyApprove41 ?? 0;` |
| `packages/server/src/ai/BlueRound41.ts:201` | `merlinKeyApprove42` | `const cond = tuning.merlinKeyApprove42 ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1599` | `merlinKeyApprove42` | `const keyAlone = keyApprove && ((this.baseline.tuning.merlinKeyApprove42 ?? 0) & 8) !== 0;` |
| `packages/server/src/ai/LakePolicy.ts:259` | `merlinLakeLoyal` | `if ((tuning.merlinLakeLoyal \|\| merlinLakeMix82Now(tuning, obs)) && obs.myRole === 'merlin') {` |
| `packages/server/src/ai/Round82.ts:98` | `merlinLakeMix82` | `const q = tuning.merlinLakeMix82 ?? 0;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:393` | `merlinLoyalCover` | `const c = tuning.merlinLoyalCover ?? 0;` |
| `packages/server/src/ai/Round80.ts:124` | `merlinLoyalFree80` | `const r = tuning.merlinLoyalFree80 ?? 0;` |
| `packages/server/src/ai/Round80.ts:38` | `merlinLoyalFree80` | `if (!((tuning.merlinLoyalFree80 ?? 0) > 0) \|\| obs.myRole !== 'merlin' \|\| obs.gamePhase !== 'team_select') return false;` |
| `packages/server/src/ai/Round80.ts:121` | `merlinLoyalFreeScope80` | `const bits = tuning.merlinLoyalFreeScope80 ?? 0;` |
| `packages/server/src/ai/Round80.ts:39` | `merlinLoyalFreeScope80` | `const bits = tuning.merlinLoyalFreeScope80 ?? 0;` |
| `packages/server/src/ai/Round58.ts:112` | `merlinOwnRank58` | `if (!ctx.ownClean \|\| (tuning.merlinOwnRank58 ?? 0) <= 0) return ok[0].team;` |
| `packages/server/src/ai/Round58.ts:35` | `merlinOwnRank58` | `return (tuning.merlinOwnRank58 ?? 0) > 0 \|\| publicThumb58FallbackOn(tuning, obs);` |
| `packages/server/src/ai/Round58.ts:88` | `merlinOwnRank58` | `const r = Math.min((tuning.merlinPublicThumb58 ?? 0) > 0 ? tuning.merlinPublicThumb58 : tuning.merlinOwnRank58 ?? 0, 1);` |
| `packages/server/src/ai/BlueRound38.ts:207` | `merlinOwnWhite` | `const theta = tuning.merlinOwnWhite ?? 0;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:106` | `merlinPivotalRB` | `const theta = t.merlinPivotalRB ?? 0;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:74` | `merlinPublicPipeline` | `const v = tuning.merlinPublicPipeline ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1739` | `merlinPublicPipeline` | `if ((this.baseline.tuning.merlinPublicPipeline ?? 0) >= 2 && merlinPublicPipelineOn(this.baseline.tuning, obs)) {` |
| `packages/server/src/ai/Round58.ts:41` | `merlinPublicThumbScope58` | `const scope = tuning.merlinPublicThumbScope58 ?? 0;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:272` | `merlinPublicTieBreak` | `const zoneWeight = tuning.merlinPublicTieBreak === true ? 0 : 0.05;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:314` | `merlinPublicTieBreak` | `const zoneWeight = tuning.merlinPublicTieBreak === true ? 0 : 0.05;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:62` | `merlinPublicTieBreak` | `const zoneWeight = tuning.merlinPublicTieBreak === true ? 0 : 0.05;` |
| `packages/server/src/ai/BlueRound30.ts:103` | `merlinR2Public` | `if (tuning.merlinR2Public !== true \|\| !((tuning.loyalR2Reuse ?? 0) > 0)) return action;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:192` | `merlinReuseNoEarly` | `if (!later && tuning.merlinReuseNoEarly === true) return null;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:354` | `merlinReusePublic` | `if (!tuning.merlinReusePublic) return true;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:340` | `merlinReuseSkip` | `const s = tuning.merlinReuseSkip ?? 0;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:127` | `merlinSecondOrderRB` | `const k2 = t.merlinSecondOrderRB ?? 0;` |
| `packages/server/src/ai/Round82.ts:39` | `merlinTierCover82` | `if (!((tuning.merlinTierCover82 ?? 0) > 0) \|\| obs.myRole !== 'merlin' \|\| obs.gamePhase !== 'team_select') return false;` |
| `packages/server/src/ai/Round82.ts:69` | `merlinTierCover82` | `const q = tuning.merlinTierCover82 ?? 0;` |
| `packages/server/src/ai/Round82.ts:40` | `merlinTierCoverScope82` | `const bits = tuning.merlinTierCoverScope82 ?? 0;` |
| `packages/server/src/ai/Round82.ts:71` | `merlinTierCoverScope82` | `const bits = tuning.merlinTierCoverScope82 ?? 0;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:458` | `merlinVoteCover` | `const q = tuning.merlinVoteCover ?? 0;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:116` | `merlinWithinLoyalRB` | `const eps = obs.myRole === 'merlin' ? (t.merlinWithinLoyalRB ?? 0) : obs.myRole === 'percival' ? (t.percivalWithinLoyalRB ?? 0) : 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1446` | `merlinZoneSignal` | `zoneMerlin: t.merlinZoneSignal === true,` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1821` | `merlinZoneSignal` | `if (this.baseline.tuning.merlinZoneSignal && obs.myRole === 'merlin' && d.action.type === 'team_select'` |
| `packages/server/src/ai/BlueRound47.ts:104` | `missedOpp47` | `if ((tuning.missedOpp47 ?? 0) > 0) a += tuning.missedOpp47 * W47.missed * x.missed;` |
| `packages/server/src/ai/BlueRound47.ts:96` | `missedOpp47` | `const on = (tuning.missedOpp47 ?? 0) > 0 \|\| (tuning.standing47 ?? 0) > 0 \|\| (tuning.respectRead47 ?? 0) > 0 \|\| (tuning.r1SuccessTrust47 ?? 0` |
| `packages/server/src/ai/Round56.ts:44` | `missionJoint56` | `const k = tuning.missionJoint56 ?? 0;` |
| `packages/server/src/ai/Round56.ts:82` | `missionJoint56` | `const kappa = Math.min(1, tuning.missionJoint56 ?? 0);` |
| `packages/server/src/ai/belief/BayesBelief.ts:1485` | `missionRole56` | `...((t.missionRole56 ?? 0) > 0 ? { missionRole56: true } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:795` | `missionRole56` | `const blendKey = `${(opts.blueVoteTemper ?? 0) > 0 ? `bvt${opts.blueVoteTemper}\|` : ''}${(opts.copyWeight55 ?? 1) !== 1 ? `cd${opts.copyWeig` |
| `packages/server/src/ai/belief/BayesBelief.ts:952` | `missionRole56` | `const mr56 = blueSeat && opts.missionRole56 === true && obs.allPlayerIds.length === 10;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1486` | `missionScore68` | `...((t.missionScore68 ?? 0) > 0 ? { missionScore68: t.missionScore68 } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:795` | `missionScore68` | `const blendKey = `${(opts.blueVoteTemper ?? 0) > 0 ? `bvt${opts.blueVoteTemper}\|` : ''}${(opts.copyWeight55 ?? 1) !== 1 ? `cd${opts.copyWeig` |
| `packages/server/src/ai/belief/BayesBelief.ts:954` | `missionScore68` | `const ms68 = blueSeat && obs.allPlayerIds.length === 10 ? opts.missionScore68 ?? 0 : 0;` |
| `packages/server/src/ai/Round90.ts:168` | `mlAssassin90` | `const m = t.mlAssassin90 ?? 0;` |
| `packages/server/src/ai/Round90.ts:69` | `mlBelief90` | `const m = t.mlBelief90 ?? 0;` |
| `packages/server/src/ai/Round90.ts:71` | `mlBelief90Scope` | `const s = t.mlBelief90Scope ?? 0;` |
| `packages/server/src/ai/Round81.ts:42` | `mpOwnRead81` | `if ((tuning.mpOwnRead81 ?? 0) <= 0 \|\| obs.gamePhase !== 'team_vote' \|\| obs.myTeam !== 'evil') return false;` |
| `packages/server/src/ai/Round81.ts:76` | `mpOwnRead81` | `if (p >= (tuning.mpOwnRead81 ?? 0)) { round81Stats.mpWhite++; return true; }` |
| `packages/server/src/ai/Round81.ts:45` | `mpOwnRead81Scope` | `const scope = tuning.mpOwnRead81Scope ?? 0;` |
| `packages/server/src/ai/Round81.ts:77` | `mpOwnRead81Scope` | `if (((tuning.mpOwnRead81Scope ?? 0) & 4) !== 0) { round81Stats.mpBlack++; return false; }` |
| `packages/server/src/ai/Round95.ts:62` | `neiHeiConsistency95` | `if (!((tuning.neiHeiConsistency95 ?? 0) > 0) \|\| camp(obs) !== 'good' \|\| obs.publicLoyalView === true) return false;` |
| `packages/server/src/ai/Round95.ts:76` | `neiHeiConsistency95` | `const delta = tuning.neiHeiConsistency95 ?? 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1488` | `neiHeiRead95` | `...((t.neiHeiRead95 ?? 0) > 0 ? { neiHeiRead95: t.neiHeiRead95, ...(t.neiHeiRounds95 === 3 ? { neiHeiRounds95: 3 } : {}) } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:795` | `neiHeiRead95` | `const blendKey = `${(opts.blueVoteTemper ?? 0) > 0 ? `bvt${opts.blueVoteTemper}\|` : ''}${(opts.copyWeight55 ?? 1) !== 1 ? `cd${opts.copyWeig` |
| `packages/server/src/ai/belief/BayesBelief.ts:958` | `neiHeiRead95` | `const nh95 = blueSeat ? Math.max(0, opts.neiHeiRead95 ?? 0) : 0;` |
| `packages/server/src/ai/info/read97.ts:19` | `neiHeiRead95` | `neiHeiRead95: (t.neiHeiRead95 ?? 0) > 0 ? t.neiHeiRead95 : READ97.neiHeiRead95,` |
| `packages/server/src/ai/belief/BayesBelief.ts:1490` | `neiHeiRepeat98` | `...((t.neiHeiRepeat98 ?? 0) > 0 ? { neiHeiRepeat98: t.neiHeiRepeat98 } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:795` | `neiHeiRepeat98` | `const blendKey = `${(opts.blueVoteTemper ?? 0) > 0 ? `bvt${opts.blueVoteTemper}\|` : ''}${(opts.copyWeight55 ?? 1) !== 1 ? `cd${opts.copyWeig` |
| `packages/server/src/ai/belief/BayesBelief.ts:963` | `neiHeiRepeat98` | `const nr98 = blueSeat ? Math.max(0, opts.neiHeiRepeat98 ?? 0) : 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1488` | `neiHeiRounds95` | `...((t.neiHeiRead95 ?? 0) > 0 ? { neiHeiRead95: t.neiHeiRead95, ...(t.neiHeiRounds95 === 3 ? { neiHeiRounds95: 3 } : {}) } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:795` | `neiHeiRounds95` | `const blendKey = `${(opts.blueVoteTemper ?? 0) > 0 ? `bvt${opts.blueVoteTemper}\|` : ''}${(opts.copyWeight55 ?? 1) !== 1 ? `cd${opts.copyWeig` |
| `packages/server/src/ai/belief/BayesBelief.ts:959` | `neiHeiRounds95` | `const nh95r3 = nh95 > 0 && opts.neiHeiRounds95 === 3;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:186` | `noWhiteBeforeLeadRB` | `const pw = t.noWhiteBeforeLeadRB ?? 0;` |
| `packages/server/src/ai/RedRound25.ts:88` | `oberonBiteReject` | `const mode = tuning.oberonBiteReject ?? 0;` |
| `packages/server/src/ai/LakePolicy.ts:694` | `oberonLakeSeeksTeammates` | `const oberonSeeks = tuning.oberonLakeSeeksTeammates && active.oberonTarget === DEFAULT_EVIL_LAKE_HUMAN_OPTIONS.oberonTarget;` |
| `packages/server/src/ai/Round81.ts:87` | `oberonNormalRate81` | `const q = tuning.oberonNormalRate81 ?? 0;` |
| `packages/server/src/ai/Round81.ts:86` | `oberonNormalVote` | `if (!tuning.oberonNormalVote) return false;` |
| `packages/server/src/ai/Round64.ts:169` | `oberonR1AlwaysFail64` | `if ((tuning.oberonR1AlwaysFail64 ?? 0) <= 0 \|\| obs.gamePhase !== 'quest_vote' \|\| obs.myRole !== 'oberon') return null;` |
| `packages/server/src/ai/Round76.ts:37` | `onTeamR4Key76` | `return (tuning.onTeamR4Key76 ?? 0) > 0 \|\| (tuning.onTeamR4Open76 ?? 0) > 0 \|\| (tuning.onTeamR4Soft76 ?? 0) > 0 \|\| (tuning.onTeamR4Prov76 ?? ` |
| `packages/server/src/ai/Round76.ts:48` | `onTeamR4Key76` | `const literal = (tuning.onTeamVote59 ?? 0) > 0 \|\| (key ? (tuning.onTeamR4Key76 ?? 0) : (tuning.onTeamR4Open76 ?? 0)) > 0;` |
| `packages/server/src/ai/Round76.ts:60` | `onTeamR4Key76` | `const own = key ? (tuning.onTeamR4Key76 ?? 0) : (tuning.onTeamR4Open76 ?? 0);` |
| `packages/server/src/ai/Round76.ts:37` | `onTeamR4Open76` | `return (tuning.onTeamR4Key76 ?? 0) > 0 \|\| (tuning.onTeamR4Open76 ?? 0) > 0 \|\| (tuning.onTeamR4Soft76 ?? 0) > 0 \|\| (tuning.onTeamR4Prov76 ?? ` |
| `packages/server/src/ai/Round76.ts:48` | `onTeamR4Open76` | `const literal = (tuning.onTeamVote59 ?? 0) > 0 \|\| (key ? (tuning.onTeamR4Key76 ?? 0) : (tuning.onTeamR4Open76 ?? 0)) > 0;` |
| `packages/server/src/ai/Round76.ts:60` | `onTeamR4Open76` | `const own = key ? (tuning.onTeamR4Key76 ?? 0) : (tuning.onTeamR4Open76 ?? 0);` |
| `packages/server/src/ai/Round76.ts:37` | `onTeamR4Prov76` | `return (tuning.onTeamR4Key76 ?? 0) > 0 \|\| (tuning.onTeamR4Open76 ?? 0) > 0 \|\| (tuning.onTeamR4Soft76 ?? 0) > 0 \|\| (tuning.onTeamR4Prov76 ?? ` |
| `packages/server/src/ai/Round76.ts:45` | `onTeamR4Prov76` | `if (!((tuning.onTeamR4Prov76 ?? 0) > 0) \|\| obs.publicLoyalView === true) return req;` |
| `packages/server/src/ai/Round76.ts:37` | `onTeamR4Soft76` | `return (tuning.onTeamR4Key76 ?? 0) > 0 \|\| (tuning.onTeamR4Open76 ?? 0) > 0 \|\| (tuning.onTeamR4Soft76 ?? 0) > 0 \|\| (tuning.onTeamR4Prov76 ?? ` |
| `packages/server/src/ai/Round76.ts:63` | `onTeamR4Soft76` | `const w = tuning.onTeamR4Soft76 ?? 0;` |
| `packages/server/src/ai/Round59.ts:25` | `onTeamVote59` | `const t4 = tuning.onTeamVote59 ?? 0;` |
| `packages/server/src/ai/Round76.ts:48` | `onTeamVote59` | `const literal = (tuning.onTeamVote59 ?? 0) > 0 \|\| (key ? (tuning.onTeamR4Key76 ?? 0) : (tuning.onTeamR4Open76 ?? 0)) > 0;` |
| `packages/server/src/ai/Round76.ts:61` | `onTeamVote59` | `const theta = own > 0 ? own : (tuning.onTeamVote59 ?? 0);` |
| `packages/server/src/ai/Round59.ts:29` | `onTeamVote59R3` | `const t3 = tuning.onTeamVote59R3 ?? 0;` |
| `packages/server/src/ai/Round98.ts:54` | `overFail98a` | `const mask = tuning.overFail98a ?? 0;` |
| `packages/server/src/ai/Round98.ts:84` | `overFail98b` | `if (!((tuning.overFail98b ?? 0) > 0)) return null;` |
| `packages/server/src/ai/Round98.ts:122` | `overFail98c` | `const lambda = tuning.overFail98c ?? 0;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:266` | `ownViewKeep` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:308` | `ownViewKeep` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:364` | `ownViewKeep` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:56` | `ownViewKeep` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/belief/BayesBelief.ts:1467` | `ownViewKeep` | `...((t.ownView ?? 0) > 0 \|\| (t.ownViewKeep ?? 0) > 0 ? { ownView: { sigma: t.ownView ?? 0, keep: t.ownViewKeep ?? 0, scope: Math.max(1, t.ow` |
| `packages/server/src/ai/Round96.ts:74` | `ownViewRisk96` | `const kappa = tuning.ownViewRisk96 ?? 0;` |
| `packages/server/src/ai/Round96.ts:75` | `ownViewRiskMode96` | `const mode = tuning.ownViewRiskMode96 ?? 0;` |
| `packages/server/src/ai/BlueRound38.ts:39` | `ownViewRounds` | `return ownViewStrength(obs, Math.max(1, tuning.ownViewScope ?? 0), tuning.ownViewRounds ?? 0) > 0;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:266` | `ownViewRounds` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:308` | `ownViewRounds` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:364` | `ownViewRounds` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:56` | `ownViewRounds` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/belief/BayesBelief.ts:1467` | `ownViewRounds` | `...((t.ownView ?? 0) > 0 \|\| (t.ownViewKeep ?? 0) > 0 ? { ownView: { sigma: t.ownView ?? 0, keep: t.ownViewKeep ?? 0, scope: Math.max(1, t.ow` |
| `packages/server/src/ai/BlueRound38.ts:39` | `ownViewScope` | `return ownViewStrength(obs, Math.max(1, tuning.ownViewScope ?? 0), tuning.ownViewRounds ?? 0) > 0;` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:266` | `ownViewScope` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:308` | `ownViewScope` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:364` | `ownViewScope` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:56` | `ownViewScope` | `const ownView = (tuning.ownView ?? 0) > 0 && (tuning.ownViewScope ?? 0) >= 3 ? { ownView: { sigma: tuning.ownView ?? 0, keep: tuning.ownView` |
| `packages/server/src/ai/belief/BayesBelief.ts:1467` | `ownViewScope` | `...((t.ownView ?? 0) > 0 \|\| (t.ownViewKeep ?? 0) > 0 ? { ownView: { sigma: t.ownView ?? 0, keep: t.ownViewKeep ?? 0, scope: Math.max(1, t.ow` |
| `packages/server/src/ai/GoodRound5.ts:49` | `percivalCleanNoThumbs` | `const noThumbs = tuning.percivalCleanNoThumbs === true \|\| (tuning.percivalCleanNoThumbsEarly === true && round <= 2);` |
| `packages/server/src/ai/GoodRound5.ts:49` | `percivalCleanNoThumbsEarly` | `const noThumbs = tuning.percivalCleanNoThumbs === true \|\| (tuning.percivalCleanNoThumbsEarly === true && round <= 2);` |
| `packages/server/src/ai/LakePolicy.ts:147` | `percivalLakeGuard39` | `if ((tuning.percivalLakeGuard39 ?? 0) > 0 && obs.myRole === 'percival' && (obs.seatTeam ?? obs.myTeam) === 'good') {` |
| `packages/server/src/ai/BlueRound38.ts:277` | `percivalLakeNoMorgana` | `if (tuning.percivalLakeNoMorgana === true && obs.myRole === 'percival' && (obs.knownWizards ?? []).length === 2) {` |
| `packages/server/src/ai/MerlinLoyalStyle.ts:421` | `percivalLoyalStyle` | `if (!tuning.percivalLoyalStyle \|\| action.type !== 'team_select' \|\| obs.myRole !== 'percival' \|\| thumbs.length !== 2) {` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1703` | `percivalLoyalStyle` | `if (this.baseline.tuning.percivalLoyalStyle && obs.myRole === 'percival' && d.action.type === 'team_select') {` |
| `packages/server/src/ai/BlueRound38.ts:191` | `percivalMerlinWhite` | `const theta = tuning.percivalMerlinWhite ?? 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1452` | `percivalMorganaR1` | `morganaR1: t.percivalMorganaR1 === true,` |
| `packages/server/src/ai/Round74.ts:34` | `percivalNoInfo74` | `const v = tuning.percivalNoInfo74 ?? 0;` |
| `packages/server/src/ai/BlueRound38.ts:78` | `percivalThumbRead` | `const theta = (tuning.percivalRead39 ?? 0) > 0 ? 0 : tuning.percivalThumbRead ?? 0;` |
| `packages/server/src/ai/BlueRound37.ts:99` | `percivalThumbSure` | `const theta = tuning.percivalThumbSure ?? 0;` |
| `packages/server/src/ai/BlueRound40.ts:60` | `percivalThumbVote40` | `const mode = tuning.percivalThumbVote40 ?? 0;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:116` | `percivalWithinLoyalRB` | `const eps = obs.myRole === 'merlin' ? (t.merlinWithinLoyalRB ?? 0) : obs.myRole === 'percival' ? (t.percivalWithinLoyalRB ?? 0) : 0;` |
| `packages/server/src/ai/RsiRedBlue.ts:52` | `poolNeiHeiMixRB` | `const q = tuning.poolNeiHeiMixRB ?? 0;` |
| `packages/server/src/ai/RsiRedBlue.ts:33` | `poolNeiHeiRB` | `if (!((tuning.poolNeiHeiRB ?? 0) > 0) \|\| !vote) return false;` |
| `packages/server/src/ai/RsiRedBlue.ts:56` | `poolNeiHeiRB` | `if (p === null \|\| !(p < tuning.poolNeiHeiRB)) return false;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1244` | `poolNeiHeiRB` | `if (d.action.type === 'team_vote' && d.action.vote && (this.baseline.tuning.poolNeiHeiRB ?? 0) > 0` |
| `packages/server/src/ai/RsiRedBlue.ts:39` | `poolNeiHeiScopeRB` | `const scope = tuning.poolNeiHeiScopeRB ?? 0;` |
| `packages/server/src/ai/Round94.ts:292` | `r12Respect94` | `const delta = tuning.r12Respect94 ?? 0;` |
| `packages/server/src/ai/Round94.ts:294` | `r12RespectRoles94` | `const rb = (tuning.r12RespectRoles94 ?? 0) \|\| 7;` |
| `packages/server/src/ai/Round94.ts:281` | `r12RespectScope94` | `const scope = (tuning.r12RespectScope94 ?? 0) \|\| 1;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1493` | `r1HideBelief92` | `...((t.r1HideBelief92 ?? 0) > 0 ? { r1HideBelief92: t.r1HideBelief92 } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:795` | `r1HideBelief92` | `const blendKey = `${(opts.blueVoteTemper ?? 0) > 0 ? `bvt${opts.blueVoteTemper}\|` : ''}${(opts.copyWeight55 ?? 1) !== 1 ? `cd${opts.copyWeig` |
| `packages/server/src/ai/belief/BayesBelief.ts:969` | `r1HideBelief92` | `const r1Hide92 = blueSeat ? Math.min(1, Math.max(0, opts.r1HideBelief92 ?? 0)) : 0;` |
| `packages/server/src/ai/BlueRound49.ts:43` | `r1ReuseRate49` | `const q = tuning.r1ReuseRate49 ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:908` | `r1ReuseRate49` | `if (act.type === 'team_select' && (this.baseline.tuning.r1ReuseRate49 ?? 0) > 0) {` |
| `packages/server/src/ai/forward/ForwardAgent.ts:989` | `r1ReuseRate49` | `if ((this.baseline.tuning.r1ReuseRate49 ?? 0) > 0) {` |
| `packages/server/src/ai/Round86.ts:32` | `r1Ride86` | `const mode = tuning.r1Ride86 ?? 0;` |
| `packages/server/src/ai/Round85.ts:78` | `r1Split85` | `if (!((tuning.r1Split85 ?? 0) > 0) \|\| obs.myTeam !== 'good' \|\| obs.publicLoyalView === true) return false;` |
| `packages/server/src/ai/Round85.ts:99` | `r1Split85` | `const lambda = tuning.r1Split85 ?? 0;` |
| `packages/server/src/ai/Round85.ts:80` | `r1Split85Scope` | `const scope = tuning.r1Split85Scope ?? 0;` |
| `packages/server/src/ai/Round85.ts:96` | `r1Split85Scope` | `const core = r1SplitCore85(obs, tuning.r1Split85Scope ?? 0)!;` |
| `packages/server/src/ai/BlueRound47.ts:107` | `r1SuccessTrust47` | `if ((tuning.r1SuccessTrust47 ?? 0) > 0 && x.r1succ && round >= 2 && round <= 3) a += tuning.r1SuccessTrust47 * W47.r1succ;` |
| `packages/server/src/ai/BlueRound47.ts:96` | `r1SuccessTrust47` | `const on = (tuning.missedOpp47 ?? 0) > 0 \|\| (tuning.standing47 ?? 0) > 0 \|\| (tuning.respectRead47 ?? 0) > 0 \|\| (tuning.r1SuccessTrust47 ?? 0` |
| `packages/server/src/ai/Round66.ts:50` | `r2InnerBlack66` | `const theta = tuning.r2InnerBlack66 ?? 0;` |
| `packages/server/src/ai/Round66.ts:71` | `r2InnerBlack66Mix` | `const mix = tuning.r2InnerBlack66Mix ?? 0;` |
| `packages/server/src/ai/Round66.ts:55` | `r2InnerBlack66Roles` | `const roles = (tuning.r2InnerBlack66Roles ?? 0) \|\| 6;` |
| `packages/server/src/ai/HeuristicAgent.ts:903` | `r2Lead72` | `if ((this.tuning.r2Lead72 ?? 0) > 0 && r2Lead72Applies(this.tuning, obs)) {` |
| `packages/server/src/ai/Round72.ts:30` | `r2Lead72` | `const mode = tuning.r2Lead72 ?? 0;` |
| `packages/server/src/ai/Round72.ts:49` | `r2Lead72` | `const mode = tuning.r2Lead72 ?? 0;` |
| `packages/server/src/ai/Round72.ts:52` | `r2Lead72Temper` | `if ((mode & 2) !== 0) out.blueVoteTemper57 = (tuning.r2Lead72Temper ?? 0) > 0 ? tuning.r2Lead72Temper : 0.2;` |
| `packages/server/src/ai/Round78.ts:50` | `r4KeyFail78` | `return (tuning.r4KeyFail78 ?? 0) > 0 \|\| (tuning.redPairOne78 ?? 0) > 0 \|\| (tuning.redPairAlways78 ?? 0) > 0;` |
| `packages/server/src/ai/Round78.ts:79` | `r4KeyFail78` | `const v = tuning.r4KeyFail78 ?? 0;` |
| `packages/server/src/ai/Round78.ts:81` | `r4KeyFail78Roles` | `const mask = (tuning.r4KeyFail78Roles ?? 0) > 0 ? tuning.r4KeyFail78Roles : 3;` |
| `packages/server/src/ai/HeuristicAgent.ts:895` | `r5Lead70` | `if ((this.tuning.r5Lead70 ?? 0) > 0 && r5Lead70Applies(this.tuning, obs)) {` |
| `packages/server/src/ai/Round70.ts:28` | `r5Lead70` | `const mode = tuning.r5Lead70 ?? 0;` |
| `packages/server/src/ai/Round70.ts:44` | `r5Lead70` | `const mode = tuning.r5Lead70 ?? 0;` |
| `packages/server/src/ai/Round70.ts:47` | `r5Lead70Temper` | `if ((mode & 2) !== 0) out.blueVoteTemper57 = (tuning.r5Lead70Temper ?? 0) > 0 ? tuning.r5Lead70Temper : 0.2;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1492` | `recursiveRead92` | `...((t.recursiveRead92 ?? 0) > 0 ? { recursiveRead92: t.recursiveRead92 } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:967` | `recursiveRead92` | `const rr92 = blueSeat && obs.myRole === 'loyal' ? opts.recursiveRead92 ?? 0 : 0;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:170` | `redBlueHabitRB` | `const ph = t.redBlueHabitRB ?? 0;` |
| `packages/server/src/ai/Round94.ts:234` | `redBreak94` | `const delta = tuning.redBreak94 ?? 0;` |
| `packages/server/src/ai/Round94.ts:220` | `redBreakScope94` | `const scope = (tuning.redBreakScope94 ?? 0) \|\| 3;` |
| `packages/server/src/ai/RedRound2.ts:24` | `redCleanApprove` | `if (!(tuning.redCleanApprove > 0) \|\| obs.myTeam !== 'evil') return null;` |
| `packages/server/src/ai/RedRound2.ts:29` | `redCleanApprove` | `return Math.random() < tuning.redCleanApprove ? true : null;` |
| `packages/server/src/ai/RedRound4.ts:65` | `redCleanLookBot` | `const blueOpts: Readonly<BayesOptions> = tuning.redCleanLookBot ? bayesOptionsOf({ ...tuning, ownView: 0, ownViewKeep: 0 }) : {};` |
| `packages/server/src/ai/RedVoteCamouflage.ts:46` | `redCleanWhite` | `const q = tuning.redCleanWhite ?? 0;` |
| `packages/server/src/ai/Round65.ts:57` | `redCrowdWhite65` | `const tau = tuning.redCrowdWhite65 ?? 0;` |
| `packages/server/src/ai/RedRound4.ts:113` | `redDivisionVote` | `const hidden = tuning.redDivisionVote ?? 0;` |
| `packages/server/src/ai/Round67.ts:47` | `redEarlyBlack67Scope` | `const scope = (tuning.redEarlyBlack67Scope ?? 0) \|\| 25;` |
| `packages/server/src/ai/RedRound4.ts:160` | `redFavoriteMate` | `let mode = tuning.redFavoriteMate ?? 0;` |
| `packages/server/src/ai/RedRound2.ts:15` | `redHideEarly` | `if (!(tuning.redHideEarly > 0) \|\| obs.myTeam !== 'evil' \|\| obs.myRole === 'oberon') return null;` |
| `packages/server/src/ai/RedRound2.ts:19` | `redHideEarly` | `return Math.random() < tuning.redHideEarly ? 'success' : null;` |
| `packages/server/src/ai/RsiRedBlue.ts:126` | `redHideMidRB` | `const p = tuning.redHideMidRB ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1282` | `redHideMidRB` | `if (d.action.type === 'quest_vote' && d.action.vote === 'fail' && (this.baseline.tuning.redHideMidRB ?? 0) > 0` |
| `packages/server/src/ai/RedRound2.ts:64` | `redHideReuse` | `const p = tuning.redHideReuse ?? 0;` |
| `packages/server/src/ai/RedRound27.ts:187` | `redHumanVote` | `const mode = tuning.redHumanVote ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1222` | `redHumanVote` | `if ((t.redHumanVote ?? 0) > 0 && !leaderSelfApproveReason(t, obs) && !oberonMatchPointReject(t, obs)` |
| `packages/server/src/ai/Round69.ts:71` | `redKeyCrowd69` | `const bits = tuning.redKeyCrowd69 ?? 0;` |
| `packages/server/src/ai/Round69.ts:89` | `redKeyCrowd69` | `const bits = tuning.redKeyCrowd69 ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1449` | `redKeyCrowd69` | `if (forced === true && (this.baseline.tuning.redKeyCrowd69 ?? 0) > 0 && !redKeyWhiteVote(this.baseline.tuning, obs) && redKeyCrowd69(this.ba` |
| `packages/server/src/ai/Round69.ts:94` | `redKeyCrowd69Tau` | `const tau = (tuning.redKeyCrowd69Tau ?? 0) \|\| 0.5;` |
| `packages/server/src/ai/LakePolicy.ts:476` | `redLakeCoverRB` | `const claim = ((tuning.redLakeFrameRB ?? 0) > 0 \|\| (tuning.redLakeCoverRB ?? 0) > 0 ? redLakeClaimOverride(tuning, obs, targetId, actualTarg` |
| `packages/server/src/ai/RsiRedBlue.ts:163` | `redLakeCoverRB` | `const cover = tuning.redLakeCoverRB ?? 0;` |
| `packages/server/src/ai/LakePolicy.ts:476` | `redLakeFrameRB` | `const claim = ((tuning.redLakeFrameRB ?? 0) > 0 \|\| (tuning.redLakeCoverRB ?? 0) > 0 ? redLakeClaimOverride(tuning, obs, targetId, actualTarg` |
| `packages/server/src/ai/RsiRedBlue.ts:162` | `redLakeFrameRB` | `const frame = tuning.redLakeFrameRB ?? 0;` |
| `packages/server/src/ai/RedRound29.ts:191` | `redLakeHuman` | `const mode = tuning.redLakeHuman ?? 0;` |
| `packages/server/src/ai/LakePolicy.ts:347` | `redLakeLoyal` | `if (tuning.redLakeLoyal \|\| redLakeDisguiseNow(tuning, obs) \|\| redLakePlan92(tuning, obs)) {` |
| `packages/server/src/ai/LakePolicy.ts:230` | `redLakeShowBadRB` | `if (holderTeam === 'evil' && (tuning.redLakeShowBadRB ?? 0) > 0) {` |
| `packages/server/src/ai/RsiRedBlue.ts:144` | `redLakeShowBadRB` | `const p = tuning.redLakeShowBadRB ?? 0;` |
| `packages/server/src/ai/GoodLeadConsistent.ts:31` | `redLeadConsistent` | `const mode = tuning.redLeadConsistent ?? 0;` |
| `packages/server/src/ai/RedRound46.ts:46` | `redLeadOff45` | `const q = tuning.redLeadOff45 ?? 0;` |
| `packages/server/src/ai/RedVoteCamouflage.ts:93` | `redLoyalLeadEarly` | `if (!tuning.redLoyalLeadEarly \|\| obs.gamePhase !== 'team_select' \|\| obs.myTeam !== 'evil' \|\| obs.myRole === 'oberon') return false;` |
| `packages/server/src/ai/RedRound25.ts:165` | `redMatchPointApprove` | `const mode = tuning.redMatchPointApprove ?? 0;` |
| `packages/server/src/ai/RedRound27.ts:207` | `redMatchPointApprove` | `if ((tuning.redMatchPointApprove ?? 0) !== 3 \|\| obs.gamePhase !== 'team_vote' \|\| obs.myTeam !== 'evil') return false;` |
| `packages/server/src/ai/Round78.ts:164` | `redPairAlways78` | `const always = tuning.redPairAlways78 ?? 0;` |
| `packages/server/src/ai/Round78.ts:50` | `redPairAlways78` | `return (tuning.r4KeyFail78 ?? 0) > 0 \|\| (tuning.redPairOne78 ?? 0) > 0 \|\| (tuning.redPairAlways78 ?? 0) > 0;` |
| `packages/server/src/ai/Round78.ts:171` | `redPairOne78Who` | `const who = (tuning.redPairOne78Who ?? 0) > 0 ? tuning.redPairOne78Who : 1;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:213` | `redPublicCardRB` | `const tau = t.redPublicCardRB ?? 0;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:176` | `redPublicVoteRB` | `const kappa = t.redPublicVoteRB ?? 0;` |
| `packages/server/src/ai/RedRound61.ts:125` | `redR2Lead61` | `if ((tuning.redR2Lead61 ?? 0) <= 0 \|\| obs.gamePhase !== 'quest_vote' \|\| obs.myTeam !== 'evil') return null;` |
| `packages/server/src/ai/Round71.ts:52` | `redR5Red71` | `if ((tuning.redR5Red71 ?? 0) <= 0 \|\| obs.gamePhase !== 'team_vote' \|\| obs.myTeam !== 'evil') return false;` |
| `packages/server/src/ai/Round71.ts:71` | `redR5Red71` | `const theta = tuning.redR5Red71 ?? 0;` |
| `packages/server/src/ai/Round71.ts:54` | `redR5Red71Scope` | `const scope = ((tuning.redR5Red71Scope ?? 0) & 3) \|\| 3;` |
| `packages/server/src/ai/Round71.ts:77` | `redR5Red71Scope` | `const level = ((tuning.redR5Red71Scope ?? 0) & 4) !== 0 ? 'L1*' : 'L0';` |
| `packages/server/src/ai/HeuristicAgent.ts:2424` | `redRankOrderR2Fix45` | `if (round >= 3 \|\| (round === 2 && (this.tuning.redRankOrderR2Fix45 ?? 0) > 0)) {` |
| `packages/server/src/ai/RedRound25.ts:138` | `redReuseExact` | `const mode = tuning.redReuseExact ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:3166` | `redSelfOnTeam` | `const selfRedOn = this.baseline.tuning.redSelfOnTeam \|\| (this.baseline.tuning.redSelfOnTeamHalf && halfOf(`${obs.myPlayerId}\|${obs.currentRo` |
| `packages/server/src/ai/forward/ForwardAgent.ts:3166` | `redSelfOnTeamHalf` | `const selfRedOn = this.baseline.tuning.redSelfOnTeam \|\| (this.baseline.tuning.redSelfOnTeamHalf && halfOf(`${obs.myPlayerId}\|${obs.currentRo` |
| `packages/server/src/ai/RedRound29.ts:71` | `redStackHide` | `if (!tuning.redStackHide \|\| obs.gamePhase !== 'quest_vote' \|\| obs.myTeam !== 'evil' \|\| obs.myRole === 'oberon') return null;` |
| `packages/server/src/ai/RedRound29.ts:112` | `redTailVote` | `const tau = tuning.redTailVote ?? 0;` |
| `packages/server/src/ai/Round84.ts:234` | `redTailWhite84` | `const q1 = tuning.redTailWhite84 ?? 0;` |
| `packages/server/src/ai/RedRound4.ts:161` | `redTwoLines` | `if (tuning.redTwoLines) {` |
| `packages/server/src/ai/BlueRound47.ts:106` | `respectRead47` | `if ((tuning.respectRead47 ?? 0) > 0) a += tuning.respectRead47 * W47.ignore * x.ignore;` |
| `packages/server/src/ai/BlueRound47.ts:96` | `respectRead47` | `const on = (tuning.missedOpp47 ?? 0) > 0 \|\| (tuning.standing47 ?? 0) > 0 \|\| (tuning.respectRead47 ?? 0) > 0 \|\| (tuning.r1SuccessTrust47 ?? 0` |
| `packages/server/src/ai/forward/ForwardAgent.ts:2435` | `reuseByVotes` | `? teamReusePlan(obs, this.belief, this.baseline.tuning.reuseByVotes === true, leadConsistentSkip(this.baseline.tuning, obs))` |
| `packages/server/src/ai/Round97.ts:113` | `roleCK97` | `const rk = Math.floor(tuning.roleCK97 ?? 0);` |
| `packages/server/src/ai/Round96.ts:143` | `signal96` | `const lambda = tuning.signal96 ?? 0;` |
| `packages/server/src/ai/Round86.ts:76` | `splitMix86` | `const q = tuning.splitMix86 ?? 0;` |
| `packages/server/src/ai/RsiRedBlue.ts:71` | `spreadLeadRB` | `const q = tuning.spreadLeadRB ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1256` | `spreadLeadRB` | `if (d.action.type === 'team_select' && (this.baseline.tuning.spreadLeadRB ?? 0) > 0) {` |
| `packages/server/src/ai/RsiRedBlue.ts:73` | `spreadLeadRolesRB` | `const roles = (tuning.spreadLeadRolesRB ?? 0) \|\| 3;` |
| `packages/server/src/ai/BlueRound47.ts:105` | `standing47` | `if ((tuning.standing47 ?? 0) > 0) a += tuning.standing47 * W47.standing[x.shareBucket];` |
| `packages/server/src/ai/BlueRound47.ts:96` | `standing47` | `const on = (tuning.missedOpp47 ?? 0) > 0 \|\| (tuning.standing47 ?? 0) > 0 \|\| (tuning.respectRead47 ?? 0) > 0 \|\| (tuning.r1SuccessTrust47 ?? 0` |
| `packages/server/src/ai/Round92.ts:218` | `tablePlan92` | `const delta = tuning.tablePlan92 ?? 0;` |
| `packages/server/src/ai/Round62.ts:128` | `tailRead62` | `const k = tuning.tailRead62 ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:2026` | `teamPassRank` | `decisionType === 'team_vote' && this.baseline.tuning.teamPassRank > 0 &&` |
| `packages/server/src/ai/belief/BayesBelief.ts:1471` | `thumbBlend74` | `...(t.percivalRead39 !== 1 && (t.thumbBlend74 ?? 0) > 0 ? { thumbBlend74: Math.min(t.thumbBlend74 as number, 1) } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:779` | `thumbBlend74` | `if ((opts.thumbBlend74 ?? 0) > 0 && obs.myRole === 'percival' && (obs.knownWizards ?? []).length === 2 && (obs.seatTeam ?? obs.myTeam) === '` |
| `packages/server/src/ai/RsiRedBlueR3.ts:139` | `topTierCellRB` | `const pTop = t.topTierCellRB ?? 0;` |
| `packages/server/src/ai/RsiRedBlueR3.ts:220` | `topTierCellRB` | `const pTop = t.topTierCellRB ?? 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1405` | `trembleConventions56b` | `const mask = t.trembleConventions56b ?? 0;` |
| `packages/server/src/ai/wikicov/DoubleTail.ts:18` | `wcDoubleTailWC` | `const delta = tuning.wcDoubleTailWC ?? 0;` |
| `packages/server/src/ai/wikicov/ExposedWhite.ts:28` | `wcExposedWhiteWC` | `const bits = tuning.wcExposedWhiteWC ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1273` | `wcNoNextTailWC` | `if (d.action.type === 'team_select' && (this.baseline.tuning.wcNoNextTailWC ?? 0) > 0) {` |
| `packages/server/src/ai/wikicov/NoNextTail.ts:34` | `wcNoNextTailWC` | `const bits = tuning.wcNoNextTailWC ?? 0;` |
| `packages/server/src/ai/wikicov/OberonHide.ts:19` | `wcOberonHideWC` | `const bits = tuning.wcOberonHideWC ?? 0;` |
| `packages/server/src/ai/forward/ForwardAgent.ts:1265` | `wcRbrR4WC` | `if (d.action.type === 'team_select' && (this.baseline.tuning.wcRbrR4WC ?? 0) > 0) {` |
| `packages/server/src/ai/wikicov/RbrR4.ts:22` | `wcRbrR4WC` | `const k = tuning.wcRbrR4WC ?? 0;` |
| `packages/server/src/ai/wikicov/SourceRead.ts:42` | `wcSourceReadWC` | `if (!((tuning.wcSourceReadWC ?? 0) > 0) \|\| obs.myRole !== 'assassin') return null;` |
| `packages/server/src/ai/LakePolicy.ts:241` | `wcTailLakeWC` | `if (holderTeam === 'good' && (tuning.wcTailLakeWC ?? 0) > 0) {` |
| `packages/server/src/ai/wikicov/TailLake.ts:28` | `wcTailLakeWC` | `const theta = tuning.wcTailLakeWC ?? 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:1491` | `winWhiten91` | `...((t.winWhiten91 ?? 0) > 0 ? { winWhiten91: t.winWhiten91 } : {}),` |
| `packages/server/src/ai/belief/BayesBelief.ts:795` | `winWhiten91` | `const blendKey = `${(opts.blueVoteTemper ?? 0) > 0 ? `bvt${opts.blueVoteTemper}\|` : ''}${(opts.copyWeight55 ?? 1) !== 1 ? `cd${opts.copyWeig` |
| `packages/server/src/ai/belief/BayesBelief.ts:964` | `winWhiten91` | `const ww91 = blueSeat ? Math.min(1, opts.winWhiten91 ?? 0) : 0;` |
| `packages/server/src/ai/Round89.ts:57` | `worldDM89` | `const lambda = t.worldDM89 ?? 0;` |
| `packages/server/src/ai/belief/BayesBelief.ts:979` | `worldDM89` | `const dm89 = dm89Loyal \|\| dm89Perc ? opts.worldDM89! : null;` |
| `packages/server/src/ai/Round89.ts:59` | `worldDM89Scope` | `const s = t.worldDM89Scope ?? 0;` |

## 表 C：必留候選

| 鍵 | 預設 | 用到的地方 | 來源 |
|---|---|---|---|
| `assassinFailReuse86` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:462`<br>`docs/ai/rsi/redblue/ibr_catalog.json:467`<br>`docs/ai/rsi/redblue/ibr_state_r2.json:2319`<br>`docs/ai/rsi/redblue/ibr_state_r2.json:2363` |
| `assassinLakeRead` | 0 | 競技場 | `packages/server/src/ai/league/exploiterProfiles.ts:161` |
| `assassinPath61` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `assassinTierSoft86` | 0 | RSI、競技場 | `docs/ai/rsi/redblue/gen1.json:11`<br>`docs/ai/rsi/redblue/gen1_meta.json:54`<br>`packages/server/src/ai/league/exploiterProfiles.ts:162` |
| `assassinVoteEps` | 0 | 競技場 | `packages/server/src/ai/league/exploiterProfiles.ts:160` |
| `beliefPolicyVotes` | false | 個人騎士 | `packages/server/src/arena/knightAgent.ts:208` |
| `blueVoteTemper57` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166`<br>`packages/server/src/ai/humanProfile.ts:186`<br>`packages/server/src/ai/humanProfile.ts:188` |
| `bottomTierGuardRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:667`<br>`docs/ai/rsi/redblue/ibr_catalog.json:673`<br>`docs/ai/rsi/redblue/ibr_catalog.json:676`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1488` |
| `copyDiscount55` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `copyFreq55b` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57` |
| `copyRepeat55b` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57` |
| `earlyGoOn84` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:998`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1003`<br>`docs/ai/rsi/redblue/ibr_state.json:905`<br>`docs/ai/rsi/redblue/ibr_state.json:4250` |
| `goLike56` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `goodLakeTieSpread` | false | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1124`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1129`<br>`docs/ai/rsi/redblue/ibr_state.json:1183`<br>`docs/ai/rsi/redblue/ibr_state.json:2174` |
| `humanBlueVoteRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1197`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1208`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1212`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:5186` |
| `humanBlueVoteRolesRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1202`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1209`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:5186`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:10868` |
| `humanRedCardRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:502`<br>`docs/ai/rsi/redblue/ibr_catalog.json:509`<br>`docs/ai/rsi/redblue/ibr_catalog.json:512`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:1785` |
| `humanRedVoteRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:478`<br>`docs/ai/rsi/redblue/ibr_catalog.json:486`<br>`docs/ai/rsi/redblue/ibr_catalog.json:489`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:2142` |
| `innerBlackBar84` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:983`<br>`docs/ai/rsi/redblue/ibr_catalog.json:989` |
| `lakeChain68` | 0 | RSI、真人桌 | `docs/ai/rsi/redblue/ibr_catalog.json:1138`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1144`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1148`<br>`docs/ai/rsi/redblue/ibr_state.json:859` |
| `lakePickSuspicion50` | 0 | RSI | `docs/ai/rsi/redblue/gen1.json:19`<br>`docs/ai/rsi/redblue/gen1_meta.json:72`<br>`docs/ai/rsi/redblue/gen2.json:16`<br>`docs/ai/rsi/redblue/gen2.json:17` |
| `lakeUntainted51` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1159`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1164`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1168`<br>`docs/ai/rsi/redblue/ibr_state.json:951` |
| `loyalMimicMerlinRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1013`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1024`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1029`<br>`docs/ai/rsi/redblue/ibr_state_r2.json:1481` |
| `loyalR2Reuse` | 0 | RSI | `docs/ai/rsi/redblue/gen1.json:16`<br>`docs/ai/rsi/redblue/gen1_meta.json:63` |
| `loyalSetPick` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:798`<br>`docs/ai/rsi/redblue/ibr_catalog.json:805`<br>`docs/ai/rsi/redblue/ibr_catalog.json:809`<br>`docs/ai/rsi/redblue/ibr_state.json:1160` |
| `merlinCK97` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1245`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1252`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1255` |
| `merlinCover77` | 0 | RSI、個人騎士、競技場 | `docs/ai/rsi/redblue/ibr_catalog.json:761`<br>`docs/ai/rsi/redblue/ibr_catalog.json:766`<br>`docs/ai/rsi/redblue/ibr_final.json:21`<br>`docs/ai/rsi/redblue/ibr_state.json:75` |
| `merlinInnerBlackShield87` | 0 | RSI | `docs/ai/rsi/redblue/gen1.json:17`<br>`docs/ai/rsi/redblue/gen1_meta.json:66` |
| `merlinLakeLoyal` | false | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1081`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1086`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1091`<br>`docs/ai/rsi/redblue/ibr_state.json:222` |
| `merlinLakeMix82` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1101`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1108`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1112`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1392` |
| `merlinLoyalFree80` | 0 | RSI、真人桌 | `docs/ai/rsi/redblue/ibr_catalog.json:776`<br>`docs/ai/rsi/redblue/ibr_catalog.json:782`<br>`docs/ai/rsi/redblue/ibr_catalog.json:786`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1391` |
| `merlinOwnRank58` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `merlinPivotalRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1282`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1290`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1293`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:5084` |
| `merlinReuseSkip` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:690`<br>`docs/ai/rsi/redblue/ibr_catalog.json:697`<br>`docs/ai/rsi/redblue/ibr_catalog.json:701`<br>`docs/ai/rsi/redblue/ibr_state.json:1114` |
| `merlinSecondOrderRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1445`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1452`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1455`<br>`packages/server/src/ai/RsiRedBlueR3.ts:45` |
| `merlinTierCover82` | 0 | RSI、競技場 | `docs/ai/rsi/redblue/gen1.json:18`<br>`docs/ai/rsi/redblue/gen1_meta.json:69`<br>`docs/ai/rsi/redblue/gen2.json:20`<br>`docs/ai/rsi/redblue/gen2_meta.json:70` |
| `merlinVoteCover` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:901`<br>`docs/ai/rsi/redblue/ibr_catalog.json:906`<br>`docs/ai/rsi/redblue/ibr_catalog.json:912`<br>`docs/ai/rsi/redblue/ibr_catalog.json:916` |
| `merlinWithinLoyalRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1375`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1382`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1385`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1401` |
| `missionRole56` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `mlBelief90` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `neiHeiRead95` | 0 | RSI | `docs/ai/rsi/redblue/gen1.json:20`<br>`docs/ai/rsi/redblue/gen1_meta.json:75`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1179`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1186` |
| `noWhiteBeforeLeadRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:547`<br>`docs/ai/rsi/redblue/ibr_catalog.json:553`<br>`docs/ai/rsi/redblue/ibr_catalog.json:556`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1224` |
| `oberonNormalVote` | false | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `oberonR1AlwaysFail64` | 0 | 個人騎士、競技場 | `packages/server/src/ai/league/exploiterProfiles.ts:184`<br>`packages/server/src/arena/knights.generated.json:31`<br>`packages/server/src/arena/knights.generated.json:3554`<br>`packages/server/src/arena/knights.generated.json:5318` |
| `onTeamVote59` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `percivalLoyalStyle` | false | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:821`<br>`docs/ai/rsi/redblue/ibr_catalog.json:826`<br>`docs/ai/rsi/redblue/ibr_state.json:1022`<br>`docs/ai/rsi/redblue/ibr_state.json:2266` |
| `percivalWithinLoyalRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:1423`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1430`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1433`<br>`packages/server/src/ai/RsiRedBlueR3.ts:45` |
| `poolNeiHeiMixRB` | 0 | RSI | `docs/ai/rsi/redblue/gen2.json:21`<br>`docs/ai/rsi/redblue/gen2_meta.json:74`<br>`docs/ai/rsi/redblue/ibr_catalog.json:870`<br>`docs/ai/rsi/redblue/ibr_catalog.json:885` |
| `poolNeiHeiRB` | 0 | RSI | `docs/ai/rsi/redblue/gen1.json:15`<br>`docs/ai/rsi/redblue/gen1_meta.json:60`<br>`docs/ai/rsi/redblue/gen2.json:21`<br>`docs/ai/rsi/redblue/gen2_meta.json:73` |
| `poolNeiHeiScopeRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:876`<br>`docs/ai/rsi/redblue/ibr_catalog.json:886`<br>`docs/ai/rsi/redblue/ibr_state.json:1229`<br>`docs/ai/rsi/redblue/ibr_state.json:2335` |
| `r1ReuseRate49` | 0 | RSI | `docs/ai/rsi/redblue/gen2.json:18`<br>`docs/ai/rsi/redblue/gen2.json:19`<br>`docs/ai/rsi/redblue/gen2_meta.json:62`<br>`docs/ai/rsi/redblue/gen2_meta.json:66` |
| `r1Ride86` | 0 | RSI、競技場 | `docs/ai/rsi/redblue/gen1.json:8`<br>`docs/ai/rsi/redblue/gen1_meta.json:45`<br>`docs/ai/rsi/redblue/gen2.json:9`<br>`docs/ai/rsi/redblue/gen2.json:11` |
| `r1Split85` | 0 | 競技場 | `packages/server/src/ai/league/exploiterProfiles.ts:215` |
| `r2InnerBlack66` | 0 | RSI、真人桌 | `docs/ai/rsi/redblue/ibr_catalog.json:928`<br>`docs/ai/rsi/redblue/ibr_catalog.json:938`<br>`docs/ai/rsi/redblue/ibr_catalog.json:943`<br>`docs/ai/rsi/redblue/ibr_final.json:24` |
| `r2InnerBlack66Mix` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:932`<br>`docs/ai/rsi/redblue/ibr_catalog.json:939`<br>`docs/ai/rsi/redblue/ibr_catalog.json:947`<br>`docs/ai/rsi/redblue/ibr_final.json:25` |
| `redBlueHabitRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:525`<br>`docs/ai/rsi/redblue/ibr_catalog.json:532`<br>`docs/ai/rsi/redblue/ibr_catalog.json:535`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:865` |
| `redBreak94` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:70`<br>`docs/ai/rsi/redblue/ibr_catalog.json:76`<br>`docs/ai/rsi/redblue/ibr_catalog.json:80`<br>`docs/ai/rsi/redblue/ibr_state.json:1458` |
| `redCleanApprove` | 0 | RSI、個人騎士、競技場 | `docs/ai/rsi/redblue/ibr_catalog.json:180`<br>`docs/ai/rsi/redblue/ibr_catalog.json:187`<br>`docs/ai/rsi/redblue/ibr_catalog.json:191`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:1836` |
| `redCleanWhite` | 0 | 個人騎士、競技場 | `packages/server/src/ai/league/exploiterProfiles.ts:125`<br>`packages/server/src/ai/league/exploiterProfiles.ts:181`<br>`packages/server/src/arena/knights.generated.json:15838`<br>`packages/server/src/arena/knights.generated.json:15862` |
| `redCrowdWhite65` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:134`<br>`docs/ai/rsi/redblue/ibr_catalog.json:141`<br>`docs/ai/rsi/redblue/ibr_catalog.json:145`<br>`docs/ai/rsi/redblue/ibr_state.json:3951` |
| `redHideEarly` | 0 | RSI | `docs/ai/rsi/redblue/gen1.json:9`<br>`docs/ai/rsi/redblue/gen1_meta.json:48` |
| `redHideMidRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:425`<br>`docs/ai/rsi/redblue/ibr_catalog.json:432`<br>`docs/ai/rsi/redblue/ibr_catalog.json:436`<br>`docs/ai/rsi/redblue/ibr_state_r2.json:290` |
| `redHumanVote` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:118`<br>`docs/ai/rsi/redblue/ibr_catalog.json:124`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:2193`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:7900` |
| `redKeyCrowd69` | 0 | RSI、真人桌 | `docs/ai/rsi/redblue/ibr_catalog.json:257`<br>`docs/ai/rsi/redblue/ibr_catalog.json:262`<br>`packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `redLakeCoverRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:343`<br>`docs/ai/rsi/redblue/ibr_catalog.json:351`<br>`docs/ai/rsi/redblue/ibr_catalog.json:355`<br>`docs/ai/rsi/redblue/ibr_state_r2.json:334` |
| `redLakeFrameRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:319`<br>`docs/ai/rsi/redblue/ibr_catalog.json:327`<br>`docs/ai/rsi/redblue/ibr_catalog.json:331`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:1683` |
| `redLakeShowBadRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:296`<br>`docs/ai/rsi/redblue/ibr_catalog.json:303`<br>`docs/ai/rsi/redblue/ibr_catalog.json:307`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:1020` |
| `redLeadOff45` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:32`<br>`docs/ai/rsi/redblue/ibr_catalog.json:40`<br>`docs/ai/rsi/redblue/ibr_catalog.json:44`<br>`docs/ai/rsi/redblue/ibr_state.json:4735` |
| `redLoyalLeadEarly` | false | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:56`<br>`docs/ai/rsi/redblue/ibr_catalog.json:61`<br>`docs/ai/rsi/redblue/ibr_state.json:537`<br>`docs/ai/rsi/redblue/ibr_state.json:1481` |
| `redPairOne78Who` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:577`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:27`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:34`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:159` |
| `redPublicCardRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:624`<br>`docs/ai/rsi/redblue/ibr_catalog.json:631`<br>`docs/ai/rsi/redblue/ibr_catalog.json:634`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:1734` |
| `redPublicVoteRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:601`<br>`docs/ai/rsi/redblue/ibr_catalog.json:608`<br>`docs/ai/rsi/redblue/ibr_catalog.json:611`<br>`docs/ai/rsi/redblue/ibr_state_r3.json:1122` |
| `redR2Lead61` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `redR5Red71` | 0 | RSI、真人桌 | `docs/ai/rsi/redblue/ibr_catalog.json:242`<br>`docs/ai/rsi/redblue/ibr_catalog.json:248`<br>`docs/ai/rsi/redblue/ibr_state.json:3604`<br>`docs/ai/rsi/redblue/ibr_state.json:3696` |
| `redRankOrderR2Fix45` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `redSelfOnTeamHalf` | false | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:228`<br>`docs/ai/rsi/redblue/ibr_catalog.json:233`<br>`docs/ai/rsi/redblue/ibr_state.json:1713`<br>`docs/ai/rsi/redblue/ibr_state_r2.json:466` |
| `redStackHide` | false | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:410`<br>`docs/ai/rsi/redblue/ibr_catalog.json:415`<br>`docs/ai/rsi/redblue/ibr_state.json:652`<br>`docs/ai/rsi/redblue/ibr_state.json:675` |
| `redTailWhite84` | 0 | RSI、競技場 | `docs/ai/rsi/redblue/ibr_catalog.json:157`<br>`docs/ai/rsi/redblue/ibr_catalog.json:164`<br>`docs/ai/rsi/redblue/ibr_catalog.json:168`<br>`docs/ai/rsi/redblue/ibr_state.json:491` |
| `roleCK97` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:586`<br>`docs/ai/rsi/redblue/ibr_catalog.json:591`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1267`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1272` |
| `splitMix86` | 0 | RSI、競技場 | `docs/ai/rsi/redblue/ibr_catalog.json:447`<br>`docs/ai/rsi/redblue/ibr_catalog.json:453`<br>`packages/server/src/ai/league/exploiterProfiles.ts:216` |
| `spreadLeadRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:95`<br>`docs/ai/rsi/redblue/ibr_catalog.json:102`<br>`docs/ai/rsi/redblue/ibr_catalog.json:106`<br>`docs/ai/rsi/redblue/ibr_catalog.json:836` |
| `spreadLeadRolesRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:92`<br>`docs/ai/rsi/redblue/ibr_catalog.json:841`<br>`docs/ai/rsi/redblue/ibr_catalog.json:848`<br>`docs/ai/rsi/redblue/ibr_state_r2.json:776` |
| `thumbBlend74` | 0 | 真人桌 | `packages/server/src/ai/humanProfile.ts:57`<br>`packages/server/src/ai/humanProfile.ts:166` |
| `topTierCellRB` | 0 | RSI | `docs/ai/rsi/redblue/ibr_catalog.json:646`<br>`docs/ai/rsi/redblue/ibr_catalog.json:652`<br>`docs/ai/rsi/redblue/ibr_catalog.json:655`<br>`docs/ai/rsi/redblue/ibr_catalog.json:1467` |
| `worldShareBelief` | false | 個人騎士 | `packages/server/src/arena/knightAgent.ts:206` |
