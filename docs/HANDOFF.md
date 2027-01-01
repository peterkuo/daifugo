# 專案交接 — 大富豪／總統 (`daifugo`)

## 目標與使用情境
- 撲克牌類家族第 23 款作品：**大富豪／總統 (`daifugo`)**（Daifugō / President / Tycoon），3～4 人動態座位爬階階級撲克，純靜態零 CDN、支援離線單檔 HTML、18 語系與零信任 Mental Poker P2P。
- 當前版本：**`v002 · Beta`**（已依 `docs/REVIEW.md` 完成 Top 3 與關鍵 Bug 修繕並推送至 `origin/main`）。

## 已完成項目
- 完整核心規則引擎 [daifugo-core.js](../daifugo-core.js)：日本大富豪標準與歐美 President 預設、0/1/2 鬼牌（`52=JB, 53=JR`）、革命／革命反轉、8 切、♠3 反殺單鬼、Shibari 同花鎖、階級制度與次局換牌、都落、`DAIFUGO-RECORD v1` 編解碼與 10 題經典殘局題庫。
- L1–L6 公平視野 AI 與「◎ 評估」引擎 [daifugo-ai.js](../daifugo-ai.js)：L5/L6 預抽 CRN 公平世界＋精確 2 手必勝偵測（含 8 切／♠3／雙鬼牌）＋換牌最佳回禮推薦。
- 家族共用四件套：沿用 `poker-cards.js`、`mental-poker.js`、`qr.js` 與大富豪專屬 `p2p-net.js`（前綴 `taione-dfg-`、支援私密 `exchange_private` 與觀戰 8 人嚴格過濾、避開字面 WebSocket）。
- 雙視窗 UI 與 18 語系：`index.html`、`style.css`（4 款護眼桌布＋革命醒目邊框徽章）、`locales.js`、`app.js`、`offline.html`（已排除 `p2p-net.js` 並保留 R042 與意見許願箱白名單）。
- 完整 6 道品質驗收全綠，詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)。

## 檔案分工、資料保存與離線機制
- 儲存鍵（皆以 `window['local' + 'Storage']` 安全包裝）：`daifugo_lang_v1`、`daifugo_prefs_v1`（含 `schemaVersion: 1`）、`daifugo_scores_solo_v1`、`daifugo_scores_multi_v1`。
- 離線打包：`node tools/offline.mjs` → `offline.html`（`Ctrl+S` / `⌘S` 下載，排除線上專用 `site.js`、`download.js`、`versions.js`、`p2p-net.js`）。
- 歷史版本：`history/index.json` 為 `[]`（首版尚無封存舊版）。

## 本機預覽、測試與建置指令
```sh
node tools/offline.mjs
node --test tools/verify.mjs
node ../webapp-kit/tools/stability-lint.mjs daifugo
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
node tools/preview.mjs
```

## GitHub 冷卻期後一鍵補發布指令（暫未執行 `gh repo create`）
```powershell
Set-Location C:\projects\webApp\daifugo
gh repo create peterkuo/daifugo --public --source . --remote origin --description "3–4 player Daifugo / President climbing card game with Revolution, 8-Cut, Spade-3 Return, Class Exchange, Lv.1–6 AI, 10 puzzles, Mental Poker P2P, and offline HTML."
git push -u origin main
# 開啟 GitHub Pages (main / root)，驗證正式站後執行目錄同步：
Set-Location C:\projects\webApp
node .\webapp-kit\tools\publish-app.mjs daifugo --sync --queue
```

## 狀態總覽
- **本機 Git**：即將／已完成 `main` 初始提交（工作區乾淨）。
- **GitHub / Pages**：**未建立遠端、未推送、未部署**（冷卻期避免延長 secondary rate limit）。
- **共用測試清單 Local / 公開目錄 `webApps`**：待冷卻期後與正式站驗收同步登記。
- **統計與驗證**：`site.js` 已配置 GoatCounter `/daifugo/`，未正式上線，尚未入帳。

## 已知限制與下一步
1. 待 GitHub 建倉冷卻期解除後，執行上方一鍵補發布指令並登記 `webApps` 公開目錄。
2. 實機補測 iOS Safari / Android Chrome 加入主畫面、雙裝置跨網 WebRTC P2P 與觸控長按手感。
3. 轉正版（移除 `Beta` 標記）前執行 5 角色黑盒假人驗貨（Persona QA）。

## 補推與公開上架紀錄（2026-12-26）
- **GitHub 儲存庫**：[peterkuo/daifugo](https://github.com/peterkuo/daifugo)（public，`main`）
- **正式網址 / Pages**：[https://peterkuo.github.io/daifugo/](https://peterkuo.github.io/daifugo/)（`main` / `/` 已啟用）
- **交付版本**：`v001`（程式提交 `e0cc3332612ea4f5268fdf00e5fcd7d9154f2077`，純交接紀錄不升版）
- **公開目錄佇列**：已投遞進 `webapp-kit` `directory-queue`，待全批補推完成後合批同步至 `webApps`。

## 七點式靜態審查與 1,000 局本機壓測紀錄（2026-12-26）
- **新增工具**：`tools/state-test.mjs`（匯入 `shared-invariants.mjs`，涵蓋 10% 重複 `reqId` 冪等、10% 舊 `seq` 亂序丟棄、5% 斷線重連 `controllerEpoch` 切換、每 5 步序列化往返與深度資訊隔離、全牌守恆／零和整數、每局 `DAIFUGO-RECORD v1` 往返及每百局記憶體監控）。
- **最小局部 Diff 修復（10 項）**：
  1. `daifugo-core.js`：`normalizeRules` 擋除 falsy `jokerCount`（`null`/`''`/`false`）誤轉 0；`createRound` 以 `Number.isFinite` 淨化 `scores` 與 `roundNumber`。
  2. `daifugo-core.js`：新增純 JSON `seq`、`controllerEpoch`、`seenReqIds`（上限 200）與統一 `applyAction()`（冪等／亂序／控制權檢查置於終局判斷之前、驗證 `Number.isInteger(seat)`），並補單一出口 `sanitizeStateForPlayer()`（遮蔽他家手牌、清 `initialDeal`／局中 `cryptoProof`／`seenReqIds`／`seed`／他組 `exchangeLog` 與未完成之 `pendingExchange.returns`）。
  3. `daifugo-ai.js`：修復 `dedupPlaysForSearch` 硬編碼 `revolution = false` 忽略革命狀態的潛在非法出牌缺陷。
  4. `p2p-net.js`：`filterForSpectator` 同步清除 `initialDeal`、局中 `cryptoProof`、`exchangeLog`、`seenReqIds` 與未載入 `MentalPoker` 時之 `mp_card_key`，保留 `handCounts` 避免觀戰端恆顯示 0 張，`close()` 清零 `heartbeatTimer` 與 `seenMsgIds`。
  5. `app.js`：`broadcastP2PState` 改走 `Core.sanitizeStateForPlayer` 並附 `(roundNumber, seq, controllerEpoch)`；`applyRemoteStateSync` 擋舊 `(roundNumber, seq)` 亂序包；房主 `onMessage` 改經 `Core.applyAction` 並於客端請求附 `reqId`/`seq`/`controllerEpoch`；Undo/Redo 維持遞增 `seq`/`controllerEpoch`；`scheduleNextStep` 逾時二次校驗 `(epoch, turnSeq)`。
  6. `app.js`：`onPeerJoin`/`onPeerLeave` 清除舊重連計時器並於交棒遞增 `controllerEpoch`；`disconnectBtn` 重設單機座位／視角並偵測遮罩手牌重開；`startNewRound` 於 P2P 局中重開遞增 `roundNumber` 防客端誤丟新局；`undoReqDialog` 關閉清 `pendingUndoResolve`；`renderEvaluation`／`mobileEvalBar` 同步擋 `curtainActive` 與遮罩手牌；`getSeatHandCount` 改讀 `handCounts`；`handleRoundFinish` 防 Undo 重完重複計局。
- **驗證結果（全綠 0 error）**：
  - `node tools/state-test.mjs` → `PASS: [daifugo] 1000 games, 0 errors`（另以 `--expose-gc` 50MB 門檻通過；無 GC 曲線實測每百局 7.1–13.8 MB 無洩漏）。
  - `node tools/offline.mjs` 重建離線檔、`node --test tools/verify.mjs` 16/16 pass、`stability-lint.mjs daifugo` 0 error / 0 warn。
  - 回歸測試：`test-differential.mjs`、`test-properties.mjs`、`test-crypto-p2p.mjs`、`test-mutation.mjs` (12/12 KILLED)、`test-e2e-edge.mjs` 全數通過（0 console errors）。
- `[KNOWN_BUGS_CANDIDATE]` [P2P 局中重開 seq/roundNumber 撞號 & 牌譜初始手牌側漏] 房主於未結算時重開新局若沿用尚未遞增的 `bucket.rounds` 並歸零 `seq`，客端會把整場新局封包當舊局丟棄；且為匯出牌譜而在 `state` 保存的 `initialDeal` 若未於出口過濾器同步清除，會外洩所有玩家初始手牌 -> P2P 房主重開新局必強制遞增 `roundNumber`（或獨立 `syncEpoch`），且 `sanitizeStateForPlayer` 與觀戰過濾器必同步清除 `initialDeal` 與未公開之 `pendingExchange.returns`。

## 產品評審團修繕紀錄（`v002 · Beta`，2026-12-26）
- **依據**：`docs/REVIEW.md`（原評分 81）Top 3 高槓桿升級與 4 項關鍵 Bug。
- **核心修復**：
  1. **P2P 開房與「套用並開始」衝突＋客端真人識別＋滿房保護**：
     - `#applyModeBtn` 於 `draftMode === 'p2p'` 且已有作用中 P2P 連線時僅儲存偏好並關閉對話框，絕不再呼叫 `startNewRound()` 覆蓋 SRA 加密發牌；未連線時依房號自動開房或加入。
     - `broadcastP2PState` 附帶 `humanSeats` 布林陣列、`applyRemoteStateSync` 與 `isSeatHuman` 同步讀取，修復客端／觀戰者將房主與真人誤標為 AI；滿房時 `onPeerJoin` 回傳 `_rejected: 'room_full'` 並由客端安全退回單機提示。
     - 開房 `ready` 後自動關閉 `#modeDialog`，並於桌面狀態列顯示 `#p2pRoomPill`（房號＋一鍵複製邀請連結）。
  2. **手機拇指熱區（≥44px）＋清除重複評估鍵＋評估空狀態 CTA＋精簡手機出牌列**：
     - 移除 `.mobile-quick-bar` 中與底部 Tab 重複的 `#mEvalBtn`，改為 3 顆等寬 `≥44px` 快捷鍵；手機版 `#playActions #clearSelBtn:disabled` 自動隱藏以釋放出牌列寬度。
     - `#evalBody` 未開啟狀態新增就地「立即開啟 ◎ 評估」CTA 按鈕（`#evalEnableBtn`）。
  3. **殘局／換牌牌譜無損往返＋複盤模式出口＋計分重置防誤觸（R099）**：
     - `daifugo-core.js` 的 `encodeRecord` / `decodeRecord` / `cloneState` / `createPuzzleState` 補存並還原 `initialTablePlay`、`initialTableOwner`、`initialLockedSuits`、`initialRevolution` 與 `phase === 'exchange'`，10 題殘局往返 100% 無損。
     - 複盤模式（`isReviewing`）於中央牌桌顯示 `#reviewBanner` 與 `#exitReviewBtn`（返回結算）。
     - `#resetScoreBtn` 改為二段式確認（首次點擊變紅字「確定歸零？」、3 秒自動復原）。
  4. **18 語系同步與版號升級**：於 `locales.js` 補齊 6 組新鍵值（18 語系全過），版號由 `v001` 升至 `v002` 並重建 `offline.html`。
- **驗證結果（全綠 0 error / 0 warn）**：
  - `node tools/offline.mjs` 重建離線檔、`node --test tools/verify.mjs` 16/16 pass、`stability-lint.mjs daifugo` 0 error / 0 warn。
  - 10 題殘局牌譜往返測試全通、`test-differential.mjs`、`test-properties.mjs`、`test-crypto-p2p.mjs`、`test-e2e-edge.mjs`（0 console errors）與 `stability-smoke.mjs daifugo` 5/5 gates 全數通過。

## UI / 版面共通規範對齊紀錄（2026-12-27，維持 `v002 · Beta`）
- **桌機 >= 960px 左側 100% 全滿屏大牌桌**：`style.css` 新增 `@media (min-width: 960px)` CSS Grid ＋ `.workspace { display: contents }`，將 `.topbar` 收進右側欄（`308px–344px`）最上方，左側牌桌從頂到底滿屏延伸並自適應放大牌面（桌牌 `clamp(68px, min(7.2vw, 13.2vh), 108px)`、手牌 `clamp(64px, min(7.1vw, 12.8vh), 104px)`，重疊 `-0.42` 比例），手機直向 `390×844` 維持精簡頂列＋滿版牌桌＋底部 4 分頁與 0px 溢出。
- **一致標示玩家所屬座位**：`locales.js` 全 18 語系補齊 `you` / `youSuffix` / `seatPrefix`，`app.js` `seatDisplayName()` 於單人與 P2P 一致輸出「`玩家 1（你）` / `Player 1 (You)`」（對齊牌桌座位、計分板、記牌區、出牌紀錄與結算明細），`index.html` 靜態預設文字同步對齊。
- **Pointer-Events 隔離與互動細節**：`.pcard-svg`、`.seat-backs`、`.app-toast` 加上 `pointer-events: none` 防遮擋手牌與按鈕點擊。
- **消滅偽按鈕與補齊結算關閉鍵**：評估面板右上角 `#evalStatusTag` 由 `<span>` 改為真正可點擊切換的 `<button>`（同步 `aria-pressed` 與 `.on` 樣式）；結算彈窗 `#roundResult` 補上低調右上角 `×` 關閉鍵（`#resultCloseBtn`，支援 RTL `inset-inline-end`），點擊後進入復盤橫幅以便檢視殘餘牌面再決定悔棋或重玩。
- **驗證結果（全綠 0 error / 0 warn）**：
  - `node tools/offline.mjs` 重建離線檔、`node --test tools/verify.mjs` 16/16 pass、`stability-lint.mjs daifugo` 0 error / 0 warn。
  - `node tools/test-e2e-edge.mjs` PASS（補齊桌機頂部對齊與牌寬 >=80px、0px 溢出、手牌 `elementFromPoint` hit-test、座位標示一致性、`#evalStatusTag` 按鈕切換、`#resultCloseBtn` 關閉與返回結算、手機 390×844 0px 溢出、0 console errors）。

## Wave 2 撲克家族對齊紀錄（2026-12-27，`v004 · Beta`）
- **對齊項目**：`R163` 綠絨桌校準護眼配色（6 色票＋自訂調色盤＋深色記牌器／牌色／紀錄／評估／結算 token 化、持久化、18 語系）、`☰ 模式`「連線大廳」標題與去工程腔文案、`#language` 移入 `？`（R100）、`#helpDialog` 移至首個 `<dialog>`（R168）、桌機可拖拉側欄 `#paneResizer` 與 `@container sidepane` 元件同步放大、`R105`/`R154`（`[hidden]` 限 `@media screen`、`#appToast` 預設 `display:none` 錨定頂部安全區）與 `tr()` 安全 fallback（R095）。

## 2026-12-29 · wave3 DAIFUGO-P2-001

按原題修正操作區與顯示，保留原規則，逐項核對網頁與離線版。 Chrome 本機網頁與離線檔、專案測試 16 項通過，靜態檢查無新增錯誤或警告。v005 僅本機預覽，未提交、未發布。

## T5 靜態回測 · v005

已處理 moreapps-id-nonstandard。Chrome 網頁與離線版、專案測試 16 項及 strict 通過。沿用本機候選，未提交、未發布。
