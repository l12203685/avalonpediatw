# AI 騎士自對弈與統一學習語料管線（Learning Corpus Pipeline）

## 目標

1. **AI 騎士背景自對弈持續不中斷落盤**：在不影響正式機效能（Render 免費方案 512MB RAM）與資料庫免費額度的前提下，持續執行 AI 騎士自對弈，並將每一局完整紀錄（角色、派隊、投票、任務、湖中、刺殺、騎士 ID 與版本）寫入資料庫。
2. **全站 AI 互動紀錄統一留存**：將網站練習台（`practice_table`）、一般房間 AI 補位／AI 騎士對局（`ai_room`）、群組模擬瓦作答與公布（`sim_group`）、以及背景自對弈（`self_play`）統一收斂至單一去個資語料格式，作為每週 AI 騎士擬合的統一學習資源。

## 架構總覽

```
[SelfPlayScheduler (持續非阻塞排程)]
        │  每批／每局前檢查：真人房讓路 + RSS 記憶體上限 + V8 heap 上限 + 每小時/每日配額
        ▼
[SelfPlayEngine.runGame]
        ├──▶ Supabase `game_events` (完整事件流 + `self_play_record_v2` 完整 V2 紀錄)
        ├──▶ Firestore `games_v2/{gameId}` (`GameHistoryRepositoryV2`, 含 `source: 'self_play'`, `selfPlayMeta`)
        └──▶ AiLearningCorpusService (`source: 'self_play'`)

[GameServer.onPracticeGameEnded] ──(fire-and-forget)──▶ AiLearningCorpusService (`source: 'practice_table'`)
[GameServer.onGameEnded (hasBot)] ──(fire-and-forget)──▶ AiLearningCorpusService (`source: 'ai_room'`)
[SimSessionManager propose/assassinate/reveal] ──(fire-and-forget)──▶ AiLearningCorpusService (`source: 'sim_group'`)
                                                                              │
                                        ┌─────────────────────────────────────┴────────────────────────┐
                                        ▼                                                              ▼
                         Supabase `game_events`                                        Private `GitHubJsonFile` 備援
                   (`event_type = 'ai_learning_corpus'`)                        (`bot-state/ai-learning-corpus.json`,
                                                                                 沿用既有 `GITHUB_ACCOUNTS_*` 設定)
```

## 效能與用量保護設計

### 1. 自對弈排程保護（`packages/server/src/ai/SelfPlayScheduler.ts`）

| 保護機制 | 預設值 | 可選環境變數 | 行為說明 |
|---|---|---|---|
| **活躍真人房自動讓路** | 即時偵測 | —（由 `index.ts` 掛接 `GameServer.liveCounts()`） | 每批與**每局開始前**檢查 `roomsInGameWithHumans + practiceInGame + roomsInLobbyWithHumans`，只要 `> 0` 立即暫停讓路（`pausedReason: 'human_rooms_active'`），10 秒後重試。 |
| **Event Loop 讓出** | `setImmediate` + 50ms | `SELFPLAY_INTER_GAME_DELAY_MS` | 每局結束後讓出事件迴圈，避免阻塞 Socket.IO 與 HTTP 請求。 |
| **小批次冷卻** | 3 局/批，批間 15s | `SELFPLAY_GAMES_PER_BATCH`, `SELFPLAY_BATCH_COOLDOWN_MS` | 控制單輪連續運算時間與記憶體尖峰。 |
| **RSS 記憶體上限** | 380 MB（Render 512MB 安全餘裕） | `SELFPLAY_MAX_RSS_MB` | 超過門檻自動暫停冷卻 30 秒（`pausedReason: 'memory_limit'`），避免 OOM 重啟。 |
| **V8 heap 上限** | heap 用量到 heap 上限的 70% | `SELFPLAY_MAX_HEAP_PCT`（30–95） | 每局前看 `v8.getHeapStatistics()` 的 `used_heap_size / heap_size_limit`，到門檻一樣暫停 30 秒（`pausedReason: 'memory_limit'`，計入 `memoryPauses`）。512MB 容器裡 V8 的 heap 上限比 RSS 上限低，只看 RSS 擋不到 `JavaScript heap out of memory`。`/health` 的 `selfPlay.memory` 有 `heapUsedMb`、`heapLimitMb`、`maxHeapPct`。「我的 AI 打 10 局」用同一個門檻（可用 `MY_KNIGHT_SELF_MAX_HEAP_PCT` 另設；沒設、空的或寫錯就用 `SELFPLAY_MAX_HEAP_PCT`）。「我的 AI 打 10 局」在打或排隊時，背景自我對戰當成有真人在線、先讓路（`pausedReason: 'human_rooms_active'`）；背景手上剛好有一局還在打時，「我的 AI 打 10 局」先等它打完（每秒看一次，最多等 120 次，等不到就照打）才開第一局，兩邊不同時開局。等不到的情況只會是背景那一局的寫入卡住（那一局已經算完，只剩紀錄還在記憶體裡）；這時照打是故意的——寫入卡住不能讓使用者的 10 局永遠不開，而且每局開打前還是會各自看一次 RSS 和 heap。<br>**卡在門檻上怎麼看**：`used_heap_size` 含還沒回收的垃圾。實測（Node 18.16、`--max-old-space-size=259`、只剩計時器在跑；正式機是 Node 20，還沒在上面量過）：垃圾是剛配置完就放掉的，74% 在 9–60 秒內自己掉到 2%（9 次都是）；垃圾是先活著放了 150 秒以上才放掉的，停在 74% 11 分鐘沒動（7 次都是）。所以連續 2 次都超過門檻之後，Node 有開 `--expose-gc` 就叫一次完整回收再量一次（實測 74% → 2%）；沒開就照舊等。超過的是 RSS 上限也一樣：連續 2 次因為記憶體沒開局（不分是 RSS 還是 heap 超過）之後就叫一次回收，RSS 和 heap 都再量一次（還沒回收的垃圾也算在 RSS 裡）。<br>**完整回收多久叫一次**：完整回收會卡住事件迴圈，所以整個程序 5 分鐘內最多叫一次（背景自我對戰和「我的 AI 打 10 局」共用同一份紀錄）；5 分鐘內叫過還是超過，就只是繼續等，不再叫。有真人在打的時候不叫：背景自我對戰有真人在線本來就先讓路、不會走到這一步；「我的 AI 打 10 局」看正式局＋練習局的數量，有人在打就只等不叫（真人一直在打、垃圾又不會自己回收時，那一批等滿 20 次就停）。卡多久，本機實測（Node 18.16、heap 189MB、每種 4 次）：全部是活的 142–159 毫秒、150MB 垃圾＋40MB 活的 56–60 毫秒、全部是垃圾 34–40 毫秒；正式機只有 0.1 顆 CPU，照 CPU 配額粗估大約 10 倍（0.3–1.6 秒），正式機上還沒量過。`/health` 的 `selfPlay.memory.forcedGcRuns`（叫了幾次）、`forcedGcSkippedCooldown`（5 分鐘內叫過所以沒叫幾次）、`forcedGcSkippedHumans`（有真人在打所以沒叫幾次）是開機以來的累計。<br>`/health` 的 `selfPlay.consecutiveMemoryPauses`（連續幾次因為記憶體沒開局）一直往上加、`selfPlay.memory.gcExposed` 是 `false` = 卡住了而且沒辦法自己回收。這個數字沒超標就歸零；中間有一次是因為別的原因沒開局（儲存還沒好、有真人在線）也歸零，之後要再連續超過 2 次才會叫回收。正式機有開：`Dockerfile.server` 的啟動指令是 `node --expose-gc packages/server/dist/index.js`（`render.yaml` 沒有另外設啟動指令，跑的就是這一行）；有沒有生效看 `/health` 的 `selfPlay.memory.gcExposed`，`true` 才算。正式機的 Node 20（alpine）還沒驗過，部署後要看一次。本機開發沒開，行為不變（只暫停、不叫回收）。 |
| **每小時／每日寫入配額** | 60 局/小時、600 局/日 | `SELFPLAY_MAX_GAMES_PER_HOUR`, `SELFPLAY_MAX_GAMES_PER_DAY` | 滾動視窗保護 Supabase 免費寫入額度，達上限暫停待視窗滑動自動恢復。 |
| **配額平均分散** | 一批落盤 N 局後，下一批最早在「這一批開打後 N × (1 小時 ÷ 每小時配額)」才開始（打的時間算在裡面）；預設 3 局 → 每 3 分鐘一批 | 跟著 `SELFPLAY_MAX_GAMES_PER_HOUR`；`SELFPLAY_BATCH_COOLDOWN_MS` 比它長時以冷卻為準（預設值下批間間隔由這一條決定，不是 15 秒冷卻） | 開機不會在十幾分鐘內跑完整小時的量，也不會一小時後視窗滑開再來一波。真人房讓路、寫入失敗退避照各自的重試時間，不套用這一條。 |
| **寫入失敗指數退避** | 15s 起跳，上限 10 分鐘 | `SELFPLAY_BACKOFF_BASE_MS`, `SELFPLAY_BACKOFF_MAX_MS` | DB 寫入失敗時指數退避，不拋未捕獲例外、不中斷後續排程；下次成功即歸零。 |

### 2. 統一學習語料層保護（`packages/server/src/services/aiLearningCorpus.ts`）

- **不新增必要環境變數**：優先寫入既有 Supabase `game_events` 表（`event_type: 'ai_learning_corpus'`）；若處於 GitHub-only 模式（未設 Supabase），自動退回既有私人儲存 `GitHubJsonFile`（`GITHUB_ACCOUNTS_*`，路徑 `bot-state/ai-learning-corpus.json`，經 `serializeRepoWrite` 排隊避免 409 衝突，檔案大小上限 500 KB）。
- **嚴格去個資**：真人識別碼一律 SHA-256 12 碼雜湊（`u:<hash>`），一般房間 ID 雜湊化，不存明文暱稱／email／原始平台 ID；可選理由文字移除 email、URL、電話並截斷至 240 字元。
- **非阻塞與記憶體有界**：所有對局／模擬瓦掛鉤皆為 fire-and-forget + `try/catch`；記憶體緩衝區上限 200 筆；具備每小時（預設 400）／每日（預設 4000）配額與失敗指數退避。
- **一局一個紀錄 id**：GitHub 檔合併和記憶體緩衝都以紀錄 id 去重。一般房間「再來一局」沿用同一個房號，所以 `ai_room` 的 id 是 `ai_room:room:<房號雜湊>:g:<房號＋開局時間雜湊>`（沒有開局時間時用 `f:<這局內容雜湊>`）；同一局重送 id 不變。修正前（2026-12-10 之前）的舊紀錄是 `ai_room:room:<房號雜湊>`，同房前幾局已經被蓋掉，補不回來。練習房每局都開新房號，沒有這個問題。

## 唯讀查詢與匯出介面

1. **HTTP 唯讀狀態端點**：
   - `GET /api/ai/learning-corpus/stats`：回傳各來源語料筆數、決策數、配額與健康狀態，以及自對弈排程即時狀態（含讓路次數、記憶體狀態、配額餘量）。
2. **CLI 匯出腳本（供每週 AI 騎士擬合使用）**：
   ```bash
   # 查看統計摘要
   pnpm --filter @avalon/server exec tsx scripts/exportLearningCorpus.ts --stats

   # 依來源匯出 JSONL
   pnpm --filter @avalon/server exec tsx scripts/exportLearningCorpus.ts --source practice_table --limit 500 > practice.jsonl
   ```
   `--source` 可用 `self_play`、`practice_table`、`ai_room`、`sim_group`、`spot_quiz`。
3. **本機真人訊號報告（`scripts/humanSignalReport.ts`）**：
   ```bash
   # 讀存下來的語料檔（私人 repo 的 bot-state/ai-learning-corpus.json，或上面匯出的 JSONL）
   pnpm --filter @avalon/server exec tsx scripts/humanSignalReport.ts <語料檔> [--json]
   ```
   - 只讀檔案，不打 `/api`：`/api` 的各來源計數存在記憶體，重啟就歸零。
   - 只印數字，不印名字、雜湊或文字：各來源每天幾筆紀錄／決策（台灣時間）、每月真人局數（`ai_room`、`practice_table` 至少一位真人），以及真人局裡預設百科AI 座位（機器人、沒指定騎士或騎士是 `baike`）的刺殺命中率（依刺的人的角色）和三藍時梅林存活率（依人數），都附 Wilson 95% 區間和 n。檔案裡有練習局被針對旗標欄位才數（目前寫入端沒寫）。
   - 刻意不把「百科AI 對真人勝率」當主要數字：一般房間真人和機器人混在兩邊，陣營組成會干擾結果；勝率 50% 左右、要看出 3 個百分點的差，每組大約要 4,400 局。
   - 報告輸出放本機或私人 repo，不要 commit 到這個公開 repo。
