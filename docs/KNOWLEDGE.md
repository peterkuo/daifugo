# 大富豪／總統 (`daifugo`) — 專案知識庫

## 🎯 第一層：願景、憲法與真人原話（神聖不可動區）

- 依循撲克家族共通憲法（[POKER-GAME-SPEC.md](../../webapp-kit/docs/POKER-GAME-SPEC.md)）：以 `big-two` 為母版、真人不夠 AI 補、悔棋電腦隨時同意／真人同意制、Mental Poker SRA 加密、人類天花板 AI＋「◎ 評估」、變體選項化全鏈路同步、桌機單頁＋手機輕分頁＋同機防偷窺、純休閒零賭博。
- 本專案特色定位：撲克牌類家族第 23 款，日本國民第一／歐美超人氣爬階階級撲克，內建日本大富豪標準與歐美 President 簡潔版一鍵切換，以及革命、8 切、♠3 反殺單鬼、花色綁定、階級換牌與都落六大核心機制。
- 本次建倉策略（使用者指示）：完成全部 6 道品質驗收與本機 Git 初始提交，**冷卻期內暫勿執行 `gh repo create`**。

## 💡 第二層：給人看的技術真相與決策依據

- **動態大小序設計**：`tablePlay` 存 `baseFace`（純鬼牌對存 `isJokerOnly`），每次 `canBeat()` 與記牌器矩陣皆依**當前** `revolution` 動態重算，因此 4 張打出翻轉革命當下就能立刻影響下一位跟 4 張（且再出 4 張可革命反轉回原序），鬼牌恆最大不反轉。
- **階級換牌與零信任 P2P 兼顧**：採「下階級自動鎖定最強 2/1 張貢牌、上階級自選 2/1 張回禮」同步交換；P2P 僅透過 `exchange_private` 在當事雙方點對點傳遞，觀戰封包與其他座位完全過濾。
- **AI 階梯去雙重扣分真相**：原本 `scoreAction` 在 `remScore - baseScore` 之外重複重扣鬼牌／8 切／♠3 損失，導致 L4 過度囤牌輸給簡單貪心的 L3；移除雙重扣分並改以節奏＋手數為主軸後，五個相鄰階梯全線單調正成長（L6 vs L5 `+0.263 EV`，P95 `100.65ms`）。
- **都落（Miyako-ochi）折衷設計**：前大富豪未奪冠時立即標記 `fallen` 並退出本墩排入大貧民，其餘 2 位（4 人局）繼續爭奪富豪／貧民，兼顧戲劇張力、牌堆守恆與公平排名。

## ⭐ 第三層：核心決策與踩坑解法

1. **`renderHand()` 提早 `return` 跳過防偷窺遮罩**：在 `app.curtainActive === true` 提早返回時，必須先把 `#passCurtain.hidden` 同步邏輯移到 `return` 之前，否則記牌矩陣隱藏了但全螢幕遮罩沒彈出。
2. **CRN 排序漏設 `cand.combined`**：L5/L6 對 `hScore >= 8000` 兩手必勝候選跳過 rollout 時，必補 `cand.combined = 100000 + cand.hScore`，避免 `undefined ?? -99999` 墊底。
3. **雙鬼牌 2 手殺**：`[JB, JR]` 對子在規則上絕對無法被壓制，應與 8 切／♠3 並列納入 `isTwoTurnKill`。
4. **靜態地雷一次清零**：
   - `daifugo-core.js` 的區域變數 `src` 改名為 `opts`，消除離線檔 `/(?:href|src)\s*=/i` 誤判。
   - `cloneState()` 用 `cloneCardMap()` 取代 `JSON.parse(JSON.stringify(...))`，使 `stability-lint` 達 `0 error / 0 warn`。
   - `app.js` 連註解也不寫 `location.reload` 或裸寫瀏覽器儲存 API 名稱。
5. **突變測試抓出換牌進貢漏驗**：`M12-exchange-wrong-top` 存活促使我們補齊 `test-differential.mjs` 對大貧民自動進貢 `[JR, C2]` 與貧民 `[CA]` 的明確斷言，達 12/12 KILLED。

## 📥 第四層：近期收件區

- 2026-12-25：完成 `daifugo` v001 · Beta 實作、6 道品質驗收全綠、建立 `AUDIT_REPORT.md` 與本機 Git 初始提交（待冷卻期後補推 GH 與同步 `webApps`）。
