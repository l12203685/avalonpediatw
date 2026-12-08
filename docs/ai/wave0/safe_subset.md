# Wave 0 安全子集（疊在 #442 上）

> 這一頁記錄 `claude/wave0-safe-subset` 實際拿掉的東西。#442 的 `README.md`、`inventory.*`、`gemini_check.*`、`compare15.*`
> 是拿掉之前的盤點，保留原樣當紀錄（裡面提到的 `Round63.wave0.test.ts`、`Round63.ts` 等在這個分支已不存在）。

## 拿掉的檔（16 個）

| 模組 | 檔 | 原本的呼叫點（都已改回關著時的行為） |
|---|---|---|
| BlueRound32 | `.ts`、`.test.ts` | `GoodCleanVote.ts`（2 處 `onTeamSuspectKeeps`）、`LakePolicy.ts`（`pickGoodLakeTargetChain`） |
| BlueRound39 | `.ts`、`.test.ts` | `LakePolicy.ts`（`goodLake39Pick`）、`forward/ForwardAgent.ts`（`lakePairBarred`、`lakeHolderBarred40` 各 2 處） |
| BlueRound40 | `.ts`、`.test.ts` | `BlueRound33.ts`（`percivalThumbVote40`、`vote40Bar` 2 處）、`GoodVoteAlt.ts`（`vote40TailBar` 2 處） |
| BlueRound41 | `.ts`、`.test.ts` | `LakePolicy.ts`（`goodLake41Pick`）、`forward/ForwardAgent.ts`（`merlinKeyApprove41Now`）、`invariants/AuditAgent.ts`＋`checks.ts`（`lakeGuard41` 豁免） |
| BlueRound42 | `.test.ts`（沒有對應的 `.ts`，只測 39／40／41） | — |
| Round63 | `.ts`、`.test.ts`、`.wave0.test.ts` | 呼叫點已在 #442 拿掉 |
| Round91 | `.ts`、`.test.ts` | `LakePolicy.ts`（`lookahead91LakeTarget`）、`forward/ForwardAgent.ts`（`lookahead91Team`、`lookahead91Vote`） |
| Round96 | `.ts`、`.test.ts` | `forward/ForwardAgent.ts`（`ownViewRiskTeam96`、`signalTeam96` 各 2 處） |

`BlueRound39Percival.ts`、`Realism91.ts`、`belief/bite96.ts`（`biteRead96`）是別的模組，沒有動。

## 拿掉的調參鍵（39 個）

`goodLake39`、`goodLake41`、`goodLakeChain`、`goodLakeChainFuture`、`goodOnTeamSuspect`、`goodOnTeamSuspectKey`、`loyalLakePair`、
`loyalLakeHolderP42`、`merlinKeyApprove41`、`merlinKeyApprove42`、`percivalThumbVote40`、`innerBlackEvGate63`、`innerBlackEvGate63Mode`、
`lookahead91`、`lookahead91Scope`、`ownViewRisk96`、`ownViewRiskMode96`、`signal96`，以及 21 個 `vote40{On,Off,KeyOn,KeyOff,R5On,R5Off,Tail}{L,P,M}`。

條件：正式預設與舊表都是 0；拿掉上面的檔之後，`packages/**`（含 `scripts`、測試、`*.json`）、根目錄 `scripts/`、`.github/`、`docs/ai/rsi/**`
都沒有任何程式引用（只剩 4 處註解提到名字）；不在 `gemini_check.md` 的保留清單裡。

## 沒有動的

RsiRedBlue、Round89、Round62、BlueRound47、Round88、Round87、所有 `*RB` 與 `worldDM89*` 鍵、`gemini_check.md` 保留的 49 個鍵；
`GoodRound5.ts` 沒有改；`merlinExposure88`／`mordredDist88` 留在 `Round88.ts`。
