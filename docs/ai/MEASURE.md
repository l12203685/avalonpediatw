# 騎士 AI 量測：在 GitHub 的機器上跑

騎士 AI 的成對量測（基準 vs 候選：同種子自我對打＋真人重播）用 `.github/workflows/knight-measure.yml` 在 GitHub 的機器上平行跑，不占本機。
只能手動觸發；只讀程式碼，不用 secret、不推送、不留言；日誌與摘要只有彙總數字。

## 怎麼跑

```bash
# 分支對 main（兩邊各用自己那一版的預設值）
gh workflow run knight-measure.yml --ref main -f cand_ref=claude/my-branch -f label=my-branch

# 同一個版本：開關開 vs 關
gh workflow run knight-measure.yml --ref main -f base_ref=claude/my-branch -f cand_ref=claude/my-branch \
  -f cand_flags=loyalInterval=0 -f label=my-branch-interval
```

| 欄位 | 預設 | 意思 |
|---|---|---|
| `cand_ref` | 必填 | 候選版：分支、tag 或 40 碼 sha |
| `base_ref` | `main` | 基準版 |
| `cand_flags`／`base_flags` | 空 | 那一邊加的開關，逗號分隔的 `name=value`（`AgentTuning.ts` 的名字） |
| `mode` | `both` | `selfplay` 只跑自我對打、`human` 只跑真人重播 |
| `seed`／`games` | `20261223`／`4004` | 自我對打的種子與局數（局號 0..N−1） |
| `shards` | `8` | 自我對打每一邊切成幾個 job（1–32）；每個 job 再照核心數分 |
| `players` | `10` | 自我對打的人數（5–10）。不是 10 時兩邊的 `percivalSelfPlay.ts` 都要認得 `--players` |
| `label` | 空 | 這次量測的名字。同名的排隊、不同時跑，等待中的只留最新一筆；不同的量測請用不同名字 |

開始時就把兩邊釘成 sha，跑到一半分支有新提交也不會混到。兩邊各自檢出自己的版本、跑自己那一版的量測腳本，指令和本機相同：

- 自我對打：`percivalSelfPlay.ts --seed S --games N --start K --only base|variant [--flag …] --jsonl …`（有開關的那一邊用 `variant`）。
- 真人重播：`humanPrBenchmark.ts --roles loyal,merlin --workers 2 --boot 0 [--tier-profile] [--flag …] --dump …`，bot 表與 tier 表各一次。

## 拿結果

```bash
gh run watch <run-id> --exit-status                     # 等它跑完
gh run download <run-id> -n knight-measure-summary -D out   # summary.json、summary.md
```

摘要也在那一次執行的網頁最上面（job summary）。各片的牌譜與報表是 artifact `km-sp-<邊>-<片>`、`km-h-<邊>-<表>`，留 5 天；摘要留 30 天。
任何一片失敗就不出摘要（整次是紅的），不會給少了局的數字。彙總前也會逐片對「實際檢出的 sha、實際帶的開關」是不是這次宣告的那一組，有一片不一樣就失敗；對過的片數寫在摘要的版本表下面。

本機跑出來的牌譜也能用同一支程式彙總：檔名照 `sp_base_*.jsonl`、`sp_cand_*.jsonl`、`h_{base,cand}_{bot,tier}.jsonl` 放進一個資料夾，

```bash
cd packages/server && npx tsx scripts/measure/aggregate.ts --in <資料夾> --out <資料夾> [--mode selfplay|human|both] [--games N]
```

## 數字的意思

差一律是「候選 − 基準」，單位百分點，後面是 95% 區間。最右欄：區間整段在 0 以上寫「升」、整段在 0 以下寫「降」、其他寫「含 0」（看不出差別）。

自我對打（兩邊同一個局號＝同一副牌、同一組亂數，成對比較）：

| 指標 | 意思 |
|---|---|
| 藍方勝（三藍活） | 藍方贏的比例 |
| 任務三藍 | 任務拿到三藍的比例（三藍活＋三藍死） |
| 三藍死 | 三藍之後梅林被刺中的局占全部的比例 |
| 刺中率 | 三藍死 ÷ 任務三藍 |
| 勝負不同／內容不同 | 兩邊勝負不一樣的局數／任何一步不一樣的局數 |
| 派隊表 | 藍方隊長派的隊：隊上有紅、有拇指（梅林看得到的紅方）、兩個以上拇指的比例。`real`＝正式的提議，`doomed`＝第 1、2 局前四次（注定被否決）；`loyal:R3`＝忠臣第 3 局，`F`＝第五次強制局 |

前三項的區間是成對差的常態區間；刺中率與派隊表的分母每局不同，用「重抽局號」的自助法（1000 次）。

真人重播（忠臣與梅林的座位換成機器人，每個決策點比兩邊機器人的選擇）：

| 欄 | 意思 |
|---|---|
| 決策數 | 兩邊都有的決策點 |
| 改到 | 兩邊機器人選得不一樣的決策點 |
| 優勢差 | 只看改到的決策：候選的選擇比基準的選擇多值多少勝率（真人資料估的優勢表），區間用「重抽局」的自助法（2000 次） |
| 和真人相同 | 機器人的選擇和當時真人選的一樣的比例，基準 → 候選 |

bot 表＝每一桌用同一組開關；tier 表＝照那一桌的強度層（`--tier-profile`）。派隊與投票一定列，其他種類有改到才列。

## 驗收規則（騎士 AI 的改動）

1. 行為改動都放在 `AgentTuning.ts` 的開關後面。
2. 量測要成對、同種子：至少 4000 局十人自我對打，加真人重播（bot 表與 tier 表），在 PR 最後的 head 上量。
3. 預設要開，三件事都要成立：**藍方勝不變差、任務三藍不變差、這個改動要改善的指標變好**。「降」算變差，「含 0」不算。
4. 不成立就預設維持關，照實寫數字，程式留著。
5. PR 內文貼摘要的表與那一次執行的網址。

## 重現

摘要裡有每一邊的雜湊（對局雜湊：每一局的角色、每一次派隊與投票、任務、湖、刺殺；決策雜湊：機器人在每個決策點的選擇）。同一個版本、開關、種子、局數，雜湊應該每次相同。

- **自我對打：怎麼分片都一樣。** 每一局的座位、角色與每個決定的亂數只由（種子、局號）決定，推論快取一局一份（#471），所以同一局不管排在哪個程序、哪台機器跑，內容都相同。彙總時同一個局號如果出現兩次而內容不同會直接失敗。
- **真人重播：分成幾個程序會影響結果，所以固定 `--workers 2`。** 重播這條路沒有局的識別，推論快取還是跨局共用（#474 未修）：同一個程序先重播過哪些局，會影響後面少數幾個決定。本機一直用 `--workers 2`（序號偶數的局一個程序、奇數的一個），這裡照同一個切法，數字才能和本機對。
- 兩邊的真人資料集（`games_cache.json`）不同時，摘要會明講那一張表不能用。
