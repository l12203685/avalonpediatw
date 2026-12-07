# Wave 0：退役清單核對與固定種子一致性（#433）

> 基準 main `779176ab93ae3a9352d705b3d73d8a451ca00eea`。分支 `claude/tuning-audit`，沿用同範圍的舊分支，沒有另開新分支。
> 這一頁只放核對結果與工具，**沒有刪任何程式**。

## 結論

| 項目 | 狀態 |
|---|---|
| 原始清單 | **已取得**：Gemini 12/06 清冊（提交 `08786632b25267de9679ee23597d130574c2738a`，`docs/ai/wave0/gemini-exact-retirement-2026-12-06.md`）。對現行程式重對的結果在 [`gemini_check.md`](gemini_check.md)（第 5 節）。下面第 1 節的「找過的地方」留作紀錄。 |
| 258 鍵／74 檔／保留 38 | 258 鍵都還在、都還是預設關；74 檔都還在；保留 38 都在，和 258 沒有重疊，38 ⊇ 本分支重建的 33。258 裡有 **49** 個被 RSI、研究腳本或擂台引用，本批全部保留；**209** 個沒有任何引用。 |
| 整檔 19 | 兩份交集 15；差集 8 支（清冊的 BlueRound30、Round53、Round89、RsiRedBlue；重建的 Round70、72、76、81）本批全部保留。 |
| 85 | 早期估計，不當施工數字。 |
| #433 點名的兩件事 | 都有程式證據，見第 3 節：BlueRound40 的 21 個 `vote40*` 是動態組名；`merlinExposure88` 被 `info/core97.ts` 匯入。 |
| 1,000 局基準 | 完成兩次（main `779176ab`，種子 `20261207`，12 種設定 × 1,000 局，4 片各 250 局）：12,000 局的行動順序逐位元相同。摘要在第 4 節。 |
| 冷啟動對照 | 工具在 `packages/server/scripts/wave0_cold.sh`（每一格一個全新程序）。早期那一批的基準 12,000 格和分片暖機基準有 **15 格不同**（第 6 節），所以證據要用冷啟動，不用「相同分片」。 |
| 最小可逆候選 | Round63 的單一呼叫點（第 7 節）。**尚未驗收**：早期那一批冷啟動（基準 vs 候選 12,000 格相同）是用舊版工具跑的，來源鏈不足，只當診斷，不當驗收證據（第 8 節）。改動是這個分支的一個提交，`git revert` 即可還原。 |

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

凍結基準（main `779176ab`，種子 `20261207`，每種設定 1,000 局，4 片各 250 局）跑了兩次，12 種設定 × 1,000 局的行動順序雜湊逐局相同。第二次排除時間欄位後的摘要（`--merge` 的輸出；合併檔 sha256 `bc96a6064537971f81215a15aeda1acb5b25156f0ebeae5cf542a3470d515f64`）：

| 設定 | 局數 | 紅方勝 | 摘要（前 16 碼） |
|---|---|---|---|
| default | 1000 | 689 | `48c768e679a9c0ce` |
| human:ai | 1000 | 689 | `48c768e679a9c0ce` |
| human:weakHuman | 1000 | 726 | `2db7e5749aba1b15` |
| human:avgHuman | 1000 | 731 | `3ec5abf1ea44dfda` |
| human:strongHuman | 1000 | 726 | `8c828cc170df9fb4` |
| knights | 1000 | 709 | `0aefd8cdc671430b` |
| exploiter:iron-conservative-blue | 1000 | 698 | `ca9f3d975feeb493` |
| exploiter:fake-outer-white-red | 1000 | 532 | `edbafa708b2240f4` |
| exploiter:merlin-vote-hunter-assassin | 1000 | 688 | `bab9df91e719a868` |
| exploiter:tail-chaos-red | 1000 | 562 | `8b7b3c2ad47db76c` |
| exploiter:merlin-anti-tier-blue | 1000 | 645 | `cdccbf91a573c83f` |
| exploiter:r1-always-hide-red | 1000 | 714 | `f587e2d0dbd51702` |

這份是「分片暖機」的基準：同一個程序連跑 250 局。它只證明相同分片可以重現，**不是**冷啟動證據（第 6 節）。

<!-- BASELINE -->

## 5. 與 Gemini 12/06 清冊的對照

清冊（Canvas「Wave0 Exact Retirement Blueprint 2026-12-06」，基準 `f6bdcdcf`）存在獨立文件分支的提交 `08786632b25267de9679ee23597d130574c2738a`，沒有合併進來。`python3 scripts/wave0_gemini_check.py <清冊.md> <wave0DumpTuning 的輸出> docs/ai/wave0` 逐項重對現行程式，結果在 [`gemini_check.md`](gemini_check.md)（258 鍵逐個列出保留原因或「沒有引用」）；整檔交集的逐支明細在 [`compare15.md`](compare15.md)。不用清冊的舊行號。

| 項目 | Gemini 清冊 | 本分支重建 | 處理 |
|---|---|---|---|
| 整檔候選 | 19 支 | 19 支 | 交集 15 支；差集兩邊都先保留 |
| 只在 Gemini | BlueRound30、Round53、Round89、RsiRedBlue | — | 先保留。Round53、Round89 有研究腳本在用；RsiRedBlue 被正式程式匯入（`LakePolicy.ts`、`forward/ForwardAgent.ts`）；BlueRound30 有開著的鍵 |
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

1. **紀錄雜湊原本含時間欄位**（`playedAt`、`totalDurationMs`），同一局重跑紀錄雜湊必不同；已排除並重跑基準（第 4 節）。行動順序雜湊不受影響。
2. **同一局的結果會受同一個程序先前跑過的局影響**（暖機差異）。來源已找到：`packages/server/src/ai/consensus/SpectrumMachine.ts` 的前綴快取。
   - 現象：`knights` 第 501 局，單獨跑（冷啟動）和照基準分片跑的結果相同；先在同一個程序跑過其他設定的局再跑它，第 4 局第 150 個動作（忠臣隊長選隊）選了不同的人。
   - 排除過的：每個決定抽亂數的次數兩邊完全相同（`--trace` 的 `draws`），不是亂數；要先跑過 16 局以上才會出現，任何 12 局都不會。
   - 定位：把各個有上限的模組層快取逐一關掉重跑，只有關掉 `SpectrumMachine` 的快取會改變冷啟動的結果（摘要 `5d9624a3c080…` → `ef7b37158333…`）。
   - 原因：快取（`cache`，上限 2,000 筆，滿了整個清空）的鍵只含觀察者身分和「到第 k 個事件為止」的事件簽章，不含是哪一局；但 `step()` 算每一步時讀的是整份觀察（例如 `obs.voteHistory` 全部）。所以同一把鍵存的狀態取決於誰先算：同一局裡較晚的時間點、甚至上一局的觀察都可能先填進去。快取何時清空又取決於這個程序之前跑過多少局，於是結果跟程序歷史有關。
   - 影響：正式伺服器是長時間不重啟的程序，AI騎士 的決定同樣會受先前對局影響（不是洩漏暗牌：鍵裡有角色、已知紅方、拇指；是推論狀態用錯了事件範圍）。這是程式錯誤，修它會改變行為，**不在 Wave 0 範圍**，另外回報。
   - 對驗證的影響：修好之前，暖機結果不等於冷啟動結果。正式證據改用 `wave0_cold.sh`：每一格（一種設定的一局）各開一個全新程序，基準和候選各跑一次，再逐格比完整行動順序。

## 7. 最小可逆候選：Round63 的呼叫點

選 Round63 的理由：8 支沒有阻礙的候選裡，它只有一個呼叫點（`BlueRound33.bayesVoteCriteria` 在隊上那一段），兩個鍵（`innerBlackEvGate63`、`innerBlackEvGate63Mode`）都在 209 個沒有引用的鍵裡，關著時 `evGate63` 第一行就回 null，不抽亂數、不寫快取。

- **隔離測試**（已在分支）：`packages/server/src/ai/Round63.wave0.test.ts`，三項都通過。
  1. 設定面：正式預設、舊表、四種真人桌、擂台名冊每一位 AI騎士、聯賽每一個剝削者（每個角色）都沒有打開。
  2. 引用面：整個專案（不含 `docs/`）只有 AgentTuning、Round63、BlueRound33 和它們的測試提到這兩個鍵和 `evGate63`。
  3. 執行面：固定種子整局對打（6 局預設、2 局擂台騎士），每一票手上的設定都是關的，拿同一份局面直接問閘門都回 null，其中有落在呼叫點那一段的票。
- **候選改動**：補丁在 [`candidates/round63-callsite.patch`](candidates/round63-callsite.patch)，已套成這個分支的一個提交（等第 8 節的工具全量重跑後才談驗收）。把呼叫點換回原本那一行門檻、拿掉匯入；`Round63.ts`、`AgentTuning` 的兩個鍵都不動；`Round63.test.ts` 裡兩個「經過呼叫點」的測試改成「開關不再改這一票」；隔離測試的引用清單少一個檔。
- **還原**：`git revert` 那一個提交，或 `git apply -R` 補丁。
- **早期那一批冷啟動（只當診斷，不是驗收）**（種子 `20261207`，12 種設定 × 1,000 局，每格一個全新程序，舊版工具）：

| 比較 | 結果 |
|---|---|
| 基準（main `779176ab` 的原始碼）冷啟動 vs 分片暖機基準 | 12,000 格裡 15 格不同：`exploiter:tail-chaos-red` 10 格（第 10、31、144、222、322、498、621、720、933、997 局），`human:weakHuman` 第 972 局、`human:avgHuman` 第 18 局、`exploiter:iron-conservative-blue` 第 535 局、`exploiter:fake-outer-white-red` 第 65 局、`exploiter:merlin-vote-hunter-assassin` 第 360 局各 1 格。都是第 6 節那個快取造成的 |
| 基準冷啟動 vs 候選冷啟動 | 12,000 格相同；兩份合併檔 sha256 都是 `8f0d06a74ba73963b04d75819df3eb750124e3e1a8608f438ab2e444c216ddd0`。這一批的格檔沒有記版本、種子、工具指紋，中途被打斷兩次後靠「非空就跳過」續跑，所以不能證明每一格出自哪個版本；原檔原樣保留，不補寫來源 |
| 候選的型別檢查 | 通過 |
| 候選的伺服器全套測試 | 424 個測試檔通過、1 個原本就略過 |

- 這一批的候選冷啟動中途被容器重啟打斷兩次，靠「已跑完的格子跳過」接著跑完；當時的工具不檢查跳過的格子是哪個版本跑的，這是它不能當驗收證據的主因。
- Round98 和其他有爭議的檔都沒有動。

## 8. 冷啟動工具的來源檢查（第三版）與驗收條件

早期兩版工具被查出的洞：比較器接受空集合或不完整集合；續跑直接信任非空格檔；各格彼此一致但和這一次的版本／種子／工具不同時照樣通過；交換格檔檔名照樣通過；壞格永遠被跳過；失敗後留著上一次成功的 `cold.json`；中斷時不等工作程序結束；同一局有沒有 `AVALON_TUNING_*` 覆寫，來源欄位看不出來。

第三版（`wave0_cold.sh`、`tuningDeterminism.ts`、`wave0Check.ts`）的規則：

| 項目 | 規則 |
|---|---|
| 這一次的身分 | `RUN.json`：種子、提交、原始碼雜湊、工具雜湊、打包檔雜湊、調參預設雜湊、環境雜湊、Node 版本、局號範圍、12 種設定的順序 |
| 每一格 | 檔名 `cNN_gNNNNN.json` 要對上 `RUN.json` 的第 NN 種設定與局號；檔內 `_cell`、設定名、局號、每一個來源欄位都要和 `RUN.json` 相同。任何一項不符：整次中止（結束碼 4），不寫 `cold.json` |
| 續跑 | 目錄裡的 `RUN.json` 和這一次算出來的不同（換版本、換種子、換範圍、換工具）：中止（結束碼 3）。壞格不會被當成完成；要重跑壞格得明講 `W0_REQUEUE_BAD=1`，壞檔搬到 `rejected/` 留底 |
| 環境 | 啟動腳本看到 `AVALON_TUNING*` 就拒跑（結束碼 2）；每一格用 `env -i` 的固定環境跑，工具自己再檢查一次，出現清單外的變數就拒跑；原始碼有未提交的修改也拒跑 |
| 同時執行 | 輸出目錄加鎖，第二個執行直接結束（結束碼 5） |
| 完成回條 | 全部格子都合格才寫 `cold.json`，再寫 `DONE.json`（含 `RUN.json` 內容與 `cold.json` 的 sha256）。每次啟動先刪掉舊的這兩個檔；失敗或中斷都不會留下 |
| 中斷 | 工作程序自成一個群組；收到 TERM／INT 先停整組、等到都結束才離開（結束碼 130） |
| 嚴格比較 | `--compare A B --strict --expect-start S --expect-games N`：兩邊都要有對得上的 `DONE.json`，12 種設定 × N 局一格不缺不多，種子、工具、打包前的工具原始碼、環境、Node 都相同，才會去比內容 |

檢查方式：

- 單元測試 `packages/server/src/__tests__/Wave0Check.test.ts`（24 項）。
- 實跑自我檢查 `cd packages/server && bash scripts/wave0_selftest.sh`（60 項，約 2 分鐘）：真的把腳本跑起來，做錯版混入（每格的提交、種子、工具、打包檔、調參雜湊各換一次；只換 `RUN.json`；換種子與換範圍續跑）、交換與整批輪換檔名、壞格與空檔、帶 `AVALON_TUNING_*`、搶鎖、跑到一半送 SIGTERM 後檢查沒有殘留程序與回條、中斷續跑和一次跑完逐位元相同、成功後再失敗不留回條。

驗收條件（還沒做）：用第三版工具、兩個全新的輸出目錄，把基準（PR 的基底提交的原始碼）和候選各跑一次 12 種設定 × 1,000 局，再用嚴格比較。之前任何一批都不拿來驗收。
