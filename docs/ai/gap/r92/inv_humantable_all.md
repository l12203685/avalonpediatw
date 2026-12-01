agent tuning: r3NormalVotePrior=0.6,r3NormalVotePriorEvilOnly,goodLakeTargetMostSuspicious,humanQuestCardRules,assassinModel,evilLakeHumanStrategy,evilVouchFollowUp,evilLakeFrameHumanRate,goodLakeInfoMax,goodVouchFollowUp,teamReuse,redR1Teammate,percivalNoThumbsR1,percivalR1ThumbOnThumb,goodQuestSuccessGuard,assassinHeuristicVisibility,beliefCertainFacts,rule3PostLakeOnly,beliefChainProjection,forcedVoteZeroBits,teamDominanceGate,mustFailGate,percivalLoyalVote,percivalCertainExclusion,percivalBlueLake,redPossibleClaimsOnly,assassinVisibleRedTier,returnLake,merlinDoomedRed,bayesBelief,assassinIgnoreDoomed,goodCleanVote=0.3,percivalThumbLogic,redCleanLook,redStackRatio=0.8,goodCleanLead=1,loyalMerlinRead=2,assassinMerlinVotes=0.5,assassinLeadRead=1,beliefBotTables=1,merlinNormalVote=1,redNormalVote=1,goodTailVote=0.7,redRankOrder,merlinLoyalStyle,r1ReadPrior,assassinVoteModel=2,mordredHideR1,goodKeyVote=0.3,redHideR1=1,redHideR1Who=1,redKeyWhite=1,oberonNormalVote,beliefKeyVoteCells,merlinReuseNorm=3,assassinReuseRead=12,assassinDoomedRead=1,beliefRedAloneCells,goodReuseExact=2,leaderSelfApprove,oberonMatchPoint,redVouchConsistent,leaderSelfApproveOffTeam,loyalTailWhite=0.7,loyalTailWhiteLast,loyalTailWhiteEarly,mpTailWhite=1,beliefStrongTables,beliefUnified,beliefTemper=73,beliefLeadStrong,merlinReuseExact,redHideR4Solo=1,redHideHuman,oberonSelfOnTeam,redMatchPointFail,mordredSoloApprove=1,goodReuseNoMatchPoint,loyalR2View=6,ownView=0.3,merlinOnTeamOwn=1,goodReuseWhite=1,merlinFlowFollow=3,loyalTailWhiteLastTau=0.5,goodBayesR4Kept=1,goodProvenRedBar,loyalFresh43=1285,tailRedNoVouch45=0.5,redRankOrderR2Fix45=1,loyalRationality50=3,earlyWhite49=0.5,leaderOppVote51=1,leaderOppVote51Delta=0.05,tailClean52=2,merlinKnownRed54=7,copyDiscount55=0.75,goLike56=31,missionRole56=1,blueVoteTemper57=0.4,merlinOwnRank58=0.5,assassinPath61=1,redR2Lead61=1,onTeamVote59=0.55,r2InnerBlack66=0.9,redEarlyBlack67=0.89,lakeChain68=0.25,redKeyCrowd69=1,assassinWorldLine75=1,redR5Red71=1,thumbBlend74=0.25,merlinLoyalFree80=0.5,redSixWhite84=1,redWhiteScope84=4,mlBelief90=3,practiceFix1129=3,showBadRules=1,saveTime91=1,infoValue92=0.3,infoCont92=0.5,infoScope92=3,branch92=0.5,recursiveRead92=1,tablePlan92=0.8,redPlan92=1,percivalCarry39=3,percivalRead39=2,beliefLeadBlend=0.5,beliefRecursiveLeadScope=2,loyalFlowPick=2,merlinFatalR4,beliefLeadRecursive=1,goodBayesGoodKey=0.9,goodBayesGood=0.7,goodBayesBadKey=0.7,goodBayesBad=0.8,goodBayesVote=3
replay: 300 games (of 1970 replayable; 284 lake-legal)
self-play: 300 games × seeds [791001] × players [10] × roles [std]

## Replay (bot at the human decision points; human column = the human's own decision)
| rule | kind | status | opportunities | exempt (reason: n) | bot violations | of them on unreliable input | human violations / human opportunities |
|---|---|---|---|---|---|---|---|
| INV-W1 | hard | enforced | 59916 | 0 | 0 | 0 | — |
| INV-W2 | policy | enforced | 300 | game with an L1-empty good seat (logged, L0 fallback): 2 | 0 | 0 | — |
| INV-Q1 | hard | enforced | 3850 | 0 | 0 | 0 | — |
| INV-Q2 | hard | enforced | 137 | 0 | 0 | 0 | — |
| INV-T1 | hard | enforced | 2833 | 0 | 0 | 0 | 74 / 2833 |
| INV-V1 | hard | enforced | 2669 | R1-R2 normal vote (D3): 1724; Merlin on-team normal vote (owner 10/30): 210 | 0 | 0 | 46 / 735 |
| INV-K1 | hard | enforced | 853 | 0 | 0 | 0 | 6 / 853 |
| INV-K1V | hard | enforced | 119 | 0 | 0 | 0 | 56 / 119 |
| INV-K2 | hard | enforced | 444 | 0 | 0 | 0 | 4 / 444 |
| INV-B1 | hard | enforced | 3531 | pinned by a certainty: 1513; L1 empty (L0 fallback): 2 | 0 | 0 | — |
| INV-B2 | hard | enforced | 5945 | 0 | 0 | 0 | — |
| INV-B3 | static | enforced | 1 | 0 | 0 | 0 | — |
| INV-H3a | metamorphic | enforced | 695 | 0 | 0 | 0 | — |
| INV-H3b | hard | enforced | 469 | 0 | 0 | 0 | — |
| INV-F0 | metamorphic | enforced | 5580 | 0 | 0 | 0 | — |
| INV-P3 | hard | enforced | 34 | two fails needed (R4): 8 | 0 | 0 | 5 / 26 |
| INV-L1 | hard | enforced | 53 | two fails needed (R4): 26 | 0 | 0 | 3 / 27 |
| INV-Pe1 | hard | enforced | 238 | R1-R2 normal vote (D3): 131; two fails needed (R4): 43 | 0 | 0 | 14 / 64 |
| INV-Pe2 | hard | enforced | 304 | owner R1 no-thumb ruling: 278 | 0 | 0 | — |
| INV-R1NT | hard | enforced | 143 | 0 | 0 | 0 | 26 / 143 |
| INV-PL | structural | enforced | 69 | 0 | 0 | 0 | — |
| INV-PL2 | metamorphic | enforced | 69 | Percival lakes the thumb he reads as Merlin after a failed mission (owner 11/29 ruling, practiceFix1129): 14 | 0 | 0 | — |
| INV-M1 | hard | enforced | 2853 | R1-R2 normal vote (D3): 1567; Merlin on-team normal vote (owner 10/30): 319 | 0 | 0 | — |
| INV-PR1 | hard | enforced | 177 | 0 | 0 | 0 | 5 / 177 |
| INV-A1 | hard | enforced | 170 | 0 | 0 | 0 | — |
| INV-A2 | policy | enforced | 109 | target only re-proposed a successful mission team (照派成功的隊, assassinReuseRead): 2 | 0 | 0 | 12 / 107 |
| INV-R1 | hard | enforced | 201 | 0 | 0 | 0 | 22 / 218 |
| INV-R2 | hard | enforced | 196 | A1/A2 contradicted (A0 only): 25 | 0 | 0 | — |
| INV-SB-T | hard | enforced | 23 | 已被公開證明為紅: 23 | 0 | 0 | 20 / 20 |
| INV-SB-K | hard | enforced | 0 | 0 | 0 | 0 | 17 / 17 |
| INV-SB-PR | hard | enforced | 3 | 已被公開證明為紅: 3 | 0 | 0 | — |
| INV-SB-V | hard | enforced | 250 | 紅方已兩敗、公開必敗的隊通過就贏（站長 11/30 例外）: 61; 已被公開證明為紅: 16 | 0 | 0 | 38 / 173 |
| INV-SB-P3 | hard | enforced | 197 | 已被公開證明為紅: 64 | 0 | 0 | 25 / 133 |
| INV-SB-L1 | hard | enforced | 70 | 已被公開證明為紅: 4 | 0 | 0 | 9 / 66 |
| INV-SB-LR | hard | enforced | 2 | 已被公開證明為紅: 2 | 0 | 0 | — |
| INV-SB-LG | hard | enforced | 0 | 0 | 0 | 0 | — |
| INV-OBS | metamorphic | enforced | 9430 | 0 | 0 | 0 | — |

## Probe (every loyal seat as leader at the first proposal of R2..R5)
| rule | kind | status | opportunities | exempt (reason: n) | bot violations | of them on unreliable input |
|---|---|---|---|---|---|---|
| INV-W1 | hard | enforced | 3772 | 0 | 0 | 0 |
| INV-W2 | policy | enforced | 0 | 0 | 0 | 0 |
| INV-Q1 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-Q2 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-T1 | hard | enforced | 3772 | 0 | 0 | 0 |
| INV-V1 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-K1 | hard | enforced | 2128 | 0 | 0 | 0 |
| INV-K1V | hard | enforced | 0 | 0 | 0 | 0 |
| INV-K2 | hard | enforced | 1043 | 0 | 0 | 0 |
| INV-B1 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-B2 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-B3 | static | enforced | 0 | 0 | 0 | 0 |
| INV-H3a | metamorphic | enforced | 0 | 0 | 0 | 0 |
| INV-H3b | hard | enforced | 0 | 0 | 0 | 0 |
| INV-F0 | metamorphic | enforced | 0 | 0 | 0 | 0 |
| INV-P3 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-L1 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-Pe1 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-Pe2 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-R1NT | hard | enforced | 0 | 0 | 0 | 0 |
| INV-PL | structural | enforced | 0 | 0 | 0 | 0 |
| INV-PL2 | metamorphic | enforced | 0 | 0 | 0 | 0 |
| INV-M1 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-PR1 | hard | enforced | 626 | 0 | 0 | 0 |
| INV-A1 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-A2 | policy | enforced | 0 | 0 | 0 | 0 |
| INV-R1 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-R2 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-SB-T | hard | enforced | 4 | 已被公開證明為紅: 4 | 0 | 0 |
| INV-SB-K | hard | enforced | 0 | 0 | 0 | 0 |
| INV-SB-PR | hard | enforced | 0 | 0 | 0 | 0 |
| INV-SB-V | hard | enforced | 0 | 0 | 0 | 0 |
| INV-SB-P3 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-SB-L1 | hard | enforced | 0 | 0 | 0 | 0 |
| INV-SB-LR | hard | enforced | 0 | 0 | 0 | 0 |
| INV-SB-LG | hard | enforced | 0 | 0 | 0 | 0 |
| INV-OBS | metamorphic | enforced | 0 | 0 | 0 | 0 |

## Self-play
| rule | kind | status | opportunities | exempt (reason: n) | bot violations | of them on unreliable input |
|---|---|---|---|---|---|---|
| INV-W1 | hard | enforced | 60692 | 0 | 0 | 0 |
| INV-W2 | policy | enforced | 300 | 0 | 0 | 0 |
| INV-Q1 | hard | enforced | 3513 | 0 | 0 | 0 |
| INV-Q2 | hard | enforced | 150 | 0 | 0 | 0 |
| INV-T1 | hard | enforced | 3048 | 0 | 0 | 0 |
| INV-V1 | hard | enforced | 3065 | R1-R2 normal vote (D3): 1837; Merlin on-team normal vote (owner 10/30): 272 | 0 | 0 |
| INV-K1 | hard | enforced | 1057 | 0 | 0 | 0 |
| INV-K1V | hard | enforced | 11 | 0 | 0 | 0 |
| INV-K2 | hard | enforced | 362 | 0 | 0 | 0 |
| INV-B1 | hard | enforced | 2989 | pinned by a certainty: 1218 | 0 | 0 |
| INV-B2 | hard | enforced | 4814 | 0 | 0 | 0 |
| INV-B3 | static | enforced | 1 | 0 | 0 | 0 |
| INV-H3a | metamorphic | enforced | 657 | 0 | 0 | 0 |
| INV-H3b | hard | enforced | 402 | 0 | 0 | 0 |
| INV-F0 | metamorphic | enforced | 5094 | 0 | 0 | 0 |
| INV-P3 | hard | enforced | 36 | two fails needed (R4): 9 | 0 | 0 |
| INV-L1 | hard | enforced | 87 | two fails needed (R4): 27 | 0 | 0 |
| INV-Pe1 | hard | enforced | 332 | R1-R2 normal vote (D3): 195; two fails needed (R4): 41 | 0 | 0 |
| INV-Pe2 | hard | enforced | 337 | owner R1 no-thumb ruling: 283 | 0 | 0 |
| INV-R1NT | hard | enforced | 145 | 0 | 0 | 0 |
| INV-PL | structural | enforced | 62 | 0 | 0 | 0 |
| INV-PL2 | metamorphic | enforced | 62 | Percival lakes the thumb he reads as Merlin after a failed mission (owner 11/29 ruling, practiceFix1129): 13 | 0 | 0 |
| INV-M1 | hard | enforced | 2937 | R1-R2 normal vote (D3): 1595; Merlin on-team normal vote (owner 10/30): 363 | 0 | 0 |
| INV-PR1 | hard | enforced | 263 | 0 | 0 | 0 |
| INV-A1 | hard | enforced | 158 | 0 | 0 | 0 |
| INV-A2 | policy | enforced | 67 | 0 | 0 | 0 |
| INV-R1 | hard | enforced | 165 | 0 | 0 | 0 |
| INV-R2 | hard | enforced | 5 | A1/A2 contradicted (A0 only): 1 | 0 | 0 |
| INV-SB-T | hard | enforced | 45 | 已被公開證明為紅: 39; forced fifth proposal (A0 / 尾家故意表壞): 6 | 0 | 0 |
| INV-SB-K | hard | enforced | 0 | 0 | 0 | 0 |
| INV-SB-PR | hard | enforced | 0 | 0 | 0 | 0 |
| INV-SB-V | hard | enforced | 390 | 紅方已兩敗、公開必敗的隊通過就贏（站長 11/30 例外）: 72; 已被公開證明為紅: 84 | 0 | 0 |
| INV-SB-P3 | hard | enforced | 249 | 已被公開證明為紅: 102 | 0 | 0 |
| INV-SB-L1 | hard | enforced | 88 | 已被公開證明為紅: 2 | 0 | 0 |
| INV-SB-LR | hard | enforced | 1 | 已被公開證明為紅: 1 | 0 | 0 |
| INV-SB-LG | hard | enforced | 0 | 0 | 0 | 0 |
| INV-OBS | metamorphic | enforced | 8490 | 0 | 0 | 0 |

INV-W2 L1-empty fallbacks: replay 2/300 games; self-play 0/300 games
INV-B3 static scan: 0 reads of a mission result without its fail count (none)
ForwardAgent fallbacks: replay 0, probe 0, self-play 0
probe (audit "HARD" model): must fail 0/3772, holds a certain red 0/3772
elapsed 1038s
