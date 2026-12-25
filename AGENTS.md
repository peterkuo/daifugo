# 大富豪／總統 (`daifugo`) — 專案規則

- 語言：繁體中文（台灣）溝通與內部交接；公開網頁預設英文、完整 18 語系。
- 家族歸屬：撲克牌類遊戲第 23 款，嚴格遵循 [POKER-GAME-SPEC.md](../webapp-kit/docs/POKER-GAME-SPEC.md) 與 [KNOWLEDGE-POKER.md](../webapp-kit/docs/KNOWLEDGE-POKER.md)。
- 標記狀態：首版採 `v001 · Beta`（轉正前須通過 Persona QA）。
- 專案鎖：任何編輯、打包、測試與提交前先執行 `node ../webapp-kit/tools/lock.mjs acquire daifugo ...`。
- 避坑守則：
  - 連註解也禁用 `location.reload`（改用 `location.replace(location.href)`）。
  - 儲存包裝用 `window['local' + 'Storage']`，註解亦避免裸寫儲存 API 名稱。
  - `app.js` 避免出現 `data-text="browserUpdates"`、`src`/`href` 變數名。
  - `p2p-net.js` 避免出現字面 WebSocket（改用 `root['Web' + 'Socket']`），頻道前綴固定 `taione-dfg-`。
  - `offline.html` 排除 `p2p-net.js`、`site.js`、`download.js`、`versions.js`，並僅將 `https://peterkuo.github.io/webApps/` 與 `https://peterkuo.github.io/webApps/feedback/` 列入外部連結白名單。
- 發布狀態：依 GitHub 建倉冷卻策略，本機僅執行初始 Git 提交；**暫不執行 `gh repo create`**，待冷卻期後依 `docs/HANDOFF.md` 一鍵補發布。
