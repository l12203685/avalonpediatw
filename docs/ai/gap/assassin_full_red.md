# 刺殺時紅方全部開牌：AI 刺客拿到全部紅方角色的刺中率（2026-12-05）

站長 2026-12-05：「模擬的刺殺應該給所有紅方的位置和角色 不是只給夜間資訊」。真人規則是刺殺時紅方全部開牌一起討論，
所以刺客知道誰是莫甘娜、莫德雷德、奧伯倫，也就知道梅林看得到哪幾個紅（刺客、莫甘娜、奧伯倫；看不到莫德雷德）。

## 結論

- AI 刺客這條路**早就是開的**：2026-10-26 起所有 harness（正式機器人 `GameServer`、自我對打 `SelfPlayEngine`、真人牌譜重播
  `buildReplayObservation`，模擬瓦 /區間、Threads 百科AI 答案都走它）在刺殺時給 `allEvilRoles`；`merlinSightFromAssassin`
  （分層 `tierCandidates`、`doomedTierCandidates`、`visibleRedEvidence` 都用它）、梅林的票／派隊／湖的讀法、世界線刺客
  （`assassinWorldLine75`，第 79 回合起預設）都用確定的角色。只有拿掉角色時才退回「兩位隊友中的一位」的猜測。
- 量到的效果很大：拿掉角色（只有座位）刺中率掉 6–10 個百分點；所以**維持開**。
- 刺殺模型「看得到的紅」特徵的開關 `assassinSight71`（第 71 回合）在現行預設下**一個點都改不到**：世界線刺客的分數取代了模型分數。
  維持 0（關），不用再加新開關。

## 三種寫法（同一個刺殺點逐點配對）

- `seats`：只有紅方座位（`allEvilRoles` 拿掉）＝「夜間資訊＋名單」；
- `roles`：全部紅方的角色（現行）；
- `roles+model`：再加 `assassinSight71=7`。

## 真人牌譜重播（games_cache.json，10 人、有刺殺，1,203 個刺殺點）

現行預設（基準線）：

| 寫法 | 刺中梅林 [95%] | 和真人同目標 [95%] |
|---|---|---|
| seats | 38.0% [35.3%, 40.8%] | 43.1% [40.3%, 45.9%] |
| roles | 44.6% [41.8%, 47.4%] | 47.5% [44.7%, 50.4%] |
| roles+model | 44.6% [41.8%, 47.4%] | 47.5% [44.7%, 50.4%] |
| 真人 | 44.6% [41.9%, 47.5%] | — |

| 對照 | 改到的點 | 刺中 Δpp [95%] | 同目標 Δpp [95%] |
|---|---|---|---|
| seats → roles | 593 | +6.6 [+3.4, +9.8] | +4.5 [+1.2, +7.8] |
| roles → roles+model | 0 | +0.0 | +0.0 |

真人桌設定（模擬瓦用的 `avgHuman`）：seats 38.8% → roles 44.6%，刺中 **+5.7 [+2.5, +8.9]**、和真人同目標 42.7% → 47.5%，
**+4.8 [+1.5, +8.1]**；roles+model 一樣 0 個點改變。

## 自我對打（現行預設，十個座位都是 HeuristicAgent，6,000 局，種子 20261205，3,607 個刺殺點）

| 寫法 | 刺中梅林 [95%] |
|---|---|
| seats | 34.5% [33.0%, 36.1%] |
| roles | 44.1% [42.4%, 45.7%] |
| roles+model | 44.1% [42.4%, 45.7%] |

| 對照 | 改到的點 | 刺中 Δpp [95%] |
|---|---|---|
| seats → roles | 1,906 | **+9.6 [+7.7, +11.4]** |
| roles → roles+model | 0 | +0.0 |

區間：刺中率用 Wilson；差用逐點配對差的常態近似。

## 重跑

```
cd packages/server
npx tsx scripts/assassinFullRedStudy.ts --human [--profile]
npx tsx scripts/assassinFullRedStudy.ts --selfplay 3000 --seed 20261205 --from 0 --out s0.jsonl   # 另一個 --from 3000
npx tsx scripts/assassinFullRedStudy.ts --summary s0.jsonl s1.jsonl
```
