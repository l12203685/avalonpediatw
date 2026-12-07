# Wave 0：退役清單核對與固定種子一致性（#433）

> 基準 main `779176ab93ae3a9352d705b3d73d8a451ca00eea`。分支 `claude/tuning-audit`，沿用同範圍的舊分支，沒有另開新分支。
> 這一頁只放核對結果與工具，**沒有刪任何程式**。

## 結論

| 項目 | 狀態 |
|---|---|
| 原始 19／85／33 清單 | **BLOCKED：沒有找到原件。** 下表列出所有找過的地方，都沒有逐項清單。 |
| 從程式重建的候選 | 必留 **33**、全關回合檔 **19**：用寫明的定義重跑都能得到同樣的數量。19 支那份多一個本頁自己加的假設（研究腳本用到的不算）。數量相同不代表逐項相同，要和原件逐列比過才算對齊。 |
| 關閉分支 85 | **對不上。** 沒有一個自然的「分支」定義剛好是 85。以預設關的鍵為條件的程式位置有 457 處、分在 85 個檔；包含 RSI 的必留候選也是 85 個。兩個 85 都只是數量相同。 |
| #433 點名的兩件事 | 都有程式證據，見第 3 節：BlueRound40 的 21 個 `vote40*` 是動態組名；`merlinExposure88` 被 `info/core97.ts` 匯入。 |
| 1,000 局逐位元一致驗證 | 工具已備好（第 4 節）。凍結基準在 `779176ab` 上跑，每種設定 1,000 局。候選版要等清單對齊、精簡完才跑。 |

**要解除 BLOCKED，需要下面其中一樣：**

1. 原始 19／85／33 逐項清單，或產生它的檔案或對話出處。貼上後用 `inventory.json` 逐列比對。
2. 站長或 ChatGPT 確認改用本頁的定義（第 2 節）當作 Wave 0 清單。85 那一項要另外說明「分支」指的是什麼。

## 1. 找過的地方

| 來源 | 範圍 | 結果 |
|---|---|---|
| main 與所有遠端分支 | 412 個分支，`git grep` 找「Wave 0／必留開關／全關回合／關閉分支」 | 沒有 |
| Issue／PR 留言 | #51、#215、#409、#410、#411、#416、#417、#420、#422、#433；搜尋「Wave 0」「必留」「回合檔」「BlueRound40」 | 只有 #433 本文和 #411 的交接留言提到這三個數字，都沒有逐項清單 |
| 既有盤點文件 | `docs/ai/research/tuning_retirement_audit.md`（#420）、`docs/ai/research/decision_integration_audit.md`（#416）、`docs/ai/PHASE_E_LEAGUE_REPORT.md`（#240）、`docs/ai/tuning_audit.md`（本分支，464 鍵／141 移除） | 都不是 19／85／33。#433 已說明 464／141 不能當作這份清單 |
| `AgentTuning.ts` 檔頭 Phase E 分組 | 363 鍵時期：真人桌 21、擂台 4、實驗 220（含 `vote40*` 21） | 數字不同，時間也比較早 |
| 本 session 完整對話紀錄 | 全文搜尋 | 只有這次交接訊息本身 |
| 永生樹 repo | 全文搜尋 | 沒有 |

## 2. 重建的定義（`scripts/wave0_inventory.py`）

這裡只寫定義；逐項清單和來源行號在 [`inventory.md`](inventory.md) 與 [`inventory.json`](inventory.json)。

- **必留開關（33）**：預設是 0／false，而且至少有一處用到它：真人桌（`humanProfile.ts`、`HumanMimicTiers.ts`、`tableStrength.ts`）、個人騎士（`arena/knights.ts`、`knobs.ts`、`knightAgent.ts`、`styleKnights.ts`、玩家騎士、`knights.generated.json`）或競技場（`league/exploiterProfiles.ts`、arena）。只有 RSI 狀態檔或研究腳本用到的不算。
- **全關回合檔（19）**：對象是 `src/ai/**/*Round*.ts`。「本回合的鍵」指鍵名帶這個回合編號的鍵；沒有帶編號的，就算檔內讀到的全部鍵。動態組名（例如 `vote40${…}${role}`）也算。條件有三個：
  - 本回合的鍵在正式預設全是 0／false；
  - 這些鍵都不在必留 33 裡；
  - 研究腳本沒有用到這些鍵。這一條是本頁的假設，拿掉之後會多出 `Round53`、`Round89`，變成 21 支。
- **關閉分支**：一行程式裡，預設關的鍵出現在 `if (`、`?`、`&&`、`||`、比較運算旁邊，算一處。共 457 處，牽涉 294 個鍵、85 個檔。

重跑方式：

```bash
(cd packages/server && npx tsx scripts/wave0DumpTuning.ts) > /tmp/tuning.json
python3 -I scripts/wave0_inventory.py /tmp/tuning.json docs/ai/wave0
```

## 3. #433 點名的兩件事

- **BlueRound40 與 21 個 `vote40*`**
  - 這 21 個鍵在程式裡都沒有用 `.鍵名` 讀，而是在 `BlueRound40.ts` 用樣板字串組名讀：
    - `vote40Bar`：`` `vote40${voteCell40(obs, onTeam)}${role}` ``，18 個；
    - `vote40TailBar`：`` `vote40Tail${role}` ``，3 個。
  - 正式預設全是 0，兩個函式都會回傳 0，呼叫端（`BlueRound33.ts` 第 105、155 行，`GoodVoteAlt.ts` 第 95、170 行）就用原本的門檻。
  - 所以刪 BlueRound40 時要同時改掉這四個呼叫點，並把 21 個鍵一起拿掉，不能只刪檔。
- **Round88 與 core97**
  - `merlinExposure88` 定義在 `Round88.ts:97`。`info/core97.ts:41` 匯入它，`merlinLeak97`（core97.ts:388）會用到；`scripts/merlinEvStudy88.ts` 也有用。
  - 刪 Round88 前要先把 `merlinExposure88`，連同它用到的 `Exposure88` 型別、`mordredDist88`、`succ88`，移到 core97 或共用模組；`worldLines75LeaderProbe`、`worldLineTables75` 是外部模組，照原樣 import 即可。
- **其他候選回合檔也被正式程式匯入**（`inventory.md` 的「被誰 import」欄），例如：
  - `Round98` 被 `HeuristicAgent`、`ForwardAgent`、`arena/knightAgent`、`arena/residual` 匯入；
  - `Round73` 被三個刺客模組匯入。
  - 每一支都要先拆掉呼叫點，所以「刪一支回合檔」實際上是好幾個檔的修改。這也是需要 1,000 局逐位元驗證的原因。

## 4. 逐位元一致驗證工具（`packages/server/scripts/tuningDeterminism.ts`）

- **對局**：10 人局自我對打。每一局用固定種子：`--seed` 加局號；每一個決定都用由局面算出的種子。
- **完整行動順序**：每位機器人每一次被問都依呼叫順序記下（座位、方法、階段、第幾局、失敗次數、答案），整串取 64 碼 sha256。另把對局紀錄（V2 record、勝方、任務結果、刺殺）去掉時間和房號後再取 64 碼。兩個雜湊都相同才算這一局一致，不只比勝負。
- **12 種設定**：
  - 正式預設；
  - 四種真人桌讀法；
  - 擂台名冊上的 AI騎士，輪流坐滿、含殘差層；
  - 6 個剝削者。
  - 這涵蓋 #433 要求保留的條件、真人桌、個人騎士和競技場開關。
- **分片平行**：`--start N --games M`。種子只看局號，分片接起來和一次跑完逐局相同；用 `--merge` 接起來。
- **比對**：`--compare base.json cand.json` 逐設定、逐局比對，全部一致時結束碼 0。不一致時列出局號；加 `--trace-a/--trace-b`（用 `--trace` 另存的行動串）可以指出第一個不同的動作。

凍結基準（main `779176ab`，種子 `20261207`，每種設定 1,000 局，4 片各 250 局）跑完後，摘要會補在下面。

<!-- BASELINE -->

## 5. 與 Gemini 12/06 清冊的對照（站長 12/07 轉述）

清冊本身（Canvas「Wave0 Exact Retirement Blueprint 2026-12-06」，基準 `f6bdcdcf`）不在 repo，這裡只記站長轉述的數字與本分支可重跑的比對；逐支明細在 [`compare15.md`](compare15.md)。

| 項目 | Gemini 清冊 | 本分支重建 | 處理 |
|---|---|---|---|
| 整檔候選 | 19 支 | 19 支 | 交集 15 支；差集兩邊都先保留 |
| 只在 Gemini | BlueRound30、Round53、Round89、RsiRedBlue | — | 先保留。Round53、Round89 有研究腳本在用；RsiRedBlue 被 RSI 排程用；BlueRound30 有開著的鍵 |
| 只在本分支 | — | Round70、Round72、Round76、Round81 | 先保留 |
| 保留開關 | 38 | 33 | 33 全在 38 內；另加 `lakeChain68Scope`、`neiHeiConsistency95`、`overFail98b`、`overFail98c`、`r2InnerBlack66Roles` |
| 85 | 早期估計 | — | 不當施工數字 |

交集 15 支：BlueRound32、BlueRound39、BlueRound40、BlueRound41、BlueRound47、RedRound46、Round62、Round63、Round73、Round74、Round87、Round88、Round91、Round96、Round98。

**沒有任何一支可以直接刪檔**：15 支全部被正式程式匯入（1–8 個外部符號）。分成兩組：

- **可列為後續候選（8 支，只剩拆呼叫點）**：BlueRound32、BlueRound39、BlueRound41、Round63、Round73、Round74、Round91、Round96。鍵全關，設定檔、RSI、研究腳本都沒用到。
- **還需要證據或先處理（7 支）**：
  - BlueRound40：21 個動態組名鍵，四個呼叫點要一起改。
  - BlueRound47、Round62、Round88：研究腳本有用到（Round88 另有 core97 相依）。要先決定腳本留不留。
  - RedRound46、Round87：RSI 狀態檔／目錄用到鍵（`redLeadOff45`、`merlinInnerBlackShield87`），刪了會讓 RSI 讀到不存在的鍵。
  - Round98：`overFail98b`、`overFail98c` 在保留 38 裡，而且 arena 的三個檔匯入它。應該移出候選。

另外分享連結裡的 diff（刪 BlueRound32／40、Round63／87／91／96、RsiRedBlue 等 14 個檔）對 `779176ab` 套不上（`git apply --check` 每個檔都失敗），基準已經不同；照指示不採用舊行號。

## 6. 驗證工具自己查到的兩件事

1. **紀錄雜湊原本含時間欄位**（`playedAt`、`totalDurationMs`），同一局重跑紀錄雜湊必不同；已排除，基準重跑中。行動順序雜湊不受影響。
2. **同一局的結果會受同一個程序先前跑過的局影響**：`knights` 第 501 局，在「先跑其他 11 種設定各 4 局」的程序裡，第 4 局第 150 個動作（隊長選隊）選了不同的人；單獨跑、或照基準的分片跑，結果都一樣且可重現。代表某處有跨局殘留的狀態（快取或模組層變數）。48 局抽查裡只有這 1 局。來源還沒找到。
   - 對驗證的影響：基準和候選必須用**完全相同的分片指令**跑才能逐位元比較；這已是預定做法。
   - 這本身是待查的問題，另外回報。

