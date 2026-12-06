# 歷史策略開關消融與淘汰候選清冊（#417）

基準 main：`ad50c012491f924b1f20f0ee36251a99e561abfc`。本清冊為研究候選，沒有改預設、刪除程式、宣稱已完成消融。沿用 [#215](https://github.com/l12203685/avalonpediatw/issues/215) 與 [#240](https://github.com/l12203685/avalonpediatw/pull/240) 已合併的 League/Exploiter 框架；不另造訓練系統。

## 可重現盤點

來源 [AgentTuning.ts](https://github.com/l12203685/avalonpediatw/blob/ad50c012491f924b1f20f0ee36251a99e561abfc/packages/server/src/ai/AgentTuning.ts) 2056–2495、3086–3528、3529–3967 行。以 JS 分別解析 key list、DEFAULT_AGENT_TUNING、AGENT_TUNING_ENV：436 個 key、436 個預設、436 個環境對應、436 個不同環境名稱，四項靜態檢查通過；256 個數值 0、40 個 false、140 其他。296/436 = 67.89%，不能視為 296 個可刪策略。

重現（在 repo 根目錄，Node.js；限固定基準版本）：

```js
const fs = require('node:fs');
const l = fs.readFileSync('packages/server/src/ai/AgentTuning.ts','utf8').split('\n');
const k = l.slice(2056,2495).map(x=>x.match(/^\s*'(\w+)',/)).filter(Boolean).map(x=>x[1]);
const d = Object.fromEntries(l.slice(3086,3528).map(x=>x.match(/^\s*(\w+):\s*([^,]+),/)).filter(Boolean).map(x=>[x[1],x[2].trim()]));
const e = Object.fromEntries(l.slice(3529,3967).map(x=>x.match(/^\s*(\w+):\s*'([^']+)',/)).filter(Boolean).map(x=>[x[1],x[2]]));
const assert = require('node:assert/strict');
assert.equal(k.length,436); assert.equal(new Set(k).size,k.length);
assert.ok(k.every(x=>x in d)); assert.ok(k.every(x=>x in e));
assert.equal(new Set(Object.values(e)).size,Object.keys(e).length);
console.log(k.filter(x=>d[x]==='0').length,k.filter(x=>d[x]==='false').length);
```

若原始碼改動需重新定位區塊而非沿用舊行號。

## 第一批候選（按機制分群）

| 類別／設定 | main 預設 | 範圍與依賴 | 既有證據／處置 |
|---|---|---|---|
| showBadRules | 1 | 公開視角的硬規則，所有角色與風格 | 保護，不以勝率淘汰 |
| practiceFix1129 | 3 | 練習基本錯誤修復、引擎及殘差限制 | 保護，分位元驗證 |
| mlBelief90 | 0 | AI 基準；真人桌另有 3 的裁定，配 scope | 不能以基準 0 認定未使用 |
| merlinInnerBlackShield87 | 0 | 梅林投票；temp/rate/scope | 第87回合未採用，先比新模型 |
| merlinEvAssassin88 | 0 | 梅林派隊；scope/temp | 第88回合反制後收益逆轉；留作對照 |
| worldDM89 | 0 | 聯合世界；scope | 第89回合未採用；評估新推理層 |
| lookahead91 | 0 | 受限前瞻；scope | 第91回合未採用；評估新估值 |
| copyDiscount55、copyRepeat55b、loyalCopyCap63 | 0、0、0 | 跟派訊號去重；各自觸發範圍需核實 | #411 明列與 #410 consensusCascadeRB 有交集；成對消融 |
| overFail98a/b/c、engineCopyGuard98、neiHeiRepeat98 | 0 | 紅方出牌、照派、內黑 | #406 待裁定；不得淘汰或自行開啟 |
| #411 wikiCoverage 開關 | PR 皆關 | 相交的派隊、湖、出牌、刺殺 | 八個候選均未達採用門檻；含既有 redPairOne78Who 的試值，不等於八個全新 key；wcTailLakeWC 待擴樣 |
| #409 紅藍新族、#410 共識 | PR 預設關 | 未合併、後處理交互 | 等整合基準固定再測，不引用舊基準當新結果 |

全量 436 個 key 已完成結構性統計；個別呼叫與使用覆寫尚未逐一驗證。本表為優先候選而非全量淘汰名單。

## 消融流程

- 固定整合後 SHA、資料快照、各桌模式、角色/範圍與種子。列出每個 key 的呼叫者、觸發次數、覆寫來源、預設/歷史/研究使用者；外部參數介面須考慮相容性。
- 已開策略做「移除單項」；研究關閉策略做「替代後的歷史可重現性」；同群如照派去重做 2×2 交互。保持核心約束不變。
- 初篩 2,000 配對局；新 seed 確認至少 3,000；靠近門檻擴 20,000 或依配對不一致率重新估樣本。不得只按無顯著差宣稱等效；預先約定可容忍退步幅度（建議討論 0.5pp，而非站長裁定）。
- 真人資料按日期切分且按局群集，對手含歷史版本、強策略池、重新擬合反制；評估三結局、角色勝率、資訊校準、最差對手、耗時、硬規則。
- 只有所有使用者／依賴清查完成、等效性及硬規則通過、歷史試驗可復現，才提移除提案。先封存研究記錄與遷移表，刪檔另需站長批准。

參考：[第88回合](../gap/r88-merlin-ev.md)、[#411](https://github.com/l12203685/avalonpediatw/pull/411)、[#409](https://github.com/l12203685/avalonpediatw/pull/409)、[#406](https://github.com/l12203685/avalonpediatw/issues/406)、[整合計畫](../../architecture/INTEGRATION.md)。本輪未跑自我對打，不聲稱任何設定已證實可刪。