# AI騎士 自我改進（RSI）

> 站長 2026-12-01：「你可以搜尋目前的一個 RSI (recursive self-improvement) 的功能嗎 配上 HPMA 看能不能持續改善現在的 AI騎士
> 當然你要改寫整個 AI騎士的架構也沒問題」

目標：讓 AI騎士 不用每一回合都由人手寫，也能一直變好；每一步都有固定的評估、固定的門檻、留紀錄、要人合併才上場。

**關於「HPMA」**：網路、這個 repo、筆記裡都找不到這個詞的定義，所以這裡不猜它的意思；下面的設計不依賴它。站長之後說明了，再看要怎麼接。

## 參考的做法

| 做法 | 重點 | 這裡怎麼用 |
|---|---|---|
| Darwin Gödel Machine（[arXiv 2505.22954](https://arxiv.org/abs/2505.22954)） | 保留所有變體的檔案庫；照「分數＋新奇」挑母體；用 LLM 改程式；用實測取代證明。已知的失敗：它學會騙自己的評估器。 | 第 2 層的 `archive.json`、挑母體的公式；**評估器與門檻放在改進者不能改的地方**（`protected.txt`＋`rsi-guard.yml`＋評估時一律換回 main 的評估器）。 |
| HyperAgents（Meta，[ai.meta.com/research/publications/hyperagents](https://ai.meta.com/research/publications/hyperagents/)） | 做事的 agent 和改進它的 meta agent 在同一個可改的程式裡；改進的方法本身也能被改。 | `META_AGENT.md` 的「策略」段讓 meta agent 自己改；其他段落鎖住。 |
| 自我改進的綜述（[arXiv 2607.13104](https://arxiv.org/abs/2607.13104)） | 兩條路：改參數（模型權重）vs 改外殼（程式、規則、流程）；改外殼比較快、比較好回退。 | 第 1 層 = 改參數（v5 樹）；第 2 層 = 改外殼（開關、規則）。 |
| 專家迭代（AlphaZero 那一類的遊戲 AI） | 搜尋比策略強 → 把搜尋的選擇蒸餾回模型 → 更強的先驗讓搜尋更強，一直循環。 | 第 1 層：先驗 = 現在的模型，搜尋 = 反事實重打，蒸餾 = 重擬全體樹。 |

## 第 1 層：專家迭代（不用 LLM，免費在 GitHub Actions 跑）

`.github/workflows/knight-rsi.yml`，一代四步：

1. **搜尋**（`packages/server/scripts/knights/rsi/expertIter.ts`，平行幾份）：10 個座位各抽一隻有 v4 模仿層的 AI騎士，照常打一局（= 先驗）。
   從這一局 AI騎士 的決定（派隊、投票、湖中對象）抽幾個，把模型排出來的其他前幾名（都過騎士自己會套的硬規則）各重打一次：
   同一個種子 → 前面每一步一模一樣，只換那一步，之後所有座位照自己的模型打完。讓那一邊贏的候選 = 搜尋的選擇；
   全部一樣（全贏或全輸）的決定沒有資訊，不當目標；同分照先驗的順序。每個候選一局就夠，因為每位騎士的決定是決定性的。
2. **擬合**（`packages/server/scripts/knights/ml/fit_v5.py`，直接載入 `fit_v4.py` 的特徵與樹的匯出）：
   v5 = 真人牌譜（像不像的錨，權重 1）＋ 搜尋的選擇（變強的目標，每筆權重 = min(3, 0.25 × 真人筆數 ÷ 搜尋筆數)，每個動作各算），
   只重擬全體那一層的投票、派隊（座位樹＋第二段＋第三段重排）、湖中對象；相認紅同隊的任務牌、`adopt` 照先驗。
3. **評估**（固定的評估器，見下面「門檻」）：母體 = 先驗，變體 = 新的 v5；同樣的種子、同樣的真人局，成對比較；
   另外看時間切分的樣本外一致度（同一套程式、沒有搜尋資料的對照組 vs v5，`fidelityCompare.ts`）。
4. **發布**（排程與手動才做）：開／更新 draft PR `auto/knight-rsi`：一代的彙總寫進 `docs/ai/rsi/generations/`、`archive.json` 加一列；
   過門檻才把新模型寫進 `packages/server/src/arena/knightModel5.json`。**不自動合併**。

上場：`KNIGHT_MODEL=v5` 才用 `knightModel5.json`（`src/arena/knightModel5.ts`，`imitation4.ts` 建騎士時讀一次環境變數）；
預設（沒設、或 `v4`）照 `knightModel4.json`，和以前一模一樣。每人那一層照舊用 profile 的 `imitation4`。
下一代的先驗：`prior=auto` → repo 裡的 `knightModel5.json` 是哪一代（`rsi.label`），`archive.json` 裡那一代過了門檻（passed／adopted）就用 v5，否則 v4（沒過門檻的模型不會被拿來當下一代的起點）。

### 怎麼跑

```bash
# 手動跑一代（Actions，免費）：
gh api repos/l12203685/avalonpediatw/actions/workflows/knight-rsi.yml/dispatches -f ref=main \
  -f "inputs[prior]=auto" -f "inputs[shards]=6" -f "inputs[games]=400" -f "inputs[branches]=6"

# 本機小量試：
cd packages/server
npx tsx scripts/knights/rsi/expertIter.ts --games 20 --branches 4 --workers 2 --out /repo外/search.json
npx tsx scripts/knights/fidelityExtract.ts --out /repo外/fid --workers 2      # 真人決策點（含玩家 ID，不可以進 repo）
python3 -I scripts/knights/ml/fit_v5.py --in /repo外/fid/extract3.json --search /repo外/search.json \
  --base src/arena/knightModel4.json --out /repo外/fit --mode time
npx tsx scripts/knights/rsi/fidelityCompare.ts --in /repo外/fid/extract3.json --model ref=/repo外/fit/ref_time.json --model v5=/repo外/fit/v5_time.json
```

### 已知的限制

- 反事實重打用的是那一局的真實身分：被換掉的那一步之外，所有座位（包括之後的這位騎士）都只照自己看得到的東西打，
  所以「搜尋的選擇」是「在這個世界裡哪個候選會贏」。擬合時同樣的特徵會碰到很多不同的世界，樹學到的是「這種局面平均哪個比較會贏」，
  但「每個世界各自挑最好的再平均」≠「平均之後挑最好的」（資訊不完全遊戲的策略融合問題）；會傾向低估「藏身分、收資訊」這種要很多步才回本的動作。
- 每個決定的勝負只有一局（決定性），一個決定很少改變整局結果（第 1 代投票只有約 1／8 的分支有資訊），所以目標很稀疏、要很多局。
- 只搜尋派隊、投票、湖中對象；紅方任務牌、湖中宣告、刺殺這一版沒有搜尋（v5 也沒有重擬那幾個動作）。
- 每人那一層是對 v4 的全體分數擬合的，換成 v5 之後有一點點不配；要完全配，之後每週重擬（`knights-weekly-refit.yml`）可以改成對 v5 收縮。
- 評估用的真人局樣本固定（才可以成對比較）；很多代之後可能對這組局過擬合。之後可以每月換一次 `gates.json` 的樣本（人改）。

## 第 2 層：程式層的 meta loop（DGM／HyperAgents 式；這一版只有基礎建設）

- `docs/ai/rsi/archive.json`：每個變體一列 = `{id, parent, kind, ref, knobs, summary, metrics, gates, status, why}`；
  metrics 有重播一致度（每一格、母體與變體、差的 95% 區間）、三種結局與對基準的距離、硬規則計數、表壞認定違反率、選母體的分數。
- `docs/ai/rsi/META_AGENT.md`：排程的 Claude Code session 每次照做的說明：讀檔案庫 → 照分數＋新奇挑母體 → 看失敗的地方 →
  做**一個**改變、開 `claude/rsi-<id>` → 叫評估器（`rsi-evaluate.yml`）→ 把那一列加進 archive → 開 draft PR。
  它可以改自己的「策略」段，不能改評估器，**不能合併**。
- `.github/workflows/rsi-evaluate.yml`：固定的評估器 workflow；母體、變體各跑一次（跑之前把評估器換回 main 的版本），再用 main 的 `evaluate.ts` 比。
- `.github/workflows/rsi-guard.yml`：從 `rsi/*`、`claude/rsi-*`、`auto/knight-rsi*` 開的 PR，碰到 `protected.txt` 的路徑、改了 META_AGENT.md 策略段以外、
  或改了 archive 的舊列 → 不過。用 `pull_request_target`，所以這個檔與清單一律照 main 的版本；站長可以在 branch protection 把它設成必要檢查。
- 排程：這份 PR 合併之後由站長（或 parent session）建立；這份 PR 不建排程。

## 門檻（固定；`docs/ai/rsi/gates.json`，改進的一方不能改）

評估器：`arenaEval.ts`（AI騎士 全桌對打 600 局，種子 `rsi-eval`）、`replayFidelity.ts`（真人局後 30% 裡固定的 400 局，上場的 `KnightAgent` 逐點比）、
`fidelityCompare.ts`（第 1 層另看的樣本外一致度）、`evaluate.ts`（成對重抽樣、套門檻）、`hooks.ts`（計數）。

| 門檻 | 不過的條件 |
|---|---|
| 硬規則 | 變體有任何一次 A0（藍方湖中不照實）、A1（紅方已拿兩局、自己知道的紅夠讓任務失敗卻沒出失敗）、藍方出失敗。 |
| 像不像 | 任一格（全部、投票、派隊、湖中、刺殺；點數 ≥ 100）變體 − 母體的 95% 區間上限 < 0。只換模型的變體另看樣本外比較，同一條。 |
| 三種結局 | 對雙方都是強者的真人局基準（三紅 47.1%／三藍刺中 21.2%／三藍活 31.7%；三藍率 52.9%；刺中率 40.0%）的距離，任一個變體 − 母體的 95% 區間下限 > 0（顯著離得更遠）。 |
| 表壞認定 | 非強制局的提議／贊成／湖違反 ObserverRules 的比率，變體 − 母體的 95% 區間下限 > 0。 |

紅藍各自的強度（只換模型的變體：v5 只坐藍方或只坐紅方，對照全部 v4，同一個種子）只記錄，不是門檻。

## 第 1 代（2026-12-01）

（結果見 `docs/ai/rsi/generations/` 與 `archive.json` 的 `rsi-l1-*` 那一列。）
