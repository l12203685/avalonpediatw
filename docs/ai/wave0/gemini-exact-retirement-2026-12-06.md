# 阿瓦隆百科（AvalonPediaTW）Wave 0 零風險開關瘦身：精確檔案與行號刪除對照表

- **基準版本**：`main` commit `f6bdcdcf82fac2fd390848a6197b6454d88adbb6`（2026-12-06 自動化去註解全量掃描產出）
- **開關總數**：436 個（現行預設開 `140`、條件／騎士／聯盟保留 `38`、**本次 Wave 0 零風險退役 `258` 個**）
- **預期瘦身規模**：整組刪除 19 支全關回合檔（3,692 行主程式＋2,796 行配對測試）＋ 74 支核心／混合檔內死分支＋`AgentTuning.ts` 移除 258 鍵（約 3,150 行）＝ **合計約 9,600+ 行零行為改變瘦身**
- **隱私與安全聲明**：本文件僅含公開 repo 程式碼路徑、開關鍵名與行號；嚴格排除所有 `humanProfile.ts`、`community-bots/**`、`arena/**`、`packages/server/src/arena/**` 與 `exploiterProfiles.ts` 使用中的開關。

## 一、19 支全關舊回合檔：整檔刪除與外部呼叫斷點精確行號

| # | 刪除主檔（行數） | 配對測試檔（行數） | 綁定退役開關 | 外部呼叫點（檔案：import 行號 / 呼叫行號） |
| --- | --- | --- | --- | --- |
| 1 | `BlueRound40.ts` (77L) | `BlueRound40.test.ts` (176L) | 23 鍵：`beliefPendingProposal`, `percivalThumbVote40`, `vote40KeyOffL`, `vote40KeyOffM`… | `ai/GoodVoteAlt.ts` (import L19; calls L95,L170)；`ai/BlueRound33.ts` (import L24; calls L92,L105,L155) |
| 2 | `Round91.ts` (860L) | `Round91.test.ts` (325L) | 2 鍵：`lookahead91`, `lookahead91Scope` | `ai/LakePolicy.ts` (import L35; calls L277)；`ai/forward/ForwardAgent.ts` (import L114; calls L968,L1405) |
| 3 | `RsiRedBlue.ts` (167L) | `RsiRedBlue.test.ts` (190L) | 10 鍵：`loyalMimicMerlinRB`, `poolNeiHeiMixRB`, `poolNeiHeiRB`, `poolNeiHeiScopeRB`… | `ai/LakePolicy.ts` (import L21; calls L216,L456)；`ai/forward/ForwardAgent.ts` (import L112; calls L1196,L1202,L1212,L1217) |
| 4 | `Round88.ts` (305L) | `Round88.test.ts` (180L) | 3 鍵：`merlinEvAssassin88`, `merlinEvScope88`, `merlinEvTemp88` | `ai/info/core97.ts` (import L41; calls L388)；`ai/forward/ForwardAgent.ts` (import L113; calls L1683,L1687) |
| 5 | `BlueRound39.ts` (239L) | `BlueRound39.test.ts` (161L) | 4 鍵：`goodLake39`, `goodLakeHuman`, `loyalLakeHolderP42`, `loyalLakePair` | `ai/LakePolicy.ts` (import L38; calls L287)；`ai/BlueRound41.ts` (import L30; calls L55,L67,L119,L130,L145)；`ai/forward/ForwardAgent.ts` (import L80; calls L827,L1652) |
| 6 | `BlueRound41.ts` (211L) | `BlueRound41.test.ts` (152L) | 3 鍵：`goodLake41`, `merlinKeyApprove41`, `merlinKeyApprove42` | `ai/LakePolicy.ts` (import L39; calls L284)；`ai/invariants/AuditAgent.ts` (import L26; calls L168,L174)；`ai/forward/ForwardAgent.ts` (import L104; calls L1504) |
| 7 | `BlueRound32.ts` (221L) | `BlueRound32.test.ts` (134L) | 4 鍵：`goodLakeChain`, `goodLakeChainFuture`, `goodOnTeamSuspect`, `goodOnTeamSuspectKey` | `ai/LakePolicy.ts` (import L37; calls L279)；`ai/GoodCleanVote.ts` (import L14; calls L55,L135) |
| 8 | `Round89.ts` (212L) | `Round89.test.ts` (98L) | 2 鍵：`worldDM89`, `worldDM89Scope` | `ai/belief/BayesBelief.ts` (import L38; calls L885,L1066,L1199,L1205,L1445) |
| 9 | `BlueRound47.ts` (192L) | `BlueRound47.test.ts` (117L) | 6 鍵：`goodCleanLeadR4Fix47`, `lakePlanLead47`, `missedOpp47`, `r1SuccessTrust47`… | `ai/GoodRound5.ts` (import L14; calls L53,L56,L58,L59,L60,L63,L69,L70…) |
| 10 | `BlueRound30.ts` (189L) | `BlueRound30.test.ts` (191L) | 4 鍵：`goodLakeEntropy`, `loyalR2Reuse`, `merlinR2Public`, `merlinReuseNoEarly` | `ai/LakePolicy.ts` (import L36; calls L281)；`ai/forward/ForwardAgent.ts` (import L74; calls L1603,L1671) |
| 11 | `Round98.ts` (188L) | `Round98.test.ts` (140L) | 3 鍵：`engineCopyGuard98`, `engineCopyKeep98`, `overFail98a` | `arena/residual.ts` (import L22; calls L576)；`arena/knightAgent.ts` (import L17; calls L460)；`arena/imitation.ts` (import L16; calls L430)；`ai/HeuristicAgent.ts` (import L12; calls L916,L922)；`ai/forward/ForwardAgent.ts` (import L70; calls L876,L1050,L1304) |
| 12 | `Round96.ts` (171L) | `Round96.test.ts` (117L) | 4 鍵：`biteRead96`, `ownViewRisk96`, `ownViewRiskMode96`, `signal96` | `ai/forward/ForwardAgent.ts` (import L69; calls L860,L862,L1040,L1042) |
| 13 | `Round62.ts` (138L) | `Round62.test.ts` (114L) | 1 鍵：`tailRead62` | `ai/GoodRound5.ts` (import L15; calls L55) |
| 14 | `Round87.ts` (130L) | `Round87.test.ts` (145L) | 4 鍵：`merlinInnerBlackShield87`, `merlinInnerBlackShieldRate87`, `merlinInnerBlackShieldScope87`, `merlinInnerBlackShieldTemp87` | `ai/forward/ForwardAgent.ts` (import L111; calls L1189) |
| 15 | `Round63.ts` (110L) | `Round63.test.ts` (137L) | 3 鍵：`goodOnTeamState`, `innerBlackEvGate63`, `innerBlackEvGate63Mode` | `ai/BlueRound33.ts` (import L29; calls L108) |
| 16 | `Round53.ts` (96L) | `Round53.test.ts` (124L) | 1 鍵：`exactPick53` | `ai/HeuristicAgent.ts` (import L19; calls L916,L920) |
| 17 | `Round74.ts` (67L) | `Round74.test.ts` (157L) | 1 鍵：`percivalNoInfo74` | `ai/forward/ForwardAgent.ts` (import L85; calls L824)；`ai/belief/BayesBelief.ts` (import L30; calls L851,L852) |
| 18 | `RedRound46.ts` (65L) | 無 | 2 鍵：`assassinTailRead45`, `redLeadOff45` | `ai/HeuristicAgent.ts` (import L42; calls L2761)；`ai/forward/ForwardAgent.ts` (import L130; calls L1326,L1331) |
| 19 | `Round73.ts` (54L) | `Round73.test.ts` (138L) | 1 鍵：`assassinNeedTwo73` | `ai/HeuristicAgent.ts` (import L37; calls L2730,L2745,L2839,L2886)；`ai/assassin/VisibleRedProposals.ts` (import L63; calls L226)；`ai/assassin/MerlinVoteRead.ts` (import L12; calls L85)；`ai/assassin/MerlinLeadRead.ts` (import L17; calls L75,L77) |

### 刪檔前 3 個必須先抽移／確認的跨檔依賴（避雷針）

- **`Round88.ts`**：
  - `ai/info/core97.ts:L41` → `import { merlinExposure88 } from '../Round88';`
    - 呼叫點 `L388`：`const ex = merlinExposure88(obs, teams, share);`
  - `ai/forward/ForwardAgent.ts:L113` → `import { ev88Applies, ev88Team } from '../Round88';`
    - 呼叫點 `L1683`：`const ev88On = chosen.type === 'team_select' && ev88Applies(this.baseline.tuning, obs);`
    - 呼叫點 `L1687`：`return ev88Team(this.baseline.tuning, obs, team, gateOk, publicGateOk, barred88);`
- **`BlueRound30.ts`**：
  - `ai/LakePolicy.ts:L36` → `import { pickGoodLakeTargetEntropy } from './BlueRound30';`
    - 呼叫點 `L281`：`const entropyPick = pickGoodLakeTargetEntropy(tuning, obs, unknownCandidates);`
  - `ai/forward/ForwardAgent.ts:L74` → `import { loyalR2ReuseTeam, merlinR2PublicTeam } from '../BlueRound30';`
    - 呼叫點 `L1603`：`const r2Alt = loyalR2ReuseTeam(this.baseline.tuning, obs, reused, gateOk);`
    - 呼叫點 `L1671`：`const r2Pub = merlinR2PublicTeam(this.baseline.tuning, obs, styled, publicGateOk);`
- **`Round98.ts`**：
  - `arena/residual.ts:L22` → `import { sampledQuestCard98 } from '../ai/Round98';`
    - 呼叫點 `L576`：`return sampledQuestCard98(this.tuning, obs, p) ?? (p >= 0.5 ? 'fail' : 'success');`
  - `arena/knightAgent.ts:L17` → `import { loneRedCard98 } from '../ai/Round98';`
    - 呼叫點 `L460`：`const r = loneRedCard98(this.tuning, obs, v ? this.moodAct(obs, a, v) : this.residualAct(obs, a));`
  - `arena/imitation.ts:L16` → `import { sampledQuestCard98 } from '../ai/Round98';`
    - 呼叫點 `L430`：`return sampledQuestCard98(this.tuning, obs, p) ?? (p >= 0.5 ? 'fail' : 'success');`
  - `ai/HeuristicAgent.ts:L12` → `import { loneRedCard98 } from './Round98';`
    - 呼叫點 `L916`：`if (fa) return loneRedCard98(this.tuning, obs, exactPick53Team(this.tuning, obs, fa.act(obs)));`
    - 呼叫點 `L922`：`case 'quest_vote':   return loneRedCard98(this.tuning, obs, this.voteOnQuest(obs));`
  - `ai/forward/ForwardAgent.ts:L70` → `import { engineCopyGuardTeam98, overFailPairCard98 } from '../Round98';`
    - 呼叫點 `L876`：`const cg = engineCopyGuardTeam98(this.baseline.tuning, obs, act, allowed);`
    - 呼叫點 `L1050`：`const cg = engineCopyGuardTeam98(this.baseline.tuning, obs, d.action, allowed93);`
    - 呼叫點 `L1304`：`const pair98 = overFailPairCard98(this.baseline.tuning, obs);`

## 二、74 支核心檔與混合回合檔內之 Class 2 死分支精確行號（依死鍵數量排序）

| 檔案路徑（相對 `packages/server/src/ai/`） | 死鍵數 | 需刪除之開關與精確行號 |
| --- | ---: | --- |
| `belief/BayesBelief.ts` | 39 | `bayesThumbRoles` (L369,L1442)；`beliefBiteCell` (L432,L1454)；`beliefBotMissionNext` (L364,L1450)；`beliefBotTablesNext` (L360,L1449)；`beliefConventionTremble` (L530,L1404,L1462,L1464)；`beliefLakeCal40` (L493,L1462,L1464,L1474)；`beliefLakeIso41` (L495,L1251,L1462,L1464,L1475)；`beliefLakePick45` (L498,L861,L1462,L1464,L1476)；`beliefLeadTemper` (L455,L1466,L1511)；`beliefPendingProposal` (L487,L1462,L1464,L1472,L1473)；`beliefPendingSkip43` (L491,L1473,L1499)；`beliefRecalib` (L520,L525,L527,L1356,L1403…)；`beliefRecursive` (L461,L1462,L1463,L1464)；`beliefRecursiveNoLead` (L472,L1462)；`beliefStrongParts` (L1457)；`beliefThumbNoStain` (L504,L817,L1469)；`biteRead96` (L604,L610,L795,L961,L1305…)；`goodLakeEntropy` (L1519)；`goodR4TwoFail` (L1577)；`lakePickSuspicion50` (L632,L1462,L1464,L1479)；`loyalCopyCap63` (L573,L1484)；`loyalR1Spread` (L1730)；`merlinDoomedAvoidMix` (L1335)；`merlinDoomedPublic` (L408,L1324,L1333)；`merlinDoomedPublicHalf` (L403,L1325,L1338,L1339)；`merlinZoneSignal` (L391,L1446)；`missionScore68` (L585,L588,L795,L954,L1486)；`neiHeiRead95` (L595,L600,L601,L795,L958…)；`neiHeiRepeat98` (L13,L612,L617,L795,L963…)；`neiHeiRounds95` (L601,L602,L795,L959,L1488)；`ownViewKeep` (L1462,L1464,L1467)；`ownViewRounds` (L1467)；`ownViewScope` (L1467)；`percivalMorganaR1` (L422,L1452)；`r1HideBelief92` (L625,L626,L795,L969,L1462…)；`recursiveRead92` (L623,L624,L967,L1492)；`trembleConventions56b` (L536,L1370,L1405)；`winWhiten91` (L619,L622,L795,L964,L1491)；`worldDM89` (L628,L631,L885,L979,L1445…) |
| `forward/ForwardAgent.ts` | 25 | `entropyCore97` (L806,L812)；`failedReuse54` (L952)；`goodLeaderWorldPick` (L2376,L3559,L3564,L3565,L3600)；`issue238Ai04` (L1146)；`loyalLakePair` (L1090,L1105)；`loyalMimicMerlinRB` (L1201)；`loyalSetPick` (L1158)；`merlinInnerBlackShield87` (L1188)；`merlinKeyApprove42` (L1508)；`merlinPublicPipeline` (L1648)；`merlinZoneSignal` (L1730)；`missionJoint56` (L910)；`mpOwnRead81` (L97,L1342)；`percivalLoyalStyle` (L1612)；`poolNeiHeiRB` (L1195)；`r1ReuseRate49` (L865,L943)；`redCrowdWhite65` (L92,L1365,L1376)；`redHideMidRB` (L1216)；`redHumanVote` (L1173)；`redMatchPointApprove` (L102,L1174,L1180,L1247)；`redSelfOnTeam` (L3075)；`redSelfOnTeamHalf` (L3075)；`reuseByVotes` (L2344)；`spreadLeadRB` (L1207)；`teamPassRank` (L667,L1935,L3043,L3071,L3481) |
| `MerlinLoyalStyle.ts` | 17 | `bayesThumbRoles` (L427)；`beliefBotMissionNext` (L60,L270,L312,L379,L427…)；`beliefBotTablesNext` (L60,L270,L312,L379,L427…)；`merlinDoomedAvoid` (L289,L300)；`merlinDoomedPublic` (L241,L251,L252,L290)；`merlinDoomedPublicHalf` (L259)；`merlinLoyalCover` (L391,L393)；`merlinPublicPipeline` (L70,L74)；`merlinPublicTieBreak` (L62,L272,L314)；`merlinReuseNoEarly` (L192)；`merlinReusePublic` (L350,L354)；`merlinReuseSkip` (L337,L340)；`merlinVoteCover` (L449,L458)；`ownViewKeep` (L56,L59,L266,L269,L308…)；`ownViewRounds` (L56,L266,L308,L364)；`ownViewScope` (L56,L266,L308,L364)；`percivalLoyalStyle` (L421) |
| `BlueRound33.ts` | 13 | `beliefRecursive` (L7,L14,L100)；`goodBayesFsReuse` (L133)；`goodBayesR4Mix` (L87)；`goodLakeChain` (L8)；`goodLakeChainFuture` (L8)；`goodR4White` (L146,L148)；`goodR5NoWhite` (L151)；`innerBlackBar84` (L30,L105)；`innerBlackEvGate63Mode` (L110)；`loyalR1Spread` (L10,L14,L201,L279,L297)；`merlinReuseNoEarly` (L4,L12)；`ownViewKeep` (L253)；`percivalThumbVote40` (L24,L92) |
| `LakePolicy.ts` | 10 | `evilLakeClaimAlwaysGood` (L493)；`goodLakeHuman` (L298)；`goodLakeTieSpread` (L298)；`merlinLakeLoyal` (L239)；`oberonLakeSeeksTeammates` (L622,L662,L673,L771)；`percivalLakeGuard39` (L136,L144)；`redLakeCoverRB` (L456)；`redLakeFrameRB` (L456)；`redLakeLoyal` (L327)；`redLakeShowBadRB` (L215) |
| `BlueRound38.ts` | 10 | `goodEarlyVote` (L219,L223)；`goodFourthWhite` (L170,L174)；`goodLakeHuman` (L272,L284)；`goodOnTeamState` (L13,L125,L132)；`merlinOwnWhite` (L203,L207)；`ownViewRounds` (L39)；`ownViewScope` (L39)；`percivalLakeNoMorgana` (L271,L277)；`percivalMerlinWhite` (L187,L191)；`percivalThumbRead` (L12,L78) |
| `HeuristicAgent.ts` | 9 | `assassinDerivability50` (L2740)；`assassinFailReuse86` (L2841,L2888)；`assassinLeadReadBot` (L2743)；`assassinSight71` (L13,L2717)；`assassinTailRead45` (L2758)；`assassinVisibleRedLikelihood` (L2835,L2881)；`assassinWorldLineOwn75` (L804)；`r2Lead72` (L852,L895)；`r5Lead70` (L850,L887) |
| `Round97.ts` | 7 | `biteRead96` (L6)；`entropyCascade97` (L13,L68)；`entropyCore97` (L2,L5,L55)；`entropyGamma97` (L27,L66)；`merlinCK97` (L10,L15,L82,L112,L178…)；`neiHeiRead95` (L7)；`roleCK97` (L20,L82,L113,L247) |
| `GoodCleanVote.ts` | 7 | `goodCleanVoteLoyalOnly` (L46)；`goodCleanVotePercivalOnly` (L45)；`goodKeyVoteHalf` (L109,L112,L127)；`goodR4TwoFail` (L16,L23,L27)；`goodTailCleanR3` (L95,L99)；`goodTailVoteLoyalOnly` (L70)；`goodTailVotePercival` (L73) |
| `Round92.ts` | 6 | `branch92` (L13,L38,L119,L124)；`branch92Rule` (L15,L186)；`infoCont92` (L11,L119,L123)；`infoScope92` (L9,L16,L127)；`recursiveRead92` (L26)；`tablePlan92` (L17,L215,L218) |
| `BlueRound49.ts` | 5 | `earlyWhite49Mix` (L63,L69)；`goodCleanLeadR4Fix47` (L7)；`goodCleanLeadR4Fix49` (L7)；`lakePlanLead47` (L13)；`r1ReuseRate49` (L4,L31,L43) |
| `GoodRound5.ts` | 5 | `goodCleanLeadR4Fix47` (L56)；`goodCleanLeadR4Fix49` (L58)；`lakePlanLead47` (L59,L79)；`percivalCleanNoThumbs` (L49)；`percivalCleanNoThumbsEarly` (L49) |
| `RedRound25.ts` | 5 | `goodLeadConsistent` (L25)；`oberonBiteReject` (L21,L86,L88)；`redLeadConsistent` (L24)；`redMatchPointApprove` (L19,L161,L164,L165)；`redReuseExact` (L26,L136,L138) |
| `Round68.ts` | 5 | `lakeChain68Good` (L9,L60)；`lakeChain68Mix` (L13,L70)；`lakeChain68Roles` (L12,L63)；`lakeUntainted51` (L14)；`missionScore68` (L20,L111) |
| `RedRound4.ts` | 5 | `ownViewKeep` (L65)；`redCleanLookBot` (L65)；`redDivisionVote` (L13,L110,L113)；`redFavoriteMate` (L19,L160)；`redTwoLines` (L21,L161) |
| `Round94.ts` | 5 | `r12Respect94` (L19,L278,L289,L292)；`r12RespectRoles94` (L23,L294)；`r12RespectScope94` (L19,L23,L281)；`redBreak94` (L12,L231,L234)；`redBreakScope94` (L14,L16,L40,L220) |
| `explain.ts` | 4 | `assassinNeedTwo73` (L791)；`assassinVisibleRedLikelihood` (L782)；`entropyCore97` (L59,L506)；`ownViewKeep` (L140) |
| `Round70.ts` | 4 | `beliefRecalib` (L9)；`missionScore68` (L9)；`r5Lead70` (L11,L28,L42,L44,L45)；`r5Lead70Temper` (L13,L47) |
| `Realism91.ts` | 4 | `branch91` (L14,L90)；`ironBite91` (L11,L89)；`loyalReuse91` (L25,L208)；`winWhiten91` (L24) |
| `Round84.ts` | 4 | `earlyGoNear84` (L21,L161)；`earlyGoOn84` (L23,L44,L149)；`earlyGoScope84` (L25,L151,L177,L178)；`innerBlackBar84` (L24,L44,L172,L174,L175) |
| `Round85.ts` | 4 | `failTest85` (L27,L33,L125,L136,L144…)；`failTest85Scope` (L29,L138)；`loyalR2Reuse` (L20)；`r1Split85Scope` (L21,L80,L96) |
| `Issue238Exp.ts` | 4 | `issue238Ai01` (L9,L128)；`issue238Ai02` (L11,L170)；`issue238Ai03` (L13,L234)；`issue238Ai04` (L15,L317,L356) |
| `Round83.ts` | 4 | `merlinGatedThumbA83` (L21,L67)；`merlinGatedThumbB83` (L21,L68)；`merlinGatedThumbLake83` (L13,L69)；`merlinGatedThumbScope83` (L22,L190) |
| `Round76.ts` | 4 | `onTeamR4Key76` (L12,L16,L37,L48,L60)；`onTeamR4Open76` (L13,L16,L37,L48,L60)；`onTeamR4Prov76` (L17,L21,L37,L41,L45)；`onTeamR4Soft76` (L14,L37,L63) |
| `Round78.ts` | 4 | `r4KeyFail78` (L17,L45,L50,L75,L79)；`r4KeyFail78Roles` (L19,L76,L81)；`redPairAlways78` (L25,L45,L50,L153,L164)；`redPairOne78Who` (L21,L171) |
| `RedRound29.ts` | 4 | `redLakeHuman` (L19,L186,L191)；`redSelfOnTeam` (L14)；`redStackHide` (L11,L66,L71)；`redTailVote` (L17,L110,L112) |
| `assassin/VisibleRedProposals.ts` | 3 | `assassinFailReuse86` (L249)；`assassinNeedTwo73` (L251)；`assassinVisibleRedLikelihood` (L35) |
| `BlueRound34.ts` | 3 | `beliefRecursive` (L41)；`loyalR1Spread` (L4,L5)；`ownViewKeep` (L41) |
| `info/read97.ts` | 3 | `biteRead96` (L4,L8,L10,L17)；`entropyCore97` (L2,L10,L14)；`neiHeiRead95` (L6,L8,L10,L19) |
| `info/core97.ts` | 3 | `entropyCore97` (L5)；`merlinCK97` (L105)；`roleCK97` (L107) |
| `GoodVoteAlt.ts` | 3 | `goodVoteAlt` (L11,L70,L74)；`goodVoteAltLast` (L78)；`loyalTailWhiteLambda` (L152) |
| `Round51.ts` | 3 | `lakeUntainted51` (L98,L108)；`leaderOppVote51DeltaOut` (L19,L65)；`leaderOppVoteRed51` (L20,L85,L87) |
| `BlueRound37.ts` | 3 | `loyalR2ViewKeep` (L12,L76)；`loyalSetPick` (L145,L182)；`percivalThumbSure` (L13,L97,L99) |
| `Round58.ts` | 3 | `merlinForcedThumbGate64` (L122)；`merlinForecast64` (L120,L140)；`merlinPublicThumbScope58` (L15,L41) |
| `Round64.ts` | 3 | `merlinForcedThumbGate64` (L14,L162)；`merlinForecast64` (L7,L125,L162)；`merlinPublicThumbScope58` (L16) |
| `Round82.ts` | 3 | `merlinLakeLoyal` (L19)；`merlinLakeMix82` (L18,L96,L98)；`merlinTierCoverScope82` (L14,L40,L71) |
| `Round81.ts` | 3 | `mpOwnRead81` (L12,L40,L42,L71,L72…)；`mpOwnRead81Scope` (L15,L40,L45,L77)；`oberonNormalRate81` (L19,L82,L87) |
| `Round72.ts` | 3 | `r2Lead72` (L11,L30,L47,L49,L50)；`r2Lead72Temper` (L13,L52)；`r5Lead70` (L19) |
| `RedRound27.ts` | 3 | `redHumanVote` (L15,L183,L187)；`redLakeLoyal` (L22)；`redMatchPointApprove` (L20,L203,L207) |
| `Round50.ts` | 2 | `assassinDerivability50` (L20,L141)；`lakePickSuspicion50` (L23,L144) |
| `invariants/AuditAgent.ts` | 2 | `assassinNeedTwo73` (L42,L43,L139)；`goodLake41` (L58) |
| `invariants/checks.ts` | 2 | `assassinNeedTwo73` (L71,L72,L554)；`goodLake41` (L628) |
| `Round71.ts` | 2 | `assassinSight71` (L12,L40,L41,L42)；`redR5Red71Scope` (L26,L50,L54,L77) |
| `belief/BeliefOptions.ts` | 2 | `bayesThumbRoles` (L48,L49,L68,L88)；`merlinZoneSignal` (L54,L55,L68,L91) |
| `belief/Certainty.ts` | 2 | `beliefConventionTremble` (L306)；`trembleConventions56b` (L311) |
| `types.ts` | 2 | `beliefPendingProposal` (L103)；`redTailVote` (L98) |
| `BlueRound39Percival.ts` | 2 | `beliefThumbNoStain` (L4)；`percivalThumbRead` (L4) |
| `Round93.ts` | 2 | `exactCopyRoles93` (L26,L233)；`ironBite93` (L14,L37,L44,L126,L129) |
| `GoodLakeInfo.ts` | 2 | `goodLake39` (L251)；`goodLakeTieSpread` (L313) |
| `GoodLeadConsistent.ts` | 2 | `goodLeadConsistent` (L16,L27,L38,L64,L71)；`redLeadConsistent` (L31) |
| `Round86.ts` | 2 | `lakePickSuspicion50` (L20)；`r1ReuseRate49` (L20) |
| `Round90.ts` | 2 | `mlAssassin90` (L16,L168)；`mlBelief90Scope` (L14,L71) |
| `Round69.ts` | 2 | `redCrowdWhite65` (L7)；`redKeyCrowd69Tau` (L18,L94) |
| `RedRound2.ts` | 2 | `redHideEarly` (L4,L15,L19,L45)；`redHideReuse` (L59,L64) |
| `assassin/MerlinLeadRead.ts` | 1 | `assassinLeadReadBot` (L58) |
| `assassin/AssassinModel.ts` | 1 | `assassinSight71` (L71) |
| `Round75.ts` | 1 | `assassinWorldLineOwn75` (L12,L65) |
| `BlueRound35.ts` | 1 | `beliefRecursive` (L5,L57) |
| `infl/recursiveRead.ts` | 1 | `beliefRecursive` (L2,L54,L361) |
| `belief/bite96.ts` | 1 | `biteRead96` (L2) |
| `Round54.ts` | 1 | `failedReuse54` (L15,L67,L78) |
| `BlueRound43.ts` | 1 | `loyalFresh43Tau` (L71) |
| `Round77.ts` | 1 | `merlinCoverScope77` (L15,L36,L38,L52,L65…) |
| `Round80.ts` | 1 | `merlinLoyalFreeScope80` (L16,L39,L121) |
| `Round56.ts` | 1 | `missionJoint56` (L14,L42,L44,L75,L82) |
| `Round95.ts` | 1 | `neiHeiRead95` (L12) |
| `belief/neiHeiRepeat98.ts` | 1 | `neiHeiRepeat98` (L2) |
| `Round59.ts` | 1 | `onTeamVote59R3` (L11,L29) |
| `Round66.ts` | 1 | `r2InnerBlack66Mix` (L19,L71) |
| `belief/levelK92.ts` | 1 | `recursiveRead92` (L2) |
| `Round65.ts` | 1 | `redCrowdWhite65` (L10,L53,L56,L57) |
| `Round67.ts` | 1 | `redEarlyBlack67Scope` (L15,L47) |
| `RedVoteCamouflage.ts` | 1 | `redLoyalLeadEarly` (L86,L93) |
| `TeamReuse.ts` | 1 | `reuseByVotes` (L199) |

## 三、嚴格保護不可誤刪清單（Class 3，共 38 個條件／騎士／聯盟開關）

以下開關雖在 `DEFAULT_AGENT_TUNING` 為 `0` / `false`，但被 `humanProfile.ts`、`community-bots/**`、`arena/**` 或 `exploiterProfiles.ts` 實際使用，**Wave 0 嚴禁移除**：

`assassinLakeRead`, `assassinPath61`, `assassinTierSoft86`, `assassinVoteEps`, `beliefPolicyVotes`, `blueVoteTemper57`, `copyDiscount55`, `copyFreq55b`, `copyRepeat55b`, `goLike56`, `lakeChain68`, `lakeChain68Scope`, `merlinCover77`, `merlinLoyalFree80`, `merlinOwnRank58`, `merlinTierCover82`, `missionRole56`, `mlBelief90`, `neiHeiConsistency95`, `oberonNormalVote`, `oberonR1AlwaysFail64`, `onTeamVote59`, `overFail98b`, `overFail98c`, `r1Ride86`, `r1Split85`, `r2InnerBlack66`, `r2InnerBlack66Roles`, `redCleanApprove`, `redCleanWhite`, `redKeyCrowd69`, `redR2Lead61`, `redR5Red71`, `redRankOrderR2Fix45`, `redTailWhite84`, `splitMix86`, `thumbBlend74`, `worldShareBelief`

## 四、Wave 0 全部 258 個退役開關總表（附 `AgentTuning.ts` 精確行號）

| 開關鍵名 | `DEFAULT_AGENT_TUNING` 預設值與行號 | `AgentTuning.ts` 全部出現行號 |
| --- | --- | --- |
| `assassinDerivability50` | `0` (L3285) | L1288,L2255,L2695,L3285,L3728,L5033,L5307 |
| `assassinFailReuse86` | `0` (L3384) | L1649,L2353,L2793,L3384,L3826,L4611,L4613,L4614,L5307 |
| `assassinLeadReadBot` | `false` (L3150) | L541,L2120,L2560,L3150,L3593 |
| `assassinNeedTwo73` | `0` (L3348) | L1518,L2317,L2757,L3348,L3790,L4901,L4903,L4904,L5307 |
| `assassinSight71` | `0` (L3339) | L1486,L2309,L2749,L3339,L3782,L4916,L4918,L4919,L5307 |
| `assassinTailRead45` | `0` (L3274) | L1250,L1286,L2244,L2684,L3274,L3717,L5061,L5063,L5064,L5307 |
| `assassinVisibleRedLikelihood` | `false` (L3116) | L129,L388,L2086,L2526,L3073,L3116,L3559 |
| `assassinWorldLineOwn75` | `0` (L3342) | L1497,L2311,L2751,L3342,L3784,L4911,L4913,L4914,L5307 |
| `bayesThumbRoles` | `false` (L3126) | L433,L2096,L2536,L3126,L3569 |
| `beliefBiteCell` | `0` (L3192) | L834,L2162,L2602,L3192,L3635,L4098,L4100,L4101,L5307 |
| `beliefBotMissionNext` | `false` (L3165) | L631,L2135,L2575,L3165,L3608 |
| `beliefBotTablesNext` | `false` (L3145) | L519,L2115,L2555,L3145,L3588 |
| `beliefConventionTremble` | `0` (L3268) | L1231,L1233,L1234,L2238,L2678,L3268,L3711,L5086,L5088,L5089,L5307 |
| `beliefLakeCal40` | `0` (L3479) | L1899,L2446,L2888,L3479,L3919,L4379,L4381,L4382,L5307 |
| `beliefLakeIso41` | `0` (L3266) | L1220,L2236,L2676,L3266,L3709,L5096,L5098,L5099,L5307 |
| `beliefLakePick45` | `0` (L3272) | L1246,L2242,L2682,L3272,L3715,L5055,L5056,L5307 |
| `beliefLeadTemper` | `0` (L3212) | L945,L2182,L2622,L3212,L3655,L4128,L5307 |
| `beliefPendingProposal` | `false` (L3258) | L1195,L1240,L1242,L2228,L2668,L3258,L3701 |
| `beliefPendingSkip43` | `0` (L3271) | L1244,L2241,L2681,L3271,L3714,L5071,L5073,L5074,L5307 |
| `beliefRecalib` | `0` (L3267) | L1226,L2237,L2677,L3267,L3710,L5081,L5083,L5084,L5307 |
| `beliefRecursive` | `0` (L3521) | L1963,L1967,L1968,L1983,L1987,L2027,L2488,L2930,L3521,L3961,L4153,L4155,L4156,L5307 |
| `beliefRecursiveNoLead` | `false` (L3513) | L1968,L1985,L2480,L2922,L3513,L3953 |
| `beliefStrongParts` | `0` (L3209) | L925,L2179,L2619,L3209,L3652,L4123,L4125,L4126,L5307 |
| `beliefThumbNoStain` | `false` (L3242) | L1110,L2212,L2652,L3242,L3685 |
| `biteRead96` | `0` (L3433) | L1786,L1787,L2402,L2842,L3433,L3875,L4718 |
| `branch91` | `0` (L3394) | L1690,L1691,L2363,L2803,L3394,L3836,L4809,L5307 |
| `branch92` | `0` (L3402) | L1717,L1718,L2371,L2811,L3402,L3844,L4798,L4800,L4801,L5307 |
| `branch92Rule` | `0` (L3403) | L1719,L1720,L2372,L2812,L3403,L3845,L4803,L4804,L5307 |
| `earlyGoNear84` | `0` (L3376) | L1626,L2345,L2785,L3376,L3818,L4575,L4576,L5307 |
| `earlyGoOn84` | `0` (L3375) | L1624,L2344,L2784,L3375,L3817,L4575,L4576,L5307 |
| `earlyGoScope84` | `0` (L3377) | L1628,L2346,L2786,L3377,L3819,L4595,L4597,L5307 |
| `earlyWhite49Mix` | `0` (L3290) | L1301,L2260,L2700,L3290,L3733,L5028,L5030,L5031,L5307 |
| `engineCopyGuard98` | `0` (L3457) | L1832,L1833,L1836,L2424,L2866,L3457,L3897,L4713,L4714,L5307 |
| `engineCopyKeep98` | `0` (L3458) | L1836,L1837,L2425,L2867,L3458,L3898,L4713,L5307 |
| `entropyCascade97` | `0` (L3448) | L1794,L1812,L1813,L2415,L2857,L3448,L3888,L4748,L5310 |
| `entropyCore97` | `0` (L3437) | L1794,L1795,L1796,L1798,L1800,L1802,L1804,L1806,L1808,L1810,L1812,L2406,L2846,L3437,L3879,L4728,L4730,L4731,L5309 |
| `entropyGamma97` | `0` (L3446) | L1808,L1809,L2413,L2855,L3446,L3886,L4748,L5310 |
| `evilLakeClaimAlwaysGood` | `false` (L3089) | L9,L29,L174,L2059,L2499,L2952,L3089,L3532 |
| `exactCopyRoles93` | `0` (L3411) | L1731,L1732,L2380,L2820,L3411,L3853,L4783,L4785,L4786,L5307 |
| `exactPick53` | `0` (L3299) | L1346,L2269,L2709,L3299,L3742,L5008,L5010,L5011,L5307 |
| `failTest85` | `0` (L3466) | L1854,L1855,L2433,L2875,L3466,L3906,L4851,L4853,L4854,L5307 |
| `failTest85Scope` | `0` (L3467) | L1856,L2434,L2876,L3467,L3907,L4856,L4858,L4859,L5307 |
| `failedReuse54` | `0` (L3298) | L1340,L2268,L2708,L3298,L3741,L4439,L4441,L4442,L5307 |
| `goodBayesFsReuse` | `0` (L3254) | L1174,L2224,L2664,L3254,L3697,L5151,L5152,L5307 |
| `goodBayesR4Mix` | `false` (L3509) | L1965,L2476,L2918,L3509,L3949 |
| `goodCleanLeadR4Fix47` | `0` (L3282) | L1266,L2252,L2692,L3282,L3725,L5050,L5052,L5053,L5307 |
| `goodCleanLeadR4Fix49` | `0` (L3288) | L1297,L2258,L2698,L3288,L3731,L5044,L5045,L5307 |
| `goodCleanVoteLoyalOnly` | `false` (L3129) | L451,L2099,L2539,L3129,L3572 |
| `goodCleanVotePercivalOnly` | `false` (L3130) | L453,L2100,L2540,L3130,L3573 |
| `goodEarlyVote` | `0` (L3259) | L1200,L2229,L2669,L3259,L3702,L5121,L5307 |
| `goodFourthWhite` | `0` (L3247) | L1140,L2217,L2657,L3247,L3690,L5121,L5307 |
| `goodKeyVoteHalf` | `0` (L3179) | L741,L2149,L2589,L3179,L3622,L4078,L4080,L4081,L5307 |
| `goodLake39` | `0` (L3506) | L1953,L2473,L2915,L3506,L3946,L4243,L4245,L4246,L5307 |
| `goodLake41` | `0` (L3478) | L1897,L2445,L2887,L3478,L3918,L4384,L4386,L4387,L5307 |
| `goodLakeChain` | `0` (L3525) | L2034,L2051,L2492,L2934,L3525,L3965,L4133,L4135,L4136,L5307 |
| `goodLakeChainFuture` | `0` (L3523) | L2037,L2490,L2932,L3523,L3963,L4143,L4145,L4146,L5307 |
| `goodLakeEntropy` | `0` (L3230) | L1054,L2048,L2200,L2640,L3230,L3673,L5166,L5168,L5169,L5307 |
| `goodLakeHuman` | `0` (L3261) | L1210,L2231,L2671,L3261,L3704,L5121,L5307 |
| `goodLakeTieSpread` | `false` (L3234) | L1075,L2204,L2644,L3234,L3677 |
| `goodLeadConsistent` | `0` (L3190) | L823,L2160,L2600,L3190,L3633,L5196,L5198,L5199,L5307 |
| `goodLeaderWorldPick` | `0` (L3120) | L414,L2090,L2530,L3120,L3563,L3998,L4000,L4001,L5316 |
| `goodOnTeamState` | `0` (L3244) | L1121,L2214,L2654,L3244,L3687,L4238,L5307 |
| `goodOnTeamSuspect` | `0` (L3524) | L2029,L2044,L2491,L2933,L3524,L3964,L4138,L4140,L4141,L5307 |
| `goodOnTeamSuspectKey` | `0` (L3522) | L2032,L2489,L2931,L3522,L3962,L4148,L4150,L4151,L5307 |
| `goodR4TwoFail` | `0` (L3186) | L797,L2156,L2596,L3186,L3629,L5206,L5208,L5209,L5307 |
| `goodR4White` | `0` (L3260) | L1205,L2230,L2670,L3260,L3703,L5126,L5127,L5307 |
| `goodR5NoWhite` | `false` (L3248) | L1142,L2218,L2658,L3248,L3691 |
| `goodTailCleanR3` | `0` (L3187) | L803,L2157,L2597,L3187,L3630,L4093,L5307 |
| `goodTailVoteLoyalOnly` | `false` (L3166) | L633,L2136,L2576,L3166,L3609 |
| `goodTailVotePercival` | `0` (L3167) | L638,L2137,L2577,L3167,L3610,L4008,L4010,L4011,L5307 |
| `goodVoteAlt` | `0` (L3201) | L885,L886,L2171,L2611,L3201,L3644,L4118,L5307 |
| `goodVoteAltLast` | `false` (L3202) | L887,L2172,L2612,L3202,L3645 |
| `infoCont92` | `0` (L3400) | L1713,L1714,L2369,L2809,L3400,L3842,L4647,L5307 |
| `infoScope92` | `0` (L3401) | L1715,L1716,L2370,L2810,L3401,L3843,L4803,L4804,L5307 |
| `innerBlackBar84` | `0` (L3378) | L1630,L2347,L2787,L3378,L3820,L4575,L4576,L5307 |
| `innerBlackEvGate63` | `0` (L3475) | L1887,L1888,L2442,L2884,L3475,L3915,L4972,L4974,L4975,L5307 |
| `innerBlackEvGate63Mode` | `0` (L3476) | L1889,L2443,L2885,L3476,L3916,L4977,L4981,L5307 |
| `ironBite91` | `0` (L3393) | L1687,L1689,L2362,L2802,L3393,L3835,L4809,L5307 |
| `ironBite93` | `0` (L3408) | L1725,L1726,L2377,L2817,L3408,L3850,L4773,L4775,L4776,L5307 |
| `issue238Ai01` | `0` (L3460) | L1700,L1701,L2427,L2869,L3460,L3900,L4825,L4826,L5307 |
| `issue238Ai02` | `0` (L3461) | L1702,L1703,L2428,L2870,L3461,L3901,L4825,L4826,L5307 |
| `issue238Ai03` | `0` (L3462) | L1704,L1705,L2429,L2871,L3462,L3902,L4825,L5307 |
| `issue238Ai04` | `0` (L3463) | L1706,L1707,L2430,L2872,L3463,L3903,L4831,L4833,L4834,L5307 |
| `lakeChain68Good` | `0` (L3328) | L1452,L2298,L2738,L3328,L3771,L4946,L5307 |
| `lakeChain68Mix` | `0` (L3331) | L1458,L2301,L2741,L3331,L3774,L4941,L4943,L4944,L5307 |
| `lakeChain68Roles` | `0` (L3330) | L1456,L2300,L2740,L3330,L3773,L4951,L4952,L4953,L5307 |
| `lakePickSuspicion50` | `0` (L3284) | L1281,L2254,L2694,L3284,L3727,L5039,L5041,L5307 |
| `lakePlanLead47` | `0` (L3281) | L1264,L2251,L2691,L3281,L3724,L4394,L4396,L4397,L5307 |
| `lakeUntainted51` | `0` (L3295) | L1316,L2265,L2705,L3295,L3738,L5018,L5020,L5021,L5307 |
| `leaderOppVote51DeltaOut` | `0` (L3293) | L1305,L1312,L2263,L2703,L3293,L3736,L5023,L5307 |
| `leaderOppVoteRed51` | `0` (L3294) | L1314,L2264,L2704,L3294,L3737,L5023,L5024,L5307 |
| `lookahead91` | `0` (L3389) | L1670,L1671,L2358,L2798,L3389,L3831,L4632,L4634,L4635,L5307 |
| `lookahead91Scope` | `0` (L3390) | L1672,L2359,L2799,L3390,L3832,L4637,L4639,L4640,L5307 |
| `loyalCopyCap63` | `0` (L3477) | L1895,L2444,L2886,L3477,L3917,L4977,L4979,L4981,L5307 |
| `loyalFresh43Tau` | `0` (L3262) | L1212,L1213,L2232,L2672,L3262,L3705,L5116,L5118,L5119,L5307 |
| `loyalLakeHolderP42` | `0` (L3270) | L1238,L2240,L2680,L3270,L3713,L5076,L5078,L5079,L5307 |
| `loyalLakePair` | `0` (L3503) | L1237,L1947,L2470,L2912,L3503,L3943,L4259,L4261,L4262,L5307 |
| `loyalMimicMerlinRB` | `0` (L3432) | L1785,L2401,L2841,L3432,L3874,L4682,L4683,L5307 |
| `loyalR1Spread` | `0` (L3515) | L1996,L2482,L2924,L3515,L3955,L4183,L4185,L4186,L5307 |
| `loyalR2Reuse` | `0` (L3227) | L1037,L1045,L1046,L1845,L2197,L2637,L3227,L3670,L5171,L5173,L5174,L5307 |
| `loyalR2ViewKeep` | `0` (L3236) | L1085,L2206,L2646,L3236,L3679,L4208,L4210,L4211,L5307 |
| `loyalReuse91` | `0` (L3398) | L1698,L1699,L2367,L2807,L3398,L3840,L4809,L4810,L5307 |
| `loyalSetPick` | `0` (L3235) | L1080,L2205,L2645,L3235,L3678,L4213,L4215,L4216,L5307 |
| `loyalTailWhiteLambda` | `0` (L3204) | L892,L899,L2174,L2614,L3204,L3647,L4118,L5307 |
| `merlinCK97` | `0` (L3449) | L1814,L1816,L2416,L2858,L3449,L3889,L4743,L4745,L4746,L5309 |
| `merlinCoverScope77` | `0` (L3356) | L1555,L2325,L2765,L3356,L3798,L4540,L4542,L4543,L5307 |
| `merlinDoomedAvoid` | `0` (L3184) | L785,L787,L2154,L2594,L3184,L3627,L4093,L5307 |
| `merlinDoomedAvoidMix` | `0` (L3185) | L790,L2155,L2595,L3185,L3628,L4093,L5307 |
| `merlinDoomedPublic` | `0` (L3180) | L751,L753,L754,L755,L779,L783,L788,L2150,L2590,L3180,L3623,L4088,L4090,L4091,L5307 |
| `merlinDoomedPublicHalf` | `false` (L3181) | L758,L2151,L2591,L3181,L3624 |
| `merlinEvAssassin88` | `0` (L3472) | L1872,L1874,L1879,L2439,L2881,L3472,L3912,L4585,L4587,L4588,L5307 |
| `merlinEvScope88` | `0` (L3473) | L1878,L2440,L2882,L3473,L3913,L4590,L4592,L4593,L5307 |
| `merlinEvTemp88` | `0` (L3474) | L1880,L2441,L2883,L3474,L3914,L4580,L4582,L4583,L5307 |
| `merlinForcedThumbGate64` | `0` (L3318) | L1430,L2288,L2728,L3318,L3761,L4967,L4969,L4970,L5307 |
| `merlinForecast64` | `0` (L3317) | L1428,L2287,L2727,L3317,L3760,L4464,L5307 |
| `merlinGatedThumbA83` | `0` (L3368) | L1599,L1604,L2337,L2777,L3368,L3810,L4570,L5307 |
| `merlinGatedThumbB83` | `0` (L3369) | L1599,L1606,L2338,L2778,L3369,L3811,L4570,L5307 |
| `merlinGatedThumbLake83` | `0` (L3370) | L1608,L2339,L2779,L3370,L3812,L4570,L5307 |
| `merlinGatedThumbScope83` | `0` (L3371) | L1610,L2340,L2780,L3371,L3813,L4886,L4888,L4889,L5307 |
| `merlinInnerBlackShield87` | `0` (L3468) | L1861,L1862,L1864,L1866,L2435,L2877,L3468,L3908,L4866,L4867,L5307 |
| `merlinInnerBlackShieldRate87` | `0` (L3470) | L1865,L2437,L2879,L3470,L3910,L4866,L5307 |
| `merlinInnerBlackShieldScope87` | `0` (L3471) | L1867,L2438,L2880,L3471,L3911,L4871,L4873,L4874,L5307 |
| `merlinInnerBlackShieldTemp87` | `0` (L3469) | L1863,L2436,L2878,L3469,L3909,L4866,L5307 |
| `merlinKeyApprove41` | `0` (L3265) | L1215,L1218,L2235,L2675,L3265,L3708,L5101,L5103,L5104,L5307 |
| `merlinKeyApprove42` | `0` (L3264) | L1216,L2234,L2674,L3264,L3707,L5106,L5108,L5109,L5307 |
| `merlinLakeLoyal` | `false` (L3162) | L612,L1594,L2132,L2572,L3162,L3605 |
| `merlinLakeMix82` | `0` (L3366) | L1595,L2335,L2775,L3366,L3808,L4565,L5307 |
| `merlinLoyalCover` | `0` (L3143) | L505,L2113,L2553,L3143,L3586,L4033,L4035,L4036,L5307 |
| `merlinLoyalFreeScope80` | `0` (L3363) | L1586,L2332,L2772,L3363,L3805,L4896,L4898,L4899,L5307 |
| `merlinOwnWhite` | `0` (L3249) | L1147,L2219,L2659,L3249,L3692,L5126,L5127,L5307 |
| `merlinPublicPipeline` | `0` (L3255) | L1181,L2225,L2665,L3255,L3698,L5146,L5148,L5149,L5307 |
| `merlinPublicThumbScope58` | `0` (L3310) | L1398,L2280,L2720,L3310,L3753,L4449,L4451,L4452,L5307 |
| `merlinPublicTieBreak` | `false` (L3257) | L1190,L2227,L2667,L3257,L3700 |
| `merlinR2Public` | `false` (L3229) | L1048,L2199,L2639,L3229,L3672 |
| `merlinReuseNoEarly` | `false` (L3215) | L537,L708,L905,L912,L963,L965,L2185,L2625,L3215,L3658 |
| `merlinReusePublic` | `false` (L3178) | L735,L2148,L2588,L3178,L3621 |
| `merlinReuseSkip` | `0` (L3177) | L714,L729,L2147,L2587,L3177,L3620,L4083,L4085,L4086,L5307 |
| `merlinTierCoverScope82` | `0` (L3365) | L1593,L2334,L2774,L3365,L3807,L4891,L4893,L4894,L5307 |
| `merlinVoteCover` | `0` (L3142) | L500,L2112,L2552,L3142,L3585,L4038,L4040,L4041,L5307 |
| `merlinZoneSignal` | `false` (L3151) | L547,L2121,L2561,L3151,L3594 |
| `missedOpp47` | `0` (L3277) | L1256,L2247,L2687,L3277,L3720,L4389,L5307 |
| `missionJoint56` | `0` (L3304) | L1371,L2274,L2714,L3304,L3747,L4409,L4411,L4412,L5307 |
| `missionScore68` | `0` (L3332) | L1460,L2302,L2742,L3332,L3775,L4951,L5307 |
| `mlAssassin90` | `0` (L3388) | L1664,L2357,L2797,L3388,L3830,L4621,L5307 |
| `mlBelief90Scope` | `0` (L3387) | L1659,L2356,L2796,L3387,L3829,L4627,L4629,L4630,L5307 |
| `mpOwnRead81` | `0` (L3345) | L1509,L1510,L2314,L2754,L3345,L3787,L4504,L4505,L5307 |
| `mpOwnRead81Scope` | `0` (L3346) | L1511,L2315,L2755,L3346,L3788,L4509,L4511,L4512,L5307 |
| `neiHeiRead95` | `0` (L3420) | L1749,L1750,L1751,L2389,L2829,L3420,L3862,L4662,L4664,L4665,L5307 |
| `neiHeiRepeat98` | `0` (L3459) | L1834,L1835,L2426,L2868,L3459,L3899,L4708,L4710,L4711,L5307 |
| `neiHeiRounds95` | `0` (L3421) | L1751,L1752,L2390,L2830,L3421,L3863,L4667,L4669,L4670,L5307 |
| `oberonBiteReject` | `0` (L3197) | L864,L2167,L2607,L3197,L3640,L4103,L4105,L4106,L5307 |
| `oberonLakeSeeksTeammates` | `false` (L3096) | L38,L212,L2066,L2506,L2988,L3096,L3539 |
| `oberonNormalRate81` | `0` (L3347) | L1513,L2316,L2756,L3347,L3789,L4504,L5307 |
| `onTeamR4Key76` | `0` (L3351) | L1535,L1536,L1540,L2320,L2760,L3351,L3793,L4524,L5307 |
| `onTeamR4Open76` | `0` (L3352) | L1537,L1540,L2321,L2761,L3352,L3794,L4524,L5307 |
| `onTeamR4Prov76` | `0` (L3354) | L1547,L2323,L2763,L3354,L3796,L4530,L4532,L4533,L5307 |
| `onTeamR4Soft76` | `0` (L3353) | L1542,L2322,L2762,L3353,L3795,L4524,L4525,L4526,L5307 |
| `onTeamVote59R3` | `0` (L3315) | L1420,L2285,L2725,L3315,L3758,L4988,L5307 |
| `overFail98a` | `0` (L3454) | L1826,L1827,L2421,L2863,L3454,L3894,L4698,L4700,L4701,L5307 |
| `ownViewKeep` | `0` (L3240) | L1103,L2210,L2650,L3240,L3683,L4218,L5307 |
| `ownViewRisk96` | `0` (L3434) | L1788,L1789,L2403,L2843,L3434,L3876,L4723,L4725,L4726 |
| `ownViewRiskMode96` | `0` (L3435) | L1788,L1790,L1791,L2404,L2844,L3435,L3877,L4753,L4755,L4756 |
| `ownViewRounds` | `0` (L3241) | L1105,L2211,L2651,L3241,L3684,L4223,L4225,L4226,L5307 |
| `ownViewScope` | `0` (L3239) | L1092,L1101,L2209,L2649,L3239,L3682,L4228,L4230,L4231,L5307 |
| `percivalCleanNoThumbs` | `false` (L3232) | L1056,L1062,L2202,L2642,L3232,L3675 |
| `percivalCleanNoThumbsEarly` | `false` (L3231) | L1058,L2201,L2641,L3231,L3674 |
| `percivalLakeGuard39` | `0` (L3502) | L1945,L2469,L2911,L3502,L3942,L4264,L4266,L4267,L5307 |
| `percivalLakeNoMorgana` | `false` (L3507) | L1955,L2474,L2916,L3507,L3947 |
| `percivalLoyalStyle` | `false` (L3154) | L562,L2124,L2564,L3154,L3597 |
| `percivalMerlinWhite` | `0` (L3250) | L1151,L2220,L2660,L3250,L3693,L5126,L5307 |
| `percivalMorganaR1` | `false` (L3174) | L690,L2144,L2584,L3174,L3617 |
| `percivalNoInfo74` | `0` (L3349) | L1525,L2318,L2758,L3349,L3791,L4519,L4520,L4522,L5307 |
| `percivalThumbRead` | `0` (L3243) | L1115,L2213,L2653,L3243,L3686,L4233,L4235,L4236,L5307 |
| `percivalThumbSure` | `0` (L3237) | L1090,L2207,L2647,L3237,L3680,L5156,L5158,L5159,L5307 |
| `percivalThumbVote40` | `0` (L3480) | L1901,L2447,L2889,L3480,L3920,L4374,L4376,L4377,L5307 |
| `poolNeiHeiMixRB` | `0` (L3424) | L1762,L2393,L2833,L3424,L3866,L4688,L5307 |
| `poolNeiHeiRB` | `0` (L3423) | L1760,L1761,L1763,L2392,L2832,L3423,L3865,L4688,L4689,L5307 |
| `poolNeiHeiScopeRB` | `0` (L3425) | L1764,L2394,L2834,L3425,L3867,L4672,L4674,L4675,L5307 |
| `r12Respect94` | `0` (L3415) | L1739,L1740,L2384,L2824,L3415,L3857,L4652,L5307 |
| `r12RespectRoles94` | `0` (L3416) | L1741,L1742,L2385,L2825,L3416,L3858,L4768,L4770,L4771,L5307 |
| `r12RespectScope94` | `0` (L3417) | L1743,L1744,L2386,L2826,L3417,L3859,L4657,L5307 |
| `r1HideBelief92` | `0` (L3405) | L1840,L1841,L2374,L2814,L3405,L3847,L4841,L4843,L4844,L5307 |
| `r1ReuseRate49` | `0` (L3287) | L1295,L2257,L2697,L3287,L3730,L5044,L5045,L5307 |
| `r1Split85Scope` | `0` (L3465) | L1849,L2432,L2874,L3465,L3905,L4861,L4863,L4864,L5307 |
| `r1SuccessTrust47` | `0` (L3280) | L1262,L2250,L2690,L3280,L3723,L4389,L5307 |
| `r2InnerBlack66Mix` | `0` (L3324) | L1443,L2294,L2734,L3324,L3767,L4474,L4476,L4477,L5307 |
| `r2Lead72` | `0` (L3337) | L1479,L1480,L2307,L2747,L3337,L3780,L4921,L4923,L4924,L5307 |
| `r2Lead72Temper` | `0` (L3338) | L1476,L1481,L2308,L2748,L3338,L3781,L4926,L4928,L4929,L5307 |
| `r4KeyFail78` | `0` (L3357) | L1560,L1561,L2326,L2766,L3357,L3799,L4545,L4547,L4548,L5307 |
| `r4KeyFail78Roles` | `0` (L3358) | L1562,L2327,L2767,L3358,L3800,L4550,L5307 |
| `r5Lead70` | `0` (L3335) | L1471,L1472,L2305,L2745,L3335,L3778,L4494,L4496,L4497,L5307 |
| `r5Lead70Temper` | `0` (L3336) | L1468,L1473,L2306,L2746,L3336,L3779,L4931,L4933,L4934,L5307 |
| `recursiveRead92` | `0` (L3404) | L1838,L1839,L2373,L2813,L3404,L3846,L4803,L5307 |
| `redBreak94` | `0` (L3412) | L1733,L1734,L2381,L2821,L3412,L3854,L4652,L5307 |
| `redBreakScope94` | `0` (L3413) | L1735,L1736,L2382,L2822,L3413,L3855,L4657,L5307 |
| `redCleanLookBot` | `false` (L3159) | L592,L2129,L2569,L3159,L3602 |
| `redCrowdWhite65` | `0` (L3320) | L1434,L2290,L2730,L3320,L3763,L4962,L5307 |
| `redDivisionVote` | `0` (L3135) | L470,L2105,L2545,L3135,L3578,L5246,L5307 |
| `redEarlyBlack67Scope` | `0` (L3326) | L1448,L2296,L2736,L3326,L3769,L4484,L4486,L4487,L5307 |
| `redFavoriteMate` | `0` (L3136) | L472,L2106,L2546,L3136,L3579,L5246,L5307 |
| `redHideEarly` | `0` (L3124) | L429,L2094,L2534,L3124,L3567,L3993,L5307 |
| `redHideMidRB` | `0` (L3428) | L1774,L2397,L2837,L3428,L3870,L4682,L4683,L5307 |
| `redHideReuse` | `0` (L3176) | L722,L2146,L2586,L3176,L3619,L4073,L4075,L4076,L5307 |
| `redHumanVote` | `0` (L3219) | L990,L2189,L2629,L3219,L3662,L5181,L5307 |
| `redKeyCrowd69Tau` | `0` (L3334) | L1465,L2304,L2744,L3334,L3777,L4936,L4938,L4939,L5307 |
| `redLakeCoverRB` | `0` (L3431) | L1780,L2400,L2840,L3431,L3873,L4682,L4683,L5307 |
| `redLakeFrameRB` | `0` (L3430) | L1778,L2399,L2839,L3430,L3872,L4682,L4683,L5307 |
| `redLakeHuman` | `0` (L3226) | L1031,L2196,L2636,L3226,L3669,L5181,L5307 |
| `redLakeLoyal` | `false` (L3220) | L995,L1290,L2190,L2630,L3220,L3663 |
| `redLakeShowBadRB` | `0` (L3429) | L1776,L2398,L2838,L3429,L3871,L4682,L4683,L5307 |
| `redLeadConsistent` | `0` (L3198) | L869,L2168,L2608,L3198,L3641,L4113,L4115,L4116,L5307 |
| `redLeadOff45` | `0` (L3275) | L1252,L2245,L2685,L3275,L3718,L5055,L5056,L5307 |
| `redLoyalLeadEarly` | `false` (L3148) | L531,L2118,L2558,L3148,L3591 |
| `redMatchPointApprove` | `0` (L3196) | L854,L858,L2166,L2606,L3196,L3639,L4108,L4110,L4111,L5307 |
| `redPairAlways78` | `0` (L3361) | L1573,L2330,L2770,L3361,L3803,L4555,L5307 |
| `redPairOne78Who` | `0` (L3360) | L1571,L2329,L2769,L3360,L3802,L4550,L5307 |
| `redR5Red71Scope` | `0` (L3344) | L1504,L2313,L2753,L3344,L3786,L4514,L4516,L4517,L5307 |
| `redReuseExact` | `0` (L3199) | L874,L2169,L2609,L3199,L3642,L5191,L5193,L5194,L5307 |
| `redSelfOnTeam` | `false` (L3183) | L777,L805,L876,L998,L2153,L2593,L3183,L3626 |
| `redSelfOnTeamHalf` | `false` (L3200) | L878,L2170,L2610,L3200,L3643 |
| `redStackHide` | `false` (L3223) | L1013,L2193,L2633,L3223,L3666 |
| `redTailVote` | `0` (L3225) | L1026,L2195,L2635,L3225,L3668,L5176,L5178,L5179,L5307 |
| `redTwoLines` | `false` (L3137) | L474,L2107,L2547,L3137,L3580 |
| `respectRead47` | `0` (L3279) | L1260,L2249,L2689,L3279,L3722,L4389,L5307 |
| `reuseByVotes` | `false` (L3156) | L573,L2126,L2566,L3156,L3599 |
| `roleCK97` | `0` (L3450) | L1817,L1819,L1820,L2417,L2859,L3450,L3890,L4733,L4735,L4736,L5309 |
| `signal96` | `0` (L3436) | L1792,L1793,L2405,L2845,L3436,L3878,L4718 |
| `spreadLeadRB` | `0` (L3426) | L1770,L1771,L2395,L2835,L3426,L3868,L4682,L4683,L5307 |
| `spreadLeadRolesRB` | `0` (L3427) | L1768,L1772,L2396,L2836,L3427,L3869,L4677,L4679,L4680,L5307 |
| `standing47` | `0` (L3278) | L1258,L2248,L2688,L3278,L3721,L4389,L5307 |
| `tablePlan92` | `0` (L3406) | L1721,L1722,L2375,L2815,L3406,L3848,L4793,L4795,L4796,L5307 |
| `tailRead62` | `0` (L3316) | L1426,L2286,L2726,L3316,L3759,L4983,L4985,L4986,L5307 |
| `teamPassRank` | `0` (L3118) | L402,L2088,L2528,L3078,L3118,L3561,L5256,L5259,L5260,L5305 |
| `trembleConventions56b` | `0` (L3269) | L1236,L2239,L2679,L3269,L3712,L5091,L5093,L5094,L5306 |
| `vote40KeyOffL` | `0` (L3492) | L1925,L2459,L2901,L3492,L3932,L4314,L4316,L4317,L5307 |
| `vote40KeyOffM` | `0` (L3490) | L1921,L2457,L2899,L3490,L3930,L4324,L4326,L4327,L5307 |
| `vote40KeyOffP` | `0` (L3491) | L1923,L2458,L2900,L3491,L3931,L4319,L4321,L4322,L5307 |
| `vote40KeyOnL` | `0` (L3495) | L1931,L2462,L2904,L3495,L3935,L4299,L4301,L4302,L5307 |
| `vote40KeyOnM` | `0` (L3493) | L1927,L2460,L2902,L3493,L3933,L4309,L4311,L4312,L5307 |
| `vote40KeyOnP` | `0` (L3494) | L1929,L2461,L2903,L3494,L3934,L4304,L4306,L4307,L5307 |
| `vote40OffL` | `0` (L3498) | L1937,L2465,L2907,L3498,L3938,L4284,L4286,L4287,L5307 |
| `vote40OffM` | `0` (L3496) | L1933,L2463,L2905,L3496,L3936,L4294,L4296,L4297,L5307 |
| `vote40OffP` | `0` (L3497) | L1935,L2464,L2906,L3497,L3937,L4289,L4291,L4292,L5307 |
| `vote40OnL` | `0` (L3501) | L1943,L2468,L2910,L3501,L3941,L4269,L4271,L4272,L5307 |
| `vote40OnM` | `0` (L3499) | L1939,L2466,L2908,L3499,L3939,L4279,L4281,L4282,L5307 |
| `vote40OnP` | `0` (L3500) | L1941,L2467,L2909,L3500,L3940,L4274,L4276,L4277,L5307 |
| `vote40R5OffL` | `0` (L3486) | L1913,L2453,L2895,L3486,L3926,L4344,L4346,L4347,L5307 |
| `vote40R5OffM` | `0` (L3484) | L1909,L2451,L2893,L3484,L3924,L4354,L4356,L4357,L5307 |
| `vote40R5OffP` | `0` (L3485) | L1911,L2452,L2894,L3485,L3925,L4349,L4351,L4352,L5307 |
| `vote40R5OnL` | `0` (L3489) | L1919,L2456,L2898,L3489,L3929,L4329,L4331,L4332,L5307 |
| `vote40R5OnM` | `0` (L3487) | L1915,L2454,L2896,L3487,L3927,L4339,L4341,L4342,L5307 |
| `vote40R5OnP` | `0` (L3488) | L1917,L2455,L2897,L3488,L3928,L4334,L4336,L4337,L5307 |
| `vote40TailL` | `0` (L3483) | L1907,L2450,L2892,L3483,L3923,L4359,L4361,L4362,L5307 |
| `vote40TailM` | `0` (L3481) | L1903,L2448,L2890,L3481,L3921,L4369,L4371,L4372,L5307 |
| `vote40TailP` | `0` (L3482) | L1905,L2449,L2891,L3482,L3922,L4364,L4366,L4367,L5307 |
| `winWhiten91` | `0` (L3397) | L1696,L1697,L2366,L2806,L3397,L3839,L4809,L4810,L5307 |
| `worldDM89` | `0` (L3372) | L1615,L1616,L2341,L2781,L3372,L3814,L4876,L4878,L4879,L5307 |
| `worldDM89Scope` | `0` (L3373) | L1617,L2342,L2782,L3373,L3815,L4881,L4883,L4884,L5307 |

## 五、Bit-for-Bit 零行為改變驗收協定（Wave 0 必過門檻）

建議拆成 3 個低風險小 PR 依序推進（Batch 0A：19 支全關回合檔 → Batch 0B：核心檔死分支 → Batch 0C：`AgentTuning.ts` 移除 263 鍵），每批必須執行以下指令確認零回歸：

```bash
# 1. 型別檢查與全部 AI／不變量單元測試
pnpm --filter @avalon/server type-check
pnpm --filter @avalon/server test

# 2. 1,000 局固定種子自我對打 Bit-for-Bit 零差異驗證（改前改後比對輸出）
pnpm --filter @avalon/server exec tsx scripts/invariantHarness.ts --selfplay 1000 --replays 0

# 3. 確認社群／個人 AI 騎士白名單與名冊完整無損
pnpm --filter @avalon/server arena:check
```
