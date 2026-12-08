# VMX JavaScript 套用到既有 Vercel 專案指南

本指南說明如何把 `VMX JavaScript` 快速整合進**已經有內容的 Vercel 專案**，在建置階段自動混淆整個網站的 `.js` / `.mjs` / `.cjs` 腳本與 `.html` 內的 inline `<script>`，且**不會把混淆器引擎原始碼公開到前端靜態目錄**。

---

## 1. 快速套用（2 步驟）

在你的既有 Vercel 專案根目錄執行：

```bash
# 1. 安裝套件（已發佈到 npm 或本機路徑）
npm install --save-dev vmx-javascript
# 或本機路徑：npm install --save-dev ./path/to/vmx-javascript

# 2. 自動寫入 postbuild 與 vmx.config.json
npx vmx-js init --middleware
```

完成後，`package.json` 會自動加入：

```json
{
  "scripts": {
    "vmx:protect": "vmx-js protect",
    "postbuild": "vmx-js protect"
  }
}
```

之後無論是本機執行 `npm run build` 或由 Vercel 自動建置部署，都會在建置完成後自動掃描輸出目錄並混淆所有網頁腳本。

---

## 2. 各類 Vercel 專案對應方式

### A. 靜態網站（`src/` 放原始碼、`dist/` 交給 Vercel）

建議保留乾淨的原始碼在 `src/`，輸出混淆後的網站到 `dist/`（避免重複混淆原始檔）：

```json
{
  "scripts": {
    "build": "vmx-js protect src --out dist"
  }
}
```

並在 `vercel.json` 設定 `"outputDirectory": "dist"`。

### B. Vite / React / Vue / Astro 專案

Vite 建置完會輸出到 `dist/`，`vmx-js init` 預設會在 `postbuild` 自動偵測 `dist/` 並混淆其中的 `.js` 與 `.html` inline `<script>`。

### C. Next.js 專案

若要保護 `public/` 與建置後的靜態腳本，可在 `vmx.config.json` 指定目標目錄，或於 `postbuild` 分別指定：

```json
{
  "scripts": {
    "postbuild": "vmx-js protect .next/static && vmx-js protect public"
  }
}
```

---

## 3. `vmx.config.json` 設定說明

`npx vmx-js init` 會產生預設設定檔，可依需求調整：

```json
{
  "preset": "hardened",
  "includeHtml": true,
  "maxFileKb": 512,
  "exclude": ["**/*.min.js", "**/vendor/**"],
  "bindDomains": ["your-app.vercel.app", "*.your-domain.com"],
  "cleanIframeSnapshot": false
}
```

| 欄位 | 說明 |
| --- | --- |
| `preset` | `standard` / `hardened`（預設）/ `paranoid` |
| `includeHtml` | 是否同時混淆 `.html` / `.htm` 內的 inline `<script>`（跳過 `src=` 與 `application/json`） |
| `maxFileKb` | 略過超過此大小的檔案（預設 `512` KB，避免大型第三方套件拖慢建置） |
| `exclude` | 排除的 glob 樣式 |
| `bindDomains` | 網域綁定清單；非授權網域執行時靜默中止 |
| `cleanIframeSnapshot` | 瀏覽器環境下建立臨時隱藏 `<iframe>` 擷取潔淨原生方法快照 |

---

## 4. 語法降級與安全略過

- 若腳本內含 `?.`（可選鏈）、`??`（空值合併）、`??=` 等現代語法，`protect` 會自動先透過 `esbuild` 降級再進行 VM 保護。
- 遇到目前 VM 尚未支援的語法（如 `class`、`async/await`、`import/export` 模組語法）時，預設會以 `[SKIP]` 略過並保留原檔案，不中斷建置；若希望嚴格阻擋可加上 `--strict`。

---

## 5. 動態回應攔截模式（Vercel Edge Middleware）

如果你的 Vercel 專案有 SSR 頁面或動態產生的 `.js` / `.html` 回應，除了建置期 `postbuild` 之外，還可以啟用 Vercel Edge Middleware 自動攔截所有傳出的 `.js` 與 `.html` 回應並即時混淆：

```bash
npx vmx-js init --middleware
```

會自動在專案根目錄產生 `middleware.js`：

```js
import { createVercelMiddleware } from 'vmx-javascript/middleware'

export const config = {
  matcher: ['/((?!api|_next/image|favicon.ico).*)']
}

export default createVercelMiddleware({
  preset: 'hardened',
  includeHtml: true
})
```

- 所有非 `/api/`、非 `*.min.js` 的 `.js` 與 `.html` 回應在離開 Vercel 前都會經過混淆（含記憶體快取與 `x-vmx-bypass` 防迴圈標頭）。
- 混淆引擎完全在建置端或 Vercel Edge 後端執行，不會把混淆器原始碼暴露到前端。

---

## 6. Vercel 實戰注意事項與最佳實踐

1. **靜態檔案優先使用建置期混淆（`postbuild`）**：
   - Vercel 的靜態檔案（如 `public/`、`dist/` 或 `.vercel/output/static/`）會由 Edge CDN 直連輸出，通常不會進入 Edge Middleware。
   - **請務必以 `postbuild: "vmx-js protect"` 作為靜態 `.js` 混淆的主力**，Middleware 僅作為動態 SSR 或即時回應的第二道防線。
2. **大型第三方函式庫建議排除**：
   - 預設已自動排除 `**/*.min.js`、`**/node_modules/**` 與超過 512 KB 的檔案。請避免將整包未編譯的 React/Vue/Three.js 核心庫直接送入 VM，既浪費編譯時間又容易觸發不支援語法。
3. **HTML Inline `<script>` 安全性**：
   - 自動跳過 `type="application/json"`（如 Next.js 的 `__NEXT_DATA__`）、`type="importmap"` 與帶有 `src` 外部連結的標籤。
   - 輸出的 inline `<script>` 內容自動跳脫 `</script`，防止 HTML 標籤提早閉合或語法截斷。
4. **Subresource Integrity（SRI）注意**：
   - 若 HTML 原始碼帶有 `<script src="..." integrity="sha384-...">`，因為保護後檔案雜湊改變，請在發布流程中重新計算雜湊或移除舊的靜態 `integrity` 屬性。
