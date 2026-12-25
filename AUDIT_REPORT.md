# 品質驗收報告（AUDIT_REPORT）— 大富豪／總統 (`daifugo`) v001 · Beta

> 驗收日期：2026-12-25  
> 規範依據：[POKER-GAME-SPEC.md](../webapp-kit/docs/POKER-GAME-SPEC.md)、[KNOWLEDGE-POKER.md](../webapp-kit/docs/KNOWLEDGE-POKER.md)

## 6 道強制品質驗收結果總表

| 關卡 | 測試腳本 | 結果 | 關鍵證據 |
| --- | --- | --- | --- |
| **Gate 1：獨立 Reference Model 差分測試** | `node tools/test-differential.mjs` | **PASS** | 獨立重寫點數/革命/百搭/花色鎖參考模型；299 隨機對決＋9 條極端邊界（革命反轉、4×8 雙觸發、♠3 斬鬼無視鎖花、都落、出完傳遞、Shibari、換牌自動進貢最強牌）＋10 題殘局＋400 完整多局 |
| **Gate 2：Property-Based 不變量與視野隔離** | `node tools/test-properties.mjs` | **PASS** | 10 題殘局零重複牌驗證；60 局完整牌堆守恆（52/53/54 張、3/4 人）、終局鎖定、嚴格零和無 `-0`、`DAIFUGO-RECORD v1` 往返一致（含初始累計分與階級）、L1–L6 對抗性暗牌交換零外洩 |
| **Gate 3：AI 戰術回歸與 L1–L6 校準** | `node tools/calibrate-levels.mjs` | **PASS** | 7 題戰術殘局＋換牌題 L4–L6 全中；**2 Hi + 2 Lo Duplicate 互換座位全線單調遞增**（見下表）、0% 非法出牌、思考 P95 遠低於門檻 |
| **Gate 4：隔離環境定向 Mutation Testing** | `node tools/test-mutation.mjs` | **PASS** | 12 個 P0/P1 突變體（關閉革命反轉、反轉鬼牌、關閉 ♠3、關閉 8 切、忽略鎖花、允許同點、關閉都落、破壞零和、錯置 ♠3 ID、反向進貢等）**12/12 KILLED (100%)** |
| **Gate 5：Mental Poker SRA 與 P2P 安全對抗** | `node tools/test-crypto-p2p.mjs` | **PASS** | 257-bit $Q_p$ SRA 支援 `deckSize: 52/53/54`（3/4 人）一次發牌＋局後驗牌；洗牌/換鎖/金鑰竄改 100% 偵測；離開交棒金鑰束可用；`exchange_private` 與暗牌嚴格從觀戰封包過濾 |
| **Gate 6：雙視窗 E2E + `verify.mjs` + `stability-lint`** | `node --test tools/verify.mjs` / `stability-lint.mjs` / `test-e2e-edge.mjs` | **PASS** | `verify.mjs` **16/16**；`stability-lint` **0 error / 0 warn**；實機無頭 Edge CDP：桌機 `1280×800`＋手機 `390×844` 4 分頁 `0px` 溢位、革命發動／Undo、10 題殘局、QR `<svg>`、`DAIFUGO-RECORD v1` 還原、**Pass & Play 全螢幕防偷窺遮罩＋同步隱藏記牌矩陣**、`de` / `ar` RTL、損毀儲存容錯、`file://` 實開 `offline.html`、0 Console Error |

## Gate 3：L1–L6 複式校準數據（2 Hi + 2 Lo Duplicate 互換座位）

| 相鄰配對 | Duplicate 局數 | Hi 平均單席 EV 差 | Hi 搶大富豪勝率 | Hi 單步 P95 耗時 | 門檻 |
| --- | --- | --- | --- | --- | --- |
| L2 vs L1 | 80 | `+0.637` | `60.0%` | `0.04ms` | ≤ 400ms |
| L3 vs L2 | 80 | `+1.075` | `87.5%` | `0.04ms` | ≤ 400ms |
| L4 vs L3 | 96 | `+0.208` | `56.3%` | `0.05ms` | ≤ 400ms |
| L5 vs L4 | 60 | `+0.217` | `55.0%` | `8.88ms` | ≤ 400ms |
| L6 vs L5 | 80 | `+0.263` | `55.0%` | `100.65ms` | ≤ 1000ms |

## 實機／測試期間發現並修復之缺陷

1. **L5/L6 CRN 排序漏設 `cand.combined`**：導致 `hScore >= 8000` 兩手必勝候選在 `p04-eight-chain` 排序掉到 `-99999` → 已補齊 `cand.combined = 100000 + cand.hScore`。
2. **雙鬼牌 2 手殺遺漏**：`p05-dual-joker` 剩 `[JB, JR, S5]` 時雙鬼牌無敵但被結構評估扣分過度 → 已納入 `isTwoTurnKill`。
3. **L4 評估器雙重扣分**：`remScore - baseScore` 之外重複重扣鬼牌／♠3／8 切損失，導致 L4 囤牌輸給 L3 → 移除雙重扣分並重校 L3–L6 後五階全線單調正成長。
4. **`renderHand()` 提早 `return` 跳過防偷窺遮罩同步**：實機 E2E 抓出 Pass & Play 換手時 `trackerBodyWrap` 已隱藏但 `#passCurtain.hidden` 未更新 → 已將遮罩同步移至 `return` 之前並補完 E2E 驗證。
5. **靜態掃描地雷清理**：移除 `app.js` 註解中的禁用字眼、`daifugo-core.js` 的 `src` 區域變數名與兩處 `JSON.parse`（改用 `cloneCardMap`），達成 `stability-lint` `0 error / 0 warn`。

## 撲克家族 10 項憲法核對清單

- [x] 1. 真人不夠 AI 補（3～4 人動態座位，單機／同機／P2P 全混搭，Lv.1–Lv.6）
- [x] 2. 悔棋鐵律與統一用語（對電腦無條件同意、真人請求同意制、`↶ 悔棋 │ ↷ 前進`，零「重做」）
- [x] 3. Mental Poker SRA 257-bit 加密（`deckSize: 52/53/54`，一次發手牌＋局後驗牌＋私密換牌）
- [x] 4. 人類天花板 AI＋嚴禁偷窺＋L1–L6 校準（`calibrate-levels.mjs` 五階全正成長）
- [x] 5. 即時輔助評估（「◎ 評估」，含革命/8切/♠3/換牌建議，零「讓子」）
- [x] 6. 變體規則選項化＋全鏈路同步（日本標準／歐美 President、0/1/2 鬼牌、革命、8 切、♠3、Shibari、換牌、都落）
- [x] 7. 完整牌譜 `DAIFUGO-RECORD v1`、局後攤牌復盤與 10 題經典殘局
- [x] 8. 桌機 1280×800 單頁雙欄＋手機 390×844 滿版 4 輕分頁＋同機防偷窺全螢幕遮罩
- [x] 9. 純 SVG 四色花色牌面＋4 款護眼桌布＋單／多人分離多局累計計分板
- [x] 10. 純休閒免費娛樂、零賭博邊界、MIT 授權與 `v001 · Beta by TaiOne`＋意見許願箱白名單

## 未驗證項目（留待後續實機或冷卻期後補驗）

- iOS Safari / Android Chrome 實機加入主畫面、PWA 安裝版手動更新與區網觸控長按手感。
- GitHub Pages 正式發布、線上 GoatCounter 入帳核實與 `webApps` 公開目錄同步（冷卻期暫停 `gh repo create`）。
- Beta 轉正式版前之 5 角色黑盒假人驗貨（Persona QA）。
